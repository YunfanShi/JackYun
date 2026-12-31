'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { useLanguage } from '@/components/language-provider';
import { jyProgress, jyToast } from '@/components/ui/desktop-global-feedback';

interface LanClientInfo {
  isLanClient: boolean;
  hostName: string;
  version: string;
  port: number;
  device: string;
  ip: string;
  clientCount: number;
}

const PRIMARY_TABS = [
  { href: '/dashboard', icon: 'home', zh: '首页', en: 'Home' },
  { href: '/study/tasks', icon: 'task_alt', zh: '任务', en: 'Tasks' },
  { href: '/schedule', icon: 'calendar_month', zh: '日程', en: 'Schedule' },
  { href: '/ai', icon: 'auto_awesome', zh: 'AI', en: 'AI' },
];

const HUB_SHORTCUTS = [
  { href: '/m', icon: 'smartphone', zh: '手机极速版', en: 'Mobile' },
  { href: '/review', icon: 'style', zh: '错题复习', en: 'CUE' },
  { href: '/practice-timer?mode=exam-board', icon: 'hourglass_bottom', zh: '考场看板', en: 'Exam Board' },
  { href: '/music', icon: 'music_note', zh: '音乐工作室', en: 'Music' },
  { href: '/focus', icon: 'shield', zh: '专注守护', en: 'Focus' },
  { href: '/notes', icon: 'description', zh: '学习笔记', en: 'Notes' },
  { href: '/pomodoro', icon: 'timer', zh: '番茄钟', en: 'Pomodoro' },
  { href: '/mock-portal', icon: 'quiz', zh: '模考刷题', en: 'Mock' },
  { href: '/quiz', icon: 'psychology', zh: '智能刷题', en: 'Quiz' },
  { href: '/answer-sheet', icon: 'fact_check', zh: '答题卡', en: 'Sheet' },
  { href: '/study/inbox', icon: 'inbox', zh: '收集箱', en: 'Inbox' },
  { href: '/examcountdown', icon: 'event', zh: '考试倒计时', en: 'Exams' },
  { href: '/plugins', icon: 'extension', zh: '插件中心', en: 'Plugins' },
  { href: '/tools', icon: 'build', zh: '工具箱', en: 'Tools' },
  { href: '/study', icon: 'school', zh: '学习计划', en: 'Study' },
  { href: '/vocab', icon: 'menu_book', zh: '词汇宝库', en: 'Vocab' },
  { href: '/settings', icon: 'settings', zh: '系统设置', en: 'Settings' },
];

function localTodayYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function DesktopLanMobileDock() {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const [mounted, setMounted] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [lanInfo, setLanInfo] = useState<LanClientInfo | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [fileUploadBusy, setFileUploadBusy] = useState(false);
  const [scannerOnline, setScannerOnline] = useState<{ active: boolean; sessionTitle: string; pageCount: number }>({
    active: false,
    sessionTitle: 'A4试卷扫描',
    pageCount: 0,
  });
  const [scanBannerOpen, setScanBannerOpen] = useState(false);
  const [scannerSentCount, setScannerSentCount] = useState(0);
  const [scannerUploadBusy, setScannerUploadBusy] = useState(false);
  const macFileInputRef = useRef<HTMLInputElement | null>(null);
  const scannerCameraRef = useRef<HTMLInputElement | null>(null);
  const scannerGalleryRef = useRef<HTMLInputElement | null>(null);
  const scannerBusyRef = useRef(false);
  const [scannerPendingFiles, setScannerPendingFiles] = useState<File[]>([]);
  const [hasDocumentStudio, setHasDocumentStudio] = useState(false);
  const [hasNativeOffline, setHasNativeOffline] = useState(false);
  useEffect(() => {
    setHasDocumentStudio(typeof (window as Window & { JackYunAndroid?: { openDocumentStudio?: () => void } })
      .JackYunAndroid?.openDocumentStudio === 'function');
    setHasNativeOffline(typeof (window as Window & { JackYunAndroid?: { openOfflineWorkspace?: () => void } }).JackYunAndroid?.openOfflineWorkspace === 'function');
  }, []);

  // Quick Task Add (writes directly to Mac SQLite)
  const [quickTaskText, setQuickTaskText] = useState('');
  const [taskBusy, setTaskBusy] = useState(false);

  // Quick Photo / Camera Capture -> Mac CUE / Inbox
  const [captureSubject, setCaptureSubject] = useState('');
  const [captureNote, setCaptureNote] = useState('');
  const [captureBusy, setCaptureBusy] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Browser-only offline pack. Android's private native cache is accessed in its separate local workspace.
  interface OfflineCueItem {
    id: string;
    subjectName: string;
    unit: string;
    prompt: string;
    subtitle?: string;
    answer: string;
    markingPoints: string[];
    dueDate: string;
    rating: number;
  }
  interface OfflineTaskItem {
    id: string;
    title: string;
    subject: string;
    status: string;
    priority: string;
    dueDate: string;
    updatedAt?: string;
  }
  interface OfflinePack {
    packedAt: string;
    hostId?: string;
    cues: OfflineCueItem[];
    tasks: OfflineTaskItem[];
    totalCues?: number;
    cachedCues?: number;
    cuesOmitted?: number;
    totalKnown?: boolean;
  }
  interface OfflineOutbox {
    cueReviews: Array<{ opId: string; cueId: string; grade: number; reviewedAt: string; seq?: number }>;
    taskUpdates: Array<{ opId: string; taskId: string; done: boolean; baseUpdatedAt?: string; updatedAt: string; force?: boolean }>;
    createdTasks: Array<{ opId: string; title: string; date: string; priorityTier: string; durationMinutes: number }>;
  }
  interface SyncConflictItem {
    kind?: string;
    opId?: string;
    taskId?: string;
    title?: string;
    localStatus?: string;
    remoteStatus?: string;
    localUpdatedAt?: string;
    remoteUpdatedAt?: string;
    reason?: string;
  }
  interface SyncSummary {
    applied: number;
    pending: number;
    conflicts: SyncConflictItem[];
    rejected: Array<{ kind?: string; opId?: string; code?: string }>;
  }
  const OFFLINE_IDB_NAME = 'jackyun_offline_takeaway_v2';
  const OFFLINE_IDB_STORE = 'kv';
  const OFFLINE_PACK_KEY = 'jackyun_offline_takeaway_v1';
  const OFFLINE_OUTBOX_KEY = 'jackyun_offline_outbox_v1';

  const idbGet = useCallback(<T,>(key: string): Promise<T | null> => {
    return new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') return resolve(null);
        const req = indexedDB.open(OFFLINE_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(OFFLINE_IDB_STORE)) db.createObjectStore(OFFLINE_IDB_STORE);
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(OFFLINE_IDB_STORE, 'readonly');
          const getReq = tx.objectStore(OFFLINE_IDB_STORE).get(key);
          getReq.onsuccess = () => resolve((getReq.result as T) ?? null);
          getReq.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }, []);

  const idbSet = useCallback((key: string, val: unknown): Promise<void> => {
    return new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') return resolve();
        const req = indexedDB.open(OFFLINE_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(OFFLINE_IDB_STORE)) db.createObjectStore(OFFLINE_IDB_STORE);
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(OFFLINE_IDB_STORE, 'readwrite');
          tx.objectStore(OFFLINE_IDB_STORE).put(val, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }, []);

  const readOutbox = useCallback(async (): Promise<OfflineOutbox> => {
    const empty: OfflineOutbox = { cueReviews: [], taskUpdates: [], createdTasks: [] };
    const fromIdb = await idbGet<Partial<OfflineOutbox>>(OFFLINE_OUTBOX_KEY);
    if (fromIdb) {
      return {
        cueReviews: Array.isArray(fromIdb.cueReviews) ? fromIdb.cueReviews : [],
        taskUpdates: Array.isArray(fromIdb.taskUpdates) ? fromIdb.taskUpdates : [],
        createdTasks: Array.isArray(fromIdb.createdTasks) ? fromIdb.createdTasks : [],
      };
    }
    try {
      const raw = window.localStorage.getItem(OFFLINE_OUTBOX_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<OfflineOutbox>;
        return {
          cueReviews: Array.isArray(p.cueReviews) ? p.cueReviews : [],
          taskUpdates: Array.isArray(p.taskUpdates) ? p.taskUpdates : [],
          createdTasks: Array.isArray(p.createdTasks) ? p.createdTasks : [],
        };
      }
    } catch {}
    return empty;
  }, [idbGet]);

  const writeOutbox = useCallback(async (next: OfflineOutbox) => {
    await idbSet(OFFLINE_OUTBOX_KEY, next);
    try { window.localStorage.setItem(OFFLINE_OUTBOX_KEY, JSON.stringify(next)); } catch {}
    setOfflinePendingCount(next.cueReviews.length + next.taskUpdates.length + next.createdTasks.length);
  }, [idbSet]);

  const [offlinePack, setOfflinePack] = useState<OfflinePack | null>(null);
  const [offlinePendingCount, setOfflinePendingCount] = useState<number>(0);
  const [offlineSyncBusy, setOfflineSyncBusy] = useState(false);
  const [syncSummary, setSyncSummary] = useState<SyncSummary | null>(null);
  const [offlineRunnerOpen, setOfflineRunnerOpen] = useState(false);
  const [offlineRunnerTab, setOfflineRunnerTab] = useState<'cue' | 'tasks'>('cue');
  const [offlineCardIdx, setOfflineCardIdx] = useState(0);
  const [offlineFlipped, setOfflineFlipped] = useState(false);

  // Hydrate offline pack & outbox count from IndexedDB / Android native storage on mount
  useEffect(() => {
    void (async () => {
      const fromIdb = await idbGet<OfflinePack>(OFFLINE_PACK_KEY);
      if (fromIdb && Array.isArray(fromIdb.cues)) {
        setOfflinePack(fromIdb);
      } else {
        try {
          const raw = window.localStorage.getItem(OFFLINE_PACK_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as OfflinePack;
            setOfflinePack(parsed);
            await idbSet(OFFLINE_PACK_KEY, parsed);
          }
        } catch {}
      }
      const ob = await readOutbox();
      setOfflinePendingCount(ob.cueReviews.length + ob.taskUpdates.length + ob.createdTasks.length);
    })();
  }, [idbGet, idbSet, readOutbox]);

  const syncOfflineTakeawayPack = useCallback(async (silent = false) => {
    setOfflineSyncBusy(true);
    try {
      const pull = async () => {
        const res = await fetch('/__desktop/v1/offline-pack', { cache: 'no-store' });
        if (!res.ok) throw new Error('无法连接 Mac 主机');
        const data = await res.json();
        if (!data?.ok || !Array.isArray(data.cues) || !Array.isArray(data.tasks)) throw new Error('无效离线包');
        const cachedCues = Number.isFinite(Number(data.cachedCues)) ? Number(data.cachedCues) : data.cues.length;
        const totalCues = Number.isFinite(Number(data.totalCues))
          ? Number(data.totalCues)
          : cachedCues + Number(data.cuesOmitted || 0);
        const cuesOmitted = Number.isFinite(Number(data.cuesOmitted))
          ? Number(data.cuesOmitted)
          : Math.max(0, totalCues - cachedCues);
        return {
          packedAt: String(data.packedAt || new Date().toISOString()),
          hostId: String(data.hostId || ''),
          cues: data.cues,
          tasks: data.tasks,
          totalCues,
          cachedCues,
          cuesOmitted,
          totalKnown: data.totalKnown !== false,
        } as OfflinePack;
      };
      const oldPack = await idbGet<OfflinePack>(OFFLINE_PACK_KEY);
      const snapshot = await readOutbox();
      const count = snapshot.cueReviews.length + snapshot.taskUpdates.length + snapshot.createdTasks.length;
      let pack = await pull();
      if (count && oldPack?.hostId && oldPack.hostId !== pack.hostId) throw new Error('离线记录属于原 Mac，请连接原主机');
      let acknowledged: Record<string, string[]> = {};
      let flushed = 0;
      let conflicts: SyncConflictItem[] = [];
      let rejected: Array<{ kind?: string; opId?: string; code?: string }> = [];
      if (count) {
        const hostId = pack.hostId;
        const pushRes = await fetch('/__desktop/v1/offline-pack/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snapshot, ...(hostId ? { hostId } : {}) }),
        });
        if (!pushRes.ok) throw new Error('回传失败，保留离线记录');
        const result = await pushRes.json();
        if (!result?.ok) throw new Error('Mac 未确认回传');
        flushed = Number(result.appliedCues || 0) + Number(result.appliedTasks || 0) + Number(result.createdTasksCount || 0);
        acknowledged = result.acknowledged || {};
        conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
        rejected = Array.isArray(result.rejected) ? result.rejected : [];
        if (!result.acknowledged && !result.skipped && flushed === count && conflicts.length === 0 && rejected.length === 0) {
          acknowledged = {
            reviews: snapshot.cueReviews.map((x) => x.opId),
            taskUpdates: snapshot.taskUpdates.map((x) => x.opId),
            newTasks: snapshot.createdTasks.map((x) => x.opId),
          };
        }
        pack = await pull();
        if (hostId !== pack.hostId) throw new Error('Mac 主机在同步时更换');
      }
      await idbSet(OFFLINE_PACK_KEY, pack);
      try { window.localStorage.setItem(OFFLINE_PACK_KEY, JSON.stringify(pack)); } catch {}
      const persisted = await idbGet<OfflinePack>(OFFLINE_PACK_KEY);
      let saved = persisted?.packedAt === pack.packedAt;
      try { saved ||= JSON.parse(window.localStorage.getItem(OFFLINE_PACK_KEY) || '{}').packedAt === pack.packedAt; } catch {}
      if (!saved) throw new Error('缓存保存失败，离线记录保留');
      setOfflinePack(pack);
      let remainingPending = 0;
      if (count) {
        const current = await readOutbox();
        const keep = <T extends { opId: string }>(rows: T[], before: T[], ids: string[] | undefined) =>
          rows.filter(
            (row) =>
              !ids?.includes(row.opId) ||
              JSON.stringify(before.find((x) => x.opId === row.opId)) !== JSON.stringify(row),
          );
        const nextOutbox: OfflineOutbox = {
          cueReviews: keep(current.cueReviews, snapshot.cueReviews, acknowledged.reviews),
          taskUpdates: keep(current.taskUpdates, snapshot.taskUpdates, acknowledged.taskUpdates),
          createdTasks: keep(current.createdTasks, snapshot.createdTasks, acknowledged.newTasks),
        };
        await writeOutbox(nextOutbox);
        remainingPending = nextOutbox.cueReviews.length + nextOutbox.taskUpdates.length + nextOutbox.createdTasks.length;
      } else {
        const current = await readOutbox();
        remainingPending = current.cueReviews.length + current.taskUpdates.length + current.createdTasks.length;
      }
      setSyncSummary({ applied: flushed, pending: remainingPending, conflicts, rejected });
      const cachedCount = pack.cachedCues ?? pack.cues.length;
      const totalCount = pack.totalCues ?? (cachedCount + (pack.cuesOmitted ?? 0));
      const omittedCount = pack.cuesOmitted ?? Math.max(0, totalCount - cachedCount);
      if (conflicts.length > 0 || rejected.length > 0) {
        jyToast(
          '离线同步存在冲突或未确认项',
          `已应用 ${flushed} · 待处理 ${remainingPending} · 冲突 ${conflicts.length} · 拒绝 ${rejected.length}`,
        );
      } else if (!silent) {
        jyToast(
          flushed ? '离线进度已回传并更新' : '浏览器离线复习包已就绪',
          `已确认 ${flushed} 条 · 已缓存 ${cachedCount} / 总计 ${totalCount} 张 CUE（未缓存 ${omittedCount} 张）`,
        );
      }
    } catch (err) {
      if (!silent) jyToast('离线同步失败', err instanceof Error ? err.message : '当前可能未连 Mac');
    } finally {
      setOfflineSyncBusy(false);
    }
  }, [idbGet, idbSet, readOutbox, writeOutbox]);

  const resolveConflictUseLocal = useCallback(async (conflict: SyncConflictItem) => {
    if (!conflict.taskId) return;
    setOfflineSyncBusy(true);
    try {
      const current = await readOutbox();
      const matched = current.taskUpdates.find(
        (u) => (conflict.opId && u.opId === conflict.opId) || u.taskId === conflict.taskId,
      );
      const opId = matched?.opId || conflict.opId || `task-force-${conflict.taskId}-${Date.now().toString(36)}`;
      const done = matched ? matched.done : conflict.localStatus === 'done';
      const pushRes = await fetch('/__desktop/v1/offline-pack/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(offlinePack?.hostId ? { hostId: offlinePack.hostId } : {}),
          taskUpdates: [
            {
              opId,
              taskId: conflict.taskId,
              done,
              status: done ? 'done' : 'todo',
              baseUpdatedAt: matched?.baseUpdatedAt || '',
              updatedAt: matched?.updatedAt || new Date().toISOString(),
              force: true,
            },
          ],
        }),
      });
      if (!pushRes.ok) throw new Error('覆盖请求失败');
      const result = await pushRes.json();
      if (!result?.ok) throw new Error('Mac 未确认覆盖');
      const nextOutbox: OfflineOutbox = {
        ...current,
        taskUpdates: current.taskUpdates.filter(
          (u) => u.opId !== opId && u.taskId !== conflict.taskId,
        ),
      };
      await writeOutbox(nextOutbox);
      const remainingPending =
        nextOutbox.cueReviews.length + nextOutbox.taskUpdates.length + nextOutbox.createdTasks.length;
      setSyncSummary((prev) =>
        prev
          ? {
              ...prev,
              applied: prev.applied + Number(result.appliedTasks || 0),
              pending: remainingPending,
              conflicts: prev.conflicts.filter((c) => c !== conflict),
            }
          : null,
      );
      jyToast('已采用本机修改', conflict.title || conflict.taskId);
      await syncOfflineTakeawayPack(true);
    } catch (err) {
      jyToast('冲突处理失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setOfflineSyncBusy(false);
    }
  }, [offlinePack?.hostId, readOutbox, writeOutbox, syncOfflineTakeawayPack]);

  const resolveConflictKeepMac = useCallback(async (conflict: SyncConflictItem) => {
    const current = await readOutbox();
    const nextOutbox: OfflineOutbox = {
      ...current,
      taskUpdates: current.taskUpdates.filter(
        (u) =>
          !(
            (conflict.opId && u.opId === conflict.opId) ||
            (conflict.taskId && u.taskId === conflict.taskId)
          ),
      ),
    };
    await writeOutbox(nextOutbox);
    const remainingPending =
      nextOutbox.cueReviews.length + nextOutbox.taskUpdates.length + nextOutbox.createdTasks.length;
    setSyncSummary((prev) =>
      prev
        ? {
            ...prev,
            pending: remainingPending,
            conflicts: prev.conflicts.filter((c) => c !== conflict),
          }
        : null,
    );
    jyToast('已保留 Mac 版本', conflict.title || conflict.taskId || '');
  }, [readOutbox, writeOutbox]);

  const gradeOfflineCue = useCallback((cueId: string, grade: number) => {
    void (async () => {
      const outbox = await readOutbox();
      const maxSeq = outbox.cueReviews.reduce((m, r) => Math.max(m, Number(r.seq || 0)), 0);
      const opId = `cue-${cueId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const nextReviews = [
        ...outbox.cueReviews,
        { opId, cueId, grade, reviewedAt: new Date().toISOString(), seq: maxSeq + 1 },
      ];
      await writeOutbox({ ...outbox, cueReviews: nextReviews });
    })();
    setOfflineFlipped(false);
    setOfflineCardIdx((i) => i + 1);
  }, [readOutbox, writeOutbox]);

  const toggleOfflineTask = useCallback((taskId: string) => {
    setOfflinePack((prev) => {
      if (!prev) return prev;
      const target = prev.tasks.find((t) => t.id === taskId);
      if (!target) return prev;
      const nextDone = target.status !== 'done';
      const baseUpdatedAt = target.updatedAt || '';
      const updatedPack: OfflinePack = {
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, status: nextDone ? 'done' : 'todo' } : t)),
      };
      void idbSet(OFFLINE_PACK_KEY, updatedPack);
      void (async () => {
        const outbox = await readOutbox();
        const opId = `task-${taskId}-${Date.now().toString(36)}`;
        const nextUpdates = [
          ...outbox.taskUpdates.filter((u) => u.taskId !== taskId),
          { opId, taskId, done: nextDone, baseUpdatedAt, updatedAt: new Date().toISOString() },
        ];
        await writeOutbox({ ...outbox, taskUpdates: nextUpdates });
      })();
      return updatedPack;
    });
  }, [idbSet, readOutbox, writeOutbox]);

  // Auto-flush pending offline records silently when returning to Mac LAN / online
  useEffect(() => {
    if (!lanInfo?.isLanClient || offlinePendingCount === 0) return;
    void syncOfflineTakeawayPack(true);
  }, [lanInfo?.isLanClient, offlinePendingCount, syncOfflineTakeawayPack]);

  const speakOfflineText = useCallback((text: string) => {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text.slice(0, 400));
      utter.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-GB';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {}
  }, []);

  useEffect(() => {
    setMounted(true);
    const updateViewport = () => {
      setIsCompactViewport(window.innerWidth < 1024);
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);

    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el) return;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable) {
        if (window.innerWidth < 768) setKeyboardOpen(true);
      }
    };
    const onFocusOut = () => {
      window.setTimeout(() => {
        const active = document.activeElement as HTMLElement | null;
        const tag = active?.tagName || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !active?.isContentEditable) {
          setKeyboardOpen(false);
        }
      }, 120);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    // Probe whether this browser is connected via Mac LAN Host Gateway (:45820)
    void (async () => {
      try {
        const res = await fetch('/__lan_client_info', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as Partial<LanClientInfo> & { ok?: boolean };
        if (data?.ok && data?.isLanClient) {
          setLanInfo({
            isLanClient: true,
            hostName: String(data.hostName || 'Mac'),
            version: String(data.version || ''),
            port: Number(data.port || 45820),
            device: String(data.device || 'Mobile'),
            ip: String(data.ip || ''),
            clientCount: Number(data.clientCount || 1),
          });
          document.documentElement.dataset.jyLanClient = '1';
        }
      } catch {
        // Not connected through LAN gateway (local Mac Desktop or Cloud Web)
      }
    })();

    return () => {
      window.removeEventListener('resize', updateViewport);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  const reportLanActivity = useCallback((action: string, detail = '') => {
    if (!lanInfo?.isLanClient) return;
    void fetch('/__lan_activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, detail }),
      keepalive: true,
    }).catch(() => {});
  }, [lanInfo?.isLanClient]);

  // Subscribe to Mac LAN SSE Continuity event bus (/__lan_events) for instant Scanner handoff
  useEffect(() => {
    if (!lanInfo?.isLanClient || typeof EventSource === 'undefined') return;
    let closed = false;
    const es = new EventSource('/__lan_events');
    es.addEventListener('scanner-status', (ev) => {
      if (closed) return;
      try {
        const data = JSON.parse((ev as MessageEvent).data || '{}');
        setScannerOnline({
          active: Boolean(data.active),
          sessionTitle: String(data.sessionTitle || 'A4试卷扫描'),
          pageCount: Number(data.pageCount || 0),
        });
      } catch {}
    });
    es.addEventListener('scan-request', (ev) => {
      if (closed) return;
      try {
        const data = JSON.parse((ev as MessageEvent).data || '{}');
        setScannerOnline({
          active: true,
          sessionTitle: String(data.sessionTitle || 'A4试卷扫描'),
          pageCount: Number(data.pageCount || 0),
        });
        setScanBannerOpen(true);
      } catch {}
    });
    return () => {
      closed = true;
      es.close();
    };
  }, [lanInfo?.isLanClient]);

  const handleScannerContinuityPhotos = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || scannerBusyRef.current) return;
      scannerBusyRef.current = true;
      setScannerUploadBusy(true);
      setScannerPendingFiles(files);
      const pid = jyProgress.start({
        title: isEn ? 'Sending pages to Mac Scanner…' : '正在直传高清页到 Mac Scanner…',
        percent: 0,
      });
      let confirmed = 0;
      try {
        for (const file of files) {
          const res = await fetch('/__scan/upload?name=' + encodeURIComponent(file.name), {
            method: 'POST',
            headers: { 'Content-Type': file.type || 'image/jpeg' },
            body: file,
          });
          const result = await res.json();
          if (!res.ok || result?.ok !== true) throw new Error(`HTTP ${res.status}`);
          confirmed++;
          setScannerSentCount((n) => n + 1);
          setScannerPendingFiles(files.slice(confirmed));
          jyProgress.update(pid, { percent: Math.round(confirmed / files.length * 100) });
        }
        jyProgress.done(pid, {
          title: isEn ? `Sent ${confirmed} pages to Mac Scanner` : `Mac Scanner 已接收 ${confirmed} 页`,
          detail: isEn ? 'Check the Mac workspace for processed pages.' : '处理与裁边结果请在 Mac 扫描台查看。',
        });
      } catch (err) {
        // Do not automatically retry a POST: the Mac may have received it before a broken response.
        setScannerPendingFiles(files.slice(confirmed));
        jyProgress.fail(pid, {
          title: isEn ? 'Transfer interrupted' : '扫描传输中断',
          detail: isEn ? 'Check the Mac workspace before retrying remaining pages.'
            : `已确认 ${confirmed}/${files.length} 页。请核对 Mac 页面，避免重复上传。`,
        });
      } finally {
        scannerBusyRef.current = false;
        setScannerUploadBusy(false);
        if (scannerCameraRef.current) scannerCameraRef.current.value = '';
        if (scannerGalleryRef.current) scannerGalleryRef.current.value = '';
      }
    },
    [isEn],
  );

  // Report page navigation to Mac top-right live HUD in real time
  useEffect(() => {
    if (!lanInfo?.isLanClient) return;
    const labelMap: Record<string, string> = {
      '/dashboard': '查看首页工作台',
      '/study/tasks': '查看任务工作台',
      '/review': '复习 CUE 错题本',
      '/schedule': '查看课程表',
      '/ai': '使用 AI 助手',
      '/music': '打开音乐工作室',
      '/focus': '查看专注守护',
      '/notes': '查看学习笔记',
      '/pomodoro': '使用番茄钟',
      '/quiz': '模考刷题',
      '/study': '智能刷题',
      '/study/inbox': '查看收集箱',
      '/examcountdown': '查看考试倒计时',
      '/answer-sheet': '打开答题卡',
      '/settings': '查看系统设置',
    };
    const label = labelMap[pathname] || `浏览 ${pathname}`;
    reportLanActivity(label, pathname);
  }, [pathname, lanInfo?.isLanClient, reportLanActivity]);

  // Show bottom mobile dock only on compact screens (< 1024px), never on wide desktop monitors with sidebar
  // Hide on /m since /m provides its own dedicated commercial native 5-tab mobile bar
  const shouldShowDock =
    mounted &&
    !pathname.startsWith('/float/') &&
    !pathname.startsWith('/m') &&
    isCompactViewport;

  useEffect(() => {
    if (!shouldShowDock) return;
    document.body.style.paddingBottom = 'calc(84px + env(safe-area-inset-bottom, 0px))';
    return () => {
      document.body.style.paddingBottom = '';
    };
  }, [shouldShowDock]);

  const handleQuickTaskSubmit = useCallback(async () => {
    const raw = quickTaskText.trim();
    if (!raw || taskBusy) return;
    setTaskBusy(true);
    try {
      const today = localTodayYmd();
      const parseRes = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'task-smart-parse', text: raw, date: today }),
      });
      const parsedPayload = parseRes.ok ? await parseRes.json() : null;
      const parsed = parsedPayload?.result || {};
      const taskObj = {
        title: parsed.title || raw,
        date: parsed.date || today,
        scopeBucket: parsed.scopeBucket || 'today',
        priorityTier: parsed.priorityTier || 'should',
        durationMinutes: parsed.durationMinutes || 25,
        subject: parsed.subject || '',
        courseName: parsed.courseName || parsed.subject || '',
        startTime: parsed.startTime || '',
      };
      const createRes = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'task-create', tasks: [taskObj] }),
      });
      if (!createRes.ok) throw new Error(`HTTP ${createRes.status}`);
      setQuickTaskText('');
      reportLanActivity('快添任务', taskObj.title);
      jyToast(isEn ? 'Task synced to Mac' : '已同步到 Mac 任务工作台', taskObj.title);
    } catch (err) {
      jyProgress.fail(`lan-task-${Date.now()}`, {
        title: isEn ? 'Failed to add task' : '添加任务失败',
        detail: err instanceof Error ? err.message : '请检查连接',
      });
    } finally {
      setTaskBusy(false);
    }
  }, [quickTaskText, taskBusy, isEn]);

  const handlePhotoFile = useCallback(
    async (file: File | null) => {
      if (!file || captureBusy) return;
      setCaptureBusy(true);
      const pid = jyProgress.start({
        title: isEn ? 'Sending photo to Mac…' : '正在将照片发送到 Mac 错题收集箱…',
        percent: 35,
      });
      try {
        const rawUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('读取图片失败'));
          reader.readAsDataURL(file);
        });
        let dataUrl = rawUrl;
        if (file.type.startsWith('image/') && file.size >= 450_000) {
          try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => reject(new Error('解码图片失败'));
              el.src = rawUrl;
            });
            const ratio = Math.min(1, 1600 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * ratio));
            canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * ratio));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            }
          } catch {}
        }
        jyProgress.update(pid, { percent: 72 });
        const promptText =
          captureNote.trim() ||
          `${captureSubject.trim() ? `[${captureSubject.trim()}] ` : ''}手机/平板快拍错题 · ${file.name}`;
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 20_000);
        const res = await fetch('/__desktop/v1/companion/capture', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'lan-mobile-camera',
            title: promptText.slice(0, 120),
            subject: captureSubject.trim() || '未分类',
            prompt: promptText,
            imageDataUrl: dataUrl,
            capturedAt: new Date().toISOString(),
          }),
          signal: ctrl.signal,
        });
        window.clearTimeout(timer);
        if (!res.ok) {
          // Fallback: save directly as a CUE card via SQL API if companion capture requires token
          const sqlRes = await fetch('/__desktop/v1/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'cue-create',
              cue: {
                subjectName: captureSubject.trim() || '移动端快拍',
                prompt: promptText,
                answer: '',
                notes: `来自 ${lanInfo?.device || '移动端'} 快拍 (${file.name})`,
              },
            }),
          });
          if (!sqlRes.ok) throw new Error(`HTTP ${res.status}`);
        }
        setCaptureNote('');
        reportLanActivity('拍照上传错题', captureSubject.trim() ? `${captureSubject.trim()} · ${file.name}` : file.name);
        jyProgress.done(pid, {
          title: isEn ? 'Sent to Mac CUE Inbox' : '已推送到 Mac 错题本 / 收集箱',
          detail: file.name,
        });
      } catch (err) {
        jyProgress.fail(pid, {
          title: isEn ? 'Upload failed' : '发送失败',
          detail: err instanceof Error ? err.message : '请重试',
        });
      } finally {
        setCaptureBusy(false);
        if (cameraInputRef.current) cameraInputRef.current.value = '';
        if (galleryInputRef.current) galleryInputRef.current.value = '';
      }
    },
    [captureBusy, captureNote, captureSubject, isEn, lanInfo?.device],
  );

  const handleLanFileTransfer = useCallback(
    async (file: File | null) => {
      if (!file || fileUploadBusy) return;
      setFileUploadBusy(true);
      const pid = jyProgress.start({
        title: isEn ? `Sending ${file.name} to Mac…` : `正在发送 ${file.name} 到 Mac…`,
        percent: 25,
      });
      try {
        const res = await fetch(`/__lan_upload?name=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        reportLanActivity('传文件到 Mac', file.name);
        jyProgress.done(pid, {
          title: isEn ? 'Saved to Mac Downloads/JackYun-LAN' : '已保存到 Mac 下载/JackYun-LAN',
          detail: file.name,
        });
      } catch (err) {
        jyProgress.fail(pid, {
          title: isEn ? 'Transfer failed' : '文件传输失败',
          detail: err instanceof Error ? err.message : '请重试',
        });
      } finally {
        setFileUploadBusy(false);
        if (macFileInputRef.current) macFileInputRef.current.value = '';
      }
    },
    [fileUploadBusy, isEn, reportLanActivity],
  );

  const handleLanLogout = useCallback(async () => {
    try {
      const res = await fetch('/__lan_logout', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      window.location.href = data?.loginUrl || '/__lan_login';
    } catch {
      window.location.href = '/__lan_login';
    }
  }, []);

  if (!shouldShowDock || typeof document === 'undefined') return null;

  const isStandalonePwa =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone));

  return createPortal(
    <>
      {/* Visually-hidden (sr-only) native camera / photo inputs for reliable iOS & Android triggering */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => void handlePhotoFile(e.target.files?.[0] || null)}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => void handlePhotoFile(e.target.files?.[0] || null)}
      />
      <input
        ref={macFileInputRef}
        type="file"
        className="sr-only"
        onChange={(e) => void handleLanFileTransfer(e.target.files?.[0] || null)}
      />
      <input
        ref={scannerCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => void handleScannerContinuityPhotos(Array.from(e.target.files || []))}
      />
      <input
        ref={scannerGalleryRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => void handleScannerContinuityPhotos(Array.from(e.target.files || []))}
      />

      {/* Apple Continuity-style Scanner Handoff Banner (Zero second QR scan!) */}
      {scanBannerOpen && scannerOnline.active && (
        <div
          style={{ bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))' }}
          className="fixed left-1/2 z-[9991] w-[min(94vw,440px)] -translate-x-1/2 rounded-[22px] border border-sky-400/35 bg-[#12141c]/92 p-3.5 text-white shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
                <span className="material-icons-round text-[22px]">document_scanner</span>
              </div>
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-semibold text-white">
                  {isEn ? 'Mac Scanner Ready' : 'Mac 正在扫描试卷 · 接力拍摄'}
                </p>
                <p className="truncate text-[11.5px] text-white/60">
                  {scannerOnline.sessionTitle}
                  {scannerSentCount > 0 ? ` · 已传 ${scannerSentCount} 页 ✓` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setScanBannerOpen(false)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/70"
              aria-label="关闭"
            >
              ×
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              disabled={scannerUploadBusy || scannerPendingFiles.length > 0}
              onClick={() => scannerCameraRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500 py-2.5 text-[13px] font-semibold text-white active:scale-[0.98] disabled:opacity-50"
            >
              <span className="material-icons-round text-[18px]">photo_camera</span>
              <span>{scannerUploadBusy ? '上传中…' : isEn ? 'Capture to Mac' : '立即拍照直传'}</span>
            </button>
            <a
              href="/__scan/"
              className="flex items-center justify-center gap-1 rounded-xl bg-white/10 px-3.5 py-2.5 text-[12.5px] font-medium text-white/90 active:scale-[0.98]"
            >
              <span>{isEn ? 'Burst scanner' : '连续扫描台'}</span>
            </a>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <button type="button" disabled={scannerUploadBusy || scannerPendingFiles.length > 0}
              onClick={() => scannerGalleryRef.current?.click()}
              className="min-h-11 flex-1 rounded-xl bg-white/10 px-3 text-xs font-medium disabled:opacity-50">
              {isEn ? 'Upload multiple images' : '批量选择图片'}
            </button>
            {hasDocumentStudio && (
              <button type="button"
                onClick={() => (window as Window & { JackYunAndroid?: { openDocumentStudio?: () => void } }).JackYunAndroid?.openDocumentStudio?.()}
                className="min-h-11 flex-1 rounded-xl bg-white/10 px-3 text-xs font-medium">
                {isEn ? 'Offline scan / PDF' : '离线扫描 / PDF'}
              </button>
            )}
          </div>
          {!scannerUploadBusy && scannerPendingFiles.length > 0 && (
            <div className="mt-2 rounded-xl bg-amber-500/10 p-2 text-xs text-amber-100">
              <p>{isEn ? `${scannerPendingFiles.length} unconfirmed pages. Verify Mac first.` : `${scannerPendingFiles.length} 页未确认，请先核对 Mac 是否收到。`}</p>
              <div className="mt-1 flex gap-2">
                <button type="button" className="min-h-11 flex-1 rounded-lg bg-white/10"
                  onClick={() => {
                    if (window.confirm(isEn ? 'I checked the Mac and these pages are missing.' : '已核对 Mac，确认这些页面尚未收到？')) void handleScannerContinuityPhotos(scannerPendingFiles);
                  }}>{isEn ? 'Retry remaining' : '确认后重试'}</button>
                <button type="button" className="min-h-11 flex-1 rounded-lg bg-white/10"
                  onClick={() => setScannerPendingFiles([])}>{isEn ? 'Discard queue' : '清空队列'}</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Clean Apple iOS Bottom Sheet (No nested wireframe boxes) */}
      {hubOpen && (
        <div
          className="fixed inset-0 z-[9992] flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setHubOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              paddingBottom: 'calc(22px + env(safe-area-inset-bottom, 0px))',
            }}
            className="max-h-[86dvh] w-full max-w-[440px] overflow-y-auto rounded-t-[30px] bg-[#16161c] px-5 pt-3 text-[#f5f5f7] shadow-[0_24px_70px_rgba(0,0,0,0.75)] sm:rounded-[30px]"
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />

            {/* Header */}
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-[18px] font-bold tracking-tight text-white">
                  {lanInfo?.isLanClient ? lanInfo.hostName : 'JackYun'}
                </span>
                {lanInfo?.isLanClient && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/18 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    已连接
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setHubOpen(false);
                    window.dispatchEvent(new Event('toggle-mobile-sidebar'));
                  }}
                  className="rounded-full bg-white/10 px-3 py-1.5 text-[12px] font-medium text-white/90 active:scale-95"
                >
                  {isEn ? 'All Menus' : '完整目录'}
                </button>
                {lanInfo?.isLanClient && (
                  <button
                    type="button"
                    onClick={() => void handleLanLogout()}
                    className="rounded-full bg-rose-500/20 px-3 py-1.5 text-[12px] font-medium text-rose-300"
                  >
                    {isEn ? 'Disconnect' : '断开'}
                  </button>
                )}
              </div>
            </div>

            {/* Quick Add Task */}
            <div className="mb-3 flex items-center gap-2 rounded-[18px] bg-black/40 p-1.5 pl-3.5">
              <input
                type="text"
                value={quickTaskText}
                onChange={(e) => setQuickTaskText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleQuickTaskSubmit();
                }}
                placeholder={isEn ? 'Quick add task…' : '记一条今日待办…'}
                className="min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-white/35"
              />
              <button
                type="button"
                disabled={taskBusy || !quickTaskText.trim()}
                onClick={() => void handleQuickTaskSubmit()}
                className="shrink-0 rounded-[14px] bg-white px-4 py-2 text-[13px] font-semibold text-black disabled:opacity-35"
              >
                {taskBusy ? '…' : isEn ? 'Add' : '添加'}
              </button>
            </div>

            {/* Camera / Album / LAN File Transfer Quick Actions */}
            <div className={`mb-5 grid gap-2.5 ${lanInfo?.isLanClient ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <button
                type="button"
                disabled={captureBusy}
                onClick={() => cameraInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-[16px] bg-white py-3 text-[13px] font-semibold text-black active:scale-[0.98] disabled:opacity-50"
              >
                <span className="material-icons-round text-[18px]">photo_camera</span>
                <span>{isEn ? 'Camera' : '拍错题'}</span>
              </button>
              <button
                type="button"
                disabled={captureBusy}
                onClick={() => galleryInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-[16px] bg-white/10 py-3 text-[13px] font-medium text-white active:scale-[0.98] disabled:opacity-50"
              >
                <span className="material-icons-round text-[18px]">photo_library</span>
                <span>{isEn ? 'Album' : '相册'}</span>
              </button>
              {lanInfo?.isLanClient && (
                <button
                  type="button"
                  disabled={fileUploadBusy}
                  onClick={() => macFileInputRef.current?.click()}
                  className="flex items-center justify-center gap-1.5 rounded-[16px] bg-indigo-500/25 py-3 text-[13px] font-medium text-indigo-200 active:scale-[0.98] disabled:opacity-50"
                >
                  <span className="material-icons-round text-[18px]">upload_file</span>
                  <span>{isEn ? 'Send File' : '传 Mac'}</span>
                </button>
              )}
            </div>

            {/* Offline Takeaway Pack (Leave Mac & Study Anywhere) */}
            <div className="mb-4 rounded-[20px] bg-white/[0.06] p-3.5 ring-1 ring-white/[0.08]">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-white">
                    {isEn ? 'Offline Takeaway Pack' : '离开 Mac 离线复习包'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-white/60">
                    {hasNativeOffline && !offlinePendingCount
                      ? (isEn ? 'Private offline workspace on Android' : 'Android 独立离线工作台')
                      : offlinePack
                        ? (() => {
                            const cached = offlinePack.cachedCues ?? offlinePack.cues.length;
                            const total = offlinePack.totalCues ?? (cached + (offlinePack.cuesOmitted ?? 0));
                            const omitted = offlinePack.cuesOmitted ?? Math.max(0, total - cached);
                            return `已缓存 ${cached} / 总计 ${total} 张 CUE（未缓存 ${omitted} 张） · ${offlinePack.tasks.length} 项任务${offlinePendingCount > 0 ? ` · ${offlinePendingCount} 条待回传` : ''}`;
                          })()
                        : '点击一键同步 Mac 数据到本机，跑步/通勤离线也能背'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {hasNativeOffline && (
                    <button type="button" onClick={() => (window as Window & { JackYunAndroid?: { openOfflineWorkspace?: () => void } }).JackYunAndroid?.openOfflineWorkspace?.()}
                      className="rounded-full bg-indigo-500/25 px-3 py-1.5 text-[11.5px] font-semibold text-indigo-200">
                      {isEn ? 'Open offline' : '打开离线工作台'}
                    </button>
                  )}
                  {(!hasNativeOffline || offlinePendingCount > 0) && <button
                    type="button"
                    disabled={offlineSyncBusy}
                    onClick={() => void syncOfflineTakeawayPack(false)}
                    className="rounded-full bg-indigo-500/25 px-3 py-1.5 text-[11.5px] font-semibold text-indigo-200 active:scale-95 disabled:opacity-50"
                  >
                    {offlineSyncBusy ? '同步中…' : (offlinePendingCount > 0 ? `回传(${offlinePendingCount})` : '同步离线包')}
                  </button>}
                  {!hasNativeOffline && offlinePack && offlinePack.cues.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHubOpen(false);
                        setOfflineCardIdx(0);
                        setOfflineFlipped(false);
                        setOfflineRunnerOpen(true);
                      }}
                      className="rounded-full bg-emerald-500/25 px-3 py-1.5 text-[11.5px] font-semibold text-emerald-200 active:scale-95"
                    >
                      离线背 CUE
                    </button>
                  )}
                </div>
              </div>
              {syncSummary && (syncSummary.conflicts.length > 0 || syncSummary.rejected.length > 0 || syncSummary.pending > 0) && (
                <div className="mt-2.5 space-y-2 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-amber-200">
                    <span className="font-semibold">
                      同步状态：已应用 {syncSummary.applied} · 待处理 {syncSummary.pending} · 冲突 {syncSummary.conflicts.length} · 拒绝 {syncSummary.rejected.length}
                    </span>
                  </div>
                  {syncSummary.conflicts.map((conflict, idx) => (
                    <div key={`${conflict.opId || conflict.taskId || idx}`} className="rounded-xl bg-black/30 p-2 text-white/85">
                      <div className="font-medium text-white">{conflict.title || conflict.taskId || '待办冲突'}</div>
                      <div className="mt-0.5 text-[10.5px] text-amber-200/85">
                        本机：{conflict.localStatus === 'done' ? '已完成' : '未完成'} · Mac：{conflict.remoteStatus === 'done' ? '已完成' : '未完成'}
                        {conflict.reason ? `（${conflict.reason}）` : ''}
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={offlineSyncBusy}
                          onClick={() => void resolveConflictUseLocal(conflict)}
                          className="rounded-lg bg-amber-400/25 px-2.5 py-1 text-[11px] font-semibold text-amber-100 active:scale-95 disabled:opacity-50"
                        >
                          采用本机修改
                        </button>
                        <button
                          type="button"
                          disabled={offlineSyncBusy}
                          onClick={() => void resolveConflictKeepMac(conflict)}
                          className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/85 active:scale-95 disabled:opacity-50"
                        >
                          保留 Mac 版本
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Complete 4-Column Apple Squircle Grid (All Modules) */}
            <div className="grid grid-cols-4 gap-y-4">
              {HUB_SHORTCUTS.map((item, idx) => {
                const tones = [
                  'bg-indigo-500/20 text-indigo-400',
                  'bg-rose-500/20 text-rose-400',
                  'bg-emerald-500/20 text-emerald-400',
                  'bg-amber-500/20 text-amber-400',
                  'bg-orange-500/20 text-orange-400',
                  'bg-sky-500/20 text-sky-400',
                  'bg-purple-500/20 text-purple-400',
                  'bg-blue-500/20 text-blue-400',
                ];
                return (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => {
                      setHubOpen(false);
                      router.push(item.href);
                    }}
                    className="flex flex-col items-center gap-1.5 transition-transform active:scale-90"
                  >
                    <div className={`flex h-12 w-12 items-center justify-center rounded-[15px] ${tones[idx % tones.length]}`}>
                      <span className="material-icons-round text-[22px]">{item.icon}</span>
                    </div>
                    <span className="text-[11px] font-medium text-white/80">{isEn ? item.en : item.zh}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Hands-Free Offline CUE Flashcard Runner (works 100% away from Mac!) */}
      {offlineRunnerOpen && offlinePack && (() => {
        const deck = offlinePack.cues;
        const card = deck[offlineCardIdx % Math.max(1, deck.length)];
        return (
          <div className="fixed inset-0 z-[9998] flex flex-col justify-between bg-[#08090f] p-5 text-white">
            <div className="flex items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-1.5 rounded-full bg-white/10 p-1">
                <button
                  type="button"
                  onClick={() => setOfflineRunnerTab('cue')}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${offlineRunnerTab === 'cue' ? 'bg-white text-black' : 'text-white/70'}`}
                >
                  背 CUE ({deck.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOfflineRunnerTab('tasks')}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${offlineRunnerTab === 'tasks' ? 'bg-white text-black' : 'text-white/70'}`}
                >
                  待办 ({offlinePack.tasks.length})
                </button>
              </div>
              <div className="flex items-center gap-2">
                {offlineRunnerTab === 'cue' && card && (
                  <button
                    type="button"
                    onClick={() => speakOfflineText(offlineFlipped ? (card.answer || card.prompt) : card.prompt)}
                    className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white active:scale-95"
                  >
                    朗读
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    try { window.speechSynthesis?.cancel(); } catch {}
                    setOfflineRunnerOpen(false);
                  }}
                  className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/80"
                >
                  关闭
                </button>
              </div>
            </div>

            {offlineRunnerTab === 'tasks' ? (
              <div className="my-4 flex-1 space-y-2 overflow-y-auto">
                <div className="text-[11px] text-white/50">离线勾选的待办会在连回 Mac 时自动同步（当前 {offlinePendingCount} 条待回传）</div>
                {offlinePack.tasks.length === 0 ? (
                  <div className="py-12 text-center text-sm text-white/55">暂无离线待办</div>
                ) : (
                  offlinePack.tasks.map((t) => {
                    const done = t.status === 'done';
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleOfflineTask(t.id)}
                        className={`flex w-full items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3.5 text-left active:scale-[0.99] ${done ? 'opacity-50' : ''}`}
                      >
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${done ? 'border-emerald-400 bg-emerald-400 text-black' : 'border-white/35'}`}>
                          {done ? '✓' : ''}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className={`truncate text-sm font-semibold ${done ? 'line-through' : ''}`}>{t.title}</div>
                          <div className="text-[11px] text-white/45">{t.subject || '任务'} {t.dueDate ? `· ${t.dueDate}` : ''}</div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            ) : card ? (
              <div
                onClick={() => setOfflineFlipped((v) => !v)}
                className="my-4 flex min-h-[260px] flex-1 flex-col justify-center overflow-y-auto rounded-[28px] bg-white/[0.06] p-6 ring-1 ring-white/[0.1]"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                  {offlineFlipped ? '参考答案与得分点' : '点击卡片查看答案'}
                </div>
                <div className="mt-3 text-lg font-bold leading-relaxed text-white">
                  {card.prompt}
                </div>
                {offlineFlipped && (
                  <div className="mt-4 space-y-2 border-t border-white/10 pt-4 text-sm leading-relaxed text-white/85">
                    {card.answer && <div className="whitespace-pre-wrap">{card.answer}</div>}
                    {Array.isArray(card.markingPoints) && card.markingPoints.length > 0 && (
                      <ul className="mt-2 space-y-1 text-xs text-emerald-300">
                        {card.markingPoints.map((mp, i) => (
                          <li key={i}>• {mp}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="my-auto text-center text-sm text-white/60">暂无离线 CUE 卡片</div>
            )}

            {offlineRunnerTab === 'cue' && card && (
              <div className="grid grid-cols-4 gap-2 pb-4">
                {[
                  { g: 1, label: '不会', cls: 'bg-rose-500/20 text-rose-300' },
                  { g: 2, label: '模糊', cls: 'bg-amber-500/20 text-amber-300' },
                  { g: 3, label: '想起', cls: 'bg-sky-500/20 text-sky-300' },
                  { g: 4, label: '秒过', cls: 'bg-emerald-500/20 text-emerald-300' },
                ].map((b) => (
                  <button
                    key={b.g}
                    type="button"
                    onClick={() => gradeOfflineCue(card.id, b.g)}
                    className={`rounded-2xl py-3.5 text-sm font-bold active:scale-95 ${b.cls}`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Floating Obsidian Glass Bottom Navigation Dock (auto-hides while typing on phone) */}
      {!keyboardOpen && (
      <nav
        aria-label="Mobile & Tablet Navigation"
        style={{
          bottom: 'calc(10px + env(safe-area-inset-bottom, 0px))',
          backgroundColor: 'color-mix(in srgb, var(--card-elevated, var(--card)) 88%, transparent)',
        }}
        className="fixed left-1/2 z-[9990] flex w-[min(94vw,480px)] -translate-x-1/2 items-center justify-between gap-1 rounded-[26px] border border-[var(--card-border)] px-2 py-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.45)] backdrop-blur-md"
      >
        {PRIMARY_TABS.map((tab) => {
          const active = pathname === tab.href || (tab.href !== '/dashboard' && pathname.startsWith(tab.href));
          return (
            <button
              key={tab.href}
              type="button"
              onClick={() => router.push(tab.href)}
              className={`flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[18px] px-1 py-1 transition-all active:scale-95 ${
                active
                  ? 'bg-[var(--foreground)]/12 text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              <span className="material-icons-round text-[19px] leading-none">{tab.icon}</span>
              <span className="text-[10px] font-medium leading-none">{isEn ? tab.en : tab.zh}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setHubOpen((v) => !v)}
          className={`relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[18px] px-1 py-1 transition-all active:scale-95 ${
            hubOpen
              ? 'bg-[var(--foreground)] text-[var(--background)]'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          {lanInfo?.isLanClient && !hubOpen && (
            <span className="absolute right-2.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
          <span className="material-icons-round text-[19px] leading-none">apps</span>
          <span className="text-[10px] font-medium leading-none">{isEn ? 'All' : '全部'}</span>
        </button>
      </nav>
      )}
    </>,
    document.body,
  );
}
