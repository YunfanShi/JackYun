'use client';
import { isRepositoryInitialized, workspaceStorage } from '@/lib/sync/repository';
import { CLOUD_STATE_APPLIED_EVENT } from '@/lib/local-workspace';

import { useEffect } from 'react';
import { installMicMusicDucking } from '@/lib/mic-music-ducking';

const THEME_KEY = 'jackyun_theme';

function readTheme(): 'light' | 'gray' | 'dark' {
  let saved: string | null = null;
  try {
    saved = isRepositoryInitialized() ? workspaceStorage.getItem(THEME_KEY) : localStorage.getItem(THEME_KEY);
  } catch {}
  return saved === 'light' || saved === 'gray' || saved === 'dark' ? saved : 'dark';
}

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    installMicMusicDucking();
    const broadcastToFrames = (theme: 'light' | 'gray' | 'dark') => {
      document.querySelectorAll('iframe').forEach((frame) => {
        try {
          frame.contentWindow?.postMessage({ type: 'jackyun-theme', theme }, window.location.origin);
        } catch {}
      });
    };

    const applyTheme = (explicitTheme?: string | null) => {
      const theme =
        explicitTheme === 'light' || explicitTheme === 'gray' || explicitTheme === 'dark'
          ? explicitTheme
          : readTheme();
      const root = document.documentElement;
      root.dataset.theme = theme;
      root.dataset.jyTheme = theme;
      root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
      root.classList.toggle('dark', theme !== 'light');
      broadcastToFrames(theme);
    };

    applyTheme();

    const onRepositoryChanged = (event: Event) => {
      const keys = (event as CustomEvent<{ keys?: string[] }>).detail?.keys;
      if (!keys || keys.includes(THEME_KEY)) applyTheme();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_KEY) applyTheme(event.newValue);
    };
    const onThemeChange = (event: Event) => {
      const next = (event as CustomEvent<{ theme?: string }>).detail?.theme;
      applyTheme(next);
    };
    const onFrameLoad = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLIFrameElement) {
        const theme = readTheme();
        try {
          target.contentWindow?.postMessage({ type: 'jackyun-theme', theme }, window.location.origin);
        } catch {}
      }
    };

    window.addEventListener(CLOUD_STATE_APPLIED_EVENT, onRepositoryChanged);
    window.addEventListener('storage', onStorage);
    window.addEventListener('jackyun-theme-change', onThemeChange);
    document.addEventListener('load', onFrameLoad, true);
    return () => {
      window.removeEventListener(CLOUD_STATE_APPLIED_EVENT, onRepositoryChanged);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('jackyun-theme-change', onThemeChange);
      document.removeEventListener('load', onFrameLoad, true);
    };
  }, []);

  return children;
}
