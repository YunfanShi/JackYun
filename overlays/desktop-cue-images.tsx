'use client';

import { useCallback, useEffect, useMemo, useState, type ClipboardEvent, type DragEvent } from 'react';
import { useLanguage } from '@/components/language-provider';

export type CueImageRole = 'prompt' | 'example' | 'answer';
export type CueImageRow = {
  id: string;
  cueId: string;
  dataUrl: string;
  createdAt: string;
  role?: CueImageRole;
  caption?: string;
};

const MAX_IMAGES = 100;
const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const ALLOWED_EXT = /\.(png|jpe?g|webp)$/i;

const ROLE_LABELS: Record<CueImageRole, { zh: string; en: string }> = {
  example: { zh: '示例图', en: 'Example' },
  prompt: { zh: '题干图', en: 'Prompt' },
  answer: { zh: '解析图', en: 'Answer' },
};

async function call<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/v1/cue-images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '图片操作失败');
  return data.result;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('无法读取图片文件'));
    reader.readAsDataURL(file);
  });
}

function isSupportedImage(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime) return ALLOWED_MIME.has(mime);
  return ALLOWED_EXT.test(file.name || '');
}

export default function DesktopCueImages({
  cueId,
  variant = 'inline',
  roleFilter = 'all',
  defaultUploadRole = 'example',
  onCountChange,
}: {
  cueId: string;
  variant?: 'inline' | 'sidebar';
  roleFilter?: 'all' | 'prompt';
  defaultUploadRole?: CueImageRole;
  onCountChange?: (counts: { total: number; prompt: number; auxiliary: number }) => void;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [images, setImages] = useState<CueImageRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState('');

  const emitCounts = useCallback(
    (rows: CueImageRow[]) => {
      if (!onCountChange) return;
      const promptCount = rows.filter((r) => r.role === 'prompt').length;
      onCountChange({ total: rows.length, prompt: promptCount, auxiliary: rows.length - promptCount });
    },
    [onCountChange],
  );

  const refresh = useCallback(async () => {
    const rows = await call<CueImageRow[]>({ action: 'list', cueId });
    setImages(rows);
    emitCounts(rows);
  }, [cueId, emitCounts]);

  useEffect(() => {
    let active = true;
    setImages([]);
    setError('');
    setNotice('');
    setConfirmRemoveId(null);
    setEditingCaptionId(null);
    call<CueImageRow[]>({ action: 'list', cueId })
      .then((rows) => {
        if (active) {
          setImages(rows);
          emitCounts(rows);
        }
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : (isEn ? 'Failed to load images' : '读取图片失败'));
      });
    return () => {
      active = false;
    };
  }, [cueId, isEn, emitCounts]);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightboxUrl(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [lightboxUrl]);

  const visibleImages = useMemo(() => {
    if (roleFilter === 'prompt') return images.filter((img) => img.role === 'prompt');
    return images;
  }, [images, roleFilter]);

  async function add(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    let addedCount = 0;
    try {
      for (const file of files) {
        if (!isSupportedImage(file)) {
          throw new Error(isEn ? `Unsupported format: ${file.name} (PNG/JPEG/WebP only)` : `不支持的格式：${file.name}（仅支持 PNG、JPEG、WebP）`);
        }
        if (file.size > MAX_IMAGE_BYTES) {
          throw new Error(isEn ? `${file.name} exceeds 100 MB limit` : `${file.name} 超过单张 100 MB 上限`);
        }
        const dataUrl = await readFile(file);
        await call({ action: 'add', cueId, dataUrl, role: defaultUploadRole });
        addedCount += 1;
      }
      if (addedCount > 0) {
        setCollapsed(false);
        setNotice(isEn ? `Added ${addedCount} image(s)` : `已保存 ${addedCount} 张图片到本地数据库`);
        window.setTimeout(() => setNotice(''), 2500);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : (isEn ? 'Upload failed' : '图片保存失败'));
    } finally {
      try {
        await refresh();
      } catch {
        setError(isEn ? 'Failed to refresh images' : '刷新图片列表失败');
      }
      setBusy(false);
    }
  }

  async function updateMeta(id: string, patch: { role?: CueImageRole; caption?: string }) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await call({ action: 'update-meta', cueId, id, ...patch });
      setEditingCaptionId(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : (isEn ? 'Failed to update image info' : '更新图片信息失败'));
    } finally {
      setBusy(false);
    }
  }

  async function removeImage(id: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await call({ action: 'remove', cueId, id });
      setConfirmRemoveId(null);
      await refresh();
      setNotice(isEn ? 'Image removed' : '已移除图片');
      window.setTimeout(() => setNotice(''), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : (isEn ? 'Failed to remove image' : '移除图片失败'));
    } finally {
      setBusy(false);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLElement>) {
    const files = [...event.clipboardData.items]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (files.length) {
      event.preventDefault();
      void add(files);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragOver(false);
    const files = Array.from(event.dataTransfer?.files || []).filter((f) => isSupportedImage(f));
    if (files.length) void add(files);
  }

  // In prompt-only inline mode, stay completely invisible unless this CUE has prompt-tagged images
  if (roleFilter === 'prompt' && visibleImages.length === 0) {
    return null;
  }

  const isSidebar = variant === 'sidebar';

  return (
    <section
      tabIndex={0}
      onPaste={handlePaste}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      aria-label={isEn ? 'CUE Images' : 'CUE 附图'}
      className={`shrink-0 rounded-2xl border text-left transition-colors ${
        isSidebar ? 'p-3' : 'my-2 px-3.5 py-2.5'
      } ${
        dragOver
          ? 'border-emerald-500/60 bg-emerald-500/10'
          : 'border-[var(--card-border)] bg-[var(--background)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <strong className="text-xs font-semibold text-[var(--foreground)]">
            {roleFilter === 'prompt'
              ? (isEn ? `Prompt Images · ${visibleImages.length}` : `题干附图 · ${visibleImages.length}`)
              : (isEn ? `CUE Images · ${images.length}/${MAX_IMAGES}` : `附图 · ${images.length}/${MAX_IMAGES}`)}
          </strong>
          {busy && (
            <span className="text-[11px] text-[var(--muted-foreground)]">
              {isEn ? 'Processing…' : '处理中…'}
            </span>
          )}
          {!isSidebar && roleFilter !== 'prompt' && (
            <span className="hidden text-[11px] text-[var(--muted-foreground)] sm:inline">
              {isEn ? '⌘V paste or drag & drop' : '支持 ⌘V 粘贴或拖拽上传'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {visibleImages.length > 0 && (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              {collapsed ? (isEn ? `Show (${visibleImages.length})` : `展开 (${visibleImages.length})`) : (isEn ? 'Hide' : '收起')}
            </button>
          )}
          {roleFilter !== 'prompt' && (
            <label className="cursor-pointer rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/30">
              {isEn ? '+ Add Image' : '+ 上传图片'}
              <input
                type="file"
                className="hidden"
                accept="image/*,.png,.jpg,.jpeg,.webp,.heic,.heif,.gif,.bmp,.tiff,.tif,.avif,.svg"
                multiple
                disabled={busy}
                onChange={(event) => {
                  void add(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
            </label>
          )}
        </div>
      </div>

      {isSidebar && visibleImages.length === 0 && (
        <p className="mt-2 text-[11px] leading-5 text-[var(--muted-foreground)]">
          {isEn ? 'Click "+ Add Image", drag files here, or focus & press ⌘V to paste screenshots.' : '可点击「+ 上传图片」、拖拽多张图片到此，或聚焦后按 ⌘V 直接粘贴截图。'}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-500">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-500">
          {notice}
        </p>
      )}

      {visibleImages.length > 0 && !collapsed && (
        <div
          className={
            isSidebar
              ? 'mt-2.5 space-y-2.5'
              : 'mt-2.5 flex max-h-48 gap-2.5 overflow-x-auto overflow-y-auto overscroll-contain pb-1'
          }
        >
          {visibleImages.map((image) => {
            const role: CueImageRole = image.role || 'example';
            return (
              <figure
                key={image.id}
                className={
                  isSidebar
                    ? 'flex flex-col rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2'
                    : 'flex w-44 shrink-0 flex-col justify-between rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2 sm:w-52'
                }
              >
                <button
                  type="button"
                  onClick={() => setLightboxUrl(image.dataUrl)}
                  className={`flex w-full items-center justify-center overflow-hidden rounded-lg bg-black/[0.03] dark:bg-white/[0.03] ${
                    isSidebar ? 'max-h-48 min-h-24' : 'h-28'
                  }`}
                  title={isEn ? 'Click to zoom' : '点击查看大图'}
                >
                  <img
                    src={image.dataUrl}
                    alt={image.caption || (isEn ? 'CUE attachment' : 'CUE 附图')}
                    className={`${isSidebar ? 'max-h-48' : 'max-h-28'} w-full rounded-lg object-contain`}
                  />
                </button>

                {image.caption && editingCaptionId !== image.id && (
                  <p className="mt-1.5 text-[11px] leading-4 text-[var(--foreground)]">{image.caption}</p>
                )}

                {isSidebar && editingCaptionId === image.id && (
                  <div className="mt-1.5 flex items-center gap-1">
                    <input
                      type="text"
                      value={captionDraft}
                      onChange={(e) => setCaptionDraft(e.target.value)}
                      maxLength={300}
                      placeholder={isEn ? 'Add a caption…' : '输入图注说明…'}
                      className="min-w-0 flex-1 rounded-md border border-[var(--card-border)] bg-[var(--background)] px-2 py-0.5 text-[11px]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void updateMeta(image.id, { caption: captionDraft })}
                      className="rounded-md bg-[var(--brand)] px-2 py-0.5 text-[10px] font-semibold text-white dark:text-[#202124]"
                    >
                      {isEn ? 'Save' : '保存'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCaptionId(null)}
                      className="rounded-md border border-[var(--card-border)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]"
                    >
                      {isEn ? 'Cancel' : '取消'}
                    </button>
                  </div>
                )}

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                  {isSidebar ? (
                    <div className="flex items-center gap-1">
                      <select
                        value={role}
                        disabled={busy}
                        aria-label={isEn ? 'Image role' : '图片用途'}
                        onChange={(e) => void updateMeta(image.id, { role: e.target.value as CueImageRole })}
                        className="rounded-md border border-[var(--card-border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--foreground)]"
                      >
                        <option value="example">{isEn ? ROLE_LABELS.example.en : ROLE_LABELS.example.zh}</option>
                        <option value="prompt">{isEn ? ROLE_LABELS.prompt.en : ROLE_LABELS.prompt.zh}</option>
                        <option value="answer">{isEn ? ROLE_LABELS.answer.en : ROLE_LABELS.answer.zh}</option>
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingCaptionId(image.id);
                          setCaptionDraft(image.caption || '');
                        }}
                        className="rounded-md px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:bg-black/5 hover:text-[var(--foreground)] dark:hover:bg-white/10"
                      >
                        {image.caption ? (isEn ? 'Edit note' : '改图注') : (isEn ? '+ Note' : '+ 图注')}
                      </button>
                    </div>
                  ) : (
                    <span className="truncate text-[10px] text-[var(--muted-foreground)]">
                      {isEn ? ROLE_LABELS[role].en : ROLE_LABELS[role].zh}
                    </span>
                  )}

                  {confirmRemoveId === image.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void removeImage(image.id)}
                        className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500 disabled:opacity-40"
                      >
                        {isEn ? 'Delete' : '确认'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRemoveId(null)}
                        className="rounded-md border border-[var(--card-border)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]"
                      >
                        {isEn ? 'No' : '取消'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmRemoveId(image.id)}
                      className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-rose-500 hover:bg-rose-500/10 disabled:opacity-40"
                    >
                      {isEn ? 'Remove' : '移除'}
                    </button>
                  )}
                </div>
              </figure>
            );
          })}
        </div>
      )}

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-[240] flex items-center justify-center overflow-auto bg-black/85 p-6 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label={isEn ? 'Close preview' : '关闭大图预览'}
            className="fixed right-5 top-5 z-[245] rounded-full border border-white/20 bg-black/60 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-black/80"
          >
            {isEn ? 'Close (ESC)' : '关闭 (ESC)'}
          </button>
          <img
            src={lightboxUrl}
            alt={isEn ? 'Full preview' : '大图预览'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </section>
  );
}
