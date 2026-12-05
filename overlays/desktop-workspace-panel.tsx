'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, workspaceStorage } from '@/lib/sync/repository';

type Snapshot = { id: string; createdAt: string; cueCount: number };
type Subject = { subject: string; count: number };
type ImportPreview = {
  valid: boolean;
  sourceKind: string;
  createdAt: string | null;
  cueImageCount: number;
  newCueImages: number;
  duplicateCueImages: number;
  hasLearningSnapshot: boolean;
  snapshotCueCount: number;
  moduleSummary: Array<{ id: string; keyCount: number }>;
  warnings: string[];
};

async function call<T>(url: string, body: object): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '数据库操作失败');
  return data.result;
}

export default function DesktopWorkspacePanel() {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingArchive, setPendingArchive] = useState<unknown>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const refresh = useCallback(async () => {
    const list = await call<Snapshot[]>('/__desktop/cue-images', { action: 'workspace-list' });
    setSnapshots(list);
    setSubjects(list.length ? await call<Subject[]>('/__desktop/cue-images', { action: 'workspace-subjects', id: list[0].id }) : []);
  }, []);

  useEffect(() => {
    void refresh().catch((error: unknown) => setMessage(error instanceof Error ? error.message : '读取数据库失败'));
  }, [refresh]);

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const context = await captureRepositoryContext();
      await flushLocalWrites();
      context.assertCurrent();
      const raw = workspaceStorage.getItem('jackyun_schedule_control_v1');
      if (!raw) throw new Error('当前设备还没有学习数据，先在学习页面创建或导入数据。');
      const result = await call<{ cueCount: number; existing: boolean }>('/__desktop/cue-images', { action: 'workspace-save', raw });
      context.assertCurrent();
      await refresh();
      setMessage(result.existing ? '当前数据与已有快照相同，未重复保存。' : `已保存数据库快照，包含 ${result.cueCount} 条 CUE。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function download(id: string) {
    setBusy(true);
    setMessage('');
    try {
      const raw = await call<string>('/__desktop/cue-images', { action: 'workspace-read', id });
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `jackyun-learning-snapshot-${id}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage('已生成原格式快照文件，请确认下载完成。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导出失败');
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
      link.download = `jackyun-desktop-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage('已生成一体化桌面备份（含 CUE 图片、最新学习快照与模块数据）。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '一体化备份导出失败');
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
      const result = await call<ImportPreview>('/__desktop/v1/storage', { action: 'preview-import', archive: parsed });
      setPendingArchive(parsed);
      setPreview(result);
      setMessage('已完成导入前预览，确认无误后点击“确认安全导入”（导入前会自动备份当前本地数据）。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '解析导入文件失败');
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
      const res = await call<{
        restoredImages: { added: number; skipped: number };
        importedSnapshot: { cueCount: number } | null;
        restoredModuleKeys: number;
      }>('/__desktop/v1/storage', {
        action: 'apply-import',
        archive: pendingArchive,
        currentLearningRaw,
      });
      setPendingArchive(null);
      setPreview(null);
      await refresh();
      setMessage(
        `导入完成：新增 ${res.restoredImages.added} 张图片（跳过重复 ${res.restoredImages.skipped} 张）` +
          `${res.importedSnapshot ? `，保存学习快照（${res.importedSnapshot.cueCount} 条 CUE）` : ''}` +
          `${res.restoredModuleKeys > 0 ? `，恢复模块记录 ${res.restoredModuleKeys} 条` : ''}。`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '安全导入失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4">
      <h3 className="font-semibold">学习数据库快照与一体化备份</h3>
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">
        一体化备份包含：CUE 图片库、最新学习快照、SQL 索引库（learning.sqlite）与模块隔离数据；<strong>暂不包含</strong>浏览器界面偏好、旧版 HTML 独立存储、云端待同步队列及已安装软件包程序文件。AI 的 JSON 导入导出流程不受影响。
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
          保存当前学习数据到数据库
        </button>
        <button type="button" disabled={busy} onClick={() => void exportAll()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
          导出一体化桌面备份
        </button>
        <label className="cursor-pointer rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
          预览并导入备份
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

      {preview && (
        <div className="mt-3 rounded-lg border border-[var(--card-border)] p-3 text-xs">
          <div className="font-semibold text-[var(--foreground)]">导入前预览（尚未写入数据）</div>
          <ul className="mt-1 space-y-1 text-[var(--muted-foreground)]">
            <li>来源类型：{preview.sourceKind}</li>
            <li>CUE 图片：共 {preview.cueImageCount} 张（新增 {preview.newCueImages} 张，重复跳过 {preview.duplicateCueImages} 张）</li>
            <li>学习数据快照：{preview.hasLearningSnapshot ? `包含 ${preview.snapshotCueCount} 条 CUE` : '无'}</li>
            <li>模块隔离数据：{preview.moduleSummary.length > 0 ? preview.moduleSummary.map((m) => `${m.id}(${m.keyCount}条)`).join('、') : '无'}</li>
          </ul>
          {preview.warnings.map((w) => (
            <p key={w} className="mt-1 text-amber-600">{w}</p>
          ))}
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void confirmImport()} className="rounded-lg bg-[#4285F4] px-3 py-1.5 text-white">
              确认安全导入
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setPendingArchive(null);
              }}
              className="rounded-lg border border-[var(--card-border)] px-3 py-1.5"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {message && <p role="status" className="mt-3 text-sm">{message}</p>}
      {snapshots.length > 0 && (
        <>
          <p className="mt-3 text-sm">最新快照：{snapshots[0].cueCount} 条 CUE · {new Date(snapshots[0].createdAt).toLocaleString()}</p>
          {subjects.length > 0 && (
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {subjects.map((item) => `${item.subject || '未分类'} ${item.count}`).join(' · ')}
            </p>
          )}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer">查看数据库快照（最近 {snapshots.length} 个）</summary>
            <ul className="mt-2 space-y-2">
              {snapshots.map((snapshot) => (
                <li key={snapshot.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{new Date(snapshot.createdAt).toLocaleString()} · {snapshot.cueCount} 条 CUE</span>
                  <button type="button" disabled={busy} onClick={() => void download(snapshot.id)} className="rounded-lg border border-[var(--card-border)] px-3 py-1">
                    导出原格式
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
