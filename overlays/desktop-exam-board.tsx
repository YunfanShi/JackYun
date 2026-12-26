'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

export interface ExamBoardPaper {
  id: string;
  name: string;
  paperCode: string;
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  durationMin: number;
  /** Exact epoch ms when locked in strict exam mode (survives reload, immune to tweaking) */
  lockedStartMs?: number;
  lockedEndMs?: number;
}

type BoardRunMode = 'mock' | 'practice';

interface ExamBoardStorage {
  runMode: BoardRunMode;
  boardTitle: string;
  centreNumber: string;
  showCentreNumber: boolean;
  showPaperCode: boolean;
  soundEnabled: boolean;
  theme: 'obsidian' | 'whiteboard';
  /** Mock mode strict lock — once true, cannot pause or adjust any time/paper */
  mockLocked: boolean;
  mockStartedAtMs: number | null;
  /** Practice mode optional pause */
  practicePaused: boolean;
  practicePausedAtMs: number | null;
  papers: ExamBoardPaper[];
}

const STORAGE_KEY = 'jackyun_edexcel_exam_board_v2';

const DURATION_PRESETS = [
  { label: '45m', min: 45 },
  { label: '1h', min: 60 },
  { label: '1h15', min: 75 },
  { label: '1h30', min: 90 },
  { label: '1h45', min: 105 },
  { label: '2h', min: 120 },
  { label: '2h30', min: 150 },
];

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function nowHHMM(date = new Date()): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function hhmmFromMs(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function addMinutesToHHMM(hhmm: string, deltaMin: number): string {
  const [hRaw, mRaw] = hhmm.split(':').map((x) => Number.parseInt(x, 10));
  const h = Number.isFinite(hRaw) ? hRaw : 9;
  const m = Number.isFinite(mRaw) ? mRaw : 0;
  const total = ((h * 60 + m + deltaMin) % (24 * 60) + 24 * 60) % (24 * 60);
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

function parseMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function todayMsForHHMM(hhmm: string, refDate: Date): number | null {
  const mins = parseMinutes(hhmm);
  if (mins === null) return null;
  const d = new Date(refDate);
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  return d.getTime();
}

function formatDurationHMS(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

function playExamBell() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const tones = [880, 660, 880];
    tones.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.24;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch {}
}

function defaultState(): ExamBoardStorage {
  const start = nowHHMM();
  return {
    runMode: 'mock',
    boardTitle: 'EXAMINATION IN PROGRESS',
    centreNumber: '',
    showCentreNumber: false,
    showPaperCode: false,
    soundEnabled: true,
    theme: 'obsidian',
    mockLocked: false,
    mockStartedAtMs: null,
    practicePaused: false,
    practicePausedAtMs: null,
    papers: [
      {
        id: 'paper-1',
        name: 'IAL Pure Mathematics 2',
        paperCode: 'WMA12/01',
        startTime: start,
        endTime: addMinutesToHHMM(start, 90),
        durationMin: 90,
      },
    ],
  };
}

function loadBoardState(): ExamBoardStorage {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem('jackyun_edexcel_exam_board_v1');
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as Partial<ExamBoardStorage>;
    const papers = Array.isArray(parsed.papers) && parsed.papers.length > 0
      ? parsed.papers.map((p, idx) => ({
          id: String(p?.id || `paper-${idx + 1}`),
          name: String(p?.name || 'Untitled Exam'),
          paperCode: String(p?.paperCode || ''),
          startTime: String(p?.startTime || '09:00'),
          endTime: String(p?.endTime || '10:30'),
          durationMin: Number.isFinite(Number(p?.durationMin)) ? Number(p?.durationMin) : 90,
          ...(typeof p?.lockedStartMs === 'number' ? { lockedStartMs: p.lockedStartMs } : {}),
          ...(typeof p?.lockedEndMs === 'number' ? { lockedEndMs: p.lockedEndMs } : {}),
        }))
      : defaultState().papers;
    return {
      runMode: parsed.runMode === 'practice' ? 'practice' : 'mock',
      boardTitle: typeof parsed.boardTitle === 'string' && parsed.boardTitle.trim() ? parsed.boardTitle : 'EXAMINATION IN PROGRESS',
      centreNumber: typeof parsed.centreNumber === 'string' ? parsed.centreNumber : '',
      showCentreNumber: Boolean(parsed.showCentreNumber),
      showPaperCode: Boolean(parsed.showPaperCode),
      soundEnabled: parsed.soundEnabled !== false,
      theme: parsed.theme === 'whiteboard' ? 'whiteboard' : 'obsidian',
      mockLocked: Boolean(parsed.mockLocked),
      mockStartedAtMs: typeof parsed.mockStartedAtMs === 'number' ? parsed.mockStartedAtMs : null,
      practicePaused: Boolean(parsed.practicePaused),
      practicePausedAtMs: typeof parsed.practicePausedAtMs === 'number' ? parsed.practicePausedAtMs : null,
      papers,
    };
  } catch {
    return defaultState();
  }
}

export default function DesktopExamBoard() {
  const [board, setBoard] = useState<ExamBoardStorage>(() =>
    typeof window === 'undefined' ? defaultState() : loadBoardState(),
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newStart, setNewStart] = useState(() => nowHHMM());
  const [newDuration, setNewDuration] = useState(90);
  const [abortHoldPct, setAbortHoldPct] = useState(0);
  const abortTimerRef = useRef<number | null>(null);
  const rungIdsRef = useRef<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(board));
    } catch {}
  }, [board]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const isMockStrict = board.runMode === 'mock' && board.mockLocked;
  const effectiveNowMs = board.runMode === 'practice' && board.practicePaused && board.practicePausedAtMs
    ? board.practicePausedAtMs
    : nowMs;
  const nowDate = useMemo(() => new Date(nowMs), [Math.floor(nowMs / 1000)]);

  // Compute paper timing statuses
  const paperStates = useMemo(() => {
    return board.papers.map((paper) => {
      let startMs: number;
      let endMs: number;
      if (isMockStrict && typeof paper.lockedStartMs === 'number' && typeof paper.lockedEndMs === 'number') {
        startMs = paper.lockedStartMs;
        endMs = paper.lockedEndMs;
      } else {
        const s = todayMsForHHMM(paper.startTime, nowDate) ?? nowMs;
        let e = todayMsForHHMM(paper.endTime, nowDate) ?? (s + paper.durationMin * 60_000);
        if (e <= s) e += 24 * 60 * 60_000;
        startMs = s;
        endMs = e;
      }
      const totalMs = Math.max(60_000, endMs - startMs);
      const remainingMs = endMs - effectiveNowMs;
      let status: 'upcoming' | 'running' | 'warning15' | 'critical5' | 'ended' = 'running';
      if (effectiveNowMs < startMs) {
        status = 'upcoming';
      } else if (remainingMs <= 0) {
        status = 'ended';
      } else if (remainingMs <= 5 * 60_000) {
        status = 'critical5';
      } else if (remainingMs <= 15 * 60_000) {
        status = 'warning15';
      }
      const elapsedPct = Math.min(100, Math.max(0, ((effectiveNowMs - startMs) / totalMs) * 100));
      return { paper, startMs, endMs, remainingMs, elapsedPct, status };
    });
  }, [board.papers, isMockStrict, effectiveNowMs, nowDate, nowMs]);

  // Trigger end-of-exam bell once per paper
  useEffect(() => {
    if (!board.soundEnabled) return;
    if (board.runMode === 'practice' && board.practicePaused) return;
    for (const ps of paperStates) {
      if (ps.status === 'ended' && !rungIdsRef.current.has(ps.paper.id) && ps.remainingMs > -5000) {
        rungIdsRef.current.add(ps.paper.id);
        playExamBell();
      }
    }
  }, [paperStates, board.soundEnabled, board.runMode, board.practicePaused]);

  const anyCritical = paperStates.some((p) => p.status === 'critical5');
  const anyEnded = paperStates.some((p) => p.status === 'ended');
  const allEnded = paperStates.length > 0 && paperStates.every((p) => p.status === 'ended');

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
      }
    } catch {}
  };

  const startStrictMockExam = () => {
    if (board.papers.length === 0) return;
    const startedMs = Date.now();
    rungIdsRef.current.clear();
    setEditing(false);
    setBoard((prev) => ({
      ...prev,
      runMode: 'mock',
      mockLocked: true,
      mockStartedAtMs: startedMs,
      practicePaused: false,
      practicePausedAtMs: null,
      papers: prev.papers.map((p) => {
        const endMs = startedMs + Math.max(1, p.durationMin) * 60_000;
        return {
          ...p,
          startTime: hhmmFromMs(startedMs),
          endTime: hhmmFromMs(endMs),
          lockedStartMs: startedMs,
          lockedEndMs: endMs,
        };
      }),
    }));
  };

  const finishStrictMockExam = () => {
    setAbortHoldPct(0);
    setBoard((prev) => ({
      ...prev,
      mockLocked: false,
      mockStartedAtMs: null,
      papers: prev.papers.map((p) => {
        const { lockedStartMs: _s, lockedEndMs: _e, ...rest } = p;
        return rest;
      }),
    }));
  };

  const beginAbortHold = () => {
    if (abortTimerRef.current) window.clearInterval(abortTimerRef.current);
    const startAt = Date.now();
    abortTimerRef.current = window.setInterval(() => {
      const pct = Math.min(100, ((Date.now() - startAt) / 3000) * 100);
      setAbortHoldPct(pct);
      if (pct >= 100) {
        if (abortTimerRef.current) window.clearInterval(abortTimerRef.current);
        abortTimerRef.current = null;
        finishStrictMockExam();
      }
    }, 40);
  };

  const cancelAbortHold = () => {
    if (abortTimerRef.current) {
      window.clearInterval(abortTimerRef.current);
      abortTimerRef.current = null;
    }
    setAbortHoldPct(0);
  };

  const togglePracticePause = () => {
    if (isMockStrict) return;
    setBoard((prev) => {
      if (!prev.practicePaused) {
        return { ...prev, practicePaused: true, practicePausedAtMs: Date.now() };
      }
      // Shift end times forward by paused minutes so practice time isn't lost
      const pausedDeltaMin = prev.practicePausedAtMs
        ? Math.max(0, Math.round((Date.now() - prev.practicePausedAtMs) / 60_000))
        : 0;
      return {
        ...prev,
        practicePaused: false,
        practicePausedAtMs: null,
        papers: pausedDeltaMin > 0
          ? prev.papers.map((p) => ({ ...p, endTime: addMinutesToHHMM(p.endTime, pausedDeltaMin) }))
          : prev.papers,
      };
    });
  };

  const switchRunMode = (nextMode: BoardRunMode) => {
    if (isMockStrict) return; // Locked in strict mock exam — cannot switch mode!
    setBoard((prev) => ({
      ...prev,
      runMode: nextMode,
      practicePaused: false,
      practicePausedAtMs: null,
    }));
  };

  const addPaper = () => {
    if (isMockStrict) return;
    const name = newName.trim() || `Paper ${board.papers.length + 1}`;
    const start = parseMinutes(newStart) !== null ? newStart : nowHHMM();
    const end = addMinutesToHHMM(start, newDuration);
    const paper: ExamBoardPaper = {
      id: `paper-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      paperCode: newCode.trim(),
      startTime: start,
      endTime: end,
      durationMin: newDuration,
    };
    setBoard((prev) => ({ ...prev, papers: [...prev.papers, paper] }));
    setNewName('');
    setNewCode('');
  };

  const updatePaper = (id: string, patch: Partial<ExamBoardPaper>) => {
    if (isMockStrict) return;
    setBoard((prev) => ({
      ...prev,
      papers: prev.papers.map((p) => {
        if (p.id !== id) return p;
        const next = { ...p, ...patch };
        if (patch.startTime !== undefined && patch.endTime === undefined) {
          next.endTime = addMinutesToHHMM(next.startTime, next.durationMin);
        } else if (patch.durationMin !== undefined && patch.endTime === undefined) {
          next.endTime = addMinutesToHHMM(next.startTime, next.durationMin);
        }
        return next;
      }),
    }));
  };

  const removePaper = (id: string) => {
    if (isMockStrict) return;
    setBoard((prev) => ({
      ...prev,
      papers: prev.papers.filter((p) => p.id !== id),
    }));
  };

  const startAllNowPractice = () => {
    if (isMockStrict) return;
    const start = nowHHMM();
    rungIdsRef.current.clear();
    setBoard((prev) => ({
      ...prev,
      practicePaused: false,
      practicePausedAtMs: null,
      papers: prev.papers.map((p) => ({
        ...p,
        startTime: start,
        endTime: addMinutesToHHMM(start, p.durationMin),
      })),
    }));
  };

  const timeStr = `${pad2(nowDate.getHours())}:${pad2(nowDate.getMinutes())}:${pad2(nowDate.getSeconds())}`;
  const dateStr = useMemo(() => {
    try {
      return nowDate.toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch {
      return nowDate.toISOString().slice(0, 10);
    }
  }, [nowDate.toDateString()]);

  const isWhite = board.theme === 'whiteboard';

  return (
    <div
      ref={rootRef}
      className={`flex min-h-[calc(100dvh-8.5rem)] w-full flex-col justify-between overflow-y-auto rounded-[24px] p-5 transition-colors duration-300 md:p-8 ${
        isWhite
          ? anyCritical && isMockStrict
            ? 'bg-[#fff5f5] text-[#0f172a] ring-2 ring-rose-500/40'
            : 'bg-[#f8fafc] text-[#0f172a]'
          : isMockStrict
            ? anyCritical
              ? 'bg-[radial-gradient(ellipse_at_top,rgba(225,29,72,0.22),transparent_62%),linear-gradient(180deg,#09090d,#050508)] text-white ring-1 ring-rose-500/35'
              : 'bg-[radial-gradient(ellipse_at_top,rgba(220,38,38,0.12),transparent_55%),linear-gradient(180deg,#07080d,#040508)] text-white ring-1 ring-white/[0.08]'
            : 'bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.14),transparent_60%),linear-gradient(180deg,rgba(12,14,24,0.94),rgba(8,10,18,0.97))] text-[#f8fafc]'
      }`}
    >
      {/* Top Bar: Mode Switch + Strict Lock Banner + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Mock vs Practice Sub-mode Switcher (disabled while strict mock is locked) */}
          <div
            className={`inline-flex items-center gap-0.5 rounded-full p-0.5 text-[11px] font-semibold ${
              isWhite ? 'bg-slate-200/80' : 'bg-white/[0.08]'
            }`}
          >
            <button
              type="button"
              disabled={isMockStrict}
              onClick={() => switchRunMode('mock')}
              className={`rounded-full px-3 py-1 transition-all ${
                board.runMode === 'mock'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : isWhite
                    ? 'text-slate-600 hover:text-slate-900 disabled:opacity-40'
                    : 'text-slate-400 hover:text-white disabled:opacity-40'
              }`}
            >
              模考模式 · 不可暂停
            </button>
            <button
              type="button"
              disabled={isMockStrict}
              onClick={() => switchRunMode('practice')}
              className={`rounded-full px-3 py-1 transition-all ${
                board.runMode === 'practice'
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : isWhite
                    ? 'text-slate-600 hover:text-slate-900 disabled:opacity-40'
                    : 'text-slate-400 hover:text-white disabled:opacity-40'
              }`}
            >
              练习模式 · 可调整
            </button>
          </div>

          <span
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[11px] font-bold tracking-[0.14em] uppercase ${
              isMockStrict
                ? 'bg-rose-600/20 text-rose-400 ring-1 ring-rose-500/40'
                : isWhite
                  ? 'bg-[#0f172a] text-white'
                  : 'bg-white/[0.08] text-slate-200'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${isMockStrict ? 'animate-pulse bg-rose-500' : 'bg-emerald-400'}`} />
            {isMockStrict
              ? (allEnded ? 'STOP WRITING · 考试结束' : 'EXAM LOCKED · 严禁暂停与修改')
              : board.runMode === 'mock'
                ? 'READY · 模考待开考'
                : (board.practicePaused ? 'PAUSED · 练习已暂停' : 'PRACTICE · 练习看板')}
          </span>

          {board.showCentreNumber && board.centreNumber.trim() && (
            <span
              className={`rounded-full px-3 py-1 font-mono text-xs font-semibold ${
                isWhite ? 'bg-slate-200 text-slate-700' : 'bg-white/[0.07] text-slate-300'
              }`}
            >
              Centre: {board.centreNumber}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {board.runMode === 'mock' ? (
            !isMockStrict ? (
              <button
                type="button"
                disabled={board.papers.length === 0}
                onClick={startStrictMockExam}
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-4 py-1.5 text-xs font-bold text-white shadow-[0_0_24px_rgba(225,29,72,0.45)] transition-all hover:bg-rose-500 disabled:opacity-40"
              >
                <span className="material-icons-round text-[15px]">lock</span>
                正式开考（立即锁定）
              </button>
            ) : allEnded ? (
              <button
                type="button"
                onClick={finishStrictMockExam}
                className="rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
              >
                结束本场考务 · 解锁看板
              </button>
            ) : (
              <button
                type="button"
                onPointerDown={beginAbortHold}
                onPointerUp={cancelAbortHold}
                onPointerLeave={cancelAbortHold}
                onPointerCancel={cancelAbortHold}
                title="考场已锁定，无法暂停或修改时间；紧急情况请长按 3 秒强制交卷"
                className={`relative overflow-hidden rounded-full px-3.5 py-1.5 text-[11px] font-semibold select-none ${
                  isWhite ? 'bg-slate-200 text-slate-700' : 'bg-white/[0.07] text-slate-400'
                }`}
              >
                <span
                  className="pointer-events-none absolute inset-y-0 left-0 bg-rose-600/45 transition-none"
                  style={{ width: `${abortHoldPct}%` }}
                />
                <span className="relative z-10">
                  {abortHoldPct > 0 ? `长按强制交卷 ${Math.ceil((100 - abortHoldPct) / 33)}s…` : '已锁定（长按3秒交卷）'}
                </span>
              </button>
            )
          ) : (
            <>
              <button
                type="button"
                onClick={startAllNowPractice}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  isWhite
                    ? 'bg-slate-200/80 text-slate-800 hover:bg-slate-300/80'
                    : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
                }`}
              >
                从现在开始
              </button>
              <button
                type="button"
                onClick={togglePracticePause}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  board.practicePaused
                    ? 'bg-amber-500 text-black'
                    : isWhite
                      ? 'bg-slate-200/80 text-slate-800 hover:bg-slate-300/80'
                      : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
                }`}
              >
                {board.practicePaused ? '继续练习' : '暂停'}
              </button>
            </>
          )}

          {!isMockStrict && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                editing
                  ? 'bg-indigo-500 text-white'
                  : isWhite
                    ? 'bg-slate-200/80 text-slate-800 hover:bg-slate-300/80'
                    : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
              }`}
            >
              {editing ? '完成编辑' : '管理科目'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setBoard((p) => ({ ...p, theme: p.theme === 'obsidian' ? 'whiteboard' : 'obsidian' }))}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              isWhite
                ? 'bg-slate-200/80 text-slate-800 hover:bg-slate-300/80'
                : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
            }`}
          >
            {isWhite ? '深色看板' : '考场白板'}
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              isWhite
                ? 'bg-[#0f172a] text-white hover:bg-slate-800'
                : 'bg-white/[0.12] text-white hover:bg-white/[0.18]'
            }`}
          >
            <span className="material-icons-round text-[14px]">
              {isFullscreen ? 'fullscreen_exit' : 'fullscreen'}
            </span>
            {isFullscreen ? '退出全屏' : '考场全屏'}
          </button>
        </div>
      </div>

      {/* Giant High-Pressure Real-Time Wall Clock (Edexcel Style) */}
      <div className="my-5 flex flex-col items-center justify-center text-center md:my-8">
        <div
          className={`text-[11px] font-bold tracking-[0.26em] uppercase ${
            isMockStrict
              ? anyCritical
                ? 'text-rose-500'
                : 'text-rose-400/90'
              : isWhite
                ? 'text-slate-500'
                : 'text-slate-400'
          }`}
        >
          {isMockStrict ? 'OFFICIAL EXAM CLOCK · 考场标准时间' : 'CURRENT TIME · 现在时间'}
        </div>
        <div
          className={`mt-2 font-mono text-[clamp(4rem,12vw,9.2rem)] font-black leading-none tracking-[-0.04em] tabular-nums ${
            anyCritical && isMockStrict
              ? 'text-rose-500'
              : isWhite
                ? 'text-[#0f172a]'
                : 'text-white'
          }`}
        >
          {timeStr}
        </div>
        <div
          className={`mt-2.5 flex flex-wrap items-center justify-center gap-3 text-xs font-medium tracking-wide ${
            isWhite ? 'text-slate-600' : 'text-slate-400'
          }`}
        >
          <span>{dateStr}</span>
          {isMockStrict && anyCritical && (
            <span className="animate-pulse rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
              最后 5 分钟 · 准备停笔
            </span>
          )}
          {isMockStrict && anyEnded && !anyCritical && (
            <span className="rounded-full bg-rose-600/20 px-2.5 py-0.5 text-[11px] font-bold text-rose-400">
              已有科目到点 · 请立即停笔
            </span>
          )}
        </div>
      </div>

      {/* Multi-Subject Exam Table */}
      <div className="mx-auto w-full max-w-5xl">
        <div
          className={`overflow-hidden rounded-[22px] ${
            isWhite
              ? 'bg-white shadow-[0_12px_40px_rgba(15,23,42,0.10)] ring-1 ring-slate-300'
              : isMockStrict
                ? 'bg-black/45 shadow-[0_28px_80px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.10] backdrop-blur-2xl'
                : 'bg-white/[0.04] shadow-[0_24px_70px_rgba(0,0,0,0.4)] ring-1 ring-white/[0.08] backdrop-blur-2xl'
          }`}
        >
          <div
            className={`grid grid-cols-[1fr_auto_auto_auto] items-center gap-4 px-5 py-3 text-[11px] font-bold tracking-[0.14em] uppercase md:px-7 ${
              isWhite
                ? 'border-b border-slate-200 bg-slate-100 text-slate-600'
                : 'border-b border-white/[0.08] bg-white/[0.03] text-slate-400'
            }`}
          >
            <div>Exam · 考试科目</div>
            <div className="w-16 text-center md:w-24">Start</div>
            <div className="w-16 text-center md:w-24">Finish</div>
            <div className="w-24 text-right md:w-32">剩余 / 状态</div>
          </div>

          <div className={isWhite ? 'divide-y divide-slate-200' : 'divide-y divide-white/[0.07]'}>
            {paperStates.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm opacity-60">
                暂无考试科目，点击右上角「管理科目」添加
              </div>
            ) : (
              paperStates.map(({ paper, remainingMs, elapsedPct, status }) => {
                const canEditRow = editing && !isMockStrict;
                return (
                  <div
                    key={paper.id}
                    className={`relative px-5 py-4 md:px-7 md:py-5 ${
                      status === 'ended'
                        ? isWhite
                          ? 'bg-rose-50/80'
                          : 'bg-rose-950/25'
                        : status === 'critical5'
                          ? isWhite
                            ? 'bg-rose-50/50'
                            : 'bg-rose-950/15'
                          : ''
                    }`}
                  >
                    <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-4">
                      <div className="min-w-0">
                        {canEditRow ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              value={paper.name}
                              onChange={(e) => updatePaper(paper.id, { name: e.target.value })}
                              className={`min-w-[180px] flex-1 rounded-xl px-3 py-1.5 text-sm font-semibold outline-none ${
                                isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                              }`}
                              placeholder="考试名称"
                            />
                            <select
                              value={paper.durationMin}
                              onChange={(e) => updatePaper(paper.id, { durationMin: Number(e.target.value) })}
                              className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold outline-none ${
                                isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                              }`}
                            >
                              {DURATION_PRESETS.map((pr) => (
                                <option key={pr.min} value={pr.min}>{pr.label}</option>
                              ))}
                            </select>
                            {board.showPaperCode && (
                              <input
                                value={paper.paperCode}
                                onChange={(e) => updatePaper(paper.id, { paperCode: e.target.value })}
                                className={`w-28 rounded-xl px-2.5 py-1.5 font-mono text-xs outline-none ${
                                  isWhite ? 'bg-slate-100 text-slate-700' : 'bg-white/[0.08] text-slate-200'
                                }`}
                                placeholder="Paper Code"
                              />
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-baseline gap-2.5">
                            <span className="truncate text-lg font-extrabold tracking-tight md:text-2xl">
                              {paper.name}
                            </span>
                            {board.showPaperCode && paper.paperCode && (
                              <span
                                className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                                  isWhite ? 'bg-slate-200 text-slate-700' : 'bg-white/[0.08] text-slate-300'
                                }`}
                              >
                                {paper.paperCode}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="w-16 text-center md:w-24">
                        {canEditRow ? (
                          <input
                            type="time"
                            value={paper.startTime}
                            onChange={(e) => updatePaper(paper.id, { startTime: e.target.value })}
                            className={`w-full rounded-xl px-1.5 py-1 text-center font-mono text-xs font-semibold outline-none ${
                              isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                            }`}
                          />
                        ) : (
                          <span className="font-mono text-xl font-bold tabular-nums md:text-3xl">
                            {paper.startTime}
                          </span>
                        )}
                      </div>

                      <div className="w-16 text-center md:w-24">
                        {canEditRow ? (
                          <input
                            type="time"
                            value={paper.endTime}
                            onChange={(e) => updatePaper(paper.id, { endTime: e.target.value })}
                            className={`w-full rounded-xl px-1.5 py-1 text-center font-mono text-xs font-semibold outline-none ${
                              isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                            }`}
                          />
                        ) : (
                          <span
                            className={`font-mono text-xl font-black tabular-nums md:text-3xl ${
                              status === 'ended' || status === 'critical5'
                                ? 'text-rose-500'
                                : status === 'warning15'
                                  ? 'text-amber-500'
                                  : isWhite
                                    ? 'text-[#0f172a]'
                                    : 'text-indigo-300'
                            }`}
                          >
                            {paper.endTime}
                          </span>
                        )}
                      </div>

                      <div className="flex w-24 items-center justify-end md:w-32">
                        {canEditRow ? (
                          <button
                            type="button"
                            onClick={() => removePaper(paper.id)}
                            className="rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-500 hover:bg-rose-500/25"
                          >
                            删除
                          </button>
                        ) : status === 'ended' ? (
                          <span className="rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white">
                            时间到 · 停笔
                          </span>
                        ) : status === 'upcoming' ? (
                          <span className="rounded-full bg-slate-500/20 px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                            未开考
                          </span>
                        ) : (
                          <span
                            className={`font-mono text-base font-extrabold tabular-nums md:text-xl ${
                              status === 'critical5'
                                ? 'animate-pulse text-rose-500'
                                : status === 'warning15'
                                  ? 'text-amber-500'
                                  : isWhite
                                    ? 'text-slate-700'
                                    : 'text-slate-200'
                            }`}
                          >
                            -{formatDurationHMS(remainingMs)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Crisp thin pressure progress rail under each running paper */}
                    {!canEditRow && (status === 'running' || status === 'warning15' || status === 'critical5' || status === 'ended') && (
                      <div className={`mt-3 h-1 w-full overflow-hidden rounded-full ${isWhite ? 'bg-slate-200' : 'bg-white/[0.08]'}`}>
                        <div
                          className={`h-full transition-all duration-300 ${
                            status === 'ended' || status === 'critical5'
                              ? 'bg-rose-500'
                              : status === 'warning15'
                                ? 'bg-amber-500'
                                : isMockStrict
                                  ? 'bg-rose-400/80'
                                  : 'bg-indigo-400'
                          }`}
                          style={{ width: `${status === 'ended' ? 100 : elapsedPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Inline Add / Board Settings Drawer (hidden & disabled while strict mock is locked) */}
        {editing && !isMockStrict && (
          <div
            className={`mt-4 space-y-3 rounded-[20px] p-4 ${
              isWhite ? 'bg-white ring-1 ring-slate-200' : 'bg-white/[0.05] ring-1 ring-white/[0.08]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addPaper();
                }}
                placeholder="新增考试名称（如 IAL Physics Unit 2）"
                className={`min-w-[200px] flex-1 rounded-xl px-3 py-2 text-xs outline-none ${
                  isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                }`}
              />
              <input
                type="time"
                value={newStart}
                onChange={(e) => setNewStart(e.target.value)}
                className={`rounded-xl px-2.5 py-2 font-mono text-xs outline-none ${
                  isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                }`}
              />
              <div className="flex flex-wrap items-center gap-1">
                {DURATION_PRESETS.map((preset) => (
                  <button
                    key={preset.min}
                    type="button"
                    onClick={() => setNewDuration(preset.min)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      newDuration === preset.min
                        ? 'bg-indigo-500 text-white'
                        : isWhite
                          ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          : 'bg-white/[0.08] text-slate-300 hover:bg-white/[0.14]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={addPaper}
                className="rounded-full bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
              >
                + 添加科目
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={board.showPaperCode}
                  onChange={(e) => setBoard((p) => ({ ...p, showPaperCode: e.target.checked }))}
                />
                <span>显示试卷代码 (Paper Code)</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={board.showCentreNumber}
                  onChange={(e) => setBoard((p) => ({ ...p, showCentreNumber: e.target.checked }))}
                />
                <span>显示考场号 (Centre No.)</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={board.soundEnabled}
                  onChange={(e) => setBoard((p) => ({ ...p, soundEnabled: e.target.checked }))}
                />
                <span>到点铃声提醒</span>
              </label>
              {board.showCentreNumber && (
                <input
                  value={board.centreNumber}
                  onChange={(e) => setBoard((p) => ({ ...p, centreNumber: e.target.value }))}
                  placeholder="如 92401"
                  className={`w-28 rounded-lg px-2.5 py-1 font-mono text-xs outline-none ${
                    isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                  }`}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        className={`mt-5 text-center text-[11px] font-medium ${
          isMockStrict
            ? 'text-rose-400/75'
            : isWhite
              ? 'text-slate-400'
              : 'text-slate-500'
        }`}
      >
        {isMockStrict
          ? 'STRICT MOCK MODE · 考场已锁定：不可暂停、不可改时、刷新保持进度（≤15m 琥珀预警 · ≤5m 红色警报 · 到点铃声）'
          : 'Edexcel Exam Hall Board · 支持「模考模式（开考即锁死）」与「练习模式（可暂停与微调）」'}
      </div>
    </div>
  );
}
