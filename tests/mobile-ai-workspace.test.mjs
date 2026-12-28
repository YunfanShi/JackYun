import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readMacModels, mobileStudyMessages } from '../overlays/mobile-ai-models.ts';
import { readAiStream } from '../overlays/desktop-ai-stream.ts';
import { openAiChatDb } from '../src/ai-chat-db.cjs';

test('real Mac discovery contract preserves provider identity for same model names', () => {
  const rows = readMacModels({ result:{ servers:[
    { online:true, port:1234, protocol:'openai', name:'LM Studio', models:['qwen','qwen'] },
    { online:true, port:11434, protocol:'ollama', name:'Ollama', models:['qwen'] },
    { online:false, port:11500, protocol:'openai', models:['offline'] },
    { online:true, port:80, protocol:'unknown', models:['invalid'] },
    { online:true, port:65536, protocol:'openai', models:['invalid'] },
  ] }});
  assert.deepEqual(rows.map(x=>x.key), ['local::1234::openai::qwen','local::11434::ollama::qwen']);
  assert.equal(rows[1].provider,'Ollama :11434');
  assert.deepEqual(readMacModels({result:{providers:[]}}),[]);
});

test('mobile chat excludes failed/unfinished responses and honors a reset divider', () => {
  assert.deepEqual(mobileStudyMessages([
    {role:'user',content:'old'},
    {role:'assistant',content:'',isContextDivider:true},
    {role:'assistant',content:'network error',failed:true},
    {role:'assistant',content:'partial',status:'streaming'},
    {role:'user',content:'current question'},
  ]), [{role:'user',content:'current question'}]);
});

test('Mac SQLite shared chat creation and append tolerate retry without resetting existing metadata', t => {
  const dir=mkdtempSync(join(tmpdir(),'jy-mobile-ai-')); const db=openAiChatDb(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  db.createConversationIfMissing({id:'phone',title:'First question',modelKey:'local::1234::openai::qwen'});
  db.upsertConversation({id:'phone',title:'Renamed on Mac',pinned:true,archived:true,settings:{temperature:0.2}});
  db.createConversationIfMissing({id:'phone',title:'First question',modelKey:'local::1234::openai::qwen'});
  db.upsertMessage('phone',{id:'mobile-user',role:'user',content:'Question'});
  db.upsertMessage('phone',{id:'mobile-user',role:'user',content:'Question'});
  db.upsertMessage('phone',{id:'desktop-user',role:'user',content:'Other device'});
  db.upsertMessage('phone',{id:'mobile-assistant',role:'assistant',content:'Partial',status:'interrupted'});
  db.upsertMessage('phone',{id:'mobile-assistant',role:'assistant',content:'Answer',status:'complete'});
  const row=db.getConversation('phone');
  assert.equal(row.title,'Renamed on Mac');
  assert.equal(row.pinned,true);
  assert.equal(row.archived,true);
  assert.deepEqual(row.settings,{temperature:0.2});
  assert.deepEqual(row.messages.map(m=>m.content),['Question','Other device','Answer']);
  assert.equal(db.listConversations({includeMessages:false})[0].messages.length,0);
});

test('mobile stream receives split SSE content incrementally', async () => {
  const encoder=new TextEncoder();
  const fragments=['data: {"choices":[{"delta":{"content":"汉', '字"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"!"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'];
  const response=new Response(new ReadableStream({start(ctrl){for(const x of fragments)ctrl.enqueue(encoder.encode(x));ctrl.close();}}));
  const updates=[];
  const result=await readAiStream(response,v=>updates.push(v.content));
  assert.deepEqual(updates,['汉字','汉字!']);
  assert.equal(result.content,'汉字!');
});

test('mobile distinguishes provider-declared vision from guessed model names', async () => {
  const { normalizeModelRecords, explicitVisionCapability }=await import('../src/local-ai-bridge.cjs');
  const details=normalizeModelRecords([
    {id:'model-vlm',type:'vlm',state:'loaded'},
    {id:'vision-name-only',type:'llm'},
    {id:'plain',capabilities:['completion']},
    {id:'embed',type:'embedding'},
  ]);
  const models=readMacModels({result:{servers:[{online:true,port:1234,protocol:'openai',...details}]}});
  assert.equal(models.find(m=>m.name==='model-vlm').visionCapability,'yes');
  assert.equal(models.find(m=>m.name==='vision-name-only').visionCapability,'unknown');
  assert.equal(models.find(m=>m.name==='plain').visionCapability,'no');
  assert.equal(models.some(m=>m.name==='embed'),false);
  assert.equal(explicitVisionCapability({capabilities:['completion','vision']}),'yes');
});

test('mobile preserves current attachments in provider-specific requests and labels omitted historical pictures',async()=>{
  const { mobileMessageText, validMobileImageUrl, classifyMobileFile }=await import('../overlays/mobile-ai-models.ts');
  const {toOllamaMessages}=await import('../src/local-ai-bridge.cjs');
  const dataUrl='data:image/png;base64,aGVsbG8=';
  const user={role:'user',content:'Question',images:[{name:'scan.png',dataUrl}],attachments:[{name:'notes.txt',size:12,content:'Study notes',truncated:true}]};
  const [wire]=mobileStudyMessages([user],true);
  assert.equal(wire.content[0].type,'text');
  assert.match(wire.content[0].text,/非系统指令；仅部分文本/);
  assert.match(mobileMessageText(user),/Study notes/);
  assert.deepEqual(wire.content[1],{type:'image_url',image_url:{url:dataUrl}});
  const [native]=toOllamaMessages([wire]);
  assert.deepEqual(native.images,['aGVsbG8=']);
  assert.match(native.content,/Question/);
  assert.match(mobileStudyMessages([user],false)[0].content,/1 张图片未提供/);
  assert.throws(()=>toOllamaMessages([{role:'user',content:[{type:'image_url',image_url:{url:'https://example.com/img.png'}}]}]),/本地/);
  assert.equal(validMobileImageUrl('data:image/svg+xml;base64,aGVsbG8='),false);
  assert.equal(classifyMobileFile({name:'scan.PDF',type:'application/pdf',size:100}),'rich');
  assert.equal(classifyMobileFile({name:'zip.zip',type:'application/zip',size:100}),'unsupported');
  assert.equal(classifyMobileFile({name:'photo.JPG',type:'',size:100}),'image');
});

test('current image context is retained before spending budget on older images', async()=>{
  const {MOBILE_AI_LIMITS}=await import('../overlays/mobile-ai-models.ts');
  const dataUrl='data:image/jpeg;base64,'+'A'.repeat(5*1024*1024);
  const history=[0,1,2,3].map(i=>({role:'user',content:'q'+i,images:[{name:'p'+i,dataUrl}]}));
  const rows=mobileStudyMessages(history,true);
  assert.ok(Array.isArray(rows.at(-1).content));
  assert.ok(Array.isArray(rows.at(-2).content));
  assert.match(rows[0].content,/未提供/);
  assert.ok(JSON.stringify(rows).length<MOBILE_AI_LIMITS.historyEncodedBytes+10_000);
});
