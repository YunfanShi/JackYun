'use client';

import { useRef, useState } from 'react';
import { desktopTranslation } from '@/lib/desktop-i18next';

interface DataTransferProps {
  title: string;
  description: string;
  prompt: string;
  filename: string;
  input: string;
  onInput: (value: string) => void;
  getExport: () => string;
  onImport: () => Promise<void>;
  isEn: boolean;
  accept?: string;
  promptFilename?: string;
}

/** Shared text exchange controls. Each feature owns its format and import semantics. */
export default function DesktopDataTransfer({
  title,
  description,
  prompt,
  filename,
  input,
  onInput,
  getExport,
  onImport,
  isEn,
  accept = '.json,application/json',
  promptFilename = 'jackyun-ai-prompt.txt',
}: DataTransferProps) {
  const t = desktopTranslation(isEn ? 'en' : 'zh');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [exportText, setExportText] = useState('');
  const [pendingFile, setPendingFile] = useState<{ name: string; text: string } | null>(null);
  const inputRef = useRef(input);
  const fileReadRef = useRef(0);
  inputRef.current = input;

  async function copy(text: string, success: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(text);
      setMessage(success);
    } catch {
      setMessage(t('copyFailed'));
    }
  }

  function mergeBatchTexts(entries: Array<{ name: string; text: string }>): string {
    if (entries.length === 1) return entries[0].text;
    const parsed: unknown[] = [];
    let allJson = true;
    for (const entry of entries) {
      try {
        parsed.push(JSON.parse(entry.text));
      } catch {
        allJson = false;
        break;
      }
    }
    if (allJson && parsed.length > 0) {
      if (parsed.every((item) => Array.isArray(item))) {
        return JSON.stringify((parsed as unknown[][]).flat(), null, 2);
      }
      if (parsed.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
        const merged: Record<string, unknown> = {};
        for (const obj of parsed as Record<string, unknown>[]) {
          for (const [k, v] of Object.entries(obj)) {
            if (Array.isArray(v)) {
              merged[k] = Array.isArray(merged[k]) ? [...(merged[k] as unknown[]), ...v] : [...v];
            } else if (!(k in merged) || v !== undefined) {
              merged[k] = v;
            }
          }
        }
        return JSON.stringify(merged, null, 2);
      }
      return JSON.stringify(parsed, null, 2);
    }
    return entries.map((e) => e.text.trim()).filter(Boolean).join('\n\n');
  }

  async function importFiles(fileList: FileList | null) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    const request = ++fileReadRef.current;
    setPendingFile(null);
    if (files.length === 1) {
      const file = files[0];
      if (file.size > 5 * 1024 * 1024) {
        setMessage(t('fileTooLarge'));
        return;
      }
      try {
        const text = (await file.text()).replace(/^\uFEFF/, '');
        if (request !== fileReadRef.current) return;
        if (inputRef.current.trim()) {
          setPendingFile({ name: file.name, text });
          setMessage(t('draftExists'));
          return;
        }
        onInput(text);
        setPendingFile(null);
        setMessage(t('loaded', { name: file.name }));
      } catch {
        if (request !== fileReadRef.current) return;
        setMessage(t('readFailed'));
      }
      return;
    }
    setBusy(true);
    const entries: Array<{ name: string; text: string }> = [];
    let skipped = 0;
    try {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) {
          skipped += 1;
          continue;
        }
        try {
          const text = (await file.text()).replace(/^\uFEFF/, '');
          if (text.trim()) entries.push({ name: file.name, text });
        } catch {
          skipped += 1;
        }
      }
      if (request !== fileReadRef.current) return;
      if (entries.length === 0) {
        setMessage(t('readFailed'));
        return;
      }
      const combined = mergeBatchTexts(entries);
      const label = isEn ? `${entries.length} files` : `${entries.length} 个文件`;
      if (inputRef.current.trim()) {
        setPendingFile({ name: label, text: combined });
        setMessage(t('draftExists'));
        return;
      }
      onInput(combined);
      setPendingFile(null);
      setMessage(
        isEn
          ? `Merged ${entries.length} files${skipped ? ` (${skipped} skipped)` : ''}. Click Import to apply.`
          : `已自动合并 ${entries.length} 个文件${skipped ? `（跳过 ${skipped} 个过大或无法读取的文件）` : ''}，点击下方导入即可生效。`,
      );
    } finally {
      if (request === fileReadRef.current) setBusy(false);
    }
  }

  function download(text: string, name = filename, type = 'application/json;charset=utf-8') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(t('downloadStarted'));
  }

  const btnCls =
    'rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-all hover:border-[var(--foreground)]/30 hover:bg-[var(--card)] active:scale-[0.98]';

  return (
    <section aria-label={title} className="jy-fade-up space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
      <p className="text-xs leading-5 text-[var(--muted-foreground)]">{description}</p>
      <div className="flex flex-wrap gap-2 text-xs">
        <button type="button" onClick={() => { setShowPrompt(true); void copy(prompt, t('promptCopied')); }} className={btnCls}>{t('copyPrompt')}</button>
        <button type="button" onClick={() => setShowPrompt((value) => !value)} className={btnCls}>{t('viewPrompt')}</button>
        <button type="button" onClick={() => download(prompt, promptFilename, 'text/plain;charset=utf-8')} className={btnCls}>{t('downloadPrompt')}</button>
        <button type="button" onClick={() => download(getExport())} className={btnCls}>{t('download')}</button>
        <button type="button" onClick={() => { const text = getExport(); setExportText(text); void copy(text, t('dataCopied')); }} className={btnCls}>{t('copy')}</button>
        <label className={`cursor-pointer ${btnCls}`}>
          {isEn ? `${t('choose')} (Multi)` : `${t('choose')}（可多选）`}
          <input
            type="file"
            accept={accept}
            multiple
            disabled={busy}
            className="sr-only"
            onChange={(event) => {
              void importFiles(event.currentTarget.files);
              event.currentTarget.value = '';
            }}
          />
        </label>
      </div>
      {showPrompt && (
        <textarea
          aria-label={t('prompt')}
          readOnly
          rows={6}
          value={prompt}
          className="jy-fade-up w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs text-[var(--foreground)] outline-none"
        />
      )}
      {pendingFile && (
        <div className="jy-fade-up flex flex-wrap items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 text-xs text-[var(--foreground)]">
          <span>{t('replaceQuestion', { name: pendingFile.name })}</span>
          <button
            type="button"
            onClick={() => {
              onInput(pendingFile.text);
              setMessage(t('loaded', { name: pendingFile.name }));
              setPendingFile(null);
            }}
            className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1 font-medium"
          >
            {t('replace')}
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingFile(null);
              setMessage(t('kept'));
            }}
            className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-[var(--muted-foreground)]"
          >
            {t('keep')}
          </button>
        </div>
      )}
      {exportText && (
        <details className="jy-fade-up">
          <summary className="cursor-pointer text-xs text-[var(--muted-foreground)]">{t('viewExport')}</summary>
          <textarea
            aria-label={t('exported')}
            readOnly
            rows={5}
            value={exportText}
            className="mt-2 w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 font-mono text-xs text-[var(--foreground)] outline-none"
          />
        </details>
      )}
      <label className="block space-y-1 text-xs font-medium text-[var(--foreground)]">
        <span>{t('input')}</span>
        <textarea
          value={input}
          onChange={(event) => onInput(event.target.value)}
          rows={6}
          className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-2.5 font-mono text-xs text-[var(--foreground)] outline-none focus:border-[var(--brand)]"
        />
      </label>
      {message && (
        <p role="status" className="text-xs text-[var(--muted-foreground)]">
          {message}
        </p>
      )}
      <button
        type="button"
        disabled={busy || !input.trim()}
        onClick={() => {
          setBusy(true);
          setMessage('');
          void Promise.resolve()
            .then(onImport)
            .catch((error) => setMessage(error instanceof Error ? error.message : t('importFailed')))
            .finally(() => setBusy(false));
        }}
        className="rounded-xl bg-[var(--brand)] px-4 py-2 text-xs font-semibold text-white transition-all hover:opacity-95 disabled:opacity-40"
      >
        {busy ? t('importing') : t('import')}
      </button>
    </section>
  );
}
