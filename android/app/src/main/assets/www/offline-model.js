(function(root) {
  'use strict';
  const array = value => Array.isArray(value) ? value : [];
  function localDate(date = new Date()) {
    return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
  }
  function normalizePack(raw = {}) {
    return { cues: array(raw.cues), tasks: array(raw.tasks), notes: array(raw.notes),
      notesOmitted: Number(raw.notesOmitted || 0), cuesOmitted: Number(raw.cuesOmitted || 0), tasksOmitted: Number(raw.tasksOmitted || 0), hostId: raw.hostId || '', handoff: raw.handoff || null,
      timetable: Array.isArray(raw.timetable) ? raw.timetable : array(raw.timetable?.all),
      exams: array(raw.examTracks ?? raw.exams),
      exportedAt: raw.packedAt || raw.exportedAt || raw.generatedAt || null, today: raw.today || '' };
  }
  function normalizeOutbox(raw = {}) {
    return { reviews: array(raw.reviews), taskUpdates: array(raw.taskUpdates), newTasks: array(raw.newTasks), noteUpdates: array(raw.noteUpdates), handoffs: array(raw.handoffs) };
  }
  function mergedTasks(pack, outbox) {
    const updates = new Map(outbox.taskUpdates.map(t => [String(t.taskId || t.id), t]));
    const createdIds = new Set(pack.tasks.map(t=>String(t.id)));
    return [...pack.tasks.map(t => {
      const u = updates.get(String(t.id));
      return u ? { ...t, completed: !!(u.completed || u.status === 'done'), status: u.status || (u.completed ? 'done' : 'todo') } : t;
    }), ...outbox.newTasks.filter(t => !createdIds.has('offline-task:'+String(t.opId).slice(0,85))).map(t => ({ ...t, id: t.opId, _isNew: true, dueDate: t.date || '', status: t.completed ? 'done' : 'todo' }))];
  }
  function mergedNotes(pack, outbox) {
    const notes = new Map(array(pack.notes).map(n => [n.filename, n]));
    for (const op of array(outbox.noteUpdates)) {
      const existing = notes.get(op.filename);
      notes.set(op.filename, { ...existing, filename:op.filename, title:op.content.match(/^# +(.+)$/m)?.[1] || op.filename.replace(/\.md$/, ''), content:op.content,
        revision:op.baseRevision, updatedAt:op.updatedAt, pending:true });
    }
    return [...notes.values()].sort((a,b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }
  function dueOn(c, date) {
    const last = Date.parse(c.lastReviewedAt);
    const updated = Date.parse(c.updatedAt);
    const changed = Number.isFinite(last) && Number.isFinite(updated) && updated > last;
    if (c.masteredIntervalDays && c.status === 'stable' && c.dueDate > date && !changed) return false;
    if (changed || (c.dueDate && c.dueDate < date)) return true;
    if (Number.isFinite(last) && localDate(new Date(last)) >= date) return false;
    if (!c.dueDate || c.dueDate <= date) return true;
    if (!Number.isFinite(last)) return false;
    const ceiling = new Date(last);
    ceiling.setDate(ceiling.getDate() + 180);
    return localDate(ceiling) <= date;
  }
  function dueCues(pack, outbox, date = localDate()) {
    const reviewed = new Set(outbox.reviews.filter(r => localDate(new Date(r.reviewedAt)) === date).map(r => r.cueId));
    return pack.cues.filter(c => c.id && !c.reviewSuspended && !(c.snoozeUntil > date) && c.reviewSkippedOn !== date &&
      !reviewed.has(c.id) && (pack.today === date ? c.isDue !== false : dueOn(c,date)));
  }
  function reviewedTodayIds(pack, outbox, date = localDate()) {
    const ids = new Set(pack.cues.filter(c => c.lastReviewedAt && localDate(new Date(c.lastReviewedAt)) === date).map(c => c.id));
    for (const r of outbox.reviews) if (localDate(new Date(r.reviewedAt)) === date) ids.add(r.cueId);
    return ids;
  }
  function dailySession(pack, outbox, limit = 25, date = localDate()) {
    const reviewed = reviewedTodayIds(pack, outbox, date);
    const remaining = dueCues(pack, outbox, date);
    // Study budget is a mobile session choice, not a change to FSRS scheduling.
    return { completed: reviewed.size, totalDue: remaining.length,
      cards: remaining.slice(0, Math.max(0, limit - reviewed.size)) };
  }
  function filterTasks(tasks, mode, date = localDate()) {
    return tasks.map((task,index) => ({task,index})).filter(({task:t}) => {
      const done = t.completed || t.status === 'done';
      if (mode === 'completed') return done;
      if (mode === 'today') return !done && (!t.dueDate || t.dueDate <= date);
      if (mode === 'upcoming') return !done && t.dueDate > date;
      return true;
    });
  }
  function search(pack, outbox, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const match = (...fields) => fields.join(' ').toLowerCase().includes(q);
    return [
      ...pack.cues.filter(c => match(c.prompt,c.question,c.subjectName,c.unit)).map(c => ({kind:'cue',id:c.id,title:c.prompt || c.question || 'CUE'})),
      ...mergedNotes(pack,outbox).filter(n => match(n.title,n.filename,n.content)).map(n => ({kind:'note',id:n.filename,title:n.title || n.filename})),
      ...mergedTasks(pack,outbox).filter(t => match(t.title,t.subject)).map(t => ({kind:'task',id:t.id,title:t.title}))
    ].slice(0,30);
  }
  const issueLabels = {
    'invalid-review':'复习评级或卡片编号无效', 'cue-missing':'Mac 上找不到该 CUE',
    'review-write-failed':'复习记录未写入', 'invalid-task':'待办信息无效', 'task-missing':'Mac 上找不到该待办',
    'invalid-time':'操作时间无效', 'task-write-failed':'待办未写入', 'task-status-conflict':'待办已在 Mac 创建，但状态不一致。核对 Mac 后再处理。',
    'note-write-failed':'笔记未写入，请核对文件版本', 'handoff-invalid':'学习接力无效',
    'transport-failed':'传输失败，记录仍保留', 'not-acknowledged':'Mac 尚未确认'
  };
  function pendingOperations(pack,outbox,issues=[]) {
    const lookup = new Map(array(issues).map(x=>[x.kind+':'+x.opId,x.code]));
    const cues = new Map(pack.cues.map(c=>[c.id,c.prompt || c.question]));
    const tasks = new Map(pack.tasks.map(t=>[t.id,t.title]));
    const rows=[];
    for (const [kind, ops] of Object.entries(outbox)) for (const op of array(ops)) {
      const id = String(op.opId || '');
      const code = lookup.get(kind+':'+id) || '';
      const title = kind==='reviews' ? cues.get(op.cueId) || op.cueId : kind==='taskUpdates' ? tasks.get(op.taskId||op.id)||op.taskId||op.id : kind==='newTasks' ? op.title : kind==='noteUpdates' ? op.filename : op.label||op.targetId;
      rows.push({kind, id, title:String(title||'未命名记录'), code, reason:issueLabels[code] || (code?'Mac 未确认':'等待同步'), time:op.updatedAt||op.reviewedAt||op.createdAt||''});
    }
    return rows.sort((a,b)=>Number(!!b.code)-Number(!!a.code)||String(b.time).localeCompare(String(a.time)));
  }
  function shouldAutoRetry(rows) {
    const terminal = new Set(['invalid-review','cue-missing','invalid-task','task-missing','invalid-time','task-status-conflict','handoff-invalid']);
    return !rows.length || rows.some(row=>!terminal.has(row.code));
  }
  function daysUntil(date, today = localDate()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return NaN;
    return (Date.parse(date) - Date.parse(today)) / 86400000;
  }
  function timerRemaining(timer, now = Date.now()) {
    return timer.deadline ? Math.max(0, Math.ceil((timer.deadline-now)/1000)) : Math.max(0, timer.remaining);
  }
  const api = { normalizePack, normalizeOutbox, mergedTasks, mergedNotes, dueCues, reviewedTodayIds, dailySession, filterTasks, search, pendingOperations, shouldAutoRetry, localDate, daysUntil, timerRemaining };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JackYunOffline = api;
})(globalThis);
