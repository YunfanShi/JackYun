'use strict';

const { openFocusDb } = require('./focus-db.cjs');
const { defaultPowerController } = require('./power-api.cjs');
const { openPresetWindow, emitWindowCommand } = require('./window-api.cjs');

function normalizeHost(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function matchesPattern(target, pattern, matchMode, isUrl = false) {
  if (!target || !pattern) return false;
  const t = String(target);
  const p = String(pattern).trim();
  const tLower = t.toLowerCase();
  const pLower = p.toLowerCase();

  if (matchMode === 'exact') return tLower === pLower;
  if (matchMode === 'prefix') return tLower.startsWith(pLower);
  if (matchMode === 'domain' && isUrl) {
    const host = normalizeHost(t);
    if (!host) return tLower.includes(pLower);
    const cleanP = pLower.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return host === cleanP || host.endsWith(`.${cleanP}`);
  }
  if (matchMode === 'regex') {
    try {
      return new RegExp(p, 'i').test(t);
    } catch {
      return false;
    }
  }
  return tLower.includes(pLower);
}

function evaluateAppBlock(appName, rules) {
  const clean = String(appName || '').trim();
  if (!clean) return null;
  for (const rule of rules) {
    if (!rule.enabled || rule.ruleType !== 'app_block') continue;
    if (matchesPattern(clean, rule.pattern, rule.matchMode, false)) return rule;
  }
  return null;
}

function evaluateUrlBlock(url, title, rules) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return null;
  for (const rule of rules) {
    if (!rule.enabled || rule.ruleType !== 'url_allow') continue;
    if (matchesPattern(cleanUrl, rule.pattern, rule.matchMode, true)) return null;
  }
  for (const rule of rules) {
    if (!rule.enabled || rule.ruleType !== 'url_block') continue;
    if (matchesPattern(cleanUrl, rule.pattern, rule.matchMode, true)) return rule;
  }
  const cleanTitle = String(title || '').trim();
  if (cleanTitle) {
    for (const rule of rules) {
      if (!rule.enabled || rule.ruleType !== 'title_block') continue;
      if (matchesPattern(cleanTitle, rule.pattern, rule.matchMode, false)) return rule;
    }
  }
  return null;
}

function createFocusEngine(dataDirProvider) {
  let manualSession = null;
  let activeAutoSlotId = null;
  let pollTimer = null;
  let lastBlockEvent = null;
  let lastFrontApp = '';
  let lastAppMonitorPingAt = 0;
  let lastBrowserPingAt = 0;
  const lastLogByKey = new Map();
  let keepAwakeOwnedByFocus = false;
  let suppressedScheduleKey = '';

  function getDb() {
    const dir = typeof dataDirProvider === 'function' ? dataDirProvider() : dataDirProvider;
    return openFocusDb(dir);
  }

  function computeActiveFocus(db) {
    const now = Date.now();
    const settings = db.getSettings();
    const liveTt = db.getLiveTimetableStatus(new Date(now));

    if (manualSession && manualSession.expiresAtMs && now >= manualSession.expiresAtMs) {
      db.addLog('session_end', manualSession.label, '手动专注已到期自动结束', 'ended');
      manualSession = null;
    }

    if (manualSession) {
      const remainingSec = manualSession.expiresAtMs
        ? Math.max(0, Math.ceil((manualSession.expiresAtMs - now) / 1000))
        : null;
      return {
        active: true,
        source: 'manual',
        label: manualSession.label,
        strict: Boolean(manualSession.strict || settings.strictMode),
        startedAtMs: manualSession.startedAtMs,
        expiresAtMs: manualSession.expiresAtMs,
        remainingSec,
        currentClass: liveTt.current,
        nextClass: liveTt.next,
      };
    }

    if (settings.autoScheduleEnabled && liveTt.current) {
      const cur = liveTt.current;
      const slotKey = `${liveTt.dateYmd}:${cur.id}`;
      const isExemptSubject = settings.exemptSubjects.includes(cur.subject);
      if (cur.focusPolicy !== 'exempt' && !isExemptSubject && suppressedScheduleKey !== slotKey) {
        return {
          active: true,
          source: 'schedule',
          slotId: cur.id,
          label: `${cur.subject}（${cur.startTime}–${cur.endTime}）`,
          strict: Boolean(settings.strictMode),
          remainingSec: cur.remainingSec,
          currentClass: cur,
          nextClass: liveTt.next,
        };
      }
    }

    return {
      active: false,
      source: 'idle',
      label: '',
      strict: false,
      remainingSec: null,
      currentClass: liveTt.current,
      nextClass: liveTt.next,
    };
  }

  function syncKeepAwake(active, settings) {
    if (process.platform !== 'darwin') return;
    if (active && settings.autoKeepAwake) {
      const st = defaultPowerController.status();
      if (!st.active) {
        try {
          defaultPowerController.start(0);
          keepAwakeOwnedByFocus = true;
        } catch {
          // Ignore
        }
      }
    } else if (!active && keepAwakeOwnedByFocus) {
      try {
        defaultPowerController.stop();
      } catch {
        // Ignore
      }
      keepAwakeOwnedByFocus = false;
    }
  }

  function runTick() {
    try {
      const db = getDb();
      const settings = db.getSettings();
      const state = computeActiveFocus(db);

      if (state.active && state.source === 'schedule' && activeAutoSlotId !== state.slotId) {
        activeAutoSlotId = state.slotId;
        db.addLog('schedule_auto_start', state.label, '课表联动自动开启专注管控', 'started');
        if (settings.showFloatingIslandOnFocus) {
          try {
            openPresetWindow('timetable');
          } catch {
            // Ignore
          }
        }
      } else if ((!state.active || state.source !== 'schedule') && activeAutoSlotId) {
        activeAutoSlotId = null;
        db.addLog('schedule_auto_end', '课表时段结束', '自动解除课表管控', 'ended');
      }

      syncKeepAwake(state.active, settings);
    } catch {
      // Ignore startup errors
    }
  }

  function startDaemon() {
    if (pollTimer) return;
    pollTimer = setInterval(runTick, 3000);
    if (pollTimer.unref) pollTimer.unref();
  }

  function stopDaemon() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startManualFocus({ minutes = 45, label = '深度专注', strict = false } = {}) {
    const db = getDb();
    const settings = db.getSettings();
    const durMin = Number.isFinite(Number(minutes)) ? Math.max(0, Math.min(480, Math.round(Number(minutes)))) : 45;
    const now = Date.now();
    suppressedScheduleKey = '';
    manualSession = {
      label: String(label || '深度专注').trim().slice(0, 60) || '深度专注',
      startedAtMs: now,
      expiresAtMs: durMin > 0 ? now + durMin * 60 * 1000 : null,
      strict: Boolean(strict || settings.strictMode),
    };
    db.addLog('session_start', manualSession.label, durMin > 0 ? `${durMin} 分钟手动专注` : '不限时手动专注', 'started');
    syncKeepAwake(true, settings);
    if (settings.showFloatingIslandOnFocus) {
      try {
        openPresetWindow('timetable');
      } catch {
        // Ignore
      }
    }
    return getStatus();
  }

  function stopManualFocus(force = false) {
    const db = getDb();
    const settings = db.getSettings();
    if (manualSession && manualSession.strict && !force) {
      throw new Error('严格模式已开启：如需提前结束，请使用紧急解锁确认');
    }
    if (manualSession) {
      db.addLog('session_end', manualSession.label, force ? '紧急解锁提前结束' : '手动结束专注', 'ended');
      manualSession = null;
    }
    // Also stop active schedule-triggered auto-focus for the current class slot so
    // clicking "停专注" in the Floating Island actually stops focus and persists across restarts.
    const liveTt = db.getLiveTimetableStatus(new Date());
    if (settings.autoScheduleEnabled && liveTt.current) {
      if (settings.strictMode && !force) {
        throw new Error('严格模式已开启：如需提前结束，请使用紧急解锁确认');
      }
      const cur = liveTt.current;
      suppressedScheduleKey = `${liveTt.dateYmd}:${cur.id}`;
      try {
        db.setOverride({
          dateYmd: liveTt.dateYmd,
          entryId: cur.id,
          subject: cur.subject,
          room: cur.room || '',
          focusPolicy: 'exempt',
          canceled: false,
        });
      } catch {
        // Keep in-memory suppression even if override write fails
      }
      db.addLog('session_end', `${cur.subject}（${cur.startTime}–${cur.endTime}）`, '手动停止当前课表专注', 'ended');
    }
    const next = computeActiveFocus(db);
    syncKeepAwake(next.active, settings);
    return getStatus();
  }

  function evaluateTarget({ appName, url, title = '' }) {
    const db = getDb();
    const settings = db.getSettings();
    const state = computeActiveFocus(db);
    if (!state.active) return { blocked: false, active: false };
    const rules = db.listRules();

    if (appName && !/^jackyun/i.test(String(appName).trim())) {
      const hit = evaluateAppBlock(appName, rules);
      if (hit) {
        return { blocked: true, kind: 'app', action: settings.appBlockAction, focusLabel: state.label, rule: hit };
      }
    }

    if (url) {
      const hit = evaluateUrlBlock(url, title, rules);
      if (hit) {
        return {
          blocked: true,
          kind: 'url',
          action: settings.urlBlockAction,
          focusLabel: state.label,
          rule: hit,
          redirectPath: `/float/blocked?url=${encodeURIComponent(url)}&rule=${encodeURIComponent(hit.label || hit.pattern)}&reason=${encodeURIComponent(state.label)}`,
        };
      }
    }

    return { blocked: false, active: true, focusLabel: state.label };
  }

  function enforceTarget({ appName, url, title = '' }) {
    const now = Date.now();
    if (appName) {
      lastFrontApp = String(appName).trim();
      lastAppMonitorPingAt = now;
    }
    if (url) {
      lastBrowserPingAt = now;
    }
    const db = getDb();
    const settings = db.getSettings();
    const res = evaluateTarget({ appName, url, title });
    if (!res.blocked) return { ...res, frontApp: lastFrontApp };

    const pruneLogThrottle = () => {
      if (lastLogByKey.size <= 200) return;
      for (const [k, ts] of lastLogByKey.entries()) {
        if (now - ts > 60_000) lastLogByKey.delete(k);
      }
    };

    if (res.kind === 'app' && appName) {
      const key = `app:${appName}`;
      if (now - (lastLogByKey.get(key) || 0) >= 4000) {
        lastLogByKey.set(key, now);
        pruneLogThrottle();
        db.addLog('app_blocked', appName, `${res.focusLabel} · 命中规则「${res.rule.label || res.rule.pattern}」`, settings.appBlockAction);
        lastBlockEvent = { type: 'app', target: appName, ruleLabel: res.rule.label || res.rule.pattern, focusLabel: res.focusLabel, at: now };
        try {
          if (settings.popupGuardOnBlock) {
            openPresetWindow('focus-guard', { query: `blocked=${encodeURIComponent(appName)}&kind=app` });
          }
          emitWindowCommand({ cmd: 'focus_enforce', target: appName, action: settings.appBlockAction });
        } catch {
          // Ignore
        }
      }
    } else if (res.kind === 'url' && url) {
      const key = `url:${url}`;
      if (now - (lastLogByKey.get(key) || 0) >= 4000) {
        lastLogByKey.set(key, now);
        pruneLogThrottle();
        db.addLog('url_blocked', url, `${res.focusLabel} · 命中规则「${res.rule.label || res.rule.pattern}」`, settings.urlBlockAction);
        lastBlockEvent = { type: 'url', target: url, ruleLabel: res.rule.label || res.rule.pattern, focusLabel: res.focusLabel, at: now };
      }
    }
    return res;
  }

  function checkTarget(input) {
    return enforceTarget(input);
  }

  function getStatus() {
    const db = getDb();
    const settings = db.getSettings();
    const activeState = computeActiveFocus(db);
    const todayStats = db.getTodayStats();
    const power = defaultPowerController.status();
    const now = Date.now();
    return {
      ...activeState,
      settings,
      todayStats,
      powerActive: power.active,
      lastBlockEvent,
      lastFrontApp,
      appMonitorConnected: lastAppMonitorPingAt > 0 && now - lastAppMonitorPingAt < 15_000,
      browserBridgeConnected: lastBrowserPingAt > 0 && now - lastBrowserPingAt < 60_000,
      lastBrowserPingAt,
      daemonRunning: Boolean(pollTimer),
      platform: process.platform,
    };
  }

  async function checkPermissions() {
    const now = Date.now();
    return {
      ok: process.platform === 'darwin',
      platform: process.platform,
      appMonitorConnected: lastAppMonitorPingAt > 0 && now - lastAppMonitorPingAt < 15_000,
      frontApp: lastFrontApp,
      browserBridgeConnected: lastBrowserPingAt > 0 && now - lastBrowserPingAt < 60_000,
      powerKeepAwakeAvailable: process.platform === 'darwin',
    };
  }

  function openSystemPrivacyPane(pane = 'accessibility') {
    emitWindowCommand({ cmd: 'open_system_settings', pane: String(pane || 'accessibility') });
    return { ok: true, pane: String(pane || 'accessibility') };
  }

  return {
    startDaemon,
    stopDaemon,
    startManualFocus,
    stopManualFocus,
    evaluateTarget,
    enforceTarget,
    checkTarget,
    getStatus,
    checkPermissions,
    openSystemPrivacyPane,
    runTick,
  };
}

const defaultFocusEngine = createFocusEngine(() => process.env.JACKYUN_DESKTOP_DATA_DIR || '');

module.exports = {
  createFocusEngine,
  defaultFocusEngine,
  evaluateAppBlock,
  evaluateUrlBlock,
  matchesPattern,
};
