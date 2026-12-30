import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const {
  createStore,
  migration,
  openEpqDb,
  handleEpqScreeningApi,
} = require('../src/epq-store.cjs');
const { exportUnifiedBackup, applyUnifiedImport } = require('../src/unified-backup.cjs');

function loadFrontendSnapshotContext() {
  const epqDir = path.join(root, 'plugins/epq-research');
  const manifest = JSON.parse(fs.readFileSync(path.join(epqDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.id, 'epq-research');
  assert.equal(manifest.entry, 'index.html');
  const page = fs.readFileSync(path.join(epqDir, 'screening.js'), 'utf8');
  const bridge = fs.readFileSync(path.join(epqDir, 'bridge.js'), 'utf8');
  const ctx = vm.createContext({ Blob });
  const run = (code) => vm.runInContext(code, ctx);
  run(page.slice(0, page.indexOf("$('copy').onclick")));
  run(bridge.slice(bridge.indexOf('function checkShape'), bridge.lastIndexOf('init()')));
  return { ctx, run };
}

test('EPQ SQLite store passes migration, 20-slot order, 18-point/N/A scoring, isolation, 409 conflict, and 422 validation', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(migration);
  db.exec(migration); // idempotent migration

  const s = createStore(db, 'test-user/epq-screening-20-v1');
  const other = createStore(db, 'other-user/epq-screening-20-v1');
  assert.equal(s.read().revision, 0);
  assert.equal(s.read().data, null);

  const { ctx, run } = loadFrontendSnapshotContext();
  const d = JSON.parse(run('JSON.stringify(d)'));
  d.runs.forEach((r, i) => Object.assign(r, { a: '1', r: '1', f: '1', reply: `θ,\n"${i}"` }));
  d.models.forEach((m) => Object.assign(m, { cost: '2', api: '2', c0: '1', c1: '1' }));
  ctx.snapshot = d;
  assert.equal(run('checkShape(snapshot); d = snapshot; totals(0).at(-1)'), '18/18 · 100.0%');

  assert.deepEqual(s.write({ revision: 0, data: d }), { revision: 1 });
  assert.deepEqual(s.read().data, d);
  assert.throws(() => s.write({ revision: 0, data: d }), { status: 409 });

  d.runs[0].a = 'N/A';
  d.runs[0].effort = 'Medium';
  assert.equal(run('totals(0).at(-1)'), '17/17 · 100.0%');
  assert.deepEqual(s.write({ revision: 1, data: d }), { revision: 2 });
  assert.equal(other.read().revision, 0);

  const rows = db.prepare('SELECT * FROM epq_runs_v1 ORDER BY seq').all();
  assert.equal(rows.length, 20);
  rows.forEach((r, i) => {
    assert.deepEqual([r.model_index, r.question_no, r.trial], [i % 5, Math.floor(i / 5) % 2 + 1, Math.floor(i / 10) + 1]);
  });
  assert.equal(rows[0].thinking_effort, 'Medium');

  d.runs[1].a = '0';
  assert.equal(run('totals(1)[0]'), 3);
  d.runs[1].a = '';
  assert.equal(run('totals(1).at(-1)'), '—');
  d.runs[1].a = '2';
  assert.throws(() => s.write({ revision: 2, data: d }), { status: 422 });
  assert.throws(() => run('checkShape(snapshot)'));
  assert.equal(s.read().revision, 2);
  db.close();
});

test('handleEpqScreeningApi enforces HTTP contracts (GET/PUT/409/422/400) and integrates with unified backup', async () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-epq-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-epq-b-'));
  try {
    const invoke = (dataDir, method, rawBody = '') =>
      new Promise((resolve) => {
        const req = new EventEmitter();
        req.method = method;
        let status = 0;
        let headers = {};
        let bodyText = '';
        const res = {
          writeHead(code, h) { status = code; headers = h || {}; },
          end(txt) { bodyText = String(txt || ''); resolve({ status, headers, json: JSON.parse(bodyText || '{}') }); },
        };
        handleEpqScreeningApi(req, res, dataDir);
        if (method === 'PUT') {
          if (rawBody) req.emit('data', Buffer.from(rawBody, 'utf8'));
          req.emit('end');
        }
      });

    const g0 = await invoke(dirA, 'GET');
    assert.equal(g0.status, 200);
    assert.equal(g0.headers['Cache-Control'], 'no-store');
    assert.equal(g0.json.revision, 0);

    const { run } = loadFrontendSnapshotContext();
    const validData = JSON.parse(run('JSON.stringify(d)'));
    validData.runs[0] = { version: 'Gemini Helium web', effort: 'Medium', reply: 'Consider gradient = 9', note: 'clean', a: '1', f: '1', r: '1' };

    const p1 = await invoke(dirA, 'PUT', JSON.stringify({ revision: 0, data: validData }));
    assert.equal(p1.status, 200);
    assert.equal(p1.json.revision, 1);

    // Stale revision -> 409 Conflict
    const pConflict = await invoke(dirA, 'PUT', JSON.stringify({ revision: 0, data: validData }));
    assert.equal(pConflict.status, 409);

    // Invalid JSON -> 400
    const pBadJson = await invoke(dirA, 'PUT', '{broken');
    assert.equal(pBadJson.status, 400);

    // Invalid score -> 422
    const invalidData = structuredClone(validData);
    invalidData.runs[0].a = '9';
    const pBadField = await invoke(dirA, 'PUT', JSON.stringify({ revision: 1, data: invalidData }));
    assert.equal(pBadField.status, 422);

    // Unified backup hot-copies epq-research.sqlite and restores cleanly into dirB
    const archive = exportUnifiedBackup(dirA);
    assert.ok(archive.extraSqliteDbs?.['epq-research.sqlite'], 'Unified backup must include epq-research.sqlite');
    applyUnifiedImport(dirB, archive, null);

    const restoredDb = openEpqDb(dirB);
    const restoredStore = createStore(restoredDb);
    const restored = restoredStore.read();
    assert.equal(restored.revision, 1);
    assert.equal(restored.data.runs[0].effort, 'Medium');
    assert.equal(restored.data.runs[0].reply, 'Consider gradient = 9');
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});
