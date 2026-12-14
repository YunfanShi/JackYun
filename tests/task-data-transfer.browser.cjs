const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const secret = randomBytes(32).toString('hex');
const dir = mkdtempSync(join(tmpdir(), 'jackyun-tasks-transfer-'));
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
const portal = join(root, 'src-tauri/resources/portal');
const base = 'http://127.0.0.1:45839';
const server = spawn(join(root, 'src-tauri/resources/runtime/node'), ['--require', './desktop-guard.cjs', './server.js'], {
  cwd: portal,
  env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '45839', NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dir, NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function main() {
  let browser;
  try {
    await new Promise((resolveReady, reject) => {
      const timeout = setTimeout(() => reject(new Error('Desktop server timed out')), 20000);
      let output = '';
      server.stdout.on('data', chunk => {
        output += chunk;
        if (output.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timeout); resolveReady(); }
      });
      server.on('exit', code => { clearTimeout(timeout); reject(new Error(`Desktop server exited ${code}`)); });
    });
    browser = await chromium.launch({ executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1420, height: 920 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/__desktop_bootstrap?token=${secret}&next=/study/tasks`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: '任务工作台' }).waitFor({ timeout: 20000 });
    const freeModal = page.getByText('可视化课表 · 圈选今日空余时间');
    await freeModal.waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /确认今日空余时间/ }).click();
    await freeModal.waitFor({ state: 'hidden', timeout: 10000 });
    await page.getByTitle('JSON 导入/导出与晚自习模板').click();
    const transfer = page.getByRole('region', { name: '任务导入导出' });
    await transfer.getByRole('button', { name: '查看提示词' }).click();
    assert.match(await transfer.getByRole('textbox', { name: 'AI 提示词' }).inputValue(), /durationMinutes/);
    const input = transfer.getByRole('textbox', { name: '粘贴 JSON 或选择文件' });
    await input.fill('[{"title":"原稿"}]');
    await transfer.locator('input[type=file]').setInputFiles({
      name: 'tasks.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ tasks: [{ title: '真实导入', date: '2026-12-10', durationMinutes: 25, priorityTier: 'should' }] })),
    });
    await transfer.getByText(/替换输入框内容/).waitFor();
    assert.equal(await input.inputValue(), '[{"title":"原稿"}]');
    await transfer.locator('input[type=file]').setInputFiles({
      name: 'too-large.json',
      mimeType: 'application/json',
      buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 32),
    });
    await transfer.getByText('文件不能超过 5 MiB。').waitFor();
    assert.equal(await transfer.getByRole('button', { name: '替换内容' }).count(), 0);
    assert.equal(await input.inputValue(), '[{"title":"原稿"}]');
    await transfer.locator('input[type=file]').setInputFiles({
      name: 'tasks.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ tasks: [{ title: '真实导入', date: '2026-12-10', durationMinutes: 25, priorityTier: 'should' }] })),
    });
    await transfer.getByText(/替换输入框内容/).waitFor();
    await transfer.getByRole('button', { name: '保留原文' }).click();
    assert.equal(await input.inputValue(), '[{"title":"原稿"}]');
    await input.fill('[{"title":""}]');
    await transfer.getByRole('button', { name: '导入', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '第 1 条任务缺少标题' }).last().waitFor();
    assert.equal(await input.inputValue(), '[{"title":""}]');
    await transfer.locator('input[type=file]').setInputFiles({
      name: 'tasks.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ tasks: [{ title: '真实导入', date: '2026-12-10', durationMinutes: 25, priorityTier: 'should' }] })),
    });
    await transfer.getByRole('button', { name: '替换内容' }).click();
    await transfer.getByRole('button', { name: '导入', exact: true }).click();
    await page.getByText(/已导入 1 条任务/).waitFor({ timeout: 10000 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTitle('JSON 导入/导出与晚自习模板').click();
    const transferred = page.getByRole('region', { name: '任务导入导出' });
    await transferred.getByRole('button', { name: '复制 JSON' }).click();
    await transferred.getByText('查看导出的数据').click();
    const exported = JSON.parse(await transferred.getByRole('textbox', { name: '导出的数据' }).inputValue());
    assert.ok(exported.tasks.some(task => task.title === '真实导入'));
    assert.deepEqual(errors, []);
    console.log('Task transfer: prompt, protected draft, file import and persisted JSON export passed.');
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
