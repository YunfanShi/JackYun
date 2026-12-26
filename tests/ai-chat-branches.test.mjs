import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { answerVersions, branchFrom, finishAnswer, selectAnswer } from '../overlays/desktop-ai-branches.ts';
import { openAiChatDb } from '../src/ai-chat-db.cjs';

const question = { role: 'user', id: 'q', content: 'Original', attachments: [{ name: 'a.txt', content: 'keep', size: 4 }] };
const answer = { id: 'a', role: 'assistant', status: 'complete', content: 'First', modelName: 'A', reasoning: 'why', toolTrace: [{ name: 'read' }] };
const source = {
  id: 'main', modelKey: 'alpha', title: 'Test', pinned: true,
  settings: { temperature: 0.2, companionUrl: 'bound', companionProvider: 'web' },
  messages: [question, answer, { id: 'q2', role: 'user', content: 'Follow-up' }],
};

test('edited branch and answer versions survive SQLite reopen without overwriting source messages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-branch-'));
  let db;
  try {
    db = openAiChatDb(dir);
    let i = 0;
    const branch = branchFrom(source, [{ ...question, content: 'Edited' }], () => 'fork-' + ++i, false);
    assert.deepEqual(branch.settings, { temperature: 0.2 });
    assert.equal(branch.modelKey, 'alpha');
    assert.ok(!branch.pinned);
    for (const convo of [source, branch]) {
      db.upsertConversation(convo);
      for (const msg of convo.messages) db.upsertMessage(convo.id, msg);
    }
    const next = finishAnswer({ id: 'a2', role: 'assistant', content: 'Second', status: 'interrupted', errorMessage: 'offline' }, answerVersions(answer));
    db.upsertMessage(branch.id, selectAnswer(next, -1));
    db.close();
    db = openAiChatDb(dir);
    const all = db.listConversations();
    assert.deepEqual(all.find(c => c.id === source.id).messages.map(m => m.content), ['Original', 'First', 'Follow-up']);
    const [q, a] = all.find(c => c.id === branch.id).messages;
    assert.equal(q.content, 'Edited');
    assert.deepEqual(q.attachments, question.attachments);
    assert.equal(a.content, 'First');
    assert.equal(a.activeVersion, 0);
    assert.equal(a.status ?? 'complete', 'complete');
    assert.deepEqual(a.toolTrace, answer.toolTrace);
    const retry = selectAnswer(a, 1);
    assert.equal(retry.status, 'interrupted');
    assert.equal(retry.errorMessage, 'offline');
    assert.equal(retry.toolTrace, undefined);
    assert.equal(retry.reasoning, undefined);
    assert.equal(retry.modelName, undefined);
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stopped and failed attempts can return to prior answer and snapshots stay flat', () => {
  for (const status of ['stopped', 'error']) {
    const next = finishAnswer({ ...answer, status, failed: true, content: 'Stopped' }, answerVersions(answer));
    const restored = selectAnswer(next, 1);
    assert.equal(restored.failed, false);
    assert.equal(restored.content, 'First');
    assert.equal(restored.status, 'complete');
    assert.equal(answerVersions(restored).length, 2);
    assert.ok(restored.versions.every(v => !('id' in v || 'versions' in v)));
  }
});

test('preserve legacy partial answers and temporary branch identity', () => {
  const partial = { ...answer, status: 'stopped', versions: [{ content: 'Earlier' }], activeVersion: 0 };
  assert.equal(answerVersions(partial).length, 2);
  const temp = branchFrom({ ...source, id: 'temp-1' }, [partial], () => 'fresh', true);
  assert.equal(temp.id, 'temp-fresh');
});
