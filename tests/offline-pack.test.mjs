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
    assert.ok(pack.hostId);
    assert.equal(buildOfflinePack(tmpDir).hostId, pack.hostId);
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

    assert.throws(() => applyOfflinePackPush(tmpDir, { ...pushPayload, hostId: 'different-host' }), /其他 Mac/);
    const res1 = applyOfflinePackPush(tmpDir, { ...pushPayload, hostId: pack.hostId });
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

test('offline acknowledgments are per operation, completed tasks keep their state, and replay does not rewind Mac', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-mobile-ack-'));
  try {
    const db = openLearningDb(dir);
    const cue = db.createCue({ subjectName: 'Physics', unit: 'Waves', prompt: 'Define diffraction', answer: 'Spreading of waves' });
    const task = db.createManualTasks([{ title: 'Revise', date: '2026-12-27' }]).created[0];
    db.recordCueReview({ id: 'mac-new', cueId: cue.id, status: 'stable', reviewedAt: '2026-12-27T12:00:00.000Z' });
    const payload = {
      reviews: [
        { opId:'review-ok', cueId:cue.id, grade:1, reviewedAt:'2026-12-26T12:00:00.000Z' },
        { opId:'review-missing', cueId:'missing', grade:4 }
      ],
      taskUpdates: [
        { opId:'toggle-1', id:task.id, status:'done', updatedAt:'2099-01-01T00:00:00.000Z' },
        { opId:'toggle-2', id:task.id, status:'todo', updatedAt:'2099-01-02T00:00:00.000Z' },
        { opId:'task-missing', id:'missing', status:'done' }
      ],
      newTasks:[
        { opId:'new-done', title:'Completed offline', date:'2026-12-26', completed:true },
        { opId:'new-duplicate-title', title:'Completed offline', date:'2026-12-26', completed:false },
        { opId:'new-invalid', title:'' }
      ]
    };
    const first = applyOfflinePackPush(dir,payload);
    assert.deepEqual(first.acknowledged, { reviews:['review-ok'], taskUpdates:['toggle-1','toggle-2'], newTasks:['new-done','new-duplicate-title'], noteUpdates:[], handoffs:[] });
    assert.equal(db.getManualTask('offline-task:new-done').status,'done');
    assert.equal(db.getManualTask('offline-task:new-done').date,'2026-12-26');
    assert.equal(db.getManualTask('offline-task:new-duplicate-title').status,'todo');
    assert.equal(buildOfflinePack(dir).cues.find(c=>c.id===cue.id).status,'stable');
    const retry = applyOfflinePackPush(dir,payload);
    assert.equal(retry.appliedCues,0);
    assert.equal(retry.createdTasksCount,0);
    assert.deepEqual(retry.acknowledged,first.acknowledged);
  } finally { fs.rmSync(dir,{ recursive:true, force:true }); }
});

test('Android offline pack consumes real wire schema and retains pending overlays', () => {
  const M = require('../android/app/src/main/assets/www/offline-model.js');
  const today = M.localDate();
  const now = new Date().toISOString();
  const pack = M.normalizePack({ today, packedAt: now,
    cues: [{id:'due',isDue:true}, {id:'later',isDue:false,dueDate:'2099-01-01'}, {id:'done',isDue:true}, {id:'paused',reviewSuspended:true,isDue:true}],
    tasks:[{id:'task',status:'todo'}],
    timetable:{today:[],all:[{dayOfWeek:0,subject:'Sunday'}]},
    examTracks:[{title:'Math',examDate:'2099-01-01'}] });
  const outbox = M.normalizeOutbox({ reviews:[{cueId:'done',reviewedAt:now}], taskUpdates:[{id:'task',status:'done'}],
    newTasks:[{opId:'nt',title:'Later',completed:true}] });
  assert.equal(pack.exportedAt,now);
  assert.equal(pack.timetable[0].dayOfWeek,0);
  assert.equal(pack.exams[0].title,'Math');
  assert.deepEqual(M.dueCues(pack,outbox,today).map(c=>c.id),['due']);
  assert.deepEqual(M.mergedTasks(pack,outbox).map(t=>t.status),['done','done']);
  assert.equal(M.timerRemaining({deadline:10000,remaining:60},9500),1);
  assert.equal(M.timerRemaining({deadline:10000,remaining:60},12500),0);
  assert.equal(M.timerRemaining({deadline:0,remaining:19},999999),19);
});

test('offline reviews preserve FSRS distinction for easy and good and export correct exam fields', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-offline-fsrs-'));
  try {
    const db = openLearningDb(dir);
    const good = db.createCue({ subjectName:'Math', unit:'Functions', prompt:'Good', answer:'A' });
    const easy = db.createCue({ subjectName:'Math', unit:'Functions', prompt:'Easy', answer:'B' });
    db.upsertExamTrack({ title:'P1', subject:'Pure', examDate:'2099-01-10', examTime:'13:30', targetPapers:8, completedPapers:3 });
    const reviewedAt = new Date().toISOString();
    const res = applyOfflinePackPush(dir,{reviews:[
      {opId:'good',cueId:good.id,grade:3,reviewedAt},
      {opId:'easy',cueId:easy.id,grade:4,reviewedAt}
    ]});
    assert.equal(res.appliedCues,2);
    const pack = buildOfflinePack(dir);
    assert.ok(pack.cues.find(x=>x.id===easy.id).intervalDays > pack.cues.find(x=>x.id===good.id).intervalDays);
    assert.equal(db.listCueReviews(easy.id,200)[0].fsrsGrade,4);
    assert.equal(pack.examTracks[0].subjectName,'Pure');
    assert.equal(pack.examTracks[0].totalPapers,8);
    assert.equal(pack.examTracks[0].completedPapers,3);
    assert.equal(pack.examTracks[0].examTime,'13:30');
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('partial offline push identifies failures and never acknowledges a changed replay as applied', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-offline-recovery-'));
  try {
    const db = openLearningDb(dir);
    const a = db.createCue({subjectName:'CS',unit:'Networks',prompt:'A',answer:'A'});
    const b = db.createCue({subjectName:'CS',unit:'Networks',prompt:'B',answer:'B'});
    const at = new Date().toISOString();
    const first = applyOfflinePackPush(dir,{reviews:[
      {opId:'same-review',cueId:a.id,grade:4,reviewedAt:at},
      {opId:'missing-review',cueId:'missing',grade:4,reviewedAt:at}
    ],newTasks:[{opId:'new-task',title:'Offline task',date:'2026-12-28',completed:false}]});
    assert.equal(first.appliedCues,1);
    assert.deepEqual(first.rejected,[{kind:'reviews',opId:'missing-review',code:'cue-missing'}]);
    const replay = applyOfflinePackPush(dir,{reviews:[
      {opId:'same-review',cueId:b.id,grade:4,reviewedAt:at}
    ],newTasks:[{opId:'new-task',title:'Offline task',date:'2026-12-28',completed:true,statusUpdatedAt:at}],
    taskUpdates:[{opId:'missing-task',id:'missing',status:'done',updatedAt:at}]});
    assert.equal(replay.appliedCues,0);
    assert.deepEqual(replay.acknowledged.reviews,[]);
    assert.deepEqual(replay.acknowledged.newTasks,[]);
    assert.equal(replay.rejected.find(x=>x.opId==='new-task').code,'task-status-conflict');
    assert.equal(replay.rejected.find(x=>x.opId==='missing-task').code,'task-missing');
    assert.equal(db.getManualTask('offline-task:new-task').status,'todo');
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('task status changes use the cached revision, not a fast phone clock, to protect newer Mac edits', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jy-offline-task-revision-'));
  try {
    const db=openLearningDb(dir);
    const task=db.createManualTasks([{title:'Original',date:'2026-12-28'}]).created[0];
    const before=buildOfflinePack(dir).tasks.find(t=>t.id===task.id);
    // Force a distinct snapshot revision (the local clock may be much faster).
    const stale = before.updatedAt === '2020-01-01T00:00:00.000Z' ? '2019-01-01T00:00:00.000Z' : '2020-01-01T00:00:00.000Z';
    db.updateManualTask(task.id,{title:'Edited on Mac'});
    const res=applyOfflinePackPush(dir,{taskUpdates:[{
      opId:'stale-base',id:task.id,status:'done',baseUpdatedAt:stale,updatedAt:'2099-01-01T00:00:00.000Z'
    }]});
    assert.equal(res.appliedTasks,0);
    assert.equal(res.conflicts[0].taskId,task.id);
    assert.equal(res.conflicts[0].kind,'taskUpdates');
    assert.equal(res.conflicts[0].opId,'stale-base');
    assert.equal(res.conflicts[0].localStatus,'done');
    assert.equal(res.conflicts[0].remoteStatus,'todo');
    assert.deepEqual(res.acknowledged.taskUpdates,[]);
    assert.equal(db.getManualTask(task.id).status,'todo');
    assert.equal(db.getManualTask(task.id).title,'Edited on Mac');
    // Force override resolves the conflict explicitly.
    const forced=applyOfflinePackPush(dir,{taskUpdates:[{
      opId:'stale-base-force',id:task.id,status:'done',baseUpdatedAt:stale,updatedAt:'2099-01-01T00:00:00.000Z',force:true
    }]});
    assert.equal(forced.appliedTasks,1);
    assert.deepEqual(forced.acknowledged.taskUpdates,['stale-base-force']);
    assert.equal(db.getManualTask(task.id).status,'done');
    // Reset back to todo to verify fresh-base slowClock flow
    db.updateManualTask(task.id,{status:'todo'});
    const refreshed = buildOfflinePack(dir).tasks.find(t=>t.id===task.id);
    const slowClock=applyOfflinePackPush(dir,{taskUpdates:[{
      opId:'fresh-base',id:task.id,status:'done',baseUpdatedAt:refreshed.updatedAt,updatedAt:'2020-01-01T00:00:00.000Z'
    }]});
    assert.equal(slowClock.appliedTasks,1);
    assert.equal(db.getManualTask(task.id).status,'done');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('multiple offline reviews of the same CUE produce distinct events in seq order and pack reports totalCues', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jy-offline-multi-rev-'));
  try {
    const db = openLearningDb(dir);
    const csCue = db.createCue({ subjectName: 'CS', unit: 'U1', prompt: 'P1', answer: 'A1' });
    db.createCue({ subjectName: 'Math', unit: 'U2', prompt: 'P2', answer: 'A2' });

    const fullPack = buildOfflinePack(dir);
    assert.equal(fullPack.totalCues, 2);
    assert.equal(fullPack.cachedCues, 2);
    assert.equal(fullPack.cuesOmitted, 0);
    assert.equal(fullPack.totalKnown, true);

    const csPack = buildOfflinePack(dir, { subject: 'CS' });
    assert.equal(csPack.cues.length, 1);
    assert.equal(csPack.totalCues, 1);
    assert.equal(csPack.cachedCues, 1);

    const sameTs = '2026-12-28T10:00:00.000Z';
    const push1 = applyOfflinePackPush(dir, {
      cueReviews: [
        { opId: 'rev-2', cueId: csCue.id, grade: 4, reviewedAt: sameTs, seq: 2 },
        { opId: 'rev-1', cueId: csCue.id, grade: 1, reviewedAt: sameTs, seq: 1 },
      ],
    });
    assert.equal(push1.appliedCues, 2);
    assert.equal(db.listCueReviews(csCue.id, 20).length, 2);

    const push2 = applyOfflinePackPush(dir, {
      cueReviews: [
        { opId: 'rev-2', cueId: csCue.id, grade: 4, reviewedAt: sameTs, seq: 2 },
        { opId: 'rev-1', cueId: csCue.id, grade: 1, reviewedAt: sameTs, seq: 1 },
      ],
    });
    assert.equal(push2.appliedCues, 0);
    assert.equal(db.listCueReviews(csCue.id, 20).length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
