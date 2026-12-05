'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import DesktopPluginSdkFrame, { type DesktopPluginRecord } from './desktop-plugin-sdk-frame';

export const PLUGINS_CHANGED_EVENT = 'jackyun-plugins-changed';
export const OPEN_PLUGIN_LAUNCHER_EVENT = 'jackyun-open-plugin-launcher';

function FloatingWidgetCard({ plugin }: { plugin: DesktopPluginRecord }) {
  const [expanded, setExpanded] = useState(false);
  const [badge, setBadge] = useState<{ text: string; running?: boolean }>({
    text: plugin.ui?.title || plugin.name,
    running: false,
  });

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      {/* Keep iframe mounted so timers/state survive collapsing to pill */}
      <div
        className={`overflow-hidden rounded-2xl border border-white/15 bg-neutral-950/85 shadow-2xl backdrop-blur-2xl transition-all duration-200 ${
          expanded ? 'h-[268px] w-[280px] opacity-100 scale-100' : 'pointer-events-none h-0 w-0 opacity-0 scale-95'
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-xs text-white/80">
          <span className="flex items-center gap-1.5 font-medium">
            <span>{plugin.ui?.icon || '🧩'}</span>
            <span className="truncate">{plugin.name}</span>
          </span>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="rounded-md px-1.5 py-0.5 text-[11px] text-white/70 hover:bg-white/10 hover:text-white"
          >
            收起
          </button>
        </div>
        <DesktopPluginSdkFrame
          plugin={plugin}
          className="h-[234px] w-full border-0 bg-transparent"
          onWidgetBadge={setBadge}
        />
      </div>

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="group flex items-center gap-2 rounded-full border border-white/15 bg-neutral-900/85 px-3.5 py-2 text-xs font-semibold text-white shadow-xl backdrop-blur-2xl transition-all hover:scale-[1.02] hover:bg-neutral-900"
        title={`点击${expanded ? '收起' : '展开'} ${plugin.name}`}
      >
        <span className="text-sm">{plugin.ui?.icon || '🧩'}</span>
        <span className="font-mono tracking-tight">{badge.text}</span>
        {badge.running && (
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export default function DesktopPluginHost() {
  const router = useRouter();
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [launcherOpen, setLauncherOpen] = useState(false);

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
      const modules = (data?.result?.packages || []).filter(
        (pkg: DesktopPluginRecord) => pkg.kind === 'module',
      );
      setPlugins(modules);
    } catch {
      // Quietly ignore if desktop bus is restarting
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    void loadPlugins();
    const onChanged = () => void loadPlugins();
    const onOpenLauncher = () => setLauncherOpen(true);
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setLauncherOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setLauncherOpen(false);
      }
    };
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    window.addEventListener(OPEN_PLUGIN_LAUNCHER_EVENT, onOpenLauncher);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
      window.removeEventListener(OPEN_PLUGIN_LAUNCHER_EVENT, onOpenLauncher);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [loadPlugins]);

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

  return (
    <>
      {/* Live Floating Plugin Widgets (DeepSeek Harness-style) */}
      {activeWidgets.length > 0 && (
        <div
          aria-label="桌面悬浮插件"
          className="pointer-events-none fixed bottom-5 right-5 z-[65] flex flex-col items-end gap-2.5"
        >
          {activeWidgets.map((widget) => (
            <FloatingWidgetCard key={`${widget.id}@${widget.version}`} plugin={widget} />
          ))}
        </div>
      )}

      {/* Spotlight Quick Plugin Launcher (Cmd+Shift+P) */}
      {launcherOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="JackYun 插件快速启动器"
          className="fixed inset-0 z-[95] flex items-start justify-center bg-black/50 p-4 pt-[12vh] backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLauncherOpen(false);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_92%,transparent)] shadow-2xl backdrop-blur-2xl">
            <div className="flex items-center justify-between border-b border-[var(--card-border)] px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-[var(--foreground)]">JackYun 开放能力启动器</p>
                <p className="text-[11px] text-[var(--muted-foreground)]">
                  快捷键 ⌘⇧P · 实时启停悬浮组件或打开插件工具
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLauncherOpen(false)}
                className="rounded-lg px-2 py-1 text-xs text-[var(--muted-foreground)] hover:bg-black/5 dark:hover:bg-white/10"
              >
                ESC
              </button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-3">
              {plugins.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--card-border)] p-6 text-center text-xs text-[var(--muted-foreground)]">
                  尚未安装任何插件。前往开放平台一键安装番茄钟、局域网音乐或用创造模式制作自己的工具。
                </div>
              ) : (
                <div className="space-y-2">
                  {plugins.map((plugin) => (
                    <div
                      key={plugin.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setLauncherOpen(false);
                          router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--card)] text-lg">
                          {plugin.ui?.icon || '🧩'}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[var(--foreground)]">{plugin.name}</div>
                          <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                            {plugin.ui?.surface === 'widget' ? '悬浮组件' : '工作台工具'} · v{plugin.version}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        onClick={() => void togglePlugin(plugin)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          plugin.enabled ? 'bg-[#34A853]' : 'bg-zinc-400/40 dark:bg-zinc-600'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            plugin.enabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[var(--card-border)] px-4 py-2.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setLauncherOpen(false);
                  router.push('/plugins');
                }}
                className="font-medium text-[#4285F4] hover:underline"
              >
                打开开放平台 (/plugins) →
              </button>
              <button
                type="button"
                onClick={() => {
                  setLauncherOpen(false);
                  router.push('/plugins?tab=creator');
                }}
                className="rounded-lg bg-[#4285F4] px-3 py-1 font-medium text-white hover:opacity-90"
              >
                + 创造模式
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
