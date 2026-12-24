'use client';

import { useState } from 'react';
import { useLanguage } from '@/components/language-provider';
import { jyProgress } from '@/components/ui/desktop-global-feedback';

async function call(body: object) {
  const response = await fetch('/__desktop/v1/cue-images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as { result?: unknown; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '图片备份操作失败');
  return data.result;
}

export default function DesktopCueImageBackup() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  async function backup() {
    setBusy(true);
    setMessage('');
    const progId = jyProgress.start({
      title: isEn ? 'Exporting CUE Image Backup' : '正在导出 CUE 图片备份',
      detail: isEn ? 'Packaging cue-images.sqlite…' : '正在打包本地 cue-images.sqlite…',
      percent: 28,
    });
    try {
      const data = await call({ action: 'backup' });
      jyProgress.update(progId, { percent: 85, detail: isEn ? 'Generating download…' : '正在生成备份文件…' });
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `jackyun-cue-images-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      const okMsg = isEn ? 'Image backup file generated.' : '已生成图片备份文件，请确认下载完成。';
      setMessage(okMsg);
      jyProgress.done(progId, { title: isEn ? 'CUE Image Backup Ready' : 'CUE 图片备份已导出', detail: okMsg });
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : (isEn ? 'Export failed' : '导出失败');
      setMessage(errMsg);
      jyProgress.fail(progId, { title: isEn ? 'Image Backup Failed' : '图片备份导出失败', detail: errMsg, onRetry: () => void backup() });
    } finally {
      setBusy(false);
    }
  }

  async function confirmRestore() {
    if (!pendingFiles.length) return;
    const filesToMerge = [...pendingFiles];
    setBusy(true);
    setMessage('');
    let totalChecked = 0;
    let totalAdded = 0;
    const failedDetails: string[] = [];
    const progId = jyProgress.start({
      title: isEn ? `Merging ${filesToMerge.length} Image Backup(s)` : `正在合并 ${filesToMerge.length} 个图片备份`,
      detail: filesToMerge[0]?.name || '',
      percent: 4,
    });
    try {
      for (let i = 0; i < filesToMerge.length; i += 1) {
        const file = filesToMerge[i];
        const pct = Math.max(6, Math.round((i / filesToMerge.length) * 92));
        const stepMsg = isEn
          ? `Merging ${i + 1} / ${filesToMerge.length}: ${file.name}`
          : `正在合并第 ${i + 1} / ${filesToMerge.length} 个：${file.name}`;
        jyProgress.update(progId, { detail: stepMsg, percent: pct });
        if (filesToMerge.length > 1) {
          setMessage(`${stepMsg}…`);
        }
        try {
          const result = (await call({
            action: 'restore',
            archive: JSON.parse((await file.text()).replace(/^\uFEFF/, '')),
          })) as { added: number; total: number };
          totalChecked += Number(result.total) || 0;
          totalAdded += Number(result.added) || 0;
        } catch (err) {
          const reason = err instanceof Error ? err.message : (isEn ? 'Invalid JSON' : '格式无效');
          failedDetails.push(`${file.name}（${reason}）`);
        }
      }
      const failedCount = failedDetails.length;
      const summary = isEn
        ? `Processed ${filesToMerge.length} file(s): checked ${totalChecked} image(s), merged ${totalAdded} new${failedCount ? ` (${failedCount} failed: ${failedDetails.slice(0, 2).join(', ')})` : ''}.`
        : `已处理 ${filesToMerge.length} 个备份：检查 ${totalChecked} 张图片，新增合并 ${totalAdded} 张${failedCount ? `；${failedCount} 个失败：${failedDetails.slice(0, 2).join('、')}` : ''}（原有图片已保留）。`;
      setMessage(summary);
      if (failedCount > 0 && failedCount === filesToMerge.length) {
        jyProgress.fail(progId, {
          title: isEn ? 'Image Backup Merge Failed' : '图片备份合并失败',
          detail: failedDetails.slice(0, 2).join('；'),
        });
      } else {
        jyProgress.done(progId, {
          title: isEn ? 'Image Backup Merged' : '图片备份合并完成',
          detail: summary,
        });
      }
      setPendingFiles([]);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : (isEn ? 'Import failed' : '导入失败');
      setMessage(errMsg);
      jyProgress.fail(progId, { title: isEn ? 'Image Backup Merge Failed' : '图片备份合并失败', detail: errMsg });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4">
      <h3 className="font-semibold text-[var(--foreground)]">{isEn ? 'CUE Image Backup' : 'CUE 图片备份'}</h3>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">
        {isEn
          ? 'Images are stored locally in cue-images.sqlite. Importing merges safely without deleting existing images.'
          : '图片单独存放在本地 cue-images.sqlite；合并导入只会增量补充，不会删除现有图片。'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void backup()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
        >
          {isEn ? 'Export Image Backup' : '导出图片备份'}
        </button>
        <label className="cursor-pointer rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]">
          {isEn ? 'Merge Image Backups (Multi)' : '合并图片备份（支持多选）'}
          <input
            disabled={busy}
            type="file"
            multiple
            className="hidden"
            accept="application/json,.json"
            onChange={(event) => {
              const files = Array.from(event.target.files || []);
              if (files.length) setPendingFiles(files);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      {pendingFiles.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
          <span className="text-[var(--foreground)]">
            {pendingFiles.length === 1
              ? (isEn
                  ? `Merge "${pendingFiles[0].name}" (${Math.ceil(pendingFiles[0].size / 1024)} KB) into local images?`
                  : `确认将「${pendingFiles[0].name}」（${Math.ceil(pendingFiles[0].size / 1024)} KB）合并到当前设备？已有图片会保留。`)
              : (isEn
                  ? `Batch merge ${pendingFiles.length} backup files (${Math.ceil(pendingFiles.reduce((s, f) => s + f.size, 0) / 1024)} KB total)?`
                  : `确认自动批量合并 ${pendingFiles.length} 个图片备份文件（共 ${Math.ceil(pendingFiles.reduce((s, f) => s + f.size, 0) / 1024)} KB）？已有图片会全部保留。`)}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirmRestore()}
              className="rounded-lg bg-[var(--foreground)] px-3 py-1 text-[11px] font-semibold text-[var(--background)]"
            >
              {isEn ? 'Confirm Merge' : '确认合并'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPendingFiles([])}
              className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)]"
            >
              {isEn ? 'Cancel' : '取消'}
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" className="mt-3 text-xs text-emerald-500">
          {message}
        </p>
      )}
    </div>
  );
}
