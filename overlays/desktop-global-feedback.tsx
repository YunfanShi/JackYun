'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ConfirmDialogOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export interface ProgressToastItem {
  id: string;
  status: 'running' | 'done' | 'error';
  title: string;
  detail?: string;
  percent?: number;
  undoLabel?: string;
  onUndo?: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
  updatedAt: number;
}

type ConfirmRequest = ConfirmDialogOptions & {
  resolve: (accepted: boolean) => void;
};

type ProgressListener = (items: ProgressToastItem[]) => void;
type ConfirmListener = (req: ConfirmRequest | null) => void;

const progressListeners = new Set<ProgressListener>();
const confirmListeners = new Set<ConfirmListener>();
let toastStore: ProgressToastItem[] = [];
let activeConfirm: ConfirmRequest | null = null;
const autoDismissTimers = new Map<string, number>();

function emitProgress() {
  const snapshot = toastStore.slice();
  for (const fn of progressListeners) fn(snapshot);
}

function emitConfirm() {
  for (const fn of confirmListeners) fn(activeConfirm);
}

function clearTimer(id: string) {
  const t = autoDismissTimers.get(id);
  if (t !== undefined) {
    window.clearTimeout(t);
    autoDismissTimers.delete(id);
  }
}

export function jyDismissProgress(id: string) {
  clearTimer(id);
  toastStore = toastStore.filter((item) => item.id !== id);
  emitProgress();
}

export const jyProgress = {
  start(opts: { id?: string; title: string; detail?: string; percent?: number }): string {
    const id = opts.id || `jy-prog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    clearTimer(id);
    const next: ProgressToastItem = {
      id,
      status: 'running',
      title: opts.title,
      detail: opts.detail,
      percent: typeof opts.percent === 'number' ? Math.max(0, Math.min(100, opts.percent)) : undefined,
      updatedAt: Date.now(),
    };
    toastStore = [...toastStore.filter((i) => i.id !== id), next].slice(-4);
    emitProgress();
    return id;
  },
  update(id: string, patch: { title?: string; detail?: string; percent?: number }) {
    toastStore = toastStore.map((item) =>
      item.id === id
        ? {
            ...item,
            title: patch.title ?? item.title,
            detail: patch.detail !== undefined ? patch.detail : item.detail,
            percent: typeof patch.percent === 'number' ? Math.max(0, Math.min(100, patch.percent)) : item.percent,
            updatedAt: Date.now(),
          }
        : item,
    );
    emitProgress();
  },
  done(
    id: string,
    opts?: { title?: string; detail?: string; undoLabel?: string; onUndo?: () => void | Promise<void> },
  ) {
    clearTimer(id);
    const exists = toastStore.some((item) => item.id === id);
    if (exists) {
      toastStore = toastStore.map((item) =>
        item.id === id
          ? {
              ...item,
              status: 'done',
              title: opts?.title ?? item.title,
              detail: opts?.detail !== undefined ? opts.detail : item.detail,
              percent: 100,
              undoLabel: opts?.undoLabel,
              onUndo: opts?.onUndo,
              onRetry: undefined,
              updatedAt: Date.now(),
            }
          : item,
      );
    } else {
      const nextItem: ProgressToastItem = {
        id,
        status: 'done',
        title: opts?.title || '操作已完成',
        detail: opts?.detail,
        percent: 100,
        undoLabel: opts?.undoLabel,
        onUndo: opts?.onUndo,
        updatedAt: Date.now(),
      };
      toastStore = [...toastStore, nextItem].slice(-4);
    }
    emitProgress();
    if (typeof window !== 'undefined') {
      const ttl = opts?.onUndo ? 5500 : 4200;
      autoDismissTimers.set(
        id,
        window.setTimeout(() => jyDismissProgress(id), ttl),
      );
    }
  },
  fail(
    id: string,
    opts?: { title?: string; detail?: string; onRetry?: () => void | Promise<void> },
  ) {
    clearTimer(id);
    const exists = toastStore.some((item) => item.id === id);
    if (exists) {
      toastStore = toastStore.map((item) =>
        item.id === id
          ? {
              ...item,
              status: 'error',
              title: opts?.title ?? item.title,
              detail: opts?.detail !== undefined ? opts.detail : item.detail,
              onRetry: opts?.onRetry,
              updatedAt: Date.now(),
            }
          : item,
      );
    } else {
      const nextItem: ProgressToastItem = {
        id,
        status: 'error',
        title: opts?.title || '操作失败',
        detail: opts?.detail,
        onRetry: opts?.onRetry,
        updatedAt: Date.now(),
      };
      toastStore = [...toastStore, nextItem].slice(-4);
    }
    emitProgress();
  },
};

export function jyToast(title: string, detail?: string) {
  const id = `jy-toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  jyProgress.done(id, { title, detail });
}

/**
 * Obsidian Glass confirmation modal (replaces native browser window.confirm()).
 */
export function jyConfirm(options: ConfirmDialogOptions | string): Promise<boolean> {
  const normalized: ConfirmDialogOptions =
    typeof options === 'string' ? { title: options } : options;
  if (confirmListeners.size === 0 && typeof window !== 'undefined') {
    return Promise.resolve(window.confirm(normalized.description ? `${normalized.title}\n\n${normalized.description}` : normalized.title));
  }
  return new Promise((resolve) => {
    if (activeConfirm) {
      activeConfirm.resolve(false);
    }
    activeConfirm = { ...normalized, resolve };
    emitConfirm();
  });
}

export default function DesktopGlobalFeedbackHost() {
  const [items, setItems] = useState<ProgressToastItem[]>(() => toastStore);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(() => activeConfirm);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    progressListeners.add(setItems);
    confirmListeners.add(setConfirmReq);
    setItems(toastStore.slice());
    setConfirmReq(activeConfirm);
    return () => {
      progressListeners.delete(setItems);
      confirmListeners.delete(setConfirmReq);
    };
  }, []);

  useEffect(() => {
    if (!confirmReq) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        const cur = activeConfirm;
        activeConfirm = null;
        emitConfirm();
        cur?.resolve(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmReq]);

  if (!mounted || typeof document === 'undefined') return null;

  const finishConfirm = (accepted: boolean) => {
    const cur = activeConfirm;
    activeConfirm = null;
    emitConfirm();
    cur?.resolve(accepted);
  };

  return createPortal(
    <>
      {/* Bottom-Right Obsidian Glass Progress & Toast Stack */}
      {items.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-[76px] right-5 z-[215] flex w-[min(350px,calc(100vw-32px))] flex-col gap-2"
        >
          {items.map((item) => (
            <div
              key={item.id}
              style={{
                backgroundColor: 'color-mix(in srgb, var(--card) 82%, transparent)',
                backdropFilter: 'blur(36px) saturate(180%)',
                WebkitBackdropFilter: 'blur(36px) saturate(180%)',
              }}
              className="pointer-events-auto rounded-2xl border border-[var(--card-border-hover)] px-3.5 py-2.5 text-xs text-[var(--foreground)] shadow-[0_18px_46px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.14)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      item.status === 'running'
                        ? 'animate-pulse bg-sky-400'
                        : item.status === 'done'
                          ? 'bg-emerald-400'
                          : 'bg-rose-500'
                    }`}
                  />
                  <span className="truncate font-semibold">{item.title}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {item.status === 'running' && typeof item.percent === 'number' && (
                    <span className="font-mono text-[10.5px] text-[var(--muted-foreground)]">
                      {Math.round(item.percent)}%
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label="关闭通知"
                    onClick={() => jyDismissProgress(item.id)}
                    className="grid h-5 w-5 place-items-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/10 hover:text-[var(--foreground)]"
                  >
                    ×
                  </button>
                </div>
              </div>

              {item.detail && (
                <p className="mt-1 line-clamp-3 break-words text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                  {item.detail}
                </p>
              )}

              {item.status === 'running' && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--foreground)]/10">
                  <div
                    className="h-full rounded-full bg-[var(--foreground)] transition-all duration-300"
                    style={{ width: `${typeof item.percent === 'number' ? Math.max(6, item.percent) : 35}%` }}
                  />
                </div>
              )}

              {(item.onUndo || item.onRetry) && (
                <div className="mt-2 flex items-center justify-end gap-2">
                  {item.onUndo && (
                    <button
                      type="button"
                      onClick={() => {
                        const fn = item.onUndo;
                        jyDismissProgress(item.id);
                        void fn?.();
                      }}
                      className="rounded-full bg-[var(--foreground)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--background)]"
                    >
                      {item.undoLabel || '撤销'}
                    </button>
                  )}
                  {item.onRetry && (
                    <button
                      type="button"
                      onClick={() => {
                        const fn = item.onRetry;
                        jyDismissProgress(item.id);
                        void fn?.();
                      }}
                      className="rounded-full bg-[var(--foreground)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--background)]"
                    >
                      重试
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Obsidian Glass Confirm Dialog */}
      {confirmReq && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => finishConfirm(false)}
          className="fixed inset-0 z-[260] flex items-center justify-center bg-black/50 p-4 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'color-mix(in srgb, var(--card) 86%, transparent)',
              backdropFilter: 'blur(44px) saturate(180%)',
              WebkitBackdropFilter: 'blur(44px) saturate(180%)',
            }}
            className="w-full max-w-sm rounded-[24px] border border-[var(--card-border-hover)] p-5 text-[var(--foreground)] shadow-[0_28px_80px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.14)]"
          >
            <h3 className="text-sm font-semibold tracking-tight">{confirmReq.title}</h3>
            {confirmReq.description && (
              <p className="mt-2 text-xs leading-6 text-[var(--muted-foreground)]">
                {confirmReq.description}
              </p>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => finishConfirm(false)}
                className="rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.05] px-4 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.1]"
              >
                {confirmReq.cancelLabel || '取消'}
              </button>
              <button
                type="button"
                onClick={() => finishConfirm(true)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold ${
                  confirmReq.destructive
                    ? 'bg-rose-600 text-white hover:bg-rose-500'
                    : 'bg-[var(--foreground)] text-[var(--background)] hover:opacity-90'
                }`}
              >
                {confirmReq.confirmLabel || '确认'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
