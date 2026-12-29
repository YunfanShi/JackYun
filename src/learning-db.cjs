'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');
const { openFocusDb } = require('./focus-db.cjs');
const {
  buildTimetableTaskContext,
  buildRecurrenceRule,
  describeRecurrenceRule,
  computeNextRecurrenceDate,
  parseSmartTaskInput,
} = require('./task-smart-parser.cjs');

const CURRENT_SCHEMA_VERSION = 4;
const MAX_RAW_BYTES = 512 * 1024 * 1024; // 512 MB local SQLite payload limit
const MAX_SYNC_BACKUPS = 10;
const ALLOWED_STATUSES = new Set(['stable', 'partial', 'unclear', 'active', 'review']);
const ALLOWED_TASK_TYPES = new Set([
  'course-review', 'interval-review', 'weekly-review', 'cue-review', 'completeness-audit',
  'unit-review', 'cumulative-review', 'study', 'self-study', 'practice', 'repair',
  'preview', 'special', 'exam', 'custom',
]);
const CUE_MAX_REVIEW_DAYS = 180;
const dbCache = new Map();

function localDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addCalendarDaysYmd(ymd, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return '';
  const [y, m, d] = String(ymd).split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() + Number(days || 0));
  return localDateKey(dt);
}

function isCueDueOnDate(cue, todayYmd = localDateKey()) {
  if (!cue || typeof cue !== 'object') return false;
  if (cue.reviewSuspended === true) return false;
  if (cue.snoozeUntil && String(cue.snoozeUntil) > todayYmd) return false;
  if (cue.reviewSkippedOn && String(cue.reviewSkippedOn) === todayYmd) return false;
  const lastReviewedMs = cue.lastReviewedAt ? Date.parse(cue.lastReviewedAt) : NaN;
  const updatedMs = cue.updatedAt ? Date.parse(cue.updatedAt) : NaN;
  const changedSinceReview = Boolean(
    Number.isFinite(lastReviewedMs) && Number.isFinite(updatedMs) && updatedMs > lastReviewedMs,
  );
  const nextReviewDate = typeof cue.nextReviewDate === 'string' ? cue.nextReviewDate.trim() : '';
  if (cue.masteredIntervalDays && cue.status === 'stable' && nextReviewDate && nextReviewDate > todayYmd && !changedSinceReview) {
    return false;
  }
  if (changedSinceReview) return true;
  if (nextReviewDate && nextReviewDate < todayYmd) return true;
  if (Number.isFinite(lastReviewedMs)) {
    const lastReviewedDay = localDateKey(new Date(lastReviewedMs));
    if (lastReviewedDay >= todayYmd) return false;
  }
  if (!nextReviewDate || nextReviewDate <= todayYmd) return true;
  if (Number.isFinite(lastReviewedMs)) {
    const ceiling = addCalendarDaysYmd(localDateKey(new Date(lastReviewedMs)), CUE_MAX_REVIEW_DAYS);
    if (ceiling && ceiling <= todayYmd) return true;
  }
  return false;
}

function openLearningDb(dataDir) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  if (dbCache.has(dataDir)) return dbCache.get(dataDir);
  ensurePrivateDirSync(dataDir);
  const dbPath = join(dataDir, 'learning.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  // Durable, atomic receipts for retryable mobile mutations (not part of workspace exports).
  db.exec(`CREATE TABLE IF NOT EXISTS lan_mutation_receipts (
    id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, result_json TEXT NOT NULL
  )`);
  function findMutationReceipt(operationId, request) {
    if (operationId == null) return null;
    if (typeof operationId !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(operationId)) throw new Error('无效的操作 ID');
    const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const prior = db.prepare('SELECT request_hash, result_json FROM lan_mutation_receipts WHERE id = ?').get(operationId);
    if (prior && prior.request_hash !== hash) throw new Error('操作 ID 已用于不同内容');
    return { id: operationId, hash, prior: prior ? JSON.parse(prior.result_json) : null };
  }
  function saveMutationReceipt(receipt, result) {
    if (receipt) db.prepare('INSERT INTO lan_mutation_receipts (id,request_hash,result_json) VALUES (?,?,?)')
      .run(receipt.id, receipt.hash, JSON.stringify(result));
    return result;
  }

  const applied = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get();
  const currentVersion = Number(applied && applied.v ? applied.v : 0);

  if (currentVersion < 1) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS learning_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          schema_version INTEGER NOT NULL DEFAULT 1,
          source_hash TEXT NOT NULL,
          raw_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS subjects (
          name TEXT PRIMARY KEY,
          cue_count INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cues (
          id TEXT PRIMARY KEY,
          subject_name TEXT NOT NULL DEFAULT '',
          unit TEXT NOT NULL DEFAULT '',
          prompt TEXT NOT NULL DEFAULT '',
          answer TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active',
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_cues_subject ON cues(subject_name);
        CREATE INDEX IF NOT EXISTS idx_cues_status ON cues(status);
        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL,
          detail TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        1,
        'initial_normalized_learning_schema',
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  if (currentVersion < 2) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS learning_sync_backups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_hash TEXT NOT NULL,
          cue_count INTEGER NOT NULL,
          raw_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        2,
        'add_sync_backups_table',
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  if (currentVersion < 3) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS cue_reviews (
          id TEXT PRIMARY KEY,
          cue_id TEXT NOT NULL,
          task_key TEXT NOT NULL DEFAULT '',
          subject_id TEXT NOT NULL DEFAULT '',
          subject_name TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          reviewed_at TEXT NOT NULL,
          next_review_date TEXT NOT NULL DEFAULT '',
          practice_only INTEGER NOT NULL DEFAULT 0,
          interval_days INTEGER NOT NULL DEFAULT 0,
          ease_factor REAL NOT NULL DEFAULT 2.5,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_cue_reviews_cue_id ON cue_reviews(cue_id);
        CREATE INDEX IF NOT EXISTS idx_cue_reviews_reviewed_at ON cue_reviews(reviewed_at DESC);
        CREATE TABLE IF NOT EXISTS migration_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          mode TEXT NOT NULL DEFAULT 'browser',
          migrated_at TEXT,
          last_verified_hash TEXT,
          verification_json TEXT,
          updated_at TEXT NOT NULL
        );
      `);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        3,
        'add_cue_reviews_and_migration_state',
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  if (currentVersion < 4) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          date TEXT NOT NULL,
          scope_bucket TEXT NOT NULL DEFAULT 'today',
          priority_tier TEXT NOT NULL DEFAULT 'should',
          is_urgent INTEGER NOT NULL DEFAULT 0,
          category TEXT NOT NULL DEFAULT 'homework',
          status TEXT NOT NULL DEFAULT 'todo',
          pinned INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 0,
          duration_minutes INTEGER NOT NULL DEFAULT 25,
          actual_minutes INTEGER NOT NULL DEFAULT 0,
          pomodoro_count INTEGER NOT NULL DEFAULT 0,
          start_time TEXT NOT NULL DEFAULT '',
          end_time TEXT NOT NULL DEFAULT '',
          deadline TEXT NOT NULL DEFAULT '',
          course_id TEXT NOT NULL DEFAULT '',
          course_name TEXT NOT NULL DEFAULT '',
          course_color TEXT NOT NULL DEFAULT '',
          linked_session TEXT NOT NULL DEFAULT '',
          subject TEXT NOT NULL DEFAULT '',
          unit TEXT NOT NULL DEFAULT '',
          tags_json TEXT NOT NULL DEFAULT '[]',
          recurrence_rule TEXT NOT NULL DEFAULT '',
          recurrence_label TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          postpone_count INTEGER NOT NULL DEFAULT 0,
          parent_task_id TEXT NOT NULL DEFAULT '',
          payload_json TEXT NOT NULL,
          completed_at TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tasks_date_bucket ON tasks(date, scope_bucket, status);
        CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, pinned DESC, sort_order ASC);
        CREATE INDEX IF NOT EXISTS idx_tasks_course ON tasks(course_id, subject);

        CREATE TABLE IF NOT EXISTS task_subtasks (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          seq INTEGER NOT NULL DEFAULT 0,
          title TEXT NOT NULL,
          done INTEGER NOT NULL DEFAULT 0,
          duration_minutes INTEGER NOT NULL DEFAULT 0,
          completed_at TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_task_subtasks_task ON task_subtasks(task_id, seq ASC);

        CREATE TABLE IF NOT EXISTS daily_task_plans (
          date TEXT PRIMARY KEY,
          available_minutes INTEGER NOT NULL DEFAULT 120,
          independent_accuracy INTEGER,
          weakness_resolved INTEGER NOT NULL DEFAULT 0,
          weakness_note TEXT NOT NULL DEFAULT '',
          memo_note TEXT NOT NULL DEFAULT '',
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      // Non-destructive backfill of any existing tasks and dailyTaskPlans from learning_state.raw_json
      const existingState = db.prepare('SELECT raw_json, updated_at FROM learning_state WHERE id = 1').get();
      if (existingState && existingState.raw_json) {
        let parsed = null;
        try {
          parsed = JSON.parse(existingState.raw_json);
        } catch {}
        if (parsed && typeof parsed === 'object') {
          const migNow = existingState.updated_at || new Date().toISOString();
          const completions = parsed.completions && typeof parsed.completions === 'object' ? parsed.completions : {};
          const cancellations = parsed.cancellations && typeof parsed.cancellations === 'object' ? parsed.cancellations : {};
          const insertTaskMig = db.prepare(`
            INSERT OR IGNORE INTO tasks (
              id, title, date, scope_bucket, priority_tier, is_urgent, category, status,
              pinned, sort_order, duration_minutes, actual_minutes, pomodoro_count,
              start_time, end_time, deadline, course_id, course_name, course_color, linked_session,
              subject, unit, tags_json, recurrence_rule, recurrence_label, note,
              postpone_count, parent_task_id, payload_json, completed_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          const insertSubMig = db.prepare(`
            INSERT OR IGNORE INTO task_subtasks (id, task_id, seq, title, done, duration_minutes, completed_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);
          if (Array.isArray(parsed.manualTasks)) {
            parsed.manualTasks.forEach((t, idx) => {
              if (!t || typeof t !== 'object' || !t.id || !t.title) return;
              const id = String(t.id).trim();
              const isCancelled = t.status === 'cancelled' || Boolean(cancellations[id]);
              const isDone = !isCancelled && (t.status === 'done' || Boolean(completions[id]));
              const st = isCancelled ? 'cancelled' : isDone ? 'done' : (t.status === 'in_progress' ? 'in_progress' : 'todo');
              const completedAt = isDone ? String(t.completedAt || completions[id] || migNow) : '';
              const tier = ['must', 'should', 'could'].includes(t.priorityTier) ? t.priorityTier : 'should';
              insertTaskMig.run(
                id,
                String(t.title).trim().slice(0, 160),
                /^\d{4}-\d{2}-\d{2}$/.test(String(t.date || '')) ? String(t.date) : localDateKey(),
                ['today', 'weekly', 'inbox'].includes(t.scopeBucket) ? t.scopeBucket : 'today',
                tier,
                t.isUrgent !== undefined ? (t.isUrgent ? 1 : 0) : (tier === 'must' ? 1 : 0),
                String(t.category || 'other'),
                st,
                t.pinned ? 1 : 0,
                Number.isFinite(Number(t.sortOrder)) ? Number(t.sortOrder) : idx,
                Math.min(240, Math.max(5, Math.round(Number(t.durationMinutes) || 25))),
                Math.max(0, Math.round(Number(t.actualMinutes) || 0)),
                Math.max(0, Math.round(Number(t.pomodoroCount) || 0)),
                String(t.start || ''),
                String(t.endTime || ''),
                String(t.deadline || ''),
                String(t.courseId || ''),
                String(t.courseName || ''),
                String(t.courseColor || ''),
                String(t.linkedSession || ''),
                String(t.subject || ''),
                String(t.unit || ''),
                JSON.stringify(Array.isArray(t.tags) ? t.tags : []),
                String(t.recurrenceRule || ''),
                String(t.recurrenceLabel || ''),
                String(t.note || ''),
                Math.max(0, Math.round(Number(t.postponeCount) || 0)),
                String(t.parentTaskId || ''),
                JSON.stringify({ ...t, status: st }),
                completedAt,
                String(t.createdAt || migNow),
                String(t.updatedAt || migNow),
              );
              if (Array.isArray(t.subtasks)) {
                t.subtasks.forEach((sub, sIdx) => {
                  if (!sub || !sub.title) return;
                  insertSubMig.run(
                    String(sub.id || `${id}-sub-${sIdx}`),
                    id,
                    sIdx,
                    String(sub.title).trim().slice(0, 140),
                    sub.done ? 1 : 0,
                    Math.max(0, Math.round(Number(sub.durationMinutes) || 0)),
                    sub.done ? String(sub.completedAt || migNow) : '',
                    String(sub.createdAt || migNow),
                  );
                });
              }
            });
          }
          if (parsed.dailyTaskPlans && typeof parsed.dailyTaskPlans === 'object' && !Array.isArray(parsed.dailyTaskPlans)) {
            const insertPlanMig = db.prepare(`
              INSERT OR IGNORE INTO daily_task_plans (
                date, available_minutes, independent_accuracy, weakness_resolved, weakness_note, memo_note, payload_json, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const [dKey, pVal] of Object.entries(parsed.dailyTaskPlans)) {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(dKey) || !pVal || typeof pVal !== 'object') continue;
              insertPlanMig.run(
                dKey,
                Math.min(600, Math.max(30, Math.round(Number(pVal.availableMinutes) || 120))),
                pVal.independentAccuracy === null || pVal.independentAccuracy === undefined ? null : Number(pVal.independentAccuracy),
                Math.max(0, Math.round(Number(pVal.weaknessResolved) || 0)),
                String(pVal.weaknessNote || ''),
                String(pVal.memoNote || ''),
                JSON.stringify(pVal),
                String(pVal.updatedAt || migNow),
              );
            }
          }
        }
      }

      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        4,
        'add_normalized_tasks_subtasks_and_daily_plans',
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const recordAuditStmt = db.prepare('INSERT INTO audit_log (event_type, detail, created_at) VALUES (?, ?, ?)');
  const getStateStmt = db.prepare('SELECT schema_version, source_hash, raw_json, updated_at FROM learning_state WHERE id = 1');
  const upsertStateStmt = db.prepare(`
    INSERT INTO learning_state (id, schema_version, source_hash, raw_json, updated_at)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      schema_version = excluded.schema_version,
      source_hash = excluded.source_hash,
      raw_json = excluded.raw_json,
      updated_at = excluded.updated_at
  `);
  const insertBackupStmt = db.prepare(
    'INSERT INTO learning_sync_backups (source_hash, cue_count, raw_json, created_at) VALUES (?, ?, ?, ?)',
  );
  const upsertCueStmt = db.prepare(`
    INSERT INTO cues (id, subject_name, unit, prompt, answer, status, payload_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      subject_name = excluded.subject_name,
      unit = excluded.unit,
      prompt = excluded.prompt,
      answer = excluded.answer,
      status = excluded.status,
      payload_json = excluded.payload_json,
      updated_at = excluded.updated_at
  `);
  const upsertReviewStmt = db.prepare(`
    INSERT INTO cue_reviews (
      id, cue_id, task_key, subject_id, subject_name, status, note,
      reviewed_at, next_review_date, practice_only, interval_days, ease_factor, payload_json
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      cue_id = excluded.cue_id,
      task_key = excluded.task_key,
      subject_id = excluded.subject_id,
      subject_name = excluded.subject_name,
      status = excluded.status,
      note = excluded.note,
      reviewed_at = excluded.reviewed_at,
      next_review_date = excluded.next_review_date,
      practice_only = excluded.practice_only,
      interval_days = excluded.interval_days,
      ease_factor = excluded.ease_factor,
      payload_json = excluded.payload_json
  `);
  const insertSubjectStmt = db.prepare(`
    INSERT INTO subjects (name, cue_count, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET cue_count = excluded.cue_count, updated_at = excluded.updated_at
  `);
  const getMigrationStmt = db.prepare(
    'SELECT mode, migrated_at, last_verified_hash, verification_json, updated_at FROM migration_state WHERE id = 1',
  );
  const upsertMigrationStmt = db.prepare(`
    INSERT INTO migration_state (id, mode, migrated_at, last_verified_hash, verification_json, updated_at)
    VALUES (1, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      mode = excluded.mode,
      migrated_at = excluded.migrated_at,
      last_verified_hash = excluded.last_verified_hash,
      verification_json = excluded.verification_json,
      updated_at = excluded.updated_at
  `);

  function recordAudit(eventType, detail) {
    recordAuditStmt.run(String(eventType), String(detail), new Date().toISOString());
  }

  function validateWorkspacePayload(rawJson) {
    if (typeof rawJson !== 'string' || !rawJson.trim()) throw new Error('学习数据不能为空');
    if (Buffer.byteLength(rawJson, 'utf8') > MAX_RAW_BYTES) throw new Error('学习数据超过 16 MB 限制');
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error('学习数据不是有效的 JSON 格式');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('学习数据根对象格式无效');
    }
    if (!Array.isArray(parsed.cues)) {
      throw new Error('学习数据缺少有效的 cues 数组，已中止同步以保护现有 SQL 索引');
    }
    const seenIds = new Set();
    for (let i = 0; i < parsed.cues.length; i += 1) {
      const item = parsed.cues[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`第 ${i + 1} 条 CUE 数据格式无效，已中止同步以保护现有 SQL 索引`);
      }
      if (typeof item.id !== 'string' || !item.id.trim()) {
        throw new Error(`第 ${i + 1} 条 CUE 缺少有效的字符串 id，已中止同步以保护现有 SQL 索引`);
      }
      const trimmedId = item.id.trim();
      if (seenIds.has(trimmedId)) {
        throw new Error(`检测到重复的 CUE ID (${trimmedId})，已中止同步以保护现有 SQL 索引`);
      }
      seenIds.add(trimmedId);
      if (item.prompt !== undefined && typeof item.prompt !== 'string') {
        throw new Error(`CUE (${trimmedId}) 的 prompt 字段类型无效`);
      }
      if (item.subjectName !== undefined && typeof item.subjectName !== 'string') {
        throw new Error(`CUE (${trimmedId}) 的 subjectName 字段类型无效`);
      }
    }
    if (parsed.cueReviews !== undefined) {
      if (!Array.isArray(parsed.cueReviews)) {
        throw new Error('学习数据的 cueReviews 必须是数组，已中止同步');
      }
      const seenReviews = new Set();
      for (let i = 0; i < parsed.cueReviews.length; i += 1) {
        const rev = parsed.cueReviews[i];
        if (!rev || typeof rev !== 'object' || Array.isArray(rev)) {
          throw new Error(`第 ${i + 1} 条复习记录格式无效，已中止同步`);
        }
        if (typeof rev.id !== 'string' || !rev.id.trim() || typeof rev.cueId !== 'string' || !rev.cueId.trim()) {
          throw new Error(`第 ${i + 1} 条复习记录缺少有效的 id 或 cueId，已中止同步`);
        }
        if (seenReviews.has(rev.id.trim())) {
          throw new Error(`检测到重复的复习记录 ID (${rev.id.trim()})，已中止同步`);
        }
        seenReviews.add(rev.id.trim());
      }
    }
    return parsed;
  }

  function readAllSubtasksByTask(reminderDate) {
    const rows = reminderDate === undefined
      ? db.prepare('SELECT * FROM task_subtasks ORDER BY task_id ASC, seq ASC, created_at ASC').all()
      : db.prepare(`
          SELECT task_subtasks.* FROM tasks JOIN task_subtasks ON tasks.id = task_subtasks.task_id
          WHERE ${reminderTaskFilter}
          ORDER BY task_id ASC, seq ASC, task_subtasks.created_at ASC
        `).all(reminderDate, reminderDate);
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.task_id)) map.set(r.task_id, []);
      map.get(r.task_id).push({
        id: r.id,
        title: r.title,
        done: Boolean(r.done),
        ...(Number(r.duration_minutes) > 0 ? { durationMinutes: Number(r.duration_minutes) } : {}),
        ...(r.completed_at ? { completedAt: r.completed_at } : {}),
        createdAt: r.created_at,
      });
    }
    return map;
  }

  function mapSqlTaskRow(row, subtasks = []) {
    let payload = {};
    try {
      payload = JSON.parse(row.payload_json || '{}');
    } catch {}
    let tags = [];
    try {
      const parsedTags = JSON.parse(row.tags_json || '[]');
      if (Array.isArray(parsedTags)) tags = parsedTags.map((x) => String(x || '').trim()).filter(Boolean);
    } catch {}
    const status = ['todo', 'in_progress', 'done', 'cancelled'].includes(row.status) ? row.status : 'todo';
    const tier = ['must', 'should', 'could'].includes(row.priority_tier) ? row.priority_tier : 'should';
    return {
      ...payload,
      id: row.id,
      title: row.title,
      date: row.date,
      scopeBucket: ['today', 'weekly', 'inbox'].includes(row.scope_bucket) ? row.scope_bucket : 'today',
      priorityTier: tier,
      isUrgent: Boolean(row.is_urgent),
      category: row.category || 'other',
      status,
      pinned: Boolean(row.pinned),
      sortOrder: Number(row.sort_order || 0),
      durationMinutes: Number(row.duration_minutes || 25),
      actualMinutes: Number(row.actual_minutes || 0),
      pomodoroCount: Number(row.pomodoro_count || 0),
      ...(row.start_time ? { start: row.start_time } : {}),
      ...(row.end_time ? { endTime: row.end_time } : {}),
      ...(row.deadline ? { deadline: row.deadline } : {}),
      ...(row.course_id ? { courseId: row.course_id } : {}),
      ...(row.course_name ? { courseName: row.course_name } : {}),
      ...(row.course_color ? { courseColor: row.course_color } : {}),
      ...(row.linked_session ? { linkedSession: row.linked_session } : {}),
      ...(row.subject ? { subject: row.subject } : {}),
      ...(row.unit ? { unit: row.unit } : {}),
      tags,
      ...(row.recurrence_rule ? { recurrenceRule: row.recurrence_rule } : {}),
      ...(row.recurrence_label ? { recurrenceLabel: row.recurrence_label } : {}),
      ...(row.note ? { note: row.note } : {}),
      postponeCount: Number(row.postpone_count || 0),
      ...(row.parent_task_id ? { parentTaskId: row.parent_task_id } : {}),
      subtasks,
      ...(row.completed_at ? { completedAt: row.completed_at } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // Legacy unknown buckets and statuses map to today/todo in mapSqlTaskRow.
  const reminderTaskFilter = `
    tasks.scope_bucket NOT IN ('weekly', 'inbox')
    AND (tasks.date = ? OR (tasks.date < ? AND tasks.status NOT IN ('done', 'cancelled')))
  `;

  function readAllSqlTasks() {
    const subMap = readAllSubtasksByTask();
    const rows = db
      .prepare('SELECT * FROM tasks ORDER BY pinned DESC, sort_order ASC, created_at ASC, id ASC')
      .all();
    return rows.map((r) => mapSqlTaskRow(r, subMap.get(r.id) || []));
  }

  function rebuildRawStateFromSql() {
    const stateRow = getStateStmt.get();
    let base = {
      schemaVersion: 1,
      cues: [],
      cueReviews: [],
      learningCatalog: [],
    };
    if (stateRow && stateRow.raw_json) {
      try {
        base = JSON.parse(stateRow.raw_json);
      } catch {
        // Keep default shell if unreadable
      }
    }
    const cueRows = db.prepare('SELECT payload_json FROM cues ORDER BY updated_at DESC, id ASC').all();
    const reviewRows = db.prepare('SELECT payload_json FROM cue_reviews ORDER BY reviewed_at ASC, id ASC').all();
    base.cues = cueRows.map((r) => JSON.parse(r.payload_json));
    base.cueReviews = reviewRows.map((r) => JSON.parse(r.payload_json));

    const sqlTasks = readAllSqlTasks();
    if (sqlTasks.length > 0 || Array.isArray(base.manualTasks)) {
      base.manualTasks = sqlTasks;
      const completions = base.completions && typeof base.completions === 'object' && !Array.isArray(base.completions)
        ? { ...base.completions }
        : {};
      const cancellations = base.cancellations && typeof base.cancellations === 'object' && !Array.isArray(base.cancellations)
        ? { ...base.cancellations }
        : {};
      const knownIds = new Set(sqlTasks.map((t) => t.id));
      for (const k of Object.keys(completions)) {
        if (knownIds.has(k)) delete completions[k];
      }
      for (const k of Object.keys(cancellations)) {
        if (knownIds.has(k)) delete cancellations[k];
      }
      for (const t of sqlTasks) {
        if (t.status === 'done') completions[t.id] = t.completedAt || t.updatedAt;
        else if (t.status === 'cancelled') cancellations[t.id] = t.updatedAt;
      }
      base.completions = completions;
      base.cancellations = cancellations;
    }

    const planRows = db.prepare('SELECT date, payload_json FROM daily_task_plans ORDER BY date ASC').all();
    if (planRows.length > 0 || (base.dailyTaskPlans && typeof base.dailyTaskPlans === 'object')) {
      const plansObj = {};
      for (const pr of planRows) {
        try {
          plansObj[pr.date] = JSON.parse(pr.payload_json);
        } catch {}
      }
      base.dailyTaskPlans = plansObj;
    }

    const serialized = JSON.stringify(base);
    const hash = createHash('sha256').update(serialized).digest('hex');
    const now = new Date().toISOString();
    upsertStateStmt.run(Number(base.schemaVersion || 1), hash, serialized, now);
    return serialized;
  }

  function refreshSubjectCounts(now) {
    db.exec('DELETE FROM subjects;');
    const grouped = db.prepare('SELECT subject_name, COUNT(*) AS cnt FROM cues GROUP BY subject_name').all();
    for (const row of grouped) {
      const name = row.subject_name && String(row.subject_name).trim() ? String(row.subject_name).trim() : '未分类';
      insertSubjectStmt.run(name, Number(row.cnt), now);
    }
  }

  function syncFromWorkspaceJson(rawJson, options = {}) {
    const parsed = validateWorkspacePayload(rawJson);
    const existingRow = db.prepare('SELECT COUNT(*) AS cnt FROM cues').get();
    const existingCount = Number(existingRow ? existingRow.cnt : 0);
    if (existingCount > 0 && parsed.cues.length === 0 && !options.allowEmpty) {
      throw new Error(`拒绝用空列表覆盖已有 ${existingCount} 条 SQL CUE 索引；如需清空请显式确认`);
    }

    const cues = parsed.cues;
    const reviews = Array.isArray(parsed.cueReviews) ? parsed.cueReviews : [];
    const hash = createHash('sha256').update(rawJson).digest('hex');
    const now = new Date().toISOString();
    const subjectCounts = new Map();
    const prevState = getStateStmt.get();
    const expectedSourceHash = typeof options.expectedSourceHash === 'string' ? options.expectedSourceHash.trim() : '';
    if (prevState && prevState.source_hash === hash && !options.force && !options.replaceTasks && !options.recordMigration) {
      const reviewCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM cue_reviews').get();
      const subjectCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM subjects').get();
      const reviewCount = Number(reviewCountRow ? reviewCountRow.cnt : reviews.length);
      const subjectCount = Number(subjectCountRow ? subjectCountRow.cnt : 0);
      return {
        cueCount: existingCount,
        reviewCount,
        subjectCount,
        orphanReviewCount: 0,
        sourceHash: hash,
        updatedAt: prevState.updated_at || now,
        skippedUnchanged: true,
        verification: {
          verified: true,
          cueCount: existingCount,
          reviewCount,
          subjectCount,
          orphanReviewCount: 0,
          verifiedAt: now,
        },
      };
    }

    if (
      options.requireVersion &&
      !expectedSourceHash &&
      !options.force &&
      !options.replaceTasks &&
      !options.recordMigration &&
      prevState &&
      prevState.source_hash
    ) {
      const err = new Error(
        `缺少同步版本号 expectedSourceHash：SQLite 已有主数据基线（${prevState.source_hash.slice(0, 8)}），已拒绝无版本号的完整快照覆盖`,
      );
      err.code = 'SYNC_CONFLICT';
      err.statusCode = 409;
      err.currentSourceHash = prevState.source_hash;
      throw err;
    }

    if (
      expectedSourceHash &&
      !options.force &&
      !options.replaceTasks &&
      prevState &&
      prevState.source_hash &&
      prevState.source_hash !== expectedSourceHash
    ) {
      const err = new Error(
        `检测到同步版本冲突：SQLite 主数据已被其他窗口更新（期望基线 ${expectedSourceHash.slice(0, 8)}，当前 ${prevState.source_hash.slice(0, 8)}），已阻止旧快照覆盖`,
      );
      err.code = 'SYNC_CONFLICT';
      err.statusCode = 409;
      err.currentSourceHash = prevState.source_hash;
      err.expectedSourceHash = expectedSourceHash;
      throw err;
    }

    const cueIdSet = new Set();
    let keptNewerSqlCueData = false;

    db.exec('BEGIN');
    try {
      if (prevState && prevState.source_hash !== hash) {
        insertBackupStmt.run(prevState.source_hash, existingCount, prevState.raw_json, now);
        db.exec(`
          DELETE FROM learning_sync_backups
          WHERE id NOT IN (SELECT id FROM learning_sync_backups ORDER BY id DESC LIMIT ${MAX_SYNC_BACKUPS});
        `);
      }

      const existingCueMap = new Map();
      if (!options.force && !options.replaceCues && !options.replaceTasks && !expectedSourceHash) {
        const prevCueRows = db.prepare('SELECT id, updated_at, payload_json FROM cues').all();
        for (const r of prevCueRows) {
          try {
            existingCueMap.set(r.id, { updatedAt: r.updated_at, payload: JSON.parse(r.payload_json) });
          } catch {}
        }
      }

      db.exec('DELETE FROM cues; DELETE FROM cue_reviews; DELETE FROM subjects;');
      for (let i = 0; i < cues.length; i += 1) {
        let cue = cues[i];
        const id = cue.id.trim();
        cueIdSet.add(id);
        const prevEntry = existingCueMap.get(id);
        if (prevEntry && prevEntry.payload) {
          const prevCue = prevEntry.payload;
          const curTime = prevCue.updatedAt ? Date.parse(prevCue.updatedAt) : (prevEntry.updatedAt ? Date.parse(prevEntry.updatedAt) : 0);
          const incTime = cue.updatedAt ? Date.parse(cue.updatedAt) : 0;
          const curVer = Number.isFinite(Number(prevCue.version)) ? Number(prevCue.version) : 0;
          const incVer = Number.isFinite(Number(cue.version)) ? Number(cue.version) : 0;
          const staleByTime = Number.isFinite(curTime) && Number.isFinite(incTime) && incTime > 0 && curTime > incTime;
          const staleByVersion = curVer > 0 && incVer > 0 && curVer > incVer && (!incTime || curTime >= incTime);
          if (staleByTime || staleByVersion) {
            cue = prevCue;
            keptNewerSqlCueData = true;
          }
        }
        const subjectName = typeof cue.subjectName === 'string' ? cue.subjectName.trim() : '';
        const unit = typeof cue.unit === 'string' ? cue.unit.trim() : String(cue.unit || '');
        const prompt = typeof cue.prompt === 'string' ? cue.prompt : '';
        const answer = typeof cue.answer === 'string' ? cue.answer : (typeof cue.response === 'string' ? cue.response : '');
        const status = typeof cue.status === 'string' && cue.status.trim() ? cue.status.trim() : 'active';
        const updatedAt = typeof cue.updatedAt === 'string' && cue.updatedAt ? cue.updatedAt : now;
        upsertCueStmt.run(id, subjectName, unit, prompt, answer, status, JSON.stringify(cue), updatedAt);
        const bucket = subjectName || '未分类';
        subjectCounts.set(bucket, (subjectCounts.get(bucket) || 0) + 1);
      }

      let orphanReviewCount = 0;
      for (let i = 0; i < reviews.length; i += 1) {
        const rev = reviews[i];
        const id = rev.id.trim();
        const cueId = rev.cueId.trim();
        if (!cueIdSet.has(cueId)) orphanReviewCount += 1;
        upsertReviewStmt.run(
          id,
          cueId,
          typeof rev.taskKey === 'string' ? rev.taskKey : '',
          typeof rev.subjectId === 'string' ? rev.subjectId : '',
          typeof rev.subjectName === 'string' ? rev.subjectName : '',
          typeof rev.status === 'string' && rev.status.trim() ? rev.status.trim() : 'partial',
          typeof rev.note === 'string' ? rev.note : '',
          typeof rev.reviewedAt === 'string' && rev.reviewedAt ? rev.reviewedAt : now,
          typeof rev.nextReviewDate === 'string' ? rev.nextReviewDate : '',
          rev.practiceOnly ? 1 : 0,
          Number.isFinite(Number(rev.intervalDays)) ? Math.round(Number(rev.intervalDays)) : 0,
          Number.isFinite(Number(rev.easeFactor)) ? Number(rev.easeFactor) : 2.5,
          JSON.stringify(rev),
        );
      }

      const verifiedCueCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM cues').get().cnt);
      const verifiedReviewCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM cue_reviews').get().cnt);
      if (verifiedCueCount !== cues.length || verifiedReviewCount !== reviews.length) {
        throw new Error(
          `同步后数量校验失败：CUE 预期 ${cues.length}/实际 ${verifiedCueCount}，复习记录预期 ${reviews.length}/实际 ${verifiedReviewCount}`,
        );
      }

      for (const [name, count] of subjectCounts.entries()) {
        insertSubjectStmt.run(name, count, now);
      }

      // Synchronize tasks & dailyTaskPlans with normalized SQLite tables without losing desktop tasks
      if (options.replaceTasks) {
        db.exec('DELETE FROM task_subtasks; DELETE FROM tasks; DELETE FROM daily_task_plans;');
      }
      const incomingTasks = Array.isArray(parsed.manualTasks) ? parsed.manualTasks : [];
      let keptNewerSqlTaskData = false;
      const incomingCompletions = parsed.completions && typeof parsed.completions === 'object' ? parsed.completions : {};
      const incomingCancellations = parsed.cancellations && typeof parsed.cancellations === 'object' ? parsed.cancellations : {};
      const selectTaskUpdatedStmt = db.prepare('SELECT updated_at FROM tasks WHERE id = ?');
      for (let i = 0; i < incomingTasks.length; i += 1) {
        const rawT = incomingTasks[i];
        if (!rawT || typeof rawT !== 'object' || !rawT.id || !rawT.title) continue;
        const tId = String(rawT.id).trim();
        const existingRow = selectTaskUpdatedStmt.get(tId);
        if (existingRow && !options.replaceTasks) {
          const incTime = rawT.updatedAt ? Date.parse(rawT.updatedAt) : 0;
          const curTime = existingRow.updated_at ? Date.parse(existingRow.updated_at) : 0;
          if (curTime >= incTime) {
            keptNewerSqlTaskData = true;
            continue;
          }
        }
        const isCancelled = rawT.status === 'cancelled' || Boolean(incomingCancellations[tId]);
        const isDone = !isCancelled && (rawT.status === 'done' || Boolean(incomingCompletions[tId]));
        const st = isCancelled ? 'cancelled' : isDone ? 'done' : (rawT.status === 'in_progress' ? 'in_progress' : 'todo');
        persistNormalizedTaskObject({
          ...rawT,
          id: tId,
          status: st,
          completedAt: isDone ? (rawT.completedAt || incomingCompletions[tId] || now) : '',
          sortOrder: Number.isFinite(Number(rawT.sortOrder)) ? Number(rawT.sortOrder) : i,
          createdAt: rawT.createdAt || now,
          updatedAt: rawT.updatedAt || now,
        });
      }
      if (parsed.dailyTaskPlans && typeof parsed.dailyTaskPlans === 'object' && !Array.isArray(parsed.dailyTaskPlans)) {
        for (const [dKey, pVal] of Object.entries(parsed.dailyTaskPlans)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dKey) || !pVal || typeof pVal !== 'object') continue;
          const existingPlan = db.prepare('SELECT updated_at FROM daily_task_plans WHERE date = ?').get(dKey);
          if (existingPlan && !options.replaceTasks) {
            const incT = pVal.updatedAt ? Date.parse(pVal.updatedAt) : 0;
            const curT = existingPlan.updated_at ? Date.parse(existingPlan.updated_at) : 0;
            if (curT >= incT) {
              keptNewerSqlTaskData = true;
              continue;
            }
          }
          db.prepare(`
            INSERT INTO daily_task_plans (date, available_minutes, independent_accuracy, weakness_resolved, weakness_note, memo_note, payload_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(date) DO UPDATE SET
              available_minutes = excluded.available_minutes,
              independent_accuracy = excluded.independent_accuracy,
              weakness_resolved = excluded.weakness_resolved,
              weakness_note = excluded.weakness_note,
              memo_note = excluded.memo_note,
              payload_json = excluded.payload_json,
              updated_at = excluded.updated_at
          `).run(
            dKey,
            Math.min(600, Math.max(30, Math.round(Number(pVal.availableMinutes) || 120))),
            pVal.independentAccuracy === null || pVal.independentAccuracy === undefined ? null : Number(pVal.independentAccuracy),
            Math.max(0, Math.round(Number(pVal.weaknessResolved) || 0)),
            String(pVal.weaknessNote || ''),
            String(pVal.memoNote || ''),
            JSON.stringify(pVal),
            String(pVal.updatedAt || now),
          );
        }
      }

      const sqlTaskCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM tasks').get().cnt);
      const incomingIdSet = new Set(incomingTasks.map((t) => String(t?.id || '').trim()).filter(Boolean));
      let finalSourceHash = hash;
      if (!options.replaceTasks && (keptNewerSqlCueData || keptNewerSqlTaskData || sqlTaskCount > incomingIdSet.size)) {
        // Preserve exact rawJson first, then merge newer SQLite CUEs/tasks so stale /schedule syncs never regress newer edits
        upsertStateStmt.run(Number(parsed.schemaVersion || 1), hash, rawJson, now);
        rebuildRawStateFromSql();
        const rebuiltState = getStateStmt.get();
        if (rebuiltState && rebuiltState.source_hash) finalSourceHash = rebuiltState.source_hash;
      } else {
        upsertStateStmt.run(Number(parsed.schemaVersion || 1), hash, rawJson, now);
      }

      const verification = {
        verified: true,
        cueCount: verifiedCueCount,
        reviewCount: verifiedReviewCount,
        subjectCount: subjectCounts.size,
        orphanReviewCount,
        verifiedAt: now,
      };
      if (options.recordMigration) {
        const currentMig = getMigrationStmt.get();
        const mode = currentMig && currentMig.mode ? currentMig.mode : 'browser';
        upsertMigrationStmt.run(mode, now, finalSourceHash, JSON.stringify(verification), now);
      }
      recordAudit(
        options.recordMigration ? 'sql_migrate' : 'sql_sync',
        `Synced ${verifiedCueCount} cues, ${verifiedReviewCount} reviews across ${subjectCounts.size} subjects`,
      );
      db.exec('COMMIT');
      return {
        cueCount: verifiedCueCount,
        reviewCount: verifiedReviewCount,
        subjectCount: subjectCounts.size,
        orphanReviewCount,
        sourceHash: finalSourceHash,
        updatedAt: now,
        keptNewerSqlCueData,
        verification,
      };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function migrateFromBrowserJson(rawJson, options = {}) {
    return syncFromWorkspaceJson(rawJson, { ...options, recordMigration: true });
  }

  function setPrimarySource(mode) {
    if (mode !== 'browser' && mode !== 'sqlite-primary') {
      throw new Error('无效的数据源模式，仅支持 browser 或 sqlite-primary');
    }
    const current = getMigrationStmt.get();
    if (mode === 'sqlite-primary' && (!current || !current.last_verified_hash)) {
      throw new Error('请先执行并完成浏览器数据到 SQLite 的校验迁移，再切换为主数据源');
    }
    const now = new Date().toISOString();
    upsertMigrationStmt.run(
      mode,
      current ? current.migrated_at : null,
      current ? current.last_verified_hash : null,
      current ? current.verification_json : null,
      now,
    );
    recordAudit('primary_source_change', `Switched primary source to ${mode}`);
    return getMigrationStatus();
  }

  function getMigrationStatus() {
    const mig = getMigrationStmt.get();
    const cueCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM cues').get().cnt);
    const reviewCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM cue_reviews').get().cnt);
    const subjectCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM subjects').get().cnt);
    const integrityRow = db.prepare('PRAGMA integrity_check').get();
    return {
      mode: mig && mig.mode ? mig.mode : 'browser',
      migratedAt: mig ? mig.migrated_at : null,
      verified: Boolean(mig && mig.last_verified_hash),
      verification: mig && mig.verification_json ? JSON.parse(mig.verification_json) : null,
      counts: { cues: cueCount, cueReviews: reviewCount, subjects: subjectCount },
      backupCount: listSyncBackups().length,
      integrityOk: Boolean(integrityRow && integrityRow.integrity_check === 'ok'),
    };
  }

  function createCue(input, options = {}) {
    if (!input || typeof input !== 'object') throw new Error('CUE 对象无效');
    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : `cue-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const rawPrompt = typeof input.prompt === 'string' && input.prompt.trim()
      ? input.prompt.trim()
      : (typeof input.question === 'string' && input.question.trim()
        ? input.question.trim()
        : (typeof input.title === 'string' && input.title.trim() ? input.title.trim() : ''));
    const prompt = rawPrompt;
    if (!prompt) throw new Error('CUE 题干（prompt）不能为空');
    const existing = db.prepare('SELECT id, payload_json FROM cues WHERE id = ?').get(id);
    if (existing) {
      if (options && options.allowExisting) {
        try {
          return { ...JSON.parse(existing.payload_json), alreadyExisted: true };
        } catch {
          return { id: existing.id, alreadyExisted: true };
        }
      }
      throw new Error(`CUE ID (${id}) 已存在`);
    }
    const now = new Date().toISOString();
    const subjectName = typeof input.subjectName === 'string' && input.subjectName.trim()
      ? input.subjectName.trim()
      : (typeof input.subject === 'string' ? input.subject.trim() : '');
    const unit = typeof input.unit === 'string' ? input.unit.trim() : '';
    const answer = typeof input.answer === 'string' ? input.answer : '';
    const cueObj = {
      id,
      version: 1,
      subjectId: typeof input.subjectId === 'string' && input.subjectId.trim() ? input.subjectId.trim() : (subjectName.toLowerCase().replace(/\s+/g, '-') || 'general'),
      subjectName,
      unit,
      subsection: typeof input.subsection === 'string' ? input.subsection.trim() : '',
      prompt,
      ...(typeof input.subtitle === 'string' && input.subtitle.trim() ? { subtitle: input.subtitle.trim() } : {}),
      ...(typeof input.notes === 'string' && input.notes.trim() ? { source: input.notes.trim().slice(0, 240) } : {}),
      answer,
      type: typeof input.type === 'string' ? input.type : 'general',
      markingPoints: Array.isArray(input.markingPoints) ? input.markingPoints : [],
      status: typeof input.status === 'string' && ALLOWED_STATUSES.has(input.status) ? input.status : undefined,
      intervalDays: Number.isFinite(Number(input.intervalDays)) ? Number(input.intervalDays) : 0,
      easeFactor: Number.isFinite(Number(input.easeFactor)) ? Number(input.easeFactor) : 2.5,
      streak: Number.isFinite(Number(input.streak)) ? Number(input.streak) : 0,
      createdAt: typeof input.createdAt === 'string' ? input.createdAt : now,
      updatedAt: now,
    };

    const similarCues = findSimilarCues(prompt, subjectName, id, 0.52, 3);

    db.exec('BEGIN');
    try {
      upsertCueStmt.run(id, subjectName, unit, prompt, answer, cueObj.status || 'active', JSON.stringify(cueObj), now);
      refreshSubjectCounts(now);
      rebuildRawStateFromSql();
      recordAudit('cue_create', `Created cue ${id}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return similarCues.length > 0 ? { ...cueObj, similarCues } : cueObj;
  }

  function getCue(id) {
    if (typeof id !== 'string' || !id.trim()) return null;
    const row = db.prepare('SELECT payload_json FROM cues WHERE id = ?').get(id.trim());
    return row ? JSON.parse(row.payload_json) : null;
  }

  function updateCue(id, patch) {
    if (typeof id !== 'string' || !id.trim()) throw new Error('缺少有效的 CUE ID');
    if (!patch || typeof patch !== 'object') throw new Error('更新内容无效');
    const row = db.prepare('SELECT payload_json FROM cues WHERE id = ?').get(id.trim());
    if (!row) throw new Error(`未找到 CUE (${id})`);
    const current = JSON.parse(row.payload_json);
    const now = new Date().toISOString();
    const updated = {
      ...current,
      ...(typeof patch.subjectName === 'string' ? { subjectName: patch.subjectName.trim() } : {}),
      ...(typeof patch.unit === 'string' ? { unit: patch.unit.trim() } : {}),
      ...(typeof patch.prompt === 'string' && patch.prompt.trim() ? { prompt: patch.prompt.trim() } : {}),
      ...(typeof patch.subtitle === 'string' ? { subtitle: patch.subtitle.trim() } : {}),
      ...(typeof patch.answer === 'string' ? { answer: patch.answer } : {}),
      ...(typeof patch.status === 'string' && ALLOWED_STATUSES.has(patch.status) ? { status: patch.status } : {}),
      ...(Array.isArray(patch.markingPoints) ? { markingPoints: patch.markingPoints } : {}),
      ...(Array.isArray(patch.weakPoints) ? { weakPoints: patch.weakPoints } : {}),
      ...(patch.reviewSkippedOn === null || typeof patch.reviewSkippedOn === 'string'
        ? { reviewSkippedOn: patch.reviewSkippedOn || null }
        : {}),
      ...(patch.snoozeUntil === null || typeof patch.snoozeUntil === 'string'
        ? { snoozeUntil: patch.snoozeUntil || null }
        : {}),
      ...(typeof patch.reviewSuspended === 'boolean' ? { reviewSuspended: patch.reviewSuspended } : {}),
      id: current.id,
      version: Math.max(1, Number(current.version || 1)) + 1,
      updatedAt: now,
    };

    db.exec('BEGIN');
    try {
      upsertCueStmt.run(
        updated.id,
        updated.subjectName || '',
        updated.unit || '',
        updated.prompt || '',
        updated.answer || '',
        updated.status || 'active',
        JSON.stringify(updated),
        now,
      );
      refreshSubjectCounts(now);
      rebuildRawStateFromSql();
      recordAudit('cue_update', `Updated cue ${updated.id}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return updated;
  }

  function recordCueReview(reviewInput, operationId) {
    if (!reviewInput || typeof reviewInput !== 'object') throw new Error('复习记录无效');
    const cueId = typeof reviewInput.cueId === 'string' ? reviewInput.cueId.trim() : '';
    if (!cueId) throw new Error('复习记录缺少 cueId');
    const gradeValue = reviewInput.grade ?? reviewInput.rating ?? reviewInput.fsrsGrade;
    const grade = Number.isInteger(gradeValue) && gradeValue >= 1 && gradeValue <= 4 ? gradeValue : undefined;
    const gradeStatus = grade === 1 ? 'unclear' : grade === 2 ? 'partial' : grade ? 'stable' : '';
    const status = typeof reviewInput.status === 'string' ? reviewInput.status.trim() : gradeStatus;
    if (gradeStatus && gradeStatus !== status) throw new Error('复习评级与状态不一致');
    const receipt = findMutationReceipt(operationId, ['cue-review', reviewInput]);
    if (receipt?.prior) return receipt.prior;
    if (!['stable', 'partial', 'unclear'].includes(status)) {
      throw new Error('复习评级必须是 stable、partial 或 unclear');
    }
    const row = db.prepare('SELECT payload_json FROM cues WHERE id = ?').get(cueId);
    if (!row) throw new Error(`未找到对应的 CUE (${cueId})`);
    const cue = JSON.parse(row.payload_json);
    const pointRecall=require('./cue-point-recall.cjs').normalizePointRecall(reviewInput.pointRecall || reviewInput.evidence?.pointRecall,cue.markingPoints?.length);
    const evidence={...(reviewInput.evidence||{}),...(pointRecall?{pointRecall}:{})};
    const now = typeof reviewInput.reviewedAt === 'string' && reviewInput.reviewedAt ? reviewInput.reviewedAt : new Date().toISOString();
    if (!Number.isFinite(Date.parse(now))) throw new Error('复习时间无效');
    const reviewId = typeof reviewInput.id === 'string' && reviewInput.id.trim() ? reviewInput.id.trim() : `${cueId}:${now}`;
    const existing = db.prepare('SELECT payload_json FROM cue_reviews WHERE id = ?').get(reviewId);
    if (existing) {
      const prior = JSON.parse(existing.payload_json);
      if (prior.cueId !== cueId || prior.status !== status ||
          (reviewInput.reviewedAt && prior.reviewedAt !== now) ||
          (grade && prior.fsrsGrade && prior.fsrsGrade !== grade)) throw new Error('复习 ID 已用于不同内容');
      return { review: prior, cue };
    }
    const keepCurrent = reviewInput.preserveNewer === true && Date.parse(cue.lastReviewedAt) > Date.parse(now);
    const explicitInterval = reviewInput.intervalDays != null && Number.isFinite(Number(reviewInput.intervalDays));
    const plan = grade && !explicitInterval && !keepCurrent
      ? require('./cue-fsrs-runtime.cjs').scheduleFsrsReview(cue, listCueReviews(cueId, 200), grade, new Date(now), undefined, evidence)
      : null;
    const intervalDays = plan ? plan.intervalDays :
      Number.isFinite(Number(reviewInput.intervalDays))
        ? Math.max(1, Math.round(Number(reviewInput.intervalDays)))
        : status === 'stable'
          ? Math.max(3, (Number(cue.intervalDays) || 1) * 2)
          : status === 'partial'
            ? 3
            : 1;
    const nextDate = new Date(Date.parse(now) + intervalDays * 86_400_000).toISOString().slice(0, 10);
    const reviewObj = {
      id: reviewId,
      cueId,
      subjectId: cue.subjectId || '',
      subjectName: cue.subjectName || '',
      ...(typeof reviewInput.taskKey === 'string' && reviewInput.taskKey ? { taskKey: reviewInput.taskKey } : {}),
      status,
      ...(typeof reviewInput.note === 'string' && reviewInput.note.trim() ? { note: reviewInput.note.trim().slice(0, 1000) } : {}),
      reviewedAt: now,
      nextReviewDate: typeof reviewInput.nextReviewDate === 'string' && reviewInput.nextReviewDate ? reviewInput.nextReviewDate : (plan?.nextReviewDate || nextDate),
      ...(grade ? { fsrsGrade: grade } : {}),
      ...(plan?.scheduleReason ? { scheduleReason: plan.scheduleReason } : {}),
      ...(pointRecall ? {pointRecall,...(pointRecall.hinted.length?{recallMode:'hinted'}:pointRecall.independent.length===pointRecall.total?{recallMode:'independent'}:{})} : {}),
      ...(Object.keys(evidence).length ? { evidence } : {}),
      intervalDays,
      easeFactor: Number.isFinite(Number(reviewInput.easeFactor)) ? Number(reviewInput.easeFactor) : (Number(cue.easeFactor) || 2.5),
    };
    // Companion notes are review metadata, not an edit to the learning content.
    // Merge in the same transaction so writing a weak point cannot make a just-reviewed card due again.
    let weakPointPatch = {};
    if (reviewInput.weakPointSource === 'chatgpt' && reviewObj.note && (status === 'unclear' || status === 'partial')) {
      const note = reviewObj.note.slice(0, 180);
      const previous = Array.isArray(cue.weakPoints) ? cue.weakPoints : [];
      const index = previous.findIndex(w => w && String(w.text || '').trim().toLowerCase() === note.toLowerCase());
      weakPointPatch = { weakPoints: index >= 0
        ? previous.map((w,i) => i === index ? { ...w, updatedAt: now, missCount: (Number(w.missCount) || 1) + 1 } : w)
        : [...previous.slice(-7), { text: note, source:'chatgpt', updatedAt:now, missCount:1 }] };
    }
    // Backfilled offline history must not rewind a newer review already on Mac.
    const updatedCue = keepCurrent ? cue : {
      ...cue,
      ...weakPointPatch,
      ...(plan ? { fsrsStability: plan.stability, fsrsDifficulty: plan.difficulty, fsrsLapses: plan.lapses, fsrsReps: plan.reps, fsrsTodayAnchor: plan.todayAnchor } : {}),
      status,
      intervalDays: reviewObj.intervalDays,
      easeFactor: reviewObj.easeFactor,
      streak: status === 'stable' ? (Number(cue.streak) || 0) + 1 : 0,
      nextReviewDate: reviewObj.nextReviewDate,
      lastReviewedAt: now,
      updatedAt: cue.updatedAt || now,
    };

    db.exec('BEGIN');
    try {
      upsertReviewStmt.run(
        reviewObj.id,
        reviewObj.cueId,
        reviewObj.taskKey || '',
        reviewObj.subjectId,
        reviewObj.subjectName,
        reviewObj.status,
        reviewObj.note || '',
        reviewObj.reviewedAt,
        reviewObj.nextReviewDate,
        0,
        reviewObj.intervalDays,
        reviewObj.easeFactor,
        JSON.stringify(reviewObj),
      );
      upsertCueStmt.run(
        updatedCue.id,
        updatedCue.subjectName || '',
        updatedCue.unit || '',
        updatedCue.prompt || '',
        updatedCue.answer || '',
        updatedCue.status,
        JSON.stringify(updatedCue),
        updatedCue.updatedAt,
      );
      rebuildRawStateFromSql();
      recordAudit('cue_review', `Recorded ${status} review for cue ${cueId}`);
      saveMutationReceipt(receipt, { review: reviewObj, cue: updatedCue });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { review: reviewObj, cue: updatedCue };
  }

  function correctLatestCueReview(cueId, grade, expectedGrade, rawPointRecall) {
    if (![1,2,3,4].includes(grade)) throw new Error('无效更正评分');
    const cue = getCue(cueId);
    const history = listCueReviews(cueId, 200);
    const prior = history.find(r=>!r.practiceOnly);
    if (!cue || !prior || localDateKey(prior.reviewedAt)!==localDateKey() || cue.lastReviewedAt!==prior.reviewedAt) throw new Error('未找到当前最新复习记录');
    const pointRecall=require('./cue-point-recall.cjs').normalizePointRecall(rawPointRecall,cue.markingPoints?.length);
    if (prior.fsrsGrade === grade && (!pointRecall || JSON.stringify(pointRecall)===JSON.stringify(prior.pointRecall))) return {review:prior,cue};
    if (expectedGrade && prior.fsrsGrade!==expectedGrade) throw new Error('原评分已变化，请刷新');
    if (history.filter(r=>!r.practiceOnly && localDateKey(r.reviewedAt)===localDateKey()).length!==1) throw new Error('当天存在多次复习，不能自动确定更正对象');
    const status = grade===1?'unclear':grade===2?'partial':'stable';
    const plan = require('./cue-fsrs-runtime.cjs').scheduleFsrsReview(cue,history,grade,new Date(prior.reviewedAt),undefined,pointRecall?{pointRecall}:undefined);
    const review = {...prior, pointRecall, evidence:pointRecall?{...(prior.evidence||{}),pointRecall}:undefined, recallMode:pointRecall?.hinted.length?'hinted':pointRecall?.independent.length===pointRecall?.total && pointRecall?'independent':undefined, status,fsrsGrade:grade, sameDayWeak:false, weakestStatus:undefined, note:undefined,
      intervalDays:plan.intervalDays,nextReviewDate:plan.nextReviewDate,scheduleReason:plan.scheduleReason,
      scoreCorrection:{previousGrade:prior.fsrsGrade,correctedAt:new Date().toISOString()}};
    let streak=0;for(const r of history.filter(r=>r.id!==prior.id&&!r.practiceOnly)){if(r.status!=='stable'||r.sameDayWeak)break;streak++;}
    const updated={...cue,status,intervalDays:plan.intervalDays,nextReviewDate:plan.nextReviewDate,streak:status==='stable'?streak+1:0,
      fsrsStability:plan.stability,fsrsDifficulty:plan.difficulty,fsrsLapses:plan.lapses,fsrsReps:plan.reps,fsrsTodayAnchor:plan.todayAnchor};
    db.exec('BEGIN');
    try {
      upsertReviewStmt.run(review.id,review.cueId,review.taskKey||'',review.subjectId||'',review.subjectName||'',status,'',review.reviewedAt,review.nextReviewDate,0,review.intervalDays,review.easeFactor||2.5,JSON.stringify(review));
      upsertCueStmt.run(updated.id,updated.subjectName||'',updated.unit||'',updated.prompt||'',updated.answer||'',status,JSON.stringify(updated),updated.updatedAt);
      rebuildRawStateFromSql();recordAudit('cue_review_correction','Corrected original rating for '+cueId);db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return {review,cue:updated};
  }

  function hasCueReview(id) {
    return Boolean(db.prepare('SELECT 1 FROM cue_reviews WHERE id = ?').get(String(id)));
  }

  function listCueReviews(cueId, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const rows = cueId
      ? db.prepare('SELECT payload_json FROM cue_reviews WHERE cue_id = ? ORDER BY reviewed_at DESC LIMIT ?').all(String(cueId).trim(), safeLimit)
      : db.prepare('SELECT payload_json FROM cue_reviews ORDER BY reviewed_at DESC LIMIT ?').all(safeLimit);
    return rows.map((r) => JSON.parse(r.payload_json));
  }

  function listSyncBackups() {
    return db
      .prepare('SELECT id, source_hash, cue_count, created_at FROM learning_sync_backups ORDER BY id DESC')
      .all()
      .map((row) => ({
        id: Number(row.id),
        sourceHash: row.source_hash,
        cueCount: Number(row.cue_count),
        createdAt: row.created_at,
      }));
  }

  function exportWorkspaceJson() {
    const row = getStateStmt.get();
    if (!row) return null;
    return row.raw_json;
  }

  function exportWorkspaceSnapshot() {
    const row = getStateStmt.get();
    if (!row) return null;
    return {
      raw: row.raw_json,
      sourceHash: row.source_hash,
      updatedAt: row.updated_at,
    };
  }

  function queryCues(options = {}) {
    const subject = typeof options.subject === 'string' ? options.subject.trim() : '';
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    const status = typeof options.status === 'string' ? options.status.trim() : '';
    const dueOnly = options.dueOnly === true;
    const todayYmd = typeof options.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.today)
      ? options.today
      : localDateKey();
    const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 200);
    const offset = Math.max(Number(options.offset) || 0, 0);

    const where = [];
    const params = [];
    if (subject) {
      if (subject === '未分类') {
        where.push("subject_name = ''");
      } else {
        where.push('subject_name = ?');
        params.push(subject);
      }
    }
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    if (query) {
      where.push('(prompt LIKE ? OR answer LIKE ? OR unit LIKE ? OR subject_name LIKE ?)');
      const pattern = `%${query}%`;
      params.push(pattern, pattern, pattern, pattern);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const mapRow = (row, parsed) => ({
      id: row.id,
      subjectName: row.subject_name || '未分类',
      unit: row.unit,
      prompt: row.prompt,
      answer: row.answer,
      status: row.status,
      nextReviewDate: parsed?.nextReviewDate || null,
      lastReviewedAt: parsed?.lastReviewedAt || null,
      reviewSkippedOn: parsed?.reviewSkippedOn || null,
      updatedAt: row.updated_at,
    });

    if (dueOnly) {
      const allRows = db
        .prepare(
          `SELECT id, subject_name, unit, prompt, answer, status, updated_at, payload_json
           FROM cues ${whereSql}
           ORDER BY updated_at DESC, id ASC`,
        )
        .all(...params);
      const matched = [];
      for (const row of allRows) {
        let parsed = null;
        try {
          parsed = JSON.parse(row.payload_json);
        } catch {}
        if (isCueDueOnDate(parsed || { updatedAt: row.updated_at }, todayYmd)) {
          matched.push(mapRow(row, parsed));
        }
      }
      return {
        total: matched.length,
        limit,
        offset,
        items: matched.slice(offset, offset + limit),
      };
    }

    const totalRow = db.prepare(`SELECT COUNT(*) AS cnt FROM cues ${whereSql}`).get(...params);
    const rows = db
      .prepare(
        `SELECT id, subject_name, unit, prompt, answer, status, updated_at, payload_json
         FROM cues ${whereSql}
         ORDER BY updated_at DESC, id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    return {
      total: Number(totalRow ? totalRow.cnt : 0),
      limit,
      offset,
      items: rows.map((row) => {
        let parsed = null;
        try { parsed = JSON.parse(row.payload_json); } catch {}
        return mapRow(row, parsed);
      }),
    };
  }

  const ALLOWED_PRIORITY_TIERS = new Set(['must', 'should', 'could']);
  const ALLOWED_SCOPE_BUCKETS = new Set(['today', 'weekly', 'inbox']);
  const ALLOWED_TASK_CATEGORIES = new Set(['homework', 'independent', 'cue-review', 'exam', 'note', 'preview', 'other']);
  const ALLOWED_TASK_STATUSES = new Set(['todo', 'in_progress', 'done', 'cancelled']);

  const upsertTaskRowStmt = db.prepare(`
    INSERT INTO tasks (
      id, title, date, scope_bucket, priority_tier, is_urgent, category, status,
      pinned, sort_order, duration_minutes, actual_minutes, pomodoro_count,
      start_time, end_time, deadline, course_id, course_name, course_color, linked_session,
      subject, unit, tags_json, recurrence_rule, recurrence_label, note,
      postpone_count, parent_task_id, payload_json, completed_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      date = excluded.date,
      scope_bucket = excluded.scope_bucket,
      priority_tier = excluded.priority_tier,
      is_urgent = excluded.is_urgent,
      category = excluded.category,
      status = excluded.status,
      pinned = excluded.pinned,
      sort_order = excluded.sort_order,
      duration_minutes = excluded.duration_minutes,
      actual_minutes = excluded.actual_minutes,
      pomodoro_count = excluded.pomodoro_count,
      start_time = excluded.start_time,
      end_time = excluded.end_time,
      deadline = excluded.deadline,
      course_id = excluded.course_id,
      course_name = excluded.course_name,
      course_color = excluded.course_color,
      linked_session = excluded.linked_session,
      subject = excluded.subject,
      unit = excluded.unit,
      tags_json = excluded.tags_json,
      recurrence_rule = excluded.recurrence_rule,
      recurrence_label = excluded.recurrence_label,
      note = excluded.note,
      postpone_count = excluded.postpone_count,
      parent_task_id = excluded.parent_task_id,
      payload_json = excluded.payload_json,
      completed_at = excluded.completed_at,
      updated_at = excluded.updated_at
  `);

  const insertSubtaskRowStmt = db.prepare(`
    INSERT INTO task_subtasks (id, task_id, seq, title, done, duration_minutes, completed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  function normalizeSubtasksList(rawList, taskId, nowIso) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    rawList.slice(0, 40).forEach((item, idx) => {
      const title = typeof item === 'string' ? item.trim().slice(0, 140) : String(item?.title || '').trim().slice(0, 140);
      if (!title) return;
      const done = typeof item === 'object' && item ? Boolean(item.done) : false;
      const id = typeof item === 'object' && typeof item?.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 100)
        : `${taskId}-chk-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
      out.push({
        id,
        title,
        done,
        ...(typeof item === 'object' && Number(item?.durationMinutes) > 0
          ? { durationMinutes: Math.min(180, Math.round(Number(item.durationMinutes))) }
          : {}),
        ...(done ? { completedAt: (typeof item === 'object' && item?.completedAt) || nowIso } : {}),
        createdAt: (typeof item === 'object' && item?.createdAt) || nowIso,
      });
    });
    return out;
  }

  function persistNormalizedTaskObject(task) {
    const now = new Date().toISOString();
    const id = String(task.id).trim();
    const tier = ALLOWED_PRIORITY_TIERS.has(task.priorityTier) ? task.priorityTier : 'should';
    const bucket = ALLOWED_SCOPE_BUCKETS.has(task.scopeBucket) ? task.scopeBucket : 'today';
    const status = ALLOWED_TASK_STATUSES.has(task.status) ? task.status : 'todo';
    const category = ALLOWED_TASK_CATEGORIES.has(task.category) ? task.category : 'other';
    const tags = Array.isArray(task.tags)
      ? [...new Set(task.tags.map((x) => String(x || '').trim().slice(0, 24)).filter(Boolean))].slice(0, 12)
      : [];
    const subtasks = normalizeSubtasksList(task.subtasks, id, task.updatedAt || now);
    const cleanPayload = {
      ...task,
      id,
      scopeBucket: bucket,
      priorityTier: tier,
      category,
      status,
      tags,
      subtasks,
    };

    upsertTaskRowStmt.run(
      id,
      String(task.title || '').trim().slice(0, 160),
      /^\d{4}-\d{2}-\d{2}$/.test(String(task.date || '')) ? String(task.date) : localDateKey(),
      bucket,
      tier,
      task.isUrgent !== undefined ? (task.isUrgent ? 1 : 0) : (tier === 'must' ? 1 : 0),
      category,
      status,
      task.pinned ? 1 : 0,
      Number.isFinite(Number(task.sortOrder)) ? Math.round(Number(task.sortOrder)) : 0,
      Math.min(360, Math.max(5, Math.round(Number(task.durationMinutes) || 25))),
      Math.max(0, Math.round(Number(task.actualMinutes) || 0)),
      Math.max(0, Math.round(Number(task.pomodoroCount) || 0)),
      typeof task.start === 'string' ? task.start.trim() : '',
      typeof task.endTime === 'string' ? task.endTime.trim() : '',
      typeof task.deadline === 'string' ? task.deadline.trim() : '',
      typeof task.courseId === 'string' ? task.courseId.trim().slice(0, 80) : '',
      typeof task.courseName === 'string' ? task.courseName.trim().slice(0, 80) : '',
      typeof task.courseColor === 'string' ? task.courseColor.trim().slice(0, 16) : '',
      typeof task.linkedSession === 'string' ? task.linkedSession.trim().slice(0, 80) : '',
      typeof task.subject === 'string' ? task.subject.trim().slice(0, 80) : '',
      typeof task.unit === 'string' ? task.unit.trim().slice(0, 120) : '',
      JSON.stringify(tags),
      typeof task.recurrenceRule === 'string' ? task.recurrenceRule.trim().slice(0, 160) : '',
      typeof task.recurrenceLabel === 'string' ? task.recurrenceLabel.trim().slice(0, 80) : '',
      typeof task.note === 'string' ? task.note.trim().slice(0, 2000) : '',
      Math.max(0, Math.round(Number(task.postponeCount) || 0)),
      typeof task.parentTaskId === 'string' ? task.parentTaskId.trim().slice(0, 100) : '',
      JSON.stringify(cleanPayload),
      status === 'done' ? String(task.completedAt || now) : '',
      String(task.createdAt || now),
      String(task.updatedAt || now),
    );

    db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(id);
    subtasks.forEach((sub, idx) => {
      insertSubtaskRowStmt.run(
        sub.id,
        id,
        idx,
        sub.title,
        sub.done ? 1 : 0,
        Number(sub.durationMinutes || 0),
        sub.done ? String(sub.completedAt || now) : '',
        String(sub.createdAt || now),
      );
    });

    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    const savedSubs = db
      .prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY seq ASC')
      .all(id)
      .map((r) => ({
        id: r.id,
        title: r.title,
        done: Boolean(r.done),
        ...(Number(r.duration_minutes) > 0 ? { durationMinutes: Number(r.duration_minutes) } : {}),
        ...(r.completed_at ? { completedAt: r.completed_at } : {}),
        createdAt: r.created_at,
      }));
    return mapSqlTaskRow(row, savedSubs);
  }

  function getSingleSqlTask(taskId) {
    const id = String(taskId || '').trim();
    if (!id) return null;
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!row) return null;
    const subs = db
      .prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY seq ASC')
      .all(id)
      .map((r) => ({
        id: r.id,
        title: r.title,
        done: Boolean(r.done),
        ...(Number(r.duration_minutes) > 0 ? { durationMinutes: Number(r.duration_minutes) } : {}),
        ...(r.completed_at ? { completedAt: r.completed_at } : {}),
        createdAt: r.created_at,
      }));
    return mapSqlTaskRow(row, subs);
  }

  function loadWorkspaceStateObject() {
    const stateRow = getStateStmt.get();
    let base = {
      schemaVersion: 1,
      timetable: null,
      settings: { automaticTasksEnabled: true, mode: 'term' },
      manualTasks: [],
      dailyTaskPlans: {},
      completions: {},
      cancellations: {},
      reviewProgress: {},
      cues: [],
      cueReviews: [],
      learningRecords: [],
      learningCatalog: [],
      learningReminders: [],
      cueCollectionUpdates: [],
      cueChangeHistory: [],
      cueSimilarityDecisions: [],
      cueMemos: [],
      cueAnswerCards: [],
    };
    if (stateRow && stateRow.raw_json) {
      try {
        base = { ...base, ...JSON.parse(stateRow.raw_json) };
      } catch {}
    }
    return base;
  }

  function createManualTasks(tasksInput, operationId) {
    const receipt = findMutationReceipt(operationId, ['task-create', tasksInput]);
    if (receipt?.prior) return receipt.prior;
    const list = Array.isArray(tasksInput) ? tasksInput : (tasksInput ? [tasksInput] : []);
    if (list.length === 0) throw new Error('至少需要 1 条学习任务');
    if (list.length > 50) throw new Error('单次最多创建 50 条学习任务');
    const todayYmd = localDateKey();
    const now = new Date().toISOString();
    const maxSortRow = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM tasks').get();
    let nextSort = Number(maxSortRow ? maxSortRow.m : -1) + 1;

    const normalized = list.map((raw, idx) => {
      if (!raw || typeof raw !== 'object') throw new Error(`第 ${idx + 1} 条任务格式无效`);
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 160) : '';
      if (!title) throw new Error(`第 ${idx + 1} 条任务标题不能为空`);
      const scopeBucket = ALLOWED_SCOPE_BUCKETS.has(raw.scopeBucket) ? raw.scopeBucket : 'today';
      const date = typeof raw.date === 'string' && raw.date.trim() ? raw.date.trim() : todayYmd;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`第 ${idx + 1} 条任务日期必须是 YYYY-MM-DD`);
      const deadline = typeof raw.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.deadline.trim())
        ? raw.deadline.trim()
        : undefined;
      const rawType = typeof raw.type === 'string' ? raw.type.trim() : 'cue-review';
      const type = ALLOWED_TASK_TYPES.has(rawType) ? rawType : 'cue-review';
      const category = ALLOWED_TASK_CATEGORIES.has(raw.category)
        ? raw.category
        : (type === 'cue-review' ? 'cue-review' : type === 'exam' ? 'exam' : type === 'practice' ? 'independent' : 'homework');
      const isNonUrgentStudyCat = category === 'cue-review' || category === 'note' || category === 'preview';
      const priorityTier = ALLOWED_PRIORITY_TIERS.has(raw.priorityTier)
        ? raw.priorityTier
        : 'should';
      const hasImminentDeadline = Boolean(deadline && deadline <= addCalendarDaysYmd(date, 1));
      const isUrgent = raw.isUrgent !== undefined
        ? Boolean(raw.isUrgent)
        : (isNonUrgentStudyCat ? hasImminentDeadline : (priorityTier === 'must' || hasImminentDeadline));
      const durationMinutes = Math.min(360, Math.max(5, Math.round(Number(raw.durationMinutes) || 25)));
      const courseId = typeof raw.courseId === 'string' && raw.courseId.trim() ? raw.courseId.trim().slice(0, 80) : undefined;
      const courseName = typeof raw.courseName === 'string' && raw.courseName.trim() ? raw.courseName.trim().slice(0, 80) : undefined;
      const courseColor = typeof raw.courseColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.courseColor.trim())
        ? raw.courseColor.trim()
        : undefined;
      const linkedSession = typeof raw.linkedSession === 'string' && raw.linkedSession.trim()
        ? raw.linkedSession.trim().slice(0, 80)
        : undefined;
      const subject = typeof raw.subject === 'string' && raw.subject.trim()
        ? raw.subject.trim().slice(0, 80)
        : (courseName || undefined);
      const subjectId = typeof raw.subjectId === 'string' && raw.subjectId.trim()
        ? raw.subjectId.trim().slice(0, 80)
        : (subject ? subject.toLowerCase().replace(/\s+/g, '-') : undefined);
      const unit = typeof raw.unit === 'string' && raw.unit.trim() ? raw.unit.trim().slice(0, 120) : undefined;
      const start = typeof raw.start === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw.start.trim())
        ? raw.start.trim()
        : undefined;
      const endTime = typeof raw.endTime === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw.endTime.trim())
        ? raw.endTime.trim()
        : undefined;
      const location = typeof raw.location === 'string' && raw.location.trim()
        ? raw.location.trim().slice(0, 120)
        : undefined;
      const reminderMinutesBefore = raw.reminderMinutesBefore !== undefined && raw.reminderMinutesBefore !== null && raw.reminderMinutesBefore !== '' && Number.isFinite(Number(raw.reminderMinutesBefore))
        ? Math.min(1440, Math.max(0, Math.round(Number(raw.reminderMinutesBefore))))
        : undefined;
      const reminderAt = typeof raw.reminderAt === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw.reminderAt.trim())
        ? raw.reminderAt.trim()
        : undefined;
      const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim().slice(0, 2000) : undefined;
      const tags = Array.isArray(raw.tags)
        ? raw.tags.map((x) => String(x || '').trim().slice(0, 24)).filter(Boolean).slice(0, 12)
        : [];
      let recurrenceRule = '';
      let recurrenceLabel = '';
      if (raw.recurrenceRule || raw.recurrencePreset) {
        const built = buildRecurrenceRule(raw.recurrencePreset || raw.recurrenceRule, {
          dateYmd: date,
          courseWeekdays: Array.isArray(raw.courseWeekdays) ? raw.courseWeekdays : [],
        });
        recurrenceRule = built.rule;
        recurrenceLabel = typeof raw.recurrenceLabel === 'string' && raw.recurrenceLabel.trim()
          ? raw.recurrenceLabel.trim()
          : built.label;
      }
      const cueIds = Array.isArray(raw.cueIds)
        ? raw.cueIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 50)
        : (Array.isArray(raw.scope?.cueIds)
          ? raw.scope.cueIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 50)
          : []);
      const id = typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 100)
        : `ai-task-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
      return {
        id,
        title,
        type,
        date,
        scopeBucket,
        priorityTier,
        isUrgent,
        category,
        pinned: Boolean(raw.pinned),
        sortOrder: Number.isFinite(Number(raw.sortOrder)) ? Number(raw.sortOrder) : nextSort++,
        ...(deadline ? { deadline } : {}),
        ...(start ? { start } : {}),
        ...(endTime ? { endTime } : {}),
        ...(location ? { location } : {}),
        ...(reminderMinutesBefore !== undefined ? { reminderMinutesBefore } : {}),
        ...(reminderAt ? { reminderAt } : {}),
        durationMinutes,
        actualMinutes: Math.max(0, Math.round(Number(raw.actualMinutes) || 0)),
        pomodoroCount: Math.max(0, Math.round(Number(raw.pomodoroCount) || 0)),
        postponeCount: Math.max(0, Math.round(Number(raw.postponeCount) || 0)),
        status: ALLOWED_TASK_STATUSES.has(raw.status) ? raw.status : 'todo',
        ...(courseId ? { courseId } : {}),
        ...(courseName ? { courseName } : {}),
        ...(courseColor ? { courseColor } : {}),
        ...(linkedSession ? { linkedSession } : {}),
        ...(subjectId ? { subjectId } : {}),
        ...(subject ? { subject } : {}),
        ...(unit ? { unit } : {}),
        tags,
        ...(recurrenceRule ? { recurrenceRule, recurrenceLabel: recurrenceLabel || describeRecurrenceRule(recurrenceRule) } : {}),
        ...(raw.recurrenceOriginId ? { recurrenceOriginId: String(raw.recurrenceOriginId) } : {}),
        ...(note ? { note } : {}),
        subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
        ...(cueIds.length ? { scope: { cueIds } } : {}),
        guide: { tab: 'learn', subTab: 'review' },
        createdAt: now,
        updatedAt: now,
      };
    });

    db.exec('BEGIN');
    try {
      function normalizeCoreTitle(rawTitle) {
        return String(rawTitle || '')
          .replace(/[（(][^）)]*(?:张待复习|待复习|昨日|今日|\d{1,2}[/-]\d{1,2})[^）)]*[）)]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      }

      function mergeSubjectsList(a, b) {
        const split = (s) =>
          String(s || '')
            .split(/[、/,，]+/)
            .map((x) => x.trim())
            .filter(Boolean);
        return Array.from(new Set([...split(a), ...split(b)]));
      }

      function findRollingMatch(task) {
        const activeRows = db.prepare(`
          SELECT * FROM tasks
          WHERE status NOT IN ('done', 'cancelled')
          ORDER BY date DESC, updated_at DESC
        `).all();
        const isCue = /到期\s*CUE|错题闭卷复习|CUE\s*复习/i.test(task.title);
        const isNote = /课堂笔记整理|提炼\s*CUE/i.test(task.title);
        const taskCore = normalizeCoreTitle(task.title);
        const taskSubj = String(task.courseName || task.subject || '').trim().toLowerCase();

        for (const row of activeRows) {
          const rowIsCue = /到期\s*CUE|错题闭卷复习|CUE\s*复习/i.test(row.title);
          if (isCue && rowIsCue) return { row, mode: 'cue-review' };

          const rowIsNote = /课堂笔记整理|提炼\s*CUE/i.test(row.title);
          if (isNote && rowIsNote) {
            return { row, mode: 'note' };
          }

          // Exact normalized core title match across days for the same subject (rolling update instead of duplicate)
          const rowSubj = String(row.course_name || row.subject || '').trim().toLowerCase();
          const rowCore = normalizeCoreTitle(row.title);
          if (taskCore && rowCore === taskCore && (!taskSubj || !rowSubj || taskSubj === rowSubj)) {
            return { row, mode: 'exact-core' };
          }
        }
        return null;
      }

      const splitSubjectTokens = (...rawVals) => {
        const out = [];
        const seen = new Set();
        for (const raw of rawVals) {
          const str = String(raw || '');
          // Also pull subjects inside （...） if present
          const parenMatch = str.match(/[（(]([^）)]+)[）)]/);
          const sources = parenMatch ? [parenMatch[1], str.replace(/[（(][^）)]+[）)]/g, '')] : [str];
          for (const src of sources) {
            for (const part of src.split(/[、/,，|]+/)) {
              const clean = part
                .replace(/·.*$/, '')
                .replace(/到期\s*CUE.*$/i, '')
                .replace(/课堂笔记整理.*$/i, '')
                .replace(/提炼\s*CUE.*$/i, '')
                .replace(/错题闭卷复习.*$/i, '')
                .replace(/\d+\s*张待复习/g, '')
                .trim();
              if (!clean || clean.length > 24 || seen.has(clean.toLowerCase())) continue;
              seen.add(clean.toLowerCase());
              out.push(clean);
            }
          }
        }
        return out;
      };

      const syncPerSubjectSubtasks = (taskId, mode, subjects, incomingTitles = []) => {
        const existingSubs = db.prepare('SELECT id, title, done, duration_minutes, completed_at FROM task_subtasks WHERE task_id = ? ORDER BY seq ASC').all(taskId);
        // Preserve done state & latest due-count text per subject
        const doneBySubj = new Map();
        const latestLabelBySubj = new Map();
        const allCandidateTitles = [...existingSubs.map((s) => s.title), ...incomingTitles];
        for (const s of existingSubs) {
          const subjs = splitSubjectTokens(s.title);
          if (subjs.length === 1 && s.done) doneBySubj.set(subjs[0].toLowerCase(), s.completed_at || now);
        }
        for (const t of allCandidateTitles) {
          const cleanT = String(t || '').trim();
          const subjs = splitSubjectTokens(cleanT);
          if (subjs.length === 1 && /·/.test(cleanT)) {
            latestLabelBySubj.set(subjs[0].toLowerCase(), cleanT);
          }
        }
        const suffix = mode === 'cue-review' ? '到期 CUE / 错题闭卷复习' : '课堂笔记整理 & 提炼 CUE 卡片';
        db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(taskId);
        const insertSub = db.prepare(`
          INSERT INTO task_subtasks (id, task_id, seq, title, done, duration_minutes, completed_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        subjects.forEach((subj, idx) => {
          const key = subj.toLowerCase();
          const doneAt = doneBySubj.get(key) || '';
          const label = (mode === 'cue-review' && latestLabelBySubj.get(key)) || `${subj} · ${suffix}`;
          insertSub.run(
            `sub-${taskId}-${idx}-${Date.now().toString(36)}`,
            taskId,
            idx,
            label.slice(0, 140),
            doneAt ? 1 : 0,
            15,
            doneAt,
            now,
          );
        });
      };

      const created = [];
      let mergedCount = 0;
      for (const task of normalized) {
        const exists = db.prepare('SELECT id FROM tasks WHERE id = ?').get(task.id);
        if (exists) continue;

        const rolling = findRollingMatch(task);
        if (rolling) {
          const { row, mode } = rolling;
          const nextDate = task.date && (!row.date || task.date >= row.date) ? task.date : row.date;
          const nextBucket = task.scopeBucket === 'today' ? 'today' : (row.scope_bucket || task.scopeBucket);
          const existingSubsForSplit = db.prepare('SELECT title FROM task_subtasks WHERE task_id = ?').all(row.id);
          const mergedSubjs = splitSubjectTokens(
            row.title,
            row.course_name || row.subject,
            task.title,
            task.courseName || task.subject,
            ...existingSubsForSplit.map((s) => s.title),
          );
          let nextTitle = task.title;
          if (mode === 'cue-review' && mergedSubjs.length > 0) {
            nextTitle = mergedSubjs.length > 1
              ? `到期 CUE / 错题闭卷复习（${mergedSubjs.join('、')}）`
              : `${mergedSubjs[0]} · 到期 CUE / 错题闭卷复习`;
          } else if (mode === 'note' && mergedSubjs.length > 0) {
            nextTitle = mergedSubjs.length > 1
              ? `课堂笔记整理 & 提炼 CUE 卡片（${mergedSubjs.join('、')}）`
              : `${mergedSubjs[0]} · 课堂笔记整理 & 提炼 CUE 卡片`;
          }
          const nextSubject = mergedSubjs.length > 0 ? mergedSubjs.join(' / ') : (task.subject || row.subject || '');
          const nextDuration = Math.min(60, Math.max(Number(row.duration_minutes) || 20, Number(task.durationMinutes) || 20));
          const nextTier = (mode === 'cue-review' || mode === 'note') ? 'should' : (row.priority_tier || task.priorityTier);
          const nextUrgent = (mode === 'cue-review' || mode === 'note') ? 0 : (row.is_urgent ? 1 : (task.isUrgent ? 1 : 0));

          db.prepare(`
            UPDATE tasks
            SET title = ?, date = ?, scope_bucket = ?, subject = ?, course_name = ?,
                duration_minutes = ?, priority_tier = ?, is_urgent = ?, updated_at = ?
            WHERE id = ?
          `).run(nextTitle, nextDate, nextBucket, nextSubject, nextSubject, nextDuration, nextTier, nextUrgent, now, row.id);

          const incomingSubs = Array.isArray(task.subtasks) && task.subtasks.length > 0
            ? task.subtasks.map((s) => (typeof s === 'string' ? s : s?.title)).filter(Boolean)
            : (mode === 'cue-review' || mode === 'note' ? [task.title] : []);

          if ((mode === 'cue-review' || mode === 'note') && mergedSubjs.length > 0) {
            syncPerSubjectSubtasks(row.id, mode, mergedSubjs, incomingSubs);
          } else {
            const existingSubs = db.prepare('SELECT title FROM task_subtasks WHERE task_id = ?').all(row.id);
            const existingSubTitles = new Set(existingSubs.map((s) => String(s.title || '').trim().toLowerCase()));
            let nextSeq = existingSubs.length;
            const insertSub = db.prepare(`
              INSERT INTO task_subtasks (id, task_id, seq, title, done, duration_minutes, completed_at, created_at)
              VALUES (?, ?, ?, ?, 0, ?, '', ?)
            `);
            for (const subTitle of incomingSubs) {
              const cleanSub = String(subTitle || '').trim().slice(0, 140);
              if (!cleanSub || existingSubTitles.has(cleanSub.toLowerCase())) continue;
              existingSubTitles.add(cleanSub.toLowerCase());
              insertSub.run(`sub-${row.id}-${nextSeq}-${Date.now().toString(36)}`, row.id, nextSeq++, cleanSub, 15, now);
            }
          }

          mergedCount += 1;
          const updatedRow = db.prepare('SELECT * FROM tasks WHERE id = ?').get(row.id);
          const subsMap = readAllSubtasksByTask();
          created.push(mapSqlTaskRow(updatedRow, subsMap.get(row.id)));
          continue;
        }

        const saved = persistNormalizedTaskObject(task);
        created.push(saved);
      }
      rebuildRawStateFromSql();
      recordAudit('manual_task_create', `Created/merged ${created.length} study task(s) (${mergedCount} updated in-place)`);
      const totalManualTasks = Number(db.prepare('SELECT COUNT(*) AS cnt FROM tasks').get().cnt);
      const result = saveMutationReceipt(receipt, { created, mergedCount, totalManualTasks });
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function updateManualTask(id, patch = {}, operationId) {
    const receipt = findMutationReceipt(operationId, ['task-update', id, patch]);
    if (receipt?.prior) return receipt.prior;
    const taskId = typeof id === 'string' ? id.trim() : '';
    if (!taskId) throw new Error('缺少有效的任务 ID');
    if (!patch || typeof patch !== 'object') throw new Error('任务更新内容无效');
    db.exec('BEGIN');
    try {
      const cur = getSingleSqlTask(taskId);
      if (!cur) throw new Error(`未找到任务 (${taskId})`);
      const now = new Date().toISOString();
      const next = { ...cur, updatedAt: now };

      if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim().slice(0, 160);
      if (typeof patch.subject === 'string') {
        const s = patch.subject.trim().slice(0, 80);
        if (s) next.subject = s;
        else delete next.subject;
      }
      if (typeof patch.unit === 'string') {
        const u = patch.unit.trim().slice(0, 120);
        if (u) next.unit = u;
        else delete next.unit;
      }
      if (typeof patch.courseId === 'string') {
        const cid = patch.courseId.trim().slice(0, 80);
        if (cid) next.courseId = cid;
        else {
          delete next.courseId;
          delete next.courseName;
          delete next.courseColor;
        }
      }
      if (typeof patch.courseName === 'string') next.courseName = patch.courseName.trim().slice(0, 80) || undefined;
      if (typeof patch.courseColor === 'string') next.courseColor = patch.courseColor.trim().slice(0, 16) || undefined;
      if (typeof patch.linkedSession === 'string') {
        const ls = patch.linkedSession.trim().slice(0, 80);
        if (ls) next.linkedSession = ls;
        else delete next.linkedSession;
      }
      if (typeof patch.note === 'string') {
        const n = patch.note.trim().slice(0, 2000);
        if (n) next.note = n;
        else delete next.note;
      }
      if (patch.pinned !== undefined) next.pinned = Boolean(patch.pinned);
      if (patch.isUrgent !== undefined) next.isUrgent = Boolean(patch.isUrgent);
      if (patch.sortOrder !== undefined && Number.isFinite(Number(patch.sortOrder))) {
        next.sortOrder = Math.round(Number(patch.sortOrder));
      }
      if (patch.durationMinutes !== undefined) next.durationMinutes = Math.min(360, Math.max(5, Math.round(Number(patch.durationMinutes) || 25)));
      if (patch.actualMinutes !== undefined) next.actualMinutes = Math.max(0, Math.round(Number(patch.actualMinutes) || 0));
      if (typeof patch.completionNote === 'string') {
        const cn = patch.completionNote.trim().slice(0, 400);
        if (cn) next.completionNote = cn;
        else delete next.completionNote;
      }
      if (['faster', 'on_time', 'overtime'].includes(String(patch.efficiencyRating || ''))) {
        next.efficiencyRating = String(patch.efficiencyRating);
      }
      if (patch.pomodoroCount !== undefined) next.pomodoroCount = Math.max(0, Math.round(Number(patch.pomodoroCount) || 0));
      if (ALLOWED_SCOPE_BUCKETS.has(patch.scopeBucket)) next.scopeBucket = patch.scopeBucket;
      if (ALLOWED_PRIORITY_TIERS.has(patch.priorityTier)) next.priorityTier = patch.priorityTier;
      if (ALLOWED_TASK_CATEGORIES.has(patch.category)) next.category = patch.category;
      if (Array.isArray(patch.tags)) {
        next.tags = patch.tags.map((x) => String(x || '').trim().slice(0, 24)).filter(Boolean).slice(0, 12);
      }
      if (Array.isArray(patch.subtasks)) {
        next.subtasks = patch.subtasks;
      }
      if (patch.start === '' || patch.start === null) delete next.start;
      else if (typeof patch.start === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(patch.start.trim())) next.start = patch.start.trim();
      if (patch.endTime === '' || patch.endTime === null) delete next.endTime;
      else if (typeof patch.endTime === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(patch.endTime.trim())) next.endTime = patch.endTime.trim();
      if (patch.location === '' || patch.location === null) delete next.location;
      else if (typeof patch.location === 'string') {
        const loc = patch.location.trim().slice(0, 120);
        if (loc) next.location = loc;
        else delete next.location;
      }
      if (patch.reminderMinutesBefore === '' || patch.reminderMinutesBefore === null) delete next.reminderMinutesBefore;
      else if (patch.reminderMinutesBefore !== undefined && Number.isFinite(Number(patch.reminderMinutesBefore))) {
        next.reminderMinutesBefore = Math.min(1440, Math.max(0, Math.round(Number(patch.reminderMinutesBefore))));
      }
      if (patch.reminderAt === '' || patch.reminderAt === null) delete next.reminderAt;
      else if (typeof patch.reminderAt === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(patch.reminderAt.trim())) {
        next.reminderAt = patch.reminderAt.trim();
      }

      if (patch.recurrenceRule !== undefined || patch.recurrencePreset !== undefined) {
        const rawRec = patch.recurrencePreset !== undefined ? patch.recurrencePreset : patch.recurrenceRule;
        if (!rawRec || rawRec === 'none') {
          delete next.recurrenceRule;
          delete next.recurrenceLabel;
        } else {
          const built = buildRecurrenceRule(rawRec, {
            dateYmd: next.date,
            courseWeekdays: Array.isArray(patch.courseWeekdays) ? patch.courseWeekdays : [],
          });
          if (built.rule) {
            next.recurrenceRule = built.rule;
            next.recurrenceLabel = typeof patch.recurrenceLabel === 'string' && patch.recurrenceLabel.trim()
              ? patch.recurrenceLabel.trim()
              : built.label;
          } else {
            delete next.recurrenceRule;
            delete next.recurrenceLabel;
          }
        }
      }

      if (patch.deadline === '' || patch.deadline === null) delete next.deadline;
      else if (typeof patch.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.deadline.trim())) next.deadline = patch.deadline.trim();

      if (typeof patch.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.date.trim())) {
        const nextDate = patch.date.trim();
        if (patch.incrementPostpone || (cur.scopeBucket === 'today' && next.scopeBucket === 'today' && nextDate > cur.date && cur.status !== 'done')) {
          next.postponeCount = (cur.postponeCount || 0) + 1;
        }
        next.date = nextDate;
      }

      let nextRecurringTask = null;
      if (ALLOWED_TASK_STATUSES.has(patch.status)) {
        const wasDone = cur.status === 'done';
        next.status = patch.status;
        if (patch.status === 'done') {
          next.completedAt = now;
          // Automatic recurring task rollover with checklist reset (rrule + Donetick pattern)
          if (!wasDone && !patch.skipRecurrence && next.recurrenceRule) {
            const todayYmd = localDateKey();
            const anchor = next.date >= todayYmd ? next.date : todayYmd;
            const nextOccDate = computeNextRecurrenceDate(next.recurrenceRule, anchor);
            if (nextOccDate) {
              const originId = next.recurrenceOriginId || next.id;
              const dupRow = db
                .prepare("SELECT id FROM tasks WHERE date = ? AND title = ? AND status IN ('todo', 'in_progress')")
                .get(nextOccDate, next.title);
              if (!dupRow) {
                const spawnedId = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                const resetSubs = (Array.isArray(next.subtasks) ? next.subtasks : []).map((s, idx) => ({
                  id: `${spawnedId}-chk-${idx}`,
                  title: s.title,
                  done: false,
                  ...(s.durationMinutes ? { durationMinutes: s.durationMinutes } : {}),
                  createdAt: now,
                }));
                nextRecurringTask = persistNormalizedTaskObject({
                  ...next,
                  id: spawnedId,
                  date: nextOccDate,
                  scopeBucket: 'today',
                  status: 'todo',
                  actualMinutes: 0,
                  pomodoroCount: 0,
                  postponeCount: 0,
                  recurrenceOriginId: originId,
                  subtasks: resetSubs,
                  completedAt: '',
                  createdAt: now,
                  updatedAt: now,
                });
              }
            }
          }
        } else {
          delete next.completedAt;
        }
      }

      const saved = persistNormalizedTaskObject(next);
      rebuildRawStateFromSql();
      recordAudit('manual_task_update', `Updated task ${taskId}`);
      const result = saveMutationReceipt(receipt, { task: saved, ...(nextRecurringTask ? { nextRecurringTask } : {}) });
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function manageTaskSubtask({ taskId, subAction, subtaskId, title, done, orderedIds } = {}) {
    const cleanTaskId = String(taskId || '').trim();
    if (!cleanTaskId) throw new Error('缺少任务 ID');
    db.exec('BEGIN');
    try {
      const cur = getSingleSqlTask(cleanTaskId);
      if (!cur) throw new Error(`未找到任务 (${cleanTaskId})`);
      const now = new Date().toISOString();
      let subs = Array.isArray(cur.subtasks) ? [...cur.subtasks] : [];

      if (subAction === 'add') {
        const cleanTitle = String(title || '').trim().slice(0, 140);
        if (!cleanTitle) throw new Error('子任务检查项标题不能为空');
        subs.push({
          id: `${cleanTaskId}-chk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          title: cleanTitle,
          done: false,
          createdAt: now,
        });
      } else if (subAction === 'toggle') {
        subs = subs.map((s) => {
          if (s.id !== subtaskId) return s;
          const nextDone = done !== undefined ? Boolean(done) : !s.done;
          return {
            ...s,
            done: nextDone,
            ...(nextDone ? { completedAt: now } : { completedAt: undefined }),
          };
        });
      } else if (subAction === 'update') {
        const cleanTitle = String(title || '').trim().slice(0, 140);
        if (!cleanTitle) throw new Error('子任务检查项标题不能为空');
        subs = subs.map((s) => (s.id === subtaskId ? { ...s, title: cleanTitle } : s));
      } else if (subAction === 'delete') {
        subs = subs.filter((s) => s.id !== subtaskId);
      } else if (subAction === 'reorder' && Array.isArray(orderedIds)) {
        const byId = new Map(subs.map((s) => [s.id, s]));
        const reordered = [];
        for (const oid of orderedIds) {
          if (byId.has(oid)) {
            reordered.push(byId.get(oid));
            byId.delete(oid);
          }
        }
        subs = [...reordered, ...byId.values()];
      } else {
        throw new Error(`不支持的子任务操作 (${subAction})`);
      }

      const saved = persistNormalizedTaskObject({ ...cur, subtasks: subs, updatedAt: now });
      rebuildRawStateFromSql();
      recordAudit('task_subtask_update', `${subAction} subtask on ${cleanTaskId}`);
      db.exec('COMMIT');
      return { task: saved };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function logTaskFocus(id, { minutes = 0, completedPomodoro = false, markDone = false, returnToTodo = false } = {}) {
    const taskId = String(id || '').trim();
    if (!taskId) throw new Error('缺少有效的任务 ID');
    const addedMin = Math.max(0, Math.min(480, Math.round(Number(minutes) || 0)));
    db.exec('BEGIN');
    try {
      const cur = getSingleSqlTask(taskId);
      if (!cur) throw new Error(`未找到任务 (${taskId})`);
      const now = new Date().toISOString();
      let nextStatus = cur.status;
      if (markDone) nextStatus = 'done';
      else if (returnToTodo && cur.status === 'in_progress') nextStatus = 'todo';
      else if (!returnToTodo && cur.status === 'todo' && (addedMin > 0 || completedPomodoro)) nextStatus = 'in_progress';
      const next = {
        ...cur,
        actualMinutes: (cur.actualMinutes || 0) + addedMin,
        pomodoroCount: (cur.pomodoroCount || 0) + (completedPomodoro ? 1 : 0),
        status: nextStatus,
        ...(nextStatus === 'done' && cur.status !== 'done' ? { completedAt: now } : {}),
        updatedAt: now,
      };
      const saved = persistNormalizedTaskObject(next);
      rebuildRawStateFromSql();
      recordAudit('task_focus_log', `Logged ${addedMin}m focus on ${taskId}`);
      db.exec('COMMIT');
      return { task: saved };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function reorderManualTasks(orderedIds = []) {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) return { updated: 0 };
    const stmt = db.prepare('UPDATE tasks SET sort_order = ?, updated_at = ? WHERE id = ?');
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      let updated = 0;
      orderedIds.forEach((rawId, idx) => {
        const cleanId = String(rawId || '').trim();
        if (!cleanId) return;
        const res = stmt.run(idx, now, cleanId);
        updated += Number(res.changes || 0);
      });
      rebuildRawStateFromSql();
      db.exec('COMMIT');
      return { updated };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function splitManualTask(id, subtasksInput) {
    const taskId = typeof id === 'string' ? id.trim() : '';
    if (!taskId) throw new Error('缺少有效的任务 ID');
    const list = Array.isArray(subtasksInput) ? subtasksInput : [];
    if (list.length < 2 || list.length > 6) throw new Error('请拆分为 2 到 6 个可执行的小任务');
    db.exec('BEGIN');
    try {
      const parent = getSingleSqlTask(taskId);
      if (!parent) throw new Error(`未找到任务 (${taskId})`);
      const now = new Date().toISOString();
      const created = [];
      list.forEach((item, i) => {
        const title = typeof item === 'string' ? item.trim().slice(0, 160) : String(item?.title || '').trim().slice(0, 160);
        if (!title) return;
        const mins = Math.min(180, Math.max(5, Math.round(Number(item?.durationMinutes) || Math.max(15, Math.round(parent.durationMinutes / list.length)))));
        const bucket = ALLOWED_SCOPE_BUCKETS.has(item?.scopeBucket) ? item.scopeBucket : (i === 0 ? 'today' : 'weekly');
        const tier = ALLOWED_PRIORITY_TIERS.has(item?.priorityTier) ? item.priorityTier : (i === 0 ? parent.priorityTier : 'should');
        const sub = persistNormalizedTaskObject({
          id: `sub-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          title,
          type: parent.type || 'study',
          date: typeof item?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : localDateKey(),
          scopeBucket: bucket,
          priorityTier: tier,
          isUrgent: tier === 'must' ? true : Boolean(parent.isUrgent),
          category: parent.category || 'other',
          ...(parent.deadline ? { deadline: parent.deadline } : {}),
          ...(parent.courseId ? { courseId: parent.courseId } : {}),
          ...(parent.courseName ? { courseName: parent.courseName } : {}),
          ...(parent.courseColor ? { courseColor: parent.courseColor } : {}),
          ...(parent.subject ? { subject: parent.subject } : {}),
          ...(parent.unit ? { unit: parent.unit } : {}),
          tags: Array.isArray(parent.tags) ? parent.tags : [],
          durationMinutes: mins,
          postponeCount: 0,
          status: 'todo',
          parentTaskId: parent.id,
          guide: { tab: 'learn', subTab: 'review' },
          createdAt: now,
          updatedAt: now,
        });
        created.push(sub);
      });
      if (created.length < 2) throw new Error('至少需要 2 条非空子任务标题');
      persistNormalizedTaskObject({
        ...parent,
        status: 'cancelled',
        splitInto: created.map((c) => c.id),
        updatedAt: now,
      });
      rebuildRawStateFromSql();
      recordAudit('manual_task_split', `Split task ${taskId} into ${created.length} subtasks`);
      db.exec('COMMIT');
      return { parentId: taskId, created };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function deleteManualTask(id, operationId) {
    const receipt = findMutationReceipt(operationId, ['task-delete', id]);
    if (receipt?.prior) return receipt.prior;
    const taskId = typeof id === 'string' ? id.trim() : '';
    if (!taskId) throw new Error('缺少有效的任务 ID');
    db.exec('BEGIN');
    try {
      const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
      if (!existing) throw new Error(`未找到任务 (${taskId})`);
      const existingSubs = db.prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY seq ASC').all(taskId);
      const trashId = saveToTrash(
        'task',
        taskId,
        String(existing.title || '未命名任务'),
        [existing.course_name || existing.subject, existing.date].filter(Boolean).join(' · '),
        { taskRow: existing, subtaskRows: existingSubs },
      );
      db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(taskId);
      db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);
      rebuildRawStateFromSql();
      recordAudit('manual_task_delete', `Deleted task ${taskId} (trash ${trashId})`);
      const result = saveMutationReceipt(receipt, { deleted: true, id: taskId, trashId });
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function sanitizeFreeBlocks(rawBlocks) {
    if (!Array.isArray(rawBlocks)) return null;
    const toMin = (hhmm) => {
      const m = String(hhmm || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    const out = [];
    for (let i = 0; i < Math.min(20, rawBlocks.length); i += 1) {
      const b = rawBlocks[i];
      if (!b || typeof b !== 'object') continue;
      const sMin = toMin(b.start);
      const eMin = toMin(b.end);
      if (sMin === null || eMin === null || eMin - sMin < 10) continue;
      out.push({
        id: String(b.id || `fb-${sMin}-${eMin}-${i}`).slice(0, 48),
        start: String(b.start),
        end: String(b.end),
        durationMinutes: eMin - sMin,
        label: String(b.label || '空余自习').trim().slice(0, 40) || '空余自习',
        ...(b.overridesClass ? { overridesClass: true } : {}),
      });
    }
    out.sort((a, b) => a.start.localeCompare(b.start));
    return out;
  }

  function weekdayKeyForDate(dateYmd) {
    const [y, m, d] = dateYmd.split('-').map(Number);
    const dow = new Date(y, m - 1, d, 12).getDay();
    return { dow, key: `weekday-${dow}` };
  }

  function saveDailyTaskPlan(dateInput, patch = {}) {
    const date = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim()) ? dateInput.trim() : localDateKey();
    db.exec('BEGIN');
    try {
      const existingRow = db.prepare('SELECT payload_json FROM daily_task_plans WHERE date = ?').get(date);
      let cur = { availableMinutes: 120, independentAccuracy: null, weaknessResolved: 0, weaknessNote: '', memoNote: '' };
      if (existingRow && existingRow.payload_json) {
        try {
          cur = { ...cur, ...JSON.parse(existingRow.payload_json) };
        } catch {}
      }
      const next = { ...cur };
      if (patch.availableMinutes !== undefined) next.availableMinutes = Math.min(720, Math.max(15, Math.round(Number(patch.availableMinutes) || 120)));
      if (patch.freeBlocks !== undefined) {
        const cleanedBlocks = sanitizeFreeBlocks(patch.freeBlocks) || [];
        next.freeBlocks = cleanedBlocks;
        next.freeBlocksConfirmed = patch.freeBlocksConfirmed !== false;
        const totalMin = cleanedBlocks.reduce((s, b) => s + b.durationMinutes, 0);
        if (totalMin > 0) {
          next.availableMinutes = Math.min(720, Math.max(15, totalMin));
        }
      } else if (patch.freeBlocksConfirmed !== undefined) {
        next.freeBlocksConfirmed = Boolean(patch.freeBlocksConfirmed);
      }
      if (patch.independentAccuracy === null || patch.independentAccuracy === '') next.independentAccuracy = null;
      else if (patch.independentAccuracy !== undefined) next.independentAccuracy = Math.min(100, Math.max(0, Math.round(Number(patch.independentAccuracy))));
      if (patch.weaknessResolved !== undefined) next.weaknessResolved = Math.min(99, Math.max(0, Math.round(Number(patch.weaknessResolved) || 0)));
      if (typeof patch.weaknessNote === 'string') next.weaknessNote = patch.weaknessNote.trim().slice(0, 400);
      if (typeof patch.memoNote === 'string') next.memoNote = patch.memoNote.trim().slice(0, 800);
      next.updatedAt = new Date().toISOString();

      const upsertStmt = db.prepare(`
        INSERT INTO daily_task_plans (date, available_minutes, independent_accuracy, weakness_resolved, weakness_note, memo_note, payload_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(date) DO UPDATE SET
          available_minutes = excluded.available_minutes,
          independent_accuracy = excluded.independent_accuracy,
          weakness_resolved = excluded.weakness_resolved,
          weakness_note = excluded.weakness_note,
          memo_note = excluded.memo_note,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at
      `);
      upsertStmt.run(
        date,
        next.availableMinutes,
        next.independentAccuracy,
        next.weaknessResolved,
        next.weaknessNote,
        next.memoNote,
        JSON.stringify(next),
        next.updatedAt,
      );

      if (patch.saveAsWeekdayDefault === true && Array.isArray(next.freeBlocks)) {
        const { key: wkKey } = weekdayKeyForDate(date);
        const wkPayload = {
          availableMinutes: next.availableMinutes,
          freeBlocks: next.freeBlocks,
          updatedAt: next.updatedAt,
        };
        upsertStmt.run(wkKey, next.availableMinutes, null, 0, '', '', JSON.stringify(wkPayload), next.updatedAt);
      }

      rebuildRawStateFromSql();
      recordAudit('daily_task_plan_save', `Updated daily plan for ${date}`);
      db.exec('COMMIT');
      return { date, plan: next };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function getTimetableContextForDate(dateYmd) {
    const base = loadWorkspaceStateObject();
    const insights = getStudyInsights({ today: dateYmd });
    let focusEntries = [];
    let focusOverrides = [];
    try {
      const focusDbPath = join(dataDir, 'focus.sqlite');
      if (fs.existsSync(focusDbPath)) {
        const fdb = openFocusDb(dataDir);
        focusEntries = fdb.listTimetable();
        focusOverrides = fdb.listOverrides(dateYmd);
      }
    } catch {
      // Non-fatal if focus.sqlite is unavailable
    }
    return buildTimetableTaskContext({
      dateYmd,
      scheduleTimetable: base.timetable || null,
      focusEntries,
      focusOverrides,
      subjectInsights: insights.subjects || [],
      learningCatalog: Array.isArray(base.learningCatalog) ? base.learningCatalog : [],
    });
  }

  function createTasksFromCheckedCourses({ date, scopeBucket = 'today', items = [] } = {}) {
    const targetDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : localDateKey();
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('请至少勾选一门课程并选择要做的事情');
    }
    const ttCtx = getTimetableContextForDate(targetDate);
    const courseById = new Map(ttCtx.courses.map((c) => [c.courseId, c]));
    const dayCourseById = new Map(ttCtx.groupedDayCourses.map((c) => [c.courseId, c]));

    const ACTION_TEMPLATES = {
      homework: {
        titleSuffix: '课后作业 & 讲义订正',
        category: 'homework',
        type: 'study',
        priorityTier: 'must',
        isUrgent: true,
        durationMinutes: 35,
        tags: ['作业'],
        defaultSubtasks: ['完成当堂布置作业', '对照答案订正并标注卡壳点'],
      },
      'note-cue': {
        titleSuffix: '课堂笔记整理 & 提炼 CUE 卡片',
        category: 'note',
        type: 'course-review',
        priorityTier: 'should',
        isUrgent: false,
        durationMinutes: 25,
        tags: ['笔记', '制卡'],
        defaultSubtasks: ['梳理今日课堂核心概念/公式', '将易错定义或题型录入 CUE'],
      },
      'cue-review': {
        titleSuffix: '到期 CUE / 错题闭卷复习',
        category: 'cue-review',
        type: 'cue-review',
        priorityTier: 'should',
        isUrgent: false,
        durationMinutes: 20,
        tags: ['错题复习'],
        defaultSubtasks: ['闭卷完成到期 CUE 自测', '针对 Partial/Unclear 卡片重做一遍'],
      },
      'unit-practice': {
        titleSuffix: '章节专项独立刷题',
        category: 'independent',
        type: 'practice',
        priorityTier: 'should',
        isUrgent: false,
        durationMinutes: 40,
        tags: ['专项刷题'],
        defaultSubtasks: ['限时独立完成目标题目（不翻答案）', '核对评分标准并记录首次正确率'],
      },
      exam: {
        titleSuffix: 'Past Paper 限时模考训练',
        category: 'exam',
        type: 'exam',
        priorityTier: 'should',
        isUrgent: false,
        durationMinutes: 60,
        tags: ['模考'],
        defaultSubtasks: ['严格计时完成整套/半套试卷', '按 Mark Scheme 逐题批改归因'],
      },
      preview: {
        titleSuffix: '下节课预习 & 浏览讲义',
        category: 'preview',
        type: 'preview',
        priorityTier: 'could',
        isUrgent: false,
        durationMinutes: 15,
        tags: ['预习'],
        defaultSubtasks: [],
      },
    };

    const toCreate = [];
    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const c = courseById.get(String(rawItem.courseId || ''));
      const courseShort = c ? c.shortName : String(rawItem.courseName || rawItem.subject || '').trim();
      if (!courseShort) continue;
      const dayInfo = c ? dayCourseById.get(c.courseId) : null;
      const actions = Array.isArray(rawItem.actions) && rawItem.actions.length > 0
        ? rawItem.actions
        : [rawItem.action || 'homework'];
      const actionCounts = rawItem.actionCounts && typeof rawItem.actionCounts === 'object' ? rawItem.actionCounts : {};
      const actionDurations = rawItem.actionDurations && typeof rawItem.actionDurations === 'object' ? rawItem.actionDurations : {};
      const unitList = Array.isArray(rawItem.units) && rawItem.units.length > 0
        ? rawItem.units.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 8)
        : [typeof rawItem.unit === 'string' && rawItem.unit.trim() ? rawItem.unit.trim() : ''];
      const customNote = typeof rawItem.customTitle === 'string' && rawItem.customTitle.trim() ? rawItem.customTitle.trim() : '';
      const linkedSession = typeof rawItem.linkedSession === 'string' && rawItem.linkedSession.trim()
        ? rawItem.linkedSession.trim()
        : (dayInfo && dayInfo.slots.length > 0 ? `${dayInfo.slots[0]}${dayInfo.room ? ' · ' + dayInfo.room : ''}` : '');

      let cursorStartMin = typeof rawItem.start === 'string' && /^\d{2}:\d{2}$/.test(rawItem.start)
        ? Number(rawItem.start.slice(0, 2)) * 60 + Number(rawItem.start.slice(3, 5))
        : null;
      const takeSlot = (durMin) => {
        if (cursorStartMin === null) return { start: rawItem.start, endTime: rawItem.endTime };
        const sMin = Math.min(23 * 60 + 50, cursorStartMin);
        const eMin = Math.min(23 * 60 + 59, sMin + durMin);
        cursorStartMin = eMin;
        const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        return { start: fmt(sMin), endTime: fmt(eMin) };
      };

      for (const actKey of actions) {
        const count = Math.min(10, Math.max(1, Math.round(Number(actionCounts[actKey]) || 1)));
        const perActDur = Number(actionDurations[actKey]);

        for (const unit of unitList) {
          for (let seq = 1; seq <= count; seq += 1) {
            const seqSuffix = count > 1 ? ` #${seq}` : '';
            if (actKey === 'custom') {
              if (!customNote) continue;
              const dur = perActDur > 0 ? Math.min(360, Math.max(5, Math.round(perActDur))) : (Number(rawItem.durationMinutes) > 0 ? Number(rawItem.durationMinutes) : 30);
              const slotTimes = takeSlot(dur);
              toCreate.push({
                title: `${courseShort} · ${unit ? unit + ' · ' : ''}${customNote}${seqSuffix}`,
                date: targetDate,
                scopeBucket: ALLOWED_SCOPE_BUCKETS.has(rawItem.scopeBucket) ? rawItem.scopeBucket : scopeBucket,
                priorityTier: ALLOWED_PRIORITY_TIERS.has(rawItem.priorityTier) ? rawItem.priorityTier : 'should',
                isUrgent: rawItem.isUrgent !== undefined ? Boolean(rawItem.isUrgent) : (rawItem.priorityTier === 'must'),
                category: ALLOWED_TASK_CATEGORIES.has(rawItem.category) ? rawItem.category : 'other',
                durationMinutes: dur,
                courseId: c?.courseId,
                courseName: courseShort,
                courseColor: c?.color,
                linkedSession,
                subject: c?.cueSubject || courseShort,
                unit: unit || undefined,
                start: slotTimes.start,
                endTime: slotTimes.endTime,
                deadline: rawItem.deadline,
                recurrencePreset: rawItem.recurrencePreset,
                courseWeekdays: c?.weekdays || [],
                tags: ['课表联动'],
              });
              continue;
            }
            const tpl = ACTION_TEMPLATES[actKey] || ACTION_TEMPLATES.homework;
            const dur = perActDur > 0
              ? Math.min(360, Math.max(5, Math.round(perActDur)))
              : (Number(rawItem.durationMinutes) > 0 ? Number(rawItem.durationMinutes) : tpl.durationMinutes);
            const slotTimes = takeSlot(dur);
            const suffix = customNote ? `${tpl.titleSuffix}（${customNote}）` : tpl.titleSuffix;
            const dueHint = actKey === 'cue-review' && c && c.dueCues > 0 ? `（${c.dueCues} 张待复习）` : '';
            toCreate.push({
              title: `${courseShort} · ${unit ? unit + ' · ' : ''}${suffix}${dueHint}${seqSuffix}`,
              type: tpl.type,
              date: targetDate,
              scopeBucket: ALLOWED_SCOPE_BUCKETS.has(rawItem.scopeBucket) ? rawItem.scopeBucket : scopeBucket,
              priorityTier: ALLOWED_PRIORITY_TIERS.has(rawItem.priorityTier) ? rawItem.priorityTier : tpl.priorityTier,
              isUrgent: rawItem.isUrgent !== undefined ? Boolean(rawItem.isUrgent) : tpl.isUrgent,
              category: tpl.category,
              durationMinutes: dur,
              courseId: c?.courseId,
              courseName: courseShort,
              courseColor: c?.color,
              linkedSession,
              subject: c?.cueSubject || courseShort,
              unit: unit || undefined,
              start: slotTimes.start,
              endTime: slotTimes.endTime,
              deadline: rawItem.deadline,
              recurrencePreset: rawItem.recurrencePreset,
              courseWeekdays: c?.weekdays || [],
              tags: tpl.tags,
              subtasks: rawItem.withChecklist === false ? [] : tpl.defaultSubtasks,
            });
          }
        }
      }
    }

    if (toCreate.length === 0) {
      throw new Error('没有可生成的有效课程任务，请检查所选操作或自定义内容');
    }

    // Merge multiple auto-generated `cue-review` or `note-cue` tasks across courses into 1 unified task with per-course subtasks
    const mergedToCreate = [];
    const cueReviewBatch = [];
    const noteBatch = [];
    for (const item of toCreate) {
      if (item.category === 'cue-review' && !item.unit) {
        cueReviewBatch.push(item);
      } else if (item.category === 'note' && String(item.title || '').includes('课堂笔记整理') && !item.unit) {
        noteBatch.push(item);
      } else {
        mergedToCreate.push(item);
      }
    }

    if (cueReviewBatch.length > 1) {
      const subjects = Array.from(new Set(cueReviewBatch.map((i) => i.courseName || i.subject).filter(Boolean)));
      const totalDur = Math.min(60, cueReviewBatch.reduce((s, i) => s + (Number(i.durationMinutes) || 20), 0));
      const subtasks = cueReviewBatch.map((i) => String(i.title || '').trim()).filter(Boolean);
      mergedToCreate.push({
        ...cueReviewBatch[0],
        title: `到期 CUE / 错题闭卷复习（${subjects.join('、')}）`,
        subject: subjects.slice(0, 3).join(' / '),
        courseName: subjects.slice(0, 3).join(' / '),
        durationMinutes: totalDur,
        subtasks,
      });
    } else if (cueReviewBatch.length === 1) {
      mergedToCreate.push(cueReviewBatch[0]);
    }

    if (noteBatch.length > 1) {
      const subjects = Array.from(new Set(noteBatch.map((i) => i.courseName || i.subject).filter(Boolean)));
      const totalDur = Math.min(60, noteBatch.reduce((s, i) => s + (Number(i.durationMinutes) || 25), 0));
      const subtasks = noteBatch.map((i) => String(i.title || '').trim()).filter(Boolean);
      mergedToCreate.push({
        ...noteBatch[0],
        title: `课堂笔记整理 & 提炼 CUE 卡片（${subjects.join('、')}）`,
        subject: subjects.slice(0, 3).join(' / '),
        courseName: subjects.slice(0, 3).join(' / '),
        durationMinutes: totalDur,
        subtasks,
      });
    } else if (noteBatch.length === 1) {
      mergedToCreate.push(noteBatch[0]);
    }

    return createManualTasks(mergedToCreate);
  }

  function mergeSimilarTasks(dateYmd) {
    const targetDate = typeof dateYmd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateYmd.trim()) ? dateYmd.trim() : '';
    const allTasks = readAllSqlTasks().filter((t) =>
      t.status !== 'done' &&
      t.status !== 'cancelled' &&
      (!targetDate || t.date === targetDate || t.date < targetDate),
    );

    const groups = new Map();
    const stripMetaSuffix = (s) =>
      String(s || '')
        .replace(/[（(][^）)]*(?:张待复习|待复习|昨日|今日|\d{1,2}[/-]\d{1,2})[^）)]*[）)]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    for (const t of allTasks) {
      let groupKey = '';
      if (/到期\s*CUE|错题闭卷复习|CUE\s*复习/i.test(t.title)) {
        groupKey = 'merge::cue-review';
      } else if (/课堂笔记整理|提炼\s*CUE/i.test(t.title)) {
        groupKey = 'merge::note-cue';
      } else {
        const subj = String(t.courseName || t.subject || '').trim().toLowerCase();
        const core = stripMetaSuffix(t.title);
        if (core) groupKey = `core::${subj}::${core}`;
      }
      if (!groupKey) continue;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(t);
    }

    let mergedGroups = 0;
    let removedCount = 0;
    const nowIso = new Date().toISOString();

    // Capture pre-merge snapshot of affected tasks & subtasks so user can undo cleanly
    const affectedIds = new Set();
    for (const [key, list] of groups.entries()) {
      const isPerSubjectMerge = key === 'merge::cue-review' || key === 'merge::note-cue';
      if (list.length < 2 && !isPerSubjectMerge) continue;
      for (const item of list) affectedIds.add(item.id);
    }
    const preMergeTaskRows = [];
    const preMergeSubtaskRows = [];
    for (const tid of affectedIds) {
      const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(tid);
      if (row) {
        preMergeTaskRows.push(row);
        const subs = db.prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY seq ASC').all(tid);
        for (const s of subs) preMergeSubtaskRows.push(s);
      }
    }

    const splitMergeSubjects = (...rawVals) => {
      const out = [];
      const seen = new Set();
      for (const raw of rawVals) {
        const str = String(raw || '');
        const parenMatch = str.match(/[（(]([^）)]+)[）)]/);
        const sources = parenMatch ? [parenMatch[1], str.replace(/[（(][^）)]+[）)]/g, '')] : [str];
        for (const src of sources) {
          for (const part of src.split(/[、/,，|]+/)) {
            const clean = part
              .replace(/·.*$/, '')
              .replace(/到期\s*CUE.*$/i, '')
              .replace(/课堂笔记整理.*$/i, '')
              .replace(/提炼\s*CUE.*$/i, '')
              .replace(/错题闭卷复习.*$/i, '')
              .replace(/\d+\s*张待复习/g, '')
              .trim();
            if (!clean || clean.length > 24 || seen.has(clean.toLowerCase())) continue;
            seen.add(clean.toLowerCase());
            out.push(clean);
          }
        }
      }
      return out;
    };

    for (const [key, list] of groups.entries()) {
      const isPerSubjectMerge = key === 'merge::cue-review' || key === 'merge::note-cue';
      if (list.length < 2 && !isPerSubjectMerge) continue;
      if (list.length >= 2) mergedGroups += 1;
      // Keep the most recent / highest-priority task as primary
      const sorted = [...list].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.id || '').localeCompare(b.id || ''));
      const primary = sorted[0];
      const extras = sorted.slice(1);

      if (isPerSubjectMerge) {
        const allExistingSubs = sorted.flatMap((t) => Array.isArray(t.subtasks) ? t.subtasks : []);
        const subjects = splitMergeSubjects(
          ...sorted.flatMap((t) => [t.title, t.courseName || t.subject]),
          ...allExistingSubs.map((s) => s.title),
        );
        if (subjects.length > 0) {
          const totalDur = Math.min(60, sorted.reduce((s, t) => s + (Number(t.durationMinutes) || 20), 0));
          const suffix = key === 'merge::cue-review' ? '到期 CUE / 错题闭卷复习' : '课堂笔记整理 & 提炼 CUE 卡片';
          const newTitle = subjects.length > 1 ? `${suffix}（${subjects.join('、')}）` : `${subjects[0]} · ${suffix}`;

          db.prepare('UPDATE tasks SET title = ?, subject = ?, course_name = ?, duration_minutes = ?, priority_tier = ?, is_urgent = 0, updated_at = ? WHERE id = ?')
            .run(newTitle, subjects.join(' / '), subjects.join(' / '), totalDur, 'should', nowIso, primary.id);

          // Preserve done status & latest due-count label per individual subject
          const doneBySubj = new Map();
          const latestLabelBySubj = new Map();
          for (const s of allExistingSubs) {
            const subjs = splitMergeSubjects(s.title);
            if (subjs.length === 1) {
              if (s.done) doneBySubj.set(subjs[0].toLowerCase(), s.completedAt || nowIso);
              if (/·/.test(String(s.title || ''))) latestLabelBySubj.set(subjs[0].toLowerCase(), String(s.title).trim());
            }
          }
          db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(primary.id);
          const insertSub = db.prepare(`
            INSERT INTO task_subtasks (id, task_id, seq, title, done, duration_minutes, completed_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);
          subjects.forEach((subj, idx) => {
            const skey = subj.toLowerCase();
            const doneAt = doneBySubj.get(skey) || '';
            const label = (key === 'merge::cue-review' && latestLabelBySubj.get(skey)) || `${subj} · ${suffix}`;
            insertSub.run(
              `sub-${primary.id}-${idx}-${Date.now().toString(36)}`,
              primary.id,
              idx,
              label.slice(0, 140),
              doneAt ? 1 : 0,
              15,
              doneAt,
              nowIso,
            );
          });
        }
      }

      for (const extra of extras) {
        db.prepare('DELETE FROM tasks WHERE id = ?').run(extra.id);
        removedCount += 1;
      }
    }

    // Re-align Eisenhower priority: CUE review & note tasks without an imminent deadline belong in Q2 (Important, Not Urgent)
    db.prepare(`
      UPDATE tasks
      SET priority_tier = 'should', is_urgent = 0, updated_at = ?
      WHERE status NOT IN ('done', 'cancelled')
        AND (category IN ('cue-review', 'note') OR title LIKE '%到期 CUE%' OR title LIKE '%错题闭卷复习%')
        AND (deadline IS NULL OR deadline = '')
    `).run(nowIso);

    let mergeSnapshotId = '';
    if ((mergedGroups > 0 || removedCount > 0) && preMergeTaskRows.length > 0) {
      mergeSnapshotId = saveToTrash(
        'merge_snapshot',
        `merge-${Date.now()}`,
        `智能合并快照（${mergedGroups} 组 / -${removedCount} 条）`,
        targetDate || localDateKey(),
        { taskRows: preMergeTaskRows, subtaskRows: preMergeSubtaskRows },
      );
      rebuildRawStateFromSql();
      recordAudit('task_merge_similar', `Merged ${mergedGroups} groups (-${removedCount}), snapshot ${mergeSnapshotId}`);
    }

    return { mergedGroups, removedCount, mergeSnapshotId };
  }

  function smartParseTask(rawText, dateYmd) {
    const targetDate = typeof dateYmd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateYmd.trim()) ? dateYmd.trim() : localDateKey();
    const ttCtx = getTimetableContextForDate(targetDate);
    return parseSmartTaskInput(rawText, { baseDate: targetDate, courses: ttCtx.courses });
  }

  // Always ensure exam_tracks and trash_items tables exist even on already-migrated databases
  db.exec(`
    CREATE TABLE IF NOT EXISTS exam_tracks (
      id TEXT PRIMARY KEY,
      subject TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      exam_date TEXT NOT NULL,
      exam_time TEXT NOT NULL DEFAULT '09:00',
      location TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#f43f5e',
      target_papers INTEGER NOT NULL DEFAULT 0,
      completed_papers INTEGER NOT NULL DEFAULT 0,
      paper_unit TEXT NOT NULL DEFAULT '套',
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_exam_tracks_date ON exam_tracks(archived, exam_date ASC, exam_time ASC);

    CREATE TABLE IF NOT EXISTS trash_items (
      id TEXT PRIMARY KEY,
      item_type TEXT NOT NULL,
      original_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      meta TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trash_items_expires ON trash_items(expires_at ASC, deleted_at DESC);
  `);

  // SQLite FTS5 trigram index for millisecond Chinese + English full-text search with BM25 ranking
  let fts5Ready = false;
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS cues_fts USING fts5(
        cue_id UNINDEXED,
        subject_name,
        unit,
        prompt,
        answer,
        tokenize='trigram'
      );
      CREATE TRIGGER IF NOT EXISTS trg_cues_fts_ai AFTER INSERT ON cues BEGIN
        DELETE FROM cues_fts WHERE cue_id = new.id;
        INSERT INTO cues_fts(cue_id, subject_name, unit, prompt, answer)
        VALUES (new.id, COALESCE(new.subject_name,''), COALESCE(new.unit,''), COALESCE(new.prompt,''), COALESCE(new.answer,''));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_cues_fts_au AFTER UPDATE ON cues BEGIN
        DELETE FROM cues_fts WHERE cue_id = old.id;
        INSERT INTO cues_fts(cue_id, subject_name, unit, prompt, answer)
        VALUES (new.id, COALESCE(new.subject_name,''), COALESCE(new.unit,''), COALESCE(new.prompt,''), COALESCE(new.answer,''));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_cues_fts_ad AFTER DELETE ON cues BEGIN
        DELETE FROM cues_fts WHERE cue_id = old.id;
      END;
    `);
    const cuesCount = Number(db.prepare('SELECT COUNT(*) AS n FROM cues').get()?.n || 0);
    const ftsCount = Number(db.prepare('SELECT COUNT(*) AS n FROM cues_fts').get()?.n || 0);
    if (cuesCount > 0 && ftsCount === 0) {
      db.exec(`
        INSERT INTO cues_fts(cue_id, subject_name, unit, prompt, answer)
        SELECT id, COALESCE(subject_name,''), COALESCE(unit,''), COALESCE(prompt,''), COALESCE(answer,'') FROM cues;
      `);
    }
    fts5Ready = true;
  } catch {
    fts5Ready = false;
  }

  function searchCuesFts(rawQuery, options = {}) {
    const q = String(rawQuery || '').trim();
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 25));
    const subjectFilter = String(options.subject || '').trim().toLowerCase();
    if (!q) return { items: [], engine: fts5Ready ? 'fts5' : 'like', total: 0 };

    if (fts5Ready && q.length >= 3) {
      // Escape double quotes for FTS5 phrase matching
      const safePhrase = `"${q.replace(/"/g, '""')}"`;
      try {
        const rows = db.prepare(`
          SELECT c.id, c.subject_name, c.unit, c.prompt, c.answer, c.status, c.payload_json, bm25(cues_fts) AS rank
          FROM cues_fts
          JOIN cues c ON c.id = cues_fts.cue_id
          WHERE cues_fts MATCH ?
          ORDER BY rank ASC
          LIMIT ?
        `).all(safePhrase, limit * 2);
        const items = [];
        for (const row of rows) {
          if (subjectFilter && String(row.subject_name || '').trim().toLowerCase() !== subjectFilter) continue;
          let parsed = null;
          try { parsed = JSON.parse(row.payload_json || '{}'); } catch {}
          items.push({
            ...(parsed || {}),
            id: String(row.id),
            subjectName: String(row.subject_name || ''),
            unit: String(row.unit || ''),
            prompt: String(row.prompt || ''),
            answer: String(row.answer || ''),
            status: String(row.status || 'active'),
            bm25: Number(row.rank || 0),
          });
          if (items.length >= limit) break;
        }
        return { items, engine: 'fts5-trigram', total: items.length };
      } catch {
        // Fall through to LIKE fallback on malformed FTS syntax
      }
    }

    const like = `%${q}%`;
    const rows = db.prepare(`
      SELECT id, subject_name, unit, prompt, answer, status, payload_json
      FROM cues
      WHERE prompt LIKE ? OR answer LIKE ? OR unit LIKE ? OR subject_name LIKE ?
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(like, like, like, like, limit * 2);
    const items = [];
    for (const row of rows) {
      if (subjectFilter && String(row.subject_name || '').trim().toLowerCase() !== subjectFilter) continue;
      let parsed = null;
      try { parsed = JSON.parse(row.payload_json || '{}'); } catch {}
      items.push({
        ...(parsed || {}),
        id: String(row.id),
        subjectName: String(row.subject_name || ''),
        unit: String(row.unit || ''),
        prompt: String(row.prompt || ''),
        answer: String(row.answer || ''),
        status: String(row.status || 'active'),
      });
      if (items.length >= limit) break;
    }
    return { items, engine: 'like-fallback', total: items.length };
  }

  function getIncrementalChanges(sinceIso = '') {
    const cursor = new Date().toISOString();
    const since = typeof sinceIso === 'string' && sinceIso.trim() ? sinceIso.trim() : '';
    const cueRows = since
      ? db.prepare('SELECT id, payload_json, updated_at FROM cues WHERE updated_at > ? ORDER BY updated_at ASC LIMIT 500').all(since)
      : db.prepare('SELECT id, payload_json, updated_at FROM cues ORDER BY updated_at ASC LIMIT 500').all();
    const taskRows = since
      ? db.prepare('SELECT id, payload_json, updated_at FROM tasks WHERE updated_at > ? ORDER BY updated_at ASC LIMIT 500').all(since)
      : db.prepare('SELECT id, payload_json, updated_at FROM tasks ORDER BY updated_at ASC LIMIT 500').all();
    const tombRows = since
      ? db.prepare("SELECT id, item_type, original_id, deleted_at FROM trash_items WHERE item_type != 'merge_snapshot' AND deleted_at > ? ORDER BY deleted_at ASC LIMIT 200").all(since)
      : db.prepare("SELECT id, item_type, original_id, deleted_at FROM trash_items WHERE item_type != 'merge_snapshot' ORDER BY deleted_at ASC LIMIT 200").all();

    return {
      cursor,
      since,
      cues: cueRows.map((r) => {
        try { return JSON.parse(r.payload_json); } catch { return { id: r.id, updatedAt: r.updated_at }; }
      }),
      tasks: taskRows.map((r) => {
        try { return JSON.parse(r.payload_json); } catch { return { id: r.id, updatedAt: r.updated_at }; }
      }),
      tombstones: tombRows.map((r) => ({
        trashId: String(r.id),
        itemType: String(r.item_type),
        originalId: String(r.original_id),
        deletedAt: String(r.deleted_at),
      })),
    };
  }

  const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

  function purgeExpiredTrash() {
    const nowIso = new Date().toISOString();
    const res = db.prepare('DELETE FROM trash_items WHERE expires_at <= ?').run(nowIso);
    return Number(res.changes || 0);
  }

  function saveToTrash(itemType, originalId, title, meta, payload) {
    const now = Date.now();
    const id = `trash-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const deletedAt = new Date(now).toISOString();
    const expiresAt = new Date(now + TRASH_RETENTION_MS).toISOString();
    db.prepare(`
      INSERT INTO trash_items (id, item_type, original_id, title, meta, payload_json, deleted_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, String(itemType), String(originalId || ''), String(title || '').slice(0, 180), String(meta || '').slice(0, 180), JSON.stringify(payload || {}), deletedAt, expiresAt);
    return id;
  }

  function restoreTaskRowRaw(row) {
    if (!row || !row.id) return;
    db.prepare(`
      INSERT OR REPLACE INTO tasks (
        id, title, date, scope_bucket, priority_tier, is_urgent, category, status,
        pinned, sort_order, duration_minutes, actual_minutes, pomodoro_count,
        start_time, end_time, deadline, course_id, course_name, course_color,
        linked_session, subject, unit, tags_json, recurrence_rule, recurrence_label,
        note, postpone_count, parent_task_id, payload_json, completed_at, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?
      )
    `).run(
      row.id, row.title || '', row.date || localDateKey(), row.scope_bucket || 'today',
      row.priority_tier || 'should', Number(row.is_urgent) || 0, row.category || 'homework', row.status || 'todo',
      Number(row.pinned) || 0, Number(row.sort_order) || 0, Number(row.duration_minutes) || 25,
      Number(row.actual_minutes) || 0, Number(row.pomodoro_count) || 0,
      row.start_time || '', row.end_time || '', row.deadline || '',
      row.course_id || '', row.course_name || '', row.course_color || '',
      row.linked_session || '', row.subject || '', row.unit || '',
      row.tags_json || '[]', row.recurrence_rule || '', row.recurrence_label || '',
      row.note || '', Number(row.postpone_count) || 0, row.parent_task_id || '',
      row.payload_json || '{}', row.completed_at || '', row.created_at || new Date().toISOString(),
      new Date().toISOString(),
    );
  }

  function restoreSubtaskRowRaw(s) {
    if (!s || !s.id || !s.task_id) return;
    db.prepare(`
      INSERT OR REPLACE INTO task_subtasks (
        id, task_id, seq, title, done, duration_minutes, completed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      s.id, s.task_id, Number(s.seq) || 0, s.title || '',
      Number(s.done) || 0, Number(s.duration_minutes) || 0,
      s.completed_at || '', s.created_at || new Date().toISOString(),
    );
  }

  function listTrash(options = {}) {
    purgeExpiredTrash();
    const includeSnapshots = Boolean(options && options.includeSnapshots);
    const rows = includeSnapshots
      ? db.prepare('SELECT id, item_type, original_id, title, meta, deleted_at, expires_at FROM trash_items ORDER BY deleted_at DESC LIMIT 80').all()
      : db.prepare("SELECT id, item_type, original_id, title, meta, deleted_at, expires_at FROM trash_items WHERE item_type != 'merge_snapshot' ORDER BY deleted_at DESC LIMIT 80").all();
    return rows.map((r) => ({
      id: String(r.id),
      itemType: String(r.item_type),
      originalId: String(r.original_id || ''),
      title: String(r.title || ''),
      meta: String(r.meta || ''),
      deletedAt: String(r.deleted_at || ''),
      expiresAt: String(r.expires_at || ''),
    }));
  }

  function restoreTrashItem(trashId) {
    const id = typeof trashId === 'string' ? trashId.trim() : '';
    if (!id) throw new Error('缺少回收站项目 ID');
    const row = db.prepare('SELECT * FROM trash_items WHERE id = ?').get(id);
    if (!row) throw new Error('回收站项目不存在或已过期');
    let payload = {};
    try {
      payload = JSON.parse(row.payload_json || '{}');
    } catch {
      payload = {};
    }
    db.exec('BEGIN');
    try {
      let restoredCount = 0;
      if (row.item_type === 'task' && payload.taskRow) {
        restoreTaskRowRaw(payload.taskRow);
        db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(payload.taskRow.id);
        for (const sub of Array.isArray(payload.subtaskRows) ? payload.subtaskRows : []) {
          restoreSubtaskRowRaw(sub);
        }
        restoredCount = 1;
      } else if (row.item_type === 'merge_snapshot' && Array.isArray(payload.taskRows)) {
        for (const tRow of payload.taskRows) {
          restoreTaskRowRaw(tRow);
          db.prepare('DELETE FROM task_subtasks WHERE task_id = ?').run(tRow.id);
          restoredCount += 1;
        }
        for (const sub of Array.isArray(payload.subtaskRows) ? payload.subtaskRows : []) {
          restoreSubtaskRowRaw(sub);
        }
      } else if (row.item_type === 'cue' && payload.cueObj) {
        const c = payload.cueObj;
        const nowIso = new Date().toISOString();
        upsertCueStmt.run(c.id, c.subjectName || '', c.unit || '', c.prompt || '', c.answer || '', c.status || 'active', JSON.stringify(c), nowIso);
        refreshSubjectCounts(nowIso);
        restoredCount = 1;
      } else {
        throw new Error(`不支持恢复的类型 (${row.item_type})`);
      }
      db.prepare('DELETE FROM trash_items WHERE id = ?').run(id);
      rebuildRawStateFromSql();
      recordAudit('trash_restore', `Restored ${row.item_type} (${id}, count=${restoredCount})`);
      db.exec('COMMIT');
      return { restored: true, id, itemType: row.item_type, restoredCount };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function emptyTrash() {
    const res = db.prepare("DELETE FROM trash_items WHERE item_type != 'merge_snapshot'").run();
    recordAudit('trash_empty', `Emptied ${res.changes || 0} trash items`);
    return { removed: Number(res.changes || 0) };
  }

  function buildCueNgrams(text) {
    const normalized = String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    const compact = normalized.replace(/\s+/g, '');
    const grams = new Set();
    if (compact.length < 2) {
      if (compact) grams.add(compact);
      return grams;
    }
    for (let i = 0; i < compact.length - 1; i += 1) {
      grams.add(compact.slice(i, i + 2));
    }
    for (const word of normalized.split(/\s+/)) {
      if (word.length >= 3) grams.add(`w:${word}`);
    }
    return grams;
  }

  function findSimilarCues(prompt, subjectName = '', excludeId = '', threshold = 0.48, limit = 3) {
    const queryGrams = buildCueNgrams(prompt);
    if (queryGrams.size < 3) return [];
    const subjLower = String(subjectName || '').trim().toLowerCase();
    const rows = db.prepare("SELECT id, subject_name, unit, prompt FROM cues WHERE status != 'archived' LIMIT 1500").all();
    const matches = [];
    for (const row of rows) {
      if (excludeId && row.id === excludeId) continue;
      if (subjLower && row.subject_name && String(row.subject_name).trim().toLowerCase() !== subjLower) continue;
      const candGrams = buildCueNgrams(row.prompt);
      if (candGrams.size < 3) continue;
      let intersection = 0;
      for (const g of queryGrams) {
        if (candGrams.has(g)) intersection += 1;
      }
      const union = queryGrams.size + candGrams.size - intersection;
      const jaccard = union > 0 ? intersection / union : 0;
      if (jaccard >= threshold) {
        matches.push({
          id: String(row.id),
          subjectName: String(row.subject_name || ''),
          unit: String(row.unit || ''),
          prompt: String(row.prompt || '').slice(0, 120),
          similarity: Math.round(jaccard * 100),
        });
      }
    }
    return matches.sort((a, b) => b.similarity - a.similarity).slice(0, Math.max(1, Number(limit) || 3));
  }

  function mapExamTrackRow(row) {
    if (!row) return null;
    const targetPapers = Math.max(0, Number(row.target_papers) || 0);
    const completedPapers = Math.max(0, Number(row.completed_papers) || 0);
    return {
      id: String(row.id),
      subject: String(row.subject || ''),
      title: String(row.title || ''),
      examDate: String(row.exam_date || ''),
      examTime: String(row.exam_time || '09:00'),
      location: String(row.location || ''),
      notes: String(row.notes || ''),
      color: String(row.color || '#f43f5e'),
      targetPapers,
      completedPapers,
      remainingPapers: Math.max(0, targetPapers - completedPapers),
      paperUnit: String(row.paper_unit || '套'),
      archived: Boolean(row.archived),
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
    };
  }

  function listExamTracks(options = {}) {
    const includeArchived = Boolean(options.includeArchived);
    const rows = includeArchived
      ? db.prepare('SELECT * FROM exam_tracks ORDER BY archived ASC, exam_date ASC, exam_time ASC, created_at ASC').all()
      : db.prepare('SELECT * FROM exam_tracks WHERE archived = 0 ORDER BY exam_date ASC, exam_time ASC, created_at ASC').all();
    return rows.map(mapExamTrackRow);
  }

  function upsertExamTrack(input = {}) {
    if (!input || typeof input !== 'object') throw new Error('无效的考试追踪数据');
    const title = String(input.title || '').trim().slice(0, 120);
    const subject = String(input.subject || '').trim().slice(0, 80);
    const examDate = String(input.examDate || '').trim();
    if (!title) throw new Error('请填写考试名称');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) throw new Error('考试日期格式需为 YYYY-MM-DD');
    const rawTime = String(input.examTime || '09:00').trim();
    const examTime = /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : '09:00';
    const location = String(input.location || '').trim().slice(0, 120);
    const notes = String(input.notes || '').trim().slice(0, 500);
    const color = /^#[0-9a-fA-F]{6}$/.test(String(input.color || '')) ? String(input.color) : '#f43f5e';
    const targetPapers = Math.max(0, Math.min(999, Math.round(Number(input.targetPapers) || 0)));
    const completedPapers = Math.max(0, Math.min(999, Math.round(Number(input.completedPapers) || 0)));
    const paperUnit = String(input.paperUnit || '套').trim().slice(0, 12) || '套';
    const archived = input.archived ? 1 : 0;
    const nowIso = new Date().toISOString();
    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 80)
      : `exam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    const existing = db.prepare('SELECT id, created_at FROM exam_tracks WHERE id = ?').get(id);
    if (existing) {
      db.prepare(`
        UPDATE exam_tracks
        SET subject = ?, title = ?, exam_date = ?, exam_time = ?, location = ?, notes = ?,
            color = ?, target_papers = ?, completed_papers = ?, paper_unit = ?, archived = ?, updated_at = ?
        WHERE id = ?
      `).run(subject, title, examDate, examTime, location, notes, color, targetPapers, completedPapers, paperUnit, archived, nowIso, id);
    } else {
      db.prepare(`
        INSERT INTO exam_tracks (
          id, subject, title, exam_date, exam_time, location, notes,
          color, target_papers, completed_papers, paper_unit, archived, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, subject, title, examDate, examTime, location, notes, color, targetPapers, completedPapers, paperUnit, archived, nowIso, nowIso);
    }
    return mapExamTrackRow(db.prepare('SELECT * FROM exam_tracks WHERE id = ?').get(id));
  }

  function bumpExamTrackPapers(id, delta = 1) {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new Error('缺少考试 ID');
    const row = db.prepare('SELECT * FROM exam_tracks WHERE id = ?').get(cleanId);
    if (!row) throw new Error('找不到对应的考试追踪记录');
    const step = Math.round(Number(delta) || 0);
    const nextCompleted = Math.max(0, Math.min(999, (Number(row.completed_papers) || 0) + step));
    const nowIso = new Date().toISOString();
    db.prepare('UPDATE exam_tracks SET completed_papers = ?, updated_at = ? WHERE id = ?').run(nextCompleted, nowIso, cleanId);
    return mapExamTrackRow(db.prepare('SELECT * FROM exam_tracks WHERE id = ?').get(cleanId));
  }

  function deleteExamTrack(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new Error('缺少考试 ID');
    const info = db.prepare('DELETE FROM exam_tracks WHERE id = ?').run(cleanId);
    return { deleted: info.changes > 0, id: cleanId };
  }

  function getTaskReminderState(options = {}) {
    const date = typeof options.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.date.trim())
      ? options.date.trim()
      : localDateKey();
    const rows = db.prepare(`
      SELECT * FROM tasks WHERE ${reminderTaskFilter}
      ORDER BY pinned DESC, sort_order ASC, created_at ASC, id ASC
    `).all(date, date);
    const subtasks = readAllSubtasksByTask(date);
    const tasks = rows.map(row => mapSqlTaskRow(row, subtasks.get(row.id)));
    return {
      date,
      todayTasks: tasks.filter(task => task.date === date),
      backlogTasks: tasks.filter(task => task.date < date)
        .sort((a, b) => (b.postponeCount - a.postponeCount) || a.date.localeCompare(b.date)),
      examTracks: listExamTracks({ includeArchived: false }),
    };
  }

  function getTaskPlannerState(options = {}) {
    const today = typeof options.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.date.trim()) ? options.date.trim() : localDateKey();
    const horizonEnd = addCalendarDaysYmd(today, 7);
    const allTasks = readAllSqlTasks();

    const planRow = db.prepare('SELECT payload_json FROM daily_task_plans WHERE date = ?').get(today);
    let savedPlan = {};
    if (planRow && planRow.payload_json) {
      try {
        savedPlan = JSON.parse(planRow.payload_json);
      } catch {}
    }
    const timetableContext = getTimetableContextForDate(today);
    const { key: wkKey } = weekdayKeyForDate(today);
    const wkRow = db.prepare('SELECT payload_json FROM daily_task_plans WHERE date = ?').get(wkKey);
    let wkDefault = null;
    if (wkRow && wkRow.payload_json) {
      try {
        wkDefault = JSON.parse(wkRow.payload_json);
      } catch {}
    }

    // Build default evening/self-study blocks when neither today nor weekday default exists yet
    const buildPresetFreeBlocks = () => {
      const blocks = [];
      for (const s of timetableContext.daySessions) {
        if (s.isSelfStudy) {
          blocks.push({
            id: `preset-self-${s.startTime.replace(':', '')}`,
            start: s.startTime,
            end: s.endTime,
            durationMinutes: s.durationMinutes,
            label: s.shortName || '晚自习',
          });
        }
      }
      blocks.push(
        { id: 'preset-eve-2100', start: '21:00', end: '21:45', durationMinutes: 45, label: '晚自习二' },
        { id: 'preset-eve-2200', start: '22:00', end: '23:00', durationMinutes: 60, label: '晚自习三' },
      );
      blocks.sort((a, b) => a.start.localeCompare(b.start));
      return blocks;
    };

    let resolvedFreeBlocks = [];
    let freeBlocksSource = 'preset';
    let freeBlocksConfirmed = false;
    if (Array.isArray(savedPlan.freeBlocks)) {
      resolvedFreeBlocks = savedPlan.freeBlocks;
      freeBlocksSource = 'today';
      freeBlocksConfirmed = Boolean(savedPlan.freeBlocksConfirmed);
    } else if (wkDefault && Array.isArray(wkDefault.freeBlocks) && wkDefault.freeBlocks.length > 0) {
      resolvedFreeBlocks = wkDefault.freeBlocks;
      freeBlocksSource = 'weekday-default';
      freeBlocksConfirmed = false;
    } else {
      resolvedFreeBlocks = buildPresetFreeBlocks();
      freeBlocksSource = 'preset';
      freeBlocksConfirmed = false;
    }

    const freeBlocksTotal = resolvedFreeBlocks.reduce((s, b) => s + (Number(b.durationMinutes) || 0), 0);
    const effectiveAvailable = savedPlan.availableMinutes !== undefined
      ? Number(savedPlan.availableMinutes)
      : (freeBlocksTotal > 0 ? freeBlocksTotal : 120);

    const dayPlan = {
      availableMinutes: effectiveAvailable,
      independentAccuracy: null,
      weaknessResolved: 0,
      weaknessNote: '',
      memoNote: '',
      ...savedPlan,
      freeBlocks: resolvedFreeBlocks,
      freeBlocksSource,
      freeBlocksConfirmed,
      hasWeekdayDefault: Boolean(wkDefault && Array.isArray(wkDefault.freeBlocks) && wkDefault.freeBlocks.length > 0),
    };

    // Merge user's freeBlocks into timetableContext.studySlots so Course Builder & Schedule use them directly
    if (resolvedFreeBlocks.length > 0) {
      const userSlots = resolvedFreeBlocks.map((b) => ({
        id: `free-${b.id}`,
        kind: 'self-study',
        label: `${b.label}（${b.start}–${b.end} · ${b.durationMinutes}m）`,
        startTime: b.start,
        endTime: b.end,
        durationMinutes: b.durationMinutes,
      }));
      const seenKey = new Set(userSlots.map((u) => `${u.startTime}-${u.endTime}`));
      const extraSlots = timetableContext.studySlots.filter((s) => !seenKey.has(`${s.startTime}-${s.endTime}`));
      timetableContext.studySlots = [...userSlots, ...extraSlots].sort((a, b) => a.startTime.localeCompare(b.startTime));
    }

    const todayTasks = allTasks.filter((t) => t.scopeBucket === 'today' && t.date === today);
    const weeklyPool = allTasks.filter((t) => t.scopeBucket === 'weekly' && t.status !== 'cancelled');
    const inboxTasks = allTasks.filter((t) => t.scopeBucket === 'inbox' && t.status !== 'cancelled');
    const upcoming7DaysTasks = allTasks
      .filter((t) => t.scopeBucket === 'today' && t.date > today && t.date <= horizonEnd && t.status !== 'cancelled')
      .sort((a, b) => a.date.localeCompare(b.date) || (a.start || '99:99').localeCompare(b.start || '99:99'));
    const backlogTasks = allTasks
      .filter((t) => t.scopeBucket === 'today' && t.date < today && (t.status === 'todo' || t.status === 'in_progress'))
      .sort((a, b) => (b.postponeCount - a.postponeCount) || a.date.localeCompare(b.date));
    const completedTasks = allTasks
      .filter((t) => t.status === 'done')
      .sort((a, b) => String(b.completedAt || b.updatedAt).localeCompare(String(a.completedAt || a.updatedAt)))
      .slice(0, 60);
    const allActiveTasks = allTasks.filter((t) => t.status !== 'cancelled');

    const activeToday = todayTasks.filter((t) => t.status !== 'cancelled');
    const plannedMinutes = activeToday.reduce((sum, t) => sum + t.durationMinutes, 0);
    const completedMinutes = activeToday.filter((t) => t.status === 'done').reduce((sum, t) => sum + t.durationMinutes, 0);
    const focusedMinutesToday = activeToday.reduce((sum, t) => sum + (t.actualMinutes || 0), 0);
    const pomodorosToday = activeToday.reduce((sum, t) => sum + (t.pomodoroCount || 0), 0);
    const mustTasks = activeToday.filter((t) => t.priorityTier === 'must');
    const mustDone = mustTasks.filter((t) => t.status === 'done').length;
    const mustMinutes = mustTasks.reduce((sum, t) => sum + t.durationMinutes, 0);
    const shouldMinutes = activeToday.filter((t) => t.priorityTier === 'should').reduce((sum, t) => sum + t.durationMinutes, 0);
    const couldMinutes = activeToday.filter((t) => t.priorityTier === 'could').reduce((sum, t) => sum + t.durationMinutes, 0);
    const avail = Math.max(15, Number(dayPlan.availableMinutes) || 120);
    const recommendedMin = Math.round(avail * 0.7);
    const recommendedMax = Math.round(avail * 0.8);
    const utilizationPct = Math.round((plannedMinutes / avail) * 100);
    const loadStatus = plannedMinutes > recommendedMax ? 'overload' : plannedMinutes >= recommendedMin ? 'optimal' : 'light';

    const categoryMinutes = { homework: 0, independent: 0, 'cue-review': 0, exam: 0, note: 0, preview: 0, other: 0 };
    for (const t of activeToday) {
      categoryMinutes[t.category] = (categoryMinutes[t.category] || 0) + t.durationMinutes;
    }

    const tagCounts = new Map();
    const courseCounts = new Map();
    for (const t of allActiveTasks) {
      if (t.status === 'done') continue;
      for (const tag of Array.isArray(t.tags) ? t.tags : []) {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
      const cKey = t.courseId || t.subject || '';
      if (cKey) {
        const cur = courseCounts.get(cKey) || { key: cKey, label: t.courseName || t.subject, color: t.courseColor || '#3b82f6', count: 0 };
        cur.count += 1;
        courseCounts.set(cKey, cur);
      }
    }

    const recent7Days = [];
    for (let offset = -6; offset <= 0; offset += 1) {
      const ymd = addCalendarDaysYmd(today, offset);
      const dayItems = allTasks.filter((t) => t.scopeBucket === 'today' && t.date === ymd && t.status !== 'cancelled');
      const dayMust = dayItems.filter((t) => t.priorityTier === 'must');
      const dayMustDone = dayMust.filter((t) => t.status === 'done').length;
      const dayTotalMin = dayItems.reduce((s, t) => s + t.durationMinutes, 0);
      const dayDoneMin = dayItems.filter((t) => t.status === 'done').reduce((s, t) => s + t.durationMinutes, 0);
      const dayFocusMin = dayItems.reduce((s, t) => s + (t.actualMinutes || 0), 0);
      recent7Days.push({
        date: ymd,
        totalCount: dayItems.length,
        doneCount: dayItems.filter((t) => t.status === 'done').length,
        mustTotal: dayMust.length,
        mustDone: dayMustDone,
        mustRate: dayMust.length > 0 ? Math.round((dayMustDone / dayMust.length) * 100) : null,
        plannedMinutes: dayTotalMin,
        completedMinutes: dayDoneMin,
        focusedMinutes: dayFocusMin,
      });
    }

    // Compute historical actual duration estimates & today's completion log for accurate future planning
    const completedWithActual = allTasks.filter((t) => t.status === 'done' && Number(t.actualMinutes) > 0);
    const bucketAgg = new Map();
    let totalPlannedCompleted = 0;
    let totalActualCompleted = 0;
    for (const t of completedWithActual) {
      const actual = Number(t.actualMinutes) || 0;
      const planned = Math.max(5, Number(t.durationMinutes) || 25);
      totalPlannedCompleted += planned;
      totalActualCompleted += actual;
      const keys = [
        t.courseId ? `course:${t.courseId}:${t.category}` : null,
        t.subject ? `subject:${String(t.subject).toLowerCase()}:${t.category}` : null,
        `cat:${t.category}`,
      ].filter(Boolean);
      for (const k of keys) {
        const entry = bucketAgg.get(k) || {
          key: k,
          courseId: t.courseId || '',
          subject: t.courseName || t.subject || '',
          category: t.category,
          samples: 0,
          sumActual: 0,
          sumPlanned: 0,
        };
        entry.samples += 1;
        entry.sumActual += actual;
        entry.sumPlanned += planned;
        bucketAgg.set(k, entry);
      }
    }
    const durationEstimates = {};
    const durationSummaryRows = [];
    for (const entry of bucketAgg.values()) {
      const avgActual = Math.round(entry.sumActual / entry.samples);
      const avgPlanned = Math.round(entry.sumPlanned / entry.samples);
      const biasPct = avgPlanned > 0 ? Math.round(((avgActual - avgPlanned) / avgPlanned) * 100) : 0;
      const stat = {
        avgActualMinutes: avgActual,
        avgPlannedMinutes: avgPlanned,
        biasPct,
        samples: entry.samples,
        courseId: entry.courseId,
        subject: entry.subject,
        category: entry.category,
      };
      durationEstimates[entry.key] = stat;
      if (entry.key.startsWith('course:') || (entry.key.startsWith('cat:') && entry.samples >= 1)) {
        durationSummaryRows.push(stat);
      }
    }
    durationSummaryRows.sort((a, b) => b.samples - a.samples);

    const todayCompletedLog = allTasks
      .filter((t) => t.status === 'done' && (t.date === today || String(t.completedAt || '').startsWith(today)))
      .sort((a, b) => String(b.completedAt || b.updatedAt).localeCompare(String(a.completedAt || a.updatedAt)))
      .map((t) => ({
        id: t.id,
        title: t.title,
        courseName: t.courseName || t.subject || '',
        courseColor: t.courseColor || '',
        category: t.category,
        plannedMinutes: t.durationMinutes,
        actualMinutes: Number(t.actualMinutes) || 0,
        efficiencyRating: t.efficiencyRating || '',
        completionNote: t.completionNote || '',
        completedAt: t.completedAt || t.updatedAt || '',
      }));
    const todayActualTotalMinutes = todayCompletedLog.reduce((s, r) => s + (r.actualMinutes > 0 ? r.actualMinutes : r.plannedMinutes), 0);

    return {
      date: today,
      plan: dayPlan,
      durationStats: {
        estimates: durationEstimates,
        summaryRows: durationSummaryRows.slice(0, 12),
        totalSamples: completedWithActual.length,
        avgAccuracyRatio: totalPlannedCompleted > 0 ? Number((totalActualCompleted / totalPlannedCompleted).toFixed(2)) : null,
        todayCompletedLog,
        todayActualTotalMinutes,
      },
      budget: {
        availableMinutes: avail,
        recommendedMin,
        recommendedMax,
        plannedMinutes,
        completedMinutes,
        focusedMinutesToday,
        pomodorosToday,
        bufferMinutes: Math.max(0, avail - plannedMinutes),
        utilizationPct,
        loadStatus,
        mustMinutes,
        shouldMinutes,
        couldMinutes,
        categoryMinutes,
      },
      metrics: {
        mustTotal: mustTasks.length,
        mustDone,
        mustCompletionRate: mustTasks.length > 0 ? Math.round((mustDone / mustTasks.length) * 100) : null,
        independentAccuracy: dayPlan.independentAccuracy,
        weaknessResolved: dayPlan.weaknessResolved,
      },
      todayTasks,
      weeklyPool,
      inboxTasks,
      upcoming7DaysTasks,
      backlogTasks,
      completedTasks,
      allActiveTasks,
      tagSummary: [...tagCounts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count),
      courseSummary: [...courseCounts.values()].sort((a, b) => b.count - a.count),
      timetableContext,
      recent7Days,
    };
  }

  function listManualTasks(options = {}) {
    let tasks = readAllSqlTasks();
    const date = typeof options.date === 'string' ? options.date.trim() : '';
    if (date) tasks = tasks.filter((t) => t && t.date === date);
    if (options.scopeBucket) tasks = tasks.filter((t) => t.scopeBucket === options.scopeBucket);
    if (options.status) tasks = tasks.filter((t) => t.status === options.status);
    if (options.courseId) tasks = tasks.filter((t) => t.courseId === options.courseId);
    if (options.subject) {
      const sLow = String(options.subject).toLowerCase();
      tasks = tasks.filter((t) => String(t.subject || '').toLowerCase().includes(sLow) || String(t.courseName || '').toLowerCase().includes(sLow));
    }
    if (options.tag) tasks = tasks.filter((t) => Array.isArray(t.tags) && t.tags.includes(options.tag));
    if (options.query) {
      const qLow = String(options.query).trim().toLowerCase();
      if (qLow) {
        tasks = tasks.filter(
          (t) =>
            t.title.toLowerCase().includes(qLow) ||
            String(t.note || '').toLowerCase().includes(qLow) ||
            String(t.subject || '').toLowerCase().includes(qLow) ||
            String(t.courseName || '').toLowerCase().includes(qLow),
        );
      }
    }
    const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 300);
    return { tasks: tasks.slice(0, limit), total: tasks.length };
  }

  function getStats() {
    const state = getStateStmt.get();
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM cues').get();
    const reviewRow = db.prepare('SELECT COUNT(*) AS cnt FROM cue_reviews').get();
    const subjects = db
      .prepare('SELECT name, cue_count FROM subjects ORDER BY cue_count DESC, name ASC')
      .all()
      .map((r) => ({ subject: r.name, count: Number(r.cue_count) }));
    const integrityRow = db.prepare('PRAGMA integrity_check').get();
    const integrityOk = Boolean(integrityRow && integrityRow.integrity_check === 'ok');
    const mig = getMigrationStmt.get();
    const recentAudits = db
      .prepare('SELECT event_type, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 10')
      .all()
      .map((r) => ({ eventType: r.event_type, detail: r.detail, createdAt: r.created_at }));

    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      integrityOk,
      primarySource: mig && mig.mode ? mig.mode : 'browser',
      migrationVerified: Boolean(mig && mig.last_verified_hash),
      totalCues: Number(totalRow ? totalRow.cnt : 0),
      totalReviews: Number(reviewRow ? reviewRow.cnt : 0),
      subjects,
      backupCount: listSyncBackups().length,
      lastSyncedAt: state ? state.updated_at : null,
      recentAudits,
    };
  }

  // Canonical progress snapshot. Count cards, not rating events; repeat reviews never
  // inflate today's completion or overwrite the first independent grade distribution.
  function getCueProgress(options = {}) {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(options.today || '') ? options.today : localDateKey();
    const week = Array.from({ length: 7 }, (_, i) => addCalendarDaysYmd(today, i - 6));
    const daily = new Map(week.map(date => [date, new Set()]));
    const blank = () => ({ total: 0, due: 0, overdue: 0, deferred: 0, snoozed: 0, suspended: 0, unreviewed: 0, reviewedToday: 0, firstGrades: { A: 0, B: 0, C: 0, D: 0, unknown: 0 } });
    const overall = blank();
    const subjects = new Map(), cards = new Map(), seenToday = new Set();
    for (const row of db.prepare('SELECT id, subject_name, payload_json FROM cues').all()) {
      let cue;
      try { cue = JSON.parse(row.payload_json); } catch { continue; }
      if (!cue || typeof cue !== 'object') continue;
      const subject = String(row.subject_name || '').trim() || '未分类';
      if (!subjects.has(subject)) subjects.set(subject, { subject, ...blank() });
      const bucket = subjects.get(subject);
      cards.set(row.id, bucket);
      for (const summary of [overall, bucket]) {
        summary.total++;
        if (cue.reviewSuspended) { summary.suspended++; continue; }
        if (!cue.lastReviewedAt) summary.unreviewed++;
        if (cue.reviewSkippedOn === today) summary.deferred++;
        else if (cue.snoozeUntil > today) summary.snoozed++;
        else if (isCueDueOnDate(cue, today)) {
          summary.due++;
          if (cue.nextReviewDate && cue.nextReviewDate < today) summary.overdue++;
        }
      }
    }
    // Canonical rows normally use ISO timestamps; julianday also handles explicit offsets.
    const start = new Date(week[0] + 'T00:00:00').toISOString();
    const end = new Date(addCalendarDaysYmd(today, 1) + 'T00:00:00').toISOString();
    const rows = db.prepare(`SELECT cue_id, reviewed_at, payload_json FROM cue_reviews
      WHERE practice_only = 0 AND julianday(reviewed_at) >= julianday(?) AND julianday(reviewed_at) < julianday(?)
      ORDER BY julianday(reviewed_at), id`).all(start, end);
    let repeatReviewsToday = 0;
    for (const row of rows) {
      const bucket = cards.get(row.cue_id);
      if (!bucket) continue;
      let review;
      try { review = JSON.parse(row.payload_json); } catch { continue; }
      if (review?.practiceOnly) continue;
      const date = localDateKey(row.reviewed_at);
      daily.get(date)?.add(row.cue_id);
      if (date !== today) continue;
      if (seenToday.has(row.cue_id)) { repeatReviewsToday++; continue; }
      seenToday.add(row.cue_id);
      const label = ({ 4: 'A', 3: 'B', 2: 'C', 1: 'D' })[review.fsrsGrade] || 'unknown';
      for (const summary of [overall, bucket]) {
        summary.reviewedToday++;
        summary.firstGrades[label]++;
      }
    }
    return {
      date: today, ...overall, repeatReviewsToday,
      subjects: [...subjects.values()].sort((a,b) => b.due - a.due || a.subject.localeCompare(b.subject)),
      history: week.map(date => ({ date, reviewed: daily.get(date).size })),
    };
  }

  function getCueLearningAnalytics(options = {}) {
    const { buildCueLearningAnalytics } = require('./cue-learning-analytics.cjs');
    const today = /^\d{4}-\d{2}-\d{2}$/.test(options.today || '') ? options.today : localDateKey();
    const parse = rows => rows.flatMap(row=>{try {return [JSON.parse(row.payload_json)];}catch{return [];}});
    const cues = parse(db.prepare('SELECT payload_json FROM cues').all());
    const reviews = db.prepare('SELECT r.payload_json, r.practice_only FROM cue_reviews r JOIN cues c ON c.id = r.cue_id').all().flatMap(row=>{try {const review=JSON.parse(row.payload_json);return [{...review,practiceOnly:Boolean(row.practice_only)||review.practiceOnly}];}catch{return [];}});
    return buildCueLearningAnalytics({cues,reviews,exams:listExamTracks(),today,isDue:isCueDueOnDate,localDateKey,addDays:addCalendarDaysYmd,options});
  }

  function getStudyInsights(options = {}) {
    const todayYmd = typeof options.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.today)
      ? options.today
      : localDateKey();
    const rows = db.prepare('SELECT id, subject_name, unit, prompt, answer, status, payload_json, updated_at FROM cues').all();
    const subjectMap = new Map();
    const weakCandidates = [];
    let totalDue = 0;
    let totalWeak = 0;

    for (const r of rows) {
      const subject = String(r.subject_name || '').trim() || '未分类';
      const unit = String(r.unit || '').trim() || '综合单元';
      let payload = null;
      try {
        payload = JSON.parse(r.payload_json);
      } catch {}
      const status = String(payload?.status || r.status || 'active');
      const nextReviewDate = String(payload?.nextReviewDate || '');
      const isDue = isCueDueOnDate(payload || { updatedAt: r.updated_at }, todayYmd);
      const isWeak = status === 'unclear' || status === 'partial';
      const isStable = status === 'stable';

      if (isDue) totalDue += 1;
      if (isWeak) totalWeak += 1;

      if (!subjectMap.has(subject)) {
        subjectMap.set(subject, {
          subject,
          total: 0,
          due: 0,
          weak: 0,
          stable: 0,
          units: new Map(),
        });
      }
      const bucket = subjectMap.get(subject);
      bucket.total += 1;
      if (isDue) bucket.due += 1;
      if (isWeak) {
        bucket.weak += 1;
        bucket.units.set(unit, (bucket.units.get(unit) || 0) + (status === 'unclear' ? 2 : 1));
      }
      if (isStable) bucket.stable += 1;

      const urgency = (status === 'unclear' ? 10 : status === 'partial' ? 6 : 0) + (isDue ? 3 : 0);
      if (urgency > 0) {
        weakCandidates.push({
          id: r.id,
          subject,
          unit,
          prompt: String(r.prompt || '').slice(0, 180),
          answer: String(r.answer || '').slice(0, 320),
          status,
          nextReviewDate,
          urgency,
        });
      }
    }

    const subjects = [...subjectMap.values()]
      .map((s) => ({
        subject: s.subject,
        total: s.total,
        due: s.due,
        weak: s.weak,
        stable: s.stable,
        masteryRate: s.total > 0 ? Math.round((s.stable / s.total) * 100) : 0,
        topWeakUnits: [...s.units.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([unitName]) => unitName),
      }))
      .sort((a, b) => b.weak - a.weak || b.due - a.due || b.total - a.total);

    const topWeakCues = weakCandidates
      .sort((a, b) => b.urgency - a.urgency || a.nextReviewDate.localeCompare(b.nextReviewDate))
      .slice(0, 6);

    return {
      totalCues: rows.length,
      totalDue,
      totalWeak,
      subjects,
      topWeakCues,
      focusTarget: subjects[0] || null,
    };
  }

  function close() {
    db.close();
    dbCache.delete(dataDir);
  }

  const api = {
    validateWorkspacePayload,
    syncFromWorkspaceJson,
    migrateFromBrowserJson,
    setPrimarySource,
    getMigrationStatus,
    createCue,
    getCue,
    updateCue,
    recordCueReview,
    correctLatestCueReview,
    listCueReviews,
    hasCueReview,
    listSyncBackups,
    exportWorkspaceJson,
    exportWorkspaceSnapshot,
    queryCues,
    createManualTasks,
    updateManualTask,
    manageTaskSubtask,
    logTaskFocus,
    reorderManualTasks,
    createTasksFromCheckedCourses,
    mergeSimilarTasks,
    smartParseTask,
    getTimetableContextForDate,
    splitManualTask,
    deleteManualTask,
    saveDailyTaskPlan,
    getTaskPlannerState,
    getTaskReminderState,
    listManualTasks,
    getManualTask: getSingleSqlTask,
    listExamTracks,
    upsertExamTrack,
    bumpExamTrackPapers,
    deleteExamTrack,
    getStats,
    getStudyInsights,
    getCueProgress,
    getCueLearningAnalytics,
    listTrash,
    restoreTrashItem,
    emptyTrash,
    findSimilarCues,
    searchCuesFts,
    getIncrementalChanges,
    recordAudit,
    close,
  };
  dbCache.set(dataDir, api);
  return api;
}

module.exports = { CURRENT_SCHEMA_VERSION, openLearningDb, isCueDueOnDate, localDateKey };
