'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, workspaceStorage } from '@/lib/sync/repository';

type Snapshot = { id: string; createdAt: string; cueCount: number };
type Subject = { subject: string; count: number };
async function call<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/cue-images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json() as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '数据库操作失败');
  return data.result;
}
export default function DesktopWorkspacePanel() {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    const list = await call<Snapshot[]>({ action: 'workspace-list' }); setSnapshots(list);
    setSubjects(list.length ? await call<Subject[]>({ action: 'workspace-subjects', id: list[0].id }) : []);
  }, []);
  useEffect(() => { void refresh().catch((error: unknown) => setMessage(error instanceof Error ? error.message : '读取数据库失败')); }, [refresh]);
  async function save() {
    setBusy(true); setMessage('');
    try {
      const context = await captureRepositoryContext(); await flushLocalWrites(); context.assertCurrent();
      const raw = workspaceStorage.getItem('jackyun_schedule_control_v1');
      if (!raw) throw new Error('当前设备还没有学习数据，先在学习页面创建或导入数据。');
      const result = await call<{ cueCount: number; existing: boolean }>({ action: 'workspace-save', raw });
      context.assertCurrent(); await refresh();
      setMessage(result.existing ? '当前数据与已有快照相同，未重复保存。' : `已保存数据库快照，包含 ${result.cueCount} 条 CUE。`);
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败'); } finally { setBusy(false); }
  }
  async function download(id: string) {
    setBusy(true); setMessage('');
    try {
      const raw = await call<string>({ action: 'workspace-read', id });
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `jackyun-learning-snapshot-${id}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage('已生成原格式快照文件，请确认下载完成。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败'); } finally { setBusy(false); }
  }
  return <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4"><h3 className="font-semibold">学习数据库快照</h3><p className="mt-1 text-sm text-[var(--muted-foreground)]">将当前学习数据和 CUE 索引保存到本地 SQLite；现有学习数据仍使用原存储，AI 的 JSON 导入导出不受影响。</p><button type="button" disabled={busy} onClick={() => void save()} className="mt-3 rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">保存当前学习数据到数据库</button>{message && <p role="status" className="mt-3 text-sm">{message}</p>}{snapshots.length > 0 && <><p className="mt-3 text-sm">最新快照：{snapshots[0].cueCount} 条 CUE · {new Date(snapshots[0].createdAt).toLocaleString()}</p>{subjects.length > 0 && <p className="mt-1 text-xs text-[var(--muted-foreground)]">{subjects.map((item) => `${item.subject || '未分类'} ${item.count}`).join(' · ')}</p>}<details className="mt-3 text-sm"><summary className="cursor-pointer">查看数据库快照（最近 {snapshots.length} 个）</summary><ul className="mt-2 space-y-2">{snapshots.map((snapshot) => <li key={snapshot.id} className="flex flex-wrap items-center justify-between gap-2"><span>{new Date(snapshot.createdAt).toLocaleString()} · {snapshot.cueCount} 条 CUE</span><button type="button" disabled={busy} onClick={() => void download(snapshot.id)} className="rounded-lg border border-[var(--card-border)] px-3 py-1">导出原格式</button></li>)}</ul></details></>}</div>;
}
