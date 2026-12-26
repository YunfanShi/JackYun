'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

export interface ExamBoardPaper {
  id: string;
  name: string;
  paperCode: string;
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  durationMin: number;
}

interface ExamBoardStorage {
  boardTitle: string;
  centreNumber: string;
  showCentreNumber: boolean;
  showPaperCode: boolean;
  theme: 'obsidian' | 'whiteboard';
  papers: ExamBoardPaper[];
}

const STORAGE_KEY = 'jackyun_edexcel_exam_board_v1';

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

function defaultState(): ExamBoardStorage {
  const start = nowHHMM();
  return {
    boardTitle: 'EXAMINATION IN PROGRESS',
    centreNumber: '',
    showCentreNumber: false,
    showPaperCode: false,
    theme: 'obsidian',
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
    const raw = window.localStorage.getItem(STORAGE_KEY);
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
        }))
      : defaultState().papers;
    return {
      boardTitle: typeof parsed.boardTitle === 'string' && parsed.boardTitle.trim() ? parsed.boardTitle : 'EXAMINATION IN PROGRESS',
      centreNumber: typeof parsed.centreNumber === 'string' ? parsed.centreNumber : '',
      showCentreNumber: Boolean(parsed.showCentreNumber),
      showPaperCode: Boolean(parsed.showPaperCode),
      theme: parsed.theme === 'whiteboard' ? 'whiteboard' : 'obsidian',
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
  const [now, setNow] = useState<Date>(() => new Date());
  const [editing, setEditing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newStart, setNewStart] = useState(() => nowHHMM());
  const [newDuration, setNewDuration] = useState(90);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 500);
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

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
      }
    } catch {}
  };

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const timeStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const dateStr = useMemo(() => {
    try {
      return now.toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch {
      return now.toISOString().slice(0, 10);
    }
  }, [now.toDateString()]);

  const addPaper = () => {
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
    setBoard((prev) => ({
      ...prev,
      papers: prev.papers.filter((p) => p.id !== id),
    }));
  };

  const startAllNow = () => {
    const start = nowHHMM();
    setBoard((prev) => ({
      ...prev,
      papers: prev.papers.map((p) => ({
        ...p,
        startTime: start,
        endTime: addMinutesToHHMM(start, p.durationMin),
      })),
    }));
  };

  const isWhite = board.theme === 'whiteboard';

  return (
    <div
      ref={rootRef}
      className={`flex min-h-[calc(100dvh-8.5rem)] w-full flex-col justify-between overflow-y-auto rounded-[24px] p-5 transition-colors duration-300 md:p-8 ${
        isWhite
          ? 'bg-[#f8fafc] text-[#0f172a]'
          : 'bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.14),transparent_60%),linear-gradient(180deg,rgba(12,14,24,0.92),rgba(8,10,18,0.96))] text-[#f8fafc]'
      }`}
    >
      {/* Top Bar: Hall Banner + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-xs font-semibold tracking-[0.14em] uppercase ${
              isWhite
                ? 'bg-[#0f172a] text-white'
                : 'bg-white/[0.08] text-indigo-200'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            {board.boardTitle}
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
          <button
            type="button"
            onClick={startAllNow}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              isWhite
                ? 'bg-slate-200/80 text-slate-800 hover:bg-slate-300/80'
                : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
            }`}
          >
            全部以当前时间开考
          </button>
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
                : 'bg-indigo-500/85 text-white hover:bg-indigo-500'
            }`}
          >
            <span className="material-icons-round text-[14px]">
              {isFullscreen ? 'fullscreen_exit' : 'fullscreen'}
            </span>
            {isFullscreen ? '退出全屏' : '考场全屏'}
          </button>
        </div>
      </div>

      {/* Giant Real-Time Wall Clock (Edexcel Style) */}
      <div className="my-6 flex flex-col items-center justify-center text-center md:my-10">
        <div
          className={`text-xs font-medium tracking-[0.18em] uppercase ${
            isWhite ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Current Time · 现在时间
        </div>
        <div
          className={`mt-2 font-mono text-[clamp(3.6rem,11vw,8.2rem)] font-bold leading-none tracking-[-0.03em] tabular-nums ${
            isWhite ? 'text-[#0f172a]' : 'text-white'
          }`}
        >
          {timeStr}
        </div>
        <div
          className={`mt-3 text-sm font-medium tracking-wide ${
            isWhite ? 'text-slate-600' : 'text-slate-400'
          }`}
        >
          {dateStr}
        </div>
      </div>

      {/* Multi-Subject Exam Table */}
      <div className="mx-auto w-full max-w-5xl">
        <div
          className={`overflow-hidden rounded-[22px] ${
            isWhite
              ? 'bg-white shadow-[0_10px_35px_rgba(15,23,42,0.08)] ring-1 ring-slate-200'
              : 'bg-white/[0.04] shadow-[0_24px_70px_rgba(0,0,0,0.4)] ring-1 ring-white/[0.08] backdrop-blur-2xl'
          }`}
        >
          <div
            className={`grid grid-cols-[1fr_auto_auto_auto] items-center gap-4 px-5 py-3 text-[11px] font-semibold tracking-[0.12em] uppercase md:px-7 ${
              isWhite
                ? 'border-b border-slate-200 bg-slate-50 text-slate-500'
                : 'border-b border-white/[0.07] bg-white/[0.03] text-slate-400'
            }`}
          >
            <div>Exam · 考试科目</div>
            <div className="w-20 text-center md:w-28">Start · 开始</div>
            <div className="w-20 text-center md:w-28">Finish · 结束</div>
            <div className="w-16 text-right md:w-20">状态</div>
          </div>

          <div className={isWhite ? 'divide-y divide-slate-100' : 'divide-y divide-white/[0.06]'}>
            {board.papers.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm opacity-60">
                暂无考试科目，点击右上角「管理科目」添加
              </div>
            ) : (
              board.papers.map((paper) => {
                const sMin = parseMinutes(paper.startTime);
                const eMin = parseMinutes(paper.endTime);
                let status: 'upcoming' | 'running' | 'ended' = 'running';
                if (sMin !== null && eMin !== null) {
                  if (nowMinutes < sMin) status = 'upcoming';
                  else if (nowMinutes >= eMin) status = 'ended';
                  else status = 'running';
                }
                return (
                  <div
                    key={paper.id}
                    className={`grid grid-cols-[1fr_auto_auto_auto] items-center gap-4 px-5 py-4 md:px-7 md:py-5 ${
                      status === 'ended' ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      {editing ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            value={paper.name}
                            onChange={(e) => updatePaper(paper.id, { name: e.target.value })}
                            className={`min-w-[180px] flex-1 rounded-xl px-3 py-1.5 text-sm font-semibold outline-none ${
                              isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                            }`}
                            placeholder="考试名称"
                          />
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
                          <span className="truncate text-lg font-bold tracking-tight md:text-2xl">
                            {paper.name}
                          </span>
                          {board.showPaperCode && paper.paperCode && (
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-xs font-medium ${
                                isWhite ? 'bg-slate-100 text-slate-600' : 'bg-white/[0.08] text-slate-300'
                              }`}
                            >
                              {paper.paperCode}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="w-20 text-center md:w-28">
                      {editing ? (
                        <input
                          type="time"
                          value={paper.startTime}
                          onChange={(e) => updatePaper(paper.id, { startTime: e.target.value })}
                          className={`w-full rounded-xl px-2 py-1 text-center font-mono text-sm font-semibold outline-none ${
                            isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                          }`}
                        />
                      ) : (
                        <span className="font-mono text-xl font-bold tabular-nums md:text-3xl">
                          {paper.startTime}
                        </span>
                      )}
                    </div>

                    <div className="w-20 text-center md:w-28">
                      {editing ? (
                        <input
                          type="time"
                          value={paper.endTime}
                          onChange={(e) => updatePaper(paper.id, { endTime: e.target.value })}
                          className={`w-full rounded-xl px-2 py-1 text-center font-mono text-sm font-semibold outline-none ${
                            isWhite ? 'bg-slate-100 text-slate-900' : 'bg-white/[0.08] text-white'
                          }`}
                        />
                      ) : (
                        <span
                          className={`font-mono text-xl font-bold tabular-nums md:text-3xl ${
                            isWhite ? 'text-indigo-700' : 'text-indigo-300'
                          }`}
                        >
                          {paper.endTime}
                        </span>
                      )}
                    </div>

                    <div className="flex w-16 items-center justify-end gap-1.5 md:w-20">
                      {editing ? (
                        <button
                          type="button"
                          onClick={() => removePaper(paper.id)}
                          className="rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-400 hover:bg-rose-500/25"
                        >
                          删除
                        </button>
                      ) : (
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                            status === 'running'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : status === 'upcoming'
                                ? 'bg-amber-500/15 text-amber-400'
                                : isWhite
                                  ? 'bg-slate-200 text-slate-500'
                                  : 'bg-white/[0.08] text-slate-400'
                          }`}
                        >
                          {status === 'running' ? '进行中' : status === 'upcoming' ? '未开始' : '已结束'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Inline Add / Board Settings Drawer (only visible when editing) */}
        {editing && (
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

      {/* Subtle Footer */}
      <div
        className={`mt-6 text-center text-[11px] ${
          isWhite ? 'text-slate-400' : 'text-slate-500'
        }`}
      >
        Edexcel Exam Hall Board · 仅显示考试名称、开始/结束时间与当前实时时钟（无压迫倒计时）
      </div>
    </div>
  );
}
