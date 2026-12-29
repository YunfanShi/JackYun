#!/usr/bin/env node
/**
 * Runs all browser E2E test suites (tests/*.browser.cjs) with adaptive concurrency
 * and per-file timeout protection so a single stuck browser never freezes the run.
 * Optional filter: npm run test:e2e -- floating-island
 */
import { readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = join(root, 'tests');
const filters = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const files = readdirSync(testsDir)
  .filter((name) => name.endsWith('.browser.cjs'))
  .filter((name) => filters.length === 0 || filters.some((f) => name.includes(f)))
  .sort();

if (files.length === 0) {
  console.error('[test:e2e] No matching *.browser.cjs files found.');
  process.exit(1);
}

const perFileTimeoutMs = Math.max(15_000, Number(process.env.JACKYUN_E2E_TIMEOUT_MS) || 45_000);
const defaultConc = Math.max(1, Math.min(3, Math.floor((os.cpus()?.length || 4) / 3)));
const concurrency = Math.max(1, Math.min(6, Number(process.env.JACKYUN_E2E_CONCURRENCY) || defaultConc));

console.log(`[test:e2e] Running ${files.length} browser E2E suites (${concurrency}x parallel, ${Math.round(perFileTimeoutMs / 1000)}s per-file timeout)...\n`);

function runOneBrowserFile(file) {
  const fullPath = join(testsDir, file);
  const start = Date.now();
  return new Promise((resolveRun) => {
    let out = '';
    let timedOut = false;
    let settled = false;
    const child = spawn(process.execPath, [fullPath], {
      cwd: root,
      env: process.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveRun({ file, code: code ?? 1, timedOut, ms: Date.now() - start, out });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
      finish(124);
    }, perFileTimeoutMs);

    const onChunk = (c) => {
      out += c.toString('utf8');
      if (out.length > 60_000) out = out.slice(-60_000);
    };
    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('error', (err) => { out += `\n${err.message}`; finish(1); });
    child.on('close', (code) => finish(code));
  });
}

const passed = [];
const failed = [];
let cursor = 0;

const workers = Array.from({ length: Math.min(concurrency, files.length) }, async () => {
  while (cursor < files.length) {
    const file = files[cursor++];
    console.log(`▶ ${file} ...`);
    const res = await runOneBrowserFile(file);
    if (res.code === 0) {
      console.log(`✔ PASS ${file} (${res.ms}ms)`);
      passed.push(file);
    } else {
      console.log(`✖ ${res.timedOut ? 'TIMEOUT' : 'FAIL'} ${file} (${res.ms}ms)`);
      const detail = res.out.trim().split('\n').slice(-6).join('\n');
      if (detail) console.log(detail.split('\n').map((l) => `  ${l}`).join('\n'));
      failed.push(file);
    }
  }
});

await Promise.all(workers);

console.log(`\n[test:e2e] Summary: ${passed.length}/${files.length} passed, ${failed.length} failed.`);
if (failed.length > 0) {
  console.log(`[test:e2e] Failed: ${failed.join(', ')}`);
  process.exit(1);
}
