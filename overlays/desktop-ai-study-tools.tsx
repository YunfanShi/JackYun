'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AiProgressBar, useSmoothAiProgress } from '@/components/ui/ai-progress-bar';
import Link from 'next/link';
import { useLanguage } from '@/components/language-provider';
import { workspaceStorage } from '@/lib/sync/repository';
import { SCHEDULE_STORAGE_KEY } from '@/lib/learning/workspace-reader';
import { parseAiJson } from '@/lib/ai-json';

export interface SelectedStudyItem {
  id: string;
  kind: 'cue' | 'note' | 'kb';
  title: string;
  subject?: string;
  citation?: string;
  content: string;
}

interface KbDocumentRecord {
  id: string;
  title: string;
  filename: string;
  category?: string;
  hasRawFile?: boolean;
  sizeBytes: number;
  status: 'ready' | 'error';
  errorMessage: string;
  charCount: number;
  chunkCount: number;
}

interface KbChunkHit {
  id: string;
  docId: string;
  docTitle: string;
  filename: string;
  chunkIndex: number;
  pageHint: number;
  citation: string;
  content: string;
}

interface CueRecord {
  id: string;
  subjectName?: string;
  subject?: string;
  unit?: string;
  title?: string;
  prompt?: string;
  question?: string;
  answer?: string;
  status?: string;
  nextReviewDate?: string | null;
  notes?: string;
}

interface NoteFileRecord {
  name: string;
  sizeBytes: number;
  updatedAt: string;
}

interface EditablePlanTask {
  id: string;
  checked: boolean;
  title: string;
  subject: string;
  type: 'cue-review' | 'unit-review' | 'repair' | 'practice' | 'study';
  date: string;
  start: string;
  durationMinutes: number;
  note: string;
  cueIds: string[];
}

interface SavedCueForReview {
  id: string;
  subjectName: string;
  unit: string;
  prompt: string;
  answer: string;
}

function todayLocalYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function mirrorCreatedCuesToBrowserSchedule(newCues: Array<Record<string, unknown>>) {
  if (!newCues.length) return;
  try {
    const raw = workspaceStorage.getItem(SCHEDULE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.cues)) return;
    const existingIds = new Set(parsed.cues.map((c: { id?: string }) => c?.id));
    let changed = false;
    for (const cue of newCues) {
      const cid = typeof cue.id === 'string' ? cue.id : '';
      if (!cid || existingIds.has(cid)) continue;
      parsed.cues.push(cue);
      existingIds.add(cid);
      changed = true;
    }
    if (changed) workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Best-effort browser cache mirror
  }
}

function mirrorCreatedTasksToBrowserSchedule(newTasks: Array<Record<string, unknown>>) {
  if (!newTasks.length) return;
  try {
    const raw = workspaceStorage.getItem(SCHEDULE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    if (!Array.isArray(parsed.manualTasks)) parsed.manualTasks = [];
    const existingIds = new Set(parsed.manualTasks.map((t: { id?: string }) => t?.id));
    let changed = false;
    for (const task of newTasks) {
      const tid = typeof task.id === 'string' ? task.id : '';
      if (!tid || existingIds.has(tid)) continue;
      parsed.manualTasks.push(task);
      existingIds.add(tid);
      changed = true;
    }
    if (changed) workspaceStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Best-effort browser cache mirror
  }
}

export const STUDY_QUICK_ACTIONS = [
  {
    id: 'mistake_to_cue',
    labelZh: '错题讲解并制卡',
    labelEn: 'Explain & Make CUE',
    promptZh: '请针对我发出的错题或图片：1) 清晰讲解正确解法与易错点；2) 最后按标准结构提炼为可直接保存的 CUE 复习卡（使用「## 题干」「## 参考解答与得分点」「## 易错警示」三个小节，标明学科和单元）。',
    promptEn: 'For this mistake or image: 1) explain the solution and pitfall clearly; 2) finish with a ready-to-save CUE card using sections "## Prompt", "## Answer & Marking Points", and "## Common Pitfall" (include Subject and Unit).',
  },
  {
    id: 'explain',
    labelZh: '解释知识点',
    labelEn: 'Explain Concept',
    promptZh: '请结合我选中的学习资料，用清晰分步的方式讲透核心知识点，并点出常见理解误区。',
    promptEn: 'Using my selected study materials, explain the core concept step by step and highlight common misconceptions.',
  },
  {
    id: 'mistake',
    labelZh: '整理错因',
    labelEn: 'Analyze Mistake',
    promptZh: '请帮我分析这份错题/资料中的根本失分原因，总结可复用的避坑检查清单。',
    promptEn: 'Analyze the root cause of the mistake in this material and summarize a reusable checklist to avoid it.',
  },
  {
    id: 'practice',
    labelZh: '生成变式练习',
    labelEn: 'Practice Variants',
    promptZh: '请基于我选中的知识点，出 2 道由浅入深的同类变式练习题，并附完整分步解析。',
    promptEn: 'Based on my selected topic, create 2 progressive practice problems with full step-by-step solutions.',
  },
  {
    id: 'card',
    labelZh: '提炼复习卡片',
    labelEn: 'Make Study Card',
    promptZh: '请把这份内容浓缩成一张适合间隔重复记忆的 CUE 复习卡：包含【核心考点】【标准思路】【易错警示】。',
    promptEn: 'Distill this into a spaced-repetition CUE card with: [Key Point], [Standard Method], and [Common Pitfall].',
  },
  {
    id: 'ielts',
    labelZh: '雅思写作批改',
    labelEn: 'IELTS Review',
    promptZh: '请按雅思写作 Band 7.5+ 标准逐句批改以下内容，指出语法与逻辑问题并给出地道替换表达。',
    promptEn: 'Review the following IELTS writing against Band 7.5+ criteria, highlighting grammar/coherence issues and natural upgrades.',
  },
];

export function StudyContextPickerModal({
  open,
  onClose,
  selected,
  onToggle,
}: {
  open: boolean;
  onClose: () => void;
  selected: SelectedStudyItem[];
  onToggle: (item: SelectedStudyItem) => void;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [tab, setTab] = useState<'cues' | 'notes' | 'kb'>('cues');
  const [query, setQuery] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [kbQuery, setKbQuery] = useState('');
  const [cues, setCues] = useState<CueRecord[]>([]);
  const [notes, setNotes] = useState<NoteFileRecord[]>([]);
  const [kbDocs, setKbDocs] = useState<KbDocumentRecord[]>([]);
  const [kbHits, setKbHits] = useState<KbChunkHit[]>([]);
  const [importingKb, setImportingKb] = useState(false);
  const [kbNotice, setKbNotice] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ title: string; chunks: KbChunkHit[] } | null>(null);
  const [editingKbId, setEditingKbId] = useState<string | null>(null);
  const [editingKbTitle, setEditingKbTitle] = useState('');
  const [editingKbCategory, setEditingKbCategory] = useState('');
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cueRes, noteRes, kbRes] = await Promise.all([
        fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'query', query, dueOnly, limit: 40 }),
        }),
        fetch('/__desktop/v1/harness', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'execute-tool', name: 'list_study_notes', args: {} }),
        }),
        fetch('/__desktop/v1/kb', { cache: 'no-store' }),
      ]);
      if (cueRes.ok) {
        const j = await cueRes.json();
        const rows = Array.isArray(j?.result?.items) ? j.result.items : Array.isArray(j?.result) ? j.result : [];
        setCues(rows);
      }
      if (noteRes.ok) {
        const j = await noteRes.json();
        const files = Array.isArray(j?.result?.result?.files) ? j.result.result.files : [];
        setNotes(files);
      }
      if (kbRes.ok) {
        const j = await kbRes.json();
        setKbDocs(Array.isArray(j?.result?.documents) ? j.result.documents : []);
      }
    } catch {
      // Quiet
    } finally {
      setLoading(false);
    }
  }, [query, dueOnly]);

  useEffect(() => {
    if (open) void loadData();
  }, [open, loadData]);

  if (!open) return null;

  async function handleSelectNote(file: NoteFileRecord) {
    const exists = selected.some((s) => s.kind === 'note' && s.id === file.name);
    if (exists) {
      onToggle({ id: file.name, kind: 'note', title: file.name, content: '' });
      return;
    }
    try {
      const res = await fetch('/__desktop/v1/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'execute-tool', name: 'read_study_note', args: { filename: file.name } }),
      });
      const j = await res.json();
      const content = String(j?.result?.result?.content || '');
      onToggle({ id: file.name, kind: 'note', title: file.name, content });
    } catch {
      // Ignore
    }
  }

  async function handleKbFileUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setImportingKb(true);
    setKbNotice('');
    try {
      for (const file of Array.from(files).slice(0, 5)) {
        const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
        let body: Record<string, unknown>;
        if (isPdf) {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          body = { action: 'import', filename: file.name, mimeType: 'application/pdf', base64Content: btoa(bin) };
        } else {
          const textContent = await file.text();
          body = { action: 'import', filename: file.name, mimeType: file.type || 'text/plain', textContent };
        }
        const res = await fetch('/__desktop/v1/kb', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const j = await res.json().catch(() => ({}));
        const doc = j?.result?.document as KbDocumentRecord | undefined;
        if (doc?.status === 'error') {
          setKbNotice(isEn ? `Failed to parse "${doc.filename}": ${doc.errorMessage}` : `「${doc.filename}」解析失败：${doc.errorMessage}`);
        } else if (doc) {
          setKbNotice(
            isEn
              ? `Indexed "${doc.filename}" (${doc.chunkCount} chunks, ${doc.charCount} chars)`
              : `已索引「${doc.filename}」（${doc.chunkCount} 个片段，${doc.charCount} 字）`,
          );
        }
      }
      await loadData();
    } catch (err) {
      setKbNotice(err instanceof Error ? err.message : (isEn ? 'Import failed' : '导入失败'));
    } finally {
      setImportingKb(false);
    }
  }

  async function handleSearchKb() {
    const res = await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'search', query: kbQuery, limit: 8 }),
    });
    if (res.ok) {
      const j = await res.json();
      setKbHits(Array.isArray(j?.result?.chunks) ? j.result.chunks : []);
    }
  }

  async function handleSelectKbDoc(doc: KbDocumentRecord) {
    if (doc.status !== 'ready') return;
    const exists = selected.some((s) => s.kind === 'kb' && s.id === doc.id);
    if (exists) {
      onToggle({ id: doc.id, kind: 'kb', title: doc.filename, content: '' });
      return;
    }
    const res = await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get-chunks', docId: doc.id, limit: 6 }),
    });
    if (res.ok) {
      const j = await res.json();
      const chunks = Array.isArray(j?.result?.chunks) ? (j.result.chunks as KbChunkHit[]) : [];
      const joined = chunks
        .map((c) => `[Source: ${doc.filename} · p.${c.pageHint} · #${c.chunkIndex + 1}]\n${c.content}`)
        .join('\n\n');
      onToggle({ id: doc.id, kind: 'kb', title: doc.filename, citation: `${doc.filename} (${chunks.length} chunks)`, content: joined });
    }
  }

  async function handleDeleteKbDoc(id: string) {
    await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id }),
    }).catch(() => {});
    await loadData();
  }

  async function handleReindexKbDoc(id: string) {
    setKbNotice('');
    const res = await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reindex', id }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setKbNotice(j?.error || (isEn ? 'Reindex failed' : '重建索引失败'));
    } else {
      setKbNotice(isEn ? `Reindexed (${j?.result?.chunkCount ?? 0} chunks)` : `已重建索引（${j?.result?.chunkCount ?? 0} 个片段）`);
      await loadData();
    }
  }

  async function handleSaveKbMeta(id: string) {
    const res = await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'rename', id, title: editingKbTitle, category: editingKbCategory }),
    });
    if (res.ok) {
      setEditingKbId(null);
      await loadData();
    }
  }

  async function handlePreviewKbDoc(doc: KbDocumentRecord) {
    const res = await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get-chunks', docId: doc.id, limit: 20 }),
    });
    if (res.ok) {
      const j = await res.json();
      setPreviewDoc({ title: doc.title || doc.filename, chunks: Array.isArray(j?.result?.chunks) ? j.result.chunks : [] });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="jy-modal-in flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--card-border)] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {isEn ? 'Select Study Materials for Context' : '主动选择学习资料作为对话上下文'}
            </h3>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {isEn
                ? 'Only your selected CUEs, Markdown notes, or Knowledge Base chunks are sent.'
                : '只发送你勾选的 CUE 错题、Markdown 笔记或知识库片段，不默认暴露整库数据。'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
            ×
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--card-border)] px-5 py-2.5">
          <button
            type="button"
            onClick={() => setTab('cues')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'cues' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
            }`}
          >
            {isEn ? `CUE Bank (${cues.length})` : `SQLite 错题库 (${cues.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab('notes')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'notes' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
            }`}
          >
            {isEn ? `Local Notes (${notes.length})` : `本地 Markdown 笔记 (${notes.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab('kb')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'kb' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
            }`}
          >
            {isEn ? `Knowledge Base / PDF (${kbDocs.length})` : `本地知识库 / PDF (${kbDocs.length})`}
          </button>
          {tab === 'cues' && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDueOnly((v) => !v)}
                className={`h-8 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                  dueOnly
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                    : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {isEn ? 'Due Today Only' : '仅看今日待复习'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void fetch('/__desktop/v1/sql', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'insights' }),
                  })
                    .then((r) => r.json())
                    .then((j) => {
                      const top = Array.isArray(j?.result?.topWeakCues) ? j.result.topWeakCues.slice(0, 5) : [];
                      for (const c of top) {
                        if (!selected.some((s) => s.kind === 'cue' && s.id === c.id)) {
                          onToggle({
                            id: c.id,
                            kind: 'cue',
                            title: `[${c.subject}] ${String(c.prompt || '').slice(0, 48)}`,
                            subject: c.subject,
                            content: `学科：${c.subject}\n单元：${c.unit}\n题目：${c.prompt}\n参考解答：${c.answer || ''}`,
                          });
                        }
                      }
                    })
                    .catch(() => {});
                }}
                className="h-8 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-500 hover:bg-emerald-500/20"
              >
                {isEn ? 'Auto-Pick Top 5 Weak' : '一键选最薄弱 5 条'}
              </button>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isEn ? 'Search CUEs by subject or keyword…' : '按学科或关键词搜索 CUE…'}
                className="h-8 w-44 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs outline-none"
              />
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-2">
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
              {isEn ? 'Loading local study library…' : '正在读取本地学习库…'}
            </div>
          ) : tab === 'cues' ? (
            cues.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
                {dueOnly
                  ? (isEn ? 'No CUE cards due today.' : '今日没有待复习的 CUE 卡片。')
                  : (isEn
                    ? 'No matching CUE records yet. Add them in Schedule / CUE or import from Settings.'
                    : '暂无匹配的 CUE 错题记录。你可以先在「日程 / CUE」录入，或从设置页迁入 Chrome 历史数据。')}
              </div>
            ) : (
              cues.map((c) => {
                const isSelected = selected.some((s) => s.kind === 'cue' && s.id === c.id);
                const subjectLabel = c.subjectName || c.subject || '未分类';
                const promptText = c.prompt || c.question || c.title || (isEn ? 'Untitled CUE' : '未命名错题');
                const title = String(promptText).slice(0, 64);
                const content = [
                  subjectLabel ? `${isEn ? 'Subject' : '学科'}：${subjectLabel}` : '',
                  c.unit ? `${isEn ? 'Unit' : '单元'}：${c.unit}` : '',
                  promptText ? `${isEn ? 'Question' : '题目/内容'}：${promptText}` : '',
                  c.answer ? `${isEn ? 'Answer' : '参考解答'}：${c.answer}` : '',
                  c.notes ? `${isEn ? 'Notes' : '备注'}：${c.notes}` : '',
                ].filter(Boolean).join('\n');
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onToggle({ id: c.id, kind: 'cue', title, subject: subjectLabel, content })}
                    className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                      isSelected ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--foreground)]/30'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[var(--card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">{subjectLabel}</span>
                        {c.unit && <span className="rounded bg-[var(--card)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">{c.unit}</span>}
                        {c.nextReviewDate && <span className="text-[10px] text-amber-500">{c.nextReviewDate}</span>}
                        <span className="truncate text-xs font-semibold text-[var(--foreground)]">{title}</span>
                      </div>
                      {c.answer && <p className="mt-1 line-clamp-2 text-[11px] text-[var(--muted-foreground)]">{c.answer}</p>}
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-emerald-500">
                      {isSelected ? (isEn ? 'Selected ✓' : '已选 ✓') : (isEn ? '+ Select' : '+ 选择')}
                    </span>
                  </button>
                );
              })
            )
          ) : tab === 'notes' ? (
            notes.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
                {isEn
                  ? 'No local Markdown notes yet. Create one in Notes Vault or save any AI reply as a note.'
                  : '本地 study-notes/ 目录暂无 Markdown 笔记；可在「本地笔记库」新建，或将任意 AI 回复点「预览并存为笔记」。'}
              </div>
            ) : (
              notes.map((n) => {
                const isSelected = selected.some((s) => s.kind === 'note' && s.id === n.name);
                return (
                  <button
                    key={n.name}
                    type="button"
                    onClick={() => void handleSelectNote(n)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left ${
                      isSelected ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-[var(--card-border)] bg-[var(--background)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--foreground)]">📝 {n.name}</div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">{Math.ceil(n.sizeBytes / 1024)} KB</div>
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-emerald-500">
                      {isSelected ? (isEn ? 'Selected ✓' : '已选 ✓') : (isEn ? '+ Select' : '+ 选择')}
                    </span>
                  </button>
                );
              })
            )
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="cursor-pointer rounded-xl bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)]">
                  {importingKb ? (isEn ? 'Indexing…' : '正在解析索引…') : (isEn ? '+ Import PDF / MD / TXT' : '+ 导入 PDF / MD / TXT')}
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.md,.txt,.csv,.json"
                    className="hidden"
                    disabled={importingKb}
                    onChange={(e) => {
                      void handleKbFileUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                <div className="flex flex-1 items-center gap-1.5">
                  <input
                    type="text"
                    value={kbQuery}
                    onChange={(e) => setKbQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void handleSearchKb(); }}
                    placeholder={isEn ? 'Search knowledge base chunks with citations…' : '按关键词检索知识库片段（带页码引用）…'}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 text-xs outline-none"
                  />
                  <button type="button" onClick={() => void handleSearchKb()} className="h-8 rounded-lg border border-[var(--card-border)] px-3 text-xs font-medium text-[var(--foreground)]">
                    {isEn ? 'Search' : '检索片段'}
                  </button>
                </div>
              </div>
              {kbNotice && (
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-[11px] text-[var(--foreground)]">
                  {kbNotice}
                </div>
              )}
              {kbHits.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                    {isEn ? 'Matched Chunks (click to cite in chat)' : '检索命中片段（点击直接引用到对话）'}
                  </div>
                  {kbHits.map((hit) => {
                    const isSelected = selected.some((s) => s.kind === 'kb' && s.id === hit.id);
                    return (
                      <button
                        key={hit.id}
                        type="button"
                        onClick={() =>
                          onToggle({
                            id: hit.id,
                            kind: 'kb',
                            title: hit.citation,
                            citation: hit.citation,
                            content: `[Source: ${hit.citation}]\n${hit.content}`,
                          })
                        }
                        className={`flex w-full items-start justify-between gap-3 rounded-xl border p-2.5 text-left ${
                          isSelected ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-[var(--card-border)] bg-[var(--background)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-sky-400">📄 {hit.citation}</div>
                          <p className="mt-1 line-clamp-2 text-[11px] text-[var(--muted-foreground)]">{hit.content}</p>
                        </div>
                        <span className="shrink-0 text-xs font-semibold text-emerald-500">
                          {isSelected ? (isEn ? 'Cited ✓' : '已引用 ✓') : (isEn ? '+ Cite' : '+ 引用')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {kbDocs.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                  {isEn
                    ? 'No documents indexed yet. Import text PDFs, Markdown, or TXT for local chunked citations. Scanned or corrupt PDFs are flagged explicitly.'
                    : '暂无本地知识库文档。支持导入文字版 PDF、Markdown 与 TXT，自动分块索引并保留页码/片段来源；扫描版或损坏 PDF 会明确提示失败原因。'}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--muted-foreground)]">
                    {isEn ? `Indexed Documents (${kbDocs.length})` : `已导入文档 (${kbDocs.length})`}
                  </div>
                  {kbDocs.map((doc) => {
                    const isSelected = selected.some((s) => s.kind === 'kb' && s.id === doc.id);
                    return (
                      <div
                        key={doc.id}
                        className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${
                          doc.status === 'error'
                            ? 'border-rose-500/40 bg-rose-500/10'
                            : isSelected
                              ? 'border-emerald-500/50 bg-emerald-500/10'
                              : 'border-[var(--card-border)] bg-[var(--background)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          {editingKbId === doc.id ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={editingKbTitle}
                                onChange={(e) => setEditingKbTitle(e.target.value)}
                                className="h-7 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 text-xs outline-none"
                              />
                              <input
                                type="text"
                                value={editingKbCategory}
                                onChange={(e) => setEditingKbCategory(e.target.value)}
                                placeholder={isEn ? 'Category' : '分类'}
                                className="h-7 w-24 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 text-xs outline-none"
                              />
                              <button type="button" onClick={() => void handleSaveKbMeta(doc.id)} className="rounded-lg bg-[var(--foreground)] px-2 py-1 text-[10px] font-semibold text-[var(--background)]">
                                {isEn ? 'Save' : '保存'}
                              </button>
                              <button type="button" onClick={() => setEditingKbId(null)} className="text-[10px] text-[var(--muted-foreground)]">
                                {isEn ? 'Cancel' : '取消'}
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-[var(--foreground)]">📚 {doc.title || doc.filename}</span>
                              {doc.category && (
                                <span className="shrink-0 rounded bg-[var(--card)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">{doc.category}</span>
                              )}
                            </div>
                          )}
                          {doc.status === 'ready' ? (
                            <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                              {isEn
                                ? `Ready · ${doc.chunkCount} chunks · ${doc.charCount} chars · ${Math.ceil(doc.sizeBytes / 1024)} KB`
                                : `就绪 · ${doc.chunkCount} 个片段 · ${doc.charCount} 字 · ${Math.ceil(doc.sizeBytes / 1024)} KB`}
                            </div>
                          ) : (
                            <div className="mt-0.5 text-[11px] text-rose-500">
                              {isEn ? `Error: ${doc.errorMessage}` : `解析失败：${doc.errorMessage}`}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {doc.status === 'ready' && (
                            <>
                              <button type="button" onClick={() => void handleSelectKbDoc(doc)} className="text-xs font-semibold text-emerald-500">
                                {isSelected ? (isEn ? 'Selected ✓' : '已选 ✓') : (isEn ? '+ Attach' : '+ 附加文档')}
                              </button>
                              <button type="button" onClick={() => void handlePreviewKbDoc(doc)} className="text-xs text-sky-400 hover:underline">
                                {isEn ? 'Preview' : '预览文本'}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingKbId(doc.id);
                              setEditingKbTitle(doc.title || doc.filename);
                              setEditingKbCategory(doc.category || '未分类');
                            }}
                            className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                          >
                            {isEn ? 'Rename' : '重命名'}
                          </button>
                          {doc.hasRawFile && (
                            <button type="button" onClick={() => void handleReindexKbDoc(doc.id)} className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                              {isEn ? 'Reindex' : '重建索引'}
                            </button>
                          )}
                          <button type="button" onClick={() => void handleDeleteKbDoc(doc.id)} className="text-xs text-[var(--muted-foreground)] hover:text-rose-500">
                            {isEn ? 'Delete' : '删除'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {previewDoc && (
                <div className="rounded-xl border border-sky-500/30 bg-[var(--background)] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-sky-400">
                      {isEn ? `Extracted Text Preview: ${previewDoc.title}` : `提取文本预览：${previewDoc.title}`} ({previewDoc.chunks.length})
                    </span>
                    <button type="button" onClick={() => setPreviewDoc(null)} className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                      {isEn ? 'Close' : '关闭预览'}
                    </button>
                  </div>
                  <div className="max-h-48 space-y-2 overflow-y-auto text-[11px] leading-5 text-[var(--muted-foreground)]">
                    {previewDoc.chunks.map((c) => (
                      <div key={c.id} className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-2">
                        <div className="mb-1 font-mono text-[10px] text-sky-400">p.{c.pageHint} · #{c.chunkIndex + 1}</div>
                        <div className="whitespace-pre-wrap">{c.content}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--card-border)] px-5 py-3">
          <span className="text-xs text-[var(--muted-foreground)]">
            {isEn ? `${selected.length} item(s) selected` : `当前已选 ${selected.length} 份学习资料`}
          </span>
          <button type="button" onClick={onClose} className="rounded-xl bg-[var(--foreground)] px-4 py-1.5 text-xs font-semibold text-[var(--background)]">
            {isEn ? 'Done' : '完成选择'}
          </button>
        </div>
      </div>
    </div>
  );
}

function buildFallbackReviewPlan(
  selectedCues: CueRecord[],
  availableMinutes: number,
  targetDate: string,
): EditablePlanTask[] {
  const bySubject = new Map<string, CueRecord[]>();
  for (const cue of selectedCues) {
    const subj = cue.subjectName || cue.subject || '未分类';
    bySubject.set(subj, [...(bySubject.get(subj) || []), cue]);
  }
  const entries = [...bySubject.entries()].sort((a, b) => b[1].length - a[1].length);
  if (entries.length === 0) {
    return [{
      id: `plan-${Date.now()}-0`,
      checked: true,
      title: '今日错题回顾与知识复盘',
      subject: '综合',
      type: 'cue-review',
      date: targetDate,
      start: '',
      durationMinutes: Math.min(60, Math.max(20, availableMinutes)),
      note: '闭卷检查今日复习清单，重点修复模糊与未掌握的知识点。',
      cueIds: [],
    }];
  }
  const totalCues = selectedCues.length || 1;
  return entries.map(([subj, list], idx) => {
    const share = Math.round((list.length / totalCues) * availableMinutes);
    const duration = Math.min(90, Math.max(15, Math.round(share / 5) * 5));
    const samplePrompts = list.slice(0, 3).map((c) => String(c.prompt || c.question || '').slice(0, 28)).filter(Boolean).join('；');
    return {
      id: `plan-${Date.now()}-${idx}`,
      checked: true,
      title: `${subj} · 待复习 CUE 闭卷检索（${list.length} 条）`,
      subject: subj,
      type: 'cue-review',
      date: targetDate,
      start: '',
      durationMinutes: duration,
      note: samplePrompts ? `优先闭卷回忆：${samplePrompts}；标注 △ / ○ 后立刻针对性修复。` : '闭卷回忆并标注掌握度。',
      cueIds: list.map((c) => c.id),
    };
  });
}

function parseAiReviewPlan(
  rawText: string,
  selectedCues: CueRecord[],
  availableMinutes: number,
  targetDate: string,
): EditablePlanTask[] {
  try {
    const decoded = parseAiJson(String(rawText || ''));
    const arr = Array.isArray(decoded)
      ? decoded
      : (decoded && typeof decoded === 'object' && Array.isArray((decoded as { tasks?: unknown; plan?: unknown; items?: unknown }).tasks ?? (decoded as { plan?: unknown }).plan ?? (decoded as { items?: unknown }).items)
        ? ((decoded as { tasks?: unknown[]; plan?: unknown[]; items?: unknown[] }).tasks ?? (decoded as { plan?: unknown[] }).plan ?? (decoded as { items?: unknown[] }).items)
        : null);
    if (Array.isArray(arr) && arr.length > 0) {
        const validIds = new Set(selectedCues.map((c) => c.id));
        const parsed: EditablePlanTask[] = [];
        arr.slice(0, 12).forEach((item, idx) => {
          if (!item || typeof item !== 'object') return;
          const title = String(item.title || '').trim();
          if (!title) return;
          const subject = String(item.subject || '综合').trim();
          const rawType = String(item.type || 'cue-review');
          const type: EditablePlanTask['type'] = (['cue-review', 'unit-review', 'repair', 'practice', 'study'] as const).includes(rawType as EditablePlanTask['type'])
            ? (rawType as EditablePlanTask['type'])
            : 'cue-review';
          const durationMinutes = Math.min(180, Math.max(10, Math.round(Number(item.durationMinutes) || 25)));
          const start = typeof item.start === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.start.trim()) ? item.start.trim() : '';
          const note = String(item.note || '').trim();
          const cueIds = Array.isArray(item.cueIds)
            ? item.cueIds.map(String).filter((id: string) => validIds.has(id))
            : selectedCues.filter((c) => (c.subjectName || c.subject || '') === subject).map((c) => c.id);
          parsed.push({
            id: `plan-ai-${Date.now()}-${idx}`,
            checked: true,
            title,
            subject,
            type,
            date: targetDate,
            start,
            durationMinutes,
            note,
            cueIds,
          });
        });
        if (parsed.length > 0) return parsed;
    }
  } catch {
    // Fallback below
  }
  return buildFallbackReviewPlan(selectedCues, availableMinutes, targetDate);
}

export function TodayReviewAssistantModal({
  open,
  onClose,
  selectedModelSpec,
  selectedModelName,
  onTasksSaved,
}: {
  open: boolean;
  onClose: () => void;
  selectedModelSpec: string;
  selectedModelName?: string;
  onTasksSaved?: () => void;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [loadingDue, setLoadingDue] = useState(false);
  const [dueCues, setDueCues] = useState<CueRecord[]>([]);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [selectedCueIds, setSelectedCueIds] = useState<string[]>([]);
  const [availableMinutes, setAvailableMinutes] = useState(60);
  const [targetDate, setTargetDate] = useState(todayLocalYmd);
  const [generating, setGenerating] = useState(false);
  const planSmooth = useSmoothAiProgress(generating, 18, 92);
  const [planTasks, setPlanTasks] = useState<EditablePlanTask[]>([]);
  const [planSourceNote, setPlanSourceNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [errMsg, setErrMsg] = useState('');

  const loadDueCues = useCallback(async () => {
    setLoadingDue(true);
    setErrMsg('');
    try {
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'query', dueOnly: true, limit: 100 }),
      });
      const j = await res.json().catch(() => ({}));
      const items: CueRecord[] = Array.isArray(j?.result?.items) ? j.result.items : [];
      setDueCues(items);
      setSelectedCueIds(items.slice(0, 15).map((c) => c.id));
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : (isEn ? 'Failed to load due CUEs' : '加载待复习 CUE 失败'));
    } finally {
      setLoadingDue(false);
    }
  }, [isEn]);

  useEffect(() => {
    if (!open) return;
    setPlanTasks([]);
    setPlanSourceNote('');
    setSavedCount(null);
    setErrMsg('');
    setTargetDate(todayLocalYmd());
    void loadDueCues();
  }, [open, loadDueCues]);

  const subjectCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of dueCues) {
      const s = c.subjectName || c.subject || '未分类';
      map.set(s, (map.get(s) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [dueCues]);

  const visibleDueCues = useMemo(
    () => dueCues.filter((c) => subjectFilter === 'all' || (c.subjectName || c.subject || '未分类') === subjectFilter),
    [dueCues, subjectFilter],
  );

  const selectedDueCues = useMemo(
    () => dueCues.filter((c) => selectedCueIds.includes(c.id)),
    [dueCues, selectedCueIds],
  );

  if (!open) return null;

  function toggleCue(id: string) {
    setSelectedCueIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleGeneratePlan(useAi: boolean) {
    setErrMsg('');
    setSavedCount(null);
    if (!useAi || !selectedModelSpec) {
      setPlanTasks(buildFallbackReviewPlan(selectedDueCues, availableMinutes, targetDate));
      setPlanSourceNote(
        isEn
          ? 'Generated locally by subject & time budget. Edit freely before confirming.'
          : '已按学科与可用时长本地排期，可自由编辑后再确认写入任务。',
      );
      return;
    }
    setGenerating(true);
    try {
      const cueLines = selectedDueCues.slice(0, 30).map((c) => (
        `- id=${c.id} | subject=${c.subjectName || c.subject || '未分类'} | unit=${c.unit || '综合'} | status=${c.status || 'active'} | prompt=${String(c.prompt || '').slice(0, 80)}`
      )).join('\n');
      const prompt = [
        `请根据以下待复习 CUE 卡片，为我在 ${targetDate} 规划一份总时长约 ${availableMinutes} 分钟的复习任务清单。`,
        '要求：按学科和薄弱优先级分组，每条任务 15-60 分钟，总时长不超过可用时间。',
        '请只返回一个 JSON 数组（不要多余解释），每项包含字段：title, subject, type ("cue-review"|"unit-review"|"repair"|"practice"|"study"), durationMinutes (数字), start (可选 "HH:mm" 或空字符串), note (简短复习重点), cueIds (字符串数组)。',
        '',
        cueLines || '（当前没有选中的待复习 CUE，请安排通用复盘任务）',
      ].join('\n');

      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModelSpec,
          messages: [
            { role: 'system', content: '你是精准的学习排期助手，只输出严格合法的 JSON 数组。' },
            { role: 'user', content: prompt },
          ],
          stream: false,
          enable_thinking: false,
          thinking_effort: 'off',
          temperature: 0.3,
          max_tokens: 2048,
        }),
      });
      const text = await res.text();
      let content = text;
      try {
        const parsed = JSON.parse(text);
        content = parsed?.choices?.[0]?.message?.content || parsed?.message?.content || parsed?.content || text;
      } catch {
        // Use raw text
      }
      const tasks = parseAiReviewPlan(content, selectedDueCues, availableMinutes, targetDate);
      setPlanTasks(tasks);
      setPlanSourceNote(
        isEn
          ? `Drafted with ${selectedModelName || 'AI'}. Review and edit before saving to tasks.`
          : `已由 ${selectedModelName || 'AI'} 生成复习安排草案，请先核对/编辑后再确认写入任务。`,
      );
    } catch (err) {
      setPlanTasks(buildFallbackReviewPlan(selectedDueCues, availableMinutes, targetDate));
      setPlanSourceNote(
        isEn
          ? `AI call failed (${err instanceof Error ? err.message : 'offline'}), switched to local time-boxed plan.`
          : `AI 排期调用失败（${err instanceof Error ? err.message : '离线'}），已自动回退为本地学科排期草案。`,
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleConfirmWriteTasks() {
    const chosen = planTasks.filter((t) => t.checked && t.title.trim());
    if (chosen.length === 0) {
      setErrMsg(isEn ? 'Select at least 1 task to save.' : '请至少勾选 1 条有效复习任务。');
      return;
    }
    setSaving(true);
    setErrMsg('');
    try {
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'task-create',
          tasks: chosen.map((t) => ({
            title: t.title.trim(),
            subject: t.subject.trim() || undefined,
            type: t.type,
            date: t.date || targetDate,
            start: t.start.trim() || undefined,
            durationMinutes: t.durationMinutes,
            note: t.note.trim() || undefined,
            cueIds: t.cueIds,
          })),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || (isEn ? 'Failed to write tasks' : '写入任务失败'));
      const created = Array.isArray(j?.result?.created) ? j.result.created : [];
      mirrorCreatedTasksToBrowserSchedule(created);
      setSavedCount(created.length || chosen.length);
      onTasksSaved?.();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : (isEn ? 'Failed to write tasks' : '写入任务失败'));
    } finally {
      setSaving(false);
    }
  }

  const checkedTaskCount = planTasks.filter((t) => t.checked).length;
  const totalPlannedMinutes = planTasks.filter((t) => t.checked).reduce((s, t) => s + (Number(t.durationMinutes) || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="jy-modal-in flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--card-border)] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {isEn ? "Today's Review Assistant" : '今日复习助手'}
            </h3>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {isEn
                ? 'Inspect due CUEs → Generate editable plan by subject & time → Confirm before writing tasks.'
                : '查看今日待复习 CUE → 按学科与可用时间生成可编辑安排 → 确认后再写入任务。'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
            ×
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* Step 1: Due CUEs & Time Budget */}
          <div className="space-y-2.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--foreground)]">
                1. {isEn ? `Due CUE Cards (${dueCues.length})` : `今日待复习卡片（共 ${dueCues.length} 条，已选 ${selectedCueIds.length} 条）`}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <label className="flex items-center gap-1 text-[var(--muted-foreground)]">
                  <span>{isEn ? 'Date' : '日期'}</span>
                  <input
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px] text-[var(--foreground)] outline-none"
                  />
                </label>
                <div className="flex items-center gap-1">
                  <span className="text-[var(--muted-foreground)]">{isEn ? 'Time:' : '可用时间：'}</span>
                  {[30, 45, 60, 90, 120].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setAvailableMinutes(mins)}
                      className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                        availableMinutes === mins
                          ? 'bg-[var(--foreground)] text-[var(--background)]'
                          : 'border border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {subjectCounts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSubjectFilter('all')}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                    subjectFilter === 'all' ? 'bg-[var(--foreground)] font-semibold text-[var(--background)]' : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {isEn ? `All (${dueCues.length})` : `全部 (${dueCues.length})`}
                </button>
                {subjectCounts.map(([subj, cnt]) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSubjectFilter(subj)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                      subjectFilter === subj ? 'bg-[var(--foreground)] font-semibold text-[var(--background)]' : 'border border-[var(--card-border)] text-[var(--muted-foreground)]'
                    }`}
                  >
                    {subj} ({cnt})
                  </button>
                ))}
              </div>
            )}

            {generating && (
              <AiProgressBar
                active={generating}
                stepIndex={planSmooth.percent < 35 ? 1 : 2}
                totalSteps={2}
                stepLabel={
                  planSmooth.percent < 35
                    ? (isEn ? 'Analyzing due CUE cards & time budget…' : '正在分析待复习 CUE 与可用时长…')
                    : (isEn ? 'Drafting AI study schedule…' : '本机 AI 正在生成结构化复习排期…')
                }
                percent={planSmooth.percent}
                detail={`${selectedModelName || 'Local AI'} · ${planSmooth.elapsedSec.toFixed(1)}s`}
                compact
              />
            )}
            {loadingDue ? (
              <div className="py-4 text-center text-xs text-[var(--muted-foreground)]">
                {isEn ? 'Loading due cards…' : '正在读取今日待复习 CUE…'}
              </div>
            ) : visibleDueCues.length === 0 ? (
              <div className="py-4 text-center text-xs text-[var(--muted-foreground)]">
                {isEn ? 'No CUE cards due today. You can still generate a custom review session.' : '今日暂无到期 CUE 卡片；你仍可生成通用复盘任务或先从错题制卡。'}
              </div>
            ) : (
              <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                {visibleDueCues.map((c) => {
                  const checked = selectedCueIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        checked ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-[var(--card-border)] bg-[var(--card)]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <input type="checkbox" checked={checked} onChange={() => toggleCue(c.id)} className="accent-emerald-500" />
                        <span className="shrink-0 rounded bg-[var(--background)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                          {c.subjectName || c.subject || '未分类'}
                        </span>
                        <span className="truncate text-[var(--foreground)]">{c.prompt || c.question || c.title}</span>
                      </div>
                      <span className="shrink-0 text-[10px] text-amber-500">
                        {c.nextReviewDate ? c.nextReviewDate : (isEn ? 'New' : '待初学')}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGeneratePlan(true)}
                className="rounded-xl bg-[var(--foreground)] px-3.5 py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
              >
                {generating
                  ? (isEn ? 'AI Planning…' : 'AI 正在生成复习安排…')
                  : (isEn ? 'Generate Editable Plan with AI' : '让 AI 生成可编辑复习安排')}
              </button>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGeneratePlan(false)}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
              >
                {isEn ? 'Quick Local Plan' : '本地快速排期'}
              </button>
            </div>
          </div>

          {/* Step 2: Editable Task Plan */}
          {planTasks.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[var(--foreground)]">
                    2. {isEn ? `Editable Review Schedule (${checkedTaskCount} tasks · ${totalPlannedMinutes} min)` : `可编辑复习安排（已选 ${checkedTaskCount} 项 · 共 ${totalPlannedMinutes} 分钟）`}
                  </div>
                  {planSourceNote && <div className="text-[11px] text-[var(--muted-foreground)]">{planSourceNote}</div>}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPlanTasks((prev) => [
                      ...prev,
                      {
                        id: `plan-custom-${Date.now()}`,
                        checked: true,
                        title: isEn ? 'Custom Review Block' : '自定义复习任务',
                        subject: '综合',
                        type: 'cue-review',
                        date: targetDate,
                        start: '',
                        durationMinutes: 25,
                        note: '',
                        cueIds: [],
                      },
                    ])
                  }
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)]"
                >
                  {isEn ? '+ Add Task' : '+ 新增一行'}
                </button>
              </div>

              <div className="space-y-2">
                {planTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`space-y-2 rounded-xl border p-3 ${
                      task.checked ? 'border-emerald-500/35 bg-[var(--card)]' : 'border-[var(--card-border)] bg-[var(--card)] opacity-60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={task.checked}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, checked: e.target.checked } : t)))}
                        className="accent-emerald-500"
                      />
                      <input
                        type="text"
                        value={task.title}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, title: e.target.value } : t)))}
                        placeholder={isEn ? 'Task title' : '任务标题'}
                        className="min-w-[180px] flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] outline-none"
                      />
                      <input
                        type="text"
                        value={task.subject}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, subject: e.target.value } : t)))}
                        placeholder={isEn ? 'Subject' : '学科'}
                        className="w-24 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] outline-none"
                      />
                      <input
                        type="number"
                        min={5}
                        max={240}
                        step={5}
                        value={task.durationMinutes}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, durationMinutes: Math.max(5, Number(e.target.value) || 25) } : t)))}
                        className="w-16 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] outline-none"
                        title={isEn ? 'Duration (minutes)' : '时长（分钟）'}
                      />
                      <span className="text-[11px] text-[var(--muted-foreground)]">min</span>
                      <input
                        type="time"
                        value={task.start}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, start: e.target.value } : t)))}
                        className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)] outline-none"
                        title={isEn ? 'Optional start time' : '可选开始时间'}
                      />
                      <select
                        value={task.type}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, type: e.target.value as EditablePlanTask['type'] } : t)))}
                        className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--foreground)] outline-none"
                      >
                        <option value="cue-review">{isEn ? 'CUE Review' : 'CUE 复习'}</option>
                        <option value="unit-review">{isEn ? 'Unit Review' : '单元复习'}</option>
                        <option value="repair">{isEn ? 'Repair' : '错题修复'}</option>
                        <option value="practice">{isEn ? 'Practice' : '专项练习'}</option>
                        <option value="study">{isEn ? 'Study' : '常规学习'}</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={task.note}
                        onChange={(e) => setPlanTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, note: e.target.value } : t)))}
                        placeholder={isEn ? 'Focus notes / review steps…' : '复习重点或执行说明…'}
                        className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] text-[var(--muted-foreground)] outline-none"
                      />
                      {task.cueIds.length > 0 && (
                        <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-500">
                          {task.cueIds.length} CUE
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPlanTasks((prev) => prev.filter((t) => t.id !== task.id))}
                        className="text-xs text-[var(--muted-foreground)] hover:text-rose-500"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {errMsg && <div className="text-xs text-rose-500">{errMsg}</div>}
          {savedCount !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-500">
              <span>
                {isEn
                  ? `Confirmed & saved ${savedCount} review task(s) to your local schedule!`
                  : `已确认写入 ${savedCount} 条复习任务到本地学习日程！`}
              </span>
              <Link href="/schedule" className="font-semibold underline">
                {isEn ? 'Open Schedule & Start Review →' : '前往日程查看并开始复习 →'}
              </Link>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--card-border)] px-5 py-3">
          <span className="text-[11px] text-[var(--muted-foreground)]">
            {isEn ? 'Nothing is written until you click Confirm.' : '点击「确认写入任务」前不会修改任何本地任务数据。'}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-[var(--card-border)] px-4 py-1.5 text-xs text-[var(--muted-foreground)]">
              {savedCount !== null ? (isEn ? 'Close' : '关闭') : (isEn ? 'Cancel' : '取消')}
            </button>
            {planTasks.length > 0 && savedCount === null && (
              <button
                type="button"
                disabled={saving || checkedTaskCount === 0}
                onClick={() => void handleConfirmWriteTasks()}
                className="rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 disabled:opacity-40"
              >
                {saving
                  ? (isEn ? 'Writing Tasks…' : '正在写入任务…')
                  : (isEn ? `Confirm & Write ${checkedTaskCount} Task(s)` : `确认写入 ${checkedTaskCount} 条任务`)}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface BatchCueCard {
  id: string;
  title: string;
  subject: string;
  unit: string;
  answer: string;
  checked: boolean;
}

function splitMarkdownToCueCards(markdown: string, defaultSubject: string, fallbackTitle: string): BatchCueCard[] {
  const raw = String(markdown || '').trim();
  if (!raw) return [];

  const headingParts = raw
    .split(/\n(?=#{2,3}\s+)/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (headingParts.length >= 2) {
    return headingParts.slice(0, 12).map((part, idx) => {
      const lines = part.split('\n');
      const firstLine = lines[0].replace(/^#{1,4}\s*/, '').replace(/\*\*/g, '').trim();
      const body = lines.slice(1).join('\n').trim() || part;
      return {
        id: `card-${idx}-${Date.now()}`,
        title: firstLine.slice(0, 80) || `${fallbackTitle} #${idx + 1}`,
        subject: defaultSubject,
        unit: '',
        answer: body,
        checked: true,
      };
    });
  }

  const numberedParts = raw
    .split(/\n(?=\d+[.、)]\s+)/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (numberedParts.length >= 2) {
    return numberedParts.slice(0, 12).map((part, idx) => {
      const lines = part.split('\n');
      const firstLine = lines[0].replace(/^\d+[.、)]\s*/, '').replace(/\*\*/g, '').trim();
      const body = lines.slice(1).join('\n').trim() || firstLine;
      return {
        id: `card-${idx}-${Date.now()}`,
        title: firstLine.slice(0, 80) || `${fallbackTitle} #${idx + 1}`,
        subject: defaultSubject,
        unit: '',
        answer: body,
        checked: true,
      };
    });
  }

  return [
    {
      id: `card-0-${Date.now()}`,
      title: fallbackTitle,
      subject: defaultSubject,
      unit: '',
      answer: raw,
      checked: true,
    },
  ];
}

export function SaveOutputPreviewModal({
  draft,
  onClose,
  onSaved,
}: {
  draft: { kind: 'cue' | 'note'; title: string; subject: string; content: string; sourceRef: string } | null;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [unit, setUnit] = useState('');
  const [content, setContent] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [batchCards, setBatchCards] = useState<BatchCueCard[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [savedCues, setSavedCues] = useState<SavedCueForReview[]>([]);
  const [reviewMode, setReviewMode] = useState(false);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [reviewRevealed, setReviewRevealed] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewResults, setReviewResults] = useState<Record<string, { status: string; nextReviewDate: string }>>({});
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    if (!draft) return;
    setTitle(draft.title);
    setSubject(draft.subject || (isEn ? 'General' : '未分类'));
    setUnit('');
    setContent(draft.content);
    setBatchMode(false);
    setBatchCards([]);
    setSavedMsg('');
    setSavedCues([]);
    setReviewMode(false);
    setReviewIdx(0);
    setReviewRevealed(false);
    setReviewResults({});
    setErrMsg('');
  }, [draft, isEn]);

  if (!draft) return null;

  function handleToggleBatchSplit() {
    if (!batchMode) {
      const parsed = splitMarkdownToCueCards(
        content,
        subject.trim() || (isEn ? 'General' : '未分类'),
        title.trim() || (isEn ? 'AI Study Card' : 'AI 生成复习卡'),
      );
      setBatchCards(parsed);
      setBatchMode(true);
    } else {
      setBatchMode(false);
    }
  }

  async function handleConfirmSave(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setErrMsg('');
    try {
      if (draft.kind === 'cue' && batchMode) {
        const selectedCards = batchCards.filter((c) => c.checked && (c.title.trim() || c.answer.trim()));
        if (selectedCards.length === 0) {
          throw new Error(isEn ? 'Please select at least 1 card to save.' : '请至少勾选 1 张有效卡片。');
        }
        const createdRaw: Array<Record<string, unknown>> = [];
        const createdForReview: SavedCueForReview[] = [];
        for (const card of selectedCards) {
          const promptVal = card.title.trim() || (isEn ? 'AI Study Card' : 'AI 生成复习卡');
          const subjVal = card.subject.trim() || subject.trim() || (isEn ? 'General' : '未分类');
          const res = await fetch('/__desktop/v1/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'cue-create',
              cue: {
                subjectName: subjVal,
                unit: card.unit.trim() || unit.trim(),
                prompt: promptVal,
                answer: card.answer.trim(),
                notes: draft.sourceRef
                  ? `${isEn ? 'Source' : '来源关联'}：${draft.sourceRef}`
                  : (isEn ? 'Batch saved via JackYun AI preview' : '来自 JackYun AI 批量拆分预览保存'),
              },
            }),
          });
          const j = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(j?.error || (isEn ? 'Failed to save CUE' : '写入 CUE 失败'));
          if (j?.result) {
            createdRaw.push(j.result);
            createdForReview.push({
              id: String(j.result.id || ''),
              subjectName: String(j.result.subjectName || subjVal),
              unit: String(j.result.unit || card.unit || ''),
              prompt: String(j.result.prompt || promptVal),
              answer: String(j.result.answer || card.answer),
            });
          }
        }
        mirrorCreatedCuesToBrowserSchedule(createdRaw);
        setSavedCues(createdForReview);
        setSavedMsg(
          isEn
            ? `Batch saved ${createdForReview.length} CUE card(s) to local SQLite!`
            : `已批量确认写入 ${createdForReview.length} 张 CUE 复习卡到本地 SQLite！`,
        );
        onSaved?.();
      } else if (draft.kind === 'cue') {
        const promptVal = title.trim() || (isEn ? 'AI Study Card' : 'AI 生成复习卡');
        const subjVal = subject.trim() || (isEn ? 'General' : '未分类');
        const res = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cue-create',
            cue: {
              subjectName: subjVal,
              unit: unit.trim(),
              prompt: promptVal,
              answer: content.trim(),
              notes: draft.sourceRef
                ? `${isEn ? 'Source' : '来源关联'}：${draft.sourceRef}`
                : (isEn ? 'Saved via JackYun AI preview' : '来自 JackYun AI 预览确认保存'),
            },
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j?.error || (isEn ? 'Failed to save CUE' : '写入 CUE 失败'));
        if (j?.result) {
          mirrorCreatedCuesToBrowserSchedule([j.result]);
          setSavedCues([{
            id: String(j.result.id || ''),
            subjectName: String(j.result.subjectName || subjVal),
            unit: String(j.result.unit || unit),
            prompt: String(j.result.prompt || promptVal),
            answer: String(j.result.answer || content),
          }]);
        }
        setSavedMsg(isEn ? 'Saved to local SQLite CUE bank!' : '已确认写入本地 SQLite 错题库！');
        onSaved?.();
      } else {
        const filename = title.trim() || `study-note-${Date.now()}`;
        const body = draft.sourceRef
          ? `${content.trim()}\n\n---\n> ${isEn ? 'Source' : '来源关联'}：${draft.sourceRef}\n`
          : content.trim();
        const res = await fetch('/__desktop/v1/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'write',
            filename,
            content: body,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j?.error || (isEn ? 'Failed to save note' : '保存笔记失败'));
        setSavedMsg(
          isEn
            ? `Saved to local notes: ${j?.result?.note?.filename || filename}`
            : `已保存到本地笔记：${j?.result?.note?.filename || filename}`,
        );
        onSaved?.();
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : (isEn ? 'Save failed' : '保存失败'));
    } finally {
      setSaving(false);
    }
  }

  async function handleRateSavedCue(cueId: string, status: 'stable' | 'partial' | 'unclear') {
    setReviewSubmitting(true);
    setErrMsg('');
    try {
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cue-review',
          review: { cueId, status },
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || (isEn ? 'Failed to record review' : '记录复习结果失败'));
      const nextReviewDate = String(j?.result?.review?.nextReviewDate || j?.result?.cue?.nextReviewDate || '');
      setReviewResults((prev) => ({ ...prev, [cueId]: { status, nextReviewDate } }));
      onSaved?.();
      if (reviewIdx + 1 < savedCues.length) {
        setReviewIdx((i) => i + 1);
        setReviewRevealed(false);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : (isEn ? 'Failed to record review' : '记录复习结果失败'));
    } finally {
      setReviewSubmitting(false);
    }
  }

  const checkedCount = batchCards.filter((c) => c.checked).length;
  const activeReviewCue = savedCues[reviewIdx];
  const reviewedCount = Object.keys(reviewResults).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={(e) => void handleConfirmSave(e)}
        className="jy-modal-in flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--card-border)] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {reviewMode
                ? (isEn ? `Instant CUE Review (${reviewIdx + 1} / ${savedCues.length})` : `立即闭卷复习刚保存的 CUE（${reviewIdx + 1} / ${savedCues.length}）`)
                : draft.kind === 'cue'
                  ? (isEn ? 'Preview & Save to CUE Bank' : '预览并确认写入 CUE 错题库')
                  : (isEn ? 'Preview & Save as Local Markdown Note' : '预览并确认保存为本地 Markdown 笔记')}
            </h3>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {reviewMode
                ? (isEn ? 'Recall first, reveal answer, and rate to schedule your next spaced review.' : '先闭卷回忆，再对照答案自评 √ / △ / ○，自动写入本地间隔复习计划。')
                : (isEn
                  ? 'Canceling writes nothing. Edit title, subject, unit, and content before confirming.'
                  : '取消将不会写入任何记录；你可以先修改题干、学科、单元和参考解答。')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {draft.kind === 'cue' && !savedMsg && (
              <button
                type="button"
                onClick={handleToggleBatchSplit}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  batchMode
                    ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-500'
                    : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--foreground)]/30'
                }`}
              >
                {batchMode
                  ? (isEn ? 'Single Card Mode' : '返回单卡模式')
                  : (isEn ? 'Split into Multiple Cards' : '智能拆分为多张卡片')}
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-[var(--muted-foreground)]">
              ×
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {reviewMode && activeReviewCue ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded bg-[var(--card)] px-2 py-0.5 font-semibold text-[var(--foreground)]">{activeReviewCue.subjectName}</span>
                  {activeReviewCue.unit && <span className="rounded bg-[var(--card)] px-2 py-0.5 text-[var(--muted-foreground)]">{activeReviewCue.unit}</span>}
                  {reviewResults[activeReviewCue.id] && (
                    <span className="ml-auto text-emerald-500">
                      {isEn
                        ? `Recorded · Next review: ${reviewResults[activeReviewCue.id].nextReviewDate}`
                        : `已记录自评 · 下次复习：${reviewResults[activeReviewCue.id].nextReviewDate}`}
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold leading-6 text-[var(--foreground)] whitespace-pre-wrap">
                  {activeReviewCue.prompt}
                </div>
                {reviewRevealed ? (
                  <div className="border-t border-[var(--card-border)] pt-3">
                    <div className="mb-1 text-[11px] font-semibold text-emerald-500">{isEn ? 'Reference Answer' : '参考解答与得分要点'}</div>
                    <div className="whitespace-pre-wrap text-xs leading-6 text-[var(--foreground)]">{activeReviewCue.answer}</div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setReviewRevealed(true)}
                    className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-4 py-2 text-xs font-semibold text-[var(--foreground)] hover:border-[var(--foreground)]/40"
                  >
                    {isEn ? 'Reveal Answer' : '显示参考解答'}
                  </button>
                )}
              </div>

              {reviewRevealed && (
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={reviewSubmitting}
                    onClick={() => void handleRateSavedCue(activeReviewCue.id, 'stable')}
                    className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-xs font-semibold text-emerald-500 hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    √ {isEn ? 'Mastered' : '稳固想起'}
                  </button>
                  <button
                    type="button"
                    disabled={reviewSubmitting}
                    onClick={() => void handleRateSavedCue(activeReviewCue.id, 'partial')}
                    className="rounded-xl border border-amber-500/40 bg-amber-500/15 py-2.5 text-xs font-semibold text-amber-500 hover:bg-amber-500/25 disabled:opacity-40"
                  >
                    △ {isEn ? 'Partial' : '部分想起'}
                  </button>
                  <button
                    type="button"
                    disabled={reviewSubmitting}
                    onClick={() => void handleRateSavedCue(activeReviewCue.id, 'unclear')}
                    className="rounded-xl border border-rose-500/40 bg-rose-500/15 py-2.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/25 disabled:opacity-40"
                  >
                    ○ {isEn ? 'Forgot' : '没想起'}
                  </button>
                </div>
              )}

              {reviewedCount === savedCues.length && savedCues.length > 0 && (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-500">
                  <span>{isEn ? 'Completed initial review for all saved cards!' : '已完成本次保存卡片的首次闭卷复习！'}</span>
                  <Link href="/schedule" className="font-semibold underline">
                    {isEn ? 'Open Schedule / CUE →' : '前往日程 / CUE 查看 →'}
                  </Link>
                </div>
              )}
            </div>
          ) : draft.kind === 'cue' && batchMode ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                <span>
                  {isEn
                    ? `Parsed ${batchCards.length} card(s) · ${checkedCount} selected`
                    : `已智能拆分为 ${batchCards.length} 张卡片 · 已勾选 ${checkedCount} 张`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setBatchCards((prev) => [
                      ...prev,
                      {
                        id: `card-${prev.length}-${Date.now()}`,
                        title: isEn ? `New Card #${prev.length + 1}` : `新增复习卡 #${prev.length + 1}`,
                        subject: subject.trim() || (isEn ? 'General' : '未分类'),
                        unit: unit.trim(),
                        answer: '',
                        checked: true,
                      },
                    ])
                  }
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-semibold text-[var(--foreground)]"
                >
                  {isEn ? '+ Add Card' : '+ 新增卡片'}
                </button>
              </div>
              {batchCards.map((card, idx) => (
                <div
                  key={card.id}
                  className={`space-y-2 rounded-xl border p-3 transition-colors ${
                    card.checked ? 'border-emerald-500/30 bg-[var(--background)]' : 'border-[var(--card-border)] bg-[var(--background)] opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={card.checked}
                      onChange={(e) =>
                        setBatchCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, checked: e.target.checked } : c)))
                      }
                      className="accent-emerald-500"
                    />
                    <span className="text-[10px] font-mono text-[var(--muted-foreground)]">#{idx + 1}</span>
                    <input
                      type="text"
                      value={card.title}
                      onChange={(e) =>
                        setBatchCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, title: e.target.value } : c)))
                      }
                      placeholder={isEn ? 'Card title / question' : '卡片标题 / 题干'}
                      className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] outline-none"
                    />
                    <input
                      type="text"
                      value={card.subject}
                      onChange={(e) =>
                        setBatchCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, subject: e.target.value } : c)))
                      }
                      placeholder={isEn ? 'Subject' : '学科'}
                      className="w-24 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-xs text-[var(--foreground)] outline-none"
                    />
                    <input
                      type="text"
                      value={card.unit}
                      onChange={(e) =>
                        setBatchCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, unit: e.target.value } : c)))
                      }
                      placeholder={isEn ? 'Unit' : '单元'}
                      className="w-24 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-xs text-[var(--foreground)] outline-none"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={card.answer}
                    onChange={(e) =>
                      setBatchCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, answer: e.target.value } : c)))
                    }
                    className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-2 font-mono text-[11px] leading-5 text-[var(--foreground)] outline-none"
                  />
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="grid gap-2.5 sm:grid-cols-4">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    draft.kind === 'cue'
                      ? (isEn ? 'CUE title or prompt' : 'CUE 卡片题干 / 问题')
                      : (isEn ? 'Note filename (e.g. physics-review.md)' : '笔记文件名（如 physics-review.md）')
                  }
                  className={`rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ${draft.kind === 'cue' ? 'sm:col-span-2' : 'sm:col-span-4'}`}
                  required
                />
                {draft.kind === 'cue' && (
                  <>
                    <input
                      type="text"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder={isEn ? 'Subject (Physics / Math)' : '学科（如 Physics / Math）'}
                      className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none"
                    />
                    <input
                      type="text"
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      placeholder={isEn ? 'Unit (optional)' : '单元（可选）'}
                      className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none"
                    />
                  </>
                )}
              </div>
              {draft.sourceRef && (
                <div className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-[11px] text-[var(--muted-foreground)]">
                  {isEn ? 'Source' : '来源关联'}：{draft.sourceRef}
                </div>
              )}
              <textarea
                rows={10}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 font-mono text-xs leading-6 text-[var(--foreground)] outline-none"
                required
              />
            </>
          )}
          {errMsg && <div className="text-xs text-rose-500">{errMsg}</div>}
          {savedMsg && !reviewMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-500">
              <span>{savedMsg}</span>
              <div className="flex flex-wrap items-center gap-2">
                {draft.kind === 'cue' && savedCues.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewMode(true);
                      setReviewIdx(0);
                      setReviewRevealed(false);
                    }}
                    className="rounded-lg bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-zinc-950"
                  >
                    {isEn ? 'Start Review Now →' : '立即进入闭卷复习 →'}
                  </button>
                )}
                {draft.kind === 'cue' ? (
                  <Link href="/schedule" className="font-semibold underline">
                    {isEn ? 'Open Schedule / CUE →' : '前往日程 / CUE →'}
                  </Link>
                ) : (
                  <Link href="/notes" className="font-semibold underline">
                    {isEn ? 'Open Notes Vault →' : '前往本地笔记库 →'}
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--card-border)] px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-xl border border-[var(--card-border)] px-4 py-1.5 text-xs text-[var(--muted-foreground)]">
            {savedMsg ? (isEn ? 'Close' : '关闭') : (isEn ? 'Cancel (Do Not Save)' : '取消（不写入）')}
          </button>
          {!savedMsg && (
            <button type="submit" disabled={saving} className="rounded-xl bg-[var(--foreground)] px-4 py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-40">
              {saving
                ? (isEn ? 'Saving…' : '正在写入…')
                : draft.kind === 'cue' && batchMode
                  ? (isEn ? `Save ${checkedCount} Selected Card(s)` : `确认批量写入 ${checkedCount} 张卡片`)
                  : draft.kind === 'cue'
                    ? (isEn ? 'Confirm & Save CUE' : '确认写入 CUE 错题库')
                    : (isEn ? 'Confirm & Save Note' : '确认保存笔记')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
