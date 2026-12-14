const { chromium } = require('../website/jackyun-portal/node_modules/playwright');
const http = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const html = readFileSync(join(__dirname, '../overlays/desktop-vocab.html'));
const server = http.createServer((req, res) => {
  if (req.url === '/Vocab.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); }
  else { res.writeHead(404); res.end(); }
});
(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.route('**/*', route => {
      if (route.request().url().startsWith('http://127.0.0.1:')) return route.continue();
      return route.abort();
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/Vocab.html`, { waitUntil: 'load' });
    await page.evaluate(() => app.openImportModal());
    await page.locator('#import-area').fill('[{"word":"kinetic","meaning":"运动的"},{"word":"kinetic","meaning":"运动的"}]');
    await page.evaluate(() => app.doImport());
    assert.match(await page.locator('#import-status').innerText(), /已导入 1 条，跳过 1 条/);
    await page.reload();
    const words = await page.evaluate(() => JSON.parse(localStorage.getItem('LexiFlowPro_Merged_V2')).words);
    assert.equal(words.filter(row => row.word === 'kinetic').length, 1);
    await page.evaluate(() => app.openImportModal());
    await page.locator('#import-area').fill('[{"word":"valid","meaning":"有效"},{"word":"invalid"}]');
    await page.evaluate(() => app.doImport());
    assert.match(await page.locator('#import-status').innerText(), /第 2 条/);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('LexiFlowPro_Merged_V2')).words.some(row => row.word === 'valid')), false);
    console.log('Vocabulary import validates before writing, skips duplicates and survives reload.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
