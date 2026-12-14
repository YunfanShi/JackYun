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
    page.on('dialog', dialog => { console.error('Dialog:', dialog.message()); void dialog.accept(); });
    await page.goto(`${base}/__desktop_bootstrap?token=${secret}&next=%2Fpractice-timer`);
    const frame = page.frameLocator('iframe[title="练习计时器"]');
    await frame.locator('#contentType').waitFor({timeout:30000});
    await frame.locator('#contentType').selectOption('pastPaper');
    await frame.getByRole('button', {name: '选择试卷并开始整卷考试 →'}).click();
    await frame.getByRole('heading', {name: '整卷考试设置'}).waitFor();
    await frame.getByRole('button', {name: '开始考试', exact: true}).click();
    await frame.locator('#workspace').waitFor({state:'visible',timeout:15000});
    await frame.locator('#used').waitFor();
    await page.waitForTimeout(1500);
    const before = await frame.locator('#used').innerText();
    const total = await frame.locator('#totalTime').innerText();
    assert.match(total, /剩余/);
    await frame.locator('#toggle').click();
    const paused = await frame.locator('#totalTime').innerText();
    await page.waitForTimeout(1200);
    assert.equal(await frame.locator('#totalTime').innerText(), paused, 'paused paper clock remains fixed');
    await frame.locator('#toggle').click();
    await frame.locator('#next').click();
    await page.waitForTimeout(1200);
    const after = await frame.locator('#used').innerText();
    assert.notEqual(before, '');
    assert.match(await frame.locator('#questionLabel').innerText(), /第 2 题/);
    assert.notEqual(after, '');
    // Switch back to Q1 and then forward to Q2 again: elapsed time & dynamic pacing stay intact
    await frame.locator('#queue button[data-question="0"]').click();
    await page.waitForTimeout(600);
    assert.match(await frame.locator('#questionLabel').innerText(), /第 1 题/);
    const q1ReturnedUsed = await frame.locator('#used').innerText();
    assert.match(q1ReturnedUsed, /已用/);
    await frame.locator('#queue button[data-question="1"]').click();
    await page.waitForTimeout(600);
    assert.match(await frame.locator('#questionLabel').innerText(), /第 2 题/);
    await frame.locator('#finish').click();
    await frame.locator('#report').waitFor({state:'visible'});
    await frame.locator('#newSession').click();
    await frame.locator('#contentType').selectOption('pastPaper');
    await frame.getByRole('button', {name: '选择试卷并开始整卷考试 →'}).click();
    await frame.getByLabel('严格模式（不能暂停）').check();
    await frame.getByRole('button', {name: '开始考试', exact: true}).click();
    await frame.locator('#workspace').waitFor({state:'visible'});
    assert.equal(await frame.locator('#toggle').isVisible(), false);
    const strictBefore = await frame.locator('#totalTime').innerText();
    await page.waitForTimeout(1500);
    assert.notEqual(await frame.locator('#totalTime').innerText(), strictBefore, 'strict clock continues');
    console.log('PASS: selecting past paper opens presets, starts original per-question timer and shows remaining paper time');
  } finally {
    if (browser) await browser.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = new Promise(resolve => server.once('exit', resolve));
      server.kill(); await exited;
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
