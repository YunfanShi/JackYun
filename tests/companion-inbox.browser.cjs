const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('../website/jackyun-portal/node_modules/playwright');

const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-inbox-ui-'));
const portal = join(__dirname, '../src-tauri/resources/portal');
const secret = randomBytes(32).toString('hex');
const base = 'http://127.0.0.1:45831';
const api = `${base}/__desktop/v1/companion-inbox`;
const img = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==' };
writeFileSync(join(dataDir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));

async function start() {
  const server = spawn(join(portal, '../runtime/node'), ['--require', './desktop-guard.cjs', './server.js'], {
    cwd: portal, env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '45831', NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { server.kill(); reject(Error('Desktop readiness timed out')); }, 15000);
    server.once('exit', () => { clearTimeout(timer); reject(Error('Desktop server exited before ready')); });
    let output = '';
    server.stdout.on('data', data => {
      output += data;
      if (output.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timer); resolve(); }
    });
    server.stderr.on('data', data => process.stderr.write(data));
  });
  return server;
}

(async () => {
  let browser, server;
  try {
    server = await start();
    browser = await chromium.launch({ executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${base}/__desktop_bootstrap?token=${secret}&next=%2Fstudy%2Finbox`);
    await page.getByRole('heading', { name: '资料收件箱', exact: true }).waitFor();
    await page.getByRole('button', { name: '配对 Companion' }).click();
    const pairing = page.getByLabel('将配对密钥粘贴到 Companion。');
    await pairing.waitFor();
    const key = await pairing.inputValue();
    const clip = { id: randomUUID(), title: '网页题目 A', url: 'https://example.org/study', selection: '练习记录', image: img };
    for (let i = 0; i < 2; i++) {
      const ack = await fetch(`${api}/clips`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JackYun-Pairing': key, Origin: `chrome-extension://${'a'.repeat(32)}` }, body: JSON.stringify(clip),
      });
      assert.equal(ack.status, 200);
      assert.equal((await ack.json()).id, clip.id);
    }
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await page.getByRole('button', { name: /网页题目 A/ }).click();
    await page.getByRole('img', { name: '剪藏图片' }).waitFor();
    assert.equal(await page.getByRole('link', { name: clip.url }).getAttribute('href'), clip.url);
    await page.getByRole('button', { name: '创建任务', exact: true }).click();
    await page.getByText(/任务已保存到任务安排的?收件箱/).waitFor();
    const terminated = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGKILL'); await terminated;
    server = await start();
    await page.reload();
    await page.getByRole('button', { name: /网页题目 A/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /网页题目 A/ }).count(), 1);
    const taskResponse = await context.request.post(`${base}/__desktop/v1/sql`, { data: { action: 'task-list', scopeBucket: 'inbox' } });
    assert.equal(taskResponse.status(), 200);
    assert.equal((await taskResponse.json()).result.tasks.filter(task => task.title === clip.title).length, 1);
    console.log('PASS: paired clip with image, Desktop Inbox task creation and data recovery after sidecar restart');
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = new Promise(resolve => server.once('exit', resolve));
      server.kill(); await exited;
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
