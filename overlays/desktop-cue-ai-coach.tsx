'use client';

import { useDesktopLiveActivity } from '@/lib/desktop-live-activities';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LearningStatus, StudyCue } from '@/lib/learning/schedule-control';
import {
  getCueInteractiveModes,
  type CueInteractiveMode,
  type FsrsGrade,
} from '@/lib/learning/cue-fsrs';
import {
  BUILTIN_WHISPER_MODELS,
  getSavedWhisperSelection,
  preloadBuiltinWhisper,
  resolveSmartWhisperModel,
  saveBuiltinWhisperModel,
  transcribeWithBuiltinWhisper,
  type BuiltinWhisperSelection,
  type WhisperProgressEvent,
} from '@/lib/learning/local-whisper-stt';
import { AiProgressBar, useSmoothAiProgress } from '@/components/ui/ai-progress-bar';
import {
  discoverLocalModelForTask,
  saveLocalModelRoutingPref,
  type DiscoveredLocalModel,
} from '@/lib/learning/local-model-router';
import { speakWithConfig, stopSpeaking } from '@/lib/tts-config';

interface CoachModelOption {
  key: string;
  id: string;
  label: string;
  kind: 'local' | 'profile';
  modelSpec: string;
  port?: number;
  protocol?: string;
  loaded?: boolean;
}

interface CoachMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface SttConfig {
  engine: 'builtin-whisper' | 'browser' | 'whisper';
  builtinModel: BuiltinWhisperSelection;
  useHfMirror: boolean;
  language: 'zh-CN' | 'en-US' | 'auto';
  endpointUrl: string;
  apiKey: string;
  model: string;
}

const STT_STORAGE_KEY = 'jackyun_cue_stt_config_v3';
const LEGACY_STT_STORAGE_KEY = 'jackyun_cue_stt_config_v2';
const DESKTOP_UI_PREFS_STT_KEY = 'jackyun_cue_stt_v2';

const DEFAULT_STT_CONFIG: SttConfig = {
  engine: 'builtin-whisper',
  builtinModel: 'auto',
  useHfMirror: true,
  language: 'auto',
  endpointUrl: '',
  apiKey: '',
  model: 'FunAudioLLM/SenseVoiceSmall',
};

function loadSttConfig(): SttConfig {
  if (typeof window === 'undefined') return DEFAULT_STT_CONFIG;
  const globalModel = getSavedWhisperSelection();
  try {
    const raw = window.localStorage.getItem(STT_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_STT_CONFIG, ...(JSON.parse(raw) as Partial<SttConfig>), builtinModel: globalModel };
    }
    const legacyRaw = window.localStorage.getItem(LEGACY_STT_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<SttConfig>;
      const migrated: SttConfig = {
        ...DEFAULT_STT_CONFIG,
        engine: legacy.engine ?? DEFAULT_STT_CONFIG.engine,
        useHfMirror: legacy.useHfMirror ?? DEFAULT_STT_CONFIG.useHfMirror,
        endpointUrl: legacy.endpointUrl ?? '',
        apiKey: legacy.apiKey ?? '',
        model: legacy.model ?? DEFAULT_STT_CONFIG.model,
        language: legacy.language === 'en-US' ? 'en-US' : 'auto',
        builtinModel: globalModel,
      };
      window.localStorage.setItem(STT_STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }
    return { ...DEFAULT_STT_CONFIG, builtinModel: globalModel };
  } catch {
    return { ...DEFAULT_STT_CONFIG, builtinModel: globalModel };
  }
}

function saveSttConfig(cfg: SttConfig) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STT_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
  void fetch('/__desktop/v1/ui-prefs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: DESKTOP_UI_PREFS_STT_KEY, value: cfg }),
  }).catch(() => {});
}

function buildSystemPrompt(cue: StudyCue, mode: CueInteractiveMode): string {
  const facts = [
    `学科：${cue.subjectName || '未分类'}${cue.unit ? ` · ${cue.unit}` : ''}`,
    `题型：${cue.type || 'general'}`,
    `题目/提示：${cue.prompt}`,
    cue.subtitle ? `补充说明：${cue.subtitle}` : '',
    cue.answer ? `参考答案（保密，不要直接全盘托出，用于对照判分）：${cue.answer}` : '',
    cue.markingPoints?.length ? `官方得分点：\n- ${cue.markingPoints.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const roleInstructions: Record<CueInteractiveMode, string> = {
    'feynman-voice':
      '你现在扮演一位聪明但刚入门的「初学者」。请先热情邀请学生用自己的话把这道 CUE 讲给你听。当学生讲完后：\n1. 如果遗漏关键得分点或有模糊处，用初学者的口吻追问 1 个具体问题；\n2. 给出清晰简短的得分点对照（✅ 已讲透 / ❌ 遗漏或偏差 / 💡 考场提分建议），并在最后一行给出建议掌握档位：【建议评级：忘了 / 模糊 / 想起 / 秒过】。',
    socratic:
      '你是一位苏格拉底式导师。绝对不要一开始就泄露答案！请先提出 1 个最核心的引导性小问题，根据学生的回答一步步追问，帮学生自己把完整逻辑拼出来；当学生答出全部关键点后，再对照官方得分点做简洁总结并给出【建议评级：忘了 / 模糊 / 想起 / 秒过】。',
    'variant-exam':
      '你是一位严苛但高效的命题老师。请基于这道 CUE 的核心考点，立刻出一道【全新的变式考题】（换情景、换数字或换问法，不要照抄原题题干！），等学生作答后再逐条对照得分点批改，指出易错点并给出【建议评级：忘了 / 模糊 / 想起 / 秒过】。',
    'cloze-steps':
      '请把这道 CUE 的参考答案/公式/推导步骤改编成 3–4 个关键挖空（用 `_____(1)`、`_____(2)` 表示），先只发挖空题让学生依次作答；学生作答后再逐空核对并给出【建议评级：忘了 / 模糊 / 想起 / 秒过】。',
    'error-spot':
      '请故意写一段看似专业流畅、但暗藏 1–2 处典型考场陷阱/概念混淆的“错误回答”，邀请学生来当阅卷老师挑错！等学生指出错误后，揭晓所有陷阱并对照得分点评价，给出【建议评级：忘了 / 模糊 / 想起 / 秒过】。',
  };

  return `你是 JackYun 本机智能学习陪练，正在辅助学生深度掌握一条 CUE 记忆卡片。请用简洁清晰的中文交流（专业英文术语保留原文），不要长篇大论。\n\n【当前 CUE 信息】\n${facts}\n\n【当前互动模式规则】\n${roleInstructions[mode]}`;
}

function buildOpenerPrompt(mode: CueInteractiveMode): string {
  if (mode === 'feynman-voice') return '你好！我是一个刚入门的初学者，这道题我有点懵，你能用自己的话讲给我听吗？（你可以直接点麦克风口述，或打字）';
  if (mode === 'socratic') return '请用苏格拉底式提问法，针对这道 CUE 提出第一个引导问题（不要透露答案）。';
  if (mode === 'variant-exam') return '请立刻基于这道 CUE 的核心考点，出一道全新的变式考题或情景题，先不要公布答案。';
  if (mode === 'cloze-steps') return '请把这道 CUE 的核心公式或关键步骤做成 3–4 个挖空题考我，先不要公布答案。';
  return '请故意写一段含 1–2 处典型考场错误的回答，让我来挑错！先不要揭晓答案。';
}

export default function CueAiCoach({
  cue,
  onClose,
  onQuickRate,
}: {
  cue: StudyCue;
  onClose: () => void;
  onQuickRate?: (status: LearningStatus, grade: FsrsGrade) => void;
}) {
  const modeSpecs = useMemo(() => getCueInteractiveModes(cue), [cue]);
  const defaultMode = useMemo(
    () => modeSpecs.find((m) => m.recommended && !m.disabledReason)?.id ?? 'variant-exam',
    [modeSpecs],
  );
  const [mode, setMode] = useState<CueInteractiveMode>(defaultMode);
  const [models, setModels] = useState<CoachModelOption[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'offline'>('loading');

  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');

  // STT State
  const [sttConfig, setSttConfig] = useState<SttConfig>(() => loadSttConfig());
  useEffect(() => {
    let cancelled = false;
    void fetch(`/__desktop/v1/ui-prefs?key=${encodeURIComponent(DESKTOP_UI_PREFS_STT_KEY)}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.found || !data.value || typeof data.value !== 'object') return;
        const remote = data.value as Partial<SttConfig>;
        const hydrated: SttConfig = {
          ...DEFAULT_STT_CONFIG,
          ...remote,
          builtinModel: remote.builtinModel ?? getSavedWhisperSelection(),
        };
        setSttConfig(hydrated);
        try {
          window.localStorage.setItem(STT_STORAGE_KEY, JSON.stringify(hydrated));
        } catch {
          // ignore
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const [sttSettingsOpen, setSttSettingsOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const coachBusy = streaming || transcribing;
  const coachLastContent = messages[messages.length - 1]?.role === 'assistant' ? messages[messages.length - 1]?.content : '';
  const coachStage: 1 | 2 | 3 = transcribing ? 1 : coachLastContent ? 3 : 2;
  const coachSmooth = useSmoothAiProgress(
    coachBusy,
    coachStage === 1 ? 18 : coachStage === 2 ? 25 : 58,
    coachStage === 1 ? 88 : coachStage === 2 ? 55 : 95,
  );
  const [whisperProgress, setWhisperProgress] = useState<{
    label: string;
    pct?: number;
    detail?: string;
  } | null>(null);
  useDesktopLiveActivity('whisper', transcribing ? whisperProgress : null);
  const whisperAbort = useRef<AbortController | null>(null);
  const closedRef = useRef(false);
  const reportWhisperProgress = useCallback((event: WhisperProgressEvent) => {
    if (event.status === 'progress_total' || event.status === 'progress') {
      const { loaded, total, progress } = event;
      // Some model hosts omit sizes. Keep the current stage visible without estimating a percentage.
      if (typeof total !== 'number' || total <= 0 || typeof progress !== 'number' || !Number.isFinite(progress)) return;
      const pct = Math.max(0, Math.min(100, Math.round(progress)));
      const detail = typeof loaded === 'number'
        ? `${(loaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MiB`
        : undefined;
      if (event.status === 'progress_total') {
        setWhisperProgress({
          label: pct === 100 ? '正在读取剩余文件或初始化模型…' : '正在读取或下载模型文件…',
          pct,
          detail,
        });
      }
      return;
    }
    if (event.status === 'decoding') setWhisperProgress({ label: '正在准备录音…' });
    if (event.status === 'loading') setWhisperProgress({ label: '正在检查模型缓存和下载源…' });
    if (event.status === 'ready') setWhisperProgress({ label: '模型已加载…' });
    if (event.status === 'transcribing') setWhisperProgress({ label: '正在本地转写录音…' });
  }, []);
  const [whisperReady, setWhisperReady] = useState(false);
  const [sttHint, setSttHint] = useState('');
  const [localSttOnline, setLocalSttOnline] = useState<string | null>(null);

  // Full-Duplex Hands-Free Voice Tutor (VAD + STT + LLM + TTS)
  const [handsFree, setHandsFree] = useState(false);
  const [duplexPhase, setDuplexPhase] = useState<'idle' | 'speaking' | 'listening' | 'transcribing' | 'thinking'>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const handsFreeRef = useRef(false);
  const messagesRef = useRef<CoachMessage[]>([]);
  const modeRef = useRef<CueInteractiveMode>(mode);
  const vadCleanupRef = useRef<(() => void) | null>(null);
  const startRecordingRef = useRef<((autoSend?: boolean) => Promise<void>) | null>(null);
  const callLocalLlmRef = useRef<((nextMessages: CoachMessage[], activeMode: CueInteractiveMode, overrideModel?: CoachModelOption | null) => Promise<void>) | null>(null);
  const activeModelRef = useRef<CoachModelOption | null>(null);

  useEffect(() => { handsFreeRef.current = handsFree; }, [handsFree]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  const recognitionRef = useRef<unknown>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadAvailableModels = useCallback(async (tryAutoStart = false): Promise<CoachModelOption[]> => {
    const combined: CoachModelOption[] = [];
    let preferredKey = '';
    try {
      let { models: list, picked } = await discoverLocalModelForTask('cue-coach');
      if (list.length === 0 && tryAutoStart) {
        await fetch('/__desktop/v1/local-ai/discover?autoStart=1', { cache: 'no-store' }).catch(() => null);
        const retry = await discoverLocalModelForTask('cue-coach');
        list = retry.models;
        picked = retry.picked;
      }
      for (const m of list) {
        const key = `${m.port}::${m.id}`;
        combined.push({
          key,
          id: m.id,
          label: m.id,
          kind: 'local',
          modelSpec: `local::${m.port}::${m.protocol}::${m.id}`,
          port: m.port,
          protocol: m.protocol,
          loaded: m.loaded,
        });
      }
      if (picked) preferredKey = `${picked.port}::${picked.id}`;
    } catch {
      // Ignore local discovery errors
    }

    try {
      const profRes = await fetch('/__desktop/v1/local-ai/profiles', { cache: 'no-store' });
      const profData = await profRes.json().catch(() => ({}));
      const profiles = Array.isArray(profData?.result?.profiles) ? profData.result.profiles : [];
      for (const p of profiles as Array<{ id?: string; name?: string; model?: string; hasApiKey?: boolean }>) {
        if (!p?.id || !p.hasApiKey) continue;
        const key = `profile::${p.id}`;
        combined.push({
          key,
          id: p.model || p.name || p.id,
          label: `☁️ ${p.name || p.model || 'Cloud API'}`,
          kind: 'profile',
          modelSpec: key,
          loaded: true,
        });
      }
    } catch {
      // Ignore profile load errors
    }

    setModels(combined);
    if (combined.length > 0) {
      setSelectedModelKey((prev) => {
        if (prev && combined.some((m) => m.key === prev)) return prev;
        let savedPref = '';
        try {
          const raw = window.localStorage.getItem('jackyun_local_model_routing_v1');
          if (raw) savedPref = String((JSON.parse(raw) as Record<string, string>)['cue-coach'] || '');
        } catch {}
        if (savedPref && combined.some((m) => m.key === savedPref)) return savedPref;
        if (preferredKey && combined.some((m) => m.key === preferredKey)) return preferredKey;
        return combined[0].key;
      });
      setModelStatus('ready');
    } else {
      setModelStatus('offline');
    }
    return combined;
  }, []);

  // Discover local LLM, cloud profiles & local STT on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await loadAvailableModels(true);
      } catch {
        if (!cancelled) setModelStatus('offline');
      }
    })();

    void (async () => {
      try {
        const res = await fetch('/__desktop/v1/stt/status', { cache: 'no-store' });
        const data = await res.json();
        const srv = (data?.servers ?? []).find((s: { online?: boolean; name?: string }) => s.online);
        if (!cancelled) {
          setLocalSttOnline(srv ? srv.name : data?.cli?.mlxWhisper ? 'mlx_whisper (本地 CLI)' : null);
        }
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [loadAvailableModels]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming]);

  const activeModel = useMemo(
    () => models.find((m) => m.key === selectedModelKey) ?? models[0] ?? null,
    [models, selectedModelKey],
  );
  useEffect(() => { activeModelRef.current = activeModel; }, [activeModel]);

  const speakAssistantReply = useCallback((rawText: string, onDone?: () => void) => {
    if (typeof window === 'undefined') {
      onDone?.();
      return;
    }
    const clean = rawText
      .replace(/[#*_`>~]/g, ' ')
      .replace(/\[[^\]]+\]\([^)]+\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) {
      onDone?.();
      return;
    }
    setDuplexPhase('speaking');
    setSttHint('🔊 AI 私教正在语音回复（可随时点打断）…');
    speakWithConfig(
      clean,
      undefined,
      () => {
        if (handsFreeRef.current) {
          onDone?.();
        } else {
          setDuplexPhase('idle');
        }
      },
    );
  }, []);

  const callLocalLlm = useCallback(
    async (nextMessages: CoachMessage[], activeMode: CueInteractiveMode, overrideModel?: CoachModelOption | null) => {
      let targetModel = overrideModel ?? activeModelRef.current ?? activeModel;
      if (!targetModel) {
        const refreshed = await loadAvailableModels(true);
        targetModel = refreshed[0] ?? null;
      }
      if (!targetModel) {
        setError('未检测到可用大模型（已尝试探测本机 LM Studio / Ollama 与云端档案）。请启动本地模型或配置 API 档案后重试。');
        setDuplexPhase('idle');
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      if (handsFreeRef.current) setDuplexPhase('thinking');
      setError('');

      // Ensure strict system -> user -> assistant alternation (some LLM chat templates reject assistant-first messages)
      const cleanedTurns = nextMessages
        .filter((m) => m.content && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));
      if (cleanedTurns.length > 0 && cleanedTurns[0].role === 'assistant') {
        cleanedTurns.unshift({ role: 'user', content: '请开始这道题的费曼语音陪练。' });
      }
      const payloadMessages = [
        { role: 'system', content: buildSystemPrompt(cue, activeMode) },
        ...cleanedTurns,
      ];

      setMessages([...nextMessages, { role: 'assistant', content: '' }]);

      try {
        const reqPayload: Record<string, unknown> = {
          model: targetModel.kind === 'profile' ? targetModel.modelSpec : targetModel.id,
          messages: payloadMessages,
          stream: true,
          temperature: activeMode === 'variant-exam' || activeMode === 'error-spot' ? 0.75 : 0.55,
          maxTokens: 1024,
          enableThinking: false,
          thinking_effort: 'off',
        };
        if (targetModel.kind === 'local') {
          reqPayload.port = targetModel.port;
          reqPayload.protocol = targetModel.protocol;
        }
        const res = await fetch('/__desktop/v1/local-ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify(reqPayload),
        });

        if (!res.ok || !res.body) {
          const text = await res.text().catch(() => '');
          let errMsg = text || `模型请求失败 (HTTP ${res.status})`;
          try {
            const parsedErr = JSON.parse(text);
            errMsg = parsedErr?.error?.message || parsedErr?.error || parsedErr?.message || errMsg;
          } catch {
            // keep raw text
          }
          throw new Error(String(errMsg));
        }

        const contentType = res.headers.get('content-type') || '';
        let fullText = '';
        let reasoningFallback = '';

        if (contentType.includes('application/json')) {
          const parsed = await res.json().catch(() => ({}));
          if (parsed?.error) {
            throw new Error(parsed.error.message || String(parsed.error));
          }
          fullText = String(parsed?.choices?.[0]?.message?.content || parsed?.message?.content || '').trim();
          if (fullText) {
            setMessages([...nextMessages, { role: 'assistant', content: fullText }]);
          }
        } else {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const dataStr = line.slice(5).trim();
              if (!dataStr || dataStr === '[DONE]') continue;
              try {
                const parsed = JSON.parse(dataStr);
                if (parsed?.error) {
                  throw new Error(parsed.error.message || String(parsed.error));
                }
                const delta =
                  parsed?.delta ??
                  parsed?.choices?.[0]?.delta?.content ??
                  parsed?.message?.content ??
                  '';
                const rDelta =
                  parsed?.choices?.[0]?.delta?.reasoning_content ??
                  parsed?.choices?.[0]?.delta?.reasoning ??
                  '';
                if (typeof rDelta === 'string' && rDelta) {
                  reasoningFallback += rDelta;
                }
                if (delta) {
                  fullText += delta;
                  setMessages([...nextMessages, { role: 'assistant', content: fullText }]);
                }
              } catch (e) {
                if (e instanceof Error && !e.message.includes('JSON')) {
                  throw e;
                }
              }
            }
          }
        }

        if (!fullText.trim() && reasoningFallback.trim()) {
          fullText = reasoningFallback.trim();
          setMessages([...nextMessages, { role: 'assistant', content: fullText }]);
        }

        if (!fullText.trim() && !controller.signal.aborted) {
          setMessages(nextMessages);
          throw new Error(`模型「${targetModel.label}」未返回有效内容，请确认模型已加载或切换到其他模型重试。`);
        }

        // In hands-free full-duplex mode, auto-speak the AI response then auto-listen!
        if (handsFreeRef.current && fullText.trim() && !controller.signal.aborted) {
          speakAssistantReply(fullText, () => {
            if (handsFreeRef.current) {
              void startRecordingRef.current?.(true);
            }
          });
        } else {
          setDuplexPhase('idle');
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last?.role === 'assistant' && !last.content.trim()) return prev.slice(0, -1);
            return prev;
          });
          setError(err instanceof Error ? err.message : '与模型通信失败');
        }
        setDuplexPhase('idle');
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setStreaming(false);
      }
    },
    [activeModel, cue, loadAvailableModels, speakAssistantReply],
  );
  useEffect(() => { callLocalLlmRef.current = callLocalLlm; }, [callLocalLlm]);

  const startMode = useCallback(
    (targetMode: CueInteractiveMode) => {
      setMode(targetMode);
      setError('');
      if (targetMode === 'feynman-voice') {
        setMessages([{ role: 'assistant', content: buildOpenerPrompt('feynman-voice') }]);
      } else {
        void callLocalLlm([{ role: 'user', content: buildOpenerPrompt(targetMode) }], targetMode);
      }
    },
    [callLocalLlm],
  );

  const sendUserReply = useCallback(() => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput('');
    const next: CoachMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    void callLocalLlm(next, mode);
  }, [input, streaming, messages, callLocalLlm, mode]);

  const stopRecording = useCallback(() => {
    setRecording(false);
    setMicLevel(0);
    if (vadCleanupRef.current) {
      vadCleanupRef.current();
      vadCleanupRef.current = null;
    }
    const rec = recognitionRef.current as { stop?: () => void } | null;
    if (rec?.stop) {
      try {
        rec.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopHandsFree = useCallback(() => {
    handsFreeRef.current = false;
    setHandsFree(false);
    setDuplexPhase('idle');
    stopRecording();
    stopSpeaking();
    setSttHint('已暂停免动手语音私教。');
  }, [stopRecording]);

  // Reset mode, chat, streaming request & voice session when switching CUE
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    stopHandsFree();
    setMode(defaultMode);
    setMessages([]);
    setInput('');
    setError('');
    setSttHint('');
  }, [cue.id, defaultMode, stopHandsFree]);

  const startRecording = useCallback(async (autoSend = false) => {
    setError('');
    setSttHint('');
    stopSpeaking();

    if (whisperAbort.current || closedRef.current) return;

    if (sttConfig.engine === 'browser') {
      const w = window as unknown as {
        SpeechRecognition?: new () => Record<string, unknown>;
        webkitSpeechRecognition?: new () => Record<string, unknown>;
      };
      const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (!SpeechRec) {
        setError('当前浏览器环境不支持 Web Speech API，请切换到「内置开源 Whisper」。');
        return;
      }
      try {
        const recognition = new SpeechRec();
        recognition.continuous = !autoSend;
        recognition.interimResults = true;
        recognition.lang = sttConfig.language === 'auto' ? 'zh-CN' : sttConfig.language;
        const baseInput = autoSend ? '' : input.trim();
        let latestTranscript = '';
        let silenceTimer: number | null = null;
        recognition.onresult = (event: {
          results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
        }) => {
          let transcript = '';
          for (let i = 0; i < event.results.length; i += 1) {
            transcript += event.results[i][0].transcript;
          }
          latestTranscript = transcript.trim();
          setInput(baseInput ? `${baseInput} ${transcript}` : transcript);
          if (autoSend && latestTranscript) {
            if (silenceTimer) window.clearTimeout(silenceTimer);
            silenceTimer = window.setTimeout(() => {
              try { (recognition.stop as () => void)(); } catch {}
            }, 1700);
          }
        };
        recognition.onerror = (event: { error?: string }) => {
          if (silenceTimer) window.clearTimeout(silenceTimer);
          setRecording(false);
          setDuplexPhase('idle');
          setError(`浏览器语音识别中断 (${event.error || 'unknown'})；建议切回「内置开源 Whisper」。`);
        };
        recognition.onend = () => {
          if (silenceTimer) window.clearTimeout(silenceTimer);
          setRecording(false);
          if (autoSend && handsFreeRef.current && latestTranscript) {
            setInput('');
            const next: CoachMessage[] = [...messagesRef.current, { role: 'user', content: latestTranscript }];
            setMessages(next);
            void callLocalLlmRef.current?.(next, modeRef.current);
          }
        };
        recognitionRef.current = recognition;
        (recognition.start as () => void)();
        setRecording(true);
        if (autoSend) setDuplexPhase('listening');
        setSttHint(autoSend ? '🗣️ 请直接开口讲解（停顿约 1.7 秒后自动提交给 AI）…' : '正在实时听写（说完再次点击麦克风停止）…');
      } catch (err) {
        setError(err instanceof Error ? err.message : '无法启动麦克风语音识别');
      }
      return;
    }

    // Built-in Whisper / External Whisper MediaRecorder + Web Audio VAD (Silence Detection)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      // Live volume meter + automatic silence detection (VAD) in hands-free mode
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const dataArr = new Uint8Array(analyser.fftSize);
        let heardSpeech = false;
        let lastSpeechAt = Date.now();
        const startedAt = Date.now();
        const intervalId = window.setInterval(() => {
          analyser.getByteTimeDomainData(dataArr);
          let sumSq = 0;
          for (let i = 0; i < dataArr.length; i += 1) {
            const norm = (dataArr[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / dataArr.length);
          setMicLevel(Math.min(100, Math.round(rms * 380)));
          const now = Date.now();
          if (rms > 0.022) {
            heardSpeech = true;
            lastSpeechAt = now;
          }
          if (autoSend && handsFreeRef.current && recorder.state === 'recording') {
            if ((heardSpeech && now - lastSpeechAt >= 1750) || now - startedAt >= 35_000) {
              recorder.stop();
            }
          }
        }, 120);
        vadCleanupRef.current = () => {
          window.clearInterval(intervalId);
          void audioCtx.close().catch(() => {});
        };
      } catch {
        // Proceed without volume meter if AudioContext fails
      }

      recorder.onstop = () => {
        if (vadCleanupRef.current) {
          vadCleanupRef.current();
          vadCleanupRef.current = null;
        }
        setRecording(false);
        setMicLevel(0);
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (!blob.size || closedRef.current) return;
        setTranscribing(true);
        if (autoSend) setDuplexPhase('transcribing');
        setSttHint(
          sttConfig.engine === 'builtin-whisper'
            ? '⏳ 内置开源 Whisper 本地转写中…'
            : '⏳ 外部 Whisper / SenseVoice 转写中…',
        );
        void (async () => {
          const controller = new AbortController();
          if (sttConfig.engine === 'builtin-whisper') whisperAbort.current = controller;
          try {
            let text = '';
            if (sttConfig.engine === 'builtin-whisper') {
              text = await transcribeWithBuiltinWhisper(blob, {
                modelId: resolveSmartWhisperModel(sttConfig.builtinModel, 'accurate'),
                useMirror: sttConfig.useHfMirror,
                language: sttConfig.language,
                onProgress: reportWhisperProgress,
                signal: controller.signal,
              });
              setWhisperProgress(null);
              setWhisperReady(true);
            } else {
              const arrayBuf = await blob.arrayBuffer();
              const bytes = new Uint8Array(arrayBuf);
              let binary = '';
              for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              const audioBase64 = btoa(binary);
              const res = await fetch('/__desktop/v1/stt/transcribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  audioBase64,
                  mimeType,
                  language: sttConfig.language === 'zh-CN' ? 'zh' : sttConfig.language === 'en-US' ? 'en' : 'auto',
                  endpointUrl: sttConfig.endpointUrl,
                  apiKey: sttConfig.apiKey,
                  model: sttConfig.model,
                }),
              });
              const data = await res.json();
              if (!res.ok || !data.ok) {
                throw new Error(data?.error || '语音转文字失败');
              }
              text = String(data.text || '').trim();
            }

            if (text) {
              if (autoSend && handsFreeRef.current) {
                setSttHint('✓ 已识别，正在发给当前 AI 模型批改…');
                const next: CoachMessage[] = [...messagesRef.current, { role: 'user', content: text }];
                setMessages(next);
                void callLocalLlmRef.current?.(next, modeRef.current);
              } else {
                setInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
                setSttHint('✓ 语音已转写到输入框（可编辑后点发送，或直接按 Enter）');
              }
            } else {
              setSttHint('未识别到有效人声，请重试。');
              if (autoSend && handsFreeRef.current) {
                setDuplexPhase('idle');
              }
            }
          } catch (err) {
            if (closedRef.current) return;
            if (controller.signal.aborted) {
              setWhisperReady(false);
              setSttHint('已取消本地转写。');
            } else {
              setError(err instanceof Error ? err.message : '语音识别失败');
              setSttHint('语音转写失败，请重试。');
            }
            setDuplexPhase('idle');
          } finally {
            if (whisperAbort.current === controller) whisperAbort.current = null;
            if (!closedRef.current) {
              setWhisperProgress(null);
              setTranscribing(false);
            }
          }
        })();
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      if (autoSend) setDuplexPhase('listening');
      setSttHint(
        autoSend
          ? '🗣️ 免动手聆听中：直接开口讲，停顿约 1.8 秒自动结束并交给 AI…'
          : sttConfig.engine === 'builtin-whisper'
            ? '正在录音（内置开源 Whisper 本地识别，中英混说友好，说完点停止）…'
            : '正在录音（外部 Whisper / SenseVoice，说完点停止即转写）…',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法访问麦克风，请检查系统麦克风权限。');
      setDuplexPhase('idle');
    }
  }, [sttConfig, input, callLocalLlm, reportWhisperProgress]);

  useEffect(() => { startRecordingRef.current = startRecording; }, [startRecording]);

  const toggleHandsFree = useCallback(() => {
    if (handsFreeRef.current) {
      stopHandsFree();
      return;
    }
    handsFreeRef.current = true;
    setHandsFree(true);
    setError('');
    if (messagesRef.current.length === 0) {
      if (modeRef.current === 'feynman-voice') {
        const opener = buildOpenerPrompt('feynman-voice');
        setMessages([{ role: 'assistant', content: opener }]);
        speakAssistantReply(opener, () => {
          if (handsFreeRef.current) void startRecordingRef.current?.(true);
        });
      } else {
        void callLocalLlm([{ role: 'user', content: buildOpenerPrompt(modeRef.current) }], modeRef.current);
      }
    } else {
      void startRecording(true);
    }
  }, [stopHandsFree, speakAssistantReply, callLocalLlm, startRecording]);

  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
      whisperAbort.current?.abort();
      stopRecording();
      stopSpeaking();
    };
  }, [stopRecording]);

  async function preloadWhisper() {
    if (recording || transcribing || handsFree || whisperAbort.current) return;
    const controller = new AbortController();
    whisperAbort.current = controller;
    setError('');
    setTranscribing(true);
    setWhisperReady(false);
    setSttHint('');
    setWhisperProgress({ label: '正在检查模型缓存和下载源…' });
    try {
      await preloadBuiltinWhisper(resolveSmartWhisperModel(sttConfig.builtinModel, 'accurate'), sttConfig.useHfMirror, reportWhisperProgress, controller.signal);
      setWhisperReady(true);
      setSttHint('内置 Whisper 已加载，可以离线转写。');
    } catch (error) {
      if (closedRef.current) return;
      if (controller.signal.aborted) {
        setSttHint('已取消 Whisper 预加载。');
      } else {
        setError(error instanceof Error ? error.message : 'Whisper 预加载失败');
        setSttHint('Whisper 加载失败，请重试。');
      }
    } finally {
      if (whisperAbort.current === controller) whisperAbort.current = null;
      if (!closedRef.current) {
        setWhisperProgress(null);
        setTranscribing(false);
      }
    }
  }

  const updateStt = (patch: Partial<SttConfig>) => {
    if (transcribing || recording || handsFree) return;
    setSttConfig((prev) => {
      const next = { ...prev, ...patch };
      saveSttConfig(next);
      if (patch.builtinModel) saveBuiltinWhisperModel(patch.builtinModel);
      return next;
    });
  };

  const activeSpec = modeSpecs.find((m) => m.id === mode);

  return (
    <aside
      aria-label="本地大模型 + 语音互动陪练"
      className="flex flex-col rounded-3xl border border-[var(--brand)]/35 bg-[var(--card)] shadow-xl"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--card-border)] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="material-icons-round text-lg text-[var(--brand)]">record_voice_over</span>
          <div>
            <h3 className="text-sm font-bold">AI 语音 / 互动陪练</h3>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {modelStatus === 'ready' && activeModel
                ? `${activeModel.kind === 'profile' ? '已连接云端：' : '已连接本机：'}${activeModel.label}`
                : modelStatus === 'loading'
                  ? '正在探测可用大模型…'
                  : '暂未检测到运行中的模型（点击右侧刷新可自动探测）'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {models.length >= 1 && (
            <select
              value={selectedModelKey}
              onChange={(e) => {
                const nextKey = e.target.value;
                abortRef.current?.abort();
                setStreaming(false);
                setError('');
                setSelectedModelKey(nextKey);
                saveLocalModelRoutingPref('cue-coach', nextKey);
                const nextModel = models.find((m) => m.key === nextKey) ?? null;
                activeModelRef.current = nextModel;
              }}
              className="max-w-44 truncate rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11px]"
            >
              {models.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.kind === 'profile' ? m.label : `${m.loaded ? '● ' : '○ '}${m.label}`}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            title="重新探测本地与云端模型"
            onClick={() => void loadAvailableModels(true)}
            className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--card-border)] hover:border-[var(--brand)]"
          >
            <span className="material-icons-round text-sm">refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setSttSettingsOpen((v) => !v)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
              sttSettingsOpen ? 'border-[var(--brand)] bg-[var(--brand)]/10 text-[var(--brand)]' : 'border-[var(--card-border)]'
            }`}
          >
            🎙️ 语音设置
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 AI 互动陪练"
            className="grid h-8 w-8 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <span className="material-icons-round text-base">close</span>
          </button>
        </div>
      </div>

      {/* Collapsible STT Settings */}
      {sttSettingsOpen && (
        <div className="space-y-2 border-b border-[var(--card-border)] bg-[var(--background)] px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">语音引擎：</span>
            <button
              type="button"
              onClick={() => updateStt({ engine: 'builtin-whisper' })}
              className={`rounded-lg border px-2.5 py-1 font-semibold ${
                sttConfig.engine === 'builtin-whisper' ? 'border-[var(--brand)] bg-[var(--brand)] text-white dark:text-[#202124]' : 'border-[var(--card-border)]'
              }`}
            >
              内置开源 Whisper（本地离线·推荐）
            </button>
            <button
              type="button"
              onClick={() => updateStt({ engine: 'browser' })}
              className={`rounded-lg border px-2.5 py-1 font-semibold ${
                sttConfig.engine === 'browser' ? 'border-[var(--brand)] bg-[var(--brand)] text-white dark:text-[#202124]' : 'border-[var(--card-border)]'
              }`}
            >
              浏览器实时语音
            </button>
            <button
              type="button"
              onClick={() => updateStt({ engine: 'whisper' })}
              className={`rounded-lg border px-2.5 py-1 font-semibold ${
                sttConfig.engine === 'whisper' ? 'border-[var(--brand)] bg-[var(--brand)] text-white dark:text-[#202124]' : 'border-[var(--card-border)]'
              }`}
            >
              外部 Whisper / SenseVoice API
            </button>
            <select
              value={sttConfig.language}
              onChange={(e) => updateStt({ language: e.target.value as SttConfig['language'] })}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1"
            >
              <option value="auto">中英自动（推荐）</option>
              <option value="zh-CN">仅中文</option>
              <option value="en-US">仅 English</option>
            </select>
          </div>
          {sttConfig.language === 'zh-CN' && (
            <p className="text-[11px] text-amber-600 dark:text-amber-300">
              ⚠️ 锁定「仅中文」时说英文可能触发重复中文乱码，中英混说请保持「中英自动」。
            </p>
          )}
          {sttConfig.engine === 'builtin-whisper' && (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={sttConfig.builtinModel}
                  onChange={(e) => {
                    if (transcribing || recording || handsFree) return;
                    updateStt({ builtinModel: e.target.value as BuiltinWhisperSelection });
                    setWhisperReady(false);
                  }}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold"
                >
                  <option value="auto">⚡ 智能分级（推荐·CUE 自动高精度）</option>
                  {BUILTIN_WHISPER_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} · {m.size}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-[11px]">
                  <input
                    type="checkbox"
                    checked={sttConfig.useHfMirror}
                    onChange={(e) => updateStt({ useHfMirror: e.target.checked })}
                  />
                  国内镜像加速 (hf-mirror)
                </label>
                <button
                  type="button"
                  disabled={transcribing || recording || handsFree}
                  onClick={() => void preloadWhisper()}
                  className="rounded-lg border border-[var(--brand)]/40 bg-[var(--brand)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--brand)] hover:bg-[var(--brand)]/20 disabled:opacity-50"
                >
                  {whisperReady ? '✓ 模型已就绪' : '一键预加载模型'}
                </button>
              </div>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                由开源 Transformers.js + OpenAI Whisper ONNX 驱动，零安装直接运行在桌面端本地 Web Worker 中，支持中英混说。
              </p>
            </div>
          )}
          {sttConfig.engine === 'whisper' && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] text-[var(--muted-foreground)]">
                本机探测：{localSttOnline ? `✓ 已发现 ${localSttOnline}` : '未发现本地 Whisper 服务（可填自定义 API，如 SiliconFlow SenseVoiceSmall / Groq Whisper）'}
              </p>
              <div className="grid gap-1.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={sttConfig.endpointUrl}
                  onChange={(e) => updateStt({ endpointUrl: e.target.value })}
                  placeholder="留空自动用本机；或填 SiliconFlow / Groq /v1/audio/transcriptions"
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-[11px] sm:col-span-2"
                />
                <input
                  type="text"
                  value={sttConfig.model}
                  onChange={(e) => updateStt({ model: e.target.value })}
                  placeholder="模型名 (如 FunAudioLLM/SenseVoiceSmall)"
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-[11px]"
                />
              </div>
              <input
                type="password"
                value={sttConfig.apiKey}
                onChange={(e) => updateStt({ apiKey: e.target.value })}
                placeholder="API Key（本机 Whisper 留空即可）"
                className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-[11px]"
              />
            </div>
          )}
        </div>
      )}

      {/* Full-Duplex Hands-Free Voice Tutor Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b border-[var(--card-border)] px-4 py-2.5 text-xs ${handsFree ? 'bg-[var(--brand)]/10' : 'bg-[var(--background)]'}`}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!handsFree && (transcribing || recording)}
            onClick={toggleHandsFree}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-bold transition ${
              handsFree
                ? 'bg-rose-500 text-white shadow-sm hover:bg-rose-600'
                : 'bg-[var(--brand)] text-white shadow-sm hover:opacity-95 dark:text-[#202124]'
            }`}
          >
            <span className="material-icons-round text-sm">{handsFree ? 'hearing_disabled' : 'headset_mic'}</span>
            {handsFree ? '暂停免动手语音私教' : '🎧 免动手全双工语音私教'}
          </button>
          {handsFree && (
            <span className="rounded-full bg-[var(--card)] px-2.5 py-0.5 font-semibold text-[var(--brand)]">
              {duplexPhase === 'listening'
                ? '🗣️ 聆听中'
                : duplexPhase === 'transcribing'
                  ? '⏳ Whisper 转写'
                  : duplexPhase === 'thinking'
                    ? '🤖 AI 批改中'
                    : duplexPhase === 'speaking'
                      ? '🔊 AI 朗读中'
                      : '就绪'}
            </span>
          )}
        </div>
        {recording ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-[var(--muted-foreground)]">音量</span>
            <div className="h-2 w-16 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div className="h-full w-full origin-left rounded-full bg-emerald-500 transition-transform duration-75" style={{ transform: `scaleX(${Math.max(0.08, micLevel / 100)})` }} />
            </div>
          </div>
        ) : handsFree && duplexPhase === 'speaking' ? (
          <button
            type="button"
            onClick={() => void startRecording(true)}
            className="rounded-lg border border-[var(--brand)]/40 px-2 py-0.5 font-semibold text-[var(--brand)]"
          >
            打断并回答
          </button>
        ) : (
          <span className="text-[11px] text-[var(--muted-foreground)]">说完停顿自动发 AI → 自动朗读追问</span>
        )}
      </div>

      {/* CueType-aware Interactive Modes */}
      <div className="space-y-2 border-b border-[var(--card-border)] px-4 py-3">
        <div className="flex flex-wrap gap-1.5">
          {modeSpecs.map((spec) => {
            const active = mode === spec.id;
            const disabled = Boolean(spec.disabledReason);
            return (
              <button
                key={spec.id}
                type="button"
                disabled={disabled}
                title={spec.disabledReason || spec.description}
                onClick={() => startMode(spec.id)}
                className={`rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? 'border-[var(--brand)] bg-[var(--brand)] text-white dark:text-[#202124]'
                    : spec.recommended
                      ? 'border-[var(--brand)]/40 bg-[var(--brand)]/5 text-[var(--foreground)] hover:bg-[var(--brand)]/15'
                      : 'border-[var(--card-border)] bg-[var(--background)] hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                {spec.shortLabel}
                {spec.recommended && !disabled && !active && <span className="ml-1 text-[10px] text-[var(--brand)]">推荐</span>}
              </button>
            );
          })}
        </div>
        {activeSpec && (
          <p className="text-[11px] text-[var(--muted-foreground)]">
            {activeSpec.description}
            {cue.type && cue.type !== 'general' ? `（当前题型：${cue.type}）` : ''}
          </p>
        )}
      </div>

      {/* Chat Stream */}
      <div ref={scrollRef} className="max-h-72 min-h-[160px] flex-1 space-y-2.5 overflow-y-auto px-4 py-3 text-sm">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-4 text-center text-xs text-[var(--muted-foreground)]">
            <p>点击上方任意互动考法，或直接点下方按钮开练：</p>
            <button
              type="button"
              onClick={() => startMode(mode)}
              className="rounded-full bg-[var(--brand)] px-4 py-2 text-xs font-semibold text-white dark:text-[#202124]"
            >
              开始「{activeSpec?.shortLabel ?? '互动练习'}」
            </button>
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={idx}
              className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                msg.role === 'user'
                  ? 'ml-8 bg-[var(--brand)] text-white dark:text-[#202124]'
                  : 'mr-4 border border-[var(--card-border)] bg-[var(--background)] text-[var(--foreground)]'
              }`}
            >
              {msg.content || (streaming && idx === messages.length - 1 ? '本机模型思考中…' : '')}
            </div>
          ))
        )}
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
            <span className="flex-1">{error}</span>
            {messages.some((m) => m.role === 'user') && !streaming && (
              <button
                type="button"
                onClick={() => {
                  const cleaned = messages[messages.length - 1]?.role === 'assistant' && !messages[messages.length - 1].content.trim()
                    ? messages.slice(0, -1)
                    : messages;
                  void callLocalLlm(cleaned, mode, activeModel);
                }}
                className="shrink-0 rounded-lg border border-rose-400/50 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold hover:bg-rose-500/25"
              >
                用当前 AI 重试
              </button>
            )}
          </div>
        )}
      </div>

      {/* Voice + Text Composer */}
      <div className="space-y-2 border-t border-[var(--card-border)] p-3">
        {transcribing && (
          <div className="space-y-1 rounded-xl border border-[var(--card-border)] px-2.5 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span>{whisperProgress?.label ?? sttHint}</span>
              {whisperProgress?.detail && <span className="tabular-nums">{whisperProgress.detail}</span>}
              {whisperAbort.current && (
                <button type="button" onClick={() => whisperAbort.current?.abort()} className="rounded-md border border-[var(--card-border)] px-2 py-1">
                  取消
                </button>
              )}
            </div>
            <progress
              aria-label={whisperProgress?.label ?? '正在转写语音'}
              max={100}
              value={whisperProgress?.pct}
              className="block h-2 w-full accent-[var(--brand)]"
            />
          </div>
        )}
        {streaming && !transcribing && (
          <AiProgressBar
            active={coachBusy}
            stepIndex={coachStage}
            totalSteps={3}
            stepLabel={
              transcribing
                ? (sttHint || '正在本地转写语音并繁转简…')
                : coachLastContent
                  ? '本机 AI 正在流式生成点评与追问…'
                  : '正在连接本机模型评估你的回答…'
            }
            percent={coachSmooth.percent}
            detail={`${activeModel?.id || 'Local AI'} · ${coachSmooth.elapsedSec.toFixed(1)}s`}
            compact
          />
        )}
        {sttHint && !coachBusy && <p className="text-[11px] font-medium text-[var(--brand)]">{sttHint}</p>}
        <div className="flex items-end gap-2">
          <button
            type="button"
            disabled={transcribing}
            onClick={() => (recording ? stopRecording() : void startRecording())}
            title={recording ? '停止录音' : '点击语音作答（STT）'}
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition-all ${
              recording
                ? 'animate-pulse border-rose-500 bg-rose-500 text-white'
                : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--brand)]'
            }`}
          >
            <span className="material-icons-round text-lg">{recording ? 'stop' : 'mic'}</span>
          </button>
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendUserReply();
              }
            }}
            placeholder={
              mode === 'feynman-voice'
                ? '点左侧麦克风口述，或直接打字给初学者讲解这道题… (Enter 发送)'
                : '点左侧麦克风语音回答，或直接打字作答… (Enter 发送)'
            }
            className="min-h-10 flex-1 resize-none rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-[var(--brand)]"
          />
          <button
            type="button"
            disabled={!input.trim() || streaming}
            onClick={sendUserReply}
            className="h-10 shrink-0 rounded-xl bg-[var(--brand)] px-3.5 text-xs font-semibold text-white disabled:opacity-40 dark:text-[#202124]"
          >
            发送
          </button>
        </div>

        {/* Quick FSRS Grade after AI interaction */}
        {onQuickRate && messages.length >= 2 && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 text-[11px]">
            <span className="text-[var(--muted-foreground)]">互动完直接评级：</span>
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={() => onQuickRate('unclear', 1)} className="rounded-lg border border-rose-400/50 bg-rose-500/10 px-2 py-0.5 font-semibold text-rose-600 dark:text-rose-300">○ 忘了</button>
              <button type="button" onClick={() => onQuickRate('partial', 2)} className="rounded-lg border border-amber-400/50 bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">△ 模糊</button>
              <button type="button" onClick={() => onQuickRate('stable', 3)} className="rounded-lg border border-emerald-400/50 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">√ 想起</button>
              <button type="button" onClick={() => onQuickRate('stable', 4)} className="rounded-lg border border-sky-400/50 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300">⚡ 秒过</button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
