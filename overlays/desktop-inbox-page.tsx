'use client';

import { useCallback, useEffect, useState } from 'react';
import { getStoredLanguage } from '@/lib/i18n';
import { jyConfirm } from '@/components/ui/desktop-global-feedback';

const api = '/__desktop/v1/companion-inbox';

type Clip = { id: string; url: string; title: string; selection: string; receivedAt: string; hasImage?: boolean; image?: { type: string; data: string } };

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`${api}/${path}`, { cache: 'no-store', ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export default function DesktopInbox() {
  const [en, setEn] = useState(false);
  const [clips, setClips] = useState<Clip[] | null>(null);
  const [item, setItem] = useState<Clip | null>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string[]>([]);
  const [createdCues, setCreatedCues] = useState<string[]>([]);
  const [cueImagePending, setCueImagePending] = useState<string[]>([]);
  const report = useCallback((error: unknown) => {
    setFailed(true);
    setNotice(error instanceof Error ? error.message : String(error));
  }, []);
  const openClip = useCallback(async (clipId: string) => {
    try {
      const data = await request(`items/${encodeURIComponent(clipId)}`);
      if (data.item) setItem(data.item);
    } catch (error) {
      report(error);
    }
  }, [report]);
  const reload = useCallback(async () => {
    try {
      const list = (await request('items')).items as Clip[];
      setClips(list);
      const requestedId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('clip') : null;
      if (requestedId && list.some(c => c.id === requestedId)) {
        void openClip(requestedId);
      }
    } catch (error) { report(error); }
  }, [openClip, report]);
  useEffect(() => {
    const syncLanguage = () => setEn(getStoredLanguage() === 'en');
    syncLanguage();
    void reload();
    const onVisible = () => { if (!document.hidden) void reload(); };
    const timer = window.setInterval(onVisible, 15000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('jackyun-language-change', syncLanguage);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('jackyun-language-change', syncLanguage);
    };
  }, [reload]);
  async function showKey(rotate: boolean) {
    try { setKey((await request('pairing', rotate ? { method: 'POST' } : undefined)).key); }
    catch (error) { report(error); }
  }
  async function createTask(clip: Clip) {
    setBusy(true);
    setFailed(false);
    try {
      const date = new Intl.DateTimeFormat('sv-SE').format(new Date());
      const inboxLink = `/study/inbox?clip=${encodeURIComponent(clip.id)}`;
      const hasImg = Boolean(clip.hasImage || clip.image);
      const imageLine = hasImg
        ? (en ? `[Includes inbox image] Open original clip: ${inboxLink}` : `[含收件箱原图] 打开原图与剪藏：${inboxLink}`)
        : (en ? `Inbox clip: ${inboxLink}` : `收件箱资料：${inboxLink}`);
      const note = [imageLine, clip.url, clip.selection].filter(Boolean).join('\n\n').slice(0, 2000);
      const response = await fetch('/__desktop/v1/sql', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'task-create',
          task: {
            id: `companion-${clip.id}`,
            title: clip.title,
            date,
            scopeBucket: 'inbox',
            tags: hasImg ? ['收件箱', '含原图'] : ['收件箱'],
            note,
          },
        }),
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.result?.created)) throw new Error(data.error || (en ? 'Could not create task.' : '未能创建任务'));
      setCreated(prev => [...prev, clip.id]);
      setNotice(en ? 'Task saved in the planner inbox with link back to this clip.' : '任务已保存到任务安排收件箱，并附带原图剪藏链接。');
    } catch (error) { report(error); }
    finally { setBusy(false); }
  }
  async function createCue(clip: Clip) {
    setBusy(true);
    setFailed(false);
    try {
      const cueId = `companion-cue-${clip.id}`;
      const isRetryingImage = cueImagePending.includes(clip.id);
      let resolvedCueId = cueId;
      let alreadyExisted = isRetryingImage;

      if (!isRetryingImage) {
        const host = safeHostname(clip.url);
        const inboxLink = `/study/inbox?clip=${encodeURIComponent(clip.id)}`;
        const cueRes = await fetch('/__desktop/v1/sql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cue-create',
            allowExisting: true,
            cue: {
              id: cueId,
              subjectName: en ? 'Inbox Clips' : '收件箱资料',
              unit: host,
              prompt: clip.title,
              answer: clip.selection || clip.url,
              notes: `${clip.url} · ${inboxLink}`,
            },
          }),
        });
        const cueData = await cueRes.json();
        if (!cueRes.ok || !cueData.result?.id) {
          throw new Error(cueData.error || (en ? 'Could not create CUE.' : '未能创建 CUE'));
        }
        resolvedCueId = cueData.result.id;
        alreadyExisted = Boolean(cueData.result.alreadyExisted);
      }

      let attachedImage = false;
      let imageAlreadyAttached = false;
      if (clip.image?.data && clip.image?.type) {
        const stableImageId = `companion-img-${clip.id}`;
        const clipDataUrl = `data:${clip.image.type};base64,${clip.image.data}`;
        const imgRes = await fetch('/__desktop/v1/cue-images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add',
            id: stableImageId,
            cueId: resolvedCueId,
            dataUrl: clipDataUrl,
            role: 'prompt',
            caption: clip.title,
            dedupeByContent: true,
          }),
        });
        const imgPayload = await imgRes.json().catch(() => ({}));
        if (!imgRes.ok) {
          setCueImagePending(prev => (prev.includes(clip.id) ? prev : [...prev, clip.id]));
          const detail = imgPayload.error ? `（${imgPayload.error}）` : '';
          throw new Error(
            en
              ? `CUE was created, but image upload failed${imgPayload.error ? ` (${imgPayload.error})` : ''}. Click 'Retry image upload' to attach the image without recreating the CUE.`
              : `CUE 已创建，但附带图片保存失败${detail}。请点击「重试补传图片」继续上传，无需重新创建 CUE。`,
          );
        }
        if (imgPayload.result?.alreadyExisted) {
          imageAlreadyAttached = true;
        } else {
          attachedImage = true;
        }
      }
      setCueImagePending(prev => prev.filter(id => id !== clip.id));
      setCreatedCues(prev => (prev.includes(clip.id) ? prev : [...prev, clip.id]));
      setNotice(
        imageAlreadyAttached
          ? (en ? 'Existing CUE already has this image attached.' : '该资料对应的 CUE 与原图均已存在。')
          : attachedImage
            ? (alreadyExisted
                ? (en ? 'Image attached to the existing CUE.' : '已为已有 CUE 补传原图。')
                : (en ? 'CUE created with attached image.' : '已创建 CUE 并自动附加原图。'))
            : (alreadyExisted
                ? (en ? 'CUE already exists in SQLite.' : '该资料对应的 CUE 已存在于本地题库。')
                : (en ? 'CUE created in SQLite.' : '已创建 CUE 到本地题库。')),
      );
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return <main className="mx-auto max-w-5xl space-y-5 p-6 text-[var(--foreground)]">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">{en ? 'Study Inbox' : '资料收件箱'}</h1>
      <div className="flex gap-3 text-sm">
        <button type="button" onClick={() => void reload()}>{en ? 'Refresh' : '刷新'}</button>
        <button type="button" onClick={() => void showKey(false)}>{en ? 'Pair Companion' : '配对 Companion'}</button>
        <a href="/study/tasks">{en ? 'Task Planner' : '任务安排'}</a>
        <a href="/study/cue">{en ? 'CUE Study' : 'CUE 学习'}</a>
      </div>
    </header>
    {key && <section className="space-y-2 rounded-xl border border-[var(--card-border)] p-4">
      <label htmlFor="companion-pairing-key">{en ? 'Paste this key in Companion.' : '将配对密钥粘贴到 Companion。'}</label>
      <input id="companion-pairing-key" readOnly value={key} onFocus={event => event.currentTarget.select()} className="block w-full rounded border border-[var(--card-border)] bg-transparent px-2 py-1 font-mono" />
      <div className="flex gap-4 text-sm">
        <button type="button" onClick={() => { void navigator.clipboard.writeText(key).catch(report); }}>{en ? 'Copy' : '复制'}</button>
        <button
          type="button"
          onClick={async () => {
            const ok = await jyConfirm({
              title: en ? 'Reset Companion Pairing?' : '重置 Companion 配对？',
              description: en
                ? 'All paired browser extensions will be disconnected and need the new pairing key.'
                : '将断开所有已配对的 Companion 浏览器扩展，需要重新粘贴新密钥。',
              confirmLabel: en ? 'Reset Pairing' : '确认重置',
              cancelLabel: en ? 'Cancel' : '取消',
              destructive: true,
            });
            if (ok) void showKey(true);
          }}
        >
          {en ? 'Reset pairing' : '重置配对'}
        </button>
        <button type="button" onClick={() => setKey('')}>{en ? 'Hide' : '收起'}</button>
      </div>
    </section>}
    {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
    <div className="grid gap-4 md:grid-cols-[minmax(14rem,1fr)_2fr]">
      <section aria-label={en ? 'Received clips' : '已接收资料'} className="space-y-2">
        {clips === null && !failed && <p>{en ? 'Loading clips…' : '正在读取资料…'}</p>}
        {clips?.length === 0 && <p>{en ? 'Clips you send from Companion will appear here.' : '从 Companion 发送的资料会显示在这里。'}</p>}
        {clips?.map(clip => <button key={clip.id} type="button" aria-pressed={item?.id === clip.id} onClick={() => { void openClip(clip.id); }} className="block w-full rounded-lg border border-[var(--card-border)] p-3 text-left aria-pressed:border-[var(--brand)]">
          <strong className="block truncate">{clip.title}</strong>
          <span className="text-xs text-[var(--muted-foreground)]">{safeHostname(clip.url)}{clip.hasImage ? (en ? ' · Image' : ' · 含图片') : ''}</span>
        </button>)}
      </section>
      {item && <article className="min-w-0 space-y-3 rounded-xl border border-[var(--card-border)] p-4">
        <h2 className="break-words text-xl font-semibold">{item.title}</h2>
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="block break-all text-sm text-[var(--brand)]">{item.url}</a>
        {item.selection && <p className="whitespace-pre-wrap break-words">{item.selection}</p>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {item.image && <img src={`data:${item.image.type};base64,${item.image.data}`} alt={en ? 'Clipped image' : '剪藏图片'} className="max-h-96 max-w-full object-contain" />}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || created.includes(item.id)} onClick={() => void createTask(item)} className="rounded-lg border border-[var(--card-border)] px-3 py-2 disabled:opacity-50">{created.includes(item.id) ? (en ? 'Task created' : '已创建任务') : (en ? 'Create task' : '创建任务')}</button>
          <button type="button" disabled={busy || createdCues.includes(item.id)} onClick={() => void createCue(item)} className="rounded-lg border border-[var(--card-border)] px-3 py-2 disabled:opacity-50">{createdCues.includes(item.id) ? (en ? 'CUE created' : '已创建 CUE') : cueImagePending.includes(item.id) ? (en ? 'Retry image upload' : '重试补传图片') : (en ? 'Create CUE' : '创建 CUE')}</button>
        </div>
      </article>}
    </div>
  </main>;
}
