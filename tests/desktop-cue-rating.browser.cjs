const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const root = resolve(__dirname, '..');
const { chromium } = require(join(root, 'website/jackyun-portal/node_modules/playwright'));
const secret = randomBytes(32).toString('hex'), dir = mkdtempSync(join(tmpdir(), 'jackyun-ui-'));
writeFileSync(join(dir, 'onboarding-state.json'), JSON.stringify({completed:true,termsAccepted:true}));
const server = spawn(root+'/src-tauri/resources/runtime/node', ['--require',root+'/src-tauri/resources/portal/desktop-guard.cjs',root+'/src-tauri/resources/portal/server.js'], { cwd: root+'/src-tauri/resources/portal', env: {...process.env, HOSTNAME:'127.0.0.1', PORT:'45825', NODE_ENV:'production', JACKYUN_DESKTOP_SECRET:secret, JACKYUN_DESKTOP_DATA_DIR:dir, NEXT_PUBLIC_SUPABASE_URL:'https://offline.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY:'desktop-preview'}, stdio:['ignore','pipe','pipe'] });
(async()=>{ let browser, page; try {
  await new Promise((resolve,reject)=>{let text=''; const timer=setTimeout(()=>reject(Error('server timeout')),15000);server.stdout.on('data',x=>{text+=x;if(text.includes('JACKYUN_DESKTOP_READY')){clearTimeout(timer);resolve()}});server.on('exit',()=>reject(Error('server exited')))});
  browser=await chromium.launch({headless:true,executablePath: process.env.JACKYUN_BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-sandbox']});
  const context=await browser.newContext(); await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true })); page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:45825/__desktop_bootstrap?token='+secret,{waitUntil:'domcontentloaded'});
  let requests = 0;
  await page.route('**/api/llm-proxy', route => {
    requests++;
    const request = route.request().postDataJSON();
    const details = JSON.parse(request.messages[1].content);
    const result = { cues: details.cues.map(c => ({ id: c.id, difficulty: 'medium', reason: '根据题干及历史评估' })), daily: { batchLimit: 1, reason: '从少量开始' } };
    return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(result) } }] } });
  });
  await page.goto('http://127.0.0.1:45825/schedule', {waitUntil:'networkidle'});
  const {createEmptyScheduleState}=await import(pathToFileURL(join(root, 'website/jackyun-portal/src/lib/learning/schedule-control.ts')).href);
  const seed=createEmptyScheduleState(); seed.settings.tutorialSeenVersion=1; const now=new Date().toISOString();
  seed.cues=[{id:'test-cue-1',subjectId:'math',subjectName:'数学',unit:'函数',subsection:'',type:'definition',prompt:'测试图片的函数定义',answer:'每个输入对应唯一输出',markingPoints:[],intervalDays:0,easeFactor:2.5,streak:0,createdAt:now,updatedAt:now,status:'unclear'}];
  await page.evaluate(async seed=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('jackyun-sync-v2:guest',4);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});await new Promise((resolve,reject)=>{const tx=db.transaction('documents','readwrite');tx.objectStore('documents').put({key:'jackyun_schedule_control_v1',value:JSON.stringify(seed),updatedAt:Date.now()});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close()},seed);
  await page.goto('http://127.0.0.1:45825/schedule', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /学习记录/ }).first().click();
  await page.getByRole('button', { name: /AI 辅助复习/ }).click();
  const dialog = page.getByRole('dialog', { name: 'CUE 评级进度' });
  await dialog.waitFor();
  if (requests !== 0) throw Error('Desktop triggered background rating without user action');
  if (await dialog.getByText(/需登录|登录后可以/).count()) throw Error('Desktop still requires login for local rating');
  await dialog.getByRole('button', { name: '继续评级' }).click();
  await dialog.getByText(/已评级/).first().waitFor();
  await page.waitForFunction(() => {
    const dialog = document.querySelector('dialog[open]');
    return dialog && /总计 1.*已评级 1/.test(dialog.innerText);
  }, null, { timeout: 15000 });
  if (!requests) throw Error('Local AI rating did not run while browser reported offline');
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /学习记录/ }).first().click();
  await page.getByRole('button', { name: /AI 辅助复习/ }).click();
  await page.waitForFunction(() => /总计 1.*已评级 1/.test(document.querySelector('dialog[open]')?.innerText || ''), null, { timeout: 15000 });
  console.log(JSON.stringify({ localRatingWhileOffline: true, manualStart: true, persisted: true, pageErrors: errors }));
  if (errors.length) process.exitCode = 1;
 } catch(e) { console.error(e.message); if(page) console.error((await page.locator('body').innerText()).slice(0,3500)); process.exitCode=1; }
 finally { if(browser) await browser.close(); server.kill(); rmSync(dir,{recursive:true,force:true}); }
})();
