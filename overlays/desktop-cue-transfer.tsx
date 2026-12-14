'use client';

import { useState } from 'react';
import { createCueExchangeBundle } from '@/lib/learning/cue-exchange';
import { useLanguage } from '@/components/language-provider';

/** The CUE manager owns the active data source and previews all imports. */
export default function DesktopCueTransfer({ onOpenManager }: { onOpenManager: () => void }) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [showPrompt, setShowPrompt] = useState(false);
  const [status, setStatus] = useState('');
  const example = {
    format: 'jackyun-cue-exchange',
    version: 1,
    cues: [{
      id: 'example-unique-id',
      subjectName: 'Physics',
      unit: 'Forces',
      prompt: 'What is the relationship between force, mass and acceleration?',
      answer: 'F = ma',
      type: 'general',
      markingPoints: ['Force equals mass multiplied by acceleration.'],
    }],
  };
  const rules = isEn
    ? [
        'Convert my study material into a JSON object and output only JSON. Keep format "jackyun-cue-exchange", version 1, and a non-empty cues array.',
        'Each card requires a unique string id, subjectName, unit, prompt, type and markingPoints (an array of strings). Include answer where appropriate.',
        'Allowed type values are general, definition, explain, state, calculate, formula, derivation, proof, compare, process, application, diagram, multiple-choice, knowledge-point, caution, and condition-result.',
        'For multiple-choice cards provide choices (at least two strings) and correctChoice (zero-based index). Escape backslashes correctly inside JSON strings.',
        'For existing cards preserve their ids. New cards need unique ids. Do not change learning progress or review dates. Do not fabricate sources.',
      ].join('\n')
    : createCueExchangeBundle([], undefined, { includePrompt: true }).aiPrompt ?? '';
  const exampleHeading = isEn
    ? 'Example format: replace the example card with your own material and use a unique id for each new card.'
    : '以下是输出格式示例，请按实际内容替换示例卡片，并为每张新卡生成唯一 ID：';
  const prompt = `${rules}\n\n${exampleHeading}\n${JSON.stringify(example, null, 2)}`;

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  async function copyPrompt() {
    setShowPrompt(true);
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus(isEn ? 'Prompt copied.' : 'AI 提示词已复制。');
    } catch {
      setStatus(isEn ? 'Clipboard unavailable. Select the prompt and copy it manually.' : '无法访问剪贴板，请选择下方提示词手动复制。');
    }
  }

  function downloadPrompt() {
    const url = URL.createObjectURL(new Blob([prompt], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'jackyun-cue-ai-prompt.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(isEn ? 'Prompt download started.' : '已开始下载提示词。');
  }

  const button = 'inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/30';

  return (
    <section aria-label={isEn ? 'CUE transfer' : 'CUE 导入导出'} className="mx-auto my-3 max-w-[1440px] px-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onOpenManager} className={button}>
          <span aria-hidden="true" className="material-icons-round text-base">swap_horiz</span>
          {isEn ? 'Open CUE import and export' : '打开 CUE 导入导出'}
        </button>
        <button type="button" onClick={() => void copyPrompt()} className={button}>
          {isEn ? 'Copy AI prompt' : '复制 AI 提示词'}
        </button>
        <button type="button" onClick={downloadPrompt} className={button}>
          {isEn ? 'Download prompt' : '下载提示词'}
        </button>
        <button type="button" onClick={() => setShowPrompt(value => !value)} className={button}>
          {isEn ? 'View prompt' : '查看提示词'}
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">
        {isEn
          ? 'In CUE management, choose “Import” to paste or upload JSON and preview changes, or choose “Export” to copy or download your cards.'
          : '打开 CUE 管理后，选择「导入」粘贴或上传 JSON 并预览更改；选择「导出」复制或下载卡片。'}
      </p>
      {showPrompt && (
        <textarea
          aria-label={isEn ? 'CUE AI prompt' : 'CUE AI 提示词'}
          readOnly
          value={prompt}
          rows={6}
          className="mt-2 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 text-xs"
        />
      )}
      {status && <p role="status" className="mt-1 text-xs text-[var(--muted-foreground)]">{status}</p>}
    </section>
  );
}
