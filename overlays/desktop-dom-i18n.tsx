'use client';

import { useEffect, useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';
import { getStoredLanguage, STORAGE_KEY } from '@/lib/i18n';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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

  // Synchronous pre-paint pass on route navigation so English never flashes Chinese
  useIsoLayoutEffect(() => {
    const lang = getStoredLanguage();
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    if (lang === 'en' && window.__jackyunBilingual?.apply && document.body) {
      window.__jackyunBilingual.apply(document.body);
    }
  }, [pathname]);

  useEffect(() => {
    const sync = (next?: string, force = false) => {
      const lang = next === 'en' || next === 'zh' ? next : getStoredLanguage();
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      if (force && window.__jackyunBilingual?.setLang) {
        window.__jackyunBilingual.setLang(lang);
      } else if (window.__jackyunBilingual?.apply && document.body) {
        window.__jackyunBilingual.apply(document.body);
      } else {
        window.__jackyunLanguage?.(lang);
      }
    };

    sync();
    // Lightweight follow-up for async client fetches
    const t1 = window.setTimeout(() => {
      if (getStoredLanguage() === 'en') window.__jackyunBilingual?.apply(document.body);
    }, 250);

    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<{ language?: string }>).detail?.language;
      sync(next, true);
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
      window.removeEventListener('jackyun-language-change', onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, [pathname]);

  return null;
}
