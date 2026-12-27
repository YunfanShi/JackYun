'use strict';

const { openLearningDb, isCueDueOnDate, localDateKey } = require('./learning-db.cjs');
const { openFocusDb } = require('./focus-db.cjs');

function mapGradeToStatus(grade) {
  const g = Number(grade);
  if (g === 1) return 'unclear';
  if (g === 2) return 'partial';
  if (g === 3 || g === 4) return 'stable';
  return '';
}

function buildOfflinePack(dataDir, options = {}) {
  const ldb = openLearningDb(dataDir);
  const fdb = openFocusDb(dataDir);
  const today = typeof options.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.today)
    ? options.today
    : localDateKey();

  let rawCues = [];
  const snapshot = typeof ldb.exportWorkspaceSnapshot === 'function' ? ldb.exportWorkspaceSnapshot() : null;
  if (snapshot && typeof snapshot.raw === 'string' && snapshot.raw.trim()) {
    try {
      const parsed = JSON.parse(snapshot.raw);
      if (Array.isArray(parsed?.cues)) rawCues = parsed.cues;
      else if (Array.isArray(parsed?.schedule?.cues)) rawCues = parsed.schedule.cues;
    } catch {
      // Fall back to queryCues below
    }
  }
  if (rawCues.length === 0 && typeof ldb.queryCues === 'function') {
    for (let offset = 0; offset < 2000; offset += 200) {
      const page = ldb.queryCues({ limit: 200, offset });
      const items = Array.isArray(page?.items) ? page.items : Array.isArray(page?.cues) ? page.cues : [];
      if (items.length === 0) break;
      rawCues.push(...items);
      if (items.length < 200) break;
    }
  }

  // Prioritize due & weak cards first so mobile flashcard runner starts with highest-value cards
  const sortedCues = [...rawCues].sort((a, b) => {
    const aDue = isCueDueOnDate(a, today) ? 1 : 0;
    const bDue = isCueDueOnDate(b, today) ? 1 : 0;
    if (aDue !== bDue) return bDue - aDue;
    const rank = (s) => (s === 'unclear' ? 0 : s === 'partial' ? 1 : s === 'stable' ? 3 : 2);
    const rDiff = rank(a?.status) - rank(b?.status);
    if (rDiff !== 0) return rDiff;
    return String(b?.updatedAt || '').localeCompare(String(a?.updatedAt || ''));
  });

  const cues = sortedCues.slice(0, 2000).map((c) => ({
    id: String(c.id || ''),
    subjectName: String(c.subjectName || '未分类'),
    unit: String(c.unit || ''),
    prompt: String(c.prompt || '').slice(0, 800),
    subtitle: String(c.subtitle || '').slice(0, 300),
    answer: String(c.answer || '').slice(0, 2000),
    markingPoints: Array.isArray(c.markingPoints) ? c.markingPoints.slice(0, 12).map((p) => String(p)) : [],
    status: String(c.status || ''),
    dueDate: String(c.nextReviewDate || ''),
    isDue: isCueDueOnDate(c, today),
    streak: Number(c.streak || 0),
    rating: c.status === 'stable' ? 4 : c.status === 'partial' ? 2 : c.status === 'unclear' ? 1 : 0,
    updatedAt: String(c.updatedAt || ''),
  }));

  const rawTasksRes = typeof ldb.listManualTasks === 'function' ? ldb.listManualTasks() : [];
  const rawTasks = Array.isArray(rawTasksRes) ? rawTasksRes : Array.isArray(rawTasksRes?.tasks) ? rawTasksRes.tasks : [];
  const tasks = rawTasks
    .filter((t) => t && t.status !== 'cancelled')
    .slice(0, 400)
    .map((t) => ({
      id: String(t.id || ''),
      title: String(t.title || ''),
      subject: String(t.subject || t.courseName || ''),
      status: String(t.status || 'todo'),
      priority: String(t.priorityTier || 'should'),
      durationMinutes: Number(t.durationMinutes || 25),
      dueDate: String(t.date || ''),
    }));

  const rawExamsRes = typeof ldb.listExamTracks === 'function' ? ldb.listExamTracks() : [];
  const rawExams = Array.isArray(rawExamsRes) ? rawExamsRes : Array.isArray(rawExamsRes?.tracks) ? rawExamsRes.tracks : [];
  const examTracks = rawExams.slice(0, 50).map((e) => ({
    id: String(e.id || ''),
    title: String(e.title || ''),
    subjectName: String(e.subjectName || ''),
    examDate: String(e.examDate || ''),
    totalPapers: Number(e.totalPapers || 0),
    completedPapers: Number(e.completedPapers || 0),
  }));

  let timetable = { today: [], all: [] };
  try {
    const live = typeof fdb.getLiveTimetableStatus === 'function' ? fdb.getLiveTimetableStatus() : null;
    timetable = {
      today: Array.isArray(live?.todayEntries) ? live.todayEntries : [],
      all: typeof fdb.listTimetable === 'function' ? fdb.listTimetable() : [],
    };
  } catch {
    // Non-fatal timetable fallback
  }

  return {
    ok: true,
    version: 2,
    packedAt: new Date().toISOString(),
    today,
    cues,
    tasks,
    examTracks,
    timetable,
  };
}

function applyOfflinePackPush(dataDir, body = {}) {
  const ldb = openLearningDb(dataDir);
  const cueReviews = Array.isArray(body.cueReviews)
    ? body.cueReviews
    : Array.isArray(body.reviews)
      ? body.reviews
      : [];
  const taskUpdates = Array.isArray(body.taskUpdates) ? body.taskUpdates : [];
  const createdTasks = Array.isArray(body.createdTasks)
    ? body.createdTasks
    : Array.isArray(body.newTasks)
      ? body.newTasks
      : [];

  let appliedCues = 0;
  let appliedTasks = 0;
  let createdTasksCount = 0;
  let skipped = 0;

  for (const rev of cueReviews) {
    const cueId = typeof rev?.cueId === 'string' ? rev.cueId.trim() : '';
    const status = typeof rev?.status === 'string' && ['stable', 'partial', 'unclear'].includes(rev.status)
      ? rev.status
      : mapGradeToStatus(rev?.grade);
    if (!cueId || !status) {
      skipped += 1;
      continue;
    }
    const reviewedAt = typeof rev?.reviewedAt === 'string' && Number.isFinite(Date.parse(rev.reviewedAt))
      ? rev.reviewedAt
      : new Date().toISOString();
    const reviewId = typeof rev?.opId === 'string' && rev.opId.trim()
      ? `offline:${rev.opId.trim().slice(0, 120)}`
      : `offline:${cueId}:${reviewedAt}`;
    try {
      // Idempotency check: skip if this exact reviewId was already recorded
      const recent = typeof ldb.listCueReviews === 'function' ? ldb.listCueReviews(cueId, 30) : [];
      if (Array.isArray(recent) && recent.some((r) => r && r.id === reviewId)) {
        skipped += 1;
        continue;
      }
      ldb.recordCueReview({
        id: reviewId,
        cueId,
        status,
        reviewedAt,
        note: typeof rev?.note === 'string' ? rev.note.slice(0, 400) : '离线随身包回传',
      });
      appliedCues += 1;
    } catch {
      skipped += 1;
    }
  }

  const existingTasksForUpdRes = taskUpdates.length > 0 && typeof ldb.listManualTasks === 'function' ? ldb.listManualTasks() : [];
  const existingTasksForUpd = Array.isArray(existingTasksForUpdRes)
    ? existingTasksForUpdRes
    : Array.isArray(existingTasksForUpdRes?.tasks)
      ? existingTasksForUpdRes.tasks
      : [];
  const taskById = new Map(existingTasksForUpd.map((t) => [String(t.id || ''), t]));

  for (const upd of taskUpdates) {
    const taskId = typeof upd?.taskId === 'string'
      ? upd.taskId.trim()
      : typeof upd?.id === 'string'
        ? upd.id.trim()
        : '';
    if (!taskId) {
      skipped += 1;
      continue;
    }
    // Newer-wins conflict check: if Mac task was modified AFTER the offline edit, keep Mac's newer state
    const existingTask = taskById.get(taskId);
    const updMs = typeof upd?.updatedAt === 'string' ? Date.parse(upd.updatedAt) : NaN;
    const localMs = existingTask && typeof existingTask.updatedAt === 'string' ? Date.parse(existingTask.updatedAt) : NaN;
    if (Number.isFinite(updMs) && Number.isFinite(localMs) && localMs > updMs + 1000) {
      skipped += 1;
      continue;
    }
    const nextStatus = upd.status === 'done' || upd.status === 'todo'
      ? upd.status
      : (upd.done || upd.completed)
        ? 'done'
        : 'todo';
    try {
      ldb.updateManualTask(taskId, { status: nextStatus });
      appliedTasks += 1;
    } catch {
      skipped += 1;
    }
  }

  if (createdTasks.length > 0 && typeof ldb.createManualTasks === 'function') {
    const existingRes = typeof ldb.listManualTasks === 'function' ? ldb.listManualTasks() : [];
    const existing = Array.isArray(existingRes) ? existingRes : Array.isArray(existingRes?.tasks) ? existingRes.tasks : [];
    const existingKeys = new Set(existing.map((t) => `${String(t.date || '')}::${String(t.title || '').trim().toLowerCase()}`));
    const toCreate = [];
    for (const item of createdTasks.slice(0, 50)) {
      const title = typeof item?.title === 'string' ? item.title.trim() : '';
      if (!title) {
        skipped += 1;
        continue;
      }
      const date = typeof item?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : localDateKey();
      const dedupeKey = `${date}::${title.toLowerCase()}`;
      if (existingKeys.has(dedupeKey)) {
        skipped += 1;
        continue;
      }
      existingKeys.add(dedupeKey);
      toCreate.push({
        title: title.slice(0, 180),
        date,
        scopeBucket: 'today',
        priorityTier: item?.priorityTier === 'must' ? 'must' : 'should',
        durationMinutes: Number.isFinite(Number(item?.durationMinutes)) ? Math.max(5, Math.min(240, Number(item.durationMinutes))) : 25,
        subject: typeof item?.subject === 'string' ? item.subject.trim().slice(0, 80) : '',
      });
    }
    if (toCreate.length > 0) {
      try {
        const res = ldb.createManualTasks(toCreate);
        createdTasksCount = Array.isArray(res?.created) ? res.created.length : toCreate.length;
      } catch {
        skipped += toCreate.length;
      }
    }
  }

  return {
    ok: true,
    appliedCues,
    appliedTasks,
    createdTasksCount,
    skipped,
  };
}

module.exports = {
  buildOfflinePack,
  applyOfflinePackPush,
};
