'use strict';
/**
 * JackYun Education Agent Harness — Sprint 2:
 *   - Persistent Learning Goals (SQLite)
 *   - Background Jobs Queue (diagnosis / daily briefing / CUE clustering)
 *   - Event-driven Agent hooks on CordisKernel (`cue:assessed`, `task:completed`)
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { openLearningDb } = require('./learning-db.cjs');

function openGoalsJobsStore(dataDir) {
  const dir = path.resolve(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'agent-goals-jobs.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS learning_goals (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      target_value REAL NOT NULL DEFAULT 100,
      current_value REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT '%',
      deadline TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS background_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'queued',
      result_json TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bg_jobs_status ON background_jobs(status, created_at);
    CREATE TABLE IF NOT EXISTS agent_events_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_name TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      action_taken TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  function createGoal({ title, subject = '', targetValue = 100, currentValue = 0, unit = '%', deadline = '', notes = '' }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('目标标题不能为空');
    const now = new Date().toISOString();
    const id = `goal-${crypto.randomBytes(6).toString('hex')}`;
    const target = Math.max(1, Number(targetValue) || 100);
    const current = Math.max(0, Number(currentValue) || 0);
    const status = current >= target ? 'completed' : 'active';
    db.prepare(
      `INSERT INTO learning_goals (id, title, subject, target_value, current_value, unit, deadline, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, cleanTitle.slice(0, 160), String(subject || '').slice(0, 80), target, current, String(unit || '%').slice(0, 20), String(deadline || '').slice(0, 40), status, String(notes || '').slice(0, 1000), now, now);
    return getGoal(id);
  }

  function getGoal(id) {
    const r = db.prepare(`SELECT * FROM learning_goals WHERE id = ?`).get(String(id));
    if (!r) return null;
    return {
      id: r.id,
      title: r.title,
      subject: r.subject,
      targetValue: r.target_value,
      currentValue: r.current_value,
      unit: r.unit,
      progressPct: Math.min(100, Math.round((r.current_value / Math.max(1, r.target_value)) * 100)),
      deadline: r.deadline,
      status: r.status,
      notes: r.notes,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  function listGoals(statusFilter = '') {
    const rows = statusFilter
      ? db.prepare(`SELECT * FROM learning_goals WHERE status = ? ORDER BY updated_at DESC`).all(String(statusFilter))
      : db.prepare(`SELECT * FROM learning_goals ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END, updated_at DESC`).all();
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      subject: r.subject,
      targetValue: r.target_value,
      currentValue: r.current_value,
      unit: r.unit,
      progressPct: Math.min(100, Math.round((r.current_value / Math.max(1, r.target_value)) * 100)),
      deadline: r.deadline,
      status: r.status,
      notes: r.notes,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  function updateGoalProgress(id, { currentValue, delta, status, notes } = {}) {
    const existing = getGoal(id);
    if (!existing) throw new Error(`未找到学习目标：${id}`);
    const nextVal = delta !== undefined
      ? Math.max(0, existing.currentValue + Number(delta || 0))
      : currentValue !== undefined
        ? Math.max(0, Number(currentValue) || 0)
        : existing.currentValue;
    const nextStatus = status || (nextVal >= existing.targetValue ? 'completed' : existing.status);
    const nextNotes = notes !== undefined ? String(notes).slice(0, 1000) : existing.notes;
    const now = new Date().toISOString();
    db.prepare(`UPDATE learning_goals SET current_value = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?`)
      .run(nextVal, nextStatus, nextNotes, now, existing.id);
    return getGoal(existing.id);
  }

  function deleteGoal(id) {
    const res = db.prepare(`DELETE FROM learning_goals WHERE id = ?`).run(String(id));
    return { deleted: Number(res.changes || 0) > 0 };
  }

  function enqueueJob({ kind = 'study_briefing', title = '生成学习简报', payload = {} }) {
    const id = `job-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO background_jobs (id, kind, title, payload_json, status, created_at)
       VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run(id, String(kind).slice(0, 60), String(title).slice(0, 160), JSON.stringify(payload || {}).slice(0, 8000), now);
    return getJob(id);
  }

  function getJob(id) {
    const r = db.prepare(`SELECT * FROM background_jobs WHERE id = ?`).get(String(id));
    if (!r) return null;
    let payload = {};
    let result = null;
    try { payload = JSON.parse(r.payload_json || '{}'); } catch {}
    try { result = r.result_json ? JSON.parse(r.result_json) : null; } catch {}
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      payload,
      status: r.status,
      result,
      error: r.error,
      createdAt: r.created_at,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    };
  }

  function listJobs(limit = 30) {
    return db
      .prepare(`SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT ?`)
      .all(Math.max(1, Math.min(100, Number(limit) || 30)))
      .map((r) => {
        let result = null;
        try { result = r.result_json ? JSON.parse(r.result_json) : null; } catch {}
        return {
          id: r.id,
          kind: r.kind,
          title: r.title,
          status: r.status,
          result,
          error: r.error,
          createdAt: r.created_at,
          startedAt: r.started_at,
          finishedAt: r.finished_at,
        };
      });
  }

  function runNextJob(learningDataDir = dir) {
    const next = db.prepare(`SELECT id FROM background_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`).get();
    if (!next) return { ran: false, job: null };
    const job = getJob(next.id);
    const startedAt = new Date().toISOString();
    db.prepare(`UPDATE background_jobs SET status = 'running', started_at = ? WHERE id = ?`).run(startedAt, job.id);

    try {
      let result = {};
      if (job.kind === 'weakness_diagnosis' || job.kind === 'study_briefing') {
        const ldb = openLearningDb(learningDataDir);
        try {
          const allCues = ldb.queryCues({ limit: 500 }).items || [];
          const bySubject = {};
          for (const c of allCues) {
            const sub = c.subjectName || '未分类';
            bySubject[sub] = (bySubject[sub] || 0) + 1;
          }
          const activeGoals = listGoals('active');
          result = {
            generatedAt: new Date().toISOString(),
            totalCuesScanned: allCues.length,
            subjectBreakdown: bySubject,
            activeGoalsCount: activeGoals.length,
            summary: `已扫描 ${allCues.length} 张 CUE 卡片与 ${activeGoals.length} 个进行中目标。`,
          };
        } finally {
          try { ldb.close(); } catch {}
        }
      } else {
        result = { completedAt: new Date().toISOString(), kind: job.kind, note: '后台任务已执行完成' };
      }
      const finishedAt = new Date().toISOString();
      db.prepare(`UPDATE background_jobs SET status = 'done', result_json = ?, finished_at = ? WHERE id = ?`)
        .run(JSON.stringify(result), finishedAt, job.id);
      return { ran: true, job: getJob(job.id) };
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const msg = err instanceof Error ? err.message : String(err);
      db.prepare(`UPDATE background_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`)
        .run(msg.slice(0, 500), finishedAt, job.id);
      return { ran: true, job: getJob(job.id) };
    }
  }

  function logEvent(eventName, payload = {}, actionTaken = '') {
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO agent_events_log (event_name, payload_json, action_taken, created_at) VALUES (?, ?, ?, ?)`)
      .run(String(eventName), JSON.stringify(payload || {}).slice(0, 4000), String(actionTaken || '').slice(0, 300), now);
  }

  function listEvents(limit = 25) {
    return db
      .prepare(`SELECT id, event_name AS eventName, payload_json AS payloadJson, action_taken AS actionTaken, created_at AS createdAt FROM agent_events_log ORDER BY id DESC LIMIT ?`)
      .all(Math.max(1, Math.min(100, Number(limit) || 25)));
  }

  function close() {
    try { db.close(); } catch {}
  }

  return {
    createGoal,
    getGoal,
    listGoals,
    updateGoalProgress,
    deleteGoal,
    enqueueJob,
    getJob,
    listJobs,
    runNextJob,
    logEvent,
    listEvents,
    close,
  };
}

function registerGoalsJobsPlugin(kernel, getDataDir) {
  let missStreak = 0;

  kernel.plugin('builtin:goals-jobs', (ctx) => {
    ctx.provide('goalsJobs', { version: '0.6.0' }, { description: '长期学习目标追踪、后台诊断任务队列与事件驱动 Agent 调度器' });

    ctx.registerTool({
      name: 'list_learning_goals',
      description: '列出用户的长期学习目标与当前完成进度。',
      parameters: {
        type: 'object',
        properties: { status: { type: 'string', enum: ['active', 'completed', ''], description: '可选状态过滤' } },
      },
      execute: ({ status = '' } = {}) => {
        const store = openGoalsJobsStore(getDataDir());
        try { return { goals: store.listGoals(status) }; } finally { store.close(); }
      },
    });

    ctx.registerTool({
      name: 'create_learning_goal',
      description: '创建一个新的长期学习目标并写入 SQLite 持续追踪（需用户确认）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '目标名称（如：P2 考前刷完 10 套真题）' },
          subject: { type: 'string', description: '关联学科' },
          targetValue: { type: 'number', description: '目标总量（如 10）' },
          unit: { type: 'string', description: '单位（如 套 / 张 / %）' },
          deadline: { type: 'string', description: '截止日期 YYYY-MM-DD' },
          notes: { type: 'string', description: '备注' },
        },
        required: ['title'],
      },
      execute: (args = {}) => {
        const store = openGoalsJobsStore(getDataDir());
        try { return { created: true, goal: store.createGoal(args) }; } finally { store.close(); }
      },
    });

    ctx.registerTool({
      name: 'update_goal_progress',
      description: '更新已有学习目标的进度值或增量（需用户确认）。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '目标 ID' },
          currentValue: { type: 'number', description: '最新进度值' },
          delta: { type: 'number', description: '增量（如 +1）' },
          notes: { type: 'string', description: '进度备注' },
        },
        required: ['id'],
      },
      execute: ({ id, currentValue, delta, notes } = {}) => {
        const store = openGoalsJobsStore(getDataDir());
        try { return { updated: true, goal: store.updateGoalProgress(id, { currentValue, delta, notes }) }; } finally { store.close(); }
      },
    });

    ctx.registerTool({
      name: 'enqueue_background_job',
      description: '提交一个异步后台学习分析任务（如错题薄弱点聚类诊断、每日学习简报），不阻塞当前对话。',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['weakness_diagnosis', 'study_briefing'], description: '任务类型' },
          title: { type: 'string', description: '任务标题' },
          runImmediately: { type: 'boolean', description: '是否立即在后台队列中执行' },
        },
      },
      execute: ({ kind = 'study_briefing', title = '后台学习诊断与简报', runImmediately = true } = {}) => {
        const dir = getDataDir();
        const store = openGoalsJobsStore(dir);
        try {
          const queued = store.enqueueJob({ kind, title });
          if (runImmediately) {
            const ran = store.runNextJob(dir);
            return { queued: true, job: ran.job || queued };
          }
          return { queued: true, job: queued };
        } finally {
          store.close();
        }
      },
    });

    // Event-driven Agent reactions
    ctx.on('cue:assessed', (payload) => {
      try {
        const dir = getDataDir();
        const store = openGoalsJobsStore(dir);
        try {
          const grade = String(payload?.grade || '').toUpperCase();
          if (grade === 'C' || grade === 'D' || grade === 'UNCLEAR') {
            missStreak += 1;
            let action = `记录薄弱评分 (${grade})，连续失分 ${missStreak}`;
            if (missStreak >= 2) {
              store.enqueueJob({ kind: 'weakness_diagnosis', title: `连续失分自动薄弱点诊断 (${payload?.cueId || 'CUE'})`, payload });
              action = '连续失分达到阈值，已自动入队后台薄弱点诊断任务';
              missStreak = 0;
            }
            store.logEvent('cue:assessed', payload, action);
          } else {
            missStreak = 0;
            store.logEvent('cue:assessed', payload, `巩固通过 (${grade})`);
          }
        } finally {
          store.close();
        }
      } catch {}
    });

    ctx.on('task:completed', (payload) => {
      try {
        const dir = getDataDir();
        const store = openGoalsJobsStore(dir);
        try {
          const sub = String(payload?.subject || '').trim().toLowerCase();
          let updatedTitle = '';
          if (sub) {
            const match = store.listGoals('active').find((g) => g.subject && g.subject.toLowerCase() === sub);
            if (match) {
              store.updateGoalProgress(match.id, { delta: 1 });
              updatedTitle = match.title;
            }
          }
          store.logEvent('task:completed', payload, updatedTitle ? `自动推进目标「${updatedTitle}」+1` : '已记录任务完成');
        } finally {
          store.close();
        }
      } catch {}
    });
  });
}

function handleGoalsJobsApi(request, response, dataDir) {
  const send = (status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  };

  if (request.method === 'GET') {
    const store = openGoalsJobsStore(dataDir);
    try {
      return send(200, {
        ok: true,
        result: {
          goals: store.listGoals(),
          jobs: store.listJobs(30),
          events: store.listEvents(25),
        },
      });
    } finally {
      store.close();
    }
  }

  if (request.method === 'POST') {
    const chunks = [];
    request.on('data', (c) => chunks.push(c));
    request.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
      const store = openGoalsJobsStore(dataDir);
      try {
        const action = String(body.action || '');
        if (action === 'create_goal') return send(200, { ok: true, result: store.createGoal(body) });
        if (action === 'update_goal') return send(200, { ok: true, result: store.updateGoalProgress(body.id, body) });
        if (action === 'delete_goal') return send(200, { ok: true, result: store.deleteGoal(body.id) });
        if (action === 'enqueue_job') {
          const job = store.enqueueJob(body);
          const finalJob = body.runImmediately !== false ? (store.runNextJob(dataDir).job || job) : job;
          return send(200, { ok: true, result: finalJob });
        }
        if (action === 'run_next_job') return send(200, { ok: true, result: store.runNextJob(dataDir) });
        return send(400, { ok: false, error: `未知操作：${action}` });
      } catch (err) {
        return send(400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      } finally {
        store.close();
      }
    });
    return true;
  }

  return send(405, { ok: false, error: 'Method Not Allowed' });
}

module.exports = {
  openGoalsJobsStore,
  registerGoalsJobsPlugin,
  handleGoalsJobsApi,
};
