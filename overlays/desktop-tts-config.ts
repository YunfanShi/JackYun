import { workspaceStorage } from './sync/repository.ts';
/**
 * 统一 TTS 配置管理 —— 纯本地存储
 *
 * 存储位置：localStorage key "jackyun-tts-config"
 * 存储格式：{ engine: string; voiceURI: string; rate: number; pitch: number; autoSpeakAi: boolean; ttsLanguage: string }
 */

export interface TtsConfig {
  engine: 'edge' | 'chrome' | 'system';
  /** 兼容旧版单音色字段 */
  voiceURI: string;
  /** 中文朗读音色（优先于 voiceURI） */
  zhVoiceURI?: string;
  /** 英文朗读音色（优先于 voiceURI） */
  enVoiceURI?: string;
  rate: number;
  pitch: number;
  /** AI 回复自动朗读开关 */
  autoSpeakAi: boolean;
  /** TTS 朗读语言 */
  ttsLanguage: 'zh-CN' | 'en-US';
}

export interface SpeakOptions {
  /** 可选覆盖语速（不传则使用设置中的 rate） */
  rate?: number;
  /** 可选覆盖音调（不传则使用设置中的 pitch） */
  pitch?: number;
  /** 指定朗读语言；默认 'auto' 按文本内容自动识别中英文 */
  lang?: 'zh-CN' | 'en-US' | 'auto';
}

const STORAGE_KEY = 'jackyun-tts-config';

export interface EdgeDesktopVoice {
  id: string;
  name: string;
  lang: string;
  gender: 'Female' | 'Male';
}

export const EDGE_DESKTOP_VOICES: EdgeDesktopVoice[] = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓 (Xiaoxiao · 温暖自然)', lang: 'zh-CN', gender: 'Female' },
  { id: 'zh-CN-YunxiNeural', name: '云希 (Yunxi · 阳光清澈)', lang: 'zh-CN', gender: 'Male' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊 (Xiaoyi · 活泼亲切)', lang: 'zh-CN', gender: 'Female' },
  { id: 'zh-CN-YunjianNeural', name: '云健 (Yunjian · 沉稳播音)', lang: 'zh-CN', gender: 'Male' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏 (Yunxia · 少年清晰)', lang: 'zh-CN', gender: 'Male' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北 (Xiaobei · 东北风趣)', lang: 'zh-CN', gender: 'Female' },
  { id: 'zh-HK-HiuGaaiNeural', name: '曉佳 (HiuGaai · 粤语女声)', lang: 'zh-HK', gender: 'Female' },
  { id: 'zh-TW-HsiaoChenNeural', name: '曉臻 (HsiaoChen · 台湾女声)', lang: 'zh-TW', gender: 'Female' },
  { id: 'en-US-AriaNeural', name: 'Aria (US · Natural Expressive)', lang: 'en-US', gender: 'Female' },
  { id: 'en-US-AvaMultilingualNeural', name: 'Ava Multilingual (EN/ZH Fluent)', lang: 'en-US', gender: 'Female' },
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew Multilingual (EN/ZH Fluent)', lang: 'en-US', gender: 'Male' },
  { id: 'en-US-GuyNeural', name: 'Guy (US · Warm Clear)', lang: 'en-US', gender: 'Male' },
  { id: 'en-US-JennyNeural', name: 'Jenny (US · Friendly)', lang: 'en-US', gender: 'Female' },
  { id: 'en-GB-SoniaNeural', name: 'Sonia (UK · British Female)', lang: 'en-GB', gender: 'Female' },
  { id: 'en-GB-RyanNeural', name: 'Ryan (UK · British Male)', lang: 'en-GB', gender: 'Male' },
];

export function isMultilingualEdgeVoice(voiceId: string): boolean {
  return /MultilingualNeural$/i.test(voiceId);
}

export function isDesktopEdgeTtsAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1') return true;
  const host = window.location?.hostname || '';
  return host === '127.0.0.1' || host === 'localhost';
}

const DEFAULT_CONFIG: TtsConfig = {
  engine: process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? 'edge' : 'system',
  voiceURI: '',
  zhVoiceURI: '',
  enVoiceURI: '',
  rate: 1.0,
  pitch: 1.0,
  autoSpeakAi: false,
  ttsLanguage: 'zh-CN',
};

const TTS_LANG_TAG_NAME = String.raw`TTS(?:\\?_|[\s-])?LANG`;

function extractTtsLanguageBlocks(content: string): Array<{ language: string; text: string }> {
  const pattern = new RegExp(
    String.raw`\[\s*${TTS_LANG_TAG_NAME}\s*:\s*([^\]]+?)\s*\]([\s\S]*?)\[\s*\/\s*${TTS_LANG_TAG_NAME}\s*\]`,
    'gi',
  );
  return [...content.matchAll(pattern)].map((match) => ({
    language: match[1].trim().toLowerCase(),
    text: match[2],
  }));
}

/** Remove complete or still-streaming TTS annotations from user-visible content. */
export function stripTtsAnnotations(content: string): string {
  if (!content) return '';
  const completeLanguageBlock = new RegExp(
    String.raw`\[\s*${TTS_LANG_TAG_NAME}\s*:\s*[^\]]+?\s*\][\s\S]*?\[\s*\/\s*${TTS_LANG_TAG_NAME}\s*\]`,
    'gi',
  );
  const openLanguageBlock = new RegExp(
    String.raw`\[\s*${TTS_LANG_TAG_NAME}(?:\s*:[^\]]*)?(?:\]|$)[\s\S]*$`,
    'i',
  );
  return content
    .replace(completeLanguageBlock, '')
    .replace(openLanguageBlock, '')
    .replace(/\[\s*TTS\s*\][\s\S]*?\[\s*\/\s*TTS\s*\]/gi, '')
    .replace(/\[\s*TTS(?:\s*\]|$)[\s\S]*$/i, '')
    .trim();
}

function inferLegacyVoiceLang(voiceURI: string): 'zh' | 'en' | 'both' | null {
  if (!voiceURI) return null;
  if (isMultilingualEdgeVoice(voiceURI)) return 'both';
  if (/^zh[-_]/i.test(voiceURI)) return 'zh';
  if (/^en[-_]/i.test(voiceURI)) return 'en';
  const edgeMatch = EDGE_DESKTOP_VOICES.find((v) => v.id === voiceURI);
  if (edgeMatch) return edgeMatch.lang.startsWith('zh') ? 'zh' : 'en';
  return null;
}

/** 从本地存储读取 TTS 配置 */
export function getTtsConfig(): TtsConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_CONFIG };
  }
  try {
    const raw = workspaceStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<TtsConfig>;
    const voiceURI = typeof parsed.voiceURI === 'string' ? parsed.voiceURI : DEFAULT_CONFIG.voiceURI;
    let zhVoiceURI = typeof parsed.zhVoiceURI === 'string' ? parsed.zhVoiceURI : '';
    let enVoiceURI = typeof parsed.enVoiceURI === 'string' ? parsed.enVoiceURI : '';
    // 兼容旧版只保存了单个 voiceURI 的配置
    if (!zhVoiceURI && !enVoiceURI && voiceURI) {
      const inferred = inferLegacyVoiceLang(voiceURI);
      if (inferred === 'zh') zhVoiceURI = voiceURI;
      else if (inferred === 'en') enVoiceURI = voiceURI;
      else if (inferred === 'both') {
        zhVoiceURI = voiceURI;
        enVoiceURI = voiceURI;
      }
    }
    return {
      engine: (parsed.engine as TtsConfig['engine']) ?? DEFAULT_CONFIG.engine,
      voiceURI,
      zhVoiceURI,
      enVoiceURI,
      rate: typeof parsed.rate === 'number' && Number.isFinite(parsed.rate) ? parsed.rate : DEFAULT_CONFIG.rate,
      pitch: typeof parsed.pitch === 'number' && Number.isFinite(parsed.pitch) ? parsed.pitch : DEFAULT_CONFIG.pitch,
      autoSpeakAi: parsed.autoSpeakAi ?? DEFAULT_CONFIG.autoSpeakAi,
      ttsLanguage: (parsed.ttsLanguage === 'en-US' ? 'en-US' : 'zh-CN') as TtsConfig['ttsLanguage'],
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/** 保存 TTS 配置到本地存储 */
export function saveTtsConfig(config: TtsConfig): void {
  if (typeof window === 'undefined') return;
  workspaceStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

/** 订阅 TTS 配置变更（含 IndexedDB 仓库初始化完成后的回填通知） */
export function subscribeTtsConfig(listener: (config: TtsConfig) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  return workspaceStorage.subscribe(STORAGE_KEY, () => {
    listener(getTtsConfig());
  });
}

/** 删除 TTS 配置 */
export function clearTtsConfig(): void {
  if (typeof window === 'undefined') return;
  workspaceStorage.removeItem(STORAGE_KEY);
}

/**
 * 获取可用的语音列表，按引擎分组（带二次重试确保 voices 加载完成）
 */
export function getVoicesByEngine(): {
  edge: SpeechSynthesisVoice[];
  chrome: SpeechSynthesisVoice[];
  other: SpeechSynthesisVoice[];
} {
  if (typeof window === 'undefined') {
    return { edge: [], chrome: [], other: [] };
  }
  const voices = window.speechSynthesis.getVoices();
  return categorizeVoices(voices);
}

function categorizeVoices(voices: SpeechSynthesisVoice[]) {
  const edge: SpeechSynthesisVoice[] = [];
  const chrome: SpeechSynthesisVoice[] = [];
  const other: SpeechSynthesisVoice[] = [];

  for (const v of voices) {
    if (v.name.includes('Microsoft')) {
      edge.push(v);
    } else if (v.name.includes('Google')) {
      chrome.push(v);
    } else {
      other.push(v);
    }
  }

  return { edge, chrome, other };
}

/** 等待 voices 加载完成（最多等待 2 秒） */
export function waitForVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      resolve(voices);
      return;
    }
    const onChanged = () => {
      window.speechSynthesis.onvoiceschanged = null;
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.onvoiceschanged = onChanged;
    // Timeout after 2s
    setTimeout(() => {
      window.speechSynthesis.onvoiceschanged = null;
      resolve(window.speechSynthesis.getVoices());
    }, 2000);
  });
}

/**
 * 清理 Markdown 语法，提取纯文本
 */
function stripMarkdown(text: string): string {
  return stripTtsAnnotations(text)
    // 去掉 tool_call 代码块
    .replace(/```tool_call[\s\S]*?```/g, '')
    // 去掉代码块
    .replace(/```[\s\S]*?```/g, '')
    // 去掉 Markdown 链接 [text](url)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // 去掉加粗/斜体
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    // 去掉行内代码
    .replace(/`([^`]+)`/g, '$1')
    // 去掉标题标记
    .replace(/^#+\s*/gm, '')
    // 去掉列表标记
    .replace(/^[\s]*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    // 去掉引用
    .replace(/^>\s*/gm, '')
    // 去掉分割线
    .replace(/^---+/gm, '')
    // 去掉表格行
    .replace(/^[\s]*\|.*\|[\s]*$/gm, '')
    // 去掉 HTML 标签
    .replace(/<[^>]+>/g, '')
    // 压缩多余空行
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 从 AI 回复中提取适合 TTS 朗读的文本（纯文本，无 Markdown）
 *
 * 规则：
 * 1. 优先提取匹配当前 TTS 语言 [TTS_LANG:语言代码]...[/TTS_LANG] 标记内的文本
 * 2. 然后尝试提取任何 [TTS_LANG:语言代码] 标签内文本（无论语言，AI 通常输出与 TTS 语言一致的标签）
 * 3. 再尝试提取 [TTS]...[/TTS] 通用标记
 * 4. 最后智能判断：只有当纯文本的语言与 TTS 语言匹配时才返回，否则返回空（避免用英文语音念中文）
 */
export function extractTtsText(content: string): string {
  if (!content) return '';

  const config = getTtsConfig();
  const lang = config.ttsLanguage || 'zh-CN';

  // Only the single language selected by the user may become a subtitle or be spoken.
  const languageBlocks = extractTtsLanguageBlocks(content);
  if (languageBlocks.length > 0) {
    const selected = languageBlocks.find((block) => block.language === lang.toLowerCase());
    return selected ? stripMarkdown(selected.text).trim() : '';
  }

  // 3. 尝试提取通用的 [TTS] 标签
  const ttsMatch = content.match(/\[TTS\]([\s\S]*?)\[\/TTS\]/);
  if (ttsMatch) {
    return stripMarkdown(ttsMatch[1]).trim();
  }

  // 4. 退回到全部内容去除 Markdown，但需要智能判断语言是否匹配
  const plainText = stripMarkdown(stripTtsAnnotations(content)).trim();
  if (!plainText) return '';

  // 如果 TTS 语言是英文，但文本主要是中文（非 ASCII 字符占多数），不朗读
  // 避免用英文语音读中文导致的乱码
  if (lang === 'en-US') {
    const asciiChars = (plainText.match(/[\x00-\x7F]/g) || []).length;
    const totalChars = plainText.replace(/\s/g, '').length;
    if (totalChars > 0 && asciiChars / totalChars < 0.6) {
      return ''; // 大部分是非 ASCII 字符（中文），不朗读
    }
  }

  // 如果是中文 TTS，只要有中文标签内的内容就朗读
  return plainText;
}

/**
 * 双语字幕文本提取：返回两个语言版本的文本
 * 如果 AI 回复中有 [TTS_LANG:zh-CN] 和 [TTS_LANG:en-US] 标签，则提取双语
 * 否则返回相同文本或仅当前语言文本
 */
export function extractDualLangText(content: string): {
  zhText: string;
  enText: string;
} {
  if (!content) return { zhText: '', enText: '' };

  const zhMatch = content.match(/\[TTS_LANG:zh-CN\]([\s\S]*?)\[\/TTS_LANG\]/);
  const enMatch = content.match(/\[TTS_LANG:en-US\]([\s\S]*?)\[\/TTS_LANG\]/);

  const zhText = zhMatch ? stripMarkdown(zhMatch[1]).trim() : '';
  const enText = enMatch ? stripMarkdown(enMatch[1]).trim() : '';

  // 如果没有双语标签，尝试 [TTS] 标签
  if (!zhText && !enText) {
    const ttsMatch = content.match(/\[TTS\]([\s\S]*?)\[\/TTS\]/);
    const fullText = ttsMatch ? stripMarkdown(ttsMatch[1]).trim() : stripMarkdown(content).trim();
    return { zhText: fullText, enText: fullText };
  }

  // 如果只有一种语言，另一种也用纯文本
  if (!zhText) {
    const plain = stripMarkdown(content).trim();
    return { zhText: plain, enText: enText || plain };
  }
  if (!enText) {
    const plain = stripMarkdown(content).trim();
    return { zhText: zhText || plain, enText: plain };
  }

  return { zhText, enText };
}

/** 根据朗读文本自动判断应使用中文还是英文音色 */
export function detectTtsTextLang(
  text: string,
  fallbackLang: 'zh-CN' | 'en-US' = 'zh-CN',
  hint?: 'zh-CN' | 'en-US' | 'auto',
): 'zh-CN' | 'en-US' {
  if (hint === 'zh-CN' || hint === 'en-US') return hint;
  const zhChars = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const enChars = (text.match(/[A-Za-z]/g) ?? []).length;
  if (zhChars === 0 && enChars > 0) return 'en-US';
  if (enChars === 0 && zhChars > 0) return 'zh-CN';
  if (zhChars > 0 && enChars > 0) {
    return zhChars >= enChars * 0.25 ? 'zh-CN' : 'en-US';
  }
  return fallbackLang;
}

/**
 * 查找匹配配置的最佳系统/浏览器语音（按中英文分别匹配）
 */
function findBestVoice(
  config: TtsConfig,
  targetLang: 'zh-CN' | 'en-US',
  voices?: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const list = voices || window.speechSynthesis.getVoices();
  if (list.length === 0) return null;

  const langPrefix = targetLang.slice(0, 2).toLowerCase();
  const preferredURI = targetLang === 'zh-CN' ? config.zhVoiceURI : config.enVoiceURI;

  // 1. 优先精确匹配该语言独立配置的音色
  if (preferredURI) {
    const exactPreferred = list.find((v) => v.voiceURI === preferredURI);
    if (exactPreferred) return exactPreferred;
  }

  // 2. 兼容旧版单一 voiceURI（仅当语种兼容时使用）
  if (config.voiceURI) {
    const exactLegacy = list.find((v) => v.voiceURI === config.voiceURI);
    if (exactLegacy && exactLegacy.lang.toLowerCase().startsWith(langPrefix)) {
      return exactLegacy;
    }
  }

  // 3. 按引擎 + 语言匹配
  const enginePrefix = config.engine === 'edge' ? 'Microsoft' :
                       config.engine === 'chrome' ? 'Google' : '';

  if (enginePrefix) {
    let matched = list.find(
      (v) => v.name.includes(enginePrefix) && v.lang.toLowerCase().startsWith(targetLang.toLowerCase()),
    );
    if (matched) return matched;

    matched = list.find(
      (v) => v.name.includes(enginePrefix) && v.lang.toLowerCase().startsWith(langPrefix),
    );
    if (matched) return matched;
  }

  // 4. 按完整语言代码或前缀匹配本机系统语音
  const exactLang = list.find((v) => v.lang.toLowerCase().startsWith(targetLang.toLowerCase()));
  if (exactLang) return exactLang;

  const anyPrefix = list.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
  if (anyPrefix) return anyPrefix;

  return list[0] || null;
}

let activeEdgeAudio: HTMLAudioElement | null = null;
let activeEdgeObjectUrl: string | null = null;
let activeEdgeAbort: AbortController | null = null;

function cleanupEdgeAudio(): void {
  if (activeEdgeAbort) {
    try { activeEdgeAbort.abort(); } catch {}
    activeEdgeAbort = null;
  }
  if (activeEdgeAudio) {
    try {
      activeEdgeAudio.pause();
      activeEdgeAudio.src = '';
    } catch {}
    activeEdgeAudio = null;
  }
  if (activeEdgeObjectUrl) {
    try { URL.revokeObjectURL(activeEdgeObjectUrl); } catch {}
    activeEdgeObjectUrl = null;
  }
}

function resolveEdgeVoice(targetLang: 'zh-CN' | 'en-US', config: TtsConfig): string {
  const preferred = targetLang === 'zh-CN' ? config.zhVoiceURI : config.enVoiceURI;
  if (preferred && EDGE_DESKTOP_VOICES.some((v) => v.id === preferred)) {
    return preferred;
  }
  if (config.voiceURI) {
    const legacy = EDGE_DESKTOP_VOICES.find((v) => v.id === config.voiceURI);
    if (legacy) {
      if (isMultilingualEdgeVoice(legacy.id)) return legacy.id;
      if (targetLang === 'zh-CN' && legacy.lang.startsWith('zh')) return legacy.id;
      if (targetLang === 'en-US' && legacy.lang.startsWith('en')) return legacy.id;
    }
  }
  return targetLang === 'en-US' ? 'en-US-AriaNeural' : 'zh-CN-XiaoxiaoNeural';
}

function speakViaSystemSpeech(
  text: string,
  config: TtsConfig,
  targetLang: 'zh-CN' | 'en-US',
  effectiveRate: number,
  effectivePitch: number,
  onStart?: () => void,
  onEnd?: () => void,
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (onEnd) onEnd();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = effectiveRate;
  utterance.pitch = effectivePitch;
  utterance.lang = targetLang;

  const immediateVoice = findBestVoice(config, targetLang);
  if (immediateVoice) {
    utterance.voice = immediateVoice;
    utterance.lang = immediateVoice.lang;
  }

  if (onStart) utterance.onstart = onStart;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    onEnd?.();
  };
  utterance.onend = finish;
  utterance.onerror = finish;

  window.speechSynthesis.speak(utterance);


}

/**
 * 使用当前配置朗读文本（自动识别中英文并匹配对应音色）
 * 桌面端启用 Edge 引擎时优先直连微软 Edge 神经语音，断网自动回退本机系统语音
 */
export function speakWithConfig(
  text: string,
  onStart?: () => void,
  onEnd?: () => void,
  options?: SpeakOptions,
): void {
  if (typeof window === 'undefined') return;
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    if (onEnd) onEnd();
    return;
  }

  // 取消当前朗读
  stopSpeaking();

  const config = getTtsConfig();
  const targetLang = detectTtsTextLang(cleanText, config.ttsLanguage || 'zh-CN', options?.lang);
  const effectiveRate = typeof options?.rate === 'number' && Number.isFinite(options.rate)
    ? Math.max(0.5, Math.min(2.0, options.rate))
    : config.rate;
  const effectivePitch = typeof options?.pitch === 'number' && Number.isFinite(options.pitch)
    ? Math.max(0.5, Math.min(2.0, options.pitch))
    : config.pitch;

  // Desktop Edge Neural TTS (online high-realism voices + seamless offline fallback)
  if (config.engine === 'edge' && isDesktopEdgeTtsAvailable()) {
    const controller = new AbortController();
    activeEdgeAbort = controller;
    const voice = resolveEdgeVoice(targetLang, config);

    void fetch('/__desktop/v1/tts/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: cleanText,
        voice,
        rate: effectiveRate,
        pitch: effectivePitch,
      }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (controller.signal.aborted || !blob.size) return;
        const url = URL.createObjectURL(blob);
        activeEdgeObjectUrl = url;
        const audio = new Audio(url);
        activeEdgeAudio = audio;
        audio.onended = () => {
          cleanupEdgeAudio();
          if (onEnd) onEnd();
        };
        let playbackStarted = false;
        audio.onplay = () => {
          playbackStarted = true;
          if (onStart) onStart();
        };
        audio.onerror = () => {
          if (activeEdgeAudio !== audio) return;
          cleanupEdgeAudio();
          // Never repeat a partially spoken sentence with a different voice.
          if (playbackStarted) { if (onEnd) onEnd(); }
          else speakViaSystemSpeech(cleanText, config, targetLang, effectiveRate, effectivePitch, onStart, onEnd);
        };
        await audio.play();
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        cleanupEdgeAudio();
        // Seamless offline / network fallback to local macOS system voice
        speakViaSystemSpeech(cleanText, config, targetLang, effectiveRate, effectivePitch, onStart, onEnd);
      });
    return;
  }

  speakViaSystemSpeech(cleanText, config, targetLang, effectiveRate, effectivePitch, onStart, onEnd);
}

/**
 * 停止朗读
 */
export function stopSpeaking(): void {
  if (typeof window === 'undefined') return;
  cleanupEdgeAudio();
  try {
    window.speechSynthesis.cancel();
  } catch {}
}

/**
 * 检查语音是否正在朗读
 */
export function isSpeaking(): boolean {
  if (typeof window === 'undefined') return false;
  if (activeEdgeAudio && !activeEdgeAudio.paused && !activeEdgeAudio.ended) return true;
  return window.speechSynthesis.speaking;
}

/** 检查 AI 自动朗读是否开启 */
export function isAutoSpeakAiEnabled(): boolean {
  return getTtsConfig().autoSpeakAi;
}

/** 获取当前 TTS 语言 */
export function getTtsLanguage(): string {
  return getTtsConfig().ttsLanguage || 'zh-CN';
}

/** 获取 TTS 语言的中文标签（用于 AI Prompt） */
export function getTtsLanguageLabel(): string {
  const lang = getTtsLanguage();
  return lang === 'en-US' ? '英文' : '中文';
}
