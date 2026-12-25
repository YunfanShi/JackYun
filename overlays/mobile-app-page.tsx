'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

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

function fmtMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

async function sqlPost<T = unknown>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
  return j?.result as T;
}

export default function JackYunMobileAppPage() {
  const router = useRouter();
  const [tab, setTab] = useState<MobileTab>('today');
  const [toast, setToast] = useState<string>('');

  // Connection & Telemetry
  const [hostName, setHostName] = useState<string>('Mac 主机');
  const [deviceLabel, setDeviceLabel] = useState<string>('Mobile');
  const [isLanClient, setIsLanClient] = useState<boolean>(false);
  const [online, setOnline] = useState<boolean>(true);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  // Today Tab State
  const [tasks, setTasks] = useState<MobileTask[]>([]);
  const [courses, setCourses] = useState<MobileCourse[]>([]);
  const [loadingToday, setLoadingToday] = useState<boolean>(true);
  const [quickSheetOpen, setQuickSheetOpen] = useState<boolean>(false);
  const [quickTaskInput, setQuickTaskInput] = useState<string>('');
  const [quickBusy, setQuickBusy] = useState<boolean>(false);

  // CUE Flashcard Tab State
  const [dueCues, setDueCues] = useState<MobileCue[]>([]);
  const [cueSubjectFilter, setCueSubjectFilter] = useState<string>('ALL');
  const [cueIndex, setCueIndex] = useState<number>(0);
  const [cueRevealed, setCueRevealed] = useState<boolean>(false);
  const [cueReviewedCount, setCueReviewedCount] = useState<number>(0);
  const [cueRatingBusy, setCueRatingBusy] = useState<boolean>(false);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const [captureBusy, setCaptureBusy] = useState<boolean>(false);

  // AI Chat Tab State
  const [aiModelLabel, setAiModelLabel] = useState<string>('Mac 本机模型');
  const [aiEndpoint, setAiEndpoint] = useState<{ baseUrl?: string; model?: string; providerId?: string }>({});
  const [aiMessages, setAiMessages] = useState<ChatMsg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: '你好！已直连 Mac 本地 AI，可以问我错题思路、今晚学习安排，或让我给你出变式题。',
    },
  ]);
  const [aiInput, setAiInput] = useState<string>('');
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Focus Timer & Mac Music Remote State
  const [focusPresetMin, setFocusPresetMin] = useState<number>(25);
  const [focusLeftSec, setFocusLeftSec] = useState<number>(25 * 60);
  const [focusRunning, setFocusRunning] = useState<boolean>(false);
  const [focusTask, setFocusTask] = useState<MobileTask | null>(null);
  const [musicTrack, setMusicTrack] = useState<{ title?: string; artist?: string; playing?: boolean } | null>(null);

  // More / Trash Tab State
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? '' : cur));
    }, 2600);
  }, []);

  const reportActivity = useCallback((action: string, detail = '') => {
    void fetch('/__lan_activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, detail }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  // 1. Live Ping & LAN Info
  const checkConnectivity = useCallback(async () => {
    const t0 = performance.now();
    try {
      const res = await fetch('/__lan_ping', { cache: 'no-store' });
      if (res.ok) {
        setOnline(true);
        setLatencyMs(Math.max(1, Math.round(performance.now() - t0)));
        return;
      }
    } catch {
      // Fallback probe for non-LAN local/web mode
    }
    try {
      const res2 = await fetch('/api/health', { cache: 'no-store' });
      setOnline(res2.ok);
      setLatencyMs(res2.ok ? Math.max(1, Math.round(performance.now() - t0)) : null);
    } catch {
      setOnline(false);
      setLatencyMs(null);
    }
  }, []);

  // 2. Load Today Data (Tasks + Timetable + Due CUEs)
  const loadTodayData = useCallback(async () => {
    setLoadingToday(true);
    try {
      const today = todayYmd();
      const [planner, cueRes] = await Promise.all([
        sqlPost<{ tasks?: MobileTask[]; timetable?: { courses?: MobileCourse[] } }>({
          action: 'task-planner-state',
          date: today,
        }).catch(() => ({ tasks: [], timetable: { courses: [] } })),
        sqlPost<{ items?: MobileCue[]; cues?: MobileCue[] }>({
          action: 'query',
          dueOnly: true,
          today,
          limit: 60,
        }).catch(() => ({ items: [] as MobileCue[], cues: [] as MobileCue[] })),
      ]);
      const tList = Array.isArray(planner?.tasks) ? planner.tasks : [];
      setTasks(tList.filter((t) => t.status !== 'cancelled'));
      setCourses(Array.isArray(planner?.timetable?.courses) ? planner.timetable!.courses! : []);
      const cList = Array.isArray(cueRes?.items) ? cueRes.items : Array.isArray(cueRes?.cues) ? cueRes.cues : [];
      setDueCues(cList);
    } finally {
      setLoadingToday(false);
    }
  }, []);

  // 3. Load Mac Local AI Discovery & Music Snapshot
  const loadAiAndMusic = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/local-ai/discover', { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        const providers = Array.isArray(j?.result?.providers) ? j.result.providers : [];
        const ready = providers.find((p: { online?: boolean; models?: string[] }) => p.online && Array.isArray(p.models) && p.models.length > 0);
        if (ready) {
          setAiModelLabel(`${ready.name || ready.id} · ${ready.models[0]}`);
          setAiEndpoint({ baseUrl: ready.baseUrl, model: ready.models[0], providerId: ready.id });
        }
      }
    } catch {}
    try {
      const res = await fetch('/__desktop/v1/lyrics', { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        if (j?.track) {
          setMusicTrack({
            title: j.track.title || '',
            artist: j.track.artist || '',
            playing: Boolean(j.playing),
          });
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
  }, []);

  useEffect(() => {
    void checkConnectivity();
    void loadTodayData();
    void loadAiAndMusic();
    void (async () => {
      try {
        const res = await fetch('/__lan_client_info', { cache: 'no-store' });
        if (res.ok) {
          const j = await res.json();
          if (j?.ok && j?.isLanClient) {
            setIsLanClient(true);
            setHostName(String(j.hostName || 'Mac 主机'));
            setDeviceLabel(String(j.device || 'Mobile'));
          }
        }
      } catch {}
    })();
    const pingTimer = window.setInterval(() => {
      if (!document.hidden) void checkConnectivity();
    }, 8000);
    return () => window.clearInterval(pingTimer);
  }, [checkConnectivity, loadTodayData, loadAiAndMusic]);

  useEffect(() => {
    const names: Record<MobileTab, string> = {
      today: '移动端 · 今日待办',
      cue: '移动端 · 错题闪卡复习',
      ai: '移动端 · AI 对话',
      focus: '移动端 · 专注计时与音乐遥控',
      more: '移动端 · 更多工具与连接',
    };
    reportActivity(names[tab], `/m#${tab}`);
    if (tab === 'more') void loadTrash();
    if (tab === 'focus') void loadAiAndMusic();
  }, [tab, reportActivity, loadTrash, loadAiAndMusic]);

  // Focus Countdown Ticker
  useEffect(() => {
    if (!focusRunning) return;
    const id = window.setInterval(() => {
      setFocusLeftSec((prev) => {
        if (prev <= 1) {
          setFocusRunning(false);
          showNotice('专注完成！已记录专注时长');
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

  // Task Toggle
  const toggleTaskDone = async (task: MobileTask) => {
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    try {
      await sqlPost({ action: 'task-update', id: task.id, patch: { status: nextStatus } });
      reportActivity(nextStatus === 'done' ? '完成任务' : '恢复待办', task.title);
      showNotice(nextStatus === 'done' ? `已完成：${task.title}` : '已恢复为待办');
    } catch {
      await loadTodayData();
      showNotice('同步失败，请检查网络连接');
    }
  };

  // Smart Quick Task Add
  const submitQuickTask = async () => {
    const text = quickTaskInput.trim();
    if (!text || quickBusy) return;
    setQuickBusy(true);
    try {
      const today = todayYmd();
      const parsed: Record<string, unknown> = await sqlPost<Record<string, unknown>>({
        action: 'task-smart-parse',
        text,
        date: today,
      }).catch(() => ({} as Record<string, unknown>));
      const item = {
        title: String(parsed?.title || text),
        date: String(parsed?.date || today),
        scopeBucket: String(parsed?.scopeBucket || 'today'),
        priorityTier: String(parsed?.priorityTier || 'should'),
        durationMinutes: Number(parsed?.durationMinutes || 25),
        subject: String(parsed?.subject || ''),
        courseName: String(parsed?.courseName || parsed?.subject || ''),
      };
      await sqlPost({ action: 'task-create', tasks: [item] });
      setQuickTaskInput('');
      setQuickSheetOpen(false);
      reportActivity('移动端快添任务', item.title);
      showNotice(`已添加到今日：${item.title}`);
      await loadTodayData();
    } catch {
      showNotice('添加失败，请重试');
    } finally {
      setQuickBusy(false);
    }
  };

  // Camera Snap -> Mac CUE
  const handleCameraFile = async (file: File | null) => {
    if (!file || captureBusy) return;
    setCaptureBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取失败'));
        reader.readAsDataURL(file);
      });
      const res = await fetch('/__desktop/v1/companion/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'mobile-app-camera',
          title: `手机快拍错题 · ${file.name}`,
          subject: cueSubjectFilter !== 'ALL' ? cueSubjectFilter : '未分类',
          prompt: `手机快拍错题 · ${file.name}`,
          imageDataUrl: dataUrl,
          capturedAt: new Date().toISOString(),
        }),
      });
      if (!res.ok) {
        await sqlPost({
          action: 'cue-create',
          cue: {
            subjectName: cueSubjectFilter !== 'ALL' ? cueSubjectFilter : '手机快拍',
            prompt: `手机快拍错题 · ${file.name}`,
            answer: '',
          },
        });
      }
      reportActivity('拍照上传错题', file.name);
      showNotice('已直传到 Mac 错题收集箱');
      setQuickSheetOpen(false);
    } catch {
      showNotice('上传失败，请检查与 Mac 的连接');
    } finally {
      setCaptureBusy(false);
      if (cameraRef.current) cameraRef.current.value = '';
    }
  };

  // CUE Flashcard Filter & Rating
  const cueSubjects = useMemo(() => {
    const s = new Set<string>();
    for (const c of dueCues) {
      if (c.subjectName) s.add(c.subjectName);
    }
    return ['ALL', ...Array.from(s)];
  }, [dueCues]);

  const filteredCues = useMemo(() => {
    if (cueSubjectFilter === 'ALL') return dueCues;
    return dueCues.filter((c) => c.subjectName === cueSubjectFilter);
  }, [dueCues, cueSubjectFilter]);

  const activeCue = filteredCues[cueIndex] || null;

  const rateActiveCue = async (rating: 1 | 2 | 3 | 4) => {
    if (!activeCue || cueRatingBusy) return;
    setCueRatingBusy(true);
    const labelMap = { 1: '忘了', 2: '模糊', 3: '想起', 4: '秒杀' };
    try {
      await sqlPost({
        action: 'cue-review',
        review: { cueId: activeCue.id, rating, mode: 'mobile-flashcard' },
      });
      reportActivity(`复习错题 (${labelMap[rating]})`, activeCue.subjectName || activeCue.prompt.slice(0, 24));
      setCueReviewedCount((n) => n + 1);
      setCueRevealed(false);
      setDueCues((prev) => prev.filter((c) => c.id !== activeCue.id));
      setCueIndex(0);
    } catch {
      showNotice('保存评分失败');
    } finally {
      setCueRatingBusy(false);
    }
  };

  // AI Chat Submit
  const sendAiMessage = async (overrideText?: string) => {
    const text = (overrideText ?? aiInput).trim();
    if (!text || aiBusy) return;
    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', content: text };
    const nextHistory = [...aiMessages, userMsg];
    setAiMessages(nextHistory);
    setAiInput('');
    setAiBusy(true);
    reportActivity('向 Mac 本地 AI 提问', text.slice(0, 32));
    window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    try {
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: aiEndpoint.baseUrl,
          model: aiEndpoint.model,
          providerId: aiEndpoint.providerId,
          messages: [
            { role: 'system', content: '你是 JackYun 移动端学习助手，回答简洁清晰、适合手机屏幕阅读，支持中文与学科公式说明。' },
            ...nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      const reply = String(j?.result?.content || j?.content || j?.choices?.[0]?.message?.content || j?.error || 'Mac 本地模型未响应，请确认 LM Studio / Ollama 已加载模型。');
      setAiMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: reply }]);
    } catch {
      setAiMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', content: '暂时无法连接 Mac 本地模型，请检查网络或确认 Mac 端本地 AI 服务已启动。' },
      ]);
    } finally {
      setAiBusy(false);
      window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  };

  // Mac Music Remote Control
  const controlMacMusic = async (command: 'prev' | 'playpause' | 'next') => {
    try {
      await fetch('/__desktop/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'control', command }),
      });
      reportActivity('遥控 Mac 音乐', command);
      window.setTimeout(() => void loadAiAndMusic(), 450);
    } catch {
      showNotice('音乐控制失败');
    }
  };

  const todoTasks = useMemo(() => tasks.filter((t) => t.status !== 'done'), [tasks]);
  const doneTasks = useMemo(() => tasks.filter((t) => t.status === 'done'), [tasks]);
  const remainMin = useMemo(() => todoTasks.reduce((s, t) => s + (Number(t.durationMinutes) || 25), 0), [todoTasks]);
  const completionPct = tasks.length > 0 ? Math.round((doneTasks.length / tasks.length) * 100) : 0;

  return (
    <div
      style={{
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'calc(84px + env(safe-area-inset-bottom, 0px))',
      }}
      className="min-h-[100dvh] bg-[#09090d] text-[#f5f5f7] antialiased selection:bg-blue-500/30"
    >
      {/* Subtle Ambient Apple-Style Background Glow */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-indigo-600/20 blur-[90px]" />
        <div className="absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-blue-500/15 blur-[100px]" />
      </div>

      {/* Hidden Native Camera Input */}
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleCameraFile(e.target.files?.[0] || null)}
      />

      {/* Top Glass Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.08] bg-[#09090d]/80 px-4 py-3 backdrop-blur-2xl">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wider text-white/45">JackYun Mobile</div>
          <h1 className="text-lg font-semibold tracking-tight">
            {tab === 'today' && '今日学习'}
            {tab === 'cue' && '错题闪卡'}
            {tab === 'ai' && 'AI 助手'}
            {tab === 'focus' && '深度专注'}
            {tab === 'more' && '工作台与连接'}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            void checkConnectivity();
            setTab('more');
          }}
          className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium active:scale-95"
        >
          <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-rose-400'}`} />
          <span className="max-w-[100px] truncate">{isLanClient ? hostName : 'JackYun'}</span>
          {online && latencyMs !== null && <span className="font-mono text-[10px] text-white/50">{latencyMs}ms</span>}
        </button>
      </header>

      {/* Floating Toast */}
      {toast && (
        <div className="fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-full border border-white/15 bg-black/85 px-4 py-2 text-xs font-medium text-white shadow-2xl backdrop-blur-xl">
          {toast}
        </div>
      )}

      {/* Main Content Area */}
      <main className="relative z-10 mx-auto max-w-xl px-4 pt-4">
        {/* ==================== TAB 1: TODAY ==================== */}
        {tab === 'today' && (
          <div className="space-y-4">
            {/* Progress Hero Card */}
            <section className="rounded-[24px] border border-white/10 bg-white/[0.05] p-4 shadow-xl backdrop-blur-xl">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-white/55">{todayYmd()}</div>
                  <div className="mt-1 text-2xl font-semibold tabular-nums">
                    {doneTasks.length} / {tasks.length} <span className="text-sm font-normal text-white/55">项完成</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-white/65">
                    <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5">剩余约 {remainMin}m</span>
                    <button
                      type="button"
                      onClick={() => setTab('cue')}
                      className="rounded-full bg-blue-500/20 px-2.5 py-0.5 text-blue-300"
                    >
                      到期错题 {dueCues.length} 张 →
                    </button>
                  </div>
                </div>
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                  <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
                    <circle cx="32" cy="32" r="26" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="6" />
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      stroke="#60a5fa"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={`${(completionPct / 100) * 163.36} 163.36`}
                    />
                  </svg>
                  <span className="absolute text-xs font-semibold tabular-nums">{completionPct}%</span>
                </div>
              </div>
            </section>

            {/* Today's Courses Horizontal Rail */}
            {courses.length > 0 && (
              <section>
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-white/60">今日课表 ({courses.length})</span>
                  <button type="button" onClick={() => router.push('/schedule')} className="text-[11px] text-blue-400">
                    完整课表
                  </button>
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {courses.map((c, idx) => (
                    <div
                      key={c.id || idx}
                      className="min-w-[140px] shrink-0 rounded-2xl border border-white/10 bg-white/[0.045] p-3"
                    >
                      <div className="text-[10px] font-mono text-white/50">
                        {c.startTime || '--:--'} - {c.endTime || '--:--'}
                      </div>
                      <div className="mt-1 truncate text-xs font-semibold">{c.shortName || c.name || '课程'}</div>
                      {c.room && <div className="mt-0.5 truncate text-[10px] text-white/45">{c.room}</div>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Today's Tasks List */}
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-white/60">待完成 ({todoTasks.length})</span>
                <button type="button" onClick={() => void loadTodayData()} className="text-[11px] text-white/45">
                  刷新
                </button>
              </div>
              {loadingToday ? (
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] py-10 text-center text-xs text-white/45">
                  正在从 Mac 同步今日待办…
                </div>
              ) : todoTasks.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] py-10 text-center text-xs text-white/55">
                  今日待办已全部清空，点右下角 + 随时记一条。
                </div>
              ) : (
                todoTasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.045] px-3.5 py-3 active:bg-white/[0.08]"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleTaskDone(t)}
                      aria-label="完成任务"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/30 bg-black/30"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13.5px] font-medium">{t.title}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-white/45">
                        {(t.courseName || t.subject) && <span>{t.courseName || t.subject}</span>}
                        <span>{t.durationMinutes || 25}m</span>
                        {t.priorityTier === 'must' && <span className="text-rose-400">P1 必做</span>}
                      </div>
                    </div>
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
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-white/75 active:scale-95"
                      title="开始专注"
                    >
                      <span className="material-icons-round text-base">play_arrow</span>
                    </button>
                  </div>
                ))
              )}

              {doneTasks.length > 0 && (
                <details className="pt-2">
                  <summary className="cursor-pointer px-1 text-xs font-medium text-white/45">
                    已完成 ({doneTasks.length})
                  </summary>
                  <div className="mt-2 space-y-1.5">
                    {doneTasks.map((t) => (
                      <div
                        key={t.id}
                        onClick={() => void toggleTaskDone(t)}
                        className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 opacity-60"
                      >
                        <span className="material-icons-round text-base text-emerald-400">check_circle</span>
                        <span className="truncate text-xs line-through">{t.title}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          </div>
        )}

        {/* ==================== TAB 2: CUE FLASHCARDS ==================== */}
        {tab === 'cue' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-1 gap-1.5 overflow-x-auto pb-1">
                {cueSubjects.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => {
                      setCueSubjectFilter(subj);
                      setCueIndex(0);
                      setCueRevealed(false);
                    }}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${
                      cueSubjectFilter === subj ? 'bg-white text-black' : 'bg-white/[0.07] text-white/70'
                    }`}
                  >
                    {subj === 'ALL' ? `全部 (${dueCues.length})` : subj}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={captureBusy}
                onClick={() => cameraRef.current?.click()}
                className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-blue-500 px-3 text-xs font-semibold text-white active:scale-95"
              >
                <span className="material-icons-round text-sm">photo_camera</span>
                <span>拍错题</span>
              </button>
            </div>

            {activeCue ? (
              <div className="rounded-[26px] border border-white/12 bg-white/[0.05] p-5 shadow-2xl backdrop-blur-2xl">
                <div className="mb-3 flex items-center justify-between text-[11px] text-white/50">
                  <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-white/80">
                    {[activeCue.subjectName, activeCue.unit].filter(Boolean).join(' · ') || 'CUE 错题'}
                  </span>
                  <span>
                    剩余 {filteredCues.length} · 本轮已刷 {cueReviewedCount}
                  </span>
                </div>
                <div className="min-h-[120px] whitespace-pre-wrap text-[15px] leading-relaxed text-white">
                  {activeCue.prompt}
                </div>

                {!cueRevealed ? (
                  <button
                    type="button"
                    onClick={() => setCueRevealed(true)}
                    className="mt-6 w-full rounded-2xl bg-white py-3.5 text-sm font-semibold text-black active:scale-[0.98]"
                  >
                    查看解析与采分点
                  </button>
                ) : (
                  <div className="mt-5 space-y-4 border-t border-white/10 pt-4">
                    <div className="whitespace-pre-wrap rounded-2xl bg-black/35 p-3.5 text-xs leading-6 text-white/85">
                      {activeCue.answer || '（暂无文字参考答案，可按记忆掌握度自评）'}
                    </div>
                    {Array.isArray(activeCue.markingPoints) && activeCue.markingPoints.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-white/50">关键采分点</div>
                        {activeCue.markingPoints.map((mp, idx) => (
                          <div key={idx} className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                            {idx + 1}. {mp}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-4 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(1)}
                        className="rounded-2xl border border-rose-500/35 bg-rose-500/15 py-3 text-xs font-semibold text-rose-300 active:scale-95"
                      >
                        忘了
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(2)}
                        className="rounded-2xl border border-amber-500/35 bg-amber-500/15 py-3 text-xs font-semibold text-amber-300 active:scale-95"
                      >
                        模糊
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(3)}
                        className="rounded-2xl border border-sky-500/35 bg-sky-500/15 py-3 text-xs font-semibold text-sky-300 active:scale-95"
                      >
                        想起
                      </button>
                      <button
                        type="button"
                        disabled={cueRatingBusy}
                        onClick={() => void rateActiveCue(4)}
                        className="rounded-2xl border border-emerald-500/35 bg-emerald-500/15 py-3 text-xs font-semibold text-emerald-300 active:scale-95"
                      >
                        秒杀
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[26px] border border-white/10 bg-white/[0.04] px-6 py-14 text-center">
                <div className="text-base font-semibold">今日到期错题已全部刷完</div>
                <p className="mt-1.5 text-xs text-white/50">本轮共完成 {cueReviewedCount} 张闪卡复习，所有记录已同步 Mac SQLite。</p>
                <button
                  type="button"
                  onClick={() => void loadTodayData()}
                  className="mt-4 rounded-full bg-white/10 px-4 py-2 text-xs font-medium"
                >
                  重新检查到期卡片
                </button>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: MOBILE AI CHAT ==================== */}
        {tab === 'ai' && (
          <div className="flex min-h-[calc(100dvh-180px)] flex-col justify-between">
            <div className="space-y-3 pb-4">
              <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[11px] text-white/60">
                <span>直连模型：{aiModelLabel}</span>
                <button type="button" onClick={() => void loadAiAndMusic()} className="text-blue-400">
                  重扫
                </button>
              </div>

              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {['帮我规划今晚剩余待办', '给我出 2 道高二物理动量变式题', '用费曼法抽查我一个易错点'].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendAiMessage(q)}
                    className="shrink-0 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-[11px] text-white/80 active:scale-95"
                  >
                    {q}
                  </button>
                ))}
              </div>

              {aiMessages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-[20px] px-4 py-2.5 text-[13.5px] leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-white text-black'
                        : 'border border-white/10 bg-white/[0.06] text-white/90'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))}
              {aiBusy && (
                <div className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-3.5 py-2 text-xs text-white/60">
                  Mac 本地模型思考中…
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="sticky bottom-[88px] flex items-center gap-2 rounded-full border border-white/15 bg-[#12131a]/95 p-1.5 pl-4 shadow-2xl backdrop-blur-xl">
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void sendAiMessage();
                }}
                placeholder="问 Mac 本地 AI 任何学习问题…"
                className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
              />
              <button
                type="button"
                disabled={aiBusy || !aiInput.trim()}
                onClick={() => void sendAiMessage()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-35"
              >
                <span className="material-icons-round text-base">arrow_upward</span>
              </button>
            </div>
          </div>
        )}

        {/* ==================== TAB 4: FOCUS & MUSIC REMOTE ==================== */}
        {tab === 'focus' && (
          <div className="space-y-4">
            <section className="rounded-[28px] border border-white/10 bg-white/[0.05] px-5 py-7 text-center shadow-2xl">
              {focusTask && (
                <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-blue-500/15 px-3 py-1 text-xs text-blue-300">
                  <span>正在专注：{focusTask.title}</span>
                </div>
              )}
              <div className="font-mono text-6xl font-semibold tracking-tight tabular-nums">
                {fmtMmSs(focusLeftSec)}
              </div>
              <div className="mt-5 flex justify-center gap-2">
                {[15, 25, 45, 90].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setFocusRunning(false);
                      setFocusPresetMin(m);
                      setFocusLeftSec(m * 60);
                    }}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium ${
                      focusPresetMin === m ? 'bg-white text-black' : 'bg-white/[0.08] text-white/70'
                    }`}
                  >
                    {m}m
                  </button>
                ))}
              </div>
              <div className="mt-6 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const next = !focusRunning;
                    setFocusRunning(next);
                    reportActivity(next ? '开启专注倒计时' : '暂停专注倒计时', `${focusPresetMin}m`);
                  }}
                  className="min-w-[140px] rounded-full bg-white px-6 py-3 text-sm font-semibold text-black active:scale-95"
                >
                  {focusRunning ? '暂停' : '开始专注'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFocusRunning(false);
                    setFocusLeftSec(focusPresetMin * 60);
                  }}
                  className="rounded-full border border-white/15 bg-white/[0.06] px-5 py-3 text-sm font-medium text-white/80 active:scale-95"
                >
                  重置
                </button>
              </div>
            </section>

            {/* Mac Music Remote Card */}
            <section className="rounded-[24px] border border-white/10 bg-white/[0.045] p-4">
              <div className="mb-2 flex items-center justify-between text-[11px] text-white/50">
                <span>Mac 音乐遥控器</span>
                <button type="button" onClick={() => router.push('/music')} className="text-blue-400">
                  打开曲库
                </button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{musicTrack?.title || '未检测到正在播放'}</div>
                  <div className="truncate text-xs text-white/50">{musicTrack?.artist || '点击按钮可遥控 Mac 播放器'}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void controlMacMusic('prev')}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.08] active:scale-95"
                  >
                    <span className="material-icons-round text-lg">skip_previous</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void controlMacMusic('playpause')}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black active:scale-95"
                  >
                    <span className="material-icons-round text-xl">{musicTrack?.playing ? 'pause' : 'play_arrow'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void controlMacMusic('next')}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.08] active:scale-95"
                  >
                    <span className="material-icons-round text-lg">skip_next</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ==================== TAB 5: MORE & CONNECTION ==================== */}
        {tab === 'more' && (
          <div className="space-y-4">
            {/* Connection Health Card */}
            <section className="rounded-[24px] border border-white/10 bg-white/[0.05] p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold">{isLanClient ? `LAN 本地服务器 · ${hostName}` : 'JackYun 工作台'}</div>
                  <div className="mt-0.5 text-xs text-white/50">
                    {online ? `已连接 · 延迟 ${latencyMs ?? '--'}ms · ${deviceLabel}` : '连接中断，请检查 Wi-Fi 或个人热点'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void checkConnectivity()}
                  className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium"
                >
                  测速重连
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => router.push('/dashboard')}
                  className="rounded-xl border border-white/12 bg-white/[0.06] py-2.5 text-xs font-medium"
                >
                  切换桌面完整版
                </button>
                {isLanClient && (
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch('/__lan_logout', { method: 'POST' }).catch(() => {});
                      window.location.href = '/__lan_login';
                    }}
                    className="rounded-xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-medium text-rose-300"
                  >
                    断开 LAN 配对
                  </button>
                )}
              </div>
            </section>

            {/* All Desktop Modules Grid */}
            <section className="grid grid-cols-3 gap-2">
              {[
                { href: '/notes', icon: 'description', label: '学习笔记' },
                { href: '/schedule', icon: 'calendar_month', label: '课程表' },
                { href: '/music', icon: 'music_note', label: '音乐工作室' },
                { href: '/examcountdown', icon: 'event', label: '考试倒计时' },
                { href: '/study/inbox', icon: 'inbox', label: '收集箱' },
                { href: '/quiz', icon: 'quiz', label: '模考刷题' },
                { href: '/study/tasks', icon: 'task_alt', label: '任务全视图' },
                { href: '/answer-sheet', icon: 'fact_check', label: '答题卡' },
                { href: '/settings', icon: 'settings', label: '系统设置' },
              ].map((m) => (
                <button
                  key={m.href}
                  type="button"
                  onClick={() => router.push(m.href)}
                  className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.045] py-4 active:scale-95"
                >
                  <span className="material-icons-round text-xl text-white/80">{m.icon}</span>
                  <span className="text-xs font-medium text-white/80">{m.label}</span>
                </button>
              ))}
            </section>

            {/* 7-Day Trash Quick Restore */}
            <section className="rounded-[24px] border border-white/10 bg-white/[0.045] p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-white/70">7 天回收站 ({trashItems.length})</span>
                <button type="button" onClick={() => void loadTrash()} className="text-[11px] text-white/45">
                  刷新
                </button>
              </div>
              {trashItems.length === 0 ? (
                <div className="py-3 text-center text-xs text-white/45">回收站为空</div>
              ) : (
                <div className="space-y-1.5">
                  {trashItems.slice(0, 6).map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 rounded-xl bg-black/30 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium">{item.title}</div>
                        <div className="truncate text-[10px] text-white/45">{item.meta}</div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await sqlPost({ action: 'trash-restore', id: item.id });
                          showNotice('已恢复任务');
                          void loadTrash();
                          void loadTodayData();
                        }}
                        className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium"
                      >
                        恢复
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Floating Quick Add (+) FAB on Today Tab */}
      {tab === 'today' && (
        <button
          type="button"
          onClick={() => setQuickSheetOpen(true)}
          aria-label="快速添加任务或拍照"
          style={{ bottom: 'calc(92px + env(safe-area-inset-bottom, 0px))' }}
          className="fixed right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-white text-black shadow-[0_12px_32px_rgba(0,0,0,0.55)] active:scale-90"
        >
          <span className="material-icons-round text-2xl">add</span>
        </button>
      )}

      {/* Quick Action Bottom Sheet */}
      {quickSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-sm"
          onClick={() => setQuickSheetOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}
            className="w-full rounded-t-[28px] border-t border-white/15 bg-[#12131b] p-5 shadow-2xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
            <div className="mb-2 text-sm font-semibold">快速添加（实时同步 Mac）</div>
            <div className="flex gap-2">
              <input
                type="text"
                autoFocus
                value={quickTaskInput}
                onChange={(e) => setQuickTaskInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitQuickTask();
                }}
                placeholder="如：物理 P1 错题整理 30m…"
                className="min-w-0 flex-1 rounded-2xl border border-white/15 bg-black/40 px-4 py-3 text-sm text-white outline-none"
              />
              <button
                type="button"
                disabled={quickBusy || !quickTaskInput.trim()}
                onClick={() => void submitQuickTask()}
                className="rounded-2xl bg-white px-5 py-3 text-sm font-semibold text-black disabled:opacity-40"
              >
                添加
              </button>
            </div>
            <button
              type="button"
              disabled={captureBusy}
              onClick={() => cameraRef.current?.click()}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/[0.06] py-3 text-sm font-medium text-white"
            >
              <span className="material-icons-round text-lg">photo_camera</span>
              <span>{captureBusy ? '正在上传…' : '拍照直传 Mac 错题本'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Native 5-Tab Bottom Navigation Bar */}
      <nav
        style={{ paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))' }}
        className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-white/10 bg-[#0c0d13]/90 px-2 pt-2 backdrop-blur-2xl"
      >
        {(
          [
            { id: 'today', icon: 'today', label: '今日' },
            { id: 'cue', icon: 'style', label: '错题' },
            { id: 'ai', icon: 'auto_awesome', label: 'AI' },
            { id: 'focus', icon: 'timer', label: '专注' },
            { id: 'more', icon: 'grid_view', label: '更多' },
          ] as Array<{ id: MobileTab; icon: string; label: string }>
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex min-w-[56px] flex-col items-center gap-1 rounded-2xl px-3 py-1 transition-all active:scale-95 ${
                active ? 'text-white' : 'text-white/45'
              }`}
            >
              <span className={`material-icons-round text-[22px] ${active ? 'scale-105' : ''}`}>{item.icon}</span>
              <span className="text-[10px] font-medium">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
