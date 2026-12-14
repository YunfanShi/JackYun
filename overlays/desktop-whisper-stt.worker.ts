import { pipeline, env } from '@huggingface/transformers';
import { convertTraditionalToSimplified } from './zh-t2s';

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let cachedModelId = '';
let cachedMirror = false;
let transcriberPromise: Promise<AsrPipeline> | null = null;

async function getTranscriber(modelId: string, useMirror: boolean, id: string): Promise<AsrPipeline> {
  if (transcriberPromise && cachedModelId === modelId && cachedMirror === useMirror) {
    return transcriberPromise;
  }
  // Dispose previous pipeline before loading a different model to avoid double RAM usage
  if (transcriberPromise) {
    const prevPromise = transcriberPromise;
    transcriberPromise = null;
    try {
      const prev = await prevPromise;
      const disposable = prev as unknown as { dispose?: () => Promise<void> | void };
      if (typeof disposable?.dispose === 'function') {
        await disposable.dispose();
      }
    } catch {
      // ignore disposal errors
    }
  }
  cachedModelId = modelId;
  cachedMirror = useMirror;

  env.allowLocalModels = false;
  env.useBrowserCache = true;

  const origin = typeof self !== 'undefined' && self.location?.origin ? self.location.origin : '';
  const isLocalDesktop = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);

  if (isLocalDesktop) {
    // Route model downloads & ONNX WASM through local Node proxy with disk cache
    // to avoid WKWebView CORS / TLS "Load failed" errors.
    env.remoteHost = `${origin}/__desktop/v1/stt/hf/`;
    const onnxWasm = (env.backends as { onnx?: { wasm?: { wasmPaths?: string; numThreads?: number } } })?.onnx?.wasm;
    if (onnxWasm) {
      onnxWasm.wasmPaths = `${origin}/__desktop/v1/stt/ort/`;
      // Single-threaded WASM avoids SharedArrayBuffer requirement in WKWebView
      onnxWasm.numThreads = 1;
    }
  } else {
    env.remoteHost = useMirror ? 'https://hf-mirror.com/' : 'https://huggingface.co/';
  }

  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator && !isLocalDesktop;

  const isHeavyModel = modelId.includes('large') || modelId.includes('medium');

  const loadWithDevice = async (device: 'webgpu' | 'wasm') => {
    const dtype =
      device === 'webgpu'
        ? ({ encoder_model: 'fp32', decoder_model_merged: 'q4' } as const)
        : isHeavyModel
          ? ({ encoder_model: 'q8', decoder_model_merged: 'q4' } as const)
          : ('q8' as const);
    const p = await pipeline('automatic-speech-recognition', modelId, {
      device,
      dtype,
      progress_callback: (info: { status?: string; file?: string; progress?: number; loaded?: number; total?: number }) => {
        self.postMessage({
          type: 'progress',
          id,
          status: info.status ?? 'loading',
          file: info.file ?? '',
          progress: typeof info.progress === 'number' ? Math.round(info.progress) : undefined,
          loaded: info.loaded,
          total: info.total,
        });
      },
    });
    return p as unknown as AsrPipeline;
  };

  transcriberPromise = (async () => {
    if (hasWebGpu) {
      try {
        return await loadWithDevice('webgpu');
      } catch {
        // Gracefully fall back to WASM if WebGPU adapter is unavailable in WKWebView
      }
    }
    return loadWithDevice('wasm');
  })();

  try {
    return await transcriberPromise;
  } catch (err) {
    transcriberPromise = null;
    throw err;
  }
}

/**
 * Reject pure silence, trim leading/trailing silence, and normalize quiet speech
 * before feeding 16kHz mono PCM to Whisper (prevents silence hallucinations).
 */
function preprocessAudioForWhisper(raw: Float32Array): Float32Array | null {
  if (!raw || raw.length < 1600) return null; // < 0.1s

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const v = raw[i];
    const abs = v < 0 ? -v : v;
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / raw.length);
  // Pure silence / low-level mic floor — skip Whisper completely
  if (rms < 0.003 || peak < 0.015) return null;

  // Trim leading and trailing silence in 20ms (320 sample) frames, keeping 0.25s padding
  const frameSize = 320;
  const padSamples = 4000;
  const activeThreshold = Math.max(0.012, peak * 0.06);
  let firstActive = -1;
  let lastActive = -1;
  for (let start = 0; start < raw.length; start += frameSize) {
    const end = Math.min(raw.length, start + frameSize);
    let fPeak = 0;
    for (let i = start; i < end; i += 1) {
      const abs = raw[i] < 0 ? -raw[i] : raw[i];
      if (abs > fPeak) fPeak = abs;
    }
    if (fPeak >= activeThreshold) {
      if (firstActive === -1) firstActive = start;
      lastActive = end;
    }
  }

  const sliceStart = firstActive === -1 ? 0 : Math.max(0, firstActive - padSamples);
  const sliceEnd = lastActive === -1 ? raw.length : Math.min(raw.length, lastActive + padSamples);
  const trimmed = raw.slice(sliceStart, sliceEnd);
  if (trimmed.length < 1600) return null;

  // Peak-normalize quiet recordings so Whisper gets clean input amplitude
  if (peak < 0.6) {
    const gain = Math.min(6, 0.88 / peak);
    for (let i = 0; i < trimmed.length; i += 1) {
      const scaled = trimmed[i] * gain;
      trimmed[i] = scaled > 1 ? 1 : scaled < -1 ? -1 : scaled;
    }
  }
  return trimmed;
}

const KNOWN_HALLUCINATION_PATTERNS: RegExp[] = [
  /请不吝点赞[，,、\s]*订阅[，,、\s]*转发[，,、\s]*打赏支持[^\n。！？!?]*/gi,
  /明镜与点点栏目[^\n。！？!?]*/gi,
  /优优独播剧场[^\n。！？!?]*/gi,
  /字幕由[^\n。！？!?]{0,24}(提供|制作|整理|生成)/gi,
  /字幕提供[^\n。！？!?]{0,24}/gi,
  /感谢收看[！!。.\s]*/gi,
  /谢谢观看[！!。.\s]*/gi,
  /请订阅[^\n。！？!?]{0,16}/gi,
  /Amara\.org/gi,
  /MING\s*PAO/gi,
  /\b(Thanks?|Thank you)\s+for\s+watching[!.\s]*/gi,
  /\bSubtitles?\s+by\s+[^\n.!?]{0,30}/gi,
];

/** Remove known Whisper silence hallucinations and collapse runaway repetition loops. */
function sanitizeWhisperTranscript(raw: string): string {
  let text = String(raw || '').trim();
  if (!text) return '';

  for (const pattern of KNOWN_HALLUCINATION_PATTERNS) {
    text = text.replace(pattern, ' ');
  }

  // Collapse runaway repeated phrases (2-24 chars repeated 4+ times consecutively)
  text = text.replace(/(.{2,24}?)(?:\s*[，,。、!！?？]?\s*\1){3,}/gu, '$1');
  // Collapse single-character spam (6+ identical CJK/non-space chars)
  text = text.replace(/([^\s\d.,!?。，！？\-_=])\1{5,}/gu, '$1$1');

  return text.replace(/\s{2,}/g, ' ').trim();
}

type WhisperRequest = {
  type: 'preload' | 'transcribe';
  id: string;
  modelId: string;
  useMirror: boolean;
  audio?: Float32Array;
  language?: string;
};

const queue: WhisperRequest[] = [];
let running = false;

async function processQueue() {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const { id, type, modelId, useMirror, audio, language } = queue.shift()!;
      try {
        self.postMessage({ type: 'progress', id, status: 'loading' });
        const transcriber = await getTranscriber(modelId, useMirror, id);
        if (type === 'preload') {
          self.postMessage({ type: 'ready', id });
          continue;
        }
        if (!audio) throw new Error('缺少转写音频');
        const cleanedAudio = preprocessAudioForWhisper(audio);
        if (!cleanedAudio) {
          self.postMessage({ type: 'result', id, text: '' });
          continue;
        }
        self.postMessage({ type: 'progress', id, status: 'transcribing' });
        const langOption =
          language === 'zh' || language === 'zh-CN'
            ? 'chinese'
            : language === 'en' || language === 'en-US'
              ? 'english'
              : undefined;
        const output = await transcriber(cleanedAudio, {
          chunk_length_s: 30,
          stride_length_s: 5,
          task: 'transcribe',
          return_timestamps: false,
          // Prevent hallucination & runaway repetition loops when speaking bilingual/English
          condition_on_previous_text: false,
          temperature: 0,
          repetition_penalty: 1.15,
          no_repeat_ngram_size: 4,
          max_new_tokens: 256,
          ...(langOption ? { language: langOption } : {}),
        });
        const rawText = Array.isArray(output)
          ? output.map((o) => o.text || '').join(' ').trim()
          : String(output?.text || '').trim();
        const sanitized = sanitizeWhisperTranscript(rawText);
        self.postMessage({
          type: 'result',
          id,
          text: langOption !== 'english' ? convertTraditionalToSimplified(sanitized) : sanitized,
        });
      } catch (err) {
        self.postMessage({
          type: 'error',
          id,
          error: err instanceof Error ? err.message : 'Whisper 操作失败',
        });
      }
    }
  } finally {
    running = false;
  }
}

self.addEventListener('message', (event: MessageEvent<WhisperRequest | { type: 'cancel'; id: string }>) => {
  const data = event.data;
  if (data.type === 'cancel') {
    const index = queue.findIndex(({ id }) => id === data.id);
    if (index !== -1) queue.splice(index, 1);
    return;
  }
  queue.push(data);
  void processQueue();
});
