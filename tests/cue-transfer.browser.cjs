const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const { openLearningDb } = require(join(root, 'src/learning-db.cjs'));
const { parseCueExchangeBundle } = require(join(root, 'website/jackyun-portal/src/lib/learning/cue-exchange.ts'));

async function run(mode, seed, cue, port) {
  const dir = mkdtempSync(join(tmpdir(), 'jackyun-cue-transfer-'));
  writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
  if (mode === 'sqlite-primary') {
    const db = openLearningDb(dir);
    db.migrateFromBrowserJson(JSON.stringify(seed));
    db.setPrimarySource('sqlite-primary');
    db.close();
  }
  const secret = randomBytes(32).toString('hex');
  const resource = join(root, 'src-tauri/resources/portal');
  const server = spawn(join(root, 'src-tauri/resources/runtime/node'), ['--require', join(resource, 'desktop-guard.cjs'), join(resource, 'server.js')], {
    cwd: resource,
    env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: String(port), NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dir, NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let browser;
  try {
    await new Promise((resolveReady, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('server timeout')), 20000);
      server.stdout.on('data', chunk => {
        output += chunk;
        if (output.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timer); resolveReady(); }
      });
      server.on('exit', () => { clearTimeout(timer); reject(new Error('server exited')); });
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/__desktop_bootstrap?token=${secret}`, { waitUntil: 'domcontentloaded' });
    await page.goto(`http://127.0.0.1:${port}/schedule`, { waitUntil: 'networkidle' });
    if (mode === 'browser') {
      await page.evaluate(async value => {
        const database = await new Promise((resolveDb, reject) => {
          const request = indexedDB.open('jackyun-sync-v2:guest', 4);
          request.onsuccess = () => resolveDb(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise((resolveTransaction, reject) => {
          const tx = database.transaction('documents', 'readwrite');
          tx.objectStore('documents').put({ key: 'jackyun_schedule_control_v1', value: JSON.stringify(value), updatedAt: Date.now() });
          tx.oncomplete = resolveTransaction;
          tx.onerror = () => reject(tx.error);
        });
        database.close();
      }, seed);
    }
    await page.goto(`http://127.0.0.1:${port}/schedule?view=cue`, { waitUntil: 'networkidle' });
    const transfer = page.getByRole('region', { name: 'CUE 导入导出' });
    await transfer.getByRole('button', { name: '查看提示词' }).click();
    const prompt = await transfer.getByLabel('CUE AI 提示词').inputValue();
    const example = prompt.slice(prompt.indexOf('{'));
    assert.equal(parseCueExchangeBundle(example).cues[0].id, 'example-unique-id');
    await transfer.getByRole('button', { name: '打开 CUE 导入导出' }).click();
    const manager = page.getByRole('dialog', { name: '知识 CUE 管理' });
    await manager.getByText('导出', { exact: true }).click();
    await manager.getByRole('button', { name: '复制 JSON' }).click();
    await manager.getByText('已复制 1 张 CUE。', { exact: true }).waitFor();
    const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    assert.equal(exported.cues[0].id, cue.id);
    assert.equal(exported.cues[0].answer, '原答案');
    await manager.getByText('导入', { exact: true }).click();
    await manager.getByRole('button', { name: '卡片 JSON · 逐条对比' }).click();
    const dialog = manager.getByRole('dialog', { name: '导入外部 CUE 并逐条对比' });
    const input = dialog.getByLabel('粘贴 CUE JSON');
    await input.fill('{');
    await dialog.getByRole('button', { name: '预览粘贴内容' }).click();
    await dialog.getByRole('alert').getByText(/有效的 JSON/).waitFor();
    assert.equal(await input.inputValue(), '{');
    await input.fill('保留这份草稿');
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{ invalid json'),
    });
    await dialog.getByRole('alert').getByText(/有效的 JSON/).waitFor();
    assert.equal(await input.inputValue(), '保留这份草稿');

    const modified = { ...exported, cues: [{ ...exported.cues[0], answer: '新答案' }] };
    await input.fill(JSON.stringify(modified));
    await dialog.getByRole('button', { name: '预览粘贴内容' }).click();
    await dialog.getByText('新答案', { exact: true }).waitFor();
    await dialog.getByLabel('处理方式').selectOption('update');
    await dialog.getByRole('button', { name: '应用所选操作' }).click();
    await dialog.getByText('已应用：新增 0 张，修改 1 张。').waitFor();
    await dialog.getByRole('button', { name: '关闭导入窗口' }).click();
    await manager.getByRole('button', { name: '关闭', exact: true }).click();

    if (mode === 'sqlite-primary') {
      await page.waitForFunction(async () => {
        const response = await fetch('/__desktop/v1/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'export-json' }) });
        const data = await response.json();
        return JSON.parse(data.result).cues.some(item => item.id === 'cue-original' && item.answer === '新答案');
      }, null, { timeout: 15000 });
    } else {
      await page.waitForFunction(async () => {
        const database = await new Promise((resolveDb, reject) => {
          const request = indexedDB.open('jackyun-sync-v2:guest', 4);
          request.onsuccess = () => resolveDb(request.result);
          request.onerror = () => reject(request.error);
        });
        const row = await new Promise((resolveRow, reject) => {
          const request = database.transaction('documents').objectStore('documents').get('jackyun_schedule_control_v1');
          request.onsuccess = () => resolveRow(request.result);
          request.onerror = () => reject(request.error);
        });
        database.close();
        return row && JSON.parse(row.value).cues.some(item => item.id === 'cue-original' && item.answer === '新答案');
      }, null, { timeout: 15000 });
    }
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('region', { name: 'CUE 导入导出' }).getByRole('button', { name: '打开 CUE 导入导出' }).click();
    const reloadedManager = page.getByRole('dialog', { name: '知识 CUE 管理' });
    await reloadedManager.getByText('导出', { exact: true }).click();
    await reloadedManager.getByRole('button', { name: '复制 JSON' }).click();
    await reloadedManager.getByText('已复制 1 张 CUE。', { exact: true }).waitFor();
    const reloaded = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    assert.equal(reloaded.cues[0].answer, '新答案');
    assert.equal(reloaded.cues[0].status, cue.status);
    assert.deepEqual(errors, []);
    console.log(`${mode}: CUE export, invalid-input recovery, preview, update and reload passed`);
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  const { createEmptyScheduleState } = await import(pathToFileURL(join(root, 'website/jackyun-portal/src/lib/learning/schedule-control.ts')).href);
  const seed = createEmptyScheduleState();
  seed.settings.tutorialSeenVersion = 1;
  const cue = {
    id: 'cue-original', subjectId: 'math', subjectName: '数学', unit: '函数', subsection: '',
    prompt: '如何判断函数是否单调？', answer: '原答案', type: 'explain',
    markingPoints: ['原得分点'], status: 'partial', streak: 1, intervalDays: 3, easeFactor: 2.5,
    version: 1, createdAt: '2026-11-10T00:00:00.000Z', updatedAt: '2026-11-10T00:00:00.000Z',
  };
  seed.cues = [cue];
  seed.learningCatalog = [{ id: 'math', name: '数学', units: [{ name: '函数', subsections: [] }], materialProgress: {} }];
  await run('browser', seed, cue, 45975);
  await run('sqlite-primary', seed, cue, 45976);
})().catch(error => { console.error(error); process.exitCode = 1; });
