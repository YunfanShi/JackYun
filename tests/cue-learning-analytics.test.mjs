import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {buildCueLearningAnalytics}=require('../src/cue-learning-analytics.cjs');
const {isCueDueOnDate,localDateKey,openLearningDb}=require('../src/learning-db.cjs');
const today='2026-12-28';
function addDays(d,n){const x=new Date(d+'T12:00:00');x.setDate(x.getDate()+n);return localDateKey(x);}
const cues=[
 {id:'a',subjectName:'Physics',unit:'Waves',prompt:'Interference',nextReviewDate:today,avgFocusSeconds:120,focusSamples:3},
 {id:'b',subjectName:'Physics',unit:'Waves',prompt:'Diffraction',nextReviewDate:today},
 {id:'c',subjectName:'Pure Math',unit:'Trigonometry',prompt:'Period',nextReviewDate:today},
 {id:'d',subjectName:'Pure Math',unit:'Algebra',prompt:'Square',nextReviewDate:today,reviewSkippedOn:today},
 {id:'e',subjectName:'Physics',unit:'Waves',prompt:'Unknown',nextReviewDate:today},
 {id:'f',subjectName:'Physics',unit:'Waves',prompt:'Archived',reviewSuspended:true},
 {id:'g',subjectName:'Physics',unit:'Waves',prompt:'Hinted',nextReviewDate:today},
];
const r=(cueId,date,grade,extra={})=>({id:cueId+date+String(grade),cueId,reviewedAt:date+'T10:00:00',fsrsGrade:grade,status:grade>=3?'stable':'unclear',...extra});
const reviews=[
 r('a','2026-12-20',1),r('a','2026-12-23',4,{recallMode:'independent',focusSeconds:120}),
 r('b','2026-12-27',1),{...r('b','2026-12-27',4),reviewedAt:'2026-12-27T11:00:00'},r('b',today,4,{practiceOnly:true}),
 r('c','2026-12-16',4),r('c','2026-12-28',1),
 r('g','2026-12-26',1),r('g','2026-12-28',4,{recallMode:'hinted'}),
];
const exams=[{subject:'纯数',title:'P1',examDate:'2027-01-08'}];
const calc=(options={})=>buildCueLearningAnalytics({cues,reviews,exams,today,isDue:isCueDueOnDate,localDateKey,addDays,options});

test('mastery and repair distinguish explicit independence, prompted, same-day changes and practice',()=>{
 const a=calc();
 assert.equal(a.overview.total,7);assert.equal(a.overview.suspended,1);
 assert.equal(a.overview.independent,1);
 assert.equal(a.overview.weak,3);
 assert.equal(a.overview.unreviewed,2);
 assert.equal(a.overview.deferred,1);
 assert.equal(a.overview.due,5);
 assert.equal(a.repair.weekCount,1);assert.equal(a.repair.currentCount,1);
 assert.equal(a.repair.items[0].cueId,'a');assert.equal(a.repair.items[0].confidence,'independent');
 assert.equal(a.weekly.current.regressed,1);
 assert.equal(a.masteryMap.find(s=>s.subject==='Physics').units[0].weak,2);
});

test('mode, chapter, budget and original plan constraint affect the actual queue without edits',()=>{
 const weak=calc({mode:'weak',budget:15});
 assert.deepEqual(new Set(weak.plan.selectedIds),new Set(['b','c','g']));
 assert.equal(weak.plan.selectedIds.includes('d'),false);
 assert.equal(weak.plan.selectedIds.includes('f'),false);
 const exam=calc({mode:'exam',budget:15});
 assert.equal(exam.plan.selectedIds[0],'c');assert.equal(exam.plan.nearestExam.title,'P1');
 const quick=calc({mode:'quick',subject:'Physics',unit:'Waves',budget:15});
 assert.ok(quick.plan.selectedIds.every(id=>['a','b','e','g'].includes(id)));
 assert.ok(quick.plan.estimatedMinutes<=15);assert.equal(quick.plan.calibratedCount,1);
 assert.ok(quick.plan.forecast.low<=quick.plan.forecast.minutes&&quick.plan.forecast.high>=quick.plan.forecast.minutes);
 const continuation=calc({mode:'feynman',planIds:['a','d','f'],budget:15});
 assert.deepEqual(continuation.plan.selectedIds,['a']);
 assert.equal(calc({planIds:[]}).plan.selectedCount,0);
});

test('SQLite integration returns canonical due count and does not mutate card or review history',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jy-analytics-'));const db=openLearningDb(dir);
 try {
  const card=db.createCue({subjectName:'Physics',unit:'Waves',prompt:'Interference?',answer:'Example'});
  const before=db.getCue(card.id);
  const a=db.getCueLearningAnalytics({mode:'quick',budget:15});
  assert.equal(a.overview.due,db.queryCues({dueOnly:true}).total);
  assert.deepEqual(a.plan.selectedIds,[card.id]);assert.deepEqual(db.getCue(card.id),before);assert.equal(db.listCueReviews(card.id).length,0);
 }finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
