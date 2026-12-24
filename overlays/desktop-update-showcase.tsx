'use client';

import { useMemo, useState } from 'react';
import { useLanguage } from '@/components/language-provider';
import Link from 'next/link';
import Image from 'next/image';
import {
  DESKTOP_CURRENT_VERSION,
  DESKTOP_PORTAL_BASE_VERSION,
  DESKTOP_RELEASES,
  type DesktopReleaseEntry,
} from '@/lib/desktop-releases';
import {
  UPDATE_CATEGORIES,
  UPDATE_HISTORY,
  type UpdateCategory,
} from '@/lib/update-history';

type ViewMode = 'user' | 'developer' | 'portal';
type PortalCategoryFilter = '全部' | UpdateCategory;

function formatDateLabel(isoDate: string, en: boolean): string {
  const parsed = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  if (en) {
    return new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric' }).format(parsed);
  }
  return `${parsed.getFullYear()} 年 ${parsed.getMonth() + 1} 月 ${parsed.getDate()} 日`;
}

function DevChangeSection({
  label,
  tone,
  items,
}: {
  label: string;
  tone: 'added' | 'changed' | 'fixed';
  items: string[];
}) {
  if (!items.length) return null;
  const pillClass =
    tone === 'added'
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
      : tone === 'changed'
        ? 'border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]'
        : 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400';

  return (
    <div className="space-y-2">
      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${pillClass}`}>
        {label} ({items.length})
      </span>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-xs leading-6 text-[var(--foreground)] sm:text-[13px]">
            <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--muted-foreground)]/60" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function UpdateShowcase() {
  const { lang } = useLanguage();
  const en = lang === 'en';
  const [viewMode, setViewMode] = useState<ViewMode>('user');
  const [userCategory, setUserCategory] = useState<string>('全部');
  const [devCategory, setDevCategory] = useState<string>('全部');
  const [portalCategory, setPortalCategory] = useState<PortalCategoryFilter>('全部');

  const currentRelease: DesktopReleaseEntry = DESKTOP_RELEASES[0];

  const userCategories = useMemo(() => {
    const set = new Set<string>();
    for (const rel of DESKTOP_RELEASES) {
      for (const cat of rel.user.categories) set.add(cat);
    }
    return ['全部', ...Array.from(set)];
  }, []);

  const devCategories = useMemo(() => {
    const set = new Set<string>();
    for (const rel of DESKTOP_RELEASES) {
      for (const cat of rel.developer.categories) set.add(cat);
    }
    return ['全部', ...Array.from(set)];
  }, []);

  const visibleUserReleases = useMemo(
    () =>
      userCategory === '全部'
        ? DESKTOP_RELEASES
        : DESKTOP_RELEASES.filter((r) => r.user.categories.includes(userCategory)),
    [userCategory],
  );

  const visibleDevReleases = useMemo(
    () =>
      devCategory === '全部'
        ? DESKTOP_RELEASES
        : DESKTOP_RELEASES.filter((r) => r.developer.categories.includes(devCategory)),
    [devCategory],
  );

  const visiblePortalEntries = useMemo(
    () =>
      portalCategory === '全部'
        ? UPDATE_HISTORY
        : UPDATE_HISTORY.filter((entry) => entry.categories.includes(portalCategory)),
    [portalCategory],
  );

  return (
    <div className="relative -m-3 min-h-full bg-transparent text-[var(--foreground)] sm:-m-6 lg:-m-8">
      <nav className="sticky top-0 z-30 border-b border-[var(--card-border)] bg-[var(--background)]/72 px-5 py-3 backdrop-blur-2xl sm:px-9">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5 text-sm font-semibold tracking-tight">
            <Image src="/jackyun-logo.png" alt="" width={28} height={28} className="h-7 w-7 rounded-lg" />
            <span className="truncate">JackYun Desktop</span>
          </Link>
          <span className="rounded-md border border-[var(--card-border)] bg-[var(--card)] px-2 py-0.5 font-mono text-xs font-semibold">
            v{DESKTOP_CURRENT_VERSION}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('user')}
                className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                  viewMode === 'user'
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {en ? "What's New" : '更新亮点'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('developer')}
                className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                  viewMode === 'developer'
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {en ? 'Developer Notes' : '开发者日志'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('portal')}
                className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                  viewMode === 'portal'
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {en ? `Portal v${DESKTOP_PORTAL_BASE_VERSION}` : `网页基线`}
              </button>
            </div>
            <Link
              href="/help"
              className="hidden h-8 items-center rounded-xl border border-[var(--card-border)] bg-[var(--card)]/80 px-3 text-xs font-medium backdrop-blur-md transition hover:bg-black/5 dark:hover:bg-white/10 sm:inline-flex"
            >
              {en ? 'Help Center' : '帮助中心'}
            </Link>
            <Link
              href="/settings?section=about"
              className="hidden h-8 items-center rounded-xl border border-[var(--card-border)] bg-[var(--card)]/80 px-3 text-xs font-medium backdrop-blur-md transition hover:bg-black/5 dark:hover:bg-white/10 sm:inline-flex"
            >
              {en ? 'Settings' : '关于'}
            </Link>
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-9 sm:py-14">
        {viewMode === 'user' && (
          <div className="space-y-12">
            {/* User-Friendly Hero Card */}
            <section className="rounded-3xl border border-[var(--card-border)] bg-[var(--card)]/75 p-6 backdrop-blur-2xl shadow-[0_8px_32px_rgba(0,0,0,0.08)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.32)] sm:p-10">
              <div className="flex flex-wrap items-center gap-2.5 text-xs text-[var(--muted-foreground)]">
                <span className="rounded-full bg-[var(--foreground)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--background)]">
                  v{currentRelease.version}
                </span>
                <span>{formatDateLabel(currentRelease.date, en)}</span>
                <span>·</span>
                <span>{en ? 'Latest Release' : '最新版本'}</span>
              </div>

              <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-4xl">
                {currentRelease.user.title}
              </h1>
              <p className="mt-3 max-w-2xl text-sm leading-7 text-[var(--muted-foreground)] sm:text-base">
                {currentRelease.user.summary}
              </p>

              <div className="mt-7 grid gap-3 sm:grid-cols-2">
                {currentRelease.user.highlights.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)]/55 p-4 backdrop-blur-md transition hover:border-[var(--foreground)]/20"
                  >
                    <h2 className="text-sm font-semibold text-[var(--foreground)]">{item.label}</h2>
                    <p className="mt-1.5 text-xs leading-6 text-[var(--muted-foreground)] sm:text-[13px]">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {/* User Release Timeline */}
            <section className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                    {en ? 'Past Updates' : '历次更新'}
                  </h2>
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                    {en
                      ? 'A plain-language summary of what got better in every version.'
                      : '用直白的语言记录每个版本带来了哪些看得见的改进。'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {userCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setUserCategory(cat)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                        userCategory === cat
                          ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                          : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-4">
                {visibleUserReleases.map((rel, idx) => (
                  <article
                    key={rel.version}
                    className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)]/72 p-5 backdrop-blur-xl sm:p-6"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-0.5 font-mono text-xs font-semibold">
                        v{rel.version}
                      </span>
                      {idx === 0 && userCategory === '全部' && (
                        <span className="rounded-md bg-[var(--foreground)] px-2 py-0.5 text-[10px] font-semibold text-[var(--background)]">
                          {en ? 'Current' : '当前版本'}
                        </span>
                      )}
                      <time dateTime={rel.date} className="text-xs text-[var(--muted-foreground)]">
                        {formatDateLabel(rel.date, en)}
                      </time>
                      <div className="ml-auto flex flex-wrap gap-1.5">
                        {rel.user.categories.map((cat) => (
                          <span
                            key={cat}
                            className="rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]"
                          >
                            {cat}
                          </span>
                        ))}
                      </div>
                    </div>

                    <h3 className="mt-3 text-lg font-semibold tracking-tight">{rel.user.title}</h3>
                    <p className="mt-1 text-sm leading-6 text-[var(--muted-foreground)]">{rel.user.summary}</p>

                    <ul className="mt-4 space-y-2.5 border-t border-[var(--card-border)] pt-4">
                      {rel.user.highlights.map((h) => (
                        <li key={h.label} className="text-sm leading-6">
                          <span className="font-medium text-[var(--foreground)]">{h.label}</span>
                          <span className="text-[var(--muted-foreground)]"> — {h.detail}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </section>
          </div>
        )}

        {viewMode === 'developer' && (
          <div className="space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-mono text-xs text-[var(--muted-foreground)]">
                  SOURCE: releases.json · CHANGELOG.md · Portal v{DESKTOP_PORTAL_BASE_VERSION}
                </p>
                <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                  {en ? 'Developer Technical Changelog' : '开发者技术变更日志'}
                </h1>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  {en
                    ? 'Module-level changes, API endpoints, schema migrations, and runtime fixes.'
                    : '记录具体模块文件、本地接口、数据库迁移、算法参数与架构级修复，与仓库 CHANGELOG.md 自动同步。'}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {devCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setDevCategory(cat)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      devCategory === cat
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                        : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {visibleDevReleases.map((rel) => (
                <article
                  key={rel.version}
                  className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 sm:p-6"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-0.5 font-mono text-xs font-semibold">
                      v{rel.version}
                    </span>
                    <span className="rounded-md border border-[var(--card-border)] px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--muted-foreground)]">
                      {rel.channel}
                    </span>
                    <time dateTime={rel.date} className="font-mono text-xs text-[var(--muted-foreground)]">
                      {rel.date}
                    </time>
                    <div className="ml-auto flex flex-wrap gap-1.5">
                      {rel.developer.categories.map((cat) => (
                        <span
                          key={cat}
                          className="rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)]"
                        >
                          {cat}
                        </span>
                      ))}
                    </div>
                  </div>

                  <h2 className="mt-3 text-base font-semibold tracking-tight sm:text-lg">
                    {rel.developer.title}
                  </h2>
                  <p className="mt-1 text-xs leading-6 text-[var(--muted-foreground)] sm:text-sm">
                    {rel.developer.summary}
                  </p>

                  <div className="mt-4 space-y-4 border-t border-[var(--card-border)] pt-4">
                    <DevChangeSection label="Added" tone="added" items={rel.developer.changes.added} />
                    <DevChangeSection label="Changed" tone="changed" items={rel.developer.changes.changed} />
                    <DevChangeSection label="Fixed" tone="fixed" items={rel.developer.changes.fixed} />
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {viewMode === 'portal' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  {en
                    ? `Upstream JackYun Portal History (v${DESKTOP_PORTAL_BASE_VERSION})`
                    : `上游 JackYun Portal 历史记录（基线 v${DESKTOP_PORTAL_BASE_VERSION}）`}
                </h1>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  {en
                    ? 'Historical web portal changelog included in this desktop baseline.'
                    : '此处保留桌面端所基于的网页端历史更新记录，便于溯源查阅。'}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['全部', ...UPDATE_CATEGORIES] as PortalCategoryFilter[]).map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setPortalCategory(category)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      portalCategory === category
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                        : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {category}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {visiblePortalEntries.map((entry) => (
                <article
                  key={`${entry.date}-${entry.version}-${entry.title}`}
                  className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-0.5 font-mono text-xs font-semibold">
                      v{entry.version}
                    </span>
                    <time dateTime={entry.date} className="text-xs text-[var(--muted-foreground)]">
                      {entry.dateLabel}
                    </time>
                  </div>
                  <h3 className="mt-2.5 text-base font-semibold sm:text-lg">{entry.title}</h3>
                  <p className="mt-1 text-sm text-[var(--muted-foreground)]">{entry.summary}</p>
                  <ul className="mt-3 space-y-1.5 border-t border-[var(--card-border)] pt-3">
                    {entry.highlights.map((highlight) => (
                      <li key={highlight} className="flex items-start gap-2 text-sm leading-6 text-[var(--foreground)]">
                        <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--muted-foreground)]/60" />
                        <span>{highlight}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--card-border)] px-5 py-6 text-xs text-[var(--muted-foreground)] sm:px-9">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span>JackYun Desktop v{DESKTOP_CURRENT_VERSION}</span>
          <div className="flex gap-5">
            <Link href="/dashboard" className="hover:text-[var(--foreground)]">{en ? 'Home' : '返回主页'}</Link>
            <Link href="/settings" className="hover:text-[var(--foreground)]">{en ? 'Settings' : '设置'}</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
