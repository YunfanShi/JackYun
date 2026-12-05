import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { openCueImages } = require('../src/cue-image-store.cjs');
const { openWorkspace } = require('../src/workspace-store.cjs');
const { openModuleKv } = require('../src/module-runtime.cjs');
const { exportUnifiedBackup, previewUnifiedImport, applyUnifiedImport } = require('../src/unified-backup.cjs');

const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

test('unified backup exports, previews without mutating, and safely merges with pre-import snapshot', async () => {
  const dirA = await mkdtemp(join(tmpdir(), 'jackyun-backup-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'jackyun-backup-b-'));
  try {
    const cuesA = openCueImages(dirA);
    const wsA = openWorkspace(dirA);
    const kvA = openModuleKv(dirA, 'sample-notes');
    cuesA.add('cue-1', samplePng);
    wsA.save(JSON.stringify({ schemaVersion: 1, cues: [{ id: 'cue-1', prompt: 'P1', subjectName: 'CS', unit: '1' }] }));
    kvA.set('n1', 'hello from v1');

    const archive = exportUnifiedBackup(dirA);
    assert.equal(archive.format, 'jackyun-desktop-backup-v1');
    assert.equal(archive.cueImages.images.length, 1);
    assert.equal(archive.moduleData['sample-notes'].length, 1);

    // Preview on clean dirB must not write anything
    const preview = previewUnifiedImport(dirB, archive);
    assert.equal(preview.valid, true);
    assert.equal(preview.newCueImages, 1);
    assert.equal(preview.duplicateCueImages, 0);
    assert.equal(preview.snapshotCueCount, 1);
    assert.deepEqual(preview.moduleSummary, [{ id: 'sample-notes', keyCount: 1 }]);
    assert.equal(openCueImages(dirB).backup().images.length, 0);

    // Apply import with existing browser learning data -> creates safety snapshot first, merges all data
    const currentRaw = JSON.stringify({ schemaVersion: 1, cues: [{ id: 'existing', prompt: 'Old', subjectName: 'Math', unit: '1' }] });
    const applied = applyUnifiedImport(dirB, archive, currentRaw);
    assert.ok(applied.safetySnapshotId);
    assert.equal(applied.restoredImages.added, 1);
    assert.equal(applied.restoredModuleKeys, 1);
    assert.equal(openModuleKv(dirB, 'sample-notes').get('n1').value, 'hello from v1');
    assert.equal(openWorkspace(dirB).list().length, 2);

    // Re-previewing same archive now detects duplicate image
    const preview2 = previewUnifiedImport(dirB, archive);
    assert.equal(preview2.newCueImages, 0);
    assert.equal(preview2.duplicateCueImages, 1);
  } finally {
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});
