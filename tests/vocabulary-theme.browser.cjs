const { chromium } = require('../website/jackyun-portal/node_modules/playwright');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');

const root = join(__dirname, '..');
const files = {
  '/Vocab.html': ['text/html', 'overlays/desktop-vocab.html'],
  '/vocab-utilities.css': ['text/css', 'overlays/desktop-vocab-utilities.css'],
  '/jackyun-theme.js': ['application/javascript', 'overlays/desktop-legacy-theme.js'],
  '/jackyun-theme.css': ['text/css', 'website/jackyun-portal/public/jackyun-theme.css'],
  '/shared/site-dialog.js': ['application/javascript', 'website/jackyun-portal/public/shared/site-dialog.js'],
  '/fonts/material-icons-round.woff2': ['font/woff2', 'website/jackyun-portal/public/fonts/material-icons-round.woff2'],
  '/shared/bilingual-bridge.js': ['application/javascript', 'overlays/desktop-bilingual-engine.js'],
};
const server = createServer((req, res) => {
  const resource = files[req.url];
  if (resource) {
    res.writeHead(200, { 'Content-Type': resource[0] });
    res.end(readFileSync(join(root, resource[1])));
  } else if (req.url === '/parent') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html data-theme="light"><body><iframe src="/Vocab.html"></iframe></body></html>');
  } else { res.writeHead(404); res.end(); }
});

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    await page.goto(origin + '/parent');
    const frame = page.frameLocator('iframe');
    await frame.locator('#view-dashboard').waitFor({ state: 'visible' });
    const body = frame.locator('body');
    const html = frame.locator('html');

    // A stored old page-specific dark setting must not override the desktop's light theme.
    await frame.locator('#theme-icon').waitFor();
    await frame.locator('html').evaluate(() => {
      const db = JSON.parse(localStorage.getItem('LexiFlowPro_Merged_V2'));
      db.settings.theme = 'dark';
      localStorage.setItem('LexiFlowPro_Merged_V2', JSON.stringify(db));
      location.reload();
    });
    await page.waitForTimeout(400);
    assert.equal(await html.getAttribute('data-jy-theme'), 'light');
    assert.equal(await html.evaluate(el => el.classList.contains('dark')), false);
    assert.equal(await body.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
    assert.equal(await frame.locator('nav').evaluate(el => getComputedStyle(el).display), 'flex');

    for (const theme of ['gray', 'dark', 'light']) {
      await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        document.querySelector('iframe').contentWindow.postMessage({ type: 'jackyun-theme', theme }, location.origin);
      }, theme);
      await page.waitForFunction(theme => document.querySelector('iframe').contentDocument.documentElement.dataset.jyTheme === theme, theme);
      assert.equal(await html.evaluate(el => el.classList.contains('dark')), theme !== 'light');
      const expected = theme === 'light' ? 'rgb(255, 255, 255)' : theme === 'gray' ? 'rgb(32, 33, 36)' : 'rgb(0, 0, 0)';
      await page.waitForFunction(expected => getComputedStyle(document.querySelector('iframe').contentDocument.body).backgroundColor === expected, expected);
      assert.equal(await body.evaluate(el => getComputedStyle(el).backgroundColor), expected);
    }
    await frame.locator('#theme-icon').evaluate(async el => {
      await document.fonts.load('24px "Material Icons Round"');
      if (!document.fonts.check('24px "Material Icons Round"')) throw new Error('Offline icon font did not load');
    });
    await frame.locator('#theme-icon').click();
    assert.equal(await html.getAttribute('data-jy-theme'), 'gray');
    assert.equal(await html.evaluate(() => localStorage.getItem('jackyun_theme')), 'gray');

    await frame.locator('html').evaluate(() => window.__jackyunLanguage('en'));
    await frame.getByText('My Vocabulary', { exact: true }).waitFor({ state: 'attached' });
    await frame.locator('html').evaluate(() => app.openImportModal());
    await frame.getByRole('button', { name: 'Copy AI Prompt' }).waitFor();
    await frame.locator('#import-area').fill('[{"word":"gravity","meaning":"重力"}]');
    await frame.locator('html').evaluate(() => app.doImport());
    await frame.getByRole('status').getByText('Imported 1 words; skipped 0 duplicates.').waitFor();
    await frame.locator('html').evaluate(() => window.__jackyunLanguage('zh'));
    await frame.getByRole('button', { name: '复制 AI 提示词' }).waitFor();
    console.log('Offline vocabulary layout, three themes and vocabulary transfer language switching verified.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
