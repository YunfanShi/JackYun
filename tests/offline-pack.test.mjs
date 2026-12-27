import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openLearningDb } = require('../src/learning-db.cjs');
const { buildOfflinePack, applyOfflinePackPush } = require('../src/offline-pack.cjs');

test('offline-pack exports real CUEs + tasks and idempotently applies offline reviews, task updates & created tasks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-offline-pack-'));
  try {
    const ldb = openLearningDb(tmpDir);
    const createdCue = ldb.createCue({
      subjectName: 'Computer Science',
      unit: 'Unit 8 Databases',
      prompt: 'What is Referential Integrity?',
      answer: 'Every non-null foreign key value must match an existing primary key in the referenced table.',
      markingPoints: ['Non-null FK references existing PK', 'Prevents orphan records'],
    });
    const createdTaskRes = ldb.createManualTasks([
      { title: 'CS Unit 8 Past Paper', date: '2026-12-27', priorityTier: 'must', durationMinutes: 45, subject: 'Computer Science' },
    ]);
    const taskId = createdTaskRes.created[0].id;

    // 1. Pull offline takeaway pack
    const pack = buildOfflinePack(tmpDir, { today: '2026-12-27' });
    assert.equal(pack.ok, true);
    assert.equal(pack.version, 2);
    assert.equal(pack.cues.length, 1);
    assert.equal(pack.cues[0].id, createdCue.id);
    assert.equal(pack.cues[0].markingPoints.length, 2);
    assert.equal(pack.tasks.length, 1);
    assert.equal(pack.tasks[0].id, taskId);

    // 2. Push offline mutations (CUE review + task completion + new offline task)
    const freshTs = new Date(Date.now() + 60_000).toISOString();
    const pushPayload = {
      cueReviews: [
        { opId: 'op-rev-1', cueId: createdCue.id, grade: 4, reviewedAt: freshTs },
      ],
      taskUpdates: [
        { opId: 'op-task-1', taskId, done: true, updatedAt: freshTs },
      ],
      createdTasks: [
        { opId: 'op-new-1', title: 'Offline Subway Note Review', date: '2026-12-27', priorityTier: 'should', durationMinutes: 20 },
      ],
    };

    const res1 = applyOfflinePackPush(tmpDir, pushPayload);
    assert.equal(res1.ok, true);
    assert.equal(res1.appliedCues, 1);
    assert.equal(res1.appliedTasks, 1);
    assert.equal(res1.createdTasksCount, 1);

    // 2b. Stale offline update (older than Mac's updatedAt) must be skipped (newer-wins)
    const staleRes = applyOfflinePackPush(tmpDir, {
      taskUpdates: [{ opId: 'op-task-stale', taskId, done: false, updatedAt: '2020-01-01T00:00:00.000Z' }],
    });
    assert.equal(staleRes.appliedTasks, 0);
    assert.equal(staleRes.skipped, 1);

    // 3. Re-pushing the exact same opIds must be idempotent (no duplicate review / no duplicate task)
    const res2 = applyOfflinePackPush(tmpDir, pushPayload);
    assert.equal(res2.ok, true);
    assert.equal(res2.appliedCues, 0);
    assert.equal(res2.createdTasksCount, 0);

    // 4. Verify SQLite state actually persisted
    const afterPack = buildOfflinePack(tmpDir, { today: '2026-12-27' });
    assert.equal(afterPack.cues[0].status, 'stable');
    assert.equal(afterPack.tasks.length, 2);
    const updatedTask = afterPack.tasks.find((t) => t.id === taskId);
    assert.equal(updatedTask?.status, 'done');
    assert.ok(afterPack.tasks.some((t) => t.title === 'Offline Subway Note Review'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
