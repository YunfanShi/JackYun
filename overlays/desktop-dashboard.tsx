'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import CueDashboard from '@/components/modules/schedule/cue-dashboard';
import { OPEN_GUIDE_FLOAT_EVENT, OPEN_PLUGIN_LAUNCHER_EVENT, PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';
import type { DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';

const WORKSPACE_TOOLS = [
  { id: 'schedule', titleZh: '日程与错题', titleEn: 'Schedule & Reviews', descZh: '本地数据库错题与间隔复习', descEn: 'Local SQLite review bank & spacing', icon: 'tune', href: '/schedule' },
  { id: 'study', titleZh: '学习计划', titleEn: 'Study Plan', descZh: '目标拆解与每日专注任务', descEn: 'Goal breakdown & daily focus tasks', icon: 'school', href: '/study' },
  { id: 'vocab', titleZh: '词汇宝库', titleEn: 'Vocabulary', descZh: '离线词库积累与复习', descEn: 'Offline vocabulary builder & drill', icon: 'menu_book', href: '/vocab' },
  { id: 'memory', titleZh: '记忆训练', titleEn: 'Memory Lab', descZh: '定义、课文与对比记忆', descEn: 'Definitions, passages & recall', icon: 'psychology_alt', href: '/memory' },
  { id: 'pomodoro', titleZh: '番茄专注', titleEn: 'Pomodoro', descZh: '沉浸式深度专注计时', descEn: 'Distraction-free focus timer', icon: 'timer', href: '/pomodoro' },
  { id: 'countdown', titleZh: '倒计日', titleEn: 'Countdown', descZh: '考试与重要里程碑追踪', descEn: 'Exam & milestone tracker', icon: 'event', href: '/countdown' },
  { id: 'mock', titleZh: '模拟刷题', titleEn: 'Mock Practice', descZh: '真题模拟与即时复盘', descEn: 'Timed practice & instant review', icon: 'quiz', href: '/mock-portal' },
  { id: 'md2word', titleZh: '文档转换', titleEn: 'MD to Word', descZh: '本地文档离线格式转换', descEn: 'Offline Markdown to Word export', icon: 'description', href: '/md2word' },
  { id: 'tools', titleZh: '实用工具箱', titleEn: 'Toolbox', descZh: '离线实用效率小工具', descEn: 'Offline productivity utilities', icon: 'build', href: '/tools' },
  { id: 'plugins', titleZh: '开放平台', titleEn: 'Plugin Platform', descZh: '安装插件、原生后端与工坊', descEn: 'Install plugins, backends & studio', icon: 'extension', href: '/plugins' },
];

function greetingKeyByHour(): 'greetingLate' | 'greetingMorning' | 'greetingAfternoon' | 'greetingEvening' {
  const h = new Date().getHours();
  if (h < 6) return 'greetingLate';
  if (h < 12) return 'greetingMorning';
  if (h < 18) return 'greetingAfternoon';
  return 'greetingEvening';
}

export default function DesktopDashboardPage() {
  const router = useRouter();
  const { lang } = useLanguage();
  const t = DESKTOP_I18N[lang === 'en' ? 'en' : 'zh'];
  const [greetingKey, setGreetingKey] = useState<'greetingWelcome' | 'greetingLate' | 'greetingMorning' | 'greetingAfternoon' | 'greetingEvening'>('greetingWelcome');
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [sqlStats, setSqlStats] = useState<{ totalCues: number; totalReviews: number; primarySource: string } | null>(null);
  const [prompt, setPrompt] = useState('');

  const loadDesktopData = useCallback(async () => {
    try {
      const [pkgRes, sqlRes] = await Promise.all([
        fetch('/__desktop/v1/packages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'list' }),
        }),
        fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stats' }),
        }),
      ]);
      if (pkgRes.ok) {
        const pkgJson = await pkgRes.json();
        setPlugins((pkgJson?.result?.packages || []).filter((p: DesktopPluginRecord) => p.kind === 'module'));
      }
      if (sqlRes.ok) {
        const sqlJson = await sqlRes.json();
        if (sqlJson?.result) setSqlStats(sqlJson.result);
      }
    } catch {
      // Quietly ignore during startup
    }
  }, []);

  useEffect(() => {
    setGreetingKey(greetingKeyByHour());
    void loadDesktopData();
    const onChanged = () => void loadDesktopData();
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
  }, [loadDesktopData]);

  async function togglePlugin(plugin: DesktopPluginRecord) {
    try {
      await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle', id: plugin.id, enabled: !plugin.enabled }),
      });
      window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
    } catch {
      // Quiet
    }
  }

  function submitAi(e: React.FormEvent) {
    e.preventDefault();
    const q = prompt.trim();
    router.push(q ? `/ai?mode=chat&prompt=${encodeURIComponent(q)}` : '/ai?mode=chat');
  }

  return (
    <div className="page-enter mx-auto max-w-[1440px] space-y-7 pb-12">
      {/* Calm, spacious commercial hero */}
      <section className="flex flex-wrap items-end justify-between gap-6 border-b border-[var(--card-border)] pb-7">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1 text-[11px] font-medium tracking-wide text-[var(--muted-foreground)]">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>{t.badgeOffline}</span>
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-[-0.035em] text-[var(--foreground)] sm:text-4xl">
            {t[greetingKey]}{t.heroTitleSuffix}
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--muted-foreground)]">
            {t.heroDesc}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_GUIDE_FLOAT_EVENT))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/25"
          >
            <span className="material-icons-round text-base">explore</span>
            <span>{t.guideBtnLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_PLUGIN_LAUNCHER_EVENT))}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/25"
          >
            <span className="material-icons-round text-base">extension</span>
            <span>{t.btnLauncher}</span>
            <kbd className="rounded bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">⌘⇧P</kbd>
          </button>
          <Link
            prefetch={false}
            href="/schedule"
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
          >
            <span>{t.btnSchedule}</span>
            <span className="material-icons-round text-base">arrow_forward</span>
          </Link>
        </div>
      </section>

      {/* Balanced 2-column Commercial Bento Showcase */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Left Bento: Everything is a plugin */}
        <section className="flex min-w-0 flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 sm:p-7">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--foreground)]">
                  {t.bentoPluginsTitle}
                </h2>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
                  {t.bentoPluginsDesc}
                </p>
              </div>
              <Link
                prefetch={false}
                href="/plugins"
                className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
              >
                {t.bentoPluginsAll} →
              </Link>
            </div>

            <div className="mt-5 space-y-2.5">
              {plugins.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--card-border)] bg-[var(--background)]/60 p-6 text-center">
                  <p className="text-xs text-[var(--muted-foreground)]">{t.bentoPluginsEmpty}</p>
                  <Link
                    prefetch={false}
                    href="/plugins?tab=discover"
                    className="mt-3 inline-flex rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)]"
                  >
                    {t.bentoPluginsDiscover}
                  </Link>
                </div>
              ) : (
                plugins.slice(0, 4).map((plugin) => (
                  <div
                    key={plugin.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2.5 transition-colors hover:border-[var(--foreground)]/20"
                  >
                    <Link
                      prefetch={false}
                      href={plugin.ui?.surface === 'widget' ? '/plugins' : `/plugins?open=${encodeURIComponent(plugin.id)}`}
                      className="flex min-w-0 flex-1 items-center gap-3"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)]">
                        <span className="material-icons-round text-base">
                          {plugin.ui?.surface === 'widget' ? 'timer' : 'extension'}
                        </span>
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--foreground)]">{plugin.name}</div>
                        <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                          {plugin.ui?.surface === 'widget' ? t.surfaceWidget : t.surfaceWorkspace} · v{plugin.version}
                        </div>
                      </div>
                    </Link>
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
                ))
              )}
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-[var(--card-border)] pt-4 text-xs">
            <span className="text-[var(--muted-foreground)]">{t.bentoPluginsFooter}</span>
            <Link prefetch={false} href="/plugins?tab=creator" className="font-medium text-[var(--foreground)] hover:underline">
              {t.bentoPluginsCreate}
            </Link>
          </div>
        </section>

        {/* Right Bento: Assistant & Local SQLite Engine Status */}
        <section className="flex min-w-0 flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 sm:p-7">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--foreground)]">
                  {t.bentoAiTitle}
                </h2>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
                  {t.bentoAiDesc}
                </p>
              </div>
              <Link
                prefetch={false}
                href="/settings?section=about"
                className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
              >
                {t.bentoAiSqlBtn}
              </Link>
            </div>

            <form
              onSubmit={submitAi}
              className="mt-5 flex items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1.5 transition-colors focus-within:border-[var(--foreground)]/30"
            >
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={t.bentoAiPlaceholder}
                className="h-9 min-w-0 flex-1 bg-transparent px-3 text-xs text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
              />
              <button
                type="submit"
                aria-label={t.aiChatMode}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--foreground)] text-[var(--background)] transition-opacity hover:opacity-90"
              >
                <span className="material-icons-round text-base">arrow_upward</span>
              </button>
            </form>

            <div className="mt-4 grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
                <div className="text-[11px] text-[var(--muted-foreground)]">{t.statCues}</div>
                <div className="mt-1 text-xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                  {sqlStats?.totalCues ?? '—'}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
                <div className="text-[11px] text-[var(--muted-foreground)]">{t.statReviews}</div>
                <div className="mt-1 text-xl font-semibold tracking-tight text-[var(--foreground)] tabular-nums">
                  {sqlStats?.totalReviews ?? '—'}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
                <div className="text-[11px] text-[var(--muted-foreground)]">{t.statSource}</div>
                <div className="mt-1 truncate text-sm font-semibold text-[var(--foreground)]">
                  {sqlStats?.primarySource === 'sqlite-primary' ? t.sourceSqlite : t.sourceHybrid}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-[var(--card-border)] pt-4 text-xs">
            <div className="flex items-center gap-3">
              <Link prefetch={false} href="/ai?mode=chat" className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                {t.aiChatMode}
              </Link>
              <Link prefetch={false} href="/ai?mode=agent" className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                {t.aiAgentMode}
              </Link>
            </div>
            <Link prefetch={false} href="/settings?section=data" className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
              {t.localBackupLink} →
            </Link>
          </div>
        </section>
      </div>

      {/* Today's Review Overview */}
      <section className="overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] px-6 py-4">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{t.cueOverviewTitle}</h2>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">{t.cueOverviewDesc}</p>
          </div>
          <Link prefetch={false} href="/schedule" className="text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
            {t.cueOverviewOpen} →
          </Link>
        </div>
        <CueDashboard />
      </section>

      {/* Clean Monochrome Tool Grid */}
      <section>
        <div className="mb-4 flex items-end justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--muted-foreground)]">{t.workspaceSectionLabel}</p>
            <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[var(--foreground)]">{t.workspaceSectionTitle}</h2>
          </div>
          <span className="text-xs text-[var(--muted-foreground)]">{WORKSPACE_TOOLS.length} {t.workspaceCountSuffix}</span>
        </div>
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
          {WORKSPACE_TOOLS.map((tool) => (
            <Link
              key={tool.id}
              prefetch={false}
              href={tool.href}
              className="group flex flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--foreground)]/20"
            >
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] transition-colors group-hover:border-[var(--foreground)]/25">
                <span className="material-icons-round text-xl">{tool.icon}</span>
              </span>
              <div className="mt-4">
                <div className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
                  {lang === 'en' ? tool.titleEn : tool.titleZh}
                </div>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
                  {lang === 'en' ? tool.descEn : tool.descZh}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
