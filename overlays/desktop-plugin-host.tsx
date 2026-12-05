'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import DesktopPluginSdkFrame, { type DesktopPluginRecord } from './desktop-plugin-sdk-frame';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';

export const PLUGINS_CHANGED_EVENT = 'jackyun-plugins-changed';
export const OPEN_PLUGIN_LAUNCHER_EVENT = 'jackyun-open-plugin-launcher';
export const OPEN_GUIDE_FLOAT_EVENT = 'jackyun-open-guide-float';

const GUIDE_DISMISSED_KEY = 'jackyun_desktop_guide_dismissed_v1';

interface LocalAiServerInfo {
  id: string;
  name: string;
  port: number;
  online: boolean;
  models: string[];
}

function FloatingWidgetCard({ plugin }: { plugin: DesktopPluginRecord }) {
  const { lang } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [badge, setBadge] = useState<{ text: string; running?: boolean }>({
    text: plugin.id.includes('pomodoro') ? '25:00 Focus' : plugin.ui?.title || plugin.name,
    running: false,
  });

  const parts = badge.text.match(/^(\d{2}:\d{2})\s+(.+)$/);

  return (
    <div className="pointer-events-auto relative flex flex-col items-end">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="group flex items-center gap-2.5 rounded-xl border border-white/[0.11] bg-[#16161a]/92 px-4 py-2 text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.45)] backdrop-blur-2xl transition-all hover:border-white/[0.22] hover:bg-[#1c1c21]"
        title={plugin.name}
      >
        {badge.running && (
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
        )}
        {parts ? (
          <>
            <span className="font-mono text-[15px] font-medium tracking-[-0.02em] text-[#f4f4f5] tabular-nums">
              {parts[1]}
            </span>
            <span className="text-[11px] font-medium text-[#8b8b94]">{parts[2]}</span>
          </>
        ) : (
          <span className="text-xs font-medium tracking-tight text-[#f4f4f5]">{badge.text}</span>
        )}
      </button>

      <div
        className={`mt-2 overflow-hidden rounded-2xl border border-white/[0.1] bg-[#111113]/96 shadow-[0_28px_72px_rgba(0,0,0,0.6)] backdrop-blur-2xl transition-all duration-200 origin-top-right ${
          expanded ? 'h-[262px] w-[288px] opacity-100 scale-100' : 'pointer-events-none h-0 w-0 opacity-0 scale-95'
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-2 text-xs text-zinc-300">
          <span className="truncate font-medium tracking-tight">{plugin.name}</span>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
          >
            {lang === 'en' ? 'Collapse' : '收起'}
          </button>
        </div>
        <DesktopPluginSdkFrame
          plugin={plugin}
          className="h-[226px] w-full border-0 bg-transparent"
          onWidgetBadge={setBadge}
        />
      </div>
    </div>
  );
}

export default function DesktopPluginHost() {
  const router = useRouter();
  const { lang, setLanguage } = useLanguage();
  const t = DESKTOP_I18N[lang === 'en' ? 'en' : 'zh'];
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [aiProbing, setAiProbing] = useState(false);
  const [aiServers, setAiServers] = useState<LocalAiServerInfo[] | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const loadPlugins = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const response = await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
      });
      if (!response.ok) return;
      const data = await response.json();
      setPlugins((data?.result?.packages || []).filter((pkg: DesktopPluginRecord) => pkg.kind === 'module'));
    } catch {
      // Quietly ignore
    }
  }, []);

  const probeLocalAi = useCallback(async () => {
    setAiProbing(true);
    try {
      const res = await fetch('/__desktop/v1/local-ai/discover');
      const data = await res.json().catch(() => ({}));
      setAiServers(Array.isArray(data?.result?.servers) ? data.result.servers : []);
    } catch {
      setAiServers([]);
    } finally {
      setAiProbing(false);
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    void loadPlugins();
    try {
      if (!localStorage.getItem(GUIDE_DISMISSED_KEY)) {
        const timer = setTimeout(() => setGuideOpen(true), 1800);
        return () => clearTimeout(timer);
      }
    } catch {
      // Ignore storage errors
    }
  }, [loadPlugins]);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    const onChanged = () => void loadPlugins();
    const onOpenLauncher = () => setLauncherOpen(true);
    const onOpenGuide = () => {
      setGuideOpen(true);
      void probeLocalAi();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setLauncherOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setLauncherOpen(false);
        setGuideOpen(false);
      }
    };
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    window.addEventListener(OPEN_PLUGIN_LAUNCHER_EVENT, onOpenLauncher);
    window.addEventListener(OPEN_GUIDE_FLOAT_EVENT, onOpenGuide);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
      window.removeEventListener(OPEN_PLUGIN_LAUNCHER_EVENT, onOpenLauncher);
      window.removeEventListener(OPEN_GUIDE_FLOAT_EVENT, onOpenGuide);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [loadPlugins, probeLocalAi]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      setOffset({
        x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
        y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
      });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  const activeWidgets = plugins.filter((p) => p.enabled && p.ui?.surface === 'widget');

  const togglePlugin = async (plugin: DesktopPluginRecord) => {
    try {
      await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle', id: plugin.id, enabled: !plugin.enabled }),
      });
      window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
    } catch {
      // Handled quietly
    }
  };

  const dismissGuidePermanently = () => {
    try {
      localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    } catch {
      // Ignore
    }
    setGuideOpen(false);
  };

  return (
    <>
      {/* Draggable Top-Right Floating Widget Dock */}
      {activeWidgets.length > 0 && (
        <div
          aria-label={t.surfaceWidget}
          style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
          className="pointer-events-none fixed right-6 top-[76px] z-[65] flex flex-col items-end gap-2"
        >
          <div
            onPointerDown={(e) => {
              dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
            }}
            className="pointer-events-auto flex cursor-grab items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-zinc-500 opacity-50 transition-opacity hover:opacity-100 active:cursor-grabbing"
          >
            <span>⋮⋮</span>
          </div>
          {activeWidgets.map((widget) => (
            <FloatingWidgetCard key={`${widget.id}@${widget.version}`} plugin={widget} />
          ))}
        </div>
      )}

      {/* Floating Setup & Permissions Guide Drawer */}
      {guideOpen && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t.guideTitle}
          className="fixed bottom-6 right-6 z-[90] w-[min(420px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-[0_24px_72px_rgba(0,0,0,0.45)] backdrop-blur-2xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-[var(--card-border)] px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{t.guideTitle}</h2>
              </div>
              <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">{t.guideSubtitle}</p>
            </div>
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="shrink-0 rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {t.guideClose}
            </button>
          </div>

          <div className="max-h-[62vh] space-y-3 overflow-y-auto p-4">
            {/* Step 1: Local AI Detection */}
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="text-xs font-semibold text-[var(--foreground)]">{t.guideStep1Title}</div>
              <p className="mt-1 text-[11px] leading-5 text-[var(--muted-foreground)]">{t.guideStep1Desc}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={aiProbing}
                  onClick={() => void probeLocalAi()}
                  className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
                >
                  {aiProbing ? '…' : t.guideStep1Action}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGuideOpen(false);
                    router.push('/plugins?open=local-llm-studio');
                  }}
                  className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
                >
                  {t.guideStep1Open}
                </button>
              </div>
              {aiServers && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {aiServers.map((s) => (
                    <span
                      key={s.id}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
                        s.online
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                          : 'border-[var(--card-border)] text-[var(--muted-foreground)]'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${s.online ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                      <span>
                        {s.name} :{s.port} {s.online ? `(${s.models.length})` : ''}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Step 2: Core Study Plugins */}
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="text-xs font-semibold text-[var(--foreground)]">{t.guideStep2Title}</div>
              <p className="mt-1 text-[11px] leading-5 text-[var(--muted-foreground)]">{t.guideStep2Desc}</p>
              <button
                type="button"
                onClick={() => {
                  setGuideOpen(false);
                  router.push('/plugins?tab=discover');
                }}
                className="mt-2.5 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
              >
                {t.guideStep2Action} →
              </button>
            </div>

            {/* Step 3: Campus Direct File Drop & Permissions */}
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="text-xs font-semibold text-[var(--foreground)]">{t.guideStep3Title}</div>
              <p className="mt-1 text-[11px] leading-5 text-[var(--muted-foreground)]">{t.guideStep3Desc}</p>
              <button
                type="button"
                onClick={() => {
                  setGuideOpen(false);
                  router.push('/plugins?tab=discover');
                }}
                className="mt-2.5 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
              >
                {t.guideStep3Action} →
              </button>
            </div>

            {/* Step 4: Instant Language Switch */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--foreground)]">{t.guideLangTitle}</div>
                <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">{t.guideLangDesc}</p>
              </div>
              <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-0.5">
                {[
                  { id: 'zh' as const, label: '中文' },
                  { id: 'en' as const, label: 'EN' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLanguage(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      lang === opt.id
                        ? 'bg-[var(--foreground)] text-[var(--background)]'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-[var(--card-border)] px-5 py-3 text-xs">
            <button
              type="button"
              onClick={dismissGuidePermanently}
              className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {t.guideDismiss}
            </button>
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 font-semibold text-[var(--background)]"
            >
              {t.guideClose}
            </button>
          </div>
        </div>
      )}

      {/* Plugin Launcher Modal (⌘⇧P) */}
      {launcherOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.launcherTitle}
          className="fixed inset-0 z-[95] flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLauncherOpen(false);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-[0_24px_72px_rgba(0,0,0,0.55)]">
            <div className="flex items-center justify-between border-b border-[var(--card-border)] px-5 py-3.5">
              <div>
                <p className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{t.launcherTitle}</p>
                <p className="text-[11px] text-[var(--muted-foreground)]">{t.launcherSubtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setLauncherOpen(false)}
                className="rounded-lg border border-[var(--card-border)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                ESC
              </button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-3">
              {plugins.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--card-border)] p-8 text-center text-xs text-[var(--muted-foreground)]">
                  {t.launcherEmpty}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {plugins.map((plugin) => (
                    <div
                      key={plugin.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2.5 transition-colors hover:border-[var(--foreground)]/20"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setLauncherOpen(false);
                          router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--card-border)] bg-[var(--card)] text-xs font-semibold text-[var(--foreground)]">
                          <span className="material-icons-round text-base">
                            {plugin.ui?.surface === 'widget' ? 'timer' : 'extension'}
                          </span>
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[var(--foreground)]">{plugin.name}</div>
                          <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                            {plugin.ui?.surface === 'widget' ? t.surfaceWidget : t.surfaceWorkspace} · v{plugin.version}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        onClick={() => void togglePlugin(plugin)}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          plugin.enabled ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/30'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-sm transition-transform ${
                            plugin.enabled
                              ? 'translate-x-[18px] bg-[var(--background)]'
                              : 'translate-x-1 bg-white'
                          }`}
                        />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[var(--card-border)] px-5 py-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  setLauncherOpen(false);
                  router.push('/plugins');
                }}
                className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                {t.launcherOpenPlatform} →
              </button>
              <button
                type="button"
                onClick={() => {
                  setLauncherOpen(false);
                  router.push('/plugins?tab=creator');
                }}
                className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 font-semibold text-[var(--background)] hover:opacity-90"
              >
                {t.tabCreator}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
