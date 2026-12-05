import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPackageFromDir,
  installPackage,
  listPackages,
  resolveActiveModule,
  rollbackPackage,
  setPackageEnabled,
  uninstallPackage,
} from '../src/package-store.mjs';

const require = createRequire(import.meta.url);
const { openModuleKv } = require('../src/module-runtime.cjs');

const exampleV1 = fileURLToPath(new URL('../examples/sample-notes-v1', import.meta.url));
const exampleV2 = fileURLToPath(new URL('../examples/sample-notes-v2', import.meta.url));

test('sample-notes module supports capabilities, mountUrl, isolated SQLite KV across upgrades and rollback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-mod-rt-'));
  try {
    const dataDir = join(root, 'data');
    const store = join(dataDir, 'packages');
    const pkg1 = join(root, 'pkg-v1');
    const pkg2 = join(root, 'pkg-v2');

    await createPackageFromDir(exampleV1, pkg1, {
      id: 'sample-notes',
      name: '桌面随手记',
      version: '1.0.0',
      kind: 'module',
      entry: 'index.html',
      capabilities: ['ui', 'storage'],
      permissions: ['module-storage'],
      ui: { title: '桌面随手记', entry: 'index.html' },
      minDesktopVersion: '0.1.0',
    });
    await createPackageFromDir(exampleV2, pkg2, {
      id: 'sample-notes',
      name: '桌面随手记',
      version: '1.1.0',
      kind: 'module',
      entry: 'index.html',
      capabilities: ['ui', 'storage'],
      permissions: ['module-storage'],
      ui: { title: '桌面随手记', entry: 'index.html' },
      minDesktopVersion: '0.1.0',
    });

    await installPackage(store, pkg1);
    let pkgs = await listPackages(store);
    assert.equal(pkgs[0].mountUrl, '/__desktop/v1/modules/sample-notes/index.html');
    assert.deepEqual(pkgs[0].capabilities, ['ui', 'storage']);

    // Write isolated module data
    const kv = openModuleKv(dataDir, 'sample-notes');
    kv.set('memo-1', 'persisted across versions');
    assert.equal(kv.get('memo-1').value, 'persisted across versions');

    // Upgrade to v1.1.0 -> active resolves to 1.1.0, module KV intact
    await installPackage(store, pkg2);
    let active = await resolveActiveModule(store, 'sample-notes');
    assert.equal(active.version, '1.1.0');
    assert.equal(kv.get('memo-1').value, 'persisted across versions');

    // Rollback to v1.0.0 -> active resolves to 1.0.0, module KV still intact
    await rollbackPackage(store, 'sample-notes');
    active = await resolveActiveModule(store, 'sample-notes');
    assert.equal(active.version, '1.0.0');
    assert.equal(kv.get('memo-1').value, 'persisted across versions');

    // Disable -> resolveActiveModule returns null and mountUrl disappears
    await setPackageEnabled(store, 'sample-notes', false);
    assert.equal(await resolveActiveModule(store, 'sample-notes'), null);
    pkgs = await listPackages(store);
    assert.equal(pkgs[0].mountUrl, null);

    // Uninstall -> cleanly removes package directory
    kv.close();
    await uninstallPackage(store, 'sample-notes');
    assert.equal((await listPackages(store)).length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
