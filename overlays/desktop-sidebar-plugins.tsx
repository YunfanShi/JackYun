'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { PLUGINS_CHANGED_EVENT } from './desktop-plugin-host';
import type { DesktopPluginRecord } from './desktop-plugin-sdk-frame';

export default function DesktopSidebarPlugins({ collapsed }: { collapsed: boolean }) {
  const pathname = usePathname();
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);

  const load = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const response = await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
      });
      if (!response.ok) return;
      const data = await response.json();
      setPlugins(
        (data?.result?.packages || []).filter(
          (pkg: DesktopPluginRecord) => pkg.kind === 'module' && pkg.enabled,
        ),
      );
    } catch {
      // Quietly ignore
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    void load();
    const onChanged = () => void load();
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
  }, [load]);

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  const active = pathname === '/plugins' || pathname.startsWith('/plugins/');
  const workspaceTools = plugins.filter((p) => p.ui?.surface !== 'widget');
  const activeWidgetCount = plugins.filter((p) => p.ui?.surface === 'widget').length;

  return (
    <section className="mb-3 border-b border-[var(--sidebar-border)] pb-3">
      <Link
        href="/plugins"
        prefetch={false}
        title={collapsed ? '开放平台 · Plugins' : undefined}
        className={`jy-nav-link group ${
          active
            ? 'bg-[#4285F4]/12 text-[#4285F4] font-semibold'
            : 'bg-gradient-to-r from-[#4285F4]/8 to-purple-500/8'
        }`}
      >
        <span aria-hidden="true" className="material-icons-round shrink-0 text-xl text-[#4285F4]">
          extension
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate">开放平台 · Plugins</span>
            {activeWidgetCount > 0 && (
              <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                {activeWidgetCount} 浮窗
              </span>
            )}
          </>
        )}
      </Link>

      {!collapsed && workspaceTools.length > 0 && (
        <div className="mt-1.5 space-y-0.5 pl-1">
          {workspaceTools.map((tool) => (
            <Link
              key={tool.id}
              href={`/plugins?open=${encodeURIComponent(tool.id)}`}
              prefetch={false}
              className="jy-nav-link group text-xs"
            >
              <span aria-hidden="true" className="shrink-0 text-base">
                {tool.ui?.icon || '🧩'}
              </span>
              <span className="min-w-0 flex-1 truncate">{tool.name}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
