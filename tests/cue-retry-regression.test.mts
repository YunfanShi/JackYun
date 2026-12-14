import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyCuePractice, rateCuePractice, cuePracticeNextCountdown, dueCuePractice, enterCuePractice } from '../overlays/desktop-cue-practice.ts';

test('a due retry remains selectable when the previous retry is the only eligible item', () => {
  const policy = { trigger: 'questions' as const, questions: 1, minutes: 1 };
  let state = rateCuePractice(emptyCuePractice(), 'weak', 'unclear', true, 0, () => 0, policy);
  state = rateCuePractice(state, 'other', 'stable', true, 0, () => 0, policy);
  state = { ...state, lastCueId: 'weak', pending: [...state.pending, { cueId: 'later', after: 999, availableAt: 999999, policy: 2 }] };
  assert.equal(cuePracticeNextCountdown(state, 0, 'other', false, policy).label, '下题进重练');
  assert.equal(dueCuePractice(state, 0, 'other', false, policy)?.cueId, 'weak');
});

test('a completed round can return to its sole remaining weak cue', () => {
  const state = rateCuePractice(emptyCuePractice(), 'weak', 'unclear', true, 0, () => 0);
  assert.equal(enterCuePractice(state, 0, 'weak', 'weak', false, true).active, 'weak');
  assert.notEqual(cuePracticeNextCountdown(state, 0, 'weak').label, '下题进重练');
});

test('manual next selects remaining weak cues and stops once all pass', () => {
  let state = rateCuePractice(emptyCuePractice(), 'a', 'unclear', true, 0, () => 0);
  state = rateCuePractice(state, 'b', 'unclear', true, 0, () => 0);
  state = enterCuePractice(state, 0, undefined, undefined, true, true);
  state = rateCuePractice(state, 'a', 'stable', true, 1, () => 0);
  state = enterCuePractice(state, 1, 'a', undefined, true, true, undefined, false, true);
  assert.equal(state.active, 'b');
  state = rateCuePractice(state, 'b', 'stable', true, 2, () => 0);
  state = enterCuePractice(state, 2, 'b', undefined, true, true, undefined, false, true);
  assert.equal(state.active, undefined);
  assert.equal(state.pending.length, 0);
});

test('completed round after manual practice reports the real wait and eventually opens its only retry', () => {
  const policy = { trigger: 'questions' as const, questions: 4, minutes: 1 };
  const state = { ...emptyCuePractice(), completed: 3, respectIntervalsAfterManual: true,
    pending: [{ cueId: 'weak', after: 7, availableAt: 60_000, policy: 2 as const }] };
  assert.equal(cuePracticeNextCountdown(state, 0, 'weak', true, policy).label, '约1分后重练');
  assert.equal(enterCuePractice(state, 0, 'weak', 'weak', false, true, policy).active, undefined);
  assert.equal(enterCuePractice(state, 60_000, 'weak', 'weak', false, true, policy).active, 'weak');
  assert.equal(cuePracticeNextCountdown(state, 60_000, 'weak', true, policy).remaining, 0);
});

test('adaptive priority yields to the oldest overdue card', () => {
  const policy = { trigger: 'adaptive' as const, questions: 4, minutes: 1, adaptive: { priorityCueIds: ['pinned'] } };
  const state = { ...emptyCuePractice(), completed: 20,
    pending: [{ cueId: 'pinned', after: 19, availableAt: 0, policy: 3 as const },
      { cueId: 'old', after: 9, availableAt: 0, policy: 3 as const }] };
  assert.equal(dueCuePractice(state, 0, undefined, false, policy)?.cueId, 'old');
});
