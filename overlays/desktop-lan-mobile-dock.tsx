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
  { href: '/review', icon: 'style', zh: '错题', en: 'CUE' },
  { href: '/schedule', icon: 'calendar_month', zh: '课表', en: 'Schedule' },
  { href: '/ai', icon: 'auto_awesome', zh: 'AI', en: 'AI' },
];

const HUB_SHORTCUTS = [
  { href: '/music', icon: 'music_note', zh: '音乐工作室', en: 'Music' },
  { href: '/focus', icon: 'shield', zh: '专注守护', en: 'Focus' },
  { href: '/notes', icon: 'description', zh: '学习笔记', en: 'Notes' },
  { href: '/pomodoro', icon: 'timer', zh: '番茄钟', en: 'Pomodoro' },
  { href: '/quiz', icon: 'quiz', zh: '模考刷题', en: 'Quiz' },
  { href: '/study', icon: 'school', zh: '智能刷题', en: 'Study' },
  { href: '/study/inbox', icon: 'inbox', zh: '收集箱', en: 'Inbox' },
  { href: '/examcountdown', icon: 'event', zh: '考试倒计时', en: 'Exams' },
  { href: '/answer-sheet', icon: 'fact_check', zh: '答题卡', en: 'Sheet' },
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
  const [lanInfo, setLanInfo] = useState<LanClientInfo | null>(null);
  const [hubOpen, setHubOpen] = useState(false);

  // Quick Task Add (writes directly to Mac SQLite)
  const [quickTaskText, setQuickTaskText] = useState('');
  const [taskBusy, setTaskBusy] = useState(false);

  // Quick Photo / Camera Capture -> Mac CUE / Inbox
  const [captureSubject, setCaptureSubject] = useState('');
  const [captureNote, setCaptureNote] = useState('');
  const [captureBusy, setCaptureBusy] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMounted(true);
    const updateViewport = () => {
      setIsCompactViewport(window.innerWidth < 1024);
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);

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

  // Ensure bottom clearance on compact screens or LAN tablets so floating dock never overlaps content
  // Hide on /m since /m provides its own dedicated commercial native 5-tab mobile bar
  const shouldShowDock =
    mounted &&
    !pathname.startsWith('/float/') &&
    !pathname.startsWith('/m') &&
    (Boolean(lanInfo?.isLanClient) || isCompactViewport);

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
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('读取图片失败'));
          reader.readAsDataURL(file);
        });
        jyProgress.update(pid, { percent: 72 });
        const promptText =
          captureNote.trim() ||
          `${captureSubject.trim() ? `[${captureSubject.trim()}] ` : ''}手机/平板快拍错题 · ${file.name}`;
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
        });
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
      {/* Hidden native camera / photo inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handlePhotoFile(e.target.files?.[0] || null)}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handlePhotoFile(e.target.files?.[0] || null)}
      />

      {/* Full-Featured Mobile & Tablet Hub Sheet */}
      {hubOpen && (
        <div
          className="fixed inset-0 z-[9992] flex items-end justify-center bg-black/55 backdrop-blur-md transition-opacity sm:items-center sm:p-4"
          onClick={() => setHubOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: 'color-mix(in srgb, var(--card-elevated, var(--card)) 92%, transparent)',
              paddingBottom: 'calc(18px + env(safe-area-inset-bottom, 0px))',
            }}
            className="max-h-[86dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] border border-[var(--card-border)] p-4 shadow-2xl backdrop-blur-3xl sm:rounded-[28px]"
          >
            {/* Drag Handle */}
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--foreground)]/20 sm:hidden" />

            {/* Header & LAN Status */}
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--foreground)]">
                    {lanInfo?.isLanClient
                      ? `Mac 主机 · ${lanInfo.hostName}`
                      : isEn
                        ? 'JackYun Quick Hub'
                        : 'JackYun 移动工作台'}
                  </span>
                  {lanInfo?.isLanClient && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      LAN · {lanInfo.device}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                  {lanInfo?.isLanClient
                    ? `v${lanInfo.version} · 实时直连 Mac SQLite / AI / 课表 / 音乐`
                    : isEn
                      ? 'All modules synced across devices'
                      : '全功能模块一键直达'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setHubOpen(false);
                    router.push('/m');
                  }}
                  className="rounded-xl bg-[var(--foreground)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--background)]"
                >
                  {isEn ? 'Mobile App' : '手机精简版'}
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="rounded-xl border border-[var(--card-border)] bg-[var(--background)]/70 px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)]"
                >
                  {isEn ? 'Refresh' : '刷新'}
                </button>
                {lanInfo?.isLanClient && (
                  <button
                    type="button"
                    onClick={() => void handleLanLogout()}
                    className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-400"
                  >
                    {isEn ? 'Disconnect' : '断开'}
                  </button>
                )}
              </div>
            </div>

            {/* 1. Quick Add Task -> Mac SQLite */}
            <div className="mb-3 rounded-2xl border border-[var(--card-border)] bg-[var(--background)]/55 p-3">
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted-foreground)]">
                {isEn ? 'Quick Add Task (Syncs to Mac)' : '一句话快添任务（直写 Mac SQLite）'}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={quickTaskText}
                  onChange={(e) => setQuickTaskText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleQuickTaskSubmit();
                  }}
                  placeholder={isEn ? 'e.g. Physics P1 review 30m...' : '如：物理 P1 错题整理 30m…'}
                  className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]/40"
                />
                <button
                  type="button"
                  disabled={taskBusy || !quickTaskText.trim()}
                  onClick={() => void handleQuickTaskSubmit()}
                  className="shrink-0 rounded-xl bg-[var(--foreground)] px-3.5 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
                >
                  {taskBusy ? '…' : isEn ? 'Add' : '添加'}
                </button>
              </div>
            </div>

            {/* 2. Camera / Gallery -> Mac CUE Inbox */}
            <div className="mb-3.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)]/55 p-3">
              <div className="mb-2 text-[11px] font-semibold text-[var(--muted-foreground)]">
                {isEn ? 'Snap Mistake / Photo to Mac CUE' : '手机 / 平板随手拍 → 直传 Mac 错题本'}
              </div>
              <div className="mb-2 grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={captureSubject}
                  onChange={(e) => setCaptureSubject(e.target.value)}
                  placeholder={isEn ? 'Subject (optional)' : '学科（可选，如 Physics）'}
                  className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none"
                />
                <input
                  type="text"
                  value={captureNote}
                  onChange={(e) => setCaptureNote(e.target.value)}
                  placeholder={isEn ? 'Short note...' : '题干 / 备注（可选）'}
                  className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={captureBusy}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--foreground)] px-3 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-50"
                >
                  <span className="material-icons-round text-sm">photo_camera</span>
                  <span>{isEn ? 'Take Photo' : '直接拍照上传'}</span>
                </button>
                <button
                  type="button"
                  disabled={captureBusy}
                  onClick={() => galleryInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs font-medium text-[var(--foreground)] disabled:opacity-50"
                >
                  <span className="material-icons-round text-sm">photo_library</span>
                  <span>{isEn ? 'From Album' : '从相册选择'}</span>
                </button>
              </div>
            </div>

            {/* 3. Full Module Grid */}
            <div className="mb-2 text-[11px] font-semibold text-[var(--muted-foreground)]">
              {isEn ? 'All Workspace Modules' : '全部功能模块'}
            </div>
            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-5">
              {HUB_SHORTCUTS.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => {
                      setHubOpen(false);
                      router.push(item.href);
                    }}
                    className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-1.5 py-2.5 text-center transition-all active:scale-95 ${
                      active
                        ? 'border-[var(--foreground)]/35 bg-[var(--foreground)]/12 text-[var(--foreground)]'
                        : 'border-[var(--card-border)]/70 bg-[var(--background)]/45 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <span className="material-icons-round text-[18px]">{item.icon}</span>
                    <span className="truncate text-[10px] font-medium">{isEn ? item.en : item.zh}</span>
                  </button>
                );
              })}
            </div>

            {/* PWA Home Screen tip for Safari / Mobile browsers */}
            {lanInfo?.isLanClient && !isStandalonePwa && (
              <div className="mt-3 rounded-xl border border-[var(--card-border)]/60 bg-[var(--background)]/40 px-3 py-2 text-[11px] text-[var(--muted-foreground)]">
                {isEn
                  ? 'Tip: Use Share -> Add to Home Screen for a full-screen native app experience.'
                  : '小技巧：点击浏览器「分享 → 添加到主屏幕」，即可像原生 iOS / iPadOS App 一样全屏使用。'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating Obsidian Glass Bottom Navigation Dock */}
      <nav
        aria-label="Mobile & Tablet Navigation"
        style={{
          bottom: 'calc(10px + env(safe-area-inset-bottom, 0px))',
          backgroundColor: 'color-mix(in srgb, var(--card-elevated, var(--card)) 86%, transparent)',
        }}
        className="fixed left-1/2 z-[9990] flex w-[min(94vw,480px)] -translate-x-1/2 items-center justify-between gap-1 rounded-[24px] border border-[var(--card-border)] px-2 py-1.5 shadow-2xl backdrop-blur-2xl"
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
          <span className="text-[10px] font-medium leading-none">{isEn ? 'Hub' : '全部'}</span>
        </button>
      </nav>
    </>,
    document.body,
  );
}
