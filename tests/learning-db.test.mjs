import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { CURRENT_SCHEMA_VERSION, openLearningDb } = require('../src/learning-db.cjs');

test('learning.sqlite validates schema, rejects missing/duplicate/corrupted cues, keeps pre-sync backups, and preserves AI JSON', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-learning-db-'));
  try {
    const db = openLearningDb(dataDir);
    const sample1 = {
      schemaVersion: 1,
      extraAiField: 'preserve-me',
      cues: [
        { id: 'c1', subjectName: 'Computer Science', unit: 'Unit 1', prompt: 'Explain binary search', answer: 'O(log n)', status: 'active' },
        { id: 'c2', subjectName: 'Physics', unit: 'Wave', prompt: 'Define diffraction', answer: 'Spreading of waves', status: 'review' },
        { id: 'c3', subjectName: 'Computer Science', unit: 'Unit 2', prompt: 'What is SQLite WAL?', answer: 'Write-Ahead Logging', status: 'active' },
      ],
    };
    const raw1 = JSON.stringify(sample1);
    const synced1 = db.syncFromWorkspaceJson(raw1);
    assert.equal(synced1.cueCount, 3);
    assert.equal(synced1.subjectCount, 2);

    // Reject missing cues array, non-array cues, missing id, duplicate id, invalid field type, and accidental empty wipe
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1, cues: 'not-an-array' })), /缺少有效的 cues 数组/);
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1 })), /缺少有效的 cues 数组/);
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1, cues: ['bad-item'] })), /格式无效/);
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1, cues: [{ prompt: 'no id' }] })), /缺少有效的字符串 id/);
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1, cues: [{ id: 'dup', prompt: 'A' }, { id: 'dup', prompt: 'B' }] })), /重复的 CUE ID/);
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1, cues: [{ id: 'x1', prompt: 12345 }] })), /prompt 字段类型无效/);
    assert.throws(() => db.syncFromWorkspaceJson(JSON.stringify({ schemaVersion: 1, cues: [] })), /拒绝用空列表覆盖/);

    // Existing 3 cues must remain completely intact
    assert.equal(db.getStats().totalCues, 3);

    // Syncing a valid new version saves a recoverable pre-sync backup
    const raw2 = JSON.stringify({
      schemaVersion: 1,
      cues: [...sample1.cues, { id: 'c4', subjectName: 'Math', unit: 'Calculus', prompt: 'Chain rule', answer: "f'(g(x))g'(x)", status: 'active' }],
    });
    const synced2 = db.syncFromWorkspaceJson(raw2);
    assert.equal(synced2.cueCount, 4);
    const backups = db.listSyncBackups();
    assert.equal(backups.length, 1);
    assert.equal(backups[0].cueCount, 3);

    const stats = db.getStats();
    assert.equal(stats.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(stats.integrityOk, true);
    assert.equal(stats.totalCues, 4);
    assert.equal(stats.backupCount, 1);

    const search = db.queryCues({ subject: 'Computer Science', query: 'WAL' });
    assert.equal(search.total, 1);
    assert.equal(search.items[0].id, 'c3');

    assert.equal(db.exportWorkspaceJson(), raw2);
    db.close();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
