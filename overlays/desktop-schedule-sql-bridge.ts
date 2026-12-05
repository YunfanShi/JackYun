'use client';
import { useEffect, useRef } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';
import { SCHEDULE_STORAGE_KEY } from '@/lib/learning/workspace-reader';
import type { ScheduleControlState } from '@/lib/learning/schedule-control';

type BridgeParams = {
  ready: boolean;
  state: ScheduleControlState;
  setState: React.Dispatch<React.SetStateAction<ScheduleControlState>>;
  scheduleBaseRef: React.MutableRefObject<unknown>;
  setPersistenceError: React.Dispatch<React.SetStateAction<string>>;
};

type PendingWrite = { raw: string; allowEmpty: boolean };

export function useDesktopScheduleSqlBridge({
  ready,
  state,
  setState,
  scheduleBaseRef,
  setPersistenceError,
}: BridgeParams) {
  const isSqlitePrimaryRef = useRef(false);
  const hydratedFromSqliteRef = useRef(false);
  const lastSyncedJsonRef = useRef('');
  const pendingWriteRef = useRef<PendingWrite | null>(null);
  const timerRef = useRef<number | null>(null);

  const flushPending = useRef((useKeepalive: boolean) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingWriteRef.current;
    if (!pending || pending.raw === lastSyncedJsonRef.current) return;
    pendingWriteRef.current = null;
    const payload = JSON.stringify({
      action: 'sync',
      raw: pending.raw,
      allowEmpty: pending.allowEmpty,
    });
    if (useKeepalive) {
      try {
        void fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        });
        lastSyncedJsonRef.current = pending.raw;
        return;
      } catch {
        // Fall through to standard async fetch
      }
    }
    void (async () => {
      try {
        const res = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'SQLite 写入失败');
        lastSyncedJsonRef.current = pending.raw;
        setPersistenceError('');
      } catch (err) {
        if (!pendingWriteRef.current) pendingWriteRef.current = pending;
        setPersistenceError(
          err instanceof Error ? `SQLite 主数据源保存失败：${err.message}` : 'SQLite 主数据源保存失败',
        );
      }
    })();
  });

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' || !ready) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const statusRes = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'migration-status' }),
        });
        if (!statusRes.ok) return;
        const statusData = (await statusRes.json()) as { result?: { mode?: string } };
        if (cancelled || statusData.result?.mode !== 'sqlite-primary') {
          isSqlitePrimaryRef.current = false;
          return;
        }
        isSqlitePrimaryRef.current = true;
        const exportRes = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'export-json' }),
        });
        if (!exportRes.ok) throw new Error('无法从 SQLite 主数据源读取学习数据');
        const exportData = (await exportRes.json()) as { result?: string | null };
        if (cancelled || !exportData.result) return;
        const parsed = JSON.parse(exportData.result) as ScheduleControlState;
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cues)) return;
        lastSyncedJsonRef.current = exportData.result;
        hydratedFromSqliteRef.current = true;
        scheduleBaseRef.current = parsed;
        try {
          workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, exportData.result);
        } catch {
          // Best-effort browser cache mirror
        }
        setState(parsed);
        setPersistenceError('');
      } catch (err) {
        if (!cancelled) {
          setPersistenceError(
            err instanceof Error ? `SQLite 主数据源加载失败：${err.message}` : 'SQLite 主数据源加载失败',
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
    const onUnload = () => flushPending.current(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushPending.current(true);
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      flushPending.current(true);
    };
  }, []);

  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' ||
      !ready ||
      !isSqlitePrimaryRef.current ||
      !hydratedFromSqliteRef.current
    ) {
      return undefined;
    }
    if (!Array.isArray(state.cues)) return undefined;
    const raw = JSON.stringify(state);
    if (raw === lastSyncedJsonRef.current) return undefined;

    pendingWriteRef.current = { raw, allowEmpty: state.cues.length === 0 };
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      flushPending.current(false);
    }, 250);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [ready, state, setPersistenceError]);
}
