'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadCueFsrsConfig, saveCueFsrsConfig } from '@/lib/learning/cue-fsrs';

export interface ExamTrackRecord {
  id: string;
  subject: string;
  title: string;
  examDate: string;
  examTime: string;
  location: string;
  notes: string;
  color: string;
  targetPapers: number;
  completedPapers: number;
  remainingPapers: number;
  paperUnit: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

const EXAM_COLORS = [
  '#f43f5e',
  '#f59e0b',
  '#38bdf8',
  '#10b981',
  '#a78bfa',
  '#ec4899',
];

function parseExamTimestampMs(examDate: string, examTime: string): number {
  const safeTime = /^\d{2}:\d{2}$/.test(examTime) ? examTime : '09:00';
  const ts = new Date(`${examDate}T${safeTime}:00`).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

export function formatExamCountdown(targetMs: number, nowMs: number, isEn: boolean): {
  expired: boolean;
  urgent: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  compact: string;
  detailed: string;
} {
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      expired: true,
      urgent: false,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      compact: isEn ? 'Ended' : '已开考',
      detailed: isEn ? 'Exam time reached' : '已到考试时间',
    };
  }
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  const urgent = days <= 7;
  const compact =
    days >= 2
      ? (isEn ? `${days}d` : `${days}天`)
      : `${two(days * 24 + hours)}:${two(minutes)}:${two(seconds)}`;
  const detailed =
    days >= 1
      ? (isEn ? `${days}d ${two(hours)}h ${two(minutes)}m` : `${days} 天 ${two(hours)} 时 ${two(minutes)} 分`)
      : `${two(hours)}:${two(minutes)}:${two(seconds)}`;
  return { expired: false, urgent, days, hours, minutes, seconds, compact, detailed };
}

export function describeExamPace(remainingPapers: number, targetMs: number, nowMs: number, unit: string, isEn: boolean): {
  text: string;
  overloaded: boolean;
} {
  if (remainingPapers <= 0) {
    return { text: isEn ? 'Paper goal completed!' : '目标卷子已全部完成', overloaded: false };
  }
  const daysLeft = Math.max(1, (targetMs - nowMs) / 86_400_000);
  const perDay = remainingPapers / daysLeft;
  if (perDay >= 1) {
    return {
      text: isEn
        ? `Pace: ${perDay.toFixed(1)} ${unit}/day`
        : `节奏：每日需刷 ${perDay.toFixed(1)} ${unit}`,
      overloaded: perDay >= 1.5,
    };
  }
  const daysPerPaper = Math.max(1, Math.round((daysLeft / remainingPapers) * 10) / 10);
  return {
    text: isEn
      ? `Pace: 1 ${unit} every ${daysPerPaper}d`
      : `节奏：每 ${daysPerPaper} 天 1 ${unit}`,
    overloaded: false,
  };
}

async function sqlCall<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { result?: T; error?: string };
  if (!res.ok || data.result === undefined) {
    throw new Error(data.error || '操作失败');
  }
  return data.result;
}

export default function DesktopExamTracksPanel({
  isEn,
  selectedDate,
  subjectSuggestions = [],
  onTaskCreated,
  onNotify,
}: {
  isEn: boolean;
  selectedDate: string;
  subjectSuggestions?: string[];
  onTaskCreated?: () => void;
  onNotify?: (msg: string) => void;
}) {
  const [tracks, setTracks] = useState<ExamTrackRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [subject, setSubject] = useState('');
  const [title, setTitle] = useState('');
  const [examDate, setExamDate] = useState('');
  const [examTime, setExamTime] = useState('09:00');
  const [location, setLocation] = useState('');
  const [targetPapers, setTargetPapers] = useState('10');
  const [completedPapers, setCompletedPapers] = useState('0');
  const [paperUnit, setPaperUnit] = useState('套');
  const [color, setColor] = useState(EXAM_COLORS[0]);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  const loadTracks = useCallback(async () => {
    try {
      const list = await sqlCall<ExamTrackRecord[]>({ action: 'exam-track-list', includeArchived: false });
      setTracks(Array.isArray(list) ? list : []);
    } catch {
      setTracks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTracks();
  }, [loadTracks]);

  const hasSub48hExam = useMemo(() => {
    return tracks.some((t) => {
      const diff = parseExamTimestampMs(t.examDate, t.examTime) - nowMs;
      return diff > 0 && diff < 48 * 3600 * 1000;
    });
  }, [tracks, nowMs]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), hasSub48hExam ? 1000 : 15_000);
    return () => window.clearInterval(id);
  }, [hasSub48hExam]);

  const syncSubjectExamDateToFsrs = useCallback((subj: string, dateYmd: string) => {
    const cleanSubj = subj.trim();
    if (!cleanSubj || !/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) return;
    try {
      const cfg = loadCueFsrsConfig();
      const nextDates = { ...(cfg.subjectExamDates || {}), [cleanSubj]: dateYmd };
      saveCueFsrsConfig({ ...cfg, subjectExamDates: nextDates });
    } catch {
      // Non-critical FSRS sync
    }
  }, []);

  const openCreateModal = () => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    const defaultDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    setEditingId('');
    setSubject(subjectSuggestions[0] || '');
    setTitle('');
    setExamDate(defaultDate);
    setExamTime('09:00');
    setLocation('');
    setTargetPapers('10');
    setCompletedPapers('0');
    setPaperUnit(isEn ? 'papers' : '套');
    setColor(EXAM_COLORS[tracks.length % EXAM_COLORS.length]);
    setNotes('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (item: ExamTrackRecord) => {
    setEditingId(item.id);
    setSubject(item.subject);
    setTitle(item.title);
    setExamDate(item.examDate);
    setExamTime(item.examTime || '09:00');
    setLocation(item.location);
    setTargetPapers(String(item.targetPapers));
    setCompletedPapers(String(item.completedPapers));
    setPaperUnit(item.paperUnit || '套');
    setColor(item.color || EXAM_COLORS[0]);
    setNotes(item.notes);
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!title.trim()) {
      setFormError(isEn ? 'Please enter an exam name.' : '请填写考试名称。');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
      setFormError(isEn ? 'Please pick a valid exam date.' : '请选择有效的考试日期。');
      return;
    }
    setBusyId('saving');
    try {
      const saved = await sqlCall<ExamTrackRecord>({
        action: 'exam-track-upsert',
        track: {
          ...(editingId ? { id: editingId } : {}),
          subject: subject.trim(),
          title: title.trim(),
          examDate,
          examTime,
          location: location.trim(),
          targetPapers: Math.max(0, Math.round(Number(targetPapers) || 0)),
          completedPapers: Math.max(0, Math.round(Number(completedPapers) || 0)),
          paperUnit: paperUnit.trim() || '套',
          color,
          notes: notes.trim(),
        },
      });
      if (saved.subject) {
        syncSubjectExamDateToFsrs(saved.subject, saved.examDate);
      }
      setModalOpen(false);
      await loadTracks();
      onNotify?.(isEn ? `Saved exam track: ${saved.title}` : `已保存考试追踪：${saved.title}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : (isEn ? 'Save failed' : '保存失败'));
    } finally {
      setBusyId('');
    }
  };

  const handleBumpPapers = async (item: ExamTrackRecord, delta: number) => {
    setBusyId(item.id);
    try {
      const updated = await sqlCall<ExamTrackRecord>({
        action: 'exam-track-bump-papers',
        id: item.id,
        delta,
      });
      setTracks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      onNotify?.(
        isEn
          ? `${updated.title}: ${updated.completedPapers}/${updated.targetPapers} ${updated.paperUnit}`
          : `${updated.title}：已完成 ${updated.completedPapers}/${updated.targetPapers} ${updated.paperUnit}`,
      );
    } catch {
      // ignore
    } finally {
      setBusyId('');
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await sqlCall({ action: 'exam-track-delete', id });
      setTracks((prev) => prev.filter((t) => t.id !== id));
      setConfirmDeleteId('');
      onNotify?.(isEn ? 'Exam track deleted.' : '已删除该考试追踪。');
    } catch {
      // ignore
    } finally {
      setBusyId('');
    }
  };

  const handlePushTodayPaperTask = async (item: ExamTrackRecord) => {
    setBusyId(`push-${item.id}`);
    try {
      const nextIndex = item.completedPapers + 1;
      const taskTitle = isEn
        ? `${item.title} · Practice Paper #${nextIndex}`
        : `${item.title} · 真题卷 #${nextIndex}`;
      await sqlCall({
        action: 'task-create',
        task: {
          title: taskTitle,
          date: selectedDate,
          scopeBucket: 'today',
          tier: 'must',
          category: 'paper',
          subject: item.subject || item.title,
          durationMinutes: 60,
          targetSets: 1,
          tags: ['考试备考', `exam:${item.id}`],
          notes: item.location ? `${isEn ? 'Location' : '考场'}：${item.location}` : item.notes,
        },
      });
      onTaskCreated?.();
      onNotify?.(isEn ? `Added "${taskTitle}" to Today's Must-Do!` : `已拆分「${taskTitle}」到今日必做待办！`);
    } catch {
      onNotify?.(isEn ? 'Could not create today task.' : '创建今日刷卷任务失败。');
    } finally {
      setBusyId('');
    }
  };

  const totalRemainingPapers = tracks.reduce((sum, t) => sum + t.remainingPapers, 0);
  const nearestExam = tracks.find((t) => parseExamTimestampMs(t.examDate, t.examTime) > nowMs) || tracks[0] || null;
  const nearestCountdown = nearestExam
    ? formatExamCountdown(parseExamTimestampMs(nearestExam.examDate, nearestExam.examTime), nowMs, isEn)
    : null;

  return (
    <div className="space-y-4">
      {/* Summary Header Banner */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/12 text-rose-500">
              <span className="material-icons-round text-[17px]">event_upcoming</span>
            </span>
            <h2 className="text-base font-semibold tracking-tight text-[var(--foreground)]">
              {isEn ? 'Exam Long-Term Tracking' : '考试长期任务与实时追踪'}
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            {nearestExam && nearestCountdown
              ? (isEn
                ? `Next exam: ${nearestExam.title} in ${nearestCountdown.detailed} · ${totalRemainingPapers} paper(s) remaining across ${tracks.length} exam(s).`
                : `最近一场：${nearestExam.title}（剩余 ${nearestCountdown.detailed}）· 共 ${tracks.length} 场考试，还剩 ${totalRemainingPapers} 套卷子待刷。`)
              : (isEn
                ? 'Track upcoming exam countdowns, remaining past papers, and sync automatically with the Floating Island & CUE scheduler.'
                : '集中管理各科考试倒计时与待刷卷子余量，自动同步至灵动岛独立胶囊、CUE 考期调度与首页风险看板。')}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] hover:opacity-90"
        >
          <span className="material-icons-round text-[15px]">add</span>
          <span>{isEn ? 'Add Exam Track' : '新增考试追踪'}</span>
        </button>
      </section>

      {/* Exam Cards Grid */}
      {loading ? (
        <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-8 text-center text-xs text-[var(--muted-foreground)]">
          {isEn ? 'Loading exam tracks…' : '正在读取考试追踪…'}
        </div>
      ) : tracks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--card-border)] bg-[var(--card)] p-10 text-center">
          <p className="text-sm font-semibold text-[var(--foreground)]">
            {isEn ? 'No upcoming exams tracked yet' : '还没有添加考试长期追踪'}
          </p>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            {isEn
              ? 'Add an exam with its date and target paper count to see live countdowns here and in the Floating Island.'
              : '添加一场考试及目标卷子数量后，这里和顶部灵动岛独立胶囊都会实时倒计时提醒你。'}
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]"
          >
            <span className="material-icons-round text-[15px]">add</span>
            <span>{isEn ? 'Create First Exam Track' : '添加第一场考试'}</span>
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {tracks.map((item) => {
            const targetMs = parseExamTimestampMs(item.examDate, item.examTime);
            const cd = formatExamCountdown(targetMs, nowMs, isEn);
            const pct = item.targetPapers > 0
              ? Math.min(100, Math.round((item.completedPapers / item.targetPapers) * 100))
              : 0;
            const pace = item.targetPapers > 0
              ? describeExamPace(item.remainingPapers, targetMs, nowMs, item.paperUnit || '套', isEn)
              : null;
            const accent = item.color || '#f43f5e';
            const isDeleting = confirmDeleteId === item.id;

            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 transition-colors hover:border-[var(--foreground)]/20"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
                        {item.subject && (
                          <span className="rounded-md bg-[var(--background)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--muted-foreground)]">
                            {item.subject}
                          </span>
                        )}
                        <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                          {item.examDate} {item.examTime}
                        </span>
                      </div>
                      <h3 className="mt-1.5 truncate text-sm font-semibold text-[var(--foreground)]">
                        {item.title}
                      </h3>
                      {(item.location || item.notes) && (
                        <p className="mt-0.5 truncate text-[11.5px] text-[var(--muted-foreground)]">
                          {[item.location, item.notes].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0 text-right">
                      <div
                        className="font-mono text-base font-bold tracking-tight tabular-nums"
                        style={{ color: cd.expired ? 'var(--muted-foreground)' : cd.urgent ? '#f43f5e' : accent }}
                      >
                        {cd.compact}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-[var(--muted-foreground)]">
                        {cd.expired ? (isEn ? 'Ended' : '已开考') : cd.detailed}
                      </div>
                    </div>
                  </div>

                  {/* Papers Progress */}
                  {item.targetPapers > 0 && (
                    <div className="mt-4 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[var(--foreground)]">
                          {isEn
                            ? `Papers: ${item.completedPapers} / ${item.targetPapers} ${item.paperUnit}`
                            : `备考卷子：已刷 ${item.completedPapers} / ${item.targetPapers} ${item.paperUnit}`}
                        </span>
                        <span className="font-mono text-[11.5px] font-semibold" style={{ color: item.remainingPapers > 0 ? accent : '#10b981' }}>
                          {item.remainingPapers > 0
                            ? (isEn ? `${item.remainingPapers} left` : `还剩 ${item.remainingPapers} ${item.paperUnit}`)
                            : (isEn ? 'Done' : '已完成')}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--card-border)]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${pct}%`, backgroundColor: item.remainingPapers === 0 ? '#10b981' : accent }}
                        />
                      </div>
                      {pace && (
                        <div className={`mt-1.5 text-[11px] ${pace.overloaded ? 'font-medium text-rose-500' : 'text-[var(--muted-foreground)]'}`}>
                          {pace.text}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)]/70 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.targetPapers > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleBumpPapers(item, 1)}
                          className="rounded-lg bg-[var(--foreground)] px-2.5 py-1 text-[11px] font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
                        >
                          +1 {item.paperUnit || '套'}
                        </button>
                        {item.completedPapers > 0 && (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void handleBumpPapers(item, -1)}
                            className="rounded-lg border border-[var(--card-border)] px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
                          >
                            -1
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busyId === `push-${item.id}`}
                      onClick={() => void handlePushTodayPaperTask(item)}
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:opacity-85 disabled:opacity-50"
                    >
                      {isEn ? '+ Today Task' : '拆到今日待办'}
                    </button>
                    <Link
                      prefetch={false}
                      href="/practice-timer"
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      {isEn ? 'Exam Timer' : '整卷计时'}
                    </Link>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="rounded-lg px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                    >
                      {isEn ? 'Edit' : '编辑'}
                    </button>
                    {isDeleting ? (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleDelete(item.id)}
                        className="rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white"
                      >
                        {isEn ? 'Confirm' : '确认删'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="rounded-lg px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-rose-500"
                      >
                        {isEn ? 'Delete' : '删除'}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                {editingId
                  ? (isEn ? 'Edit Exam Track' : '编辑考试追踪')
                  : (isEn ? 'New Exam Track' : '新增考试追踪')}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                  {isEn ? 'Subject' : '所属学科（自动同步到 CUE 考期）'}
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={isEn ? 'e.g. AS Physics' : '如：AS 物理 / Pure Math'}
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                />
                {subjectSuggestions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {subjectSuggestions.slice(0, 6).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSubject(s)}
                        className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10.5px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                  {isEn ? 'Exam Name *' : '考试名称 *'}
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isEn ? 'e.g. CIE AS Physics Paper 2' : '如：CIE AS 物理 Paper 2 期中/大考'}
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Exam Date *' : '考试日期 *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={examDate}
                    onChange={(e) => setExamDate(e.target.value)}
                    className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Start Time' : '开考时间'}
                  </label>
                  <input
                    type="time"
                    value={examTime}
                    onChange={(e) => setExamTime(e.target.value)}
                    className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Target Papers' : '目标卷子数'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={targetPapers}
                    onChange={(e) => setTargetPapers(e.target.value)}
                    className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Completed' : '已完成'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={completedPapers}
                    onChange={(e) => setCompletedPapers(e.target.value)}
                    className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Unit' : '单位'}
                  </label>
                  <input
                    type="text"
                    value={paperUnit}
                    onChange={(e) => setPaperUnit(e.target.value)}
                    placeholder="套"
                    className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Location (optional)' : '考场/位置（可选）'}
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder={isEn ? 'e.g. Hall A' : '如：体育馆 / Rm3106'}
                    className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Accent Color' : '标记颜色'}
                  </label>
                  <div className="flex items-center gap-2 pt-1.5">
                    {EXAM_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`h-5 w-5 rounded-full transition-transform ${color === c ? 'scale-110 ring-2 ring-[var(--foreground)] ring-offset-1 ring-offset-[var(--card)]' : ''}`}
                        style={{ backgroundColor: c }}
                        aria-label={c}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--muted-foreground)]">
                  {isEn ? 'Prep Notes (optional)' : '备考重点备注（可选）'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isEn ? 'e.g. Focus on Mechanics & Waves' : '如：重点复习波动与力学大题'}
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                />
              </div>

              {formError && <p className="text-[11px] text-rose-500">{formError}</p>}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-[var(--card-border)] px-3.5 py-1.5 text-xs text-[var(--muted-foreground)]"
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
              <button
                type="submit"
                disabled={busyId === 'saving'}
                className="rounded-xl bg-[var(--foreground)] px-4 py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
              >
                {isEn ? 'Save Exam Track' : '保存考试追踪'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
