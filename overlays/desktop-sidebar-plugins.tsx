'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLanguage } from '@/components/language-provider';
import { PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';
import type { DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';

const SIDEBAR_PLUGINS_COLLAPSED_KEY = 'jackyun_sidebar_plugins_group_collapsed_v1';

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

function isSoftwarePlugin(pkg: DesktopPluginRecord): boolean {
  return pkg.kind === 'module' && Boolean(pkg.enabled) && Boolean(pkg.nativeApp);
}

/**
 * 侧边栏「插件」分组（位于「系统」分组下方）：
 * 仅收录原生软件/桌面应用类插件（具备 nativeApp 配置，如 JackYun Scanner 及通过开放平台接入的第三方软件），
 * 不混入纯网页小工具；点击可进入插件控制台，右侧按钮一键直启原生软件。
 */
export default function DesktopSidebarPlugins({ collapsed }: { collapsed: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [groupCollapsed, setGroupCollapsed] = useState(false);
  const [openPluginId, setOpenPluginId] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);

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
      const list = (data?.result?.packages || []).filter(isSoftwarePlugin);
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
    const onChanged = () => void loadPlugins();
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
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
          <span>{isEn ? 'Software' : '软件'}</span>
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

                {!collapsed && (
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
