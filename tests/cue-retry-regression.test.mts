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

test('re-rating a main-round card from unclear/partial to stable removes it from pending retries', () => {
  let state = rateCuePractice(emptyCuePractice(), 'card-1', 'unclear', true, 1000, () => 0);
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0].status, 'unclear');
  // Switching unclear -> partial updates pending status without duplicating
  state = rateCuePractice(state, 'card-1', 'partial', false, 1500, () => 0);
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0].status, 'partial');
  // Re-rating to stable (undo/re-select) must clear it from pending retries
  state = rateCuePractice(state, 'card-1', 'stable', false, 2000, () => 0);
  assert.equal(state.pending.length, 0);
  assert.equal(state.active, undefined);
});

test('default adaptive retry does not force passed cards or pull not-yet-due cards early', () => {
  const policy = { trigger: 'adaptive' as const, questions: 5, minutes: 5 };
  const now = 60 * 60_000;
  const state = {
    ...emptyCuePractice(),
    completed: 10,
    pending: [
      { cueId: 'due-card', status: 'unclear' as const, after: 10, availableAt: now, policy: 3 as const },
      { cueId: 'future-card', status: 'partial' as const, after: 15, availableAt: now + 300_000, policy: 3 as const },
    ],
    results: {
      'passed-card': { status: 'stable' as const, attempts: 1, passes: 1, reviewedAt: now - 20 * 60_000, consecutiveFailures: 0 },
    },
  };
  const entered = enterCuePractice(state, now, undefined, 'main-1', false, false, policy);
  assert.deepEqual(entered.automaticBatch, ['due-card']);
});
