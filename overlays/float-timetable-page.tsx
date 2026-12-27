'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isDesktopActivityKey,
  readAllDesktopLiveActivities,
  type StoredActivityRecord,
} from '@/lib/desktop-live-activities';
import { initializeRepository } from '@/lib/sync/repository';
import { useLanguage } from '@/components/language-provider';

type Lesson = {
  id: string;
  subject: string;
  startTime: string;
  endTime: string;
  room: string;
  teacher?: string;
  color?: string;
  category?: string;
  isOverridden?: boolean;
  changeKind?: string;
  changeLabel?: string;
  changeSummary?: string;
  originalSubject?: string;
  originalTeacher?: string;
  originalRoom?: string;
};

type Timetable = {
  dateYmd?: string;
  current: (Lesson & { remainingSec: number; remainingMin?: number; progress?: number }) | null;
  next: (Lesson & { untilSec: number; untilMin?: number }) | null;
  todayEntries: Lesson[];
  completedCount?: number;
  todayTotal?: number;
};

type Focus = {
  active: boolean;
  source: 'manual' | 'schedule' | 'idle';
  label: string;
  remainingSec: number | null;
};

type LanStatus = {
  running: boolean;
  pin?: string | null;
  peerCount?: number;
  neteaseBridge?: boolean;
  urls?: string[];
  music?: {
    source?: string;
    title: string;
    artist?: string;
    playing: boolean;
    positionSec: number;
  } | null;
};

type Stopwatch = {
  taskId?: string;
  taskTitle: string;
  courseName?: string;
  courseColor?: string;
  startedAtMs: number;
  accumulatedSec: number;
  paused: boolean;
  targetMinutes?: number;
};

type LyricLine = {
  timeSec: number;
  text: string;
  translation?: string;
};

type LyricsSnapshot = {
  active: boolean;
  running: boolean;
  playing: boolean;
  playbackRate?: number;
  source: string;
  player?: 'netease' | 'kugou' | string;
  provider?: string;
  synced?: boolean;
  syncedTimeline?: boolean;
  elapsedSec?: number;
  durationSec?: number;
  track: {
    songId?: string;
    title: string;
    artist?: string;
    album?: string;
  } | null;
  lines: LyricLine[];
  fetchedAtMs?: number;
};

type LiveAlert = {
  id: string;
  title: string;
  detail?: string;
  source: string;
  level: 'info' | 'warn' | 'urgent';
  badge?: string;
  icon?: string;
  path?: string;
  pinned?: boolean;
  isCustom?: boolean;
  createdAt?: string;
  expiresAt?: string | null;
};

type ExcludedAlertItem = {
  id: string;
  title: string;
  detail?: string;
  source?: string;
  badge?: string;
  excludedAt?: string;
};

type AlertsFeed = {
  alerts: LiveAlert[];
  urgentCount: number;
  warnCount: number;
  totalCount: number;
  customCount: number;
  dismissedCount: number;
  excludedCount?: number;
  excludedItems?: ExcludedAlertItem[];
  updatedAt: string;
};

type PlannerTask = {
  id: string;
  title: string;
  date?: string;
  scopeBucket?: 'today' | 'weekly' | 'inbox';
  priorityTier?: 'must' | 'should' | 'could';
  isUrgent?: boolean;
  category?: string;
  status: 'todo' | 'in_progress' | 'done' | 'cancelled';
  durationMinutes?: number;
  actualMinutes?: number;
  start?: string;
  endTime?: string;
  location?: string;
  reminderAt?: string;
  courseName?: string;
  courseColor?: string;
  subject?: string;
};

type ExamTrackItem = {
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
};

type TaskPlannerState = {
  date: string;
  todayTasks: PlannerTask[];
  backlogTasks: PlannerTask[];
  examTracks?: ExamTrackItem[];
};

type IslandActivity = {
  key: string;
  kind: 'task-timer' | 'tasks' | 'pomodoro' | 'whisper' | 'lan-drop' | 'focus' | 'ai' | 'cue-quiz' | 'lyrics' | 'alert' | 'custom';
  icon: string;
  label: string;
  title: string;
  subtitle?: string;
  clock?: string;
  progress?: number;
  accent: string;
  path: string;
  pulse?: boolean;
  waveform?: boolean;
  aiOrb?: boolean;
};

type CueQuizLiveMeta = {
  active: boolean;
  sessionMode?: string;
  batchNumber?: number;
  subjectName?: string;
  unit?: string;
  total?: number;
  remainingCount?: number;
  activeCodes?: string[];
  pendingPatchCount?: number;
  lastActivityText?: string;
  lastActivityAt?: number;
  updatedAt?: number;
  batchItems?: Array<{ code?: string; slot?: number; prompt?: string; ratedGrade?: number }>;
};

type LyricsPrefs = {
  showTranslation: boolean;
  viewMode: 'single' | 'tri' | 'scroll';
  fontSize: 'sm' | 'md' | 'lg';
  align: 'left' | 'center';
  accent: string;
  pillMarquee: boolean;
  pillShowTranslation: boolean;
  showNextLine: boolean;
  showProgress: boolean;
  offsetMs: number;
};

const DEFAULT_LYRICS_PREFS: LyricsPrefs = {
  showTranslation: true,
  viewMode: 'tri',
  fontSize: 'md',
  align: 'left',
  accent: '#f43f5e',
  pillMarquee: true,
  pillShowTranslation: true,
  showNextLine: true,
  showProgress: true,
  offsetMs: 0,
};

const LYRIC_ACCENTS = [
  { id: 'rose', label: '网易红', color: '#f43f5e' },
  { id: 'sky', label: '极光蓝', color: '#38bdf8' },
  { id: 'emerald', label: '翠玉绿', color: '#34d399' },
  { id: 'amber', label: '琥珀金', color: '#fbbf24' },
  { id: 'violet', label: '紫罗兰', color: '#a78bfa' },
  { id: 'white', label: '极简白', color: '#f8fafc' },
];

const WINDOW_ID = 'float-timetable';
const STOPWATCH_KEY = 'jackyun-tasks-active-focus-v1';
const LYRICS_ENABLED_KEY = 'jackyun_island_lyrics_enabled_v1';
const LYRICS_PREFS_KEY = 'jackyun_island_lyrics_prefs_v1';
const GHOST_MODE_KEY = 'jackyun_island_ghost_mode_v1';
const ISLAND_WIDGETS_KEY = 'jackyun_island_widgets_v1';

interface IslandWidgetPrefs {
  timetable: boolean;
  music: boolean;
  tasks: boolean;
  exam: boolean;
  focus: boolean;
  alerts: boolean;
  awake: boolean;
  clock: boolean;
}

const DEFAULT_WIDGET_PREFS: IslandWidgetPrefs = {
  timetable: true,
  music: true,
  tasks: true,
  exam: true,
  focus: true,
  alerts: true,
  awake: true,
  clock: false,
};

function readStoredWidgetPrefs(): IslandWidgetPrefs {
  try {
    const raw = localStorage.getItem(ISLAND_WIDGETS_KEY);
    if (!raw) return DEFAULT_WIDGET_PREFS;
    const p = JSON.parse(raw) as Partial<IslandWidgetPrefs>;
    return {
      timetable: typeof p.timetable === 'boolean' ? p.timetable : DEFAULT_WIDGET_PREFS.timetable,
      music: typeof p.music === 'boolean' ? p.music : DEFAULT_WIDGET_PREFS.music,
      tasks: typeof p.tasks === 'boolean' ? p.tasks : DEFAULT_WIDGET_PREFS.tasks,
      exam: typeof p.exam === 'boolean' ? p.exam : DEFAULT_WIDGET_PREFS.exam,
      focus: typeof p.focus === 'boolean' ? p.focus : DEFAULT_WIDGET_PREFS.focus,
      alerts: typeof p.alerts === 'boolean' ? p.alerts : DEFAULT_WIDGET_PREFS.alerts,
      awake: typeof p.awake === 'boolean' ? p.awake : DEFAULT_WIDGET_PREFS.awake,
      clock: typeof p.clock === 'boolean' ? p.clock : DEFAULT_WIDGET_PREFS.clock,
    };
  } catch {
    return DEFAULT_WIDGET_PREFS;
  }
}

// Dimensions include transparent outer padding (8px each side) so Apple-style soft shadows never clip.
const IDLE_WIDTH = 396;
const SPLIT_WIDTH = 560;
const SPLIT_LYRICS_WIDTH = 720;
const EXPANDED_WIDTH = 492;
const EXPANDED_LYRICS_WIDTH = 496;
const COLLAPSED_HEIGHT = 66;
const EXPANDED_TIMETABLE_HEIGHT = 400;
const EXPANDED_ACTIVITY_HEIGHT = 348;
const EXPANDED_ALERTS_HEIGHT = 440;
const EXPANDED_LYRICS_HEIGHT = 448;
const EXPANDED_LYRICS_SCROLL_HEIGHT = 492;
const EXPANDED_LYRICS_SETTINGS_HEIGHT = 556;

function readStoredLyricsPrefs(): LyricsPrefs {
  try {
    const raw = localStorage.getItem(LYRICS_PREFS_KEY);
    if (!raw) return DEFAULT_LYRICS_PREFS;
    const parsed = JSON.parse(raw) as Partial<LyricsPrefs>;
    return {
      showTranslation: typeof parsed.showTranslation === 'boolean' ? parsed.showTranslation : DEFAULT_LYRICS_PREFS.showTranslation,
      viewMode: parsed.viewMode === 'single' || parsed.viewMode === 'tri' || parsed.viewMode === 'scroll' ? parsed.viewMode : DEFAULT_LYRICS_PREFS.viewMode,
      fontSize: parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg' ? parsed.fontSize : DEFAULT_LYRICS_PREFS.fontSize,
      align: parsed.align === 'center' ? 'center' : 'left',
      accent: typeof parsed.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accent) ? parsed.accent : DEFAULT_LYRICS_PREFS.accent,
      pillMarquee: typeof parsed.pillMarquee === 'boolean' ? parsed.pillMarquee : DEFAULT_LYRICS_PREFS.pillMarquee,
      pillShowTranslation: typeof parsed.pillShowTranslation === 'boolean' ? parsed.pillShowTranslation : DEFAULT_LYRICS_PREFS.pillShowTranslation,
      showNextLine: typeof parsed.showNextLine === 'boolean' ? parsed.showNextLine : DEFAULT_LYRICS_PREFS.showNextLine,
      showProgress: typeof parsed.showProgress === 'boolean' ? parsed.showProgress : DEFAULT_LYRICS_PREFS.showProgress,
      offsetMs: typeof parsed.offsetMs === 'number' && Number.isFinite(parsed.offsetMs) ? Math.max(-2000, Math.min(2000, Math.round(parsed.offsetMs))) : 0,
    };
  } catch {
    return DEFAULT_LYRICS_PREFS;
  }
}

function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(s / 60);
  const hours = Math.floor(minutes / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return hours ? `${hours}:${two(minutes % 60)}:${two(s % 60)}` : `${two(minutes)}:${two(s % 60)}`;
}

function formatCompactRemaining(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h${rem}m` : `${h}h`;
}

function computeLessonProgress(lesson: Timetable['current'], liveRemainingSec: number): number {
  if (!lesson) return 0;
  const [sh, sm] = lesson.startTime.split(':').map(Number);
  const [eh, em] = lesson.endTime.split(':').map(Number);
  const totalSec = ((eh - sh) * 60 + (em - sm)) * 60;
  if (Number.isFinite(totalSec) && totalSec >= 60) {
    return Math.max(0, Math.min(1, 1 - liveRemainingSec / totalSec));
  }
  if (typeof lesson.progress === 'number' && Number.isFinite(lesson.progress)) {
    return Math.max(0, Math.min(1, lesson.progress));
  }
  return 0;
}

function getLessonChangeMeta(item: Lesson | null | undefined, en: boolean) {
  if (!item) return null;
  const hasChange = Boolean(item.isOverridden || item.changeKind || item.changeLabel || item.changeSummary);
  if (!hasChange) return null;
  const kind = String(item.changeKind || '').toLowerCase();
  if (kind === 'swap' || kind === 'subject') {
    return {
      kind: 'swap' as const,
      color: '#fbbf24',
      icon: 'swap_horiz',
      badge: item.changeLabel || (en ? 'Swapped' : '换课'),
      summary:
        item.changeSummary ||
        (item.originalSubject ? `${item.originalSubject} → ${item.subject}` : en ? 'Class swapped' : '本节已换课'),
    };
  }
  if (kind === 'teacher') {
    return {
      kind: 'teacher' as const,
      color: '#a78bfa',
      icon: 'person',
      badge: item.changeLabel || (en ? 'Sub Teacher' : '换老师'),
      summary:
        item.changeSummary ||
        (item.originalTeacher ? `${item.originalTeacher} → ${item.teacher || ''}` : en ? 'Teacher changed' : '授课老师已变更'),
    };
  }
  if (kind === 'room') {
    return {
      kind: 'room' as const,
      color: '#38bdf8',
      icon: 'meeting_room',
      badge: item.changeLabel || (en ? 'Room Change' : '换教室'),
      summary:
        item.changeSummary ||
        (item.originalRoom ? `${item.originalRoom} → ${item.room || ''}` : en ? 'Room changed' : '上课教室已变更'),
    };
  }
  return {
    kind: 'adjust' as const,
    color: '#f59e0b',
    icon: 'event_repeat',
    badge: item.changeLabel || (en ? 'Adjusted' : '调课'),
    summary: item.changeSummary || (en ? 'Schedule adjusted' : '本节课程已调整'),
  };
}

async function windowAction(action: Record<string, unknown>) {
  const response = await fetch('/__desktop/v1/windows', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: WINDOW_ID, ...action }),
  });
  if (!response.ok) throw new Error('Window action failed');
}

function makeIslandSurfaceStyle(accent?: string, expanded = false): React.CSSProperties {
  const glow = accent || '#38bdf8';
  return {
    background: expanded
      ? `radial-gradient(120% 60% at 50% 0%, ${glow}18 0%, rgba(16,16,20,0.97) 42%, #050507 100%)`
      : `linear-gradient(180deg, #131317 0%, #060608 55%, #000000 100%)`,
    boxShadow: expanded
      ? `inset 0 0.75px 0 rgba(255,255,255,0.26), inset 0 0 0 0.5px ${glow}2e, 0 0 0 0.5px rgba(255,255,255,0.14), 0 18px 40px -8px rgba(0,0,0,0.84)`
      : `inset 0 0.75px 0 rgba(255,255,255,0.26), inset 0 -0.5px 0 rgba(255,255,255,0.06), 0 0 0 0.5px ${glow}38, 0 12px 28px -6px rgba(0,0,0,0.8)`,
  };
}

function ProgressRing({
  progress,
  color,
  size = 22,
  stroke = 2.4,
  children,
}: {
  progress: number;
  color: string;
  size?: number;
  stroke?: number;
  children?: React.ReactNode;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const dashOffset = circumference * (1 - clamped);
  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.32,0.72,0,1)' }}
        />
      </svg>
      {children && <span className="absolute inset-0 grid place-items-center">{children}</span>}
    </span>
  );
}

function WaveformBars({ color }: { color: string }) {
  return (
    <span aria-hidden="true" className="inline-flex h-3.5 items-center gap-[2.5px] px-0.5">
      {[0, 140, 280, 420].map((delay, idx) => (
        <span
          key={idx}
          className="jy-wave-bar h-[13px] w-[2.5px] rounded-full"
          style={{
            backgroundColor: color,
            animationDelay: `${delay}ms`,
          }}
        />
      ))}
    </span>
  );
}

function LyricMarquee({
  text,
  enabled,
  className = 'text-[12.5px] font-medium text-white/95',
  style,
}: {
  text: string;
  enabled: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const boxRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setOverflowPx(0);
      return;
    }
    const measure = () => {
      const box = boxRef.current;
      const inner = textRef.current;
      if (!box || !inner) return;
      const boxW = box.getBoundingClientRect().width;
      const textW = Math.max(inner.scrollWidth, inner.getBoundingClientRect().width);
      const diff = Math.ceil(textW - boxW);
      setOverflowPx(diff > 4 ? diff + 16 : 0);
    };
    measure();
    const rafId = window.requestAnimationFrame(measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) {
      if (boxRef.current) ro.observe(boxRef.current);
      if (textRef.current) ro.observe(textRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [text, enabled]);

  const shouldScroll = enabled && overflowPx > 0;
  // Fast enough to finish scrolling within a typical 3–6s lyric line
  const durationSec = Math.max(2.8, Math.min(11, overflowPx / 46 + 1.5));

  return (
    <span
      ref={boxRef}
      title={text}
      style={{
        ...style,
        ...(shouldScroll
          ? {
              WebkitMaskImage: 'linear-gradient(to right, #000 0%, #000 88%, transparent 100%)',
              maskImage: 'linear-gradient(to right, #000 0%, #000 88%, transparent 100%)',
            }
          : {}),
      }}
      className={`relative block min-w-0 w-full overflow-hidden whitespace-nowrap ${className}`}
    >
      <span
        ref={textRef}
        key={shouldScroll ? `${text}-${overflowPx}` : 'static'}
        className={
          !enabled
            ? 'block truncate'
            : shouldScroll
              ? 'jy-lyric-marquee inline-block whitespace-nowrap'
              : 'inline-block whitespace-nowrap'
        }
        style={
          shouldScroll
            ? ({ '--jy-marquee-shift': `-${overflowPx}px`, animationDuration: `${durationSec.toFixed(1)}s` } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </span>
  );
}

export default function FloatTimetablePage() {
  const { lang } = useLanguage();
  const en = lang === 'en';
  const [timetable, setTimetable] = useState<Timetable | null>(null);
  const [timetableFetchedAt, setTimetableFetchedAt] = useState(() => Date.now());
  const [ghostMode, setGhostMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(GHOST_MODE_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [ghostFaded, setGhostFaded] = useState(false);
  const [ghostOptionHeld, setGhostOptionHeld] = useState(false);

  const toggleGhostMode = useCallback((next?: boolean) => {
    setGhostMode((prev) => {
      const val = typeof next === 'boolean' ? next : !prev;
      try { localStorage.setItem(GHOST_MODE_KEY, val ? '1' : '0'); } catch { /* ignore */ }
      void windowAction({ action: 'ghost', enabled: val }).catch(() => {});
      if (!val) {
        setGhostFaded(false);
        setGhostOptionHeld(false);
      }
      return val;
    });
  }, []);

  useEffect(() => {
    const win = window as unknown as { __jackyunGhostState?: (s: { ghost?: boolean; faded?: boolean; optionHeld?: boolean }) => void };
    win.__jackyunGhostState = (s) => {
      if (typeof s?.ghost === 'boolean') {
        setGhostMode(s.ghost);
        try { localStorage.setItem(GHOST_MODE_KEY, s.ghost ? '1' : '0'); } catch { /* ignore */ }
      }
      setGhostFaded(Boolean(s?.faded));
      setGhostOptionHeld(Boolean(s?.optionHeld));
    };
    void windowAction({ action: 'ghost', enabled: ghostMode }).catch(() => {});
    return () => {
      delete win.__jackyunGhostState;
    };
  }, []);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [focusFetchedAt, setFocusFetchedAt] = useState(() => Date.now());
  const [cueQuizLive, setCueQuizLive] = useState<CueQuizLiveMeta | null>(null);
  const lastCueQuizJsonRef = useRef('');
  const [lan, setLan] = useState<LanStatus | null>(null);
  const [stopwatch, setStopwatch] = useState<Stopwatch | null>(null);
  const [liveActivities, setLiveActivities] = useState<StoredActivityRecord[]>([]);
  const [selectedActivityKey, setSelectedActivityKey] = useState<string>('');
  const [powerActive, setPowerActive] = useState(false);
  const [dockBusy, setDockBusy] = useState<string>('');
  const [now, setNow] = useState(() => Date.now());
  const [expandedView, setExpandedView] = useState<'none' | 'timetable' | 'activity' | 'alerts' | 'tasks' | 'exams' | 'tools'>('none');
  const [examCarouselTick, setExamCarouselTick] = useState(0);
  const [examBumpBusyId, setExamBumpBusyId] = useState('');
  const [tasksState, setTasksState] = useState<TaskPlannerState | null>(null);
  const [taskDraftTitle, setTaskDraftTitle] = useState('');
  const [taskBusy, setTaskBusy] = useState(false);
  const [alertsFeed, setAlertsFeed] = useState<AlertsFeed | null>(null);
  const [alertDraftTitle, setAlertDraftTitle] = useState('');
  const [alertDraftLevel, setAlertDraftLevel] = useState<'info' | 'warn' | 'urgent'>('info');
  const [alertDraftPinned, setAlertDraftPinned] = useState(false);
  const [alertBusy, setAlertBusy] = useState(false);
  const [showExcludedAlerts, setShowExcludedAlerts] = useState(false);
  const [islandHovered, setIslandHovered] = useState(false);
  const [carouselTick, setCarouselTick] = useState(0);
  const [pinnedKind, setPinnedKind] = useState('');
  const [mutedKinds, setMutedKinds] = useState<string[]>([]);
  const [widgetPrefs, setWidgetPrefs] = useState<IslandWidgetPrefs>(DEFAULT_WIDGET_PREFS);
  const [activityPrefsReady, setActivityPrefsReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        setPinnedKind(localStorage.getItem('jy_island_pinned_kind') || '');
        const value: unknown = JSON.parse(localStorage.getItem('jy_island_muted_kinds') || '[]');
        if (Array.isArray(value)) setMutedKinds(value.filter((item): item is string => typeof item === 'string'));
        setWidgetPrefs(readStoredWidgetPrefs());
      } catch { /* Preference storage may be unavailable. */ }
      setActivityPrefsReady(true);
    });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!activityPrefsReady) return;
    try {
      localStorage.setItem('jy_island_pinned_kind', pinnedKind);
      localStorage.setItem('jy_island_muted_kinds', JSON.stringify(mutedKinds));
      localStorage.setItem(ISLAND_WIDGETS_KEY, JSON.stringify(widgetPrefs));
    } catch { /* Preference storage may be unavailable. */ }
  }, [activityPrefsReady, pinnedKind, mutedKinds, widgetPrefs]);
  const toggleWidgetPref = useCallback((key: keyof IslandWidgetPrefs) => {
    setWidgetPrefs((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const [taskCarouselTick, setTaskCarouselTick] = useState(0);
  const [alertCarouselTick, setAlertCarouselTick] = useState(0);
  const [lessonInfoTick, setLessonInfoTick] = useState(0);
  const activeCarouselKindRef = useRef<IslandActivity['kind'] | null>(null);
  const [flashAlertUntilMs, setFlashAlertUntilMs] = useState(0);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const alertsInitializedRef = useRef(false);
  const [windowError, setWindowError] = useState('');
  const [copiedPin, setCopiedPin] = useState(false);
  const [stoppingFocus, setStoppingFocus] = useState(false);
  const [confirmingBaselineId, setConfirmingBaselineId] = useState('');
  const [lyricsEnabled, setLyricsEnabled] = useState(true);
  const [lyricsPrefs, setLyricsPrefs] = useState<LyricsPrefs>(DEFAULT_LYRICS_PREFS);
  const [lyricsSettingsOpen, setLyricsSettingsOpen] = useState(false);
  const [lyrics, setLyrics] = useState<LyricsSnapshot | null>(null);
  const [lyricsFetchedAt, setLyricsFetchedAt] = useState(() => Date.now());
  const [lyricsTickNow, setLyricsTickNow] = useState(() => Date.now());
  const [lyricsCmdBusy, setLyricsCmdBusy] = useState('');
  const [lanBridgeBusy, setLanBridgeBusy] = useState(false);
  const [lyricsPausedAt, setLyricsPausedAt] = useState<number | null>(null);
  const [lyricsHiddenByPause, setLyricsHiddenByPause] = useState(false);
  const [musicToast, setMusicToast] = useState<{ icon: string; text: string; at: number } | null>(null);
  const prevMusicMetaRef = useRef<{ key: string; playing: boolean; elapsedSec: number; at: number } | null>(null);

  const lastTimetableJsonRef = useRef('');
  const lastFocusJsonRef = useRef('');
  const lastLanJsonRef = useRef('');
  const lastAlertsJsonRef = useRef('');
  const lastTasksJsonRef = useRef('');
  const triggerTasksPollRef = useRef<(() => void) | null>(null);
  const lastLyricsJsonRef = useRef('');
  const triggerLyricsPollRef = useRef<(() => void) | null>(null);
  const activeLyricRowRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    const roots = [document.documentElement, document.body];
    const previous = roots.map((el) => el.getAttribute('style'));
    for (const el of roots) {
      el.style.setProperty('background', 'transparent', 'important');
      el.style.overflow = 'hidden';
      el.style.margin = '0';
      el.style.padding = '0';
    }

    function readStopwatch() {
      try {
        const value: unknown = JSON.parse(localStorage.getItem(STOPWATCH_KEY) ?? 'null');
        if (
          value &&
          typeof value === 'object' &&
          'taskTitle' in value &&
          typeof value.taskTitle === 'string' &&
          'startedAtMs' in value &&
          typeof value.startedAtMs === 'number' &&
          Number.isFinite(value.startedAtMs) &&
          'accumulatedSec' in value &&
          typeof value.accumulatedSec === 'number' &&
          Number.isFinite(value.accumulatedSec) &&
          'paused' in value &&
          typeof value.paused === 'boolean'
        ) {
          const rec = value as Record<string, unknown>;
          setStopwatch({
            taskId: typeof rec.taskId === 'string' ? rec.taskId : undefined,
            taskTitle: value.taskTitle,
            courseName: typeof rec.courseName === 'string' ? rec.courseName : undefined,
            courseColor: typeof rec.courseColor === 'string' ? rec.courseColor : undefined,
            startedAtMs: value.startedAtMs,
            accumulatedSec: value.accumulatedSec,
            paused: value.paused,
            targetMinutes: typeof rec.targetMinutes === 'number' ? rec.targetMinutes : undefined,
          });
        } else {
          setStopwatch(null);
        }
      } catch {
        setStopwatch(null);
      }
      setNow(Date.now());
    }

    function refreshActivities() {
      setLiveActivities(readAllDesktopLiveActivities(Date.now()));
    }

    function readLyricsPreference() {
      try {
        setLyricsEnabled(localStorage.getItem(LYRICS_ENABLED_KEY) !== 'false');
      } catch {
        setLyricsEnabled(true);
      }
      setLyricsPrefs(readStoredLyricsPrefs());
    }

    function onStorage(event: StorageEvent) {
      if (event.key === STOPWATCH_KEY || event.key === null) readStopwatch();
      if (event.key === LYRICS_ENABLED_KEY || event.key === LYRICS_PREFS_KEY || event.key === null) readLyricsPreference();
      if (isDesktopActivityKey(event.key)) refreshActivities();
    }

    readLyricsPreference();

    let disposed = false;
    void initializeRepository(null)
      .then(() => {
        if (disposed) return;
        readStopwatch();
        refreshActivities();
      })
      .catch(() => {
        if (!disposed) setWindowError(en ? 'Could not read local island state.' : '无法读取本机灵动岛状态。');
      });

    function onVisibilityChange() {
      if (document.hidden) return;
      setNow(Date.now());
      refreshActivities();
    }
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const ticker = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    const expiryCheck = window.setInterval(() => {
      if (!document.hidden) refreshActivities();
    }, 15_000);
    return () => {
      disposed = true;
      window.clearInterval(expiryCheck);
      roots.forEach((el, i) => {
        const style = previous[i];
        if (style === null) el.removeAttribute('style');
        else el.setAttribute('style', style);
      });
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(ticker);
    };
  }, [en]);

  // Adaptive decoupled polling: focus 2.5s, timetable 5s, lan 5s, alerts 5s (throttled to 15s when hidden)
  useEffect(() => {
    const controller = new AbortController();
    const timers: Partial<Record<'timetable' | 'focus' | 'lan' | 'alerts' | 'tasks' | 'cueQuiz', ReturnType<typeof setTimeout>>> = {};

    async function fetchJson(path: string, init?: RequestInit) {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
      const response = await fetch(path, { cache: 'no-store', signal, ...init });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }

    async function pollTimetable() {
      try {
        const data = await fetchJson('/__desktop/v1/timetable');
        if (controller.signal.aborted) return;
        const live: Timetable | null = data.result?.live ?? null;
        const serialized = JSON.stringify(live);
        if (serialized !== lastTimetableJsonRef.current) {
          lastTimetableJsonRef.current = serialized;
          setTimetableFetchedAt(Date.now());
          setTimetable(live);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timers.timetable = setTimeout(() => void pollTimetable(), document.hidden ? 15_000 : 5000);
        }
      }
    }

    async function pollFocus() {
      try {
        const data = await fetchJson('/__desktop/v1/focus');
        if (controller.signal.aborted) return;
        const nextFocus: Focus | null = data.result?.status ?? null;
        if (typeof data.result?.status?.powerActive === 'boolean') {
          setPowerActive(data.result.status.powerActive);
        }
        const serialized = JSON.stringify(nextFocus);
        setFocusFetchedAt(Date.now());
        if (serialized !== lastFocusJsonRef.current) {
          lastFocusJsonRef.current = serialized;
          setFocus(nextFocus);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timers.focus = setTimeout(() => void pollFocus(), document.hidden ? 15_000 : 2500);
        }
      }
    }

    async function pollLan() {
      try {
        const data = await fetchJson('/__desktop/v1/lan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'status' }),
        });
        if (controller.signal.aborted) return;
        const nextLan: LanStatus | null = data.result ?? null;
        const serialized = JSON.stringify(nextLan);
        if (serialized !== lastLanJsonRef.current) {
          lastLanJsonRef.current = serialized;
          setLan(nextLan);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timers.lan = setTimeout(() => void pollLan(), document.hidden ? 15_000 : 5000);
        }
      }
    }

    if (!alertsInitializedRef.current && typeof window !== 'undefined') {
      try {
        const rawSeen = window.localStorage.getItem('jy_island_seen_alerts_v1');
        if (rawSeen) {
          const parsed = JSON.parse(rawSeen);
          if (Array.isArray(parsed)) {
            seenAlertIdsRef.current = new Set(parsed.filter((v): v is string => typeof v === 'string').slice(-300));
          }
        }
      } catch {
        // Ignore storage read errors.
      }
    }

    async function pollAlerts() {
      try {
        const data = await fetchJson('/__desktop/v1/alerts');
        if (controller.signal.aborted) return;
        const nextAlerts: AlertsFeed | null = data.result ?? null;
        const nextList = nextAlerts?.alerts ?? [];
        const hadStoredSeen = seenAlertIdsRef.current.size > 0;
        let discoveredNew = false;
        for (const item of nextList) {
          if (!seenAlertIdsRef.current.has(item.id)) {
            seenAlertIdsRef.current.add(item.id);
            if (alertsInitializedRef.current || hadStoredSeen) {
              discoveredNew = true;
            }
          }
        }
        alertsInitializedRef.current = true;
        if (discoveredNew) {
          setFlashAlertUntilMs(Date.now() + 14_000);
        }
        if (typeof window !== 'undefined' && seenAlertIdsRef.current.size > 0) {
          try {
            window.localStorage.setItem(
              'jy_island_seen_alerts_v1',
              JSON.stringify(Array.from(seenAlertIdsRef.current).slice(-300)),
            );
          } catch {
            // Ignore storage write errors.
          }
        }
        const serialized = JSON.stringify({
          alerts: nextAlerts?.alerts ?? null,
          excludedCount: nextAlerts?.excludedCount ?? 0,
          dismissedCount: nextAlerts?.dismissedCount ?? 0,
        });
        if (serialized !== lastAlertsJsonRef.current) {
          lastAlertsJsonRef.current = serialized;
          setAlertsFeed(nextAlerts);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timers.alerts = setTimeout(() => void pollAlerts(), document.hidden ? 15_000 : 5000);
        }
      }
    }

    async function pollTasks() {
      try {
        const data = await fetchJson('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'task-reminder-state' }),
        });
        if (controller.signal.aborted) return;
        const result = data.result;
        const nextTasks: TaskPlannerState | null = result ? {
          date: result.date,
          todayTasks: result.todayTasks ?? [],
          backlogTasks: result.backlogTasks ?? [],
          examTracks: Array.isArray(result.examTracks) ? result.examTracks : [],
        } : null;
        const serialized = JSON.stringify(nextTasks);
        if (serialized !== lastTasksJsonRef.current) {
          lastTasksJsonRef.current = serialized;
          setTasksState(nextTasks);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timers.tasks = setTimeout(() => void pollTasks(), document.hidden ? 15_000 : 5000);
        }
      }
    }

    async function pollCueQuiz() {
      try {
        const data = await fetchJson('/__desktop/v1/companion/cue-quiz/live');
        if (controller.signal.aborted) return;
        const meta: CueQuizLiveMeta | null = data?.sessionMeta ?? null;
        const serialized = JSON.stringify(meta);
        if (serialized !== lastCueQuizJsonRef.current) {
          lastCueQuizJsonRef.current = serialized;
          setCueQuizLive(meta);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timers.cueQuiz = setTimeout(() => void pollCueQuiz(), document.hidden ? 15_000 : 2500);
        }
      }
    }

    triggerTasksPollRef.current = () => {
      if (controller.signal.aborted) return;
      if (timers.tasks) clearTimeout(timers.tasks);
      void pollTasks();
    };

    function onVisibilityChange() {
      if (document.hidden || controller.signal.aborted) return;
      if (timers.timetable) clearTimeout(timers.timetable);
      if (timers.focus) clearTimeout(timers.focus);
      if (timers.lan) clearTimeout(timers.lan);
      if (timers.alerts) clearTimeout(timers.alerts);
      if (timers.tasks) clearTimeout(timers.tasks);
      if (timers.cueQuiz) clearTimeout(timers.cueQuiz);
      void pollTimetable();
      void pollFocus();
      void pollLan();
      void pollAlerts();
      void pollTasks();
      void pollCueQuiz();
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    void pollTimetable();
    void pollFocus();
    void pollLan();
    void pollAlerts();
    void pollTasks();
    void pollCueQuiz();

    return () => {
      controller.abort();
      triggerTasksPollRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (timers.timetable) clearTimeout(timers.timetable);
      if (timers.focus) clearTimeout(timers.focus);
      if (timers.lan) clearTimeout(timers.lan);
      if (timers.alerts) clearTimeout(timers.alerts);
      if (timers.tasks) clearTimeout(timers.tasks);
      if (timers.cueQuiz) clearTimeout(timers.cueQuiz);
    };
  }, []);

  // Toggleable NetEase Cloud Music lyrics polling (stops completely when turned off)
  useEffect(() => {
    if (!lyricsEnabled) {
      lastLyricsJsonRef.current = '';
      setLyrics(null);
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function pollLyrics() {
      try {
        const reqStartedAt = Date.now();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
        const response = await fetch('/__desktop/v1/lyrics', { cache: 'no-store', signal });
        if (!response.ok || controller.signal.aborted) return;
        const data = await response.json();
        const nextLyrics: LyricsSnapshot | null = data.result ?? null;
        const respEndedAt = Date.now();
        const fetchedTs = Math.round((reqStartedAt + respEndedAt) / 2);
        setLyricsFetchedAt(fetchedTs);
        setLyricsTickNow(respEndedAt);
        const serialized = JSON.stringify(nextLyrics);
        if (serialized !== lastLyricsJsonRef.current) {
          lastLyricsJsonRef.current = serialized;
          setLyrics(nextLyrics);
        }
      } catch {
        // Keep last good state.
      } finally {
        if (!controller.signal.aborted) {
          timer = setTimeout(() => void pollLyrics(), document.hidden ? 15_000 : 2000);
        }
      }
    }

    function triggerNow() {
      if (controller.signal.aborted) return;
      if (timer) clearTimeout(timer);
      void pollLyrics();
    }

    triggerLyricsPollRef.current = triggerNow;

    function onVis() {
      if (document.hidden || controller.signal.aborted) return;
      triggerNow();
    }

    document.addEventListener('visibilitychange', onVis);
    void pollLyrics();
    return () => {
      controller.abort();
      triggerLyricsPollRef.current = null;
      document.removeEventListener('visibilitychange', onVis);
      if (timer) clearTimeout(timer);
    };
  }, [lyricsEnabled]);

  // Smooth elapsed ticker ONLY when synced lyrics are actively playing and visible
  useEffect(() => {
    if (!lyricsEnabled || !lyrics?.active || !lyrics.playing || !lyrics.syncedTimeline) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setLyricsTickNow(Date.now());
    }, 160);
    return () => window.clearInterval(id);
  }, [lyricsEnabled, lyrics?.active, lyrics?.playing, lyrics?.syncedTimeline]);

  // Refresh macOS Keep Awake status when expanded
  useEffect(() => {
    if (expandedView === 'none') return;
    let alive = true;
    void fetch('/__desktop/v1/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && typeof data?.powerActive === 'boolean') {
          setPowerActive(data.powerActive);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [expandedView]);

  const current = timetable?.current ?? null;
  const next = timetable?.next ?? null;
  const lesson = current ?? next;
  const lessonColor = lesson?.color || '#38bdf8';
  const lessonChange = useMemo(() => getLessonChangeMeta(lesson, en), [lesson, en]);

  const liveCurrentRemainingSec = useMemo(() => {
    if (!current) return 0;
    const endMatch = String(current.endTime || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (endMatch) {
      const target = new Date(now);
      target.setHours(Number(endMatch[1]), Number(endMatch[2]), Number(endMatch[3] || 0), 0);
      return Math.max(0, Math.ceil((target.getTime() - now) / 1000));
    }
    const elapsedSinceFetch = Math.floor(Math.max(0, now - timetableFetchedAt) / 1000);
    return Math.max(0, current.remainingSec - elapsedSinceFetch);
  }, [current, now, timetableFetchedAt]);

  const liveNextUntilSec = useMemo(() => {
    if (!next) return 0;
    const startMatch = String(next.startTime || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (startMatch) {
      const target = new Date(now);
      target.setHours(Number(startMatch[1]), Number(startMatch[2]), Number(startMatch[3] || 0), 0);
      return Math.max(0, Math.ceil((target.getTime() - now) / 1000));
    }
    const elapsedSinceFetch = Math.floor(Math.max(0, now - timetableFetchedAt) / 1000);
    return Math.max(0, next.untilSec - elapsedSinceFetch);
  }, [next, now, timetableFetchedAt]);

  const liveFocusRemainingSec = useMemo(() => {
    if (!focus?.active || focus.remainingSec === null || focus.remainingSec === undefined) return null;
    const elapsedSinceFetch = Math.floor(Math.max(0, now - focusFetchedAt) / 1000);
    return Math.max(0, focus.remainingSec - elapsedSinceFetch);
  }, [focus, now, focusFetchedAt]);

  const lessonProgress = useMemo(
    () => computeLessonProgress(current, liveCurrentRemainingSec),
    [current, liveCurrentRemainingSec],
  );

  const nowHHMM = useMemo(() => {
    const d = new Date(now);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }, [now]);

  // Pause auto-hide after 5 seconds + detect track switch / play / pause / seek actions
  useEffect(() => {
    if (!lyricsEnabled || !lyrics?.active || !lyrics.track) {
      setLyricsPausedAt(null);
      setLyricsHiddenByPause(false);
      prevMusicMetaRef.current = null;
      return;
    }
    const nowTs = Date.now();
    const trackKey = `${lyrics.track.songId || ''}::${lyrics.track.title}::${lyrics.track.artist || ''}`;
    const curElapsed = Number.isFinite(lyrics.elapsedSec) ? Number(lyrics.elapsedSec) : 0;
    const prev = prevMusicMetaRef.current;
    const effectivelyPlaying = Boolean(lyrics.playing);

    if (prev) {
      if (prev.key !== trackKey) {
        const artistSuffix = lyrics.track.artist ? ` · ${lyrics.track.artist}` : '';
        setMusicToast({
          icon: 'skip_next',
          text: `${en ? 'Now Playing' : '切歌'} · ${lyrics.track.title}${artistSuffix}`,
          at: nowTs,
        });
        setLyricsPausedAt(effectivelyPlaying ? null : nowTs);
        setLyricsHiddenByPause(false);
      } else if (prev.playing !== effectivelyPlaying) {
        setMusicToast({
          icon: effectivelyPlaying ? 'play_arrow' : 'pause',
          text: effectivelyPlaying
            ? (en ? 'Resumed' : '继续播放')
            : (en ? 'Paused · Hiding in 5s' : '已暂停 · 5秒后收起'),
          at: nowTs,
        });
      } else if (lyrics.syncedTimeline && prev.playing && effectivelyPlaying) {
        const expected = prev.elapsedSec + Math.max(0, (nowTs - prev.at) / 1000) * (lyrics.playbackRate || 1);
        const jump = curElapsed - expected;
        if (Math.abs(jump) > 3.2) {
          setMusicToast({
            icon: jump > 0 ? 'fast_forward' : 'fast_rewind',
            text: `${jump > 0 ? (en ? 'Seeked to' : '快进至') : (en ? 'Rewound to' : '回退至')} ${formatTime(curElapsed)}`,
            at: nowTs,
          });
        }
      }
    }
    prevMusicMetaRef.current = { key: trackKey, playing: effectivelyPlaying, elapsedSec: curElapsed, at: nowTs };

    if (effectivelyPlaying) {
      setLyricsPausedAt(null);
      setLyricsHiddenByPause(false);
    } else {
      setLyricsPausedAt((existing) => existing ?? nowTs);
    }
  }, [lyricsEnabled, lyrics?.active, lyrics?.playing, lyrics?.track?.songId, lyrics?.track?.title, lyrics?.track?.artist, lyrics?.elapsedSec, lyrics?.durationSec, lyrics?.syncedTimeline, lyrics?.playbackRate, en]);

  // Hide lyrics pill 5 seconds after pausing (keeps open only if user is actively viewing expanded lyrics)
  useEffect(() => {
    if (!lyricsEnabled || !lyrics?.active || !lyrics.track) {
      setLyricsHiddenByPause(false);
      return;
    }
    if (lyrics.playing) {
      setLyricsHiddenByPause(false);
      return;
    }
    if (lyricsPausedAt === null) {
      setLyricsPausedAt(Date.now());
      return;
    }
    const remaining = Math.max(0, 5000 - (Date.now() - lyricsPausedAt));
    if (remaining === 0) {
      setLyricsHiddenByPause(true);
      return;
    }
    const id = window.setTimeout(() => setLyricsHiddenByPause(true), remaining);
    return () => window.clearTimeout(id);
  }, [lyricsPausedAt, lyricsEnabled, lyrics?.active, lyrics?.playing, lyrics?.track]);

  // Auto-clear ephemeral music action toast after 2.6s
  useEffect(() => {
    if (!musicToast) return;
    const id = window.setTimeout(() => setMusicToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [musicToast]);

  const liveLyrics = useMemo(() => {
    if (!lyricsEnabled || !lyrics?.active || !lyrics.track) return null;
    const baseElapsed = Number.isFinite(lyrics.elapsedSec) ? Number(lyrics.elapsedSec) : 0;
    const rate = lyrics.playing
      ? (Number.isFinite(lyrics.playbackRate) && Number(lyrics.playbackRate) > 0 ? Number(lyrics.playbackRate) : 1)
      : 0;
    const deltaSec =
      lyrics.playing && lyrics.syncedTimeline
        ? Math.max(0, (lyricsTickNow - lyricsFetchedAt) / 1000) * rate
        : 0;
    const rawElapsed = Math.max(0, baseElapsed + deltaSec + lyricsPrefs.offsetMs / 1000);
    const elapsedSec = lyrics.durationSec && lyrics.durationSec > 0
      ? (lyrics.playing && rawElapsed > lyrics.durationSec
          ? rawElapsed % lyrics.durationSec
          : Math.min(lyrics.durationSec, rawElapsed))
      : rawElapsed;
    const lines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
    let activeIdx = -1;
    if (lyrics.syncedTimeline && lines.length > 0) {
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].timeSec <= elapsedSec + 0.15) activeIdx = i;
        else break;
      }
    } else if (lines.length > 0) {
      activeIdx = 0;
    }
    const prevLine = activeIdx > 0 ? lines[activeIdx - 1] : null;
    const currentLine = activeIdx >= 0 ? lines[activeIdx] : null;
    const nextLine = activeIdx + 1 < lines.length ? lines[activeIdx + 1] : null;
    const nextNextLine = activeIdx + 2 < lines.length ? lines[activeIdx + 2] : null;
    return { elapsedSec, activeIdx, prevLine, currentLine, nextLine, nextNextLine, lines };
  }, [lyricsEnabled, lyrics, lyricsTickNow, lyricsFetchedAt, lyricsPrefs.offsetMs]);

  // Auto-center active line in full scrollable lyrics mode
  useEffect(() => {
    if (expandedView !== 'activity' || lyricsPrefs.viewMode !== 'scroll') return;
    activeLyricRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [expandedView, lyricsPrefs.viewMode, liveLyrics?.activeIdx]);

  const hasActiveSchedule = Boolean(lesson);
  const isNewAlertFlashing = flashAlertUntilMs > now;

  const surfaceAlerts = useMemo(
    () =>
      (alertsFeed?.alerts ?? []).filter(
        (a) => a.level === 'urgent' || a.level === 'warn' || a.pinned || a.isCustom,
      ),
    [alertsFeed?.alerts],
  );
  // Display actionable alerts throughout the day, including during a lesson.
  const shouldSurfaceAlerts = surfaceAlerts.length > 0;

  const reminderTasks = useMemo(() => {
    const seen = new Set<string>();
    const raw = [...(tasksState?.todayTasks ?? []), ...(tasksState?.backlogTasks ?? [])].filter(task => {
      if (task.status === 'done' || task.status === 'cancelled' || seen.has(task.id)) return false;
      seen.add(task.id);
      return true;
    });
    // Merge repetitive per-subject CUE review / class note tasks in the Floating Island carousel
    const out: PlannerTask[] = [];
    const cueGroup: PlannerTask[] = [];
    const noteGroup: PlannerTask[] = [];
    for (const task of raw) {
      if (/到期\s*CUE|错题闭卷复习|CUE\s*复习/i.test(task.title)) {
        cueGroup.push(task);
      } else if (/课堂笔记整理|提炼\s*CUE/i.test(task.title)) {
        noteGroup.push(task);
      } else {
        out.push(task);
      }
    }
    if (cueGroup.length > 1) {
      const subjects = Array.from(new Set(cueGroup.map(t => t.courseName || t.subject || t.title.split('·')[0].trim()).filter(Boolean)));
      out.push({
        ...cueGroup[0],
        title: en
          ? `Due CUE Review (${subjects.slice(0, 3).join(', ')})`
          : `到期 CUE 复习（${subjects.slice(0, 3).join('、')}${subjects.length > 3 ? ` 等${subjects.length}科` : ''}）`,
        courseName: subjects.slice(0, 3).join(' / '),
        durationMinutes: Math.min(60, cueGroup.reduce((s, t) => s + (t.durationMinutes || 20), 0)),
      });
    } else if (cueGroup.length === 1) {
      out.push(cueGroup[0]);
    }
    if (noteGroup.length > 1) {
      const subjects = Array.from(new Set(noteGroup.map(t => t.courseName || t.subject || t.title.split('·')[0].trim()).filter(Boolean)));
      out.push({
        ...noteGroup[0],
        title: en
          ? `Class Notes & CUE (${subjects.slice(0, 3).join(', ')})`
          : `课堂笔记 & 提炼 CUE（${subjects.slice(0, 3).join('、')}）`,
        courseName: subjects.slice(0, 3).join(' / '),
      });
    } else if (noteGroup.length === 1) {
      out.push(noteGroup[0]);
    }
    return out;
  }, [tasksState, en]);

  // Build ordered list of ALL concurrent live activities for multi-activity carousel switching.
  const allActivities: IslandActivity[] = useMemo(() => {
    const list: IslandActivity[] = [];

    const alertIdx = surfaceAlerts.length > 1 ? alertCarouselTick % surfaceAlerts.length : 0;
    const topAlert = shouldSurfaceAlerts ? (surfaceAlerts[alertIdx] ?? surfaceAlerts[0] ?? null) : null;
    const alertActivity: IslandActivity | null = topAlert
      ? {
          key: 'live-alerts',
          kind: 'alert',
          icon: topAlert.icon || (topAlert.level === 'urgent' ? 'notifications_active' : 'campaign'),
          label: topAlert.source || (en ? 'Alert' : '实时提醒'),
          title: topAlert.title,
          subtitle:
            topAlert.detail ||
            (surfaceAlerts.length > 1
              ? en
                ? `${alertIdx + 1}/${surfaceAlerts.length} alerts`
                : `第 ${alertIdx + 1}/${surfaceAlerts.length} 条提醒`
              : undefined),
          clock:
            topAlert.badge ||
            (surfaceAlerts.length > 1 ? `${alertIdx + 1}/${surfaceAlerts.length}` : undefined),
          accent: topAlert.level === 'urgent' ? '#fb7185' : topAlert.level === 'warn' ? '#fbbf24' : '#38bdf8',
          path: '',
          pulse: topAlert.level === 'urgent' || isNewAlertFlashing,
        }
      : null;

    if (alertActivity && topAlert && (isNewAlertFlashing || topAlert.level === 'urgent' || topAlert.pinned)) {
      list.push(alertActivity);
    }

    if (stopwatch && !stopwatch.paused) {
      const elapsed = stopwatch.accumulatedSec + Math.max(0, now - stopwatch.startedAtMs) / 1000;
      const targetSec = Math.max(60, (stopwatch.targetMinutes || 25) * 60);
      list.push({
        key: 'task-timer',
        kind: 'task-timer',
        icon: 'timer',
        label: en ? 'Task Timer' : '任务计时',
        title: stopwatch.taskTitle,
        subtitle: stopwatch.courseName,
        clock: formatTime(elapsed),
        progress: Math.min(1, elapsed / targetSec),
        accent: stopwatch.courseColor || '#34d399',
        path: '/study/tasks',
        pulse: true,
      });
    }

    // Companion ChatGPT CUE Feynman Review Live Activity (Apple Dynamic Island parity)
    if (cueQuizLive?.active && (!cueQuizLive.updatedAt || now - cueQuizLive.updatedAt < 2 * 60 * 60_000)) {
      const items = Array.isArray(cueQuizLive.batchItems) ? cueQuizLive.batchItems : [];
      const total = items.length || Number(cueQuizLive.total || 0);
      const rated = items.filter((it) => Number(it.ratedGrade || 0) >= 1 && Number(it.ratedGrade || 0) <= 4).length;
      const activeCodes = Array.isArray(cueQuizLive.activeCodes) ? cueQuizLive.activeCodes : [];
      const pendingPatches = Number(cueQuizLive.pendingPatchCount || 0);
      const freshEvent = Boolean(cueQuizLive.lastActivityText && cueQuizLive.lastActivityAt && now - cueQuizLive.lastActivityAt < 18_000);
      const activeCard = activeCodes.length > 0
        ? items.find((it) => activeCodes.includes(String(it.code || '').toUpperCase()))
        : items.find((it) => !(Number(it.ratedGrade || 0) >= 1));
      const titleText = pendingPatches > 0
        ? (en ? `${pendingPatches} CUE edit proposal(s) awaiting confirmation` : `AI 建议修改 ${pendingPatches} 张 CUE · 待确认`)
        : freshEvent
          ? String(cueQuizLive.lastActivityText)
          : activeCodes.length > 0
            ? (en ? `Reviewing ${activeCodes.slice(0, 3).join(' · ')}` : `正在刷 ${activeCodes.slice(0, 3).join(' · ')}`)
            : (cueQuizLive.subjectName || (en ? 'CUE Feynman Review' : 'CUE 费曼复习'));
      const subText = activeCard?.prompt
        ? `${activeCard.code || ''} ${activeCard.prompt}`.trim()
        : (cueQuizLive.subjectName || (en ? 'ChatGPT Companion Active' : 'ChatGPT 分屏联动中'));
      list.push({
        key: 'companion-cue-quiz',
        kind: 'cue-quiz',
        icon: pendingPatches > 0 ? 'edit_note' : 'psychology',
        label: pendingPatches > 0 ? (en ? 'CUE Edit' : 'CUE 修订') : (en ? 'CUE Live' : 'CUE 复习'),
        title: titleText,
        subtitle: subText,
        clock: total > 0 ? `${rated}/${total}` : undefined,
        progress: total > 0 ? Math.min(1, rated / total) : undefined,
        accent: pendingPatches > 0 ? '#f59e0b' : (total > 0 && rated >= total ? '#34d399' : '#818cf8'),
        path: '/review',
        aiOrb: pendingPatches === 0,
        pulse: pendingPatches > 0 || freshEvent,
      });
    }

    const showLyricsItem = Boolean(lyricsEnabled && lyrics?.active && lyrics.track && (!lyricsHiddenByPause || expandedView === 'activity'));
    if (showLyricsItem && lyrics?.track) {
      const trackLabel = lyrics.track.artist
        ? `${lyrics.track.title} · ${lyrics.track.artist}`
        : lyrics.track.title;
      const baseLine = liveLyrics?.currentLine?.text || trackLabel;
      const displayLine = musicToast ? musicToast.text : baseLine;
      const progress =
        lyricsPrefs.showProgress && lyrics.syncedTimeline && lyrics.durationSec && lyrics.durationSec > 0 && liveLyrics
          ? Math.max(0, Math.min(1, liveLyrics.elapsedSec / lyrics.durationSec))
          : undefined;
      list.push({
        key: 'netease-lyrics',
        kind: 'lyrics',
        icon: musicToast ? musicToast.icon : (lyrics.playing ? 'music_note' : 'pause'),
        label: lyrics.playing
          ? (lyrics.player === 'kugou' ? (en ? 'Kugou' : '酷狗') : (en ? 'NetEase' : '网易云'))
          : (en ? 'Paused' : '已暂停'),
        title: displayLine,
        subtitle: trackLabel,
        clock:
          lyricsPrefs.showProgress && lyrics.syncedTimeline && liveLyrics && lyrics.durationSec
            ? formatTime(liveLyrics.elapsedSec)
            : undefined,
        progress,
        accent: lyricsPrefs.accent || '#f43f5e',
        path: '',
        waveform: Boolean(lyrics.playing && !musicToast),
        pulse: !lyrics.playing,
      });
    }

    if (alertActivity && topAlert && !(isNewAlertFlashing || topAlert.level === 'urgent' || topAlert.pinned)) {
      list.push(alertActivity);
    }

    for (const ext of liveActivities) {
      const isWhisper = ext.source === 'whisper';
      const isDrop = ext.source === 'lan-drop';
      const isPomo = ext.source === 'pomodoro';
      const isAi = ext.source === 'ai';
      list.push({
        key: ext.id,
        kind: isWhisper ? 'whisper' : isDrop ? 'lan-drop' : isPomo ? 'pomodoro' : isAi ? 'ai' : 'custom',
        icon: ext.icon || (isWhisper ? 'graphic_eq' : isDrop ? 'wifi_tethering' : isPomo ? 'timer' : isAi ? 'auto_awesome' : 'bolt'),
        label: isWhisper
          ? 'Whisper'
          : isDrop
            ? (en ? 'LocalDrop' : '局域网快传')
            : isPomo
              ? (en ? 'Pomodoro' : '番茄钟')
              : isAi
                ? (en ? 'AI' : 'AI 助手')
                : (en ? 'Plugin' : '扩展工具'),
        title: ext.label,
        subtitle: ext.subtitle,
        clock: ext.pct === undefined ? undefined : `${Math.round(ext.pct)}%`,
        progress: ext.pct === undefined ? undefined : ext.pct / 100,
        accent: ext.accent || (isWhisper ? '#fbbf24' : isDrop ? '#38bdf8' : isPomo ? '#fb7185' : isAi ? '#60a5fa' : '#a78bfa'),
        path: ext.path || '',
        waveform: isWhisper,
        aiOrb: isAi,
        pulse: !isWhisper && !isAi,
      });
    }

    if (lan?.running && (lan.music?.playing || (lan.peerCount ?? 0) > 0)) {
      const playingMusic = lan.music?.playing;
      list.push({
        key: 'lan-sync',
        kind: 'lan-drop',
        icon: playingMusic ? 'graphic_eq' : 'wifi_tethering',
        label: playingMusic ? (en ? 'LAN Sync' : '同步音频') : 'LocalDrop',
        title: playingMusic
          ? lan.music!.title
          : en
            ? `${lan.peerCount} device(s) connected`
            : `已连接 ${lan.peerCount} 台设备`,
        subtitle: lan.pin ? `PIN ${lan.pin}` : undefined,
        accent: '#38bdf8',
        path: '/settings?section=about',
        waveform: Boolean(playingMusic),
        pulse: !playingMusic,
      });
    }

    if (focus?.active && focus.source === 'manual' && !stopwatch) {
      list.push({
        key: 'focus-manual',
        kind: 'focus',
        icon: 'shield',
        label: en ? 'Focus' : '专注',
        title: focus.label || (en ? 'Focus Active' : '深度专注中'),
        clock: liveFocusRemainingSec === null ? undefined : formatTime(liveFocusRemainingSec),
        accent: '#818cf8',
        path: '/focus',
        pulse: true,
      });
    }

    const pendingTodayTasks = (tasksState?.todayTasks ?? []).filter(t => t.status !== 'done' && t.status !== 'cancelled');
    if (reminderTasks.length > 0) {
      const taskIdx = taskCarouselTick % reminderTasks.length;
      const curTask = reminderTasks[taskIdx];
      const isBacklog = curTask.date && tasksState?.date && curTask.date < tasksState.date;
      const totalToday = (tasksState?.todayTasks ?? []).filter((t) => t.status !== 'cancelled').length;
      const doneToday = Math.max(0, totalToday - pendingTodayTasks.length);
      list.push({
        key: 'today-tasks',
        kind: 'tasks',
        icon: curTask.isUrgent ? 'priority_high' : 'check_circle_outline',
        label: isBacklog ? (en ? 'Overdue Task' : '积压任务') : (en ? 'Today’s Tasks' : '今日待办'),
        title: curTask.title,
        subtitle: curTask.courseName || (curTask.durationMinutes ? `${curTask.durationMinutes}m` : undefined),
        clock: isBacklog ? (curTask.date ?? undefined) : `${doneToday}/${totalToday}`,
        progress: isBacklog ? undefined : (totalToday > 0 ? doneToday / totalToday : 0),
        accent: curTask.isUrgent ? '#fb7185' : '#34d399',
        path: '/study/tasks',
        pulse: Boolean(curTask.isUrgent),
      });
    }

    return list;
  }, [surfaceAlerts, shouldSurfaceAlerts, alertCarouselTick, taskCarouselTick, reminderTasks, isNewAlertFlashing, stopwatch, now, cueQuizLive, lyricsEnabled, lyrics, lyricsHiddenByPause, expandedView, liveLyrics, lyricsPrefs, musicToast, liveActivities, lan, focus, liveFocusRemainingSec, tasksState, en]);

  const visibleActivities = allActivities.filter(item => !mutedKinds.includes(item.kind));
  const canCarousel = expandedView === 'none' && !islandHovered && !selectedActivityKey && !visibleActivities.some(item => item.kind === pinnedKind) && (visibleActivities.length > 1 || reminderTasks.length > 1 || (visibleActivities.some(item => item.kind === 'alert') && surfaceAlerts.length > 1));
  useEffect(() => {
    if (!canCarousel) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      if (reminderTasks.length > 1) setTaskCarouselTick(prev => prev + 1);
      if (activeCarouselKindRef.current === 'alert') setAlertCarouselTick(prev => prev + 1);
      setCarouselTick((prev) => prev + 1);
    }, 7000);
    return () => window.clearInterval(id);
  }, [canCarousel, reminderTasks.length]);

  const active: IslandActivity | null = useMemo(() => {
    if (visibleActivities.length === 0) return null;
    if (isNewAlertFlashing) {
      const alertAct = visibleActivities.find((a) => a.key === 'live-alerts');
      if (alertAct) return alertAct;
    }
    const pinned = visibleActivities.find(item => item.kind === pinnedKind);
    if (pinned && !selectedActivityKey) return pinned;
    if (selectedActivityKey) {
      const found = visibleActivities.find((a) => a.key === selectedActivityKey);
      if (found) return found;
    }
    if (visibleActivities.length > 1) {
      return visibleActivities[carouselTick % visibleActivities.length];
    }
    return visibleActivities[0];
  }, [visibleActivities, selectedActivityKey, carouselTick, isNewAlertFlashing, pinnedKind]);

  activeCarouselKindRef.current = active?.kind ?? null;

  useEffect(() => {
    if (expandedView === 'none') setSelectedActivityKey('');
  }, [expandedView]);

  const extraActivityCount = Math.max(0, visibleActivities.length - 1);

  useEffect(() => {
    if (!active && expandedView === 'activity') {
      setExpandedView('none');
    }
  }, [active, expandedView]);

  const expanded = expandedView !== 'none';
  const isLyricsExpanded = expandedView === 'activity' && active?.kind === 'lyrics';
  const isAlertsExpanded = expandedView === 'alerts' || (expandedView === 'activity' && active?.kind === 'alert');

  // ==================== MULTI-SLOT MODULAR ISLAND (ClassIsland × boring.notch) ====================
  // Music, Timetable, Tasks/Timer, Focus, Alerts, Keep-Awake, and Clock each own a dedicated capsule
  // so they never fight over a single slot!
  const musicSlot = widgetPrefs.music
    ? (visibleActivities.find((a) => a.kind === 'lyrics') ?? null)
    : null;
  const taskSlot = widgetPrefs.tasks
    ? (visibleActivities.find((a) => a.kind === 'task-timer') ?? visibleActivities.find((a) => a.kind === 'tasks') ?? null)
    : null;
  const focusSlot = widgetPrefs.focus
    ? (visibleActivities.find((a) => a.kind === 'focus') ?? null)
    : null;
  const extraSlot =
    visibleActivities.find(
      (a) => a.kind === 'pomodoro' || a.kind === 'ai' || a.kind === 'whisper' || a.kind === 'lan-drop' || a.kind === 'custom',
    ) ?? null;
  const upcomingExams = useMemo(() => {
    const raw = tasksState?.examTracks ?? [];
    return raw.filter((e) => {
      const safeTime = /^\d{2}:\d{2}$/.test(e.examTime) ? e.examTime : '09:00';
      const ts = new Date(`${e.examDate}T${safeTime}:00`).getTime();
      return Number.isFinite(ts) && ts > now - 3600_000;
    });
  }, [tasksState?.examTracks, now]);

  useEffect(() => {
    if (expandedView !== 'none' || islandHovered || upcomingExams.length <= 1) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setExamCarouselTick((prev) => prev + 1);
    }, 5500);
    return () => window.clearInterval(id);
  }, [expandedView, islandHovered, upcomingExams.length]);

  const activeExam = upcomingExams.length > 0 ? upcomingExams[examCarouselTick % upcomingExams.length] : null;
  const showExamSlot = widgetPrefs.exam && Boolean(activeExam);

  const formatIslandExamCd = (exam: ExamTrackItem) => {
    const safeTime = /^\d{2}:\d{2}$/.test(exam.examTime) ? exam.examTime : '09:00';
    const targetMs = new Date(`${exam.examDate}T${safeTime}:00`).getTime();
    const diffMs = Math.max(0, targetMs - now);
    const totalSec = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const two = (n: number) => String(n).padStart(2, '0');
    const compact = days >= 2 ? (en ? `${days}d` : `${days}天`) : `${two(days * 24 + hours)}:${two(mins)}:${two(secs)}`;
    const sub = days >= 2
      ? (en ? `${hours}h left` : `剩${hours}时`)
      : (en ? 'Left' : '倒计时');
    return { days, urgent: days <= 7, compact, sub, targetMs };
  };

  const handleBumpIslandExamPaper = useCallback(async (examId: string, delta = 1) => {
    if (examBumpBusyId) return;
    setExamBumpBusyId(examId);
    try {
      await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'exam-track-bump-papers', id: examId, delta }),
      });
      triggerTasksPollRef.current?.();
    } catch {
      // ignore
    } finally {
      setExamBumpBusyId('');
    }
  }, [examBumpBusyId]);

  const showTimetableSlot = widgetPrefs.timetable && hasActiveSchedule;
  const showAlertsChip = widgetPrefs.alerts && (alertsFeed?.totalCount ?? 0) > 0;
  const showAwakeChip = widgetPrefs.awake && powerActive;
  const showClockChip = widgetPrefs.clock;

  const activeSlotCount =
    (musicSlot ? 1 : 0) +
    (showTimetableSlot ? 1 : 0) +
    (taskSlot ? 1 : 0) +
    (showExamSlot ? 1 : 0) +
    (focusSlot ? 1 : 0) +
    (extraSlot ? 1 : 0) +
    (showAlertsChip ? 1 : 0) +
    (showAwakeChip ? 1 : 0) +
    (showClockChip ? 1 : 0);
  const hasMultiSlotLayout = activeSlotCount > 0 && (
    Boolean(musicSlot) ||
    Boolean(taskSlot) ||
    showExamSlot ||
    Boolean(focusSlot) ||
    Boolean(extraSlot) ||
    showAwakeChip ||
    showClockChip ||
    (showAlertsChip && showTimetableSlot)
  );

  const isLyricsPill = !expanded && Boolean(musicSlot);
  const pillTranslationText =
    isLyricsPill && !musicToast && lyricsPrefs.showTranslation && lyricsPrefs.pillShowTranslation && liveLyrics?.currentLine?.translation
      ? liveLyrics.currentLine.translation
      : '';
  const pillNextLineText =
    isLyricsPill && !musicToast && lyricsPrefs.showNextLine && liveLyrics?.nextLine?.text
      ? liveLyrics.nextLine.text
      : '';
  const pillExtraLines = (pillTranslationText ? 1 : 0) + (pillNextLineText ? 1 : 0);
  const isRichMusicCapsule = isLyricsPill && pillExtraLines > 0;
  const pillInnerHeight =
    !isRichMusicCapsule
      ? 50
      : pillExtraLines === 1
        ? (lyricsPrefs.fontSize === 'lg' ? 68 : 62)
        : (lyricsPrefs.fontSize === 'lg' ? 84 : 76);
  const estimateIslandTextWidth = (text: string | undefined | null, fontSize: number): number => {
    if (!text) return 0;
    let px = 0;
    for (const ch of text) {
      px += /[　-鿿豈-﫿＀-￯]/.test(ch) ? fontSize * 1.06 : fontSize * 0.62;
    }
    return Math.ceil(px);
  };
  const lessonMetaSlides = useMemo(() => {
    if (!lesson) return [] as Array<{ key: string; tag: string; text: string; color: string }>;
    const slides: Array<{ key: string; tag: string; text: string; color: string }> = [];
    if (lessonChange) {
      slides.push({
        key: 'change',
        tag: lessonChange.badge,
        text: lessonChange.summary,
        color: lessonChange.color,
      });
    }
    if (lesson.room) {
      slides.push({
        key: 'room',
        tag: en ? 'Room' : '教室',
        text: lesson.room,
        color: lessonColor,
      });
    }
    if (lesson.teacher) {
      slides.push({
        key: 'teacher',
        tag: en ? 'Teacher' : '老师',
        text: lesson.teacher,
        color: 'rgba(255,255,255,0.88)',
      });
    }
    if (current && next) {
      slides.push({
        key: 'next',
        tag: en ? 'Next' : '下节',
        text: `${next.subject}${next.room ? ` · ${next.room}` : ''}`,
        color: 'rgba(255,255,255,0.78)',
      });
    } else if (lesson.startTime && lesson.endTime) {
      slides.push({
        key: 'time',
        tag: en ? 'Time' : '时段',
        text: `${lesson.startTime}–${lesson.endTime}`,
        color: slides.length === 0 ? lessonColor : 'rgba(255,255,255,0.72)',
      });
    }
    if (slides.length === 0) {
      slides.push({
        key: 'status',
        tag: current ? (en ? 'Now' : '当前') : (en ? 'Next' : '下节'),
        text: `${lesson.startTime}–${lesson.endTime}`,
        color: lessonColor,
      });
    }
    return slides;
  }, [lesson, lessonChange, current, next, lessonColor, en]);

  useEffect(() => {
    setLessonInfoTick(0);
  }, [lesson?.id, lesson?.subject, lesson?.room, lesson?.teacher]);

  useEffect(() => {
    if (expandedView !== 'none' || islandHovered || lessonMetaSlides.length <= 1) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setLessonInfoTick((prev) => prev + 1);
    }, 4500);
    return () => window.clearInterval(id);
  }, [expandedView, islandHovered, lessonMetaSlides.length]);

  const activeLessonSlide = lessonMetaSlides.length > 0
    ? lessonMetaSlides[lessonInfoTick % lessonMetaSlides.length]
    : null;

  const compactMultiMode = (musicSlot ? 1 : 0) + (showTimetableSlot ? 1 : 0) + (taskSlot ? 1 : 0) >= 3;
  const detachedTimetableWidth = (() => {
    if (!lesson) return 208;
    const titlePx = estimateIslandTextWidth(lesson.subject, 12.5) + (lessonChange ? estimateIslandTextWidth(lessonChange.badge, 9.5) + 18 : 0);
    const maxSlideTextPx = lessonMetaSlides.reduce(
      (acc, slide) => Math.max(acc, estimateIslandTextWidth(slide.tag, 9.5) + estimateIslandTextWidth(slide.text, 10.5) + 16),
      0,
    );
    const clockText = current ? '00:00' : (next?.startTime ?? '');
    const rightColPx = clockText ? Math.max(48, estimateIslandTextWidth(clockText, 13.5) + 12) : 0;
    const maxW = compactMultiMode ? 284 : 376;
    return Math.min(maxW, Math.max(228, Math.max(titlePx, maxSlideTextPx) + rightColPx + 66));
  })();
  const musicSlotWidth = (() => {
    if (!musicSlot) return 0;
    const soloMusic = !showTimetableSlot && !taskSlot && !focusSlot && !extraSlot;
    if (soloMusic) return isRichMusicCapsule ? 460 : 400;
    if (compactMultiMode) return isRichMusicCapsule ? 320 : 284;
    return isRichMusicCapsule ? 410 : 340;
  })();
  const activeReminderTask = reminderTasks.length > 0 ? reminderTasks[taskCarouselTick % reminderTasks.length] : null;
  const nextReminderTask = reminderTasks.length > 1 ? reminderTasks[(taskCarouselTick + 1) % reminderTasks.length] : null;
  const taskSlotWidth = (() => {
    if (!taskSlot) return 0;
    const titlePx = estimateIslandTextWidth(taskSlot.title, 12);
    const clockPx = taskSlot.clock ? estimateIslandTextWidth(taskSlot.clock, 11.5) + 14 : 0;
    const extraBtnPx = taskSlot.kind === 'tasks' && activeReminderTask ? 28 : 0;
    const maxW = compactMultiMode ? 256 : (isRichMusicCapsule ? 330 : 300);
    const minW = isRichMusicCapsule ? 236 : 196;
    return Math.min(maxW, Math.max(minW, titlePx + clockPx + extraBtnPx + 84));
  })();
  const examSlotWidth = (() => {
    if (!showExamSlot || !activeExam) return 0;
    const titlePx = estimateIslandTextWidth(activeExam.title, 12);
    const cd = formatIslandExamCd(activeExam);
    const rightPx = Math.max(40, estimateIslandTextWidth(cd.compact, 13) + 10);
    const maxW = compactMultiMode ? 220 : 256;
    return Math.min(maxW, Math.max(182, titlePx + rightPx + 58));
  })();
  const focusSlotWidth = focusSlot ? (focusSlot.clock ? 128 : 96) : 0;
  const extraSlotWidth = extraSlot ? 172 : 0;
  const alertsChipWidth = showAlertsChip ? (isNewAlertFlashing ? 82 : 60) : 0;
  const awakeChipWidth = showAwakeChip ? 44 : 0;
  const clockChipWidth = showClockChip ? 102 : 0;

  const idlePillWidth = (() => {
    if (!lesson) return IDLE_WIDTH;
    const titlePx = estimateIslandTextWidth(lesson.subject, 12.5);
    const badgePx = lessonChange ? estimateIslandTextWidth(lessonChange.badge, 10) + 20 : 0;
    const clockPx = estimateIslandTextWidth(current ? '00:00' : (next?.startTime ?? ''), 12.5) + 20;
    return Math.min(580, Math.max(IDLE_WIDTH, titlePx + badgePx + clockPx + 128));
  })();
  const multiSlotTotalWidth = (() => {
    const widths = [
      musicSlotWidth,
      showTimetableSlot ? detachedTimetableWidth : 0,
      taskSlotWidth,
      examSlotWidth,
      focusSlotWidth,
      extraSlotWidth,
      alertsChipWidth,
      awakeChipWidth,
      clockChipWidth,
    ].filter((w) => w > 0);
    if (widths.length === 0) return idlePillWidth;
    const sum = widths.reduce((acc, w) => acc + w, 0) + Math.max(0, widths.length - 1) * 7 + 16;
    return Math.min(1340, Math.max(260, sum));
  })();

  const width = expanded
    ? (isLyricsExpanded ? EXPANDED_LYRICS_WIDTH : EXPANDED_WIDTH)
    : hasMultiSlotLayout
      ? multiSlotTotalWidth
      : idlePillWidth;
  const height =
    expandedView === 'timetable'
      ? EXPANDED_TIMETABLE_HEIGHT
      : expandedView === 'tasks'
        ? 448
        : expandedView === 'exams'
          ? 448
          : expandedView === 'tools'
          ? 512
          : isAlertsExpanded
            ? EXPANDED_ALERTS_HEIGHT
            : isLyricsExpanded
              ? (lyricsSettingsOpen
                  ? EXPANDED_LYRICS_SETTINGS_HEIGHT
                  : lyricsPrefs.viewMode === 'scroll'
                    ? EXPANDED_LYRICS_SCROLL_HEIGHT
                    : EXPANDED_LYRICS_HEIGHT)
              : expandedView === 'activity'
                ? EXPANDED_ACTIVITY_HEIGHT
                : pillInnerHeight + 16;

  const resizeSeqRef = useRef(0);
  useEffect(() => {
    let alive = true;
    const seq = ++resizeSeqRef.current;
    const targetW = Math.round(width);
    const targetH = Math.round(height);

    const sendResize = async () => {
      if (!alive || seq !== resizeSeqRef.current) return;
      try {
        await windowAction({ action: 'resize', width: targetW, height: targetH });
      } catch {
        if (alive && seq === resizeSeqRef.current) {
          setWindowError(en ? 'Could not resize the island.' : '无法调整灵动岛尺寸。');
        }
      }
    };

    // Debounce 40ms so rapid hydration renders (396 -> 660) never race out of order
    const debounceId = window.setTimeout(() => {
      void sendResize();
    }, 40);

    // Self-heal if native window width/height still mismatches after 420ms
    const verifyId = window.setTimeout(() => {
      if (!alive || seq !== resizeSeqRef.current) return;
      if (Math.abs(window.innerWidth - targetW) > 6 || Math.abs(window.innerHeight - targetH) > 6) {
        void sendResize();
      }
    }, 420);

    return () => {
      alive = false;
      window.clearTimeout(debounceId);
      window.clearTimeout(verifyId);
    };
  }, [width, height, en]);

  async function act(action: Record<string, unknown>) {
    try {
      setWindowError('');
      await windowAction(action);
      if (action.action === 'focus-main') setExpandedView('none');
    } catch {
      setWindowError(en ? 'Could not open workspace.' : '无法打开工作台。');
    }
  }

  const openQuickPreset = useCallback(async (preset: 'ai-quick' | 'pomodoro' | 'focus-guard' | 'keep-awake' | 'guide' | 'ai-studio') => {
    setDockBusy(preset);
    try {
      await fetch('/__desktop/v1/windows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open', preset }),
      });
      setExpandedView('none');
    } catch {
      setWindowError(en ? 'Could not open floating tool.' : '无法打开悬浮工具窗。');
    } finally {
      setDockBusy('');
    }
  }, [en]);

  const openPluginWindow = useCallback(async (pluginId: string, title: string, width = 520, height = 560) => {
    setDockBusy(`plugin:${pluginId}`);
    try {
      await fetch('/__desktop/v1/windows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open-plugin', pluginId, title, width, height }),
      });
      setExpandedView('none');
    } catch {
      setWindowError(en ? 'Could not open floating plugin.' : '无法打开悬浮插件窗。');
    } finally {
      setDockBusy('');
    }
  }, [en]);

  const handleToggleTaskDone = useCallback(async (task: PlannerTask) => {
    if (taskBusy) return;
    setTaskBusy(true);
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    try {
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'task-update', id: task.id, patch: { status: nextStatus } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      {
        setTasksState((prev) =>
          prev
            ? {
                ...prev,
                todayTasks: prev.todayTasks.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)),
                backlogTasks: prev.backlogTasks.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)),
              }
            : prev,
        );
        triggerTasksPollRef.current?.();
      }
    } catch {
      setWindowError(en ? 'Could not update task.' : '更新任务状态失败。');
    } finally {
      setTaskBusy(false);
    }
  }, [taskBusy, en]);

  const handleStartTaskTimer = useCallback((task: PlannerTask) => {
    const payload: Stopwatch = {
      taskId: task.id,
      taskTitle: task.title,
      courseName: task.courseName || task.subject || undefined,
      courseColor: task.courseColor || '#34d399',
      startedAtMs: Date.now(),
      accumulatedSec: 0,
      paused: false,
      targetMinutes: task.durationMinutes || 25,
    };
    try {
      localStorage.setItem(STOPWATCH_KEY, JSON.stringify(payload));
      setStopwatch(payload);
      setNow(Date.now());
      setExpandedView('none');
    } catch {
      setWindowError(en ? 'Could not start task timer.' : '无法启动任务计时。');
    }
  }, [en]);

  const handleQuickCreateTask = useCallback(async (e?: React.FormEvent) => {
    e?.preventDefault();
    const title = taskDraftTitle.trim();
    if (!title || taskBusy) return;
    setTaskBusy(true);
    try {
      const todayStr = tasksState?.date || new Date().toISOString().slice(0, 10);
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'task-create',
          task: {
            title,
            date: todayStr,
            scopeBucket: 'today',
            priorityTier: 'should',
            durationMinutes: 25,
          },
        }),
      });
      if (res.ok) {
        setTaskDraftTitle('');
        triggerTasksPollRef.current?.();
      }
    } catch {
      setWindowError(en ? 'Could not create task.' : '添加今日待办失败。');
    } finally {
      setTaskBusy(false);
    }
  }, [taskDraftTitle, taskBusy, tasksState?.date, en]);

  const handleToggleQuickFocus = useCallback(async () => {
    setDockBusy('focus');
    try {
      if (focus?.active) {
        const res = await fetch('/__desktop/v1/focus', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop', force: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || 'stop failed');
        const nextState: Focus = data?.result?.status
          ? (data.result.status as Focus)
          : { active: false, source: 'idle', label: '', remainingSec: null };
        lastFocusJsonRef.current = JSON.stringify(nextState);
        setFocus(nextState);
      } else {
        const res = await fetch('/__desktop/v1/focus', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'start', minutes: 45, label: en ? 'Quick Focus' : '灵动岛专注' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || 'start failed');
        if (data?.result?.status) {
          lastFocusJsonRef.current = JSON.stringify(data.result.status);
          setFocus(data.result.status as Focus);
        }
      }
    } catch (err) {
      setWindowError(err instanceof Error && err.message ? err.message : (en ? 'Focus toggle failed.' : '专注状态切换失败。'));
    } finally {
      setDockBusy('');
    }
  }, [focus?.active, en]);

  const handleToggleKeepAwake = useCallback(async () => {
    setDockBusy('power');
    try {
      const res = await fetch('/__desktop/v1/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle-power', enabled: !powerActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data?.result?.power?.active === 'boolean') {
        setPowerActive(data.result.power.active);
      }
    } catch {
      setWindowError(en ? 'Keep Awake toggle failed.' : '防休眠切换失败。');
    } finally {
      setDockBusy('');
    }
  }, [powerActive, en]);

  const handleConfirmLessonAsBaseline = useCallback(async (item: Lesson) => {
    if (confirmingBaselineId) return;
    setConfirmingBaselineId(item.id);
    try {
      const res = await fetch('/__desktop/v1/timetable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm-as-baseline',
          entryId: item.id,
          dateYmd: timetable?.dateYmd,
          startTime: item.startTime,
          endTime: item.endTime,
          subject: item.subject,
          teacher: item.teacher,
          room: item.room,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setWindowError(data?.error || (en ? 'Could not update baseline.' : '更新常规课表失败。'));
      } else if (data?.result?.live) {
        const liveNext = data.result.live as Timetable;
        lastTimetableJsonRef.current = JSON.stringify(liveNext);
        setTimetable(liveNext);
        setTimetableFetchedAt(Date.now());
      }
    } catch {
      setWindowError(en ? 'Could not update baseline.' : '更新常规课表失败。');
    } finally {
      setConfirmingBaselineId('');
    }
  }, [confirmingBaselineId, timetable?.dateYmd, en]);

  const handleStopManualFocus = useCallback(async () => {
    if (stoppingFocus) return;
    setStoppingFocus(true);
    try {
      const res = await fetch('/__desktop/v1/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', force: true }),
      });
      if (res.ok) {
        const nextState: Focus = { active: false, source: 'idle', label: '', remainingSec: null };
        lastFocusJsonRef.current = JSON.stringify(nextState);
        setFocus(nextState);
        setExpandedView('none');
      }
    } catch {
      setWindowError(en ? 'Could not stop focus session.' : '无法结束当前专注。');
    } finally {
      setStoppingFocus(false);
    }
  }, [stoppingFocus, en]);

  const handleCopyLanPin = useCallback(() => {
    if (!lan?.pin) return;
    void navigator.clipboard?.writeText(lan.pin).catch(() => {});
    setCopiedPin(true);
    window.setTimeout(() => setCopiedPin(false), 1800);
  }, [lan?.pin]);

  const handleToggleLyrics = useCallback(() => {
    setLyricsEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LYRICS_ENABLED_KEY, next ? 'true' : 'false');
      } catch {
        // Ignore storage write errors
      }
      if (!next) {
        lastLyricsJsonRef.current = '';
        setLyrics(null);
      }
      return next;
    });
  }, []);

  const updateLyricsPrefs = useCallback((patch: Partial<LyricsPrefs>) => {
    setLyricsPrefs((prev) => {
      const next: LyricsPrefs = {
        ...prev,
        ...patch,
        offsetMs:
          typeof patch.offsetMs === 'number'
            ? Math.max(-2000, Math.min(2000, Math.round(patch.offsetMs)))
            : prev.offsetMs,
      };
      try {
        localStorage.setItem(LYRICS_PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  const handleReloadLyrics = useCallback(async () => {
    try {
      setMusicToast({ icon: 'refresh', text: en ? 'Refreshing lyrics…' : '正在刷新歌词…', at: Date.now() });
      await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-cache' }),
      });
      triggerLyricsPollRef.current?.();
    } catch {
      setWindowError(en ? 'Could not refresh lyrics cache.' : '刷新歌词缓存失败。');
    }
  }, [en]);

  const handleToggleNeteaseLanBridge = useCallback(async () => {
    if (lanBridgeBusy) return;
    setLanBridgeBusy(true);
    try {
      const action = lan?.neteaseBridge ? 'netease-bridge-stop' : 'netease-bridge-start';
      const res = await fetch('/__desktop/v1/lan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) {
        lastLanJsonRef.current = JSON.stringify(data.result);
        setLan(data.result);
        setMusicToast({
          icon: 'wifi_tethering',
          text: data.result.neteaseBridge
            ? (en ? 'LAN NetEase sync started' : '已开启网易云局域网广播')
            : (en ? 'LAN NetEase sync stopped' : '已停止网易云局域网广播'),
          at: Date.now(),
        });
      }
    } catch {
      setWindowError(en ? 'Could not toggle NetEase LAN sync.' : '切换网易云局域网同步失败。');
    } finally {
      setLanBridgeBusy(false);
    }
  }, [lanBridgeBusy, lan?.neteaseBridge, en]);

  const handleLyricsControl = useCallback(async (command: 'prev' | 'playpause' | 'next') => {
    if (lyricsCmdBusy) return;
    const willPause = command === 'playpause' && Boolean(lyrics?.playing);
    setLyricsCmdBusy(command);
    setMusicToast({
      icon: command === 'prev' ? 'skip_previous' : command === 'next' ? 'skip_next' : (willPause ? 'pause' : 'play_arrow'),
      text:
        command === 'prev'
          ? (en ? 'Previous track…' : '切换上一首…')
          : command === 'next'
            ? (en ? 'Next track…' : '切换下一首…')
            : willPause
              ? (en ? 'Paused · Hiding in 5s' : '已暂停 · 5秒后收起')
              : (en ? 'Resuming…' : '继续播放…'),
      at: Date.now(),
    });
    if (willPause) {
      setLyricsPausedAt(Date.now());
      setLyricsHiddenByPause(false);
    } else {
      setLyricsPausedAt(null);
      setLyricsHiddenByPause(false);
    }
    try {
      await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'control', command }),
      });
      window.setTimeout(() => triggerLyricsPollRef.current?.(), 220);
      window.setTimeout(() => triggerLyricsPollRef.current?.(), 900);
    } catch {
      setWindowError(en ? 'Could not control music playback.' : '无法控制音乐播放。');
    } finally {
      setLyricsCmdBusy('');
    }
  }, [lyricsCmdBusy, lyrics?.playing, en]);

  const lessonLabel = current ? (en ? 'Now' : '当前') : en ? 'Next' : '下一节';
  const lessonClock = current ? formatTime(liveCurrentRemainingSec) : next?.startTime;
  const lessonCompactClock = current ? formatCompactRemaining(liveCurrentRemainingSec) : next?.startTime;
  const nowDate = new Date(now);
  const dayOfWeek = nowDate.getDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const isFriday = dayOfWeek === 5;
  const idleClockStr = nowDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const weekdayZh = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dayOfWeek] || '';
  const weekdayEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dayOfWeek] || '';
  const dateShortZh = `${nowDate.getMonth() + 1}月${nowDate.getDate()}日`;
  const dateShortEn = nowDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const noClass = !timetable
    ? (en ? 'Loading timetable…' : '读取课表中…')
    : isWeekend
      ? (en ? `${weekdayEn} · ${dateShortEn} · Weekend` : `${weekdayZh} ${dateShortZh} · 周末空闲`)
      : isFriday
        ? (en ? `Fri · Done · Enjoy Weekend` : `周五放学 · 周末愉快`)
        : (en ? `${weekdayEn} · Classes Done` : `${weekdayZh} ${dateShortZh} · 今日课程已结束`);

  const primarySurface = useMemo(
    () => makeIslandSurfaceStyle(active?.accent || lessonColor, false),
    [active?.accent, lessonColor],
  );
  const musicCapsuleSurface = useMemo<React.CSSProperties>(() => {
    const glow = lyricsPrefs.accent || '#f43f5e';
    return {
      background: `radial-gradient(120% 90% at 0% 50%, ${glow}26 0%, #111116 45%, #050507 100%)`,
      boxShadow: `inset 0 0.75px 0 rgba(255,255,255,0.28), inset 0 -0.5px 0 rgba(255,255,255,0.06), 0 0 0 0.75px ${glow}4d, 0 14px 32px -6px rgba(0,0,0,0.84)`,
    };
  }, [lyricsPrefs.accent]);
  const bubbleSurface = useMemo(() => makeIslandSurfaceStyle(lessonColor, false), [lessonColor]);
  const handlePushIslandAlert = useCallback(async (e?: React.FormEvent) => {
    e?.preventDefault();
    const title = alertDraftTitle.trim();
    if (!title || alertBusy) return;
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push',
          title,
          level: alertDraftLevel,
          pinned: alertDraftPinned,
          ttlMinutes: 180,
          source: en ? 'Island Note' : '灵动岛速记',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) {
        lastAlertsJsonRef.current = JSON.stringify(data.result.alerts ?? null);
        setAlertsFeed(data.result);
        setAlertDraftTitle('');
      }
    } catch {
      setWindowError(en ? 'Could not push alert.' : '推送实时提醒失败。');
    } finally {
      setAlertBusy(false);
    }
  }, [alertDraftTitle, alertDraftLevel, alertDraftPinned, alertBusy, en]);

  const handleDismissIslandAlert = useCallback(async (item: LiveAlert) => {
    if (alertBusy) return;
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'dismiss',
          id: item.id,
          title: item.title,
          detail: item.detail,
          source: item.source,
          badge: item.badge,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) {
        lastAlertsJsonRef.current = JSON.stringify({
          alerts: data.result.alerts ?? null,
          excludedCount: data.result.excludedCount ?? 0,
          dismissedCount: data.result.dismissedCount ?? 0,
        });
        setAlertsFeed(data.result);
      }
    } catch {
      setWindowError(en ? 'Could not exclude alert.' : '永久排除提醒失败。');
    } finally {
      setAlertBusy(false);
    }
  }, [alertBusy, en]);

  const handleRestoreSingleAlert = useCallback(async (id: string) => {
    if (alertBusy) return;
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) {
        lastAlertsJsonRef.current = JSON.stringify({
          alerts: data.result.alerts ?? null,
          excludedCount: data.result.excludedCount ?? 0,
          dismissedCount: data.result.dismissedCount ?? 0,
        });
        setAlertsFeed(data.result);
      }
    } catch {
      setWindowError(en ? 'Could not restore alert.' : '恢复提醒失败。');
    } finally {
      setAlertBusy(false);
    }
  }, [alertBusy, en]);

  const handleRestoreDismissedAlerts = useCallback(async () => {
    if (alertBusy) return;
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-dismissed' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) {
        lastAlertsJsonRef.current = JSON.stringify({
          alerts: data.result.alerts ?? null,
          excludedCount: data.result.excludedCount ?? 0,
          dismissedCount: data.result.dismissedCount ?? 0,
        });
        setAlertsFeed(data.result);
        setShowExcludedAlerts(false);
      }
    } catch {
      setWindowError(en ? 'Could not restore alerts.' : '恢复已排除提醒失败。');
    } finally {
      setAlertBusy(false);
    }
  }, [alertBusy, en]);

  const expandedSurface = useMemo(
    () =>
      makeIslandSurfaceStyle(
        isAlertsExpanded
          ? (alertsFeed?.urgentCount ? '#fb7185' : alertsFeed?.warnCount ? '#fbbf24' : '#38bdf8')
          : expandedView === 'tasks'
            ? '#34d399'
            : expandedView === 'tools'
              ? '#a78bfa'
              : expandedView === 'activity'
                ? active?.accent
                : lessonColor,
        true,
      ),
    [isAlertsExpanded, alertsFeed?.urgentCount, alertsFeed?.warnCount, expandedView, active?.accent, lessonColor],
  );

  const quickDock = (
    <div className="grid shrink-0 grid-cols-5 gap-1 border-t border-white/10 pt-2.5">
      <button
        type="button"
        disabled={dockBusy === 'ai-quick'}
        onClick={() => void openQuickPreset('ai-quick')}
        className="flex flex-col items-center justify-center gap-0.5 rounded-xl border border-white/[0.08] bg-white/[0.05] py-1.5 text-[10px] font-medium text-white/80 transition-colors hover:bg-white/[0.11] hover:text-white disabled:opacity-50"
      >
        <span className="material-icons-round text-[15px] text-sky-400">auto_awesome</span>
        <span>{en ? 'AI Quick' : 'AI 快问'}</span>
      </button>
      <button
        type="button"
        disabled={dockBusy === 'pomodoro'}
        onClick={() => void openQuickPreset('pomodoro')}
        className="flex flex-col items-center justify-center gap-0.5 rounded-xl border border-white/[0.08] bg-white/[0.05] py-1.5 text-[10px] font-medium text-white/80 transition-colors hover:bg-white/[0.11] hover:text-white disabled:opacity-50"
      >
        <span className="material-icons-round text-[15px] text-rose-400">timer</span>
        <span>{en ? 'Pomodoro' : '番茄钟'}</span>
      </button>
      <button
        type="button"
        disabled={dockBusy === 'focus'}
        onClick={() => void handleToggleQuickFocus()}
        className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border py-1.5 text-[10px] font-medium transition-colors disabled:opacity-50 ${
          focus?.active
            ? 'border-indigo-400/40 bg-indigo-500/20 text-indigo-200'
            : 'border-white/[0.08] bg-white/[0.05] text-white/80 hover:bg-white/[0.11] hover:text-white'
        }`}
      >
        <span className="material-icons-round text-[15px] text-indigo-400">shield</span>
        <span>{focus?.active ? (en ? 'Stop' : '停专注') : (en ? 'Focus' : '专注')}</span>
      </button>
      <button
        type="button"
        disabled={dockBusy === 'power'}
        onClick={() => void handleToggleKeepAwake()}
        className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border py-1.5 text-[10px] font-medium transition-colors disabled:opacity-50 ${
          powerActive
            ? 'border-amber-400/45 bg-amber-500/20 text-amber-200'
            : 'border-white/[0.08] bg-white/[0.05] text-white/80 hover:bg-white/[0.11] hover:text-white'
        }`}
      >
        <span className="material-icons-round text-[15px] text-amber-400">bolt</span>
        <span>{powerActive ? (en ? 'Awake' : '常亮中') : (en ? 'Awake' : '防休眠')}</span>
      </button>
      <button
        type="button"
        aria-pressed={lyricsEnabled}
        onClick={handleToggleLyrics}
        title={en ? 'Toggle NetEase / Kugou Music lyrics in Dynamic Island' : '开启或关闭灵动岛网易云 / 酷狗音乐歌词显示'}
        className={`flex flex-col items-center justify-center gap-0.5 rounded-xl border py-1.5 text-[10px] font-medium transition-colors ${
          lyricsEnabled
            ? 'border-rose-400/45 bg-rose-500/20 text-rose-200'
            : 'border-white/[0.08] bg-white/[0.05] text-white/55 hover:bg-white/[0.11] hover:text-white'
        }`}
      >
        <span className="material-icons-round text-[15px] text-rose-400">music_note</span>
        <span>{lyricsEnabled ? (en ? 'Lyrics On' : '歌词开') : (en ? 'Lyrics Off' : '歌词关')}</span>
      </button>
    </div>
  );

  const lyricAccent = lyricsPrefs.accent || '#f43f5e';
  const lyricFontClass =
    lyricsPrefs.fontSize === 'lg'
      ? 'text-[16px] leading-[1.45]'
      : lyricsPrefs.fontSize === 'sm'
        ? 'text-[12.5px] leading-[1.45]'
        : 'text-[14px] leading-[1.45]';
  const lyricSubFontClass =
    lyricsPrefs.fontSize === 'lg'
      ? 'text-[12.5px] leading-[1.4]'
      : lyricsPrefs.fontSize === 'sm'
        ? 'text-[10.5px] leading-[1.4]'
        : 'text-[11.5px] leading-[1.4]';
  const lyricAlignClass = lyricsPrefs.align === 'center' ? 'text-center' : 'text-left';

  return (
    <main
      className="flex h-dvh w-full select-none items-start justify-center bg-transparent p-2 text-white antialiased"
      style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", sans-serif' }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        if (expanded) setExpandedView('none');
        else void act({ action: 'close' });
      }}
    >
      <style>{`
        @keyframes jy-lyric-marquee {
          0%, 12% { transform: translateX(0); }
          86%, 100% { transform: translateX(var(--jy-marquee-shift, 0px)); }
        }
        @keyframes jy-meta-slide-in {
          0% { opacity: 0; transform: translateY(5px) scale(0.97); }
          65% { opacity: 1; transform: translateY(-0.5px) scale(1.01); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes jy-island-pop-in {
          0% { opacity: 0; transform: translate3d(0, -6px, 0) scale3d(0.88, 0.82, 1); }
          60% { opacity: 1; transform: translate3d(0, 0.5px, 0) scale3d(1.028, 1.032, 1); }
          82% { transform: translate3d(0, 0, 0) scale3d(0.994, 0.994, 1); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        }
        @keyframes jy-island-expand-spring {
          0% { opacity: 0; transform: translate3d(0, -8px, 0) scale3d(0.9, 0.8, 1); }
          62% { opacity: 1; transform: translate3d(0, 1px, 0) scale3d(1.018, 1.02, 1); }
          84% { transform: translate3d(0, 0, 0) scale3d(0.996, 0.996, 1); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        }
        @keyframes jy-island-sheen {
          0% { transform: translateX(-140%) skewX(-22deg); opacity: 0; }
          30% { opacity: 0.22; }
          100% { transform: translateX(240%) skewX(-22deg); opacity: 0; }
        }
        .jy-meta-slide-in {
          animation: jy-meta-slide-in 380ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        .jy-island-pill,
        .jy-island-bubble {
          position: relative;
          animation: jy-island-pop-in 460ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
          transition:
            transform 360ms cubic-bezier(0.34, 1.56, 0.64, 1),
            width 420ms cubic-bezier(0.34, 1.4, 0.64, 1),
            box-shadow 320ms cubic-bezier(0.22, 1, 0.36, 1),
            border-color 220ms ease !important;
          will-change: transform;
        }
        .jy-island-pill::after,
        .jy-island-bubble::after {
          content: "";
          position: absolute;
          inset: 0;
          width: 45%;
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.22), transparent);
          pointer-events: none;
          opacity: 0;
          transform: translateX(-140%) skewX(-22deg);
        }
        .jy-island-pill:hover,
        .jy-island-bubble:hover {
          transform: translate3d(0, -0.5px, 0) scale3d(1.032, 1.045, 1) !important;
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.18);
        }
        .jy-island-pill:hover::after,
        .jy-island-bubble:hover::after {
          animation: jy-island-sheen 720ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .jy-island-pill:active,
        .jy-island-bubble:active {
          transform: translate3d(0, 0.5px, 0) scale3d(0.94, 0.92, 1) !important;
          transition-duration: 90ms !important;
        }
        .jy-island-expanded {
          transform-origin: top center;
          animation: jy-island-expand-spring 420ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        .jy-island-expanded button:not(:disabled),
        .jy-island-pill button:not(:disabled),
        .jy-island-bubble button:not(:disabled) {
          transition:
            transform 300ms cubic-bezier(0.34, 1.56, 0.64, 1),
            background-color 160ms ease,
            color 160ms ease,
            border-color 160ms ease;
        }
        .jy-island-expanded button:not(:disabled):hover,
        .jy-island-pill button:not(:disabled):hover,
        .jy-island-bubble button:not(:disabled):hover {
          transform: scale3d(1.06, 1.06, 1);
        }
        .jy-island-expanded button:not(:disabled):active,
        .jy-island-pill button:not(:disabled):active,
        .jy-island-bubble button:not(:disabled):active {
          transform: scale3d(0.91, 0.91, 1);
          transition-duration: 85ms;
        }
        .jy-lyric-marquee {
          animation-name: jy-lyric-marquee;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
          will-change: transform;
        }
        .jy-island-scroll {
          -webkit-overflow-scrolling: touch;
          scrollbar-width: thin;
          scrollbar-color: rgba(255, 255, 255, 0.24) transparent;
        }
        .jy-island-scroll::-webkit-scrollbar {
          width: 4px;
          height: 4px;
        }
        .jy-island-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .jy-island-scroll::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.24);
          border-radius: 9999px;
        }
        .jy-island-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.4);
        }
      `}</style>
      {!expanded ? (
        /* ==================== COLLAPSED DYNAMIC ISLAND (IDLE OR SPLIT-VIEW) ==================== */
        <div
          onMouseEnter={() => setIslandHovered(true)}
          onMouseLeave={() => setIslandHovered(false)}
          className="relative flex w-full items-center justify-center gap-[7px]"
          style={{
            height: `${pillInnerHeight}px`,
            opacity: ghostMode && ghostFaded ? 0.16 : 1,
            transform: ghostMode && ghostFaded ? 'scale(0.985)' : 'scale(1)',
            transition: 'opacity 180ms ease, transform 180ms ease, height 340ms cubic-bezier(0.32, 0.72, 0, 1)',
          }}
        >
          {hasMultiSlotLayout ? (
            <>
              {/* SLOT 1: DEDICATED MUSIC & LYRICS CAPSULE (音乐/歌词独立槽位 · 不与待办抢位) */}
              {musicSlot && (
                <div
                  data-tauri-drag-region
                  style={{
                    ...(isRichMusicCapsule ? musicCapsuleSurface : primarySurface),
                    height: `${pillInnerHeight}px`,
                    width: `${musicSlotWidth}px`,
                  }}
                  className={`jy-island-pill relative flex shrink-0 items-center gap-2 overflow-hidden px-3 ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedActivityKey(musicSlot.key);
                      setExpandedView('activity');
                    }}
                    aria-label={`${musicSlot.label} · ${musicSlot.title}`}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                  >
                    {isRichMusicCapsule ? (
                      <span
                        title={musicSlot.subtitle}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-xl"
                        style={{ backgroundColor: `${lyricAccent}24`, color: lyricAccent }}
                      >
                        {musicSlot.waveform ? (
                          <WaveformBars color={lyricAccent} />
                        ) : (
                          <span className="material-icons-round text-[16px]">{musicSlot.icon}</span>
                        )}
                      </span>
                    ) : musicSlot.waveform ? (
                      <WaveformBars color={musicSlot.accent} />
                    ) : (
                      <span
                        className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full"
                        style={{ backgroundColor: `${musicSlot.accent}24`, color: musicSlot.accent }}
                      >
                        <span className="material-icons-round text-[14px]">{musicSlot.icon}</span>
                      </span>
                    )}

                    <div className={`flex min-w-0 flex-1 flex-col justify-center gap-0.5 ${lyricAlignClass}`}>
                      <div className={`flex min-w-0 items-center gap-1.5 ${lyricsPrefs.align === 'center' ? 'justify-center' : ''}`}>
                        <LyricMarquee
                          text={musicSlot.title}
                          enabled={lyricsPrefs.pillMarquee}
                          className={`font-semibold text-white ${
                            lyricsPrefs.fontSize === 'lg'
                              ? 'text-[13.5px] leading-[1.25]'
                              : lyricsPrefs.fontSize === 'sm'
                                ? 'text-[11.5px] leading-[1.25]'
                                : 'text-[12.5px] leading-[1.25]'
                          }`}
                        />
                      </div>
                      {pillTranslationText && (
                        <LyricMarquee
                          text={pillTranslationText}
                          enabled={lyricsPrefs.pillMarquee}
                          style={{ color: `${lyricAccent}f0` }}
                          className={
                            lyricsPrefs.fontSize === 'lg'
                              ? 'text-[11.5px] leading-[1.2]'
                              : lyricsPrefs.fontSize === 'sm'
                                ? 'text-[10px] leading-[1.2]'
                                : 'text-[10.5px] leading-[1.2]'
                          }
                        />
                      )}
                      {pillNextLineText && (
                        <LyricMarquee
                          text={pillNextLineText}
                          enabled={lyricsPrefs.pillMarquee}
                          className={`text-white/45 ${
                            lyricsPrefs.fontSize === 'lg'
                              ? 'text-[10.5px] leading-[1.2]'
                              : 'text-[9.5px] leading-[1.2]'
                          }`}
                        />
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={Boolean(lyricsCmdBusy)}
                      aria-label={lyrics?.playing ? (en ? 'Pause' : '暂停') : (en ? 'Play' : '播放')}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleLyricsControl('playpause');
                      }}
                      className="grid h-6 w-6 place-items-center rounded-full transition-colors disabled:opacity-40"
                      style={{ backgroundColor: `${lyricAccent}30`, color: '#ffffff' }}
                    >
                      <span aria-hidden="true" className="material-icons-round text-[14px]">
                        {lyrics?.playing ? 'pause' : 'play_arrow'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(lyricsCmdBusy)}
                      aria-label={en ? 'Next track' : '下一首'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleLyricsControl('next');
                      }}
                      className="grid h-6 w-6 place-items-center rounded-full text-white/65 transition-colors hover:bg-white/12 hover:text-white disabled:opacity-40"
                    >
                      <span aria-hidden="true" className="material-icons-round text-[14px]">skip_next</span>
                    </button>
                  </div>

                  {musicSlot.progress !== undefined && (
                    <div className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.round(musicSlot.progress * 100)}%`,
                          backgroundColor: musicSlot.accent,
                          transition: 'width 600ms cubic-bezier(0.32,0.72,0,1)',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* SLOT 2: DEDICATED TIMETABLE CAPSULE (课表独立槽位 · 极简三区排版) */}
              {showTimetableSlot && (
                <button
                  type="button"
                  data-tauri-drag-region
                  aria-label={en ? 'Expand timetable' : '展开课表'}
                  aria-expanded={false}
                  onClick={() => setExpandedView('timetable')}
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${detachedTimetableWidth}px` }}
                  className={`jy-island-bubble group relative flex shrink-0 items-center gap-2.5 overflow-hidden px-3.5 text-left transition-transform duration-200 hover:scale-[1.01] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-white ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <ProgressRing
                    progress={current ? lessonProgress : 0}
                    color={lessonColor}
                    size={isRichMusicCapsule ? 26 : 22}
                    stroke={2.3}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${current ? 'animate-pulse' : ''}`}
                      style={{ backgroundColor: lesson ? lessonColor : '#71717a' }}
                    />
                  </ProgressRing>
                  <div className="flex min-w-0 flex-1 flex-col justify-center gap-[3px] leading-tight">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {lessonChange && (
                        <span
                          title={lessonChange.summary}
                          className="shrink-0 rounded-full px-1.5 py-[1px] text-[9px] font-semibold leading-tight"
                          style={{ backgroundColor: `${lessonChange.color}2b`, color: lessonChange.color }}
                        >
                          {lessonChange.badge}
                        </span>
                      )}
                      <span
                        className="min-w-0 truncate text-[12.5px] font-semibold tracking-[-0.015em] text-white/95"
                        title={lessonChange ? `${lesson?.subject} · ${lessonChange.summary}` : lesson?.subject}
                      >
                        {lesson ? lesson.subject : en ? 'Schedule' : '课表'}
                      </span>
                    </div>
                    <div className="flex min-w-0 items-center text-[10.5px]">
                      {activeLessonSlide ? (
                        <span
                          key={activeLessonSlide.key}
                          className="jy-meta-slide-in flex min-w-0 items-center gap-1.5 truncate"
                          title={[lessonChange?.summary || lessonLabel, lesson?.room, lesson?.teacher].filter(Boolean).join(' · ')}
                        >
                          <span className="shrink-0 text-[9.5px] font-medium tracking-wide text-white/40">
                            {activeLessonSlide.tag}
                          </span>
                          <span
                            className="min-w-0 truncate font-medium"
                            style={{ color: activeLessonSlide.color }}
                          >
                            {activeLessonSlide.text}
                          </span>
                        </span>
                      ) : (
                        <span className="truncate font-medium text-white/45">
                          {en ? 'Free' : '今日空闲'}
                        </span>
                      )}
                    </div>
                    {isRichMusicCapsule && lesson && (
                      <div className="flex min-w-0 items-center gap-1.5 text-[9.5px] text-white/40">
                        <span className="min-w-0 truncate">
                          {[lesson.room, lesson.teacher, `${lesson.startTime}–${lesson.endTime}`].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                    )}
                  </div>
                  {lesson && lessonClock && (
                    <div className="flex shrink-0 flex-col items-end justify-center pl-1 leading-none">
                      <span className="font-mono text-[13.5px] font-semibold tracking-tight tabular-nums text-white/95">
                        {lessonClock}
                      </span>
                      <span
                        className="mt-[3px] text-[9px] font-medium tracking-wide"
                        style={{ color: current ? `${lessonColor}cc` : 'rgba(255,255,255,0.45)' }}
                      >
                        {current
                          ? (en ? 'Left' : '剩余')
                          : liveNextUntilSec > 0
                            ? (en ? `in ${formatCompactRemaining(liveNextUntilSec)}` : `${formatCompactRemaining(liveNextUntilSec)}后`)
                            : lessonLabel}
                      </span>
                    </div>
                  )}
                  {current && (
                    <div className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.round(lessonProgress * 100)}%`,
                          backgroundColor: lessonColor,
                          transition: 'width 600ms cubic-bezier(0.32,0.72,0,1)',
                        }}
                      />
                    </div>
                  )}
                </button>
              )}

              {/* SLOT 3: DEDICATED TASKS & TIMER CAPSULE (待办/计时独立槽位 · 适配窄/宽双形态 + 一键打卡) */}
              {taskSlot && (
                <div
                  data-tauri-drag-region
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${taskSlotWidth}px` }}
                  className={`jy-island-bubble group relative flex shrink-0 items-center gap-2 overflow-hidden px-3 transition-transform duration-200 hover:scale-[1.01] ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`${taskSlot.label} · ${taskSlot.title}`}
                    onClick={() => {
                      if (taskSlot.kind === 'tasks') setExpandedView('tasks');
                      else {
                        setSelectedActivityKey(taskSlot.key);
                        setExpandedView('activity');
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                  >
                    {taskSlot.progress !== undefined ? (
                      <ProgressRing progress={taskSlot.progress} color={taskSlot.accent} size={isRichMusicCapsule ? 24 : 20} stroke={2.2}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${taskSlot.pulse ? 'animate-pulse' : ''}`}
                          style={{ backgroundColor: taskSlot.accent }}
                        />
                      </ProgressRing>
                    ) : (
                      <span
                        className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full"
                        style={{ backgroundColor: `${taskSlot.accent}24`, color: taskSlot.accent }}
                      >
                        <span className="material-icons-round text-[13px]">{taskSlot.icon}</span>
                      </span>
                    )}
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-[3px] leading-tight">
                      <span
                        className="min-w-0 truncate text-[12.5px] font-semibold tracking-[-0.015em] text-white/95"
                        title={taskSlot.title}
                      >
                        {taskSlot.title}
                      </span>
                      <div className="flex min-w-0 items-center gap-1.5 text-[10px]">
                        <span className="shrink-0 font-medium" style={{ color: taskSlot.accent }}>
                          {taskSlot.kind === 'task-timer'
                            ? (en ? 'Focus' : '计时')
                            : activeReminderTask?.priorityTier === 'must'
                              ? 'P1'
                              : (en ? 'Todo' : '待办')}
                        </span>
                        <span className="min-w-0 truncate text-white/55">
                          {taskSlot.kind === 'tasks' && activeReminderTask
                            ? ([
                                activeReminderTask.start
                                  ? `${activeReminderTask.start}${activeReminderTask.endTime ? `–${activeReminderTask.endTime}` : ''}`
                                  : '',
                                activeReminderTask.location || '',
                                activeReminderTask.courseName || activeReminderTask.subject || '',
                                activeReminderTask.durationMinutes ? `${activeReminderTask.durationMinutes}m` : '',
                              ].filter(Boolean).join(' · ') || taskSlot.label)
                            : (taskSlot.subtitle || (en ? 'Running' : '进行中'))}
                        </span>
                      </div>
                    </div>
                    {taskSlot.clock && (
                      <div className="flex shrink-0 flex-col items-end justify-center pl-1 leading-none">
                        <span
                          className="font-mono text-[12.5px] font-semibold tracking-tight tabular-nums"
                          style={{ color: taskSlot.kind === 'task-timer' ? taskSlot.accent : 'rgba(255,255,255,0.88)' }}
                        >
                          {taskSlot.clock}
                        </span>
                        <span className="mt-[2px] text-[8.5px] text-white/40">
                          {taskSlot.kind === 'task-timer' ? (en ? 'Elapsed' : '已用') : (en ? 'Done' : '进度')}
                        </span>
                      </div>
                    )}
                  </button>

                  {taskSlot.kind === 'tasks' && activeReminderTask && (
                    <button
                      type="button"
                      disabled={taskBusy}
                      title={en ? 'Mark task done' : '一键标记完成'}
                      aria-label={en ? 'Mark task done' : '标记完成'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleTaskDone(activeReminderTask);
                      }}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-white/15 bg-white/[0.06] text-white/60 transition-colors hover:border-emerald-400/50 hover:bg-emerald-500/25 hover:text-emerald-200 disabled:opacity-40"
                    >
                      <span aria-hidden="true" className="material-icons-round text-[14px]">check</span>
                    </button>
                  )}

                  {taskSlot.progress !== undefined && (
                    <div className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.round(taskSlot.progress * 100)}%`,
                          backgroundColor: taskSlot.accent,
                          transition: 'width 600ms cubic-bezier(0.32,0.72,0,1)',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* SLOT 3.5: DEDICATED EXAM TRACKING CAPSULE (考试追踪独立小胶囊) */}
              {showExamSlot && activeExam && (() => {
                const cd = formatIslandExamCd(activeExam);
                const accent = cd.urgent ? '#f43f5e' : (activeExam.color || '#f59e0b');
                const paperProgress = activeExam.targetPapers > 0
                  ? Math.min(1, activeExam.completedPapers / activeExam.targetPapers)
                  : 0;
                const subText = activeExam.targetPapers > 0
                  ? (activeExam.remainingPapers > 0
                      ? (en ? `${activeExam.remainingPapers} ${activeExam.paperUnit} left` : `剩 ${activeExam.remainingPapers} ${activeExam.paperUnit}`)
                      : (en ? 'Papers done' : '卷子已清'))
                  : (activeExam.subject || activeExam.examDate);
                return (
                  <button
                    type="button"
                    data-tauri-drag-region
                    aria-label={`${en ? 'Exam Tracking' : '考试追踪'} · ${activeExam.title}`}
                    onClick={() => setExpandedView('exams')}
                    style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${examSlotWidth}px` }}
                    className={`jy-island-bubble group relative flex shrink-0 items-center gap-2 overflow-hidden px-3 text-left transition-transform duration-200 hover:scale-[1.01] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-white ${
                      isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                    }`}
                  >
                    <ProgressRing progress={paperProgress} color={accent} size={20} stroke={2.2}>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${cd.urgent ? 'animate-pulse' : ''}`}
                        style={{ backgroundColor: accent }}
                      />
                    </ProgressRing>
                    <div
                      key={activeExam.id}
                      className="jy-meta-slide-in flex min-w-0 flex-1 flex-col justify-center gap-[2px] leading-tight"
                    >
                      <span className="truncate text-[12px] font-semibold tracking-[-0.015em] text-white/95" title={activeExam.title}>
                        {activeExam.title}
                      </span>
                      <span className="flex min-w-0 items-center gap-1 truncate text-[10px]">
                        <span className="shrink-0 text-[9px] text-white/40">{en ? 'Exam' : '备考'}</span>
                        <span className="truncate font-medium" style={{ color: accent }}>
                          {subText}
                        </span>
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end justify-center leading-none">
                      <span
                        className="font-mono text-[13px] font-semibold tracking-tight tabular-nums"
                        style={{ color: cd.urgent ? '#fb7185' : 'rgba(255,255,255,0.95)' }}
                      >
                        {cd.compact}
                      </span>
                      <span className="mt-[2px] text-[8.5px] text-white/45">{cd.sub}</span>
                    </div>
                    {activeExam.targetPapers > 0 && (
                      <div className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.round(paperProgress * 100)}%`, backgroundColor: accent }}
                        />
                      </div>
                    )}
                  </button>
                );
              })()}

              {/* SLOT 4: FOCUS GUARD MICRO-CAPSULE (专注守护独立微胶囊) */}
              {focusSlot && (
                <button
                  type="button"
                  aria-label={`${focusSlot.label} · ${focusSlot.title}`}
                  onClick={() => {
                    setSelectedActivityKey(focusSlot.key);
                    setExpandedView('activity');
                  }}
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${focusSlotWidth}px` }}
                  className={`jy-island-bubble relative flex shrink-0 items-center justify-center gap-1.5 overflow-hidden px-2.5 text-left transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98] ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <span
                    className="grid h-[20px] w-[20px] shrink-0 place-items-center rounded-full"
                    style={{ backgroundColor: `${focusSlot.accent}28`, color: focusSlot.accent }}
                  >
                    <span className="material-icons-round text-[13px]">{focusSlot.icon}</span>
                  </span>
                  <div className="flex min-w-0 flex-col justify-center leading-tight">
                    <span className="truncate text-[9.5px] font-semibold" style={{ color: focusSlot.accent }}>
                      {en ? 'Focus' : '专注中'}
                    </span>
                    {focusSlot.clock && (
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-white/95">
                        {focusSlot.clock}
                      </span>
                    )}
                  </div>
                </button>
              )}

              {/* SLOT 5: EXTRA LIVE ACTIVITY (LocalDrop / Plugin Widget) */}
              {extraSlot && (
                <button
                  type="button"
                  aria-label={`${extraSlot.label} · ${extraSlot.title}`}
                  onClick={() => {
                    setSelectedActivityKey(extraSlot.key);
                    setExpandedView('activity');
                  }}
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${extraSlotWidth}px` }}
                  className={`jy-island-bubble relative flex shrink-0 items-center gap-1.5 overflow-hidden px-2.5 text-left transition-transform duration-200 hover:scale-[1.01] ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <span
                    className="grid h-[20px] w-[20px] shrink-0 place-items-center rounded-full"
                    style={{ backgroundColor: `${extraSlot.accent}28`, color: extraSlot.accent }}
                  >
                    <span className="material-icons-round text-[13px]">{extraSlot.icon}</span>
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col justify-center leading-tight">
                    <span className="truncate text-[9.5px] font-semibold" style={{ color: extraSlot.accent }}>
                      {extraSlot.label}
                    </span>
                    <span className="truncate text-[11px] font-medium text-white/90">{extraSlot.title}</span>
                  </div>
                </button>
              )}

              {/* SLOT 6: REAL-TIME ALERTS MICRO-PILL (实时提醒独立微胶囊) */}
              {showAlertsChip && (
                <button
                  type="button"
                  aria-label={en ? `${alertsFeed?.totalCount} alerts` : `${alertsFeed?.totalCount} 条实时提醒`}
                  onClick={() => setExpandedView('alerts')}
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${alertsChipWidth}px` }}
                  className={`jy-island-bubble relative flex shrink-0 items-center justify-center gap-1.5 overflow-hidden px-2.5 transition-transform duration-200 hover:scale-[1.03] active:scale-[0.97] ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <span
                    className={`material-icons-round text-[15px] ${
                      (alertsFeed?.urgentCount ?? 0) > 0
                        ? 'animate-pulse text-rose-400'
                        : (alertsFeed?.warnCount ?? 0) > 0
                          ? 'text-amber-300'
                          : 'text-sky-300'
                    }`}
                  >
                    notifications
                  </span>
                  <span className="font-mono text-[11.5px] font-semibold tabular-nums text-white/95">
                    {alertsFeed?.totalCount}
                  </span>
                </button>
              )}

              {/* SLOT 7: KEEP-AWAKE MICRO-PILL (防休眠独立状态指示) */}
              {showAwakeChip && (
                <button
                  type="button"
                  disabled={Boolean(dockBusy)}
                  title={en ? 'Keep Awake ON (click to turn off)' : '防休眠已开启（点击关闭）'}
                  aria-label={en ? 'Toggle Keep Awake' : '切换防休眠'}
                  onClick={() => void handleToggleKeepAwake()}
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${awakeChipWidth}px` }}
                  className={`jy-island-bubble relative grid shrink-0 place-items-center overflow-hidden text-amber-300 transition-transform duration-200 hover:scale-[1.04] active:scale-[0.96] disabled:opacity-50 ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <span aria-hidden="true" className="material-icons-round text-[17px]">bolt</span>
                </button>
              )}

              {/* SLOT 8: OPTIONAL CLOCK & DATE MICRO-PILL (独立时钟组件 · ClassIsland 风格) */}
              {showClockChip && (
                <button
                  type="button"
                  data-tauri-drag-region
                  aria-label={en ? 'Clock & Timetable' : '时钟与课表'}
                  onClick={() => setExpandedView('timetable')}
                  style={{ ...bubbleSurface, height: `${pillInnerHeight}px`, width: `${clockChipWidth}px` }}
                  className={`jy-island-bubble relative flex shrink-0 flex-col items-center justify-center overflow-hidden px-2.5 font-mono leading-tight transition-transform duration-200 hover:scale-[1.02] ${
                    isRichMusicCapsule ? 'rounded-[22px]' : 'rounded-full'
                  }`}
                >
                  <span className="text-[12.5px] font-semibold tabular-nums text-white/95">{idleClockStr}</span>
                  <span className="text-[9.5px] text-white/50">
                    {new Date(now).toLocaleDateString(en ? 'en-US' : 'zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' })}
                  </span>
                </button>
              )}
            </>
          ) : (
            /* IDLE SINGLE PILL (主态：纯净课表灵动岛) */
            <div
              data-tauri-drag-region
              style={{ ...primarySurface, height: `${pillInnerHeight}px` }}
              className="jy-island-pill relative flex w-full items-center gap-2 overflow-hidden rounded-full px-3.5"
            >
              <button
                type="button"
                aria-label={en ? 'Expand timetable' : '展开课表'}
                aria-expanded={false}
                onClick={() => setExpandedView('timetable')}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-white/40"
              >
                <ProgressRing
                  progress={current ? lessonProgress : 0}
                  color={lessonColor}
                  size={22}
                  stroke={2.4}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${current ? 'animate-pulse' : ''}`}
                    style={{ backgroundColor: lesson ? lessonColor : '#71717a' }}
                  />
                </ProgressRing>

                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {lesson ? (
                    <>
                      {lessonChange ? (
                        <span
                          title={lessonChange.summary}
                          className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                          style={{ backgroundColor: `${lessonChange.color}2b`, color: lessonChange.color }}
                        >
                          {lessonChange.badge}
                        </span>
                      ) : (
                        <span
                          className="shrink-0 text-[10.5px] font-semibold tracking-wide"
                          style={{ color: lessonColor }}
                        >
                          {lessonLabel}
                        </span>
                      )}
                      <span
                        className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.015em] text-white"
                        title={lessonChange ? `${lesson.subject} · ${lessonChange.summary}` : lesson.subject}
                      >
                        {lesson.subject}
                      </span>
                      {activeLessonSlide && (
                        <>
                          <span aria-hidden="true" className="h-3 w-px shrink-0 bg-white/15" />
                          <span
                            key={`single-${activeLessonSlide.key}`}
                            className="jy-meta-slide-in inline-flex min-w-0 max-w-[180px] shrink-0 items-center gap-1.5 text-[11px]"
                            title={[lessonChange?.summary || lessonLabel, lesson.room, lesson.teacher].filter(Boolean).join(' · ')}
                          >
                            <span className="shrink-0 text-[9.5px] font-medium text-white/40">{activeLessonSlide.tag}</span>
                            <span className="truncate font-medium" style={{ color: activeLessonSlide.color }}>
                              {activeLessonSlide.text}
                            </span>
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <span className="min-w-0 truncate text-[12px] font-medium text-white/75">{noClass}</span>
                  )}
                </div>

                {lessonClock ? (
                  <span className="shrink-0 font-mono text-[13px] font-semibold tracking-tight tabular-nums text-white/95">
                    {lessonClock}
                  </span>
                ) : (
                  <span className="shrink-0 font-mono text-[12.5px] font-medium tracking-tight tabular-nums text-white/70">
                    {idleClockStr}
                  </span>
                )}
              </button>

              {!lesson && (alertsFeed?.totalCount ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedView('alerts')}
                  title={en ? `${alertsFeed?.totalCount} alerts` : `${alertsFeed?.totalCount} 条待查看提醒`}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.08] px-2 text-[10.5px] font-medium text-white/80 transition-colors hover:bg-white/16 hover:text-white"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      (alertsFeed?.urgentCount ?? 0) > 0
                        ? 'bg-rose-400'
                        : (alertsFeed?.warnCount ?? 0) > 0
                          ? 'bg-amber-400'
                          : 'bg-sky-400'
                    }`}
                  />
                  <span className="font-mono tabular-nums">{alertsFeed?.totalCount}</span>
                </button>
              )}

              {current && (
                <div className="pointer-events-none absolute inset-x-5 bottom-0 h-[1.5px] overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.round(lessonProgress * 100)}%`,
                      backgroundColor: lessonColor,
                      transition: 'width 600ms cubic-bezier(0.32,0.72,0,1)',
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* ==================== EXPANDED DYNAMIC ISLAND 2.0 CONTROL CENTER ==================== */
        <section
          style={{
            ...expandedSurface,
            transition: 'all 380ms cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
          className="jy-island-card jy-island-expanded flex h-full w-full flex-col overflow-hidden rounded-[28px] px-4 py-3.5"
        >
          {/* Top Drag Handle & View Switcher */}
          <div data-tauri-drag-region className="flex shrink-0 items-center justify-between gap-2 pb-2.5">
            <div className="inline-flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-full bg-white/[0.08] p-0.5 text-[11px] [scrollbar-width:none]">
              {active && active.kind !== 'tasks' && (
                <button
                  type="button"
                  onClick={() => setExpandedView('activity')}
                  className={`shrink-0 whitespace-nowrap rounded-full px-2 py-1 font-medium transition-colors ${
                    expandedView === 'activity' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {active.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpandedView('timetable')}
                className={`shrink-0 whitespace-nowrap rounded-full px-2 py-1 font-medium transition-colors ${
                  expandedView === 'timetable' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                }`}
              >
                {en ? 'Class' : '课表'}
              </button>
              {upcomingExams.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedView('exams')}
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 font-medium transition-colors ${
                    expandedView === 'exams' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                  }`}
                >
                  <span>{en ? 'Exams' : '考试'}</span>
                  <span
                    className={`rounded-full px-1 py-[0.5px] font-mono text-[9.5px] tabular-nums ${
                      expandedView === 'exams' ? 'bg-black/15 text-black' : 'bg-rose-500/25 text-rose-200'
                    }`}
                  >
                    {upcomingExams.length}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpandedView('tasks')}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 font-medium transition-colors ${
                  expandedView === 'tasks' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                }`}
              >
                <span>{en ? 'Tasks' : '待办'}</span>
                {(() => {
                  const valid = (tasksState?.todayTasks ?? []).filter((t) => t.status !== 'cancelled');
                  const pending = valid.filter((t) => t.status !== 'done').length;
                  if (valid.length === 0) return null;
                  return (
                    <span
                      className={`rounded-full px-1 py-[0.5px] font-mono text-[9.5px] tabular-nums ${
                        expandedView === 'tasks'
                          ? 'bg-black/15 text-black'
                          : pending > 0
                            ? 'bg-emerald-500/25 text-emerald-200'
                            : 'bg-white/15 text-white/70'
                      }`}
                    >
                      {valid.length - pending}/{valid.length}
                    </span>
                  );
                })()}
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => toggleGhostMode()}
                title={
                  ghostMode
                    ? (en ? 'Ghost Passthrough ON (hover fades & clicks through; hold ⌥ to interact · ⌘⇧G)' : '幽灵穿透已开启（悬停半透明穿透，按住 ⌥ 可点击 · ⌘⇧G）')
                    : (en ? 'Enable Ghost Passthrough Mode (⌘⇧G)' : '开启幽灵穿透模式（悬停半透明不挡操作 · ⌘⇧G）')
                }
                className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[10px] font-medium transition-colors ${
                  ghostMode
                    ? 'border-sky-400/40 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                    : 'border-white/10 bg-white/[0.06] text-white/55 hover:bg-white/14 hover:text-white'
                }`}
              >
                <span aria-hidden="true" className="material-icons-round text-[13px]">{ghostMode ? 'visibility_off' : 'touch_app'}</span>
                <span>{ghostMode ? (en ? 'Ghost' : '穿透') : (en ? 'Solid' : '实体')}</span>
              </button>
              <button
                type="button"
                aria-label={en ? 'Floating tools' : '悬浮工具箱'}
                title={en ? 'Floating Windows & Tools' : '悬浮工具箱'}
                onClick={() => setExpandedView(expandedView === 'tools' ? 'timetable' : 'tools')}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors ${
                  expandedView === 'tools'
                    ? 'bg-white text-black'
                    : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span aria-hidden="true" className="material-icons-round text-[15px]">apps</span>
              </button>
              <button
                type="button"
                aria-label={en ? 'Real-time alerts' : '实时提醒与消息推送'}
                onClick={() => setExpandedView(isAlertsExpanded ? 'timetable' : 'alerts')}
                className={`relative inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 text-[10.5px] font-medium transition-colors ${
                  isAlertsExpanded
                    ? 'bg-white text-black'
                    : alertsFeed && alertsFeed.urgentCount > 0
                      ? 'bg-rose-500/25 text-rose-200 hover:bg-rose-500/35'
                      : 'text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span aria-hidden="true" className="material-icons-round text-[14px]">notifications</span>
                {alertsFeed && alertsFeed.totalCount > 0 && (
                  <span className="tabular-nums">{alertsFeed.totalCount}</span>
                )}
              </button>
              <button
                type="button"
                aria-label={en ? 'Collapse island' : '收起灵动岛'}
                title={en ? 'Collapse' : '收起'}
                onClick={() => setExpandedView('none')}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 transition-colors hover:bg-white/12 hover:text-white"
              >
                <span aria-hidden="true" className="material-icons-round text-[17px]">expand_less</span>
              </button>
              <button
                type="button"
                aria-label={en ? 'Close island' : '关闭悬浮窗'}
                title={en ? 'Close Floating Island (⌘⇧T to reopen)' : '关闭悬浮窗（按 ⌘⇧T 可重新呼出）'}
                onClick={() => void act({ action: 'close' })}
                className="inline-flex h-7 shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-white/[0.08] px-2 text-[10.5px] font-medium text-white/75 transition-colors hover:bg-rose-500/25 hover:text-rose-200"
              >
                <span aria-hidden="true" className="material-icons-round text-[13px]">close</span>
                <span>{en ? 'Close' : '关闭'}</span>
              </button>
            </div>
          </div>

          {expandedView === 'exams' ? (
            /* EXPANDED EXAM TRACKING VIEW (考试长期任务实时追踪) */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/90">
                  <span className="material-icons-round text-[15px] text-rose-400">event_upcoming</span>
                  <span>{en ? 'Exam Tracking' : '考试长期任务与倒计时'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void act({ action: 'focus-main', path: '/study/tasks?view=exams' })}
                  className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] text-white/80 transition-colors hover:bg-white/20 hover:text-white"
                >
                  {en ? 'Manage Exams' : '管理考试计划'}
                </button>
              </div>
              <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pr-0.5">
                {upcomingExams.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 py-6 text-center text-[11.5px] text-white/45">
                    <span>{en ? 'No upcoming exams tracked.' : '暂无进行中的考试追踪'}</span>
                  </div>
                ) : (
                  upcomingExams.map((ex) => {
                    const cd = formatIslandExamCd(ex);
                    const accent = cd.urgent ? '#f43f5e' : (ex.color || '#f59e0b');
                    const pct = ex.targetPapers > 0 ? Math.min(100, Math.round((ex.completedPapers / ex.targetPapers) * 100)) : 0;
                    return (
                      <div key={ex.id} className="rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
                              <span className="truncate text-[12px] font-semibold text-white/95">{ex.title}</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-white/50">
                              {[ex.subject, `${ex.examDate} ${ex.examTime}`, ex.location].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono text-[13px] font-bold tabular-nums" style={{ color: accent }}>
                              {cd.compact}
                            </div>
                            <div className="text-[9px] text-white/45">{cd.sub}</div>
                          </div>
                        </div>
                        {ex.targetPapers > 0 && (
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex justify-between text-[10px] text-white/65">
                                <span>{en ? `Done ${ex.completedPapers}/${ex.targetPapers}` : `已刷 ${ex.completedPapers}/${ex.targetPapers} ${ex.paperUnit}`}</span>
                                <span style={{ color: ex.remainingPapers > 0 ? accent : '#34d399' }}>
                                  {ex.remainingPapers > 0 ? (en ? `${ex.remainingPapers} left` : `剩 ${ex.remainingPapers} ${ex.paperUnit}`) : (en ? 'Done' : '完成')}
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                                <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: accent }} />
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={examBumpBusyId === ex.id}
                              onClick={() => void handleBumpIslandExamPaper(ex.id, 1)}
                              className="shrink-0 rounded-lg bg-white/14 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/24 disabled:opacity-40"
                            >
                              +1 {ex.paperUnit}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : expandedView === 'tasks' ? (
            /* EXPANDED TODAY'S TASKS VIEW (任务安排同步) */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/90">
                  <span className="material-icons-round text-[15px] text-emerald-400">task_alt</span>
                  <span>{en ? 'Today’s Tasks' : '今日任务安排'}</span>
                  {(tasksState?.backlogTasks?.length ?? 0) > 0 && (
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-normal tabular-nums text-white/60">
                      {en ? `${tasksState!.backlogTasks.length} backlog` : `待排 ${tasksState!.backlogTasks.length}`}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void act({ action: 'focus-main', path: '/study/tasks' })}
                  className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] text-white/80 transition-colors hover:bg-white/20 hover:text-white"
                >
                  {en ? 'Open Planner' : '打开任务安排'}
                </button>
              </div>

              <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
                {(() => {
                  const list = [...(tasksState?.todayTasks ?? []), ...(tasksState?.backlogTasks ?? [])].filter((t, index, all) => t.status !== 'cancelled' && all.findIndex(item => item.id === t.id) === index);
                  if (list.length === 0) {
                    return (
                      <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 py-6 text-center text-[11.5px] text-white/45">
                        <span>{en ? 'No tasks scheduled for today.' : '今日暂无待办任务'}</span>
                        <span className="mt-0.5 text-[10px] text-white/35">
                          {en ? 'Add one below or plan in Task Planner.' : '可在下方快速添加，或前往「任务安排」规划'}
                        </span>
                      </div>
                    );
                  }
                  const sorted = [...list].sort((a, b) => {
                    const aDone = a.status === 'done' ? 1 : 0;
                    const bDone = b.status === 'done' ? 1 : 0;
                    if (aDone !== bDone) return aDone - bDone;
                    return (b.isUrgent ? 1 : 0) - (a.isUrgent ? 1 : 0);
                  });
                  return sorted.map((task) => {
                    const done = task.status === 'done';
                    const accent = task.courseColor || (task.isUrgent ? '#fb7185' : '#34d399');
                    return (
                      <div
                        key={task.id}
                        className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 transition-colors ${
                          done
                            ? 'border-white/[0.05] bg-white/[0.02] opacity-55'
                            : 'border-white/[0.09] bg-white/[0.05] hover:bg-white/[0.09]'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={taskBusy}
                          aria-label={done ? (en ? 'Mark todo' : '标为未完成') : (en ? 'Mark done' : '标为已完成')}
                          onClick={() => void handleToggleTaskDone(task)}
                          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors disabled:opacity-40 ${
                            done
                              ? 'border-emerald-400 bg-emerald-500/30 text-emerald-200'
                              : 'border-white/30 text-transparent hover:border-emerald-400 hover:text-emerald-300'
                          }`}
                        >
                          <span className="material-icons-round text-[12px]">check</span>
                        </button>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`truncate text-[12px] font-medium ${done ? 'line-through text-white/45' : 'text-white/95'}`}
                            title={task.title}
                          >
                            {task.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-white/50">
                            {task.courseName && (
                              <span className="font-medium" style={{ color: accent }}>
                                {task.courseName}
                              </span>
                            )}
                            {task.isUrgent && !done && (
                              <span className="rounded-full bg-rose-500/25 px-1.5 py-[0.5px] text-[9px] font-semibold text-rose-200">
                                {en ? 'Urgent' : '紧急'}
                              </span>
                            )}
                            {task.priorityTier === 'must' && !done && (
                              <span className="rounded-full bg-amber-500/20 px-1.5 py-[0.5px] text-[9px] font-semibold text-amber-200">
                                {en ? 'Must' : '必做'}
                              </span>
                            )}
                            {task.durationMinutes && <span className="font-mono tabular-nums">{task.durationMinutes}m</span>}
                            {task.start && <span className="font-mono tabular-nums">{task.start}</span>}
                          </div>
                        </div>
                        {!done && (
                          <button
                            type="button"
                            title={en ? 'Start live timer' : '在灵动岛开始计时'}
                            onClick={() => handleStartTaskTimer(task)}
                            className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/75 transition-colors hover:bg-emerald-500/30 hover:text-emerald-200"
                          >
                            <span className="material-icons-round text-[14px]">play_arrow</span>
                          </button>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>

              <form
                onSubmit={(e) => void handleQuickCreateTask(e)}
                className="flex shrink-0 items-center gap-1.5 rounded-2xl border border-white/[0.12] bg-black/45 p-1.5"
              >
                <input
                  type="text"
                  value={taskDraftTitle}
                  onChange={(e) => setTaskDraftTitle(e.target.value)}
                  placeholder={en ? 'Add a task for today…' : '快速添加一条今日待办…'}
                  className="min-w-0 flex-1 bg-transparent px-2 text-[11.5px] text-white outline-none placeholder:text-white/35"
                />
                <button
                  type="submit"
                  disabled={taskBusy || !taskDraftTitle.trim()}
                  className="shrink-0 rounded-xl bg-emerald-400 px-2.5 py-1 text-[10.5px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {en ? 'Add' : '添加'}
                </button>
              </form>

              {quickDock}
            </div>
          ) : expandedView === 'tools' ? (
            /* EXPANDED FLOATING TOOLS & WORKSPACE LAUNCHER */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/90">
                  <span className="material-icons-round text-[15px] text-violet-400">apps</span>
                  <span>{en ? 'Floating Windows & Tools' : '悬浮工具箱'}</span>
                </div>
                <span className="text-[10px] text-white/45">
                  {en ? '1-click launch' : '一键打开独立悬浮窗'}
                </span>
              </div>

              <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain pr-0.5">
                {/* Multi-Slot Widget Toggles (ClassIsland × boring.notch modular bar) */}
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[10.5px] font-semibold text-white/85">
                      <span className="material-icons-round text-[14px] text-sky-400">view_column</span>
                      <span>{en ? 'Top Bar Modular Slots' : '顶部灵动栏独立组件槽位'}</span>
                    </span>
                    <span className="text-[9.5px] text-white/45">
                      {en ? 'Independent · no overlap' : '独立并排 · 互不抢位'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {([
                      { key: 'timetable', icon: 'calendar_today', label: en ? 'Timetable' : '课表', color: '#38bdf8' },
                      { key: 'music', icon: 'music_note', label: en ? 'Music & Lyrics' : '音乐歌词', color: '#fb7185' },
                      { key: 'tasks', icon: 'task_alt', label: en ? 'Tasks & Timer' : '待办计时', color: '#34d399' },
                      { key: 'exam', icon: 'event_upcoming', label: en ? 'Exam Track' : '考试追踪', color: '#f43f5e' },
                      { key: 'focus', icon: 'shield', label: en ? 'Focus' : '专注状态', color: '#818cf8' },
                      { key: 'alerts', icon: 'notifications', label: en ? 'Alerts' : '实时提醒', color: '#f43f5e' },
                      { key: 'awake', icon: 'bolt', label: en ? 'Keep Awake' : '防休眠', color: '#fbbf24' },
                      { key: 'clock', icon: 'schedule', label: en ? 'Clock' : '独立时钟', color: '#a78bfa' },
                    ] as const).map((slot) => {
                      const on = widgetPrefs[slot.key];
                      return (
                        <button
                          key={slot.key}
                          type="button"
                          onClick={() => toggleWidgetPref(slot.key)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors ${
                            on
                              ? 'border-white/20 bg-white/14 text-white'
                              : 'border-white/[0.07] bg-white/[0.03] text-white/40 hover:bg-white/[0.08] hover:text-white/75'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="material-icons-round text-[13px]"
                            style={{ color: on ? slot.color : 'rgba(255,255,255,0.35)' }}
                          >
                            {slot.icon}
                          </span>
                          <span>{slot.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[ 
                    { id: 'ai-quick', icon: 'auto_awesome', color: '#38bdf8', label: en ? 'AI Quick' : 'AI 悬浮快问', onClick: () => void openQuickPreset('ai-quick') },
                    { id: 'pomodoro', icon: 'timer', color: '#fb7185', label: en ? 'Pomodoro' : '悬浮番茄钟', onClick: () => void openQuickPreset('pomodoro') },
                    { id: 'focus-guard', icon: 'shield', color: '#818cf8', label: en ? 'Focus Guard' : '专注守护窗', onClick: () => void openQuickPreset('focus-guard') },
                    { id: 'sample-notes', icon: 'sticky_note_2', color: '#fbbf24', label: en ? 'Quick Notes' : '闪念速记', onClick: () => void openPluginWindow('sample-notes', en ? 'Quick Notes' : '闪念速记', 440, 520) },
                    { id: 'cue-explorer', icon: 'menu_book', color: '#34d399', label: en ? 'CUE Explorer' : 'CUE 速查', onClick: () => void openPluginWindow('cue-explorer', en ? 'CUE Explorer' : 'CUE 速查', 560, 620) },
                    { id: 'deep-calmness', icon: 'spa', color: '#2dd4bf', label: en ? 'Calmness' : '白噪音冥想', onClick: () => void openPluginWindow('deep-calmness', en ? 'Deep Calmness' : '白噪音冥想', 460, 540) },
                    { id: 'lan-file-drop', icon: 'wifi_tethering', color: '#60a5fa', label: en ? 'LAN Drop' : '局域网快传', onClick: () => void openPluginWindow('lan-file-drop', en ? 'LAN File Drop' : '局域网快传', 520, 560) },
                    { id: 'local-llm-studio', icon: 'psychology', color: '#c084fc', label: en ? 'Local AI' : '本地 AI', onClick: () => void openPluginWindow('local-llm-studio', en ? 'Local AI' : '本地 AI', 560, 620) },
                    { id: 'bionic-reader', icon: 'chrome_reader_mode', color: '#f472b6', label: en ? 'Bionic Read' : '仿生阅读', onClick: () => void openPluginWindow('bionic-reader', en ? 'Bionic Reader' : '仿生阅读', 580, 620) },
                  ].map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      disabled={Boolean(dockBusy)}
                      onClick={tool.onClick}
                      className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-white/[0.08] bg-white/[0.05] px-2 py-2.5 text-[10.5px] font-medium text-white/85 transition-colors hover:bg-white/[0.12] hover:text-white disabled:opacity-50"
                    >
                      <span className="material-icons-round text-[18px]" style={{ color: tool.color }}>
                        {tool.icon}
                      </span>
                      <span className="truncate">{tool.label}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={Boolean(dockBusy)}
                  onClick={() => void openPluginWindow('python-study-engine', en ? 'Python Study Engine' : 'Python 学习引擎', 620, 640)}
                  className="flex shrink-0 items-center justify-between rounded-2xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-[11px] font-medium text-white/85 transition-colors hover:bg-white/[0.1]"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-icons-round text-[16px] text-amber-300">terminal</span>
                    <span>{en ? 'Python Study Engine' : 'Python 学习引擎（悬浮沙箱）'}</span>
                  </span>
                  <span className="material-icons-round text-[15px] text-white/45">open_in_new</span>
                </button>

                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {[ 
                    { label: en ? 'Tasks' : '任务安排', path: '/study/tasks' },
                    { label: en ? 'Vocab' : '背单词', path: '/vocab' },
                    { label: en ? 'Schedule' : '日程', path: '/schedule' },
                    { label: en ? 'Sync' : '连接与同步', path: '/settings?section=connections' },
                  ].map((nav) => (
                    <button
                      key={nav.path}
                      type="button"
                      onClick={() => void act({ action: 'focus-main', path: nav.path })}
                      className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[10.5px] text-white/75 transition-colors hover:bg-white/15 hover:text-white"
                    >
                      {nav.label}
                    </button>
                  ))}
                </div>
              </div>

              {quickDock}
            </div>
          ) : isAlertsExpanded ? (
            /* EXPANDED REAL-TIME ALERTS & QUICK PUSH VIEW */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/90">
                  <span className="material-icons-round text-[15px] text-rose-400">notifications_active</span>
                  <span>{en ? 'Real-Time Alerts & Push' : '实时提醒与消息推送'}</span>
                  <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-normal tabular-nums text-white/65">
                    {alertsFeed?.totalCount ?? 0}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {alertsFeed && ((alertsFeed.excludedCount ?? 0) > 0 || alertsFeed.dismissedCount > 0) && (
                    <button
                      type="button"
                      onClick={() => setShowExcludedAlerts((prev) => !prev)}
                      className={`rounded-full px-2 py-0.5 text-[10px] transition-colors ${
                        showExcludedAlerts
                          ? 'bg-sky-400/25 text-sky-200'
                          : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                      }`}
                    >
                      {showExcludedAlerts
                        ? (en ? 'Back to Alerts' : '返回提醒')
                        : en
                          ? `Excluded (${alertsFeed.excludedCount ?? alertsFeed.dismissedCount})`
                          : `已排除 (${alertsFeed.excludedCount ?? alertsFeed.dismissedCount})`}
                    </button>
                  )}
                  {showExcludedAlerts && alertsFeed && ((alertsFeed.excludedCount ?? 0) > 0 || alertsFeed.dismissedCount > 0) && (
                    <button
                      type="button"
                      disabled={alertBusy}
                      onClick={() => void handleRestoreDismissedAlerts()}
                      className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-200 transition-colors hover:bg-emerald-500/35 disabled:opacity-50"
                    >
                      {en ? 'Restore All' : '全部恢复'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void act({ action: 'focus-main', path: '/settings?section=connections' })}
                    className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/75 transition-colors hover:bg-white/20 hover:text-white"
                  >
                    {en ? 'Sync' : '同步设置'}
                  </button>
                </div>
              </div>

              <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
                {showExcludedAlerts ? (
                  alertsFeed && (alertsFeed.excludedItems?.length ?? 0) > 0 ? (
                    alertsFeed.excludedItems!.map((ex) => (
                      <div
                        key={ex.id}
                        className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.04] px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-[10px] text-white/45">
                            <span>{ex.source || 'SEIUE'}</span>
                            {ex.badge && <span className="font-mono">{ex.badge}</span>}
                          </div>
                          <div className="mt-0.5 truncate text-[12px] font-medium text-white/80" title={ex.title}>
                            {ex.title}
                          </div>
                          {ex.detail && <div className="truncate text-[10px] text-white/40">{ex.detail}</div>}
                        </div>
                        <button
                          type="button"
                          disabled={alertBusy}
                          onClick={() => void handleRestoreSingleAlert(ex.id)}
                          className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[10.5px] font-medium text-white/85 transition-colors hover:bg-emerald-500/30 hover:text-emerald-200 disabled:opacity-40"
                        >
                          {en ? 'Restore' : '恢复'}
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 py-6 text-center text-[11.5px] text-white/45">
                      <span>{en ? 'No permanently excluded alerts.' : '暂无永久排除的提醒'}</span>
                    </div>
                  )
                ) : alertsFeed && alertsFeed.alerts.length > 0 ? (
                  alertsFeed.alerts.map((item) => {
                    const color =
                      item.level === 'urgent' ? '#fb7185' : item.level === 'warn' ? '#fbbf24' : '#38bdf8';
                    return (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.05] px-3 py-2 transition-colors hover:bg-white/[0.09]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (item.path) void act({ action: 'focus-main', path: item.path });
                          }}
                          className="flex min-w-0 flex-1 items-start gap-2 text-left"
                        >
                          <span
                            className={`mt-1 h-2 w-2 shrink-0 rounded-full ${item.level === 'urgent' ? 'animate-pulse' : ''}`}
                            style={{ backgroundColor: color }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[10px]">
                              <span className="font-semibold" style={{ color }}>
                                {item.source}
                              </span>
                              {item.badge && (
                                <span
                                  className="rounded-full px-1.5 py-0.2 font-mono text-[9.5px]"
                                  style={{ backgroundColor: `${color}22`, color }}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 break-words text-[12px] font-medium leading-snug text-white/95">
                              {item.title}
                            </div>
                            {item.detail && (
                              <div className="mt-0.5 truncate text-[10.5px] text-white/50">{item.detail}</div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={alertBusy}
                          title={en ? 'Permanently exclude (can restore later)' : '打勾永久排除（不再显示，可在已排除列表恢复）'}
                          onClick={() => void handleDismissIslandAlert(item)}
                          className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/[0.06] text-white/55 transition-colors hover:bg-emerald-500/25 hover:text-emerald-200 disabled:opacity-40"
                        >
                          <span className="material-icons-round text-[13px]">check</span>
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 py-6 text-center text-[11.5px] text-white/45">
                    <span>{en ? 'No active alerts right now.' : '当前暂无实时提醒'}</span>
                    <span className="mt-0.5 text-[10px] text-white/35">
                      {en ? 'SEIUE deadlines, adjustments & custom notes appear here.' : '新消息到达或课间休息会自动轮播，打勾可永久排除'}
                    </span>
                  </div>
                )}
              </div>

              {/* Inline Quick Push Composer */}
              <form
                onSubmit={(e) => void handlePushIslandAlert(e)}
                className="flex shrink-0 items-center gap-1.5 rounded-2xl border border-white/[0.12] bg-black/45 p-1.5"
              >
                <button
                  type="button"
                  title={en ? 'Cycle priority' : '切换提醒级别'}
                  onClick={() =>
                    setAlertDraftLevel((prev) => (prev === 'info' ? 'warn' : prev === 'warn' ? 'urgent' : 'info'))
                  }
                  className={`shrink-0 rounded-xl px-2 py-1 text-[10px] font-semibold transition-colors ${
                    alertDraftLevel === 'urgent'
                      ? 'bg-rose-500/25 text-rose-200'
                      : alertDraftLevel === 'warn'
                        ? 'bg-amber-500/25 text-amber-200'
                        : 'bg-sky-500/25 text-sky-200'
                  }`}
                >
                  {alertDraftLevel === 'urgent'
                    ? (en ? 'Urgent' : '紧急')
                    : alertDraftLevel === 'warn'
                      ? (en ? 'Warn' : '重要')
                      : (en ? 'Info' : '普通')}
                </button>
                <input
                  type="text"
                  value={alertDraftTitle}
                  onChange={(e) => setAlertDraftTitle(e.target.value)}
                  placeholder={en ? 'Write a message to pin on island…' : '写一条提醒推到灵动岛…'}
                  className="min-w-0 flex-1 bg-transparent px-1 text-[11.5px] text-white outline-none placeholder:text-white/35"
                />
                <button
                  type="button"
                  title={en ? 'Pin permanently' : '常驻置顶'}
                  onClick={() => setAlertDraftPinned((v) => !v)}
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg transition-colors ${
                    alertDraftPinned ? 'bg-white/25 text-white' : 'text-white/40 hover:text-white/80'
                  }`}
                >
                  <span className="material-icons-round text-[13px]">push_pin</span>
                </button>
                <button
                  type="submit"
                  disabled={alertBusy || !alertDraftTitle.trim()}
                  className="shrink-0 rounded-xl bg-white px-2.5 py-1 text-[10.5px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  {en ? 'Push' : '推送'}
                </button>
              </form>

              {quickDock}
            </div>
          ) : expandedView === 'activity' && active ? (
            /* EXPANDED ACTIVE TOOL VIEW */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain pr-0.5">
              <div className="flex flex-wrap gap-2 text-xs">
                <button type="button" onClick={() => { const index = visibleActivities.findIndex(item => item.key === active.key); const previous = visibleActivities[(index - 1 + visibleActivities.length) % visibleActivities.length]; if (previous) setSelectedActivityKey(previous.key); }} aria-label={en ? 'Previous activity' : '上一项活动'}>←</button>
                <button type="button" onClick={() => { const index = visibleActivities.findIndex(item => item.key === active.key); const next = visibleActivities[(index + 1) % visibleActivities.length]; if (next) setSelectedActivityKey(next.key); }} aria-label={en ? 'Next activity' : '下一项活动'}>→</button>
                <button type="button" onClick={() => setPinnedKind(pinnedKind === active.kind ? '' : active.kind)} aria-pressed={pinnedKind === active.kind}>{pinnedKind === active.kind ? (en ? 'Unpin' : '取消固定') : (en ? 'Pin' : '固定')}</button>
                <button type="button" onClick={() => { setMutedKinds(current => [...new Set([...current, active.kind])]); setSelectedActivityKey(''); }} >{en ? 'Mute category' : '静音此类'}</button>
              </div>
              {allActivities.length > 1 && (
                <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto pb-0.5">
                  {allActivities.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSelectedActivityKey(item.key)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors ${
                        item.key === active.key
                          ? 'border-white/30 bg-white/16 text-white'
                          : 'border-white/10 bg-white/[0.04] text-white/55 hover:text-white/85'
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.accent }} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {active.kind === 'lyrics' && lyrics?.track ? (
                <div
                  className="flex min-h-0 flex-1 flex-col gap-2 rounded-2xl border bg-white/[0.06] px-3.5 py-2.5 backdrop-blur-md"
                  style={{ borderColor: `${lyricAccent}38` }}
                >
                  {/* Track header + playback controls + LAN broadcast + settings */}
                  <div className="flex shrink-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-xl"
                        style={{ backgroundColor: `${lyricAccent}24`, color: lyricAccent }}
                      >
                        {lyrics.playing ? <WaveformBars color={lyricAccent} /> : <span className="material-icons-round text-[18px]">music_note</span>}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-semibold text-white" title={lyrics.track.title}>
                          {lyrics.track.title}
                        </div>
                        <div className="truncate text-[10.5px] text-white/55">
                          {lyrics.track.artist || (lyrics.player === 'kugou' ? (en ? 'Kugou Music' : '酷狗音乐') : (en ? 'NetEase Cloud Music' : '网易云音乐'))}
                          {!lyrics.playing && (en ? ' · Paused' : ' · 已暂停')}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(lyricsCmdBusy)}
                        aria-label={en ? 'Previous track' : '上一首'}
                        onClick={() => void handleLyricsControl('prev')}
                        className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-white/16 hover:text-white disabled:opacity-40"
                      >
                        <span className="material-icons-round text-[16px]">skip_previous</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(lyricsCmdBusy)}
                        aria-label={lyrics.playing ? (en ? 'Pause' : '暂停') : (en ? 'Play' : '播放')}
                        onClick={() => void handleLyricsControl('playpause')}
                        className="grid h-7 w-7 place-items-center rounded-full transition-colors disabled:opacity-40"
                        style={{ backgroundColor: `${lyricAccent}36`, color: '#ffffff' }}
                      >
                        <span className="material-icons-round text-[16px]">{lyrics.playing ? 'pause' : 'play_arrow'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(lyricsCmdBusy)}
                        aria-label={en ? 'Next track' : '下一首'}
                        onClick={() => void handleLyricsControl('next')}
                        className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-white/16 hover:text-white disabled:opacity-40"
                      >
                        <span className="material-icons-round text-[16px]">skip_next</span>
                      </button>
                      <button
                        type="button"
                        disabled={lanBridgeBusy}
                        aria-pressed={Boolean(lan?.neteaseBridge)}
                        title={lan?.neteaseBridge ? (en ? 'Stop LAN NetEase sync' : '停止局域网网易云同步') : (en ? 'Broadcast NetEase over LAN' : '开启局域网网易云同步')}
                        onClick={() => void handleToggleNeteaseLanBridge()}
                        className={`grid h-7 w-7 place-items-center rounded-full transition-colors disabled:opacity-40 ${
                          lan?.neteaseBridge
                            ? 'bg-sky-500/35 text-sky-200 hover:bg-sky-500/45'
                            : 'bg-white/[0.08] text-white/70 hover:bg-white/16 hover:text-white'
                        }`}
                      >
                        <span className="material-icons-round text-[15px]">wifi_tethering</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={lyricsSettingsOpen}
                        title={en ? 'Lyrics personalization' : '歌词个性化设置'}
                        onClick={() => setLyricsSettingsOpen((v) => !v)}
                        className={`grid h-7 w-7 place-items-center rounded-full transition-colors ${
                          lyricsSettingsOpen
                            ? 'bg-white text-black'
                            : 'bg-white/[0.08] text-white/75 hover:bg-white/16 hover:text-white'
                        }`}
                      >
                        <span className="material-icons-round text-[15px]">tune</span>
                      </button>
                    </div>
                  </div>

                  {/* Ephemeral music action toast (track switch / play / pause / seek / LAN) */}
                  {musicToast && (
                    <div
                      className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                      style={{ backgroundColor: `${lyricAccent}22`, color: '#ffffff' }}
                    >
                      <span className="material-icons-round text-[13px]" style={{ color: lyricAccent }}>{musicToast.icon}</span>
                      <span className="min-w-0 truncate">{musicToast.text}</span>
                    </div>
                  )}

                  {/* Active LAN NetEase broadcast info strip */}
                  {lan?.neteaseBridge && (
                    <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-sky-400/25 bg-sky-500/12 px-2.5 py-1 text-[10.5px] text-sky-100">
                      <span className="min-w-0 truncate">
                        {en ? 'LAN Sync' : '局域网同步中'} · {lan.urls?.[0] || 'LAN'}
                        {lan.pin ? ` · PIN ${lan.pin}` : ''}
                      </span>
                      {lan.pin && (
                        <button
                          type="button"
                          onClick={handleCopyLanPin}
                          className="shrink-0 rounded-full bg-sky-400/25 px-2 py-0.5 text-[10px] font-semibold text-sky-100 hover:bg-sky-400/35"
                        >
                          {copiedPin ? (en ? 'Copied' : '已复制') : (en ? 'Copy PIN' : '复制 PIN')}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Personalization Settings Drawer */}
                  {lyricsSettingsOpen ? (
                    <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl bg-black/40 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-white/65">{en ? 'Layout' : '显示模式'}</span>
                        <div className="inline-flex rounded-full bg-white/[0.08] p-0.5">
                          {([
                            ['single', en ? '1 Line' : '单句'],
                            ['tri', en ? '3 Lines' : '三行'],
                            ['scroll', en ? 'Full' : '全文滚动'],
                          ] as const).map(([mode, lbl]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => updateLyricsPrefs({ viewMode: mode })}
                              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                                lyricsPrefs.viewMode === mode ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-white/65">{en ? 'Font & Align' : '字号与对齐'}</span>
                        <div className="flex items-center gap-1.5">
                          <div className="inline-flex rounded-full bg-white/[0.08] p-0.5">
                            {([
                              ['sm', en ? 'S' : '小'],
                              ['md', en ? 'M' : '中'],
                              ['lg', en ? 'L' : '大'],
                            ] as const).map(([sz, lbl]) => (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => updateLyricsPrefs({ fontSize: sz })}
                                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                  lyricsPrefs.fontSize === sz ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                          <div className="inline-flex rounded-full bg-white/[0.08] p-0.5">
                            {([
                              ['left', 'format_align_left'],
                              ['center', 'format_align_center'],
                            ] as const).map(([al, ic]) => (
                              <button
                                key={al}
                                type="button"
                                onClick={() => updateLyricsPrefs({ align: al })}
                                className={`grid h-5 w-6 place-items-center rounded-full ${
                                  lyricsPrefs.align === al ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                                }`}
                              >
                                <span className="material-icons-round text-[12px]">{ic}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-white/65">{en ? 'Accent' : '主题色'}</span>
                        <div className="flex items-center gap-1.5">
                          {LYRIC_ACCENTS.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              title={c.label}
                              onClick={() => updateLyricsPrefs({ accent: c.color })}
                              className={`h-4 w-4 rounded-full transition-transform ${
                                lyricsPrefs.accent === c.color ? 'scale-110 ring-2 ring-white' : 'opacity-70 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: c.color }}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        {([
                          ['showTranslation', en ? 'Translation' : '显示译文'],
                          ['pillMarquee', en ? 'Pill Marquee' : '折叠滚动长句'],
                          ['pillShowTranslation', en ? 'Pill Trans.' : '折叠带译文'],
                          ['showNextLine', en ? 'Next Preview' : '下句预告'],
                          ['showProgress', en ? 'Progress' : '进度与时间'],
                        ] as const).map(([key, label]) => {
                          const on = lyricsPrefs[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => updateLyricsPrefs({ [key]: !on })}
                              className={`flex items-center justify-between rounded-lg border px-2 py-1 text-[10.5px] transition-colors ${
                                on
                                  ? 'border-white/25 bg-white/14 text-white'
                                  : 'border-white/10 bg-white/[0.04] text-white/50 hover:text-white/80'
                              }`}
                            >
                              <span>{label}</span>
                              <span className="text-[9.5px] font-semibold">{on ? (en ? 'ON' : '开') : (en ? 'OFF' : '关')}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-white/65">{en ? 'Timing Offset' : '时间轴微调'}</span>
                        <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => toggleGhostMode()}
                title={
                  ghostMode
                    ? (en ? 'Ghost Passthrough ON (hover fades & clicks through; hold ⌥ to interact · ⌘⇧G)' : '幽灵穿透已开启（悬停半透明穿透，按住 ⌥ 可点击 · ⌘⇧G）')
                    : (en ? 'Enable Ghost Passthrough Mode (⌘⇧G)' : '开启幽灵穿透模式（悬停半透明不挡操作 · ⌘⇧G）')
                }
                className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors ${
                  ghostMode
                    ? 'border-sky-400/40 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                    : 'border-white/10 bg-white/[0.06] text-white/55 hover:bg-white/14 hover:text-white'
                }`}
              >
                <span aria-hidden="true" className="material-icons-round text-[13px]">{ghostMode ? 'visibility_off' : 'touch_app'}</span>
                <span>{ghostMode ? (en ? 'Ghost ⌥' : '穿透 ⌥') : (en ? 'Solid' : '实体')}</span>
              </button>
                          <button
                            type="button"
                            onClick={() => updateLyricsPrefs({ offsetMs: lyricsPrefs.offsetMs - 200 })}
                            className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10.5px] text-white hover:bg-white/20"
                          >
                            -0.2s
                          </button>
                          <span className="min-w-[46px] text-center font-mono text-[10.5px] tabular-nums text-white/90">
                            {lyricsPrefs.offsetMs >= 0 ? '+' : ''}{(lyricsPrefs.offsetMs / 1000).toFixed(1)}s
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLyricsPrefs({ offsetMs: lyricsPrefs.offsetMs + 200 })}
                            className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10.5px] text-white hover:bg-white/20"
                          >
                            +0.2s
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleReloadLyrics()}
                          className="rounded-lg bg-white/10 px-2.5 py-1 text-[10.5px] font-medium text-white/85 hover:bg-white/20"
                        >
                          {en ? 'Reload Lyrics' : '刷新歌词缓存'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLyricsPrefs(DEFAULT_LYRICS_PREFS)}
                          className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[10.5px] text-white/60 hover:bg-white/14 hover:text-white"
                        >
                          {en ? 'Reset Defaults' : '恢复默认'}
                        </button>
                      </div>
                    </div>
                  ) : lyricsPrefs.viewMode === 'scroll' ? (
                    /* Full scrollable LRC list — zero truncation */
                    <ol className="jy-island-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto rounded-xl bg-black/35 px-3 py-2.5">
                      {liveLyrics && liveLyrics.lines.length > 0 ? (
                        liveLyrics.lines.map((line, idx) => {
                          const isCurrent = idx === liveLyrics.activeIdx;
                          return (
                            <li
                              key={`${line.timeSec}-${idx}`}
                              ref={isCurrent ? activeLyricRowRef : null}
                              className={`rounded-lg px-2 py-1 transition-colors ${lyricAlignClass} ${
                                isCurrent ? 'bg-white/[0.08] font-semibold text-white' : 'text-white/45'
                              }`}
                            >
                              <div className={`whitespace-normal break-words ${isCurrent ? lyricFontClass : lyricSubFontClass}`}>
                                {line.text}
                              </div>
                              {lyricsPrefs.showTranslation && line.translation && (
                                <div
                                  className={`mt-0.5 whitespace-normal break-words ${lyricSubFontClass}`}
                                  style={{ color: isCurrent ? `${lyricAccent}dd` : 'rgba(255,255,255,0.34)' }}
                                >
                                  {line.translation}
                                </div>
                              )}
                            </li>
                          );
                        })
                      ) : (
                        <li className={`py-4 text-[12px] text-white/50 ${lyricAlignClass}`}>
                          {en ? 'Listening · No synced lyrics yet' : '播放中 · 暂无滚动歌词'}
                        </li>
                      )}
                    </ol>
                  ) : (
                    /* Single or 3-line focus view — full word wrapping, never truncated */
                    <div className={`jy-island-scroll flex min-h-0 flex-1 flex-col justify-center gap-1.5 overflow-y-auto rounded-xl bg-black/35 px-3.5 py-2.5 ${lyricAlignClass}`}>
                      {lyricsPrefs.viewMode === 'tri' && liveLyrics?.prevLine?.text && (
                        <div className={`whitespace-normal break-words text-white/35 ${lyricSubFontClass}`}>
                          {liveLyrics.prevLine.text}
                        </div>
                      )}
                      <div className={`whitespace-normal break-words font-semibold text-white ${lyricFontClass}`}>
                        {liveLyrics?.currentLine?.text || (en ? 'Listening · No synced lyrics yet' : '播放中 · 暂无滚动歌词')}
                      </div>
                      {lyricsPrefs.showTranslation && liveLyrics?.currentLine?.translation && (
                        <div
                          className={`whitespace-normal break-words ${lyricSubFontClass}`}
                          style={{ color: `${lyricAccent}e6` }}
                        >
                          {liveLyrics.currentLine.translation}
                        </div>
                      )}
                      {lyricsPrefs.viewMode === 'tri' && lyricsPrefs.showNextLine && liveLyrics?.nextLine?.text && (
                        <div className={`whitespace-normal break-words text-white/45 ${lyricSubFontClass}`}>
                          {liveLyrics.nextLine.text}
                        </div>
                      )}
                      {!lyrics.syncedTimeline && (
                        <div className="mt-1 text-[10px] text-white/40">
                          {en ? 'Install media-control for live line-by-line sync' : '安装 media-control 可启用逐句时间轴同步'}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Time readout row */}
                  {lyricsPrefs.showProgress && lyrics.syncedTimeline && liveLyrics && lyrics.durationSec ? (
                    <div className="flex shrink-0 items-center justify-between font-mono text-[10px] tabular-nums text-white/45">
                      <span>{formatTime(liveLyrics.elapsedSec)}</span>
                      <span>
                        {lyricsPrefs.offsetMs !== 0
                          ? `${lyricsPrefs.offsetMs > 0 ? '+' : ''}${(lyricsPrefs.offsetMs / 1000).toFixed(1)}s`
                          : (lyrics.provider || 'NetEase')}
                      </span>
                      <span>{formatTime(lyrics.durationSec)}</span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.06] px-3.5 py-3 backdrop-blur-md">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl"
                      style={{ backgroundColor: `${active.accent}22`, color: active.accent }}
                    >
                      {active.waveform ? (
                        <WaveformBars color={active.accent} />
                      ) : active.aiOrb ? (
                        <span className="jy-thinking-orb h-5 w-5 rounded-full" />
                      ) : (
                        <span className="material-icons-round text-[20px]">{active.icon}</span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold" style={{ color: active.accent }}>
                        {active.label}{active.subtitle ? ` · ${active.subtitle}` : ''}
                      </div>
                      <div className="mt-0.5 truncate text-[14px] font-semibold text-white" title={active.title}>
                        {active.title}
                      </div>
                    </div>
                  </div>
                  {active.clock && (
                    <div
                      className="shrink-0 font-mono text-[22px] font-semibold tracking-tight tabular-nums"
                      style={{ color: active.accent }}
                    >
                      {active.clock}
                    </div>
                  )}
                </div>
              )}

              {active.progress !== undefined && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.round(active.progress * 100)}%`,
                      backgroundColor: active.accent,
                      transition: 'width 500ms cubic-bezier(0.32,0.72,0,1)',
                    }}
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                {lesson ? (
                  <button
                    type="button"
                    onClick={() => setExpandedView('timetable')}
                    className="flex min-w-0 items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1.5 text-[11px] text-white/75 transition-colors hover:bg-white/12"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: lessonColor }} />
                    <span className="truncate">
                      {lessonLabel} · {lesson.subject}
                    </span>
                    {lessonCompactClock && <span className="shrink-0 tabular-nums text-white/50">{lessonCompactClock}</span>}
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex shrink-0 items-center gap-1.5">
                  {active.kind === 'lyrics' && (
                    <button
                      type="button"
                      onClick={handleToggleLyrics}
                      className="rounded-full bg-rose-500/20 px-3 py-1.5 text-[11.5px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/30"
                    >
                      {en ? 'Turn Off Lyrics' : '关闭歌词'}
                    </button>
                  )}
                  {active.kind === 'focus' && (
                    <button
                      type="button"
                      disabled={stoppingFocus}
                      onClick={() => void handleStopManualFocus()}
                      className="rounded-full bg-rose-500/20 px-3 py-1.5 text-[11.5px] font-semibold text-rose-300 transition-colors hover:bg-rose-500/30 disabled:opacity-50"
                    >
                      {en ? 'Stop' : '停止专注'}
                    </button>
                  )}
                  {active.kind === 'lan-drop' && lan?.pin && (
                    <button
                      type="button"
                      onClick={handleCopyLanPin}
                      className="rounded-full bg-sky-500/20 px-3 py-1.5 text-[11.5px] font-semibold text-sky-300 transition-colors hover:bg-sky-500/30"
                    >
                      {copiedPin ? (en ? 'Copied' : '已复制') : (en ? 'Copy PIN' : '复制 PIN')}
                    </button>
                  )}
                  {active.path && (
                    <button
                      type="button"
                      onClick={() => void act({ action: 'focus-main', path: active.path })}
                      className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-[11.5px] font-semibold text-black transition-opacity hover:opacity-90"
                    >
                      {en ? 'Open in App' : '前往工作台'}
                    </button>
                  )}
                </div>
              </div>
              </div>

              {quickDock}
            </div>
          ) : (
            /* EXPANDED TODAY'S TIMETABLE VIEW */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5">
              <div className="jy-island-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain pr-0.5">
              {alertsFeed && alertsFeed.alerts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedView('alerts')}
                  className="flex shrink-0 items-center justify-between gap-2 rounded-2xl border border-rose-400/25 bg-rose-500/12 px-3 py-2 text-left transition-colors hover:bg-rose-500/20"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="material-icons-round text-[14px] text-rose-300">notifications_active</span>
                    <span className="shrink-0 text-[10px] font-semibold text-rose-200">
                      {alertsFeed.alerts[0].source}
                    </span>
                    <span className="min-w-0 truncate text-[11.5px] font-medium text-white/95">
                      {alertsFeed.alerts[0].title}
                    </span>
                  </div>
                  <span className="shrink-0 rounded-full bg-white/12 px-1.5 py-0.5 font-mono text-[10px] text-white/80">
                    {alertsFeed.totalCount > 1 ? `+${alertsFeed.totalCount - 1}` : (alertsFeed.alerts[0].badge || '→')}
                  </span>
                </button>
              )}
              {lesson && (
                <div
                  className="shrink-0 rounded-2xl border bg-white/[0.06] px-3.5 py-2.5 backdrop-blur-md"
                  style={{ borderColor: lessonChange ? `${lessonChange.color}4d` : 'rgba(255,255,255,0.08)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold" style={{ color: lessonColor }}>
                        <span>{lessonLabel}</span>
                        <span className="text-white/40">·</span>
                        <span className="font-mono text-white/60">
                          {lesson.startTime}–{lesson.endTime}
                        </span>
                        {lessonChange && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[9.5px] font-semibold"
                            style={{ backgroundColor: `${lessonChange.color}2b`, color: lessonChange.color }}
                          >
                            <span aria-hidden="true" className="material-icons-round text-[11px]">{lessonChange.icon}</span>
                            <span>{lessonChange.badge}</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[14px] font-semibold text-white">
                        {lesson.subject}
                        {lesson.room ? <span className="ml-1.5 text-[11.5px] font-normal text-white/55">{lesson.room}</span> : null}
                        {lesson.teacher ? <span className="ml-1.5 text-[11px] font-normal text-white/45">· {lesson.teacher}</span> : null}
                      </div>
                    </div>
                    {lessonClock && (
                      <div className="shrink-0 font-mono text-[18px] font-semibold tracking-tight tabular-nums text-white">
                        {lessonClock}
                      </div>
                    )}
                  </div>
                  {lessonChange && (
                    <div
                      className="mt-1.5 flex items-center justify-between gap-2 rounded-xl px-2.5 py-1 text-[11px] font-medium"
                      style={{ backgroundColor: `${lessonChange.color}1e`, color: lessonChange.color }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span aria-hidden="true" className="material-icons-round text-[13px]">{lessonChange.icon}</span>
                        <span className="min-w-0 truncate">{lessonChange.summary}</span>
                      </span>
                      <button
                        type="button"
                        disabled={confirmingBaselineId === lesson.id}
                        title={en ? 'Save this teacher/room as regular baseline and clear badge' : '确认本节当前老师/教室为常规安排，消除误报'}
                        onClick={() => void handleConfirmLessonAsBaseline(lesson)}
                        className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-white transition-colors hover:bg-white/25 disabled:opacity-40"
                      >
                        {confirmingBaselineId === lesson.id ? '…' : (en ? 'Set regular' : '设为常规')}
                      </button>
                    </div>
                  )}
                  {current && (
                    <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.round(lessonProgress * 100)}%`,
                          backgroundColor: lessonColor,
                          transition: 'width 500ms cubic-bezier(0.32,0.72,0,1)',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {timetable?.todayEntries.length ? (
                <ol className="jy-island-scroll min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
                  {timetable.todayEntries.map((item) => {
                    const isCurrent = item.id === current?.id;
                    const isPast = !isCurrent && item.endTime <= nowHHMM;
                    const itemColor = item.color || '#38bdf8';
                    const itemChange = getLessonChangeMeta(item, en);
                    return (
                      <li
                        key={item.id}
                        className={`flex flex-col gap-0.5 rounded-xl px-2.5 py-1.5 text-[12px] transition-opacity ${
                          isCurrent
                            ? 'bg-white/[0.11] font-medium text-white'
                            : itemChange
                              ? 'bg-white/[0.05] text-white/85'
                              : isPast
                                ? 'text-white/40 opacity-55'
                                : 'text-white/75'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-3 w-[3px] shrink-0 rounded-full"
                            style={{ backgroundColor: itemChange ? itemChange.color : itemColor }}
                          />
                          <time className="w-[74px] shrink-0 font-mono text-[11px] tabular-nums text-white/50">
                            {item.startTime}–{item.endTime}
                          </time>
                          <span className="min-w-0 flex-1 truncate">
                            {item.subject}
                            {item.room ? ` · ${item.room}` : ''}
                            {item.teacher ? ` · ${item.teacher}` : ''}
                          </span>
                          {itemChange && (
                            <span
                              title={itemChange.summary}
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                              style={{ backgroundColor: `${itemChange.color}28`, color: itemChange.color }}
                            >
                              {itemChange.badge}
                            </span>
                          )}
                          {isCurrent && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold"
                              style={{ backgroundColor: `${itemColor}28`, color: itemColor }}
                            >
                              {en ? 'Now' : '进行中'}
                            </span>
                          )}
                        </div>
                        {itemChange && (
                          <div
                            className="flex items-center justify-between gap-2 pl-[88px] text-[10.5px] leading-snug"
                            style={{ color: `${itemChange.color}e0` }}
                          >
                            <span className="min-w-0 truncate">{itemChange.summary}</span>
                            <button
                              type="button"
                              disabled={confirmingBaselineId === item.id}
                              title={en ? 'Save as regular baseline' : '确认为常规老师/教室，消除误报'}
                              onClick={() => void handleConfirmLessonAsBaseline(item)}
                              className="shrink-0 rounded-full bg-white/12 px-1.5 py-[1px] text-[9.5px] font-semibold text-white/90 transition-colors hover:bg-white/22 disabled:opacity-40"
                            >
                              {confirmingBaselineId === item.id ? '…' : (en ? 'Set regular' : '设为常规')}
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="py-3 text-center text-[12px] text-white/50">{noClass}</p>
              )}

              <div className="flex shrink-0 items-center justify-between pt-0.5">
                <span className="text-[10.5px] text-white/40">
                  {en ? 'Drag top bar to move · Esc to collapse' : '拖动顶部可移动 · Esc 收起'}
                </span>
                <button
                  type="button"
                  onClick={() => void act({ action: 'focus-main', path: '/focus' })}
                  className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/85 transition-colors hover:bg-white/20"
                >
                  {en ? 'Open Timetable' : '打开课表中心'}
                </button>
              </div>
              </div>

              {quickDock}
            </div>
          )}

          {windowError && (
            <p role="status" className="mt-1.5 shrink-0 text-[11px] text-amber-300">
              {windowError}
            </p>
          )}
        </section>
      )}
    </main>
  );
}
