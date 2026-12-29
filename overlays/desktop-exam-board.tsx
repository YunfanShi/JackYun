'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  ringtoneVolume: number; // 0.1 - 1.0, default 0.55 (clearly audible, not harsh)
  customRingtoneName: string;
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
const RINGTONE_DB_NAME = 'jackyun_exam_ringtone_db';
const RINGTONE_STORE = 'ringtones';
const RINGTONE_KEY = 'exam_end_bell';

const DURATION_PRESETS = [
  { label: '45m', min: 45 },
  { label: '1h', min: 60 },
  { label: '1h15', min: 75 },
  { label: '1h30', min: 90 },
  { label: '1h45', min: 105 },
  { label: '2h', min: 120 },
  { label: '2h30', min: 150 },
];

function openRingtoneDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(RINGTONE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RINGTONE_STORE)) {
        db.createObjectStore(RINGTONE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB error'));
  });
}

async function saveCustomRingtoneBlob(blob: Blob, name: string): Promise<void> {
  const db = await openRingtoneDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RINGTONE_STORE, 'readwrite');
    tx.objectStore(RINGTONE_STORE).put({ blob, name, updatedAt: Date.now() }, RINGTONE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save ringtone'));
  });
  db.close();
}

async function loadCustomRingtoneBlob(): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await openRingtoneDb();
    const res = await new Promise<{ blob: Blob; name: string } | null>((resolve, reject) => {
      const tx = db.transaction(RINGTONE_STORE, 'readonly');
      const req = tx.objectStore(RINGTONE_STORE).get(RINGTONE_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val && val.blob instanceof Blob) resolve({ blob: val.blob, name: String(val.name || '自定义铃声') });
        else resolve(null);
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

async function clearCustomRingtoneBlob(): Promise<void> {
  try {
    const db = await openRingtoneDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(RINGTONE_STORE, 'readwrite');
      tx.objectStore(RINGTONE_STORE).delete(RINGTONE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {}
}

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

let sharedAudioCtx: AudioContext | null = null;

function unlockAudioContext(): AudioContext | null {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/** Clear, pleasant school/exam-hall chime at moderate volume */
function playLoudBuiltInExamBell(volume = 0.55) {
  try {
    const ctx = unlockAudioContext();
    if (!ctx) return;
    const peakGain = Math.max(0.08, Math.min(0.7, volume * 0.65));
    const notes = [
      { freq: 880.0, offset: 0.0, dur: 0.36 },
      { freq: 1108.7, offset: 0.3, dur: 0.36 },
      { freq: 1318.5, offset: 0.6, dur: 0.68 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = n.freq;
      const t0 = ctx.currentTime + n.offset;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + n.dur + 0.02);
    }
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
    ringtoneVolume: 0.55,
    customRingtoneName: '',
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
      ringtoneVolume: typeof parsed.ringtoneVolume === 'number' && parsed.ringtoneVolume >= 0.1 && parsed.ringtoneVolume <= 1 ? parsed.ringtoneVolume : 0.55,
      customRingtoneName: typeof parsed.customRingtoneName === 'string' ? parsed.customRingtoneName : '',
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
  const [ringtoneDrawerOpen, setRingtoneDrawerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newStart, setNewStart] = useState(() => nowHHMM());
  const [newDuration, setNewDuration] = useState(90);
  const [abortHoldPct, setAbortHoldPct] = useState(0);
  const [customRingtoneUrl, setCustomRingtoneUrl] = useState<string>('');
  const [ringingPaper, setRingingPaper] = useState<{ id: string; name: string; endTime: string } | null>(null);
  const [testingSound, setTestingSound] = useState(false);

  const abortTimerRef = useRef<number | null>(null);
  const rungIdsRef = useRef<Set<string>>(new Set());
  const ringLoopTimerRef = useRef<number | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ringtoneInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Load saved custom ringtone blob from IndexedDB on mount
  useEffect(() => {
    let activeUrl = '';
    void (async () => {
      const saved = await loadCustomRingtoneBlob();
      if (saved?.blob) {
        activeUrl = URL.createObjectURL(saved.blob);
        setCustomRingtoneUrl(activeUrl);
        setBoard((prev) => (prev.customRingtoneName === saved.name ? prev : { ...prev, customRingtoneName: saved.name }));
      }
    })();
    return () => {
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, []);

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

  const stopAlarmAudio = useCallback(() => {
    if (ringLoopTimerRef.current !== null) {
      window.clearInterval(ringLoopTimerRef.current);
      ringLoopTimerRef.current = null;
    }
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
      } catch {}
    }
    try { window.speechSynthesis?.cancel(); } catch {}
    setTestingSound(false);
  }, []);

  useEffect(() => () => stopAlarmAudio(), [stopAlarmAudio]);

  const playAlarmOnce = useCallback((loopCustom: boolean) => {
    unlockAudioContext();
    const vol = Math.max(0.1, Math.min(1, board.ringtoneVolume ?? 0.55));
    if (customRingtoneUrl) {
      try {
        if (!audioElRef.current) {
          audioElRef.current = new Audio();
        }
        const audio = audioElRef.current;
        audio.src = customRingtoneUrl;
        audio.loop = loopCustom;
        audio.volume = vol;
        audio.currentTime = 0;
        void audio.play().catch(() => {
          playLoudBuiltInExamBell(vol);
        });
      } catch {
        playLoudBuiltInExamBell(vol);
      }
    } else {
      playLoudBuiltInExamBell(vol);
    }
  }, [customRingtoneUrl, board.ringtoneVolume]);

  const startContinuousAlarm = useCallback((paper: { id: string; name: string; endTime: string }) => {
    stopAlarmAudio();
    setRingingPaper(paper);
    if (!board.soundEnabled) return;
    const vol = Math.max(0.1, Math.min(1, board.ringtoneVolume ?? 0.55));
    playAlarmOnce(true);
    // For built-in chime (or fallback), repeat gently every 3.5 seconds until user dismisses
    if (!customRingtoneUrl) {
      ringLoopTimerRef.current = window.setInterval(() => {
        playLoudBuiltInExamBell(vol);
      }, 3500);
    }
    // Also attempt OS Notification if granted
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('考试时间到 · 请立即停笔！', {
          body: `${paper.name} 已于 ${paper.endTime} 结束`,
        });
      }
    } catch {}
  }, [board.soundEnabled, customRingtoneUrl, playAlarmOnce, stopAlarmAudio]);

  const dismissAlarmOverlay = useCallback(() => {
    stopAlarmAudio();
    setRingingPaper(null);
  }, [stopAlarmAudio]);

  const handleUploadRingtone = async (file: File | null) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      window.alert('音频文件请控制在 15 MB 以内');
      return;
    }
    try {
      await saveCustomRingtoneBlob(file, file.name);
      if (customRingtoneUrl) URL.revokeObjectURL(customRingtoneUrl);
      const nextUrl = URL.createObjectURL(file);
      setCustomRingtoneUrl(nextUrl);
      setBoard((prev) => ({ ...prev, customRingtoneName: file.name, soundEnabled: true }));
    } catch {
      window.alert('保存自定义铃声失败，请重试');
    }
  };

  const handleClearCustomRingtone = async () => {
    stopAlarmAudio();
    await clearCustomRingtoneBlob();
    if (customRingtoneUrl) URL.revokeObjectURL(customRingtoneUrl);
    setCustomRingtoneUrl('');
    setBoard((prev) => ({ ...prev, customRingtoneName: '' }));
  };

  const handleTestRingtone = () => {
    if (testingSound) {
      stopAlarmAudio();
      return;
    }
    unlockAudioContext();
    setTestingSound(true);
    playAlarmOnce(false);
    if (!customRingtoneUrl) {
      window.setTimeout(() => setTestingSound(false), 1400);
    } else if (audioElRef.current) {
      audioElRef.current.onended = () => setTestingSound(false);
    }
  };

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

  // Trigger unmissable full-screen alarm + continuous loud ringtone when any paper reaches Finish Time
  useEffect(() => {
    if (board.runMode === 'practice' && board.practicePaused) return;
    for (const ps of paperStates) {
      if (ps.status === 'ended' && !rungIdsRef.current.has(ps.paper.id) && ps.remainingMs > -15_000) {
        rungIdsRef.current.add(ps.paper.id);
        startContinuousAlarm({ id: ps.paper.id, name: ps.paper.name, endTime: ps.paper.endTime });
      }
    }
  }, [paperStates, board.runMode, board.practicePaused, startContinuousAlarm]);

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
    unlockAudioContext();
    const startedMs = Date.now();
    rungIdsRef.current.clear();
    dismissAlarmOverlay();
    setEditing(false);
    setRingtoneDrawerOpen(false);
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
    dismissAlarmOverlay();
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
    unlockAudioContext();
    setBoard((prev) => {
      if (!prev.practicePaused) {
        return { ...prev, practicePaused: true, practicePausedAtMs: Date.now() };
      }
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
    if (isMockStrict) return;
    unlockAudioContext();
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

  const [practiceFinishedSummary, setPracticeFinishedSummary] = useState<string>('');

  const finishPracticeEarly = () => {
    if (isMockStrict) return;
    const nowLabel = nowHHMM();
    const totalSavedMin = board.papers.reduce((acc, p) => {
      const [eh, em] = p.endTime.split(':').map(Number);
      const endMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), eh || 0, em || 0, 0).getTime();
      const diff = Math.max(0, Math.round((endMs - nowDate.getTime()) / 60000));
      return acc + diff;
    }, 0);
    // Mark papers finished without firing the time-up alarm
    for (const p of board.papers) rungIdsRef.current.add(p.id);
    dismissAlarmOverlay();
    setBoard((prev) => ({
      ...prev,
      practicePaused: false,
      practicePausedAtMs: null,
      papers: prev.papers.map((p) => ({
        ...p,
        endTime: nowLabel,
      })),
    }));
    setPracticeFinishedSummary(
      totalSavedMin > 0
        ? `已提前交卷结束（${nowLabel} · 提前 ${totalSavedMin} 分钟完成）`
        : `已结束本场练习（${nowLabel}）`,
    );
  };

  const startAllNowPractice = () => {
    if (isMockStrict) return;
    unlockAudioContext();
    const start = nowHHMM();
    rungIdsRef.current.clear();
    dismissAlarmOverlay();
    setPracticeFinishedSummary('');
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
      className={`relative flex min-h-[calc(100dvh-8.5rem)] w-full flex-col justify-between overflow-y-auto rounded-[24px] p-5 transition-colors duration-300 md:p-8 ${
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
      {/* Hidden Custom Ringtone File Picker */}
      <input
        ref={ringtoneInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac"
        className="hidden"
        onChange={(e) => {
          void handleUploadRingtone(e.target.files?.[0] || null);
          e.target.value = '';
        }}
      />

      {/* Practice Early Finish Banner */}
      {practiceFinishedSummary && !isMockStrict && (
        <div className="mx-auto mt-3 flex max-w-2xl items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-200">
          <span>✓ {practiceFinishedSummary}</span>
          <button
            type="button"
            onClick={() => setPracticeFinishedSummary('')}
            className="opacity-70 hover:opacity-100"
          >
            ×
          </button>
        </div>
      )}

      {/* UNMISSABLE Full-Board Crimson Alarm Overlay when an exam reaches Finish Time */}
      {ringingPaper && (
        <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-rose-950/92 p-6 text-center text-white backdrop-blur-xl">
          <div className="mb-6 flex h-24 w-24 animate-bounce items-center justify-center rounded-full bg-rose-500/30 ring-4 ring-rose-400">
            <span className="material-icons-round text-[52px] text-white">notifications_active</span>
          </div>
          <div className="text-sm font-bold tracking-[0.3em] text-rose-200 uppercase">
            TIME IS UP · 考试时间到
          </div>
          <h2 className="mt-3 text-4xl font-black tracking-tight md:text-6xl">
            请立即停笔！
          </h2>
          <p className="mt-4 text-lg font-semibold text-rose-100 md:text-2xl">
            {ringingPaper.name} · 已于 {ringingPaper.endTime} 结束
          </p>
          <p className="mt-2 text-xs text-rose-200/80">
            {board.customRingtoneName ? `正在循环播放自定义铃声：${board.customRingtoneName}` : '正在持续响铃提醒，点击下方按钮停止响铃'}
          </p>
          <button
            type="button"
            onClick={dismissAlarmOverlay}
            className="mt-8 rounded-full bg-white px-10 py-4 text-base font-extrabold text-rose-950 shadow-[0_20px_60px_rgba(0,0,0,0.5)] transition-transform hover:scale-105 active:scale-95"
          >
            停止响铃 · 确认停笔
          </button>
        </div>
      )}

      {/* Top Bar: Mode Switch + Strict Lock Banner + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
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
              <button
                type="button"
                onClick={finishPracticeEarly}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  isWhite
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
                }`}
              >
                提前交卷
              </button>
            </>
          )}

          {/* Ringtone Settings & Custom Upload Toggle */}
          <button
            type="button"
            onClick={() => {
              unlockAudioContext();
              setRingtoneDrawerOpen((v) => !v);
            }}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              ringtoneDrawerOpen
                ? 'bg-amber-500 text-black'
                : isWhite
                  ? 'bg-slate-200/80 text-slate-800 hover:bg-slate-300/80'
                  : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'
            }`}
          >
            <span className="material-icons-round text-[14px]">
              {board.soundEnabled ? 'notifications_active' : 'notifications_off'}
            </span>
            <span>{board.customRingtoneName ? '自定义铃声' : '铃声设置'}</span>
          </button>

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

      {/* Ringtone & Custom Audio Upload Panel */}
      {ringtoneDrawerOpen && (
        <div
          className={`mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[18px] px-4 py-3 text-xs ${
            isWhite ? 'bg-white ring-1 ring-slate-200' : 'bg-white/[0.06] ring-1 ring-white/[0.1]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 font-medium">
              <input
                type="checkbox"
                checked={board.soundEnabled}
                onChange={(e) => setBoard((p) => ({ ...p, soundEnabled: e.target.checked }))}
              />
              <span>到点循环响铃</span>
            </label>
            <label className="flex items-center gap-2 font-medium">
              <span>音量 {Math.round((board.ringtoneVolume ?? 0.55) * 100)}%</span>
              <input
                type="range"
                min={15}
                max={100}
                step={5}
                value={Math.round((board.ringtoneVolume ?? 0.55) * 100)}
                onChange={(e) => setBoard((p) => ({ ...p, ringtoneVolume: Number(e.target.value) / 100 }))}
                className="w-24 accent-indigo-500"
              />
            </label>
            <span className="opacity-70">
              当前铃声：{board.customRingtoneName ? `自定义 (${board.customRingtoneName})` : '内置轻柔考场提示铃'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleTestRingtone}
              className="rounded-full bg-indigo-500 px-3 py-1 font-semibold text-white hover:bg-indigo-400"
            >
              {testingSound ? '停止试听' : '试听铃声'}
            </button>
            <button
              type="button"
              onClick={() => ringtoneInputRef.current?.click()}
              className={`rounded-full px-3 py-1 font-semibold ${
                isWhite ? 'bg-slate-200 text-slate-900 hover:bg-slate-300' : 'bg-white/[0.12] text-white hover:bg-white/[0.2]'
              }`}
            >
              上传自定义音频 (MP3/WAV/M4A)
            </button>
            {board.customRingtoneName && (
              <button
                type="button"
                onClick={() => void handleClearCustomRingtone()}
                className="rounded-full bg-rose-500/15 px-3 py-1 font-medium text-rose-400 hover:bg-rose-500/25"
              >
                恢复默认铃声
              </button>
            )}
          </div>
        </div>
      )}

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
          {anyCritical && (
            <span className="animate-pulse rounded-full bg-rose-600 px-3 py-0.5 text-xs font-bold text-white">
              最后 5 分钟 · 准备停笔
            </span>
          )}
          {anyEnded && !anyCritical && (
            <span className="animate-pulse rounded-full bg-rose-600 px-3 py-0.5 text-xs font-bold text-white">
              时间到 · 请立即停笔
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
                          : 'bg-rose-950/30'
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
                          <span className="animate-pulse rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white shadow-[0_0_20px_rgba(225,29,72,0.5)]">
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
                      <div className={`mt-3 h-1.5 w-full overflow-hidden rounded-full ${isWhite ? 'bg-slate-200' : 'bg-white/[0.08]'}`}>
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
          ? 'STRICT MOCK MODE · 考场已锁定：不可暂停、不可改时、到点全屏强提醒并持续响铃（可在「铃声设置」上传自定义音频）'
          : 'Edexcel Exam Hall Board · 支持「模考模式（开考即锁死）」与「练习模式」· 点击「铃声设置」可试听或上传自定义铃声'}
      </div>
    </div>
  );
}
