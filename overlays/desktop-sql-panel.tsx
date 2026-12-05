'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, workspaceStorage } from '@/lib/sync/repository';

type SqlStats = {
  schemaVersion: number;
  integrityOk: boolean;
  totalCues: number;
  subjects: Array<{ subject: string; count: number }>;
  lastSyncedAt: string | null;
};

type CueRow = {
  id: string;
  subjectName: string;
  unit: string;
  prompt: string;
  status: string;
};

async function callSql<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || 'SQL 请求失败');
  return data.result;
}

export default function DesktopSqlPanel() {
  const [stats, setStats] = useState<SqlStats | null>(null);
  const [query, setQuery] = useState('');
  const [subject, setSubject] = useState('');
  const [rows, setRows] = useState<CueRow[]>([]);
  const [total, setTotal] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const nextStats = await callSql<SqlStats>({ action: 'stats' });
    setStats(nextStats);
  }, []);

  useEffect(() => {
    void refresh().catch((err: unknown) => setMessage(err instanceof Error ? err.message : '读取 SQL 状态失败'));
  }, [refresh]);

  async function syncNow() {
    setBusy(true);
    setMessage('');
    try {
      const ctx = await captureRepositoryContext();
      await flushLocalWrites();
      ctx.assertCurrent();
      const raw = workspaceStorage.getItem('jackyun_schedule_control_v1');
      if (!raw) throw new Error('当前设备还没有学习数据，先在学习页面创建或导入数据。');
      const res = await callSql<{ cueCount: number; subjectCount: number }>({ action: 'sync', raw });
      await refresh();
      setMessage(`已同步到规范化 SQL 主库：${res.cueCount} 条 CUE，覆盖 ${res.subjectCount} 个学科。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '同步失败');
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    setBusy(true);
    setMessage('');
    try {
      const res = await callSql<{ total: number; items: CueRow[] }>({
        action: 'query',
        subject,
        query,
        limit: 20,
      });
      setTotal(res.total);
      setRows(res.items);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '检索失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4">
      <h3 className="font-semibold">本地 SQL 索引库（learning.sqlite）</h3>
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">
        将当前浏览器学习数据同步到规范化 SQLite 索引库（含 Schema 迁移、完整性检查与防清空保护），支持按学科与关键字即时检索；当前浏览器存储仍为页面主存储，AI JSON 导入导出不变。
      </p>

      {stats && (
        <dl className="mt-3 space-y-1 text-xs text-[var(--muted-foreground)]">
          <div className="flex justify-between gap-4">
            <dt>Schema 版本 / 完整性校验</dt>
            <dd>v{stats.schemaVersion} · {stats.integrityOk ? '完整性正常' : '需修复'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>已入库 CUE / 学科数</dt>
            <dd>{stats.totalCues} 条 · {stats.subjects.length} 个学科</dd>
          </div>
          {stats.lastSyncedAt && (
            <div className="flex justify-between gap-4">
              <dt>最近同步时间</dt>
              <dd>{new Date(stats.lastSyncedAt).toLocaleString()}</dd>
            </div>
          )}
        </dl>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void syncNow()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
          同步当前学习数据到 SQL 主库
        </button>
      </div>

      {stats && stats.totalCues > 0 && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
          >
            <option value="">全部学科</option>
            {stats.subjects.map((s) => (
              <option key={s.subject} value={s.subject}>
                {s.subject} ({s.count})
              </option>
            ))}
          </select>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="在 SQL 主库中搜索 CUE 题干、答案或单元..."
            className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
          />
          <button type="button" disabled={busy} onClick={() => void runSearch()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
            SQL 检索
          </button>
        </div>
      )}

      {message && <p role="status" className="mt-3 text-sm">{message}</p>}

      {rows.length > 0 && (
        <div className="mt-3 text-xs">
          <p className="text-[var(--muted-foreground)]">共命中 {total} 条（展示前 {rows.length} 条）</p>
          <ul className="mt-2 space-y-1.5">
            {rows.map((row) => (
              <li key={row.id} className="rounded-lg border border-[var(--card-border)] p-2">
                <div className="text-[var(--muted-foreground)]">{row.subjectName}{row.unit ? ` · ${row.unit}` : ''}</div>
                <div className="mt-0.5 text-[var(--foreground)]">{row.prompt || '(无题干)'}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
