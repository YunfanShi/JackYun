#!/usr/bin/env node
/**
 * Mandatory L1–L5 Release Quality Gate for JackYun Desktop.
 * Blocks Stable promotion if ANY required stage fails OR skips tests:
 *   L1: Rust cargo check
 *   L2: Core unit tests (DeepSeek, Agent Harness, 3-track channels, anti-twitch, CUE, SQLite)
 *   L3+L5: Real integration, retry-storm idempotency & pre-update SQLite rollback fault tests
 *   L4 (Browser): Mandatory Playwright E2E on stable track (unless --quick is explicitly passed)
 *   L4 (Android): Maestro E2E when --require-android-e2e or JACKYUN_REQUIRE_ANDROID_E2E=1 is set
 *
 * Writes dist-packages/release-gate-receipt.json on every run.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseCliArgs(argv) {
  let track = String(process.env.JACKYUN_CHANNEL || 'stable').trim().toLowerCase();
  let quick = false;
  let withE2e = false;
  let requireAndroidE2e = process.env.JACKYUN_REQUIRE_ANDROID_E2E === '1'
    || process.env.JACKYUN_REQUIRE_ANDROID_E2E === 'true';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--quick') {
      quick = true;
    } else if (arg === '--with-e2e') {
      withE2e = true;
    } else if (arg === '--require-android-e2e') {
      requireAndroidE2e = true;
    } else if (arg.startsWith('--track=')) {
      track = arg.slice('--track='.length).trim().toLowerCase();
    } else if (arg === '--track' && argv[i + 1]) {
      track = String(argv[i + 1]).trim().toLowerCase();
      i += 1;
    }
  }

  if (!['stable', 'beta', 'dev'].includes(track)) {
    throw new Error(`Invalid --track value "${track}". Expected stable, beta, or dev.`);
  }
  return { track, quick, withE2e, requireAndroidE2e };
}

function stripAnsi(str = '') {
  return String(str || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
}

/**
 * Parse stage stdout/stderr for pass/fail/skip/timeout counts across TAP, Node spec, and Playwright run-e2e.
 */
export function parseStageOutput(output = '') {
  const text = stripAnsi(output);
  const lines = text.split('\n');

  let linePassed = 0;
  let lineFailed = 0;
  let lineSkipped = 0;
  let hasTimeout = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // TAP test lines: ok N - ... / not ok N - ...
    const tapMatch = rawLine.match(/^(ok|not ok)\s+\d+\s+-\s+(.+)$/);
    if (tapMatch) {
      const ok = tapMatch[1] === 'ok';
      const body = tapMatch[2];
      if (/#\s*(?:SKIP|TODO)\b/i.test(body)) {
        lineSkipped += 1;
      } else if (ok) {
        linePassed += 1;
      } else {
        lineFailed += 1;
      }
      continue;
    }

    // Node spec reporter lines
    if (/^﹣\s+/.test(line) || /^⊘\s+/.test(line)) {
      lineSkipped += 1;
      continue;
    }
    if (/^✔\s+(?!PASS\b)/.test(line)) {
      linePassed += 1;
      continue;
    }
    if (/^(?:✖|✘)\s+(?!FAIL\b|TIMEOUT\b)/.test(line)) {
      lineFailed += 1;
      continue;
    }

    // Playwright run-e2e.mjs lines: ✔ PASS file.cjs (123ms) / ✖ FAIL|TIMEOUT file.cjs (123ms)
    const pwMatch = line.match(/^(?:✔|✖)\s+(PASS|FAIL|TIMEOUT)\s+\S+\s+\(\d+ms\)$/);
    if (pwMatch) {
      if (pwMatch[1] === 'PASS') linePassed += 1;
      else {
        lineFailed += 1;
        if (pwMatch[1] === 'TIMEOUT') hasTimeout = true;
      }
      continue;
    }

    if (/\bTIMEOUT\b/.test(line) && /(?:FAIL|✖|error)/i.test(line)) {
      hasTimeout = true;
    }
  }

  const passMatches = [...text.matchAll(/^# pass (\d+)/gm)];
  const failMatches = [...text.matchAll(/^# fail (\d+)/gm)];
  const skipMatches = [...text.matchAll(/^# skipped (\d+)/gm)];
  const todoMatches = [...text.matchAll(/^# todo (\d+)/gm)];

  const summaryPassed = passMatches.reduce((acc, m) => acc + Number(m[1] || 0), 0);
  const summaryFailed = failMatches.reduce((acc, m) => acc + Number(m[1] || 0), 0);
  const summarySkipped = skipMatches.reduce((acc, m) => acc + Number(m[1] || 0), 0)
    + todoMatches.reduce((acc, m) => acc + Number(m[1] || 0), 0);

  const hasTapSummary = passMatches.length > 0 || failMatches.length > 0 || skipMatches.length > 0;
  const passed = hasTapSummary ? summaryPassed : linePassed;
  const failed = hasTapSummary ? Math.max(summaryFailed, lineFailed) : lineFailed;
  const skipped = hasTapSummary ? Math.max(summarySkipped, lineSkipped) : lineSkipped;

  return { passed, failed, skipped, hasTimeout };
}

function getCommitSha() {
  try {
    const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 3000 });
    return res.status === 0 ? String(res.stdout || '').trim() : 'unknown';
  } catch {
    return 'unknown';
  }
}

function writeReceipt(receipt) {
  const outDir = join(root, 'dist-packages');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'release-gate-receipt.json');
  writeFileSync(outPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  return outPath;
}

function runAndroidMaestroStage() {
  const started = Date.now();
  const maestroCheck = spawnSync('which', ['maestro'], { cwd: root, encoding: 'utf8', env: process.env });
  if (maestroCheck.status !== 0 || !String(maestroCheck.stdout || '').trim()) {
    return {
      status: 1,
      durationMs: Date.now() - started,
      output: 'ERROR: maestro CLI not found in PATH (required by --require-android-e2e).',
      passed: 0,
      failed: 1,
      skipped: 0,
      hasTimeout: false,
    };
  }

  const adbRes = spawnSync('adb', ['devices'], { cwd: root, encoding: 'utf8', env: process.env });
  const devices = adbRes.status === 0
    ? String(adbRes.stdout || '')
        .split('\n')
        .slice(1)
        .map((l) => l.trim())
        .filter((l) => l && /\tdevice$/.test(l))
    : [];

  if (devices.length === 0) {
    return {
      status: 1,
      durationMs: Date.now() - started,
      output: 'ERROR: No connected Android device or emulator found via `adb devices` (required by --require-android-e2e).',
      passed: 0,
      failed: 1,
      skipped: 0,
      hasTimeout: false,
    };
  }

  const res = spawnSync('maestro', ['test', 'android/.maestro/'], {
    cwd: root,
    stdio: 'pipe',
    encoding: 'utf8',
    env: process.env,
  });
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
  const metrics = parseStageOutput(combined);
  return {
    status: res.status ?? 1,
    durationMs: Date.now() - started,
    output: combined,
    ...metrics,
  };
}

function main() {
  const { track, quick, withE2e, requireAndroidE2e } = parseCliArgs(process.argv.slice(2));
  const strictZeroSkip = track === 'stable';
  const runPlaywrightE2e = withE2e || (track === 'stable' && !quick);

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

  if (runPlaywrightE2e) {
    stages.push({
      level: 'L4',
      name: 'Playwright browser E2E suites',
      cmd: process.execPath,
      args: ['scripts/run-e2e.mjs'],
    });
  }

  if (requireAndroidE2e) {
    stages.push({
      level: 'L4-Android',
      name: 'Android Maestro device/emulator E2E suites',
      custom: 'android-maestro',
    });
  }

  console.log(`=== JackYun Mandatory Release Quality Gate (track=${track}${quick ? ', quick' : ''}) ===\n`);

  const stageRecords = [];
  let blockedReason = '';

  for (const stage of stages) {
    process.stdout.write(`[${stage.level}] ${stage.name} ... `);

    let exitCode = 0;
    let durationMs = 0;
    let combinedOutput = '';
    let metrics = { passed: 0, failed: 0, skipped: 0, hasTimeout: false };

    if (stage.custom === 'android-maestro') {
      const res = runAndroidMaestroStage();
      exitCode = res.status;
      durationMs = res.durationMs;
      combinedOutput = res.output;
      metrics = {
        passed: res.passed,
        failed: res.failed,
        skipped: res.skipped,
        hasTimeout: res.hasTimeout,
      };
    } else {
      const started = Date.now();
      const res = spawnSync(stage.cmd, stage.args, {
        cwd: root,
        stdio: 'pipe',
        encoding: 'utf8',
        env: process.env,
      });
      durationMs = Date.now() - started;
      exitCode = res.status ?? 1;
      combinedOutput = `${res.stdout || ''}\n${res.stderr || ''}`;
      metrics = parseStageOutput(combinedOutput);
    }

    const skipBlocked = (strictZeroSkip || stage.custom === 'android-maestro') && metrics.skipped > 0;
    const failed = exitCode !== 0 || metrics.failed > 0 || metrics.hasTimeout || skipBlocked;

    stageRecords.push({
      level: stage.level,
      name: stage.name,
      status: failed ? 'fail' : 'pass',
      durationMs,
      passed: metrics.passed,
      failed: metrics.failed,
      skipped: metrics.skipped,
    });

    if (!failed) {
      const skipNote = metrics.skipped > 0 ? `, ${metrics.skipped} skipped` : '';
      console.log(`PASS (${durationMs}ms${skipNote})`);
    } else {
      const reason = skipBlocked
        ? `SKIPPED_TESTS (${metrics.skipped} skipped in strict ${track} mode)`
        : metrics.hasTimeout
          ? 'TIMEOUT'
          : `FAIL (exit=${exitCode}, failed=${metrics.failed})`;
      console.log(`${reason} (${durationMs}ms)`);
      const tail = combinedOutput.trim().split('\n').slice(-25).join('\n');
      if (tail) console.error(tail);
      blockedReason = `BLOCKED at ${stage.level}: ${reason}`;
      break;
    }
  }

  const allPassed = !blockedReason && stageRecords.length === stages.length && stageRecords.every((s) => s.status === 'pass');
  const receipt = {
    track,
    commitSha: getCommitSha(),
    generatedAt: new Date().toISOString(),
    stages: stageRecords,
    allPassed,
  };
  const receiptPath = writeReceipt(receipt);

  if (!allPassed) {
    console.error(`\n[release:gate] ${blockedReason}`);
    console.error(`[release:gate] Receipt written to ${receiptPath}`);
    process.exit(1);
  }

  console.log(`\n[release:gate] ALL REQUIRED AUTOMATED GATES PASSED (track=${track}).`);
  console.log(`[release:gate] Receipt written to ${receiptPath}`);
  if (!runPlaywrightE2e) {
    console.log('[release:gate] Note: Playwright L4 E2E was omitted (--quick or non-stable track). Omit --quick on stable to enforce mandatory L4 E2E.');
  }
  if (!requireAndroidE2e) {
    console.log('[release:gate] Note: Pass --require-android-e2e (or JACKYUN_REQUIRE_ANDROID_E2E=1) to enforce Maestro Android device E2E.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
