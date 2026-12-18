'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { readScheduleState, SCHEDULE_STORAGE_KEY } from '@/lib/learning/workspace-reader';
import {
  computeUnitRetentionHeatmap,
  loadCueFsrsConfig,
  type UnitHeatmapCell,
} from '@/lib/learning/cue-fsrs';
import { useRepositoryValue } from '@/hooks/use-repository-value';
import { useLanguage } from '@/components/language-provider';

interface RiskUnitItem {
  key: string;
  subjectName: string;
  unit: string;
  total: number;
  forgettingDue: number;
  leeches: number;
  retentionPct: number;
  isExamProjected: boolean;
  examDaysRemaining: number | null;
  pendingTaskCount: number;
  riskScore: number;
  level: 'red' | 'amber' | 'green';
}

function localTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function countPendingTasksBySubject(): Map<string, number> {
  const counts = new Map<string, number>();
  try {
    const raw = window.localStorage.getItem('jackyun_desktop_tasks_v2')
      || window.localStorage.getItem('jackyun_tasks_v1')
      || '';
    if (!raw) return counts;
    const parsed = JSON.parse(raw) as { tasks?: Array<{ done?: boolean; status?: string; course?: string; subject?: string; title?: string }> };
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.tasks) ? parsed.tasks : [];
    for (const t of list) {
      if (!t || t.done || t.status === 'done' || t.status === 'completed') continue;
      const subj = String(t.course || t.subject || '').trim().toLowerCase();
      if (!subj) continue;
      counts.set(subj, (counts.get(subj) || 0) + 1);
    }
  } catch {
    // Ignore local task storage read issues
  }
  return counts;
}

export default function DesktopExamRiskRadar() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const scheduleRaw = useRepositoryValue(SCHEDULE_STORAGE_KEY);
  const [taskCounts, setTaskCounts] = useState<Map<string, number>>(() => new Map());

  useEffect(() => {
    const refreshTasks = () => setTaskCounts(countPendingTasksBySubject());
    refreshTasks();
    window.addEventListener('storage', refreshTasks);
    return () => window.removeEventListener('storage', refreshTasks);
  }, []);

  const { items, totalUnits } = useMemo(() => {
    try {
      const state = readScheduleState({
        getItem: (key: string) => (key === SCHEDULE_STORAGE_KEY ? scheduleRaw : null),
      });
      const cues = Array.isArray(state?.cues) ? state.cues : [];
      const reviews = Array.isArray(state?.cueReviews) ? state.cueReviews : [];
      if (cues.length === 0) return { items: [] as RiskUnitItem[], totalUnits: 0 };

      const config = loadCueFsrsConfig();
      const cells: UnitHeatmapCell[] = computeUnitRetentionHeatmap(cues, reviews, localTodayKey(), config);

      const scored: RiskUnitItem[] = cells.map((cell) => {
        const isExamProjected = cell.projectedExamRetention !== null && cell.projectedExamRetention !== undefined;
        const rawR = isExamProjected
          ? (cell.projectedExamRetention as number)
          : (cell.avgRetrievability ?? 1);
        const retentionPct = Math.max(0, Math.min(100, Math.round(rawR * 100)));
        const examDays = cell.examDaysRemaining ?? null;

        const subjLower = cell.subjectName.toLowerCase();
        let pendingTaskCount = 0;
        for (const [k, v] of taskCounts.entries()) {
          if (k === subjLower || k.includes(subjLower) || subjLower.includes(k)) {
            pendingTaskCount += v;
          }
        }

        const examUrgency =
          examDays !== null && examDays >= 0
            ? examDays <= 7
              ? 42
              : examDays <= 14
                ? 28
                : examDays <= 30
                  ? 14
                  : 4
            : 0;
        const retentionGap = Math.max(0, 92 - retentionPct);
        const riskScore =
          retentionGap * 1.45
          + examUrgency
          + cell.forgettingDue * 2.5
          + cell.leeches * 6
          + Math.min(pendingTaskCount, 5) * 3;

        const level: 'red' | 'amber' | 'green' =
          retentionPct < 75 || (examDays !== null && examDays <= 14 && retentionPct < 85) || cell.leeches >= 3
            ? 'red'
            : retentionPct < 86 || cell.forgettingDue >= 4
              ? 'amber'
              : 'green';

        return {
          key: `${cell.subjectId}::${cell.unit}`,
          subjectName: cell.subjectName,
          unit: cell.unit,
          total: cell.total,
          forgettingDue: cell.forgettingDue,
          leeches: cell.leeches,
          retentionPct,
          isExamProjected,
          examDaysRemaining: examDays,
          pendingTaskCount,
          riskScore,
          level,
        };
      });

      scored.sort((a, b) => b.riskScore - a.riskScore);
      return {
        totalUnits: scored.length,
        items: scored.filter((s) => s.level !== 'green').slice(0, 4),
      };
    } catch {
      return { items: [] as RiskUnitItem[], totalUnits: 0 };
    }
  }, [scheduleRaw, taskCounts]);

  if (totalUnits === 0) return null;

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] px-6 py-4">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-rose-500/12 text-rose-500">
            <span aria-hidden="true" className="material-icons-round text-[17px]">radar</span>
          </span>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
              {isEn ? 'Exam Risk Radar' : '考前风险看板'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              {isEn
                ? 'Aggregates exam countdown × Unit memory retention × leeches & pending tasks to prioritize today’s rescue.'
                : '联动考试倒计时 × 各 Unit 记忆保持率 × 顽固错题与待办任务，直接标出今日最高性价比抢救单元。'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <Link prefetch={false} href="/study/tasks" className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
            {isEn ? 'Task Workbench' : '任务工作台'} →
          </Link>
          <Link prefetch={false} href="/schedule" className="font-medium text-[var(--foreground)] hover:opacity-80">
            {isEn ? 'Open CUE' : '进入 CUE 复习'} →
          </Link>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs text-[var(--muted-foreground)]">
          <span>
            {isEn
              ? `All ${totalUnits} studied units are currently in the safe retention zone (≥ 86%).`
              : `当前 ${totalUnits} 个学习单元均处于安全保持区（≥ 86%），可继续推进新内容或模拟刷题。`}
          </span>
          <Link prefetch={false} href="/schedule" className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 font-medium text-[var(--foreground)] hover:opacity-85">
            {isEn ? 'Configure Exam Dates' : '设置科目考期'}
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
          {items.map((item) => {
            const isRed = item.level === 'red';
            const barColor = isRed ? '#f43f5e' : '#f59e0b';
            return (
              <div
                key={item.key}
                className="flex flex-col justify-between rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4 transition-colors hover:border-[var(--foreground)]/20"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-block h-2 w-2 shrink-0 rounded-full ${isRed ? 'bg-rose-500' : 'bg-amber-500'}`}
                        />
                        <span className="truncate text-xs font-semibold text-[var(--foreground)]">
                          {item.subjectName}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11.5px] text-[var(--muted-foreground)]">
                        {item.unit}
                      </p>
                    </div>
                    {item.examDaysRemaining !== null && item.examDaysRemaining >= 0 && (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          item.examDaysRemaining <= 14
                            ? 'bg-rose-500/15 text-rose-500'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}
                      >
                        {isEn ? `${item.examDaysRemaining}d to exam` : `距考 ${item.examDaysRemaining} 天`}
                      </span>
                    )}
                  </div>

                  <div className="mt-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--muted-foreground)]">
                        {item.isExamProjected
                          ? (isEn ? 'Projected at exam' : '考前预计保持率')
                          : (isEn ? 'Current retention' : '当前记忆保持率')}
                      </span>
                      <span className="font-mono font-semibold" style={{ color: barColor }}>
                        {item.retentionPct}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--card-border)]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${item.retentionPct}%`, backgroundColor: barColor }}
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)]/60 pt-2.5 text-[11px]">
                  <span className="text-[var(--muted-foreground)]">
                    {isEn
                      ? `Due ${item.forgettingDue}${item.leeches > 0 ? ` · Leech ${item.leeches}` : ''}${item.pendingTaskCount > 0 ? ` · Tasks ${item.pendingTaskCount}` : ''}`
                      : `到期 ${item.forgettingDue}${item.leeches > 0 ? ` · 顽固 ${item.leeches}` : ''}${item.pendingTaskCount > 0 ? ` · 待办 ${item.pendingTaskCount}` : ''}`}
                  </span>
                  <Link
                    prefetch={false}
                    href={`/schedule?subject=${encodeURIComponent(item.subjectName)}`}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-90 ${
                      isRed
                        ? 'bg-rose-500 text-white'
                        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {isEn ? 'Rescue Now →' : '直达抢救 →'}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
