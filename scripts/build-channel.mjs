#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { RELEASE_CHANNELS, normalizeChannel } = require('../src/release-channel.cjs');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const mode = args[0] === 'dev' ? 'dev' : 'build';
const channelId = normalizeChannel(args[1] || process.env.JACKYUN_CHANNEL || 'stable');
const channel = RELEASE_CHANNELS[channelId];

const tauriArgs = [mode];
if (channel.tauriConfigOverlay) {
  tauriArgs.push('--config', resolve(root, channel.tauriConfigOverlay));
}
if (mode === 'build') {
  tauriArgs.push('--bundles', 'app');
}
tauriArgs.push(...args.slice(2));

console.log(
  `[jackyun-channel] mode=${mode} channel=${channel.id} app="${channel.appName}" bundleId=${channel.bundleId} port=${channel.localPort} lanPort=${channel.lanPort}`,
);

const res = spawnSync('npx', ['tauri', ...tauriArgs], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    JACKYUN_CHANNEL: channel.id,
    JACKYUN_LAN_PORT: String(channel.lanPort),
  },
});

process.exit(res.status ?? 1);
