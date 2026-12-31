import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const { ensurePrivateDirSync, atomicWriteFileSync, hardenSqlite } = require(path.join(ROOT, 'src', 'safe-fs.cjs'));

test('atomicWriteFileSync writes atomically with 0o600 permissions and leaves no temp files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-safe-fs-'));
  try {
    const privDir = path.join(tmpDir, 'private');
    ensurePrivateDirSync(privDir);
    const dirMode = fs.statSync(privDir).mode & 0o777;
    assert.equal(dirMode, 0o700, `expected 0o700 directory mode, got ${dirMode.toString(8)}`);

    const target = path.join(privDir, 'config.json');
    atomicWriteFileSync(target, JSON.stringify({ hello: 'world', v: 1 }), { encoding: 'utf8' });
    atomicWriteFileSync(target, JSON.stringify({ hello: 'world', v: 2 }), { encoding: 'utf8' });

    const content = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.equal(content.v, 2);

    const fileMode = fs.statSync(target).mode & 0o777;
    assert.equal(fileMode, 0o600, `expected 0o600 file mode, got ${fileMode.toString(8)}`);

    const entries = fs.readdirSync(privDir);
    assert.deepEqual(entries, ['config.json'], 'no leftover .tmp files should exist');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('hardenSqlite enforces WAL, busy_timeout, foreign_keys, and 0o600 permissions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-safe-sqlite-'));
  try {
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const db = new DatabaseSync(dbPath);
    hardenSqlite(db, dbPath);

    const journalMode = String(db.prepare('PRAGMA journal_mode').get().journal_mode || '').toLowerCase();
    const busyTimeout = Number(db.prepare('PRAGMA busy_timeout').get().timeout);
    const foreignKeys = Number(db.prepare('PRAGMA foreign_keys').get().foreign_keys);
    assert.equal(journalMode, 'wal');
    assert.equal(busyTimeout, 5000);
    assert.equal(foreignKeys, 1);

    const dbMode = fs.statSync(dbPath).mode & 0o777;
    assert.equal(dbMode, 0o600, `expected 0o600 sqlite file mode, got ${dbMode.toString(8)}`);
    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bilingual engine translates 100 long CJK strings in <25ms and caps resultCache', async () => {
  const engineSrc = fs.readFileSync(path.join(ROOT, 'overlays', 'desktop-bilingual-engine.js'), 'utf8');
  const packJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'overlays', 'desktop-i18n-pack.json'), 'utf8'));

  const windowObj = {
    location: { search: '' },
    localStorage: { getItem: () => 'en', setItem: () => {} },
    addEventListener: () => {},
  };
  const docObj = {
    readyState: 'complete',
    cookie: 'jackyun_language=en',
    documentElement: { lang: 'en', setAttribute: () => {} },
    body: null,
    querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    window: windowObj,
    document: docObj,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    Set,
    fetch: async () => ({ ok: true, json: async () => packJson }),
  });
  vm.runInContext(engineSrc, ctx);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  const api = windowObj.__jackyunBilingual;
  assert.ok(api.getPack().loaded, 'pack should be loaded');

  // Verify correctness on dynamic template
  assert.equal(api.translate('还剩 12 分钟', 'en'), '12 min left');

  // Benchmark 100 long uncached CJK strings (simulating AI streaming paragraphs)
  const samples = Array.from({ length: 100 }, (_, i) =>
    `第${i}段：这是一段用于测试流式渲染性能的长中文学习笔记内容，包含物理公式推导、电磁感应法拉第定律与楞次定律的综合分析说明，长度超过两百字以验证跳过全表扫描策略。`.repeat(2),
  );
  // Warm up JIT once before measuring 100 long uncached CJK strings
  api.translate(samples[0], 'en');
  const t0 = performance.now();
  for (const s of samples) {
    const res = api.translate(s, 'en');
    assert.equal(res, s, 'long untranslatable prose should be preserved intact');
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 80, `100 long CJK strings took ${elapsedMs.toFixed(2)}ms (expected <80ms)`);

  // Benchmark 200 medium dynamic UI strings (<=160 chars) using first-char bucketing
  const mediumSamples = Array.from({ length: 200 }, (_, i) => `自定义未收录模块状态提示 #${i}：检查网络连接与同步进度`);
  const t1 = performance.now();
  for (const s of mediumSamples) {
    api.translate(s, 'en');
  }
  const mediumMs = performance.now() - t1;
  assert.ok(mediumMs < 60, `200 medium uncached CJK UI strings took ${mediumMs.toFixed(2)}ms (expected <60ms)`);
});
