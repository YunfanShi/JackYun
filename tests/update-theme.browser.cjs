const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const dir = mkdtempSync(join(tmpdir(), 'jackyun-update-ui-'));
const secret = randomBytes(32).toString('hex');
const portal = join(root, 'src-tauri/resources/portal');
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({ completed: true, termsAccepted: true }));
const server = spawn(join(root, 'src-tauri/resources/runtime/node'), ['--require', './desktop-guard.cjs', './server.js'], {
  cwd: portal,
  env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '45847', NODE_ENV: 'production', JACKYUN_DESKTOP_SECRET: secret, JACKYUN_DESKTOP_DATA_DIR: dir, NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
(async () => {
  let browser;
  try {
    await new Promise((resolveReady, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('server timed out')), 20000);
      server.stdout.on('data', chunk => { output += chunk; if (output.includes('JACKYUN_DESKTOP_READY')) { clearTimeout(timer); resolveReady(); } });
      server.on('exit', code => { clearTimeout(timer); reject(new Error('server exited ' + code)); });
    });
    browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:45847/__desktop_bootstrap?token=${secret}&next=/update`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      document.cookie = 'jackyun_language=en; path=/';
      window.dispatchEvent(new CustomEvent('jackyun-language-change', { detail: { language: 'en' } }));
    });
    await page.getByRole('heading', { name: /Every update/ }).waitFor({ timeout: 30000 });
    const title = page.getByRole('heading', { name: /Every update/ });
    const surface = title.locator('xpath=ancestor::div[contains(@class,"min-h-full")]').first();
    const values = [];
    for (const theme of ['light', 'gray', 'dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const result = await surface.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, foreground: getComputedStyle(el).color }));
      const expected = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.backgroundColor = 'var(--background)';
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      assert.equal(result.background, expected);
      values.push(result.background);
    }
    assert.equal(new Set(values).size, 3);
    console.log('Update page English heading and three theme backgrounds verified.', values);
  } finally {
    if (browser) await browser.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
