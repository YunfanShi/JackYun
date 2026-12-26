'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { downloadTextFile, stripLegacyAttachmentDump, type Conversation, type Message } from './desktop-ai-workspace-utils';

type Clip = {
  key: string; conversationId: string; messageId: string; title: string;
  text: string; role: Message['role']; savedAt: number;
};

const keyFor = (conversationId: string, messageId: string) => JSON.stringify([conversationId, messageId]);
const database = 'jackyun-chat-collection-v1';

// Keep snapshots out of the general workspace sync queue. Store text only,
// never attachment payloads, model settings, reasoning or other messages.
function access<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('clips', { keyPath: 'key' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('clips', mode);
        tx.onabort = () => reject(tx.error);
        const result = run(tx.objectStore('clips'));
        tx.oncomplete = () => resolve(result.result);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export function useChatCollection(temporary: boolean) {
  const [clips, setClips] = useState<Clip[]>([]);
  const [storageError, setStorageError] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const refresh = useCallback(async () => {
    try {
      const rows = await access<Clip[]>('readonly', store => store.getAll());
      setClips(rows.sort((a, b) => b.savedAt - a.savedAt));
      setStorageError(false);
    } catch { setStorageError(true); }
  }, []);

  useEffect(() => {
    void refresh();
    if (typeof BroadcastChannel === 'undefined') return;
    const updates = new BroadcastChannel(database);
    channel.current = updates;
    updates.onmessage = refresh;
    return () => { updates.close(); channel.current = null; };
  }, [refresh]);

  const write = useCallback(async (key: string, clip?: Clip) => {
    try {
      if (clip) await access('readwrite', store => store.put(clip));
      else await access('readwrite', store => store.delete(key));
      channel.current?.postMessage('changed');
      await refresh();
    } catch { setStorageError(true); }
  }, [refresh]);

  return useMemo(() => {
    const keys = new Set(clips.map(c => c.key));
    return {
      clips, count: clips.length, storageError, refresh,
      isSaved: (conversationId: string, messageId: string) => keys.has(keyFor(conversationId, messageId)),
      remove: (key: string) => write(key),
      toggle: (chat: Conversation, message: Message) => {
        if (temporary || chat.id.startsWith('temp-') || message.isContextDivider || message.status === 'streaming') return;
        const key = keyFor(chat.id, message.id);
        if (keys.has(key)) return void write(key);
        const text = stripLegacyAttachmentDump(message.content);
        if (text) void write(key, {
          key, conversationId: chat.id, messageId: message.id, role: message.role, title: chat.title, text, savedAt: Date.now(),
        });
      },
    };
  }, [clips, temporary, storageError, refresh, write]);
}

interface Props {
  open: boolean;
  isEn: boolean;
  collection: ReturnType<typeof useChatCollection>;
  conversations: Conversation[];
  onClose: () => void;
  onInsert: (text: string) => void;
  onJump: (chat: Conversation, messageId: string) => void;
}

export default function ChatCollection(props: Props) {
  return props.open ? <CollectionDialog {...props} /> : null;
}

function CollectionDialog({ isEn, collection, conversations, onClose, onInsert, onJump }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const opening = useRef<AbortController | null>(null);
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(false);
  const byId = new Map(collection.clips.map(item => [item.key, item]));
  const selected = checked.map(key => byId.get(key)).filter((item): item is Clip => !!item);
  const q = query.trim().toLowerCase();
  const visible = collection.clips.filter(item => !q || item.title.toLowerCase().includes(q) || item.text.toLowerCase().includes(q));
  const allChecked = visible.length > 0 && visible.every(item => checked.includes(item.key));
  const heading = isEn ? 'Saved messages' : '消息收藏夹';
  const author = (item: Clip) => item.role === 'user' ? (isEn ? 'You' : '我') : 'AI';
  const btn = 'rounded-lg border border-[var(--card-border)] px-3 py-2 text-xs hover:bg-indigo-500/10 disabled:opacity-40';
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    el.querySelector('input')?.focus();
    return () => { opening.current?.abort(); el.close(); };
  }, []);

  async function jump(item: Clip) {
    if (opening.current) return;
    const controller = new AbortController();
    opening.current = controller;
    setLoading(true);
    setMissing(false);
    try {
      let target = conversations.find(c => c.id === item.conversationId);
      if (!target) {
        const res = await fetch('/__desktop/v1/ai-chats', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ action: 'get-conversation', id: item.conversationId }),
        });
        if (res.ok) target = (await res.json()).result?.conversation;
      }
      if (controller.signal.aborted) return;
      if (!target?.messages.some(m => m.id === item.messageId)) throw new Error('Missing message');
      onJump(target, item.messageId);
      onClose();
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-history-message="${CSS.escape(item.messageId)}"]`);
        el?.scrollIntoView({ block: 'center' });
        el?.animate?.([{ backgroundColor: 'rgba(99,102,241,.22)' }, { backgroundColor: 'transparent' }], 1800);
      });
    } catch {
      if (!controller.signal.aborted) { setMissing(true); setLoading(false); opening.current = null; }
    }
  }

  function markdown() {
    const body = selected.map(item => `## ${item.title.replace(/[\r\n]+/g, ' ')} · ${author(item)}\n\n${item.text}`).join('\n\n---\n\n');
    downloadTextFile('jackyun-saved-' + new Date().toISOString().slice(0, 10) + '.md', '# ' + heading + '\n\n' + body + '\n');
  }

  return (
    <dialog ref={modal} aria-label={heading}
      onCancel={e => { e.preventDefault(); onClose(); }} onKeyDown={e => e.stopPropagation()}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 m-auto w-[min(660px,94vw)] rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-0 text-[var(--foreground)] shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm">
      <div className="flex max-h-[85dvh] flex-col">
        <div className="flex items-center gap-3 px-5 pt-4">
          <h2 className="flex-1 text-base font-semibold">{heading} · {collection.count}</h2>
          <button type="button" className={btn} onClick={onClose}>{isEn ? 'Close' : '关闭'}</button>
        </div>
        <div className="px-5 pb-3 text-xs opacity-65">{isEn ? 'Local text copies remain after deleting a chat.' : '正文副本仅保存在本机，删除原对话后仍会保留。'}</div>
        <div className="flex items-center gap-2 px-5 pb-3">
          <input type="search" aria-label={isEn ? 'Search saved messages' : '搜索收藏'} value={query}
            onChange={e => setQuery(e.target.value)} placeholder={isEn ? 'Search by chat title or text…' : '搜索对话标题或正文…'}
            className="min-w-0 flex-1 rounded-lg border border-[var(--card-border)] bg-transparent px-3 py-2 text-sm" />
          <button type="button" className={btn} disabled={!visible.length} onClick={() => {
            const ids = new Set(visible.map(item => item.key));
            setChecked(allChecked ? checked.filter(key => !ids.has(key)) : [...new Set([...checked, ...ids])]);
          }}>{allChecked ? (isEn ? 'Deselect shown' : '取消本页选择') : (isEn ? 'Select shown' : '全选结果')}</button>
        </div>
        {(collection.storageError || missing) && (
          <div role="alert" className="px-5 pb-3 text-xs text-amber-600">
            {collection.storageError ? (isEn ? 'Storage error. Check your saved messages.' : '本机存储异常，请检查收藏是否成功。') :
              (isEn ? 'Original unavailable. Your copy is still here.' : '无法打开原消息，仍可使用收藏副本。')}
            {collection.storageError && <button type="button" onClick={collection.refresh} className="ml-2 underline">{isEn ? 'Reload' : '重新加载'}</button>}
          </div>
        )}
        <div className="h-[min(450px,51dvh)] divide-y divide-[var(--card-border)] overflow-y-auto overscroll-contain border-y border-[var(--card-border)]">
          {!visible.length && <p className="px-6 py-14 text-center text-sm opacity-60">
            {q ? (isEn ? 'No matching saved messages.' : '没有匹配的收藏。') : (isEn ? 'Bookmark a message to save it here.' : '在消息菜单中收藏一条消息，即可在这里查看。')}
          </p>}
          {visible.map(item => {
            const index = item.text.toLowerCase().indexOf(q);
            const start = Math.max(0, index - 40);
            return (
              <div key={item.key} className={`px-5 py-3 ${checked.includes(item.key) ? 'bg-indigo-500/10' : ''}`}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="accent-indigo-500" checked={checked.includes(item.key)}
                    onChange={e => setChecked(e.target.checked ? [...checked, item.key] : checked.filter(key => key !== item.key))} />
                  <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
                  <span className="text-xs opacity-60">{author(item)} · {new Date(item.savedAt).toLocaleDateString()}</span>
                </label>
                <details className="ml-5 mt-1 text-sm">
                  <summary className="cursor-pointer break-words text-xs leading-5 opacity-75">{start > 0 && '…'}{item.text.slice(start, start + 150)}{item.text.length > start + 150 && '…'}</summary>
                  <div className="my-2 whitespace-pre-wrap break-words leading-6">{item.text}</div>
                </details>
                <div className="ml-5 mt-2 flex gap-4 text-xs">
                  <button type="button" className="hover:underline" disabled={loading} onClick={() => void jump(item)}>{isEn ? 'Open original' : '定位原消息'}</button>
                  <button type="button" className="opacity-60 hover:opacity-100" onClick={() => {
                    setChecked(keys => keys.filter(key => key !== item.key));
                    void collection.remove(item.key);
                  }}>{isEn ? 'Unsave' : '取消收藏'}</button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <span className="mr-auto text-xs opacity-70">{isEn ? selected.length + ' selected' : '已选 ' + selected.length + ' 条'}</span>
          <button type="button" className={btn} disabled={!selected.length} onClick={markdown}>{isEn ? 'Export Markdown' : '导出 Markdown'}</button>
          <button type="button" disabled={!selected.length} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs text-white disabled:opacity-40"
            onClick={() => {
              onInsert(selected.map(item => item.text).join('\n\n---\n\n'));
              onClose();
            }}>{isEn ? 'Insert in draft' : '插入输入框'}</button>
        </div>
      </div>
    </dialog>
  );
}
