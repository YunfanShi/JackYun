'use client';

import { useEffect, useRef, useState } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';
import type { SettingsKey } from '@/actions/settings';
import { PREFERENCES_CHANGED } from '@/lib/page-preferences';

interface Field {
  key: string;
  label: string;
  description: string;
  type: 'boolean' | 'number' | 'select';
  min?: number;
  max?: number;
  options?: Array<{ value: string; label: string }>;
}
interface QuickSet {
  label: string;
  values: Record<string, unknown>;
}

export default function CloudPreferencesPanel({
  sectionKey,
  initialValue,
  fields,
  quickSets = [],
}: {
  sectionKey: SettingsKey;
  initialValue: Record<string, unknown>;
  fields: Field[];
  quickSets?: QuickSet[];
}) {
  const initialRef = useRef(initialValue);
  const [value, setValue] = useState<Record<string, unknown>>(initialValue);
  const [status, setStatus] = useState('');
  const localKey = `jackyun_settings_${sectionKey}`;

  useEffect(() => {
    const base = initialRef.current;
    try {
      const local = workspaceStorage.getItem(localKey);
      if (local) {
        const saved = { ...base, ...JSON.parse(local) };
        if (sectionKey === 'appearance_preferences') {
          const currentTheme = workspaceStorage.getItem('jackyun_theme');
          const fullscreen = workspaceStorage.getItem('show_fullscreen_btn');
          if (currentTheme === 'light' || currentTheme === 'gray' || currentTheme === 'dark') {
            saved.theme = currentTheme;
          }
          if (fullscreen !== null) saved.showFullscreen = fullscreen !== 'false';
        }
        queueMicrotask(() => setValue(saved));
        return;
      }
    } catch {
      // Keep defaults
    }
  }, [localKey, sectionKey]);

  function applyAppearance(next: Record<string, unknown>) {
    if (sectionKey !== 'appearance_preferences') return;
    const theme = next.theme === 'light' || next.theme === 'gray' || next.theme === 'dark' ? next.theme : 'dark';
    const showFullscreen = next.showFullscreen !== false;
    try {
      workspaceStorage.setItem('jackyun_theme', theme);
      workspaceStorage.setItem('show_fullscreen_btn', String(showFullscreen));
    } catch {}
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-density', next.density === 'compact' ? 'compact' : 'comfortable');
    document.documentElement.setAttribute('data-reduced-motion', next.reducedMotion === true ? 'true' : 'false');
    document.documentElement.setAttribute('data-dialog-motion', next.dialogAnimations === true ? 'true' : 'false');
    document.documentElement.style.setProperty('color-scheme', theme === 'light' ? 'light' : 'dark');
    document.querySelectorAll('iframe').forEach((frame) => {
      frame.contentWindow?.postMessage({ type: 'jackyun-theme', theme }, '*');
    });
    window.dispatchEvent(new StorageEvent('storage', { key: 'show_fullscreen_btn', newValue: String(showFullscreen) }));
  }

  function persist(next: Record<string, unknown>) {
    for (const field of fields) {
      if (field.type === 'number') {
        const num = Number(next[field.key]);
        if (!Number.isFinite(num) || num < (field.min ?? -Infinity) || num > (field.max ?? Infinity)) {
          setStatus(`${field.label}需在 ${field.min}～${field.max} 之间`);
          return;
        }
      }
    }
    try {
      workspaceStorage.setItem(localKey, JSON.stringify(next));
    } catch {
      setStatus('本地存储不可用，未能保存');
      return;
    }
    applyAppearance(next);
    if (sectionKey === 'learning_preferences') {
      window.dispatchEvent(new Event('jackyun-learning-preferences'));
    }
    window.dispatchEvent(new Event(PREFERENCES_CHANGED));
    setStatus('已即时保存');
  }

  function updateField(key: string, nextVal: unknown) {
    setValue((prev) => {
      const next = { ...prev, [key]: nextVal };
      persist(next);
      return next;
    });
  }

  function applyQuickSet(values: Record<string, unknown>) {
    setValue((prev) => {
      const next = { ...prev, ...values };
      persist(next);
      return next;
    });
  }

  return (
    <div className="divide-y divide-[var(--card-border)]">
      {quickSets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <span className="text-xs font-medium text-[var(--muted-foreground)]">预设方案</span>
          <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1">
            {quickSets.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => applyQuickSet(item.values)}
                className="rounded-lg px-3 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)]"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {fields.map((field) => {
        const currentVal = value[field.key];
        const useSegmented = field.type === 'select' && (field.options?.length ?? 0) > 0 && (field.options?.length ?? 0) <= 3;

        return (
          <div
            key={field.key}
            className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-1 last:pb-1"
          >
            <div className="min-w-0 flex-1 basis-56">
              <div className="text-sm font-medium text-[var(--foreground)]">{field.label}</div>
              <div className="mt-0.5 text-xs leading-5 text-[var(--muted-foreground)]">{field.description}</div>
            </div>

            {field.type === 'boolean' && (
              <button
                type="button"
                role="switch"
                aria-checked={currentVal === true}
                aria-label={field.label}
                onClick={() => updateField(field.key, !(currentVal === true))}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  currentVal === true ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/25'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full shadow transition-transform ${
                    currentVal === true
                      ? 'translate-x-6 bg-[var(--background)]'
                      : 'translate-x-1 bg-white'
                  }`}
                />
              </button>
            )}

            {field.type === 'number' && (
              <input
                type="number"
                min={field.min}
                max={field.max}
                value={Number(currentVal ?? field.min ?? 0)}
                onChange={(e) => updateField(field.key, Number(e.target.value))}
                className="w-24 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-right text-sm font-medium text-[var(--foreground)] tabular-nums outline-none focus:border-[var(--foreground)]/30"
              />
            )}

            {useSegmented && (
              <div
                role="radiogroup"
                aria-label={field.label}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1"
              >
                {field.options?.map((option) => {
                  const selected = String(currentVal ?? field.options?.[0]?.value ?? '') === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => updateField(field.key, option.value)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'bg-[var(--foreground)] text-[var(--background)]'
                          : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            )}

            {field.type === 'select' && !useSegmented && (
              <select
                value={String(currentVal ?? field.options?.[0]?.value ?? '')}
                onChange={(e) => updateField(field.key, e.target.value)}
                className="min-w-[168px] rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs font-medium text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/30"
              >
                {field.options?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        );
      })}

      {status && (
        <div className="pt-3 text-right text-[11px] font-medium text-[var(--muted-foreground)]">
          {status}
        </div>
      )}
    </div>
  );
}
