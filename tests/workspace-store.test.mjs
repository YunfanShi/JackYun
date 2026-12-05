import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { openWorkspace } = createRequire(import.meta.url)('../src/workspace-store.cjs');

test('learning snapshots preserve original data and index CUEs by subject', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-db-'));
  try {
    let store = openWorkspace(dir);
    const raw = JSON.stringify({ schemaVersion: 1, cues: [{ id: 'one', prompt: '定义', subjectName: '数学', unit: '函数' }, { id: 'two', prompt: '解释', subjectName: '数学', unit: '代数' }], other: { preserve: true } });
    const first = store.save(raw);
    assert.equal(first.cueCount, 2);
    assert.equal(store.save(raw).existing, true);
    assert.equal(store.list().length, 1);
    assert.deepEqual(store.subjects(first.id).map((r) => ({ ...r })), [{ subject: '数学', count: 2 }]);
    store.close(); store = openWorkspace(dir);
    assert.equal(store.read(first.id), raw);
    assert.throws(() => store.save(JSON.stringify({ schemaVersion: 1, cues: [{ id: 'duplicate', prompt: 'A' }, { id: 'duplicate', prompt: 'B' }] })), /重复/);
    assert.equal(store.list().length, 1);
    store.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
