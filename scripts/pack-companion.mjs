#!/usr/bin/env node
/**
 * Syncs overlays/companion-extension/ into website/jackyun-portal/companion-extension/,
 * zips it by manifest.json version into public/downloads/jackyun-companion-v<version>.zip,
 * computes its SHA-256, and updates public/downloads/companion-release.json.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(process.env.JACKYUN_PORTAL_DIR || join(root, 'website', 'jackyun-portal'));
const srcDir = join(root, 'overlays', 'companion-extension');
const dstDir = join(portal, 'companion-extension');
const downloadsDir = join(portal, 'public', 'downloads');
const releaseJsonPath = join(downloadsDir, 'companion-release.json');

if (!existsSync(join(srcDir, 'manifest.json'))) {
  console.error(`[pack:companion] Missing ${join(srcDir, 'manifest.json')}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(srcDir, 'manifest.json'), 'utf8'));
const version = String(manifest.version || '').trim();
if (!version) {
  console.error('[pack:companion] manifest.json has no version');
  process.exit(1);
}

// 1. Sync overlays/companion-extension -> website/jackyun-portal/companion-extension
mkdirSync(dstDir, { recursive: true });
rmSync(join(dstDir, '_metadata'), { recursive: true, force: true });
cpSync(srcDir, dstDir, {
  recursive: true,
  force: true,
  filter: (source) =>
    !source.endsWith('.DS_Store') &&
    !source.includes('__MACOSX') &&
    !source.includes('/_metadata') &&
    !source.includes('\\_metadata'),
});

// 2. Pack ZIP
mkdirSync(downloadsDir, { recursive: true });
const zipName = `jackyun-companion-v${version}.zip`;
const zipPath = join(downloadsDir, zipName);
rmSync(zipPath, { force: true });

const zipRes = spawnSync('zip', ['-qr', zipPath, '.', '-x', '*.DS_Store', '*__MACOSX*', '_metadata/*', '*/_metadata/*'], {
  cwd: dstDir,
  stdio: 'inherit',
});
if (zipRes.error) throw zipRes.error;
if (zipRes.status !== 0) {
  console.error(`[pack:companion] zip exited with status ${zipRes.status}`);
  process.exit(zipRes.status || 1);
}

// 3. Compute SHA-256
const zipBuf = readFileSync(zipPath);
const sha256 = createHash('sha256').update(zipBuf).digest('hex');

// 4. Update companion-release.json
const release = existsSync(releaseJsonPath)
  ? JSON.parse(readFileSync(releaseJsonPath, 'utf8'))
  : { product: 'JackYun Companion' };

const today = new Date().toISOString().slice(0, 10);
release.version = version;
release.status = 'published';
release.releaseZip = `/downloads/${zipName}`;
release.zipSha256 = sha256;
release.previewVersion = version;
release.previewZip = `/downloads/${zipName}`;
release.previewZipSha256 = sha256;
release.latestVersion = version;
release.latestZip = `/downloads/${zipName}`;
release.updatedAt = today;

writeFileSync(releaseJsonPath, JSON.stringify(release, null, 2) + '\n', 'utf8');

console.log(`[pack:companion] Packed ${zipName} (${(zipBuf.length / 1024).toFixed(1)} KB)`);
console.log(`[pack:companion] SHA-256: ${sha256}`);
console.log(`[pack:companion] Updated ${releaseJsonPath} -> v${version}`);
