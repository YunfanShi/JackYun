'use client';
import { useState } from 'react';
import DesktopCueImageBackup from './desktop-cue-image-backup';
import DesktopDiagnosticsPanel from './desktop-diagnostics-panel';
import DesktopLanPanel from './desktop-lan-panel';
import DesktopPackagesPanel from './desktop-packages-panel';
import DesktopSqlPanel from './desktop-sql-panel';
import DesktopWorkspacePanel from './desktop-workspace-panel';

type TabId = 'extensions' | 'lan' | 'data' | 'diagnostics';

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'extensions', label: '更新与签名' },
  { id: 'lan', label: '局域网协同' },
  { id: 'data', label: 'SQLite 与备份' },
  { id: 'diagnostics', label: '诊断与边界' },
];

export default function DesktopPlatformPanel() {
  const [activeTab, setActiveTab] = useState<TabId>('data');
  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  return (
    <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--card-border)] pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
            <h2 className="text-lg font-semibold tracking-tight text-[var(--foreground)]">JackYun Desktop 系统中心</h2>
            <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]">
              v0.1.0 · Web v__WEBSITE_VERSION__
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[var(--muted-foreground)]">
            管理本地 SQLite 主库、一体化备份、局域网音乐主机与软件包签名；扩展插件与悬浮组件请前往独立开放平台。
          </p>
        </div>
        <a
          href="/plugins"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
        >
          <span>打开开放平台 (/plugins)</span>
          <span aria-hidden="true">→</span>
        </a>
      </div>

      {/* Spacious single-row segmented pill bar (never cramped or truncated) */}
      <div
        role="tablist"
        aria-label="JackYun 桌面系统分组"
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
        {activeTab === 'extensions' && <DesktopPackagesPanel />}
        {activeTab === 'lan' && <DesktopLanPanel />}
        {activeTab === 'data' && (
          <div className="space-y-4">
            <DesktopSqlPanel />
            <DesktopWorkspacePanel />
            <DesktopCueImageBackup />
          </div>
        )}
        {activeTab === 'diagnostics' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4">
              <h3 className="text-sm font-semibold text-[var(--foreground)]">本地离线与联网能力边界</h3>
              <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-4">
                  <div className="font-semibold text-emerald-500">离线可用（无需登录与云端）</div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[var(--muted-foreground)]">
                    <li>本地 Next.js 核心界面、番茄钟、倒计时、MD2Word</li>
                    <li>CUE 本地图片（SQLite）、SQL 索引/迁移与一体化备份</li>
                    <li>空源沙箱扩展插件、悬浮组件、创造模式与故障自动回退</li>
                    <li>同 Wi-Fi 局域网同步音乐播放与终端实时广播</li>
                  </ul>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-4">
                  <div className="font-semibold text-[var(--foreground)]">按需联网（依赖外部服务）</div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[var(--muted-foreground)]">
                    <li>AI 对话、QuizWise AI 批改与雅思写作 AI 诊断</li>
                    <li>网易云音乐/B站外部流媒体、滴答清单/希悦集成</li>
                    <li>GitHub Releases 远程更新检查与下载</li>
                  </ul>
                </div>
              </div>
            </div>
            <DesktopDiagnosticsPanel />
          </div>
        )}
      </div>
    </section>
  );
}
