import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {emptyQuestionBank,emptyResponse,recordQuestionAttempt,checkQuestionAnswer,questionMatchesFilter,readQuestionBank} from '../website/jackyun-portal/src/lib/learning/question-bank.ts';

const source=fs.readFileSync(new URL('../overlays/mobile-app-page.tsx',import.meta.url),'utf8');
const at='2026-12-28T02:00:00.000Z';
const written={id:'pq-1',version:1,subjectId:'math',subjectName:'Mathematics',unit:'Algebra',subsection:'',type:'written',prompt:'State the condition for cancellation.',choices:[],correctChoices:[],answer:'Nonzero factor.',explanation:'',markingPoints:[],linkedCueIds:[],maxScore:2,createdAt:at,updatedAt:at};

test('mobile PQ first submission is required and the subsequent self-rating retains the answer and time',()=>{
  const bank={...emptyQuestionBank(),questions:[written]};
  const independent={...emptyResponse(),text:'The factor can be any real number.',submitted:true};
  assert.throws(()=>recordQuestionAttempt(bank,written.id,'mobile-pq-1',emptyResponse(),'stable',at,written),/先提交/);
  let saved=recordQuestionAttempt(bank,written.id,'mobile-pq-1',independent,'unclear',at,written);
  assert.equal(checkQuestionAnswer(written,independent),null);
  assert.equal(saved.attempts.length,1);
  saved=recordQuestionAttempt(saved,written.id,'mobile-pq-1',{...independent,issue:'Forgot nonzero condition',score:1},'partial','2026-12-28T02:02:00.000Z',written);
  const result=readQuestionBank(JSON.parse(JSON.stringify(saved)));
  assert.equal(result.attempts.length,1);
  assert.equal(result.attempts[0].text,independent.text);
  assert.equal(result.attempts[0].reviewedAt,at);
  assert.deepEqual(result.attempts[0].snapshot,written);
  assert.equal(result.attempts[0].status,'partial');
  assert.equal(result.reviews[written.id].intervalDays,3);
  assert.equal(questionMatchesFilter(written,result,'due','2026-12-29'),false);
  assert.equal(questionMatchesFilter(written,result,'due','2027-01-01'),true);
});

test('mobile PQ objective independent success retires the exact question from automatic practice',()=>{
  const objective={...written,id:'pq-2',type:'single',choices:['A','B'],correctChoices:[1]};
  const response={...emptyResponse(),selectedChoices:[1],submitted:true};
  const base={...emptyQuestionBank(),questions:[objective]};
  assert.equal(checkQuestionAnswer(objective,response),true);
  const saved=recordQuestionAttempt(base,objective.id,'session-2',response,'stable',at,objective);
  assert.equal(questionMatchesFilter(objective,saved,'due','2027-01-01'),false);
  assert.equal(saved.questions.length,1);
});

test('mobile PQ source guards first answer reveal and writes via canonical conflict-aware repository',()=>{
  assert.match(source,/persistLocalEdit\(workspaceStorage,QUESTION_BANK_KEY,raw,updated/);
  assert.match(source,/if\(await save\(next,status,at\)\)\{setResponse\(next\)/);
  assert.match(source,/!response\.submitted\?<button/);
  assert.match(source,/\{\.\.\.response,issue:issue\.trim\(\),score:numeric\},status,submittedAt/);
  assert.doesNotMatch(source,/action:\s*['"]cue-create['"]/);
});

test('mobile CUE and planning use actual canonical fields, pagination and acknowledged ratings',()=>{
  assert.match(source,/planner\.value\.todayTasks/);
  assert.match(source,/planner\.value\.timetableContext\.daySessions/);
  assert.match(source,/offset:page\*CUE_PAGE_SIZE/);
  assert.match(source,/review:\{\.\.\.review,grade:rating,status:statusMap\[rating\],preserveNewer:true/);
  assert.match(source,/await lanSqlMutate\([\s\S]+?reviewRetry\.current=null/);
  assert.match(source,/action:'cue-get',id:cueRow\.id/);
  assert.match(source,/if \(!result\.ok\) throw new Error\(result\.error/);
  assert.match(source,/focusDeadline\.current-Date\.now\(\)/);
});
