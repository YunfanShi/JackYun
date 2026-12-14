'use client';

import { useMemo, useState } from 'react';
import { recommendCueBudget, type CueBudget } from '@/lib/learning/cue-budget';
import { todayCueQueue } from '@/lib/learning/cue-dashboard';
import type { ScheduleControlState } from '@/lib/learning/schedule-control';

export default function DesktopCueBudgetPanel({ state, today, onSchedule, onStartNow }: {
  state: ScheduleControlState;
  today: string;
  onSchedule: (ids: string[]) => Promise<void>;
  onStartNow?: (ids: string[], budget: CueBudget) => Promise<void> | void;
}) {
  const [budget, setBudget] = useState<CueBudget>(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const queue = useMemo(() => todayCueQueue({ cues: state.cues, cueReviews: state.cueReviews }, today), [state.cues, state.cueReviews, today]);
  const recommendation = useMemo(() => recommendCueBudget(queue, state.cueReviews, budget), [queue, state.cueReviews, budget]);

  async function schedule() {
    setBusy(true);
    setError('');
    try { await onSchedule(recommendation.selected.map(cue => cue.id)); }
    catch (err) { setError(err instanceof Error ? err.message : '保存失败，建议仍可查看。'); }
    finally { setBusy(false); }
  }

  return <details open className="my-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
    <summary className="cursor-pointer font-semibold">今天练什么 · 按可用时间智能排题</summary>
    <div className="mt-3 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-[var(--muted-foreground)]">可用时间</span>
        {([15, 30, 60] as CueBudget[]).map((minutes) => (
          <button
            key={minutes}
            type="button"
            onClick={() => setBudget(minutes)}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              budget === minutes
                ? 'bg-[var(--brand)] text-white dark:text-[#202124]'
                : 'border border-[var(--card-border)] bg-[var(--background)] hover:bg-black/[.04] dark:hover:bg-white/[.06]'
            }`}
          >
            {minutes} 分钟
          </button>
        ))}
      </div>
      <p className="text-xs leading-5 text-[var(--muted-foreground)]">
        推荐 <strong className="text-[var(--foreground)]">{recommendation.selected.length}</strong> 张，预计 <strong className="text-[var(--foreground)]">{recommendation.estimatedTotalMinutes}</strong> 分钟
        {recommendation.calibratedCount > 0 ? `（其中 ${recommendation.calibratedCount} 张已按你的实测专注时长校准）` : '（按题型估时，学习后将按实测专注时间自动调整）'}。
        其余 {recommendation.remaining.length} 张留在待复习队列
        {recommendation.deferredNewCount > 0 ? `（含 ${recommendation.deferredNewCount} 张新卡分日排队，避免一次堆积）` : ''}。
      </p>
      {recommendation.selected.length > 0 && <ul className="max-h-56 space-y-2 overflow-y-auto">
        {recommendation.selected.map(cue => {
          const est = recommendation.estimatedMinutesById.get(cue.id) ?? 3;
          const calibrated = recommendation.calibratedById.get(cue.id);
          return <li key={cue.id} className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-sm font-medium">{cue.prompt}</p>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${calibrated ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-black/[.05] text-[var(--muted-foreground)] dark:bg-white/[.08]'}`}>
                约 {est} 分钟{calibrated ? ' · 实测' : ''}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {cue.subjectName}{cue.issueCode ? ` · 错题 ${cue.issueCode}` : ''} · {recommendation.reasonsById.get(cue.id)}
            </p>
          </li>;
        })}
      </ul>}
      {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {onStartNow && (
          <button
            type="button"
            disabled={busy || recommendation.selected.length === 0}
            onClick={() => void onStartNow(recommendation.selected.map(cue => cue.id), budget)}
            className="rounded-full bg-[var(--brand)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 dark:text-[#202124]"
          >
            立即开始这 {recommendation.selected.length} 张（约 {recommendation.estimatedTotalMinutes} 分钟）
          </button>
        )}
        <button
          type="button"
          disabled={busy || recommendation.selected.length === 0}
          onClick={() => void schedule()}
          className="rounded-full border border-[var(--card-border)] px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          加入今日日程
        </button>
      </div>
    </div>
  </details>;
}
