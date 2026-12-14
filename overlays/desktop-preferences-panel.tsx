'use client';

import { useEffect, useRef, useState } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';
import type { SettingsKey } from '@/actions/settings';
import { PREFERENCES_CHANGED } from '@/lib/page-preferences';
import { useLanguage } from '@/components/language-provider';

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
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const initialRef = useRef(initialValue);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [value, setValue] = useState<Record<string, unknown>>(initialValue);
  const [status, setStatus] = useState('');
  const localKey = `jackyun_settings_${sectionKey}`;

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  function showStatus(msg: string) {
    setStatus(msg);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => setStatus(''), 2500);
  }

  function readStoredRaw(): Record<string, unknown> {
    try {
      const local = workspaceStorage.getItem(localKey);
      if (local) {
        const parsed = JSON.parse(local);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      }
    } catch {
      // Ignore malformed storage
    }
    return {};
  }

  function readMergedState(): Record<string, unknown> {
    const saved: Record<string, unknown> = { ...initialRef.current, ...readStoredRaw() };
    if (sectionKey === 'appearance_preferences') {
      const currentTheme = workspaceStorage.getItem('jackyun_theme');
      const fullscreen = workspaceStorage.getItem('show_fullscreen_btn');
      if (currentTheme === 'light' || currentTheme === 'gray' || currentTheme === 'dark') {
        saved.theme = currentTheme;
      }
      if (fullscreen !== null) saved.showFullscreen = fullscreen !== 'false';
    }
    return saved;
  }

  useEffect(() => {
    const sync = () => {
      const saved = readMergedState();
      setValue(saved);
    };
    queueMicrotask(sync);
    window.addEventListener(PREFERENCES_CHANGED, sync);
    window.addEventListener('storage', sync);
    if (sectionKey === 'learning_preferences') {
      window.addEventListener('jackyun-learning-preferences', sync);
    }
    return () => {
      window.removeEventListener(PREFERENCES_CHANGED, sync);
      window.removeEventListener('storage', sync);
      if (sectionKey === 'learning_preferences') {
        window.removeEventListener('jackyun-learning-preferences', sync);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  function persistPatch(patch: Record<string, unknown>, savedLabel?: string) {
    const latestRaw = readStoredRaw();
    const merged: Record<string, unknown> = { ...latestRaw, ...patch };
    const validated: Record<string, unknown> = { ...initialRef.current, ...merged };
    for (const field of fields) {
      if (field.type === 'number') {
        const num = Number(validated[field.key]);
        if (!Number.isFinite(num) || num < (field.min ?? -Infinity) || num > (field.max ?? Infinity)) {
          showStatus(isEn ? `${field.label} must be between ${field.min} and ${field.max}` : `${field.label}需在 ${field.min}～${field.max} 之间`);
          return;
        }
      }
    }
    try {
      workspaceStorage.setItem(localKey, JSON.stringify(merged));
    } catch {
      showStatus(isEn ? 'Local storage unavailable; failed to save' : '本地存储不可用，未能保存');
      return;
    }
    setValue(validated);
    applyAppearance(validated);
    if (sectionKey === 'learning_preferences') {
      window.dispatchEvent(new Event('jackyun-learning-preferences'));
    }
    window.dispatchEvent(new Event(PREFERENCES_CHANGED));
    showStatus(savedLabel || (isEn ? 'Saved' : '已即时保存'));
  }

  function updateField(key: string, nextVal: unknown) {
    persistPatch({ [key]: nextVal });
  }

  function applyQuickSet(values: Record<string, unknown>) {
    persistPatch(values);
  }

  function resetDefaults() {
    const patch = Object.fromEntries(fields.map((f) => [f.key, initialRef.current[f.key]]));
    persistPatch(patch, isEn ? 'Restored defaults' : '已恢复默认设置');
  }

  const isModified = fields.some((f) => value[f.key] !== initialRef.current[f.key]);

  return (
    <div className="divide-y divide-[var(--card-border)]">
      {quickSets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <span className="text-xs font-medium text-[var(--muted-foreground)]">{isEn ? 'Presets' : '预设方案'}</span>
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

      {(status || isModified) && (
        <div className="flex items-center justify-between gap-3 pt-3">
          {isModified ? (
            <button
              type="button"
              onClick={resetDefaults}
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
            >
              {isEn ? 'Reset to defaults' : '恢复默认'}
            </button>
          ) : (
            <span />
          )}
          <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
            {status}
          </span>
        </div>
      )}
    </div>
  );
}
