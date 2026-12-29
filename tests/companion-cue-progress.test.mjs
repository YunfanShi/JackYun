import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {openLearningDb,localDateKey}=require('../src/learning-db.cjs');

test('canonical CUE progress counts unique reviewed cards, preserves first rating, scopes due and deferred separately',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jy-cue-progress-'));
  const db=openLearningDb(dir);
  try {
    const today=localDateKey();
    const create=(subject,prompt)=>db.createCue({subjectName:subject,prompt,answer:'Example answer'});
    const a=create('Physics','A'), b=create('Physics','B'), c=create('Math','C'), d=create('Math','D'), e=create('Math','E');
    const t=new Date(Date.now()+1000).toISOString();
    const review={id:'companion:test-review-one',cueId:a.id,grade:1,status:'unclear',note:'Forgot condition',weakPointSource:'chatgpt',reviewedAt:t};
    db.recordCueReview(review);
    db.recordCueReview(review); // lost ACK retry must not create a second review or duplicate weak point
    assert.equal(db.listCueReviews(a.id).length,1);
    assert.equal(db.getCue(a.id).weakPoints[0].missCount,1);
    assert.equal(db.queryCues({dueOnly:true}).items.some(x=>x.id===a.id),false);
    db.recordCueReview({id:'test-second',cueId:a.id,grade:4,status:'stable',reviewedAt:new Date(Date.now()+2000).toISOString()});
    db.recordCueReview({id:'test-third',cueId:b.id,grade:3,status:'stable',reviewedAt:t});
    db.updateCue(c.id,{reviewSkippedOn:today});
    db.updateCue(d.id,{reviewSuspended:true});
    const p=db.getCueProgress({today});
    assert.equal(p.total,5); assert.equal(p.reviewedToday,2);
    assert.equal(p.repeatReviewsToday,1);
    assert.deepEqual(p.firstGrades,{A:0,B:1,C:0,D:1,unknown:0});
    assert.equal(p.deferred,1);assert.equal(p.suspended,1);
    assert.equal(p.due,1);
    assert.equal(p.due,db.queryCues({dueOnly:true,today}).total);
    assert.equal(p.subjects.find(s=>s.subject==='Math').due,1);
    assert.equal(p.subjects.find(s=>s.subject==='Physics').reviewedToday,2);
    assert.equal(p.history.length,7);assert.deepEqual(p.history.at(-1),{date:today,reviewed:2});
    assert.equal(db.queryCues({dueOnly:true,subject:'Math'}).items[0].id,e.id);
  } finally {db.close();fs.rmSync(dir,{recursive:true,force:true});}
});

const cockpit=fs.readFileSync(new URL('../overlays/companion-extension/chatgpt-study-cockpit.js',import.meta.url),'utf8');
test('Companion renders actual all-library remaining counts, optional goals, and offline stale state',()=>{
  const fn=cockpit.slice(cockpit.indexOf('  function requestedCuePlan()'),cockpit.indexOf('  async function fetchStudyContext('))+cockpit.slice(cockpit.indexOf('  function masteryBar('),cockpit.indexOf('  function refreshCueProgressPanel()'));
  const context={
    document:{createElement:()=>({querySelector:()=>null,querySelectorAll:()=>[]})},
    studyContext:{checkedAt:Date.now(),dueCount:12,dueSubject:'Physics',dueCues:[{id:'1'}],cueProgress:{
      due:129,reviewedToday:12,total:916,deferred:2,overdue:22,firstGrades:{A:5,B:4,C:2,D:1},subjects:[{subject:'Physics',reviewedToday:7,due:12}],history:[{date:'2026-12-28',reviewed:12}]
    }},
    liveCueBridge:{state:null},cueSubject:'Physics',cueUnit:'',cueLearningMode:'feynman',cueTimeBudget:15,cueModeLabels:{quick:'快速回忆',feynman:'深度费曼',weak:'薄弱点专项',exam:'考前冲刺'},openAnalytics:new Set(),openMasterySubjects:new Set(),cueBatchSize:5,cueDailyGoal:10,cueDetailsOpen:false,cueLaunchBusy:false,desktopOnline:true,
    escapeHtml:s=>String(s),escapeAttr:s=>String(s)
  };
  context.studyContext.cueAnalytics={overview:{coverage:50},masteryMap:[],repair:{weekCount:2,currentCount:3,items:[]},weekly:{current:{},previous:{}},plan:{mode:'feynman',subject:'Physics',unit:'',budget:15,eligibleCount:12,selectedCount:5,estimatedMinutes:14,forecast:{low:20,high:30},calibratedCount:2,remaining:7,preview:[],selectedIds:['1','2','3','4','5']}};
  const render=()=>vm.runInNewContext(fn+'\nbuildCueProgressPanel().innerHTML',context);
  let html=render();
  assert.match(html,/>129<\/div>/);assert.match(html,/>12<\/div>/);
  assert.match(html,/已达到自定目标/);assert.match(html,/Physics · 12/);
  assert.match(html,/开始复习 · 5 张/);
  context.liveCueBridge.state={active:true,batchItems:[{cueId:'1'}]};
  html=render(); assert.doesNotMatch(html,/data-start-queue/);
  context.desktopOnline=false; html=render(); assert.match(html,/上次同步数据/);
  context.studyContext=null; html=render(); assert.match(html,/>—<\/div>/);
  assert.doesNotMatch(cockpit,/\bcueState\?\./);
});
