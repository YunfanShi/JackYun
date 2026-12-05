'use client';
import { useCallback, useEffect, useState, type ClipboardEvent } from 'react';

type ImageRow = { id: string; cueId: string; dataUrl: string; createdAt: string };
async function call<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/cue-images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json() as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) throw new Error(data.error || '图片操作失败');
  return data.result;
}
function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('无法读取图片')); reader.readAsDataURL(file); });
}
export default function DesktopCueImages({ cueId }: { cueId: string }) {
  const [images, setImages] = useState<ImageRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => setImages(await call<ImageRow[]>({ action: 'list', cueId })), [cueId]);
  useEffect(() => { let active = true; setImages([]); setError(''); call<ImageRow[]>({ action: 'list', cueId }).then((rows) => { if (active) setImages(rows); }).catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : '读取失败'); }); return () => { active = false; }; }, [cueId]);
  async function add(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true); setError('');
    try {
      for (const file of files) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) throw new Error('仅支持 PNG、JPEG、WebP，每张最多 4 MB');
        await call({ action: 'add', cueId, dataUrl: await readFile(file) });
      }
    } catch (e) { setError(e instanceof Error ? e.message : '保存失败'); }
    finally { try { await refresh(); } catch { setError('读取图片失败'); } setBusy(false); }
  }
  function paste(event: ClipboardEvent<HTMLElement>) {
    const files = [...event.clipboardData.items].filter((item) => item.kind === 'file' && item.type.startsWith('image/')).map((item) => item.getAsFile()).filter((file): file is File => Boolean(file));
    if (files.length) { event.preventDefault(); void add(files); }
  }
  return <section tabIndex={0} onPaste={paste} aria-label="CUE 图片" className="my-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4 text-left">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">CUE 图片 · {images.length}/6</strong><label className="cursor-pointer rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm">选择图片<input type="file" className="hidden" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.target.value = ''; }} /></label></div>
    <p className="mt-2 text-xs text-[var(--muted-foreground)]">点击此区域后可粘贴图片；图片保存在桌面本地数据库中。</p>
    {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{images.map((image) => <figure key={image.id} className="rounded-xl border border-[var(--card-border)] p-2"><img src={image.dataUrl} alt="CUE 附图" className="max-h-96 w-auto max-w-full rounded-lg object-contain" /><button type="button" disabled={busy} className="mt-2 text-xs text-red-600" onClick={async () => { if (!window.confirm('移除此 CUE 的图片？')) return; setBusy(true); try { await call({ action: 'remove', cueId, id: image.id }); await refresh(); } catch (e) { setError(e instanceof Error ? e.message : '移除失败'); } finally { setBusy(false); } }}>移除图片</button></figure>)}</div>
  </section>;
}
