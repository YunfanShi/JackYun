import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { historyWindow } from '../overlays/desktop-ai-history-window.ts';
import { readAiStream } from '../overlays/desktop-ai-stream.ts';
import { mayAdvanceQueue } from '../overlays/desktop-ai-send-queue.ts';
import { openAiChatDb } from '../src/ai-chat-db.cjs';
import { deepSeekOptions } from '../src/desktop-ai-local.cjs';

const messages = ['old','old answer','reset','first','bad','second','partial'].map((content, i) => ({
  id: String(i), role: [0,3,5].includes(i) ? 'user' : 'assistant', content,
  ...(i === 2 ? { isContextDivider: true, content: '' } : {}),
  ...(i === 4 ? { failed: true } : {}),
  ...(i === 6 ? { finishReason: 'length' } : {}),
}));
const ids = (entries, turns) => historyWindow(entries, turns, false).map(m => m.id);

test('context reset and truncation survive reopening SQLite and removal is scoped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-history-'));
  let db;
  try {
    db = openAiChatDb(dir);
    for (const m of messages) db.upsertMessage('main', m);
    db.close();
    db = openAiChatDb(dir);
    db.removeDivider('other','2');
    db.removeDivider('main','0');
    const history = db.getConversation('main').messages;
    assert.equal(history.at(-1).finishReason, 'length');
    assert.deepEqual(ids(history, 16), ['3','5','6']);
    assert.deepEqual(ids(history, 1), ['5','6']);
    assert.deepEqual(ids(history, 0), []);
    db.removeDivider('main','2');
    assert.deepEqual(ids(db.getConversation('main').messages, 16), ['0','1','3','5','6']);
  } finally {
    db?.close();
    rmSync(dir,{ recursive: true, force: true });
  }
});

test('provider finish reason halts queued prompts on truncation and broken streams', async () => {
  const first = 'data: {"choices":[{"delta":{"content":"一"}}]}\n';
  const truncated = 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n';
  const done = 'data: [DONE]\n';
  let latest;
  await readAiStream(new Response(first + truncated + done), event => { latest = event; });
  assert.equal(latest.finishReason,'length');
  assert.equal(mayAdvanceQueue(latest,false),false);
  await assert.rejects(readAiStream(new Response(first), () => {}), /中断/);
  await assert.rejects(readAiStream(new Response(first + 'data: {"error":{"message":"limit"}}\n'), () => {}), /limit/);
  assert.equal((await readAiStream(new Response(first + done), () => {})).finishReason,'stop');
});

test('only official DeepSeek endpoint receives native thinking switches', () => {
  const api = new URL('https://api.deepseek.com/v1/chat/completions');
  assert.deepEqual(deepSeekOptions(api, 'off'), { thinking: { type: 'disabled' } });
  assert.deepEqual(deepSeekOptions(api, 'high'), { thinking: { type: 'enabled' }, reasoning_effort: 'high' });
  assert.deepEqual(deepSeekOptions(new URL('https://example.com'), 'high'), {});
});
