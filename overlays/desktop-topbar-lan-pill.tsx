'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { jyProgress, jyToast } from '@/components/ui/desktop-global-feedback';

interface LanHostStatus {
  running: boolean;
  port?: number;
  pin?: string;
  primaryUrl?: string;
  urls?: string[];
  qrSvgDataUrl?: string;
  clientCount?: number;
}

export default function DesktopQuickLanPill() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<LanHostStatus | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/lan-host', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      if (j?.result) setStatus(j.result);
    } catch {
      // Quiet when not running under Desktop
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    void fetchStatus();
    const timer = window.setInterval(() => {
      if (!document.hidden) void fetchStatus();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [fetchStatus]);

  useEffect(() => {
    if (!open) return;
    void fetchStatus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, fetchStatus]);

  const toggleLan = async () => {
    if (busy) return;
    const willStart = !status?.running;
    setBusy(true);
    const pid = jyProgress.start({
      title: willStart ? '正在开启 LAN 局域网主机…' : '正在关闭 LAN 局域网主机…',
      percent: 45,
    });
    try {
      const res = await fetch('/__desktop/v1/lan-host', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: willStart ? 'start' : 'stop' }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
      if (j?.result) setStatus(j.result);
      jyProgress.done(pid, {
        title: willStart ? 'LAN 局域网主机已开启' : 'LAN 局域网主机已关闭',
        detail: willStart && j?.result?.primaryUrl ? `${j.result.primaryUrl} · PIN ${j.result.pin}` : undefined,
      });
    } catch (err) {
      jyProgress.fail(pid, {
        title: 'LAN 切换失败',
        detail: err instanceof Error ? err.message : '无法操作局域网主机',
      });
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action: 'rotate-pin' | 'kick-all', okMsg: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/__desktop/v1/lan-host', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
      if (j?.result) setStatus(j.result);
      jyToast(okMsg);
    } catch (err) {
      jyProgress.fail(`lan-act-${Date.now()}`, {
        title: '操作失败',
        detail: err instanceof Error ? err.message : '请重试',
      });
    } finally {
      setBusy(false);
    }
  };

  if (!mounted || typeof document === 'undefined' || process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') {
    return null;
  }

  const running = Boolean(status?.running);
  const clients = Number(status?.clientCount || 0);

  return createPortal(
    <>
      {open && (
        <div
          style={{
            backgroundColor: 'color-mix(in srgb, var(--card) 82%, transparent)',
            backdropFilter: 'blur(44px) saturate(185%)',
            WebkitBackdropFilter: 'blur(44px) saturate(185%)',
          }}
          className="jy-ai-quick-panel fixed bottom-[74px] right-[136px] z-[212] w-[300px] rounded-[24px] border border-[var(--card-border-hover)] p-4 text-xs text-[var(--foreground)] shadow-[0_24px_64px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.14)]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${running ? 'bg-emerald-400' : 'bg-[var(--muted-foreground)]/40'}`} />
              <span className="font-semibold">LAN 局域网主机</span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggleLan()}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                running
                  ? 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25'
                  : 'bg-[var(--foreground)] text-[var(--background)]'
              }`}
            >
              {busy ? '处理中…' : running ? '关闭' : '一键开启'}
            </button>
          </div>

          {running ? (
            <div className="mt-3 space-y-2.5">
              {status?.qrSvgDataUrl && (
                <div className="flex justify-center rounded-2xl bg-white p-2.5">
                  <img src={status.qrSvgDataUrl} alt="LAN 扫码直连二维码" className="h-32 w-32" />
                </div>
              )}
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--foreground)]/[0.04] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11px]">{status?.primaryUrl || `:${status?.port || 45820}`}</span>
                  {status?.primaryUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(status.primaryUrl || '');
                        jyToast('已复制局域网地址');
                      }}
                      className="shrink-0 text-[10.5px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      复制
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-[var(--muted-foreground)]">
                    PIN：<strong className="font-mono text-[var(--foreground)]">{status?.pin || '------'}</strong>
                  </span>
                  <span className="text-[var(--muted-foreground)]">在线 {clients} 台</span>
                </div>
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction('rotate-pin', '已刷新 6 位配对码')}
                  className="flex-1 rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.04] py-1 text-[11px] font-medium hover:bg-[var(--foreground)]/[0.1]"
                >
                  刷新 PIN
                </button>
                <button
                  type="button"
                  disabled={busy || clients === 0}
                  onClick={() => void runAction('kick-all', '已断开全部远程设备')}
                  className="flex-1 rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.04] py-1 text-[11px] font-medium hover:bg-[var(--foreground)]/[0.1] disabled:opacity-40"
                >
                  断开设备
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-2.5 text-[11px] leading-5 text-[var(--muted-foreground)]">
              开启后，同 Wi-Fi 的手机、平板与 Android 扫码即可免密直连全功能 JackYun 工作台与本地 AI。
            </p>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-[var(--card-border)]/70 pt-2.5 text-[11px]">
            <Link
              href="/settings"
              onClick={() => setOpen(false)}
              className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              完整局域网设置 →
            </Link>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              收起
            </button>
          </div>
        </div>
      )}

      {/* Persistent Compact Obsidian Glass LAN Pill beside AI Quick-Ask */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="LAN 局域网全功能共享主机快捷开关"
        title={running ? `LAN 共享运行中（在线 ${clients} 台）· 点击查看二维码` : '点击快速开启 LAN 局域网共享主机'}
        style={{
          backgroundColor: 'color-mix(in srgb, var(--card) 78%, transparent)',
          backdropFilter: 'blur(32px) saturate(180%)',
          WebkitBackdropFilter: 'blur(32px) saturate(180%)',
        }}
        className="fixed bottom-5 right-[136px] z-[209] flex h-11 items-center gap-1.5 rounded-full border border-[var(--card-border-hover)] px-3.5 text-xs font-semibold text-[var(--foreground)] shadow-[0_14px_38px_rgba(0,0,0,0.34),inset_0_1px_0_rgba(255,255,255,0.16)]"
      >
        <span className={`h-2 w-2 rounded-full ${running ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-[var(--muted-foreground)]/45'}`} />
        <span>LAN</span>
        {running && clients > 0 && (
          <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
            {clients}
          </span>
        )}
      </button>
    </>,
    document.body,
  );
}
