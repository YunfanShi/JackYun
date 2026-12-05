'use strict';

const { randomUUID } = require('node:crypto');
const { mkdir, readdir, readFile, rm, stat, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const {
  createPackageFromDir,
  installPackage,
  listPackages,
  DESKTOP_CORE_VERSION,
} = require('./package-store.cjs');

const VALID_ID = /^[a-z][a-z0-9-]{1,48}$/;
const VALID_PERMISSIONS = new Set(['module-storage', 'read-cues', 'lan-sync']);

function candidateCatalogDirs() {
  const dirs = [];
  if (process.env.JACKYUN_PLUGIN_CATALOG_DIR) {
    dirs.push(resolve(process.env.JACKYUN_PLUGIN_CATALOG_DIR));
  }
  // When running inside bundled JackYun Desktop.app:
  // __dirname is .../Contents/Resources/resources/portal
  // bundled plugins live at .../Contents/Resources/resources/plugins
  dirs.push(resolve(__dirname, '..', 'plugins'));
  // When running in dev/repo layout:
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
        // Prefer highest version if multiple versions exist in catalog (e.g. sample-notes 1.0.0 & 1.1.0)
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
  const icon = String(input?.icon || (surface === 'widget' ? '🧩' : '🛠️')).trim().slice(0, 8);
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(input?.accent || '')) ? input.accent : '#4285F4';
  const category = String(input?.category || 'custom').trim().slice(0, 24);
  const permissions = Array.isArray(input?.permissions)
    ? input.permissions.filter((p) => VALID_PERMISSIONS.has(p))
    : ['module-storage'];
  const html = String(input?.html || '').trim();
  if (!html || html.length > 350_000) {
    throw new Error('插件代码不能为空且不能超过 350KB');
  }

  const capabilities = surface === 'widget' ? ['ui', 'storage', 'widget'] : ['ui', 'storage'];
  const workRoot = join(dataDir, 'creator-staging', `${id}-${randomUUID()}`);
  const srcDir = join(workRoot, 'src');
  const pkgDir = join(workRoot, 'pkg');
  await mkdir(srcDir, { recursive: true });
  try {
    await writeFile(join(srcDir, 'index.html'), html, 'utf8');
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
      minDesktopVersion: desktopVersion || DESKTOP_CORE_VERSION,
    });
    // Creator Mode plugins are explicitly authored by the local user on this machine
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

module.exports = { discoverCatalog, createAndInstallPlugin };
