const assert = require('node:assert/strict');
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
  const context=await browser.newContext();page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:45825/__desktop_bootstrap?token='+secret,{waitUntil:'domcontentloaded'});
  let modelAvailable = false;
  let gradingFailure = null;
  await page.route('**/__desktop/v1/local-ai/wake', route => route.fulfill({
    json: { result: { ok: true, started: true } },
  }));
  await page.route('**/__desktop/v1/local-ai/discover*', route => route.fulfill({
    json: { result: { servers: modelAvailable ? [
      { online: true, port: 1234, protocol: 'openai', name: 'LM Studio', models: ['test-model'], modelDetails: [{ id: 'test-model', state: 'loaded' }] },
    ] : [] } },
  }));
  let contextSent = '';
  await page.route('**/__desktop/v1/harness', route => {
    const request = route.request().postDataJSON();
    if (request?.action !== 'agent-turn') return route.fallback();
    contextSent = String(request.systemPrompt || '');
    const payload = JSON.stringify({ type: 'done', result: { content: '当前题的关键是每个输入对应唯一输出。' } });
    return route.fulfill({ contentType: 'text/event-stream', body: `data: ${payload}\n\ndata: [DONE]\n\n` });
  });
  await page.route('**/__desktop/v1/local-ai/chat', route => {
    if (route.request().postDataJSON().stream) {
      const chunk = JSON.stringify({ choices: [{ delta: { content: '当前题的关键是每个输入对应唯一输出。' } }] });
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + chunk + '\n\ndata: [DONE]\n\n' });
    }
    if (gradingFailure) return route.fulfill({ status: 502, json: { error: { message: gradingFailure } } });
    return route.fulfill({ json: { result: { content: JSON.stringify({
      score: 90, summary: '语义对比成功', matchedQuotes: [], wrongQuotes: [], missingQuotes: [], points: [],
    }) } } });
  });
  await page.goto('http://127.0.0.1:45825/schedule', {waitUntil:'networkidle'});
  const {createEmptyScheduleState}=await import(pathToFileURL(join(root, 'website/jackyun-portal/src/lib/learning/schedule-control.ts')).href);
  const seed=createEmptyScheduleState(); seed.settings.tutorialSeenVersion=1; const now=new Date().toISOString();
  seed.cues=[{id:'test-cue-1',subjectId:'math',subjectName:'数学',unit:'函数',subsection:'',type:'definition',prompt:'测试图片的函数定义',answer:'每个输入对应唯一输出',markingPoints:[],intervalDays:0,easeFactor:2.5,streak:0,createdAt:now,updatedAt:now,status:'unclear'}];
  await page.evaluate(async seed=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('jackyun-sync-v2:guest',4);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});await new Promise((resolve,reject)=>{const tx=db.transaction('documents','readwrite');tx.objectStore('documents').put({key:'jackyun_schedule_control_v1',value:JSON.stringify(seed),updatedAt:Date.now()});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close()},seed);
  await page.goto('http://127.0.0.1:45825/schedule?view=cue&subject=math&filter=due',{waitUntil:'domcontentloaded'});
  await page.getByText('AI 快问').waitFor({timeout:10000});
  await page.getByRole('button',{name:/开始学习（已选/}).click({timeout:15000});
  await page.getByRole('button',{name:'用悬浮 AI 讲解当前 CUE'}).click();
  const widget=page.locator('[data-desktop-ai-widget]').last();
  await widget.getByPlaceholder(/输入问题或|提问或/).fill('请解释这道题');
  if (!(await widget.getByPlaceholder(/输入问题或|提问或/).evaluate(el => document.activeElement === el))) throw Error('AI input is not interactive');
  const rescanModels = widget.getByRole('button', { name: /重新扫描模型|重扫/ });
  await page.waitForFunction(() => {
    const widget = document.querySelector('[data-desktop-ai-widget]');
    return widget && !widget.querySelector('progress');
  });
  assert.equal(await widget.getByRole('option', { name: /test-model/ }).count(), 0);
  modelAvailable = true;
  await rescanModels.click();
  await widget.getByRole('option', { name: /test-model/ }).waitFor({ state: 'attached' });
  await widget.getByLabel(/选择本地或云端模型|Select AI model/).selectOption({ label: /test-model/ }).catch(async () => {
    const val = await widget.getByRole('option', { name: /test-model/ }).first().getAttribute('value');
    if (val) await widget.getByLabel(/选择本地或云端模型|Select AI model/).selectOption(val);
  });
  await widget.getByRole('button', { name: '发送', exact: true }).click();
  await widget.getByText('当前题的关键是每个输入对应唯一输出。', { exact: true }).waitFor();
  assert.match(contextSent, /测试图片的函数定义/, 'the Agent turn receives the current CUE prompt');
  await widget.getByRole('button',{name:'收起 AI 悬浮窗'}).click();
  modelAvailable = false;
  await page.getByRole('button',{name:'打开 CUE 答题卡'}).click();
  const card=page.getByRole('complementary',{name:'CUE 答题卡'});
  await card.getByLabel('CUE 我的作答').fill('每个输入对应唯一输出');
  await card.getByRole('button',{name:/写完了，AI 语义对照|重新对照答案/}).click();
  await card.getByRole('button', { name: /本机 AI 语义对比并高亮/ }).click();
  await card.getByRole('alert').getByText(/未发现可用于批改的本地模型/).waitFor();
  modelAvailable = true;
  gradingFailure = '模型加载未完成，请稍候再试。';
  await card.getByRole('button', { name: '重试本机 AI 批改' }).click();
  await card.getByRole('alert').getByText(gradingFailure, { exact: true }).waitFor();
  gradingFailure = null;
  await card.getByRole('button', { name: '重试本机 AI 批改' }).click();
  await card.getByText(/本机 AI 语义对比完成/).waitFor({timeout:15000});
  console.log(JSON.stringify({floatingInputInteractive:true,modelRescanAndReply:true,semanticCompareRetry:true,pageErrors:errors}));
  if(errors.length)process.exitCode=1;
 }catch(e){console.error(e.message);if(page) console.error((await page.locator('body').innerText()).slice(0,3500));process.exitCode=1}finally{if(browser)await browser.close();server.kill();rmSync(dir,{recursive:true,force:true})}})();
