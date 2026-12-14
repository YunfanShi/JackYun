export const DESKTOP_AI_CONTEXT_EVENT = 'jackyun-desktop-context-change';

export type DesktopAiContextKind = 'cue' | 'note' | 'task' | 'page';

export interface DesktopAiContextDetail {
  scopeKey: string | null;
  context?: string;
  contextLabel?: string;
  subject?: string;
  unit?: string;
  kind?: DesktopAiContextKind;
  clear?: boolean;
}

export interface PageAiProfile {
  routeKey: string;
  label: string;
  chips: string[];
}

interface RouteProfileSpec {
  prefix: string;
  routeKey: string;
  labelZh: string;
  labelEn: string;
  chipsZh: string[];
  chipsEn: string[];
}

const ROUTE_PROFILES: RouteProfileSpec[] = [
  {
    prefix: '/schedule',
    routeKey: 'route:/schedule',
    labelZh: '课表与 CUE 复习',
    labelEn: 'Schedule & CUE Review',
    chipsZh: ['梳理当前待复习重点', '把今天任务排个复习顺序', '解释这个学科的核心考点'],
    chipsEn: ['Summarize what to review next', 'Order today’s study plan', 'Explain the key exam points here'],
  },
  {
    prefix: '/study/tasks',
    routeKey: 'route:/study/tasks',
    labelZh: '任务与计划',
    labelEn: 'Tasks & Planner',
    chipsZh: ['拆解当前任务执行步骤', '按优先级帮我排今天计划', '评估这些任务大概需要多久'],
    chipsEn: ['Break down the active task', 'Prioritize today’s task list', 'Estimate time needed for these tasks'],
  },
  {
    prefix: '/notes',
    routeKey: 'route:/notes',
    labelZh: '笔记库',
    labelEn: 'Notes Vault',
    chipsZh: ['提炼当前笔记的 3 个要点', '把这篇笔记转成复习提问', '帮我润色并补全结构'],
    chipsEn: ['Extract 3 key points from this note', 'Turn this note into review questions', 'Polish and tighten the structure'],
  },
  {
    prefix: '/focus',
    routeKey: 'route:/focus',
    labelZh: '专注计时',
    labelEn: 'Focus Timer',
    chipsZh: ['规划下一轮 25 分钟专注目标', '帮我快速进入学习状态', '复盘刚才这段专注产出'],
    chipsEn: ['Set a 25-minute focus goal', 'Help me get into focus quickly', 'Review what I just finished'],
  },
  {
    prefix: '/quiz',
    routeKey: 'route:/quiz',
    labelZh: '测验与刷题',
    labelEn: 'Quiz & Practice',
    chipsZh: ['讲清这道题的解题思路', '总结这类题最容易丢分的坑', '出一道同类型巩固题'],
    chipsEn: ['Walk through the solution logic', 'Highlight common traps on this type', 'Give me one similar practice question'],
  },
  {
    prefix: '/reading',
    routeKey: 'route:/reading',
    labelZh: '英语阅读',
    labelEn: 'Reading',
    chipsZh: ['提炼这段文章的主旨与逻辑', '拆解里面的长难句', '列出核心高频表达'],
    chipsEn: ['Summarize the main argument', 'Break down the complex sentences', 'List key vocabulary and phrases'],
  },
  {
    prefix: '/vocab',
    routeKey: 'route:/vocab',
    labelZh: '词库背诵',
    labelEn: 'Vocabulary',
    chipsZh: ['给这些词编一个助记场景', '对比这组易混词的用法', '出 3 道语境填空测试我'],
    chipsEn: ['Build a memory hook for these words', 'Compare these easily confused words', 'Quiz me with 3 context blanks'],
  },
  {
    prefix: '/ielts',
    routeKey: 'route:/ielts',
    labelZh: '雅思备考',
    labelEn: 'IELTS Prep',
    chipsZh: ['按雅思评分标准给改进建议', '把这段表达升级到 Band 7.5+', '给出一个高分提纲思路'],
    chipsEn: ['Critique against IELTS band criteria', 'Upgrade this response to Band 7.5+', 'Outline a high-scoring answer'],
  },
  {
    prefix: '/poem',
    routeKey: 'route:/poem',
    labelZh: '古诗文赏析',
    labelEn: 'Poetry Study',
    chipsZh: ['赏析这首诗的意象与情感', '梳理背景典故与关键字词', '出几道默写与理解自测'],
    chipsEn: ['Analyze imagery and tone', 'Explain key allusions and phrasing', 'Quiz me on lines and meaning'],
  },
  {
    prefix: '/review',
    routeKey: 'route:/review',
    labelZh: '错题复习',
    labelEn: 'Mistake Review',
    chipsZh: ['诊断我这类错题的根因', '总结成一条防错检查清单', '出一道变式题检验是否掌握'],
    chipsEn: ['Diagnose the root cause of this mistake', 'Turn this into an anti-error checklist', 'Test mastery with a variant question'],
  },
  {
    prefix: '/resources',
    routeKey: 'route:/resources',
    labelZh: '学习资源',
    labelEn: 'Learning Resources',
    chipsZh: ['帮我筛选最适合当前阶段的资料', '围绕这些资源列一份学习路线', '提炼这份资料怎么高效用'],
    chipsEn: ['Pick the best resource for my stage', 'Build a study roadmap from these', 'How should I use this resource effectively?'],
  },
  {
    prefix: '/study-guide',
    routeKey: 'route:/study-guide',
    labelZh: '学习指南',
    labelEn: 'Study Guide',
    chipsZh: ['结合我的学科定制一套复习法', '如何高效组合 CUE 和番茄钟', '给我一份本周复习节奏建议'],
    chipsEn: ['Tailor a study method for my subjects', 'How to combine CUE and Pomodoro', 'Suggest a weekly review cadence'],
  },
  {
    prefix: '/plugins',
    routeKey: 'route:/plugins',
    labelZh: '扩展中心',
    labelEn: 'Extensions',
    chipsZh: ['推荐适合我学习流的插件组合', '解释当前扩展的功能与用法', '如何用扩展提升复习效率'],
    chipsEn: ['Recommend useful extensions for study', 'Explain what this extension does', 'How to speed up review with plugins'],
  },
  {
    prefix: '/settings',
    routeKey: 'route:/settings',
    labelZh: '应用设置',
    labelEn: 'Settings',
    chipsZh: ['检查本地 AI 模型配置建议', '推荐适合我的主题与通知设置', '说明备份与离线数据机制'],
    chipsEn: ['Recommend local AI model settings', 'Suggest theme and notification setup', 'Explain backup and offline storage'],
  },
  {
    prefix: '/update',
    routeKey: 'route:/update',
    labelZh: '版本更新',
    labelEn: 'Updates',
    chipsZh: ['总结最近版本最值得用的新功能', '新功能如何融入我的复习流程', '检查离线升级注意事项'],
    chipsEn: ['Summarize the most useful updates', 'How to use new features in my study', 'Check offline update tips'],
  },
  {
    prefix: '/dashboard',
    routeKey: 'route:/dashboard',
    labelZh: '工作台总览',
    labelEn: 'Dashboard',
    chipsZh: ['总结今天最该优先完成的 3 件事', '帮我安排接下来的 2 小时学习', '快速检查当前待复习项'],
    chipsEn: ['Pick my top 3 priorities today', 'Plan my next 2 hours of study', 'Review what needs attention now'],
  },
];

export function normalizeScopeKey(scopeKey?: string | null): string {
  return String(scopeKey || '').trim();
}

export function shouldResetAiThread(
  prevScopeKey?: string | null,
  nextScopeKey?: string | null,
): boolean {
  const prev = normalizeScopeKey(prevScopeKey);
  const next = normalizeScopeKey(nextScopeKey);
  if (!prev || !next) return false;
  return prev !== next;
}

export function resolvePageAiProfile(pathname?: string | null, isEn = false): PageAiProfile {
  const raw = String(pathname || '/').trim() || '/';
  const normalized = raw.startsWith('/') ? raw : `/${raw}`;

  for (const spec of ROUTE_PROFILES) {
    if (normalized === spec.prefix || normalized.startsWith(`${spec.prefix}/`)) {
      return {
        routeKey: spec.routeKey,
        label: isEn ? spec.labelEn : spec.labelZh,
        chips: isEn ? spec.chipsEn : spec.chipsZh,
      };
    }
  }

  return {
    routeKey: `route:${normalized}`,
    label: isEn ? 'Current Page' : '当前页面',
    chips: isEn
      ? ['Summarize this page', 'Explain the key points here', 'Create a quick study plan']
      : ['帮我总结当前页要点', '解释这里最核心的概念', '给我下一步学习建议'],
  };
}

export function resolveScopeQuickChips(
  kind: DesktopAiContextKind | undefined,
  pathname?: string | null,
  isEn = false,
): string[] {
  if (kind === 'cue') {
    return isEn
      ? [
          'Break down the marking points of this CUE',
          'Explain this CUE in plain terms',
          'Give me a variant question to test mastery',
        ]
      : [
          '拆解这道 CUE 的采分点',
          '换个角度通俗讲一遍',
          '出一道变式题考考我',
        ];
  }
  if (kind === 'note') {
    return isEn
      ? [
          'Extract 3 key takeaways from this note',
          'Turn this note into active-recall questions',
          'Polish and tighten the structure',
        ]
      : [
          '提炼这篇笔记的 3 个核心要点',
          '把这篇笔记转成自测提问',
          '帮我润色并理顺逻辑',
        ];
  }
  if (kind === 'task') {
    return isEn
      ? [
          'Break this task into 3 concrete steps',
          'Estimate time and suggest a schedule',
          'Spot blockers and how to start fast',
        ]
      : [
          '把这项任务拆成 3 个可执行步骤',
          '估算耗时并建议完成时间段',
          '帮我找最容易启动的第一步',
        ];
  }
  return resolvePageAiProfile(pathname, isEn).chips;
}

export function dispatchDesktopAiContext(detail: DesktopAiContextDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<DesktopAiContextDetail>(DESKTOP_AI_CONTEXT_EVENT, {
      detail,
    }),
  );
}

export function clearDesktopAiContext(scopeKey?: string | null): void {
  dispatchDesktopAiContext({
    scopeKey: scopeKey ?? null,
    clear: true,
  });
}
