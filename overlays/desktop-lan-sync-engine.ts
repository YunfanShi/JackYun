'use client';

export interface LanOutboxItem {
  id: string;
  endpoint: string;
  payload: Record<string, unknown>;
  label: string;
  queuedAt: number;
  blocked?: string;
}

export interface LanUploadProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  speedMbps: number;
}

const OUTBOX_KEY = 'jackyun_lan_outbox_v1';
const SCHEDULE_KEY = 'jackyun_schedule_control_v1';
const MOBILE_CACHE_KEY = 'jackyun_lan_mobile_cache_v1';

export type LanLinkQuality = 'fast' | 'weak' | 'offline';

export interface LanLinkState {
  quality: LanLinkQuality;
  online: boolean;
  latencyMs: number | null;
  reconnectAttempt: number;
  nextRetrySec: number;
  sessionExpired?: boolean;
  reason?: "ready" | "unreachable" | "auth-required" | "upstream-unavailable";
}

export interface LanMobileSnapshot {
  tasks: unknown[];
  courses: unknown[];
  dueCues: unknown[];
  savedAt: number;
}

export function saveLanMobileSnapshot(snap: Omit<LanMobileSnapshot, 'savedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MOBILE_CACHE_KEY, JSON.stringify({ ...snap, savedAt: Date.now() }));
  } catch {}
}

export function readLanMobileSnapshot(): LanMobileSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MOBILE_CACHE_KEY) || 'null') as Partial<LanMobileSnapshot> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      courses: Array.isArray(parsed.courses) ? parsed.courses : [],
      dueCues: Array.isArray(parsed.dueCues) ? parsed.dueCues : [],
      savedAt: Number(parsed.savedAt || 0),
    };
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, timeoutMs: number, options: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) abort();
  const timer = window.setTimeout(abort, timeoutMs);
  try {
    return await fetch(url, { cache: 'no-store', ...options, signal: ctrl.signal });
  } finally {
    options.signal?.removeEventListener('abort', abort);
    window.clearTimeout(timer);
  }
}

export function createLanResilienceProbe(onChange: (state: LanLinkState) => void, onRecovered?: () => void) {
  let stopped = false;
  let timer: number | null = null;
  let countdownTimer: number | null = null;
  let controller: AbortController | null = null;
  let consecutiveFails = 0;
  let wasOffline = false;
  let state: LanLinkState = { quality: 'offline', online: false, latencyMs: null, reconnectAttempt: 0, nextRetrySec: 0 };
  const emit = (patch: Partial<LanLinkState>) => { state = { ...state, ...patch }; if (!stopped) onChange(state); };
  const clearTimers = () => {
    if (timer !== null) { window.clearTimeout(timer); timer = null; }
    if (countdownTimer !== null) { window.clearInterval(countdownTimer); countdownTimer = null; }
  };
  const scheduleNext = (delayMs: number) => {
    clearTimers();
    if (stopped || document.hidden) return;
    const deadline = Date.now() + delayMs;
    if (!state.online) {
      emit({ nextRetrySec: Math.ceil(delayMs / 1000) });
      countdownTimer = window.setInterval(() => emit({ nextRetrySec: Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) }), 1000);
    }
    timer = window.setTimeout(() => void probeNow(), delayMs);
  };
  const probeNow = async () => {
    if (stopped || controller || document.hidden) return;
    clearTimers();
    const active = new AbortController();
    controller = active;
    const timeout = consecutiveFails ? 7500 : 4000;
    const t0 = performance.now();
    let reason: NonNullable<LanLinkState['reason']> = 'unreachable';
    try {
      const res = await fetchWithTimeout('/__lan_client_info', timeout, { signal: active.signal });
      if (res.status === 401 || res.status === 403) reason = 'auth-required';
      else if (res.ok) {
        const j = await res.json() as { ok?: boolean; isLanClient?: boolean };
        if (j.ok && j.isLanClient) {
          reason = 'upstream-unavailable';
          const upstream = await fetchWithTimeout('/__desktop/v1/offline-pack?section=handoff', timeout, { signal: active.signal });
          if (upstream.status === 401 || upstream.status === 403) reason = 'auth-required';
          else if (upstream.ok && (upstream.headers.get('content-type') || '').includes('json')) {
            const info = await upstream.json() as { ok?: boolean };
            if (info.ok === true) reason = 'ready';
          }
        }
      } else if (res.status === 404 && !isRemoteLanOrigin()) {
        const health = await fetchWithTimeout('/api/health', timeout, { signal: active.signal });
        if (health.ok) reason = 'ready';
      }
    } catch {}
    controller = null;
    if (stopped || active.signal.aborted) return;
    if (reason === 'ready') {
      const latency = Math.max(1, Math.round(performance.now() - t0));
      const navConn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
      const quality = latency >= 350 || ['2g','slow-2g','3g'].includes(navConn?.effectiveType || '') ? 'weak' : 'fast';
      consecutiveFails = 0;
      const recovered = wasOffline;
      wasOffline = false;
      emit({ quality, online: true, latencyMs: latency, reconnectAttempt: 0, nextRetrySec: 0, reason, sessionExpired: false });
      if (recovered) onRecovered?.();
      scheduleNext(quality === 'weak' ? 14_000 : 8_000);
    } else {
      consecutiveFails += 1;
      wasOffline = true;
      emit({ quality: 'offline', online: false, latencyMs: null, reconnectAttempt: consecutiveFails, reason, sessionExpired: reason === 'auth-required' });
      scheduleNext(Math.min(30, 2 ** Math.min(5, consecutiveFails)) * 1000);
    }
  };
  const onOnline = () => void probeNow();
  const onVisible = () => {
    if (!document.hidden) void probeNow();
    else clearTimers();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  void probeNow();
  return {
    triggerNow: () => void probeNow(),
    stop: () => {
      stopped = true;
      clearTimers();
      controller?.abort();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}

export function isRemoteLanOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return Boolean(h && h !== '127.0.0.1' && h !== 'localhost');
}

function readLanOutboxStrict(): LanOutboxItem[] {
  const raw = window.localStorage.getItem(OUTBOX_KEY);
  if (raw === null) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item.id !== 'string' ||
      typeof item.endpoint !== 'string' || !item.payload || typeof item.payload !== 'object')) {
    throw new Error('离线操作队列损坏，已保留原文件，请检查存储');
  }
  return parsed;
}

export function getLanOutbox(): LanOutboxItem[] {
  if (typeof window === 'undefined') return [];
  try { return readLanOutboxStrict(); } catch { return []; }
}

function saveLanOutbox(items: LanOutboxItem[]): void {
  // Never discard an older, unacknowledged operation to make room for a new one.
  window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  window.dispatchEvent(new CustomEvent('jackyun-lan-outbox-changed', {
    detail: { count: items.length, blocked: items.filter((item) => item.blocked).length },
  }));
}

export function enqueueLanMutation(endpoint: string, payload: Record<string, unknown>, label: string): LanOutboxItem {
  const id = typeof payload.operationId === 'string' ? payload.operationId :
    `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const queue = readLanOutboxStrict();
  const existing = queue.find((item) => item.id === id);
  if (existing) return existing;
  const item: LanOutboxItem = { id, endpoint, payload: { ...payload, operationId: id }, label: label.slice(0, 60), queuedAt: Date.now() };
  // The item must be durably saved before sending; otherwise a disconnect can lose it.
  saveLanOutbox([...queue, item]);
  return item;
}

let flushingPromise: Promise<{ flushed: number; remaining: number }> | null = null;
const recentReceipts = new Map<string, unknown>();

export async function flushLanOutbox(): Promise<{ flushed: number; remaining: number }> {
  if (flushingPromise) return flushingPromise;
  flushingPromise = (async () => {
    let flushed = 0;
    const attempted = new Set<string>();
    for (;;) {
      // A corrupted queue must be kept intact, never silently rewritten as [].
      let queue: LanOutboxItem[];
      try { queue = readLanOutboxStrict(); } catch { return { flushed, remaining: -1 }; }
      const item = queue.find((entry) => !entry.blocked && !attempted.has(entry.id));
      if (!item) break;
      attempted.add(item.id);
      try {
        // Legacy queue entries also preserve the original id on every replay.
        const res = await fetchWithTimeout(item.endpoint, 12_000, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...item.payload, operationId: item.payload.operationId || item.id }),
        });
        const j = await res.json().catch(() => null) as { result?: unknown; error?: unknown } | null;
        if (res.ok && j && !j.error && Object.prototype.hasOwnProperty.call(j, 'result')) {
          // Re-read current queue: operations added during the network request must survive.
          saveLanOutbox(readLanOutboxStrict().filter((entry) => entry.id !== item.id));
          recentReceipts.set(item.id, j.result);
          if (recentReceipts.size > 100) recentReceipts.delete(recentReceipts.keys().next().value!);
          flushed++;
          continue;
        }
        if ([400, 404, 409, 413, 422].includes(res.status)) {
          const code = `HTTP ${res.status}`;
          saveLanOutbox(readLanOutboxStrict().map((entry) => entry.id === item.id ? { ...entry, blocked: code } : entry));
          // Other operations may depend on this one. Keep the conflict visible and stop this batch.
        }
        break;
      } catch { break; }
    }
    try { return { flushed, remaining: readLanOutboxStrict().length }; }
    catch { return { flushed, remaining: -1 }; }
  })().finally(() => { flushingPromise = null; });
  return flushingPromise;
}

// Explicit resolution options; never equate a 4xx with a successful write.
export function retryBlockedLanMutations(): void {
  saveLanOutbox(readLanOutboxStrict().map(({ blocked: _blocked, ...item }) => item));
  void flushLanOutbox();
}
export function discardLanMutation(id: string): void {
  saveLanOutbox(readLanOutboxStrict().filter((item) => item.id !== id));
}

export async function lanSqlMutate<T = unknown>(
  payload: Record<string, unknown>,
  label: string,
): Promise<{ ok: true; result: T; queued: false } | { ok: true; result: null; queued: true }> {
  const item = enqueueLanMutation('/__desktop/v1/sql', payload, label);
  await flushLanOutbox();
  const pending = readLanOutboxStrict().find((entry) => entry.id === item.id);
  if (pending?.blocked) throw new Error(`Mac 未接受此操作（${pending.blocked}），记录已保留供处理`);
  if (!pending && recentReceipts.has(item.id)) {
    const result = recentReceipts.get(item.id) as T;
    recentReceipts.delete(item.id);
    return { ok: true, result, queued: false };
  }
  return { ok: true, result: null, queued: true };
}

export async function hydrateLanWorkspaceNow(
  onStage?: (stage: 'connecting' | 'syncing' | 'ready' | 'offline', detail?: string) => void,
): Promise<{ ok: boolean; cueCount: number; courseCount: number }> {
  onStage?.('connecting', '正在连接 Mac 本地服务器…');
  try {
    const [sqlRes, ttRes] = await Promise.all([
      fetchWithTimeout('/__desktop/v1/sql', 15_000, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'export-json' }),
      }),
      fetchWithTimeout('/__desktop/v1/timetable', 10_000).catch(() => null),
    ]);
    onStage?.('syncing', '正在同步课表、错题与待办…');
    let stateObj: Record<string, unknown> = {};
    if (!sqlRes.ok) throw new Error('Mac 数据服务不可用');
    if (sqlRes.ok) {
      const j = (await sqlRes.json().catch(() => ({}))) as { result?: string | null };
      if (typeof j?.result === 'string' && j.result.length > 2) {
        try {
          stateObj = JSON.parse(j.result) as Record<string, unknown>;
        } catch {}
      }
    }
    let courseCount = 0;
    const existingTt = stateObj.timetable as { courses?: unknown[] } | undefined;
    if (existingTt && Array.isArray(existingTt.courses)) {
      courseCount = existingTt.courses.length;
    }
    if (courseCount === 0 && ttRes && ttRes.ok) {
      const ttJson = (await ttRes.json().catch(() => ({}))) as {
        result?: {
          entries?: Array<{
            id?: string;
            dayOfWeek?: number;
            courseName?: string;
            teacher?: string;
            room?: string;
            startTime?: string;
            endTime?: string;
            color?: string;
          }>;
        };
      };
      if (Array.isArray(ttJson?.result?.entries) && ttJson.result.entries.length > 0) {
        const byCourse = new Map<string, Record<string, unknown>>();
        for (const e of ttJson.result.entries) {
          const name = String(e.courseName || '').trim();
          if (!name) continue;
          const k = name.toLowerCase();
          if (!byCourse.has(k)) {
            byCourse.set(k, {
              id: `lan-course-${byCourse.size + 1}`,
              name,
              shortName: name.slice(0, 14),
              color: String(e.color || '#3b82f6'),
              teacher: String(e.teacher || ''),
              room: String(e.room || ''),
              sessions: [],
            });
          }
          const c = byCourse.get(k) as { sessions: unknown[] };
          c.sessions.push({
            id: String(e.id || `s-${c.sessions.length + 1}`),
            dayOfWeek: Number(e.dayOfWeek || 1),
            startTime: String(e.startTime || '08:00'),
            endTime: String(e.endTime || '08:45'),
            room: String(e.room || ''),
            teacher: String(e.teacher || ''),
          });
        }
        if (byCourse.size > 0) {
          stateObj.timetable = {
            version: 1,
            name: 'JackYun 课表',
            courses: Array.from(byCourse.values()),
          };
          courseCount = byCourse.size;
        }
      }
    }
    const cueCount = Array.isArray(stateObj.cues) ? stateObj.cues.length : 0;
    if (cueCount > 0 || courseCount > 0) {
      const serialized = JSON.stringify(stateObj);
      window.localStorage.setItem(SCHEDULE_KEY, serialized);
      window.dispatchEvent(new StorageEvent('storage', { key: SCHEDULE_KEY, newValue: serialized }));
    }
    onStage?.('ready', `已同步 ${courseCount} 门课 · ${cueCount} 张错题`);
    return { ok: true, cueCount, courseCount };
  } catch {
    onStage?.('offline', '当前离线，已启用本地缓存与离线队列');
    return { ok: false, cueCount: 0, courseCount: 0 };
  }
}

export function uploadFileToMacLan(
  file: File,
  onProgress?: (p: LanUploadProgress) => void,
): { promise: Promise<{ ok: boolean; savedName?: string; error?: string }>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const startedAt = performance.now();
  const promise = new Promise<{ ok: boolean; savedName?: string; error?: string }>((resolve) => {
    xhr.open('POST', `/__lan_upload?name=${encodeURIComponent(file.name)}`, true);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
      const speedMbps = e.loaded / 1024 / 1024 / elapsedSec;
      const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
      onProgress?.({ percent, loadedBytes: e.loaded, totalBytes: e.total, speedMbps });
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.({ percent: 100, loadedBytes: file.size, totalBytes: file.size, speedMbps: 0 });
        try {
          const j = JSON.parse(xhr.responseText || '{}');
          resolve({ ok: true, savedName: j?.file?.savedName || file.name });
        } catch {
          resolve({ ok: true, savedName: file.name });
        }
      } else {
        try {
          const j = JSON.parse(xhr.responseText || '{}');
          resolve({ ok: false, error: j?.error || `HTTP ${xhr.status}` });
        } catch {
          resolve({ ok: false, error: `HTTP ${xhr.status}` });
        }
      }
    };
    xhr.onerror = () => resolve({ ok: false, error: '网络中断，传输失败' });
    xhr.onabort = () => resolve({ ok: false, error: '已取消传输' });
    xhr.send(file);
  });

  return {
    promise,
    abort: () => xhr.abort(),
  };
}
