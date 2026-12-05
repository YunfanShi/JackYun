import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(process.env.JACKYUN_PORTAL_DIR || join(desktop, 'website', 'jackyun-portal'));
const resources = join(desktop, 'src-tauri', 'resources');
const standalone = join(portal, '.next', 'standalone');
const nodeBinary = process.env.JACKYUN_NODE_BINARY || process.execPath;
if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('The prototype currently requires macOS on Apple silicon.');
const libraries = spawnSync('otool', ['-L', nodeBinary], { encoding: 'utf8' });
if (libraries.status !== 0) throw new Error('Could not inspect the selected Node binary.');
if (libraries.stdout.split('\n').slice(1).some((line) => /^\s*(?!\/usr\/lib\/|\/System\/Library\/)(?:\/|@)/.test(line))) {
  throw new Error('Node depends on non-system dynamic libraries. Set JACKYUN_NODE_BINARY to a self-contained macOS arm64 Node binary; Homebrew Node is not portable.');
}
for (const path of [join(standalone, 'server.js'), join(portal, '.next', 'static'), join(portal, 'public')]) {
  await stat(path).catch(() => { throw new Error(`Missing ${path}. Run npm run build in jackyun-portal first.`); });
}
await rm(join(resources, 'portal'), { recursive: true, force: true });
await rm(join(resources, 'runtime'), { recursive: true, force: true });
await mkdir(join(resources, 'portal', '.next'), { recursive: true });
await mkdir(join(resources, 'runtime'), { recursive: true });
await cp(standalone, join(resources, 'portal'), { recursive: true, filter: (path) => !/^\.env(?:\.|$)/.test(basename(path)) });
await cp(join(portal, '.next', 'static'), join(resources, 'portal', '.next', 'static'), { recursive: true });
await cp(join(portal, 'public'), join(resources, 'portal', 'public'), { recursive: true });
for (const file of [
  'desktop-guard.cjs',
  'cue-image-api.cjs',
  'cue-image-store.cjs',
  'workspace-store.cjs',
  'learning-db.cjs',
  'sql-api.cjs',
  'lan-sync.cjs',
  'package-signing.cjs',
  'package-store.cjs',
  'package-api.cjs',
  'plugin-platform.cjs',
  'power-api.cjs',
  'sidecar-runtime.cjs',
  'local-ai-bridge.cjs',
  'remote-updater.cjs',
  'portal-control.cjs',
  'module-runtime.cjs',
  'module-sdk.js',
  'system-api.cjs',
  'unified-backup.cjs',
]) {
  await cp(join(desktop, 'src', file), join(resources, 'portal', file));
}
await rm(join(resources, 'plugins'), { recursive: true, force: true });
await mkdir(join(resources, 'plugins'), { recursive: true });
const distPackagesDir = join(desktop, 'dist-packages');
const { readdir } = await import('node:fs/promises');
const distEntries = await readdir(distPackagesDir, { withFileTypes: true }).catch(() => []);
for (const entry of distEntries) {
  if (!entry.isDirectory() || entry.name.startsWith('jackyun-portal-')) continue;
  await cp(join(distPackagesDir, entry.name), join(resources, 'plugins', entry.name), { recursive: true });
}
await cp(nodeBinary, join(resources, 'runtime', 'node'));
console.log('Prepared standalone portal, bundled plugins, and Node runtime. Environment files were not copied.');
