'use strict';

/**
 * JackYun GitHub Plugin Store & Auto-Update Engine
 *
 * Fetches official/custom plugin registries directly from GitHub
 * (GitHub Releases plugins-registry.json -> fallback to raw.githubusercontent.com/<repo>/<branch>/plugins/registry.json),
 * compares installed versions against remote versions, and installs/updates plugins
 * directly from GitHub with full SHA-256 verification and automatic rollback support.
 */

const { createHash, randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const { mkdir, rm, writeFile } = require('node:fs/promises');
const { dirname, join, resolve } = require('node:path');
const {
  compareSemver,
  DESKTOP_CORE_VERSION,
  installPackage,
  listPackages,
} = require('./package-store.cjs');
const {
  DEFAULT_REPO,
  downloadAndInstallRemotePackage,
} = require('./remote-updater.cjs');

const DEFAULT_BRANCH = 'main';
const REGISTRY_TIMEOUT_MS = 12_000;
const REGISTRY_CACHE_TTL_MS = 90_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_SINGLE_PLUGIN_FILE_BYTES = 15 * 1024 * 1024;
const VALID_REPO_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;
const VALID_BRANCH_RE = /^[a-zA-Z0-9._\/-]{1,80}$/;

const registryMemoryCache = new Map();

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function validateRepo(repo) {
  const clean = String(repo || process.env.JACKYUN_UPDATE_REPO || DEFAULT_REPO).trim();
  if (!VALID_REPO_RE.test(clean)) {
    throw new Error('无效的 GitHub 仓库格式，应为 owner/repo（例如 YunfanShi/JackYun）');
  }
  return clean;
}

function validateBranch(branch) {
  const clean = String(branch || process.env.JACKYUN_PLUGIN_BRANCH || DEFAULT_BRANCH).trim();
  if (!VALID_BRANCH_RE.test(clean) || clean.includes('..')) {
    throw new Error('无效的 GitHub 分支名');
  }
  return clean;
}

function safeRelativePath(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return null;
  const normalized = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.startsWith('/')) return null;
  return normalized;
}

function buildHeaders(desktopVersion, token, accept = 'application/json') {
  const headers = {
    'User-Agent': `JackYun-Plugin-Manager/${desktopVersion || DESKTOP_CORE_VERSION}`,
    Accept: accept,
  };
  const resolvedToken = token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (resolvedToken) headers.Authorization = `Bearer ${resolvedToken}`;
  return headers;
}

async function fetchJsonWithTimeout(url, { fetchImpl, headers, timeoutMs = REGISTRY_TIMEOUT_MS }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { redirect: 'follow', headers, signal: controller.signal });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err && err.name === 'AbortError' ? '请求超时' : (err instanceof Error ? err.message : String(err)),
      data: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch the remote plugin registry from GitHub with a 90s in-memory TTL cache.
 */
async function fetchGitHubPluginRegistry(options = {}) {
  const repo = validateRepo(options.repo);
  const branch = validateBranch(options.branch);
  const desktopVersion = options.desktopVersion || DESKTOP_CORE_VERSION;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const headers = buildHeaders(desktopVersion, options.token);

  const cacheKey = `${repo}@${branch}:${options.preferRelease ? 'rel' : 'raw'}`;
  const useCache = !options.forceRefresh && !options.fetchImpl;
  const cached = useCache ? registryMemoryCache.get(cacheKey) : null;

  let registry = null;
  let resolvedSource = '';
  let resolvedUrl = '';
  const errors = [];

  if (cached && Date.now() - cached.ts < REGISTRY_CACHE_TTL_MS) {
    registry = cached.registry;
    resolvedSource = cached.source;
    resolvedUrl = cached.url;
  } else {
    const candidates = [
      {
        source: 'github-raw',
        url: `https://raw.githubusercontent.com/${repo}/${branch}/plugins/registry.json`,
      },
      {
        source: 'github-release',
        url: `https://github.com/${repo}/releases/latest/download/plugins-registry.json`,
      },
    ];

    if (options.preferRelease) {
      candidates.reverse();
    }

    for (const cand of candidates) {
      const res = await fetchJsonWithTimeout(cand.url, {
        fetchImpl,
        headers,
        timeoutMs: options.timeoutMs || REGISTRY_TIMEOUT_MS,
      });
      if (res.ok && res.data && Array.isArray(res.data.plugins)) {
        registry = res.data;
        resolvedSource = cand.source;
        resolvedUrl = cand.url;
        if (useCache) {
          registryMemoryCache.set(cacheKey, {
            ts: Date.now(),
            registry,
            source: resolvedSource,
            url: resolvedUrl,
          });
        }
        break;
      }
      errors.push(`${cand.source}: ${res.error || `HTTP ${res.status}`}`);
    }
  }

  if (!registry) {
    return {
      ok: false,
      repo,
      branch,
      offline: true,
      error: `无法从 GitHub 拉取插件注册表（${errors.join('；')}）`,
      plugins: [],
      updateCount: 0,
    };
  }

  const installed = options.store ? await listPackages(options.store) : [];
  const installedMap = new Map(installed.filter((p) => p.kind === 'module').map((p) => [p.id, p]));

  const plugins = registry.plugins
    .filter((p) => p && typeof p.id === 'string' && typeof p.version === 'string')
    .map((p) => {
      const local = installedMap.get(p.id);
      const installedVersion = local ? (local.active || local.version || null) : null;
      let status = 'not_installed';
      let hasUpdate = false;
      if (installedVersion) {
        try {
          const cmp = compareSemver(p.version, installedVersion);
          if (cmp > 0) {
            status = 'update_available';
            hasUpdate = true;
          } else {
            status = 'up_to_date';
          }
        } catch {
          status = p.version !== installedVersion ? 'update_available' : 'up_to_date';
          hasUpdate = status === 'update_available';
        }
      }

      const rawBaseUrl =
        typeof p.rawBaseUrl === 'string' && p.rawBaseUrl.startsWith('https://')
          ? p.rawBaseUrl.replace(/\/+$/, '')
          : `https://raw.githubusercontent.com/${repo}/${branch}/plugins/${encodeURIComponent(p.id)}`;

      return {
        id: p.id,
        name: p.name || p.id,
        description: p.description || '',
        version: p.version,
        platforms: Array.isArray(p.platforms) ? p.platforms : ['macos', 'web'],
        capabilities: Array.isArray(p.capabilities) ? p.capabilities : ['ui', 'storage'],
        permissions: Array.isArray(p.permissions) ? p.permissions : ['module-storage'],
        ui: p.ui || null,
        backend: p.backend || null,
        nativeApp: p.nativeApp || null,
        contributes: p.contributes || null,
        minDesktopVersion: p.minDesktopVersion || '0.4.0',
        archive: p.archive || null,
        archiveSha256: p.archiveSha256 || null,
        archiveSize: Number(p.archiveSize || 0),
        releaseDownloadUrl:
          typeof p.releaseDownloadUrl === 'string' && p.releaseDownloadUrl.startsWith('https://')
            ? p.releaseDownloadUrl
            : null,
        rawBaseUrl,
        files: p.files && typeof p.files === 'object' ? p.files : {},
        installed: Boolean(local),
        installedVersion,
        enabled: local ? Boolean(local.enabled) : false,
        status,
        hasUpdate,
      };
    });

  const updateCount = plugins.filter((p) => p.hasUpdate).length;

  return {
    ok: true,
    repo,
    branch,
    source: resolvedSource,
    registryUrl: resolvedUrl,
    releaseTag: registry.releaseTag || null,
    updatedAt: registry.updatedAt || null,
    pluginCount: plugins.length,
    updateCount,
    plugins,
  };
}

async function downloadRawPluginDir({
  rawBaseUrl,
  stageDir,
  desktopVersion,
  token,
  fetchImpl,
  timeoutMs = DOWNLOAD_TIMEOUT_MS,
}) {
  const headers = buildHeaders(desktopVersion, token, '*/*');
  const manifestUrl = `${rawBaseUrl}/manifest.json`;

  const mRes = await fetchJsonWithTimeout(manifestUrl, { fetchImpl, headers, timeoutMs });
  if (!mRes.ok || !mRes.data || typeof mRes.data !== 'object') {
    throw new Error(`无法下载插件 manifest.json（${mRes.error || `HTTP ${mRes.status}`}）`);
  }
  const manifest = mRes.data;
  if (!manifest.id || !manifest.version || !manifest.files || typeof manifest.files !== 'object') {
    throw new Error('远端插件 manifest.json 缺少必要字段（id / version / files）');
  }

  await mkdir(stageDir, { recursive: true });
  await writeFile(join(stageDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const entries = Object.entries(manifest.files);
  if (entries.length === 0) {
    throw new Error('远端插件 manifest.json 未声明任何文件');
  }

  await runWithConcurrency(entries, 4, async ([relPath, expectedSha]) => {
    const safeRel = safeRelativePath(relPath);
    if (!safeRel) throw new Error(`远端插件包含非法文件路径：${relPath}`);
    if (!/^[a-f0-9]{64}$/i.test(String(expectedSha || ''))) {
      throw new Error(`远端插件文件 ${safeRel} 缺少有效的 SHA-256 校验值`);
    }

    const fileUrl = `${rawBaseUrl}/${safeRel.split('/').map(encodeURIComponent).join('/')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let buf;
    try {
      const res = await fetchImpl(fileUrl, { redirect: 'follow', headers, signal: controller.signal });
      if (!res.ok) throw new Error(`下载插件文件 ${safeRel} 失败：HTTP ${res.status}`);
      buf = Buffer.from(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }

    if (buf.length > MAX_SINGLE_PLUGIN_FILE_BYTES) {
      throw new Error(`插件文件 ${safeRel} 超过 15 MB 安全上限`);
    }
    const actualSha = createHash('sha256').update(buf).digest('hex');
    if (actualSha !== String(expectedSha).toLowerCase()) {
      throw new Error(
        `插件文件 ${safeRel} SHA-256 校验失败（预期 ${String(expectedSha).slice(0, 12)}...，实际 ${actualSha.slice(0, 12)}...）`,
      );
    }

    const destPath = join(stageDir, safeRel);
    await mkdir(dirname(destPath), { recursive: true });
    await writeFile(destPath, buf);
  });

  return { manifest, fileCount: entries.length };
}

/**
 * Download and install (or update) a single plugin directly from GitHub.
 * Tries GitHub Release .tar.gz archive (if available and reachable), automatically
 * falling back to downloading verified files directly from GitHub `plugins/<id>/`.
 */
async function installPluginFromGitHub({
  id,
  repo,
  branch,
  store,
  dataDir,
  desktopVersion = DESKTOP_CORE_VERSION,
  security = {},
  fetchImpl = globalThis.fetch,
  token,
  timeoutMs = DOWNLOAD_TIMEOUT_MS,
  registryEntry = null,
}) {
  const pluginId = String(id || '').trim();
  if (!pluginId) throw new Error('请指定要安装的插件 ID');

  let entry = registryEntry;
  if (!entry) {
    const reg = await fetchGitHubPluginRegistry({
      repo,
      branch,
      store,
      desktopVersion,
      fetchImpl,
      token,
    });
    if (!reg.ok) throw new Error(reg.error || '无法获取 GitHub 插件注册表');
    entry = reg.plugins.find((p) => p.id === pluginId);
    if (!entry) throw new Error(`在 GitHub 插件仓库中未找到插件：${pluginId}`);
  }

  let releaseError = null;
  // Strategy A: GitHub Release .tar.gz archive with SHA-256 verification
  if (entry.releaseDownloadUrl && /^[a-f0-9]{64}$/i.test(String(entry.archiveSha256 || ''))) {
    try {
      const installed = await downloadAndInstallRemotePackage({
        url: entry.releaseDownloadUrl,
        expectedSha256: String(entry.archiveSha256).toLowerCase(),
        store,
        dataDir,
        desktopVersion,
        trustedPublicKeys: security?.trustedPublicKeys || {},
        requireSignature: false,
        fetchImpl,
        timeoutMs,
      });
      return {
        ...installed,
        source: 'github-release',
        downloadUrl: entry.releaseDownloadUrl,
      };
    } catch (err) {
      releaseError = err instanceof Error ? err.message : String(err);
    }
  }

  // Strategy B: Direct GitHub raw download from plugins/<id>/ with per-file SHA-256 verification
  const stageBase = dataDir && resolve(dataDir) !== resolve(store) ? resolve(dataDir) : require('node:os').tmpdir();
  const stageRoot = join(stageBase, '.github-plugin-stage', `${pluginId}-${randomUUID()}`);
  const pkgDir = join(stageRoot, pluginId);
  try {
    await downloadRawPluginDir({
      rawBaseUrl: entry.rawBaseUrl,
      stageDir: pkgDir,
      desktopVersion,
      token,
      fetchImpl,
      timeoutMs,
    });
    if (!existsSync(join(pkgDir, 'manifest.json'))) {
      throw new Error('插件包缺少 manifest.json');
    }
    const installed = await installPackage(store, pkgDir, {
      desktopVersion,
      trustedPublicKeys: security?.trustedPublicKeys || {},
      requireSignature: false,
      allowOverwriteSameVersion: true,
    });
    return {
      ...installed,
      source: 'github-raw',
      downloadUrl: entry.rawBaseUrl,
      ...(releaseError ? { releaseFallbackReason: releaseError } : {}),
    };
  } finally {
    await rm(stageRoot, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Check and update all installed plugins that have newer versions on GitHub.
 */
async function updateAllPluginsFromGitHub(options = {}) {
  const reg = await fetchGitHubPluginRegistry(options);
  if (!reg.ok) {
    throw new Error(reg.error || '无法连接 GitHub 检查插件更新');
  }
  const targets = reg.plugins.filter((p) => p.hasUpdate);
  const updated = [];
  const failed = [];

  await runWithConcurrency(targets, 3, async (item) => {
    try {
      const res = await installPluginFromGitHub({
        ...options,
        id: item.id,
        registryEntry: item,
      });
      updated.push({
        id: item.id,
        name: item.name,
        from: item.installedVersion,
        to: res.version || item.version,
        source: res.source,
      });
    } catch (err) {
      failed.push({
        id: item.id,
        name: item.name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return {
    ok: failed.length === 0,
    repo: reg.repo,
    branch: reg.branch,
    checked: reg.pluginCount,
    updated,
    failed,
  };
}

module.exports = {
  DEFAULT_BRANCH,
  fetchGitHubPluginRegistry,
  installPluginFromGitHub,
  updateAllPluginsFromGitHub,
};
