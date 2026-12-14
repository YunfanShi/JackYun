const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const secret = randomBytes(32).toString('hex');
const dir = mkdtempSync(join(tmpdir(), 'jackyun-question-transfer-'));
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
const resource = join(root, 'src-tauri/resources/portal');
const port = 45981;
const server = spawn(join(root, 'src-tauri/resources/runtime/node'), ['--require', join(resource, 'desktop-guard.cjs'), join(resource, 'server.js')], {
  cwd: resource,
  env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: String(port), NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dir },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function seedPage(context, schedule, bank) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/__desktop_bootstrap?token=${secret}`, { waitUntil: 'domcontentloaded' });
  await page.goto(`http://127.0.0.1:${port}/schedule`, { waitUntil: 'networkidle' });
  await page.evaluate(async ({ schedule, bank }) => {
    const db = await new Promise((resolveDb, reject) => {
      const req = indexedDB.open('jackyun-sync-v2:guest', 4);
      req.onsuccess = () => resolveDb(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolveTx, reject) => {
      const tx = db.transaction('documents', 'readwrite');
      tx.objectStore('documents').put({ key: 'jackyun_schedule_control_v1', value: JSON.stringify(schedule), updatedAt: Date.now() });
      tx.objectStore('documents').put({ key: 'jackyun_schedule_questions_v1', value: JSON.stringify(bank), updatedAt: Date.now() });
      tx.oncomplete = resolveTx;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { schedule, bank });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('navigation', { name: '日程视图' }).getByRole('button', { name: '题库', exact: true }).click();
  await page.getByRole('button', { name: '批量导入 / 导出' }).click();
  const transfer = page.getByRole('region', { name: '题库导入导出' });
  await transfer.waitFor();
  return { page, transfer, errors };
}

(async () => {
  let browser;
  try {
    await new Promise((resolveReady, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('server timeout')), 20000);
      server.stdout.on('data', chunk => { output += chunk; if (output.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timer); resolveReady(); } });
      server.on('exit', () => { clearTimeout(timer); reject(new Error('server exited')); });
    });
    const { createEmptyScheduleState } = await import(pathToFileURL(join(root, 'website/jackyun-portal/src/lib/learning/schedule-control.ts')).href);
    const { emptyQuestionBank, applyQuestionOperations } = await import(pathToFileURL(join(root, 'website/jackyun-portal/src/lib/learning/question-bank.ts')).href);
    const schedule = createEmptyScheduleState();
    schedule.settings.tutorialSeenVersion = 1;
    schedule.learningCatalog = [{ id: 'physics', name: 'Physics', units: [{ name: 'Forces', subsections: [] }], materialProgress: {} }];
    const question = { subjectId: 'physics', subjectName: 'Physics', unit: 'Forces', subsection: '', type: 'single', prompt: 'Which is a vector?', choices: ['Force', 'Mass'], correctChoices: [0], answer: 'Force', explanation: 'It has direction.', markingPoints: ['direction'], linkedCueIds: [] };
    const sourceBank = applyQuestionOperations(emptyQuestionBank(), [{ action: 'create', question }], new Date().toISOString(), () => 'question-original');
    browser = await chromium.launch({ headless: true, executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const sourceContext = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const source = await seedPage(sourceContext, schedule, sourceBank);
    await source.transfer.getByRole('button', { name: '复制 JSON' }).click();
    const json = await source.page.evaluate(() => navigator.clipboard.readText());
    assert.equal(JSON.parse(json).format, 'jackyun-question-transfer-v1');

    const targetContext = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const target = await seedPage(targetContext, schedule, emptyQuestionBank());
    await target.transfer.locator('input[type=file]').setInputFiles({ name: 'questions.json', mimeType: 'application/json', buffer: Buffer.from(json) });
    await target.transfer.getByRole('button', { name: '导入', exact: true }).click();
    await target.page.getByText(/预览：新增 1 题，修改 0 题/).waitFor();
    await target.page.getByRole('button', { name: '应用预览中的变更' }).click();
    await target.page.getByText('已保存 1 项题目变更。').waitFor();
    await target.page.waitForFunction(async () => {
      const db = await new Promise(resolveDb => { const req = indexedDB.open('jackyun-sync-v2:guest', 4); req.onsuccess = () => resolveDb(req.result); });
      const row = await new Promise(resolveRow => { const req = db.transaction('documents').objectStore('documents').get('jackyun_schedule_questions_v1'); req.onsuccess = () => resolveRow(req.result); });
      db.close();
      return row && JSON.parse(row.value).questions.some(item => item.prompt === 'Which is a vector?');
    });
    await target.page.reload({ waitUntil: 'networkidle' });
    await target.page.getByRole('navigation', { name: '日程视图' }).getByRole('button', { name: '题库', exact: true }).click();
    await target.page.getByText('Which is a vector?', { exact: true }).waitFor();
    assert.deepEqual([...source.errors, ...target.errors], []);
    console.log('Question bank portable export, empty-target import, preview and reload passed.');
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
