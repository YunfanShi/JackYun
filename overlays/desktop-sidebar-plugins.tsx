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
        aria-current={active ? 'page' : undefined}
        title={collapsed ? 'Plugins 开放平台' : undefined}
        className="jy-nav-link group"
      >
        <span aria-hidden="true" className="material-icons-round shrink-0 text-[19px] text-[var(--foreground)]">
          extension
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate font-medium">Plugins</span>
            {activeWidgetCount > 0 && (
              <span className="rounded-md border border-[var(--card-border)] bg-[var(--card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                {activeWidgetCount} live
              </span>
            )}
          </>
        )}
      </Link>

      {!collapsed && workspaceTools.length > 0 && (
        <div className="mt-1 space-y-0.5 pl-1">
          {workspaceTools.map((tool) => (
            <Link
              key={tool.id}
              href={`/plugins?open=${encodeURIComponent(tool.id)}`}
              prefetch={false}
              className="jy-nav-link group text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              <span aria-hidden="true" className="material-icons-round shrink-0 text-base">
                widgets
              </span>
              <span className="min-w-0 flex-1 truncate">{tool.name}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
