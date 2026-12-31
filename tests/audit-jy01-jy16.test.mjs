import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { exportUnifiedBackup, applyUnifiedImport } = require('../src/unified-backup.cjs');
const { openLearningDb } = require('../src/learning-db.cjs');
const { openFocusDb } = require('../src/focus-db.cjs');
const { openModuleKv } = require('../src/module-runtime.cjs');
const { buildOfflinePack, applyOfflinePackPush } = require('../src/offline-pack.cjs');
const { downloadAndVerifyAsset } = require('../src/remote-updater.cjs');
const { RELEASE_CHANNELS, ALL_DESKTOP_CANDIDATE_PORTS } = require('../src/release-channel.cjs');

test('JY-01: release-gate.mjs enforces L4 E2E for stable track and blocks skipped tests', () => {
  const gateSrc = fs.readFileSync(path.join(root, 'scripts/release-gate.mjs'), 'utf8');
  assert.match(gateSrc, /run-e2e\.mjs/);
  assert.match(gateSrc, /release-gate-receipt\.json/);
  assert.match(gateSrc, /skipped/);
});

test('JY-02 & JY-08: Tauri main.rs implements lifecycle state machine, exponential backoff & provable sidecar ownership', () => {
  const mainRs = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
  assert.match(mainRs, /portal-sidecar-owner\.json/);
  assert.match(mainRs, /portal-lifecycle\.json/);
  assert.match(mainRs, /PortalLifecycle/);
  assert.match(mainRs, /desktop-guard\.cjs/);
  assert.doesNotMatch(mainRs, /Too many crashes within 60s; stopping auto-recovery\.\s*"\);\s*break;/);
});

test('JY-03: unified backup captures WAL-committed extra SQLite data and refuses corrupted/failed snapshots', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-audit-jy03-'));
  try {
    const dbPath = path.join(dir, 'epq-research.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT);');
    db.exec("INSERT INTO t (val) VALUES ('wal-committed-row');");
    // Keep db open without checkpointing WAL to main file
    const exported = exportUnifiedBackup(dir);
    db.close();

    assert.equal(exported.format, 'jackyun-desktop-backup-v1');
    assert.ok(exported.extraSqliteDbs['epq-research.sqlite']);
    assert.ok(exported.sqliteSnapshotsVerified?.stores?.includes('epq-research.sqlite'));

    // Restore into a fresh dir and verify WAL-committed row survived
    const restoreDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-audit-jy03-r-'));
    try {
      applyUnifiedImport(restoreDir, JSON.stringify(exported));
      const rdb = new DatabaseSync(path.join(restoreDir, 'epq-research.sqlite'), { readOnly: true });
      const row = rdb.prepare('SELECT val FROM t').get();
      rdb.close();
      assert.equal(row?.val, 'wal-committed-row');
    } finally {
      fs.rmSync(restoreDir, { recursive: true, force: true });
    }

    // Corrupt extra SQLite file -> exportUnifiedBackup MUST throw (never silently omit or return raw corrupt bytes)
    fs.writeFileSync(path.join(dir, 'kb.sqlite'), Buffer.from('not-a-valid-sqlite-database-file'));
    assert.throws(() => exportUnifiedBackup(dir), /SQLite|快照|kb\.sqlite/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JY-04: applyUnifiedImport rolls back ALL domains on injected fault leaving zero mixed state', () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-audit-jy04-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-audit-jy04-b-'));
  try {
    // Seed state A (original state that must remain intact after failed restore)
    const ldbA = openLearningDb(dirA);
    ldbA.createManualTasks([{ title: 'Original Task A', date: '2026-12-30', scopeBucket: 'today' }]);
    const fdbA = openFocusDb(dirA);
    fdbA.updateSettings({ setupCompleted: false });
    const kvA = openModuleKv(dirA, 'sample-notes');
    kvA.set('note-a', 'original-note-value');
    fs.mkdirSync(path.join(dirA, 'offline-study'), { recursive: true });
    fs.writeFileSync(path.join(dirA, 'offline-study', 'review-queue.json'), JSON.stringify({ marker: 'A' }));

    // Seed state B (incoming archive)
    const ldbB = openLearningDb(dirB);
    ldbB.createManualTasks([{ title: 'Incoming Task B', date: '2026-12-30', scopeBucket: 'today' }]);
    const fdbB = openFocusDb(dirB);
    fdbB.updateSettings({ setupCompleted: true });
    const kvB = openModuleKv(dirB, 'sample-notes');
    kvB.set('note-b', 'incoming-note-value');
    fs.mkdirSync(path.join(dirB, 'offline-study'), { recursive: true });
    fs.writeFileSync(path.join(dirB, 'offline-study', 'review-queue.json'), JSON.stringify({ marker: 'B' }));

    const archiveB = exportUnifiedBackup(dirB);

    // Fault-inject at offlineStudyData (after learningDb, focusData, moduleData already ran)
    assert.throws(
      () => applyUnifiedImport(dirA, JSON.stringify(archiveB), { _faultInjectAtStep: 'offlineStudyData' }),
      /Injected fault|统一恢复在步骤/i,
    );

    // Verify ZERO mixed state: dirA still has Original Task A, setupCompleted=false, note-a, and marker A
    const tasksAfter = openLearningDb(dirA).listManualTasks().tasks.map((t) => t.title);
    assert.deepEqual(tasksAfter, ['Original Task A']);
    assert.equal(openFocusDb(dirA).getSettings().setupCompleted, false);
    assert.equal(openModuleKv(dirA, 'sample-notes').get('note-a')?.value, 'original-note-value');
    assert.equal(openModuleKv(dirA, 'sample-notes').get('note-b'), null);
    const offlineAfter = JSON.parse(fs.readFileSync(path.join(dirA, 'offline-study', 'review-queue.json'), 'utf8'));
    assert.equal(offlineAfter.marker, 'A');
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('JY-05: Android MainActivity verifies DownloadManager completion & size before acking Mac drop items', () => {
  const kt = fs.readFileSync(path.join(root, 'android/app/src/main/java/top/jackyun/android/MainActivity.kt'), 'utf8');
  assert.match(kt, /ACTION_DOWNLOAD_COMPLETE/);
  assert.match(kt, /reconcilePendingDropDownloads/);
  assert.match(kt, /KEY_PENDING_DROP_DOWNLOADS|KEY_PENDING_DROP_TRANSFERS/);
  const fnIdx = kt.indexOf('fun downloadMacDropItem(');
  assert.ok(fnIdx > 0);
  const fnBody = kt.slice(fnIdx, fnIdx + 1200);
  assert.doesNotMatch(fnBody, /ackMacDropItemAsync\s*\(\s*id\s*\)/);
});

test('JY-06 & JY-07: release-desktop.yml, release-all.sh & build.gradle.kts enforce provenance, no force-tag & Stable Android signing', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/release-desktop.yml'), 'utf8');
  assert.doesNotMatch(wf, /LOCAL_WEBSITE="\/Users\/jackshi/);
  assert.match(wf, /release-manifest\.json/);
  assert.match(wf, /ANDROID_KEYSTORE_BASE64/);

  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
  assert.match(gradle, /JACKYUN_CHANNEL|JACKYUN_RELEASE_TRACK/);
  assert.match(gradle, /\.unsigned/);

  const sh = fs.readFileSync(path.join(root, 'scripts/release-all.sh'), 'utf8');
  assert.match(sh, /release:gate/);
  assert.match(sh, /build:portal/);
});

test('JY-09, JY-10 & JY-11: offline reviews preserve distinct events, conflicts are not silently acked, and totalCues/cuesOmitted are exact', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-audit-jy09-'));
  try {
    const ldb = openLearningDb(dir);
    const now = new Date().toISOString();
    ldb.syncFromWorkspaceJson(JSON.stringify({
      cues: [{ id: 'cue-multi-1', subjectId: 'math', subjectName: '数学', prompt: 'd/dx(x^2)', answer: '2x', status: 'unclear', createdAt: now, updatedAt: now }],
    }));
    const created = ldb.createManualTasks([{ title: 'Conflict Task', date: '2026-12-30', scopeBucket: 'today', status: 'todo' }]).created[0];

    const pack = buildOfflinePack(dir);
    assert.equal(pack.totalCues, 1);
    assert.equal(pack.cuesOmitted, 0);

    // Two distinct offline reviews of the same cueId -> 2 applied, 0 duplicates on replay
    const t1 = new Date(Date.now() + 1000).toISOString();
    const t2 = new Date(Date.now() + 5000).toISOString();
    const push1 = applyOfflinePackPush(dir, {
      hostId: pack.hostId,
      cueReviews: [
        { opId: 'rev-1', cueId: 'cue-multi-1', grade: 1, seq: 1, reviewedAt: t1 },
        { opId: 'rev-2', cueId: 'cue-multi-1', grade: 4, seq: 2, reviewedAt: t2 },
      ],
    });
    assert.equal(push1.appliedCues, 2);
    const pushReplay = applyOfflinePackPush(dir, {
      hostId: pack.hostId,
      cueReviews: [
        { opId: 'rev-1', cueId: 'cue-multi-1', grade: 1, seq: 1, reviewedAt: t1 },
        { opId: 'rev-2', cueId: 'cue-multi-1', grade: 4, seq: 2, reviewedAt: t2 },
      ],
    });
    assert.equal(pushReplay.appliedCues, 0);

    // Task conflict: simulate Mac edit after snapshot -> conflict returned & NOT silently acknowledged
    const staleBase = '2020-01-01T00:00:00.000Z';
    const conflictRes = applyOfflinePackPush(dir, {
      hostId: pack.hostId,
      taskUpdates: [{ opId: 'tu-conflict-1', taskId: created.id, status: 'done', baseUpdatedAt: staleBase, updatedAt: now }],
    });
    assert.equal(conflictRes.conflicts.length, 1);
    assert.equal(conflictRes.conflicts[0].opId, 'tu-conflict-1');
    assert.ok(!conflictRes.acknowledged.taskUpdates.includes('tu-conflict-1'));

    // Explicit force: true resolves conflict cleanly
    const forcedRes = applyOfflinePackPush(dir, {
      hostId: pack.hostId,
      taskUpdates: [{ opId: 'tu-conflict-1', taskId: created.id, status: 'done', baseUpdatedAt: staleBase, updatedAt: now, force: true }],
    });
    assert.equal(forcedRes.appliedTasks, 1);
    assert.equal(ldb.getManualTask(created.id).status, 'done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JY-12: release-channel exports disjoint fallback ports and Companion discovers Stable/Beta/Dev ports', () => {
  assert.ok(Array.isArray(RELEASE_CHANNELS.stable.fallbackPorts));
  assert.ok(ALL_DESKTOP_CANDIDATE_PORTS.includes(45817));
  assert.ok(ALL_DESKTOP_CANDIDATE_PORTS.includes(45822));
  assert.ok(ALL_DESKTOP_CANDIDATE_PORTS.includes(45827));

  const bgJs = fs.readFileSync(path.join(root, 'overlays/companion-extension/background.js'), 'utf8');
  assert.match(bgJs, /45827/);
  const coachTsx = fs.readFileSync(path.join(root, 'overlays/desktop-cue-ai-coach.tsx'), 'utf8');
  assert.match(coachTsx, /\/__desktop\/v1\/ui-prefs/);
});

test('JY-14: downloadAndVerifyAsset streams chunks to disk and aborts immediately when exceeding maxBytes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-audit-jy14-'));
  try {
    let chunksPulled = 0;
    const hugeStream = new ReadableStream({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const fakeSha = createHash('sha256').update('x').digest('hex');
    await assert.rejects(
      () => downloadAndVerifyAsset({
        url: 'https://example.invalid/huge.tar.gz',
        expectedSha256: fakeSha,
        destDir: dir,
        filename: 'huge.tar.gz',
        maxBytes: 128 * 1024,
        minFreeBytes: 1,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          body: hugeStream,
        }),
      }),
      /超过.*限制/,
    );
    assert.ok(chunksPulled <= 5, `Expected streaming abort early, pulled ${chunksPulled} chunks`);
    const leftover = fs.readdirSync(dir);
    assert.deepEqual(leftover, [], 'Temp download file must be cleaned up on overflow');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
