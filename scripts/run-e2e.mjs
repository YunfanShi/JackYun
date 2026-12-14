#!/usr/bin/env node
/**
 * Runs all browser E2E test suites (tests/*.browser.cjs) sequentially and prints a summary.
 * Optional filter: npm run test:e2e -- floating-island
 */
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = join(root, 'tests');
const filters = process.argv.slice(2).filter(Boolean);

const files = readdirSync(testsDir)
  .filter((name) => name.endsWith('.browser.cjs'))
  .filter((name) => filters.length === 0 || filters.some((f) => name.includes(f)))
  .sort();

if (files.length === 0) {
  console.error('[test:e2e] No matching *.browser.cjs files found.');
  process.exit(1);
}

console.log(`[test:e2e] Running ${files.length} browser E2E suites...\n`);
const passed = [];
const failed = [];

for (const file of files) {
  const fullPath = join(testsDir, file);
  const start = Date.now();
  process.stdout.write(`▶ ${file} ... `);
  const res = spawnSync(process.execPath, [fullPath], {
    cwd: root,
    stdio: 'pipe',
    encoding: 'utf8',
    env: process.env,
  });
  const ms = Date.now() - start;
  if (res.status === 0) {
    console.log(`PASS (${ms}ms)`);
    passed.push(file);
  } else {
    console.log(`FAIL (${ms}ms)`);
    const detail = (res.stderr || res.stdout || '').trim().split('\n').slice(-10).join('\n');
    if (detail) console.log(detail.split('\n').map((l) => `  ${l}`).join('\n'));
    failed.push(file);
  }
}

console.log(`\n[test:e2e] Summary: ${passed.length}/${files.length} passed, ${failed.length} failed.`);
if (failed.length > 0) {
  console.log(`[test:e2e] Failed: ${failed.join(', ')}`);
  process.exit(1);
}
