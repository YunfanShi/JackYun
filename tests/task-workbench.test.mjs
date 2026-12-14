import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { CURRENT_SCHEMA_VERSION, openLearningDb } = require('../src/learning-db.cjs');
const { createDesktopHarness } = require('../src/agent-harness.cjs');
const { exportUnifiedBackup, applyUnifiedImport } = require('../src/unified-backup.cjs');

const SAMPLE_TIMETABLE = {
  version: 1,
  name: 'G10 Term 1',
  courses: [
    {
      id: 'al-pure-math-1-4',
      name: 'AL纯数 1-4 AL Pure Math 1-4',
      shortName: '纯数',
      color: '#3b82f6',
      sessions: [
        { day: 1, start: '08:00', end: '08:45', location: 'Rm3101', teacher: '谭老师' },
        { day: 1, start: '08:55', end: '09:40', location: 'Rm3101', teacher: '谭老师' },
        { day: 3, start: '15:15', end: '16:00', location: 'Rm3101', teacher: '谭老师' },
        { day: 5, start: '13:25', end: '14:10', location: 'Rm3101', teacher: '谭老师' },
      ],
    },
    {
      id: 'as-computer-science',
      name: 'AS计算机科学 AS Computer Science',
      shortName: '计算机',
      color: '#8b5cf6',
      sessions: [
        { day: 1, start: '14:10', end: '14:55', location: 'Rm3106', teacher: '辛老师' },
        { day: 4, start: '10:55', end: '11:40', location: 'Rm3106', teacher: '辛老师' },
      ],
    },
    {
      id: 'as-physics',
      name: 'AS物理 AS Physics',
      shortName: '物理',
      color: '#6366f1',
      sessions: [
        { day: 1, start: '18:00', end: '18:45', location: 'Rm3104', teacher: '李老师' },
      ],
    },
    {
      id: 'g10-self-study',
      name: 'G10 Self-study 高一自习',
      shortName: '自习',
      color: '#10b981',
      sessions: [
        { day: 1, start: '15:15', end: '16:00', location: 'Rm3101', teacher: '' },
      ],
    },
  ],
};

test('Schema v3 -> v4 lossless migration backfills legacy tasks without touching CUEs and protects against stale schedule sync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-v3-to-v4-'));
  try {
    // Manually construct a genuine Schema v3 learning.sqlite database
    const dbPath = join(dir, 'learning.sqlite');
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (1, 'init', '2026-12-01T00:00:00Z'), (2, 'backups', '2026-12-01T00:00:00Z'), (3, 'reviews', '2026-12-01T00:00:00Z');
      CREATE TABLE learning_state (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL, source_hash TEXT NOT NULL, raw_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE subjects (name TEXT PRIMARY KEY, cue_count INTEGER NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE cues (id TEXT PRIMARY KEY, subject_name TEXT NOT NULL, unit TEXT NOT NULL, prompt TEXT NOT NULL, answer TEXT NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE learning_sync_backups (id INTEGER PRIMARY KEY AUTOINCREMENT, source_hash TEXT NOT NULL, cue_count INTEGER NOT NULL, raw_json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE cue_reviews (id TEXT PRIMARY KEY, cue_id TEXT NOT NULL, task_key TEXT NOT NULL, subject_id TEXT NOT NULL, subject_name TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, reviewed_at TEXT NOT NULL, next_review_date TEXT NOT NULL, practice_only INTEGER NOT NULL, interval_days INTEGER NOT NULL, ease_factor REAL NOT NULL, payload_json TEXT NOT NULL);
      CREATE TABLE migration_state (id INTEGER PRIMARY KEY CHECK (id = 1), mode TEXT NOT NULL, migrated_at TEXT, last_verified_hash TEXT, verification_json TEXT, updated_at TEXT NOT NULL);
    `);
    const v3Cue = { id: 'cue-keep-1', subjectName: 'Pure Math', unit: 'P1-Unit2 Quadratics', prompt: 'Discriminant condition', answer: 'b^2 - 4ac', status: 'partial', nextReviewDate: '2026-12-07' };
    const v3State = {
      schemaVersion: 1,
      timetable: SAMPLE_TIMETABLE,
      learningCatalog: [{ id: 'pure-math', name: 'Pure Math', units: ['P1-Unit1 Algebraic Expressions', 'P1-Unit2 Quadratics'] }],
      cues: [v3Cue],
      cueReviews: [],
      manualTasks: [
        { id: 'legacy-t1', title: 'Legacy Math Homework', date: '2026-12-07', scopeBucket: 'today', priorityTier: 'must', category: 'homework', durationMinutes: 35, status: 'todo' },
      ],
      dailyTaskPlans: {
        '2026-12-07': { availableMinutes: 150, independentAccuracy: 82, weaknessResolved: 1, weaknessNote: 'Quadratics', memoNote: 'Solid' },
      },
      completions: {},
      cancellations: {},
    };
    rawDb.prepare('INSERT INTO cues VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      v3Cue.id, v3Cue.subjectName, v3Cue.unit, v3Cue.prompt, v3Cue.answer, v3Cue.status, JSON.stringify(v3Cue), '2026-12-06T10:00:00Z',
    );
    rawDb.prepare('INSERT INTO subjects VALUES (?, ?, ?)').run('Pure Math', 1, '2026-12-06T10:00:00Z');
    rawDb.prepare('INSERT INTO learning_state VALUES (1, 1, ?, ?, ?)').run('hash-v3', JSON.stringify(v3State), '2026-12-06T10:00:00Z');
    rawDb.close();

    // Open with upgraded v4 engine
    const db = openLearningDb(dir);
    assert.equal(db.getStats().schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(db.getStats().totalCues, 1);

    const planner = db.getTaskPlannerState({ date: '2026-12-07' });
    assert.equal(planner.todayTasks.length, 1);
    assert.equal(planner.todayTasks[0].id, 'legacy-t1');
    assert.equal(planner.plan.availableMinutes, 150);
    assert.equal(planner.plan.independentAccuracy, 82);

    // Create a brand new task in /study/tasks, then simulate /schedule syncing an older JSON snapshot with manualTasks: []
    db.createManualTasks([{ id: 'desktop-new-t2', title: 'CS Past Paper', date: '2026-12-07', scopeBucket: 'today', priorityTier: 'should', durationMinutes: 40 }]);
    db.syncFromWorkspaceJson(JSON.stringify({ ...v3State, manualTasks: [] }));

    const afterStaleSync = db.getTaskPlannerState({ date: '2026-12-07' });
    assert.equal(afterStaleSync.todayTasks.length, 2);
    assert.ok(afterStaleSync.todayTasks.some((t) => t.id === 'desktop-new-t2'));

    const exported = JSON.parse(db.exportWorkspaceJson());
    assert.equal(exported.cues.length, 1);
    assert.equal(exported.manualTasks.length, 2);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Course-driven task batch builder, bilingual smart parser, checklist subtasks, rrule recurrence rollover, and Pomodoro focus logging', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 7, 12) });
  const dir = mkdtempSync(join(tmpdir(), 'jy-ticktick-workbench-'));
  const restoreDir = mkdtempSync(join(tmpdir(), 'jy-ticktick-restore-'));
  try {
    const db = openLearningDb(dir);
    // 2026-12-07 is Monday (ISO day 1)
    const monday = '2026-12-07';
    db.syncFromWorkspaceJson(
      JSON.stringify({
        schemaVersion: 1,
        timetable: SAMPLE_TIMETABLE,
        learningCatalog: [
          { id: 'pure-math', name: 'Pure Math', units: ['P1-Unit1 Algebraic Expressions', 'P1-Unit2 Quadratics'] },
          { id: 'computer-science', name: 'Computer Science', units: ['Unit1 Information Representation', 'Unit4 Processor Fundamentals'] },
        ],
        cues: [
          { id: 'pm-1', subjectName: 'Pure Math', unit: 'P1-Unit2 Quadratics', prompt: 'Vertex form', answer: 'a(x-h)^2+k', status: 'unclear', nextReviewDate: '2026-12-07' },
          { id: 'cs-1', subjectName: 'Computer Science', unit: 'Unit4 Processor Fundamentals', prompt: 'Von Neumann registers', answer: 'PC, MAR, MDR, CIR, ACC', status: 'partial', nextReviewDate: '2026-12-07' },
        ],
      }),
    );

    // 1. Timetable Context automatically maps bilingual courses -> CUE subjects + due counts + units + self-study slots
    const st0 = db.getTaskPlannerState({ date: monday });
    assert.equal(st0.timetableContext.hasTimetable, true);
    assert.equal(st0.timetableContext.groupedDayCourses.length, 4);
    const pmCourse = st0.timetableContext.courses.find((c) => c.courseId === 'al-pure-math-1-4');
    assert.equal(pmCourse.cueSubject, 'Pure Math');
    assert.equal(pmCourse.dueCues, 1);
    assert.equal(pmCourse.units.length, 2);
    assert.ok(st0.timetableContext.studySlots.some((s) => s.kind === 'self-study' && s.startTime === '15:15'));

    // 2. Batch create tasks by checking timetable courses ("勾选哪个课 → 干什么事情")
    const batch = db.createTasksFromCheckedCourses({
      date: monday,
      scopeBucket: 'today',
      items: [
        {
          courseId: 'al-pure-math-1-4',
          actions: ['homework', 'cue-review'],
          unit: 'P1-Unit2 Quadratics',
          customTitle: 'Worksheet 3',
          start: '15:15',
          endTime: '15:50',
          recurrencePreset: 'course_days',
        },
        {
          courseId: 'as-computer-science',
          actions: ['unit-practice'],
          unit: 'Unit4 Processor Fundamentals',
        },
      ],
    });
    assert.equal(batch.created.length, 3);
    const mathHw = batch.created[0];
    assert.equal(mathHw.courseName, '纯数');
    assert.equal(mathHw.subject, 'Pure Math');
    assert.equal(mathHw.recurrenceRule, 'FREQ=WEEKLY;BYDAY=MO,WE,FR');
    assert.equal(mathHw.subtasks.length, 2);

    // 3. Checklist Subtask operations (toggle, add, delete)
    const toggled = db.manageTaskSubtask({
      taskId: mathHw.id,
      subAction: 'toggle',
      subtaskId: mathHw.subtasks[0].id,
    });
    assert.equal(toggled.task.subtasks[0].done, true);
    const addedSub = db.manageTaskSubtask({
      taskId: mathHw.id,
      subAction: 'add',
      title: '拍照归档错题到 CUE',
    });
    assert.equal(addedSub.task.subtasks.length, 3);

    // 4. Completing a recurring task spawns the next course-day occurrence (Wednesday 2026-12-09) with reset checklist!
    const completed = db.updateManualTask(mathHw.id, { status: 'done' });
    assert.equal(completed.task.status, 'done');
    assert.ok(completed.nextRecurringTask, 'Should spawn next recurring occurrence via rrule');
    assert.equal(completed.nextRecurringTask.date, '2026-12-09');
    assert.equal(completed.nextRecurringTask.subtasks.length, 3);
    assert.ok(completed.nextRecurringTask.subtasks.every((s) => s.done === false), 'Checklist must reset on recurring rollover');

    // 5. Bilingual Smart Quick-Add Parser
    const parsed = db.smartParseTask('物理 电磁感应大题 45m 明天 20:00 !1 #刷题 ~每天', monday);
    assert.equal(parsed.date, '2026-12-08');
    assert.equal(parsed.startTime, '20:00');
    assert.equal(parsed.durationMinutes, 45);
    assert.equal(parsed.priorityTier, 'must');
    assert.equal(parsed.isUrgent, true);
    assert.equal(parsed.category, 'independent');
    assert.deepEqual(parsed.tags, ['刷题']);
    assert.equal(parsed.recurrenceRule, 'FREQ=DAILY');
    assert.equal(parsed.matchedCourse?.courseId, 'as-physics');

    // 6. Native Focus / Pomodoro session time tracking
    const csTask = batch.created[2];
    const focusLogged = db.logTaskFocus(csTask.id, { minutes: 25, completedPomodoro: true, markDone: false });
    assert.equal(focusLogged.task.actualMinutes, 25);
    assert.equal(focusLogged.task.pomodoroCount, 1);
    assert.equal(focusLogged.task.status, 'in_progress');

    // 7. Agent Harness read & confirmed write integration
    const harness = createDesktopHarness(() => dir);
    harness.enforceSandbox('list_study_tasks', 'read-only');
    const overview = await harness.kernel.executeTool('list_study_tasks', { date: monday });
    assert.equal(overview.result.todayCourses.length, 4);
    assert.equal(overview.result.budget.focusedMinutesToday, 25);

    const appr = harness.createPendingApproval('sess-tt', 'create_study_task', {
      title: '核对汇编寻址模式笔记',
      subject: '计算机',
      date: monday,
      priorityTier: 'should',
      durationMinutes: 20,
      subtasks: ['整理立即寻址与直接寻址区别', '补充 1 张对比 CUE'],
    });
    assert.ok(appr.summary.includes('2个检查步骤'));
    const execOut = await harness.approveToolExecution({ sessionId: 'sess-tt', approvalId: appr.approvalId });
    assert.equal(execOut.result.task.courseId, 'as-computer-science');
    assert.equal(execOut.result.task.subtasks.length, 2);

    // 8. Unified backup & restore preserves normalized tasks + checklists across restart
    const backup = exportUnifiedBackup(dir);
    db.close();

    applyUnifiedImport(restoreDir, backup, '');
    const restoredDb = openLearningDb(restoreDir);
    const restoredState = restoredDb.getTaskPlannerState({ date: monday });
    assert.equal(restoredState.todayTasks.length, 4);
    assert.equal(restoredState.upcoming7DaysTasks.length, 1);
    assert.equal(restoredState.upcoming7DaysTasks[0].date, '2026-12-09');
    assert.equal(restoredState.budget.focusedMinutesToday, 25);
    restoredDb.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(restoreDir, { recursive: true, force: true });
  }
});

test('Custom duration up to 360m, multi-set counts (e.g. 2 sets of P1 papers), and multi-unit course batch generation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-task-multi-'));
  try {
    const db = openLearningDb(dir);
    db.syncFromWorkspaceJson(
      JSON.stringify({
        schemaVersion: 1,
        timetable: {
          version: 1,
          courses: [
            {
              id: 'al-pure-math-1-4',
              name: 'AL纯数 1-4 AL Pure Math 1-4',
              shortName: '纯数',
              color: '#3b82f6',
              sessions: [{ day: 1, start: '08:00', end: '09:40', location: 'Rm3101' }],
            },
          ],
        },
        learningCatalog: [
          { id: 'pure-math', name: 'Pure Math', units: ['P1-Unit1 Algebraic Expressions', 'P1-Unit2 Quadratics'] },
        ],
        cues: [],
      }),
    );

    const p1 = db.smartParseTask('纯数 刷2套 P1 卷子 75m !1', '2026-12-07');
    assert.equal(p1.durationMinutes, 75);
    assert.equal(p1.repeatCount, 2);
    assert.equal(p1.matchedCourse?.courseId, 'al-pure-math-1-4');

    const p2 = db.smartParseTask('物理 9702 模考 ×3 105m', '2026-12-07');
    assert.equal(p2.durationMinutes, 105);
    assert.equal(p2.repeatCount, 3);

    const multiBatch = db.createTasksFromCheckedCourses({
      date: '2026-12-07',
      scopeBucket: 'today',
      items: [
        {
          courseId: 'al-pure-math-1-4',
          actions: ['exam'],
          actionCounts: { exam: 2 },
          actionDurations: { exam: 75 },
          units: ['P1-Unit1 Algebraic Expressions', 'P1-Unit2 Quadratics'],
          customTitle: 'P1 真题卷',
          start: '19:00',
        },
      ],
    });
    assert.equal(multiBatch.created.length, 4);
    assert.equal(multiBatch.created[0].durationMinutes, 75);
    assert.ok(multiBatch.created[0].title.includes('#1'));
    assert.ok(multiBatch.created[1].title.includes('#2'));
    assert.equal(multiBatch.created[0].start, '19:00');
    assert.equal(multiBatch.created[0].endTime, '20:15');
    assert.equal(multiBatch.created[1].start, '20:15');
    assert.equal(multiBatch.created[1].endTime, '21:30');

    // Free-time blocks + weekday default inheritance across weeks
    db.saveDailyTaskPlan('2026-12-07', {
      freeBlocks: [
        { id: 'b1', start: '13:15', end: '14:00', label: '请假自习', overridesClass: true },
        { id: 'b2', start: '21:00', end: '21:45', label: '晚自习二' },
        { id: 'b3', start: '22:00', end: '23:00', label: '晚自习三' },
      ],
      freeBlocksConfirmed: true,
      saveAsWeekdayDefault: true,
    });
    const nextMondayState = db.getTaskPlannerState({ date: '2026-12-14' });
    assert.equal(nextMondayState.plan.freeBlocksSource, 'weekday-default');
    assert.equal(nextMondayState.plan.availableMinutes, 150);
    assert.equal(nextMondayState.plan.freeBlocks.length, 3);

    // Completion actual-time logging & historical duration estimation
    db.updateManualTask(multiBatch.created[0].id, {
      status: 'done',
      actualMinutes: 82,
      efficiencyRating: 'overtime',
      completionNote: 'P1 第8题微积分卡壳',
    });
    const statsState = db.getTaskPlannerState({ date: '2026-12-07' });
    assert.equal(statsState.durationStats.todayCompletedLog.length, 1);
    assert.equal(statsState.durationStats.todayCompletedLog[0].actualMinutes, 82);
    assert.equal(statsState.durationStats.estimates['course:al-pure-math-1-4:exam'].avgActualMinutes, 82);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('saving a focus session returns the task to To Do in the same database operation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jy-save-focus-'));
  const db = openLearningDb(dir);
  try {
    const { created: [task] } = db.createManualTasks([{ title: 'Review CPU interrupts' }]);
    db.updateManualTask(task.id, { status: 'in_progress' });
    const saved = db.logTaskFocus(task.id, { minutes: 12, returnToTodo: true }).task;
    assert.equal(saved.status, 'todo');
    assert.equal(saved.actualMinutes, 12);
    assert.equal(saved.pomodoroCount, 0);

    db.updateManualTask(task.id, { status: 'in_progress' });
    const completed = db.logTaskFocus(task.id, { minutes: 0, markDone: true }).task;
    assert.equal(completed.status, 'done');
    assert.equal(completed.actualMinutes, 12);
    assert.equal(completed.pomodoroCount, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
