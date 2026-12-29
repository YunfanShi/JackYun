'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLanguage } from '@/components/language-provider';
import { jyProgress } from '@/components/ui/desktop-global-feedback';

type PowerStatus = {
  active: boolean;
  platform: string;
  startedAtMs: number | null;
  expiresAtMs: number | null;
  remainingSec: number | null;
  indefinite: boolean;
};

type ActiveWindow = {
  id: string;
  title: string;
  path: string;
  width: number;
  height: number;
};

type Diagnostics = {
  desktopVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  portalSource: string;
  rollbackNotice: string;
  dataDir: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  memoryHeapUsedMb?: number;
  memoryHeapTotalMb?: number;
  host?: {
    hostname: string;
    osRelease: string;
    cpuCount: number;
    cpuModel: string;
    totalMemMb: number;
    freeMemMb: number;
    usedMemPercent: number;
    loadAvg1m: number;
    loadAvg5m: number;
  };
  power?: PowerStatus;
  launchAtLogin?: boolean;
  activeWindows?: ActiveWindow[];
  databases: {
    learningDbBytes?: number;
    focusDbBytes?: number;
    cueImagesBytes: number;
    workspaceBytes: number;
    aiChatsBytes?: number;
    kbBytes?: number;
    notesBytes?: number;
    totalDbBytes?: number;
  };
  installedPackagesCount: number;
  recentLogs: string[];
};

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUptime(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export default function DesktopDiagnosticsPanel() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [info, setInfo] = useState<Diagnostics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState('');
  const [autoCheckUpdates, setAutoCheckUpdates] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem('jackyun_auto_check_updates_v1') !== '0';
    } catch {
      return true;
    }
  });

  function toggleAutoCheckUpdates() {
    const next = !autoCheckUpdates;
    setAutoCheckUpdates(next);
    try {
      window.localStorage.setItem('jackyun_auto_check_updates_v1', next ? '1' : '0');
    } catch {}
    jyProgress.done(`pref-auto-update-${Date.now()}`, {
      title: next
        ? (isEn ? 'Auto-check updates enabled' : '已开启启动自动检测新版本')
        : (isEn ? 'Auto-check updates disabled' : '已关闭启动自动检测新版本'),
    });
  }

  async function runSnapshotBackup() {
    setActionBusy('create-data-snapshot');
    const progId = jyProgress.start({
      title: isEn ? 'Creating Local Data Snapshot' : '正在创建本地 SQLite 快照备份',
      percent: 45,
    });
    try {
      const res = await fetch('/__desktop/v1/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create-data-snapshot' }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || '备份失败');
      const snap = j?.result?.snapshot;
      const mb = snap ? (snap.totalBytes / (1024 * 1024)).toFixed(2) : '0';
      jyProgress.done(progId, {
        title: isEn ? 'Snapshot Saved' : '本地数据快照已保存',
        detail: snap ? `${snap.snapshotName}（${snap.fileCount} 个库 · ${mb} MB）` : undefined,
      });
    } catch (err) {
      jyProgress.fail(progId, {
        title: isEn ? 'Snapshot Failed' : '快照备份失败',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionBusy('');
    }
  }

  async function runClearCaches() {
    setActionBusy('clear-caches');
    const progId = jyProgress.start({
      title: isEn ? 'Clearing temporary caches…' : '正在清理临时缓存与冗余日志…',
      percent: 50,
    });
    try {
      const res = await fetch('/__desktop/v1/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-caches' }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || '清理失败');
      const kb = Math.round(Number(j?.result?.freedBytes || 0) / 1024);
      jyProgress.done(progId, {
        title: isEn ? 'Caches Cleared' : '缓存清理完成',
        detail: isEn ? `Freed ${kb} KB (${j?.result?.removedFiles || 0} files)` : `释放 ${kb} KB（清理 ${j?.result?.removedFiles || 0} 项临时文件）`,
      });
      await load();
    } catch (err) {
      jyProgress.fail(progId, {
        title: isEn ? 'Cache cleanup failed' : '缓存清理失败',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionBusy('');
    }
  }
  const [notice, setNotice] = useState('');
  const [logFilter, setLogFilter] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const response = await fetch('/__desktop/v1/diagnostics', { cache: 'no-store' });
      const data = (await response.json()) as { result?: Diagnostics; error?: string };
      if (!response.ok || !data.result) throw new Error(data.error || (isEn ? 'Failed to load diagnostics' : '读取诊断信息失败'));
      setInfo((prev) => (JSON.stringify(prev) === JSON.stringify(data.result) ? prev : data.result!));
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : (isEn ? 'Failed to load diagnostics' : '读取诊断信息失败'));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isEn]);

  useEffect(() => {
    void load(false);
    const onVisible = () => {
      if (!document.hidden) void load(true);
    };
    const timer = setInterval(() => {
      if (!document.hidden) void load(true);
    }, 10000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const runSystemAction = async (action: string, payload: Record<string, unknown> = {}, successText = '') => {
    setActionBusy(action);
    setNotice('');
    try {
      const res = await fetch('/__desktop/v1/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || '操作失败');
      if (successText) setNotice(successText);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setActionBusy('');
    }
  };

  const copyReport = async () => {
    if (!info) return;
    const summary = {
      desktopVersion: info.desktopVersion,
      nodeVersion: info.nodeVersion,
      platform: `${info.platform}/${info.arch}`,
      uptimeSeconds: info.uptimeSeconds,
      memoryRssMb: info.memoryRssMb,
      host: info.host ? { cpuCount: info.host.cpuCount, usedMemPercent: info.host.usedMemPercent, loadAvg1m: info.host.loadAvg1m } : undefined,
      powerActive: info.power?.active ?? false,
      databases: info.databases,
      installedPackagesCount: info.installedPackagesCount,
      recentLogsTail: info.recentLogs.slice(-15),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(summary, null, 2));
      setNotice(isEn ? 'Sanitized diagnostic report copied' : '已复制脱敏系统诊断报告');
    } catch {
      setError(isEn ? 'Clipboard unavailable' : '无法访问剪贴板');
    }
  };

  const dbItems = useMemo(() => {
    if (!info) return [];
    return [
      { label: isEn ? 'Learning & CUE DB' : '学习与 CUE 主库', bytes: info.databases.learningDbBytes || 0 },
      { label: isEn ? 'Timetable & Focus DB' : '课表与专注库', bytes: info.databases.focusDbBytes || 0 },
      { label: isEn ? 'CUE Images DB' : 'CUE 图片库', bytes: info.databases.cueImagesBytes || 0 },
      { label: isEn ? 'Workspace Snapshot' : '工作台快照库', bytes: info.databases.workspaceBytes || 0 },
      { label: isEn ? 'AI Chats DB' : 'AI 对话记录库', bytes: info.databases.aiChatsBytes || 0 },
      { label: isEn ? 'Knowledge Base & Notes' : '知识库与笔记库', bytes: (info.databases.kbBytes || 0) + (info.databases.notesBytes || 0) },
    ];
  }, [info, isEn]);

  const filteredLogs = useMemo(() => {
    if (!info?.recentLogs) return [];
    const q = logFilter.trim().toLowerCase();
    if (!q) return info.recentLogs;
    return info.recentLogs.filter((line) => line.toLowerCase().includes(q));
  }, [info, logFilter]);

  return (
    <div className="space-y-5">
      {/* Header & Native macOS Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            {isEn ? 'macOS System Health & Native Controls' : 'macOS 系统健康监控与原生控制'}
          </h3>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            {info
              ? `JackYun Desktop v${info.desktopVersion} · Node ${info.nodeVersion} · ${info.platform}/${info.arch}`
              : (isEn ? 'Collecting live runtime telemetry…' : '正在读取本地运行遥测数据…')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={actionBusy === 'toggle-power'}
            onClick={() =>
              void runSystemAction(
                'toggle-power',
                { enabled: !info?.power?.active },
                info?.power?.active
                  ? (isEn ? 'Keep-Awake stopped' : '已关闭系统防休眠')
                  : (isEn ? 'Keep-Awake active (macOS caffeinate)' : '已开启 macOS 防休眠（屏幕常亮）'),
              )
            }
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
              info?.power?.active
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--foreground)]/30'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${info?.power?.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400'}`} />
            <span>{info?.power?.active ? (isEn ? 'Keep-Awake On' : '防休眠运行中') : (isEn ? 'Keep-Awake Off' : '开启防休眠')}</span>
          </button>

          <button
            type="button"
            disabled={actionBusy === 'open-data-dir'}
            onClick={() => void runSystemAction('open-data-dir', {}, isEn ? 'Opened data folder in Finder' : '已在 Finder 中打开数据目录')}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
          >
            <span className="material-icons-round text-sm">folder_open</span>
            <span>{isEn ? 'Reveal Data' : '打开数据目录'}</span>
          </button>

          <button
            type="button"
            disabled={actionBusy === 'notify'}
            onClick={() =>
              void runSystemAction(
                'notify',
                {
                  title: 'JackYun Desktop',
                  subtitle: isEn ? 'System Check' : '系统自检',
                  body: isEn ? 'Native macOS notification bridge is working.' : 'macOS 原生通知通道已就绪。',
                },
                isEn ? 'Test notification dispatched' : '已发送 macOS 原生测试通知',
              )
            }
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
          >
            <span className="material-icons-round text-sm">notifications_active</span>
            <span>{isEn ? 'Test Notify' : '测试通知'}</span>
          </button>

          <button
            type="button"
            onClick={() => void copyReport()}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
          >
            <span className="material-icons-round text-sm">content_copy</span>
            <span>{isEn ? 'Copy Report' : '复制诊断报告'}</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
          >
            <span className="material-icons-round text-sm">refresh</span>
            <span>{loading ? (isEn ? 'Refreshing…' : '刷新中') : (isEn ? 'Refresh' : '刷新')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-600 dark:text-emerald-400">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-500">
          {error}
        </div>
      )}

      {/* System Preferences & Software Maintenance */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">
              {isEn ? 'Auto-Check Updates' : '启动自动检测新版本'}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
              {isEn ? 'Silently check GitHub Releases on every launch.' : '每次打开软件自动静默检查新版本并右下角提醒。'}
            </p>
          </div>
          <button
            type="button"
            onClick={toggleAutoCheckUpdates}
            className={`self-start rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
              autoCheckUpdates
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
            }`}
          >
            {autoCheckUpdates ? (isEn ? 'Enabled' : '已开启') : (isEn ? 'Disabled' : '已关闭')}
          </button>
        </div>

        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">
              {isEn ? 'Launch at Login' : 'macOS 开机自启动'}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
              {isEn ? 'Start JackYun automatically via LaunchAgent.' : '登录 macOS 后自动拉起 JackYun 与课表灵动岛。'}
            </p>
          </div>
          <button
            type="button"
            disabled={actionBusy === 'set-launch-at-login'}
            onClick={() =>
              void runSystemAction(
                'set-launch-at-login',
                { enabled: !info?.launchAtLogin },
                !info?.launchAtLogin
                  ? (isEn ? 'Launch at Login enabled' : '已开启 macOS 开机自启动')
                  : (isEn ? 'Launch at Login disabled' : '已关闭 macOS 开机自启动'),
              )
            }
            className={`self-start rounded-full px-3 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
              info?.launchAtLogin
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
            }`}
          >
            {info?.launchAtLogin ? (isEn ? 'Enabled' : '已开启') : (isEn ? 'Disabled' : '未开启')}
          </button>
        </div>

        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">
              {isEn ? 'Local Data Snapshot' : '一键本地数据快照'}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
              {isEn ? 'Snapshot all SQLite DBs (keeps latest 10).' : '备份全部 SQLite 数据库至 backups/（自动留存近 10 份）。'}
            </p>
          </div>
          <button
            type="button"
            disabled={actionBusy === 'create-data-snapshot'}
            onClick={() => void runSnapshotBackup()}
            className="self-start rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.06] px-3 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.12] disabled:opacity-50"
          >
            {actionBusy === 'create-data-snapshot' ? (isEn ? 'Saving…' : '备份中…') : (isEn ? 'Backup Now' : '立即快照')}
          </button>
        </div>

        <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3.5">
          <div>
            <div className="text-xs font-semibold text-[var(--foreground)]">
              {isEn ? 'Cache & Log Cleanup' : '清理临时缓存'}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
              {isEn ? 'Clean temp downloads & trim large logs safely.' : '安全清理临时下载缓存并裁切超大日志，不删任何学习数据。'}
            </p>
          </div>
          <button
            type="button"
            disabled={actionBusy === 'clear-caches'}
            onClick={() => void runClearCaches()}
            className="self-start rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.06] px-3 py-1 text-[11px] font-semibold text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.12] disabled:opacity-50"
          >
            {actionBusy === 'clear-caches' ? (isEn ? 'Cleaning…' : '清理中…') : (isEn ? 'Clean Now' : '一键清理')}
          </button>
        </div>
      </div>

      {info && (
        <>
          {/* Live Telemetry Grid */}
          <div className="grid gap-3.5 md:grid-cols-3">
            {/* Host Memory & CPU */}
            <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted-foreground)]">
                <span>{isEn ? 'HOST MEMORY & CPU' : '宿主机内存与负载'}</span>
                <span className="jy-tabular font-semibold text-[var(--foreground)]">
                  {info.host ? `${info.host.usedMemPercent}%` : '--'}
                </span>
              </div>
              <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--card-border)]">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    (info.host?.usedMemPercent ?? 0) > 85 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(4, info.host?.usedMemPercent ?? 0))}%` }}
                />
              </div>
              <div className="mt-2.5 space-y-1 text-xs text-[var(--muted-foreground)]">
                <div className="flex justify-between">
                  <span>{isEn ? 'System RAM' : '物理内存'}</span>
                  <span className="jy-tabular text-[var(--foreground)]">
                    {info.host ? `${(info.host.freeMemMb / 1024).toFixed(1)} GB 可用 / ${(info.host.totalMemMb / 1024).toFixed(0)} GB` : '--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{isEn ? 'CPU / Load (1m)' : 'CPU 核心 / 1m 负载'}</span>
                  <span className="jy-tabular text-[var(--foreground)]">
                    {info.host ? `${info.host.cpuCount} 核 · ${info.host.loadAvg1m}` : '--'}
                  </span>
                </div>
              </div>
            </div>

            {/* Portal Process */}
            <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted-foreground)]">
                <span>{isEn ? 'DESKTOP KERNEL' : '桌面微内核进程'}</span>
                <span className="jy-tabular font-semibold text-[var(--foreground)]">{formatUptime(info.uptimeSeconds)}</span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="jy-tabular text-2xl font-semibold text-[var(--foreground)]">{info.memoryRssMb}</span>
                <span className="text-xs text-[var(--muted-foreground)]">MB RSS</span>
              </div>
              <div className="mt-2 space-y-1 text-xs text-[var(--muted-foreground)]">
                <div className="flex justify-between">
                  <span>{isEn ? 'V8 Heap' : 'V8 堆内存'}</span>
                  <span className="jy-tabular text-[var(--foreground)]">
                    {info.memoryHeapUsedMb ?? 0} / {info.memoryHeapTotalMb ?? 0} MB
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{isEn ? 'Packages / Source' : '扩展包 / 来源'}</span>
                  <span className="text-[var(--foreground)]">
                    {info.installedPackagesCount} · {info.portalSource}
                  </span>
                </div>
              </div>
            </div>

            {/* Active Windows & System Permissions */}
            <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted-foreground)]">
                <span>{isEn ? 'WINDOWS & PERMISSIONS' : '活跃悬浮窗与系统权限'}</span>
                <span className="jy-tabular font-semibold text-[var(--foreground)]">
                  {info.activeWindows?.length ?? 0}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {info.activeWindows && info.activeWindows.length > 0 ? (
                  info.activeWindows.map((w) => (
                    <span
                      key={w.id}
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px] text-[var(--foreground)]"
                    >
                      {w.title.replace(/^JackYun\s*·\s*/, '')}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-[var(--muted-foreground)]">
                    {isEn ? 'No active floating windows' : '当前无额外悬浮窗运行'}
                  </span>
                )}
              </div>
              <div className="mt-3 space-y-2 border-t border-[var(--card-border)] pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[var(--foreground)]">
                    {isEn ? 'macOS System Permissions' : 'macOS 系统权限授权'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void runSystemAction('request-permission', { permission: 'all' })}
                    className="rounded-lg bg-[var(--brand)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                  >
                    {isEn ? 'Request All via macOS' : '一键向系统请求全部权限'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runSystemAction('request-permission', { permission: 'notifications' })}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-left text-[11px] text-[var(--foreground)] hover:border-[var(--brand)]/50"
                  >
                    🔔 {isEn ? 'Request Notifications' : '请求通知权限'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runSystemAction('request-permission', { permission: 'microphone' })}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-left text-[11px] text-[var(--foreground)] hover:border-[var(--brand)]/50"
                  >
                    🎙️ {isEn ? 'Request Microphone' : '请求麦克风权限'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runSystemAction('request-permission', { permission: 'accessibility' })}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-left text-[11px] text-[var(--foreground)] hover:border-[var(--brand)]/50"
                  >
                    🛡️ {isEn ? 'Request Accessibility' : '请求辅助功能权限'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runSystemAction('request-permission', { permission: 'automation' })}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-left text-[11px] text-[var(--foreground)] hover:border-[var(--brand)]/50"
                  >
                    🤖 {isEn ? 'Request Automation' : '请求自动化权限'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px]">
                  <span className="text-[var(--muted-foreground)]">{isEn ? 'System Settings:' : '打开系统设置：'}</span>
                  <button type="button" onClick={() => void runSystemAction('open-settings', { pane: 'notifications' })} className="underline text-[var(--muted-foreground)] hover:text-[var(--foreground)]">{isEn ? 'Notifications' : '通知'}</button>
                  <button type="button" onClick={() => void runSystemAction('open-settings', { pane: 'microphone' })} className="underline text-[var(--muted-foreground)] hover:text-[var(--foreground)]">{isEn ? 'Microphone' : '麦克风'}</button>
                  <button type="button" onClick={() => void runSystemAction('open-settings', { pane: 'accessibility' })} className="underline text-[var(--muted-foreground)] hover:text-[var(--foreground)]">{isEn ? 'Accessibility' : '辅助功能'}</button>
                  <button type="button" onClick={() => void runSystemAction('open-settings', { pane: 'automation' })} className="underline text-[var(--muted-foreground)] hover:text-[var(--foreground)]">{isEn ? 'Automation' : '自动化'}</button>
                </div>
              </div>
            </div>
          </div>

          {/* Local SQLite Storage Breakdown */}
          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-[var(--foreground)]">
                  {isEn ? 'Local SQLite Storage Footprint' : '本地 SQLite 存储占用明细'}
                </h4>
                <p className="mt-0.5 truncate text-[11px] text-[var(--muted-foreground)]">{info.dataDir}</p>
              </div>
              <span className="jy-tabular rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-xs font-semibold text-[var(--foreground)]">
                {isEn ? 'Total' : '总计'} {formatBytes(info.databases.totalDbBytes || 0)}
              </span>
            </div>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {dbItems.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
                >
                  <span className="truncate text-[var(--muted-foreground)]">{item.label}</span>
                  <span className="jy-tabular shrink-0 font-medium text-[var(--foreground)]">{formatBytes(item.bytes)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Runtime Logs Viewer */}
          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--foreground)]">
                {isEn ? `Runtime Logs (${filteredLogs.length})` : `运行日志（最近 ${filteredLogs.length} 条）`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                  placeholder={isEn ? 'Filter logs (ERROR, INFO...)' : '搜索日志关键词…'}
                  className="h-7 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs text-[var(--foreground)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void runSystemAction('open-logs', {}, isEn ? 'Revealed desktop.log in Finder' : '已在 Finder 中定位日志文件')}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {isEn ? 'Open File' : '定位文件'}
                </button>
                <button
                  type="button"
                  disabled={actionBusy === 'clear-logs'}
                  onClick={() => void runSystemAction('clear-logs', {}, isEn ? 'Logs cleared' : '已清空运行日志')}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-rose-500"
                >
                  {isEn ? 'Clear' : '清空日志'}
                </button>
              </div>
            </div>
            <pre className="mt-3 max-h-56 overflow-auto rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 font-mono text-[11px] leading-relaxed text-[var(--muted-foreground)]">
              {filteredLogs.length > 0
                ? filteredLogs.join('\n')
                : (isEn ? 'No matching log entries.' : '暂无匹配的运行日志。')}
            </pre>
          </div>
        </>
      )}
    </div>
  );
}
