'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import DesktopMarkdownRenderer from '@/components/ai/desktop-markdown-renderer';
import {
  createLanResilienceProbe,
  flushLanOutbox,
  getLanOutbox,
  hydrateLanWorkspaceNow,
  lanSqlMutate,
  readLanMobileSnapshot,
  saveLanMobileSnapshot,
  uploadFileToMacLan,
  type LanLinkQuality,
  type LanUploadProgress,
} from '@/lib/desktop-lan-sync-engine';

type MobileTab = 'today' | 'cue' | 'ai' | 'focus' | 'more';

interface MobileTask {
  id: string;
  title: string;
  date: string;
  status: string;
  priorityTier?: string;
  durationMinutes?: number;
  subject?: string;
  courseName?: string;
  courseColor?: string;
}

interface MobileCourse {
  id?: string;
  name?: string;
  shortName?: string;
  startTime?: string;
  endTime?: string;
  room?: string;
  color?: string;
}

interface MobileCue {
  id: string;
  subjectName?: string;
  unit?: string;
  prompt: string;
  answer?: string;
  markingPoints?: string[];
  imageUrl?: string;
  images?: string[];
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

interface TrashItem {
  id: string;
  title: string;
  meta: string;
  deletedAt: string;
}

function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayFriendlyDate(): string {
  const d = new Date();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${weekdays[d.getDay()]}`;
}

function fmtMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

async function sqlPost<T = unknown>(payload: Record<string, unknown>, timeoutMs = 10_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch('/__desktop/v1/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
    return j?.result as T;
  } finally {
    window.clearTimeout(timer);
  }
}

async function compressImageFileToDataUrl(file: File, maxEdge = 1600, quality = 0.82): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
  if (!file.type.startsWith('image/') || file.size < 450_000) return rawUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('解码图片失败'));
      el.src = rawUrl;
    });
    const ratio = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * ratio));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawUrl;
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return rawUrl;
  }
}

export default function JackYunMobileAppPage() {
  const router = useRouter();
  const [tab, setTab] = useState<MobileTab>('today');
  const [toast, setToast] = useState<string>('');

  // Connection & Telemetry
  const [hostName, setHostName] = useState<string>('Mac');
  const [deviceLabel, setDeviceLabel] = useState<string>('Mobile');
  const [isLanClient, setIsLanClient] = useState<boolean>(false);
  const [online, setOnline] = useState<boolean>(true);
  const [linkQuality, setLinkQuality] = useState<LanLinkQuality>('fast');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);
  const [nextRetrySec, setNextRetrySec] = useState<number>(0);
  const probeRef = useRef<{ triggerNow: () => void; stop: () => void } | null>(null);

  // Today Tab
  const [tasks, setTasks] = useState<MobileTask[]>([]);
  const [courses, setCourses] = useState<MobileCourse[]>([]);
  const [loadingToday, setLoadingToday] = useState<boolean>(true);
  const [refreshingToday, setRefreshingToday] = useState<boolean>(false);
  const [quickSheetOpen, setQuickSheetOpen] = useState<boolean>(false);
  const [quickTaskInput, setQuickTaskInput] = useState<string>('');
  const [quickPriority, setQuickPriority] = useState<'should' | 'must'>('should');
  const [quickDuration, setQuickDuration] = useState<number>(25);
  const [quickBusy, setQuickBusy] = useState<boolean>(false);
  const hasLoadedTasksRef = useRef<boolean>(false);

  // CUE Flashcard Tab
  const [dueCues, setDueCues] = useState<MobileCue[]>([]);
  const [cueSubjectFilter, setCueSubjectFilter] = useState<string>('ALL');
  const [cueSearch, setCueSearch] = useState<string>('');
  const [cueIndex, setCueIndex] = useState<number>(0);
  const [cueRevealed, setCueRevealed] = useState<boolean>(false);
  const [cueReviewedCount, setCueReviewedCount] = useState<number>(0);
  const [cueRatingBusy, setCueRatingBusy] = useState<boolean>(false);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const albumRef = useRef<HTMLInputElement | null>(null);
  const [captureBusy, setCaptureBusy] = useState<boolean>(false);

  // AI Chat Tab
  const [aiModelLabel, setAiModelLabel] = useState<string>('本机 AI');
  const [aiAvailableModels, setAiAvailableModels] = useState<Array<{ label: string; baseUrl: string; model: string; providerId: string }>>([]);
  const [aiEndpoint, setAiEndpoint] = useState<{ baseUrl?: string; model?: string; providerId?: string }>({});
  const [aiMessages, setAiMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: '你好，随时问我错题解析、知识点梳理，或者让我帮你规划今晚复习。支持 Markdown 与数学公式渲染。',
    },
  ]);
  const [aiInput, setAiInput] = useState<string>('');
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Focus & Music Remote
  const [focusPresetMin, setFocusPresetMin] = useState<number>(25);
  const [focusLeftSec, setFocusLeftSec] = useState<number>(25 * 60);
  const [focusRunning, setFocusRunning] = useState<boolean>(false);
  const [focusTask, setFocusTask] = useState<MobileTask | null>(null);
  const [musicTrack, setMusicTrack] = useState<{ title?: string; artist?: string; playing?: boolean } | null>(null);

  // Trash, Theme & Transfer Hub
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [restoringId, setRestoringId] = useState<string>('');
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [outboxCount, setOutboxCount] = useState<number>(0);
  const [syncStageText, setSyncStageText] = useState<string>('');
  const [relayText, setRelayText] = useState<string>('');
  const [relayItems, setRelayItems] = useState<Array<{ id: string; device: string; kind: string; content: string; ts: number }>>([]);
  const [uploadState, setUploadState] = useState<{ fileName: string; progress: LanUploadProgress } | null>(null);
  const uploadAbortRef = useRef<(() => void) | null>(null);
  const fileTransferRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? '' : cur));
    }, 2400);
  }, []);

  const reportActivity = useCallback((action: string, detail = '') => {
    void fetch('/__lan_activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, detail }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  const checkConnectivity = useCallback(async () => {
    probeRef.current?.triggerNow();
  }, []);

  const loadTodayData = useCallback(async (manual = false) => {
    // Load offline read-through cache immediately so UI never flashes blank on weak networks
    const cached = readLanMobileSnapshot();
    if (!hasLoadedTasksRef.current && cached && cached.tasks.length > 0) {
      setTasks(cached.tasks as MobileTask[]);
      setCourses(cached.courses as MobileCourse[]);
      setDueCues(cached.dueCues as MobileCue[]);
      setLoadingToday(false);
    } else if (!hasLoadedTasksRef.current) {
      setLoadingToday(true);
    }
    if (manual) setRefreshingToday(true);
    try {
      const today = todayYmd();
      const [planner, cueRes] = await Promise.all([
        sqlPost<{ tasks?: MobileTask[]; timetable?: { courses?: MobileCourse[] } }>({
          action: 'task-planner-state',
          date: today,
        }),
        sqlPost<{ items?: MobileCue[]; cues?: MobileCue[] }>({
          action: 'query',
          dueOnly: true,
          today,
          limit: 80,
        }),
      ]);
      const tList = (Array.isArray(planner?.tasks) ? planner.tasks : []).filter((t) => t.status !== 'cancelled');
      const courseList = Array.isArray(planner?.timetable?.courses) ? planner.timetable!.courses! : [];
      const cList = Array.isArray(cueRes?.items) ? cueRes.items : Array.isArray(cueRes?.cues) ? cueRes.cues : [];
      hasLoadedTasksRef.current = true;
      setTasks(tList);
      setCourses(courseList);
      setDueCues(cList);
      saveLanMobileSnapshot({ tasks: tList, courses: courseList, dueCues: cList });
      if (manual) showNotice(`已刷新 · ${tList.length} 项待办 · ${cList.length} 张错题`);
    } catch {
      if (manual) showNotice('刷新失败，当前显示本地缓存');
    } finally {
      setLoadingToday(false);
      setRefreshingToday(false);
    }
  }, [showNotice]);

  const loadAiAndMusic = useCallback(async () => {
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch('/__desktop/v1/local-ai/discover', { cache: 'no-store', signal: ctrl.signal });
      window.clearTimeout(timer);
      if (res.ok) {
        const j = await res.json();
        const providers = Array.isArray(j?.result?.providers) ? j.result.providers : [];
        const collected: Array<{ label: string; baseUrl: string; model: string; providerId: string }> = [];
        for (const p of providers) {
          if (p?.online && Array.isArray(p?.models)) {
            for (const m of p.models) {
              collected.push({
                label: String(m),
                baseUrl: String(p.baseUrl || ''),
                model: String(m),
                providerId: String(p.id || 'local'),
              });
            }
          }
        }
        if (collected.length > 0) {
          setAiAvailableModels(collected);
          setAiEndpoint((cur) => {
            if (cur.model && collected.some((x) => x.model === cur.model)) return cur;
            setAiModelLabel(collected[0].label);
            return { baseUrl: collected[0].baseUrl, model: collected[0].model, providerId: collected[0].providerId };
          });
        }
      }
    } catch {}
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('/__desktop/v1/lyrics', { cache: 'no-store', signal: ctrl.signal });
      window.clearTimeout(timer);
      if (res.ok) {
        const j = await res.json();
        if (j?.track) {
          setMusicTrack({ title: j.track.title || '', artist: j.track.artist || '', playing: Boolean(j.playing) });
        }
      }
    } catch {}
  }, []);

  const loadTrash = useCallback(async () => {
    try {
      const list = await sqlPost<TrashItem[]>({ action: 'trash-list' });
      setTrashItems(Array.isArray(list) ? list : []);
    } catch {
      setTrashItems([]);
    }
    try {
      const r = await fetch('/__lan_relay', { cache: 'no-store' });
      if (r.ok) {
        const j = await r.json();
        setRelayItems(Array.isArray(j?.items) ? j.items : []);
      }
    } catch {}
  }, []);

  const sendRelayClip = async () => {
    const content = relayText.trim();
    if (!content) return;
    try {
      const kind = /^https?:\/\//i.test(content) ? 'url' : 'text';
      const res = await fetch('/__lan_relay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, content }),
      });
      if (res.ok) {
        setRelayText('');
        showNotice('已发送到 Mac 剪贴板接力');
        void loadTrash();
      }
    } catch {
      showNotice('发送失败，请检查连接');
    }
  };

  const handleStreamingUpload = async (file: File | null) => {
    if (!file) return;
    const { promise, abort } = uploadFileToMacLan(file, (p) => {
      setUploadState({ fileName: file.name, progress: p });
    });
    uploadAbortRef.current = abort;
    const res = await promise;
    uploadAbortRef.current = null;
    window.setTimeout(() => setUploadState(null), 900);
    if (fileTransferRef.current) fileTransferRef.current.value = '';
    if (res.ok) showNotice(`已快传到 Mac 下载目录：${file.name}`);
    else showNotice(res.error || '文件传输失败');
  };

  useEffect(() => {
    setOutboxCount(getLanOutbox().length);
    const onOutbox = (e: Event) => {
      const ce = e as CustomEvent<{ count?: number }>;
      setOutboxCount(typeof ce.detail?.count === 'number' ? ce.detail.count : getLanOutbox().length);
    };
    const onOnline = () => {
      void checkConnectivity();
      void flushLanOutbox().then((fl) => {
        setOutboxCount(fl.remaining);
        if (fl.flushed > 0) showNotice(`恢复连接，已补传 ${fl.flushed} 项操作`);
      });
    };
    window.addEventListener('jackyun-lan-outbox-changed', onOutbox);
    window.addEventListener('online', onOnline);
    const probe = createLanResilienceProbe(
      (st) => {
        setOnline(st.online);
        setLinkQuality(st.quality);
        setLatencyMs(st.latencyMs);
        setReconnectAttempt(st.reconnectAttempt);
        setNextRetrySec(st.nextRetrySec);
      },
      () => {
        showNotice('已自动重连 Mac 本地服务器');
        void flushLanOutbox().then((fl) => {
          setOutboxCount(fl.remaining);
          if (fl.flushed > 0) showNotice(`重连成功，已补传 ${fl.flushed} 项离线操作`);
        });
        void loadTodayData();
      },
    );
    probeRef.current = probe;
    void hydrateLanWorkspaceNow((stage, detail) => {
      if (stage === 'connecting' || stage === 'syncing') setSyncStageText(detail || '正在同步…');
      else setSyncStageText('');
    });
    void loadTodayData();
    void loadAiAndMusic();
    void (async () => {
      try {
        const res = await fetch('/__lan_client_info', { cache: 'no-store' });
        if (res.ok) {
          const j = await res.json();
          if (j?.ok && j?.isLanClient) {
            setIsLanClient(true);
            setHostName(String(j.hostName || 'Mac'));
            setDeviceLabel(String(j.device || 'Mobile'));
          }
        }
      } catch {}
    })();
    return () => {
      probe.stop();
      probeRef.current = null;
      window.removeEventListener('jackyun-lan-outbox-changed', onOutbox);
      window.removeEventListener('online', onOnline);
    };
  }, [checkConnectivity, loadTodayData, loadAiAndMusic, showNotice]);

  useEffect(() => {
    const names: Record<MobileTab, string> = {
      today: '查看今日待办',
      cue: '复习错题闪卡',
      ai: '使用 AI 对话',
      focus: '专注与音乐遥控',
      more: '浏览工作台',
    };
    reportActivity(names[tab], `/m#${tab}`);
    if (tab === 'more') void loadTrash();
    if (tab === 'focus') void loadAiAndMusic();
  }, [tab, reportActivity, loadTrash, loadAiAndMusic]);

  useEffect(() => {
    if (!focusRunning) return;
    const id = window.setInterval(() => {
      setFocusLeftSec((prev) => {
        if (prev <= 1) {
          setFocusRunning(false);
          showNotice('专注完成，已记录时长');
          if (focusTask) {
            void sqlPost({ action: 'task-log-focus', id: focusTask.id, minutes: focusPresetMin, completedPomodoro: true }).catch(() => {});
          }
          reportActivity('完成一轮专注', `${focusPresetMin} 分钟`);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [focusRunning, focusTask, focusPresetMin, showNotice, reportActivity]);

  const toggleTaskDone = async (task: MobileTask) => {
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    const res = await lanSqlMutate(
      { action: 'task-update', id: task.id, patch: { status: nextStatus } },
      `${nextStatus === 'done' ? '完成' : '恢复'}：${task.title}`,
    );
    if (res.queued) {
      showNotice('当前弱网，已加入离线同步队列');
    } else {
      reportActivity(nextStatus === 'done' ? '完成任务' : '恢复待办', task.title);
      if (nextStatus === 'done') showNotice(`已完成 · ${task.title}`);
    }
  };

  const toggleTaskPriority = async (task: MobileTask) => {
    const nextTier = task.priorityTier === 'must' ? 'should' : 'must';
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, priorityTier: nextTier } : t)));
    const res = await lanSqlMutate(
      { action: 'task-update', id: task.id, patch: { priorityTier: nextTier } },
      `${nextTier === 'must' ? '标为重要' : '取消重要'}：${task.title}`,
    );
    showNotice(res.queued ? '弱网已入队同步' : nextTier === 'must' ? '已标为重要待办' : '已改为普通待办');
  };

  const deleteTask = async (task: MobileTask) => {
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    const res = await lanSqlMutate(
      { action: 'task-delete', id: task.id },
      `删除任务：${task.title}`,
    );
    showNotice(res.queued ? '弱网已暂存删除操作' : '已移入 7 天回收站（「我的」可恢复）');
  };

  const submitQuickTask = async () => {
    const text = quickTaskInput.trim();
    if (!text || quickBusy) return;
    setQuickBusy(true);
    try {
      const today = todayYmd();
      const parsed: Record<string, unknown> = await sqlPost<Record<string, unknown>>(
        { action: 'task-smart-parse', text, date: today },
        4500,
      ).catch(() => ({} as Record<string, unknown>));
      const item = {
        title: String(parsed?.title || text),
        date: String(parsed?.date || today),
        scopeBucket: String(parsed?.scopeBucket || 'today'),
        priorityTier: String(parsed?.priorityTier || quickPriority),
        durationMinutes: Number(parsed?.durationMinutes || quickDuration),
        subject: String(parsed?.subject || ''),
        courseName: String(parsed?.courseName || parsed?.subject || ''),
      };
      const res = await lanSqlMutate({ action: 'task-create', tasks: [item] }, `添加待办：${item.title}`);
      setQuickTaskInput('');
      setQuickPriority('should');
      setQuickDuration(25);
      setQuickSheetOpen(false);
      if (res.queued) {
        setTasks((prev) => [{ id: `local-${Date.now()}`, status: 'todo', ...item }, ...prev]);
        showNotice('弱网已暂存，联网后自动同步到 Mac');
      } else {
        reportActivity('添加待办', item.title);
        showNotice(`已添加 · ${item.title}`);
        void loadTodayData();
      }
    } catch {
      showNotice('添加失败，请重试');
    } finally {
      setQuickBusy(false);
    }
  };

  const handleCameraFile = async (file: File | null) => {
    if (!file || captureBusy) return;
    setCaptureBusy(true);
    showNotice('正在压缩并上传错题照片…');
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 1600, 0.82);
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 20_000);
      const res = await fetch('/__desktop/v1/companion/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'mobile-app-camera',
          title: `随手拍错题 · ${file.name}`,
          subject: cueSubjectFilter !== 'ALL' ? cueSubjectFilter : '未分类',
          prompt: `随手拍错题 · ${file.name}`,
          imageDataUrl: dataUrl,
          capturedAt: new Date().toISOString(),
        }),
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      if (!res.ok) {
        await sqlPost({
          action: 'cue-create',
          cue: {
            subjectName: cueSubjectFilter !== 'ALL' ? cueSubjectFilter : '随手拍',
            prompt: `随手拍错题 · ${file.name}`,
            answer: '',
          },
        });
      }
      reportActivity('拍照上传错题', file.name);
      showNotice('已存入 Mac 错题本 / 收集箱');
      setQuickSheetOpen(false);
    } catch {
      showNotice('上传超时或失败，请检查网络连接');
    } finally {
      setCaptureBusy(false);
      if (cameraRef.current) cameraRef.current.value = '';
      if (albumRef.current) albumRef.current.value = '';
    }
  };

  const cueSubjects = useMemo(() => {
    const s = new Set<string>();
    for (const c of dueCues) if (c.subjectName) s.add(c.subjectName);
    return ['ALL', ...Array.from(s)];
  }, [dueCues]);

  const filteredCues = useMemo(() => {
    const bySubj = cueSubjectFilter === 'ALL' ? dueCues : dueCues.filter((c) => c.subjectName === cueSubjectFilter);
    const q = cueSearch.trim().toLowerCase();
    if (!q) return bySubj;
    return bySubj.filter(
      (c) =>
        (c.prompt || '').toLowerCase().includes(q) ||
        (c.answer || '').toLowerCase().includes(q) ||
        (c.unit || '').toLowerCase().includes(q) ||
        (c.subjectName || '').toLowerCase().includes(q),
    );
  }, [dueCues, cueSubjectFilter, cueSearch]);
  const activeCue = filteredCues[cueIndex] || filteredCues[0] || null;

  const speakCueText = (text: string) => {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        showNotice('当前浏览器不支持语音朗读');
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text.slice(0, 450));
      utter.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-GB';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      showNotice('朗读失败');
    }
  };

  const askAiAboutCue = (cue: MobileCue) => {
    const pts = Array.isArray(cue.markingPoints) && cue.markingPoints.length > 0
      ? `\n采分点：${cue.markingPoints.join('；')}`
      : '';
    const prompt = `请用清晰易懂的方式帮我讲解这道错题（指出易错点并给一个记忆技巧）：\n\n科目：${cue.subjectName || '未分类'}${cue.unit ? ` · ${cue.unit}` : ''}\n题目：${cue.prompt}${cue.answer ? `\n参考答案：${cue.answer}` : ''}${pts}`;
    setTab('ai');
    void sendAiMessage(prompt);
  };

  const rateActiveCue = async (rating: 1 | 2 | 3 | 4) => {
    if (!activeCue || cueRatingBusy) return;
    setCueRatingBusy(true);
    const labelMap = { 1: '忘了', 2: '模糊', 3: '想起', 4: '秒杀' };
    try {
      const res = await lanSqlMutate(
        { action: 'cue-review', review: { cueId: activeCue.id, rating, mode: 'mobile-flashcard' } },
        `错题评分 (${labelMap[rating]})`,
      );
      if (res.queued) showNotice('弱网已暂存评分，恢复连接自动上传');
      else reportActivity(`复习错题 (${labelMap[rating]})`, activeCue.subjectName || activeCue.prompt.slice(0, 20));
      setCueReviewedCount((n) => n + 1);
      setCueRevealed(false);
      setDueCues((prev) => prev.filter((c) => c.id !== activeCue.id));
      setCueIndex(0);
    } finally {
      setCueRatingBusy(false);
    }
  };

  const stopAiGeneration = () => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
      setAiBusy(false);
      showNotice('已停止生成');
    }
  };

  const sendAiMessage = async (overrideText?: string) => {
    const text = (overrideText ?? aiInput).trim();
    if (!text || aiBusy) return;
    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', content: text };
    const nextHistory = [...aiMessages, userMsg];
    setAiMessages(nextHistory);
    setAiInput('');
    setAiBusy(true);
    reportActivity('AI 提问', text.slice(0, 28));
    window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    const ctrl = new AbortController();
    aiAbortRef.current = ctrl;
    const timer = window.setTimeout(() => ctrl.abort(), 45_000);
    try {
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: aiEndpoint.baseUrl,
          model: aiEndpoint.model,
          providerId: aiEndpoint.providerId,
          messages: [
            { role: 'system', content: '你是 JackYun 学习助手，回答精炼清晰、适合手机阅读，数学公式请用标准 LaTeX ($...$ / $$...$$)。' },
            ...nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
        signal: ctrl.signal,
      });
      const j = await res.json().catch(() => ({}));
      const rawReply =
        j?.result?.message?.content ??
        j?.result?.content ??
        j?.result?.reply ??
        j?.content ??
        j?.choices?.[0]?.message?.content ??
        (typeof j?.error === 'string' ? j.error : j?.error?.message) ??
        '本地模型未响应，请确认 Mac 端 LM Studio / Ollama 已加载模型。';
      const reply = typeof rawReply === 'string' ? rawReply : JSON.stringify(rawReply);
      setAiMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: reply }]);
    } catch (err) {
      const aborted = err instanceof Error && err.name === 'AbortError';
      setAiMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: aborted ? '已取消或请求超时（45秒），请检查 Mac 本机模型状态。' : '暂时无法连接本机 AI 服务，请检查 Mac 局域网连接。',
        },
      ]);
    } finally {
      window.clearTimeout(timer);
      aiAbortRef.current = null;
      setAiBusy(false);
      window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  };

  const controlMacMusic = async (command: 'prev' | 'playpause' | 'next') => {
    const labelMap = { prev: '已切换上一首', playpause: '已切换播放状态', next: '已切换下一首' };
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'control', command }),
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showNotice(labelMap[command]);
      reportActivity('遥控音乐', command);
      window.setTimeout(() => void loadAiAndMusic(), 450);
    } catch {
      showNotice('控制失败，请确认 Mac 已打开音乐播放器');
    }
  };

  const toggleFocusSession = async () => {
    const next = !focusRunning;
    setFocusRunning(next);
    reportActivity(next ? '开启专注' : '暂停专注', `${focusPresetMin}m`);
    try {
      await fetch('/__desktop/v1/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          next
            ? { action: 'start', minutes: Math.max(1, Math.ceil(focusLeftSec / 60)), label: focusTask?.title || `手机专注 ${focusPresetMin}m` }
            : { action: 'stop' },
        ),
      });
      showNotice(next ? '专注已同步至 Mac 灵动岛' : '已暂停专注');
    } catch {
      showNotice(next ? '已开启本机专注计时' : '已暂停专注');
    }
  };

  const toggleThemeMode = () => {
    const next = themeMode === 'dark' ? 'light' : 'dark';
    setThemeMode(next);
    try {
      localStorage.setItem('jackyun_theme', next);
      document.documentElement.dataset.theme = next;
      document.documentElement.style.colorScheme = next;
    } catch {}
    showNotice(next === 'light' ? '已切换浅色主题' : '已切换深色主题');
  };

  const todoTasks = useMemo(() => tasks.filter((t) => t.status !== 'done'), [tasks]);
  const doneTasks = useMemo(() => tasks.filter((t) => t.status === 'done'), [tasks]);
  const remainMin = useMemo(() => todoTasks.reduce((s, t) => s + (Number(t.durationMinutes) || 25), 0), [todoTasks]);
  const completionPct = tasks.length > 0 ? Math.round((doneTasks.length / tasks.length) * 100) : 0;
  const focusProgress = focusPresetMin > 0 ? 1 - focusLeftSec / (focusPresetMin * 60) : 0;

  return (
    <div
      style={{
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'calc(102px + env(safe-area-inset-bottom, 0px))',
      }}
      className="relative min-h-[100dvh] overflow-x-hidden bg-[#09090d] text-[#f5f5f7] antialiased selection:bg-blue-500/30"
    >
      {/* Unified JackYun Obsidian Glass Fluid Mesh Backdrop (Zero-Blur GPU Radial Gradients for 60/120fps) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute -left-32 -top-32 h-[460px] w-[460px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(79,70,229,0.28) 0%, rgba(79,70,229,0.08) 45%, transparent 72%)',
            transform: 'translateZ(0)',
          }}
        />
        <div
          className="absolute -bottom-36 -right-32 h-[480px] w-[480px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(126,34,206,0.24) 0%, rgba(126,34,206,0.07) 45%, transparent 72%)',
            transform: 'translateZ(0)',
          }}
        />
      </div>
      {/* Visually-hidden (sr-only) Native Camera, Album & File Inputs for reliable iOS/Android triggering */}
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => void handleCameraFile(e.target.files?.[0] || null)}
      />
      <input
        ref={albumRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => void handleCameraFile(e.target.files?.[0] || null)}
      />
      <input
        ref={fileTransferRef}
        type="file"
        className="sr-only"
        onChange={(e) => void handleStreamingUpload(e.target.files?.[0] || null)}
      />

      {/* Smart Data Wait / Reconnect / Weak-Network / Offline Queue Status Pill */}
      {(syncStageText || !online || linkQuality === 'weak' || outboxCount > 0) && (
        <div className="fixed left-1/2 top-4 z-40 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full bg-[#1a1b24]/95 px-3.5 py-1.5 text-[12px] font-medium text-white/90 shadow-2xl backdrop-blur-2xl">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              !online
                ? 'animate-ping bg-rose-400'
                : linkQuality === 'weak' || outboxCount > 0
                  ? 'bg-amber-400'
                  : 'animate-pulse bg-blue-400'
            }`}
          />
          <span className="truncate">
            {!online
              ? `连接断开 · 第 ${Math.max(1, reconnectAttempt)} 次重连 (${nextRetrySec}s)…`
              : syncStageText
                ? syncStageText
                : outboxCount > 0
                  ? `待补传 ${outboxCount} 项操作 · 自动同步中`
                  : `弱网保护中 · ${latencyMs ?? '--'}ms`}
          </span>
          {(!online || outboxCount > 0) && (
            <button
              type="button"
              onClick={() => {
                probeRef.current?.triggerNow();
                if (outboxCount > 0) {
                  void flushLanOutbox().then((fl) => {
                    setOutboxCount(fl.remaining);
                    if (fl.flushed > 0) showNotice(`已补传 ${fl.flushed} 项`);
                  });
                }
              }}
              className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-white active:scale-95"
            >
              {!online ? '立即重连' : '重试'}
            </button>
          )}
        </div>
      )}

      {/* iOS-Style Floating Pill Toast */}
      {toast && (
        <div className="fixed left-1/2 top-5 z-50 -translate-x-1/2 rounded-full bg-[#24242b]/95 px-4 py-2 text-[13px] font-medium text-white shadow-[0_12px_36px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
          {toast}
        </div>
      )}

      {/* Main Content Container */}
      <main className="mx-auto max-w-[500px] px-5 pt-4">
        {/* Apple iOS Large Title Header */}
        <header className="mb-5 flex items-end justify-between">
          <div>
            <div className="text-[12px] font-medium text-white/45">{todayFriendlyDate()}</div>
            <h1 className="mt-0.5 text-[30px] font-bold leading-tight tracking-[-0.03em] text-white">
              {tab === 'today' && '今天'}
              {tab === 'cue' && '错题'}
              {tab === 'ai' && 'AI 助手'}
              {tab === 'focus' && '专注'}
              {tab === 'more' && '我的'}
            </h1>
          </div>
          <div className="mb-1 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadTodayData(true)}
              disabled={refreshingToday}
              aria-label="刷新数据"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1c1c21] text-white/75 transition-transform active:scale-90 disabled:opacity-50"
            >
              <span className={`material-icons-round text-[17px] ${refreshingToday ? 'animate-spin' : ''}`}>refresh</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void checkConnectivity();
                if (tab !== 'more') setTab('more');
              }}
              className="flex items-center gap-1.5 rounded-full bg-[#1c1c21] px-3 py-1.5 text-[12px] font-medium text-white/80 transition-transform active:scale-95"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  !online ? 'bg-rose-400' : linkQuality === 'weak' ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
              />
              <span>{isLanClient ? hostName : '已就绪'}</span>
              {online && latencyMs !== null && <span className="font-mono text-[11px] text-white/40">{latencyMs}ms</span>}
            </button>
          </div>
        </header>

        {/* ==================== TAB 1: TODAY (Apple Fitness + Things 3) ==================== */}
        {tab === 'today' && (
          <div className="space-y-6">
            {/* Hero Ambient Bento Card */}
            <section className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#1d2238] via-[#171824] to-[#131319] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
              <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-blue-500/20 blur-3xl" />
              <div className="relative flex items-center justify-between gap-4">
                <div>
                  <div className="text-[13px] font-medium text-white/60">今日节奏</div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-[34px] font-bold leading-none tracking-tight tabular-nums text-white">
                      {completionPct}%
                    </span>
                    <span className="text-[13px] text-white/50">
                      {doneTasks.length}/{tasks.length} 项
                    </span>
                  </div>
                  <div className="mt-3 flex items-center gap-2 text-[12px] text-white/65">
                    <span>剩余约 {remainMin} 分钟</span>
                    <span className="text-white/25">·</span>
                    <span>{dueCues.length} 张错题待刷</span>
                  </div>
                </div>
                <div className="relative flex h-[74px] w-[74px] shrink-0 items-center justify-center">
                  <svg className="h-full w-full -rotate-90" viewBox="0 0 72 72">
                    <circle cx="36" cy="36" r="29" fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="7" />
                    <circle
                      cx="36"
                      cy="36"
                      r="29"
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={`${(completionPct / 100) * 182.2} 182.2`}
                    />
                  </svg>
                  <span className="material-icons-round absolute text-[22px] text-blue-400">bolt</span>
                </div>
              </div>

              {/* Quick 2-Column Action Pills */}
              <div className="relative mt-4 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setTab('cue')}
                  className="flex items-center justify-center gap-1.5 rounded-[16px] bg-white py-2.5 text-[13px] font-semibold text-black transition-transform active:scale-[0.97]"
                >
                  <span className="material-icons-round text-[17px]">style</span>
                  <span>刷错题 ({dueCues.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="flex items-center justify-center gap-1.5 rounded-[16px] bg-white/12 py-2.5 text-[13px] font-semibold text-white backdrop-blur-md transition-transform active:scale-[0.97]"
                >
                  <span className="material-icons-round text-[17px]">photo_camera</span>
                  <span>拍错题</span>
                </button>
              </div>
            </section>

            {/* Horizontal Course Cards (Apple Calendar style) */}
            {courses.length > 0 && (
              <section>
                <div className="mb-2.5 flex items-center justify-between px-1">
                  <h2 className="text-[15px] font-semibold text-white/90">今日课程</h2>
                  <button type="button" onClick={() => router.push('/schedule')} className="text-[13px] font-medium text-blue-400">
                    全部
                  </button>
                </div>
                <div className="-mx-5 flex gap-3 overflow-x-auto px-5 pb-1">
                  {courses.map((c, idx) => (
                    <div
                      key={c.id || idx}
                      className="min-w-[148px] shrink-0 rounded-[20px] bg-[#16161b] p-3.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color || '#3b82f6' }} />
                        <span className="font-mono text-[11px] text-white/50">{c.startTime || '--:--'}</span>
                      </div>
                      <div className="mt-1.5 truncate text-[14px] font-semibold text-white">{c.shortName || c.name || '课程'}</div>
                      <div className="mt-0.5 truncate text-[12px] text-white/45">{c.room || '教室待定'}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Apple Grouped List for Today's Tasks */}
            <section>
              <div className="mb-2.5 flex items-center justify-between px-1">
                <h2 className="text-[15px] font-semibold text-white/90">待办清单</h2>
                <button
                  type="button"
                  onClick={() => setQuickSheetOpen(true)}
                  className="text-[13px] font-medium text-blue-400"
                >
                  + 新建
                </button>
              </div>

              {loadingToday ? (
                <div className="rounded-[22px] bg-[#16161b] py-12 text-center text-[13px] text-white/45">正在同步…</div>
              ) : todoTasks.length === 0 ? (
                <div className="rounded-[22px] bg-[#16161b] px-5 py-10 text-center">
                  <div className="text-[15px] font-semibold text-white">今日待办已清空</div>
                  <p className="mt-1 text-[13px] text-white/45">点右上角「+ 新建」或右下角按钮随时添加</p>
                </div>
              ) : (
                <div className="overflow-hidden rounded-[22px] bg-[#16161b]">
                  {todoTasks.map((t, idx) => (
                    <div
                      key={t.id}
                      className={`flex items-center gap-3.5 px-4 py-3.5 transition-colors active:bg-white/[0.06] ${
                        idx > 0 ? 'border-t border-white/[0.06]' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void toggleTaskDone(t)}
                        aria-label="完成"
                        className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full border-2 border-white/25 transition-transform active:scale-90"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-medium text-white">{t.title}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-[12px] text-white/45">
                          {(t.courseName || t.subject) && <span>{t.courseName || t.subject}</span>}
                          <span>{t.durationMinutes || 25} 分钟</span>
                          {t.priorityTier === 'must' && <span className="font-medium text-rose-400">重要</span>}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void toggleTaskPriority(t)}
                          aria-label="切换重要"
                          className={`flex h-8 w-8 items-center justify-center rounded-full active:scale-90 ${
                            t.priorityTier === 'must' ? 'bg-rose-500/18 text-rose-400' : 'text-white/30 active:bg-white/10'
                          }`}
                        >
                          <span className="material-icons-round text-[17px]">
                            {t.priorityTier === 'must' ? 'star' : 'star_border'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFocusTask(t);
                            const mins = Math.max(5, Math.min(90, Number(t.durationMinutes) || 25));
                            setFocusPresetMin(mins);
                            setFocusLeftSec(mins * 60);
                            setFocusRunning(true);
                            setTab('focus');
                          }}
                          aria-label="专注此任务"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500/15 text-blue-400 active:scale-90"
                        >
                          <span className="material-icons-round text-[18px]">play_arrow</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteTask(t)}
                          aria-label="删除任务"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-white/30 active:bg-rose-500/15 active:text-rose-400"
                        >
                          <span className="material-icons-round text-[17px]">delete_outline</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {doneTasks.length > 0 && (
                <details className="mt-4">
                  <summary className="cursor-pointer list-none px-1 text-[13px] font-medium text-white/45">
                    已完成 ({doneTasks.length})
                  </summary>
                  <div className="mt-2 overflow-hidden rounded-[20px] bg-[#141418]">
                    {doneTasks.map((t, idx) => (
                      <div
                        key={t.id}
                        onClick={() => void toggleTaskDone(t)}
                        className={`flex items-center gap-3 px-4 py-3 opacity-55 ${
                          idx > 0 ? 'border-t border-white/[0.05]' : ''
                        }`}
                      >
                        <span className="material-icons-round text-[20px] text-emerald-400">check_circle</span>
                        <span className="truncate text-[14px] line-through">{t.title}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          </div>
        )}

        {/* ==================== TAB 2: CUE FLASHCARDS (Duolingo / Anki iOS) ==================== */}
        {tab === 'cue' && (
          <div className="space-y-4">
            {/* Search & Filter */}
            <div className="flex items-center gap-2 rounded-[16px] bg-[#16161b] px-3.5 py-2">
              <span className="material-icons-round text-[18px] text-white/40">search</span>
              <input
                type="text"
                value={cueSearch}
                onChange={(e) => {
                  setCueSearch(e.target.value);
                  setCueIndex(0);
                  setCueRevealed(false);
                }}
                placeholder="搜索错题关键词、章节或知识点…"
                className="min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-white/35"
              />
              {cueSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setCueSearch('');
                    setCueIndex(0);
                  }}
                  className="text-[12px] text-white/50"
                >
                  清除
                </button>
              )}
            </div>

            <div className="-mx-5 flex items-center gap-2 overflow-x-auto px-5 pb-1">
              {cueSubjects.map((subj) => (
                <button
                  key={subj}
                  type="button"
                  onClick={() => {
                    setCueSubjectFilter(subj);
                    setCueIndex(0);
                    setCueRevealed(false);
                  }}
                  className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-medium transition-all active:scale-95 ${
                    cueSubjectFilter === subj ? 'bg-white text-black' : 'bg-[#1c1c22] text-white/70'
                  }`}
                >
                  {subj === 'ALL' ? `全部 (${dueCues.length})` : subj}
                </button>
              ))}
            </div>

            {activeCue ? (
              <div className="rounded-[30px] bg-[#16161b] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <span className="truncate rounded-full bg-blue-500/15 px-3 py-1 text-[12px] font-semibold text-blue-300">
                    {[activeCue.subjectName, activeCue.unit].filter(Boolean).join(' · ') || '错题卡片'}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => speakCueText(cueRevealed ? (activeCue.answer || activeCue.prompt) : activeCue.prompt)}
                      aria-label="朗读"
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/80 active:scale-90"
                    >
                      <span className="material-icons-round text-[16px]">volume_up</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => askAiAboutCue(activeCue)}
                      className="rounded-full bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 active:scale-95"
                    >
                      AI 讲解
                    </button>
                    <span className="text-[12px] font-medium text-white/45">
                      {cueIndex + 1}/{filteredCues.length}
                    </span>
                  </div>
                </div>

                {(activeCue.imageUrl || activeCue.images?.[0]) && (
                  <img
                    src={activeCue.imageUrl || activeCue.images?.[0]}
                    alt="错题配图"
                    loading="lazy"
                    className="mb-4 max-h-56 w-full rounded-[18px] bg-black/40 object-contain"
                  />
                )}

                <div className="min-h-[130px] whitespace-pre-wrap text-[17px] font-medium leading-[1.65] text-white">
                  {activeCue.prompt}
                </div>

                {!cueRevealed ? (
                  <div className="mt-7 flex items-center gap-2">
                    {filteredCues.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCueRevealed(false);
                          setCueIndex((i) => (i + 1) % filteredCues.length);
                        }}
                        className="rounded-[18px] bg-white/10 px-4 py-4 text-[14px] font-medium text-white/80 active:scale-95"
                      >
                        跳过
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCueRevealed(true)}
                      className="flex-1 rounded-[18px] bg-white py-4 text-[15px] font-semibold text-black transition-transform active:scale-[0.98]"
                    >
                      显示答案与采分点
                    </button>
                  </div>
                ) : (
                  <div className="mt-6 space-y-4 border-t border-white/[0.08] pt-5">
                    <div className="whitespace-pre-wrap rounded-[20px] bg-black/45 p-4 text-[14px] leading-relaxed text-white/85">
                      {activeCue.answer || '（暂无文字参考答案，请按真实回忆掌握度评分）'}
                    </div>
                    {Array.isArray(activeCue.markingPoints) && activeCue.markingPoints.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[12px] font-semibold text-white/45">采分点</div>
                        {activeCue.markingPoints.map((mp, idx) => (
                          <div key={idx} className="rounded-[14px] bg-emerald-500/12 px-3.5 py-2.5 text-[13px] text-emerald-200">
                            {idx + 1}. {mp}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-4 gap-2 pt-2">
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(1)}
                        className="rounded-[16px] bg-rose-500/20 py-3.5 text-[13px] font-semibold text-rose-300 active:scale-95"
                      >
                        忘了
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(2)}
                        className="rounded-[16px] bg-amber-500/20 py-3.5 text-[13px] font-semibold text-amber-300 active:scale-95"
                      >
                        模糊
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(3)}
                        className="rounded-[16px] bg-sky-500/20 py-3.5 text-[13px] font-semibold text-sky-300 active:scale-95"
                      >
                        想起
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(4)}
                        className="rounded-[16px] bg-emerald-500/20 py-3.5 text-[13px] font-semibold text-emerald-300 active:scale-95"
                      >
                        秒杀
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[30px] bg-[#16161b] px-6 py-16 text-center">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
                  <span className="material-icons-round text-3xl">done_all</span>
                </div>
                <div className="text-[18px] font-bold">今日错题已全部完成</div>
                <p className="mt-1.5 text-[13px] text-white/50">本轮共复习 {cueReviewedCount} 张卡片</p>
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="mt-5 rounded-full bg-white px-5 py-2.5 text-[13px] font-semibold text-black active:scale-95"
                >
                  拍一张新错题
                </button>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: AI CHAT (ChatGPT iOS + Markdown & KaTeX) ==================== */}
        {tab === 'ai' && (
          <div className="flex min-h-[calc(100dvh-210px)] flex-col justify-between">
            <div className="space-y-3.5 pb-6">
              {/* Model Switcher + Clear + Full AI Workspace Shortcut */}
              <div className="flex items-center justify-between gap-2">
                {aiAvailableModels.length > 0 ? (
                  <select
                    value={aiEndpoint.model || ''}
                    onChange={(e) => {
                      const picked = aiAvailableModels.find((m) => m.model === e.target.value);
                      if (picked) {
                        setAiModelLabel(picked.label);
                        setAiEndpoint({ baseUrl: picked.baseUrl, model: picked.model, providerId: picked.providerId });
                        showNotice(`已切换模型：${picked.label}`);
                      }
                    }}
                    className="max-w-[62%] truncate rounded-full bg-[#1c1c22] px-3 py-1.5 text-[12px] font-medium text-white/85 outline-none"
                  >
                    {aiAvailableModels.map((m) => (
                      <option key={`${m.providerId}-${m.model}`} value={m.model}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="rounded-full bg-[#1c1c22] px-3 py-1.5 text-[12px] text-white/60">{aiModelLabel}</span>
                )}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAiMessages([
                        {
                          id: 'welcome',
                          role: 'assistant',
                          content: '对话已清空，随时继续提问。',
                        },
                      ]);
                    }}
                    className="rounded-full bg-white/10 px-3 py-1.5 text-[11.5px] font-medium text-white/75 active:scale-95"
                  >
                    清空
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/ai')}
                    className="rounded-full bg-indigo-500/20 px-3 py-1.5 text-[11.5px] font-semibold text-indigo-300 active:scale-95"
                  >
                    完整 AI
                  </button>
                </div>
              </div>

              <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
                {['帮我规划今晚复习', '出 2 道物理变式题', '抽查我一个易错概念'].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendAiMessage(q)}
                    className="shrink-0 rounded-full bg-[#1c1c22] px-3.5 py-2 text-[12.5px] font-medium text-white/80 active:scale-95"
                  >
                    {q}
                  </button>
                ))}
              </div>

              {aiMessages.map((m) => (
                <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[90%] rounded-[22px] px-4 py-3 text-[15px] leading-relaxed ${
                      m.role === 'user' ? 'whitespace-pre-wrap bg-blue-500 text-white' : 'bg-[#1c1c22] text-white/90'
                    }`}
                  >
                    {m.role === 'user' ? (
                      m.content
                    ) : (
                      <DesktopMarkdownRenderer content={m.content} className="text-[14.5px] leading-relaxed" />
                    )}
                  </div>
                  {m.role === 'assistant' && m.id !== 'welcome' && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(m.content).catch(() => {});
                        showNotice('已复制回复');
                      }}
                      className="mt-1 px-2 text-[11px] text-white/40 active:text-white/80"
                    >
                      复制内容
                    </button>
                  )}
                </div>
              ))}
              {aiBusy && (
                <div className="inline-flex items-center gap-2 rounded-[20px] bg-[#1c1c22] px-4 py-3 text-[13px] text-white/65">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-blue-400" />
                  <span>{aiModelLabel} 思考中…</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="sticky bottom-[96px] flex items-center gap-2 rounded-full bg-[#1c1c22]/95 p-1.5 pl-4 shadow-[0_12px_36px_rgba(0,0,0,0.65)]">
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void sendAiMessage();
                }}
                placeholder={`向 ${aiModelLabel} 提问…`}
                className="min-w-0 flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-white/40"
              />
              {aiBusy ? (
                <button
                  type="button"
                  onClick={stopAiGeneration}
                  aria-label="停止生成"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white active:scale-90"
                >
                  <span className="material-icons-round text-[18px]">stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!aiInput.trim()}
                  onClick={() => void sendAiMessage()}
                  aria-label="发送"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-30"
                >
                  <span className="material-icons-round text-[20px]">arrow_upward</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 4: FOCUS & APPLE MUSIC REMOTE ==================== */}
        {tab === 'focus' && (
          <div className="space-y-5">
            <section className="rounded-[32px] bg-gradient-to-b from-[#1a1b26] to-[#121218] px-6 py-8 text-center">
              {focusTask && (
                <div className="mb-4 inline-flex items-center rounded-full bg-blue-500/15 px-3.5 py-1 text-[12.5px] font-medium text-blue-300">
                  {focusTask.title}
                </div>
              )}
              <div className="relative mx-auto flex h-56 w-56 items-center justify-center">
                <svg className="h-full w-full -rotate-90" viewBox="0 0 220 220">
                  <circle cx="110" cy="110" r="96" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="10" />
                  <circle
                    cx="110"
                    cy="110"
                    r="96"
                    fill="none"
                    stroke="#60a5fa"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={`${focusProgress * 603.2} 603.2`}
                  />
                </svg>
                <div className="absolute font-mono text-[52px] font-bold tracking-tight tabular-nums text-white">
                  {fmtMmSs(focusLeftSec)}
                </div>
              </div>

              <div className="mt-6 inline-flex rounded-full bg-black/45 p-1">
                {[15, 25, 45, 90].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setFocusRunning(false);
                      setFocusPresetMin(m);
                      setFocusLeftSec(m * 60);
                    }}
                    className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition-all ${
                      focusPresetMin === m ? 'bg-white text-black' : 'text-white/60'
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>

              <div className="mt-6 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void toggleFocusSession()}
                  className="min-w-[152px] rounded-full bg-white py-3.5 text-[15px] font-semibold text-black active:scale-95"
                >
                  {focusRunning ? '暂停' : '开始专注'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFocusRunning(false);
                    setFocusLeftSec(focusPresetMin * 60);
                  }}
                  className="rounded-full bg-white/10 px-6 py-3.5 text-[15px] font-medium text-white/85 active:scale-95"
                >
                  重置
                </button>
              </div>
            </section>

            {/* Edexcel Exam Hall Board Shortcut */}
            <button
              type="button"
              onClick={() => router.push('/practice-timer?mode=exam-board')}
              className="flex w-full items-center justify-between rounded-[24px] bg-[#16161b] px-4 py-3.5 text-left active:scale-[0.98]"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-amber-500/18 text-amber-400">
                  <span className="material-icons-round text-[22px]">schedule</span>
                </div>
                <div>
                  <div className="text-[14.5px] font-semibold text-white">全科考场看板 (Edexcel)</div>
                  <div className="text-[12px] text-white/45">大号实时时钟 · 严格模考锁死 · 自定义铃声</div>
                </div>
              </div>
              <span className="material-icons-round text-[20px] text-white/35">chevron_right</span>
            </button>

            {/* Apple Music Style Now Playing Remote */}
            <section className="rounded-[26px] bg-gradient-to-r from-[#221826] via-[#1a1822] to-[#16161d] p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-rose-500/20 text-rose-400">
                    <span className="material-icons-round text-2xl">music_note</span>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-semibold text-white">{musicTrack?.title || 'Mac 音乐遥控'}</div>
                    <div className="truncate text-[12.5px] text-white/50">{musicTrack?.artist || '轻点右侧控制播放'}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void controlMacMusic('prev')}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 active:bg-white/10"
                  >
                    <span className="material-icons-round text-2xl">skip_previous</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void controlMacMusic('playpause')}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black active:scale-90"
                  >
                    <span className="material-icons-round text-2xl">{musicTrack?.playing ? 'pause' : 'play_arrow'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void controlMacMusic('next')}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 active:bg-white/10"
                  >
                    <span className="material-icons-round text-2xl">skip_next</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ==================== TAB 5: MORE (iOS Settings Grouped Style) ==================== */}
        {tab === 'more' && (
          <div className="space-y-5">
            {/* 2-Column Colorful Bento Shortcuts */}
            <section className="grid grid-cols-2 gap-3">
              {[
                { href: '/music', icon: 'music_note', label: '音乐工作室', sub: '无损曲库与歌词', bg: 'bg-rose-500/18 text-rose-400' },
                { href: '/notes', icon: 'description', label: '学习笔记', sub: 'Markdown 同步', bg: 'bg-amber-500/18 text-amber-400' },
                { href: '/schedule', icon: 'calendar_month', label: '课程表', sub: '每周课表安排', bg: 'bg-emerald-500/18 text-emerald-400' },
                { href: '/examcountdown', icon: 'event', label: '考试倒计时', sub: '备考进度追踪', bg: 'bg-indigo-500/18 text-indigo-400' },
              ].map((m) => (
                <button
                  key={m.href}
                  type="button"
                  onClick={() => router.push(m.href)}
                  className="flex flex-col items-start rounded-[22px] bg-[#16161b] p-4 text-left transition-transform active:scale-[0.97]"
                >
                  <div className={`flex h-10 w-10 items-center justify-center rounded-[12px] ${m.bg}`}>
                    <span className="material-icons-round text-[22px]">{m.icon}</span>
                  </div>
                  <div className="mt-3 text-[15px] font-semibold text-white">{m.label}</div>
                  <div className="mt-0.5 text-[12px] text-white/45">{m.sub}</div>
                </button>
              ))}
            </section>

            {/* Complete 4-Column Apple App Grid (All 16 Portal Modules) */}
            <section className="rounded-[24px] bg-[#16161b] p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[13px] font-semibold text-white/60">全部功能模块</span>
                <button
                  type="button"
                  onClick={toggleThemeMode}
                  className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/80 active:scale-95"
                >
                  <span className="material-icons-round text-[14px]">
                    {themeMode === 'dark' ? 'light_mode' : 'dark_mode'}
                  </span>
                  <span>{themeMode === 'dark' ? '切浅色' : '切深色'}</span>
                </button>
              </div>
              <div className="grid grid-cols-4 gap-y-4">
                {[
                  { href: '/dashboard', icon: 'home', label: '完整首页', tone: 'bg-blue-500/20 text-blue-400' },
                  { href: '/study/tasks', icon: 'task_alt', label: '任务面板', tone: 'bg-indigo-500/20 text-indigo-400' },
                  { href: '/review', icon: 'style', label: '错题库', tone: 'bg-violet-500/20 text-violet-400' },
                  { href: '/practice-timer?mode=exam-board', icon: 'hourglass_bottom', label: '考场看板', tone: 'bg-amber-500/20 text-amber-400' },
                  { href: '/mock-portal', icon: 'quiz', label: '模考刷题', tone: 'bg-sky-500/20 text-sky-400' },
                  { href: '/quiz', icon: 'psychology', label: '智能刷题', tone: 'bg-purple-500/20 text-purple-400' },
                  { href: '/answer-sheet', icon: 'fact_check', label: '答题卡', tone: 'bg-teal-500/20 text-teal-400' },
                  { href: '/study/inbox', icon: 'inbox', label: '收集箱', tone: 'bg-pink-500/20 text-pink-400' },
                  { href: '/focus', icon: 'shield', label: '专注守护', tone: 'bg-emerald-500/20 text-emerald-400' },
                  { href: '/pomodoro', icon: 'timer', label: '番茄钟', tone: 'bg-orange-500/20 text-orange-400' },
                  { href: '/study', icon: 'school', label: '学习计划', tone: 'bg-cyan-500/20 text-cyan-400' },
                  { href: '/vocab', icon: 'menu_book', label: '词汇宝库', tone: 'bg-lime-500/20 text-lime-400' },
                  { href: '/plugins', icon: 'extension', label: '插件中心', tone: 'bg-fuchsia-500/20 text-fuchsia-400' },
                  { href: '/tools', icon: 'build', label: '工具箱', tone: 'bg-slate-500/20 text-slate-300' },
                  { href: '/ai', icon: 'auto_awesome', label: '完整 AI', tone: 'bg-indigo-500/20 text-indigo-300' },
                  { href: '/settings', icon: 'settings', label: '系统设置', tone: 'bg-white/12 text-white/80' },
                ].map((item) => (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => router.push(item.href)}
                    className="flex flex-col items-center gap-1.5 transition-transform active:scale-90"
                  >
                    <div className={`flex h-11 w-11 items-center justify-center rounded-[14px] ${item.tone}`}>
                      <span className="material-icons-round text-[21px]">{item.icon}</span>
                    </div>
                    <span className="text-[11px] font-medium text-white/80">{item.label}</span>
                  </button>
                ))}
              </div>
            </section>

            {/* 7-Day Trash */}
            {trashItems.length > 0 && (
              <section className="overflow-hidden rounded-[22px] bg-[#16161b]">
                <div className="px-4 py-3 text-[12px] font-semibold text-white/45">7 天回收站 ({trashItems.length})</div>
                {trashItems.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium text-white">{item.title}</div>
                      <div className="truncate text-[11px] text-white/45">{item.meta}</div>
                    </div>
                    <button
                      type="button"
                      disabled={restoringId === item.id}
                      onClick={async () => {
                        setRestoringId(item.id);
                        try {
                          await sqlPost({ action: 'trash-restore', id: item.id });
                          showNotice('已从回收站恢复');
                          void loadTrash();
                          void loadTodayData();
                        } catch {
                          showNotice('恢复失败，请检查网络连接');
                        } finally {
                          setRestoringId('');
                        }
                      }}
                      className="shrink-0 rounded-full bg-blue-500/18 px-3 py-1 text-[12px] font-semibold text-blue-300 disabled:opacity-40"
                    >
                      {restoringId === item.id ? '恢复中…' : '恢复'}
                    </button>
                  </div>
                ))}
              </section>
            )}

            {/* LAN Transfer Hub: Clipboard Relay + Streaming File Drop */}
            <section className="rounded-[24px] bg-[#16161b] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-[14px] font-semibold text-white">快传与剪贴板接力</div>
                <button
                  type="button"
                  onClick={() => fileTransferRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-full bg-blue-500 px-3 py-1 text-[12px] font-semibold text-white active:scale-95"
                >
                  <span className="material-icons-round text-[15px]">upload_file</span>
                  <span>传文件到 Mac</span>
                </button>
              </div>
              {uploadState && (
                <div className="rounded-[16px] bg-black/40 p-3">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="truncate text-white/90">{uploadState.fileName}</span>
                    <span className="font-mono text-blue-300">
                      {uploadState.progress.percent}% · {uploadState.progress.speedMbps.toFixed(1)} MB/s
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-blue-400 transition-all"
                      style={{ width: `${uploadState.progress.percent}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => uploadAbortRef.current?.()}
                    className="mt-2 text-[11px] text-rose-400"
                  >
                    取消传输
                  </button>
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={relayText}
                  onChange={(e) => setRelayText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void sendRelayClip(); }}
                  placeholder="粘贴文字、公式或链接发给 Mac…"
                  className="min-w-0 flex-1 rounded-[14px] bg-black/40 px-3.5 py-2.5 text-[13px] text-white outline-none placeholder:text-white/35"
                />
                <button
                  type="button"
                  disabled={!relayText.trim()}
                  onClick={() => void sendRelayClip()}
                  className="shrink-0 rounded-[14px] bg-white px-4 py-2 text-[13px] font-semibold text-black disabled:opacity-35"
                >
                  发送
                </button>
              </div>
              {relayItems.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {relayItems.slice(0, 3).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(item.content).catch(() => {});
                        showNotice('已复制到本机剪贴板');
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-[12px] bg-black/30 px-3 py-2 text-left text-[12px] active:bg-white/10"
                    >
                      <span className="truncate text-white/80">{item.content}</span>
                      <span className="shrink-0 text-[10.5px] text-blue-400">复制</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Connection Card */}
            <section className="rounded-[22px] bg-[#16161b] p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[14px] font-semibold text-white">{isLanClient ? hostName : 'JackYun'}</div>
                  <div className="mt-0.5 text-[12px] text-white/45">
                    {online ? `${deviceLabel} · 延迟 ${latencyMs ?? '--'}ms` : '连接已断开'}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void hydrateLanWorkspaceNow((st, d) => setSyncStageText(st === 'ready' || st === 'offline' ? '' : (d || '同步中…'))).then((r) => {
                        if (r.ok) showNotice(`已同步 ${r.courseCount} 门课 · ${r.cueCount} 错题`);
                        void loadTodayData();
                      });
                    }}
                    className="rounded-full bg-white/10 px-3.5 py-1.5 text-[12px] font-medium text-white"
                  >
                    全量同步
                  </button>
                  {isLanClient && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch('/__lan_logout', { method: 'POST' }).catch(() => {});
                        window.location.href = '/__lan_login';
                      }}
                      className="rounded-full bg-rose-500/18 px-3.5 py-1.5 text-[12px] font-medium text-rose-300"
                    >
                      断开
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Floating + Action Button on Today */}
      {tab === 'today' && (
        <button
          type="button"
          onClick={() => setQuickSheetOpen(true)}
          aria-label="新建"
          style={{ bottom: 'calc(96px + env(safe-area-inset-bottom, 0px))' }}
          className="fixed right-5 z-30 flex h-[56px] w-[56px] items-center justify-center rounded-full bg-blue-500 text-white shadow-[0_12px_32px_rgba(59,130,246,0.45)] transition-transform active:scale-90"
        >
          <span className="material-icons-round text-[28px]">add</span>
        </button>
      )}

      {/* iOS Native Slide-Up Sheet */}
      {quickSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-sm"
          onClick={() => setQuickSheetOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))' }}
            className="w-full rounded-t-[30px] bg-[#1c1c22] px-5 pt-3 shadow-2xl"
          >
            <div className="mx-auto mb-5 h-1.5 w-10 rounded-full bg-white/20" />
            <div className="mb-3 text-[17px] font-bold text-white">新建待办</div>
            <div className="flex gap-2.5">
              <input
                type="text"
                autoFocus
                value={quickTaskInput}
                onChange={(e) => setQuickTaskInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitQuickTask();
                }}
                placeholder="例如：物理 P1 错题整理 30m"
                className="min-w-0 flex-1 rounded-[16px] bg-black/45 px-4 py-3.5 text-[15px] text-white outline-none placeholder:text-white/35"
              />
              <button
                type="button"
                disabled={quickBusy || !quickTaskInput.trim()}
                onClick={() => void submitQuickTask()}
                className="rounded-[16px] bg-blue-500 px-5 py-3.5 text-[15px] font-semibold text-white disabled:opacity-35"
              >
                {quickBusy ? '…' : '添加'}
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(['should', 'must'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setQuickPriority(tier)}
                    className={`rounded-full px-3 py-1 text-[12px] font-medium ${
                      quickPriority === tier
                        ? tier === 'must'
                          ? 'bg-rose-500/25 text-rose-300'
                          : 'bg-white text-black'
                        : 'bg-white/10 text-white/60'
                    }`}
                  >
                    {tier === 'must' ? '重要紧急' : '普通待办'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                {[15, 25, 45, 60].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setQuickDuration(m)}
                    className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                      quickDuration === m ? 'bg-blue-500/25 text-blue-300' : 'bg-white/10 text-white/55'
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={captureBusy}
                onClick={() => cameraRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-[16px] bg-white/10 py-3.5 text-[14px] font-medium text-white active:scale-[0.98] disabled:opacity-45"
              >
                <span className="material-icons-round text-[19px]">photo_camera</span>
                <span>{captureBusy ? '上传中…' : '拍照存错题'}</span>
              </button>
              <button
                type="button"
                disabled={captureBusy}
                onClick={() => albumRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-[16px] bg-white/10 py-3.5 text-[14px] font-medium text-white active:scale-[0.98] disabled:opacity-45"
              >
                <span className="material-icons-round text-[19px]">photo_library</span>
                <span>从相册选图</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Apple-Style Frosted Pill Tab Bar */}
      <nav
        style={{ bottom: 'calc(14px + env(safe-area-inset-bottom, 0px))' }}
        className="fixed left-1/2 z-40 flex w-[min(92vw,420px)] -translate-x-1/2 items-center justify-between rounded-[28px] bg-[#18181f]/88 px-2 py-2 shadow-[0_18px_50px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-3xl"
      >
        {(
          [
            { id: 'today', icon: 'today', label: '今天' },
            { id: 'cue', icon: 'style', label: '错题' },
            { id: 'ai', icon: 'auto_awesome', label: 'AI' },
            { id: 'focus', icon: 'timer', label: '专注' },
            { id: 'more', icon: 'person', label: '我的' },
          ] as Array<{ id: MobileTab; icon: string; label: string }>
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-1 flex-col items-center gap-0.5 rounded-[20px] py-1.5 transition-all active:scale-90 ${
                active ? 'bg-white/12 text-white' : 'text-white/45'
              }`}
            >
              <span className="material-icons-round text-[21px]">{item.icon}</span>
              <span className="text-[10px] font-medium">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
