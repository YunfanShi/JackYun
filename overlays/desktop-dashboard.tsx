'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import CueDashboard from '@/components/modules/schedule/cue-dashboard';
import DesktopExamRiskRadar from '@/components/modules/dashboard/desktop-exam-risk-radar';
import DesktopDailyBrief from '@/components/modules/dashboard/desktop-daily-brief';
import { OPEN_GUIDE_FLOAT_EVENT, OPEN_PLUGIN_LAUNCHER_EVENT, PLUGINS_CHANGED_EVENT } from '@/components/layout/desktop-plugin-host';
import type { DesktopPluginRecord } from '@/components/layout/desktop-plugin-sdk-frame';
import { useLanguage } from '@/components/language-provider';
import { DESKTOP_I18N } from '@/lib/desktop-i18n';

const WORKSPACE_TOOLS = [
  { id: 'ai', titleZh: 'JackYun AI', titleEn: 'JackYun AI', descZh: '本地大模型、知识库与 Agent', descEn: 'Local LLM, KB & Agent Studio', icon: 'auto_awesome', href: '/ai' },
  { id: 'study-inbox', titleZh: '资料收件箱', titleEn: 'Study Inbox', descZh: '整理 Companion 发来的网页、摘录和图片', descEn: 'Organize pages, excerpts and images from Companion', icon: 'inbox', href: '/study/inbox' },
  { id: 'tasks', titleZh: '任务工作台', titleEn: 'Task Workbench', descZh: '课表勾选排期、四象限与番茄专注', descEn: 'Course picker, 4-quadrant & focus', icon: 'checklist', href: '/study/tasks' },
  { id: 'focus', titleZh: '课表与专注', titleEn: 'Timetable & Focus', descZh: '周课表联动管控与悬浮岛', descEn: 'Weekly timetable & Focus Shield', icon: 'shield', href: '/focus' },
  { id: 'notes', titleZh: '本地笔记库', titleEn: 'Notes Vault', descZh: 'Markdown、LaTeX 与双向链接', descEn: 'Markdown, LaTeX & wiki-links', icon: 'description', href: '/notes' },
  { id: 'schedule', titleZh: '日程与错题', titleEn: 'Schedule & Reviews', descZh: '本地数据库错题与间隔复习', descEn: 'Local SQLite review bank & spacing', icon: 'tune', href: '/schedule' },
  { id: 'study', titleZh: '学习计划', titleEn: 'Study Plan', descZh: '目标拆解与每日专注任务', descEn: 'Goal breakdown & daily focus tasks', icon: 'school', href: '/study' },
  { id: 'ielts-writing', titleZh: '雅思写作工具', titleEn: 'IELTS Writing', descZh: '原稿锁定、批改复盘与迁移', descEn: 'Writing correction & revision studio', icon: 'edit_note', href: '/ielts-writing' },
  { id: 'vocab', titleZh: '词汇宝库', titleEn: 'Vocabulary', descZh: '离线词库积累与复习', descEn: 'Offline vocabulary builder & drill', icon: 'menu_book', href: '/vocab' },
  { id: 'memory', titleZh: '记忆训练', titleEn: 'Memory Lab', descZh: '定义、课文与对比记忆', descEn: 'Definitions, passages & recall', icon: 'psychology_alt', href: '/memory' },
  { id: 'mock', titleZh: '模拟刷题', titleEn: 'Mock Practice', descZh: '真题模拟与即时复盘', descEn: 'Timed practice & instant review', icon: 'quiz', href: '/mock-portal' },
  { id: 'plugins', titleZh: '开放平台', titleEn: 'Plugin Platform', descZh: '轻量扩展与悬浮小组件', descEn: 'Micro-plugins & floating widgets', icon: 'extension', href: '/plugins' },
];

interface LiveTimetable {
  currentTime: string;
  current: { subject: string; startTime: string; endTime: string; remainingMin: number; color: string; focusPolicy: string } | null;
  next: { subject: string; startTime: string; endTime: string; untilMin: number } | null;
  todayTotal: number;
  completedCount: number;
}

interface FocusSummary {
  active: boolean;
  source: 'manual' | 'schedule' | 'idle';
  label: string;
  powerActive: boolean;
}

interface SeiueDashboardSummary {
  connected: boolean;
  primaryAccount: { id: string; displayName: string; schoolSite: string; expired?: boolean } | null;
  urgentTodos: Array<{ id: string; title: string; courseName?: string; deadline?: string; diffHours: number | null; imported: boolean }>;
  overdueCount: number;
  dueTodayCount: number;
  dueWithin3DaysCount: number;
  unimportedTodoCount: number;
  pendingTodoCount: number;
  todayLessonCount: number;
  todayCompletedCount: number;
  weekLessonCount: number;
  currentLesson: {
    id: string;
    subject: string;
    start: string;
    end: string;
    location: string;
    teacher: string;
    adjustment: string;
    remainingMin: number;
    progressPct: number;
  } | null;
  nextLesson: {
    id: string;
    subject: string;
    start: string;
    end: string;
    location: string;
    teacher: string;
    adjustment: string;
    untilMin: number;
  } | null;
  adjustments: Array<{ id: string; date: string; subject: string; start: string; end: string; adjustment: string; location: string }>;
  upcomingCalendar: Array<{ id: string; title: string; date: string; endDate: string; daysUntil: number }>;
  syncedAt: string;
  syncedAgoMinutes: number | null;
  cachedWeeksCount: number;
  tokenExpiringSoon: boolean;
  expiresInMinutes: number | null;
}

interface LiveAlertItem {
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
}

interface AlertsDashboardFeed {
  alerts: LiveAlertItem[];
  urgentCount: number;
  warnCount: number;
  totalCount: number;
  customCount: number;
  dismissedCount: number;
  updatedAt: string;
}

function greetingKeyByHour(): 'greetingLate' | 'greetingMorning' | 'greetingAfternoon' | 'greetingEvening' {
  const h = new Date().getHours();
  if (h < 6) return 'greetingLate';
  if (h < 12) return 'greetingMorning';
  if (h < 18) return 'greetingAfternoon';
  return 'greetingEvening';
}

export default function DesktopDashboardPage() {
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const t = DESKTOP_I18N[isEn ? 'en' : 'zh'];
  const [greetingKey, setGreetingKey] = useState<'greetingWelcome' | 'greetingLate' | 'greetingMorning' | 'greetingAfternoon' | 'greetingEvening'>('greetingWelcome');
  const [plugins, setPlugins] = useState<DesktopPluginRecord[]>([]);
  const [sqlStats, setSqlStats] = useState<{ totalCues: number; totalReviews: number; primarySource: string; integrityOk?: boolean } | null>(null);
  const [insights, setInsights] = useState<{
    totalCues: number;
    totalDue: number;
    totalWeak: number;
    subjects: Array<{ subject: string; total: number; due: number; weak: number; stable: number; masteryRate: number; topWeakUnits: string[] }>;
    topWeakCues: Array<{ id: string; subject: string; unit: string; prompt: string; status: string }>;
    focusTarget: { subject: string; weak: number; due: number; topWeakUnits: string[] } | null;
  } | null>(null);
  const [todayTasks, setTodayTasks] = useState<{ title: string; status: string }[] | null>(null);
  const [backlogCount, setBacklogCount] = useState(0);
  const [tasksError, setTasksError] = useState(false);
  const [liveTt, setLiveTt] = useState<LiveTimetable | null>(null);
  const [focusStatus, setFocusStatus] = useState<FocusSummary | null>(null);
  const [seiueSummary, setSeiueSummary] = useState<SeiueDashboardSummary | null>(null);
  const [seiueActionBusy, setSeiueActionBusy] = useState<'refresh' | 'timetable' | 'tasks' | null>(null);
  const [seiueNotice, setSeiueNotice] = useState('');
  const [alertsFeed, setAlertsFeed] = useState<AlertsDashboardFeed | null>(null);
  const [alertTitle, setAlertTitle] = useState('');
  const [alertDetail, setAlertDetail] = useState('');
  const [alertLevel, setAlertLevel] = useState<'info' | 'warn' | 'urgent'>('warn');
  const [alertDuration, setAlertDuration] = useState<'30' | '120' | '480' | 'pin'>('120');
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState('');
  const [prompt, setPrompt] = useState('');
  const [focusBusy, setFocusBusy] = useState(false);
  const [studyHandoff, setStudyHandoff] = useState<{ opId: string; kind: 'note' | 'cue'; targetId: string; label: string; source: string; updatedAt: string } | null>(null);
  const [dismissedHandoff, setDismissedHandoff] = useState('');
  const [learningGoals, setLearningGoals] = useState<Array<{ id: string; title: string; subject: string; currentValue: number; targetValue: number; unit: string; progressPct: number; status: string }>>([]);
  useEffect(() => {
    let disposed = false;
    try { setDismissedHandoff(localStorage.getItem('jy-dismissed-study-handoff') || ''); } catch {}
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch('/__desktop/v1/offline-pack?section=handoff', { cache: 'no-store' });
        if (!res.ok) return;
        const j = await res.json();
        if (!disposed) setStudyHandoff(j?.handoff || null);
      } catch {}
    };
    void refresh();
    const interval = window.setInterval(refresh, 20000);
    document.addEventListener('visibilitychange', refresh);
    return () => { disposed = true; window.clearInterval(interval); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const dismissStudyHandoff = (id: string) => {
    setDismissedHandoff(id);
    try { localStorage.setItem('jy-dismissed-study-handoff', id); } catch {}
  };

  const loadDesktopData = useCallback(async () => {
    try {
      const [pkgRes, sqlRes, insRes, ttRes, focusRes, seiueRes, alertsRes, tasksRes, goalsRes] = await Promise.all([
        fetch('/__desktop/v1/packages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'list' }),
        }),
        fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stats' }),
        }),
        fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'insights' }),
        }),
        fetch('/__desktop/v1/timetable', { cache: 'no-store' }),
        fetch('/__desktop/v1/focus', { cache: 'no-store' }),
        fetch('/__desktop/v1/seiue?action=summary', { cache: 'no-store' }).catch(() => null),
        fetch('/__desktop/v1/alerts', { cache: 'no-store' }).catch(() => null),
        fetch('/__desktop/v1/sql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'task-reminder-state' }) }).catch(() => null),
        fetch('/__desktop/v1/agent/goals-jobs', { cache: 'no-store' }).catch(() => null),
      ]);
      if (goalsRes?.ok) {
        const gJson = await goalsRes.json().catch(() => null);
        if (Array.isArray(gJson?.result?.goals)) setLearningGoals(gJson.result.goals.slice(0, 4));
      }
      if (pkgRes.ok) {
        const pkgJson = await pkgRes.json();
        setPlugins((pkgJson?.result?.packages || []).filter((p: DesktopPluginRecord) => p.kind === 'module'));
      }
      if (sqlRes.ok) {
        const sqlJson = await sqlRes.json();
        if (sqlJson?.result) setSqlStats(sqlJson.result);
      }
      if (insRes.ok) {
        const insJson = await insRes.json();
        if (insJson?.result) setInsights(insJson.result);
      }
      if (ttRes.ok) {
        const ttJson = await ttRes.json();
        if (ttJson?.result?.live) setLiveTt(ttJson.result.live);
      }
      if (focusRes.ok) {
        const focusJson = await focusRes.json();
        if (focusJson?.result?.status) setFocusStatus(focusJson.result.status);
      }
      if (seiueRes && seiueRes.ok) {
        const seiueJson = await seiueRes.json();
        if (seiueJson?.result) setSeiueSummary(seiueJson.result);
      }
      setTasksError(!tasksRes?.ok);
      if (tasksRes?.ok) {
        const tasksJson = await tasksRes.json();
        if (Array.isArray(tasksJson?.result?.todayTasks)) {
          setTodayTasks(tasksJson.result.todayTasks.filter((task: {status: string}) => task.status !== 'done' && task.status !== 'cancelled'));
          setBacklogCount(Array.isArray(tasksJson.result.backlogTasks) ? tasksJson.result.backlogTasks.length : 0);
        }
      }
      if (alertsRes && alertsRes.ok) {
        const alertsJson = await alertsRes.json();
        if (alertsJson?.result) setAlertsFeed(alertsJson.result);
      }
    } catch {
      // Quietly ignore during startup
    }
  }, []);

  useEffect(() => {
    setGreetingKey(greetingKeyByHour());
    void loadDesktopData();
    const timer = setInterval(() => { if (!document.hidden) void loadDesktopData(); }, 30000);
    const onVisible = () => { if (!document.hidden) void loadDesktopData(); };
    document.addEventListener('visibilitychange', onVisible);
    const onChanged = () => void loadDesktopData();
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    };
  }, [loadDesktopData]);

  async function toggleFocusQuick() {
    setFocusBusy(true);
    try {
      const stop = focusStatus?.active && focusStatus.source === 'manual';
      await fetch('/__desktop/v1/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stop ? { action: 'stop', force: true } : { action: 'start', minutes: 45, label: isEn ? 'Deep Focus 45m' : '今日深度专注' }),
      });
      if (!stop) {
        void fetch('/__desktop/v1/windows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'open', preset: 'timetable' }),
        }).catch(() => {});
      }
      await loadDesktopData();
    } finally {
      setFocusBusy(false);
    }
  }

  async function toggleKeepAwakeQuick(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    await fetch('/__desktop/v1/diagnostics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle-power', enabled: !focusStatus?.powerActive }),
    }).catch(() => {});
    await loadDesktopData();
  }

  async function toggleTimetableFloat() {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle', preset: 'timetable' }),
    }).catch(() => {});
  }

  async function togglePlugin(plugin: DesktopPluginRecord) {
    try {
      await fetch('/__desktop/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle', id: plugin.id, enabled: !plugin.enabled }),
      });
      window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
    } catch {
      // Quiet
    }
  }

  async function runSeiueQuickAction(kind: 'refresh' | 'timetable' | 'tasks') {
    setSeiueActionBusy(kind);
    setSeiueNotice('');
    try {
      const action = kind === 'refresh' ? 'refresh' : kind === 'timetable' ? 'sync-timetable' : 'sync-tasks';
      const res = await fetch('/__desktop/v1/seiue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'SEIUE 操作失败');
      if (kind === 'refresh') {
        if (data?.result) setSeiueSummary(data.result);
        setSeiueNotice(isEn ? 'Refreshed live SEIUE schedule, assignments & calendar.' : '已从 SEIUE 拉取最新课表、作业与校历数据。');
      } else if (kind === 'timetable') {
        const cnt = Number(data?.result?.importedCount ?? 0);
        setSeiueNotice(isEn ? `Synced ${cnt} SEIUE classes to timetable.` : `已同步本周 ${cnt} 节 SEIUE 课程到课表与灵动岛。`);
      } else {
        const imp = Number(data?.result?.importedCount ?? 0);
        const skip = Number(data?.result?.skippedCount ?? 0);
        setSeiueNotice(
          imp > 0
            ? (isEn ? `Imported ${imp} SEIUE task(s) to Task Workbench.` : `已导入 ${imp} 项 SEIUE 作业到任务工作台${skip > 0 ? `（跳过 ${skip} 项已存在）` : ''}。`)
            : (isEn ? 'All pending SEIUE tasks are already synced.' : '所有待完成 SEIUE 作业均已在任务工作台中。'),
        );
      }
      await loadDesktopData();
    } catch (err) {
      setSeiueNotice(err instanceof Error ? err.message : 'SEIUE 操作失败');
    } finally {
      setSeiueActionBusy(null);
    }
  }

  async function pushDashboardAlert(e: React.FormEvent) {
    e.preventDefault();
    const title = alertTitle.trim();
    if (!title || alertBusy) return;
    setAlertBusy(true);
    setAlertFeedback('');
    try {
      const pinned = alertDuration === 'pin';
      const ttlMinutes = pinned ? undefined : Number(alertDuration);
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'push',
          title,
          detail: alertDetail.trim() || undefined,
          level: alertLevel,
          pinned,
          ttlMinutes,
          source: isEn ? 'Custom Push' : '工作台推送',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '推送失败');
      if (data?.result) setAlertsFeed(data.result);
      setAlertTitle('');
      setAlertDetail('');
      setAlertFeedback(isEn ? 'Pushed to Dynamic Island & Alert Feed.' : '已推送到顶部灵动岛与实时提醒列表。');
    } catch (err) {
      setAlertFeedback(err instanceof Error ? err.message : '推送失败');
    } finally {
      setAlertBusy(false);
    }
  }

  async function dismissDashboardAlert(id: string) {
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss', id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) setAlertsFeed(data.result);
    } finally {
      setAlertBusy(false);
    }
  }

  async function togglePinDashboardAlert(id: string) {
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle-pin', id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) setAlertsFeed(data.result);
    } finally {
      setAlertBusy(false);
    }
  }

  async function restoreDismissedAlerts() {
    setAlertBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-dismissed' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) setAlertsFeed(data.result);
    } finally {
      setAlertBusy(false);
    }
  }

  function submitAi(e: React.FormEvent) {
    e.preventDefault();
    const q = prompt.trim();
    router.push(q ? `/ai?mode=chat&prompt=${encodeURIComponent(q)}` : '/ai?mode=chat');
  }

  return (
    <div className="page-enter mx-auto max-w-[1440px] space-y-6 pb-12">
      <DesktopDailyBrief />
      {studyHandoff?.source === 'mobile' && ['note', 'cue'].includes(studyHandoff.kind) && dismissedHandoff !== studyHandoff.opId && (
        <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4" aria-label={isEn ? 'Study handoff' : '学习接力'}>
          <span className="material-icons-round text-xl text-[var(--muted-foreground)]">devices</span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-[var(--muted-foreground)]">{isEn ? 'Continue from Android' : '来自 Android 的学习接力'}</div>
            <div className="break-words text-sm font-semibold text-[var(--foreground)]">{studyHandoff.label}</div>
          </div>
          <Link onClick={() => dismissStudyHandoff(studyHandoff.opId)} className="rounded-lg bg-[var(--foreground)] px-4 py-2 text-sm font-medium text-[var(--background)]"
            href={studyHandoff.kind === 'note' ? '/notes?note=' + encodeURIComponent(studyHandoff.targetId) : '/m?cueId=' + encodeURIComponent(studyHandoff.targetId)}>
            {isEn ? 'Continue studying' : '继续学习'}
          </Link>
          <button type="button" className="rounded-lg px-3 py-2 text-sm text-[var(--muted-foreground)]" onClick={() => dismissStudyHandoff(studyHandoff.opId)}>{isEn ? 'Dismiss' : '忽略'}</button>
        </section>
      )}
      {/* Today's Study Workbench Hero */}
      <section className="flex flex-wrap items-end justify-between gap-6 border-b border-[var(--card-border)] pb-6">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1 text-[11px] font-medium tracking-wide text-[var(--muted-foreground)]">
            <span className={`h-1.5 w-1.5 rounded-full ${sqlStats?.integrityOk === false ? 'bg-rose-500' : 'bg-emerald-400'}`} />
            <span>
              {sqlStats?.integrityOk === false
                ? (isEn ? 'Local DB needs check' : '本地数据库需要检查')
                : (isEn ? 'Today’s Study Workbench · Local SQLite Saved' : '今日学习工作台 · 本地数据已安全保存')}
            </span>
          </div>
          <h1 className="mt-3.5 text-3xl font-semibold tracking-[-0.035em] text-[var(--foreground)] sm:text-4xl">
            {t[greetingKey]}{t.heroTitleSuffix}
          </h1>
          <p className="mt-1.5 max-w-xl text-sm leading-6 text-[var(--muted-foreground)]">
            {liveTt?.current
              ? (isEn
                ? `In class: ${liveTt.current.subject} (${liveTt.current.remainingMin}m left).`
                : `正在进行：${liveTt.current.subject}（距本节结束还有 ${liveTt.current.remainingMin} 分钟）。`)
              : liveTt?.next
                ? (isEn
                  ? `Next up: ${liveTt.next.subject} at ${liveTt.next.startTime} (in ${liveTt.next.untilMin}m).`
                  : `下一节：${liveTt.next.subject}（${liveTt.next.startTime} 开始，还有 ${liveTt.next.untilMin} 分钟）。`)
                : (isEn
                  ? 'Review today’s due CUEs, start a focused session, or import your weekly timetable.'
                  : '先处理今天到期的 CUE 复习与学习任务，或开启一轮 45 分钟深度专注。')}
          </p>
        </div>

        <Link href="/study/tasks" prefetch={false} className="mb-4 block rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
          <div className="flex items-center justify-between gap-3 text-sm font-semibold text-[var(--foreground)]">
            <span>{isEn ? 'Today’s tasks' : '今日待办'}</span>
            <span className="text-xs text-[var(--muted-foreground)]">{tasksError ? (isEn ? 'Unable to load tasks' : '任务读取失败') : todayTasks === null ? (isEn ? 'Loading…' : '加载中…') : (isEn ? `${todayTasks.length} pending · ${backlogCount} overdue` : `待完成 ${todayTasks.length} · 积压 ${backlogCount}`)}</span>
          </div>
          {todayTasks?.slice(0, 3).map((task, index) => <div key={`${task.title}-${index}`} className="mt-2 truncate text-xs text-[var(--muted-foreground)]">{task.title}</div>)}
          {todayTasks?.length === 0 && <div className="mt-2 text-xs text-[var(--muted-foreground)]">{isEn ? 'No tasks pending today' : '今天暂无待完成任务'}</div>}
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            prefetch={false}
            href="/schedule"
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
          >
            <span className="material-icons-round text-base">play_arrow</span>
            <span>{isEn ? 'Start Today’s Study' : '开始今日学习'}</span>
          </Link>
          <Link
            prefetch={false}
            href="/study/tasks"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/25"
          >
            <span className="material-icons-round text-base">checklist</span>
            <span>{isEn ? 'Course Tasks' : '按课表排任务'}</span>
          </Link>
          <button
            type="button"
            disabled={focusBusy}
            onClick={() => void toggleFocusQuick()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors ${
              focusStatus?.active
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)] hover:border-[var(--foreground)]/25'
            }`}
          >
            <span className="material-icons-round text-base">timer</span>
            <span>{focusStatus?.active && focusStatus.source === 'manual' ? (isEn ? 'Stop Focus' : '结束专注') : (isEn ? 'Focus 45m' : '深度专注 45m')}</span>
          </button>
          <button
            type="button"
            onClick={() => void toggleTimetableFloat()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/25"
          >
            <span className="material-icons-round text-base">picture_in_picture_alt</span>
            <span>{isEn ? 'Dynamic Island' : '课表灵动岛'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_PLUGIN_LAUNCHER_EVENT))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:border-[var(--foreground)]/25 hover:text-[var(--foreground)]"
            title={isEn ? 'Open Command Palette (⌘K)' : '打开全局命令面板 (⌘K)'}
          >
            <span className="material-icons-round text-base">search</span>
            <kbd className="font-mono text-[11px]">⌘K</kbd>
          </button>
        </div>
      </section>

      {/* Primary Row: Today's Class & Focus Status (Study-First!) */}
      <div className="grid gap-4 md:grid-cols-3">
        <Link
          prefetch={false}
          href="/focus"
          className="jy-card-lift rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 hover:border-[var(--foreground)]/25"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted-foreground)]">
            <span>{isEn ? 'TODAY’S TIMETABLE' : '当前课程 / 下一节'}</span>
            <span className="font-mono">{liveTt?.currentTime || '--:--'}</span>
          </div>
          <div className="mt-2 truncate text-lg font-semibold text-[var(--foreground)]">
            {liveTt?.current
              ? liveTt.current.subject
              : liveTt?.next
                ? `${isEn ? 'Next' : '下节'}：${liveTt.next.subject}`
                : liveTt && liveTt.todayTotal > 0
                  ? (isEn ? 'Classes completed today' : '今日课程已结束')
                  : (isEn ? 'No timetable set yet' : '尚未导入课表')}
          </div>
          <div className="mt-1 text-xs text-[var(--muted-foreground)]">
            {liveTt?.current
              ? (isEn
                ? `${liveTt.current.startTime}–${liveTt.current.endTime} · ${liveTt.current.remainingMin}m left`
                : `${liveTt.current.startTime}–${liveTt.current.endTime} · 剩 ${liveTt.current.remainingMin}m`)
              : liveTt?.next
                ? `${liveTt.next.startTime}–${liveTt.next.endTime}`
                : (isEn ? 'Click to set up or import ClassIsland JSON →' : '点击进入课表中心配置或导入 →')}
          </div>
        </Link>

        <Link
          prefetch={false}
          href="/schedule"
          className="jy-card-lift rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 transition-colors hover:border-[var(--foreground)]/25"
        >
          <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
            {isEn ? 'CUE REVIEW BANK' : '本地错题与复习库'}
          </div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-2xl font-semibold tabular-nums text-[var(--foreground)]">{sqlStats?.totalCues ?? 0}</span>
            <span className="text-xs text-[var(--muted-foreground)]">
              {isEn ? `${sqlStats?.totalReviews ?? 0} review logs` : `累计 ${sqlStats?.totalReviews ?? 0} 次复习记录`}
            </span>
          </div>
          <div className="mt-1 text-xs text-[var(--muted-foreground)]">
            {sqlStats?.primarySource === 'sqlite-primary'
              ? (isEn ? 'SQLite Primary · Safe offline' : 'SQLite 主数据源 · 离线持久化')
              : (isEn ? 'Local hybrid storage' : '本地混合存储 · 点击进入日程与 CUE →')}
          </div>
        </Link>

        <Link
          prefetch={false}
          href="/focus"
          className="jy-card-lift rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 transition-colors hover:border-[var(--foreground)]/25"
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--muted-foreground)]">
            <span>{isEn ? 'FOCUS & ANTI-SLEEP' : '专注状态与防休眠'}</span>
            <button
              type="button"
              onClick={(e) => void toggleKeepAwakeQuick(e)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                focusStatus?.powerActive
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${focusStatus?.powerActive ? 'bg-emerald-400' : 'bg-zinc-400'}`} />
              <span>{focusStatus?.powerActive ? (isEn ? 'Awake On' : '防休眠中') : (isEn ? 'Keep Awake' : '防休眠')}</span>
            </button>
          </div>
          <div className="mt-2 truncate text-lg font-semibold text-[var(--foreground)]">
            {focusStatus?.active ? (focusStatus.label || (isEn ? 'Focus Active' : '专注管控中')) : (isEn ? 'Ready to Focus' : '待机就绪')}
          </div>
          <div className="mt-1 text-xs text-[var(--muted-foreground)]">
            {focusStatus?.powerActive
              ? (isEn ? 'Keep-Awake active (macOS caffeinate)' : '防休眠已开启 · 屏幕保持唤醒')
              : (isEn ? 'Keep-Awake standby · Click to manage' : '防休眠待机 · 点击管理规则与悬浮窗 →')}
          </div>
        </Link>
      </div>

      {/* Active Learning Goals Strip (Synced with Agent Goals & Jobs SQLite) */}
      {learningGoals.length > 0 && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--foreground)]">
              <span className="material-icons-round text-base text-emerald-500">flag</span>
              <span>{isEn ? 'Long-Term Learning Goals' : '长期学习目标追踪'}</span>
            </span>
            <Link prefetch={false} href="/ai" className="text-xs font-medium text-[var(--brand)] hover:underline">
              {isEn ? 'Manage in AI Workspace →' : '在 AI 工作台管理 →'}
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {learningGoals.map((g) => (
              <div key={g.id} className="rounded-xl border border-[var(--card-border)] bg-[var(--background)]/60 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-[var(--foreground)]">{g.title}</span>
                  <span className="shrink-0 tabular-nums text-emerald-500">{g.currentValue}/{g.targetValue}{g.unit}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--foreground)]/10">
                    <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${g.progressPct}%` }} />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch('/__desktop/v1/agent/goals-jobs', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'update_goal', id: g.id, delta: 1 }),
                      }).catch(() => {});
                      void loadDesktopData();
                    }}
                    className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-500 hover:bg-emerald-500/25"
                  >
                    +1
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Unified Real-Time Alerts & Dynamic Island Message Push Center */}
      <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--foreground)]">
              <span className="material-icons-round text-base text-rose-500">notifications_active</span>
              <span>{isEn ? 'Real-Time Alerts & Island Push' : '实时提醒与灵动岛消息推送'}</span>
            </span>
            <span className="rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10px] font-medium tabular-nums text-[var(--muted-foreground)]">
              {isEn ? `${alertsFeed?.totalCount ?? 0} active` : `${alertsFeed?.totalCount ?? 0} 条活跃`}
            </span>
            {alertsFeed && alertsFeed.urgentCount > 0 && (
              <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-500">
                {isEn ? `${alertsFeed.urgentCount} urgent` : `紧急 ${alertsFeed.urgentCount}`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            {alertsFeed && alertsFeed.dismissedCount > 0 && (
              <button
                type="button"
                disabled={alertBusy}
                onClick={() => void restoreDismissedAlerts()}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                {isEn ? `Restore dismissed (${alertsFeed.dismissedCount})` : `恢复已忽略 (${alertsFeed.dismissedCount})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleTimetableFloat()}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
            >
              {isEn ? 'Show Island' : '显示灵动岛'}
            </button>
          </div>
        </div>

        {/* Custom Message Composer */}
        <form
          onSubmit={(e) => void pushDashboardAlert(e)}
          className="mt-3.5 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2"
        >
          <input
            type="text"
            value={alertTitle}
            onChange={(e) => setAlertTitle(e.target.value)}
            placeholder={isEn ? 'Write any reminder to push onto Dynamic Island (e.g. Lab report due 17:00)…' : '写一条实时提醒推到灵动岛（如：物理实验报告 17:00 前交 / 晚自习去 302）…'}
            className="h-8 min-w-[220px] flex-1 bg-transparent px-2 text-xs text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
          />
          <input
            type="text"
            value={alertDetail}
            onChange={(e) => setAlertDetail(e.target.value)}
            placeholder={isEn ? 'Optional detail…' : '补充说明（可选）'}
            className="h-8 w-44 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 text-xs text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
          />
          <div className="inline-flex rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-0.5 text-[11px]">
            {([
              ['info', isEn ? 'Info' : '普通'],
              ['warn', isEn ? 'Warn' : '重要'],
              ['urgent', isEn ? 'Urgent' : '紧急'],
            ] as const).map(([lv, label]) => (
              <button
                key={lv}
                type="button"
                onClick={() => setAlertLevel(lv)}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  alertLevel === lv
                    ? lv === 'urgent'
                      ? 'bg-rose-500 text-white'
                      : lv === 'warn'
                        ? 'bg-amber-500 text-white'
                        : 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            value={alertDuration}
            onChange={(e) => setAlertDuration(e.target.value as '30' | '120' | '480' | 'pin')}
            className="h-8 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 text-[11px] text-[var(--foreground)] outline-none"
          >
            <option value="30">{isEn ? '30 min' : '30 分钟'}</option>
            <option value="120">{isEn ? '2 hours' : '2 小时'}</option>
            <option value="480">{isEn ? 'Today (8h)' : '今日 (8h)'}</option>
            <option value="pin">{isEn ? 'Pin always' : '常驻置顶'}</option>
          </select>
          <button
            type="submit"
            disabled={alertBusy || !alertTitle.trim()}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--foreground)] px-3 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <span className="material-icons-round text-sm">send</span>
            <span>{isEn ? 'Push' : '推到灵动岛'}</span>
          </button>
        </form>

        {alertFeedback && (
          <p className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400">{alertFeedback}</p>
        )}

        {/* Active Live Alert Feed */}
        {alertsFeed && alertsFeed.alerts.length > 0 ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {alertsFeed.alerts.slice(0, 6).map((item) => {
              const borderClass =
                item.level === 'urgent'
                  ? 'border-rose-500/35 bg-rose-500/[0.06]'
                  : item.level === 'warn'
                    ? 'border-amber-500/35 bg-amber-500/[0.06]'
                    : 'border-[var(--card-border)] bg-[var(--background)]';
              const tagClass =
                item.level === 'urgent'
                  ? 'text-rose-500'
                  : item.level === 'warn'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-sky-600 dark:text-sky-400';
              return (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-2 rounded-xl border p-3 transition-colors ${borderClass}`}
                >
                  <Link
                    prefetch={false}
                    href={item.path || '/dashboard'}
                    className="min-w-0 flex-1"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className={`font-semibold ${tagClass}`}>{item.source}</span>
                      {item.badge && (
                        <span className="rounded bg-[var(--card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted-foreground)]">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 line-clamp-2 text-xs font-semibold text-[var(--foreground)]">
                      {item.title}
                    </div>
                    {item.detail && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--muted-foreground)]">
                        {item.detail}
                      </div>
                    )}
                  </Link>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.isCustom && (
                      <button
                        type="button"
                        disabled={alertBusy}
                        title={item.pinned ? (isEn ? 'Unpin' : '取消置顶') : (isEn ? 'Pin' : '置顶')}
                        onClick={() => void togglePinDashboardAlert(item.id)}
                        className={`grid h-6 w-6 place-items-center rounded-lg border transition-colors ${
                          item.pinned
                            ? 'border-[var(--foreground)]/30 bg-[var(--foreground)] text-[var(--background)]'
                            : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <span className="material-icons-round text-xs">push_pin</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={alertBusy}
                      title={isEn ? 'Dismiss' : '已知晓 / 关闭'}
                      onClick={() => void dismissDashboardAlert(item.id)}
                      className="grid h-6 w-6 place-items-center rounded-lg border border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] disabled:opacity-40"
                    >
                      <span className="material-icons-round text-xs">check</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 text-xs text-[var(--muted-foreground)]">
            {isEn
              ? 'No active alerts. SEIUE urgent deadlines, schedule adjustments, token warnings, and your custom messages will appear here and on the Dynamic Island.'
              : '当前无紧急提醒。SEIUE 紧急作业截止、调课变动、Token 到期以及你手动推送的消息都会实时聚合在此并同步到顶部灵动岛。'}
          </p>
        )}
      </section>

      {/* Rich SEIUE Live Status Dashboard Panel */}
      {seiueSummary?.connected && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    seiueSummary.primaryAccount?.expired
                      ? 'bg-rose-500'
                      : seiueSummary.tokenExpiringSoon
                        ? 'bg-amber-500'
                        : 'animate-pulse bg-emerald-500'
                  }`}
                />
                <span>{seiueSummary.primaryAccount?.displayName || 'SEIUE 希悦'}</span>
              </span>
              {seiueSummary.primaryAccount?.expired ? (
                <Link
                  prefetch={false}
                  href="/settings?section=connections"
                  className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-500 hover:underline"
                >
                  {isEn ? 'Token expired · Renew' : 'Token 已过期 · 去续期'}
                </Link>
              ) : seiueSummary.expiresInMinutes !== null ? (
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    seiueSummary.tokenExpiringSoon
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {seiueSummary.expiresInMinutes >= 60
                    ? (isEn
                      ? `Token ${Math.floor(seiueSummary.expiresInMinutes / 60)}h ${seiueSummary.expiresInMinutes % 60}m left`
                      : `Token 剩 ${Math.floor(seiueSummary.expiresInMinutes / 60)}h ${seiueSummary.expiresInMinutes % 60}m`)
                    : (isEn ? `Token ${Math.max(1, seiueSummary.expiresInMinutes)}m left` : `Token 仅剩 ${Math.max(1, seiueSummary.expiresInMinutes)}m`)}
                </span>
              ) : null}
              <span className="text-[11px] text-[var(--muted-foreground)]">
                {seiueSummary.syncedAgoMinutes === null
                  ? (isEn ? 'Not synced yet' : '尚未同步')
                  : seiueSummary.syncedAgoMinutes === 0
                    ? (isEn ? 'Synced just now' : '刚刚同步')
                    : seiueSummary.syncedAgoMinutes < 60
                      ? (isEn ? `Synced ${seiueSummary.syncedAgoMinutes}m ago` : `${seiueSummary.syncedAgoMinutes} 分钟前同步`)
                      : (isEn ? `Synced ${Math.floor(seiueSummary.syncedAgoMinutes / 60)}h ago` : `${Math.floor(seiueSummary.syncedAgoMinutes / 60)} 小时前同步`)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={seiueActionBusy !== null}
                onClick={() => void runSeiueQuickAction('refresh')}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-50"
              >
                <span className="material-icons-round text-sm">refresh</span>
                <span>{seiueActionBusy === 'refresh' ? (isEn ? 'Refreshing…' : '刷新中…') : (isEn ? 'Refresh' : '刷新')}</span>
              </button>
              <button
                type="button"
                disabled={seiueActionBusy !== null}
                onClick={() => void runSeiueQuickAction('timetable')}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-50"
              >
                <span className="material-icons-round text-sm">sync</span>
                <span>{seiueActionBusy === 'timetable' ? (isEn ? 'Syncing…' : '同步中…') : (isEn ? 'Sync Timetable' : '同步课表')}</span>
              </button>
              <button
                type="button"
                disabled={seiueActionBusy !== null}
                onClick={() => void runSeiueQuickAction('tasks')}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-400"
              >
                <span className="material-icons-round text-sm">playlist_add_check</span>
                <span>
                  {seiueActionBusy === 'tasks'
                    ? (isEn ? 'Importing…' : '导入中…')
                    : seiueSummary.unimportedTodoCount > 0
                      ? (isEn ? `Import (${seiueSummary.unimportedTodoCount})` : `导入作业 (${seiueSummary.unimportedTodoCount})`)
                      : (isEn ? 'Tasks Synced' : '作业已同步')}
                </span>
              </button>
              <Link
                prefetch={false}
                href="/settings?section=connections"
                className="text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                {isEn ? 'Connections & Sync →' : '连接与同步 →'}
              </Link>
            </div>
          </div>

          {seiueNotice && (
            <p className="mt-2.5 rounded-lg bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              {seiueNotice}
            </p>
          )}

          {/* 4 Live Status Tiles */}
          <div className="mt-3.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Tile 1: Live Class / Next Class Progress */}
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="flex items-center justify-between text-[10px] font-medium text-[var(--muted-foreground)]">
                <span>{seiueSummary.currentLesson ? (isEn ? 'IN CLASS NOW' : '正在上课') : (isEn ? 'SEIUE CLASS STATUS' : '今日课程进度')}</span>
                <span className="font-mono">
                  {seiueSummary.todayCompletedCount}/{seiueSummary.todayLessonCount}
                </span>
              </div>
              {seiueSummary.currentLesson ? (
                <>
                  <div className="mt-1.5 truncate text-sm font-semibold text-[var(--foreground)]">
                    {seiueSummary.currentLesson.subject}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                    <span className="truncate">
                      {seiueSummary.currentLesson.start}–{seiueSummary.currentLesson.end}
                      {seiueSummary.currentLesson.location ? ` · ${seiueSummary.currentLesson.location}` : ''}
                    </span>
                    <span className="shrink-0 font-mono font-semibold text-emerald-500">
                      {isEn ? `${seiueSummary.currentLesson.remainingMin}m left` : `剩 ${seiueSummary.currentLesson.remainingMin}m`}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--card-border)]">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                      style={{ width: `${seiueSummary.currentLesson.progressPct}%` }}
                    />
                  </div>
                </>
              ) : seiueSummary.nextLesson ? (
                <>
                  <div className="mt-1.5 truncate text-sm font-semibold text-[var(--foreground)]">
                    {isEn ? `Next: ${seiueSummary.nextLesson.subject}` : `下节：${seiueSummary.nextLesson.subject}`}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                    {seiueSummary.nextLesson.start}–{seiueSummary.nextLesson.end}
                    {seiueSummary.nextLesson.location ? ` · ${seiueSummary.nextLesson.location}` : ''}
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-sky-500">
                    {isEn ? `Starts in ${seiueSummary.nextLesson.untilMin}m` : `距上课还有 ${seiueSummary.nextLesson.untilMin} 分钟`}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1.5 text-sm font-semibold text-[var(--foreground)]">
                    {seiueSummary.todayLessonCount > 0
                      ? (isEn ? 'All classes done today' : '今日课程已全部结束')
                      : (isEn ? 'No classes today' : '今日无固定排课')}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? `${seiueSummary.weekLessonCount} classes this week` : `本周共 ${seiueSummary.weekLessonCount} 节 SEIUE 课程`}
                  </div>
                </>
              )}
            </div>

            {/* Tile 2: Assignments & Deadlines Breakdown */}
            <Link
              prefetch={false}
              href="/study/tasks"
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 transition-colors hover:border-[var(--foreground)]/25"
            >
              <div className="flex items-center justify-between text-[10px] font-medium text-[var(--muted-foreground)]">
                <span>{isEn ? 'ASSIGNMENTS & TODOS' : '作业与截止状态'}</span>
                {seiueSummary.unimportedTodoCount > 0 && (
                  <span className="text-emerald-500">{isEn ? `${seiueSummary.unimportedTodoCount} new` : `${seiueSummary.unimportedTodoCount} 待导入`}</span>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-lg font-semibold tabular-nums text-[var(--foreground)]">{seiueSummary.pendingTodoCount}</span>
                <span className="text-[11px] text-[var(--muted-foreground)]">{isEn ? 'pending items' : '项未完成'}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                {seiueSummary.overdueCount > 0 && (
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-500">
                    {isEn ? `${seiueSummary.overdueCount} overdue` : `逾期 ${seiueSummary.overdueCount}`}
                  </span>
                )}
                {seiueSummary.dueTodayCount > 0 && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-600 dark:text-amber-400">
                    {isEn ? `${seiueSummary.dueTodayCount} today` : `今日 ${seiueSummary.dueTodayCount}`}
                  </span>
                )}
                <span className="rounded bg-[var(--card)] px-1.5 py-0.5 text-[var(--muted-foreground)]">
                  {isEn ? `${seiueSummary.dueWithin3DaysCount} in 72h` : `72h 内 ${seiueSummary.dueWithin3DaysCount}`}
                </span>
              </div>
            </Link>

            {/* Tile 3: Weekly Adjustments / Room Changes */}
            <Link
              prefetch={false}
              href="/schedule"
              className={`rounded-xl border p-3.5 transition-colors ${
                seiueSummary.adjustments.length > 0
                  ? 'border-amber-500/35 bg-amber-500/[0.06]'
                  : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--foreground)]/25'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] font-medium text-[var(--muted-foreground)]">
                <span>{isEn ? 'SCHEDULE ADJUSTMENTS' : '本周调课与变动'}</span>
                {seiueSummary.adjustments.length > 0 && (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">{seiueSummary.adjustments.length}</span>
                )}
              </div>
              {seiueSummary.adjustments.length > 0 ? (
                <>
                  <div className="mt-1.5 truncate text-sm font-semibold text-amber-600 dark:text-amber-400">
                    {seiueSummary.adjustments[0].subject}
                  </div>
                  <div className="mt-1 truncate text-[11px] text-[var(--muted-foreground)]">
                    {seiueSummary.adjustments[0].date.slice(5)} {seiueSummary.adjustments[0].start} · {seiueSummary.adjustments[0].adjustment}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1.5 text-sm font-semibold text-[var(--foreground)]">
                    {isEn ? 'No changes this week' : '本周课表无调课'}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? `${seiueSummary.cachedWeeksCount} week(s) cached offline` : `本地已缓存 ${seiueSummary.cachedWeeksCount} 周快照`}
                  </div>
                </>
              )}
            </Link>

            {/* Tile 4: Upcoming School Calendar Countdown */}
            <Link
              prefetch={false}
              href="/schedule"
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 transition-colors hover:border-[var(--foreground)]/25"
            >
              <div className="flex items-center justify-between text-[10px] font-medium text-[var(--muted-foreground)]">
                <span>{isEn ? 'SCHOOL CALENDAR' : '近期校历倒计时'}</span>
                {seiueSummary.upcomingCalendar.length > 0 && (
                  <span className="font-mono text-[var(--foreground)]">
                    {seiueSummary.upcomingCalendar[0].daysUntil === 0
                      ? (isEn ? 'Today' : '今天')
                      : (isEn ? `in ${seiueSummary.upcomingCalendar[0].daysUntil}d` : `剩 ${seiueSummary.upcomingCalendar[0].daysUntil} 天`)}
                  </span>
                )}
              </div>
              {seiueSummary.upcomingCalendar.length > 0 ? (
                <>
                  <div className="mt-1.5 truncate text-sm font-semibold text-[var(--foreground)]">
                    {seiueSummary.upcomingCalendar[0].title}
                  </div>
                  <div className="mt-1 truncate text-[11px] text-[var(--muted-foreground)]">
                    {seiueSummary.upcomingCalendar[0].date}
                    {seiueSummary.upcomingCalendar[0].endDate ? ` 至 ${seiueSummary.upcomingCalendar[0].endDate}` : ''}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1.5 text-sm font-semibold text-[var(--foreground)]">
                    {isEn ? 'No upcoming events' : '近期无校历事件'}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Synced from current semester' : '已自动拉取本学期校历'}
                  </div>
                </>
              )}
            </Link>
          </div>

          {seiueSummary.urgentTodos.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {seiueSummary.urgentTodos.slice(0, 5).map((todo) => {
                const urgent = todo.diffHours !== null && todo.diffHours <= 24;
                return (
                  <Link
                    key={todo.id}
                    prefetch={false}
                    href={todo.imported ? '/study/tasks' : '/schedule'}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] transition-colors ${
                      urgent
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--foreground)]/30'
                    }`}
                  >
                    {todo.imported && <span className="text-emerald-500">✓</span>}
                    {todo.courseName && <span className="font-semibold opacity-80">[{todo.courseName}]</span>}
                    <span className="truncate">{todo.title}</span>
                    {todo.diffHours !== null && (
                      <span className="shrink-0 font-mono text-[10px] opacity-80">
                        {todo.diffHours < 0
                          ? (isEn ? 'Overdue' : '已逾期')
                          : todo.diffHours <= 24
                            ? `${Math.max(1, Math.ceil(todo.diffHours))}h`
                            : `${Math.ceil(todo.diffHours / 24)}d`}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}

          {/* 7-Day SEIUE Daily Assignment Load Strip */}
          {seiueSummary.urgentTodos.length > 0 && (
            <div className="mt-3 grid grid-cols-7 gap-1.5">
              {Array.from({ length: 7 }, (_, offset) => {
                const d = new Date();
                d.setHours(0, 0, 0, 0);
                d.setDate(d.getDate() + offset);
                const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                const dayLabel =
                  offset === 0
                    ? (isEn ? 'Today' : '今天')
                    : offset === 1
                      ? (isEn ? 'Tmrw' : '明天')
                      : `${d.getMonth() + 1}/${d.getDate()}`;
                const activeCount = seiueSummary.urgentTodos.filter((t) => {
                  if (offset === 0 && t.diffHours !== null && t.diffHours < 0) return true;
                  const dl = String(t.deadline || '').slice(0, 10);
                  return dl ? dl >= ymd : offset === 0;
                }).length;
                const dueExactCount = seiueSummary.urgentTodos.filter((t) => String(t.deadline || '').slice(0, 10) === ymd).length;
                const hot = dueExactCount >= 2 || (offset === 0 && seiueSummary.overdueCount > 0);
                return (
                  <Link
                    key={ymd}
                    prefetch={false}
                    href="/study/tasks"
                    title={`${ymd} · ${isEn ? `${activeCount} active, ${dueExactCount} due` : `${activeCount} 项进行中，${dueExactCount} 项当日截止`}`}
                    className={`flex flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition-colors ${
                      hot
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                        : dueExactCount > 0
                          ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:border-[var(--foreground)]/25'
                    }`}
                  >
                    <span className="text-[10px] font-medium">{dayLabel}</span>
                    <span className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[var(--foreground)]">{activeCount}</span>
                    <span className="text-[9px] opacity-75">
                      {dueExactCount > 0 ? (isEn ? `${dueExactCount} due` : `${dueExactCount} 截止`) : (isEn ? 'open' : '在途')}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Data-Driven Personalized Study Insights (reads user's live SQLite CUEs & timetable) */}
      {insights && insights.totalCues > 0 && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-[var(--foreground)]">
                {insights.focusTarget && insights.focusTarget.weak > 0
                  ? (isEn
                    ? `Top priority: ${insights.focusTarget.subject} (${insights.focusTarget.weak} weak · ${insights.focusTarget.due} due)`
                    : `当前优先攻克：${insights.focusTarget.subject}（${insights.focusTarget.weak} 条薄弱 · ${insights.focusTarget.due} 条到期）`)
                  : (isEn
                    ? `${insights.totalDue} CUE(s) due across ${insights.subjects.length} subject(s)`
                    : `共 ${insights.subjects.length} 门学科 · 当前到期 ${insights.totalDue} 条 · 薄弱 ${insights.totalWeak} 条`)}
              </h2>
              {insights.focusTarget?.topWeakUnits && insights.focusTarget.topWeakUnits.length > 0 && (
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  {isEn ? 'Weakest units: ' : '高频卡点单元：'}{insights.focusTarget.topWeakUnits.join(' · ')}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const topList = insights.topWeakCues
                    .slice(0, 5)
                    .map((c, idx) => `${idx + 1}. [${c.subject} / ${c.unit}] ${c.prompt}`)
                    .join('\n');
                  const q = isEn
                    ? `Drill me on my top weak CUEs right now (explain in Chinese with standard English exam terminology, then give 2 practice questions):\n${topList}`
                    : `请针对我本地错题库中最薄弱的以下 CUE 做专项突破（中文讲透并保留标准英文考纲术语，标出 Mark Scheme 得分点，最后出 2 道变式检验）：\n${topList}`;
                  router.push(`/ai?mode=chat&prompt=${encodeURIComponent(q)}`);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-3.5 py-2 text-xs font-semibold text-[var(--background)] hover:opacity-90"
              >
                <span className="material-icons-round text-sm">auto_awesome</span>
                <span>{isEn ? 'AI Drill Weak Spots' : 'AI 专项攻克薄弱项'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const subjSummary = insights.subjects
                    .slice(0, 6)
                    .map((s) => `${s.subject}(总${s.total}/到期${s.due}/薄弱${s.weak}/掌握${s.masteryRate}%)`)
                    .join('、');
                  const q = isEn
                    ? `Build a focused 18:30–22:45 evening self-study plan using my real CUE status: ${subjSummary}`
                    : `请结合我今天的真实学情数据（${subjSummary}），为我规划一份今晚 18:30–22:45 晚自习的分段高效突破排期（每段 45 分钟，明确先修哪些薄弱单元）。`;
                  router.push(`/ai?mode=chat&prompt=${encodeURIComponent(q)}`);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
              >
                <span className="material-icons-round text-sm">schedule</span>
                <span>{isEn ? 'Plan Evening Study' : '规划今晚晚自习'}</span>
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {insights.subjects.slice(0, 8).map((s) => (
              <div
                key={s.subject}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[var(--foreground)]">{s.subject}</span>
                  <span className="jy-tabular text-[11px] font-semibold text-emerald-500">{s.masteryRate}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--card-border)]">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                    style={{ width: `${Math.max(4, s.masteryRate)}%` }}
                  />
                </div>
                <div className="jy-tabular mt-2 flex items-center justify-between text-[10px] text-[var(--muted-foreground)]">
                  <span>{isEn ? `${s.total} total` : `共 ${s.total} 条`}</span>
                  <span>
                    {s.weak > 0
                      ? (isEn ? `${s.weak} weak · ${s.due} due` : `薄弱 ${s.weak} · 到期 ${s.due}`)
                      : (isEn ? `${s.due} due` : `到期 ${s.due}`)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Exam Risk Radar: Countdown × Retention × Tasks */}
      <DesktopExamRiskRadar />

      {/* Centerpiece: Today's CUE Review Overview */}
      <section className="overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] px-6 py-4">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[var(--foreground)]">{t.cueOverviewTitle}</h2>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">{t.cueOverviewDesc}</p>
          </div>
          <Link prefetch={false} href="/schedule" className="text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
            {t.cueOverviewOpen} →
          </Link>
        </div>
        <CueDashboard />
      </section>

      {/* Core Study Modules */}
      <section>
        <div className="mb-4 flex items-end justify-between">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.02em] text-[var(--foreground)]">{t.workspaceSectionTitle}</h2>
          </div>
          <span className="text-xs text-[var(--muted-foreground)]">{WORKSPACE_TOOLS.length} {t.workspaceCountSuffix}</span>
        </div>
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
          {WORKSPACE_TOOLS.map((tool) => (
            <Link
              key={tool.id}
              prefetch={false}
              href={tool.href}
              className="group flex flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--foreground)]/20"
            >
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] transition-colors group-hover:border-[var(--foreground)]/25">
                <span className="material-icons-round text-xl">{tool.icon}</span>
              </span>
              <div className="mt-4">
                <div className="text-sm font-semibold tracking-tight text-[var(--foreground)]">
                  {isEn ? tool.titleEn : tool.titleZh}
                </div>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
                  {isEn ? tool.descEn : tool.descZh}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Secondary Row: Assistant & Plugins (compact, non-dominant) */}
      <div className="jy-dashboard-bento">
        <section className="flex min-w-0 flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-[-0.02em] text-[var(--foreground)]">{t.bentoAiTitle}</h2>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">{t.bentoAiDesc}</p>
              </div>
              <Link
                prefetch={false}
                href="/settings?section=about"
                className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
              >
                {t.bentoAiSqlBtn}
              </Link>
            </div>
            <form
              onSubmit={submitAi}
              className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-1.5"
            >
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={t.bentoAiPlaceholder}
                className="h-9 min-w-0 flex-1 bg-transparent px-3 text-xs text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
              />
              <button
                type="submit"
                aria-label={t.aiChatMode}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--foreground)] text-[var(--background)]"
              >
                <span className="material-icons-round text-base">arrow_upward</span>
              </button>
            </form>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[var(--card-border)] pt-3 text-xs">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event(OPEN_GUIDE_FLOAT_EVENT))}
              className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {t.guideBtnLabel} →
            </button>
            <Link prefetch={false} href="/settings?section=data" className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
              {t.localBackupLink} →
            </Link>
          </div>
        </section>

        <section className="flex min-w-0 flex-col justify-between rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-[-0.02em] text-[var(--foreground)]">{t.bentoPluginsTitle}</h2>
                <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">{t.bentoPluginsDesc}</p>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event(OPEN_PLUGIN_LAUNCHER_EVENT))}
                className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
              >
                ⌘⇧P
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {plugins.slice(0, 3).map((plugin) => (
                <div
                  key={plugin.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2"
                >
                  <Link
                    prefetch={false}
                    href={`/plugins?open=${encodeURIComponent(plugin.id)}`}
                    className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--foreground)]"
                  >
                    {plugin.name}
                  </Link>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={plugin.enabled}
                    onClick={() => void togglePlugin(plugin)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      plugin.enabled ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/30'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                        plugin.enabled ? 'translate-x-[18px] bg-[var(--background)]' : 'translate-x-1 bg-white'
                      }`}
                    />
                  </button>
                </div>
              ))}
              {plugins.length === 0 && (
                <div className="rounded-xl border border-dashed border-[var(--card-border)] p-4 text-center text-xs text-[var(--muted-foreground)]">
                  {t.bentoPluginsEmpty}
                </div>
              )}
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-[var(--card-border)] pt-3 text-xs">
            <Link prefetch={false} href="/plugins" className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
              {t.bentoPluginsAll} →
            </Link>
            <Link prefetch={false} href="/plugins?tab=creator" className="font-medium text-[var(--foreground)] hover:underline">
              {t.bentoPluginsCreate}
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
