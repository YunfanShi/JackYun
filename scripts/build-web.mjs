#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version || '0.4.5';

const outDir = path.join(root, 'web', 'dist');
const releaseDir = path.join(root, 'dist-packages');

function copyDirSync(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(s, d);
    } else if (entry.isSymbolicLink()) {
      const target = fs.readlinkSync(s);
      fs.symlinkSync(target, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function findPortalSource() {
  const candidates = [
    path.join(root, 'src-tauri', 'resources', 'portal'),
    path.join(root, 'website', 'jackyun-portal', '.next', 'standalone'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'server.js'))) return c;
  }
  return '';
}

const portalSrc = findPortalSource();
if (!portalSrc) {
  console.error('[build-web] 未找到已编译的 portal (server.js)。请先运行 `npm run prepare:portal`。');
  process.exit(1);
}

console.log(`[build-web] Building JackYun Web Edition v${version}...`);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// 1. Copy standalone Next.js portal
copyDirSync(portalSrc, path.join(outDir, 'portal'));

// 2. Copy runtime backend modules
copyDirSync(path.join(root, 'src'), path.join(outDir, 'runtime'));
fs.copyFileSync(path.join(root, 'releases.json'), path.join(outDir, 'runtime', 'releases.json'));
if (fs.existsSync(path.join(root, 'web', 'manifest.webmanifest'))) {
  fs.copyFileSync(path.join(root, 'web', 'manifest.webmanifest'), path.join(outDir, 'runtime', 'manifest.webmanifest'));
}

// 3. Copy dedicated plugins/ folder
if (fs.existsSync(path.join(root, 'plugins'))) {
  copyDirSync(path.join(root, 'plugins'), path.join(outDir, 'plugins'));
}

// 4. Write lightweight start.cjs entry inside web/dist
const startScript = `#!/usr/bin/env node
'use strict';
process.env.JACKYUN_WEB_PORTAL_DIR = require('node:path').join(__dirname, 'portal');
process.env.JACKYUN_BUNDLED_PLUGINS_DIR = require('node:path').join(__dirname, 'plugins');
require('./runtime/web-server.cjs');
`;
fs.writeFileSync(path.join(outDir, 'start.cjs'), startScript, 'utf8');
fs.chmodSync(path.join(outDir, 'start.cjs'), 0o755);

// 5. Write web/dist/package.json
fs.writeFileSync(
  path.join(outDir, 'package.json'),
  JSON.stringify(
    {
      name: 'jackyun-web',
      version,
      private: true,
      description: 'JackYun Web Edition (Self-hosted cross-platform bundle)',
      scripts: { start: 'node start.cjs' },
      engines: { node: '>=22.0.0' },
    },
    null,
    2,
  ) + '\n',
  'utf8',
);

// 6. Pack release tarball
fs.mkdirSync(releaseDir, { recursive: true });
const tarball = path.join(releaseDir, `jackyun-web-${version}.tar.gz`);
execFileSync('tar', ['-czf', tarball, '-C', outDir, '.']);
const sizeMb = (fs.statSync(tarball).size / (1024 * 1024)).toFixed(2);
console.log(`[build-web] Created ${tarball} (${sizeMb} MB)`);
