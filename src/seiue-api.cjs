'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { openFocusDb } = require('./focus-db.cjs');
const { openLearningDb, localDateKey } = require('./learning-db.cjs');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');

const SEIUE_API_BASE = 'https://api.seiue.com';
const SEIUE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_SNAPSHOTS = 24;
const SEIUE_AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const SEIUE_SLOT_CHANGE_RETENTION_DAYS = 14;

const SUBJECT_PALETTE = [
  '#3b82f6', // Blue
  '#10b981', // Emerald
  '#8b5cf6', // Violet
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#f97316', // Orange
  '#6366f1', // Indigo
  '#14b8a6', // Teal
  '#ef4444', // Red
];

const DEFAULT_EXEMPT_SUBJECTS = new Set([
  'cs',
  'computer science',
  '体育',
  'pe',
  '美术',
  'art',
  '班会',
]);

class SeiueApiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'SeiueApiError';
    this.status = status;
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

function readJsonBody(request, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new SeiueApiError('请求体过大。', 413));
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
        reject(new SeiueApiError('无效的 JSON 请求。', 400));
      }
    });
    request.on('error', reject);
  });
}

function safeId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
}

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function text(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function pickId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return text(value, 200);
}

function extractDraftText(raw) {
  const source = text(raw, 4000);
  if (!source) return '';
  if (source.startsWith('{')) {
    try {
      const parsed = JSON.parse(source);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.blocks)) {
        return parsed.blocks
          .map((block) => (block && typeof block === 'object' && typeof block.text === 'string' ? block.text.trim() : ''))
          .filter(Boolean)
          .join('\n')
          .slice(0, 1000);
      }
    } catch {
      // Fallback to raw text
    }
  }
  return source.slice(0, 1000);
}

function normalizeSchoolSite(raw) {
  try {
    const url = new URL(String(raw || '').trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || !host.endsWith('.seiue.com') || host === 'api.seiue.com') return null;
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

function parseSeiueHelperBundle(raw) {
  let parsed;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  const obj = record(parsed);
  if (!obj || obj.version !== 1 || obj.role !== 'student') return null;
  const token = text(obj.token, 4001);
  const reflectionId = pickId(obj.reflectionId);
  const schoolId = pickId(obj.schoolId);
  const schoolSite = normalizeSchoolSite(obj.schoolSite);
  if (!token || token.length < 16 || token.length > 4000 || !safeId(reflectionId) || !safeId(schoolId) || !schoolSite) {
    return null;
  }
  return { version: 1, role: 'student', token, reflectionId, schoolId, schoolSite };
}

function parseSeiueDateTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms + 8 * 3600 * 1000);
    if (Number.isNaN(d.getTime())) return null;
    const date = d.toISOString().slice(0, 10);
    const time = d.toISOString().slice(11, 16);
    return { date, time, iso: `${date} ${time}`, epoch: ms };
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const wallMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::(\d{2}))?)?/);
  if (!wallMatch) return null;
  const date = wallMatch[1];
  const time = wallMatch[2] || '00:00';
  const sec = wallMatch[3] || '00';
  const epoch = Date.parse(`${date}T${time}:${sec}+08:00`);
  if (!Number.isFinite(epoch)) return null;
  return { date, time, iso: `${date} ${time}`, epoch };
}

function mondayUtc(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

function plusDaysUtc(date, days) {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function ymdUtc(date) {
  return date.toISOString().slice(0, 10);
}

function currentMondayYmd(now = new Date()) {
  const shanghai = new Date(now.getTime() + 8 * 3600 * 1000);
  return ymdUtc(mondayUtc(shanghai));
}

function weekRange(dateValue) {
  const parsed = parseSeiueDateTime(`${dateValue} 12:00:00`);
  if (!parsed) throw new SeiueApiError('所选周日期无效。', 400);
  const startDate = mondayUtc(new Date(parsed.epoch + 8 * 3600 * 1000));
  const endDate = plusDaysUtc(startDate, 6);
  return {
    week: ymdUtc(startDate),
    weekEnd: ymdUtc(endDate),
    start: `${ymdUtc(startDate)} 00:00:00`,
    end: `${ymdUtc(endDate)} 23:59:59`,
  };
}

function extractTeacherNames(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((p) => (typeof p === 'string' ? text(p, 80) : text(record(p)?.name ?? record(p)?.real_name, 80)))
      .filter(Boolean)
      .join('、');
  }
  const obj = record(raw);
  if (obj) return text(obj.name ?? obj.real_name, 120);
  return text(raw, 120);
}

function normalizeSeiueLessons(rawItems) {
  if (!Array.isArray(rawItems)) throw new SeiueApiError('SEIUE 课程列表格式无效。', 502);
  const lessons = [];
  for (let i = 0; i < rawItems.length; i++) {
    const item = record(rawItems[i]);
    if (!item) continue;
    const custom = record(item.custom) || {};
    const startParsed = parseSeiueDateTime(item.start_time ?? item.startTime ?? item.start);
    const endParsed = parseSeiueDateTime(item.end_time ?? item.endTime ?? item.end);
    if (!startParsed || !endParsed) continue;
    const subjectObj = record(item.subject);
    const subject =
      text(subjectObj?.name, 160) ||
      text(custom.lesson_name, 160) ||
      text(item.subject, 160) ||
      text(item.title, 160);
    const title = text(item.title, 200) || subject;
    if (!subject && !title) continue;
    const id =
      pickId(custom.id) ||
      pickId(item.id) ||
      `${startParsed.date}-${startParsed.time}-${subject || title}-${i}`;
    const location =
      text(item.address, 160) ||
      text(record(item.address)?.name, 160) ||
      text(custom.address, 160) ||
      text(item.location, 160) ||
      undefined;
    const teacher =
      extractTeacherNames(item.initiators) ||
      extractTeacherNames(custom.teachers ?? custom.teacher ?? item.teacher) ||
      undefined;
    const adjustment =
      text(custom.adjustment_status, 120) ||
      text(item.adjustment_status, 120) ||
      undefined;
    const originalSubject =
      text(custom.origin_lesson_name ?? custom.original_lesson_name, 160) ||
      text(record(custom.origin_subject)?.name ?? custom.origin_subject ?? item.origin_subject ?? item.original_subject, 160) ||
      undefined;
    const originalTeacher =
      extractTeacherNames(custom.origin_initiators ?? custom.origin_teachers ?? custom.origin_teacher ?? item.origin_teacher ?? item.original_teacher) ||
      undefined;
    const originalRoom =
      text(record(custom.origin_address)?.name ?? custom.origin_address ?? custom.original_address ?? item.origin_address ?? item.original_room, 160) ||
      undefined;
    const description =
      extractDraftText(item.remark ?? item.description ?? custom.remark) || undefined;

    lessons.push({
      id,
      title: title || subject,
      subject: subject || title,
      date: startParsed.date,
      start: startParsed.time,
      end: endParsed.time,
      location,
      teacher,
      adjustment,
      originalSubject,
      originalTeacher,
      originalRoom,
      description,
    });
  }
  lessons.sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`));
  return lessons;
}

function normalizeSeiueTodos(pages) {
  if (!Array.isArray(pages)) throw new SeiueApiError('SEIUE 待办列表格式无效。', 502);
  const todos = [];
  const seen = new Set();
  for (const page of pages) {
    if (!Array.isArray(page)) continue;
    for (const rawItem of page) {
      const item = record(rawItem);
      if (!item) continue;
      const type = text(item.type, 120);
      const domain = text(item.domain, 120);
      const status = text(item.status, 60) || 'pending';
      const related = record(item.related) || {};
      const id = pickId(item.id) || pickId(related.id);
      if (!id || seen.has(id)) continue;

      if (type === 'seiue.task_submit_todo' || domain === 'task') {
        const labels = record(related.labels) || {};
        const labelType = text(labels.type, 120);
        const assignmentType =
          labelType === 'seiue.class_homework_task'
            ? '课程作业'
            : labelType === 'seiue.class_document_task'
              ? '课程资料'
              : text(labels.name, 80) || '作业/资料';
        const title = text(item.title, 240) || text(related.title, 240) || assignmentType;
        const deadlineParsed = parseSeiueDateTime(related.expired_at ?? item.expired_at ?? item.deadline);
        const createdParsed = parseSeiueDateTime(item.created_at ?? related.created_at);
        const group = record(related.group);
        const creator = record(related.creator);
        const description = extractDraftText(related.content ?? item.description) || undefined;
        seen.add(id);
        todos.push({
          id,
          kind: 'assignment',
          title,
          status,
          assignmentType,
          deadline: deadlineParsed?.iso,
          createdAt: createdParsed?.iso,
          courseName: text(group?.name, 160) || undefined,
          creatorName: text(creator?.name, 120) || undefined,
          description,
        });
      } else if (type === 'seiue.scms.election.student' || domain === 'election') {
        const title = text(item.title, 240) || text(related.title, 240) || '选课任务';
        const deadlineParsed = parseSeiueDateTime(related.end_at ?? item.expired_at ?? item.deadline);
        const createdParsed = parseSeiueDateTime(item.created_at ?? related.created_at);
        const description = extractDraftText(related.description ?? related.content ?? item.description) || undefined;
        seen.add(id);
        todos.push({
          id,
          kind: 'election',
          title,
          status,
          deadline: deadlineParsed?.iso,
          createdAt: createdParsed?.iso,
          description,
        });
      }
    }
  }
  todos.sort((a, b) => (a.deadline || '9999-99-99').localeCompare(b.deadline || '9999-99-99'));
  return todos;
}

function normalizeSeiueCalendar(rawItems) {
  if (!Array.isArray(rawItems)) throw new SeiueApiError('SEIUE 校历格式无效。', 502);
  const events = [];
  for (let i = 0; i < rawItems.length; i++) {
    const item = record(rawItems[i]);
    if (!item) continue;
    const title = text(item.title ?? item.name, 240);
    const startParsed = parseSeiueDateTime(item.start_at ?? item.start_time ?? item.date ?? item.start_date);
    if (!title || !startParsed) continue;
    const endParsed = parseSeiueDateTime(item.end_at ?? item.end_time ?? item.end_date);
    const endDate = endParsed && endParsed.date !== startParsed.date ? endParsed.date : undefined;
    events.push({
      id: pickId(item.id) || `cal-${startParsed.date}-${i}`,
      title,
      date: startParsed.date,
      endDate,
      description: extractDraftText(item.description ?? item.remark) || undefined,
    });
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  return events;
}

// --- Local AES-256-GCM Key & Store ---

function getOrCreateDeviceKey(dataDir) {
  if (!dataDir) throw new SeiueApiError('桌面数据目录未初始化。', 500);
  ensurePrivateDirSync(dataDir);
  const keyPath = path.join(dataDir, 'seiue-device.key');
  try {
    const existing = fs.readFileSync(keyPath, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(existing)) {
      return Buffer.from(existing, 'hex');
    }
  } catch {
    // Generate new key below
  }
  const key = crypto.randomBytes(32);
  atomicWriteFileSync(keyPath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

function encryptLocalSecret(plainText, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptLocalSecret(payload, key) {
  if (typeof payload !== 'string' || !payload.startsWith('v1:')) return null;
  const parts = payload.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function defaultPrimaryTimetable() {
  return {
    source: 'auto',
    accountId: '',
    baselineWeek: '',
    label: '自动多周推断（防单周代课污染）',
    locked: false,
    lockedAt: '',
  };
}

function normalizePrimaryTimetable(raw) {
  const def = defaultPrimaryTimetable();
  if (!raw || typeof raw !== 'object') return def;
  const allowed = new Set(['auto', 'seiue-week', 'manual', 'schedule', 'import', 'preset']);
  const source = allowed.has(String(raw.source || '')) ? String(raw.source) : 'auto';
  const locked = source === 'auto' ? false : Boolean(raw.locked ?? true);
  const baselineWeek = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.baselineWeek || '')) ? String(raw.baselineWeek) : '';
  const defaultLabels = {
    auto: '自动多周推断（防单周代课污染）',
    'seiue-week': baselineWeek ? `SEIUE 基准周 (${baselineWeek})` : 'SEIUE 指定基准周',
    manual: '手动编辑课表（已锁定为主要课表）',
    schedule: '日程模块课表（已锁定为主要课表）',
    import: '导入课表（已锁定为主要课表）',
    preset: '内置默认周课表（已锁定为主要课表）',
  };
  return {
    source,
    accountId: text(raw.accountId, 120),
    baselineWeek,
    label: text(raw.label, 120) || defaultLabels[source] || def.label,
    locked,
    lockedAt: text(raw.lockedAt, 64),
  };
}

function getStorePath(dataDir) {
  return path.join(dataDir, 'seiue-store.json');
}

function loadStore(dataDir) {
  const file = getStorePath(dataDir);
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      version: 1,
      accounts: Array.isArray(parsed?.accounts) ? parsed.accounts : [],
      snapshots: parsed?.snapshots && typeof parsed.snapshots === 'object' ? parsed.snapshots : {},
      slotChanges: parsed?.slotChanges && typeof parsed.slotChanges === 'object' ? parsed.slotChanges : {},
      primaryTimetable: normalizePrimaryTimetable(parsed?.primaryTimetable),
    };
  } catch {
    return { version: 1, accounts: [], snapshots: {}, slotChanges: {}, primaryTimetable: defaultPrimaryTimetable() };
  }
}

function saveStore(dataDir, store) {
  ensurePrivateDirSync(dataDir);
  const file = getStorePath(dataDir);
  const snapshotEntries = Object.entries(store.snapshots || {});
  if (snapshotEntries.length > MAX_CACHED_SNAPSHOTS) {
    snapshotEntries.sort((a, b) => String(b[1]?.syncedAt || '').localeCompare(String(a[1]?.syncedAt || '')));
    store.snapshots = Object.fromEntries(snapshotEntries.slice(0, MAX_CACHED_SNAPSHOTS));
  }
  const cutoffMs = Date.now() - SEIUE_SLOT_CHANGE_RETENTION_DAYS * 86400 * 1000;
  const prunedChanges = {};
  for (const [key, item] of Object.entries(store.slotChanges || {})) {
    if (!item || typeof item !== 'object') continue;
    const dateMs = item.date ? Date.parse(`${item.date}T12:00:00Z`) : Date.parse(item.detectedAt || '');
    if (!Number.isFinite(dateMs) || dateMs >= cutoffMs) {
      prunedChanges[key] = item;
    }
  }
  store.slotChanges = prunedChanges;
  atomicWriteFileSync(file, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function toAccountView(account, snapshots = {}) {
  const expiresMs = Date.parse(account.expiresAt || '');
  const hasToken = Boolean(account.encryptedCredentials) && Number.isFinite(expiresMs) && expiresMs > Date.now();
  const cachedWeeks = Object.keys(snapshots)
    .filter((key) => key.startsWith(`${account.id}:`))
    .map((key) => key.slice(account.id.length + 1))
    .sort()
    .reverse();
  return {
    id: account.id,
    displayName: account.displayName,
    schoolSite: account.schoolSite,
    schoolId: account.schoolId,
    reflectionId: account.reflectionId,
    role: 'student',
    expiresAt: account.expiresAt,
    expired: !hasToken,
    cachedWeeks,
    updatedAt: account.updatedAt,
  };
}

// --- Upstream SEIUE HTTP Client ---

function extractArray(body, resource) {
  if (Array.isArray(body)) return body;
  const obj = record(body);
  if (obj) {
    if (Array.isArray(obj.data)) return obj.data;
    const nested = record(obj.data);
    if (nested && Array.isArray(nested.data)) return nested.data;
  }
  throw new SeiueApiError(`SEIUE ${resource}列表格式无法识别。`, 502);
}

function readPageCount(headers, body) {
  const obj = record(body);
  const meta = record(obj?.meta);
  const raw =
    headers?.get?.('X-Pagination-Last-Page') ??
    headers?.get?.('X-Pagination-Page-Count') ??
    (meta?.last_page === undefined ? null : String(meta.last_page));
  if (raw === null) return 1;
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new SeiueApiError('SEIUE 分页信息无效。', 502);
  }
  return count;
}

async function seiueGetJson(credentials, apiPath, fetchImpl = globalThis.fetch) {
  if (!apiPath.startsWith('/') || apiPath.startsWith('//')) {
    throw new SeiueApiError('无效的 SEIUE 接口路径。', 400);
  }
  const resource = apiPath.includes('/todos?')
    ? '待办'
    : apiPath.startsWith('/scms/schcal/') || apiPath.startsWith('/chalk/system/semesters?')
      ? '校历'
      : '课程';
  let response;
  try {
    response = await fetchImpl(`${SEIUE_API_BASE}${apiPath}`, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: `Bearer ${credentials.token}`,
        'X-Reflection-Id': credentials.reflectionId,
        'X-Role': 'student',
        'X-School-Id': credentials.schoolId,
        Accept: 'application/json',
      },
    });
  } catch {
    throw new SeiueApiError(`SEIUE ${resource}请求超时或当前离线，已保留本地缓存快照。`, 502);
  }
  if (!response.ok) {
    if (response.status === 401) {
      throw new SeiueApiError('SEIUE Token 已失效或过期，请重新粘贴连接信息或 Token。', 401);
    }
    if (response.status === 403) {
      throw new SeiueApiError(`SEIUE ${resource}接口拒绝访问，请检查学生角色、学校和账号权限。`, 403);
    }
    throw new SeiueApiError(`SEIUE ${resource}接口暂时无法读取（HTTP ${response.status}）。`, 502);
  }
  try {
    return { body: await response.json(), headers: response.headers };
  } catch {
    throw new SeiueApiError(`SEIUE ${resource}接口返回了无法识别的数据格式。`, 502);
  }
}

async function verifySeiueToken(credentials, now = new Date(), fetchImpl = globalThis.fetch) {
  if (
    credentials.role !== 'student' ||
    !safeId(credentials.reflectionId) ||
    !safeId(credentials.schoolId) ||
    typeof credentials.token !== 'string' ||
    credentials.token.length < 16 ||
    credentials.token.length > 4000
  ) {
    throw new SeiueApiError('请提供学生角色、有效的 Reflection ID、School ID 和 Token。', 400);
  }
  const range = weekRange(currentMondayYmd(now));
  const personalPath = `/chalk/calendar/personals/${encodeURIComponent(credentials.reflectionId)}/events?start_time=${encodeURIComponent(range.start)}&end_time=${encodeURIComponent(range.end)}&expand=address,initiators`;
  await seiueGetJson(credentials, personalPath, fetchImpl);
}

async function fetchSeiueSnapshot(credentials, weekDate, fetchImpl = globalThis.fetch) {
  if (Date.parse(credentials.expiresAt) <= Date.now()) {
    throw new SeiueApiError('SEIUE Token 已超过 24 小时有效期，请重新粘贴连接信息或 Token。', 401);
  }
  const range = weekRange(weekDate);
  const personalPath = `/chalk/calendar/personals/${encodeURIComponent(credentials.reflectionId)}/events?start_time=${encodeURIComponent(range.start)}&end_time=${encodeURIComponent(range.end)}&expand=address,initiators`;

  const [eventsRes, firstTodosRes, semestersRes] = await Promise.all([
    seiueGetJson(credentials, personalPath, fetchImpl),
    seiueGetJson(
      credentials,
      `/chalk/todo/executors/${encodeURIComponent(credentials.reflectionId)}/todos?expand=related&paginated=1&per_page=100&page=1&sort=-created_at&status_in=pending`,
      fetchImpl,
    ),
    seiueGetJson(credentials, '/chalk/system/semesters?expand=is_current&paginated=0&sort=-start_at', fetchImpl).catch(
      (err) => {
        if (err instanceof SeiueApiError && err.status === 401) throw err;
        return null;
      },
    ),
  ]);

  let calendarEvents = [];
  if (semestersRes) {
    try {
      const currentSemester = extractArray(semestersRes.body, '校历')
        .map(record)
        .find((semester) => semester?.is_current === true);
      const semesterId = currentSemester ? pickId(currentSemester.id) : '';
      if (semesterId && safeId(semesterId)) {
        const calendarRes = await seiueGetJson(
          credentials,
          `/scms/schcal/events?semester_id=${encodeURIComponent(semesterId)}`,
          fetchImpl,
        );
        calendarEvents = normalizeSeiueCalendar(extractArray(calendarRes.body, '校历'));
      }
    } catch (err) {
      if (err instanceof SeiueApiError && err.status === 401) throw err;
      calendarEvents = [];
    }
  }

  const todoPages = [extractArray(firstTodosRes.body, '待办')];
  const totalPages = readPageCount(firstTodosRes.headers, firstTodosRes.body);
  for (let page = 2; page <= totalPages; page++) {
    const pageRes = await seiueGetJson(
      credentials,
      `/chalk/todo/executors/${encodeURIComponent(credentials.reflectionId)}/todos?expand=related&paginated=1&per_page=100&page=${page}&sort=-created_at&status_in=pending`,
      fetchImpl,
    );
    todoPages.push(extractArray(pageRes.body, '待办'));
  }

  const lessons = normalizeSeiueLessons(extractArray(eventsRes.body, '课程'));
  const todos = normalizeSeiueTodos(todoPages).filter((todo) => todo.status === 'pending');

  return {
    week: range.week,
    lessons,
    todos,
    calendar: calendarEvents,
    syncedAt: new Date().toISOString(),
  };
}

// --- Timetable Conversion & Focus DB Sync ---

function pickSubjectColor(subject) {
  let hash = 0;
  const s = String(subject || '').trim().toLowerCase();
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return SUBJECT_PALETTE[hash % SUBJECT_PALETTE.length];
}

function convertSeiueLessonsToTimetableEntries(lessons, existingEntries = []) {
  if (!Array.isArray(lessons) || lessons.length === 0) return [];
  const existingExempt = new Set(
    (Array.isArray(existingEntries) ? existingEntries : [])
      .filter((e) => e && e.focusPolicy === 'exempt')
      .map((e) => String(e.subject || '').trim().toLowerCase()),
  );
  const existingColors = new Map();
  const existingBySlot = new Map();
  for (const e of Array.isArray(existingEntries) ? existingEntries : []) {
    if (e && e.subject && typeof e.color === 'string' && /^#[0-9a-f]{6}$/i.test(e.color)) {
      existingColors.set(String(e.subject).trim().toLowerCase(), e.color);
    }
    if (e && e.startTime) {
      existingBySlot.set(`${e.dayOfWeek}|${e.startTime}|${e.endTime || ''}`, e);
    }
  }

  const seen = new Set();
  const entries = [];
  for (const lesson of lessons) {
    if (!lesson || typeof lesson !== 'object') continue;
    const startTime = text(lesson.start || lesson.startTime, 10);
    const endTime = text(lesson.end || lesson.endTime, 10);
    let dayOfWeek = Number.isInteger(lesson.dayOfWeek) ? lesson.dayOfWeek : -1;
    if (dayOfWeek < 0 || dayOfWeek > 6) {
      const dateStr = text(lesson.date, 20);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
      const dt = new Date(`${dateStr}T12:00:00Z`);
      if (Number.isNaN(dt.getTime())) continue;
      dayOfWeek = dt.getUTCDay(); // 0=Sun..6=Sat
    }
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(startTime) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime)) continue;
    if (startTime >= endTime) continue;

    const existingSlot = existingBySlot.get(`${dayOfWeek}|${startTime}|${endTime}`) || null;
    const hasAdj = Boolean(lesson.adjustment);
    // Never pollute the base weekly timetable with temporary adjusted/substitute values when original values exist.
    const subject = text(
      lesson.originalSubject || (hasAdj && existingSlot?.subject ? existingSlot.subject : lesson.subject || lesson.title),
      160,
    );
    if (!subject) continue;
    const room = text(
      lesson.originalRoom || (hasAdj && existingSlot?.room ? existingSlot.room : lesson.location || lesson.room),
      120,
    );
    const teacher = text(
      lesson.originalTeacher || (hasAdj && existingSlot?.teacher ? existingSlot.teacher : lesson.teacher),
      120,
    );

    const dedupeKey = `${dayOfWeek}|${startTime}|${endTime}|${subject.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const lower = subject.toLowerCase();
    const isExempt =
      existingExempt.has(lower) ||
      DEFAULT_EXEMPT_SUBJECTS.has(lower) ||
      /\b(cs|pe|art)\b/i.test(subject);

    entries.push({
      dayOfWeek,
      startTime,
      endTime,
      subject,
      room,
      teacher,
      color: existingColors.get(lower) || pickSubjectColor(subject),
      category: 'class',
      focusPolicy: isExempt ? 'exempt' : 'auto',
      notes: 'synced-from-seiue',
    });
  }
  entries.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  return entries;
}

function buildCanonicalBaselineLessons(store, accountId, fallbackLessons = []) {
  const prefix = accountId ? `${accountId}:` : '';
  const snapPairs = Object.entries(store?.snapshots || {})
    .filter(([key, snap]) => (!prefix || key.startsWith(prefix)) && Array.isArray(snap?.lessons) && snap.lessons.length > 0)
    .map(([key, snap]) => ({ week: snap.week || (prefix ? key.slice(prefix.length) : key), lessons: snap.lessons }))
    .sort((a, b) => String(b.week || '').localeCompare(String(a.week || ''))); // newest first for tie-breaking

  const allLessonGroups = snapPairs.length > 0
    ? snapPairs
    : [{ week: currentMondayYmd(), lessons: Array.isArray(fallbackLessons) ? fallbackLessons : [] }];
  const slotBuckets = new Map();

  for (let weekRank = 0; weekRank < allLessonGroups.length; weekRank++) {
    const group = allLessonGroups[weekRank];
    const seenInWeek = new Set();
    for (const lesson of group.lessons) {
      if (!lesson || typeof lesson !== 'object') continue;
      const dateStr = text(lesson.date, 20);
      const start = text(lesson.start, 10);
      const end = text(lesson.end, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !start || !end) continue;
      const dt = new Date(`${dateStr}T12:00:00Z`);
      if (Number.isNaN(dt.getTime())) continue;
      const dow = dt.getUTCDay();
      const slotKey = `${dow}|${start}|${end}`;
      if (seenInWeek.has(slotKey)) continue;
      seenInWeek.add(slotKey);

      if (!slotBuckets.has(slotKey)) {
        slotBuckets.set(slotKey, {
          dayOfWeek: dow,
          start,
          end,
          subjects: new Map(),
          teachers: new Map(),
          rooms: new Map(),
        });
      }
      const bucket = slotBuckets.get(slotKey);
      const isAdj = Boolean(lesson.adjustment);
      const subj = text(lesson.originalSubject || lesson.subject || lesson.title, 160);
      const tchr = text(lesson.originalTeacher || lesson.teacher, 120);
      const rm = text(lesson.originalRoom || lesson.location, 120);

      const addVote = (map, val, hasExplicitOrig) => {
        if (!val) return;
        const norm = normalizeCompare(val);
        const weight = hasExplicitOrig || !isAdj ? 2 : 1;
        const existing = map.get(norm);
        if (existing) {
          existing.weight += weight;
          if (weekRank < existing.bestRank) {
            existing.bestRank = weekRank;
            existing.value = val;
          }
        } else {
          map.set(norm, { value: val, weight, bestRank: weekRank });
        }
      };

      addVote(bucket.subjects, subj, Boolean(lesson.originalSubject));
      addVote(bucket.teachers, tchr, Boolean(lesson.originalTeacher));
      addVote(bucket.rooms, rm, Boolean(lesson.originalRoom));
    }
  }

  const pickWinner = (map) => {
    let best = null;
    for (const item of map.values()) {
      if (!best || item.weight > best.weight || (item.weight === best.weight && item.bestRank < best.bestRank)) {
        best = item;
      }
    }
    return best ? best.value : '';
  };

  const canonical = [];
  for (const bucket of slotBuckets.values()) {
    const subject = pickWinner(bucket.subjects);
    if (!subject) continue;
    canonical.push({
      dayOfWeek: bucket.dayOfWeek,
      start: bucket.start,
      end: bucket.end,
      subject,
      teacher: pickWinner(bucket.teachers),
      location: pickWinner(bucket.rooms),
    });
  }
  canonical.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.start.localeCompare(b.start));
  return canonical;
}

function getDecryptedCredentials(dataDir, account) {
  if (!account?.encryptedCredentials) return null;
  const key = getOrCreateDeviceKey(dataDir);
  const raw = decryptLocalSecret(account.encryptedCredentials, key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.token !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeCompare(value) {
  return text(value, 160).toLowerCase().replace(/\s+/g, ' ');
}

function classifyLessonChange(lesson, prevLesson, baselineSlot) {
  if (!lesson || typeof lesson !== 'object') return null;
  const curSubject = text(lesson.subject || lesson.title, 160);
  const curTeacher = text(lesson.teacher, 120);
  const curRoom = text(lesson.location, 160);
  const rawAdj = text(lesson.adjustment, 120);

  // Compare against the authoritative Primary/Baseline Timetable first (never let last week's substitute override it).
  const origSubject = text(lesson.originalSubject || baselineSlot?.subject || (!baselineSlot ? prevLesson?.subject : ''), 160);
  const origTeacher = text(lesson.originalTeacher || baselineSlot?.teacher || (!baselineSlot ? prevLesson?.teacher : ''), 120);
  const origRoom = text(lesson.originalRoom || baselineSlot?.room || (!baselineSlot ? prevLesson?.location : ''), 160);

  const subjectChanged = Boolean(origSubject && curSubject && normalizeCompare(origSubject) !== normalizeCompare(curSubject));
  const teacherChanged = Boolean(origTeacher && curTeacher && normalizeCompare(origTeacher) !== normalizeCompare(curTeacher));
  const roomChanged = Boolean(origRoom && curRoom && normalizeCompare(origRoom) !== normalizeCompare(curRoom));

  const parts = [];
  if (subjectChanged) parts.push(`换课：${origSubject} → ${curSubject}`);
  if (teacherChanged) parts.push(`换老师：${origTeacher} → ${curTeacher}`);
  if (roomChanged) parts.push(`换教室：${origRoom} → ${curRoom}`);

  if (parts.length > 0) {
    let kind = 'adjust';
    let label = '调课';
    if (subjectChanged) {
      kind = 'swap';
      label = '换课';
    } else if (teacherChanged) {
      kind = 'teacher';
      label = '换老师';
    } else if (roomChanged) {
      kind = 'room';
      label = '换教室';
    }
    return {
      changeKind: kind,
      changeLabel: label,
      changeSummary: parts.join(' · '),
      originalSubject: subjectChanged ? origSubject : '',
      originalTeacher: teacherChanged ? origTeacher : '',
      originalRoom: roomChanged ? origRoom : '',
    };
  }

  if (rawAdj) {
    const lowerAdj = rawAdj.toLowerCase();
    let kind = 'adjust';
    let label = '调课';
    if (/老师|教师|代课|teacher|sub/i.test(lowerAdj)) {
      kind = 'teacher';
      label = '换老师';
    } else if (/教室|地点|场地|room|location/i.test(lowerAdj)) {
      kind = 'room';
      label = '换教室';
    } else if (/换课|调课|对调|swap/i.test(lowerAdj)) {
      kind = 'swap';
      label = '换课';
    }
    return {
      changeKind: kind,
      changeLabel: label,
      changeSummary: `${label}：${rawAdj}`,
      originalSubject: '',
      originalTeacher: '',
      originalRoom: '',
    };
  }

  return null;
}

function applyLessonOverridesToFocusDb(db, changes, entries) {
  if (!db || !Array.isArray(changes) || changes.length === 0) return 0;
  const list = Array.isArray(entries) ? entries : db.listTimetable();
  const exactMap = new Map();
  const startMap = new Map();
  for (const e of list) {
    if (!e || !e.id) continue;
    exactMap.set(`${e.dayOfWeek}|${e.startTime}|${e.endTime}`, e);
    if (!startMap.has(`${e.dayOfWeek}|${e.startTime}`)) {
      startMap.set(`${e.dayOfWeek}|${e.startTime}`, e);
    }
  }
  let applied = 0;
  for (const ch of changes) {
    if (!ch || !ch.date || !ch.start) continue;
    const dt = new Date(`${ch.date}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) continue;
    const dow = dt.getUTCDay();
    const target =
      exactMap.get(`${dow}|${ch.start}|${ch.end}`) ||
      startMap.get(`${dow}|${ch.start}`);
    if (!target) continue;
    db.setOverride({
      dateYmd: ch.date,
      entryId: target.id,
      subject: ch.subject || target.subject,
      room: ch.location || target.room || '',
      teacher: ch.teacher || target.teacher || '',
      changeKind: ch.changeKind || 'adjust',
      changeLabel: ch.changeLabel || '调课',
      changeSummary: ch.changeSummary || '',
      originalSubject: ch.originalSubject || '',
      originalTeacher: ch.originalTeacher || '',
      originalRoom: ch.originalRoom || '',
      canceled: false,
    });
    applied += 1;
  }
  return applied;
}

function detectAndApplySeiueChanges(dataDir, store, accountId, newSnapshot, prevSnapshot) {
  const lessons = Array.isArray(newSnapshot?.lessons) ? newSnapshot.lessons : [];
  if (!lessons.length) return { changes: [], autoUpdatedTimetable: false, overrideCount: 0 };

  const db = openFocusDb(dataDir);
  const existingEntries = db.listTimetable();
  const primaryCfg = normalizePrimaryTimetable(store.primaryTimetable);
  const isCurrentWeek = newSnapshot.week === currentMondayYmd();
  const isSeiueManaged =
    existingEntries.length === 0 ||
    existingEntries.some((e) => typeof e?.notes === 'string' && /seiue/i.test(e.notes));

  // Step 1: Resolve authoritative baseline entries BEFORE classifying changes.
  // - If the user locked a Primary Timetable, NEVER overwrite timetable_entries.
  // - In auto mode, build a multi-week majority baseline so a single substitute week never pollutes the base schedule.
  let activeEntries = existingEntries;
  let autoUpdatedTimetable = false;
  if (!primaryCfg.locked && isCurrentWeek && isSeiueManaged) {
    const canonicalLessons = buildCanonicalBaselineLessons(store, accountId, lessons);
    const converted = convertSeiueLessonsToTimetableEntries(canonicalLessons, existingEntries);
    if (converted.length > 0) {
      activeEntries = db.replaceTimetable(converted);
      autoUpdatedTimetable = true;
    }
  }

  const prevBySlot = new Map();
  for (const pl of Array.isArray(prevSnapshot?.lessons) ? prevSnapshot.lessons : []) {
    if (pl && pl.date && pl.start) {
      prevBySlot.set(`${pl.date}|${pl.start}|${pl.end || ''}`, pl);
    }
  }
  const baselineBySlot = new Map();
  const baselineByStart = new Map();
  for (const e of activeEntries) {
    if (e && e.startTime) {
      baselineBySlot.set(`${e.dayOfWeek}|${e.startTime}|${e.endTime || ''}`, e);
      if (!baselineByStart.has(`${e.dayOfWeek}|${e.startTime}`)) {
        baselineByStart.set(`${e.dayOfWeek}|${e.startTime}`, e);
      }
    }
  }

  store.slotChanges = store.slotChanges && typeof store.slotChanges === 'object' ? store.slotChanges : {};
  const detected = [];
  const nowIso = new Date().toISOString();

  for (const lesson of lessons) {
    if (!lesson || !lesson.date || !lesson.start) continue;
    const dt = new Date(`${lesson.date}T12:00:00Z`);
    const dow = Number.isNaN(dt.getTime()) ? -1 : dt.getUTCDay();
    const slotKey = `${lesson.date}|${lesson.start}|${lesson.end || ''}`;
    const prevLesson = prevBySlot.get(slotKey) || null;
    const baselineSlot =
      dow >= 0
        ? baselineBySlot.get(`${dow}|${lesson.start}|${lesson.end || ''}`) ||
          baselineByStart.get(`${dow}|${lesson.start}`) ||
          null
        : null;
    const meta = classifyLessonChange(lesson, prevLesson, baselineSlot);
    const changeStoreKey = `${accountId}:${slotKey}`;
    if (meta) {
      const recordItem = {
        id: lesson.id || slotKey,
        accountId,
        date: lesson.date,
        start: lesson.start,
        end: lesson.end || '',
        subject: lesson.subject || lesson.title || '',
        location: lesson.location || '',
        teacher: lesson.teacher || '',
        adjustment: lesson.adjustment || '',
        ...meta,
        detectedAt: nowIso,
      };
      store.slotChanges[changeStoreKey] = recordItem;
      detected.push(recordItem);
    } else {
      // Matches the Primary Timetable: actively clear any stale false-positive change or override.
      if (store.slotChanges[changeStoreKey]) {
        delete store.slotChanges[changeStoreKey];
      }
      if (baselineSlot?.id) {
        db.clearOverride(lesson.date, baselineSlot.id);
      }
    }
  }

  const overrideCount = applyLessonOverridesToFocusDb(db, detected, activeEntries);
  return { changes: detected, autoUpdatedTimetable, overrideCount };
}

function commitSeiueSnapshot(dataDir, store, accountId, weekKey, snapshot) {
  const cacheKey = `${accountId}:${weekKey}`;
  const prevSnapshot = store.snapshots[cacheKey] || null;
  store.snapshots[cacheKey] = snapshot;
  let changeReport = { changes: [], autoUpdatedTimetable: false, overrideCount: 0 };
  try {
    changeReport = detectAndApplySeiueChanges(dataDir, store, accountId, snapshot, prevSnapshot);
  } catch {
    // Keep snapshot persistence resilient even if Focus DB is unavailable.
  }
  saveStore(dataDir, store);
  return changeReport;
}

function getPrimaryTimetableMeta(dataDir) {
  const store = loadStore(dataDir);
  const primaryAccount = store.accounts[0] || null;
  const cachedWeeks = primaryAccount
    ? Object.keys(store.snapshots || {})
        .filter((k) => k.startsWith(`${primaryAccount.id}:`))
        .map((k) => k.slice(primaryAccount.id.length + 1))
        .sort()
        .reverse()
    : [];
  return {
    primaryTimetable: normalizePrimaryTimetable(store.primaryTimetable),
    cachedWeeks,
    primaryAccountId: primaryAccount?.id || '',
    seiueConnected: Boolean(primaryAccount),
  };
}

async function setPrimaryTimetable(dataDir, options = {}, fetchImpl = globalThis.fetch) {
  const db = openFocusDb(dataDir);
  const store = loadStore(dataDir);
  const source = String(options.source || 'manual').trim();
  const allowed = new Set(['auto', 'seiue-week', 'manual', 'schedule', 'import', 'preset']);
  if (!allowed.has(source)) {
    throw new SeiueApiError(`不支持的主要课表类型：${source}`, 400);
  }
  const account = options.accountId
    ? store.accounts.find((a) => a.id === options.accountId)
    : store.accounts[0] || null;
  const nowIso = new Date().toISOString();
  let entries = db.listTimetable();
  let baselineWeek = '';

  if (source === 'seiue-week') {
    let lessons = Array.isArray(options.lessons) && options.lessons.length > 0 ? options.lessons : null;
    const targetWeek = options.week || options.baselineWeek || currentMondayYmd();
    const range = weekRange(targetWeek);
    baselineWeek = range.week;

    if (!lessons) {
      if (!account) {
        throw new SeiueApiError('尚未连接 SEIUE 账号，无法将 SEIUE 周课表设为主要课表。', 400);
      }
      const cacheKey = `${account.id}:${baselineWeek}`;
      const cached = store.snapshots[cacheKey];
      if (cached && Array.isArray(cached.lessons) && cached.lessons.length > 0) {
        lessons = cached.lessons;
      } else {
        const creds = getDecryptedCredentials(dataDir, account);
        if (!creds || Date.parse(creds.expiresAt) <= Date.now()) {
          throw new SeiueApiError(`本地尚未缓存 ${baselineWeek} 这一周的 SEIUE 课表，且 Token 已过期。`, 401);
        }
        const snap = await fetchSeiueSnapshot(creds, baselineWeek, fetchImpl);
        store.snapshots[cacheKey] = snap;
        lessons = snap.lessons;
      }
    }
    const converted = convertSeiueLessonsToTimetableEntries(lessons, entries);
    if (converted.length === 0) {
      throw new SeiueApiError(`所选周（${baselineWeek}）没有有效课程，无法设为主要课表。`, 400);
    }
    entries = db.replaceTimetable(converted);
    store.primaryTimetable = normalizePrimaryTimetable({
      source: 'seiue-week',
      accountId: account?.id || '',
      baselineWeek,
      label: text(options.label, 120) || `SEIUE 基准周 (${baselineWeek})`,
      locked: true,
      lockedAt: nowIso,
    });
  } else if (source === 'auto') {
    store.primaryTimetable = defaultPrimaryTimetable();
    if (account) {
      const canonicalLessons = buildCanonicalBaselineLessons(store, account.id, []);
      const converted = convertSeiueLessonsToTimetableEntries(canonicalLessons, entries);
      if (converted.length > 0) {
        entries = db.replaceTimetable(converted);
      }
    }
  } else {
    if (entries.length === 0 && !options.allowEmpty) {
      throw new SeiueApiError('当前课表为空，请先添加或导入课程后再设为主要课表。', 400);
    }
    store.primaryTimetable = normalizePrimaryTimetable({
      source,
      accountId: '',
      baselineWeek: '',
      label: text(options.label, 120),
      locked: true,
      lockedAt: nowIso,
    });
  }

  // Clear stale slotChanges & overrides so the newly chosen Primary Timetable takes effect cleanly.
  store.slotChanges = {};
  if (typeof db.clearAllOverrides === 'function') {
    db.clearAllOverrides();
  } else {
    db.clearOverride();
  }

  // Re-evaluate the current week's cached SEIUE snapshot (if any) against the new Primary Timetable.
  const thisWeek = currentMondayYmd();
  if (account) {
    const curSnap = store.snapshots[`${account.id}:${thisWeek}`];
    if (curSnap && Array.isArray(curSnap.lessons) && curSnap.lessons.length > 0) {
      detectAndApplySeiueChanges(dataDir, store, account.id, curSnap, null);
    }
  }
  saveStore(dataDir, store);

  const meta = getPrimaryTimetableMeta(dataDir);
  return {
    primaryTimetable: meta.primaryTimetable,
    cachedWeeks: meta.cachedWeeks,
    importedCount: entries.length,
    entries: db.listTimetable(),
    live: db.getLiveTimetableStatus(),
  };
}

function confirmLessonAsBaseline(dataDir, options = {}) {
  const db = openFocusDb(dataDir);
  const store = loadStore(dataDir);
  const entries = db.listTimetable();
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(options.dateYmd || ''))
    ? String(options.dateYmd)
    : localDateKey();
  const derivedDow = (() => {
    if (Number.isInteger(Number(options.dayOfWeek)) && Number(options.dayOfWeek) >= 0 && Number(options.dayOfWeek) <= 6) {
      return Number(options.dayOfWeek);
    }
    const [y, m, d] = cleanDate.split('-').map(Number);
    return new Date(y, m - 1, d, 12).getDay();
  })();
  const entryId = text(options.entryId, 96);
  const startTime = text(options.startTime, 16);
  let target = entryId ? entries.find((e) => e.id === entryId) : null;
  if (!target && startTime) {
    target = entries.find((e) => e.dayOfWeek === derivedDow && e.startTime === startTime) || null;
  }
  if (!target && entryId) {
    // Fallback: locate via today's live timetable snapshot if entryId was an override/synthetic ID
    const live = db.getLiveTimetableStatus(new Date(`${cleanDate}T12:00:00`));
    const matchedLive = (live.todayLessons || []).find((l) => l.id === entryId);
    if (matchedLive?.startTime) {
      target = entries.find((e) => e.dayOfWeek === derivedDow && e.startTime === matchedLive.startTime) || null;
    }
  }
  if (!target) {
    throw new SeiueApiError('未找到对应的基础课表节次。', 404);
  }
  const nextSubject = text(options.subject, 120) || target.subject;
  const nextTeacher = options.teacher !== undefined ? text(options.teacher, 80) : target.teacher;
  const nextRoom = options.room !== undefined ? text(options.room, 80) : target.room;

  const updated = db.upsertTimetableEntry({
    ...target,
    subject: nextSubject,
    teacher: nextTeacher,
    room: nextRoom,
  });
  db.clearOverride(cleanDate, target.id);
  if (entryId && entryId !== target.id) {
    db.clearOverride(cleanDate, entryId);
  }

  for (const [key, item] of Object.entries(store.slotChanges || {})) {
    if (!item || typeof item !== 'object') continue;
    if (
      (item.date === cleanDate && (item.start === target.startTime || (startTime && item.start === startTime))) ||
      (entryId && (key === entryId || item.entryId === entryId))
    ) {
      delete store.slotChanges[key];
    }
  }
  saveStore(dataDir, store);

  return {
    entry: updated,
    entries: db.listTimetable(),
    live: db.getLiveTimetableStatus(),
    primaryTimetable: normalizePrimaryTimetable(store.primaryTimetable),
  };
}

async function syncSeiueToTimetable(dataDir, options = {}, fetchImpl = globalThis.fetch) {
  if (options.setAsPrimary) {
    const res = await setPrimaryTimetable(
      dataDir,
      {
        source: 'seiue-week',
        accountId: options.accountId,
        week: options.week,
        lessons: options.lessons,
      },
      fetchImpl,
    );
    return { ...res, usedCache: false, week: res.primaryTimetable.baselineWeek || options.week || currentMondayYmd() };
  }

  const db = openFocusDb(dataDir);
  let lessons = Array.isArray(options.lessons) ? options.lessons : null;
  let usedCache = false;
  let targetWeek = options.week || currentMondayYmd();
  let matchedAccountId = options.accountId || '';

  const store = loadStore(dataDir);
  const primaryCfg = normalizePrimaryTimetable(store.primaryTimetable);
  if (!lessons || lessons.length === 0) {
    const account = options.accountId
      ? store.accounts.find((a) => a.id === options.accountId)
      : store.accounts[0];
    if (!account) {
      throw new SeiueApiError('尚未连接 SEIUE 账号，请先在「设置 → 连接与同步」页面完成连接。', 400);
    }
    matchedAccountId = account.id;
    const range = weekRange(targetWeek);
    targetWeek = range.week;
    const cacheKey = `${account.id}:${targetWeek}`;
    const creds = getDecryptedCredentials(dataDir, account);
    if (creds && Date.parse(creds.expiresAt) > Date.now()) {
      try {
        const snap = await fetchSeiueSnapshot(creds, targetWeek, fetchImpl);
        commitSeiueSnapshot(dataDir, store, account.id, targetWeek, snap);
        lessons = snap.lessons;
      } catch (err) {
        if (err instanceof SeiueApiError && err.status === 401) {
          account.encryptedCredentials = '';
          account.updatedAt = new Date().toISOString();
          saveStore(dataDir, store);
        }
        const cached = store.snapshots[cacheKey];
        if (cached && Array.isArray(cached.lessons) && cached.lessons.length > 0) {
          lessons = cached.lessons;
          usedCache = true;
        } else {
          throw err;
        }
      }
    } else {
      const cached = store.snapshots[cacheKey];
      if (cached && Array.isArray(cached.lessons) && cached.lessons.length > 0) {
        lessons = cached.lessons;
        usedCache = true;
      } else {
        throw new SeiueApiError('SEIUE Token 已过期且本周无本地缓存，请先在「设置 → 连接与同步」更新 Token。', 401);
      }
    }
  } else if (!matchedAccountId && store.accounts[0]) {
    matchedAccountId = store.accounts[0].id;
  }

  // If the user has locked a Primary Timetable, do NOT overwrite timetable_entries; only recompute overrides.
  if (primaryCfg.locked && !options.forceReplace && db.listTimetable().length > 0) {
    if (matchedAccountId && Array.isArray(lessons) && lessons.length > 0) {
      detectAndApplySeiueChanges(dataDir, store, matchedAccountId, { week: targetWeek, lessons }, null);
      saveStore(dataDir, store);
    }
    const entries = db.listTimetable();
    return {
      importedCount: entries.length,
      entries,
      live: db.getLiveTimetableStatus(),
      usedCache,
      week: targetWeek,
      keptPrimaryLocked: true,
      primaryTimetable: primaryCfg,
    };
  }

  const baselineLessons = matchedAccountId
    ? buildCanonicalBaselineLessons(store, matchedAccountId, lessons)
    : lessons;
  const converted = convertSeiueLessonsToTimetableEntries(baselineLessons, db.listTimetable());
  if (converted.length === 0) {
    throw new SeiueApiError('所选周在 SEIUE 中没有可同步的有效课程，已保留原有课表。', 400);
  }
  const entries = db.replaceTimetable(converted);
  if (matchedAccountId) {
    const prefix = `${matchedAccountId}:`;
    const activeChanges = Object.entries(store.slotChanges || {})
      .filter(([k]) => k.startsWith(prefix))
      .map(([, v]) => v);
    if (activeChanges.length > 0) {
      applyLessonOverridesToFocusDb(db, activeChanges, entries);
    }
  }
  return {
    importedCount: entries.length,
    entries,
    live: db.getLiveTimetableStatus(),
    usedCache,
    week: targetWeek,
    primaryTimetable: primaryCfg,
  };
}

// --- Summary & Todo-to-Task Sync ---

function getLatestSnapshotForAccount(store, accountId, preferredWeek) {
  if (!accountId || !store?.snapshots) return null;
  if (preferredWeek) {
    const direct = store.snapshots[`${accountId}:${preferredWeek}`];
    if (direct) return direct;
  }
  const prefix = `${accountId}:`;
  const matches = Object.entries(store.snapshots)
    .filter(([k]) => k.startsWith(prefix))
    .map(([, v]) => v)
    .filter(Boolean);
  if (matches.length === 0) return null;
  matches.sort((a, b) => String(b.syncedAt || '').localeCompare(String(a.syncedAt || '')));
  return matches[0];
}

function listImportedSeiueTodoIds(dataDir) {
  try {
    const learningDb = openLearningDb(dataDir);
    const { tasks } = learningDb.listManualTasks({ limit: 400 });
    const ids = [];
    for (const t of tasks || []) {
      if (typeof t?.id === 'string' && t.id.startsWith('seiue-todo-')) {
        ids.push(t.id.slice('seiue-todo-'.length));
      }
    }
    return ids;
  } catch {
    return [];
  }
}

function getSeiueSummary(dataDir, options = {}) {
  const store = loadStore(dataDir);
  const accounts = store.accounts.map((a) => toAccountView(a, store.snapshots));
  const primary = options.accountId
    ? store.accounts.find((a) => a.id === options.accountId) || store.accounts[0]
    : store.accounts[0];
  const importedTodoIds = listImportedSeiueTodoIds(dataDir);
  const primaryTimetable = normalizePrimaryTimetable(store.primaryTimetable);
  if (!primary) {
    return {
      connected: false,
      accountCount: 0,
      accounts: [],
      primaryAccount: null,
      primaryTimetable,
      importedTodoIds,
      urgentTodos: [],
      overdueCount: 0,
      dueTodayCount: 0,
      dueWithin3DaysCount: 0,
      unimportedTodoCount: 0,
      pendingTodoCount: 0,
      todayLessonCount: 0,
      todayCompletedCount: 0,
      weekLessonCount: 0,
      currentLesson: null,
      nextLesson: null,
      adjustments: [],
      upcomingCalendar: [],
      syncedAt: '',
      syncedAgoMinutes: null,
      cachedWeeksCount: 0,
      week: currentMondayYmd(),
      tokenExpiringSoon: false,
      expiresInMinutes: null,
    };
  }

  const primaryView = toAccountView(primary, store.snapshots);
  const thisWeek = currentMondayYmd();
  const snap = getLatestSnapshotForAccount(store, primary.id, thisWeek);
  const nowMs = Date.now();
  const todayStr = localDateKey(new Date(nowMs));
  const expiresMs = Date.parse(primary.expiresAt || '');
  const expiresInMinutes = Number.isFinite(expiresMs) ? Math.floor((expiresMs - nowMs) / 60000) : null;
  const tokenExpiringSoon = primaryView.expired || (expiresInMinutes !== null && expiresInMinutes <= 180);
  const syncedMs = snap?.syncedAt ? Date.parse(snap.syncedAt) : Number.NaN;
  const syncedAgoMinutes = Number.isFinite(syncedMs) ? Math.max(0, Math.floor((nowMs - syncedMs) / 60000)) : null;

  const lessons = Array.isArray(snap?.lessons) ? snap.lessons : [];
  const todayLessons = lessons.filter((l) => l && l.date === todayStr);
  const todayLessonCount = todayLessons.length;

  let currentLesson = null;
  let nextLesson = null;
  let todayCompletedCount = 0;

  const slotChanges = store.slotChanges && typeof store.slotChanges === 'object' ? store.slotChanges : {};
  const lookupSlotChange = (lesson) => {
    if (!lesson || !lesson.date || !lesson.start) return null;
    return slotChanges[`${primary.id}:${lesson.date}|${lesson.start}|${lesson.end || ''}`] || null;
  };

  for (const lesson of todayLessons) {
    const startP = parseSeiueDateTime(`${lesson.date} ${lesson.start}`);
    const endP = parseSeiueDateTime(`${lesson.date} ${lesson.end}`);
    if (!startP || !endP) continue;
    const ch = lookupSlotChange(lesson);
    const changeFields = ch
      ? {
          changeKind: ch.changeKind || '',
          changeLabel: ch.changeLabel || '',
          changeSummary: ch.changeSummary || '',
          originalSubject: ch.originalSubject || '',
          originalTeacher: ch.originalTeacher || '',
          originalRoom: ch.originalRoom || '',
        }
      : {
          changeKind: '',
          changeLabel: '',
          changeSummary: '',
          originalSubject: '',
          originalTeacher: '',
          originalRoom: '',
        };
    if (nowMs >= endP.epoch) {
      todayCompletedCount += 1;
    } else if (nowMs >= startP.epoch && nowMs < endP.epoch) {
      const totalMs = Math.max(60000, endP.epoch - startP.epoch);
      currentLesson = {
        id: lesson.id,
        subject: lesson.subject || lesson.title,
        start: lesson.start,
        end: lesson.end,
        location: lesson.location || '',
        teacher: lesson.teacher || '',
        adjustment: lesson.adjustment || '',
        ...changeFields,
        remainingMin: Math.max(1, Math.ceil((endP.epoch - nowMs) / 60000)),
        progressPct: Math.min(100, Math.max(2, Math.round(((nowMs - startP.epoch) / totalMs) * 100))),
      };
    } else if (!nextLesson && nowMs < startP.epoch) {
      nextLesson = {
        id: lesson.id,
        subject: lesson.subject || lesson.title,
        start: lesson.start,
        end: lesson.end,
        location: lesson.location || '',
        teacher: lesson.teacher || '',
        adjustment: lesson.adjustment || '',
        ...changeFields,
        untilMin: Math.max(1, Math.ceil((startP.epoch - nowMs) / 60000)),
      };
    }
  }

  const adjustmentsMap = new Map();
  for (const l of lessons) {
    if (!l || !l.date || !l.start) continue;
    const ch = lookupSlotChange(l);
    if (!l.adjustment && !ch) continue;
    const key = `${l.date}|${l.start}|${l.end || ''}`;
    adjustmentsMap.set(key, {
      id: l.id,
      date: l.date,
      subject: l.subject || l.title,
      start: l.start,
      end: l.end,
      adjustment: l.adjustment || ch?.changeSummary || '',
      location: l.location || '',
      teacher: l.teacher || '',
      changeKind: ch?.changeKind || (l.adjustment ? 'adjust' : ''),
      changeLabel: ch?.changeLabel || (l.adjustment ? '调课' : ''),
      changeSummary: ch?.changeSummary || (l.adjustment ? `调课：${l.adjustment}` : ''),
      originalSubject: ch?.originalSubject || '',
      originalTeacher: ch?.originalTeacher || '',
      originalRoom: ch?.originalRoom || '',
    });
  }
  const prefix = `${primary.id}:`;
  for (const [k, ch] of Object.entries(slotChanges)) {
    if (!k.startsWith(prefix) || !ch || !ch.date || ch.date < todayStr) continue;
    const key = `${ch.date}|${ch.start}|${ch.end || ''}`;
    if (adjustmentsMap.has(key)) continue;
    adjustmentsMap.set(key, {
      id: ch.id || key,
      date: ch.date,
      subject: ch.subject || '',
      start: ch.start || '',
      end: ch.end || '',
      adjustment: ch.adjustment || ch.changeSummary || '',
      location: ch.location || '',
      teacher: ch.teacher || '',
      changeKind: ch.changeKind || 'adjust',
      changeLabel: ch.changeLabel || '调课',
      changeSummary: ch.changeSummary || '',
      originalSubject: ch.originalSubject || '',
      originalTeacher: ch.originalTeacher || '',
      originalRoom: ch.originalRoom || '',
    });
  }
  const adjustments = Array.from(adjustmentsMap.values())
    .sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`))
    .slice(0, 8);

  const calendarRaw = Array.isArray(snap?.calendar) ? snap.calendar : [];
  const todayNoonMs = Date.parse(`${todayStr}T12:00:00+08:00`);
  const upcomingCalendar = calendarRaw
    .filter((ev) => ev && ev.date && (ev.endDate ? ev.endDate >= todayStr : ev.date >= todayStr))
    .slice(0, 4)
    .map((ev) => {
      const evMs = Date.parse(`${ev.date}T12:00:00+08:00`);
      const daysUntil = Number.isFinite(evMs) && Number.isFinite(todayNoonMs)
        ? Math.max(0, Math.round((evMs - todayNoonMs) / 86400000))
        : 0;
      return {
        id: ev.id,
        title: ev.title,
        date: ev.date,
        endDate: ev.endDate || '',
        daysUntil,
      };
    });

  const pendingTodos = (Array.isArray(snap?.todos) ? snap.todos : []).filter((t) => t && t.status === 'pending');

  let overdueCount = 0;
  let dueTodayCount = 0;
  let dueWithin3DaysCount = 0;
  let unimportedTodoCount = 0;
  const importedSet = new Set(importedTodoIds);
  const enrichedTodos = pendingTodos.map((todo) => {
    const dl = todo.deadline ? parseSeiueDateTime(todo.deadline) : null;
    const diffHours = dl ? (dl.epoch - nowMs) / 3600000 : null;
    if (diffHours !== null && diffHours < 0) overdueCount += 1;
    if (dl && dl.date === todayStr && diffHours !== null && diffHours >= 0) dueTodayCount += 1;
    if (diffHours !== null && diffHours >= 0 && diffHours <= 72) dueWithin3DaysCount += 1;
    const imported = importedSet.has(String(todo.id));
    if (!imported) unimportedTodoCount += 1;
    return {
      ...todo,
      diffHours: diffHours !== null ? Math.round(diffHours * 10) / 10 : null,
      imported,
    };
  });

  const urgentTodos = enrichedTodos
    .filter((t) => t.diffHours !== null && t.diffHours <= 72)
    .slice(0, 6);

  return {
    connected: true,
    accountCount: accounts.length,
    accounts,
    primaryAccount: primaryView,
    primaryTimetable,
    importedTodoIds,
    urgentTodos: urgentTodos.length > 0 ? urgentTodos : enrichedTodos.slice(0, 4),
    overdueCount,
    dueTodayCount,
    dueWithin3DaysCount,
    unimportedTodoCount,
    pendingTodoCount: pendingTodos.length,
    todayLessonCount,
    todayCompletedCount,
    weekLessonCount: lessons.length,
    currentLesson,
    nextLesson,
    adjustments,
    upcomingCalendar,
    syncedAt: snap?.syncedAt || '',
    syncedAgoMinutes,
    cachedWeeksCount: primaryView.cachedWeeks?.length || 0,
    week: snap?.week || thisWeek,
    tokenExpiringSoon,
    expiresInMinutes,
  };
}

async function syncSeiueTodosToTasks(dataDir, options = {}, fetchImpl = globalThis.fetch) {
  let todos = Array.isArray(options.todos) ? options.todos : null;
  let usedCache = false;
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(options.targetDate || ''))
    ? String(options.targetDate)
    : localDateKey();

  if (!todos || todos.length === 0) {
    const store = loadStore(dataDir);
    const account = options.accountId
      ? store.accounts.find((a) => a.id === options.accountId)
      : store.accounts[0];
    if (!account) {
      throw new SeiueApiError('尚未连接 SEIUE 账号，请先在「设置 → 连接与同步」页面完成连接。', 400);
    }
    const targetWeek = options.week ? weekRange(options.week).week : currentMondayYmd();
    const creds = getDecryptedCredentials(dataDir, account);
    if (options.refresh !== false && creds && Date.parse(creds.expiresAt) > Date.now()) {
      try {
        const snap = await fetchSeiueSnapshot(creds, targetWeek, fetchImpl);
        commitSeiueSnapshot(dataDir, store, account.id, targetWeek, snap);
        todos = snap.todos;
      } catch (err) {
        if (err instanceof SeiueApiError && err.status === 401) {
          account.encryptedCredentials = '';
          account.updatedAt = new Date().toISOString();
          saveStore(dataDir, store);
        }
        const cached = getLatestSnapshotForAccount(store, account.id, targetWeek);
        if (cached && Array.isArray(cached.todos)) {
          todos = cached.todos;
          usedCache = true;
        } else {
          throw err;
        }
      }
    } else {
      const cached = getLatestSnapshotForAccount(store, account.id, targetWeek);
      if (cached && Array.isArray(cached.todos)) {
        todos = cached.todos;
        usedCache = true;
      } else {
        throw new SeiueApiError('SEIUE Token 已过期且暂无本地缓存待办，请先在「设置 → 连接与同步」更新 Token。', 401);
      }
    }
  }

  const filterIds = Array.isArray(options.todoIds) && options.todoIds.length > 0
    ? new Set(options.todoIds.map((id) => String(id)))
    : null;

  const candidates = (todos || []).filter((todo) => {
    if (!todo || typeof todo !== 'object' || !todo.id) return false;
    if (todo.status && todo.status !== 'pending') return false;
    if (filterIds && !filterIds.has(String(todo.id))) return false;
    return true;
  });

  if (candidates.length === 0) {
    return {
      importedCount: 0,
      skippedCount: 0,
      totalConsidered: 0,
      importedTodoIds: listImportedSeiueTodoIds(dataDir),
      usedCache,
    };
  }

  const nowMs = Date.now();
  const taskPayloads = candidates.map((todo) => {
    const dl = todo.deadline ? parseSeiueDateTime(todo.deadline) : null;
    const diffHours = dl ? (dl.epoch - nowMs) / 3600000 : null;
    const isUrgent = diffHours !== null && diffHours <= 24;
    const isSoon = diffHours !== null && diffHours <= 72;
    const scopeBucket = options.scopeBucket
      ? String(options.scopeBucket)
      : isSoon
        ? 'today'
        : 'weekly';
    const priorityTier = isUrgent ? 'must' : 'should';
    const courseName = text(todo.courseName, 80) || (todo.kind === 'election' ? 'SEIUE 选课' : 'SEIUE');
    const rawTitle = text(todo.title, 140) || 'SEIUE 待办';
    const title = todo.courseName && !rawTitle.includes(todo.courseName)
      ? `[${courseName}] ${rawTitle}`.slice(0, 160)
      : rawTitle;
    const noteLines = [
      `来源：SEIUE · ${todo.kind === 'election' ? '选课截止' : (todo.assignmentType || '课程作业')}`,
      todo.creatorName ? `布置人：${todo.creatorName}` : '',
      todo.deadline ? `SEIUE 截止：${todo.deadline}` : '',
      todo.description ? `\n${todo.description}` : '',
    ].filter(Boolean);
    return {
      id: `seiue-todo-${String(todo.id).slice(0, 100)}`,
      title,
      date: targetDate,
      scopeBucket,
      priorityTier,
      isUrgent,
      category: todo.kind === 'election' ? 'other' : 'homework',
      durationMinutes: todo.kind === 'election' ? 15 : 35,
      deadline: dl?.date || undefined,
      courseName,
      courseColor: pickSubjectColor(courseName),
      subject: courseName,
      tags: ['SEIUE', todo.kind === 'election' ? '选课' : (todo.assignmentType || '作业')],
      note: noteLines.join('\n').slice(0, 2000),
      type: 'study',
    };
  });

  const learningDb = openLearningDb(dataDir);
  let importedCount = 0;
  for (let i = 0; i < taskPayloads.length; i += 50) {
    const created = learningDb.createManualTasks(taskPayloads.slice(i, i + 50));
    importedCount += Array.isArray(created) ? created.length : 0;
  }
  const skippedCount = Math.max(0, taskPayloads.length - importedCount);
  return {
    importedCount,
    skippedCount,
    totalConsidered: taskPayloads.length,
    importedTodoIds: listImportedSeiueTodoIds(dataDir),
    usedCache,
  };
}

// --- Credential Input Parsing ---

function parseCredentialPayload(body) {
  if (body.helperBundle) {
    const bundle = parseSeiueHelperBundle(body.helperBundle);
    if (!bundle) {
      throw new SeiueApiError('无法解析 SEIUE 助手连接信息，请确认已完整复制脚本生成的 JSON。', 400);
    }
    return bundle;
  }
  const token = text(body.token, 4001);
  const reflectionId = pickId(body.reflectionId);
  const schoolId = pickId(body.schoolId);
  const schoolSite = normalizeSchoolSite(body.schoolSite);
  if (!token || token.length < 16 || token.length > 4000) {
    throw new SeiueApiError('请输入有效的 SEIUE Token（长度 16~4000 字符）。', 400);
  }
  if (!safeId(reflectionId) || !safeId(schoolId)) {
    throw new SeiueApiError('请输入有效的 Reflection ID 与 School ID。', 400);
  }
  if (!schoolSite) {
    throw new SeiueApiError('请输入以 https:// 开头且域名为 *.seiue.com 的学校网址（不可为 api.seiue.com）。', 400);
  }
  return { version: 1, role: 'student', token, reflectionId, schoolId, schoolSite };
}

// --- Main HTTP Handler ---

function handleSeiueApi(request, response, url, options = {}) {
  const dataDir = options.dataDir || process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (!dataDir) {
    sendJson(response, 500, { error: '桌面数据目录未初始化。' });
    return true;
  }

  const pathname = url.pathname;

  // 1. /api/integrations/seiue/accounts & /api/integrations/seiue/accounts/:id
  if (pathname === '/api/integrations/seiue/accounts' || pathname.startsWith('/api/integrations/seiue/accounts/')) {
    const pathId = pathname.startsWith('/api/integrations/seiue/accounts/')
      ? decodeURIComponent(pathname.slice('/api/integrations/seiue/accounts/'.length))
      : '';

    if (request.method === 'GET') {
      const store = loadStore(dataDir);
      const accounts = store.accounts.map((a) => toAccountView(a, store.snapshots));
      sendJson(response, 200, { accounts });
      return true;
    }

    if (request.method === 'DELETE') {
      const targetId = pathId || url.searchParams.get('id') || '';
      if (!targetId) {
        sendJson(response, 400, { error: '缺少要断开的账户 ID。' });
        return true;
      }
      const store = loadStore(dataDir);
      const before = store.accounts.length;
      store.accounts = store.accounts.filter((a) => a.id !== targetId);
      for (const key of Object.keys(store.snapshots)) {
        if (key.startsWith(`${targetId}:`)) delete store.snapshots[key];
      }
      for (const key of Object.keys(store.slotChanges || {})) {
        if (key.startsWith(`${targetId}:`)) delete store.slotChanges[key];
      }
      if (store.accounts.length === before) {
        sendJson(response, 404, { error: '未找到该 SEIUE 关联账户。' });
        return true;
      }
      saveStore(dataDir, store);
      sendJson(response, 200, { ok: true, accounts: store.accounts.map((a) => toAccountView(a, store.snapshots)) });
      return true;
    }

    if (request.method === 'POST' || request.method === 'PATCH') {
      void (async () => {
        try {
          const body = await readJsonBody(request);
          const store = loadStore(dataDir);
          const key = getOrCreateDeviceKey(dataDir);
          const now = new Date();
          const nowIso = now.toISOString();

          if (request.method === 'PATCH') {
            const targetId = pathId || text(body.accountId || body.id, 120);
            const account = store.accounts.find((a) => a.id === targetId);
            if (!account) {
              return sendJson(response, 404, { error: '未找到要更新的 SEIUE 账户。' });
            }
            if (body.displayName && !body.token && !body.helperBundle) {
              account.displayName = text(body.displayName, 80) || account.displayName;
              account.updatedAt = nowIso;
              saveStore(dataDir, store);
              return sendJson(response, 200, {
                account: toAccountView(account, store.snapshots),
                accounts: store.accounts.map((a) => toAccountView(a, store.snapshots)),
              });
            }
            const parsed = parseCredentialPayload({
              ...body,
              reflectionId: body.reflectionId || account.reflectionId,
              schoolId: body.schoolId || account.schoolId,
              schoolSite: body.schoolSite || account.schoolSite,
            });
            const expiresAt = new Date(now.getTime() + SEIUE_TOKEN_TTL_MS).toISOString();
            const creds = { ...parsed, expiresAt };
            if (!options.skipVerify) {
              await verifySeiueToken(creds, now, fetchImpl);
            }
            account.schoolSite = parsed.schoolSite;
            account.schoolId = parsed.schoolId;
            account.reflectionId = parsed.reflectionId;
            if (body.displayName) account.displayName = text(body.displayName, 80) || account.displayName;
            account.expiresAt = expiresAt;
            account.updatedAt = nowIso;
            account.encryptedCredentials = encryptLocalSecret(JSON.stringify(creds), key);
            saveStore(dataDir, store);
            return sendJson(response, 200, {
              account: toAccountView(account, store.snapshots),
              accounts: store.accounts.map((a) => toAccountView(a, store.snapshots)),
            });
          }

          // POST: connect new or update existing matching reflectionId+schoolId
          const parsed = parseCredentialPayload(body);
          const expiresAt = new Date(now.getTime() + SEIUE_TOKEN_TTL_MS).toISOString();
          const creds = { ...parsed, expiresAt };
          if (!options.skipVerify) {
            await verifySeiueToken(creds, now, fetchImpl);
          }

          const hostLabel = new URL(parsed.schoolSite).hostname.replace(/\.seiue\.com$/i, '');
          const displayName = text(body.displayName, 80) || `SEIUE · ${hostLabel}`;
          let account = store.accounts.find(
            (a) => a.reflectionId === parsed.reflectionId && a.schoolId === parsed.schoolId,
          );
          if (account) {
            account.displayName = displayName;
            account.schoolSite = parsed.schoolSite;
            account.expiresAt = expiresAt;
            account.updatedAt = nowIso;
            account.encryptedCredentials = encryptLocalSecret(JSON.stringify(creds), key);
          } else {
            account = {
              id: `seiue_${crypto.randomUUID().slice(0, 12)}`,
              displayName,
              schoolSite: parsed.schoolSite,
              schoolId: parsed.schoolId,
              reflectionId: parsed.reflectionId,
              role: 'student',
              expiresAt,
              createdAt: nowIso,
              updatedAt: nowIso,
              encryptedCredentials: encryptLocalSecret(JSON.stringify(creds), key),
            };
            store.accounts.unshift(account);
          }
          saveStore(dataDir, store);
          return sendJson(response, 200, {
            account: toAccountView(account, store.snapshots),
            accounts: store.accounts.map((a) => toAccountView(a, store.snapshots)),
          });
        } catch (err) {
          const status = err instanceof SeiueApiError ? err.status : 400;
          return sendJson(response, status, { error: err instanceof Error ? err.message : 'SEIUE 连接失败。' });
        }
      })();
      return true;
    }

    sendJson(response, 405, { error: 'Method Not Allowed' });
    return true;
  }

  // 2. GET /api/integrations/seiue/snapshot?accountId=...&week=...
  if (pathname === '/api/integrations/seiue/snapshot') {
    if (request.method !== 'GET') {
      sendJson(response, 405, { error: 'Method Not Allowed' });
      return true;
    }
    void (async () => {
      try {
        const store = loadStore(dataDir);
        const accountId = url.searchParams.get('accountId') || store.accounts[0]?.id || '';
        const account = store.accounts.find((a) => a.id === accountId);
        if (!account) {
          return sendJson(response, 404, { error: '未找到该 SEIUE 关联账户。' });
        }
        const weekParam = url.searchParams.get('week') || currentMondayYmd();
        const range = weekRange(weekParam);
        const cacheKey = `${account.id}:${range.week}`;
        const cachedSnapshot = store.snapshots[cacheKey] || null;

        if (url.searchParams.get('cachedOnly') === '1') {
          if (cachedSnapshot) {
            return sendJson(response, 200, { ...cachedSnapshot, cached: true });
          }
          return sendJson(response, 200, {
            week: range.week,
            lessons: [],
            todos: [],
            calendar: [],
            syncedAt: '',
            cached: true,
          });
        }

        const creds = getDecryptedCredentials(dataDir, account);
        if (!creds || Date.parse(creds.expiresAt) <= Date.now()) {
          if (account.encryptedCredentials) {
            account.encryptedCredentials = '';
            account.updatedAt = new Date().toISOString();
            saveStore(dataDir, store);
          }
          return sendJson(response, 401, {
            error: 'SEIUE Token 已过期，请重新粘贴连接信息或 Token。',
            cachedSnapshot,
          });
        }

        try {
          const snapshot = await fetchSeiueSnapshot(creds, range.week, fetchImpl);
          const changeReport = commitSeiueSnapshot(dataDir, store, account.id, range.week, snapshot);
          return sendJson(response, 200, {
            ...snapshot,
            cached: false,
            autoChanges: changeReport.changes,
            autoUpdatedTimetable: changeReport.autoUpdatedTimetable,
          });
        } catch (err) {
          if (err instanceof SeiueApiError && err.status === 401) {
            account.encryptedCredentials = '';
            account.updatedAt = new Date().toISOString();
            saveStore(dataDir, store);
          }
          const status = err instanceof SeiueApiError ? err.status : 502;
          return sendJson(response, status, {
            error: err instanceof Error ? err.message : 'SEIUE 同步失败。',
            cachedSnapshot,
          });
        }
      } catch (err) {
        const status = err instanceof SeiueApiError ? err.status : 400;
        return sendJson(response, status, { error: err instanceof Error ? err.message : 'SEIUE 快照读取失败。' });
      }
    })();
    return true;
  }

  // 3. /__desktop/v1/seiue
  if (pathname === '/__desktop/v1/seiue') {
    if (request.method === 'GET') {
      const action = url.searchParams.get('action') || 'status';
      if (action === 'summary') {
        const result = getSeiueSummary(dataDir, { accountId: url.searchParams.get('accountId') || undefined });
        sendJson(response, 200, { result });
        return true;
      }
      const store = loadStore(dataDir);
      const accounts = store.accounts.map((a) => toAccountView(a, store.snapshots));
      sendJson(response, 200, {
        result: {
          connected: accounts.length > 0,
          accountCount: accounts.length,
          accounts,
        },
      });
      return true;
    }

    if (request.method === 'POST') {
      void (async () => {
        try {
          const body = await readJsonBody(request);
          const action = String(body.action || 'status');
          if (action === 'status') {
            const store = loadStore(dataDir);
            const accounts = store.accounts.map((a) => toAccountView(a, store.snapshots));
            return sendJson(response, 200, {
              result: {
                connected: accounts.length > 0,
                accountCount: accounts.length,
                accounts,
              },
            });
          }
          if (action === 'summary') {
            const result = getSeiueSummary(dataDir, { accountId: body.accountId });
            return sendJson(response, 200, { result });
          }
          if (action === 'refresh') {
            const store = loadStore(dataDir);
            const account = body.accountId
              ? store.accounts.find((a) => a.id === body.accountId)
              : store.accounts[0];
            if (!account) {
              return sendJson(response, 404, { error: '尚未连接 SEIUE 账号。' });
            }
            const targetWeek = body.week ? weekRange(body.week).week : currentMondayYmd();
            const creds = getDecryptedCredentials(dataDir, account);
            if (!creds || Date.parse(creds.expiresAt) <= Date.now()) {
              return sendJson(response, 401, { error: 'SEIUE Token 已过期，请先前往「设置 → 连接与同步」一键续期。' });
            }
            const snap = await fetchSeiueSnapshot(creds, targetWeek, fetchImpl);
            commitSeiueSnapshot(dataDir, store, account.id, targetWeek, snap);
            return sendJson(response, 200, { result: getSeiueSummary(dataDir, { accountId: account.id }) });
          }
          if (action === 'sync-timetable') {
            const result = await syncSeiueToTimetable(
              dataDir,
              {
                accountId: body.accountId,
                week: body.week,
                lessons: body.lessons,
                setAsPrimary: Boolean(body.setAsPrimary),
                forceReplace: Boolean(body.forceReplace),
              },
              fetchImpl,
            );
            return sendJson(response, 200, { result });
          }
          if (action === 'set-primary-timetable') {
            const result = await setPrimaryTimetable(
              dataDir,
              {
                source: body.source,
                accountId: body.accountId,
                week: body.week || body.baselineWeek,
                lessons: body.lessons,
                label: body.label,
              },
              fetchImpl,
            );
            return sendJson(response, 200, { result });
          }
          if (action === 'confirm-as-baseline') {
            const result = confirmLessonAsBaseline(dataDir, body);
            return sendJson(response, 200, { result });
          }
          if (action === 'sync-tasks') {
            const result = await syncSeiueTodosToTasks(
              dataDir,
              {
                accountId: body.accountId,
                week: body.week,
                todos: body.todos,
                todoIds: body.todoIds,
                targetDate: body.targetDate,
                scopeBucket: body.scopeBucket,
                refresh: body.refresh,
              },
              fetchImpl,
            );
            return sendJson(response, 200, { result });
          }
          return sendJson(response, 400, { error: `不支持的 SEIUE 操作：${action}` });
        } catch (err) {
          const status = err instanceof SeiueApiError ? err.status : 400;
          return sendJson(response, status, { error: err instanceof Error ? err.message : 'SEIUE 操作失败。' });
        }
      })();
      return true;
    }

    sendJson(response, 405, { error: 'Method Not Allowed' });
    return true;
  }

  return false;
}

function startSeiueAutoSyncDaemon(dataDir, options = {}) {
  if (!dataDir) return { stop() {} };
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const intervalMs = Math.max(60_000, Number(options.intervalMs) || SEIUE_AUTO_SYNC_INTERVAL_MS);
  const initialDelayMs = Math.max(1000, Number(options.initialDelayMs) || 12_000);
  let stopped = false;
  let inFlight = false;
  let initialTimer = null;
  let pollTimer = null;

  async function tick() {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const store = loadStore(dataDir);
      const account = store.accounts[0];
      if (!account) return;
      const creds = getDecryptedCredentials(dataDir, account);
      if (!creds || Date.parse(creds.expiresAt) <= Date.now()) {
        companionRenewRequestedAt = Date.now();
        return;
      }
      const targetWeek = currentMondayYmd();
      const snap = await fetchSeiueSnapshot(creds, targetWeek, fetchImpl);
      commitSeiueSnapshot(dataDir, store, account.id, targetWeek, snap);
    } catch (err) {
      if (err instanceof SeiueApiError && err.status === 401) {
        companionRenewRequestedAt = Date.now();
        try {
          const store = loadStore(dataDir);
          const account = store.accounts[0];
          if (account && account.encryptedCredentials) {
            account.encryptedCredentials = '';
            account.updatedAt = new Date().toISOString();
            saveStore(dataDir, store);
          }
        } catch {
          // Ignore persistence errors during background sync.
        }
      }
    } finally {
      inFlight = false;
    }
  }

  initialTimer = setTimeout(() => { void tick(); }, initialDelayMs);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();
  pollTimer = setInterval(() => { void tick(); }, intervalMs);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();

  return {
    stop() {
      stopped = true;
      if (initialTimer) clearTimeout(initialTimer);
      if (pollTimer) clearInterval(pollTimer);
    },
  };
}

async function upsertSeiueAccountFromBridge(dataDir, payload, fetchImpl = globalThis.fetch) {
  const store = loadStore(dataDir);
  const key = getOrCreateDeviceKey(dataDir);
  const now = new Date();
  const nowIso = now.toISOString();
  const parsed = parseCredentialPayload(payload);
  const expiresAt = new Date(now.getTime() + SEIUE_TOKEN_TTL_MS).toISOString();
  const creds = { ...parsed, expiresAt };
  await verifySeiueToken(creds, now, fetchImpl);

  const hostLabel = new URL(parsed.schoolSite).hostname.replace(/\.seiue\.com$/i, '');
  const displayName = text(payload.displayName, 80) || `SEIUE · ${hostLabel}`;
  let account = store.accounts.find(
    (a) => a.reflectionId === parsed.reflectionId && a.schoolId === parsed.schoolId,
  );
  if (account) {
    account.schoolSite = parsed.schoolSite;
    account.expiresAt = expiresAt;
    account.updatedAt = nowIso;
    account.encryptedCredentials = encryptLocalSecret(JSON.stringify(creds), key);
  } else {
    account = {
      id: `seiue_${crypto.randomUUID().slice(0, 12)}`,
      displayName,
      schoolSite: parsed.schoolSite,
      schoolId: parsed.schoolId,
      reflectionId: parsed.reflectionId,
      role: 'student',
      expiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
      encryptedCredentials: encryptLocalSecret(JSON.stringify(creds), key),
    };
    store.accounts.unshift(account);
  }
  saveStore(dataDir, store);

  let syncedLessons = 0;
  let autoUpdatedTimetable = false;
  let changesCount = 0;
  let syncedAt = nowIso;
  try {
    const targetWeek = currentMondayYmd(now);
    const snap = await fetchSeiueSnapshot(creds, targetWeek, fetchImpl);
    const report = commitSeiueSnapshot(dataDir, store, account.id, targetWeek, snap);
    syncedLessons = Array.isArray(snap.lessons) ? snap.lessons.length : 0;
    autoUpdatedTimetable = Boolean(report.autoUpdatedTimetable);
    changesCount = Array.isArray(report.changes) ? report.changes.length : 0;
    syncedAt = snap.syncedAt || nowIso;
  } catch {
    // Token is already verified and saved; snapshot will retry on next poll.
  }

  return {
    account: toAccountView(account, store.snapshots),
    syncedLessons,
    autoUpdatedTimetable,
    changesCount,
    syncedAt,
  };
}

let companionRenewRequestedAt = 0;
let companionLastHeartbeatAt = 0;

function sendBridgeJson(request, response, status, data) {
  const originHeader = String(request.headers.origin || '');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (
    originHeader.startsWith('chrome-extension://') ||
    originHeader.startsWith('moz-extension://') ||
    /^https:\/\/[a-z0-9-]+\.seiue\.com$/i.test(originHeader)
  ) {
    headers['Access-Control-Allow-Origin'] = originHeader;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-JackYun-Desktop-Token, X-JackYun-Focus-Token, X-JackYun-Companion';
    headers['Access-Control-Allow-Private-Network'] = 'true';
    headers.Vary = 'Origin';
  }
  response.writeHead(status, headers);
  response.end(JSON.stringify(data));
}

function handleSeiueBridgeApi(request, response, url, options = {}) {
  const dataDir = options.dataDir || process.env.JACKYUN_DESKTOP_DATA_DIR || '';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (request.method === 'OPTIONS') {
    const originHeader = String(request.headers.origin || '');
    const headers = { 'Cache-Control': 'no-store' };
    if (
      originHeader.startsWith('chrome-extension://') ||
      originHeader.startsWith('moz-extension://') ||
      /^https:\/\/[a-z0-9-]+\.seiue\.com$/i.test(originHeader)
    ) {
      headers['Access-Control-Allow-Origin'] = originHeader;
      headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Content-Type, X-JackYun-Desktop-Token, X-JackYun-Focus-Token, X-JackYun-Companion';
      headers['Access-Control-Allow-Private-Network'] = 'true';
      headers.Vary = 'Origin';
    }
    response.writeHead(204, headers);
    response.end();
    return true;
  }

  if (!dataDir) {
    sendBridgeJson(request, response, 500, { ok: false, error: '桌面数据目录未初始化。' });
    return true;
  }

  if (url.pathname === '/__desktop/v1/seiue/request-renew') {
    if (request.method !== 'POST') {
      sendBridgeJson(request, response, 405, { ok: false, error: 'Method Not Allowed' });
      return true;
    }
    companionRenewRequestedAt = Date.now();
    const companionConnected = companionLastHeartbeatAt > 0 && Date.now() - companionLastHeartbeatAt < 5 * 60_000;
    sendBridgeJson(request, response, 200, {
      ok: true,
      renewRequestedAt: new Date(companionRenewRequestedAt).toISOString(),
      companionConnected,
      companionLastHeartbeatAt: companionLastHeartbeatAt ? new Date(companionLastHeartbeatAt).toISOString() : null,
    });
    return true;
  }

  if (url.pathname === '/__desktop/v1/seiue/bridge-status') {
    if (request.method !== 'GET') {
      sendBridgeJson(request, response, 405, { ok: false, error: 'Method Not Allowed' });
      return true;
    }
    const reqOrigin = String(request.headers.origin || '');
    if (reqOrigin.startsWith('chrome-extension://') || reqOrigin.startsWith('moz-extension://') || url.searchParams.get('source') === 'companion') {
      companionLastHeartbeatAt = Date.now();
    }
    const summary = getSeiueSummary(dataDir);
    const nowMs = Date.now();
    const hasPendingRequest = companionRenewRequestedAt > 0 && nowMs - companionRenewRequestedAt < 10 * 60_000;
    const isExpired = Boolean(summary.primaryAccount?.expired);
    const isExpiringSoon = typeof summary.expiresInMinutes === 'number' && summary.expiresInMinutes <= 120;
    const needsRenew = hasPendingRequest || !summary.connected || isExpired || isExpiringSoon;
    const renewReason = hasPendingRequest
      ? 'requested'
      : !summary.connected
        ? 'not_connected'
        : isExpired
          ? 'expired'
          : isExpiringSoon
            ? 'expiring_soon'
            : 'ok';
    const companionConnected = companionLastHeartbeatAt > 0 && nowMs - companionLastHeartbeatAt < 5 * 60_000;
    let desktopFocus = {
      active: false,
      source: 'idle',
      label: '',
      strict: false,
      remainingSec: null,
      expiresAtMs: null,
      blockedRules: [],
      allowedRules: [],
    };
    try {
      const { defaultFocusEngine } = require('./focus-engine.cjs');
      const focusStatus = defaultFocusEngine.getStatus();
      const focusDb = openFocusDb(dataDir);
      const allRules = focusDb.listRules();
      desktopFocus = {
        active: Boolean(focusStatus.active),
        source: focusStatus.source || 'idle',
        label: focusStatus.label || '',
        strict: Boolean(focusStatus.strict),
        remainingSec: focusStatus.remainingSec ?? null,
        expiresAtMs: focusStatus.expiresAtMs ?? null,
        blockedRules: allRules
          .filter((r) => r && r.enabled && (r.ruleType === 'url_block' || r.ruleType === 'title_block'))
          .map((r) => ({
            id: r.id,
            ruleType: r.ruleType,
            pattern: r.pattern,
            matchMode: r.matchMode || 'contains',
            label: r.label || r.pattern,
          })),
        allowedRules: allRules
          .filter((r) => r && r.enabled && r.ruleType === 'url_allow')
          .map((r) => ({
            id: r.id,
            ruleType: r.ruleType,
            pattern: r.pattern,
            matchMode: r.matchMode || 'contains',
            label: r.label || r.pattern,
          })),
      };
    } catch {
      // Keep default idle focus state if focus engine is unavailable
    }
    sendBridgeJson(request, response, 200, {
      ok: true,
      desktopOnline: true,
      connected: summary.connected,
      accountCount: summary.accountCount,
      primaryAccount: summary.primaryAccount
        ? {
            displayName: summary.primaryAccount.displayName,
            schoolSite: summary.primaryAccount.schoolSite,
            expiresAt: summary.primaryAccount.expiresAt,
            expired: summary.primaryAccount.expired,
          }
        : null,
      schoolSite: summary.primaryAccount?.schoolSite || 'https://chalk-c3.seiue.com/',
      expiresInMinutes: summary.expiresInMinutes,
      syncedAt: summary.syncedAt,
      todayLessonCount: summary.todayLessonCount,
      needsRenew,
      renewReason,
      renewRequestedAt: companionRenewRequestedAt ? new Date(companionRenewRequestedAt).toISOString() : null,
      companionConnected,
      companionLastHeartbeatAt: companionLastHeartbeatAt ? new Date(companionLastHeartbeatAt).toISOString() : null,
      focus: desktopFocus,
    });
    return true;
  }

  if (url.pathname === '/__desktop/v1/seiue/bridge-sync') {
    if (request.method !== 'POST') {
      sendBridgeJson(request, response, 405, { ok: false, error: 'Method Not Allowed' });
      return true;
    }
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const result = await upsertSeiueAccountFromBridge(dataDir, body, fetchImpl);
        companionRenewRequestedAt = 0;
        companionLastHeartbeatAt = Date.now();
        sendBridgeJson(request, response, 200, { ok: true, result });
      } catch (err) {
        const status = err instanceof SeiueApiError ? err.status : 400;
        sendBridgeJson(request, response, status, {
          ok: false,
          error: err instanceof Error ? err.message : 'SEIUE 插件同步失败。',
        });
      }
    })();
    return true;
  }

  return false;
}

module.exports = {
  SEIUE_API_BASE,
  SEIUE_TOKEN_TTL_MS,
  SeiueApiError,
  normalizeSchoolSite,
  parseSeiueHelperBundle,
  parseSeiueDateTime,
  weekRange,
  normalizeSeiueLessons,
  normalizeSeiueTodos,
  normalizeSeiueCalendar,
  encryptLocalSecret,
  decryptLocalSecret,
  convertSeiueLessonsToTimetableEntries,
  buildCanonicalBaselineLessons,
  getPrimaryTimetableMeta,
  setPrimaryTimetable,
  confirmLessonAsBaseline,
  verifySeiueToken,
  fetchSeiueSnapshot,
  syncSeiueToTimetable,
  getSeiueSummary,
  syncSeiueTodosToTasks,
  startSeiueAutoSyncDaemon,
  upsertSeiueAccountFromBridge,
  handleSeiueBridgeApi,
  handleSeiueApi,
};
