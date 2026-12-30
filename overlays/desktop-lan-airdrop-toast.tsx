'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isRemoteLanOrigin } from '@/lib/desktop-lan-sync-engine';

export interface IncomingDropToastItem {
  id: string;
  direction: 'android-to-mac' | 'mac-to-android';
  kind: 'file' | 'image' | 'text' | 'scan';
  name: string;
  mime?: string;
  sizeBytes?: number;
  text?: string;
  deviceName?: string;
  pageCount?: number;
  subject?: string;
  savedPath?: string;
  scanDir?: string;
  createdAt: number;
}

function formatDropSize(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DesktopLanAirdropToast() {
  const [toasts, setToasts] = useState<IncomingDropToastItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const enqueueToast = useCallback(
    (item: IncomingDropToastItem) => {
      if (!item || !item.id || seenIdsRef.current.has(item.id)) return;
      seenIdsRef.current.add(item.id);
      setToasts((prev) => [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 3));
      const timer = window.setTimeout(() => {
        dismissToast(item.id);
      }, 18000);
      timersRef.current.set(item.id, timer);
    },
    [dismissToast],
  );

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    if (typeof window === 'undefined' || isRemoteLanOrigin()) return;

    let es: EventSource | null = null;
    let pollTimer: number | null = null;
    let cancelled = false;
    const bootTs = Date.now();

    const startFallbackPoll = () => {
      if (pollTimer !== null || cancelled) return;
      pollTimer = window.setInterval(() => {
        void fetch('/__desktop/v1/drop/recent?direction=android-to-mac&limit=5')
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!data?.ok || !Array.isArray(data.items)) return;
            for (const item of data.items as IncomingDropToastItem[]) {
              if (item.createdAt >= bootTs - 2000) {
                enqueueToast(item);
              }
            }
          })
          .catch(() => {});
      }, 6000);
    };

    try {
      es = new EventSource('/__desktop/v1/drop/events');
      const onIncoming = (ev: MessageEvent) => {
        try {
          const item = JSON.parse(ev.data) as IncomingDropToastItem;
          if (item && item.id) enqueueToast(item);
        } catch {}
      };
      es.addEventListener('drop:incoming', onIncoming as EventListener);
      es.addEventListener('scan:incoming', onIncoming as EventListener);
      es.onerror = () => {
        startFallbackPoll();
      };
    } catch {
      startFallbackPoll();
    }

    return () => {
      cancelled = true;
      es?.close();
      if (pollTimer !== null) window.clearInterval(pollTimer);
      for (const t of timersRef.current.values()) window.clearTimeout(t);
      timersRef.current.clear();
    };
  }, [enqueueToast]);

  const handleOpenAction = useCallback(
    async (id: string, action: 'open' | 'reveal') => {
      try {
        await fetch('/__desktop/v1/drop/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, action }),
        });
      } catch {}
      dismissToast(id);
    },
    [dismissToast],
  );

  const handleCopyText = useCallback(async (item: IncomingDropToastItem) => {
    try {
      await navigator.clipboard.writeText(item.text || '');
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr));
      }, 2000);
    } catch {}
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-5 top-5 z-[96] flex w-[368px] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
    >
      {toasts.map((item) => {
        const device = item.deviceName || 'Android';
        const isScan = item.kind === 'scan';
        const isText = item.kind === 'text';
        const sizeLabel = formatDropSize(item.sizeBytes);
        const headline = isScan
          ? `📄 收到来自 ${device} 的扫描件：${item.name}（${item.pageCount || 1} 页）`
          : isText
            ? `📋 收到来自 ${device} 的剪贴板内容`
            : `📱 收到来自 ${device} 的文件：${item.name}${sizeLabel ? ` (${sizeLabel})` : ''}`;

        return (
          <div
            key={item.id}
            role="status"
            className="pointer-events-auto relative overflow-hidden rounded-2xl border border-indigo-400/25 bg-[#0c0e17]/90 p-3.5 text-zinc-100 shadow-[0_24px_64px_rgba(0,0,0,0.65),0_0_0_1px_rgba(129,140,248,0.16)] backdrop-blur-2xl"
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-400/70 to-transparent" />
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-indigo-300">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.9)]" />
                  <span>{isScan ? 'JackYun 扫描同步' : 'JackYun 隔空投送'}</span>
                  {item.subject ? (
                    <span className="rounded-full bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-200">
                      {item.subject}
                    </span>
                  ) : null}
                </div>
                <div className="break-words text-[13px] font-medium leading-snug text-white">
                  {headline}
                </div>
                {isText && item.text ? (
                  <p className="mt-1.5 line-clamp-2 rounded-lg bg-white/[0.05] px-2.5 py-1.5 text-xs text-zinc-300">
                    {item.text}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => dismissToast(item.id)}
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {isText ? (
                <button
                  type="button"
                  onClick={() => void handleCopyText(item)}
                  className="rounded-lg bg-indigo-500/90 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
                >
                  {copiedId === item.id ? '已复制 ✓' : '复制文本'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleOpenAction(item.id, 'open')}
                    className="rounded-lg bg-indigo-500/90 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
                  >
                    打开
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenAction(item.id, 'reveal')}
                    className="rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/[0.12]"
                  >
                    在访达中显示
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                className="ml-auto rounded-lg px-2.5 py-1.5 text-xs text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
              >
                关闭
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
