'use strict';

const fs = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensurePrivateDirSync, hardenSqlite } = require('./safe-fs.cjs');

const dbCache = new Map();

const SUBJECT_COLORS = {
  早读: '#f59e0b',
  化学: '#06b6d4',
  语文: '#ef4444',
  数学: '#3b82f6',
  生物: '#10b981',
  CS: '#8b5cf6',
  IELTS: '#ec4899',
  物理: '#6366f1',
  英语: '#14b8a6',
  自习: '#64748b',
  晚自习: '#475569',
  研究方法: '#a855f7',
  政治: '#f97316',
  体育: '#22c55e',
  班会: '#eab308',
  美术: '#f43f5e',
  历史: '#d97706',
};

// Pre-built real weekly schedule template (Mon-Fri + Sun, 07:30-22:45)
const DEFAULT_TIMETABLE_PRESET = [
  // Monday (1)
  { dayOfWeek: 1, startTime: '07:30', endTime: '08:00', subject: '早读', category: 'reading', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '08:10', endTime: '08:50', subject: '化学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '09:00', endTime: '09:40', subject: '语文', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '10:05', endTime: '10:45', subject: '数学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '10:55', endTime: '11:35', subject: '生物', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '11:45', endTime: '12:25', subject: 'CS', category: 'class', focusPolicy: 'exempt' },
  { dayOfWeek: 1, startTime: '13:30', endTime: '14:10', subject: 'IELTS', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '14:20', endTime: '15:00', subject: '物理', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '15:10', endTime: '15:50', subject: '英语', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '16:10', endTime: '16:50', subject: '自习', category: 'self_study', focusPolicy: 'auto' },
  { dayOfWeek: 1, startTime: '18:30', endTime: '22:45', subject: '晚自习', category: 'self_study', focusPolicy: 'auto' },
  // Tuesday (2)
  { dayOfWeek: 2, startTime: '07:30', endTime: '08:00', subject: '早读', category: 'reading', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '08:10', endTime: '08:50', subject: '数学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '09:00', endTime: '09:40', subject: '物理', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '10:05', endTime: '10:45', subject: 'IELTS', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '10:55', endTime: '11:35', subject: '研究方法', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '11:45', endTime: '12:25', subject: '政治', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '13:30', endTime: '14:10', subject: 'CS', category: 'class', focusPolicy: 'exempt' },
  { dayOfWeek: 2, startTime: '14:20', endTime: '15:00', subject: '化学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 2, startTime: '15:10', endTime: '15:50', subject: '体育', category: 'activity', focusPolicy: 'exempt' },
  { dayOfWeek: 2, startTime: '16:10', endTime: '16:50', subject: '班会', category: 'activity', focusPolicy: 'exempt' },
  { dayOfWeek: 2, startTime: '18:30', endTime: '22:45', subject: '晚自习', category: 'self_study', focusPolicy: 'auto' },
  // Wednesday (3)
  { dayOfWeek: 3, startTime: '07:30', endTime: '08:00', subject: '早读', category: 'reading', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '08:10', endTime: '08:50', subject: '物理', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '09:00', endTime: '09:40', subject: '数学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '10:05', endTime: '10:45', subject: '英语', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '10:55', endTime: '11:35', subject: '化学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '11:45', endTime: '12:25', subject: '历史', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '13:30', endTime: '14:10', subject: 'IELTS', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 3, startTime: '14:20', endTime: '15:00', subject: 'CS', category: 'class', focusPolicy: 'exempt' },
  { dayOfWeek: 3, startTime: '15:10', endTime: '15:50', subject: '美术', category: 'activity', focusPolicy: 'exempt' },
  { dayOfWeek: 3, startTime: '16:10', endTime: '16:50', subject: '自习', category: 'self_study', focusPolicy: 'exempt', notes: '周三自由自习例外' },
  { dayOfWeek: 3, startTime: '18:30', endTime: '22:45', subject: '晚自习', category: 'self_study', focusPolicy: 'auto' },
  // Thursday (4)
  { dayOfWeek: 4, startTime: '07:30', endTime: '08:00', subject: '早读', category: 'reading', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '08:10', endTime: '08:50', subject: '语文', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '09:00', endTime: '09:40', subject: 'IELTS', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '10:05', endTime: '10:45', subject: '数学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '10:55', endTime: '11:35', subject: '物理', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '11:45', endTime: '12:25', subject: 'CS', category: 'class', focusPolicy: 'exempt' },
  { dayOfWeek: 4, startTime: '13:30', endTime: '14:10', subject: '化学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '14:20', endTime: '15:00', subject: '生物', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '15:10', endTime: '15:50', subject: '体育', category: 'activity', focusPolicy: 'exempt' },
  { dayOfWeek: 4, startTime: '16:10', endTime: '16:50', subject: '自习', category: 'self_study', focusPolicy: 'auto' },
  { dayOfWeek: 4, startTime: '18:30', endTime: '22:45', subject: '晚自习', category: 'self_study', focusPolicy: 'auto' },
  // Friday (5)
  { dayOfWeek: 5, startTime: '07:30', endTime: '08:00', subject: '早读', category: 'reading', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '08:10', endTime: '08:50', subject: '数学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '09:00', endTime: '09:40', subject: '物理', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '10:05', endTime: '10:45', subject: 'IELTS', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '10:55', endTime: '11:35', subject: '英语', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '11:45', endTime: '12:25', subject: 'CS', category: 'class', focusPolicy: 'exempt' },
  { dayOfWeek: 5, startTime: '13:30', endTime: '14:10', subject: '化学', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '14:20', endTime: '15:00', subject: '研究方法', category: 'class', focusPolicy: 'auto' },
  { dayOfWeek: 5, startTime: '15:10', endTime: '15:50', subject: '自习', category: 'self_study', focusPolicy: 'auto' },
  // Sunday (0)
  { dayOfWeek: 0, startTime: '18:30', endTime: '22:45', subject: '晚自习', category: 'self_study', focusPolicy: 'auto' },
];

const DEFAULT_FOCUS_RULES = [
  // App block rules
  { id: 'app-steam', ruleType: 'app_block', pattern: 'Steam', matchMode: 'contains', action: 'hide', label: 'Steam 游戏平台', category: 'games', enabled: 1 },
  { id: 'app-epic', ruleType: 'app_block', pattern: 'Epic Games', matchMode: 'contains', action: 'hide', label: 'Epic Games Launcher', category: 'games', enabled: 1 },
  { id: 'app-wuthering', ruleType: 'app_block', pattern: '鸣潮', matchMode: 'contains', action: 'hide', label: '鸣潮 Wuthering Waves', category: 'games', enabled: 1 },
  { id: 'app-mumu', ruleType: 'app_block', pattern: 'MuMu', matchMode: 'contains', action: 'hide', label: 'MuMuPlayer 模拟器', category: 'games', enabled: 1 },
  { id: 'app-bilibili', ruleType: 'app_block', pattern: '哔哩哔哩', matchMode: 'contains', action: 'hide', label: '哔哩哔哩客户端', category: 'video', enabled: 1 },
  { id: 'app-discord', ruleType: 'app_block', pattern: 'Discord', matchMode: 'contains', action: 'hide', label: 'Discord', category: 'social', enabled: 1 },
  { id: 'app-wechat', ruleType: 'app_block', pattern: 'WeChat', matchMode: 'contains', action: 'hide', label: '微信（可选）', category: 'social', enabled: 0 },
  // URL block rules
  { id: 'url-bilibili', ruleType: 'url_block', pattern: 'bilibili.com', matchMode: 'domain', action: 'redirect', label: 'Bilibili 网页版', category: 'video', enabled: 1 },
  { id: 'url-yt-shorts', ruleType: 'url_block', pattern: 'youtube.com/shorts', matchMode: 'contains', action: 'redirect', label: 'YouTube Shorts 短视频', category: 'video', enabled: 1 },
  { id: 'url-douyin', ruleType: 'url_block', pattern: 'douyin.com', matchMode: 'domain', action: 'redirect', label: '抖音网页版', category: 'video', enabled: 1 },
  { id: 'url-twitter', ruleType: 'url_block', pattern: 'x.com', matchMode: 'domain', action: 'redirect', label: 'X / Twitter', category: 'social', enabled: 1 },
  { id: 'url-twitter-old', ruleType: 'url_block', pattern: 'twitter.com', matchMode: 'domain', action: 'redirect', label: 'Twitter', category: 'social', enabled: 1 },
  { id: 'url-weibo', ruleType: 'url_block', pattern: 'weibo.com', matchMode: 'domain', action: 'redirect', label: '微博', category: 'social', enabled: 1 },
  { id: 'url-discord-web', ruleType: 'url_block', pattern: 'discord.com', matchMode: 'domain', action: 'redirect', label: 'Discord 网页版', category: 'social', enabled: 1 },
  { id: 'url-twitch', ruleType: 'url_block', pattern: 'twitch.tv', matchMode: 'domain', action: 'redirect', label: 'Twitch 直播', category: 'games', enabled: 1 },
  { id: 'url-reddit', ruleType: 'url_block', pattern: 'reddit.com', matchMode: 'domain', action: 'redirect', label: 'Reddit', category: 'social', enabled: 1 },
  // Study URL whitelist rules (take priority over url_block)
  { id: 'allow-bestexam', ruleType: 'url_allow', pattern: 'bestexamhelp.com', matchMode: 'domain', action: 'allow', label: 'A-Level Past Papers', category: 'study', enabled: 1 },
  { id: 'allow-pmt', ruleType: 'url_allow', pattern: 'physicsandmathstutor.com', matchMode: 'domain', action: 'allow', label: 'Physics & Maths Tutor', category: 'study', enabled: 1 },
  { id: 'allow-savemyexams', ruleType: 'url_allow', pattern: 'savemyexams.com', matchMode: 'domain', action: 'allow', label: 'Save My Exams', category: 'study', enabled: 1 },
  { id: 'allow-desmos', ruleType: 'url_allow', pattern: 'desmos.com', matchMode: 'domain', action: 'allow', label: 'Desmos 数学绘图', category: 'study', enabled: 1 },
  { id: 'allow-scholar', ruleType: 'url_allow', pattern: 'scholar.google.com', matchMode: 'domain', action: 'allow', label: 'Google Scholar (EPQ)', category: 'study', enabled: 1 },
  { id: 'allow-koolearn', ruleType: 'url_allow', pattern: 'koolearn.com', matchMode: 'domain', action: 'allow', label: '新东方在线 / IELTS', category: 'study', enabled: 1 },
  { id: 'allow-github', ruleType: 'url_allow', pattern: 'github.com', matchMode: 'domain', action: 'allow', label: 'GitHub', category: 'study', enabled: 1 },
  { id: 'allow-localhost', ruleType: 'url_allow', pattern: '127.0.0.1', matchMode: 'contains', action: 'allow', label: 'JackYun 本地服务', category: 'study', enabled: 1 },
];

function isValidTime(t) {
  return typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function subjectColor(subject) {
  return SUBJECT_COLORS[subject] || '#3b82f6';
}

function openFocusDb(dataDir) {
  if (!dataDir) throw new Error('桌面数据目录未初始化');
  if (dbCache.has(dataDir)) return dbCache.get(dataDir);
  ensurePrivateDirSync(dataDir);
  const dbPath = join(dataDir, 'focus.sqlite');
  const db = new DatabaseSync(dbPath);
  hardenSqlite(db, dbPath);
  db.exec(`

    CREATE TABLE IF NOT EXISTS timetable_entries (
      id TEXT PRIMARY KEY,
      day_of_week INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      subject TEXT NOT NULL,
      room TEXT NOT NULL DEFAULT '',
      teacher TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#3b82f6',
      category TEXT NOT NULL DEFAULT 'class',
      focus_policy TEXT NOT NULL DEFAULT 'auto',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tt_day_time ON timetable_entries(day_of_week, start_time);

    CREATE TABLE IF NOT EXISTS focus_rules (
      id TEXT PRIMARY KEY,
      rule_type TEXT NOT NULL,
      pattern TEXT NOT NULL,
      match_mode TEXT NOT NULL DEFAULT 'contains',
      action TEXT NOT NULL DEFAULT 'redirect',
      label TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'entertainment',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS focus_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      setup_completed INTEGER NOT NULL DEFAULT 0,
      auto_schedule_enabled INTEGER NOT NULL DEFAULT 0,
      auto_keep_awake INTEGER NOT NULL DEFAULT 0,
      strict_mode INTEGER NOT NULL DEFAULT 0,
      poll_interval_ms INTEGER NOT NULL DEFAULT 2500,
      show_floating_island_on_focus INTEGER NOT NULL DEFAULT 1,
      popup_guard_on_block INTEGER NOT NULL DEFAULT 1,
      app_block_action TEXT NOT NULL DEFAULT 'hide',
      url_block_action TEXT NOT NULL DEFAULT 'redirect',
      exempt_subjects_json TEXT NOT NULL DEFAULT '["CS","体育","美术","班会"]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS focus_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      target TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      action_taken TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_focus_logs_created ON focus_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS timetable_overrides (
      date_ymd TEXT NOT NULL,
      entry_id TEXT NOT NULL,
      override_subject TEXT NOT NULL DEFAULT '',
      override_room TEXT NOT NULL DEFAULT '',
      override_teacher TEXT NOT NULL DEFAULT '',
      override_focus_policy TEXT NOT NULL DEFAULT '',
      change_kind TEXT NOT NULL DEFAULT '',
      change_label TEXT NOT NULL DEFAULT '',
      change_summary TEXT NOT NULL DEFAULT '',
      original_subject TEXT NOT NULL DEFAULT '',
      original_teacher TEXT NOT NULL DEFAULT '',
      original_room TEXT NOT NULL DEFAULT '',
      canceled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (date_ymd, entry_id)
    );
  `);

  const overrideExtraCols = [
    "override_teacher TEXT NOT NULL DEFAULT ''",
    "change_kind TEXT NOT NULL DEFAULT ''",
    "change_label TEXT NOT NULL DEFAULT ''",
    "change_summary TEXT NOT NULL DEFAULT ''",
    "original_subject TEXT NOT NULL DEFAULT ''",
    "original_teacher TEXT NOT NULL DEFAULT ''",
    "original_room TEXT NOT NULL DEFAULT ''",
  ];
  for (const colDef of overrideExtraCols) {
    try {
      db.exec(`ALTER TABLE timetable_overrides ADD COLUMN ${colDef}`);
    } catch {
      // Column already exists
    }
  }

  const nowIso = new Date().toISOString();

  // Ensure settings row exists
  const hasSettings = db.prepare('SELECT id FROM focus_settings WHERE id = 1').get();
  if (!hasSettings) {
    db.prepare(`
      INSERT INTO focus_settings (id, setup_completed, auto_schedule_enabled, auto_keep_awake, strict_mode, poll_interval_ms, show_floating_island_on_focus, popup_guard_on_block, app_block_action, url_block_action, exempt_subjects_json, updated_at)
      VALUES (1, 0, 0, 0, 0, 2500, 1, 1, 'hide', 'redirect', '["CS","体育","美术","班会"]', ?)
    `).run(nowIso);
  }

  // One-time migration: turn off the legacy auto_keep_awake default (users can still re-enable manually)
  const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0);
  if (userVersion < 2) {
    db.prepare('UPDATE focus_settings SET auto_keep_awake = 0 WHERE id = 1').run();
    db.exec('PRAGMA user_version = 2');
  }

  // Seed default rules if empty
  const ruleCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM focus_rules').get().cnt);
  if (ruleCount === 0) {
    const insertRule = db.prepare(`
      INSERT INTO focus_rules (id, rule_type, pattern, match_mode, action, label, category, enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN');
    try {
      for (const r of DEFAULT_FOCUS_RULES) {
        insertRule.run(r.id, r.ruleType, r.pattern, r.matchMode, r.action, r.label, r.category, r.enabled, nowIso);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  // Do NOT auto-refill timetable when empty; let the user explicitly import a preset or their own schedule
  // so intentionally cleared timetables stay empty across restarts.

  function mapEntry(row) {
    return {
      id: row.id,
      dayOfWeek: Number(row.day_of_week),
      startTime: row.start_time,
      endTime: row.end_time,
      subject: row.subject,
      room: row.room,
      teacher: row.teacher,
      color: row.color,
      category: row.category,
      focusPolicy: row.focus_policy,
      notes: row.notes,
      updatedAt: row.updated_at,
    };
  }

  function mapRule(row) {
    return {
      id: row.id,
      ruleType: row.rule_type,
      pattern: row.pattern,
      matchMode: row.match_mode,
      action: row.action,
      label: row.label,
      category: row.category,
      enabled: Boolean(row.enabled),
      createdAt: row.created_at,
    };
  }

  function seedPresetTimetable() {
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO timetable_entries (id, day_of_week, start_time, end_time, subject, room, teacher, color, category, focus_policy, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM timetable_entries');
      DEFAULT_TIMETABLE_PRESET.forEach((item, idx) => {
        const id = `tt-${item.dayOfWeek}-${item.startTime.replace(':', '')}-${idx}`;
        stmt.run(
          id,
          item.dayOfWeek,
          item.startTime,
          item.endTime,
          item.subject,
          item.room || '',
          item.teacher || '',
          item.color || subjectColor(item.subject),
          item.category || 'class',
          item.focusPolicy || 'auto',
          item.notes || '',
          now,
        );
      });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return listTimetable();
  }

  function listTimetable(dayOfWeek) {
    const rows =
      dayOfWeek !== undefined && dayOfWeek !== null && Number.isInteger(Number(dayOfWeek))
        ? db.prepare('SELECT * FROM timetable_entries WHERE day_of_week = ? ORDER BY start_time ASC').all(Number(dayOfWeek))
        : db.prepare('SELECT * FROM timetable_entries ORDER BY day_of_week ASC, start_time ASC').all();
    return rows.map(mapEntry);
  }

  function upsertTimetableEntry(input) {
    const dayOfWeek = Number(input.dayOfWeek);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
      throw new Error('星期几必须是 0（周日）到 6（周六）');
    }
    const startTime = String(input.startTime || '').trim();
    const endTime = String(input.endTime || '').trim();
    if (!isValidTime(startTime) || !isValidTime(endTime) || toMinutes(endTime) <= toMinutes(startTime)) {
      throw new Error('课程起止时间格式无效（需为 HH:MM 且结束时间晚于开始时间）');
    }
    const subject = String(input.subject || '').trim().slice(0, 48);
    if (!subject) throw new Error('课程名称不能为空');
    const id =
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim().slice(0, 64)
        : `tt-${dayOfWeek}-${startTime.replace(':', '')}-${Date.now().toString(36)}`;
    const room = String(input.room || '').trim().slice(0, 48);
    const teacher = String(input.teacher || '').trim().slice(0, 48);
    const color = /^#[0-9a-fA-F]{6}$/.test(String(input.color || '')) ? input.color : subjectColor(subject);
    const category = ['class', 'self_study', 'reading', 'break', 'activity'].includes(input.category)
      ? input.category
      : 'class';
    const focusPolicy = input.focusPolicy === 'exempt' ? 'exempt' : 'auto';
    const notes = String(input.notes || '').trim().slice(0, 200);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO timetable_entries (id, day_of_week, start_time, end_time, subject, room, teacher, color, category, focus_policy, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        day_of_week = excluded.day_of_week,
        start_time = excluded.start_time,
        end_time = excluded.end_time,
        subject = excluded.subject,
        room = excluded.room,
        teacher = excluded.teacher,
        color = excluded.color,
        category = excluded.category,
        focus_policy = excluded.focus_policy,
        notes = excluded.notes,
        updated_at = excluded.updated_at
    `).run(id, dayOfWeek, startTime, endTime, subject, room, teacher, color, category, focusPolicy, notes, now);

    return mapEntry(db.prepare('SELECT * FROM timetable_entries WHERE id = ?').get(id));
  }

  function deleteTimetableEntry(id) {
    db.prepare('DELETE FROM timetable_entries WHERE id = ?').run(String(id || ''));
    return { deleted: true, id };
  }

  function replaceTimetable(entries) {
    if (!Array.isArray(entries)) throw new Error('课表数据必须是数组');
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO timetable_entries (id, day_of_week, start_time, end_time, subject, room, teacher, color, category, focus_policy, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM timetable_entries');
      entries.forEach((raw, idx) => {
        const day = Number(raw.dayOfWeek);
        const start = String(raw.startTime || '').trim();
        const end = String(raw.endTime || '').trim();
        const subject = String(raw.subject || '').trim().slice(0, 48);
        if (!Number.isInteger(day) || day < 0 || day > 6 || !isValidTime(start) || !isValidTime(end) || !subject) {
          return;
        }
        const id = raw.id ? String(raw.id).slice(0, 64) : `tt-imp-${day}-${start.replace(':', '')}-${idx}`;
        stmt.run(
          id,
          day,
          start,
          end,
          subject,
          String(raw.room || '').slice(0, 48),
          String(raw.teacher || '').slice(0, 48),
          /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? raw.color : subjectColor(subject),
          ['class', 'self_study', 'reading', 'break', 'activity'].includes(raw.category) ? raw.category : 'class',
          raw.focusPolicy === 'exempt' ? 'exempt' : 'auto',
          String(raw.notes || '').slice(0, 200),
          now,
        );
      });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return listTimetable();
  }

  function formatLocalYmd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function listOverrides(dateYmd = formatLocalYmd()) {
    const clean = String(dateYmd || formatLocalYmd()).slice(0, 10);
    return db
      .prepare('SELECT * FROM timetable_overrides WHERE date_ymd = ?')
      .all(clean)
      .map((r) => ({
        dateYmd: r.date_ymd,
        entryId: r.entry_id,
        overrideSubject: r.override_subject || '',
        overrideRoom: r.override_room || '',
        overrideTeacher: r.override_teacher || '',
        overrideFocusPolicy: r.override_focus_policy || '',
        changeKind: r.change_kind || '',
        changeLabel: r.change_label || '',
        changeSummary: r.change_summary || '',
        originalSubject: r.original_subject || '',
        originalTeacher: r.original_teacher || '',
        originalRoom: r.original_room || '',
        canceled: Boolean(r.canceled),
        updatedAt: r.updated_at,
      }));
  }

  function setOverride({
    dateYmd,
    entryId,
    subject = '',
    room = '',
    teacher = '',
    focusPolicy = '',
    changeKind = '',
    changeLabel = '',
    changeSummary = '',
    originalSubject = '',
    originalTeacher = '',
    originalRoom = '',
    canceled = false,
  }) {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateYmd || '')) ? String(dateYmd) : formatLocalYmd();
    const cleanId = String(entryId || '').trim().slice(0, 64);
    if (!cleanId) throw new Error('缺少课程 ID');
    const cleanSubject = String(subject || '').trim().slice(0, 48);
    const cleanRoom = String(room || '').trim().slice(0, 48);
    const cleanTeacher = String(teacher || '').trim().slice(0, 64);
    const cleanPolicy = ['auto', 'exempt'].includes(focusPolicy) ? focusPolicy : '';
    const cleanKind = String(changeKind || '').trim().slice(0, 24);
    const cleanLabel = String(changeLabel || '').trim().slice(0, 24);
    const cleanSummary = String(changeSummary || '').trim().slice(0, 200);
    const cleanOrigSubj = String(originalSubject || '').trim().slice(0, 48);
    const cleanOrigTeacher = String(originalTeacher || '').trim().slice(0, 64);
    const cleanOrigRoom = String(originalRoom || '').trim().slice(0, 48);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO timetable_overrides (
        date_ymd, entry_id, override_subject, override_room, override_teacher, override_focus_policy,
        change_kind, change_label, change_summary, original_subject, original_teacher, original_room,
        canceled, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date_ymd, entry_id) DO UPDATE SET
        override_subject = excluded.override_subject,
        override_room = excluded.override_room,
        override_teacher = excluded.override_teacher,
        override_focus_policy = excluded.override_focus_policy,
        change_kind = excluded.change_kind,
        change_label = excluded.change_label,
        change_summary = excluded.change_summary,
        original_subject = excluded.original_subject,
        original_teacher = excluded.original_teacher,
        original_room = excluded.original_room,
        canceled = excluded.canceled,
        updated_at = excluded.updated_at
    `).run(
      cleanDate,
      cleanId,
      cleanSubject,
      cleanRoom,
      cleanTeacher,
      cleanPolicy,
      cleanKind,
      cleanLabel,
      cleanSummary,
      cleanOrigSubj,
      cleanOrigTeacher,
      cleanOrigRoom,
      canceled ? 1 : 0,
      now,
    );
    return listOverrides(cleanDate);
  }

  function clearOverride(dateYmd, entryId) {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateYmd || '')) ? String(dateYmd) : formatLocalYmd();
    if (entryId) {
      db.prepare('DELETE FROM timetable_overrides WHERE date_ymd = ? AND entry_id = ?').run(cleanDate, String(entryId));
    } else {
      db.prepare('DELETE FROM timetable_overrides WHERE date_ymd = ?').run(cleanDate);
    }
    return listOverrides(cleanDate);
  }

  function clearOverridesInRange(startYmd, endYmd) {
    const s = String(startYmd || '').slice(0, 10);
    const e = String(endYmd || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s) && /^\d{4}-\d{2}-\d{2}$/.test(e)) {
      db.prepare('DELETE FROM timetable_overrides WHERE date_ymd >= ? AND date_ymd <= ?').run(s, e);
    }
  }

  function clearAllOverrides() {
    db.exec('DELETE FROM timetable_overrides');
  }

  function getLiveTimetableStatus(nowDate = new Date()) {
    const day = nowDate.getDay();
    const todayYmd = formatLocalYmd(nowDate);
    const curMin = nowDate.getHours() * 60 + nowDate.getMinutes();
    const curSec = nowDate.getSeconds();
    const overrides = listOverrides(todayYmd);
    const overrideMap = new Map(overrides.map((o) => [o.entryId, o]));
    const todayEntries = listTimetable(day)
      .map((entry) => {
        const ov = overrideMap.get(entry.id);
        if (ov) {
          if (ov.canceled) return null;
          const nextSubject = ov.overrideSubject || entry.subject;
          const nextRoom = ov.overrideRoom || entry.room;
          const nextTeacher = ov.overrideTeacher || entry.teacher;
          const origSubject = ov.originalSubject || entry.subject;
          const origTeacher = ov.originalTeacher || entry.teacher;
          const origRoom = ov.originalRoom || entry.room;
          const subjectChanged = Boolean(nextSubject && origSubject && nextSubject !== origSubject);
          const teacherChanged = Boolean(nextTeacher && origTeacher && nextTeacher !== origTeacher);
          const roomChanged = Boolean(nextRoom && origRoom && nextRoom !== origRoom);
          const inferredKind = ov.changeKind || (subjectChanged ? 'swap' : teacherChanged ? 'teacher' : roomChanged ? 'room' : 'adjust');
          const inferredLabel =
            ov.changeLabel ||
            (inferredKind === 'swap'
              ? '换课'
              : inferredKind === 'teacher'
                ? '换老师'
                : inferredKind === 'room'
                  ? '换教室'
                  : '调课');
          const summaryParts = [];
          if (subjectChanged) summaryParts.push(`换课：${origSubject} → ${nextSubject}`);
          if (teacherChanged) summaryParts.push(`换老师：${origTeacher} → ${nextTeacher}`);
          if (roomChanged) summaryParts.push(`换教室：${origRoom} → ${nextRoom}`);
          const inferredSummary = ov.changeSummary || summaryParts.join(' · ') || '临时调课';
          return {
            ...entry,
            subject: nextSubject,
            room: nextRoom,
            teacher: nextTeacher,
            focusPolicy: ov.overrideFocusPolicy || entry.focusPolicy,
            color: ov.overrideSubject ? subjectColor(ov.overrideSubject) : entry.color,
            isOverridden: true,
            changeKind: inferredKind,
            changeLabel: inferredLabel,
            changeSummary: inferredSummary,
            originalSubject: origSubject,
            originalTeacher: origTeacher,
            originalRoom: origRoom,
          };
        }
        if (typeof entry.notes === 'string' && entry.notes.startsWith('SEIUE · 调课：')) {
          const detail = entry.notes.slice('SEIUE · '.length).trim();
          return {
            ...entry,
            isOverridden: true,
            changeKind: 'adjust',
            changeLabel: '调课',
            changeSummary: detail,
          };
        }
        return entry;
      })
      .filter(Boolean);
    let current = null;
    let next = null;
    let completedCount = 0;

    for (const entry of todayEntries) {
      const startMin = toMinutes(entry.startTime);
      const endMin = toMinutes(entry.endTime);
      if (curMin >= endMin) {
        completedCount += 1;
      } else if (curMin >= startMin && curMin < endMin) {
        const totalSec = (endMin - startMin) * 60;
        const elapsedSec = (curMin - startMin) * 60 + curSec;
        const remainingSec = Math.max(0, totalSec - elapsedSec);
        current = {
          ...entry,
          remainingSec,
          remainingMin: Math.ceil(remainingSec / 60),
          progress: totalSec > 0 ? Math.min(1, Math.max(0, elapsedSec / totalSec)) : 0,
        };
      } else if (curMin < startMin && !next) {
        const untilSec = (startMin - curMin) * 60 - curSec;
        next = {
          ...entry,
          untilSec: Math.max(0, untilSec),
          untilMin: Math.max(0, Math.ceil(untilSec / 60)),
        };
      }
    }

    return {
      dayOfWeek: day,
      dateYmd: todayYmd,
      nowIso: nowDate.toISOString(),
      currentTime: `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`,
      current,
      next,
      todayTotal: todayEntries.length,
      completedCount,
      todayEntries,
      overrides,
    };
  }

  function exportTimetableIcs() {
    const entries = listTimetable();
    const dayMap = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//JackYun Desktop//Timetable 1.0//CN',
      'CALSCALE:GREGORIAN',
    ];
    const now = new Date();
    const sunday = new Date(now);
    sunday.setDate(now.getDate() - now.getDay());
    for (const e of entries) {
      const target = new Date(sunday);
      target.setDate(sunday.getDate() + e.dayOfWeek);
      const ymd = `${target.getFullYear()}${String(target.getMonth() + 1).padStart(2, '0')}${String(target.getDate()).padStart(2, '0')}`;
      const st = `${e.startTime.replace(':', '')}00`;
      const et = `${e.endTime.replace(':', '')}00`;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${e.id}@jackyun.desktop`);
      lines.push(`SUMMARY:${e.subject}`);
      if (e.room) lines.push(`LOCATION:${e.room}`);
      lines.push(`DTSTART:${ymd}T${st}`);
      lines.push(`DTEND:${ymd}T${et}`);
      lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${dayMap[e.dayOfWeek]}`);
      lines.push(`DESCRIPTION:Focus=${e.focusPolicy}${e.notes ? ' ' + e.notes : ''}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  function listRules() {
    return db.prepare('SELECT * FROM focus_rules ORDER BY rule_type ASC, created_at ASC').all().map(mapRule);
  }

  function upsertRule(input) {
    const ruleType = String(input.ruleType || '').trim();
    if (!['app_block', 'url_block', 'url_allow', 'title_block'].includes(ruleType)) {
      throw new Error('规则类型无效（仅支持 app_block / url_block / url_allow / title_block）');
    }
    const pattern = String(input.pattern || '').trim().slice(0, 200);
    if (!pattern) throw new Error('匹配规则不能为空');
    const matchMode = ['exact', 'contains', 'domain', 'prefix', 'regex'].includes(input.matchMode)
      ? input.matchMode
      : ruleType === 'url_block' || ruleType === 'url_allow'
        ? 'domain'
        : 'contains';
    if (matchMode === 'regex') {
      try {
        new RegExp(pattern, 'i');
      } catch {
        throw new Error('正则表达式格式无效');
      }
    }
    const action = ['hide', 'quit', 'redirect', 'close_tab', 'allow'].includes(input.action)
      ? input.action
      : ruleType === 'app_block'
        ? 'hide'
        : ruleType === 'url_allow'
          ? 'allow'
          : 'redirect';
    const id =
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim().slice(0, 64)
        : `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const label = String(input.label || pattern).trim().slice(0, 80);
    const category = String(input.category || 'custom').trim().slice(0, 32);
    const enabled = input.enabled === false ? 0 : 1;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO focus_rules (id, rule_type, pattern, match_mode, action, label, category, enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        rule_type = excluded.rule_type,
        pattern = excluded.pattern,
        match_mode = excluded.match_mode,
        action = excluded.action,
        label = excluded.label,
        category = excluded.category,
        enabled = excluded.enabled
    `).run(id, ruleType, pattern, matchMode, action, label, category, enabled, now);

    return mapRule(db.prepare('SELECT * FROM focus_rules WHERE id = ?').get(id));
  }

  function deleteRule(id) {
    db.prepare('DELETE FROM focus_rules WHERE id = ?').run(String(id || ''));
    return { deleted: true, id };
  }

  function getSettings() {
    const row = db.prepare('SELECT * FROM focus_settings WHERE id = 1').get();
    let exemptSubjects = ['CS', '体育', '美术', '班会'];
    try {
      const parsed = JSON.parse(row.exempt_subjects_json);
      if (Array.isArray(parsed)) exemptSubjects = parsed;
    } catch {
      // Keep default
    }
    return {
      setupCompleted: Boolean(row.setup_completed),
      autoScheduleEnabled: Boolean(row.auto_schedule_enabled),
      autoKeepAwake: Boolean(row.auto_keep_awake),
      strictMode: Boolean(row.strict_mode),
      pollIntervalMs: Number(row.poll_interval_ms) || 2500,
      showFloatingIslandOnFocus: Boolean(row.show_floating_island_on_focus),
      popupGuardOnBlock: Boolean(row.popup_guard_on_block),
      appBlockAction: row.app_block_action === 'quit' ? 'quit' : 'hide',
      urlBlockAction: row.url_block_action === 'close_tab' ? 'close_tab' : 'redirect',
      exemptSubjects,
      updatedAt: row.updated_at,
    };
  }

  function updateSettings(patch) {
    const current = getSettings();
    const next = {
      setupCompleted: patch.setupCompleted !== undefined ? Boolean(patch.setupCompleted) : current.setupCompleted,
      autoScheduleEnabled: patch.autoScheduleEnabled !== undefined ? Boolean(patch.autoScheduleEnabled) : current.autoScheduleEnabled,
      autoKeepAwake: patch.autoKeepAwake !== undefined ? Boolean(patch.autoKeepAwake) : current.autoKeepAwake,
      strictMode: patch.strictMode !== undefined ? Boolean(patch.strictMode) : current.strictMode,
      pollIntervalMs: Number.isFinite(Number(patch.pollIntervalMs))
        ? Math.max(1500, Math.min(10000, Math.round(Number(patch.pollIntervalMs))))
        : current.pollIntervalMs,
      showFloatingIslandOnFocus:
        patch.showFloatingIslandOnFocus !== undefined
          ? Boolean(patch.showFloatingIslandOnFocus)
          : current.showFloatingIslandOnFocus,
      popupGuardOnBlock:
        patch.popupGuardOnBlock !== undefined ? Boolean(patch.popupGuardOnBlock) : current.popupGuardOnBlock,
      appBlockAction: patch.appBlockAction === 'quit' ? 'quit' : patch.appBlockAction === 'hide' ? 'hide' : current.appBlockAction,
      urlBlockAction:
        patch.urlBlockAction === 'close_tab'
          ? 'close_tab'
          : patch.urlBlockAction === 'redirect'
            ? 'redirect'
            : current.urlBlockAction,
      exemptSubjects: Array.isArray(patch.exemptSubjects)
        ? patch.exemptSubjects.map((s) => String(s).trim()).filter(Boolean).slice(0, 30)
        : current.exemptSubjects,
    };
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE focus_settings SET
        setup_completed = ?,
        auto_schedule_enabled = ?,
        auto_keep_awake = ?,
        strict_mode = ?,
        poll_interval_ms = ?,
        show_floating_island_on_focus = ?,
        popup_guard_on_block = ?,
        app_block_action = ?,
        url_block_action = ?,
        exempt_subjects_json = ?,
        updated_at = ?
      WHERE id = 1
    `).run(
      next.setupCompleted ? 1 : 0,
      next.autoScheduleEnabled ? 1 : 0,
      next.autoKeepAwake ? 1 : 0,
      next.strictMode ? 1 : 0,
      next.pollIntervalMs,
      next.showFloatingIslandOnFocus ? 1 : 0,
      next.popupGuardOnBlock ? 1 : 0,
      next.appBlockAction,
      next.urlBlockAction,
      JSON.stringify(next.exemptSubjects),
      now,
    );
    return getSettings();
  }

  function addLog(eventType, target, detail = '', actionTaken = '') {
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO focus_logs (event_type, target, detail, action_taken, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(String(eventType), String(target).slice(0, 300), String(detail).slice(0, 300), String(actionTaken).slice(0, 64), now);
    // Keep last 500 logs
    db.exec('DELETE FROM focus_logs WHERE id NOT IN (SELECT id FROM focus_logs ORDER BY id DESC LIMIT 500)');
  }

  function listLogs(limit = 50) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    return db
      .prepare('SELECT * FROM focus_logs ORDER BY id DESC LIMIT ?')
      .all(safeLimit)
      .map((r) => ({
        id: Number(r.id),
        eventType: r.event_type,
        target: r.target,
        detail: r.detail,
        actionTaken: r.action_taken,
        createdAt: r.created_at,
      }));
  }

  function getTodayStats() {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const appBlocks = Number(
      db.prepare("SELECT COUNT(*) AS cnt FROM focus_logs WHERE event_type = 'app_blocked' AND created_at LIKE ?").get(`${todayPrefix}%`).cnt,
    );
    const urlBlocks = Number(
      db.prepare("SELECT COUNT(*) AS cnt FROM focus_logs WHERE event_type = 'url_blocked' AND created_at LIKE ?").get(`${todayPrefix}%`).cnt,
    );
    return { appBlocks, urlBlocks, totalBlocks: appBlocks + urlBlocks };
  }

  function close() {
    db.close();
    dbCache.delete(dataDir);
  }

  const api = {
    seedPresetTimetable,
    listTimetable,
    upsertTimetableEntry,
    deleteTimetableEntry,
    replaceTimetable,
    getLiveTimetableStatus,
    listOverrides,
    setOverride,
    clearOverride,
    clearOverridesInRange,
    clearAllOverrides,
    exportTimetableIcs,
    listRules,
    upsertRule,
    deleteRule,
    getSettings,
    updateSettings,
    addLog,
    listLogs,
    getTodayStats,
    close,
  };
  dbCache.set(dataDir, api);
  return api;
}

module.exports = { openFocusDb, DEFAULT_TIMETABLE_PRESET, DEFAULT_FOCUS_RULES };
