import test from 'node:test';
import assert from 'node:assert/strict';
import { updateSendQueue, mayAdvanceQueue } from '../overlays/desktop-ai-send-queue.ts';

const draft = (id, conversationId = 'a') => ({
  id, conversationId, text: id, attachments: [{ name: id + '.txt', content: id }], route: 'local',
});

test('queued edits and cancellations preserve FIFO and attachment ownership', () => {
  let queue = [];
  for (const item of [draft('one'), draft('other', 'b'), draft('two')]) {
    queue = updateSendQueue(queue, { type: 'append', item });
  }
  const original = queue;
  queue = updateSendQueue(queue, { type: 'edit', id: 'two', text: 'updated' });
  assert.equal(original[2].text, 'two');
  assert.deepEqual(queue.filter(x => x.conversationId === 'a').map(x => x.text), ['one', 'updated']);
  queue = updateSendQueue(queue, { type: 'remove', id: 'one' });
  assert.deepEqual(queue[1].attachments, draft('two').attachments);
  queue = updateSendQueue(queue, { type: 'discard', conversationId: 'a' });
  assert.deepEqual(queue, [draft('other', 'b')]);
});

test('stopping or switching pauses every pending draft for only that chat', () => {
  const initial = [draft('one'), draft('other', 'b'), draft('two')];
  const paused = updateSendQueue(initial, { type: 'pause', conversationId: 'a' });
  assert.deepEqual(paused.map(x => x.paused), [true, undefined, true]);
  assert.equal(updateSendQueue(paused, { type: 'pause', conversationId: 'a' }), paused);
  const resumed = updateSendQueue(paused, { type: 'resume', conversationId: 'a', route: 'changed' });
  assert.deepEqual(resumed.map(x => x.route), ['changed', 'local', 'changed']);
  assert.deepEqual(resumed.map(x => !!x.paused), [false, false, false]);
});

test('only final answers advance the queue, never aborted, empty, truncated or approval turns', () => {
  const reply = { content: 'answer', finishReason: 'stop' };
  assert.equal(mayAdvanceQueue(reply, false), true);
  assert.equal(mayAdvanceQueue({ content: 'answer' }, false), true);
  assert.equal(mayAdvanceQueue(reply, true), false);
  assert.equal(mayAdvanceQueue({ content: '  ' }, false), false);
  assert.equal(mayAdvanceQueue({ ...reply, finishReason: 'length' }, false), false);
  assert.equal(mayAdvanceQueue({ ...reply, toolTrace: [{ output: { pendingApproval: true } }] }, false), false);
});
