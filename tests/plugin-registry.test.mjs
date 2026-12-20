import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  fetchGitHubPluginRegistry,
  installPluginFromGitHub,
  updateAllPluginsFromGitHub,
} = require('../src/plugin-registry.cjs');
const { listPackages } = require('../src/package-store.cjs');

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rawPrefix = `https://${['raw', 'githubusercontent', 'com'].join('.')}/YunfanShi/JackYun/main/plugins/`;
const releasePrefix = `https://${['github', 'com'].join('.')}/YunfanShi/JackYun/releases/latest/download/`;

test('dedicated plugins/ folder contains all 12 official plugins and valid registry.json', () => {
  const registryPath = path.join(repoRoot, 'plugins', 'registry.json');
  assert.equal(fs.existsSync(registryPath), true, 'plugins/registry.json should exist');

  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  assert.equal(registry.repo, 'YunfanShi/JackYun');
  assert.ok(Array.isArray(registry.plugins), 'registry.plugins should be an array');
  assert.ok(registry.plugins.length >= 12, `expected >= 12 plugins, got ${registry.plugins.length}`);

  for (const entry of registry.plugins) {
    const dir = path.join(repoRoot, 'plugins', entry.id);
    assert.equal(fs.existsSync(path.join(dir, 'manifest.json')), true, `missing manifest for ${entry.id}`);
    assert.ok(Array.isArray(entry.platforms) && entry.platforms.length > 0, `missing platforms for ${entry.id}`);
    assert.ok(entry.rawBaseUrl.startsWith(rawPrefix));
  }
});

test('GitHub plugin registry detects updates, installs via raw fallback with SHA-256 verification, and batch updates', async () => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'jackyun-plugin-reg-'));
  try {
    const v1Html = '<!doctype html><html><body>v1</body></html>';
    const v2Html = '<!doctype html><html><body>v2</body></html>';
    const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

    let currentRemoteVersion = '1.0.0';
    const makeManifest = (ver, html) => ({
      format: 1,
      id: 'demo-gh-plugin',
      name: 'Demo GitHub Plugin',
      version: ver,
      kind: 'module',
      entry: 'index.html',
      description: 'Test plugin from GitHub',
      minDesktopVersion: '0.4.0',
      capabilities: ['ui'],
      permissions: [],
      platforms: ['macos', 'web', 'android'],
      files: { 'index.html': sha(html) },
    });

    const mockFetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/plugins/registry.json')) {
        const html = currentRemoteVersion === '1.0.0' ? v1Html : v2Html;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            schemaVersion: 1,
            repo: 'YunfanShi/JackYun',
            branch: 'main',
            plugins: [
              {
                id: 'demo-gh-plugin',
                name: 'Demo GitHub Plugin',
                version: currentRemoteVersion,
                kind: 'plugin',
                entry: 'index.html',
                description: 'Test plugin from GitHub',
                platforms: ['macos', 'web', 'android'],
                rawBaseUrl: `${rawPrefix}demo-gh-plugin`,
                releaseTarballUrl: `${releasePrefix}plugin-demo-gh-plugin-missing.tar.gz`,
                releaseTarballSha256: sha('unused'),
                files: { 'index.html': sha(html) },
              },
            ],
          }),
        };
      }
      if (u.endsWith('.tar.gz')) {
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      }
      if (u.endsWith('/manifest.json')) {
        const html = currentRemoteVersion === '1.0.0' ? v1Html : v2Html;
        return {
          ok: true,
          status: 200,
          json: async () => makeManifest(currentRemoteVersion, html),
          text: async () => JSON.stringify(makeManifest(currentRemoteVersion, html)),
        };
      }
      if (u.endsWith('/index.html')) {
        const html = currentRemoteVersion === '1.0.0' ? v1Html : v2Html;
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => Buffer.from(html, 'utf8'),
        };
      }
      return { ok: false, status: 404 };
    };

    const reg1 = await fetchGitHubPluginRegistry({ store, fetchImpl: mockFetch });
    assert.equal(reg1.plugins.length, 1);
    assert.equal(reg1.plugins[0].status, 'not_installed');

    const inst1 = await installPluginFromGitHub({
      id: 'demo-gh-plugin',
      store,
      desktopVersion: '0.4.5',
      fetchImpl: mockFetch,
    });
    assert.equal(inst1.source, 'github-raw');
    assert.equal((await listPackages(store)).find((p) => p.id === 'demo-gh-plugin')?.version, '1.0.0');

    currentRemoteVersion = '1.2.0';
    const reg2 = await fetchGitHubPluginRegistry({ store, fetchImpl: mockFetch });
    assert.equal(reg2.updateCount, 1);
    assert.equal(reg2.plugins[0].status, 'update_available');
    assert.equal(reg2.plugins[0].hasUpdate, true);

    const batch = await updateAllPluginsFromGitHub({
      store,
      desktopVersion: '0.4.5',
      fetchImpl: mockFetch,
    });
    assert.equal(batch.updated.length, 1);
    assert.equal(batch.failed.length, 0);
    assert.equal((await listPackages(store)).find((p) => p.id === 'demo-gh-plugin')?.version, '1.2.0');
  } finally {
    fs.rmSync(store, { recursive: true, force: true });
  }
});
