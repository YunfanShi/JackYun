'use strict';

/**
 * JackYun Mac <-> Android Desk Companion & Live Remote Control Engine
 *
 * Inspired by KDE Connect, Apple StandBy, ClassIsland, and Stream Deck:
 *   1. buildLiveDeskSnapshot(): aggregates Mac's real-time activity (Focus timer,
 *      in-progress & today tasks, live timetable class, exam countdown, Now Playing
 *      music + lyrics, frontmost Mac app, battery & volume vitals, shared clipboard)
 *      into a single low-latency JSON payload for Android Desk Board / StandBy mode.
 *   2. executeRemoteControl(): strictly whitelisted safe Mac remote actions from
 *      authenticated LAN/Android devices (media play/pause/next/prev, volume,
 *      bidirectional Mac system clipboard push/pull, focus start/stop/extend,
 *      task toggle/start, Stream Deck workspace navigation, Find My Mac chime,
 *      and one-tap Mac screen lock).
 */

const { execFileSync, spawn } = require('node:child_process');
const { homedir } = require('node:os');
const { join } = require('node:path');

const { openLearningDb } = require('./learning-db.cjs');
const { openFocusDb } = require('./focus-db.cjs');

const ALLOWED_NAV_PATHS = new Set([
  '/dashboard',
  '/ai',
  '/schedule',
  '/study/tasks',
  '/notes',
  '/focus',
  '/music',
  '/plugins',
  '/settings',
]);

// Lightweight short-TTL caches so polling every 2.5s never spikes Mac CPU
const vitalsCache = {
  frontmost: { value: '', ts: 0 },
  battery: { value: null, ts: 0 },
  volume: { value: null, ts: 0 },
};

function todayYmd(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysUntilYmd(targetYmd, baseYmd) {
  if (!targetYmd) return null;
  const t = Date.parse(`${String(targetYmd).slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(baseYmd).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t) || !Number.isFinite(b)) return null;
  return Math.round((t - b) / 86_400_000);
}

function parsePmsetBattery(raw) {
  const text = String(raw || '');
  const pctMatch = text.match(/(\d{1,3})%/);
  if (!pctMatch) return null;
  const pct = Math.max(0, Math.min(100, Number(pctMatch[1])));
  const charging = /charging|charged|AC Power/i.test(text) && !/discharging/i.test(text);
  const powerSource = /AC Power/i.test(text) ? 'ac' : 'battery';
  return { pct, charging, powerSource };
}

function parseOsascriptVolume(raw) {
  const parts = String(raw || '').trim().split(',').map((s) => s.trim());
  if (parts.length < 1) return null;
  const pct = Number(parts[0]);
  if (!Number.isFinite(pct)) return null;
  const muted = parts[1] === 'true';
  return { pct: Math.max(0, Math.min(100, Math.round(pct))), muted };
}

function readMacVitals(execFileImpl = execFileSync, nowMs = Date.now()) {
  if (process.platform !== 'darwin') {
    return { frontmostApp: '', battery: null, volume: null };
  }
  // 1. Frontmost app (2.5s TTL)
  if (nowMs - vitalsCache.frontmost.ts > 2500) {
    try {
      const out = execFileImpl(
        'osascript',
        ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
        { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      vitalsCache.frontmost = { value: String(out || '').trim().slice(0, 64), ts: nowMs };
    } catch {
      vitalsCache.frontmost = { value: vitalsCache.frontmost.value || '', ts: nowMs };
    }
  }
  // 2. Battery (15s TTL)
  if (nowMs - vitalsCache.battery.ts > 15_000) {
    try {
      const out = execFileImpl('pmset', ['-g', 'batt'], {
        encoding: 'utf8',
        timeout: 1000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      vitalsCache.battery = { value: parsePmsetBattery(out), ts: nowMs };
    } catch {
      vitalsCache.battery = { value: vitalsCache.battery.value, ts: nowMs };
    }
  }
  // 3. Output volume (4s TTL)
  if (nowMs - vitalsCache.volume.ts > 4000) {
    try {
      const out = execFileImpl(
        'osascript',
        ['-e', 'get {output volume, output muted} of (get volume settings)'],
        { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      vitalsCache.volume = { value: parseOsascriptVolume(out), ts: nowMs };
    } catch {
      vitalsCache.volume = { value: vitalsCache.volume.value, ts: nowMs };
    }
  }
  return {
    frontmostApp: vitalsCache.frontmost.value,
    battery: vitalsCache.battery.value,
    volume: vitalsCache.volume.value,
  };
}

function getDefaultDataDir() {
  return process.env.JACKYUN_DESKTOP_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
}

function safeReadLyrics(lyricsProvider) {
  try {
    const fn = lyricsProvider || (() => require('./lyrics-api.cjs').getLiveLyricsSnapshot());
    const snap = fn();
    if (!snap || typeof snap !== 'object') return null;
    const title = String(snap.title || snap.track?.title || '').trim();
    if (!title && !snap.active) return null;
    return {
      active: Boolean(snap.active || title),
      playing: Boolean(snap.playing),
      title,
      artist: String(snap.artist || snap.track?.artist || '').trim(),
      album: String(snap.album || snap.track?.album || '').trim(),
      player: String(snap.player || snap.source || '').trim(),
      currentLine: String(snap.currentLine?.text || snap.activeLine?.text || snap.currentLyric || '').trim(),
      translation: String(snap.currentLine?.translation || snap.activeLine?.translation || '').trim(),
      elapsedSec: Number.isFinite(Number(snap.elapsedSec)) ? Math.max(0, Math.floor(Number(snap.elapsedSec))) : 0,
      durationSec: Number.isFinite(Number(snap.durationSec)) ? Math.max(0, Math.floor(Number(snap.durationSec))) : 0,
    };
  } catch {
    return null;
  }
}

function buildLiveDeskSnapshot({
  dataDir = getDefaultDataDir(),
  hostName = 'Mac',
  version = '0.6.8',
  relayItems = [],
  clientsCount = 1,
  includeVitals = true,
  execFileImpl = execFileSync,
  lyricsProvider = null,
  now = new Date(),
} = {}) {
  const today = todayYmd(now);
  const nowMs = now.getTime();

  // 1. Learning DB: tasks, exams, due CUE count
  let todayTasks = [];
  let inProgressTasks = [];
  let completedTasksCount = 0;
  let totalTasksCount = 0;
  let remainingMinutes = 0;
  let exams = [];
  let dueCueCount = 0;

  try {
    const ldb = openLearningDb(dataDir);
    try {
      const listRes = typeof ldb.listManualTasks === 'function'
        ? ldb.listManualTasks({ date: today, includeDone: true })
        : { tasks: [] };
      const allToday = Array.isArray(listRes?.tasks) ? listRes.tasks : (Array.isArray(listRes) ? listRes : []);
      const filtered = allToday.filter((t) => t && t.status !== 'cancelled');
      totalTasksCount = filtered.length;
      completedTasksCount = filtered.filter((t) => t.status === 'done').length;
      inProgressTasks = filtered.filter((t) => t.status === 'in_progress');
      remainingMinutes = filtered
        .filter((t) => t.status !== 'done')
        .reduce((sum, t) => sum + (Number(t.durationMinutes) || 25), 0);
      todayTasks = filtered
        .sort((a, b) => {
          const rank = (s) => (s === 'in_progress' ? 0 : s === 'todo' ? 1 : 2);
          const dr = rank(a.status) - rank(b.status);
          if (dr !== 0) return dr;
          return (Number(a.priority) || 2) - (Number(b.priority) || 2);
        })
        .slice(0, 16)
        .map((t) => ({
          id: String(t.id),
          title: String(t.title || ''),
          status: String(t.status || 'todo'),
          priority: Number(t.priority) || 2,
          courseName: String(t.courseName || t.subject || ''),
          durationMinutes: Number(t.durationMinutes) || 25,
          startTime: String(t.startTime || t.scheduledStart || ''),
        }));

      if (typeof ldb.queryCues === 'function') {
        const dueRes = ldb.queryCues({ dueOnly: true, today, limit: 1, offset: 0 });
        dueCueCount = Number(dueRes?.total) || 0;
      }

      if (typeof ldb.listExamTracks === 'function') {
        const tracks = ldb.listExamTracks() || [];
        exams = tracks
          .map((ex) => {
            const date = String(ex.examDate || ex.date || '').slice(0, 10);
            const daysLeft = daysUntilYmd(date, today);
            return {
              id: String(ex.id || ex.title || date),
              title: String(ex.title || ex.subject || 'Exam'),
              subject: String(ex.subject || ''),
              date,
              daysLeft,
              papersDone: Number(ex.completedPapers ?? ex.papersDone ?? 0) || 0,
              papersTarget: Number(ex.targetPapers ?? ex.papersTarget ?? 0) || 0,
            };
          })
          .filter((ex) => ex.daysLeft !== null && ex.daysLeft >= 0)
          .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999))
          .slice(0, 4);
      }
      if (exams.length === 0 && typeof ldb.exportWorkspaceJson === 'function') {
        const rawJson = ldb.exportWorkspaceJson();
        if (rawJson) {
          const ws = JSON.parse(rawJson);
          const rawExams = Array.isArray(ws?.exams) ? ws.exams : [];
          exams = rawExams
            .map((ex) => {
              const date = String(ex.date || ex.examDate || '').slice(0, 10);
              const daysLeft = daysUntilYmd(date, today);
              return {
                id: String(ex.id || ex.title || date),
                title: String(ex.title || ex.name || ex.subject || 'Exam'),
                subject: String(ex.subject || ''),
                date,
                daysLeft,
                papersDone: Number(ex.papersDone ?? ex.completedPapers ?? 0) || 0,
                papersTarget: Number(ex.papersTarget ?? ex.targetPapers ?? 0) || 0,
              };
            })
            .filter((ex) => ex.daysLeft !== null && ex.daysLeft >= 0)
            .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999))
            .slice(0, 4);
        }
      }
    } finally {
      ldb.close();
    }
  } catch {
    // Non-fatal: keep empty arrays when DB is not initialized yet
  }

  // 2. Focus Engine + Focus DB: live timetable & active focus session
  let focusStatus = { active: false, label: '', remainingSec: 0, totalSec: 0, source: 'idle' };
  let currentClass = null;
  let nextClass = null;
  let todayClassCount = 0;

  try {
    const { defaultFocusEngine } = require('./focus-engine.cjs');
    const fs = defaultFocusEngine && typeof defaultFocusEngine.getStatus === 'function'
      ? defaultFocusEngine.getStatus()
      : null;
    if (fs && fs.active) {
      focusStatus = {
        active: true,
        label: String(fs.label || '专注计时'),
        remainingSec: Math.max(0, Math.floor(Number(fs.remainingSec) || 0)),
        totalSec: Math.max(0, Math.floor(Number(fs.totalSec || fs.durationSec || (fs.minutes || 25) * 60))),
        source: String(fs.source || 'manual'),
      };
    }
  } catch {
    // Non-fatal
  }

  try {
    const fdb = openFocusDb(dataDir);
    try {
      if (typeof fdb.getLiveTimetableStatus === 'function') {
        const tt = fdb.getLiveTimetableStatus(now);
        if (tt?.current) {
          currentClass = {
            subject: String(tt.current.subject || ''),
            room: String(tt.current.room || tt.current.location || ''),
            teacher: String(tt.current.teacher || ''),
            startTime: String(tt.current.startTime || ''),
            endTime: String(tt.current.endTime || ''),
            remainingSec: Math.max(0, Math.floor(Number(tt.current.remainingSec) || 0)),
            progress: Number(tt.current.progress) || 0,
            color: String(tt.current.color || '#6366f1'),
          };
        }
        if (tt?.next) {
          nextClass = {
            subject: String(tt.next.subject || ''),
            room: String(tt.next.room || tt.next.location || ''),
            startTime: String(tt.next.startTime || ''),
            endTime: String(tt.next.endTime || ''),
            startsInSec: Math.max(0, Math.floor(Number(tt.next.startsInSec) || 0)),
          };
        }
        todayClassCount = Number(tt?.todayTotal) || (Array.isArray(tt?.todayEntries) ? tt.todayEntries.length : 0);
      }
    } finally {
      fdb.close();
    }
  } catch {
    // Non-fatal
  }

  // 3. Music & Lyrics + Mac System Vitals
  const music = safeReadLyrics(lyricsProvider);
  const vitals = includeVitals ? readMacVitals(execFileImpl, nowMs) : { frontmostApp: '', battery: null, volume: null };

  // 4. Unified "Now Doing" Hero Card
  let nowDoing;
  if (focusStatus.active) {
    const progress = focusStatus.totalSec > 0
      ? Math.max(0, Math.min(1, 1 - focusStatus.remainingSec / focusStatus.totalSec))
      : 0;
    nowDoing = {
      kind: 'focus',
      badge: '正在专注',
      title: focusStatus.label || '专注计时中',
      subtitle: vitals.frontmostApp ? `Mac 前台：${vitals.frontmostApp}` : `${hostName} 专注模式运行中`,
      remainingSec: focusStatus.remainingSec,
      progress,
      accent: '#10b981',
    };
  } else if (inProgressTasks.length > 0) {
    const activeTask = inProgressTasks[0];
    nowDoing = {
      kind: 'task',
      badge: '进行中任务',
      title: String(activeTask.title || '学习任务'),
      subtitle: [activeTask.courseName || activeTask.subject, vitals.frontmostApp ? `Mac: ${vitals.frontmostApp}` : '']
        .filter(Boolean)
        .join(' · ') || 'Mac 任务看板同步中',
      remainingSec: (Number(activeTask.durationMinutes) || 25) * 60,
      progress: 0,
      accent: '#6366f1',
    };
  } else if (currentClass) {
    nowDoing = {
      kind: 'class',
      badge: '当前课程',
      title: currentClass.subject,
      subtitle: [currentClass.room, currentClass.teacher, `${currentClass.startTime}–${currentClass.endTime}`].filter(Boolean).join(' · '),
      remainingSec: currentClass.remainingSec,
      progress: currentClass.progress,
      accent: currentClass.color || '#818cf8',
    };
  } else {
    nowDoing = {
      kind: 'app',
      badge: vitals.frontmostApp ? 'Mac 实时状态' : '待命中',
      title: vitals.frontmostApp ? `正在使用 ${vitals.frontmostApp}` : `${hostName} 已就绪`,
      subtitle: todayTasks.length > 0
        ? `今日剩余 ${Math.max(0, totalTasksCount - completedTasksCount)} 项待办 · ${dueCueCount} 张到期 CUE`
        : `今日待办已清空 · ${dueCueCount} 张到期 CUE`,
      remainingSec: 0,
      progress: totalTasksCount > 0 ? completedTasksCount / totalTasksCount : 0,
      accent: '#8b5cf6',
    };
  }

  return {
    ok: true,
    ts: nowMs,
    today,
    host: {
      name: hostName,
      version,
      clientsCount,
      frontmostApp: vitals.frontmostApp,
      battery: vitals.battery,
      volume: vitals.volume,
    },
    nowDoing,
    focus: focusStatus,
    timetable: {
      current: currentClass,
      next: nextClass,
      todayCount: todayClassCount,
    },
    tasks: {
      completed: completedTasksCount,
      total: totalTasksCount,
      remainingMinutes,
      items: todayTasks,
    },
    study: {
      dueCueCount,
      nearestExam: exams[0] || null,
      exams,
    },
    music,
    clipboard: Array.isArray(relayItems) && relayItems[0]
      ? {
          id: relayItems[0].id,
          content: String(relayItems[0].content || '').slice(0, 400),
          device: String(relayItems[0].device || ''),
          ts: relayItems[0].ts,
        }
      : null,
  };
}

async function executeRemoteControl(action, payload = {}, {
  dataDir = getDefaultDataDir(),
  execFileImpl = execFileSync,
  spawnImpl = spawn,
  playbackRunner = null,
  windowFocusFn = null,
  onClipboardPushed = null,
} = {}) {
  const cleanAction = String(action || '').trim();
  const isMac = process.platform === 'darwin';

  switch (cleanAction) {
    case 'media-play-pause':
    case 'media-next':
    case 'media-prev': {
      const map = { 'media-play-pause': 'toggle', 'media-next': 'next', 'media-prev': 'previous' };
      const runner = playbackRunner || ((cmd) => require('./lyrics-api.cjs').runPlaybackCommand(cmd));
      const res = await Promise.resolve(runner(map[cleanAction]));
      return { ok: true, action: cleanAction, detail: res || 'sent' };
    }

    case 'volume-step': {
      if (!isMac) return { ok: false, error: 'Volume control requires macOS host' };
      const delta = Math.max(-25, Math.min(25, Math.round(Number(payload.delta) || 0)));
      const cur = readMacVitals(execFileImpl, Date.now() + 10_000).volume?.pct ?? 50;
      const next = Math.max(0, Math.min(100, cur + delta));
      execFileImpl('osascript', ['-e', `set volume output volume ${next}`], { timeout: 1500, stdio: 'ignore' });
      vitalsCache.volume = { value: { pct: next, muted: next === 0 }, ts: Date.now() };
      return { ok: true, action: cleanAction, volume: vitalsCache.volume.value };
    }

    case 'volume-set': {
      if (!isMac) return { ok: false, error: 'Volume control requires macOS host' };
      const pct = Math.max(0, Math.min(100, Math.round(Number(payload.pct) || 0)));
      execFileImpl('osascript', ['-e', `set volume output volume ${pct}`], { timeout: 1500, stdio: 'ignore' });
      vitalsCache.volume = { value: { pct, muted: pct === 0 }, ts: Date.now() };
      return { ok: true, action: cleanAction, volume: vitalsCache.volume.value };
    }

    case 'volume-mute-toggle': {
      if (!isMac) return { ok: false, error: 'Volume control requires macOS host' };
      const cur = readMacVitals(execFileImpl, Date.now() + 10_000).volume;
      const nextMuted = !(cur?.muted);
      execFileImpl('osascript', ['-e', `set volume output muted ${nextMuted ? 'true' : 'false'}`], { timeout: 1500, stdio: 'ignore' });
      vitalsCache.volume = { value: { pct: cur?.pct ?? 50, muted: nextMuted }, ts: Date.now() };
      return { ok: true, action: cleanAction, volume: vitalsCache.volume.value };
    }

    case 'clipboard-push': {
      const text = String(payload.text || '').slice(0, 16_000);
      if (!text.trim()) return { ok: false, statusCode: 400, error: '剪贴板文本不能为空' };
      if (isMac) {
        execFileImpl('pbcopy', [], { input: text, encoding: 'utf8', timeout: 1500 });
      }
      if (typeof onClipboardPushed === 'function') onClipboardPushed(text);
      return { ok: true, action: cleanAction, length: text.length };
    }

    case 'clipboard-pull': {
      if (!isMac) return { ok: true, action: cleanAction, text: '' };
      const out = execFileImpl('pbpaste', [], { encoding: 'utf8', timeout: 1500, maxBuffer: 64 * 1024 });
      return { ok: true, action: cleanAction, text: String(out || '').slice(0, 16_000) };
    }

    case 'focus-start': {
      const minutes = Math.max(5, Math.min(180, Math.round(Number(payload.minutes) || 25)));
      const label = String(payload.label || '手机遥控专注').trim().slice(0, 80);
      const { defaultFocusEngine } = require('./focus-engine.cjs');
      const res = defaultFocusEngine.startManualFocus({ minutes, label, source: 'android-remote' });
      return { ok: true, action: cleanAction, session: res };
    }

    case 'focus-stop': {
      const { defaultFocusEngine } = require('./focus-engine.cjs');
      const res = defaultFocusEngine.stopManualFocus({ force: true });
      return { ok: true, action: cleanAction, session: res };
    }

    case 'task-toggle': {
      const id = String(payload.id || '').trim();
      if (!id) return { ok: false, statusCode: 400, error: '缺少任务 ID' };
      const done = Boolean(payload.done);
      const ldb = openLearningDb(dataDir);
      try {
        const updated = ldb.updateManualTask(id, { status: done ? 'done' : 'todo' });
        return { ok: true, action: cleanAction, task: updated };
      } finally {
        ldb.close();
      }
    }

    case 'task-start': {
      const id = String(payload.id || '').trim();
      if (!id) return { ok: false, statusCode: 400, error: '缺少任务 ID' };
      const ldb = openLearningDb(dataDir);
      try {
        const updated = ldb.updateManualTask(id, { status: 'in_progress' });
        return { ok: true, action: cleanAction, task: updated };
      } finally {
        ldb.close();
      }
    }

    case 'mac-navigate': {
      const targetPath = String(payload.path || '/dashboard').trim();
      if (!ALLOWED_NAV_PATHS.has(targetPath)) {
        return { ok: false, statusCode: 400, error: `不允许跳转至未授权路径：${targetPath}` };
      }
      const focusFn = windowFocusFn || ((p) => require('./window-api.cjs').focusMainWindow(p));
      focusFn(targetPath);
      return { ok: true, action: cleanAction, path: targetPath };
    }

    case 'mac-ring': {
      if (isMac) {
        try {
          const child = spawnImpl('afplay', ['/System/Library/Sounds/Glass.aiff'], { detached: true, stdio: 'ignore' });
          if (child && typeof child.unref === 'function') child.unref();
        } catch {
          // Best-effort chime
        }
      }
      return { ok: true, action: cleanAction, rang: true };
    }

    case 'mac-lock': {
      if (isMac) {
        try {
          const child = spawnImpl('pmset', ['displaysleepnow'], { detached: true, stdio: 'ignore' });
          if (child && typeof child.unref === 'function') child.unref();
        } catch {
          // Best-effort sleep
        }
      }
      return { ok: true, action: cleanAction, locked: true };
    }

    default:
      return { ok: false, statusCode: 400, error: `不支持的遥控指令：${cleanAction || '(empty)'}` };
  }
}

module.exports = {
  ALLOWED_NAV_PATHS,
  parsePmsetBattery,
  parseOsascriptVolume,
  buildLiveDeskSnapshot,
  executeRemoteControl,
};
