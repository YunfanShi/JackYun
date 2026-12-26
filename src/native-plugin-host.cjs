'use strict';

const { execFile, spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const { basename, resolve } = require('node:path');

const VALID_NATIVE_KINDS = new Set(['macos-app', 'binary', 'cli', 'script', 'url-scheme']);
const VALID_INTERPRETERS = new Set(['python3', 'node', 'bash', 'sh', 'zsh', 'osascript', 'swift']);

function expandHome(rawPath) {
  const value = String(rawPath || '').trim();
  if (!value) return '';
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return resolve(homedir(), value.slice(2));
  return value;
}

function resolveNativeTargetPath(nativeApp) {
  if (!nativeApp || typeof nativeApp !== 'object') return null;
  const candidates = [];
  if (typeof nativeApp.appPath === 'string' && nativeApp.appPath.trim()) {
    candidates.push(expandHome(nativeApp.appPath));
  }
  if (typeof nativeApp.executable === 'string' && nativeApp.executable.trim()) {
    candidates.push(expandHome(nativeApp.executable));
  }
  if (typeof nativeApp.scriptPath === 'string' && nativeApp.scriptPath.trim()) {
    candidates.push(expandHome(nativeApp.scriptPath));
  }
  if (Array.isArray(nativeApp.fallbackPaths)) {
    for (const p of nativeApp.fallbackPaths) {
      if (typeof p === 'string' && p.trim()) candidates.push(expandHome(p));
    }
  }
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return candidates[0] || null;
}

async function discoverMacAppViaSpotlight(nativeApp) {
  if (process.platform !== 'darwin' || !nativeApp || typeof nativeApp !== 'object') return null;
  const queries = [];
  const bundleId = typeof nativeApp.bundleId === 'string' ? nativeApp.bundleId.trim() : '';
  if (bundleId && /^[a-zA-Z0-9._-]+$/.test(bundleId)) {
    queries.push(`kMDItemCFBundleIdentifier == '${bundleId}'`);
  }
  const appName = typeof nativeApp.appPath === 'string' && nativeApp.appPath.trim()
    ? basename(nativeApp.appPath.trim())
    : '';
  if (appName && appName.endsWith('.app') && !appName.includes("'")) {
    queries.push(`kMDItemFSName == '${appName}'`);
  }
  for (const q of queries) {
    try {
      const res = await execFileAsync('/usr/bin/mdfind', [q], { timeout: 3000 });
      const hits = res.stdout
        .split('\n')
        .map((s) => s.trim())
        .filter((p) => p && p.endsWith('.app') && !p.includes('/.Trash/') && existsSync(p));
      if (hits.length > 0) {
        // Prefer /Applications, ~/Applications, then build/dev locations
        hits.sort((a, b) => {
          const score = (p) => (p.startsWith('/Applications/') ? 0 : p.includes('/Applications/') ? 1 : p.includes('/build/') ? 2 : 3);
          return score(a) - score(b);
        });
        return hits[0];
      }
    } catch {
      // Ignore Spotlight errors and try next query
    }
  }
  return null;
}

async function resolveNativeTargetPathAsync(nativeApp) {
  const direct = resolveNativeTargetPath(nativeApp);
  if (direct && existsSync(direct)) return direct;
  if ((nativeApp?.kind || 'macos-app') === 'macos-app') {
    const found = await discoverMacAppViaSpotlight(nativeApp);
    if (found) return found;
  }
  return direct;
}

function execFileAsync(file, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(file, args, { timeout: 25000, maxBuffer: 2 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || '执行失败').toString().trim();
        const wrapped = new Error(msg);
        wrapped.stdout = (stdout || '').toString();
        wrapped.stderr = (stderr || '').toString();
        wrapped.code = err.code;
        return rejectPromise(wrapped);
      }
      resolvePromise({
        stdout: (stdout || '').toString(),
        stderr: (stderr || '').toString(),
      });
    });
  });
}

const NATIVE_STATUS_CACHE_TTL_MS = 4000;
const nativeStatusCache = new Map();

function nativeCacheKey(nativeApp) {
  if (!nativeApp || typeof nativeApp !== 'object') return '';
  return JSON.stringify([
    nativeApp.kind || '',
    nativeApp.appPath || '',
    nativeApp.executable || '',
    nativeApp.scriptPath || '',
    nativeApp.urlScheme || '',
    nativeApp.processName || '',
  ]);
}

function invalidateNativeStatusCache(nativeApp) {
  const key = nativeCacheKey(nativeApp);
  if (key) nativeStatusCache.delete(key);
}

async function getNativeStatus(nativeApp) {
  if (!nativeApp || typeof nativeApp !== 'object') {
    return { configured: false, kind: null, available: false, running: false, resolvedPath: null };
  }
  const cacheKey = nativeCacheKey(nativeApp);
  const cached = cacheKey ? nativeStatusCache.get(cacheKey) : null;
  if (cached && Date.now() - cached.at < NATIVE_STATUS_CACHE_TTL_MS) {
    return cached.value;
  }

  const kind = VALID_NATIVE_KINDS.has(nativeApp.kind) ? nativeApp.kind : 'macos-app';
  if (kind === 'url-scheme') {
    const scheme = String(nativeApp.urlScheme || '').trim();
    const result = {
      configured: Boolean(scheme),
      kind,
      available: Boolean(scheme),
      running: false,
      resolvedPath: scheme || null,
      bundleId: null,
    };
    if (cacheKey) nativeStatusCache.set(cacheKey, { at: Date.now(), value: result });
    return result;
  }

  const resolvedPath = await resolveNativeTargetPathAsync(nativeApp);
  const exists = Boolean(resolvedPath && existsSync(resolvedPath));
  let available = exists;

  // For CLI tools like `ffmpeg` or `python3` without slash, check PATH via /usr/bin/which
  if (!available && (kind === 'cli' || kind === 'binary') && resolvedPath && !resolvedPath.includes('/')) {
    try {
      const whichRes = await execFileAsync('/usr/bin/which', [resolvedPath], { timeout: 3000 });
      if (whichRes.stdout.trim()) available = true;
    } catch {
      available = false;
    }
  }

  let running = false;
  if (kind === 'macos-app' && available) {
    const appBase = basename(resolvedPath || '', '.app');
    const queryTerm = String(nativeApp.processName || appBase || '').trim();
    if (queryTerm) {
      try {
        const res = await execFileAsync('/usr/bin/pgrep', ['-f', queryTerm], { timeout: 3000 });
        running = Boolean(res.stdout.trim());
      } catch {
        running = false;
      }
    }
  }

  const result = {
    configured: true,
    kind,
    available,
    running,
    resolvedPath,
    bundleId: nativeApp.bundleId || null,
  };
  if (cacheKey) nativeStatusCache.set(cacheKey, { at: Date.now(), value: result });
  return result;
}

async function launchNativePlugin(nativeApp, extraArgs = []) {
  if (!nativeApp || typeof nativeApp !== 'object') {
    throw new Error('该插件未配置原生软件接入信息 (nativeApp)');
  }
  invalidateNativeStatusCache(nativeApp);
  const kind = VALID_NATIVE_KINDS.has(nativeApp.kind) ? nativeApp.kind : 'macos-app';
  const baseArgs = Array.isArray(nativeApp.args) ? nativeApp.args.map(String) : [];
  const runtimeArgs = Array.isArray(extraArgs) ? extraArgs.map(String).slice(0, 24) : [];
  const mergedArgs = [...baseArgs, ...runtimeArgs];

  if (kind === 'url-scheme') {
    const urlScheme = String(nativeApp.urlScheme || '').trim();
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(urlScheme)) {
      throw new Error('无效的 URL Scheme，需形如 obsidian:// 或 shortcuts://');
    }
    await execFileAsync('/usr/bin/open', [urlScheme]);
    return { ok: true, kind, launched: true, target: urlScheme };
  }

  const targetPath = await resolveNativeTargetPathAsync(nativeApp);
  if (!targetPath) {
    throw new Error('未找到目标软件或可执行文件路径');
  }

  if (kind === 'macos-app') {
    if (existsSync(targetPath)) {
      const openArgs = ['-a', targetPath];
      if (mergedArgs.length > 0) {
        openArgs.push('--args', ...mergedArgs);
      }
      await execFileAsync('/usr/bin/open', openArgs);
      return { ok: true, kind, launched: true, target: targetPath, args: mergedArgs };
    }
    if (typeof nativeApp.bundleId === 'string' && /^[a-zA-Z0-9._-]+$/.test(nativeApp.bundleId.trim())) {
      const openArgs = ['-b', nativeApp.bundleId.trim()];
      if (mergedArgs.length > 0) {
        openArgs.push('--args', ...mergedArgs);
      }
      await execFileAsync('/usr/bin/open', openArgs);
      return { ok: true, kind, launched: true, target: nativeApp.bundleId.trim(), args: mergedArgs };
    }
    throw new Error(`未在本机找到应用包：${targetPath}`);
  }

  if (kind === 'script') {
    if (!existsSync(targetPath)) {
      throw new Error(`脚本文件不存在：${targetPath}`);
    }
    const interpreter = VALID_INTERPRETERS.has(nativeApp.interpreter) ? nativeApp.interpreter : 'python3';
    const cwd = nativeApp.workingDir ? expandHome(nativeApp.workingDir) : undefined;
    const res = await execFileAsync(interpreter, [targetPath, ...mergedArgs], {
      cwd: cwd && existsSync(cwd) ? cwd : undefined,
      timeout: 30000,
    });
    return {
      ok: true,
      kind,
      launched: true,
      target: targetPath,
      stdout: res.stdout.slice(0, 24000),
      stderr: res.stderr.slice(0, 8000),
    };
  }

  // binary or cli
  const cwd = nativeApp.workingDir ? expandHome(nativeApp.workingDir) : undefined;
  if (nativeApp.detached) {
    const child = spawn(targetPath, mergedArgs, {
      cwd: cwd && existsSync(cwd) ? cwd : undefined,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true, kind, launched: true, pid: child.pid, target: targetPath };
  }
  const res = await execFileAsync(targetPath, mergedArgs, {
    cwd: cwd && existsSync(cwd) ? cwd : undefined,
    timeout: 30000,
  });
  return {
    ok: true,
    kind,
    launched: true,
    target: targetPath,
    stdout: res.stdout.slice(0, 24000),
    stderr: res.stderr.slice(0, 8000),
  };
}

async function stopNativePlugin(nativeApp) {
  if (!nativeApp || typeof nativeApp !== 'object') return { stopped: false };
  invalidateNativeStatusCache(nativeApp);
  if (nativeApp.kind !== 'macos-app') return { stopped: false };
  const resolvedPath = resolveNativeTargetPath(nativeApp);
  const appBase = basename(resolvedPath || '', '.app');
  if (!appBase) return { stopped: false };
  try {
    await execFileAsync('/usr/bin/osascript', ['-e', `tell application "${appBase.replace(/"/g, '\\"')}" to quit`], { timeout: 6000 });
    return { stopped: true, app: appBase };
  } catch {
    return { stopped: false, app: appBase };
  }
}

async function pickNativeApplicationDialog() {
  const script = 'POSIX path of (choose file with prompt "选择要接入 JackYun 的 macOS 软件 (.app) 或可执行脚本" default location (POSIX file "/Applications"))';
  try {
    const res = await execFileAsync('/usr/bin/osascript', ['-e', script], { timeout: 60000 });
    const chosen = res.stdout.trim().replace(/\/+$/, '');
    if (!chosen) return { cancelled: true, path: '' };
    const isApp = chosen.toLowerCase().endsWith('.app');
    return {
      cancelled: false,
      path: chosen,
      name: basename(chosen, isApp ? '.app' : ''),
      suggestedKind: isApp ? 'macos-app' : /\.(py|js|mjs|sh|zsh|scpt|swift)$/i.test(chosen) ? 'script' : 'binary',
    };
  } catch {
    return { cancelled: true, path: '' };
  }
}

module.exports = {
  VALID_NATIVE_KINDS,
  VALID_INTERPRETERS,
  resolveNativeTargetPath,
  getNativeStatus,
  launchNativePlugin,
  stopNativePlugin,
  pickNativeApplicationDialog,
};
