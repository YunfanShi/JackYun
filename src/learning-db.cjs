'use strict';

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const CURRENT_SCHEMA_VERSION = 3;
const MAX_RAW_BYTES = 16 * 1024 * 1024;
const MAX_SYNC_BACKUPS = 5;
const ALLOWED_STATUSES = new Set(['stable', 'partial', 'unclear', 'active', 'review']);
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
    const cueIdSet = new Set();

    db.exec('BEGIN');
    try {
      if (prevState && prevState.source_hash !== hash) {
        insertBackupStmt.run(prevState.source_hash, existingCount, prevState.raw_json, now);
        db.exec(`
          DELETE FROM learning_sync_backups
          WHERE id NOT IN (SELECT id FROM learning_sync_backups ORDER BY id DESC LIMIT ${MAX_SYNC_BACKUPS});
        `);
      }

      db.exec('DELETE FROM cues; DELETE FROM cue_reviews; DELETE FROM subjects;');
      for (let i = 0; i < cues.length; i += 1) {
        const cue = cues[i];
        const id = cue.id.trim();
        cueIdSet.add(id);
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
      upsertStateStmt.run(Number(parsed.schemaVersion || 1), hash, rawJson, now);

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
        upsertMigrationStmt.run(mode, now, hash, JSON.stringify(verification), now);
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
        sourceHash: hash,
        updatedAt: now,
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

  function createCue(input) {
    if (!input || typeof input !== 'object') throw new Error('CUE 对象无效');
    const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : `cue-${Date.now()}`;
    const prompt = typeof input.prompt === 'string' && input.prompt.trim() ? input.prompt.trim() : '';
    if (!prompt) throw new Error('CUE 题干（prompt）不能为空');
    const existing = db.prepare('SELECT id FROM cues WHERE id = ?').get(id);
    if (existing) throw new Error(`CUE ID (${id}) 已存在`);
    const now = new Date().toISOString();
    const subjectName = typeof input.subjectName === 'string' ? input.subjectName.trim() : '';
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
    return cueObj;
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
      ...(typeof patch.answer === 'string' ? { answer: patch.answer } : {}),
      ...(typeof patch.status === 'string' && ALLOWED_STATUSES.has(patch.status) ? { status: patch.status } : {}),
      ...(Array.isArray(patch.markingPoints) ? { markingPoints: patch.markingPoints } : {}),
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

  function recordCueReview(reviewInput) {
    if (!reviewInput || typeof reviewInput !== 'object') throw new Error('复习记录无效');
    const cueId = typeof reviewInput.cueId === 'string' ? reviewInput.cueId.trim() : '';
    if (!cueId) throw new Error('复习记录缺少 cueId');
    const status = typeof reviewInput.status === 'string' ? reviewInput.status.trim() : '';
    if (!['stable', 'partial', 'unclear'].includes(status)) {
      throw new Error('复习评级必须是 stable、partial 或 unclear');
    }
    const row = db.prepare('SELECT payload_json FROM cues WHERE id = ?').get(cueId);
    if (!row) throw new Error(`未找到对应的 CUE (${cueId})`);
    const cue = JSON.parse(row.payload_json);
    const now = typeof reviewInput.reviewedAt === 'string' && reviewInput.reviewedAt ? reviewInput.reviewedAt : new Date().toISOString();
    const intervalDays =
      Number.isFinite(Number(reviewInput.intervalDays))
        ? Math.max(1, Math.round(Number(reviewInput.intervalDays)))
        : status === 'stable'
          ? Math.max(3, (Number(cue.intervalDays) || 1) * 2)
          : status === 'partial'
            ? 3
            : 1;
    const nextDate = new Date(Date.parse(now) + intervalDays * 86_400_000).toISOString().slice(0, 10);
    const reviewId = typeof reviewInput.id === 'string' && reviewInput.id.trim() ? reviewInput.id.trim() : `${cueId}:${now}`;
    const reviewObj = {
      id: reviewId,
      cueId,
      subjectId: cue.subjectId || '',
      subjectName: cue.subjectName || '',
      ...(typeof reviewInput.taskKey === 'string' && reviewInput.taskKey ? { taskKey: reviewInput.taskKey } : {}),
      status,
      ...(typeof reviewInput.note === 'string' && reviewInput.note.trim() ? { note: reviewInput.note.trim().slice(0, 1000) } : {}),
      reviewedAt: now,
      nextReviewDate: typeof reviewInput.nextReviewDate === 'string' && reviewInput.nextReviewDate ? reviewInput.nextReviewDate : nextDate,
      intervalDays,
      easeFactor: Number.isFinite(Number(reviewInput.easeFactor)) ? Number(reviewInput.easeFactor) : (Number(cue.easeFactor) || 2.5),
    };
    const updatedCue = {
      ...cue,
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
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { review: reviewObj, cue: updatedCue };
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
    updateCue,
    recordCueReview,
    listCueReviews,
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
