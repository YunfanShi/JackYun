'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import DesktopDataTransfer from '@/components/desktop-data-transfer';
import { useLanguage } from '@/components/language-provider';
import { summonDesktopIsland } from '@/lib/desktop-live-activities';
import {
  CompletionLogModal,
  FreeTimeSchedulerModal,
  type CompletionTargetTask,
  type FreeTimeBlock,
} from './desktop-tasks-modals';
import { clearDesktopAiContext, dispatchDesktopAiContext } from '@/lib/desktop-ai-context';

type ScopeBucket = 'today' | 'weekly' | 'inbox';
type PriorityTier = 'must' | 'should' | 'could';
type TaskCategory = 'homework' | 'independent' | 'cue-review' | 'exam' | 'note' | 'preview' | 'other';
type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';
type ViewMode = 'list' | 'matrix' | 'schedule' | 'kanban';
type SmartListKey = 'today' | 'next7' | 'pool' | 'overdue' | 'all' | 'completed';
type SortByKey = 'smart' | 'time' | 'duration' | 'deadline';

interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
  durationMinutes?: number;
  completedAt?: string;
  createdAt?: string;
}

interface PlannerTask {
  id: string;
  title: string;
  date: string;
  scopeBucket: ScopeBucket;
  priorityTier: PriorityTier;
  isUrgent?: boolean;
  category: TaskCategory;
  status: TaskStatus;
  pinned?: boolean;
  sortOrder?: number;
  durationMinutes: number;
  actualMinutes?: number;
  pomodoroCount?: number;
  start?: string;
  endTime?: string;
  deadline?: string;
  courseId?: string;
  courseName?: string;
  courseColor?: string;
  linkedSession?: string;
  subject?: string;
  unit?: string;
  tags?: string[];
  recurrenceRule?: string;
  recurrenceLabel?: string;
  note?: string;
  postponeCount: number;
  subtasks?: TaskSubtask[];
  completedAt?: string;
}

interface TimetableCourseInfo {
  courseId: string;
  name: string;
  shortName: string;
  color: string;
  cueSubject: string;
  dueCues: number;
  weakCues: number;
  totalCues: number;
  units: string[];
  weekdays: number[];
  sessionsPerWeek: number;
  isSelfStudy: boolean;
  isActivity: boolean;
}

interface TimetableDaySession {
  sessionId: string;
  courseId: string;
  name: string;
  shortName: string;
  color: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  room: string;
  teacher: string;
  cueSubject: string;
  dueCues: number;
  isSelfStudy: boolean;
  isActivity: boolean;
  isOverridden?: boolean;
}

interface GroupedDayCourse {
  courseId: string;
  name: string;
  shortName: string;
  color: string;
  cueSubject: string;
  dueCues: number;
  isSelfStudy: boolean;
  isActivity: boolean;
  room: string;
  teacher: string;
  periodCount: number;
  totalMinutes: number;
  slots: string[];
}

interface StudySlot {
  id: string;
  kind: 'self-study' | 'free-gap' | 'evening';
  label: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

interface TimetableContext {
  date: string;
  dayOfWeek: number;
  hasTimetable: boolean;
  courses: TimetableCourseInfo[];
  daySessions: TimetableDaySession[];
  groupedDayCourses: GroupedDayCourse[];
  studySlots: StudySlot[];
}

interface DayPlan {
  availableMinutes: number;
  independentAccuracy: number | null;
  weaknessResolved: number;
  weaknessNote: string;
  memoNote: string;
  freeBlocks?: FreeTimeBlock[];
  freeBlocksSource?: 'today' | 'weekday-default' | 'preset';
  freeBlocksConfirmed?: boolean;
  hasWeekdayDefault?: boolean;
}

interface DurationEstimateEntry {
  avgActualMinutes: number;
  avgPlannedMinutes: number;
  biasPct: number;
  samples: number;
  courseId: string;
  subject: string;
  category: TaskCategory;
}

interface CompletedLogRow {
  id: string;
  title: string;
  courseName: string;
  courseColor: string;
  category: TaskCategory;
  plannedMinutes: number;
  actualMinutes: number;
  efficiencyRating: string;
  completionNote: string;
  completedAt: string;
}

interface DurationStatsSummary {
  estimates: Record<string, DurationEstimateEntry>;
  summaryRows: DurationEstimateEntry[];
  totalSamples: number;
  avgAccuracyRatio: number | null;
  todayCompletedLog: CompletedLogRow[];
  todayActualTotalMinutes: number;
}

interface PlannerBudget {
  availableMinutes: number;
  recommendedMin: number;
  recommendedMax: number;
  plannedMinutes: number;
  completedMinutes: number;
  focusedMinutesToday?: number;
  pomodorosToday?: number;
  bufferMinutes: number;
  utilizationPct: number;
  loadStatus: 'light' | 'optimal' | 'overload';
  mustMinutes: number;
  shouldMinutes: number;
  couldMinutes: number;
  categoryMinutes: Record<string, number>;
}

interface RecentDayStat {
  date: string;
  totalCount: number;
  doneCount: number;
  mustTotal: number;
  mustDone: number;
  mustRate: number | null;
  plannedMinutes: number;
  completedMinutes: number;
  focusedMinutes?: number;
}

interface PlannerState {
  date: string;
  plan: DayPlan;
  durationStats?: DurationStatsSummary;
  budget: PlannerBudget;
  metrics: {
    mustTotal: number;
    mustDone: number;
    mustCompletionRate: number | null;
    independentAccuracy: number | null;
    weaknessResolved: number;
  };
  todayTasks: PlannerTask[];
  weeklyPool: PlannerTask[];
  inboxTasks: PlannerTask[];
  upcoming7DaysTasks: PlannerTask[];
  backlogTasks: PlannerTask[];
  completedTasks: PlannerTask[];
  allActiveTasks: PlannerTask[];
  tagSummary: Array<{ tag: string; count: number }>;
  courseSummary: Array<{ key: string; label: string; color: string; count: number }>;
  timetableContext: TimetableContext;
  recent7Days: RecentDayStat[];
}

interface SmartParsedPreview {
  cleanTitle: string;
  date: string | null;
  scopeBucket: ScopeBucket | null;
  priorityTier: PriorityTier | null;
  isUrgent: boolean | null;
  category: TaskCategory | null;
  durationMinutes: number | null;
  repeatCount?: number;
  deadline: string | null;
  startTime: string | null;
  endTime: string | null;
  tags: string[];
  recurrenceRule: string;
  recurrenceLabel: string;
  matchedCourse: {
    courseId: string;
    courseName: string;
    courseColor: string;
    subject: string;
  } | null;
  tokens: Array<{ kind: string; label: string; color?: string }>;
}

type CourseActionKey = 'homework' | 'note-cue' | 'cue-review' | 'unit-practice' | 'exam' | 'preview' | 'custom';

interface CheckedCourseConfig {
  actions: CourseActionKey[];
  actionCounts: Partial<Record<CourseActionKey, number>>;
  actionDurations: Partial<Record<CourseActionKey, string>>;
  units: string[];
  customTitle: string;
  slotId: string;
  recurrencePreset: string;
  durationOverride: string;
}

interface ActiveFocusTaskSession {
  taskId: string;
  taskTitle: string;
  courseName?: string;
  courseColor?: string;
  startedAtMs: number;
  accumulatedSec: number;
  paused: boolean;
  targetMinutes: number;
  lastActivityMs: number;
  idleAutoPaused?: boolean;
  idleMinutesDetected?: number;
}

const ACTIVE_FOCUS_STORAGE_KEY = 'jackyun-tasks-active-focus-v1';
const IDLE_TIMEOUT_STORAGE_KEY = 'jackyun-tasks-idle-timeout-min-v1';

function formatStopwatch(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const COURSE_ACTIONS_ZH: Array<{
  key: CourseActionKey;
  label: string;
  minutes: number;
  tier: PriorityTier;
  icon: string;
}> = [
  { key: 'homework', label: '课后作业', minutes: 35, tier: 'must', icon: 'assignment' },
  { key: 'note-cue', label: '笔记整理 & 制卡', minutes: 25, tier: 'should', icon: 'style' },
  { key: 'cue-review', label: '到期 CUE 复习', minutes: 20, tier: 'should', icon: 'psychology' },
  { key: 'unit-practice', label: '章节专项刷题', minutes: 40, tier: 'must', icon: 'track_changes' },
  { key: 'exam', label: '限时模考', minutes: 60, tier: 'should', icon: 'timer' },
  { key: 'preview', label: '下节预习', minutes: 15, tier: 'could', icon: 'menu_book' },
  { key: 'custom', label: '自定义事项', minutes: 30, tier: 'should', icon: 'edit' },
];

const COURSE_ACTIONS_EN: typeof COURSE_ACTIONS_ZH = [
  { key: 'homework', label: 'Homework', minutes: 35, tier: 'must', icon: 'assignment' },
  { key: 'note-cue', label: 'Notes & Cards', minutes: 25, tier: 'should', icon: 'style' },
  { key: 'cue-review', label: 'Due CUE Review', minutes: 20, tier: 'should', icon: 'psychology' },
  { key: 'unit-practice', label: 'Topic Practice', minutes: 40, tier: 'must', icon: 'track_changes' },
  { key: 'exam', label: 'Timed Mock', minutes: 60, tier: 'should', icon: 'timer' },
  { key: 'preview', label: 'Class Preview', minutes: 15, tier: 'could', icon: 'menu_book' },
  { key: 'custom', label: 'Custom Task', minutes: 30, tier: 'should', icon: 'edit' },
];

const CATEGORY_META_ZH: Record<TaskCategory, { label: string; color: string; dot: string }> = {
  homework: { label: '学校作业', color: 'text-sky-500 border-sky-500/30 bg-sky-500/10', dot: 'bg-sky-500' },
  independent: { label: '专项刷题', color: 'text-violet-500 border-violet-500/30 bg-violet-500/10', dot: 'bg-violet-500' },
  'cue-review': { label: 'CUE 错题复习', color: 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10', dot: 'bg-emerald-500' },
  exam: { label: '限时模考', color: 'text-amber-500 border-amber-500/30 bg-amber-500/10', dot: 'bg-amber-500' },
  note: { label: '笔记 & 制卡', color: 'text-cyan-500 border-cyan-500/30 bg-cyan-500/10', dot: 'bg-cyan-500' },
  preview: { label: '课程预习', color: 'text-teal-500 border-teal-500/30 bg-teal-500/10', dot: 'bg-teal-500' },
  other: { label: '其他学习', color: 'text-[var(--muted-foreground)] border-[var(--card-border)] bg-[var(--background)]', dot: 'bg-zinc-400' },
};

const CATEGORY_META_EN: typeof CATEGORY_META_ZH = {
  homework: { label: 'Homework', color: 'text-sky-500 border-sky-500/30 bg-sky-500/10', dot: 'bg-sky-500' },
  independent: { label: 'Practice', color: 'text-violet-500 border-violet-500/30 bg-violet-500/10', dot: 'bg-violet-500' },
  'cue-review': { label: 'CUE Review', color: 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10', dot: 'bg-emerald-500' },
  exam: { label: 'Timed Mock', color: 'text-amber-500 border-amber-500/30 bg-amber-500/10', dot: 'bg-amber-500' },
  note: { label: 'Notes & Cards', color: 'text-cyan-500 border-cyan-500/30 bg-cyan-500/10', dot: 'bg-cyan-500' },
  preview: { label: 'Preview', color: 'text-teal-500 border-teal-500/30 bg-teal-500/10', dot: 'bg-teal-500' },
  other: { label: 'Other', color: 'text-[var(--muted-foreground)] border-[var(--card-border)] bg-[var(--background)]', dot: 'bg-zinc-400' },
};

const TIER_META_ZH: Record<PriorityTier, { title: string; short: string; subtitle: string; badge: string; ring: string; checkRing: string }> = {
  must: {
    title: 'P1 · 必做核心（Must do）',
    short: 'P1 必做',
    subtitle: '今日底线，优先保证完成',
    badge: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
    ring: 'border-rose-500/25',
    checkRing: 'border-rose-500 text-rose-500',
  },
  should: {
    title: 'P2 · 重要推进（Should do）',
    short: 'P2 尽量',
    subtitle: '稳步推进，完成后收获显著',
    badge: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
    ring: 'border-amber-500/20',
    checkRing: 'border-amber-500 text-amber-500',
  },
  could: {
    title: 'P3 · 选做机动（Could do）',
    short: 'P3 选做',
    subtitle: '有余力再做，不制造焦虑',
    badge: 'bg-sky-500/15 text-sky-500 border-sky-500/30',
    ring: 'border-[var(--card-border)]',
    checkRing: 'border-sky-500 text-sky-500',
  },
};

const TIER_META_EN: typeof TIER_META_ZH = {
  must: {
    title: 'P1 · Must Do',
    short: 'P1 Must',
    subtitle: 'Core baseline, finish first',
    badge: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
    ring: 'border-rose-500/25',
    checkRing: 'border-rose-500 text-rose-500',
  },
  should: {
    title: 'P2 · Should Do',
    short: 'P2 Should',
    subtitle: 'High-value progress',
    badge: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
    ring: 'border-amber-500/20',
    checkRing: 'border-amber-500 text-amber-500',
  },
  could: {
    title: 'P3 · Could Do',
    short: 'P3 Could',
    subtitle: 'Optional if time permits',
    badge: 'bg-sky-500/15 text-sky-500 border-sky-500/30',
    ring: 'border-[var(--card-border)]',
    checkRing: 'border-sky-500 text-sky-500',
  },
};

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(ymd: string, delta: number) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function weekdayLabel(ymd: string, isEn = false) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  return (isEn ? WEEKDAY_EN : WEEKDAY_ZH)[dt.getDay()] || '';
}

function daysBetween(fromYmd: string, toYmd: string) {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1, 12).getTime();
  const t2 = new Date(y2, m2 - 1, d2, 12).getTime();
  return Math.round((t2 - t1) / 86_400_000);
}

function hhmmAddMinutes(hhmm: string, mins: number) {
  const m = hhmm.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return '';
  const total = Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]) + mins);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

async function sqlCall<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || `请求失败（HTTP ${res.status}）`);
  return json.result as T;
}

export default function DesktopTasksPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const COURSE_ACTIONS = isEn ? COURSE_ACTIONS_EN : COURSE_ACTIONS_ZH;
  const CATEGORY_META = isEn ? CATEGORY_META_EN : CATEGORY_META_ZH;
  const TIER_META = isEn ? TIER_META_EN : TIER_META_ZH;
  const [selectedDate, setSelectedDate] = useState(todayYmd);
  const [state, setState] = useState<PlannerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Navigation & Multi-View State
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [smartList, setSmartList] = useState<SmartListKey>('today');
  const [filterCourseKey, setFilterCourseKey] = useState<string>('');
  const [filterTag, setFilterTag] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortByKey>('smart');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Panels & Drawers
  const [courseBuilderOpen, setCourseBuilderOpen] = useState(false);
  const [courseTab, setCourseTab] = useState<'today' | 'all'>('today');
  const [checkedCourses, setCheckedCourses] = useState<Record<string, CheckedCourseConfig>>({});
  const [batchTargetBucket, setBatchTargetBucket] = useState<ScopeBucket>('today');
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [seiueImporting, setSeiueImporting] = useState(false);

  const [budgetExpanded, setBudgetExpanded] = useState(false);
  const [freeTimeModalOpen, setFreeTimeModalOpen] = useState(false);
  const [autoPopupFreeTime, setAutoPopupFreeTime] = useState<boolean>(() => {
    try {
      const v = window.localStorage.getItem('jackyun-tasks-auto-free-modal');
      return v !== '0';
    } catch {
      return true;
    }
  });
  const [completingTask, setCompletingTask] = useState<CompletionTargetTask | null>(null);
  const promptedFreeDatesRef = useRef<Set<string>>(new Set());
  const [reviewDrawerOpen, setReviewDrawerOpen] = useState(false);
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [jsonImportText, setJsonImportText] = useState('');

  // Detail Inspector Drawer
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [newTagText, setNewTagText] = useState('');

  // Smart Quick-Add Bar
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
  const quickInputRef = useRef<HTMLInputElement>(null);

  // Task Multi-Select Batch Mode
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Split Modal
  const [splitTarget, setSplitTarget] = useState<PlannerTask | null>(null);
  const [splitItems, setSplitItems] = useState<Array<{ title: string; durationMinutes: number; scopeBucket: ScopeBucket }>>([]);
  const [splitting, setSplitting] = useState(false);

  // Active Focus / Count-Up Stopwatch linked to Native Focus Engine (persisted + 1h idle auto-pause)
  const [activeFocus, setActiveFocus] = useState<ActiveFocusTaskSession | null>(() => {
    try {
      const raw = window.localStorage.getItem(ACTIVE_FOCUS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<ActiveFocusTaskSession>;
      if (!parsed?.taskId || !parsed?.taskTitle) return null;
      return {
        taskId: parsed.taskId,
        taskTitle: parsed.taskTitle,
        courseName: parsed.courseName,
        courseColor: parsed.courseColor,
        startedAtMs: Number(parsed.startedAtMs) || Date.now(),
        accumulatedSec: Math.max(0, Number(parsed.accumulatedSec) || 0),
        paused: Boolean(parsed.paused),
        targetMinutes: Math.max(5, Number(parsed.targetMinutes) || 25),
        lastActivityMs: Number(parsed.lastActivityMs) || Date.now(),
        idleAutoPaused: Boolean(parsed.idleAutoPaused),
        idleMinutesDetected: parsed.idleMinutesDetected,
      };
    } catch {
      return null;
    }
  });
  const [focusElapsedSec, setFocusElapsedSec] = useState(0);
  const focusActionLock = useRef(false);
  const [focusActionBusy, setFocusActionBusy] = useState(false);
  const [idleTimeoutMin, setIdleTimeoutMin] = useState<number>(() => {
    try {
      const preference = window.localStorage.getItem(IDLE_TIMEOUT_STORAGE_KEY);
      if (preference === null) return 60;
      const v = Number(preference);
      if ([0, 30, 60, 120].includes(v)) return v;
      return 60;
    } catch {
      return 60;
    }
  });
  const lastActivityRef = useRef<number>(Date.now());

  // Daily Review / Metrics Form
  const [availInput, setAvailInput] = useState(120);
  const [accuracyInput, setAccuracyInput] = useState('');
  const [weaknessCount, setWeaknessCount] = useState(0);
  const [weaknessNote, setWeaknessNote] = useState('');
  const [memoNote, setMemoNote] = useState('');
  const [savingMemo, setSavingMemo] = useState(false);

  const autoOpenedCourseBuilderRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
  }, []);

  const loadState = useCallback(async (dateStr: string) => {
    setLoading(true);
    setError('');
    try {
      const data = await sqlCall<PlannerState>({ action: 'task-planner-state', date: dateStr });
      setState(data);
      setAvailInput(data.plan.availableMinutes);
      setAccuracyInput(data.plan.independentAccuracy === null ? '' : String(data.plan.independentAccuracy));
      setWeaknessCount(data.plan.weaknessResolved || 0);
      setWeaknessNote(data.plan.weaknessNote || '');
      setMemoNote(data.plan.memoNote || '');

      // Auto-open Visual Free-Time Selector on a fresh day before planning (if enabled and not yet confirmed today)
      if (
        autoPopupFreeTime &&
        dateStr === todayYmd() &&
        !data.plan.freeBlocksConfirmed &&
        !promptedFreeDatesRef.current.has(dateStr)
      ) {
        promptedFreeDatesRef.current.add(dateStr);
        setFreeTimeModalOpen(true);
      } else if (
        !autoOpenedCourseBuilderRef.current &&
        data.timetableContext?.hasTimetable &&
        data.todayTasks.filter((t) => t.status !== 'cancelled').length === 0
      ) {
        autoOpenedCourseBuilderRef.current = true;
        setCourseBuilderOpen(true);
        setCourseTab(data.timetableContext.groupedDayCourses.filter((c) => !c.isActivity).length > 0 ? 'today' : 'all');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载任务工作台失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState(selectedDate);
  }, [loadState, selectedDate]);

  // Global keyboard shortcuts (N: Quick-Add, C: Course Builder, Esc: Close drawers/multi-select)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.key === 'Escape') {
        if (multiSelectMode) {
          setMultiSelectMode(false);
          setSelectedTaskIds([]);
        } else if (splitTarget) {
          setSplitTarget(null);
        } else if (jsonModalOpen) {
          setJsonModalOpen(false);
        } else if (selectedTaskId) {
          setSelectedTaskId(null);
        }
        return;
      }
      if (inEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        quickInputRef.current?.focus();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setCourseBuilderOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [multiSelectMode, splitTarget, jsonModalOpen, selectedTaskId]);

  // Debounced smart quick-add preview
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

  // Persist activeFocus & idle timeout preference
  useEffect(() => {
    try {
      if (activeFocus) {
        window.localStorage.setItem(ACTIVE_FOCUS_STORAGE_KEY, JSON.stringify(activeFocus));
      } else {
        window.localStorage.removeItem(ACTIVE_FOCUS_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, [activeFocus]);

  useEffect(() => {
    try {
      window.localStorage.setItem(IDLE_TIMEOUT_STORAGE_KEY, String(idleTimeoutMin));
    } catch {
      // ignore
    }
  }, [idleTimeoutMin]);

  // Track user interactions for 1-hour idle safeguard while stopwatch is running
  useEffect(() => {
    if (!activeFocus || activeFocus.paused) return undefined;
    lastActivityRef.current = Math.max(lastActivityRef.current, activeFocus.lastActivityMs || Date.now());
    let lastMoveStamp = 0;
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const onMove = () => {
      const now = Date.now();
      if (now - lastMoveStamp >= 10_000) {
        lastMoveStamp = now;
        lastActivityRef.current = now;
      }
    };
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('wheel', onMove, { passive: true });
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('wheel', onMove);
      window.removeEventListener('mousemove', onMove);
    };
  }, [activeFocus?.taskId, activeFocus?.paused]);

  // Live Count-Up Stopwatch Ticker + Idle Auto-Timeout Guard
  useEffect(() => {
    if (!activeFocus) {
      setFocusElapsedSec(0);
      return undefined;
    }
    if (activeFocus.paused) {
      setFocusElapsedSec(Math.max(0, Math.floor(activeFocus.accumulatedSec)));
      return undefined;
    }
    const tick = () => {
      const now = Date.now();
      const idleLimitMs = idleTimeoutMin > 0 ? idleTimeoutMin * 60 * 1000 : 0;
      const idleMs = now - lastActivityRef.current;
      if (idleLimitMs > 0 && idleMs >= idleLimitMs) {
        // Auto-pause and keep only active time up to lastActivityRef (exclude forgotten idle duration)
        const validSegmentSec = Math.max(0, Math.floor((lastActivityRef.current - activeFocus.startedAtMs) / 1000));
        const validTotalSec = Math.max(0, Math.floor(activeFocus.accumulatedSec) + validSegmentSec);
        setFocusElapsedSec(validTotalSec);
        setActiveFocus((prev) => {
          if (!prev || prev.paused) return prev;
          return {
            ...prev,
            accumulatedSec: validTotalSec,
            paused: true,
            lastActivityMs: lastActivityRef.current,
            idleAutoPaused: true,
            idleMinutesDetected: Math.max(idleTimeoutMin, Math.round(idleMs / 60_000)),
          };
        });
        void fetch('/__desktop/v1/focus', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop', force: true }),
        }).catch(() => {});
        return;
      }
      const segSec = Math.max(0, Math.floor((now - activeFocus.startedAtMs) / 1000));
      setFocusElapsedSec(Math.max(0, Math.floor(activeFocus.accumulatedSec) + segSec));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeFocus, idleTimeoutMin]);

  const ttCtx = state?.timetableContext;
  const courseById = useMemo(() => {
    const map = new Map<string, TimetableCourseInfo>();
    for (const c of ttCtx?.courses || []) map.set(c.courseId, c);
    return map;
  }, [ttCtx]);

  const selectedTask = useMemo(() => {
    if (!selectedTaskId || !state) return null;
    const pool = [
      ...state.allActiveTasks,
      ...state.completedTasks,
      ...state.todayTasks,
    ];
    const seen = new Set<string>();
    for (const t of pool) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      if (t.id === selectedTaskId) return t;
    }
    return null;
  }, [selectedTaskId, state]);

  // Sync selected task (or current task list) into floating AI context so switching tasks resets stale chat
  useEffect(() => {
    if (selectedTask) {
      const lines = [
        `任务：${selectedTask.title}`,
        `学科/课程：${selectedTask.courseName || selectedTask.subject || '未指定'}`,
        selectedTask.unit ? `章节：${selectedTask.unit}` : '',
        `预计时长：${selectedTask.durationMinutes} 分钟`,
        selectedTask.deadline ? `截止日期：${selectedTask.deadline}` : '',
        selectedTask.note ? `备注：${selectedTask.note}` : '',
        selectedTask.subtasks?.length
          ? `子步骤：${selectedTask.subtasks.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.title}`).join('；')}`
          : '',
      ].filter(Boolean);
      dispatchDesktopAiContext({
        scopeKey: `task:${selectedTask.id}`,
        kind: 'task',
        context: lines.join('\n'),
        contextLabel: isEn ? `Task · ${selectedTask.title.slice(0, 22)}` : `任务 · ${selectedTask.title.slice(0, 22)}`,
        subject: selectedTask.subject || selectedTask.courseName,
        unit: selectedTask.unit,
      });
      return;
    }
    const todayCount = state?.todayTasks?.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length ?? 0;
    dispatchDesktopAiContext({
      scopeKey: `tasks:${smartList}:${selectedDate}`,
      kind: 'task',
      context: isEn
        ? `Task Workbench (${selectedDate}) · ${todayCount} active task(s) today`
        : `任务工作台（${selectedDate}）· 今日待办 ${todayCount} 项`,
      contextLabel: isEn ? `Tasks · ${selectedDate}` : `任务工作台 · ${selectedDate}`,
    });
  }, [isEn, selectedDate, selectedTask, smartList, state?.todayTasks]);

  useEffect(() => () => clearDesktopAiContext(), []);

  // Quick Add Submit (combines Smart NLP tokens + explicit form controls)
  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = quickText.trim();
    if (!raw || creating) return;
    setCreating(true);
    setError('');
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

      const created = await sqlCall<{ created: PlannerTask[] }>({
        action: 'task-create',
        tasks: tasksToCreate,
      });
      setQuickText('');
      setQuickPreview(null);
      setQuickCount(1);
      const first = created.created?.[0];
      const countText = created.created.length > 1 ? ` ${created.created.length} 项任务` : '';
      showToast(
        finalBucket === 'weekly'
          ? `已加入本周任务池${countText}`
          : finalBucket === 'inbox'
            ? `已收入收集箱${countText}`
            : `已添加${countText}至 ${finalDate === selectedDate ? '今日' : finalDate}（${TIER_META[finalTier].short} · ${finalMinutes}m）`,
      );
      await loadState(selectedDate);
      if (first && finalDate !== selectedDate && smartList === 'today') {
        showToast(`已智能排入 ${finalDate}（可在「最近 7 天」查看）`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建任务失败');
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
    setError('');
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
      const res = await sqlCall<{ created: PlannerTask[] }>({ action: 'task-create', tasks: tasksToCreate });
      setQuickBatchText('');
      setQuickBatchOpen(false);
      showToast(`已批量添加 ${res.created.length} 项学习任务`);
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量添加失败');
    } finally {
      setCreating(false);
    }
  };

  const duplicateTask = async (task: PlannerTask) => {
    setError('');
    try {
      const m = task.title.match(/^(.*?)(?:\s*#(\d+))?$/);
      const nextTitle = m && m[2] ? `${m[1]} #${Number(m[2]) + 1}` : `${task.title} #2`;
      await sqlCall({
        action: 'task-create',
        task: {
          title: nextTitle,
          date: task.date || selectedDate,
          scopeBucket: task.scopeBucket,
          priorityTier: task.priorityTier,
          isUrgent: task.isUrgent,
          category: task.category,
          durationMinutes: task.durationMinutes,
          deadline: task.deadline,
          courseId: task.courseId,
          courseName: task.courseName,
          courseColor: task.courseColor,
          subject: task.subject,
          unit: task.unit,
          tags: task.tags,
          note: task.note,
          subtasks: (task.subtasks || []).map((s) => s.title),
        },
      });
      showToast(`已复制生成「${nextTitle}」`);
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '复制任务失败');
    }
  };

  const toggleTaskSelected = (id: string) => {
    setSelectedTaskIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runBulkAction = async (op: 'done' | 'today' | 'weekly' | 'must' | 'should' | 'duplicate' | 'delete') => {
    if (bulkBusy || selectedTaskIds.length === 0) return;
    setBulkBusy(true);
    setError('');
    try {
      const taskMap = new Map<string, PlannerTask>();
      for (const t of [...(state?.allActiveTasks || []), ...(state?.completedTasks || [])]) {
        taskMap.set(t.id, t);
      }
      if (op === 'duplicate') {
        const clones = selectedTaskIds
          .map((id) => taskMap.get(id))
          .filter((t): t is PlannerTask => Boolean(t))
          .map((t) => ({
            title: `${t.title} (副本)`,
            date: t.date || selectedDate,
            scopeBucket: t.scopeBucket,
            priorityTier: t.priorityTier,
            isUrgent: t.isUrgent,
            category: t.category,
            durationMinutes: t.durationMinutes,
            courseId: t.courseId,
            courseName: t.courseName,
            courseColor: t.courseColor,
            subject: t.subject,
            unit: t.unit,
            tags: t.tags,
            subtasks: (t.subtasks || []).map((s) => s.title),
          }));
        if (clones.length > 0) await sqlCall({ action: 'task-create', tasks: clones });
        showToast(`已批量复制 ${clones.length} 项任务`);
      } else {
        for (const id of selectedTaskIds) {
          if (op === 'delete') await sqlCall({ action: 'task-delete', id });
          else if (op === 'done') await sqlCall({ action: 'task-update', id, patch: { status: 'done' } });
          else if (op === 'today') await sqlCall({ action: 'task-update', id, patch: { scopeBucket: 'today', date: selectedDate } });
          else if (op === 'weekly') await sqlCall({ action: 'task-update', id, patch: { scopeBucket: 'weekly' } });
          else if (op === 'must') await sqlCall({ action: 'task-update', id, patch: { priorityTier: 'must', isUrgent: true } });
          else if (op === 'should') await sqlCall({ action: 'task-update', id, patch: { priorityTier: 'should', isUrgent: false } });
        }
        const labelMap = { done: '标记完成', today: '移入今日', weekly: '移入周任务池', must: '设为 P1 必做', should: '设为 P2 尽量', delete: '删除' };
        showToast(`已批量${labelMap[op]} ${selectedTaskIds.length} 项任务`);
      }
      setSelectedTaskIds([]);
      setMultiSelectMode(false);
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量操作失败');
    } finally {
      setBulkBusy(false);
    }
  };

  const updateTask = async (id: string, patch: Record<string, unknown>, msg?: string) => {
    setError('');
    if (patch.status === 'done' || patch.status === 'todo' || patch.pinned !== undefined) {
      setState((prev) => {
        if (!prev) return prev;
        const patchList = (arr: PlannerTask[]) =>
          arr.map((t) =>
            t.id === id
              ? {
                  ...t,
                  ...(typeof patch.status === 'string' ? { status: patch.status as TaskStatus } : {}),
                  ...(patch.pinned !== undefined ? { pinned: Boolean(patch.pinned) } : {}),
                }
              : t,
          );
        return {
          ...prev,
          todayTasks: patchList(prev.todayTasks),
          weeklyPool: patchList(prev.weeklyPool),
          inboxTasks: patchList(prev.inboxTasks),
          upcoming7DaysTasks: patchList(prev.upcoming7DaysTasks),
          allActiveTasks: patchList(prev.allActiveTasks),
          completedTasks: patchList(prev.completedTasks),
        };
      });
    }
    try {
      const res = await sqlCall<{ task: PlannerTask; nextRecurringTask?: PlannerTask }>({ action: 'task-update', id, patch });
      if (res.nextRecurringTask) {
        showToast(`已完成！并按循环规则自动生成下次任务（${res.nextRecurringTask.date}）`);
      } else if (msg) {
        showToast(msg);
      }
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新任务失败');
      await loadState(selectedDate);
    }
  };

  const deleteTask = async (id: string) => {
    setError('');
    try {
      await sqlCall({ action: 'task-delete', id });
      if (selectedTaskId === id) setSelectedTaskId(null);
      showToast('已删除任务');
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除任务失败');
    }
  };

  // Subtask Checklist Operations (with instant optimistic UI update)
  const handleSubtaskOp = async (taskId: string, subAction: 'add' | 'toggle' | 'delete', opts: { subtaskId?: string; title?: string; done?: boolean } = {}) => {
    if (subAction === 'toggle' && opts.subtaskId) {
      setState((prev) => {
        if (!prev) return prev;
        const toggleInList = (arr: PlannerTask[]) =>
          arr.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  subtasks: (t.subtasks || []).map((s) =>
                    s.id === opts.subtaskId ? { ...s, done: opts.done !== undefined ? opts.done : !s.done } : s,
                  ),
                }
              : t,
          );
        return {
          ...prev,
          todayTasks: toggleInList(prev.todayTasks),
          weeklyPool: toggleInList(prev.weeklyPool),
          inboxTasks: toggleInList(prev.inboxTasks),
          upcoming7DaysTasks: toggleInList(prev.upcoming7DaysTasks),
          allActiveTasks: toggleInList(prev.allActiveTasks),
        };
      });
    }
    try {
      await sqlCall({
        action: 'task-subtask',
        taskId,
        subAction,
        ...opts,
      });
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '子任务操作失败');
      await loadState(selectedDate);
    }
  };

  // Course-Driven Task Builder Helpers
  const toggleCourseChecked = (courseId: string) => {
    setCheckedCourses((prev) => {
      const next = { ...prev };
      if (next[courseId]) {
        delete next[courseId];
      } else {
        const c = courseById.get(courseId);
        const defaultActions: CourseActionKey[] = c && c.dueCues > 0 ? ['homework', 'cue-review'] : ['homework'];
        next[courseId] = {
          actions: defaultActions,
          actionCounts: {},
          actionDurations: {},
          units: [],
          customTitle: '',
          slotId: '',
          recurrencePreset: 'none',
          durationOverride: '',
        };
      }
      return next;
    });
  };

  const toggleCourseAction = (courseId: string, actKey: CourseActionKey) => {
    setCheckedCourses((prev) => {
      const cur = prev[courseId];
      if (!cur) return prev;
      const exists = cur.actions.includes(actKey);
      const nextActions = exists ? cur.actions.filter((a) => a !== actKey) : [...cur.actions, actKey];
      return {
        ...prev,
        [courseId]: {
          ...cur,
          actions: nextActions.length > 0 ? nextActions : [actKey],
        },
      };
    });
  };

  const patchCheckedCourse = (courseId: string, patch: Partial<CheckedCourseConfig>) => {
    setCheckedCourses((prev) => {
      if (!prev[courseId]) return prev;
      return { ...prev, [courseId]: { ...prev[courseId], ...patch } };
    });
  };

  const toggleCourseUnit = (courseId: string, unitName: string) => {
    setCheckedCourses((prev) => {
      const cur = prev[courseId];
      if (!cur) return prev;
      const exists = cur.units.includes(unitName);
      return {
        ...prev,
        [courseId]: {
          ...cur,
          units: exists ? cur.units.filter((u) => u !== unitName) : [...cur.units, unitName].slice(0, 8),
        },
      };
    });
  };

  const setCourseActionCount = (courseId: string, actKey: CourseActionKey, count: number) => {
    const safe = Math.min(10, Math.max(1, Math.round(count) || 1));
    setCheckedCourses((prev) => {
      const cur = prev[courseId];
      if (!cur) return prev;
      return {
        ...prev,
        [courseId]: {
          ...cur,
          actionCounts: { ...cur.actionCounts, [actKey]: safe },
        },
      };
    });
  };

  const setCourseActionDuration = (courseId: string, actKey: CourseActionKey, durStr: string) => {
    setCheckedCourses((prev) => {
      const cur = prev[courseId];
      if (!cur) return prev;
      return {
        ...prev,
        [courseId]: {
          ...cur,
          actionDurations: { ...cur.actionDurations, [actKey]: durStr },
        },
      };
    });
  };

  const selectAllCoreTodayCourses = () => {
    const list = (courseTab === 'today' ? ttCtx?.groupedDayCourses : ttCtx?.courses) || [];
    const next: Record<string, CheckedCourseConfig> = {};
    for (const item of list) {
      if (item.isSelfStudy || item.isActivity) continue;
      const c = courseById.get(item.courseId);
      next[item.courseId] = {
        actions: c && c.dueCues > 0 ? ['homework', 'cue-review'] : ['homework'],
        actionCounts: {},
        actionDurations: {},
        units: [],
        customTitle: '',
        slotId: '',
        recurrencePreset: 'none',
        durationOverride: '',
      };
    }
    setCheckedCourses(next);
  };

  const checkedSummary = useMemo(() => {
    let taskCount = 0;
    let totalMinutes = 0;
    for (const cfg of Object.values(checkedCourses)) {
      const unitFactor = Math.max(1, cfg.units.length);
      for (const act of cfg.actions) {
        if (act === 'custom' && !cfg.customTitle.trim()) continue;
        const cnt = Math.min(10, Math.max(1, Number(cfg.actionCounts[act]) || 1));
        const perActDur = Number(cfg.actionDurations[act]);
        const fallbackOverride = Number(cfg.durationOverride);
        const tpl = COURSE_ACTIONS.find((a) => a.key === act);
        const dur = perActDur > 0 ? perActDur : (fallbackOverride > 0 ? fallbackOverride : (tpl?.minutes || 30));
        taskCount += cnt * unitFactor;
        totalMinutes += dur * cnt * unitFactor;
      }
    }
    return { courseCount: Object.keys(checkedCourses).length, taskCount, totalMinutes };
  }, [checkedCourses]);

  const submitCheckedCourses = async (bucketOverride?: ScopeBucket) => {
    if (batchSubmitting || checkedSummary.taskCount === 0) return;
    setBatchSubmitting(true);
    setError('');
    try {
      const slotMap = new Map((ttCtx?.studySlots || []).map((s) => [s.id, s]));
      const targetBucket = bucketOverride || batchTargetBucket;
      const items = Object.entries(checkedCourses).map(([courseId, cfg]) => {
        const slot = cfg.slotId ? slotMap.get(cfg.slotId) : undefined;
        const dur = Number(cfg.durationOverride);
        const parsedActionDurations: Record<string, number> = {};
        for (const [k, v] of Object.entries(cfg.actionDurations)) {
          const n = Number(v);
          if (n > 0) parsedActionDurations[k] = Math.min(360, Math.max(5, Math.round(n)));
        }
        return {
          courseId,
          actions: cfg.actions,
          actionCounts: cfg.actionCounts,
          actionDurations: parsedActionDurations,
          ...(cfg.units.length > 0 ? { units: cfg.units } : {}),
          customTitle: cfg.customTitle || undefined,
          scopeBucket: targetBucket,
          ...(dur > 0 ? { durationMinutes: dur } : {}),
          ...(slot ? { start: slot.startTime } : {}),
          ...(cfg.recurrencePreset && cfg.recurrencePreset !== 'none' ? { recurrencePreset: cfg.recurrencePreset } : {}),
        };
      });
      const res = await sqlCall<{ created: PlannerTask[] }>({
        action: 'task-batch-from-courses',
        date: selectedDate,
        scopeBucket: targetBucket,
        items,
      });
      setCheckedCourses({});
      setCourseBuilderOpen(false);
      showToast(`已根据勾选课程生成 ${res.created.length} 项学习任务（含可执行检查项）`);
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量生成课程任务失败');
    } finally {
      setBatchSubmitting(false);
    }
  };

  const runFocusAction = async (action: () => Promise<void>, fallback: string) => {
    if (focusActionLock.current) return;
    focusActionLock.current = true;
    setFocusActionBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      focusActionLock.current = false;
      setFocusActionBusy(false);
    }
  };

  // The task stopwatch works even when the optional native focus guard is unavailable.
  const sendNativeFocus = async (body: Record<string, unknown>) => {
    await fetch('/__desktop/v1/focus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  };

  const startTaskFocus = async (task: PlannerTask, pomoMinutes = 25) => {
    if (activeFocus) return;
    await runFocusAction(async () => {
      const targetMin = Math.min(180, Math.max(5, pomoMinutes || task.durationMinutes || 25));
      await sqlCall({ action: 'task-update', id: task.id, patch: { status: 'in_progress' } });
      const now = Date.now();
      lastActivityRef.current = now;
      setActiveFocus({
        taskId: task.id,
        taskTitle: task.title,
        courseName: task.courseName || task.subject,
        courseColor: task.courseColor,
        startedAtMs: now,
        accumulatedSec: 0,
        paused: false,
        targetMinutes: targetMin,
        lastActivityMs: now,
        idleAutoPaused: false,
      });
      summonDesktopIsland();
      await sendNativeFocus({
        action: 'start',
        minutes: targetMin,
        label: [task.courseName, task.title].filter(Boolean).join(' · '),
      });
      showToast(isEn ? `Started focus: ${task.title}` : `已开启正计时专注：${task.title}`);
      await loadState(selectedDate);
    }, isEn ? 'Could not start the focus timer.' : '启动专注计时失败');
  };

  const pauseFocusAt = (session: ActiveFocusTaskSession, now: number) => {
    const validEnd = idleTimeoutMin > 0 && now - lastActivityRef.current >= idleTimeoutMin * 60_000
      ? lastActivityRef.current
      : now;
    const segment = session.paused ? 0 : Math.max(0, Math.floor((validEnd - session.startedAtMs) / 1000));
    const accumulatedSec = Math.floor(session.accumulatedSec) + segment;
    setFocusElapsedSec(accumulatedSec);
    setActiveFocus({ ...session, paused: true, accumulatedSec, lastActivityMs: now });
    return accumulatedSec;
  };

  const togglePauseTaskFocus = async () => {
    if (!activeFocus) return;
    await runFocusAction(async () => {
      const now = Date.now();
      if (!activeFocus.paused) {
        pauseFocusAt(activeFocus, now);
        await sendNativeFocus({ action: 'stop', force: true });
        return;
      }
      lastActivityRef.current = now;
      setActiveFocus({
        ...activeFocus,
        startedAtMs: now,
        paused: false,
        lastActivityMs: now,
        idleAutoPaused: false,
        idleMinutesDetected: undefined,
      });
      summonDesktopIsland();
      await sendNativeFocus({
        action: 'start',
        minutes: Math.max(5, activeFocus.targetMinutes - Math.floor(activeFocus.accumulatedSec / 60)),
        label: [activeFocus.courseName, activeFocus.taskTitle].filter(Boolean).join(' · '),
      });
    }, isEn ? 'Could not change the focus timer.' : '切换专注计时状态失败');
  };

  const cancelTaskFocus = async () => {
    if (!activeFocus) return;
    await runFocusAction(async () => {
      await sqlCall({ action: 'task-update', id: activeFocus.taskId, patch: { status: 'todo' } });
      setActiveFocus(null);
      if (!activeFocus.paused) await sendNativeFocus({ action: 'stop', force: true });
      showToast(isEn ? 'Session discarded. The task is back in To Do.' : '已放弃本次计时，任务已回到待办');
      await loadState(selectedDate);
    }, isEn ? 'Could not discard the focus timer.' : '放弃专注计时失败');
  };

  const stopAndLogFocus = async (markDone: boolean) => {
    if (!activeFocus) return;
    await runFocusAction(async () => {
      const elapsedSec = pauseFocusAt(activeFocus, Date.now());
      const elapsedMinutes = Math.round(elapsedSec / 60);
      if (!activeFocus.paused) await sendNativeFocus({ action: 'stop', force: true });
      await sqlCall({
        action: 'task-log-focus',
        id: activeFocus.taskId,
        minutes: elapsedMinutes,
        completedPomodoro: elapsedSec >= activeFocus.targetMinutes * 60 * 0.8,
        markDone,
        returnToTodo: !markDone,
      });
      setActiveFocus(null);
      const taskFeedback = markDone
        ? (isEn ? 'Task completed.' : '任务已完成')
        : (isEn ? 'Task returned to To Do.' : '任务已回到待办');
      const timeFeedback = elapsedMinutes > 0
        ? (isEn ? `Saved ${elapsedMinutes} min of focus.` : `已记录 ${elapsedMinutes} 分钟专注`)
        : (isEn ? 'Less than 1 minute of focus.' : '本次专注不足 1 分钟');
      showToast(`${taskFeedback} · ${timeFeedback}`);
      await loadState(selectedDate);
    }, isEn ? 'Could not save the focus record.' : '保存专注记录失败');
  };

  const importSeiueTodos = async () => {
    if (seiueImporting) return;
    setSeiueImporting(true);
    setError('');
    try {
      const res = await fetch('/__desktop/v1/seiue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync-tasks', targetDate: selectedDate }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || (isEn ? 'Failed to import SEIUE assignments.' : '导入 SEIUE 作业失败，请先在日程页连接 SEIUE。'));
      }
      const imported = Number(data?.result?.importedCount ?? 0);
      const skipped = Number(data?.result?.skippedCount ?? 0);
      const total = Number(data?.result?.totalConsidered ?? 0);
      if (total === 0) {
        showToast(isEn ? 'No pending SEIUE assignments right now.' : '当前 SEIUE 没有待完成的作业或待办。');
      } else if (imported > 0) {
        showToast(
          isEn
            ? `Imported ${imported} SEIUE assignment(s)${skipped > 0 ? ` (${skipped} already existed)` : ''}`
            : `已从 SEIUE 导入 ${imported} 项待办作业${skipped > 0 ? `（跳过 ${skipped} 项已存在）` : ''}`,
        );
      } else {
        showToast(isEn ? `All ${skipped} SEIUE assignment(s) are already in your workbench.` : `全部 ${skipped} 项 SEIUE 待办均已在任务工作台中。`);
      }
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : (isEn ? 'SEIUE import failed.' : '导入 SEIUE 作业失败'));
    } finally {
      setSeiueImporting(false);
    }
  };

  const applyEveningTemplate = async () => {
    setError('');
    try {
      await sqlCall({ action: 'task-day-plan-save', date: selectedDate, plan: { availableMinutes: 120 } });
      await sqlCall({
        action: 'task-create',
        tasks: [
          { title: '学校课后作业（优先临近截止日期）', date: selectedDate, scopeBucket: 'today', priorityTier: 'must', isUrgent: true, category: 'homework', durationMinutes: 40, subtasks: ['核对各科作业清单', '限时独立完成并订正'] },
          { title: '核心学科专项独立解题（陌生题思考+归因）', date: selectedDate, scopeBucket: 'today', priorityTier: 'must', isUrgent: false, category: 'independent', durationMinutes: 30, subtasks: ['闭卷限时完成 2 道大题', '对照评分标准记录失分点'] },
          { title: '到期 CUE / 错题间隔复习', date: selectedDate, scopeBucket: 'today', priorityTier: 'should', isUrgent: false, category: 'cue-review', durationMinutes: 20, type: 'cue-review' },
        ],
      });
      showToast('已套用 120 分钟晚间黄金模板（排满 90m = 75%，预留 30m 机动缓冲）');
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '套用模板失败');
    }
  };

  const saveFreeBlocks = async (blocks: FreeTimeBlock[], saveAsWeekdayDefault: boolean) => {
    setError('');
    try {
      const totalMin = blocks.reduce((s, b) => s + b.durationMinutes, 0);
      await sqlCall({
        action: 'task-day-plan-save',
        date: selectedDate,
        plan: {
          freeBlocks: blocks,
          freeBlocksConfirmed: true,
          availableMinutes: totalMin > 0 ? totalMin : availInput,
          saveAsWeekdayDefault,
        },
      });
      setFreeTimeModalOpen(false);
      showToast(
        saveAsWeekdayDefault
          ? `已保存今日空余时间（${totalMin}m）并设为每周${weekdayLabel(selectedDate)}默认`
          : `已更新今日空余时间（共 ${totalMin}m，${blocks.length} 个时段）`,
      );
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存空余时间失败');
    }
  };

  const getHistoricalEstimate = (courseId: string, actKey: CourseActionKey): DurationEstimateEntry | null => {
    const estMap = state?.durationStats?.estimates;
    if (!estMap) return null;
    const catMap: Record<CourseActionKey, TaskCategory> = {
      homework: 'homework',
      'note-cue': 'note',
      'cue-review': 'cue-review',
      'unit-practice': 'independent',
      exam: 'exam',
      preview: 'preview',
      custom: 'other',
    };
    const cat = catMap[actKey] || 'other';
    return estMap[`course:${courseId}:${cat}`] || estMap[`cat:${cat}`] || null;
  };

  const saveBudgetMinutes = async (mins: number) => {
    const safe = Math.min(600, Math.max(30, Number(mins) || 120));
    setAvailInput(safe);
    try {
      await sqlCall({ action: 'task-day-plan-save', date: selectedDate, plan: { availableMinutes: safe } });
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存时间预算失败');
    }
  };

  const saveDailyMetrics = async () => {
    setSavingMemo(true);
    setError('');
    try {
      await sqlCall({
        action: 'task-day-plan-save',
        date: selectedDate,
        plan: {
          availableMinutes: availInput,
          independentAccuracy: accuracyInput.trim() === '' ? null : Number(accuracyInput),
          weaknessResolved: weaknessCount,
          weaknessNote,
          memoNote,
        },
      });
      showToast('今日效率指标与 MEMO 已保存至本机 SQLite');
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存复盘失败');
    } finally {
      setSavingMemo(false);
    }
  };

  const openSplitDialog = (task: PlannerTask) => {
    const half = Math.max(15, Math.round(task.durationMinutes / 2 / 5) * 5);
    setSplitTarget(task);
    setSplitItems([
      { title: `${task.title}（第 1 部分）`, durationMinutes: half, scopeBucket: 'today' },
      { title: `${task.title}（第 2 部分）`, durationMinutes: Math.max(15, task.durationMinutes - half), scopeBucket: 'weekly' },
    ]);
  };

  const confirmSplit = async () => {
    if (!splitTarget || splitting) return;
    const valid = splitItems.filter((x) => x.title.trim());
    if (valid.length < 2) {
      setError('请至少保留 2 条非空子任务');
      return;
    }
    setSplitting(true);
    try {
      await sqlCall({
        action: 'task-split',
        id: splitTarget.id,
        subtasks: valid.map((item) => ({ ...item, date: selectedDate })),
      });
      setSplitTarget(null);
      showToast(`已拆分为 ${valid.length} 条独立可执行任务`);
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '拆分任务失败');
    } finally {
      setSplitting(false);
    }
  };

  const askAiToBreakDown = (task: PlannerTask) => {
    window.dispatchEvent(
      new CustomEvent('jackyun-desktop-ai-ask', {
        detail: {
          prompt: `这项学习任务预计 ${task.durationMinutes} 分钟，请帮我拆成 3–4 个可勾选的执行检查项（每步 10–25 分钟、有明确完成标准），并指出最容易卡壳的复习要点。`,
          scopeKey: `task:${task.id}`,
          kind: 'task',
          context: [
            `任务：${task.title}`,
            `课程/学科：${task.courseName || task.subject || '未指定'}`,
            task.unit ? `章节：${task.unit}` : '',
            `分类：${(CATEGORY_META[task.category] || CATEGORY_META.other).label}`,
            task.deadline ? `截止日期：${task.deadline}` : '',
            task.note ? `备注：${task.note}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          contextLabel: `任务拆解 · ${task.title.slice(0, 22)}`,
          autoSend: true,
          subject: task.subject || task.courseName,
          unit: task.unit,
        },
      }),
    );
  };

  const tasksTransferPrompt = isEn
    ? 'Convert my notes into JSON only, without Markdown fences. Return {"tasks":[{"title":"Read chapter 3","date":"YYYY-MM-DD","durationMinutes":25,"priorityTier":"should","subject":"Physics"}]}. Each task must have a non-empty title, use 5–360 minutes and a valid date. Use priorityTier must, should or could. Return at most 50 tasks. Do not invent task IDs.'
    : '将我提供的内容整理为纯 JSON，不要使用 Markdown 代码块。格式：{"tasks":[{"title":"复习第三章","date":"YYYY-MM-DD","durationMinutes":25,"priorityTier":"should","subject":"物理"}]}。每条必须有非空标题，日期使用 YYYY-MM-DD，时长为 5–360 分钟，优先级只能是 must、should、could。最多 50 条。不要编造任务 ID。';
  const exportTasksJson = () => JSON.stringify({
    exportedAt: new Date().toISOString(),
    date: selectedDate,
    tasks: state?.allActiveTasks ?? [],
  }, null, 2);

  const handleImportTasksJson = async () => {
    setError('');
    try {
      const parsed = JSON.parse(jsonImportText.trim());
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.tasks) ? parsed.tasks : Array.isArray(parsed?.manualTasks) ? parsed.manualTasks : null;
      if (!arr || arr.length === 0) {
        setError('JSON 中未找到有效的 tasks / manualTasks 数组');
        return;
      }
      if (arr.length > 50) throw new Error(isEn ? 'Import at most 50 tasks at a time.' : '单次最多导入 50 条任务。');
      for (const [index, task] of arr.entries()) {
        if (!task || typeof task !== 'object' || Array.isArray(task) || typeof task.title !== 'string' || !task.title.trim()) {
          throw new Error(isEn ? `Task ${index + 1} needs a title.` : `第 ${index + 1} 条任务缺少标题。`);
        }
        if (task.title.trim().length > 160) {
          throw new Error(isEn ? `Task ${index + 1}: title exceeds 160 characters.` : `第 ${index + 1} 条任务的标题超过 160 字。`);
        }
        if (task.date !== undefined) {
          const date = typeof task.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(task.date)
            ? new Date(`${task.date}T00:00:00Z`)
            : null;
          if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== task.date) {
            throw new Error(isEn ? `Task ${index + 1}: invalid date.` : `第 ${index + 1} 条任务的日期无效，请使用 YYYY-MM-DD。`);
          }
        }
        if (task.durationMinutes !== undefined && (!Number.isInteger(task.durationMinutes) || task.durationMinutes < 5 || task.durationMinutes > 360)) {
          throw new Error(isEn ? `Task ${index + 1}: duration must be an integer from 5 to 360 minutes.` : `第 ${index + 1} 条任务的时长须为 5–360 分钟的整数。`);
        }
        if (task.priorityTier !== undefined && !['must', 'should', 'could'].includes(task.priorityTier)) {
          throw new Error(isEn ? `Task ${index + 1}: invalid priority.` : `第 ${index + 1} 条任务的优先级须为 must、should 或 could。`);
        }
      }
      const res = await sqlCall<{ created: PlannerTask[] }>({ action: 'task-create', tasks: arr });
      setJsonImportText('');
      setJsonModalOpen(false);
      showToast(`已导入 ${res.created.length} 条任务（自动跳过重复 ID，未覆盖已有数据）`);
      await loadState(selectedDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入任务 JSON 失败，请检查格式');
    }
  };

  // Filtered & Sorted Tasks for Active Smart List / Course / Tag / Search
  const filteredTasks = useMemo(() => {
    if (!state) return [];
    let baseList: PlannerTask[];
    if (filterCourseKey || filterTag || searchQuery.trim()) {
      baseList = state.allActiveTasks;
    } else {
      switch (smartList) {
        case 'today':
          baseList = state.todayTasks.filter((t) => t.status !== 'cancelled');
          break;
        case 'next7':
          baseList = [
            ...state.todayTasks.filter((t) => t.status !== 'cancelled'),
            ...state.upcoming7DaysTasks,
          ];
          break;
        case 'pool':
          baseList = [...state.inboxTasks, ...state.weeklyPool];
          break;
        case 'overdue':
          baseList = state.backlogTasks;
          break;
        case 'completed':
          baseList = state.completedTasks;
          break;
        case 'all':
        default:
          baseList = state.allActiveTasks;
          break;
      }
    }

    if (filterCourseKey) {
      baseList = baseList.filter((t) => (t.courseId || t.subject) === filterCourseKey);
    }
    if (filterTag) {
      baseList = baseList.filter((t) => Array.isArray(t.tags) && t.tags.includes(filterTag));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      baseList = baseList.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.courseName || '').toLowerCase().includes(q) ||
          (t.subject || '').toLowerCase().includes(q) ||
          (t.unit || '').toLowerCase().includes(q) ||
          (t.note || '').toLowerCase().includes(q) ||
          (t.tags || []).some((tg) => tg.toLowerCase().includes(q)),
      );
    }

    const tierRank: Record<PriorityTier, number> = { must: 0, should: 1, could: 2 };
    return [...baseList].sort((a, b) => {
      if ((a.status === 'done') !== (b.status === 'done')) return a.status === 'done' ? 1 : -1;
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      if (sortBy === 'time') {
        return (a.start || '99:99').localeCompare(b.start || '99:99') || tierRank[a.priorityTier] - tierRank[b.priorityTier];
      }
      if (sortBy === 'duration') {
        return b.durationMinutes - a.durationMinutes;
      }
      if (sortBy === 'deadline') {
        return (a.deadline || '9999-99-99').localeCompare(b.deadline || '9999-99-99');
      }
      return (
        tierRank[a.priorityTier] - tierRank[b.priorityTier] ||
        (Number(b.isUrgent) - Number(a.isUrgent)) ||
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      );
    });
  }, [state, smartList, filterCourseKey, filterTag, searchQuery, sortBy]);

  // Eisenhower 4-Quadrant Grouping (TickTick Matrix View)
  const matrixQuadrants = useMemo(() => {
    const active = filteredTasks.filter((t) => t.status !== 'cancelled');
    const isTaskUrgent = (t: PlannerTask) => {
      if (t.isUrgent !== undefined) return Boolean(t.isUrgent);
      if (t.deadline && t.deadline <= addDays(selectedDate, 1)) return true;
      return t.priorityTier === 'must';
    };
    const isTaskImportant = (t: PlannerTask) => t.priorityTier === 'must' || t.priorityTier === 'should';

    return {
      q1: active.filter((t) => isTaskImportant(t) && isTaskUrgent(t)),
      q2: active.filter((t) => isTaskImportant(t) && !isTaskUrgent(t)),
      q3: active.filter((t) => !isTaskImportant(t) && isTaskUrgent(t)),
      q4: active.filter((t) => !isTaskImportant(t) && !isTaskUrgent(t)),
    };
  }, [filteredTasks, selectedDate]);

  const budget = state?.budget;
  const loadBadgeCls =
    budget?.loadStatus === 'overload'
      ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
      : budget?.loadStatus === 'optimal'
        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
        : 'bg-sky-500/15 text-sky-500 border-sky-500/30';

  // Reusable Task Card Renderer (compact=true stacks actions below title so multi-column Matrix/Kanban cards never squish text)
  const renderTaskRow = (task: PlannerTask, compact = false) => {
    const subs = task.subtasks || [];
    const subDone = subs.filter((s) => s.done).length;
    const isSelected = selectedTaskId === task.id;
    const isFocusingThis = activeFocus?.taskId === task.id;
    const ddlDiff = task.deadline ? daysBetween(selectedDate, task.deadline) : null;
    const catMeta = CATEGORY_META[task.category] || CATEGORY_META.other;
    const tierMeta = TIER_META[task.priorityTier] || TIER_META.should;

    const actionButtons = (
      <div className="flex shrink-0 flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {task.status !== 'done' && (
          isFocusingThis ? (
            <div className="inline-flex items-center gap-1">
              <span
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 font-mono text-[11px] font-bold ${
                  activeFocus?.paused
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${activeFocus?.paused ? 'bg-amber-500' : 'animate-pulse bg-emerald-500'}`} />
                <span>{formatStopwatch(focusElapsedSec)}</span>
              </span>
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void togglePauseTaskFocus()}
                title={activeFocus?.paused ? (isEn ? 'Resume timer' : '继续正计时') : (isEn ? 'Pause timer (keeps elapsed seconds)' : '暂停正计时（保留当前秒数）')}
                className={`inline-flex items-center gap-0.5 whitespace-nowrap rounded-lg border px-2 py-1 text-[10px] font-semibold text-white transition-colors ${
                  activeFocus?.paused
                    ? 'border-sky-500 bg-sky-500 hover:bg-sky-600'
                    : 'border-emerald-500 bg-emerald-500 hover:bg-emerald-600'
                }`}
              >
                <span className="material-icons-round text-[13px]">{activeFocus?.paused ? 'play_arrow' : 'pause'}</span>
                <span>{activeFocus?.paused ? (isEn ? 'Resume' : '继续') : (isEn ? 'Pause' : '暂停')}</span>
              </button>
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void stopAndLogFocus(false)}
                title={isEn ? 'Finish session and log minutes to task' : '结束本次计时并将已学分钟数累加到任务，稍后可分段再做'}
                className="inline-flex items-center whitespace-nowrap rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[10px] font-semibold text-[var(--foreground)] hover:border-emerald-500/40 hover:text-emerald-500"
              >
                {isEn ? 'Save & Stop' : '记时结束'}
              </button>
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void cancelTaskFocus()}
                title={isEn ? 'Discard timer (do not log)' : '放弃本次计时（不计入时长）'}
                className="inline-flex items-center whitespace-nowrap rounded-lg border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-500 transition-colors hover:bg-rose-500/20"
              >
                {isEn ? 'Cancel' : '取消'}
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={focusActionBusy || Boolean(activeFocus)}
                onClick={() => void startTaskFocus(task, Math.min(45, task.durationMinutes))}
                title={activeFocus
                  ? (isEn ? 'Finish or discard the current session first' : '请先保存或放弃当前专注')
                  : (isEn ? 'Start focus timer' : '开启专注计时并记录耗时')}
                className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[10px] font-semibold text-[var(--foreground)] opacity-85 transition-colors hover:border-emerald-500/50 hover:text-emerald-500 group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="material-icons-round text-[13px]">play_arrow</span>
                <span>{isEn ? 'Focus' : '专注'}</span>
              </button>
              {task.status === 'in_progress' && (
                <button
                  type="button"
                  onClick={() => void updateTask(task.id, { status: 'todo' }, isEn ? 'Moved to To Do' : '已移回待办')}
                  title={isEn ? 'Move this task to To Do' : '将这项任务移回待办'}
                  className="inline-flex items-center whitespace-nowrap rounded-lg border border-[var(--card-border)] px-1.5 py-1 text-[10px] font-medium text-[var(--muted-foreground)] hover:border-rose-500/40 hover:text-rose-500"
                >
                  {isEn ? 'To Do' : '移回待办'}
                </button>
              )}
            </div>
          )
        )}
        {task.category === 'cue-review' && task.status !== 'done' && (
          <Link
            href="/schedule"
            className="whitespace-nowrap rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-500 hover:bg-emerald-500/20"
          >
            去复习
          </Link>
        )}
        {task.scopeBucket !== 'today' && task.status !== 'done' && (
          <button
            type="button"
            onClick={() => void updateTask(task.id, { scopeBucket: 'today', date: selectedDate }, '已选入今日清单')}
            className="whitespace-nowrap rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[10px] font-medium hover:border-[var(--foreground)]/40"
          >
            → 今日
          </button>
        )}
        <button
          type="button"
          title="再刷一份（复制任务）"
          onClick={() => void duplicateTask(task)}
          className="whitespace-nowrap rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-1.5 py-1 text-[10px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
        >
          +1
        </button>
        <button
          type="button"
          aria-label={`编辑任务详情：${task.title}`}
          onClick={() => setSelectedTaskId((cur) => (cur === task.id ? null : task.id))}
          className={`whitespace-nowrap rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors ${
            isSelected
              ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
              : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          详情
        </button>
      </div>
    );

    const isBulkChecked = selectedTaskIds.includes(task.id);
    return (
      <div
        key={task.id}
        onClick={() => {
          if (multiSelectMode) {
            toggleTaskSelected(task.id);
          } else {
            setSelectedTaskId((cur) => (cur === task.id ? null : task.id));
          }
        }}
        className={`group cursor-pointer rounded-xl border px-3 py-2.5 text-xs transition-all ${
          multiSelectMode && isBulkChecked
            ? 'border-[var(--brand)] bg-[var(--brand)]/10 ring-1 ring-[var(--brand)]/35'
            : isSelected
              ? 'border-[var(--brand)] bg-[var(--brand)]/[0.06] ring-1 ring-[var(--brand)]/30'
              : isFocusingThis
                ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
                : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--foreground)]/25'
        } ${task.status === 'done' ? 'opacity-60' : ''}`}
      >
        <div className={compact ? 'space-y-2' : 'flex items-start justify-between gap-3'}>
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            {multiSelectMode ? (
              <input
                type="checkbox"
                aria-label={`多选任务：${task.title}`}
                checked={isBulkChecked}
                onChange={() => toggleTaskSelected(task.id)}
                onClick={(e) => e.stopPropagation()}
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--brand)]"
              />
            ) : (
              /* TickTick Priority-Colored Checkbox (asks actual minutes on completion) */
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (task.status === 'done') {
                    void updateTask(task.id, { status: 'todo' });
                  } else {
                    setCompletingTask({
                      id: task.id,
                      title: task.title,
                      courseName: task.courseName || task.subject,
                      courseColor: task.courseColor,
                      durationMinutes: task.durationMinutes,
                      actualMinutes: task.actualMinutes,
                    });
                  }
                }}
                aria-label="切换任务完成状态"
                className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border-2 transition-colors ${
                  task.status === 'done'
                    ? 'border-emerald-500 bg-emerald-500 text-white'
                    : tierMeta.checkRing
                }`}
              >
                {task.status === 'done' && <span className="material-icons-round text-[11px] leading-none">check</span>}
              </button>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {task.pinned && (
                  <span title="已置顶" className="material-icons-round text-[13px] text-amber-500">push_pin</span>
                )}
                {task.status === 'in_progress' && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-500">
                    进行中
                  </span>
                )}
                <span className={`break-words font-medium leading-5 ${task.status === 'done' ? 'line-through text-[var(--muted-foreground)]' : 'text-[var(--foreground)]'}`}>
                  {task.title}
                </span>
              </div>

              {/* Metadata Chips */}
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                {(task.courseName || task.subject) && (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--card-border)] bg-[var(--card)] px-1.5 py-0.5 font-medium"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: task.courseColor || '#3b82f6' }}
                    />
                    <span>{task.courseName || task.subject}</span>
                  </span>
                )}
                {task.start && (
                  <span className="rounded bg-[var(--brand)]/10 px-1.5 py-0.5 font-mono font-medium text-[var(--brand)]">
                    {task.start}{task.endTime ? `–${task.endTime}` : ''}
                  </span>
                )}
                <span className="rounded bg-[var(--card)] px-1.5 py-0.5 font-semibold text-[var(--muted-foreground)]">
                  {(task.actualMinutes || 0) > 0 ? `🍅 ${task.actualMinutes}/${task.durationMinutes}m` : `${task.durationMinutes}m`}
                </span>
                {!compact && (
                  <span className={`rounded border px-1.5 py-0.5 ${catMeta.color}`}>
                    {catMeta.label}
                  </span>
                )}
                {subs.length > 0 && (
                  <span className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium ${
                    subDone === subs.length ? 'bg-emerald-500/15 text-emerald-500' : 'bg-[var(--card)] text-[var(--muted-foreground)]'
                  }`}>
                    ☑ {subDone}/{subs.length}
                  </span>
                )}
                {task.recurrenceRule && (
                  <span className="rounded bg-violet-500/10 px-1.5 py-0.5 font-medium text-violet-500">
                    ↻ {task.recurrenceLabel || '循环'}
                  </span>
                )}
                {task.deadline && (
                  <span className={`rounded px-1.5 py-0.5 font-medium ${
                    ddlDiff !== null && ddlDiff < 0
                      ? 'bg-rose-500/20 text-rose-500'
                      : ddlDiff !== null && ddlDiff <= 1
                        ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                        : 'bg-[var(--card)] text-[var(--muted-foreground)]'
                  }`}>
                    DDL {ddlDiff === 0 ? '今天' : ddlDiff === 1 ? '明天' : task.deadline.slice(5)}
                  </span>
                )}
                {(task.tags || []).map((tg) => (
                  <span key={tg} className="text-[var(--muted-foreground)]">#{tg}</span>
                ))}
                {task.postponeCount >= 2 && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-500">
                    延期 {task.postponeCount} 次
                  </span>
                )}
              </div>

              {/* Inline Checklist Preview (Click individual steps without even opening drawer!) */}
              {!compact && subs.length > 0 && task.status !== 'done' && (
                <div className="mt-2 space-y-1 border-l-2 border-[var(--card-border)] pl-2.5" onClick={(e) => e.stopPropagation()}>
                  {subs.slice(0, 4).map((sub) => (
                    <label key={sub.id} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                      <input
                        type="checkbox"
                        checked={sub.done}
                        onChange={() => void handleSubtaskOp(task.id, 'toggle', { subtaskId: sub.id })}
                        className="h-3.5 w-3.5 rounded accent-emerald-500"
                      />
                      <span className={sub.done ? 'line-through opacity-60' : ''}>{sub.title}</span>
                    </label>
                  ))}
                  {subs.length > 4 && (
                    <div className="text-[10px] text-[var(--muted-foreground)]">+ 还有 {subs.length - 4} 项步骤（点击打开详情）</div>
                  )}
                </div>
              )}
            </div>
          </div>

          {compact ? (
            <div className="flex items-center justify-end border-t border-[var(--card-border)]/60 pt-1.5">
              {actionButtons}
            </div>
          ) : (
            actionButtons
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 pb-16">
      {/* Active Task Focus / Live Count-Up Stopwatch Banner with Pause/Resume & Idle Auto-Timeout */}
      {activeFocus && (
        <div
          className={`space-y-2.5 rounded-2xl border px-4 py-3 ${
            activeFocus.idleAutoPaused
              ? 'border-amber-500/50 bg-amber-500/10'
              : activeFocus.paused
                ? 'border-sky-500/40 bg-sky-500/10'
                : 'border-emerald-500/40 bg-emerald-500/10'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span
                className={`grid h-10 w-10 place-items-center rounded-xl text-white ${
                  activeFocus.idleAutoPaused
                    ? 'bg-amber-500'
                    : activeFocus.paused
                      ? 'bg-sky-500'
                      : 'bg-emerald-500'
                }`}
              >
                <span className="material-icons-round text-lg">{activeFocus.paused ? 'pause_circle' : 'timer'}</span>
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                  <span>
                    {activeFocus.idleAutoPaused
                      ? (isEn ? 'Idle Auto-Paused: ' : '超时已自动暂停：')
                      : activeFocus.paused
                        ? (isEn ? 'Paused: ' : '已暂停计时：')
                        : (isEn ? 'Stopwatch Active: ' : '正在正计时：')}
                    {activeFocus.taskTitle}
                  </span>
                  {activeFocus.courseName && (
                    <span className="rounded-md bg-[var(--card)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                      {activeFocus.courseName}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
                  <span
                    className={`font-mono text-base font-bold tracking-tight ${
                      activeFocus.idleAutoPaused
                        ? 'text-amber-500'
                        : activeFocus.paused
                          ? 'text-sky-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatStopwatch(focusElapsedSec)}
                  </span>
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    / {isEn ? `Est. ${activeFocus.targetMinutes}m` : `预计 ${activeFocus.targetMinutes} 分钟`}
                  </span>
                  <label className="inline-flex items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                    <span>{isEn ? 'Idle auto-pause:' : '无操作自动暂停：'}</span>
                    <select
                      value={idleTimeoutMin}
                      onChange={(e) => setIdleTimeoutMin(Number(e.target.value))}
                      className="rounded-md border border-[var(--card-border)] bg-[var(--card)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)] outline-none"
                    >
                      <option value={30}>{isEn ? '30 min' : '30 分钟'}</option>
                      <option value={60}>{isEn ? '1 hour (Recommended)' : '1 小时（推荐）'}</option>
                      <option value={120}>{isEn ? '2 hours' : '2 小时'}</option>
                      <option value={0}>{isEn ? 'Off' : '关闭'}</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void togglePauseTaskFocus()}
                className={`inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 ${
                  activeFocus.paused ? 'bg-sky-500' : 'bg-amber-500'
                }`}
              >
                <span className="material-icons-round text-sm">{activeFocus.paused ? 'play_arrow' : 'pause'}</span>
                <span>{activeFocus.paused ? (isEn ? 'Resume' : '继续计时') : (isEn ? 'Pause' : '暂停计时')}</span>
              </button>
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void stopAndLogFocus(true)}
                className="rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                {isEn ? '✓ Complete & Log' : '✓ 完成并记录耗时'}
              </button>
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void stopAndLogFocus(false)}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium hover:border-[var(--foreground)]/30"
              >
                {isEn ? 'Save & Continue Later' : '保存时长并稍后继续'}
              </button>
              <button
                type="button"
                disabled={focusActionBusy}
                onClick={() => void cancelTaskFocus()}
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-500/20"
              >
                {isEn ? 'Discard' : '放弃'}
              </button>
            </div>
          </div>
          {activeFocus.idleAutoPaused && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-[var(--card)] px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400">
              <span>
                {isEn
                  ? `⚠️ No activity detected for ${activeFocus.idleMinutesDetected || idleTimeoutMin} min. Timer auto-paused and idle time was excluded, preserving ${formatStopwatch(focusElapsedSec)} of active focus.`
                  : `⚠️ 检测到软件超过 ${activeFocus.idleMinutesDetected || idleTimeoutMin} 分钟无任何操作（可能忘记关闭计时）。系统已自动暂停并扣除空闲时段，仅保留有效专注时长 ${formatStopwatch(focusElapsedSec)}。`}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Top Clean Command Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title="展开/收起左侧清单栏"
            className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-base">view_sidebar</span>
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{isEn ? 'Task Workbench' : '任务工作台'}</h1>
              {budget && (
                <button
                  type="button"
                  onClick={() => setFreeTimeModalOpen(true)}
                  title={isEn ? 'Open visual timetable to pick free study blocks' : '点击打开可视化课表，拖选今日空余时间与晚自习时段'}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-all hover:opacity-90 ${loadBadgeCls}`}
                >
                  <span className="material-icons-round text-[13px]">event_available</span>
                  <span>{isEn ? `Today ${budget.plannedMinutes}/${budget.availableMinutes}m (${budget.utilizationPct}%)` : `今日 ${budget.plannedMinutes}/${budget.availableMinutes}m (${budget.utilizationPct}%)`}</span>
                  {(budget.focusedMinutesToday || 0) > 0 && <span>· 🍅 {budget.focusedMinutesToday}m</span>}
                  <span className="text-[10px] opacity-75">{isEn ? 'Edit free time' : '调整空余'}</span>
                </button>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
              {selectedDate} {weekdayLabel(selectedDate, isEn)}
              {ttCtx?.groupedDayCourses.length
                ? (isEn ? ` · ${ttCtx.groupedDayCourses.length} class(es) today` : ` · 当日课表 ${ttCtx.groupedDayCourses.length} 门课`)
                : (isEn ? ' · Rest / Flexible day' : ' · 休息/自由安排日')}
            </p>
          </div>
        </div>

        {/* View Switcher + Date Controls + Course Picker Trigger */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 4-View Segmented Control */}
          <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-0.5 text-xs">
            {([
              { id: 'list', label: isEn ? 'List' : '清单', icon: 'format_list_bulleted' },
              { id: 'matrix', label: isEn ? 'Matrix' : '四象限', icon: 'grid_view' },
              { id: 'schedule', label: isEn ? 'Timeline' : '课表日程', icon: 'view_timeline' },
              { id: 'kanban', label: isEn ? 'Board' : '看板', icon: 'view_kanban' },
            ] as Array<{ id: ViewMode; label: string; icon: string }>).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setViewMode(v.id)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  viewMode === v.id
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="material-icons-round text-[14px]">{v.icon}</span>
                <span>{v.label}</span>
              </button>
            ))}
          </div>

          {/* Date Stepper */}
          <div className="inline-flex items-center rounded-xl border border-[var(--card-border)] bg-[var(--card)]">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDays(d, -1))}
              className="px-2.5 py-1.5 text-xs hover:text-[var(--brand)]"
              aria-label="前一天"
            >
              ←
            </button>
            <input
              type="date"
              aria-label="选择规划日期"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="bg-transparent px-1 py-1.5 text-xs font-medium outline-none"
            />
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDays(d, 1))}
              className="px-2.5 py-1.5 text-xs hover:text-[var(--brand)]"
              aria-label="后一天"
            >
              →
            </button>
            {selectedDate !== todayYmd() && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayYmd())}
                className="border-l border-[var(--card-border)] px-2.5 py-1.5 text-xs font-medium text-[var(--brand)]"
              >
                {isEn ? 'Today' : '今天'}
              </button>
            )}
          </div>

          {/* Primary Course-Driven Task Builder Button */}
          <button
            type="button"
            onClick={() => setCourseBuilderOpen((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-all ${
              courseBuilderOpen
                ? 'bg-[var(--brand)] text-white shadow-sm'
                : 'bg-[var(--foreground)] text-[var(--background)] hover:opacity-90'
            }`}
          >
            <span className="material-icons-round text-base">school</span>
            <span>{isEn ? 'Pick from Timetable' : '从课表勾选排任务'}</span>
          </button>

          <button
            type="button"
            disabled={seiueImporting}
            onClick={() => void importSeiueTodos()}
            title={isEn ? 'Import pending homework & deadlines from SEIUE' : '从已连接的 SEIUE 一键导入未完成作业到任务工作台（自动去重）'}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600 transition-colors hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-400"
          >
            <span className="material-icons-round text-base">sync</span>
            <span>{seiueImporting ? (isEn ? 'Syncing…' : '导入中…') : (isEn ? 'Import SEIUE' : '导入 SEIUE 作业')}</span>
          </button>

          <button
            type="button"
            onClick={() => setReviewDrawerOpen((v) => !v)}
            className={`inline-flex h-9 items-center gap-1 rounded-xl border px-3 text-xs font-medium ${
              reviewDrawerOpen
                ? 'border-[var(--foreground)] bg-[var(--card)] text-[var(--foreground)]'
                : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="material-icons-round text-base">insights</span>
            <span className="hidden sm:inline">{isEn ? 'Review & Stats' : '复盘与统计'}</span>
          </button>

          <button
            type="button"
            onClick={() => setJsonModalOpen(true)}
            title={isEn ? 'JSON Import/Export & Evening Presets' : 'JSON 导入/导出与晚自习模板'}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-base">data_object</span>
            <span className="hidden xl:inline">{isEn ? 'JSON / Presets' : 'JSON / 模板'}</span>
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="ml-3 font-bold">×</button>
        </div>
      )}
      {toast && (
        <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          {toast}
        </div>
      )}

      {/* Collapsible Time Budget Slider Bar */}
      {budgetExpanded && budget && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <span className="font-semibold">每日时间预算（70%–80% 容量法则）</span>
              <span className="ml-2 text-[var(--muted-foreground)]">
                建议安排 {budget.recommendedMin}–{budget.recommendedMax} 分钟 · 当前机动余量 {budget.bufferMinutes} 分钟
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {[90, 120, 150, 180, 240].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => void saveBudgetMinutes(m)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    budget.availableMinutes === m
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {m}m
                </button>
              ))}
              <input
                type="number"
                min={30}
                max={600}
                step={15}
                aria-label="自定义可用分钟数"
                value={availInput}
                onChange={(e) => setAvailInput(Number(e.target.value))}
                onBlur={() => void saveBudgetMinutes(availInput)}
                className="w-16 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-xs"
              />
            </div>
          </div>
          <div className="relative mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[var(--background)]">
            <div
              className={`h-full transition-all ${
                budget.loadStatus === 'overload' ? 'bg-rose-500' : budget.loadStatus === 'optimal' ? 'bg-emerald-500' : 'bg-sky-500'
              }`}
              style={{ width: `${Math.min(100, budget.utilizationPct)}%` }}
            />
            <div className="pointer-events-none absolute inset-y-0 left-[70%] w-0.5 bg-[var(--foreground)]/40" />
            <div className="pointer-events-none absolute inset-y-0 left-[80%] w-0.5 bg-rose-500/70" />
          </div>
        </section>
      )}

      {/* HERO PANEL: Course-Driven Quick Task Builder ("勾选哪个课 → 干什么事情") */}
      {courseBuilderOpen && (
        <section className="rounded-2xl border border-[var(--brand)]/40 bg-[var(--card)] p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="material-icons-round text-base text-[var(--brand)]">school</span>
                <h2 className="text-sm font-semibold">按我的课表勾选排任务</h2>
                <span className="rounded-full bg-[var(--brand)]/10 px-2 py-0.5 text-[10px] font-semibold text-[var(--brand)]">
                  勾选课程 → 点选要做的事 → 一键批量生成
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                已自动读取你的真实课表、章节目录与各学科待复习 CUE 卡片数量（只读关联，不改动原课表数据）
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setCourseTab('today')}
                  className={`rounded-lg px-2.5 py-1 font-medium ${courseTab === 'today' ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'}`}
                >
                  {weekdayLabel(selectedDate)}课表 ({ttCtx?.groupedDayCourses.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setCourseTab('all')}
                  className={`rounded-lg px-2.5 py-1 font-medium ${courseTab === 'all' ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'}`}
                >
                  全部课程 ({ttCtx?.courses.length || 0})
                </button>
              </div>
              <button
                type="button"
                onClick={selectAllCoreTodayCourses}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium hover:border-[var(--foreground)]/30"
              >
                全选主科
              </button>
              {Object.keys(checkedCourses).length > 0 && (
                <button
                  type="button"
                  onClick={() => setCheckedCourses({})}
                  className="rounded-lg px-2 py-1 text-xs text-[var(--muted-foreground)] hover:text-rose-500"
                >
                  清空勾选
                </button>
              )}
              <button
                type="button"
                onClick={() => setCourseBuilderOpen(false)}
                className="px-1.5 text-base text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                ×
              </button>
            </div>
          </div>

          {!ttCtx?.hasTimetable ? (
            <div className="py-6 text-center text-xs text-[var(--muted-foreground)]">
              暂未检测到本地课表数据。可先前往 <Link href="/focus" className="text-[var(--brand)] underline">课表与专注中心</Link> 或 <Link href="/schedule" className="text-[var(--brand)] underline">日程与错题</Link> 同步课表。
            </div>
          ) : (
            <>
              {/* Step 1: Checkable Course Pills Grid */}
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {(courseTab === 'today'
                  ? ttCtx.groupedDayCourses.map((g) => ({
                      courseId: g.courseId,
                      shortName: g.shortName,
                      fullName: g.name,
                      color: g.color,
                      subtext: `${g.slots[0] || ''}${g.periodCount > 1 ? ` (${g.periodCount}节)` : ''}${g.room ? ` · ${g.room}` : ''}`,
                      dueCues: g.dueCues,
                      isSelfStudy: g.isSelfStudy,
                      isActivity: g.isActivity,
                    }))
                  : ttCtx.courses.map((c) => ({
                      courseId: c.courseId,
                      shortName: c.shortName,
                      fullName: c.name,
                      color: c.color,
                      subtext: `每周 ${c.sessionsPerWeek} 节${c.cueSubject ? ` · ${c.cueSubject}` : ''}`,
                      dueCues: c.dueCues,
                      isSelfStudy: c.isSelfStudy,
                      isActivity: c.isActivity,
                    }))
                ).map((item) => {
                  const isChecked = Boolean(checkedCourses[item.courseId]);
                  return (
                    <button
                      key={item.courseId}
                      type="button"
                      onClick={() => toggleCourseChecked(item.courseId)}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-left text-xs transition-all ${
                        isChecked
                          ? 'border-[var(--brand)] bg-[var(--brand)]/10 ring-1 ring-[var(--brand)]/30'
                          : item.isActivity
                            ? 'border-[var(--card-border)]/60 bg-[var(--background)] opacity-70 hover:opacity-100'
                            : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--foreground)]/30'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${
                            isChecked ? 'border-[var(--brand)] bg-[var(--brand)] text-white' : 'border-[var(--muted-foreground)]/50 bg-[var(--card)]'
                          }`}
                        >
                          {isChecked && <span className="material-icons-round text-[11px]">check</span>}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                            <span className="truncate">{item.shortName}</span>
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-[var(--muted-foreground)]">
                            {item.subtext}
                          </div>
                        </div>
                      </div>
                      {item.dueCues > 0 && (
                        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                          待复习 {item.dueCues}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {courseTab === 'today' && ttCtx.groupedDayCourses.length === 0 && (
                <div className="mt-3 rounded-xl border border-dashed border-[var(--card-border)] p-4 text-center text-xs text-[var(--muted-foreground)]">
                  {weekdayLabel(selectedDate)}没有固定排课。可切换到右上角{' '}
                  <button type="button" onClick={() => setCourseTab('all')} className="font-semibold text-[var(--brand)] underline">
                    全部课程 ({ttCtx.courses.length} 门)
                  </button>{' '}
                  勾选周末要推进的学科！
                </div>
              )}

              {/* Step 2: Action Configurator for Each Checked Course */}
              {Object.keys(checkedCourses).length > 0 && (
                <div className="mt-4 space-y-2.5 border-t border-[var(--card-border)] pt-3">
                  <div className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                    为已勾选的课程选择要做的事（每门课可多选动作，也可指定章节或自习时段）：
                  </div>
                  {Object.entries(checkedCourses).map(([courseId, cfg]) => {
                    const c = courseById.get(courseId);
                    if (!c) return null;
                    return (
                      <div key={courseId} className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-semibold">
                            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: c.color }} />
                            <span>{c.shortName}</span>
                            <span className="text-[11px] font-normal text-[var(--muted-foreground)]">{c.name}</span>
                          </div>
                          {/* Action Chips */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {COURSE_ACTIONS.map((act) => {
                              const active = cfg.actions.includes(act.key);
                              return (
                                <button
                                  key={act.key}
                                  type="button"
                                  onClick={() => toggleCourseAction(courseId, act.key)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                                      : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                                  }`}
                                >
                                  <span className="material-icons-round text-[13px]">{act.icon}</span>
                                  <span>{act.label}</span>
                                  {act.key === 'cue-review' && c.dueCues > 0 && (
                                    <span className={`rounded px-1 text-[9px] ${active ? 'bg-white/20' : 'bg-emerald-500/15 text-emerald-500'}`}>
                                      {c.dueCues}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Per-Action Quantity (×2 sets) & Custom Duration Row */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--card-border)]/70 pt-2.5 text-[11px]">
                          {cfg.actions.map((actKey) => {
                            const actMeta = COURSE_ACTIONS.find((a) => a.key === actKey);
                            const cnt = Math.min(10, Math.max(1, Number(cfg.actionCounts[actKey]) || 1));
                            const durVal = cfg.actionDurations[actKey] ?? '';
                            return (
                              <div
                                key={actKey}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1"
                              >
                                <span className="font-medium text-[var(--foreground)]">{actMeta?.label || actKey}</span>
                                <div className="inline-flex items-center rounded-md border border-[var(--card-border)] bg-[var(--background)]">
                                  <button
                                    type="button"
                                    aria-label={`减少${actMeta?.label || actKey}套数`}
                                    onClick={() => setCourseActionCount(courseId, actKey, cnt - 1)}
                                    className="px-1.5 py-0.5 text-[11px] font-bold text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                  >
                                    -
                                  </button>
                                  <span className="min-w-[26px] text-center font-mono text-[11px] font-semibold text-[var(--brand)]">
                                    ×{cnt}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`增加${actMeta?.label || actKey}套数`}
                                    onClick={() => setCourseActionCount(courseId, actKey, cnt + 1)}
                                    className="px-1.5 py-0.5 text-[11px] font-bold text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                  >
                                    +
                                  </button>
                                </div>
                                <div className="inline-flex items-center gap-0.5">
                                  <input
                                    type="number"
                                    min={5}
                                    max={360}
                                    step={5}
                                    aria-label={`${actMeta?.label || actKey}自定义用时`}
                                    placeholder={String(actMeta?.minutes || 30)}
                                    value={durVal}
                                    onChange={(e) => setCourseActionDuration(courseId, actKey, e.target.value)}
                                    className="w-12 rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-center font-mono text-[11px] outline-none focus:border-[var(--brand)]"
                                  />
                                  <span className="text-[10px] text-[var(--muted-foreground)]">m</span>
                                </div>
                                {(() => {
                                  const est = getHistoricalEstimate(courseId, actKey);
                                  if (!est) return null;
                                  return (
                                    <button
                                      type="button"
                                      title={`基于 ${est.samples} 次历史完成记录的平均用时，点击一键采用`}
                                      onClick={() => setCourseActionDuration(courseId, actKey, String(est.avgActualMinutes))}
                                      className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 hover:bg-emerald-500/25 dark:text-emerald-400"
                                    >
                                      均耗 {est.avgActualMinutes}m
                                    </button>
                                  );
                                })()}
                              </div>
                            );
                          })}
                        </div>

                        {/* Optional Multi-Unit Pills */}
                        {c.units.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-[10px] font-medium text-[var(--muted-foreground)]">章节多选（可选）：</span>
                            {c.units.slice(0, 14).map((u) => {
                              const picked = cfg.units.includes(u);
                              return (
                                <button
                                  key={u}
                                  type="button"
                                  onClick={() => toggleCourseUnit(courseId, u)}
                                  className={`rounded-md border px-2 py-0.5 text-[10px] transition-colors ${
                                    picked
                                      ? 'border-[var(--brand)] bg-[var(--brand)]/15 font-semibold text-[var(--brand)]'
                                      : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                                  }`}
                                >
                                  {picked ? '✓ ' : ''}{u}
                                </button>
                              );
                            })}
                            {cfg.units.length > 0 && (
                              <button
                                type="button"
                                onClick={() => patchCheckedCourse(courseId, { units: [] })}
                                className="text-[10px] text-rose-500 hover:underline"
                              >
                                清空单元 ({cfg.units.length})
                              </button>
                            )}
                          </div>
                        )}

                        {/* Optional Detail / Time-Slot / Recurrence Row */}
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                          <input
                            value={cfg.customTitle}
                            onChange={(e) => patchCheckedCourse(courseId, { customTitle: e.target.value })}
                            placeholder={cfg.actions.includes('custom') ? '必填：输入具体事项（如：P1 2023 真题卷）' : '补充具体范围（可选，如：P1 真题卷 / Worksheet 4）'}
                            className="min-w-[210px] flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] outline-none focus:border-[var(--brand)]"
                          />
                          {ttCtx.studySlots.length > 0 && (
                            <select
                              aria-label="排入自习或空闲时段"
                              value={cfg.slotId}
                              onChange={(e) => patchCheckedCourse(courseId, { slotId: e.target.value })}
                              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px]"
                            >
                              <option value="">不指定具体时刻</option>
                              {ttCtx.studySlots.map((slot) => (
                                <option key={slot.id} value={slot.id}>{slot.label}</option>
                              ))}
                            </select>
                          )}
                          <select
                            aria-label="循环规则"
                            value={cfg.recurrencePreset}
                            onChange={(e) => patchCheckedCourse(courseId, { recurrencePreset: e.target.value })}
                            className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px]"
                          >
                            <option value="none">仅排本次</option>
                            {c.weekdays.length > 0 && <option value="course_days">↻ 每周该课上课日</option>}
                            <option value="daily">↻ 每天</option>
                            <option value="weekly">↻ 每周同日</option>
                          </select>
                        </div>
                      </div>
                    );
                  })}

                  {/* Submit Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-xs text-[var(--muted-foreground)]">
                      已选 <strong>{checkedSummary.courseCount}</strong> 门课 · 将生成 <strong>{checkedSummary.taskCount}</strong> 项任务（共 <strong>{checkedSummary.totalMinutes} 分钟</strong>）
                      {budget && batchTargetBucket === 'today' && budget.plannedMinutes + checkedSummary.totalMinutes > budget.recommendedMax && (
                        <span className="ml-2 font-medium text-amber-500">
                          ⚠ 加入今日后将达 {budget.plannedMinutes + checkedSummary.totalMinutes}m（超出 80% 建议上限，也可一键放入本周任务池）
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={batchSubmitting || checkedSummary.taskCount === 0}
                        onClick={() => void submitCheckedCourses('weekly')}
                        className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2 text-xs font-medium hover:border-[var(--foreground)]/30 disabled:opacity-40"
                      >
                        放入本周任务池
                      </button>
                      <button
                        type="button"
                        disabled={batchSubmitting || checkedSummary.taskCount === 0}
                        onClick={() => void submitCheckedCourses('today')}
                        className="rounded-xl bg-[var(--brand)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
                      >
                        {batchSubmitting ? '生成中…' : `一键排入今日清单 (${checkedSummary.taskCount})`}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TickTick-Style Smart Quick-Add Bar (Custom Duration + ×N Sets + Multi-line Batch Mode) */}
      <form onSubmit={(e) => void handleQuickAdd(e)} className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex min-w-[240px] flex-1 items-center">
            <span className="material-icons-round pointer-events-none absolute left-3 text-base text-[var(--muted-foreground)]">
              add_task
            </span>
            <input
              ref={quickInputRef}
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
            {(ttCtx?.courses || []).filter((c) => !c.isSelfStudy).map((c) => (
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

          {/* Custom Duration Input (any minutes 5-360) */}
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

          {/* Repeat/Set Count Stepper (e.g. ×2 sets of P1 papers) */}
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

        {/* Quick Duration Preset Pills */}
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

        {/* Multi-line Batch Paste Drawer */}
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

        {/* Live Smart NLP Recognition Chips */}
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

      {/* Backlog Manual Triage Banner (Never blindly auto-rollover yesterday's unfinished tasks!) */}
      {state && state.backlogTasks.length > 0 && smartList === 'today' && !filterCourseKey && !filterTag && (
        <section className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                之前未完成的任务待分流（{state.backlogTasks.length} 项 · 不自动顺延堆积）
              </h2>
              <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                有 DDL 排进今天必做，重要不紧急放回周任务池，任务太大就拆分，不再需要直接划掉。
              </p>
            </div>
          </div>
          <div className="mt-2.5 space-y-1.5">
            {state.backlogTasks.slice(0, 5).map((task) => (
              <div
                key={task.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  {(task.courseName || task.subject) && (
                    <span className="rounded bg-[var(--background)] px-1.5 py-0.5 text-[10px] font-semibold">
                      {task.courseName || task.subject}
                    </span>
                  )}
                  <span className="font-medium">{task.title}</span>
                  <span className="text-[10px] text-[var(--muted-foreground)]">({task.durationMinutes}m · 原定 {task.date})</span>
                  {task.deadline && <span className="text-[10px] font-semibold text-rose-500">DDL {task.deadline}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => void updateTask(task.id, { scopeBucket: 'today', date: selectedDate, priorityTier: 'must', incrementPostpone: true }, '已排入今日必做')}
                    className="rounded-lg bg-rose-500/15 px-2.5 py-1 font-medium text-rose-500 hover:bg-rose-500/25"
                  >
                    → 今日必做
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateTask(task.id, { scopeBucket: 'weekly', date: selectedDate }, '已放回本周任务池')}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 font-medium"
                  >
                    放回周池
                  </button>
                  <button
                    type="button"
                    onClick={() => openSplitDialog(task)}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1"
                  >
                    拆分
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateTask(task.id, { status: 'cancelled' }, '已划掉取消')}
                    className="px-1.5 py-1 text-[var(--muted-foreground)] hover:text-rose-500"
                  >
                    取消
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Main 3-Pane TickTick Workbench: Left Smart Rail + Center View + Right Detail Drawer */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        {/* 1. Left Smart Lists & Course Filter Rail */}
        {sidebarOpen && (
          <aside className="space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5 lg:col-span-3">
            {/* Search & Sort */}
            <div className="space-y-2">
              <div className="relative flex items-center">
                <span className="material-icons-round pointer-events-none absolute left-2.5 text-sm text-[var(--muted-foreground)]">search</span>
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isEn ? 'Search tasks, subjects or tags…' : '搜索任务、课程或标签…'}
                  className="h-8 w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] pl-8 pr-6 text-xs outline-none focus:border-[var(--brand)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 text-xs text-[var(--muted-foreground)]"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>排序方式</span>
                <select
                  aria-label="排序方式"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortByKey)}
                  className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[11px] text-[var(--foreground)]"
                >
                  <option value="smart">{isEn ? 'Priority & Pinned' : '按优先级 & 置顶'}</option>
                  <option value="time">{isEn ? 'Time Slot' : '按时间段'}</option>
                  <option value="deadline">{isEn ? 'Deadline' : '按截止日期'}</option>
                  <option value="duration">{isEn ? 'Duration' : '按预计时长'}</option>
                </select>
              </div>
            </div>

            {/* Smart Lists */}
            <nav className="space-y-1">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                {isEn ? 'Smart Lists' : '智能清单'}
              </div>
              {([
                { key: 'today', label: isEn ? 'Today' : '今日待办', icon: 'wb_sunny', count: state?.todayTasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length || 0 },
                { key: 'next7', label: isEn ? 'Next 7 Days' : '最近 7 天', icon: 'date_range', count: (state?.todayTasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length || 0) + (state?.upcoming7DaysTasks.filter((t) => t.status !== 'done').length || 0) },
                { key: 'pool', label: isEn ? 'Weekly Pool & Inbox' : '周任务池 & 收集箱', icon: 'inbox', count: (state?.weeklyPool.filter((t) => t.status !== 'done').length || 0) + (state?.inboxTasks.filter((t) => t.status !== 'done').length || 0) },
                { key: 'overdue', label: isEn ? 'Overdue / Triage' : '待分流逾期', icon: 'history', count: state?.backlogTasks.length || 0 },
                { key: 'all', label: isEn ? 'All Active' : '全部任务', icon: 'list_alt', count: state?.allActiveTasks.filter((t) => t.status !== 'done').length || 0 },
                { key: 'completed', label: isEn ? 'Completed' : '已完成记录', icon: 'task_alt', count: state?.completedTasks.length || 0 },
              ] as Array<{ key: SmartListKey; label: string; icon: string; count: number }>).map((item) => {
                const active = smartList === item.key && !filterCourseKey && !filterTag;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setSmartList(item.key);
                      setFilterCourseKey('');
                      setFilterTag('');
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[var(--foreground)] text-[var(--background)]'
                        : 'text-[var(--foreground)] hover:bg-[var(--background)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-icons-round text-base opacity-80">{item.icon}</span>
                      <span>{item.label}</span>
                    </span>
                    {item.count > 0 && (
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        active ? 'bg-[var(--background)]/20 text-[var(--background)]' : item.key === 'overdue' ? 'bg-amber-500/20 text-amber-500' : 'bg-[var(--background)] text-[var(--muted-foreground)]'
                      }`}>
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Real Courses Filter Rail */}
            {(ttCtx?.courses.length || 0) > 0 && (
              <div className="space-y-1 border-t border-[var(--card-border)] pt-3">
                <div className="flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  <span>{isEn ? 'Filter by Subject' : '按课表学科筛选'}</span>
                  {filterCourseKey && (
                    <button type="button" onClick={() => setFilterCourseKey('')} className="text-[var(--brand)] hover:underline">
                      {isEn ? 'Clear' : '清除'}
                    </button>
                  )}
                </div>
                <div className="max-h-56 space-y-0.5 overflow-y-auto pr-0.5">
                  {(ttCtx?.courses || []).filter((c) => !c.isSelfStudy && !c.isActivity).map((c) => {
                    const count = (state?.allActiveTasks || []).filter(
                      (t) => t.status !== 'done' && (t.courseId === c.courseId || t.subject === c.cueSubject || t.courseName === c.shortName),
                    ).length;
                    const active = filterCourseKey === c.courseId;
                    return (
                      <button
                        key={c.courseId}
                        type="button"
                        onClick={() => setFilterCourseKey((cur) => (cur === c.courseId ? '' : c.courseId))}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                          active ? 'bg-[var(--brand)]/15 font-semibold text-[var(--brand)]' : 'hover:bg-[var(--background)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                          <span className="truncate">{c.shortName}</span>
                        </span>
                        <span className="text-[10px] text-[var(--muted-foreground)]">
                          {count > 0 ? count : c.dueCues > 0 ? `CUE ${c.dueCues}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Tags Filter */}
            {(state?.tagSummary.length || 0) > 0 && (
              <div className="space-y-1.5 border-t border-[var(--card-border)] pt-3">
                <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? 'Tags (#Tags)' : '标签 (#Tags)'}
                </div>
                <div className="flex flex-wrap gap-1 px-1">
                  {state!.tagSummary.map(({ tag, count }) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setFilterTag((cur) => (cur === tag ? '' : tag))}
                      className={`rounded-lg border px-2 py-0.5 text-[11px] ${
                        filterTag === tag
                          ? 'border-[var(--brand)] bg-[var(--brand)]/15 font-semibold text-[var(--brand)]'
                          : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      #{tag} ({count})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* 2. Center Multi-View Canvas (only shares grid with inline inspector in 1-col List view; Matrix/Schedule/Kanban keep full width while Inspector floats cleanly as a slide-over drawer) */}
        <main
          className={`space-y-4 ${
            sidebarOpen
              ? selectedTask && viewMode === 'list'
                ? 'lg:col-span-5'
                : 'lg:col-span-9'
              : selectedTask && viewMode === 'list'
                ? 'lg:col-span-8'
                : 'lg:col-span-12'
          }`}
        >
          {/* Multi-Select Batch Operations Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMultiSelectMode((v) => {
                    if (v) setSelectedTaskIds([]);
                    return !v;
                  });
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  multiSelectMode
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                    : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--foreground)]/30'
                }`}
              >
                <span className="material-icons-round text-sm">checklist</span>
                <span>{multiSelectMode ? `退出批量选择 (${selectedTaskIds.length})` : '批量选择任务'}</span>
              </button>
              {multiSelectMode && (
                <button
                  type="button"
                  onClick={() => {
                    const allIds = filteredTasks.map((t) => t.id);
                    setSelectedTaskIds((prev) => (prev.length === allIds.length ? [] : allIds));
                  }}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11px]"
                >
                  {selectedTaskIds.length === filteredTasks.length && filteredTasks.length > 0 ? '取消全选' : `全选当前 (${filteredTasks.length})`}
                </button>
              )}
            </div>
            {multiSelectMode && selectedTaskIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button type="button" disabled={bulkBusy} onClick={() => void runBulkAction('done')} className="rounded-lg bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-500 hover:bg-emerald-500/25">
                  ✓ 批量完成
                </button>
                <button type="button" disabled={bulkBusy} onClick={() => void runBulkAction('today')} className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1">
                  → 今日
                </button>
                <button type="button" disabled={bulkBusy} onClick={() => void runBulkAction('weekly')} className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1">
                  → 周池
                </button>
                <button type="button" disabled={bulkBusy} onClick={() => void runBulkAction('must')} className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-rose-500">
                  P1 必做
                </button>
                <button type="button" disabled={bulkBusy} onClick={() => void runBulkAction('duplicate')} className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1">
                  复制一份
                </button>
                <button type="button" disabled={bulkBusy} onClick={() => void runBulkAction('delete')} className="rounded-lg border border-rose-500/30 px-2 py-1 text-rose-500 hover:bg-rose-500/10">
                  删除
                </button>
              </div>
            )}
          </div>
          {loading && !state ? (
            <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] py-16 text-center text-xs text-[var(--muted-foreground)]">
              正在读取本机 SQLite 任务与课表…
            </div>
          ) : viewMode === 'list' ? (
            /* ==================== VIEW 1: TICKTICK LIST VIEW ==================== */
            <div className="space-y-4">
              {smartList === 'today' && !filterCourseKey && !filterTag && !searchQuery.trim() ? (
                <>
                  {/* Dual or Tiered Today View + Collapsible Weekly Pool Drawer */}
                  {(['must', 'should', 'could'] as PriorityTier[]).map((tier) => {
                    const items = filteredTasks.filter((t) => t.priorityTier === tier);
                    const mins = items.reduce((s, t) => s + t.durationMinutes, 0);
                    const doneCnt = items.filter((t) => t.status === 'done').length;
                    return (
                      <section key={tier} className={`rounded-2xl border ${TIER_META[tier].ring} bg-[var(--card)] p-4`}>
                        <div className="flex items-center justify-between pb-2.5">
                          <div className="flex items-center gap-2">
                            <h2 className="text-sm font-semibold">{TIER_META[tier].title}</h2>
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${TIER_META[tier].badge}`}>
                              {doneCnt}/{items.length} · {mins}m
                            </span>
                          </div>
                          <span className="hidden text-[11px] text-[var(--muted-foreground)] sm:inline">
                            {TIER_META[tier].subtitle}
                          </span>
                        </div>
                        {items.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[var(--card-border)] py-4 text-center text-xs text-[var(--muted-foreground)]">
                            暂无安排 · 可点击顶部「从课表勾选排任务」或从周任务池挑选
                          </div>
                        ) : (
                          <div className="space-y-2">{items.map((t) => renderTaskRow(t))}</div>
                        )}
                      </section>
                    );
                  })}

                  {/* Quick Weekly Pool Tray right under Today so picking from Weekly Pool stays 1-click */}
                  {(state?.weeklyPool.filter((t) => t.status !== 'done').length || 0) > 0 && (
                    <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
                      <div className="flex items-center justify-between pb-2.5">
                        <div>
                          <h3 className="text-sm font-semibold">本周任务池待选（{state!.weeklyPool.filter((t) => t.status !== 'done').length} 项）</h3>
                          <p className="text-[11px] text-[var(--muted-foreground)]">有余力时点击「→ 今日」选入上方清单</p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {state!.weeklyPool.filter((t) => t.status !== 'done').slice(0, 8).map((t) => renderTaskRow(t, true))}
                      </div>
                    </section>
                  )}
                </>
              ) : smartList === 'next7' && !filterCourseKey && !filterTag ? (
                /* Next 7 Days Grouped by Date */
                <div className="space-y-3">
                  {Array.from({ length: 8 }, (_, idx) => addDays(selectedDate, idx)).map((dStr) => {
                    const dayList = filteredTasks.filter((t) => t.date === dStr);
                    if (dayList.length === 0 && dStr !== selectedDate) return null;
                    return (
                      <section key={dStr} className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
                        <div className="flex items-center justify-between pb-2.5">
                          <h3 className="text-sm font-semibold">
                            {dStr} · {weekdayLabel(dStr)} {dStr === todayYmd() ? '（今天）' : ''}
                          </h3>
                          <span className="text-xs text-[var(--muted-foreground)]">
                            {dayList.length} 项 · {dayList.reduce((s, t) => s + t.durationMinutes, 0)}m
                          </span>
                        </div>
                        {dayList.length === 0 ? (
                          <p className="py-2 text-xs text-[var(--muted-foreground)]">暂无排期任务</p>
                        ) : (
                          <div className="space-y-2">{dayList.map((t) => renderTaskRow(t))}</div>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : (
                /* Filtered / Pool / All / Completed List */
                <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
                  <div className="flex items-center justify-between pb-3">
                    <h2 className="text-sm font-semibold">
                      {filterCourseKey
                        ? `课程筛选：${courseById.get(filterCourseKey)?.shortName || filterCourseKey}`
                        : filterTag
                          ? `标签筛选：#${filterTag}`
                          : smartList === 'pool'
                            ? (isEn ? 'Weekly Pool & Inbox' : '周任务池 & 收集箱')
                            : smartList === 'overdue'
                              ? (isEn ? 'Overdue Tasks' : '待分流逾期任务')
                              : smartList === 'completed'
                                ? (isEn ? 'Recently Completed' : '最近已完成记录')
                                : (isEn ? 'All Study Tasks' : '全部学习任务')}
                    </h2>
                    <span className="text-xs text-[var(--muted-foreground)]">{isEn ? `${filteredTasks.length} item(s)` : `${filteredTasks.length} 项`}</span>
                  </div>
                  {filteredTasks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--card-border)] py-10 text-center text-xs text-[var(--muted-foreground)]">
                      {isEn ? 'No tasks match this filter' : '当前筛选条件下没有任务'}
                    </div>
                  ) : (
                    <div className="space-y-2">{filteredTasks.map((t) => renderTaskRow(t))}</div>
                  )}
                </section>
              )}
            </div>
          ) : viewMode === 'matrix' ? (
            /* ==================== VIEW 2: TICKTICK EISENHOWER 4-QUADRANT MATRIX ==================== */
            <div className="grid gap-4 md:grid-cols-2">
              {([
                {
                  key: 'q1',
                  title: isEn ? 'I. Urgent & Important · Do First' : 'Ⅰ 重要且紧急 · 立即专注',
                  desc: isEn ? 'Must-do core tasks & upcoming deadlines' : '今日必做核心 & 临期截止作业',
                  border: 'border-rose-500/30',
                  headCls: 'text-rose-500',
                  items: matrixQuadrants.q1,
                  targetPatch: { priorityTier: 'must', isUrgent: true },
                },
                {
                  key: 'q2',
                  title: isEn ? 'II. Important, Not Urgent · Schedule' : 'Ⅱ 重要不紧急 · 计划深耕',
                  desc: isEn ? 'Topic practice, CUE review & long-term gains' : '专项独立刷题、错题 CUE 整理与长期提分',
                  border: 'border-amber-500/30',
                  headCls: 'text-amber-500',
                  items: matrixQuadrants.q2,
                  targetPatch: { priorityTier: 'should', isUrgent: false },
                },
                {
                  key: 'q3',
                  title: isEn ? 'III. Urgent, Not Important · Quick Clear' : 'Ⅲ 紧急不重要 · 快速清零',
                  desc: isEn ? 'Routine admin & quick submissions' : '常规杂项、短时提交流程',
                  border: 'border-sky-500/30',
                  headCls: 'text-sky-500',
                  items: matrixQuadrants.q3,
                  targetPatch: { priorityTier: 'could', isUrgent: true },
                },
                {
                  key: 'q4',
                  title: isEn ? 'IV. Neither · Optional' : 'Ⅳ 不重要不紧急 · 有余力选做',
                  desc: isEn ? 'Preview & flexible reading' : '拓展预习与弹性兴趣阅读',
                  border: 'border-[var(--card-border)]',
                  headCls: 'text-[var(--muted-foreground)]',
                  items: matrixQuadrants.q4,
                  targetPatch: { priorityTier: 'could', isUrgent: false },
                },
              ] as const).map((quad) => (
                <section key={quad.key} className={`flex min-h-[240px] flex-col rounded-2xl border ${quad.border} bg-[var(--card)] p-4`}>
                  <div className="flex items-center justify-between border-b border-[var(--card-border)] pb-2.5">
                    <div>
                      <h3 className={`text-sm font-semibold ${quad.headCls}`}>{quad.title}</h3>
                      <p className="text-[11px] text-[var(--muted-foreground)]">{quad.desc}</p>
                    </div>
                    <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-[11px] font-semibold">
                      {quad.items.length}
                    </span>
                  </div>
                  <div className="mt-3 flex-1 space-y-2">
                    {quad.items.length === 0 ? (
                      <div className="py-8 text-center text-xs text-[var(--muted-foreground)]">空象限</div>
                    ) : (
                      quad.items.map((t) => renderTaskRow(t, true))
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : viewMode === 'schedule' ? (
            /* ==================== VIEW 3: TIMETABLE + TIME-BLOCKING TIMELINE ==================== */
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Chronological Timetable + Scheduled Tasks Timeline */}
              <section className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 lg:col-span-7">
                <div className="flex items-center justify-between border-b border-[var(--card-border)] pb-2.5">
                  <div>
                    <h2 className="text-sm font-semibold">
                      {selectedDate}（{weekdayLabel(selectedDate)}）课表与任务时间轴
                    </h2>
                    <p className="text-[11px] text-[var(--muted-foreground)]">
                      把右侧未排时刻的任务一键塞进你的自习课或课间/晚间空档
                    </p>
                  </div>
                </div>

                {(() => {
                  const timelineItems: Array<
                    | { kind: 'class'; sortTime: string; session: TimetableDaySession }
                    | { kind: 'slot'; sortTime: string; slot: StudySlot }
                    | { kind: 'task'; sortTime: string; task: PlannerTask }
                  > = [];

                  for (const sess of ttCtx?.daySessions || []) {
                    timelineItems.push({ kind: 'class', sortTime: sess.startTime, session: sess });
                  }
                  for (const slot of ttCtx?.studySlots || []) {
                    if (slot.kind !== 'self-study') {
                      timelineItems.push({ kind: 'slot', sortTime: slot.startTime, slot });
                    }
                  }
                  const scheduledToday = (state?.todayTasks || []).filter((t) => t.status !== 'cancelled' && t.start);
                  for (const t of scheduledToday) {
                    timelineItems.push({ kind: 'task', sortTime: t.start!, task: t });
                  }
                  timelineItems.sort((a, b) => a.sortTime.localeCompare(b.sortTime));

                  if (timelineItems.length === 0) {
                    return (
                      <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
                        当日无固定课表时段，可在右侧为今日任务指定专注开始时间。
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-2">
                      {timelineItems.map((entry, idx) => {
                        if (entry.kind === 'class') {
                          const s = entry.session;
                          return (
                            <div
                              key={`cls-${s.sessionId}-${idx}`}
                              className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-xs ${
                                s.isSelfStudy
                                  ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
                                  : 'border-[var(--card-border)] bg-[var(--background)]'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="w-24 shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                                  {s.startTime}–{s.endTime}
                                </span>
                                <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="whitespace-nowrap font-semibold">{s.shortName}</span>
                                  {s.room && <span className="whitespace-nowrap text-[11px] text-[var(--muted-foreground)]">· {s.room}</span>}
                                  {s.isSelfStudy && (
                                    <span className="whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-500">
                                      自习时段 · 可排任务
                                    </span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setCourseBuilderOpen(true);
                                  if (!checkedCourses[s.courseId]) toggleCourseChecked(s.courseId);
                                }}
                                className="shrink-0 whitespace-nowrap rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                              >
                                + 排该课任务
                              </button>
                            </div>
                          );
                        }
                        if (entry.kind === 'slot') {
                          const sl = entry.slot;
                          return (
                            <div
                              key={`sl-${sl.id}`}
                              className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-sky-500/35 bg-sky-500/[0.04] px-3 py-2 text-xs"
                            >
                              <div className="flex items-center gap-3">
                                <span className="w-24 shrink-0 font-mono text-[11px] text-sky-500">
                                  {sl.startTime}–{sl.endTime}
                                </span>
                                <span className="font-medium text-sky-600 dark:text-sky-400">
                                  空闲可用时段（{sl.durationMinutes} 分钟）
                                </span>
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div key={`tsk-${entry.task.id}`} className="pl-4">
                            {renderTaskRow(entry.task, true)}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </section>

              {/* Unscheduled Today Tasks waiting to be time-blocked */}
              <section className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 lg:col-span-5">
                <div className="border-b border-[var(--card-border)] pb-2.5">
                  <h3 className="text-sm font-semibold">待排入时段的任务</h3>
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    点击下方时段按钮即可把任务嵌入自习课或晚间空档
                  </p>
                </div>
                <div className="space-y-2.5">
                  {(state?.todayTasks || [])
                    .filter((t) => t.status !== 'cancelled' && !t.start)
                    .map((t) => (
                      <div key={t.id} className="space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{t.title}</span>
                          <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">{t.durationMinutes}m</span>
                        </div>
                        {(ttCtx?.studySlots.length || 0) > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {ttCtx!.studySlots.slice(0, 4).map((slot) => (
                              <button
                                key={slot.id}
                                type="button"
                                onClick={() =>
                                  void updateTask(
                                    t.id,
                                    {
                                      start: slot.startTime,
                                      endTime: hhmmAddMinutes(slot.startTime, t.durationMinutes),
                                    },
                                    `已排入 ${slot.startTime} 时段`,
                                  )
                                }
                                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[10px] font-medium hover:border-[var(--brand)] hover:text-[var(--brand)]"
                              >
                                排入 {slot.startTime} ({slot.kind === 'self-study' ? '自习' : '空档'})
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  {(state?.todayTasks || []).filter((t) => t.status !== 'cancelled' && !t.start).length === 0 && (
                    <div className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                      今日所有任务均已安排具体时段，或尚未添加任务
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : (
            /* ==================== VIEW 4: KANBAN WORKFLOW BOARD ==================== */
            <div className="grid gap-3.5 md:grid-cols-2 2xl:grid-cols-4">
              {([
                {
                  id: 'pool',
                  title: isEn ? 'Weekly Pool & Inbox' : '周任务池 & 收集箱',
                  items: [...(state?.inboxTasks || []), ...(state?.weeklyPool || [])].filter((t) => t.status !== 'done'),
                  actionLabel: isEn ? 'Move to Today →' : '选入今日 →',
                  onMove: (t: PlannerTask) => updateTask(t.id, { scopeBucket: 'today', date: selectedDate, status: 'todo' }, isEn ? 'Moved to Today' : '已移入今日待办'),
                },
                {
                  id: 'todo',
                  title: isEn ? 'To Do Today' : '今日待办 (To Do)',
                  items: (state?.todayTasks || []).filter((t) => t.status === 'todo'),
                  actionLabel: isEn ? 'Start →' : '开始推进 →',
                  onMove: (t: PlannerTask) => updateTask(t.id, { status: 'in_progress' }, isEn ? 'Marked In Progress' : '已标记为进行中'),
                },
                {
                  id: 'doing',
                  title: isEn ? 'In Progress' : '专注进行中 (In Progress)',
                  items: (state?.allActiveTasks || []).filter((t) => t.status === 'in_progress'),
                  actionLabel: isEn ? 'Complete ✓' : '标记完成 ✓',
                  onMove: (t: PlannerTask) => updateTask(t.id, { status: 'done' }, isEn ? 'Task completed' : '已完成任务'),
                },
                {
                  id: 'done',
                  title: isEn ? 'Done Today' : '今日已完成 (Done)',
                  items: (state?.todayTasks || []).filter((t) => t.status === 'done'),
                  actionLabel: isEn ? 'Reopen' : '撤回待办',
                  onMove: (t: PlannerTask) => updateTask(t.id, { status: 'todo' }),
                },
              ] as const).map((col) => (
                <section key={col.id} className="flex min-h-[300px] flex-col rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
                  <div className="flex items-center justify-between border-b border-[var(--card-border)] pb-2.5">
                    <h3 className="text-xs font-semibold">{col.title}</h3>
                    <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-[10px] font-semibold">
                      {col.items.length}
                    </span>
                  </div>
                  <div className="mt-3 flex-1 space-y-2">
                    {col.items.map((t) => (
                      <div key={t.id} className="space-y-1.5">
                        {renderTaskRow(t, true)}
                        <div className="flex justify-end px-1">
                          <button
                            type="button"
                            onClick={() => void col.onMove(t)}
                            className="text-[10px] font-medium text-[var(--brand)] hover:underline"
                          >
                            {col.actionLabel}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </main>

        {/* 3. Right Task Detail Inspector (Docked inline in 1-col List view on wide screens; floating right slide-over sheet in multi-column Matrix/Schedule/Kanban views so boards never squish!) */}
        {selectedTask && (
          <aside
            className={
              viewMode === 'list'
                ? 'space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 lg:col-span-4'
                : 'fixed inset-y-3 right-3 z-40 w-[min(92vw,390px)] space-y-4 overflow-y-auto rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 shadow-2xl'
            }
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--card-border)] pb-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void updateTask(selectedTask.id, { pinned: !selectedTask.pinned }, selectedTask.pinned ? '已取消置顶' : '已置顶')}
                  title="置顶任务"
                  className={`rounded-lg border px-2 py-1 text-xs ${
                    selectedTask.pinned ? 'border-amber-500/40 bg-amber-500/15 text-amber-500' : 'border-[var(--card-border)] text-[var(--muted-foreground)]'
                  }`}
                >
                  📌 {selectedTask.pinned ? '已置顶' : '置顶'}
                </button>
                <select
                  aria-label="任务状态"
                  value={selectedTask.status}
                  onChange={(e) => void updateTask(selectedTask.id, { status: e.target.value })}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-xs font-medium"
                >
                  <option value="todo">待办</option>
                  <option value="in_progress">进行中</option>
                  <option value="done">已完成</option>
                  <option value="cancelled">已取消</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTaskId(null)}
                className="text-base text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                ×
              </button>
            </div>

            {/* Editable Title */}
            <div>
              <input
                key={selectedTask.id}
                defaultValue={selectedTask.title}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== selectedTask.title) void updateTask(selectedTask.id, { title: v });
                }}
                className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-sm font-semibold outline-none focus:border-[var(--brand)]"
              />
            </div>

            {/* Checklist / Subtasks Section */}
            <div className="space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">
                  检查项步骤（{(selectedTask.subtasks || []).filter((s) => s.done).length}/{(selectedTask.subtasks || []).length}）
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => askAiToBreakDown(selectedTask)}
                    className="font-medium text-[var(--brand)] hover:underline"
                  >
                    ✨ AI 拆解建议
                  </button>
                  <button
                    type="button"
                    onClick={() => openSplitDialog(selectedTask)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    拆成独立任务
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {(selectedTask.subtasks || []).map((sub) => (
                  <div key={sub.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--card)] px-2.5 py-1.5 text-xs">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={sub.done}
                        onChange={() => void handleSubtaskOp(selectedTask.id, 'toggle', { subtaskId: sub.id })}
                        className="h-3.5 w-3.5 rounded accent-emerald-500"
                      />
                      <span className={`truncate ${sub.done ? 'line-through text-[var(--muted-foreground)]' : ''}`}>
                        {sub.title}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleSubtaskOp(selectedTask.id, 'delete', { subtaskId: sub.id })}
                      className="text-xs text-[var(--muted-foreground)] hover:text-rose-500"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <input
                  value={newSubtaskText}
                  onChange={(e) => setNewSubtaskText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newSubtaskText.trim()) {
                      e.preventDefault();
                      const title = newSubtaskText.trim();
                      setNewSubtaskText('');
                      void handleSubtaskOp(selectedTask.id, 'add', { title });
                    }
                  }}
                  placeholder="+ 添加具体检查步骤（回车保存）…"
                  className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--brand)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newSubtaskText.trim()) return;
                    const title = newSubtaskText.trim();
                    setNewSubtaskText('');
                    void handleSubtaskOp(selectedTask.id, 'add', { title });
                  }}
                  className="rounded-lg bg-[var(--foreground)] px-2.5 py-1.5 text-xs font-semibold text-[var(--background)]"
                >
                  添加
                </button>
              </div>
            </div>

            {/* Course, Unit & Schedule Properties */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">关联课表课程</span>
                <select
                  value={selectedTask.courseId || ''}
                  onChange={(e) => {
                    const cid = e.target.value;
                    const c = courseById.get(cid);
                    void updateTask(
                      selectedTask.id,
                      c
                        ? { courseId: c.courseId, courseName: c.shortName, courseColor: c.color, subject: c.cueSubject || c.shortName }
                        : { courseId: '', subject: '' },
                    );
                  }}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                >
                  <option value="">未绑定特定课程</option>
                  {(ttCtx?.courses || []).map((c) => (
                    <option key={c.courseId} value={c.courseId}>{c.shortName}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">放入清单</span>
                <select
                  value={selectedTask.scopeBucket}
                  onChange={(e) => void updateTask(selectedTask.id, { scopeBucket: e.target.value })}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                >
                  <option value="today">按日期排程</option>
                  <option value="weekly">本周任务池</option>
                  <option value="inbox">收集箱</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">计划日期</span>
                <input
                  type="date"
                  value={selectedTask.date}
                  onChange={(e) => e.target.value && void updateTask(selectedTask.id, { date: e.target.value, scopeBucket: 'today' })}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">截止日期 (DDL)</span>
                <input
                  type="date"
                  value={selectedTask.deadline || ''}
                  onChange={(e) => void updateTask(selectedTask.id, { deadline: e.target.value })}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">开始时刻</span>
                <input
                  type="time"
                  value={selectedTask.start || ''}
                  onChange={(e) =>
                    void updateTask(selectedTask.id, {
                      start: e.target.value,
                      endTime: e.target.value ? hhmmAddMinutes(e.target.value, selectedTask.durationMinutes) : '',
                    })
                  }
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">预计分钟数（5–360）</span>
                <input
                  type="number"
                  min={5}
                  max={360}
                  step={5}
                  value={selectedTask.durationMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (v >= 5) void updateTask(selectedTask.id, { durationMinutes: Math.min(360, v) });
                  }}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {[25, 45, 60, 75, 90, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => void updateTask(selectedTask.id, { durationMinutes: m })}
                      className={`rounded border px-1.5 py-0.5 text-[10px] ${
                        selectedTask.durationMinutes === m
                          ? 'border-[var(--brand)] bg-[var(--brand)]/15 font-semibold text-[var(--brand)]'
                          : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">优先级 & 四象限</span>
                <select
                  value={`${selectedTask.priorityTier}:${selectedTask.isUrgent ? '1' : '0'}`}
                  onChange={(e) => {
                    const [tier, urg] = e.target.value.split(':');
                    void updateTask(selectedTask.id, { priorityTier: tier, isUrgent: urg === '1' });
                  }}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                >
                  <option value="must:1">Ⅰ 重要且紧急 (P1 必做)</option>
                  <option value="should:0">Ⅱ 重要不紧急 (P2 尽量)</option>
                  <option value="must:0">Ⅱ 必做但不火急 (P1)</option>
                  <option value="could:1">Ⅲ 紧急不重要 (P3)</option>
                  <option value="could:0">Ⅳ 选做机动 (P4)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--muted-foreground)]">循环规则 (RRULE)</span>
                <select
                  value={selectedTask.recurrenceRule || 'none'}
                  onChange={(e) => {
                    const val = e.target.value;
                    const c = selectedTask.courseId ? courseById.get(selectedTask.courseId) : undefined;
                    void updateTask(selectedTask.id, {
                      recurrencePreset: val,
                      courseWeekdays: c?.weekdays || [],
                    });
                  }}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                >
                  <option value="none">不重复</option>
                  <option value="daily">每天</option>
                  <option value="weekdays">每个工作日</option>
                  <option value="course_days">每周该课上课日</option>
                  <option value="weekly">每周同日</option>
                  <option value="biweekly">每两周</option>
                  {selectedTask.recurrenceRule && !['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'].includes(selectedTask.recurrenceRule) && (
                    <option value={selectedTask.recurrenceRule}>当前：{selectedTask.recurrenceLabel || selectedTask.recurrenceRule}</option>
                  )}
                </select>
              </label>
            </div>

            {/* Unit Selector if Course has LearningCatalog Units */}
            {selectedTask.courseId && (courseById.get(selectedTask.courseId)?.units.length || 0) > 0 && (
              <label className="block space-y-1 text-xs">
                <span className="text-[11px] text-[var(--muted-foreground)]">对应章节 / 单元</span>
                <select
                  value={selectedTask.unit || ''}
                  onChange={(e) => void updateTask(selectedTask.id, { unit: e.target.value })}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                >
                  <option value="">不限具体章节</option>
                  {courseById.get(selectedTask.courseId)!.units.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </label>
            )}

            {/* Tags Editor */}
            <div className="space-y-1.5 text-xs">
              <span className="text-[11px] text-[var(--muted-foreground)]">标签 (#Tags)</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {(selectedTask.tags || []).map((tg) => (
                  <span key={tg} className="inline-flex items-center gap-1 rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px]">
                    #{tg}
                    <button
                      type="button"
                      onClick={() => void updateTask(selectedTask.id, { tags: (selectedTask.tags || []).filter((x) => x !== tg) })}
                      className="text-[var(--muted-foreground)] hover:text-rose-500"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  value={newTagText}
                  onChange={(e) => setNewTagText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newTagText.trim()) {
                      e.preventDefault();
                      const clean = newTagText.trim().replace(/^#/, '');
                      setNewTagText('');
                      if (clean && !(selectedTask.tags || []).includes(clean)) {
                        void updateTask(selectedTask.id, { tags: [...(selectedTask.tags || []), clean] });
                      }
                    }
                  }}
                  placeholder="+ 标签回车"
                  className="w-24 rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px] outline-none"
                />
              </div>
            </div>

            {/* Notes / Markdown Description */}
            <label className="block space-y-1 text-xs">
              <span className="text-[11px] text-[var(--muted-foreground)]">任务备注 / 错因记录</span>
              <textarea
                key={`note-${selectedTask.id}`}
                rows={3}
                defaultValue={selectedTask.note || ''}
                onBlur={(e) => {
                  if (e.target.value.trim() !== (selectedTask.note || '')) {
                    void updateTask(selectedTask.id, { note: e.target.value });
                  }
                }}
                placeholder="记录页码范围、卡壳公式或批改要点…"
                className="w-full resize-none rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs outline-none focus:border-[var(--brand)]"
              />
            </label>

            {/* Focus Stats & Actions Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] pt-3 text-xs">
              <div className="text-[11px] text-[var(--muted-foreground)]">
                累计专注：<strong>{selectedTask.actualMinutes || 0}m</strong>（🍅 {selectedTask.pomodoroCount || 0}）
                <button
                  type="button"
                  onClick={() =>
                    void sqlCall({ action: 'task-log-focus', id: selectedTask.id, minutes: 25, completedPomodoro: true }).then(() => {
                      showToast('已补录 1 个番茄钟（25 分钟）');
                      return loadState(selectedDate);
                    })
                  }
                  className="ml-2 text-[var(--brand)] hover:underline"
                >
                  +25m 补录
                </button>
              </div>
              <button
                type="button"
                onClick={() => void deleteTask(selectedTask.id)}
                className="rounded-lg px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-500/10"
              >
                删除任务
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Collapsible Daily Efficiency 3-Metrics, MEMO & 7-Day Rhythm Drawer */}
      {reviewDrawerOpen && (
        <div className="grid gap-4 pt-2 lg:grid-cols-12">
          <section className="space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 lg:col-span-7">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">每日学习质量三指标 · MEMO</h2>
                <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                  衡量真实吸收质量而非盲目打勾条数 · 随本机 SQLite 自动持久化
                </p>
              </div>
              <button
                type="button"
                disabled={savingMemo}
                onClick={() => void saveDailyMetrics()}
                className="rounded-xl bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
              >
                {savingMemo ? '保存中…' : '保存今日复盘'}
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                <div className="text-[11px] text-[var(--muted-foreground)]">必做完成率 (Must-do)</div>
                <div className="mt-1 text-xl font-bold text-emerald-500">
                  {state?.metrics.mustCompletionRate === null || state?.metrics.mustCompletionRate === undefined
                    ? '—'
                    : `${state.metrics.mustCompletionRate}%`}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                  必做 {state?.metrics.mustDone ?? 0}/{state?.metrics.mustTotal ?? 0} · 专注 {budget?.focusedMinutesToday || 0}m
                </div>
              </div>

              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                <label className="block text-[11px] text-[var(--muted-foreground)]">首次独立正确率</label>
                <div className="mt-1 flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    placeholder="75"
                    value={accuracyInput}
                    onChange={(e) => setAccuracyInput(e.target.value)}
                    className="w-20 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-base font-bold outline-none"
                  />
                  <span className="text-sm font-semibold text-[var(--muted-foreground)]">%</span>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                <div className="text-[11px] text-[var(--muted-foreground)]">攻克薄弱点数量</div>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setWeaknessCount((n) => Math.max(0, n - 1))}
                    className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--card-border)] bg-[var(--card)] text-sm font-bold"
                  >
                    -
                  </button>
                  <span className="min-w-[24px] text-center text-xl font-bold">{weaknessCount}</span>
                  <button
                    type="button"
                    onClick={() => setWeaknessCount((n) => Math.min(99, n + 1))}
                    className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--card-border)] bg-[var(--card)] text-sm font-bold"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-[11px] font-medium text-[var(--muted-foreground)]">今天真正解决的薄弱点</label>
                <textarea
                  rows={2}
                  value={weaknessNote}
                  onChange={(e) => setWeaknessNote(e.target.value)}
                  placeholder="例如：弄清了楞次定律磁通量变化方向与感应电流判定…"
                  className="mt-1 w-full resize-none rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs outline-none focus:border-[var(--brand)]"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-[var(--muted-foreground)]">今日 MEMO（节奏复盘）</label>
                <textarea
                  rows={2}
                  value={memoNote}
                  onChange={(e) => setMemoNote(e.target.value)}
                  placeholder="例如：按课表排 90m 刚好做完，明天自习课先写 CS Past Paper…"
                  className="mt-1 w-full resize-none rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs outline-none focus:border-[var(--brand)]"
                />
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold">近 7 天完成与专注节奏</h2>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">点击任意日期可回看当天任务清单与复盘</p>
            <div className="mt-4 space-y-2">
              {(state?.recent7Days || []).map((day) => {
                const rate = day.mustRate ?? (day.totalCount > 0 ? Math.round((day.doneCount / day.totalCount) * 100) : 0);
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setSelectedDate(day.date)}
                    className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left text-xs ${
                      day.date === selectedDate ? 'bg-[var(--background)] ring-1 ring-[var(--brand)]/50' : 'hover:bg-[var(--background)]'
                    }`}
                  >
                    <span className="w-12 shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">{day.date.slice(5)}</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--background)]">
                      <div
                        className={`h-full rounded-full ${rate >= 80 ? 'bg-emerald-500' : rate >= 50 ? 'bg-amber-500' : 'bg-zinc-400'}`}
                        style={{ width: `${Math.min(100, rate)}%` }}
                      />
                    </div>
                    <span className="w-32 shrink-0 text-right text-[11px] text-[var(--muted-foreground)]">
                      {day.mustTotal > 0 ? `必做 ${day.mustDone}/${day.mustTotal}` : `${day.doneCount}/${day.totalCount}`} · {day.completedMinutes}m
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Today's Completed Items & Actual-Time Log + Historical Estimation Reference */}
          <section className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">今日完成与实际用时记录</h2>
                <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                  今日已完成 {state?.durationStats?.todayCompletedLog.length || 0} 项 · 实际累计投入 {state?.durationStats?.todayActualTotalMinutes || 0} 分钟
                </p>
              </div>
              {state?.durationStats?.avgAccuracyRatio !== null && state?.durationStats?.avgAccuracyRatio !== undefined && (
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-500">
                  历史实耗/预估比：{Math.round(state.durationStats.avgAccuracyRatio * 100)}%
                </span>
              )}
            </div>
            {(state?.durationStats?.todayCompletedLog.length || 0) === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--card-border)] p-4 text-center text-xs text-[var(--muted-foreground)]">
                勾选完成任务时会弹出轻量化用时记录窗，记录后的每条完成项与真实耗时都会汇总在这里。
              </div>
            ) : (
              <div className="space-y-1.5">
                {state!.durationStats!.todayCompletedLog.map((row) => {
                  const diff = row.actualMinutes > 0 ? row.actualMinutes - row.plannedMinutes : 0;
                  return (
                    <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-medium">
                          {row.courseName && (
                            <span className="rounded bg-[var(--card)] px-1.5 py-0.5 text-[10px] font-semibold">{row.courseName}</span>
                          )}
                          <span className="truncate">{row.title}</span>
                        </div>
                        {row.completionNote && (
                          <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">备注：{row.completionNote}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="text-[var(--muted-foreground)]">计划 {row.plannedMinutes}m</span>
                        <span className="font-semibold text-emerald-500">
                          实耗 {row.actualMinutes > 0 ? row.actualMinutes : row.plannedMinutes}m
                        </span>
                        {row.actualMinutes > 0 && diff !== 0 && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] ${diff > 0 ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500'}`}>
                            {diff > 0 ? `+${diff}m` : `${diff}m`}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 lg:col-span-5">
            <div>
              <h2 className="text-sm font-semibold">历史平均用时参考（辅助排程估算）</h2>
              <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                共沉淀 {state?.durationStats?.totalSamples || 0} 条真实耗时样本 · 课表排任务时会自动提示「均耗 XXm」
              </p>
            </div>
            {(state?.durationStats?.summaryRows.length || 0) === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--card-border)] p-4 text-center text-xs text-[var(--muted-foreground)]">
                暂无历史耗时样本，完成几次任务并记录用时后会自动生成各科估算基准。
              </div>
            ) : (
              <div className="space-y-1.5">
                {state!.durationStats!.summaryRows.slice(0, 8).map((row, idx) => (
                  <div key={`${row.subject}-${row.category}-${idx}`} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs">
                    <div className="truncate font-medium">
                      {row.subject ? `${row.subject} · ` : ''}{(CATEGORY_META[row.category] || CATEGORY_META.other).label}
                      <span className="ml-1.5 text-[10px] text-[var(--muted-foreground)]">({row.samples} 次)</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span className="font-semibold text-[var(--foreground)]">均耗 {row.avgActualMinutes}m</span>
                      {row.biasPct !== 0 && (
                        <span className={`text-[10px] ${row.biasPct > 0 ? 'text-amber-500' : 'text-emerald-500'}`}>
                          {row.biasPct > 0 ? `+${row.biasPct}%` : `${row.biasPct}%`}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Visual Drag-to-Select Daily Free Time Timetable Modal */}
      <FreeTimeSchedulerModal
        open={freeTimeModalOpen}
        dateStr={selectedDate}
        weekdayText={weekdayLabel(selectedDate)}
        daySessions={ttCtx?.daySessions || []}
        initialBlocks={state?.plan.freeBlocks || []}
        source={state?.plan.freeBlocksSource || 'preset'}
        hasWeekdayDefault={Boolean(state?.plan.hasWeekdayDefault)}
        autoPopupEnabled={autoPopupFreeTime}
        onToggleAutoPopup={(next) => {
          setAutoPopupFreeTime(next);
          try {
            window.localStorage.setItem('jackyun-tasks-auto-free-modal', next ? '1' : '0');
          } catch {}
        }}
        onClose={() => setFreeTimeModalOpen(false)}
        onSave={saveFreeBlocks}
      />

      {/* Task Completion Actual-Time Recording Modal */}
      <CompletionLogModal
        task={completingTask}
        onCancel={() => setCompletingTask(null)}
        onSkipAndComplete={async () => {
          if (!completingTask) return;
          const id = completingTask.id;
          setCompletingTask(null);
          await updateTask(id, { status: 'done' }, '已标记完成');
        }}
        onConfirm={async ({ actualMinutes, efficiencyRating, completionNote }) => {
          if (!completingTask) return;
          const id = completingTask.id;
          setCompletingTask(null);
          await updateTask(
            id,
            { status: 'done', actualMinutes, efficiencyRating, completionNote },
            `已完成并记录实际用时 ${actualMinutes} 分钟`,
          );
        }}
      />

      {/* Split Large Task Modal */}
      {splitTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">拆分大任务：{splitTarget.title}</h3>
                <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                  拆成 2–5 个可独立完成的小任务，第一步放今天，其余放本周任务池。
                </p>
              </div>
              <button type="button" onClick={() => setSplitTarget(null)} className="text-lg text-[var(--muted-foreground)]">×</button>
            </div>
            <div className="space-y-2">
              {splitItems.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    value={item.title}
                    onChange={(e) => setSplitItems((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))}
                    placeholder={`子任务 ${idx + 1}`}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min={5}
                    max={180}
                    step={5}
                    value={item.durationMinutes}
                    onChange={(e) => setSplitItems((prev) => prev.map((x, i) => (i === idx ? { ...x, durationMinutes: Number(e.target.value) } : x)))}
                    className="w-16 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-center text-xs"
                  />
                  <select
                    value={item.scopeBucket}
                    onChange={(e) => setSplitItems((prev) => prev.map((x, i) => (i === idx ? { ...x, scopeBucket: e.target.value as ScopeBucket } : x)))}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs"
                  >
                    <option value="today">今天</option>
                    <option value="weekly">周任务池</option>
                  </select>
                </div>
              ))}
              {splitItems.length < 5 && (
                <button
                  type="button"
                  onClick={() => setSplitItems((prev) => [...prev, { title: '', durationMinutes: 20, scopeBucket: 'weekly' }])}
                  className="text-xs font-medium text-[var(--brand)] hover:underline"
                >
                  + 再加一个步骤
                </button>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSplitTarget(null)} className="rounded-xl border border-[var(--card-border)] px-3.5 py-1.5 text-xs">
                取消
              </button>
              <button
                type="button"
                disabled={splitting}
                onClick={() => void confirmSplit()}
                className="rounded-xl bg-[var(--brand)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                {splitting ? '拆分中…' : '确认拆分'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* JSON Import/Export & Evening Template Modal */}
      {jsonModalOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">任务 JSON 导入导出 & 快捷模板</h3>
              <button type="button" onClick={() => setJsonModalOpen(false)} className="text-lg text-[var(--muted-foreground)]">×</button>
            </div>
            <div className="max-h-[70vh] space-y-3 overflow-y-auto">
              <DesktopDataTransfer
                title={isEn ? 'Task import and export' : '任务导入导出'}
                description={isEn ? 'Import up to 50 tasks from JSON. Existing IDs are skipped; current data is preserved.' : '支持一次导入最多 50 条任务，已有 ID 会跳过，现有数据不会被覆盖。'}
                prompt={tasksTransferPrompt}
                filename={`jackyun-tasks-${selectedDate}.json`}
                input={jsonImportText}
                onInput={setJsonImportText}
                getExport={exportTasksJson}
                onImport={handleImportTasksJson}
                isEn={isEn}
              />
              {error && <p role="alert" className="rounded-xl bg-red-500/10 p-2 text-xs text-red-500">{error}</p>}
              <button
                type="button"
                onClick={() => { setJsonModalOpen(false); void applyEveningTemplate(); }}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium"
              >
                {isEn ? 'Apply 120-minute evening template' : '套用 120 分钟晚自习模板'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
