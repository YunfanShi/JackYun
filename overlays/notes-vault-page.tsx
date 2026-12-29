'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MarkdownRenderer from '@/components/modules/markdown-renderer';
import { useLanguage } from '@/components/language-provider';
import DesktopDataTransfer from '@/components/desktop-data-transfer';
import NotesKnowledgeGraph from '@/components/notes/notes-knowledge-graph';
import { clearDesktopAiContext, dispatchDesktopAiContext } from '@/lib/desktop-ai-context';

interface NoteSummary {
  filename: string;
  title: string;
  preview: string;
  sizeBytes: number;
  updatedAt: string;
  tags: string[];
  links: string[];
}

interface OutlineHeading {
  level: number;
  text: string;
  line: number;
}

const MATH_SNIPPETS = [
  { label: '分式 a/b', latex: '\\frac{a}{b}' },
  { label: '微分 dy/dx', latex: '\\frac{\\mathrm{d}y}{\\mathrm{d}x}' },
  { label: '定积分', latex: '\\int_{a}^{b} f(x)\\,\\mathrm{d}x' },
  { label: '求和 ∑', latex: '\\sum_{i=1}^{n} a_i' },
  { label: '极限 lim', latex: '\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1' },
  { label: '2×2 矩阵', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
  { label: '开方 √', latex: '\\sqrt{b^2 - 4ac}' },
  { label: '希腊字母', latex: '\\alpha, \\beta, \\theta, \\lambda, \\Delta' },
];

export default function NotesVaultPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const noteTemplates = useMemo(
    () => [
      {
        id: 'concept',
        label: isEn ? 'Concept Breakdown' : '知识点精讲',
        content: isEn
          ? '# New Concept Note\n\n#A-Level #Revision\n\n## Core Definition\n\nWrite concepts and LaTeX formulas here (e.g. $F = ma$ or $$\\mathcal{E} = -\\frac{d\\Phi}{dt}$$). Use ==highlight== for key exam terms.\n\n## Common Pitfalls\n- \n\n## Related Notes\n- [[Another Note]]\n'
          : '# 新知识点笔记\n\n#A-Level #复习\n\n## 核心定义\n\n在这里写下概念与公式（支持 LaTeX，例如 $F = ma$ 或 $$\\mathcal{E} = -\\frac{d\\Phi}{dt}$$，用 ==高亮重点== 标出得分词）。\n\n## 常见易错点\n- \n\n## 关联笔记\n- [[另一篇笔记]]\n',
      },
      {
        id: 'mistake',
        label: isEn ? 'Mistake Review' : '错题复盘',
        content: isEn
          ? '# Mistake Review\n\n#Mistake #Review\n\n## Problem Summary\n\n## Where I Went Wrong\n\n## Standard Method\n\n## Prevention Checklist\n- [ ] \n'
          : '# 错题复盘\n\n#错题 #复盘\n\n## 原题摘要\n\n## 我的错误思路\n\n## 正确解法与模板\n\n## 下次防错检查项\n- [ ] \n',
      },
      {
        id: 'ielts',
        label: isEn ? 'IELTS Writing Bank' : '雅思写作积累',
        content: isEn
          ? '# IELTS Writing Topic Bank\n\n#IELTS #Writing\n\n## Core Arguments\n\n## High-Band Expressions\n- \n\n## Model Paragraph\n'
          : '# IELTS Writing 主题积累\n\n#IELTS #Writing\n\n## 核心论点\n\n## 高分地道表达\n- \n\n## 范文段落\n',
      },
    ],
    [isEn],
  );

  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [activeFile, setActiveFile] = useState<string>('');
  const [content, setContent] = useState('');
  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState('');
  const [viewMode, setViewMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflictFile, setConflictFile] = useState('');
  const [autoSave, setAutoSave] = useState(true);
  const [notice, setNotice] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [showOutline, setShowOutline] = useState(false);
  const [showBacklinks, setShowBacklinks] = useState(false);
  const [showGraph, setShowGraph] = useState(false);
  const [showMathMenu, setShowMathMenu] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferInput, setTransferInput] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const revisionsRef = useRef<Record<string, string>>({});
  const latestRef = useRef({ file: activeFile, content });
  latestRef.current = { file: activeFile, content };
  const savingRef = useRef(false);
  const openedHandoffRef = useRef(false);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? '' : cur)), 2400);
  }, []);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/notes', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      const list = Array.isArray(j?.result?.notes) ? (j.result.notes as NoteSummary[]) : [];
      setNotes(list);
      if (list.length > 0 && !latestRef.current.file) {
        const requested = !openedHandoffRef.current ? new URLSearchParams(window.location.search).get('note') : null;
        openedHandoffRef.current = true;
        setActiveFile(list.find((note) => note.filename === requested)?.filename || list[0].filename);
      }
    } catch {
      // Quiet
    }
  }, []);

  const outgoingLinks = useMemo(() => {
    const matches = [...content.matchAll(/\[\[([^\]]+)\]\]/g)];
    return [...new Set(matches.map((m) => m[1].split('|')[0].trim()).filter(Boolean))];
  }, [content]);

  const insertWikiLink = useCallback((target: string) => {
    const snippet = `[[${target}]]`;
    const ta = textareaRef.current;
    if (ta) {
      const start = ta.selectionStart ?? content.length;
      const end = ta.selectionEnd ?? content.length;
      const next = content.slice(0, start) + snippet + content.slice(end);
      setContent(next);
      setDirty(true);
    } else {
      setContent((prev) => `${prev}\n${snippet}`);
      setDirty(true);
    }
  }, [content]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!activeFile) return;
    setRenaming(false);
    setConflictFile('');
    let cancelled = false;
    delete revisionsRef.current[activeFile];
    void (async () => {
      try {
        const res = await fetch('/__desktop/v1/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'read', filename: activeFile }),
        });
        if (res.ok) {
          const j = await res.json();
          if (cancelled) return;
          revisionsRef.current[activeFile] = String(j?.result?.note?.revision || '');
          setContent(String(j?.result?.note?.content || ''));
          setDirty(false);
        }
      } catch {
        // Quiet
      }
    })();
    return () => { cancelled = true; };
  }, [activeFile]);

  const saveCurrent = useCallback(async (silent = false) => {
    if (!activeFile || savingRef.current || !(activeFile in revisionsRef.current)) return false;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await fetch('/__desktop/v1/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', filename: activeFile, content, expectedRevision: revisionsRef.current[activeFile] }),
      });
      if (res.ok) {
        const j = await res.json();
        revisionsRef.current[activeFile] = String(j?.result?.note?.revision || '');
        if (latestRef.current.file === activeFile && latestRef.current.content === content) setDirty(false);
        flashNotice(silent ? (isEn ? 'Auto-saved' : '已自动保存') : (isEn ? 'Saved to local study-notes/' : '已保存到本地 study-notes/'));
        await loadList();
        return true;
      }
      if (res.status === 409) {
        setAutoSave(false);
        setConflictFile(activeFile);
        flashNotice(isEn ? 'Another device edited this note. Save your draft as a conflict copy.' : '另一设备已修改此笔记，请将当前草稿保存为冲突副本。');
      } else flashNotice(isEn ? 'Save failed' : '保存失败');
      return false;
    } catch {
      flashNotice(isEn ? 'Save failed' : '保存失败');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [activeFile, content, flashNotice, isEn, loadList]);

  const sendNoteHandoff = useCallback(async () => {
    if (!activeFile || (dirty && !(await saveCurrent(false)))) return;
    if (latestRef.current.file !== activeFile) return;
    try {
      const opId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'note-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      const res = await fetch('/__desktop/v1/offline-pack/push', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handoffs: [{ opId, kind: 'note', targetId: activeFile,
          label: activeFile.replace(/\.md$/, ''), source: 'desktop', updatedAt: new Date().toISOString() }] }),
      });
      const j = await res.json();
      if (!res.ok || !j?.acknowledged?.handoffs?.includes(opId)) throw new Error('handoff');
      flashNotice(isEn ? 'Available on Android after sync' : '已发送学业接力，Android 同步后可继续');
    } catch { flashNotice(isEn ? 'Handoff failed' : '接力发送失败'); }
  }, [activeFile, dirty, saveCurrent, flashNotice, isEn]);

  const saveConflictCopy = useCallback(async () => {
    if (!conflictFile || conflictFile !== activeFile || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const copy = 'Mac-conflict-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.md';
    try {
      const res = await fetch('/__desktop/v1/notes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', filename: copy, content, expectedRevision: '' }),
      });
      if (!res.ok) throw new Error('copy');
      if (latestRef.current.file === activeFile && latestRef.current.content === content) {
        setDirty(false); setActiveFile(copy); setConflictFile('');
      }
      await loadList();
      flashNotice(isEn ? 'Conflict copy saved: ' + copy : '冲突副本已保存：' + copy);
    } catch { flashNotice(isEn ? 'Could not save conflict copy' : '冲突副本保存失败'); }
    finally { savingRef.current = false; setSaving(false); }
  }, [activeFile, conflictFile, content, flashNotice, isEn, loadList]);

  const openNoteSafely = useCallback(async (filename: string) => {
    if (filename === activeFile) return;
    if (dirty && !(await saveCurrent(false))) return;
    setActiveFile(filename);
  }, [activeFile, dirty, saveCurrent]);

  // Debounced auto-save (1.5s after typing stops)
  useEffect(() => {
    if (!autoSave || !dirty || !activeFile || saving) return;
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      void saveCurrent(true);
    }, 1500);
    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, [activeFile, autoSave, content, dirty, saveCurrent, saving]);

  // Insert or wrap text in textarea while preserving cursor & undo stack nicely
  const applyEdit = useCallback((before: string, after = '', placeholder = '') => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || placeholder;
    const next = content.slice(0, start) + before + selected + after + content.slice(end);
    setContent(next);
    setDirty(true);
    requestAnimationFrame(() => {
      el.focus();
      const cursorStart = start + before.length;
      const cursorEnd = cursorStart + selected.length;
      el.setSelectionRange(cursorStart, cursorEnd);
    });
  }, [content]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const lower = e.key.toLowerCase();
      if (lower === 's') {
        e.preventDefault();
        void saveCurrent(false);
      } else if (document.activeElement === textareaRef.current) {
        if (lower === 'b') {
          e.preventDefault();
          applyEdit('**', '**', isEn ? 'bold' : '加粗重点');
        } else if (lower === 'i') {
          e.preventDefault();
          applyEdit('*', '*', isEn ? 'italic' : '斜体');
        } else if (lower === 'e') {
          e.preventDefault();
          applyEdit('`', '`', 'code');
        } else if (lower === 'm') {
          e.preventDefault();
          applyEdit('$', '$', 'x^2');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyEdit, isEn, saveCurrent]);

  async function handleCreateNote(templateContent?: string, explicitName?: string) {
    if (dirty && !(await saveCurrent(false))) return;
    const raw = (explicitName || newName).trim() || `study-note-${new Date().toISOString().slice(0, 10)}-${Math.floor(Math.random() * 90 + 10)}`;
    const filename = raw.endsWith('.md') ? raw : `${raw}.md`;
    const body = templateContent || `# ${raw.replace(/\.md$/i, '')}\n\n#${isEn ? 'Notes' : '学习笔记'}\n\n`;
    const res = await fetch('/__desktop/v1/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'write', filename, content: body, expectedRevision: '' }),
    });
    if (res.ok) {
      const j = await res.json();
      const createdName = j?.result?.note?.filename || filename;
      setNewName('');
      setCreating(false);
      await loadList();
      setActiveFile(createdName);
    } else {
      const j = await res.json().catch(() => null);
      flashNotice(j?.error || (isEn ? 'Could not create note' : '无法新建笔记'));
    }
  }

  async function handleRenameCommit() {
    const next = renameDraft.trim();
    if (!activeFile || !next || next === activeFile || `${next}.md` === activeFile) {
      setRenaming(false);
      return;
    }
    const res = await fetch('/__desktop/v1/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'rename', oldFilename: activeFile, newFilename: next }),
    });
    if (res.ok) {
      const j = await res.json();
      const updatedName = j?.result?.note?.filename || next;
      setRenaming(false);
      await loadList();
      setActiveFile(updatedName);
      flashNotice(isEn ? `Renamed to ${updatedName}` : `已重命名为 ${updatedName}`);
    } else {
      const j = await res.json().catch(() => ({}));
      flashNotice(j?.error || (isEn ? 'Rename failed' : '重命名失败'));
    }
  }

  async function handleDeleteNote(filename: string) {
    await fetch('/__desktop/v1/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', filename }),
    });
    const rest = notes.filter((n) => n.filename !== filename);
    setNotes(rest);
    if (activeFile === filename) {
      setActiveFile(rest[0]?.filename || '');
      if (rest.length === 0) setContent('');
    }
  }

  async function handleSaveToCue() {
    if (!activeFile || !content.trim()) return;
    const title = content.match(/^#\s+(.+)$/m)?.[1]?.trim() || activeFile.replace(/\.md$/i, '');
    const res = await fetch('/__desktop/v1/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'cue-create',
        cue: {
          subject: selectedTag || (isEn ? 'Notes' : '笔记沉淀'),
          title,
          question: title,
          answer: content.trim(),
          notes: `${isEn ? 'From local Notes Vault' : '来自本地笔记库'}：${activeFile}`,
        },
      }),
    });
    if (res.ok) {
      flashNotice(isEn ? 'Saved to local CUE bank!' : '已同步生成 CUE 复习卡！');
    }
  }

  useEffect(() => {
    if (!activeFile) {
      dispatchDesktopAiContext({
        scopeKey: 'route:/notes',
        kind: 'note',
        context: isEn ? 'Local Notes Vault (no note selected)' : '本地笔记库（尚未打开具体笔记）',
        contextLabel: isEn ? 'Notes Vault' : '本地笔记库',
      });
      return;
    }
    dispatchDesktopAiContext({
      scopeKey: `note:${activeFile}`,
      kind: 'note',
      context: content.slice(0, 3500),
      contextLabel: isEn ? `Note · ${activeFile}` : `笔记 · ${activeFile}`,
    });
  }, [activeFile, content, isEn]);

  useEffect(() => () => clearDesktopAiContext(), []);

  function handleSendToAi() {
    if (!content.trim()) return;
    const prompt = isEn
      ? `Review my local note "${activeFile}", summarize key exam points, spot gaps, and generate 2 practice questions.`
      : `请结合我这篇本地笔记《${activeFile}》帮我梳理核心考点、查漏补缺并出 2 道变式题。`;
    window.dispatchEvent(
      new CustomEvent('jackyun-desktop-ai-ask', {
        detail: {
          prompt,
          scopeKey: `note:${activeFile}`,
          kind: 'note',
          context: content.slice(0, 3500),
          contextLabel: isEn ? `Note · ${activeFile}` : `笔记 · ${activeFile}`,
          autoSend: true,
        },
      }),
    );
  }

  async function handleOpenInNativeAiFloat() {
    if (!activeFile) return;
    const q = new URLSearchParams();
    q.set('note', activeFile);
    q.set('prompt', isEn ? `Explain the key concepts and formulas in "${activeFile}".` : `请结合《${activeFile}》帮我精讲重点概念与公式。`);
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open', preset: 'ai-quick', query: q.toString() }),
    }).catch(() => {});
  }

  function handleExportMd() {
    if (!activeFile) return;
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile;
    a.click();
    URL.revokeObjectURL(url);
  }

  const notesAiPrompt = useMemo(
    () =>
      isEn
        ? 'Output ONLY valid JSON (no markdown fences) for JackYun Notes Vault:\n{\n  "notes": [\n    {\n      "filename": "physics-waves.md",\n      "content": "# Waves & Superposition\\n\\n#Physics #A-Level\\n\\n## Key Formula\\n$$v = f\\\\lambda$$"\n    }\n  ]\n}\nRules: filename must end with .md; content must be clean Markdown with optional LaTeX ($...$ / $$...$$) and #tags.'
        : '请只输出合法 JSON（不要包含代码块标记），用于导入 JackYun 本地笔记库：\n{\n  "notes": [\n    {\n      "filename": "physics-waves.md",\n      "content": "# 波与叠加原理\\n\\n#Physics #A-Level\\n\\n## 核心公式\\n$$v = f\\\\lambda$$"\n    }\n  ]\n}\n要求：filename 必须以 .md 结尾；content 使用标准 Markdown、可选 LaTeX 公式（$...$ / $$...$$）与 #标签。',
    [isEn],
  );

  const getNotesExportJson = useCallback(() => {
    const exported = notes.map((n) => ({
      filename: n.filename,
      title: n.title,
      tags: n.tags,
      content: n.filename === activeFile ? content : `# ${n.title}\n\n${n.preview}`,
    }));
    return JSON.stringify({ version: 1, type: 'notes', notes: exported }, null, 2);
  }, [activeFile, content, notes]);

  async function handleNotesImport() {
    const raw = transferInput.trim();
    if (!raw) return;
    let items: Array<{ filename?: string; title?: string; content: string }> = [];
    if (raw.startsWith('{') || raw.startsWith('[')) {
      const parsed = JSON.parse(raw) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { notes?: unknown[] }).notes)
          ? (parsed as { notes: unknown[] }).notes
          : null;
      if (!arr) {
        throw new Error(isEn ? 'Expected a JSON array or { "notes": [...] }.' : '需要 JSON 数组或 { "notes": [...] } 格式。');
      }
      items = arr
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          filename: typeof item.filename === 'string' ? item.filename.trim() : undefined,
          title: typeof item.title === 'string' ? item.title.trim() : `imported-note-${idx + 1}`,
          content: typeof item.content === 'string' ? item.content : '',
        }))
        .filter((item) => item.content.trim().length > 0);
      if (items.length === 0) {
        throw new Error(isEn ? 'No valid note items with non-empty content found.' : '未找到包含有效正文内容的笔记条目。');
      }
    } else {
      const heading = raw.match(/^#\s+(.+)$/m)?.[1]?.trim() || `imported-${new Date().toISOString().slice(0, 10)}`;
      items = [{ title: heading, content: raw }];
    }

    let lastCreated = '';
    for (const item of items) {
      const base = (item.filename || item.title || `note-${Date.now()}`).replace(/[\\/:*?"<>|]/g, '-');
      const filename = base.endsWith('.md') ? base : `${base}.md`;
      const res = await fetch('/__desktop/v1/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', filename, content: item.content }),
      });
      if (res.ok) {
        const j = await res.json().catch(() => ({}));
        lastCreated = j?.result?.note?.filename || filename;
      }
    }
    setTransferInput('');
    setShowTransfer(false);
    await loadList();
    if (lastCreated) setActiveFile(lastCreated);
    flashNotice(isEn ? `Imported ${items.length} note(s)` : `已导入 ${items.length} 篇笔记`);
  }

  function jumpToLine(lineIndex: number) {
    const el = textareaRef.current;
    if (!el) return;
    const lines = content.split('\n');
    const offset = lines.slice(0, lineIndex).join('\n').length + (lineIndex > 0 ? 1 : 0);
    el.focus();
    el.setSelectionRange(offset, offset);
    const ratio = lineIndex / Math.max(1, lines.length);
    el.scrollTop = Math.max(0, ratio * el.scrollHeight - 80);
    if (previewRef.current) {
      previewRef.current.scrollTop = Math.max(0, ratio * previewRef.current.scrollHeight - 80);
    }
  }

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) for (const t of n.tags) set.add(t);
    return [...set].slice(0, 16);
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (selectedTag && !n.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || n.filename.toLowerCase().includes(q) || n.preview.toLowerCase().includes(q);
    });
  }, [notes, search, selectedTag]);

  const activeMeta = notes.find((n) => n.filename === activeFile) || null;

  const outline = useMemo<OutlineHeading[]>(() => {
    const result: OutlineHeading[] = [];
    const lines = content.split('\n');
    lines.forEach((line, idx) => {
      const m = line.match(/^(#{1,3})\s+(.+)$/);
      if (m) result.push({ level: m[1].length, text: m[2].trim(), line: idx });
    });
    return result;
  }, [content]);

  const backlinks = useMemo(() => {
    if (!activeMeta) return [];
    const stem = activeMeta.filename.replace(/\.md$/i, '').toLowerCase();
    const titleLower = activeMeta.title.toLowerCase();
    return notes.filter(
      (n) =>
        n.filename !== activeMeta.filename &&
        n.links.some((lk) => lk.toLowerCase() === stem || lk.toLowerCase() === titleLower),
    );
  }, [activeMeta, notes]);

  const readingMinutes = useMemo(() => Math.max(1, Math.ceil(content.replace(/\s+/g, '').length / 320)), [content]);

  return (
    <div className="jy-fade-up mx-auto flex h-[calc(100dvh-7.2rem)] min-h-[640px] max-w-[1680px] overflow-hidden rounded-[24px] border border-[var(--card-border)] bg-[var(--card)] backdrop-blur-2xl">
      {/* Left Rail: Obsidian-style Vault Explorer */}
      <aside className="flex w-72 shrink-0 flex-col gap-2.5 border-r border-[var(--card-border)] bg-[var(--card)] p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="material-icons-round text-lg text-[var(--foreground)]">edit_note</span>
            <h1 className="text-sm font-semibold text-[var(--foreground)]">{isEn ? 'Notes Vault' : '本地笔记库'}</h1>
            <span className="rounded-md bg-[var(--background)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
              {notes.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowTransfer((v) => !v)}
              title={isEn ? 'Unified Import / Export & AI Prompt' : '统一导入导出与 AI 提示词'}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                showTransfer
                  ? 'border-[var(--foreground)]/30 bg-[var(--foreground)] text-[var(--background)]'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--foreground)]/30'
              }`}
            >
              <span className="material-icons-round text-sm">swap_vert</span>
            </button>
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--foreground)] px-2.5 py-1 text-xs font-semibold text-[var(--background)]"
            >
              <span className="material-icons-round text-sm">add</span>
              <span>{isEn ? 'New' : '新建'}</span>
            </button>
          </div>
        </div>

        {creating && (
          <div className="jy-fade-up space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleCreateNote(); }}
              placeholder={isEn ? 'Filename (e.g. physics-waves)' : '输入笔记文件名（如 physics-waves）'}
              className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs outline-none"
              autoFocus
            />
            <div className="flex flex-wrap gap-1">
              {noteTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => void handleCreateNote(tpl.content)}
                  className="rounded-md border border-[var(--card-border)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  + {tpl.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isEn ? 'Search note titles or content…' : '搜索笔记标题或正文…'}
          className="h-8 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 text-xs outline-none"
        />

        {allTags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {selectedTag && (
              <button type="button" onClick={() => setSelectedTag('')} className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] text-rose-500">
                {isEn ? `Clear #${selectedTag} ×` : `清除 #${selectedTag} ×`}
              </button>
            )}
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(selectedTag === tag ? '' : tag)}
                className={`rounded-md px-2 py-0.5 text-[10px] ${
                  selectedTag === tag
                    ? 'bg-[var(--foreground)] font-semibold text-[var(--background)]'
                    : 'border border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                }`}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {filteredNotes.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
              {isEn ? 'No notes yet. Click "New" or save any AI reply as a note.' : '暂无笔记，点击右上角「新建」或从 AI 回复中一键存为笔记。'}
            </div>
          ) : (
            filteredNotes.map((n) => (
              <div
                key={n.filename}
                onClick={() => void openNoteSafely(n.filename)}
                className={`group flex cursor-pointer flex-col gap-0.5 rounded-xl border px-2.5 py-2 text-xs transition-colors ${
                  n.filename === activeFile
                    ? 'border-[var(--foreground)]/20 bg-[var(--background)] text-[var(--foreground)]'
                    : 'border-transparent text-[var(--muted-foreground)] hover:bg-[var(--background)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-semibold text-[var(--foreground)]">{n.title}</span>
                  <button
                    type="button"
                    aria-label={isEn ? 'Delete note' : '删除笔记'}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteNote(n.filename);
                    }}
                    className="hidden rounded p-0.5 text-[var(--muted-foreground)] hover:text-rose-500 group-hover:inline-flex"
                  >
                    <span className="material-icons-round text-xs">delete</span>
                  </button>
                </div>
                <div className="truncate text-[10px] text-[var(--muted-foreground)]">{n.preview || n.filename}</div>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Editor + Live Preview Workspace */}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--card-border)] bg-[var(--card)] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {renaming ? (
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => void handleRenameCommit()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleRenameCommit();
                  if (e.key === 'Escape') setRenaming(false);
                }}
                className="h-7 rounded-lg border border-[var(--foreground)]/40 bg-[var(--background)] px-2 text-xs font-semibold text-[var(--foreground)] outline-none"
                autoFocus
              />
            ) : (
              <button
                type="button"
                disabled={!activeFile}
                onClick={() => {
                  setRenameDraft(activeFile.replace(/\.md$/i, ''));
                  setRenaming(true);
                }}
                title={isEn ? 'Click to rename file' : '点击重命名笔记文件'}
                className="truncate rounded-md px-1.5 py-0.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--background)] disabled:hover:bg-transparent"
              >
                {activeFile || (isEn ? 'No note selected' : '未选择笔记')}
              </button>
            )}
            {dirty && (
              <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-500">
                {isEn ? 'Unsaved' : '未保存'}
              </span>
            )}
            {notice && <span className="text-xs text-emerald-500">{notice}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAutoSave((v) => !v)}
              className={`rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                autoSave
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
              }`}
              title={isEn ? 'Toggle 1.5s auto-save' : '切换 1.5 秒自动保存'}
            >
              {autoSave ? (isEn ? 'Auto-save' : '自动保存') : (isEn ? 'Manual' : '手动保存')}
            </button>
            <button
              type="button"
              onClick={() => setShowOutline((v) => !v)}
              disabled={!activeFile}
              className={`rounded-lg border px-2 py-1 text-[11px] ${
                showOutline
                  ? 'border-[var(--foreground)]/30 bg-[var(--foreground)] text-[var(--background)]'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {isEn ? `Outline (${outline.length})` : `大纲 (${outline.length})`}
            </button>
            <button
              type="button"
              onClick={() => setShowBacklinks((v) => !v)}
              disabled={!activeFile}
              className={`rounded-lg border px-2 py-1 text-[11px] ${
                showBacklinks
                  ? 'border-[var(--foreground)]/30 bg-[var(--foreground)] text-[var(--background)]'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {isEn ? `Links (${backlinks.length})` : `双链 (${backlinks.length})`}
            </button>
            <button
              type="button"
              onClick={() => setShowGraph(true)}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {isEn ? 'Graph' : '图谱'}
            </button>
            <div className="inline-flex rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-[11px]">
              {(['edit', 'split', 'preview'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    viewMode === m ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  {m === 'edit' ? (isEn ? 'Edit' : '编辑') : m === 'split' ? (isEn ? 'Split' : '分屏') : (isEn ? 'Read' : '阅读')}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void saveCurrent(false)}
              disabled={!activeFile || saving}
              className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
            >
              {saving ? (isEn ? 'Saving…' : '保存中…') : (isEn ? 'Save (⌘S)' : '保存 (⌘S)')}
            </button>
            {conflictFile === activeFile && conflictFile && (
              <button type="button" disabled={saving} onClick={() => void saveConflictCopy()} className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-500">
                {isEn ? 'Save conflict copy' : '保存冲突副本'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void sendNoteHandoff()}
              disabled={!activeFile || saving}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] disabled:opacity-40"
            >
              {isEn ? 'Continue on phone' : '接力到手机'}
            </button>
            <button
              type="button"
              onClick={handleSendToAi}
              disabled={!activeFile}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-40"
            >
              {isEn ? 'Ask AI' : '发给 AI 精讲'}
            </button>
            <button
              type="button"
              onClick={() => void handleOpenInNativeAiFloat()}
              disabled={!activeFile}
              title={isEn ? 'Pin note to native always-on-top AI Quick window' : '带入独立置顶 AI 悬浮快问窗'}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-40"
            >
              {isEn ? 'AI Float' : '悬浮快问'}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveToCue()}
              disabled={!activeFile}
              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-500 disabled:opacity-40"
            >
              {isEn ? 'Save as CUE' : '存为 CUE'}
            </button>
            <button
              type="button"
              onClick={handleExportMd}
              disabled={!activeFile}
              title={isEn ? 'Export .md file' : '导出 .md 文件'}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-40"
            >
              <span className="material-icons-round text-sm align-middle">download</span>
            </button>
          </div>
        </header>

        {/* Markdown & LaTeX Formatting Toolbar */}
        {activeFile && (viewMode === 'edit' || viewMode === 'split') && (
          <div className="relative flex flex-wrap items-center gap-1 border-b border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-[11px]">
            <button type="button" onClick={() => applyEdit('## ', '', isEn ? 'Heading' : '小节标题')} className="rounded-md px-2 py-1 font-semibold text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">H2</button>
            <button type="button" onClick={() => applyEdit('### ', '', isEn ? 'Subheading' : '子标题')} className="rounded-md px-2 py-1 font-semibold text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">H3</button>
            <span className="mx-0.5 h-3.5 w-px bg-[var(--card-border)]" />
            <button type="button" onClick={() => applyEdit('**', '**', isEn ? 'bold' : '加粗')} title="⌘B" className="rounded-md px-2 py-1 font-bold text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">B</button>
            <button type="button" onClick={() => applyEdit('*', '*', isEn ? 'italic' : '斜体')} title="⌘I" className="rounded-md px-2 py-1 italic text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">I</button>
            <button type="button" onClick={() => applyEdit('==', '==', isEn ? 'key term' : '高亮重点')} className="rounded-md px-2 py-1 text-amber-500 hover:bg-[var(--card)]">{isEn ? 'Highlight' : '高亮'}</button>
            <button type="button" onClick={() => applyEdit('`', '`', 'code')} title="⌘E" className="rounded-md px-2 py-1 font-mono text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">{'</>'}</button>
            <span className="mx-0.5 h-3.5 w-px bg-[var(--card-border)]" />
            <button type="button" onClick={() => applyEdit('$', '$', 'E = mc^2')} title="⌘M" className="rounded-md px-2 py-1 font-mono text-sky-500 hover:bg-[var(--card)]">$x$</button>
            <button type="button" onClick={() => applyEdit('\n$$\n', '\n$$\n', '\\int_{a}^{b} f(x)\\,\\mathrm{d}x')} className="rounded-md px-2 py-1 font-mono text-sky-500 hover:bg-[var(--card)]">$$</button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowMathMenu((v) => !v)}
                className="inline-flex items-center gap-0.5 rounded-md border border-[var(--card-border)] bg-[var(--card)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)]"
              >
                <span>{isEn ? 'LaTeX Snippets' : '公式速查'}</span>
                <span className="text-[9px]">▾</span>
              </button>
              {showMathMenu && (
                <div className="absolute left-0 top-full z-30 mt-1 grid w-64 grid-cols-2 gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2 shadow-xl">
                  {MATH_SNIPPETS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setShowMathMenu(false);
                        applyEdit('$', '$', item.latex);
                      }}
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-left text-[11px] hover:border-[var(--foreground)]/30"
                    >
                      <div className="font-medium text-[var(--foreground)]">{item.label}</div>
                      <div className="truncate font-mono text-[9px] text-[var(--muted-foreground)]">{item.latex}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="mx-0.5 h-3.5 w-px bg-[var(--card-border)]" />
            <button type="button" onClick={() => applyEdit('\n- [ ] ', '', isEn ? 'Todo item' : '待办检查项')} className="rounded-md px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">☑ {isEn ? 'Task' : '清单'}</button>
            <button type="button" onClick={() => applyEdit('\n| 列1 | 列2 |\n| --- | --- |\n| ', ' |  |\n', '内容')} className="rounded-md px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">{isEn ? 'Table' : '表格'}</button>
            <button type="button" onClick={() => applyEdit('\n> **要点**：', '\n', isEn ? 'Key takeaway' : '核心结论')} className="rounded-md px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]">{isEn ? 'Callout' : '重点框'}</button>
            <button type="button" onClick={() => applyEdit('[[', ']]', isEn ? 'Linked Note' : '关联笔记')} className="rounded-md px-2 py-1 text-sky-500 hover:bg-[var(--card)]">[[双链]]</button>
          </div>
        )}

        {showTransfer && (
          <div className="border-b border-[var(--card-border)] p-4">
            <DesktopDataTransfer
              title={isEn ? 'Notes Vault Transfer' : '笔记库统一导入导出'}
              description={
                isEn
                  ? 'Copy the AI prompt to generate structured Markdown notes, or paste/upload JSON or .md files directly.'
                  : '复制 AI 提示词让任意大模型按格式生成笔记，或直接粘贴、上传 JSON / Markdown (.md) 文件导入到本地笔记库。'
              }
              prompt={notesAiPrompt}
              filename="jackyun-notes.json"
              promptFilename="jackyun-notes-ai-prompt.txt"
              accept=".json,.md,.txt,application/json,text/markdown,text/plain"
              input={transferInput}
              onInput={setTransferInput}
              getExport={getNotesExportJson}
              onImport={handleNotesImport}
              isEn={isEn}
            />
          </div>
        )}

        {!activeFile ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">
              {isEn ? 'Local Markdown & LaTeX Notes Vault' : '本地 Markdown & LaTeX 学习笔记库'}
            </h2>
            <p className="max-w-md text-xs leading-6 text-[var(--muted-foreground)]">
              {isEn
                ? 'Supports Markdown, LaTeX math snippets, ==highlights==, #tags, [[wiki-links]], outline TOC, and live split preview. All notes stay on-device as plain .md files.'
                : '支持 Markdown、LaTeX 公式速查、==荧光高亮==、#标签、[[双向链接]]、目录大纲与分屏同步预览。全部笔记以纯 .md 文件保存在本机，并可直连 JackYun AI 悬浮快问与 CUE 复习库。'}
            </p>
            <div className="flex flex-wrap gap-2">
              {noteTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => void handleCreateNote(tpl.content)}
                  className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]"
                >
                  + {isEn ? `New from "${tpl.label}"` : `用「${tpl.label}」模板新建`}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {(viewMode === 'edit' || viewMode === 'split') && (
              <div className={`flex min-h-0 flex-col ${viewMode === 'split' ? 'w-1/2 border-r border-[var(--card-border)]' : 'w-full'}`}>
                <textarea
                  ref={textareaRef}
                  value={content}
                  onChange={(e) => {
                    setContent(e.target.value);
                    setDirty(true);
                  }}
                  onScroll={(e) => {
                    if (viewMode !== 'split' || !previewRef.current) return;
                    const src = e.currentTarget;
                    const maxSrc = src.scrollHeight - src.clientHeight;
                    const maxDst = previewRef.current.scrollHeight - previewRef.current.clientHeight;
                    if (maxSrc > 0 && maxDst > 0) {
                      previewRef.current.scrollTop = (src.scrollTop / maxSrc) * maxDst;
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      applyEdit('  ');
                    }
                  }}
                  placeholder={isEn ? 'Write notes in Markdown & LaTeX ($...$)…' : '在这里使用 Markdown 与 LaTeX ($...$) 记笔记…'}
                  className="min-h-0 flex-1 resize-none bg-[var(--background)] p-5 font-mono text-sm leading-7 text-[var(--foreground)] outline-none"
                />
                <div className="jy-tabular flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] bg-[var(--card)] px-4 py-1.5 text-[11px] text-[var(--muted-foreground)]">
                  <span>
                    {isEn
                      ? `${content.length} chars · ${content.split('\n').length} lines · ~${readingMinutes} min read`
                      : `${content.length} 字 · ${content.split('\n').length} 行 · 约 ${readingMinutes} 分钟阅读`}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeMeta && activeMeta.links.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span>{isEn ? 'Out:' : '出链：'}</span>
                        {activeMeta.links.map((lk) => {
                          const match = notes.find((x) => x.title === lk || x.filename === `${lk}.md`);
                          return (
                            <button
                              key={lk}
                              type="button"
                              onClick={() => {
                                if (match) {
                                  void openNoteSafely(match.filename);
                                } else {
                                  void handleCreateNote(`# ${lk}\n\n#关联笔记\n\n从 [[${activeMeta.title}]] 创建。\n`, lk);
                                }
                              }}
                              title={match ? `跳转到 ${match.filename}` : `点击新建笔记 ${lk}.md`}
                              className={`rounded bg-[var(--background)] px-1.5 py-0.5 text-[10px] hover:underline ${
                                match ? 'text-sky-400' : 'text-amber-400'
                              }`}
                            >
                              [[{lk}]]{!match ? ' +' : ''}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {backlinks.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span>{isEn ? 'In:' : '反链：'}</span>
                        {backlinks.map((bn) => (
                          <button
                            key={bn.filename}
                            type="button"
                            onClick={() => void openNoteSafely(bn.filename)}
                            className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-500 hover:underline"
                          >
                            ← {bn.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {(viewMode === 'preview' || viewMode === 'split') && (
              <div
                ref={previewRef}
                className={`min-h-0 overflow-y-auto p-6 ${viewMode === 'split' ? 'w-1/2' : 'mx-auto w-full max-w-3xl'}`}
              >
                <MarkdownRenderer content={content} />
              </div>
            )}

            {/* Collapsible Backlinks & Wiki-Links Drawer */}
            {showBacklinks && (
              <aside className="w-60 shrink-0 overflow-y-auto border-l border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? `Backlinks (${backlinks.length})` : `反向链接 (${backlinks.length})`}
                </div>
                {backlinks.length === 0 ? (
                  <p className="mb-3 text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'No other notes link here yet.' : '暂无其他笔记通过 [[...]] 引用本篇。'}
                  </p>
                ) : (
                  <div className="mb-3 space-y-1">
                    {backlinks.map((b) => (
                      <button
                        key={b.filename}
                        type="button"
                        onClick={() => setActiveFile(b.filename)}
                        className="block w-full truncate rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1.5 text-left text-xs text-[var(--foreground)] hover:border-[var(--brand)]"
                      >
                        {b.title}
                      </button>
                    ))}
                  </div>
                )}

                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? `Outgoing [[Links]] (${outgoingLinks.length})` : `本文出链 (${outgoingLinks.length})`}
                </div>
                <div className="mb-3 flex flex-wrap gap-1">
                  {outgoingLinks.length === 0 ? (
                    <span className="text-[11px] text-[var(--muted-foreground)]">{isEn ? 'None' : '无'}</span>
                  ) : outgoingLinks.map((lnk) => {
                    const isCue = /^CUE:/i.test(lnk);
                    const matched = !isCue ? notes.find((n) => n.title.toLowerCase() === lnk.toLowerCase() || n.filename.replace(/\.md$/i, '').toLowerCase() === lnk.toLowerCase()) : null;
                    return (
                      <button
                        key={lnk}
                        type="button"
                        onClick={() => {
                          if (isCue) window.location.assign('/schedule');
                          else if (matched) setActiveFile(matched.filename);
                        }}
                        className="rounded-md bg-[var(--brand)]/12 px-2 py-0.5 text-[11px] font-medium text-[var(--brand)] hover:bg-[var(--brand)]/20"
                      >
                        [[{lnk}]]
                      </button>
                    );
                  })}
                </div>

                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? 'Quick Insert [[Link]]' : '快捷插入双链'}
                </div>
                <div className="space-y-1">
                  {notes.filter((n) => n.filename !== activeFile).slice(0, 6).map((n) => (
                    <button
                      key={n.filename}
                      type="button"
                      onClick={() => insertWikiLink(n.title)}
                      className="block w-full truncate rounded-md px-2 py-1 text-left text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                    >
                      + [[{n.title}]]
                    </button>
                  ))}
                </div>
              </aside>
            )}

            {/* Collapsible Outline Drawer */}
            {showOutline && (
              <aside className="w-56 shrink-0 overflow-y-auto border-l border-[var(--card-border)] bg-[var(--card)] p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  {isEn ? 'Document Outline' : '文档大纲'}
                </div>
                {outline.length === 0 ? (
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'Add # headings to build an outline.' : '使用 # / ## / ### 标题即可生成目录。'}
                  </p>
                ) : (
                  <div className="space-y-1">
                    {outline.map((h, i) => (
                      <button
                        key={`${h.line}-${i}`}
                        type="button"
                        onClick={() => jumpToLine(h.line)}
                        style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}
                        className="block w-full truncate rounded-lg py-1 pr-2 text-left text-xs text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                      >
                        {h.text}
                      </button>
                    ))}
                  </div>
                )}
              </aside>
            )}
          </div>
        )}
      </section>
      {showGraph && (
        <NotesKnowledgeGraph
          notes={notes}
          activeFile={activeFile}
          onSelectNote={(fn) => setActiveFile(fn)}
          onClose={() => setShowGraph(false)}
          isEn={isEn}
        />
      )}
    </div>
  );
}
