'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readAiStream } from '@/lib/ai-stream';
import { parseAiJson } from '@/lib/ai-json';
import { useLanguage } from '@/components/language-provider';
import DesktopMarkdownRenderer from './desktop-markdown-renderer';

export interface AiMemoryItem {
  id: string;
  content: string;
  category: 'study' | 'preference' | 'project' | 'fact';
  pinned: boolean;
  enabled: boolean;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArenaModelOption {
  key: string;
  modelSpec: string;
  displayName: string;
  sourceLabel?: string;
}

const CATEGORY_META: Record<AiMemoryItem['category'], { zh: string; en: string; cls: string }> = {
  study: { zh: '学习与薄弱点', en: 'Study', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
  preference: { zh: '风格偏好', en: 'Preference', cls: 'bg-violet-500/15 text-violet-400 border-violet-500/30' },
  project: { zh: '项目与目标', en: 'Project', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  fact: { zh: '个人背景', en: 'Fact', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
};

export function AiMemoryModal({
  open,
  onClose,
  memoryEnabled,
  onToggleMemoryEnabled,
  memories,
  onMemoriesChanged,
  selectedModelSpec,
  conversationMessages,
}: {
  open: boolean;
  onClose: () => void;
  memoryEnabled: boolean;
  onToggleMemoryEnabled: (next: boolean) => void;
  memories: AiMemoryItem[];
  onMemoriesChanged: (next: AiMemoryItem[]) => void;
  selectedModelSpec: string;
  conversationMessages: Array<{ role: string; content: string }>;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState<'all' | AiMemoryItem['category']>('all');
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<AiMemoryItem['category']>('study');
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [notice, setNotice] = useState('');

  const callMemoryApi = useCallback(async (payload: Record<string, unknown>) => {
    const res = await fetch('/__desktop/v1/ai-memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error || '长期记忆操作失败');
    if (Array.isArray(j?.result?.memories)) {
      onMemoriesChanged(j.result.memories as AiMemoryItem[]);
    }
    return j.result;
  }, [onMemoriesChanged]);

  const handleAdd = async () => {
    if (!newContent.trim()) return;
    setBusy(true);
    setNotice('');
    try {
      await callMemoryApi({ action: 'add', content: newContent.trim(), category: newCategory, source: 'manual' });
      setNewContent('');
      setNotice(isEn ? 'Saved to persistent memory.' : '已写入跨对话长期记忆。');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const handleExtractFromChat = async () => {
    if (!selectedModelSpec) {
      setNotice(isEn ? 'Select a local or cloud model first.' : '请先在工作台顶部选择一个可用模型。');
      return;
    }
    if (!conversationMessages || conversationMessages.length < 2) {
      setNotice(isEn ? 'Current conversation is too short to extract memories.' : '当前对话内容较少，至少需要一轮问答后才能提炼长期记忆。');
      return;
    }
    setExtracting(true);
    setNotice('');
    try {
      const transcript = conversationMessages
        .slice(-12)
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content || '').slice(0, 600)}`)
        .join('\n\n');
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModelSpec,
          stream: false,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content:
                'Extract 1 to 5 concise, enduring facts, study preferences, weak topics, or ongoing project goals about the user from the conversation. Return ONLY a JSON array like [{"content":"...","category":"study|preference|project|fact"}]. If nothing enduring is found, return [].',
            },
            { role: 'user', content: transcript },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || '模型提炼失败');
      const raw = String(j?.result?.content || j?.content || j?.choices?.[0]?.message?.content || '').trim();
      let parsed: unknown = [];
      if (raw) {
        try {
          const decoded = parseAiJson(raw);
          parsed = Array.isArray(decoded)
            ? decoded
            : (decoded && typeof decoded === 'object' && Array.isArray((decoded as { items?: unknown }).items)
              ? (decoded as { items: unknown[] }).items
              : []);
        } catch {
          parsed = [];
        }
      }
      if (!Array.isArray(parsed) || parsed.length === 0) {
        setNotice(isEn ? 'No new enduring facts detected in this chat.' : '未在当前对话中发现需要长期记忆的新事实。');
      } else {
        const out = await callMemoryApi({ action: 'bulk-add', items: parsed, source: 'extracted' });
        const count = Array.isArray(out?.added) ? out.added.length : parsed.length;
        setNotice(isEn ? `Extracted & saved ${count} memory item(s).` : `已从当前对话提炼并保存 ${count} 条长期记忆。`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '提炼失败');
    } finally {
      setExtracting(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (filterCat !== 'all' && m.category !== filterCat) return false;
      if (!q) return true;
      return m.content.toLowerCase().includes(q);
    });
  }, [memories, search, filterCat]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--foreground)]">
              🧠 {isEn ? 'Persistent Cross-Chat AI Memory' : '跨对话长期记忆库'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              {isEn
                ? 'Stored locally in SQLite. Automatically injected across conversations and accessible to Agent tools.'
                : '存储在本地 SQLite，开启后自动注入每次新对话，Agent 也可主动调用 remember_fact / recall_memories。'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleMemoryEnabled(!memoryEnabled)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                memoryEnabled
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-400'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
              }`}
            >
              {memoryEnabled ? (isEn ? 'Auto-Inject: ON' : '自动注入 · 开') : (isEn ? 'Auto-Inject: OFF' : '自动注入 · 关')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--card-border)] px-2.5 py-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {isEn ? 'Close' : '关闭'}
            </button>
          </div>
        </div>

        <div className="space-y-3 border-b border-[var(--card-border)] bg-[var(--background)] px-5 py-3.5">
          <div className="flex flex-wrap gap-2">
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as AiMemoryItem['category'])}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-2 text-xs text-[var(--foreground)] outline-none"
            >
              <option value="study">{isEn ? 'Study' : '学习与薄弱点'}</option>
              <option value="preference">{isEn ? 'Preference' : '风格偏好'}</option>
              <option value="project">{isEn ? 'Project' : '项目与目标'}</option>
              <option value="fact">{isEn ? 'Fact' : '个人背景'}</option>
            </select>
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleAdd(); }}
              placeholder={isEn ? 'e.g. Prefer step-by-step derivations with CAIE 9709 mark scheme wording…' : '例如：备考 CAIE A-Level 数学 9709，讲解微积分时优先给得分点步骤…'}
              className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[#4285F4]/60"
            />
            <button
              type="button"
              disabled={busy || !newContent.trim()}
              onClick={() => void handleAdd()}
              className="rounded-xl bg-[var(--foreground)] px-3.5 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
            >
              {isEn ? 'Add' : '添加记忆'}
            </button>
            <button
              type="button"
              disabled={extracting}
              onClick={() => void handleExtractFromChat()}
              className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-400 hover:bg-indigo-500/20 disabled:opacity-45"
              title={isEn ? 'Use active LLM to extract enduring facts from current conversation' : '调用当前模型自动从本轮对话提炼长期记忆'}
            >
              {extracting ? (isEn ? 'Extracting…' : '提炼中…') : (isEn ? '✨ Extract from Chat' : '✨ 从当前对话提炼')}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'study', 'preference', 'project', 'fact'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilterCat(cat)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    filterCat === cat
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {cat === 'all' ? (isEn ? `All (${memories.length})` : `全部 (${memories.length})`) : (isEn ? CATEGORY_META[cat].en : CATEGORY_META[cat].zh)}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isEn ? 'Search memories…' : '搜索记忆内容…'}
              className="w-44 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-xs text-[var(--foreground)] outline-none"
            />
          </div>

          {notice && (
            <div className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--foreground)]">
              {notice}
            </div>
          )}
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--card-border)] py-10 text-center text-xs text-[var(--muted-foreground)]">
              {isEn
                ? 'No saved memories yet. Add one above or click "Extract from Chat".'
                : '暂无长期记忆。可在上方手动添加，或点击「✨ 从当前对话提炼」自动沉淀。'}
            </div>
          ) : (
            filtered.map((item) => {
              const meta = CATEGORY_META[item.category] || CATEGORY_META.fact;
              return (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3 transition-opacity ${
                    item.enabled
                      ? 'border-[var(--card-border)] bg-[var(--background)]'
                      : 'border-[var(--card-border)]/50 bg-[var(--background)] opacity-60'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${meta.cls}`}>
                        {isEn ? meta.en : meta.zh}
                      </span>
                      {item.pinned && (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400">
                          📌 {isEn ? 'Pinned' : '置顶'}
                        </span>
                      )}
                      <span className="text-[10px] text-[var(--muted-foreground)]">
                        {item.source === 'agent' ? 'Agent' : item.source === 'extracted' ? (isEn ? 'Auto-Extracted' : '对话提炼') : (isEn ? 'Manual' : '手动')}
                      </span>
                    </div>
                    <p className="text-xs leading-5 text-[var(--foreground)]">{item.content}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void callMemoryApi({ action: 'pin', id: item.id, pinned: !item.pinned })}
                      className="rounded-lg border border-[var(--card-border)] px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-amber-400"
                      title={isEn ? 'Pin/Unpin' : '置顶/取消置顶'}
                    >
                      {item.pinned ? '📌' : '置顶'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void callMemoryApi({ action: 'toggle', id: item.id, enabled: !item.enabled })}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                        item.enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-[var(--card)] text-[var(--muted-foreground)]'
                      }`}
                    >
                      {item.enabled ? (isEn ? 'On' : '启用') : (isEn ? 'Off' : '停用')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void callMemoryApi({ action: 'delete', id: item.id })}
                      className="rounded-lg px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-rose-400"
                    >
                      {isEn ? 'Del' : '删除'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

interface ArenaRunCard {
  modelKey: string;
  modelSpec: string;
  displayName: string;
  status: 'idle' | 'streaming' | 'done' | 'error';
  content: string;
  reasoning: string;
  elapsedMs: number;
  charsPerSec: number;
  error?: string;
}

export function MultiModelArenaModal({
  open,
  onClose,
  availableModels,
  defaultPrompt = '',
  systemPrompt = '',
  onAdoptWinner,
}: {
  open: boolean;
  onClose: () => void;
  availableModels: ArenaModelOption[];
  defaultPrompt?: string;
  systemPrompt?: string;
  onAdoptWinner: (prompt: string, content: string, modelName: string, reasoning?: string) => void;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [prompt, setPrompt] = useState('');
  const [runs, setRuns] = useState<ArenaRunCard[]>([]);
  const [running, setRunning] = useState(false);
  const controllersRef = useRef<AbortController[]>([]);

  useEffect(() => {
    if (!open) return;
    if (defaultPrompt && !prompt) setPrompt(defaultPrompt);
    setSelectedKeys((prev) => {
      const valid = prev.filter((k) => availableModels.some((m) => m.key === k));
      if (valid.length >= 2) return valid;
      return availableModels.slice(0, Math.min(3, availableModels.length)).map((m) => m.key);
    });
  }, [open, availableModels, defaultPrompt, prompt]);

  const stopAll = useCallback(() => {
    for (const c of controllersRef.current) {
      try { c.abort(); } catch {}
    }
    controllersRef.current = [];
    setRunning(false);
  }, []);

  useEffect(() => () => stopAll(), [stopAll]);

  const toggleModelKey = (key: string) => {
    setSelectedKeys((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      if (prev.length >= 3) return [...prev.slice(1), key];
      return [...prev, key];
    });
  };

  const handleRunArena = async () => {
    const q = prompt.trim();
    if (!q || selectedKeys.length === 0) return;
    stopAll();

    const targets = selectedKeys
      .map((k) => availableModels.find((m) => m.key === k))
      .filter((m): m is ArenaModelOption => Boolean(m));
    if (targets.length === 0) return;

    setRunning(true);
    setRuns(
      targets.map((m) => ({
        modelKey: m.key,
        modelSpec: m.modelSpec,
        displayName: m.displayName,
        status: 'streaming',
        content: '',
        reasoning: '',
        elapsedMs: 0,
        charsPerSec: 0,
      })),
    );

    const controllers = targets.map(() => new AbortController());
    controllersRef.current = controllers;

    await Promise.all(
      targets.map(async (m, idx) => {
        const started = Date.now();
        try {
          const res = await fetch('/__desktop/v1/local-ai/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controllers[idx].signal,
            body: JSON.stringify({
              model: m.modelSpec,
              stream: true,
              temperature: 0.4,
              messages: [
                ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
                { role: 'user', content: q },
              ],
            }),
          });
          if (!res.ok) {
            const errJson = await res.json().catch(() => ({}));
            throw new Error(errJson?.error || `HTTP ${res.status}`);
          }
          let accContent = '';
          let accReasoning = '';
          await readAiStream(res, (snapshot) => {
            if (typeof snapshot.content === 'string') accContent = snapshot.content;
            if (typeof snapshot.reasoning === 'string') accReasoning = snapshot.reasoning;
            const elapsedMs = Date.now() - started;
            const charsPerSec = elapsedMs > 200 ? Math.round((accContent.length / elapsedMs) * 1000) : 0;
            setRuns((prev) =>
              prev.map((card) =>
                card.modelKey === m.key
                  ? { ...card, content: accContent, reasoning: accReasoning, elapsedMs, charsPerSec }
                  : card,
              ),
            );
          });
          const elapsedMs = Date.now() - started;
          const charsPerSec = elapsedMs > 200 ? Math.round((accContent.length / elapsedMs) * 1000) : 0;
          setRuns((prev) =>
            prev.map((card) =>
              card.modelKey === m.key
                ? { ...card, status: 'done', content: accContent, reasoning: accReasoning, elapsedMs, charsPerSec }
                : card,
            ),
          );
        } catch (err) {
          const isAbort = err instanceof Error && err.name === 'AbortError';
          setRuns((prev) =>
            prev.map((card) =>
              card.modelKey === m.key
                ? {
                    ...card,
                    status: isAbort ? 'done' : 'error',
                    elapsedMs: Date.now() - started,
                    error: isAbort ? undefined : (err instanceof Error ? err.message : '请求失败'),
                  }
                : card,
            ),
          );
        }
      }),
    );

    setRunning(false);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-[var(--foreground)]">
              ⚔️ {isEn ? 'Multi-Model Arena (Side-by-Side Compare)' : '多模型同台竞技对比（Arena）'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              {isEn
                ? 'Stream up to 3 local/cloud models simultaneously, compare speed & quality, and adopt the best answer into your chat.'
                : '一次提问同时并发流式对比最多 3 个本地/云端模型，实时查看耗时与吞吐，一键采纳最佳回答到当前对话。'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { stopAll(); onClose(); }}
            className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            {isEn ? 'Close' : '关闭'}
          </button>
        </div>

        <div className="space-y-3 border-b border-[var(--card-border)] bg-[var(--background)] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold text-[var(--muted-foreground)]">
              {isEn ? `Select Models (${selectedKeys.length}/3):` : `选择对比模型 (${selectedKeys.length}/3)：`}
            </span>
            {availableModels.length === 0 ? (
              <span className="text-xs text-amber-400">
                {isEn ? 'No online local or cloud models available.' : '暂未检测到在线本地模型或已配置的云端模型。'}
              </span>
            ) : (
              availableModels.slice(0, 12).map((m) => {
                const picked = selectedKeys.includes(m.key);
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => toggleModelKey(m.key)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      picked
                        ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-300'
                        : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {picked ? '✓ ' : ''}{m.displayName}
                  </button>
                );
              })
            )}
          </div>

          <div className="flex gap-2">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void handleRunArena();
                }
              }}
              rows={2}
              placeholder={isEn ? 'Enter a prompt to compare models side-by-side (⌘+Enter to run)…' : '输入一个问题，让多个模型同时作答对比（⌘+Enter 发送）…'}
              className="min-w-0 flex-1 resize-none rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-indigo-500/60"
            />
            {running ? (
              <button
                type="button"
                onClick={stopAll}
                className="shrink-0 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white"
              >
                {isEn ? 'Stop All' : '全部停止'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!prompt.trim() || selectedKeys.length === 0}
                onClick={() => void handleRunArena()}
                className="shrink-0 rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
              >
                {isEn ? 'Compare Now' : '开始并发对比'}
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {runs.length === 0 ? (
            <div className="grid h-full place-items-center rounded-xl border border-dashed border-[var(--card-border)] text-center text-xs text-[var(--muted-foreground)]">
              <div className="space-y-1.5">
                <div className="text-2xl">⚔️</div>
                <div>{isEn ? 'Pick 2–3 models above and submit a prompt to benchmark them side-by-side.' : '在上方勾选 2–3 个模型并输入问题，即可实时同台流式对比回答质量与速度。'}</div>
              </div>
            </div>
          ) : (
            <div className={`grid h-full gap-4 ${runs.length === 1 ? 'grid-cols-1' : runs.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
              {runs.map((card) => (
                <div key={card.modelKey} className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--background)]">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--foreground)]">{card.displayName}</div>
                      <div className="text-[10px] text-[var(--muted-foreground)]">
                        {card.status === 'streaming' ? (isEn ? 'Streaming…' : '流式生成中…') : card.status === 'error' ? (isEn ? 'Error' : '失败') : (isEn ? 'Done' : '完成')}
                        {card.elapsedMs > 0 ? ` · ${(card.elapsedMs / 1000).toFixed(1)}s` : ''}
                        {card.charsPerSec > 0 ? ` · ${card.charsPerSec} 字/秒` : ''}
                      </div>
                    </div>
                    {card.content && card.status !== 'streaming' && (
                      <button
                        type="button"
                        onClick={() => {
                          onAdoptWinner(prompt.trim(), card.content, card.displayName, card.reasoning || undefined);
                          onClose();
                        }}
                        className="shrink-0 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/25"
                      >
                        {isEn ? 'Adopt' : '采纳到对话'}
                      </button>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto p-3.5 text-xs">
                    {card.error ? (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-400">{card.error}</div>
                    ) : (
                      <>
                        {card.reasoning && (
                          <details className="mb-2 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-[11px] text-[var(--muted-foreground)]">
                            <summary className="cursor-pointer font-medium">{isEn ? 'Thinking process' : '思考过程'}</summary>
                            <div className="mt-1 whitespace-pre-wrap">{card.reasoning}</div>
                          </details>
                        )}
                        <DesktopMarkdownRenderer content={card.content} streaming={card.status === 'streaming'} />
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
