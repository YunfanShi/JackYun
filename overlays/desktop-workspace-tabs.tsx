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
  '/schedule': { zh: '日程与 CUE', en: 'CUE & Schedule' },
  '/study/tasks': { zh: '任务安排', en: 'Tasks' },
  '/notes': { zh: '知识库笔记', en: 'Notes Vault' },
  '/focus': { zh: '课表与专注', en: 'Focus & Timetable' },
  '/plugins': { zh: '扩展中心', en: 'Plugins' },
  '/settings': { zh: '设置', en: 'Settings' },
  '/music': { zh: '音乐', en: 'Music' },
  '/quiz': { zh: '智能刷题', en: 'Quiz' },
  '/review': { zh: '错题复习', en: 'Review' },
  '/practice-timer': { zh: '模考计时', en: 'Exam Timer' },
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

  // Never render nested tab bar inside our own right split-pane iframe
  const [isEmbedded, setIsEmbedded] = useState(false);
  useEffect(() => {
    try {
      setIsEmbedded(window.self !== window.top);
    } catch {
      setIsEmbedded(true);
    }
    try {
      const savedTabs = JSON.parse(window.sessionStorage.getItem(TABS_STORAGE_KEY) || '[]');
      if (Array.isArray(savedTabs) && savedTabs.length > 0) setTabs(savedTabs.slice(0, 8));
      const savedSplit = window.sessionStorage.getItem(SPLIT_STORAGE_KEY) || '';
      if (savedSplit.startsWith('/')) setSplitPath(savedSplit);
    } catch {}
  }, []);

  useEffect(() => {
    if (isEmbedded || !pathname.startsWith('/') || pathname.startsWith('/float/')) return;
    const meta = labelForPath(pathname);
    setTabs((prev) => {
      if (prev.some((t) => t.path === pathname)) return prev;
      const next = [...prev, { path: pathname, labelZh: meta.zh, labelEn: meta.en }].slice(-8);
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

  const isFullBleedRoute = pathname === '/ai' || pathname.startsWith('/ai/') || pathname === '/music' || pathname.startsWith('/music/') || pathname === '/music-sync';
  if (isEmbedded || isFullBleedRoute) return null;

  const activeWorkspace = workspaceForPath(pathname);

  return (
    <>
      {activeWorkspace && activeWorkspace.subTabs.length > 1 && (
        <div className="hidden h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--card-border)]/50 bg-[var(--card)]/40 px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:flex">
          <span className="mr-1.5 shrink-0 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            {isEn ? activeWorkspace.labelEn : activeWorkspace.label}
          </span>
          {activeWorkspace.subTabs.map((sub) => {
            const subActive = pathname === sub.href || pathname.startsWith(`${sub.href}/`);
            return (
              <button
                key={sub.href}
                type="button"
                onClick={() => router.push(sub.href)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  subActive
                    ? 'bg-[var(--brand)]/14 text-[var(--brand)]'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.06] hover:text-[var(--foreground)]'
                }`}
              >
                <span aria-hidden="true" className="material-icons-round text-[14px]">{sub.icon}</span>
                <span>{isEn ? sub.labelEn : sub.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="hidden h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--card-border)]/70 bg-transparent px-4 lg:flex">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabs.map((tab) => {
            const active = tab.path === pathname;
            return (
              <div
                key={tab.path}
                className={`group inline-flex max-w-[164px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--foreground)]/[0.09] text-[var(--foreground)]'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.05] hover:text-[var(--foreground)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => router.push(tab.path)}
                  className="truncate text-left"
                >
                  {isEn ? tab.labelEn : tab.labelZh}
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={isEn ? `Close ${tab.labelEn}` : `关闭 ${tab.labelZh}`}
                    onClick={() => closeTab(tab.path)}
                    className="grid h-4 w-4 shrink-0 place-items-center rounded opacity-0 transition-opacity hover:bg-[var(--foreground)]/[0.12] group-hover:opacity-100"
                  >
                    <span className="text-[11px] leading-none">×</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="relative flex shrink-0 items-center gap-1.5">
          {splitPath ? (
            <button
              type="button"
              onClick={() => applySplit('')}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/18 px-2.5 py-1 text-[11px] font-semibold text-indigo-500 dark:text-indigo-300"
              title={isEn ? 'Close right split pane' : '关闭右侧分屏'}
            >
              <span aria-hidden="true" className="material-icons-round text-[14px]">vertical_split</span>
              <span>{isEn ? 'Close Split' : '关闭分屏'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSplitMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--foreground)]/[0.06] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)]"
              title={isEn ? 'Open side-by-side split pane' : '开启右侧分屏（例如左 CUE + 右 AI / 笔记）'}
            >
              <span aria-hidden="true" className="material-icons-round text-[14px]">vertical_split</span>
              <span>{isEn ? 'Split Pane' : '右侧分屏'}</span>
            </button>
          )}
          {splitMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-xl border border-[var(--card-border)] bg-[var(--card-elevated)] p-1.5 shadow-2xl backdrop-blur-xl">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                {isEn ? 'Open on right' : '在右侧分屏打开'}
              </div>
              {SPLIT_PRESETS.map((preset) => (
                <button
                  key={preset.path}
                  type="button"
                  onClick={() => applySplit(preset.path)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.08]"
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
          className="fixed bottom-0 right-0 top-[5.75rem] z-30 hidden w-[42vw] min-w-[380px] max-w-[680px] flex-col border-l border-[var(--card-border)] bg-[var(--background)] shadow-2xl lg:flex"
        >
          <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--card-border)] bg-[var(--card)] px-3 text-[11px]">
            <div className="flex items-center gap-1.5">
              {SPLIT_PRESETS.map((p) => (
                <button
                  key={p.path}
                  type="button"
                  onClick={() => applySplit(p.path)}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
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
              className="rounded px-1.5 py-0.5 text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.1] hover:text-[var(--foreground)]"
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
