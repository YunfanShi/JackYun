#!/usr/bin/env node
'use strict';

/**
 * JackYun Web Edition Server Launcher
 * Runs the full JackYun Next.js + SQLite + Local AI + GitHub Plugin Store backend
 * in cross-platform Web / Docker / LAN mode (macOS / Linux / Windows).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');

function resolvePortalDir() {
  const candidates = [
    process.env.JACKYUN_WEB_PORTAL_DIR,
    path.join(rootDir, 'web', 'dist', 'portal'),
    path.join(rootDir, 'src-tauri', 'resources', 'portal'),
    path.join(rootDir, 'website', 'jackyun-portal', '.next', 'standalone'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'server.js'))) return dir;
  }
  return '';
}

function resolvePluginsDir() {
  const candidates = [
    process.env.JACKYUN_BUNDLED_PLUGINS_DIR,
    path.join(rootDir, 'web', 'dist', 'plugins'),
    path.join(rootDir, 'plugins'),
    path.join(rootDir, 'src-tauri', 'resources', 'plugins'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return '';
}

function getLanUrls(port) {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const addr of entries || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

function main() {
  const portalDir = resolvePortalDir();
  if (!portalDir) {
    console.error('[JackYun Web] 未找到已构建的 Portal (server.js)。请先运行 `npm run build:web` 或 `npm run prepare:portal`。');
    process.exit(1);
  }

  const port = Number(process.env.PORT || process.env.JACKYUN_WEB_PORT || 45817);
  const hostname = process.env.HOSTNAME || process.env.JACKYUN_WEB_HOST || '0.0.0.0';
  const dataDir = path.resolve(
    process.env.JACKYUN_DESKTOP_DATA_DIR ||
      process.env.JACKYUN_DATA_DIR ||
      path.join(os.homedir(), '.jackyun-web-data'),
  );
  fs.mkdirSync(dataDir, { recursive: true });

  const secret =
    /^[a-f0-9]{64}$/.test(process.env.JACKYUN_DESKTOP_SECRET || '')
      ? process.env.JACKYUN_DESKTOP_SECRET
      : crypto.randomBytes(32).toString('hex');

  const guardPath = fs.existsSync(path.join(rootDir, 'src', 'desktop-guard.cjs'))
    ? path.join(rootDir, 'src', 'desktop-guard.cjs')
    : path.join(rootDir, 'runtime', 'desktop-guard.cjs');

  const pluginsDir = resolvePluginsDir();
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    HOSTNAME: hostname,
    JACKYUN_WEB_MODE: '1',
    JACKYUN_DESKTOP_SECRET: secret,
    JACKYUN_DESKTOP_DATA_DIR: dataDir,
    ...(pluginsDir ? { JACKYUN_BUNDLED_PLUGINS_DIR: pluginsDir } : {}),
  };

  console.log('');
  console.log('====================================================');
  console.log('  JackYun Web Edition (多端同步 / 本地优先工作台)');
  console.log('====================================================');
  console.log(`  Portal   : ${portalDir}`);
  console.log(`  Data Dir : ${dataDir}`);
  console.log(`  Passcode : ${process.env.JACKYUN_WEB_PASSCODE ? '已启用 (/__web_login)' : '未设置（局域网免密直连）'}`);
  console.log(`  Local    : http://127.0.0.1:${port}/dashboard`);
  for (const lanUrl of getLanUrls(port)) {
    console.log(`  LAN/手机 : ${lanUrl}/dashboard`);
  }
  console.log('====================================================');
  console.log('');

  const child = spawn(process.execPath, ['-r', guardPath, path.join(portalDir, 'server.js')], {
    cwd: portalDir,
    env,
    stdio: 'inherit',
  });

  const forwardSignal = (sig) => {
    if (!child.killed) child.kill(sig);
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));
  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

if (require.main === module) {
  main();
}

module.exports = { resolvePortalDir, resolvePluginsDir, getLanUrls };
