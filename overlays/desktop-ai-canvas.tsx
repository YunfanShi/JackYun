'use client';

import React, { useEffect, useMemo, useState } from 'react';
import DesktopMarkdownRenderer, { buildSafeHtmlPreviewSrcDoc } from './desktop-markdown-renderer';

export interface CanvasDocument {
  id: string;
  title: string;
  content: string;
  kind: 'markdown' | 'html' | 'svg' | 'code';
  language: string;
  versions: Array<{ content: string; label: string; ts: string }>;
  activeVersion: number;
}

export function extractCanvasFromMessage(raw: string, fallbackTitle = 'AI 画布文档'): CanvasDocument {
  const text = String(raw || '').trim();
  // Prefer fenced HTML / SVG / code blocks if a substantial one exists
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let bestBlock: { lang: string; code: string } | null = null;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(text)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    const code = (match[2] || '').trim();
    if (code.length >= 60 && (!bestBlock || code.length > bestBlock.code.length)) {
      bestBlock = { lang, code };
    }
  }

  let kind: CanvasDocument['kind'] = 'markdown';
  let language = 'markdown';
  let content = text;
  let title = fallbackTitle;

  if (bestBlock && (bestBlock.lang === 'html' || bestBlock.lang === 'htm' || /<!doctype html|<html[\s>]/i.test(bestBlock.code))) {
    kind = 'html';
    language = 'html';
    content = bestBlock.code;
    const titleMatch = bestBlock.code.match(/<title>([^<]{1,60})<\/title>/i);
    if (titleMatch?.[1]) title = titleMatch[1].trim();
  } else if (bestBlock && (bestBlock.lang === 'svg' || /^<svg[\s>]/i.test(bestBlock.code))) {
    kind = 'svg';
    language = 'svg';
    content = bestBlock.code;
    title = 'SVG 矢量图形';
  } else if (bestBlock && bestBlock.code.length > text.length * 0.45) {
    kind = 'code';
    language = bestBlock.lang || 'text';
    content = bestBlock.code;
    title = `${language.toUpperCase()} 代码画布`;
  } else {
    const headingMatch = text.match(/^#{1,3}\s+(.{2,48})/m);
    if (headingMatch?.[1]) title = headingMatch[1].replace(/[*`]/g, '').trim();
  }

  return {
    id: `canvas-${Date.now()}`,
    title,
    content,
    kind,
    language,
    versions: [{ content, label: 'v1 初始版本', ts: new Date().toISOString() }],
    activeVersion: 0,
  };
}

function getFileExtension(doc: CanvasDocument): string {
  if (doc.kind === 'html') return 'html';
  if (doc.kind === 'svg') return 'svg';
  if (doc.kind === 'markdown') return 'md';
  const map: Record<string, string> = {
    typescript: 'ts',
    ts: 'ts',
    tsx: 'tsx',
    javascript: 'js',
    js: 'js',
    jsx: 'jsx',
    python: 'py',
    py: 'py',
    css: 'css',
    json: 'json',
    sql: 'sql',
    cpp: 'cpp',
    c: 'c',
    java: 'java',
    rust: 'rs',
    go: 'go',
    bash: 'sh',
    sh: 'sh',
  };
  return map[doc.language.toLowerCase()] || 'txt';
}

export default function DesktopAiCanvas({
  doc,
  onChangeDoc,
  onClose,
  selectedModelSpec,
  isEn = false,
}: {
  doc: CanvasDocument | null;
  onChangeDoc: (next: CanvasDocument) => void;
  onClose: () => void;
  selectedModelSpec: string;
  isEn?: boolean;
}) {
  const [viewMode, setViewMode] = useState<'preview' | 'edit' | 'split'>('preview');
  const [copied, setCopied] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number; text: string } | null>(null);
  const [inlineCmdInput, setInlineCmdInput] = useState('');

  useEffect(() => {
    if (!doc) return;
    if (doc.kind === 'code') setViewMode('edit');
    else setViewMode('preview');
  }, [doc?.id]);

  const previewHtmlSrcDoc = useMemo(() => {
    if (!doc) return '';
    if (doc.kind === 'html' || doc.kind === 'svg') {
      return buildSafeHtmlPreviewSrcDoc(doc.content, doc.kind);
    }
    return '';
  }, [doc]);

  if (!doc) return null;

  const currentDoc = doc;

  const pushNewVersion = (newContent: string, label: string) => {
    const nextVersions = [
      ...currentDoc.versions.slice(0, currentDoc.activeVersion + 1),
      { content: newContent, label, ts: new Date().toISOString() },
    ];
    onChangeDoc({
      ...currentDoc,
      content: newContent,
      versions: nextVersions,
      activeVersion: nextVersions.length - 1,
    });
  };

  const runCanvasAiEdit = async (instruction: string, label: string) => {
    if (!selectedModelSpec || aiBusy || !instruction.trim()) return;
    setAiBusy(true);
    setAiError('');
    try {
      const sysPrompt =
        currentDoc.kind === 'markdown'
          ? 'You are a ChatGPT Canvas document editor. Apply the user instruction to the document and return ONLY the complete updated Markdown document without commentary or outer code fences.'
          : `You are a ChatGPT Canvas code/artifact editor (${currentDoc.language}). Apply the user instruction and return ONLY the complete updated ${currentDoc.language} source code without explanations or markdown code fences.`;
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModelSpec,
          stream: false,
          temperature: 0.35,
          max_tokens: 8192,
          messages: [
            { role: 'system', content: sysPrompt },
            {
              role: 'user',
              content: `Instruction: ${instruction}\n\nCurrent Canvas Content:\n${currentDoc.content}`,
            },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
      let nextContent = String(j?.result?.content || j?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim();
      // Strip accidental outer fences if model wrapped the code
      const fenced = nextContent.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)```$/);
      if (fenced?.[1]) nextContent = fenced[1].trim();
      if (!nextContent) throw new Error(isEn ? 'Model returned empty content' : '模型未返回有效内容');
      pushNewVersion(nextContent, label);
      setAiInstruction('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : (isEn ? 'Canvas edit failed' : '画布改写失败'));
    } finally {
      setAiBusy(false);
    }
  };

  const runSelectionAiRewrite = async () => {
    if (!selectedModelSpec || aiBusy || !selectionRange || !inlineCmdInput.trim()) return;
    setAiBusy(true);
    setAiError('');
    try {
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModelSpec,
          stream: false,
          temperature: 0.3,
          max_tokens: 4096,
          messages: [
            {
              role: 'system',
              content: `You are a precision Canvas partial-selection editor (${currentDoc.language}). Rewrite ONLY the selected excerpt according to the user's instruction. Return ONLY the replacement text without commentary or outer markdown fences.`,
            },
            {
              role: 'user',
              content: `Instruction: ${inlineCmdInput.trim()}\n\nSelected excerpt to rewrite:\n${selectionRange.text}`,
            },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
      let rewritten = String(j?.result?.content || j?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .trim();
      const fenced = rewritten.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)```$/);
      if (fenced?.[1]) rewritten = fenced[1].trim();
      if (!rewritten) throw new Error(isEn ? 'Empty rewrite result' : '局部改写未返回内容');
      const merged =
        currentDoc.content.slice(0, selectionRange.start) +
        rewritten +
        currentDoc.content.slice(selectionRange.end);
      pushNewVersion(merged, `⌘K ${inlineCmdInput.trim().slice(0, 16)}`);
      setSelectionRange(null);
      setInlineCmdInput('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : (isEn ? 'Partial rewrite failed' : '局部改写失败'));
    } finally {
      setAiBusy(false);
    }
  };

  const quickActions =
    currentDoc.kind === 'markdown'
      ? [
          { label: isEn ? 'Shorter' : '精简凝练', prompt: '在不丢失核心信息的前提下，大幅精简篇幅，使结构更清晰紧凑。' },
          { label: isEn ? 'Expand' : '扩写细节', prompt: '补充更深入的推导细节、具体案例与关键要点，提升内容完整度。' },
          { label: isEn ? 'Academic' : '学术润色', prompt: '将语言改写为更严谨、专业、结构化的学术风格。' },
          { label: isEn ? 'English' : '译为英文', prompt: 'Translate this entire document cleanly into natural, idiomatic English while preserving Markdown structure.' },
        ]
      : [
          { label: isEn ? 'Fix Bugs' : '修复 Bug', prompt: '仔细检查代码中的潜在 Bug、边界条件和语法问题并直接修复。' },
          { label: isEn ? 'Comments' : '添加注释', prompt: '为关键函数和复杂逻辑添加清晰简洁的中文注释，不改变原有行为。' },
          { label: isEn ? 'Polish UI' : '美化升级', prompt: '优化视觉样式、排版细节与交互质感，使其达到现代商业级审美。' },
          { label: isEn ? 'Optimize' : '性能优化', prompt: '重构并优化代码结构与运行性能，减少冗余逻辑。' },
        ];

  const handleDownload = () => {
    const ext = getFileExtension(currentDoc);
    const safeName = (currentDoc.title || 'canvas').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 40);
    const blob = new Blob([currentDoc.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="jy-glass-surface m-2.5 ml-0 flex h-[calc(100%-20px)] w-[46%] min-w-[380px] max-w-[760px] shrink-0 flex-col overflow-hidden rounded-[24px] ring-1 ring-white/[0.1] shadow-[0_24px_60px_rgba(0,0,0,0.5)]">
      {/* Top Canvas Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#2563eb]/15 text-[#2563eb]">
            <span className="material-icons-round text-[16px]">
              {currentDoc.kind === 'markdown' ? 'article' : currentDoc.kind === 'html' || currentDoc.kind === 'svg' ? 'web' : 'code'}
            </span>
          </span>
          <input
            type="text"
            value={currentDoc.title}
            onChange={(e) => onChangeDoc({ ...currentDoc, title: e.target.value })}
            className="min-w-0 flex-1 truncate bg-transparent text-xs font-semibold text-[var(--foreground)] outline-none"
          />
          <span className="shrink-0 rounded-md bg-[var(--background)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--muted-foreground)]">
            {currentDoc.language}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* View Mode Segmented Switch */}
          <div className="inline-flex rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-[10px]">
            {(currentDoc.kind !== 'code' ? (['preview', 'edit', 'split'] as const) : (['edit'] as const)).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  viewMode === mode
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                {mode === 'preview' ? (isEn ? 'Preview' : '预览') : mode === 'edit' ? (isEn ? 'Code' : '编辑') : (isEn ? 'Split' : '分屏')}
              </button>
            ))}
          </div>

          <button
            type="button"
            title={isEn ? 'Copy content' : '复制全部内容'}
            onClick={() => {
              void navigator.clipboard?.writeText(currentDoc.content);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
            className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-[16px]">{copied ? 'check' : 'content_copy'}</span>
          </button>
          <button
            type="button"
            title={isEn ? 'Download file' : '导出文件'}
            onClick={handleDownload}
            className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-[16px]">download</span>
          </button>
          <button
            type="button"
            title={isEn ? 'Close Canvas' : '关闭画布'}
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-[16px]">close</span>
          </button>
        </div>
      </div>

      {/* Version & Quick Actions Subbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.025] px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {quickActions.map((act) => (
            <button
              key={act.label}
              type="button"
              disabled={aiBusy || !selectedModelSpec}
              onClick={() => void runCanvasAiEdit(act.prompt, act.label)}
              className="rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)]/85 transition-colors hover:border-[#2563eb]/40 hover:text-[#2563eb] disabled:opacity-45"
            >
              {act.label}
            </button>
          ))}
        </div>
        {currentDoc.versions.length > 1 && (
          <div className="inline-flex items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)]">
            <button
              type="button"
              disabled={currentDoc.activeVersion <= 0}
              onClick={() => {
                const idx = Math.max(0, currentDoc.activeVersion - 1);
                onChangeDoc({ ...currentDoc, activeVersion: idx, content: currentDoc.versions[idx].content });
              }}
              className="hover:text-[var(--foreground)] disabled:opacity-30"
            >
              ‹
            </button>
            <span className="font-mono">
              v{currentDoc.activeVersion + 1}/{currentDoc.versions.length}
            </span>
            <button
              type="button"
              disabled={currentDoc.activeVersion >= currentDoc.versions.length - 1}
              onClick={() => {
                const idx = Math.min(currentDoc.versions.length - 1, currentDoc.activeVersion + 1);
                onChangeDoc({ ...currentDoc, activeVersion: idx, content: currentDoc.versions[idx].content });
              }}
              className="hover:text-[var(--foreground)] disabled:opacity-30"
            >
              ›
            </button>
          </div>
        )}
      </div>

      {/* Main Canvas Body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {aiBusy && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--background)] backdrop-blur-sm">
            <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)] shadow-xl">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#2563eb] border-t-transparent" />
              <span>{isEn ? 'AI is refining your Canvas…' : 'AI 正在实时改写画布内容…'}</span>
            </div>
          </div>
        )}

        {(viewMode === 'edit' || viewMode === 'split') && (
          <div className={`relative flex min-h-0 flex-1 flex-col ${viewMode === 'split' ? 'border-r border-[var(--card-border)]' : ''}`}>
            {selectionRange && (
              <div className="flex items-center gap-1.5 border-b border-indigo-500/25 bg-indigo-500/10 px-3 py-1.5 text-xs">
                <span className="shrink-0 rounded-md bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-300">
                  ⌘K · 已选 {selectionRange.text.length} 字
                </span>
                <input
                  value={inlineCmdInput}
                  onChange={(e) => setInlineCmdInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); void runSelectionAiRewrite(); }
                    if (e.key === 'Escape') setSelectionRange(null);
                  }}
                  placeholder={isEn ? 'Describe how to rewrite selection…' : '输入局部改写指令（Enter 执行）…'}
                  className="min-w-0 flex-1 bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none"
                />
                <button
                  type="button"
                  disabled={aiBusy || !inlineCmdInput.trim()}
                  onClick={() => void runSelectionAiRewrite()}
                  className="shrink-0 rounded-full bg-indigo-500 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                >
                  {isEn ? 'Apply' : '局部改写'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectionRange(null)}
                  className="shrink-0 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  ×
                </button>
              </div>
            )}
            <textarea
              value={currentDoc.content}
              onChange={(e) => onChangeDoc({ ...currentDoc, content: e.target.value })}
              onSelect={(e) => {
                const el = e.currentTarget;
                const s = el.selectionStart ?? 0;
                const end = el.selectionEnd ?? 0;
                if (end - s >= 6) {
                  setSelectionRange({ start: s, end, text: currentDoc.content.slice(s, end) });
                } else if (selectionRange) {
                  setSelectionRange(null);
                }
              }}
              spellCheck={false}
              className="min-h-0 flex-1 resize-none bg-[var(--background)] p-4 font-mono text-[12.5px] leading-6 text-[var(--foreground)] outline-none"
            />
          </div>
        )}

        {(viewMode === 'preview' || viewMode === 'split') && (
          <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--background)]">
            {currentDoc.kind === 'html' || currentDoc.kind === 'svg' ? (
              <iframe
                title={currentDoc.title}
                sandbox="allow-scripts allow-forms allow-modals allow-downloads"
                srcDoc={previewHtmlSrcDoc}
                className="h-full w-full border-0 bg-white"
              />
            ) : (
              <div className="mx-auto max-w-2xl px-6 py-5 text-sm leading-7">
                <DesktopMarkdownRenderer content={currentDoc.content} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom ChatGPT-style Inline AI Edit Bar */}
      <div className="shrink-0 border-t border-white/[0.08] bg-black/20 p-3 backdrop-blur-xl">
        {aiError && <div className="mb-1.5 text-[11px] text-rose-400">{aiError}</div>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runCanvasAiEdit(aiInstruction, `AI: ${aiInstruction.slice(0, 12)}`);
          }}
          className="flex items-center gap-2 rounded-full bg-white/[0.06] px-3.5 py-1.5 ring-1 ring-white/[0.11] focus-within:ring-sky-400/50"
        >
          <span className="material-icons-round text-base text-[#2563eb]">auto_awesome</span>
          <input
            type="text"
            value={aiInstruction}
            onChange={(e) => setAiInstruction(e.target.value)}
            placeholder={isEn ? 'Ask AI to edit or polish this Canvas…' : '输入修改指令，让 AI 直接在画布中改写…'}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--foreground)] outline-none"
          />
          <button
            type="submit"
            disabled={aiBusy || !aiInstruction.trim() || !selectedModelSpec}
            className="rounded-xl bg-[#2563eb] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-40"
          >
            {isEn ? 'Apply' : '改写'}
          </button>
        </form>
      </div>
    </aside>
  );
}
