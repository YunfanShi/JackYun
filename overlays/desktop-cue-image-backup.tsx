'use client';
import { useState } from 'react';

async function call(body: object) {
  const response = await fetch('/__desktop/cue-images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json() as { result?: unknown; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '图片备份操作失败');
  return data.result;
}
export default function DesktopCueImageBackup() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function backup() {
    setBusy(true); setMessage('');
    try {
      const data = await call({ action: 'backup' });
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `jackyun-cue-images-${new Date().toISOString().slice(0, 10)}.json`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000); setMessage('已生成图片备份文件，请确认下载完成。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败'); } finally { setBusy(false); }
  }
  async function restore(file?: File) {
    if (!file || !window.confirm('将备份中的图片合并到当前设备？已有图片会保留。')) return;
    setBusy(true); setMessage('');
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('备份文件超过 64 MB');
      const result = await call({ action: 'restore', archive: JSON.parse(await file.text()) }) as { added: number; total: number };
      setMessage(`已检查 ${result.total} 张图片，新增 ${result.added} 张。`);
    } catch (error) { setMessage(error instanceof Error ? error.message : '导入失败'); } finally { setBusy(false); }
  }
  return <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4"><h3 className="font-semibold">CUE 图片备份</h3><p className="mt-1 text-sm text-[var(--muted-foreground)]">图片单独存放；请与学习数据备份一起保存。当前单份备份上限 64 MB。</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void backup()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">导出图片备份</button><label className="cursor-pointer rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">合并图片备份<input disabled={busy} type="file" className="hidden" accept="application/json,.json" onChange={(event) => { void restore(event.target.files?.[0]); event.target.value = ''; }} /></label></div>{message && <p role="status" className="mt-3 text-sm">{message}</p>}</div>;
}
