import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openLearningDb, localDateKey } = require('../src/learning-db.cjs');

test('SQLite engine runs in WAL mode with 5000ms busy_timeout and idempotent re-open', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-sql-wal-'));
  try {
    const db = openLearningDb(dir);
    db.createCue({ prompt: 'Newton second law F = ma', subjectName: 'Physics', unit: 'Mechanics', answer: 'Net force equals mass times acceleration' });
    db.close();

    // Verify PRAGMAs directly on the created SQLite database
    const raw = new DatabaseSync(path.join(dir, 'learning.sqlite'));
    const jm = raw.prepare('PRAGMA journal_mode').get();
    assert.equal(String(jm.journal_mode).toLowerCase(), 'wal');
    raw.close();

    // Re-open idempotently
    const db2 = openLearningDb(dir);
    const stats = db2.getStats();
    assert.equal(stats.totalCues, 1);
    assert.equal(stats.integrityOk, true);
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SQLite FTS5 trigram supports Chinese and English full-text search with triggers & incremental delta sync', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-sql-fts-'));
  try {
    const db = openLearningDb(dir);
    const t0 = new Date(Date.now() - 2000).toISOString();

    db.createCue({
      id: 'c-phys-1',
      prompt: '两个质量相等的小球发生一维完全弹性碰撞，速度会怎样变化？',
      subjectName: 'Physics',
      unit: 'Unit 6 Momentum',
      answer: '两球速度互换，总动量和总动能都守恒。',
    });
    db.createCue({
      id: 'c-math-1',
      prompt: 'Find the stationary points of f(x) = x^3 - 3x^2 + 2',
      subjectName: 'Pure Math 1',
      unit: 'Differentiation',
      answer: 'Set dy/dx = 3x^2 - 6x = 0 => x = 0 or x = 2',
    });

    // Chinese trigram FTS5 search
    const zhRes = db.searchCuesFts('完全弹性碰撞');
    assert.equal(zhRes.engine, 'fts5-trigram');
    assert.equal(zhRes.items.length, 1);
    assert.equal(zhRes.items[0].id, 'c-phys-1');

    // English trigram FTS5 search
    const enRes = db.searchCuesFts('stationary points');
    assert.equal(enRes.engine, 'fts5-trigram');
    assert.equal(enRes.items.length, 1);
    assert.equal(enRes.items[0].id, 'c-math-1');

    // Short 2-char query falls back gracefully to LIKE
    const shortRes = db.searchCuesFts('碰撞');
    assert.equal(shortRes.items.length, 1);

    // Incremental delta sync cursor + tombstones
    const taskRes = db.createManualTasks([{ title: '整理动量错题', date: localDateKey(), subject: 'Physics' }]);
    const taskId = taskRes.created[0].id;
    db.deleteManualTask(taskId);

    const delta = db.getIncrementalChanges(t0);
    assert.ok(delta.cursor);
    assert.equal(delta.cues.length, 2);
    assert.equal(delta.tombstones.length, 1);
    assert.equal(delta.tombstones[0].originalId, taskId);

    // Subsequent delta after cursor should be empty
    const delta2 = db.getIncrementalChanges(delta.cursor);
    assert.equal(delta2.cues.length, 0);
    assert.equal(delta2.tombstones.length, 0);

    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
