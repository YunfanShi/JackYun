import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPackageFromDir, previewPackage } from '../src/package-store.mjs';

const require = createRequire(import.meta.url);
const { generateSigningKeyPair, signManifest } = require('../src/package-signing.cjs');
const { checkGitHubRelease, downloadAndVerifyAsset } = require('../src/remote-updater.cjs');

test('Phase 3: previewPackage inspects manifest, permissions, compatibility, corruption, and signature without mutating store', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jackyun-p3-preview-'));
  try {
    const store = join(root, 'store');
    const src = join(root, 'src');
    const pkgDir = join(root, 'pkg');
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'index.html'), '<p>Hello</p>');
    await createPackageFromDir(src, pkgDir, {
      id: 'preview-mod',
      name: '预览测试模块',
      version: '1.0.0',
      kind: 'module',
      entry: 'index.html',
      capabilities: ['ui', 'storage'],
      permissions: ['module-storage', 'read-cues'],
      ui: { title: '预览测试模块', entry: 'index.html' },
      minDesktopVersion: '0.1.0',
    });

    const { publicKey, privateKey } = generateSigningKeyPair();
    const trustedPublicKeys = { 'official-1': publicKey };

    const unsignedPreview = await previewPackage(store, pkgDir, { requireSignature: true, trustedPublicKeys });
    assert.equal(unsignedPreview.id, 'preview-mod');
    assert.deepEqual(unsignedPreview.permissions, ['module-storage', 'read-cues']);
    assert.equal(unsignedPreview.compatible, true);
    assert.equal(unsignedPreview.filesValid, true);
    assert.equal(unsignedPreview.signatureAllowed, false);
    assert.equal(unsignedPreview.canInstall, false);

    const manifestPath = join(pkgDir, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    await writeFile(manifestPath, JSON.stringify(signManifest(manifest, privateKey, 'official-1'), null, 2));
    const signedPreview = await previewPackage(store, pkgDir, { requireSignature: true, trustedPublicKeys });
    assert.equal(signedPreview.signature.verified, true);
    assert.equal(signedPreview.canInstall, true);

    await writeFile(join(pkgDir, 'index.html'), '<p>Tampered</p>');
    const corruptPreview = await previewPackage(store, pkgDir, { requireSignature: true, trustedPublicKeys });
    assert.equal(corruptPreview.filesValid, false);
    assert.equal(corruptPreview.canInstall, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Phase 3: remote updater handles offline errors, separates core vs portal updates, and rejects corrupted/incomplete downloads', async () => {
  const offlineRes = await checkGitHubRelease({
    repo: 'YunfanShi/JackYun',
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(offlineRes.ok, false);
  assert.equal(offlineRes.offline, true);

  const mockRelease = await checkGitHubRelease({
    repo: 'YunfanShi/JackYun',
    desktopVersion: '0.1.0',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          tag_name: 'v0.2.0',
          name: 'JackYun Desktop 0.2.0',
          published_at: '2026-12-05T00:00:00Z',
          html_url: 'https://updates.example.test/releases/v0.2.0',
          assets: [
            { name: 'JackYun-Desktop-0.2.0.dmg', size: 120000000, browser_download_url: 'https://updates.example.test/v0.2.0/core.dmg' },
            { name: 'jackyun-portal-3.87.0.tar.gz', size: 45000000, browser_download_url: 'https://updates.example.test/v0.2.0/portal.tar.gz' },
            { name: 'cue-explorer-1.0.0.tar.gz', size: 25000, browser_download_url: 'https://updates.example.test/v0.2.0/module.tar.gz' },
          ],
        };
      },
    }),
  });
  assert.equal(mockRelease.ok, true);
  assert.equal(mockRelease.coreUpdateAvailable, true);
  assert.equal(mockRelease.requiresCoreRestart, true);
  assert.equal(mockRelease.portalAssets.length, 1);
  assert.equal(mockRelease.moduleAssets.length, 1);

  const destDir = await mkdtemp(join(tmpdir(), 'jackyun-p3-dl-'));
  try {
    const payload = Buffer.from('signed-release-archive-bytes');
    const goodHash = createHash('sha256').update(payload).digest('hex');

    await assert.rejects(
      downloadAndVerifyAsset({
        url: 'https://updates.example.test/v0.2.0/empty.tar.gz',
        expectedSha256: goodHash,
        destDir,
        filename: 'empty.tar.gz',
        fetchImpl: async () => ({ ok: true, status: 200, async arrayBuffer() { return new ArrayBuffer(0); } }),
      }),
      /为空/,
    );

    await assert.rejects(
      downloadAndVerifyAsset({
        url: 'https://updates.example.test/v0.2.0/bad.tar.gz',
        expectedSha256: '0'.repeat(64),
        destDir,
        filename: 'bad.tar.gz',
        fetchImpl: async () => ({ ok: true, status: 200, async arrayBuffer() { return payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength); } }),
      }),
      /校验失败/,
    );

    const okDownload = await downloadAndVerifyAsset({
      url: 'https://updates.example.test/v0.2.0/good.tar.gz',
      expectedSha256: goodHash,
      destDir,
      filename: 'good.tar.gz',
      fetchImpl: async () => ({ ok: true, status: 200, async arrayBuffer() { return payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength); } }),
    });
    assert.equal(okDownload.sha256, goodHash);
    assert.equal(okDownload.bytes, payload.length);

    // 4. End-to-end remote tar.gz download -> SHA-256 verify -> safe extract -> mandatory Ed25519 verify -> install
    const { execFileSync } = await import('node:child_process');
    const { downloadAndInstallRemotePackage } = require('../src/remote-updater.cjs');
    const remoteSrc = join(destDir, 'remote-src');
    const remotePkg = join(destDir, 'remote-pkg');
    const store = join(destDir, 'store');
    await mkdir(remoteSrc, { recursive: true });
    await writeFile(join(remoteSrc, 'index.html'), '<h1>Remote Signed</h1>');
    await createPackageFromDir(remoteSrc, remotePkg, {
      id: 'remote-mod',
      name: '远程签名模块',
      version: '1.0.0',
      kind: 'module',
      entry: 'index.html',
      capabilities: ['ui'],
      ui: { title: '远程签名模块', entry: 'index.html' },
      minDesktopVersion: '0.1.0',
    });
    const { publicKey, privateKey } = generateSigningKeyPair();
    const manifestPath = join(remotePkg, 'manifest.json');
    const signed = signManifest(JSON.parse(await readFile(manifestPath, 'utf8')), privateKey, 'official-1');
    await writeFile(manifestPath, JSON.stringify(signed, null, 2));
    const tarballPath = join(destDir, 'remote-mod-1.0.0.tar.gz');
    execFileSync('tar', ['-czf', tarballPath, '-C', destDir, 'remote-pkg']);
    const tarBytes = await readFile(tarballPath);
    const tarHash = createHash('sha256').update(tarBytes).digest('hex');

    const installed = await downloadAndInstallRemotePackage({
      url: 'https://updates.example.test/v0.2.0/remote-mod-1.0.0.tar.gz',
      expectedSha256: tarHash,
      store,
      dataDir: destDir,
      trustedPublicKeys: { 'official-1': publicKey },
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async arrayBuffer() { return tarBytes.buffer.slice(tarBytes.byteOffset, tarBytes.byteOffset + tarBytes.byteLength); },
      }),
    });
    assert.equal(installed.id, 'remote-mod');
    assert.equal(installed.trust, 'verified');
  } finally {
    await rm(destDir, { recursive: true, force: true });
  }
});
