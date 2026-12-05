'use client';
import { useCallback, useEffect, useState } from 'react';
import { captureRepositoryContext, flushLocalWrites, workspaceStorage } from '@/lib/sync/repository';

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
  if (!response.ok || data.result === undefined) throw new Error(data.error || 'SQL 请求失败');
  return data.result;
}

export default function DesktopSqlPanel() {
  const [stats, setStats] = useState<SqlStats | null>(null);
  const [query, setQuery] = useState('');
  const [subject, setSubject] = useState('');
  const [rows, setRows] = useState<CueRow[]>([]);
  const [total, setTotal] = useState(0);
  const [newSubject, setNewSubject] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newAnswer, setNewAnswer] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const nextStats = await callSql<SqlStats>({ action: 'stats' });
    setStats(nextStats);
  }, []);

  useEffect(() => {
    void refresh().catch((err: unknown) => setMessage(err instanceof Error ? err.message : '读取 SQL 状态失败'));
  }, [refresh]);

  async function migrateFromBrowser() {
    setBusy(true);
    setMessage('');
    try {
      const ctx = await captureRepositoryContext();
      await flushLocalWrites();
      ctx.assertCurrent();
      const raw = workspaceStorage.getItem('jackyun_schedule_control_v1');
      if (!raw) throw new Error('当前设备还没有学习数据，先在学习页面创建或导入数据。');
      const res = await callSql<{ cueCount: number; reviewCount: number; subjectCount: number; orphanReviewCount: number }>({
        action: 'migrate',
        raw,
      });
      await refresh();
      setMessage(
        `已完成校验迁移（浏览器原数据未改动）：${res.cueCount} 条 CUE、${res.reviewCount} 条复习记录、${res.subjectCount} 个学科` +
          `${res.orphanReviewCount > 0 ? `（含 ${res.orphanReviewCount} 条历史孤立复习记录已保留）` : ''}。`,
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '迁移失败');
    } finally {
      setBusy(false);
    }
  }

  async function togglePrimarySource() {
    if (!stats) return;
    setBusy(true);
    setMessage('');
    try {
      const nextMode = stats.primarySource === 'sqlite-primary' ? 'browser' : 'sqlite-primary';
      if (nextMode === 'browser') {
        // Safe rollback: export latest SQLite state back to browser workspaceStorage and verify before switching flag
        const latestRaw = await callSql<string | null>({ action: 'export-json' });
        if (latestRaw) {
          const ctx = await captureRepositoryContext();
          workspaceStorage.setItem('jackyun_schedule_control_v1', latestRaw);
          await flushLocalWrites();
          ctx.assertCurrent();
          if (workspaceStorage.getItem('jackyun_schedule_control_v1') !== latestRaw) {
            throw new Error('导回浏览器存储校验不一致，已取消切回以保护 SQLite 中的最新修改。');
          }
        }
      }
      await callSql({ action: 'set-primary', mode: nextMode });
      await refresh();
      setMessage(
        nextMode === 'sqlite-primary'
          ? '已将 CUE 与复习记录切换为 SQLite 主数据源（/schedule 页面现直接由 SQLite 加载与保存）。'
          : '已安全导回 SQLite 最新数据到浏览器存储并完成核对，现已切回浏览器主存储模式。',
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '切换数据源失败');
    } finally {
      setBusy(false);
    }
  }

  async function createSqlCue() {
    if (!newPrompt.trim()) {
      setMessage('请先填写 CUE 题干内容。');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const created = await callSql<{ id: string; prompt: string }>({
        action: 'cue-create',
        cue: {
          subjectName: newSubject.trim() || '未分类',
          prompt: newPrompt.trim(),
          answer: newAnswer.trim(),
        },
      });
      setNewPrompt('');
      setNewAnswer('');
      await refresh();
      await runSearch();
      setMessage(`已在 SQLite 中创建 CUE (${created.id})，并同步更新可导出的 AI JSON 状态。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '创建 CUE 失败');
    } finally {
      setBusy(false);
    }
  }

  async function recordReview(cueId: string, status: 'stable' | 'partial' | 'unclear') {
    setBusy(true);
    setMessage('');
    try {
      const res = await callSql<{ review: { nextReviewDate: string } }>({
        action: 'cue-review',
        review: { cueId, status },
      });
      await refresh();
      await runSearch();
      setMessage(`已将复习结果（${status}）写入 SQLite，下次复习日期：${res.review.nextReviewDate}。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '记录复习失败');
    } finally {
      setBusy(false);
    }
  }

  async function exportAiJson() {
    setBusy(true);
    setMessage('');
    try {
      const raw = await callSql<string | null>({ action: 'export-json' });
      if (!raw) throw new Error('SQLite 中尚无学习数据可导出。');
      const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `jackyun-sql-export-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage('已导出与现有 AI 流程完全兼容的标准 JSON 文件。');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '导出 JSON 失败');
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    setBusy(true);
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
      <h3 className="font-semibold">
        {stats?.primarySource === 'sqlite-primary'
          ? '本地 SQLite 学习数据库（当前为主数据源）'
          : '本地 SQL 索引库与迁移（learning.sqlite）'}
      </h3>
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">
        覆盖 CUE、学科与复习记录（Schema v{stats?.schemaVersion ?? 3}）。迁移前自动保留可恢复备份，不修改浏览器原数据；原有 AI JSON 复制、导入与导出流程完全保留。
      </p>

      {stats && (
        <dl className="mt-3 space-y-1 text-xs text-[var(--muted-foreground)]">
          <div className="flex justify-between gap-4">
            <dt>当前数据源模式</dt>
            <dd>{stats.primarySource === 'sqlite-primary' ? 'SQLite 主数据源（已校验）' : '浏览器存储为主（SQLite 同步副本）'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Schema 版本 / 完整性校验 / 历史备份</dt>
            <dd>v{stats.schemaVersion} · {stats.integrityOk ? '完整性正常' : '需修复'} · {stats.backupCount} 份防丢备份</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>已入库数据量</dt>
            <dd>{stats.totalCues} 条 CUE · {stats.totalReviews} 条复习记录 · {stats.subjects.length} 个学科</dd>
          </div>
          {stats.lastSyncedAt && (
            <div className="flex justify-between gap-4">
              <dt>最近同步 / 迁移时间</dt>
              <dd>{new Date(stats.lastSyncedAt).toLocaleString()}</dd>
            </div>
          )}
        </dl>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void migrateFromBrowser()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
          安全迁移浏览器数据到 SQLite（带校验）
        </button>
        {stats && (
          <button
            type="button"
            disabled={busy || (!stats.migrationVerified && stats.primarySource !== 'sqlite-primary')}
            onClick={() => void togglePrimarySource()}
            className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm"
          >
            {stats.primarySource === 'sqlite-primary' ? '切回浏览器主存储' : '切换为 SQLite 主数据源'}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void exportAiJson()} className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">
          导出 AI 兼容 JSON
        </button>
      </div>

      <details className="mt-3 rounded-lg border border-[var(--card-border)] p-3 text-sm">
        <summary className="cursor-pointer font-medium">SQLite CUE 创建、检索与复习记录</summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <input
            type="text"
            value={newSubject}
            onChange={(e) => setNewSubject(e.target.value)}
            placeholder="学科（如 Physics）"
            className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          />
          <input
            type="text"
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="新建 CUE 题干..."
            className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={newAnswer}
              onChange={(e) => setNewAnswer(e.target.value)}
              placeholder="答案 / 要点（可选）"
              className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
            />
            <button type="button" disabled={busy} onClick={() => void createSqlCue()} className="rounded-lg bg-[#4285F4] px-3 py-1.5 text-xs text-white">
              写入 SQLite
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          >
            <option value="">全部学科</option>
            {stats?.subjects.map((s) => (
              <option key={s.subject} value={s.subject}>
                {s.subject} ({s.count})
              </option>
            ))}
          </select>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 CUE 题干、答案或单元..."
            className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          />
          <button type="button" disabled={busy} onClick={() => void runSearch()} className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs">
            SQL 检索
          </button>
        </div>

        {rows.length > 0 && (
          <div className="mt-3 text-xs">
            <p className="text-[var(--muted-foreground)]">共命中 {total} 条（展示前 {rows.length} 条）</p>
            <ul className="mt-2 space-y-1.5">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--card-border)] p-2">
                  <div>
                    <div className="text-[var(--muted-foreground)]">{row.subjectName}{row.unit ? ` · ${row.unit}` : ''} · 状态: {row.status}</div>
                    <div className="mt-0.5 text-[var(--foreground)]">{row.prompt || '(无题干)'}</div>
                  </div>
                  <div className="flex gap-1">
                    <button type="button" disabled={busy} onClick={() => void recordReview(row.id, 'stable')} className="rounded border border-[var(--card-border)] px-2 py-0.5">√ 稳定</button>
                    <button type="button" disabled={busy} onClick={() => void recordReview(row.id, 'partial')} className="rounded border border-[var(--card-border)] px-2 py-0.5">△ 模糊</button>
                    <button type="button" disabled={busy} onClick={() => void recordReview(row.id, 'unclear')} className="rounded border border-[var(--card-border)] px-2 py-0.5">○ 没想起</button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </details>

      {message && <p role="status" className="mt-3 text-sm">{message}</p>}
    </div>
  );
}
