'use client';

import { useLanguage } from '@/components/language-provider';

export default function LanguageSwitcher() {
  const { lang, setLanguage } = useLanguage();

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-[var(--foreground)]">界面显示语言</div>
        <div className="mt-0.5 text-xs leading-5 text-[var(--muted-foreground)]">
          即时切换桌面端菜单与核心界面的语言，无需重启应用。
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label="界面语言"
        className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1"
      >
        {[
          { id: 'zh' as const, label: '简体中文' },
          { id: 'en' as const, label: 'English' },
        ].map((item) => {
          const active = lang === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setLanguage(item.id)}
              className={`rounded-lg px-4 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97] ${
                active
                  ? 'bg-[var(--foreground)] text-[var(--background)] shadow-sm'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
