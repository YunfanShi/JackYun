'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { useLanguage } from '@/components/language-provider';
import { workspaceStorage } from '@/lib/sync/repository';
import { readAiStream } from '@/lib/ai-stream';
import DesktopMarkdownRenderer from './desktop-markdown-renderer';
import { humanizeToolName } from './desktop-tool-feedback';
import { MAX_IMAGE_BYTES, WebSourcesBar, readImageAsOptimizedDataUrl } from './desktop-ai-workspace-utils';
import { formatCustomInstructionsPrompt, loadCustomInstructions } from './desktop-ai-openai-parity';
import { useSmoothAiProgress } from '@/components/ui/ai-progress-bar';
import { useDesktopLiveActivity } from '@/lib/desktop-live-activities';
import { getSavedBuiltinWhisperModel, transcribeWithBuiltinWhisper } from '@/lib/learning/local-whisper-stt';
import { rankLocalModelsForTask } from '@/lib/learning/local-model-router';
import { speakWithConfig, stopSpeaking } from '@/lib/tts-config';
import { buildAiHelpKnowledgeContext } from '@/lib/desktop-help-knowledge';
import {
  DESKTOP_AI_CONTEXT_EVENT,
  normalizeScopeKey,
  resolvePageAiProfile,
  resolveScopeQuickChips,
  shouldResetAiThread,
  type DesktopAiContextDetail,
  type DesktopAiContextKind,
} from '@/lib/desktop-ai-context';

export const OPEN_DESKTOP_AI_WIDGET_EVENT = 'jackyun-desktop-ai-ask';

export interface DesktopAiAskDetail {
  prompt?: string;
  context?: string;
  contextLabel?: string;
  autoSend?: boolean;
  mode?: 'ask' | 'explain' | 'cue' | 'practice' | 'summary';
  scopeKey?: string;
  kind?: DesktopAiContextKind;
  subject?: string;
  unit?: string;
}

export function dispatchDesktopAiAsk(detail: DesktopAiAskDetail = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<DesktopAiAskDetail>(OPEN_DESKTOP_AI_WIDGET_EVENT, { detail }));
}

type ThinkingEffort = 'off' | 'low' | 'medium' | 'high';
type QuickModelKind = 'local' | 'profile' | 'companion';

const DEFAULT_MODEL_STORAGE_KEY = 'jackyun-ai-default-model-v1';
const COMPANION_SUBMODELS_STORAGE_KEY = 'jackyun-ai-companion-submodels-v1';
const COMPANION_CLOUD_PROVIDERS: Array<{ id: string; name: string }> = [
  { id: 'gemini', name: 'Gemini' },
  { id: 'chatgpt', name: 'ChatGPT' },
  { id: 'claude', name: 'Claude' },
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'qwen', name: 'Qwen' },
  { id: 'perplexity', name: 'Perplexity' },
];

interface LocalModel {
  id: string;
  modelSpec: string;
  providerName: string;
  kind: QuickModelKind;
  loaded?: boolean;
  visionCapability: 'yes' | 'no' | 'unknown';
  companionProvider?: string;
  companionOnline?: boolean;
  companionTabOpen?: boolean;
}

interface QuickToolTraceItem {
  call: { name: string; arguments?: Record<string, unknown> };
  output: {
    tool?: string;
    pendingApproval?: boolean;
    approvalId?: string;
    approvalKind?: 'read' | 'write' | 'command';
    rejected?: boolean;
    blocked?: boolean;
    error?: string;
    message?: string;
    summary?: string;
    result?: unknown;
    [key: string]: unknown;
  };
  durationMs?: number;
}

interface QuickMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  quotedText?: string;
  thinking?: string;
  images?: Array<{ name: string; dataUrl: string }>;
  toolTrace?: QuickToolTraceItem[];
  agentStatus?: string;
  createdAt: string;
  contextLabel?: string;
  status?: 'streaming' | 'done' | 'error' | 'aborted';
}

interface SelectionPopoverState {
  text: string;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

function splitThinking(raw: string): { thinking: string; answer: string; inThink: boolean } {
  if (!raw) return { thinking: '', answer: '', inThink: false };
  const closeIdx = raw.indexOf('</think>');
  const openIdx = raw.indexOf('<think>');
  if (openIdx !== -1 && closeIdx !== -1 && closeIdx > openIdx) {
    const thinking = raw.slice(openIdx + 7, closeIdx).trim();
    const answer = (raw.slice(0, openIdx) + raw.slice(closeIdx + 8)).trim();
    return { thinking, answer, inThink: false };
  }
  if (openIdx !== -1 && closeIdx === -1) {
    return {
      thinking: raw.slice(openIdx + 7).trim(),
      answer: raw.slice(0, openIdx).trim(),
      inThink: true,
    };
  }
  if (closeIdx !== -1) {
    return {
      thinking: raw.slice(0, closeIdx).trim(),
      answer: raw.slice(closeIdx + 8).trim(),
      inThink: false,
    };
  }
  return { thinking: '', answer: raw, inThink: false };
}

function captureVisiblePageContext(
  pathname: string,
  isEn = false,
): { label: string; text: string; kind: DesktopAiContextKind; scopeKey: string } {
  const profile = resolvePageAiProfile(pathname, isEn);
  const routeScope = normalizeScopeKey(profile.routeKey || `route:${pathname || '/'}`);
  const baseLabel = profile.label;
  if (typeof document === 'undefined') {
    return { label: baseLabel, text: '', kind: 'page', scopeKey: routeScope };
  }

  // 1. If fullscreen CUE Study Page is active, extract the current card directly
  const cueStage = document.querySelector<HTMLElement>('[data-cue-study-page]');
  if (cueStage) {
    const priority = cueStage.querySelector<HTMLElement>('[data-cue-priority]')?.innerText?.trim() || '';
    const recall = cueStage.querySelector<HTMLElement>('[data-cue-recall]')?.innerText?.trim()
      || cueStage.querySelector<HTMLElement>('[data-cue-definition]')?.innerText?.trim()
      || cueStage.querySelector<HTMLElement>('[aria-label="触屏学习卡片"]')?.innerText?.trim()
      || '';
    const snippet = [priority, recall].filter(Boolean).join('\n').slice(0, 1800);
    if (snippet) {
      return {
        label: isEn ? 'Current CUE Card' : '当前 CUE 复习卡片',
        text: snippet,
        kind: 'cue',
        scopeKey: routeScope,
      };
    }
  }

  // 2. Otherwise read the main heading and visible page excerpt
  const mainEl = document.querySelector<HTMLElement>('[data-portal-main]');
  const heading = mainEl?.querySelector<HTMLElement>('h1, h2')?.innerText?.trim() || '';
  const bodySnippet = (mainEl?.innerText || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  const label = baseLabel || heading || (isEn ? 'Current Page' : '当前页面');
  const headerLine = heading && heading !== label
    ? (isEn ? `Current page: ${label} (${heading})` : `当前所在页面：${label}（${heading}）`)
    : (isEn ? `Current page: ${label}` : `当前所在页面：${label}`);
  const text = bodySnippet ? `${headerLine}\n${bodySnippet}` : headerLine;
  return { label, text, kind: 'page', scopeKey: routeScope };
}

function isEditableElement(node: Node | null): boolean {
  if (!node) return false;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  if (!el) return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable="true"], [data-desktop-ai-widget]'));
}

export default function DesktopAiEverywhere({
  embedded = false,
  initialPrompt = '',
  initialContext = '',
  initialContextLabel = '',
}: {
  embedded?: boolean;
  initialPrompt?: string;
  initialContext?: string;
  initialContextLabel?: string;
}) {
  const pathname = usePathname() || '';
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const isOnAiPage = !embedded && pathname.startsWith('/ai');

  const [open, setOpen] = useState(embedded);
  const [widgetVisible, setWidgetVisible] = useState(embedded);
  useEffect(() => {
    if (open) {
      setWidgetVisible(true);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setWidgetVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setWidgetVisible(false), 160);
    return () => window.clearTimeout(timer);
  }, [open]);
  const [selectionBar, setSelectionBar] = useState<SelectionPopoverState | null>(null);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>('off');
  const [loadingModels, setLoadingModels] = useState(false);
  const [wakingLocalAi, setWakingLocalAi] = useState(false);
  const [localWakeNotice, setLocalWakeNotice] = useState('');
  const [modelScanFailed, setModelScanFailed] = useState(false);
  const modelScanPending = useRef(false);
  const [vaultNotes, setVaultNotes] = useState<Array<{ filename: string; title: string }>>([]);
  const [notePickerOpen, setNotePickerOpen] = useState(false);

  const [contextText, setContextText] = useState(initialContext);
  const [contextLabel, setContextLabel] = useState(initialContextLabel || (initialContext ? '选中内容' : ''));
  const [attachContext, setAttachContext] = useState(Boolean(initialContext));
  const [contextMeta, setContextMeta] = useState<{ subject?: string; unit?: string }>({});
  const [boundScopeKind, setBoundScopeKind] = useState<DesktopAiContextKind>('page');
  const activeScopeKeyRef = useRef<string>(normalizeScopeKey(`route:${pathname || '/'}`));
  const explicitScopeRef = useRef<DesktopAiContextDetail | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const messagesCountRef = useRef(0);

  const [input, setInput] = useState(initialPrompt);
  const [attachedImages, setAttachedImages] = useState<Array<{ name: string; dataUrl: string }>>([]);
  const [messages, setMessages] = useState<QuickMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const lastStreamingMsg = streaming ? messages[messages.length - 1] : null;
  const quickAiStage: 1 | 2 | 3 = !streaming
    ? 1
    : lastStreamingMsg?.content
      ? 3
      : lastStreamingMsg?.thinking
        ? 2
        : 1;
  const quickAiSmooth = useSmoothAiProgress(
    streaming,
    quickAiStage === 1 ? 12 : quickAiStage === 2 ? 32 : 55,
    quickAiStage === 1 ? 30 : quickAiStage === 2 ? 68 : 95,
  );
  const quickAiIslandActivity = useMemo(() => {
    if (!streaming) return null;
    return {
      label: quickAiStage === 2 ? (isEn ? 'Quick AI Thinking' : 'AI 快问思考中') : (isEn ? 'Quick AI Replying' : 'AI 快问生成中'),
      subtitle: contextLabel || (isEn ? 'Floating Quick AI' : '悬浮快问'),
      pct: quickAiSmooth.percent,
      path: '/ai',
    };
  }, [contextLabel, isEn, quickAiSmooth.percent, quickAiStage, streaming]);
  useDesktopLiveActivity('ai', quickAiIslandActivity);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [expandedThinkIds, setExpandedThinkIds] = useState<Record<string, boolean>>({});
  const [agentMode, setAgentMode] = useState(true);
  const [allowWebSearch, setAllowWebSearch] = useState(false);
  const [permissionMode, setPermissionMode] = useState<'review' | 'auto' | 'turbo'>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('jackyun_ai_permission_mode_v1') : '';
      if (saved === 'review' || saved === 'auto' || saved === 'turbo') return saved;
    } catch {}
    return 'auto';
  });
  const [approvingToolKey, setApprovingToolKey] = useState<string | null>(null);
  const sessionIdRef = useRef<string>(`quick-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  // Inline "Save as CUE" form inside the floating widget (no page navigation!)
  const [cueDraft, setCueDraft] = useState<{
    open: boolean;
    subjectName: string;
    unit: string;
    prompt: string;
    answer: string;
    saving: boolean;
  }>({ open: false, subjectName: '', unit: '', prompt: '', answer: '', saving: false });

  // Draggable floating position (anchored bottom-right by default)
  const [pos, setPos] = useState<{ right: number; bottom: number }>({ right: 20, bottom: 84 });
  const dragRef = useRef<{ startX: number; startY: number; startRight: number; startBottom: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const userScrolledUpRef = useRef(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Microphone Dictation & Full-Duplex Voice Conversation Mode
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voicePhase, setVoicePhase] = useState<'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'>('idle');
  const [voiceHint, setVoiceHint] = useState('');
  const voiceModeRef = useRef(false);
  const voiceCancelledRef = useRef(false);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceVadCleanupRef = useRef<(() => void) | null>(null);
  const sendMessageRef = useRef<((overridePrompt?: string) => Promise<void>) | null>(null);
  const prevStreamingForVoiceRef = useRef(false);

  useEffect(() => { voiceModeRef.current = voiceMode; }, [voiceMode]);

  const cleanupQuickVoice = useCallback(() => {
    if (voiceVadCleanupRef.current) {
      voiceVadCleanupRef.current();
      voiceVadCleanupRef.current = null;
    }
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    }
  }, []);

  const stopQuickVoiceRecording = useCallback((cancel = false) => {
    if (cancel) voiceCancelledRef.current = true;
    setVoiceRecording(false);
    const rec = voiceRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        cleanupQuickVoice();
      }
    } else {
      cleanupQuickVoice();
    }
  }, [cleanupQuickVoice]);

  const speakQuickReply = useCallback((rawText: string, onDone?: () => void) => {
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
    setVoicePhase('speaking');
    setVoiceHint(isEn ? '🔊 Speaking reply…' : '🔊 AI 语音播报中…');
    speakWithConfig(
      clean,
      undefined,
      () => {
        if (voiceModeRef.current) {
          onDone?.();
        } else {
          setVoicePhase('idle');
          setVoiceHint('');
        }
      },
    );
  }, [isEn]);

  const startQuickVoiceRecording = useCallback(async (autoSend = false) => {
    if (voiceRecording || voiceTranscribing) return;
    stopSpeaking();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      voiceCancelledRef.current = false;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      voiceChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };

      if (autoSend) {
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            src.connect(analyser);
            const buf = new Uint8Array(analyser.fftSize);
            let heardSpeech = false;
            let lastSpeechAt = Date.now();
            const startedAt = Date.now();
            const timer = window.setInterval(() => {
              if (!voiceModeRef.current) return;
              analyser.getByteTimeDomainData(buf);
              let sumSq = 0;
              for (let i = 0; i < buf.length; i += 1) {
                const v = (buf[i] - 128) / 128;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / buf.length);
              const nowTs = Date.now();
              if (rms > 0.025) {
                heardSpeech = true;
                lastSpeechAt = nowTs;
              }
              if ((heardSpeech && nowTs - lastSpeechAt >= 1750) || nowTs - startedAt >= 35_000) {
                stopQuickVoiceRecording(false);
              }
            }, 140);
            voiceVadCleanupRef.current = () => {
              window.clearInterval(timer);
              void ctx.close().catch(() => {});
            };
          }
        } catch {
          // Continue without VAD
        }
      }

      recorder.onstop = () => {
        cleanupQuickVoice();
        setVoiceRecording(false);
        if (voiceCancelledRef.current) {
          voiceChunksRef.current = [];
          setVoiceTranscribing(false);
          setVoicePhase('idle');
          setVoiceHint('');
          return;
        }
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];
        if (!blob.size) {
          if (voiceModeRef.current) setVoicePhase('idle');
          return;
        }
        setVoiceTranscribing(true);
        if (voiceModeRef.current) setVoicePhase('transcribing');
        setVoiceHint(isEn ? '⏳ Transcribing with built-in Whisper…' : '⏳ 内置 Whisper 本地转写中…');
        void transcribeWithBuiltinWhisper(blob, {
          modelId: getSavedBuiltinWhisperModel('fast'),
          useMirror: true,
          language: 'auto',
        })
          .then((txt) => {
            if (voiceCancelledRef.current) return;
            const cleaned = String(txt || '').trim();
            if (!cleaned) {
              setVoiceHint(isEn ? 'No speech detected.' : '未识别到有效语音。');
              if (voiceModeRef.current) setVoicePhase('idle');
              return;
            }
            if (autoSend || voiceModeRef.current) {
              setVoicePhase('thinking');
              setVoiceHint(isEn ? '🧠 Sending to AI…' : '🧠 已识别，正在发给 AI…');
              void sendMessageRef.current?.(cleaned);
            } else {
              setInput((prev) => (prev.trim() ? `${prev.trim()} ${cleaned}` : cleaned));
              setVoiceHint(isEn ? '✓ Transcribed to input.' : '✓ 语音已转写到输入框');
              inputRef.current?.focus();
            }
          })
          .catch((err) => {
            if (!voiceCancelledRef.current) {
              setError(err instanceof Error ? err.message : (isEn ? 'Speech recognition failed' : '语音识别失败'));
              setVoiceHint('');
            }
            if (voiceModeRef.current) setVoicePhase('idle');
          })
          .finally(() => {
            setVoiceTranscribing(false);
          });
      };

      voiceRecorderRef.current = recorder;
      recorder.start(100);
      setVoiceRecording(true);
      if (autoSend || voiceModeRef.current) {
        setVoicePhase('listening');
        setVoiceHint(isEn ? '🗣️ Listening (pause to send)…' : '🗣️ 语音模式聆听中（说完停顿自动发送）…');
      } else {
        setVoiceHint(isEn ? '🎙️ Recording… tap mic again to transcribe' : '🎙️ 录音中…说完再次点击麦克风转写');
      }
    } catch {
      cleanupQuickVoice();
      setError(isEn ? 'Microphone permission required.' : '请先允许 JackYun Desktop 访问麦克风权限。');
      if (voiceModeRef.current) setVoicePhase('idle');
    }
  }, [cleanupQuickVoice, isEn, stopQuickVoiceRecording, voiceRecording, voiceTranscribing]);

  const stopQuickVoiceMode = useCallback(() => {
    voiceModeRef.current = false;
    setVoiceMode(false);
    setVoicePhase('idle');
    setVoiceHint('');
    stopQuickVoiceRecording(true);
    stopSpeaking();
  }, [stopQuickVoiceRecording]);

  const toggleQuickVoiceMode = useCallback(() => {
    if (voiceModeRef.current) {
      stopQuickVoiceMode();
      return;
    }
    voiceModeRef.current = true;
    setVoiceMode(true);
    setError('');
    void startQuickVoiceRecording(true);
  }, [startQuickVoiceRecording, stopQuickVoiceMode]);

  useEffect(() => {
    return () => {
      voiceModeRef.current = false;
      cleanupQuickVoice();
      stopSpeaking();
      try {
        if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
          voiceRecorderRef.current.stop();
        }
      } catch {}
    };
  }, [cleanupQuickVoice]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600);
  }, []);

  const companionSessionRef = useRef<{ provider: string; url: string }>({ provider: '', url: '' });
  const activeCompanionReqIdRef = useRef<string>('');

  const pickDefaultModel = useCallback((list: LocalModel[]): LocalModel | null => {
    if (!list.length) return null;
    try {
      const saved = workspaceStorage.getItem(DEFAULT_MODEL_STORAGE_KEY) || '';
      if (saved) {
        const matched = list.find((m) => m.modelSpec === saved);
        if (matched) return matched;
      }
    } catch {}
    return (
      list.find((m) => m.kind === 'local' && m.loaded)
      || list.find((m) => m.kind === 'profile')
      || list.find((m) => m.kind === 'companion' && m.companionTabOpen)
      || list.find((m) => m.kind === 'companion' && m.companionOnline)
      || list[0]
    );
  }, []);

  const handleSelectModel = useCallback((nextSpec: string) => {
    setSelectedModelKey(nextSpec);
    try {
      if (nextSpec) workspaceStorage.setItem(DEFAULT_MODEL_STORAGE_KEY, nextSpec);
    } catch {}
  }, []);

  const fetchAllModels = useCallback(async (autoStartLocal = false): Promise<LocalModel[]> => {
    const signal = AbortSignal.timeout(autoStartLocal ? 20_000 : 10_000);
    const discoverUrl = autoStartLocal
      ? '/__desktop/v1/local-ai/discover?autoStart=1&probe=1'
      : '/__desktop/v1/local-ai/discover?probe=1';
    const [discRes, profRes, compRes] = await Promise.all([
      fetch(discoverUrl, { cache: 'no-store', signal }).catch(() => null),
      fetch('/__desktop/v1/local-ai/profiles', { cache: 'no-store', signal }).catch(() => null),
      fetch('/__desktop/v1/companion/web-ai/status', { cache: 'no-store', signal }).catch(() => null),
    ]);
    const discovery = discRes?.ok ? await discRes.json().catch(() => null) : null;
    const profiles = profRes?.ok ? await profRes.json().catch(() => null) : null;
    const compStatus = compRes?.ok ? await compRes.json().catch(() => null) : null;
    const discoveryAvailable = Array.isArray(discovery?.result?.servers);
    const list: LocalModel[] = [];
    if (discoveryAvailable) {
      for (const model of rankLocalModelsForTask(discovery.result.servers, 'deep-chat', '').models) {
        list.push({
          id: model.id,
          modelSpec: `local::${model.port}::${model.protocol}::${model.id}`,
          providerName: `${model.serverName} :${model.port}`,
          kind: 'local',
          loaded: model.loaded,
          visionCapability: model.visionCapability,
        });
      }
    }
    if (Array.isArray(profiles?.result?.profiles)) {
      const profs = profiles.result.profiles;
      for (const prof of profs) {
        if (!prof?.baseUrl || (!prof.hasApiKey && !prof.apiKey)) continue;
        list.push({
          id: prof.model || prof.name,
          modelSpec: `profile::${prof.id}`,
          providerName: prof.name,
          kind: 'profile',
          loaded: true,
          visionCapability: prof.visionCapability === 'yes' || prof.visionCapability === 'no' ? prof.visionCapability : 'unknown',
        });
      }
    }
    const companionOnline = Boolean(compStatus?.ok && compStatus?.companionOnline);
    const openProviders: string[] = Array.isArray(compStatus?.openProviders)
      ? compStatus.openProviders.map((item: unknown) => String(item || '').toLowerCase())
      : [];
    for (const provider of COMPANION_CLOUD_PROVIDERS) {
      const tabOpen = openProviders.includes(provider.id);
      list.push({
        id: provider.name,
        modelSpec: `companion::${provider.id}`,
        providerName: companionOnline ? (isEn ? 'Cloud Relay' : '云端中转') : (isEn ? 'Cloud Relay (Offline)' : '云端中转·未连'),
        kind: 'companion',
        loaded: companionOnline && tabOpen,
        visionCapability: 'no',
        companionProvider: provider.id,
        companionOnline,
        companionTabOpen: tabOpen,
      });
    }
    return list;
  }, [isEn]);

  const loadModels = useCallback(async (autoStartLocal = false): Promise<LocalModel[]> => {
    if (modelScanPending.current && !autoStartLocal) return [];
    modelScanPending.current = true;
    setLoadingModels(true);
    if (autoStartLocal) setWakingLocalAi(true);
    setModelScanFailed(false);
    try {
      const list = await fetchAllModels(autoStartLocal);
      setModels(list);
      if (list.length > 0) {
        setSelectedModelKey((prev) => {
          if (autoStartLocal) {
            const firstLocal = list.find((m) => m.kind === 'local' && m.loaded) || list.find((m) => m.kind === 'local');
            if (firstLocal) return firstLocal.modelSpec;
          }
          if (prev && list.some((m) => m.modelSpec === prev)) return prev;
          return pickDefaultModel(list)?.modelSpec || list[0].modelSpec;
        });
      }
      if (autoStartLocal) {
        const foundLocal = list.some((m) => m.kind === 'local');
        setLocalWakeNotice(
          foundLocal
            ? (isEn ? 'Local AI server connected — Agent mode ready.' : '本机模型已就绪，已切换到本地 Agent 模式。')
            : (isEn ? 'No local server detected. Launch Ollama or LM Studio, or add an API Key in Workspace.' : '未检测到运行中的 Ollama / LM Studio，请先打开本地模型服务或在工作台配置云端 API Key。'),
        );
        window.setTimeout(() => setLocalWakeNotice(''), 5200);
      }
      return list;
    } catch {
      setModelScanFailed(true);
      return [];
    } finally {
      modelScanPending.current = false;
      setLoadingModels(false);
      if (autoStartLocal) setWakingLocalAi(false);
    }
  }, [fetchAllModels, isEn, pickDefaultModel]);

  useEffect(() => {
    if (open) void loadModels();
  }, [open, loadModels]);

  const activeModel = useMemo(() => {
    if (!models.length) return null;
    const found = models.find((m) => m.modelSpec === selectedModelKey);
    return found || pickDefaultModel(models) || models[0];
  }, [models, pickDefaultModel, selectedModelKey]);

  useEffect(() => {
    const el = listRef.current;
    if (el && !userScrolledUpRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, streaming]);

  messagesCountRef.current = messages.length;

  const stopGeneration = useCallback(() => {
    if (activeCompanionReqIdRef.current) {
      const reqId = activeCompanionReqIdRef.current;
      activeCompanionReqIdRef.current = '';
      void fetch('/__desktop/v1/companion/web-ai/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: reqId }),
      }).catch(() => {});
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
  }, []);

  const resetThreadForScope = useCallback((
    nextScopeKey: string,
    nextLabel: string,
    opts?: { silent?: boolean; notifyToast?: boolean },
  ) => {
    const hadMessages = messagesCountRef.current > 0;
    if (activeCompanionReqIdRef.current) {
      const reqId = activeCompanionReqIdRef.current;
      activeCompanionReqIdRef.current = '';
      void fetch('/__desktop/v1/companion/web-ai/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: reqId }),
      }).catch(() => {});
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    companionSessionRef.current = { provider: '', url: '' };
    setStreaming(false);
    setMessages([]);
    setAttachedImages([]);
    setError('');
    setExpandedThinkIds({});
    sessionIdRef.current = `quick-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setCueDraft((prev) => (prev.open ? { ...prev, open: false, saving: false } : prev));
    userScrolledUpRef.current = false;
    setShowJumpBottom(false);
    activeScopeKeyRef.current = nextScopeKey;
    if (!opts?.silent && opts?.notifyToast && hadMessages && nextLabel) {
      showToast(
        isEn
          ? `Switched to "${nextLabel}" · chat cleared`
          : `已切换至「${nextLabel}」，对话已自动清空`,
      );
    }
  }, [isEn, showToast]);

  const handleImageFiles = useCallback(async (files: FileList | File[] | null) => {
    if (!files) return;
    const isImageLike = (f: File) =>
      f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|heic|heif|svg)$/i.test(f.name || '');
    const arr = Array.from(files).filter(isImageLike).slice(0, 10);
    if (arr.length === 0) return;
    const readOne = async (file: File): Promise<{ name: string; dataUrl: string } | null> => {
      if (file.size > MAX_IMAGE_BYTES) {
        setError(`图片「${file.name}」超过 100 MB 上限`);
        return null;
      }
      const url = await readImageAsOptimizedDataUrl(file);
      return url ? { name: file.name || `screenshot-${Date.now()}.png`, dataUrl: url } : null;
    };
    const loaded = (await Promise.all(arr.map(readOne))).filter(Boolean) as Array<{ name: string; dataUrl: string }>;
    if (loaded.length > 0) {
      setAttachedImages((prev) => [...prev, ...loaded].slice(0, 10));
      setError('');
      userScrolledUpRef.current = false;
      setShowJumpBottom(false);
    }
  }, []);

  const sendMessage = useCallback(async (
    overridePrompt?: string,
    overrideContext?: { text: string; label: string },
    opts?: { freshThread?: boolean },
  ) => {
    const freshThread = Boolean(opts?.freshThread);
    if (freshThread && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    const rawPrompt = (overridePrompt ?? input).trim();
    const imgsForMsg = overridePrompt ? [] : attachedImages;
    const effectiveCtxText = overrideContext ? overrideContext.text : (attachContext ? contextText : '');
    const effectiveCtxLabel = overrideContext ? overrideContext.label : (attachContext ? contextLabel : '');
    const isSelectionQuote = Boolean(effectiveCtxText && (overrideContext || contextLabel.includes('划选') || contextLabel.includes('引用') || contextLabel.includes('Quoted')));
    if ((!rawPrompt && imgsForMsg.length === 0 && !isSelectionQuote) || (!freshThread && streaming)) return;
    const promptText = rawPrompt || (imgsForMsg.length > 0
      ? (isEn ? 'Please analyze and explain this image.' : '请识别并解答这张图片中的题目或内容。')
      : (isEn ? 'Please explain this quoted text clearly.' : '请结合上下文清晰解释这段引用内容。'));

    let model = activeModel;
    if (!model) {
      try {
        const list = await fetchAllModels();
        if (list.length > 0) {
          setModels(list);
          model = pickDefaultModel(list) || list[0];
          setSelectedModelKey(model.modelSpec);
        }
      } catch {
        // Handled below
      }
    }
    if (!model) {
      setError(isEn ? 'No model available. Start a local server, add a Cloud API profile, or connect JackYun Companion.' : '暂无可用模型。请启动本机模型、在完整工作台添加云端 API，或连接 Companion 插件使用云端网页 AI。');
      return;
    }

    if (imgsForMsg.length > 0 && model.visionCapability === 'no') {
      setError(isEn ? 'This model cannot read images. Select a vision model or remove the attachment.' : '这个模型无法识图。请选择支持视觉的模型，或移除图片。');
      return;
    }

    setError('');
    userScrolledUpRef.current = false;
    setShowJumpBottom(false);

    const userMsg: QuickMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: promptText,
      ...(isSelectionQuote ? { quotedText: effectiveCtxText.slice(0, 600) } : {}),
      ...(imgsForMsg.length > 0 ? { images: imgsForMsg } : {}),
      createdAt: new Date().toISOString(),
      contextLabel: effectiveCtxLabel || undefined,
    };
    const asstId = `a-${Date.now() + 1}`;
    const asstMsg: QuickMessage = {
      id: asstId,
      role: 'assistant',
      content: '',
      thinking: '',
      createdAt: new Date().toISOString(),
      status: 'streaming',
    };

    const historySnapshot = freshThread ? [userMsg] : [...messages.slice(-8), userMsg];
    setMessages((prev) => (freshThread ? [userMsg, asstMsg] : [...prev, userMsg, asstMsg]));
    if (!overridePrompt) {
      setInput('');
      setAttachedImages([]);
      if (isSelectionQuote) {
        setContextText('');
        setContextLabel('');
        setAttachContext(false);
      }
    } else if (freshThread && isSelectionQuote) {
      setContextText(effectiveCtxText);
      setContextLabel(effectiveCtxLabel);
      setAttachContext(true);
    }
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const helpKnowledgeBlock = buildAiHelpKnowledgeContext(userMsg.content, { alwaysIncludeDirectory: true, maxArticles: 3 });
      const systemPrompt = [
        '你是 JackYun Desktop 的随处悬浮 AI 助手。',
        '请直接、清晰、简明地回答，避免冗长寒暄；涉及公式时使用标准 LaTeX（行内 \\(...\\) 或 $...$）。',
        '当用户询问本软件功能、入口或使用方法（例如「怎么打开 LAN」「费曼复习怎么用」「任务怎么合并」等）时，务必优先依据下方【JackYun Desktop 帮助中心参考】直接给出精确的菜单路径与操作步骤，不要把它当成泛泛的外部网络/系统概念来拒绝回答。',
        '当用户要求交互式可视化、物理模拟或动态函数图像时，可直接输出 ```jackyun-viz JSON（支持 malus_law / doppler_effect / wave_superposition / function_transform / projectile_motion / derivative_tangent / generic_formula）或深色主题 ```interactive HTML+SVG+JS 代码块，前端会在对话中原地自动渲染。',
        '务必严格围绕用户最新一次引用或提问的内容作答，不要沿用或重复无关的历史主题。',
        '调用工具获取数据后，请直接用简洁自然的语言总结结果，严禁把工具返回的原始 JSON、字段名或代码块直接展示给用户（除非用户明确要求看原始代码/JSON）。',
        helpKnowledgeBlock ? `\n${helpKnowledgeBlock}` : '',
        formatCustomInstructionsPrompt(loadCustomInstructions(), isEn),
        effectiveCtxText ? `\n【当前学习/选区上下文（${effectiveCtxLabel || '页面内容'}）】\n${effectiveCtxText.slice(0, 3000)}` : '',
      ].filter(Boolean).join('\n');

      const formatUserTurn = (m: QuickMessage) =>
        m.role === 'user' && m.quotedText
          ? `【引用内容】\n「${m.quotedText}」\n\n${m.content}`
          : m.content;

      const historyMessages = historySnapshot.map((m) =>
        Array.isArray(m.images) && m.images.length > 0
          ? {
              role: m.role,
              content: [
                { type: 'text', text: formatUserTurn(m) },
                ...m.images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
              ],
            }
          : { role: m.role, content: formatUserTurn(m) },
      );

      if (model.kind === 'companion' && model.companionProvider) {
        const providerId = model.companionProvider;
        const boundUrl = !freshThread && companionSessionRef.current.provider === providerId
          ? companionSessionRef.current.url
          : '';
        let activeSubModel = '';
        try {
          const rawSubs = workspaceStorage.getItem(COMPANION_SUBMODELS_STORAGE_KEY);
          const parsedSubs = rawSubs ? JSON.parse(rawSubs) : null;
          if (parsedSubs && typeof parsedSubs[providerId] === 'string') {
            activeSubModel = parsedSubs[providerId].trim();
          }
        } catch {}

        const relayParts: string[] = [];
        if (!boundUrl) {
          relayParts.push(`[系统指令与上下文]\n${systemPrompt}`);
          if (historySnapshot.length > 1) {
            const priorLines = historySnapshot.slice(0, -1).map((m) =>
              `${m.role === 'user' ? '用户' : '助手'}: ${formatUserTurn(m).slice(0, 1200)}`,
            );
            relayParts.push(`[历史对话]\n${priorLines.join('\n\n')}`);
          }
        } else {
          const targetedHelp = buildAiHelpKnowledgeContext(userMsg.content, { alwaysIncludeDirectory: false, maxArticles: 2 });
          if (targetedHelp) relayParts.push(targetedHelp);
          if (effectiveCtxText) {
            relayParts.push(`[当前页面/选区上下文（${effectiveCtxLabel || '页面内容'}）]\n${effectiveCtxText.slice(0, 2400)}`);
          }
        }
        relayParts.push(`[用户当前消息]\n${formatUserTurn(userMsg)}`);
        const relayPrompt = relayParts.join('\n\n').trim();

        const setRelayStage = (stageLabel: string) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === asstId ? { ...m, agentStatus: stageLabel, status: 'streaming' } : m)),
          );
        };
        setRelayStage(
          isEn
            ? `Dispatching to cloud ${model.id} via Companion…`
            : `正在通过 Companion 派发至云端 ${model.id}…`,
        );

        const reqRes = await fetch('/__desktop/v1/companion/web-ai/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            provider: providerId,
            prompt: relayPrompt,
            conversationMode: boundUrl ? 'selected' : 'new',
            ...(boundUrl ? { conversationUrl: boundUrl } : {}),
            ...(activeSubModel ? { model: activeSubModel } : {}),
            thinkingEffort,
            source: 'desktop-ai-everywhere',
          }),
        });
        const reqJson = await reqRes.json().catch(() => null);
        if (!reqRes.ok || !reqJson?.ok || !reqJson?.requestId) {
          throw new Error(reqJson?.error || (isEn ? 'Failed to dispatch Companion Cloud AI job.' : '云端 Companion 中转派发失败'));
        }
        const requestId = String(reqJson.requestId);
        activeCompanionReqIdRef.current = requestId;
        if (!reqJson.companionOnline) {
          setRelayStage(
            isEn
              ? 'Waiting for JackYun Companion extension heartbeat…'
              : '插件未在线，正在等待 Chrome 中的 JackYun Companion 接入…',
          );
        }

        const deadline = Date.now() + 320_000;
        let completed = false;
        try {
          while (Date.now() < deadline) {
            if (controller.signal.aborted) {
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
            });

            const jobRes = await fetch(`/__desktop/v1/companion/web-ai/job?requestId=${encodeURIComponent(requestId)}`, {
              cache: 'no-store',
              signal: controller.signal,
            });
            const jobJson = await jobRes.json().catch(() => null);
            const job = jobJson?.job;
            if (!job) {
              throw new Error(isEn ? 'Companion relay job lost.' : '云端中转任务状态丢失');
            }
            const detailText = String(job.detail || '').trim();
            if (detailText) setRelayStage(`${model.id} · ${detailText}`);
            if (job.stage === 'receiving' && typeof job.reply === 'string' && job.reply.length > 0) {
              const parsedLive = splitThinking(job.reply);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === asstId
                    ? {
                        ...m,
                        content: parsedLive.answer,
                        thinking: parsedLive.thinking,
                        agentStatus: parsedLive.answer ? '' : `${model.id} · ${detailText || '流式接收中…'}`,
                        status: 'streaming',
                      }
                    : m,
                ),
              );
            }
            if (job.stage === 'complete') {
              const replyText = String(job.reply || '').trim();
              const nextUrl = typeof job.conversationUrl === 'string' && job.conversationUrl.trim()
                ? job.conversationUrl.trim()
                : boundUrl;
              if (nextUrl) {
                companionSessionRef.current = { provider: providerId, url: nextUrl };
              }
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === asstId
                    ? {
                        ...m,
                        content: replyText || (isEn ? '(Empty reply returned from cloud tab)' : '（云端网页返回了空回复）'),
                        agentStatus: '',
                        status: 'done',
                      }
                    : m,
                ),
              );
              completed = true;
              break;
            }
            if (job.stage === 'error' || job.stage === 'cancelled') {
              throw new Error(String(job.error || job.detail || (isEn ? 'Cloud relay failed.' : '云端网页 AI 中转失败')));
            }
          }
          if (!completed) {
            throw new Error(isEn ? 'Cloud relay timed out.' : '云端中转超时，请确认浏览器已登录对应 AI 网站且 Companion 插件已开启');
          }
        } catch (relayErr) {
          void fetch('/__desktop/v1/companion/web-ai/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId }),
          }).catch(() => {});
          throw relayErr;
        } finally {
          if (activeCompanionReqIdRef.current === requestId) {
            activeCompanionReqIdRef.current = '';
          }
        }
      } else if (agentMode) {
        const hRes = await fetch('/__desktop/v1/harness', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            action: 'agent-turn',
            stream: true,
            sessionId: sessionIdRef.current,
            model: model.modelSpec,
            messages: historyMessages,
            systemPrompt,
            temperature: 0.4,
            enable_thinking: thinkingEffort !== 'off',
            thinking_effort: thinkingEffort,
            sandboxMode: 'workspace-write',
            allowWebSearch,
            permissionMode,
            activeRoute: pathname || '/',
            interfaceLanguage: isEn ? 'en' : 'zh',
          }),
        });

        if (!hRes.ok) {
          const errData = await hRes.json().catch(() => ({}));
          throw new Error(errData?.error || `Agent 请求失败（HTTP ${hRes.status}）`);
        }
        const reader = hRes.body?.getReader();
        if (!reader) throw new Error('Agent 流式通道不可用');

        const decoder = new TextDecoder();
        let sseBuf = '';
        let liveContent = '';
        let liveReasoning = '';
        let liveTrace: QuickToolTraceItem[] = [];
        let liveAgentStatus = isEn ? 'Planning…' : 'Agent 规划中…';
        let lastUiFlushAt = 0;
        let pendingUiTimer: number | null = null;

        const flushAgentUi = (doneFlag = false) => {
          if (pendingUiTimer !== null) {
            window.clearTimeout(pendingUiTimer);
            pendingUiTimer = null;
          }
          lastUiFlushAt = performance.now();
          const parsed = splitThinking(liveContent);
          const mergedThinking = [liveReasoning.trim(), parsed.thinking].filter(Boolean).join('\n');
          setMessages((prev) =>
            prev.map((m) =>
              m.id === asstId
                ? {
                    ...m,
                    content: doneFlag
                      ? (parsed.answer || (liveTrace.length > 0 ? '' : (mergedThinking ? '（思考完成，但模型未输出正文，可切换为「不思考」或重试）' : '（未收到回答内容）')))
                      : parsed.answer,
                    thinking: mergedThinking,
                    toolTrace: liveTrace,
                    agentStatus: doneFlag ? '' : liveAgentStatus,
                    status: doneFlag ? 'done' : 'streaming',
                  }
                : m,
            ),
          );
        };
        const scheduleAgentFlush = () => {
          const nowPerf = performance.now();
          if (nowPerf - lastUiFlushAt >= 64) {
            flushAgentUi(false);
          } else if (pendingUiTimer === null) {
            pendingUiTimer = window.setTimeout(() => flushAgentUi(false), 64 - (nowPerf - lastUiFlushAt));
          }
        };

        flushAgentUi(false);
        try {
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
                const stepNum = typeof ev.step === 'number' ? ev.step : 1;
                liveAgentStatus = isEn ? `Step ${stepNum} planning…` : `第 ${stepNum} 步思考与规划…`;
                scheduleAgentFlush();
              } else if (ev.type === 'delta') {
                if (typeof ev.content === 'string') liveContent = ev.content;
                if (typeof ev.reasoning === 'string') liveReasoning = ev.reasoning;
                if (liveContent) liveAgentStatus = '';
                scheduleAgentFlush();
              } else if (ev.type === 'context_compacted') {
                const removed = Number(ev.removedCount || 0);
                liveAgentStatus = isEn ? `Compacted ${removed} older messages…` : `已自动压缩 ${removed} 条早期上下文…`;
                flushAgentUi(false);
              } else if (ev.type === 'tool_start') {
                const toolName = typeof ev.name === 'string' ? ev.name : 'tool';
                const { label } = humanizeToolName(toolName, isEn ? 'en' : 'zh');
                liveAgentStatus = isEn ? `Running: ${label}…` : `正在执行：${label}…`;
                flushAgentUi(false);
              } else if (ev.type === 'tool_result' && ev.traceItem) {
                liveTrace = [...liveTrace, ev.traceItem as QuickToolTraceItem];
                liveAgentStatus = isEn ? 'Analyzing tool result…' : '正在整理工具结果…';
                flushAgentUi(false);
              } else if (ev.type === 'pending_approval' && ev.traceItem) {
                liveTrace = [...liveTrace, ev.traceItem as QuickToolTraceItem];
                if (typeof ev.content === 'string' && ev.content) liveContent = ev.content;
                liveAgentStatus = '';
                flushAgentUi(true);
              } else if (ev.type === 'done' && ev.result && typeof ev.result === 'object') {
                const out = ev.result as { content?: string; reasoning?: string; toolTrace?: QuickToolTraceItem[] };
                if (typeof out.content === 'string' && out.content) liveContent = out.content;
                if (typeof out.reasoning === 'string' && out.reasoning) liveReasoning = out.reasoning;
                if (Array.isArray(out.toolTrace) && out.toolTrace.length > 0) liveTrace = out.toolTrace;
              } else if (ev.type === 'error') {
                throw new Error(typeof ev.message === 'string' ? ev.message : 'Agent 执行出错');
              }
            }
          }
        } finally {
          if (pendingUiTimer !== null) {
            window.clearTimeout(pendingUiTimer);
            pendingUiTimer = null;
          }
        }
        flushAgentUi(true);
      } else {
        const apiMessages = [
          { role: 'system', content: systemPrompt },
          ...historyMessages,
        ];

        const maxTokens = thinkingEffort === 'high' ? 16384 : thinkingEffort === 'medium' ? 8192 : 4096;
        const res = await fetch('/__desktop/v1/local-ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model: model.modelSpec,
            stream: true,
            temperature: 0.4,
            max_tokens: maxTokens,
            enable_thinking: thinkingEffort !== 'off',
            thinking_effort: thinkingEffort,
            messages: apiMessages,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error || `请求失败（HTTP ${res.status}）`);
        }

        let rawCombined = '';
        let reasoningBuf = '';
        let lastUiFlushAt = 0;
        let pendingUiTimer: number | null = null;
        const flushQuickUi = () => {
          if (pendingUiTimer !== null) {
            window.clearTimeout(pendingUiTimer);
            pendingUiTimer = null;
          }
          lastUiFlushAt = performance.now();
          const parsed = splitThinking(rawCombined);
          const mergedThinking = [reasoningBuf.trim(), parsed.thinking].filter(Boolean).join('\n');
          setMessages((prev) =>
            prev.map((m) =>
              m.id === asstId
                ? { ...m, content: parsed.answer, thinking: mergedThinking, status: 'streaming' }
                : m,
            ),
          );
        };
        try {
          await readAiStream(res, (snapshot) => {
            if (typeof snapshot.reasoning === 'string') reasoningBuf = snapshot.reasoning;
            if (typeof snapshot.content === 'string') rawCombined = snapshot.content;
            const nowPerf = performance.now();
            if (nowPerf - lastUiFlushAt >= 64) {
              flushQuickUi();
            } else if (pendingUiTimer === null) {
              pendingUiTimer = window.setTimeout(flushQuickUi, 64 - (nowPerf - lastUiFlushAt));
            }
          });
        } finally {
          if (pendingUiTimer !== null) {
            window.clearTimeout(pendingUiTimer);
            pendingUiTimer = null;
          }
        }

        const finalParsed = splitThinking(rawCombined);
        const finalThinking = [reasoningBuf.trim(), finalParsed.thinking].filter(Boolean).join('\n');
        setMessages((prev) =>
          prev.map((m) =>
            m.id === asstId
              ? {
                  ...m,
                  content: finalParsed.answer || (finalThinking ? '（思考完成，但模型未输出正文，可切换为「不思考」或重试）' : '（未收到回答内容）'),
                  thinking: finalThinking,
                  status: 'done',
                }
              : m,
          ),
        );
      }
    } catch (e) {
      const aborted = controller.signal.aborted || (e instanceof Error && e.name === 'AbortError');
      if (aborted) {
        setMessages((prev) =>
          prev.map((m) => (m.id === asstId ? { ...m, agentStatus: '', status: 'aborted' } : m)),
        );
      } else {
        const msg = e instanceof Error ? e.message : '生成失败';
        setError(msg);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === asstId ? { ...m, agentStatus: '', content: m.content || `出错了：${msg}`, status: 'error' } : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  }, [activeModel, agentMode, allowWebSearch, attachContext, attachedImages, contextLabel, contextText, fetchAllModels, input, isEn, messages, pathname, permissionMode, pickDefaultModel, streaming, thinkingEffort]);

  const handlePendingToolDecision = useCallback(async (msgId: string, traceIdx: number, decision: 'approve-continue' | 'reject') => {
    const targetMsg = messages.find((m) => m.id === msgId);
    const trace = targetMsg?.toolTrace?.[traceIdx];
    if (!targetMsg || !trace) return;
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
            sessionId: sessionIdRef.current,
            approvalId: trace.output?.approvalId || '',
          }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          const updatedOutput = { tool: trace.call.name, pendingApproval: false, error: j?.error || `HTTP ${res.status}` };
          setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, toolTrace: (m.toolTrace || []).map((item, i) => i === traceIdx ? { ...item, output: updatedOutput } : item) } : m));
          return;
        }
        const reader = res.body?.getReader();
        if (!reader) return;
        const decoder = new TextDecoder();
        let sseBuf = '';
        let liveTrace: QuickToolTraceItem[] = (targetMsg.toolTrace || []).map((item, i) =>
          i === traceIdx ? { ...item, output: { ...item.output, pendingApproval: false, message: isEn ? 'Approved, continuing…' : '已批准执行，正在生成后续总结…' } } : item,
        );
        let liveContent = '';
        let liveReasoning = targetMsg.thinking || '';
        const syncResumed = (doneFlag = false) => {
          const parsed = splitThinking(liveContent);
          const mergedThinking = [liveReasoning.trim(), parsed.thinking].filter(Boolean).join('\n');
          setMessages((prev) => prev.map((m) => m.id === msgId ? {
            ...m,
            content: parsed.answer || m.content,
            thinking: mergedThinking,
            toolTrace: liveTrace,
            agentStatus: doneFlag ? '' : (isEn ? 'Continuing after approval…' : '已批准，正在继续执行…'),
            status: doneFlag ? 'done' : 'streaming',
          } : m));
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
              const tItem = ev.traceItem as QuickToolTraceItem;
              liveTrace = liveTrace.map((item, i) => i === traceIdx ? { ...tItem, output: { ...tItem.output, pendingApproval: false } } : item);
              syncResumed(false);
            } else if (ev.type === 'delta') {
              if (typeof ev.content === 'string') liveContent = ev.content;
              if (typeof ev.reasoning === 'string') liveReasoning = ev.reasoning;
              syncResumed(false);
            } else if (ev.type === 'tool_result' && ev.traceItem) {
              liveTrace = [...liveTrace, ev.traceItem as QuickToolTraceItem];
              syncResumed(false);
            } else if (ev.type === 'pending_approval' && ev.traceItem) {
              liveTrace = [...liveTrace, ev.traceItem as QuickToolTraceItem];
              if (typeof ev.content === 'string' && ev.content) liveContent = ev.content;
              syncResumed(true);
            } else if (ev.type === 'done' && ev.result && typeof ev.result === 'object') {
              const out = ev.result as { content?: string; reasoning?: string; toolTrace?: QuickToolTraceItem[] };
              if (typeof out.content === 'string' && out.content) liveContent = out.content;
              if (typeof out.reasoning === 'string' && out.reasoning) liveReasoning = out.reasoning;
              if (Array.isArray(out.toolTrace) && out.toolTrace.length > 0) liveTrace = out.toolTrace;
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
          action: 'reject-tool',
          sessionId: sessionIdRef.current,
          approvalId: trace.output?.approvalId || '',
        }),
      });
      const j = await res.json().catch(() => ({}));
      const updatedOutput = res.ok
        ? { ...(j?.result || {}), tool: trace.call.name, pendingApproval: false, rejected: true }
        : { tool: trace.call.name, pendingApproval: false, error: j?.error || `HTTP ${res.status}` };
      setMessages((prev) => prev.map((m) => m.id === msgId ? {
        ...m,
        toolTrace: (m.toolTrace || []).map((item, i) => i === traceIdx ? { ...item, output: updatedOutput } : item),
        ...(res.ok ? { content: `${m.content ? `${m.content}\n\n` : ''}${isEn ? 'Operation cancelled. No changes were made.' : '该操作已取消，未修改数据。'}` } : {}),
      } : m));
    } finally {
      setApprovingToolKey(null);
    }
  }, [isEn, messages]);

  // Sync route-level context and reset stale AI chat whenever user navigates across pages
  useEffect(() => {
    if (embedded) return;
    explicitScopeRef.current = null;
    const autoCtx = captureVisiblePageContext(pathname, isEn);
    if (shouldResetAiThread(activeScopeKeyRef.current, autoCtx.scopeKey)) {
      resetThreadForScope(autoCtx.scopeKey, autoCtx.label, { notifyToast: openRef.current });
    } else {
      activeScopeKeyRef.current = autoCtx.scopeKey;
    }
    setContextText(autoCtx.text);
    setContextLabel(autoCtx.label);
    setAttachContext(Boolean(autoCtx.text));
    setContextMeta({});
    setBoundScopeKind(autoCtx.kind);
  }, [embedded, isEn, pathname, resetThreadForScope]);

  // Listen for fine-grained item context switches (CUE card, Note, Task, etc.)
  useEffect(() => {
    if (embedded) return;
    const onContextChange = (ev: Event) => {
      const detail = (ev as CustomEvent<DesktopAiContextDetail>).detail || { scopeKey: null, clear: true };
      if (detail.clear || !detail.scopeKey) {
        explicitScopeRef.current = null;
        const autoCtx = captureVisiblePageContext(pathname, isEn);
        if (shouldResetAiThread(activeScopeKeyRef.current, autoCtx.scopeKey)) {
          resetThreadForScope(autoCtx.scopeKey, autoCtx.label, { notifyToast: openRef.current });
        } else {
          activeScopeKeyRef.current = autoCtx.scopeKey;
        }
        setContextText(autoCtx.text);
        setContextLabel(autoCtx.label);
        setAttachContext(Boolean(autoCtx.text));
        setContextMeta({});
        setBoundScopeKind(autoCtx.kind);
        return;
      }
      const nextScope = normalizeScopeKey(detail.scopeKey);
      const nextLabel = detail.contextLabel || (isEn ? 'Current Item' : '当前内容');
      explicitScopeRef.current = detail;
      if (shouldResetAiThread(activeScopeKeyRef.current, nextScope)) {
        resetThreadForScope(nextScope, nextLabel, { notifyToast: openRef.current });
      } else {
        activeScopeKeyRef.current = nextScope;
      }
      setContextText(detail.context || '');
      setContextLabel(nextLabel);
      setAttachContext(Boolean((detail.context || '').trim()));
      setContextMeta({ subject: detail.subject, unit: detail.unit });
      setBoundScopeKind(detail.kind || 'page');
    };
    window.addEventListener(DESKTOP_AI_CONTEXT_EVENT, onContextChange);
    return () => window.removeEventListener(DESKTOP_AI_CONTEXT_EVENT, onContextChange);
  }, [embedded, isEn, pathname, resetThreadForScope]);

  useEffect(() => {
    sendMessageRef.current = (overridePrompt?: string) => sendMessage(overridePrompt);
  }, [sendMessage]);

  useEffect(() => {
    const wasStreaming = prevStreamingForVoiceRef.current;
    prevStreamingForVoiceRef.current = streaming;
    if (wasStreaming && !streaming && voiceModeRef.current) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg?.role === 'assistant' && lastMsg.content?.trim()) {
        speakQuickReply(lastMsg.content, () => {
          if (voiceModeRef.current) {
            void startQuickVoiceRecording(true);
          }
        });
      } else {
        setVoicePhase('idle');
      }
    }
  }, [messages, speakQuickReply, startQuickVoiceRecording, streaming]);

  // Listen for custom global event: any component on any page can trigger the floating AI widget!
  useEffect(() => {
    const onAsk = (ev: Event) => {
      const detail = (ev as CustomEvent<DesktopAiAskDetail>).detail || {};
      setSelectionBar(null);
      setOpen(true);
      const incomingScope = normalizeScopeKey(detail.scopeKey)
        || normalizeScopeKey(explicitScopeRef.current?.scopeKey)
        || normalizeScopeKey(`route:${pathname || '/'}`);
      const scopeChanged = shouldResetAiThread(activeScopeKeyRef.current, incomingScope);
      if (detail.kind) {
        setBoundScopeKind(detail.kind);
      }
      if (detail.context !== undefined) {
        setContextText(detail.context);
        setContextLabel(detail.contextLabel || (isEn ? 'Selected Context' : '选中内容'));
        setAttachContext(Boolean(detail.context.trim()));
      } else if (!explicitScopeRef.current) {
        const autoCtx = captureVisiblePageContext(pathname, isEn);
        if (autoCtx.text) {
          setContextText(autoCtx.text);
          setContextLabel(autoCtx.label);
          setAttachContext(true);
          setBoundScopeKind(autoCtx.kind);
        }
      }
      if (detail.subject || detail.unit) {
        setContextMeta({ subject: detail.subject, unit: detail.unit });
      }
      const shouldStartFresh = scopeChanged || Boolean(detail.context && !detail.scopeKey);
      if (detail.prompt) {
        if (detail.autoSend) {
          activeScopeKeyRef.current = incomingScope;
          void sendMessage(
            detail.prompt,
            detail.context ? { text: detail.context, label: detail.contextLabel || (isEn ? 'Selected Context' : '选中内容') } : undefined,
            { freshThread: shouldStartFresh },
          );
        } else {
          if (shouldStartFresh) {
            resetThreadForScope(incomingScope, detail.contextLabel || '', { silent: true });
          } else {
            activeScopeKeyRef.current = incomingScope;
          }
          setInput(detail.prompt);
          window.setTimeout(() => inputRef.current?.focus(), 60);
        }
      } else {
        if (shouldStartFresh) {
          resetThreadForScope(incomingScope, detail.contextLabel || '', { silent: true });
        } else {
          activeScopeKeyRef.current = incomingScope;
        }
        window.setTimeout(() => inputRef.current?.focus(), 60);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open && !embedded) {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            if (!explicitScopeRef.current) {
              const autoCtx = captureVisiblePageContext(pathname, isEn);
              if (autoCtx.text) {
                setContextText(autoCtx.text);
                setContextLabel(autoCtx.label);
                setAttachContext(true);
                setBoundScopeKind(autoCtx.kind);
              }
            }
            window.setTimeout(() => inputRef.current?.focus(), 60);
          }
          return next;
        });
      }
    };

    window.addEventListener(OPEN_DESKTOP_AI_WIDGET_EVENT, onAsk);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(OPEN_DESKTOP_AI_WIDGET_EVENT, onAsk);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [embedded, isEn, open, pathname, resetThreadForScope, sendMessage]);

  // Global text selection listener: highlight any text anywhere to pop up the quick AI bar!
  useEffect(() => {
    if (embedded || isOnAiPage) return;

    const updateSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionBar(null);
        return;
      }
      if (isEditableElement(sel.anchorNode) || isEditableElement(sel.focusNode)) {
        setSelectionBar(null);
        return;
      }
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (text.length < 2 || text.length > 2000) {
        setSelectionBar(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setSelectionBar(null);
        return;
      }
      const x = Math.min(Math.max(rect.left + rect.width / 2, 175), Math.max(175, window.innerWidth - 175));
      const placement: 'top' | 'bottom' = rect.top > 64 ? 'top' : 'bottom';
      const y = placement === 'top' ? rect.top - 10 : rect.bottom + 12;
      setSelectionBar({ text, x, y, placement });
    };

    const onMouseUp = () => window.setTimeout(updateSelection, 15);
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-desktop-ai-selection-bar]')) {
        setSelectionBar(null);
      }
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [embedded, isOnAiPage]);

  const handleSelectionAction = (mode: 'ask' | 'explain' | 'cue' | 'practice') => {
    if (!selectionBar) return;
    const text = selectionBar.text;
    const quoteLabel = isEn ? `Quoted (${text.length} chars)` : `引用划词（${text.length} 字）`;
    stopGeneration();
    setSelectionBar(null);
    window.getSelection()?.removeAllRanges();
    setError('');
    userScrolledUpRef.current = false;
    setShowJumpBottom(false);
    setContextText(text);
    setContextLabel(quoteLabel);
    setAttachContext(true);
    setOpen(true);

    if (mode === 'ask') {
      // Clear stale previous Q&A so the new quote starts cleanly
      setMessages([]);
      setInput('');
      window.setTimeout(() => inputRef.current?.focus(), 60);
      return;
    }
    const promptByMode: Record<'explain' | 'cue' | 'practice', string> = {
      explain: isEn
        ? 'Explain this quoted text clearly and highlight common pitfalls.'
        : '请用清晰简明的方式解释我划选的这段内容，并指出最容易混淆的关键点。',
      cue: isEn
        ? 'Turn this quoted text into 1 high-quality CUE flashcard with [Prompt] and [Answer & Key Points].'
        : '请把这段内容提炼为 1 张高质量的复习 CUE 卡片，明确给出【题干】和【参考答案与得分点】。',
      practice: isEn
        ? 'Create 1 short practice question based on this quoted text, with a brief explanation at the end.'
        : '请基于我划选的这段内容出 1 道简短的检验理解小练习，并在最后附上简明解析。',
    };
    void sendMessage(promptByMode[mode], { text, label: quoteLabel }, { freshThread: true });
  };

  const openInlineCueSave = (answerContent: string) => {
    const fallbackPrompt = contextText
      ? contextText.split('\n')[0].slice(0, 140)
      : (messages.filter((m) => m.role === 'user').slice(-1)[0]?.content || '').slice(0, 140);
    setCueDraft({
      open: true,
      subjectName: contextMeta.subject || '综合',
      unit: contextMeta.unit || 'AI 悬浮提炼',
      prompt: fallbackPrompt || '请填写 CUE 题干',
      answer: answerContent.slice(0, 2000),
      saving: false,
    });
  };

  const saveCueInline = async () => {
    if (!cueDraft.prompt.trim() || cueDraft.saving) return;
    setCueDraft((prev) => ({ ...prev, saving: true }));
    try {
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cue-create',
          cue: {
            subjectName: cueDraft.subjectName.trim() || '综合',
            unit: cueDraft.unit.trim() || 'AI 悬浮提炼',
            prompt: cueDraft.prompt.trim(),
            answer: cueDraft.answer.trim(),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || '保存 CUE 失败');
      setCueDraft((prev) => ({ ...prev, open: false, saving: false }));
      showToast('已保存到本地 CUE 库');
    } catch (e) {
      setCueDraft((prev) => ({ ...prev, saving: false }));
      setError(e instanceof Error ? e.message : '保存 CUE 失败');
    }
  };

  const loadVaultNotes = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/notes', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      const list = Array.isArray(j?.result?.notes) ? j.result.notes : [];
      setVaultNotes(list.slice(0, 12).map((n: { filename: string; title: string }) => ({ filename: n.filename, title: n.title })));
    } catch {
      // Quiet
    }
  }, []);

  const attachVaultNote = async (filename: string) => {
    setNotePickerOpen(false);
    try {
      const res = await fetch('/__desktop/v1/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read', filename }),
      });
      if (!res.ok) return;
      const j = await res.json();
      const text = String(j?.result?.note?.content || '').slice(0, 3500);
      if (text) {
        setContextText(text);
        setContextLabel(`笔记：${filename}`);
        setAttachContext(true);
        showToast(isEn ? `Attached note ${filename}` : `已引用笔记《${filename}》`);
      }
    } catch {
      setError(isEn ? 'Failed to read note' : '读取本地笔记失败');
    }
  };

  const saveNoteInline = async (content: string) => {
    try {
      const title = (contextLabel || 'AI 悬浮笔记').replace(/[\\/:*?"<>|]/g, '').slice(0, 40) + '-' + new Date().toISOString().slice(5, 16).replace(/[:T]/g, '');
      const res = await fetch('/__desktop/v1/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'write',
          filename: `${title}.md`,
          content: `# ${contextLabel || 'AI 悬浮记录'}\n\n#AI快问\n\n${contextText ? `> ${contextText.slice(0, 500)}\n\n` : ''}${content}`,
        }),
      });
      if (!res.ok) throw new Error('保存笔记失败');
      showToast('已存入本地笔记库（#AI快问）');
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存笔记失败');
    }
  };

  const saveTaskInline = async (content: string) => {
    try {
      const title = (contextLabel ? `复习：${contextLabel}` : content.split('\n')[0]).replace(/^[#*\-\s]+/, '').slice(0, 60) || 'AI 建议复习任务';
      const res = await fetch('/__desktop/v1/sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'task-create',
          tasks: [{ title, type: 'cue-review', durationMinutes: 25, note: content.slice(0, 300) }],
        }),
      });
      if (!res.ok) throw new Error('写入任务失败');
      showToast('已加入今日学习任务');
    } catch (e) {
      setError(e instanceof Error ? e.message : '写入任务失败');
    }
  };

  const promoteToWorkspace = async () => {
    if (messages.length === 0) {
      if (embedded) {
        void fetch('/__desktop/v1/windows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'focus-main', path: '/ai' }),
        });
      } else {
        setOpen(false);
        router.push('/ai');
      }
      return;
    }
    try {
      const convId = `float-${Date.now()}`;
      const firstUser = messages.find((m) => m.role === 'user')?.content || '悬浮快问对话';
      const title = firstUser.replace(/\s+/g, ' ').slice(0, 28) || '悬浮快问对话';
      await fetch('/__desktop/v1/ai-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert-conversation',
          conversation: {
            id: convId,
            title,
            modelKey: activeModel?.modelSpec || '',
            updatedAt: new Date().toISOString(),
          },
        }),
      });
      for (const m of messages) {
        await fetch('/__desktop/v1/ai-chats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'upsert-message',
            conversationId: convId,
            message: {
              id: m.id,
              role: m.role,
              content: m.content,
              reasoning: m.thinking || '',
              images: m.images,
              modelName: activeModel?.id,
              status: 'complete',
            },
          }),
        });
      }
      try {
        const bc = new BroadcastChannel('jackyun-ai-sync');
        bc.postMessage({ type: 'conv-promoted', convId });
        bc.close();
      } catch {
        // BroadcastChannel optional
      }
      showToast('已转存到主工作台');
      const targetPath = `/ai?conv=${encodeURIComponent(convId)}`;
      if (embedded) {
        void fetch('/__desktop/v1/windows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'focus-main', path: targetPath }),
        });
      } else {
        setOpen(false);
        router.push(targetPath);
      }
    } catch {
      setError('转存到工作台失败');
    }
  };

  const openNativeFloatAi = async () => {
    const query = new URLSearchParams();
    if (input.trim()) query.set('prompt', input.trim().slice(0, 300));
    if (attachContext && contextText.trim()) query.set('context', contextText.trim().slice(0, 600));
    try {
      await fetch('/__desktop/v1/windows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open', preset: 'ai-quick', query: query.toString() }),
      });
      setOpen(false);
    } catch {
      setError('无法打开原生置顶小窗');
    }
  };

  const onHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (embedded) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, select, input, a')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startRight: pos.right,
      startBottom: pos.bottom,
    };
  };

  const onHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos({
      right: Math.min(Math.max(12, dragRef.current.startRight - dx), Math.max(12, window.innerWidth - 440)),
      bottom: Math.min(Math.max(12, dragRef.current.startBottom - dy), Math.max(12, window.innerHeight - 200)),
    });
  };

  const onHeaderPointerUp = () => {
    dragRef.current = null;
  };

  const openWidgetWithCurrentPage = () => {
    if (!explicitScopeRef.current) {
      const autoCtx = captureVisiblePageContext(pathname, isEn);
      if (autoCtx.text) {
        setContextText(autoCtx.text);
        setContextLabel(autoCtx.label);
        setAttachContext(true);
        setBoundScopeKind(autoCtx.kind);
      }
    }
    setOpen((prev) => !prev);
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const quickChips = useMemo(
    () => resolveScopeQuickChips(boundScopeKind, pathname, isEn),
    [boundScopeKind, isEn, pathname],
  );

  const msgActionsRef = useRef({ sendMessage, handlePendingToolDecision, openInlineCueSave, saveTaskInline, saveNoteInline });
  msgActionsRef.current = { sendMessage, handlePendingToolDecision, openInlineCueSave, saveTaskInline, saveNoteInline };

  const renderedMessages = useMemo(() => {
    if (messages.length === 0) {
      return (
        <div
          className="rounded-xl border border-dashed border-[var(--card-border)] p-4 text-center"
          style={{ backgroundColor: 'color-mix(in srgb, var(--foreground) 4%, transparent)' }}
        >
          <p className="text-xs font-semibold text-[var(--foreground)]">无需离开当前页面，随时随地问 AI</p>
          <p className="mt-1 text-[11px] leading-5 text-[var(--muted-foreground)]">
            支持本地模型、云端 API 与 Companion 云端网页 AI；划词或按 <kbd className="rounded border border-[var(--card-border)] px-1">⌘J</kbd> 随时唤起。
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {quickChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void msgActionsRef.current.sendMessage(chip)}
                className="rounded-full border border-[var(--card-border)]/80 bg-[var(--foreground)]/[0.06] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] backdrop-blur-md transition-colors hover:bg-[var(--foreground)]/[0.12]"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      );
    }
    return messages.map((m) => {
      const thinkCjkLen = m.thinking ? (m.thinking.match(/[\u4e00-\u9fff]/g) || []).length : 0;
      const thinkTokens = m.thinking ? Math.max(1, Math.round(thinkCjkLen * 1.2 + Math.max(0, m.thinking.length - thinkCjkLen) / 3.8)) : 0;
      const isThinkOpen = Boolean(expandedThinkIds[m.id] ?? (m.status === 'streaming' && !m.content));
      return (
        <div key={m.id} className={`group flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
          <div
            className={
              m.role === 'user'
                ? 'max-w-[88%] rounded-[18px] bg-indigo-500/25 px-3.5 py-2 text-[12.5px] leading-relaxed text-[var(--foreground)]'
                : 'w-full max-w-[98%] px-1 py-1 text-[12.5px] leading-relaxed text-[var(--foreground)]'
            }
          >
            {m.role === 'assistant' && m.thinking && (
              <div className="mb-2 overflow-hidden rounded-xl bg-[var(--foreground)]/[0.045]">
                <button
                  type="button"
                  onClick={() => setExpandedThinkIds((p) => ({ ...p, [m.id]: !(p[m.id] ?? (m.status === 'streaming' && !m.content)) }))}
                  className="flex w-full items-center justify-between px-3 py-1.5 text-[10.5px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  <span>
                    {m.status === 'streaming' && !m.content ? (isEn ? 'Thinking deeply…' : '正在深度思考…') : (isEn ? 'Reasoning' : '深度思考过程')}
                    （~{thinkTokens} tokens）
                  </span>
                  <span>{isThinkOpen ? '▲' : '▼'}</span>
                </button>
                {isThinkOpen && (
                  <pre
                    ref={(el) => {
                      if (el && m.status === 'streaming' && !m.content) el.scrollTop = el.scrollHeight;
                    }}
                    className="min-h-[44px] max-h-36 overflow-y-auto whitespace-pre-wrap border-t border-white/[0.06] px-3 py-2 font-sans text-[11px] leading-5 text-[var(--muted-foreground)]"
                  >
                    {m.thinking}
                  </pre>
                )}
              </div>
            )}
            {m.role === 'assistant' && m.agentStatus && m.status === 'streaming' && (
              <div className="mb-2 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <span className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-[1.75px] border-emerald-400/30 border-t-emerald-400" />
                <span className="min-w-0 flex-1 truncate">{m.agentStatus}</span>
                <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide">
                  {activeModel?.kind === 'companion' ? (isEn ? 'Relay' : '中转') : 'Agent'}
                </span>
              </div>
            )}
            {m.role === 'assistant' && Array.isArray(m.toolTrace) && m.toolTrace.length > 0 && (
              <WebSourcesBar toolTrace={m.toolTrace} isEn={isEn} compact />
            )}
            {m.role === 'assistant' && Array.isArray(m.toolTrace) && m.toolTrace.length > 0 && (
              <div className="mb-2 space-y-1.5">
                {m.toolTrace.map((tr, tIdx) => {
                  const isPending = Boolean(tr.output?.pendingApproval);
                  const isReadGuard = tr.output?.approvalKind === 'read';
                  const isCommandGuard = tr.output?.approvalKind === 'command';
                  const isRejected = Boolean(tr.output?.rejected);
                  const isError = Boolean(tr.output?.error || tr.output?.blocked);
                  const approveKey = `${m.id}:${tIdx}`;
                  const busy = approvingToolKey === approveKey;
                  const toolMeta = humanizeToolName(tr.call?.name || 'tool', isEn ? 'en' : 'zh');
                  const argPreview = tr.call?.arguments && Object.keys(tr.call.arguments).length > 0
                    ? JSON.stringify(tr.call.arguments).slice(0, 120)
                    : '';
                  return (
                    <div
                      key={approveKey}
                      className={`rounded-xl border px-2.5 py-2 text-[10.5px] transition-colors ${
                        isPending
                          ? 'border-amber-500/30 bg-amber-500/12'
                          : isError || isRejected
                            ? 'border-rose-500/25 bg-rose-500/10'
                            : 'border-[var(--card-border)] bg-[var(--foreground)]/[0.04]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--foreground)]">
                          <span aria-hidden="true" className="material-icons-round text-[13px] text-[var(--muted-foreground)]">
                            {toolMeta.icon}
                          </span>
                          <span className="truncate">{toolMeta.label}</span>
                        </span>
                        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                          isPending
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                            : isRejected
                              ? 'bg-zinc-500/20 text-zinc-600 dark:text-zinc-300'
                              : isError
                                ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}>
                          {isPending
                            ? (isReadGuard
                                ? (isEn ? 'Read approval' : '等待检索授权')
                                : isCommandGuard
                                  ? (isEn ? 'Command approval' : '等待命令授权')
                                  : (isEn ? 'Write approval' : '等待写入授权'))
                            : isRejected
                              ? (isEn ? 'Cancelled' : '已取消')
                              : isError
                                ? (isEn ? 'Failed' : '执行失败')
                                : (isEn ? 'Done' : '已完成')}
                          {typeof tr.durationMs === 'number' && !isPending ? ` · ${tr.durationMs}ms` : ''}
                        </span>
                      </div>
                      {tr.output?.summary && isPending && (
                        <div className="mt-1 text-[10.5px] leading-snug font-medium text-[var(--foreground)]">
                          {String(tr.output.summary)}
                        </div>
                      )}
                      {argPreview && isPending && !tr.output?.summary && (
                        <div className="mt-0.5 truncate font-mono text-[9.5px] text-[var(--muted-foreground)]">
                          {argPreview}
                        </div>
                      )}
                      {tr.output?.error && (
                        <div className="mt-0.5 text-[10px] text-rose-600 dark:text-rose-400">
                          {String(tr.output.error)}
                        </div>
                      )}
                      {tr.output?.message && !tr.output?.error && (
                        <div className="mt-0.5 text-[10px] text-[var(--muted-foreground)]">
                          {String(tr.output.message)}
                        </div>
                      )}
                      {isPending && (
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void msgActionsRef.current.handlePendingToolDecision(m.id, tIdx, 'approve-continue')}
                            className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            {busy
                              ? (isEn ? 'Running…' : '执行中…')
                              : (isReadGuard
                                  ? (isEn ? 'Allow Read' : '允许检索并继续')
                                  : isCommandGuard
                                    ? (isEn ? 'Run Command' : '允许执行并继续')
                                    : (isEn ? 'Approve & Continue' : '确认写入并继续'))}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void msgActionsRef.current.handlePendingToolDecision(m.id, tIdx, 'reject')}
                            className="rounded-md border border-[var(--card-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
                          >
                            {isEn ? 'Reject' : '拒绝'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {Array.isArray(m.images) && m.images.length > 0 && (
              <div className="mb-1.5 flex flex-wrap gap-1.5">
                {m.images.map((img, idx) => (
                  <img key={idx} src={img.dataUrl} alt={img.name} className="h-16 w-16 rounded-lg border border-white/20 object-cover" />
                ))}
              </div>
            )}
            {m.role === 'user' && m.quotedText && (
              <div className="mb-1.5 rounded-lg border-l-2 border-current/45 bg-black/10 px-2 py-1 text-[11px] leading-4 opacity-85 dark:bg-black/20">
                <div className="line-clamp-3 whitespace-pre-wrap break-words">“{m.quotedText}”</div>
              </div>
            )}
            {m.role === 'assistant' && m.content ? (
              <div className="max-w-none break-words">
                <DesktopMarkdownRenderer content={m.content} streaming={m.status === 'streaming'} />
              </div>
            ) : m.role === 'assistant' && m.status === 'streaming' && m.agentStatus ? null : (
              <div className="whitespace-pre-wrap break-words">
                {m.content || (m.status === 'streaming' ? (isEn ? 'Generating…' : '生成中…') : '')}
                {m.status === 'streaming' && <span className="jy-stream-cursor" />}
              </div>
            )}
          </div>
          {m.role === 'assistant' && m.status !== 'streaming' && m.content && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-1 opacity-75 transition-opacity group-hover:opacity-100">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(m.content);
                  showToast(isEn ? 'Copied reply' : '已复制回答');
                }}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
              >
                <span className="material-icons-round text-[12px]">content_copy</span>
                {isEn ? 'Copy' : '复制'}
              </button>
              <button
                type="button"
                disabled={streaming}
                onClick={() => {
                  const idx = messages.findIndex((item) => item.id === m.id);
                  const prevUser = idx > 0 ? [...messages.slice(0, idx)].reverse().find((item) => item.role === 'user') : null;
                  if (prevUser?.content) {
                    void msgActionsRef.current.sendMessage(prevUser.content);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] disabled:opacity-40"
              >
                <span className="material-icons-round text-[12px]">refresh</span>
                {isEn ? 'Regenerate' : '重新生成'}
              </button>
              <button
                type="button"
                onClick={() => msgActionsRef.current.openInlineCueSave(m.content)}
                className="rounded-full px-2 py-0.5 text-[10px] text-indigo-400 transition-colors hover:bg-indigo-500/12"
              >
                {isEn ? 'Save CUE' : '存为 CUE 卡'}
              </button>
              <button
                type="button"
                onClick={() => void msgActionsRef.current.saveTaskInline(m.content)}
                className="rounded-full px-2 py-0.5 text-[10px] text-emerald-500 transition-colors hover:bg-emerald-500/12 dark:text-emerald-400"
              >
                {isEn ? 'Add Task' : '加入任务'}
              </button>
              <button
                type="button"
                onClick={() => void msgActionsRef.current.saveNoteInline(m.content)}
                className="rounded-full px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
              >
                {isEn ? 'Save Note' : '存笔记'}
              </button>
            </div>
          )}
        </div>
      );
    });
  }, [messages, quickChips, isEn, expandedThinkIds, approvingToolKey, showToast, streaming]);

  if (isOnAiPage) return null;

  const localModels = models.filter((m) => m.kind === 'local');
  const cloudApiModels = models.filter((m) => m.kind === 'profile');
  const cloudCompanionModels = models.filter((m) => m.kind === 'companion');
  const isCloudModel = activeModel?.kind === 'profile' || activeModel?.kind === 'companion';

  const widgetPanel = (
    <div
      data-desktop-ai-widget
      aria-hidden={!embedded && !open}
      inert={!embedded && !open}
      className={
        embedded
          ? 'flex h-[100dvh] w-full flex-col bg-[var(--background)] text-[var(--foreground)]'
          : `${open ? 'jy-ai-quick-panel' : 'jy-ai-exit'} fixed z-[220] flex h-[min(620px,calc(100dvh-104px))] w-[min(436px,calc(100vw-24px))] flex-col overflow-hidden rounded-[26px] border border-white/[0.10] text-[var(--foreground)] shadow-[0_32px_90px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.10)]`
      }
      style={
        embedded
          ? undefined
          : {
              right: pos.right,
              bottom: pos.bottom,
              backgroundColor: 'color-mix(in srgb, var(--card) 84%, transparent)',
              backdropFilter: 'blur(48px) saturate(185%)',
              WebkitBackdropFilter: 'blur(48px) saturate(185%)',
            }
      }
    >
      {/* Draggable Obsidian Glass Header */}
      <div
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        className={`flex items-center justify-between gap-2 border-b border-white/[0.06] bg-transparent px-4 py-3 ${embedded ? '' : 'cursor-grab active:cursor-grabbing'}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-indigo-500/20 text-indigo-300">
            <span className="material-icons-round text-[15px]">auto_awesome</span>
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold tracking-tight">AI 快问</span>
              {activeModel && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-medium ${
                    activeModel.kind === 'profile'
                      ? 'bg-sky-500/15 text-sky-400'
                      : activeModel.kind === 'companion'
                        ? activeModel.companionOnline
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                        : 'bg-[var(--foreground)]/[0.08] text-[var(--muted-foreground)]'
                  }`}
                >
                  {activeModel.kind === 'profile'
                    ? (isEn ? 'Cloud' : '云端')
                    : activeModel.kind === 'companion'
                      ? (activeModel.companionOnline ? (isEn ? 'Relay' : '中转') : (isEn ? 'Offline' : '需插件'))
                      : (isEn ? 'Local' : '本地')}
                </span>
              )}
            </div>
            <div className="truncate text-[10.5px] text-[var(--muted-foreground)]">
              {activeModel ? `${activeModel.providerName} · ${activeModel.id}` : (isEn ? 'No model selected' : '未选择模型')}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => { stopGeneration(); companionSessionRef.current = { provider: '', url: '' }; setMessages([]); setAttachedImages([]); setError(''); sessionIdRef.current = `quick-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; }}
              title="清空当前悬浮对话"
              className="rounded-full bg-[var(--foreground)]/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.12] hover:text-[var(--foreground)]"
            >
              清空
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              onClick={() => void openNativeFloatAi()}
              title="弹出独立桌面置顶小窗（跨应用悬浮）"
              className="rounded-full bg-[var(--foreground)]/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.12] hover:text-[var(--foreground)]"
            >
              置顶
            </button>
          )}
          <button
            type="button"
            onClick={() => void promoteToWorkspace()}
            title={messages.length > 0 ? '将当前悬浮对话转存到主工作台并打开' : '打开完整 JackYun AI 工作台'}
            className="rounded-full bg-[var(--foreground)]/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.12] hover:text-[var(--foreground)]"
          >
            {messages.length > 0 ? '转存' : '工作台'}
          </button>
          {!embedded && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="收起 AI 悬浮窗"
              className="grid h-7 w-7 place-items-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.1] hover:text-[var(--foreground)]"
            >
              <span className="material-icons-round text-base">close</span>
            </button>
          )}
        </div>
      </div>

      {/* Sleek Frosted Control Pill Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/[0.06] bg-transparent px-3.5 py-2 text-[11px]">
        <select
          aria-label={isEn ? 'Select AI model' : '选择本地或云端模型'}
          value={activeModel?.modelSpec || selectedModelKey}
          onChange={(e) => {
            if (e.target.value === '__action::wake-local') {
              void loadModels(true);
              return;
            }
            handleSelectModel(e.target.value);
          }}
          className="max-w-[168px] truncate rounded-full bg-[var(--foreground)]/[0.07] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] outline-none backdrop-blur-md transition-colors hover:bg-[var(--foreground)]/[0.11]"
        >
          {models.length === 0 && <option value="">无可用模型</option>}
          <optgroup label={localModels.length > 0 ? (isEn ? 'Local Models (Agent Ready)' : '本地模型（支持 Agent）') : (isEn ? 'Local Models (Stopped)' : '本地模型（未启动）')}>
            {localModels.length > 0 ? (
              localModels.map((m) => (
                <option key={m.modelSpec} value={m.modelSpec}>
                  {m.loaded ? '● ' : ''}{m.providerName} · {m.id}
                </option>
              ))
            ) : (
              <option value="__action::wake-local">
                {wakingLocalAi ? (isEn ? '⏳ Starting Ollama / LM Studio…' : '⏳ 正在唤醒本地模型…') : (isEn ? '⚡ Start Local Ollama / LM Studio' : '⚡ 唤醒本机模型（Ollama / LM Studio）')}
              </option>
            )}
          </optgroup>
          {cloudApiModels.length > 0 && (
            <optgroup label={isEn ? 'Cloud API (Agent Ready)' : '云端 API（支持 Agent）'}>
              {cloudApiModels.map((m) => (
                <option key={m.modelSpec} value={m.modelSpec}>
                  ☁ {m.providerName} · {m.id}
                </option>
              ))}
            </optgroup>
          )}
          {cloudCompanionModels.length > 0 && (
            <optgroup label={isEn ? 'Cloud Web AI (Companion)' : '云端网页 AI（Companion 中转）'}>
              {cloudCompanionModels.map((m) => (
                <option key={m.modelSpec} value={m.modelSpec}>
                  {m.companionTabOpen ? '● ' : m.companionOnline ? '☁ ' : '○ '}{m.id}（{m.companionTabOpen ? (isEn ? 'Tab Open' : '已打开') : m.companionOnline ? (isEn ? 'Online' : '云端在线') : (isEn ? 'Offline' : '需开插件')}）
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <div className="relative flex flex-wrap items-center gap-1">
          {activeModel?.kind === 'companion' ? (
            <>
              <button
                type="button"
                disabled={wakingLocalAi}
                onClick={() => {
                  const agentCapable = localModels.find((m) => m.loaded) || localModels[0] || cloudApiModels[0];
                  if (agentCapable) {
                    setAgentMode(true);
                    handleSelectModel(agentCapable.modelSpec);
                  } else {
                    setAgentMode(true);
                    void loadModels(true);
                  }
                }}
                title={isEn ? 'Switch to Local/API model to enable Agent tools' : '点击切回本地模型 / 云端 API 以开启 Agent 工具调用'}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--foreground)]/[0.06] px-2 py-0.5 text-[10px] font-semibold text-[var(--muted-foreground)] transition-colors hover:bg-emerald-500/18 hover:text-emerald-600 dark:hover:text-emerald-300 disabled:opacity-50"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${wakingLocalAi ? 'animate-pulse bg-amber-400' : 'bg-[var(--muted-foreground)]/50'}`} />
                {wakingLocalAi ? (isEn ? 'Waking…' : '唤醒中') : 'Agent'}
              </button>
              <span
                title={isEn ? 'Relaying directly to cloud Web AI via JackYun Companion browser extension' : '当前通过 JackYun Companion 浏览器插件直接调用云端网页 AI'}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  activeModel.companionOnline
                    ? 'border-sky-500/35 bg-sky-500/12 text-sky-500 dark:text-sky-400'
                    : 'border-amber-500/35 bg-amber-500/12 text-amber-500 dark:text-amber-400'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${activeModel.companionOnline ? 'bg-sky-400' : 'bg-amber-400'}`} />
                {activeModel.companionOnline ? (isEn ? 'Relay' : '中转在线') : (isEn ? 'Offline' : '需开插件')}
              </span>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setAgentMode((v) => !v)}
                title={agentMode ? (isEn ? 'Agent Mode ON: AI can call tasks, notes, timetable, CUE & plugins' : 'Agent 模式已开启：可直接调用任务、笔记、课表、CUE 卡与插件工具') : (isEn ? 'Switch to Agent Mode' : '点击开启 Agent 工具调用模式')}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  agentMode
                    ? 'bg-emerald-500/18 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${agentMode ? 'bg-emerald-400' : 'bg-[var(--muted-foreground)]/50'}`} />
                {agentMode ? 'Agent' : (isEn ? 'Chat' : '普通')}
              </button>
              {agentMode && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const order: Array<'review' | 'auto' | 'turbo'> = ['review', 'auto', 'turbo'];
                      const next = order[(order.indexOf(permissionMode) + 1) % order.length];
                      setPermissionMode(next);
                      try { window.localStorage.setItem('jackyun_ai_permission_mode_v1', next); } catch {}
                    }}
                    title={
                      permissionMode === 'review'
                        ? (isEn ? 'Request to Review: Ask approval before reading data, writing data, or running commands' : 'Request to Review：读取数据、写入修改、执行命令前均需你确认（点击切换）')
                        : permissionMode === 'auto'
                          ? (isEn ? 'Auto: Read data automatically; ask approval before writes or commands' : 'Auto：可读数据，写入修改与执行命令前需你授权（点击切换）')
                          : (isEn ? 'Turbo: Run reads, writes, and commands automatically without prompts' : 'Turbo：读取、写入与命令全部自动执行，不弹窗打断（点击切换）')
                    }
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      permissionMode === 'review'
                        ? 'bg-amber-500/16 text-amber-700 dark:text-amber-300'
                        : permissionMode === 'auto'
                          ? 'bg-[var(--foreground)]/[0.08] text-[var(--foreground)]'
                          : 'bg-violet-500/18 text-violet-700 dark:text-violet-300'
                    }`}
                  >
                    {permissionMode === 'review'
                      ? 'Review'
                      : permissionMode === 'auto'
                        ? 'Auto'
                        : 'Turbo'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllowWebSearch((v) => !v)}
                    title={allowWebSearch ? (isEn ? 'Web search enabled for Agent' : 'Agent 联网搜索已开启') : (isEn ? 'Allow Agent web search' : '允许 Agent 联网搜索')}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      allowWebSearch
                        ? 'bg-sky-500/18 text-sky-700 dark:text-sky-300'
                        : 'bg-[var(--foreground)]/[0.06] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {isEn ? 'Web' : '联网'}
                  </button>
                </>
              )}
            </>
          )}
          <button
            type="button"
            disabled={loadingModels}
            onClick={() => void loadModels(localModels.length === 0)}
            className="rounded-full bg-[var(--foreground)]/[0.06] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)] disabled:opacity-50"
          >
            {wakingLocalAi ? (isEn ? 'Waking…' : '唤醒中…') : (isEn ? 'Rescan' : '重扫')}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !notePickerOpen;
              setNotePickerOpen(next);
              if (next) void loadVaultNotes();
            }}
            className="rounded-full bg-[var(--foreground)]/[0.06] px-2 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.11] hover:text-[var(--foreground)]"
            title={isEn ? 'Attach a note from local Notes Vault' : '引用本地笔记库中的笔记作为上下文'}
          >
            {isEn ? 'Notes' : '引用笔记'}
          </button>
          {notePickerOpen && (
            <div
              className="absolute left-0 top-full z-40 mt-1 max-h-52 w-56 overflow-y-auto rounded-xl border border-[var(--card-border-hover)] bg-[var(--background)] p-1.5 shadow-2xl"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--background) 96%, transparent)',
                backdropFilter: 'blur(24px)',
                WebkitBackdropFilter: 'blur(24px)',
              }}
            >
              {vaultNotes.length === 0 ? (
                <div className="px-2 py-3 text-center text-[10px] text-[var(--muted-foreground)]">
                  {isEn ? 'No local notes found' : '暂无本地笔记'}
                </div>
              ) : (
                vaultNotes.map((n) => (
                  <button
                    key={n.filename}
                    type="button"
                    onClick={() => void attachVaultNote(n.filename)}
                    className="block w-full truncate rounded-lg px-2 py-1.5 text-left text-[11px] text-[var(--foreground)] hover:bg-[var(--background)]"
                  >
                    {n.title}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 rounded-full bg-[var(--foreground)]/[0.06] p-0.5">
          {([
            ['off', '不思考'],
            ['low', '轻'],
            ['medium', '中'],
            ['high', '深'],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setThinkingEffort(val)}
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-all ${
                thinkingEffort === val
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Zero-layout-shift scanning indicator */}
      <div className="relative h-0.5 w-full overflow-hidden">
        {loadingModels && (
          <div
            role="status"
            aria-label={wakingLocalAi ? (isEn ? 'Starting local AI server' : '正在唤醒本地模型服务') : (isEn ? 'Scanning for models' : '正在扫描模型')}
            className="h-full w-full animate-pulse bg-gradient-to-r from-transparent via-[var(--brand)] to-transparent"
          />
        )}
      </div>
      {localWakeNotice && !loadingModels && (
        <div role="status" className="mx-3 mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--foreground)]/[0.045] px-2.5 py-1.5 text-[10.5px] text-[var(--foreground)]">
          <span className="min-w-0 flex-1 leading-snug">{localWakeNotice}</span>
          {localModels.length === 0 && (
            <button
              type="button"
              onClick={() => {
                setLocalWakeNotice('');
                router.push('/ai');
              }}
              className="shrink-0 rounded-full bg-[var(--foreground)]/[0.09] px-2 py-0.5 text-[10px] font-medium hover:bg-[var(--foreground)]/[0.15]"
            >
              {isEn ? 'Configure' : '去配置'}
            </button>
          )}
        </div>
      )}
      {modelScanFailed && (
        <p role="status" className="px-3 py-1.5 text-[11px] text-[var(--muted-foreground)]">
          {isEn ? 'Model scan failed. Check the local server and rescan.' : '模型扫描失败。请检查本机服务，再重新扫描。'}
        </p>
      )}

      {/* Context Pill */}
      {contextText && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.05] bg-[var(--foreground)]/[0.025] px-3.5 py-1.5 text-[11px]">
          <label className="flex min-w-0 cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={attachContext}
              onChange={(e) => setAttachContext(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--foreground)]"
            />
            <span className="truncate font-medium text-[var(--foreground)]">
              {isEn ? 'Bound: ' : '已绑定：'}{contextLabel || (isEn ? 'Current context' : '当前内容')}
            </span>
          </label>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              title={isEn ? 'Chat clears automatically when switching CUE, note, task, or page' : '切换 CUE / 笔记 / 任务或页面时自动清空对话，避免上下文冲突'}
              className="rounded-full bg-[var(--foreground)]/[0.07] px-2 py-0.5 text-[9.5px] font-medium text-[var(--muted-foreground)]"
            >
              {isEn ? 'Auto-reset' : '切换自动清空'}
            </span>
            <button
              type="button"
              onClick={() => {
                setContextText('');
                setContextLabel('');
                setAttachContext(false);
              }}
              className="shrink-0 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {isEn ? 'Clear' : '清除'}
            </button>
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          ref={listRef}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              userScrolledUpRef.current = true;
              setShowJumpBottom(true);
            }
          }}
          onScroll={(e) => {
            const el = e.currentTarget;
            const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (dist <= 20) {
              userScrolledUpRef.current = false;
              setShowJumpBottom(false);
            } else if (dist > 44) {
              userScrolledUpRef.current = true;
              setShowJumpBottom(true);
            }
          }}
          className="h-full space-y-3 overflow-y-auto overscroll-contain p-3"
        >
        {renderedMessages}

        {/* Inline Save-as-CUE Card Form (zero page switch!) */}
        {cueDraft.open && (
          <div className="space-y-2 rounded-2xl border border-[var(--card-border-hover)] bg-[var(--foreground)]/[0.05] p-3 text-xs backdrop-blur-md">
            <div className="flex items-center justify-between">
              <strong className="text-[var(--brand)]">原地保存为 CUE 卡片</strong>
              <button
                type="button"
                onClick={() => setCueDraft((p) => ({ ...p, open: false }))}
                className="text-[11px] text-[var(--muted-foreground)]"
              >
                取消
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                value={cueDraft.subjectName}
                onChange={(e) => setCueDraft((p) => ({ ...p, subjectName: e.target.value }))}
                placeholder="学科"
                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-xs"
              />
              <input
                value={cueDraft.unit}
                onChange={(e) => setCueDraft((p) => ({ ...p, unit: e.target.value }))}
                placeholder="单元"
                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-xs"
              />
            </div>
            <input
              value={cueDraft.prompt}
              onChange={(e) => setCueDraft((p) => ({ ...p, prompt: e.target.value }))}
              placeholder="CUE 题干"
              className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-xs"
            />
            <textarea
              value={cueDraft.answer}
              onChange={(e) => setCueDraft((p) => ({ ...p, answer: e.target.value }))}
              rows={3}
              placeholder="参考答案与得分点"
              className="w-full resize-none rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-xs"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={cueDraft.saving || !cueDraft.prompt.trim()}
                onClick={() => void saveCueInline()}
                className="rounded-lg bg-[var(--brand)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-40"
              >
                {cueDraft.saving ? '保存中…' : '确认写入 CUE 库'}
              </button>
            </div>
          </div>
        )}
        </div>
        {showJumpBottom && (
          <button
            type="button"
            onClick={() => {
              userScrolledUpRef.current = false;
              setShowJumpBottom(false);
              if (listRef.current) {
                listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
              }
            }}
            title={isEn ? 'Scroll to bottom' : '回到底部'}
            className="jy-spring-btn absolute bottom-2.5 right-3 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--card-border-hover)] bg-[var(--card)]/80 text-[var(--foreground)] shadow-lg backdrop-blur-xl"
          >
            <span className="material-icons-round text-base">arrow_downward</span>
          </button>
        )}
      </div>

      {streaming && (
        <div className="bg-transparent px-3.5 pt-1.5">
          <div className="rounded-2xl bg-[var(--foreground)]/[0.05] px-3 py-2 backdrop-blur-md">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-indigo-400" />
                <span className="shrink-0 font-mono text-[10px] text-[var(--muted-foreground)]">{quickAiStage}/3</span>
                <span className="truncate font-medium text-[var(--foreground)]/90">
                  {quickAiStage === 1
                    ? (activeModel?.kind === 'companion'
                        ? (isEn ? 'Relaying to cloud AI…' : '正在连接云端 AI…')
                        : isCloudModel
                          ? (isEn ? 'Connecting to cloud API…' : '正在连接云端 API…')
                          : (isEn ? 'Connecting to local model…' : '正在连接本机模型…'))
                    : quickAiStage === 2
                      ? (isEn ? 'Reasoning…' : '正在深度思考…')
                      : (isEn ? 'Generating answer…' : '流式生成回答中…')}
                </span>
              </div>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--muted-foreground)]">
                {activeModel?.id || 'AI'} · {quickAiSmooth.elapsedSec.toFixed(1)}s · {Math.round(quickAiSmooth.percent)}%
              </span>
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--foreground)]/[0.08]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-400 to-violet-400 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(4, quickAiSmooth.percent))}%` }}
              />
            </div>
          </div>
        </div>
      )}
      {error && (
        <div className="border-t border-rose-500/20 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-500">
          {error}
        </div>
      )}
      {toast && (
        <div className="border-t border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
          {toast}
        </div>
      )}

      {/* Floating Glass Capsule Composer */}
      <div
        className="border-t border-white/[0.06] bg-transparent p-3"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handleImageFiles(e.dataTransfer.files);
        }}
      >
        {/* Quoted Selection Card directly above the input so user sees what is quoted */}
        {attachContext && contextText && (contextLabel.includes('划选') || contextLabel.includes('引用') || contextLabel.includes('Quoted')) && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-[#2563eb]/30 bg-[#2563eb]/[0.08] px-2.5 py-2 text-[11px]">
            <div className="min-w-0 flex-1 border-l-2 border-[#3b82f6] pl-2">
              <div className="text-[10px] font-semibold text-[#3b82f6]">
                {isEn ? 'Quoted Selection' : '已自动引用划词'}
              </div>
              <div className="mt-0.5 line-clamp-2 break-words text-[var(--foreground)]/90">
                “{contextText}”
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setContextText('');
                setContextLabel('');
                setAttachContext(false);
              }}
              title={isEn ? 'Remove quote' : '移除引用'}
              className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[var(--muted-foreground)] hover:bg-black/10 hover:text-[var(--foreground)] dark:hover:bg-white/10"
            >
              ×
            </button>
          </div>
        )}
        {attachedImages.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachedImages.map((img, i) => (
              <div key={i} className="relative">
                <img src={img.dataUrl} alt={img.name} className="h-12 w-12 rounded-lg border border-[var(--card-border)] object-cover" />
                <button
                  type="button"
                  onClick={() => setAttachedImages((prev) => prev.filter((_, idx) => idx !== i))}
                  className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-zinc-900 text-[10px] text-white"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {(voiceMode || voiceRecording || voiceTranscribing || voiceHint) && (
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px]">
            <span className="font-medium text-emerald-700 dark:text-emerald-300">
              {voiceHint || (voiceMode ? (isEn ? 'Voice Mode active' : '语音模式运行中') : '')}
            </span>
            <div className="flex items-center gap-1">
              {voiceMode && (voicePhase === 'speaking' || voicePhase === 'idle') && !streaming && (
                <button
                  type="button"
                  onClick={() => void startQuickVoiceRecording(true)}
                  className="rounded-md border border-emerald-500/40 px-2 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-200"
                >
                  {isEn ? 'Speak' : '说话'}
                </button>
              )}
              {voiceMode && (
                <button
                  type="button"
                  onClick={stopQuickVoiceMode}
                  className="rounded-md border border-rose-500/35 px-2 py-0.5 font-semibold text-rose-600 hover:bg-rose-500/15 dark:text-rose-300"
                >
                  {isEn ? 'Exit' : '退出语音'}
                </button>
              )}
            </div>
          </div>
        )}
        <div className="rounded-[22px] bg-[var(--foreground)]/[0.06] p-2 backdrop-blur-xl transition-colors focus-within:bg-[var(--foreground)]/[0.095]">
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*,.heic,.heif,.avif,.bmp,.tiff,.tif,.gif,.svg,.webp,.png,.jpg,.jpeg"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleImageFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items || []);
              const imgs = items.filter((it) => it.type.startsWith('image/')).map((it) => it.getAsFile()).filter(Boolean) as File[];
              if (imgs.length > 0) {
                e.preventDefault();
                void handleImageFiles(imgs);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            rows={2}
            placeholder={
              attachContext && contextText && (contextLabel.includes('划选') || contextLabel.includes('引用') || contextLabel.includes('Quoted'))
                ? (isEn ? 'Ask about the quote above, or press Enter to explain…' : '针对上方引用提问，或直接按 Enter 解释…')
                : (isEn ? 'Ask anything or paste screenshot (⌘V), Enter to send…' : '输入问题或 ⌘V 粘贴截图，Enter 发送…')
            }
            className="min-h-[38px] max-h-28 w-full resize-none bg-transparent px-2 py-1 text-xs leading-5 text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none"
          />
          <div className="mt-1 flex items-center justify-between gap-1.5 px-0.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="上传或粘贴截图（支持 ⌘V 粘贴图片）"
                onClick={() => imageInputRef.current?.click()}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]"
              >
                <span className="material-icons-round text-[17px]">image</span>
              </button>
              <button
                type="button"
                disabled={voiceTranscribing}
                title={voiceRecording ? (isEn ? 'Stop mic & transcribe' : '停止录音并转写') : (isEn ? 'Mic dictation (Whisper)' : '麦克风模式（语音转文字）')}
                onClick={() => (voiceRecording ? stopQuickVoiceRecording(false) : void startQuickVoiceRecording(false))}
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-all ${
                  voiceRecording
                    ? 'animate-pulse bg-rose-500 text-white'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="material-icons-round text-[17px]">{voiceRecording ? 'stop' : 'mic_none'}</span>
              </button>
              <button
                type="button"
                disabled={voiceTranscribing && !voiceMode}
                title={voiceMode ? (isEn ? 'Exit Voice Mode' : '退出语音模式') : (isEn ? 'Voice Mode (Hands-free + TTS)' : '语音模式（免动手对话 + 朗读）')}
                onClick={toggleQuickVoiceMode}
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-all ${
                  voiceMode
                    ? 'bg-emerald-500 text-white'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="material-icons-round text-[17px]">graphic_eq</span>
              </button>
            </div>
            {streaming ? (
              <button
                type="button"
                onClick={stopGeneration}
                aria-label={isEn ? 'Stop' : '停止生成'}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-rose-600 text-white hover:bg-rose-500"
              >
                <span className="material-icons-round text-base">stop</span>
              </button>
            ) : (
              <button
                type="button"
                aria-label={isEn ? 'Send' : '发送'}
                disabled={!input.trim() && attachedImages.length === 0 && !(attachContext && contextText && (contextLabel.includes('划选') || contextLabel.includes('引用') || contextLabel.includes('Quoted')))}
                onClick={() => void sendMessage()}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--foreground)] text-[var(--background)] disabled:opacity-30"
              >
                <span className="material-icons-round text-base">arrow_upward</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) return widgetPanel;

  return typeof document === 'undefined' ? null : createPortal(
    <>
      {/* Global Selection Popover Bar */}
      {selectionBar && (
        <div
          data-desktop-ai-selection-bar
          style={{
            left: selectionBar.x,
            top: selectionBar.y,
            transform: selectionBar.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
            backgroundColor: 'color-mix(in srgb, var(--background) 94%, transparent)',
            backdropFilter: 'blur(24px) saturate(160%)',
            WebkitBackdropFilter: 'blur(24px) saturate(160%)',
          }}
          className="jy-modal-in fixed z-[230] flex w-max max-w-[calc(100vw-16px)] flex-nowrap items-center gap-1 whitespace-nowrap rounded-full border border-[var(--card-border-hover)] bg-[var(--background)] px-1.5 py-1 text-xs shadow-[0_14px_40px_rgba(0,0,0,0.52)]"
        >
          <button
            type="button"
            onClick={() => handleSelectionAction('ask')}
            className="jy-spring-btn inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--foreground)] px-2.5 py-1 text-[11px] font-semibold text-[var(--background)] hover:opacity-90"
          >
            <span className="material-icons-round text-xs">auto_awesome</span>
            <span>{isEn ? 'Ask AI' : '问 AI'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectionAction('explain')}
            className="jy-spring-btn shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            {isEn ? 'Explain' : '解释'}
          </button>
          <button
            type="button"
            onClick={() => handleSelectionAction('cue')}
            className="jy-spring-btn shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            {isEn ? 'CUE Card' : '制 CUE 卡'}
          </button>
          <button
            type="button"
            onClick={() => handleSelectionAction('practice')}
            className="jy-spring-btn shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            {isEn ? 'Practice' : '变式题'}
          </button>
        </div>
      )}

      {/* Draggable In-Page Floating AI Widget */}
      {widgetVisible && widgetPanel}

      {/* Sleek Obsidian Glass Bottom-Right Floating Launcher (Desktop >=1024px only; never blocks mobile dock or /m) */}
      {!pathname.startsWith('/m') && (
        <button
          type="button"
          onClick={openWidgetWithCurrentPage}
          aria-label={isEn ? 'Open Quick AI (⌘J)' : '打开 AI 悬浮快问 (⌘J)'}
          title={isEn ? 'Quick AI (⌘J) · Select any text to ask immediately' : 'AI 悬浮快问 (⌘J) · 划选任意文字也能直接呼出'}
          style={{
            backgroundColor: 'color-mix(in srgb, var(--card) 78%, transparent)',
            backdropFilter: 'blur(32px) saturate(180%)',
            WebkitBackdropFilter: 'blur(32px) saturate(180%)',
          }}
          className="fixed bottom-5 right-5 z-[210] hidden h-11 items-center gap-2 rounded-full border border-[var(--card-border-hover)] px-4 text-xs font-semibold text-[var(--foreground)] shadow-[0_14px_38px_rgba(0,0,0,0.36),inset_0_1px_0_rgba(255,255,255,0.18)] lg:flex"
        >
          <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--foreground)] text-[var(--background)]">
            <span className="material-icons-round text-[13px]">auto_awesome</span>
          </span>
          <span>{open ? (isEn ? 'Hide AI' : '收起快问') : (isEn ? 'Quick AI' : 'AI 快问')}</span>
        </button>
      )}
    </>, document.body
  );
}
