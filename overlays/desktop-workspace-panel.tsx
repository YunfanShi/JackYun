'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, workspaceStorage } from '@/lib/sync/repository';

type Snapshot = { id: string; createdAt: string; cueCount: number };
type ImportPreview = {
  valid: boolean;
  sourceKind: string;
  cueImageCount: number;
  newCueImages: number;
  duplicateCueImages: number;
  hasLearningSnapshot: boolean;
  snapshotCueCount: number;
  warnings: string[];
};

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
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingArchive, setPendingArchive] = useState<unknown>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const refresh = useCallback(async () => {
    setSnapshots(await call<Snapshot[]>('/__desktop/cue-images', { action: 'workspace-list' }));
  }, []);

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
      if (!raw) throw new Error('本机暂无学习数据。');
      const result = await call<{ cueCount: number; existing: boolean }>('/__desktop/cue-images', { action: 'workspace-save', raw });
      await refresh();
      setMessage(result.existing ? '当前已是最新快照。' : `已保存快照（${result.cueCount} 条 CUE）。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function exportAll() {
    setBusy(true);
    setMessage('');
    try {
      const archive = await call<object>('/__desktop/v1/storage', { action: 'export-all' });
      const url = URL.createObjectURL(new Blob([JSON.stringify(archive)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `jackyun-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage('已导出完整本机备份。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导出失败');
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
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      setPreview(await call<ImportPreview>('/__desktop/v1/storage', { action: 'preview-import', archive: parsed }));
      setPendingArchive(parsed);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '无法解析备份文件');
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!pendingArchive) return;
    setBusy(true);
    setMessage('');
    try {
      const currentLearningRaw = workspaceStorage.getItem('jackyun_schedule_control_v1') || '';
      await call('/__desktop/v1/storage', { action: 'apply-import', archive: pendingArchive, currentLearningRaw });
      setPendingArchive(null);
      setPreview(null);
      await refresh();
      setMessage('备份恢复完成。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '恢复失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">备份与恢复</h3>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            {snapshots.length > 0 ? `已保存 ${snapshots.length} 份本机快照 · 含学习数据、图片与插件数据` : '导出或恢复本机学习数据与图片。'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]">
            立即快照
          </button>
          <button type="button" disabled={busy} onClick={() => void exportAll()} className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90">
            导出备份
          </button>
          <label className="cursor-pointer rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]">
            导入恢复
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
          <div className="font-semibold text-[var(--foreground)]">确认恢复内容</div>
          <p className="mt-1 text-[var(--muted-foreground)]">
            新增 {preview.newCueImages} 张图片 · {preview.hasLearningSnapshot ? `${preview.snapshotCueCount} 条 CUE` : '无学习快照'}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void confirmImport()} className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)]">
              确认恢复
            </button>
            <button type="button" disabled={busy} onClick={() => { setPreview(null); setPendingArchive(null); }} className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs">
              取消
            </button>
          </div>
        </div>
      )}

      {message && <p role="status" className="mt-3 text-xs text-[var(--foreground)]">{message}</p>}
    </div>
  );
}
