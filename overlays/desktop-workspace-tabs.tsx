'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLanguage } from '@/components/language-provider';
import { workspaceForPath } from '@/lib/navigation';

interface WorkspaceTab {
  path: string;
  labelZh: string;
  labelEn: string;
}

const ROUTE_LABELS: Record<string, { zh: string; en: string }> = {
  '/dashboard': { zh: '首页', en: 'Home' },
  '/ai': { zh: 'AI 工作台', en: 'AI Workspace' },
  '/schedule': { zh: 'CUE 复习', en: 'CUE' },
  '/study/tasks': { zh: '任务', en: 'Tasks' },
  '/notes': { zh: '笔记库', en: 'Notes' },
  '/focus': { zh: '专注', en: 'Focus' },
  '/userscripts': { zh: '扩展', en: 'Plugins' },
  '/settings': { zh: '设置', en: 'Settings' },
  '/music': { zh: '音乐', en: 'Music' },
  '/quiz': { zh: '刷题', en: 'Quiz' },
  '/review': { zh: '错题', en: 'Review' },
  '/practice-timer': { zh: '模考计时', en: 'Exam Board' },
};

const SPLIT_PRESETS: Array<{ path: string; zh: string; en: string; icon: string }> = [
  { path: '/ai', zh: 'AI 工作台', en: 'AI Chat', icon: 'auto_awesome' },
  { path: '/notes', zh: '本地笔记', en: 'Notes', icon: 'edit_note' },
  { path: '/schedule', zh: 'CUE 复习', en: 'CUE', icon: 'style' },
  { path: '/focus', zh: '专注计时', en: 'Focus', icon: 'timer' },
];

const TABS_STORAGE_KEY = 'jackyun_workspace_tabs_v1';
const SPLIT_STORAGE_KEY = 'jackyun_workspace_split_v1';

function labelForPath(pathname: string): { zh: string; en: string } {
  if (ROUTE_LABELS[pathname]) return ROUTE_LABELS[pathname];
  const seg = pathname.split('/').filter(Boolean).pop() || 'dashboard';
  const pretty = seg.charAt(0).toUpperCase() + seg.slice(1);
  return { zh: pretty, en: pretty };
}

export default function DesktopWorkspaceTabs() {
  const pathname = usePathname() || '/dashboard';
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [splitPath, setSplitPath] = useState<string>('');
  const [splitMenuOpen, setSplitMenuOpen] = useState(false);

  const [isEmbedded, setIsEmbedded] = useState(false);
  useEffect(() => {
    try {
      setIsEmbedded(window.self !== window.top);
    } catch {
      setIsEmbedded(true);
    }
    try {
      const savedTabs = JSON.parse(window.sessionStorage.getItem(TABS_STORAGE_KEY) || '[]');
      if (Array.isArray(savedTabs) && savedTabs.length > 0) setTabs(savedTabs.slice(0, 6));
      const savedSplit = window.sessionStorage.getItem(SPLIT_STORAGE_KEY) || '';
      if (savedSplit.startsWith('/')) setSplitPath(savedSplit);
    } catch {}
  }, []);

  useEffect(() => {
    if (isEmbedded || !pathname.startsWith('/') || pathname.startsWith('/float/')) return;
    const meta = labelForPath(pathname);
    setTabs((prev) => {
      if (prev.some((t) => t.path === pathname)) return prev;
      const next = [...prev, { path: pathname, labelZh: meta.zh, labelEn: meta.en }].slice(-6);
      try { window.sessionStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, [pathname, isEmbedded]);

  const closeTab = (targetPath: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((t) => t.path === targetPath);
      const next = prev.filter((t) => t.path !== targetPath);
      try { window.sessionStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(next)); } catch {}
      if (targetPath === pathname && next.length > 0) {
        const fallback = next[Math.max(0, idx - 1)] || next[0];
        router.push(fallback.path);
      }
      return next;
    });
  };

  const applySplit = (nextPath: string) => {
    setSplitPath(nextPath);
    setSplitMenuOpen(false);
    try {
      if (nextPath) window.sessionStorage.setItem(SPLIT_STORAGE_KEY, nextPath);
      else window.sessionStorage.removeItem(SPLIT_STORAGE_KEY);
    } catch {}
  };

  const isMusicFullBleed = pathname === '/music' || pathname.startsWith('/music/') || pathname === '/music-sync';
  if (isEmbedded || isMusicFullBleed) return null;

  const activeWorkspace = workspaceForPath(pathname);
  const subTabs = activeWorkspace && activeWorkspace.subTabs.length > 1 ? activeWorkspace.subTabs : [];
  const showRecentTabs = subTabs.length === 0 && tabs.length > 1;

  // Hide bar completely on /ai unless split pane is active (keeps AI workspace ultra-clean)
  if (pathname === '/ai' && !splitPath) return null;

  return (
    <>
      <div className="hidden shrink-0 items-center justify-between gap-3 px-4 pb-1.5 pt-1.5 sm:px-6 lg:flex lg:px-8">
        {/* Single clean frameless glass pill strip: contextual sub-tabs OR recent tabs */}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {subTabs.length > 0 ? (
            <div className="inline-flex items-center gap-0.5 rounded-full border border-black/[0.06] bg-black/[0.035] p-0.5 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.045]">
              {subTabs.map((sub) => {
                const subActive = pathname === sub.href || pathname.startsWith(`${sub.href}/`);
                return (
                  <button
                    key={sub.href}
                    type="button"
                    onClick={() => router.push(sub.href)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all duration-150 ${
                      subActive
                        ? 'bg-white text-zinc-900 shadow-[0_1px_4px_rgba(0,0,0,0.08)] dark:bg-white/[0.13] dark:text-white dark:shadow-[0_1px_8px_rgba(0,0,0,0.28)]'
                        : 'text-[var(--muted-foreground)] hover:bg-black/[0.04] hover:text-[var(--foreground)] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <span aria-hidden="true" className={`material-icons-round text-[13.5px] ${subActive ? 'opacity-95' : 'opacity-70'}`}>{sub.icon}</span>
                    <span>{isEn ? sub.labelEn : sub.label}</span>
                  </button>
                );
              })}
            </div>
          ) : showRecentTabs ? (
            <div className="inline-flex items-center gap-0.5 rounded-full border border-black/[0.06] bg-black/[0.03] p-0.5 backdrop-blur-md dark:border-white/[0.07] dark:bg-white/[0.04]">
              {tabs.map((tab) => {
                const active = tab.path === pathname;
                return (
                  <div
                    key={tab.path}
                    className={`group inline-flex max-w-[140px] shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all duration-150 ${
                      active
                        ? 'bg-white text-zinc-900 shadow-sm dark:bg-white/[0.12] dark:text-white'
                        : 'text-[var(--muted-foreground)] hover:bg-black/[0.04] hover:text-[var(--foreground)] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <button type="button" onClick={() => router.push(tab.path)} className="truncate text-left">
                      {isEn ? tab.labelEn : tab.labelZh}
                    </button>
                    {tabs.length > 1 && (
                      <button
                        type="button"
                        aria-label={isEn ? `Close ${tab.labelEn}` : `关闭 ${tab.labelZh}`}
                        onClick={() => closeTab(tab.path)}
                        className="grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full opacity-0 transition-opacity hover:bg-[var(--foreground)]/[0.15] group-hover:opacity-100"
                      >
                        <span className="text-[10px] leading-none">×</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div />
          )}
        </div>

        {/* Compact Split Pane Pill */}
        <div className="relative flex shrink-0 items-center">
          {splitPath ? (
            <button
              type="button"
              onClick={() => applySplit('')}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-400/30 bg-indigo-500/18 px-3 py-1 text-[11px] font-semibold text-indigo-300 backdrop-blur-md transition-colors hover:bg-indigo-500/25"
              title={isEn ? 'Close right split pane' : '关闭右侧分屏'}
            >
              <span aria-hidden="true" className="material-icons-round text-[13.5px]">vertical_split</span>
              <span>{isEn ? 'Close Split' : '关闭分屏'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSplitMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-black/[0.06] bg-black/[0.035] px-3 py-1 text-[11px] font-medium text-[var(--muted-foreground)] backdrop-blur-md transition-colors hover:bg-black/[0.07] hover:text-[var(--foreground)] dark:border-white/[0.08] dark:bg-white/[0.045] dark:hover:bg-white/[0.09]"
              title={isEn ? 'Open side-by-side split pane' : '开启右侧分屏（如左 CUE + 右 AI / 笔记）'}
            >
              <span aria-hidden="true" className="material-icons-round text-[13.5px]">vertical_split</span>
              <span>{isEn ? 'Split' : '分屏'}</span>
            </button>
          )}
          {splitMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-2xl border border-[var(--card-border)] bg-[var(--card-elevated)] p-1.5 shadow-2xl backdrop-blur-xl">
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                {isEn ? 'Open on right' : '在右侧分屏打开'}
              </div>
              {SPLIT_PRESETS.map((preset) => (
                <button
                  key={preset.path}
                  type="button"
                  onClick={() => applySplit(preset.path)}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.08]"
                >
                  <span aria-hidden="true" className="material-icons-round text-[15px] text-[var(--muted-foreground)]">
                    {preset.icon}
                  </span>
                  <span>{isEn ? preset.en : preset.zh}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {splitPath && (
        <aside
          aria-label={isEn ? 'Right split workspace pane' : '右侧分屏工作区'}
          className="fixed bottom-0 right-0 top-[5.25rem] z-30 hidden w-[42vw] min-w-[380px] max-w-[680px] flex-col border-l border-[var(--card-border)] bg-[var(--background)] shadow-2xl lg:flex"
        >
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--card-border)] bg-[var(--card)] px-3 text-[11px]">
            <div className="flex items-center gap-1">
              {SPLIT_PRESETS.map((p) => (
                <button
                  key={p.path}
                  type="button"
                  onClick={() => applySplit(p.path)}
                  className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                    splitPath === p.path
                      ? 'bg-[var(--foreground)]/[0.12] text-[var(--foreground)]'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {isEn ? p.en : p.zh}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => applySplit('')}
              className="rounded-full px-2 py-0.5 text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.1] hover:text-[var(--foreground)]"
              aria-label={isEn ? 'Close split pane' : '关闭分屏'}
            >
              ×
            </button>
          </div>
          <iframe
            src={splitPath}
            title={isEn ? 'JackYun Split Workspace' : 'JackYun 分屏工作区'}
            className="min-h-0 flex-1 w-full border-0 bg-[var(--background)]"
          />
        </aside>
      )}
    </>
  );
}
