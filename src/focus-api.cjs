'use strict';

const { openFocusDb } = require('./focus-db.cjs');
const { openLearningDb } = require('./learning-db.cjs');
const { defaultFocusEngine, evaluateAppBlock, evaluateUrlBlock } = require('./focus-engine.cjs');
const { defaultPowerController } = require('./power-api.cjs');
const {
  GITHUB_REMOTE_PRESETS,
  summarizeBlocklistPacks,
  getBlocklistPackById,
  parseExternalBlocklistText,
} = require('./focus-blocklist-packs.cjs');
const {
  getPrimaryTimetableMeta,
  setPrimaryTimetable,
  confirmLessonAsBaseline,
} = require('./seiue-api.cjs');

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function readJsonBody(request, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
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
        reject(new Error('无效的 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

function parseClassIslandProfile(rawObj) {
  // Interop converter for ClassIsland profile JSON (Subjects + TimeLayouts + ClassPlans)
  const subjects = rawObj.Subjects || rawObj.subjects || {};
  const layouts = rawObj.TimeLayouts || rawObj.timeLayouts || {};
  const plans = rawObj.ClassPlans || rawObj.classPlans || {};
  const entries = [];

  const toHHMM = (isoOrTime) => {
    const m = String(isoOrTime || '').match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : '';
  };

  for (const plan of Object.values(plans)) {
    if (!plan || typeof plan !== 'object') continue;
    const rule = plan.TimeRule || {};
    const dayOfWeek = Number(rule.WeekDay ?? plan.WeekDay ?? -1);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) continue;
    const layout = layouts[plan.TimeLayoutId] || Object.values(layouts)[0];
    const items = Array.isArray(layout?.Layouts) ? layout.Layouts : [];
    const classes = Array.isArray(plan.Classes) ? plan.Classes : [];
    let classIdx = 0;
    for (const slot of items) {
      if (Number(slot.TimeType) !== 0) continue; // 0 = class period in ClassIsland
      const cls = classes[classIdx++];
      if (!cls || !cls.SubjectId) continue;
      const subj = subjects[cls.SubjectId];
      const name = subj?.Name || subj?.Initial || String(cls.SubjectId);
      const startTime = toHHMM(slot.StartSecond || slot.StartTime);
      const endTime = toHHMM(slot.EndSecond || slot.EndTime);
      if (startTime && endTime && name) {
        entries.push({
          dayOfWeek,
          startTime,
          endTime,
          subject: name,
          category: 'class',
          focusPolicy: 'auto',
        });
      }
    }
  }
  return entries;
}

function parseScheduleTimetable(scheduleTimetable, existingEntries = []) {
  const courses = Array.isArray(scheduleTimetable?.courses) ? scheduleTimetable.courses : [];
  if (!courses.length) return [];
  const exemptSubjects = new Set(
    (Array.isArray(existingEntries) ? existingEntries : [])
      .filter((e) => e.focusPolicy === 'exempt')
      .map((e) => String(e.subject || '').trim().toLowerCase()),
  );
  const defaultExempt = new Set(['cs', 'computer science', '体育', 'pe', '美术', 'art', '班会']);
  const entries = [];
  for (const course of courses) {
    if (!course || typeof course !== 'object') continue;
    const subject = String(course.name || course.shortName || '').trim();
    if (!subject) continue;
    const color = typeof course.color === 'string' && /^#[0-9a-f]{6}$/i.test(course.color) ? course.color : '#3b82f6';
    const lower = subject.toLowerCase();
    const focusPolicy = exemptSubjects.has(lower) || defaultExempt.has(lower) ? 'exempt' : 'auto';
    const sessions = Array.isArray(course.sessions) ? course.sessions : [];
    for (const session of sessions) {
      if (!session || typeof session !== 'object') continue;
      const isoDay = Number(session.day);
      if (!Number.isInteger(isoDay) || isoDay < 1 || isoDay > 7) continue;
      const dayOfWeek = isoDay === 7 ? 0 : isoDay;
      const startTime = String(session.start || '').trim();
      const endTime = String(session.end || '').trim();
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime)) continue;
      entries.push({
        dayOfWeek,
        startTime,
        endTime,
        subject,
        room: String(session.location || '').trim(),
        teacher: String(session.teacher || '').trim(),
        color,
        category: 'class',
        focusPolicy,
        notes: 'synced-from-schedule',
      });
    }
  }
  return entries;
}

function handleTimetableApi(request, response, url) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
  const db = openFocusDb(dataDir);

  if (request.method === 'GET') {
    const format = url.searchParams.get('format');
    if (format === 'ics') {
      const ics = db.exportTimetableIcs();
      response.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'attachment; filename="jackyun-timetable.ics"',
        'Cache-Control': 'no-store',
      });
      response.end(ics);
      return;
    }
    const dayParam = url.searchParams.get('day');
    const entries = db.listTimetable(dayParam !== null ? Number(dayParam) : undefined);
    const live = db.getLiveTimetableStatus();
    const meta = getPrimaryTimetableMeta(dataDir);
    return sendJson(response, 200, { result: { entries, live, ...meta } });
  }

  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });

  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'list');
      if (action === 'list') {
        const meta = getPrimaryTimetableMeta(dataDir);
        return sendJson(response, 200, {
          result: { entries: db.listTimetable(body.dayOfWeek), live: db.getLiveTimetableStatus(), ...meta },
        });
      }
      if (action === 'live') {
        return sendJson(response, 200, { result: db.getLiveTimetableStatus() });
      }
      if (action === 'upsert') {
        const entry = db.upsertTimetableEntry(body.entry || body);
        return sendJson(response, 200, { result: { entry, entries: db.listTimetable(), live: db.getLiveTimetableStatus() } });
      }
      if (action === 'delete') {
        db.deleteTimetableEntry(body.id);
        return sendJson(response, 200, { result: { entries: db.listTimetable(), live: db.getLiveTimetableStatus() } });
      }
      if (action === 'seed-preset') {
        db.seedPresetTimetable();
        const res = await setPrimaryTimetable(dataDir, { source: 'preset', allowEmpty: true });
        return sendJson(response, 200, { result: res });
      }
      if (action === 'sync-from-schedule') {
        const ldb = openLearningDb(dataDir);
        const rawJson = ldb.exportWorkspaceJson();
        const parsedWs = rawJson ? JSON.parse(rawJson) : null;
        const scheduleTimetable = parsedWs?.timetable || null;
        const converted = parseScheduleTimetable(scheduleTimetable, db.listTimetable());
        if (converted.length === 0) {
          return sendJson(response, 400, { error: '日程（Schedule）的本地数据库中尚未检测到已导入的课表课程。请先打开一次「日程与错题」页面或导入课表。' });
        }
        db.replaceTimetable(converted);
        const res = await setPrimaryTimetable(dataDir, { source: 'schedule', allowEmpty: true });
        return sendJson(response, 200, { result: { ...res, importedCount: res.entries.length } });
      }
      if (action === 'import') {
        const format = String(body.format || 'json');
        let entriesToSave = [];
        const parsed = typeof body.data === 'string' ? JSON.parse(body.data) : body.data;
        if (format === 'classisland') {
          entriesToSave = parseClassIslandProfile(parsed || {});
          if (entriesToSave.length === 0) {
            return sendJson(response, 400, { error: '未在 ClassIsland JSON 中解析到有效课程，请确认包含 TimeLayouts 与 ClassPlans' });
          }
        } else if (format === 'schedule' || Array.isArray(parsed?.courses)) {
          entriesToSave = parseScheduleTimetable(parsed, db.listTimetable());
          if (entriesToSave.length === 0) {
            return sendJson(response, 400, { error: '未在 Schedule 课表 JSON 中解析到有效课程时段' });
          }
        } else {
          entriesToSave = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.entries) ? parsed.entries : [];
        }
        if (entriesToSave.length === 0) {
          return sendJson(response, 400, { error: '未解析到有效课程条目，已取消覆盖以保护现有课表' });
        }
        db.replaceTimetable(entriesToSave);
        const res = await setPrimaryTimetable(dataDir, { source: 'import', allowEmpty: true });
        return sendJson(response, 200, { result: { ...res, importedCount: res.entries.length } });
      }
      if (action === 'set-primary-timetable') {
        const res = await setPrimaryTimetable(dataDir, {
          source: body.source,
          accountId: body.accountId,
          week: body.week || body.baselineWeek,
          lessons: body.lessons,
          label: body.label,
        });
        return sendJson(response, 200, { result: res });
      }
      if (action === 'confirm-as-baseline') {
        const res = confirmLessonAsBaseline(dataDir, body);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'set-override') {
        const overrides = db.setOverride({
          dateYmd: body.dateYmd,
          entryId: body.entryId,
          subject: body.subject,
          room: body.room,
          focusPolicy: body.focusPolicy,
          canceled: Boolean(body.canceled),
        });
        return sendJson(response, 200, { result: { overrides, live: db.getLiveTimetableStatus() } });
      }
      if (action === 'clear-override') {
        const overrides = db.clearOverride(body.dateYmd, body.entryId);
        return sendJson(response, 200, { result: { overrides, live: db.getLiveTimetableStatus() } });
      }
      if (action === 'export-ics') {
        return sendJson(response, 200, { result: { ics: db.exportTimetableIcs() } });
      }
      return sendJson(response, 400, { error: `不支持的课表操作：${action}` });
    } catch (error) {
      return sendJson(response, 400, { error: error instanceof Error ? error.message : '课表操作失败' });
    }
  })();
}

function handleFocusApi(request, response) {
  const dataDir = process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  if (!dataDir) return sendJson(response, 500, { error: '桌面数据目录未初始化' });
  const db = openFocusDb(dataDir);

  if (request.method === 'GET') {
    return sendJson(response, 200, {
      result: {
        status: defaultFocusEngine.getStatus(),
        rules: db.listRules(),
        logs: db.listLogs(40),
      },
    });
  }

  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method Not Allowed' });

  void (async () => {
    try {
      const body = await readJsonBody(request);
      const action = String(body.action || 'status');

      if (action === 'status') {
        return sendJson(response, 200, {
          result: {
            status: defaultFocusEngine.getStatus(),
            rules: db.listRules(),
            logs: db.listLogs(40),
          },
        });
      }
      if (action === 'start') {
        const status = defaultFocusEngine.startManualFocus({
          minutes: body.minutes,
          label: body.label,
          strict: body.strict,
        });
        return sendJson(response, 200, { result: { status } });
      }
      if (action === 'stop') {
        const status = defaultFocusEngine.stopManualFocus(Boolean(body.force));
        return sendJson(response, 200, { result: { status } });
      }
      if (action === 'update-settings') {
        const settings = db.updateSettings(body.settings || body);
        return sendJson(response, 200, { result: { settings, status: defaultFocusEngine.getStatus() } });
      }
      if (action === 'upsert-rule') {
        const rule = db.upsertRule(body.rule || body);
        return sendJson(response, 200, { result: { rule, rules: db.listRules() } });
      }
      if (action === 'delete-rule') {
        db.deleteRule(body.id);
        return sendJson(response, 200, { result: { rules: db.listRules() } });
      }
      if (action === 'test-match') {
        const rules = db.listRules();
        const appMatch = body.appName ? evaluateAppBlock(body.appName, rules) : null;
        const urlMatch = body.url ? evaluateUrlBlock(body.url, body.title || '', rules) : null;
        return sendJson(response, 200, { result: { appMatch, urlMatch } });
      }
      if (action === 'check-permissions') {
        const perm = await defaultFocusEngine.checkPermissions();
        return sendJson(response, 200, { result: perm });
      }
      if (action === 'open-privacy-settings') {
        const res = defaultFocusEngine.openSystemPrivacyPane(body.pane);
        return sendJson(response, 200, { result: res });
      }
      if (action === 'toggle-power') {
        const st = defaultPowerController.status();
        const next = st.active ? defaultPowerController.stop() : defaultPowerController.start(Number(body.minutes) || 0);
        return sendJson(response, 200, { result: { power: next } });
      }
      if (action === 'logs') {
        return sendJson(response, 200, { result: { logs: db.listLogs(Number(body.limit) || 60) } });
      }
      if (action === 'list-blocklist-packs') {
        const rules = db.listRules();
        return sendJson(response, 200, {
          result: {
            packs: summarizeBlocklistPacks(rules),
            remotePresets: GITHUB_REMOTE_PRESETS,
          },
        });
      }
      if (action === 'apply-blocklist-pack') {
        const pack = getBlocklistPackById(String(body.packId || ''));
        if (!pack) return sendJson(response, 404, { error: '未找到对应的屏蔽规则包' });
        const enable = body.enable !== false;
        let applied = 0;
        if (enable) {
          for (const r of pack.rules) {
            db.upsertRule({ ...r, enabled: 1 });
            applied += 1;
          }
        } else {
          for (const r of pack.rules) {
            db.deleteRule(r.id);
            applied += 1;
          }
        }
        const rules = db.listRules();
        return sendJson(response, 200, {
          result: {
            packId: pack.id,
            enabled: enable,
            applied,
            rules,
            packs: summarizeBlocklistPacks(rules),
          },
        });
      }
      if (action === 'import-github-blocklist') {
        const rawUrl = String(body.url || '').trim();
        let rawText = String(body.text || '');
        let labelPrefix = String(body.labelPrefix || 'GitHub').trim().slice(0, 24) || 'GitHub';
        const category = String(body.category || 'entertainment').trim().slice(0, 24) || 'entertainment';
        const maxRules = Math.max(10, Math.min(500, Number(body.maxRules) || 200));

        if (rawUrl) {
          let parsedUrl;
          try {
            parsedUrl = new URL(rawUrl);
          } catch {
            return sendJson(response, 400, { error: '无效的规则链接 URL' });
          }
          if (!/^https?:$/i.test(parsedUrl.protocol)) {
            return sendJson(response, 400, { error: '仅支持 http/https 规则链接' });
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          try {
            const res = await fetch(parsedUrl.toString(), {
              headers: { 'User-Agent': 'JackYun-Desktop/0.4.6' },
              signal: controller.signal,
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            rawText = await res.text();
            if (!body.labelPrefix) {
              const seg = parsedUrl.pathname.split('/').filter(Boolean).pop() || 'GitHub';
              labelPrefix = seg.replace(/\.(?:list|yaml|yml|txt|conf)$/i, '').slice(0, 20) || 'GitHub';
            }
          } catch (err) {
            return sendJson(response, 502, {
              error: `拉取 GitHub 规则失败：${err instanceof Error ? err.message : '网络超时'}（可尝试直接粘贴规则文本）`,
            });
          } finally {
            clearTimeout(timer);
          }
        }

        if (!rawText.trim()) {
          return sendJson(response, 400, { error: '规则内容为空，请提供链接或粘贴规则文本' });
        }
        const { rules: parsedRules, skippedProtected } = parseExternalBlocklistText(rawText, {
          category,
          labelPrefix,
          maxRules,
        });
        if (parsedRules.length === 0) {
          return sendJson(response, 400, { error: '未解析到有效域名规则（支持 Clash / Surge / v2fly / AdGuard / Hosts 格式）' });
        }
        for (const r of parsedRules) {
          db.upsertRule(r);
        }
        const rules = db.listRules();
        return sendJson(response, 200, {
          result: {
            imported: parsedRules.length,
            skippedProtected,
            rules,
            packs: summarizeBlocklistPacks(rules),
          },
        });
      }
      return sendJson(response, 400, { error: `不支持的 Focus 操作：${action}` });
    } catch (error) {
      return sendJson(response, 400, { error: error instanceof Error ? error.message : 'Focus 操作失败' });
    }
  })();
}

module.exports = { handleTimetableApi, handleFocusApi, parseClassIslandProfile, parseScheduleTimetable };
