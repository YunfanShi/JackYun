'use client';

import { rankLocalModelsForTask } from '@/lib/learning/local-model-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { workspaceStorage } from '@/lib/sync/repository';
import { readAiStream } from '@/lib/ai-stream';
import { formatToolFeedback } from './desktop-tool-feedback';
import { hasRunawayRepetition } from './desktop-repetition-guard';
import DesktopMarkdownRenderer from './desktop-markdown-renderer';
import {
  BUILTIN_WHISPER_MODELS,
  getSavedWhisperSelection,
  resolveSmartWhisperModel,
  saveBuiltinWhisperModel,
  transcribeWithBuiltinWhisper,
  type BuiltinWhisperSelection,
} from '@/lib/learning/local-whisper-stt';
import { AiProgressBar, useSmoothAiProgress } from '@/components/ui/ai-progress-bar';
import { getTtsConfig, saveTtsConfig, speakWithConfig, stopSpeaking } from '@/lib/tts-config';
import { useLanguage } from '@/components/language-provider';
import { useDesktopLiveActivity } from '@/lib/desktop-live-activities';
import {
  STUDY_QUICK_ACTIONS,
  SaveOutputPreviewModal,
  StudyContextPickerModal,
  TodayReviewAssistantModal,
  type SelectedStudyItem,
} from './desktop-ai-study-tools';
import DesktopMcpHub from './desktop-mcp-hub';
import { AiMemoryModal, MultiModelArenaModal, type AiMemoryItem } from './desktop-ai-power-tools';
import {
  PersonaMarketModal,
  RagKnowledgeModal,
  VoiceLiveModal,
  type AiPersonaItem,
  type RagDocumentItem,
  type RagStatusInfo,
} from './desktop-ai-chatgpt-suite';
import DesktopAiCanvas, { extractCanvasFromMessage, type CanvasDocument } from './desktop-ai-canvas';

interface LocalModelDetail {
  id: string;
  state: 'loaded' | 'not-loaded' | 'unknown';
  kind: 'chat' | 'vision' | 'embedding' | 'unknown';
  supportsVision?: boolean;
}

interface LocalServerInfo {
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

type VisionCapability = 'yes' | 'no' | 'unknown';
type ThinkingEffort = 'off' | 'low' | 'medium' | 'high';

interface SavedApiProfile {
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

interface DesktopModelOption {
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

interface Attachment {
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

interface AttachmentReportItem {
  name: string;
  status: 'added' | 'truncated' | 'skipped';
  reason: string;
}

interface DraftEntry {
  text: string;
  attachments: Attachment[];
}

interface ToolTraceItem {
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

interface MessageVersion {
  content: string;
  reasoning?: string;
  modelName?: string;
  elapsedMs?: number;
  charsPerSec?: number;
}

interface PromptSkillItem {
  id: string;
  name: string;
  command: string;
  description: string;
  category: string;
  enabled: boolean;
  body: string;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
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

interface ConversationSettings {
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  enableThinking?: boolean;
  thinkingEffort?: ThinkingEffort;
  historyTurns?: number;
}

interface Conversation {
  id: string;
  title: string;
  pinned?: boolean;
  archived?: boolean;
  modelKey?: string;
  settings?: ConversationSettings;
  messages: Message[];
  updatedAt: string;
}

interface StudyContextSummary {
  timetable: { current: string | null; next: string | null; todayCount: number } | null;
  cues: { total: number; dueCount: number };
  promptSnippet: string;
}

const STORAGE_KEY = 'jackyun-ai-workspace-chats-v2';
const DRAFTS_STORAGE_KEY = 'jackyun-ai-workspace-drafts-v2';
const LEGACY_DRAFTS_STORAGE_KEY = 'jackyun-ai-workspace-drafts-v1';
const DEFAULT_MODEL_STORAGE_KEY = 'jackyun-ai-default-model-v1';
const MAX_ATTACHMENTS = 5;
const MAX_IMAGE_BYTES = 4_000_000;
const MAX_TEXT_FILE_BYTES = 300_000;
const MAX_RICH_DOC_BYTES = 16 * 1024 * 1024;
const MAX_TEXT_CHARS = 24_000;
const MAX_TOTAL_PAYLOAD_BYTES = 18 * 1024 * 1024;
const RICH_DOC_EXT_RE = /\.(pdf|docx|pptx|xlsx|rtf|doc|html|htm)$/i;

function estimateAttachmentBytes(a: Attachment): number {
  if (typeof a.encodedBytes === 'number' && a.encodedBytes > 0) return a.encodedBytes;
  if (a.kind === 'image' && a.dataUrl) return a.dataUrl.length;
  return new TextEncoder().encode(a.content || '').length;
}

function formatBytesMB(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

const API_PRESETS = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: 'DeepSeek R1', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  { name: '智谱 BigModel', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
];

const ROLE_PRESETS = [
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

const DEFAULT_SYSTEM_PROMPT_ZH = `你是 JackYun 桌面学习助手。请严格遵循以下输出纪律：
1. 直接高效：遇到简单寒暄、常识问答或简短指令时直接作答，不展开冗余推理。
2. 严禁重复循环：无论思考过程还是最终回复，每一步必须推进新结论；严禁重复相同句子、反复自我确认或在原地打转；得出答案后立刻结束思考并输出最终内容。
3. 清晰结构：优先使用简洁要点与标准 LaTeX 公式（行内 $...$、块级 $$...$$），省略空洞客套话。
4. 诚实边界：遇到不确定信息时明确说明，不编造事实或引用。`;

const DEFAULT_SYSTEM_PROMPT_EN = `You are JackYun Desktop Study Assistant. Follow these strict rules:
1. Be direct: answer greetings, quick lookups, and simple requests concisely without unnecessary reasoning.
2. No repetition loops: every step in reasoning or output must add new progress; never repeat sentences, second-guess settled conclusions, or loop. Finish immediately once the answer is clear.
3. Clean structure: use concise bullet points and standard LaTeX ($...$ / $$...$$), skipping filler.
4. Stay honest: state uncertainty clearly rather than fabricating facts.`;

function stripLegacyAttachmentDump(content: string): string {
  if (!content) return '';
  return content.replace(/\n*--- 附件：[^\n]+ ---\n```[\s\S]*?(?:```|$)/g, '').trim();
}

function buildUserPayloadText(m: Message, isEn: boolean): string {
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

function formatConversationPreview(messages: Message[], isEn: boolean): string {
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

function makeId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createConversation(): Conversation {
  return { id: makeId(), title: '新对话', pinned: false, archived: false, messages: [], updatedAt: new Date().toISOString() };
}

function formatModelKeyShort(key?: string): string {
  if (!key) return '';
  if (key.startsWith('local::')) {
    const parts = key.split('::');
    return parts.slice(3).join('::') || key;
  }
  if (key.startsWith('profile::')) return 'Cloud API';
  if (key.startsWith('companion::')) return `${key.slice('companion::'.length)} (Relay)`;
  return key;
}

function estimateTokenCount(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const other = Math.max(0, text.length - cjk);
  return Math.max(1, Math.round(cjk * 1.2 + other / 3.8));
}

const ThinkingStreamBox = memo(function ThinkingStreamBox({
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
  const boxRef = useRef<HTMLDivElement>(null);
  const userScrolledUpRef = useRef(false);

  const isOpen = manualOpen !== null ? manualOpen : (isActivelyThinking && !hasAnswerContent);
  const approxTokens = useMemo(() => estimateTokenCount(reasoning), [reasoning]);

  useEffect(() => {
    if (!isOpen || userScrolledUpRef.current) return;
    const el = boxRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [reasoning, isOpen]);

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card)] text-xs text-[var(--muted-foreground)]">
      <button
        type="button"
        onClick={() => setManualOpen((prev) => !(prev !== null ? prev : (isActivelyThinking && !hasAnswerContent)))}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium transition-colors hover:bg-[var(--background)]"
      >
        <span className="flex items-center gap-2">
          {isActivelyThinking && !hasAnswerContent ? (
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#4285F4]" />
          ) : (
            <span className="material-icons-round text-[14px] opacity-75">psychology</span>
          )}
          <span>
            {isActivelyThinking && !hasAnswerContent
              ? (isEn ? `Thinking… (~${approxTokens} tokens)` : `正在深度思考… (~${approxTokens} tokens)`)
              : (isEn ? `Thought process (~${approxTokens} tokens)` : `深度思考过程 (~${approxTokens} tokens)`)}
          </span>
        </span>
        <span className="material-icons-round text-sm opacity-70 transition-transform" style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}>
          expand_more
        </span>
      </button>
      {isOpen && (
        <div
          ref={boxRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            userScrolledUpRef.current = el.scrollHeight - el.scrollTop - el.clientHeight > 28;
          }}
          className={`min-h-[56px] overflow-y-auto border-t border-[var(--card-border)]/70 bg-[var(--background)] px-3 py-2.5 whitespace-pre-wrap text-[12px] leading-5 text-[var(--muted-foreground)] ${
            isActivelyThinking && !hasAnswerContent ? 'max-h-44' : 'max-h-72'
          }`}
        >
          {reasoning}
        </div>
      )}
    </div>
  );
});

function splitThinkTags(raw: string, existingReasoning?: string): { content: string; reasoning: string } {
  const thinkMatches = [...raw.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/gi)];
  if (thinkMatches.length === 0) {
    return { content: raw, reasoning: existingReasoning || '' };
  }
  const extracted = thinkMatches.map((m) => m[1].trim()).filter(Boolean).join('\n\n');
  const cleaned = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const mergedReasoning = [existingReasoning, extracted].filter(Boolean).join('\n\n');
  return { content: cleaned, reasoning: mergedReasoning };
}

function downloadTextFile(filename: string, text: string, mime = 'text/markdown;charset=utf-8') {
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

export default function DesktopAiWorkspace({ initialPrompt = '', initialConversationId = '' }: { initialPrompt?: string; initialConversationId?: string }) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  // Local servers, saved API profiles & Companion browser Web AI relay
  const [servers, setServers] = useState<LocalServerInfo[]>([]);
  const [customPort, setCustomPort] = useState('');
  const [scanning, setScanning] = useState(true);
  const [profiles, setProfiles] = useState<SavedApiProfile[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [companionWebAi, setCompanionWebAi] = useState<{ online: boolean; openProviders: string[] }>({ online: false, openProviders: [] });

  const refreshCompanionWebAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/companion/web-ai/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return;
      setCompanionWebAi({
        online: Boolean(data.companionOnline),
        openProviders: Array.isArray(data.openProviders) ? data.openProviders.map((item: unknown) => String(item || '').toLowerCase()) : [],
      });
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void refreshCompanionWebAiStatus();
    const timer = window.setInterval(() => {
      void refreshCompanionWebAiStatus();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refreshCompanionWebAiStatus]);

  // Drawers
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [studioOpen, setStudioOpen] = useState(false);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);

  // Add/Edit Profile form
  const [pName, setPName] = useState('DeepSeek');
  const [pBaseUrl, setPBaseUrl] = useState('https://api.deepseek.com/v1');
  const [pModel, setPModel] = useState('deepseek-chat');
  const [pApiKey, setPApiKey] = useState('');
  const [pVision, setPVision] = useState<VisionCapability>('unknown');
  const [pNotice, setPNotice] = useState('');
  const [pNoticeIsError, setPNoticeIsError] = useState(false);

  // Study Context RAG & Cordis Agent Harness mode (default off: user picks specific items)
  const [studyCtx, setStudyCtx] = useState<StudyContextSummary | null>(null);
  const [injectStudyCtx, setInjectStudyCtx] = useState(false);
  const [selectedStudyItems, setSelectedStudyItems] = useState<SelectedStudyItem[]>([]);
  const [studyPickerOpen, setStudyPickerOpen] = useState(false);
  const [reviewAssistantOpen, setReviewAssistantOpen] = useState(false);
  const [saveDraft, setSaveDraft] = useState<{ kind: 'cue' | 'note'; title: string; subject: string; content: string; sourceRef: string } | null>(null);
  const [visionNotice, setVisionNotice] = useState('');
  const [attachmentReport, setAttachmentReport] = useState<AttachmentReportItem[]>([]);
  const [parsingFiles, setParsingFiles] = useState(false);
  const [harnessMode, setHarnessMode] = useState(true);
  const [harnessRunMode, setHarnessRunMode] = useState<'chat' | 'agent' | 'minimal' | 'creation'>('agent');
  const [sandboxMode, setSandboxMode] = useState<'read-only' | 'workspace-write' | 'full-auto'>('workspace-write');
  const [allowWebSearch, setAllowWebSearch] = useState(false);
  const [skillsList, setSkillsList] = useState<PromptSkillItem[]>([]);
  const [activeSkill, setActiveSkill] = useState<PromptSkillItem | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const userScrolledUpRef = useRef(false);
  const [trajectoryEvents, setTrajectoryEvents] = useState<Array<{ ts: string; type: string; sandboxMode?: string; content?: string; call?: { name: string }; output?: { blocked?: boolean; error?: string; durationMs?: number } }>>([]);
  const [harnessOverview, setHarnessOverview] = useState<{
    plugins: Array<{ name: string }>;
    tools: Array<{ name: string; description: string; access?: 'read' | 'write'; requiresNetwork?: boolean }>;
    mcpSummary?: { totalServers: number; connectedServers: number; mcpToolsCount: number; resourcesCount: number; promptsCount: number };
    workspaces?: Array<{ id: string; label: string; path: string }>;
  } | null>(null);
  const [mcpHubOpen, setMcpHubOpen] = useState(false);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [arenaModalOpen, setArenaModalOpen] = useState(false);
  const [ragModalOpen, setRagModalOpen] = useState(false);
  const [ragEnabled, setRagEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem('jackyun_ai_rag_enabled') === '1'; } catch { return false; }
  });
  const [ragSelectedDocIds, setRagSelectedDocIds] = useState<string[]>([]);
  const [ragDocsCount, setRagDocsCount] = useState(0);
  const [ragEngineLabel, setRagEngineLabel] = useState('');
  const toggleRagEnabled = useCallback((next: boolean) => {
    setRagEnabled(next);
    try { localStorage.setItem('jackyun_ai_rag_enabled', next ? '1' : '0'); } catch {}
  }, []);
  const [personaModalOpen, setPersonaModalOpen] = useState(false);
  const [personas, setPersonas] = useState<AiPersonaItem[]>([]);
  const [activePersona, setActivePersona] = useState<AiPersonaItem | null>(null);
  const [tempChatMode, setTempChatMode] = useState(false);
  const [canvasDoc, setCanvasDoc] = useState<CanvasDocument | null>(null);
  const [canvasMode, setCanvasMode] = useState(false);
  const [deepResearchMode, setDeepResearchMode] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [sidebarFilterOpen, setSidebarFilterOpen] = useState(false);
  const [ttsVoice, setTtsVoice] = useState<string>(() => {
    try {
      const cfg = getTtsConfig();
      return cfg.zhVoiceURI || cfg.voiceURI || 'zh-CN-XiaoxiaoNeural';
    } catch {
      return 'zh-CN-XiaoxiaoNeural';
    }
  });
  const handleChangeTtsVoice = useCallback((voiceId: string) => {
    setTtsVoice(voiceId);
    try {
      const cur = getTtsConfig();
      const isEnVoice = voiceId.toLowerCase().startsWith('en-');
      saveTtsConfig({
        ...cur,
        engine: 'edge',
        voiceURI: voiceId,
        ...(isEnVoice ? { enVoiceURI: voiceId } : { zhVoiceURI: voiceId }),
      });
    } catch {}
  }, []);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [aiMemories, setAiMemories] = useState<AiMemoryItem[]>([]);
  const [memoryAutoInject, setMemoryAutoInject] = useState<boolean>(() => {
    try { return localStorage.getItem('jackyun_ai_memory_inject') !== '0'; } catch { return true; }
  });
  const [compacting, setCompacting] = useState(false);
  const toggleMemoryAutoInject = useCallback((next: boolean) => {
    setMemoryAutoInject(next);
    try { localStorage.setItem('jackyun_ai_memory_inject', next ? '1' : '0'); } catch {}
  }, []);
  const refreshPersonas = useCallback(async (nextList?: AiPersonaItem[]) => {
    if (Array.isArray(nextList)) {
      setPersonas(nextList);
      return;
    }
    try {
      const r = await fetch('/__desktop/v1/ai-personas', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json().catch(() => null);
      if (Array.isArray(j?.result?.personas)) setPersonas(j.result.personas as AiPersonaItem[]);
    } catch {}
  }, []);
  useEffect(() => {
    void fetch('/__desktop/v1/ai-memory', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.result?.memories)) setAiMemories(j.result.memories as AiMemoryItem[]);
      })
      .catch(() => {});
    void refreshPersonas();
    void fetch('/__desktop/v1/kb', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const docs = Array.isArray(j?.result?.documents) ? (j.result.documents as RagDocumentItem[]) : [];
        setRagDocsCount(docs.length);
        const st = j?.result?.ragStatus as RagStatusInfo | undefined;
        if (st) {
          setRagEngineLabel(st.ollamaEmbedModel ? `Ollama · ${st.ollamaEmbedModel}` : 'Local-384');
        }
      })
      .catch(() => {});
  }, [refreshPersonas]);
  const refreshHarnessOverview = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/harness', { cache: 'no-store' });
      if (!res.ok) return;
      const hj = await res.json().catch(() => null);
      if (hj?.result) setHarnessOverview(hj.result);
    } catch {
      /* ignore */
    }
  }, []);

  // Model Parameters & System Prompt (Codex-style 4-tier thinking effort: off / low / medium / high)
  const [systemPrompt, setSystemPrompt] = useState(() => (isEn ? DEFAULT_SYSTEM_PROMPT_EN : DEFAULT_SYSTEM_PROMPT_ZH));
  useEffect(() => {
    setSystemPrompt((prev) => {
      if (isEn && prev === DEFAULT_SYSTEM_PROMPT_ZH) return DEFAULT_SYSTEM_PROMPT_EN;
      if (!isEn && prev === DEFAULT_SYSTEM_PROMPT_EN) return DEFAULT_SYSTEM_PROMPT_ZH;
      return prev;
    });
  }, [isEn]);
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>('off');
  const enableThinking = thinkingEffort !== 'off';
  const [composerPopover, setComposerPopover] = useState<'none' | 'effort' | 'models'>('none');
  const composerAreaRef = useRef<HTMLDivElement>(null);
  const effortTrackRef = useRef<HTMLDivElement>(null);
  const [draggingEffort, setDraggingEffort] = useState(false);

  useEffect(() => {
    if (composerPopover === 'none' && !toolsMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (composerAreaRef.current && !composerAreaRef.current.contains(e.target as Node)) {
        setComposerPopover('none');
        setToolsMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setComposerPopover('none');
        setToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [composerPopover, toolsMenuOpen]);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0);
  const [voiceProgress, setVoiceProgress] = useState<{ step: number; label: string; pct: number }>({
    step: 1,
    label: '加载 Whisper 模型…',
    pct: 15,
  });
  const [whisperModel, setWhisperModel] = useState<BuiltinWhisperSelection>(() => getSavedWhisperSelection());
  const updateWhisperModel = useCallback((next: BuiltinWhisperSelection) => {
    setWhisperModel(next);
    saveBuiltinWhisperModel(next);
  }, []);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const voiceAudioCtxRef = useRef<AudioContext | null>(null);
  const voiceAnalyserRef = useRef<AnalyserNode | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceRafRef = useRef<number | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const voiceBarsRef = useRef<number[]>(Array(96).fill(0.06));
  const voiceLastSampleRef = useRef<number>(0);
  const voiceActionModeRef = useRef<'cancel' | 'transcribe' | 'send'>('transcribe');
  const voiceCancelledRef = useRef<boolean>(false);
  const [voiceCallMode, setVoiceCallMode] = useState(false);
  const [voiceCallPhase, setVoiceCallPhase] = useState<'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'>('idle');
  const voiceCallModeRef = useRef(false);
  const voiceVadTimerRef = useRef<number | null>(null);
  const handleSendRef = useRef<(overridePrompt?: string) => void>(() => {});
  const inputValueRef = useRef<string>('');
  const prevLoadingForVoiceRef = useRef<boolean>(false);

  useEffect(() => {
    voiceCallModeRef.current = voiceCallMode;
  }, [voiceCallMode]);

  const cleanupVoiceAudio = useCallback(() => {
    if (voiceRafRef.current !== null) {
      cancelAnimationFrame(voiceRafRef.current);
      voiceRafRef.current = null;
    }
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceVadTimerRef.current !== null) {
      window.clearInterval(voiceVadTimerRef.current);
      voiceVadTimerRef.current = null;
    }
    if (voiceAudioCtxRef.current) {
      void voiceAudioCtxRef.current.close().catch(() => {});
      voiceAudioCtxRef.current = null;
    }
    voiceAnalyserRef.current = null;
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    }
  }, []);

  const speakVoiceReply = useCallback((rawText: string, onDone?: () => void) => {
    if (typeof window === 'undefined') {
      onDone?.();
      return;
    }
    const clean = String(rawText || '')
      .replace(/```[\s\S]*?```/g, ' 代码块已省略 ')
      .replace(/\$\$[\s\S]*?\$\$/g, ' 公式 ')
      .replace(/\$[^$]+\$/g, ' 公式 ')
      .replace(/[#*_>`~\[\]()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1200);
    if (!clean) {
      onDone?.();
      return;
    }
    setVoiceCallPhase('speaking');
    speakWithConfig(
      clean,
      undefined,
      () => {
        if (voiceCallModeRef.current) {
          onDone?.();
        } else {
          setVoiceCallPhase('idle');
        }
      },
    );
  }, []);

  useEffect(() => {
    return () => {
      voiceCallModeRef.current = false;
      cleanupVoiceAudio();
      stopSpeaking();
      try {
        if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
          voiceRecorderRef.current.stop();
        }
      } catch {}
    };
  }, [cleanupVoiceAudio]);

  // 60fps ChatGPT-style scrolling dotted audio waveform renderer
  useEffect(() => {
    if (!voiceRecording) return;
    let activeFrame = true;
    const dataBuf = new Uint8Array(256);

    const draw = (now: number) => {
      if (!activeFrame) return;
      voiceRafRef.current = requestAnimationFrame(draw);

      const canvas = voiceCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Sample real-time microphone RMS amplitude every ~44ms and scroll right-to-left
      if (now - voiceLastSampleRef.current >= 44) {
        voiceLastSampleRef.current = now;
        let amp = 0.05;
        const analyser = voiceAnalyserRef.current;
        if (analyser) {
          analyser.getByteTimeDomainData(dataBuf);
          let sumSq = 0;
          for (let i = 0; i < dataBuf.length; i += 1) {
            const v = (dataBuf[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / dataBuf.length);
          // Perceptual boost so normal speech creates crisp, lively bars like ChatGPT
          amp = Math.min(1, Math.max(0.05, Math.pow(rms * 5.2, 0.78)));
        }
        const bars = voiceBarsRef.current;
        bars.push(amp);
        if (bars.length > 110) bars.shift();
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const isLight = document.documentElement.dataset.theme === 'light';
      const step = 6;
      const barW = 2.4;
      const count = Math.max(12, Math.floor(rect.width / step));
      const bars = voiceBarsRef.current;
      const startIdx = Math.max(0, bars.length - count);
      const midY = rect.height / 2;
      const maxH = Math.max(12, rect.height - 8);

      for (let i = 0; i < count; i += 1) {
        const amp = bars[startIdx + i] ?? 0.05;
        const h = Math.max(2.6, amp * maxH);
        const x = rect.width - (count - i) * step + (step - barW) / 2;
        const y = midY - h / 2;
        const alpha = 0.24 + Math.min(0.72, amp * 0.78);
        ctx.fillStyle = isLight ? `rgba(15, 23, 42, ${alpha.toFixed(3)})` : `rgba(244, 244, 245, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, h, barW / 2);
        ctx.fill();
      }
      ctx.restore();
    };

    voiceRafRef.current = requestAnimationFrame(draw);
    return () => {
      activeFrame = false;
      if (voiceRafRef.current !== null) {
        cancelAnimationFrame(voiceRafRef.current);
        voiceRafRef.current = null;
      }
    };
  }, [voiceRecording]);

  function formatVoiceClock(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  async function startVoiceRecording(autoSend = false) {
    if (voiceRecording || voiceBusy) return;
    setComposerPopover('none');
    stopSpeaking();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceCancelledRef.current = false;
      voiceActionModeRef.current = autoSend ? 'send' : 'transcribe';
      voiceBarsRef.current = Array(110).fill(0.05);
      voiceLastSampleRef.current = 0;
      setVoiceElapsedSec(0);

      // Attach Web Audio API AnalyserNode for real-time waveform & VAD silence detection
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          voiceAudioCtxRef.current = ctx;
          voiceAnalyserRef.current = analyser;

          if (autoSend) {
            const vadBuf = new Uint8Array(analyser.fftSize);
            let heardSpeech = false;
            let lastSpeechAt = Date.now();
            const startedAt = Date.now();
            voiceVadTimerRef.current = window.setInterval(() => {
              if (!voiceCallModeRef.current) return;
              analyser.getByteTimeDomainData(vadBuf);
              let sumSq = 0;
              for (let i = 0; i < vadBuf.length; i += 1) {
                const v = (vadBuf[i] - 128) / 128;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / vadBuf.length);
              const nowTs = Date.now();
              if (rms > 0.025) {
                heardSpeech = true;
                lastSpeechAt = nowTs;
              }
              if ((heardSpeech && nowTs - lastSpeechAt >= 1750) || nowTs - startedAt >= 35_000) {
                finishVoiceRecording('send');
              }
            }, 140);
          }
        }
      } catch {
        // Fallback silently if AudioContext is restricted
      }

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/mp4';
      const rec = new MediaRecorder(stream, { mimeType });
      voiceChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        cleanupVoiceAudio();
        const mode = voiceActionModeRef.current;
        if (mode === 'cancel' || voiceCancelledRef.current) {
          voiceChunksRef.current = [];
          setVoiceRecording(false);
          setVoiceBusy(false);
          if (voiceCallModeRef.current) setVoiceCallPhase('idle');
          return;
        }
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];
        if (!blob.size) {
          setVoiceRecording(false);
          if (voiceCallModeRef.current) setVoiceCallPhase('idle');
          return;
        }
        setVoiceBusy(true);
        if (voiceCallModeRef.current) setVoiceCallPhase('transcribing');
        setVoiceProgress({
          step: 1,
          label: isEn ? 'Loading Whisper Small…' : '加载 Whisper 模型…',
          pct: 18,
        });
        setStatus(isEn ? 'Transcribing with built-in Whisper…' : '内置 Whisper 正在转写语音…');
        void transcribeWithBuiltinWhisper(blob, {
          modelId: resolveSmartWhisperModel(whisperModel, 'fast'),
          useMirror: true,
          language: 'auto',
          onProgress: (ev) => {
            if (typeof ev.progress === 'number') {
              const dlPct = Math.max(10, Math.min(75, Math.round(ev.progress * 0.75)));
              setVoiceProgress({
                step: 1,
                label: isEn ? `Downloading/loading model (${ev.progress}%)…` : `加载/缓存语音模型 (${ev.progress}%)…`,
                pct: dlPct,
              });
            } else if (ev.status === 'ready' || ev.status === 'done') {
              setVoiceProgress({
                step: 2,
                label: isEn ? 'Transcribing audio locally…' : '本地识别并繁转简中…',
                pct: 84,
              });
            }
          },
        })
          .then((txt) => {
            if (voiceCancelledRef.current) return;
            const cleaned = String(txt || '').trim();
            setStatus('');
            if (!cleaned) {
              if (voiceCallModeRef.current) setVoiceCallPhase('idle');
              return;
            }
            if (mode === 'send' || voiceCallModeRef.current) {
              const baseText = inputValueRef.current.trim();
              const merged = baseText ? `${baseText} ${cleaned}` : cleaned;
              if (voiceCallModeRef.current) setVoiceCallPhase('thinking');
              handleSendRef.current(merged);
            } else {
              setInput((prev) => (prev.trim() ? `${prev.trim()} ${cleaned}` : cleaned));
            }
          })
          .catch((err) => {
            if (!voiceCancelledRef.current) {
              setStatus(err instanceof Error ? err.message : (isEn ? 'Speech recognition failed' : '语音识别失败'));
            }
            if (voiceCallModeRef.current) setVoiceCallPhase('idle');
          })
          .finally(() => {
            setVoiceBusy(false);
          });
      };

      voiceRecorderRef.current = rec;
      rec.start(100);
      setVoiceRecording(true);
      if (autoSend || voiceCallModeRef.current) setVoiceCallPhase('listening');
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceElapsedSec((s) => s + 1);
      }, 1000);
    } catch {
      cleanupVoiceAudio();
      if (voiceCallModeRef.current) setVoiceCallPhase('idle');
      setStatus(isEn ? 'Microphone permission required.' : '请先在系统弹窗中允许 JackYun Desktop 访问麦克风。');
    }
  }

  function finishVoiceRecording(mode: 'cancel' | 'transcribe' | 'send') {
    voiceActionModeRef.current = mode;
    if (mode === 'cancel') {
      voiceCancelledRef.current = true;
      setVoiceBusy(false);
      setStatus('');
    }
    setVoiceRecording(false);
    const rec = voiceRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupVoiceAudio();
      }
    } else {
      cleanupVoiceAudio();
    }
  }

  function stopVoiceCallMode() {
    voiceCallModeRef.current = false;
    setVoiceCallMode(false);
    setVoiceCallPhase('idle');
    finishVoiceRecording('cancel');
    stopSpeaking();
  }

  function toggleVoiceCallMode() {
    if (voiceCallModeRef.current) {
      stopVoiceCallMode();
      return;
    }
    voiceCallModeRef.current = true;
    setVoiceCallMode(true);
    void startVoiceRecording(true);
  }
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(8192);
  const [historyTurns, setHistoryTurns] = useState(16);

  // Conversations & Messaging
  const [conversations, setConversations] = useState<Conversation[]>(() => [createConversation()]);
  const [activeId, setActiveId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [approvingToolKey, setApprovingToolKey] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  const [input, setInput] = useState(initialPrompt);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => { inputValueRef.current = input; }, [input]);
  useEffect(() => {
    const wasLoading = prevLoadingForVoiceRef.current;
    prevLoadingForVoiceRef.current = loading;
    if (wasLoading && !loading && voiceCallModeRef.current) {
      const conv = conversations.find((c) => c.id === activeId) || conversations[0];
      const lastMsg = conv?.messages[conv.messages.length - 1];
      if (lastMsg?.role === 'assistant' && lastMsg.content?.trim()) {
        speakVoiceReply(lastMsg.content, () => {
          if (voiceCallModeRef.current) {
            void startVoiceRecording(true);
          }
        });
      } else {
        setVoiceCallPhase('idle');
      }
    }
  }, [loading, conversations, activeId, speakVoiceReply]);
  const activeConvForProgress = loading ? (conversations.find((c) => c.id === activeId) || conversations[0]) : null;
  const lastActiveMsg = activeConvForProgress ? activeConvForProgress.messages[activeConvForProgress.messages.length - 1] : null;
  const wsAiStage: { step: number; total: number; label: string; min: number; max: number } = (() => {
    if (!loading) return { step: 1, total: 3, label: '', min: 0, max: 0 };
    if (harnessRunMode === 'agent') {
      const toolCount = lastActiveMsg?.toolTrace?.length || 0;
      const stepNum = Math.min(12, Math.max(1, toolCount + 1));
      const lastTool = lastActiveMsg?.toolTrace?.[toolCount - 1]?.call?.name;
      return {
        step: stepNum,
        total: Math.max(4, stepNum + 1),
        label: lastActiveMsg?.content
          ? (isEn ? 'Agent summarizing final answer…' : 'Agent 正在整合结果并输出回复…')
          : lastTool
            ? (isEn ? `Agent executed ${lastTool}, continuing loop…` : `Agent 已执行 ${lastTool}，继续多步推理…`)
            : (isEn ? 'Agent planning & selecting tools…' : 'Agent 正在规划步骤并调用工具…'),
        min: Math.min(82, 15 + toolCount * 16),
        max: lastActiveMsg?.content ? 96 : Math.min(90, 32 + toolCount * 16),
      };
    }
    if (lastActiveMsg?.content) {
      return {
        step: 3,
        total: 3,
        label: isEn ? 'Streaming final answer…' : '正在流式生成回答…',
        min: 58,
        max: 96,
      };
    }
    if (lastActiveMsg?.reasoning) {
      return {
        step: 2,
        total: 3,
        label: isEn ? 'Deep thinking in progress…' : '正在深度思考推理…',
        min: 30,
        max: 68,
      };
    }
    return {
      step: 1,
      total: 3,
      label: isEn ? 'Connecting to local model…' : '正在连接本机模型并装载上下文…',
      min: 10,
      max: 28,
    };
  })();
  const wsAiSmooth = useSmoothAiProgress(loading, wsAiStage.min, wsAiStage.max);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importJsonRef = useRef<HTMLInputElement>(null);
  const scrollBoxRef = useRef<HTMLDivElement>(null);
  const draftsRef = useRef<Record<string, DraftEntry>>({});
  const [defaultModelKey, setDefaultModelKey] = useState<string>(() => {
    try {
      return workspaceStorage.getItem(DEFAULT_MODEL_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [chatBackupNotice, setChatBackupNotice] = useState('');
  const [sendWithCmdEnter, setSendWithCmdEnter] = useState(false);
  const [deletedUndo, setDeletedUndo] = useState<Conversation | null>(null);
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');
  const [connTestState, setConnTestState] = useState<{ testing: boolean; ok?: boolean; text?: string }>({ testing: false });
  const [startingServer, setStartingServer] = useState<string>('');
  const [launchNotice, setLaunchNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string>('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const sqlWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastFailedWriteRef = useRef<(() => Promise<void>) | null>(null);

  // Load conversations from SQLite (with safe one-time migration + backup from legacy workspaceStorage)
  useEffect(() => {
    void (async () => {
      try {
        const [chatsRes, profRes, ctxRes, harnessRes, skillsRes] = await Promise.all([
          fetch('/__desktop/v1/ai-chats', { cache: 'no-store' }),
          fetch('/__desktop/v1/local-ai/profiles', { cache: 'no-store' }),
          fetch('/__desktop/v1/local-ai/context', { cache: 'no-store' }),
          fetch('/__desktop/v1/harness', { cache: 'no-store' }),
          fetch('/__desktop/v1/skills', { cache: 'no-store' }),
        ]);
        let loadedFromSql: Conversation[] = [];
        if (chatsRes.ok) {
          const cj = await chatsRes.json();
          if (Array.isArray(cj?.result?.conversations)) loadedFromSql = cj.result.conversations;
        }
        if (loadedFromSql.length > 0) {
          setConversations(loadedFromSql);
          const preferred = initialConversationId && loadedFromSql.some((c) => c.id === initialConversationId)
            ? initialConversationId
            : loadedFromSql[0].id;
          setActiveId(preferred);
        } else {
          let legacyChats: Conversation[] = [];
          try {
            legacyChats = JSON.parse(workspaceStorage.getItem(STORAGE_KEY) || workspaceStorage.getItem('jackyun-ai-workspace-chats-v1') || '[]') as Conversation[];
          } catch {}
          const nonEmptyLegacy = Array.isArray(legacyChats) ? legacyChats.filter((c) => c && c.id && Array.isArray(c.messages) && c.messages.length > 0) : [];
          if (nonEmptyLegacy.length > 0) {
            const mig = await fetch('/__desktop/v1/ai-chats', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'migrate-legacy', conversations: nonEmptyLegacy }),
            });
            if (mig.ok) {
              const mj = await mig.json();
              if (Array.isArray(mj?.result?.conversations) && mj.result.conversations.length > 0) {
                setConversations(mj.result.conversations);
                setActiveId(mj.result.conversations[0].id);
              }
            }
          } else {
            setActiveId(conversations[0].id);
          }
        }
        if (harnessRes.ok) {
          const hj = await harnessRes.json();
          if (hj?.result) setHarnessOverview(hj.result);
        }
        if (skillsRes.ok) {
          const sj = await skillsRes.json();
          if (Array.isArray(sj?.result?.skills)) setSkillsList(sj.result.skills as PromptSkillItem[]);
        }
        if (profRes.ok) {
          const j = await profRes.json();
          const list = Array.isArray(j?.result?.profiles) ? (j.result.profiles as SavedApiProfile[]) : [];
          setProfiles(list);
        }
        if (ctxRes.ok) {
          const j = await ctxRes.json();
          if (j?.result) setStudyCtx(j.result as StudyContextSummary);
        }
        try {
          const rawV2 = workspaceStorage.getItem(DRAFTS_STORAGE_KEY);
          const parsedV2 = rawV2 ? (JSON.parse(rawV2) as Record<string, DraftEntry>) : null;
          const normalized: Record<string, DraftEntry> = {};
          if (parsedV2 && typeof parsedV2 === 'object') {
            for (const [cid, entry] of Object.entries(parsedV2)) {
              if (entry && typeof entry === 'object') {
                normalized[cid] = {
                  text: typeof entry.text === 'string' ? entry.text : '',
                  attachments: Array.isArray(entry.attachments) ? entry.attachments : [],
                };
              }
            }
          } else {
            const legacy = JSON.parse(workspaceStorage.getItem(LEGACY_DRAFTS_STORAGE_KEY) || '{}') as Record<string, string>;
            if (legacy && typeof legacy === 'object') {
              for (const [cid, txt] of Object.entries(legacy)) {
                if (typeof txt === 'string') normalized[cid] = { text: txt, attachments: [] };
              }
            }
          }
          draftsRef.current = normalized;
          const firstId = loadedFromSql[0]?.id || conversations[0]?.id;
          if (firstId && !initialPrompt && normalized[firstId]) {
            if (normalized[firstId].text) setInput(normalized[firstId].text);
            if (normalized[firstId].attachments.length > 0) setAttachments(normalized[firstId].attachments);
          }
        } catch {}
      } catch {
        // Quiet
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for promoted conversations from AI Quick Float (BroadcastChannel)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel('jackyun-ai-sync');
    bc.onmessage = (ev: MessageEvent) => {
      if (ev.data?.type === 'conv-promoted' && typeof ev.data.convId === 'string') {
        const targetId = ev.data.convId;
        void (async () => {
          try {
            const res = await fetch('/__desktop/v1/ai-chats', { cache: 'no-store' });
            if (!res.ok) return;
            const cj = await res.json();
            if (Array.isArray(cj?.result?.conversations) && cj.result.conversations.length > 0) {
              setConversations(cj.result.conversations);
              if (cj.result.conversations.some((c: Conversation) => c.id === targetId)) {
                setActiveId(targetId);
              }
            }
          } catch {
            // Quiet
          }
        })();
      }
    };
    return () => bc.close();
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        workspaceStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 50)));
      } catch {
        // Ignore quota
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [conversations]);

  const initialAutoStartRef = useRef(false);
  const scanLocalModels = useCallback(async (portOverride?: string, opts?: { autoStart?: boolean }) => {
    setScanning(true);
    try {
      const p = Number(portOverride ?? customPort);
      const params = new URLSearchParams();
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) params.set('port', String(p));
      if (opts?.autoStart) params.set('autoStart', '1');
      const q = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`/__desktop/v1/local-ai/discover${q}`, { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        const list = Array.isArray(j?.result?.servers) ? (j.result.servers as LocalServerInfo[]) : [];
        setServers(list);
        const autoInfo = j?.result?.autoStart;
        if (autoInfo && autoInfo.attempted && autoInfo.message) {
          setLaunchNotice({ ok: Boolean(autoInfo.started), text: String(autoInfo.message) });
        }
      }
    } catch {
      // Quiet
    } finally {
      setScanning(false);
    }
  }, [customPort]);

  useEffect(() => {
    const shouldAutoStart = !initialAutoStartRef.current;
    initialAutoStartRef.current = true;
    void scanLocalModels(undefined, { autoStart: shouldAutoStart });
  }, [scanLocalModels]);

  const modelOptions = useMemo<DesktopModelOption[]>(() => {
    const opts: DesktopModelOption[] = [];
    for (const model of rankLocalModelsForTask(servers, 'deep-chat', '').models) {
      const stateTag = model.state === 'loaded' ? '[已加载]' : model.state === 'not-loaded' ? '[未加载]' : '[状态未知]';
      const visionCap = model.visionCapability;
      const visionTag = visionCap === 'yes' ? ' [视觉]' : visionCap === 'unknown' ? ' [识图未知]' : '';
      const modelSpec = `local::${model.port}::${model.protocol}::${model.id}`;
      opts.push({
        key: modelSpec,
        kind: 'local',
        displayName: model.id,
        providerName: `${model.serverName} :${model.port}`,
        modelSpec,
        stateTag: `${stateTag}${visionTag}`,
        supportsVision: visionCap === 'yes',
        visionCapability: visionCap,
        description: `${model.serverName} · ${stateTag}${visionTag} · 本地流式直连`,
      });
    }
    for (const prof of profiles) {
      if (!prof.baseUrl || (!prof.hasApiKey && !prof.apiKey)) continue;
      const visionCap: VisionCapability = prof.visionCapability === 'yes' || prof.visionCapability === 'no' ? prof.visionCapability : 'unknown';
      const visionTag = visionCap === 'yes' ? '[视觉]' : visionCap === 'no' ? '[纯文本]' : '[识图未知]';
      opts.push({
        key: `profile::${prof.id}`,
        kind: 'profile',
        displayName: prof.model || prof.name,
        providerName: prof.name,
        modelSpec: `profile::${prof.id}`,
        stateTag: visionTag,
        supportsVision: visionCap === 'yes',
        visionCapability: visionCap,
        description: `${prof.baseUrl} · ${visionTag} · ${prof.apiKeyStorage === 'keychain' ? (isEn ? 'macOS Keychain' : 'macOS 钥匙串') : (isEn ? 'Local Profile' : '本地档案')}`,
        profile: prof,
      });
    }
    const companionProviders: Array<{ id: string; name: string }> = [
      { id: 'chatgpt', name: 'ChatGPT' },
      { id: 'gemini', name: 'Gemini' },
      { id: 'claude', name: 'Claude' },
      { id: 'deepseek', name: 'DeepSeek' },
      { id: 'qwen', name: 'Qwen' },
      { id: 'perplexity', name: 'Perplexity' },
    ];
    for (const p of companionProviders) {
      const tabOpen = companionWebAi.openProviders.includes(p.id);
      const stateTag = tabOpen
        ? (isEn ? '[Tab Open]' : '[标签页已开]')
        : companionWebAi.online
          ? (isEn ? '[Auto-Open]' : '[自动打开]')
          : (isEn ? '[Extension Offline]' : '[需开启插件]');
      opts.push({
        key: `companion::${p.id}`,
        kind: 'companion',
        displayName: isEn ? `${p.name} (Companion Relay)` : `${p.name}（插件中转）`,
        providerName: companionWebAi.online
          ? (isEn ? 'JackYun Companion · Online' : 'Companion 插件 · 已在线')
          : (isEn ? 'JackYun Companion · Offline' : 'Companion 插件 · 未连接'),
        modelSpec: `companion::${p.id}`,
        stateTag,
        supportsVision: false,
        visionCapability: 'no',
        description: isEn
          ? `Cloud Web AI relayed via JackYun Companion (${p.name})`
          : `通过 JackYun Companion 浏览器插件中转调用云端 ${p.name}`,
        companionProvider: p.id,
        companionOnline: companionWebAi.online,
        companionTabOpen: tabOpen,
      });
    }
    return opts;
  }, [servers, profiles, companionWebAi, isEn]);

  const defaultModelMissing = useMemo(
    () => Boolean(!scanning && defaultModelKey && modelOptions.length > 0 && !modelOptions.some((m) => m.key === defaultModelKey) && selectedKey !== defaultModelKey),
    [scanning, defaultModelKey, modelOptions, selectedKey],
  );

  const selectedModel = useMemo(
    () => modelOptions.find((m) => m.key === selectedKey) ?? modelOptions.find((m) => m.stateTag?.includes('已加载')) ?? modelOptions[0] ?? null,
    [modelOptions, selectedKey],
  );

  useDesktopLiveActivity(
    'ai',
    loading
      ? {
          label: wsAiStage.label || (isEn ? 'Generating…' : '正在生成回答…'),
          subtitle: selectedModel?.displayName,
          pct: Math.round(wsAiSmooth.percent),
          path: '/ai',
          accent: '#60a5fa',
          icon: 'auto_awesome',
        }
      : null,
  );

  useDesktopLiveActivity(
    'whisper',
    voiceRecording
      ? {
          label: isEn ? `Recording ${formatVoiceClock(voiceElapsedSec)}` : `语音录入中 ${formatVoiceClock(voiceElapsedSec)}`,
          path: '/ai',
          accent: '#fbbf24',
          icon: 'graphic_eq',
        }
      : voiceBusy
        ? {
            label: voiceProgress.label,
            pct: voiceProgress.pct,
            path: '/ai',
            accent: '#fbbf24',
            icon: 'graphic_eq',
          }
        : null,
  );

  useEffect(() => {
    if (modelOptions.length === 0) return;
    if (selectedKey && modelOptions.some((m) => m.key === selectedKey)) return;
    if (defaultModelKey && modelOptions.some((m) => m.key === defaultModelKey)) {
      setSelectedKey(defaultModelKey);
      return;
    }
    const preferred = modelOptions.find((m) => m.stateTag?.includes('已加载')) || modelOptions[0];
    setSelectedKey(preferred.key);
  }, [modelOptions, selectedKey, defaultModelKey]);

  function handleSelectModelKey(nextKey: string) {
    setSelectedKey(nextKey);
    setDefaultModelKey(nextKey);
    try {
      workspaceStorage.setItem(DEFAULT_MODEL_STORAGE_KEY, nextKey);
    } catch {}
  }

  const active = conversations.find((c) => c.id === activeId) ?? conversations[0];

  const conversationModelOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const label = formatModelKeyShort(c.modelKey);
      if (label) set.add(label);
    }
    return [...set];
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const startToday = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime();
    const list = conversations.filter((c) => {
      if (Boolean(c.archived) !== showArchived) return false;
      if (modelFilter !== 'all' && formatModelKeyShort(c.modelKey) !== modelFilter) return false;
      if (dateFilter !== 'all') {
        const ts = Date.parse(c.updatedAt || '') || 0;
        if (dateFilter === 'today' && ts < startToday) return false;
        if (dateFilter === '7d' && ts < now - 7 * 86_400_000) return false;
        if (dateFilter === '30d' && ts < now - 30 * 86_400_000) return false;
      }
      if (!q) return true;
      return c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q));
    });
    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [conversations, searchQuery, showArchived, dateFilter, modelFilter]);

  const groupedConversations = useMemo(() => {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startYesterday = startToday - 86_400_000;
    const groups: Array<{ label: string; items: Conversation[] }> = [
      { label: '置顶会话', items: [] },
      { label: '今天', items: [] },
      { label: '昨天', items: [] },
      { label: '更早', items: [] },
    ];
    for (const c of filteredConversations) {
      if (c.pinned) {
        groups[0].items.push(c);
        continue;
      }
      const ts = Date.parse(c.updatedAt || '') || 0;
      if (ts >= startToday) groups[1].items.push(c);
      else if (ts >= startYesterday) groups[2].items.push(c);
      else groups[3].items.push(c);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [filteredConversations]);

  const activeApproxTokens = useMemo(() => {
    if (!active) return 0;
    const chars = active.messages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
    return Math.ceil(chars * 0.65);
  }, [active]);

  useEffect(() => {
    const el = scrollBoxRef.current;
    if (!el || userScrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [active?.messages, status]);

  const compactCurrentConversation = useCallback(async () => {
    if (!active || active.messages.length < 4 || !selectedModel || compacting) return;
    setCompacting(true);
    try {
      const keepTail = 2;
      const older = active.messages.slice(0, -keepTail);
      const tail = active.messages.slice(-keepTail);
      const transcript = older
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content || '').slice(0, 1000)}`)
        .join('\n\n');
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel.modelSpec,
          stream: false,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content: isEn
                ? 'Distill the earlier conversation into a concise, high-density structured checkpoint preserving key decisions, formulas, facts, file paths, and unresolved tasks.'
                : '请将以下早期对话高密度压缩为结构化上下文摘要，保留关键结论、公式、代码路径、已确认偏好与未完成任务，便于后续继续推理。',
            },
            { role: 'user', content: transcript },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || '上下文压缩失败');
      const summary = String(j?.result?.content || j?.content || '').trim();
      if (!summary) throw new Error('模型未返回有效摘要');
      const summaryMsg: Message = {
        id: `msg-compact-${Date.now()}`,
        role: 'assistant',
        content: `${isEn ? '### 🗜️ Context Checkpoint (Compacted' : '### 🗜️ 上下文智能压缩检查点（已压缩'} ${older.length} ${isEn ? 'messages)' : '条历史消息）'}\n\n${summary}`,
        modelName: selectedModel.displayName,
        createdAt: new Date().toISOString(),
      };
      const nextMessages = [summaryMsg, ...tail];
      setConversations((prev) => prev.map((c) => (c.id === active.id ? { ...c, messages: nextMessages, updatedAt: new Date().toISOString() } : c)));
      void fetch('/__desktop/v1/ai-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'replace-messages', conversationId: active.id, messages: nextMessages }),
      }).catch(() => {});
      setStatus(isEn ? `Compacted ${older.length} older messages.` : `已智能压缩 ${older.length} 条早期消息，释放上下文空间。`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '上下文压缩失败');
    } finally {
      setCompacting(false);
    }
  }, [active, selectedModel, compacting, isEn]);

  const adoptArenaWinner = useCallback((promptText: string, answerText: string, modelName: string, reasoning?: string) => {
    if (!active) return;
    const nowIso = new Date().toISOString();
    const userMsg: Message = { id: `msg-u-${Date.now()}`, role: 'user', content: promptText, createdAt: nowIso };
    const aiMsg: Message = {
      id: `msg-a-${Date.now() + 1}`,
      role: 'assistant',
      content: answerText,
      ...(reasoning ? { reasoning } : {}),
      modelName: `${modelName} · Arena`,
      createdAt: nowIso,
    };
    const nextTitle = active.messages.length === 0 ? promptText.slice(0, 32) : active.title;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === active.id
          ? { ...c, title: nextTitle, messages: [...c.messages, userMsg, aiMsg], updatedAt: nowIso }
          : c,
      ),
    );
    void fetch('/__desktop/v1/ai-chats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upsert-message', conversationId: active.id, message: userMsg }),
    })
      .then(() =>
        fetch('/__desktop/v1/ai-chats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'upsert-message', conversationId: active.id, message: aiMsg }),
        }),
      )
      .catch(() => {});
  }, [active]);

  const applyPersona = useCallback((persona: AiPersonaItem | null) => {
    setActivePersona(persona);
    setActiveSkill(null);
    if (persona) {
      setSystemPrompt(persona.systemPrompt);
      if (typeof persona.temperature === 'number' && Number.isFinite(persona.temperature)) {
        setTemperature(Math.max(0, Math.min(1.5, persona.temperature)));
      }
      void fetch('/__desktop/v1/ai-personas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'use', id: persona.id }),
      }).catch(() => {});
    } else {
      setSystemPrompt(isEn ? DEFAULT_SYSTEM_PROMPT_EN : DEFAULT_SYSTEM_PROMPT_ZH);
    }
  }, [isEn]);

  const toggleReadAloud = useCallback((msg: Message) => {
    if (speakingMsgId === msg.id) {
      stopSpeaking();
      setSpeakingMsgId(null);
      return;
    }
    const clean = String(msg.content || '')
      .replace(/```[\s\S]*?```/g, ' 代码块已省略 ')
      .replace(/\$\$[\s\S]*?\$\$/g, ' 公式 ')
      .replace(/\$[^$]+\$/g, ' 公式 ')
      .replace(/[#*_>`~\[\]()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 2400);
    if (!clean) return;
    setSpeakingMsgId(msg.id);
    speakWithConfig(
      clean,
      () => setSpeakingMsgId(msg.id),
      () => setSpeakingMsgId((cur) => (cur === msg.id ? null : cur)),
    );
  }, [speakingMsgId]);

  // Auto-resize composer textarea smoothly like ChatGPT (capped at 176px)
  useEffect(() => {
    const el = composerTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(176, Math.max(36, el.scrollHeight))}px`;
  }, [input]);

  // Global ChatGPT-grade keyboard shortcuts: ⌘⇧O New Chat, Esc stop streaming / close modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        createNewChat();
        return;
      }
      if (e.key === 'Escape') {
        if (ragModalOpen) { setRagModalOpen(false); return; }
        if (personaModalOpen) { setPersonaModalOpen(false); return; }
        if (mcpHubOpen) { setMcpHubOpen(false); return; }
        if (memoryModalOpen) { setMemoryModalOpen(false); return; }
        if (arenaModalOpen) { setArenaModalOpen(false); return; }
        if (loading) { abortRef.current?.abort(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ragModalOpen, personaModalOpen, mcpHubOpen, memoryModalOpen, arenaModalOpen, loading]);

  const generateSmartTitle = useCallback(async (conversationId: string, firstUserText: string, firstAssistantText: string) => {
    if (tempChatMode || !selectedModel || !firstUserText.trim() || !firstAssistantText.trim()) return;
    try {
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel.modelSpec,
          stream: false,
          temperature: 0.2,
          max_tokens: 32,
          messages: [
            {
              role: 'system',
              content: isEn
                ? 'Generate a concise 3-6 word chat title without quotes or trailing punctuation.'
                : '请用 6 到 14 个字为这段对话起一个精准简洁的标题，不要加引号、书名号或标点符号，只输出标题本身。',
            },
            {
              role: 'user',
              content: `User: ${firstUserText.slice(0, 260)}\nAssistant: ${firstAssistantText.slice(0, 320)}`,
            },
          ],
        }),
      });
      if (!res.ok) return;
      const j = await res.json().catch(() => null);
      const rawTitle = String(j?.result?.content || j?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/["'「」『』《》\n\r]+/g, '')
        .trim()
        .slice(0, 24);
      if (!rawTitle || rawTitle.length < 2) return;
      setConversations((list) =>
        list.map((c) => {
          if (c.id !== conversationId) return c;
          const updated = { ...c, title: rawTitle };
          persistSqlConversation({ id: c.id, title: rawTitle, pinned: c.pinned, archived: c.archived, updatedAt: c.updatedAt });
          return updated;
        }),
      );
    } catch {
      // Silent fallback
    }
  }, [tempChatMode, selectedModel, isEn]);

  const slashItems = useMemo(() => {
    const builtins = [
      { cmd: '/canvas', desc: isEn ? 'Toggle ChatGPT/Gemini Split-Screen Canvas' : '开启/打开分屏 Canvas 画布（代码/网页/长文实时预览）', badge: '画布', run: () => { setInput(''); setCanvasMode((v) => !v); const lastAi = [...(active?.messages || [])].reverse().find((m) => m.role === 'assistant' && m.content); if (lastAi) setCanvasDoc(extractCanvasFromMessage(lastAi.content, active?.title)); } },
      { cmd: '/research', desc: isEn ? 'Toggle Gemini Deep Research Mode' : '开启深度研究模式（联网 + 多步推理 + 结构化报告）', badge: '研究', run: () => { setInput(''); setDeepResearchMode((v) => { const n = !v; if (n) { setAllowWebSearch(true); setHarnessMode(true); setHarnessRunMode('agent'); } return n; }); } },
      { cmd: '/rag', desc: isEn ? 'Local Vector + BM25 Knowledge Base RAG' : '打开本地知识库 RAG 向量检索中心', badge: 'RAG', run: () => { setInput(''); setRagModalOpen(true); } },
      { cmd: '/gpts', desc: isEn ? 'Explore Custom Prompt & Persona Market' : '打开自定义角色预设市场（Explore GPTs）', badge: 'GPTs', run: () => { setInput(''); setPersonaModalOpen(true); } },
      { cmd: '/persona', desc: isEn ? 'Switch or create AI Persona preset' : '切换或创建自定义 Prompt 角色', badge: '角色', run: () => { setInput(''); setPersonaModalOpen(true); } },
      { cmd: '/voice', desc: isEn ? 'Launch ChatGPT-style Real-Time Voice Live' : '启动沉浸式语音实时对话（Voice Live）', badge: '语音', run: () => { setInput(''); toggleVoiceCallMode(); } },
      { cmd: '/temp', desc: isEn ? 'Toggle Temporary Incognito Chat' : '切换无痕临时对话（不入库、不记记忆）', badge: '无痕', run: () => { setInput(''); setTempChatMode((v) => !v); createNewChat(); } },
      { cmd: '/mcp', desc: isEn ? 'Open MCP & Local Workspaces Hub' : '打开 MCP 与本地工作区能力中心', badge: 'MCP', run: () => { setInput(''); setMcpHubOpen(true); } },
      { cmd: '/memory', desc: isEn ? 'Manage persistent cross-chat AI memories' : '管理跨对话长期记忆库', badge: '记忆', run: () => { setInput(''); setMemoryModalOpen(true); } },
      { cmd: '/arena', desc: isEn ? 'Compare 2–3 models side-by-side' : '多模型同台并发对比（Arena）', badge: '对比', run: () => { setInput(''); setArenaModalOpen(true); } },
      { cmd: '/compact', desc: isEn ? 'Compress older chat context to save tokens' : '智能压缩当前长对话历史上下文', badge: '压缩', run: () => { setInput(''); void compactCurrentConversation(); } },
      { cmd: '/fork', desc: isEn ? 'Branch current conversation into a new thread' : '将当前对话分叉为独立新会话', badge: '分支', run: () => { setInput(''); const lastMsg = active?.messages?.[active.messages.length - 1]; if (lastMsg) uiActionsRef.current.forkConversationFromMessage(lastMsg.id); } },
      { cmd: '/cue', desc: isEn ? 'Select SQLite CUEs as context' : '勾选 SQLite 错题作为上下文', badge: '内置', run: () => { setInput(''); setStudyPickerOpen(true); } },
      { cmd: '/note', desc: isEn ? 'Select local Markdown notes' : '勾选本地 Markdown 笔记', badge: '内置', run: () => { setInput(''); setStudyPickerOpen(true); } },
      { cmd: '/kb', desc: isEn ? 'Manage local PDF / Vector RAG knowledge base' : '打开本地 PDF / 向量知识库 RAG', badge: 'RAG', run: () => { setInput(''); setRagModalOpen(true); } },
      { cmd: '/plan', desc: isEn ? 'Generate tonight 2h study plan' : '生成今晚 2 小时高效复习计划', badge: '内置', run: () => setInput(isEn ? 'Using my timetable and due CUEs today, build a 2-hour focused review plan for tonight.' : '结合我今天的课表和待复习 CUE，帮我排一个今晚 2 小时的高效复习计划') },
      { cmd: '/feynman', desc: isEn ? 'Switch to Feynman tutor mode' : '切换费曼学习法导师模式', badge: '角色', run: () => { setSystemPrompt(ROLE_PRESETS.find((r) => r.id === 'feynman')?.prompt || systemPrompt); setActiveSkill(null); setActivePersona(null); setInput(''); } },
      { cmd: '/clear', desc: isEn ? 'Start a fresh chat' : '清空并新建空白对话', badge: '会话', run: () => { setInput(''); createNewChat(); } },
    ];
    const enabledSkills = skillsList
      .filter((s) => s.enabled !== false)
      .map((s) => ({
        cmd: s.command || `/${s.id}`,
        desc: `${s.name}${s.description ? ` · ${s.description}` : ''}`,
        badge: '技能',
        run: () => {
          setSystemPrompt(s.body);
          setActiveSkill(s);
          setInput('');
        },
      }));
    const q = input.trim().toLowerCase();
    const all = [...builtins, ...enabledSkills];
    if (!q.startsWith('/')) return [];
    if (q === '/') return all;
    return all.filter((item) => item.cmd.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q.slice(1)));
  }, [input, skillsList, isEn, systemPrompt]);

  useEffect(() => {
    if (!input.startsWith('/')) return;
    setSlashIndex((prev) => (prev === 0 ? prev : 0));
  }, [input]);

  useEffect(() => {
    if (!activeId) return;
    draftsRef.current[activeId] = { text: input, attachments };
    const t = window.setTimeout(() => {
      try {
        // Strip base64 image payloads when persisting drafts so keystrokes never serialize multi-MB strings synchronously
        const compact: Record<string, DraftEntry> = {};
        for (const [cid, entry] of Object.entries(draftsRef.current)) {
          compact[cid] = {
            text: entry.text,
            attachments: entry.attachments.filter((a) => a.kind !== 'image'),
          };
        }
        workspaceStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(compact));
      } catch {}
    }, 800);
    return () => window.clearTimeout(t);
  }, [activeId, input, attachments]);

  // Cancel active generation when switching conversations or unmounting
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, [activeId]);

  function enqueueSqlWrite(task: () => Promise<void>) {
    const run = async () => {
      setSaveState('saving');
      try {
        await task();
        lastFailedWriteRef.current = null;
        setSaveError('');
        setSaveState('saved');
      } catch (err) {
        lastFailedWriteRef.current = task;
        setSaveError(err instanceof Error ? err.message : (isEn ? 'SQLite save failed' : 'SQLite 保存失败'));
        setSaveState('error');
      }
    };
    sqlWriteQueueRef.current = sqlWriteQueueRef.current.then(run, run);
  }

  function retryLastSqlWrite() {
    const task = lastFailedWriteRef.current;
    if (task) enqueueSqlWrite(task);
  }

  function persistSqlConversation(conv: { id: string; title: string; pinned?: boolean; archived?: boolean; settings?: ConversationSettings; updatedAt?: string }) {
    if (tempChatMode) return;
    const payload = {
      action: 'upsert-conversation',
      conversation: {
        ...conv,
        modelKey: selectedKey,
        settings: conv.settings ?? { systemPrompt, temperature, maxTokens, enableThinking, thinkingEffort, historyTurns },
      },
    };
    enqueueSqlWrite(async () => {
      const res = await fetch('/__desktop/v1/ai-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
    });
  }

  function persistSqlMessage(conversationId: string, msg: Message) {
    if (tempChatMode) return;
    const payload = { action: 'upsert-message', conversationId, message: msg };
    enqueueSqlWrite(async () => {
      const res = await fetch('/__desktop/v1/ai-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
    });
  }

  function updateConversation(id: string, updater: (c: Conversation) => Conversation) {
    setConversations((list) => list.map((c) => (c.id === id ? updater(c) : c)));
  }

  async function saveProfilesToDisk(nextProfiles: SavedApiProfile[]) {
    const res = await fetch('/__desktop/v1/local-ai/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profiles: nextProfiles }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(j?.error || (isEn ? `Failed to save profile (HTTP ${res.status})` : `保存档案失败（HTTP ${res.status}）`));
    }
    const savedList = Array.isArray(j?.result?.profiles) ? (j.result.profiles as SavedApiProfile[]) : nextProfiles;
    setProfiles(savedList);
    return savedList;
  }

  async function handleAddProfile(e: React.FormEvent) {
    e.preventDefault();
    const baseUrl = pBaseUrl.trim().replace(/\/+$/, '');
    const apiKey = pApiKey.trim();
    const model = pModel.trim() || 'deepseek-chat';
    const name = pName.trim() || 'Custom API';
    if (!baseUrl || !apiKey) {
      setPNoticeIsError(true);
      setPNotice(isEn ? 'Please enter both Base URL and API Key.' : '请填写接口地址（Base URL）与 API Key。');
      return;
    }
    const newProf: SavedApiProfile = { id: makeId(), name, baseUrl, model, visionCapability: pVision, apiKey };
    const next = [newProf, ...profiles];
    try {
      await saveProfilesToDisk(next);
      setSelectedKey(`profile::${newProf.id}`);
      setPApiKey('');
      setPVision('unknown');
      setPNoticeIsError(false);
      setPNotice(
        isEn
          ? `Saved profile "${name}" (API key stored securely in macOS Keychain).`
          : `已保存档案「${name}」（API 密钥已安全存入 macOS 钥匙串，前端不保留明文）。`,
      );
      setTimeout(() => setPNotice(''), 3500);
    } catch (err) {
      setPNoticeIsError(true);
      setPNotice(err instanceof Error ? err.message : (isEn ? 'Failed to save API profile.' : '保存 API 档案失败。'));
    }
  }

  async function handleDeleteProfile(id: string) {
    const next = profiles.filter((p) => p.id !== id);
    try {
      await saveProfilesToDisk(next);
      setPNoticeIsError(false);
      setPNotice('');
    } catch (err) {
      setPNoticeIsError(true);
      setPNotice(err instanceof Error ? err.message : (isEn ? 'Failed to delete API profile.' : '删除 API 档案失败。'));
    }
  }

  function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  async function handleTestConnection() {
    setConnTestState({ testing: true });
    const t0 = performance.now();
    try {
      const p = Number(customPort);
      const q = Number.isInteger(p) && p >= 1024 && p <= 65535 ? `?port=${p}` : '';
      const res = await fetch(`/__desktop/v1/local-ai/discover${q}`, { cache: 'no-store' });
      const ms = Math.max(1, Math.round(performance.now() - t0));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const list = Array.isArray(j?.result?.servers) ? (j.result.servers as LocalServerInfo[]) : [];
      setServers(list);
      const onlineServers = list.filter((s) => s.online);
      const loadedCount = onlineServers.reduce((n, s) => n + (Array.isArray(s.models) ? s.models.length : 0), 0);
      if (onlineServers.length === 0) {
        setConnTestState({ testing: false, ok: false, text: isEn ? `Offline · ${ms}ms` : `服务未启动 · ${ms}ms` });
      } else if (loadedCount === 0) {
        setConnTestState({ testing: false, ok: false, text: isEn ? `Online (0 models) · ${ms}ms` : `在线但未加载模型 · ${ms}ms` });
      } else {
        setConnTestState({ testing: false, ok: true, text: isEn ? `Online · ${ms}ms · ${loadedCount} model(s)` : `在线 · ${ms}ms · ${loadedCount} 模型` });
      }
    } catch {
      setConnTestState({ testing: false, ok: false, text: isEn ? 'Connection failed' : '连接检测失败' });
    }
  }

  const totalAttachmentPayloadBytes = useMemo(
    () => attachments.reduce((sum, a) => sum + estimateAttachmentBytes(a), 0),
    [attachments],
  );

  async function handleFilesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    const allFiles = Array.from(files);
    const added: Attachment[] = [];
    const report: AttachmentReportItem[] = [];
    const visionCap: VisionCapability = selectedModel?.visionCapability || 'unknown';
    let currentCount = attachments.length;
    let currentPayloadBytes = attachments.reduce((sum, a) => sum + estimateAttachmentBytes(a), 0);

    for (const file of allFiles) {
      if (currentCount >= MAX_ATTACHMENTS) {
        report.push({
          name: file.name,
          status: 'skipped',
          reason: isEn ? `Skipped: max ${MAX_ATTACHMENTS} attachments per message.` : `已跳过：单条消息最多附加 ${MAX_ATTACHMENTS} 个文件。`,
        });
        continue;
      }
      if (file.type.startsWith('image/')) {
        if (visionCap === 'no') {
          report.push({
            name: file.name,
            status: 'skipped',
            reason: isEn
              ? `Blocked: "${selectedModel?.displayName || ''}" does not support vision.`
              : `已拦截：当前模型「${selectedModel?.displayName || '未选择'}」不支持识图。`,
          });
          continue;
        }
        if (file.size > MAX_IMAGE_BYTES) {
          report.push({
            name: file.name,
            status: 'skipped',
            reason: isEn
              ? `Too large (${formatBytesMB(file.size)} > 4 MB limit).`
              : `超过单图上限（${formatBytesMB(file.size)} > 4 MB）。`,
          });
          continue;
        }
        const dataUrl = await readFileAsDataUrl(file);
        if (!dataUrl) {
          report.push({ name: file.name, status: 'skipped', reason: isEn ? 'Read failed.' : '图片读取失败。' });
          continue;
        }
        const encodedBytes = dataUrl.length;
        if (currentPayloadBytes + encodedBytes > MAX_TOTAL_PAYLOAD_BYTES) {
          report.push({
            name: file.name,
            status: 'skipped',
            reason: isEn
              ? `Total payload would exceed 18 MB limit (${formatBytesMB(currentPayloadBytes + encodedBytes)}).`
              : `已跳过：编码后总请求体将超过 18 MB 上限（预计 ${formatBytesMB(currentPayloadBytes + encodedBytes)}）。`,
          });
          continue;
        }
        added.push({ id: makeId(), name: file.name, size: file.size, kind: 'image', content: '', dataUrl, encodedBytes });
        currentCount += 1;
        currentPayloadBytes += encodedBytes;
        report.push({
          name: file.name,
          status: 'added',
          reason: visionCap === 'unknown'
            ? (isEn ? 'Added (model vision support is Unknown)' : '已添加（当前模型识图能力为「未知」）')
            : (isEn ? 'Added' : '已添加'),
        });
        continue;
      }

      const isRichDoc = RICH_DOC_EXT_RE.test(file.name) || file.type === 'application/pdf';
      if (isRichDoc) {
        if (file.size > MAX_RICH_DOC_BYTES) {
          report.push({
            name: file.name,
            status: 'skipped',
            reason: isEn
              ? `Too large (${formatBytesMB(file.size)} > 16 MB parser limit).`
              : `超过 16 MB 文档解析上限（当前 ${formatBytesMB(file.size)}）。`,
          });
          continue;
        }
        setParsingFiles(true);
        try {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          const parseRes = await fetch('/__desktop/v1/local-ai/parse-file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              filename: file.name,
              mimeType: file.type,
              base64Content: btoa(bin),
              maxChars: MAX_TEXT_CHARS,
            }),
          });
          const pj = await parseRes.json().catch(() => ({}));
          const parsed = pj?.result;
          if (!parseRes.ok || !parsed?.ok || !parsed?.text) {
            report.push({
              name: file.name,
              status: 'skipped',
              reason: pj?.error || parsed?.error || (isEn ? 'Failed to parse document.' : '文档解析失败。'),
            });
            continue;
          }
          const included = String(parsed.text);
          const encodedBytes = new TextEncoder().encode(included).length;
          if (currentPayloadBytes + encodedBytes > MAX_TOTAL_PAYLOAD_BYTES) {
            report.push({
              name: file.name,
              status: 'skipped',
              reason: isEn ? 'Total payload would exceed 18 MB limit.' : '已跳过：总附件体积超过 18 MB 上限。',
            });
            continue;
          }
          added.push({
            id: makeId(),
            name: file.name,
            size: file.size,
            kind: 'text',
            content: included,
            truncated: Boolean(parsed.truncated),
            originalChars: Number(parsed.originalChars) || included.length,
            includedChars: included.length,
            encodedBytes,
          });
          currentCount += 1;
          currentPayloadBytes += encodedBytes;
          report.push({
            name: file.name,
            status: parsed.truncated ? 'truncated' : 'added',
            reason: parsed.truncated
              ? (isEn
                  ? `Parsed ${String(parsed.kind || 'doc').toUpperCase()} (${parsed.pages || 1}p) · truncated to ${included.length.toLocaleString()} / ${Number(parsed.originalChars).toLocaleString()} chars.`
                  : `已解析 ${String(parsed.kind || '文档').toUpperCase()}（${parsed.pages || 1} 页），已截断保留前 ${included.length.toLocaleString()} / ${Number(parsed.originalChars).toLocaleString()} 字（完整全文可导入知识库）。`)
              : (isEn
                  ? `Parsed ${String(parsed.kind || 'doc').toUpperCase()} (${parsed.pages || 1}p, ${included.length.toLocaleString()} chars)`
                  : `已解析 ${String(parsed.kind || '文档').toUpperCase()}（${parsed.pages || 1} 页，${included.length.toLocaleString()} 字）`),
          });
        } catch {
          report.push({ name: file.name, status: 'skipped', reason: isEn ? 'Document parser error.' : '文档解析服务异常。' });
        } finally {
          setParsingFiles(false);
        }
        continue;
      }

      if (file.size > MAX_TEXT_FILE_BYTES) {
        report.push({
          name: file.name,
          status: 'skipped',
          reason: isEn
            ? `Too large (${formatBytesMB(file.size)} > 300 KB). Import into Knowledge Base for full retrieval.`
            : `超过 300 KB 限制（${formatBytesMB(file.size)}）；建议导入「知识库 / PDF」进行完整检索。`,
        });
        continue;
      }
      let text = '';
      try {
        text = await file.text();
      } catch {
        report.push({ name: file.name, status: 'skipped', reason: isEn ? 'Failed to read file.' : '文件读取失败。' });
        continue;
      }
      if (!text.trim()) {
        report.push({ name: file.name, status: 'skipped', reason: isEn ? 'Empty or non-text file.' : '文件内容为空或无法解析为纯文本。' });
        continue;
      }
      const originalChars = text.length;
      const truncated = originalChars > MAX_TEXT_CHARS;
      const included = truncated ? text.slice(0, MAX_TEXT_CHARS) : text;
      const encodedBytes = new TextEncoder().encode(included).length;
      if (currentPayloadBytes + encodedBytes > MAX_TOTAL_PAYLOAD_BYTES) {
        report.push({
          name: file.name,
          status: 'skipped',
          reason: isEn ? 'Total payload would exceed 18 MB limit.' : '已跳过：总附件体积超过 18 MB 上限。',
        });
        continue;
      }
      added.push({
        id: makeId(),
        name: file.name,
        size: file.size,
        kind: 'text',
        content: included,
        truncated,
        originalChars,
        includedChars: included.length,
        encodedBytes,
      });
      currentCount += 1;
      currentPayloadBytes += encodedBytes;
      report.push({
        name: file.name,
        status: truncated ? 'truncated' : 'added',
        reason: truncated
          ? (isEn
              ? `Truncated to ${MAX_TEXT_CHARS.toLocaleString()} / ${originalChars.toLocaleString()} chars (remove or import to KB for full text).`
              : `已截断：仅保留前 ${MAX_TEXT_CHARS.toLocaleString()} / ${originalChars.toLocaleString()} 字（可移除或改导入知识库）。`)
          : (isEn ? 'Added' : '已添加'),
      });
    }

    if (added.length > 0) setAttachments((prev) => [...prev, ...added]);
    if (report.length > 0) setAttachmentReport(report);
    if (visionCap === 'unknown' && added.some((a) => a.kind === 'image')) {
      setVisionNotice(
        isEn
          ? `Vision capability of "${selectedModel?.displayName || ''}" is Unknown. Images are attached, but the provider may reject them if it is text-only.`
          : `提示：当前模型「${selectedModel?.displayName || ''}」的识图能力标记为「未知」，不能保证支持图片；若发送失败请在 API 档案中标注能力或切换视觉模型。`,
      );
    }
  }

  async function runChat(
    messages: Message[],
    conversationId: string,
    assistantId: string,
    previousVersions: MessageVersion[] = [],
    originalDraft?: { text: string; attachments: Attachment[] },
  ) {
    if (!selectedModel) return;
    setLoading(true);
    setStatus(isEn ? `Connecting to ${selectedModel.displayName}…` : `正在连接 ${selectedModel.displayName}…`);
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = performance.now();
    let repetitionStopped = false;
    let latestStreamed: Message = { id: assistantId, role: 'assistant', content: '', reasoning: '', status: 'streaming', modelName: selectedModel.displayName, ...(previousVersions.length ? { versions: previousVersions, activeVersion: previousVersions.length - 1 } : {}) };

    try {
      const pickedPart = selectedStudyItems.length > 0
        ? `\n\n[以下是用户主动勾选的特定学习资料，请优先围绕这些资料回答并在结尾注明引用来源]\n${selectedStudyItems
            .map((item, idx) => `(${idx + 1}) [${item.kind === 'cue' ? 'CUE 错题' : item.kind === 'kb' ? '知识库资料' : '本地笔记'}] ${item.title}\n${item.content.slice(0, 4000)}`)
            .join('\n\n')}`
        : '';
      const summaryPart = injectStudyCtx && studyCtx?.promptSnippet
        ? `\n\n[以下是用户主动开启的今日学习摘要]\n${studyCtx.promptSnippet}`
        : '';
      const ctxPart = `${pickedPart}${summaryPart}`;
      const nowLocal = new Date();
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
      const runtimeContextNote = isEn
        ? `\n\n[Runtime Context: UI Language = English | Local Time = ${nowLocal.toLocaleString('en-US', { hour12: false })} (${tz}) | Platform = JackYun Desktop macOS. Reply in English unless the user explicitly writes in another language.]`
        : `\n\n[运行上下文：界面语言 = 简体中文 | 本地时间 = ${nowLocal.toLocaleString('zh-CN', { hour12: false })} (${tz}) | 平台 = JackYun Desktop macOS。请优先使用简体中文回复（除非用户明确要求其他语言）。]`;
      const activeMemoryItems = (!tempChatMode && memoryAutoInject) ? aiMemories.filter((m) => m.enabled).slice(0, 24) : [];
      const memoryPart = activeMemoryItems.length > 0
        ? `\n\n[Persistent User Memory]\n${activeMemoryItems.map((m) => `- [${m.category}] ${m.content}`).join('\n')}`
        : '';

      // Hybrid Vector + BM25 Local Knowledge Base Auto-RAG retrieval
      let ragPart = '';
      let retrievedRagCitations: Message['ragCitations'] = undefined;
      const latestUserMsg = [...messages].reverse().find((m) => m.role === 'user');
      const latestUserQuery = (latestUserMsg?.content || '').trim();
      if (ragEnabled && latestUserQuery.length >= 2) {
        try {
          setStatus(isEn ? 'Searching local RAG knowledge base…' : '正在检索本地向量知识库（Hybrid RAG）…');
          const ragRes = await fetch('/__desktop/v1/kb', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'search',
              query: latestUserQuery,
              docIds: ragSelectedDocIds,
              limit: 5,
              mode: 'hybrid',
            }),
            signal: controller.signal,
          });
          if (ragRes.ok) {
            const rj = await ragRes.json().catch(() => null);
            const hits = Array.isArray(rj?.result?.chunks) ? rj.result.chunks : [];
            if (hits.length > 0) {
              retrievedRagCitations = hits.map((h: { docTitle?: string; filename?: string; pageHint?: number; chunkIndex?: number; citation?: string; score?: number }) => ({
                docTitle: String(h.docTitle || h.filename || 'Document'),
                filename: String(h.filename || ''),
                pageHint: Number(h.pageHint || 1),
                chunkIndex: Number(h.chunkIndex || 0),
                citation: String(h.citation || h.docTitle || 'KB'),
                score: Number(h.score || 0),
              }));
              latestStreamed = { ...latestStreamed, ragCitations: retrievedRagCitations };
              ragPart = `\n\n[Local Knowledge Base RAG Context — Cite relevant chunks inline as [1], [2], etc.]\n${hits
                .map((h: { docTitle?: string; pageHint?: number; content?: string }, i: number) => `[${i + 1}] ${h.docTitle || 'Document'} (p.${h.pageHint || 1}):\n${String(h.content || '').slice(0, 1200)}`)
                .join('\n\n')}`;
            }
          }
        } catch {
          // Non-fatal RAG fallback
        }
      }
      const deepResearchPart = deepResearchMode
        ? (isEn
            ? '\n\n[Deep Research Mode Active: Produce a thorough, multi-section research report with Executive Summary, Key Findings, Comparative Analysis, Evidence/Citations, and Actionable Recommendations.]'
            : '\n\n[深度研究模式已开启：请像 Gemini Deep Research 一样先系统性拆解问题、充分检索本地与联网信息，输出结构严谨的深度研究报告（含核心结论、分维度分析、数据/来源引用与可执行建议）。]')
        : '';
      const canvasPart = canvasMode
        ? (isEn
            ? '\n\n[Canvas Mode Active: When writing an article, report, HTML app, SVG diagram, or standalone code file, output clean, complete, self-contained content ready to render in the side-by-side Canvas panel.]'
            : '\n\n[Canvas 画布模式已开启：当生成文章、报告、交互式 HTML 网页、SVG 图表或完整代码文件时，请输出结构完整、可直接渲染预览的独立内容。]')
        : '';
      const effectiveSystemPrompt = `${systemPrompt}${runtimeContextNote}${deepResearchPart}${canvasPart}${memoryPart}${ragPart}${ctxPart}`;
      const canSendVision = selectedModel.visionCapability !== 'no';
      const trimmedHistory = messages
        .filter((m) => !m.failed || (harnessMode && Boolean(m.toolTrace?.length)))
        .slice(-Math.max(2, historyTurns * 2))
        .map((m) => {
          const feedback = harnessMode && m.role === 'assistant' ? formatToolFeedback(m.toolTrace) : '';
          const textForModel = m.role === 'user' ? buildUserPayloadText(m, isEn) : `${m.content}${feedback ? `\n\n[实际工具状态]\n${feedback}` : ''}`;
          if (canSendVision && Array.isArray(m.images) && m.images.length > 0) {
            return {
              role: m.role,
              content: [
                { type: 'text', text: textForModel || (isEn ? 'Please analyze this image.' : '请分析这张图片。') },
                ...m.images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
              ],
            };
          }
          return { role: m.role, content: textForModel };
        });
      const payloadMessages = [{ role: 'system', content: effectiveSystemPrompt }, ...trimmedHistory];

      if (harnessMode && (selectedModel.kind === 'local' || selectedModel.kind === 'profile')) {
        setStatus(isEn ? `${selectedModel.displayName} · Agent streaming…` : `${selectedModel.displayName} · Agent 正在流式规划并执行…`);
        const hRes = await fetch('/__desktop/v1/harness', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'agent-turn',
            stream: true,
            sessionId: conversationId,
            model: selectedModel.modelSpec,
            messages: trimmedHistory,
            systemPrompt: effectiveSystemPrompt,
            temperature,
            enable_thinking: enableThinking,
            thinking_effort: thinkingEffort,
            sandboxMode,
            allowWebSearch,
            interfaceLanguage: lang,
          }),
          signal: controller.signal,
        });
        if (!hRes.ok) {
          const hJson = await hRes.json().catch(() => ({}));
          throw new Error(hJson?.error || `Harness 执行失败 (HTTP ${hRes.status})`);
        }
        const reader = hRes.body?.getReader();
        if (!reader) throw new Error('Agent 流式通道不可用');
        const decoder = new TextDecoder();
        let sseBuf = '';
        let liveTrace: ToolTraceItem[] = [];
        let liveContent = '';
        let liveReasoning = '';
        let receivedAgentDone = false;
        let liveFinishReason = 'stop';
        let lastSavedAt = 0;
        persistSqlMessage(conversationId, latestStreamed);

        const syncLiveAgentMsg = (forceSave = false) => {
          const split = splitThinkTags(liveContent, liveReasoning);
          const elapsedMs = Math.round(performance.now() - startedAt);
          latestStreamed = {
            ...latestStreamed,
            id: assistantId,
            role: 'assistant',
            content: split.content,
            reasoning: split.reasoning,
            toolTrace: liveTrace,
            failed: false,
            status: 'streaming',
            modelName: `${selectedModel.displayName} · Harness`,
            elapsedMs,
          };
          updateConversation(conversationId, (conv) => ({
            ...conv,
            updatedAt: new Date().toISOString(),
            messages: conv.messages.map((m) => (m.id === assistantId ? { ...m, ...latestStreamed } : m)),
          }));
          const nowMs = Date.now();
          if (forceSave || lastSavedAt === 0 || nowMs - lastSavedAt >= 1500) {
            lastSavedAt = nowMs;
            persistSqlMessage(conversationId, latestStreamed);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            let ev: Record<string, unknown>;
            try { ev = JSON.parse(dataStr); } catch { continue; }
            if (ev.type === 'step_start') {
              setStatus(`${selectedModel.displayName} · Agent 第 ${ev.step}/${ev.maxSteps} 步规划中…`);
            } else if (ev.type === 'delta') {
              if (typeof ev.content === 'string') liveContent = ev.content;
              if (typeof ev.reasoning === 'string') liveReasoning = ev.reasoning;
              setStatus(`${selectedModel.displayName} · Agent 第 ${ev.step} 步流式输出中…`);
              syncLiveAgentMsg(false);
              if (hasRunawayRepetition(latestStreamed.reasoning || '') || hasRunawayRepetition(latestStreamed.content || '')) {
                repetitionStopped = true;
                controller.abort();
                throw new Error('检测到模型持续重复内容，已停止生成；已保留现有内容，可以调整问题或切换模型后重试。');
              }
            } else if (ev.type === 'tool_start') {
              setStatus(`${selectedModel.displayName} · 正在调用工具 ${String(ev.name || '')}…`);
            } else if (ev.type === 'tool_result' && ev.traceItem) {
              liveTrace = [...liveTrace, ev.traceItem as ToolTraceItem];
              syncLiveAgentMsg(true);
            } else if (ev.type === 'pending_approval' && ev.traceItem) {
              liveTrace = [...liveTrace, ev.traceItem as ToolTraceItem];
              if (typeof ev.content === 'string') liveContent = ev.content;
              syncLiveAgentMsg(true);
            } else if (ev.type === 'done' && ev.result && typeof ev.result === 'object') {
              receivedAgentDone = true;
              const out = ev.result as { content?: string; reasoning?: string; toolTrace?: ToolTraceItem[]; finishReason?: string };
              if (typeof out.content === 'string') liveContent = out.content;
              if (typeof out.reasoning === 'string' && out.reasoning) liveReasoning = out.reasoning;
              if (Array.isArray(out.toolTrace)) liveTrace = out.toolTrace;
              if (typeof out.finishReason === 'string' && out.finishReason) liveFinishReason = out.finishReason;
            } else if (ev.type === 'error') {
              throw new Error(String(ev.message || 'Agent 执行失败'));
            }
          }
        }

        if (!receivedAgentDone) throw new Error(isEn ? 'Agent response ended before completion. No action can be assumed successful; retry and inspect the tool results.' : 'Agent 响应在完成前中断，无法确认操作是否成功。请检查工具记录后重试。');
        const split = splitThinkTags(liveContent, liveReasoning);
        if (!split.content.trim()) throw new Error(isEn ? 'The model returned no final answer. Check the tool results and retry.' : '模型没有返回最终回答。请检查工具记录后重试。');
        const harnessMsg: Message = {
          ...latestStreamed,
          id: assistantId,
          role: 'assistant',
          content: split.content,
          reasoning: split.reasoning,
          toolTrace: liveTrace,
          failed: false,
          status: 'complete',
          finishReason: liveFinishReason,
          modelName: `${selectedModel.displayName} · Harness`,
          ...(retrievedRagCitations ? { ragCitations: retrievedRagCitations } : {}),
          elapsedMs: Math.round(performance.now() - startedAt),
        };
        updateConversation(conversationId, (conv) => ({
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: conv.messages.map((m) => (m.id === assistantId ? { ...m, ...harnessMsg } : m)),
        }));
        persistSqlMessage(conversationId, harnessMsg);
        if (canvasMode && split.content.trim().length > 120) {
          setCanvasDoc(extractCanvasFromMessage(split.content, active?.title || 'AI 画布'));
        }
        if (messages.length <= 2 && latestUserQuery && split.content.trim()) {
          void generateSmartTitle(conversationId, latestUserQuery, split.content);
        }
        setStatus('');
        return;
      }

      if (selectedModel.kind === 'companion' && selectedModel.companionProvider) {
        const providerId = selectedModel.companionProvider;
        const historyLines = trimmedHistory.slice(-8).map((item) => {
          const roleLabel = item.role === 'user' ? (isEn ? 'User' : '用户') : (isEn ? 'Assistant' : '助手');
          const textContent = typeof item.content === 'string'
            ? item.content
            : Array.isArray(item.content)
              ? item.content.map((part: { type?: string; text?: string }) => (part.type === 'text' ? String(part.text || '') : '')).filter(Boolean).join('\n')
              : '';
          return `${roleLabel}: ${textContent.trim()}`;
        }).filter(Boolean);
        const extraContext = `${deepResearchPart}${canvasPart}${memoryPart}${ragPart}${ctxPart}`.trim();
        const relayPromptParts: string[] = [];
        if (extraContext) {
          relayPromptParts.push(extraContext);
        }
        if (historyLines.length > 1) {
          relayPromptParts.push(
            isEn
              ? `[Conversation History]\n${historyLines.slice(0, -1).join('\n\n')}`
              : `[历史对话上下文]\n${historyLines.slice(0, -1).join('\n\n')}`
          );
        }
        const finalUserText = historyLines.length > 0
          ? historyLines[historyLines.length - 1].replace(/^(User|用户):\s*/, '')
          : latestUserQuery;
        relayPromptParts.push(finalUserText);
        const relayPrompt = relayPromptParts.join('\n\n').trim();

        persistSqlMessage(conversationId, latestStreamed);
        setStatus(isEn ? `Dispatching to ${selectedModel.displayName}…` : `正在通过 Companion 插件派发到 ${selectedModel.displayName}…`);

        const reqRes = await fetch('/__desktop/v1/companion/web-ai/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: providerId,
            prompt: relayPrompt,
            conversationMode: 'jackyun',
            source: 'desktop-ai-workspace',
          }),
          signal: controller.signal,
        });
        const reqJson = await reqRes.json().catch(() => null);
        if (!reqRes.ok || !reqJson?.ok || !reqJson?.requestId) {
          throw new Error(reqJson?.error || (isEn ? 'Failed to dispatch Companion Web AI job.' : 'Companion 插件中转派发失败'));
        }
        const requestId = String(reqJson.requestId);
        if (!reqJson.companionOnline) {
          setStatus(
            isEn
              ? 'Waiting for JackYun Companion browser extension heartbeat…'
              : '插件当前未在线，正在等待 Chrome 中的 JackYun Companion 心跳接入…'
          );
        }

        const deadline = Date.now() + 320_000;
        while (Date.now() < deadline) {
          if (controller.signal.aborted) {
            void fetch('/__desktop/v1/companion/web-ai/cancel', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ requestId }),
            }).catch(() => {});
            throw new DOMException('Aborted', 'AbortError');
          }
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve();
            }, 900);
            const onAbort = () => {
              window.clearTimeout(timer);
              reject(new DOMException('Aborted', 'AbortError'));
            };
            controller.signal.addEventListener('abort', onAbort, { once: true });
          }).catch((err) => {
            void fetch('/__desktop/v1/companion/web-ai/cancel', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ requestId }),
            }).catch(() => {});
            throw err;
          });

          const jobRes = await fetch(`/__desktop/v1/companion/web-ai/job?requestId=${encodeURIComponent(requestId)}`, {
            cache: 'no-store',
            signal: controller.signal,
          });
          const jobJson = await jobRes.json().catch(() => null);
          const job = jobJson?.job;
          if (!job) {
            throw new Error(isEn ? 'Companion relay job lost.' : 'Companion 中转任务状态丢失');
          }
          const stageText = String(job.detail || '').trim();
          if (stageText) {
            setStatus(`${selectedModel.displayName} · ${stageText}`);
          }
          if (job.stage === 'complete') {
            const replyText = String(job.reply || '').trim();
            const completedMsg: Message = {
              ...latestStreamed,
              id: assistantId,
              role: 'assistant',
              content: replyText || (isEn ? '(Empty reply returned from browser tab)' : '（网页端返回了空回复）'),
              failed: false,
              status: 'complete',
              modelName: selectedModel.displayName,
              ...(retrievedRagCitations ? { ragCitations: retrievedRagCitations } : {}),
              elapsedMs: Math.round(performance.now() - startedAt),
            };
            updateConversation(conversationId, (conv) => ({
              ...conv,
              updatedAt: new Date().toISOString(),
              messages: conv.messages.map((m) => (m.id === assistantId ? { ...m, ...completedMsg } : m)),
            }));
            persistSqlMessage(conversationId, completedMsg);
            if (canvasMode && replyText.length > 120) {
              setCanvasDoc(extractCanvasFromMessage(replyText, active?.title || 'AI 画布'));
            }
            if (messages.length <= 2 && latestUserQuery && replyText) {
              void generateSmartTitle(conversationId, latestUserQuery, replyText);
            }
            setStatus('');
            void refreshCompanionWebAiStatus();
            return;
          }
          if (job.stage === 'error' || job.stage === 'cancelled') {
            throw new Error(String(job.error || job.detail || (isEn ? 'Companion Web AI relay failed.' : '插件中转执行失败')));
          }
        }
        void fetch('/__desktop/v1/companion/web-ai/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestId }),
        }).catch(() => {});
        throw new Error(isEn ? 'Companion Web AI relay timed out.' : '插件中转等待超时，请确认浏览器已登录对应 AI 网站且插件保持开启');
      }

      if (selectedModel.kind !== 'local' && selectedModel.kind !== 'profile') {
        throw new Error('未选择有效模型');
      }
      const response = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: selectedModel.modelSpec,
          messages: payloadMessages,
          stream: true,
          enable_thinking: enableThinking,
          thinking_effort: thinkingEffort,
          temperature,
          max_tokens: thinkingEffort === 'high' ? Math.max(maxTokens, 16384) : maxTokens,
          interfaceLanguage: lang,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        let errMsg = `AI 请求失败（HTTP ${response.status}）`;
        try {
          const parsed = JSON.parse(text);
          errMsg = parsed?.error?.message || parsed?.error || parsed?.message || errMsg;
        } catch {
          if (text.trim()) errMsg = text.trim().slice(0, 240);
        }
        throw new Error(errMsg);
      }

      let lastSavedAt = 0;
      let lastUiFlushAt = 0;
      let pendingUiTimer: number | null = null;
      let pendingStatusText = '';

      const flushStreamUi = () => {
        if (pendingUiTimer !== null) {
          window.clearTimeout(pendingUiTimer);
          pendingUiTimer = null;
        }
        lastUiFlushAt = performance.now();
        if (pendingStatusText) setStatus(pendingStatusText);
        const snap = { ...latestStreamed };
        updateConversation(conversationId, (conv) => ({
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: conv.messages.map((m) => (m.id === assistantId ? { ...m, ...snap } : m)),
        }));
      };

      // Persist initial streaming placeholder so crash/exit can always recover
      persistSqlMessage(conversationId, latestStreamed);
      try {
        await readAiStream(response, (result) => {
          const split = splitThinkTags(result.content, result.reasoning);
          const estTokens = result.usage?.output && result.usage.output > 0
            ? result.usage.output
            : estimateTokenCount(split.content + split.reasoning);
          const elapsedMs = Math.round(performance.now() - startedAt);
          const elapsedSec = Math.max(0.1, elapsedMs / 1000);
          const tokPerSec = Math.round(estTokens / elapsedSec);
          pendingStatusText = split.content
            ? `${selectedModel.displayName} · 正在流式输出 (${tokPerSec} tok/s)…`
            : `${selectedModel.displayName} · 正在思考 (${elapsedSec.toFixed(1)}s · ${tokPerSec} tok/s)…`;
          latestStreamed = {
            ...latestStreamed,
            id: assistantId,
            role: 'assistant',
            content: split.content,
            reasoning: split.reasoning,
            failed: false,
            status: 'streaming',
            modelName: selectedModel.displayName,
            elapsedMs,
            charsPerSec: tokPerSec,
          };

          // Throttle React + Markdown commits to ~16fps (64ms) to eliminate streaming jank
          const nowPerf = performance.now();
          if (nowPerf - lastUiFlushAt >= 64) {
            flushStreamUi();
          } else if (pendingUiTimer === null) {
            pendingUiTimer = window.setTimeout(flushStreamUi, 64 - (nowPerf - lastUiFlushAt));
          }

          const nowMs = Date.now();
          if (lastSavedAt === 0 || nowMs - lastSavedAt >= 1800) {
            lastSavedAt = nowMs;
            persistSqlMessage(conversationId, latestStreamed);
          }
          if (hasRunawayRepetition(split.reasoning) || hasRunawayRepetition(split.content)) {
            repetitionStopped = true;
            controller.abort();
          }
        });
      } finally {
        if (pendingUiTimer !== null) {
          window.clearTimeout(pendingUiTimer);
          pendingUiTimer = null;
        }
      }
      flushStreamUi();
      if (repetitionStopped) throw new Error('检测到模型持续重复内容，已停止生成；已保留现有内容，可以调整问题或切换模型后重试。');
      const completedMsg: Message = {
        ...latestStreamed,
        status: 'complete',
        failed: false,
        ...(previousVersions.length ? { versions: [...previousVersions, { content: latestStreamed.content, reasoning: latestStreamed.reasoning, modelName: latestStreamed.modelName, elapsedMs: latestStreamed.elapsedMs, charsPerSec: latestStreamed.charsPerSec }], activeVersion: previousVersions.length } : {}),
      };
      updateConversation(conversationId, (conv) => ({
        ...conv,
        updatedAt: new Date().toISOString(),
        messages: conv.messages.map((m) => {
          if (m.id !== assistantId) return m;
          const prevVersions = Array.isArray(m.versions) ? m.versions : [];
          const nextVersions = prevVersions.length > 0
            ? [
                ...prevVersions,
                {
                  content: completedMsg.content,
                  reasoning: completedMsg.reasoning,
                  modelName: completedMsg.modelName,
                  elapsedMs: completedMsg.elapsedMs,
                  charsPerSec: completedMsg.charsPerSec,
                },
              ]
            : undefined;
          return {
            ...m,
            ...completedMsg,
            ...(nextVersions ? { versions: nextVersions, activeVersion: nextVersions.length - 1 } : {}),
          };
        }),
      }));
      persistSqlMessage(conversationId, completedMsg);
      if (canvasMode && completedMsg.content && completedMsg.content.trim().length > 120) {
        setCanvasDoc(extractCanvasFromMessage(completedMsg.content, active?.title || 'AI 画布'));
      }
      if (messages.length <= 2 && latestUserQuery && completedMsg.content?.trim()) {
        void generateSmartTitle(conversationId, latestUserQuery, completedMsg.content);
      }
      setStatus('');
    } catch (err) {
      const isAbort = !repetitionStopped && err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        setConversations((list) =>
          list.map((conv) => {
            if (conv.id !== conversationId) return conv;
            return {
              ...conv,
              messages: conv.messages.map((m) => {
                if (m.id !== assistantId) return m;
                const hasPartial = Boolean(m.content?.trim() || m.reasoning?.trim());
                const stoppedMsg: Message = hasPartial
                  ? { ...m, failed: false, status: 'stopped' }
                  : { ...m, content: '已手动停止生成。', failed: true, status: 'stopped' };
                persistSqlMessage(conversationId, stoppedMsg);
                return stoppedMsg;
              }),
            };
          }),
        );
      } else {
        const msg = repetitionStopped ? (isEn ? 'Repeated output detected. Generation was stopped and the partial response was saved; retry or choose another model.' : '检测到模型持续重复内容，已停止生成；已保留现有内容，可以调整问题或切换模型后重试。') : err instanceof Error ? err.message : 'AI 请求失败，请重试。';
        const hasPartial = Boolean(latestStreamed.content?.trim() || latestStreamed.reasoning?.trim());
        const errMsg: Message = hasPartial
          ? {
              ...latestStreamed,
              failed: false,
              status: 'interrupted',
              errorMessage: msg,
            }
          : {
              ...latestStreamed,
              content: msg,
              failed: true,
              status: 'error',
              errorMessage: msg,
            };
        updateConversation(conversationId, (conv) => ({
          ...conv,
          messages: conv.messages.map((m) => (m.id === assistantId ? { ...m, ...errMsg } : m)),
        }));
        persistSqlMessage(conversationId, errMsg);
        if (!hasPartial && originalDraft) {
          setInput(originalDraft.text);
          setAttachments(originalDraft.attachments);
        }
      }
      setStatus('');
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  handleSendRef.current = handleSend;
  function handleSend(overridePrompt?: string) {
    const rawText = (overridePrompt !== undefined ? overridePrompt : input).trim();
    if ((!rawText && attachments.length === 0) || loading || !active || !selectedModel) return;
    if (totalAttachmentPayloadBytes > MAX_TOTAL_PAYLOAD_BYTES) {
      setVisionNotice(
        isEn
          ? `Attachments total ${formatBytesMB(totalAttachmentPayloadBytes)}, exceeding the 18 MB request limit. Remove one or more files before sending.`
          : `当前附件编码总大小 ${formatBytesMB(totalAttachmentPayloadBytes)}，已超过 18 MB 请求上限，请先移除部分附件后再发送。`,
      );
      return;
    }
    const textAttachments = attachments.filter((a) => a.kind !== 'image');
    const imageAttachments = attachments.filter((a) => a.kind === 'image' && a.dataUrl);
    if (imageAttachments.length > 0 && selectedModel.visionCapability === 'no') {
      setVisionNotice(
        isEn
          ? `Model "${selectedModel.displayName}" does not support vision. Remove images or switch models.`
          : `当前模型「${selectedModel.displayName}」不支持识图，请先移除图片或切换支持视觉的模型。`,
      );
      return;
    }
    const userMsg: Message = {
      id: makeId(),
      role: 'user',
      content: rawText,
      attachments: textAttachments.map((a) => ({ name: a.name, size: a.size, content: a.content })),
      images: imageAttachments.map((a) => ({ name: a.name, dataUrl: a.dataUrl || '' })),
    };
    const assistantMsg: Message = { id: makeId(), role: 'assistant', content: '' };
    const history = [...active.messages.filter((m) => !m.failed), userMsg];
    const nextTitle = active.messages.length ? active.title : (rawText || attachments[0]?.name || '新对话').slice(0, 28);
    const nowIso = new Date().toISOString();
    updateConversation(active.id, (c) => ({
      ...c,
      title: nextTitle,
      messages: [...history, assistantMsg],
      updatedAt: nowIso,
    }));
    persistSqlConversation({ id: active.id, title: nextTitle, pinned: active.pinned, updatedAt: nowIso });
    persistSqlMessage(active.id, userMsg);
    const sentDraft = { text: rawText, attachments: [...attachments] };
    userScrolledUpRef.current = false;
    setInput('');
    setAttachments([]);
    void runChat(history, active.id, assistantMsg.id, [], sentDraft);
  }

  function handleRegenerateFrom(assistantMsgId: string) {
    if (!active || loading || !selectedModel) return;
    const idx = active.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx < 1) return;
    const existing = active.messages[idx];
    const archivedVersions: MessageVersion[] = Array.isArray(existing.versions) && existing.versions.length > 0
      ? [...existing.versions]
      : existing.content && !existing.failed
        ? [{ content: existing.content, reasoning: existing.reasoning, modelName: existing.modelName, elapsedMs: existing.elapsedMs, charsPerSec: existing.charsPerSec }]
        : [];
    const history = active.messages.slice(0, idx).filter((m) => !m.failed);
    // Reuse the same assistant message ID so retrying never creates duplicate rows in SQLite
    const resetAssistant: Message = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      reasoning: '',
      failed: false,
      status: 'streaming',
      versions: archivedVersions,
      activeVersion: archivedVersions.length,
    };
    updateConversation(active.id, (c) => ({ ...c, messages: [...history, resetAssistant] }));
    void runChat(history, active.id, assistantMsgId, archivedVersions);
  }

  function forkConversationFromMessage(msgId: string) {
    if (!active || loading) return;
    const idx = active.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const clonedMessages = active.messages.slice(0, idx + 1).map((m) => ({ ...m, id: makeId() }));
    const forkedTitle = `${active.title.replace(/ \(分支\)$/, '').slice(0, 22)} (分支)`;
    const forked: Conversation = {
      id: makeId(),
      title: forkedTitle,
      modelKey: active.modelKey || selectedModel?.key || '',
      settings: active.settings ? { ...active.settings } : undefined,
      messages: clonedMessages,
      updatedAt: new Date().toISOString(),
    };
    setConversations((list) => [forked, ...list]);
    setActiveId(forked.id);
    persistSqlConversation({ id: forked.id, title: forked.title, settings: forked.settings, updatedAt: forked.updatedAt });
    for (const cm of clonedMessages) persistSqlMessage(forked.id, cm);
  }

  function handleSwitchMessageVersion(msgId: string, delta: number) {
    if (!active) return;
    const current = active.messages.find((m) => m.id === msgId);
    if (!current?.versions || current.versions.length < 2) return;
    const index = ((current.activeVersion ?? current.versions.length - 1) + delta + current.versions.length) % current.versions.length;
    const version = current.versions[index];
    persistSqlMessage(active.id, { ...current, ...version, activeVersion: index });
    updateConversation(active.id, (c) => ({
      ...c,
      messages: c.messages.map((m) => {
        if (m.id !== msgId || !Array.isArray(m.versions) || m.versions.length < 2) return m;
        const currentIdx = typeof m.activeVersion === 'number' ? m.activeVersion : m.versions.length - 1;
        const nextIdx = (currentIdx + delta + m.versions.length) % m.versions.length;
        const picked = m.versions[nextIdx];
        return {
          ...m,
          content: picked.content,
          reasoning: picked.reasoning,
          modelName: picked.modelName || m.modelName,
          elapsedMs: picked.elapsedMs,
          charsPerSec: picked.charsPerSec,
          activeVersion: nextIdx,
        };
      }),
    }));
  }

  function handleContinueFrom(assistantMsgId: string) {
    if (!active || loading || !selectedModel) return;
    const idx = active.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx < 1) return;
    const target = active.messages[idx];
    const prevHistory = active.messages.slice(0, idx).filter((m) => !m.failed);
    const continueUser: Message = {
      id: makeId(),
      role: 'user',
      content: '请紧接上一条未完成的回答继续写完，不要重复已输出的部分。',
    };
    const nextAssistant: Message = { id: makeId(), role: 'assistant', content: '', status: 'streaming' };
    const history = [...prevHistory, { ...target, failed: false, status: 'complete' as const }, continueUser];
    updateConversation(active.id, (c) => ({ ...c, messages: [...history, nextAssistant] }));
    persistSqlMessage(active.id, continueUser);
    void runChat(history, active.id, nextAssistant.id);
  }

  function handleSaveEditedUserMsg(msgId: string) {
    if (!active || loading || !selectedModel || !editingText.trim()) return;
    const idx = active.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const updatedUser: Message = { ...active.messages[idx], content: editingText.trim() };
    const history = [...active.messages.slice(0, idx), updatedUser];
    const freshAssistant: Message = { id: makeId(), role: 'assistant', content: '' };
    updateConversation(active.id, (c) => ({ ...c, messages: [...history, freshAssistant] }));
    setEditingMsgId(null);
    setEditingText('');
    void runChat(history, active.id, freshAssistant.id);
  }

  function copyMessage(msg: Message) {
    void navigator.clipboard?.writeText(msg.content);
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1500);
  }

  function exportActiveMarkdown() {
    if (!active) return;
    const md = [
      `# ${active.title}`,
      `导出时间：${new Date().toLocaleString()}`,
      '',
      ...active.messages.flatMap((m) => [
        `## ${m.role === 'user' ? '用户' : `AI (${m.modelName || 'JackYun AI'})`}`,
        m.reasoning ? `> 思考过程：\n> ${m.reasoning.replace(/\n/g, '\n> ')}\n` : '',
        m.content,
        '',
      ]),
    ].join('\n');
    downloadTextFile(`${active.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'chat'}.md`, md);
  }

  async function exportAllChatsJson() {
    try {
      const res = await fetch('/__desktop/v1/ai-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'export-json' }),
      });
      const j = await res.json();
      if (res.ok && j?.result) {
        downloadTextFile(`jackyun-ai-chats-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(j.result, null, 2), 'application/json;charset=utf-8');
        setChatBackupNotice(`已导出 ${j.result.conversationCount ?? conversations.length} 个会话`);
        window.setTimeout(() => setChatBackupNotice(''), 3000);
      }
    } catch {
      setChatBackupNotice('导出失败');
    }
  }

  async function importAllChatsJson(file: File | null) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await fetch('/__desktop/v1/ai-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import-json', payload: parsed }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || '导入失败');
      const listRes = await fetch('/__desktop/v1/ai-chats', { cache: 'no-store' });
      if (listRes.ok) {
        const lj = await listRes.json();
        if (Array.isArray(lj?.result?.conversations) && lj.result.conversations.length > 0) {
          setConversations(lj.result.conversations);
          setActiveId(lj.result.conversations[0].id);
        }
      }
      setChatBackupNotice(`已导入 ${j?.result?.importedCount ?? 0} 个会话（导入前已自动备份）`);
      window.setTimeout(() => setChatBackupNotice(''), 3500);
    } catch (err) {
      setChatBackupNotice(err instanceof Error ? err.message : 'JSON 格式无效');
      window.setTimeout(() => setChatBackupNotice(''), 3500);
    }
  }

  function createNewChat() {
    const next = createConversation();
    setConversations((list) => [next, ...list]);
    setActiveId(next.id);
    setInput('');
    setAttachments([]);
  }

  function switchConversation(nextId: string) {
    if (activeId) {
      draftsRef.current[activeId] = { text: input, attachments };
      const curSettings: ConversationSettings = { systemPrompt, temperature, maxTokens, enableThinking, thinkingEffort, historyTurns };
      updateConversation(activeId, (c) => ({ ...c, modelKey: selectedKey || c.modelKey, settings: curSettings }));
    }
    setActiveId(nextId);
    const nextDraft = draftsRef.current[nextId];
    setInput(nextDraft?.text || '');
    setAttachments(Array.isArray(nextDraft?.attachments) ? nextDraft.attachments : []);
    setAttachmentReport([]);
    const target = conversations.find((c) => c.id === nextId);
    if (target?.settings) {
      if (typeof target.settings.systemPrompt === 'string') setSystemPrompt(target.settings.systemPrompt);
      if (typeof target.settings.temperature === 'number') setTemperature(target.settings.temperature);
      if (typeof target.settings.maxTokens === 'number') setMaxTokens(target.settings.maxTokens);
      if (target.settings.thinkingEffort) {
        setThinkingEffort(target.settings.thinkingEffort);
      } else if (typeof target.settings.enableThinking === 'boolean') {
        setThinkingEffort(target.settings.enableThinking ? 'medium' : 'off');
      }
      if (typeof target.settings.historyTurns === 'number') setHistoryTurns(target.settings.historyTurns);
    }
    if (target?.modelKey && modelOptions.some((m) => m.key === target.modelKey)) {
      setSelectedKey(target.modelKey);
    }
  }

  function toggleArchiveChat(id: string) {
    const target = conversations.find((c) => c.id === id);
    if (!target) return;
    const nextArchived = !target.archived;
    updateConversation(id, (x) => ({ ...x, archived: nextArchived, pinned: nextArchived ? false : x.pinned }));
    persistSqlConversation({ id: target.id, title: target.title, pinned: nextArchived ? false : target.pinned, archived: nextArchived, updatedAt: target.updatedAt });
  }

  async function handlePendingToolDecision(msgId: string, traceIdx: number, decision: 'approve' | 'approve-continue' | 'reject') {
    if (!active) return;
    const msg = active.messages.find((m) => m.id === msgId);
    const trace = msg?.toolTrace?.[traceIdx];
    if (!msg || !trace) return;
    const key = `${msgId}:${traceIdx}`;
    setApprovingToolKey(key);
    try {
      if (decision === 'approve-continue') {
        const res = await fetch('/__desktop/v1/harness', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'approve-and-continue',
            stream: true,
            sessionId: active.id,
            approvalId: trace.output?.approvalId || '',
          }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          const updatedOutput = { tool: trace.call.name, pendingApproval: false, error: j?.error || `HTTP ${res.status}` };
          const nextTrace = (msg.toolTrace || []).map((item, i) => (i === traceIdx ? { ...item, output: updatedOutput } : item));
          const nextMsg: Message = { ...msg, toolTrace: nextTrace };
          updateConversation(active.id, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === msgId ? nextMsg : m)) }));
          persistSqlMessage(active.id, nextMsg);
          return;
        }
        const reader = res.body?.getReader();
        if (!reader) return;
        const decoder = new TextDecoder();
        let sseBuf = '';
        let liveTrace: ToolTraceItem[] = (msg.toolTrace || []).map((item, i) =>
          i === traceIdx ? { ...item, output: { ...item.output, pendingApproval: false, message: '已批准执行，正在生成后续总结…' } } : item,
        );
        let liveContent = '';
        let liveReasoning = msg.reasoning || '';
        let finishReason = 'stop';

        const syncResumed = (doneFlag = false) => {
          const split = splitThinkTags(liveContent, liveReasoning);
          const nextMsg: Message = {
            ...msg,
            content: split.content || msg.content,
            reasoning: split.reasoning,
            toolTrace: liveTrace,
            finishReason,
            status: doneFlag ? 'complete' : 'streaming',
          };
          updateConversation(active.id, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === msgId ? nextMsg : m)) }));
          if (doneFlag) persistSqlMessage(active.id, nextMsg);
        };
        syncResumed(false);

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            let ev: Record<string, unknown>;
            try { ev = JSON.parse(dataStr); } catch { continue; }
            if (ev.type === 'tool_approved' && ev.traceItem) {
              const tItem = ev.traceItem as ToolTraceItem;
              liveTrace = liveTrace.map((item, i) => (i === traceIdx ? { ...tItem, output: { ...tItem.output, pendingApproval: false } } : item));
              syncResumed(false);
            } else if (ev.type === 'delta') {
              if (typeof ev.content === 'string') liveContent = ev.content;
              if (typeof ev.reasoning === 'string') liveReasoning = ev.reasoning;
              syncResumed(false);
            } else if (ev.type === 'tool_result' && ev.traceItem) {
              liveTrace = [...liveTrace, ev.traceItem as ToolTraceItem];
              syncResumed(false);
            } else if (ev.type === 'pending_approval' && ev.traceItem) {
              liveTrace = [...liveTrace, ev.traceItem as ToolTraceItem];
              if (typeof ev.content === 'string') liveContent = ev.content;
              syncResumed(true);
            } else if (ev.type === 'done' && ev.result && typeof ev.result === 'object') {
              const out = ev.result as { content?: string; reasoning?: string; toolTrace?: ToolTraceItem[]; finishReason?: string };
              if (typeof out.content === 'string' && out.content) liveContent = out.content;
              if (typeof out.reasoning === 'string' && out.reasoning) liveReasoning = out.reasoning;
              if (Array.isArray(out.toolTrace) && out.toolTrace.length > 0) liveTrace = out.toolTrace;
              if (typeof out.finishReason === 'string') finishReason = out.finishReason;
            }
          }
        }
        syncResumed(true);
        return;
      }

      const res = await fetch('/__desktop/v1/harness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: decision === 'approve' ? 'approve-tool' : 'reject-tool',
          sessionId: active.id,
          approvalId: trace.output?.approvalId || '',
        }),
      });
      const j = await res.json().catch(() => ({}));
      const updatedOutput = res.ok
        ? { ...(j?.result || {}), tool: trace.call.name, pendingApproval: false, ...(decision === 'reject' ? { rejected: true } : {}) }
        : { tool: trace.call.name, pendingApproval: false, error: j?.error || `HTTP ${res.status}` };
      const nextTrace = (msg.toolTrace || []).map((item, i) => (i === traceIdx ? { ...item, output: updatedOutput } : item));
      const nextMsg: Message = {
        ...msg,
        toolTrace: nextTrace,
        ...(decision === 'reject' && res.ok ? {
          content: `${msg.content}\n\n${isEn ? 'The operation was cancelled and no change was made. Please tell me what you would like to change or clarify.' : '该操作已取消，没有修改数据。请告诉我你希望怎样调整，或补充需要修改的具体内容。'}`,
        } : {}),
      };
      updateConversation(active.id, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === msgId ? nextMsg : m)),
      }));
      persistSqlMessage(active.id, nextMsg);
    } finally {
      setApprovingToolKey(null);
    }
  }

  function deleteChat(id: string) {
    const removed = conversations.find((c) => c.id === id) || null;
    if (removed) {
      setDeletedUndo(removed);
      window.setTimeout(() => setDeletedUndo((cur) => (cur?.id === removed.id ? null : cur)), 6000);
    }
    void fetch('/__desktop/v1/ai-chats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete-conversation', id }),
    }).catch(() => {});
    const rest = conversations.filter((c) => c.id !== id);
    if (rest.length > 0) {
      setConversations(rest);
      if (activeId === id) setActiveId(rest[0].id);
    } else {
      const next = createConversation();
      setConversations([next]);
      setActiveId(next.id);
    }
  }

  function undoDeleteChat() {
    if (!deletedUndo) return;
    const restored = deletedUndo;
    setDeletedUndo(null);
    setConversations((list) => [restored, ...list.filter((c) => c.id !== restored.id)]);
    setActiveId(restored.id);
    persistSqlConversation({ id: restored.id, title: restored.title, pinned: restored.pinned, updatedAt: restored.updatedAt });
    for (const m of restored.messages) persistSqlMessage(restored.id, m);
  }

  function resetParametersToDefault() {
    setSystemPrompt(isEn ? DEFAULT_SYSTEM_PROMPT_EN : DEFAULT_SYSTEM_PROMPT_ZH);
    setThinkingEffort('off');
    setTemperature(0.7);
    setMaxTokens(8192);
    setHistoryTurns(16);
    setSendWithCmdEnter(false);
  }

  function toggleSelectedStudyItem(item: SelectedStudyItem) {
    setSelectedStudyItems((prev) => {
      const exists = prev.some((x) => x.kind === item.kind && x.id === item.id);
      return exists ? prev.filter((x) => !(x.kind === item.kind && x.id === item.id)) : [...prev, item].slice(0, 8);
    });
  }

  function handleComposerPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;
    const visionCap: VisionCapability = selectedModel?.visionCapability || 'unknown';
    if (visionCap === 'no') {
      e.preventDefault();
      setVisionNotice(
        isEn
          ? `Model "${selectedModel?.displayName || ''}" does not support vision. Switch to a [Vision] model to paste images.`
          : `当前模型「${selectedModel?.displayName || '未选择'}」不支持识图，已拦截图片粘贴。请切换到带 [视觉] 标记的模型。`,
      );
      window.setTimeout(() => setVisionNotice(''), 5000);
      return;
    }
    const file = imgItem.getAsFile();
    if (file) {
      e.preventDefault();
      const dt = new DataTransfer();
      dt.items.add(new File([file], file.name || `pasted-${Date.now()}.png`, { type: file.type || 'image/png' }));
      void handleFilesSelected(dt.files);
    }
  }

  function openStandaloneAiWindow() {
    void fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open', preset: 'ai-studio' }),
    }).catch(() => {});
  }

  const uiActionsRef = useRef({
    switchConversation,
    updateConversation,
    persistSqlConversation,
    toggleArchiveChat,
    deleteChat,
    handleSaveEditedUserMsg,
    copyMessage,
    handlePendingToolDecision,
    handleRegenerateFrom,
    handleContinueFrom,
    forkConversationFromMessage,
    handleSwitchMessageVersion,
  });
  uiActionsRef.current = {
    switchConversation,
    updateConversation,
    persistSqlConversation,
    toggleArchiveChat,
    deleteChat,
    handleSaveEditedUserMsg,
    copyMessage,
    handlePendingToolDecision,
    handleRegenerateFrom,
    handleContinueFrom,
    forkConversationFromMessage,
    handleSwitchMessageVersion,
  };

  const sidebarConversationsNode = useMemo(() => (
    groupedConversations.map((group) => (
      <div key={group.label} className="space-y-1">
        <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          {isEn
            ? (group.label === '置顶会话' ? 'Pinned' : group.label === '今天' ? 'Today' : group.label === '昨天' ? 'Yesterday' : 'Earlier')
            : group.label}
        </div>
        {group.items.map((c) => {
          const preview = formatConversationPreview(c.messages, isEn);
          const ts = c.updatedAt ? new Date(c.updatedAt) : null;
          const timeStr = ts && !Number.isNaN(ts.getTime())
            ? `${String(ts.getHours()).padStart(2, '0')}:${String(ts.getMinutes()).padStart(2, '0')}`
            : '';
          return (
            <div
              key={c.id}
              onClick={() => uiActionsRef.current.switchConversation(c.id)}
              onDoubleClick={() => {
                setRenamingId(c.id);
                setRenameText(c.title);
              }}
              className={`group flex cursor-pointer flex-col gap-0.5 rounded-xl border px-2.5 py-2 text-xs transition-colors ${
                c.id === active?.id
                  ? 'border-[var(--foreground)]/20 bg-[var(--background)] text-[var(--foreground)] shadow-sm'
                  : 'border-transparent text-[var(--muted-foreground)] hover:bg-[var(--background)]'
              }`}
            >
              <div className="flex items-center gap-1.5">
                {c.pinned && <span className="material-icons-round text-xs text-amber-500">push_pin</span>}
                {renamingId === c.id ? (
                  <input
                    autoFocus
                    value={renameText}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => {
                      const nextTitle = renameText.trim();
                      if (nextTitle) {
                        uiActionsRef.current.updateConversation(c.id, (x) => ({ ...x, title: nextTitle }));
                        uiActionsRef.current.persistSqlConversation({ id: c.id, title: nextTitle, pinned: c.pinned, updatedAt: c.updatedAt });
                      }
                      setRenamingId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const nextTitle = renameText.trim();
                        if (nextTitle) {
                          uiActionsRef.current.updateConversation(c.id, (x) => ({ ...x, title: nextTitle }));
                          uiActionsRef.current.persistSqlConversation({ id: c.id, title: nextTitle, pinned: c.pinned, updatedAt: c.updatedAt });
                        }
                        setRenamingId(null);
                      }
                    }}
                    className="min-w-0 flex-1 rounded bg-[var(--card)] px-1.5 py-0.5 text-xs outline-none"
                  />
                ) : (
                  <span className={`min-w-0 flex-1 truncate ${c.id === active?.id ? 'font-semibold text-[var(--foreground)]' : 'font-medium text-[var(--foreground)]/90'}`}>
                    {c.title}
                  </span>
                )}
                <span className="shrink-0 text-[10px] text-[var(--muted-foreground)] group-hover:hidden">{timeStr}</span>
                <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                  <button
                    type="button"
                    title={c.pinned ? '取消置顶' : '置顶'}
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextPinned = !c.pinned;
                      uiActionsRef.current.updateConversation(c.id, (x) => ({ ...x, pinned: nextPinned }));
                      uiActionsRef.current.persistSqlConversation({ id: c.id, title: c.title, pinned: nextPinned, updatedAt: c.updatedAt });
                    }}
                    className="rounded p-0.5 hover:text-[var(--foreground)]"
                  >
                    <span className="material-icons-round text-xs">push_pin</span>
                  </button>
                  <button
                    type="button"
                    title={c.archived ? (isEn ? 'Unarchive' : '取消归档') : (isEn ? 'Archive' : '归档')}
                    onClick={(e) => {
                      e.stopPropagation();
                      uiActionsRef.current.toggleArchiveChat(c.id);
                    }}
                    className="rounded p-0.5 hover:text-[var(--foreground)]"
                  >
                    <span className="material-icons-round text-xs">{c.archived ? 'unarchive' : 'archive'}</span>
                  </button>
                  <button
                    type="button"
                    title="重命名"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingId(c.id);
                      setRenameText(c.title);
                    }}
                    className="rounded p-0.5 hover:text-[var(--foreground)]"
                  >
                    <span className="material-icons-round text-xs">edit</span>
                  </button>
                  <button
                    type="button"
                    title="删除"
                    onClick={(e) => {
                      e.stopPropagation();
                      uiActionsRef.current.deleteChat(c.id);
                    }}
                    className="rounded p-0.5 hover:text-rose-500"
                  >
                    <span className="material-icons-round text-xs">delete</span>
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-1.5 text-[10px] text-[var(--muted-foreground)]">
                <span className="truncate">{preview}</span>
                <span className="shrink-0">{isEn ? `${c.messages.length} msgs` : `${c.messages.length}条`}</span>
              </div>
              {c.modelKey && (
                <div className="truncate text-[9px] text-[var(--muted-foreground)]/80">
                  {formatModelKeyShort(c.modelKey)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    ))
  ), [groupedConversations, isEn, active?.id, renamingId, renameText]);

  const chatMessagesNode = useMemo(() => {
    if (!active?.messages.length) return null;
    const q = inChatSearch.trim().toLowerCase();
    const filtered = q
      ? active.messages.filter((m) => (m.content || '').toLowerCase().includes(q) || (m.reasoning || '').toLowerCase().includes(q))
      : active.messages;
    return filtered.map((m) => {
      const cleanUserText = m.role === 'user' ? stripLegacyAttachmentDump(m.content) : '';
      return (
        <div key={m.id} className={`jy-msg-in ${m.role === 'user' ? 'flex flex-col items-end gap-1' : 'group flex gap-3'}`}>
          {m.role === 'user' ? (
            <div className="group flex max-w-[86%] flex-col items-end gap-1">
              {editingMsgId === m.id ? (
                <div className="w-full min-w-[320px] space-y-2 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <textarea
                    rows={3}
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    className="w-full resize-none rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2 text-xs text-[var(--foreground)] outline-none"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button type="button" onClick={() => setEditingMsgId(null)} className="rounded-lg px-2.5 py-1 text-xs text-[var(--muted-foreground)]">
                      {isEn ? 'Cancel' : '取消'}
                    </button>
                    <button type="button" onClick={() => uiActionsRef.current.handleSaveEditedUserMsg(m.id)} className="rounded-lg bg-[var(--foreground)] px-3 py-1 text-xs font-semibold text-[var(--background)]">
                      {isEn ? 'Save & Regenerate' : '保存并重新生成'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-end gap-2">
                  {m.images && m.images.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-2">
                      {m.images.map((img, i) => (
                        <img
                          key={i}
                          src={img.dataUrl}
                          alt={img.name}
                          className="h-28 w-28 rounded-2xl border border-[var(--card-border)] object-cover shadow-sm"
                        />
                      ))}
                    </div>
                  )}
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {m.attachments.map((a, i) => (
                        <div
                          key={i}
                          title={a.name}
                          className="inline-flex max-w-[240px] items-center gap-2 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)] shadow-sm"
                        >
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-xl bg-[#2563eb]/12 text-[#2563eb]">
                            <span className="material-icons-round text-[16px]">description</span>
                          </span>
                          <div className="min-w-0">
                            <div className="truncate font-medium">{a.name}</div>
                            <div className="text-[10px] text-[var(--muted-foreground)]">
                              {formatBytesMB(a.size || 0)} · {isEn ? 'Mounted' : '已挂载'}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {cleanUserText && (
                    <div className="rounded-[22px] bg-[#2563eb]/12 dark:bg-white/[0.11] px-4 py-2.5 text-sm leading-6 text-[var(--foreground)] whitespace-pre-wrap">
                      {cleanUserText}
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 text-[11px] text-[var(--muted-foreground)]">
                <button type="button" onClick={() => uiActionsRef.current.copyMessage(m)} className="hover:text-[var(--foreground)]">
                  {copiedId === m.id ? (isEn ? 'Copied ✓' : '已复制 ✓') : (isEn ? 'Copy' : '复制')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingMsgId(m.id);
                    setEditingText(m.content);
                  }}
                  className="hover:text-[var(--foreground)]"
                >
                  {isEn ? 'Edit & Resend' : '编辑重发'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--foreground)] text-[var(--background)]">
                <span className="material-icons-round text-sm">auto_awesome</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
                  <span className="font-medium text-[var(--foreground)]">{m.modelName || selectedModel?.displayName}</span>
                  {m.elapsedMs ? <span>· {(m.elapsedMs / 1000).toFixed(1)}s</span> : null}
                  {m.charsPerSec ? <span>· {m.charsPerSec} tok/s</span> : null}
                </div>
                {m.toolTrace && m.toolTrace.length > 0 && (
                  <div className="mb-2.5 space-y-2">
                    {m.toolTrace.map((t, idx) => {
                      const isPending = Boolean(t.output?.pendingApproval);
                      const isRejected = Boolean(t.output?.rejected);
                      const isError = Boolean(t.output?.error);
                      const busy = approvingToolKey === `${m.id}:${idx}`;
                      if (isPending) {
                        return (
                          <div key={idx} className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-amber-500">
                                🛡️ {isEn ? 'Write Action Awaiting Confirmation' : '待确认的数据变更操作'} · {t.call.name}
                              </span>
                            </div>
                            {t.output?.summary && (
                              <div className="text-xs text-[var(--foreground)]">{t.output.summary}</div>
                            )}
                            <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-2 font-mono text-[11px] text-[var(--muted-foreground)]">
                              {JSON.stringify(t.call.args, null, 2)}
                            </pre>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void uiActionsRef.current.handlePendingToolDecision(m.id, idx, 'approve-continue')}
                                className="rounded-lg bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-zinc-950 disabled:opacity-50"
                              >
                                {busy ? (isEn ? 'Executing…' : '执行中…') : (isEn ? 'Confirm & Continue' : '确认并继续生成')}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void uiActionsRef.current.handlePendingToolDecision(m.id, idx, 'approve')}
                                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-500 disabled:opacity-50"
                              >
                                {isEn ? 'Execute Only' : '仅执行操作'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void uiActionsRef.current.handlePendingToolDecision(m.id, idx, 'reject')}
                                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
                              >
                                {isEn ? 'Cancel' : '取消'}
                              </button>
                            </div>
                          </div>
                        );
                      }
                      const planResult = t.call.name === 'update_plan' ? (t.output?.result as { explanation?: string; plan?: Array<{ step: string; status: string }> } | undefined) : undefined;
                      if (planResult && Array.isArray(planResult.plan) && planResult.plan.length > 0) {
                        return (
                          <div key={idx} className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.06] px-3.5 py-2.5 text-xs space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-indigo-400">
                                🧭 {isEn ? 'Agent Execution Plan' : 'Agent 任务拆解计划'}
                              </span>
                              <span className="text-[10px] text-[var(--muted-foreground)]">
                                {planResult.plan.filter((s) => s.status === 'completed').length}/{planResult.plan.length}
                              </span>
                            </div>
                            {planResult.explanation && (
                              <div className="text-[11px] text-[var(--muted-foreground)]">{planResult.explanation}</div>
                            )}
                            <ul className="space-y-1 pt-0.5">
                              {planResult.plan.map((item, sIdx) => (
                                <li key={sIdx} className="flex items-start gap-2 text-[11px]">
                                  <span className="mt-0.5 shrink-0">
                                    {item.status === 'completed' ? '✅' : item.status === 'in_progress' ? '⚡' : '○'}
                                  </span>
                                  <span className={item.status === 'completed' ? 'line-through text-[var(--muted-foreground)]' : item.status === 'in_progress' ? 'font-semibold text-[var(--foreground)]' : 'text-[var(--foreground)]/85'}>
                                    {item.step}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      }
                      return (
                        <details
                          key={idx}
                          className={`rounded-xl border px-3 py-2 text-xs ${
                            isRejected
                              ? 'border-[var(--card-border)] bg-[var(--card)]'
                              : isError
                                ? 'border-rose-500/30 bg-rose-500/[0.06]'
                                : 'border-emerald-500/30 bg-emerald-500/[0.06]'
                          }`}
                        >
                          <summary className={`cursor-pointer font-medium ${isRejected ? 'text-[var(--muted-foreground)]' : isError ? 'text-rose-500' : 'text-emerald-500'}`}>
                            {isRejected
                              ? (isEn ? `⏹ Cancelled: ${t.call.name}` : `⏹ 已取消操作：${t.call.name}`)
                              : isError
                                ? (isEn ? `⚠️ Tool failed: ${t.call.name}` : `⚠️ 工具执行失败：${t.call.name}`)
                                : (isEn ? `🔧 Tool called: ${t.call.name} ${t.output?.durationMs !== undefined ? `(${t.output.durationMs}ms)` : ''}` : `🔧 已调用插件工具：${t.call.name} ${t.output?.durationMs !== undefined ? `(${t.output.durationMs}ms)` : ''}`)}
                          </summary>
                          <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-[var(--muted-foreground)]">
                            {JSON.stringify({ args: t.call.args, result: t.output?.result ?? t.output?.error ?? (isRejected ? 'cancelled_by_user' : null) }, null, 2)}
                          </pre>
                        </details>
                      );
                    })}
                  </div>
                )}
                {(m.status === 'interrupted' || m.status === 'stopped') && (
                  <div className="mb-2 space-y-1">
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-500">
                      <span>
                        {m.status === 'interrupted'
                          ? (isEn ? '⚠️ Generation interrupted (partial output preserved)' : '⚠️ 生成中断（已完整保留已生成内容）')
                          : (isEn ? '⏹ Stopped by user (partial output preserved)' : '⏹ 已手动停止生成（已保留当前内容）')}
                      </span>
                    </div>
                    {m.errorMessage && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-500">
                        {isEn ? `Reason: ${m.errorMessage}` : `中断原因：${m.errorMessage}`}
                      </div>
                    )}
                  </div>
                )}
                {m.reasoning && (
                  <ThinkingStreamBox
                    reasoning={m.reasoning}
                    isActivelyThinking={m.status === 'streaming'}
                    hasAnswerContent={Boolean(m.content?.trim())}
                    isEn={isEn}
                  />
                )}
                {m.content ? (
                  <div className={m.failed ? 'rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-500' : 'text-sm leading-7'}>
                    {m.failed ? m.content : <DesktopMarkdownRenderer content={m.content} streaming={m.status === 'streaming'} />}
                    {Array.isArray(m.ragCitations) && m.ragCitations.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--card-border)]/60 pt-2">
                        <span className="text-[10px] font-semibold text-emerald-500">
                          📚 {isEn ? 'RAG Sources' : '知识库引用'}:
                        </span>
                        {m.ragCitations.map((cit, cIdx) => (
                          <button
                            key={`${cit.filename}-${cit.chunkIndex}-${cIdx}`}
                            type="button"
                            onClick={() => setRagModalOpen(true)}
                            title={`${cit.docTitle} · p.${cit.pageHint} (score ${cit.score.toFixed(2)})`}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400 hover:bg-emerald-500/20"
                          >
                            <span>[{cIdx + 1}]</span>
                            <span className="max-w-[160px] truncate">{cit.docTitle}</span>
                            <span className="opacity-75">p.{cit.pageHint}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : m.status === 'stopped' || m.status === 'interrupted' ? (
                  <div className="text-xs text-[var(--muted-foreground)]">
                    {isEn ? '(Stopped before body output. Click Regenerate below.)' : '（在生成正文前已中断或停止，可点击下方「重新生成」）'}
                  </div>
                ) : m.status === 'complete' || (!loading && m.status !== 'streaming') ? (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-500 space-y-2">
                    <div>
                      {m.reasoning
                        ? (isEn
                            ? 'The model returned reasoning but no final answer. The model or server may not honor the selected thinking setting; check the model configuration or try another model.'
                            : '模型返回了思考内容，但没有输出最终回答。模型或服务可能未遵循所选的思考设置，请检查模型配置或换一个模型重试。')
                        : (isEn ? 'The model finished without returning visible text. Try regenerating.' : '模型已结束响应但未返回可显示正文，请点击「重新生成」。')}
                    </div>
                    {m.reasoning && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          setMaxTokens((cur) => Math.min(32768, Math.max(cur * 2, 16384)));
                          window.setTimeout(() => uiActionsRef.current.handleRegenerateFrom(m.id), 30);
                        }}
                        className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-zinc-950 disabled:opacity-40"
                      >
                        {isEn ? 'Raise Max Tokens to 16384 & Retry' : '调大上限至 16384 并重新生成'}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 py-1">
                    <span className="jy-thinking-orb h-2.5 w-2.5 shrink-0 rounded-full" />
                    <div className="jy-shimmer-bar h-3.5 w-36 rounded-full" />
                  </div>
                )}
                {m.finishReason === 'length' && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                    <span>{isEn ? `Output reached max length (${maxTokens} tokens).` : `输出已达到最大长度限制 (${maxTokens} tokens)，回复可能未完结。`}</span>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => uiActionsRef.current.handleContinueFrom(m.id)}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 disabled:opacity-40"
                    >
                      {isEn ? 'Continue Generation' : '继续生成剩余内容'}
                    </button>
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted-foreground)]">
                  <button type="button" onClick={() => uiActionsRef.current.copyMessage(m)} className="hover:text-[var(--foreground)]">
                    {copiedId === m.id ? (isEn ? 'Copied ✓' : '已复制 ✓') : m.failed ? (isEn ? 'Copy Error' : '复制错误信息') : (isEn ? 'Copy Markdown' : '复制 Markdown')}
                  </button>
                  {!m.failed && m.content && (
                    <>
                      <button
                        type="button"
                        onClick={() => toggleReadAloud(m)}
                        className={`inline-flex items-center gap-0.5 hover:text-[var(--foreground)] ${speakingMsgId === m.id ? 'font-semibold text-emerald-500' : ''}`}
                      >
                        <span className="material-icons-round text-[13px]">{speakingMsgId === m.id ? 'stop_circle' : 'volume_up'}</span>
                        <span>{speakingMsgId === m.id ? (isEn ? 'Stop' : '停止') : (isEn ? 'Read' : '朗读')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCanvasDoc(extractCanvasFromMessage(m.content, active?.title || 'AI 画布'))}
                        className="inline-flex items-center gap-0.5 hover:text-[#2563eb]"
                      >
                        <span className="material-icons-round text-[13px]">web</span>
                        <span>{isEn ? 'Open in Canvas' : '画布预览'}</span>
                      </button>
                    </>
                  )}
                  {(m.status === 'stopped' || m.status === 'interrupted') && m.content && (
                    <button type="button" disabled={loading} onClick={() => uiActionsRef.current.handleContinueFrom(m.id)} className="font-medium text-amber-500 hover:underline disabled:opacity-40">
                      {isEn ? 'Continue' : '继续生成'}
                    </button>
                  )}
                  <button type="button" disabled={loading} onClick={() => uiActionsRef.current.handleRegenerateFrom(m.id)} className="hover:text-[var(--foreground)] disabled:opacity-40">
                    {isEn ? 'Regenerate' : '重新生成'}
                  </button>
                  <button type="button" disabled={loading} onClick={() => uiActionsRef.current.forkConversationFromMessage(m.id)} className="hover:text-[var(--foreground)] disabled:opacity-40">
                    {isEn ? 'Branch' : '从此处分支'}
                  </button>
                  {Array.isArray(m.versions) && m.versions.length > 1 && (
                    <span className="jy-tabular inline-flex items-center gap-1 rounded-md border border-[var(--card-border)] bg-[var(--card)] px-1.5 py-0.5 text-[10px] text-[var(--foreground)]">
                      <button type="button" onClick={() => uiActionsRef.current.handleSwitchMessageVersion(m.id, -1)} className="px-0.5 hover:text-emerald-500" aria-label="Previous version">‹</button>
                      <span>{(typeof m.activeVersion === 'number' ? m.activeVersion : m.versions.length - 1) + 1} / {m.versions.length}</span>
                      <button type="button" onClick={() => uiActionsRef.current.handleSwitchMessageVersion(m.id, 1)} className="px-0.5 hover:text-emerald-500" aria-label="Next version">›</button>
                    </span>
                  )}
                  {!m.failed && m.content && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setSaveDraft({
                            kind: 'cue',
                            title: active?.title || (isEn ? 'AI Study Card' : 'AI 生成复习卡'),
                            subject: selectedStudyItems.find((s) => s.subject)?.subject || (isEn ? 'General' : '未分类'),
                            content: m.content,
                            sourceRef: selectedStudyItems.map((s) => s.title).join(', ') || `${isEn ? 'Chat' : '会话'}：${active?.title || ''}`,
                          })
                        }
                        className="font-medium text-emerald-500 hover:underline"
                      >
                        {isEn ? 'Save as CUE' : '预览并存为 CUE'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSaveDraft({
                            kind: 'note',
                            title: `${(active?.title || 'study-note').replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 32)}.md`,
                            subject: '',
                            content: m.content,
                            sourceRef: selectedStudyItems.map((s) => s.title).join(', ') || `${isEn ? 'Chat' : '会话'}：${active?.title || ''}`,
                          })
                        }
                        className="font-medium text-sky-400 hover:underline"
                      >
                        {isEn ? 'Save as Note' : '预览并存为笔记'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      );
    });
  }, [active?.messages, active?.title, inChatSearch, editingMsgId, editingText, isEn, copiedId, selectedModel?.displayName, approvingToolKey, loading, maxTokens, selectedStudyItems, speakingMsgId, toggleReadAloud]);

  return (
    <div
      className="fixed inset-0 z-40 flex h-[100dvh] w-[100vw] overflow-hidden bg-[var(--background)]"
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepthRef.current += 1;
        setDragActive(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragActive(false);
        void handleFilesSelected(e.dataTransfer.files);
      }}
    >
      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-black/55 backdrop-blur-sm">
          <div className="rounded-3xl border-2 border-dashed border-[#4285F4] bg-[var(--card)] px-10 py-8 text-center shadow-2xl">
            <span className="material-icons-round text-4xl text-[#4285F4]">upload_file</span>
            <div className="mt-2 text-base font-semibold text-[var(--foreground)]">
              {isEn ? 'Drop files or images to attach locally' : '松开以添加学习资料或图片'}
            </div>
            <div className="mt-1 text-xs text-[var(--muted-foreground)]">
              PDF / Word / PPT / Excel / Markdown / 代码 / 图片
            </div>
          </div>
        </div>
      )}
      {/* Codex / Gemini Desktop Style Left Slim Icon Rail with JackYun Logo */}
      <nav
        aria-label="JackYun Navigation"
        className="hidden w-[54px] shrink-0 flex-col items-center justify-between border-r border-[var(--card-border)] bg-[var(--card)] py-3 sm:flex"
      >
        <div className="flex flex-col items-center gap-2">
          <Link
            href="/dashboard"
            title={isEn ? 'Back to JackYun Portal' : '返回 JackYun 主控台'}
            className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--foreground)] text-sm font-black tracking-tight text-[var(--background)] shadow-sm transition-transform hover:scale-105"
          >
            J
          </Link>
          <div className="my-1 h-px w-6 bg-[var(--card-border)]" />
          {[
            { href: '/dashboard', icon: 'home', label: isEn ? 'Home' : '主页' },
            { href: '/schedule', icon: 'calendar_month', label: isEn ? 'Schedule & CUE' : '课表与错题' },
            { href: '/notes', icon: 'description', label: isEn ? 'Notes Vault' : '本地笔记库' },
            { href: '/focus', icon: 'shield', label: isEn ? 'Focus Shield' : '专注管控' },
            { href: '/plugins', icon: 'extension', label: isEn ? 'Plugins' : '插件市场' },
            { href: '/settings', icon: 'settings', label: isEn ? 'Settings' : '系统设置' },
          ].map((navItem) => (
            <Link
              key={navItem.href}
              href={navItem.href}
              title={navItem.label}
              className="grid h-9 w-9 place-items-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
            >
              <span className="material-icons-round text-[18px]">{navItem.icon}</span>
            </Link>
          ))}
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            title={isEn ? 'Open in dedicated macOS window' : '在独立原生窗口中打开 JackYun AI'}
            onClick={openStandaloneAiWindow}
            className="grid h-9 w-9 place-items-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-[18px]">open_in_new</span>
          </button>
          <button
            type="button"
            title={isEn ? 'API Profiles' : 'API 档案管理'}
            onClick={() => setProfileDrawerOpen((v) => !v)}
            className={`grid h-9 w-9 place-items-center rounded-xl transition-colors ${profileDrawerOpen ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'}`}
          >
            <span className="material-icons-round text-[18px]">key</span>
          </button>
        </div>
      </nav>

      {/* Right Main Standalone Workbench Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {/* Unified ChatGPT / Gemini Minimalist Top Bar */}
      <header className="relative z-30 flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[var(--card-border)]/60 bg-[var(--background)] px-3.5 backdrop-blur-xl sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? (isEn ? 'Hide sidebar' : '收起侧边栏') : (isEn ? 'Show sidebar' : '展开侧边栏')}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)]"
          >
            <span className="material-icons-round text-[19px]">{sidebarOpen ? 'dock_to_right' : 'menu'}</span>
          </button>

          {/* ChatGPT-Style Model Switcher Pill */}
          <details className="group relative">
            <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-xl px-2.5 text-sm font-semibold tracking-tight text-[var(--foreground)] transition-colors hover:bg-[var(--card)]">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  selectedModel?.stateTag?.includes('未加载')
                    ? 'bg-amber-400'
                    : selectedModel?.kind === 'companion'
                      ? (selectedModel.companionOnline ? 'bg-violet-400' : 'bg-zinc-400')
                      : selectedModel?.kind === 'local'
                        ? 'bg-emerald-400'
                        : selectedModel
                          ? 'bg-sky-400'
                          : 'bg-zinc-500'
                }`}
              />
              <span className="max-w-[200px] truncate">
                {selectedModel ? selectedModel.displayName : (scanning ? (isEn ? 'Scanning…' : '扫描模型中…') : 'JackYun AI')}
              </span>
              <span className="hidden rounded-md bg-[var(--card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)] sm:inline">
                {selectedModel?.kind === 'local'
                  ? (isEn ? 'Local' : '本地')
                  : selectedModel?.kind === 'companion'
                    ? (isEn ? 'Relay' : '插件中转')
                    : selectedModel
                      ? 'API'
                      : 'Setup'}
              </span>
              <span className="material-icons-round text-base text-[var(--muted-foreground)]">expand_more</span>
            </summary>
            <div className="absolute left-0 top-full z-50 mt-2 w-[320px] rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-2 shadow-2xl">
              <div className="mb-1.5 flex items-center justify-between px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                <span>{isEn ? 'Select Model' : '切换大模型'}</span>
                <button
                  type="button"
                  onClick={() => { void scanLocalModels(); void refreshCompanionWebAiStatus(); }}
                  disabled={scanning}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[#2563eb] hover:bg-[#2563eb]/10"
                >
                  <span className="material-icons-round text-xs">refresh</span>
                  <span>{scanning ? (isEn ? 'Scanning…' : '扫描中') : (isEn ? 'Rescan' : '刷新本机')}</span>
                </button>
              </div>
              <div className="max-h-64 space-y-0.5 overflow-y-auto">
                {modelOptions.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">
                    {isEn ? 'No local models or API profiles yet.' : '暂未检测到本机模型或 API 档案'}
                  </div>
                ) : (
                  modelOptions.map((m) => {
                    const activeOpt = m.key === selectedModel?.key;
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={(e) => {
                          handleSelectModelKey(m.key);
                          (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                          activeOpt ? 'bg-[var(--background)] font-semibold' : 'hover:bg-[var(--background)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 truncate text-xs text-[var(--foreground)]">
                            <span className="truncate">{m.displayName}</span>
                            {m.kind === 'companion' && (
                              <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${m.companionOnline ? 'bg-violet-500/15 text-violet-500' : 'bg-zinc-500/15 text-zinc-500'}`}>
                                {m.companionOnline ? (isEn ? 'Online' : '在线') : (isEn ? 'Offline' : '离线')}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[10px] text-[var(--muted-foreground)]">
                            {m.providerName}{m.stateTag ? ` · ${m.stateTag}` : ''}
                          </div>
                        </div>
                        {activeOpt && <span className="material-icons-round shrink-0 text-base text-[#2563eb]">check</span>}
                      </button>
                    );
                  })
                )}
              </div>
              <div className="mt-2 flex items-center gap-1.5 border-t border-[var(--card-border)] pt-2">
                <button
                  type="button"
                  onClick={() => void handleTestConnection()}
                  disabled={connTestState.testing}
                  className="flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                >
                  {connTestState.testing ? (isEn ? 'Testing…' : '测速中…') : (connTestState.text || (isEn ? 'Test Latency' : '连通性测速'))}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    setProfileDrawerOpen((v) => !v);
                    (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  }}
                  className="flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                >
                  {isEn ? `API Keys (${profiles.length})` : `API 档案 (${profiles.length})`}
                </button>
              </div>
            </div>
          </details>

          {activePersona && (
            <button
              type="button"
              onClick={() => setPersonaModalOpen(true)}
              className="hidden items-center gap-1 rounded-full bg-violet-500/10 px-2.5 py-1 text-[11px] font-medium text-violet-400 transition-colors hover:bg-violet-500/20 md:inline-flex"
            >
              <span>{activePersona.avatar}</span>
              <span className="max-w-[120px] truncate">{activePersona.name}</span>
            </button>
          )}
        </div>

        {/* Right Minimalist Actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          {saveState === 'error' && (
            <button
              type="button"
              title={saveError}
              onClick={retryLastSqlWrite}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-500"
            >
              <span className="material-icons-round text-xs">sync_problem</span>
              <span>{isEn ? 'Retry Save' : '重试保存'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !tempChatMode;
              setTempChatMode(next);
              createNewChat();
            }}
            title={isEn ? 'Temporary Chat (/temp)' : '临时无痕对话：不入库、不记记忆（/temp）'}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors ${
              tempChatMode
                ? 'bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/40'
                : 'text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="material-icons-round text-[16px]">{tempChatMode ? 'visibility_off' : 'history_toggle_off'}</span>
            <span className="hidden sm:inline">{isEn ? (tempChatMode ? 'Temporary' : 'Temp') : (tempChatMode ? '无痕中' : '无痕')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (canvasDoc) {
                setCanvasDoc(null);
              } else {
                const lastAi = [...(active?.messages || [])].reverse().find((m) => m.role === 'assistant' && m.content);
                setCanvasDoc(
                  lastAi
                    ? extractCanvasFromMessage(lastAi.content, active?.title || 'AI 画布')
                    : {
                        id: `canvas-${Date.now()}`,
                        title: isEn ? 'Untitled Canvas' : '新建画布文档',
                        content: isEn ? '# Untitled Canvas\n\nStart writing or ask AI to generate code, HTML, or documents here.' : '# 新建画布文档\n\n在这里自由编辑，或开启「画布」模式让 AI 直接生成可实时预览的网页、代码与长文。',
                        kind: 'markdown',
                        language: 'markdown',
                        versions: [{ content: '', label: 'v1', ts: new Date().toISOString() }],
                        activeVersion: 0,
                      },
                );
              }
            }}
            title={isEn ? 'Toggle Split-Screen Canvas (/canvas)' : '开启/关闭分屏 Canvas 画布（/canvas）'}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors ${
              canvasDoc
                ? 'bg-[#2563eb]/15 text-[#2563eb] ring-1 ring-[#2563eb]/35'
                : 'text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="material-icons-round text-[16px]">web</span>
            <span className="hidden sm:inline">{isEn ? 'Canvas' : '画布'}</span>
          </button>

          {/* Clean More Menu Popover */}
          <details className="group relative">
            <summary
              aria-label={isEn ? 'More options' : '更多选项'}
              className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-full text-[var(--muted-foreground)] transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)]"
            >
              <span className="material-icons-round text-[19px]">more_horiz</span>
            </summary>
            <div className="absolute right-0 top-full z-50 mt-2 w-64 space-y-1 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-2 shadow-2xl backdrop-blur-xl">
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                {isEn ? 'Run Mode' : '运行模式'}
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--background)] p-1 text-[10px]">
                {(
                  [
                    { id: 'chat', label: isEn ? 'Chat' : '对话' },
                    { id: 'agent', label: 'Agent' },
                    { id: 'minimal', label: isEn ? 'Fast' : '极简' },
                    { id: 'creation', label: isEn ? 'Trace' : '轨迹' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setHarnessRunMode(mode.id);
                      setHarnessMode(mode.id === 'agent');
                      if (mode.id === 'minimal') {
                        setSystemPrompt(ROLE_PRESETS.find((r) => r.id === 'concise')?.prompt || systemPrompt);
                        setMaxTokens(512);
                      }
                      if (mode.id === 'creation') setStudioOpen(true);
                    }}
                    className={`rounded-lg py-1 font-semibold transition-colors ${
                      harnessRunMode === mode.id
                        ? mode.id === 'agent'
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'bg-[var(--foreground)] text-[var(--background)]'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="my-1 h-px bg-[var(--card-border)]/70" />
              <button
                type="button"
                disabled={!active?.messages.length}
                onClick={(e) => {
                  setInChatSearchOpen((v) => !v);
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)] disabled:opacity-40"
              >
                <span className="material-icons-round text-base text-[var(--muted-foreground)]">search</span>
                <span>{isEn ? 'Find in Conversation' : '会话内搜索'}</span>
              </button>
              <button
                type="button"
                disabled={!active?.messages.length}
                onClick={(e) => {
                  exportActiveMarkdown();
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)] disabled:opacity-40"
              >
                <span className="material-icons-round text-base text-[var(--muted-foreground)]">download</span>
                <span>{isEn ? 'Export Markdown' : '导出 Markdown'}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  setStudioOpen((v) => !v);
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)]"
              >
                <span className="material-icons-round text-base text-[var(--muted-foreground)]">tune</span>
                <span>{isEn ? 'Parameters & System Prompt' : '高级参数与提示词面板'}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  const q = new URLSearchParams();
                  if (input.trim()) q.set('prompt', input.trim().slice(0, 300));
                  const currentConv = conversations.find((c) => c.id === activeId);
                  const latestReply = currentConv?.messages?.filter((m) => m.role === 'assistant').slice(-1)[0]?.content;
                  if (latestReply) q.set('context', latestReply.slice(0, 600));
                  void fetch('/__desktop/v1/windows', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'open', preset: 'ai-quick', query: q.toString() }),
                  }).catch(() => {});
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)]"
              >
                <span className="material-icons-round text-base text-[var(--muted-foreground)]">picture_in_picture_alt</span>
                <span>{isEn ? 'Quick Float Window' : '弹出置顶悬浮快问小窗'}</span>
              </button>
              {active && active.messages.length >= 4 && (
                <button
                  type="button"
                  disabled={compacting || loading}
                  onClick={(e) => {
                    void compactCurrentConversation();
                    (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)] disabled:opacity-40"
                >
                  <span className="material-icons-round text-base text-[var(--muted-foreground)]">compress</span>
                  <span>{compacting ? (isEn ? 'Compacting…' : '正在压缩…') : (isEn ? 'Compact Context' : '智能压缩长对话上下文')}</span>
                </button>
              )}
            </div>
          </details>
        </div>
      </header>

      {/* Multi-Provider API Profile Manager Drawer */}
      {profileDrawerOpen && (
        <div className="border-b border-[var(--card-border)] bg-[var(--card)] px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[var(--foreground)]">
              {isEn
                ? 'API Profile Manager (Keys encrypted in macOS Keychain, never exposed to frontend)'
                : '多服务商 API 档案管理（密钥存入 macOS 钥匙串，前端仅展示脱敏信息）'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {API_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setPName(p.name);
                    setPBaseUrl(p.baseUrl);
                    setPModel(p.model);
                  }}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={(e) => void handleAddProfile(e)} className="grid gap-2 sm:grid-cols-7">
            <input
              type="text"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              placeholder={isEn ? 'Name (e.g. DeepSeek)' : '名称（如 DeepSeek）'}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none"
              required
            />
            <input
              type="url"
              value={pBaseUrl}
              onChange={(e) => setPBaseUrl(e.target.value)}
              placeholder="Base URL（https://...）"
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none sm:col-span-2"
              required
            />
            <input
              type="text"
              value={pModel}
              onChange={(e) => setPModel(e.target.value)}
              placeholder={isEn ? 'Model ID (e.g. deepseek-chat)' : '模型名（如 deepseek-chat）'}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none"
              required
            />
            <select
              aria-label={isEn ? 'Vision capability' : '识图能力'}
              value={pVision}
              onChange={(e) => setPVision(e.target.value as VisionCapability)}
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-2 text-xs text-[var(--foreground)] outline-none"
            >
              <option value="unknown">{isEn ? 'Vision: Unknown' : '识图：未知'}</option>
              <option value="yes">{isEn ? 'Vision: Supported' : '识图：支持'}</option>
              <option value="no">{isEn ? 'Vision: Text-Only' : '识图：不支持'}</option>
            </select>
            <input
              type="password"
              value={pApiKey}
              onChange={(e) => setPApiKey(e.target.value)}
              placeholder="API Key (sk-...)"
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none"
              required
            />
            <button type="submit" className="rounded-xl bg-[var(--foreground)] px-3 py-2 text-xs font-semibold text-[var(--background)]">
              {isEn ? '+ Save Profile' : '+ 保存档案'}
            </button>
          </form>

          {pNotice && <div className={`text-xs ${pNoticeIsError ? 'text-rose-500' : 'text-emerald-500'}`}>{pNotice}</div>}

          {profiles.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {profiles.map((prof) => (
                <div
                  key={prof.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKey(`profile::${prof.id}`);
                      setProfileDrawerOpen(false);
                    }}
                    className="font-semibold text-[var(--foreground)] hover:underline"
                  >
                    {prof.name} · {prof.model}
                    {prof.visionCapability === 'yes' ? (isEn ? ' · [Vision]' : ' · [视觉]') : prof.visionCapability === 'no' ? (isEn ? ' · [Text]' : ' · [纯文本]') : (isEn ? ' · [Vision?]' : ' · [识图未知]')}
                    {prof.apiKeyMasked ? ` (${prof.apiKeyMasked})` : ''}
                    {prof.apiKeyStorage === 'keychain' ? (isEn ? ' · 🔑 Keychain' : ' · 🔑 钥匙串') : ''}
                  </button>
                  <button type="button" onClick={() => void handleDeleteProfile(prof.id)} className="text-[var(--muted-foreground)] hover:text-rose-500">
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      {!selectedModel ? (
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          <div className="w-full max-w-2xl space-y-5 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
            <div>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">
                {isEn ? 'Connect Local AI Models or Personal API (No Login Required)' : '连接本机大模型或个人 API（完全免登录）'}
              </h2>
              <p className="mt-1 text-xs leading-6 text-[var(--muted-foreground)]">
                {isEn
                  ? 'Supports zero-CORS streaming with LM Studio, Ollama, llama.cpp, and MLX, plus personal API profiles (DeepSeek, OpenAI, SiliconFlow, etc.).'
                  : '支持 LM Studio / Ollama / llama.cpp / MLX 本机零 CORS 真流式直连，也支持添加多组 DeepSeek / OpenAI / 硅基流动等个人 API 档案。'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {servers.map((s) => (
                <div
                  key={s.id}
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${
                    s.online
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                      : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${s.online ? 'bg-emerald-500' : 'bg-zinc-500'}`} />
                  <span>{s.name} :{s.port} · {s.online ? (isEn ? `${s.models.length} model(s)` : `${s.models.length} 模型`) : (isEn ? 'Offline' : '未启动')}</span>
                </div>
              ))}
            </div>
            <div className="space-y-2.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 text-xs">
              <div className="font-semibold text-[var(--foreground)]">
                {isEn ? 'Option 1: Start in LM Studio UI (2 steps)' : '方式一：新版 LM Studio 界面开启（仅需 2 步）'}
              </div>
              <ol className="list-decimal space-y-1 pl-5 leading-5 text-[var(--muted-foreground)]">
                <li>
                  {isEn
                    ? <>Open <b>Model Server</b> in LM Studio’s left sidebar and turn on the <b>Server</b> toggle (default port <code>1234</code>).</>
                    : <>点击 LM Studio 左侧边栏的 <b>Model Server</b>（不是 Settings 里的 Developer），打开顶部的 <b>Server 开关</b>（默认端口 <code>1234</code>）。</>}
                </li>
                <li>
                  {isEn
                    ? <>Load at least 1 model at the top (e.g. <code>google/gemma-4-e4b</code> or <code>qwen3.5</code>), then click “Rescan Local Models” below.</>
                    : <>确认顶部已加载至少 1 个模型（如 <code>google/gemma-4-e4b</code> 或 <code>qwen3.5</code>），然后点击下方「重新扫描本机模型」。</>}
                </li>
              </ol>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--foreground)]">
                  {isEn ? 'Option 2: Terminal Commands (Copy or 1-Click Start)' : '方式二：终端启动命令（可直接复制，或一键启动）'}
                </span>
              </div>
              {[
                {
                  id: 'lmstudio',
                  label: 'LM Studio CLI (:1234)',
                  cmd: '~/.lmstudio/bin/lms server start --port 1234',
                  canStart: true,
                },
                {
                  id: 'ollama',
                  label: 'Ollama (:11434)',
                  cmd: 'ollama serve',
                  canStart: true,
                },
                {
                  id: 'mlx',
                  label: 'MLX Server (:8000)',
                  cmd: 'mlx_lm.server --model mlx-community/Qwen2.5-7B-Instruct-4bit --port 8000',
                  canStart: false,
                },
              ].map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-medium text-[var(--muted-foreground)]">{item.label}</div>
                    <code className="block truncate font-mono text-[11px] text-[var(--foreground)]">{item.cmd}</code>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(item.cmd);
                        setCopiedCmd(item.id);
                        window.setTimeout(() => setCopiedCmd((cur) => (cur === item.id ? '' : cur)), 1600);
                      }}
                      className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                    >
                      {copiedCmd === item.id ? (isEn ? 'Copied ✓' : '已复制 ✓') : (isEn ? 'Copy' : '复制命令')}
                    </button>
                    {item.canStart && (
                      <button
                        type="button"
                        disabled={Boolean(startingServer)}
                        onClick={async () => {
                          setStartingServer(item.id);
                          setLaunchNotice(null);
                          try {
                            const res = await fetch('/__desktop/v1/local-ai/start-server', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ target: item.id }),
                            });
                            const j = await res.json().catch(() => ({}));
                            if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
                            setLaunchNotice({ ok: true, text: j?.result?.message || (isEn ? 'Local server started, scanning models…' : '已启动本地服务，正在扫描模型…') });
                            window.setTimeout(() => void scanLocalModels(), 600);
                          } catch (err) {
                            setLaunchNotice({ ok: false, text: err instanceof Error ? err.message : (isEn ? 'Start failed' : '启动失败') });
                          } finally {
                            setStartingServer('');
                          }
                        }}
                        className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 disabled:opacity-50"
                      >
                        {startingServer === item.id ? (isEn ? 'Starting…' : '启动中…') : (isEn ? '1-Click Start' : '一键启动')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {launchNotice && (
                <div className={`rounded-lg border px-3 py-2 text-[11px] ${launchNotice.ok ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500' : 'border-amber-500/35 bg-amber-500/10 text-amber-500'}`}>
                  {launchNotice.text}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={Boolean(startingServer) || scanning}
                onClick={async () => {
                  setStartingServer('auto');
                  setLaunchNotice(null);
                  try {
                    const res = await fetch('/__desktop/v1/local-ai/start-server', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ target: 'auto' }),
                    });
                    const j = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
                    setLaunchNotice({ ok: true, text: j?.result?.message || (isEn ? 'Auto-detected and started local AI server.' : '已自动探测并启动本地模型服务') });
                    window.setTimeout(() => void scanLocalModels(), 500);
                  } catch (err) {
                    setLaunchNotice({ ok: false, text: err instanceof Error ? err.message : (isEn ? 'Auto-detect & start failed' : '自动探测启动失败') });
                  } finally {
                    setStartingServer('');
                  }
                }}
                className="rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 disabled:opacity-50"
              >
                {startingServer === 'auto' ? (isEn ? 'Detecting & Starting…' : '自动探测并启动中…') : (isEn ? 'Auto-Detect & Start Local AI' : '自动探测并启动本机模型')}
              </button>
              <button
                type="button"
                onClick={() => void scanLocalModels()}
                disabled={scanning}
                className="rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)]"
              >
                {scanning ? (isEn ? 'Scanning…' : '正在扫描…') : (isEn ? 'Rescan Local Models' : '重新扫描本机模型')}
              </button>
              <button
                type="button"
                onClick={() => setProfileDrawerOpen(true)}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs font-semibold text-[var(--foreground)]"
              >
                {isEn ? 'Add API Profile' : '添加个人 API 档案'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 bg-[var(--background)]">
          {/* Mobile / Narrow-Window Sidebar Backdrop */}
          {sidebarOpen && (
            <div
              aria-hidden="true"
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-20 bg-black/40 md:hidden"
            />
          )}
          {/* ChatGPT / Gemini Sleek Left Sidebar */}
          <aside
            className={`${
              sidebarOpen
                ? 'fixed inset-y-0 left-0 z-30 block w-[264px] border-r shadow-2xl md:static md:z-auto md:shadow-none'
                : 'hidden w-0'
            } shrink-0 overflow-hidden border-[var(--card-border)]/70 bg-[var(--card)] backdrop-blur-xl transition-[width]`}
          >
            <div className="flex h-full w-[264px] flex-col px-3 py-3">
              {/* Primary New Chat Pill */}
              <button
                type="button"
                onClick={createNewChat}
                className="mb-2.5 flex h-10 w-full items-center justify-between rounded-xl bg-[var(--background)] px-3 text-xs font-semibold text-[var(--foreground)] shadow-sm ring-1 ring-[var(--card-border)]/80 transition-all hover:bg-[var(--background)]"
              >
                <span className="flex items-center gap-2">
                  <span className="material-icons-round text-[17px]">edit_square</span>
                  <span>{isEn ? 'New chat' : '新建对话'}</span>
                </span>
                <span className="font-mono text-[10px] text-[var(--muted-foreground)]">⌘⇧O</span>
              </button>

              {/* ChatGPT-Style Feature Navigation Rail */}
              <div className="mb-3 space-y-0.5">
                <button
                  type="button"
                  onClick={() => setPersonaModalOpen(true)}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                    activePersona
                      ? 'bg-violet-500/12 text-violet-400'
                      : 'text-[var(--foreground)]/85 hover:bg-[var(--background)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <span className="text-sm leading-none">{activePersona ? activePersona.avatar : '✨'}</span>
                    <span className="truncate">{activePersona ? activePersona.name : (isEn ? 'Explore GPTs' : '探索角色市场')}</span>
                  </span>
                  <span className="text-[10px] text-[var(--muted-foreground)]">{personas.length || 12}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRagModalOpen(true)}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                    ragEnabled
                      ? 'bg-emerald-500/12 text-emerald-400'
                      : 'text-[var(--foreground)]/85 hover:bg-[var(--background)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span className="material-icons-round text-[16px] opacity-80">auto_stories</span>
                    <span>{isEn ? 'Knowledge Base' : '本地知识库 RAG'}</span>
                  </span>
                  <span className="flex items-center gap-1 text-[10px] text-[var(--muted-foreground)]">
                    {ragEnabled && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                    <span>{ragDocsCount}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMcpHubOpen(true)}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--foreground)]/85 transition-colors hover:bg-[var(--background)]"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="material-icons-round text-[16px] opacity-80">hub</span>
                    <span>{isEn ? 'MCP & Tools' : 'MCP 与工具中心'}</span>
                  </span>
                  <span className="text-[10px] text-[var(--muted-foreground)]">
                    {harnessOverview?.tools?.length ?? 11}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setArenaModalOpen(true)}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--foreground)]/85 transition-colors hover:bg-[var(--background)]"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="material-icons-round text-[16px] opacity-80">compare</span>
                    <span>{isEn ? 'Model Arena' : '多模型对比'}</span>
                  </span>
                </button>
              </div>

              {/* Clean Search + Collapsible Filter Trigger */}
              <div className="mb-2 flex items-center gap-1.5">
                <div className="relative flex-1">
                  <span className="material-icons-round pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-[var(--muted-foreground)]">search</span>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isEn ? 'Search chats…' : '搜索历史会话…'}
                    className="h-8 w-full rounded-xl bg-[var(--background)] pl-8 pr-2.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent focus:ring-[var(--card-border)]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setSidebarFilterOpen((v) => !v)}
                  title={isEn ? 'Filter history' : '筛选历史与归档'}
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl transition-colors ${
                    sidebarFilterOpen || showArchived || dateFilter !== 'all' || modelFilter !== 'all'
                      ? 'bg-[var(--foreground)] text-[var(--background)]'
                      : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span className="material-icons-round text-[16px]">filter_list</span>
                </button>
              </div>

              {sidebarFilterOpen && (
                <div className="mb-2.5 space-y-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2">
                  <div className="flex items-center gap-1 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setShowArchived(false)}
                      className={`flex-1 rounded-lg py-1 font-semibold ${!showArchived ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
                    >
                      {isEn ? 'Active' : '活跃'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowArchived(true)}
                      className={`flex-1 rounded-lg py-1 font-semibold ${showArchived ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
                    >
                      {isEn ? `Archived (${conversations.filter((c) => c.archived).length})` : `归档 (${conversations.filter((c) => c.archived).length})`}
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <select
                      aria-label={isEn ? 'Filter by date' : '按日期筛选'}
                      value={dateFilter}
                      onChange={(e) => setDateFilter(e.target.value as 'all' | 'today' | '7d' | '30d')}
                      className="h-7 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-1.5 text-[10px] text-[var(--foreground)] outline-none"
                    >
                      <option value="all">{isEn ? 'All Dates' : '全部时间'}</option>
                      <option value="today">{isEn ? 'Today' : '今天'}</option>
                      <option value="7d">{isEn ? 'Last 7d' : '近 7 天'}</option>
                      <option value="30d">{isEn ? 'Last 30d' : '近 30 天'}</option>
                    </select>
                    <select
                      aria-label={isEn ? 'Filter by model' : '按模型筛选'}
                      value={modelFilter}
                      onChange={(e) => setModelFilter(e.target.value)}
                      className="h-7 flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-1.5 text-[10px] text-[var(--foreground)] outline-none"
                    >
                      <option value="all">{isEn ? 'All Models' : '全部模型'}</option>
                      {conversationModelOptions.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Conversation History List */}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                {sidebarConversationsNode}
              </div>

              {/* Compact Bottom Utility Dock */}
              <div className="mt-2 flex items-center justify-between gap-1 border-t border-[var(--card-border)]/70 pt-2.5">
                <button
                  type="button"
                  onClick={() => setMemoryModalOpen(true)}
                  title={isEn ? 'Long-term Memory' : '长期记忆库'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    !tempChatMode && memoryAutoInject && aiMemories.some((m) => m.enabled)
                      ? 'text-indigo-400 hover:bg-indigo-500/10'
                      : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span className="material-icons-round text-[15px]">psychology</span>
                  <span>{isEn ? 'Memory' : '记忆'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudyPickerOpen(true)}
                  title={isEn ? 'Study Context (CUE / Notes)' : '学习资料库（CUE / 笔记）'}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                >
                  <span className="material-icons-round text-[15px]">library_books</span>
                  <span>{isEn ? 'Study' : '资料'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void exportAllChatsJson()}
                  title={isEn ? 'Export Chat Backup (JSON)' : '导出全部会话 JSON 备份'}
                  className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                >
                  <span className="material-icons-round text-[15px]">cloud_download</span>
                </button>
                <button
                  type="button"
                  onClick={() => importJsonRef.current?.click()}
                  title={isEn ? 'Import Chat Backup' : '导入 JSON 备份'}
                  className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                >
                  <span className="material-icons-round text-[15px]">upload</span>
                </button>
                <input
                  ref={importJsonRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    void importAllChatsJson(e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                />
              </div>
              {chatBackupNotice && <div className="mt-1 text-center text-[10px] text-emerald-500">{chatBackupNotice}</div>}
            </div>
          </aside>

          {/* Center Chat Thread (Clean Single-Header Layout) */}
          <section className="relative flex min-w-0 flex-1 flex-col">

            {tempChatMode && (
              <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-400">
                <span className="flex items-center gap-1.5">
                  <span className="material-icons-round text-sm">visibility_off</span>
                  <span>
                    {isEn
                      ? 'Temporary Chat active — messages will not be saved to local SQLite history or use persistent memory.'
                      : '当前为临时无痕对话（Temporary Chat）：本次对话不会写入本地 SQLite 历史记录，也不会注入长期记忆。'}
                  </span>
                </span>
                <button type="button" onClick={() => setTempChatMode(false)} className="shrink-0 rounded-md border border-amber-500/40 px-2 py-0.5 text-[10px] font-semibold hover:bg-amber-500/15">
                  {isEn ? 'Exit' : '退出无痕'}
                </button>
              </div>
            )}
            {inChatSearchOpen && (
              <div className="flex items-center gap-2 border-b border-[var(--card-border)] bg-[var(--card)] px-4 py-2 text-xs">
                <span className="material-icons-round text-sm text-[var(--muted-foreground)]">search</span>
                <input
                  autoFocus
                  type="text"
                  value={inChatSearch}
                  onChange={(e) => setInChatSearch(e.target.value)}
                  placeholder={isEn ? 'Filter messages in this conversation…' : '在当前长对话中搜索关键词…'}
                  className="min-w-0 flex-1 bg-transparent text-xs text-[var(--foreground)] outline-none"
                />
                {inChatSearch.trim() && (
                  <span className="jy-tabular text-[11px] text-[var(--muted-foreground)]">
                    {active?.messages.filter((m) => (m.content || '').toLowerCase().includes(inChatSearch.trim().toLowerCase())).length || 0}{' '}
                    {isEn ? 'matches' : '条匹配'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setInChatSearch('');
                    setInChatSearchOpen(false);
                  }}
                  className="rounded px-1.5 py-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  ×
                </button>
              </div>
            )}

            {defaultModelMissing && selectedModel && (
              <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-500">
                <span>
                  {isEn
                    ? `Your previous default model (${formatModelKeyShort(defaultModelKey)}) is not loaded. Automatically switched to "${selectedModel.displayName}".`
                    : `上次默认模型（${formatModelKeyShort(defaultModelKey)}）当前未加载，已自动切换到「${selectedModel.displayName}」。`}
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectModelKey(selectedModel.key)}
                  className="shrink-0 rounded-lg border border-amber-500/40 px-2 py-0.5 text-[11px] font-semibold"
                >
                  {isEn ? 'Set as Default' : '设为新默认'}
                </button>
              </div>
            )}
            {selectedModel?.kind === 'local' && selectedModel.providerName.toLowerCase().includes('lm studio') && /qwen[-_.\s]?3[._-]5/i.test(selectedModel.displayName) && thinkingEffort === 'off' && (
              <div role="status" className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-600 dark:text-amber-400">
                {isEn ? 'This Qwen 3.5 model may ignore the no-thinking setting in LM Studio. If it continues reasoning without an answer, check the model’s prompt template or try another model.' : '当前 LM Studio 中的 Qwen 3.5 可能无法关闭思考；如持续思考却没有回答，请检查模型的提示词模板，或尝试其他模型。'}
              </div>
            )}
            {selectedModel?.stateTag?.includes('未加载') && (
              <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-500">
                <span>
                  {isEn
                    ? '⚠️ This model shows as Not Loaded in LM Studio. Sending directly may trigger slow cold-loading or timeout.'
                    : '⚠️ 当前模型在 LM Studio 中显示为「未加载」，直接发送可能触发冷加载或超时。建议先在 LM Studio 中加载模型，或切换带 [已加载] 标记的模型。'}
                </span>
                <button type="button" onClick={() => void scanLocalModels()} className="shrink-0 rounded-lg border border-amber-500/40 px-2 py-0.5 text-[11px] font-semibold">
                  {isEn ? 'Refresh' : '刷新状态'}
                </button>
              </div>
            )}

            {/* Messages */}
            <div
              ref={scrollBoxRef}
              onWheel={(e) => {
                // Immediately release auto-scroll the instant the user scrolls upward (zero tug-of-war!)
                if (e.deltaY < 0) {
                  userScrolledUpRef.current = true;
                  setShowScrollBtn(true);
                }
              }}
              onTouchMove={() => {
                const el = scrollBoxRef.current;
                if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 32) {
                  userScrolledUpRef.current = true;
                  setShowScrollBtn(true);
                }
              }}
              onScroll={(e) => {
                const el = e.currentTarget;
                const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                if (distFromBottom <= 24) {
                  userScrolledUpRef.current = false;
                  setShowScrollBtn(false);
                } else if (distFromBottom > 48) {
                  userScrolledUpRef.current = true;
                  setShowScrollBtn(true);
                }
              }}
              className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8"
            >
              {!active?.messages.length ? (
                <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center px-2 py-8 text-center">
                  {activePersona ? (
                    <>
                      <div className="mb-3 grid h-16 w-16 place-items-center rounded-[22px] border border-[var(--card-border)] bg-[var(--card)] text-3xl shadow-sm">
                        {activePersona.avatar}
                      </div>
                      <h2 className="bg-gradient-to-r from-[#2563eb] via-[#7c3aed] to-[#ec4899] bg-clip-text text-3xl font-semibold tracking-tight text-transparent sm:text-4xl">
                        {activePersona.name}
                      </h2>
                      <p className="mt-2 max-w-lg text-sm leading-6 text-[var(--muted-foreground)]">
                        {activePersona.tagline}
                      </p>
                      {Array.isArray(activePersona.starters) && activePersona.starters.length > 0 && (
                        <div className="mt-8 grid w-full max-w-2xl gap-3 sm:grid-cols-2">
                          {activePersona.starters.slice(0, 4).map((starter, sIdx) => (
                            <button
                              key={sIdx}
                              type="button"
                              onClick={() => handleSend(starter)}
                              className="group rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 text-left text-xs leading-5 text-[var(--foreground)] shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-violet-500/40 hover:bg-[var(--card)] hover:shadow-md"
                            >
                              <div className="line-clamp-2">{starter}</div>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <h2 className="bg-gradient-to-r from-[#2563eb] via-[#7c3aed] to-[#ec4899] bg-clip-text text-3xl font-semibold tracking-tight text-transparent sm:text-4xl">
                        {isEn ? 'Where should we begin?' : '你好，今天想探索什么？'}
                      </h2>
                      <p className="mt-2.5 max-w-md text-xs leading-5 text-[var(--muted-foreground)]">
                        {isEn
                          ? 'Deep Research, Live Canvas Artifacts, Hybrid Vector RAG, and Voice Live — private on your Mac.'
                          : '支持深度研究、实时 Canvas 画布渲染、本地向量知识库 RAG 与实时语音对话'}
                      </p>
                      <div className="mt-8 grid w-full max-w-2xl gap-3 sm:grid-cols-2">
                        {(isEn
                          ? [
                              { icon: 'travel_explore', color: 'text-indigo-500', title: 'Deep Research', q: 'Run a structured deep research report on the latest breakthroughs in local LLM quantization and Apple Silicon inference.', mode: 'research' as const },
                              { icon: 'view_quilt', color: 'text-emerald-500', title: 'Interactive Canvas', q: 'Build an interactive HTML/SVG physics pendulum simulator with live damping & gravity sliders.', mode: 'canvas' as const },
                              { icon: 'school', color: 'text-sky-500', title: 'Evening Review Plan', q: 'Based on my timetable and due CUEs today, build an efficient 2-hour evening review plan.', mode: 'normal' as const },
                              { icon: 'auto_fix_high', color: 'text-violet-500', title: 'IELTS Band 7.5+ Edit', q: 'Review this IELTS Task 2 paragraph against Band 7.5+ criteria and provide upgraded rewrites.', mode: 'normal' as const },
                            ]
                          : [
                              { icon: 'travel_explore', color: 'text-indigo-500', title: '深度研究报告', q: '帮我做一份结构化深度研究：对比 2026 年主流本地开源大模型与端侧推理框架的性能与适用场景', mode: 'research' as const },
                              { icon: 'view_quilt', color: 'text-emerald-500', title: 'Canvas 交互画布', q: '用单个 HTML/SVG 页面做一个可交互的简谐运动与电磁感应动态演示，带实时参数滑块', mode: 'canvas' as const },
                              { icon: 'school', color: 'text-sky-500', title: '今晚复习排期', q: '结合我今天的课表和待复习 CUE，帮我排一个今晚 2 小时的高效复习计划', mode: 'normal' as const },
                              { icon: 'auto_fix_high', color: 'text-violet-500', title: '雅思高分批改', q: '把这段雅思 Task 2 段落按 Band 7.5+ 标准做逐句纠错和地道升级', mode: 'normal' as const },
                            ]
                        ).map((card) => (
                          <button
                            key={card.title}
                            type="button"
                            onClick={() => {
                              if (card.mode === 'research') {
                                setDeepResearchMode(true);
                                setAllowWebSearch(true);
                                setHarnessMode(true);
                                setHarnessRunMode('agent');
                              } else if (card.mode === 'canvas') {
                                setCanvasMode(true);
                              }
                              setInput(card.q);
                              composerTextareaRef.current?.focus();
                            }}
                            className="group flex items-start gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--foreground)]/25 hover:bg-[var(--card)] hover:shadow-md"
                          >
                            <span className={`material-icons-round mt-0.5 text-lg ${card.color}`}>{card.icon}</span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[var(--foreground)]">{card.title}</div>
                              <div className="mt-1 line-clamp-2 text-[11px] leading-5 text-[var(--muted-foreground)]">{card.q}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-6">
                  {chatMessagesNode}
                  {status && <div className="text-xs text-[var(--muted-foreground)]">{status}</div>}
                  <div ref={endRef} />
                </div>
              )}
            </div>

            {showScrollBtn && (
              <button
                type="button"
                onClick={() => {
                  userScrolledUpRef.current = false;
                  endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
                }}
                className="absolute bottom-36 right-6 z-20 inline-flex items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] shadow-lg hover:border-[var(--foreground)]/30"
              >
                <span className="material-icons-round text-sm">arrow_downward</span>
                <span>{isEn ? 'Back to bottom' : '回到底部'}</span>
              </button>
            )}

            {/* Composer with Study Picker, Quick Actions & Attachment Bar */}
            <div className="shrink-0 bg-[var(--background)] px-3 pb-4 pt-1 sm:px-6 sm:pb-6">
              <div className="mx-auto max-w-3xl space-y-2">
                {(ragEnabled || activeSkill || activePersona || harnessMode || (active && active.messages.length >= 4 && activeApproxTokens > 6000)) && (
                  <div className="flex flex-wrap items-center gap-1.5 px-1">
                    {activePersona && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/35 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium text-violet-400">
                        <span>{activePersona.avatar} {activePersona.name}</span>
                        <button type="button" onClick={() => setPersonaModalOpen(true)} className="ml-0.5 hover:text-[var(--foreground)]" title={isEn ? 'Switch Persona' : '切换角色'}>✎</button>
                      </span>
                    )}
                    {ragEnabled && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">
                        <span className="material-icons-round text-[12px]">auto_stories</span>
                        <span>{isEn ? `RAG (${ragDocsCount})` : `知识库 RAG (${ragDocsCount})`}</span>
                        <button type="button" onClick={() => setRagModalOpen(true)} className="ml-0.5 hover:text-[var(--foreground)]">⚙</button>
                      </span>
                    )}
                    {harnessMode && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
                        <span className="material-icons-round text-[12px]">smart_toy</span>
                        <span>{isEn ? `Agent · ${harnessOverview?.tools?.length ?? 11} Tools` : `Agent 工具模式 (${harnessOverview?.tools?.length ?? 11})`}</span>
                        <button type="button" onClick={() => { setHarnessMode(false); setHarnessRunMode('chat'); }} className="ml-0.5 hover:text-rose-400">×</button>
                      </span>
                    )}
                    {activeSkill && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/35 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium text-violet-400">
                        <span>{isEn ? `Skill: ${activeSkill.name}` : `技能：${activeSkill.name}`}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSkill(null);
                            resetParametersToDefault();
                          }}
                          className="ml-0.5 hover:text-rose-400"
                        >
                          ×
                        </button>
                      </span>
                    )}
                    {active && active.messages.length >= 4 && activeApproxTokens > 6000 && (
                      <button
                        type="button"
                        disabled={compacting || loading}
                        onClick={() => void compactCurrentConversation()}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-500 hover:bg-amber-500/15 disabled:opacity-45"
                      >
                        <span className="material-icons-round text-[12px]">compress</span>
                        <span>{compacting ? (isEn ? 'Compacting…' : '压缩中…') : (isEn ? `Compact ~${(activeApproxTokens / 1000).toFixed(1)}k` : `压缩上下文 ~${(activeApproxTokens / 1000).toFixed(1)}k`)}</span>
                      </button>
                    )}
                  </div>
                )}
                {selectedStudyItems.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedStudyItems.map((item) => (
                      <span
                        key={`${item.kind}-${item.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-500"
                      >
                        <span>{item.kind === 'cue' ? '📌 CUE' : item.kind === 'kb' ? '📚 知识库' : '📝 笔记'}: {item.title}</span>
                        <button type="button" onClick={() => toggleSelectedStudyItem(item)} className="hover:text-rose-500">
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {visionNotice && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-500">
                    <span>{visionNotice}</span>
                    <button type="button" onClick={() => setVisionNotice('')} className="shrink-0 hover:text-[var(--foreground)]">×</button>
                  </div>
                )}
                {attachmentReport.length > 0 && (
                  <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-[11px] space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--muted-foreground)]">
                      <span>{isEn ? `Attachment Status (${attachmentReport.length} file(s))` : `附件处理结果（共 ${attachmentReport.length} 个文件）`}</span>
                      <button type="button" onClick={() => setAttachmentReport([])} className="hover:text-[var(--foreground)]">×</button>
                    </div>
                    {attachmentReport.map((item, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <span className={item.status === 'added' ? 'text-emerald-500' : item.status === 'truncated' ? 'text-amber-500' : 'text-rose-500'}>
                          {item.status === 'added' ? '✓' : item.status === 'truncated' ? '⚠' : '✕'}
                        </span>
                        <span className="font-medium text-[var(--foreground)]">{item.name}</span>
                        <span className="text-[var(--muted-foreground)]">— {item.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
                {selectedModel?.kind === 'profile' && attachments.some((a) => a.kind === 'image') && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-500">
                    {isEn
                      ? `Cloud API notice: Attached image(s) will be sent to ${selectedModel.providerName} (${selectedModel.profile?.baseUrl || ''}). Vision capability: ${selectedModel.visionCapability}.`
                      : `云端隐私提示：当前已选择联网模型「${selectedModel.providerName}」（识图能力：${selectedModel.visionCapability === 'yes' ? '支持' : selectedModel.visionCapability === 'no' ? '不支持' : '未知'}），发送后所附图片将上传至该第三方服务。`}
                  </div>
                )}
                {attachments.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] text-[var(--muted-foreground)]">
                      <span>
                        {isEn
                          ? `Attachments: ${attachments.length}/${MAX_ATTACHMENTS} · Encoded payload: ${formatBytesMB(totalAttachmentPayloadBytes)} / 18 MB`
                          : `已附加 ${attachments.length}/${MAX_ATTACHMENTS} 个文件 · 编码后总请求体：${formatBytesMB(totalAttachmentPayloadBytes)} / 18 MB`}
                      </span>
                      <button type="button" onClick={() => { setAttachments([]); setAttachmentReport([]); }} className="text-rose-400 hover:underline">
                        {isEn ? 'Clear all' : '清空附件'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {attachments.map((a) => (
                        <span key={a.id} className={`inline-flex items-center gap-1.5 rounded-xl border px-2 py-1 text-xs ${a.truncated ? 'border-amber-500/40 bg-amber-500/10' : 'border-[var(--card-border)] bg-[var(--card)]'}`}>
                          {a.kind === 'image' && a.dataUrl ? (
                            <img src={a.dataUrl} alt={a.name} className="h-8 w-8 rounded-md object-cover" />
                          ) : (
                            <span>📎</span>
                          )}
                          <span className="max-w-[140px] truncate">{a.name}</span>
                          <span className="text-[10px] text-[var(--muted-foreground)]">{formatBytesMB(estimateAttachmentBytes(a))}</span>
                          {a.truncated && (
                            <span title={isEn ? 'Truncated text file; import into Knowledge Base for full document retrieval' : '文本已截断；如需完整全文检索请导入知识库'} className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold text-amber-500">
                              {isEn ? `Truncated ${Math.round((a.includedChars || MAX_TEXT_CHARS) / 1000)}k/${Math.round((a.originalChars || 0) / 1000)}k` : `已截断 ${Math.round((a.includedChars || MAX_TEXT_CHARS) / 1000)}k/${Math.round((a.originalChars || 0) / 1000)}k`}
                            </span>
                          )}
                          <button type="button" onClick={() => setAttachments((list) => list.filter((x) => x.id !== a.id))} className="text-[var(--muted-foreground)] hover:text-rose-500">
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {input.startsWith('/') && slashItems.length > 0 && (
                  <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2 shadow-xl">
                    <div className="mb-1.5 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                      <span>{isEn ? 'Slash Commands & Prompt Skills (↑↓ Enter)' : '快捷指令与 Prompt 技能库（↑↓ 方向键选择 · Enter 应用）'}</span>
                      <Link href="/plugins" className="text-[#4285F4] hover:underline">
                        {isEn ? 'Manage Skills ↗' : '管理技能与 MCP ↗'}
                      </Link>
                    </div>
                    <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
                      {slashItems.map((item, idx) => (
                        <button
                          key={`${item.cmd}-${idx}`}
                          type="button"
                          onMouseEnter={() => setSlashIndex(idx)}
                          onClick={item.run}
                          className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                            idx === slashIndex
                              ? 'bg-[#4285F4]/15 ring-1 ring-[#4285F4]/40'
                              : 'hover:bg-[var(--background)]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="shrink-0 font-mono font-semibold text-emerald-500">{item.cmd}</span>
                            <span className="truncate text-[11px] text-[var(--muted-foreground)]">{item.desc}</span>
                          </div>
                          <span className="shrink-0 rounded bg-[var(--background)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--muted-foreground)]">
                            {item.badge}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {loading && (
                  <AiProgressBar
                    active={loading}
                    stepIndex={wsAiStage.step}
                    totalSteps={wsAiStage.total}
                    stepLabel={wsAiStage.label}
                    percent={wsAiSmooth.percent}
                    detail={`${selectedModel?.displayName || 'Local AI'} · ${wsAiSmooth.elapsedSec.toFixed(1)}s`}
                    compact
                  />
                )}
                {parsingFiles && (
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-[11px] text-sky-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
                    <span>{isEn ? 'Parsing uploaded document locally…' : '正在本地解析上传的文档（PDF / Word / PPT / Excel）…'}</span>
                  </div>
                )}
                {voiceCallMode && (
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs">
                    <div className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                      <span className="material-icons-round text-base animate-pulse">graphic_eq</span>
                      <span>
                        {voiceCallPhase === 'listening'
                          ? (isEn ? 'Voice Mode · Listening (pause to send)…' : '语音模式 · 聆听中（说完停顿自动发给 AI）…')
                          : voiceCallPhase === 'transcribing'
                            ? (isEn ? 'Voice Mode · Transcribing…' : '语音模式 · Whisper 转写中…')
                            : voiceCallPhase === 'thinking'
                              ? (isEn ? 'Voice Mode · AI thinking…' : '语音模式 · AI 正在思考回复…')
                              : voiceCallPhase === 'speaking'
                                ? (isEn ? 'Voice Mode · AI speaking…' : '语音模式 · AI 正在语音播报…')
                                : (isEn ? 'Voice Mode Ready' : '语音模式已就绪')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(voiceCallPhase === 'speaking' || voiceCallPhase === 'idle') && !loading && (
                        <button
                          type="button"
                          onClick={() => void startVoiceRecording(true)}
                          className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-200"
                        >
                          {isEn ? 'Speak Now' : '打断并说话'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={stopVoiceCallMode}
                        className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        {isEn ? 'Exit Voice' : '退出语音'}
                      </button>
                    </div>
                  </div>
                )}
                {/* ChatGPT-Style Pill Composer with Model Switcher, Thinking Effort Slider, Mic & Voice Mode */}
                <div ref={composerAreaRef} className="relative">
                  {/* Popover: Thinking Effort Pill Slider (ChatGPT Style) */}
                  {composerPopover === 'effort' && (() => {
                    const levels: ThinkingEffort[] = ['off', 'low', 'medium', 'high'];
                    const idx = Math.max(0, levels.indexOf(thinkingEffort));
                    const ratio = idx / 3;
                    const labelMap: Record<ThinkingEffort, { title: string; sub: string }> = {
                      off: { title: isEn ? 'Off' : '不思考', sub: isEn ? 'Instant reply' : '极速直答' },
                      low: { title: isEn ? 'Low' : '轻度', sub: isEn ? 'Brief (~280 tok)' : '简短要点 (~280 tok)' },
                      medium: { title: isEn ? 'Medium' : '中度', sub: isEn ? 'Balanced (~960 tok)' : '均衡推导 (~960 tok)' },
                      high: { title: isEn ? 'High' : '深度', sub: isEn ? 'Thorough (~3600 tok)' : '深度检验 (~3600 tok)' },
                    };
                    const updateFromClientX = (clientX: number) => {
                      const track = effortTrackRef.current;
                      if (!track) return;
                      const rect = track.getBoundingClientRect();
                      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
                      const nextIdx = Math.round(pct * 3);
                      setThinkingEffort(levels[nextIdx] || 'off');
                    };
                    return (
                      <div className="jy-popover-in absolute bottom-full right-12 z-30 mb-3 w-[276px] rounded-[22px] border border-black/10 bg-[var(--card)] px-5 py-4 shadow-[0_14px_40px_rgba(0,0,0,0.22)] dark:border-white/10">
                        <div className="mb-3.5 flex flex-col items-center">
                          <div className="inline-flex items-center gap-0.5 text-[15px] font-semibold tracking-tight text-[var(--foreground)]">
                            <span>{labelMap[thinkingEffort].title}</span>
                            <span className="material-icons-round text-[16px] text-[var(--muted-foreground)]">chevron_right</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                            {labelMap[thinkingEffort].sub}
                          </div>
                        </div>

                        {/* Custom ChatGPT-style Pill Slider Track */}
                        <div
                          ref={effortTrackRef}
                          role="slider"
                          tabIndex={0}
                          aria-label={isEn ? 'Thinking effort' : '思考强度'}
                          aria-valuemin={0}
                          aria-valuemax={3}
                          aria-valuenow={idx}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                              e.preventDefault();
                              setThinkingEffort(levels[Math.min(3, idx + 1)]);
                            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              setThinkingEffort(levels[Math.max(0, idx - 1)]);
                            }
                          }}
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            setDraggingEffort(true);
                            updateFromClientX(e.clientX);
                          }}
                          onPointerMove={(e) => {
                            if (!draggingEffort) return;
                            updateFromClientX(e.clientX);
                          }}
                          onPointerUp={() => setDraggingEffort(false)}
                          onPointerCancel={() => setDraggingEffort(false)}
                          className="relative h-9 w-full cursor-pointer select-none rounded-full bg-black/[0.08] touch-none dark:bg-white/[0.12]"
                        >
                          {/* Solid Blue Filled Pill */}
                          <div
                            className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-[#2b7fff] transition-all duration-150 ease-out"
                            style={{ width: `calc(${ratio * 100}% + ${(1 - ratio) * 36}px)` }}
                          />
                          {/* Subtle Stop Dots */}
                          {levels.map((lvl, i) => {
                            const leftPct = (i / 3) * 100;
                            const isActiveDot = i === idx;
                            const isInsideFill = i < idx;
                            return (
                              <span
                                key={lvl}
                                className={`pointer-events-none absolute top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full transition-opacity ${
                                  isActiveDot
                                    ? 'opacity-0'
                                    : isInsideFill
                                      ? 'bg-black/25'
                                      : 'bg-black/20 dark:bg-white/25'
                                }`}
                                style={{ left: `calc(${leftPct}% + ${18 - (i / 3) * 36}px - 3px)` }}
                              />
                            );
                          })}
                          {/* Crisp White Circular Thumb */}
                          <div
                            className="pointer-events-none absolute top-0 h-9 w-9 rounded-full border-[2.5px] border-[#2b7fff] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.22)] transition-all duration-150 ease-out"
                            style={{ left: `calc(${ratio * 100}% - ${ratio * 36}px)` }}
                          />
                        </div>

                        {/* Clean Clickable Labels Below */}
                        <div className="mt-2.5 flex justify-between px-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                          {levels.map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              onClick={() => setThinkingEffort(lvl)}
                              className={`transition-colors ${
                                thinkingEffort === lvl ? 'font-semibold text-[#2b7fff]' : 'hover:text-[var(--foreground)]'
                              }`}
                            >
                              {labelMap[lvl].title}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Popover: Model Switcher List (ChatGPT Style) */}
                  {composerPopover === 'models' && (
                    <div className="jy-popover-in absolute bottom-full right-14 z-30 mb-2.5 max-h-72 w-72 overflow-y-auto rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-1.5 shadow-2xl">
                      {modelOptions.map((m) => {
                        const activeOpt = m.key === selectedModel?.key;
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => {
                              handleSelectModelKey(m.key);
                              setComposerPopover('none');
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                              activeOpt ? 'bg-[var(--background)] font-semibold' : 'hover:bg-[var(--background)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 truncate text-xs text-[var(--foreground)]">
                                <span className="truncate">{m.displayName}</span>
                                {m.kind === 'companion' && (
                                  <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${m.companionOnline ? 'bg-violet-500/15 text-violet-500' : 'bg-zinc-500/15 text-zinc-500'}`}>
                                    {m.companionOnline ? (isEn ? 'Online' : '在线') : (isEn ? 'Offline' : '离线')}
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[10px] text-[var(--muted-foreground)]">
                                {m.providerName}{m.stateTag ? ` · ${m.stateTag}` : ''}
                              </div>
                            </div>
                            {activeOpt && <span className="material-icons-round shrink-0 text-base text-[#2563eb]">check</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {voiceRecording || voiceBusy ? (
                    /* ChatGPT-Style Live Audio Waveform & Transcribing Pill */
                    <div className="jy-voice-bar-in flex h-[54px] items-center gap-2.5 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2.5 shadow-xl">
                      {/* Left: Cancel (×) */}
                      <button
                        type="button"
                        onClick={() => finishVoiceRecording('cancel')}
                        title={isEn ? 'Cancel voice input (Esc)' : '取消语音输入'}
                        className="jy-spring-btn grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]/80 hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>

                      {/* Center: 60fps Live Scrolling Dotted Waveform OR Transcribing Wave */}
                      {voiceRecording ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <div className="jy-voice-wave-mask relative h-8 min-w-0 flex-1 overflow-hidden">
                            <canvas ref={voiceCanvasRef} className="h-full w-full block" />
                          </div>
                          <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-[var(--muted-foreground)]">
                            {formatVoiceClock(voiceElapsedSec)}
                          </span>
                        </div>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center justify-center gap-3 px-2">
                          <div className="flex items-center gap-1" aria-hidden="true">
                            {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
                              <span
                                key={idx}
                                className="jy-transcribe-bar h-4 w-[3px] rounded-full bg-[#3b82f6]"
                                style={{ animationDelay: `${idx * 110}ms` }}
                              />
                            ))}
                          </div>
                          <span className="truncate text-xs font-medium text-[var(--muted-foreground)]">
                            {voiceProgress.step}/2 {voiceProgress.label} ({voiceProgress.pct}%)
                          </span>
                        </div>
                      )}

                      {/* Right: Stop to Edit (■) + Stop & Send (↑) */}
                      {voiceRecording ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => finishVoiceRecording('transcribe')}
                            title={isEn ? 'Stop & insert text' : '停止并转入输入框编辑'}
                            className="jy-spring-btn grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--background)]"
                          >
                            <span className="h-3 w-3 rounded-[3px] bg-current" />
                          </button>
                          <button
                            type="button"
                            onClick={() => finishVoiceRecording('send')}
                            title={isEn ? 'Stop, transcribe & send' : '完成录音并立即发送'}
                            className="jy-spring-btn grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#2563eb] text-white shadow-[0_4px_14px_rgba(37,99,235,0.42)] hover:bg-[#1d4ed8]"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <line x1="12" y1="19" x2="12" y2="5" />
                              <polyline points="5 12 12 5 19 12" />
                            </svg>
                          </button>
                        </div>
                      ) : (
                        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#2563eb]/15 text-[#3b82f6]">
                          <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        </div>
                      )}
                    </div>
                  ) : (
                  <>
                  {/* Popover: ChatGPT/Gemini Unified '+' Tools & Attachments Menu */}
                  {toolsMenuOpen && (
                    <div className="jy-popover-in absolute bottom-full left-0 z-30 mb-3 w-72 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-2 shadow-[0_18px_48px_rgba(0,0,0,0.22)] backdrop-blur-xl">
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            fileInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="material-icons-round text-[17px] text-sky-500">attach_file</span>
                          <div className="min-w-0 flex-1">
                            <div className="font-medium">{isEn ? 'Upload files or images' : '上传文件或图片'}</div>
                            <div className="text-[10px] text-[var(--muted-foreground)]">{isEn ? 'PDF, Word, PPT, Excel, Code, Images' : '支持 PDF / Word / PPT / 代码 / 图片'}</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setRagModalOpen(true);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-emerald-500">auto_stories</span>
                            <span className="font-medium">{isEn ? 'Knowledge Base RAG' : '本地知识库 RAG'}</span>
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${ragEnabled ? 'bg-emerald-500/15 text-emerald-500' : 'text-[var(--muted-foreground)]'}`}>
                            {ragEnabled ? (isEn ? `ON · ${ragDocsCount}` : `已开 · ${ragDocsCount}`) : ragDocsCount}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setStudyPickerOpen(true);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-amber-500">library_books</span>
                            <span className="font-medium">{isEn ? 'Attach Study Materials' : '引用学习资料 / CUE'}</span>
                          </span>
                          {selectedStudyItems.length > 0 && (
                            <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">{selectedStudyItems.length}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setReviewAssistantOpen(true);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-orange-500">event_note</span>
                            <span className="font-medium">{isEn ? "Today's Review Assistant" : '今日复习助手'}</span>
                          </span>
                          {(studyCtx?.cues?.dueCount ?? 0) > 0 && (
                            <span className="rounded-full bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-medium text-orange-500">{studyCtx?.cues?.dueCount}</span>
                          )}
                        </button>
                        <div className="my-1 border-t border-[var(--card-border)]/70" />
                        <button
                          type="button"
                          onClick={() => {
                            if (harnessMode) {
                              setHarnessMode(false);
                              setHarnessRunMode('chat');
                            } else {
                              setHarnessMode(true);
                              setHarnessRunMode('agent');
                            }
                            setToolsMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-teal-500">smart_toy</span>
                            <span className="font-medium">{isEn ? 'Agent Tool Mode' : 'Agent 本地工具模式'}</span>
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${harnessMode ? 'bg-emerald-500/15 text-emerald-500' : 'text-[var(--muted-foreground)]'}`}>
                            {harnessMode ? (isEn ? 'ON' : '已开') : (isEn ? 'OFF' : '关')}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setMcpHubOpen(true);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-cyan-500">hub</span>
                            <span className="font-medium">{isEn ? 'MCP & Tools Hub' : 'MCP 插件与工具中心'}</span>
                          </span>
                          <span className="text-[10px] text-[var(--muted-foreground)]">{harnessOverview?.tools?.length ?? 11}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setMemoryModalOpen(true);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-indigo-500">psychology</span>
                            <span className="font-medium">{isEn ? 'Long-Term Memory' : '跨对话长期记忆'}</span>
                          </span>
                          <span className="text-[10px] text-[var(--muted-foreground)]">{aiMemories.filter((m) => m.enabled).length}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setArenaModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="material-icons-round text-[17px] text-fuchsia-500">compare</span>
                          <span className="font-medium">{isEn ? 'Multi-Model Arena' : '多模型同台对比 Arena'}</span>
                        </button>
                        {active && active.messages.length >= 4 && (
                          <button
                            type="button"
                            disabled={compacting || loading}
                            onClick={() => {
                              setToolsMenuOpen(false);
                              void compactCurrentConversation();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)] disabled:opacity-45"
                          >
                            <span className="flex items-center gap-2.5">
                              <span className="material-icons-round text-[17px] text-amber-500">compress</span>
                              <span className="font-medium">{isEn ? 'Compact Context' : '压缩长对话上下文'}</span>
                            </span>
                            <span className="text-[10px] text-[var(--muted-foreground)]">~{activeApproxTokens >= 1000 ? `${(activeApproxTokens / 1000).toFixed(1)}k` : activeApproxTokens}</span>
                          </button>
                        )}
                        <div className="my-1 border-t border-[var(--card-border)]/70" />
                        <div className="px-2 pt-1">
                          <div className="mb-1.5 text-[10px] font-medium text-[var(--muted-foreground)]">{isEn ? 'Quick Study Prompts' : '快捷学习指令'}</div>
                          <div className="flex flex-wrap gap-1">
                            {STUDY_QUICK_ACTIONS.map((act) => {
                              const actLabel = isEn ? act.labelEn : act.labelZh;
                              const actPrompt = isEn ? act.promptEn : act.promptZh;
                              return (
                                <button
                                  key={act.id}
                                  type="button"
                                  onClick={() => {
                                    setToolsMenuOpen(false);
                                    setInput((prev) => (prev.trim() ? `${actPrompt}\n\n${prev}` : actPrompt));
                                    composerTextareaRef.current?.focus();
                                  }}
                                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[10px] text-[var(--muted-foreground)] hover:border-[var(--foreground)]/30 hover:text-[var(--foreground)]"
                                >
                                  {actLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ChatGPT + Gemini Two-Row Floating Glass Composer */}
                  <div className="rounded-[28px] border border-[var(--card-border)] bg-[var(--card)] px-3 pb-2.5 pt-2.5 shadow-[0_8px_32px_rgba(0,0,0,0.08)] backdrop-blur-xl transition-all duration-200 focus-within:border-[#2563eb]/45 focus-within:shadow-[0_12px_40px_rgba(37,99,235,0.12)]">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.docx,.pptx,.xlsx,.rtf,.doc,.html,.htm,.txt,.md,.json,.csv,.py,.ts,.tsx,.js,.jsx,.java,.cpp,.c,.rs,.go,.sql,.css,.tex,.yml,.yaml,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        void handleFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                    />

                    {/* Top Row: Clean Borderless Auto-Growing Textarea */}
                    <textarea
                      ref={composerTextareaRef}
                      rows={1}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onFocus={() => {
                        setComposerPopover('none');
                        setToolsMenuOpen(false);
                      }}
                      onPaste={handleComposerPaste}
                      onKeyDown={(e) => {
                        if (input.startsWith('/') && slashItems.length > 0) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setSlashIndex((i) => (i + 1) % slashItems.length);
                            return;
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setSlashIndex((i) => (i - 1 + slashItems.length) % slashItems.length);
                            return;
                          }
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            const picked = slashItems[slashIndex] || slashItems[0];
                            if (picked) picked.run();
                            return;
                          }
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setInput('');
                            return;
                          }
                        }
                        if (sendWithCmdEnter) {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            handleSend();
                          }
                        } else if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder={activePersona ? `${activePersona.avatar} 向「${activePersona.name}」提问…` : (isEn ? 'Ask anything… (type / for commands)' : '输入任何问题…（输入 / 呼出快捷指令）')}
                      className="max-h-48 min-h-[38px] w-full resize-none border-0 bg-transparent px-2.5 py-1 text-[15px] leading-6 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 outline-none"
                    />

                    {/* Bottom Row: Left (+ Tools & Flagship Modes) | Right (Effort, Mic, Voice Live, Send) */}
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title={isEn ? 'Tools, files & knowledge base' : '添加文件、知识库 RAG、MCP 与工具'}
                          onClick={() => {
                            setComposerPopover('none');
                            setToolsMenuOpen((v) => !v);
                          }}
                          className={`jy-spring-btn grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors ${
                            toolsMenuOpen
                              ? 'bg-[var(--foreground)] text-[var(--background)]'
                              : 'text-[var(--foreground)]/75 hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span className="material-icons-round text-[20px]">{toolsMenuOpen ? 'close' : 'add'}</span>
                        </button>

                        {/* Flagship Mode Pill 1: Web Search */}
                        <button
                          type="button"
                          onClick={() => {
                            const next = !allowWebSearch;
                            setAllowWebSearch(next);
                            if (next && !harnessMode) {
                              setHarnessMode(true);
                              setHarnessRunMode('agent');
                            }
                          }}
                          className={`jy-spring-btn inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all ${
                            allowWebSearch
                              ? 'bg-sky-500/15 text-sky-500 ring-1 ring-sky-500/35'
                              : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span className="material-icons-round text-[15px]">public</span>
                          <span className="hidden sm:inline">{isEn ? 'Search' : '联网'}</span>
                        </button>

                        {/* Flagship Mode Pill 2: Deep Research */}
                        <button
                          type="button"
                          onClick={() => {
                            const next = !deepResearchMode;
                            setDeepResearchMode(next);
                            if (next) {
                              setAllowWebSearch(true);
                              setHarnessMode(true);
                              setHarnessRunMode('agent');
                            }
                          }}
                          className={`jy-spring-btn inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all ${
                            deepResearchMode
                              ? 'bg-indigo-500/15 text-indigo-500 ring-1 ring-indigo-500/35'
                              : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span className="material-icons-round text-[15px]">travel_explore</span>
                          <span className="hidden sm:inline">{isEn ? 'Deep Research' : '深度研究'}</span>
                        </button>

                        {/* Flagship Mode Pill 3: Canvas */}
                        <button
                          type="button"
                          onClick={() => {
                            const next = !canvasMode;
                            setCanvasMode(next);
                            if (next && !canvasDoc) {
                              const welcomeMd = isEn
                                ? '# Canvas Workspace\n\nAsk AI to write an interactive HTML/SVG widget, code file, or structured essay — it will render live here.'
                                : '# Canvas 协作画布\n\n让 AI 生成交互式 HTML/SVG 演示、代码模块或长文稿件，回复完成后会自动在这里渲染并支持实时编辑与 AI 润色。';
                              setCanvasDoc({
                                id: `canvas-${Date.now()}`,
                                title: isEn ? 'Untitled Canvas' : '新建画布文档',
                                kind: 'markdown',
                                language: 'markdown',
                                content: welcomeMd,
                                versions: [{ content: welcomeMd, label: 'v1', ts: new Date().toISOString() }],
                                activeVersion: 0,
                              });
                            }
                          }}
                          className={`jy-spring-btn inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-all ${
                            canvasMode || Boolean(canvasDoc)
                              ? 'bg-emerald-500/15 text-emerald-500 ring-1 ring-emerald-500/35'
                              : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span className="material-icons-round text-[15px]">view_quilt</span>
                          <span className="hidden sm:inline">{isEn ? 'Canvas' : '画布'}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        {/* Compact Thinking Effort Pill (ChatGPT Style) */}
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setComposerPopover((p) => (p === 'effort' ? 'none' : 'effort'));
                          }}
                          title={isEn ? 'Adjust thinking effort' : '调节思考强度'}
                          className={`jy-spring-btn inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors ${
                            thinkingEffort !== 'off'
                              ? 'bg-[#2563eb]/15 text-[#2563eb]'
                              : 'text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span className="material-icons-round text-[14px]">psychology_alt</span>
                          <span>
                            {thinkingEffort === 'off'
                              ? isEn ? 'Instant' : '极速'
                              : thinkingEffort === 'low'
                                ? isEn ? 'Low' : '轻度'
                                : thinkingEffort === 'medium'
                                  ? isEn ? 'Medium' : '中度'
                                  : isEn ? 'High' : '深度'}
                          </span>
                          <span className="material-icons-round text-sm">expand_more</span>
                        </button>

                        {/* Built-in Whisper Mic Button (Dictation Mode) */}
                        <button
                          type="button"
                          disabled={voiceBusy}
                          title={isEn ? 'Mic dictation (Built-in Whisper)' : '麦克风语音转写'}
                          onClick={() => void startVoiceRecording(false)}
                          className="jy-spring-btn grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--foreground)]/70 hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                        >
                          <span className="material-icons-round text-[18px]">mic_none</span>
                        </button>

                        {/* Full-Duplex Voice Live Orb (ChatGPT Voice Style) */}
                        <button
                          type="button"
                          disabled={voiceBusy && !voiceCallMode}
                          title={voiceCallMode ? (isEn ? 'Exit Voice Live' : '退出语音实时对话') : (isEn ? 'Voice Live (Hands-free)' : '实时语音对话')}
                          onClick={toggleVoiceCallMode}
                          className={`jy-spring-btn grid h-8 w-8 shrink-0 place-items-center rounded-full transition-all ${
                            voiceCallMode
                              ? 'bg-emerald-500 text-white shadow-[0_4px_14px_rgba(16,185,129,0.4)]'
                              : 'bg-[var(--background)] text-[var(--foreground)]/80 hover:bg-[var(--foreground)]/10 hover:text-[var(--foreground)]'
                          }`}
                        >
                          <span className="material-icons-round text-[17px]">graphic_eq</span>
                        </button>

                        {/* Send / Stop Circular Button */}
                        {loading ? (
                          <button
                            type="button"
                            onClick={() => abortRef.current?.abort()}
                            className="jy-spring-btn grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--foreground)] text-[var(--background)] shadow-sm hover:opacity-90"
                          >
                            <span className="material-icons-round text-base">stop</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setComposerPopover('none');
                              setToolsMenuOpen(false);
                              handleSend();
                            }}
                            disabled={!input.trim() && attachments.length === 0}
                            className="jy-spring-btn grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--foreground)] text-[var(--background)] shadow-sm transition-opacity hover:opacity-90 disabled:opacity-25"
                          >
                            <span className="material-icons-round text-base">arrow_upward</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  </>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* ChatGPT Canvas / Gemini Artifacts Split-Screen Panel */}
          <DesktopAiCanvas
            doc={canvasDoc}
            onChangeDoc={setCanvasDoc}
            onClose={() => setCanvasDoc(null)}
            selectedModelSpec={selectedModel?.modelSpec || ''}
            isEn={isEn}
          />

          {/* Right Studio Drawer: Role Presets, Parameters & DeepSeek Harness Trajectory/Cordis Inspector */}
          {studioOpen && (
            <aside className="w-80 shrink-0 overflow-y-auto border-l border-[var(--card-border)] bg-[var(--card)] p-4 space-y-5">
              {(harnessRunMode === 'creation' || harnessRunMode === 'agent') && (
                <div className="jy-fade-up space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.05] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-emerald-500">
                      {isEn ? 'DeepSeek Harness · Cordis & Sandbox' : 'DeepSeek Harness · 沙箱与轨迹'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void fetch('/__desktop/v1/harness', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ action: 'get-trajectory', sessionId: active?.id || 'default', limit: 40 }),
                        })
                          .then((r) => r.json())
                          .then((j) => setTrajectoryEvents(Array.isArray(j?.result?.events) ? j.result.events : []))
                          .catch(() => {});
                      }}
                      className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-500 hover:bg-emerald-500/25"
                    >
                      {isEn ? 'Refresh Trace' : '刷新轨迹'}
                    </button>
                  </div>
                  <div>
                    <div className="mb-1 text-[10px] font-medium text-[var(--muted-foreground)]">
                      {isEn ? 'Sandbox Permission Tier' : '三档安全沙箱权限'}
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-[10px]">
                      {(
                        [
                          { id: 'read-only', label: isEn ? 'Read-Only' : '只读' },
                          { id: 'workspace-write', label: isEn ? 'Write' : '学习区读写' },
                          { id: 'full-auto', label: isEn ? 'Multi-Step' : '多步(写确认)' },
                        ] as const
                      ).map((tier) => (
                        <button
                          key={tier.id}
                          type="button"
                          onClick={() => setSandboxMode(tier.id)}
                          className={`rounded-md py-1 font-semibold ${
                            sandboxMode === tier.id ? 'bg-emerald-500 text-zinc-950' : 'text-[var(--muted-foreground)]'
                          }`}
                        >
                          {tier.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto">
                    {(harnessOverview?.tools || []).map((tool) => (
                      <div key={tool.name} className="flex items-center justify-between gap-1.5 rounded-lg bg-[var(--background)] px-2 py-1 text-[10px]">
                        <span className="truncate font-mono font-semibold text-[var(--foreground)]">{tool.name}</span>
                        <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${tool.access === 'write' ? 'bg-amber-500/20 text-amber-500' : 'bg-sky-500/20 text-sky-400'}`}>
                          {tool.access === 'write' ? 'WRITE' : 'READ'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {trajectoryEvents.length > 0 && (
                    <div className="space-y-1 border-t border-emerald-500/20 pt-2">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted-foreground)]">
                        <span>{isEn ? `Redacted Trace (${trajectoryEvents.length})` : `脱敏轨迹 (${trajectoryEvents.length} 事件)`}</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => downloadTextFile(`trajectory-${active?.id || 'session'}.jsonl`, trajectoryEvents.map((e) => JSON.stringify(e)).join('\n'), 'application/x-ndjson')}
                            className="text-emerald-500 hover:underline"
                          >
                            {isEn ? 'Export JSONL' : '导出 JSONL'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void fetch('/__desktop/v1/harness', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ action: 'clear-trajectory', sessionId: active?.id || 'default' }),
                              })
                                .then(() => setTrajectoryEvents([]))
                                .catch(() => {});
                            }}
                            className="text-rose-400 hover:underline"
                          >
                            {isEn ? 'Clear' : '清空轨迹'}
                          </button>
                        </div>
                      </div>
                      <div className="max-h-28 space-y-1 overflow-y-auto">
                        {trajectoryEvents.slice(-8).map((ev, idx) => (
                          <div key={idx} className="rounded bg-[var(--background)] px-2 py-1 font-mono text-[10px] text-[var(--muted-foreground)]">
                            <span className="text-emerald-500">[{ev.type}]</span> {ev.call?.name || String(ev.content || '').slice(0, 36)}
                            {ev.output?.blocked ? ' (BLOCKED)' : ''}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {/* Voice Recognition (Built-in Whisper) Model Selector */}
              <div className="space-y-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--foreground)]">
                    {isEn ? 'Voice Recognition (Whisper)' : '本地语音识别（Whisper）'}
                  </span>
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
                    {isEn ? 'Auto Simplified ZH' : '自动繁转简'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => updateWhisperModel('auto')}
                    className={`jy-spring-btn col-span-2 flex flex-col items-center rounded-md px-1 py-1.5 transition-colors ${
                      whisperModel === 'auto'
                        ? 'bg-[#2563eb] text-white shadow-sm'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <span className="font-semibold">
                      {isEn ? '⚡ Smart Auto (Recommended)' : '⚡ 智能分级（推荐）'}
                    </span>
                    <span className={`text-[9px] ${whisperModel === 'auto' ? 'text-white/80' : 'text-[var(--muted-foreground)]/80'}`}>
                      {isEn ? 'Fast for chat · Large v3 Turbo for CUE' : '快问用轻量极速 · CUE 口述自动高精度'}
                    </span>
                  </button>
                  {BUILTIN_WHISPER_MODELS.map((opt) => {
                    const activeOpt = whisperModel === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateWhisperModel(opt.id)}
                        className={`jy-spring-btn flex flex-col items-center rounded-md px-1 py-1.5 transition-colors ${
                          activeOpt
                            ? 'bg-[#2563eb] text-white shadow-sm'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <span className="font-semibold">{opt.shortLabel}</span>
                        <span className={`text-[9px] ${activeOpt ? 'text-white/80' : 'text-[var(--muted-foreground)]/80'}`}>
                          {opt.size}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="text-[10px] leading-4 text-[var(--muted-foreground)]">
                  {isEn
                    ? 'Smart Auto picks Small/Base for quick chat and Large v3 Turbo for CUE oral answers based on your hardware.'
                    : '智能分级会根据电脑配置与场景自动切换：日常快问走轻量极速档，CUE 口述/专业术语自动走高精度档。'}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-[var(--foreground)]">{isEn ? 'Roles & Prompt Templates' : '角色与提示词模板'}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ROLE_PRESETS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSystemPrompt(r.prompt)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] ${
                        systemPrompt === r.prompt
                          ? 'bg-[var(--foreground)] font-semibold text-[var(--background)]'
                          : 'border border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--foreground)]">{isEn ? 'System Prompt' : '系统提示词 (System Prompt)'}</label>
                <textarea
                  rows={5}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs leading-5 text-[var(--foreground)] outline-none"
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--foreground)]">{isEn ? 'Inference Parameters' : '模型推理参数'}</span>
                  <button
                    type="button"
                    onClick={resetParametersToDefault}
                    className="rounded-md border border-[var(--card-border)] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    {isEn ? 'Reset Defaults' : '恢复默认'}
                  </button>
                </div>
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px]">
                  <span className="text-[var(--foreground)]">{isEn ? 'Send with ⌘+Enter' : '使用 ⌘+Enter 发送'}</span>
                  <input
                    type="checkbox"
                    checked={sendWithCmdEnter}
                    onChange={(e) => setSendWithCmdEnter(e.target.checked)}
                    className="accent-[var(--foreground)]"
                  />
                </label>
                <div>
                  <div className="flex justify-between text-[11px] text-[var(--muted-foreground)]">
                    <span>{isEn ? 'Temperature' : 'Temperature（随机度）'}</span>
                    <span className="font-mono text-[var(--foreground)]">{temperature.toFixed(1)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.1}
                    value={temperature}
                    onChange={(e) => setTemperature(Number(e.target.value))}
                    className="mt-1 w-full accent-[var(--foreground)]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[var(--muted-foreground)]">
                    <span>{isEn ? 'Max Tokens' : 'Max Tokens（最大输出）'}</span>
                    <span className="font-mono text-[var(--foreground)]">{maxTokens}</span>
                  </div>
                  <input
                    type="range"
                    min={1024}
                    max={32768}
                    step={1024}
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(Number(e.target.value))}
                    className="mt-1 w-full accent-[var(--foreground)]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-[var(--muted-foreground)]">
                    <span>{isEn ? 'Context Turns' : '上下文轮数'}</span>
                    <span className="font-mono text-[var(--foreground)]">{isEn ? `${historyTurns} turns` : `${historyTurns} 轮`}</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={30}
                    step={2}
                    value={historyTurns}
                    onChange={(e) => setHistoryTurns(Number(e.target.value))}
                    className="mt-1 w-full accent-[var(--foreground)]"
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-[var(--card-border)] pt-4">
                <div className="text-xs font-semibold text-[var(--foreground)]">{isEn ? 'Custom Local Port Scan' : '自定义本地端口扫描'}</div>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    value={customPort}
                    onChange={(e) => setCustomPort(e.target.value)}
                    placeholder={isEn ? 'e.g. 1234 / 8080' : '如 1234 / 8080'}
                    className="min-w-0 flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void scanLocalModels(customPort)}
                    className="rounded-xl bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)]"
                  >
                    {isEn ? 'Scan' : '扫描'}
                  </button>
                </div>
              </div>
            </aside>
          )}
        </div>
      )}

      {deletedUndo && (
        <div className="jy-modal-in jy-glass fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-[var(--card-border)] px-4 py-2.5 text-xs shadow-2xl">
          <span className="text-[var(--foreground)]">
            {isEn ? `Deleted ${deletedUndo.title}` : `已删除会话「${deletedUndo.title}」`}
          </span>
          <button
            type="button"
            onClick={undoDeleteChat}
            className="rounded-lg bg-[var(--foreground)] px-2.5 py-1 text-[11px] font-semibold text-[var(--background)]"
          >
            {isEn ? 'Undo' : '撤销删除'}
          </button>
        </div>
      )}

      </div>
      <StudyContextPickerModal
        open={studyPickerOpen}
        onClose={() => setStudyPickerOpen(false)}
        selected={selectedStudyItems}
        onToggle={toggleSelectedStudyItem}
      />
      <TodayReviewAssistantModal
        open={reviewAssistantOpen}
        onClose={() => setReviewAssistantOpen(false)}
        selectedModelSpec={selectedModel?.modelSpec || ''}
        selectedModelName={selectedModel?.displayName}
        onTasksSaved={() => {
          void fetch('/__desktop/v1/local-ai/context', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => { if (j?.result) setStudyCtx(j.result as StudyContextSummary); })
            .catch(() => {});
        }}
      />
      <SaveOutputPreviewModal
        draft={saveDraft}
        onClose={() => setSaveDraft(null)}
        onSaved={() => {
          void fetch('/__desktop/v1/local-ai/context', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => { if (j?.result) setStudyCtx(j.result as StudyContextSummary); })
            .catch(() => {});
        }}
      />
      <DesktopMcpHub
        variant="modal"
        open={mcpHubOpen}
        onClose={() => setMcpHubOpen(false)}
        onChanged={() => void refreshHarnessOverview()}
        onInsertPrompt={(txt) => setInput((prev) => (prev.trim() ? `${prev}\n\n${txt}` : txt))}
      />
      <AiMemoryModal
        open={memoryModalOpen}
        onClose={() => setMemoryModalOpen(false)}
        memoryEnabled={memoryAutoInject}
        onToggleMemoryEnabled={toggleMemoryAutoInject}
        memories={aiMemories}
        onMemoriesChanged={setAiMemories}
        selectedModelSpec={selectedModel?.modelSpec || ''}
        conversationMessages={(active?.messages || []).map((m) => ({ role: m.role, content: m.content }))}
      />
      <MultiModelArenaModal
        open={arenaModalOpen}
        onClose={() => setArenaModalOpen(false)}
        availableModels={modelOptions.map((m) => ({ key: m.key, modelSpec: m.modelSpec, displayName: m.displayName }))}
        defaultPrompt={input.trim()}
        systemPrompt={systemPrompt}
        onAdoptWinner={adoptArenaWinner}
      />
      <RagKnowledgeModal
        open={ragModalOpen}
        onClose={() => setRagModalOpen(false)}
        ragEnabled={ragEnabled}
        onToggleRagEnabled={toggleRagEnabled}
        selectedDocIds={ragSelectedDocIds}
        onChangeSelectedDocIds={setRagSelectedDocIds}
        onDocsChanged={(docs, st) => {
          setRagDocsCount(docs.length);
          if (st) setRagEngineLabel(st.ollamaEmbedModel ? `Ollama · ${st.ollamaEmbedModel}` : 'Local-384');
        }}
      />
      <PersonaMarketModal
        open={personaModalOpen}
        onClose={() => setPersonaModalOpen(false)}
        personas={personas}
        activePersonaId={activePersona?.id || null}
        onSelectPersona={(p) => {
          applyPersona(p);
          setPersonaModalOpen(false);
        }}
        onRefreshPersonas={refreshPersonas}
      />
      <VoiceLiveModal
        open={voiceCallMode}
        phase={voiceCallPhase}
        recording={voiceRecording}
        elapsedSec={voiceElapsedSec}
        analyserNode={voiceAnalyserRef.current}
        activeModelLabel={selectedModel?.displayName || 'Local AI'}
        activePersonaName={activePersona ? `${activePersona.avatar} ${activePersona.name}` : undefined}
        latestUserText={[...(active?.messages || [])].reverse().find((m) => m.role === 'user')?.content || ''}
        latestAssistantText={[...(active?.messages || [])].reverse().find((m) => m.role === 'assistant')?.content || ''}
        ttsVoice={ttsVoice}
        onChangeTtsVoice={handleChangeTtsVoice}
        onSendNow={() => finishVoiceRecording('send')}
        onInterruptSpeak={() => {
          stopSpeaking();
          void startVoiceRecording(true);
        }}
        onClose={stopVoiceCallMode}
      />
    </div>
  );
}
