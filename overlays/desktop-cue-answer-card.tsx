'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { LearningStatus, StudyCue } from '@/lib/learning/schedule-control';
import type { FsrsGrade } from '@/lib/learning/cue-fsrs';
import { cueAnswerInput, isCueAnswerShortcut, type CueAnswerCard } from '@/lib/learning/cue-answer-card';
import { checkpointCueAnswerDraft, CUE_ANSWER_DRAFT_HISTORY_DELAY, moveCueAnswerDraftHistory, readCueAnswerDraftHistory, writeCueAnswerDraftHistory, type CueAnswerDraftHistory } from '@/lib/learning/cue-answer-draft-history';
import LatexRenderer from '../latex-renderer';
import styles from './schedule-control.module.css';
import { parseAiJson } from '@/lib/ai-json';
import { localCueSelfCheck, sharedCueSpans, type CueSelfCheck } from '@/lib/learning/cue-self-check';
import {
  discoverLocalModelForTask,
  saveLocalModelRoutingPref,
  type DiscoveredLocalModel,
} from '@/lib/learning/local-model-router';
import { getSavedBuiltinWhisperModel, transcribeWithBuiltinWhisper } from '@/lib/learning/local-whisper-stt';
import CueAiCoach from './cue-ai-coach';

type SemanticPointStatus = 'full' | 'partial' | 'missed';

interface SemanticDiffResult {
  score: number;
  summary: string;
  matchedQuotes: string[];
  wrongQuotes: Array<{ quote: string; fix: string }>;
  missingQuotes: string[];
  points: Array<{
    index: number;
    covered: boolean;
    status: SemanticPointStatus;
    similarity: number;
    reason: string;
    evidence: string;
    missingDetail?: string;
  }>;
  modelUsed: string;
  elapsedMs: number;
}

const AUTO_AI_COMPARE_KEY = 'jackyun_cue_auto_ai_compare_v1';

function readAutoAiPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_AI_COMPARE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

/** Highlight matched (green) and wrong (red) semantic spans inside user's answer, or missing (amber) inside reference answer. */
const SemanticHighlightedText = memo(function SemanticHighlightedText({
  text,
  greenPhrases = [],
  redPhrases = [],
  amberPhrases = [],
}: {
  text: string;
  greenPhrases?: string[];
  redPhrases?: Array<{ quote: string; fix?: string }>;
  amberPhrases?: string[];
}) {
  const nodes = useMemo(() => {
    if (!text) return null;

    type Span = { start: number; end: number; kind: 'green' | 'red' | 'amber'; tip?: string };
    const spans: Span[] = [];
    const lowerText = text.toLowerCase();

    const addMatches = (phrase: string, kind: Span['kind'], tip?: string) => {
      const clean = phrase.trim();
      if (clean.length < 2) return;
      const lower = clean.toLowerCase();
      let from = 0;
      while (from < lowerText.length) {
        const idx = lowerText.indexOf(lower, from);
        if (idx === -1) break;
        spans.push({ start: idx, end: idx + clean.length, kind, tip });
        from = idx + clean.length;
      }
    };

    for (const item of redPhrases) addMatches(item.quote, 'red', item.fix);
    for (const phrase of greenPhrases) addMatches(phrase, 'green');
    for (const phrase of amberPhrases) addMatches(phrase, 'amber');

    if (!spans.length) return [] as Array<{ text: string; kind?: Span['kind']; tip?: string }>;

    // Sort by start, preferring red > green > amber on overlaps
    const priority = { red: 0, green: 1, amber: 2 };
    spans.sort((a, b) => a.start - b.start || priority[a.kind] - priority[b.kind] || (b.end - b.start) - (a.end - a.start));

    const merged: Span[] = [];
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start < cursor) continue;
      merged.push(sp);
      cursor = sp.end;
    }

    const built: Array<{ text: string; kind?: Span['kind']; tip?: string }> = [];
    let pos = 0;
    for (const sp of merged) {
      if (sp.start > pos) built.push({ text: text.slice(pos, sp.start) });
      built.push({ text: text.slice(sp.start, sp.end), kind: sp.kind, tip: sp.tip });
      pos = sp.end;
    }
    if (pos < text.length) built.push({ text: text.slice(pos) });
    return built;
  }, [text, greenPhrases, redPhrases, amberPhrases]);

  if (!text) return null;
  if (!nodes || !nodes.length) {
    return <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>;
  }

  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {nodes.map((node, i) => {
        if (node.kind === 'green') {
          return (
            <mark key={i} className="rounded bg-emerald-500/20 px-1 text-emerald-900 dark:bg-emerald-500/30 dark:text-emerald-100">
              {node.text}
            </mark>
          );
        }
        if (node.kind === 'red') {
          return (
            <mark
              key={i}
              title={node.tip ? `偏差提示：${node.tip}` : '概念或细节偏差'}
              className="rounded bg-rose-500/20 px-1 text-rose-900 underline decoration-rose-500 decoration-wavy dark:bg-rose-500/30 dark:text-rose-100"
            >
              {node.text}
            </mark>
          );
        }
        if (node.kind === 'amber') {
          return (
            <mark key={i} className="rounded bg-amber-400/25 px-1 text-amber-950 dark:bg-amber-400/30 dark:text-amber-100">
              {node.text}
            </mark>
          );
        }
        return <span key={i}>{node.text}</span>;
      })}
    </p>
  );
});

const SharedText = memo(function SharedText({ text, other }: { text: string; other: string }) {
  const spans = useMemo(() => sharedCueSpans(text, other), [text, other]);
  return <p className="whitespace-pre-wrap break-words text-sm">{spans.map((span, index) => span.matched ? <mark key={index} className="rounded bg-amber-200 text-black dark:bg-amber-300">{span.text}</mark> : <span key={index}>{span.text}</span>)}</p>;
});

function buildFastSemanticCompareMessages(
  userAnswer: string,
  prompt: string,
  refAnswer: string,
  markingPoints: string[],
) {
  const msLines = markingPoints.length
    ? markingPoints.map((p, i) => `${i}: ${p}`).join('\n')
    : '（无单独得分点，请按参考答案核心要点评估）';

  const system = `你是宽容且精准的学科阅卷与语义对比助手。直接输出严格合法的 JSON，不要任何 Markdown 代码块或多余解释。
核心判分原则（严禁死板字面匹配！）：
1. **语义等价即满分（status = "full"）**：只要学生表达的核心含义与得分点一致——无论是换了同义词、用大白话解释、中英互译、主动/被动语态转换、还是公式等价变形——都必须判 "full"（covered: true, similarity >= 80），绝对不能因为措辞不同判错！
2. **区分「部分答对」（status = "partial"）**：如果学生答出了该得分点的核心方向或一半内容，但缺少关键限定词、条件或后半句（例如答出要点但漏掉限定条件），判 "partial"（covered: false, similarity 45–75），并在 missingDetail 中用一句简短中文写出具体漏掉的那一小块。
3. **未答到（status = "missed"）**：只有完全没提到该要点或核心结论写反时，才判 "missed"（covered: false, similarity < 45）。
4. 总分 score（0–100）按所有得分点的加权平均（full=100%, partial=50%~65%, missed=0%）合理给分。

JSON 结构如下：
{
  "score": 0到100的整数(语义掌握度),
  "summary": "1-2句中文点评，先肯定答对/部分答对的地方，再简洁指出具体漏了哪一小点",
  "matchedQuotes": ["从【学生作答】中原样摘录答对的核心短语(2-5个，必须精确出现在学生作答里)"],
  "wrongQuotes": [{"quote": "从【学生作答】中原样摘录确实写错/概念相反的短语（措辞不同但意思对的不要放进来）", "fix": "简短纠正"}],
  "missingQuotes": ["从【参考答案/得分点】中原样摘录学生遗漏的关键短语(2-5个，必须精确出现在参考答案或得分点里)"],
  "points": [{"index": 0, "status": "full|partial|missed", "covered": true, "similarity": 90, "reason": "简短依据", "evidence": "学生作答中的对应片段", "missingDetail": "仅 partial/missed 时填写具体缺哪一小块，full 时留空字符串"}]
}`;

  const user = `/no_think
【题目】
${prompt}

【学生作答】
${userAnswer}

【参考答案】
${refAnswer || '（无）'}

【官方得分点 MS】
${msLines}`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function parseSemanticDiff(
  raw: unknown,
  markingPointCount: number,
  modelUsed: string,
  elapsedMs: number,
): SemanticDiffResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawScore = typeof obj.score === 'string' && obj.score.trim() ? Number(obj.score) : obj.score;
  if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0 || rawScore > 100 ||
      typeof obj.summary !== 'string' || !obj.summary.trim()) {
    throw new Error('模型未返回完整的评分和点评，可重试或切换模型。');
  }
  const score = Math.round(rawScore);
  const summary = obj.summary.trim();
  const matchedQuotes = Array.isArray(obj.matchedQuotes)
    ? obj.matchedQuotes.filter((q): q is string => typeof q === 'string' && q.trim().length >= 2)
    : [];
  const wrongQuotes = Array.isArray(obj.wrongQuotes)
    ? obj.wrongQuotes
        .map((item) => {
          if (typeof item === 'string') return { quote: item, fix: '' };
          if (item && typeof item === 'object') {
            const rec = item as { quote?: unknown; fix?: unknown };
            if (typeof rec.quote === 'string' && rec.quote.trim().length >= 2) {
              return { quote: rec.quote.trim(), fix: typeof rec.fix === 'string' ? rec.fix.trim() : '' };
            }
          }
          return null;
        })
        .filter((x): x is { quote: string; fix: string } => Boolean(x))
    : [];
  const missingQuotes = Array.isArray(obj.missingQuotes)
    ? obj.missingQuotes.filter((q): q is string => typeof q === 'string' && q.trim().length >= 2)
    : [];

  const rawPoints = Array.isArray(obj.points) ? obj.points : [];
  const points = Array.from({ length: markingPointCount }, (_, index) => {
    const found = rawPoints.find((p) => p && typeof p === 'object' && Number((p as { index?: unknown }).index) === index) as
      | { status?: unknown; covered?: unknown; similarity?: unknown; reason?: unknown; evidence?: unknown; missingDetail?: unknown }
      | undefined;
    const rawStatus = typeof found?.status === 'string' ? found.status.trim().toLowerCase() : '';
    const rawSim = Number(found?.similarity);
    const hasSim = Number.isFinite(rawSim);
    let status: SemanticPointStatus;
    if (rawStatus === 'full' || rawStatus === 'partial' || rawStatus === 'missed') {
      status = rawStatus;
    } else if (found?.covered === true) {
      status = hasSim && rawSim < 75 ? 'partial' : 'full';
    } else if (hasSim && rawSim >= 45) {
      status = rawSim >= 78 ? 'full' : 'partial';
    } else {
      status = 'missed';
    }
    const covered = status === 'full';
    const similarity = Math.max(
      0,
      Math.min(100, Math.round(hasSim ? rawSim : status === 'full' ? 92 : status === 'partial' ? 58 : 15)),
    );
    const missingDetail = typeof found?.missingDetail === 'string' ? found.missingDetail.trim() : '';
    return {
      index,
      covered,
      status,
      similarity,
      reason:
        typeof found?.reason === 'string' && found.reason.trim()
          ? found.reason.trim()
          : status === 'full'
            ? '语义等价命中'
            : status === 'partial'
              ? '答出了部分要点，细节待补全'
              : '未提及该要点',
      evidence: typeof found?.evidence === 'string' ? found.evidence : '',
      ...(missingDetail ? { missingDetail } : {}),
    };
  });

  return { score, summary, matchedQuotes, wrongQuotes, missingQuotes, points, modelUsed, elapsedMs };
}

/**
 * Isolated typing composer so keystrokes & IME composition NEVER re-render
 * KaTeX prompt/comparison/marking-points/previousCards in CueAnswerCardPanel.
 */
const AnswerDraftComposer = memo(function AnswerDraftComposer({
  sessionId,
  cueId,
  cardText,
  hasComparison,
  autoAiCompare,
  onToggleAutoAi,
  inputRef,
  flushRef,
  onDraftSync,
  onCompareSubmit,
  onClose,
}: {
  sessionId: string;
  cueId: string;
  cardText: string;
  hasComparison: boolean;
  autoAiCompare: boolean;
  onToggleAutoAi: (checked: boolean) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  flushRef: MutableRefObject<(() => void) | null>;
  onDraftSync: (text: string) => void;
  onCompareSubmit: (text: string) => void;
  onClose: () => void;
}) {
  const [hasText, setHasText] = useState(() => Boolean(cardText.trim()));
  const [historyMeta, setHistoryMeta] = useState<{ activeIndex: number; count: number }>({ activeIndex: 0, count: 1 });
  const historyRef = useRef<CueAnswerDraftHistory>({ text: cardText, versions: [{ text: cardText, savedAt: '' }], activeIndex: 0 });
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydrated = useRef(false);
  const textLatestRef = useRef(cardText);
  const composingRef = useRef(false);
  const comparisonInvalidatedRef = useRef(false);
  const hasComparisonRef = useRef(hasComparison);
  hasComparisonRef.current = hasComparison;
  if (hasComparison) comparisonInvalidatedRef.current = false;
  const cardTextRef = useRef(cardText);
  cardTextRef.current = cardText;

  // Built-in offline Whisper dictation directly inside CUE Answer Card
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceHint, setVoiceHint] = useState('');
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStreamRef = useRef<MediaStream | null>(null);

  const syncDomValue = useCallback((nextValue: string) => {
    textLatestRef.current = nextValue;
    if (inputRef.current && inputRef.current.value !== nextValue) {
      inputRef.current.value = nextValue;
    }
    const nextHas = Boolean(nextValue.trim());
    setHasText((prev) => (prev === nextHas ? prev : nextHas));
  }, [inputRef]);

  const syncHistoryMeta = useCallback((next: CueAnswerDraftHistory) => {
    setHistoryMeta((prev) =>
      prev.activeIndex === next.activeIndex && prev.count === next.versions.length
        ? prev
        : { activeIndex: next.activeIndex, count: next.versions.length },
    );
  }, []);

  const updateHistory = useCallback((next: CueAnswerDraftHistory, persist = true) => {
    historyRef.current = next;
    syncHistoryMeta(next);
    if (persist) writeCueAnswerDraftHistory(sessionId, cueId, next);
  }, [sessionId, cueId, syncHistoryMeta]);

  const checkpoint = useCallback(() => {
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    const currentVal = inputRef.current ? inputRef.current.value.slice(0, 10_000) : textLatestRef.current;
    if (currentVal !== historyRef.current.text) {
      historyRef.current = { ...historyRef.current, text: currentVal };
      textLatestRef.current = currentVal;
    }
    const next = checkpointCueAnswerDraft(historyRef.current, new Date().toISOString());
    updateHistory(next, true);
    onDraftSync(next.text);
  }, [inputRef, updateHistory, onDraftSync]);

  flushRef.current = checkpoint;

  const saveDraft = useCallback((value: string, writeDom = false) => {
    const sliced = value.slice(0, 10_000);
    const prevHistory = historyRef.current;
    const truncated = prevHistory.activeIndex < prevHistory.versions.length - 1;
    const branch = truncated ? prevHistory.versions.slice(0, prevHistory.activeIndex + 1) : prevHistory.versions;
    const next: CueAnswerDraftHistory = {
      ...prevHistory,
      text: sliced,
      versions: branch,
      activeIndex: branch.length - 1,
    };
    historyRef.current = next;
    if (truncated) syncHistoryMeta(next);
    textLatestRef.current = sliced;
    if (writeDom && inputRef.current && inputRef.current.value !== sliced) {
      inputRef.current.value = sliced;
    }
    const nextHas = Boolean(sliced.trim());
    setHasText((prev) => (prev === nextHas ? prev : nextHas));

    // Only notify parent AT MOST ONCE when editing away from an active comparison (never per keystroke!)
    if (hasComparisonRef.current && !comparisonInvalidatedRef.current && sliced !== cardTextRef.current) {
      comparisonInvalidatedRef.current = true;
      onDraftSync(sliced);
    }

    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      persistTimer.current = null;
      const committed = checkpointCueAnswerDraft(historyRef.current, new Date().toISOString());
      updateHistory(committed, true);
    }, Math.max(1500, CUE_ANSWER_DRAFT_HISTORY_DELAY));
  }, [inputRef, updateHistory, syncHistoryMeta, onDraftSync]);

  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    const restored = readCueAnswerDraftHistory(sessionId, cueId, cardText);
    updateHistory(restored, false);
    syncDomValue(restored.text);
    if (restored.text !== cardText) onDraftSync(restored.text);
  }, [sessionId, cueId, cardText, updateHistory, syncDomValue, onDraftSync]);

  useEffect(() => {
    const flush = () => checkpoint();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      if (persistTimer.current) {
        clearTimeout(persistTimer.current);
        persistTimer.current = null;
        writeCueAnswerDraftHistory(sessionId, cueId, checkpointCueAnswerDraft(historyRef.current, new Date().toISOString()));
      }
    };
  }, [checkpoint, sessionId, cueId]);

  const acceptInput = (value: string, inserted?: string | null) => {
    const result = cueAnswerInput(textLatestRef.current, value, inserted);
    if (result.close) {
      if (inputRef.current) inputRef.current.value = result.text;
      textLatestRef.current = result.text;
      checkpoint();
      onClose();
    } else {
      saveDraft(result.text, result.text !== value);
    }
  };

  const stopAnswerVoice = useCallback(() => {
    setVoiceRecording(false);
    const rec = voiceRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch {}
    }
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    }
  }, []);

  const startAnswerVoice = useCallback(async () => {
    if (voiceRecording || voiceTranscribing) return;
    setVoiceHint('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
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
      recorder.onstop = () => {
        setVoiceRecording(false);
        if (voiceStreamRef.current) {
          voiceStreamRef.current.getTracks().forEach((t) => t.stop());
          voiceStreamRef.current = null;
        }
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];
        if (!blob.size) return;
        setVoiceTranscribing(true);
        setVoiceHint('⏳ 内置 Whisper 本地转写中…');
        void transcribeWithBuiltinWhisper(blob, {
          modelId: getSavedBuiltinWhisperModel('accurate'),
          useMirror: true,
          language: 'auto',
        })
          .then((spoken) => {
            const cleaned = String(spoken || '').trim();
            if (!cleaned) {
              setVoiceHint('未识别到有效语音，请重试。');
              return;
            }
            const prev = textLatestRef.current.trim();
            const merged = prev ? `${prev}\n${cleaned}` : cleaned;
            saveDraft(merged, true);
            onDraftSync(merged);
            setVoiceHint('✓ 语音已转写到作答区（可继续编辑或直接 AI 语义对照）');
            inputRef.current?.focus();
          })
          .catch((err) => {
            setVoiceHint(err instanceof Error ? `语音转写失败：${err.message}` : '语音转写失败，请重试。');
          })
          .finally(() => {
            setVoiceTranscribing(false);
          });
      };
      voiceRecorderRef.current = recorder;
      recorder.start(100);
      setVoiceRecording(true);
      setVoiceHint('🎙️ 正在录音…口述完答案后再次点击停止并转写');
    } catch {
      setVoiceHint('无法访问麦克风，请在系统设置中允许 JackYun Desktop 使用麦克风。');
    }
  }, [inputRef, saveDraft, onDraftSync, voiceRecording, voiceTranscribing]);

  useEffect(() => {
    return () => {
      try {
        if (voiceRecorderRef.current && voiceRecorderRef.current.state !== 'inactive') {
          voiceRecorderRef.current.stop();
        }
      } catch {}
      if (voiceStreamRef.current) {
        voiceStreamRef.current.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;
      }
    };
  }, []);

  return (
    <>
      <label className="block text-sm">
        <span className="flex items-center justify-between gap-2">
          <span>我的作答（支持打字或语音口述）</span>
          <button
            type="button"
            disabled={voiceTranscribing}
            onClick={() => (voiceRecording ? stopAnswerVoice() : void startAnswerVoice())}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all ${
              voiceRecording
                ? 'animate-pulse border-rose-500 bg-rose-500 text-white'
                : 'border-[var(--brand)]/45 bg-[var(--brand)]/10 text-[var(--brand)] hover:bg-[var(--brand)]/20'
            }`}
          >
            <span className="material-icons-round text-sm">{voiceRecording ? 'stop' : 'mic'}</span>
            <span>{voiceRecording ? '停止并转写' : voiceTranscribing ? '转写中…' : '语音输入'}</span>
          </button>
        </span>
        <textarea
          ref={inputRef}
          aria-label="CUE 我的作答"
          rows={4}
          maxLength={10_000}
          className={styles.answerInput}
          defaultValue={cardText}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            acceptInput(event.currentTarget.value, event.data);
          }}
          onBlur={checkpoint}
          onChange={(event) => {
            if (composingRef.current || (event.nativeEvent as InputEvent).isComposing) {
              const raw = event.target.value;
              textLatestRef.current = raw;
              const nextHas = Boolean(raw.trim());
              setHasText((prev) => (prev === nextHas ? prev : nextHas));
            } else {
              acceptInput(event.target.value, (event.nativeEvent as InputEvent).data);
            }
          }}
          placeholder="先独立回忆，再写下或点击右上角「语音输入」口述答案（支持中英混写与 LaTeX，本机 AI 按语义对比而非死板字面匹配）。"
        />
      </label>
      {voiceHint && <p className="text-xs font-medium text-[var(--brand)]">{voiceHint}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label="恢复较旧版本"
          title="恢复较旧版本"
          disabled={historyMeta.activeIndex <= 0}
          onClick={() => {
            if (persistTimer.current) { clearTimeout(persistTimer.current); persistTimer.current = null; }
            const next = moveCueAnswerDraftHistory(historyRef.current, -1);
            updateHistory(next);
            syncDomValue(next.text);
            onDraftSync(next.text);
          }}
          className="min-h-10 rounded-xl border border-[var(--card-border)] px-3 text-xs font-semibold disabled:opacity-40"
        >
          较旧版本
        </button>
        <button
          type="button"
          aria-label="恢复较新版本"
          title="恢复较新版本"
          disabled={historyMeta.activeIndex >= historyMeta.count - 1}
          onClick={() => {
            if (persistTimer.current) { clearTimeout(persistTimer.current); persistTimer.current = null; }
            const next = moveCueAnswerDraftHistory(historyRef.current, 1);
            updateHistory(next);
            syncDomValue(next.text);
            onDraftSync(next.text);
          }}
          className="min-h-10 rounded-xl border border-[var(--card-border)] px-3 text-xs font-semibold disabled:opacity-40"
        >
          较新版本
        </button>
        <span className="text-xs text-[var(--muted-foreground)]">版本 {historyMeta.activeIndex + 1}/{historyMeta.count}</span>
        <button
          type="button"
          disabled={!hasText}
          onClick={() => {
            const finalValue = (inputRef.current ? inputRef.current.value : textLatestRef.current).slice(0, 10_000);
            composingRef.current = false;
            saveDraft(finalValue);
            checkpoint();
            onCompareSubmit(finalValue);
          }}
          className="min-h-10 rounded-xl bg-[var(--brand)] px-4 text-sm font-semibold text-white disabled:opacity-40 dark:text-[#202124]"
        >
          {hasComparison ? '重新对照答案' : '写完了，AI 语义对照'}
        </button>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
          <input
            type="checkbox"
            checked={autoAiCompare}
            onChange={(e) => onToggleAutoAi(e.target.checked)}
          />
          自动本机 AI 语义对比
        </label>
      </div>
    </>
  );
});

const CueAnswerCardPanel = memo(function CueAnswerCardPanel({ sessionId, cue, card, previousCards, legacyMemo, inputRef, onCompare, onCheck, onClose, initialTab = 'answer', onQuickRate, onRecordWeakPoints }: {
  sessionId: string; cue: StudyCue; card?: CueAnswerCard; previousCards: CueAnswerCard[]; legacyMemo?: string; inputRef: RefObject<HTMLTextAreaElement | null>;
  onCompare: (text: string) => void; onCheck: (index: number, checked: boolean) => void; onClose: () => void;
  initialTab?: 'answer' | 'coach';
  onQuickRate?: (status: LearningStatus, grade: FsrsGrade) => void;
  onRecordWeakPoints?: (cueId: string, points: string[], source: 'answer-card' | 'ai-coach' | 'chatgpt' | 'manual') => void;
}) {
  const [activeTab, setActiveTab] = useState<'answer' | 'coach'>(initialTab);
  // Synced draft text — only updated on blur/version-switch/compare/first-divergence, NOT on every keystroke!
  const [syncedText, setSyncedText] = useState(card?.text ?? '');
  const flushDraftRef = useRef<(() => void) | null>(null);

  // Local fast LLM discovery via task-aware router (prefers qwen3.5-4b-mlx)
  const [localModels, setLocalModels] = useState<DiscoveredLocalModel[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState('');
  const [autoAiCompare, setAutoAiCompare] = useState<boolean>(() => readAutoAiPref());
  const initialScan = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    initialScan.current = controller;
    const timeout = setTimeout(() => controller.abort(), 8_000);
    void discoverLocalModelForTask('fast-compare', controller.signal).then(({ models, picked }) => {
      if (controller.signal.aborted) return;
      setLocalModels(models);
      if (picked) setSelectedModelKey(key => key || `${picked.port}::${picked.id}`);
    }).catch(() => {
      // The compare button retries discovery and shows any error beside the comparison.
    }).finally(() => {
      clearTimeout(timeout);
      if (initialScan.current === controller) initialScan.current = null;
    });
    return () => { clearTimeout(timeout); controller.abort(); };
  }, []);

  const activeModel = useMemo(
    () => localModels.find((m) => `${m.port}::${m.id}` === selectedModelKey) ?? localModels[0] ?? null,
    [localModels, selectedModelKey],
  );

  const prompt = useMemo(() => <LatexRenderer content={cue.prompt} />, [cue.prompt]);
  const close = useCallback(() => {
    flushDraftRef.current?.();
    onClose();
  }, [onClose]);

  const handleToggleAutoAi = useCallback((checked: boolean) => {
    setAutoAiCompare(checked);
    try { window.localStorage.setItem(AUTO_AI_COMPARE_KEY, checked ? '1' : '0'); } catch {}
  }, []);

  const handleDraftSync = useCallback((nextText: string) => {
    setSyncedText(nextText);
  }, []);

  const comparison = syncedText.trim() && syncedText === card?.text ? card.comparison : undefined;
  const local = useMemo(() => comparison ? localCueSelfCheck(syncedText, comparison.answer, comparison.markingPoints) : null, [syncedText, comparison]);
  const [semanticAi, setSemanticAi] = useState<{ key: string; result: SemanticDiffResult } | null>(null);
  const [busy, setBusy] = useState(false);
  const [compareStage, setCompareStage] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const autoTriggeredKeyRef = useRef<string>('');
  const contextKey = useMemo(
    () => (comparison ? JSON.stringify([card?.id, syncedText, comparison.at, cue.version, cue.answer, cue.markingPoints]) : ''),
    [card?.id, syncedText, comparison, cue.version, cue.answer, cue.markingPoints],
  );
  const latest = useRef(contextKey);
  useEffect(() => {
    latest.current = contextKey;
    if (request.current) {
      request.current.abort();
      request.current = null;
    }
    setBusy((prev) => (prev ? false : prev));
    setError((prev) => (prev ? '' : prev));
  }, [contextKey]);
  useEffect(() => () => { latest.current = ''; request.current?.abort(); }, []);

  const handleCompareSubmit = useCallback((submittedText: string) => {
    setSyncedText(submittedText);
    autoTriggeredKeyRef.current = '';
    onCompare(submittedText);
  }, [onCompare]);

  const applyPoints = useCallback((points: Array<{ index: number; covered: boolean }>) => {
    points.filter(point => point.covered && !comparison?.checkedPoints.includes(point.index)).forEach(point => onCheck(point.index, true));
  }, [comparison?.checkedPoints, onCheck]);

  const runLocalAiCompare = useCallback(async (rescan = true) => {
    if (!comparison || !local || request.current) return;
    const key = contextKey;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setCompareStage('正在扫描本地模型…');
    setError('');
    const startedAt = performance.now();
    const timeout = setTimeout(() => controller.abort('timeout'), 35_000);
    try {
      let model: DiscoveredLocalModel | null = activeModel;
      if (rescan || !model) {
        initialScan.current?.abort();
        const { models, picked } = await discoverLocalModelForTask('fast-compare', controller.signal);
        if (controller.signal.aborted || latest.current !== key) return;
        model = models.find(m => `${m.port}::${m.id}` === selectedModelKey) ?? picked;
        setLocalModels(models);
        setSelectedModelKey(model ? `${model.port}::${model.id}` : '');
      }
      if (!model) throw new Error('未发现可用于批改的本地模型。启动 LM Studio Model Server 或 Ollama 后，点击重试。');
      const messages = buildFastSemanticCompareMessages(
        syncedText,
        comparison.prompt,
        comparison.answer,
        comparison.markingPoints,
      );
      setCompareStage(`正在等待 ${model.id} 返回语义批改…`);
      const res = await fetch('/__desktop/v1/local-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          port: model.port,
          protocol: model.protocol,
          model: model.id,
          messages,
          stream: false,
          temperature: 0.1,
          maxTokens: 1536,
          enableThinking: false,
          responseFormat: {
            type: 'json_schema',
            json_schema: {
              name: 'cue_semantic_compare',
              strict: true,
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['score', 'summary', 'matchedQuotes', 'wrongQuotes', 'missingQuotes', 'points'],
                properties: {
                  score: { type: 'integer' },
                  summary: { type: 'string' },
                  matchedQuotes: { type: 'array', items: { type: 'string' } },
                  wrongQuotes: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['quote', 'fix'],
                      properties: {
                        quote: { type: 'string' },
                        fix: { type: 'string' },
                      },
                    },
                  },
                  missingQuotes: { type: 'array', items: { type: 'string' } },
                  points: {
                    type: 'array',
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['index', 'status', 'covered', 'similarity', 'reason', 'evidence', 'missingDetail'],
                      properties: {
                        index: { type: 'integer' },
                        status: { type: 'string', enum: ['full', 'partial', 'missed'] },
                        covered: { type: 'boolean' },
                        similarity: { type: 'integer' },
                        reason: { type: 'string' },
                        evidence: { type: 'string' },
                        missingDetail: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = typeof payload?.error === 'string' ? payload.error : payload?.error?.message;
        throw new Error(typeof detail === 'string' && detail.trim() ? detail : `本地模型请求失败（HTTP ${res.status}）。`);
      }
      const rawContent = String(payload?.result?.content ?? payload?.content ?? payload?.choices?.[0]?.message?.content ?? '').trim();
      if (!rawContent) throw new Error('本地模型没有返回批改结果，可重试或切换模型。');
      const parsedJson = parseAiJson(rawContent);
      const elapsedMs = Math.round(performance.now() - startedAt);
      const result = parseSemanticDiff(parsedJson, comparison.markingPoints.length, model.id, elapsedMs);
      if (controller.signal.aborted || latest.current !== key) return;
      setSemanticAi({ key, result });
      applyPoints(result.points);
      if (onRecordWeakPoints) {
        const missedFromPoints = result.points
          .filter((p) => p.status !== 'full' && comparison.markingPoints[p.index])
          .map((p) => (p.status === 'partial' && p.missingDetail ? `${comparison.markingPoints[p.index]}（缺：${p.missingDetail}）` : comparison.markingPoints[p.index]));
        const combined = [...missedFromPoints, ...result.missingQuotes].slice(0, 4);
        if (combined.length > 0) onRecordWeakPoints(cue.id, combined, 'answer-card');
      }
    } catch (cause) {
      if (request.current === controller && latest.current === key) {
        if (controller.signal.reason === 'timeout') {
          setError('等待本地模型超时。若模型刚启动，请稍候重试，或切换到更快的模型。');
        } else if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : '本地 AI 对比失败，请重试。');
        }
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }, [comparison, local, activeModel, selectedModelKey, contextKey, syncedText, applyPoints]);

  // Auto-trigger fast local AI semantic comparison as soon as user clicks "写完了，对照答案"
  useEffect(() => {
    if (!autoAiCompare || !comparison || !local || !activeModel || busy) return;
    if (semanticAi?.key === contextKey || autoTriggeredKeyRef.current === contextKey) return;
    autoTriggeredKeyRef.current = contextKey;
    void runLocalAiCompare(false);
  }, [autoAiCompare, comparison, local, activeModel, busy, semanticAi?.key, contextKey, runLocalAiCompare]);

  const aiResult = semanticAi?.key === contextKey ? semanticAi.result : null;
  const fallbackReport: CueSelfCheck | null = local;

  const refCombined = useMemo(
    () => [comparison?.answer, ...(comparison?.markingPoints ?? [])].filter(Boolean).join('\n'),
    [comparison?.answer, comparison?.markingPoints],
  );

  const comparisonAnswerNode = useMemo(
    () => (comparison ? <LatexRenderer content={comparison.answer || '未提供参考答案，请对照评分点。'} /> : null),
    [comparison?.answer, Boolean(comparison)],
  );

  const markingPointLatexNodes = useMemo(
    () => (comparison ? comparison.markingPoints.map((point) => <LatexRenderer key={point} content={point} />) : []),
    [comparison?.markingPoints],
  );

  const previousCardsNode = useMemo(() => {
    if (previousCards.length === 0) return null;
    return (
      <details className="rounded-xl border border-[var(--card-border)] p-3 text-sm">
        <summary className="cursor-pointer">之前的作答（最近 {previousCards.length} 次）</summary>
        {previousCards.map((previous) => (
          <div key={previous.id} className="mt-3 border-t border-[var(--card-border)] pt-3">
            <time className="text-xs text-[var(--muted-foreground)]">{new Date(previous.updatedAt).toLocaleString()}</time>
            <LatexRenderer content={previous.text} />
          </div>
        ))}
      </details>
    );
  }, [previousCards]);

  const legacyMemoNode = useMemo(() => {
    if (!legacyMemo) return null;
    return (
      <details className="rounded-xl border border-[var(--card-border)] p-3 text-sm">
        <summary className="cursor-pointer">以前的备忘录（保留）</summary>
        <div className="mt-3 whitespace-pre-wrap break-words"><LatexRenderer content={legacyMemo} /></div>
      </details>
    );
  }, [legacyMemo]);

  return <aside className={styles.answerCard} aria-label="CUE 答题卡" onKeyDown={(event) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isCueAnswerShortcut(event.key) || event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) close();
    }
  }}>
    <header className="border-b border-[var(--card-border)] p-4">
      <div className="flex items-start gap-3">
        <span className="material-icons-round text-[var(--brand)]">{activeTab === 'coach' ? 'record_voice_over' : 'edit_note'}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">CUE 答题卡 · 语音作答与陪练</h2>
            {activeTab === 'answer' && activeModel && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                极速非思考 · {activeModel.id}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">草稿仅保存在本机 · 最多 5 个版本 · 按 ～ / · 收起</p>
        </div>
        <button aria-label="关闭答题卡" className="h-11 w-11 shrink-0 rounded-xl border border-[var(--card-border)]" onClick={close}>×</button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--background)] p-1 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('answer')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all ${
            activeTab === 'answer' ? 'bg-[var(--brand)] text-white shadow-sm dark:text-[#202124]' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          <span className="material-icons-round text-sm">edit_note</span>
          <span>作答与语义批改</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('coach')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all ${
            activeTab === 'coach' ? 'bg-[var(--brand)] text-white shadow-sm dark:text-[#202124]' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          <span className="material-icons-round text-sm">record_voice_over</span>
          <span>AI 语音 / 费曼陪练</span>
        </button>
      </div>
    </header>
    {activeTab === 'coach' ? (
      <div className="overflow-y-auto p-3">
        <CueAiCoach cue={cue} onClose={() => setActiveTab('answer')} onQuickRate={onQuickRate} />
      </div>
    ) : (
    <div className="space-y-4 overflow-y-auto p-4">
      <p className="text-sm font-semibold">{prompt}</p>
      <AnswerDraftComposer
        sessionId={sessionId}
        cueId={cue.id}
        cardText={card?.text ?? ''}
        hasComparison={Boolean(comparison)}
        autoAiCompare={autoAiCompare}
        onToggleAutoAi={handleToggleAutoAi}
        inputRef={inputRef}
        flushRef={flushDraftRef}
        onDraftSync={handleDraftSync}
        onCompareSubmit={handleCompareSubmit}
        onClose={onClose}
      />

      {comparison && <section className={styles.answerComparison} aria-label="作答对照">
        {busy && <div role="status" className="mb-2 space-y-1.5 text-xs">
          <p>{compareStage}</p>
          <progress aria-label="本地 AI 批改进行中" className="block h-1.5 w-full" />
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[var(--muted-foreground)]">
            {aiResult ? `✓ 本机 AI 语义对比完成（${aiResult.modelUsed} · ${(aiResult.elapsedMs / 1000).toFixed(1)}s）` : '已生成基础文本对比'}
          </p>
          {localModels.length > 1 && (
            <select
              aria-label="选择批改模型"
              disabled={busy}
              value={activeModel ? `${activeModel.port}::${activeModel.id}` : ''}
              onChange={(e) => {
                setSelectedModelKey(e.target.value);
                saveLocalModelRoutingPref('fast-compare', e.target.value);
              }}
              className="max-w-48 truncate rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2 py-1 text-[11px]"
            >
              {localModels.map((m) => (
                <option key={`${m.port}::${m.id}`} value={`${m.port}::${m.id}`}>
                  {m.loaded ? '● ' : '○ '}{m.id}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap gap-2">
          <button className="min-h-10 rounded-xl bg-[var(--brand)] px-3.5 text-xs font-semibold text-white disabled:opacity-40 dark:text-[#202124]" disabled={!local || busy} onClick={() => void runLocalAiCompare()}>
            {busy ? 'AI 语义批改中…' : error ? '重试本机 AI 批改' : aiResult ? '⚡ 重新 AI 语义对比' : '⚡ 本机 AI 语义对比并高亮'}
          </button>
          <button type="button" className="min-h-10 rounded-xl border border-[var(--card-border)] px-3.5 text-xs font-semibold" onClick={() => {
            const msBlock = comparison.markingPoints.length > 0 ? comparison.markingPoints.map((p, i) => `M${i + 1}: ${p}`).join('\n') : '（未单独提供 MS）';
            const detailCtx = `【题干】\n${comparison.prompt}\n\n【我的作答】\n${syncedText}\n\n【参考答案】\n${comparison.answer || '（无）'}\n\n【评分点 MS】\n${msBlock}`;
            window.dispatchEvent(new CustomEvent('jackyun-desktop-ai-ask', {
              detail: {
                prompt: '请逐条对照 Mark Scheme 批改我的作答：明确指出拿分点、扣分/漏写点，并给出一段可直接背诵的高分订正示范。',
                context: detailCtx,
                contextLabel: 'CUE 答题卡逐点精批',
                autoSend: true,
                scopeKey: `cue:${cue.id}`,
                kind: 'cue',
                subject: cue.subjectName,
                unit: cue.unit,
              },
            }));
          }}>悬浮 AI 深度讲解与改错</button>
          {busy && <button className="min-h-10 rounded-xl border border-[var(--card-border)] px-3.5 text-xs" onClick={() => request.current?.abort()}>取消</button>}
        </div>

        {error && <p role="alert" className="mt-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">{error}</p>}

        {/* Semantic Score & Summary Card */}
        {aiResult ? (
          <div role="status" className="mt-3 space-y-2 rounded-2xl border border-[var(--brand)]/35 bg-[var(--brand)]/5 p-3.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">
                AI 语义掌握度：
                <span className={`ml-1 text-base tabular-nums ${aiResult.score >= 80 ? 'text-emerald-600 dark:text-emerald-300' : aiResult.score >= 50 ? 'text-amber-600 dark:text-amber-300' : 'text-rose-600 dark:text-rose-300'}`}>
                  {aiResult.score}%
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-800 dark:text-emerald-200">绿色 = 语义命中</span>
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-800 dark:text-rose-200">红色 = 概念偏差</span>
                <span className="rounded bg-amber-400/25 px-1.5 py-0.5 text-amber-900 dark:text-amber-200">琥珀 = 遗漏要点</span>
              </div>
            </div>
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{aiResult.summary}</p>
            {aiResult.wrongQuotes.length > 0 && (
              <div className="space-y-1 rounded-xl bg-rose-500/10 p-2.5 text-xs text-rose-800 dark:text-rose-200">
                <p className="font-semibold">⚠️ 识别到的偏差点：</p>
                {aiResult.wrongQuotes.map((w, i) => (
                  <p key={i}>• 「{w.quote}」{w.fix ? ` → ${w.fix}` : ''}</p>
                ))}
              </div>
            )}
          </div>
        ) : fallbackReport && (
          <div role="status" className="mt-3 space-y-1 rounded-xl border border-[var(--card-border)] p-3 text-xs">
            <p className="font-semibold">基础字面对比 · {fallbackReport.similarity === null ? '未提供参考答案' : `字面重合 ${fallbackReport.similarity}%`}</p>
            <p className="text-[var(--muted-foreground)]">{fallbackReport.summary}</p>
          </div>
        )}

        {/* Side-by-Side 3-Color Semantic Highlighting */}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
              我的答案{aiResult ? '（AI 语义高亮）' : ''}
            </h3>
            {aiResult ? (
              <SemanticHighlightedText
                text={syncedText}
                greenPhrases={aiResult.matchedQuotes}
                redPhrases={aiResult.wrongQuotes}
              />
            ) : (
              <SharedText text={syncedText} other={refCombined} />
            )}
          </div>
          <div className="min-w-0 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)]">
              参考答案{aiResult ? '（遗漏要点已标黄）' : ''}
            </h3>
            {aiResult ? (
              <SemanticHighlightedText
                text={comparison.answer || '未提供参考答案，请对照下方评分点。'}
                amberPhrases={aiResult.missingQuotes}
              />
            ) : (
              comparisonAnswerNode
            )}
          </div>
        </div>

        {/* Marking Points MS Checklist (3-tier: Full / Partial / Missed) */}
        {comparison.markingPoints.length > 0 && (
          <fieldset className="mt-4 space-y-2">
            <legend className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              <span>评分点自查 MS · {comparison.checkedPoints.length} / {comparison.markingPoints.length}</span>
              {aiResult && (() => {
                const fullCnt = aiResult.points.filter((p) => p.status === 'full').length;
                const partialCnt = aiResult.points.filter((p) => p.status === 'partial').length;
                const missedCnt = aiResult.points.filter((p) => p.status === 'missed').length;
                return (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">完全答对 {fullCnt}</span>
                    {partialCnt > 0 && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">部分答对 {partialCnt}</span>}
                    {missedCnt > 0 && <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300">未答到 {missedCnt}</span>}
                  </span>
                );
              })()}
            </legend>
            {comparison.markingPoints.map((point, index) => {
              const aiPt = aiResult?.points[index];
              const fbPt = fallbackReport?.points[index];
              const pt = aiPt ?? fbPt;
              const status: SemanticPointStatus | null = aiPt
                ? aiPt.status
                : fbPt
                  ? (fbPt.covered ? 'full' : fbPt.similarity >= 45 ? 'partial' : 'missed')
                  : null;
              const checked = comparison.checkedPoints.includes(index);
              const borderCls = checked || status === 'full'
                ? 'border-emerald-500/40 bg-emerald-500/5'
                : status === 'partial'
                  ? 'border-amber-500/45 bg-amber-500/[0.07]'
                  : 'border-[var(--card-border)]';
              return (
                <label key={index} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${borderCls}`}>
                  <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-600" disabled={busy} checked={checked} onChange={(event) => onCheck(index, event.target.checked)} />
                  <span className="min-w-0 text-sm">
                    {markingPointLatexNodes[index]}
                    {pt && status && (
                      <span
                        className={`mt-1.5 block text-xs ${
                          status === 'full'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : status === 'partial'
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {status === 'full' ? '✅ 完全答对（语义等价）' : status === 'partial' ? '△ 部分答对' : '○ 未答到'}（{pt.similarity}%）· {pt.reason}
                        {aiPt?.missingDetail && status !== 'full' ? ` · 缺：${aiPt.missingDetail}` : ''}
                        {pt.evidence ? ` · 依据：「${pt.evidence}」` : ''}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
      </section>}

      {previousCardsNode}
      {legacyMemoNode}
    </div>
    )}
  </aside>;
});

export default CueAnswerCardPanel;
