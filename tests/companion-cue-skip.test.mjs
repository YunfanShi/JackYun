import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const require = createRequire(import.meta.url);

test('Companion daily deferral is persisted, blocks stray grades, and can be restored without review history changes', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-cue-skip-'));
  process.env.JACKYUN_DATA_DIR = temp;
  process.env.JACKYUN_DESKTOP_DATA_DIR = temp;
  const { openLearningDb, localDateKey } = require('../src/learning-db.cjs');
  const { handleCompanionCueQuiz } = require('../src/companion-cue-quiz.cjs');
  const db = openLearningDb(temp);
  const call = (endpoint, body, method = 'POST') => {
    const request = new EventEmitter();
    request.method = method; request.headers = {};
    let status, data;
    const response = {writeHead(code) {status=code;}, end(raw) {data=JSON.parse(raw);}};
    handleCompanionCueQuiz(request,response,new URL('http://localhost/__desktop/v1/companion/cue-quiz/'+endpoint));
    if (method === 'POST') {request.emit('data',Buffer.from(JSON.stringify(body)));request.emit('end');}
    return {status,...data};
  };
  try {
    const c = db.createCue({subjectName:'Physics',prompt:'What is a scalar?',answer:'Magnitude only'});
    const other = db.createCue({subjectName:'Physics',prompt:'What is a vector?',answer:'Magnitude and direction'});
    const before = db.getCue(c.id);
    const batchItems=[{slot:1,code:'S1-1',cueId:c.id},{slot:2,code:'S1-2',cueId:other.id}];
    assert.equal(call('sync-state',{active:true,sessionMode:'ai-batch',batchItems}).ok,true);
    assert.equal(call('command',{type:'batch-skip',cueId:c.id,code:'S0-1'}).status,409);
    const skip = call('command',{type:'batch-skip',cueId:c.id,code:'S1-1'});
    assert.equal(skip.ok,true);
    assert.equal(skip.sessionMeta.batchItems[0].skipped,true);
    assert.equal(db.getCue(c.id).reviewSkippedOn,localDateKey());
    assert.equal(db.queryCues({dueOnly:true}).items.some(row=>row.id===c.id),false);
    const tomorrow=new Date(); tomorrow.setDate(tomorrow.getDate()+1);
    assert.equal(db.queryCues({dueOnly:true,today:localDateKey(tomorrow)}).items.some(row=>row.id===c.id),true);
    assert.equal(db.listCueReviews(c.id).length,0);
    for (const key of ['status','streak','fsrsReps','lastReviewedAt','nextReviewDate','intervalDays']) assert.equal(db.getCue(c.id)[key], before[key],key);
    assert.equal(call('sync-meta',{active:true,sessionMode:'ai-batch',batchItems}).sessionMeta.batchItems[0].skipped,true);
    assert.equal(call('command',{type:'batch-rate',ratings:[{cueId:c.id,grade:1}]}).sessionMeta.batchItems[0].ratedGrade,undefined);
    const restored=call('command',{type:'batch-unskip',cueId:c.id,code:'S1-1'});
    assert.equal(restored.ok,true);
    assert.equal(restored.sessionMeta.batchItems[0].skipped,false);
    assert.equal(db.queryCues({dueOnly:true}).items.some(row=>row.id===c.id),true);
    assert.equal(db.listCueReviews(c.id).length,0);
    const launch=call('launch-split',{openWindow:false,openChrome:false,excludeIds:[other.id]});
    assert.equal(launch.ok,true);
    assert.equal(launch.sessionMeta.batchItems[0].cueId,c.id);
    assert.equal(call('command',{type:'batch-rate',ratings:[{cueId:c.id,grade:2,hitPoints:[1],missedPoints:[2]}]}).ok,true);
    const corrected=call('command',{type:'batch-rate',ratings:[{cueId:c.id,grade:4,correction:true,hitPoints:[1,2],missedPoints:[]}]});
    assert.equal(corrected.sessionMeta.batchItems[0].ratedGrade,4);
    assert.deepEqual(corrected.sessionMeta.batchItems[0].missedPoints,[]);
    const persisted=JSON.parse(fs.readFileSync(path.join(temp,'companion-cue-quiz-state.json'),'utf8'));
    const effective=persisted.pendingCommands.filter(c=>c.type==='batch-rate').flatMap(c=>c.ratings).filter(r=>r.cueId===c.id);
    assert.deepEqual(effective.map(r=>r.grade),[4]);

    call('sync-state',{active:false});
    const planned=call('launch-split',{learningMode:'quick',budget:15,subject:'Physics',openWindow:false,openChrome:false,limit:1});
    assert.equal(planned.ok,true);
    assert.match(planned.sessionMeta.batchItems[0].code,/^S/);
    assert.equal(planned.sessionMeta.learningPlan.mode,'quick');
    assert.equal(planned.sessionMeta.learningPlan.ids.length,2);
    assert.ok(planned.sessionMeta.learningPlan.servedIds.includes(planned.sessionMeta.batchItems[0].cueId));
  } finally { db.close(); fs.rmSync(temp,{recursive:true,force:true}); }
});

test('voice skip recognition requires exact current batch codes and explicit SKIP tags', () => {
  const source=fs.readFileSync(new URL('../overlays/companion-extension/content.js',import.meta.url),'utf8');
  const parser=source.slice(source.indexOf('  function parseBatchSkipCodes('),source.indexOf('  function commitBatchSyncDraft('));
  const items=[{code:'B2-1',cueId:'one'},{code:'B2-2',cueId:'two'}];
  const parse=text=>runInNewContext(parser+'\nparseBatchSkipCodes(input,items).map(b=>b.cueId).join(",")',{input:text,items});
  assert.equal(parse('[[JY: B2-1=SKIP, B2-2=A]]'),'one');
  assert.equal(parse('[[JY: B1-1=SKIP]]'),'');
  assert.equal(parse('B2-1=SKIP'),'');
  assert.equal(parse('[[JY: B2-1=SKIPPED]]'),'');
});
