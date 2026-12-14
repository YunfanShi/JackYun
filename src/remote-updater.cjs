'use strict';

const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { existsSync, lstatSync, readdirSync } = require('node:fs');
const { mkdir, rename, rm, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { compareSemver, DESKTOP_CORE_VERSION, installPackage } = require('./package-store.cjs');

const DEFAULT_REPO = 'YunfanShi/JackYun';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 300 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 15_000;

function normalizeTagVersion(tag) {
  if (typeof tag !== 'string') return null;
  const match = tag.trim().match(/^v?(\d+\.\d+\.\d+)$/);
  return match ? match[1] : null;
}

async function checkGitHubRelease(options = {}) {
  const repo = options.repo || process.env.JACKYUN_UPDATE_REPO || DEFAULT_REPO;
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo)) {
    throw new Error('无效的 GitHub 仓库格式');
  }
  const currentDesktopVersion = options.desktopVersion || DESKTOP_CORE_VERSION;
  const currentPortalVersion = options.portalVersion || '0.0.0';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const url = `https://api.github.com/repos/${repo}/releases/latest`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `JackYun-Desktop/${currentDesktopVersion}`,
      },
      signal: controller.signal,
    });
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
    if (!res.ok) {
      return {
        ok: false,
        repo,
        offline: false,
        error: `GitHub Releases 返回 HTTP ${res.status}`,
      };
    }
    const data = await res.json();
    const releaseVersion = normalizeTagVersion(data.tag_name);
    const assets = Array.isArray(data.assets) ? data.assets : [];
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
      };
      if (/^jackyun-portal-/i.test(asset.name)) portalAssets.push(entry);
      else if (/\.(dmg|app\.tar\.gz)$/i.test(asset.name)) coreAssets.push(entry);
      else if (/\.(tar\.gz|zip|json)$/i.test(asset.name)) moduleAssets.push(entry);
    }

    const coreUpdateAvailable = Boolean(
      releaseVersion && coreAssets.length > 0 && compareSemver(releaseVersion, currentDesktopVersion) > 0,
    );

    return {
      ok: true,
      repo,
      hasRelease: true,
      tagName: data.tag_name || '',
      releaseVersion,
      name: data.name || data.tag_name || '',
      releaseNotes: typeof data.body === 'string' ? data.body.slice(0, 4000) : '',
      publishedAt: data.published_at || null,
      htmlUrl: typeof data.html_url === 'string' && data.html_url.startsWith('https://') ? data.html_url : null,
      currentDesktopVersion,
      currentPortalVersion,
      coreUpdateAvailable,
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

async function downloadAndVerifyAsset({ url, expectedSha256, destDir, filename, fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS }) {
  if (typeof url !== 'string' || !url.startsWith('https://')) {
    throw new Error('远程更新地址必须使用 HTTPS');
  }
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 || '')) {
    throw new Error('远程下载必须提供有效的 64 位 SHA-256 预期摘要');
  }
  const safeName = String(filename || 'package.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
  const root = resolve(destDir);
  await mkdir(root, { recursive: true });
  const tempPath = join(root, `.download-${randomUUID()}-${safeName}`);
  const finalPath = join(root, safeName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`下载失败：HTTP ${res.status}`);
    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error('下载文件超过 250 MB 限制');
    }
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length === 0) throw new Error('下载文件为空（网络可能中断）');
    if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error('下载文件超过 250 MB 限制');
    const actualHash = createHash('sha256').update(buf).digest('hex');
    if (actualHash !== expectedSha256) {
      throw new Error(`下载文件校验失败：预期 ${expectedSha256.slice(0, 12)}...，实际 ${actualHash.slice(0, 12)}...`);
    }
    await writeFile(tempPath, buf, { flag: 'wx', mode: 0o600 });
    await rename(tempPath, finalPath);
    return { filePath: finalPath, bytes: buf.length, sha256: actualHash };
  } finally {
    clearTimeout(timer);
    await rm(tempPath, { force: true }).catch(() => {});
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
      requireSignature: true,
    });
  } finally {
    await rm(stageRoot, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  DEFAULT_REPO,
  normalizeTagVersion,
  checkGitHubRelease,
  downloadAndVerifyAsset,
  inspectTarArchiveSafety,
  downloadAndInstallRemotePackage,
};
