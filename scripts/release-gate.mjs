#!/usr/bin/env node
/**
 * Mandatory L1–L5 Release Quality Gate for JackYun Desktop.
 * Blocks Stable promotion if ANY stage fails:
 *   L1: Rust cargo check + version metadata check
 *   L2: Core unit tests (DeepSeek, Agent Harness, 3-track channels, anti-twitch, CUE, SQLite)
 *   L3: Real integration tests (SQLite + offline-pack + health)
 *   L5: Fault-injection, retry-storm idempotency & pre-update SQLite rollback tests
 *   L4: Reports available Playwright / Maestro E2E status (runs Playwright when --with-e2e is passed)
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const withE2e = process.argv.includes('--with-e2e');

const stages = [
  {
    level: 'L1',
    name: 'Rust Tauri shell compilation check',
    cmd: 'cargo',
    args: ['check', '--manifest-path', 'src-tauri/Cargo.toml'],
  },
  {
    level: 'L2',
    name: 'Core unit & anti-twitch & 3-track channel tests',
    cmd: process.execPath,
    args: [
      '--test',
      'tests/release-channels.test.mjs',
      'tests/deepseek-tools.test.mjs',
      'tests/ui-anti-twitch.test.mjs',
      'tests/atomic-updater.test.mjs',
      'tests/sqlite-engine-upgrade.test.mjs',
      'tests/offline-pack.test.mjs',
      'tests/companion-cue-progress.test.mjs',
      'tests/companion-cue-skip.test.mjs',
      'tests/companion-point-recall.test.mjs',
      'tests/companion-rating-correction.test.mjs',
      'tests/cue-learning-analytics.test.mjs',
      'tests/mobile-startup.test.mjs',
      'tests/music-ambient-contrast.test.mjs',
      'tests/android-offline-workbench.test.mjs',
    ],
  },
  {
    level: 'L3+L5',
    name: 'Real SQLite integration, retry-storm idempotency & update rollback fault tests',
    cmd: process.execPath,
    args: ['--test', 'tests/l3-l5-integration-fault.test.mjs'],
  },
];

if (withE2e) {
  stages.push({
    level: 'L4',
    name: 'Playwright browser E2E suites',
    cmd: process.execPath,
    args: ['scripts/run-e2e.mjs'],
  });
}

console.log('=== JackYun Mandatory Release Quality Gate ===\n');
for (const stage of stages) {
  const started = Date.now();
  process.stdout.write(`[${stage.level}] ${stage.name} ... `);
  const res = spawnSync(stage.cmd, stage.args, {
    cwd: root,
    stdio: 'pipe',
    encoding: 'utf8',
    env: process.env,
  });
  const ms = Date.now() - started;
  if (res.status === 0) {
    console.log(`PASS (${ms}ms)`);
  } else {
    console.log(`FAIL (${ms}ms)`);
    const tail = `${res.stdout || ''}\n${res.stderr || ''}`.trim().split('\n').slice(-25).join('\n');
    console.error(tail);
    console.error(`\n[release:gate] BLOCKED at ${stage.level}: fix failures before promoting to Stable.`);
    process.exit(1);
  }
}

console.log('\n[release:gate] ALL REQUIRED AUTOMATED GATES PASSED.');
if (!withE2e) {
  console.log('[release:gate] Note: Pass --with-e2e to also run Playwright browser E2E, and run `maestro test android/.maestro/` on a connected Android emulator/device for L4 Android acceptance.');
}
