'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_CURRENT_VERSION } from '@/lib/desktop-releases';
import {
  HELP_ARTICLES,
  HELP_CATEGORIES,
  HELP_QUICK_CARDS,
  HELP_SHORTCUTS,
  type HelpCategoryId,
} from '@/lib/desktop-help-knowledge';

export default function DesktopHelpCenterPage() {
  const { lang } = useLanguage();
  const en = lang === 'en';
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<HelpCategoryId>('all');

  const normalizedQuery = query.trim().toLowerCase();

  const filteredArticles = useMemo(() => {
    return HELP_ARTICLES.filter((article) => {
      if (activeCategory !== 'all' && activeCategory !== 'shortcuts' && article.category !== activeCategory) {
        return false;
      }
      if (!normalizedQuery) return true;
      const haystack = [
        article.title,
        article.subtitle,
        article.entryPath,
        article.badge || '',
        ...article.keywords,
        ...article.steps,
        ...(article.tips || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [activeCategory, normalizedQuery]);

  const filteredShortcuts = useMemo(() => {
    if (!normalizedQuery) return HELP_SHORTCUTS;
    return HELP_SHORTCUTS.filter((item) =>
      `${item.keys} ${item.scope} ${item.description}`.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: HELP_ARTICLES.length,
      shortcuts: HELP_SHORTCUTS.length,
    };
    for (const a of HELP_ARTICLES) {
      counts[a.category] = (counts[a.category] || 0) + 1;
    }
    return counts;
  }, []);

  const showQuickGrid = activeCategory === 'all' && !normalizedQuery;
  const showShortcutsSection =
    activeCategory === 'shortcuts' ||
    (activeCategory === 'all' && (!normalizedQuery || filteredShortcuts.length > 0));

  return (
    <div className="relative -m-3 min-h-full bg-transparent text-[var(--foreground)] sm:-m-6 lg:-m-8">
      {/* Sticky Obsidian Glass Top Bar */}
      <nav className="sticky top-0 z-30 border-b border-[var(--card-border)] bg-[var(--background)]/72 px-5 py-3 backdrop-blur-2xl sm:px-9">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5 text-sm font-semibold tracking-tight">
            <Image src="/jackyun-logo.png" alt="" width={28} height={28} className="h-7 w-7 rounded-lg" />
            <span className="truncate">{en ? 'JackYun Help Center' : 'JackYun 帮助中心'}</span>
          </Link>
          <span className="rounded-md border border-[var(--card-border)] bg-[var(--card)]/80 px-2 py-0.5 font-mono text-xs font-semibold">
            v{DESKTOP_CURRENT_VERSION}
          </span>

          <div className="ml-auto flex flex-1 items-center justify-end gap-2 sm:max-w-md">
            <div className="relative flex-1">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={en ? 'Search features, LAN, Feynman, shortcuts...' : '搜索功能、入口或快捷键（如 LAN / 费曼 / 扫码 / 合并）...'}
                className="h-9 w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)]/75 px-3.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] backdrop-blur-md outline-none transition focus:border-[var(--foreground)]/35"
              />
            </div>
            <Link
              href="/update"
              className="hidden h-9 shrink-0 items-center rounded-xl border border-[var(--card-border)] bg-[var(--card)]/80 px-3 text-xs font-medium backdrop-blur-md transition hover:bg-black/5 dark:hover:bg-white/10 sm:inline-flex"
            >
              {en ? "What's New" : '更新日志'}
            </Link>
          </div>
        </div>
      </nav>

      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-9 sm:py-10">
        {/* Compact Hero */}
        <section className="rounded-3xl border border-[var(--card-border)] bg-[var(--card)]/75 p-6 backdrop-blur-2xl shadow-[0_8px_32px_rgba(0,0,0,0.06)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.3)] sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--muted-foreground)]">
                JACKYUN DESKTOP · HELP &amp; AI KNOWLEDGE BASE · v{DESKTOP_CURRENT_VERSION}
              </p>
              <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                {en ? 'Master every module in JackYun' : '快速上手 JackYun 全套学习与多端工作流'}
              </h1>
              <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
                涵盖 LAN 局域网全功能主机、ChatGPT 费曼分屏复习、按科任务管理、AI 多模型与快问、JackYun Scanner 4K 扫描、刷题/笔记/音乐与 12+ 插件生态。右下角 AI 快问与 AI 助手已自动接入本帮助文档，可直接提问解答。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/settings"
                className="inline-flex h-9 items-center rounded-xl bg-[var(--foreground)] px-4 text-xs font-medium text-[var(--background)] transition hover:opacity-90"
              >
                前往设置 / LAN →
              </Link>
              <Link
                href="/schedule"
                className="inline-flex h-9 items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)]/60 px-4 text-xs font-medium text-[var(--foreground)] backdrop-blur-md transition hover:bg-black/5 dark:hover:bg-white/10"
              >
                进入 CUE 日程
              </Link>
            </div>
          </div>
        </section>

        {/* Main 2-Column Content */}
        <div className="mt-8 grid gap-6 lg:grid-cols-[235px_1fr]">
          {/* Left Category Sidebar */}
          <aside className="lg:sticky lg:top-20 lg:self-start">
            <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)]/70 p-2.5 backdrop-blur-xl">
              <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[var(--muted-foreground)]">
                {en ? 'Categories' : '功能目录'}
              </div>
              <div className="mt-1 flex flex-row flex-wrap gap-1 lg:flex-col">
                {HELP_CATEGORIES.map((cat) => {
                  const isActive = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategory(cat.id)}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                        isActive
                          ? 'bg-[var(--foreground)] text-[var(--background)]'
                          : 'text-[var(--muted-foreground)] hover:bg-black/5 hover:text-[var(--foreground)] dark:hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">{en ? cat.enLabel : cat.label}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          isActive ? 'text-[var(--background)]/75' : 'text-[var(--muted-foreground)]/70'
                        }`}
                      >
                        {categoryCounts[cat.id] ?? 0}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          {/* Right Guides Stream */}
          <div className="min-w-0 space-y-8">
            {/* Quick-Start Bento */}
            {showQuickGrid && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
                    核心功能直达
                  </h2>
                  <span className="text-xs text-[var(--muted-foreground)]">点击卡片筛选对应指南或直接打开模块</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {HELP_QUICK_CARDS.map((card) => (
                    <div
                      key={card.title}
                      className="flex flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)]/72 p-4 backdrop-blur-xl transition hover:border-[var(--foreground)]/25"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/60 px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                            {card.tag}
                          </span>
                        </div>
                        <h3 className="mt-2.5 text-sm font-semibold text-[var(--foreground)]">{card.title}</h3>
                        <p className="mt-1.5 text-xs leading-5 text-[var(--muted-foreground)]">{card.desc}</p>
                      </div>
                      <div className="mt-4 flex items-center justify-between border-t border-[var(--card-border)] pt-3 text-xs">
                        <button
                          type="button"
                          onClick={() => setActiveCategory(card.category)}
                          className="font-medium text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
                        >
                          查看说明
                        </button>
                        <Link
                          href={card.href}
                          className="font-medium text-[var(--foreground)] transition hover:opacity-75"
                        >
                          打开模块 →
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Detailed Articles */}
            {activeCategory !== 'shortcuts' && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
                    {normalizedQuery
                      ? `搜索结果（${filteredArticles.length} 篇）`
                      : HELP_CATEGORIES.find((c) => c.id === activeCategory)?.label || '详细指南'}
                  </h2>
                  {normalizedQuery && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      清除搜索
                    </button>
                  )}
                </div>

                {filteredArticles.length === 0 ? (
                  <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)]/70 p-8 text-center text-sm text-[var(--muted-foreground)] backdrop-blur-xl">
                    没有找到匹配「{query}」的帮助条目，可以试试搜索：LAN、费曼、扫描、合并、灵动岛、备份。
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredArticles.map((article) => {
                      const catObj = HELP_CATEGORIES.find((c) => c.id === article.category);
                      return (
                        <article
                          key={article.id}
                          className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)]/72 p-5 backdrop-blur-xl sm:p-6"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full border border-[var(--card-border)] bg-[var(--background)]/65 px-2.5 py-0.5 text-[11px] text-[var(--muted-foreground)]">
                              {catObj?.label}
                            </span>
                            {article.badge && (
                              <span className="rounded-full bg-[var(--foreground)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--background)]">
                                {article.badge}
                              </span>
                            )}
                          </div>

                          <h3 className="mt-3 text-base font-semibold tracking-tight sm:text-lg">
                            {article.title}
                          </h3>
                          <p className="mt-1 text-xs leading-6 text-[var(--muted-foreground)] sm:text-sm">
                            {article.subtitle}
                          </p>

                          <div className="mt-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)]/55 px-3 py-2 text-xs text-[var(--muted-foreground)]">
                            <span className="font-semibold text-[var(--foreground)]">功能入口：</span>
                            <span>{article.entryPath}</span>
                          </div>

                          <ol className="mt-4 space-y-2 border-t border-[var(--card-border)] pt-4">
                            {article.steps.map((step, idx) => (
                              <li key={idx} className="flex items-start gap-2.5 text-xs leading-6 text-[var(--foreground)] sm:text-[13px]">
                                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--card-border)] bg-[var(--background)]/70 font-mono text-[10px] font-semibold text-[var(--muted-foreground)]">
                                  {idx + 1}
                                </span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ol>

                          {article.tips && article.tips.length > 0 && (
                            <div className="mt-4 rounded-xl border border-[var(--card-border)] bg-[var(--background)]/55 px-3.5 py-2.5 text-xs leading-6 text-[var(--muted-foreground)]">
                              {article.tips.map((tip, idx) => (
                                <p key={idx}>提示：{tip}</p>
                              ))}
                            </div>
                          )}

                          {article.action && (
                            <div className="mt-4 flex justify-end">
                              <Link
                                href={article.action.href}
                                className="inline-flex items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)]/65 px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition hover:bg-black/5 dark:hover:bg-white/10"
                              >
                                {article.action.label} →
                              </Link>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Shortcuts Table */}
            {showShortcutsSection && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
                  常用快捷键速查
                </h2>
                <div className="overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]/72 backdrop-blur-xl">
                  <div className="divide-y divide-[var(--card-border)]">
                    {filteredShortcuts.map((item) => (
                      <div
                        key={`${item.keys}-${item.scope}`}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs sm:text-[13px]"
                      >
                        <div className="flex items-center gap-3">
                          <kbd className="inline-flex min-w-[76px] items-center justify-center rounded-lg border border-[var(--card-border)] bg-[var(--background)]/80 px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--foreground)]">
                            {item.keys}
                          </kbd>
                          <span className="rounded-md border border-[var(--card-border)] bg-[var(--background)]/50 px-2 py-0.5 text-[11px] text-[var(--muted-foreground)]">
                            {item.scope}
                          </span>
                        </div>
                        <span className="text-[var(--muted-foreground)]">{item.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
