'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import DesktopMarkdownRenderer from './desktop-markdown-renderer';

export interface LocalModelDetail {
  id: string;
  state: 'loaded' | 'not-loaded' | 'unknown';
  kind: 'chat' | 'vision' | 'embedding' | 'unknown';
  supportsVision?: boolean;
}

export interface LocalServerInfo {
  id: string;
  name: string;
  port: number;
  protocol: 'openai' | 'ollama';
  online: boolean;
  status?: 'ready' | 'online_no_models' | 'offline' | 'error';
  models: string[];
  modelDetails?: LocalModelDetail[];
  embeddingModels?: string[];
}

export type VisionCapability = 'yes' | 'no' | 'unknown';
export type ThinkingEffort = 'off' | 'low' | 'medium' | 'high';

export interface SavedApiProfile {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  visionCapability?: VisionCapability;
  apiKey?: string;
  apiKeyMasked?: string;
  apiKeyStorage?: 'keychain' | 'local-file';
  hasApiKey?: boolean;
}

export interface DesktopModelOption {
  key: string;
  kind: 'local' | 'profile' | 'companion';
  displayName: string;
  providerName: string;
  modelSpec: string;
  description: string;
  stateTag?: string;
  supportsVision?: boolean;
  visionCapability: VisionCapability;
  profile?: SavedApiProfile;
  companionProvider?: string;
  companionOnline?: boolean;
  companionTabOpen?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind?: 'text' | 'image';
  content: string;
  dataUrl?: string;
  truncated?: boolean;
  originalChars?: number;
  includedChars?: number;
  encodedBytes?: number;
}

export interface AttachmentReportItem {
  name: string;
  status: 'added' | 'truncated' | 'skipped';
  reason: string;
}

export interface DraftEntry {
  text: string;
  attachments: Attachment[];
}

export interface ToolTraceItem {
  step: number;
  call: { name: string; args: Record<string, unknown> };
  output: {
    tool: string;
    approvalId?: string;
    owner?: string;
    durationMs?: number;
    result?: unknown;
    error?: string;
    pendingApproval?: boolean;
    summary?: string;
    rejected?: boolean;
  };
}

export interface MessageVersion {
  content: string;
  reasoning?: string;
  modelName?: string;
  elapsedMs?: number;
  charsPerSec?: number;
}

export interface PromptSkillItem {
  id: string;
  name: string;
  command: string;
  description: string;
  category: string;
  enabled: boolean;
  body: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  isContextDivider?: boolean;
  failed?: boolean;
  status?: 'complete' | 'streaming' | 'stopped' | 'interrupted' | 'error';
  finishReason?: string;
  errorMessage?: string;
  modelName?: string;
  attachments?: Array<{ name: string; size: number; content?: string }>;
  images?: Array<{ name: string; dataUrl: string }>;
  elapsedMs?: number;
  charsPerSec?: number;
  toolTrace?: ToolTraceItem[];
  ragCitations?: Array<{ docTitle: string; filename: string; pageHint: number; chunkIndex: number; citation: string; score: number }>;
  versions?: MessageVersion[];
  activeVersion?: number;
  createdAt?: string;
}

export interface ConversationSettings {
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  enableThinking?: boolean;
  thinkingEffort?: ThinkingEffort;
  historyTurns?: number;
  companionUrl?: string;
  companionProvider?: string;
}

export interface Conversation {
  id: string;
  title: string;
  pinned?: boolean;
  archived?: boolean;
  modelKey?: string;
  settings?: ConversationSettings;
  messages: Message[];
  updatedAt: string;
}

export interface StudyContextSummary {
  timetable: { current: string | null; next: string | null; todayCount: number } | null;
  cues: { total: number; dueCount: number };
  promptSnippet: string;
}

export const STORAGE_KEY = 'jackyun-ai-workspace-chats-v2';
export const DRAFTS_STORAGE_KEY = 'jackyun-ai-workspace-drafts-v2';
export const LEGACY_DRAFTS_STORAGE_KEY = 'jackyun-ai-workspace-drafts-v1';
export const DEFAULT_MODEL_STORAGE_KEY = 'jackyun-ai-default-model-v1';
export const MAX_ATTACHMENTS = 20;
export const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
export const MAX_TEXT_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_RICH_DOC_BYTES = 100 * 1024 * 1024;
export const MAX_TEXT_CHARS = 64_000;
export const MAX_TOTAL_PAYLOAD_BYTES = 150 * 1024 * 1024;
export const RICH_DOC_EXT_RE = /\.(pdf|docx|pptx|xlsx|xls|rtf|doc|html|htm|odt|ods|odp|epub|ipynb)$/i;

export async function readImageAsOptimizedDataUrl(file: File, maxDim = 2560, compressThresholdBytes = 5 * 1024 * 1024): Promise<string> {
  const readRaw = () =>
    new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });

  // Keep animated GIF, SVG, or small images untouched
  const lowerType = (file.type || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();
  if (
    lowerType === 'image/gif' ||
    lowerType === 'image/svg+xml' ||
    lowerName.endsWith('.gif') ||
    lowerName.endsWith('.svg') ||
    file.size <= compressThresholdBytes
  ) {
    return readRaw();
  }

  // For huge raster photos (e.g. 12-50MB 48MP photos), downscale smoothly on canvas to crisp 2560px JPEG
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode failed'));
        el.src = objectUrl;
      });
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return readRaw();
      const scale = Math.min(1, maxDim / Math.max(w, h));
      const tw = Math.max(1, Math.round(w * scale));
      const th = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) return readRaw();
      ctx.drawImage(img, 0, 0, tw, th);
      const out = canvas.toDataURL('image/jpeg', 0.9);
      if (out && out.startsWith('data:image/')) return out;
      return readRaw();
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return readRaw();
  }
}

export function estimateAttachmentBytes(a: Attachment): number {
  if (typeof a.encodedBytes === 'number' && a.encodedBytes > 0) return a.encodedBytes;
  if (a.kind === 'image' && a.dataUrl) return a.dataUrl.length;
  return new TextEncoder().encode(a.content || '').length;
}

export function formatBytesMB(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

export const API_PRESETS = [
  { name: 'DeepSeek Flash', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
  { name: 'DeepSeek V4 Pro', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  { name: '智谱 BigModel', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
];

export const ROLE_PRESETS = [
  {
    id: 'physics9702',
    label: 'CAIE Physics 9702',
    prompt: '你是 CAIE AS & A-Level Physics (9702) 金牌考官。请用中文清晰讲解并保留标准英文物理术语，按 Mark Scheme 的 M1/A1/B1 得分点拆解步骤，公式使用标准 LaTeX，最后点出常见扣分点与单位陷阱。',
  },
  {
    id: 'edexcelmath',
    label: 'Edexcel Math / M1',
    prompt: '你是 Edexcel A-Level Mathematics（含 Pure Math 与 Mechanics 1）导师。请用中文分步推导并搭配标准英文数学术语，力学题先列受力分析与正方向约定，公式使用标准 LaTeX，最后给出验算与边界条件检查。',
  },
  {
    id: 'alevelcs',
    label: 'A-Level CS',
    prompt: '你是 A-Level Computer Science 导师与系统工程师。请用中文讲透原理并保留标准英文考纲术语（Pseudocode、Big-O、架构、网络与数据库），给出可直接背诵的得分关键词与代码实现。',
  },
  {
    id: 'ielts',
    label: 'IELTS 7.5+ 考官',
    prompt: '你是资深雅思写作与阅读考官。请从 Task Response、Coherence、Lexical Resource、Grammar 四个维度精准批改，并给出可直接套用的地道高分替换句。',
  },
  {
    id: 'epq',
    label: 'EPQ 学术审稿',
    prompt: '你是英国 EPQ（Extended Project Qualification）学术指导老师。请检查论证严谨性、文献批判深度（Critical Evaluation）与学术英语表达，指出论点漏洞并给出可执行修改建议。',
  },
  {
    id: 'cue',
    label: '错题深度拆解',
    prompt: '请帮我定位这道错题的根本知识漏洞、提炼通用解题模板，并出 2 道由浅入深的同类变式题（附标准答案与得分点解析）。',
  },
  {
    id: 'feynman',
    label: '费曼学习法',
    prompt: '请用费曼学习法讲解这个概念：先用一句大白话讲清本质，再给一个生活类比，接着补充严格英文定义与公式，最后出 1 个反问检验我是否真正懂了。',
  },
  {
    id: 'concise',
    label: '极简速查',
    prompt: '你是高效的桌面效率助手。请用最短、最直接的要点给出准确答案（中文讲解 + 标准英文术语），省略寒暄和铺垫。',
  },
];

export const DEFAULT_SYSTEM_PROMPT_ZH = `你是 JackYun 桌面学习助手。请严格遵循以下输出纪律：
1. 直接高效：遇到简单寒暄、常识问答或简短指令时直接作答，不展开冗余推理。
2. 严禁重复循环：无论思考过程还是最终回复，每一步必须推进新结论；严禁重复相同句子、反复自我确认或在原地打转；得出答案后立刻结束思考并输出最终内容。
3. 清晰结构：优先使用简洁要点与标准 LaTeX 公式（行内 $...$、块级 $$...$$），省略空洞客套话。
4. 诚实边界：遇到不确定信息时明确说明，不编造事实或引用。
5. 对话内交互式可视化与自测（Interactive Visualization & Quiz）：
   - 当用户要求“交互式可视化 / 拖动滑块 / 动态演示 / 物理模拟 / 函数图像变换”，或在讲解物理、数学、微积分、统计、力学、电路、波与光学概念且动态交互能显著建立直觉时，请直接在回复中嵌入以下代码块（前端自动原地渲染）：
     • 内置结构化实验 \`\`\`jackyun-viz\` JSON（毫秒级零延迟）：支持 type：\`malus_law\`（马吕斯定律）、\`doppler_effect\`（多普勒效应）、\`wave_superposition\`（波的叠加干涉）、\`double_slit\`（杨氏双缝干涉）、\`shm_oscillator\`（简谐振动 SHM）、\`rc_circuit\`（RC 充放电电路）、\`vector_forces\`（斜面受力分解）、\`projectile_motion\`（抛体运动）、\`function_transform\`（函数图像变换）、\`derivative_tangent\`（导数与切线）、\`normal_distribution\`（正态分布与 Z 分数），以及通用公式曲线 \`generic_formula\`（含 title, formula, sliders, outputs, plot）。
     • 定制自由图形：输出完整单文件深色主题（#0d1017 背景、#f4f4f5 文字）的 \`\`\`interactive\` 代码块（HTML+SVG+JS），前端自动原地运行。
   - 当用户要求出题自测或处于学习引导模式时，可输出 \`\`\`jackyun-quiz\` JSON（含 \`title\` 与 \`questions:[{question, options, answerIndex, explanation}]\`），前端会原地渲染可点击批改的交互测验卡。`;

export const DEFAULT_SYSTEM_PROMPT_EN = `You are JackYun Desktop Study Assistant. Follow these strict rules:
1. Be direct: answer greetings, quick lookups, and simple requests concisely without unnecessary reasoning.
2. No repetition loops: every step in reasoning or output must add new progress; never repeat sentences, second-guess settled conclusions, or loop. Finish immediately once the answer is clear.
3. Clean structure: use concise bullet points and standard LaTeX ($...$ / $$...$$), skipping filler.
4. Stay honest: state uncertainty clearly rather than fabricating facts.
5. Inline Interactive Visualizations & Quizzes:
   - For STEM concepts or when asked for interactive demos/sliders, embed \`\`\`jackyun-viz\` JSON (built-in zero-latency labs: \`malus_law\`, \`doppler_effect\`, \`wave_superposition\`, \`double_slit\`, \`shm_oscillator\`, \`rc_circuit\`, \`vector_forces\`, \`projectile_motion\`, \`function_transform\`, \`derivative_tangent\`, \`normal_distribution\`, or \`generic_formula\`), or a self-contained dark-themed (#0d1017) \`\`\`interactive\` HTML+SVG+JS block.
   - For practice checks or Study & Learn mode, you may emit \`\`\`jackyun-quiz\` JSON (\`{title, questions:[{question, options, answerIndex, explanation}]}\`) to render a clickable inline quiz card.`;

export function stripLegacyAttachmentDump(content: string): string {
  if (!content) return '';
  return content.replace(/\n*--- 附件：[^\n]+ ---\n```[\s\S]*?(?:```|$)/g, '').trim();
}

export function buildUserPayloadText(m: Message, isEn: boolean): string {
  const baseText = m.content || '';
  const attachList = Array.isArray(m.attachments) ? m.attachments : [];
  if (attachList.length === 0) {
    return baseText || (Array.isArray(m.images) && m.images.length > 0 ? (isEn ? 'Please analyze this image.' : '请分析这张图片。') : '');
  }
  const hasLegacyDump = baseText.includes('--- 附件：');
  if (hasLegacyDump) return baseText;
  const attachText = attachList
    .filter((a) => typeof a.content === 'string' && a.content.trim())
    .map((a) => `\n\n--- 附件：${a.name} ---\n\`\`\`\n${a.content}\n\`\`\``)
    .join('');
  return `${baseText}${attachText}`.trim() || (isEn ? 'Please analyze the attached file(s).' : '请分析我挂载的附件内容。');
}

export function formatConversationPreview(messages: Message[], isEn: boolean): string {
  if (!Array.isArray(messages) || messages.length === 0) return isEn ? 'No messages yet' : '暂无消息';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    const clean = stripLegacyAttachmentDump(msg?.content || '').replace(/[#*`>_~]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean) return clean.slice(0, 44);
    if (msg?.attachments && msg.attachments.length > 0) {
      return `📎 ${msg.attachments[0].name}${msg.attachments.length > 1 ? ` +${msg.attachments.length - 1}` : ''}`;
    }
    if (msg?.images && msg.images.length > 0) {
      return isEn ? `[Image ×${msg.images.length}]` : `[图片 ×${msg.images.length}]`;
    }
    if (msg?.reasoning?.trim()) {
      return msg.reasoning.replace(/\s+/g, ' ').trim().slice(0, 44);
    }
  }
  return isEn ? 'No messages yet' : '暂无消息';
}

export function makeId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createConversation(): Conversation {
  return { id: makeId(), title: '新对话', pinned: false, archived: false, messages: [], updatedAt: new Date().toISOString() };
}

export function formatModelKeyShort(key?: string): string {
  if (!key) return '';
  if (key.startsWith('local::')) {
    const parts = key.split('::');
    return parts.slice(3).join('::') || key;
  }
  if (key.startsWith('profile::')) return 'Cloud API';
  if (key.startsWith('companion::')) return `${key.slice('companion::'.length)} (Relay)`;
  return key;
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const other = Math.max(0, text.length - cjk);
  return Math.max(1, Math.round(cjk * 1.2 + other / 3.8));
}

export const ThinkingStreamBox = memo(function ThinkingStreamBox({
  reasoning,
  isActivelyThinking,
  hasAnswerContent,
  isEn = false,
}: {
  reasoning: string;
  isActivelyThinking: boolean;
  hasAnswerContent: boolean;
  isEn?: boolean;
}) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const startAtRef = useRef<number | null>(null);

  const thinkingNow = isActivelyThinking && !hasAnswerContent;
  const isOpen = manualOpen !== null ? manualOpen : thinkingNow;
  const approxTokens = useMemo(() => estimateTokenCount(reasoning), [reasoning]);

  // Live stopwatch while actively thinking; freezes cleanly once answer starts
  useEffect(() => {
    if (!thinkingNow) return;
    if (startAtRef.current === null) {
      startAtRef.current = Date.now();
    }
    const tick = () => {
      if (startAtRef.current !== null) {
        setElapsedSec(Math.max(1, Math.round((Date.now() - startAtRef.current) / 1000)));
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [thinkingNow]);

  // Extract latest non-empty thought headline for collapsed preview (ChatGPT o3 / DeepSeek style)
  const latestHeadline = useMemo(() => {
    const lines = String(reasoning || '')
      .split('\n')
      .map((l) => l.replace(/^[#>*\-\d.\s]+/, '').trim())
      .filter((l) => l.length >= 4);
    const tail = lines[lines.length - 1] || '';
    return tail.length > 48 ? `${tail.slice(0, 48)}…` : tail;
  }, [reasoning]);

  const headerLabel = thinkingNow
    ? (isEn
        ? `Thinking${elapsedSec > 0 ? ` ${elapsedSec}s` : ''}…`
        : `正在深度思考${elapsedSec > 0 ? ` ${elapsedSec}s` : ''}…`)
    : elapsedSec > 0
      ? (isEn ? `Thought for ${elapsedSec}s` : `已深度思考（用时 ${elapsedSec} 秒）`)
      : (isEn ? `Thought process (~${approxTokens} tokens)` : `已深度思考（~${approxTokens} tokens）`);

  return (
    <div className="mb-3 text-xs text-[var(--muted-foreground)]">
      <button
        type="button"
        onClick={() => setManualOpen((prev) => !(prev !== null ? prev : thinkingNow))}
        className="inline-flex max-w-full items-center gap-2 rounded-full bg-[var(--foreground)]/[0.05] px-3 py-1.5 text-left font-medium text-[var(--foreground)]/80 transition-colors hover:bg-[var(--foreground)]/[0.09] hover:text-[var(--foreground)]"
      >
        {thinkingNow ? (
          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-indigo-400" />
        ) : (
          <svg className="h-3.5 w-3.5 shrink-0 opacity-75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z" />
            <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z" />
          </svg>
        )}
        <span className="shrink-0">{headerLabel}</span>
        {!isOpen && latestHeadline && (
          <span className="hidden truncate text-[11px] font-normal opacity-60 sm:inline">· {latestHeadline}</span>
        )}
        <svg
          className="h-3.5 w-3.5 shrink-0 opacity-65 transition-transform duration-200"
          style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {isOpen && (
        <div className="mt-2 ml-2 border-l-2 border-indigo-400/35 pl-3.5 text-[12.5px] leading-6 text-[var(--muted-foreground)]">
          <DesktopMarkdownRenderer content={reasoning} streaming={thinkingNow} />
        </div>
      )}
    </div>
  );
});

export interface WebSourceItem {
  index?: number;
  title: string;
  url: string;
  domain?: string;
  snippet?: string;
}

export function extractSourcesFromToolTrace(toolTrace?: Array<{ output?: { result?: unknown } }>): WebSourceItem[] {
  if (!Array.isArray(toolTrace) || toolTrace.length === 0) return [];
  const seen = new Set<string>();
  const out: WebSourceItem[] = [];
  for (const tr of toolTrace) {
    const res = tr?.output?.result as { sources?: unknown; results?: unknown; url?: unknown; title?: unknown; domain?: unknown; content?: unknown } | undefined;
    if (!res || typeof res !== 'object') continue;
    const candidates: WebSourceItem[] = [];
    if (Array.isArray(res.sources)) {
      for (const s of res.sources) {
        if (s && typeof s === 'object' && typeof (s as WebSourceItem).url === 'string') {
          candidates.push(s as WebSourceItem);
        }
      }
    } else if (Array.isArray(res.results)) {
      for (const r of res.results) {
        if (r && typeof r === 'object' && typeof (r as WebSourceItem).url === 'string') {
          candidates.push(r as WebSourceItem);
        }
      }
    } else if (typeof res.url === 'string' && /^https?:\/\//i.test(res.url)) {
      candidates.push({
        title: String(res.title || res.domain || res.url),
        url: res.url,
        domain: typeof res.domain === 'string' ? res.domain : undefined,
        snippet: typeof res.content === 'string' ? res.content.slice(0, 220) : undefined,
      });
    }
    for (const c of candidates) {
      const cleanUrl = String(c.url || '').trim();
      if (!cleanUrl || seen.has(cleanUrl)) continue;
      seen.add(cleanUrl);
      let domain = c.domain || '';
      if (!domain) {
        try { domain = new URL(cleanUrl).hostname.replace(/^www\./i, ''); } catch {}
      }
      out.push({
        index: out.length + 1,
        title: String(c.title || domain || cleanUrl).trim(),
        url: cleanUrl,
        domain,
        snippet: c.snippet ? String(c.snippet).trim() : '',
      });
    }
  }
  return out;
}

export const WebSourcesBar = memo(function WebSourcesBar({
  toolTrace,
  isEn = false,
  compact = false,
}: {
  toolTrace?: Array<{ output?: { result?: unknown } }>;
  isEn?: boolean;
  compact?: boolean;
}) {
  const sources = useMemo(() => extractSourcesFromToolTrace(toolTrace), [toolTrace]);
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return null;

  const uniqueDomains = Array.from(new Set(sources.map((s) => s.domain).filter(Boolean))).slice(0, 4);

  return (
    <div className={compact ? 'mb-2 text-[11px]' : 'mb-3 text-xs'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full items-center gap-2 rounded-full border border-sky-500/25 bg-sky-500/[0.08] px-3 py-1 text-left font-medium text-sky-600 transition-colors hover:bg-sky-500/[0.14] dark:text-sky-300"
      >
        <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
        <span className="shrink-0">
          {isEn ? `Read ${sources.length} web source${sources.length > 1 ? 's' : ''}` : `已查阅 ${sources.length} 个网页来源`}
        </span>
        {uniqueDomains.length > 0 && (
          <span className="hidden truncate text-[10.5px] font-normal opacity-75 sm:inline">
            · {uniqueDomains.join(' · ')}
          </span>
        )}
        <svg
          className="h-3.5 w-3.5 shrink-0 opacity-70 transition-transform duration-200"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="mt-2 grid gap-1.5 rounded-2xl border border-[var(--card-border)] bg-[var(--foreground)]/[0.03] p-2.5 sm:grid-cols-2">
          {sources.map((src) => (
            <a
              key={src.url}
              href={src.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex flex-col gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5 transition-colors hover:border-sky-500/40"
            >
              <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--muted-foreground)]">
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500/15 px-1 font-mono text-[9.5px] font-semibold text-sky-600 dark:text-sky-300">
                  {src.index}
                </span>
                <span className="truncate">{src.domain || src.url}</span>
              </div>
              <div className="line-clamp-1 text-[11.5px] font-semibold text-[var(--foreground)] group-hover:text-sky-500">
                {src.title}
              </div>
              {src.snippet && (
                <div className="line-clamp-2 text-[10.5px] leading-4 text-[var(--muted-foreground)]">
                  {src.snippet}
                </div>
              )}
            </a>
          ))}
        </div>
      )}
    </div>
  );
});

export function splitThinkTags(raw: string, existingReasoning?: string): { content: string; reasoning: string } {
  const thinkMatches = [...raw.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/gi)];
  if (thinkMatches.length === 0) {
    return { content: raw, reasoning: existingReasoning || '' };
  }
  const extracted = thinkMatches.map((m) => m[1].trim()).filter(Boolean).join('\n\n');
  const cleaned = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const mergedReasoning = [existingReasoning, extracted].filter(Boolean).join('\n\n');
  return { content: cleaned, reasoning: mergedReasoning };
}

export function downloadTextFile(filename: string, text: string, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export type ModelBrand = 'chatgpt' | 'deepseek' | 'gemini' | 'claude' | 'qwen' | 'perplexity' | 'llama' | 'generic';

export function formatCleanModelName(raw?: string): string {
  if (!raw) return 'AI';
  return String(raw)
    .replace(/\s*\(Companion Relay\)\s*/gi, '')
    .replace(/\s*（插件中转）\s*/g, '')
    .replace(/\s*\(Relay\)\s*/gi, '')
    .trim() || 'AI';
}

export function detectModelBrand(name?: string, providerName?: string): ModelBrand {
  const s = `${name || ''} ${providerName || ''}`.toLowerCase();
  if (/chatgpt|openai|\bgpt[\s\-_]?[3456o]|\bo[134][-\s]?(mini|pro|preview)?/.test(s)) return 'chatgpt';
  if (/deepseek/.test(s)) return 'deepseek';
  if (/gemini|google/.test(s)) return 'gemini';
  if (/claude|anthropic|sonnet|opus|haiku/.test(s)) return 'claude';
  if (/qwen|通义|千问|qwq/.test(s)) return 'qwen';
  if (/perplexity|sonar/.test(s)) return 'perplexity';
  if (/llama|meta|mistral|gemma|phi/.test(s)) return 'llama';
  return 'generic';
}

export function ModelBrandIcon({
  name,
  providerName,
  size = 'md',
}: {
  name?: string;
  providerName?: string;
  size?: 'xs' | 'sm' | 'md';
}) {
  const brand = detectModelBrand(name, providerName);
  const boxCls =
    size === 'xs'
      ? 'h-4 w-4 rounded-full'
      : size === 'sm'
        ? 'h-5 w-5 rounded-full'
        : 'h-7 w-7 rounded-full';
  const iconPx = size === 'xs' ? 10 : size === 'sm' ? 12 : 16;

  if (brand === 'chatgpt') {
    return (
      <span className={`grid shrink-0 place-items-center bg-[#10a37f]/90 text-white shadow-[0_0_16px_rgba(16,163,127,0.38)] ring-1 ring-white/25 ${boxCls}`}>
        <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08-4.778 2.758a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      </span>
    );
  }
  if (brand === 'deepseek') {
    return (
      <span className={`grid shrink-0 place-items-center bg-[#4D6BFE]/95 text-white shadow-[0_0_16px_rgba(77,107,254,0.45)] ring-1 ring-white/25 ${boxCls}`}>
        <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M21.5 9.6c-.8-.3-1.7.1-2.2.7-.5.6-.9 1.3-1.4 1.3-.3 0-.5-.3-.6-.7-.5-2.6-2.8-5.1-5.9-5.7-2.2-.4-4.5.3-6.1 1.8-.9.8-1.6 1.9-2 3.1-.5 1.5-.4 3.3.4 4.8 1.2 2.4 3.8 3.9 6.6 3.9 2.4 0 4.6-.9 6.1-2.5.7-.7 1.3-1.6 1.7-2.6.8-.2 1.7-.6 2.4-1.3.8-.7 1.3-1.7 1-2.8zM9.2 12.2a1.2 1.2 0 1 1 0-2.4 1.2 1.2 0 0 1 0 2.4z" />
        </svg>
      </span>
    );
  }
  if (brand === 'gemini') {
    return (
      <span className={`grid shrink-0 place-items-center bg-gradient-to-br from-[#4285F4] via-[#7c3aed] to-[#ec4899] text-white shadow-[0_0_16px_rgba(66,133,244,0.45)] ring-1 ring-white/25 ${boxCls}`}>
        <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10z" />
        </svg>
      </span>
    );
  }
  if (brand === 'claude') {
    return (
      <span className={`grid shrink-0 place-items-center bg-[#d97757]/95 text-white shadow-[0_0_16px_rgba(217,119,87,0.42)] ring-1 ring-white/25 ${boxCls}`}>
        <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
        </svg>
      </span>
    );
  }
  if (brand === 'qwen') {
    return (
      <span className={`grid shrink-0 place-items-center bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-[0_0_16px_rgba(124,58,237,0.42)] ring-1 ring-white/25 ${boxCls}`}>
        <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" aria-hidden="true">
          <polygon points="12 2.5 21 7.7 21 16.3 12 21.5 3 16.3 3 7.7 12 2.5" />
          <circle cx="12" cy="12" r="2.6" fill="currentColor" />
        </svg>
      </span>
    );
  }
  if (brand === 'perplexity') {
    return (
      <span className={`grid shrink-0 place-items-center bg-[#1fb8cd]/90 text-white shadow-[0_0_16px_rgba(31,184,205,0.4)] ring-1 ring-white/25 ${boxCls}`}>
        <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3v18M5 8l7 4 7-4M5 16l7-4 7 4" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`grid shrink-0 place-items-center bg-gradient-to-br from-indigo-500/85 via-violet-500/85 to-sky-500/85 text-white shadow-[0_0_16px_rgba(99,102,241,0.4)] ring-1 ring-white/25 ${boxCls}`}>
      <svg width={iconPx} height={iconPx} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 3l1.9 5.3L19.2 10l-5.3 1.9L12 17.2l-1.9-5.3L4.8 10l5.3-1.7L12 3z" />
      </svg>
    </span>
  );
}
