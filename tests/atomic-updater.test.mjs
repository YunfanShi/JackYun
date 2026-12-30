import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseSha256Sums,
  checkGitHubRelease,
  getHealthCheckCandidateUrls,
  stageAndApplyCoreAppUpdate,
} = require('../src/remote-updater.cjs');

test('parseSha256Sums parses standard shasum output, binary flags, and skips invalid lines', () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const raw = [
    '# comment',
    `${hashA}  JackYun-Desktop-0.4.2-macos-arm64.app.tar.gz`,
    `${hashB} *path/to/jackyun-portal-3.87.0.tar.gz`,
    'not-a-valid-line',
    '',
  ].join('\n');
  const parsed = parseSha256Sums(raw);
  assert.equal(parsed['JackYun-Desktop-0.4.2-macos-arm64.app.tar.gz'], hashA);
  assert.equal(parsed['jackyun-portal-3.87.0.tar.gz'], hashB);
  assert.equal(Object.keys(parsed).length, 2);
});

test('checkGitHubRelease auto-binds SHA256SUMS.txt to core and portal assets and picks recommendedAction', async () => {
  const coreSha = '1'.repeat(64);
  const portalSha = '2'.repeat(64);
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/releases/latest')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v0.4.2',
          name: 'JackYun Desktop v0.4.2',
          body: 'Release notes',
          html_url: 'https://github.com/YunfanShi/JackYun/releases/tag/v0.4.2',
          assets: [
            { name: 'JackYun-Desktop-0.4.2-macos-arm64.app.tar.gz', size: 1000, browser_download_url: 'https://example.com/core.app.tar.gz' },
            { name: 'JackYun-Desktop-0.4.2-macos-arm64.dmg', size: 2000, browser_download_url: 'https://example.com/core.dmg' },
            { name: 'jackyun-portal-3.87.0.tar.gz', size: 500, browser_download_url: 'https://example.com/portal.tar.gz' },
            { name: 'SHA256SUMS.txt', size: 200, browser_download_url: 'https://example.com/SHA256SUMS.txt' },
          ],
        }),
      };
    }
    if (String(url).endsWith('/SHA256SUMS.txt')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          `${coreSha}  JackYun-Desktop-0.4.2-macos-arm64.app.tar.gz\n${portalSha}  jackyun-portal-3.87.0.tar.gz\n`,
      };
    }
    return { ok: false, status: 404 };
  };

  // Case 1: Desktop core is older -> recommends core-atomic-update
  const resCore = await checkGitHubRelease({ desktopVersion: '0.4.1', portalVersion: '3.86.2', fetchImpl });
  assert.equal(resCore.ok, true);
  assert.equal(resCore.hasChecksums, true);
  assert.equal(resCore.coreUpdateAvailable, true);
  assert.equal(resCore.recommendedAction, 'core-atomic-update');
  assert.equal(resCore.atomicCoreAsset?.sha256, coreSha);
  assert.equal(resCore.portalAssets[0].sha256, portalSha);
  assert.equal(resCore.portalAssets[0].version, '3.87.0');

  // Case 2: Desktop core is current, Portal is older -> recommends portal-hot-update
  const resPortal = await checkGitHubRelease({ desktopVersion: '0.4.2', portalVersion: '3.86.2', fetchImpl });
  assert.equal(resPortal.coreUpdateAvailable, false);
  assert.equal(resPortal.portalUpdateAvailable, true);
  assert.equal(resPortal.recommendedAction, 'portal-hot-update');
});

test('checkGitHubRelease falls back cleanly to GitHub Web Releases when api.github.com returns HTTP 403', async () => {
  const coreSha = 'a'.repeat(64);
  const portalSha = 'b'.repeat(64);
  const fetchImpl = async (url) => {
    const s = String(url);
    if (s.includes('api.github.com')) {
      return { ok: false, status: 403 };
    }
    if (s === 'https://github.com/YunfanShi/JackYun/releases/latest') {
      return { ok: true, status: 200, url: 'https://github.com/YunfanShi/JackYun/releases/tag/v0.4.2' };
    }
    if (s === 'https://github.com/YunfanShi/JackYun/releases/expanded_assets/v0.4.2') {
      return {
        ok: true,
        status: 200,
        text: async () => [
          '<a href="/YunfanShi/JackYun/releases/download/v0.4.2/JackYun-Desktop-0.4.2-macos-arm64.app.tar.gz">app</a>',
          '<a href="/YunfanShi/JackYun/releases/download/v0.4.2/jackyun-portal-3.86.2-desktop.0.4.2.tar.gz">portal</a>',
          '<a href="/YunfanShi/JackYun/releases/download/v0.4.2/SHA256SUMS.txt">sums</a>',
        ].join('\n'),
      };
    }
    if (s.endsWith('/SHA256SUMS.txt')) {
      return {
        ok: true,
        status: 200,
        text: async () => `${coreSha}  JackYun-Desktop-0.4.2-macos-arm64.app.tar.gz\n${portalSha}  jackyun-portal-3.86.2-desktop.0.4.2.tar.gz\n`,
      };
    }
    return { ok: false, status: 404 };
  };

  const res = await checkGitHubRelease({ desktopVersion: '0.4.0', portalVersion: '3.86.2', fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'github-web-fallback');
  assert.equal(res.tagName, 'v0.4.2');
  assert.equal(res.hasChecksums, true);
  assert.equal(res.coreUpdateAvailable, true);
  assert.equal(res.portalUpdateAvailable, true);
  assert.equal(res.recommendedAction, 'core-atomic-update');
  assert.equal(res.atomicCoreAsset?.sha256, coreSha);
  assert.equal(res.portalAssets[0].version, '3.86.2-desktop.0.4.2');
  assert.equal(res.portalAssets[0].sha256, portalSha);
});

test('stageAndApplyCoreAppUpdate verifies SHA-256, stages sibling .app, and generates atomic swap + rollback script', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'jackyun-atomic-core-'));
  try {
    const appsDir = join(workDir, 'Applications');
    const dataDir = join(workDir, 'data');
    const targetApp = join(appsDir, 'JackYun Desktop.app');
    mkdirSync(join(targetApp, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(targetApp, 'Contents', 'Info.plist'), '<plist>old</plist>');

    // Build a valid new .app.tar.gz archive
    const buildSrc = join(workDir, 'build-src');
    const newApp = join(buildSrc, 'JackYun Desktop.app');
    mkdirSync(join(newApp, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(newApp, 'Contents', 'Info.plist'), '<plist>new-0.4.2</plist>');
    writeFileSync(join(newApp, 'Contents', 'MacOS', 'jackyun-desktop'), '#!/bin/sh\necho ok\n');
    const archivePath = join(workDir, 'core.app.tar.gz');
    execFileSync('tar', ['-czf', archivePath, '-C', buildSrc, 'JackYun Desktop.app']);
    const archiveBuf = readFileSync(archivePath);
    const validSha = createHash('sha256').update(archiveBuf).digest('hex');

    const mockFetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => String(archiveBuf.length) },
      arrayBuffer: async () => archiveBuf.buffer.slice(archiveBuf.byteOffset, archiveBuf.byteOffset + archiveBuf.byteLength),
    });

    // Reject tampered SHA-256
    await assert.rejects(
      () =>
        stageAndApplyCoreAppUpdate({
          url: 'https://example.com/core.app.tar.gz',
          expectedSha256: 'f'.repeat(64),
          targetAppPath: targetApp,
          dataDir,
          fetchImpl: mockFetch,
          dryRun: true,
        }),
      /校验失败/,
    );

    // Valid dryRun stages sibling .app and generates atomic swap+rollback script
    const staged = await stageAndApplyCoreAppUpdate({
      url: 'https://example.com/core.app.tar.gz',
      expectedSha256: validSha,
      targetVersion: '0.4.2',
      targetAppPath: targetApp,
      dataDir,
      fetchImpl: mockFetch,
      dryRun: true,
    });
    assert.equal(staged.ok, true);
    assert.equal(staged.dryRun, true);
    assert.equal(staged.sha256, validSha);
    assert.equal(existsSync(join(staged.stagedAppPath, 'Contents', 'Info.plist')), true);
    assert.equal(readFileSync(join(staged.stagedAppPath, 'Contents', 'Info.plist'), 'utf8'), '<plist>new-0.4.2</plist>');

    const scriptContent = readFileSync(staged.scriptPath, 'utf8');
    assert.ok(scriptContent.includes('mv "$TARGET_APP" "$BACKUP_APP"'), 'Must atomically move current app to backup');
    assert.ok(scriptContent.includes('mv "$STAGED_APP" "$TARGET_APP"'), 'Must atomically swap staged app into place');
    assert.ok(scriptContent.includes('mv "$BACKUP_APP" "$TARGET_APP"'), 'Must automatically roll back on health-check failure');
    assert.ok(scriptContent.includes('xattr -cr "$TARGET_APP"'), 'Must clear quarantine attribute');
    assert.ok(scriptContent.includes('open -a "$TARGET_APP"'), 'Must launch with open -a to avoid duplicate windows');
    assert.ok(!scriptContent.includes('open -n '), 'Must NEVER use open -n which spawns duplicate windows');
    assert.ok(scriptContent.includes('seq 1 45'), 'Must allow at least 45s cold-start health check window');
    assert.ok(scriptContent.includes('HEALTH_URLS=('), 'Must probe fallback ports & both health endpoints');
    assert.ok(scriptContent.includes('45817/api/health') && scriptContent.includes('45821/__desktop/v1/health'), 'Must include Stable fallback ports 45817..45821');
    assert.ok(scriptContent.includes('stop_target_app'), 'Must terminate broken process cleanly before rollback');
    assert.ok(scriptContent.includes('rm -rf "$BACKUP_APP" "$STAGE_ROOT"'), 'Must delete .bak cleanly after healthy upgrade');
    // Verify generated bash script has valid syntax
    execFileSync('/bin/bash', ['-n', staged.scriptPath]);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('getHealthCheckCandidateUrls includes primary & fallback ports for both /api/health and /__desktop/v1/health', () => {
  const urls = getHealthCheckCandidateUrls({ localPort: 45817 }, 'http://127.0.0.1:45817/api/health');
  for (const p of [45817, 45818, 45819, 45820, 45821]) {
    assert.ok(urls.includes(`http://127.0.0.1:${p}/api/health`), `Missing /api/health for port ${p}`);
    assert.ok(urls.includes(`http://127.0.0.1:${p}/__desktop/v1/health`), `Missing /__desktop/v1/health for port ${p}`);
  }
  assert.equal(new Set(urls).size, urls.length, 'Candidate URLs must be deduplicated');
});
