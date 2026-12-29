'use client';

import { useCallback, useEffect, useState } from 'react';

interface LearningGoal {
  id: string;
  title: string;
  subject: string;
  targetValue: number;
  currentValue: number;
  unit: string;
  progressPct: number;
  deadline: string;
  status: string;
}

interface BackgroundJob {
  id: string;
  kind: string;
  title: string;
  status: string;
  result?: { summary?: string; totalCuesScanned?: number; activeGoalsCount?: number } | null;
  error?: string;
  createdAt: string;
}

interface AgentEventRow {
  id: number;
  eventName: string;
  actionTaken: string;
  createdAt: string;
}

export default function DesktopAiGoalsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [goals, setGoals] = useState<LearningGoal[]>([]);
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [events, setEvents] = useState<AgentEventRow[]>([]);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [targetValue, setTargetValue] = useState('10');
  const [unit, setUnit] = useState('套');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/agent/goals-jobs', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      setGoals(Array.isArray(j?.result?.goals) ? j.result.goals : []);
      setJobs(Array.isArray(j?.result?.jobs) ? j.result.jobs : []);
      setEvents(Array.isArray(j?.result?.events) ? j.result.events : []);
    } catch {}
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (!open) return null;

  const post = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      await fetch('/__desktop/v1/agent/goals-jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-y-4 right-4 z-[85] flex w-[380px] max-w-[calc(100vw-2rem)] flex-col rounded-2xl border border-[var(--card-border)] bg-[var(--card-elevated)] shadow-2xl backdrop-blur-2xl">
      <div className="flex items-center justify-between border-b border-[var(--card-border)] px-4 py-3">
        <div>
          <div className="text-sm font-semibold text-[var(--foreground)]">学习目标与后台 Agent 任务</div>
          <div className="text-[11px] text-[var(--muted-foreground)]">事件驱动追踪 · SQLite 持久化</div>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/10">✕</button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <div className="space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
          <div className="font-semibold text-[var(--foreground)]">新建长期目标</div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：P2 考前刷完 10 套真题"
            className="w-full rounded-lg border border-[var(--card-border)] bg-transparent px-2.5 py-1.5 text-xs text-[var(--foreground)]"
          />
          <div className="grid grid-cols-3 gap-2">
            <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="学科" className="rounded-lg border border-[var(--card-border)] bg-transparent px-2 py-1 text-xs text-[var(--foreground)]" />
            <input value={targetValue} onChange={(e) => setTargetValue(e.target.value)} placeholder="目标量" type="number" className="rounded-lg border border-[var(--card-border)] bg-transparent px-2 py-1 text-xs text-[var(--foreground)]" />
            <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="单位" className="rounded-lg border border-[var(--card-border)] bg-transparent px-2 py-1 text-xs text-[var(--foreground)]" />
          </div>
          <button
            type="button"
            disabled={busy || !title.trim()}
            onClick={() => {
              void post({ action: 'create_goal', title: title.trim(), subject: subject.trim(), targetValue: Number(targetValue) || 10, unit: unit.trim() || '项' });
              setTitle('');
            }}
            className="w-full rounded-lg bg-[var(--foreground)] py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
          >
            + 添加目标
          </button>
        </div>

        <div className="space-y-2">
          <div className="font-semibold text-[var(--foreground)]">进行中目标 ({goals.length})</div>
          {goals.length === 0 ? (
            <div className="text-[var(--muted-foreground)]">暂无目标，可在上方添加或直接让 AI 创建。</div>
          ) : goals.map((g) => (
            <div key={g.id} className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--foreground)]">{g.title}</span>
                <span className="text-[11px] text-emerald-500">{g.currentValue}/{g.targetValue}{g.unit} ({g.progressPct}%)</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--foreground)]/10">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${g.progressPct}%` }} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[10.5px] text-[var(--muted-foreground)]">{g.subject || '综合'}</span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={busy} onClick={() => void post({ action: 'update_goal', id: g.id, delta: 1 })} className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-500">+1</button>
                  <button type="button" disabled={busy} onClick={() => void post({ action: 'delete_goal', id: g.id })} className="rounded bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-400">删除</button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--foreground)]">后台诊断任务 ({jobs.length})</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void post({ action: 'enqueue_job', kind: 'study_briefing', title: '生成全科 CUE 与目标诊断简报', runImmediately: true })}
              className="rounded-lg border border-[var(--card-border)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--foreground)]/8"
            >
              ▶ 立即诊断
            </button>
          </div>
          {jobs.slice(0, 6).map((j) => (
            <div key={j.id} className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--foreground)]">{j.title}</span>
                <span className="text-[10.5px] uppercase text-[var(--muted-foreground)]">{j.status}</span>
              </div>
              {j.result?.summary && <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">{j.result.summary}</div>}
            </div>
          ))}
        </div>

        {events.length > 0 && (
          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--foreground)]">最近事件驱动联动</div>
            {events.slice(0, 6).map((ev) => (
              <div key={ev.id} className="rounded-lg border border-[var(--card-border)]/70 px-2.5 py-1.5 text-[11px] text-[var(--muted-foreground)]">
                <span className="font-mono text-[var(--brand)]">{ev.eventName}</span> · {ev.actionTaken}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
