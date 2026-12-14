import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { openLearningDb } = require('../src/learning-db.cjs');
const { openCueImages } = require('../src/cue-image-store.cjs');
const { exportUnifiedBackup, applyUnifiedImport } = require('../src/unified-backup.cjs');

const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

test('Phase 2: idempotent browser-to-SQLite migration, primary source guard, full CUE lifecycle across restarts, and image link preservation', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-phase2-'));
  const restoreDir = await mkdtemp(join(tmpdir(), 'jackyun-phase2-restore-'));
  try {
    let db = openLearningDb(dataDir);

    // Cannot switch to sqlite-primary before verified migration
    assert.throws(() => db.setPrimarySource('sqlite-primary'), /请先执行并完成浏览器数据到 SQLite 的校验迁移/);

    const initialBrowserState = {
      schemaVersion: 1,
      extraMeta: 'keep-ai-compatible',
      cues: [
        { id: 'cue-a', subjectId: 'cs', subjectName: 'Computer Science', unit: 'Algorithms', prompt: 'Merge sort complexity', answer: 'O(n log n)', type: 'definition', markingPoints: ['divide and conquer'], intervalDays: 3, easeFactor: 2.5, streak: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
        { id: 'cue-b', subjectId: 'phy', subjectName: 'Physics', unit: 'Waves', prompt: 'Superposition principle', answer: 'Vector sum of displacements', type: 'definition', markingPoints: ['vector sum'], intervalDays: 1, easeFactor: 2.5, streak: 0, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
      ],
      cueReviews: [
        { id: 'rev-1', cueId: 'cue-a', subjectId: 'cs', subjectName: 'Computer Science', status: 'stable', reviewedAt: '2026-12-02T10:00:00Z', nextReviewDate: '2026-12-05', intervalDays: 3, easeFactor: 2.5 },
      ],
    };
    const rawBrowser = JSON.stringify(initialBrowserState);

    // Run migration twice -> must be 100% idempotent with zero duplicates
    const m1 = db.migrateFromBrowserJson(rawBrowser);
    assert.equal(m1.cueCount, 2);
    assert.equal(m1.reviewCount, 1);
    const m2 = db.migrateFromBrowserJson(rawBrowser);
    assert.equal(m2.cueCount, 2);
    assert.equal(m2.reviewCount, 1);

    // Attach image to cue-a
    openCueImages(dataDir).add('cue-a', samplePng);

    // Switch primary source to sqlite-primary, then verify reversible rollback to browser and back
    assert.equal(db.setPrimarySource('sqlite-primary').mode, 'sqlite-primary');
    assert.equal(db.setPrimarySource('browser').mode, 'browser');
    assert.equal(db.setPrimarySource('sqlite-primary').mode, 'sqlite-primary');

    // Complete CUE workflow on SQLite: create -> edit -> review
    const created = db.createCue({ id: 'cue-c', subjectName: 'Math', unit: 'Calculus', prompt: 'Derivative of sin(x)', answer: 'cos(x)' });
    assert.equal(created.id, 'cue-c');
    const edited = db.updateCue('cue-c', { prompt: 'Derivative of sin(x) with respect to x', answer: 'cos(x) (radians)' });
    assert.equal(edited.version, 2);
    const reviewed = db.recordCueReview({ cueId: 'cue-c', status: 'stable', note: 'Recalled cleanly' });
    assert.equal(reviewed.cue.status, 'stable');
    assert.equal(reviewed.cue.streak, 1);

    // Close DB and reopen (simulating full app restart)
    db.close();
    db = openLearningDb(dataDir);

    const statusAfterRestart = db.getMigrationStatus();
    assert.equal(statusAfterRestart.mode, 'sqlite-primary');
    assert.equal(statusAfterRestart.counts.cues, 3);
    assert.equal(statusAfterRestart.counts.cueReviews, 2);
    assert.equal(statusAfterRestart.integrityOk, true);

    const cueCReviews = db.listCueReviews('cue-c');
    assert.equal(cueCReviews.length, 1);
    assert.equal(cueCReviews[0].status, 'stable');

    // AI JSON export stays 100% compatible and includes new cue + review + preserved extraMeta
    const exportedJson = JSON.parse(db.exportWorkspaceJson());
    assert.equal(exportedJson.extraMeta, 'keep-ai-compatible');
    assert.equal(exportedJson.cues.length, 3);
    assert.equal(exportedJson.cueReviews.length, 2);
    assert.ok(exportedJson.cues.some((c) => c.id === 'cue-c' && c.prompt.includes('with respect to x')));

    // Unified backup + restore preserves CUEs, reviews, AND CUE-image linkage
    const backup = exportUnifiedBackup(dataDir);
    const restored = applyUnifiedImport(restoreDir, backup, '');
    assert.equal(restored.restoredImages.added, 1);
    assert.equal(restored.restoredLearningDb.cueCount, 3);
    assert.equal(restored.restoredLearningDb.reviewCount, 2);
    assert.equal(openCueImages(restoreDir).list('cue-a').length, 1);
    assert.equal(openLearningDb(restoreDir).listCueReviews('cue-c').length, 1);

    db.close();
    openLearningDb(restoreDir).close();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(restoreDir, { recursive: true, force: true });
  }
});

test('SQL primary switching checkpoints the verified workspace and stale task snapshots cannot regress exports', async () => {
  const { EventEmitter } = await import('node:events');
  const { readdir, readFile } = await import('node:fs/promises');
  const { handleSqlApi } = require('../src/sql-api.cjs');
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-primary-checkpoint-'));
  const previousDataDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  process.env.JACKYUN_DESKTOP_DATA_DIR = dataDir;
  let db;
  try {
    db = openLearningDb(dataDir);
    const raw = JSON.stringify({ cues: [{ id: 'cue-a', subjectName: 'Math', prompt: 'Recall' }] });
    db.migrateFromBrowserJson(raw);
    db.createManualTasks([{ id: 'task-a', title: 'Latest task', date: '2026-12-12' }]);
    const stale = JSON.parse(db.exportWorkspaceJson());
    stale.manualTasks[0].title = 'Stale task';
    stale.manualTasks[0].updatedAt = '2020-01-01T00:00:00Z';
    db.syncFromWorkspaceJson(JSON.stringify(stale));
    assert.equal(JSON.parse(db.exportWorkspaceJson()).manualTasks[0].title, 'Latest task');
    openCueImages(dataDir).add('cue-a', samplePng);

    const request = new EventEmitter();
    request.method = 'POST';
    request.headers = { 'content-type': 'application/json' };
    let status;
    let result;
    handleSqlApi(request, {
      writeHead(code) { status = code; },
      end(body) { result = JSON.parse(body); },
    });
    request.emit('data', Buffer.from(JSON.stringify({ action: 'set-primary', mode: 'sqlite-primary' })));
    request.emit('end');
    assert.equal(status, 200, JSON.stringify(result));
    assert.equal(result.result.mode, 'sqlite-primary');
    const backupDir = join(dataDir, 'backups');
    const file = (await readdir(backupDir)).find(name => name.startsWith('pre-source-switch-'));
    assert.ok(file);
    const archive = JSON.parse(await readFile(join(backupDir, file), 'utf8'));
    assert.equal(JSON.parse(archive.learningDbRaw).manualTasks[0].title, 'Latest task');
    assert.deepEqual(archive.cueImages, openCueImages(dataDir).backup());
  } finally {
    if (previousDataDir === undefined) delete process.env.JACKYUN_DESKTOP_DATA_DIR;
    else process.env.JACKYUN_DESKTOP_DATA_DIR = previousDataDir;
    db?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
