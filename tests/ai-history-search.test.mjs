import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openAiChatDb } from '../src/ai-chat-db.cjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jy-search-'));
  const db = openAiChatDb(dir);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return db;
}

test('search older chats with literal wildcard characters, highlight-sized snippets and exact lazy hydration', t => {
  const db = fixture(t);
  db.upsertConversation({ id: 'old', title: '数学复习', archived: true, settings: { temperature: 0.42 } });
  db.upsertMessage('old', { id: 'u', role: 'user', content: 'x'.repeat(700) + '100%_π AI' + 'y'.repeat(700), images: [{ name: 'photo', dataUrl: 'PRIVATE_IMAGE' }] });
  db.upsertMessage('old', { id: 'a', role: 'assistant', content: '100abπ AI' });
  for (let i = 0; i < 85; i++) db.upsertConversation({ id: 'new' + i, title: '数学复习', updatedAt: '2099-01-01' });
  const excludeIds = db.listConversations().map(c => c.id);
  assert.equal(excludeIds.length, 80);
  assert.ok(!excludeIds.includes('old'));
  const { hits } = db.searchHistory({ query: '100%_π ai', excludeIds });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].messageId, 'u');
  assert.ok(hits[0].archived);
  assert.match(hits[0].snippet, /100%_π AI/);
  assert.ok(hits[0].snippet.length < 150);
  assert.ok(!JSON.stringify(hits).includes('PRIVATE_IMAGE'));
  assert.equal(db.searchHistory({ query: '数学', excludeIds }).hits.length, 6);
  assert.deepEqual(db.searchHistory({ query: 'ai', role: 'assistant' }).hits.map(h => h.messageId), ['a']);
  assert.equal(db.searchHistory({ query: 'ai', excludeIds: ['old'] }).hits.length, 0);
  const old = db.getConversation('old');
  assert.equal(old.settings.temperature, 0.42);
  assert.equal(old.messages[0].images[0].dataUrl, 'PRIVATE_IMAGE');
  assert.equal(db.getConversation('gone'), null);
});

test('paginated results have stable order with identical conversation timestamps', t => {
  const db = fixture(t);
  for (let i = 0; i < 46; i++) db.upsertMessage('c', { id: String(i), role: 'user', content: '例题' });
  const first = db.searchHistory({ query: '例题' });
  const rest = db.searchHistory({ query: '例题', offset: 40 });
  assert.equal(first.hasMore, true);
  assert.equal(rest.hasMore, false);
  assert.equal(rest.hits.length, 6);
  assert.deepEqual([...first.hits, ...rest.hits].map(h => h.messageId), Array.from({ length: 46 }, (_, i) => String(45-i)));
});
