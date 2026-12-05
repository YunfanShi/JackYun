'use client';
import { useState } from 'react';
import DesktopCueImageBackup from './desktop-cue-image-backup';
import DesktopDiagnosticsPanel from './desktop-diagnostics-panel';
import DesktopLanPanel from './desktop-lan-panel';
import DesktopPackagesPanel from './desktop-packages-panel';
import DesktopSqlPanel from './desktop-sql-panel';
import DesktopWorkspacePanel from './desktop-workspace-panel';

type TabId = 'extensions' | 'lan' | 'data' | 'diagnostics';

const TABS: ReadonlyArray<{ id: TabId; label: string; desc: string }> = [
  { id: 'extensions', label: '扩展与更新', desc: '开放插件沙箱、本地/远程更新与验签' },
  { id: 'lan', label: '局域网协同', desc: '同步音乐主机、毫秒时钟与终端广播' },
  { id: 'data', label: 'SQL 与备份', desc: 'SQLite 迁移、CUE 图片与一体化备份' },
  { id: 'diagnostics', label: '诊断与边界', desc: '运行日志、性能指标与离线/联网说明' },
];

export default function DesktopPlatformPanel() {
  const [activeTab, setActiveTab] = useState<TabId>('extensions');
  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  return (
    <section className="rounded-3xl border border-[var(--card-border)]/80 bg-[color-mix(in_srgb,var(--card)_78%,transparent)] p-5 shadow-lg backdrop-blur-2xl transition-colors sm:p-6">
      {/* Sleek Hero Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--card-border)] pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#34A853]" aria-hidden="true" />
            <h2 className="text-xl font-bold tracking-tight text-[var(--foreground)]">JackYun Desktop 开放平台</h2>
            <span className="rounded-full bg-[#4285F4]/10 px-2.5 py-0.5 text-xs font-medium text-[#4285F4]">
              v0.1.0 预览版
            </span>
          </div>
          <p className="mt-1.5 text-sm text-[var(--muted-foreground)]">
            本地优先的 Mac 桌面学习与插件平台 · 内置网页 v__WEBSITE_VERSION__ · 扩展 SDK v1.2.0
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a
            href="/plugins"
            className="rounded-xl bg-[#4285F4] px-3.5 py-1.5 font-semibold text-white shadow-sm hover:opacity-90"
          >
            打开开放能力平台 (/plugins) →
          </a>
          <span className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[var(--muted-foreground)]">
            空源沙箱隔离
          </span>
          <span className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[var(--muted-foreground)]">
            SQLite WAL
          </span>
        </div>
      </div>

      {/* Segmented Navigation Tabs (lazy mounts each panel for optimal performance) */}
      <div
        role="tablist"
        aria-label="JackYun 桌面平台功能分组"
        className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1.5 sm:grid-cols-4"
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
              className={`rounded-lg px-3 py-2 text-left transition-all duration-150 ${
                selected
                  ? 'bg-[#4285F4] text-white shadow-sm'
                  : 'text-[var(--foreground)] hover:bg-[var(--card)]'
              }`}
            >
              <div className="text-xs font-semibold sm:text-sm">{tab.label}</div>
              <div className={`mt-0.5 truncate text-[11px] ${selected ? 'text-white/85' : 'text-[var(--muted-foreground)]'}`}>
                {tab.desc}
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Tab Content — only the selected tab mounts & fetches, keeping Settings fast */}
      <div className="mt-4">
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
              <div className="mt-2.5 grid gap-3 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <div className="font-semibold text-[#34A853]">离线可用（无需登录与云端）</div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[var(--muted-foreground)]">
                    <li>本地 Next.js 核心界面、番茄钟、倒计时、MD2Word</li>
                    <li>CUE 本地图片（SQLite）、SQL 索引/迁移与一体化备份</li>
                    <li>空源沙箱扩展插件、本地更新包安装与故障自动回退</li>
                    <li>同 Wi-Fi 局域网同步音乐与插件实时广播</li>
                  </ul>
                </div>
                <div className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <div className="font-semibold text-[#FBBC05]">按需联网（依赖外部服务）</div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[var(--muted-foreground)]">
                    <li>AI 对话、QuizWise AI 批改与雅思写作 AI 诊断</li>
                    <li>网易云音乐/B站外部流媒体、滴答清单/希悦集成</li>
                    <li>Supabase 云端账号同步与 GitHub Releases 远程更新检查</li>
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
