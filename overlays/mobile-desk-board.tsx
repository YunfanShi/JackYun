'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface DeskTask {
  id: string;
  title: string;
  status: string;
  priority: number;
  courseName: string;
  durationMinutes: number;
  startTime: string;
}

interface DeskExam {
  id: string;
  title: string;
  subject: string;
  date: string;
  daysLeft: number | null;
  papersDone: number;
  papersTarget: number;
}

interface LiveDeskSnapshot {
  ok: boolean;
  ts: number;
  today: string;
  host: {
    name: string;
    version: string;
    clientsCount: number;
    frontmostApp: string;
    battery: { pct: number; charging: boolean; powerSource: string } | null;
    volume: { pct: number; muted: boolean } | null;
  };
  nowDoing: {
    kind: 'focus' | 'task' | 'class' | 'app';
    badge: string;
    title: string;
    subtitle: string;
    remainingSec: number;
    progress: number;
    accent: string;
  };
  focus: {
    active: boolean;
    label: string;
    remainingSec: number;
    totalSec: number;
    source: string;
  };
  timetable: {
    current: {
      subject: string;
      room: string;
      teacher: string;
      startTime: string;
      endTime: string;
      remainingSec: number;
      progress: number;
      color: string;
    } | null;
    next: {
      subject: string;
      room: string;
      startTime: string;
      endTime: string;
      startsInSec: number;
    } | null;
    todayCount: number;
  };
  tasks: {
    completed: number;
    total: number;
    remainingMinutes: number;
    items: DeskTask[];
  };
  study: {
    dueCueCount: number;
    nearestExam: DeskExam | null;
    exams: DeskExam[];
  };
  music: {
    active: boolean;
    playing: boolean;
    title: string;
    artist: string;
    currentLine: string;
    translation: string;
    elapsedSec: number;
    durationSec: number;
  } | null;
  clipboard: {
    id: string;
    content: string;
    device: string;
    ts: number;
  } | null;
}

function fmtClock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const STREAM_DECK_ROUTES = [
  { path: '/dashboard', label: '首页工作台', icon: 'home', tone: 'from-indigo-500/25 to-blue-500/15 text-indigo-300 border-indigo-400/25' },
  { path: '/ai', label: 'AI 工作台', icon: 'auto_awesome', tone: 'from-violet-500/25 to-fuchsia-500/15 text-violet-300 border-violet-400/25' },
  { path: '/schedule', label: 'CUE 复习', icon: 'style', tone: 'from-emerald-500/25 to-teal-500/15 text-emerald-300 border-emerald-400/25' },
  { path: '/study/tasks', label: '任务看板', icon: 'task_alt', tone: 'from-sky-500/25 to-cyan-500/15 text-sky-300 border-sky-400/25' },
  { path: '/notes', label: '知识笔记', icon: 'edit_note', tone: 'from-amber-500/25 to-orange-500/15 text-amber-300 border-amber-400/25' },
  { path: '/focus', label: '专注中心', icon: 'shield', tone: 'from-rose-500/25 to-pink-500/15 text-rose-300 border-rose-400/25' },
];

export default function MobileDeskBoard({
  open,
  isLanClient,
  onClose,
  notify,
}: {
  open: boolean;
  isLanClient: boolean;
  onClose: () => void;
  notify: (msg: string) => void;
}) {
  const [snap, setSnap] = useState<LiveDeskSnapshot | null>(null);
  const [mode, setMode] = useState<'board' | 'remote'>('board');
  const [now, setNow] = useState(() => new Date());
  const [wakeLocked, setWakeLocked] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [clipInput, setClipInput] = useState('');
  const [pulledClip, setPulledClip] = useState('');
  const [elapsedDrift, setElapsedDrift] = useState(0);
  const wakeLockRef = useRef<{ release?: () => Promise<void> } | null>(null);

  const statusUrl = isLanClient ? '/__lan/live-status' : '/__desktop/v1/desk-companion/live-status';
  const remoteUrl = isLanClient ? '/__lan/remote-control' : '/__desktop/v1/desk-companion/remote-control';

  const fetchSnapshot = useCallback(async () => {
    try {
      let res = await fetch(statusUrl, { cache: 'no-store' });
      if (!res.ok && isLanClient) {
        res = await fetch('/__desktop/v1/desk-companion/live-status', { cache: 'no-store' });
      }
      if (!res.ok) return;
      const data = (await res.json()) as LiveDeskSnapshot;
      if (data && data.ok) {
        setSnap(data);
        setElapsedDrift(0);
      }
    } catch {
      // Keep last known snapshot on transient Wi-Fi jitter
    }
  }, [statusUrl, isLanClient]);

  const sendRemote = useCallback(async (action: string, payload: Record<string, unknown> = {}, successMsg?: string) => {
    setBusyAction(action);
    try {
      let res = await fetch(remoteUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload }),
      });
      if (res.status === 404 && isLanClient) {
        res = await fetch('/__desktop/v1/desk-companion/remote-control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, payload }),
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        notify(data?.error || '遥控指令失败');
        return null;
      }
      if (successMsg) notify(successMsg);
      void fetchSnapshot();
      return data;
    } catch {
      notify('无法连接 Mac，请检查局域网');
      return null;
    } finally {
      setBusyAction('');
    }
  }, [remoteUrl, isLanClient, notify, fetchSnapshot]);

  // Poll live status every 2.5s while Desk Board is open
  useEffect(() => {
    if (!open) return;
    void fetchSnapshot();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchSnapshot();
    }, 2500);
    const tick = window.setInterval(() => {
      setNow(new Date());
      setElapsedDrift((d) => d + 1);
    }, 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [open, fetchSnapshot]);

  // Screen Wake Lock (keeps Android screen awake as a Desk StandBy Board)
  const toggleWakeLock = useCallback(async (wantOn: boolean) => {
    try {
      if (!wantOn) {
        if (wakeLockRef.current?.release) await wakeLockRef.current.release();
        wakeLockRef.current = null;
        setWakeLocked(false);
        return;
      }
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
      if (nav.wakeLock?.request) {
        const sentinel = await nav.wakeLock.request('screen');
        wakeLockRef.current = sentinel;
        setWakeLocked(true);
      }
    } catch {
      setWakeLocked(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      void toggleWakeLock(false);
      return;
    }
    void toggleWakeLock(true);
    return () => {
      void toggleWakeLock(false);
    };
  }, [open, toggleWakeLock]);

  const liveRemainingSec = useMemo(() => {
    if (!snap) return 0;
    if (snap.nowDoing.kind === 'focus' || snap.nowDoing.kind === 'class') {
      return Math.max(0, snap.nowDoing.remainingSec - elapsedDrift);
    }
    return snap.nowDoing.remainingSec;
  }, [snap, elapsedDrift]);

  if (!open) return null;

  const progressPct = Math.round(Math.max(0, Math.min(1, snap?.nowDoing.progress || 0)) * 100);
  const taskRatio = snap && snap.tasks.total > 0 ? Math.round((snap.tasks.completed / snap.tasks.total) * 100) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mac 桌面副屏看板与遥控台"
      className="fixed inset-0 z-[90] flex flex-col overflow-hidden bg-[#07070c] text-white"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 80% 55% at 15% 10%, rgba(99,102,241,0.18), transparent 60%), radial-gradient(ellipse 70% 50% at 88% 85%, rgba(16,185,129,0.12), transparent 60%)',
      }}
    >
      {/* Compact Top Status Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-black/30 px-4 py-2.5 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          <span className="truncate text-[13px] font-semibold tracking-tight text-white/95">
            {snap?.host.name || 'Mac'} · 桌面副屏
          </span>
          {snap?.host.frontmostApp && (
            <span className="hidden rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-indigo-200 sm:inline-flex">
              前台: {snap.host.frontmostApp}
            </span>
          )}
          {snap?.host.battery && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[11px] text-white/75">
              <span className="material-icons-round text-[13px] text-emerald-400">
                {snap.host.battery.charging ? 'battery_charging_full' : 'battery_std'}
              </span>
              {snap.host.battery.pct}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-full bg-white/[0.06] p-0.5 text-[11.5px]">
            <button
              type="button"
              onClick={() => setMode('board')}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                mode === 'board' ? 'bg-white text-black shadow-sm' : 'text-white/65 hover:text-white'
              }`}
            >
              实时看板
            </button>
            <button
              type="button"
              onClick={() => setMode('remote')}
              className={`rounded-full px-3 py-1 font-semibold transition ${
                mode === 'remote' ? 'bg-white text-black shadow-sm' : 'text-white/65 hover:text-white'
              }`}
            >
              Mac 遥控台
            </button>
          </div>
          <button
            type="button"
            onClick={() => void toggleWakeLock(!wakeLocked)}
            title={wakeLocked ? '屏幕常亮已开启' : '开启屏幕常亮'}
            className={`grid h-8 w-8 place-items-center rounded-full border text-xs transition ${
              wakeLocked
                ? 'border-amber-400/40 bg-amber-400/15 text-amber-300'
                : 'border-white/10 bg-white/[0.06] text-white/55'
            }`}
          >
            <span className="material-icons-round text-[16px]">{wakeLocked ? 'wb_sunny' : 'bedtime'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭桌面副屏"
            className="grid h-8 w-8 place-items-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 hover:bg-white/15"
          >
            <span className="material-icons-round text-[18px]">close</span>
          </button>
        </div>
      </header>

      {/* Main Responsive Content (Portrait stack / Landscape 2-column StandBy) */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
        {mode === 'board' ? (
          <div className="mx-auto grid max-w-6xl gap-4 lg:grid-cols-[1.15fr_1fr]">
            {/* LEFT COLUMN: StandBy Clock + Now Doing Hero + Music & Lyrics */}
            <div className="flex flex-col gap-4">
              {/* Now Doing Hero Card */}
              <section className="relative overflow-hidden rounded-[28px] border border-white/[0.1] bg-white/[0.04] p-5 backdrop-blur-2xl sm:p-6">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: `${snap?.nowDoing.accent || '#6366f1'}24`,
                        color: snap?.nowDoing.accent || '#a5b4fc',
                      }}
                    >
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                      {snap?.nowDoing.badge || '正在同步 Mac…'}
                    </span>
                    <h2 className="mt-2.5 truncate text-[24px] font-bold tracking-tight text-white sm:text-[28px]">
                      {snap?.nowDoing.title || '连接 Mac 实时看板中…'}
                    </h2>
                    <p className="mt-1 truncate text-[13px] text-white/60">
                      {snap?.nowDoing.subtitle || '保持同一 Wi-Fi 即可实时显示专注、课程与任务'}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-[38px] font-bold leading-none tracking-tight text-white tabular-nums sm:text-[46px]">
                      {fmtClock(now)}
                    </div>
                    {liveRemainingSec > 0 && (
                      <div
                        className="mt-1.5 font-mono text-[16px] font-semibold tabular-nums"
                        style={{ color: snap?.nowDoing.accent || '#34d399' }}
                      >
                        剩 {fmtSec(liveRemainingSec)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                      width: `${Math.max(4, progressPct)}%`,
                      backgroundColor: snap?.nowDoing.accent || '#6366f1',
                    }}
                  />
                </div>

                {/* Quick Focus Controls directly on Hero */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {snap?.focus.active ? (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void sendRemote('focus-stop', {}, '已停止 Mac 专注计时')}
                      className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3.5 py-1.5 text-[12px] font-semibold text-rose-200 ring-1 ring-rose-400/30 active:scale-95"
                    >
                      <span className="material-icons-round text-[15px]">stop_circle</span>
                      结束 Mac 专注
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void sendRemote('focus-start', { minutes: 25, label: '桌面副屏 · 25m 番茄' }, '已在 Mac 开启 25 分钟专注')}
                        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3.5 py-1.5 text-[12px] font-semibold text-emerald-200 ring-1 ring-emerald-400/30 active:scale-95"
                      >
                        <span className="material-icons-round text-[15px]">play_arrow</span>
                        开启 Mac 25m 专注
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void sendRemote('focus-start', { minutes: 45, label: '桌面副屏 · 45m 深度' }, '已在 Mac 开启 45 分钟深度专注')}
                        className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-3.5 py-1.5 text-[12px] font-semibold text-indigo-200 ring-1 ring-indigo-400/30 active:scale-95"
                      >
                        <span className="material-icons-round text-[15px]">bolt</span>
                        45m 深度专注
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void sendRemote('mac-navigate', { path: '/study/tasks' }, '已在 Mac 打开任务工作台')}
                    className="ml-auto inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-3 py-1.5 text-[11.5px] font-medium text-white/80 active:scale-95"
                  >
                    <span className="material-icons-round text-[14px]">open_in_new</span>
                    切到 Mac 任务
                  </button>
                </div>
              </section>

              {/* Dual Mini Bento: Next Class + Nearest Exam / Due CUE */}
              <div className="grid grid-cols-2 gap-3">
                <section className="rounded-[22px] border border-white/[0.08] bg-white/[0.035] p-4 backdrop-blur-xl">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300">
                    <span className="material-icons-round text-[14px]">schedule</span>
                    {snap?.timetable.current ? '当前 / 下节课程' : '下一节课程'}
                  </div>
                  {snap?.timetable.next ? (
                    <>
                      <div className="mt-2 truncate text-[15px] font-bold text-white">{snap.timetable.next.subject}</div>
                      <div className="mt-0.5 truncate text-[12px] text-white/55">
                        {snap.timetable.next.startTime} · {snap.timetable.next.room || '教室待定'}
                      </div>
                    </>
                  ) : (
                    <div className="mt-2 text-[13px] text-white/45">今日后续暂无课表</div>
                  )}
                </section>

                <section className="rounded-[22px] border border-white/[0.08] bg-white/[0.035] p-4 backdrop-blur-xl">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                    <span className="material-icons-round text-[14px]">event_upcoming</span>
                    考试倒计时 · CUE
                  </div>
                  {snap?.study.nearestExam ? (
                    <>
                      <div className="mt-2 flex items-baseline justify-between gap-2">
                        <span className="truncate text-[15px] font-bold text-white">{snap.study.nearestExam.title}</span>
                        <span className="shrink-0 font-mono text-[14px] font-bold text-rose-300">
                          {snap.study.nearestExam.daysLeft}天
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[12px] text-white/55">
                        {snap.study.nearestExam.papersTarget > 0
                          ? `刷卷 ${snap.study.nearestExam.papersDone}/${snap.study.nearestExam.papersTarget} 套`
                          : `待复习 CUE ${snap.study.dueCueCount} 张`}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-2 text-[15px] font-bold text-white">待复习 {snap?.study.dueCueCount ?? 0} 张</div>
                      <div className="mt-0.5 text-[12px] text-white/50">Mac SQLite 实时同步</div>
                    </>
                  )}
                </section>
              </div>

              {/* Now Playing Music & Live Lyrics + Media Controls */}
              <section className="rounded-[24px] border border-white/[0.08] bg-white/[0.035] p-4 backdrop-blur-xl">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-300">
                      <span className="material-icons-round text-[14px]">music_note</span>
                      {snap?.music?.active ? (snap.music.playing ? 'Mac 正在播放' : 'Mac 已暂停播放') : 'Mac 媒体遥控'}
                    </div>
                    <div className="mt-1 truncate text-[15px] font-semibold text-white">
                      {snap?.music?.title || '暂无正在播放的曲目'}
                    </div>
                    {snap?.music?.currentLine ? (
                      <div className="mt-0.5 truncate text-[12.5px] text-indigo-200/90">
                        ♪ {snap.music.currentLine}
                      </div>
                    ) : (
                      snap?.music?.artist && <div className="mt-0.5 truncate text-[12px] text-white/50">{snap.music.artist}</div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="上一首"
                      onClick={() => void sendRemote('media-prev')}
                      className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.08] text-white active:scale-90"
                    >
                      <span className="material-icons-round text-[19px]">skip_previous</span>
                    </button>
                    <button
                      type="button"
                      aria-label="播放或暂停"
                      onClick={() => void sendRemote('media-play-pause')}
                      className="grid h-10 w-10 place-items-center rounded-full bg-white text-black active:scale-90"
                    >
                      <span className="material-icons-round text-[22px]">
                        {snap?.music?.playing ? 'pause' : 'play_arrow'}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label="下一首"
                      onClick={() => void sendRemote('media-next')}
                      className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.08] text-white active:scale-90"
                    >
                      <span className="material-icons-round text-[19px]">skip_next</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* RIGHT COLUMN: Live Interactive Mac Task Board */}
            <section className="flex flex-col rounded-[28px] border border-white/[0.1] bg-white/[0.04] p-5 backdrop-blur-2xl">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
                <div>
                  <h3 className="text-[16px] font-bold text-white">今日任务实时看板</h3>
                  <p className="mt-0.5 text-[12px] text-white/50">
                    已完成 {snap?.tasks.completed ?? 0}/{snap?.tasks.total ?? 0} · 剩余约 {snap?.tasks.remainingMinutes ?? 0} 分钟
                  </p>
                </div>
                <span className="rounded-full bg-indigo-500/20 px-2.5 py-1 font-mono text-[12px] font-bold text-indigo-200">
                  {taskRatio}%
                </span>
              </div>

              <div className="mt-3 flex-1 space-y-2 overflow-y-auto max-h-[52vh] pr-0.5">
                {snap && snap.tasks.items.length > 0 ? (
                  snap.tasks.items.map((t) => {
                    const isDone = t.status === 'done';
                    const isDoing = t.status === 'in_progress';
                    return (
                      <div
                        key={t.id}
                        className={`flex items-center gap-3 rounded-2xl border p-3 transition ${
                          isDoing
                            ? 'border-indigo-400/40 bg-indigo-500/15'
                            : isDone
                              ? 'border-white/[0.04] bg-white/[0.02] opacity-55'
                              : 'border-white/[0.07] bg-white/[0.03]'
                        }`}
                      >
                        <button
                          type="button"
                          aria-label={isDone ? '标为未完成' : '标为已完成'}
                          onClick={() => void sendRemote('task-toggle', { id: t.id, done: !isDone }, isDone ? '已移回待办' : '已完成任务 ✓')}
                          className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border transition active:scale-90 ${
                            isDone
                              ? 'border-emerald-400 bg-emerald-500/30 text-emerald-200'
                              : 'border-white/30 text-transparent hover:border-emerald-400'
                          }`}
                        >
                          <span className="material-icons-round text-[14px]">check</span>
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className={`truncate text-[13.5px] font-semibold ${isDone ? 'line-through text-white/50' : 'text-white'}`}>
                            {t.title}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-white/50">
                            {isDoing && <span className="font-semibold text-indigo-300">进行中</span>}
                            {t.courseName && <span>{t.courseName}</span>}
                            <span>{t.durationMinutes}m</span>
                            {t.startTime && <span className="font-mono">{t.startTime}</span>}
                          </div>
                        </div>
                        {!isDone && !isDoing && (
                          <button
                            type="button"
                            onClick={() => void sendRemote('task-start', { id: t.id }, `已切换为正在做：${t.title}`)}
                            className="shrink-0 rounded-full bg-white/[0.09] px-2.5 py-1 text-[11px] font-semibold text-indigo-200 active:scale-95"
                          >
                            开始做
                          </button>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="grid place-items-center py-12 text-center text-[13px] text-white/45">
                    今日任务已清空，可以在 Mac 或「今天」页签添加新任务
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          /* REMOTE CONTROL MODE (KDE Connect + Stream Deck) */
          <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-2">
            {/* Stream Deck Workspace Launcher */}
            <section className="rounded-[26px] border border-white/[0.1] bg-white/[0.04] p-5 backdrop-blur-2xl">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-[15px] font-bold text-white">Stream Deck · 遥控 Mac 切页</h3>
                <span className="text-[11px] text-white/45">一键唤起 Mac 窗口</span>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {STREAM_DECK_ROUTES.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void sendRemote('mac-navigate', { path: item.path }, `Mac 已跳转至 ${item.label}`)}
                    className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border bg-gradient-to-br p-3.5 text-center transition active:scale-95 ${item.tone}`}
                  >
                    <span className="material-icons-round text-[22px]">{item.icon}</span>
                    <span className="text-[12px] font-semibold text-white/95">{item.label}</span>
                  </button>
                ))}
              </div>
            </section>

            {/* Mac Volume & System Utilities (KDE Connect Style) */}
            <section className="rounded-[26px] border border-white/[0.1] bg-white/[0.04] p-5 backdrop-blur-2xl">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-[15px] font-bold text-white">Mac 音量与快捷系统控制</h3>
                <span className="font-mono text-[12px] text-white/60">
                  {snap?.host.volume ? (snap.host.volume.muted ? '已静音' : `音量 ${snap.host.volume.pct}%`) : '实时控制'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => void sendRemote('volume-step', { delta: -10 }, 'Mac 音量 -10%')}
                  className="flex flex-col items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.06] py-3.5 text-xs font-semibold active:scale-95"
                >
                  <span className="material-icons-round text-[20px]">volume_down</span>
                  音量 -
                </button>
                <button
                  type="button"
                  onClick={() => void sendRemote('volume-mute-toggle', {}, '已切换 Mac 静音')}
                  className="flex flex-col items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.06] py-3.5 text-xs font-semibold active:scale-95"
                >
                  <span className="material-icons-round text-[20px]">
                    {snap?.host.volume?.muted ? 'volume_off' : 'volume_up'}
                  </span>
                  {snap?.host.volume?.muted ? '取消静音' : '静音'}
                </button>
                <button
                  type="button"
                  onClick={() => void sendRemote('volume-step', { delta: 10 }, 'Mac 音量 +10%')}
                  className="flex flex-col items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.06] py-3.5 text-xs font-semibold active:scale-95"
                >
                  <span className="material-icons-round text-[20px]">volume_up</span>
                  音量 +
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void sendRemote('mac-ring', {}, '已让 Mac 发出提示音 🔔')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-amber-400/30 bg-amber-500/15 py-3 text-[13px] font-semibold text-amber-200 active:scale-95"
                >
                  <span className="material-icons-round text-[18px]">notifications_active</span>
                  响铃找 Mac
                </button>
                <button
                  type="button"
                  onClick={() => void sendRemote('mac-lock', {}, '已熄灭并锁定 Mac 屏幕 🔒')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-rose-400/30 bg-rose-500/15 py-3 text-[13px] font-semibold text-rose-200 active:scale-95"
                >
                  <span className="material-icons-round text-[18px]">lock</span>
                  一键锁屏 Mac
                </button>
              </div>
            </section>

            {/* Bidirectional Mac System Clipboard (KDE Connect Universal Clipboard) */}
            <section className="rounded-[26px] border border-white/[0.1] bg-white/[0.04] p-5 backdrop-blur-2xl lg:col-span-2">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-bold text-white">Mac 双向系统剪贴板（直通 pbcopy / pbpaste）</h3>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await sendRemote('clipboard-pull');
                    if (res && typeof res.text === 'string') {
                      setPulledClip(res.text);
                      try { await navigator.clipboard.writeText(res.text); } catch {}
                      notify(res.text ? '已读取 Mac 剪贴板并复制到手机' : 'Mac 剪贴板当前为空');
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-indigo-500/25 px-3 py-1.5 text-[12px] font-semibold text-indigo-200 active:scale-95"
                >
                  <span className="material-icons-round text-[15px]">content_paste_go</span>
                  读取 Mac 剪贴板
                </button>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={clipInput}
                  onChange={(e) => setClipInput(e.target.value)}
                  placeholder="粘贴链接、公式或文本，一键写入 Mac 系统剪贴板…"
                  className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-black/35 px-3.5 py-2.5 text-[13px] text-white placeholder:text-white/35 outline-none focus:border-indigo-400/50"
                />
                <button
                  type="button"
                  disabled={!clipInput.trim() || Boolean(busyAction)}
                  onClick={async () => {
                    const res = await sendRemote('clipboard-push', { text: clipInput }, '已写入 Mac 系统剪贴板，直接在 Mac 按 ⌘V 粘贴');
                    if (res?.ok) setClipInput('');
                  }}
                  className="shrink-0 rounded-2xl bg-white px-4 py-2.5 text-[13px] font-semibold text-black disabled:opacity-40 active:scale-95"
                >
                  发送到 Mac 剪贴板
                </button>
              </div>
              {pulledClip && (
                <div className="mt-3 rounded-xl border border-white/10 bg-black/30 p-3 text-[12px] text-white/80 break-all">
                  <div className="mb-1 text-[10.5px] font-semibold text-indigo-300">Mac 当前剪贴板内容：</div>
                  {pulledClip}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
