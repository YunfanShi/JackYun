'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import type { DesktopPluginRecord } from './desktop-plugin-sdk-frame';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';
import DesktopGlobalFeedbackHost, { jyProgress } from '@/components/ui/desktop-global-feedback';
import DesktopQuickLanPill from '@/components/layout/desktop-topbar-lan-pill';
import { flushLanOutbox, hydrateLanWorkspaceNow, isRemoteLanOrigin } from '@/lib/desktop-lan-sync-engine';

const DesktopAiEverywhere = dynamic(() => import('@/components/ai/desktop-ai-everywhere'), { ssr: false });
const DesktopLanMobileDock = dynamic(() => import('@/components/layout/desktop-lan-mobile-dock'), { ssr: false });

export const PLUGINS_CHANGED_EVENT = 'jackyun-plugins-changed';
export const OPEN_PLUGIN_LAUNCHER_EVENT = 'jackyun-open-plugin-launcher';
export const OPEN_GUIDE_FLOAT_EVENT = 'jackyun-open-guide-float';

async function openNativeWindow(payload: Record<string, unknown>) {
  try {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Quiet
  }
}

type CommandItem = {
  id: string;
  group: 'system' | 'nav' | 'plugin';
  title: string;
  subtitle: string;
  icon: string;
  shortcut?: string;
  keywords: string;
  plugin?: DesktopPluginRecord;
  run: () => void | Promise<void>;
};

type IncomingDropToastItem = {
  id: string;
  direction: 'android-to-mac' | 'mac-to-android';
  kind: 'file' | 'image' | 'text' | 'scan';
  name: string;
  sizeBytes?: number;
  text?: string;
  deviceName?: string;
  pageCount?: number;
  subject?: string;
  createdAt: number;
};

function formatDropBytes(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function DesktopLanAirdropToast() {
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
      const timer = window.setTimeout(() => dismissToast(item.id), 18000);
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
              if (item.createdAt >= bootTs - 2000) enqueueToast(item);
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
      es.onerror = () => startFallbackPoll();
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
      window.setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 2000);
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
        const sizeLabel = formatDropBytes(item.sizeBytes);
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
                <div className="break-words text-[13px] font-medium leading-snug text-white">{headline}</div>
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

export default function DesktopPluginHost() {
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const t = DESKTOP_I18N[isEn ? 'en' : 'zh'];
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [mountMobileDock, setMountMobileDock] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const update = () => setMountMobileDock(mq.matches || isRemoteLanOrigin());
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);

  const loadPlugins = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const response = await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
      });
      if (!response.ok) return;
      const data = await response.json();
      setPlugins((data?.result?.packages || []).filter((pkg: DesktopPluginRecord) => pkg.kind === 'module'));
    } catch {
      // Quietly ignore
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    // On remote LAN browsers, skip local-only /packages (403), hydrate Mac SQLite + live timetable,
    // and auto-flush any queued offline mutations when connectivity returns.
    if (isRemoteLanOrigin()) {
      const pid = jyProgress.start({ title: '正在从 Mac 同步课表与错题…', percent: 40 });
      void hydrateLanWorkspaceNow((stage, detail) => {
        if (stage === 'syncing') jyProgress.update(pid, { detail, percent: 75 });
      }).then((res) => {
        if (res.ok) {
          jyProgress.done(pid, { title: '已与 Mac 同步完成', detail: `${res.courseCount} 门课 · ${res.cueCount} 张错题` });
        } else {
          jyProgress.done(pid, { title: '离线缓存模式', detail: '已启用离线队列，联网后自动补传' });
        }
      });
      const onOnline = () => void flushLanOutbox();
      window.addEventListener('online', onOnline);
      window.addEventListener('focus', onOnline);
      return () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('focus', onOnline);
      };
    }
    void loadPlugins();
    return undefined;
  }, [loadPlugins]);

  // Silent automatic update check on app launch (once per session, respects user toggle)
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    if (typeof window === 'undefined' || isRemoteLanOrigin()) return;
    try {
      if (window.localStorage.getItem('jackyun_auto_check_updates_v1') === '0') return;
      if (window.sessionStorage.getItem('jackyun_startup_update_checked_v1') === '1') return;
      window.sessionStorage.setItem('jackyun_startup_update_checked_v1', '1');
    } catch {
      return;
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch('/__desktop/v1/packages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'check-remote-updates' }),
          });
          if (!res.ok) return;
          const j = await res.json();
          const info = j?.result;
          if (!info?.ok || !info?.hasRelease) return;
          if (!info.coreUpdateAvailable && !info.portalUpdateAvailable) return;
          const tag = String(info.tagName || info.releaseVersion || 'latest');
          jyProgress.done(`startup-update-${tag}`, {
            title: isEn ? `New Version Available (${tag})` : `发现新版本 ${tag}`,
            detail: isEn
              ? 'Click to review polished release notes and update.'
              : '点击右侧按钮查看更新亮点并一键升级。',
            undoLabel: isEn ? 'Update' : '前往更新',
            onUndo: () => {
              router.push('/settings?tab=updates');
            },
          });
        } catch {
          // Offline or quiet fail on startup
        }
      })();
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [isEn, router]);

  useEffect(() => {
    if (launcherOpen) {
      setQuery('');
      setActiveIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [launcherOpen]);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    const onChanged = () => void loadPlugins();
    const onOpenLauncher = () => setLauncherOpen(true);
    const onOpenGuide = () => {
      void openNativeWindow({ action: 'toggle', preset: 'guide' });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const lower = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && (lower === 'k' || (event.shiftKey && lower === 'p'))) {
        event.preventDefault();
        setLauncherOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setLauncherOpen(false);
      }
    };
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    window.addEventListener(OPEN_PLUGIN_LAUNCHER_EVENT, onOpenLauncher);
    window.addEventListener(OPEN_GUIDE_FLOAT_EVENT, onOpenGuide);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
      window.removeEventListener(OPEN_PLUGIN_LAUNCHER_EVENT, onOpenLauncher);
      window.removeEventListener(OPEN_GUIDE_FLOAT_EVENT, onOpenGuide);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [loadPlugins]);

  const togglePlugin = useCallback(async (plugin: DesktopPluginRecord) => {
    const nextEnabled = !plugin.enabled;
    try {
      await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle', id: plugin.id, enabled: nextEnabled }),
      });
      if (plugin.ui?.surface === 'widget') {
        if (nextEnabled) {
          await openNativeWindow({
            action: 'open-plugin',
            pluginId: plugin.id,
            title: plugin.name,
            width: 320,
            height: 290,
          });
        } else {
          await openNativeWindow({ action: 'close', id: `float-plugin-${plugin.id}` });
        }
      }
      window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
    } catch {
      // Handled quietly
    }
  }, []);

  const commands = useMemo<CommandItem[]>(() => {
    const closeAnd = (fn: () => void | Promise<void>) => () => {
      setLauncherOpen(false);
      void fn();
    };

    const applyTheme = (theme: 'light' | 'gray' | 'dark') => {
      try {
        localStorage.setItem('jackyun_theme', theme);
        const key = 'jackyun_settings_appearance_preferences';
        const saved = JSON.parse(localStorage.getItem(key) || '{}') as Record<string, unknown>;
        localStorage.setItem(key, JSON.stringify({ ...saved, theme }));
        localStorage.setItem(`${key}__updated_at`, new Date().toISOString());
      } catch {
        // Ignore storage errors
      }
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme === 'light' ? 'light' : 'dark';
      document.querySelectorAll('iframe').forEach((frame) => {
        frame.contentWindow?.postMessage({ type: 'jackyun-theme', theme }, '*');
      });
    };

    const systemCommands: CommandItem[] = [
      {
        id: 'sys-island',
        group: 'system',
        title: isEn ? 'Toggle Dynamic Island' : '显示 / 隐藏课表灵动岛',
        subtitle: isEn ? 'Top-center floating timetable & live activity bar' : '顶部居中课表与任务实时活动浮岛',
        icon: 'picture_in_picture_alt',
        shortcut: '⌘⇧T',
        keywords: 'island timetable float 灵动岛 悬浮窗 课表',
        run: closeAnd(() => openNativeWindow({ action: 'toggle', preset: 'timetable' })),
      },
      {
        id: 'sys-ai-quick',
        group: 'system',
        title: isEn ? 'AI Quick Float Window' : 'AI 悬浮快问窗',
        subtitle: isEn ? 'Always-on-top instant AI assistant' : '置顶轻量 AI 问答小窗',
        icon: 'auto_awesome',
        shortcut: '⌘⇧A',
        keywords: 'ai quick float chat 快问 悬浮',
        run: closeAnd(() => openNativeWindow({ action: 'toggle', preset: 'ai-quick' })),
      },
      {
        id: 'sys-feynman-split',
        group: 'system',
        title: isEn ? 'ChatGPT Split-Screen Feynman Review' : 'ChatGPT 分屏费曼复习（自动联动）',
        subtitle: isEn ? 'Launch Chrome ChatGPT + right-hand synced CUE companion window' : '不开 Schedule 也能学 · 自动拉起 Chrome ChatGPT + 右侧同步题卡窗',
        icon: 'splitscreen',
        keywords: 'chatgpt feynman cue split review 分屏 费曼 复习 错题',
        run: closeAnd(async () => {
          await fetch('/__desktop/v1/companion/cue-quiz/launch-split', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ limit: 10, openChrome: true, openWindow: true }),
          }).catch(() => {});
        }),
      },
      {
        id: 'sys-focus-25',
        group: 'system',
        title: isEn ? 'Start 25m Pomodoro Focus' : '开启 25 分钟番茄专注',
        subtitle: isEn ? 'Quick 25-minute focus sprint with Dynamic Island' : '启动 25 分钟轻量番茄专注并同步灵动岛',
        icon: 'timer',
        keywords: 'focus pomodoro 25 sprint 专注 番茄 25分钟',
        run: closeAnd(async () => {
          await fetch('/__desktop/v1/focus', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'start', minutes: 25, label: isEn ? 'Pomodoro 25m' : '番茄专注 25m' }),
          }).catch(() => {});
          await openNativeWindow({ action: 'open', preset: 'timetable' });
        }),
      },
      {
        id: 'sys-focus-45',
        group: 'system',
        title: isEn ? 'Start 45m Deep Focus + Island' : '开启 45 分钟深度专注（联动灵动岛）',
        subtitle: isEn ? 'Activates Focus Shield & Keep-Awake automatically' : '启动专注管控、防休眠并唤出灵动岛',
        icon: 'shield',
        keywords: 'focus shield 45 deep 专注 深度',
        run: closeAnd(async () => {
          await fetch('/__desktop/v1/focus', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'start', minutes: 45, label: isEn ? 'Deep Focus 45m' : '深度专注 45m' }),
          }).catch(() => {});
          await openNativeWindow({ action: 'open', preset: 'timetable' });
        }),
      },
      {
        id: 'sys-focus-stop',
        group: 'system',
        title: isEn ? 'Stop Active Focus Session' : '结束当前专注会话',
        subtitle: isEn ? 'End active focus timer & release Focus Shield' : '停止进行中的专注倒计时并解除应用拦截',
        icon: 'stop_circle',
        keywords: 'focus stop end cancel 停止 结束 专注',
        run: closeAnd(async () => {
          await fetch('/__desktop/v1/focus', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'stop' }),
          }).catch(() => {});
        }),
      },
      {
        id: 'sys-check-updates',
        group: 'system',
        title: isEn ? 'Check for Updates' : '检查 JackYun 新版本',
        subtitle: isEn ? 'Query GitHub Releases for core & UI updates' : '立即检测 GitHub 最新版本与热更新包',
        icon: 'system_update_alt',
        keywords: 'update version release check 更新 新版本 升级',
        run: closeAnd(async () => {
          const id = jyProgress.start({
            title: isEn ? 'Checking for updates…' : '正在检查新版本…',
            percent: 40,
          });
          try {
            const res = await fetch('/__desktop/v1/packages', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'check-remote-updates' }),
            });
            const j = await res.json();
            const info = j?.result;
            if (!res.ok || !info?.ok) throw new Error(info?.error || '检查失败');
            if (info.coreUpdateAvailable || info.portalUpdateAvailable) {
              jyProgress.done(id, {
                title: isEn ? `Update available: ${info.tagName}` : `发现新版本 ${info.tagName}`,
                detail: isEn ? 'Open Settings → Updates to install.' : '点击前往更新面板查看详情并安装。',
                undoLabel: isEn ? 'Open' : '前往更新',
                onUndo: () => router.push('/settings?tab=updates'),
              });
            } else {
              jyProgress.done(id, {
                title: isEn ? 'You are up to date' : '当前已是最新版本',
                detail: info.tagName ? `${info.tagName}` : undefined,
              });
            }
          } catch (err) {
            jyProgress.fail(id, {
              title: isEn ? 'Update check failed' : '检查更新失败',
              detail: err instanceof Error ? err.message : undefined,
            });
          }
        }),
      },
      {
        id: 'sys-data-snapshot',
        group: 'system',
        title: isEn ? 'Create Local Data Snapshot' : '一键创建本地数据快照备份',
        subtitle: isEn ? 'Safely snapshot all SQLite study & focus databases' : '立即备份全部 SQLite 学习与专注数据库（自动保留最近 10 份）',
        icon: 'backup',
        keywords: 'backup snapshot sqlite data 备份 快照 数据',
        run: closeAnd(async () => {
          const id = jyProgress.start({
            title: isEn ? 'Creating SQLite snapshot…' : '正在创建本地数据快照…',
            percent: 45,
          });
          try {
            const res = await fetch('/__desktop/v1/diagnostics', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'create-data-snapshot' }),
            });
            const j = await res.json();
            if (!res.ok) throw new Error(j?.error || '备份失败');
            const snap = j?.result?.snapshot;
            jyProgress.done(id, {
              title: isEn ? 'Snapshot created' : '数据快照已创建',
              detail: snap ? `${snap.snapshotName} · ${snap.fileCount} DB` : undefined,
            });
          } catch (err) {
            jyProgress.fail(id, {
              title: isEn ? 'Snapshot failed' : '快照创建失败',
              detail: err instanceof Error ? err.message : undefined,
            });
          }
        }),
      },
      {
        id: 'sys-theme-light',
        group: 'system',
        title: isEn ? 'Switch Theme: Light' : '切换主题：浅色模式',
        subtitle: isEn ? 'Apply Light theme across workspace & embedded pages' : '一键应用浅色主题并同步所有内嵌页面',
        icon: 'light_mode',
        keywords: 'theme light white appearance 主题 浅色 亮色 白色',
        run: closeAnd(() => applyTheme('light')),
      },
      {
        id: 'sys-theme-gray',
        group: 'system',
        title: isEn ? 'Switch Theme: Gray' : '切换主题：深灰模式',
        subtitle: isEn ? 'Apply low-glare Gray theme across workspace & embedded pages' : '一键应用护眼深灰主题并同步所有内嵌页面',
        icon: 'contrast',
        keywords: 'theme gray grey appearance 主题 深灰 灰色',
        run: closeAnd(() => applyTheme('gray')),
      },
      {
        id: 'sys-theme-dark',
        group: 'system',
        title: isEn ? 'Switch Theme: Dark' : '切换主题：纯黑模式',
        subtitle: isEn ? 'Apply Dark theme across workspace & embedded pages' : '一键应用纯黑主题并同步所有内嵌页面',
        icon: 'dark_mode',
        keywords: 'theme dark black night appearance 主题 纯黑 黑色 深色 暗黑',
        run: closeAnd(() => applyTheme('dark')),
      },
      {
        id: 'sys-power',
        group: 'system',
        title: isEn ? 'Toggle macOS Keep-Awake (Caffeinate)' : '切换 macOS 系统防休眠（Caffeinate）',
        subtitle: isEn ? 'Prevent display and system sleep during study' : '学习或长任务期间保持屏幕常亮不休眠',
        icon: 'bolt',
        keywords: 'power caffeinate awake sleep 防休眠 常亮 电源',
        run: closeAnd(async () => {
          await fetch('/__desktop/v1/diagnostics', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'toggle-power' }),
          }).catch(() => {});
        }),
      },
      {
        id: 'sys-new-window',
        group: 'system',
        title: isEn ? 'Open New Workspace Window' : '新建独立工作台窗口',
        subtitle: isEn ? 'Multi-window macOS workspace' : '多窗口并行查看笔记、AI 与课表',
        icon: 'open_in_new',
        shortcut: '⌘N',
        keywords: 'new window multi workspace 新建 窗口',
        run: closeAnd(() => openNativeWindow({ action: 'new-window', path: '/dashboard', title: 'JackYun Desktop' })),
      },
      {
        id: 'sys-finder-data',
        group: 'system',
        title: isEn ? 'Reveal Data Folder in Finder' : '在 Finder 中打开本地数据目录',
        subtitle: isEn ? 'Inspect local SQLite databases & logs' : '查看本地 SQLite 数据库与运行日志',
        icon: 'folder_open',
        keywords: 'finder data dir sqlite logs 目录 数据 日志',
        run: closeAnd(async () => {
          await fetch('/__desktop/v1/diagnostics', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'open-data-dir' }),
          }).catch(() => {});
        }),
      },
      {
        id: 'sys-float-guard',
        group: 'system',
        title: isEn ? 'Toggle Focus Guard Window' : '显示 / 隐藏专注守护窗',
        subtitle: isEn ? 'Floating app-blocking status monitor' : '置顶应用拦截与专注状态窗',
        icon: 'security',
        shortcut: '⌘⇧F',
        keywords: 'guard focus window 守护 专注',
        run: closeAnd(() => openNativeWindow({ action: 'toggle', preset: 'focus-guard' })),
      },
      {
        id: 'sys-float-pomo',
        group: 'system',
        title: isEn ? 'Toggle Floating Pomodoro' : '显示 / 隐藏悬浮番茄钟',
        subtitle: isEn ? 'Compact Pomodoro timer widget' : '桌面迷你番茄计时小窗',
        icon: 'timer',
        shortcut: '⌘⇧O',
        keywords: 'pomodoro timer 番茄钟 计时',
        run: closeAnd(() => openNativeWindow({ action: 'toggle', preset: 'pomodoro' })),
      },
      {
        id: 'sys-reload-page',
        group: 'system',
        title: isEn ? 'Reload Current Page' : '重新加载当前页面',
        subtitle: isEn ? 'Refresh view while keeping all local SQLite data intact' : '刷新当前模块视图（本地数据完全保留）',
        icon: 'refresh',
        keywords: 'reload refresh 刷新 重载',
        run: closeAnd(() => window.location.reload()),
      },
    ];

    const navCommands: CommandItem[] = [
      { id: 'nav-dash', group: 'nav', title: isEn ? 'Today’s Dashboard' : '今日工作台', subtitle: '/dashboard', icon: 'space_dashboard', shortcut: '⌘1', keywords: 'dashboard home 首页 工作台', run: closeAnd(() => router.push('/dashboard')) },
      { id: 'nav-ai', group: 'nav', title: 'JackYunAI', subtitle: '/ai', icon: 'auto_awesome', shortcut: '⌘2', keywords: 'ai chat llm whisper agent 模型 对话', run: closeAnd(() => router.push('/ai')) },
      { id: 'nav-focus', group: 'nav', title: isEn ? 'Timetable & Focus Center' : '课表与专注中心', subtitle: '/focus', icon: 'shield', shortcut: '⌘3', keywords: 'focus timetable schedule 课表 专注', run: closeAnd(() => router.push('/focus')) },
      { id: 'nav-schedule', group: 'nav', title: isEn ? 'Schedule & CUE Bank' : '日程与 CUE 错题库', subtitle: '/schedule', icon: 'tune', shortcut: '⌘4', keywords: 'schedule cue review 错题 复习 日程', run: closeAnd(() => router.push('/schedule')) },
      { id: 'nav-plugins', group: 'nav', title: isEn ? 'Plugin Platform' : '插件与微内核中心', subtitle: '/plugins', icon: 'extension', shortcut: '⌘5', keywords: 'plugins extension 插件 扩展', run: closeAnd(() => router.push('/plugins')) },
      { id: 'nav-tasks', group: 'nav', title: isEn ? 'Task Workbench' : '任务工作台', subtitle: '/study/tasks', icon: 'checklist', shortcut: '⌘6', keywords: 'tasks todo stopwatch 任务 计时 四象限', run: closeAnd(() => router.push('/study/tasks')) },
      { id: 'nav-notes', group: 'nav', title: isEn ? 'Local Notes Vault' : '本地笔记库', subtitle: '/notes', icon: 'description', shortcut: '⌘7', keywords: 'notes markdown latex 笔记', run: closeAnd(() => router.push('/notes')) },
      { id: 'nav-practice-timer', group: 'nav', title: isEn ? 'Practice Timer' : '练习倒计时', subtitle: '/practice-timer', icon: 'hourglass_bottom', keywords: 'practice timer exam countdown 练习 倒计时 模考 计时', run: closeAnd(() => router.push('/practice-timer')) },
      { id: 'nav-countdown', group: 'nav', title: isEn ? 'Countdown' : '倒计时', subtitle: '/countdown', icon: 'schedule', keywords: 'countdown timer 倒计时', run: closeAnd(() => router.push('/countdown')) },
      { id: 'nav-igcountdown', group: 'nav', title: isEn ? 'Exam Countdown' : '考试倒计时', subtitle: '/igcountdown', icon: 'event_available', keywords: 'igcountdown igcse alevel exam 考试 倒计时', run: closeAnd(() => router.push('/igcountdown')) },
      { id: 'nav-vocab', group: 'nav', title: isEn ? 'Vocab Vault' : '词汇宝库', subtitle: '/vocab', icon: 'translate', keywords: 'vocab vocabulary words 词汇 单词 背词', run: closeAnd(() => router.push('/vocab')) },
      { id: 'nav-review', group: 'nav', title: isEn ? 'Spaced Review' : '间隔复习', subtitle: '/review', icon: 'history_edu', keywords: 'review spaced repetition anki 复习 记忆 错题', run: closeAnd(() => router.push('/review')) },
      { id: 'nav-md2word', group: 'nav', title: isEn ? 'Markdown to Word' : 'Markdown 转 Word', subtitle: '/md2word', icon: 'article', keywords: 'md2word markdown docx export word 转换 导出 批量', run: closeAnd(() => router.push('/md2word')) },
      { id: 'nav-settings', group: 'nav', title: isEn ? 'Settings & System Diagnostics' : '偏好设置与系统诊断', subtitle: '/settings', icon: 'settings', shortcut: '⌘,', keywords: 'settings diagnostics system backup lan 设置 诊断 备份 局域网', run: closeAnd(() => router.push('/settings')) },
    ];

    const pluginCommands: CommandItem[] = [];
    for (const plugin of plugins) {
      const runtimeTag = plugin.nativeApp
        ? plugin.nativeApp.kind === 'macos-app'
          ? (isEn ? 'Native macOS App' : 'macOS 原生软件')
          : plugin.nativeApp.kind === 'url-scheme'
            ? 'URL Scheme'
            : (isEn ? 'Native CLI / Script' : '原生 CLI / 脚本')
        : plugin.ui?.surface === 'widget'
          ? t.surfaceWidget
          : t.surfaceWorkspace;
      pluginCommands.push({
        id: `plugin-${plugin.id}`,
        group: 'plugin',
        title: plugin.name,
        subtitle: `${runtimeTag} · v${plugin.version || plugin.active || '1.0.0'}`,
        icon: plugin.ui?.icon || (plugin.nativeApp ? 'apps' : plugin.ui?.surface === 'widget' ? 'picture_in_picture_alt' : 'extension'),
        keywords: `${plugin.name} ${plugin.id} plugin widget native app 插件 原生软件 扫描`,
        plugin,
        run: closeAnd(() => {
          if (plugin.ui?.surface === 'widget') {
            void openNativeWindow({
              action: 'open-plugin',
              pluginId: plugin.id,
              title: plugin.name,
              width: 320,
              height: 290,
            });
          } else {
            router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`);
          }
        }),
      });

      if (plugin.enabled && Array.isArray(plugin.contributes?.commands)) {
        for (const cmd of plugin.contributes.commands) {
          pluginCommands.push({
            id: `plugin-cmd-${plugin.id}-${cmd.id}`,
            group: 'plugin',
            title: `${plugin.name}: ${cmd.title}`,
            subtitle: cmd.action === 'native-launch'
              ? (isEn ? 'Launch native software directly' : '直接启动原生软件进程')
              : cmd.action === 'drive-select-preset'
                ? (isEn ? 'Switch Google Drive quick-save preset' : '切换 Google Drive 快捷保存路径')
                : (isEn ? 'Plugin command' : '插件命令'),
            icon: cmd.icon || plugin.ui?.icon || 'bolt',
            shortcut: cmd.shortcut,
            keywords: `${plugin.name} ${plugin.id} ${cmd.title} ${cmd.id} native command 扫描 google drive`,
            run: closeAnd(async () => {
              if (cmd.action === 'native-launch') {
                await fetch('/__desktop/v1/packages', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'native-control',
                    id: plugin.id,
                    op: 'launch',
                    args: Array.isArray(cmd.args) ? cmd.args : [],
                  }),
                }).catch(() => {});
              } else if (cmd.action === 'drive-select-preset' && Array.isArray(cmd.args) && cmd.args[0]) {
                await fetch('/__desktop/v1/google-drive', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'select-preset', presetId: cmd.args[0] }),
                }).catch(() => {});
              } else {
                router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`);
              }
            }),
          });
        }
      }
    }

    return [...systemCommands, ...navCommands, ...pluginCommands];
  }, [isEn, plugins, router, t.surfaceWidget, t.surfaceWorkspace]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  const handlePaletteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      void filtered[activeIdx].run();
    }
  };

  return (
    <>
      {/* macOS Spotlight-style Global Command Palette (⌘K / ⌘⇧P) */}
      {launcherOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isEn ? 'Command Palette' : '全局命令面板'}
          className="fixed inset-0 z-[95] flex items-start justify-center bg-black/55 p-4 pt-[11vh] backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLauncherOpen(false);
          }}
        >
          <div className="jy-modal-in jy-glass w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--card-border)] shadow-[0_28px_80px_rgba(0,0,0,0.58)]">
            <div className="flex items-center gap-3 border-b border-[var(--card-border)] px-4 py-3">
              <span className="material-icons-round text-lg text-[var(--muted-foreground)]">search</span>
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handlePaletteKeyDown}
                placeholder={isEn ? 'Search pages, macOS controls, floating windows, plugins…' : '搜索功能模块、灵动岛、系统防休眠、Finder 或插件…'}
                className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
              />
              <kbd className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]">
                ESC
              </kbd>
            </div>

            <div className="max-h-[54vh] overflow-y-auto p-2.5">
              {filtered.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--card-border)] p-8 text-center text-xs text-[var(--muted-foreground)]">
                  {isEn ? 'No matching commands or plugins' : '未找到匹配的命令或插件'}
                </div>
              ) : (
                <div className="space-y-1">
                  {filtered.map((item, idx) => {
                    const isSelected = idx === activeIdx;
                    return (
                      <div
                        key={item.id}
                        onMouseEnter={() => setActiveIdx(idx)}
                        className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2 transition-colors ${
                          isSelected
                            ? 'bg-[var(--foreground)]/[0.08] text-[var(--foreground)]'
                            : 'text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.04]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void item.run()}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]">
                            <span className="material-icons-round text-base">{item.icon}</span>
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium">{item.title}</div>
                            <div className="truncate text-[11px] text-[var(--muted-foreground)]">{item.subtitle}</div>
                          </div>
                        </button>

                        {item.plugin ? (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={item.plugin.enabled}
                            onClick={() => void togglePlugin(item.plugin!)}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                              item.plugin.enabled ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/30'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-sm transition-transform ${
                                item.plugin.enabled
                                  ? 'translate-x-[18px] bg-[var(--background)]'
                                  : 'translate-x-1 bg-white'
                              }`}
                            />
                          </button>
                        ) : item.shortcut ? (
                          <kbd className="shrink-0 rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]">
                            {item.shortcut}
                          </kbd>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-[11px] text-[var(--muted-foreground)]">
              <span>↑↓ {isEn ? 'Navigate' : '选择'} · ↵ {isEn ? 'Run' : '执行'} · ⌘K / ⌘⇧P</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setLauncherOpen(false);
                    router.push('/settings');
                  }}
                  className="hover:text-[var(--foreground)]"
                >
                  {isEn ? 'System Health' : '系统健康'} →
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLauncherOpen(false);
                    router.push('/plugins?tab=creator');
                  }}
                  className="font-medium text-[var(--foreground)] hover:underline"
                >
                  {t.tabCreator}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <DesktopQuickLanPill />
      {mountMobileDock && <DesktopLanMobileDock />}
      <DesktopLanAirdropToast />
      <DesktopGlobalFeedbackHost />
      <DesktopAiEverywhere />
    </>
  );
}
