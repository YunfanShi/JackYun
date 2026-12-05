import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installPackage, rollbackPackage } from '../src/package-store.mjs';

test('installs immutable versions, rejects corruption, and rolls back', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-packages-'));
  try {
    const store = join(root, 'store');
    async function make(version, content) {
      const dir = join(root, version); await mkdir(dir);
      await writeFile(join(dir, 'index.html'), content);
      await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 1, id: 'example', version, files: { 'index.html': createHash('sha256').update(content).digest('hex') } }));
      return dir;
    }
    const one = await make('1.0.0', 'first');
    const two = await make('1.1.0', 'second');
    assert.equal((await installPackage(store, one)).previous, null);
    assert.equal((await installPackage(store, two)).previous, '1.0.0');
    await assert.rejects(installPackage(store, two));
    const bad = await make('1.2.0', 'valid');
    await writeFile(join(bad, 'index.html'), 'modified');
    await assert.rejects(installPackage(store, bad), /checksum/);
    assert.equal(JSON.parse(await readFile(join(store, 'example/state.json'), 'utf8')).active, '1.1.0');
    assert.deepEqual(await rollbackPackage(store, 'example'), { active: '1.0.0', previous: '1.1.0' });
    assert.equal(await readFile(join(store, 'example/versions/1.0.0/index.html'), 'utf8'), 'first');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects paths outside the package', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-packages-'));
  try {
    const dir = join(root, 'source'); await mkdir(dir);
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 1, id: 'example', version: '1.0.0', files: { '../escape': 'a'.repeat(64) } }));
    await assert.rejects(installPackage(join(root, 'store'), dir), /Invalid package file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
