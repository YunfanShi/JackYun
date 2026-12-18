import type { FreeTimeBlock } from './desktop-tasks-modals';

export type ScopeBucket = 'today' | 'weekly' | 'inbox';
export type PriorityTier = 'must' | 'should' | 'could';
export type TaskCategory = 'homework' | 'independent' | 'cue-review' | 'exam' | 'note' | 'preview' | 'other';
export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';
export type ViewMode = 'list' | 'matrix' | 'schedule' | 'kanban' | 'exams';
export type SmartListKey = 'today' | 'next7' | 'pool' | 'overdue' | 'all' | 'completed';
export type SortByKey = 'smart' | 'time' | 'duration' | 'deadline';

export interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
  durationMinutes?: number;
  completedAt?: string;
  createdAt?: string;
}

export interface PlannerTask {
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
  location?: string;
  reminderMinutesBefore?: number | null;
  reminderAt?: string;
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

export interface TimetableCourseInfo {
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

export interface TimetableDaySession {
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

export interface GroupedDayCourse {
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

export interface StudySlot {
  id: string;
  kind: 'self-study' | 'free-gap' | 'evening';
  label: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface TimetableContext {
  date: string;
  dayOfWeek: number;
  hasTimetable: boolean;
  courses: TimetableCourseInfo[];
  daySessions: TimetableDaySession[];
  groupedDayCourses: GroupedDayCourse[];
  studySlots: StudySlot[];
}

export interface DayPlan {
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

export interface DurationEstimateEntry {
  avgActualMinutes: number;
  avgPlannedMinutes: number;
  biasPct: number;
  samples: number;
  courseId: string;
  subject: string;
  category: TaskCategory;
}

export interface CompletedLogRow {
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

export interface DurationStatsSummary {
  estimates: Record<string, DurationEstimateEntry>;
  summaryRows: DurationEstimateEntry[];
  totalSamples: number;
  avgAccuracyRatio: number | null;
  todayCompletedLog: CompletedLogRow[];
  todayActualTotalMinutes: number;
}

export interface PlannerBudget {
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

export interface RecentDayStat {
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

export interface PlannerState {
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

export interface SmartParsedPreview {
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
  location?: string | null;
  reminderMinutesBefore?: number | null;
  reminderAt?: string | null;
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

export type CourseActionKey = 'homework' | 'note-cue' | 'cue-review' | 'unit-practice' | 'exam' | 'preview' | 'custom';

export interface CheckedCourseConfig {
  actions: CourseActionKey[];
  actionCounts: Partial<Record<CourseActionKey, number>>;
  actionDurations: Partial<Record<CourseActionKey, string>>;
  units: string[];
  customTitle: string;
  slotId: string;
  recurrencePreset: string;
  durationOverride: string;
}

export interface ActiveFocusTaskSession {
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

export const ACTIVE_FOCUS_STORAGE_KEY = 'jackyun-tasks-active-focus-v1';
export const IDLE_TIMEOUT_STORAGE_KEY = 'jackyun-tasks-idle-timeout-min-v1';

export function formatStopwatch(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const COURSE_ACTIONS_ZH: Array<{
  key: CourseActionKey;
  label: string;
  minutes: number;
  tier: PriorityTier;
  icon: string;
}> = [
  { key: 'homework', label: '课后作业', minutes: 35, tier: 'must', icon: 'assignment' },
  { key: 'note-cue', label: '笔记整理 & 制卡', minutes: 25, tier: 'should', icon: 'style' },
  { key: 'cue-review', label: '到期 CUE 复习', minutes: 20, tier: 'should', icon: 'psychology' },
  { key: 'unit-practice', label: '章节专项刷题', minutes: 40, tier: 'should', icon: 'track_changes' },
  { key: 'exam', label: '限时模考', minutes: 60, tier: 'should', icon: 'timer' },
  { key: 'preview', label: '下节预习', minutes: 15, tier: 'could', icon: 'menu_book' },
  { key: 'custom', label: '自定义事项', minutes: 30, tier: 'should', icon: 'edit' },
];

export const COURSE_ACTIONS_EN: typeof COURSE_ACTIONS_ZH = [
  { key: 'homework', label: 'Homework', minutes: 35, tier: 'must', icon: 'assignment' },
  { key: 'note-cue', label: 'Notes & Cards', minutes: 25, tier: 'should', icon: 'style' },
  { key: 'cue-review', label: 'Due CUE Review', minutes: 20, tier: 'should', icon: 'psychology' },
  { key: 'unit-practice', label: 'Topic Practice', minutes: 40, tier: 'should', icon: 'track_changes' },
  { key: 'exam', label: 'Timed Mock', minutes: 60, tier: 'should', icon: 'timer' },
  { key: 'preview', label: 'Class Preview', minutes: 15, tier: 'could', icon: 'menu_book' },
  { key: 'custom', label: 'Custom Task', minutes: 30, tier: 'should', icon: 'edit' },
];

export const CATEGORY_META_ZH: Record<TaskCategory, { label: string; color: string; dot: string }> = {
  homework: { label: '学校作业', color: 'text-sky-500 border-sky-500/30 bg-sky-500/10', dot: 'bg-sky-500' },
  independent: { label: '专项刷题', color: 'text-violet-500 border-violet-500/30 bg-violet-500/10', dot: 'bg-violet-500' },
  'cue-review': { label: 'CUE 错题复习', color: 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10', dot: 'bg-emerald-500' },
  exam: { label: '限时模考', color: 'text-amber-500 border-amber-500/30 bg-amber-500/10', dot: 'bg-amber-500' },
  note: { label: '笔记 & 制卡', color: 'text-cyan-500 border-cyan-500/30 bg-cyan-500/10', dot: 'bg-cyan-500' },
  preview: { label: '课程预习', color: 'text-teal-500 border-teal-500/30 bg-teal-500/10', dot: 'bg-teal-500' },
  other: { label: '其他学习', color: 'text-[var(--muted-foreground)] border-[var(--card-border)] bg-[var(--background)]', dot: 'bg-zinc-400' },
};

export const CATEGORY_META_EN: typeof CATEGORY_META_ZH = {
  homework: { label: 'Homework', color: 'text-sky-500 border-sky-500/30 bg-sky-500/10', dot: 'bg-sky-500' },
  independent: { label: 'Practice', color: 'text-violet-500 border-violet-500/30 bg-violet-500/10', dot: 'bg-violet-500' },
  'cue-review': { label: 'CUE Review', color: 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10', dot: 'bg-emerald-500' },
  exam: { label: 'Timed Mock', color: 'text-amber-500 border-amber-500/30 bg-amber-500/10', dot: 'bg-amber-500' },
  note: { label: 'Notes & Cards', color: 'text-cyan-500 border-cyan-500/30 bg-cyan-500/10', dot: 'bg-cyan-500' },
  preview: { label: 'Preview', color: 'text-teal-500 border-teal-500/30 bg-teal-500/10', dot: 'bg-teal-500' },
  other: { label: 'Other', color: 'text-[var(--muted-foreground)] border-[var(--card-border)] bg-[var(--background)]', dot: 'bg-zinc-400' },
};

export const TIER_META_ZH: Record<PriorityTier, { title: string; short: string; subtitle: string; badge: string; ring: string; checkRing: string }> = {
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

export const TIER_META_EN: typeof TIER_META_ZH = {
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

export function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(ymd: string, delta: number) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function weekdayLabel(ymd: string, isEn = false) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  return (isEn ? WEEKDAY_EN : WEEKDAY_ZH)[dt.getDay()] || '';
}

export function daysBetween(fromYmd: string, toYmd: string) {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1, 12).getTime();
  const t2 = new Date(y2, m2 - 1, d2, 12).getTime();
  return Math.round((t2 - t1) / 86_400_000);
}

export function hhmmAddMinutes(hhmm: string, mins: number) {
  const m = hhmm.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return '';
  const total = Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]) + mins);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export async function sqlCall<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.ok === false) throw new Error(json?.error || `请求失败（HTTP ${res.status}）`);
  return (json?.result !== undefined ? json.result : json) as T;
}
