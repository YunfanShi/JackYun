'use client';
import { useState } from 'react';
import DesktopCueImageBackup from './desktop-cue-image-backup';
import DesktopDiagnosticsPanel from './desktop-diagnostics-panel';
import DesktopLanPanel from './desktop-lan-panel';
import DesktopPackagesPanel from './desktop-packages-panel';
import DesktopSqlPanel from './desktop-sql-panel';
import DesktopWorkspacePanel from './desktop-workspace-panel';

type TabId = 'data' | 'lan' | 'extensions' | 'diagnostics';

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'data', label: '本机数据' },
  { id: 'lan', label: '局域网' },
  { id: 'extensions', label: '更新' },
  { id: 'diagnostics', label: '诊断' },
];

export default function DesktopPlatformPanel() {
  const [activeTab, setActiveTab] = useState<TabId>('data');
  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  return (
    <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--card-border)] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-tight text-[var(--foreground)]">JackYun Desktop</h2>
            <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)]">
              v0.1.0
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            本机数据、备份、局域网协同与版本更新。
          </p>
        </div>
        <a
          href="/plugins"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
        >
          <span>插件中心</span>
          <span aria-hidden="true">→</span>
        </a>
      </div>

      <div
        role="tablist"
        aria-label="桌面设置分组"
        className="mt-5 inline-flex flex-wrap gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1"
      >
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-4 py-1.5 text-xs font-medium transition-colors ${
                selected
                  ? 'bg-[var(--foreground)] text-[var(--background)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="mt-5">
        {activeTab === 'data' && (
          <div className="space-y-4">
            <DesktopSqlPanel />
            <DesktopWorkspacePanel />
            <DesktopCueImageBackup />
          </div>
        )}
        {activeTab === 'lan' && <DesktopLanPanel />}
        {activeTab === 'extensions' && <DesktopPackagesPanel />}
        {activeTab === 'diagnostics' && <DesktopDiagnosticsPanel />}
      </div>
    </section>
  );
}
