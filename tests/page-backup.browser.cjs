const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const secret = randomBytes(32).toString('hex');
const dir = mkdtempSync(join(tmpdir(), 'jackyun-page-backup-ui-'));
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
const portal = join(root, 'src-tauri/resources/portal');
const base = 'http://127.0.0.1:45837';
const server = spawn(join(root, 'src-tauri/resources/runtime/node'), ['--require', './desktop-guard.cjs', './server.js'], {
  cwd: portal,
  env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '45837', NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dir, NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function ready() {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server timeout')), 20000);
    let text = '';
    server.stdout.on('data', chunk => {
      text += chunk;
      if (text.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timer); resolve(); }
    });
    server.on('exit', code => { clearTimeout(timer); reject(new Error(`server exited ${code}`)); });
  });
}

async function main() {
  let browser;
  try {
    await ready();
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      args: ['--no-sandbox'],
    });
    async function pageFor(context) {
      const page = await context.newPage();
      await page.goto(`${base}/__desktop_bootstrap?token=${secret}`, { waitUntil: 'domcontentloaded' });
      await page.goto(`${base}/settings?section=about`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: '本机数据' }).click();
      await page.getByRole('button', { name: '导出全量备份' }).waitFor();
      return page;
    }
    const source = await browser.newContext({ acceptDownloads: true });
    const page = await pageFor(source);
    await page.evaluate(async () => {
      localStorage.setItem('LexiFlowPro_Merged_V2', JSON.stringify({ words: [{ id: '1', word: 'vivid', meaning: '生动' }] }));
      localStorage.setItem('study-demo-existing', 'source-value');
      localStorage.setItem('jackyun_cue_answer_draft_v1:["session1","cue1"]', '{"text":"draft to restore"}');
      localStorage.setItem('jackyun_cue_answer_draft_v1:["session1","cue2"]', '{"text":"source draft"}');
      await new Promise(resolve => setTimeout(resolve, 900));
    });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '导出全量备份' }).click(),
    ]);
    const file = join(dir, 'backup.json');
    await download.saveAs(file);
    const archive = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
    assert.equal(JSON.parse(archive.pageData.entries.LexiFlowPro_Merged_V2).words[0].word, 'vivid');
    assert.equal(archive.pageData.entries['study-demo-existing'], 'source-value');
    assert.equal(JSON.parse(archive.pageData.entries['jackyun_cue_answer_draft_v1:["session1","cue1"]']).text, 'draft to restore');

    const target = await browser.newContext();
    const targetPage = await pageFor(target);
    await targetPage.evaluate(async () => {
      localStorage.setItem('study-demo-existing', 'target-value');
      localStorage.setItem('jackyun_cue_answer_draft_v1:["session1","cue2"]', '{"text":"target draft"}');
      await new Promise(resolve => setTimeout(resolve, 900));
    });
    const input = targetPage.locator('label').filter({ hasText: '导入恢复' }).locator('input[type=file]');
    await input.setInputFiles(file);
    await targetPage.getByText(/页面数据：\d+ 项，仅补充缺失内容/).waitFor();
    await targetPage.getByRole('button', { name: '确认恢复', exact: true }).click();
    await targetPage.getByText(/备份恢复完成。新增/).waitFor({ timeout: 30000 });
    await targetPage.reload({ waitUntil: 'networkidle' });
    const result = await targetPage.evaluate(() => ({
      vocabulary: localStorage.getItem('LexiFlowPro_Merged_V2'),
      existing: localStorage.getItem('study-demo-existing'),
      restoredDraft: localStorage.getItem('jackyun_cue_answer_draft_v1:["session1","cue1"]'),
      existingDraft: localStorage.getItem('jackyun_cue_answer_draft_v1:["session1","cue2"]'),
    }));
    assert.equal(JSON.parse(result.vocabulary).words[0].word, 'vivid');
    assert.equal(result.existing, 'target-value');
    assert.equal(JSON.parse(result.restoredDraft).text, 'draft to restore');
    assert.equal(JSON.parse(result.existingDraft).text, 'target draft');
    console.log('Page backup: export, isolated IndexedDB restore, reload persistence and existing data preservation passed.');
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
