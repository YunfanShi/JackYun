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

const VALID_ID = /^[a-z][a-z0-9-]{1,48}$/;
const VALID_PERMISSIONS = new Set([
  'module-storage',
  'read-cues',
  'lan-sync',
  'power-control',
  'local-llm',
  'native-backend',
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
          agentTools: manifest.agentTools || [],
          sourcePath: pkgDir,
          installed: Boolean(activePkg),
          installedVersion: activePkg?.version || null,
          enabled: activePkg?.enabled ?? false,
        });
      } catch {
        // Ignore non-package directories
      }
    }
  }

  return [...bestById.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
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
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(input?.accent || '')) ? input.accent : '#4285F4';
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
      if (['local-llm-studio', 'deep-calmness', 'pomodoro-focus', 'keep-awake'].includes(item.id)) {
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

module.exports = { discoverCatalog, createAndInstallPlugin, syncBundledPlugins };
