'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { cp, lstat, mkdir, readdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { dirname, isAbsolute, join, normalize, relative, resolve, sep } = require('node:path');

const { readFileSync } = require('node:fs');
const { verifyManifestSignature } = require('./package-signing.cjs');

function loadDesktopCoreVersion() {
  for (const candidate of [join(__dirname, 'releases.json'), join(__dirname, '..', 'releases.json')]) {
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8'));
      if (parsed && typeof parsed.currentVersion === 'string' && /^\d+\.\d+\.\d+$/.test(parsed.currentVersion)) {
        return parsed.currentVersion;
      }
    } catch {}
  }
  return process.env.JACKYUN_DESKTOP_VERSION || '0.4.0';
}

const DESKTOP_CORE_VERSION = loadDesktopCoreVersion();
const validId = /^[a-z][a-z0-9-]{0,63}$/;
const validVersion = /^\d+\.\d+\.\d+(?:-desktop\.\d+\.\d+\.\d+)?$/;
const validHash = /^[a-f0-9]{64}$/;
const validKinds = new Set(['portal', 'module']);
const validCapabilities = new Set(['portal', 'ui', 'storage', 'widget', 'command', 'backend', 'native-app', 'cli-tool', 'cloud-sync', 'agent-tools']);
const validPermissions = new Set(['module-storage', 'read-cues', 'read-diagnostics', 'lan-sync', 'power-control', 'local-llm', 'native-backend', 'native-app-launch', 'google-drive', 'filesystem-export', 'camera-device', 'island-live', 'notes-vault', 'notifications']);
const validBackendRuntimes = new Set(['node', 'python3', 'binary', 'java', 'dotnet']);
const validNativeKinds = new Set(['macos-app', 'binary', 'cli', 'script', 'url-scheme']);

function parseSemverParts(v) {
  const [base, suffix] = String(v || '').split('-desktop.');
  const b = base.split('.').map(Number);
  const s = suffix ? suffix.split('.').map(Number) : null;
  return { b, s };
}

function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa.b[i] !== pb.b[i]) return pa.b[i] > pb.b[i] ? 1 : -1;
  }
  if (!pa.s && !pb.s) return 0;
  if (pa.s && !pb.s) return 1;
  if (!pa.s && pb.s) return -1;
  for (let i = 0; i < 3; i += 1) {
    if (pa.s[i] !== pb.s[i]) return pa.s[i] > pb.s[i] ? 1 : -1;
  }
  return 0;
}

function isSafeRelativePath(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  if (isAbsolute(filePath) || filePath.includes('\\') || filePath === 'manifest.json') return false;
  if (normalize(filePath) !== filePath) return false;
  return !filePath.split('/').some((part) => !part || part === '.' || part === '..');
}

function validateManifest(manifest, options = {}) {
  const desktopVersion = options.desktopVersion || DESKTOP_CORE_VERSION;
  if (
    !manifest ||
    manifest.format !== 1 ||
    !validId.test(manifest.id) ||
    !validVersion.test(manifest.version) ||
    !manifest.files ||
    Array.isArray(manifest.files) ||
    typeof manifest.files !== 'object' ||
    !Object.keys(manifest.files).length
  ) {
    throw new Error('Invalid package manifest');
  }
  if (manifest.name !== undefined && (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 100)) {
    throw new Error('Invalid package name');
  }
  if (manifest.description !== undefined && (typeof manifest.description !== 'string' || manifest.description.length > 300)) {
    throw new Error('Invalid package description');
  }
  const kind = manifest.kind === undefined ? 'module' : manifest.kind;
  if (!validKinds.has(kind)) throw new Error('Invalid package kind');
  if (manifest.minDesktopVersion !== undefined) {
    if (!validVersion.test(manifest.minDesktopVersion)) throw new Error('Invalid minDesktopVersion');
    if (compareSemver(desktopVersion, manifest.minDesktopVersion) < 0) {
      throw new Error(`Incompatible package: requires desktop >= ${manifest.minDesktopVersion}, current is ${desktopVersion}`);
    }
  }
  if (manifest.maxDesktopVersion !== undefined) {
    if (!validVersion.test(manifest.maxDesktopVersion)) throw new Error('Invalid maxDesktopVersion');
    if (compareSemver(desktopVersion, manifest.maxDesktopVersion) > 0) {
      throw new Error(`Incompatible package: requires desktop <= ${manifest.maxDesktopVersion}, current is ${desktopVersion}`);
    }
  }
  if (manifest.capabilities !== undefined) {
    if (!Array.isArray(manifest.capabilities) || manifest.capabilities.some((cap) => !validCapabilities.has(cap))) {
      throw new Error('Invalid package capabilities');
    }
  }
  if (manifest.permissions !== undefined) {
    if (!Array.isArray(manifest.permissions) || manifest.permissions.some((perm) => !validPermissions.has(perm))) {
      throw new Error('Invalid package permissions');
    }
  }
  for (const [filePath, hash] of Object.entries(manifest.files)) {
    if (!isSafeRelativePath(filePath) || !validHash.test(hash)) {
      throw new Error('Invalid package file');
    }
  }
  if (manifest.entry !== undefined) {
    if (!isSafeRelativePath(manifest.entry) || !Object.prototype.hasOwnProperty.call(manifest.files, manifest.entry)) {
      throw new Error('Invalid package entry');
    }
  } else if (kind === 'portal') {
    throw new Error('Portal package requires an entry file');
  }
  if (manifest.ui !== undefined) {
    if (
      !manifest.ui ||
      typeof manifest.ui !== 'object' ||
      typeof manifest.ui.title !== 'string' ||
      !manifest.ui.title.trim() ||
      manifest.ui.title.length > 80 ||
      !isSafeRelativePath(manifest.ui.entry) ||
      !Object.prototype.hasOwnProperty.call(manifest.files, manifest.ui.entry)
    ) {
      throw new Error('Invalid package ui configuration');
    }
  }
  if (manifest.backend !== undefined) {
    const b = manifest.backend;
    if (
      !b ||
      typeof b !== 'object' ||
      !validBackendRuntimes.has(b.runtime) ||
      !isSafeRelativePath(b.entry) ||
      !Object.prototype.hasOwnProperty.call(manifest.files, b.entry)
    ) {
      throw new Error('Invalid package backend configuration');
    }
    if (b.args !== undefined && (!Array.isArray(b.args) || b.args.length > 16 || b.args.some((a) => typeof a !== 'string' || a.length > 200))) {
      throw new Error('Invalid package backend args');
    }
    if (b.healthPath !== undefined && (typeof b.healthPath !== 'string' || !b.healthPath.startsWith('/') || b.healthPath.length > 120)) {
      throw new Error('Invalid package backend healthPath');
    }
  }
  if (manifest.nativeApp !== undefined) {
    const n = manifest.nativeApp;
    if (!n || typeof n !== 'object' || !validNativeKinds.has(n.kind)) {
      throw new Error('Invalid package nativeApp configuration');
    }
    const hasTarget = Boolean(
      (typeof n.appPath === 'string' && n.appPath.trim()) ||
      (typeof n.executable === 'string' && n.executable.trim()) ||
      (typeof n.scriptPath === 'string' && n.scriptPath.trim()) ||
      (typeof n.urlScheme === 'string' && n.urlScheme.trim()),
    );
    if (!hasTarget) {
      throw new Error('Invalid package nativeApp target');
    }
    if (n.args !== undefined && (!Array.isArray(n.args) || n.args.length > 24 || n.args.some((a) => typeof a !== 'string' || a.length > 260))) {
      throw new Error('Invalid package nativeApp args');
    }
  }
  if (manifest.contributes !== undefined) {
    const c = manifest.contributes;
    if (!c || typeof c !== 'object') throw new Error('Invalid package contributes configuration');
    if (c.commands !== undefined) {
      if (!Array.isArray(c.commands) || c.commands.length > 24) throw new Error('Invalid package contributes.commands');
      for (const cmd of c.commands) {
        if (!cmd || typeof cmd !== 'object' || typeof cmd.id !== 'string' || !cmd.id.trim() || typeof cmd.title !== 'string' || !cmd.title.trim()) {
          throw new Error('Invalid command entry in contributes.commands');
        }
      }
    }
  }
}

async function verifyFile(root, filePath, expected) {
  const parts = filePath.split('/');
  let current = root;
  for (let i = 0; i < parts.length; i += 1) {
    current = join(current, parts[i]);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (i < parts.length - 1 ? !info.isDirectory() : !info.isFile())) {
      throw new Error('Package contains an invalid file');
    }
  }
  const digest = createHash('sha256').update(await readFile(current)).digest('hex');
  if (digest !== expected) throw new Error(`Package checksum mismatch: ${filePath}`);
  return current;
}

async function writeState(root, id, state) {
  const dir = join(root, id);
  const temp = join(dir, `.state-${randomUUID()}`);
  try {
    await writeFile(temp, JSON.stringify(state, null, 2), { flag: 'wx' });
    await rename(temp, join(dir, 'state.json'));
  } finally {
    await rm(temp, { force: true });
  }
}

async function readState(root, id) {
  return JSON.parse(await readFile(join(root, id, 'state.json'), 'utf8'));
}

async function previewPackage(store, source, options = {}) {
  const root = resolve(store);
  const packageRoot = resolve(source);
  if (root === packageRoot || packageRoot.startsWith(root + sep) || root.startsWith(packageRoot + sep)) {
    throw new Error('Package and store must be separate');
  }
  const manifestPath = join(packageRoot, 'manifest.json');
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) throw new Error('Invalid manifest file');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));

  let compatible = true;
  let compatibilityError = null;
  try {
    validateManifest(manifest, options);
  } catch (err) {
    compatible = false;
    compatibilityError = err instanceof Error ? err.message : String(err);
  }

  let filesValid = compatible;
  let fileError = null;
  if (compatible) {
    try {
      for (const [filePath, hash] of Object.entries(manifest.files)) {
        await verifyFile(packageRoot, filePath, hash);
      }
    } catch (err) {
      filesValid = false;
      fileError = err instanceof Error ? err.message : String(err);
    }
  }

  const sigCheck = verifyManifestSignature(manifest, options.trustedPublicKeys || {});
  const signatureAllowed = options.requireSignature
    ? sigCheck.verified
    : !sigCheck.present || !options.trustedPublicKeys || Object.keys(options.trustedPublicKeys).length === 0 || sigCheck.verified;

  let installedVersion = null;
  if (manifest && validId.test(manifest.id || '')) {
    try {
      const oldState = await readState(root, manifest.id);
      installedVersion = oldState.active || null;
    } catch {
      // Not installed yet
    }
  }

  return {
    id: manifest.id || '',
    name: manifest.name || manifest.id || '',
    description: manifest.description || '',
    kind: manifest.kind || 'module',
    version: manifest.version || '',
    installedVersion,
    isUpdate: Boolean(installedVersion),
    fileCount: manifest.files && typeof manifest.files === 'object' ? Object.keys(manifest.files).length : 0,
    capabilities: Array.isArray(manifest.capabilities) ? manifest.capabilities : [],
    permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
    nativeApp: manifest.nativeApp && typeof manifest.nativeApp === 'object' ? manifest.nativeApp : null,
    contributes: manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes : null,
    minDesktopVersion: manifest.minDesktopVersion || null,
    maxDesktopVersion: manifest.maxDesktopVersion || null,
    compatible,
    compatibilityError,
    filesValid,
    fileError,
    signature: sigCheck,
    signatureAllowed,
    canInstall: compatible && filesValid && signatureAllowed,
  };
}

async function installPackage(store, source, options = {}) {
  const root = resolve(store);
  const packageRoot = resolve(source);
  if (root === packageRoot || packageRoot.startsWith(root + sep) || root.startsWith(packageRoot + sep)) {
    throw new Error('Package and store must be separate');
  }
  const manifestPath = join(packageRoot, 'manifest.json');
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) throw new Error('Invalid manifest file');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  validateManifest(manifest, options);
  const sigCheck = verifyManifestSignature(manifest, options.trustedPublicKeys || {});
  if (options.requireSignature && !sigCheck.verified) {
    throw new Error(`Package signature verification failed: ${sigCheck.reason}`);
  }
  if (sigCheck.present && options.trustedPublicKeys && Object.keys(options.trustedPublicKeys).length > 0 && !sigCheck.verified) {
    throw new Error(`Package signature is invalid or untrusted: ${sigCheck.reason}`);
  }
  const trust = sigCheck.verified ? 'verified' : 'unsigned-dev';
  const signerKeyId = sigCheck.verified ? sigCheck.keyId : null;
  const dir = join(root, manifest.id);
  const versions = join(dir, 'versions');
  await mkdir(versions, { recursive: true });
  const lock = join(dir, '.install-lock');
  await mkdir(lock);
  const stage = join(versions, `.stage-${randomUUID()}`);
  const target = join(versions, manifest.version);
  const displaced = join(versions, `.displaced-${randomUUID()}`);
  let displacedExisting = false;
  let promotedStage = false;
  try {
    await mkdir(stage);
    for (const [filePath, hash] of Object.entries(manifest.files)) {
      const input = await verifyFile(packageRoot, filePath, hash);
      const output = join(stage, filePath);
      await mkdir(dirname(output), { recursive: true });
      await cp(input, output, { errorOnExist: true, force: false });
      await verifyFile(stage, filePath, hash);
    }
    await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
    let previous = null;
    let enabled = true;
    try {
      const oldState = await readState(root, manifest.id);
      previous = oldState.active === manifest.version ? oldState.previous ?? null : oldState.active || null;
      if (typeof oldState.enabled === 'boolean') enabled = oldState.enabled;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (options.allowOverwriteSameVersion) {
      try {
        await rename(target, displaced);
        displacedExisting = true;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    } else {
      // A version is immutable unless explicitly overwritten during bundled auto-update.
      await mkdir(target);
      await rm(target, { recursive: true });
    }
    await rename(stage, target);
    promotedStage = true;
    const nextState = {
      active: manifest.version,
      previous,
      enabled,
      trust,
      signerKeyId,
      updatedAt: new Date().toISOString(),
    };
    await writeState(root, manifest.id, nextState);
    if (displacedExisting) await rm(displaced, { recursive: true, force: true }).catch(() => {});
    return {
      id: manifest.id,
      name: manifest.name || manifest.id,
      description: manifest.description || '',
      kind: manifest.kind || 'module',
      version: manifest.version,
      previous,
      enabled,
      trust,
      signerKeyId,
      entry: manifest.entry || null,
      capabilities: manifest.capabilities || [],
      permissions: manifest.permissions || [],
      ui: manifest.ui || null,
      backend: manifest.backend || null,
      nativeApp: manifest.nativeApp || null,
      contributes: manifest.contributes || null,
      agentTools: Array.isArray(manifest.agentTools) ? manifest.agentTools : [],
    };
  } catch (error) {
    if (promotedStage) await rm(target, { recursive: true, force: true });
    if (displacedExisting) await rename(displaced, target);
    throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
    await rm(lock, { recursive: true, force: true });
  }
}

async function rollbackPackage(store, id, options = {}) {
  if (!validId.test(id)) throw new Error('Invalid package id');
  const root = resolve(store);
  const dir = join(root, id);
  const lock = join(dir, '.install-lock');
  await mkdir(lock);
  try {
    const state = await readState(root, id);
    if (!validVersion.test(state.active) || !validVersion.test(state.previous || '')) {
      throw new Error('No previous version available');
    }
    const previousDir = join(dir, 'versions', state.previous);
    const manifest = JSON.parse(await readFile(join(previousDir, 'manifest.json'), 'utf8'));
    validateManifest(manifest, options);
    if (manifest.id !== id || manifest.version !== state.previous) {
      throw new Error('Previous package is invalid');
    }
    for (const [filePath, hash] of Object.entries(manifest.files)) {
      await verifyFile(previousDir, filePath, hash);
    }
    const next = {
      active: state.previous,
      previous: state.active,
      enabled: typeof state.enabled === 'boolean' ? state.enabled : true,
      updatedAt: new Date().toISOString(),
    };
    await writeState(root, id, next);
    return { active: next.active, previous: next.previous };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

async function setPackageEnabled(store, id, enabled) {
  if (!validId.test(id)) throw new Error('Invalid package id');
  if (typeof enabled !== 'boolean') throw new Error('Invalid enabled flag');
  if (id === 'jackyun-portal' && !enabled) {
    throw new Error('Cannot disable active portal package; use reset to bundled instead');
  }
  const root = resolve(store);
  const dir = join(root, id);
  const lock = join(dir, '.install-lock');
  await mkdir(lock);
  try {
    const state = await readState(root, id);
    const next = { ...state, enabled, updatedAt: new Date().toISOString() };
    await writeState(root, id, next);
    return { id, active: next.active, previous: next.previous || null, enabled: next.enabled };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

async function uninstallPackage(store, id, options = {}) {
  if (!validId.test(id)) throw new Error('Invalid package id');
  if (id === 'jackyun-portal' && !options.allowPortalReset) {
    throw new Error('Cannot uninstall portal directly; use reset-portal to return to bundled version');
  }
  const root = resolve(store);
  const dir = join(root, id);
  const info = await lstat(dir).catch(() => null);
  if (!info || !info.isDirectory()) throw new Error('Package is not installed');
  const lock = join(dir, '.install-lock');
  await mkdir(lock);
  try {
    await rm(dir, { recursive: true, force: true });
    return { id, uninstalled: true };
  } finally {
    await rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}

async function listPackages(store) {
  const root = resolve(store);
  const entries = await readdir(root, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const items = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !validId.test(entry.name)) continue;
    const id = entry.name;
    let state;
    try {
      state = await readState(root, id);
    } catch {
      continue;
    }
    if (!state || !validVersion.test(state.active || '')) continue;
    let manifest = {};
    try {
      manifest = JSON.parse(await readFile(join(root, id, 'versions', state.active, 'manifest.json'), 'utf8'));
    } catch {
      // Keep minimal info if manifest unreadable
    }
    const versionEntries = await readdir(join(root, id, 'versions'), { withFileTypes: true }).catch(() => []);
    const versions = versionEntries
      .filter((v) => v.isDirectory() && validVersion.test(v.name))
      .map((v) => v.name)
      .sort(compareSemver)
      .reverse();
    const enabled = typeof state.enabled === 'boolean' ? state.enabled : true;
    const capabilities = Array.isArray(manifest.capabilities) ? manifest.capabilities : [];
    const ui = manifest.ui && typeof manifest.ui === 'object' ? manifest.ui : null;
    const mountUrl =
      (manifest.kind || 'module') === 'module' && enabled && ui && capabilities.includes('ui')
        ? `/__desktop/v1/modules/${id}/${ui.entry}`
        : null;
    items.push({
      id,
      name: manifest.name || id,
      description: manifest.description || '',
      kind: manifest.kind || 'module',
      version: state.active,
      active: state.active,
      previous: validVersion.test(state.previous || '') ? state.previous : null,
      enabled,
      trust: state.trust || (manifest.signature ? 'signed' : 'unsigned-dev'),
      signerKeyId: state.signerKeyId || (manifest.signature && manifest.signature.keyId) || null,
      entry: manifest.entry || null,
      capabilities,
      permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
      ui,
      backend: manifest.backend && typeof manifest.backend === 'object' ? manifest.backend : null,
      nativeApp: manifest.nativeApp && typeof manifest.nativeApp === 'object' ? manifest.nativeApp : null,
      contributes: manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes : null,
      agentTools: Array.isArray(manifest.agentTools) ? manifest.agentTools : [],
      mountUrl,
      minDesktopVersion: manifest.minDesktopVersion || null,
      maxDesktopVersion: manifest.maxDesktopVersion || null,
      versions,
      updatedAt: state.updatedAt || null,
    });
  }
  items.sort((a, b) => (a.id === 'jackyun-portal' ? -1 : b.id === 'jackyun-portal' ? 1 : a.id.localeCompare(b.id)));
  return items;
}

async function resolveActiveModule(store, id, options = {}) {
  if (!validId.test(id)) return null;
  const root = resolve(store);
  let state;
  try {
    state = await readState(root, id);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!state || !validVersion.test(state.active || '')) return null;
  const enabled = typeof state.enabled === 'boolean' ? state.enabled : true;
  if (!enabled) return null;
  const dir = join(root, id, 'versions', state.active);
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  validateManifest(manifest, options);
  if (manifest.id !== id || manifest.version !== state.active) return null;
  return {
    id,
    version: state.active,
    dir,
    manifest,
  };
}

async function resolveActivePortal(store, options = {}) {
  const root = resolve(store);
  let state;
  try {
    state = await readState(root, 'jackyun-portal');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!state || !validVersion.test(state.active || '')) return null;
  const dir = join(root, 'jackyun-portal', 'versions', state.active);
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  validateManifest(manifest, options);
  if (manifest.id !== 'jackyun-portal' || manifest.version !== state.active || manifest.kind !== 'portal') {
    throw new Error('Active portal package metadata is invalid');
  }
  const entry = manifest.entry || 'server.js';
  const entryPath = join(dir, entry);
  const entryInfo = await lstat(entryPath);
  if (!entryInfo.isFile() || entryInfo.isSymbolicLink()) {
    throw new Error('Active portal entry is missing');
  }
  return {
    version: state.active,
    previous: validVersion.test(state.previous || '') ? state.previous : null,
    dir,
    entry,
  };
}

async function walkFiles(baseDir, currentDir, list) {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || /^\.env(?:\.|$)/.test(entry.name) || entry.name === 'manifest.json') continue;
    const full = join(currentDir, entry.name);
    const info = await lstat(full);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      await walkFiles(baseDir, full, list);
    } else if (info.isFile()) {
      const rel = relative(baseDir, full).split(sep).join('/');
      list.push({ full, rel });
    }
  }
}

async function createPackageFromDir(sourceDir, outDir, meta) {
  const src = resolve(sourceDir);
  const dest = resolve(outDir);
  if (src === dest || dest.startsWith(src + sep) || src.startsWith(dest + sep)) {
    throw new Error('Source and output package directories must be separate');
  }
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  const filesList = [];
  await walkFiles(src, src, filesList);
  const files = {};
  for (const item of filesList) {
    const outPath = join(dest, item.rel);
    await mkdir(dirname(outPath), { recursive: true });
    await cp(item.full, outPath, { force: true });
    files[item.rel] = createHash('sha256').update(await readFile(outPath)).digest('hex');
  }
  const manifest = {
    format: 1,
    id: meta.id,
    name: meta.name || meta.id,
    ...(meta.description ? { description: meta.description } : {}),
    version: meta.version,
    kind: meta.kind || 'module',
    ...(meta.entry ? { entry: meta.entry } : {}),
    ...(meta.capabilities ? { capabilities: meta.capabilities } : {}),
    ...(meta.permissions ? { permissions: meta.permissions } : {}),
    ...(meta.ui ? { ui: meta.ui } : {}),
    ...(meta.backend ? { backend: meta.backend } : {}),
    ...(meta.nativeApp ? { nativeApp: meta.nativeApp } : {}),
    ...(meta.contributes ? { contributes: meta.contributes } : {}),
    ...(meta.agentTools ? { agentTools: meta.agentTools } : {}),
    ...(meta.minDesktopVersion ? { minDesktopVersion: meta.minDesktopVersion } : {}),
    ...(meta.maxDesktopVersion ? { maxDesktopVersion: meta.maxDesktopVersion } : {}),
    files,
  };
  validateManifest(manifest, { desktopVersion: meta.desktopVersion || DESKTOP_CORE_VERSION });
  await writeFile(join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { outDir: dest, manifest, fileCount: Object.keys(files).length };
}

module.exports = {
  DESKTOP_CORE_VERSION,
  compareSemver,
  validateManifest,
  previewPackage,
  installPackage,
  rollbackPackage,
  setPackageEnabled,
  uninstallPackage,
  listPackages,
  resolveActiveModule,
  resolveActivePortal,
  createPackageFromDir,
};
