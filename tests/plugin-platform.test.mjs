import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  discoverCatalog,
  createAndInstallPlugin,
  registerNativeSoftwarePlugin,
} = require('../src/plugin-platform.cjs');
const { listPackages, previewPackage } = require('../src/package-store.cjs');
const { executeGoogleDriveAction } = require('../src/google-drive-api.cjs');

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
        icon: 'timer',
        permissions: ['module-storage'],
        html: '<!doctype html><html><body><h1>Hi</h1></body></html>',
      },
    });
    assert.equal(installed.id, 'my-widget');
    assert.equal(installed.enabled, true);
    assert.equal(installed.ui.surface, 'widget');
    assert.equal(installed.ui.icon, 'timer');
    assert.ok(installed.capabilities.includes('widget'));

    const all = await listPackages(store);
    assert.equal(all.length, 1);
    assert.equal(all[0].ui.surface, 'widget');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Plugin catalog discovers bundled sample plugins including JackYun Scanner native plugin', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-catalog-'));
  const store = join(dataDir, 'packages');
  try {
    const catalog = await discoverCatalog(store);
    const ids = catalog.map((c) => c.id);
    assert.ok(ids.includes('jackyun-scanner'), `expected jackyun-scanner in ${ids.join(', ')}`);
    assert.ok(ids.includes('pomodoro-focus'), `expected pomodoro-focus in ${ids.join(', ')}`);
    assert.ok(ids.includes('keep-awake'), `expected keep-awake in ${ids.join(', ')}`);
    assert.ok(ids.includes('class-island'), `expected class-island in ${ids.join(', ')}`);
    assert.ok(ids.includes('bionic-reader'), `expected bionic-reader in ${ids.join(', ')}`);
    assert.ok(ids.includes('local-llm-studio'), `expected local-llm-studio in ${ids.join(', ')}`);

    const scanner = catalog.find((c) => c.id === 'jackyun-scanner');
    assert.equal(scanner.nativeApp?.kind, 'macos-app');
    assert.ok(Array.isArray(scanner.contributes?.commands) && scanner.contributes.commands.length >= 4);
    const preview = await previewPackage(store, scanner.sourcePath);
    assert.equal(preview.compatible, true);
    assert.equal(preview.filesValid, true);
    assert.equal(preview.canInstall, true);

    const pomo = catalog.find((c) => c.id === 'pomodoro-focus');
    assert.equal(pomo.ui.surface, 'widget');
    assert.equal(pomo.ui.icon, 'timer');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Universal native software registration supports macos-app, cli, and url-scheme without custom HTML', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-native-'));
  const store = join(dataDir, 'packages');
  try {
    const appPlugin = await registerNativeSoftwarePlugin({
      store,
      dataDir,
      desktopVersion: '0.4.0',
      security: { trustedPublicKeys: {}, requireSignature: false },
      input: {
        id: 'calculator-native',
        name: 'macOS Calculator',
        kind: 'macos-app',
        target: '/System/Applications/Calculator.app',
        commands: [
          { id: 'calc.open', title: '打开计算器', action: 'native-launch', shortcut: '⌘⇧C' },
        ],
      },
    });
    assert.equal(appPlugin.id, 'calculator-native');
    assert.equal(appPlugin.nativeApp.kind, 'macos-app');
    assert.equal(appPlugin.contributes.commands.length, 1);

    const cliPlugin = await registerNativeSoftwarePlugin({
      store,
      dataDir,
      desktopVersion: '0.4.0',
      security: { trustedPublicKeys: {}, requireSignature: false },
      input: {
        id: 'echo-cli-tool',
        name: 'Echo CLI',
        kind: 'cli',
        target: '/bin/echo',
        args: ['hello-jackyun'],
      },
    });
    assert.equal(cliPlugin.nativeApp.kind, 'cli');
    assert.ok(cliPlugin.capabilities.includes('cli-tool'));

    const urlPlugin = await registerNativeSoftwarePlugin({
      store,
      dataDir,
      desktopVersion: '0.4.0',
      security: { trustedPublicKeys: {}, requireSignature: false },
      input: {
        id: 'obsidian-link',
        name: 'Obsidian Vault',
        kind: 'url-scheme',
        target: 'obsidian://open',
        enableGoogleDrive: true,
      },
    });
    assert.equal(urlPlugin.nativeApp.kind, 'url-scheme');
    assert.ok(urlPlugin.permissions.includes('google-drive'));

    const listed = await listPackages(store);
    assert.equal(listed.length, 3);
    const foundApp = listed.find((p) => p.id === 'calculator-native');
    assert.equal(foundApp.nativeApp.appPath, '/System/Applications/Calculator.app');
    assert.equal(foundApp.contributes.commands[0].shortcut, '⌘⇧C');
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Google Drive shared config supports Cmd+1..6 quick-path switching and Drive Desktop mount sync', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'jackyun-gdrive-'));
  const fakeConfigDir = join(workDir, 'scanner-config');
  const fakeDriveRoot = join(workDir, 'GoogleDrive-MyDrive');
  mkdirSync(fakeDriveRoot, { recursive: true });
  const samplePdf = join(workDir, 'A-Level-Math-P3.pdf');
  writeFileSync(samplePdf, '%PDF-1.4\n%MockExam\n', 'utf8');

  const prevEnv = process.env.JACKYUN_SCANNER_CONFIG_DIR;
  process.env.JACKYUN_SCANNER_CONFIG_DIR = fakeConfigDir;
  try {
    const initial = await executeGoogleDriveAction({ action: 'status' });
    assert.equal(initial.config.presets.length, 4);
    assert.equal(initial.config.activePresetID, 'preset-math');

    await executeGoogleDriveAction({
      action: 'save-config',
      config: { customDriveMountRoot: fakeDriveRoot, autoUploadAfterExport: true },
    });

    const switched = await executeGoogleDriveAction({ action: 'select-preset', hotkeyIndex: 2 });
    assert.equal(switched.activePreset.id, 'preset-physics');
    assert.equal(switched.config.activePresetID, 'preset-physics');

    const uploaded = await executeGoogleDriveAction({
      action: 'upload-file',
      filePath: samplePdf,
    });
    assert.equal(uploaded.record.status, 'synced_drive_desktop');
    assert.equal(uploaded.record.presetID, 'preset-physics');
    const expectedDest = join(fakeDriveRoot, 'JackYun', '物理试卷', 'A-Level-Math-P3.pdf');
    assert.equal(existsSync(expectedDest), true);
    assert.equal(readFileSync(expectedDest, 'utf8'), '%PDF-1.4\n%MockExam\n');
    assert.equal(uploaded.history.length, 1);
  } finally {
    if (prevEnv === undefined) delete process.env.JACKYUN_SCANNER_CONFIG_DIR;
    else process.env.JACKYUN_SCANNER_CONFIG_DIR = prevEnv;
    rmSync(workDir, { recursive: true, force: true });
  }
});
