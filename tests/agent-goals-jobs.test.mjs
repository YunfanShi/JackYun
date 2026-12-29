import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openGoalsJobsStore } = require('../src/agent-goals-jobs.cjs');
const { createDesktopHarness } = require('../src/agent-harness.cjs');

test('agent-goals-jobs persists goals, runs background diagnosis jobs, and reacts to Cordis events', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-goals-jobs-'));
  try {
    const store = openGoalsJobsStore(dir);
    const goal = store.createGoal({ title: 'P2 考前刷完 10 套真题', subject: 'Physics', targetValue: 10, unit: '套' });
    assert.equal(goal.progressPct, 0);
    const updated = store.updateGoalProgress(goal.id, { delta: 3 });
    assert.equal(updated.currentValue, 3);
    assert.equal(updated.progressPct, 30);

    const job = store.enqueueJob({ kind: 'study_briefing', title: '每日学习简报' });
    assert.equal(job.status, 'queued');
    const ran = store.runNextJob(dir);
    assert.equal(ran.ran, true);
    assert.equal(ran.job.status, 'done');
    assert.match(ran.job.result.summary, /已扫描/);
    store.close();

    // Event-driven CordisKernel integration
    const harness = createDesktopHarness(dir);
    const listRes = await harness.kernel.executeTool('list_learning_goals', {});
    assert.equal(listRes.result.goals.length, 1);

    // Emit task:completed for Physics -> auto-increments matching goal from 3 to 4
    harness.kernel.emit('task:completed', { subject: 'Physics', taskId: 't-1' });
    const afterTask = await harness.kernel.executeTool('list_learning_goals', {});
    assert.equal(afterTask.result.goals[0].currentValue, 4);

    // Emit 2 consecutive C/D cue:assessed events -> auto-enqueues weakness_diagnosis background job
    harness.kernel.emit('cue:assessed', { cueId: 'c-1', grade: 'C' });
    harness.kernel.emit('cue:assessed', { cueId: 'c-2', grade: 'D' });
    const store2 = openGoalsJobsStore(dir);
    const jobs = store2.listJobs(10);
    assert.ok(jobs.some((j) => j.kind === 'weakness_diagnosis'));
    store2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
