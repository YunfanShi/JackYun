import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('desktop-ai-context module exports scope helpers and route profiles', async () => {
  const src = await readFile(join(root, 'overlays/desktop-ai-context.ts'), 'utf8');
  assert.match(src, /export const DESKTOP_AI_CONTEXT_EVENT = 'jackyun-desktop-context-change'/);
  assert.match(src, /export function normalizeScopeKey/);
  assert.match(src, /export function shouldResetAiThread/);
  assert.match(src, /export function resolvePageAiProfile/);
  assert.match(src, /export function resolveScopeQuickChips/);
  assert.match(src, /export function dispatchDesktopAiContext/);
  assert.match(src, /export function clearDesktopAiContext/);

  // Verify core routes are covered
  for (const route of ['/schedule', '/notes', '/study/tasks', '/focus', '/vocab', '/ielts', '/reading', '/review', '/dashboard']) {
    assert.ok(src.includes(`'${route}'`), `Expected route profile for ${route}`);
  }
});

test('floating AI widget listens to context changes and auto-resets thread on scope switch', async () => {
  const src = await readFile(join(root, 'overlays/desktop-ai-everywhere.tsx'), 'utf8');
  assert.match(src, /DESKTOP_AI_CONTEXT_EVENT/);
  assert.match(src, /shouldResetAiThread/);
  assert.match(src, /resetThreadForScope/);
  assert.match(src, /resolveScopeQuickChips/);
  assert.match(src, /切换自动清空/);
  assert.match(src, /Auto-reset/);
});

test('CUE study page, AI coach, and answer card are tightly bound to current CUE scope', async () => {
  const scheduleSrc = await readFile(
    join(root, 'website/jackyun-portal/src/components/modules/schedule/schedule-control.tsx'),
    'utf8',
  );
  assert.match(scheduleSrc, /JACKYUN_DESKTOP_CUE_CONTEXT_SYNC/);
  assert.match(scheduleSrc, /jackyun-desktop-context-change/);
  assert.match(scheduleSrc, /scopeKey:\s*`cue:\$\{current\.id\}`/);
  assert.match(scheduleSrc, /scopeKey:\s*'cue:'\s*\+\s*current\.id/);

  const coachSrc = await readFile(join(root, 'overlays/desktop-cue-ai-coach.tsx'), 'utf8');
  assert.match(coachSrc, /abortRef\.current\?\.abort\(\)/);
  assert.match(coachSrc, /stopHandsFree\(\)/);

  const answerCardSrc = await readFile(join(root, 'overlays/desktop-cue-answer-card.tsx'), 'utf8');
  assert.match(answerCardSrc, /scopeKey:\s*`cue:\$\{cue\.id\}`/);
  assert.match(answerCardSrc, /kind:\s*'cue'/);
});

test('Notes Vault, Tasks Workbench, and adapt-portal.mjs wire scope context sync', async () => {
  const notesSrc = await readFile(join(root, 'overlays/notes-vault-page.tsx'), 'utf8');
  assert.match(notesSrc, /dispatchDesktopAiContext/);
  assert.match(notesSrc, /clearDesktopAiContext/);
  assert.match(notesSrc, /scopeKey:\s*`note:\$\{activeFile\}`/);

  const tasksSrc = await readFile(join(root, 'overlays/desktop-tasks-page.tsx'), 'utf8');
  assert.match(tasksSrc, /dispatchDesktopAiContext/);
  assert.match(tasksSrc, /clearDesktopAiContext/);
  assert.match(tasksSrc, /scopeKey:\s*`task:\$\{selectedTask\.id\}`/);
  assert.match(tasksSrc, /scopeKey:\s*`task:\$\{task\.id\}`/);

  const adaptSrc = await readFile(join(root, 'scripts/adapt-portal.mjs'), 'utf8');
  assert.match(adaptSrc, /desktop-ai-context\.ts/);
  assert.match(adaptSrc, /JACKYUN_DESKTOP_CUE_CONTEXT_SYNC/);
});
