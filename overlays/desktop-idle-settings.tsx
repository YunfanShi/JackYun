'use client';

import { useEffect, useState } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';
import { IDLE_MINUTES_KEY, IDLE_SETTINGS_EVENT, readIdleMinutes } from '@/lib/workspace-idle';
import { useLanguage } from '@/components/language-provider';

const IDLE_OPTIONS = [
  { value: 5, labelZh: '5 分钟', labelEn: '5 min' },
  { value: 15, labelZh: '15 分钟', labelEn: '15 min' },
  { value: 30, labelZh: '30 分钟', labelEn: '30 min' },
  { value: 60, labelZh: '60 分钟', labelEn: '60 min' },
  { value: 0, labelZh: '关闭', labelEn: 'Off' },
];

export default function WorkspaceIdleSettings() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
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
        <div className="text-sm font-medium text-[var(--foreground)]">
          {isEn ? 'Auto-sleep after inactivity' : '空闲多久后自动休眠'}
        </div>
        <div className="mt-0.5 text-xs leading-5 text-[var(--muted-foreground)]">
          {isEn
            ? 'Flushes local study data and snapshots before sleeping to reduce memory & CPU usage; wakes instantly on interaction.'
            : '休眠前自动落盘本机学习数据与快照，降低后台内存与 CPU 占用；恢复操作时即时唤醒。'}
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label={isEn ? 'Idle sleep timeout' : '空闲休眠时长'}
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
              {isEn ? opt.labelEn : opt.labelZh}
            </button>
          );
        })}
      </div>
    </div>
  );
}
