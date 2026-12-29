import type { CueReview, LearningStatus, StudyCue } from './schedule-control.ts';
import { cueContentSignature } from './learning-assistance.ts';

/**
 * FSRS-inspired Forgetting Curve & Scientific Review Engine for JackYun CUE.
 *
 * Power-law forgetting curve (FSRS-4.5):
 *   R(t, S) = (1 + (19 / 81) * (t / S)) ^ (-0.5)
 * where:
 *   t = elapsed days since last review
 *   S = memory stability in days (interval where recall probability drops to 90%)
 *   R = current retrievability in [0, 1]
 */

export type FsrsGrade = 1 | 2 | 3 | 4; // 1=Again(忘了), 2=Hard(模糊), 3=Good(想起), 4=Easy(秒过)

export type CueReviewMethod = 'fsrs' | 'interleave' | 'feynman' | 'cram' | 'triage';

export interface CueFsrsConfig {
  /** Target recall probability at review time. Higher = more aggressive review cadence (0.85 relaxed, 0.90 balanced, 0.93 aggressive default, 0.95 exam crunch). */
  targetRetention: 0.85 | 0.9 | 0.93 | 0.95;
  /** Maximum review cards per day to prevent review avalanche. 0 = unlimited. */
  dailyReviewCap: number;
  /** Maximum brand-new unreviewed cards introduced per day. */
  dailyNewCap: number;
  /** Selected scientific review method. */
  reviewMethod: CueReviewMethod;
  /** Max interval in days (default 120 for tighter exam-ready retention). */
  maxIntervalDays: number;
  /** Optional subject -> YYYY-MM-DD exam date map for exam-aware scheduling compression. */
  subjectExamDates?: Record<string, string>;
}

export const DEFAULT_CUE_FSRS_CONFIG: CueFsrsConfig = {
  targetRetention: 0.9,
  dailyReviewCap: 25,
  dailyNewCap: 8,
  reviewMethod: 'fsrs',
  maxIntervalDays: 120,
  subjectExamDates: {},
};

export const CUE_FSRS_CONFIG_STORAGE_KEY = 'jackyun_cue_fsrs_config_v1';

export const CUE_REVIEW_METHOD_META: Record<
  CueReviewMethod,
  { label: string; shortLabel: string; badge: string; description: string }
> = {
  fsrs: {
    label: '遗忘曲线精准复习',
    shortLabel: '遗忘曲线',
    badge: 'FSRS 推荐',
    description: '只推送记忆保持率跌破目标线的临忘卡 + 每日限额新卡，高保持率卡片自动免打扰。',
  },
  interleave: {
    label: '穿插交替复习',
    shortLabel: '穿插交替',
    badge: 'Interleaving',
    description: '跨学科、跨单元交替出题，打破顺背错觉，显著提升考试时的题型辨别与迁移能力。',
  },
  feynman: {
    label: '费曼自测 & 信心校准',
    shortLabel: '费曼校准',
    badge: '元认知',
    description: '翻面前先预测把握度并试着用自己的话讲清楚，精准抓出「自以为会」的错觉掌握。',
  },
  cram: {
    label: '弱项 & 顽固错题突击',
    shortLabel: '弱项突击',
    badge: '考前聚焦',
    description: '集中火力攻克反复遗忘的顽固错题（Leech）、重点标记卡与低保持率薄弱项。',
  },
  triage: {
    label: '积压快速减负过筛',
    shortLabel: '快速减负',
    badge: '清理积压',
    description: '专治积压太多：1 分钟快速浏览，把不需要复习的卡一键「秒过 +30 天」或「永久免复习」。',
  },
};

export interface CueMemoryMetrics {
  /** Stability in days (time for retrievability to decay to 90%). */
  stability: number;
  /** Difficulty in [1, 10] (higher = harder). */
  difficulty: number;
  /** Current retrievability in [0, 1]. Undefined for brand-new unreviewed cards. */
  retrievability: number | null;
  /** Days elapsed since last review. */
  elapsedDays: number;
  /** Total lapses (forgotten count). */
  lapses: number;
  /** Total review count. */
  reps: number;
  /** Whether the card is a leech (repeatedly forgotten). */
  isLeech: boolean;
  /** Whether the card is brand-new (never reviewed). */
  isNew: boolean;
  /** Whether the card is permanently suspended / archived from review. */
  isSuspended: boolean;
  /** Whether the card is currently snoozed past today. */
  isSnoozed: boolean;
  /** Whether the card is in safe memory zone (high retrievability, does not need review today). */
  isMemorySafe: boolean;
  /** Urgency score (higher = more urgent to review). */
  urgencyScore: number;
  /** Human-readable memory status label. */
  memoryLabel: string;
  /** Days remaining until this subject's configured exam date, if any (>= 0). */
  examDaysRemaining?: number | null;
}

export interface FsrsScheduleResult {
  stability: number;
  difficulty: number;
  lapses: number;
  reps: number;
  intervalDays: number;
  nextReviewDate: string;
  retrievabilityBefore: number | null;
  grade: FsrsGrade;
  status: LearningStatus;
  scheduleReason: string;
  /** True when this call replaced an earlier rating on the same calendar day without stacking reps/lapses. */
  isSameDayRegrade: boolean;
  /** Pre-today baseline snapshot to persist on StudyCue.fsrsTodayAnchor. */
  todayAnchor: NonNullable<StudyCue['fsrsTodayAnchor']>;
  /** True when nextReviewDate was capped by the subject's upcoming exam date. */
  examCapped?: boolean;
}

export interface SmartCueQueueResult {
  /** Cards selected for today's active session (respecting dailyReviewCap & dailyNewCap & reviewMethod). */
  todayQueue: StudyCue[];
  /** Actually due forgetting-curve review cards (before daily cap). */
  forgettingDue: StudyCue[];
  /** Brand-new unreviewed cards (before daily new cap). */
  newPool: StudyCue[];
  /** Cards safely in memory (R > targetRetention) that do NOT need review right now. */
  memorySafe: StudyCue[];
  /** Cards deferred to later days because of dailyReviewCap / dailyNewCap. */
  deferred: StudyCue[];
  /** Cards permanently suspended / archived as "no need to review". */
  suspended: StudyCue[];
  /** Leech (stubborn weak) cards in scope. */
  leeches: StudyCue[];
  /** Per-cue computed memory metrics. */
  metricsById: Map<string, CueMemoryMetrics>;
  /** Average retrievability across reviewed non-suspended cards (0..1, or null if none). */
  averageRetrievability: number | null;
}

const FSRS_FACTOR = 19 / 81;
const FSRS_DECAY = -0.5;

// Initial stability (days) for first-time rating: [Again, Hard, Good, Easy] — tightened for aggressive reinforcement
const INIT_STABILITY: Record<FsrsGrade, number> = {
  1: 0.5,
  2: 1.2,
  3: 2.8,
  4: 6.5,
};

// Initial difficulty (1..10) for first-time rating
const INIT_DIFFICULTY: Record<FsrsGrade, number> = {
  1: 7.8,
  2: 6.4,
  3: 5.0,
  4: 3.4,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  dt.setDate(dt.getDate() + Math.round(days));
  return toDateKey(dt);
}

function daysBetweenYmd(startYmd: string, endYmd: string): number {
  const [y1, m1, d1] = startYmd.split('-').map(Number);
  const [y2, m2, d2] = endYmd.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

export function getSubjectExamDate(
  subjectName: string | undefined,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): string | null {
  const dates = config.subjectExamDates;
  if (!dates || !subjectName) return null;
  const direct = dates[subjectName];
  if (typeof direct === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(direct)) return direct;
  const lower = subjectName.trim().toLowerCase();
  for (const [k, v] of Object.entries(dates)) {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && k.trim().toLowerCase() === lower) {
      return v;
    }
  }
  return null;
}

export function getSubjectExamDaysRemaining(
  subjectName: string | undefined,
  todayYmd: string,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): number | null {
  const examDate = getSubjectExamDate(subjectName, config);
  if (!examDate) return null;
  const diff = daysBetweenYmd(todayYmd, examDate);
  return diff >= 0 ? diff : null;
}

/** FSRS power-law forgetting curve: R(t, S) = (1 + (19/81) * (t / S)) ^ (-0.5). */
export function computeRetrievability(elapsedDays: number, stabilityDays: number): number {
  if (stabilityDays <= 0) return 0;
  const t = Math.max(0, elapsedDays);
  if (t === 0) return 1;
  return clamp(Math.pow(1 + FSRS_FACTOR * (t / stabilityDays), FSRS_DECAY), 0, 1);
}

/** Optimal review interval (days) for a given stability and target retention. */
export function computeOptimalInterval(
  stabilityDays: number,
  targetRetention: number,
  maxIntervalDays = 90,
  fuzzSeed?: string,
): number {
  const r = clamp(targetRetention, 0.7, 0.97);
  const rawDays = (stabilityDays / FSRS_FACTOR) * (Math.pow(r, 1 / FSRS_DECAY) - 1);
  let days = Math.max(1, Math.round(rawDays));
  // Gentle deterministic fuzz (±5%) for intervals >= 7 days to prevent review clustering
  if (fuzzSeed && days >= 7) {
    const span = Math.max(1, Math.round(days * 0.05));
    const offset = (stableHash(fuzzSeed) % (span * 2 + 1)) - span;
    days = Math.max(2, days + offset);
  }
  return clamp(days, 1, maxIntervalDays);
}

/** Map legacy 3-level LearningStatus to default FSRS grade. */
export function statusToFsrsGrade(status: LearningStatus): FsrsGrade {
  if (status === 'unclear') return 1;
  if (status === 'partial') return 2;
  return 3;
}

/** Map FSRS grade back to backward-compatible LearningStatus. */
export function fsrsGradeToStatus(grade: FsrsGrade): LearningStatus {
  if (grade === 1) return 'unclear';
  if (grade === 2) return 'partial';
  return 'stable';
}

/** Infer FSRS memory parameters for both upgraded and legacy CUE cards. */
export function inferCueFsrsState(
  cue: StudyCue,
  cueHistory: CueReview[],
): { stability: number; difficulty: number; lapses: number; reps: number } {
  const hasStoredFsrs =
    typeof cue.fsrsStability === 'number' &&
    Number.isFinite(cue.fsrsStability) &&
    cue.fsrsStability > 0 &&
    typeof cue.fsrsDifficulty === 'number' &&
    Number.isFinite(cue.fsrsDifficulty);

  if (hasStoredFsrs) {
    return {
      stability: cue.fsrsStability!,
      difficulty: clamp(cue.fsrsDifficulty!, 1, 10),
      lapses: Math.max(0, Math.round(cue.fsrsLapses ?? 0)),
      reps: Math.max(0, Math.round(cue.fsrsReps ?? cueHistory.length)),
    };
  }

  // Infer from legacy fields (intervalDays, easeFactor, streak, status, cueHistory)
  const lapses = cueHistory.filter((r) => r.status === 'unclear').length;
  const partials = cueHistory.filter((r) => r.status === 'partial').length;
  const reps = Math.max(cueHistory.length, cue.lastReviewedAt ? Math.max(1, cue.streak) : 0);

  if (!cue.lastReviewedAt && reps === 0) {
    return { stability: 0, difficulty: 5.0, lapses: 0, reps: 0 };
  }

  // Legacy easeFactor is in [1.3, 3.0]; map inversely to difficulty [1, 10]
  const ease = clamp(cue.easeFactor || 2.5, 1.3, 3.0);
  const easeDiff = 10 - ((ease - 1.3) / 1.7) * 7.5; // 2.5 -> ~4.7, 1.3 -> 10, 3.0 -> 2.5
  const userDiffOffset =
    cue.userDifficulty === 'easy' ? -1.4 : cue.userDifficulty === 'hard' ? 1.4 : 0;
  const difficulty = round2(clamp(easeDiff + userDiffOffset + lapses * 0.35 + partials * 0.15, 1.5, 9.8));

  // Estimate stability from intervalDays / masteredIntervalDays
  let stability = Math.max(1, cue.intervalDays || 1);
  if (cue.masteredIntervalDays && cue.masterySignature === cueContentSignature(cue)) {
    stability = Math.max(stability, cue.masteredIntervalDays);
  }
  if (cue.status === 'unclear') stability = Math.min(stability, 1.0);
  else if (cue.status === 'partial') stability = Math.min(stability, Math.max(2.0, stability * 0.65));
  else if (cue.status === 'stable' && cue.streak >= 3) {
    stability = Math.max(stability, Math.min(90, cue.streak * 6));
  }

  return {
    stability: round1(clamp(stability, 0.5, 365)),
    difficulty,
    lapses,
    reps,
  };
}

/** Check if a cue is permanently suspended (archived / no need to review). */
export function isCueSuspended(cue: StudyCue): boolean {
  return cue.reviewSuspended === true;
}

/** Check if a cue is snoozed past `today` (YYYY-MM-DD). */
export function isCueSnoozed(cue: StudyCue, today: string): boolean {
  return Boolean(cue.snoozeUntil && cue.snoozeUntil > today);
}

/**
 * Compute realistic initial recall probability right after a review (t = 0)
 * based on the card's latest rating / status, maturity, and lapse count.
 * Prevents "Again (不会/忘了)" or "Hard (模糊)" from falsely displaying 100%.
 */
export function computePostReviewBaseRetention(
  cue: StudyCue,
  latestReview: CueReview | undefined,
  stability: number,
  lapses: number,
  reps: number,
): number {
  const statusGrade: FsrsGrade =
    cue.status === 'unclear' ? 1 : cue.status === 'partial' ? 2 : 3;
  const rawGrade = (latestReview as (CueReview & { fsrsGrade?: FsrsGrade }) | undefined)?.fsrsGrade;
  const recordedGrade: FsrsGrade | undefined =
    rawGrade === 1 || rawGrade === 2 || rawGrade === 3 || rawGrade === 4
      ? rawGrade
      : latestReview?.scheduleReason?.includes('⚡ 秒过')
        ? 4
        : undefined;
  // Never let a stale higher grade override a current unclear/partial status
  const effectiveGrade: FsrsGrade =
    cue.status === 'unclear'
      ? 1
      : cue.status === 'partial'
        ? 2
        : recordedGrade === 4 || (recordedGrade === undefined && stability >= 14 && cue.status === 'stable' && reps <= 1)
          ? 4
          : recordedGrade ?? statusGrade;

  if (effectiveGrade === 1) {
    // Again / 不会 / 忘了: low baseline retention (25% on 1st lapse, down to 10% on repeated lapses)
    return round2(clamp(0.3 - Math.min(Math.max(1, lapses), 4) * 0.05, 0.1, 0.3));
  }
  if (effectiveGrade === 2) {
    // Hard / 模糊: partial recall (62%–66%, lower with repeated lapses)
    return round2(clamp(0.66 - Math.min(lapses, 3) * 0.04, 0.52, 0.66));
  }
  if (effectiveGrade === 4) {
    // Easy / 秒过: near-full retention
    return stability >= 30 ? 0.99 : 0.97;
  }
  // Good / 想起: scales with memory maturity instead of jumping straight to 100%
  if (reps <= 1 || stability < 7) return 0.88;
  if (stability < 21) return 0.93;
  return 0.96;
}

/** Compute full FSRS forgetting-curve metrics for a single CUE on `today`. */
export function evaluateCueMemory(
  cue: StudyCue,
  cueHistory: CueReview[],
  today: string,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): CueMemoryMetrics {
  const { stability, difficulty, lapses, reps } = inferCueFsrsState(cue, cueHistory);
  const suspended = isCueSuspended(cue);
  const snoozed = isCueSnoozed(cue, today);
  const isNew = !cue.lastReviewedAt && reps === 0;

  const recent5 = cueHistory
    .toSorted((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))
    .slice(0, 5);
  const latestReview = recent5[0];
  const recentMisses = recent5.filter((r) => r.status !== 'stable').length;
  const isLeech = lapses >= 4 || (recent5.length >= 3 && recentMisses >= 3);

  if (isNew) {
    const urgencyScore = (cue.reviewImportant ? 40 : 0) + (cue.examStatus === 'tested' ? 15 : 0) + 10;
    return {
      stability: 0,
      difficulty,
      retrievability: null,
      elapsedDays: 0,
      lapses: 0,
      reps: 0,
      isLeech: false,
      isNew: true,
      isSuspended: suspended,
      isSnoozed: snoozed,
      isMemorySafe: false,
      urgencyScore,
      memoryLabel: suspended ? '已归档免复习' : '未初学新卡',
    };
  }

  const lastDate = cue.lastReviewedAt ? toDateKey(new Date(cue.lastReviewedAt)) : today;
  const elapsedDays = Math.max(0, daysBetweenYmd(lastDate, today));
  const decayFactor = computeRetrievability(elapsedDays, Math.max(0.5, stability));
  const baseRetention = computePostReviewBaseRetention(cue, latestReview, stability, lapses, reps);
  const retrievability = clamp(baseRetention * decayFactor, 0, 1);

  // Is this card in the "safe memory zone" (does NOT need review today)?
  // Cards rated "不会/忘了 (unclear)" or "模糊 (partial)" are NEVER memory-safe, even if reviewed today.
  const nextReviewInFuture = Boolean(cue.nextReviewDate && cue.nextReviewDate > today);
  const reviewedToday = lastDate >= today;
  const isWeakNow = cue.status === 'unclear' || cue.status === 'partial';
  const rThreshold = config.targetRetention + 0.02;

  const examDate = getSubjectExamDate(cue.subjectName, config);
  const examDaysRemaining = getSubjectExamDaysRemaining(cue.subjectName, today, config);
  const examUrgencyBoost =
    examDaysRemaining === null
      ? 0
      : examDaysRemaining <= 3
        ? 36
        : examDaysRemaining <= 7
          ? 26
          : examDaysRemaining <= 14
            ? 16
            : examDaysRemaining <= 30
              ? 8
              : 0;
  const scheduledPastExam = Boolean(
    examDate &&
      examDaysRemaining !== null &&
      examDaysRemaining <= 14 &&
      cue.nextReviewDate &&
      cue.nextReviewDate > examDate &&
      retrievability < 0.94,
  );

  const isMemorySafe =
    !suspended &&
    !isWeakNow &&
    !scheduledPastExam &&
    (reviewedToday ||
      retrievability > rThreshold ||
      (nextReviewInFuture && retrievability >= config.targetRetention));

  // Urgency score: lower retrievability + higher importance + leech + exam proximity = higher urgency
  const forgettingDrop = Math.max(0, 1 - retrievability);
  const overdueDays = cue.nextReviewDate ? Math.max(0, daysBetweenYmd(cue.nextReviewDate, today)) : 0;
  const urgencyScore =
    forgettingDrop * 100 +
    (cue.status === 'unclear' ? 35 : cue.status === 'partial' ? 18 : 0) +
    (cue.reviewImportant ? 28 : 0) +
    (isLeech ? 22 : 0) +
    (cue.examStatus === 'tested' && retrievability < 0.92 ? 14 : 0) +
    examUrgencyBoost +
    Math.min(20, overdueDays * 1.5);

  const pct = Math.round(retrievability * 100);
  const memoryLabel = suspended
    ? '已归档免复习'
    : snoozed
      ? `延后至 ${cue.snoozeUntil?.slice(5)}`
      : cue.status === 'unclear'
        ? `${isLeech ? '顽固未掌握' : '未掌握'} · 保持率 ${pct}%`
        : cue.status === 'partial'
          ? `记忆模糊 · 保持率 ${pct}%`
          : isLeech && retrievability < 0.9
            ? `顽固错题 · 保持率 ${pct}%`
            : retrievability < 0.72
              ? `急需抢救 · 保持率 ${pct}%`
              : retrievability <= config.targetRetention + 0.02
                ? `遗忘临界 · 保持率 ${pct}%`
                : `记忆稳固 · 保持率 ${pct}%`;

  return {
    stability,
    difficulty,
    retrievability,
    elapsedDays,
    lapses,
    reps,
    isLeech,
    isNew: false,
    isSuspended: suspended,
    isSnoozed: snoozed,
    isMemorySafe,
    urgencyScore: round1(urgencyScore),
    memoryLabel,
    examDaysRemaining,
  };
}

export interface CuePointRecall { total:number; independent:number[]; hinted:number[]; missed:number[] }
export interface FsrsReviewEvidence {
  /** Explicit per-mark recall evidence; absent for legacy ambiguous scores. */
  pointRecall?: CuePointRecall;
  /** Marking-point coverage ratio in [0, 1] from Answer Card. */
  markingCoverage?: number;
  /** Active recall focus duration in seconds on this card. */
  focusSeconds?: number;
  /** Existing due counts per YYYY-MM-DD for ±1 day load balancing. */
  scheduledCountsByDate?: Record<string, number>;
}

/**
 * FSRS-4.5 next-state scheduler for a given rating grade (1=Again, 2=Hard, 3=Good, 4=Easy).
 * Supports clean same-day re-rating, objective performance calibration (marking-point coverage & recall time),
 * exam-aware retention ramping + deadline capping, and ±1 day load balancing.
 */
export function scheduleFsrsReview(
  cue: StudyCue,
  cueHistory: CueReview[],
  grade: FsrsGrade,
  reviewedAt: Date,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
  evidence?: FsrsReviewEvidence,
): FsrsScheduleResult {
  const reviewedDate = toDateKey(reviewedAt);
  const status = fsrsGradeToStatus(grade);

  const lastReviewedDate = cue.lastReviewedAt ? toDateKey(new Date(cue.lastReviewedAt)) : null;
  const isSameDayRegrade = lastReviewedDate === reviewedDate;

  // Determine the clean pre-today baseline so same-day re-rating replaces today's judgment
  // instead of stacking reps/lapses or penalizing stability with elapsedDays === 0.
  let baselineCue: StudyCue = cue;
  let baselineHistory: CueReview[] = cueHistory;
  let prior: { stability: number; difficulty: number; lapses: number; reps: number };
  let todayAnchor: NonNullable<StudyCue['fsrsTodayAnchor']>;

  if (isSameDayRegrade && cue.fsrsTodayAnchor && cue.fsrsTodayAnchor.date === reviewedDate) {
    todayAnchor = cue.fsrsTodayAnchor;
    prior = {
      stability: todayAnchor.stability,
      difficulty: todayAnchor.difficulty,
      lapses: todayAnchor.lapses,
      reps: todayAnchor.reps,
    };
    baselineHistory = cueHistory.filter((r) => toDateKey(new Date(r.reviewedAt)) < reviewedDate);
    baselineCue = {
      ...cue,
      lastReviewedAt: todayAnchor.lastReviewedAt,
      status: todayAnchor.status ?? cue.status,
      fsrsStability: todayAnchor.stability,
      fsrsDifficulty: todayAnchor.difficulty,
      fsrsLapses: todayAnchor.lapses,
      fsrsReps: todayAnchor.reps,
    };
  } else if (isSameDayRegrade) {
    // Legacy card rated earlier today without fsrsTodayAnchor: reconstruct pre-today history
    baselineHistory = cueHistory.filter((r) => toDateKey(new Date(r.reviewedAt)) < reviewedDate);
    const latestBeforeToday = baselineHistory.toSorted((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
    const reconstructedReps = Math.max(0, (cue.fsrsReps ?? cueHistory.length) - Math.max(1, cueHistory.length - baselineHistory.length));
    const reconstructedLapses = Math.max(0, baselineHistory.filter((r) => r.status === 'unclear').length);
    prior = {
      stability: cue.fsrsStability ?? 2.8,
      difficulty: cue.fsrsDifficulty ?? 5.0,
      lapses: reconstructedLapses,
      reps: reconstructedReps,
    };
    todayAnchor = {
      date: reviewedDate,
      stability: prior.stability,
      difficulty: prior.difficulty,
      lapses: prior.lapses,
      reps: prior.reps,
      lastReviewedAt: latestBeforeToday?.reviewedAt,
      status: latestBeforeToday?.status,
    };
    baselineCue = {
      ...cue,
      lastReviewedAt: latestBeforeToday?.reviewedAt,
      status: latestBeforeToday?.status ?? cue.status,
    };
  } else {
    prior = inferCueFsrsState(cue, cueHistory);
    todayAnchor = {
      date: reviewedDate,
      stability: prior.stability,
      difficulty: prior.difficulty,
      lapses: prior.lapses,
      reps: prior.reps,
      lastReviewedAt: cue.lastReviewedAt,
      status: cue.status,
    };
  }

  const isFirst = !baselineCue.lastReviewedAt && prior.reps === 0;

  let nextStability: number;
  let nextDifficulty: number;
  let nextLapses = prior.lapses;
  const nextReps = prior.reps + 1;
  let retrievabilityBefore: number | null = null;

  if (isFirst) {
    nextStability = INIT_STABILITY[grade];
    nextDifficulty = INIT_DIFFICULTY[grade];
    if (grade === 1) nextLapses += 1;
  } else {
    const lastDate = baselineCue.lastReviewedAt ? toDateKey(new Date(baselineCue.lastReviewedAt)) : reviewedDate;
    const elapsedDays = Math.max(0, daysBetweenYmd(lastDate, reviewedDate));
    const latestPriorReview = baselineHistory
      .toSorted((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
    const basePriorR = computePostReviewBaseRetention(
      baselineCue,
      latestPriorReview,
      prior.stability,
      prior.lapses,
      prior.reps,
    );
    retrievabilityBefore = clamp(
      basePriorR * computeRetrievability(elapsedDays, Math.max(0.5, prior.stability)),
      0,
      1,
    );
    const R = retrievabilityBefore;

    // Mean-reverting difficulty update (FSRS style)
    const meanDifficulty = 4.8;
    const deltaD = -(grade - 3) * 0.75;
    nextDifficulty = clamp(
      0.92 * (prior.difficulty + deltaD) + 0.08 * meanDifficulty,
      1.2,
      9.8,
    );

    if (grade === 1) {
      // Lapse: sharp stability reset so forgotten cards enter tight daily reinforcement
      nextLapses += 1;
      const retainedFactor = Math.pow(Math.max(1, prior.stability), 0.2);
      nextStability = clamp(0.55 * retainedFactor * (11 - nextDifficulty) * 0.08, 0.5, Math.max(1.0, prior.stability * 0.2));
    } else {
      // Successful recall (Hard / Good / Easy) with tighter, more aggressive exam spacing:
      const difficultyFactor = Math.max(0.35, (11 - nextDifficulty) / 6.4);
      const stabilityDecay = Math.pow(Math.max(1, prior.stability), -0.18);
      const retrievabilityGain = Math.exp(1.5 * (1 - R)) - 1;

      const sameDayReview = elapsedDays === 0;
      const baseGrowth = sameDayReview
        ? grade === 4
          ? 1.25
          : grade === 3
            ? 1.0
            : 0.85
        : 1 + difficultyFactor * stabilityDecay * (0.75 + retrievabilityGain * 2.1);

      const gradeMultiplier = grade === 2 ? 0.55 : grade === 4 ? 1.35 : 1.0;
      const effectiveGrowth = sameDayReview
        ? baseGrowth
        : grade === 2
          ? clamp(baseGrowth * gradeMultiplier, 0.85, 1.15)
          : grade === 4
            ? clamp(Math.max(1.65, baseGrowth * gradeMultiplier), 1.65, 2.5)
            : clamp(Math.max(1.2, baseGrowth * gradeMultiplier), 1.2, 2.0);

      nextStability = clamp(prior.stability * effectiveGrowth, 0.8, config.maxIntervalDays);
    }
  }

  // Respect user-selected difficulty gently
  if (cue.userDifficulty === 'easy' && grade >= 3) {
    nextStability = Math.min(config.maxIntervalDays, nextStability * 1.12);
  } else if (cue.userDifficulty === 'hard' && grade <= 3) {
    nextStability = Math.max(0.8, nextStability * 0.8);
  }

  // Objective Performance Calibration (break metacognitive illusion via recall time & marking coverage)
  const calibrationNotes: string[] = [];
  const focusSec = evidence?.focusSeconds;
  const coverage = evidence?.markingCoverage;
  if (grade >= 3 && typeof focusSec === 'number' && Number.isFinite(focusSec) && focusSec > 0) {
    if (focusSec <= 10 && (coverage === undefined || coverage >= 0.85)) {
      nextStability = Math.min(config.maxIntervalDays, nextStability * 1.08);
      calibrationNotes.push(`秒答流畅（${Math.round(focusSec)}s）+8% 稳定度`);
    } else if (focusSec >= 45) {
      nextStability = Math.max(0.8, nextStability * 0.85);
      calibrationNotes.push(`提取耗时较长（${Math.round(focusSec)}s），保守增幅`);
    }
  }

  nextStability = round1(nextStability);
  nextDifficulty = round2(nextDifficulty);

  // Exam-Aware Dynamic Target Retention: smoothly tighten from 0.90 -> 0.95 as exam approaches
  const examDaysRemaining = getSubjectExamDaysRemaining(cue.subjectName, reviewedDate, config);
  const effectiveTargetRetention =
    examDaysRemaining === null
      ? config.targetRetention
      : examDaysRemaining <= 3
        ? Math.max(config.targetRetention, 0.95)
        : examDaysRemaining <= 7
          ? Math.max(config.targetRetention, 0.94)
          : examDaysRemaining <= 14
            ? Math.max(config.targetRetention, 0.92)
            : config.targetRetention;

  let intervalDays: number;
  if (grade === 1) {
    intervalDays = 1;
  } else if (grade === 2) {
    intervalDays = Math.min(
      config.maxIntervalDays,
      Math.max(1, Math.round(computeOptimalInterval(nextStability, effectiveTargetRetention, config.maxIntervalDays) * 0.55)),
    );
  } else {
    intervalDays = computeOptimalInterval(
      nextStability,
      effectiveTargetRetention,
      config.maxIntervalDays,
      `${cue.id}:${nextReps}`,
    );
    if (grade === 4) {
      intervalDays = clamp(Math.max(intervalDays, Math.round(prior.stability * 1.5), 4), 4, config.maxIntervalDays);
    }
  }

  // Marking-point miss correction: if learner missed key points on Answer Card yet clicked Good/Easy,
  // conservatively compress interval to prevent overconfident forgetting.
  if (grade >= 3 && typeof coverage === 'number' && Number.isFinite(coverage) && coverage < 0.8) {
    const hardCap = Math.max(1, Math.round(intervalDays * 0.65));
    if (hardCap < intervalDays) {
      intervalDays = hardCap;
      calibrationNotes.push(`答题卡有漏点（覆盖 ${Math.round(coverage * 100)}%），已保守缩短间隔`);
    }
  }

  // Exam-Aware Scheduling: compress nextReviewDate to 1–2 days before the subject's upcoming exam
  let examCapped = false;
  let maxExamInterval = config.maxIntervalDays;
  if (examDaysRemaining !== null && examDaysRemaining >= 2) {
    const bufferDays = examDaysRemaining >= 4 ? 2 : 1;
    maxExamInterval = Math.max(1, examDaysRemaining - bufferDays);
    if (intervalDays > maxExamInterval) {
      intervalDays = maxExamInterval;
      examCapped = true;
    }
  }

  // Flexible Load Balancing (±15–20% safe retention window, up to ±4 days, cap-aware & exam-safe)
  let loadBalancedDelta = 0;
  if (grade >= 2 && intervalDays >= 2 && evidence?.scheduledCountsByDate) {
    const counts = evidence.scheduledCountsByDate;
    const cap = config.dailyReviewCap > 0 ? config.dailyReviewCap : 25;
    const maxBound = Math.min(config.maxIntervalDays, maxExamInterval);
    const windowHalf = intervalDays === 2 ? 1 : Math.min(4, Math.max(1, Math.round(intervalDays * 0.18)));
    const minDays = Math.max(1, intervalDays === 2 ? 2 : intervalDays - windowHalf);
    const maxDays = Math.min(maxBound, intervalDays + windowHalf);
    const baseDate = addDaysYmd(reviewedDate, intervalDays);
    const baseLoad = counts[baseDate] ?? 0;

    let bestDays = intervalDays;
    let bestLoad = baseLoad;
    for (let d = minDays; d <= maxDays; d += 1) {
      if (d === intervalDays) continue;
      const load = counts[addDaysYmd(reviewedDate, d)] ?? 0;
      const closer = Math.abs(d - intervalDays) < Math.abs(bestDays - intervalDays);
      if (load < bestLoad || (load === bestLoad && closer)) {
        bestLoad = load;
        bestDays = d;
      }
    }
    const nearCap = baseLoad >= Math.floor(cap * 0.8);
    if (bestDays !== intervalDays && ((nearCap && bestLoad < baseLoad) || baseLoad - bestLoad >= 2)) {
      loadBalancedDelta = bestDays - intervalDays;
      intervalDays = bestDays;
    }
  }

  const pointRecall = evidence?.pointRecall;
  if (pointRecall && pointRecall.total > 0) {
    if (pointRecall.missed.length > 0) {
      intervalDays = 1;
      calibrationNotes.push('仍未答出采分点：明日闭卷验证');
    } else if (pointRecall.hinted.length > 0) {
      const complete = pointRecall.independent.length + pointRecall.hinted.length === pointRecall.total;
      const cap = Math.min(3,config.maxIntervalDays,maxExamInterval,examDaysRemaining!==null&&examDaysRemaining<=2?1:Infinity);
      const floor = complete && grade===2 && cap>=2 && (examDaysRemaining===null || examDaysRemaining>2) ? 2 : 1;
      intervalDays = Math.min(cap,Math.max(floor,intervalDays));
      calibrationNotes.push('提示后答出：短间隔独立回忆（不计独立掌握）');
    }
  }
  const nextReviewDate = addDaysYmd(reviewedDate, intervalDays);
  const gradeLabel = grade === 1 ? '○ 忘了' : grade === 2 ? '△ 模糊' : grade === 3 ? '√ 想起' : '⚡ 秒过';
  const rText = retrievabilityBefore !== null ? `，当前保持率 ${Math.round(retrievabilityBefore * 100)}%` : '，首次建立记忆';
  const regradeNote = isSameDayRegrade ? '（已按当日改判替换，未重复叠加次数）' : '';
  const examNote = examCapped && examDaysRemaining !== null ? ` · 考前封顶（距考试 ${examDaysRemaining} 天）` : '';
  const balanceNote = loadBalancedDelta !== 0 ? ` · 弹性削峰 ${loadBalancedDelta > 0 ? `+${loadBalancedDelta}` : loadBalancedDelta} 天` : '';
  const calNote = calibrationNotes.length ? ` · ${calibrationNotes.join('；')}` : '';
  const scheduleReason = `FSRS 遗忘曲线 · ${gradeLabel}${rText}${regradeNote} → 稳定度 S=${nextStability} 天（难度 ${nextDifficulty}），目标保持率 ${Math.round(effectiveTargetRetention * 100)}%，安排 ${intervalDays} 天后（${nextReviewDate.slice(5)}）复习${examNote}${balanceNote}${calNote}。`;

  return {
    stability: nextStability,
    difficulty: nextDifficulty,
    lapses: nextLapses,
    reps: nextReps,
    intervalDays,
    nextReviewDate,
    retrievabilityBefore,
    grade,
    status,
    scheduleReason,
    isSameDayRegrade,
    todayAnchor,
    examCapped,
  };
}

/** Preview next intervals for all 4 FSRS grades (for button labels like "想起 · 12天"). */
export function previewCueGrades(
  cue: StudyCue,
  cueHistory: CueReview[],
  now: Date,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): Record<FsrsGrade, { intervalDays: number; label: string }> {
  const formatDays = (days: number) =>
    days >= 60 ? `${Math.round(days / 30)} 个月` : `${days} 天`;
  const result = {} as Record<FsrsGrade, { intervalDays: number; label: string }>;
  for (const grade of [1, 2, 3, 4] as const) {
    const plan = scheduleFsrsReview(cue, cueHistory, grade, now, config);
    result[grade] = { intervalDays: plan.intervalDays, label: formatDays(plan.intervalDays) };
  }
  return result;
}

/** Interleave cues across subjects and units (round-robin by subject::unit buckets). */
export function interleaveCues(cues: StudyCue[]): StudyCue[] {
  if (cues.length <= 2) return cues;
  const buckets = new Map<string, StudyCue[]>();
  for (const cue of cues) {
    const key = `${cue.subjectName || '默认'}::${cue.unit || '未分单元'}`;
    const list = buckets.get(key);
    if (list) list.push(cue);
    else buckets.set(key, [cue]);
  }
  const queues = [...buckets.values()].sort((a, b) => b.length - a.length);
  const output: StudyCue[] = [];
  let remaining = cues.length;
  let cursor = 0;
  while (remaining > 0) {
    let progressed = false;
    for (let i = 0; i < queues.length; i += 1) {
      const idx = (cursor + i) % queues.length;
      const next = queues[idx].shift();
      if (next) {
        output.push(next);
        remaining -= 1;
        progressed = true;
      }
    }
    cursor += 1;
    if (!progressed) break;
  }
  return output;
}

/**
 * Build today's anti-avalanche Smart CUE Queue using FSRS forgetting-curve metrics
 * and the selected scientific review method.
 */
export function buildSmartCueQueue(
  cues: StudyCue[],
  reviews: CueReview[],
  today: string,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): SmartCueQueueResult {
  const unique = [...new Map(cues.map((c) => [c.id, c])).values()];
  const historyByCue = new Map<string, CueReview[]>();
  for (const review of reviews) {
    const list = historyByCue.get(review.cueId);
    if (list) list.push(review);
    else historyByCue.set(review.cueId, [review]);
  }

  const metricsById = new Map<string, CueMemoryMetrics>();
  const forgettingDue: StudyCue[] = [];
  const newPool: StudyCue[] = [];
  const memorySafe: StudyCue[] = [];
  const suspended: StudyCue[] = [];
  const leeches: StudyCue[] = [];

  let rSum = 0;
  let rCount = 0;

  for (const cue of unique) {
    const history = historyByCue.get(cue.id) ?? [];
    const metrics = evaluateCueMemory(cue, history, today, config);
    metricsById.set(cue.id, metrics);

    if (metrics.isSuspended) {
      suspended.push(cue);
      continue;
    }
    if (metrics.isLeech) {
      leeches.push(cue);
    }
    if (metrics.retrievability !== null) {
      rSum += metrics.retrievability;
      rCount += 1;
    }
    if (metrics.isSnoozed || cue.reviewSkippedOn === today) {
      memorySafe.push(cue);
      continue;
    }
    if (metrics.isNew) {
      newPool.push(cue);
      continue;
    }
    if (metrics.isMemorySafe) {
      memorySafe.push(cue);
      continue;
    }
    forgettingDue.push(cue);
  }

  // Sort forgettingDue by urgency descending (most at-risk of forgetting first)
  forgettingDue.sort(
    (a, b) =>
      (metricsById.get(b.id)?.urgencyScore ?? 0) - (metricsById.get(a.id)?.urgencyScore ?? 0) ||
      (a.nextReviewDate ?? '').localeCompare(b.nextReviewDate ?? '') ||
      a.id.localeCompare(b.id),
  );

  // Sort newPool: important/tested first, then creation order
  newPool.sort(
    (a, b) =>
      (metricsById.get(b.id)?.urgencyScore ?? 0) - (metricsById.get(a.id)?.urgencyScore ?? 0) ||
      a.createdAt.localeCompare(b.createdAt),
  );

  const reviewCap = config.dailyReviewCap > 0 ? config.dailyReviewCap : Number.POSITIVE_INFINITY;
  const rawNewCap = Math.max(0, config.dailyNewCap);
  // Peak-Aware New-Card Brake: throttle new cards when today or next 48h already face a review wave
  const tomorrow = addDaysYmd(today, 1);
  const dayAfter = addDaysYmd(today, 2);
  let upcoming48hDue = 0;
  for (const c of cues) {
    if (isCueSuspended(c) || !c.nextReviewDate) continue;
    if (c.nextReviewDate === tomorrow || c.nextReviewDate === dayAfter) upcoming48hDue += 1;
  }
  const effectiveReviewCap = Number.isFinite(reviewCap) ? reviewCap : 25;
  const newCap =
    forgettingDue.length >= Math.round(effectiveReviewCap * 1.4) || upcoming48hDue >= Math.round(effectiveReviewCap * 2.2)
      ? 0
      : forgettingDue.length >= effectiveReviewCap || upcoming48hDue >= Math.round(effectiveReviewCap * 1.5)
        ? Math.max(1, Math.floor(rawNewCap / 2))
        : rawNewCap;

  let selectedReviews: StudyCue[] = [];
  let selectedNew: StudyCue[] = [];
  let deferred: StudyCue[] = [];

  if (config.reviewMethod === 'cram') {
    // Cram mode: prioritize leeches, weak, important, and lowest retrievability cards
    const cramCandidates = [...forgettingDue, ...leeches.filter((c) => !forgettingDue.includes(c))];
    cramCandidates.sort(
      (a, b) =>
        Number(metricsById.get(b.id)?.isLeech) - Number(metricsById.get(a.id)?.isLeech) ||
        (metricsById.get(b.id)?.urgencyScore ?? 0) - (metricsById.get(a.id)?.urgencyScore ?? 0),
    );
    selectedReviews = cramCandidates.slice(0, reviewCap);
    deferred = [...cramCandidates.slice(reviewCap), ...newPool];
  } else if (config.reviewMethod === 'triage') {
    // Triage mode: show all forgettingDue + newPool so user can blitz-clean backlog
    selectedReviews = forgettingDue;
    selectedNew = newPool;
    deferred = [];
  } else {
    // Standard FSRS / Interleave / Feynman:
    // Cap forgettingDue by dailyReviewCap, and cap new cards by dailyNewCap (remaining room if reviewCap is set)
    selectedReviews = forgettingDue.slice(0, reviewCap);
    const remainingRoom = Number.isFinite(reviewCap)
      ? Math.max(0, Math.min(newCap, Math.max(newCap > 0 ? Math.min(3, newCap) : 0, reviewCap - selectedReviews.length)))
      : newCap;
    selectedNew = newPool.slice(0, remainingRoom);
    deferred = [...forgettingDue.slice(selectedReviews.length), ...newPool.slice(selectedNew.length)];
  }

  let todayQueue = [...selectedReviews, ...selectedNew];

  if (config.reviewMethod === 'interleave') {
    todayQueue = interleaveCues(todayQueue);
  }

  return {
    todayQueue,
    forgettingDue,
    newPool,
    memorySafe,
    deferred,
    suspended,
    leeches,
    metricsById,
    averageRetrievability: rCount > 0 ? round2(rSum / rCount) : null,
  };
}

/** Load persisted FSRS config safely in browser environments. */
export function loadCueFsrsConfig(): CueFsrsConfig {
  if (typeof window === 'undefined') return DEFAULT_CUE_FSRS_CONFIG;
  try {
    const raw = window.localStorage.getItem(CUE_FSRS_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_CUE_FSRS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<CueFsrsConfig>;
    const targetRetention =
      parsed.targetRetention === 0.85 || parsed.targetRetention === 0.9 || parsed.targetRetention === 0.93 || parsed.targetRetention === 0.95
        ? parsed.targetRetention
        : DEFAULT_CUE_FSRS_CONFIG.targetRetention;
    const dailyReviewCap =
      typeof parsed.dailyReviewCap === 'number' && Number.isFinite(parsed.dailyReviewCap)
        ? clamp(Math.round(parsed.dailyReviewCap), 0, 200)
        : DEFAULT_CUE_FSRS_CONFIG.dailyReviewCap;
    const dailyNewCap =
      typeof parsed.dailyNewCap === 'number' && Number.isFinite(parsed.dailyNewCap)
        ? clamp(Math.round(parsed.dailyNewCap), 0, 100)
        : DEFAULT_CUE_FSRS_CONFIG.dailyNewCap;
    const reviewMethod: CueReviewMethod =
      parsed.reviewMethod && parsed.reviewMethod in CUE_REVIEW_METHOD_META
        ? parsed.reviewMethod
        : DEFAULT_CUE_FSRS_CONFIG.reviewMethod;
    const subjectExamDates: Record<string, string> = {};
    if (parsed.subjectExamDates && typeof parsed.subjectExamDates === 'object') {
      for (const [k, v] of Object.entries(parsed.subjectExamDates)) {
        if (typeof k === 'string' && k.trim() && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
          subjectExamDates[k.trim()] = v;
        }
      }
    }
    return {
      targetRetention,
      dailyReviewCap,
      dailyNewCap,
      reviewMethod,
      maxIntervalDays: DEFAULT_CUE_FSRS_CONFIG.maxIntervalDays,
      subjectExamDates,
    };
  } catch {
    return DEFAULT_CUE_FSRS_CONFIG;
  }
}

export function saveCueFsrsConfig(config: CueFsrsConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUE_FSRS_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

/** 14-day review load forecast bucket. */
export interface ReviewForecastDay {
  dayOffset: number;
  date: string;
  label: string;
  dueCount: number;
  overdueIncluded: number;
}

/**
 * Compute a N-day review load forecast so the user can visually spot
 * clustered/piled-up review spikes (e.g., 290 cards all due on Day 0).
 */
export function computeReviewForecast(
  cues: StudyCue[],
  today: string,
  days = 14,
): ReviewForecastDay[] {
  const unique = [...new Map(cues.map((c) => [c.id, c])).values()];
  const buckets: ReviewForecastDay[] = [];
  const byDate = new Map<string, ReviewForecastDay>();
  for (let i = 0; i < days; i += 1) {
    const date = addDaysYmd(today, i);
    const label = i === 0 ? '今天' : i === 1 ? '明天' : date.slice(5);
    const bucket: ReviewForecastDay = { dayOffset: i, date, label, dueCount: 0, overdueIncluded: 0 };
    buckets.push(bucket);
    byDate.set(date, bucket);
  }
  for (const cue of unique) {
    if (isCueSuspended(cue)) continue;
    if (isCueSnoozed(cue, today)) {
      const target = byDate.get(cue.snoozeUntil!);
      if (target) target.dueCount += 1;
      continue;
    }
    if (cue.reviewSkippedOn === today) continue;
    const dueDate = cue.nextReviewDate || (cue.lastReviewedAt ? toDateKey(new Date(cue.lastReviewedAt)) : today);
    if (dueDate <= today) {
      buckets[0].dueCount += 1;
      if (dueDate < today) buckets[0].overdueIncluded += 1;
    } else {
      const target = byDate.get(dueDate);
      if (target) target.dueCount += 1;
    }
  }
  return buckets;
}

/**
 * Smoothly de-cluster / rebalance overdue and clustered CUEs across upcoming days
 * without deleting or suspending them, so every old CUE still gets periodic review
 * at a sustainable daily pace (e.g. max 15–20 cards/day).
 */
export function computeBacklogRebalanceDates(
  cues: StudyCue[],
  reviews: CueReview[],
  today: string,
  dailyTarget = 18,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): { updates: Map<string, string>; movedCount: number; daysSpanned: number } {
  const cap = Math.max(5, Math.min(80, Math.round(dailyTarget)));
  const unique = [...new Map(cues.map((c) => [c.id, c])).values()];
  const historyByCue = new Map<string, CueReview[]>();
  for (const r of reviews) {
    const list = historyByCue.get(r.cueId);
    if (list) list.push(r);
    else historyByCue.set(r.cueId, [r]);
  }

  // Count existing future scheduled cards per date so we fill lighter days first
  const loadByDate = new Map<string, number>();
  const clustered: Array<{ cue: StudyCue; urgency: number }> = [];

  for (const cue of unique) {
    if (isCueSuspended(cue) || isCueSnoozed(cue, today)) continue;
    const dueDate = cue.nextReviewDate || '';
    if (!dueDate || dueDate <= today) {
      const metrics = evaluateCueMemory(cue, historyByCue.get(cue.id) ?? [], today, config);
      if (metrics.isMemorySafe) continue;
      clustered.push({ cue, urgency: metrics.urgencyScore });
    } else {
      loadByDate.set(dueDate, (loadByDate.get(dueDate) ?? 0) + 1);
    }
  }

  // Most urgent (leech / unclear / important / lowest retrievability) stay closest to today
  clustered.sort((a, b) => b.urgency - a.urgency || a.cue.id.localeCompare(b.cue.id));

  const updates = new Map<string, string>();
  let dayOffset = 0;
  let movedCount = 0;

  for (const { cue } of clustered) {
    while (dayOffset < 90) {
      const candidate = addDaysYmd(today, dayOffset);
      const currentLoad = loadByDate.get(candidate) ?? 0;
      if (currentLoad < cap) {
        loadByDate.set(candidate, currentLoad + 1);
        if (dayOffset > 0 && cue.nextReviewDate !== candidate) {
          updates.set(cue.id, candidate);
          movedCount += 1;
        }
        break;
      }
      dayOffset += 1;
    }
  }

  return { updates, movedCount, daysSpanned: dayOffset + 1 };
}

/** Interactive AI learning modes tailored to each CUE card type. */
export type CueInteractiveMode = 'feynman-voice' | 'socratic' | 'variant-exam' | 'cloze-steps' | 'error-spot';

export interface CueInteractiveModeSpec {
  id: CueInteractiveMode;
  label: string;
  shortLabel: string;
  description: string;
  recommended: boolean;
  disabledReason?: string;
}

/**
 * Determine which local-LLM + STT interactive modes are suitable for a given CUE type.
 * For example, formula/calculation/derivation/multiple-choice cards are better tested via
 * variant problems & step cloze rather than pure verbal lecturing, while concept/explain/compare
 * cards shine with Feynman voice teach-back & Socratic questioning.
 */
export function getCueInteractiveModes(cue: Pick<StudyCue, 'type' | 'answer' | 'markingPoints'>): CueInteractiveModeSpec[] {
  const t = cue.type || 'general';
  const isVerbalFriendly = new Set([
    'general',
    'definition',
    'explain',
    'state',
    'compare',
    'process',
    'application',
    'knowledge-point',
    'caution',
    'condition-result',
  ]).has(t);
  const isMathOrStep = new Set(['calculate', 'formula', 'derivation', 'proof', 'process']).has(t);
  const isDiagram = t === 'diagram';
  const isMcq = t === 'multiple-choice';

  return [
    {
      id: 'feynman-voice',
      label: '费曼口述教学（给初学者讲）',
      shortLabel: '费曼讲题',
      description: '用语音或打字把概念讲给“初学者 AI”听，AI 会顺着追问盲区并按得分点打分。',
      recommended: isVerbalFriendly,
      disabledReason: isDiagram
        ? '图表题更适合用「AI 变式情景题」或对照原图自检，纯口述难以表达图形结构。'
        : t === 'calculate'
          ? '纯计算题更适合「AI 变式出题」或「分步推导挖空」，口述容易遗漏运算细节。'
          : undefined,
    },
    {
      id: 'socratic',
      label: '苏格拉底式追问',
      shortLabel: '苏格拉底追问',
      description: 'AI 不直接给答案，通过 2–3 轮层层提问引导你自己把核心逻辑想出来。',
      recommended: isVerbalFriendly || t === 'derivation' || t === 'proof',
    },
    {
      id: 'variant-exam',
      label: 'AI 变式考题（换情景/换数字）',
      shortLabel: '变式考题',
      description: '本地大模型基于同一考点生成全新考题或情景应用题，防止只背熟原题题干。',
      recommended: isMathOrStep || isMcq || isDiagram || t === 'application' || t === 'compare',
    },
    {
      id: 'cloze-steps',
      label: '公式 / 步骤挖空演练',
      shortLabel: '步骤挖空',
      description: '把公式关键项或解题/过程步骤挖空，逐空检验精准记忆与推导链条。',
      recommended: isMathOrStep,
    },
    {
      id: 'error-spot',
      label: '找错纠错挑战',
      shortLabel: '挑错挑战',
      description: 'AI 故意给出一段含 1–2 处典型考场陷阱的回答，由你语音/打字指出错误。',
      recommended: t === 'caution' || t === 'compare' || t === 'definition' || t === 'condition-result',
    },
  ];
}

export interface UnitHeatmapCell {
  subjectId: string;
  subjectName: string;
  unit: string;
  total: number;
  forgettingDue: number;
  leeches: number;
  newCount: number;
  avgRetrievability: number | null; // 0..1
  /** Predicted average retention on the subject's configured exam day (0..1), if an exam date is set. */
  projectedExamRetention?: number | null;
  examDaysRemaining?: number | null;
  riskLevel: 'critical' | 'warning' | 'healthy' | 'new';
}

/**
 * Compute a Subject × Unit memory retention heatmap so learners can spot
 * weak / high-risk chapters at a glance and launch targeted drills.
 */
export function computeUnitRetentionHeatmap(
  cues: StudyCue[],
  reviews: CueReview[],
  today: string,
  config: CueFsrsConfig = DEFAULT_CUE_FSRS_CONFIG,
): UnitHeatmapCell[] {
  const smart = buildSmartCueQueue(cues, reviews, today, config);
  const groups = new Map<
    string,
    {
      subjectId: string;
      subjectName: string;
      unit: string;
      total: number;
      forgettingDue: number;
      leeches: number;
      newCount: number;
      rSum: number;
      rCount: number;
      examRSum: number;
      examRCount: number;
      examDaysRemaining: number | null;
    }
  >();

  const forgettingSet = new Set(smart.forgettingDue.map((c) => c.id));

  for (const cue of cues) {
    if (isCueSuspended(cue)) continue;
    const unit = cue.unit?.trim() || '未分单元';
    const key = `${cue.subjectId}::${unit}`;
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        subjectId: cue.subjectId,
        subjectName: cue.subjectName || '未分类',
        unit,
        total: 0,
        forgettingDue: 0,
        leeches: 0,
        newCount: 0,
        rSum: 0,
        rCount: 0,
        examRSum: 0,
        examRCount: 0,
        examDaysRemaining: getSubjectExamDaysRemaining(cue.subjectName, today, config),
      };
      groups.set(key, entry);
    }
    const metrics = smart.metricsById.get(cue.id);
    entry.total += 1;
    if (forgettingSet.has(cue.id)) entry.forgettingDue += 1;
    if (metrics?.isLeech) entry.leeches += 1;
    if (metrics?.isNew) entry.newCount += 1;
    if (metrics?.retrievability !== null && metrics?.retrievability !== undefined) {
      entry.rSum += metrics.retrievability;
      entry.rCount += 1;
      if (entry.examDaysRemaining !== null && entry.examDaysRemaining >= 0) {
        const projected = computeRetrievability(
          metrics.elapsedDays + entry.examDaysRemaining,
          Math.max(0.5, metrics.stability),
        );
        entry.examRSum += projected;
        entry.examRCount += 1;
      }
    }
  }

  return [...groups.values()]
    .map((g): UnitHeatmapCell => {
      const avg = g.rCount > 0 ? round2(g.rSum / g.rCount) : null;
      const projectedExamRetention = g.examRCount > 0 ? round2(g.examRSum / g.examRCount) : null;
      const riskLevel: UnitHeatmapCell['riskLevel'] =
        avg === null
          ? 'new'
          : avg < 0.7 || (projectedExamRetention !== null && projectedExamRetention < 0.68) || g.leeches >= 3
            ? 'critical'
            : avg < 0.86 || (projectedExamRetention !== null && projectedExamRetention < 0.82) || g.forgettingDue >= 4
              ? 'warning'
              : 'healthy';
      return {
        subjectId: g.subjectId,
        subjectName: g.subjectName,
        unit: g.unit,
        total: g.total,
        forgettingDue: g.forgettingDue,
        leeches: g.leeches,
        newCount: g.newCount,
        avgRetrievability: avg,
        projectedExamRetention,
        examDaysRemaining: g.examDaysRemaining,
        riskLevel,
      };
    })
    .sort((a, b) => {
      const rank = { critical: 0, warning: 1, new: 2, healthy: 3 };
      return (
        rank[a.riskLevel] - rank[b.riskLevel] ||
        (a.avgRetrievability ?? 1) - (b.avgRetrievability ?? 1) ||
        b.forgettingDue - a.forgettingDue ||
        a.unit.localeCompare(b.unit)
      );
    });
}

/** Map a 0-100 exam quiz score to an FSRS grade + LearningStatus for automatic write-back. */
export function quizScoreToFsrsGrade(score: number): { grade: FsrsGrade; status: LearningStatus; label: string } {
  const s = clamp(Math.round(score), 0, 100);
  if (s >= 90) return { grade: 4, status: 'stable', label: '⚡ 秒过 (Easy)' };
  if (s >= 72) return { grade: 3, status: 'stable', label: '√ 想起 (Good)' };
  if (s >= 45) return { grade: 2, status: 'partial', label: '△ 模糊 (Hard)' };
  return { grade: 1, status: 'unclear', label: '○ 忘了 (Again)' };
}

