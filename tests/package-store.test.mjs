import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPackageFromDir,
  installPackage,
  listPackages,
  resolveActivePortal,
  rollbackPackage,
  setPackageEnabled,
  uninstallPackage,
} from '../src/package-store.mjs';

const portalControl = fileURLToPath(new URL('../src/portal-control.cjs', import.meta.url));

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
    await writeFile(join(two, 'index.html'), 'refreshed second');
    const manifestPath = join(two, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.files['index.html'] = createHash('sha256').update('refreshed second').digest('hex');
    await writeFile(manifestPath, JSON.stringify(manifest));
    assert.equal((await installPackage(store, two, { allowOverwriteSameVersion: true })).previous, '1.0.0');
    assert.equal(await readFile(join(store, 'example/versions/1.1.0/index.html'), 'utf8'), 'refreshed second');
    const bad = await make('1.2.0', 'valid');
    await writeFile(join(bad, 'index.html'), 'modified');
    await assert.rejects(installPackage(store, bad), /checksum/);
    assert.equal(JSON.parse(await readFile(join(store, 'example/state.json'), 'utf8')).active, '1.1.0');
    assert.deepEqual(await rollbackPackage(store, 'example'), { active: '1.0.0', previous: '1.1.0' });
    assert.equal(await readFile(join(store, 'example/versions/1.0.0/index.html'), 'utf8'), 'first');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects paths outside the package and incompatible desktop versions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-packages-'));
  try {
    const dir = join(root, 'source'); await mkdir(dir);
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 1, id: 'example', version: '1.0.0', files: { '../escape': 'a'.repeat(64) } }));
    await assert.rejects(installPackage(join(root, 'store'), dir), /Invalid package file/);

    const incompat = join(root, 'incompat'); await mkdir(incompat);
    await writeFile(join(incompat, 'entry.js'), 'console.log(1)');
    await writeFile(join(incompat, 'manifest.json'), JSON.stringify({
      format: 1,
      id: 'future-mod',
      version: '1.0.0',
      kind: 'module',
      entry: 'entry.js',
      minDesktopVersion: '2.0.0',
      files: { 'entry.js': createHash('sha256').update('console.log(1)').digest('hex') },
    }));
    await assert.rejects(installPackage(join(root, 'store'), incompat), /Incompatible package/);

    const missingEntry = join(root, 'missing-entry'); await mkdir(missingEntry);
    await writeFile(join(missingEntry, 'other.js'), 'ok');
    await writeFile(join(missingEntry, 'manifest.json'), JSON.stringify({
      format: 1,
      id: 'jackyun-portal',
      version: '3.87.0',
      kind: 'portal',
      files: { 'other.js': createHash('sha256').update('ok').digest('hex') },
    }));
    await assert.rejects(installPackage(join(root, 'store'), missingEntry), /entry/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('sample module supports install, enable/disable, update, rollback, and uninstall without touching user data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-sample-'));
  try {
    const dataDir = join(root, 'data');
    const store = join(dataDir, 'packages');
    await mkdir(dataDir, { recursive: true });
    const userDb = join(dataDir, 'cue-images.sqlite');
    await writeFile(userDb, 'user-sqlite-content');

    const src1 = join(root, 'src-1'); await mkdir(src1);
    await writeFile(join(src1, 'entry.mjs'), 'export const v = 1;');
    const pkg1 = join(root, 'pkg-1');
    await createPackageFromDir(src1, pkg1, {
      id: 'sample-tool',
      name: '示例工具包',
      version: '1.0.0',
      kind: 'module',
      entry: 'entry.mjs',
      minDesktopVersion: '0.1.0',
    });

    const src2 = join(root, 'src-2'); await mkdir(src2);
    await writeFile(join(src2, 'entry.mjs'), 'export const v = 2;');
    const pkg2 = join(root, 'pkg-2');
    await createPackageFromDir(src2, pkg2, {
      id: 'sample-tool',
      name: '示例工具包',
      version: '1.1.0',
      kind: 'module',
      entry: 'entry.mjs',
      minDesktopVersion: '0.1.0',
    });

    await installPackage(store, pkg1);
    let list = await listPackages(store);
    assert.equal(list.length, 1);
    assert.equal(list[0].active, '1.0.0');
    assert.equal(list[0].enabled, true);

    await setPackageEnabled(store, 'sample-tool', false);
    list = await listPackages(store);
    assert.equal(list[0].enabled, false);
    await setPackageEnabled(store, 'sample-tool', true);

    await installPackage(store, pkg2);
    list = await listPackages(store);
    assert.equal(list[0].active, '1.1.0');
    assert.equal(list[0].previous, '1.0.0');

    await rollbackPackage(store, 'sample-tool');
    list = await listPackages(store);
    assert.equal(list[0].active, '1.0.0');

    await uninstallPackage(store, 'sample-tool');
    list = await listPackages(store);
    assert.equal(list.length, 0);
    assert.equal(await readFile(userDb, 'utf8'), 'user-sqlite-content');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('portal-control resolves active portal package and rolls back cleanly on failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-portal-ctrl-'));
  try {
    const dataDir = join(root, 'data');
    const store = join(dataDir, 'packages');
    await mkdir(dataDir, { recursive: true });

    const s1 = join(root, 'p1'); await mkdir(s1);
    await writeFile(join(s1, 'server.js'), '// portal v1');
    const p1 = join(root, 'pkg-p1');
    await createPackageFromDir(s1, p1, {
      id: 'jackyun-portal',
      name: 'JackYun Portal',
      version: '3.86.2',
      kind: 'portal',
      entry: 'server.js',
      minDesktopVersion: '0.1.0',
    });

    const s2 = join(root, 'p2'); await mkdir(s2);
    await writeFile(join(s2, 'server.js'), '// portal v2 broken');
    const p2 = join(root, 'pkg-p2');
    await createPackageFromDir(s2, p2, {
      id: 'jackyun-portal',
      name: 'JackYun Portal',
      version: '3.87.0',
      kind: 'portal',
      entry: 'server.js',
      minDesktopVersion: '0.1.0',
    });

    await installPackage(store, p1);
    await installPackage(store, p2);

    const resolved = JSON.parse(execFileSync(process.execPath, [portalControl, 'resolve', dataDir], { encoding: 'utf8' }));
    assert.equal(resolved.version, '3.87.0');
    assert.equal(resolved.entry, 'server.js');

    const rolled = JSON.parse(execFileSync(process.execPath, [portalControl, 'rollback', dataDir], { encoding: 'utf8' }));
    assert.equal(rolled.mode, 'previous');
    assert.equal(rolled.active.version, '3.86.2');

    const after = await resolveActivePortal(store);
    assert.equal(after.version, '3.86.2');
  } finally { await rm(root, { recursive: true, force: true }); }
});
