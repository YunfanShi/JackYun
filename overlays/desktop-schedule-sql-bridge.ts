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

  // 1. On mount (once local repository is ready), check if SQLite is the authoritative primary source.
  //    If so, hydrate ScheduleControl state directly from learning.sqlite.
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
          // Browser cache update is best-effort; SQLite remains authoritative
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

  // 2. When SQLite is primary, mirror every validated state mutation back to learning.sqlite.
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

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch('/__desktop/v1/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'sync', raw, allowEmpty: state.cues.length === 0 }),
          });
          const data = (await res.json()) as { error?: string };
          if (!res.ok) throw new Error(data.error || 'SQLite 写入失败');
          lastSyncedJsonRef.current = raw;
          setPersistenceError('');
        } catch (err) {
          setPersistenceError(
            err instanceof Error ? `SQLite 主数据源保存失败：${err.message}` : 'SQLite 主数据源保存失败',
          );
        }
      })();
    }, 250);

    return () => window.clearTimeout(timer);
  }, [ready, state, setPersistenceError]);
}
