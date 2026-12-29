'use client';

import ChatCollection, { useChatCollection } from './desktop-ai-collection';
import DesktopAiQuickPrompts from './desktop-ai-quick-prompts';
import DesktopAiReplyTools from './desktop-ai-reply-tools';
import ThreadTools from './desktop-ai-thread-tools';
import HistorySearch from './desktop-ai-history-search';
import { eligibleHistory, historyWindow } from './desktop-ai-history-window';
import { rankLocalModelsForTask } from '@/lib/learning/local-model-router';
import { buildAiHelpKnowledgeContext } from '@/lib/desktop-help-knowledge';
import { mayAdvanceQueue, updateSendQueue, type PendingSend } from './desktop-ai-send-queue';
import { memo, useReducer, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { workspaceStorage } from '@/lib/sync/repository';
import { readAiStream } from './desktop-ai-stream';
import { formatToolFeedback, humanizeToolName } from './desktop-tool-feedback';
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
import DesktopAiGoalsPanel from './desktop-ai-goals-panel';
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
import {
  CustomInstructionsModal,
  InteractiveLabLauncherModal,
  ProjectManagerModal,
  SelectionQuotePopover,
  SmartFollowUpChips,
  formatCustomInstructionsPrompt,
  loadAiProjects,
  loadConvProjectMap,
  loadCustomInstructions,
  saveConvProjectMap,
  CommandPaletteModal,
  exportConversationToPrintPdf,
  type AiProjectItem,
  type CustomInstructionsConfig,
  type LabCatalogEntry,
} from './desktop-ai-openai-parity';
import {
  API_PRESETS,
  DEFAULT_MODEL_STORAGE_KEY,
  DEFAULT_SYSTEM_PROMPT_EN,
  DEFAULT_SYSTEM_PROMPT_ZH,
  DRAFTS_STORAGE_KEY,
  LEGACY_DRAFTS_STORAGE_KEY,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
  readImageAsOptimizedDataUrl,
  MAX_RICH_DOC_BYTES,
  MAX_TEXT_CHARS,
  MAX_TEXT_FILE_BYTES,
  MAX_TOTAL_PAYLOAD_BYTES,
  RICH_DOC_EXT_RE,
  ModelBrandIcon,
  ROLE_PRESETS,
  STORAGE_KEY,
  ThinkingStreamBox,
  WebSourcesBar,
  buildUserPayloadText,
  createConversation,
  downloadTextFile,
  estimateAttachmentBytes,
  estimateTokenCount,
  formatBytesMB,
  formatCleanModelName,
  formatConversationPreview,
  formatModelKeyShort,
  makeId,
  splitThinkTags,
  stripLegacyAttachmentDump,
  type Attachment,
  type AttachmentReportItem,
  type Conversation,
  type ConversationSettings,
  type DesktopModelOption,
  type DraftEntry,
  type LocalModelDetail,
  type LocalServerInfo,
  type Message,
  type MessageVersion,
  type PromptSkillItem,
  type SavedApiProfile,
  type StudyContextSummary,
  type ThinkingEffort,
  type ToolTraceItem,
  type VisionCapability,
} from './desktop-ai-workspace-utils';
import { answerVersions, branchFrom, finishAnswer, selectAnswer } from './desktop-ai-branches';

export default function DesktopAiWorkspace({ initialPrompt = '', initialConversationId = '' }: { initialPrompt?: string; initialConversationId?: string }) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  // Local servers, saved API profiles & Companion browser Web AI relay
  const [servers, setServers] = useState<LocalServerInfo[]>([]);
  const [customPort, setCustomPort] = useState('');
  const [scanning, setScanning] = useState(true);
  const [profiles, setProfiles] = useState<SavedApiProfile[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [companionWebAi, setCompanionWebAi] = useState<{
    online: boolean;
    openProviders: string[];
    providerModels: Record<string, Array<{ id: string; label: string; selected?: boolean }>>;
  }>({ online: false, openProviders: [], providerModels: {} });
  const [companionSubModelByProvider, setCompanionSubModelByProvider] = useState<Record<string, string>>(() => {
    try {
      const raw = workspaceStorage.getItem('jackyun-ai-companion-submodels-v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
      }
    } catch {}
    return {};
  });
  const [scanningWebModels, setScanningWebModels] = useState(false);

  const setCompanionSubModel = useCallback((provider: string, subModel: string) => {
    setCompanionSubModelByProvider((prev) => {
      const next = { ...prev, [provider]: subModel };
      try {
        workspaceStorage.setItem('jackyun-ai-companion-submodels-v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const COMPANION_SUBMODEL_PRESETS: Record<string, string[]> = {
    chatgpt: ['GPT-6.3 Astra', 'GPT-6.2 Sol', 'GPT-6.1 Terra', 'GPT-6 Luna', 'GPT-5', 'o3'],
    gemini: ['Fast', 'Thinking', 'Pro', 'Hydrogen', 'Neon', 'Carbon'],
    deepseek: ['DeepSeek-V3', 'DeepSeek-R1'],
    claude: ['Sonnet', 'Opus', 'Haiku'],
    qwen: ['Qwen3', 'QwQ'],
    perplexity: ['Sonar', 'Deep Research'],
  };

  const refreshCompanionWebAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/companion/web-ai/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return;
      const nextState = {
        online: Boolean(data.companionOnline),
        openProviders: Array.isArray(data.openProviders) ? data.openProviders.map((item: unknown) => String(item || '').toLowerCase()) : [],
        providerModels: data.providerModels && typeof data.providerModels === 'object' ? data.providerModels : {},
      };
      setCompanionWebAi((prev) => (JSON.stringify(prev) === JSON.stringify(nextState) ? prev : nextState));
    } catch {
      // ignore transient network errors
    }
  }, []);

  const scanCompanionProviderModels = useCallback(async (provider: string) => {
    if (!provider) return;
    setScanningWebModels(true);
    try {
      await fetch('/__desktop/v1/companion/web-ai/list-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      await new Promise((r) => window.setTimeout(r, 2200));
      await refreshCompanionWebAiStatus();
    } catch {} finally {
      setScanningWebModels(false);
    }
  }, [refreshCompanionWebAiStatus]);

  useEffect(() => {
    void refreshCompanionWebAiStatus();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshCompanionWebAiStatus();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refreshCompanionWebAiStatus]);

  // Drawers
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [studioOpen, setStudioOpen] = useState(false);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [localAiDrawerOpen, setLocalAiDrawerOpen] = useState(false);

  // Add/Edit Profile form
  const [pName, setPName] = useState('DeepSeek');
  const [pBaseUrl, setPBaseUrl] = useState('https://api.deepseek.com/v1');
  const [pModel, setPModel] = useState('deepseek-flash');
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
  const [goalsPanelOpen, setGoalsPanelOpen] = useState(false);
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

  const [canvasDoc, setCanvasDoc] = useState<CanvasDocument | null>(null);
  const [canvasMode, setCanvasMode] = useState(false);
  const [deepResearchMode, setDeepResearchMode] = useState(false);
  const [studyLearnMode, setStudyLearnMode] = useState(false);
  const [customInstructions, setCustomInstructions] = useState<CustomInstructionsConfig>(() => loadCustomInstructions());
  const [customInstructionsOpen, setCustomInstructionsOpen] = useState(false);
  const [aiProjects, setAiProjects] = useState<AiProjectItem[]>(() => loadAiProjects());
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [convProjectMap, setConvProjectMap] = useState<Record<string, string>>(() => loadConvProjectMap());
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [labLauncherOpen, setLabLauncherOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [sidebarFilterOpen, setSidebarFilterOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ name: string; dataUrl: string } | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [fetchingProviderModels, setFetchingProviderModels] = useState(false);
  const [fetchedProviderModels, setFetchedProviderModels] = useState<string[]>([]);
  const [providerModelFetchError, setProviderModelFetchError] = useState('');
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
  const [summaryBranch, setSummaryBranch] = useState<Conversation | null>(null);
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
  const tempChatMode = activeId.startsWith('temp-');
  const collection = useChatCollection(tempChatMode);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [threadOpen, setThreadOpen] = useState(false);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [historyPanelOpen, setHistoryPanelOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [sidebarModelScope, setSidebarModelScope] = useState<'current' | 'all'>('current');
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
  const requestOwnerRef = useRef('');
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
        // A mobile or continuation link can name a conversation outside the 80 newest rows.
        // Resolve that exact ID rather than accidentally opening a different conversation.
        if (initialConversationId && !loadedFromSql.some(c => c.id === initialConversationId)) {
          try {
            const exact = await fetch('/__desktop/v1/ai-chats', {
              method:'POST', headers:{'Content-Type':'application/json'},
              body:JSON.stringify({action:'get-conversation',id:initialConversationId}),
            });
            if (exact.ok) {
              const payload = await exact.json();
              const selected = payload?.result?.conversation;
              if (selected?.id === initialConversationId) loadedFromSql.unshift(selected);
            }
          } catch { /* fall back to available local history */ }
        }
        if (loadedFromSql.length > 0) {
          setConversations(loadedFromSql);
          const preferred = initialConversationId && loadedFromSql.some((c) => c.id === initialConversationId)
            ? initialConversationId
            : loadedFromSql[0].id;
          setActiveId(preferred);
          const initialTurns = loadedFromSql.find(c => c.id === preferred)?.settings?.historyTurns;
          if (typeof initialTurns === 'number') setHistoryTurns(initialTurns);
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
          const firstId = loadedFromSql.find(c => c.id === initialConversationId)?.id || loadedFromSql[0]?.id || conversations[0]?.id;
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
    // Skip expensive JSON.stringify(conversations) writes while actively streaming to keep 120fps smooth
    if (loading) return;
    const t = window.setTimeout(() => {
      try {
        workspaceStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.filter(c => !c.id.startsWith('temp-')).slice(0, 50)));
      } catch {
        // Ignore quota
      }
    }, 800);
    return () => window.clearTimeout(t);
  }, [conversations, loading]);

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
        displayName: p.name,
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

  function syncCompanionTab(provider: string | undefined, mode: 'new' | 'open', conversationUrl = '') {
    if (!provider) return;
    void fetch('/__desktop/v1/companion/web-ai/sync-tab', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, mode, conversationUrl }),
    }).catch(() => {});
  }

  function handleSelectModelKey(nextKey: string) {
    setSelectedKey(nextKey);
    setDefaultModelKey(nextKey);
    try {
      workspaceStorage.setItem(DEFAULT_MODEL_STORAGE_KEY, nextKey);
    } catch {}
    const nextModel = modelOptions.find((m) => m.key === nextKey);
    const curConv = conversations.find((c) => c.id === activeId);
    // Switching models keeps the current transcript and draft.
    if (curConv) {
      const next = { ...curConv, modelKey: nextKey };
      updateConversation(curConv.id, c => ({ ...c, modelKey: nextKey }));
      if (curConv.messages.length) persistSqlConversation({
        id: next.id, title: next.title, pinned: next.pinned, archived: next.archived,
        modelKey: nextKey, updatedAt: next.updatedAt, settings: next.settings,
      });
    }
    if (nextModel?.kind === 'companion' && nextModel.companionProvider) {
      const url = curConv?.settings?.companionProvider === nextModel.companionProvider ? curConv.settings.companionUrl : '';
      syncCompanionTab(nextModel.companionProvider, url ? 'open' : 'new', url);
    }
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
    const activeModelKey = selectedModel?.key || selectedKey || '';
    const list = conversations.filter((c) => {
      if (Boolean(c.archived) !== showArchived) return false;
      if (activeProjectId && convProjectMap[c.id] !== activeProjectId) return false;
      if (sidebarModelScope === 'current' && activeModelKey && !q && !activeProjectId) {
        if (c.modelKey && c.modelKey !== activeModelKey && c.id !== activeId) return false;
      }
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
  }, [conversations, searchQuery, showArchived, dateFilter, modelFilter, sidebarModelScope, selectedModel?.key, selectedKey, activeId, activeProjectId, convProjectMap]);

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

  const nextHistory = useMemo(() => historyWindow(active?.messages ?? [], historyTurns, harnessMode), [active?.messages, historyTurns, harnessMode]);
  const historyEstimate = useMemo(() => Math.ceil(nextHistory.reduce((sum, m) => sum +
    (m.role === 'user' ? buildUserPayloadText(m, isEn).length : m.content.length), 0) * 0.65), [nextHistory, isEn]);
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
      const eligible = eligibleHistory(active.messages, harnessMode);
      if (loading || eligible.length < 4 || selectedModel.kind === 'companion') {
        setStatus(isEn ? 'Requires an idle API/local model and 4 messages after the last reset.' : '请使用空闲的 API 或本地模型，上次重置后至少需要 4 条有效消息。');
        return;
      }
      const tail = historyWindow(eligible, 1, harnessMode);
      const older = eligible.slice(0, eligible.length - tail.length);
      if (!older.length) return;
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
      if (!res.ok) throw new Error(j?.error?.message || j?.error || '上下文压缩失败');
      const summary = String(j?.choices?.[0]?.message?.content || j?.result?.content || j?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (!summary) throw new Error('模型未返回有效摘要');
      const summaryMsg: Message = {
        id: `msg-compact-${Date.now()}`,
        role: 'assistant',
        content: `${isEn ? '### 🗜️ Context Checkpoint (Compacted' : '### 🗜️ 上下文智能压缩检查点（已压缩'} ${older.length} ${isEn ? 'messages)' : '条历史消息）'}\n\n${summary}`,
        modelName: selectedModel.displayName,
        createdAt: new Date().toISOString(),
      };
      // Keep the source thread intact, even if a response arrives while summarizing.
      const branch: Conversation = {
        ...createConversation(),
        id: (tempChatMode ? 'temp-' : '') + makeId(),
        title: (isEn ? 'Summary · ' : '摘要 · ') + active.title,
        modelKey: selectedModel.key,
        settings: { systemPrompt, temperature, maxTokens, enableThinking, thinkingEffort, historyTurns },
        messages: [summaryMsg, ...tail.map(m => ({ ...m, id: makeId() }))],
      };
      setConversations(list => [branch, ...list]);
      persistSqlConversation({ id: branch.id, title: branch.title, settings: branch.settings });
      for (const msg of branch.messages) persistSqlMessage(branch.id, msg);
      const project = convProjectMap[active.id] || activeProjectId;
      if (project && !tempChatMode) setConvProjectMap(prev => {
        const next = { ...prev, [branch.id]: project };
        saveConvProjectMap(next);
        return next;
      });
      setSummaryBranch(branch);
      setStatus(isEn ? 'Summary ready. Original chat preserved.' : '已新建摘要分支，原对话完整保留。');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : '上下文压缩失败');
    } finally {
      setCompacting(false);
    }
  }, [active, selectedModel, compacting, isEn, harnessMode, convProjectMap, activeProjectId, loading, tempChatMode, systemPrompt, temperature, maxTokens, enableThinking, thinkingEffort, historyTurns]);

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
    persistSqlConversation({ id: active.id, title: nextTitle, pinned: active.pinned, updatedAt: nowIso });
    persistSqlMessage(active.id, userMsg);
    persistSqlMessage(active.id, aiMsg);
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

  // Global ChatGPT-grade keyboard shortcuts: ⌘⇧K Command Palette, ⌘⇧O New Chat, Esc stop streaming / close modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (historySearchOpen || document.querySelector('dialog[open]') || e.isComposing || e.defaultPrevented) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setHistorySearchOpen(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        createNewChat();
        return;
      }
      if (e.key === 'Escape') {
        if (commandPaletteOpen) { setCommandPaletteOpen(false); return; }
        if (labLauncherOpen) { setLabLauncherOpen(false); return; }
        if (customInstructionsOpen) { setCustomInstructionsOpen(false); return; }
        if (projectModalOpen) { setProjectModalOpen(false); return; }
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
  }, [historySearchOpen, tempChatMode, selectedKey, activeProjectId, commandPaletteOpen, labLauncherOpen, customInstructionsOpen, projectModalOpen, ragModalOpen, personaModalOpen, mcpHubOpen, memoryModalOpen, arenaModalOpen, loading]);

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
      const rawTitle = String(j?.choices?.[0]?.message?.content || j?.result?.content || j?.content || '')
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
      { cmd: '/saved', desc: isEn ? 'Saved messages' : '打开消息收藏夹', badge: '收藏', run: () => { setInput(''); setCollectionOpen(true); } },
      { cmd: '/prompts', desc: isEn ? 'Fill in a prompt template' : '使用带变量的常用指令', badge: '模板', run: () => { setInput(''); setQuickOpen(true); } },
      { cmd: '/thread', desc: isEn ? 'Questions, code and review' : '问题目录、多选、代码和抽卡复习', badge: '整理', run: () => { setInput(''); setThreadOpen(true); } },
      { cmd: '/canvas', desc: isEn ? 'Toggle ChatGPT/Gemini Split-Screen Canvas' : '开启/打开分屏 Canvas 画布（代码/网页/长文实时预览）', badge: '画布', run: () => { setInput(''); setCanvasMode((v) => !v); const lastAi = [...(active?.messages || [])].reverse().find((m) => m.role === 'assistant' && m.content); if (lastAi) setCanvasDoc(extractCanvasFromMessage(lastAi.content, active?.title)); } },
      { cmd: '/research', desc: isEn ? 'Toggle Gemini Deep Research Mode' : '开启深度研究模式（联网 + 多步推理 + 结构化报告）', badge: '研究', run: () => { setInput(''); setDeepResearchMode((v) => { const n = !v; if (n) { setAllowWebSearch(true); setHarnessMode(true); setHarnessRunMode('agent'); } return n; }); } },
      { cmd: '/rag', desc: isEn ? 'Local Vector + BM25 Knowledge Base RAG' : '打开本地知识库 RAG 向量检索中心', badge: 'RAG', run: () => { setInput(''); setRagModalOpen(true); } },
      { cmd: '/gpts', desc: isEn ? 'Explore Custom Prompt & Persona Market' : '打开自定义角色预设市场（Explore GPTs）', badge: 'GPTs', run: () => { setInput(''); setPersonaModalOpen(true); } },
      { cmd: '/persona', desc: isEn ? 'Switch or create AI Persona preset' : '切换或创建自定义 Prompt 角色', badge: '角色', run: () => { setInput(''); setPersonaModalOpen(true); } },
      { cmd: '/labs', desc: isEn ? 'Open 12 built-in offline & AI STEM interactive labs' : '打开 12 个内置交互式物理/数学实验室（支持离线直开）', badge: '实验室', run: () => { setInput(''); setLabLauncherOpen(true); } },
      { cmd: '/viz', desc: isEn ? 'Insert inline interactive STEM visualization prompt' : '生成对话内交互式物理 / 数学可视化实验', badge: '交互图', run: () => { setInput(isEn ? 'Explain this concept with an inline interactive visualization with draggable sliders: ' : '用对话内交互式可视化（可拖动滑块）给我讲解：'); composerTextareaRef.current?.focus(); } },
      { cmd: '/study', desc: isEn ? 'Toggle ChatGPT-style Study & Learn Socratic mode' : '切换学习与引导模式（苏格拉底启发 + 随堂自测）', badge: '引导', run: () => { setStudyLearnMode((v) => !v); setInput(''); } },
      { cmd: '/quiz', desc: isEn ? 'Generate an inline clickable interactive quiz' : '生成对话内可点击批改的交互式随堂测验', badge: '自测', run: () => { setInput(isEn ? 'Create a 3-question interactive quiz (using a jackyun-quiz block) on: ' : '请围绕以下知识点出一份 3 题对话内交互式随堂测验（使用 jackyun-quiz 代码块）：'); composerTextareaRef.current?.focus(); } },
      { cmd: '/custom', desc: isEn ? 'Edit global Custom Instructions' : '编辑全局自定义指令（Custom Instructions）', badge: '个性化', run: () => { setInput(''); setCustomInstructionsOpen(true); } },
      { cmd: '/project', desc: isEn ? 'Create a new Project space with dedicated instructions' : '新建项目空间（Projects 专属上下文与指令）', badge: '项目', run: () => { setInput(''); setEditingProjectId(null); setProjectModalOpen(true); } },
      { cmd: '/voice', desc: isEn ? 'Launch ChatGPT-style Real-Time Voice Live' : '启动沉浸式语音实时对话（Voice Live）', badge: '语音', run: () => { setInput(''); toggleVoiceCallMode(); } },
      { cmd: '/temp', desc: isEn ? 'Toggle Temporary Incognito Chat' : '切换无痕临时对话（不入库、不记记忆）', badge: '无痕', run: () => { setInput(''); toggleTemporaryChat(); } },
      { cmd: '/mcp', desc: isEn ? 'Open MCP & Local Workspaces Hub' : '打开 MCP 与本地工作区能力中心', badge: 'MCP', run: () => { setInput(''); setMcpHubOpen(true); } },
      { cmd: '/goals', desc: isEn ? 'Open Learning Goals & Background Agent Jobs' : '打开长期学习目标与后台 Agent 任务队列', badge: '目标', run: () => { setInput(''); setGoalsPanelOpen(true); } },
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
  }, [input, skillsList, isEn, systemPrompt, compactCurrentConversation, tempChatMode]);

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
          if (cid.startsWith('temp-')) continue;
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
      // A new branch can already be streaming when the previous chat unmounts.
      if (requestOwnerRef.current === activeId) abortRef.current?.abort();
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

  function persistSqlConversation(conv: { id: string; title: string; modelKey?: string; pinned?: boolean; archived?: boolean; settings?: ConversationSettings; updatedAt?: string }) {
    if (conv.id.startsWith('temp-')) return;
    const payload = {
      action: 'upsert-conversation',
      conversation: {
        ...conv,
        modelKey: conv.modelKey ?? selectedKey,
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
    if (conversationId.startsWith('temp-')) return;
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
    const model = pModel.trim() || 'deepseek-flash';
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
      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|heic|heif|svg)$/i.test(file.name || '')) {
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
              ? `Too large (${formatBytesMB(file.size)} > ${formatBytesMB(MAX_IMAGE_BYTES)} limit).`
              : `超过单图上限（${formatBytesMB(file.size)} > ${formatBytesMB(MAX_IMAGE_BYTES)}）。`,
          });
          continue;
        }
        const dataUrl = await readImageAsOptimizedDataUrl(file);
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
              ? `Total payload would exceed ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)} limit (${formatBytesMB(currentPayloadBytes + encodedBytes)}).`
              : `已跳过：编码后总请求体将超过 ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)} 上限（预计 ${formatBytesMB(currentPayloadBytes + encodedBytes)}）。`,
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
              ? `Too large (${formatBytesMB(file.size)} > ${formatBytesMB(MAX_RICH_DOC_BYTES)} parser limit).`
              : `超过 ${formatBytesMB(MAX_RICH_DOC_BYTES)} 文档解析上限（当前 ${formatBytesMB(file.size)}）。`,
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
              reason: isEn ? `Total payload would exceed ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)} limit.` : `已跳过：总附件体积超过 ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)} 上限。`,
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
            ? `Too large (${formatBytesMB(file.size)} > ${formatBytesMB(MAX_TEXT_FILE_BYTES)}). Import into Knowledge Base for full retrieval.`
            : `超过 ${formatBytesMB(MAX_TEXT_FILE_BYTES)} 限制（${formatBytesMB(file.size)}）；建议导入「知识库 / PDF」进行完整检索。`,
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

  const [sendQueue, dispatchSendQueue] = useReducer(updateSendQueue, []);
  const [queueEdit, setQueueEdit] = useState<{ id: string; text: string } | null>(null);
  const pendingSends = sendQueue.filter(item => item.conversationId === active?.id);
  const queueHead = pendingSends[0];
  // Require explicit confirmation before sending to a different model, tool policy or context.
  const queueRoute = useMemo(() => JSON.stringify([
    selectedModel?.key, historyTurns, activeProjectId, studyLearnMode, deepResearchMode, canvasMode, harnessMode, sandboxMode, allowWebSearch, tempChatMode, memoryAutoInject,
    ragEnabled, ragSelectedDocIds, injectStudyCtx, selectedStudyItems.map(item => item.id),
    activeSkill?.id, activePersona?.id, thinkingEffort, enableThinking, systemPrompt,
  ]), [selectedModel?.key, historyTurns, activeProjectId, studyLearnMode, deepResearchMode, canvasMode, harnessMode, sandboxMode, allowWebSearch, tempChatMode, memoryAutoInject,
    ragEnabled, ragSelectedDocIds, injectStudyCtx, selectedStudyItems, activeSkill, activePersona,
    thinkingEffort, enableThinking, systemPrompt]);
  const queuePaused = queueHead?.paused || (queueHead && queueHead.route !== queueRoute);
  const queueOwner = active?.id;
  const composerOwnerRef = useRef(queueOwner);
  useEffect(() => {
    const previous = composerOwnerRef.current;
    composerOwnerRef.current = queueOwner;
    if (previous && previous !== queueOwner) {
      dispatchSendQueue({ type: 'pause', conversationId: previous });
      setQueueEdit(null);
    }
  }, [queueOwner]);

  // Dispatch after React has committed the preceding reply. The AbortController
  // is also a synchronous lock for duplicate effects before loading commits.
  useEffect(() => {
    if (!queueHead || queuePaused || queueEdit || loading || abortRef.current || approvingToolKey || compacting) return;
    if (!selectedModel || queueOwner !== activeId) return;
    handleSend(undefined, queueHead);
  }, [queueHead, queuePaused, queueEdit, loading, approvingToolKey, compacting, selectedModel, queueOwner, activeId]);

  async function runChat(
    messages: Message[],
    conversationId: string,
    assistantId: string,
    previousVersions: MessageVersion[] = [],
    originalDraft?: { text: string; attachments: Attachment[] },
    branch?: Conversation,
  ) {
    if (!selectedModel) return;
    setLoading(true);
    setStatus(isEn ? `Connecting to ${selectedModel.displayName}…` : `正在连接 ${selectedModel.displayName}…`);
    const controller = new AbortController();
    requestOwnerRef.current = conversationId;
    abortRef.current = controller;
    const startedAt = performance.now();
    let queueCanAdvance = false;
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
      const studyLearnPart = studyLearnMode
        ? (isEn
            ? '\n\n[Study & Learn Mode Active: Act like ChatGPT Study Mode. Do NOT immediately dump the full final answer. Guide the student step-by-step with Socratic hints, ask one checking question at a time, embed interactive jackyun-viz diagrams when helpful, and include a short jackyun-quiz check-in once a concept is understood.]'
            : '\n\n[学习与引导模式（Study & Learn）已开启：请像 ChatGPT 学习模式一样，不要直接一口气抛出完整终极答案。先给出关键直觉提示并提出 1 个引导性问题帮用户自己推导，必要时嵌入 jackyun-viz 交互图，每完成一个阶段可附带 1-2 题 jackyun-quiz 交互自测检验掌握度。]')
        : '';
      const customInstructionsPart = formatCustomInstructionsPrompt(customInstructions, isEn);
      const projectId = activeProjectId || convProjectMap[branch ? active.id : conversationId];
      const currentProjectObj = projectId ? aiProjects.find((p) => p.id === projectId) : null;
      const projectPart = currentProjectObj?.instructions?.trim()
        ? (isEn ? `\n\n[Active Project: ${currentProjectObj.name}]\n${currentProjectObj.instructions.trim()}` : `\n\n[当前项目空间：${currentProjectObj.name}]\n${currentProjectObj.instructions.trim()}`)
        : '';
      const helpKnowledgeText = buildAiHelpKnowledgeContext(latestUserQuery, { alwaysIncludeDirectory: true, maxArticles: 3 });
      const helpKnowledgePart = helpKnowledgeText ? `\n\n${helpKnowledgeText}` : '';
      const effectiveSystemPrompt = `${systemPrompt}${helpKnowledgePart}${customInstructionsPart}${projectPart}${studyLearnPart}${runtimeContextNote}${deepResearchPart}${canvasPart}${memoryPart}${ragPart}${ctxPart}`;
      const canSendVision = selectedModel.visionCapability !== 'no';
      const trimmedHistory = [
        ...historyWindow(messages.slice(0, -1), historyTurns, harnessMode),
        ...messages.slice(-1),
      ]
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
            historyPrepared: true,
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
            } else if (ev.type === 'context_compacted') {
              const removed = Number(ev.removedCount || 0);
              setStatus(isEn ? `${selectedModel.displayName} · Compacted ${removed} older turns…` : `${selectedModel.displayName} · 已自动压缩 ${removed} 条早期上下文…`);
            } else if (ev.type === 'tool_start') {
              const { label } = humanizeToolName(String(ev.name || ''), isEn ? 'en' : 'zh');
              setStatus(isEn ? `${selectedModel.displayName} · Running ${label}…` : `${selectedModel.displayName} · 正在执行「${label}」…`);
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
        const harnessMsg = finishAnswer({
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
        }, previousVersions);
        updateConversation(conversationId, (conv) => ({
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: conv.messages.map((m) => (m.id === assistantId ? harnessMsg : m)),
        }));
        persistSqlMessage(conversationId, harnessMsg);
        queueCanAdvance = mayAdvanceQueue(harnessMsg, controller.signal.aborted);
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
        const priorAssistantMsgs = messages.filter((m) => m.role === 'assistant' && !m.failed && m.id !== assistantId && m.content.trim());
        const lastAssistantMsg = priorAssistantMsgs.at(-1) || null;
        const isFirstTurnInConv = priorAssistantMsgs.length === 0;
        const switchedModel = Boolean(lastAssistantMsg && lastAssistantMsg.modelName && lastAssistantMsg.modelName !== selectedModel.displayName);

        const historyLines = trimmedHistory.slice(-10).map((item) => {
          const roleLabel = item.role === 'user' ? (isEn ? 'User' : '用户') : (isEn ? 'Assistant' : '助手');
          const textContent = typeof item.content === 'string'
            ? item.content
            : Array.isArray(item.content)
              ? item.content.map((part: { type?: string; text?: string }) => (part.type === 'text' ? String(part.text || '') : '')).filter(Boolean).join('\n')
              : '';
          return `${roleLabel}: ${textContent.trim()}`;
        }).filter(Boolean);

        // Always include study summary on bootstrap/model-switch if available, even if manual toggle wasn't clicked
        const relayStudyPart = summaryPart || (studyCtx?.promptSnippet
          ? (isEn
              ? `\n\n[Today's JackYun Study Context]\n${studyCtx.promptSnippet}`
              : `\n\n[今日 JackYun 学习概况]\n${studyCtx.promptSnippet}`)
          : '');
        const relaySystemBlock = `${systemPrompt}${helpKnowledgePart}${runtimeContextNote}${deepResearchPart}${canvasPart}${memoryPart}${ragPart}${pickedPart}${relayStudyPart}`.trim();
        const relayExtraDelta = `${deepResearchPart}${canvasPart}${ragPart}${pickedPart}`.trim();

        const relayPromptParts: string[] = [];
        if (isFirstTurnInConv || switchedModel) {
          const switchNote = switchedModel
            ? (isEn
                ? `\n\n[Model Switch Notice: The user just switched from "${lastAssistantMsg?.modelName}" to "${selectedModel.displayName}". Read the conversation history below and continue seamlessly without losing context.]`
                : `\n\n[模型切换提示：用户刚刚从「${lastAssistantMsg?.modelName}」切换到了当前模型「${selectedModel.displayName}」。请先阅读下方历史对话，无缝衔接继续回答，不要遗忘前文。]`)
            : '';
          relayPromptParts.push(
            isEn
              ? `[System Instructions & Context]\n${relaySystemBlock}${switchNote}`
              : `[系统指令与必要上下文]\n${relaySystemBlock}${switchNote}`
          );
        } else {
          // Same web model continuing: still pass compact runtime context + any newly attached materials/RAG/modes
          const compactHeader = `${runtimeContextNote.trim()}${relayExtraDelta ? `\n\n${relayExtraDelta}` : ''}`.trim();
          if (compactHeader) {
            relayPromptParts.push(compactHeader);
          }
        }

        const existingCompanionConv = branch ?? conversations.find((c) => c.id === conversationId);
        const boundCompanionUrl =
          existingCompanionConv?.settings?.companionProvider === providerId
            ? String(existingCompanionConv?.settings?.companionUrl || '').trim()
            : '';

        if (!boundCompanionUrl && historyLines.length > 1) {
          relayPromptParts.push(
            isEn
              ? `[Conversation History]\n${historyLines.slice(0, -1).join('\n\n')}`
              : `[历史对话上下文]\n${historyLines.slice(0, -1).join('\n\n')}`
          );
        }

        const finalUserText = historyLines.length > 0
          ? historyLines[historyLines.length - 1].replace(/^(User|用户):\s*/, '')
          : latestUserQuery;
        relayPromptParts.push(
          relayPromptParts.length > 0
            ? (isEn ? `[Current User Message]\n${finalUserText}` : `[用户当前消息]\n${finalUserText}`)
            : finalUserText
        );
        const relayPrompt = relayPromptParts.join('\n\n').trim();

        const activeSubModel = String(companionSubModelByProvider[providerId] || '').trim();
        const relayDisplayTitle = activeSubModel ? `${selectedModel.displayName} · ${activeSubModel}` : selectedModel.displayName;
        persistSqlMessage(conversationId, latestStreamed);
        setStatus(isEn ? `Dispatching to ${relayDisplayTitle}…` : `正在通过 Companion 插件派发到 ${relayDisplayTitle}…`);

        const reqRes = await fetch('/__desktop/v1/companion/web-ai/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: providerId,
            prompt: relayPrompt,
            conversationMode: boundCompanionUrl ? 'selected' : 'new',
            ...(boundCompanionUrl ? { conversationUrl: boundCompanionUrl } : {}),
            ...(activeSubModel ? { model: activeSubModel } : {}),
            thinkingEffort,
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
            }, 350);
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
          // Live incremental streaming while Companion is receiving tokens from ChatGPT/DeepSeek/Gemini
          if (job.stage === 'receiving' && typeof job.reply === 'string' && job.reply.length > 0) {
            const liveSplit = splitThinkTags(job.reply, '');
            updateConversation(conversationId, (conv) => ({
              ...conv,
              messages: conv.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: liveSplit.content,
                      reasoning: liveSplit.reasoning,
                      status: 'streaming',
                      modelName: relayDisplayTitle,
                    }
                  : m,
              ),
            }));
          }
          if (job.stage === 'complete') {
            const replyText = String(job.reply || '').trim();
            const completedMsg = finishAnswer({
              ...latestStreamed,
              id: assistantId,
              role: 'assistant',
              content: replyText || (isEn ? '(Empty reply returned from browser tab)' : '（网页端返回了空回复）'),
              failed: false,
              status: 'complete',
              modelName: relayDisplayTitle,
              ...(retrievedRagCitations ? { ragCitations: retrievedRagCitations } : {}),
              elapsedMs: Math.round(performance.now() - startedAt),
            }, previousVersions);
            const returnedCompanionUrl = typeof job.conversationUrl === 'string' && job.conversationUrl.trim() ? job.conversationUrl.trim() : boundCompanionUrl;
            const nextConvSettings: ConversationSettings = {
              ...(existingCompanionConv?.settings || {}),
              ...(returnedCompanionUrl ? { companionUrl: returnedCompanionUrl, companionProvider: providerId } : {}),
            };
            updateConversation(conversationId, (conv) => ({
              ...conv,
              modelKey: selectedModel.key,
              settings: { ...(conv.settings || {}), ...nextConvSettings },
              updatedAt: new Date().toISOString(),
              messages: conv.messages.map((m) => (m.id === assistantId ? { ...m, ...completedMsg } : m)),
            }));
            persistSqlConversation({
              id: conversationId,
              title: existingCompanionConv?.title || '新对话',
              modelKey: selectedModel.key,
              pinned: existingCompanionConv?.pinned,
              archived: existingCompanionConv?.archived,
              settings: nextConvSettings,
              updatedAt: new Date().toISOString(),
            });
            persistSqlMessage(conversationId, completedMsg);
            queueCanAdvance = mayAdvanceQueue({ content: replyText }, controller.signal.aborted);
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
            finishReason: result.finishReason,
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
      const completedMsg = finishAnswer({ ...latestStreamed, status: 'complete', failed: false }, previousVersions);
      updateConversation(conversationId, (conv) => ({
        ...conv,
        updatedAt: new Date().toISOString(),
        messages: conv.messages.map((m) => m.id === assistantId ? completedMsg : m),
      }));
      persistSqlMessage(conversationId, completedMsg);
      queueCanAdvance = mayAdvanceQueue(completedMsg, controller.signal.aborted);
      if (canvasMode && completedMsg.content && completedMsg.content.trim().length > 120) {
        setCanvasDoc(extractCanvasFromMessage(completedMsg.content, active?.title || 'AI 画布'));
      }
      if (messages.length <= 2 && latestUserQuery && completedMsg.content?.trim()) {
        void generateSmartTitle(conversationId, latestUserQuery, completedMsg.content);
      }
      setStatus('');
    } catch (err) {
      queueCanAdvance = false;
      const isAbort = !repetitionStopped && err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        const hasPartial = Boolean(latestStreamed.content?.trim() || latestStreamed.reasoning?.trim());
        const stoppedMsg = finishAnswer({
          ...latestStreamed, status: 'stopped', failed: !hasPartial,
          content: hasPartial ? latestStreamed.content : (isEn ? 'Generation stopped.' : '已手动停止生成。'),
        }, previousVersions);
        updateConversation(conversationId, (conv) => ({
          ...conv,
          messages: conv.messages.map((m) => m.id === assistantId ? stoppedMsg : m),
        }));
        persistSqlMessage(conversationId, stoppedMsg);
      } else {
        const msg = repetitionStopped ? (isEn ? 'Repeated output detected. Generation was stopped and the partial response was saved; retry or choose another model.' : '检测到模型持续重复内容，已停止生成；已保留现有内容，可以调整问题或切换模型后重试。') : err instanceof Error ? err.message : 'AI 请求失败，请重试。';
        const hasPartial = Boolean(latestStreamed.content?.trim() || latestStreamed.reasoning?.trim());
        const errMsg = finishAnswer(hasPartial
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
            }, previousVersions);
        updateConversation(conversationId, (conv) => ({
          ...conv,
          messages: conv.messages.map((m) => (m.id === assistantId ? errMsg : m)),
        }));
        persistSqlMessage(conversationId, errMsg);
        if (!hasPartial && originalDraft && composerOwnerRef.current === conversationId) {
          const currentDraft = draftsRef.current[conversationId];
          if (!currentDraft?.text && !currentDraft?.attachments.length) {
            setInput(originalDraft.text);
            setAttachments(originalDraft.attachments);
          }
        }
      }
      setStatus('');
    } finally {
      if (!queueCanAdvance || controller.signal.aborted) {
        dispatchSendQueue({ type: 'pause', conversationId });
      }
      abortRef.current = null;
      setLoading(false);
    }
  }

  handleSendRef.current = handleSend;
  function handleSend(overridePrompt?: string, queued?: PendingSend) {
    const rawText = (queued?.text ?? overridePrompt ?? input).trim();
    const files = queued?.attachments ?? attachments;
    if ((!rawText && files.length === 0) || !active || !selectedModel || (!queued && parsingFiles)) return;
    if (queued && (loading || abortRef.current || queued.conversationId !== active.id || queued.route !== queueRoute)) return;
    const payloadBytes = queued ? files.reduce((sum, a) => sum + estimateAttachmentBytes(a), 0) : totalAttachmentPayloadBytes;
    if (payloadBytes > MAX_TOTAL_PAYLOAD_BYTES) {
      if (queued) dispatchSendQueue({ type: 'pause', conversationId: active.id });
      setVisionNotice(
        isEn
          ? `Attachments total ${formatBytesMB(payloadBytes)}, exceeding the ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)} request limit. Remove one or more files before sending.`
          : `当前附件编码总大小 ${formatBytesMB(payloadBytes)}，已超过 ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)} 请求上限，请先移除部分附件后再发送。`,
      );
      return;
    }
    const textAttachments = files.filter((a) => a.kind !== 'image');
    const imageAttachments = files.filter((a) => a.kind === 'image' && a.dataUrl);
    if (imageAttachments.length > 0 && selectedModel.visionCapability === 'no') {
      if (queued) dispatchSendQueue({ type: 'pause', conversationId: active.id });
      setVisionNotice(
        isEn
          ? `Model "${selectedModel.displayName}" does not support vision. Remove images or switch models.`
          : `当前模型「${selectedModel.displayName}」不支持识图，请先移除图片或切换支持视觉的模型。`,
      );
      return;
    }
    if (!queued && (loading || abortRef.current || queueHead || approvingToolKey)) {
      dispatchSendQueue({ type: 'append', item: {
        id: makeId(), conversationId: active.id, text: rawText, attachments: [...files],
        route: queueRoute, paused: Boolean(queuePaused || approvingToolKey || abortRef.current?.signal.aborted),
      } });
      setInput('');
      setAttachments([]);
      return;
    }
    if (queued) dispatchSendQueue({ type: 'remove', id: queued.id });
    const userMsg: Message = {
      id: makeId(),
      role: 'user',
      content: rawText,
      attachments: textAttachments.map((a) => ({ name: a.name, size: a.size, content: a.content })),
      images: imageAttachments.map((a) => ({ name: a.name, dataUrl: a.dataUrl || '' })),
    };
    const assistantMsg: Message = { id: makeId(), role: 'assistant', content: '' };
    const history = [...active.messages, userMsg];
    const nextTitle = active.messages.length ? active.title : (rawText || files[0]?.name || '新对话').slice(0, 28);
    const nowIso = new Date().toISOString();
    updateConversation(active.id, (c) => ({
      ...c,
      title: nextTitle,
      modelKey: selectedModel.key,
      settings: { ...c.settings, historyTurns },
      messages: [...history, assistantMsg],
      updatedAt: nowIso,
    }));
    persistSqlConversation({ id: active.id, title: nextTitle, pinned: active.pinned, updatedAt: nowIso });
    persistSqlMessage(active.id, userMsg);
    const sentDraft = queued ? undefined : { text: rawText, attachments: [...files] };
    userScrolledUpRef.current = false;
    if (!queued) {
      setInput('');
      setAttachments([]);
    }
    void runChat(history, active.id, assistantMsg.id, [], sentDraft);
  }

  function openBranch(history: Message[]): Conversation {
    const forked = branchFrom({
      ...active,
      modelKey: selectedKey || active.modelKey,
      settings: { systemPrompt, temperature, maxTokens, enableThinking, thinkingEffort, historyTurns },
    }, history, makeId, isEn);
    setConversations((list) => [forked, ...list]);
    const projectId = convProjectMap[active.id] || activeProjectId;
    if (projectId && !forked.id.startsWith('temp-')) {
      setConvProjectMap((prev) => {
        const updated = { ...prev, [forked.id]: projectId };
        saveConvProjectMap(updated);
        return updated;
      });
    }
    switchConversation(forked.id, true, forked);
    setEditingMsgId(null);
    persistSqlConversation({ id: forked.id, title: forked.title, modelKey: forked.modelKey, settings: forked.settings, updatedAt: forked.updatedAt });
    for (const message of forked.messages) persistSqlMessage(forked.id, message);
    return forked;
  }

  function generateOnBranch(history: Message[], previous: MessageVersion[] = []) {
    const forked = openBranch(history);
    const reply: Message = { id: makeId(), role: 'assistant', content: '', status: 'streaming' };
    updateConversation(forked.id, (c) => ({ ...c, messages: [...c.messages, reply] }));
    void runChat(forked.messages, forked.id, reply.id, previous, undefined, forked);
  }

  function handleRegenerateFrom(assistantMsgId: string) {
    if (!active || loading || !selectedModel) return;
    const idx = active.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx < 1) return;
    const archivedVersions = answerVersions(active.messages[idx]);
    const history = active.messages.slice(0, idx);
    if (idx < active.messages.length - 1 || selectedModel.kind === 'companion') {
      generateOnBranch(history, archivedVersions);
      return;
    }
    // Only the final reply can safely reuse its SQLite row.
    const resetAssistant: Message = { id: assistantMsgId, role: 'assistant', content: '', status: 'streaming' };
    updateConversation(active.id, (c) => ({ ...c, messages: [...history, resetAssistant] }));
    void runChat(history, active.id, assistantMsgId, archivedVersions);
  }

  function forkConversationFromMessage(msgId: string) {
    if (!active || loading) return;
    const idx = active.messages.findIndex((m) => m.id === msgId);
    if (idx >= 0) openBranch(active.messages.slice(0, idx + 1));
  }

  function handleSwitchMessageVersion(msgId: string, delta: number) {
    if (!active || loading) return;
    const idx = active.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const current = active.messages[idx];
    const picked = selectAnswer(current, delta);
    if (picked === current) return;
    if (idx < active.messages.length - 1 || active.settings?.companionUrl) {
      openBranch([...active.messages.slice(0, idx), picked]);
      return;
    }
    persistSqlMessage(active.id, picked);
    updateConversation(active.id, (c) => ({
      ...c, messages: c.messages.map((m) => m.id === msgId ? picked : m),
    }));
  }

  function handleContinueFrom(assistantMsgId: string) {
    if (!active || loading || !selectedModel) return;
    const idx = active.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx < 1 || active.messages[idx].failed) return;
    const continueUser: Message = {
      id: makeId(), role: 'user',
      content: isEn ? 'Continue the unfinished answer without repeating any earlier text.' : '请紧接上一条未完成的回答继续写完，不要重复已输出的部分。',
    };
    const history = [...active.messages.slice(0, idx + 1), continueUser];
    if (idx < active.messages.length - 1) {
      generateOnBranch(history);
      return;
    }
    const nextAssistant: Message = { id: makeId(), role: 'assistant', content: '', status: 'streaming' };
    updateConversation(active.id, (c) => ({ ...c, messages: [...history, nextAssistant] }));
    persistSqlMessage(active.id, continueUser);
    void runChat(history, active.id, nextAssistant.id);
  }

  function handleSaveEditedUserMsg(msgId: string) {
    if (!active || loading || !selectedModel || !editingText.trim()) return;
    const idx = active.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;
    const updatedUser: Message = { ...active.messages[idx], content: editingText.trim() };
    generateOnBranch([...active.messages.slice(0, idx), updatedUser]);
    setEditingText('');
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

  function toggleTemporaryChat() {
    createNewChat(!tempChatMode);
  }

  function createNewChat(temporary = tempChatMode) {
    const activeKey = selectedModel?.key || selectedKey || '';
    const next = { ...createConversation(), modelKey: activeKey, settings: { historyTurns } };
    if (temporary) next.id = 'temp-' + next.id;
    setConversations((list) => [next, ...list]);
    if (activeProjectId && !temporary) {
      setConvProjectMap((prev) => {
        const updated = { ...prev, [next.id]: activeProjectId };
        saveConvProjectMap(updated);
        return updated;
      });
    }
    setInChatSearch('');
    setInChatSearchOpen(false);
    userScrolledUpRef.current = false;
    setActiveId(next.id);
    setInput('');
    setAttachments([]);
    if (selectedModel?.kind === 'companion' && selectedModel.companionProvider) {
      syncCompanionTab(selectedModel.companionProvider, 'new');
    }
  }

  function switchConversation(nextId: string, skipModelSwitch = false, loaded?: Conversation) {
    if (activeId) {
      draftsRef.current[activeId] = { text: input, attachments };
      const curSettings: ConversationSettings = { systemPrompt, temperature, maxTokens, enableThinking, thinkingEffort, historyTurns };
      updateConversation(activeId, (c) => ({
        ...c,
        modelKey: selectedKey || c.modelKey,
        settings: { ...(c.settings || {}), ...curSettings },
      }));
    }
    setInChatSearch('');
    setInChatSearchOpen(false);
    userScrolledUpRef.current = false;
    setActiveId(nextId);
    const nextDraft = draftsRef.current[nextId];
    setInput(nextDraft?.text || '');
    setAttachments(Array.isArray(nextDraft?.attachments) ? nextDraft.attachments : []);
    setAttachmentReport([]);
    const target = loaded ?? conversations.find((c) => c.id === nextId);
    if (target?.settings) {
      if (typeof target.settings.systemPrompt === 'string') setSystemPrompt(target.settings.systemPrompt);
      if (typeof target.settings.temperature === 'number') setTemperature(target.settings.temperature);
      if (typeof target.settings.maxTokens === 'number') setMaxTokens(target.settings.maxTokens);
      if (target.settings.thinkingEffort) {
        setThinkingEffort(target.settings.thinkingEffort);
      } else if (typeof target.settings.enableThinking === 'boolean') {
        setThinkingEffort(target.settings.enableThinking ? 'medium' : 'off');
      }
    }
    setHistoryTurns(target?.settings?.historyTurns ?? 16);
    if (!skipModelSwitch && target?.modelKey && modelOptions.some((m) => m.key === target.modelKey)) {
      setSelectedKey(target.modelKey);
    }
    // Bidirectional Companion tab sync: open the bound historical web thread (or new chat if empty)
    if (target?.settings?.companionUrl && target.settings?.companionProvider) {
      syncCompanionTab(target.settings.companionProvider, 'open', target.settings.companionUrl);
    } else if (target?.modelKey?.startsWith('companion::') && target.messages.length === 0) {
      syncCompanionTab(target.modelKey.slice('companion::'.length), 'new');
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
    dispatchSendQueue({ type: 'discard', conversationId: id });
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
    if (imgItem) {
      const visionCap: VisionCapability = selectedModel?.visionCapability || 'unknown';
      if (visionCap === 'no') {
        e.preventDefault();
        setVisionNotice(
          isEn
            ? `Model "${selectedModel?.displayName || ''}" is text-only. Switch to a [Vision] model or use OCR.`
            : `当前模型「${selectedModel?.displayName || '未选择'}」不支持直接识图。请切换到带 [视觉] 标记的模型。`,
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
      return;
    }
    // Fold long pasted text (> 1500 chars) into a sleek text attachment card (Chatbox / DeepSeek UX)
    const pastedText = e.clipboardData?.getData('text/plain') || '';
    if (pastedText.length > 1500) {
      e.preventDefault();
      const byteSize = new TextEncoder().encode(pastedText).length;
      const cardName = isEn
        ? `Pasted text (${(byteSize / 1024).toFixed(1)} KB).txt`
        : `粘贴的长文本 (${(byteSize / 1024).toFixed(1)} KB).txt`;
      setAttachments((prev) => [
        ...prev,
        {
          id: makeId(),
          name: cardName,
          size: byteSize,
          kind: 'text',
          content: pastedText.slice(0, 48_000),
          truncated: pastedText.length > 48_000,
          originalChars: pastedText.length,
          includedChars: Math.min(pastedText.length, 48_000),
        },
      ]);
    }
  }

  function insertContextDivider() {
    if (!active || loading) return;
    if (active.messages.length === 0 || active.messages[active.messages.length - 1]?.isContextDivider) return;
    const dividerMsg: Message = {
      id: makeId(),
      role: 'assistant',
      content: '',
      isContextDivider: true,
      createdAt: new Date().toISOString(),
    };
    persistSqlMessage(active.id, dividerMsg);
    updateConversation(active.id, (c) => ({
      ...c,
      messages: [...c.messages, dividerMsg],
      updatedAt: new Date().toISOString(),
    }));
  }

  function removeContextDivider(msgId: string) {
    if (!active || loading) return;
    if (!tempChatMode) enqueueSqlWrite(async () => {
      const res = await fetch('/__desktop/v1/ai-chats', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove-divider', conversationId: active.id, messageId: msgId }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
    });
    updateConversation(active.id, (c) => ({
      ...c,
      messages: c.messages.filter((m) => m.id !== msgId),
    }));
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
    handleSend,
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
    handleSend,
  };

  const sidebarConversationsNode = useMemo(() => (
    groupedConversations.map((group) => (
      <div key={group.label} className="space-y-0.5">
        <div className="px-2.5 pb-1 pt-2.5 text-[10.5px] font-medium tracking-wide text-white/35">
          {isEn
            ? (group.label === '置顶会话' ? 'Pinned' : group.label === '今天' ? 'Today' : group.label === '昨天' ? 'Yesterday' : 'Recents')
            : group.label}
        </div>
        {group.items.map((c) => {
          const isAct = c.id === active?.id;
          return (
            <div
              key={c.id}
              onClick={() => uiActionsRef.current.switchConversation(c.id)}
              onDoubleClick={() => {
                setRenamingId(c.id);
                setRenameText(c.title);
              }}
              className={`group flex h-9 cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] transition-all ${
                isAct
                  ? 'bg-white/[0.14] font-medium text-white shadow-sm ring-1 ring-white/12'
                  : 'text-white/65 hover:bg-white/[0.07] hover:text-white'
              }`}
            >
              {c.pinned ? (
                <span className="material-icons-round shrink-0 text-[13px] text-amber-400">push_pin</span>
              ) : (
                <ModelBrandIcon name={formatModelKeyShort(c.modelKey) || selectedModel?.displayName} size="xs" />
              )}
              {renamingId === c.id ? (
                <input
                  autoFocus
                  data-no-focus-ring="true"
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
                  className="min-w-0 flex-1 rounded-md bg-black/40 px-1.5 py-0.5 text-[13px] text-white outline-none ring-1 ring-white/25"
                />
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  {c.settings?.companionUrl && (
                    <span title={isEn ? 'Synced with Web Companion thread' : '已与网页端对话 1:1 绑定'} className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/80" />
                  )}
                </span>
              )}
              <div className="hidden shrink-0 items-center gap-0.5 text-white/50 group-hover:flex">
                <button
                  type="button"
                  title={c.pinned ? '取消置顶' : '置顶'}
                  onClick={(e) => {
                    e.stopPropagation();
                    const nextPinned = !c.pinned;
                    uiActionsRef.current.updateConversation(c.id, (x) => ({ ...x, pinned: nextPinned }));
                    uiActionsRef.current.persistSqlConversation({ id: c.id, title: c.title, pinned: nextPinned, updatedAt: c.updatedAt });
                  }}
                  className="rounded-md p-1 hover:bg-white/10 hover:text-white"
                >
                  <span className="material-icons-round text-[13px]">push_pin</span>
                </button>
                <button
                  type="button"
                  title="重命名"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenamingId(c.id);
                    setRenameText(c.title);
                  }}
                  className="rounded-md p-1 hover:bg-white/10 hover:text-white"
                >
                  <span className="material-icons-round text-[13px]">edit</span>
                </button>
                <button
                  type="button"
                  title="删除"
                  onClick={(e) => {
                    e.stopPropagation();
                    uiActionsRef.current.deleteChat(c.id);
                  }}
                  className="rounded-md p-1 hover:bg-rose-500/20 hover:text-rose-300"
                >
                  <span className="material-icons-round text-[13px]">delete</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    ))
  ), [groupedConversations, isEn, active?.id, renamingId, renameText]);

  function jumpToChat(target: Conversation, messageId: string | null) {
    setInChatSearch('');
    setInChatSearchOpen(false);
    if (!conversations.some(c => c.id === target.id)) {
      setConversations(list => [target, ...list.filter(c => c.id !== target.id)]);
    }
    if (target.id !== activeId) switchConversation(target.id, false, target);
    if (window.innerWidth < 768) setSidebarOpen(false);
    userScrolledUpRef.current = Boolean(messageId);
  }

  function insertDraft(text: string) {
    setInput(prev => prev.trim() ? prev + '\n\n' + text : text);
    requestAnimationFrame(() => {
      const field = composerTextareaRef.current;
      field?.focus();
      if (field) field.setSelectionRange(field.value.length, field.value.length);
    });
  }

  const chatMessagesNode = useMemo(() => {
    if (!active?.messages.length) return null;
    const q = inChatSearch.trim().toLowerCase();
    const filtered = q
      ? active.messages.filter((m) => (m.content || '').toLowerCase().includes(q) || (m.reasoning || '').toLowerCase().includes(q))
      : active.messages;
    const previousQuestion = new Map<string, string>();
    let question = '';
    for (const msg of active.messages) {
      if (msg.isContextDivider) question = '';
      else if (msg.role === 'user') question = stripLegacyAttachmentDump(msg.content);
      else previousQuestion.set(msg.id, question);
    }
    return filtered.map((m) => {
      if (m.isContextDivider) {
        return (
          <div key={m.id} className="my-4 flex items-center gap-3 select-none">
            <div className="h-px flex-1 bg-gradient-to-r from-transparent via-indigo-400/35 to-transparent" />
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--foreground)]/[0.06] px-3 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
              <span>{isEn ? 'Context Cleared · Above messages not sent to AI' : '上下文已重置 · 以上记录保留可翻看，不再发给 AI'}</span>
              <button
                type="button"
                onClick={() => removeContextDivider(m.id)}
                title={isEn ? 'Remove divider' : '撤销分割线'}
                className="ml-0.5 rounded-full px-1 text-[10px] hover:bg-[var(--foreground)]/[0.1] hover:text-[var(--foreground)]"
              >
                ×
              </button>
            </span>
            <div className="h-px flex-1 bg-gradient-to-r from-transparent via-indigo-400/35 to-transparent" />
          </div>
        );
      }
      const saved = collection.isSaved(active.id, m.id);
      const bookmark = !tempChatMode && m.status !== 'streaming' && m.content.trim() && (
        <button type="button" onClick={() => collection.toggle(active, m)} aria-pressed={saved}
          title={saved ? (isEn ? 'Remove bookmark' : '取消收藏') : (isEn ? 'Save message' : '收藏消息')}
          className={'inline-flex h-7 items-center rounded-lg px-1 hover:bg-white/10 ' + (saved ? 'text-amber-400' : '')}>
          <span className="material-icons-round text-[16px]">{saved ? 'bookmark' : 'bookmark_border'}</span>
        </button>
      );
      const cleanUserText = m.role === 'user' ? stripLegacyAttachmentDump(m.content) : '';
      return (
        <div key={m.id} data-history-message={m.id} className={`jy-msg-in ${m.role === 'user' ? 'group flex flex-col items-end gap-1' : 'group flex gap-3'}`}>
          {m.role === 'user' ? (
            <div className="group flex max-w-[86%] flex-col items-end gap-1">
              {editingMsgId === m.id ? (
                <div className="w-full min-w-[320px] space-y-2 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-3">
                  <textarea
                    rows={3}
                    autoFocus
                    value={editingText}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEditingMsgId(null);
                      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        e.stopPropagation();
                        uiActionsRef.current.handleSaveEditedUserMsg(m.id);
                      }
                    }}
                    onChange={(e) => setEditingText(e.target.value)}
                    className="w-full resize-none rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2 text-xs text-[var(--foreground)] outline-none"
                  />
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    {isEn ? 'The original conversation stays intact. ⌘/Ctrl + Enter to send.' : '原对话和后续消息会保留。⌘/Ctrl + Enter 发送。'}
                  </p>
                  <div className="flex justify-end gap-1.5">
                    <button type="button" onClick={() => setEditingMsgId(null)} className="rounded-lg px-2.5 py-1 text-xs text-[var(--muted-foreground)]">
                      {isEn ? 'Cancel' : '取消'}
                    </button>
                    <button type="button" disabled={loading || !editingText.trim() || !selectedModel} onClick={() => uiActionsRef.current.handleSaveEditedUserMsg(m.id)} className="rounded-full bg-[var(--foreground)] px-3.5 py-1 text-xs font-semibold text-[var(--background)] shadow-sm disabled:opacity-40">
                      {isEn ? 'Send in new branch' : '在新分支发送'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-end gap-2">
                  {m.images && m.images.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-2">
                      {m.images.map((img, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setLightboxImage({ name: img.name, dataUrl: img.dataUrl })}
                          title={isEn ? 'Click to zoom' : '点击查看大图'}
                          className="group/img relative overflow-hidden rounded-2xl border border-[var(--card-border)] shadow-sm transition-transform hover:scale-[1.02]"
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.name}
                            className="h-28 w-28 object-cover"
                          />
                        </button>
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
                    <div className="rounded-[22px] bg-white/[0.11] px-4 py-2.5 text-sm leading-6 text-white backdrop-blur-xl ring-1 ring-white/10 whitespace-pre-wrap">
                      {cleanUserText}
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2 sm:opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 text-[11px] text-[var(--muted-foreground)]">
                {bookmark}
                <button type="button" onClick={() => uiActionsRef.current.copyMessage(m)} className="hover:text-[var(--foreground)]">
                  {copiedId === m.id ? (isEn ? 'Copied ✓' : '已复制 ✓') : (isEn ? 'Copy' : '复制')}
                </button>
                <button
                  type="button"
                  disabled={loading}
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
              <div className="mt-0.5 shrink-0">
                <ModelBrandIcon name={m.modelName || selectedModel?.displayName} providerName={selectedModel?.providerName} size="md" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
                  <span className="font-semibold text-white">{formatCleanModelName(m.modelName || selectedModel?.displayName)}</span>
                  {m.elapsedMs ? <span>· {(m.elapsedMs / 1000).toFixed(1)}s</span> : null}
                  {m.charsPerSec ? <span>· {m.charsPerSec} tok/s</span> : null}
                </div>
                <WebSourcesBar toolTrace={m.toolTrace} isEn={isEn} />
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
                      const resObj = (t.output?.result && typeof t.output.result === 'object') ? (t.output.result as Record<string, unknown>) : null;
                      // Codex-style Red/Green Unified Diff Card with Checkpoint Rollback
                      if ((t.call.name === 'edit_workspace_file' || t.call.name === 'write_workspace_file') && resObj && typeof resObj.diffText === 'string') {
                        const cpId = typeof resObj.checkpointId === 'string' ? resObj.checkpointId : '';
                        const filePathLabel = String(resObj.path || t.call.args?.filePath || '');
                        const addedN = Number(resObj.addedLines || 0);
                        const removedN = Number(resObj.removedLines || 0);
                        const diffLines = String(resObj.diffText).split('\n').slice(0, 60);
                        return (
                          <div key={idx} className="overflow-hidden rounded-2xl bg-black/35 text-xs ring-1 ring-white/[0.09]">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.03] px-3 py-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="rounded-md bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-300">DIFF</span>
                                <span className="truncate font-mono text-[11.5px] font-semibold text-[var(--foreground)]">{filePathLabel}</span>
                                <span className="font-mono text-[10.5px] text-emerald-400">+{addedN}</span>
                                <span className="font-mono text-[10.5px] text-rose-400">-{removedN}</span>
                              </div>
                              {cpId && (
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    const btn = e.currentTarget;
                                    btn.disabled = true;
                                    btn.textContent = isEn ? 'Rolling back…' : '回滚中…';
                                    try {
                                      const r = await fetch('/__desktop/v1/harness', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ action: 'rollback-checkpoint', checkpointId: cpId }),
                                      });
                                      btn.textContent = r.ok ? (isEn ? 'Rolled back ✓' : '已回滚 ✓') : (isEn ? 'Rollback failed' : '回滚失败');
                                    } catch {
                                      btn.textContent = isEn ? 'Rollback failed' : '回滚失败';
                                    }
                                  }}
                                  className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-60"
                                >
                                  {isEn ? 'Rollback' : '回滚此修改'}
                                </button>
                              )}
                            </div>
                            <pre className="max-h-56 overflow-auto p-2.5 font-mono text-[11px] leading-5">
                              {diffLines.map((line, li) => (
                                <div
                                  key={li}
                                  className={
                                    line.startsWith('+') && !line.startsWith('+++')
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : line.startsWith('-') && !line.startsWith('---')
                                        ? 'bg-rose-500/15 text-rose-300'
                                        : line.startsWith('@@')
                                          ? 'text-sky-400/80'
                                          : 'text-white/60'
                                  }
                                >
                                  {line}
                                </div>
                              ))}
                            </pre>
                          </div>
                        );
                      }
                      // Codex-style Controlled Terminal Execution Card
                      if (t.call.name === 'run_workspace_command' && resObj) {
                        const exitCode = Number(resObj.exitCode ?? 0);
                        const stdout = String(resObj.stdout || '');
                        const stderr = String(resObj.stderr || '');
                        return (
                          <div key={idx} className="overflow-hidden rounded-2xl bg-[#0a0c12] text-xs ring-1 ring-white/[0.09]">
                            <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.03] px-3 py-1.5 font-mono text-[11px]">
                              <span className="truncate text-white/90">$ {String(resObj.command || t.call.args?.command || '')}</span>
                              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${exitCode === 0 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}`}>
                                exit {exitCode}
                              </span>
                            </div>
                            {(stdout || stderr) && (
                              <pre className="max-h-48 overflow-auto whitespace-pre-wrap p-2.5 font-mono text-[11px] leading-5 text-white/75">
                                {stdout}
                                {stderr ? `\n${stderr}` : ''}
                              </pre>
                            )}
                          </div>
                        );
                      }
                      const toolMeta = humanizeToolName(t.call.name, isEn ? 'en' : 'zh');
                      return (
                        <details
                          key={idx}
                          className={`rounded-xl px-3 py-2 text-xs ${
                            isRejected
                              ? 'bg-[var(--foreground)]/[0.04]'
                              : isError
                                ? 'bg-rose-500/[0.09]'
                                : 'bg-emerald-500/[0.08]'
                          }`}
                        >
                          <summary className={`flex cursor-pointer items-center gap-1.5 font-medium ${isRejected ? 'text-[var(--muted-foreground)]' : isError ? 'text-rose-400' : 'text-emerald-400'}`}>
                            <span aria-hidden="true" className="material-icons-round text-[14px]">{toolMeta.icon}</span>
                            <span>
                              {isRejected
                                ? (isEn ? `Cancelled · ${toolMeta.label}` : `已取消 · ${toolMeta.label}`)
                                : isError
                                  ? (isEn ? `Failed · ${toolMeta.label}` : `执行失败 · ${toolMeta.label}`)
                                  : (isEn ? `${toolMeta.label}${t.output?.durationMs !== undefined ? ` · ${t.output.durationMs}ms` : ''}` : `已完成 · ${toolMeta.label}${t.output?.durationMs !== undefined ? ` · ${t.output.durationMs}ms` : ''}`)}
                            </span>
                          </summary>
                          <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap rounded-lg bg-black/20 p-2 font-mono text-[11px] text-[var(--muted-foreground)]">
                            {JSON.stringify({ args: t.call.args, result: t.output?.result ?? t.output?.error ?? (isRejected ? 'cancelled_by_user' : null) }, null, 2)}
                          </pre>
                        </details>
                      );
                    })}
                  </div>
                )}
                {(m.status === 'interrupted' || m.status === 'stopped') && (
                  <div className="mb-2 space-y-1">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11px] text-amber-400">
                      <span>
                        {m.status === 'interrupted'
                          ? (isEn ? 'Generation interrupted (partial output preserved)' : '生成中断（已完整保留已生成内容）')
                          : (isEn ? 'Stopped by user (partial output preserved)' : '已手动停止生成（已保留当前内容）')}
                      </span>
                    </div>
                    {m.errorMessage && (
                      <div className="rounded-xl bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-400">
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
                  <div className={m.failed ? 'rounded-xl bg-rose-500/12 p-3 text-xs text-rose-400' : 'text-sm leading-7'}>
                    {m.failed ? m.content : <DesktopMarkdownRenderer content={m.content} streaming={m.status === 'streaming'} />}
                    {Array.isArray(m.ragCitations) && m.ragCitations.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
                        <span className="text-[10px] font-semibold text-emerald-400">
                          {isEn ? 'RAG Sources' : '知识库引用'}:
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
                {/* Minimalist ChatGPT / DeepSeek 5-Icon SVG Action Bar */}
                <div
                  className={`mt-2 flex flex-wrap items-center gap-1 text-[var(--muted-foreground)] transition-opacity duration-150 ${
                    active?.messages?.[active.messages.length - 1]?.id === m.id
                      ? 'opacity-100'
                      : 'sm:opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                  }`}
                >
                  {bookmark}
                  {m.content.trim() && !m.failed && m.status !== 'streaming' && (
                    <DesktopAiReplyTools content={m.content} title={active.title} previousQuestion={previousQuestion.get(m.id)} isEn={isEn} onDraft={insertDraft} />
                  )}
                  <button
                    type="button"
                    onClick={() => uiActionsRef.current.copyMessage(m)}
                    title={copiedId === m.id ? (isEn ? 'Copied' : '已复制') : (isEn ? 'Copy Markdown' : '复制 Markdown')}
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
                  >
                    {copiedId === m.id ? (
                      <svg className="h-3.5 w-3.5 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                    ) : (
                      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg>
                    )}
                    {copiedId === m.id && <span className="text-[10px] text-emerald-400">{isEn ? 'Copied' : '已复制'}</span>}
                  </button>
                  {!m.failed && m.content && (
                    <>
                      <button
                        type="button"
                        onClick={() => toggleReadAloud(m)}
                        title={speakingMsgId === m.id ? (isEn ? 'Stop reading' : '停止朗读') : (isEn ? 'Read aloud' : '朗读')}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] ${speakingMsgId === m.id ? 'text-emerald-400' : ''}`}
                      >
                        {speakingMsgId === m.id ? (
                          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                        ) : (
                          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" /></svg>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCanvasDoc(extractCanvasFromMessage(m.content, active?.title || 'AI 画布'))}
                        title={isEn ? 'Open in Canvas' : '在右侧画布中打开'}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-indigo-400"
                      >
                        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M15 3v18" /></svg>
                      </button>
                    </>
                  )}
                  {!m.failed && (m.status === 'stopped' || m.status === 'interrupted') && m.content && (
                    <button type="button" disabled={loading} onClick={() => uiActionsRef.current.handleContinueFrom(m.id)} className="rounded-lg bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-400 hover:bg-amber-500/25 disabled:opacity-40">
                      {isEn ? 'Continue' : '继续生成'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => uiActionsRef.current.handleRegenerateFrom(m.id)}
                    title={active.messages.at(-1)?.id !== m.id || selectedModel?.kind === 'companion' ? (isEn ? 'Regenerate in new branch' : '在新分支中重新生成') : (isEn ? 'Regenerate' : '重新生成')}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] disabled:opacity-40"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg>
                  </button>
                  {m.status !== 'streaming' && Array.isArray(m.versions) && m.versions.length > 1 && (
                    <span className="jy-tabular inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--foreground)]/[0.06] px-2 text-[11px] font-medium text-[var(--foreground)]">
                      <button type="button" disabled={loading} title={active.messages.at(-1)?.id !== m.id || active.settings?.companionUrl ? (isEn ? 'Open this version in a new branch' : '在新分支打开此版本') : undefined} onClick={() => uiActionsRef.current.handleSwitchMessageVersion(m.id, -1)} className="h-6 w-5 hover:text-indigo-400 disabled:opacity-40" aria-label={isEn ? 'Previous version' : '上一版'}>‹</button>
                      <span>{(typeof m.activeVersion === 'number' ? m.activeVersion : m.versions.length - 1) + 1}/{m.versions.length}</span>
                      <button type="button" disabled={loading} title={active.messages.at(-1)?.id !== m.id || active.settings?.companionUrl ? (isEn ? 'Open this version in a new branch' : '在新分支打开此版本') : undefined} onClick={() => uiActionsRef.current.handleSwitchMessageVersion(m.id, 1)} className="h-6 w-5 hover:text-indigo-400 disabled:opacity-40" aria-label={isEn ? 'Next version' : '下一版'}>›</button>
                    </span>
                  )}
                  {!m.failed && m.content && (
                    <details className="relative">
                      <summary
                        title={isEn ? 'More actions' : '更多操作（精简 / 通俗 / 交互图 / 分支 / 存 CUE / 存笔记）'}
                        className="inline-flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded-lg transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] [&::-webkit-details-marker]:hidden"
                      >
                        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                      </summary>
                      <div className="absolute bottom-8 left-0 z-30 w-44 space-y-0.5 rounded-2xl bg-[var(--card)]/95 p-1.5 text-[11.5px] text-[var(--foreground)] shadow-2xl ring-1 ring-white/[0.10] backdrop-blur-2xl">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); uiActionsRef.current.handleSend(isEn ? 'Condense the previous answer into crisp bullet points keeping only the core formulas and conclusions.' : '把上一条回答精简压缩，只保留最核心的结论、公式和要点。'); }}
                          className="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--foreground)]/[0.08] disabled:opacity-40"
                        >
                          {isEn ? 'Make shorter' : '更精简'}
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); uiActionsRef.current.handleSend(isEn ? 'Re-explain the previous answer more intuitively with a concrete everyday analogy and step-by-step intuition.' : '把上一条回答讲得更通俗直观一些，用生活类比和分步直觉重新解释。'); }}
                          className="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--foreground)]/[0.08] disabled:opacity-40"
                        >
                          {isEn ? 'Explain simpler' : '更通俗直观'}
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); uiActionsRef.current.handleSend(isEn ? 'Turn the concept in your previous answer into an inline interactive visualization (using a jackyun-viz or interactive block) or a clear mermaid flowchart.' : '把上一条回答里的核心概念转成一个可拖动参数的交互式可视化（jackyun-viz 或 interactive 代码块），如果更适合流程则画一张 mermaid 流程图。'); }}
                          className="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left text-indigo-400 hover:bg-indigo-500/12 disabled:opacity-40"
                        >
                          {isEn ? 'Turn into interactive visual' : '转为交互图 / 流程图'}
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); uiActionsRef.current.forkConversationFromMessage(m.id); }}
                          className="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--foreground)]/[0.08] disabled:opacity-40"
                        >
                          {isEn ? 'Branch from here' : '从此处创建新分支'}
                        </button>
                        <div className="my-1 border-t border-white/[0.07]" />
                        <button
                          type="button"
                          onClick={(e) => {
                            (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                            setSaveDraft({
                              kind: 'cue',
                              title: active?.title || (isEn ? 'AI Study Card' : 'AI 生成复习卡'),
                              subject: selectedStudyItems.find((s) => s.subject)?.subject || (isEn ? 'General' : '未分类'),
                              content: m.content,
                              sourceRef: selectedStudyItems.map((s) => s.title).join(', ') || `${isEn ? 'Chat' : '会话'}：${active?.title || ''}`,
                            });
                          }}
                          className="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left font-medium text-emerald-400 hover:bg-emerald-500/12"
                        >
                          {isEn ? 'Save as CUE Card' : '预览并存为 CUE 卡'}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                            setSaveDraft({
                              kind: 'note',
                              title: `${(active?.title || 'study-note').replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 32)}.md`,
                              subject: '',
                              content: m.content,
                              sourceRef: selectedStudyItems.map((s) => s.title).join(', ') || `${isEn ? 'Chat' : '会话'}：${active?.title || ''}`,
                            });
                          }}
                          className="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left font-medium text-sky-400 hover:bg-sky-500/12"
                        >
                          {isEn ? 'Save as Study Note' : '预览并存为笔记'}
                        </button>
                      </div>
                    </details>
                  )}
                </div>
                {!loading && !m.failed && m.status !== 'streaming' && m.content && active?.messages?.[active.messages.length - 1]?.id === m.id && (
                  <SmartFollowUpChips
                    lastContent={m.content}
                    disabled={loading}
                    isEn={isEn}
                    onSelectPrompt={(prompt) => uiActionsRef.current.handleSend(prompt)}
                  />
                )}
              </div>
            </>
          )}
        </div>
      );
    });
  }, [collection, tempChatMode, active?.id, active?.messages, active?.title, inChatSearch, editingMsgId, editingText, isEn, copiedId, active?.settings?.companionUrl, selectedModel?.kind, selectedModel?.displayName, approvingToolKey, loading, maxTokens, selectedStudyItems, speakingMsgId, toggleReadAloud]);

  return (
    <div
      data-ai-workspace=""
      className="fixed inset-0 z-40 flex h-[100dvh] w-[100vw] overflow-hidden bg-[var(--background)] text-[var(--foreground)]"
      style={{ fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif' }}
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
      {/* Signature JackYunMusic Fluid Obsidian Ambient Mesh Backdrop */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="jy-ai-fluid-a absolute -left-24 -top-24 h-[580px] w-[580px] rounded-full opacity-55 blur-[130px]"
          style={{ backgroundColor: '#3730a3' }}
        />
        <div
          className="jy-ai-fluid-b absolute -bottom-28 right-[-80px] h-[600px] w-[600px] rounded-full opacity-50 blur-[140px]"
          style={{ backgroundColor: '#581c87' }}
        />
        <div
          className="jy-ai-fluid-c absolute left-1/3 top-1/4 h-[460px] w-[460px] rounded-full opacity-35 blur-[135px]"
          style={{ backgroundColor: '#0369a1' }}
        />
        <div
          className="jy-ai-fluid-a absolute bottom-1/4 left-[14%] h-[360px] w-[360px] rounded-full opacity-25 blur-[125px]"
          style={{ backgroundColor: '#9d174d', animationDelay: '-9s' }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/50" />
      </div>
      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-[100] flex items-center justify-center bg-black/55 backdrop-blur-md">
          <div className="jy-glass-modal rounded-3xl border-2 border-dashed border-sky-400/60 px-10 py-8 text-center">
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
      {/* Floating Glass Slim Icon Rail (Music Studio Aesthetic) */}
      <nav
        aria-label="JackYun Navigation"
        className="relative z-20 m-2.5 mr-0 hidden w-[52px] shrink-0 flex-col items-center justify-between rounded-[22px] bg-white/[0.045] py-3 backdrop-blur-2xl ring-1 ring-white/[0.09] sm:flex"
      >
        <div className="flex flex-col items-center gap-2">
          <Link
            href="/dashboard"
            title={isEn ? 'Back to JackYun' : '返回 JackYun'}
            className="grid h-9 w-9 place-items-center rounded-xl bg-white text-sm font-black tracking-tight text-black shadow-sm transition-transform hover:scale-105"
          >
            J
          </Link>
          <div className="my-1 h-px w-6 bg-white/10" />
          {[
            { href: '/dashboard', icon: 'home', label: isEn ? 'Home' : '主页' },
            { href: '/schedule', icon: 'calendar_month', label: isEn ? 'Schedule & CUE' : '课表与错题' },
            { href: '/notes', icon: 'description', label: isEn ? 'Notes Vault' : '本地笔记库' },
            { href: '/focus', icon: 'shield', label: isEn ? 'Focus Shield' : '专注管控' },
            { href: '/music', icon: 'music_note', label: isEn ? 'Music' : '音乐' },
            { href: '/settings', icon: 'settings', label: isEn ? 'Settings' : '系统设置' },
          ].map((navItem) => (
            <Link
              key={navItem.href}
              href={navItem.href}
              title={navItem.label}
              className="grid h-9 w-9 place-items-center rounded-xl text-white/55 transition-colors hover:bg-white/10 hover:text-white"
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
            title={isEn ? 'Connect Local AI (LM Studio / Ollama / MLX)' : '连接本地 AI（LM Studio / Ollama / MLX）'}
            onClick={() => {
              setLocalAiDrawerOpen((v) => !v);
              setProfileDrawerOpen(false);
            }}
            className={`relative grid h-9 w-9 place-items-center rounded-xl transition-colors ${localAiDrawerOpen ? 'bg-emerald-500 text-zinc-950 shadow-sm' : 'text-white/55 hover:bg-white/[0.1] hover:text-white'}`}
          >
            <span className="material-icons-round text-[18px]">dns</span>
            <span
              className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2 ring-[#0c0d12] ${
                servers.some((s) => s.online) ? 'bg-emerald-400' : 'bg-zinc-500'
              }`}
            />
          </button>
          <button
            type="button"
            title={isEn ? 'API Profiles' : 'API 档案管理'}
            onClick={() => {
              setProfileDrawerOpen((v) => !v);
              setLocalAiDrawerOpen(false);
            }}
            className={`grid h-9 w-9 place-items-center rounded-xl transition-colors ${profileDrawerOpen ? 'bg-white text-zinc-950 shadow-sm' : 'text-white/55 hover:bg-white/[0.1] hover:text-white'}`}
          >
            <span className="material-icons-round text-[18px]">key</span>
          </button>
        </div>
      </nav>

      {/* Right Main Standalone Workbench Column */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
      {/* Borderless Floating Glass Top Bar (Music Studio Style) */}
      <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? (isEn ? 'Hide sidebar' : '收起侧边栏') : (isEn ? 'Show sidebar' : '展开侧边栏')}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.07] text-white/75 backdrop-blur-xl ring-1 ring-white/10 transition-colors hover:bg-white/15 hover:text-white"
          >
            <span className="material-icons-round text-[17px]">{sidebarOpen ? 'dock_to_right' : 'menu'}</span>
          </button>

          {/* Frosted Glass Model Switcher Pill */}
          <details className="group relative">
            <summary className="flex h-8 cursor-pointer list-none items-center gap-2 rounded-full bg-white/[0.08] pl-2 pr-3 text-xs font-medium tracking-tight text-white backdrop-blur-2xl ring-1 ring-white/12 transition-colors hover:bg-white/14">
              <ModelBrandIcon name={selectedModel?.displayName} providerName={selectedModel?.providerName} size="sm" />
              <span className="max-w-[200px] truncate">
                {selectedModel ? formatCleanModelName(selectedModel.displayName) : (scanning ? (isEn ? 'Scanning…' : '扫描模型中…') : 'JackYunAI')}
              </span>
              <span className="hidden rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-white/65 sm:inline">
                {selectedModel?.kind === 'local'
                  ? (isEn ? 'Local' : '本地')
                  : selectedModel?.kind === 'companion'
                    ? (isEn ? 'Relay' : '中转')
                    : selectedModel
                      ? 'API'
                      : 'Setup'}
              </span>
              <span className="material-icons-round text-sm text-white/60">expand_more</span>
            </summary>
            <div className="jy-glass-popover absolute left-0 top-full z-50 mt-2 w-[320px] rounded-2xl p-2">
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
                {!modelOptions.some((m) => m.kind === 'local') && (
                  <div className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-semibold text-emerald-300">
                        {isEn ? 'Local AI not connected' : '本机模型未连接'}
                      </div>
                      <div className="truncate text-[10px] text-white/55">
                        LM Studio / Ollama / MLX
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        setLocalAiDrawerOpen(true);
                        setProfileDrawerOpen(false);
                        (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                      }}
                      className="shrink-0 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition-opacity hover:opacity-90"
                    >
                      {isEn ? 'Connect' : '连接本地 AI'}
                    </button>
                  </div>
                )}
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
                        <div className="flex min-w-0 items-center gap-2.5">
                          <ModelBrandIcon name={m.displayName} providerName={m.providerName} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 truncate text-xs text-[var(--foreground)]">
                              <span className="truncate">{formatCleanModelName(m.displayName)}</span>
                              {m.kind === 'companion' && (
                                <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${m.companionOnline ? 'bg-emerald-500/15 text-emerald-400' : 'bg-zinc-500/15 text-zinc-400'}`}>
                                  {m.companionOnline ? (isEn ? 'Online' : '在线') : (isEn ? 'Offline' : '离线')}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[10px] text-[var(--muted-foreground)]">
                              {m.providerName}{m.stateTag ? ` · ${m.stateTag}` : ''}
                            </div>
                          </div>
                        </div>
                        {activeOpt && <span className="material-icons-round shrink-0 text-base text-[#2563eb]">check</span>}
                      </button>
                    );
                  })
                )}
              </div>
              <div className="mt-2 space-y-1.5 border-t border-[var(--card-border)] pt-2">
                <button
                  type="button"
                  onClick={(e) => {
                    setLocalAiDrawerOpen((v) => !v);
                    setProfileDrawerOpen(false);
                    (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  }}
                  className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                    servers.some((s) => s.online)
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20'
                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${servers.some((s) => s.online) ? 'bg-emerald-400' : 'bg-zinc-400'}`} />
                  <span className="material-icons-round text-[14px]">dns</span>
                  <span>
                    {servers.some((s) => s.online)
                      ? (isEn
                          ? `Local AI (${modelOptions.filter((m) => m.kind === 'local').length}) · Manage`
                          : `本地 AI (${modelOptions.filter((m) => m.kind === 'local').length}) · 连接管理`)
                      : (isEn ? 'Connect Local AI (LM Studio / Ollama)' : '连接本地 AI（LM Studio / Ollama）')}
                  </span>
                </button>
                <div className="flex items-center gap-1.5">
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
                      setLocalAiDrawerOpen(false);
                      (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                    }}
                    className="flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                  >
                    {isEn ? `API Keys (${profiles.length})` : `API 档案 (${profiles.length})`}
                  </button>
                </div>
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
              toggleTemporaryChat();
            }}
            title={isEn ? 'Temporary Chat (/temp)' : '临时无痕对话：不入库、不记记忆（/temp）'}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-xl transition-all ${
              tempChatMode
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/45'
                : 'bg-white/[0.06] text-white/70 ring-1 ring-white/[0.09] hover:bg-white/[0.12] hover:text-white'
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
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-xl transition-all ${
              canvasDoc
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/45'
                : 'bg-white/[0.06] text-white/70 ring-1 ring-white/[0.09] hover:bg-white/[0.12] hover:text-white'
            }`}
          >
            <span className="material-icons-round text-[16px]">web</span>
            <span className="hidden sm:inline">{isEn ? 'Canvas' : '画布'}</span>
          </button>

          {/* Clean More Menu Popover */}
          <details className="group relative">
            <summary
              aria-label={isEn ? 'More options' : '更多选项'}
              className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-full bg-white/[0.06] text-white/70 ring-1 ring-white/[0.09] backdrop-blur-xl transition-all hover:bg-white/[0.12] hover:text-white"
            >
              <span className="material-icons-round text-[19px]">more_horiz</span>
            </summary>
            <div className="jy-glass-popover absolute right-0 top-full z-50 mt-2 w-64 space-y-1 rounded-2xl p-2">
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
                          : 'bg-white text-zinc-950'
                        : 'text-white/60 hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="my-1 h-px bg-[var(--card-border)]/70" />
              <button
                type="button"
                onClick={(e) => {
                  setCommandPaletteOpen(true);
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)]"
              >
                <span className="flex items-center gap-2.5">
                  <span className="material-icons-round text-base text-indigo-400">terminal</span>
                  <span>{isEn ? 'Command Palette' : '全局命令面板'}</span>
                </span>
                <kbd className="rounded border border-[var(--card-border)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">⌘⇧K</kbd>
              </button>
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
                disabled={!active?.messages.length}
                onClick={(e) => {
                  if (active) exportConversationToPrintPdf(active.title, active.messages, isEn);
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--background)] disabled:opacity-40"
              >
                <span className="material-icons-round text-base text-[var(--muted-foreground)]">picture_as_pdf</span>
                <span>{isEn ? 'Print / Save as PDF' : '打印 / 另存为 PDF'}</span>
              </button>
              {active && aiProjects.length > 0 && (
                <div className="px-2.5 py-1.5">
                  <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--muted-foreground)]">
                    <span className="material-icons-round text-[13px]">folder</span>
                    <span>{isEn ? 'Move to Project' : '归入项目空间'}</span>
                  </div>
                  <select
                    value={convProjectMap[active.id] || ''}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setConvProjectMap((prev) => {
                        const next = { ...prev };
                        if (pid) next[active.id] = pid;
                        else delete next[active.id];
                        saveConvProjectMap(next);
                        return next;
                      });
                    }}
                    className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11.5px] text-[var(--foreground)] outline-none focus:border-indigo-400"
                  >
                    <option value="">{isEn ? 'No project (General)' : '不归属项目（普通对话）'}</option>
                    {aiProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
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
        <div className="jy-glass-popover mx-3 mt-1 rounded-[22px] px-5 py-4 space-y-3">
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
              placeholder={isEn ? 'Model ID (e.g. deepseek-flash)' : '模型名（如 deepseek-flash）'}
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
            <button
              type="button"
              disabled={fetchingProviderModels || !pBaseUrl.trim()}
              onClick={async () => {
                setFetchingProviderModels(true);
                setProviderModelFetchError('');
                setFetchedProviderModels([]);
                try {
                  const cleanBase = pBaseUrl.trim().replace(/\/+$/, '');
                  const url = cleanBase.endsWith('/models') ? cleanBase : `${cleanBase}/models`;
                  const headers: Record<string, string> = { Accept: 'application/json' };
                  if (pApiKey.trim()) headers.Authorization = `Bearer ${pApiKey.trim()}`;
                  const res = await fetch(url, { headers });
                  const j = await res.json().catch(() => null);
                  const arr = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
                  const ids = arr
                    .map((item: { id?: string; name?: string }) => String(item?.id || item?.name || '').trim())
                    .filter(Boolean)
                    .slice(0, 40);
                  if (ids.length === 0) {
                    setProviderModelFetchError(isEn ? 'No models returned (check Base URL / API Key)' : '未拉取到模型列表，请检查 Base URL 或 API Key');
                  } else {
                    setFetchedProviderModels(ids);
                  }
                } catch {
                  setProviderModelFetchError(isEn ? 'Failed to fetch /models (CORS or network)' : '拉取 /models 失败，可手动填写模型名');
                } finally {
                  setFetchingProviderModels(false);
                }
              }}
              className="rounded-xl bg-indigo-500/15 px-3 py-2 text-xs font-medium text-indigo-400 transition-colors hover:bg-indigo-500/25 disabled:opacity-40"
            >
              {fetchingProviderModels ? (isEn ? 'Fetching…' : '拉取中…') : (isEn ? 'Fetch Models' : '拉取模型列表')}
            </button>
            <input
              type="password"
              value={pApiKey}
              onChange={(e) => setPApiKey(e.target.value)}
              placeholder="API Key (sk-...)"
              className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none"
              required
            />
            <button type="submit" className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm hover:bg-white/90">
              {isEn ? '+ Save Profile' : '+ 保存档案'}
            </button>
          </form>

          {providerModelFetchError && (
            <div className="text-[11px] text-amber-400">{providerModelFetchError}</div>
          )}
          {fetchedProviderModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
                {isEn ? 'Discovered models (click to fill):' : '已发现模型（点击填入）：'}
              </span>
              {fetchedProviderModels.map((mid) => (
                <button
                  key={mid}
                  type="button"
                  onClick={() => {
                    setPModel(mid);
                    if (!pName.trim()) setPName(mid.split('/').pop() || mid);
                  }}
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                    pModel === mid
                      ? 'bg-indigo-500 text-white'
                      : 'bg-[var(--foreground)]/[0.07] text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.14]'
                  }`}
                >
                  {mid}
                </button>
              ))}
            </div>
          )}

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

      {localAiDrawerOpen && (
        <div className="jy-glass-popover mx-3 mt-1 rounded-[22px] px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                <span className="material-icons-round text-[16px] text-emerald-400">dns</span>
                <span>{isEn ? 'Connect Local AI Models (LM Studio / Ollama / MLX)' : '连接本机大模型（LM Studio / Ollama / MLX）'}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                {isEn
                  ? 'Zero-CORS local streaming alongside Companion Web AI & personal API keys.'
                  : '本机零 CORS 真流式直连，可与浏览器 Companion AI 和个人 API 随时切换。'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLocalAiDrawerOpen(false)}
              className="grid h-7 w-7 place-items-center rounded-lg text-[var(--muted-foreground)] hover:bg-white/10 hover:text-[var(--foreground)]"
              title={isEn ? 'Close' : '关闭'}
            >
              <span className="material-icons-round text-[16px]">close</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {servers.map((s) => (
              <div
                key={s.id}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] ${
                  s.online
                    ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-400'
                    : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${s.online ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                <span>
                  {s.name} :{s.port} · {s.online ? (isEn ? `${s.models.length} model(s)` : `${s.models.length} 模型`) : (isEn ? 'Offline' : '未启动')}
                </span>
              </div>
            ))}
            <div className="ml-auto flex items-center gap-1.5">
              <input
                value={customPort}
                onChange={(e) => setCustomPort(e.target.value)}
                placeholder={isEn ? 'Custom port (e.g. 8080)' : '自定义端口（如 8080）'}
                className="w-36 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] text-[var(--foreground)] outline-none focus:border-emerald-500/50"
              />
              <button
                type="button"
                disabled={scanning}
                onClick={() => void scanLocalModels(customPort)}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-50"
              >
                {scanning ? (isEn ? 'Scanning…' : '扫描中…') : (isEn ? 'Scan Port' : '扫描端口')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(startingServer)}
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
                  setLaunchNotice({ ok: true, text: j?.result?.message || (isEn ? 'Local server started, scanning models…' : '已启动本机服务，正在扫描模型…') });
                  window.setTimeout(() => void scanLocalModels(), 600);
                } catch (err) {
                  setLaunchNotice({ ok: false, text: err instanceof Error ? err.message : (isEn ? 'Auto-start failed' : '自动启动失败') });
                } finally {
                  setStartingServer('');
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <span className="material-icons-round text-[15px]">bolt</span>
              <span>{startingServer === 'auto' ? (isEn ? 'Starting…' : '正在探测并启动…') : (isEn ? 'Auto-Detect & Start Local AI' : '自动探测并启动本机模型')}</span>
            </button>
            <button
              type="button"
              disabled={Boolean(startingServer)}
              onClick={async () => {
                setStartingServer('lmstudio');
                setLaunchNotice(null);
                try {
                  const res = await fetch('/__desktop/v1/local-ai/start-server', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target: 'lmstudio' }),
                  });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
                  setLaunchNotice({ ok: true, text: j?.result?.message || (isEn ? 'LM Studio started, scanning models…' : '已启动 LM Studio，正在扫描模型…') });
                  window.setTimeout(() => void scanLocalModels(), 600);
                } catch (err) {
                  setLaunchNotice({ ok: false, text: err instanceof Error ? err.message : (isEn ? 'Start failed' : '启动失败') });
                } finally {
                  setStartingServer('');
                }
              }}
              className="rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              {startingServer === 'lmstudio' ? (isEn ? 'Starting…' : '启动中…') : (isEn ? 'Start LM Studio (:1234)' : '一键启动 LM Studio (:1234)')}
            </button>
            <button
              type="button"
              disabled={Boolean(startingServer)}
              onClick={async () => {
                setStartingServer('ollama');
                setLaunchNotice(null);
                try {
                  const res = await fetch('/__desktop/v1/local-ai/start-server', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target: 'ollama' }),
                  });
                  const j = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
                  setLaunchNotice({ ok: true, text: j?.result?.message || (isEn ? 'Ollama started, scanning models…' : '已启动 Ollama，正在扫描模型…') });
                  window.setTimeout(() => void scanLocalModels(), 600);
                } catch (err) {
                  setLaunchNotice({ ok: false, text: err instanceof Error ? err.message : (isEn ? 'Start failed' : '启动失败') });
                } finally {
                  setStartingServer('');
                }
              }}
              className="rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              {startingServer === 'ollama' ? (isEn ? 'Starting…' : '启动中…') : (isEn ? 'Start Ollama (:11434)' : '一键启动 Ollama (:11434)')}
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void scanLocalModels()}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30 disabled:opacity-50"
            >
              <span className="material-icons-round text-[14px]">refresh</span>
              <span>{scanning ? (isEn ? 'Scanning…' : '扫描中…') : (isEn ? 'Rescan Local Models' : '重新扫描本机模型')}</span>
            </button>
          </div>

          {launchNotice && (
            <div className={`rounded-xl border px-3 py-2 text-[11px] ${launchNotice.ok ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400' : 'border-amber-500/35 bg-amber-500/10 text-amber-400'}`}>
              {launchNotice.text}
            </div>
          )}

          <div className="grid gap-2 md:grid-cols-3">
            {[
              { id: 'drawer-lmstudio', label: 'LM Studio CLI (:1234)', cmd: '~/.lmstudio/bin/lms server start --port 1234' },
              { id: 'drawer-ollama', label: 'Ollama (:11434)', cmd: 'ollama serve' },
              { id: 'drawer-mlx', label: 'MLX Server (:8000)', cmd: 'mlx_lm.server --model mlx-community/Qwen2.5-7B-Instruct-4bit --port 8000' },
            ].map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-medium text-[var(--muted-foreground)]">{item.label}</div>
                  <code className="block truncate font-mono text-[10.5px] text-[var(--foreground)]">{item.cmd}</code>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(item.cmd);
                    setCopiedCmd(item.id);
                    window.setTimeout(() => setCopiedCmd((cur) => (cur === item.id ? '' : cur)), 1600);
                  }}
                  className="shrink-0 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[10px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                >
                  {copiedCmd === item.id ? (isEn ? 'Copied ✓' : '已复制') : (isEn ? 'Copy' : '复制')}
                </button>
              </div>
            ))}
          </div>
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
                className="rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-zinc-950 shadow-sm hover:bg-white/90"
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
          {/* Floating Frosted Glass Chat History Card (JackYunMusic Aesthetic) */}
          <aside
            className={`${
              sidebarOpen
                ? 'fixed inset-y-3 left-3 z-30 block w-[268px] md:static md:z-auto md:my-2.5 md:ml-2.5'
                : 'hidden w-0'
            } shrink-0 overflow-hidden rounded-[24px] bg-white/[0.05] shadow-[0_24px_60px_-15px_rgba(0,0,0,0.8)] backdrop-blur-3xl ring-1 ring-white/[0.09] transition-[width]`}
          >
            <div className="flex h-full w-[268px] flex-col p-3">
              {/* Primary White Pill New Chat CTA */}
              <button
                type="button"
                onClick={() => createNewChat()}
                className="mb-3 flex h-9 w-full items-center justify-between rounded-full bg-white px-3.5 text-xs font-semibold text-black shadow-md transition-all hover:opacity-90 active:scale-[0.98]"
              >
                <span className="flex items-center gap-2">
                  <svg width="15" height="15" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="shrink-0">
                    <path d="M8.167 2.5a.665.665 0 0 1 0 1.33H5.834a2.002 2.002 0 0 0-2.002 2.003v8.333a2.002 2.002 0 0 0 2.002 2.002h8.333a2.002 2.002 0 0 0 2.002-2.002v-2.333a.665.665 0 0 1 1.33 0v2.333A3.332 3.332 0 0 1 14.167 17.5H5.834A3.332 3.332 0 0 1 2.502 14.166V5.833A3.332 3.332 0 0 1 5.834 2.5h2.333Z" />
                    <path fillRule="evenodd" clipRule="evenodd" d="M13.427 3.104a2.45 2.45 0 0 1 3.453.012 2.45 2.45 0 0 1 .007 3.46l-5.163 5.203a2.5 2.5 0 0 1-1.55.853l-2.386.525a1.1 1.1 0 0 1-1.31-1.312l.525-2.38a2.5 2.5 0 0 1 .86-1.556l5.224-5.145Zm2.512.953a1.12 1.12 0 0 0-1.579-.006L9.136 9.197a1.17 1.17 0 0 0-.495.894l-.351 1.594 1.598-.352c.338-.074.648-.245.892-.491l5.162-5.203a1.12 1.12 0 0 0-.003-1.582Z" />
                  </svg>
                  <span>{isEn ? 'New chat' : '新对话'}</span>
                </span>
                <span className="font-mono text-[10px] text-black/45">⌘⇧O</span>
              </button>

              {/* Compact 2x2 Frosted Glass Feature Grid */}
              <div className="mb-3 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPersonaModalOpen(true)}
                  className={`flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-[11.5px] font-medium ring-1 transition-all ${
                    activePersona
                      ? 'bg-violet-500/20 text-violet-200 ring-violet-400/35'
                      : 'bg-white/[0.05] text-white/75 ring-white/[0.07] hover:bg-white/[0.11] hover:text-white'
                  }`}
                >
                  <span className="text-xs leading-none">{activePersona ? activePersona.avatar : '✨'}</span>
                  <span className="truncate">{activePersona ? activePersona.name : (isEn ? 'GPTs' : '角色')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRagModalOpen(true)}
                  className={`flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-[11.5px] font-medium ring-1 transition-all ${
                    ragEnabled
                      ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/35'
                      : 'bg-white/[0.05] text-white/75 ring-white/[0.07] hover:bg-white/[0.11] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="material-icons-round text-[14px] opacity-80">auto_stories</span>
                    <span className="truncate">{isEn ? 'Knowledge' : '知识库'}</span>
                  </span>
                  {ragDocsCount > 0 && <span className="text-[10px] text-white/45">{ragDocsCount}</span>}
                </button>
                <button
                  type="button"
                  onClick={() => setGoalsPanelOpen(true)}
                  className="flex items-center justify-between gap-1 rounded-xl bg-white/[0.05] px-2.5 py-2 text-[11.5px] font-medium text-white/75 ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.11] hover:text-white"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="material-icons-round text-[14px] opacity-80">flag</span>
                    <span className="truncate">{isEn ? 'Goals & Jobs' : '目标与后台任务'}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMcpHubOpen(true)}
                  className="flex items-center justify-between gap-1 rounded-xl bg-white/[0.05] px-2.5 py-2 text-[11.5px] font-medium text-white/75 ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.11] hover:text-white"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="material-icons-round text-[14px] opacity-80">hub</span>
                    <span className="truncate">{isEn ? 'Tools' : '工具'}</span>
                  </span>
                  <span className="text-[10px] text-white/45">{harnessOverview?.tools?.length ?? 11}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setArenaModalOpen(true)}
                  className="flex items-center gap-1.5 rounded-xl bg-white/[0.05] px-2.5 py-2 text-[11.5px] font-medium text-white/75 ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.11] hover:text-white"
                >
                  <span className="material-icons-round text-[14px] opacity-80">compare</span>
                  <span className="truncate">{isEn ? 'Arena' : '对比'}</span>
                </button>
              </div>

              <div className="mb-2 flex items-center gap-1.5">
                <div className="relative flex-1">
                  <span className="material-icons-round pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-white/40">search</span>
                  <input
                    type="text"
                    data-no-focus-ring="true"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isEn ? 'Filter list…' : '筛选当前列表…'}
                    className="h-8 w-full rounded-full bg-black/30 pl-8 pr-3 text-xs text-white placeholder:text-white/35 outline-none ring-1 ring-white/[0.08] focus:ring-white/25"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setSidebarFilterOpen((v) => !v)}
                  title={isEn ? 'Filter history' : '筛选历史与归档'}
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ring-1 transition-colors ${
                    sidebarFilterOpen || showArchived || dateFilter !== 'all' || modelFilter !== 'all'
                      ? 'bg-white text-black ring-white'
                      : 'bg-white/[0.06] text-white/60 ring-white/[0.08] hover:bg-white/14 hover:text-white'
                  }`}
                >
                  <span className="material-icons-round text-[15px]">filter_list</span>
                </button>
              </div>

              {sidebarFilterOpen && (
                <div className="mb-2.5 space-y-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2">
                  <div className="flex items-center gap-1 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setShowArchived(false)}
                      className={`flex-1 rounded-lg py-1 font-semibold ${!showArchived ? 'bg-white text-zinc-950' : 'text-white/60 hover:text-white'}`}
                    >
                      {isEn ? 'Active' : '活跃'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowArchived(true)}
                      className={`flex-1 rounded-lg py-1 font-semibold ${showArchived ? 'bg-white text-zinc-950' : 'text-white/60 hover:text-white'}`}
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

              {/* Per-Model History Scope Switch */}
              <div className="mb-2 flex items-center gap-1 rounded-full bg-black/30 p-0.5 ring-1 ring-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setSidebarModelScope('current')}
                  className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all ${
                    sidebarModelScope === 'current'
                      ? 'bg-white/[0.15] text-white shadow-sm'
                      : 'text-white/50 hover:text-white/85'
                  }`}
                >
                  <ModelBrandIcon name={selectedModel?.displayName} providerName={selectedModel?.providerName} size="xs" />
                  <span className="truncate">{selectedModel ? formatCleanModelName(selectedModel.displayName) : (isEn ? 'Current' : '当前模型')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarModelScope('all')}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                    sidebarModelScope === 'all'
                      ? 'bg-white/[0.15] text-white shadow-sm'
                      : 'text-white/50 hover:text-white/85'
                  }`}
                >
                  {isEn ? 'All' : '全部'}
                </button>
              </div>

              {/* ChatGPT-style Projects Strip */}
              <div className="mb-2 space-y-1">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-white/40">
                    {isEn ? 'Projects' : '项目空间'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProjectId(null);
                      setProjectModalOpen(true);
                    }}
                    title={isEn ? 'New Project' : '新建项目'}
                    className="grid h-5 w-5 place-items-center rounded-md text-white/45 hover:bg-white/10 hover:text-white"
                  >
                    <span className="material-icons-round text-[14px]">add</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveProjectId(null)}
                    className={`rounded-lg px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      activeProjectId === null
                        ? 'bg-white/15 text-white'
                        : 'bg-white/[0.04] text-white/50 hover:bg-white/10 hover:text-white/85'
                    }`}
                  >
                    {isEn ? 'All' : '全部'}
                  </button>
                  {aiProjects.map((proj) => {
                    const activeProj = activeProjectId === proj.id;
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => setActiveProjectId(activeProj ? null : proj.id)}
                        onDoubleClick={() => {
                          setEditingProjectId(proj.id);
                          setProjectModalOpen(true);
                        }}
                        title={isEn ? `${proj.name} (Double-click to edit)` : `${proj.name}（双击编辑项目指令）`}
                        className={`inline-flex max-w-[116px] items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                          activeProj
                            ? 'bg-indigo-500/25 text-white ring-1 ring-indigo-400/50'
                            : 'bg-white/[0.04] text-white/60 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <span className="material-icons-round text-[12px]" style={{ color: proj.color }}>{proj.icon}</span>
                        <span className="truncate">{proj.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Conversation History List */}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
                {sidebarConversationsNode}
              </div>

              {/* Compact Bottom Utility Dock */}
              <div className="mt-2 flex items-center justify-between gap-1 border-t border-white/[0.08] pt-2.5">
                <button
                  type="button"
                  onClick={() => setCustomInstructionsOpen(true)}
                  title={isEn ? 'Custom Instructions' : '全局自定义指令'}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-colors ${
                    customInstructions.enabled && (customInstructions.aboutYou || customInstructions.responseStyle || customInstructions.traits.length > 0)
                      ? 'bg-indigo-500/20 text-indigo-300'
                      : 'text-white/55 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="material-icons-round text-[14px]">tune</span>
                  <span>{isEn ? 'Custom' : '指令'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMemoryModalOpen(true)}
                  title={isEn ? 'Long-term Memory' : '长期记忆库'}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-colors ${
                    !tempChatMode && memoryAutoInject && aiMemories.some((m) => m.enabled)
                      ? 'bg-indigo-500/20 text-indigo-300'
                      : 'text-white/55 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="material-icons-round text-[14px]">psychology</span>
                  <span>{isEn ? 'Memory' : '记忆'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudyPickerOpen(true)}
                  title={isEn ? 'Study Context (CUE / Notes)' : '学习资料库（CUE / 笔记）'}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <span className="material-icons-round text-[14px]">library_books</span>
                  <span>{isEn ? 'Study' : '资料'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void exportAllChatsJson()}
                  title={isEn ? 'Export Chat Backup (JSON)' : '导出全部会话 JSON 备份'}
                  className="grid h-7 w-7 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
                >
                  <span className="material-icons-round text-[15px]">cloud_download</span>
                </button>
                <button
                  type="button"
                  onClick={() => importJsonRef.current?.click()}
                  title={isEn ? 'Import Chat Backup' : '导入 JSON 备份'}
                  className="grid h-7 w-7 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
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

            <nav aria-label={isEn ? 'Chat tools' : '对话工具'} className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.06] px-3 py-1.5 text-[12px] text-[var(--muted-foreground)]">
              {([
                ['manage_search', isEn ? 'Search' : '搜索', () => setHistorySearchOpen(true)],
                ['auto_awesome', isEn ? 'Templates' : '常用指令', () => setQuickOpen(true)],
                ['bookmarks', (isEn ? 'Saved' : '收藏夹') + (collection.count ? ' · ' + collection.count : ''), () => setCollectionOpen(true)],
                ...(active?.messages.length ? [['view_list', isEn ? 'Organize & review' : '目录与复习', () => setThreadOpen(true)] as const] : []),
              ] as const).map(([icon, label, run]) => (
                <button key={icon} type="button" onClick={run} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-[var(--foreground)]/[0.07] hover:text-[var(--foreground)]">
                  <span className="material-icons-round text-[15px]">{icon}</span>{label}
                </button>
              ))}
            </nav>
            {tempChatMode && (
              <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-400">
                <span className="flex items-center gap-1.5">
                  <span className="material-icons-round text-sm">visibility_off</span>
                  <span>
                    {isEn
                      ? 'Temporary chat stays in this window until reload. No local history or memory. Providers may retain prompts.'
                      : '临时聊天仅在本窗口刷新前保留，不写入本地对话历史、不注入长期记忆。模型服务商可能保留请求。'}
                  </span>
                </span>
                <button type="button" onClick={() => toggleTemporaryChat()} className="shrink-0 rounded-md border border-amber-500/40 px-2 py-0.5 text-[10px] font-semibold hover:bg-amber-500/15">
                  {isEn ? 'Exit' : '退出无痕'}
                </button>
              </div>
            )}
            {inChatSearchOpen && (
              <div className="jy-glass-popover mx-4 mt-1 flex items-center gap-2 rounded-full px-4 py-2 text-xs">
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
              className={`${
                !active?.messages.length
                  ? 'flex min-h-0 flex-1 flex-col items-center justify-end overflow-y-auto px-4 pb-6 pt-8 sm:px-8'
                  : 'min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8'
              }`}
            >
              {!active?.messages.length ? (
                <div className="mx-auto flex w-full max-w-3xl flex-col items-center text-center">
                  {activePersona ? (
                    <>
                      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl border border-[var(--card-border)] bg-[var(--card)] text-2xl">
                        {activePersona.avatar}
                      </div>
                      <h2 className="text-2xl font-medium tracking-tight text-[var(--foreground)] sm:text-[28px]">
                        {activePersona.name}
                      </h2>
                      <p className="mt-1.5 max-w-md text-xs leading-5 text-[var(--muted-foreground)]">
                        {activePersona.tagline}
                      </p>
                      {Array.isArray(activePersona.starters) && activePersona.starters.length > 0 && (
                        <div className="mt-5 flex flex-wrap justify-center gap-2">
                          {activePersona.starters.slice(0, 3).map((starter, sIdx) => (
                            <button
                              key={sIdx}
                              type="button"
                              onClick={() => handleSend(starter)}
                              className="max-w-xs truncate rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--foreground)]/25 hover:text-[var(--foreground)]"
                            >
                              {starter}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <h2 className="text-3xl font-semibold tracking-tight text-white drop-shadow-[0_2px_18px_rgba(255,255,255,0.16)] sm:text-[34px]">
                      {isEn ? "What's on the agenda today?" : '今天想聊点什么？'}
                    </h2>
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

            {/* Composer: Floating Frosted Glass Pill (Music Dock Aesthetic) */}
            <div
              className={`${
                !active?.messages.length
                  ? 'relative flex-1 px-4 pt-1 sm:px-6'
                  : 'shrink-0 px-4 pb-5 pt-2 sm:px-6'
              }`}
            >
              <div className="mx-auto max-w-[700px] space-y-2">
                {(ragEnabled || activeSkill || activePersona || (harnessMode && Boolean(active?.messages.length)) || (active && active.messages.length >= 4 && activeApproxTokens > 6000)) && (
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
                  <div className="jy-glass-popover rounded-2xl px-3.5 py-2.5 text-[11px] space-y-1">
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
                          ? `Attachments: ${attachments.length}/${MAX_ATTACHMENTS} · Encoded payload: ${formatBytesMB(totalAttachmentPayloadBytes)} / ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)}`
                          : `已附加 ${attachments.length}/${MAX_ATTACHMENTS} 个文件 · 编码后总请求体：${formatBytesMB(totalAttachmentPayloadBytes)} / ${formatBytesMB(MAX_TOTAL_PAYLOAD_BYTES)}`}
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
                  <div className="jy-glass-popover rounded-2xl p-2">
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
                {queueHead && (
                  <section aria-label={isEn ? 'Message queue' : '待发消息'} className="mb-2 rounded-2xl border border-[var(--border)] bg-[var(--foreground)]/[0.035] px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2 font-medium">
                      <span aria-live="polite" className="min-w-0 truncate">
                        {queuePaused ? (isEn ? 'Paused' : '已暂停') : (isEn ? 'Queued' : '排队中')} · {pendingSends.length}
                        {queueHead.route !== queueRoute && (isEn ? ' · Settings changed' : ' · 模型或设置已变化')}
                      </span>
                      <button type="button" className="shrink-0 font-medium text-sky-500 hover:underline disabled:opacity-40"
                        disabled={Boolean(queueEdit || (queuePaused && (!selectedModel || approvingToolKey)))}
                        onClick={() => dispatchSendQueue(queuePaused
                          ? { type: 'resume', conversationId: queueHead.conversationId, route: queueRoute }
                          : { type: 'pause', conversationId: queueHead.conversationId })}>
                        {queuePaused ? (isEn ? 'Resume with current settings' : '按当前设置继续') : (isEn ? 'Pause' : '暂停')}
                      </button>
                    </div>
                    <div className="mt-1 max-h-32 overflow-y-auto">
                      {pendingSends.map((item, index) => (
                        <div key={item.id} className="flex items-center gap-2 py-1 text-[var(--muted-foreground)]">
                          <span className="tabular-nums">{index + 1}</span>
                          {queueEdit?.id === item.id ? (
                            <>
                              <textarea autoFocus rows={2} aria-label={isEn ? 'Edit queued message' : '编辑待发消息'}
                                className="min-w-0 flex-1 resize-y rounded-md bg-[var(--background)] px-2 py-1 text-[var(--foreground)]"
                                value={queueEdit.text} onChange={e => setQueueEdit({ id: item.id, text: e.target.value })}
                                onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setQueueEdit(null); } }} />
                              <button type="button" disabled={!queueEdit.text.trim() && !item.attachments.length}
                                className="shrink-0 text-sky-500 disabled:opacity-40"
                                onClick={() => { dispatchSendQueue({ type: 'edit', id: item.id, text: queueEdit.text.trim() }); setQueueEdit(null); }}>
                                {isEn ? 'Save' : '保存'}
                              </button>
                              <button type="button" className="shrink-0" onClick={() => setQueueEdit(null)}>{isEn ? 'Cancel' : '取消'}</button>
                            </>
                          ) : (
                            <>
                              <span className="min-w-0 flex-1 truncate" title={[item.text, ...item.attachments.map(file => file.name)].join('\n')}>
                                {item.attachments.length > 0 && <span className="mr-1">📎 {item.attachments.length}</span>}
                                {item.text || item.attachments[0]?.name}
                              </span>
                              <button type="button" className="shrink-0 hover:text-[var(--foreground)] disabled:opacity-40" disabled={Boolean(queueEdit)}
                                onClick={() => { dispatchSendQueue({ type: 'pause', conversationId: item.conversationId }); setQueueEdit({ id: item.id, text: item.text }); }}>
                                {isEn ? 'Edit' : '编辑'}
                              </button>
                              <button type="button" className="shrink-0 hover:text-red-500" onClick={() => dispatchSendQueue({ type: 'remove', id: item.id })}>
                                {isEn ? 'Remove' : '移除'}
                              </button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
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
                      <div className="jy-popover-in jy-glass-popover absolute bottom-full right-10 z-30 mb-3 w-[286px] rounded-[24px] px-4 py-3.5">
                        {/* ChatGPT-style Clickable Model + Effort Header -> Opens Model Picker */}
                        <button
                          type="button"
                          onClick={() => setComposerPopover('models')}
                          className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-full py-1 text-[14px] tracking-tight transition-colors hover:bg-white/[0.08]"
                        >
                          <ModelBrandIcon name={selectedModel?.displayName} providerName={selectedModel?.providerName} size="xs" />
                          <span className="max-w-[130px] truncate font-semibold text-white">
                            {selectedModel ? formatCleanModelName(selectedModel.displayName) : 'AI'}
                          </span>
                          <span className="font-medium text-white/55">{labelMap[thinkingEffort].title}</span>
                          <span className="material-icons-round text-[15px] text-white/45">chevron_right</span>
                        </button>

                        {/* Sleek ChatGPT-style Pill Slider Track */}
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
                          className="relative h-8 w-full cursor-pointer select-none rounded-full bg-white/[0.12] touch-none"
                        >
                          {/* Solid Blue Filled Pill */}
                          <div
                            className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-[#2b7fff] transition-all duration-150 ease-out"
                            style={{ width: `calc(${ratio * 100}% + ${(1 - ratio) * 32}px)` }}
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
                                      ? 'bg-white/55'
                                      : 'bg-white/30'
                                }`}
                                style={{ left: `calc(${leftPct}% + ${16 - (i / 3) * 32}px - 3px)` }}
                              />
                            );
                          })}
                          {/* Crisp White Circular Thumb */}
                          <div
                            className="pointer-events-none absolute top-0 h-8 w-8 rounded-full border-2 border-[#2b7fff] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-150 ease-out"
                            style={{ left: `calc(${ratio * 100}% - ${ratio * 32}px)` }}
                          />
                        </div>
                      </div>
                    );
                  })()}

                  {/* Popover: Model Switcher List (ChatGPT Style) */}
                  {composerPopover === 'models' && (
                    <div className="jy-popover-in jy-glass-popover absolute bottom-full right-10 z-30 mb-3 max-h-80 w-72 overflow-y-auto rounded-[24px] p-2">
                      <div className="mb-1 flex items-center justify-between px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => setComposerPopover('effort')}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-white/55 transition-colors hover:text-white"
                        >
                          <span className="material-icons-round text-[14px]">chevron_left</span>
                          <span>{isEn ? 'Select model' : '选择模型'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void scanLocalModels();
                            void refreshCompanionWebAiStatus();
                            if (selectedModel?.kind === 'companion' && selectedModel.companionProvider) {
                              void scanCompanionProviderModels(selectedModel.companionProvider);
                            }
                          }}
                          className="text-[10.5px] font-medium text-sky-400 hover:text-sky-300"
                        >
                          {scanningWebModels ? (isEn ? 'Scanning…' : '读取中…') : (isEn ? 'Scan tab' : '读取网页模型')}
                        </button>
                      </div>
                      {selectedModel?.kind === 'companion' && selectedModel.companionProvider && (() => {
                        const pid = selectedModel.companionProvider;
                        const liveList = (companionWebAi.providerModels[pid] || []).map((x) => x.label);
                        const presetList = COMPANION_SUBMODEL_PRESETS[pid] || [];
                        const merged = [...new Set([...liveList, ...presetList])];
                        const curSub = companionSubModelByProvider[pid] || '';
                        return (
                          <div className="mb-2 rounded-2xl bg-white/[0.05] p-2 ring-1 ring-white/[0.08]">
                            <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-medium text-white/50">
                              <span>{isEn ? `${selectedModel.displayName} Variant` : `${selectedModel.displayName} 子模型 / 版本`}</span>
                              {liveList.length > 0 && (
                                <span className="text-emerald-400">{isEn ? `${liveList.length} live` : `已识别 ${liveList.length} 个`}</span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                onClick={() => setCompanionSubModel(pid, '')}
                                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-all ${
                                  !curSub ? 'bg-white text-zinc-950 shadow-sm' : 'bg-white/[0.07] text-white/75 hover:bg-white/[0.14] hover:text-white'
                                }`}
                              >
                                {isEn ? 'Default' : '默认'}
                              </button>
                              {merged.map((variant) => (
                                <button
                                  key={variant}
                                  type="button"
                                  onClick={() => setCompanionSubModel(pid, variant)}
                                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-all ${
                                    curSub === variant ? 'bg-white text-zinc-950 shadow-sm' : 'bg-white/[0.07] text-white/75 hover:bg-white/[0.14] hover:text-white'
                                  }`}
                                >
                                  {variant}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                      <div className="space-y-0.5">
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
                              className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                                activeOpt ? 'bg-white/[0.12] font-semibold text-white' : 'text-white/80 hover:bg-white/[0.07] hover:text-white'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <ModelBrandIcon name={m.displayName} providerName={m.providerName} size="sm" />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 truncate text-[13px]">
                                    <span className="truncate">{formatCleanModelName(m.displayName)}</span>
                                    {m.kind === 'companion' && (
                                      <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${m.companionOnline ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/10 text-white/45'}`}>
                                        {m.companionOnline ? (isEn ? 'Online' : '在线') : (isEn ? 'Offline' : '离线')}
                                      </span>
                                    )}
                                  </div>
                                  <div className="truncate text-[10.5px] text-white/45">
                                    {m.providerName}{m.stateTag ? ` · ${m.stateTag}` : ''}
                                  </div>
                                </div>
                              </div>
                              {activeOpt && <span className="material-icons-round shrink-0 text-[16px] text-white">check</span>}
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-1.5 border-t border-white/[0.08] pt-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setLocalAiDrawerOpen(true);
                            setProfileDrawerOpen(false);
                            setComposerPopover('none');
                          }}
                          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-2.5 py-1.5 text-[11.5px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${servers.some((s) => s.online) ? 'bg-emerald-400' : 'bg-zinc-400'}`} />
                          <span className="material-icons-round text-[14px]">dns</span>
                          <span>{isEn ? 'Connect / Start Local AI' : '连接本地 AI / 一键启动本机模型'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {voiceRecording || voiceBusy ? (
                    /* ChatGPT-Style Live Audio Waveform & Transcribing Pill */
                    <div className="jy-voice-bar-in jy-glass-popover flex h-[54px] items-center gap-2.5 rounded-full px-2.5">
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
                    <div className="jy-popover-in jy-glass-popover absolute bottom-full left-0 z-30 mb-3 w-72 rounded-2xl p-2">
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
                            const next = !allowWebSearch;
                            setAllowWebSearch(next);
                            if (next && !harnessMode) {
                              setHarnessMode(true);
                              setHarnessRunMode('agent');
                            }
                            setToolsMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-sky-500">public</span>
                            <span className="font-medium">{isEn ? 'Web Search' : '联网搜索'}</span>
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${allowWebSearch ? 'bg-sky-500/15 text-sky-500' : 'text-[var(--muted-foreground)]'}`}>
                            {allowWebSearch ? (isEn ? 'ON' : '已开') : (isEn ? 'OFF' : '关')}
                          </span>
                        </button>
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
                            setToolsMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-indigo-500">travel_explore</span>
                            <span className="font-medium">{isEn ? 'Deep Research' : '深度研究'}</span>
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${deepResearchMode ? 'bg-indigo-500/15 text-indigo-500' : 'text-[var(--muted-foreground)]'}`}>
                            {deepResearchMode ? (isEn ? 'ON' : '已开') : (isEn ? 'OFF' : '关')}
                          </span>
                        </button>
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
                            setToolsMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-emerald-500">view_quilt</span>
                            <span className="font-medium">{isEn ? 'Canvas' : 'Canvas 画布'}</span>
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${canvasMode || Boolean(canvasDoc) ? 'bg-emerald-500/15 text-emerald-500' : 'text-[var(--muted-foreground)]'}`}>
                            {canvasMode || Boolean(canvasDoc) ? (isEn ? 'ON' : '已开') : (isEn ? 'OFF' : '关')}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStudyLearnMode((v) => !v);
                            setToolsMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-amber-400">school</span>
                            <span className="font-medium">{isEn ? 'Study & Learn' : '学习与引导模式'}</span>
                          </span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${studyLearnMode ? 'bg-amber-500/15 text-amber-400' : 'text-[var(--muted-foreground)]'}`}>
                            {studyLearnMode ? (isEn ? 'ON' : '已开') : (isEn ? 'OFF' : '关')}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setCustomInstructionsOpen(true);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--background)]"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="material-icons-round text-[17px] text-violet-400">tune</span>
                            <span className="font-medium">{isEn ? 'Custom Instructions' : '全局自定义指令'}</span>
                          </span>
                          <span className="text-[10px] text-[var(--muted-foreground)]">
                            {customInstructions.enabled ? (isEn ? 'Active' : '已启用') : (isEn ? 'Off' : '已关闭')}
                          </span>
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

                  {/* Floating Frosted Glass Pill Composer (Music Dock Aesthetic) */}
                  <div
                    className="rounded-[28px] bg-black/45 px-3 py-2 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] backdrop-blur-3xl ring-1 ring-white/15 transition-all duration-200 focus-within:bg-black/55 focus-within:ring-white/30"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/*,.pdf,.docx,.pptx,.xlsx,.xls,.rtf,.doc,.odt,.ods,.odp,.epub,.ipynb,.html,.htm,.xml,.txt,.md,.json,.csv,.tsv,.log,.py,.ts,.tsx,.js,.jsx,.java,.cpp,.c,.h,.rs,.go,.swift,.kt,.sql,.css,.scss,.tex,.yml,.yaml,.toml,.ini,.sh,.zsh,.heic,.heif,.avif,.gif,.bmp,.tiff,.tif,.svg,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        void handleFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                    />

                    {summaryBranch && conversations.some(c => c.id === summaryBranch.id) && (
                      <div className="mb-2 flex items-center gap-2 px-2 text-xs">
                        <button type="button" className="truncate text-indigo-300 hover:underline" onClick={() => {
                          switchConversation(summaryBranch.id);
                          setSummaryBranch(null);
                        }}>{isEn ? 'Open summary branch' : '打开摘要分支'} · {summaryBranch.title}</button>
                        <button type="button" className="ml-auto" aria-label={isEn ? 'Dismiss' : '关闭'} onClick={() => setSummaryBranch(null)}>×</button>
                      </div>
                    )}
                    {historyPanelOpen && selectedModel?.kind !== 'companion' && (
                      <section className="mb-2 rounded-2xl bg-white/[0.06] p-3 text-xs text-white/80">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{isEn ? 'History for next prompt' : '下次提问携带的历史'}</strong>
                          <span className="text-white/60">≈ {historyEstimate.toLocaleString()} tokens</span>
                          <button type="button" className="ml-auto" onClick={() => setHistoryPanelOpen(false)} aria-label={isEn ? 'Close' : '关闭'}>×</button>
                        </div>
                        <div className="my-2 max-h-[18vh] overflow-y-auto">
                          {nextHistory.map(m => (
                            <button type="button" key={m.id} className="flex w-full gap-2 rounded-lg px-1 py-1 text-left hover:bg-white/10" onClick={() => {
                              setInChatSearch(''); setInChatSearchOpen(false);
                              userScrolledUpRef.current = true;
                              requestAnimationFrame(() => document.querySelector('[data-history-message="' + CSS.escape(m.id) + '"]')?.scrollIntoView({ block: 'center' }));
                            }}>
                              <span className="w-8 shrink-0 text-indigo-300">{m.role === 'user' ? (isEn ? 'You' : '我') : 'AI'}</span>
                              <span className="truncate">{m.content || m.attachments?.[0]?.name || m.images?.[0]?.name}</span>
                            </button>
                          ))}
                          {!nextHistory.length && (isEn ? 'No prior messages' : '不携带历史消息')}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="flex items-center gap-2">
                            {isEn ? 'Prior turns' : '历史轮数'} {historyTurns}
                            <input type="range" className="w-24 accent-indigo-400" min={0} max={30} value={historyTurns} onChange={e => setHistoryTurns(Number(e.target.value))} />
                          </label>
                          <button type="button" disabled={loading || !active?.messages.length || active.messages.at(-1)?.isContextDivider}
                            className="rounded-full bg-white/10 px-3 py-1 disabled:opacity-40" onClick={insertContextDivider}>{isEn ? 'Reset history' : '重置上下文'}</button>
                          <button type="button" disabled={loading || compacting || eligibleHistory(active?.messages ?? [], harnessMode).length < 4}
                            className="rounded-full bg-white/10 px-3 py-1 disabled:opacity-40" onClick={() => void compactCurrentConversation()}>{isEn ? 'Summarize into new chat' : '另建摘要对话'}</button>
                        </div>
                        <p className="mt-2 text-[11px] text-white/55">{isEn ? 'History text estimate only. Instructions, images, tools and memory are separate.' : '仅估算历史文本。指令、图片、工具和记忆另计。'}</p>
                      </section>
                    )}
                    {/* DeepSeek / Codex Quick-Toggle Capsule Bar */}
                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-1.5">
                      {selectedModel?.kind !== 'companion' && (
                        <button type="button" aria-expanded={historyPanelOpen} onClick={() => setHistoryPanelOpen(v => !v)}
                          className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] text-white/75 hover:bg-white/15">
                          <span className="material-icons-round text-[14px]">history</span>
                          {isEn ? 'History' : '上下文'} · {nextHistory.length}
                        </button>
                      )}
                      <button
                        type="button"
                        data-no-focus-ring="true"
                        onClick={() => {
                          const turningOn = thinkingEffort === 'off';
                          setThinkingEffort(turningOn ? 'high' : 'off');
                          // Stay on the chosen endpoint/account. Official DeepSeek accepts thinking.type.
                          const profile = selectedModel?.profile;
                          if (profile && !/^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(profile.baseUrl)) {
                            const from = turningOn ? 'deepseek-chat' : 'deepseek-reasoner';
                            const to = turningOn ? 'deepseek-reasoner' : 'deepseek-chat';
                            const match = profile.model === from && modelOptions.find(o =>
                              o.profile?.baseUrl === profile.baseUrl && o.profile.model === to);
                            if (match) setSelectedKey(match.key);
                          }
                        }}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all ${
                          thinkingEffort !== 'off'
                            ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/40'
                            : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z" /><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z" /></svg>
                        <span>{isEn ? 'DeepThink' : '深度思考'}</span>
                      </button>

                      <button
                        type="button"
                        data-no-focus-ring="true"
                        onClick={() => {
                          const next = !allowWebSearch;
                          setAllowWebSearch(next);
                          if (next && !harnessMode) setHarnessMode(true);
                        }}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all ${
                          allowWebSearch
                            ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40'
                            : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>
                        <span>{isEn ? 'Search' : '联网搜索'}</span>
                      </button>

                      <button
                        type="button"
                        data-no-focus-ring="true"
                        onClick={() => setMentionOpen((v) => !v)}
                        className={`inline-flex items-center gap-0.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-all ${
                          mentionOpen
                            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                            : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <span>@ {isEn ? 'Context' : '引用'}</span>
                      </button>

                      <button
                        type="button"
                        data-no-focus-ring="true"
                        onClick={() => setArenaModalOpen(true)}
                        title={isEn ? 'Compare multiple models side-by-side' : '多模型并排对比 PK'}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--foreground)]/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)] transition-all hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)]"
                      >
                        <span>{isEn ? 'Compare' : '并排对比'}</span>
                      </button>

                      {activeProjectId && (() => {
                        const proj = aiProjects.find((p) => p.id === activeProjectId);
                        return proj ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-medium text-violet-300">
                            <span>{proj.name}</span>
                            <button type="button" onClick={() => setActiveProjectId(null)} className="ml-0.5 hover:text-white">×</button>
                          </span>
                        ) : null;
                      })()}
                      {studyLearnMode && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                          <span>{isEn ? 'Study & Learn' : '学习引导'}</span>
                          <button type="button" onClick={() => setStudyLearnMode(false)} className="ml-0.5 hover:text-white">×</button>
                        </span>
                      )}
                      {deepResearchMode && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-medium text-indigo-400">
                          <span>{isEn ? 'Deep Research' : '深度研究'}</span>
                          <button type="button" onClick={() => setDeepResearchMode(false)} className="ml-0.5 hover:text-white">×</button>
                        </span>
                      )}
                      {canvasMode && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">
                          <span>{isEn ? 'Canvas' : '画布'}</span>
                          <button type="button" onClick={() => setCanvasMode(false)} className="ml-0.5 hover:text-white">×</button>
                        </span>
                      )}
                    </div>

                    <div className="flex items-end gap-1.5">
                      <button
                        type="button"
                        data-no-focus-ring="true"
                        title={isEn ? 'Add files & tools' : '添加文件与工具'}
                        onClick={() => {
                          setComposerPopover('none');
                          setToolsMenuOpen((v) => !v);
                        }}
                        className={`jy-spring-btn mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors ${
                          toolsMenuOpen
                            ? 'bg-white text-zinc-950 shadow-sm'
                            : 'text-white/75 hover:bg-white/[0.1] hover:text-white'
                        }`}
                      >
                        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                          {toolsMenuOpen ? (
                            <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
                          ) : (
                            <path d="M10 4.2v11.6M4.2 10h11.6" />
                          )}
                        </svg>
                      </button>
                      <button
                        type="button"
                        data-no-focus-ring="true"
                        title={isEn ? 'Interactive STEM Labs (Instant Offline & AI)' : '交互式物理/数学实验室（一键直开）'}
                        onClick={() => setLabLauncherOpen(true)}
                        className="jy-spring-btn mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-indigo-300/85 transition-colors hover:bg-indigo-500/20 hover:text-indigo-200"
                      >
                        <span className="material-icons-round text-[18px]">tune</span>
                      </button>
                      <button
                        type="button"
                        data-no-focus-ring="true"
                        title={isEn ? 'Toggle Study & Learn Socratic Mode' : '一键切换学习与引导模式（Study & Learn）'}
                        onClick={() => setStudyLearnMode((v) => !v)}
                        className={`jy-spring-btn mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors ${
                          studyLearnMode
                            ? 'bg-amber-500/25 text-amber-300 ring-1 ring-amber-400/40'
                            : 'text-white/60 hover:bg-white/[0.1] hover:text-white'
                        }`}
                      >
                        <span className="material-icons-round text-[18px]">school</span>
                      </button>

                      <button
                        type="button"
                        data-no-focus-ring="true"
                        title={isEn ? 'Insert Context Clear Divider (⌘L)' : '插入上下文分割线（⌘L · 保留聊天记录但不发给 AI）'}
                        disabled={!active || active.messages.length === 0 || loading}
                        onClick={insertContextDivider}
                        className="jy-spring-btn mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--muted-foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] disabled:opacity-30"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h18" /><path d="M7 7l-4 5 4 5" /><path d="M17 7l4 5-4 5" /></svg>
                      </button>

                      <textarea
                        ref={composerTextareaRef}
                        data-no-focus-ring="true"
                        rows={1}
                        value={input}
                        onChange={(e) => {
                          const val = e.target.value;
                          setInput(val);
                          setMentionOpen(/(?:^|\s)@$/.test(val));
                          const el = e.currentTarget;
                          el.style.height = 'auto';
                          el.style.height = `${Math.min(200, Math.max(40, el.scrollHeight))}px`;
                        }}
                        onFocus={() => {
                          setComposerPopover('none');
                          setToolsMenuOpen(false);
                        }}
                        onPaste={handleComposerPaste}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l') {
                            e.preventDefault();
                            insertContextDivider();
                            return;
                          }
                          if (e.key === 'ArrowUp' && !input.trim() && active && !loading) {
                            const lastUser = [...active.messages].reverse().find((m) => m.role === 'user' && !m.isContextDivider);
                            if (lastUser) {
                              e.preventDefault();
                              setEditingMsgId(lastUser.id);
                              setEditingText(stripLegacyAttachmentDump(lastUser.content));
                              return;
                            }
                          }
                          if (e.key === 'Escape' && mentionOpen) {
                            e.preventDefault();
                            setMentionOpen(false);
                            return;
                          }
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
                        placeholder={loading || queueHead ? (isEn ? 'Queue a follow-up…' : '输入下一条消息，发送后排队…') : activePersona ? `${activePersona.avatar} 向「${activePersona.name}」提问…` : (isEn ? 'Ask anything' : '问点什么…')}
                        className="max-h-[200px] min-h-[40px] flex-1 resize-none border-0 bg-transparent px-1.5 py-2 text-[15px] leading-6 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 shadow-none outline-none ring-0 focus:border-0 focus:shadow-none focus:outline-none focus:ring-0"
                      />

                      <div className="mb-0.5 flex shrink-0 items-center gap-1">
                        {/* ChatGPT-Style Unified Model + Thinking Effort Pill */}
                        <button
                          type="button"
                          data-no-focus-ring="true"
                          onClick={() => {
                            setToolsMenuOpen(false);
                            setComposerPopover((p) => (p === 'none' ? 'effort' : 'none'));
                          }}
                          title={isEn ? 'Select model & thinking effort' : '切换模型与思考深度'}
                          className={`jy-spring-btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-all ${
                            composerPopover === 'effort' || composerPopover === 'models'
                              ? 'bg-white/[0.16] text-white ring-1 ring-white/25'
                              : 'bg-white/[0.07] text-white/85 ring-1 ring-white/[0.1] hover:bg-white/[0.13] hover:text-white'
                          }`}
                        >
                          <ModelBrandIcon name={selectedModel?.displayName} providerName={selectedModel?.providerName} size="xs" />
                          <span className="max-w-[130px] truncate font-semibold text-white">
                            {selectedModel
                              ? (selectedModel.kind === 'companion' && selectedModel.companionProvider && companionSubModelByProvider[selectedModel.companionProvider]
                                ? `${formatCleanModelName(selectedModel.displayName)} · ${companionSubModelByProvider[selectedModel.companionProvider]}`
                                : formatCleanModelName(selectedModel.displayName))
                              : 'AI'}
                          </span>
                          <span className={thinkingEffort !== 'off' ? 'text-sky-400' : 'text-white/50'}>
                            {thinkingEffort === 'off'
                              ? isEn ? 'Instant' : '极速'
                              : thinkingEffort === 'low'
                                ? isEn ? 'Low' : '轻度'
                                : thinkingEffort === 'medium'
                                  ? isEn ? 'Medium' : '中度'
                                  : isEn ? 'High' : '深度'}
                          </span>
                        </button>

                        {/* Built-in Whisper Mic Button (Dictation Mode) */}
                        <button
                          type="button"
                          data-no-focus-ring="true"
                          disabled={voiceBusy}
                          title={isEn ? 'Mic dictation (Built-in Whisper)' : '麦克风语音转写'}
                          onClick={() => void startVoiceRecording(false)}
                          className="jy-spring-btn grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--foreground)]/70 hover:bg-[var(--foreground)]/[0.07] hover:text-[var(--foreground)]"
                        >
                          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="7" y="2.8" width="6" height="9.4" rx="3" />
                            <path d="M4.5 9.8a5.5 5.5 0 0 0 11 0M10 15.3v2.4" />
                          </svg>
                        </button>

                        {/* Voice Live / Send Circular Action */}
                        {loading && (
                          <button
                            aria-label={isEn ? 'Stop generating' : '停止生成'}
                            type="button"
                            data-no-focus-ring="true"
                            onClick={() => abortRef.current?.abort()}
                            className="jy-spring-btn grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-zinc-950 shadow-[0_6px_18px_rgba(255,255,255,0.2)] hover:bg-white/90"
                          >
                            <span className="h-3 w-3 rounded-[2px] bg-current" />
                          </button>
                        )}
                        {input.trim() || attachments.length > 0 ? (
                          <button
                            disabled={parsingFiles || !selectedModel}
                            title={loading || queueHead ? (isEn ? 'Add to queue' : '加入待发队列') : (isEn ? 'Send' : '发送')}
                            type="button"
                            data-no-focus-ring="true"
                            onClick={() => {
                              setComposerPopover('none');
                              setToolsMenuOpen(false);
                              handleSend();
                            }}
                            className="jy-spring-btn grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-zinc-950 shadow-[0_6px_18px_rgba(255,255,255,0.2)] transition-opacity hover:bg-white/90"
                          >
                            <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M10 15.8V4.6M5.2 9.4 10 4.6l4.8 4.8" />
                            </svg>
                          </button>
                        ) : !loading && (
                          <button
                            type="button"
                            data-no-focus-ring="true"
                            disabled={voiceBusy && !voiceCallMode}
                            title={voiceCallMode ? (isEn ? 'Exit Voice Live' : '退出语音实时对话') : (isEn ? 'Voice Live (Hands-free)' : '实时语音对话')}
                            onClick={toggleVoiceCallMode}
                            className={`jy-spring-btn grid h-9 w-9 shrink-0 place-items-center rounded-full transition-all ${
                              voiceCallMode
                                ? 'bg-emerald-500 text-white shadow-[0_4px_14px_rgba(16,185,129,0.4)]'
                                : 'bg-[#3a83f7] text-white shadow-[0_2px_10px_rgba(58,131,247,0.35)] hover:opacity-90'
                            }`}
                          >
                            <svg width="17" height="17" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                              <rect x="3.5" y="8" width="2" height="4" rx="1" />
                              <rect x="7" y="5" width="2" height="10" rx="1" />
                              <rect x="10.5" y="3.5" width="2" height="13" rx="1" />
                              <rect x="14" y="6.5" width="2" height="7" rx="1" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Claude-Style Airy Quick Chips Below Composer (Empty State Only) */}
                  {!active?.messages.length && !activePersona && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {(isEn
                        ? [
                            { icon: 'tune', label: 'Interactive Visual', prompt: 'Explain with an inline interactive visualization (draggable sliders): ', mode: 'normal' as const },
                            { icon: 'travel_explore', label: 'Deep Research', prompt: 'Run a structured deep research summary on ', mode: 'research' as const },
                            { icon: 'code', label: 'Code', prompt: 'Build an interactive ', mode: 'canvas' as const },
                            { icon: 'school', label: 'Study Plan', prompt: 'Based on my timetable and due CUEs today, build an efficient evening review plan.', mode: 'normal' as const },
                            { icon: 'edit_note', label: 'Polish Writing', prompt: 'Review and upgrade this paragraph for clarity and natural tone:\n\n', mode: 'normal' as const },
                          ]
                        : [
                            { icon: 'tune', label: '交互式可视化', prompt: '用对话内交互式可视化（可拖动滑块）给我讲解：', mode: 'normal' as const },
                            { icon: 'travel_explore', label: '深度研究', prompt: '帮我做一份结构化深度研究：', mode: 'research' as const },
                            { icon: 'code', label: '写代码 / 画布', prompt: '用单个 HTML/SVG 页面做一个可交互演示：', mode: 'canvas' as const },
                            { icon: 'school', label: '今晚复习计划', prompt: '结合我今天的课表和待复习 CUE，帮我排一个今晚高效复习计划。', mode: 'normal' as const },
                            { icon: 'edit_note', label: '润色写作', prompt: '请帮我逐句润色并提升下面这段英文表达：\n\n', mode: 'normal' as const },
                          ]
                      ).map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => {
                            if (chip.mode === 'research') {
                              setDeepResearchMode(true);
                              setAllowWebSearch(true);
                              setHarnessMode(true);
                              setHarnessRunMode('agent');
                            } else if (chip.mode === 'canvas') {
                              setCanvasMode(true);
                            }
                            setInput(chip.prompt);
                            composerTextareaRef.current?.focus();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 py-1.5 text-xs font-medium text-white/75 backdrop-blur-xl ring-1 ring-white/10 transition-all hover:bg-white/14 hover:text-white"
                        >
                          <span className="material-icons-round text-[15px] opacity-75">{chip.icon}</span>
                          <span>{chip.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  </>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* ChatGPT-style Highlight-to-Quote Popover */}
          <SelectionQuotePopover
            containerRef={scrollBoxRef}
            isEn={isEn}
            onQuoteAsk={(txt) => {
              const quoted = txt.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
              setInput((prev) => (prev ? `${prev}\n\n${quoted}\n\n` : `${quoted}\n\n`));
              composerTextareaRef.current?.focus();
            }}
            onVisualizeSelection={(txt) => {
              const quoted = txt.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
              const prefix = isEn
                ? 'Explain this with an inline interactive visualization:'
                : '请用对话内交互式可视化帮我直观讲解这段内容：';
              setInput(`${prefix}\n${quoted}\n\n`);
              composerTextareaRef.current?.focus();
            }}
          />

          {/* ChatGPT-style Custom Instructions & Projects Modals */}
          <CustomInstructionsModal
            open={customInstructionsOpen}
            config={customInstructions}
            onSave={setCustomInstructions}
            onClose={() => setCustomInstructionsOpen(false)}
            isEn={isEn}
          />
          <ProjectManagerModal
            open={projectModalOpen}
            projects={aiProjects}
            editingId={editingProjectId}
            onSaveProjects={setAiProjects}
            onClose={() => setProjectModalOpen(false)}
            isEn={isEn}
          />
          <InteractiveLabLauncherModal
            open={labLauncherOpen}
            onClose={() => setLabLauncherOpen(false)}
            isEn={isEn}
            onInsertOfflineLab={(lab: LabCatalogEntry) => {
              if (!active) return;
              const fence = '```';
              const specJson = JSON.stringify(
                {
                  type: lab.type,
                  title: isEn ? lab.titleEn : lab.titleZh,
                  formula: lab.formula,
                  params: lab.params || {},
                  hint: isEn ? lab.descEn : lab.descZh,
                },
                null,
                2,
              );
              const instantMsg: Message = {
                id: `viz-${Date.now()}`,
                role: 'assistant',
                content: ['### ' + (isEn ? lab.titleEn : lab.titleZh), '', fence + 'jackyun-viz', specJson, fence].join('\n'),
                status: 'complete',
                modelName: isEn ? 'Interactive Lab (Offline)' : '交互式实验室（离线直开）',
                createdAt: new Date().toISOString(),
              };
              updateConversation(active.id, (c) => ({
                ...c,
                title: c.messages.length === 0 ? (isEn ? lab.titleEn : lab.titleZh) : c.title,
                messages: [...c.messages, instantMsg],
                updatedAt: new Date().toISOString(),
              }));
            }}
            onAskAiWithLab={(lab: LabCatalogEntry) => {
              handleSend(isEn ? lab.promptEn : lab.promptZh);
            }}
          />
          <HistorySearch
            open={historySearchOpen}
            isEn={isEn}
            conversations={conversations}
            onClose={() => setHistorySearchOpen(false)}
            onJump={jumpToChat}
          />
          <ChatCollection open={collectionOpen} onClose={() => setCollectionOpen(false)} isEn={isEn}
            collection={collection} conversations={conversations} onInsert={insertDraft} onJump={jumpToChat} />
          {quickOpen && <DesktopAiQuickPrompts isEn={isEn} onInsert={insertDraft} onClose={() => setQuickOpen(false)} />}
          {threadOpen && active && <ThreadTools key={active.id} chat={active} isEn={isEn} onClose={() => setThreadOpen(false)}
            onInsert={insertDraft} onJump={id => {
              jumpToChat(active, id);
              requestAnimationFrame(() => document.querySelector('[data-history-message="' + CSS.escape(id) + '"]')?.scrollIntoView({ block: 'center' }));
            }} />}
          <CommandPaletteModal
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            conversations={conversations}
            projects={aiProjects}
            onSelectConversation={(id) => {
              switchConversation(id);
            }}
            onSelectProject={(projectId) => {
              setActiveProjectId(projectId);
            }}
            onOpenLabOffline={(lab: LabCatalogEntry) => {
              if (!active) return;
              const fence = '```';
              const specJson = JSON.stringify(
                {
                  type: lab.type,
                  title: isEn ? lab.titleEn : lab.titleZh,
                  formula: lab.formula,
                  params: lab.params || {},
                  hint: isEn ? lab.descEn : lab.descZh,
                },
                null,
                2,
              );
              const instantMsg: Message = {
                id: `viz-${Date.now()}`,
                role: 'assistant',
                content: ['### ' + (isEn ? lab.titleEn : lab.titleZh), '', fence + 'jackyun-viz', specJson, fence].join('\n'),
                status: 'complete',
                modelName: isEn ? 'Interactive Lab (Offline)' : '交互式实验室（离线直开）',
                createdAt: new Date().toISOString(),
              };
              updateConversation(active.id, (c) => ({
                ...c,
                title: c.messages.length === 0 ? (isEn ? lab.titleEn : lab.titleZh) : c.title,
                messages: [...c.messages, instantMsg],
                updatedAt: new Date().toISOString(),
              }));
            }}
            quickActions={[
              { id: 'history-search', label: isEn ? 'Search all messages' : '搜索所有消息', sub: '⌘K', icon: 'manage_search', run: () => setHistorySearchOpen(true) },
              { id: 'saved-messages', label: isEn ? 'Saved messages' : '消息收藏夹', sub: '/saved', icon: 'bookmarks', run: () => setCollectionOpen(true) },
              { id: 'quick-prompts', label: isEn ? 'Prompt templates' : '常用指令模板', sub: '/prompts', icon: 'auto_awesome', run: () => setQuickOpen(true) },
              { id: 'thread-tools', label: isEn ? 'Organize & review' : '目录与复习', sub: '/thread', icon: 'view_list', run: () => setThreadOpen(true) },
              { id: 'new-chat', label: isEn ? 'New Chat' : '新建空白对话', sub: '⌘⇧O', icon: 'add_comment', run: () => createNewChat() },
              { id: 'temp-chat', label: isEn ? (tempChatMode ? 'Exit Temporary Chat' : 'Start Temporary Chat') : (tempChatMode ? '退出临时无痕对话' : '开启临时无痕对话'), sub: isEn ? 'No history saved' : '不写入历史与记忆', icon: 'visibility_off', run: () => toggleTemporaryChat() },
              { id: 'study-mode', label: isEn ? (studyLearnMode ? 'Disable Study & Learn Mode' : 'Enable Study & Learn Mode') : (studyLearnMode ? '关闭苏格拉底学习模式' : '开启苏格拉底学习模式'), sub: isEn ? 'Socratic guided hints' : '分步引导、不直接剧透答案', icon: 'school', run: () => setStudyLearnMode((v) => !v) },
              { id: 'labs', label: isEn ? 'Interactive STEM Labs (12)' : '交互式数理实验室（12 个）', sub: isEn ? 'Instant offline simulations' : '零延迟本地交互仿真', icon: 'science', run: () => setLabLauncherOpen(true) },
              { id: 'custom-instructions', label: isEn ? 'Custom Instructions' : '个性化自定义指令', sub: isEn ? 'Profile & reply style' : '全局背景与回复风格', icon: 'tune', run: () => setCustomInstructionsOpen(true) },
              { id: 'projects', label: isEn ? 'Manage Projects' : '管理项目空间 (Projects)', sub: isEn ? 'Subject-scoped workspaces' : '按学科隔离对话与指令', icon: 'folder', run: () => { setEditingProjectId(null); setProjectModalOpen(true); } },
              { id: 'memory', label: isEn ? 'Long-term Memory' : '长期记忆管理', sub: isEn ? 'View or edit saved facts' : '查看或编辑 AI 记住的偏好', icon: 'psychology', run: () => setMemoryModalOpen(true) },
              { id: 'arena', label: isEn ? 'Multi-Model Arena' : '多模型并发对比 (Arena)', sub: isEn ? 'Compare answers side-by-side' : '同时对比多个模型回答', icon: 'compare', run: () => setArenaModalOpen(true) },
              { id: 'export-md', label: isEn ? 'Export Active Chat as Markdown' : '导出当前对话为 Markdown', icon: 'download', run: () => exportActiveMarkdown() },
              { id: 'export-pdf', label: isEn ? 'Print / Save Active Chat as PDF' : '打印 / 另存当前对话为 PDF', icon: 'picture_as_pdf', run: () => { if (active) exportConversationToPrintPdf(active.title, active.messages, isEn); } },
            ]}
            isEn={isEn}
          />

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
            <aside className="jy-glass-surface m-2.5 ml-0 w-80 shrink-0 overflow-y-auto rounded-[24px] p-4 space-y-5 ring-1 ring-white/[0.1] shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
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
                      className={`rounded-full px-2.5 py-1 text-[11px] transition-all ${
                        systemPrompt === r.prompt
                          ? 'bg-white font-semibold text-zinc-950 shadow-sm'
                          : 'bg-white/[0.06] text-white/70 ring-1 ring-white/[0.09] hover:bg-white/[0.12] hover:text-white'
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
                    min={0}
                    max={30}
                    step={1}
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
                    className="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-sm hover:bg-white/90"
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
            className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-zinc-950 shadow-sm hover:bg-white/90"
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
      <DesktopAiGoalsPanel open={goalsPanelOpen} onClose={() => setGoalsPanelOpen(false)} />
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
      {/* @ Mention Quick-Context Popover (Codex / Cursor style) */}
      {mentionOpen && (
        <div className="fixed bottom-24 left-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 rounded-2xl bg-[var(--card)]/95 p-2 shadow-2xl ring-1 ring-white/[0.12] backdrop-blur-2xl">
          <div className="flex items-center justify-between px-2.5 py-1 text-[10.5px] font-semibold text-[var(--muted-foreground)]">
            <span>{isEn ? 'Quick @ Mention Context' : '@ 快捷挂载上下文'}</span>
            <button type="button" onClick={() => setMentionOpen(false)} className="hover:text-[var(--foreground)]">Esc</button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {[
              { label: isEn ? '@Today Timetable' : '@今日课表', prompt: '请先读取我今天的课表，' },
              { label: isEn ? '@Today Tasks' : '@今日待办任务', prompt: '请先查看我今天的待办任务，' },
              { label: isEn ? '@CUE Wrongbook' : '@CUE 错题库', prompt: '请检索我的本地 CUE 错题库，' },
              { label: isEn ? '@Workspace Files' : '@本地工作区文件', prompt: '请列出并查看我当前授权工作区的文件，' },
              { label: isEn ? '@Knowledge Base' : '@知识库文档 (RAG)', action: () => { toggleRagEnabled(true); setRagModalOpen(true); } },
              { label: isEn ? '@Study Notes' : '@本地学习笔记', prompt: '请读取我的本地学习笔记列表，' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setMentionOpen(false);
                  if (item.action) {
                    setInput((prev) => prev.replace(/@$/, ''));
                    item.action();
                  } else if (item.prompt) {
                    setInput((prev) => `${prev.replace(/@$/, '')}${item.prompt}`);
                    composerTextareaRef.current?.focus();
                  }
                }}
                className="flex items-center rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08]"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Full-Screen Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 p-6 backdrop-blur-md"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-h-[90vh] max-w-[92vw]" onClick={(e) => e.stopPropagation()}>
            <img
              src={lightboxImage.dataUrl}
              alt={lightboxImage.name}
              className="max-h-[86vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl ring-1 ring-white/15"
            />
            <div className="mt-2 flex items-center justify-between text-xs text-white/80">
              <span className="truncate">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25"
              >
                {isEn ? 'Close' : '关闭'}
              </button>
            </div>
          </div>
        </div>
      )}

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
