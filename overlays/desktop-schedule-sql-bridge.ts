'use client';
import { useEffect, useRef } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';
import { getStoredLanguage } from '@/lib/i18n';
import { readScheduleState, SCHEDULE_STORAGE_KEY } from '@/lib/learning/workspace-reader';
import { createEmptyScheduleState, type ScheduleControlState, type StudyCue } from '@/lib/learning/schedule-control';

function sanitizeCueItem(raw: StudyCue): StudyCue {
  return {
    ...raw,
    subjectName: typeof raw.subjectName === 'string' && raw.subjectName.trim() ? raw.subjectName : '未分类',
    unit: typeof raw.unit === 'string' ? raw.unit : '',
    subsection: typeof raw.subsection === 'string' ? raw.subsection : '',
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    type: raw.type || 'general',
    markingPoints: Array.isArray(raw.markingPoints) ? raw.markingPoints.filter((p): p is string => typeof p === 'string') : [],
  };
}

function normalizeSqlScheduleState(rawJson: string): ScheduleControlState | null {
  try {
    const normalized = readScheduleState({ getItem: () => rawJson });
    return {
      ...normalized,
      cues: normalized.cues.map(sanitizeCueItem),
    };
  } catch {
    try {
      const parsed = JSON.parse(rawJson) as Partial<ScheduleControlState> | null;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cues)) return null;
      const empty = createEmptyScheduleState();
      return {
        ...empty,
        ...parsed,
        settings: { ...empty.settings, ...(parsed.settings || {}) },
        cues: parsed.cues.map(sanitizeCueItem),
        cueReviews: Array.isArray(parsed.cueReviews) ? parsed.cueReviews : [],
        learningRecords: Array.isArray(parsed.learningRecords) ? parsed.learningRecords : [],
        learningCatalog: Array.isArray(parsed.learningCatalog) ? parsed.learningCatalog : [],
        learningReminders: Array.isArray(parsed.learningReminders) ? parsed.learningReminders : [],
        cueCollectionUpdates: Array.isArray(parsed.cueCollectionUpdates) ? parsed.cueCollectionUpdates : [],
        cueChangeHistory: Array.isArray(parsed.cueChangeHistory) ? parsed.cueChangeHistory : [],
        cueSimilarityDecisions: Array.isArray(parsed.cueSimilarityDecisions) ? parsed.cueSimilarityDecisions : [],
        cueMemos: Array.isArray(parsed.cueMemos) ? parsed.cueMemos : [],
        cueAnswerCards: Array.isArray(parsed.cueAnswerCards) ? parsed.cueAnswerCards : [],
        manualTasks: Array.isArray(parsed.manualTasks) ? parsed.manualTasks : [],
        completions: parsed.completions && typeof parsed.completions === 'object' ? parsed.completions : {},
        cancellations: parsed.cancellations && typeof parsed.cancellations === 'object' ? parsed.cancellations : {},
        reviewProgress: parsed.reviewProgress && typeof parsed.reviewProgress === 'object' ? parsed.reviewProgress : {},
      };
    } catch {
      return null;
    }
  }
}

type BridgeParams = {
  ready: boolean;
  state: ScheduleControlState;
  setState: React.Dispatch<React.SetStateAction<ScheduleControlState>>;
  scheduleBaseRef: React.MutableRefObject<unknown>;
  setPersistenceError: React.Dispatch<React.SetStateAction<string>>;
};

type PendingWrite = { raw: string; allowEmpty: boolean; state: ScheduleControlState };

const SQLITE_SYNC_CHANNEL = 'jackyun-sqlite-schedule-sync';
const SQLITE_SYNC_STORAGE_KEY = 'jackyun:sqlite-schedule-sync-ping';
const UNCONFIRMED_DRAFT_KEY = 'jackyun:sqlite-unconfirmed-draft-v1';

type UnconfirmedDraft = {
  raw: string;
  baseRaw: string;
  expectedSourceHash: string;
  allowEmpty: boolean;
  savedAt: number;
};

function readUnconfirmedDraft(): UnconfirmedDraft | null {
  try {
    const str = window.localStorage.getItem(UNCONFIRMED_DRAFT_KEY);
    if (!str) return null;
    const parsed = JSON.parse(str) as Partial<UnconfirmedDraft> | null;
    if (!parsed || typeof parsed.raw !== 'string' || !parsed.raw) return null;
    return {
      raw: parsed.raw,
      baseRaw: typeof parsed.baseRaw === 'string' ? parsed.baseRaw : '',
      expectedSourceHash: typeof parsed.expectedSourceHash === 'string' ? parsed.expectedSourceHash : '',
      allowEmpty: Boolean(parsed.allowEmpty),
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function writeUnconfirmedDraft(draft: UnconfirmedDraft): void {
  try {
    window.localStorage.setItem(UNCONFIRMED_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Best-effort draft preservation
  }
}

function clearUnconfirmedDraft(): void {
  try {
    window.localStorage.removeItem(UNCONFIRMED_DRAFT_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

function cueTimestampMs(cue: StudyCue): number {
  const t = cue.updatedAt ? Date.parse(cue.updatedAt) : 0;
  return Number.isFinite(t) ? t : 0;
}

function mergeScheduleStates(
  base: ScheduleControlState | null,
  local: ScheduleControlState,
  remote: ScheduleControlState,
): { merged: ScheduleControlState; sameCardConflict: boolean } {
  const baseCueMap = new Map((base?.cues || []).map((c) => [c.id, c]));
  const localCueMap = new Map(local.cues.map((c) => [c.id, c]));
  const remoteCueMap = new Map(remote.cues.map((c) => [c.id, c]));
  const mergedCueMap = new Map<string, StudyCue>(remoteCueMap);
  let sameCardConflict = false;

  for (const [id, localCue] of localCueMap.entries()) {
    const baseCue = baseCueMap.get(id);
    const remoteCue = remoteCueMap.get(id);
    if (!remoteCue) {
      if (!baseCue) {
        mergedCueMap.set(id, localCue);
      } else if (JSON.stringify(localCue) !== JSON.stringify(baseCue)) {
        // Modified locally while deleted remotely: preserve local edit
        mergedCueMap.set(id, localCue);
        sameCardConflict = true;
      }
      continue;
    }
    const localChanged = !baseCue || JSON.stringify(localCue) !== JSON.stringify(baseCue);
    const remoteChanged = !baseCue || JSON.stringify(remoteCue) !== JSON.stringify(baseCue);
    if (localChanged && !remoteChanged) {
      mergedCueMap.set(id, localCue);
    } else if (localChanged && remoteChanged && JSON.stringify(localCue) !== JSON.stringify(remoteCue)) {
      sameCardConflict = true;
      const localTs = cueTimestampMs(localCue);
      const remoteTs = cueTimestampMs(remoteCue);
      if (localTs >= remoteTs) {
        mergedCueMap.set(id, localCue);
      }
    }
  }

  for (const [id, baseCue] of baseCueMap.entries()) {
    if (!localCueMap.has(id) && remoteCueMap.has(id)) {
      const remoteCue = remoteCueMap.get(id)!;
      if (JSON.stringify(remoteCue) === JSON.stringify(baseCue)) {
        mergedCueMap.delete(id);
      } else {
        sameCardConflict = true;
      }
    }
  }

  // Union append-only cueReviews by id
  const reviewMap = new Map<string, ScheduleControlState['cueReviews'][number]>();
  for (const rev of remote.cueReviews || []) reviewMap.set(rev.id, rev);
  for (const rev of local.cueReviews || []) {
    if (!reviewMap.has(rev.id)) reviewMap.set(rev.id, rev);
  }

  // Keep SQLite remote manualTasks plus any locally-added task not in base
  const baseTaskIds = new Set((base?.manualTasks || []).map((t) => t.id));
  const remoteTaskMap = new Map((remote.manualTasks || []).map((t) => [t.id, t]));
  for (const task of local.manualTasks || []) {
    if (!remoteTaskMap.has(task.id) && !baseTaskIds.has(task.id)) {
      remoteTaskMap.set(task.id, task);
    }
  }

  return {
    merged: {
      ...remote,
      cues: Array.from(mergedCueMap.values()),
      cueReviews: Array.from(reviewMap.values()),
      manualTasks: Array.from(remoteTaskMap.values()),
    },
    sameCardConflict,
  };
}

function isEnglishLang(): boolean {
  try {
    return getStoredLanguage() === 'en';
  } catch {
    return false;
  }
}

export function useDesktopScheduleSqlBridge({
  ready,
  state,
  setState,
  scheduleBaseRef,
  setPersistenceError,
}: BridgeParams) {
  const windowIdRef = useRef(`win-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const isSqlitePrimaryRef = useRef(false);
  const isShadowMirrorRef = useRef(false);
  const hydratedFromSqliteRef = useRef(false);
  const lastSyncedJsonRef = useRef('');
  const lastSourceHashRef = useRef('');
  const lastSyncedStateRef = useRef<ScheduleControlState | null>(null);
  const lastTimetableSigRef = useRef('');
  const pendingWriteRef = useRef<PendingWrite | null>(null);
  const latestStateRef = useRef<ScheduleControlState | null>(null);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const writeInFlightRef = useRef(false);
  const keepaliveRequestedRef = useRef(false);
  const reloadingRef = useRef(false);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const fetchSnapshot = useRef(async (): Promise<{ raw: string; sourceHash: string } | null> => {
    const snapRes = await fetch('/__desktop/v1/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export-snapshot' }),
    });
    if (snapRes.ok) {
      const snapData = (await snapRes.json()) as { result?: { raw?: string; sourceHash?: string } | null };
      if (snapData.result?.raw) {
        return { raw: snapData.result.raw, sourceHash: snapData.result.sourceHash || '' };
      }
      return null;
    }
    const exportRes = await fetch('/__desktop/v1/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export-json' }),
    });
    if (!exportRes.ok) {
      throw new Error(
        isEnglishLang()
          ? 'Unable to read learning data from SQLite primary storage'
          : '无法从 SQLite 主数据源读取学习数据',
      );
    }
    const exportData = (await exportRes.json()) as { result?: string | null };
    if (!exportData.result) return null;
    return { raw: exportData.result, sourceHash: '' };
  });

  const notifyOtherWindows = useRef(() => {
    const payload = { sender: windowIdRef.current, ts: Date.now() };
    try {
      channelRef.current?.postMessage(payload);
    } catch {
      // Ignore BroadcastChannel errors
    }
    try {
      window.localStorage.setItem(SQLITE_SYNC_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Best-effort storage event notification
    }
  });

  const reloadFromSqlite = useRef(async function reload(reason: 'init' | 'remote') {
    if (reloadingRef.current) return;
    if (reason === 'remote') {
      if (!isSqlitePrimaryRef.current || !hydratedFromSqliteRef.current) return;
      if (dirtyRef.current || pendingWriteRef.current || writeInFlightRef.current) {
        // Leave pending edits intact; flushPending will detect 409 SYNC_CONFLICT and 3-way merge safely.
        return;
      }
    }
    reloadingRef.current = true;
    try {
      const snap = await fetchSnapshot.current();
      if (!snap?.raw) return;
      if (reason === 'remote' && snap.raw === lastSyncedJsonRef.current) {
        if (snap.sourceHash) lastSourceHashRef.current = snap.sourceHash;
        return;
      }
      const parsed = normalizeSqlScheduleState(snap.raw);
      if (!parsed) return;

      // If SQLite snapshot has no timetable courses, convert Mac's live /__desktop/v1/timetable entries into Schedule timetable format
      if (!parsed.timetable || !Array.isArray(parsed.timetable.courses) || parsed.timetable.courses.length === 0) {
        try {
          const ttRes = await fetch('/__desktop/v1/timetable', { cache: 'no-store' });
          if (ttRes.ok) {
            const ttJson = (await ttRes.json()) as {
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
                timetable?: ScheduleControlState['timetable'];
              };
            };
            const liveTt = ttJson?.result?.timetable;
            if (liveTt && Array.isArray(liveTt.courses) && liveTt.courses.length > 0) {
              parsed.timetable = liveTt;
            } else if (Array.isArray(ttJson?.result?.entries) && ttJson.result.entries.length > 0) {
              const byCourse = new Map<string, {
                id: string;
                name: string;
                shortName: string;
                color: string;
                teacher: string;
                room: string;
                sessions: Array<{ id: string; dayOfWeek: number; startTime: string; endTime: string; room: string; teacher: string }>;
              }>();
              for (const e of ttJson.result.entries) {
                const name = String(e.courseName || '').trim();
                if (!name) continue;
                const key = name.toLowerCase();
                if (!byCourse.has(key)) {
                  byCourse.set(key, {
                    id: `lan-course-${byCourse.size + 1}`,
                    name,
                    shortName: name.slice(0, 14),
                    color: String(e.color || '#3b82f6'),
                    teacher: String(e.teacher || ''),
                    room: String(e.room || ''),
                    sessions: [],
                  });
                }
                const course = byCourse.get(key)!;
                course.sessions.push({
                  id: String(e.id || `s-${course.sessions.length + 1}`),
                  dayOfWeek: Number(e.dayOfWeek || 1),
                  startTime: String(e.startTime || '08:00'),
                  endTime: String(e.endTime || '08:45'),
                  room: String(e.room || ''),
                  teacher: String(e.teacher || ''),
                });
              }
              if (byCourse.size > 0) {
                parsed.timetable = {
                  version: 1,
                  name: parsed.timetable?.name || 'JackYun 课表',
                  ...(parsed.timetable || {}),
                  courses: Array.from(byCourse.values()) as unknown as NonNullable<ScheduleControlState['timetable']>['courses'],
                };
              }
            }
          }
        } catch {
          // Best-effort timetable enrichment
        }
      }

      // On startup, reconcile any unconfirmed exit draft (e.g. sendBeacon that failed or hit 409)
      if (reason === 'init') {
        const draft = readUnconfirmedDraft();
        if (draft) {
          if (draft.raw === snap.raw) {
            clearUnconfirmedDraft();
          } else {
            const draftState = normalizeSqlScheduleState(draft.raw);
            if (draftState) {
              const baseState = draft.baseRaw ? normalizeSqlScheduleState(draft.baseRaw) : null;
              const { merged, sameCardConflict } = mergeScheduleStates(baseState, draftState, parsed);
              const mergedRaw = JSON.stringify(merged);
              const recoverRes = await fetch('/__desktop/v1/sql', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'sync',
                  raw: mergedRaw,
                  allowEmpty: merged.cues.length === 0,
                  ...(snap.sourceHash ? { expectedSourceHash: snap.sourceHash } : {}),
                }),
              });
              const recoverData = (await recoverRes.json().catch(() => ({}))) as {
                error?: string;
                result?: { sourceHash?: string };
              };
              if (recoverRes.ok) {
                clearUnconfirmedDraft();
                lastSyncedJsonRef.current = mergedRaw;
                lastSourceHashRef.current = recoverData.result?.sourceHash || snap.sourceHash || '';
                lastSyncedStateRef.current = merged;
                hydratedFromSqliteRef.current = true;
                latestStateRef.current = merged;
                dirtyRef.current = false;
                scheduleBaseRef.current = merged;
                try {
                  workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, mergedRaw);
                } catch {}
                setState(merged);
                setPersistenceError(
                  sameCardConflict
                    ? (isEnglishLang()
                        ? 'Recovered an unconfirmed draft from the previous exit and merged concurrent edits.'
                        : '已恢复上次退出时未确认的草稿，并自动合并了并发修改。')
                    : (isEnglishLang()
                        ? 'Recovered and saved an unconfirmed draft from the previous exit.'
                        : '已自动恢复并补存上次退出时未确认的本地草稿。'),
                );
                notifyOtherWindows.current();
                return;
              }
              // Recovery failed: keep draft intact and warn the user instead of silently dropping it
              const en = isEnglishLang();
              setPersistenceError(
                en
                  ? `An unconfirmed draft from the previous exit could not be saved (${recoverData.error || `HTTP ${recoverRes.status}`}).`
                  : `上次退出时有未确认的本地草稿尚未写入 SQLite（${recoverData.error || `HTTP ${recoverRes.status}`}），已保留草稿待重试。`,
              );
            } else {
              clearUnconfirmedDraft();
            }
          }
        }
      }

      lastSyncedJsonRef.current = snap.raw;
      if (snap.sourceHash) lastSourceHashRef.current = snap.sourceHash;
      lastSyncedStateRef.current = parsed;
      hydratedFromSqliteRef.current = true;
      latestStateRef.current = parsed;
      dirtyRef.current = false;
      scheduleBaseRef.current = parsed;
      try {
        workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, snap.raw);
      } catch {
        // Best-effort browser cache mirror
      }
      setState(parsed);
      if (reason === 'remote' || !readUnconfirmedDraft()) {
        setPersistenceError('');
      }
    } catch (err) {
      if (reason === 'init') {
        const en = isEnglishLang();
        setPersistenceError(
          err instanceof Error
            ? (en ? `Failed to load from SQLite primary storage: ${err.message}` : `SQLite 主数据源加载失败：${err.message}`)
            : (en ? 'Failed to load from SQLite primary storage' : 'SQLite 主数据源加载失败'),
        );
      }
    } finally {
      reloadingRef.current = false;
    }
  });

  const flushPending = useRef(function flush(useKeepalive: boolean) {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    keepaliveRequestedRef.current ||= useKeepalive;
    if (writeInFlightRef.current) return;
    if (dirtyRef.current && latestStateRef.current) {
      const snapshot = latestStateRef.current;
      dirtyRef.current = false;
      const raw = JSON.stringify(snapshot);
      if (raw !== lastSyncedJsonRef.current) {
        pendingWriteRef.current = { raw, allowEmpty: snapshot.cues.length === 0, state: snapshot };
      } else {
        pendingWriteRef.current = null;
      }
    }
    const pending = pendingWriteRef.current;
    pendingWriteRef.current = null;
    const keepalive = keepaliveRequestedRef.current;
    keepaliveRequestedRef.current = false;
    if (!pending || pending.raw === lastSyncedJsonRef.current) return;

    const expectedSourceHash = lastSourceHashRef.current || undefined;
    const payload = JSON.stringify({
      action: 'sync',
      raw: pending.raw,
      allowEmpty: pending.allowEmpty,
      ...(expectedSourceHash ? { expectedSourceHash } : {}),
    });
    if (keepalive) {
      // Persist an unconfirmed draft before unloading so failed/conflicted keepalive writes are reconciled on next boot
      writeUnconfirmedDraft({
        raw: pending.raw,
        baseRaw: lastSyncedJsonRef.current,
        expectedSourceHash: lastSourceHashRef.current,
        allowEmpty: pending.allowEmpty,
        savedAt: Date.now(),
      });
    }
    if (keepalive && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && payload.length <= 60 * 1024) {
      try {
        const sent = navigator.sendBeacon('/__desktop/v1/sql', new Blob([payload], { type: 'application/json' }));
        if (sent) {
          // Do NOT mark as confirmed synced! sendBeacon only queues the HTTP request and cannot verify 200 OK or 409 conflict.
          // Keep pendingWriteRef so if the page stays alive (e.g. visibilitychange -> visible), the next fetch confirms it.
          pendingWriteRef.current = pending;
          try {
            workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, pending.raw);
          } catch {
            // Best-effort mirror
          }
          return;
        }
      } catch {
        // Fall through to fetch
      }
    }

    writeInFlightRef.current = true;
    void (async () => {
      let newerWritePending = false;
      try {
        const res = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: keepalive && payload.length * 3 <= 60 * 1024,
        });
        const data = (await res.json()) as {
          error?: string;
          code?: string;
          result?: { sourceHash?: string };
        };
        if (res.status === 409 && data.code === 'SYNC_CONFLICT') {
          // Concurrent window updated SQLite: reload latest baseline, 3-way merge, and retry once
          const latestSnap = await fetchSnapshot.current();
          const remoteState = latestSnap?.raw ? normalizeSqlScheduleState(latestSnap.raw) : null;
          if (!latestSnap || !remoteState) {
            throw new Error(data.error || (isEnglishLang() ? 'SQLite sync conflict' : 'SQLite 同步版本冲突'));
          }
          const { merged, sameCardConflict } = mergeScheduleStates(
            lastSyncedStateRef.current,
            pending.state,
            remoteState,
          );
          const mergedRaw = JSON.stringify(merged);
          const retryRes = await fetch('/__desktop/v1/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'sync',
              raw: mergedRaw,
              allowEmpty: merged.cues.length === 0,
              expectedSourceHash: latestSnap.sourceHash || undefined,
            }),
          });
          const retryData = (await retryRes.json()) as { error?: string; result?: { sourceHash?: string } };
          if (!retryRes.ok) {
            throw new Error(retryData.error || (isEnglishLang() ? 'SQLite conflict merge failed' : 'SQLite 双窗口合并保存失败，请刷新后重试'));
          }
          clearUnconfirmedDraft();
          lastSyncedJsonRef.current = mergedRaw;
          lastSourceHashRef.current = retryData.result?.sourceHash || latestSnap.sourceHash || '';
          lastSyncedStateRef.current = merged;
          latestStateRef.current = merged;
          scheduleBaseRef.current = merged;
          try {
            workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, mergedRaw);
          } catch {
            // Best-effort mirror
          }
          setState(merged);
          setPersistenceError(
            sameCardConflict
              ? (isEnglishLang()
                  ? 'Merged concurrent edits from another window (newer edits kept for overlapping cards).'
                  : '已自动合并另一窗口的并发修改（同一张卡的冲突已保留较新版本）。')
              : '',
          );
          notifyOtherWindows.current();
          newerWritePending = pendingWriteRef.current !== null || dirtyRef.current;
          return;
        }
        if (!res.ok) throw new Error(data.error || (isEnglishLang() ? 'SQLite write failed' : 'SQLite 写入失败'));
        clearUnconfirmedDraft();
        lastSyncedJsonRef.current = pending.raw;
        if (data.result?.sourceHash) lastSourceHashRef.current = data.result.sourceHash;
        lastSyncedStateRef.current = pending.state;
        try {
          workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, pending.raw);
        } catch {
          // Best-effort mirror
        }
        setPersistenceError('');
        notifyOtherWindows.current();
        newerWritePending = pendingWriteRef.current !== null || dirtyRef.current;
      } catch (err) {
        newerWritePending = pendingWriteRef.current !== null || dirtyRef.current;
        pendingWriteRef.current ??= pending;
        const en = isEnglishLang();
        setPersistenceError(
          err instanceof Error
            ? (en ? `Failed to save to SQLite primary storage: ${err.message}` : `SQLite 主数据源保存失败：${err.message}`)
            : (en ? 'Failed to save to SQLite primary storage' : 'SQLite 主数据源保存失败'),
        );
      } finally {
        writeInFlightRef.current = false;
        if (newerWritePending) flush(false);
      }
    })();
  });

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' || !ready) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const isRemoteLanOrigin =
          typeof window !== 'undefined' &&
          window.location.hostname !== '127.0.0.1' &&
          window.location.hostname !== 'localhost';
        const statusRes = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'migration-status' }),
        });
        if (!statusRes.ok) return;
        const statusData = (await statusRes.json()) as { result?: { mode?: string } };
        if (cancelled) return;
        // Case 1: Remote LAN client (phone / tablet / LAN PC) -> always hydrate & sync via Mac SQLite
        // Case 2: Mac localhost in sqlite-primary mode -> hydrate & sync via Mac SQLite
        // Case 3: Mac localhost in browser compatible mode -> shadow-mirror non-empty local data into SQLite so LAN clients always see complete data
        if (statusData.result?.mode !== 'sqlite-primary' && !isRemoteLanOrigin) {
          isSqlitePrimaryRef.current = false;
          isShadowMirrorRef.current = true;
          hydratedFromSqliteRef.current = true;
          return;
        }
        isShadowMirrorRef.current = false;
        isSqlitePrimaryRef.current = true;
        await reloadFromSqlite.current('init');
      } catch (err) {
        if (!cancelled) {
          const en = isEnglishLang();
          setPersistenceError(
            err instanceof Error
              ? (en ? `Failed to load from SQLite primary storage: ${err.message}` : `SQLite 主数据源加载失败：${err.message}`)
              : (en ? 'Failed to load from SQLite primary storage' : 'SQLite 主数据源加载失败'),
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, scheduleBaseRef, setPersistenceError, setState]);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return undefined;
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(SQLITE_SYNC_CHANNEL);
        channelRef.current = bc;
        bc.onmessage = (event: MessageEvent<{ sender?: string }>) => {
          if (event.data?.sender === windowIdRef.current) return;
          void reloadFromSqlite.current('remote');
        };
      } catch {
        channelRef.current = null;
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SQLITE_SYNC_STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as { sender?: string };
        if (parsed.sender === windowIdRef.current) return;
      } catch {
        // Ignore malformed payload
      }
      void reloadFromSqlite.current('remote');
    };
    const onFocus = () => {
      void reloadFromSqlite.current('remote');
    };
    const onUnload = () => flushPending.current(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushPending.current(true);
      else if (document.visibilityState === 'visible') {
        if (pendingWriteRef.current || dirtyRef.current) flushPending.current(false);
        else void reloadFromSqlite.current('remote');
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      if (bc) {
        try { bc.close(); } catch {}
        if (channelRef.current === bc) channelRef.current = null;
      }
      flushPending.current(true);
    };
  }, []);

  // Automatically sync non-empty Schedule timetable into Focus Center & Floating Timetable Island
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' || !ready) return;
    const tt = state.timetable;
    if (!tt || !Array.isArray(tt.courses) || tt.courses.length === 0) return;
    const sig = JSON.stringify(tt);
    if (sig === lastTimetableSigRef.current) return;
    lastTimetableSigRef.current = sig;
    void fetch('/__desktop/v1/timetable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'import', format: 'schedule', data: tt }),
    }).catch(() => {});
  }, [ready, state.timetable]);

  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' ||
      !ready ||
      (!isSqlitePrimaryRef.current && !isShadowMirrorRef.current) ||
      !hydratedFromSqliteRef.current
    ) {
      return undefined;
    }
    if (!Array.isArray(state.cues)) return undefined;
    // In shadow-mirror mode (Mac localhost in browser mode), never overwrite SQLite with an empty state
    if (isShadowMirrorRef.current && state.cues.length === 0 && (!state.timetable?.courses || state.timetable.courses.length === 0)) {
      return undefined;
    }
    if (latestStateRef.current === state) return undefined;
    latestStateRef.current = state;
    dirtyRef.current = true;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      flushPending.current(false);
    }, 600);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [ready, state, setPersistenceError]);
}
