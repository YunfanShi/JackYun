'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useDesktopT } from '@/lib/desktop-i18next';

interface WindowTarget {
  path: string;
  icon: string;
  zh: string;
  en: string;
}

const QUICK_WINDOW_TARGETS: WindowTarget[] = [
  { path: '/dashboard', icon: 'space_dashboard', zh: '工作台首页', en: 'Dashboard' },
  { path: '/ai', icon: 'auto_awesome', zh: 'JackYun AI 工作台', en: 'JackYun AI' },
  { path: '/schedule', icon: 'calendar_month', zh: '日程与 CUE 错题库', en: 'Schedule & CUE' },
  { path: '/study/tasks', icon: 'checklist', zh: '任务安排', en: 'Task Planner' },
  { path: '/focus', icon: 'shield', zh: '课表与专注', en: 'Timetable & Focus' },
  { path: '/notes', icon: 'edit_note', zh: '本地笔记库', en: 'Notes Vault' },
  { path: '/pomodoro', icon: 'timer', zh: '番茄钟', en: 'Pomodoro' },
  { path: '/mock-portal', icon: 'quiz', zh: 'Mock 刷题', en: 'Mock Portal' },
  { path: '/vocab', icon: 'menu_book', zh: '词汇宝库', en: 'Vocab Treasury' },
  { path: '/study', icon: 'school', zh: '学习计划', en: 'Study Plan' },
  { path: '/plugins', icon: 'extension', zh: '插件平台', en: 'Plugins' },
];

async function spawnWorkspaceWindow(path: string, title: string) {
  try {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'new-window',
        path,
        title,
        width: 1280,
        height: 840,
      }),
    });
  } catch {
    window.open(path, '_blank', 'noopener');
  }
}

export default function DesktopNewWindowButton() {
  const { isEn, t } = useDesktopT('window');
  const pathname = usePathname() || '/dashboard';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        const currentPath = `${window.location.pathname}${window.location.search || ''}` || '/dashboard';
        void spawnWorkspaceWindow(currentPath, t('newWindowTitle'));
      } else if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    const onClickOutside = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [t]);

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  const handleOpen = async (path: string, label: string) => {
    setOpen(false);
    setBusy(true);
    try {
      await spawnWorkspaceWindow(path, `JackYun · ${label}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        title={t('tooltip')}
        aria-label={t('newWindow')}
        aria-expanded={open}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs font-medium text-[var(--foreground)] transition-all hover:border-[var(--foreground)]/25 sm:px-3"
      >
        <span aria-hidden="true" className="material-icons-round text-base text-[var(--foreground)]">
          open_in_new
        </span>
        <span className="hidden sm:inline">{t('newWindow')}</span>
        <kbd className="hidden rounded bg-[var(--card)] px-1 text-[10px] text-[var(--muted-foreground)] md:inline">
          ⌘⇧N
        </kbd>
      </button>

      {open && (
        <div
          role="menu"
          className="jy-modal-in jy-glass absolute right-0 top-11 z-[110] w-64 overflow-hidden rounded-2xl border border-[var(--card-border)] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.35)]"
        >
          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[var(--muted-foreground)]">
            {t('menuTitle')}
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() =>
              void handleOpen(
                `${window.location.pathname}${window.location.search || ''}` || pathname,
                t('workspace'),
              )
            }
            className="flex w-full items-center gap-2.5 rounded-xl bg-[var(--foreground)]/8 px-2.5 py-2 text-left text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--foreground)]/14"
          >
            <span aria-hidden="true" className="material-icons-round text-base text-[var(--brand)]">
              tab_duplicate
            </span>
            <span className="flex-1 truncate">{t('duplicateCurrent')}</span>
          </button>

          <div className="my-1.5 border-t border-[var(--card-border)]" />

          <div className="max-h-72 space-y-0.5 overflow-y-auto">
            {QUICK_WINDOW_TARGETS.map((item) => (
              <button
                key={item.path}
                type="button"
                role="menuitem"
                onClick={() => void handleOpen(item.path, isEn ? item.en : item.zh)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
              >
                <span aria-hidden="true" className="material-icons-round text-base text-[var(--muted-foreground)]">
                  {item.icon}
                </span>
                <span className="flex-1 truncate">{isEn ? item.en : item.zh}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
