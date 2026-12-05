'use client';

import { useEffect, useState } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';
import { IDLE_MINUTES_KEY, IDLE_SETTINGS_EVENT, readIdleMinutes } from '@/lib/workspace-idle';

const IDLE_OPTIONS = [
  { value: 5, label: '5 分钟' },
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '60 分钟' },
  { value: 0, label: '关闭' },
];

export default function WorkspaceIdleSettings() {
  const [minutes, setMinutes] = useState(30);

  useEffect(() => {
    const refresh = () => setMinutes(readIdleMinutes());
    refresh();
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);

  function choose(value: number) {
    try {
      workspaceStorage.setItem(IDLE_MINUTES_KEY, String(value));
    } catch {}
    setMinutes(value);
    window.dispatchEvent(new Event(IDLE_SETTINGS_EVENT));
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-[var(--foreground)]">空闲多久后自动休眠</div>
        <div className="mt-0.5 text-xs leading-5 text-[var(--muted-foreground)]">
          休眠前自动落盘本机学习数据与快照，降低后台内存与 CPU 占用；恢复操作时即时唤醒。
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label="空闲休眠时长"
        className="inline-flex shrink-0 flex-wrap items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1"
      >
        {IDLE_OPTIONS.map((opt) => {
          const active = minutes === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => choose(opt.value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97] ${
                active
                  ? 'bg-[var(--foreground)] text-[var(--background)] shadow-sm'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
