'use client';

export interface LanOutboxItem {
  id: string;
  endpoint: string;
  payload: Record<string, unknown>;
  label: string;
  queuedAt: number;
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

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { cache: 'no-store', signal: ctrl.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export function createLanResilienceProbe(onChange: (state: LanLinkState) => void, onRecovered?: () => void) {
  let stopped = false;
  let timer: number | null = null;
  let countdownTimer: number | null = null;
  let consecutiveFails = 0;
  let wasOffline = false;
  let currentQuality: LanLinkQuality = 'fast';

  const clearTimers = () => {
    if (timer !== null) { window.clearTimeout(timer); timer = null; }
    if (countdownTimer !== null) { window.clearInterval(countdownTimer); countdownTimer = null; }
  };

  const scheduleNext = (delayMs: number, retryAttempt: number) => {
    clearTimers();
    if (stopped) return;
    if (retryAttempt > 0) {
      let leftSec = Math.max(1, Math.ceil(delayMs / 1000));
      onChange({ quality: 'offline', online: false, latencyMs: null, reconnectAttempt: retryAttempt, nextRetrySec: leftSec });
      countdownTimer = window.setInterval(() => {
        leftSec = Math.max(0, leftSec - 1);
        onChange({ quality: 'offline', online: false, latencyMs: null, reconnectAttempt: retryAttempt, nextRetrySec: leftSec });
      }, 1000);
    }
    timer = window.setTimeout(() => {
      if (!document.hidden || retryAttempt > 0) void probeNow();
      else scheduleNext(12_000, 0);
    }, delayMs);
  };

  const probeNow = async () => {
    if (stopped) return;
    clearTimers();
    const timeoutMs = currentQuality === 'weak' || consecutiveFails > 0 ? 7500 : 4000;
    const t0 = performance.now();
    let ok = false;
    let latency = 0;

    try {
      const res = await fetchWithTimeout('/__lan_ping', timeoutMs);
      if (res.ok) {
        ok = true;
        latency = Math.max(1, Math.round(performance.now() - t0));
      }
    } catch {
      try {
        const res2 = await fetchWithTimeout('/api/health', timeoutMs);
        if (res2.ok) {
          ok = true;
          latency = Math.max(1, Math.round(performance.now() - t0));
        }
      } catch {}
    }

    if (stopped) return;
    if (ok) {
      const navConn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
      const slowRadio = navConn?.effectiveType === '2g' || navConn?.effectiveType === 'slow-2g' || navConn?.effectiveType === '3g';
      const quality: LanLinkQuality = latency >= 220 || slowRadio ? 'weak' : 'fast';
      currentQuality = quality;
      const recovered = wasOffline;
      wasOffline = false;
      consecutiveFails = 0;
      onChange({ quality, online: true, latencyMs: latency, reconnectAttempt: 0, nextRetrySec: 0 });
      if (recovered) onRecovered?.();
      scheduleNext(quality === 'weak' ? 14_000 : 8_000, 0);
    } else {
      consecutiveFails += 1;
      wasOffline = true;
      currentQuality = 'offline';
      const backoffSec = Math.min(15, 2 * Math.pow(2, Math.min(3, consecutiveFails - 1)));
      scheduleNext(backoffSec * 1000, consecutiveFails);
    }
  };

  const onOnline = () => void probeNow();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void probeNow();
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  void probeNow();

  return {
    triggerNow: () => void probeNow(),
    stop: () => {
      stopped = true;
      clearTimers();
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

export function getLanOutbox(): LanOutboxItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OUTBOX_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLanOutbox(items: LanOutboxItem[]): void {
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(items.slice(-40)));
    window.dispatchEvent(new CustomEvent('jackyun-lan-outbox-changed', { detail: { count: items.length } }));
  } catch {}
}

export function enqueueLanMutation(endpoint: string, payload: Record<string, unknown>, label: string): LanOutboxItem {
  const item: LanOutboxItem = {
    id: `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    endpoint,
    payload,
    label: label.slice(0, 60),
    queuedAt: Date.now(),
  };
  const next = [...getLanOutbox(), item];
  saveLanOutbox(next);
  return item;
}

let flushingPromise: Promise<{ flushed: number; remaining: number }> | null = null;

export async function flushLanOutbox(): Promise<{ flushed: number; remaining: number }> {
  if (flushingPromise) return flushingPromise;
  flushingPromise = (async () => {
    const queue = getLanOutbox();
    if (queue.length === 0) return { flushed: 0, remaining: 0 };
    const remaining: LanOutboxItem[] = [];
    let flushed = 0;
    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      try {
        const res = await fetch(item.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload),
        });
        if (res.ok || res.status === 400 || res.status === 409) {
          flushed += 1;
        } else {
          remaining.push(...queue.slice(i));
          break;
        }
      } catch {
        remaining.push(...queue.slice(i));
        break;
      }
    }
    saveLanOutbox(remaining);
    if (flushed > 0) {
      void fetch('/__lan_activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: '自动补传离线操作', detail: `已同步 ${flushed} 项` }),
        keepalive: true,
      }).catch(() => {});
    }
    return { flushed, remaining: remaining.length };
  })().finally(() => {
    flushingPromise = null;
  });
  return flushingPromise;
}

export async function lanSqlMutate<T = unknown>(
  payload: Record<string, unknown>,
  label: string,
): Promise<{ ok: true; result: T; queued: false } | { ok: true; result: null; queued: true }> {
  try {
    const res = await fetch('/__desktop/v1/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json().catch(() => ({}))) as { result?: T };
    return { ok: true, result: j.result as T, queued: false };
  } catch {
    enqueueLanMutation('/__desktop/v1/sql', payload, label);
    return { ok: true, result: null, queued: true };
  }
}

export async function hydrateLanWorkspaceNow(
  onStage?: (stage: 'connecting' | 'syncing' | 'ready' | 'offline', detail?: string) => void,
): Promise<{ ok: boolean; cueCount: number; courseCount: number }> {
  onStage?.('connecting', '正在连接 Mac 本地服务器…');
  try {
    const [sqlRes, ttRes] = await Promise.all([
      fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'export-json' }),
      }),
      fetch('/__desktop/v1/timetable', { cache: 'no-store' }).catch(() => null),
    ]);
    onStage?.('syncing', '正在同步课表、错题与待办…');
    let stateObj: Record<string, unknown> = {};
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
