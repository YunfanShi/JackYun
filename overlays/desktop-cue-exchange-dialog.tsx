'use client';

import { useMemo, useState } from 'react';
import type { CueBulkOperation, CueStudyDraft, CueReview, StudyCue } from '@/lib/learning/schedule-control';
import type { CueChangeRecord, CueChangeSubjectSummary } from '@/lib/learning/cue-change-history';
import {
  buildCueExchangeOperations,
  CUE_EXCHANGE_CONTENT_FIELDS,
  cueExchangeChangedFields,
  cueExchangeFieldLabels,
  cueExchangeProgress,
  isCueExchangeConflict,
  isCueFullBackupText,
  matchCueExchange,
  matchCueExchangeDeletions,
  parseCueExchangeBundle,
  parseCueFullBackup,
  type CueExchangeContentField,
  type CueExchangeDeletionMatch,
  type CueExchangeMatch,
  type CueExchangeSelection,
  type CueFullBackup,
} from '@/lib/learning/cue-exchange';

type RowCategory = 'add' | 'update' | 'unchanged' | 'conflict';
type Row = CueExchangeMatch & CueExchangeSelection & { isConflict: boolean };
type DeletionRow = CueExchangeDeletionMatch & { confirmDelete: boolean };

const matchLabels: Record<Row['match'], string> = {
  id: 'ID 匹配',
  'external-id': '外部 ID 匹配',
  content: '内容匹配',
  ambiguous: '疑似重复',
  new: '外部新增',
};

const timestamp = (value?: string) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未知';
const secondaryButton = 'inline-flex min-h-10 items-center justify-center rounded-full border border-[var(--card-border)] px-4 text-sm font-semibold disabled:opacity-40 hover:bg-black/[.03] dark:hover:bg-white/[.05]';
const primaryButton = 'min-h-10 rounded-full bg-[var(--brand)] px-4 text-sm font-semibold text-white disabled:opacity-40 dark:text-[#202124]';

function displayField(cue: StudyCue, field: CueExchangeContentField) {
  const value = cue[field];
  if (value === undefined || value === null || value === '') return '（空）';
  if (field === 'correctChoice' && typeof value === 'number') return `第 ${value + 1} 项`;
  if (Array.isArray(value)) return value.map((item, index) => `${index + 1}. ${item}`).join('\n') || '（空）';
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
}

function classifyRow(row: Row, byId: ReadonlyMap<string, StudyCue>): RowCategory {
  if (row.match === 'ambiguous') return 'conflict';
  const local = row.selectedLocalId ? byId.get(row.selectedLocalId) : undefined;
  if (!local) return 'add';
  const changed = cueExchangeChangedFields(local, row.incoming);
  if (!changed.length) return 'unchanged';
  if (row.isConflict) return 'conflict';
  return 'update';
}

export default function CueExchangeDialog({
  cues,
  reviews,
  drafts,
  onClose,
  onApply,
  onDeleteCues,
  onRestoreBackup,
  onOpenHistory,
}: {
  cues: StudyCue[];
  reviews: CueReview[];
  drafts: CueStudyDraft[];
  onClose: () => void;
  onApply: (operations: CueBulkOperation[], meta?: CueChangeRecord['meta']) => { createdCount: number; modifiedCount: number };
  onDeleteCues?: (cueIds: string[]) => Promise<{ deletedCount: number; failedCount: number }>;
  onRestoreBackup?: (backup: CueFullBackup) => void;
  onOpenHistory?: () => void;
}) {
  const [json, setJson] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [deletionRows, setDeletionRows] = useState<DeletionRow[]>([]);
  const [deleteConfirmModalOpen, setDeleteConfirmModalOpen] = useState(false);
  const [backupPreview, setBackupPreview] = useState<CueFullBackup | null>(null);
  const [source, setSource] = useState('');
  const [exportedAt, setExportedAt] = useState('');
  const [error, setError] = useState('');
  const [appliedSummary, setAppliedSummary] = useState<{
    sourceLabel: string;
    createdCount: number;
    modifiedCount: number;
    deletedCount: number;
    unchangedCount: number;
    skippedCount: number;
    subjectBreakdown: CueChangeSubjectSummary[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});
  const [hideUnchanged, setHideUnchanged] = useState(false);

  const byId = useMemo(() => new Map(cues.map((cue) => [cue.id, cue])), [cues]);

  function resetPreview() {
    setRows([]);
    setDeletionRows([]);
    setDeleteConfirmModalOpen(false);
    setBackupPreview(null);
    setError('');
    setAppliedSummary(null);
  }

  function preview(text: string, label: string) {
    resetPreview();
    try {
      if (isCueFullBackupText(text)) {
        const backup = parseCueFullBackup(text);
        setBackupPreview(backup);
        setExportedAt(backup.exportedAt);
        setSource(label);
        return true;
      }
      const bundle = parseCueExchangeBundle(text);
      const matched = matchCueExchange(bundle.cues, cues);
      const matchedDeletions = matchCueExchangeDeletions(bundle.deletions ?? [], cues);
      setDeletionRows(
        matchedDeletions.map((item) => ({
          ...item,
          confirmDelete: Boolean(item.local),
        })),
      );
      const nextRows: Row[] = matched.map((match) => {
        const local = match.local;
        const changed = local ? cueExchangeChangedFields(local, match.incoming) : [];
        const conflict = match.match === 'ambiguous' || isCueExchangeConflict(local, match.incoming, bundle.exportedAt);
        let action: Row['action'] = 'keep';
        let fieldChoices: Row['fieldChoices'];
        if (match.match === 'new') {
          action = 'add';
        } else if (match.match === 'ambiguous') {
          action = 'skip';
        } else if (!changed.length) {
          action = 'keep';
        } else if (conflict) {
          action = 'keep';
          fieldChoices = Object.fromEntries(changed.map((field) => [field, 'local'])) as Row['fieldChoices'];
        } else {
          action = 'update';
        }
        return {
          ...match,
          selectedLocalId: local?.id ?? '',
          action,
          isConflict: conflict,
          ...(fieldChoices ? { fieldChoices } : {}),
        };
      });
      setRows(nextRows);
      setExportedAt(bundle.exportedAt);
      setSource(label);

      const subjects = [...new Set(nextRows.map((row) => row.incoming.subjectName || '未分类'))];
      const nextExpanded: Record<string, boolean> = {};
      for (const subject of subjects) {
        const hasConflict = nextRows.some((row) => (row.incoming.subjectName || '未分类') === subject && row.isConflict);
        nextExpanded[subject] = subjects.length <= 2 || hasConflict;
      }
      setExpandedSubjects(nextExpanded);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法预览 CUE。');
      return false;
    }
  }

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError('');
    try {
      if (files.length === 1) {
        const content = (await files[0].text()).replace(/^\uFEFF/, '');
        if (preview(content, files[0].name)) setJson(content);
        return;
      }
      const mergedCues: unknown[] = [];
      const mergedDeletions: unknown[] = [];
      let baseMeta: Record<string, unknown> | null = null;
      let failedCount = 0;
      for (const file of files) {
        try {
          const raw = (await file.text()).replace(/^\uFEFF/, '');
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            mergedCues.push(...parsed);
          } else if (parsed && typeof parsed === 'object') {
            const rec = parsed as Record<string, unknown>;
            if (Array.isArray(rec.deletions)) mergedDeletions.push(...rec.deletions);
            if (Array.isArray(rec.deleteIds)) mergedDeletions.push(...rec.deleteIds);
            if (Array.isArray(rec.cues)) {
              if (!baseMeta) baseMeta = { ...rec };
              mergedCues.push(...rec.cues);
            } else if (Array.isArray(rec.items)) {
              mergedCues.push(...rec.items);
            } else if (rec.schedule && typeof rec.schedule === 'object' && Array.isArray((rec.schedule as Record<string, unknown>).cues)) {
              mergedCues.push(...((rec.schedule as Record<string, unknown>).cues as unknown[]));
            } else if (!Array.isArray(rec.deletions) && !Array.isArray(rec.deleteIds)) {
              mergedCues.push(rec);
            }
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }
      if (mergedCues.length === 0 && mergedDeletions.length === 0) {
        setError('所选文件中未找到可合并的 CUE JSON 数据，请检查文件格式。');
        return;
      }
      const combinedObj = baseMeta
        ? { ...baseMeta, cues: mergedCues, ...(mergedDeletions.length ? { deletions: mergedDeletions } : {}), exportedAt: new Date().toISOString() }
        : { format: 'jackyun-cue-exchange', version: 1, exportedAt: new Date().toISOString(), cues: mergedCues, ...(mergedDeletions.length ? { deletions: mergedDeletions } : {}) };
      const combinedJson = JSON.stringify(combinedObj, null, 2);
      const label = `批量合并 ${files.length - failedCount} 个文件${failedCount ? `（跳过 ${failedCount} 个无效文件）` : ''}`;
      if (preview(combinedJson, label)) setJson(combinedJson);
    } catch {
      setError('无法读取文件，请重新选择 JSON 文件。');
    } finally {
      setBusy(false);
    }
  }

  function updateRow(index: number, update: Partial<Row>) {
    setError('');
    setRows((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, ...update } : item));
  }

  function toggleConflictField(index: number, field: CueExchangeContentField, choice: 'local' | 'incoming', allChanged: CueExchangeContentField[]) {
    setError('');
    setRows((items) => items.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const nextChoices: Partial<Record<CueExchangeContentField, 'local' | 'incoming'>> = {
        ...Object.fromEntries(allChanged.map((f) => [f, item.fieldChoices?.[f] ?? 'local'])),
        [field]: choice,
      };
      const anyIncoming = allChanged.some((f) => nextChoices[f] === 'incoming');
      return {
        ...item,
        fieldChoices: nextChoices,
        action: anyIncoming ? 'update' : 'keep',
      };
    }));
  }

  function selectAllConflictFreeUpdates() {
    setError('');
    setRows((items) => items.map((item) => {
      const local = item.selectedLocalId ? byId.get(item.selectedLocalId) : undefined;
      if (!local) return item.match === 'new' ? { ...item, action: 'add' } : item;
      const changed = cueExchangeChangedFields(local, item.incoming);
      if (!changed.length) return { ...item, action: 'keep' };
      if (item.isConflict) return item;
      return { ...item, action: 'update', selectedLocalId: local.id };
    }));
  }

  const subjectGroups = useMemo(() => {
    const map = new Map<string, { subjectName: string; items: Array<{ row: Row; index: number; category: RowCategory }>; counts: Record<RowCategory, number> }>();
    rows.forEach((row, index) => {
      const subjectName = row.incoming.subjectName || '未分类';
      const category = classifyRow(row, byId);
      const group = map.get(subjectName) ?? {
        subjectName,
        items: [],
        counts: { add: 0, update: 0, unchanged: 0, conflict: 0 },
      };
      group.items.push({ row, index, category });
      group.counts[category] += 1;
      map.set(subjectName, group);
    });
    return [...map.values()];
  }, [rows, byId]);

  const totals = useMemo(() => {
    let add = 0;
    let update = 0;
    let unchanged = 0;
    let conflict = 0;
    let selectedAdd = 0;
    let selectedUpdate = 0;
    for (const row of rows) {
      const category = classifyRow(row, byId);
      if (category === 'add') add += 1;
      else if (category === 'update') update += 1;
      else if (category === 'unchanged') unchanged += 1;
      else conflict += 1;

      if (row.action === 'add' || row.action === 'copy') {
        selectedAdd += 1;
      } else if (row.action === 'update') {
        const local = byId.get(row.selectedLocalId);
        if (local) {
          const effective = cueExchangeChangedFields(local, row.incoming).filter((f) => row.fieldChoices?.[f] !== 'local');
          if (effective.length > 0) selectedUpdate += 1;
        }
      }
    }
    const selectedDeleteRows = deletionRows.filter((item) => item.confirmDelete && item.local);
    return { add, update, unchanged, conflict, selectedAdd, selectedUpdate, selectedDelete: selectedDeleteRows.length, totalDeletions: deletionRows.length };
  }, [rows, byId, deletionRows]);

  const confirmLabel = useMemo(() => {
    const parts: string[] = [];
    if (totals.selectedAdd > 0) parts.push(`新增 ${totals.selectedAdd} 张`);
    if (totals.selectedUpdate > 0) parts.push(`更新 ${totals.selectedUpdate} 张`);
    if (totals.selectedDelete > 0) parts.push(`删除 ${totals.selectedDelete} 张`);
    return parts.length ? `确认应用：${parts.join('、')}` : '确认应用（无变更）';
  }, [totals.selectedAdd, totals.selectedUpdate, totals.selectedDelete]);

  async function executeApply() {
    setError('');
    setBusy(true);
    try {
      const operations = buildCueExchangeOperations(rows, byId);
      const deleteIds = deletionRows.filter((item) => item.confirmDelete && item.local).map((item) => item.local!.id);
      if (!operations.length && !deleteIds.length) {
        setError('没有可应用的修改或删除，请检查所选操作。');
        return;
      }
      const subjectBreakdown: CueChangeSubjectSummary[] = subjectGroups.map((group) => {
        let created = 0;
        let updated = 0;
        let unchanged = 0;
        let skipped = 0;
        for (const { row, category } of group.items) {
          if (row.action === 'add' || row.action === 'copy') created += 1;
          else if (row.action === 'update') {
            const local = byId.get(row.selectedLocalId);
            const effective = local ? cueExchangeChangedFields(local, row.incoming).filter((f) => row.fieldChoices?.[f] !== 'local') : [];
            if (effective.length > 0) updated += 1;
            else unchanged += 1;
          } else if (category === 'unchanged') unchanged += 1;
          else skipped += 1;
        }
        return { subjectName: group.subjectName, created, updated, unchanged, skipped };
      });
      const unchangedCount = subjectBreakdown.reduce((sum, item) => sum + item.unchanged, 0);
      const skippedCount = subjectBreakdown.reduce((sum, item) => sum + item.skipped, 0);
      const meta: CueChangeRecord['meta'] = {
        sourceLabel: source || '导入文件',
        unchangedCount,
        skippedCount,
        subjectBreakdown,
      };
      let createdCount = 0;
      let modifiedCount = 0;
      if (operations.length > 0) {
        const res = onApply(operations, meta);
        createdCount = res.createdCount;
        modifiedCount = res.modifiedCount;
      }
      let deletedCount = 0;
      if (deleteIds.length > 0) {
        if (!onDeleteCues) throw new Error('当前入口暂不支持批量删除 CUE。');
        const delRes = await onDeleteCues(deleteIds);
        deletedCount = delRes.deletedCount;
        if (delRes.failedCount > 0) {
          setError(`已删除 ${delRes.deletedCount} 张，但有 ${delRes.failedCount} 张删除失败，请稍后重试。`);
        }
      }
      setDeleteConfirmModalOpen(false);
      setAppliedSummary({
        sourceLabel: source || '导入文件',
        createdCount,
        modifiedCount,
        deletedCount,
        unchangedCount,
        skippedCount,
        subjectBreakdown,
      });
      setRows([]);
      setDeletionRows([]);
      setJson('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法应用所选操作。');
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    setError('');
    if (totals.selectedDelete > 0) {
      setDeleteConfirmModalOpen(true);
      return;
    }
    void executeApply();
  }

  function applyBackup() {
    if (!backupPreview || !onRestoreBackup) return;
    setError('');
    try {
      onRestoreBackup(backupPreview);
      setBackupPreview(null);
      setJson('');
      setAppliedSummary({
        sourceLabel: `${source || '完整备份'}（完整恢复）`,
        createdCount: backupPreview.data.cues.length,
        modifiedCount: 0,
        deletedCount: 0,
        unchangedCount: 0,
        skippedCount: 0,
        subjectBreakdown: [],
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '恢复完整备份失败。');
    }
  }

  const allExpanded = subjectGroups.length > 0 && subjectGroups.every((group) => expandedSubjects[group.subjectName]);

  return (
    <div className="fixed inset-0 z-[95] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="cue-exchange-title">
      <section className="flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl">
        <header className="flex items-start gap-4 border-b border-[var(--card-border)] p-4 sm:p-5">
          <div className="min-w-0 flex-1">
            <h2 id="cue-exchange-title" className="text-xl font-bold">导入外部 CUE / 恢复完整备份</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              支持单文件多科导入并按科展开预览；自动预选无冲突更新，导出后本地改过的字段会标为冲突供逐项选择。更新卡片会保留全部学习进度。
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭导入窗口" className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-black/5">×</button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <div className="space-y-2">
            <label htmlFor="cue-exchange-json" className="block text-sm font-semibold">粘贴 CUE 交换 JSON 或完整备份 JSON</label>
            <textarea
              id="cue-exchange-json"
              rows={4}
              value={json}
              disabled={busy}
              spellCheck={false}
              placeholder="粘贴 AI 返回的增量更新 JSON 代码块，或上传包含多科卡片的 .json 文件 / 完整备份文件"
              onChange={(event) => { setJson(event.target.value); resetPreview(); }}
              className="block w-full resize-y rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 font-mono text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => preview(json, '粘贴的 JSON')} disabled={busy || !json.trim()} className={primaryButton}>预览粘贴内容</button>
              <label className={`${secondaryButton} relative focus-within:ring-2 focus-within:ring-[var(--brand)] ${busy ? 'opacity-40' : 'cursor-pointer'}`}>
                {busy ? '正在读取…' : '上传 JSON 文件（支持多选）'}
                <input type="file" accept="application/json,.json" multiple disabled={busy} className="sr-only" onChange={(event) => {
                  const files = Array.from(event.target.files || []);
                  if (files.length) void upload(files);
                  event.target.value = '';
                }} />
              </label>
              {onOpenHistory && (
                <button type="button" onClick={() => { onClose(); onOpenHistory(); }} className={secondaryButton}>
                  查看历史导入记录
                </button>
              )}
            </div>
            {!rows.length && !deletionRows.length && !backupPreview && error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p>}
          </div>

          {appliedSummary && (
            <div role="status" className="space-y-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/[.07] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-emerald-700 dark:text-emerald-300">导入已完成 · {appliedSummary.sourceLabel}</h3>
                  <p className="mt-1 text-sm">
                    新增 <strong>{appliedSummary.createdCount}</strong> 张 · 更新 <strong>{appliedSummary.modifiedCount}</strong> 张
                    {appliedSummary.deletedCount > 0 ? <> · <span className="text-rose-600 dark:text-rose-300">删除 <strong>{appliedSummary.deletedCount}</strong> 张</span></> : ''}
                    {appliedSummary.unchangedCount > 0 ? ` · 无变化 ${appliedSummary.unchangedCount} 张` : ''}
                    {appliedSummary.skippedCount > 0 ? ` · 保留/跳过 ${appliedSummary.skippedCount} 张` : ''}
                  </p>
                </div>
                {onOpenHistory && (
                  <button type="button" onClick={() => { onClose(); onOpenHistory(); }} className={secondaryButton}>
                    回查完整变更详情 →
                  </button>
                )}
              </div>
              {appliedSummary.subjectBreakdown.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {appliedSummary.subjectBreakdown.map((item) => (
                    <div key={item.subjectName} className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5 text-xs">
                      <p className="font-semibold">{item.subjectName}</p>
                      <p className="mt-1 text-[var(--muted-foreground)]">
                        新增 {item.created} · 更新 {item.updated} · 无变化 {item.unchanged}{item.skipped > 0 ? ` · 跳过 ${item.skipped}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {backupPreview && (
            <div className="space-y-3 rounded-2xl border border-[var(--brand)]/40 bg-[var(--background)] p-4">
              <h3 className="text-base font-semibold">检测到 JackYun CUE 完整备份文件</h3>
              <p className="text-xs text-[var(--muted-foreground)]">
                来源：{source} · 导出时间：{timestamp(backupPreview.exportedAt)}
              </p>
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <span className="text-xs text-[var(--muted-foreground)]">CUE 卡片</span>
                  <strong className="mt-1 block text-lg">{backupPreview.data.cues.length}</strong>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <span className="text-xs text-[var(--muted-foreground)]">复习历史</span>
                  <strong className="mt-1 block text-lg">{backupPreview.data.cueReviews.length}</strong>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <span className="text-xs text-[var(--muted-foreground)]">学习备忘</span>
                  <strong className="mt-1 block text-lg">{backupPreview.data.cueMemos.length}</strong>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <span className="text-xs text-[var(--muted-foreground)]">进行中草稿</span>
                  <strong className="mt-1 block text-lg">{Object.keys(backupPreview.data.cueStudyDrafts ?? {}).length + (backupPreview.data.cueStudyDraft ? 1 : 0)}</strong>
                </div>
              </div>
              <p className="text-xs text-amber-600 dark:text-amber-300">
                注意：恢复完整备份将用备份中的卡片、复习历史、排程与草稿替换当前本机 CUE 数据。
              </p>
              {!onRestoreBackup && <p className="text-xs text-rose-600">当前入口不支持恢复完整备份。</p>}
            </div>
          )}

          {deletionRows.length > 0 && (
            <section className="overflow-hidden rounded-2xl border-2 border-rose-500/45 bg-rose-500/[.06]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/25 bg-rose-500/[.08] px-4 py-3">
                <div>
                  <h3 className="text-sm font-bold text-rose-700 dark:text-rose-300">
                    ⚠️ 危险操作警告：AI 建议批量删除 {deletionRows.length} 张 CUE（已勾选 {totals.selectedDelete} 张）
                  </h3>
                  <p className="mt-0.5 text-xs text-rose-700/80 dark:text-rose-200/80">
                    删除会移除对应卡片及其备忘录。请逐张核对复习记录与 AI 给出的删除理由，提交时将弹出二次确认框。
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDeletionRows((items) => items.map((it) => ({ ...it, confirmDelete: Boolean(it.local) })))}
                    className="rounded-full border border-rose-500/40 bg-[var(--card)] px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                  >
                    全选建议删除
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletionRows((items) => items.map((it) => ({ ...it, confirmDelete: false })))}
                    className="rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1 text-xs font-semibold"
                  >
                    全部保留（不删）
                  </button>
                </div>
              </div>
              <div className="divide-y divide-rose-500/20 p-3 sm:p-4">
                {deletionRows.map((item, idx) => {
                  const local = item.local;
                  const progress = local ? cueExchangeProgress(local, reviews, drafts) : undefined;
                  const highPractice = Boolean(progress && progress.reviewCount >= 3);
                  return (
                    <label
                      key={`${item.request.id}-${idx}`}
                      className={`flex cursor-pointer items-start gap-3 py-2.5 first:pt-0 last:pb-0 ${!local ? 'opacity-55' : ''}`}
                    >
                      <input
                        type="checkbox"
                        disabled={!local}
                        checked={item.confirmDelete && Boolean(local)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setDeletionRows((prev) => prev.map((row, i) => (i === idx ? { ...row, confirmDelete: checked } : row)));
                        }}
                        className="mt-1 h-4 w-4 accent-rose-600"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold">
                            {local ? local.prompt : `未在本地找到 ID：${item.request.id}`}
                          </span>
                          {highPractice && (
                            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              高频已练老卡 · 复习 {progress!.reviewCount} 次
                            </span>
                          )}
                          {!local && (
                            <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] dark:bg-white/10">
                              本地不存在 · 自动跳过
                            </span>
                          )}
                        </div>
                        {local && (
                          <p className="text-xs text-[var(--muted-foreground)]">
                            {local.subjectName} · {local.unit} · ID: {local.id}
                            {progress ? ` · 状态 ${progress.status} · 复习 ${progress.reviewCount} 次` : ''}
                          </p>
                        )}
                        {item.request.reason && (
                          <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                            AI 删除理由：{item.request.reason}
                          </p>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </section>
          )}

          {rows.length > 0 && (
            <>
              <div role="status" className="space-y-2 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {source} · 共 {subjectGroups.length} 科 {rows.length} 张
                    {exportedAt && <span className="ml-2 text-xs font-normal text-[var(--muted-foreground)]">导出于 {timestamp(exportedAt)}</span>}
                  </p>
                  <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">新增 {totals.add}</span>
                    <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-blue-700 dark:text-blue-300">更新 {totals.update}</span>
                    <span className="rounded-full bg-black/[.06] px-2.5 py-0.5 text-[var(--muted-foreground)] dark:bg-white/[.08]">无变化 {totals.unchanged}</span>
                    {totals.conflict > 0 && (
                      <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-amber-700 dark:text-amber-300">冲突 {totals.conflict}</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button type="button" className={secondaryButton} onClick={selectAllConflictFreeUpdates}>预选全部新增与无冲突更新</button>
                  <button type="button" className={secondaryButton} onClick={() => setRows((items) => items.map((item) => ({ ...item, action: item.selectedLocalId ? 'keep' : 'skip' })))}>全部暂不应用</button>
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => setExpandedSubjects(Object.fromEntries(subjectGroups.map((g) => [g.subjectName, !allExpanded])))}
                  >
                    {allExpanded ? '折叠全部科目' : '展开全部科目'}
                  </button>
                  <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
                    <input type="checkbox" checked={hideUnchanged} onChange={(e) => setHideUnchanged(e.target.checked)} />
                    隐藏无变化卡片
                  </label>
                </div>
              </div>

              <div className="space-y-3">
                {subjectGroups.map((group) => {
                  const open = Boolean(expandedSubjects[group.subjectName]);
                  const visibleItems = hideUnchanged ? group.items.filter((item) => item.category !== 'unchanged') : group.items;
                  return (
                    <section key={group.subjectName} className="overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)]">
                      <button
                        type="button"
                        onClick={() => setExpandedSubjects((prev) => ({ ...prev, [group.subjectName]: !prev[group.subjectName] }))}
                        className="flex w-full flex-wrap items-center justify-between gap-2 bg-black/[.02] px-4 py-3 text-left hover:bg-black/[.04] dark:bg-white/[.03] dark:hover:bg-white/[.05]"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[var(--muted-foreground)]">{open ? '▾' : '▸'}</span>
                          <h3 className="text-sm font-bold">{group.subjectName}</h3>
                          <span className="text-xs text-[var(--muted-foreground)]">（{group.items.length} 张）</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">新增 {group.counts.add}</span>
                          <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-blue-700 dark:text-blue-300">更新 {group.counts.update}</span>
                          <span className="rounded-full bg-black/[.06] px-2 py-0.5 text-[var(--muted-foreground)] dark:bg-white/[.08]">无变化 {group.counts.unchanged}</span>
                          <span className={`rounded-full px-2 py-0.5 ${group.counts.conflict > 0 ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300' : 'bg-black/[.04] text-[var(--muted-foreground)] dark:bg-white/[.05]'}`}>
                            冲突 {group.counts.conflict}
                          </span>
                        </div>
                      </button>

                      {open && (
                        <div className="divide-y divide-[var(--card-border)] p-3 sm:p-4">
                          {visibleItems.length === 0 ? (
                            <p className="py-2 text-xs text-[var(--muted-foreground)]">该科全部卡片均无变化。</p>
                          ) : visibleItems.map(({ row, index, category }) => {
                            const local = byId.get(row.selectedLocalId);
                            const changed = local ? cueExchangeChangedFields(local, row.incoming) : [];
                            const localProgress = local ? cueExchangeProgress(local, reviews, drafts) : undefined;
                            const fields = local ? changed : CUE_EXCHANGE_CONTENT_FIELDS.filter((field) => row.incoming[field] !== undefined && row.incoming[field] !== '');

                            return (
                              <article key={`${row.incoming.id}-${index}`} className="space-y-3 py-3 first:pt-1 last:pb-1">
                                <div className="flex flex-wrap items-start gap-2">
                                  <h4 className="min-w-0 flex-1 break-words text-sm font-semibold">{row.incoming.prompt}</h4>
                                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                    category === 'add' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : category === 'update' ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                      : category === 'conflict' ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                      : 'bg-black/[.06] text-[var(--muted-foreground)] dark:bg-white/[.08]'
                                  }`}>
                                    {category === 'add' ? '新增' : category === 'update' ? '更新' : category === 'conflict' ? '冲突' : '无变化'}
                                  </span>
                                  <span className="rounded-full bg-[var(--background)] px-2 py-0.5 text-xs text-[var(--muted-foreground)]">{matchLabels[row.match]}</span>
                                </div>
                                <p className="text-xs text-[var(--muted-foreground)]">
                                  {row.incoming.unit}{row.incoming.subsection ? ` / ${row.incoming.subsection}` : ''} · 外部 ID：{row.incoming.id}
                                  {row.isConflict && local && <span className="ml-2 font-semibold text-amber-600 dark:text-amber-300">本地在导出后有修改（{timestamp(local.updatedAt)}），请逐字段选择</span>}
                                </p>

                                {row.match === 'ambiguous' && (
                                  <label className="block text-sm">
                                    选择要比较的本地卡片
                                    <select
                                      value={row.selectedLocalId}
                                      onChange={(event) => updateRow(index, { selectedLocalId: event.target.value, action: event.target.value ? 'keep' : 'skip' })}
                                      className="mt-1 block min-h-10 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 text-sm"
                                    >
                                      <option value="">先不匹配</option>
                                      {row.candidates.map((candidate) => (
                                        <option key={candidate.id} value={candidate.id}>
                                          {candidate.subjectName} · {candidate.unit} · {candidate.subsection || '无章节'} · {candidate.prompt}（{candidate.id}）
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                )}

                                {fields.length > 0 ? (
                                  <dl className="divide-y divide-[var(--card-border)] overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--background)] text-xs">
                                    {fields.map((field) => {
                                      const fieldChoice = row.fieldChoices?.[field] ?? (row.action === 'update' ? 'incoming' : 'local');
                                      return (
                                        <div key={field} className="grid gap-1.5 p-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3">
                                          <dt className="space-y-1 font-semibold">
                                            <div>{cueExchangeFieldLabels[field]}</div>
                                            {local && row.isConflict && (
                                              <div className="inline-flex rounded-lg border border-[var(--card-border)] p-0.5 text-[11px]">
                                                <button
                                                  type="button"
                                                  onClick={() => toggleConflictField(index, field, 'local', changed)}
                                                  className={`rounded-md px-2 py-0.5 ${fieldChoice === 'local' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
                                                >
                                                  本地
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => toggleConflictField(index, field, 'incoming', changed)}
                                                  className={`rounded-md px-2 py-0.5 ${fieldChoice === 'incoming' ? 'bg-[var(--brand)] text-white dark:text-[#202124]' : 'text-[var(--muted-foreground)]'}`}
                                                >
                                                  外部
                                                </button>
                                              </div>
                                            )}
                                          </dt>
                                          <dd className={`grid min-w-0 gap-2 ${local ? 'sm:grid-cols-2' : ''}`}>
                                            {local && (
                                              <div className={`min-w-0 whitespace-pre-wrap break-words rounded-lg p-1.5 ${row.isConflict && fieldChoice === 'local' ? 'ring-1 ring-[var(--foreground)]/30 bg-[var(--card)]' : ''}`}>
                                                <span className="block text-[11px] text-[var(--muted-foreground)]">本地</span>
                                                <span>{displayField(local, field)}</span>
                                              </div>
                                            )}
                                            <div className={`min-w-0 whitespace-pre-wrap break-words rounded-lg p-1.5 ${local && (!row.isConflict || fieldChoice === 'incoming') && row.action === 'update' ? 'ring-1 ring-[var(--brand)]/40 bg-[var(--brand)]/[.05]' : ''}`}>
                                              {local && <span className="block text-[11px] font-semibold text-[var(--brand)]">外部</span>}
                                              <span>{displayField(row.incoming, field)}</span>
                                            </div>
                                          </dd>
                                        </div>
                                      );
                                    })}
                                  </dl>
                                ) : (
                                  <p className="text-xs text-[var(--muted-foreground)]">内容与本地完全一致（无变化）。</p>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
                                  <div>
                                    {local && localProgress && (
                                      <span>本地 v{local.version ?? 1} · {localProgress.status} · 复习 {localProgress.reviewCount} 次 · 下次 {localProgress.nextReviewDate ?? '未安排'}</span>
                                    )}
                                  </div>
                                  <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                                    处理方式
                                    <select
                                      value={row.action}
                                      onChange={(event) => {
                                        const nextAction = event.target.value as Row['action'];
                                        const nextChoices = nextAction === 'update' && local
                                          ? Object.fromEntries(changed.map((f) => [f, 'incoming'])) as Row['fieldChoices']
                                          : nextAction === 'keep' && local && row.isConflict
                                            ? Object.fromEntries(changed.map((f) => [f, 'local'])) as Row['fieldChoices']
                                            : row.fieldChoices;
                                        updateRow(index, { action: nextAction, ...(nextChoices ? { fieldChoices: nextChoices } : {}) });
                                      }}
                                      className="min-h-8 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 text-xs"
                                    >
                                      {local ? (
                                        <>
                                          <option value="keep">保留本地</option>
                                          <option value="update" disabled={!changed.length}>采用外部内容</option>
                                          <option value="copy">另存为新卡</option>
                                        </>
                                      ) : (
                                        <option value="add">导入为新卡</option>
                                      )}
                                      <option value="skip">跳过</option>
                                    </select>
                                  </label>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <footer className="border-t border-[var(--card-border)] p-4">
          {(rows.length > 0 || deletionRows.length > 0 || backupPreview) && error && <p role="alert" className="mb-3 text-sm text-rose-600 dark:text-rose-300">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={onClose} className={secondaryButton}>关闭</button>
            {backupPreview && onRestoreBackup && (
              <button type="button" onClick={applyBackup} disabled={busy} className={primaryButton}>
                确认恢复完整备份（{backupPreview.data.cues.length} 张卡）
              </button>
            )}
            {(rows.length > 0 || deletionRows.length > 0) && (
              <>
                <span className="mr-auto text-xs text-[var(--muted-foreground)]">
                  {rows.length > 0 ? `共 ${subjectGroups.length} 科 · 无变化 ${totals.unchanged} 张` : '纯删除批次'}
                  {totals.conflict > 0 ? ` · 待核对冲突 ${totals.conflict} 张` : ''}
                  {totals.selectedDelete > 0 ? ` · 待删除 ${totals.selectedDelete} 张` : ''}
                </span>
                <button
                  type="button"
                  onClick={apply}
                  disabled={(totals.selectedAdd + totals.selectedUpdate + totals.selectedDelete) === 0 || busy}
                  className={totals.selectedDelete > 0
                    ? 'min-h-10 rounded-full bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-40'
                    : primaryButton}
                >
                  {busy ? '处理中…' : confirmLabel}
                </button>
              </>
            )}
          </div>
        </footer>
      </section>

      {deleteConfirmModalOpen && (
        <div
          className="fixed inset-0 z-[105] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="cue-batch-delete-confirm-title"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setDeleteConfirmModalOpen(false); }}
        >
          <div className="w-full max-w-lg space-y-4 rounded-3xl border-2 border-rose-500/50 bg-[var(--card)] p-5 shadow-2xl">
            <div className="space-y-1">
              <h3 id="cue-batch-delete-confirm-title" className="text-lg font-bold text-rose-600 dark:text-rose-400">
                ⚠️ 二次确认：即将批量删除 {totals.selectedDelete} 张 CUE
              </h3>
              <p className="text-xs leading-5 text-[var(--muted-foreground)]">
                删除操作会移除以下 CUE 卡片及其关联备忘录，并同步至本机数据库与云端。请再次核对清单后确认：
              </p>
            </div>
            <ul className="max-h-56 space-y-1.5 overflow-y-auto rounded-2xl border border-rose-500/25 bg-rose-500/[.05] p-3 text-xs">
              {deletionRows.filter((it) => it.confirmDelete && it.local).slice(0, 15).map((it) => (
                <li key={it.local!.id} className="flex flex-col gap-0.5 border-b border-rose-500/15 pb-1.5 last:border-b-0 last:pb-0">
                  <span className="font-semibold text-[var(--foreground)]">{it.local!.prompt}</span>
                  <span className="text-[11px] text-rose-600/85 dark:text-rose-300/85">
                    {it.local!.subjectName} · {it.local!.unit}{it.request.reason ? ` · 理由：${it.request.reason}` : ''}
                  </span>
                </li>
              ))}
              {totals.selectedDelete > 15 && (
                <li className="pt-1 text-center font-semibold text-rose-600 dark:text-rose-300">
                  … 以及其余 {totals.selectedDelete - 15} 张 CUE
                </li>
              )}
            </ul>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteConfirmModalOpen(false)}
                className={secondaryButton}
              >
                取消并返回核对
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executeApply()}
                className="min-h-10 rounded-full bg-rose-600 px-5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
              >
                {busy ? '正在执行删除…' : `确认批量删除（${totals.selectedDelete} 张）`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
