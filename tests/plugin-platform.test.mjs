import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { discoverCatalog, createAndInstallPlugin } = require('../src/plugin-platform.cjs');
const { listPackages } = require('../src/package-store.cjs');

test('Creator Mode packages and installs floating widget plugin with surface metadata', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-creator-'));
  const store = join(dataDir, 'packages');
  try {
    const installed = await createAndInstallPlugin({
      store,
      dataDir,
      desktopVersion: '0.1.0',
      security: { trustedPublicKeys: {}, requireSignature: true },
      input: {
        id: 'my-widget',
        name: '测试悬浮组件',
        description: '验证 Creator Mode 打包与热挂载',
        surface: 'widget',
        icon: '🍅',
        permissions: ['module-storage'],
        html: '<!doctype html><html><body><h1>Hi</h1></body></html>',
      },
    });
    assert.equal(installed.id, 'my-widget');
    assert.equal(installed.enabled, true);
    assert.equal(installed.ui.surface, 'widget');
    assert.equal(installed.ui.icon, '🍅');
    assert.ok(installed.capabilities.includes('widget'));

    const all = await listPackages(store);
    assert.equal(all.length, 1);
    assert.equal(all[0].ui.surface, 'widget');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Plugin catalog discovers bundled sample plugins including Pomodoro Focus widget', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-catalog-'));
  const store = join(dataDir, 'packages');
  try {
    const catalog = await discoverCatalog(store);
    const ids = catalog.map((c) => c.id);
    assert.ok(ids.includes('pomodoro-focus'), `expected pomodoro-focus in ${ids.join(', ')}`);
    assert.ok(ids.includes('keep-awake'), `expected keep-awake in ${ids.join(', ')}`);
    assert.ok(ids.includes('class-island'), `expected class-island in ${ids.join(', ')}`);
    assert.ok(ids.includes('bionic-reader'), `expected bionic-reader in ${ids.join(', ')}`);
    assert.ok(ids.includes('local-llm-studio'), `expected local-llm-studio in ${ids.join(', ')}`);
    const pomo = catalog.find((c) => c.id === 'pomodoro-focus');
    assert.equal(pomo.ui.surface, 'widget');
    assert.equal(pomo.ui.icon, 'timer');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
