'use strict';
const { DatabaseSync } = require('node:sqlite');
const { createHash, randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');
const MAX_SIZE = 512 * 1024 * 1024;
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\x00-\x1f]/.test(id);
function openWorkspace(dir) {
  if (!dir) throw new Error('Desktop data directory is missing');
  ensurePrivateDirSync(dir);
  const dbPath = join(dir, 'learning-workspace.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec('PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, sha256 TEXT NOT NULL, cue_count INTEGER NOT NULL, raw TEXT NOT NULL); CREATE INDEX IF NOT EXISTS snapshots_sha256 ON snapshots(sha256); CREATE TABLE IF NOT EXISTS snapshot_cues (snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE, cue_id TEXT NOT NULL, subject TEXT NOT NULL, unit TEXT NOT NULL, prompt TEXT NOT NULL, PRIMARY KEY(snapshot_id, cue_id)); CREATE INDEX IF NOT EXISTS snapshot_cues_subject ON snapshot_cues(snapshot_id, subject, unit);');
  function save(raw) {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_SIZE) throw new Error('学习数据无效或超过 512 MB');
    let state; try { state = JSON.parse(raw); } catch { throw new Error('学习数据格式无效'); }
    if (!state || state.schemaVersion !== 1 || (state.cues !== undefined && !Array.isArray(state.cues))) throw new Error('学习数据结构无效，原数据已保留');
    const cues = state.cues ?? [];
    if (cues.length > 50000) throw new Error('CUE 数量超过快照上限');
    const ids = new Set();
    for (const cue of cues) {
      if (!cue || !validId(cue.id) || ids.has(cue.id) || typeof cue.prompt !== 'string' || cue.prompt.length > 100000 || (cue.subjectName !== undefined && typeof cue.subjectName !== 'string') || (cue.unit !== undefined && typeof cue.unit !== 'string')) throw new Error('CUE 数据不完整或标识重复，未创建快照');
      ids.add(cue.id);
    }
    const sha = createHash('sha256').update(raw).digest('hex');
    const last = db.prepare('SELECT id, created_at, cue_count FROM snapshots WHERE sha256 = ? ORDER BY rowid DESC LIMIT 1').get(sha);
    if (last) return { id: last.id, createdAt: last.created_at, cueCount: last.cue_count, existing: true };
    const id = randomUUID(), createdAt = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO snapshots VALUES (?, ?, ?, ?, ?)').run(id, createdAt, sha, cues.length, raw);
      const insert = db.prepare('INSERT INTO snapshot_cues VALUES (?, ?, ?, ?, ?)');
      for (const cue of cues) insert.run(id, cue.id, cue.subjectName ?? '', cue.unit ?? '', cue.prompt);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { id, createdAt, cueCount: cues.length, existing: false };
  }
  function list() { return db.prepare('SELECT id, created_at AS createdAt, cue_count AS cueCount FROM snapshots ORDER BY rowid DESC LIMIT 50').all(); }
  function read(id) {
    if (!validId(id)) throw new Error('快照标识无效');
    const row = db.prepare('SELECT raw, sha256 FROM snapshots WHERE id = ?').get(id);
    if (!row || createHash('sha256').update(row.raw).digest('hex') !== row.sha256) throw new Error('快照不存在或校验失败');
    return row.raw;
  }
  function subjects(id) {
    if (!validId(id)) throw new Error('快照标识无效');
    return db.prepare('SELECT subject, COUNT(*) AS count FROM snapshot_cues WHERE snapshot_id = ? GROUP BY subject ORDER BY subject').all(id);
  }
  return { save, list, read, subjects, close: () => db.close() };
}
module.exports = { openWorkspace };
