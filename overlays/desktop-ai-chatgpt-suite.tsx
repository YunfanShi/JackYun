'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
type IconProps = { className?: string };
const mkIcon = (name: string) =>
  function MaterialIcon({ className = '' }: IconProps) {
    return (
      <span
        aria-hidden="true"
        className={`material-icons-round inline-flex items-center justify-center leading-none select-none ${className}`}
        style={{ fontSize: '1em' }}
      >
        {name}
      </span>
    );
  };

const BookOpen = mkIcon('auto_stories');
const Check = mkIcon('check');
const Copy = mkIcon('content_copy');
const Database = mkIcon('storage');
const FileText = mkIcon('description');
const Loader2 = mkIcon('progress_activity');
const Mic = mkIcon('mic');
const MicOff = mkIcon('mic_off');
const Pencil = mkIcon('edit');
const PhoneOff = mkIcon('call_end');
const Pin = mkIcon('push_pin');
const Plus = mkIcon('add');
const RefreshCw = mkIcon('refresh');
const Search = mkIcon('search');
const Sparkles = mkIcon('auto_awesome');
const Trash2 = mkIcon('delete');
const Upload = mkIcon('upload_file');
const Volume2 = mkIcon('volume_up');
const VolumeX = mkIcon('volume_off');
const X = mkIcon('close');

// ============================================================================
// Shared Types
// ============================================================================

export interface RagDocumentItem {
  id: string;
  title: string;
  filename: string;
  category: string;
  mimeType: string;
  sizeBytes: number;
  status: string;
  errorMessage: string;
  charCount: number;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RagStatusInfo {
  totalDocs: number;
  readyDocs: number;
  totalChunks: number;
  embeddedChunks: number;
  ollamaOnline: boolean;
  ollamaEmbedModel: string | null;
  activeEngine: string;
  modelsByCount?: Array<{ model: string; count: number }>;
}

export interface RagChunkHit {
  id: string;
  docId: string;
  docTitle: string;
  filename: string;
  chunkIndex: number;
  pageHint: number;
  content: string;
  score: number;
  vectorScore?: number;
  bm25Score?: number;
  hybridScore?: number;
  embeddingModel?: string;
  citation: string;
}

export interface AiPersonaItem {
  id: string;
  name: string;
  avatar: string;
  category: string;
  tagline: string;
  systemPrompt: string;
  starters: string[];
  temperature: number | null;
  pinned: boolean;
  isBuiltin: boolean;
  usageCount: number;
  createdAt?: string;
  updatedAt?: string;
}

// ============================================================================
// 1. Local Knowledge Base Hybrid Vector + BM25 RAG Modal
// ============================================================================

export function RagKnowledgeModal({
  open,
  onClose,
  ragEnabled,
  onToggleRagEnabled,
  selectedDocIds,
  onChangeSelectedDocIds,
  onDocsChanged,
}: {
  open: boolean;
  onClose: () => void;
  ragEnabled: boolean;
  onToggleRagEnabled: (next: boolean) => void;
  selectedDocIds: string[];
  onChangeSelectedDocIds: (ids: string[]) => void;
  onDocsChanged?: (docs: RagDocumentItem[], status: RagStatusInfo | null) => void;
}) {
  const [docs, setDocs] = useState<RagDocumentItem[]>([]);
  const [status, setStatus] = useState<RagStatusInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [embeddingAll, setEmbeddingAll] = useState(false);
  const [notice, setNotice] = useState('');
  const [importReport, setImportReport] = useState<
    Array<{ name: string; file?: File; status: 'success' | 'failed' | 'skipped'; reason: string }>
  >([]);
  const [tab, setTab] = useState<'docs' | 'search' | 'paste'>('docs');

  // Paste quick-import
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteCategory, setPasteCategory] = useState('学习笔记');
  const [pasteText, setPasteText] = useState('');

  // Live hybrid search test
  const [query, setQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'hybrid' | 'vector' | 'keyword'>('hybrid');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<RagChunkHit[]>([]);
  const [searchMeta, setSearchMeta] = useState<{ mode?: string; engine?: string; totalChunks?: number; queryMs?: number } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadKb = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/__desktop/v1/kb', { cache: 'no-store' });
      const data = await res.json();
      if (data?.ok) {
        const nextDocs = Array.isArray(data.result?.documents) ? data.result.documents : [];
        const nextStatus = data.result?.ragStatus || null;
        setDocs(nextDocs);
        setStatus(nextStatus);
        onDocsChanged?.(nextDocs, nextStatus);
      }
    } catch {
      setNotice('读取本地知识库失败');
    } finally {
      setLoading(false);
    }
  }, [onDocsChanged]);

  useEffect(() => {
    if (open) void loadKb();
  }, [open, loadKb]);

  const handleUploadFiles = async (fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;
    setUploading(true);
    setNotice('');
    const report: Array<{ name: string; file?: File; status: 'success' | 'failed' | 'skipped'; reason: string }> = [];
    let successCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    try {
      for (const file of files) {
        if (file.size === 0) {
          skippedCount += 1;
          report.push({ name: file.name, file, status: 'skipped', reason: '文件为空，已跳过' });
          continue;
        }
        try {
          const ext = file.name.split('.').pop()?.toLowerCase() || '';
          const isBinary = ['pdf', 'docx', 'xlsx', 'xls'].includes(ext);
          let payload: Record<string, unknown>;
          if (isBinary) {
            const buf = await file.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let binary = '';
            const step = 0x8000;
            for (let i = 0; i < bytes.length; i += step) {
              binary += String.fromCharCode(...bytes.subarray(i, i + step));
            }
            payload = {
              action: 'import',
              filename: file.name,
              title: file.name.replace(/\.[^.]+$/, ''),
              mimeType: file.type || 'application/octet-stream',
              base64Content: btoa(binary),
              category: '本地文档',
            };
          } else {
            const textContent = await file.text();
            payload = {
              action: 'import',
              filename: file.name,
              title: file.name.replace(/\.[^.]+$/, ''),
              mimeType: file.type || 'text/plain',
              textContent,
              category: '本地文档',
            };
          }
          const res = await fetch('/__desktop/v1/kb', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data?.ok && data.result?.document?.status === 'ready') {
            successCount += 1;
            report.push({ name: file.name, status: 'success', reason: '导入并向量化完成' });
          } else {
            failedCount += 1;
            const reason =
              data?.result?.document?.errorMessage ||
              data?.error ||
              (!res.ok ? `HTTP ${res.status}` : '') ||
              '导入或解析失败';
            report.push({ name: file.name, file, status: 'failed', reason });
          }
        } catch (err) {
          failedCount += 1;
          report.push({
            name: file.name,
            file,
            status: 'failed',
            reason: err instanceof Error ? err.message : '导入或解析失败',
          });
        }
      }
      setImportReport(report);
      if (successCount > 0) {
        onToggleRagEnabled(true);
      }
      if (failedCount === 0 && skippedCount === 0 && successCount > 0) {
        setNotice(`已导入并自动向量化 ${successCount} 份文档`);
      } else {
        setNotice(`导入完成：成功 ${successCount} · 失败 ${failedCount} · 跳过 ${skippedCount}`);
      }
      await loadKb();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteImport = async () => {
    if (!pasteText.trim()) return;
    setUploading(true);
    setNotice('');
    try {
      const title = pasteTitle.trim() || `粘贴笔记-${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      const res = await fetch('/__desktop/v1/kb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          filename: `${title}.md`,
          title,
          category: pasteCategory.trim() || '学习笔记',
          mimeType: 'text/markdown',
          textContent: pasteText.trim(),
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        setPasteTitle('');
        setPasteText('');
        setTab('docs');
        setNotice(`已导入「${title}」并生成向量索引`);
        onToggleRagEnabled(true);
        await loadKb();
      } else {
        setNotice(data?.error || '导入失败');
      }
    } finally {
      setUploading(false);
    }
  };

  const handleEmbedAll = async (force: boolean) => {
    setEmbeddingAll(true);
    setNotice('');
    try {
      const res = await fetch('/__desktop/v1/kb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'embed-all', force }),
      });
      const data = await res.json();
      if (data?.ok) {
        setStatus(data.result?.ragStatus || status);
        setNotice(`向量索引完成：更新 ${data.result?.embedded ?? 0} 个片段（引擎：${data.result?.model || 'local-semantic-384'}）`);
        await loadKb();
      }
    } finally {
      setEmbeddingAll(false);
    }
  };

  const handleDeleteDoc = async (id: string) => {
    await fetch('/__desktop/v1/kb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id }),
    });
    onChangeSelectedDocIds(selectedDocIds.filter((d) => d !== id));
    await loadKb();
  };

  const handleTestSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      const res = await fetch('/__desktop/v1/kb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'search',
          query: query.trim(),
          docIds: selectedDocIds,
          limit: 6,
          mode: searchMode,
        }),
      });
      const data = await res.json();
      if (data?.ok) {
        setHits(Array.isArray(data.result?.chunks) ? data.result.chunks : []);
        setSearchMeta(data.result?.meta || null);
      }
    } finally {
      setSearching(false);
    }
  };

  const toggleDocSelection = (id: string) => {
    if (selectedDocIds.includes(id)) {
      onChangeSelectedDocIds(selectedDocIds.filter((x) => x !== id));
    } else {
      onChangeSelectedDocIds([...selectedDocIds, id]);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md" onClick={onClose}>
      <div
        className="jy-glass-modal jy-modal-in flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-[26px] text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/80 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <Database className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-white">本地知识库 · 混合向量 RAG</h2>
                <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  {status?.activeEngine?.startsWith('ollama:') ? `Ollama · ${status.ollamaEmbedModel}` : '本地 384D 语义向量 + BM25'}
                </span>
              </div>
              <p className="text-[11px] text-white/55">
                共 {status?.readyDocs ?? docs.length} 份就绪文档 · {status?.embeddedChunks ?? 0}/{status?.totalChunks ?? 0} 片段已向量化 · 100% 本地 SQLite 离线检索
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleRagEnabled(!ragEnabled)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                ragEnabled
                  ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-500'
                  : 'border border-white/[0.1] bg-white/[0.06] text-white/75 hover:bg-white/[0.12] hover:text-white'
              }`}
            >
              {ragEnabled ? '✓ 对话自动检索：开' : '对话自动检索：关'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.03] px-5 py-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-white/[0.06] p-0.5 ring-1 ring-white/[0.08]">
            {([
              ['docs', '文档库'],
              ['search', '混合检索测试'],
              ['paste', '粘贴文本入库'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  tab === key
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.xls,.md,.txt,.json,.csv,.py,.ts,.tsx,.js"
              className="hidden"
              onChange={(e) => void handleUploadFiles(e.target.files)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-sm hover:bg-white/90 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              导入文档 (PDF/Word/MD/TXT)
            </button>
            <button
              type="button"
              disabled={embeddingAll}
              onClick={() => void handleEmbedAll(true)}
              className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-white/[0.12] hover:text-white disabled:opacity-50"
              title="重新计算全部文档片段的向量索引（如果刚安装了 Ollama nomic-embed-text 会自动切换）"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${embeddingAll ? 'animate-spin' : ''}`} />
              重建向量
            </button>
          </div>
        </div>

        {notice && (
          <div className="border-b border-emerald-500/20 bg-emerald-500/10 px-5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {importReport.length > 0 && (() => {
          const okN = importReport.filter((r) => r.status === 'success').length;
          const failItems = importReport.filter((r) => r.status === 'failed');
          const skipN = importReport.filter((r) => r.status === 'skipped').length;
          const retryFiles = failItems.map((r) => r.file).filter((f): f is File => Boolean(f));
          return (
            <div className="border-b border-white/[0.08] bg-white/[0.03] px-5 py-3 text-xs">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white/90">
                  导入报告：成功 {okN} · 失败 {failItems.length} · 跳过 {skipN}
                </span>
                <div className="flex items-center gap-2">
                  {retryFiles.length > 0 && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => void handleUploadFiles(retryFiles)}
                      className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      重试失败文件
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setImportReport([])}
                    className="rounded-lg px-2 py-1 text-[11px] text-white/55 hover:bg-white/10 hover:text-white"
                  >
                    收起
                  </button>
                </div>
              </div>
              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {importReport.map((item, idx) => (
                  <div
                    key={`${item.name}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5"
                  >
                    <span className="truncate font-medium text-white/90">{item.name}</span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="max-w-[260px] truncate text-[11px] text-white/60">{item.reason}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          item.status === 'success'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : item.status === 'failed'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {item.status === 'success' ? '成功' : item.status === 'failed' ? '失败' : '跳过'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'docs' && (
            <div className="space-y-2.5">
              {selectedDocIds.length > 0 && (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                  <span>已限定仅检索选中的 {selectedDocIds.length} 份文档</span>
                  <button
                    type="button"
                    onClick={() => onChangeSelectedDocIds([])}
                    className="font-medium underline hover:opacity-80"
                  >
                    改为检索全部文档
                  </button>
                </div>
              )}
              {loading && docs.length === 0 ? (
                <div className="flex items-center justify-center py-12 text-xs text-zinc-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  正在加载本地知识库…
                </div>
              ) : docs.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 py-12 text-center dark:border-white/15">
                  <BookOpen className="mb-2.5 h-8 w-8 text-zinc-400" />
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">知识库还是空的</p>
                  <p className="mt-1 max-w-sm text-xs text-white/55">
                    导入教材 PDF、课堂笔记 Markdown、EPQ 文献或代码文档，提问时 AI 会自动执行混合向量 + BM25 检索并标注精确出处页码。
                  </p>
                </div>
              ) : (
                docs.map((doc) => {
                  const checked = selectedDocIds.includes(doc.id);
                  return (
                    <div
                      key={doc.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition ${
                        checked
                          ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
                          : 'border-white/[0.09] bg-white/[0.04] hover:border-white/20 hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDocSelection(doc.id)}
                          className="h-4 w-4 rounded border-zinc-300 accent-emerald-600"
                          title="勾选可限定仅检索指定文档；全不选则检索全部"
                        />
                        <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-white">{doc.title}</span>
                            <span className="rounded bg-white/[0.09] px-1.5 py-0.5 text-[10px] text-white/60">
                              {doc.chunkCount} 片段
                            </span>
                            {doc.status !== 'ready' && (
                              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-600 dark:text-rose-400">
                                {doc.errorMessage || doc.status}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-white/55">
                            {doc.filename} · {(doc.charCount / 1000).toFixed(1)}k 字符 · {doc.category}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDoc(doc.id)}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                        title="删除文档与向量"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'search' && (
            <div className="space-y-4">
              <form onSubmit={(e) => void handleTestSearch(e)} className="flex flex-wrap gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="输入自然语言问题或关键词，测试混合向量检索召回效果…"
                  className="min-w-[220px] flex-1 rounded-xl border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-emerald-400/60"
                />
                <select
                  value={searchMode}
                  onChange={(e) => setSearchMode(e.target.value as 'hybrid' | 'vector' | 'keyword')}
                  className="rounded-xl border border-white/[0.1] bg-white/[0.06] px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="hybrid">混合 RRF (向量+BM25)</option>
                  <option value="vector">纯语义向量</option>
                  <option value="keyword">纯关键词 BM25</option>
                </select>
                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  检索
                </button>
              </form>
              {searchMeta && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/55">
                  <span>命中 {hits.length} 条片段</span>
                  <span>·</span>
                  <span>耗时 {searchMeta.queryMs ?? 0} ms</span>
                  <span>·</span>
                  <span>引擎 {searchMeta.engine || 'local-semantic-384'}</span>
                </div>
              )}
              <div className="space-y-2.5">
                {hits.map((h, i) => (
                  <div
                    key={h.id}
                    className="rounded-xl border border-white/[0.09] bg-white/[0.04] p-3.5"
                  >
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        [{i + 1}] {h.citation}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[10px] text-white/55">
                        <span>综合 {h.score.toFixed(2)}</span>
                        {typeof h.vectorScore === 'number' && <span>向量 {h.vectorScore.toFixed(2)}</span>}
                        {typeof h.bm25Score === 'number' && <span>BM25 {h.bm25Score.toFixed(2)}</span>}
                      </div>
                    </div>
                    <p className="line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed text-white/80">
                      {h.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'paste' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  placeholder="文档标题（如：CAIE 9702 波动笔记）"
                  className="rounded-xl border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-emerald-400/60"
                />
                <input
                  value={pasteCategory}
                  onChange={(e) => setPasteCategory(e.target.value)}
                  placeholder="分类标签"
                  className="rounded-xl border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-emerald-400/60"
                />
              </div>
              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                rows={9}
                placeholder="在此粘贴任意 Markdown、错题整理、论文段落或代码规范，保存后将自动切片并生成本地语义向量…"
                className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] p-3.5 text-sm leading-relaxed text-white placeholder:text-white/40 outline-none focus:border-emerald-400/60"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={uploading || !pasteText.trim()}
                  onClick={() => void handlePasteImport()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  保存并生成向量索引
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Custom Prompt & Persona Preset Market Modal ("Explore GPTs")
// ============================================================================

const AVATAR_PRESETS = ['✨', '⚛️', '📐', '💻', '🎯', '🎓', '🛠️', '🏛️', '🎨', '🌐', '📋', '🎙️', '🧠', '🚀', '📚', '🔬'];
const CATEGORY_PRESETS = ['学科备考', '编程开发', '学术科研', '语言考试', '思维训练', '设计创意', '语言写作', '效率办公', '自定义'];

export function PersonaMarketModal({
  open,
  onClose,
  personas,
  activePersonaId,
  onSelectPersona,
  onRefreshPersonas,
}: {
  open: boolean;
  onClose: () => void;
  personas: AiPersonaItem[];
  activePersonaId: string | null;
  onSelectPersona: (persona: AiPersonaItem | null) => void;
  onRefreshPersonas: (next?: AiPersonaItem[]) => Promise<void> | void;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('全部');
  const [editing, setEditing] = useState<AiPersonaItem | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  // Form state
  const [formName, setFormName] = useState('');
  const [formAvatar, setFormAvatar] = useState('✨');
  const [formCategory, setFormCategory] = useState('自定义');
  const [formTagline, setFormTagline] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formStarters, setFormStarters] = useState('');
  const [formTemp, setFormTemp] = useState<string>('0.5');

  const openEditor = (target: AiPersonaItem | 'new') => {
    setErrMsg('');
    setEditing(target);
    if (target === 'new') {
      setFormName('');
      setFormAvatar('✨');
      setFormCategory('自定义');
      setFormTagline('');
      setFormPrompt('');
      setFormStarters('');
      setFormTemp('0.5');
    } else {
      setFormName(target.name);
      setFormAvatar(target.avatar || '✨');
      setFormCategory(target.category || '自定义');
      setFormTagline(target.tagline || '');
      setFormPrompt(target.systemPrompt || '');
      setFormStarters((target.starters || []).join('\n'));
      setFormTemp(target.temperature !== null && target.temperature !== undefined ? String(target.temperature) : '0.5');
    }
  };

  const handleSave = async () => {
    if (!formName.trim() || !formPrompt.trim()) {
      setErrMsg('请填写角色名称和 System Prompt');
      return;
    }
    setSaving(true);
    setErrMsg('');
    try {
      const starters = formStarters
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4);
      const payload = {
        action: editing === 'new' ? 'create' : 'update',
        id: editing && editing !== 'new' ? editing.id : undefined,
        name: formName.trim(),
        avatar: formAvatar.trim() || '✨',
        category: formCategory.trim() || '自定义',
        tagline: formTagline.trim(),
        systemPrompt: formPrompt.trim(),
        starters,
        temperature: formTemp === '' ? null : Number(formTemp),
      };
      const res = await fetch('/__desktop/v1/ai-personas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data?.ok) {
        setErrMsg(data?.error || '保存失败');
        return;
      }
      await onRefreshPersonas(data.result?.personas);
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (action: 'toggle-pin' | 'duplicate' | 'delete', id: string) => {
    const res = await fetch('/__desktop/v1/ai-personas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id }),
    });
    const data = await res.json();
    if (data?.ok) {
      await onRefreshPersonas(data.result?.personas);
      if (action === 'delete' && activePersonaId === id) {
        onSelectPersona(null);
      }
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>(['全部', '已置顶']);
    personas.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [personas]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return personas.filter((p) => {
      if (category === '已置顶' && !p.pinned) return false;
      if (category !== '全部' && category !== '已置顶' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.tagline.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.systemPrompt.toLowerCase().includes(q)
      );
    });
  }, [personas, category, search]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md" onClick={onClose}>
      <div
        className="jy-glass-modal jy-modal-in flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[26px] text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200/80 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-white">
                {editing ? (editing === 'new' ? '创建自定义角色 (Custom GPT)' : `编辑角色 · ${editing.name}`) : '角色预设市场 · Explore GPTs'}
              </h2>
              <p className="text-[11px] text-white/55">
                内置 12 套高频专业角色 + 无限自定义 Prompt / 开场问题 / 温度参数，本地 SQLite 持久保存
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!editing ? (
              <>
                {activePersonaId && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPersona(null);
                      onClose();
                    }}
                    className="rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1.5 text-xs text-white/75 hover:bg-white/[0.12] hover:text-white"
                  >
                    恢复默认助手
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEditor('new')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-sm hover:bg-white/90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  创建角色
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-xs text-white/75 hover:bg-white/[0.12] hover:text-white"
              >
                返回市场
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {editing ? (
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {errMsg && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-600 dark:text-rose-300">
                {errMsg}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-zinc-500">图标</span>
              {AVATAR_PRESETS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setFormAvatar(emoji)}
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border text-base transition ${
                    formAvatar === emoji
                      ? 'border-violet-500 bg-violet-500/15'
                      : 'border-white/[0.1] bg-white/[0.05] hover:bg-white/[0.12]'
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">角色名称 *</label>
                <input
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="例如：CAIE 化学 9701 实验分析导师"
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-violet-400/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">分类</label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-violet-400/60"
                >
                  {CATEGORY_PRESETS.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">一句话简介</label>
              <input
                value={formTagline}
                onChange={(e) => setFormTagline(e.target.value)}
                placeholder="简述这个角色擅长解决什么问题"
                className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-sm text-white placeholder:text-white/40 outline-none focus:border-violet-400/60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">System Prompt（核心指令）*</label>
              <textarea
                value={formPrompt}
                onChange={(e) => setFormPrompt(e.target.value)}
                rows={5}
                placeholder="详细设定 AI 的身份、思考框架、输出格式、语气与禁忌…"
                className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] p-3.5 text-sm leading-relaxed text-white placeholder:text-white/40 outline-none focus:border-violet-400/60"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  快捷开场提示词（每行一条，最多 4 条）
                </label>
                <textarea
                  value={formStarters}
                  onChange={(e) => setFormStarters(e.target.value)}
                  rows={3}
                  placeholder={'帮我分析这道题的得分点\n总结核心公式对比表'}
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] p-3 text-xs leading-relaxed text-white placeholder:text-white/40 outline-none focus:border-violet-400/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  推荐温度 ({formTemp})
                </label>
                <input
                  type="range"
                  min={0}
                  max={1.4}
                  step={0.05}
                  value={Number(formTemp) || 0.5}
                  onChange={(e) => setFormTemp(e.target.value)}
                  className="mt-2 w-full accent-violet-600"
                />
                <p className="mt-1 text-[11px] text-zinc-500">低温度更严谨（数理/代码），高温度更有创意（写作/头脑风暴）</p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-full border border-white/[0.1] bg-white/[0.06] px-4 py-2 text-xs font-medium text-white/75 hover:bg-white/[0.12] hover:text-white"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                保存角色预设
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Search & Category Bar */}
            <div className="space-y-2.5 border-b border-white/[0.08] bg-white/[0.03] px-5 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索角色名称、学科、Prompt 关键词…"
                  className="w-full rounded-xl border border-white/[0.1] bg-white/[0.06] py-2 pl-9 pr-3 text-sm text-white placeholder:text-white/40 outline-none focus:border-violet-400/60"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      category === cat
                        ? 'bg-white text-zinc-950 font-semibold shadow-sm'
                        : 'bg-white/[0.07] text-white/70 hover:bg-white/[0.14] hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Grid */}
            <div className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {filtered.map((p) => {
                  const isActive = activePersonaId === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`group flex flex-col justify-between rounded-2xl border p-4 transition ${
                        isActive
                          ? 'border-violet-500/60 bg-violet-500/[0.06] shadow-sm'
                          : 'border-white/[0.09] bg-white/[0.04] hover:border-white/20 hover:bg-white/[0.07]'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.09] text-xl">
                              {p.avatar || '✨'}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <h3 className="truncate text-sm font-semibold text-white">{p.name}</h3>
                                {isActive && (
                                  <span className="rounded-full bg-violet-600 px-1.5 py-0.5 text-[10px] font-medium text-white">使用中</span>
                                )}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-white/55">
                                <span>{p.category}</span>
                                <span>·</span>
                                <span>{p.isBuiltin ? '官方精选' : '自定义'}</span>
                                {p.usageCount > 0 && (
                                  <>
                                    <span>·</span>
                                    <span>已用 {p.usageCount} 次</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => void handleAction('toggle-pin', p.id)}
                              className={`rounded-lg p-1.5 transition ${
                                p.pinned ? 'text-amber-500' : 'text-white/50 hover:bg-white/10 hover:text-white'
                              }`}
                              title={p.pinned ? '取消置顶' : '置顶角色'}
                            >
                              <Pin className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleAction('duplicate', p.id)}
                              className="rounded-lg p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                              title="复制为自定义角色"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditor(p)}
                              className="rounded-lg p-1.5 text-white/55 hover:bg-white/10 hover:text-white"
                              title="编辑提示词"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            {!p.isBuiltin && (
                              <button
                                type="button"
                                onClick={() => void handleAction('delete', p.id)}
                                className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                                title="删除角色"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                          {p.tagline || p.systemPrompt}
                        </p>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between border-t border-zinc-100 pt-2.5 dark:border-white/8">
                        <span className="text-[10px] text-zinc-400">
                          {p.starters.length > 0 ? `${p.starters.length} 条开场示例` : '即点即用'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectPersona(p);
                            void fetch('/__desktop/v1/ai-personas', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'use', id: p.id }),
                            }).catch(() => {});
                            onClose();
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                            isActive
                              ? 'bg-violet-600 text-white'
                              : 'bg-white/[0.09] text-white hover:bg-white hover:text-zinc-950'
                          }`}
                        >
                          {isActive ? <Check className="h-3.5 w-3.5" /> : null}
                          {isActive ? '当前已启用' : '使用此角色'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {filtered.length === 0 && (
                <div className="py-12 text-center text-xs text-zinc-400">没有找到匹配的角色预设，点击右上角「创建角色」定制你的专属 GPT。</div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 3. ChatGPT-Style Real-Time Voice Live Fullscreen Modal
// ============================================================================

const VOICE_OPTIONS = [
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔女声' },
  { id: 'zh-CN-YunxiNeural', label: '云希 · 阳光男声' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 活泼女声' },
  { id: 'zh-CN-YunjianNeural', label: '云健 · 沉稳男声' },
  { id: 'en-US-AvaMultilingualNeural', label: 'Ava · 多语种自然' },
  { id: 'en-US-AndrewMultilingualNeural', label: 'Andrew · 多语种男声' },
];

export function VoiceLiveModal({
  open,
  phase,
  recording,
  elapsedSec,
  analyserNode,
  activeModelLabel,
  activePersonaName,
  latestUserText,
  latestAssistantText,
  ttsVoice,
  onChangeTtsVoice,
  onSendNow,
  onInterruptSpeak,
  onClose,
}: {
  open: boolean;
  phase: 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking';
  recording: boolean;
  elapsedSec: number;
  analyserNode: AnalyserNode | null;
  activeModelLabel: string;
  activePersonaName?: string;
  latestUserText: string;
  latestAssistantText: string;
  ttsVoice: string;
  onChangeTtsVoice: (voiceId: string) => void;
  onSendNow: () => void;
  onInterruptSpeak: () => void;
  onClose: () => void;
}) {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    const data = analyserNode ? new Uint8Array(analyserNode.frequencyBinCount) : null;
    const tick = () => {
      if (analyserNode && data && phase === 'listening') {
        analyserNode.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setLevel((prev) => prev * 0.72 + Math.min(1, rms * 5.2) * 0.28);
      } else if (phase === 'speaking') {
        const t = performance.now() / 220;
        setLevel(0.28 + Math.abs(Math.sin(t)) * 0.32 + Math.abs(Math.cos(t * 1.7)) * 0.16);
      } else if (phase === 'thinking' || phase === 'transcribing') {
        const t = performance.now() / 420;
        setLevel(0.18 + Math.abs(Math.sin(t)) * 0.18);
      } else {
        setLevel(0.06);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open, analyserNode, phase]);

  if (!open) return null;

  const phaseMeta = {
    idle: { label: '语音实时通话就绪', sub: '点击麦克风或直接开口说话', ring: 'from-sky-400 via-indigo-500 to-violet-500' },
    listening: {
      label: `正在聆听${elapsedSec > 0 ? ` · ${elapsedSec}s` : ''}`,
      sub: '说完自动静默检测发送，或点击下方立即发送',
      ring: 'from-emerald-400 via-cyan-400 to-sky-500',
    },
    transcribing: { label: '本地 Whisper 语音识别中…', sub: '离线隐私转写，不上传第三方录音', ring: 'from-amber-400 via-orange-400 to-rose-400' },
    thinking: { label: 'AI 正在思考回复…', sub: activeModelLabel, ring: 'from-violet-400 via-indigo-400 to-blue-500' },
    speaking: { label: '正在语音播报', sub: '点击「打断」可随时插话继续聊', ring: 'from-cyan-400 via-blue-500 to-indigo-500' },
  }[phase];

  const orbScale = 1 + level * 0.28;

  return (
    <div className="fixed inset-0 z-[105] flex flex-col justify-between bg-[#070b14]/95 p-6 text-white backdrop-blur-2xl">
      {/* Top Bar */}
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />
          <span className="text-sm font-semibold tracking-tight">语音实时对话 · Live</span>
          <span className="rounded-full border border-white/15 bg-white/8 px-2.5 py-0.5 text-[11px] text-white/80">
            {activePersonaName || activeModelLabel}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 py-1">
            <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
            <select
              value={ttsVoice}
              onChange={(e) => onChangeTtsVoice(e.target.value)}
              className="bg-transparent text-xs text-white/90 outline-none"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id} className="bg-[#111827] text-white">
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/15 bg-white/8 p-2 text-white/75 transition hover:bg-white/15 hover:text-white"
            title="退出语音实时通话"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Center Audio-Reactive Orb */}
      <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-center gap-7">
        <div className="relative flex h-56 w-56 items-center justify-center">
          {/* Outer diffused glow */}
          <div
            className={`absolute inset-0 rounded-full bg-gradient-to-tr ${phaseMeta.ring} opacity-35 blur-3xl transition-transform duration-100`}
            style={{ transform: `scale(${orbScale * 1.18})` }}
          />
          {/* Mid ripple ring */}
          <div
            className={`absolute h-44 w-44 rounded-full border border-white/20 bg-gradient-to-br ${phaseMeta.ring} opacity-25 transition-transform duration-100`}
            style={{ transform: `scale(${orbScale * 1.06})` }}
          />
          {/* Core liquid orb */}
          <div
            className={`relative flex h-36 w-36 items-center justify-center rounded-full bg-gradient-to-br ${phaseMeta.ring} shadow-[0_0_60px_rgba(56,189,248,0.45)] transition-transform duration-75`}
            style={{ transform: `scale(${orbScale})` }}
          >
            <div className="h-28 w-28 rounded-full bg-white/15 backdrop-blur-md" />
          </div>
        </div>

        <div className="text-center">
          <p className="text-lg font-semibold tracking-tight text-white">{phaseMeta.label}</p>
          <p className="mt-1 text-xs text-white/60">{phaseMeta.sub}</p>
        </div>

        {/* Live Subtitle Card */}
        {(latestUserText || latestAssistantText) && (
          <div className="max-h-40 w-full space-y-2 overflow-y-auto rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-3 text-xs leading-relaxed backdrop-blur-md">
            {latestUserText && (
              <p className="text-white/70">
                <span className="mr-1.5 font-semibold text-emerald-300">你：</span>
                {latestUserText}
              </p>
            )}
            {latestAssistantText && (
              <p className="text-white/95">
                <span className="mr-1.5 font-semibold text-sky-300">AI：</span>
                {latestAssistantText}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="mx-auto flex items-center justify-center gap-4 pb-2">
        {phase === 'speaking' ? (
          <button
            type="button"
            onClick={onInterruptSpeak}
            className="inline-flex h-13 items-center gap-2 rounded-full border border-white/20 bg-white/12 px-5 text-sm font-medium text-white transition hover:bg-white/20"
          >
            <VolumeX className="h-4.5 w-4.5" />
            打断并继续说
          </button>
        ) : (
          <button
            type="button"
            onClick={onSendNow}
            disabled={!recording}
            className={`inline-flex h-13 items-center gap-2 rounded-full px-5 text-sm font-medium transition ${
              recording
                ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 hover:bg-emerald-400'
                : 'border border-white/15 bg-white/8 text-white/50'
            }`}
          >
            {recording ? <Mic className="h-4.5 w-4.5" /> : <MicOff className="h-4.5 w-4.5" />}
            {recording ? '说完立即发送' : '等待麦克风…'}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-13 items-center gap-2 rounded-full bg-rose-600 px-6 text-sm font-medium text-white shadow-lg shadow-rose-600/30 transition hover:bg-rose-500"
        >
          <PhoneOff className="h-4.5 w-4.5" />
          结束通话
        </button>
      </div>
    </div>
  );
}
