'use client';

import React, { useEffect, useState } from 'react';
import { workspaceStorage } from '@/lib/sync/repository';

/* -------------------------------------------------------------------------- */
/*  1. ChatGPT-style Custom Instructions                                      */
/* -------------------------------------------------------------------------- */

export interface CustomInstructionsConfig {
  enabled: boolean;
  aboutYou: string;
  responseStyle: string;
  traits: string[];
}

const CUSTOM_INSTRUCTIONS_KEY = 'jackyun-ai-custom-instructions-v1';

export const DEFAULT_CUSTOM_INSTRUCTIONS: CustomInstructionsConfig = {
  enabled: true,
  aboutYou: '',
  responseStyle: '',
  traits: [],
};

export const PERSONALITY_TRAITS: Array<{ id: string; zh: string; en: string; promptZh: string; promptEn: string }> = [
  { id: 'concise', zh: '直接简洁', en: 'Concise & Direct', promptZh: '直奔核心结论，不寒暄不啰嗦', promptEn: 'Be direct and concise without filler' },
  { id: 'socratic', zh: '苏格拉底引导', en: 'Socratic Hints', promptZh: '优先通过启发式提问引导思考，再给出完整解答', promptEn: 'Guide with Socratic questions before giving the full answer' },
  { id: 'markscheme', zh: '考官踩分点', en: 'Mark Scheme Focus', promptZh: '解题时按 M1/A1/B1 得分点拆解并提示常见扣分陷阱', promptEn: 'Break down answers by exam mark scheme points and pitfalls' },
  { id: 'visual', zh: '多用交互可视化', en: 'Prefer Interactive Visuals', promptZh: '讲解物理和数学概念时主动嵌入 jackyun-viz 或 interactive 交互图', promptEn: 'Proactively include jackyun-viz or interactive visuals for STEM topics' },
  { id: 'bilingual_terms', zh: '保留英文术语', en: 'Keep English Terms', promptZh: '中文讲解时保留标准英文学术术语', promptEn: 'Keep standard English technical terms alongside explanations' },
  { id: 'verify_steps', zh: '每步验算单位', en: 'Verify Units & Steps', promptZh: '定量计算时显式检查量纲、单位与边界条件', promptEn: 'Explicitly verify units, dimensions, and boundary cases' },
];

export function loadCustomInstructions(): CustomInstructionsConfig {
  try {
    const raw = workspaceStorage.getItem(CUSTOM_INSTRUCTIONS_KEY);
    if (!raw) return DEFAULT_CUSTOM_INSTRUCTIONS;
    const parsed = JSON.parse(raw) as Partial<CustomInstructionsConfig>;
    return {
      enabled: parsed.enabled !== false,
      aboutYou: typeof parsed.aboutYou === 'string' ? parsed.aboutYou : '',
      responseStyle: typeof parsed.responseStyle === 'string' ? parsed.responseStyle : '',
      traits: Array.isArray(parsed.traits) ? parsed.traits.filter((t): t is string => typeof t === 'string') : [],
    };
  } catch {
    return DEFAULT_CUSTOM_INSTRUCTIONS;
  }
}

export function saveCustomInstructions(cfg: CustomInstructionsConfig): void {
  try {
    workspaceStorage.setItem(CUSTOM_INSTRUCTIONS_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatCustomInstructionsPrompt(cfg: CustomInstructionsConfig, isEn: boolean): string {
  if (!cfg.enabled) return '';
  const parts: string[] = [];
  if (cfg.aboutYou.trim()) {
    parts.push(isEn ? `About the user: ${cfg.aboutYou.trim()}` : `关于用户：${cfg.aboutYou.trim()}`);
  }
  const traitLines = cfg.traits
    .map((id) => PERSONALITY_TRAITS.find((t) => t.id === id))
    .filter(Boolean)
    .map((t) => (isEn ? t!.promptEn : t!.promptZh));
  if (traitLines.length > 0) {
    parts.push(isEn ? `Preferred traits: ${traitLines.join('; ')}` : `回复特质偏好：${traitLines.join('；')}`);
  }
  if (cfg.responseStyle.trim()) {
    parts.push(isEn ? `Response style: ${cfg.responseStyle.trim()}` : `自定义回复风格：${cfg.responseStyle.trim()}`);
  }
  if (parts.length === 0) return '';
  return isEn
    ? `\n\n[User Custom Instructions]\n${parts.join('\n')}`
    : `\n\n[用户全局自定义指令（Custom Instructions）]\n${parts.join('\n')}`;
}

export function CustomInstructionsModal({
  open,
  config,
  onSave,
  onClose,
  isEn,
}: {
  open: boolean;
  config: CustomInstructionsConfig;
  onSave: (next: CustomInstructionsConfig) => void;
  onClose: () => void;
  isEn: boolean;
}) {
  const [draft, setDraft] = useState<CustomInstructionsConfig>(config);

  useEffect(() => {
    if (open) setDraft(config);
  }, [open, config]);

  if (!open) return null;

  const toggleTrait = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      traits: prev.traits.includes(id) ? prev.traits.filter((x) => x !== id) : [...prev.traits, id],
    }));
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/12 bg-[#11131a] text-zinc-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
              <span className="material-icons-round text-[18px]">tune</span>
            </span>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isEn ? 'Custom Instructions' : '全局自定义指令（Custom Instructions）'}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {isEn ? 'Automatically applied across all new & existing chats.' : '对标 ChatGPT 个性化设置，自动生效于所有对话与悬浮快问。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <span className="material-icons-round text-[18px]">close</span>
          </button>
        </div>

        <div className="max-h-[72vh] space-y-4 overflow-y-auto p-5">
          <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-white">
                {isEn ? 'Enable Custom Instructions' : '启用全局自定义指令'}
              </div>
              <div className="text-[11px] text-zinc-400">
                {isEn ? 'Inject your background and style into every AI reply.' : '开启后每次提问自动附带你的学习背景与回复风格偏好。'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDraft((p) => ({ ...p, enabled: !p.enabled }))}
              className={`relative h-6 w-11 rounded-full transition-colors ${draft.enabled ? 'bg-indigo-500' : 'bg-white/15'}`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
                  draft.enabled ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-200">
              {isEn ? 'What should JackYun know about you?' : '希望 AI 了解关于你的哪些背景？'}
            </label>
            <textarea
              rows={3}
              value={draft.aboutYou}
              onChange={(e) => setDraft((p) => ({ ...p, aboutYou: e.target.value }))}
              placeholder={
                isEn
                  ? 'e.g. A-Level student studying CAIE Physics 9702, Edexcel Math & M1, CS, working on EPQ...'
                  : '例如：在读 A-Level（CAIE 物理 9702、Edexcel 数学与 M1、计算机、EPQ），偏好高效率直击考点…'
              }
              className="w-full rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-400/60 focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-zinc-200">
              {isEn ? 'Quick Response Traits' : '快捷风格标签'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PERSONALITY_TRAITS.map((t) => {
                const active = draft.traits.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTrait(t.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                      active
                        ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/50'
                        : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                    }`}
                  >
                    {isEn ? t.en : t.zh}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-200">
              {isEn ? 'How would you like JackYun to respond?' : '希望 AI 以什么方式回复你？'}
            </label>
            <textarea
              rows={3}
              value={draft.responseStyle}
              onChange={(e) => setDraft((p) => ({ ...p, responseStyle: e.target.value }))}
              placeholder={
                isEn
                  ? 'e.g. Use clear LaTeX, give concise takeaways first, include interactive visuals for physics/math...'
                  : '例如：先给核心结论再展开推导，公式用标准 LaTeX，物理数学题尽量给交互式可视化演示…'
              }
              className="w-full rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-400/60 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-white/[0.02] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/12 px-3.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
          >
            {isEn ? 'Cancel' : '取消'}
          </button>
          <button
            type="button"
            onClick={() => {
              saveCustomInstructions(draft);
              onSave(draft);
              onClose();
            }}
            className="rounded-xl bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
          >
            {isEn ? 'Save Instructions' : '保存指令'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  2. ChatGPT-style Projects (Dedicated Folders + Project Instructions)      */
/* -------------------------------------------------------------------------- */

export interface AiProjectItem {
  id: string;
  name: string;
  icon: string;
  color: string;
  instructions: string;
}

const PROJECTS_STORAGE_KEY = 'jackyun-ai-projects-v1';
const CONV_PROJECT_MAP_KEY = 'jackyun-ai-conv-project-map-v1';

export const DEFAULT_AI_PROJECTS: AiProjectItem[] = [
  {
    id: 'proj-physics',
    name: 'Physics 9702',
    icon: 'science',
    color: '#38bdf8',
    instructions: '当前处于 CAIE A-Level Physics 9702 项目空间：请保留标准英文物理术语，按 Mark Scheme 得分点拆解，并优先用 jackyun-viz 交互实验辅助讲解。',
  },
  {
    id: 'proj-math',
    name: 'Pure Math & M1',
    icon: 'functions',
    color: '#818cf8',
    instructions: '当前处于 Edexcel A-Level Math / M1 项目空间：请分步严谨推导，力学题明确受力与正方向，函数与微积分优先附带交互式图像演示。',
  },
  {
    id: 'proj-cs',
    name: 'A-Level CS',
    icon: 'terminal',
    color: '#34d399',
    instructions: '当前处于 A-Level Computer Science 项目空间：请结合考纲伪代码、复杂度分析与可运行代码示例讲解。',
  },
];

const PROJECT_ICON_OPTIONS = ['folder', 'science', 'functions', 'terminal', 'menu_book', 'architecture', 'sports_esports', 'edit_note'];
const PROJECT_COLOR_OPTIONS = ['#38bdf8', '#818cf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa'];

export function loadAiProjects(): AiProjectItem[] {
  try {
    const raw = workspaceStorage.getItem(PROJECTS_STORAGE_KEY);
    if (!raw) return DEFAULT_AI_PROJECTS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : DEFAULT_AI_PROJECTS;
  } catch {
    return DEFAULT_AI_PROJECTS;
  }
}

export function saveAiProjects(items: AiProjectItem[]): void {
  try {
    workspaceStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

export function loadConvProjectMap(): Record<string, string> {
  try {
    const raw = workspaceStorage.getItem(CONV_PROJECT_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveConvProjectMap(map: Record<string, string>): void {
  try {
    workspaceStorage.setItem(CONV_PROJECT_MAP_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function ProjectManagerModal({
  open,
  projects,
  editingId,
  onSaveProjects,
  onClose,
  isEn,
}: {
  open: boolean;
  projects: AiProjectItem[];
  editingId: string | null;
  onSaveProjects: (next: AiProjectItem[]) => void;
  onClose: () => void;
  isEn: boolean;
}) {
  const existing = editingId ? projects.find((p) => p.id === editingId) : null;
  const [name, setName] = useState(existing?.name || '');
  const [icon, setIcon] = useState(existing?.icon || 'folder');
  const [color, setColor] = useState(existing?.color || '#818cf8');
  const [instructions, setInstructions] = useState(existing?.instructions || '');

  useEffect(() => {
    if (!open) return;
    const cur = editingId ? projects.find((p) => p.id === editingId) : null;
    setName(cur?.name || '');
    setIcon(cur?.icon || 'folder');
    setColor(cur?.color || '#818cf8');
    setInstructions(cur?.instructions || '');
  }, [open, editingId, projects]);

  if (!open) return null;

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (existing) {
      const next = projects.map((p) => (p.id === existing.id ? { ...p, name: trimmed, icon, color, instructions } : p));
      saveAiProjects(next);
      onSaveProjects(next);
    } else {
      const next = [
        ...projects,
        { id: `proj-${Date.now()}`, name: trimmed, icon, color, instructions },
      ];
      saveAiProjects(next);
      onSaveProjects(next);
    }
    onClose();
  };

  const handleDelete = () => {
    if (!existing) return;
    const next = projects.filter((p) => p.id !== existing.id);
    saveAiProjects(next);
    onSaveProjects(next);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-white/12 bg-[#11131a] text-zinc-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-white">
            {existing
              ? (isEn ? 'Edit Project' : '编辑项目空间')
              : (isEn ? 'New Project' : '新建项目空间（Projects）')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <span className="material-icons-round text-[17px]">close</span>
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">
              {isEn ? 'Project Name' : '项目名称'}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isEn ? 'e.g. EPQ Research, Physics 9702' : '例如：EPQ 论文、Physics 9702、SALTLINE'}
              className="w-full rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-400/60 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-zinc-300">{isEn ? 'Icon' : '图标'}</div>
              <div className="flex flex-wrap gap-1.5">
                {PROJECT_ICON_OPTIONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setIcon(ic)}
                    className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
                      icon === ic ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/50' : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                    }`}
                  >
                    <span className="material-icons-round text-[16px]">{ic}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-zinc-300">{isEn ? 'Accent' : '主题色'}</div>
              <div className="flex flex-wrap gap-2 pt-1">
                {PROJECT_COLOR_OPTIONS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    style={{ backgroundColor: c }}
                    className={`h-6 w-6 rounded-full transition-transform ${
                      color === c ? 'scale-110 ring-2 ring-white' : 'opacity-65 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">
              {isEn ? 'Project Instructions' : '项目专属指令（自动注入该项目下所有对话）'}
            </label>
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={isEn ? 'Dedicated system instructions for chats in this project…' : '输入该项目专属的学科要求、评分标准或输出规范…'}
              className="w-full rounded-xl border border-white/12 bg-black/30 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-400/60 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/10 bg-white/[0.02] px-5 py-3">
          {existing ? (
            <button
              type="button"
              onClick={handleDelete}
              className="rounded-xl px-3 py-1.5 text-xs text-rose-400 hover:bg-rose-500/15"
            >
              {isEn ? 'Delete' : '删除项目'}
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/12 px-3.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
            >
              {isEn ? 'Cancel' : '取消'}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!name.trim()}
              className="rounded-xl bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
            >
              {isEn ? 'Save' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  3. ChatGPT-style Highlight-to-Quote Floating Popover                      */
/* -------------------------------------------------------------------------- */

export function SelectionQuotePopover({
  containerRef,
  onQuoteAsk,
  onVisualizeSelection,
  isEn,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  onQuoteAsk: (selectedText: string) => void;
  onVisualizeSelection: (selectedText: string) => void;
  isEn: boolean;
}) {
  const [popup, setPopup] = useState<{ text: string; top: number; left: number } | null>(null);

  useEffect(() => {
    const handleMouseUp = () => {
      window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setPopup(null);
          return;
        }
        const text = sel.toString().trim();
        if (text.length < 4 || text.length > 600) {
          setPopup(null);
          return;
        }
        const container = containerRef.current;
        if (!container || !container.contains(sel.anchorNode)) {
          setPopup(null);
          return;
        }
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) {
          setPopup(null);
          return;
        }
        setPopup({
          text,
          top: Math.max(56, rect.top - 44),
          left: Math.max(96, Math.min(window.innerWidth - 140, rect.left + rect.width / 2)),
        });
      }, 10);
    };

    const handleClear = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest?.('[data-jy-quote-popover="1"]')) return;
      setPopup(null);
    };

    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('mousedown', handleClear);
    window.addEventListener('scroll', handleClear, true);
    return () => {
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('mousedown', handleClear);
      window.removeEventListener('scroll', handleClear, true);
    };
  }, [containerRef]);

  if (!popup) return null;

  return (
    <div
      data-jy-quote-popover="1"
      style={{ top: `${popup.top}px`, left: `${popup.left}px` }}
      className="fixed z-[92] -translate-x-1/2 flex items-center gap-1 rounded-full border border-white/15 bg-[#161922]/95 px-1.5 py-1 text-[11px] font-medium text-zinc-100 shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-xl"
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onQuoteAsk(popup.text);
          window.getSelection()?.removeAllRanges();
          setPopup(null);
        }}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-zinc-100 transition-colors hover:bg-white/12"
      >
        <span className="material-icons-round text-[14px] text-sky-400">format_quote</span>
        <span>{isEn ? 'Ask JackYun' : '引用追问'}</span>
      </button>
      <span className="h-3.5 w-px bg-white/12" />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onVisualizeSelection(popup.text);
          window.getSelection()?.removeAllRanges();
          setPopup(null);
        }}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-indigo-200 transition-colors hover:bg-indigo-500/20"
      >
        <span className="material-icons-round text-[14px] text-indigo-400">tune</span>
        <span>{isEn ? 'Visualize' : '交互图解'}</span>
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  4. Instant Interactive Lab Launcher (12 Built-in Offline + AI Labs)       */
/* -------------------------------------------------------------------------- */

export interface LabCatalogEntry {
  type: string;
  category: 'waves' | 'mechanics' | 'math';
  titleZh: string;
  titleEn: string;
  formula: string;
  descZh: string;
  descEn: string;
  promptZh: string;
  promptEn: string;
  params?: Record<string, number | string>;
}

export const INTERACTIVE_LAB_CATALOG: LabCatalogEntry[] = [
  {
    type: 'malus_law',
    category: 'waves',
    titleZh: '马吕斯定律与偏振',
    titleEn: "Malus's Law Polarization",
    formula: 'I = I₀ cos²θ',
    descZh: '旋转检偏器角度 θ，观察波形振幅与透射光强实时变化',
    descEn: 'Rotate analyzer angle θ and observe wave amplitude & transmitted intensity',
    promptZh: '请用 jackyun-viz（type: malus_law）交互实验直观讲解偏振与马吕斯定律，并列出 CAIE 9702 常见考点。',
    promptEn: "Explain polarization and Malus's Law with a jackyun-viz (malus_law) lab and key exam points.",
    params: { angle: 45, i0: 100 },
  },
  {
    type: 'doppler_effect',
    category: 'waves',
    titleZh: '多普勒效应动态波前',
    titleEn: 'Doppler Effect Wavefronts',
    formula: 'f₀ = f_s · v / (v ∓ v_s)',
    descZh: '调节波源速度与频率，实时观察波前压缩拉伸与前后频移',
    descEn: 'Adjust source velocity & frequency to see wavefront compression and shift',
    promptZh: '请用 jackyun-viz（type: doppler_effect）交互实验讲解多普勒效应的物理机制与公式正负号判断技巧。',
    promptEn: 'Explain the Doppler effect using a jackyun-viz (doppler_effect) lab and sign conventions.',
    params: { mach: 0.45, fs: 440 },
  },
  {
    type: 'wave_superposition',
    category: 'waves',
    titleZh: '波的叠加与干涉',
    titleEn: 'Wave Superposition & Beats',
    formula: 'y = y₁ + y₂',
    descZh: '调节双波相位差 Δφ 与频率比，直观对比相长、相消与拍频',
    descEn: 'Vary phase difference Δφ and frequency ratio for constructive, destructive & beats',
    promptZh: '请用 jackyun-viz（type: wave_superposition）交互实验讲解波的叠加原理、相位差与相干条件。',
    promptEn: 'Explain wave superposition, phase difference, and coherence with a jackyun-viz (wave_superposition) lab.',
    params: { a1: 1, a2: 1, phase: 0, freqRatio: 1 },
  },
  {
    type: 'double_slit',
    category: 'waves',
    titleZh: '杨氏双缝干涉',
    titleEn: "Young's Double-Slit",
    formula: 'Δy = λD / d',
    descZh: '拖动可见光波长 λ（380–700nm 真实光谱色）、缝距 d 与屏距 D',
    descEn: 'Scrub visible wavelength λ (380–700nm), slit spacing d, and screen distance D',
    promptZh: '请用 jackyun-viz（type: double_slit）交互实验讲解杨氏双缝干涉条纹间距与光程差推导。',
    promptEn: "Explain Young's double-slit fringe spacing and path difference with a jackyun-viz (double_slit) lab.",
    params: { lambda: 550, d: 0.5, L: 2.0 },
  },
  {
    type: 'shm_oscillator',
    category: 'mechanics',
    titleZh: '简谐振动（SHM）与能量',
    titleEn: 'Simple Harmonic Motion',
    formula: 'a = -ω²x',
    descZh: '弹簧振子实时动画 + 位移波形 + 动能/势能实时守恒柱状图',
    descEn: 'Animated spring oscillator with displacement wave and live KE/PE bars',
    promptZh: '请用 jackyun-viz（type: shm_oscillator）交互实验讲解简谐振动的定义、相位关系与能量转换。',
    promptEn: 'Explain SHM defining equation, phase relationships, and energy interchange with a jackyun-viz (shm_oscillator) lab.',
    params: { amplitude: 1.2, omega: 2.5, mass: 1.0 },
  },
  {
    type: 'vector_forces',
    category: 'mechanics',
    titleZh: '斜面受力分解与摩擦',
    titleEn: 'Inclined Plane Forces',
    formula: 'F_net = mg sinθ - μmg cosθ',
    descZh: '调节倾角 θ、质量与摩擦因数 μ，实时绘制各力矢量与加速度',
    descEn: 'Adjust incline angle θ, mass, and friction μ with live force vectors and acceleration',
    promptZh: '请用 jackyun-viz（type: vector_forces）交互实验讲解斜面受力正交分解与静/动摩擦力临界条件。',
    promptEn: 'Explain inclined plane force resolution and static/kinetic friction threshold with a jackyun-viz (vector_forces) lab.',
    params: { angle: 30, mass: 5, mu: 0.25 },
  },
  {
    type: 'projectile_motion',
    category: 'mechanics',
    titleZh: '平抛与斜抛运动',
    titleEn: 'Projectile Motion',
    formula: 'R = v₀² sin(2θ) / g',
    descZh: '拖拽初速度、抛射角与时间切片 t/T，查看实时速度分解 (vₓ, vᵧ)',
    descEn: 'Scrub launch velocity, angle, gravity, and time t/T with live velocity components',
    promptZh: '请用 jackyun-viz（type: projectile_motion）交互实验讲解斜抛运动的水平/竖直独立性与最大射程推导。',
    promptEn: 'Explain projectile motion independence of components and range formula with a jackyun-viz (projectile_motion) lab.',
    params: { v0: 24, angle: 45, g: 9.81, h0: 0 },
  },
  {
    type: 'rc_circuit',
    category: 'mechanics',
    titleZh: 'RC 充放电电路',
    titleEn: 'RC Charging Circuit',
    formula: 'τ = RC',
    descZh: '切换充电/放电模式，观察时间常数 τ 处 63.2% / 36.8% 指数规律',
    descEn: 'Toggle charging/discharging and inspect time constant τ exponential curves',
    promptZh: '请用 jackyun-viz（type: rc_circuit）交互实验讲解电容 RC 充放电指数曲线与时间常数 τ 的物理意义。',
    promptEn: 'Explain RC capacitor charging/discharging and time constant τ with a jackyun-viz (rc_circuit) lab.',
    params: { r: 10, c: 220, v0: 12 },
  },
  {
    type: 'function_transform',
    category: 'math',
    titleZh: '函数图像变换',
    titleEn: 'Function Transformations',
    formula: 'g(x) = a·f(b(x - c)) + d',
    descZh: '支持 sin/cos/x²/x³/eˣ/|x|，拖动 a, b, c, d 实时对比原函数虚线',
    descEn: 'Compare f(x) vs a·f(b(x-c))+d across trig, polynomial, and exponential curves',
    promptZh: '请用 jackyun-viz（type: function_transform）交互实验讲解函数平移、伸缩与对称变换的顺序口诀。',
    promptEn: 'Explain function translations, stretches, and reflections order with a jackyun-viz (function_transform) lab.',
    params: { fn: 'sin', a: 1.5, b: 1, c: 0, d: 0 },
  },
  {
    type: 'derivative_tangent',
    category: 'math',
    titleZh: '导数与切线斜率',
    titleEn: 'Derivative & Tangent',
    formula: "f'(x₀) = lim [f(x₀+h)-f(x₀)]/h",
    descZh: '拖动切点 x₀ 与割线增量 h→0，直观看到割线收敛为切线',
    descEn: 'Move x₀ and shrink secant step h→0 to see secant converge to tangent line',
    promptZh: '请用 jackyun-viz（type: derivative_tangent）交互实验讲解导数的几何意义与第一原理（First Principles）求导。',
    promptEn: 'Explain differentiation from first principles and tangent slope with a jackyun-viz (derivative_tangent) lab.',
    params: { fn: 'cubic', x0: 1 },
  },
  {
    type: 'normal_distribution',
    category: 'math',
    titleZh: '正态分布与 Z 分数',
    titleEn: 'Normal Distribution',
    formula: 'Z = (X - μ) / σ',
    descZh: '拖动均值 μ、标准差 σ 与区间 [a, b]，实时计算阴影面积概率',
    descEn: 'Adjust μ, σ, and interval [a, b] to compute exact shaded probability P(a ≤ X ≤ b)',
    promptZh: '请用 jackyun-viz（type: normal_distribution）交互实验讲解正态分布标准化 Z-Score 与查表技巧。',
    promptEn: 'Explain normal distribution standardization (Z-score) and interval probabilities with a jackyun-viz (normal_distribution) lab.',
    params: { mu: 0, sigma: 1, a: -1, b: 1 },
  },
];

export function InteractiveLabLauncherModal({
  open,
  onClose,
  onInsertOfflineLab,
  onAskAiWithLab,
  isEn,
}: {
  open: boolean;
  onClose: () => void;
  onInsertOfflineLab: (lab: LabCatalogEntry) => void;
  onAskAiWithLab: (lab: LabCatalogEntry) => void;
  isEn: boolean;
}) {
  const [cat, setCat] = useState<'all' | 'waves' | 'mechanics' | 'math'>('all');
  const [query, setQuery] = useState('');

  if (!open) return null;

  const filtered = INTERACTIVE_LAB_CATALOG.filter((item) => {
    if (cat !== 'all' && item.category !== cat) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.titleZh.toLowerCase().includes(q) ||
      item.titleEn.toLowerCase().includes(q) ||
      item.formula.toLowerCase().includes(q) ||
      item.descZh.toLowerCase().includes(q)
    );
  });

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#11131a] text-zinc-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
              <span className="material-icons-round text-[18px]">tune</span>
            </span>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isEn ? 'Interactive STEM Labs' : '交互式物理 / 数学实验室'}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {isEn ? 'Launch any lab instantly offline or let AI explain it step-by-step.' : '一键零延迟打开离线交互实验，或让 AI 结合实验分步讲解。'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <span className="material-icons-round text-[18px]">close</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-white/8 px-5 py-2.5">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', zh: '全部', en: 'All' },
                { id: 'waves', zh: '波动与光学', en: 'Waves & Optics' },
                { id: 'mechanics', zh: '力学与电路', en: 'Mechanics & RC' },
                { id: 'math', zh: '数学与统计', en: 'Math & Stats' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCat(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  cat === tab.id ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/40' : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                }`}
              >
                {isEn ? tab.en : tab.zh}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? 'Filter labs…' : '搜索实验或公式…'}
            className="ml-auto h-7 w-44 rounded-lg border border-white/10 bg-black/30 px-2.5 text-[11px] text-white placeholder:text-zinc-500 focus:border-indigo-400/50 focus:outline-none"
          />
        </div>

        <div className="grid flex-1 gap-2.5 overflow-y-auto p-4 sm:grid-cols-2">
          {filtered.map((lab) => (
            <div
              key={lab.type}
              className="flex flex-col justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3.5 transition-colors hover:border-indigo-400/35 hover:bg-white/[0.05]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[13px] font-semibold text-white">
                    {isEn ? lab.titleEn : lab.titleZh}
                  </div>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-indigo-300">{lab.formula}</div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                  {isEn ? lab.descEn : lab.descZh}
                </p>
              </div>
              <div className="mt-3 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onInsertOfflineLab(lab);
                    onClose();
                  }}
                  className="flex-1 rounded-lg bg-indigo-500/25 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-200 ring-1 ring-indigo-400/40 transition-colors hover:bg-indigo-500/35"
                >
                  {isEn ? 'Open Now' : '直接打开实验'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAskAiWithLab(lab);
                    onClose();
                  }}
                  className="rounded-lg bg-white/8 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/15"
                >
                  {isEn ? 'AI Explain' : 'AI 边讲边演'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  5. Smart Contextual One-Click Follow-Up Chips                             */
/* -------------------------------------------------------------------------- */

export function SmartFollowUpChips({
  lastContent,
  disabled,
  onSelectPrompt,
  isEn,
}: {
  lastContent: string;
  disabled?: boolean;
  onSelectPrompt: (prompt: string) => void;
  isEn: boolean;
}) {
  const chips = React.useMemo(() => {
    const text = String(lastContent || '');
    const hasViz = /```(?:jackyun-viz|viz|interactive)/i.test(text);
    const hasQuiz = /```(?:jackyun-quiz|quiz)/i.test(text);
    const hasStem = /\$|\\frac|\\cos|\\sin|\\int|物理|数学|导数|偏振|多普勒|干涉|受力|电路|概率|正态|velocity|force|wave|integral/i.test(text);
    const hasCode = /```(?:python|py|ts|tsx|js|jsx|cpp|java|sql|rust)/i.test(text);

    if (hasViz) {
      return isEn
        ? [
            { icon: 'quiz', label: 'Quiz me on this', prompt: 'Create a 2-question interactive quiz (jackyun-quiz) to test my intuition on the visualization above.' },
            { icon: 'functions', label: 'Derive the formula', prompt: 'Show the clean step-by-step mathematical derivation behind this visualization.' },
            { icon: 'school', label: 'Exam-style question', prompt: 'Give me one A-Level exam-style question applying this concept, with mark scheme points.' },
          ]
        : [
            { icon: 'quiz', label: '出 2 道配套随堂自测', prompt: '基于上面这个交互实验，用 jackyun-quiz 出 2 道能检验直觉的随堂自测题。' },
            { icon: 'functions', label: '推导核心公式', prompt: '把上面交互实验背后的核心公式与量纲/单位推导清晰写出来。' },
            { icon: 'school', label: '举一道真题应用', prompt: '给我一道 A-Level 考试风格的真题应用例题，并标出 M1/A1/B1 得分点。' },
          ];
    }

    if (hasQuiz) {
      return isEn
        ? [
            { icon: 'tune', label: 'Explain with interactive visual', prompt: 'Explain the trickiest concept from that quiz using an inline interactive visualization.' },
            { icon: 'trending_up', label: 'Harder follow-up quiz', prompt: 'Give me 2 harder follow-up questions (jackyun-quiz) targeting common exam traps.' },
          ]
        : [
            { icon: 'tune', label: '用交互图讲透易错点', prompt: '把刚才自测里最容易错的概念，用对话内交互式可视化直观演示一遍。' },
            { icon: 'trending_up', label: '再来 2 道进阶变式题', prompt: '针对刚才的知识点，再用 jackyun-quiz 出 2 道更高难度的考试陷阱变式题。' },
          ];
    }

    if (hasStem) {
      return isEn
        ? [
            { icon: 'tune', label: 'Interactive visual', prompt: 'Turn this concept into an inline interactive visualization with draggable sliders.' },
            { icon: 'quiz', label: '3-question quiz', prompt: 'Give me a 3-question interactive quiz (jackyun-quiz) to check my understanding.' },
            { icon: 'school', label: 'Mark scheme summary', prompt: 'Summarize the exact exam mark scheme keywords and common pitfalls to avoid.' },
            { icon: 'lightbulb', label: 'Simpler intuition', prompt: 'Explain this again with a much simpler everyday intuition.' },
          ]
        : [
            { icon: 'tune', label: '用交互图直观演示', prompt: '把刚才讲的这个概念做成一个可拖动滑块的对话内交互式可视化演示。' },
            { icon: 'quiz', label: '出 3 题随堂自测', prompt: '围绕刚才的内容，用 jackyun-quiz 出 3 道互动自测题检验我是否真懂了。' },
            { icon: 'school', label: '考官踩分点速记', prompt: '把这部分内容提炼成可直接背诵的考官得分关键词与常见扣分陷阱。' },
            { icon: 'lightbulb', label: '大白话再讲一遍', prompt: '用更通俗的费曼大白话加一个生活类比重新讲一遍核心本质。' },
          ];
    }

    if (hasCode) {
      return isEn
        ? [
            { icon: 'speed', label: 'Complexity & edge cases', prompt: 'Analyze the time/space complexity and edge cases of this code.' },
            { icon: 'quiz', label: 'Test my understanding', prompt: 'Create a 2-question interactive quiz (jackyun-quiz) on how this code works.' },
            { icon: 'auto_fix_high', label: 'Simplify & optimize', prompt: 'Show a cleaner, more idiomatic or optimized version of this implementation.' },
          ]
        : [
            { icon: 'speed', label: '复杂度与边界陷阱', prompt: '分析这段代码的时间/空间复杂度，以及容易踩坑的边界条件。' },
            { icon: 'quiz', label: '出题考考我', prompt: '围绕这段代码的执行逻辑，用 jackyun-quiz 出 2 道自测题考考我。' },
            { icon: 'auto_fix_high', label: '精简优化版本', prompt: '给出一个更简洁、可读性更高的优化版本并说明改动点。' },
          ];
    }

    return isEn
      ? [
          { icon: 'summarize', label: '3-bullet takeaway', prompt: 'Distill the above into 3 crisp bullet takeaways I can remember.' },
          { icon: 'lightbulb', label: 'Concrete example', prompt: 'Give one concrete real-world example illustrating this.' },
          { icon: 'quiz', label: 'Quick check-in quiz', prompt: 'Give me a quick 2-question interactive quiz (jackyun-quiz) on this.' },
        ]
      : [
          { icon: 'summarize', label: '提炼 3 条速记要点', prompt: '把上面的内容浓缩成 3 条最核心、最好记的要点。' },
          { icon: 'lightbulb', label: '举个具体例子', prompt: '举一个具体、直观的实际例子来帮助我加深印象。' },
          { icon: 'quiz', label: '出 2 题快速自测', prompt: '围绕刚才的内容用 jackyun-quiz 出 2 道快速自测题。' },
        ];
  }, [lastContent, isEn]);

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      {chips.map((c) => (
        <button
          key={c.label}
          type="button"
          disabled={disabled}
          onClick={() => onSelectPrompt(c.prompt)}
          className="inline-flex items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1 text-[11px] font-medium text-[var(--foreground)]/80 shadow-[var(--surface-shadow)] backdrop-blur-xl transition-all hover:-translate-y-0.5 hover:border-indigo-400/45 hover:bg-indigo-500/15 hover:text-[var(--foreground)] disabled:opacity-40"
        >
          <span className="material-icons-round text-[13px] text-indigo-400/90">{c.icon}</span>
          <span>{c.label}</span>
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  6. Single-Chat Clean Print / Save-as-PDF Exporter                         */
/* -------------------------------------------------------------------------- */

export function exportConversationToPrintPdf(
  title: string,
  messages: Array<{ role: string; content: string; modelName?: string }>,
  isEn: boolean,
): void {
  if (typeof window === 'undefined' || !messages.length) return;
  const escapeHtml = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const blocks = messages
    .map((m) => {
      const who = m.role === 'user' ? (isEn ? 'You' : '你') : (m.modelName || 'JackYun AI');
      const body = escapeHtml(m.content).replace(/\n/g, '<br/>');
      return `<div class="msg ${m.role === 'user' ? 'user' : 'ai'}"><div class="who">${escapeHtml(who)}</div><div class="body">${body}</div></div>`;
    })
    .join('');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;max-width:780px;margin:32px auto;padding:0 24px;color:#111827;line-height:1.65;}
    h1{font-size:20px;margin:0 0 6px;}
    .meta{font-size:12px;color:#6b7280;margin-bottom:24px;border-bottom:1px solid #e5e7eb;padding-bottom:12px;}
    .msg{margin-bottom:18px;padding:12px 16px;border-radius:12px;page-break-inside:avoid;}
    .msg.user{background:#f3f4f6;border:1px solid #e5e7eb;}
    .msg.ai{background:#ffffff;border:1px solid #dbeafe;}
    .who{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#4f46e5;margin-bottom:6px;}
    .body{font-size:13.5px;white-space:pre-wrap;word-break:break-word;}
    @media print{body{margin:0;padding:12px;}}
  </style></head><body><h1>${escapeHtml(title)}</h1><div class="meta">JackYun Desktop AI · ${new Date().toLocaleString()}</div>${blocks}<script>window.onload=function(){setTimeout(function(){window.print();},180);};</script></body></html>`;

  const win = window.open('', '_blank', 'width=860,height=720');
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
  }
}

/* -------------------------------------------------------------------------- */
/*  7. ChatGPT-style Command Palette & Quick Switcher (⌘⇧K)                   */
/* -------------------------------------------------------------------------- */

export interface CommandPaletteAction {
  id: string;
  label: string;
  sub?: string;
  icon: string;
  group: 'action' | 'chat' | 'lab' | 'project';
  run: () => void;
}

export function CommandPaletteModal({
  open,
  onClose,
  conversations,
  projects,
  onSelectConversation,
  onSelectProject,
  onOpenLabOffline,
  quickActions,
  isEn,
}: {
  open: boolean;
  onClose: () => void;
  conversations: Array<{ id: string; title: string; updatedAt: string; messages: Array<{ content: string }> }>;
  projects: AiProjectItem[];
  onSelectConversation: (id: string) => void;
  onSelectProject: (id: string) => void;
  onOpenLabOffline: (lab: LabCatalogEntry) => void;
  quickActions: Array<{ id: string; label: string; sub?: string; icon: string; run: () => void }>;
  isEn: boolean;
}) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
    }
  }, [open]);

  const items = React.useMemo<CommandPaletteAction[]>(() => {
    const q = query.trim().toLowerCase();
    const out: CommandPaletteAction[] = [];

    for (const a of quickActions) {
      if (!q || a.label.toLowerCase().includes(q) || (a.sub || '').toLowerCase().includes(q)) {
        out.push({ ...a, group: 'action' });
      }
    }
    for (const p of projects) {
      if (!q || p.name.toLowerCase().includes(q)) {
        out.push({
          id: `proj-${p.id}`,
          label: `${isEn ? 'Project:' : '切换项目：'}${p.name}`,
          sub: p.instructions ? p.instructions.slice(0, 48) : undefined,
          icon: p.icon || 'folder',
          group: 'project',
          run: () => onSelectProject(p.id),
        });
      }
    }
    for (const lab of INTERACTIVE_LAB_CATALOG) {
      const title = isEn ? lab.titleEn : lab.titleZh;
      if (!q || title.toLowerCase().includes(q) || lab.formula.toLowerCase().includes(q)) {
        out.push({
          id: `lab-${lab.type}`,
          label: `${isEn ? 'Open Lab:' : '打开实验：'}${title}`,
          sub: lab.formula,
          icon: 'tune',
          group: 'lab',
          run: () => onOpenLabOffline(lab),
        });
      }
    }
    for (const c of conversations.slice(0, 40)) {
      const hitTitle = c.title.toLowerCase().includes(q);
      const hitBody = q.length >= 2 && c.messages.some((m) => m.content.toLowerCase().includes(q));
      if (!q || hitTitle || hitBody) {
        out.push({
          id: `chat-${c.id}`,
          label: c.title || (isEn ? 'Untitled Chat' : '未命名对话'),
          sub: `${c.messages.length} ${isEn ? 'messages' : '条消息'}`,
          icon: 'chat_bubble_outline',
          group: 'chat',
          run: () => onSelectConversation(c.id),
        });
      }
    }
    return out.slice(0, 24);
  }, [query, quickActions, projects, conversations, isEn, onSelectConversation, onSelectProject, onOpenLabOffline]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[98] flex items-start justify-center bg-black/70 px-4 pt-[12vh] backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/15 bg-[#11131a] text-zinc-100 shadow-[0_24px_72px_rgba(0,0,0,0.65)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-white/10 px-4 py-3">
          <span className="material-icons-round text-[18px] text-indigo-400">search</span>
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((i) => (items.length ? (i + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
              } else if (e.key === 'Enter' && items[cursor]) {
                e.preventDefault();
                items[cursor].run();
                onClose();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder={isEn ? 'Search chats, interactive labs, projects, or commands…' : '搜索全部历史对话、12 个交互实验、项目空间或快捷命令…'}
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 outline-none"
          />
          <kbd className="rounded-md border border-white/12 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">ESC</kbd>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              {isEn ? 'No matching chats or commands.' : '没有找到匹配的会话、实验或命令。'}
            </div>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setCursor(idx)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                  idx === cursor ? 'bg-indigo-500/20 text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                }`}
              >
                <span className="material-icons-round text-[17px] text-indigo-300">{item.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium">{item.label}</div>
                  {item.sub && <div className="truncate text-[10.5px] text-zinc-400">{item.sub}</div>}
                </div>
                <span className="rounded-md bg-white/6 px-1.5 py-0.5 text-[10px] text-zinc-400">
                  {item.group === 'action'
                    ? (isEn ? 'Command' : '指令')
                    : item.group === 'lab'
                      ? (isEn ? 'Lab' : '实验')
                      : item.group === 'project'
                        ? (isEn ? 'Project' : '项目')
                        : (isEn ? 'Chat' : '对话')}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}


