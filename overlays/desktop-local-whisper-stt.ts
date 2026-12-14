'use client';

/**
 * Built-in Open-Source Local Whisper STT client (Transformers.js + ONNX/WebGPU/WASM).
 * Runs 100% locally in a Web Worker with zero external CLI or Python dependencies.
 */

export type BuiltinWhisperModelId =
  | 'onnx-community/whisper-large-v3-turbo'
  | 'onnx-community/whisper-medium'
  | 'onnx-community/whisper-small'
  | 'onnx-community/whisper-base'
  | 'onnx-community/whisper-tiny';

export type BuiltinWhisperSelection = 'auto' | BuiltinWhisperModelId;
export type SttScenario = 'fast' | 'accurate';

export const BUILTIN_WHISPER_MODELS: Array<{
  id: BuiltinWhisperModelId;
  shortLabel: string;
  label: string;
  size: string;
  note: string;
}> = [
  { id: 'onnx-community/whisper-large-v3-turbo', shortLabel: 'Large v3 Turbo', label: 'Whisper Large v3 Turbo (高精度·中英混说最强)', size: '~580 MB', note: '中英文混说、专业术语与口音识别最强，几乎不抽搐' },
  { id: 'onnx-community/whisper-medium', shortLabel: 'Medium', label: 'Whisper Medium (高精度)', size: '~500 MB', note: '英文与复杂学术词汇准确率高' },
  { id: 'onnx-community/whisper-small', shortLabel: 'Small', label: 'Whisper Small (均衡)', size: '~240 MB', note: '速度与准确率均衡，适合日常中英混说' },
  { id: 'onnx-community/whisper-base', shortLabel: 'Base', label: 'Whisper Base (轻量极速)', size: '~75 MB', note: '加载快、内存极低，适合快速短句' },
  { id: 'onnx-community/whisper-tiny', shortLabel: 'Tiny', label: 'Whisper Tiny (超快)', size: '~40 MB', note: '下载最快，适合简单短句' },
];

export const WHISPER_MODEL_STORAGE_KEY = 'jackyun_whisper_model';

const VALID_WHISPER_MODELS = new Set<string>(BUILTIN_WHISPER_MODELS.map((m) => m.id));

/** Detect whether this machine has enough CPU/RAM headroom for heavier Whisper models. */
export function detectDeviceSttTier(): 'high' | 'standard' {
  if (typeof navigator === 'undefined') return 'standard';
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 4;
  const memGb = typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
    ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory!
    : 8;
  return cores >= 8 && memGb >= 8 ? 'high' : 'standard';
}

/** Resolve 'auto' selection to the optimal model for both hardware tier and scenario. */
export function resolveSmartWhisperModel(
  selection: BuiltinWhisperSelection,
  scenario: SttScenario = 'fast',
): BuiltinWhisperModelId {
  if (selection !== 'auto' && VALID_WHISPER_MODELS.has(selection)) {
    return selection;
  }
  const tier = detectDeviceSttTier();
  if (scenario === 'accurate') {
    return tier === 'high'
      ? 'onnx-community/whisper-large-v3-turbo'
      : 'onnx-community/whisper-small';
  }
  return tier === 'high'
    ? 'onnx-community/whisper-small'
    : 'onnx-community/whisper-base';
}

export function getSavedWhisperSelection(): BuiltinWhisperSelection {
  if (typeof window === 'undefined') return 'auto';
  try {
    const saved = window.localStorage.getItem(WHISPER_MODEL_STORAGE_KEY);
    if (saved === 'auto') return 'auto';
    if (saved && VALID_WHISPER_MODELS.has(saved)) {
      return saved as BuiltinWhisperModelId;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

export function getSavedBuiltinWhisperModel(scenario: SttScenario = 'fast'): BuiltinWhisperModelId {
  return resolveSmartWhisperModel(getSavedWhisperSelection(), scenario);
}

export function saveBuiltinWhisperModel(selection: BuiltinWhisperSelection): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WHISPER_MODEL_STORAGE_KEY, selection);
  } catch {
    // ignore storage errors
  }
}

export interface WhisperProgressEvent {
  status: string;
  file: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

type WorkerReply = Partial<WhisperProgressEvent> & {
  type?: string;
  id?: string;
  text?: string;
  error?: string;
};

const WHISPER_IDLE_MS = 150_000;
const WHISPER_DEADLINE_MS = 15 * 60_000;
let sharedWorker: Worker | null = null;
let requestCounter = 0;
const pending = new Map<string, (error: Error) => void>();

function resetWorker(worker: Worker, reason: Error) {
  if (sharedWorker !== worker) return;
  sharedWorker = null;
  worker.terminate();
  for (const reject of pending.values()) reject(reason);
}

function getWorker(): Worker {
  if (!sharedWorker) {
    const worker = new Worker(new URL('./whisper-stt.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.addEventListener('error', (event) => {
      resetWorker(worker, new Error(event.message || 'Whisper 无法启动，请重新加载模型。'));
    });
    worker.addEventListener('messageerror', () => {
      resetWorker(worker, new Error('Whisper 通信中断，请重试。'));
    });
    sharedWorker = worker;
  }
  return sharedWorker;
}

function runWhisperJob(
  request: {
    type: 'preload' | 'transcribe';
    modelId: BuiltinWhisperModelId;
    useMirror: boolean;
    language?: string;
    audio?: Float32Array<ArrayBuffer>;
  },
  onProgress?: (event: WhisperProgressEvent) => void,
  signal?: AbortSignal,
): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = getWorker();
    const id = `${request.type}-${++requestCounter}`;
    let idleTimer: ReturnType<typeof setTimeout>;
    let deadlineTimer: ReturnType<typeof setTimeout>;
    let lastProgress = 'queued';
    const cleanup = () => {
      clearTimeout(idleTimer);
      clearTimeout(deadlineTimer);
      worker.removeEventListener('message', handleMessage);
      signal?.removeEventListener('abort', abort);
      pending.delete(id);
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const abort = () => {
      const error = signal?.reason ?? new DOMException('已取消 Whisper 操作', 'AbortError');
      fail(error);
      if (pending.size === 0) resetWorker(worker, error);
      else worker.postMessage({ type: 'cancel', id });
    };
    const resetIdleTimer = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        const detail = lastProgress === 'transcribing' ? '本地转写没有返回结果' : '模型加载暂未收到进度';
        resetWorker(worker, new Error(`Whisper ${detail}，请重试或尝试较小的模型。`));
      }, WHISPER_IDLE_MS);
    };
    const handleMessage = (event: MessageEvent<WorkerReply>) => {
      const msg = event.data;
      if (msg.id !== id) return;
      if (msg.type === 'progress') {
        lastProgress = msg.status || 'loading';
        resetIdleTimer();
        onProgress?.({
          status: lastProgress, file: msg.file || '',
          progress: msg.progress, loaded: msg.loaded, total: msg.total,
        });
        return;
      }
      if (msg.type === 'error') {
        fail(new Error(msg.error || 'Whisper 操作失败'));
        return;
      }
      if (msg.type === 'ready' || msg.type === 'result') {
        cleanup();
        resolve(msg);
      }
    };
    if (pending.size === 0) resetIdleTimer();
    pending.set(id, fail);
    worker.addEventListener('message', handleMessage);
    signal?.addEventListener('abort', abort, { once: true });
    deadlineTimer = setTimeout(() => {
      resetWorker(worker, new Error('Whisper 操作超时，请重试或尝试较小的模型。'));
    }, WHISPER_DEADLINE_MS);
    try {
      worker.postMessage({ ...request, id }, request.audio ? [request.audio.buffer] : []);
    } catch (error) {
      fail(error instanceof Error ? error : new Error('Whisper 无法接收请求'));
    }
  });
}

/** Decode any browser-recorded audio Blob into 16kHz mono Float32Array for Whisper. */
export async function decodeAudioBlobTo16kMono(blob: Blob): Promise<Float32Array<ArrayBuffer>> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const targetSampleRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));
    const offlineCtx = new OfflineAudioContext(1, targetLength, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);
    const rendered = await offlineCtx.startRendering();
    return rendered.getChannelData(0).slice();
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

export async function preloadBuiltinWhisper(
  modelId: BuiltinWhisperModelId,
  useMirror: boolean,
  onProgress?: (event: WhisperProgressEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  await runWhisperJob({ type: 'preload', modelId, useMirror }, onProgress, signal);
}

export async function transcribeWithBuiltinWhisper(
  blob: Blob,
  options: {
    modelId: BuiltinWhisperModelId;
    useMirror: boolean;
    language: 'zh-CN' | 'en-US' | 'auto';
    onProgress?: (event: WhisperProgressEvent) => void;
    signal?: AbortSignal;
  },
): Promise<string> {
  options.signal?.throwIfAborted();
  options.onProgress?.({ status: 'decoding', file: '' });
  const audio = await decodeAudioBlobTo16kMono(blob);
  const reply = await runWhisperJob({
    type: 'transcribe',
    modelId: options.modelId,
    useMirror: options.useMirror,
    language: options.language,
    audio,
  }, options.onProgress, options.signal);
  return reply.text || '';
}
