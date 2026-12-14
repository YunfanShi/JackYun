const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('../website/jackyun-portal/node_modules/playwright');
const { openLearningDb, localDateKey } = require('../src/learning-db.cjs');
const dataDir = mkdtempSync(join(tmpdir(), 'jackyun-reminders-'));
writeFileSync(join(dataDir,'onboarding-state.json'), JSON.stringify({completed:true,termsAccepted:true}));
const db = openLearningDb(dataDir);
const today = localDateKey();
const yesterday = localDateKey(new Date(Date.now() - 86400000));
db.createManualTasks([{ id:'island-a',title:'今日任务甲',date:today },{ id:'island-b',title:'今日任务乙',date:today },{ id:'island-old',title:'积压任务丙',date:yesterday }]);
db.close();
const portal=join(__dirname,'../src-tauri/resources/portal');
const secret=randomBytes(32).toString('hex'); const base='http://127.0.0.1:45829';
const server=spawn(join(portal,'../runtime/node'),['--require','./desktop-guard.cjs','./server.js'],{cwd:portal,env:{...process.env,HOSTNAME:'127.0.0.1',PORT:'45829',NODE_ENV:'production',JACKYUN_DESKTOP_SECRET:secret,JACKYUN_DESKTOP_DATA_DIR:dataDir},stdio:['ignore','pipe','pipe']});
(async()=>{let browser;try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('server timeout')),15000);server.on('exit',()=>reject(Error('server exited')));server.stdout.on('data',chunk=>{if(String(chunk).includes('JACKYUN_DESKTOP_READY')){clearTimeout(timer);resolve()}})});
 browser=await chromium.launch({executablePath:process.env.JACKYUN_BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:480,height:320}});
 await context.route('**/__desktop/v1/timetable',route=>route.fulfill({json:{result:{live:{current:null,next:null,todayEntries:[],completedCount:0,todayTotal:0}}}}));
 await context.route('**/__desktop/v1/focus',route=>route.fulfill({json:{result:{status:{active:false,source:'idle'}}}}));
 await context.route('**/__desktop/v1/lan',route=>route.fulfill({json:{result:{running:false,peerCount:0,music:null}}}));
    await context.route('**/__desktop/v1/lyrics', route => route.fulfill({ json: { result: { active: false } } }));
 const page=await context.newPage();await page.clock.install();
 await page.goto(`${base}/__desktop_bootstrap?token=${secret}&next=%2Ffloat%2Ftimetable`);
 await page.getByRole('button',{name:'今日待办 · 今日任务甲'}).waitFor({timeout:15000});
 await page.clock.fastForward(7100);
 await page.getByRole('button',{name:'今日待办 · 今日任务乙'}).waitFor({timeout:5000});
 await page.clock.fastForward(7100);
 await page.getByRole('button',{name:'积压任务 · 积压任务丙'}).waitFor({timeout:5000});
 // Introduce another running activity; all reminder entries must remain reachable.
 await page.evaluate(()=>{const c=new BroadcastChannel('jackyun-indexeddb-storage');c.postMessage({owner:'guest',key:'jackyun-desktop-activity-v1:ai:test',value:JSON.stringify({label:'处理中',expiresAt:Date.now()+60000})});c.close()});
 const seen=new Set();for(let i=0;i<8;i++){const text=await page.locator('body').innerText();for(const title of ['今日任务甲','今日任务乙','积压任务丙'])if(text.includes(title))seen.add(title);await page.clock.fastForward(7100)}
 assert.equal(seen.size,3,`all tasks must rotate alongside live activity: ${[...seen]}`);
 console.log('PASS: persisted tasks and backlog rotate without opening the planner, alone and alongside a live activity');
 }catch(error){console.error(error);process.exitCode=1}finally{if(browser)await browser.close();server.kill();rmSync(dataDir,{recursive:true,force:true})}})();
