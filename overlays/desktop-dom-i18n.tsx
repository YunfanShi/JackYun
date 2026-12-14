'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { getStoredLanguage, STORAGE_KEY } from '@/lib/i18n';

declare global {
  interface Window {
    __jackyunLanguage?: (lang: 'zh' | 'en') => void;
    __jackyunBilingual?: {
      getLang: () => 'zh' | 'en';
      setLang: (lang: 'zh' | 'en') => void;
      apply: (root?: Node | null) => void;
      translate: (text: string, lang?: 'zh' | 'en') => string;
    };
  }
}

export default function DesktopDomI18n() {
  const pathname = usePathname();

  useEffect(() => {
    const sync = (next?: string, force = false) => {
      const lang = next === 'en' || next === 'zh' ? next : getStoredLanguage();
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      if (force && window.__jackyunBilingual?.setLang) {
        window.__jackyunBilingual.setLang(lang);
      } else {
        window.__jackyunLanguage?.(lang);
      }
    };

    sync();
    // Re-run after React hydration & async client data fetches settle
    const t1 = window.setTimeout(() => window.__jackyunBilingual?.apply(), 220);
    const t2 = window.setTimeout(() => window.__jackyunBilingual?.apply(), 750);

    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<{ language?: string }>).detail?.language;
      sync(next, true);
      window.setTimeout(() => window.__jackyunBilingual?.apply(), 250);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === 'en' || e.newValue === 'zh')) {
        sync(e.newValue, true);
      }
    };

    window.addEventListener('jackyun-language-change', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('jackyun-language-change', onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, [pathname]);

  return null;
}
