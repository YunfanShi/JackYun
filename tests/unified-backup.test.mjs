import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { openCueImages } = require('../src/cue-image-store.cjs');
const { openWorkspace } = require('../src/workspace-store.cjs');
const { openLearningDb } = require('../src/learning-db.cjs');
const { openModuleKv } = require('../src/module-runtime.cjs');
const { exportUnifiedBackup, previewUnifiedImport, applyUnifiedImport } = require('../src/unified-backup.cjs');

const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

test('unified backup includes learning.sqlite, previews without mutating, and safely restores all stores', async () => {
  const dirA = await mkdtemp(join(tmpdir(), 'jackyun-backup-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'jackyun-backup-b-'));
  try {
    const cuesA = openCueImages(dirA);
    const wsA = openWorkspace(dirA);
    const learningA = openLearningDb(dirA);
    const kvA = openModuleKv(dirA, 'sample-notes');
    const rawLearning = JSON.stringify({ schemaVersion: 1, cues: [{ id: 'cue-1', prompt: 'P1', subjectName: 'CS', unit: '1' }] });
    cuesA.add('cue-1', samplePng);
    wsA.save(rawLearning);
    learningA.syncFromWorkspaceJson(rawLearning);
    kvA.set('n1', 'hello from v1');

    const archive = exportUnifiedBackup(dirA);
    assert.equal(archive.format, 'jackyun-desktop-backup-v1');
    assert.equal(archive.cueImages.images.length, 1);
    assert.equal(archive.learningDbRaw, rawLearning);
    assert.equal(archive.moduleData['sample-notes'].length, 1);

    // Preview on clean dirB must not write anything
    const preview = previewUnifiedImport(dirB, archive);
    assert.equal(preview.valid, true);
    assert.equal(preview.newCueImages, 1);
    assert.equal(preview.duplicateCueImages, 0);
    assert.equal(preview.snapshotCueCount, 1);
    assert.equal(preview.hasLearningDb, true);
    assert.equal(preview.learningDbCueCount, 1);
    assert.deepEqual(preview.moduleSummary, [{ id: 'sample-notes', keyCount: 1 }]);
    assert.equal(openCueImages(dirB).backup().images.length, 0);
    assert.equal(openLearningDb(dirB).getStats().totalCues, 0);

    // Apply import with existing browser learning data -> creates safety snapshot first, restores all stores including learning.sqlite
    const currentRaw = JSON.stringify({ schemaVersion: 1, cues: [{ id: 'existing', prompt: 'Old', subjectName: 'Math', unit: '1' }] });
    const applied = applyUnifiedImport(dirB, archive, currentRaw);
    assert.ok(applied.safetySnapshotId);
    assert.equal(applied.restoredImages.added, 1);
    assert.equal(applied.restoredLearningDb.cueCount, 1);
    assert.equal(applied.restoredModuleKeys, 1);
    assert.equal(openLearningDb(dirB).getStats().totalCues, 1);
    assert.equal(openModuleKv(dirB, 'sample-notes').get('n1').value, 'hello from v1');
    assert.equal(openWorkspace(dirB).list().length, 2);

    // Re-previewing same archive now detects duplicate image
    const preview2 = previewUnifiedImport(dirB, archive);
    assert.equal(preview2.newCueImages, 0);
    assert.equal(preview2.duplicateCueImages, 1);

    // Corrupted archive must fail pre-flight without leaving partial image or module writes
    const dirC = await mkdtemp(join(tmpdir(), 'jackyun-backup-c-'));
    try {
      const brokenArchive = {
        ...archive,
        learningDbRaw: JSON.stringify({ schemaVersion: 1, cues: 'broken-not-array' }),
      };
      assert.throws(() => applyUnifiedImport(dirC, brokenArchive, ''), /缺少有效的 cues 数组/);
      assert.equal(openCueImages(dirC).backup().images.length, 0);
      assert.equal(openLearningDb(dirC).getStats().totalCues, 0);
    } finally {
      await rm(dirC, { recursive: true, force: true });
    }
  } finally {
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});
