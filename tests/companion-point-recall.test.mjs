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
const items=[{slot:1,code:'B10-2',cueId:'one',ratedGrade:2,markingPoints:['I','amplitude','条件']}];
const parse=text=>JSON.parse(runInNewContext(parser+'\nJSON.stringify(parseBatchRatingsFromText(input,items))',{input:text,items,pendingCueSkips:new Set()}));
test('yellow is different from red and no evidence is invented for old M- tags',()=>{
 const [r]=parse('提示后自己答出了第二点。第三点仍不会。[[JY: B10-2=C|M+1|M~2|M-3]]');
 assert.deepEqual(r.pointRecall,{total:3,independent:[1],hinted:[2],missed:[3]});
 assert.equal(r.retest,false);
 const [old]=parse('[[JY: B10-2=C|M+1|M-2,3]]');assert.equal(old.pointRecall,undefined);
 const [all]=parse('[[JY: B10-2=A|M+1,2,3|M~0|M-0]]');assert.equal(all.grade,4);assert.equal(all.pointRecall.hinted.length,0);
 const [hint]=parse('[[JY_CORRECT: B10-2=A|M+1|M~2,3|M-0]]');assert.equal(hint.grade,2);assert.equal(hint.correction,true);
});
test('yellow-only short verification is different from missing knowledge; same grade correction replaces one record',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jy-triad-'));const db=require('../src/learning-db.cjs').openLearningDb(dir);
 try {
  const cue=db.createCue({subjectName:'Physics',prompt:'Spherical waves',answer:'I and A',markingPoints:['I','A','conditions']});
  const red={total:3,independent:[1],hinted:[2],missed:[3]};
  const yellow={total:3,independent:[1],hinted:[2,3],missed:[]};
  const first=db.recordCueReview({cueId:cue.id,grade:2,pointRecall:red});
  assert.equal(first.cue.intervalDays,1);assert.deepEqual(first.review.pointRecall,red);
  const corrected=db.correctLatestCueReview(cue.id,2,2,yellow);
  assert.equal(corrected.review.id,first.review.id);assert.equal(corrected.cue.intervalDays,2);assert.equal(corrected.cue.fsrsReps,first.cue.fsrsReps);
  assert.deepEqual(db.listCueReviews(cue.id)[0].pointRecall,yellow);assert.equal(db.listCueReviews(cue.id).length,1);
  assert.equal(db.getCueLearningAnalytics({}).overview.weak,1);
 } finally{db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
