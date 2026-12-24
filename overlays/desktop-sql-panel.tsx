'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, workspaceStorage } from '@/lib/sync/repository';
import { useLanguage } from '@/components/language-provider';
import { jyProgress } from '@/components/ui/desktop-global-feedback';

type SqlStats = {
  schemaVersion: number;
  integrityOk: boolean;
  primarySource: 'browser' | 'sqlite-primary';
  migrationVerified: boolean;
  totalCues: number;
  totalReviews: number;
  backupCount: number;
  subjects: Array<{ subject: string; count: number }>;
  lastSyncedAt: string | null;
};

type CueRow = {
  id: string;
  subjectName: string;
  unit: string;
  prompt: string;
  answer: string;
  status: string;
};

async function callSql<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/v1/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '操作失败');
  return data.result;
}

export default function DesktopSqlPanel() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [stats, setStats] = useState<SqlStats | null>(null);
  const [query, setQuery] = useState('');
  const [subject, setSubject] = useState('');
  const [rows, setRows] = useState<CueRow[]>([]);
  const [total, setTotal] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setStats(await callSql<SqlStats>({ action: 'stats' }));
  }, []);

  useEffect(() => {
    void refresh().catch(() => {});
  }, [refresh]);

  async function migrateFromBrowser() {
    setBusy(true);
    setMessage('');
    const progId = jyProgress.start({
      title: isEn ? 'Migrating to Local SQLite' : '正在迁移至本地 SQLite',
      detail: isEn ? 'Flushing workspace writes…' : '正在落盘并校验工作区数据…',
      percent: 20,
    });
    try {
      const ctx = await captureRepositoryContext();
      await flushLocalWrites();
      ctx.assertCurrent();
      const raw = workspaceStorage.getItem('jackyun_schedule_control_v1');
      if (!raw) throw new Error(isEn ? 'No local study data yet. Create or import in Schedule first.' : '本机暂无学习数据，请先在日程中创建或导入。');
      jyProgress.update(progId, { percent: 58, detail: isEn ? 'Writing CUE & review tables…' : '正在写入 CUE 与复习记录表…' });
      const res = await callSql<{ cueCount: number; reviewCount: number }>({ action: 'migrate', raw });
      jyProgress.update(progId, { percent: 90, detail: isEn ? 'Verifying SQLite integrity…' : '正在校验数据库完整性…' });
      await refresh();
      const okMsg = isEn ? `Migrated ${res.cueCount} CUE(s) and ${res.reviewCount} review log(s).` : `已迁移 ${res.cueCount} 条 CUE 与 ${res.reviewCount} 条复习记录。`;
      setMessage(okMsg);
      jyProgress.done(progId, { title: isEn ? 'SQLite Migration Complete' : 'SQLite 迁移完成', detail: okMsg });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : (isEn ? 'Migration failed' : '迁移失败');
      setMessage(errMsg);
      jyProgress.fail(progId, { title: isEn ? 'SQLite Migration Failed' : 'SQLite 迁移失败', detail: errMsg, onRetry: () => void migrateFromBrowser() });
    } finally {
      setBusy(false);
    }
  }

  async function togglePrimarySource() {
    if (!stats) return;
    setBusy(true);
    setMessage('');
    const nextMode = stats.primarySource === 'sqlite-primary' ? 'browser' : 'sqlite-primary';
    const progId = jyProgress.start({
      title: nextMode === 'sqlite-primary' ? (isEn ? 'Switching to SQLite Primary' : '切换为 SQLite 主存') : (isEn ? 'Switching to Default Storage' : '切回默认存储'),
      detail: isEn ? 'Synchronizing latest snapshot…' : '正在同步最新数据快照…',
      percent: 30,
    });
    try {
      if (nextMode === 'browser') {
        const latestRaw = await callSql<string | null>({ action: 'export-json' });
        if (latestRaw) {
          const ctx = await captureRepositoryContext();
          workspaceStorage.setItem('jackyun_schedule_control_v1', latestRaw);
          await flushLocalWrites();
          ctx.assertCurrent();
        }
      }
      jyProgress.update(progId, { percent: 75, detail: isEn ? 'Updating primary source…' : '正在切换主数据源…' });
      await callSql({ action: 'set-primary', mode: nextMode });
      await refresh();
      const okMsg = nextMode === 'sqlite-primary' ? (isEn ? 'Switched to SQLite primary storage.' : '已切换为本机数据库主存。') : (isEn ? 'Switched back to default storage.' : '已切回默认存储。');
      setMessage(okMsg);
      jyProgress.done(progId, { title: isEn ? 'Primary Storage Updated' : '主数据源已切换', detail: okMsg });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : (isEn ? 'Switch failed' : '切换失败');
      setMessage(errMsg);
      jyProgress.fail(progId, { title: isEn ? 'Storage Switch Failed' : '切换主数据源失败', detail: errMsg, onRetry: () => void togglePrimarySource() });
    } finally {
      setBusy(false);
    }
  }

  async function exportAiJson() {
    setBusy(true);
    setMessage('');
    const progId = jyProgress.start({
      title: isEn ? 'Exporting SQLite JSON' : '正在导出 SQLite JSON',
      detail: isEn ? 'Reading local learning database…' : '正在读取本地学习数据库…',
      percent: 35,
    });
    try {
      const raw = await callSql<string | null>({ action: 'export-json' });
      if (!raw) throw new Error(isEn ? 'No data to export.' : '暂无可导出数据。');
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `jackyun-cues-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      const okMsg = isEn ? 'Exported JSON file.' : '已导出标准 JSON 文件。';
      setMessage(okMsg);
      jyProgress.done(progId, { title: isEn ? 'JSON Exported' : 'JSON 备份已导出', detail: okMsg });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : (isEn ? 'Export failed' : '导出失败');
      setMessage(errMsg);
      jyProgress.fail(progId, { title: isEn ? 'JSON Export Failed' : '导出失败', detail: errMsg, onRetry: () => void exportAiJson() });
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    setBusy(true);
    try {
      const res = await callSql<{ total: number; items: CueRow[] }>({ action: 'query', subject, query, limit: 20 });
      setTotal(res.total);
      setRows(res.items);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">{isEn ? 'Local Study Database' : '本机学习数据库'}</h3>
          <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            {stats
              ? (isEn
                ? `${stats.totalCues} CUEs · ${stats.totalReviews} reviews · ${stats.primarySource === 'sqlite-primary' ? 'SQLite Primary' : 'Compatible Mode'}`
                : `${stats.totalCues} 条 CUE · ${stats.totalReviews} 条复习记录 · ${stats.primarySource === 'sqlite-primary' ? '本机库主存' : '兼容模式'}`)
              : (isEn ? 'Loading…' : '读取中…')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void migrateFromBrowser()}
            className="rounded-lg bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
          >
            {isEn ? 'Sync to SQLite' : '同步到本机库'}
          </button>
          {stats && (
            <button
              type="button"
              disabled={busy || (!stats.migrationVerified && stats.primarySource !== 'sqlite-primary')}
              onClick={() => void togglePrimarySource()}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] disabled:opacity-40"
            >
              {stats.primarySource === 'sqlite-primary' ? (isEn ? 'Use Default Storage' : '切回默认存储') : (isEn ? 'Set SQLite Primary' : '设为默认主存')}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void exportAiJson()}
            className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)]"
          >
            {isEn ? 'Export JSON' : '导出 JSON'}
          </button>
        </div>
      </div>

      <details className="mt-4 border-t border-[var(--card-border)] pt-3 text-xs">
        <summary className="cursor-pointer font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
          {isEn ? 'Quick Search Local CUEs' : '快速检索本机 CUE'}
        </summary>
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          >
            <option value="">{isEn ? 'All Subjects' : '全部学科'}</option>
            {stats?.subjects.map((s) => (
              <option key={s.subject} value={s.subject}>{s.subject} ({s.count})</option>
            ))}
          </select>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? 'Enter keyword…' : '输入关键词…'}
            className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          />
          <button type="button" disabled={busy} onClick={() => void runSearch()} className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium">
            {isEn ? 'Search' : '搜索'}
          </button>
        </div>
        {rows.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            <li className="text-[var(--muted-foreground)]">{isEn ? `${total} total` : `共 ${total} 条`}</li>
            {rows.map((row) => (
              <li key={row.id} className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-2">
                <div className="text-[11px] text-[var(--muted-foreground)]">{row.subjectName}</div>
                <div className="mt-0.5 text-xs text-[var(--foreground)]">{row.prompt || (isEn ? '(No prompt)' : '(无题干)')}</div>
              </li>
            ))}
          </ul>
        )}
      </details>

      {message && <p role="status" className="mt-3 text-xs text-[var(--foreground)]">{message}</p>}
    </div>
  );
}
