import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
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
const SKIP_NM_DIRS = new Set(['__tests__', 'test', 'tests', 'docs', 'doc', 'example', 'examples', '.github', 'benchmark', 'benchmarks']);
const SKIP_NM_FILE_RE = /\.(?:d\.ts|d\.mts|d\.cts|map|tsbuildinfo|md|markdown)$/i;

function shouldCopyPortalEntry(src) {
  const name = basename(src);
  if (/^\.env(?:\.|$)/.test(name)) return false;
  if (src.includes('/node_modules/')) {
    if (SKIP_NM_DIRS.has(name)) return false;
    if (SKIP_NM_FILE_RE.test(name)) return false;
  }
  return true;
}

await cp(standalone, join(resources, 'portal'), { recursive: true, filter: shouldCopyPortalEntry });
await cp(join(portal, '.next', 'static'), join(resources, 'portal', '.next', 'static'), { recursive: true });
const downloadsDir = join(portal, 'public', 'downloads');
const keptDownloads = new Set(['companion-release.json', 'companion-install.md']);
try {
  const rel = JSON.parse(await readFile(join(downloadsDir, 'companion-release.json'), 'utf8'));
  for (const field of ['latestZip', 'previewZip']) {
    if (typeof rel[field] === 'string' && rel[field].trim()) {
      keptDownloads.add(basename(rel[field].trim()));
    }
  }
} catch {}
await cp(join(portal, 'public'), join(resources, 'portal', 'public'), {
  recursive: true,
  filter: (src) => {
    if (src === downloadsDir) return true;
    if (src.startsWith(downloadsDir + '/')) {
      return keptDownloads.has(basename(src));
    }
    return true;
  },
});
const { readdir } = await import('node:fs/promises');
const srcEntries = await readdir(join(desktop, 'src'), { withFileTypes: true });
for (const entry of srcEntries) {
  if (!entry.isFile()) continue;
  if (!entry.name.endsWith('.cjs') && !entry.name.endsWith('.js')) continue;
  await cp(join(desktop, 'src', entry.name), join(resources, 'portal', entry.name));
}
await cp(join(desktop, 'releases.json'), join(resources, 'portal', 'releases.json')).catch(() => {});
await cp(join(desktop, 'TERMS_OF_POLICY.txt'), join(resources, 'portal', 'TERMS_OF_POLICY.txt')).catch(() => {});
await cp(join(desktop, 'TERMS_OF_POLICY.en.txt'), join(resources, 'portal', 'TERMS_OF_POLICY.en.txt')).catch(() => {});
// Copy desktop runtime open-source node_modules (pdf-parse, mammoth, xlsx, openai, etc.)
const desktopNm = join(desktop, 'node_modules');
const portalNm = join(resources, 'portal', 'node_modules');
await mkdir(portalNm, { recursive: true });
const nmEntries = await readdir(desktopNm, { withFileTypes: true }).catch(() => []);
for (const entry of nmEntries) {
  if (!entry.isDirectory() || entry.name === '.bin' || entry.name === '@tauri-apps') continue;
  if (entry.name.startsWith('@')) {
    const scopeDir = join(desktopNm, entry.name);
    const targetScope = join(portalNm, entry.name);
    await mkdir(targetScope, { recursive: true });
    const scoped = await readdir(scopeDir, { withFileTypes: true }).catch(() => []);
    for (const sub of scoped) {
      if (!sub.isDirectory()) continue;
      const dest = join(targetScope, sub.name);
      const exists = await stat(dest).then(() => true).catch(() => false);
      if (!exists) await cp(join(scopeDir, sub.name), dest, { recursive: true, filter: shouldCopyPortalEntry });
    }
    continue;
  }
  const dest = join(portalNm, entry.name);
  const exists = await stat(dest).then(() => true).catch(() => false);
  if (!exists) await cp(join(desktopNm, entry.name), dest, { recursive: true, filter: shouldCopyPortalEntry });
}
await rm(join(resources, 'plugins'), { recursive: true, force: true });
await mkdir(join(resources, 'plugins'), { recursive: true });
const canonicalPluginsDir = join(desktop, 'plugins');
const canonicalEntries = await readdir(canonicalPluginsDir, { withFileTypes: true }).catch(() => []);
let copiedCanonical = 0;
for (const entry of canonicalEntries) {
  if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
  const manifestExists = await stat(join(canonicalPluginsDir, entry.name, 'manifest.json')).then(() => true).catch(() => false);
  if (!manifestExists) continue;
  await cp(join(canonicalPluginsDir, entry.name), join(resources, 'plugins', entry.name), { recursive: true });
  copiedCanonical += 1;
}
if (copiedCanonical === 0) {
  const distPackagesDir = join(desktop, 'dist-packages');
  const distEntries = await readdir(distPackagesDir, { withFileTypes: true }).catch(() => []);
  for (const entry of distEntries) {
    if (!entry.isDirectory() || entry.name.startsWith('jackyun-portal-') || entry.name === 'plugins-release') continue;
    await cp(join(distPackagesDir, entry.name), join(resources, 'plugins', entry.name), { recursive: true });
  }
}
await cp(nodeBinary, join(resources, 'runtime', 'node'));
console.log('Prepared standalone portal, bundled plugins, and Node runtime. Environment files were not copied.');
