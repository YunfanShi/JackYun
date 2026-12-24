'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { jyConfirm } from '@/components/ui/desktop-global-feedback';
import { workspaceStorage } from '@/lib/sync/repository';
import type { LearningTask } from '@/lib/learning/schedule-control';
import type { SeiueAccountView, SeiueSnapshot } from '@/lib/integrations/seiue';
import { isSeiueCalendarEventInWeek, seiueCourseReviewKey } from '@/lib/integrations/seiue';
import { getSeiueSnapshot, withSeiueSnapshot, type SeiueSnapshotCache } from '@/lib/integrations/seiue-snapshot-cache';

type DesktopSeiueAccount = SeiueAccountView & {
  expiresAt?: string;
  expired?: boolean;
  cachedWeeks?: string[];
  schoolId?: string;
  reflectionId?: string;
};

type SeiueTodoItem = SeiueSnapshot['todos'][number];

type PrimaryTimetableMeta = {
  source: 'auto' | 'seiue-week' | 'manual' | 'schedule' | 'import' | 'preset';
  accountId?: string;
  baselineWeek?: string;
  label: string;
  locked: boolean;
  lockedAt?: string;
};

const EMPTY: SeiueSnapshot = { lessons: [], todos: [], calendar: [], syncedAt: '' };
const PREF = 'jackyun:seiue-course-review:v1';
const AUTO_SYNC_KEY = 'jackyun:seiue-auto-sync-timetable:v1';

function courseKey(subject: string) {
  return subject.trim().toLocaleLowerCase().replace(/\s+/g, ' ').slice(0, 200);
}

function readPrefs(accountId: string): Record<string, boolean> {
  try {
    const value = JSON.parse(workspaceStorage.getItem(`${PREF}:${accountId}`) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function readAutoSync(): boolean {
  try {
    return workspaceStorage.getItem(AUTO_SYNC_KEY) === '1';
  } catch {
    return false;
  }
}

function previewHelperBundle(raw: string): { ok: true; host: string; reflectionId: string; schoolId: string } | { ok: false; reason: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: '剪贴板内容不是有效的 JSON 对象' };
    }
    if (parsed.version !== 1 || parsed.role !== 'student') {
      return { ok: false, reason: '缺少 version: 1 或 role: "student" 字段' };
    }
    const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
    const reflectionId = String(parsed.reflectionId ?? '').trim();
    const schoolId = String(parsed.schoolId ?? '').trim();
    const site = typeof parsed.schoolSite === 'string' ? parsed.schoolSite.trim() : '';
    if (token.length < 16 || !reflectionId || !schoolId || !site) {
      return { ok: false, reason: '连接包字段不完整，请在 SEIUE 页面重新点击「复制连接包」' };
    }
    const host = new URL(site).hostname;
    if (!host.endsWith('.seiue.com') || host === 'api.seiue.com') {
      return { ok: false, reason: 'schoolSite 须为学校 *.seiue.com 域名' };
    }
    return { ok: true, host, reflectionId, schoolId };
  } catch {
    return { ok: false, reason: 'JSON 语法不完整，请确认已完整复制' };
  }
}

function todoDetails(todo: SeiueTodoItem) {
  return [
    todo.kind === 'assignment' ? (todo.assignmentType ?? '作业/资料') : '选课截止',
    todo.courseName,
    todo.creatorName ? `布置人：${todo.creatorName}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function getDeadlineBadge(deadline?: string, nowMs = Date.now()): { label: string; cls: string } | null {
  if (!deadline) return null;
  const m = deadline.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/);
  if (!m) return null;
  const epoch = Date.parse(`${m[1]}T${m[2] || '23:59'}:00+08:00`);
  if (!Number.isFinite(epoch)) return null;
  const diffHours = (epoch - nowMs) / 3600000;
  if (diffHours < 0) {
    const overdueDays = Math.max(1, Math.floor(Math.abs(diffHours) / 24));
    return {
      label: Math.abs(diffHours) < 24 ? '已逾期' : `已逾期 ${overdueDays} 天`,
      cls: 'border-rose-500/40 bg-rose-500/15 text-rose-500',
    };
  }
  if (diffHours <= 24) {
    const hrs = Math.max(1, Math.ceil(diffHours));
    return {
      label: diffHours <= 6 ? `剩 ${hrs} 小时` : '24h 内截止',
      cls: 'border-rose-500/40 bg-rose-500/15 text-rose-500',
    };
  }
  if (diffHours <= 48) {
    return {
      label: '明天截止',
      cls: 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400',
    };
  }
  const days = Math.ceil(diffHours / 24);
  return {
    label: `剩 ${days} 天`,
    cls: 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)]',
  };
}

function formatExpiry(expiresAt?: string, expired?: boolean): { label: string; tone: 'ok' | 'warn' | 'expired' } {
  if (expired || !expiresAt) return { label: 'Token 已过期', tone: 'expired' };
  const ms = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return { label: 'Token 已过期', tone: 'expired' };
  const hours = Math.floor(ms / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  if (hours >= 4) return { label: `有效期剩余 ${hours} 小时`, tone: 'ok' };
  if (hours >= 1) return { label: `剩余 ${hours}h ${mins}m`, tone: 'warn' };
  return { label: `即将过期 (${Math.max(1, mins)}m)`, tone: 'warn' };
}

export default function SeiueScheduleSync({
  selectedDate,
  onReviewTasks,
}: {
  selectedDate: string;
  onReviewTasks: (tasks: LearningTask[]) => void;
}) {
  const [accounts, setAccounts] = useState<DesktopSeiueAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const [snapshots, setSnapshots] = useState<SeiueSnapshotCache>({});
  const [prefsByAccount, setPrefsByAccount] = useState<Record<string, Record<string, boolean>>>({});
  const [autoSyncTimetable, setAutoSyncTimetable] = useState<boolean>(() => readAutoSync());
  const [notice, setNotice] = useState('');
  const [syncSuccess, setSyncSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncingTimetable, setSyncingTimetable] = useState(false);
  const [settingPrimary, setSettingPrimary] = useState(false);
  const [primaryTimetable, setPrimaryTimetable] = useState<PrimaryTimetableMeta | null>(null);
  const [syncingTasks, setSyncingTasks] = useState(false);
  const [importingTodoId, setImportingTodoId] = useState('');
  const [importedTodoIds, setImportedTodoIds] = useState<Set<string>>(() => new Set());
  const [usingCached, setUsingCached] = useState(false);
  const [clock, setClock] = useState(() => Date.now());

  // Scannable view filters
  const [lessonScope, setLessonScope] = useState<'day' | 'week'>('day');
  const [todoCourseFilter, setTodoCourseFilter] = useState<string>('all');

  // Connection / renewal panel state
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectMode, setConnectMode] = useState<'bundle' | 'manual'>('bundle');
  const [renewTargetId, setRenewTargetId] = useState<string>('');
  const [bundleInput, setBundleInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [schoolSiteInput, setSchoolSiteInput] = useState('https://chalk-c3.seiue.com/');
  const [reflectionIdInput, setReflectionIdInput] = useState('');
  const [schoolIdInput, setSchoolIdInput] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [excludedAlerts, setExcludedAlerts] = useState<Array<{ id: string; title: string; detail?: string; source?: string; badge?: string; excludedAt?: string }>>([]);
  const [excludedOpen, setExcludedOpen] = useState(false);
  const [excludedBusy, setExcludedBusy] = useState(false);
  const [companionBusy, setCompanionBusy] = useState(false);
  const [companionStatus, setCompanionStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [companionGuideOpen, setCompanionGuideOpen] = useState(false);
  const [companionMeta, setCompanionMeta] = useState<{ version: string; zipUrl: string }>({
    version: '2.5.2',
    zipUrl: '/downloads/jackyun-companion-v2.5.2.zip',
  });

  useEffect(() => {
    let cancelled = false;
    fetch('/downloads/companion-release.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((meta) => {
        if (cancelled || !meta || typeof meta !== 'object') return;
        const v = String(meta.version || meta.latestVersion || meta.previewVersion || '').trim();
        const zip = String(meta.zip || meta.previewZip || '').trim();
        if (v) {
          setCompanionMeta({
            version: v,
            zipUrl: zip || `/downloads/jackyun-companion-v${v}.zip`,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const ownerRef = useRef('');

  const week = useMemo(() => {
    const date = new Date(`${selectedDate}T12:00:00`);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return date.toLocaleDateString('en-CA');
  }, [selectedDate]);

  const weekEnd = useMemo(() => {
    const date = new Date(`${week}T12:00:00`);
    date.setDate(date.getDate() + 6);
    return date.toLocaleDateString('en-CA');
  }, [week]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === accountId) ?? null,
    [accounts, accountId],
  );

  const prefs = useMemo(
    () => (accountId ? prefsByAccount[accountId] ?? readPrefs(accountId) : {}),
    [accountId, prefsByAccount],
  );

  const activeSnapshot = getSeiueSnapshot(snapshots, accountId, week) ?? EMPTY;
  const bundlePreview = useMemo(() => previewHelperBundle(bundleInput), [bundleInput]);

  const enabledLessons = useMemo(
    () => activeSnapshot.lessons.filter((lesson) => prefs[courseKey(lesson.subject)]),
    [activeSnapshot.lessons, prefs],
  );

  const nextReviewBoundary = enabledLessons.reduce((next, lesson) => {
    const end = Date.parse(`${lesson.date}T${lesson.end}:00+08:00`);
    return Number.isFinite(end) && end > clock ? Math.min(next, end) : next;
  }, Number.POSITIVE_INFINITY);

  const loadExcludedAlerts = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/alerts', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data?.result?.excludedItems) ? data.result.excludedItems : [];
      setExcludedAlerts(list);
    } catch {
      // Quietly ignore
    }
  }, []);

  const restoreExcludedAlert = useCallback(async (id?: string) => {
    setExcludedBusy(true);
    try {
      const res = await fetch('/__desktop/v1/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(id ? { action: 'restore', id } : { action: 'clear-dismissed' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.result) {
        setExcludedAlerts(Array.isArray(data.result.excludedItems) ? data.result.excludedItems : []);
      }
    } finally {
      setExcludedBusy(false);
    }
  }, []);

  const loadImportedTodoIds = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/seiue?action=summary', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const ids = Array.isArray(data?.result?.importedTodoIds) ? (data.result.importedTodoIds as string[]) : [];
      setImportedTodoIds(new Set(ids));
      if (data?.result?.primaryTimetable) {
        setPrimaryTimetable(data.result.primaryTimetable as PrimaryTimetableMeta);
      }
    } catch {
      // Quietly ignore
    }
    void loadExcludedAlerts();
  }, [loadExcludedAlerts]);

  const loadAccounts = useCallback(async () => {
    const response = await fetch('/api/integrations/seiue/accounts', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法读取 SEIUE 关联。');
    const next = (data.accounts ?? []) as DesktopSeiueAccount[];
    setAccounts(next);
    setAccountId((current) => (next.some((item) => item.id === current) ? current : next[0]?.id ?? ''));
  }, []);

  const syncToTimetable = useCallback(
    async (lessonsOverride?: SeiueSnapshot['lessons']) => {
      if (!accountId) return;
      setSyncingTimetable(true);
      setSyncSuccess('');
      try {
        const res = await fetch('/__desktop/v1/seiue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync-timetable',
            accountId,
            week,
            lessons: lessonsOverride && lessonsOverride.length > 0 ? lessonsOverride : undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '同步到课表失败。');
        const count = data?.result?.importedCount ?? 0;
        const usedCacheNote = data?.result?.usedCache ? '（使用本地缓存）' : '';
        if (data?.result?.primaryTimetable) {
          setPrimaryTimetable(data.result.primaryTimetable as PrimaryTimetableMeta);
        }
        if (data?.result?.keptPrimaryLocked) {
          setSyncSuccess(`已按已锁定的主要课表刷新本周调课信息，未覆盖你的常规课表${usedCacheNote}。`);
        } else {
          setSyncSuccess(`已同步本周 ${count} 节 SEIUE 课程到灵动岛与专注中心${usedCacheNote}。`);
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : '同步到灵动岛与专注中心失败。');
      } finally {
        setSyncingTimetable(false);
      }
    },
    [accountId, week],
  );

  const handleSetPrimaryTimetable = useCallback(
    async (mode: 'seiue-week' | 'manual' | 'auto') => {
      setSettingPrimary(true);
      setNotice('');
      setSyncSuccess('');
      try {
        const body: Record<string, unknown> = {
          action: 'set-primary-timetable',
          source: mode,
          accountId: accountId || undefined,
        };
        if (mode === 'seiue-week') {
          body.week = week;
          if (activeSnapshot.lessons.length > 0) body.lessons = activeSnapshot.lessons;
        }
        const res = await fetch('/__desktop/v1/seiue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '设置主要课表失败。');
        if (data?.result?.primaryTimetable) {
          setPrimaryTimetable(data.result.primaryTimetable as PrimaryTimetableMeta);
        }
        if (mode === 'seiue-week') {
          setSyncSuccess(`已将 ${week} 这一周锁定为主要课表，并重新校验本周调课/换老师标记。`);
        } else if (mode === 'manual') {
          setSyncSuccess('已将当前专注中心课表锁定为主要课表，后续刷新 SEIUE 不会覆盖它。');
        } else {
          setSyncSuccess('已恢复「多周自动推断」主要课表，并清除过期的误报标记。');
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : '设置主要课表失败。');
      } finally {
        setSettingPrimary(false);
      }
    },
    [accountId, week, activeSnapshot.lessons],
  );

  const syncTodosToTasks = useCallback(
    async (todosToSync: SeiueTodoItem[], singleId?: string) => {
      if (!todosToSync.length) return;
      if (singleId) setImportingTodoId(singleId);
      else setSyncingTasks(true);
      setNotice('');
      setSyncSuccess('');
      try {
        const res = await fetch('/__desktop/v1/seiue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync-tasks',
            accountId,
            week,
            targetDate: selectedDate,
            todos: todosToSync,
            todoIds: singleId ? [singleId] : undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '同步待办到任务工作台失败。');
        const importedCount = Number(data?.result?.importedCount ?? 0);
        const skippedCount = Number(data?.result?.skippedCount ?? 0);
        if (Array.isArray(data?.result?.importedTodoIds)) {
          setImportedTodoIds(new Set(data.result.importedTodoIds as string[]));
        } else {
          void loadImportedTodoIds();
        }
        if (singleId) {
          setSyncSuccess(importedCount > 0 ? '已将该 SEIUE 作业导入「任务工作台」。' : '该作业已在「任务工作台」中，无需重复导入。');
        } else if (importedCount > 0) {
          setSyncSuccess(
            skippedCount > 0
              ? `已导入 ${importedCount} 项 SEIUE 待办到任务工作台（自动跳过 ${skippedCount} 项已存在）。`
              : `已将 ${importedCount} 项 SEIUE 待办同步到「任务工作台」。`,
          );
        } else {
          setSyncSuccess(`全部 ${skippedCount} 项待办均已在任务工作台中，未重复创建。`);
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : '同步待办到任务工作台失败。');
      } finally {
        setImportingTodoId('');
        setSyncingTasks(false);
      }
    },
    [accountId, week, selectedDate, loadImportedTodoIds],
  );

  const refresh = useCallback(async () => {
    if (!accountId) return;
    setBusy(true);
    setNotice('');
    setSyncSuccess('');
    setUsingCached(false);
    try {
      const response = await fetch(
        `/api/integrations/seiue/snapshot?accountId=${encodeURIComponent(accountId)}&week=${encodeURIComponent(week)}`,
        { cache: 'no-store' },
      );
      const data = await response.json();
      if (!response.ok) {
        if (data?.cachedSnapshot) {
          setSnapshots((current) => withSeiueSnapshot(current, accountId, week, data.cachedSnapshot as SeiueSnapshot));
          setUsingCached(true);
        }
        if (response.status === 401) {
          void loadAccounts().catch(() => {});
        }
        throw new Error(data.error || 'SEIUE 同步失败。');
      }
      const snap = data as SeiueSnapshot;
      setSnapshots((current) => withSeiueSnapshot(current, accountId, week, snap));
      if (readAutoSync() && snap.lessons.length > 0) {
        void syncToTimetable(snap.lessons);
      }
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'SEIUE 同步失败；该账户和所选周的上次成功数据仍会保留（若有）。',
      );
    } finally {
      setBusy(false);
    }
  }, [accountId, week, loadAccounts, syncToTimetable]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadAccounts().catch(() => {});
        void loadImportedTodoIds();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadAccounts, loadImportedTodoIds]);

  useEffect(() => {
    const changed = ownerRef.current !== accountId;
    ownerRef.current = accountId;
    queueMicrotask(() => {
      if (changed && !accountId) onReviewTasks([]);
    });
    if (accountId) {
      queueMicrotask(() => {
        void refresh();
      });
    }
  }, [accountId, refresh, onReviewTasks]);

  useEffect(() => {
    const tasks: LearningTask[] = enabledLessons
      .filter((lesson) => Date.parse(`${lesson.date}T${lesson.end}:00+08:00`) <= clock)
      .map((lesson) => ({
        key: seiueCourseReviewKey(lesson),
        title: `复习 SEIUE 课程 · ${lesson.subject}`,
        detail: `回忆本节课程要点，补全笔记并整理需要复习的内容。${lesson.description ? `\n\n课堂备注：${lesson.description}` : ''}`,
        type: 'course-review',
        date: lesson.date,
        start: lesson.end,
        durationMinutes: 20,
        subjectName: lesson.subject,
        manual: false,
      }));
    onReviewTasks(tasks);
  }, [enabledLessons, onReviewTasks, clock]);

  useEffect(() => {
    if (!Number.isFinite(nextReviewBoundary)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, nextReviewBoundary - clock));
    return () => window.clearTimeout(timer);
  }, [clock, nextReviewBoundary]);

  function toggleReview(subject: string, enabled: boolean) {
    const next = { ...prefs, [courseKey(subject)]: enabled };
    if (accountId) {
      setPrefsByAccount((current) => ({ ...current, [accountId]: next }));
      workspaceStorage.setItem(`${PREF}:${accountId}`, JSON.stringify(next));
    }
  }

  function toggleAutoSync(next: boolean) {
    setAutoSyncTimetable(next);
    workspaceStorage.setItem(AUTO_SYNC_KEY, next ? '1' : '0');
  }

  function openConnectDrawer(targetForRenew = '') {
    setRenewTargetId(targetForRenew);
    setConnectError('');
    setBundleInput('');
    setTokenInput('');
    if (targetForRenew) {
      const existing = accounts.find((a) => a.id === targetForRenew);
      setDisplayNameInput(existing?.displayName || '');
      setSchoolSiteInput(existing?.schoolSite || 'https://chalk-c3.seiue.com/');
      setReflectionIdInput(existing?.reflectionId || '');
      setSchoolIdInput(existing?.schoolId || '');
    } else {
      setDisplayNameInput('');
    }
    setConnectOpen(true);
  }

  async function submitCredentials(payload: Record<string, unknown>, targetForRenew: string) {
    setConnectBusy(true);
    setConnectError('');
    try {
      const isRenew = Boolean(targetForRenew);
      const body = isRenew ? { ...payload, accountId: targetForRenew } : payload;
      const res = await fetch('/api/integrations/seiue/accounts', {
        method: isRenew ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '连接 SEIUE 失败，请检查 Token 或连接信息。');

      const nextAccounts = (data.accounts ?? []) as DesktopSeiueAccount[];
      setAccounts(nextAccounts);
      const targetId = data.account?.id || nextAccounts[0]?.id || '';
      setAccountId(targetId);
      setConnectOpen(false);
      setBundleInput('');
      setTokenInput('');
      setNotice('');
      setSyncSuccess(isRenew ? 'SEIUE Token 已续期，正在拉取最新课表与待办…' : '已成功连接 SEIUE 账号，正在拉取本周数据…');
      if (targetId && targetId === accountId) {
        void refresh();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '连接 SEIUE 失败。';
      setConnectError(message);
      if (!connectOpen) setNotice(message);
    } finally {
      setConnectBusy(false);
    }
  }

  async function handleClipboardQuickConnect(targetForRenew = '') {
    setConnectError('');
    setNotice('');
    try {
      if (!navigator.clipboard?.readText) {
        openConnectDrawer(targetForRenew);
        setConnectError('当前环境不支持直接读取剪贴板，请按 ⌘V 粘贴到下方输入框。');
        return;
      }
      const clip = (await navigator.clipboard.readText()).trim();
      const check = previewHelperBundle(clip);
      if (!check || !check.ok) {
        openConnectDrawer(targetForRenew);
        setBundleInput(clip);
        setConnectError(
          check?.reason
            ? `剪贴板内容无效：${check.reason}。请先在 SEIUE 网页点击「复制连接包」。`
            : '剪贴板为空，请先在 SEIUE 网页点击油猴助手的「复制连接包」。',
        );
        return;
      }
      setBundleInput(clip);
      await submitCredentials(
        {
          helperBundle: clip,
          displayName: displayNameInput.trim() || undefined,
        },
        targetForRenew,
      );
    } catch {
      openConnectDrawer(targetForRenew);
      setConnectError('读取剪贴板被系统拦截，请直接按 ⌘V 粘贴到下方输入框。');
    }
  }

  async function handleConnectSubmit(e: React.FormEvent) {
    e.preventDefault();
    const payload: Record<string, unknown> =
      connectMode === 'bundle'
        ? {
            helperBundle: bundleInput.trim(),
            displayName: displayNameInput.trim() || undefined,
          }
        : {
            token: tokenInput.trim(),
            reflectionId: reflectionIdInput.trim(),
            schoolId: schoolIdInput.trim(),
            schoolSite: schoolSiteInput.trim(),
            displayName: displayNameInput.trim() || undefined,
          };
    await submitCredentials(payload, renewTargetId);
  }

  async function handleDisconnect() {
    if (!activeAccount) return;
    const confirmed = await jyConfirm({
      title: `断开「${activeAccount.displayName}」的 SEIUE 同步？`,
      description: '本地加密 Token 与缓存快照将被立即删除，课表已同步的历史记录不会丢失。',
      confirmLabel: '确认断开',
      cancelLabel: '取消',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/integrations/seiue/accounts/${encodeURIComponent(activeAccount.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '断开失败。');
      const next = (data.accounts ?? []) as DesktopSeiueAccount[];
      setAccounts(next);
      setAccountId(next[0]?.id ?? '');
      setNotice('');
      setSyncSuccess('已断开 SEIUE 账号并清除本地 Token。');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '断开连接失败。');
    } finally {
      setBusy(false);
    }
  }

  async function handlePrepareCompanionInstall() {
    setCompanionBusy(true);
    setCompanionStatus(null);
    try {
      const res = await fetch('/__desktop/v1/companion/prepare-install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'extract-and-open' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '解压插件失败');
      setCompanionGuideOpen(true);
      const ver = data.version || companionMeta.version;
      setCompanionStatus({
        ok: true,
        text: `已解压 v${ver} 并在访达打开：${data.extractedDir || `~/Downloads/JackYun-Companion-v${ver}`}`,
      });
    } catch (err) {
      setCompanionStatus({
        ok: false,
        text: err instanceof Error ? err.message : '解压 Companion 插件失败',
      });
    } finally {
      setCompanionBusy(false);
    }
  }

  async function handleOpenChromeExtensions() {
    try {
      await navigator.clipboard?.writeText('chrome://extensions');
    } catch {}
    try {
      await fetch('/__desktop/v1/companion/prepare-install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open-chrome-extensions' }),
      });
    } catch {}
    setCompanionGuideOpen(true);
    setCompanionStatus({
      ok: true,
      text: '已复制 chrome://extensions 并尝试拉起 Chrome（若浏览器未跳转，直接粘贴到地址栏回车即可）。',
    });
  }

  async function handleRequestCompanionRenew() {
    setCompanionBusy(true);
    setCompanionStatus(null);
    try {
      const res = await fetch('/__desktop/v1/seiue/request-renew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '发送续期信号失败');
      setCompanionStatus({
        ok: true,
        text: data.companionConnected
          ? '已通知浏览器中的 JackYun Companion，插件会在 1 分钟内后台静默续期并自动刷新课表。'
          : `已发出续期信号；当前尚未检测到插件心跳，请确认浏览器已加载 v${companionMeta.version} 本地互联版 Companion。`,
      });
    } catch (err) {
      setCompanionStatus({
        ok: false,
        text: err instanceof Error ? err.message : '发送续期信号失败',
      });
    } finally {
      setCompanionBusy(false);
    }
  }

  function askAiAboutTodo(todo: SeiueTodoItem) {
    const prompt = `请帮我拆解这项 SEIUE 作业/任务，给出清晰的完成步骤、预计时间分配以及容易遗漏的得分点或注意事项：`;
    const context = [
      `任务标题：${todo.title}`,
      todo.courseName ? `所属课程：${todo.courseName}` : '',
      `类型：${todo.kind === 'assignment' ? (todo.assignmentType || '课程作业') : '选课任务'}`,
      todo.deadline ? `截止时间：${todo.deadline}` : '',
      todo.creatorName ? `布置人：${todo.creatorName}` : '',
      todo.description ? `任务说明：\n${todo.description}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    window.dispatchEvent(
      new CustomEvent('jackyun-desktop-ai-ask', {
        detail: {
          prompt,
          scopeKey: `seiue-todo:${todo.id}`,
          kind: 'task',
          context,
          contextLabel: `SEIUE · ${todo.title.slice(0, 22)}`,
          autoSend: true,
          subject: todo.courseName || undefined,
        },
      }),
    );
  }

  const expiry = activeAccount ? formatExpiry(activeAccount.expiresAt, activeAccount.expired) : null;
  const allLessons = activeSnapshot.lessons;
  const dayLessons = useMemo(
    () => allLessons.filter((l) => l.date === selectedDate),
    [allLessons, selectedDate],
  );
  const visibleLessons = lessonScope === 'day' && dayLessons.length > 0 ? dayLessons : allLessons;

  const pendingTodos = useMemo(
    () =>
      activeSnapshot.todos.filter((todo) => {
        if (todo.status !== 'pending') return false;
        const deadline = todo.deadline?.slice(0, 10);
        if (!deadline) return true;
        return deadline <= weekEnd;
      }),
    [activeSnapshot.todos, weekEnd],
  );

  const todoCourses = useMemo(() => {
    const set = new Set<string>();
    for (const todo of pendingTodos) {
      if (todo.courseName) set.add(todo.courseName);
    }
    return [...set];
  }, [pendingTodos]);

  const visibleTodos = useMemo(() => {
    if (todoCourseFilter === 'all') return pendingTodos;
    return pendingTodos.filter((t) => t.courseName === todoCourseFilter);
  }, [pendingTodos, todoCourseFilter]);

  const unimportedCount = useMemo(
    () => pendingTodos.filter((t) => !importedTodoIds.has(String(t.id))).length,
    [pendingTodos, importedTodoIds],
  );

  const calendar = activeSnapshot.calendar.filter((event) => isSeiueCalendarEventInWeek(event, week, weekEnd));
  const subjects = [...new Set(activeSnapshot.lessons.map((item) => item.subject))];

  const connectForm = connectOpen && (
    <form
      onSubmit={handleConnectSubmit}
      className="mt-4 space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            {renewTargetId ? '更新 SEIUE Token' : '连接 SEIUE 学生账号（本地加密）'}
          </h3>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            仅使用只读学生接口拉取课表、待办与校历，Token 以本机 AES-256-GCM 加密保存（有效期 24 小时），绝不保存密码。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConnectOpen(false)}
          className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
        >
          关闭
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setConnectMode('bundle')}
          className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
            connectMode === 'bundle'
              ? 'bg-[var(--foreground)] text-[var(--background)]'
              : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
          }`}
        >
          一键粘贴助手 JSON（推荐）
        </button>
        <button
          type="button"
          onClick={() => setConnectMode('manual')}
          className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
            connectMode === 'manual'
              ? 'bg-[var(--foreground)] text-[var(--background)]'
              : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
          }`}
        >
          手动填写 Token 与 ID
        </button>
        <a
          href="/userscripts/seiue-connector.user.js"
          download="seiue-connector.user.js"
          className="ml-auto inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
        >
          <span aria-hidden="true" className="material-icons-round text-sm">download</span>
          <span>下载油猴助手脚本</span>
        </a>
      </div>

      {connectMode === 'bundle' ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2.5">
            <p className="text-xs text-[var(--muted-foreground)]">
              已在 SEIUE 网页点击「复制连接包」？直接点右侧按钮一步完成验证。
            </p>
            <button
              type="button"
              disabled={connectBusy}
              onClick={() => void handleClipboardQuickConnect(renewTargetId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              <span aria-hidden="true" className="material-icons-round text-sm">content_paste_go</span>
              <span>{connectBusy ? '验证中…' : '从剪贴板一键粘贴并连接'}</span>
            </button>
          </div>
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
            <strong>推荐 · JackYun Companion 插件全自动续期：</strong>在浏览器加载最新版 JackYun Companion (v{companionMeta.version}) 后，只要打开 <a href="https://chalk-c3.seiue.com/" target="_blank" rel="noopener noreferrer" className="underline">chalk-c3.seiue.com</a>，插件会自动捕获并静默同步 Token 到本机桌面端，无需手动复制。
          </div>
          <ol className="list-decimal space-y-1 pl-4 text-xs leading-5 text-[var(--muted-foreground)]">
            <li>如未使用 Companion 插件，可在浏览器安装油猴并导入右上角「油猴助手脚本」（已适配 https://chalk-c3.seiue.com/*）。</li>
            <li>打开 <a href="https://chalk-c3.seiue.com/" target="_blank" rel="noopener noreferrer" className="underline">https://chalk-c3.seiue.com/</a> 并登录，点击右下角「同步到桌面端」或「复制连接包」。</li>
            <li>若使用复制方式，点上方绿色按钮一键连接，或手动粘贴 JSON 到下方输入框。</li>
          </ol>
          <textarea
            rows={3}
            required
            value={bundleInput}
            onChange={(e) => setBundleInput(e.target.value)}
            placeholder='{"version":1,"role":"student","token":"...","reflectionId":"...","schoolId":"...","schoolSite":"https://chalk-c3.seiue.com/"}'
            className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3 font-mono text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/40"
          />
          {bundlePreview && (
            <div
              className={`rounded-xl px-3 py-1.5 text-xs ${
                bundlePreview.ok
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
              }`}
            >
              {bundlePreview.ok
                ? `✓ 已识别有效连接包 · ${bundlePreview.host} · School #${bundlePreview.schoolId} · Reflection #${bundlePreview.reflectionId}`
                : `⚠ ${bundlePreview.reason}`}
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="text-[var(--muted-foreground)]">学校 SEIUE 网址</span>
            <input
              type="url"
              required
              value={schoolSiteInput}
              onChange={(e) => setSchoolSiteInput(e.target.value)}
              placeholder="https://chalk-c3.seiue.com/"
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)]"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[var(--muted-foreground)]">显示名称（可选）</span>
            <input
              type="text"
              value={displayNameInput}
              onChange={(e) => setDisplayNameInput(e.target.value)}
              placeholder="例如：我的希悦课表"
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)]"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[var(--muted-foreground)]">Reflection ID (X-Reflection-Id)</span>
            <input
              type="text"
              required
              value={reflectionIdInput}
              onChange={(e) => setReflectionIdInput(e.target.value)}
              placeholder="从浏览器请求头或 LocalStorage 获取"
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs text-[var(--foreground)]"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[var(--muted-foreground)]">School ID (X-School-Id)</span>
            <input
              type="text"
              required
              value={schoolIdInput}
              onChange={(e) => setSchoolIdInput(e.target.value)}
              placeholder="学校编号"
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs text-[var(--foreground)]"
            />
          </label>
          <label className="space-y-1 text-xs sm:col-span-2">
            <span className="text-[var(--muted-foreground)]">Bearer Token（不含 Bearer 前缀）</span>
            <input
              type="password"
              required
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="粘贴有效的 SEIUE 访问 Token"
              className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-xs text-[var(--foreground)]"
            />
          </label>
        </div>
      )}

      {connectMode === 'bundle' && (
        <input
          type="text"
          value={displayNameInput}
          onChange={(e) => setDisplayNameInput(e.target.value)}
          placeholder="自定义显示名称（可选，如：我的 SEIUE）"
          className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)]"
        />
      )}

      {connectError && (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
          {connectError}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setConnectOpen(false)}
          className="rounded-xl border border-[var(--card-border)] px-3.5 py-2 text-xs text-[var(--muted-foreground)]"
        >
          取消
        </button>
        <button
          type="submit"
          disabled={connectBusy}
          className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
        >
          {connectBusy ? '正在验证 SEIUE 接口…' : renewTargetId ? '验证并更新 Token' : '验证并连接 SEIUE'}
        </button>
      </div>
    </form>
  );

  const companionInstallerCard = (
    <div className="mt-3 rounded-2xl border border-sky-500/30 bg-sky-500/[0.06] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--foreground)]">JackYun Companion 浏览器插件 (v{companionMeta.version} · 本地互联版)</span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              多源净网引擎 · 反拦截一键暂停 · VPN 诊断 · SEIUE 自动续期
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
            全新升级 5 套开源净网规则集（EasyList / EasyPrivacy / China / anti-AD / Cookie / 视频跳过）、反广告检测脚本与“在此网站暂停一次”弹窗兜底；完整保留 VPN 全能诊断、多网页 AI 中继、CUE 双向考官、专注拦截与 SEIUE 自动续期。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={companionBusy}
            onClick={() => void handlePrepareCompanionInstall()}
            className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <span aria-hidden="true" className="material-icons-round text-sm">folder_zip</span>
            <span>{companionBusy ? '处理中…' : '一键解压并在访达打开'}</span>
          </button>
          <button
            type="button"
            disabled={companionBusy}
            onClick={() => void handleRequestCompanionRenew()}
            className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
          >
            <span aria-hidden="true" className="material-icons-round text-sm">sync</span>
            <span>通知插件续期</span>
          </button>
          <button
            type="button"
            onClick={() => void handleOpenChromeExtensions()}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
          >
            <span aria-hidden="true" className="material-icons-round text-sm">extension</span>
            <span>打开 / 复制扩展页</span>
          </button>
          <a
            href={companionMeta.zipUrl}
            download={`jackyun-companion-v${companionMeta.version}.zip`}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <span aria-hidden="true" className="material-icons-round text-sm">download</span>
            <span>导出 ZIP (v{companionMeta.version})</span>
          </a>
          <button
            type="button"
            onClick={() => setCompanionGuideOpen((v) => !v)}
            className="rounded-xl px-2 py-1.5 text-[11px] font-medium text-sky-700 hover:underline dark:text-sky-300"
          >
            {companionGuideOpen ? '收起步骤' : '安装步骤'}
          </button>
        </div>
      </div>
      {companionStatus && (
        <p
          role="status"
          className={`mt-2 rounded-xl px-3 py-1.5 text-xs ${
            companionStatus.ok
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
          }`}
        >
          {companionStatus.text}
        </p>
      )}
      {companionGuideOpen && (
        <ol className="mt-2 list-decimal space-y-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] py-2.5 pl-7 pr-3 text-xs leading-5 text-[var(--muted-foreground)]">
          <li>点击上方 <strong>「一键解压并在访达打开」</strong>，软件会自动把最新版插件解压到 <code className="rounded bg-black/5 px-1 dark:bg-white/10">~/Downloads/JackYun-Companion-v{companionMeta.version}</code> 并弹出访达窗口。</li>
          <li>在 Chrome / Edge / Arc 地址栏输入 <code className="rounded bg-black/5 px-1 dark:bg-white/10">chrome://extensions</code>（或点上方「打开 / 复制扩展页」），开启右上角 <strong>开发者模式</strong>。</li>
          <li>点击左上角 <strong>「加载已解压的扩展程序」</strong>，选择刚刚打开的 <code className="rounded bg-black/5 px-1 dark:bg-white/10">JackYun-Companion-v{companionMeta.version}</code> 文件夹即可完成安装或覆盖升级。</li>
        </ol>
      )}
    </div>
  );

  // Empty state: compact setup card with 1-click clipboard connect
  if (!accounts.length) {
    return (
      <section aria-label="SEIUE 同步" className="mb-4 rounded-3xl border border-[var(--card-border)] bg-[var(--card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs font-semibold text-[var(--muted-foreground)]">SEIUE 希悦 · 本地同步</p>
              <span className="rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                本地加密 · 只读
              </span>
            </div>
            <h2 className="mt-1 text-base font-semibold">连接 SEIUE 同步周课表、作业待办与校历</h2>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              无需云端登录；连接后可一键同步课表到灵动岛与专注中心，并将未完成作业直接导入「任务工作台」。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={connectBusy}
              onClick={() => void handleClipboardQuickConnect('')}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              <span aria-hidden="true" className="material-icons-round text-sm">content_paste_go</span>
              <span>{connectBusy ? '连接中…' : '剪贴板一键连接'}</span>
            </button>
            <button
              type="button"
              onClick={() => openConnectDrawer()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--card-border)] px-4 text-xs font-semibold text-[var(--foreground)] hover:border-[var(--foreground)]/30"
            >
              <span aria-hidden="true" className="material-icons-round text-sm">tune</span>
              <span>{connectOpen ? '收起配置' : '配置向导'}</span>
            </button>
          </div>
        </div>
        {syncSuccess && (
          <p role="status" className="mt-3 rounded-xl bg-emerald-500/10 p-3 text-xs text-emerald-500">
            {syncSuccess}
          </p>
        )}
        {companionInstallerCard}
        {connectForm}
      </section>
    );
  }

  return (
    <section aria-label="SEIUE 同步" className="mb-4 rounded-3xl border border-[var(--card-border)] bg-[var(--card)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold text-[var(--muted-foreground)]">SEIUE 希悦 · 本地只读同步</p>
            {expiry && (
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  expiry.tone === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                    : expiry.tone === 'warn'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-500'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                }`}
              >
                {expiry.label}
              </span>
            )}
            {usingCached && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-500">
                离线缓存视图
              </span>
            )}
          </div>
          <h2 className="mt-1 text-lg font-semibold">课程、待办与校历</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="SEIUE 账户"
            value={accountId}
            onChange={(event) => setAccountId(event.target.value)}
            className="min-h-10 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs"
          >
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.displayName}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refresh()}
            className="min-h-10 rounded-full border border-[var(--card-border)] px-3 text-xs font-medium hover:border-[var(--foreground)]/30 disabled:opacity-40"
          >
            {busy ? '同步中…' : '刷新'}
          </button>
          <button
            type="button"
            disabled={syncingTimetable || busy}
            onClick={() => void syncToTimetable(activeSnapshot.lessons)}
            className="inline-flex min-h-10 items-center gap-1 rounded-full bg-[var(--foreground)] px-3.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-40"
          >
            <span aria-hidden="true" className="material-icons-round text-sm">picture_in_picture_alt</span>
            <span>{syncingTimetable ? '同步课表中…' : '同步到灵动岛与专注中心'}</span>
          </button>
          {pendingTodos.length > 0 && (
            <button
              type="button"
              disabled={syncingTasks || busy}
              onClick={() => void syncTodosToTasks(pendingTodos)}
              className="inline-flex min-h-10 items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-400"
            >
              <span aria-hidden="true" className="material-icons-round text-sm">playlist_add_check</span>
              <span>
                {syncingTasks
                  ? '导入中…'
                  : unimportedCount > 0
                    ? `一键导入任务 (${unimportedCount})`
                    : '待办已全部同步'}
              </span>
            </button>
          )}
          {expiry && expiry.tone !== 'ok' ? (
            <button
              type="button"
              disabled={connectBusy}
              onClick={() => void handleClipboardQuickConnect(accountId)}
              className="inline-flex min-h-10 items-center gap-1 rounded-full bg-amber-500 px-3.5 text-xs font-semibold text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              <span aria-hidden="true" className="material-icons-round text-sm">content_paste_go</span>
              <span>剪贴板一键续期</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openConnectDrawer(accountId)}
              className="min-h-10 rounded-full border border-[var(--card-border)] px-3 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              更新 Token
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDisconnect()}
            className="min-h-10 rounded-full border border-[var(--card-border)] px-3 text-xs text-[var(--muted-foreground)] hover:text-rose-500"
          >
            断开
          </button>
        </div>
      </div>

      {companionInstallerCard}

      {connectForm}

      {notice && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <span>{notice}</span>
          {expiry?.tone === 'expired' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={connectBusy}
                onClick={() => void handleClipboardQuickConnect(accountId)}
                className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950"
              >
                剪贴板一键续期
              </button>
              <button
                type="button"
                onClick={() => openConnectDrawer(accountId)}
                className="rounded-lg border border-amber-500/40 px-2.5 py-1 text-[11px] font-semibold"
              >
                手动更新
              </button>
            </div>
          )}
        </div>
      )}

      {syncSuccess && (
        <p role="status" className="mt-3 rounded-xl bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400">
          {syncSuccess}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-4 rounded-2xl bg-[var(--background)] px-3.5 py-2.5 text-xs">
        <label className="flex cursor-pointer items-center gap-2 text-[var(--foreground)]">
          <input
            type="checkbox"
            checked={autoSyncTimetable}
            onChange={(e) => toggleAutoSync(e.target.checked)}
            className="h-4 w-4 accent-[var(--brand)]"
          />
          <span>每次刷新 SEIUE 时自动更新灵动岛与专注中心课表</span>
        </label>
        <button
          type="button"
          onClick={() => openConnectDrawer()}
          className="ml-auto text-[11px] text-[var(--muted-foreground)] underline-offset-2 hover:text-[var(--foreground)] hover:underline"
        >
          + 添加另一个 SEIUE 账号
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[var(--foreground)]">主要课表（基准）</span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              primaryTimetable?.locked
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400'
            }`}
          >
            {primaryTimetable?.locked ? '已锁定' : '自动多周推断'}
          </span>
          <span className="text-[11px] text-[var(--muted-foreground)]">
            {primaryTimetable?.label || '自动推断（多周多数票，避免代课周误报换老师）'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={settingPrimary || busy || activeSnapshot.lessons.length === 0}
            onClick={() => void handleSetPrimaryTimetable('seiue-week')}
            className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-600 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-400"
          >
            {settingPrimary ? '保存中…' : `将所选周 (${week}) 设为主要课表`}
          </button>
          <button
            type="button"
            disabled={settingPrimary || busy}
            onClick={() => void handleSetPrimaryTimetable('manual')}
            className="rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-40"
          >
            锁定当前课表
          </button>
          {primaryTimetable?.locked && (
            <button
              type="button"
              disabled={settingPrimary || busy}
              onClick={() => void handleSetPrimaryTimetable('auto')}
              className="rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-40"
            >
              恢复自动推断
            </button>
          )}
        </div>
      </div>

      {subjects.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
          {(() => {
            const doneToday = dayLessons.filter((l) => {
              const endMs = Date.parse(`${l.date}T${l.end}:00+08:00`);
              return Number.isFinite(endMs) && clock >= endMs;
            }).length;
            const liveNow = dayLessons.find((l) => {
              const s = Date.parse(`${l.date}T${l.start}:00+08:00`);
              const e = Date.parse(`${l.date}T${l.end}:00+08:00`);
              return Number.isFinite(s) && Number.isFinite(e) && clock >= s && clock < e;
            });
            const adjCount = allLessons.filter((l) => Boolean(l.adjustment)).length;
            return (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[var(--foreground)]">
                  <span className={`h-1.5 w-1.5 rounded-full ${liveNow ? 'animate-pulse bg-emerald-500' : 'bg-zinc-400'}`} />
                  <span>
                    {liveNow
                      ? `正在上课：${liveNow.subject} (${liveNow.start}–${liveNow.end})`
                      : dayLessons.length > 0
                        ? `当日进度：已结束 ${doneToday}/${dayLessons.length} 节`
                        : `本周共 ${allLessons.length} 节课`}
                  </span>
                </span>
                <span className="rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[var(--muted-foreground)]">
                  待办 {pendingTodos.length} 项{unimportedCount > 0 ? ` · 未导入 ${unimportedCount} 项` : ' · 已全部同步'}
                </span>
                {adjCount > 0 && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-medium text-amber-600 dark:text-amber-400">
                    本周 {adjCount} 节调课变动
                  </span>
                )}
                {calendar.length > 0 && (
                  <span className="rounded-full border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[var(--muted-foreground)]">
                    本周校历：{calendar[0].title}
                  </span>
                )}
              </>
            );
          })()}
        </div>
      )}

      {subjects.length > 0 && (
        <details className="mt-3 rounded-2xl bg-[var(--background)] p-3">
          <summary className="min-h-9 cursor-pointer text-sm font-medium">课后复习设置（默认关闭）</summary>
          <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {subjects.map((subject) => (
              <label key={subject} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-xs hover:bg-[var(--card)]">
                <input
                  type="checkbox"
                  checked={Boolean(prefs[courseKey(subject)])}
                  onChange={(event) => toggleReview(subject, event.target.checked)}
                  className="h-4 w-4 accent-[var(--brand)]"
                />
                <span className="truncate">课后复习 · {subject}</span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs leading-5 text-[var(--muted-foreground)]">
            开启后，课程结束时会按单次课程 ID 创建一项 JackYun 学习任务；设置仅保存在本机，不包含 Token。
          </p>
        </details>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* Column 1: Lessons with Today vs Week Toggle */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {lessonScope === 'day' && dayLessons.length > 0
                ? `当日课程（${dayLessons.length}）`
                : `所选周课程（${allLessons.length}）`}
            </h3>
            {allLessons.length > 0 && dayLessons.length > 0 && dayLessons.length < allLessons.length && (
              <div className="inline-flex rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setLessonScope('day')}
                  className={`rounded-md px-2 py-0.5 font-medium ${
                    lessonScope === 'day' ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  仅看所选日 ({dayLessons.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLessonScope('week')}
                  className={`rounded-md px-2 py-0.5 font-medium ${
                    lessonScope === 'week' ? 'bg-[var(--card)] text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  全周 ({allLessons.length})
                </button>
              </div>
            )}
          </div>
          {visibleLessons.length ? (
            <ul className="mt-2 max-h-[420px] divide-y divide-[var(--card-border)] overflow-y-auto pr-1">
              {visibleLessons.map((lesson) => {
                const startMs = Date.parse(`${lesson.date}T${lesson.start}:00+08:00`);
                const endMs = Date.parse(`${lesson.date}T${lesson.end}:00+08:00`);
                const isLive = Number.isFinite(startMs) && Number.isFinite(endMs) && clock >= startMs && clock <= endMs;
                return (
                  <li
                    key={lesson.id}
                    className={`py-2.5 text-sm ${
                      isLive
                        ? 'rounded-xl bg-emerald-500/10 px-2.5'
                        : lesson.date === selectedDate
                          ? 'rounded-xl bg-[var(--background)] px-2.5'
                          : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <strong className="text-xs sm:text-sm">
                        {lessonScope === 'week' ? `${lesson.date.slice(5)} · ` : ''}
                        {lesson.subject}
                      </strong>
                      {isLive && (
                        <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-950">
                          进行中
                        </span>
                      )}
                      {lesson.adjustment && (
                        <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          调课 · {lesson.adjustment}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {lesson.start}–{lesson.end}
                      {lesson.location ? ` · ${lesson.location}` : ''}
                      {lesson.teacher ? ` · ${lesson.teacher}` : ''}
                    </p>
                    {lesson.description && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-[var(--muted-foreground)]">课堂备注</summary>
                        <p className="mt-1 whitespace-pre-wrap text-[var(--foreground)]">{lesson.description}</p>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">所选周没有课程。</p>
          )}
        </div>

        {/* Column 2: Todos with Urgency Countdowns, Course Filter, Task Import & AI Ask */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">未完成作业 / 选课截止（{visibleTodos.length}）</h3>
          </div>
          {todoCourses.length >= 2 && (
            <div className="mt-2 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setTodoCourseFilter('all')}
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  todoCourseFilter === 'all'
                    ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                    : 'border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                全部 ({pendingTodos.length})
              </button>
              {todoCourses.map((course) => (
                <button
                  key={course}
                  type="button"
                  onClick={() => setTodoCourseFilter(course)}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    todoCourseFilter === course
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--card-border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {course}
                </button>
              ))}
            </div>
          )}
          {visibleTodos.length ? (
            <ul className="mt-2 max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {visibleTodos.map((todo) => {
                const badge = getDeadlineBadge(todo.deadline, clock);
                const isImported = importedTodoIds.has(String(todo.id));
                return (
                  <li key={todo.id} className="rounded-xl border border-[var(--card-border)]/70 bg-[var(--background)] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium leading-snug">{todo.title}</p>
                      {badge && (
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {todoDetails(todo)}
                      {todo.deadline ? ` · 截止 ${todo.deadline}` : ''}
                    </p>
                    {todo.description && (
                      <details className="mt-1.5 text-xs">
                        <summary className="cursor-pointer text-[var(--muted-foreground)]">任务说明</summary>
                        <p className="mt-1 whitespace-pre-wrap">{todo.description}</p>
                      </details>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isImported || importingTodoId === todo.id || syncingTasks}
                        onClick={() => void syncTodosToTasks([todo], todo.id)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          isImported
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                            : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)] hover:border-emerald-500/50 hover:text-emerald-500'
                        }`}
                      >
                        <span aria-hidden="true" className="material-icons-round text-[13px]">
                          {isImported ? 'check_circle' : 'add_task'}
                        </span>
                        <span>
                          {importingTodoId === todo.id ? '导入中…' : isImported ? '已导入任务' : '导入任务'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => askAiAboutTodo(todo)}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                      >
                        <span aria-hidden="true" className="material-icons-round text-[13px]">auto_awesome</span>
                        <span>问 AI</span>
                      </button>
                      <a
                        href={activeAccount?.schoolSite ?? 'https://chalk-c3.seiue.com/'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-auto inline-flex items-center gap-0.5 rounded-full border border-[var(--card-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      >
                        <span>前往 SEIUE</span>
                        <span aria-hidden="true" className="material-icons-round text-[12px]">open_in_new</span>
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">所选周没有未完成事项。</p>
          )}
        </div>

        {/* Column 3: School Calendar Events */}
        <div>
          <h3 className="text-sm font-semibold">校历事件（{calendar.length}）</h3>
          {calendar.length ? (
            <ul className="mt-2 max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {calendar.map((event) => (
                <li key={event.id} className="rounded-xl border border-[var(--card-border)]/70 bg-[var(--background)] p-3">
                  <p className="text-sm font-medium">{event.title}</p>
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                    {event.date}
                    {event.endDate ? ` 至 ${event.endDate}` : ''}
                  </p>
                  {event.description && <p className="mt-1 whitespace-pre-wrap text-xs">{event.description}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">所选日期没有校历事件。</p>
          )}
        </div>
      </div>

      {excludedAlerts.length > 0 && (
        <div className="mt-4 rounded-xl border border-[var(--card-border)]/80 bg-[var(--background)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setExcludedOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]"
            >
              <span aria-hidden="true" className="material-icons-round text-[15px] text-[var(--muted-foreground)]">
                {excludedOpen ? 'expand_less' : 'expand_more'}
              </span>
              <span>已永久排除的灵动岛提醒（{excludedAlerts.length}）</span>
            </button>
            <button
              type="button"
              disabled={excludedBusy}
              onClick={() => void restoreExcludedAlert()}
              className="rounded-full border border-[var(--card-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
            >
              全部恢复
            </button>
          </div>
          {excludedOpen && (
            <ul className="mt-2.5 space-y-1.5">
              {excludedAlerts.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--card-border)]/60 bg-[var(--card)] px-2.5 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[var(--foreground)]">
                      {item.title}
                    </p>
                    <p className="truncate text-[11px] text-[var(--muted-foreground)]">
                      {[item.source, item.badge, item.detail].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={excludedBusy}
                    onClick={() => void restoreExcludedAlert(item.id)}
                    className="shrink-0 rounded-full border border-[var(--card-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--background)] disabled:opacity-50"
                  >
                    恢复
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="mt-4 text-xs text-[var(--muted-foreground)]">
        {activeSnapshot.syncedAt
          ? `最近成功同步 ${new Date(activeSnapshot.syncedAt).toLocaleString('zh-CN')}`
          : '尚未成功同步'}{' '}
        · 不代提交，不更改源端完成状态。
      </p>
    </section>
  );
}
