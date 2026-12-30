'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLanguage } from '@/components/language-provider';
import { PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';
import type { DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';

const SIDEBAR_PLUGINS_COLLAPSED_KEY = 'jackyun_sidebar_plugins_group_collapsed_v1';
export const SIDEBAR_PINNED_PLUGINS_KEY = 'jackyun_sidebar_pinned_plugins_v1';
export const SIDEBAR_PINS_CHANGED_EVENT = 'jackyun-sidebar-pins-changed';

export function readPinnedSidebarPluginIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SIDEBAR_PINNED_PLUGINS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export function togglePinnedSidebarPlugin(pluginId: string): string[] {
  const current = readPinnedSidebarPluginIds();
  const next = current.includes(pluginId) ? current.filter((id) => id !== pluginId) : [...current, pluginId];
  try {
    window.localStorage.setItem(SIDEBAR_PINNED_PLUGINS_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SIDEBAR_PINS_CHANGED_EVENT, { detail: { pinnedIds: next } }));
  } catch {}
  void fetch('/__desktop/v1/packages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sidebar-pins-set', pinnedIds: next }),
  }).catch(() => {});
  return next;
}

function OpenParamTracker({ onChange }: { onChange: (val: string | null) => void }) {
  const searchParams = useSearchParams();
  const openVal = searchParams.get('open');
  useEffect(() => {
    onChange(openVal);
  }, [openVal, onChange]);
  return null;
}

function resolveSidebarPluginIcon(plugin: DesktopPluginRecord): string {
  const uiIcon = plugin.ui?.icon;
  if (uiIcon && /^[a-z0-9_]+$/.test(uiIcon)) return uiIcon;
  if (plugin.id.includes('scanner')) return 'document_scanner';
  if (plugin.nativeApp?.kind === 'macos-app') return 'apps';
  if (plugin.nativeApp?.kind === 'url-scheme') return 'link';
  if (plugin.nativeApp) return 'terminal';
  return 'extension';
}

function shortSidebarLabel(name: string): string {
  const clean = String(name || '').trim();
  if (!clean) return 'Plugin';
  return clean;
}

function isVisibleInSidebar(pkg: DesktopPluginRecord, pinnedIds: string[]): boolean {
  if (pkg.kind !== 'module' || !pkg.enabled) return false;
  return Boolean(pkg.nativeApp) || pinnedIds.includes(pkg.id);
}

/**
 * 侧边栏「软件与置顶插件」分组（位于主工作空间下方）：
 * 自动收录原生软件类插件（如 JackYun Scanner），并支持用户自由勾选/取消任意已启用插件固定到侧边栏。
 */
export default function DesktopSidebarPlugins({ collapsed }: { collapsed: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [groupCollapsed, setGroupCollapsed] = useState(false);
  const [openPluginId, setOpenPluginId] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);

  const loadPlugins = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    let pins = readPinnedSidebarPluginIds();
    setPinnedIds(pins);
    try {
      const response = await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data?.result?.pinnedSidebarIds)) {
        pins = data.result.pinnedSidebarIds;
        setPinnedIds(pins);
        try {
          window.localStorage.setItem(SIDEBAR_PINNED_PLUGINS_KEY, JSON.stringify(pins));
          window.dispatchEvent(new CustomEvent(SIDEBAR_PINS_CHANGED_EVENT, { detail: { pinnedIds: pins, fromDisk: true } }));
        } catch {}
      }
      const list = (data?.result?.packages || []).filter((pkg: DesktopPluginRecord) => isVisibleInSidebar(pkg, pins));
      setPlugins(list);
    } catch {
      // Quietly ignore when desktop bridge is unavailable
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      setGroupCollapsed(window.localStorage.getItem(SIDEBAR_PLUGINS_COLLAPSED_KEY) === '1');
    } catch {}
    void loadPlugins();
    const onChanged = (ev: Event) => {
      if ((ev as CustomEvent)?.detail?.fromDisk) return;
      void loadPlugins();
    };
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    window.addEventListener(SIDEBAR_PINS_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
      window.removeEventListener(SIDEBAR_PINS_CHANGED_EVENT, onChanged);
    };
  }, [loadPlugins]);

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  const isPluginsRoot = (pathname === '/plugins' || pathname.startsWith('/plugins/')) && !openPluginId;

  const toggleGroup = () => {
    setGroupCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_PLUGINS_COLLAPSED_KEY, next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  const handleOpenPlugin = (plugin: DesktopPluginRecord) => {
    setOpenPluginId(plugin.id);
    router.push(`/plugins?open=${encodeURIComponent(plugin.id)}`);
  };

  const handleLaunchNative = async (e: React.MouseEvent, plugin: DesktopPluginRecord) => {
    e.preventDefault();
    e.stopPropagation();
    if (launchingId) return;
    setLaunchingId(plugin.id);
    try {
      const args = plugin.id === 'jackyun-scanner' ? ['--auto-upload'] : [];
      await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'native-control', id: plugin.id, op: 'launch', args }),
      });
    } catch {
      // Quiet
    } finally {
      window.setTimeout(() => setLaunchingId((cur) => (cur === plugin.id ? null : cur)), 600);
    }
  };

  return (
    <section className="mb-2 mt-2 border-t border-[var(--sidebar-border)] pt-2">
      <Suspense fallback={null}>
        <OpenParamTracker onChange={setOpenPluginId} />
      </Suspense>
      {!collapsed && (
        <button
          type="button"
          aria-expanded={!groupCollapsed}
          onClick={toggleGroup}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[.1em] text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
        >
          <span>{isEn ? 'Apps & Pinned' : '软件与置顶插件'}</span>
          {plugins.length > 0 && (
            <span className="rounded-full bg-[var(--foreground)]/10 px-1.5 py-0.2 text-[10px] font-medium tracking-normal text-[var(--muted-foreground)]">
              {plugins.length}
            </span>
          )}
          <span className="material-icons-round ml-auto text-base">
            {groupCollapsed ? 'expand_more' : 'expand_less'}
          </span>
        </button>
      )}

      {(!groupCollapsed || collapsed) && (
        <div className="space-y-1">
          {plugins.map((plugin) => {
            const isActive = pathname === '/plugins' && openPluginId === plugin.id;
            const iconName = resolveSidebarPluginIcon(plugin);
            return (
              <div key={plugin.id} className="group/plugin relative flex items-center">
                <button
                  type="button"
                  onClick={() => handleOpenPlugin(plugin)}
                  aria-current={isActive ? 'page' : undefined}
                  title={plugin.name}
                  className={`jy-nav-link w-full text-left ${!collapsed ? 'pr-9' : ''}`}
                >
                  <span
                    aria-hidden="true"
                    className={`material-icons-round shrink-0 text-xl ${
                      isActive ? 'text-[var(--brand)]' : 'text-sky-400'
                    }`}
                  >
                    {iconName}
                  </span>
                  {!collapsed && (
                    <span className="min-w-0 flex-1 truncate">
                      {shortSidebarLabel(plugin.name)}
                    </span>
                  )}
                </button>

                {!collapsed && plugin.nativeApp && (
                  <button
                    type="button"
                    onClick={(e) => void handleLaunchNative(e, plugin)}
                    title={isEn ? `Launch ${plugin.name}` : `直接启动 ${plugin.name}`}
                    aria-label={isEn ? `Launch ${plugin.name}` : `直接启动 ${plugin.name}`}
                    className="absolute right-1.5 grid h-6 w-6 place-items-center rounded-lg border border-transparent text-[var(--muted-foreground)] transition-all hover:border-sky-400/35 hover:bg-sky-500/15 hover:text-sky-300"
                  >
                    <span className="material-icons-round text-[14px]">
                      {launchingId === plugin.id ? 'hourglass_top' : 'rocket_launch'}
                    </span>
                  </button>
                )}
                {!collapsed && !plugin.nativeApp && pinnedIds.includes(plugin.id) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      togglePinnedSidebarPlugin(plugin.id);
                    }}
                    title={isEn ? 'Unpin from sidebar' : '从侧边栏取消固定'}
                    aria-label={isEn ? 'Unpin from sidebar' : '从侧边栏取消固定'}
                    className="absolute right-1.5 grid h-6 w-6 place-items-center rounded-lg border border-transparent text-[var(--muted-foreground)] opacity-0 transition-all group-hover/plugin:opacity-100 hover:border-rose-400/35 hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <span className="material-icons-round text-[13px]">close</span>
                  </button>
                )}
              </div>
            );
          })}

          <Link
            href="/plugins"
            prefetch={false}
            onClick={() => setOpenPluginId(null)}
            aria-current={isPluginsRoot ? 'page' : undefined}
            title={collapsed ? (isEn ? 'Software & Plugins' : '软件与插件中心') : undefined}
            className="jy-nav-link group"
          >
            <span
              aria-hidden="true"
              className={`material-icons-round shrink-0 text-xl ${
                isPluginsRoot ? 'text-[var(--brand)]' : 'text-[var(--muted-foreground)]'
              }`}
            >
              extension
            </span>
            {!collapsed && (
              <span className="min-w-0 flex-1 truncate">
                {isEn ? 'Software & Plugins' : '软件与插件中心'}
              </span>
            )}
          </Link>
        </div>
      )}
    </section>
  );
}
