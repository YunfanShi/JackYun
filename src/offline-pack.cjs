'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { openLearningDb, isCueDueOnDate, localDateKey } = require('./learning-db.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const { collectOfflineNotes, applyOfflineNote, applyStudyHandoff, readStudyHandoff } = require('./offline-notes.cjs');

function mapGradeToStatus(grade) {
  const g = Number(grade);
  if (g === 1) return 'unclear';
  if (g === 2) return 'partial';
  if (g === 3 || g === 4) return 'stable';
  return '';
}

// Authenticated packs identify a particular database across DHCP/hotspot address changes.
function getOfflineHostId(dataDir) {
  const file = path.join(dataDir, 'offline-host-id');
  try { return fs.readFileSync(file, 'utf8').trim(); }
  catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const id = randomUUID();
    try { fs.writeFileSync(file, id, { flag: 'wx', mode: 0o600 }); return id; }
    catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      return fs.readFileSync(file, 'utf8').trim();
    }
  }
}

function buildOfflinePack(dataDir, options = {}) {
  const ldb = openLearningDb(dataDir);
  const fdb = openFocusDb(dataDir);
  const today = typeof options.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.today)
    ? options.today
    : localDateKey();

  let rawCues = [];
  let totalCues = 0;
  let totalKnown = false;
  const subjectFilter = typeof options.subject === 'string' && options.subject.trim() && options.subject.trim() !== '全部'
    ? options.subject.trim()
    : '';
  const snapshot = typeof ldb.exportWorkspaceSnapshot === 'function' ? ldb.exportWorkspaceSnapshot() : null;
  if (snapshot && typeof snapshot.raw === 'string' && snapshot.raw.trim()) {
    try {
      const parsed = JSON.parse(snapshot.raw);
      if (Array.isArray(parsed?.cues)) {
        rawCues = parsed.cues;
        totalKnown = true;
      } else if (Array.isArray(parsed?.schedule?.cues)) {
        rawCues = parsed.schedule.cues;
        totalKnown = true;
      }
    } catch {
      // Fall back to queryCues below
    }
  }
  if (!totalKnown && typeof ldb.queryCues === 'function') {
    let firstPageTotal = null;
    for (let offset = 0; offset < 2000; offset += 200) {
      const page = ldb.queryCues({ limit: 200, offset, ...(subjectFilter ? { subject: subjectFilter } : {}) });
      if (offset === 0 && Number.isFinite(Number(page?.total))) {
        firstPageTotal = Number(page.total);
      }
      const items = Array.isArray(page?.items) ? page.items : Array.isArray(page?.cues) ? page.cues : [];
      if (items.length === 0) break;
      rawCues.push(...items);
      if (items.length < 200) break;
    }
    if (firstPageTotal !== null) {
      totalCues = firstPageTotal;
      totalKnown = true;
    } else {
      const probe = ldb.queryCues({ limit: 1, offset: 0, ...(subjectFilter ? { subject: subjectFilter } : {}) });
      if (Number.isFinite(Number(probe?.total))) {
        totalCues = Number(probe.total);
        totalKnown = true;
      }
    }
  }
  if (subjectFilter) {
    rawCues = rawCues.filter((c) => String(c?.subjectName || '未分类').trim() === subjectFilter);
    if (!totalKnown || totalCues < rawCues.length || snapshot) {
      totalCues = rawCues.length;
      totalKnown = true;
    }
  } else if (!totalKnown || snapshot) {
    totalCues = rawCues.length;
    totalKnown = true;
  }
  totalCues = Math.max(totalCues, rawCues.length);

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
    prompt: String(c.prompt || ''),
    subtitle: String(c.subtitle || '').slice(0, 300),
    answer: String(c.answer || ''),
    choices: Array.isArray(c.choices) ? c.choices.map(String) : [],
    ...(Number.isInteger(c.correctChoice) ? { correctChoice: c.correctChoice } : {}),
    masteredIntervalDays: Number(c.masteredIntervalDays || 0),
    markingPoints: Array.isArray(c.markingPoints) ? c.markingPoints.map((p) => String(p)) : [],
    status: String(c.status || ''),
    dueDate: String(c.nextReviewDate || ''),
    isDue: isCueDueOnDate(c, today),
    reviewSuspended: c.reviewSuspended === true,
    snoozeUntil: String(c.snoozeUntil || ''),
    reviewSkippedOn: String(c.reviewSkippedOn || ''),
    lastReviewedAt: String(c.lastReviewedAt || ''),
    streak: Number(c.streak || 0),
    fsrsReps: Number(c.fsrsReps || 0),
    intervalDays: Number(c.intervalDays || 0),
    rating: c.status === 'stable' ? 4 : c.status === 'partial' ? 2 : c.status === 'unclear' ? 1 : 0,
    updatedAt: String(c.updatedAt || ''),
  }));

  const rawTasksRes = typeof ldb.listManualTasks === 'function' ? ldb.listManualTasks({ limit: 300 }) : [];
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
      updatedAt: String(t.updatedAt || ''),
    }));

  const rawExamsRes = typeof ldb.listExamTracks === 'function' ? ldb.listExamTracks() : [];
  const rawExams = Array.isArray(rawExamsRes) ? rawExamsRes : Array.isArray(rawExamsRes?.tracks) ? rawExamsRes.tracks : [];
  const examTracks = rawExams.slice(0, 50).map((e) => ({
    id: String(e.id || ''),
    title: String(e.title || ''),
    subjectName: String(e.subjectName || e.subject || ''),
    examDate: String(e.examDate || ''),
    examTime: String(e.examTime || ''),
    location: String(e.location || ''),
    totalPapers: Number(e.targetPapers ?? e.totalPapers ?? 0),
    paperUnit: String(e.paperUnit || '套'),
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
    hostId: getOfflineHostId(dataDir),
    packedAt: new Date().toISOString(),
    today,
    cues,
    totalCues,
    cachedCues: cues.length,
    cuesOmitted: Math.max(0, totalCues - cues.length),
    totalKnown: true,
    tasks,
    tasksOmitted: Math.max(0, Number(rawTasksRes?.total || rawTasks.length) - rawTasks.length),
    examTracks,
    timetable,
    ...collectOfflineNotes(dataDir),
    handoff: readStudyHandoff(dataDir),
  };
}

function applyOfflinePackPush(dataDir, body = {}) {
  const ldb = openLearningDb(dataDir);
  if (body.hostId != null && body.hostId !== getOfflineHostId(dataDir)) {
    throw new Error('离线记录属于其他 Mac 主机');
  }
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

  let appliedNotes = 0;
  let appliedHandoffs = 0;
  let appliedCues = 0;
  let appliedTasks = 0;
  let createdTasksCount = 0;
  let skipped = 0;
  const acknowledged = { reviews: [], taskUpdates: [], newTasks: [], noteUpdates: [], handoffs: [] };
  const conflicts = [];
  // Return machine-readable per-operation failures, never note content or internal exceptions.
  const rejected = [];
  const reject = (kind, op, code) => {
    if (typeof op?.opId === 'string' && op.opId && rejected.length < 1000)
      rejected.push({ kind, opId: op.opId.slice(0, 120), code });
  };
  const ack = (kind, op) => {
    if (typeof op?.opId === 'string' && op.opId) acknowledged[kind].push(op.opId);
  };

  const sortedReviews = [...cueReviews].sort((a, b) => {
    const tDiff = String(a?.reviewedAt || '').localeCompare(String(b?.reviewedAt || ''));
    if (tDiff !== 0) return tDiff;
    return Number(a?.seq || 0) - Number(b?.seq || 0);
  });
  for (const rev of sortedReviews) {
    const cueId = typeof rev?.cueId === 'string' ? rev.cueId.trim() : '';
    const status = ['stable', 'partial', 'unclear'].includes(rev?.status) ? rev.status : mapGradeToStatus(rev?.grade);
    if (!cueId || !status) { skipped++; reject('reviews', rev, 'invalid-review'); continue; }
    if (!ldb.getCue(cueId)) { skipped++; reject('reviews', rev, 'cue-missing'); continue; }
    if (!Number.isFinite(Date.parse(rev?.reviewedAt))) { skipped++; reject('reviews',rev,'invalid-time'); continue; }
    const reviewedAt = rev.reviewedAt;
    const reviewId = rev?.opId ? `offline:${String(rev.opId).slice(0, 120)}` : `offline:${cueId}:${reviewedAt}`;
    try {
      const replay = ldb.hasCueReview(reviewId);
      // Ask the DB to validate the existing review ID against its original content.
      ldb.recordCueReview({ id: reviewId, cueId, status, ...(mapGradeToStatus(rev?.grade) === status ? { grade: Number(rev.grade) } : {}), reviewedAt, preserveNewer: true, note: '离线随身包回传' });
      if (replay) skipped++; else appliedCues++;
      ack('reviews', rev);
    } catch { skipped++; reject('reviews', rev, 'review-write-failed'); }
  }

  const taskById = new Map((ldb.listManualTasks()?.tasks || []).map(t => [String(t.id), t]));
  const groups = new Map();
  for (const upd of taskUpdates) {
    const id = String(upd?.taskId || upd?.id || '').trim();
    if (!id) { skipped++; reject('taskUpdates', upd, 'invalid-task'); continue; }
    const group = groups.get(id) || [];
    group.push(upd); groups.set(id, group);
  }
  for (const [id, group] of groups) {
    group.sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
    const upd = group.at(-1);
    const existing = ldb.getManualTask(id);
    const nextStatus = ['done', 'todo'].includes(upd.status) ? upd.status : (upd.done || upd.completed) ? 'done' : 'todo';
    if (!existing) { skipped += group.length; group.forEach(op => reject('taskUpdates', op, 'task-missing')); continue; }
    if (existing.status === nextStatus) {
      skipped += group.length; group.forEach(op => ack('taskUpdates', op)); continue;
    }
    if (!Number.isFinite(Date.parse(upd.updatedAt))) { skipped += group.length; group.forEach(op => reject('taskUpdates', op, 'invalid-time')); continue; }
    // Prefer the snapshot revision over wall-clock ordering: phone and Mac clocks
    // can differ, and a device offline for days should not overwrite a later Mac edit.
    const hasBase = typeof upd.baseUpdatedAt === 'string' && Number.isFinite(Date.parse(upd.baseUpdatedAt));
    const snapshotChanged = hasBase ? upd.baseUpdatedAt !== existing.updatedAt :
      Date.parse(existing.updatedAt) > Date.parse(upd.updatedAt) + 1000;
    if (snapshotChanged && upd.force !== true) {
      skipped += group.length;
      conflicts.push({
        kind: 'taskUpdates',
        opId: typeof upd.opId === 'string' ? upd.opId : '',
        taskId: id,
        title: existing.title,
        localStatus: nextStatus,
        remoteStatus: existing.status,
        localUpdatedAt: upd.updatedAt,
        remoteUpdatedAt: existing.updatedAt,
        reason: 'Mac has a newer edit',
      });
      continue;
    }
    try {
      const receiptId = typeof upd.opId === 'string' && upd.opId ? 'offline-status:' + createHash('sha256').update(upd.opId).digest('hex') : undefined;
      ldb.updateManualTask(id, { status: nextStatus }, receiptId);
      appliedTasks++; group.forEach(op => ack('taskUpdates', op));
    } catch { skipped += group.length; group.forEach(op => reject('taskUpdates', op, 'task-write-failed')); }
  }

  for (const item of createdTasks) {
    const title = typeof item?.title === 'string' ? item.title.trim() : '';
    if (!title) { skipped++; reject('newTasks', item, 'invalid-task'); continue; }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(item?.date || '') ? item.date : localDateKey();
    const id = typeof item.opId === 'string' && item.opId ? `offline-task:${item.opId.slice(0, 85)}` : '';
    if (id && (taskById.has(id) || ldb.getManualTask(id))) {
      // A lost response may be followed by a local toggle before retry. Do not
      // acknowledge a changed completion as applied, nor overwrite a Mac edit.
      const existing = ldb.getManualTask(id);
      const desired = item.completed || item.status === 'done' ? 'done' : 'todo';
      if (existing && existing.status !== desired) {
        skipped++; reject('newTasks', item, 'task-status-conflict'); continue;
      }
      skipped++; ack('newTasks', item); continue;
    }
    if (!id && [...taskById.values()].some(t => t.date === date && t.title === title)) { skipped++; continue; }
    try {
      const result = ldb.createManualTasks([{
        ...(id ? { id } : {}), title, date, scopeBucket: 'today',
        status: item.completed || item.status === 'done' ? 'done' : 'todo',
        priorityTier: item?.priorityTier === 'must' ? 'must' : 'should',
        durationMinutes: Number.isFinite(Number(item.durationMinutes)) ? Math.max(5, Math.min(240, Number(item.durationMinutes))) : 25,
        subject: typeof item.subject === 'string' ? item.subject.trim().slice(0, 80) : '',
      }]);
      const created = result.created?.[0];
      if (!created) { skipped++; reject('newTasks', item, 'task-write-failed'); continue; }
      taskById.set(created.id, created);
      createdTasksCount++; ack('newTasks', item);
    } catch { skipped++; reject('newTasks', item, 'task-write-failed'); }
  }

  for (const op of Array.isArray(body.noteUpdates) ? body.noteUpdates : []) {
    try {
      const result = applyOfflineNote(dataDir, op);
      if (result.applied) appliedNotes++; else skipped++;
      if (result.conflict) conflicts.push({ ...result.conflict, opId: op.opId });
      ack('noteUpdates', op);
    } catch { skipped++; reject('noteUpdates', op, 'note-write-failed'); }
  }
  for (const op of Array.isArray(body.handoffs) ? body.handoffs : []) {
    try {
      const noteConflict = op?.kind === 'note' ? conflicts.find(c => c.kind === 'note' && c.filename === op.targetId) : null;
      const resolved = noteConflict ? { ...op, targetId: noteConflict.copy } : op;
      if (applyStudyHandoff(dataDir, resolved)) appliedHandoffs++; else skipped++;
      ack('handoffs', op);
    } catch { skipped++; reject('handoffs', op, 'handoff-invalid'); }
  }

  return {
    ok: true,
    appliedNotes,
    appliedHandoffs,
    appliedCues,
    appliedTasks,
    createdTasksCount,
    skipped,
    acknowledged,
    rejected,
    conflicts,
  };
}

module.exports = {
  buildOfflinePack,
  applyOfflinePackPush,
  readStudyHandoff,
};
