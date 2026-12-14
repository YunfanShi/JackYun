import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { openLearningDb } = require('../src/learning-db.cjs');
const { handleSqlApi } = require('../src/sql-api.cjs');
const { openCueImages } = require('../src/cue-image-store.cjs');

const samplePng =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

function invokeSqlApi(payload) {
  const req = new EventEmitter();
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json' };
  let status = 0;
  let body = null;
  handleSqlApi(req, {
    writeHead(code) {
      status = code;
    },
    end(raw) {
      body = JSON.parse(raw);
    },
  });
  req.emit('data', Buffer.from(JSON.stringify(payload)));
  req.emit('end');
  return { status, body };
}

test('SQLite sync boundary blocks stale snapshot overwrites with 409 SYNC_CONFLICT and preserves newer CUEs on legacy sync', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-cue-sync-boundary-'));
  const prevDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  process.env.JACKYUN_DESKTOP_DATA_DIR = dataDir;
  let db;
  try {
    db = openLearningDb(dataDir);
    const baseline = {
      schemaVersion: 1,
      cues: [
        {
          id: 'cue-1',
          subjectName: 'Computer Science',
          unit: 'Unit 1',
          prompt: 'Initial prompt',
          answer: 'Initial answer',
          version: 1,
          updatedAt: '2026-12-14T08:00:00.000Z',
        },
        {
          id: 'cue-2',
          subjectName: 'Physics',
          unit: 'Waves',
          prompt: 'Define coherence',
          answer: 'Constant phase difference',
          version: 1,
          updatedAt: '2026-12-14T08:00:00.000Z',
        },
      ],
      cueReviews: [],
    };
    const initRes = invokeSqlApi({ action: 'sync', raw: JSON.stringify(baseline) });
    assert.equal(initRes.status, 200);
    const h0 = initRes.body.result.sourceHash;
    assert.ok(h0);

    // Window A saves with baseline H0 -> succeeds with H1
    const winAState = structuredClone(baseline);
    winAState.cues[0].prompt = 'Window A';
    winAState.cues[0].version = 2;
    winAState.cues[0].updatedAt = '2026-12-14T10:00:00.000Z';
    const resA = invokeSqlApi({
      action: 'sync',
      raw: JSON.stringify(winAState),
      expectedSourceHash: h0,
    });
    assert.equal(resA.status, 200);
    const h1 = resA.body.result.sourceHash;
    assert.notEqual(h1, h0);

    // Window B tries to save with stale baseline H0 -> blocked with 409 SYNC_CONFLICT
    const winBState = structuredClone(baseline);
    winBState.cues[0].prompt = 'Window B';
    winBState.cues[0].version = 2;
    winBState.cues[0].updatedAt = '2026-12-14T09:30:00.000Z';
    const resB = invokeSqlApi({
      action: 'sync',
      raw: JSON.stringify(winBState),
      expectedSourceHash: h0,
    });
    assert.equal(resB.status, 409);
    assert.equal(resB.body.code, 'SYNC_CONFLICT');
    assert.equal(resB.body.currentSourceHash, h1);
    assert.equal(resB.body.expectedSourceHash, h0);

    // Verify Window A's edit is completely untouched
    const snapAfterConflict = invokeSqlApi({ action: 'export-snapshot' });
    assert.equal(snapAfterConflict.status, 200);
    assert.equal(snapAfterConflict.body.result.sourceHash, h1);
    const parsedAfterConflict = JSON.parse(snapAfterConflict.body.result.raw);
    assert.equal(parsedAfterConflict.cues.find((c) => c.id === 'cue-1').prompt, 'Window A');

    // Unversioned HTTP sync caller WITHOUT expectedSourceHash is now rejected with 409 SYNC_CONFLICT
    const legacyStale = structuredClone(baseline);
    legacyStale.cues[0].prompt = 'Legacy stale Window B';
    legacyStale.cues[0].version = 1;
    legacyStale.cues[0].updatedAt = '2026-12-14T09:00:00.000Z';
    const unversionedHttpRes = invokeSqlApi({ action: 'sync', raw: JSON.stringify(legacyStale) });
    assert.equal(unversionedHttpRes.status, 409);
    assert.equal(unversionedHttpRes.body.code, 'SYNC_CONFLICT');
    assert.equal(unversionedHttpRes.body.currentSourceHash, h1);

    // Internal/direct legacy sync without requireVersion still preserves newer CUEs
    const legacyDirect = db.syncFromWorkspaceJson(JSON.stringify(legacyStale));
    assert.equal(legacyDirect.keptNewerSqlCueData, true);
    const afterLegacy = JSON.parse(db.exportWorkspaceJson());
    assert.equal(afterLegacy.cues.find((c) => c.id === 'cue-1').prompt, 'Window A');
  } finally {
    if (prevDir === undefined) delete process.env.JACKYUN_DESKTOP_DATA_DIR;
    else process.env.JACKYUN_DESKTOP_DATA_DIR = prevDir;
    db?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Real dual-window interleaved CUE edits merge cleanly after 409 SYNC_CONFLICT without losing either window', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-cue-dual-merge-'));
  const prevDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  process.env.JACKYUN_DESKTOP_DATA_DIR = dataDir;
  let db;
  try {
    db = openLearningDb(dataDir);
    const baseState = {
      schemaVersion: 1,
      cues: [
        { id: 'cue-1', subjectName: 'CS', prompt: 'Q1', answer: 'A1', updatedAt: '2026-12-14T08:00:00.000Z' },
        { id: 'cue-2', subjectName: 'CS', prompt: 'Q2', answer: 'A2', updatedAt: '2026-12-14T08:00:00.000Z' },
      ],
      cueReviews: [],
    };
    invokeSqlApi({ action: 'sync', raw: JSON.stringify(baseState) });

    // Both Window A and Window B load the same snapshot H0
    const snapA = invokeSqlApi({ action: 'export-snapshot' }).body.result;
    const snapB = invokeSqlApi({ action: 'export-snapshot' }).body.result;
    assert.equal(snapA.sourceHash, snapB.sourceHash);

    // Window A edits cue-1 and adds rev-a, then saves first
    const localA = JSON.parse(snapA.raw);
    localA.cues[0].prompt = 'Q1 edited by Window A';
    localA.cues[0].updatedAt = '2026-12-14T10:01:00.000Z';
    localA.cueReviews.push({ id: 'rev-a', cueId: 'cue-1', status: 'stable', reviewedAt: '2026-12-14T10:01:00.000Z' });
    const saveA = invokeSqlApi({ action: 'sync', raw: JSON.stringify(localA), expectedSourceHash: snapA.sourceHash });
    assert.equal(saveA.status, 200);

    // Window B concurrently edits cue-2, adds cue-3 and rev-b, tries saving against stale snapB.sourceHash -> 409
    const localB = JSON.parse(snapB.raw);
    localB.cues[1].prompt = 'Q2 edited by Window B';
    localB.cues[1].updatedAt = '2026-12-14T10:02:00.000Z';
    localB.cues.push({ id: 'cue-3', subjectName: 'Math', prompt: 'Q3 from Window B', answer: 'A3', updatedAt: '2026-12-14T10:02:00.000Z' });
    localB.cueReviews.push({ id: 'rev-b', cueId: 'cue-2', status: 'partial', reviewedAt: '2026-12-14T10:02:00.000Z' });

    const firstAttemptB = invokeSqlApi({ action: 'sync', raw: JSON.stringify(localB), expectedSourceHash: snapB.sourceHash });
    assert.equal(firstAttemptB.status, 409);
    assert.equal(firstAttemptB.body.code, 'SYNC_CONFLICT');

    // Window B reloads latest snapshot, applies 3-way merge against snapB baseline, and retries
    const latestSnap = invokeSqlApi({ action: 'export-snapshot' }).body.result;
    const remoteState = JSON.parse(latestSnap.raw);
    const baseCueMap = new Map(JSON.parse(snapB.raw).cues.map((c) => [c.id, c]));
    const mergedCueMap = new Map(remoteState.cues.map((c) => [c.id, c]));
    for (const c of localB.cues) {
      const baseC = baseCueMap.get(c.id);
      if (!baseC || JSON.stringify(c) !== JSON.stringify(baseC)) {
        mergedCueMap.set(c.id, c);
      }
    }
    const reviewMap = new Map(remoteState.cueReviews.map((r) => [r.id, r]));
    for (const r of localB.cueReviews) {
      if (!reviewMap.has(r.id)) reviewMap.set(r.id, r);
    }
    const mergedB = {
      ...remoteState,
      cues: Array.from(mergedCueMap.values()),
      cueReviews: Array.from(reviewMap.values()),
    };

    const retryB = invokeSqlApi({
      action: 'sync',
      raw: JSON.stringify(mergedB),
      expectedSourceHash: latestSnap.sourceHash,
    });
    assert.equal(retryB.status, 200);

    const finalState = JSON.parse(db.exportWorkspaceJson());
    assert.equal(finalState.cues.length, 3);
    assert.equal(finalState.cues.find((c) => c.id === 'cue-1').prompt, 'Q1 edited by Window A');
    assert.equal(finalState.cues.find((c) => c.id === 'cue-2').prompt, 'Q2 edited by Window B');
    assert.equal(finalState.cues.find((c) => c.id === 'cue-3').prompt, 'Q3 from Window B');
    assert.equal(finalState.cueReviews.length, 2);
  } finally {
    if (prevDir === undefined) delete process.env.JACKYUN_DESKTOP_DATA_DIR;
    else process.env.JACKYUN_DESKTOP_DATA_DIR = prevDir;
    db?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Inbox CUE creation with image failure can safely retry without duplicate CUE ID failure or duplicate images', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jackyun-inbox-cue-retry-'));
  const prevDir = process.env.JACKYUN_DESKTOP_DATA_DIR;
  process.env.JACKYUN_DESKTOP_DATA_DIR = dataDir;
  let db;
  let images;
  try {
    db = openLearningDb(dataDir);
    images = openCueImages(dataDir);
    const cuePayload = {
      id: 'companion-cue-clip-99',
      subjectName: '收件箱资料',
      unit: 'example.org',
      prompt: 'Past Paper Q4',
      answer: 'Show working',
      notes: 'https://example.org/q4 · /study/inbox?clip=clip-99',
    };

    // 1. Initial CUE creation succeeds
    const firstCreate = invokeSqlApi({ action: 'cue-create', allowExisting: true, cue: cuePayload });
    assert.equal(firstCreate.status, 200);
    assert.equal(firstCreate.body.result.id, 'companion-cue-clip-99');
    assert.equal(Boolean(firstCreate.body.result.alreadyExisted), false);

    // Strict mode without allowExisting still rejects duplicate IDs
    const strictDup = invokeSqlApi({ action: 'cue-create', cue: cuePayload });
    assert.equal(strictDup.status, 400);
    assert.match(strictDup.body.error, /已存在/);

    // 2. Suppose image upload failed on first attempt (0 images stored). Retry with allowExisting: true
    assert.equal(images.list('companion-cue-clip-99').length, 0);
    const retryCreate = invokeSqlApi({ action: 'cue-create', allowExisting: true, cue: cuePayload });
    assert.equal(retryCreate.status, 200);
    assert.equal(retryCreate.body.result.id, 'companion-cue-clip-99');
    assert.equal(retryCreate.body.result.alreadyExisted, true);

    // 3. Even if the user already manually added a DIFFERENT image to this CUE,
    //    Companion backfill with stable ID + dedupeByContent MUST still attach the original clip image!
    const otherPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const userImg = images.add('companion-cue-clip-99', otherPng, { role: 'example', caption: 'User note photo' });
    assert.equal(userImg.alreadyExisted, false);
    assert.equal(images.list('companion-cue-clip-99').length, 1);

    const stableId = 'companion-img-clip-99';
    const added = images.add('companion-cue-clip-99', samplePng, {
      id: stableId,
      role: 'prompt',
      caption: 'Past Paper Q4',
      dedupeByContent: true,
    });
    assert.equal(added.alreadyExisted, false);
    assert.equal(added.id, stableId);
    assert.equal(added.role, 'prompt');
    assert.equal(images.list('companion-cue-clip-99').length, 2);

    // 4. Subsequent duplicate click / retry after page reload returns alreadyExisted: true without duplicating
    const afterReloadCreate = invokeSqlApi({ action: 'cue-create', allowExisting: true, cue: cuePayload });
    assert.equal(afterReloadCreate.status, 200);
    assert.equal(afterReloadCreate.body.result.alreadyExisted, true);
    const dupAdd = images.add('companion-cue-clip-99', samplePng, {
      id: stableId,
      role: 'prompt',
      caption: 'Past Paper Q4',
      dedupeByContent: true,
    });
    assert.equal(dupAdd.alreadyExisted, true);
    assert.equal(dupAdd.id, stableId);
    assert.equal(images.list('companion-cue-clip-99').length, 2);
  } finally {
    if (prevDir === undefined) delete process.env.JACKYUN_DESKTOP_DATA_DIR;
    else process.env.JACKYUN_DESKTOP_DATA_DIR = prevDir;
    images?.close();
    db?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
