import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { CURRENT_SCHEMA_VERSION, openLearningDb } = require('../src/learning-db.cjs');

test('learning.sqlite migrates cleanly, passes integrity check, indexes CUEs, and preserves AI JSON round-trip', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-learning-db-'));
  try {
    const db = openLearningDb(dataDir);
    const sample = {
      schemaVersion: 1,
      extraAiField: 'preserve-me',
      cues: [
        { id: 'c1', subjectName: 'Computer Science', unit: 'Unit 1', prompt: 'Explain binary search', answer: 'O(log n)', status: 'active' },
        { id: 'c2', subjectName: 'Physics', unit: 'Wave', prompt: 'Define diffraction', answer: 'Spreading of waves', status: 'review' },
        { id: 'c3', subjectName: 'Computer Science', unit: 'Unit 2', prompt: 'What is SQLite WAL?', answer: 'Write-Ahead Logging', status: 'active' },
      ],
    };
    const raw = JSON.stringify(sample);
    const synced = db.syncFromWorkspaceJson(raw);
    assert.equal(synced.cueCount, 3);
    assert.equal(synced.subjectCount, 2);

    const stats = db.getStats();
    assert.equal(stats.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(stats.integrityOk, true);
    assert.equal(stats.totalCues, 3);
    assert.equal(stats.subjects[0].subject, 'Computer Science');
    assert.equal(stats.subjects[0].count, 2);
    assert.ok(stats.recentAudits.length >= 1);

    const search = db.queryCues({ subject: 'Computer Science', query: 'WAL' });
    assert.equal(search.total, 1);
    assert.equal(search.items[0].id, 'c3');

    assert.equal(db.exportWorkspaceJson(), raw);
    db.close();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
