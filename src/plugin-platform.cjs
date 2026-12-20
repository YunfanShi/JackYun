'use strict';

const { randomUUID } = require('node:crypto');
const { mkdir, readdir, readFile, rm, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const {
  createPackageFromDir,
  installPackage,
  listPackages,
  DESKTOP_CORE_VERSION,
} = require('./package-store.cjs');
const { VALID_NATIVE_KINDS, VALID_INTERPRETERS } = require('./native-plugin-host.cjs');

const VALID_ID = /^[a-z][a-z0-9-]{1,48}$/;
const VALID_PERMISSIONS = new Set([
  'module-storage',
  'read-cues',
  'lan-sync',
  'power-control',
  'local-llm',
  'native-backend',
  'native-app-launch',
  'google-drive',
  'filesystem-export',
  'camera-device',
  'island-live',
  'notes-vault',
  'notifications',
]);

function candidateCatalogDirs() {
  const dirs = [];
  if (process.env.JACKYUN_PLUGIN_CATALOG_DIR) {
    dirs.push(resolve(process.env.JACKYUN_PLUGIN_CATALOG_DIR));
  }
  dirs.push(resolve(__dirname, '..', 'plugins'));
  dirs.push(resolve(__dirname, '..', 'dist-packages'));
  dirs.push(resolve(process.cwd(), 'dist-packages'));
  return [...new Set(dirs)];
}

async function discoverCatalog(store) {
  const installed = await listPackages(store);
  const installedMap = new Map(installed.map((pkg) => [pkg.id, pkg]));
  const bestById = new Map();

  for (const dir of candidateCatalogDirs()) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const pkgDir = join(dir, entry.name);
      try {
        const raw = await readFile(join(pkgDir, 'manifest.json'), 'utf8');
        const manifest = JSON.parse(raw);
        if (!manifest || manifest.kind === 'portal' || !manifest.id || !manifest.version) continue;
        const existing = bestById.get(manifest.id);
        if (existing && existing.version >= manifest.version) continue;
        const activePkg = installedMap.get(manifest.id);
        bestById.set(manifest.id, {
          id: manifest.id,
          name: manifest.name || manifest.id,
          description: manifest.description || '',
          version: manifest.version,
          capabilities: manifest.capabilities || [],
          permissions: manifest.permissions || [],
          ui: manifest.ui || null,
          backend: manifest.backend || null,
          nativeApp: manifest.nativeApp || null,
          contributes: manifest.contributes || null,
          agentTools: manifest.agentTools || [],
          sourcePath: pkgDir,
          installed: Boolean(activePkg),
          installedVersion: activePkg?.active || activePkg?.version || null,
          enabled: activePkg?.enabled ?? false,
        });
      } catch {
        // Ignore non-package directories
      }
    }
  }

  return [...bestById.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildNativeLauncherHtml({ name, description, nativeApp, accent, commands }) {
  const kindLabelMap = {
    'macos-app': 'macOS 原生应用 (.app)',
    binary: '原生二进制程序',
    cli: 'CLI 命令行工具',
    script: '本地脚本引擎',
    'url-scheme': 'URL Scheme 协议唤起',
  };
  const kindLabel = kindLabelMap[nativeApp.kind] || '原生软件插件';
  const targetDisplay = nativeApp.appPath || nativeApp.executable || nativeApp.scriptPath || nativeApp.urlScheme || '';
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(accent || '') ? accent : '#60a5fa';
  const cmdButtons = Array.isArray(commands) && commands.length > 0
    ? commands
        .map(
          (c, i) =>
            `<button class="cmd-chip" data-cmd-idx="${i}"><span>${escapeHtml(c.title)}</span>${
              c.shortcut ? `<kbd>${escapeHtml(c.shortcut)}</kbd>` : ''
            }</button>`,
        )
        .join('')
    : '';
  const serializedCmds = JSON.stringify(commands || []).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(name)}</title>
<style>
  :root { color-scheme: dark; --accent: ${safeAccent}; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 20px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
    background: radial-gradient(circle at 12% 10%, rgba(55,48,163,.32), transparent 46%),
                radial-gradient(circle at 88% 85%, rgba(88,28,135,.28), transparent 46%),
                #09090d;
    color: #f5f5f7;
  }
  .panel {
    max-width: 820px; margin: 0 auto; padding: 22px;
    border-radius: 20px;
    background: rgba(255,255,255,0.048);
    border: 1px solid rgba(255,255,255,0.10);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.09), 0 18px 42px -18px rgba(0,0,0,0.75);
    backdrop-filter: blur(28px) saturate(160%);
  }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .badge {
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
    border-radius: 999px; font-size: 11px; font-weight: 600;
    background: rgba(96,165,250,0.16); color: #93c5fd; border: 1px solid rgba(96,165,250,0.32);
  }
  h1 { margin: 10px 0 6px; font-size: 20px; letter-spacing: -0.02em; }
  p.desc { margin: 0; font-size: 13px; color: rgba(255,255,255,0.62); line-height: 1.5; }
  .path-box {
    margin-top: 14px; padding: 10px 12px; border-radius: 12px;
    background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.08);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: rgba(255,255,255,0.78);
    word-break: break-all;
  }
  .actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 16px; }
  button {
    cursor: pointer; border-radius: 12px; padding: 9px 16px; font-size: 13px; font-weight: 600;
    border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.07); color: #f5f5f7;
    transition: all .15s ease;
  }
  button:hover { background: rgba(255,255,255,0.12); border-color: rgba(255,255,255,0.24); }
  button.primary { background: var(--accent); color: #060913; border-color: transparent; }
  button.primary:hover { filter: brightness(1.08); }
  .cmds { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
  .cmd-chip { display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px; font-size: 12px; }
  kbd { font-family: ui-monospace, monospace; font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(255,255,255,0.12); }
  .args-row { display: flex; gap: 8px; margin-top: 14px; }
  input {
    flex: 1; padding: 9px 12px; border-radius: 12px; font-size: 12.5px;
    background: rgba(10,12,20,0.72); border: 1px solid rgba(255,255,255,0.12); color: #f5f5f7;
    font-family: ui-monospace, monospace;
  }
  pre {
    margin-top: 14px; padding: 12px; border-radius: 12px; max-height: 280px; overflow: auto;
    background: rgba(5,7,14,0.82); border: 1px solid rgba(255,255,255,0.08);
    font-family: ui-monospace, monospace; font-size: 12px; color: #cbd5e1; white-space: pre-wrap;
  }
  .status-pill { font-size: 12px; padding: 5px 11px; border-radius: 999px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); }
</style>
</head>
<body>
  <div class="panel">
    <div class="top">
      <div>
        <span class="badge">${escapeHtml(kindLabel)}</span>
        <h1>${escapeHtml(name)}</h1>
        <p class="desc">${escapeHtml(description || '已通过 JackYun 通用插件宿主挂载的原生软件扩展。')}</p>
      </div>
      <span id="statusPill" class="status-pill">检测运行状态...</span>
    </div>
    <div class="path-box">${escapeHtml(targetDisplay)}</div>
    <div class="actions">
      <button id="launchBtn" class="primary">立即启动 / 切到前台</button>
      <button id="refreshBtn">刷新状态</button>
      ${nativeApp.kind === 'macos-app' ? '<button id="stopBtn">退出原生应用</button>' : ''}
    </div>
    ${cmdButtons ? `<div class="cmds">${cmdButtons}</div>` : ''}
    <div class="args-row">
      <input id="extraArgs" placeholder="可选附加启动参数（空格分隔，例如 --version）" />
      <button id="runArgsBtn">带参数执行</button>
    </div>
    <pre id="output">等待调用原生软件宿主...</pre>
  </div>
  <script src="/__desktop/v1/sdk.js"></script>
  <script>
    var COMMANDS = ${serializedCmds};
    var pill = document.getElementById('statusPill');
    var out = document.getElementById('output');
    async function refresh() {
      try {
        var st = await window.JackYunDesktop.native.status();
        pill.textContent = !st.available ? '未找到目标文件' : (st.running ? '原生进程运行中' : '就绪 · 点击启动');
        pill.style.color = !st.available ? '#fca5a5' : (st.running ? '#34d399' : '#93c5fd');
      } catch (e) {
        pill.textContent = '状态检测失败';
        out.textContent = e.message || String(e);
      }
    }
    async function invoke(args) {
      out.textContent = '正在执行原生软件调用...';
      try {
        var res = await window.JackYunDesktop.native.launch(args || []);
        var lines = ['调用成功 · 目标: ' + (res.target || '')];
        if (res.stdout) lines.push('', '--- stdout ---', res.stdout);
        if (res.stderr) lines.push('', '--- stderr ---', res.stderr);
        out.textContent = lines.join('\\n');
        setTimeout(refresh, 400);
      } catch (e) {
        out.textContent = '调用失败：' + (e.message || String(e));
      }
    }
    document.getElementById('launchBtn').onclick = function () { invoke([]); };
    document.getElementById('refreshBtn').onclick = refresh;
    var stopBtn = document.getElementById('stopBtn');
    if (stopBtn) stopBtn.onclick = async function () {
      var res = await window.JackYunDesktop.native.stop();
      out.textContent = res.stopped ? '已发送退出请求' : '目标应用当前未运行';
      setTimeout(refresh, 400);
    };
    document.getElementById('runArgsBtn').onclick = function () {
      var raw = document.getElementById('extraArgs').value.trim();
      var parts = raw ? raw.split(/\\s+/) : [];
      invoke(parts);
    };
    document.querySelectorAll('.cmd-chip').forEach(function (btn) {
      btn.onclick = function () {
        var c = COMMANDS[Number(btn.getAttribute('data-cmd-idx'))];
        if (c) invoke(Array.isArray(c.args) ? c.args : []);
      };
    });
    refresh();
  </script>
</body>
</html>`;
}

async function registerNativeSoftwarePlugin({ store, dataDir, desktopVersion, security, input }) {
  const id = String(input?.id || '').trim().toLowerCase();
  if (!VALID_ID.test(id)) {
    throw new Error('插件 ID 需为 2-49 位小写字母、数字或短横线，且以字母开头（例如 obsidian-vault）');
  }
  const name = String(input?.name || '').trim().slice(0, 80);
  if (!name) throw new Error('请填写软件插件名称');
  const description = String(input?.description || '').trim().slice(0, 280);
  const version = /^\d+\.\d+\.\d+$/.test(String(input?.version || '').trim())
    ? String(input.version).trim()
    : '1.0.0';
  const kind = VALID_NATIVE_KINDS.has(input?.kind) ? input.kind : 'macos-app';
  const target = String(input?.target || input?.appPath || input?.executable || input?.scriptPath || input?.urlScheme || '').trim();
  if (!target) {
    throw new Error('请填写软件路径 (.app)、可执行文件、脚本路径或 URL Scheme');
  }
  const args = Array.isArray(input?.args)
    ? input.args.map((a) => String(a)).filter(Boolean).slice(0, 24)
    : typeof input?.args === 'string' && input.args.trim()
      ? input.args.trim().split(/\s+/).slice(0, 24)
      : [];
  const fallbackPaths = Array.isArray(input?.fallbackPaths)
    ? input.fallbackPaths.map((p) => String(p).trim()).filter(Boolean).slice(0, 8)
    : [];
  const icon = String(input?.icon || (kind === 'macos-app' ? 'apps' : kind === 'url-scheme' ? 'link' : 'terminal')).trim().slice(0, 32);
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(input?.accent || '')) ? input.accent : '#60a5fa';
  const category = String(input?.category || 'native-software').trim().slice(0, 24);

  const nativeApp = {
    kind,
    ...(kind === 'macos-app' ? { appPath: target } : {}),
    ...(kind === 'binary' || kind === 'cli' ? { executable: target } : {}),
    ...(kind === 'script'
      ? {
          scriptPath: target,
          interpreter: VALID_INTERPRETERS.has(input?.interpreter) ? input.interpreter : 'python3',
        }
      : {}),
    ...(kind === 'url-scheme' ? { urlScheme: target } : {}),
    ...(args.length ? { args } : {}),
    ...(fallbackPaths.length ? { fallbackPaths } : {}),
    ...(typeof input?.bundleId === 'string' && input.bundleId.trim() ? { bundleId: input.bundleId.trim() } : {}),
    ...(typeof input?.workingDir === 'string' && input.workingDir.trim() ? { workingDir: input.workingDir.trim() } : {}),
    ...(input?.detached ? { detached: true } : {}),
  };

  const commands = Array.isArray(input?.commands) && input.commands.length > 0
    ? input.commands
        .filter((c) => c && typeof c.title === 'string' && c.title.trim())
        .slice(0, 12)
        .map((c, idx) => ({
          id: String(c.id || `${id}.cmd-${idx + 1}`).trim().slice(0, 64),
          title: String(c.title).trim().slice(0, 80),
          icon: String(c.icon || icon).trim().slice(0, 32),
          ...(c.shortcut ? { shortcut: String(c.shortcut).trim().slice(0, 24) } : {}),
          action: c.action === 'open-panel' ? 'open-panel' : 'native-launch',
          ...(Array.isArray(c.args) ? { args: c.args.map(String).slice(0, 12) } : {}),
        }))
    : [
        {
          id: `${id}.launch`,
          title: `启动 ${name}`,
          icon,
          action: 'native-launch',
          args: [],
        },
      ];

  const capabilities = ['ui', 'command', kind === 'cli' || kind === 'binary' || kind === 'script' ? 'cli-tool' : 'native-app'];
  const permissions = ['native-app-launch', 'module-storage'];
  if (input?.enableGoogleDrive) {
    capabilities.push('cloud-sync');
    permissions.push('google-drive');
  }

  const customHtml = typeof input?.html === 'string' && input.html.trim() ? input.html.trim() : '';
  const finalHtml = customHtml || buildNativeLauncherHtml({ name, description, nativeApp, accent, commands });

  const workRoot = join(dataDir, 'creator-staging', `native-${id}-${randomUUID()}`);
  const srcDir = join(workRoot, 'src');
  const pkgDir = join(workRoot, 'pkg');
  await mkdir(srcDir, { recursive: true });
  try {
    await writeFile(join(srcDir, 'index.html'), finalHtml, 'utf8');
    await createPackageFromDir(srcDir, pkgDir, {
      id,
      name,
      description: description || `已挂载到 JackYun 开放平台的外部软件插件（${kind}）。`,
      version,
      kind: 'module',
      entry: 'index.html',
      capabilities,
      permissions,
      ui: {
        title: name,
        entry: 'index.html',
        surface: 'workspace',
        icon,
        accent,
        category,
      },
      nativeApp,
      contributes: { commands },
      minDesktopVersion: desktopVersion || DESKTOP_CORE_VERSION,
    });
    const installed = await installPackage(store, pkgDir, {
      desktopVersion: desktopVersion || DESKTOP_CORE_VERSION,
      trustedPublicKeys: security?.trustedPublicKeys || {},
      requireSignature: false,
      allowOverwriteSameVersion: true,
    });
    return installed;
  } finally {
    await rm(workRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function createAndInstallPlugin({ store, dataDir, desktopVersion, security, input }) {
  const id = String(input?.id || '').trim().toLowerCase();
  if (!VALID_ID.test(id)) {
    throw new Error('插件 ID 需为 2-49 位小写字母、数字或短横线，且以字母开头（例如 my-pomodoro）');
  }
  const name = String(input?.name || '').trim().slice(0, 80);
  if (!name) throw new Error('请填写插件名称');
  const description = String(input?.description || '').trim().slice(0, 280);
  const version = /^\d+\.\d+\.\d+$/.test(String(input?.version || '').trim())
    ? String(input.version).trim()
    : '1.0.0';
  const surface = input?.surface === 'widget' ? 'widget' : 'workspace';
  const icon = String(input?.icon || (surface === 'widget' ? 'timer' : 'extension')).trim().slice(0, 24);
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(input?.accent || '')) ? input.accent : '#60a5fa';
  const category = String(input?.category || 'custom').trim().slice(0, 24);
  const permissions = Array.isArray(input?.permissions)
    ? [...new Set(input.permissions.filter((p) => VALID_PERMISSIONS.has(p)))]
    : ['module-storage'];
  const html = String(input?.html || '').trim();
  if (!html || html.length > 350_000) {
    throw new Error('插件前端代码不能为空且不能超过 350KB');
  }

  const backendRuntime = input?.backend?.runtime;
  const backendCode = typeof input?.backend?.code === 'string' ? input.backend.code.trim() : '';
  const hasBackend = (backendRuntime === 'python3' || backendRuntime === 'node') && backendCode.length > 0;
  if (hasBackend && backendCode.length > 350_000) {
    throw new Error('插件后端代码不能超过 350KB');
  }

  const capabilities = surface === 'widget' ? ['ui', 'storage', 'widget'] : ['ui', 'storage'];
  let backendMeta = undefined;
  if (hasBackend) {
    capabilities.push('backend');
    if (!permissions.includes('native-backend')) permissions.push('native-backend');
    const entry = backendRuntime === 'python3' ? 'backend/server.py' : 'backend/server.js';
    backendMeta = {
      runtime: backendRuntime,
      entry,
      healthPath: '/health',
    };
  }
  const agentTools = hasBackend && Array.isArray(input?.agentTools)
    ? input.agentTools
        .filter((t) => t && typeof t.name === 'string' && t.name.trim())
        .slice(0, 12)
        .map((t) => ({
          name: String(t.name).trim().slice(0, 48),
          description: String(t.description || '').trim().slice(0, 240) || `调用插件 ${name} 工具`,
          endpoint: String(t.endpoint || '/tool').startsWith('/') ? String(t.endpoint || '/tool').slice(0, 120) : '/tool',
          parameters: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} },
          requiresApproval: Boolean(t.requiresApproval),
        }))
    : undefined;
  if (agentTools && agentTools.length > 0 && !capabilities.includes('agent-tools')) {
    capabilities.push('agent-tools');
  }

  const workRoot = join(dataDir, 'creator-staging', `${id}-${randomUUID()}`);
  const srcDir = join(workRoot, 'src');
  const pkgDir = join(workRoot, 'pkg');
  await mkdir(srcDir, { recursive: true });
  try {
    await writeFile(join(srcDir, 'index.html'), html, 'utf8');
    if (hasBackend && backendMeta) {
      await mkdir(join(srcDir, 'backend'), { recursive: true });
      await writeFile(join(srcDir, backendMeta.entry), backendCode, 'utf8');
    }
    await createPackageFromDir(srcDir, pkgDir, {
      id,
      name,
      description: description || `在 Creator Mode 中创建的${surface === 'widget' ? '悬浮小组件' : '工作台插件'}。`,
      version,
      kind: 'module',
      entry: 'index.html',
      capabilities,
      permissions,
      ui: {
        title: name,
        entry: 'index.html',
        surface,
        icon,
        accent,
        category,
      },
      ...(backendMeta ? { backend: backendMeta } : {}),
      ...(agentTools && agentTools.length > 0 ? { agentTools } : {}),
      minDesktopVersion: desktopVersion || DESKTOP_CORE_VERSION,
    });
    const installed = await installPackage(store, pkgDir, {
      desktopVersion: desktopVersion || DESKTOP_CORE_VERSION,
      trustedPublicKeys: security?.trustedPublicKeys || {},
      requireSignature: false,
    });
    return installed;
  } finally {
    await rm(workRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function syncBundledPlugins(store, options = {}) {
  const catalog = await discoverCatalog(store);
  const installedList = await listPackages(store);
  const installedMap = new Map(installedList.map((p) => [p.id, p]));
  const updated = [];

  for (const item of catalog) {
    if (!item.sourcePath) continue;
    const active = installedMap.get(item.id);
    if (!active) {
      if (['jackyun-scanner', 'local-llm-studio', 'deep-calmness', 'pomodoro-focus', 'keep-awake'].includes(item.id)) {
        try {
          await installPackage(store, item.sourcePath, {
            desktopVersion: options.desktopVersion || DESKTOP_CORE_VERSION,
            requireSignature: false,
            allowOverwriteSameVersion: true,
          });
          updated.push({ id: item.id, action: 'installed', version: item.version });
        } catch {
          // Ignore single plugin install error
        }
      }
      continue;
    }

    let needsUpdate = false;
    try {
      const bundledManifest = JSON.parse(await readFile(join(item.sourcePath, 'manifest.json'), 'utf8'));
      const installedManifest = JSON.parse(
        await readFile(join(store, item.id, 'versions', active.active, 'manifest.json'), 'utf8'),
      );
      if (bundledManifest.version !== active.active) {
        const pa = String(bundledManifest.version).split('.').map(Number);
        const pb = String(active.active).split('.').map(Number);
        for (let i = 0; i < 3; i += 1) {
          if (pa[i] !== pb[i]) {
            needsUpdate = pa[i] > pb[i];
            break;
          }
        }
      } else if (JSON.stringify(bundledManifest.files || {}) !== JSON.stringify(installedManifest.files || {})) {
        needsUpdate = true;
      }
    } catch {
      needsUpdate = true;
    }

    if (needsUpdate) {
      try {
        await installPackage(store, item.sourcePath, {
          desktopVersion: options.desktopVersion || DESKTOP_CORE_VERSION,
          requireSignature: false,
          allowOverwriteSameVersion: true,
        });
        updated.push({ id: item.id, action: 'updated', from: active.active, version: item.version });
      } catch {
        // Ignore single plugin update error
      }
    }
  }
  return updated;
}

module.exports = {
  discoverCatalog,
  createAndInstallPlugin,
  registerNativeSoftwarePlugin,
  syncBundledPlugins,
};
