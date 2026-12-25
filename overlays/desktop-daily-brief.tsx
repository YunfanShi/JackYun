'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

interface BriefTask {
  id: string;
  title: string;
  status: string;
  priority?: string;
  subjectName?: string;
  durationMinutes?: number;
  updatedAt?: string;
}

interface SqlSubject {
  subject: string;
  count: number;
}

export default function DesktopDailyBrief() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [dismissed, setDismissed] = useState(false);
  const [tasks, setTasks] = useState<BriefTask[]>([]);
  const [dueCues, setDueCues] = useState(0);
  const [topSubject, setTopSubject] = useState<SqlSubject | null>(null);
  const [loaded, setLoaded] = useState(false);

  const hour = new Date().getHours();
  const isEvening = hour >= 20 || hour < 5;

  useEffect(() => {
    try {
      const todayKey = `jackyun_brief_dismissed_${new Date().toISOString().slice(0, 10)}_${isEvening ? 'eve' : 'day'}`;
      if (window.sessionStorage.getItem(todayKey) === '1') {
        setDismissed(true);
        return;
      }
    } catch {}

    let cancelled = false;
    void (async () => {
      try {
        const [taskRes, sqlRes] = await Promise.all([
          fetch('/__desktop/v1/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'list-tasks', filter: 'all' }),
          }).catch(() => null),
          fetch('/__desktop/v1/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'stats' }),
          }).catch(() => null),
        ]);
        if (cancelled) return;
        if (taskRes && taskRes.ok) {
          const j = await taskRes.json().catch(() => ({}));
          const list = Array.isArray(j?.result) ? j.result : Array.isArray(j?.result?.tasks) ? j.result.tasks : [];
          setTasks(list);
        }
        if (sqlRes && sqlRes.ok) {
          const j = await sqlRes.json().catch(() => ({}));
          const st = j?.result;
          if (st) {
            setDueCues(Number(st.totalCues || 0));
            const subs = Array.isArray(st.subjects) ? (st.subjects as SqlSubject[]) : [];
            if (subs.length > 0) {
              setTopSubject([...subs].sort((a, b) => b.count - a.count)[0]);
            }
          }
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEvening]);

  const metrics = useMemo(() => {
    const todo = tasks.filter((t) => t.status !== 'done' && t.status !== 'archived');
    const done = tasks.filter((t) => t.status === 'done');
    const todayIso = new Date().toISOString().slice(0, 10);
    const doneToday = done.filter((t) => String(t.updatedAt || '').startsWith(todayIso));
    const sevenDaysAgo = Date.now() - 7 * 86400 * 1000;
    const doneLast7d = done.filter((t) => {
      const ts = Date.parse(String(t.updatedAt || ''));
      return Number.isFinite(ts) && ts >= sevenDaysAgo;
    });
    const avgDailyDone = Math.max(1, Math.round((doneLast7d.length / 7) * 10) / 10);
    const remainingMinutes = todo.reduce((sum, t) => sum + (Number(t.durationMinutes) || 25), 0);
    const top3 = todo
      .slice()
      .sort((a, b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1))
      .slice(0, 3);
    const estimatedDaysToClear = Math.max(1, Math.ceil(todo.length / avgDailyDone));
    const dailyPaceMinutes = Math.min(240, Math.max(25, Math.round(remainingMinutes / Math.min(estimatedDaysToClear, 7))));
    return { todoCount: todo.length, doneTodayCount: doneToday.length, avgDailyDone, remainingMinutes, top3, dailyPaceMinutes };
  }, [tasks]);

  if (dismissed || !loaded) return null;

  function dismiss() {
    setDismissed(true);
    try {
      const todayKey = `jackyun_brief_dismissed_${new Date().toISOString().slice(0, 10)}_${isEvening ? 'eve' : 'day'}`;
      window.sessionStorage.setItem(todayKey, '1');
    } catch {}
  }

  return (
    <section
      className="rounded-2xl border border-[var(--card-border)] p-4 shadow-[0_12px_32px_rgba(0,0,0,0.22)]"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--card) 78%, transparent)',
        backdropFilter: 'blur(28px) saturate(160%)',
        WebkitBackdropFilter: 'blur(28px) saturate(160%)',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--foreground)]/70" />
            <h2 className="text-xs font-semibold tracking-tight text-[var(--foreground)]">
              {isEvening
                ? (isEn ? 'Evening Study Wrap-Up' : '晚间学习复盘简报')
                : (isEn ? 'Daily Smart Brief & Pace Forecast' : '今日智能开场 · 真实速度预测')}
            </h2>
            <span className="rounded-full bg-[var(--foreground)]/[0.06] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
              {isEn
                ? `7d Pace: ${metrics.avgDailyDone}/day · ~${metrics.dailyPaceMinutes}m/day needed`
                : `近 7 天均速 ${metrics.avgDailyDone} 项/天 · 建议每日投入 ${metrics.dailyPaceMinutes} 分钟`}
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-[var(--muted-foreground)]">
            {isEvening
              ? (isEn
                  ? `Completed ${metrics.doneTodayCount} task(s) today · ${metrics.todoCount} remaining in queue.`
                  : `今日已完成 ${metrics.doneTodayCount} 项任务，队列剩余 ${metrics.todoCount} 项（约 ${metrics.remainingMinutes} 分钟）。`)
              : (isEn
                  ? `${metrics.todoCount} pending task(s) (~${metrics.remainingMinutes}m) · ${dueCues} CUE cards in bank${topSubject ? ` (largest: ${topSubject.subject} · ${topSubject.count})` : ''}.`
                  : `当前待办 ${metrics.todoCount} 项（约 ${metrics.remainingMinutes} 分钟）· 本地 CUE 错题库共 ${dueCues} 张${topSubject ? `（最多学科：${topSubject.subject} · ${topSubject.count} 张）` : ''}。`)}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="rounded-full px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
        >
          {isEn ? 'Dismiss' : '收起'}
        </button>
      </div>

      {metrics.top3.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {metrics.top3.map((t) => (
            <Link
              key={t.id}
              href="/study/tasks"
              className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-[var(--card-border)]/80 bg-[var(--foreground)]/[0.04] px-3 py-1 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--foreground)]/[0.1]"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.priority === 'high' ? 'bg-rose-400' : 'bg-emerald-400'}`} />
              <span className="truncate">{t.title}</span>
            </Link>
          ))}
          <Link
            href="/schedule"
            className="ml-auto inline-flex items-center gap-1 rounded-full bg-[var(--foreground)] px-3 py-1 text-[11px] font-semibold text-[var(--background)] hover:opacity-90"
          >
            {isEn ? 'Start CUE Review →' : '开启 CUE 复习 →'}
          </Link>
        </div>
      )}
    </section>
  );
}
