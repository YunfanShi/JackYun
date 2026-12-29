import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const model = require('../android/app/src/main/assets/www/offline-model.js');
const html = fs.readFileSync(new URL('../android/app/src/main/assets/www/offline.html', import.meta.url), 'utf8');
const script = [...html.matchAll(/<script(?: [^>]+)?>([\s\S]*?)<\/script>/g)].at(-1)[1];

test('bundled offline UI consumes pack, preserves correct task status and grades only a revealed card', () => {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, {
      textContent:'', innerHTML:'', value:'', style:{}, className:'',
      classList:{ add(){}, remove(){}, toggle(){} }, setAttribute(){}, addEventListener(){}
    });
    return elements.get(id);
  };
  let outbox = '';
  const stored = new Map();
  const timerCalls=[];
  const rawPack = JSON.stringify({
    today: model.localDate(), packedAt: new Date().toISOString(),
    cues: [{id:'one',subjectName:'Math',prompt:'First',answer:'Answer 1',isDue:true},{id:'two',subjectName:'Math',prompt:'Second',answer:'Answer 2',isDue:true},{id:'later',subjectName:'Math',prompt:'Later',isDue:false}],
    tasks:[{id:'existing',title:'Test task',status:'todo'}],
    examTracks:[{title:'Exam',examDate:'2099-01-01'}],
    notes:[{filename:'Study.md',title:'Study',content:'# Study',revision:'base',updatedAt:'2026-12-27T00:00:00Z'}],
    handoff:{kind:'cue',targetId:'later',source:'desktop',label:'Continue later'},
    timetable:{all:[{dayOfWeek:0,subject:'Sunday class',startTime:'09:00',endTime:'10:00'}]}
  });
  const bridge = { loadOfflinePack:()=>rawPack, loadOfflineOutbox:()=>outbox, saveOfflineOutbox:s=>{outbox=s;return true}, getPlatformInfo:()=>'{}', scheduleOfflineFocus:d=>timerCalls.push(['schedule',d]), cancelOfflineFocus:()=>timerCalls.push(['cancel']), completeOfflineFocus:d=>timerCalls.push(['complete',d]) };
  const context = vm.createContext({
    window:{JackYunOffline:model,JackYunAndroid:bridge,confirm:()=>true},
    document:{getElementById:get,querySelector:()=>get('main'),addEventListener(){},hidden:false},
    localStorage:{getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)}, TextEncoder, setInterval(){}, setTimeout(){}, clearTimeout(){}, Date
  });
  vm.runInContext(script,context);
  assert.equal(get('kpiCues').textContent,2);
  vm.runInContext("switchTab('cue'); gradeCue('easy')",context);
  assert.equal(outbox,'');
  assert.match(get('cueDeckEl').innerHTML,/First/);
  vm.runInContext("skipCueToday();renderCueView()", context);
  assert.equal(outbox,'');
  assert.match(get('cueDeckEl').innerHTML,/Second/);
  assert.match(get('reviewSessionMeta').textContent,/本机暂缓 1 张/);
  vm.runInContext("restoreLastSkippedCue()", context);
  assert.match(get('cueDeckEl').innerHTML,/First/);
  assert.equal(outbox,'');
  vm.runInContext("revealCueAnswer(); gradeCue('easy')", context);
  assert.equal(JSON.parse(outbox).reviews[0].cueId,'one');
  assert.match(get('cueDeckEl').innerHTML,/Second/);
  assert.equal(get('kpiCues').textContent,1);
  vm.runInContext('toggleTask(0); toggleTask(0)',context);
  assert.equal(JSON.parse(outbox).taskUpdates.length,1);
  assert.equal(JSON.parse(outbox).taskUpdates[0].status,'todo');
  get('newTaskInput').value = 'New task';
  vm.runInContext('addOfflineTask();toggleTask(1)',context);
  assert.equal(JSON.parse(outbox).newTasks[0].completed,true);
  vm.runInContext("selectedDay=0;renderScheduleView()", context);
  assert.match(get('examListEl').innerHTML,/Exam/);
  assert.match(get('timetableListEl').innerHTML,/Sunday class/);
  // Network callbacks do not replace the current page or erase the local queue.
  vm.runInContext("window.__JACKYUN_SYNC_DONE__({ok:false,message:'Offline'})",context);
  assert.equal(get('kpiCues').textContent,1);
  assert.match(get('cueDeckEl').innerHTML,/Second/);
  vm.runInContext("switchTab('notes');openNote('Study.md')",context);
  assert.equal(get('noteEditor').value,'# Study');
  get('noteEditor').value = '# Study\nappend';
  vm.runInContext('persistNoteDraft();handoffNote()',context);
  assert.equal(JSON.parse(outbox).noteUpdates[0].baseRevision,'base');
  assert.equal(JSON.parse(outbox).noteUpdates[0].content,'# Study\nappend');
  assert.equal(JSON.parse(outbox).handoffs[0].targetId,'Study.md');
  get('newNoteName').value='New note';
  vm.runInContext('createOfflineNote()',context);
  assert.equal(JSON.parse(outbox).noteUpdates.length,2);
  assert.match(get('noteEditor').value,/New note/);
  vm.runInContext('resumeHandoff()',context);
  assert.match(get('cueDeckEl').innerHTML,/Later/);
  vm.runInContext("switchTab('mac')",context);
  assert.match(get('pendingOpsList').innerHTML,/Study.md/);
  const original=JSON.parse(outbox);
  vm.runInContext("discardPending('reviews',outbox.reviews[0].opId)",context);
  assert.equal(JSON.parse(outbox).reviews.length,0);
  assert.deepEqual(JSON.parse(outbox).noteUpdates,original.noteUpdates);
  vm.runInContext("setTimerMinutes(15);toggleTimer();toggleTimer();toggleTimer()",context);
  assert.deepEqual(timerCalls.map(x=>x[0]),['cancel','schedule','cancel','schedule']);
  vm.runInContext("timer.deadline=Date.now()-500;renderTimer();renderTimer()",context);
  assert.equal(timerCalls.filter(x=>x[0]==='complete').length,1);
  // A corrupt persisted queue must never be silently replaced by an empty queue.
  outbox = '{"readError":true}';
  vm.runInContext('loadLocalData();toggleTask(0);revealCueAnswer();gradeCue("easy")',context);
  assert.equal(outbox,'{"readError":true}');
});

test('daily review cap, task filters and cross-content search are local and do not expose answer text', () => {
  const date = model.localDate();
  const pack = model.normalizePack({
    today: date, cues: Array.from({length:40},(_,i)=>({id:'cue'+i,prompt:'Concept '+i,answer:'hidden answer',isDue:true})),
    tasks:[{id:'t1',title:'Math practice',dueDate:date,status:'todo'},{id:'t2',title:'Future',dueDate:'2099-01-01',status:'todo'},{id:'t3',title:'Finished',status:'done'}],
    notes:[{filename:'math.md',title:'Math notes',content:'Hello'}]
  });
  const outbox=model.normalizeOutbox({reviews:[{cueId:'cue0',reviewedAt:new Date().toISOString()}]});
  const session=model.dailySession(pack,outbox,10);
  assert.equal(session.completed,1);
  assert.equal(session.totalDue,39);
  assert.equal(session.cards.length,9);
  assert.equal(model.dailySession(pack,outbox,1).cards.length,0);
  assert.deepEqual(model.filterTasks(pack.tasks,'today',date).map(x=>x.index),[0]);
  assert.deepEqual(model.filterTasks(pack.tasks,'upcoming',date).map(x=>x.index),[1]);
  assert.deepEqual(model.filterTasks(pack.tasks,'completed',date).map(x=>x.index),[2]);
  assert.deepEqual(model.search(pack,outbox,'Math').map(x=>x.kind),['note','task']);
  assert.equal(model.search(pack,outbox,'hidden answer').length,0);
});

test('pending record center reports failures without exposing note bodies and skips permanent-failure retry loops', () => {
  const pack=model.normalizePack({cues:[{id:'c1',prompt:'A'}],tasks:[{id:'offline-task:new',title:'Already created'}]});
  const outbox=model.normalizeOutbox({reviews:[{opId:'r',cueId:'c1'}],newTasks:[{opId:'new',title:'Already created'}],noteUpdates:[{opId:'n',filename:'Private.md',content:'PRIVATE CONTENT'}]});
  const issues=[{kind:'reviews',opId:'r',code:'cue-missing'},{kind:'newTasks',opId:'new',code:'task-status-conflict'}];
  const pending=model.pendingOperations(pack,outbox,issues);
  assert.equal(pending.length,3);
  assert.equal(pending[0].code,'cue-missing');
  assert.ok(!JSON.stringify(pending).includes('PRIVATE CONTENT'));
  assert.equal(model.mergedTasks(pack,outbox).length,1);
  assert.equal(model.shouldAutoRetry(pending),true);
  assert.equal(model.shouldAutoRetry(pending.filter(r=>r.code)),false);
});
