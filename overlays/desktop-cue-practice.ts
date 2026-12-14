import type { CueReview, LearningStatus } from './schedule-control.ts';

export type CuePracticeAdaptiveConfig = {
  /** Number of CUEs to drill in a single automatic re-practice burst (1-6, default 2). */
  batchSize: number;
  /** Min/max question delay for 'unclear' (忘了) items (1-12, default 1-3). */
  unclearGapMin: number;
  unclearGapMax: number;
  /** Min/max question delay for 'partial' (模糊) items (1-15, default 2-5). */
  partialGapMin: number;
  partialGapMax: number;
  /** Max extra breathing room for repeated failures / leech cards (0-6, default 2). */
  leechMaxBonus: number;
  /** Min other ratings between consecutive automatic bursts for unclear / partial items. */
  minBreathingGapUnclear: number;
  minBreathingGapPartial: number;
  /** Whether to interleave older passed CUEs for consolidation inside an automatic burst. */
  interleavePassed: boolean;
  /** Minimum age (minutes) before a passed CUE can be interleaved (1-60, default 5). */
  passedConsolidationMinutes: number;
  /** Max passed CUEs to interleave per automatic burst (0-2, default 1). */
  maxPassedPerBatch: number;
  /** Optional AI-specified priority ordering of pending CUE IDs (earlier = higher priority). */
  priorityCueIds?: string[];
  /** Optional AI-specified exact question delay overrides keyed by CUE ID. */
  perCueAfterOverrides?: Record<string, number>;
  /** Whether AI dynamic scheduling is enabled in adaptive mode. */
  aiEnabled: boolean;
  /** Auto-consult AI when deterministic code detects a study bottleneck (default true). */
  aiAssistOnBottleneck?: boolean;
  /** Auto-consult AI asynchronously every N ratings (0 = bottleneck/manual only, default 0). */
  aiAutoAdjustEvery: number;
  /** User's custom instructions/preferences for the AI scheduler. */
  userPrompt: string;
  /** AI-written strategy title, reasoning, and explicit action plan shown to the user. */
  aiStrategyTitle?: string;
  aiReasoning?: string;
  aiActionPlan?: string[];
  aiUpdatedAt?: number;
  aiModelLabel?: string;
  /** True when bounds or rules were customized by AI or the user (vs. built-in default formula). */
  customBounds?: boolean;
};

export const defaultCuePracticeAdaptiveConfig: CuePracticeAdaptiveConfig = {
  batchSize: 2,
  unclearGapMin: 1,
  unclearGapMax: 3,
  partialGapMin: 2,
  partialGapMax: 5,
  leechMaxBonus: 2,
  minBreathingGapUnclear: 1,
  minBreathingGapPartial: 2,
  interleavePassed: true,
  passedConsolidationMinutes: 5,
  maxPassedPerBatch: 1,
  aiEnabled: true,
  aiAssistOnBottleneck: true,
  aiAutoAdjustEvery: 0,
  userPrompt: '',
  customBounds: false,
};

export type CuePracticePolicy = {
  trigger: 'questions' | 'time' | 'adaptive';
  questions: number;
  minutes: number;
  adaptive?: Partial<CuePracticeAdaptiveConfig>;
};

export const defaultCuePracticePolicy: CuePracticePolicy = {
  trigger: 'adaptive',
  questions: 5,
  minutes: 5,
};

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
};

export function resolveCuePracticeAdaptiveConfig(
  policy?: CuePracticePolicy,
): CuePracticeAdaptiveConfig {
  const raw = policy?.adaptive;
  if (!raw) return { ...defaultCuePracticeAdaptiveConfig };
  const unclearGapMin = clampInt(raw.unclearGapMin, 1, 12, defaultCuePracticeAdaptiveConfig.unclearGapMin);
  const unclearGapMax = Math.max(unclearGapMin, clampInt(raw.unclearGapMax, 1, 12, defaultCuePracticeAdaptiveConfig.unclearGapMax));
  const partialGapMin = clampInt(raw.partialGapMin, 1, 15, defaultCuePracticeAdaptiveConfig.partialGapMin);
  const partialGapMax = Math.max(partialGapMin, clampInt(raw.partialGapMax, 1, 15, defaultCuePracticeAdaptiveConfig.partialGapMax));
  const perCueAfterOverrides = raw.perCueAfterOverrides
    ? Object.fromEntries(
        Object.entries(raw.perCueAfterOverrides)
          .filter(([k]) => Boolean(k))
          .map(([k, v]) => [k, clampInt(v, 1, 20, 2)]),
      )
    : undefined;
  return {
    batchSize: clampInt(raw.batchSize, 1, 6, defaultCuePracticeAdaptiveConfig.batchSize),
    unclearGapMin,
    unclearGapMax,
    partialGapMin,
    partialGapMax,
    leechMaxBonus: clampInt(raw.leechMaxBonus, 0, 6, defaultCuePracticeAdaptiveConfig.leechMaxBonus),
    minBreathingGapUnclear: clampInt(raw.minBreathingGapUnclear, 0, 6, defaultCuePracticeAdaptiveConfig.minBreathingGapUnclear),
    minBreathingGapPartial: clampInt(raw.minBreathingGapPartial, 0, 8, defaultCuePracticeAdaptiveConfig.minBreathingGapPartial),
    interleavePassed: typeof raw.interleavePassed === 'boolean' ? raw.interleavePassed : defaultCuePracticeAdaptiveConfig.interleavePassed,
    passedConsolidationMinutes: clampInt(raw.passedConsolidationMinutes, 1, 60, defaultCuePracticeAdaptiveConfig.passedConsolidationMinutes),
    maxPassedPerBatch: clampInt(raw.maxPassedPerBatch, 0, 2, defaultCuePracticeAdaptiveConfig.maxPassedPerBatch),
    priorityCueIds: Array.isArray(raw.priorityCueIds) ? raw.priorityCueIds.filter((id): id is string => typeof id === 'string' && id.length > 0) : undefined,
    perCueAfterOverrides: perCueAfterOverrides && Object.keys(perCueAfterOverrides).length ? perCueAfterOverrides : undefined,
    aiEnabled: typeof raw.aiEnabled === 'boolean' ? raw.aiEnabled : defaultCuePracticeAdaptiveConfig.aiEnabled,
    aiAssistOnBottleneck: typeof raw.aiAssistOnBottleneck === 'boolean' ? raw.aiAssistOnBottleneck : true,
    aiAutoAdjustEvery: clampInt(raw.aiAutoAdjustEvery, 0, 20, defaultCuePracticeAdaptiveConfig.aiAutoAdjustEvery),
    userPrompt: typeof raw.userPrompt === 'string' ? raw.userPrompt.slice(0, 600) : '',
    aiStrategyTitle: typeof raw.aiStrategyTitle === 'string' && raw.aiStrategyTitle.trim() ? raw.aiStrategyTitle.trim().slice(0, 80) : undefined,
    aiReasoning: typeof raw.aiReasoning === 'string' && raw.aiReasoning.trim() ? raw.aiReasoning.trim().slice(0, 600) : undefined,
    aiActionPlan: Array.isArray(raw.aiActionPlan)
      ? raw.aiActionPlan.filter((line): line is string => typeof line === 'string' && line.trim().length > 0).map(line => line.trim().slice(0, 160)).slice(0, 6)
      : undefined,
    aiUpdatedAt: typeof raw.aiUpdatedAt === 'number' && Number.isFinite(raw.aiUpdatedAt) ? raw.aiUpdatedAt : undefined,
    aiModelLabel: typeof raw.aiModelLabel === 'string' && raw.aiModelLabel.trim() ? raw.aiModelLabel.trim().slice(0, 80) : undefined,
    customBounds: typeof raw.customBounds === 'boolean' ? raw.customBounds : (
      unclearGapMin !== defaultCuePracticeAdaptiveConfig.unclearGapMin
      || unclearGapMax !== defaultCuePracticeAdaptiveConfig.unclearGapMax
      || partialGapMin !== defaultCuePracticeAdaptiveConfig.partialGapMin
      || partialGapMax !== defaultCuePracticeAdaptiveConfig.partialGapMax
      || clampInt(raw.leechMaxBonus, 0, 6, defaultCuePracticeAdaptiveConfig.leechMaxBonus) !== defaultCuePracticeAdaptiveConfig.leechMaxBonus
    ),
  };
}

export type CuePracticePreset = {
  id: string;
  label: string;
  badge: string;
  userPrompt: string;
  adaptive: Partial<CuePracticeAdaptiveConfig>;
};

export const CUE_PRACTICE_PRESETS: readonly CuePracticePreset[] = [
  {
    id: 'balanced',
    label: '均衡巩固',
    badge: '每次 2 题',
    userPrompt: '均衡节奏：单次重练 2 题，忘了的题 1-3 题回炉，模糊题 2-5 题巩固，穿插 1 条已通过项。',
    adaptive: {
      batchSize: 2,
      unclearGapMin: 1,
      unclearGapMax: 3,
      partialGapMin: 2,
      partialGapMax: 5,
      leechMaxBonus: 2,
      minBreathingGapUnclear: 1,
      minBreathingGapPartial: 2,
      interleavePassed: true,
      passedConsolidationMinutes: 5,
      maxPassedPerBatch: 1,
      customBounds: false,
      aiStrategyTitle: '均衡巩固 · 2 题扩展提取',
      aiReasoning: '按经典短时学习步与扩展提取法安排，兼顾记忆留存与认知负荷，不易疲劳。',
      aiActionPlan: [
        '单次自动重练连刷 2 题（优先未通过题，并穿插 1 条超 5 分钟已通过项巩固）',
        '「忘了」1–3 题内快速回炉，「模糊」2–5 题后在理想难度点再测',
        '连续失误触发防疲劳保护，最多顺延 +2 题缓冲',
      ],
    },
  },
  {
    id: 'sprint-4',
    label: '考前冲刺',
    badge: '每次 4 题',
    userPrompt: '考前高压冲刺：每次自动重练让我连续重练 4 题，忘了的题隔 1-2 题立刻回来，模糊题隔 2-3 题，尽量集中清掉红黄错题。',
    adaptive: {
      batchSize: 4,
      unclearGapMin: 1,
      unclearGapMax: 2,
      partialGapMin: 2,
      partialGapMax: 3,
      leechMaxBonus: 1,
      minBreathingGapUnclear: 1,
      minBreathingGapPartial: 1,
      interleavePassed: true,
      passedConsolidationMinutes: 4,
      maxPassedPerBatch: 1,
      customBounds: true,
      aiStrategyTitle: '考前冲刺 · 4 题高密连刷',
      aiReasoning: '高强度集中清扫薄弱点，把单次自动重练扩大至 4 题并收紧回炉间隔，快速打通短板。',
      aiActionPlan: [
        '单次自动重练连刷 4 题，集中消化红/黄题并穿插 1 条巩固题防挫败',
        '「忘了」1–2 题极速回炉，「模糊」2–3 题紧跟强化',
        '相邻重练仅保留 1 题呼吸间隙，最大化单位时间提取次数',
      ],
    },
  },
  {
    id: 'gentle',
    label: '轻负防疲劳',
    badge: '每次 2 题·宽间隔',
    userPrompt: '今天状态偏累，请帮我减轻负荷：每次最多重练 2 题，拉开回炉间隔避免反复卡在同一题，多给顽固题喘息空间。',
    adaptive: {
      batchSize: 2,
      unclearGapMin: 2,
      unclearGapMax: 4,
      partialGapMin: 3,
      partialGapMax: 6,
      leechMaxBonus: 3,
      minBreathingGapUnclear: 2,
      minBreathingGapPartial: 3,
      interleavePassed: true,
      passedConsolidationMinutes: 5,
      maxPassedPerBatch: 1,
      customBounds: true,
      aiStrategyTitle: '轻负防疲劳 · 宽间隔护航',
      aiReasoning: '适度拉宽回炉间隔并加大防疲劳缓冲，防止连续卡壳导致的挫败感，保持稳定心流。',
      aiActionPlan: [
        '单次自动重练控制在 2 题以内，并穿插 1 条已通过项建立正反馈',
        '「忘了」2–4 题后回炉，「模糊」3–6 题后再测，减少高频打断',
        '顽固题最多自动延后 +3 题缓冲，且两次重练间保留 2–3 题呼吸间隔',
      ],
    },
  },
];

const POLICY_STORAGE_KEY = 'jackyun_cue_practice_policy_v3';
const LEGACY_POLICY_STORAGE_KEY = 'jackyun_cue_practice_policy_v2';

export function loadCuePracticePolicy(): CuePracticePolicy {
  if (typeof window === 'undefined') return defaultCuePracticePolicy;
  try {
    const raw = window.localStorage.getItem(POLICY_STORAGE_KEY);
    const legacyRaw = raw ? null : window.localStorage.getItem(LEGACY_POLICY_STORAGE_KEY);
    const source = raw ?? legacyRaw;
    if (!source) return defaultCuePracticePolicy;
    const parsed = JSON.parse(source) as Partial<CuePracticePolicy>;
    const trigger: CuePracticePolicy['trigger'] =
      parsed.trigger === 'questions' || parsed.trigger === 'time' || parsed.trigger === 'adaptive'
        ? parsed.trigger
        : 'adaptive';
    const questions = clampInt(parsed.questions, 1, 50, defaultCuePracticePolicy.questions);
    const minutes = clampInt(parsed.minutes, 1, 60, defaultCuePracticePolicy.minutes);
    if (!parsed.adaptive) return { trigger, questions, minutes };
    const adaptiveInput = legacyRaw
      ? {
          ...parsed.adaptive,
          aiAssistOnBottleneck: true,
          aiAutoAdjustEvery:
            typeof parsed.adaptive.aiAutoAdjustEvery === 'number' && parsed.adaptive.aiAutoAdjustEvery <= 6
              ? 0
              : parsed.adaptive.aiAutoAdjustEvery,
        }
      : parsed.adaptive;
    return {
      trigger,
      questions,
      minutes,
      adaptive: resolveCuePracticeAdaptiveConfig({ trigger, questions, minutes, adaptive: adaptiveInput }),
    };
  } catch {
    return defaultCuePracticePolicy;
  }
}

export function saveCuePracticePolicy(policy: CuePracticePolicy): void {
  if (typeof window === 'undefined') return;
  try {
    // Do not persist ephemeral per-session CUE IDs across unrelated study sessions.
    const toSave: CuePracticePolicy = policy.adaptive
      ? {
          ...policy,
          adaptive: {
            ...policy.adaptive,
            priorityCueIds: undefined,
            perCueAfterOverrides: undefined,
          },
        }
      : policy;
    window.localStorage.setItem(POLICY_STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function evaluateCuePracticeBottleneck(
  state: CuePracticeState,
  recentRatings: LearningStatus[],
): { isBottleneck: boolean; reason?: string } {
  const hasLeech = state.pending.some((item) => {
    const res = state.results?.[item.cueId];
    return (res?.consecutiveFailures ?? 0) >= 3;
  });
  if (hasLeech) {
    return {
      isBottleneck: true,
      reason: '检测到同一道题连续 3 次未通过（顽固卡点），由 AI 协助重新安排缓冲间隔',
    };
  }

  const tail6 = recentRatings.slice(-6);
  const nonStable6 = tail6.filter((r) => r !== 'stable').length;
  if (state.pending.length >= 6 && tail6.length >= 6 && nonStable6 >= 4) {
    return {
      isBottleneck: true,
      reason: `待重练队列已积压 ${state.pending.length} 题且近期正确率偏低，由 AI 协助重排优先级`,
    };
  }

  const tail3 = recentRatings.slice(-3);
  if (tail3.length >= 3 && tail3.every((r) => r === 'unclear')) {
    return {
      isBottleneck: true,
      reason: '连续 3 题完全遗忘，由 AI 协助调整重练节奏以防疲劳',
    };
  }

  return { isBottleneck: false };
}

export function cuePracticeNextCountdown(
  state: CuePracticeState,
  now: number,
  excludeCueId?: string,
  roundComplete = false,
  policy?: CuePracticePolicy,
  automatic = true,
): { label: string; remaining: number | null } {
  if (state.active && !state.mode) {
    const idx = (state.automaticBatchIndex ?? 0) + 1;
    const total = state.automaticBatch?.length ?? 1;
    return { label: `重练中 ${idx}/${total}`, remaining: 0 };
  }
  if (state.mode) {
    return { label: `手动 · ${state.pending.length}待练`, remaining: 0 };
  }
  if (!state.pending.length) {
    return { label: '0题待重练', remaining: null };
  }
  if (!automatic) {
    return { label: `手动 · ${state.pending.length}待练`, remaining: null };
  }
  if (dueCuePractice(state, now, excludeCueId, roundComplete, policy)) {
    return { label: roundComplete ? `待清 ${state.pending.length}题` : '下题进重练', remaining: 0 };
  }

  const candidates = state.pending.filter(item => roundComplete || item.cueId !== excludeCueId);
  if (!candidates.length) return { label: '先做其他题再重练', remaining: null };

  // Once the round has ended, no new retrievals may exist to move the counter.
  if (roundComplete || policy?.trigger === 'time') {
    const mins = Math.max(1, Math.ceil(Math.min(...candidates.map(item => item.availableAt - now)) / 60_000));
    return { label: `约${mins}分后重练`, remaining: mins };
  }

  const cfg = policy?.trigger === 'adaptive' ? resolveCuePracticeAdaptiveConfig(policy) : null;
  const effectiveLefts = candidates.map((item) => {
    const questionsLeft = Math.max(0, item.after - state.completed);
    if (!cfg || state.lastAutomaticCompleted === undefined) return questionsLeft;
    const rankStatus = state.results?.[item.cueId]?.status ?? item.status;
    const breathingGap = rankStatus === 'unclear' ? cfg.minBreathingGapUnclear : cfg.minBreathingGapPartial;
    const breathingLeft = Math.max(0, state.lastAutomaticCompleted + breathingGap - state.completed);
    return Math.max(questionsLeft, breathingLeft);
  });

  const minLeft = Math.min(...effectiveLefts);
  return { label: `还有 ${minLeft} 题重练`, remaining: minLeft };
}

export function describeCuePracticeStrategy(policy: CuePracticePolicy): {
  title: string;
  reasoning: string;
  actionPlan: string[];
} {
  const cfg = resolveCuePracticeAdaptiveConfig(policy);
  const defaultActionPlan = [
    `单次自动重练连刷 ${cfg.batchSize} 题${cfg.interleavePassed && cfg.maxPassedPerBatch > 0 ? `（最多穿插 ${cfg.maxPassedPerBatch} 条超 ${cfg.passedConsolidationMinutes} 分钟的已通过项巩固）` : '（纯攻克未通过项，不穿插已通过题）'}`,
    `「忘了」${cfg.unclearGapMin}–${cfg.unclearGapMax} 题内回炉，「模糊」${cfg.partialGapMin}–${cfg.partialGapMax} 题后巩固；连续失误防疲劳缓冲最多 +${cfg.leechMaxBonus} 题`,
    `自动重练呼吸间隔：忘了题至少隔 ${cfg.minBreathingGapUnclear} 次作答，模糊题至少隔 ${cfg.minBreathingGapPartial} 次作答`,
  ];
  return {
    title: cfg.aiStrategyTitle || (cfg.customBounds || cfg.batchSize !== 2 ? `自定义自适应 · 单次 ${cfg.batchSize} 题` : '智能自适应 · 本地算法主控'),
    reasoning: cfg.aiReasoning || '默认由本地学习步算法（Learning Steps + 扩展提取）毫秒级主控，零额外算力消耗；仅当代码检测到连错或积压瓶颈（或你主动点击下方按钮）时，才请 AI 介入重新规划参数与优先队列。',
    actionPlan: cfg.aiActionPlan?.length ? cfg.aiActionPlan : defaultActionPlan,
  };
}

export function cuePracticeIsDue(state: CuePracticeState, item: CuePracticeItem, now: number, policy?: CuePracticePolicy) {
  return policy ? policy.trigger === 'time' ? now >= item.availableAt : state.completed >= item.after : state.completed >= item.after || now >= item.availableAt;
}

export function rescheduleCuePractice(state: CuePracticeState, now: number, policy: CuePracticePolicy): CuePracticeState {
  const cfg = resolveCuePracticeAdaptiveConfig(policy);
  return {
    ...state,
    pending: state.pending.map(item => {
      const status = state.results?.[item.cueId]?.status ?? item.status ?? 'partial';
      const failures = state.results?.[item.cueId]?.status === 'stable'
        ? 0
        : state.results?.[item.cueId]?.consecutiveFailures ?? state.results?.[item.cueId]?.attempts ?? 0;
      const override = policy.trigger === 'adaptive' ? cfg.perCueAfterOverrides?.[item.cueId] : undefined;
      const delay = policy.trigger === 'adaptive'
        ? (typeof override === 'number' ? override : cuePracticeAdaptiveQuestions(state.pending.length, status, Math.random, failures, policy))
        : policy.questions;
      return {
        ...item,
        after: state.completed + delay,
        availableAt: now + policy.minutes * 60_000,
        policy: policy.trigger === 'adaptive' ? 3 : 2,
      };
    }),
  };
}

export type CuePracticeItem = { cueId: string; after: number; availableAt: number; policy?: 2 | 3; status?: LearningStatus };
export type CuePracticeResult = { status: LearningStatus; attempts: number; reviewedAt: number; passes?: number; consecutiveFailures?: number };
export type CuePracticeState = {
  completed: number;
  pending: CuePracticeItem[];
  active?: string;
  rating?: LearningStatus;
  returnCueId?: string;
  automaticReturnCueId?: string;
  automaticBatch?: string[];
  automaticBatchIndex?: number;
  excludedCueIds?: string[];
  lastAutomaticCompleted?: number;
  respectIntervalsAfterManual?: boolean;
  mode?: boolean;
  lastCueId?: string;
  results?: Record<string, CuePracticeResult>;
};
export const emptyCuePractice = (): CuePracticeState => ({ completed: 0, pending: [] });
const integer = (min: number, max: number, random: () => number) => min + Math.floor(Math.min(.999999999, Math.max(0, random())) * (max - min + 1));

/**
 * Intra-session spaced retrieval (Anki/ts-fsrs LearningSteps + Landauer-Bjork Expanding Retrieval + Leech breathing room),
 * now extensible by AI-governed or user-customized adaptive bounds.
 */
export function cuePracticeAdaptiveQuestions(
  pendingCount: number,
  status: LearningStatus,
  random = Math.random,
  failedRetries = 0,
  policy?: CuePracticePolicy,
) {
  const cfg = policy?.adaptive ? resolveCuePracticeAdaptiveConfig(policy) : undefined;
  const scale = Math.log2(Math.max(1, pendingCount));
  const jitter = integer(0, 1, random);

  if (!cfg || !cfg.customBounds) {
    const leechMax = cfg ? cfg.leechMaxBonus : 2;
    const leechRoom = Math.min(leechMax, Math.max(0, failedRetries - 1));
    if (status === 'unclear') {
      const base = 1 + Math.min(2, Math.floor(scale * 0.6));
      return Math.min(6, Math.max(1, base + (pendingCount > 2 ? jitter : 0) + leechRoom));
    }
    const base = 2 + Math.min(2, Math.ceil(scale * 0.55));
    return Math.min(7, Math.max(2, base + jitter + leechRoom));
  }

  const leechRoom = Math.min(cfg.leechMaxBonus, Math.max(0, failedRetries - 1));
  const minGap = status === 'unclear' ? cfg.unclearGapMin : cfg.partialGapMin;
  const maxGap = status === 'unclear' ? cfg.unclearGapMax : cfg.partialGapMax;
  const span = Math.max(0, maxGap - minGap);
  const scaledOffset = span > 0 ? Math.min(span, Math.floor(scale * 0.55 * span / Math.max(1, Math.min(3, span)))) : 0;
  const rawGap = minGap + scaledOffset + (pendingCount > 2 && span > 0 ? jitter : 0);
  const clampedBase = Math.min(maxGap, Math.max(minGap, rawGap));
  return Math.min(15, Math.max(1, clampedBase + leechRoom));
}

const schedule = (cueId: string, status: LearningStatus, completed: number, now: number, random: () => number): CuePracticeItem => ({
  cueId, after: completed + (status === 'unclear' ? integer(4, 6, random) : integer(6, 10, random)),
  availableAt: now + integer(300_000, 600_000, random), policy: 2,
});

/** Upgrade old short waits once; saved random windows remain stable across reloads. */
export function normalizeCuePractice(state: CuePracticeState, assessments: Record<string, LearningStatus>, now: number, random = Math.random): CuePracticeState {
  return { ...state, pending: state.pending.map(item => item.policy === 2 || item.policy === 3 ? item : schedule(item.cueId, assessments[item.cueId] ?? 'partial', state.completed, now, random)) };
}

/** Count a retrieval once. Editing its color cannot erase or reroll delayed confirmation. */
export function rateCuePractice(state: CuePracticeState, cueId: string, status: LearningStatus, fresh: boolean, now: number, random = Math.random, policy?: CuePracticePolicy): CuePracticeState {
  const completed = state.completed + Number(fresh);
  const previous = state.pending.find(item => item.cueId === cueId);
  const pending = state.pending.filter(item => item.cueId !== cueId);
  const result = state.results?.[cueId];
  const previousFailures = result?.consecutiveFailures ?? (result && result.status !== 'stable' ? result.attempts : 0);
  const failures = status === 'stable' ? 0 : previousFailures + Number(state.active === cueId && fresh);
  const cfg = policy?.trigger === 'adaptive' && policy.adaptive ? resolveCuePracticeAdaptiveConfig(policy) : undefined;
  const aiOverride = cfg?.perCueAfterOverrides?.[cueId];
  if (status !== 'stable') {
    pending.push(!fresh && previous ? previous : policy?.trigger === 'adaptive'
      ? {
          cueId,
          status,
          after: completed + (typeof aiOverride === 'number' ? aiOverride : cuePracticeAdaptiveQuestions(pending.length + 1, status, random, failures, policy)),
          availableAt: now + policy.minutes * 60_000,
          policy: 3,
        }
      : policy
        ? { cueId, after: completed + policy.questions, availableAt: now + policy.minutes * 60_000, policy: 2 }
        : schedule(cueId, status, completed, now, random));
  } else if (previous && state.active !== cueId) {
    pending.push(previous);
  }
  const passedNow = status === 'stable' && (fresh || result?.status !== 'stable');
  return {
    ...state,
    completed,
    pending,
    ...(state.active === cueId
      ? {
          rating: status,
          results: {
            ...state.results,
            [cueId]: {
              status,
              attempts: (result?.attempts ?? 0) + Number(fresh),
              reviewedAt: now,
              passes: (result?.passes ?? Number(result?.status === 'stable')) + Number(passedNow),
              consecutiveFailures: failures,
            },
          },
        }
      : {}),
  };
}

/** Failed retries always come first; passed Cues return in ascending pass count. */
export function prioritizeCuePracticeIds(state: CuePracticeState) {
  const pending = new Set(state.pending.map(item => item.cueId));
  return [...new Set([...state.pending.map(item => item.cueId), ...Object.keys(state.results ?? {})])].sort((left, right) => {
    const a = state.results?.[left];
    const b = state.results?.[right];
    const aFailed = Number(Boolean((pending.has(left) && !a) || (a && a.status !== 'stable')));
    const bFailed = Number(Boolean((pending.has(right) && !b) || (b && b.status !== 'stable')));
    return bFailed - aFailed
      || (aFailed ? (a?.attempts ?? 0) - (b?.attempts ?? 0) : (a?.passes ?? Number(a?.status === 'stable')) - (b?.passes ?? Number(b?.status === 'stable')))
      || (a?.reviewedAt ?? 0) - (b?.reviewedAt ?? 0)
      || left.localeCompare(right);
  });
}

function aiPriorityIndex(cueId: string, priorityCueIds?: string[]): number {
  if (!priorityCueIds?.length) return Number.MAX_SAFE_INTEGER;
  const idx = priorityCueIds.indexOf(cueId);
  return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER;
}

/** Either enough other retrievals or enough time makes a practice due. */
export function dueCuePractice(state: CuePracticeState, now: number, exclude?: string, roundComplete = false, policy?: CuePracticePolicy, includePassed = false) {
  if (roundComplete && includePassed) {
    const ordered = prioritizeCuePracticeIds(state);
    return ordered.find(id => id !== exclude) ? { cueId: ordered.find(id => id !== exclude)!, after: state.completed, availableAt: now, policy: 2 as const } : ordered[0] ? { cueId: ordered[0], after: state.completed, availableAt: now, policy: 2 as const } : undefined;
  }
  if (roundComplete && state.respectIntervalsAfterManual && !state.mode) {
    const ready = state.pending.filter(item => cuePracticeIsDue(state, item, now, policy) || now >= item.availableAt);
    return ready.find(item => item.cueId !== exclude) ?? ready[0];
  }
  // Once all primary Cues are rated, rotate the remaining weak items without a dead-end wait.
  if (roundComplete) return state.pending.find(item => item.cueId !== exclude) ?? state.pending[0];
  const due = state.pending.filter(item => item.cueId !== exclude && cuePracticeIsDue(state, item, now, policy));
  if (policy?.trigger !== 'adaptive') return due.find(item => item.cueId !== state.lastCueId) ?? due[0];
  const cfg = resolveCuePracticeAdaptiveConfig(policy);
  const rank = (item: CuePracticeItem) => (state.results?.[item.cueId]?.status ?? item.status) === 'unclear' ? 0 : 1;
  const ready = due.filter(item => {
    if (state.mode || state.lastAutomaticCompleted === undefined) return true;
    const status = state.results?.[item.cueId]?.status ?? item.status;
    const gap = status === 'unclear' ? cfg.minBreathingGapUnclear : cfg.minBreathingGapPartial;
    return state.completed - state.lastAutomaticCompleted >= gap;
  });
  const alternate = ready.filter(item => item.cueId !== state.lastCueId);
  const eligible = alternate.length ? alternate : ready;
  // A pinned priority should never block other cards that have waited many retrievals.
  const overdue = eligible.filter(item => state.completed - item.after >= 10);
  return (overdue.length ? overdue : eligible).toSorted((a, b) =>
    (overdue.length ? a.after - b.after : aiPriorityIndex(a.cueId, cfg.priorityCueIds) - aiPriorityIndex(b.cueId, cfg.priorityCueIds))
    || rank(a) - rank(b)
    || a.after - b.after
    || (state.results?.[a.cueId]?.attempts ?? 0) - (state.results?.[b.cueId]?.attempts ?? 0)
    || a.availableAt - b.availableAt,
  )[0];
}

export function enterCuePractice(state: CuePracticeState, now: number, exclude?: string, returnCueId?: string, mode = state.mode ?? false, roundComplete = false, policy?: CuePracticePolicy, includePassed = false, ignoreInterval = false): CuePracticeState {
  const item = mode && ignoreInterval && !roundComplete
    ? state.pending.find(candidate => candidate.cueId !== exclude && (state.pending.length <= 1 || candidate.cueId !== state.lastCueId))
      ?? state.pending.find(candidate => candidate.cueId !== exclude)
    : dueCuePractice(state, now, exclude, roundComplete, policy, includePassed);

  let automaticBatch: string[] | undefined;
  if (!mode && policy?.trigger === 'adaptive' && item) {
    const cfg = resolveCuePracticeAdaptiveConfig(policy);
    const targetSize = Math.max(1, Math.min(6, cfg.batchSize));
    const chosen = new Set<string>([item.cueId]);
    const batch: string[] = [item.cueId];

    const consolidationMs = cfg.passedConsolidationMinutes * 60_000;
    const olderPassedPool = cfg.interleavePassed && cfg.maxPassedPerBatch > 0
      ? Object.entries(state.results ?? {})
          .filter(([id, result]) => !chosen.has(id) && id !== exclude && !state.excludedCueIds?.includes(id) && result.status === 'stable' && now - result.reviewedAt >= consolidationMs)
          .sort((a, b) => a[1].reviewedAt - b[1].reviewedAt)
          .map(([id]) => id)
      : [];

    const weakPool = state.pending
      .filter(candidate => !chosen.has(candidate.cueId) && candidate.cueId !== exclude)
      .sort((a, b) =>
        aiPriorityIndex(a.cueId, cfg.priorityCueIds) - aiPriorityIndex(b.cueId, cfg.priorityCueIds)
        || Number((state.results?.[a.cueId]?.status ?? a.status) !== 'unclear') - Number((state.results?.[b.cueId]?.status ?? b.status) !== 'unclear')
        || a.after - b.after,
      )
      .map(candidate => candidate.cueId);

    let passedAdded = 0;
    let weakIdx = 0;
    let passedIdx = 0;

    while (batch.length < targetSize) {
      // Slot 2 (index 1) prefers an older passed consolidation item when available (preserving classic 2-slot behavior
      // and providing confidence-building interleaving in larger 3-6 item bursts).
      const shouldTryPassed =
        passedAdded < cfg.maxPassedPerBatch
        && passedIdx < olderPassedPool.length
        && (batch.length === 1 || batch.length === 3 || weakIdx >= weakPool.length);

      if (shouldTryPassed) {
        const nextPassed = olderPassedPool[passedIdx++];
        if (nextPassed && !chosen.has(nextPassed)) {
          chosen.add(nextPassed);
          batch.push(nextPassed);
          passedAdded += 1;
          continue;
        }
      }

      if (weakIdx < weakPool.length) {
        const nextWeak = weakPool[weakIdx++];
        if (nextWeak && !chosen.has(nextWeak)) {
          chosen.add(nextWeak);
          batch.push(nextWeak);
          continue;
        }
      }

      if (passedAdded < cfg.maxPassedPerBatch && passedIdx < olderPassedPool.length) {
        const nextPassed = olderPassedPool[passedIdx++];
        if (nextPassed && !chosen.has(nextPassed)) {
          chosen.add(nextPassed);
          batch.push(nextPassed);
          passedAdded += 1;
          continue;
        }
      }

      break;
    }

    automaticBatch = batch;
  }

  return {
    ...state,
    pending: item ? [...state.pending.filter(candidate => candidate.cueId !== item.cueId), item] : state.pending,
    mode,
    active: item?.cueId,
    lastCueId: item?.cueId ?? state.lastCueId,
    rating: undefined,
    returnCueId: item || mode ? state.returnCueId ?? returnCueId : undefined,
    automaticBatch,
    automaticBatchIndex: automaticBatch ? 0 : undefined,
  };
}

/** Resolve by identity after shuffling/filtering, including an exhausted main queue. */
export function cuePracticeReturnIndex(state: CuePracticeState, cueIds: string[], fallback = 0): number {
  const index = cueIds.indexOf(state.returnCueId ?? '');
  return index >= 0 ? index : Math.min(Math.max(0, fallback), Math.max(0, cueIds.length - 1));
}

/** Complete directory: passed attempts remain visible after leaving the pending queue. */
export function cuePracticeDirectory(state: CuePracticeState) {
  return prioritizeCuePracticeIds(state);
}

export function cuePracticeLabel(state: CuePracticeState, cueId: string, now: number, roundComplete = false, policy?: CuePracticePolicy): string {
  if (state.active === cueId && state.rating === undefined) return '正在重练';
  const result = state.results?.[cueId];
  if (result?.status === 'stable') return `重练已通过 X${result.passes ?? 1}`;
  if (result) return '未通过 · 优先重练';
  const item = state.pending.find(item => item.cueId === cueId);
  if (!item) return '仍需重练';
  const due = (roundComplete && !state.respectIntervalsAfterManual) || cuePracticeIsDue(state, item, now, policy);
  return due ? '待重练' : state.mode ? '可继续手动重练 · 自动等待间隔' : '可手动重练 · 自动等待间隔';
}

/** Manual practice keeps its own queue; returning gives remaining automatic retries a fresh gap. */
export function deferCuePracticeAfterManual(state: CuePracticeState, now: number, policy: CuePracticePolicy, random = Math.random): CuePracticeState {
  const pending = state.pending.map(item => ({
    ...item,
    after: state.completed + (policy.trigger === 'adaptive' ? cuePracticeAdaptiveQuestions(state.pending.length, state.results?.[item.cueId]?.status ?? 'partial', random, state.results?.[item.cueId]?.status === 'stable' ? 0 : state.results?.[item.cueId]?.consecutiveFailures ?? state.results?.[item.cueId]?.attempts ?? 0, policy) : policy.questions),
    availableAt: now + policy.minutes * 60_000,
    policy: policy.trigger === 'adaptive' ? 3 as const : 2 as const,
  }));
  return { ...state, pending, respectIntervalsAfterManual: true };
}

/** A newer primary review supersedes an older retry badge. */
export function latestCuePracticeAttempt(reviews: CueReview[], cueId: string) {
  return reviews.filter(review => review.cueId === cueId).toSorted((left, right) => right.reviewedAt.localeCompare(left.reviewedAt))[0]?.practiceAttempts?.at(-1);
}

/** An inserted automatic retry returns to its saved normal Cue after any rating. */
export function finishAutomaticCuePractice(state: CuePracticeState, status: LearningStatus): CuePracticeState {
  const hasRating = status === 'stable' || status === 'partial' || status === 'unclear';
  if (state.active && !state.mode && hasRating && state.automaticBatch && (state.automaticBatchIndex ?? 0) + 1 < state.automaticBatch.length) {
    const index = (state.automaticBatchIndex ?? 0) + 1;
    return { ...state, active: state.automaticBatch[index], lastCueId: state.automaticBatch[index], automaticBatchIndex: index, rating: undefined };
  }
  return state.active && !state.mode && hasRating
    ? { ...state, active: undefined, rating: undefined, automaticReturnCueId: state.returnCueId, returnCueId: undefined, automaticBatch: undefined, automaticBatchIndex: undefined, lastAutomaticCompleted: state.completed }
    : state;
}
