'use client';

import { useEffect, useRef } from 'react';

const prefix = 'jackyun-desktop-activity-v1:';
const lifetimeMs = 17 * 60_000;

export type ActivitySource = 'whisper' | 'lan-drop' | 'pomodoro' | 'ai' | 'custom';

export type ActivityStatus = {
  label: string;
  subtitle?: string;
  pct?: number;
  path?: string;
  accent?: string;
  icon?: string;
};

export type StoredActivityRecord = ActivityStatus & {
  id: string;
  source: ActivitySource;
  expiresAt: number;
};

const SOURCE_PRIORITY: Record<ActivitySource, number> = {
  'lan-drop': 1,
  whisper: 2,
  pomodoro: 3,
  ai: 4,
  custom: 5,
};

export function isDesktopActivityKey(key: string | null) {
  return key === null || key.startsWith(prefix);
}

export function publishDesktopLiveActivity(source: ActivitySource, ownerId: string, status: ActivityStatus | null) {
  const key = `${prefix}${source}:${ownerId}`;
  try {
    if (!status?.label) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(
      key,
      JSON.stringify({
        label: status.label,
        subtitle: status.subtitle,
        pct: status.pct,
        path: status.path,
        accent: status.accent,
        icon: status.icon,
        expiresAt: Date.now() + lifetimeMs,
      }),
    );
  } catch {
    // Storage unavailable.
  }
}

export function summonDesktopIsland() {
  void fetch('/__desktop/v1/windows', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open', preset: 'timetable' }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

export function useDesktopLiveActivity(source: ActivitySource, status: ActivityStatus | null) {
  const owner = useRef('');
  const label = status?.label;
  const subtitle = status?.subtitle;
  const pct = status?.pct;
  const path = status?.path;
  const accent = status?.accent;
  const icon = status?.icon;

  useEffect(() => {
    if (!label) return;
    owner.current ||= crypto.randomUUID();
    const key = `${prefix}${source}:${owner.current}`;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ label, subtitle, pct, path, accent, icon, expiresAt: Date.now() + lifetimeMs }),
      );
    } catch {
      return;
    }
    return () => {
      try {
        localStorage.removeItem(key);
      } catch {
        /* Storage unavailable. */
      }
    };
  }, [source, label, subtitle, pct, path, accent, icon]);
}

function parseActivityEntry(id: string, source: ActivitySource, raw: string | null, now: number): StoredActivityRecord | null {
  if (!raw) return null;
  let value: Record<string, unknown> | null = null;
  try {
    value = JSON.parse(raw) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!value || typeof value.expiresAt !== 'number' || value.expiresAt <= now) return null;
  if (typeof value.label !== 'string' || !value.label.trim()) return null;
  return {
    id,
    source,
    label: value.label,
    subtitle: typeof value.subtitle === 'string' ? value.subtitle : undefined,
    pct: typeof value.pct === 'number' && Number.isFinite(value.pct) ? Math.max(0, Math.min(100, value.pct)) : undefined,
    path: typeof value.path === 'string' ? value.path : undefined,
    accent: typeof value.accent === 'string' ? value.accent : undefined,
    icon: typeof value.icon === 'string' ? value.icon : undefined,
    expiresAt: value.expiresAt,
  };
}

export function readDesktopLiveActivity(source: ActivitySource, now: number): ActivityStatus | null {
  try {
    const matches: StoredActivityRecord[] = [];
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (!key?.startsWith(`${prefix}${source}:`)) continue;
      const parsed = parseActivityEntry(key, source, localStorage.getItem(key), now);
      if (!parsed) {
        localStorage.removeItem(key);
        continue;
      }
      matches.push(parsed);
    }
    matches.sort((a, b) => b.expiresAt - a.expiresAt);
    const match = matches[0];
    if (match) {
      return {
        label: match.label,
        subtitle: match.subtitle,
        pct: match.pct,
        path: match.path,
        accent: match.accent,
        icon: match.icon,
      };
    }
  } catch {
    // The island can still show its built-in activities without storage.
  }
  return null;
}

export function readAllDesktopLiveActivities(now: number): StoredActivityRecord[] {
  const results: StoredActivityRecord[] = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    const validSources = new Set<ActivitySource>(['whisper', 'lan-drop', 'pomodoro', 'ai', 'custom']);
    for (const key of keys) {
      if (!key?.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const colonIdx = rest.indexOf(':');
      if (colonIdx <= 0) continue;
      const source = rest.slice(0, colonIdx) as ActivitySource;
      if (!validSources.has(source)) continue;
      const parsed = parseActivityEntry(key, source, localStorage.getItem(key), now);
      if (!parsed) {
        localStorage.removeItem(key);
        continue;
      }
      results.push(parsed);
    }
  } catch {
    return [];
  }
  results.sort((a, b) => {
    const prioDiff = (SOURCE_PRIORITY[a.source] ?? 99) - (SOURCE_PRIORITY[b.source] ?? 99);
    if (prioDiff !== 0) return prioDiff;
    return b.expiresAt - a.expiresAt;
  });
  return results;
}
