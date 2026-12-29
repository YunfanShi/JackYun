import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openLearningDb } = require('../src/learning-db.cjs');
const { buildOfflinePack, applyOfflinePackPush } = require('../src/offline-pack.cjs');
const { snapshotSqliteDatabasesBeforeUpdate } = require('../src/remote-updater.cjs');
const { handleHealth } = require('../src/system-api.cjs');

test('L3 Integration + L5 Idempotency: offline pack export -> triple retry storm produces zero duplicate tasks or reviews', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-l3l5-sync-'));
  try {
    const db = openLearningDb(tmpDir);
    const cue = db.createCue({
      subjectName: 'Physics',
      unit: 'Waves',
      prompt: 'State the principle of superposition',
      answer: 'Resultant displacement is the vector sum of individual displacements.',
    });
    const task = db.createManualTasks([{ title: 'Finish P2 Past Paper', subjectName: 'Pure Math', date: '2026-12-28' }]).created[0];

    const pack = buildOfflinePack(tmpDir);
    assert.ok(pack.cues.some((c) => c.id === cue.id), 'exported pack must include created CUE');
    assert.ok(pack.tasks.some((t) => t.id === task.id), 'exported pack must include created task');

    const outboxPayload = {
      hostId: pack.hostId,
      reviews: [{ opId: 'rev-op-1', cueId: cue.id, grade: 3, status: 'recalled', reviewedAt: '2026-12-28T10:00:00Z' }],
      taskUpdates: [{ opId: 'upd-op-1', id: task.id, completed: true, updatedAt: '2026-12-28T10:05:00Z', baseUpdatedAt: task.updatedAt }],
      createdTasks: [{ opId: 'new-op-1', title: 'Offline created revision task', subjectName: 'CS', date: '2026-12-28' }],
    };

    // Push the exact same outbox 3 times (simulating flaky Wi-Fi / Android retry storm)
    const r1 = applyOfflinePackPush(tmpDir, outboxPayload);
    const r2 = applyOfflinePackPush(tmpDir, outboxPayload);
    const r3 = applyOfflinePackPush(tmpDir, outboxPayload);

    assert.equal(r1.appliedCues, 1);
    assert.equal(r2.appliedCues, 0, 'second replay must not double-count review');
    assert.equal(r3.appliedCues, 0, 'third replay must not double-count review');

    const allTasks = db.listManualTasks().tasks || [];
    const createdMatches = allTasks.filter((t) => t.title === 'Offline created revision task');
    assert.equal(createdMatches.length, 1, 'triple replay must create exactly 1 task, never duplicates');
    const updatedTask = allTasks.find((t) => t.id === task.id);
    assert.equal(updatedTask.status, 'done');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('L5 Fault Injection: partial outbox failure preserves unapplied operations without silent data loss', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-l5-partial-'));
  try {
    const db = openLearningDb(tmpDir);
    const cue = db.createCue({ subjectName: 'CS', unit: 'SQL', prompt: 'What is a foreign key?', answer: 'References PK in another table' });
    const reviewedAt = new Date().toISOString();
    const res = applyOfflinePackPush(tmpDir, {
      reviews: [
        { opId: 'good-rev', cueId: cue.id, grade: 4, reviewedAt },
        { opId: 'bad-rev', cueId: 'non-existent-cue-id', grade: 3, reviewedAt },
      ],
    });
    assert.equal(res.appliedCues, 1);
    assert.ok(Array.isArray(res.acknowledged?.reviews) && res.acknowledged.reviews.includes('good-rev'), 'good op must be acknowledged');
    assert.ok(!res.acknowledged.reviews.includes('bad-rev'), 'failed op must NOT be acknowledged so client retains it');
    assert.ok(Array.isArray(res.rejected) && res.rejected.some((f) => f.opId === 'bad-rev'), 'failed op must be explicitly reported');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('L5 Update Rollback & Channel Health Verification: /api/health returns exact channel bundleId and SQLite snapshot restores cleanly', () => {
  const prevCh = process.env.JACKYUN_CHANNEL;
  process.env.JACKYUN_CHANNEL = 'beta';
  try {
    let statusCode = 0;
    let body = '';
    handleHealth(
      { method: 'GET' },
      {
        writeHead(code) { statusCode = code; },
        end(payload) { body = String(payload || ''); },
      },
    );
    assert.equal(statusCode, 200);
    const parsed = JSON.parse(body);
    assert.equal(parsed.result.channel, 'beta');
    assert.equal(parsed.result.bundleId, 'top.jackyun.desktop.beta');
  } finally {
    if (prevCh === undefined) delete process.env.JACKYUN_CHANNEL;
    else process.env.JACKYUN_CHANNEL = prevCh;
  }

  // Simulate pre-update snapshot -> bad migration corrupts DB -> rollback restores exact original DB
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-l5-rollback-'));
  try {
    const dbFile = path.join(tmpDir, 'learning.sqlite');
    fs.writeFileSync(dbFile, 'ORIGINAL_VALID_SQLITE_SNAPSHOT');
    const snap = snapshotSqliteDatabasesBeforeUpdate(tmpDir, 'bad-upd-1');
    fs.writeFileSync(dbFile, 'CORRUPTED_SCHEMA_MIGRATION');
    fs.copyFileSync(path.join(snap.snapDir, 'learning.sqlite'), dbFile);
    assert.equal(fs.readFileSync(dbFile, 'utf8'), 'ORIGINAL_VALID_SQLITE_SNAPSHOT');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
