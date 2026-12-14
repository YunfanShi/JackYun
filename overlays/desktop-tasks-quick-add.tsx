'use client';

import { memo, useEffect, useMemo, useState, type RefObject } from 'react';

type PriorityTier = 'must' | 'should' | 'could';
type ScopeBucket = 'today' | 'weekly' | 'inbox';
type TaskCategory = 'homework' | 'independent' | 'cue-review' | 'exam' | 'note' | 'preview' | 'other';

interface QuickCourseOption {
  courseId: string;
  shortName: string;
  color: string;
  cueSubject?: string;
  isSelfStudy?: boolean;
}

interface SmartParsedPreview {
  cleanTitle: string;
  date: string | null;
  deadline: string | null;
  startTime: string | null;
  endTime: string | null;
  durationMinutes: number | null;
  priorityTier: PriorityTier | null;
  isUrgent: boolean | null;
  category: TaskCategory | null;
  scopeBucket: ScopeBucket | null;
  repeatCount: number;
  tags: string[];
  recurrenceRule?: string | null;
  recurrenceLabel?: string | null;
  matchedCourse: {
    courseId: string;
    courseName: string;
    courseColor: string;
    subject: string;
  } | null;
  tokens: Array<{ kind: string; label: string; color?: string }>;
}

const TIER_SHORT: Record<PriorityTier, string> = {
  must: 'P1 必做',
  should: 'P2 尽量',
  could: 'P3 选做',
};

function hhmmAddMinutes(hhmm: string, mins: number): string {
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return '';
  const total = Math.min(23 * 60 + 55, Number(m[1]) * 60 + Number(m[2]) + mins);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

async function sqlCall<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export interface DesktopTasksQuickAddProps {
  isEn: boolean;
  selectedDate: string;
  smartList: string;
  courses: QuickCourseOption[];
  inputRef: RefObject<HTMLInputElement | null>;
  onCreated: (date: string) => Promise<void>;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

export const DesktopTasksQuickAdd = memo(function DesktopTasksQuickAdd({
  isEn,
  selectedDate,
  smartList,
  courses,
  inputRef,
  onCreated,
  onToast,
  onError,
}: DesktopTasksQuickAddProps) {
  const [quickText, setQuickText] = useState('');
  const [quickPreview, setQuickPreview] = useState<SmartParsedPreview | null>(null);
  const [quickBucket, setQuickBucket] = useState<ScopeBucket>('today');
  const [quickTier, setQuickTier] = useState<PriorityTier>('must');
  const [quickCourseId, setQuickCourseId] = useState<string>('');
  const [quickMinutes, setQuickMinutes] = useState<string>('30');
  const [quickCount, setQuickCount] = useState<number>(1);
  const [quickBatchOpen, setQuickBatchOpen] = useState(false);
  const [quickBatchText, setQuickBatchText] = useState('');
  const [creating, setCreating] = useState(false);

  const courseById = useMemo(() => {
    const map = new Map<string, QuickCourseOption>();
    for (const c of courses) map.set(c.courseId, c);
    return map;
  }, [courses]);

  // Debounced smart quick-add preview (isolated to this memoized subcomponent)
  useEffect(() => {
    const text = quickText.trim();
    if (!text) {
      setQuickPreview(null);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      void sqlCall<SmartParsedPreview>({ action: 'task-smart-parse', text, date: selectedDate })
        .then((res) => setQuickPreview(res))
        .catch(() => {});
    }, 110);
    return () => window.clearTimeout(timer);
  }, [quickText, selectedDate]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = quickText.trim();
    if (!raw || creating) return;
    setCreating(true);
    onError('');
    try {
      const parsed = quickPreview || (await sqlCall<SmartParsedPreview>({ action: 'task-smart-parse', text: raw, date: selectedDate }));
      const explicitCourse = quickCourseId ? courseById.get(quickCourseId) : null;
      const chosenCourse = explicitCourse
        ? {
            courseId: explicitCourse.courseId,
            courseName: explicitCourse.shortName,
            courseColor: explicitCourse.color,
            subject: explicitCourse.cueSubject || explicitCourse.shortName,
          }
        : parsed.matchedCourse;

      const finalBucket: ScopeBucket = parsed.scopeBucket || (smartList === 'pool' ? 'weekly' : quickBucket);
      const finalDate = parsed.date || selectedDate;
      const finalTier: PriorityTier = parsed.priorityTier || quickTier;
      const finalUrgent = parsed.isUrgent !== null ? parsed.isUrgent : finalTier === 'must';
      const finalMinutes = parsed.durationMinutes || Math.min(360, Math.max(5, Math.round(Number(quickMinutes) || 30)));
      const finalCategory: TaskCategory = parsed.category || 'homework';
      const finalCount = quickCount > 1 ? quickCount : Math.min(10, Math.max(1, Number(parsed.repeatCount) || 1));
      const baseTitle = parsed.cleanTitle || raw;

      const tasksToCreate = Array.from({ length: finalCount }, (_v, idx) => {
        let start = parsed.startTime || undefined;
        let endTime = parsed.endTime || undefined;
        if (parsed.startTime && finalCount > 1) {
          start = hhmmAddMinutes(parsed.startTime, idx * finalMinutes) || parsed.startTime;
          endTime = hhmmAddMinutes(start, finalMinutes) || undefined;
        }
        return {
          title: finalCount > 1 ? `${baseTitle} #${idx + 1}` : baseTitle,
          date: finalDate,
          scopeBucket: finalBucket,
          priorityTier: finalTier,
          isUrgent: finalUrgent,
          category: finalCategory,
          durationMinutes: finalMinutes,
          ...(parsed.deadline ? { deadline: parsed.deadline } : {}),
          ...(start ? { start } : {}),
          ...(endTime ? { endTime } : {}),
          ...(parsed.tags.length > 0 ? { tags: parsed.tags } : {}),
          ...(parsed.recurrenceRule ? { recurrenceRule: parsed.recurrenceRule, recurrenceLabel: parsed.recurrenceLabel } : {}),
          ...(chosenCourse || {}),
          type: finalCategory === 'cue-review' ? 'cue-review' : finalCategory === 'exam' ? 'exam' : 'study',
        };
      });

      const created = await sqlCall<{ created: Array<Record<string, unknown>> }>({
        action: 'task-create',
        tasks: tasksToCreate,
      });
      setQuickText('');
      setQuickPreview(null);
      setQuickCount(1);
      const first = created.created?.[0];
      const countText = created.created.length > 1 ? ` ${created.created.length} 项任务` : '';
      onToast(
        finalBucket === 'weekly'
          ? `已加入本周任务池${countText}`
          : finalBucket === 'inbox'
            ? `已收入收集箱${countText}`
            : `已添加${countText}至 ${finalDate === selectedDate ? '今日' : finalDate}（${TIER_SHORT[finalTier]} · ${finalMinutes}m）`,
      );
      await onCreated(selectedDate);
      if (first && finalDate !== selectedDate && smartList === 'today') {
        onToast(`已智能排入 ${finalDate}（可在「最近 7 天」查看）`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : '创建任务失败');
    } finally {
      setCreating(false);
    }
  };

  const handleQuickBatchAdd = async () => {
    const lines = quickBatchText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 30);
    if (lines.length === 0 || creating) return;
    setCreating(true);
    onError('');
    try {
      const explicitCourse = quickCourseId ? courseById.get(quickCourseId) : null;
      const defaultDur = Math.min(360, Math.max(5, Math.round(Number(quickMinutes) || 30)));
      const tasksToCreate: Array<Record<string, unknown>> = [];
      for (const line of lines) {
        const parsed = await sqlCall<SmartParsedPreview>({ action: 'task-smart-parse', text: line, date: selectedDate });
        const chosenCourse = explicitCourse
          ? {
              courseId: explicitCourse.courseId,
              courseName: explicitCourse.shortName,
              courseColor: explicitCourse.color,
              subject: explicitCourse.cueSubject || explicitCourse.shortName,
            }
          : parsed.matchedCourse;
        const finalBucket: ScopeBucket = parsed.scopeBucket || (smartList === 'pool' ? 'weekly' : quickBucket);
        const finalDate = parsed.date || selectedDate;
        const finalTier: PriorityTier = parsed.priorityTier || quickTier;
        const finalMinutes = parsed.durationMinutes || defaultDur;
        const finalCategory: TaskCategory = parsed.category || 'homework';
        const repeat = Math.min(10, Math.max(1, Number(parsed.repeatCount) || 1));
        const baseTitle = parsed.cleanTitle || line;
        for (let i = 0; i < repeat; i += 1) {
          tasksToCreate.push({
            title: repeat > 1 ? `${baseTitle} #${i + 1}` : baseTitle,
            date: finalDate,
            scopeBucket: finalBucket,
            priorityTier: finalTier,
            isUrgent: parsed.isUrgent !== null ? parsed.isUrgent : finalTier === 'must',
            category: finalCategory,
            durationMinutes: finalMinutes,
            ...(parsed.deadline ? { deadline: parsed.deadline } : {}),
            ...(parsed.startTime ? { start: parsed.startTime } : {}),
            ...(parsed.endTime ? { endTime: parsed.endTime } : {}),
            ...(parsed.tags.length > 0 ? { tags: parsed.tags } : {}),
            ...(chosenCourse || {}),
          });
        }
      }
      const res = await sqlCall<{ created: Array<Record<string, unknown>> }>({ action: 'task-create', tasks: tasksToCreate });
      setQuickBatchText('');
      setQuickBatchOpen(false);
      onToast(`已批量添加 ${res.created.length} 项学习任务`);
      await onCreated(selectedDate);
    } catch (err) {
      onError(err instanceof Error ? err.message : '批量添加失败');
    } finally {
      setCreating(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleQuickAdd(e)} className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-w-[240px] flex-1 items-center">
          <span className="material-icons-round pointer-events-none absolute left-3 text-base text-[var(--muted-foreground)]">
            add_task
          </span>
          <input
            ref={inputRef}
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder={isEn ? 'Quick add task (e.g. "Math P1 2023 Paper 75m !1 #mock") or press N…' : '快速添加任务，支持智能识别：如「纯数 刷2套 P1 卷子 75m !1 #模考」或按 N 聚焦…'}
            maxLength={160}
            className="h-10 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] pl-10 pr-3 text-xs outline-none focus:border-[var(--brand)]"
          />
        </div>

        <select
          aria-label="关联课表课程"
          value={quickCourseId}
          onChange={(e) => setQuickCourseId(e.target.value)}
          className="h-9 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs"
        >
          <option value="">自动识别课程</option>
          {courses.filter((c) => !c.isSelfStudy).map((c) => (
            <option key={c.courseId} value={c.courseId}>{c.shortName}</option>
          ))}
        </select>

        <select
          aria-label="目标清单"
          value={quickBucket}
          onChange={(e) => setQuickBucket(e.target.value as ScopeBucket)}
          className="h-9 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs"
        >
          <option value="today">今日清单</option>
          <option value="weekly">本周任务池</option>
          <option value="inbox">收集箱</option>
        </select>

        <select
          aria-label="默认优先级"
          value={quickTier}
          onChange={(e) => setQuickTier(e.target.value as PriorityTier)}
          className="h-9 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs"
        >
          <option value="must">P1 必做</option>
          <option value="should">P2 尽量</option>
          <option value="could">P3 选做</option>
        </select>

        <div className="inline-flex h-9 items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2 text-xs">
          <input
            type="number"
            min={5}
            max={360}
            step={5}
            aria-label="自定义预计时长"
            value={quickMinutes}
            onChange={(e) => setQuickMinutes(e.target.value)}
            className="w-12 bg-transparent text-center font-mono text-xs font-medium outline-none"
          />
          <span className="text-[11px] text-[var(--muted-foreground)]">m</span>
        </div>

        <div className="inline-flex h-9 items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-xs" title="一次生成多份相同任务（如刷 2 套 P1 卷子）">
          <button
            type="button"
            aria-label="减少任务份数"
            onClick={() => setQuickCount((c) => Math.max(1, c - 1))}
            className="px-2 text-xs font-bold text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            -
          </button>
          <span className="min-w-[30px] text-center font-mono text-xs font-semibold text-[var(--brand)]">
            ×{quickCount > 1 ? quickCount : (quickPreview?.repeatCount || 1)}
          </span>
          <button
            type="button"
            aria-label="增加任务份数"
            onClick={() => setQuickCount((c) => Math.min(10, c + 1))}
            className="px-2 text-xs font-bold text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={() => setQuickBatchOpen((v) => !v)}
          title="一次粘贴或输入多行任务批量添加"
          className={`h-9 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
            quickBatchOpen
              ? 'border-[var(--brand)] bg-[var(--brand)]/10 text-[var(--brand)]'
              : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          多行批量
        </button>

        <button
          type="submit"
          disabled={!quickText.trim() || creating}
          className="h-9 rounded-xl bg-[var(--brand)] px-4 text-xs font-semibold text-white disabled:opacity-40"
        >
          {creating
            ? '添加中…'
            : (quickCount > 1 ? quickCount : quickPreview?.repeatCount || 1) > 1
              ? `添加 (${quickCount > 1 ? quickCount : quickPreview?.repeatCount} 项)`
              : '添加'}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
        <span>快捷时长：</span>
        {[15, 25, 30, 45, 60, 75, 90, 120].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setQuickMinutes(String(m))}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors ${
              Number(quickMinutes) === m
                ? 'border-[var(--brand)] bg-[var(--brand)]/15 text-[var(--brand)]'
                : 'border-[var(--card-border)] bg-[var(--background)] hover:text-[var(--foreground)]'
            }`}
          >
            {m}m
          </button>
        ))}
        <span className="ml-auto hidden text-[10px] sm:inline">快捷键：N 聚焦添加 · C 课表勾选 · Esc 关闭抽屉</span>
      </div>

      {quickBatchOpen && (
        <div className="mt-2.5 space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
          <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
            每行输入一条任务（每行均支持自动识别课程、自定义时长如 75m、套数如 ×2 或 2套、优先级 !1）
          </div>
          <textarea
            value={quickBatchText}
            onChange={(e) => setQuickBatchText(e.target.value)}
            rows={4}
            placeholder={'纯数 P1 2023 真题卷 ×2 75m !1\n物理 9702 错题复盘 40m #错题\n计算机 Paper 1 伪代码练习 50m'}
            className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5 text-xs leading-5 outline-none focus:border-[var(--brand)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setQuickBatchOpen(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-[var(--muted-foreground)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={creating || !quickBatchText.trim()}
              onClick={() => void handleQuickBatchAdd()}
              className="rounded-lg bg-[var(--brand)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              批量解析并添加
            </button>
          </div>
        </div>
      )}

      {quickPreview && quickPreview.tokens.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[var(--muted-foreground)]">智能识别：</span>
          {quickPreview.tokens.map((tok, idx) => (
            <span
              key={`${tok.kind}-${idx}`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--brand)]/30 bg-[var(--brand)]/10 px-2 py-0.5 font-medium text-[var(--brand)]"
            >
              {tok.color && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tok.color }} />}
              <span>{tok.label}</span>
            </span>
          ))}
          <span className="text-[var(--muted-foreground)]">→ 标题：「{quickPreview.cleanTitle}」</span>
        </div>
      )}
    </form>
  );
});
