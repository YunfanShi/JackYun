'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, importRepositoryRecordIfMissing, workspaceStorage } from '@/lib/sync/repository';
import { isBackupableLegacyKey } from '@/lib/backup/pages';
import { useLanguage } from '@/components/language-provider';

type Snapshot = { id: string; createdAt: string; cueCount: number };
type TimeMachineSnapshot = {
  id: string;
  fileName: string;
  dateKey: string;
  createdAt: string;
  reason: 'daily-auto' | 'manual' | 'pre-restore' | string;
  cueCount: number;
  aiChatCount: number;
  timetableCount?: number;
  sizeBytes: number;
};
type TimeMachineState = {
  dir: string;
  retentionDays: number;
  snapshots: TimeMachineSnapshot[];
};
type ImportPreview = {
  valid: boolean;
  sourceKind: string;
  cueImageCount: number;
  newCueImages: number;
  duplicateCueImages: number;
  hasLearningSnapshot: boolean;
  snapshotCueCount: number;
  hasFocusData?: boolean;
  focusTimetableCount?: number;
  warnings: string[];
};

type PageData = { format: 'jackyun-page-data-v1'; entries: Record<string, string> };

function readPageData(archive: unknown): PageData | null {
  if (!archive || typeof archive !== 'object' || !('pageData' in archive)) return null;
  const data = (archive as { pageData?: unknown }).pageData;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('页面数据备份格式无效。');
  const { format, entries } = data as { format?: unknown; entries?: unknown };
  if (format !== 'jackyun-page-data-v1' || !entries || typeof entries !== 'object' || Array.isArray(entries)) {
    throw new Error('页面数据备份格式无效。');
  }
  for (const [key, value] of Object.entries(entries)) {
    if (!isBackupableLegacyKey(key) || typeof value !== 'string') {
      throw new Error('页面数据备份包含不支持的键或无效内容。');
    }
  }
  return data as PageData;
}

const CHROME_EXPORT_SNIPPET = `(()=>{const d={format:'jackyun-chrome-web-export-v1',origin:location.origin,exportedAt:new Date().toISOString(),items:{}};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k)d.items[k]=localStorage.getItem(k);}const b=new Blob([JSON.stringify(d)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='jackyun-chrome-migration-'+new Date().toISOString().slice(0,10)+'.json';a.click();console.log('已导出 '+Object.keys(d.items).length+' 项本机网页数据');})();`;

async function call<T>(url: string, body: object): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '操作失败');
  return data.result;
}

export default function DesktopWorkspacePanel() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [timeMachine, setTimeMachine] = useState<TimeMachineState | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [pendingArchive, setPendingArchive] = useState<unknown>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [pageDataCount, setPageDataCount] = useState(0);

  const refresh = useCallback(async () => {
    const [wsList, tmState] = await Promise.all([
      call<Snapshot[]>('/__desktop/cue-images', { action: 'workspace-list' }).catch(() => []),
      call<TimeMachineState>('/__desktop/v1/storage', { action: 'list-time-machine' }).catch(() => null),
    ]);
    setSnapshots(wsList);
    if (tmState) setTimeMachine(tmState);
  }, []);

  async function createTimeMachineNow() {
    setBusy(true);
    setMessage('');
    try {
      await flushLocalWrites();
      const created = await call<TimeMachineSnapshot>('/__desktop/v1/storage', { action: 'create-time-machine', reason: 'manual' });
      await refresh();
      setMessage(isEn
        ? `Time Machine snapshot created (${created.cueCount} CUEs · ${created.aiChatCount} AI chats).`
        : `已创建时光机快照（${created.cueCount} 条 CUE · ${created.aiChatCount} 段 AI 对话）。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Time Machine backup failed' : '时光机快照失败'));
    } finally {
      setBusy(false);
    }
  }

  async function restoreTimeMachine(id: string) {
    setBusy(true);
    setMessage('');
    try {
      const context = await captureRepositoryContext();
      await flushLocalWrites();
      context.assertCurrent();
      const currentLearningRaw = workspaceStorage.getItem('jackyun_schedule_control_v1') || '';
      await call('/__desktop/v1/storage', { action: 'restore-time-machine', id, currentLearningRaw });
      setConfirmRestoreId('');
      await refresh();
      setMessage(isEn
        ? `Restored snapshot ${id} (a safety backup was saved first). Reloading…`
        : `已回滚到时光机快照 ${id}（已先自动留存恢复前安全点），正在刷新页面…`);
      setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Restore failed' : '回滚失败'));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void refresh().catch(() => {});
  }, [refresh]);

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const context = await captureRepositoryContext();
      await flushLocalWrites();
      context.assertCurrent();
      const raw = workspaceStorage.getItem('jackyun_schedule_control_v1');
      if (!raw) throw new Error(isEn ? 'No local study data yet.' : '本机暂无学习数据。');
      const result = await call<{ cueCount: number; existing: boolean }>('/__desktop/cue-images', { action: 'workspace-save', raw });
      await refresh();
      setMessage(result.existing ? (isEn ? 'Already up to date.' : '当前已是最新快照。') : (isEn ? `Snapshot saved (${result.cueCount} CUEs).` : `已保存快照（${result.cueCount} 条 CUE）。`));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Save failed' : '保存失败'));
    } finally {
      setBusy(false);
    }
  }

  async function exportAll() {
    setBusy(true);
    setMessage('');
    try {
      const context = await captureRepositoryContext();
      await flushLocalWrites();
      context.assertCurrent();
      const entries = Object.fromEntries(
        Object.entries(workspaceStorage.snapshot()).filter(([key, value]) => isBackupableLegacyKey(key) && typeof value === 'string'),
      );
      const archive = await call<Record<string, unknown>>('/__desktop/v1/storage', { action: 'export-all' });
      context.assertCurrent();
      archive.pageData = { format: 'jackyun-page-data-v1', entries };
      const url = URL.createObjectURL(new Blob([JSON.stringify(archive)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `jackyun-desktop-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage(isEn ? 'Backup exported, including eligible page data and desktop databases.' : `备份已导出，包含桌面数据库和 ${Object.keys(entries).length} 项页面数据。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Export failed' : '导出失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectImportFile(file: File | null) {
    if (!file) return;
    setBusy(true);
    setMessage('');
    setPreview(null);
    setPendingArchive(null);
    setPageDataCount(0);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const pageData = readPageData(parsed);
      setPreview(await call<ImportPreview>('/__desktop/v1/storage', { action: 'preview-import', archive: parsed }));
      setPageDataCount(Object.keys(pageData?.entries ?? {}).length);
      setPendingArchive(parsed);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Unable to parse backup file' : '无法解析备份文件'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!pendingArchive) return;
    setBusy(true);
    setMessage('');
    let desktopRestored = false;
    try {
      const context = await captureRepositoryContext();
      await flushLocalWrites();
      context.assertCurrent();
      const pageData = readPageData(pendingArchive);
      const currentLearningRaw = workspaceStorage.getItem('jackyun_schedule_control_v1') || '';
      await call('/__desktop/v1/storage', { action: 'apply-import', archive: pendingArchive, currentLearningRaw });
      desktopRestored = true;
      context.assertCurrent();
      let imported = 0;
      let skipped = 0;
      for (const [key, value] of Object.entries(pageData?.entries ?? {})) {
        context.assertCurrent();
        if (await importRepositoryRecordIfMissing(key, value)) imported += 1;
        else skipped += 1;
      }
      setPendingArchive(null);
      setPreview(null);
      await refresh();
      setMessage(isEn ? `Backup restored. Added ${imported} missing page entries; kept ${skipped} existing entries.` : `备份恢复完成。新增 ${imported} 项缺失页面数据，保留 ${skipped} 项已有数据。`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : (isEn ? 'Restore failed' : '恢复失败');
      setMessage(desktopRestored
        ? (isEn ? `Desktop databases were restored, but page data restore stopped: ${detail}. Retry to merge missing entries.` : `桌面数据库已恢复，但页面数据恢复中断：${detail}。可重新导入以补充缺失项。`)
        : detail);
    } finally {
      setBusy(false);
    }
  }

  async function copyChromeSnippet() {
    try {
      await navigator.clipboard.writeText(CHROME_EXPORT_SNIPPET);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2400);
    } catch {
      setMessage(isEn ? 'Clipboard unavailable. Copy the snippet manually.' : '无法访问剪贴板，请手动复制下方导出脚本。');
    }
  }

  async function handleChromeWebImport(file: File | null) {
    if (!file) return;
    setBusy(true);
    setMessage('');
    try {
      const parsed = JSON.parse(await file.text()) as {
        format?: string;
        items?: Record<string, string | null>;
        cues?: unknown[];
      };

      // Support either full Chrome localStorage export OR direct schedule/CUE JSON
      let importedKeys = 0;
      let syncedCues = 0;

      if (parsed && parsed.items && typeof parsed.items === 'object') {
        for (const [k, v] of Object.entries(parsed.items)) {
          if (typeof v === 'string') {
            workspaceStorage.setItem(k, v);
            importedKeys += 1;
          }
        }
        const scheduleRaw = parsed.items['jackyun_schedule_control_v1'];
        if (typeof scheduleRaw === 'string' && scheduleRaw.trim()) {
          try {
            const syncRes = await call<{ cueCount?: number }>('/__desktop/v1/sql', {
              action: 'migrate',
              raw: scheduleRaw,
            });
            syncedCues = syncRes?.cueCount ?? 0;
            await call('/__desktop/cue-images', { action: 'workspace-save', raw: scheduleRaw });
          } catch {
            // Browser storage already populated even if schedule payload has no cues yet
          }
        }
      } else if (parsed && Array.isArray(parsed.cues)) {
        const raw = JSON.stringify(parsed);
        workspaceStorage.setItem('jackyun_schedule_control_v1', raw);
        importedKeys = 1;
        const syncRes = await call<{ cueCount?: number }>('/__desktop/v1/sql', {
          action: 'migrate',
          raw,
        });
        syncedCues = syncRes?.cueCount ?? 0;
      } else {
        throw new Error(isEn ? 'Unrecognized Chrome export file format.' : '未识别到 Chrome 网页版导出文件格式（请使用上方导出脚本生成的文件，或直接导入 JackYun 学习 JSON）');
      }

      await flushLocalWrites();
      await refresh();
      setMessage(
        isEn
          ? `Chrome migration complete: imported ${importedKeys} item(s)${syncedCues > 0 ? ` and synced ${syncedCues} CUE(s) to SQLite` : ''}. Refresh to view all data.`
          : `Chrome 网页版迁移完成：已导入 ${importedKeys} 项页面数据${syncedCues > 0 ? `，并同步 ${syncedCues} 条 CUE 到本地 SQLite` : ''}。建议刷新页面查看全部历史记录。`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Chrome migration failed' : 'Chrome 网页版迁移失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Dedicated Chrome Web -> Desktop Migration Channel */}
      <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">{isEn ? 'Migrate from Chrome Web App' : '从 Chrome 网页版一键迁移到桌面端'}</h3>
            <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
              {isEn
                ? 'Import your Schedule, CUE mistakes, IELTS Writing drafts, Study Plan, Vocab, and Countdowns from Chrome without cloud login.'
                : '完整迁入你在 Chrome 网页版里的日程、CUE 错题、雅思写作草稿、学习计划、词汇与倒计日，无需登录云端。'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copyChromeSnippet()}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
            >
              {copiedSnippet ? (isEn ? 'Snippet Copied ✓' : '已复制导出脚本 ✓') : (isEn ? '1. Copy Chrome Script' : '1. 复制 Chrome 导出脚本')}
            </button>
            <label className="cursor-pointer rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90">
              {isEn ? '2. Import Chrome Backup' : '2. 导入 Chrome 备份文件'}
              <input
                type="file"
                accept="application/json,.json"
                disabled={busy}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  e.target.value = '';
                  void handleChromeWebImport(file);
                }}
              />
            </label>
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-5 text-[var(--muted-foreground)]">
          {isEn
            ? <>Steps: Open JackYun in Chrome → Press <kbd className="rounded border border-[var(--card-border)] px-1">⌥⌘J</kbd> for Console → Paste script &amp; press Enter → Import the downloaded JSON.</>
            : <>操作步骤：在 Chrome 打开原来的 JackYun 网页 → 按 <kbd className="rounded border border-[var(--card-border)] px-1">⌥⌘J</kbd> 打开控制台 → 粘贴刚才复制的脚本并回车下载 JSON → 点击右侧「导入 Chrome 备份文件」即可。</>}
        </p>
      </div>

      {/* Unified Unlimited Local Backup & Restore */}
      <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">{isEn ? 'Unified Local Backup & Restore' : '本机一体化备份与恢复'}</h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              {snapshots.length > 0
                ? (isEn
                  ? `${snapshots.length} local snapshot(s) saved · Covers SQLite CUEs, images, timetable, focus rules & plugins`
                  : `已保存 ${snapshots.length} 份本机快照 · 包括桌面 SQLite、图片、课表、专注规则及插件数据`)
                : (isEn
                  ? 'Exports desktop databases and eligible page data. Device-only keys and known sensitive keys are excluded.'
                  : '导出桌面数据库及可备份的页面数据。设备专属项及已知敏感键不包含在内。')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]">
              {isEn ? 'Save Snapshot' : '立即快照'}
            </button>
            <button type="button" disabled={busy} onClick={() => void exportAll()} className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90">
              {isEn ? 'Export Full Backup' : '导出全量备份'}
            </button>
            <label className="cursor-pointer rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]">
              {isEn ? 'Import & Restore' : '导入恢复'}
              <input
                type="file"
                accept="application/json,.json"
                disabled={busy}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  e.target.value = '';
                  void handleSelectImportFile(file);
                }}
              />
            </label>
          </div>
        </div>

        {preview && (
          <div className="mt-4 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-4 text-xs">
            <div className="font-semibold text-[var(--foreground)]">{isEn ? 'Confirm Restore' : '确认恢复内容'}</div>
            <p className="mt-1 text-[var(--muted-foreground)]">{isEn ? `Page data: ${pageDataCount} entries. Existing entries remain unchanged.` : `页面数据：${pageDataCount} 项，仅补充缺失内容，已有内容保留。`}</p>
            <p className="mt-1 text-[var(--muted-foreground)]">
              {isEn
                ? `${preview.newCueImages} new image(s) · ${preview.hasLearningSnapshot ? `${preview.snapshotCueCount} CUE(s)` : 'No study snapshot'}${preview.hasFocusData ? ` · ${preview.focusTimetableCount ?? 0} timetable period(s)` : ''}`
                : `新增 ${preview.newCueImages} 张图片 · ${preview.hasLearningSnapshot ? `${preview.snapshotCueCount} 条 CUE` : '无学习快照'}${preview.hasFocusData ? ` · ${preview.focusTimetableCount ?? 0} 节周课表` : ''}`}
            </p>
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={busy} onClick={() => void confirmImport()} className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)]">
                {isEn ? 'Confirm Restore' : '确认恢复'}
              </button>
              <button type="button" disabled={busy} onClick={() => { setPreview(null); setPendingArchive(null); }} className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs">
                {isEn ? 'Cancel' : '取消'}
              </button>
            </div>
          </div>
        )}

        {message && <p role="status" className="mt-3 text-xs text-[var(--foreground)]">{message}</p>}
      </div>

      {/* Local Time Machine (Daily Rolling Auto Snapshots) */}
      <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {isEn ? 'Local Time Machine (Daily Auto-Backup)' : '本机时光机（每日自动滚动快照）'}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              {isEn
                ? `Silently snapshots SQLite CUEs, AI chats, timetable & focus rules on first launch each day · Keeps last ${timeMachine?.retentionDays ?? 14} snapshots.`
                : `每天首次启动静默热备 CUE、AI 对话、课表与专注规则，自动轮转保留最近 ${timeMachine?.retentionDays ?? 14} 份，一键安全回滚。`}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void createTimeMachineNow()}
            className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:opacity-90 disabled:opacity-50"
          >
            {isEn ? 'Snapshot Now' : '立即留存快照'}
          </button>
        </div>

        {timeMachine && timeMachine.snapshots.length > 0 ? (
          <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {timeMachine.snapshots.map((snap) => {
              const kb = Math.max(1, Math.round(snap.sizeBytes / 1024));
              const sizeLabel = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
              const reasonLabel =
                snap.reason === 'daily-auto'
                  ? (isEn ? 'Daily Auto' : '每日自动')
                  : snap.reason === 'pre-restore'
                    ? (isEn ? 'Pre-Restore' : '回滚前保护')
                    : (isEn ? 'Manual' : '手动快照');
              const isConfirming = confirmRestoreId === snap.id;
              return (
                <div
                  key={snap.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[var(--foreground)]">{snap.dateKey}</span>
                      <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                        {reasonLabel}
                      </span>
                      <span className="text-[11px] text-[var(--muted-foreground)]">{sizeLabel}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                      {isEn
                        ? `${snap.cueCount} CUEs · ${snap.aiChatCount} AI chats · ${new Date(snap.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : `${snap.cueCount} 条 CUE · ${snap.aiChatCount} 段 AI 对话 · ${new Date(snap.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void restoreTimeMachine(snap.id)}
                          className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                        >
                          {isEn ? 'Confirm Rollback' : '确认回滚'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmRestoreId('')}
                          className="rounded-md border border-[var(--card-border)] px-2 py-1 text-[11px] text-[var(--muted-foreground)]"
                        >
                          {isEn ? 'Cancel' : '取消'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRestoreId(snap.id)}
                        className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:opacity-85 disabled:opacity-50"
                      >
                        {isEn ? 'Rollback' : '一键回滚'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 text-xs text-[var(--muted-foreground)]">
            {isEn ? 'No Time Machine snapshots yet. One will be created automatically on startup or click "Snapshot Now".' : '暂无时光机快照，将在每日首次启动后自动生成，或点击上方「立即留存快照」。'}
          </p>
        )}
      </div>
    </div>
  );
}
