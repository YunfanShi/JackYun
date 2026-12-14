import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageFromDir, DESKTOP_CORE_VERSION } from '../src/package-store.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(process.env.JACKYUN_PORTAL_DIR || join(desktop, 'website', 'jackyun-portal'));
const standalone = join(portal, '.next', 'standalone');
const pinned = JSON.parse(await readFile(join(desktop, 'website-version.json'), 'utf8'));
const version = process.env.JACKYUN_PACKAGE_VERSION || `${pinned.version}-desktop.${DESKTOP_CORE_VERSION}`;
const outRoot = resolve(process.env.JACKYUN_PACKAGE_OUT || join(desktop, 'dist-packages'));
const staging = join(outRoot, `.staging-${Date.now()}`);
const outDir = join(outRoot, `jackyun-portal-${version}`);

for (const required of [join(standalone, 'server.js'), join(portal, '.next', 'static'), join(portal, 'public')]) {
  await stat(required).catch(() => {
    throw new Error(`Missing ${required}. Run npm run build:portal first.`);
  });
}

try {
  await mkdir(join(staging, '.next'), { recursive: true });
  await cp(standalone, staging, {
    recursive: true,
    filter: (path) => !/^\.env(?:\.|$)/.test(basename(path)),
  });
  await cp(join(portal, '.next', 'static'), join(staging, '.next', 'static'), { recursive: true });
  await cp(join(portal, 'public'), join(staging, 'public'), { recursive: true });
  const packed = await createPackageFromDir(staging, outDir, {
    id: 'jackyun-portal',
    name: 'JackYun Portal',
    version,
    kind: 'portal',
    entry: 'server.js',
    minDesktopVersion: DESKTOP_CORE_VERSION,
  });
  console.log(`Packed jackyun-portal v${version} (${packed.fileCount} files) at ${packed.outDir}`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
