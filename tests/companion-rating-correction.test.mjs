import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
const require=createRequire(import.meta.url);
const source=fs.readFileSync(new URL('../overlays/companion-extension/content.js',import.meta.url),'utf8');
const parser=source.slice(source.indexOf('  function parseBatchRatingsFromText('),source.indexOf('  function parseCueEditProposalsFromText('));
const items=[{slot:1,code:'B10-1',cueId:'one',ratedGrade:2,markingPoints:['v','tension','wavelength']},{slot:2,code:'B10-2',cueId:'two'}];
const parse=text=>JSON.parse(runInNewContext(parser+'\nJSON.stringify(parseBatchRatingsFromText(input,items))',{input:text,items,pendingCueSkips:new Set()}));
test('reported screenshot: explicit AI correction to A is parsed and clears previous misses',()=>{
 const [r]=parse('已修正本次评价：B10-1 为 A，独立全对，无提示，全部采分点通过。\n[[JY: B10-1=A|M+1,2,3]]');
 assert.equal(r.grade,4);assert.equal(r.correction,true);assert.equal(r.retest,false);assert.deepEqual(r.hitPoints,[1,2,3]);
});
test('actual teaching retest is not a correction, dedicated correction tag works',()=>{
 const [r]=parse('此次 A 属于教学后复测。\n[[JY: B10-1=A|M+1,2,3]]');
 assert.equal(r.correction,false);assert.equal(r.retest,true);
 const [c]=parse('[[JY_CORRECT: B10-1 = A|M+1,2,3]]');assert.equal(c.correction,true);
 assert.equal(parse('[[JY: B99-1=A]]').length,0);
 assert.equal(parse('[[JY: B10-1=A]]\n[[JY: B10-2=B]]').length,2);
});
test('direct SQLite correction updates original record, does not inflate review counts or FSRS reps',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jy-correct-'));const db=require('../src/learning-db.cjs').openLearningDb(dir);
 try {
  const c=db.createCue({subjectName:'Physics',prompt:'Wavelength?',answer:'v/f'});
  const before=db.recordCueReview({cueId:c.id,grade:2});
  const fixed=db.correctLatestCueReview(c.id,4,2);
  assert.equal(fixed.review.id,before.review.id);assert.equal(fixed.review.fsrsGrade,4);
  assert.equal(fixed.cue.fsrsReps,before.cue.fsrsReps);assert.equal(db.listCueReviews(c.id).length,1);
  assert.equal(db.correctLatestCueReview(c.id,4,2).review.id,before.review.id);
  assert.throws(()=>db.correctLatestCueReview(c.id,1,2),/评分已变化/);
 } finally {db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
