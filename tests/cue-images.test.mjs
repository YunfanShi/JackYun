import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { openCueImages } = createRequire(import.meta.url)('../src/cue-image-store.cjs');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';

test('images persist across restarts and backup restore merges without duplicates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cue-images-'));
  const restoredDir = await mkdtemp(join(tmpdir(), 'cue-images-restore-'));
  try {
    let store = openCueImages(dir);
    const image = store.add('cue-1', png);
    assert.equal(store.list('cue-1')[0].dataUrl, png);
    assert.deepEqual(store.list('cue-2'), []);
    const backup = store.backup(); store.close();
    store = openCueImages(dir);
    assert.equal(store.list('cue-1')[0].id, image.id);
    assert.deepEqual(store.restore(backup), { added: 0, total: 1 });
    const second = openCueImages(restoredDir);
    assert.deepEqual(second.restore(backup), { added: 1, total: 1 });
    assert.equal(second.list('cue-1')[0].dataUrl, png);
    assert.equal(second.remove('wrong-cue', image.id), 0);
    assert.equal(second.remove('cue-1', image.id), 1);
    second.close(); store.close();
  } finally { await rm(dir, { recursive: true, force: true }); await rm(restoredDir, { recursive: true, force: true }); }
});

test('invalid backup does not partially insert images', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cue-images-'));
  try {
    const store = openCueImages(dir);
    const valid = { id: 'one', cueId: 'cue-1', dataUrl: png, createdAt: '2026-01-01T00:00:00.000Z' };
    assert.throws(() => store.restore({ version: 1, images: [valid, { ...valid, id: 'two', dataUrl: 'data:image/png;base64,AAAA' }] }));
    assert.deepEqual(store.list('cue-1'), []);
    for (let i = 0; i < 100; i++) store.add('cue-full', png);
    assert.throws(() => store.add('cue-full', png), /最多/);
    assert.throws(() => store.restore({ version: 1, images: [valid, { ...valid, id: 'other', cueId: 'cue-full' }] }), /未导入/);
    assert.deepEqual(store.list('cue-1'), []);
    store.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
