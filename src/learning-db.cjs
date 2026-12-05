'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const CURRENT_SCHEMA_VERSION = 2;
const MAX_RAW_BYTES = 16 * 1024 * 1024;
const MAX_SYNC_BACKUPS = 5;
const dbCache = new Map();

function openLearningDb(dataDir) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  if (dbCache.has(dataDir)) return dbCache.get(dataDir);
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = join(dataDir, 'learning.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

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
  const insertCueStmt = db.prepare(`
    INSERT INTO cues (id, subject_name, unit, prompt, answer, status, payload_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSubjectStmt = db.prepare(`
    INSERT INTO subjects (name, cue_count, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET cue_count = excluded.cue_count, updated_at = excluded.updated_at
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
    return parsed;
  }

  function syncFromWorkspaceJson(rawJson, options = {}) {
    const parsed = validateWorkspacePayload(rawJson);
    const existingRow = db.prepare('SELECT COUNT(*) AS cnt FROM cues').get();
    const existingCount = Number(existingRow ? existingRow.cnt : 0);
    if (existingCount > 0 && parsed.cues.length === 0 && !options.allowEmpty) {
      throw new Error(`拒绝用空列表覆盖已有 ${existingCount} 条 SQL CUE 索引；如需清空请显式确认`);
    }

    const cues = parsed.cues;
    const hash = createHash('sha256').update(rawJson).digest('hex');
    const now = new Date().toISOString();
    const subjectCounts = new Map();
    const prevState = getStateStmt.get();

    db.exec('BEGIN');
    try {
      if (prevState && prevState.source_hash !== hash) {
        insertBackupStmt.run(prevState.source_hash, existingCount, prevState.raw_json, now);
        db.exec(`
          DELETE FROM learning_sync_backups
          WHERE id NOT IN (SELECT id FROM learning_sync_backups ORDER BY id DESC LIMIT ${MAX_SYNC_BACKUPS});
        `);
      }

      db.exec('DELETE FROM cues; DELETE FROM subjects;');
      for (let i = 0; i < cues.length; i += 1) {
        const cue = cues[i];
        const id = cue.id.trim();
        const subjectName = typeof cue.subjectName === 'string' ? cue.subjectName.trim() : '';
        const unit = typeof cue.unit === 'string' ? cue.unit.trim() : String(cue.unit || '');
        const prompt = typeof cue.prompt === 'string' ? cue.prompt : '';
        const answer = typeof cue.answer === 'string' ? cue.answer : (typeof cue.response === 'string' ? cue.response : '');
        const status = typeof cue.status === 'string' && cue.status.trim() ? cue.status.trim() : 'active';
        const updatedAt = typeof cue.updatedAt === 'string' && cue.updatedAt ? cue.updatedAt : now;
        insertCueStmt.run(id, subjectName, unit, prompt, answer, status, JSON.stringify(cue), updatedAt);
        const bucket = subjectName || '未分类';
        subjectCounts.set(bucket, (subjectCounts.get(bucket) || 0) + 1);
      }

      const verifiedCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM cues').get().cnt);
      if (verifiedCount !== cues.length) {
        throw new Error(`同步后数量校验失败：预期 ${cues.length} 条，实际 ${verifiedCount} 条`);
      }

      for (const [name, count] of subjectCounts.entries()) {
        insertSubjectStmt.run(name, count, now);
      }
      upsertStateStmt.run(Number(parsed.schemaVersion || 1), hash, rawJson, now);
      recordAudit('sql_sync', `Synced ${cues.length} cues across ${subjectCounts.size} subjects`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    return {
      cueCount: cues.length,
      subjectCount: subjectCounts.size,
      sourceHash: hash,
      updatedAt: now,
    };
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

  function queryCues(options = {}) {
    const subject = typeof options.subject === 'string' ? options.subject.trim() : '';
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    const status = typeof options.status === 'string' ? options.status.trim() : '';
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
    const totalRow = db.prepare(`SELECT COUNT(*) AS cnt FROM cues ${whereSql}`).get(...params);
    const rows = db
      .prepare(
        `SELECT id, subject_name, unit, prompt, answer, status, updated_at
         FROM cues ${whereSql}
         ORDER BY updated_at DESC, id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);

    return {
      total: Number(totalRow ? totalRow.cnt : 0),
      limit,
      offset,
      items: rows.map((row) => ({
        id: row.id,
        subjectName: row.subject_name || '未分类',
        unit: row.unit,
        prompt: row.prompt,
        answer: row.answer,
        status: row.status,
        updatedAt: row.updated_at,
      })),
    };
  }

  function getStats() {
    const state = getStateStmt.get();
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM cues').get();
    const subjects = db
      .prepare('SELECT name, cue_count FROM subjects ORDER BY cue_count DESC, name ASC')
      .all()
      .map((r) => ({ subject: r.name, count: Number(r.cue_count) }));
    const integrityRow = db.prepare('PRAGMA integrity_check').get();
    const integrityOk = Boolean(integrityRow && integrityRow.integrity_check === 'ok');
    const recentAudits = db
      .prepare('SELECT event_type, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 10')
      .all()
      .map((r) => ({ eventType: r.event_type, detail: r.detail, createdAt: r.created_at }));

    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      integrityOk,
      totalCues: Number(totalRow ? totalRow.cnt : 0),
      subjects,
      backupCount: listSyncBackups().length,
      lastSyncedAt: state ? state.updated_at : null,
      recentAudits,
    };
  }

  function close() {
    db.close();
    dbCache.delete(dataDir);
  }

  const api = {
    validateWorkspacePayload,
    syncFromWorkspaceJson,
    listSyncBackups,
    exportWorkspaceJson,
    queryCues,
    getStats,
    recordAudit,
    close,
  };
  dbCache.set(dataDir, api);
  return api;
}

module.exports = { CURRENT_SCHEMA_VERSION, openLearningDb };
