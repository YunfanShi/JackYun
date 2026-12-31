'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import DesktopMarkdownRenderer from '@/components/ai/desktop-markdown-renderer';
import MobileAiWorkspace from '@/components/ai/mobile-ai-workspace';
import MobileDeskBoard from '@/components/mobile/mobile-desk-board';
import { captureRepositoryContext, workspaceStorage } from '@/lib/sync/repository';
import { parseLocalValue, persistLocalEdit } from '@/lib/sync/local-edit';
import { QUESTION_BANK_KEY, checkQuestionAnswer, emptyQuestionBank, emptyResponse, questionMatchesFilter, readQuestionBank, recordQuestionAttempt, type QuestionBankState, type QuestionResponse, type StudyQuestion } from '@/lib/learning/question-bank';
import type { LearningStatus } from '@/lib/learning/schedule-control';
import {
  createLanResilienceProbe,
  flushLanOutbox,
  getLanOutbox,
  retryBlockedLanMutations,
  discardLanMutation,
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
  scopeBucket?: string;
  priorityTier?: string;
  durationMinutes?: number;
  subject?: string;
  courseName?: string;
  courseColor?: string;
}

interface MobileCourse {
  id?: string;
  sessionId?: string;
  name?: string;
  shortName?: string;
  startTime?: string;
  endTime?: string;
  room?: string;
  color?: string;
}

type MobilePlanMode='quick'|'feynman'|'weak'|'exam';
interface MobileCueAnalytics {
  overview:{due:number;supported:number;weak:number};
  repair:{weekCount:number};
  plan:{subject:string;mode:MobilePlanMode;budget:number;selectedIds:string[];selectedCount:number;estimatedMinutes:number;remaining:number;forecast:{low:number;high:number};calibratedCount:number;nearestExam:{title:string;days:number}|null};
}
interface MobileCue {
  id: string;
  subjectName?: string;
  unit?: string;
  prompt: string;
  answer?: string;
  markingPoints?: string[];
  imageUrl?: string;
  images?: Array<string | { url?: string; alt?: string; placement?: string }>;
  status?: string;
  intervalDays?: number;
  nextReviewDate?: string;
  lastReviewedAt?: string;
}

interface MobileExam {
  id: string; title: string; subject: string; examDate: string; examTime?: string;
  location?: string; targetPapers: number; completedPapers: number; paperUnit?: string;
}
interface MobilePlanner {
  todayTasks?: MobileTask[]; backlogTasks?: MobileTask[]; weeklyPool?: MobileTask[];
  inboxTasks?: MobileTask[]; upcoming7DaysTasks?: MobileTask[];
  timetableContext?: { daySessions?: MobileCourse[] };
}
type StudySection = 'cue' | 'pq';
type CueScope = 'due' | 'library';
const CUE_PAGE_SIZE = 200;
const MAX_CUE_PAGES = 30;
function mobileId(prefix: string) {
  const words = new Uint32Array(4);
  window.crypto.getRandomValues(words);
  return prefix + '-' + Array.from(words, x => x.toString(16)).join('-');
}
function readCueImage(cue: MobileCue, answer = false): string[] {
  const images = (cue.images || []).flatMap(image => typeof image === 'string' ? (answer ? [] : [image]) :
    image.url && (image.placement === 'answer') === answer ? [image.url] : []);
  return Array.from(new Set([...(answer || !cue.imageUrl ? [] : [cue.imageUrl]), ...images]));
}
function examDays(date: string) {
  const today = todayYmd();
  return Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}

async function queryMobileCues(dueOnly: boolean, today: string) {
  const first = await sqlPost<{items: MobileCue[]; total: number}>({action:'query', dueOnly, today, limit:CUE_PAGE_SIZE, offset:0});
  if (!Array.isArray(first?.items) || !Number.isFinite(first.total)) throw new Error('知识卡返回格式异常');
  const items = new Map(first.items.map(cue => [cue.id, cue]));
  // Query fixed pages, never silently truncate the queue at the first 80 cards.
  for (let page=1; page < Math.min(MAX_CUE_PAGES, Math.ceil(first.total / CUE_PAGE_SIZE)); page++) {
    const next = await sqlPost<{items: MobileCue[]}>({action:'query', dueOnly, today, limit:CUE_PAGE_SIZE, offset:page*CUE_PAGE_SIZE});
    if (!Array.isArray(next?.items)) throw new Error('知识卡分页读取失败');
    next.items.forEach(cue => items.set(cue.id,cue));
  }
  return {items:[...items.values()], total:first.total};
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

export default function JackYunMobileAppPage() {
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => { setHydrated(true); }, []);
  const [tab, setTab] = useState<MobileTab>('today');
  const [deskBoardOpen, setDeskBoardOpen] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [hasDocumentStudio, setHasDocumentStudio] = useState(false);
  useEffect(() => {
    setHasDocumentStudio(typeof (window as Window & { JackYunAndroid?: { openDocumentStudio?: () => void } }).JackYunAndroid?.openDocumentStudio === 'function');
  }, []);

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
  const [planGroups, setPlanGroups] = useState<Record<string, MobileTask[]>>({});
  const [examTracks, setExamTracks] = useState<MobileExam[]>([]);
  const [examBusy, setExamBusy] = useState('');
  const [plannerError, setPlannerError] = useState('');
  const [examError, setExamError] = useState('');
  const todayLoadRef = useRef(0);
  const taskBusyRef = useRef(new Set<string>());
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
  const [dueTotal, setDueTotal] = useState<number | null>(null);
  const [cueError,setCueError] = useState('');
  const [cueLoading,setCueLoading] = useState(true);
  const [studySection,setStudySection] = useState<StudySection>('cue');
  const [cueScope,setCueScope] = useState<CueScope>('due');
  const [libraryCues,setLibraryCues] = useState<MobileCue[]>([]);
  const [libraryTotal,setLibraryTotal] = useState<number|null>(null);
  const [libraryBusy,setLibraryBusy] = useState(false);
  const [libraryError,setLibraryError] = useState('');
  const [cueDetail,setCueDetail] = useState<MobileCue|null>(null);
  const [cueDetailError,setCueDetailError] = useState('');
  const [cueDetailLoading,setCueDetailLoading] = useState(false);
  const [cueRecall,setCueRecall] = useState('');
  const reviewedIds = useRef(new Set<string>());
  const reviewRetry = useRef<{id:string; cueId:string; rating:1|2|3|4; reviewedAt:string; note:string}|null>(null);
  const activeCueIdRef = useRef('');
  const [cueSubjectFilter, setCueSubjectFilter] = useState<string>('ALL');
  const [cueSearch, setCueSearch] = useState<string>('');
  const [cueIndex, setCueIndex] = useState<number>(0);
  const [handoffCue, setHandoffCue] = useState<MobileCue | null>(null);
  const [cueRevealed, setCueRevealed] = useState<boolean>(false);
  const [cueReviewedCount, setCueReviewedCount] = useState<number>(0);
  const [cueRatingBusy, setCueRatingBusy] = useState<boolean>(false);
  const [cueSkipped, setCueSkipped] = useState<string[]>([]);
  const [cueAnalyticsOpen,setCueAnalyticsOpen]=useState(false);
  const [cueAnalytics,setCueAnalytics]=useState<MobileCueAnalytics|null>(null);
  const [cuePlanMode,setCuePlanMode]=useState<MobilePlanMode>('feynman');
  const [cuePlanBudget,setCuePlanBudget]=useState(15);
  const [cuePlanIds,setCuePlanIds]=useState<string[]|null>(null);
  const [cuePlanLoading,setCuePlanLoading]=useState(false);
  const [cuePlanError,setCuePlanError]=useState('');
  useEffect(()=>{
    if(tab!=='cue'||studySection!=='cue'||!online||!cueAnalyticsOpen)return;
    let cancelled=false;
    setCuePlanLoading(true);setCuePlanError('');
    void sqlPost<MobileCueAnalytics>({action:'cue-learning-analytics',mode:cuePlanMode,budget:cuePlanBudget,subject:cueSubjectFilter==='ALL'?'':cueSubjectFilter}).then(result=>{
      if(cancelled)return;
      if(!result?.plan)throw new Error('Mac 尚未返回学习计划');
      setCueAnalytics(result);
    }).catch(()=>{if(!cancelled)setCuePlanError('学习分析未同步，请检查 Mac 版本或连接。');}).finally(()=>{if(!cancelled)setCuePlanLoading(false);});
    return()=>{cancelled=true;};
  },[tab,studySection,online,cueAnalyticsOpen,cuePlanMode,cuePlanBudget,cueSubjectFilter,cueReviewedCount,cueSkipped.length]);

  const skipStorageKey = 'jy:mobile-quick-skip:' + todayYmd();
  useEffect(() => {
    try { const ids = JSON.parse(localStorage.getItem(skipStorageKey) || '[]'); if (Array.isArray(ids)) setCueSkipped(ids.filter(id => typeof id === 'string')); } catch {}
  }, [skipStorageKey]);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const albumRef = useRef<HTMLInputElement | null>(null);
  const [captureBusy, setCaptureBusy] = useState<boolean>(false);
  const [capturePending,setCapturePending] = useState<File[]>([]);
  const [captureError,setCaptureError] = useState('');
  const [captureProgress,setCaptureProgress] = useState('');
  const captureLock = useRef(false);

  // Send selected study context as an editable prompt instead of auto-submitting it.
  const [mobileAiPrompt, setMobileAiPrompt] = useState<{text:string;key:number} | null>(null);

  // Focus & Music Remote
  const [focusPresetMin, setFocusPresetMin] = useState<number>(25);
  const [focusLeftSec, setFocusLeftSec] = useState<number>(25 * 60);
  const [focusRunning, setFocusRunning] = useState<boolean>(false);
  const focusDeadline = useRef<number|null>(null);
  const [focusTask, setFocusTask] = useState<MobileTask | null>(null);
  const [musicTrack, setMusicTrack] = useState<{ title?: string; artist?: string; playing?: boolean } | null>(null);

  // Trash, Theme & Transfer Hub
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [restoringId, setRestoringId] = useState<string>('');
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>('dark');
  const [outboxCount, setOutboxCount] = useState<number>(0);
  const [blockedOutbox,setBlockedOutbox]=useState<ReturnType<typeof getLanOutbox>>([]);
  const [sessionExpired,setSessionExpired]=useState(false);
  const [showSyncIssues,setShowSyncIssues]=useState(false);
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
    const run = ++todayLoadRef.current;
    const cached = readLanMobileSnapshot();
    if (!hasLoadedTasksRef.current && cached) {
      setTasks(cached.tasks as MobileTask[]);
      setCourses(cached.courses as MobileCourse[]);
      setDueCues((cached.dueCues as MobileCue[]).filter(cue => !reviewedIds.current.has(cue.id)));
      setLoadingToday(false);
    } else if (!hasLoadedTasksRef.current) setLoadingToday(true);
    if (manual) setRefreshingToday(true);
    setCueLoading(true);
    const today = todayYmd();
    const plannerPromise = sqlPost<MobilePlanner>({ action: 'task-planner-state', date: today });
    const cuePromise = queryMobileCues(true, today);
    const examsPromise = sqlPost<MobileExam[]>({ action: 'exam-track-list' });
    const [planner,cues,exam] = await Promise.allSettled([plannerPromise,cuePromise,examsPromise]);
    if (todayLoadRef.current !== run) return;
    let tList: MobileTask[] | null = null, courseList: MobileCourse[] | null = null, cList: MobileCue[] | null = null;
    if (planner.status === 'fulfilled' && Array.isArray(planner.value?.todayTasks) && Array.isArray(planner.value?.timetableContext?.daySessions)) {
      const validTasks = (list?: MobileTask[]) => (list || []).filter(t => t.status !== 'cancelled');
      tList = validTasks(planner.value.todayTasks);
      courseList = planner.value.timetableContext.daySessions;
      hasLoadedTasksRef.current = true;
      setTasks(tList);
      setCourses(courseList);
      setPlanGroups({ '逾期':validTasks(planner.value.backlogTasks), '本周任务池':validTasks(planner.value.weeklyPool), '收集箱':validTasks(planner.value.inboxTasks), '未来 7 天':validTasks(planner.value.upcoming7DaysTasks) });
      setPlannerError('');
    } else setPlannerError('计划同步失败，当前数据可能不是最新。');
    if (cues.status === 'fulfilled') {
      cList = cues.value.items.filter(c => !reviewedIds.current.has(c.id));
      const suppressed = cues.value.items.length - cList.length;
      setDueCues(cList);
      setDueTotal(Math.max(0,cues.value.total - suppressed));
      setCueError(cues.value.items.length < cues.value.total ? '本次仅加载部分卡片，请刷新以核对剩余。' : '');
    } else setCueError('知识卡同步失败，当前显示已加载的卡片。');
    if (exam.status === 'fulfilled' && Array.isArray(exam.value)) {
      setExamTracks(exam.value);
      setExamError('');
    } else setExamError('暂时无法读取考试安排');
    if (tList && courseList && cList) saveLanMobileSnapshot({tasks:tList,courses:courseList,dueCues:cList});
    if (manual) showNotice(tList && cList ? `已刷新 · ${tList.length} 项待办 · ${cList.length} 张已加载知识卡` : '部分同步未完成，已保留现有数据');
    setLoadingToday(false); setRefreshingToday(false); setCueLoading(false);
  }, [showNotice]);

  const loadLibrary = useCallback(async () => {
    setLibraryBusy(true); setLibraryError('');
    try {
      const result = await queryMobileCues(false,todayYmd());
      setLibraryCues(result.items);setLibraryTotal(result.total);
      if (result.items.length < result.total) setLibraryError('仅加载部分知识卡，请刷新以核对。');
    } catch { setLibraryError('知识库读取失败，保留已加载数据'); }
    finally { setLibraryBusy(false); }
  }, []);

  useEffect(() => { if (tab === 'cue' && cueScope === 'library' && studySection === 'cue' && libraryTotal === null && !libraryBusy && !libraryError) void loadLibrary(); }, [tab,cueScope,studySection,libraryTotal,libraryBusy,libraryError,loadLibrary]);

  const loadMusic = useCallback(async () => {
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
    const onOutbox = () => {
      const items=getLanOutbox();setOutboxCount(items.length);setBlockedOutbox(items.filter(item=>item.blocked));
    };
    onOutbox();
    const onOnline = () => {
      void checkConnectivity();
      void flushLanOutbox().then((fl) => {
        setOutboxCount(fl.remaining);setBlockedOutbox(getLanOutbox().filter(item=>item.blocked));
        if (fl.flushed > 0) showNotice(`恢复连接，已补传 ${fl.flushed} 项操作`);
      });
    };
    window.addEventListener('jackyun-lan-outbox-changed', onOutbox);
    window.addEventListener('online', onOnline);
    const probe = createLanResilienceProbe(
      (st) => {
        setOnline(st.online);
        setSessionExpired(Boolean(st.sessionExpired));
        setLinkQuality(st.quality);
        setLatencyMs(st.latencyMs);
        setReconnectAttempt(st.reconnectAttempt);
        setNextRetrySec(st.nextRetrySec);
      },
      () => {
        showNotice('已自动重连 Mac 本地服务器');
        void flushLanOutbox().then((fl) => {
          setOutboxCount(fl.remaining);setBlockedOutbox(getLanOutbox().filter(item=>item.blocked));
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
    void loadMusic();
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
  }, [checkConnectivity, loadTodayData, loadMusic, showNotice]);

  useEffect(() => {
    const names: Record<MobileTab, string> = {
      today: '查看今日待办',
      cue: '复习知识卡',
      ai: '使用 AI 对话',
      focus: '专注与音乐遥控',
      more: '浏览工作台',
    };
    reportActivity(names[tab], `/m#${tab}`);
    if (tab === 'more') void loadTrash();
    if (tab === 'focus') void loadMusic();
  }, [tab, reportActivity, loadTrash, loadMusic]);

  useEffect(() => {
    if (!focusRunning) {focusDeadline.current=null;return;}
    if (focusDeadline.current===null) focusDeadline.current=Date.now()+focusLeftSec*1000;
    const tick = () => {
      if (focusDeadline.current===null) return;
      const remaining=Math.max(0,Math.ceil((focusDeadline.current-Date.now())/1000));
      setFocusLeftSec(remaining);
      if (remaining===0) {
        focusDeadline.current=null;setFocusRunning(false);
        if (focusTask) {
          void sqlPost({action:'task-log-focus',id:focusTask.id,minutes:focusPresetMin,completedPomodoro:true}).then(()=>showNotice('专注已完成，时长已记录')).catch(()=>showNotice('专注已完成，但 Mac 尚未确认记录'));
        } else showNotice('本轮专注已完成');
        reportActivity('完成一轮专注',`${focusPresetMin} 分钟`);
      }
    };
    const id=window.setInterval(tick,250);
    window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);tick();
    return ()=>{window.clearInterval(id);window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',tick);};
  }, [focusRunning,focusTask,focusPresetMin,showNotice,reportActivity]);

  const updateTask = async (task: MobileTask, patch: Partial<MobileTask>, label: string) => {
    if (taskBusyRef.current.has(task.id)) return;
    taskBusyRef.current.add(task.id);
    const apply = (value: Partial<MobileTask>) => {
      setTasks(prev=>prev.map(t=>t.id===task.id ? {...t,...value}:t));
      setPlanGroups(prev=>Object.fromEntries(Object.entries(prev).map(([name,list])=>[name,list.map(t=>t.id===task.id?{...t,...value}:t)])));
    };
    apply(patch);
    try {
      const res = await lanSqlMutate({action:'task-update',id:task.id,patch},label);
      showNotice(res.queued ? '已暂存到离线同步队列' : label);
      if (!res.queued) reportActivity(label,task.title);
      if (patch.date && !res.queued) void loadTodayData();
    } catch (error) {
      apply(task);
      showNotice(error instanceof Error ? error.message : '修改失败，已恢复原任务');
    } finally { taskBusyRef.current.delete(task.id); }
  };
  const toggleTaskDone = (task: MobileTask) => updateTask(task,{status:task.status==='done'?'todo':'done'},task.status==='done'?'恢复待办':'完成待办');
  const toggleTaskPriority = (task: MobileTask) => updateTask(task,{priorityTier:task.priorityTier==='must'?'should':'must'},task.priorityTier==='must'?'取消重要':'标记重要');
  const deleteTask = async (task: MobileTask) => {
    if (taskBusyRef.current.has(task.id)) return;
    taskBusyRef.current.add(task.id);
    try {
      const res = await lanSqlMutate({action:'task-delete',id:task.id},`删除任务：${task.title}`);
      setTasks(prev=>prev.filter(t=>t.id!==task.id));
      setPlanGroups(prev=>Object.fromEntries(Object.entries(prev).map(([name,list])=>[name,list.filter(t=>t.id!==task.id)])));
      showNotice(res.queued ? '删除操作已暂存' : '已移入回收站');
    } catch(error) { showNotice(error instanceof Error ? error.message : '删除失败，任务已保留'); }
    finally { taskBusyRef.current.delete(task.id); }
  };

  const bumpExam = async (exam:MobileExam) => {
    if (examBusy || !online) return;
    setExamBusy(exam.id);
    try {
      const result = await sqlPost<MobileExam>({action:'exam-track-bump-papers',id:exam.id,delta:1});
      if (!result || result.id !== exam.id) throw new Error('未确认考试进度');
      setExamTracks(prev=>prev.map(item=>item.id===exam.id?result:item));
      showNotice('已记录试卷完成进度');
    } catch { showNotice('未确认进度，请刷新后核对，不要重复提交。'); void loadTodayData(); }
    finally {setExamBusy('');}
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
        id: mobileId('task'),
        title: String(parsed?.title || text),
        date: String(parsed?.date || today),
        scopeBucket: String(parsed?.scopeBucket || 'today'),
        priorityTier: quickPriority,
        durationMinutes: quickDuration,
        subject: String(parsed?.subject || ''),
        courseName: String(parsed?.courseName || parsed?.subject || ''),
      };
      const res = await lanSqlMutate({ action: 'task-create', tasks: [item] }, `添加待办：${item.title}`);
      setQuickTaskInput('');
      setQuickPriority('should');
      setQuickDuration(25);
      setQuickSheetOpen(false);
      if (res.queued) {
        if (item.date === today && item.scopeBucket === 'today') setTasks((prev) => [{ status: 'todo', ...item }, ...prev]);
        else setPlanGroups(prev=>({...prev,'本机待同步':[...(prev['本机待同步']||[]),{status:'todo',...item}]}));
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

  const handleCameraFiles = (files: File[]) => {
    if (!files.length || captureLock.current) return;
    setCapturePending(prev=>[...prev,...files]);
    setCaptureError('');
    setQuickSheetOpen(false);
    if (cameraRef.current) cameraRef.current.value = '';
    if (albumRef.current) albumRef.current.value = '';
  };

  const uploadCapture = async () => {
    if (!capturePending.length || captureLock.current) return;
    captureLock.current=true;setCaptureBusy(true);setCaptureError('');
    const pending=[...capturePending];
    let sent=0;
    try {
      for (const file of pending) {
        setCaptureProgress(`${sent+1}/${pending.length} · ${file.name}`);
        const transfer = uploadFileToMacLan(file,(p)=>setCaptureProgress(`${sent+1}/${pending.length} · ${p.percent}%`));
        // Bound a stalled network transfer without dropping any unsent image.
        const timeout=window.setTimeout(()=>transfer.abort(),120_000);
        const result = await transfer.promise.finally(()=>window.clearTimeout(timeout));
        if (!result.ok) throw new Error(result.error || '照片上传未获确认');
        sent++;
        setCapturePending(prev=>prev.filter(item=>item!==file));
      }
      reportActivity('上传错题素材',`${sent} 张原图`);
      showNotice(`已传输 ${sent} 张照片到 Mac 下载目录，未新增 CUE`);
    } catch(error) {setCaptureError(error instanceof Error ? error.message : '上传失败，保留未确认的照片');}
    finally {captureLock.current=false;setCaptureBusy(false);setCaptureProgress('');}
  };

  const handoffLoaded = useRef(false);
  useEffect(() => {
    if (handoffLoaded.current) return;
    handoffLoaded.current = true;
    const params = new URLSearchParams(window.location.search);
    const cueId = params.get('cueId');
    if (params.has('conv')) setTab('ai');
    if (!cueId) return;
    setTab('cue');setStudySection('cue');setCueScope('due');
    void sqlPost<MobileCue | null>({action:'cue-get',id:cueId}).then(cue => {
      if (!cue || cue.id !== cueId) { showNotice('未找到接力知识卡'); return; }
      setHandoffCue(cue); setCueIndex(0); setCueSubjectFilter('ALL'); setCueSearch('');setCueRevealed(false);
      showNotice('已打开接力知识卡');
    }).catch(() => showNotice('暂时无法加载接力知识卡'));
  }, [showNotice]);

  const sendCueHandoff = async (cue: MobileCue) => {
    try {
      const bytes = new Uint32Array(4); window.crypto.getRandomValues(bytes);
      const opId = 'handoff-' + [...bytes].map(x=>x.toString(16)).join('-');
      const response = await fetch('/__desktop/v1/offline-pack/push', {
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({handoffs:[{opId,kind:'cue',targetId:cue.id,label:cue.prompt,updatedAt:new Date().toISOString(),source:'mobile'}]})
      });
      const result = await response.json().catch(()=>({}));
      if (!response.ok || !result.ok || !result.acknowledged?.handoffs?.includes(opId)) throw new Error('未确认接力');
      showNotice('已发送到 Mac 学习接力');
    } catch {showNotice('接力未确认，请检查 Mac 连接。');}
  };

  const scopedCues = cueScope === 'library' ? libraryCues : dueCues;
  const cueSubjects = useMemo(() => ['ALL',...Array.from(new Set(scopedCues.map(c=>c.subjectName).filter((v):v is string=>Boolean(v))))], [scopedCues]);
  const filteredCues = useMemo(() => {
    if (handoffCue) return [handoffCue];
    const available = scopedCues.filter(c => !cueSkipped.includes(c.id) && (cueScope !== 'due' || !cuePlanIds || cuePlanIds.includes(c.id)));
    if(cuePlanIds && cueScope === 'due') available.sort((a,b)=>cuePlanIds.indexOf(a.id)-cuePlanIds.indexOf(b.id));
    const bySubj = cueSubjectFilter === 'ALL' ? available : available.filter(c=>c.subjectName===cueSubjectFilter);
    const q=cueSearch.trim().toLowerCase();
    return q ? bySubj.filter(c=>[c.prompt,c.answer,c.unit,c.subjectName].some(v=>v?.toLowerCase().includes(q))) : bySubj;
  }, [scopedCues,cueSubjectFilter,cueSearch,handoffCue,cueSkipped,cueScope,cuePlanIds]);
  const cueRow = filteredCues[cueIndex] || filteredCues[0] || null;
  const activeCue = cueDetail?.id === cueRow?.id ? cueDetail : cueRow;
  activeCueIdRef.current = cueRow?.id || '';
  useEffect(() => {
    let cancelled=false;
    setCueDetail(null);setCueDetailError('');setCueRevealed(false);setCueRecall('');
    if (!cueRow || tab !== 'cue' || studySection !== 'cue') {setCueDetailLoading(false);return;}
    if (handoffCue?.id===cueRow.id) {setCueDetail(handoffCue);setCueDetailLoading(false);return;}
    setCueDetailLoading(true);
    void sqlPost<MobileCue|null>({action:'cue-get',id:cueRow.id}).then(detail=>{
      if(cancelled)return;
      if (!detail || detail.id!==cueRow.id) throw new Error('卡片不存在');
      setCueDetail(detail);
    }).catch(()=>{if(!cancelled)setCueDetailError('未能加载完整卡片，请重新连接后重试，暂不评分。');}).finally(()=>{if(!cancelled)setCueDetailLoading(false);});
    return ()=>{cancelled=true;};
  }, [cueRow?.id,tab,studySection,handoffCue,online]);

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
    const prompt = `请检查我对这条知识点的独立回忆，判断问题是概念、适用条件还是表达。先给一个最小必要提示，不提供完整答案；我明确要求时再完整讲解。不要新增练习题。\n\n科目：${cue.subjectName || '未分类'}${cue.unit ? ` · ${cue.unit}` : ''}\n知识卡：${cue.prompt}\n我的回忆：${cueRecall.trim() || '尚未填写'}${cueRevealed && cue.answer ? `\n参考答案：${cue.answer}` : ''}`;
    setTab('ai');setMobileAiPrompt({text:prompt,key:Date.now()});
  };

  const changeCueSkip = async (id: string, skip: boolean) => {
    if (cueRatingBusy || !online) return;
    setCueRatingBusy(true);
    try {
      const result = await sqlPost<MobileCue>({ action: 'cue-update', id, patch: { reviewSkippedOn: skip ? todayYmd() : null } });
      if (!result || result.id !== id) throw new Error('Mac 未确认知识卡更新');
      const ids = skip ? Array.from(new Set([...cueSkipped, id])) : cueSkipped.filter(value => value !== id);
      setCueSkipped(ids);
      try { localStorage.setItem(skipStorageKey, JSON.stringify(ids)); } catch {}
      setHandoffCue(null); setCueIndex(0); setCueDetail(null); setCueRevealed(false); setCueRecall('');
      if (skip) {
        if (dueCues.some(c => c.id === id)) setDueTotal(total => total === null ? null : Math.max(0, total - 1));
        setDueCues(prev => prev.filter(c => c.id !== id));
      }
      showNotice(skip ? '已暂缓今日复习，不计评分' : '已恢复今日待复习');
      await loadTodayData();
    } catch (e) { showNotice(e instanceof Error ? e.message : 'Mac 暂未确认操作'); }
    finally { setCueRatingBusy(false); }
  };

  const rateActiveCue = async (rating: 1 | 2 | 3 | 4) => {
    if (!activeCue || cueRatingBusy || !cueRevealed || !cueDetail || cueDetail.id !== activeCue.id) return;
    setCueRatingBusy(true);
    const labelMap = {1:'未记起',2:'部分记起',3:'完整记起',4:'熟练'};
    const statusMap = {1:'unclear',2:'partial',3:'stable',4:'stable'} as const;
    const review = reviewRetry.current?.cueId===activeCue.id && reviewRetry.current.rating===rating ? reviewRetry.current : {
      id:mobileId('review'),cueId:activeCue.id,rating,reviewedAt:new Date().toISOString(),note:cueRecall.trim()
    };
    reviewRetry.current=review;
    try {
      const res = await lanSqlMutate({action:'cue-review',review:{...review,grade:rating,status:statusMap[rating],preserveNewer:true,mode:'mobile-flashcard'}},`知识卡评分 (${labelMap[rating]})`);
      if (res.queued) showNotice('评分已暂存，重新连接后同步');
      else reportActivity(`复习知识卡 (${labelMap[rating]})`,activeCue.subjectName || activeCue.prompt.slice(0,20));
      reviewRetry.current=null;
      const removedFromDue=dueCues.some(c=>c.id===activeCue.id);
      reviewedIds.current.add(activeCue.id);
      if (removedFromDue) setDueTotal(total=>total===null?null:Math.max(0,total-1));
      setCueReviewedCount(n=>n+1);
      setDueCues(prev=>prev.filter(c=>c.id!==activeCue.id));
      setLibraryCues(prev=>prev.map(c=>c.id===activeCue.id?{...c,status:statusMap[rating],lastReviewedAt:review.reviewedAt}:c));
      if (activeCueIdRef.current===activeCue.id) {setHandoffCue(null);setCueRevealed(false);setCueRecall('');if(cueScope==='due'){setCueDetail(null);setCueIndex(0);}else setCueIndex(i=>(i+1)%Math.max(1,filteredCues.length));}
    } catch (error) {showNotice(error instanceof Error ? error.message : '评分未获确认，已保留卡片');}
    finally {setCueRatingBusy(false);}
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
      window.setTimeout(() => void loadMusic(), 450);
    } catch {
      showNotice('控制失败，请确认 Mac 已打开音乐播放器');
    }
  };

  const toggleFocusSession = async () => {
    const next = !focusRunning;
    if (next && focusLeftSec<=0) {setFocusLeftSec(focusPresetMin*60);focusDeadline.current=Date.now()+focusPresetMin*60_000;}
    if (!next && focusDeadline.current!==null) setFocusLeftSec(Math.max(0,Math.ceil((focusDeadline.current-Date.now())/1000)));
    setFocusRunning(next);
    reportActivity(next ? '开启专注' : '暂停专注', `${focusPresetMin}m`);
    try {
      const response = await fetch('/__desktop/v1/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          next
            ? { action: 'start', minutes: Math.max(1, Math.ceil(focusLeftSec / 60)), label: focusTask?.title || `手机专注 ${focusPresetMin}m` }
            : { action: 'stop' },
        ),
      });
      if (!response.ok) throw new Error('Mac 未确认专注状态');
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
      }}
      data-jy-mobile-workbench data-jy-mobile-ready={hydrated ? "ready" : "pending"} className="relative min-h-[100dvh] overflow-x-hidden pb-[calc(102px_+_env(safe-area-inset-bottom,0px))] min-[600px]:pb-6 bg-[#10111a] text-[#f5f5f7] antialiased selection:bg-blue-500/30"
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
        onChange={(e) => handleCameraFiles(Array.from(e.target.files || []))}
      />
      <input
        ref={albumRef}
        type="file"
        multiple
        accept="image/*"
        className="sr-only"
        onChange={(e) => handleCameraFiles(Array.from(e.target.files || []))}
      />
      <input
        ref={fileTransferRef}
        type="file"
        className="sr-only"
        onChange={(e) => void handleStreamingUpload(e.target.files?.[0] || null)}
      />

      {/* Smart Data Wait / Reconnect / Weak-Network / Offline Queue Status Pill */}
      {(syncStageText || !online || linkQuality === 'weak' || outboxCount !== 0) && (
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
            {sessionExpired ? '配对会话已失效，请重新配对' : outboxCount < 0 ? '离线队列无法读取，请检查存储' : blockedOutbox.length ? `${blockedOutbox.length} 项同步需处理 · ${Math.max(0,outboxCount-blockedOutbox.length)} 项待补传` : !online
              ? `连接断开 · 第 ${Math.max(1, reconnectAttempt)} 次重连 (${nextRetrySec}s)…`
              : syncStageText
                ? syncStageText
                : outboxCount > 0
                  ? `待补传 ${outboxCount} 项操作 · 自动同步中`
                  : `弱网保护中 · ${latencyMs ?? '--'}ms`}
          </span>
          {blockedOutbox.length>0 && <button type="button" onClick={()=>setShowSyncIssues(true)} className="shrink-0 rounded-full bg-amber-500/20 px-3 py-1 text-sm">处理</button>}
          {(!online || outboxCount > blockedOutbox.length) && (
            <button
              type="button"
              onClick={() => {
                probeRef.current?.triggerNow();
                if (outboxCount > 0) {
                  void flushLanOutbox().then((fl) => {
                    setOutboxCount(fl.remaining);setBlockedOutbox(getLanOutbox().filter(item=>item.blocked));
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

      {showSyncIssues && <div role="dialog" aria-label="处理同步问题" className="fixed inset-0 z-[95] flex items-end justify-center bg-black/65 p-4 sm:items-center"><div className="w-full max-w-lg space-y-4 rounded-3xl bg-[#1b1b22] p-5"><div className="flex justify-between"><h2 className="font-semibold">同步待处理</h2><button type="button" onClick={()=>setShowSyncIssues(false)} className="min-h-11 px-3 text-white/60">关闭</button></div><p className="text-sm text-white/60">Mac 未确认以下操作。核对目标数据后再重试，或明确放弃本地操作。</p><div className="max-h-[50vh] space-y-2 overflow-auto">{blockedOutbox.map(item=><div key={item.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 p-3"><div className="min-w-0"><p className="break-words text-sm">{item.label}</p><span className="text-xs text-amber-300">需处理 · {item.blocked}</span></div><button type="button" onClick={()=>{if(window.confirm('确定放弃该未同步操作？此操作不会撤销 Mac 已经保存的内容。')){discardLanMutation(item.id);void loadTodayData();}}} className="min-h-11 shrink-0 px-3 text-sm text-rose-300">放弃</button></div>)}</div><button type="button" disabled={!online} onClick={()=>{retryBlockedLanMutations();void flushLanOutbox().then(fl=>{setOutboxCount(fl.remaining);setBlockedOutbox(getLanOutbox().filter(item=>item.blocked));void loadTodayData();});}} className="min-h-12 w-full rounded-xl bg-blue-500 disabled:opacity-40">重试待处理操作</button></div></div>}
      {capturePending.length>0 && <div role="dialog" aria-label="上传学习素材" className="fixed inset-0 z-[90] flex items-end justify-center bg-black/65 p-3 backdrop-blur-sm sm:items-center">
        <div className="w-full max-w-lg rounded-3xl bg-[#1b1b22] p-5 text-white">
          <h2 className="text-lg font-semibold">上传学习素材</h2>
          <p className="mt-1 text-xs text-white/55">原始照片传输到 Mac 下载目录，供整理到 PQ 或笔记。不自动生成 CUE。</p>
          <div className="my-4 max-h-[40vh] space-y-2 overflow-y-auto">{capturePending.map((file,i)=><div key={`${file.name}:${i}`} className="flex items-center justify-between gap-2 rounded-xl bg-white/5 p-3 text-sm"><span className="min-w-0 break-all">{i+1}. {file.name}</span><button type="button" disabled={captureBusy} onClick={()=>setCapturePending(prev=>prev.filter((_,idx)=>idx!==i))} className="min-h-10 shrink-0 px-2 text-xs text-white/50">移除</button></div>)}</div>
          {captureError&&<p role="alert" className="mb-4 text-sm text-rose-300">{captureError}。未确认的照片可重试；若网络在 Mac 保存后中断，请先核对收集箱。</p>}
          {captureProgress&&<p className="mb-3 text-sm text-blue-300">{captureProgress}</p>}
          <div className="grid grid-cols-2 gap-2"><button type="button" disabled={captureBusy} onClick={()=>cameraRef.current?.click()} className="min-h-12 rounded-xl bg-white/10">继续拍照</button><button type="button" disabled={captureBusy} onClick={()=>albumRef.current?.click()} className="min-h-12 rounded-xl bg-white/10">添加相册</button></div>
          <div className="mt-3 flex gap-2"><button type="button" disabled={captureBusy} onClick={()=>setCapturePending([])} className="min-h-12 rounded-xl bg-white/5 px-4">取消</button><button type="button" disabled={captureBusy||!online} onClick={()=>void uploadCapture()} className="min-h-12 flex-1 rounded-xl bg-blue-500 font-medium disabled:opacity-40">{captureBusy?'传输中…':online?`上传 ${capturePending.length} 张原图`:'等待连接 Mac'}</button></div>
        </div>
      </div>}
      {/* iOS-Style Floating Pill Toast */}
      {toast && (
        <div className="fixed left-1/2 top-5 z-50 -translate-x-1/2 rounded-full bg-[#24242b]/95 px-4 py-2 text-[13px] font-medium text-white shadow-[0_12px_36px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
          {toast}
        </div>
      )}

      {/* Main Content Container */}
      <main className="relative mx-auto max-w-[560px] px-4 pt-4 min-[600px]:ml-[96px] min-[600px]:mr-0 min-[600px]:max-w-none min-[600px]:px-6 min-[600px]:pt-6 min-[900px]:ml-[184px] min-[900px]:px-8 min-[1440px]:px-12">
        {/* Apple iOS Large Title Header */}
        <header className="mb-5 flex items-center justify-between gap-3 border-b border-white/[.08] pb-4 min-[600px]:pb-5">
          <div>
            <div className="text-[12px] font-medium text-white/45">{hydrated ? todayFriendlyDate() : "JackYun"}</div>
            <h1 className="mt-0.5 text-[30px] font-bold leading-tight tracking-[-0.03em] text-white">
              {tab === 'today' && '今天'}
              {tab === 'cue' && '学习'}
              {tab === 'ai' && 'AI 助手'}
              {tab === 'focus' && '专注'}
              {tab === 'more' && '工作台'}
            </h1>
          </div>
          <div className="mb-1 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDeskBoardOpen(true)}
              aria-label="打开 Mac 桌面副屏看板"
              className="flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-1.5 text-[11.5px] font-semibold text-indigo-200 ring-1 ring-indigo-400/25 transition-transform active:scale-95"
            >
              <span className="material-icons-round text-[15px]">dashboard_customize</span>
              <span>副屏看板</span>
            </button>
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
          <div className="space-y-6 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start min-[900px]:gap-5 min-[900px]:space-y-0">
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
                    <span>{dueTotal===null?'—':dueTotal} 张知识卡待复习</span>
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
                  onClick={() => {setStudySection('cue');setCueScope('due');setTab('cue');}}
                  className="flex items-center justify-center gap-1.5 rounded-[16px] bg-white py-2.5 text-[13px] font-semibold text-black transition-transform active:scale-[0.97]"
                >
                  <span className="material-icons-round text-[17px]">style</span>
                  <span>复习知识卡 ({dueTotal===null?'—':dueTotal})</span>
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
                      key={c.sessionId || c.id || idx}
                      className="min-w-[148px] shrink-0 rounded-[20px] bg-[#16161b] p-3.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color || '#3b82f6' }} />
                        <span className="font-mono text-[11px] text-white/50">{c.startTime || '--:--'}–{c.endTime || '--:--'}</span>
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

              {plannerError && <p role="status" className="mb-2 rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300">{plannerError}</p>}
              {loadingToday ? (
                <div className="rounded-[22px] bg-[#16161b] py-12 text-center text-[13px] text-white/45">正在同步…</div>
              ) : todoTasks.length === 0 ? (
                <div className="rounded-[22px] bg-[#16161b] px-5 py-10 text-center">
                  <div className="text-[15px] font-semibold text-white">{plannerError ? '暂无可确认的待办数据' : '今日待办已清空'}</div>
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
                            focusDeadline.current=Date.now()+mins*60_000;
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
            {Object.entries(planGroups).filter(([,list])=>list.length).map(([name,list])=>(
              <details key={name} className="rounded-[22px] bg-[#16161b] p-4">
                <summary className="cursor-pointer text-sm font-semibold">{name} · {list.length}</summary>
                <div className="mt-3 divide-y divide-white/10">{list.map(task=>(
                  <div key={task.id} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1"><p className="break-words text-sm">{task.title}</p><p className="text-xs text-white/45">{task.date || '未安排'} · {task.durationMinutes || 25} 分钟</p></div>
                    {task.status !== 'done' && <button type="button" onClick={()=>void updateTask(task,{date:todayYmd(),scopeBucket:'today'},'安排到今天')} className="min-h-11 shrink-0 rounded-xl bg-blue-500/15 px-3 text-xs text-blue-300">安排今天</button>}
                    <button type="button" onClick={()=>void toggleTaskDone(task)} className="min-h-11 shrink-0 rounded-xl bg-white/10 px-3 text-xs">{task.status==='done'?'恢复':'完成'}</button>
                  </div>
                ))}</div>
              </details>
            ))}
            <section className="space-y-2.5">
              <h2 className="px-1 text-[15px] font-semibold">考试与试卷计划</h2>
              {examError && <p className="text-xs text-amber-300">{examError}</p>}
              {!examError && examTracks.length===0 && <p className="rounded-xl bg-[#16161b] p-4 text-sm text-white/50">暂无考试安排</p>}
              {examTracks.map(exam=>{
                const days=examDays(exam.examDate);
                const pct=exam.targetPapers>0?Math.min(100,Math.round(exam.completedPapers/exam.targetPapers*100)):0;
                return <article key={exam.id} className="rounded-[22px] bg-[#16161b] p-4">
                  <div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{exam.title}</h3><p className="mt-1 text-xs text-white/50">{exam.subject} · {exam.examDate} {exam.examTime} {exam.location}</p></div><span className="whitespace-nowrap rounded-full bg-sky-500/15 px-2.5 py-1 text-xs text-sky-200">{days<0?'已过期':days===0?'今天考试':`还有 ${days} 天`}</span></div>
                  <div className="mt-4 flex justify-between text-xs text-white/60"><span>真题完成</span><span>{exam.completedPapers}/{exam.targetPapers} {exam.paperUnit||'套'}</span></div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-sky-400" style={{width:`${pct}%`}}/></div>
                  <button type="button" disabled={!online||Boolean(examBusy)} onClick={()=>void bumpExam(exam)} className="mt-3 min-h-11 rounded-xl bg-white/10 px-4 text-sm disabled:opacity-40">{examBusy===exam.id?'确认中…':'记录完成一套'}</button>
                </article>;
              })}
            </section>
          </div>
        )}

        {/* ==================== TAB 2: CUE FLASHCARDS (Duolingo / Anki iOS) ==================== */}
        {tab === 'cue' && <div className="mb-4 grid grid-cols-2 rounded-2xl bg-[#16161b] p-1">
          {(['cue','pq'] as const).map(section=><button key={section} type="button" onClick={()=>setStudySection(section)} className={`min-h-11 rounded-xl text-sm font-semibold ${studySection===section?'bg-white text-black':'text-white/65'}`}>{section==='cue'?'CUE 知识复习':'PQ 独立练习'}</button>)}
        </div>}
        <MobileQuestionPractice active={tab==='cue' && studySection==='pq'} notify={showNotice} />
        {tab === 'cue' && studySection==='cue' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-2">{(['due','library'] as const).map(scope=><button key={scope} type="button" disabled={cueRatingBusy} onClick={()=>{setCueScope(scope);setCuePlanIds(null);setCueSubjectFilter('ALL');setCueSearch('');setCueIndex(0);setHandoffCue(null);setCueRevealed(false);}} className={`min-h-11 rounded-xl px-3 text-sm ${cueScope===scope?'bg-blue-500/20 text-blue-200':'bg-white/5 text-white/65'}`}>{scope==='due'?'到期复习':'全部知识卡'}</button>)}</div>
              <button type="button" disabled={cueLoading&&cueScope==='due'||libraryBusy&&cueScope==='library'} onClick={()=>cueScope==='due'?void loadTodayData(true):void loadLibrary()} className="min-h-11 rounded-xl px-3 text-sm text-blue-300">刷新</button>
            </div>
            {(cueScope==='due'?cueError:libraryError) && <p role="status" className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300">{cueScope==='due'?cueError:libraryError}</p>}
            <p className="px-1 text-xs text-white/50">本轮已复习 {cueReviewedCount} 张 · 知识点和通用方法在 CUE，完整计算与作答练习在 PQ。</p>
            <details open={cueAnalyticsOpen} onToggle={e=>setCueAnalyticsOpen(e.currentTarget.open)} className="rounded-2xl border border-white/10 bg-[#16161b] p-4">
              <summary className="cursor-pointer text-sm font-semibold">学习分析与时间计划</summary>
              {cueAnalyticsOpen && <div className="mt-3 space-y-3">
                {cueAnalytics && <div className="grid grid-cols-3 gap-2 text-center text-xs text-white/60"><div className="rounded-xl bg-white/5 p-2"><strong className="block text-xl text-white">{cueAnalytics.overview.supported}</strong>独立/A-B</div><div className="rounded-xl bg-white/5 p-2"><strong className="block text-xl text-amber-300">{cueAnalytics.overview.weak}</strong>薄弱</div><div className="rounded-xl bg-white/5 p-2"><strong className="block text-xl text-emerald-300">{cueAnalytics.repair.weekCount}</strong>本周修复</div></div>}
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label="学习模式" value={cuePlanMode} onChange={e=>{setCuePlanMode(e.target.value as MobilePlanMode);setCuePlanIds(null);}} className="min-h-11 rounded-xl bg-black/30 px-2 text-xs text-white"><option value="quick">快速回忆</option><option value="feynman">深度费曼</option><option value="weak">薄弱点专项</option><option value="exam">考前冲刺</option></select>
                  <select aria-label="时间预算" value={cuePlanBudget} onChange={e=>{setCuePlanBudget(Number(e.target.value));setCuePlanIds(null);}} className="min-h-11 rounded-xl bg-black/30 px-2 text-xs text-white">{[15,30,60].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select>
                </div>
                {!online?<p className="text-xs text-amber-300">连接 Mac 后刷新学习计划。</p>:cuePlanLoading?<p className="text-xs text-white/60">Mac 正在计算计划…</p>:cuePlanError?<p className="text-xs text-amber-300">{cuePlanError}</p>:cueAnalytics&&!cuePlanIds&&<div className="space-y-2"><p className="text-sm font-semibold">建议 {cueAnalytics.plan.selectedCount} 张 · 约 {cueAnalytics.plan.estimatedMinutes} 分钟</p><p className="text-xs text-white/60">当前模式全量估计 {cueAnalytics.plan.forecast.low}–{cueAnalytics.plan.forecast.high} 分钟，{cueAnalytics.plan.calibratedCount} 张有实测依据；其余 {cueAnalytics.plan.remaining} 张保留原到期日。{cueAnalytics.plan.nearestExam?' 近期考试：'+cueAnalytics.plan.nearestExam.title:''}</p><button type="button" disabled={!online||cueRatingBusy||cueAnalytics.plan.selectedCount===0} onClick={()=>{const ids=cueAnalytics.plan.selectedIds;if(ids.some(id=>!dueCues.some(c=>c.id===id))){showNotice('计划卡片未全部加载，请刷新后再试');return;}setCueScope('due');setCueSearch('');setCueIndex(0);setHandoffCue(null);setCueRevealed(false);setCuePlanIds(ids);}} className="min-h-11 w-full rounded-xl bg-white text-sm font-semibold text-black disabled:opacity-40">复习本次计划</button></div>}
                {cuePlanIds&&<div className="flex items-center justify-between gap-2 text-xs text-white/70"><span>本次计划剩余 {dueCues.filter(c=>cuePlanIds.includes(c.id)&&!cueSkipped.includes(c.id)).length} 张</span><button onClick={()=>{setCuePlanIds(null);setCueIndex(0);}} type="button" className="min-h-11 rounded-lg bg-white/10 px-3">完整队列</button></div>}
              </div>}
            </details>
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
                placeholder="搜索章节或知识点…"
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
                    setCuePlanIds(null);
                    setCueIndex(0);
                    setCueRevealed(false);
                  }}
                  className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-medium transition-all active:scale-95 ${
                    cueSubjectFilter === subj ? 'bg-white text-black' : 'bg-[#1c1c22] text-white/70'
                  }`}
                >
                  {subj === 'ALL' ? `全部 (${cueScope==='due'?dueTotal??scopedCues.length:libraryTotal??scopedCues.length})` : subj}
                </button>
              ))}
            </div>

            {cueSkipped.length > 0 && <div className="flex items-center justify-between gap-2 rounded-2xl bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
              <span>今日暂缓 {cueSkipped.length} 张 · 不计评分</span>
              <button type="button" disabled={cueRatingBusy || !online} onClick={() => void changeCueSkip(cueSkipped[cueSkipped.length - 1], false)} className="min-h-11 rounded-xl bg-white/10 px-3 disabled:opacity-40">恢复最近一张</button>
            </div>}
            {handoffCue && <div className="flex items-center justify-between gap-3 rounded-xl bg-blue-500/15 p-3 text-sm text-blue-100">
              <span>来自学习接力的知识卡</span>
              <button type="button" onClick={()=>{setHandoffCue(null);setCueRevealed(false);setCueIndex(0);}} className="min-h-11 rounded-lg bg-white/10 px-3">返回到期复习</button>
            </div>}
            {activeCue ? (
              <div className="rounded-[30px] bg-[#16161b] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <span className="truncate rounded-full bg-blue-500/15 px-3 py-1 text-[12px] font-semibold text-blue-300">
                    {[activeCue.subjectName, activeCue.unit].filter(Boolean).join(' · ') || '知识卡'}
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
                      AI 提示
                    </button>
                    <span className="text-[12px] font-medium text-white/45">
                      {cueIndex + 1}/{filteredCues.length}
                    </span>
                  </div>
                </div>

                <button type="button" disabled={!online} onClick={()=>void sendCueHandoff(activeCue)}
                  className="mb-3 min-h-11 rounded-xl bg-white/10 px-3 text-sm text-white/80 disabled:opacity-40">发送到 Mac 接力</button>
                {cueRevealed && <button type="button" disabled={cueRatingBusy || !online} onClick={() => void changeCueSkip(activeCue.id, true)} className="ml-2 mb-3 min-h-11 rounded-xl bg-white/10 px-3 text-sm text-white/80 disabled:opacity-40">今日暂缓</button>}
                {readCueImage(activeCue).map(url=><img key={url} src={url} alt="知识卡题面配图" loading="lazy" className="mb-4 max-h-80 w-full rounded-[18px] bg-black/40 object-contain"/>)}
                <div className="min-h-[100px] text-[17px] font-medium leading-[1.65] text-white"><DesktopMarkdownRenderer content={activeCue.prompt}/></div>
                {cueDetailLoading && <p className="mt-3 text-sm text-white/50">正在加载完整卡片…</p>}
                {cueDetailError && <p role="status" className="mt-3 rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300">{cueDetailError}</p>}
                {!cueRevealed ? (
                  <div className="mt-5 space-y-3">
                    <label className="block text-sm text-white/60">先独立回忆（可口述或写下关键词）<textarea value={cueRecall} onChange={event=>setCueRecall(event.target.value)} placeholder="我记得的是…" rows={3} className="mt-2 w-full rounded-xl bg-black/30 p-3 text-white outline-none" /></label>
                    <div className="flex items-center gap-2">
                    <button type="button" disabled={cueRatingBusy || !online} onClick={() => void changeCueSkip(activeCue.id, true)}
                      className="rounded-[18px] bg-white/10 px-4 py-4 text-[14px] font-medium text-white/80 active:scale-95 disabled:opacity-40">今日暂缓</button>
                    <button
                      type="button"
                      disabled={!cueDetail||cueDetailLoading||Boolean(cueDetailError)}
                      onClick={() => setCueRevealed(true)}
                      className="disabled:opacity-40 flex-1 rounded-[18px] bg-white py-4 text-[15px] font-semibold text-black transition-transform active:scale-[0.98]"
                    >
                      回忆后查看答案
                    </button></div>
                  </div>
                ) : (
                  <div className="mt-6 space-y-4 border-t border-white/[0.08] pt-5">
                    <div className="whitespace-pre-wrap rounded-[20px] bg-black/45 p-4 text-[14px] leading-relaxed text-white/85">
                      <DesktopMarkdownRenderer content={activeCue.answer || '暂无文字参考答案，请按真实回忆掌握度评分。'}/>
                      {readCueImage(activeCue,true).map(url=><img key={url} src={url} alt="答案配图" className="mt-3 max-h-80 w-full object-contain"/>)}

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
                        未记起
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(2)}
                        className="rounded-[16px] bg-amber-500/20 py-3.5 text-[13px] font-semibold text-amber-300 active:scale-95"
                      >
                        部分记起
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(3)}
                        className="rounded-[16px] bg-sky-500/20 py-3.5 text-[13px] font-semibold text-sky-300 active:scale-95"
                      >
                        完整记起
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(4)}
                        className="rounded-[16px] bg-emerald-500/20 py-3.5 text-[13px] font-semibold text-emerald-300 active:scale-95"
                      >
                        熟练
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
                <div className="text-[18px] font-bold">{cueLoading&&cueScope==='due'||libraryBusy&&cueScope==='library'?'正在同步知识卡…':cuePlanIds&&cueScope==='due'?'本计划已处理 · 可返回完整队列':cueSearch||cueSubjectFilter!=='ALL'?'没有符合筛选的知识卡':(cueScope==='due'?cueError:libraryError)?'无法确认剩余数量':cueScope==='due'&&dueTotal===0?(cueSkipped.length?'今日剩余卡已处理 · 暂缓不计完成':'今日到期知识卡已完成'):'暂无已加载的知识卡'}</div>
                <p className="mt-1.5 text-[13px] text-white/50">本轮共复习 {cueReviewedCount} 张卡片</p>
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="mt-5 rounded-full bg-white px-5 py-2.5 text-[13px] font-semibold text-black active:scale-95"
                >
                  上传学习素材
                </button>
              </div>
            )}
          </div>
        )}

        <MobileAiWorkspace active={tab === 'ai'} online={online} prompt={mobileAiPrompt} notify={showNotice}
          openFull={(id) => router.push(id ? '/ai?conv=' + encodeURIComponent(id) : '/ai')} />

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
            {/* Mac Desk Board & Stream Deck Remote Banner */}
            <button
              type="button"
              onClick={() => setDeskBoardOpen(true)}
              className="flex w-full items-center gap-3.5 rounded-[22px] border border-indigo-400/25 bg-gradient-to-r from-indigo-500/20 via-violet-500/15 to-emerald-500/15 p-4 text-left transition-transform active:scale-[0.98]"
            >
              <span className="material-icons-round flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/25 text-[24px] text-indigo-200">
                cast_connected
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold text-white">桌面副屏看板 · Mac 遥控台</span>
                <span className="mt-0.5 block text-[12px] text-white/65">
                  屏幕常亮实时显示 Mac 正在做的事、任务看板、双向剪贴板、媒体音量与一键锁屏
                </span>
              </span>
              <span className="material-icons-round text-white/55">chevron_right</span>
            </button>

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

            {hasDocumentStudio && (
              <button type="button" onClick={() => (window as Window & { JackYunAndroid?: { openDocumentStudio?: () => void } }).JackYunAndroid?.openDocumentStudio?.()}
                className="flex min-h-16 w-full items-center gap-3 rounded-[22px] bg-[#16161b] p-4 text-left">
                <span className="material-icons-round flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/15 text-blue-300">document_scanner</span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-white">文档工作室</span><span className="block text-xs text-white/45">多页扫描、PDF 手写批注</span></span>
                <span className="material-icons-round text-white/45">chevron_right</span>
              </button>
            )}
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
        className="fixed left-1/2 z-40 flex w-[min(92vw,420px)] -translate-x-1/2 items-center justify-between rounded-[28px] min-[600px]:left-3 min-[600px]:top-5 min-[600px]:w-[76px] min-[600px]:translate-x-0 min-[600px]:flex-col min-[600px]:justify-start min-[600px]:gap-3 min-[900px]:w-[164px] border border-[#454762]/65 bg-[#202238]/95 px-2 py-2 shadow-[0_12px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl"
      >
        {(
          [
            { id: 'today', icon: 'today', label: '今天' },
            { id: 'cue', icon: 'style', label: '学习' },
            { id: 'ai', icon: 'auto_awesome', label: 'AI' },
            { id: 'focus', icon: 'timer', label: '专注' },
            { id: 'more', icon: 'dashboard', label: '工作台' },
          ] as Array<{ id: MobileTab; icon: string; label: string }>
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={active ? "page" : undefined}
              className={`flex flex-1 min-h-[48px] flex-col items-center gap-0.5 rounded-[20px] py-1.5 min-[600px]:w-full min-[600px]:flex-none min-[900px]:flex-row min-[900px]:justify-start min-[900px]:gap-3 min-[900px]:px-4 transition-all active:scale-90 ${
                active ? 'bg-[#7c8bff]/20 text-[#d6ddff]' : 'text-[#9da6bf]'
              }`}
            >
              <span className="material-icons-round text-[21px]">{item.icon}</span>
              <span className="text-[10px] font-medium min-[900px]:text-[13px]">{item.label}</span>
            </button>
          );
        })}
      </nav>
      <MobileDeskBoard
        open={deskBoardOpen}
        isLanClient={isLanClient}
        onClose={() => setDeskBoardOpen(false)}
        notify={showNotice}
      />
    </div>
  );
}

/** Existing PQ data model and repository; independent answers are committed before answers are shown. */
function MobileQuestionPractice({active,notify}:{active:boolean;notify:(text:string)=>void}) {
  const [bank,setBank]=useState<QuestionBankState>(emptyQuestionBank);
  const [loaded,setLoaded]=useState(false), [error,setError]=useState('');
  const [filter,setFilter]=useState<'due'|'all'|'weak'>('due');
  const [subject,setSubject]=useState('ALL'),[search,setSearch]=useState('');
  const [question,setQuestion]=useState<StudyQuestion|null>(null),[response,setResponse]=useState<QuestionResponse>(emptyResponse);
  const [session,setSession]=useState(''),[submittedAt,setSubmittedAt]=useState('');
  const [assessment,setAssessment]=useState<LearningStatus>('unclear'),[issue,setIssue]=useState(''),[score,setScore]=useState('');
  const [saving,setSaving]=useState(false),[graded,setGraded]=useState(false);
  const lock=useRef(false);
  const readBank=useCallback(()=>{
    try {
      const raw=parseLocalValue(workspaceStorage.getItem(QUESTION_BANK_KEY));
      setBank(raw==null ? emptyQuestionBank() : readQuestionBank(raw));setLoaded(true);setError('');
    } catch (e) {setError(e instanceof Error?e.message:'题库读取失败');}
  },[]);
  useEffect(()=>{
    if(!active)return;
    let cancelled=false;let unsub=()=>{};
    void captureRepositoryContext().then(()=>{
      if(cancelled)return;
      readBank();unsub=workspaceStorage.subscribe(QUESTION_BANK_KEY,readBank);
    }).catch(()=>{if(!cancelled)setError('本机题库初始化失败，暂未加载数据。');});
    return()=>{cancelled=true;unsub();};
  },[active,readBank]);
  const subjects=useMemo(()=>['ALL',...Array.from(new Set(bank.questions.map(q=>q.subjectName)))],[bank]);
  const list=useMemo(()=>bank.questions.filter(q=>(subject==='ALL'||q.subjectName===subject)&&questionMatchesFilter(q,bank,filter,todayYmd())&&(!search.trim()||[q.prompt,q.unit,q.code,q.subjectName].some(v=>v?.toLowerCase().includes(search.toLowerCase().trim())))),[bank,subject,filter,search]);
  const choose=(q:StudyQuestion)=>{
    if(lock.current)return;
    if(question && !response.submitted && (response.text.trim()||response.selectedChoices.length||response.paper) && !window.confirm('放弃当前尚未提交的作答？'))return;
    setQuestion(structuredClone(q));setSession(mobileId('mobile-pq'));setResponse(emptyResponse());setSubmittedAt('');setAssessment('unclear');setIssue('');setScore('');setGraded(false);setError('');
  };
  const save=async(next:QuestionResponse,status:LearningStatus,at:string)=>{
    if(!question||lock.current)return false;
    lock.current=true;setSaving(true);setError('');
    try {
      const ctx=await captureRepositoryContext();
      ctx.assertCurrent();
      const raw=parseLocalValue(workspaceStorage.getItem(QUESTION_BANK_KEY));
      const current=raw==null?emptyQuestionBank():readQuestionBank(raw);
      const updated=recordQuestionAttempt(current,question.id,session,next,status,at,question);
      const result=await persistLocalEdit(workspaceStorage,QUESTION_BANK_KEY,raw,updated,navigator.locks?async(name,work)=>navigator.locks.request(name,work):undefined);
      ctx.assertCurrent();
      setBank(readQuestionBank(result));
      return true;
    } catch(error){setError(error instanceof Error?error.message:'保存失败，请重试');return false;}
    finally{lock.current=false;setSaving(false);}
  };
  const submit=async()=>{
    if(!question||response.submitted)return;
    if(!response.paper&&(question.type==='written'?!response.text.trim():!response.selectedChoices.length))return;
    const next={...response,submitted:true};
    const correct=checkQuestionAnswer(question,next);
    const at=submittedAt||new Date().toISOString();
    setSubmittedAt(at);
    const status=correct===true?'stable':'unclear';
    if(await save(next,status,at)){setResponse(next);setAssessment(status);setGraded(correct!==null);notify('首次独立作答已保存，现可核对答案');}
  };
  const grade=async(status:LearningStatus)=>{
    if(!response.submitted||!submittedAt||graded)return;
    const numeric=score.trim()?Number(score):undefined;
    if(numeric!==undefined&&(!Number.isFinite(numeric)||numeric<0||(question?.maxScore!==undefined&&numeric>question.maxScore))){setError('得分必须为非负数且不超过满分');return;}
    if(await save({...response,issue:issue.trim(),score:numeric},status,submittedAt)){setAssessment(status);setGraded(true);notify('掌握状态已保存；独立作答内容保持不变');}
  };
  if(!active)return null;
  return <div className="space-y-4">
    <p className="rounded-xl bg-white/5 p-3 text-xs leading-relaxed text-white/65">使用本设备已有 PQ 题库和原作答记录。跨端题库依赖原账号同步；此处尚不能保证局域网直接共享。不会自动新增练习。</p>
    {error&&<p role="alert" className="rounded-xl bg-rose-500/15 p-3 text-sm text-rose-200">{error}</p>}
    {question ? <article className="space-y-4 rounded-[26px] bg-[#16161b] p-5">
      <div className="flex items-center gap-3"><button type="button" disabled={saving} className="min-h-11 rounded-xl bg-white/10 px-3 text-sm" onClick={()=>{if(!response.submitted&&(response.text.trim()||response.selectedChoices.length||response.paper)&&!window.confirm('返回会放弃尚未提交的作答，继续？'))return;setQuestion(null);}}>返回题库</button><span className="min-w-0 text-xs text-white/55">{question.subjectName} · {question.unit} {question.code||''}</span></div>
      <DesktopMarkdownRenderer content={question.prompt}/>
      {question.images?.filter(i=>i.placement==='prompt').map(i=><img key={i.id} src={i.url} alt={i.alt} className="max-h-96 w-full object-contain"/>)}
      <fieldset disabled={response.submitted||saving} className="space-y-3">
        {question.type==='written'?<textarea aria-label="独立作答" value={response.text} onChange={e=>setResponse(prev=>({...prev,text:e.target.value}))} placeholder="写出你的分析与答案…" rows={5} className="w-full rounded-xl bg-black/35 p-3 text-sm outline-none"/>:
        question.choices.map((choice,index)=><label key={index} className="flex min-h-12 items-center gap-3 rounded-xl bg-white/5 p-3 text-sm"><input type={question.type==='multiple'?'checkbox':'radio'} name={session} checked={response.selectedChoices.includes(index)} onChange={()=>setResponse(prev=>({...prev,selectedChoices:question.type==='multiple'?(prev.selectedChoices.includes(index)?prev.selectedChoices.filter(i=>i!==index):[...prev.selectedChoices,index]):[index]}))}/><span className="min-w-0 flex-1"><DesktopMarkdownRenderer content={choice}/></span></label>)}
        <label className="flex items-center gap-2 text-sm text-white/70"><input type="checkbox" checked={response.paper} onChange={e=>setResponse(prev=>({...prev,paper:e.target.checked}))}/> 已在纸上完成独立作答</label>
      </fieldset>
      {!response.submitted?<button type="button" disabled={saving||(!response.paper&&(question.type==='written'?!response.text.trim():!response.selectedChoices.length))} onClick={()=>void submit()} className="min-h-12 w-full rounded-xl bg-white font-semibold text-black disabled:opacity-40">{saving?'保存中…':'提交首次作答并核对'}</button>:
      <div className="space-y-4 border-t border-white/10 pt-4">
        <p className="text-sm text-emerald-300">首次独立作答已保存{checkQuestionAnswer(question,response)===true?' · 正确':checkQuestionAnswer(question,response)===false?' · 不正确':' · 待自主评价'}</p>
        <div className="rounded-xl bg-black/30 p-4"><h3 className="mb-2 text-xs text-white/50">参考答案</h3>
          {question.correctChoices.length>0&&<p className="mb-3 text-sm">{question.correctChoices.map(i=>String.fromCharCode(65+i)).join('、')}</p>}
          <DesktopMarkdownRenderer content={question.answer || question.explanation || '暂无文字答案'}/>
          {question.answer&&question.explanation&&<DesktopMarkdownRenderer content={question.explanation}/>}
          {question.markingPoints.length>0&&<ul className="mt-3 list-disc space-y-2 pl-5 text-sm">{question.markingPoints.map((point,i)=><li key={i}><DesktopMarkdownRenderer content={point}/></li>)}</ul>}
          {question.images?.filter(i=>i.placement==='answer').map(i=><img key={i.id} src={i.url} alt={i.alt} className="max-h-96 w-full object-contain"/>)}
        </div>
        {graded?<p className="rounded-xl bg-white/5 p-3 text-sm">已记录：{assessment==='stable'?'独立掌握':assessment==='partial'?'部分掌握':'需要复盘'}</p>:
        <div className="space-y-3"><label className="block text-sm">第一处错误 / 卡点<textarea value={issue} onChange={e=>setIssue(e.target.value)} rows={2} className="mt-2 w-full rounded-xl bg-black/30 p-3" placeholder="概念、关系建立还是计算？"/></label><label className="flex items-center gap-3 text-sm">自评得分{question.maxScore!==undefined?` / ${question.maxScore}`:''}<input type="number" min="0" max={question.maxScore} value={score} onChange={e=>setScore(e.target.value)} className="w-24 rounded-xl bg-black/30 p-3"/></label>
          <div className="grid grid-cols-3 gap-2">{([['unclear','需要复盘'],['partial','部分掌握'],['stable','独立掌握']] as const).map(([status,label])=><button key={status} type="button" disabled={saving} onClick={()=>void grade(status)} className="min-h-12 rounded-xl bg-white/10 px-2 text-sm disabled:opacity-40">{label}</button>)}</div></div>}
      </div>}
    </article>:<>
      <div className="grid grid-cols-3 gap-2">{([['due','到期练习'],['weak','薄弱点'],['all','全部题目']] as const).map(([value,label])=><button key={value} type="button" onClick={()=>setFilter(value)} className={`min-h-11 rounded-xl px-2 text-sm ${filter===value?'bg-white text-black':'bg-[#16161b] text-white/70'}`}>{label}</button>)}</div>
      <div className="flex flex-wrap gap-2"><select value={subject} onChange={e=>setSubject(e.target.value)} className="min-h-11 min-w-24 rounded-xl bg-[#16161b] px-3 text-sm">{subjects.map(s=><option key={s} value={s}>{s==='ALL'?'全部学科':s}</option>)}</select><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="题目或章节" className="min-h-11 flex-1 rounded-xl bg-[#16161b] px-3 text-sm"/></div>
      <p className="text-xs text-white/50">{loaded?`${list.length} 道题`:'正在读取题库…'}</p>
      {loaded&&list.length===0&&<div className="rounded-2xl bg-[#16161b] p-5 text-sm text-white/55">暂无符合条件的题目。可切换筛选，或在原题库导入已有作业。</div>}
      <div className="grid gap-2 md:grid-cols-2">{list.map(q=><button key={q.id} type="button" onClick={()=>choose(q)} className="rounded-xl bg-[#16161b] p-4 text-left"><p className="text-xs text-white/50">{q.subjectName} · {q.unit} {q.code||''}</p><p className="mt-2 line-clamp-3 break-words text-sm">{q.prompt}</p></button>)}</div>
    </>}
  </div>;
}
