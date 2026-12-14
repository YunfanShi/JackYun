'use client';

import { useEffect, useState } from 'react';
import { createInstance } from 'i18next';

export type DesktopLang = 'zh' | 'en';
export type DesktopNamespace = 'transfer' | 'common' | 'window' | 'platform' | 'review' | 'notes' | 'focus' | 'study' | 'insights' | 'quickAi';

const STORAGE_KEY = 'jackyun_language';

const i18n = createInstance();
void i18n.init({
  initAsync: false,
  fallbackLng: 'zh',
  supportedLngs: ['zh', 'en'],
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  resources: {
    zh: {
      transfer: {
        copyPrompt: '复制 AI 提示词',
        viewPrompt: '查看提示词',
        downloadPrompt: '下载提示词',
        download: '下载 JSON',
        copy: '复制 JSON',
        choose: '选择 JSON 文件',
        input: '粘贴 JSON 或选择文件',
        prompt: 'AI 提示词',
        exported: '导出的数据',
        viewExport: '查看导出的数据',
        import: '导入',
        importing: '正在导入…',
        copyFailed: '复制失败，请选中文字手动复制。',
        fileTooLarge: '文件不能超过 5 MiB。',
        draftExists: '输入框已有内容，请选择是否替换。',
        loaded: '已读取 {{name}}，请检查内容后导入。',
        readFailed: '读取文件失败，请重试。',
        downloadStarted: '已开始下载。',
        promptCopied: 'AI 提示词已复制。',
        dataCopied: '数据已复制。',
        replaceQuestion: '用 {{name}} 替换输入框内容？',
        replace: '替换内容',
        keep: '保留原文',
        kept: '已保留原有内容。',
        importFailed: '导入失败，请重试。',
      },
      common: {
        appName: 'JackYun Desktop',
        save: '保存',
        cancel: '取消',
        confirm: '确认',
        delete: '删除',
        close: '关闭',
        importExport: '导入 / 导出 & AI 提示词',
      },
      window: {
        newWindow: '新窗口',
        newWindowTitle: 'JackYun Desktop · 新窗口',
        tooltip: '打开新的独立窗口，同时使用多个功能 (⌘⇧N)',
        menuTitle: '在新独立窗口中打开',
        duplicateCurrent: '复制当前页面到新窗口',
        workspace: '工作台',
      },
      platform: {
        subtitle: '本机数据、备份、局域网协同与版本更新。',
        setupWizard: '安装引导与环境检测',
        pluginCenter: '插件中心',
        tabsLabel: '桌面设置分组',
        tabData: '本机数据',
        tabLan: '局域网',
        tabUpdates: '更新',
        tabDiagnostics: '诊断',
      },
      review: {
        title: '错题复习',
        description: '本机 CUE 学习区与 Quiz 错题队列均已接入本地离线存储，断网或未登录也可随时复习与记录进度。',
        openCue: '打开本机 CUE 复习',
        openQuiz: '打开 Quiz',
      },
      notes: {
        transferTitle: '笔记导入导出与 AI 提示词',
        transferDesc: '复制 AI 提示词让任意大模型按标准 JSON 格式整理笔记，或在此直接上传/下载/粘贴批量导入本地 Markdown 笔记库。',
      },
      focus: {
        transferTitle: '课表统一导入导出与 AI 提示词',
        transferDesc: '可将学校课表图片/PDF 发给 AI，使用提示词直接生成标准 JSON 并粘贴导入，或导出当前周课表备份。',
      },
      study: {
        loginRequired: '请登录后开始并同步此学习任务',
        startFailed: '无法开始学习',
        preparing: '准备中',
        startStudy: '开始学习',
      },
      quickAi: {
        noteContext: '笔记：{{name}}',
        workspaceContext: '工作台上下文',
      },
      insights: {
        dimUnit: '单元',
        dimCueType: 'CUE 类型',
        dimSkill: '知识能力',
        dimQuestionType: '题型',
        stableRatio: '√ 比例',
        practiceCount: '练习次数',
        radarAria: '{{title}}维度图：{{summary}}',
        timesUnit: '{{count}} 次',
        inspectMetric: '查看 {{label}} 的详细数据',
        outerRingMax: '外圈 = 此维度最多 {{max}} 次',
        metricDetail: '√ {{stable}} · △ {{partial}} · ○ {{unclear}} · 共 {{attempts}} 次 · √ 比例 {{pct}}%',
        objectiveDetail: ' · 客观题答对 {{correct}}/{{objective}}',
        prevGroup: '上一组',
        nextGroup: '下一组',
        pageIndicator: '第 {{current}} / {{total}} 组',
        viewAllRecords: '查看全部 {{count}} 类完整记录',
        recordSummary: '√ {{stable}} · △ {{partial}} · ○ {{unclear}} · 共 {{attempts}} 次',
        practiceWeakUnit: '练习此单元薄弱内容',
        noDimensionRecords: '暂无该维度的练习记录。',
        emptyAiReport: 'AI 没有返回报告。',
        reportFailed: '报告生成失败',
        allSubjects: '全部学科',
        title: '学习表现 · 学科维度图',
        subtitle: '选择学科，按单元、CUE 类型、知识能力和题型查看练习记录。√ 比例来自自评，不代表考试正确率。',
        timeRange: '统计时间范围',
        last7Days: '近 7 天',
        last30Days: '近 30 天',
        allHistory: '全部历史',
        subject: '学科',
        subjectAria: '表现图学科',
        rangeSummary: '{{range}} · 当前范围 {{attempts}} 次 · ',
        lastNDays: '近 {{days}} 天',
        legendStable: '√ 稳定',
        legendPartial: '△ 部分',
        legendUnclear: '○ 未掌握',
        subjectAttempts: '{{label}} · {{count}} 次',
        practiceWeakSubject: '练习本科薄弱内容',
        issuesHeader: '作答时填写的错因 · {{count}} 类',
        noEvidence: '暂无练习记录，完成一次 CUE 或题目练习后会出现维度图。',
        footnote: 'CUE 历史按当前分类统计，题目按作答时快照统计；已删除且无法识别的 CUE 不计入。CUE type / 知识能力仅统计知识检索，题型 / 错因仅统计题目。AI 的知识能力分类可供参考。',
        generatingReport: '正在生成报告…',
        generateReport: '生成个性化学习报告',
        loginHint: '登录后可调用 AI 生成报告；表现图无需 AI。',
        desktopHint: '报告使用本机模型服务生成，学习记录保存在本机。',
        reportMeta: 'AI 辅助报告 · {{time}}',
        reportStale: ' · 学习数据已变化，可重新生成',
      },
    },
    en: {
      transfer: {
        copyPrompt: 'Copy AI prompt',
        viewPrompt: 'View prompt',
        downloadPrompt: 'Download prompt',
        download: 'Download JSON',
        copy: 'Copy JSON',
        choose: 'Choose JSON file',
        input: 'Paste JSON or upload a file',
        prompt: 'AI prompt',
        exported: 'Exported data',
        viewExport: 'View exported data',
        import: 'Import',
        importing: 'Importing…',
        copyFailed: 'Copy failed. Select the text and copy it manually.',
        fileTooLarge: 'The file exceeds 5 MiB.',
        draftExists: 'There is text in the editor. Choose whether to replace it.',
        loaded: 'Loaded {{name}}. Review the text before importing.',
        readFailed: 'Could not read the file.',
        downloadStarted: 'Download started.',
        promptCopied: 'AI prompt copied.',
        dataCopied: 'Data copied.',
        replaceQuestion: 'Replace current text with {{name}}?',
        replace: 'Replace text',
        keep: 'Keep text',
        kept: 'Kept existing text.',
        importFailed: 'Import failed.',
      },
      common: {
        appName: 'JackYun Desktop',
        save: 'Save',
        cancel: 'Cancel',
        confirm: 'Confirm',
        delete: 'Delete',
        close: 'Close',
        importExport: 'Import / Export & AI Prompt',
      },
      window: {
        newWindow: 'New Window',
        newWindowTitle: 'JackYun Desktop · New Window',
        tooltip: 'Open a new independent window (⌘⇧N)',
        menuTitle: 'Open in New Window',
        duplicateCurrent: 'Duplicate Current Page',
        workspace: 'Workspace',
      },
      platform: {
        subtitle: 'Local SQLite data, backups, LAN transfer, and app updates.',
        setupWizard: 'Setup Wizard & Checks',
        pluginCenter: 'Plugin Center',
        tabsLabel: 'Desktop settings tabs',
        tabData: 'Local Data',
        tabLan: 'LAN Drop',
        tabUpdates: 'Updates',
        tabDiagnostics: 'Diagnostics',
      },
      review: {
        title: 'Mistake Review',
        description: 'Both the local CUE studio and the Quiz review queue are persisted locally on-device for 100% offline study.',
        openCue: 'Open Local CUE Review',
        openQuiz: 'Open Quiz',
      },
      notes: {
        transferTitle: 'Notes Import / Export & AI Prompt',
        transferDesc: 'Copy the AI prompt to let any AI format study notes into standard JSON, or upload, copy, and paste notes directly into your local Markdown vault.',
      },
      focus: {
        transferTitle: 'Timetable Import / Export & AI Prompt',
        transferDesc: 'Send a photo or PDF of your school timetable to any AI with this prompt, paste the generated JSON here to import, or export your current schedule.',
      },
      study: {
        loginRequired: 'Sign in to start and sync this study task',
        startFailed: 'Could not start study session',
        preparing: 'Preparing…',
        startStudy: 'Start Study',
      },
      quickAi: {
        noteContext: 'Note: {{name}}',
        workspaceContext: 'Workspace Context',
      },
      insights: {
        dimUnit: 'Unit',
        dimCueType: 'CUE Type',
        dimSkill: 'Knowledge Skill',
        dimQuestionType: 'Question Type',
        stableRatio: '√ Stable Rate',
        practiceCount: 'Practice Count',
        radarAria: '{{title}} radar chart: {{summary}}',
        timesUnit: '{{count}}×',
        inspectMetric: 'View details for {{label}}',
        outerRingMax: 'Outer ring = up to {{max}} attempts in this dimension',
        metricDetail: '√ {{stable}} · △ {{partial}} · ○ {{unclear}} · {{attempts}} attempts · √ rate {{pct}}%',
        objectiveDetail: ' · Objective {{correct}}/{{objective}}',
        prevGroup: 'Previous',
        nextGroup: 'Next',
        pageIndicator: 'Group {{current}} / {{total}}',
        viewAllRecords: 'View all {{count}} categories',
        recordSummary: '√ {{stable}} · △ {{partial}} · ○ {{unclear}} · {{attempts}} attempts',
        practiceWeakUnit: 'Practice weak items in this unit',
        noDimensionRecords: 'No practice records for this dimension yet.',
        emptyAiReport: 'AI returned an empty report.',
        reportFailed: 'Failed to generate report',
        allSubjects: 'All Subjects',
        title: 'Study Performance · Subject Dimensions',
        subtitle: 'Pick a subject to inspect practice records by unit, CUE type, skill, and question type. √ rate reflects self-rating, not exam accuracy.',
        timeRange: 'Time Range',
        last7Days: 'Last 7 days',
        last30Days: 'Last 30 days',
        allHistory: 'All time',
        subject: 'Subject',
        subjectAria: 'Performance chart subject',
        rangeSummary: '{{range}} · {{attempts}} attempts · ',
        lastNDays: 'Last {{days}} days',
        legendStable: '√ Stable',
        legendPartial: '△ Partial',
        legendUnclear: '○ Unclear',
        subjectAttempts: '{{label}} · {{count}}×',
        practiceWeakSubject: 'Practice weak items in this subject',
        issuesHeader: 'Logged Error Reasons · {{count}} categories',
        noEvidence: 'No practice records yet. Complete a CUE or quiz session to see dimension charts.',
        footnote: 'CUE history uses current categories; questions use attempt snapshots. Deleted unrecognized CUEs are excluded. CUE type/skill cover recall only; question type/error reasons cover questions only.',
        generatingReport: 'Generating report…',
        generateReport: 'Generate Personalized Study Report',
        loginHint: 'Sign in to generate AI reports; charts work without AI.',
        desktopHint: 'Generated via your local AI model service; study records stay on this Mac.',
        reportMeta: 'AI-Assisted Report · {{time}}',
        reportStale: ' · Study data changed, you can regenerate',
      },
    },
  },
});

export function desktopTranslation(language: DesktopLang, ns: DesktopNamespace = 'transfer') {
  return i18n.getFixedT(language, ns);
}

export function detectDesktopLang(): DesktopLang {
  if (typeof document === 'undefined') return 'zh';
  try {
    const m = document.cookie.match(/(?:^|;\s*)jackyun_language=(zh|en)(?:;|$)/);
    if (m) return m[1] as DesktopLang;
  } catch {}
  try {
    const s = window.localStorage.getItem(STORAGE_KEY);
    if (s === 'en' || s === 'zh') return s;
  } catch {}
  return 'zh';
}

export function useDesktopT(ns: DesktopNamespace = 'common') {
  const [lang, setLang] = useState<DesktopLang>('zh');

  useEffect(() => {
    setLang(detectDesktopLang());
    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<{ language?: string }>).detail?.language;
      if (next === 'en' || next === 'zh') setLang(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === 'en' || e.newValue === 'zh')) {
        setLang(e.newValue);
      }
    };
    window.addEventListener('jackyun-language-change', onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('jackyun-language-change', onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return {
    lang,
    isEn: lang === 'en',
    t: i18n.getFixedT(lang, ns),
  };
}
