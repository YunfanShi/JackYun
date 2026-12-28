import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { openLearningDb } = require('../src/learning-db.cjs');

test('lost response retries preserve durable task receipts and never duplicate a graded review', () => {
  const path = mkdtempSync(join(tmpdir(), 'jy-mobile-mutations-'));
  let db;
  try {
    db = openLearningDb(path);
    db.syncFromWorkspaceJson(JSON.stringify({ cues: [{ id: 'c1', subjectName: 'Physics', unit: 'Waves', prompt: 'What is diffraction?', answer: 'Wave spreading', status: 'active' }] }));
    const review = { cueId: 'c1', id: 'review-1', rating: 3, reviewedAt: '2026-12-27T09:00:00.000Z' };
    const first = db.recordCueReview(review, 'op-1');
    assert.equal(first.review.fsrsGrade, 3);
    assert.ok(first.cue.fsrsStability > 0);
    assert.ok(first.review.scheduleReason);
    assert.equal(db.recordCueReview(review, 'op-1').cue.streak, first.cue.streak);
    assert.equal(db.recordCueReview(review).cue.streak, first.cue.streak);
    assert.equal(db.listCueReviews('c1').length, 1);
    assert.throws(() => db.recordCueReview({ ...review, rating: 4 }, 'op-1'), /不同内容/);
    assert.throws(() => db.recordCueReview({ ...review, rating: 4 }), /不同内容/);
    const input = [{ id: 'a-task', title: 'Read Chapter 1', type: 'study' }];
    const created = db.createManualTasks(input, 'op-2');
    db.close();
    db = openLearningDb(path);
    assert.deepEqual(db.createManualTasks(input, 'op-2'), created);
    assert.throws(() => db.createManualTasks([{ ...input[0], title: 'Different task' }], 'op-2'), /不同内容/);
    const taskId = created.created[0].id;
    const done = db.updateManualTask(taskId, { status: 'done' }, 'op-3');
    assert.deepEqual(db.updateManualTask(taskId, { status: 'done' }, 'op-3'), done);
    const deleted = db.deleteManualTask(taskId, 'op-4');
    assert.deepEqual(db.deleteManualTask(taskId, 'op-4'), deleted);
  } finally { db?.close(); rmSync(path, { recursive: true, force: true }); }
});

function mockBrowser() {
  const w = new EventTarget();
  const storage = new Map();
  Object.assign(w, { localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  }, location: {hostname:'192.168.1.20'}, setTimeout, clearTimeout, setInterval, clearInterval });
  const d = new EventTarget();
  Object.assign(d, {hidden:false, visibilityState:'visible'});
  globalThis.window = w; globalThis.document = d;
  return w;
}

test('browser probe requires a paired authenticated gateway and is single-flight', async () => {
  const w = mockBrowser();
  const module = await import('../overlays/desktop-lan-sync-engine.ts');
  const requests = [];
  let complete;
  globalThis.fetch = async (path) => {
    requests.push(path);
    return new Promise(resolve => { complete = resolve; });
  };
  let last;
  const probe = module.createLanResilienceProbe(s => { last = s; });
  try {
    w.dispatchEvent(new Event('online'));
    probe.triggerNow();
    assert.deepEqual(requests, ['/__lan_client_info']);
    complete(new Response('{}', { status:401 }));
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(last.online, false);
    assert.equal(last.sessionExpired, true);
    assert.equal(last.reason, 'auth-required');
  } finally { probe.stop(); }
});

test('outbox preserves new writes during a delayed ack and retains explicit rejected writes', async () => {
  mockBrowser();
  const module = await import('../overlays/desktop-lan-sync-engine.ts');
  const sent = [];
  let release;
  globalThis.fetch = async (path, options) => {
    const op = JSON.parse(options.body);
    sent.push(op);
    if (op.action === 'task-create') await new Promise(resolve => { release = resolve });
    if (op.action === 'task-delete') return new Response(JSON.stringify({error:'conflict'}), {status:409});
    return new Response(JSON.stringify({result:{ok:true}}), {status:200});
  };
  const p1 = module.lanSqlMutate({action:'task-create'}, 'create');
  const p2 = module.lanSqlMutate({action:'task-delete'}, 'delete');
  release();
  assert.equal((await p1).queued, false);
  await assert.rejects(p2, /409/);
  const q = module.getLanOutbox();
  assert.equal(q.length, 1);
  assert.equal(q[0].blocked,'HTTP 409');
  assert.equal(sent[1].operationId, q[0].id);
});
