'use client';

import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';

export default function LanguageSwitcher() {
  const { lang, setLanguage } = useLanguage();
  const t = DESKTOP_I18N[lang === 'en' ? 'en' : 'zh'];

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-[var(--foreground)]">{t.langSettingTitle}</div>
        <div className="mt-0.5 text-xs leading-5 text-[var(--muted-foreground)]">{t.langSettingDesc}</div>
      </div>

      <div
        role="radiogroup"
        aria-label={t.langSettingTitle}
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
