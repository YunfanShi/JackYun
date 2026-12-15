'use strict';

const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { getSeiueSummary } = require('./seiue-api.cjs');
const { openLearningDb, localDateKey } = require('./learning-db.cjs');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

const MAX_CUSTOM_ALERTS = 30;
const DEFAULT_SNOOZE_MINUTES = 360;
const VALID_LEVELS = new Set(['info', 'warn', 'urgent']);
const LEVEL_WEIGHT = { urgent: 3, warn: 2, info: 1 };
const firedTaskReminderKeys = new Set();

function escapeAppleScriptString(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').slice(0, 180);
}

function fireNativeTaskReminder(title, detail) {
  if (process.platform !== 'darwin') return;
  try {
    const safeTitle = escapeAppleScriptString(`JackYun 任务提醒 · ${title}`);
    const safeBody = escapeAppleScriptString(detail || '任务时间已到');
    execFile('osascript', ['-e', `display notification "${safeBody}" with title "${safeTitle}" sound name "Glass"`], { timeout: 3000 }, () => {});
  } catch {
    // Best-effort macOS notification
  }
}

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function readJsonBody(request, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大。'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求。'));
      }
    });
    request.on('error', reject);
  });
}

function cleanText(value, max = 160) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function safePath(value) {
  const raw = cleanText(value, 200);
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\n') || raw.includes('\r')) {
    return '';
  }
  return raw;
}

function getStorePath(dataDir) {
  return path.join(dataDir, 'alerts-store.json');
}

function loadStore(dataDir) {
  try {
    const raw = fs.readFileSync(getStorePath(dataDir), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      version: 1,
      custom: Array.isArray(parsed?.custom) ? parsed.custom : [],
      dismissed: parsed?.dismissed && typeof parsed.dismissed === 'object' ? parsed.dismissed : {},
      excluded: parsed?.excluded && typeof parsed.excluded === 'object' ? parsed.excluded : {},
    };
  } catch {
    return { version: 1, custom: [], dismissed: {}, excluded: {} };
  }
}

function saveStore(dataDir, store) {
  ensurePrivateDirSync(dataDir);
  atomicWriteFileSync(getStorePath(dataDir), JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function pruneStore(store, nowMs = Date.now()) {
  let dirty = false;
  const nextCustom = [];
  for (const item of store.custom || []) {
    if (!item || typeof item !== 'object' || !item.id || !item.title) {
      dirty = true;
      continue;
    }
    if (item.expiresAt) {
      const expMs = Date.parse(item.expiresAt);
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        dirty = true;
        continue;
      }
    }
    nextCustom.push(item);
  }
  if (nextCustom.length > MAX_CUSTOM_ALERTS) {
    nextCustom.length = MAX_CUSTOM_ALERTS;
    dirty = true;
  }

  const nextDismissed = {};
  for (const [id, untilIso] of Object.entries(store.dismissed || {})) {
    const untilMs = Date.parse(String(untilIso || ''));
    if (Number.isFinite(untilMs) && untilMs > nowMs) {
      nextDismissed[id] = String(untilIso);
    } else {
      dirty = true;
    }
  }

  store.custom = nextCustom;
  store.dismissed = nextDismissed;
  return dirty;
}

function buildAutoAlerts(dataDir, nowMs = Date.now()) {
  const auto = [];
  const todayStr = localDateKey(new Date(nowMs));
  const nowIso = new Date(nowMs).toISOString();

  // 1. SEIUE live alerts (local cache only, zero network calls)
  try {
    const seiue = getSeiueSummary(dataDir);
    if (seiue && seiue.connected) {
      // 1a. Token expiry / expiration warning
      if (seiue.primaryAccount?.expired) {
        auto.push({
          id: `auto:seiue-token:${seiue.primaryAccount.id}`,
          title: 'SEIUE Token 已过期，点击前往续期',
          detail: `${seiue.primaryAccount.displayName || 'SEIUE'} 暂停实时拉取，仍可查看本地缓存`,
          source: 'SEIUE Token',
          level: 'urgent',
          badge: '已过期',
          icon: 'key',
          path: '/settings?section=connections',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });
      } else if (seiue.tokenExpiringSoon && seiue.expiresInMinutes !== null) {
        const remainLabel = seiue.expiresInMinutes >= 60
          ? `${Math.floor(seiue.expiresInMinutes / 60)}h ${seiue.expiresInMinutes % 60}m`
          : `${Math.max(1, seiue.expiresInMinutes)}m`;
        auto.push({
          id: `auto:seiue-token:${seiue.primaryAccount.id}`,
          title: `SEIUE Token 将在 ${remainLabel} 后到期`,
          detail: '建议前往「设置 → 连接与同步」一键粘贴续期，避免课表与作业同步中断',
          source: 'SEIUE Token',
          level: 'warn',
          badge: `剩 ${remainLabel}`,
          icon: 'key',
          path: '/settings?section=connections',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });
      }

      // 1b. Schedule adjustments (today or upcoming this week)
      for (const adj of seiue.adjustments || []) {
        if (!adj || !adj.date || adj.date < todayStr) continue;
        const isToday = adj.date === todayStr;
        const label = adj.changeLabel || '调课';
        const kind = adj.changeKind || 'adjustment';
        const icon =
          kind === 'subject'
            ? 'swap_horiz'
            : kind === 'teacher'
              ? 'person'
              : kind === 'room'
                ? 'meeting_room'
                : 'event_repeat';
        const summaryText = adj.changeSummary || adj.adjustment || label;
        const detailParts = [
          `${isToday ? '今日' : adj.date.slice(5)} ${adj.start}–${adj.end}`,
          adj.teacher ? `教师 ${adj.teacher}` : '',
          adj.location ? adj.location : '',
          '已自动更新课表',
        ].filter(Boolean);
        auto.push({
          id: `auto:seiue-adj:${adj.id}`,
          title: `${adj.subject} · ${summaryText}`,
          detail: detailParts.join(' · '),
          source: `SEIUE ${label}`,
          level: isToday ? 'urgent' : 'warn',
          badge: isToday ? `今日${label}` : `${adj.date.slice(5)} ${label}`,
          icon,
          path: '/focus',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });
      }

      // 1c. Urgent / overdue SEIUE assignments (overdue or due within 24h)
      for (const todo of seiue.urgentTodos || []) {
        if (!todo || todo.diffHours === null || todo.diffHours > 24) continue;
        const overdue = todo.diffHours < 0;
        const staleOverdue = todo.diffHours < -168; // > 7 days overdue: downgrade so old reminders don't hijack the island
        const recentOverdue = overdue && todo.diffHours >= -72;
        const hoursLeft = Math.max(1, Math.ceil(todo.diffHours));
        const coursePrefix = todo.courseName && !String(todo.title || '').includes(todo.courseName)
          ? `[${todo.courseName}] `
          : '';
        auto.push({
          id: `auto:seiue-todo:${todo.id}`,
          title: `${coursePrefix}${todo.title}`,
          detail: overdue
            ? `SEIUE 作业已逾期${todo.deadline ? ` · 截止 ${todo.deadline}` : ''}`
            : `距截止不足 ${hoursLeft} 小时${todo.deadline ? ` · ${todo.deadline}` : ''}`,
          source: 'SEIUE 作业',
          level: staleOverdue ? 'info' : (recentOverdue || (!overdue && todo.diffHours <= 6) ? 'urgent' : 'warn'),
          badge: overdue ? '已逾期' : `剩 ${hoursLeft}h`,
          icon: 'assignment_late',
          path: todo.imported ? '/study/tasks' : '/schedule',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });
      }

      // 1d. Upcoming school calendar events (today or tomorrow)
      for (const ev of seiue.upcomingCalendar || []) {
        if (!ev || ev.daysUntil > 1) continue;
        auto.push({
          id: `auto:seiue-cal:${ev.id}`,
          title: ev.title,
          detail: `${ev.daysUntil === 0 ? '今天' : '明天'} · ${ev.date}${ev.endDate ? ` 至 ${ev.endDate}` : ''}`,
          source: 'SEIUE 校历',
          level: 'info',
          badge: ev.daysUntil === 0 ? '今天' : '明天',
          icon: 'calendar_today',
          path: '/schedule',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });
      }
    }
  } catch {
    // Keep alerts resilient even if SEIUE store is unavailable
  }

  // 2. Local SQLite CUE due review reminder (low-noise info) & scheduled task time reminders
  try {
    const db = openLearningDb(dataDir);
    if (typeof db.getInsights === 'function') {
      const insights = db.getInsights();
      if (insights && insights.totalDue > 0) {
        const focusSubj = insights.focusTarget?.subject;
        auto.push({
          id: `auto:cue-due:${todayStr}`,
          title: `今日有 ${insights.totalDue} 条到期 CUE 待复习`,
          detail: focusSubj
            ? `优先攻克：${focusSubj}${insights.totalWeak > 0 ? `（共 ${insights.totalWeak} 条薄弱）` : ''}`
            : (insights.totalWeak > 0 ? `其中 ${insights.totalWeak} 条为薄弱项` : '保持间隔复习节奏'),
          source: 'CUE 复习',
          level: 'info',
          badge: `${insights.totalDue} 条`,
          icon: 'psychology_alt',
          path: '/schedule',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });
      }
    }

    // 2b. Task Workbench scheduled time & location reminders (TickTick-style)
    if (typeof db.listManualTasks === 'function') {
      const nowDate = new Date();
      const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
      const toMin = (hhmm) => {
        const m = String(hhmm || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
      };
      const taskRes = db.listManualTasks({ date: todayStr, limit: 120 });
      const todayTasks = Array.isArray(taskRes?.tasks) ? taskRes.tasks : [];
      for (const task of todayTasks) {
        if (!task || task.status === 'done' || task.status === 'cancelled') continue;
        if (task.date !== todayStr) continue;
        const startMin = toMin(task.start);
        const endMin = toMin(task.endTime);
        const customRemMin = toMin(task.reminderAt);
        const hasBefore = task.reminderMinutesBefore !== undefined && task.reminderMinutesBefore !== null && Number.isFinite(Number(task.reminderMinutesBefore));
        const remMin = customRemMin !== null
          ? customRemMin
          : (startMin !== null && hasBefore ? Math.max(0, startMin - Number(task.reminderMinutesBefore)) : null);
        if (remMin === null) continue;
        const expireMin = endMin !== null ? endMin + 15 : (startMin !== null ? startMin + Math.max(30, Number(task.durationMinutes || 30)) : remMin + 60);
        if (nowMin < remMin || nowMin > expireMin) continue;

        const minsToStart = startMin !== null ? startMin - nowMin : 0;
        const timeRange = task.start ? `${task.start}${task.endTime ? `–${task.endTime}` : ''}` : (task.reminderAt || '');
        const detailParts = [
          timeRange,
          task.location ? `📍 ${task.location}` : '',
          task.courseName || task.subject || '',
        ].filter(Boolean);
        const badge = startMin !== null
          ? (minsToStart > 0 ? `${minsToStart}m 后` : '正在进行')
          : '到点提醒';

        auto.push({
          id: `auto:task-rem:${task.id}:${todayStr}:${remMin}`,
          title: task.title,
          detail: detailParts.join(' · ') || '任务提醒时间已到',
          source: '任务提醒',
          level: minsToStart <= 5 ? 'urgent' : 'warn',
          badge,
          icon: 'alarm',
          path: '/study/tasks',
          pinned: false,
          isCustom: false,
          createdAt: nowIso,
        });

        // Fire one-shot native macOS notification within the first 5 minutes of the reminder trigger
        const fireKey = `${task.id}:${todayStr}:${remMin}`;
        if (nowMin - remMin <= 5 && !firedTaskReminderKeys.has(fireKey)) {
          firedTaskReminderKeys.add(fireKey);
          if (firedTaskReminderKeys.size > 200) firedTaskReminderKeys.clear();
          fireNativeTaskReminder(task.title, detailParts.join(' · ') || '任务提醒时间已到');
        }
      }
    }
  } catch {
    // Ignore SQLite read issues
  }

  return auto;
}

function getAlertsFeed(dataDir, nowMs = Date.now()) {
  const store = loadStore(dataDir);
  if (pruneStore(store, nowMs)) {
    try {
      saveStore(dataDir, store);
    } catch {
      // Best-effort cleanup
    }
  }

  const customAlerts = store.custom.map((item) => {
    let badge = item.pinned ? '置顶' : '';
    if (!badge && item.expiresAt) {
      const remMin = Math.max(1, Math.ceil((Date.parse(item.expiresAt) - nowMs) / 60000));
      badge = remMin >= 60 ? `${Math.floor(remMin / 60)}h` : `${remMin}m`;
    }
    return {
      id: item.id,
      title: item.title,
      detail: item.detail || '',
      source: item.source || '自定义提醒',
      level: VALID_LEVELS.has(item.level) ? item.level : 'info',
      badge,
      icon: item.level === 'urgent' ? 'notifications_active' : item.level === 'warn' ? 'campaign' : 'push_pin',
      path: item.path || '/dashboard',
      pinned: Boolean(item.pinned),
      isCustom: true,
      createdAt: item.createdAt || new Date(nowMs).toISOString(),
      expiresAt: item.expiresAt || null,
    };
  });

  const allAuto = buildAutoAlerts(dataDir, nowMs);
  const excludedMap = store.excluded && typeof store.excluded === 'object' ? store.excluded : {};
  const autoAlerts = allAuto.filter((item) => !store.dismissed[item.id] && !excludedMap[item.id]);

  const combined = [...customAlerts, ...autoAlerts].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const lwDiff = (LEVEL_WEIGHT[b.level] || 1) - (LEVEL_WEIGHT[a.level] || 1);
    if (lwDiff !== 0) return lwDiff;
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  const urgentCount = combined.filter((a) => a.level === 'urgent').length;
  const warnCount = combined.filter((a) => a.level === 'warn').length;
  const excludedItems = Object.values(excludedMap)
    .filter((item) => item && typeof item === 'object' && item.id)
    .sort((a, b) => String(b.excludedAt || '').localeCompare(String(a.excludedAt || '')));

  return {
    alerts: combined,
    urgentCount,
    warnCount,
    totalCount: combined.length,
    customCount: customAlerts.length,
    excludedItems,
    excludedCount: excludedItems.length,
    dismissedCount: Object.keys(store.dismissed).length + excludedItems.length,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function handleAlertsApi(request, response, url, options = {}) {
  const dataDir = options.dataDir || process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) {
    sendJson(response, 500, { error: '桌面数据目录未初始化。' });
    return true;
  }

  if (request.method === 'GET') {
    const result = getAlertsFeed(dataDir);
    sendJson(response, 200, { result });
    return true;
  }

  if (request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const action = String(body.action || 'list');
        const nowMs = Date.now();
        const store = loadStore(dataDir);
        pruneStore(store, nowMs);

        if (action === 'push') {
          const title = cleanText(body.title, 120);
          if (!title) {
            return sendJson(response, 400, { error: '请输入提醒标题。' });
          }
          const detail = cleanText(body.detail, 240);
          const source = cleanText(body.source, 36) || '自定义提醒';
          const level = VALID_LEVELS.has(body.level) ? body.level : 'info';
          const pinned = Boolean(body.pinned);
          const ttlRaw = Number(body.ttlMinutes);
          let expiresAt = null;
          if (!pinned) {
            const ttlMinutes = Number.isFinite(ttlRaw) && ttlRaw > 0
              ? Math.min(7 * 24 * 60, Math.max(5, Math.round(ttlRaw)))
              : 180; // Default 3 hours
            expiresAt = new Date(nowMs + ttlMinutes * 60000).toISOString();
          }
          const alertRecord = {
            id: `custom:${crypto.randomUUID().slice(0, 12)}`,
            title,
            detail,
            source,
            level,
            pinned,
            path: safePath(body.path) || '/dashboard',
            createdAt: new Date(nowMs).toISOString(),
            expiresAt,
          };
          store.custom.unshift(alertRecord);
          if (store.custom.length > MAX_CUSTOM_ALERTS) {
            store.custom.length = MAX_CUSTOM_ALERTS;
          }
          saveStore(dataDir, store);
          return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs), created: alertRecord });
        }

        if (action === 'dismiss') {
          const id = cleanText(body.id, 200);
          if (!id) {
            return sendJson(response, 400, { error: '缺少要排除的提醒 ID。' });
          }
          const before = store.custom.length;
          store.custom = store.custom.filter((item) => item.id !== id);
          if (store.custom.length === before) {
            const snoozeRaw = Number(body.snoozeMinutes);
            const isTemporarySnooze = body.permanent === false && Number.isFinite(snoozeRaw) && snoozeRaw > 0;
            if (isTemporarySnooze) {
              const snoozeMinutes = Math.min(7 * 24 * 60, Math.max(10, Math.round(snoozeRaw)));
              store.dismissed[id] = new Date(nowMs + snoozeMinutes * 60000).toISOString();
            } else {
              // Default: permanently exclude auto alerts (e.g. overdue/unimportant SEIUE homework) until explicitly restored
              const liveAuto = buildAutoAlerts(dataDir, nowMs).find((a) => a.id === id);
              store.excluded = store.excluded && typeof store.excluded === 'object' ? store.excluded : {};
              store.excluded[id] = {
                id,
                title: cleanText(body.title, 160) || liveAuto?.title || id,
                detail: cleanText(body.detail, 240) || liveAuto?.detail || '',
                source: cleanText(body.source, 48) || liveAuto?.source || '自动提醒',
                badge: cleanText(body.badge, 32) || liveAuto?.badge || '',
                excludedAt: new Date(nowMs).toISOString(),
              };
              delete store.dismissed[id];
            }
          }
          saveStore(dataDir, store);
          return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs) });
        }

        if (action === 'restore') {
          const id = cleanText(body.id, 200);
          if (!id) {
            return sendJson(response, 400, { error: '缺少要恢复的提醒 ID。' });
          }
          if (store.excluded && typeof store.excluded === 'object') {
            delete store.excluded[id];
          }
          if (store.dismissed && typeof store.dismissed === 'object') {
            delete store.dismissed[id];
          }
          saveStore(dataDir, store);
          return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs) });
        }

        if (action === 'toggle-pin') {
          const id = cleanText(body.id, 200);
          const item = store.custom.find((c) => c.id === id);
          if (!item) {
            return sendJson(response, 404, { error: '未找到该自定义提醒。' });
          }
          item.pinned = !item.pinned;
          if (item.pinned) {
            item.expiresAt = null;
          } else if (!item.expiresAt) {
            item.expiresAt = new Date(nowMs + 180 * 60000).toISOString();
          }
          saveStore(dataDir, store);
          return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs) });
        }

        if (action === 'clear-dismissed') {
          store.dismissed = {};
          store.excluded = {};
          saveStore(dataDir, store);
          return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs) });
        }

        if (action === 'clear-custom') {
          store.custom = [];
          saveStore(dataDir, store);
          return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs) });
        }

        return sendJson(response, 200, { result: getAlertsFeed(dataDir, nowMs) });
      } catch (err) {
        return sendJson(response, 400, { error: err instanceof Error ? err.message : '提醒操作失败。' });
      }
    })();
    return true;
  }

  sendJson(response, 405, { error: 'Method Not Allowed' });
  return true;
}

module.exports = {
  getAlertsFeed,
  handleAlertsApi,
};
