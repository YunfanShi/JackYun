'use strict';

const { execFileSync, spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { accessSync, constants: fsConstants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statfsSync } = require('node:fs');
const { chmod, mkdir, open, rename, rm, writeFile } = require('node:fs/promises');
const { basename, dirname, join, resolve } = require('node:path');
const { compareSemver, DESKTOP_CORE_VERSION, installPackage } = require('./package-store.cjs');

const DEFAULT_REPO = 'YunfanShi/JackYun';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 300 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 15_000;

function normalizeTagVersion(tag) {
  if (typeof tag !== 'string') return null;
  const match = tag.trim().match(/^v?(\d+\.\d+\.\d+)(?:-[0-9A-Za-z.-]+)?$/);
  return match ? match[1] : null;
}

function parseSha256Sums(text) {
  const map = {};
  if (typeof text !== 'string' || !text.trim()) return map;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!m) continue;
    const hash = m[1].toLowerCase();
    const filename = basename(m[2].trim());
    if (filename) map[filename] = hash;
  }
  return map;
}

function extractPortalAssetVersion(name) {
  const m = String(name || '').match(/^jackyun-portal-v?(\d+\.\d+\.\d+(?:-desktop\.\d+\.\d+\.\d+)?)\.tar\.gz$/i);
  return m ? m[1] : null;
}

function resolveCurrentAppBundlePath(explicitPath) {
  if (typeof explicitPath === 'string' && explicitPath.trim().endsWith('.app')) {
    return resolve(explicitPath.trim());
  }
  if (typeof process.env.JACKYUN_APP_BUNDLE_PATH === 'string' && process.env.JACKYUN_APP_BUNDLE_PATH.trim().endsWith('.app')) {
    return resolve(process.env.JACKYUN_APP_BUNDLE_PATH.trim());
  }
  let cur = resolve(process.execPath || '');
  for (let i = 0; i < 8; i += 1) {
    if (cur.endsWith('.app') && existsSync(join(cur, 'Contents', 'Info.plist'))) {
      return cur;
    }
    const parent = dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  const defaultApp = '/Applications/JackYun Desktop.app';
  if (existsSync(join(defaultApp, 'Contents', 'Info.plist'))) {
    return defaultApp;
  }
  return null;
}

async function fetchGitHubReleaseViaWeb({ repo, desktopVersion, fetchImpl, signal }) {
  const latestRes = await fetchImpl(`https://github.com/${repo}/releases/latest`, {
    redirect: 'follow',
    headers: { 'User-Agent': `JackYun-Desktop/${desktopVersion}` },
    signal,
  });
  if (latestRes.status === 404) return { notFound: true };
  if (!latestRes.ok) throw new Error(`GitHub Web Releases 返回 HTTP ${latestRes.status}`);
  const finalUrl = String(latestRes.url || '');
  const tagMatch = finalUrl.match(/\/releases\/tag\/([^/?#]+)/);
  if (!tagMatch) return { notFound: true };
  const tagName = decodeURIComponent(tagMatch[1]);

  const expandedRes = await fetchImpl(`https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(tagName)}`, {
    headers: { 'User-Agent': `JackYun-Desktop/${desktopVersion}` },
    signal,
  });
  const html = expandedRes.ok ? await expandedRes.text() : '';
  const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const linkRe = new RegExp(`href="(\\/${escapedRepo}\\/releases\\/download\\/[^"]+)"`, 'g');
  const seen = new Set();
  const assets = [];
  let m;
  while ((m = linkRe.exec(html))) {
    const relPath = m[1];
    if (seen.has(relPath)) continue;
    seen.add(relPath);
    const name = decodeURIComponent(relPath.split('/').pop() || '');
    if (!name) continue;
    assets.push({
      name,
      size: 0,
      browser_download_url: `https://github.com${relPath}`,
    });
  }

  return {
    notFound: false,
    data: {
      tag_name: tagName,
      name: `JackYun Desktop ${tagName}`,
      body: '',
      published_at: null,
      html_url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tagName)}`,
      assets,
    },
  };
}

const { getActiveReleaseChannel, normalizeChannel, selectReleaseForChannel } = require('./release-channel.cjs');

async function checkGitHubRelease(options = {}) {
  const repo = options.repo || process.env.JACKYUN_UPDATE_REPO || DEFAULT_REPO;
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo)) {
    throw new Error('无效的 GitHub 仓库格式');
  }
  const channel = normalizeChannel(options.channel || getActiveReleaseChannel().id);
  const currentDesktopVersion = options.desktopVersion || DESKTOP_CORE_VERSION;
  const currentPortalVersion = options.portalVersion || '0.0.0';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const url =
    channel === 'stable'
      ? `https://api.github.com/repos/${repo}/releases/latest`
      : `https://api.github.com/repos/${repo}/releases?per_page=15`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || REQUEST_TIMEOUT_MS);
  try {
    let data = null;
    let source = 'github-api';
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `JackYun-Desktop/${currentDesktopVersion}`,
    };
    const token = options.token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetchImpl(url, { headers, signal: controller.signal });
    if (res.status === 404) {
      return {
        ok: true,
        repo,
        hasRelease: false,
        message: '远程仓库尚未发布正式 Release。',
        coreUpdateAvailable: false,
        portalAssets: [],
        moduleAssets: [],
      };
    }
    if (res.ok) {
      const raw = await res.json();
      if (Array.isArray(raw)) {
        data = selectReleaseForChannel(raw, channel);
        if (!data) {
          return {
            ok: true,
            repo,
            channel,
            hasRelease: false,
            message: `远程仓库尚未发布适配 ${channel} 渠道的 Release。`,
            coreUpdateAvailable: false,
            portalAssets: [],
            moduleAssets: [],
          };
        }
      } else {
        data = raw;
      }
    } else if (res.status === 403 || res.status === 429 || res.status >= 500) {
      // Automatic fallback to rate-limit-free GitHub Web Releases when REST API hits 403/429 quota
      const web = await fetchGitHubReleaseViaWeb({
        repo,
        desktopVersion: currentDesktopVersion,
        fetchImpl,
        signal: controller.signal,
      });
      if (web.notFound) {
        return {
          ok: true,
          repo,
          hasRelease: false,
          message: '远程仓库尚未发布正式 Release。',
          coreUpdateAvailable: false,
          portalAssets: [],
          moduleAssets: [],
        };
      }
      data = web.data;
      source = 'github-web-fallback';
    } else {
      return {
        ok: false,
        repo,
        offline: false,
        error: `GitHub Releases 返回 HTTP ${res.status}`,
      };
    }
    const releaseVersion = normalizeTagVersion(data.tag_name);
    const assets = Array.isArray(data.assets) ? data.assets : [];

    // Auto-fetch SHA256SUMS.txt with its own dedicated 15s timeout so slow CDN redirects never drop checksums
    let checksums = {};
    const shaAsset = assets.find(
      (a) => a && typeof a.name === 'string' && /^SHA256SUMS(?:\.txt)?$/i.test(a.name) && typeof a.browser_download_url === 'string' && a.browser_download_url.startsWith('https://'),
    );
    if (shaAsset) {
      const sumController = new AbortController();
      const sumTimer = setTimeout(() => sumController.abort(), 15_000);
      try {
        const sumRes = await fetchImpl(shaAsset.browser_download_url, {
          redirect: 'follow',
          headers: { 'User-Agent': `JackYun-Desktop/${currentDesktopVersion}` },
          signal: sumController.signal,
        });
        if (sumRes.ok) {
          checksums = parseSha256Sums(await sumRes.text());
        }
      } catch {
        // Non-fatal: release metadata still succeeds without SHA256SUMS.txt
      } finally {
        clearTimeout(sumTimer);
      }
    }

    const portalAssets = [];
    const moduleAssets = [];
    const coreAssets = [];
    for (const asset of assets) {
      if (!asset || typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') continue;
      if (!asset.browser_download_url.startsWith('https://')) continue;
      const entry = {
        name: asset.name,
        size: Number(asset.size || 0),
        downloadUrl: asset.browser_download_url,
        sha256: checksums[asset.name] || null,
      };
      if (/^jackyun-portal-/i.test(asset.name)) {
        entry.version = extractPortalAssetVersion(asset.name);
        portalAssets.push(entry);
      } else if (/\.(dmg|app\.tar\.gz)$/i.test(asset.name)) {
        coreAssets.push(entry);
      } else if (/\.(tar\.gz|zip|json)$/i.test(asset.name)) {
        moduleAssets.push(entry);
      }
    }

    const coreUpdateAvailable = Boolean(
      releaseVersion && coreAssets.length > 0 && compareSemver(releaseVersion, currentDesktopVersion) > 0,
    );
    const atomicCoreAsset = coreAssets.find((a) => /\.app\.tar\.gz$/i.test(a.name) && Boolean(a.sha256)) || null;
    const latestPortalAsset = portalAssets.find((a) => Boolean(a.sha256)) || portalAssets[0] || null;
    const portalUpdateAvailable = Boolean(
      latestPortalAsset?.version &&
        /^\d+\.\d+\.\d+(?:-desktop\.\d+\.\d+\.\d+)?$/.test(String(currentPortalVersion || '')) &&
        compareSemver(latestPortalAsset.version, currentPortalVersion) > 0,
    );
    const recommendedAction = coreUpdateAvailable && atomicCoreAsset
      ? 'core-atomic-update'
      : portalUpdateAvailable && latestPortalAsset?.sha256
        ? 'portal-hot-update'
        : 'none';

    return {
      ok: true,
      repo,
      source,
      hasRelease: true,
      hasChecksums: Object.keys(checksums).length > 0,
      tagName: data.tag_name || '',
      releaseVersion,
      name: data.name || data.tag_name || '',
      releaseNotes: typeof data.body === 'string' ? data.body.slice(0, 4000) : '',
      publishedAt: data.published_at || null,
      htmlUrl: typeof data.html_url === 'string' && data.html_url.startsWith('https://') ? data.html_url : null,
      currentDesktopVersion,
      currentPortalVersion,
      coreUpdateAvailable,
      portalUpdateAvailable,
      recommendedAction,
      atomicCoreAsset,
      requiresCoreRestart: coreUpdateAvailable,
      coreAssets,
      portalAssets,
      moduleAssets,
    };
  } catch (error) {
    return {
      ok: false,
      repo,
      offline: true,
      error: error && error.name === 'AbortError' ? '检查更新超时（可能处于离线状态）' : `无法连接更新服务器：${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function downloadAndVerifyAsset({
  url,
  expectedSha256,
  destDir,
  filename,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
  maxBytes = MAX_DOWNLOAD_BYTES,
  minFreeBytes,
}) {
  if (typeof url !== 'string' || !url.startsWith('https://')) {
    throw new Error('远程更新地址必须使用 HTTPS');
  }
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 || '')) {
    throw new Error('远程下载必须提供有效的 64 位 SHA-256 预期摘要');
  }
  const effectiveMaxBytes = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0
    ? Number(maxBytes)
    : MAX_DOWNLOAD_BYTES;
  const safeName = String(filename || 'package.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
  const root = resolve(destDir);
  await mkdir(root, { recursive: true });

  // Free disk space pre-check before writing any download bytes
  const requiredFreeBytes = Number.isFinite(Number(minFreeBytes)) && Number(minFreeBytes) >= 0
    ? Number(minFreeBytes)
    : Math.min(effectiveMaxBytes, MAX_DOWNLOAD_BYTES);
  if (typeof statfsSync === 'function' && requiredFreeBytes > 0) {
    let fsStats = null;
    try {
      fsStats = statfsSync(root);
    } catch {
      fsStats = null;
    }
    if (fsStats && Number.isFinite(fsStats.bavail) && Number.isFinite(fsStats.bsize)) {
      const freeBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
      if (freeBytes < requiredFreeBytes) {
        throw new Error(
          `磁盘可用空间不足（需要至少 ${Math.ceil(requiredFreeBytes / (1024 * 1024))} MB，当前仅剩 ${Math.floor(freeBytes / (1024 * 1024))} MB）`,
        );
      }
    }
  }

  const tempPath = join(root, `.download-${randomUUID()}-${safeName}`);
  const finalPath = join(root, safeName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let fileHandle = null;
  let renamed = false;
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`下载失败：HTTP ${res.status}`);
    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > effectiveMaxBytes) {
      controller.abort();
      throw new Error('下载文件超过 250 MB 限制');
    }

    const hash = createHash('sha256');
    let receivedBytes = 0;

    if (res.body && (typeof res.body.getReader === 'function' || typeof res.body[Symbol.asyncIterator] === 'function')) {
      fileHandle = await open(tempPath, 'wx', 0o600);
      if (typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
            receivedBytes += chunk.length;
            if (receivedBytes > effectiveMaxBytes) {
              controller.abort();
              await reader.cancel().catch(() => {});
              throw new Error('下载文件超过 250 MB 限制');
            }
            hash.update(chunk);
            await fileHandle.write(chunk);
          }
        } finally {
          try { reader.releaseLock(); } catch {}
        }
      } else {
        for await (const rawChunk of res.body) {
          if (!rawChunk || rawChunk.length === 0) continue;
          const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
          receivedBytes += chunk.length;
          if (receivedBytes > effectiveMaxBytes) {
            controller.abort();
            throw new Error('下载文件超过 250 MB 限制');
          }
          hash.update(chunk);
          await fileHandle.write(chunk);
        }
      }
      await fileHandle.close();
      fileHandle = null;
    } else {
      // Fallback ONLY for test mocks without a streaming res.body
      const arrayBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      receivedBytes = buf.length;
      if (receivedBytes > effectiveMaxBytes) {
        controller.abort();
        throw new Error('下载文件超过 250 MB 限制');
      }
      hash.update(buf);
      if (receivedBytes > 0) {
        await writeFile(tempPath, buf, { flag: 'wx', mode: 0o600 });
      }
    }

    if (receivedBytes === 0) throw new Error('下载文件为空（网络可能中断）');
    const actualHash = hash.digest('hex');
    if (actualHash !== expectedSha256) {
      throw new Error(`下载文件校验失败：预期 ${expectedSha256.slice(0, 12)}...，实际 ${actualHash.slice(0, 12)}...`);
    }
    await rename(tempPath, finalPath);
    renamed = true;
    return { filePath: finalPath, bytes: receivedBytes, sha256: actualHash };
  } finally {
    clearTimeout(timer);
    if (fileHandle) {
      await fileHandle.close().catch(() => {});
    }
    if (!renamed) {
      await rm(tempPath, { force: true }).catch(() => {});
    }
  }
}

function inspectTarArchiveSafety(archivePath, options = {}) {
  const maxBytes = options.maxExtractedBytes || MAX_EXTRACTED_BYTES;
  const maxEntries = options.maxEntries || MAX_ARCHIVE_ENTRIES;
  const verbose = execFileSync('tar', ['-tvzf', archivePath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  });
  const lines = verbose.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error('远程压缩包为空');
  if (lines.length > maxEntries) {
    throw new Error(`远程压缩包文件数 (${lines.length}) 超过安全上限 (${maxEntries})`);
  }

  let totalBytes = 0;
  for (const line of lines) {
    const typeChar = line[0];
    if (typeChar !== '-' && typeChar !== 'd') {
      throw new Error(`远程压缩包包含禁止的特殊条目（如符号链接/硬链接/设备节点）：${line.slice(0, 80)}`);
    }
    if (line.includes(' -> ') || line.includes(' link to ')) {
      throw new Error(`远程压缩包包含禁止的链接条目：${line.slice(0, 80)}`);
    }
    const parts = line.split(/\s+/);
    let sizeBytes = 0;
    for (let i = 2; i <= Math.min(5, parts.length - 1); i += 1) {
      if (/^\d+$/.test(parts[i])) {
        sizeBytes = Number(parts[i]);
        break;
      }
    }
    totalBytes += sizeBytes;
    if (totalBytes > maxBytes) {
      throw new Error(`远程压缩包解压后体积超过安全上限 (${Math.round(maxBytes / 1024 / 1024)} MB)`);
    }
  }

  const plain = execFileSync('tar', ['-tzf', archivePath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const entries = plain.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const entry of entries) {
    if (entry.startsWith('/') || entry.includes('\\') || entry.split('/').includes('..')) {
      throw new Error(`远程压缩包包含非法路径：${entry}`);
    }
  }
  return { entryCount: entries.length, totalBytes };
}

function assertNoSymlinksRecursive(dirPath, state = { bytes: 0, count: 0 }) {
  const items = readdirSync(dirPath, { withFileTypes: true });
  for (const item of items) {
    const full = join(dirPath, item.name);
    const info = lstatSync(full);
    state.count += 1;
    if (state.count > MAX_ARCHIVE_ENTRIES) {
      throw new Error('解压后的文件数量超过安全上限');
    }
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
      throw new Error(`解压目录包含非法链接或特殊文件：${item.name}`);
    }
    if (info.isDirectory()) {
      assertNoSymlinksRecursive(full, state);
    } else {
      state.bytes += info.size;
      if (state.bytes > MAX_EXTRACTED_BYTES) {
        throw new Error('解压后的总大小超过安全上限');
      }
    }
  }
}

async function downloadAndInstallRemotePackage({
  url,
  expectedSha256,
  store,
  dataDir,
  desktopVersion = DESKTOP_CORE_VERSION,
  trustedPublicKeys = {},
  requireSignature = true,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  const stageRoot = join(resolve(dataDir), '.remote-stage', randomUUID());
  const extractDir = join(stageRoot, 'extracted');
  await mkdir(extractDir, { recursive: true });
  try {
    const dl = await downloadAndVerifyAsset({
      url,
      expectedSha256,
      destDir: stageRoot,
      filename: 'remote-package.tar.gz',
      fetchImpl,
      timeoutMs,
    });
    inspectTarArchiveSafety(dl.filePath);
    execFileSync('tar', ['--no-same-owner', '--no-same-permissions', '-xzf', dl.filePath, '-C', extractDir]);
    assertNoSymlinksRecursive(extractDir);

    let packageRoot = extractDir;
    if (!existsSync(join(packageRoot, 'manifest.json'))) {
      const top = readdirSync(extractDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'));
      if (top.length === 1 && existsSync(join(extractDir, top[0].name, 'manifest.json'))) {
        packageRoot = join(extractDir, top[0].name);
      } else {
        throw new Error('远程压缩包中未找到有效的 manifest.json');
      }
    }

    return await installPackage(store, packageRoot, {
      desktopVersion,
      trustedPublicKeys,
      requireSignature,
    });
  } finally {
    await rm(stageRoot, { recursive: true, force: true }).catch(() => {});
  }
}

function inspectAppBundleTarSafety(archivePath) {
  const plain = execFileSync('tar', ['-tzf', archivePath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60_000,
  });
  const entries = plain.split('\n').map((l) => l.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('桌面端更新包为空');
  for (const entry of entries) {
    if (entry.startsWith('/') || entry.includes('\\') || entry.split('/').includes('..')) {
      throw new Error(`桌面端更新包包含非法路径：${entry}`);
    }
  }
  return { entryCount: entries.length };
}

function readCoreUpdateStatus(dataDir) {
  try {
    const statusPath = join(resolve(dataDir), 'core-update-status.json');
    if (!existsSync(statusPath)) return null;
    return JSON.parse(readFileSync(statusPath, 'utf8'));
  } catch {
    return null;
  }
}

function shellQuote(val) {
  return `'${String(val).replace(/'/g, `'\\''`)}'`;
}

/**
 * Atomic macOS .app self-updater with health-check verification and automatic rollback:
 * 1. Downloads .app.tar.gz over HTTPS & strictly verifies SHA-256
 * 2. Extracts to a sibling staging directory on the SAME filesystem as target .app
 * 3. Writes & spawns a detached swap script that:
 *    - waits for current process exit
 *    - atomically swaps target.app -> target.app.bak and staged.app -> target.app
 *    - clears quarantine & launches new .app
 *    - polls /api/health; if new version fails to start, automatically rolls back to .bak
 */
function snapshotSqliteDatabasesBeforeUpdate(dataDir, updateId) {
  const rootDir = resolve(dataDir);
  const snapDir = join(rootDir, '.pre-update-db-snapshots', updateId);
  try {
    const entries = readdirSync(rootDir, { withFileTypes: true }).filter(
      (d) => d.isFile() && /\.sqlite(?:-wal|-shm)?$/i.test(d.name),
    );
    if (entries.length === 0) return { snapDir: '', count: 0 };
    mkdirSync(snapDir, { recursive: true });
    for (const ent of entries) {
      copyFileSync(join(rootDir, ent.name), join(snapDir, ent.name));
    }
    return { snapDir, count: entries.length };
  } catch {
    return { snapDir: '', count: 0 };
  }
}

function getHealthCheckCandidateUrls(channel = getActiveReleaseChannel(), primaryHealthUrl = '') {
  const urls = [];
  const add = (u) => {
    if (typeof u === 'string' && u.trim() && !urls.includes(u.trim())) {
      urls.push(u.trim());
    }
  };
  const ports = [];
  const addPort = (p) => {
    const n = Number(p);
    if (Number.isInteger(n) && n >= 1 && n <= 65535 && !ports.includes(n)) {
      ports.push(n);
    }
  };

  if (primaryHealthUrl) {
    add(primaryHealthUrl);
    try {
      const parsed = new URL(primaryHealthUrl);
      if (parsed.port) addPort(parsed.port);
    } catch {}
  }

  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0) addPort(envPort);

  const basePort = Number(channel?.localPort) || 45817;
  for (let offset = 0; offset <= 4; offset += 1) {
    addPort(basePort + offset);
  }

  for (const p of ports) {
    add(`http://127.0.0.1:${p}/api/health`);
    add(`http://127.0.0.1:${p}/__desktop/v1/health`);
  }
  return urls;
}

async function stageAndApplyCoreAppUpdate({
  url,
  expectedSha256,
  targetVersion = '',
  targetAppPath,
  dataDir,
  appPid = process.ppid || process.pid,
  healthUrl = `http://127.0.0.1:${process.env.PORT || getActiveReleaseChannel().localPort}/api/health`,
  fetchImpl = globalThis.fetch,
  timeoutMs = 120_000,
  dryRun = false,
}) {
  if (process.platform !== 'darwin' && !dryRun) {
    throw new Error('当前原子自更新仅支持 macOS (.app)');
  }
  const resolvedTarget = resolveCurrentAppBundlePath(targetAppPath);
  if (!resolvedTarget || !existsSync(join(resolvedTarget, 'Contents', 'Info.plist'))) {
    throw new Error('未检测到已安装的 JackYun Desktop.app，请先将应用拖入「应用程序」文件夹或下载 DMG 安装');
  }
  const parentDir = dirname(resolvedTarget);
  try {
    accessSync(parentDir, fsConstants.W_OK);
  } catch {
    throw new Error(`应用所在目录无写入权限（${parentDir}），请将应用移动到 /Applications 或手动下载 DMG 更新`);
  }

  const updateId = randomUUID().slice(0, 8);
  const stageRoot = join(resolve(dataDir), '.core-update-stage', updateId);
  const extractDir = join(stageRoot, 'extracted');
  await mkdir(extractDir, { recursive: true });

  const dl = await downloadAndVerifyAsset({
    url,
    expectedSha256,
    destDir: stageRoot,
    filename: 'core-app.tar.gz',
    fetchImpl,
    timeoutMs,
  });
  inspectAppBundleTarSafety(dl.filePath);
  execFileSync('tar', ['--no-same-owner', '-xzf', dl.filePath, '-C', extractDir], { timeout: 60_000 });

  const appBundles = readdirSync(extractDir, { withFileTypes: true }).filter(
    (d) => d.isDirectory() && d.name.endsWith('.app'),
  );
  if (appBundles.length !== 1) {
    throw new Error('桌面端更新包中未找到唯一的 .app 应用目录');
  }
  const extractedApp = join(extractDir, appBundles[0].name);
  if (!existsSync(join(extractedApp, 'Contents', 'Info.plist')) || !existsSync(join(extractedApp, 'Contents', 'MacOS'))) {
    throw new Error('解压后的 .app 结构不完整（缺少 Info.plist 或 MacOS 可执行目录）');
  }

  // Move staged .app onto the SAME filesystem as targetAppPath so the final swap is an atomic rename(2)
  const stagedSiblingApp = join(parentDir, `.JackYun-Desktop-new-${updateId}.app`);
  const backupSiblingApp = join(parentDir, `.JackYun-Desktop-bak-${updateId}.app`);
  const statusFile = join(resolve(dataDir), 'core-update-status.json');
  await rm(stagedSiblingApp, { recursive: true, force: true });
  try {
    await rename(extractedApp, stagedSiblingApp);
  } catch {
    // Cross-device fallback (e.g. dataDir on different volume than /Applications)
    execFileSync('cp', ['-a', extractedApp, stagedSiblingApp], { timeout: 60_000 });
  }

  const channel = getActiveReleaseChannel();
  const healthUrls = getHealthCheckCandidateUrls(channel, healthUrl);
  const dbSnapshot = snapshotSqliteDatabasesBeforeUpdate(dataDir, updateId);
  const scriptPath = join(stageRoot, 'apply-core-update.sh');
  const script = `#!/bin/bash
set -u
TARGET_APP=${shellQuote(resolvedTarget)}
STAGED_APP=${shellQuote(stagedSiblingApp)}
BACKUP_APP=${shellQuote(backupSiblingApp)}
STAGE_ROOT=${shellQuote(stageRoot)}
STATUS_FILE=${shellQuote(statusFile)}
HEALTH_URL=${shellQuote(healthUrl)}
HEALTH_URLS=(${healthUrls.map(shellQuote).join(' ')})
EXPECTED_BUNDLE_ID=${shellQuote(channel.bundleId)}
DATA_DIR=${shellQuote(resolve(dataDir))}
DB_SNAPSHOT_DIR=${shellQuote(dbSnapshot.snapDir || '')}
APP_PID=${Number(appPid) || 0}
TARGET_VERSION=${shellQuote(targetVersion || 'latest')}

write_status() {
  local ok_val="$1"
  local st="$2"
  local msg="$3"
  printf '{"ok":%s,"status":"%s","version":"%s","message":"%s","updatedAt":"%s"}\n' "$ok_val" "$st" "$TARGET_VERSION" "$msg" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATUS_FILE.tmp" && mv "$STATUS_FILE.tmp" "$STATUS_FILE"
}

stop_target_app() {
  pkill -TERM -f "$TARGET_APP/Contents/MacOS" 2>/dev/null || true
  for j in $(seq 1 10); do
    if ! pgrep -f "$TARGET_APP/Contents/MacOS" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  pkill -KILL -f "$TARGET_APP/Contents/MacOS" 2>/dev/null || true
  sleep 0.5
}

# 1. Wait for current desktop app to exit cleanly
if [ "$APP_PID" -gt 1 ]; then
  for i in $(seq 1 30); do
    if ! kill -0 "$APP_PID" 2>/dev/null; then
      break
    fi
    if [ "$i" -eq 16 ]; then
      kill -TERM "$APP_PID" 2>/dev/null || true
    fi
    if [ "$i" -eq 30 ]; then
      kill -KILL "$APP_PID" 2>/dev/null || true
    fi
    sleep 0.5
  done
fi
stop_target_app

# 2. Atomic swap: current -> backup, staged -> target
rm -rf "$BACKUP_APP"
if ! mv "$TARGET_APP" "$BACKUP_APP"; then
  rm -rf "$STAGED_APP" "$STAGE_ROOT"
  write_status false "swap_failed" "无法移动旧版应用，已中止更新"
  exit 1
fi

if ! mv "$STAGED_APP" "$TARGET_APP"; then
  mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true
  rm -rf "$STAGE_ROOT"
  write_status false "swap_failed" "原子替换新版失败，已原地保留旧版"
  open -a "$TARGET_APP" 2>/dev/null || true
  exit 1
fi

# 3. Clear quarantine and launch new version (use open -a, never open -n, to avoid duplicate windows)
xattr -cr "$TARGET_APP" 2>/dev/null || true
open -a "$TARGET_APP" 2>/dev/null || true

# 4. Health check new version across primary & fallback ports (up to 45s cold start); auto-rollback on failure
HEALTHY=0
for i in $(seq 1 45); do
  for probe_url in "\${HEALTH_URLS[@]}"; do
    HEALTH_BODY="$(curl -sf --max-time 2 "$probe_url" 2>/dev/null || true)"
    if [ -n "$HEALTH_BODY" ] && printf '%s' "$HEALTH_BODY" | grep -Eq '"bundleId"[[:space:]]*:[[:space:]]*"'"$EXPECTED_BUNDLE_ID"'"'; then
      HEALTHY=1
      break 2
    fi
  done
  sleep 1
done

if [ "$HEALTHY" -eq 1 ]; then
  rm -rf "$BACKUP_APP" "$STAGE_ROOT"
  write_status true "applied" "已原子升级至 v$TARGET_VERSION 并通过渠道健康检查（已保留升级前数据库快照）"
  exit 0
fi

# 5. Automatic rollback to backup .app AND pre-update SQLite database snapshot
# Ensure broken new process is fully terminated before restoring & launching backup
stop_target_app
rm -rf "$TARGET_APP"
mv "$BACKUP_APP" "$TARGET_APP"
if [ -n "$DB_SNAPSHOT_DIR" ] && [ -d "$DB_SNAPSHOT_DIR" ]; then
  rm -f "$DATA_DIR"/*.sqlite-wal "$DATA_DIR"/*.sqlite-shm 2>/dev/null || true
  cp -f "$DB_SNAPSHOT_DIR"/*.sqlite* "$DATA_DIR"/ 2>/dev/null || true
fi
rm -rf "$STAGE_ROOT"
write_status false "rolled_back" "新版启动健康检查超时或渠道不匹配，已自动回退应用及升级前 SQLite 数据库快照"
open -a "$TARGET_APP" 2>/dev/null || true
exit 0
`;
  await writeFile(scriptPath, script, 'utf8');
  await chmod(scriptPath, 0o755);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      scheduled: false,
      targetVersion,
      targetAppPath: resolvedTarget,
      stagedAppPath: stagedSiblingApp,
      backupAppPath: backupSiblingApp,
      scriptPath,
      healthUrls,
      sha256: dl.sha256,
      bytes: dl.bytes,
    };
  }

  const child = spawn('/bin/bash', [scriptPath], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  return {
    ok: true,
    scheduled: true,
    targetVersion,
    targetAppPath: resolvedTarget,
    backupAppPath: backupSiblingApp,
    sha256: dl.sha256,
    bytes: dl.bytes,
  };
}

module.exports = {
  DEFAULT_REPO,
  normalizeTagVersion,
  parseSha256Sums,
  resolveCurrentAppBundlePath,
  readCoreUpdateStatus,
  checkGitHubRelease,
  downloadAndVerifyAsset,
  inspectTarArchiveSafety,
  downloadAndInstallRemotePackage,
  getHealthCheckCandidateUrls,
  stageAndApplyCoreAppUpdate,
  snapshotSqliteDatabasesBeforeUpdate,
};
