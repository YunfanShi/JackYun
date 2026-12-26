'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Conversation } from './desktop-ai-workspace-utils';

type Role = 'user' | 'assistant' | 'title';
type Hit = Pick<Conversation, 'id' | 'title' | 'archived' | 'updatedAt'> & {
  role: Role; messageId: string | null; snippet: string;
};
interface Props {
  open: boolean;
  isEn: boolean;
  conversations: Conversation[];
  onJump: (target: Conversation, messageId: string | null) => void;
  onClose: () => void;
}

async function request<T>(body: object, signal: AbortSignal): Promise<T> {
  const response = await fetch('/__desktop/v1/ai-chats', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('History unavailable');
  return (await response.json()).result;
}

function localHits(chats: Conversation[], q: string, role: string) {
  const results: Hit[] = [];
  for (const { id, title, archived, updatedAt, messages } of [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const meta = { id, title, archived, updatedAt };
    if (!role && title.toLowerCase().includes(q)) {
      results.push({ ...meta, role: 'title', messageId: null, snippet: '' });
    }
    if (!q) continue;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.isContextDivider || (role && role !== m.role)) continue;
      const index = m.content.toLowerCase().indexOf(q);
      if (index < 0) continue;
      results.push({ ...meta, role: m.role, messageId: m.id, snippet: m.content.slice(Math.max(0, index - 36), index + q.length + 76) });
    }
  }
  return results;
}

function highlight(text: string, q: string) {
  const index = text.toLowerCase().indexOf(q);
  if (!q || index < 0) return text;
  return <>{text.slice(0, index)}<mark className="rounded bg-amber-400/35 text-inherit">{text.slice(index, index + q.length)}</mark>{text.slice(index + q.length)}</>;
}

function revealMessage(id: string, tries = 12) {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`[data-history-message="${CSS.escape(id)}"]`);
    if (!el) {
      if (tries > 0) revealMessage(id, tries - 1);
      return;
    }
    el.scrollIntoView({ block: el.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' });
    el.animate?.([{ backgroundColor: 'rgba(99,102,241,.22)' }, { backgroundColor: 'transparent' }], 1800);
  });
}

export default function HistorySearch(props: Props) {
  return props.open ? <SearchDialog {...props} /> : null;
}

function SearchDialog({ isEn, conversations, onJump, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opening = useRef<AbortController | null>(null);
  const listId = useId();
  const [text, setText] = useState('');
  const q = text.trim().toLowerCase();
  const [filter, setFilter] = useState('');
  const role = q ? filter : '';
  const [index, setIndex] = useState(0);
  const [limit, setLimit] = useState(40);
  const [offset, setOffset] = useState(0);
  const [older, setOlder] = useState<Hit[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const loadedIds = JSON.stringify(conversations.map(c => c.id));
  const local = useMemo(() => localHits(conversations, q, role), [conversations, q, role]);
  const hits = [...local, ...older].slice(0, limit);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => {
      opening.current?.abort();
      modal.close();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await request<{ hits: Hit[]; hasMore: boolean }>({
          action: 'search-history', query: q, role, excludeIds: JSON.parse(loadedIds), offset,
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (!Array.isArray(result?.hits)) throw new Error('History unavailable');
        setOlder(prev => offset ? [...prev, ...result.hits] : result.hits);
        setMore(result.hasMore);
        setOffline(false);
      } catch {
        if (!controller.signal.aborted) { setOffline(true); setMore(false); }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [q, role, loadedIds, offset]);

  function change(value: string, nextFilter: string) {
    setText(value);
    setFilter(nextFilter);
    if (value.trim().toLowerCase() === q && (value.trim() ? nextFilter : '') === role) return;
    setOlder([]); setMore(false); setBusy(true); setFailed(false);
    setIndex(0); setLimit(40); setOffset(0);
    dialog.current?.querySelector('[role=listbox]')?.scrollTo(0, 0);
  }

  function loadMore() {
    setLimit(limit + 40);
    if (more && limit + 40 > local.length + older.length) {
      setBusy(true);
      setOffset(older.length);
    }
    input.current?.focus();
  }

  async function jump(hit: Hit) {
    if (opening.current) return;
    const controller = new AbortController();
    opening.current = controller;
    setLoadingChat(true);
    try {
      const target = conversations.find(c => c.id === hit.id) ??
        (await request<{ conversation: Conversation | null }>({ action: 'get-conversation', id: hit.id }, controller.signal)).conversation;
      if (controller.signal.aborted) return;
      if (!target || (hit.messageId && !target.messages.some(m => m.id === hit.messageId))) throw new Error('Missing history');
      onJump(target, hit.messageId);
      onClose();
      if (hit.messageId) revealMessage(hit.messageId);
    } catch {
      if (!controller.signal.aborted) { setFailed(true); setLoadingChat(false); opening.current = null; }
    }
  }

  const labels = { title: isEn ? 'Chat' : '对话', user: isEn ? 'You' : '我', assistant: 'AI' };
  const canLoad = !busy && (more || local.length + older.length > limit);
  const heading = isEn ? 'Search all chats' : '搜索全部对话';
  return (
    <dialog ref={dialog} aria-label={heading}
      className="fixed inset-0 m-auto w-[min(600px,94vw)] rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-0 text-[var(--foreground)] shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => e.stopPropagation()}>
      <div className="flex max-h-[80dvh] flex-col">
        <div className="flex items-center gap-3 px-4 py-3">
          <span aria-hidden className="material-icons-round text-xl opacity-55">search</span>
          <input ref={input} role="combobox" aria-label={heading} aria-expanded aria-controls={listId}
            aria-activedescendant={hits[index] ? listId + '-' + index : undefined}
            value={text} maxLength={160} placeholder={isEn ? 'Search titles and messages…' : '搜索对话标题和消息正文…'}
            className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none"
            onChange={e => change(e.target.value, filter)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter' && hits[index]) { e.preventDefault(); void jump(hits[index]); }
              if (!hits.length || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
              e.preventDefault();
              const next = index + (e.key === 'ArrowDown' ? 1 : -1);
              if (next === hits.length && canLoad) { loadMore(); return; }
              const pos = (next + hits.length) % hits.length;
              setIndex(pos);
              document.getElementById(listId + '-' + pos)?.scrollIntoView({ block: 'nearest' });
            }} />
          <button type="button" onClick={onClose} aria-label={isEn ? 'Close' : '关闭'} className="rounded-md border border-[var(--card-border)] px-2 py-1 text-xs opacity-65 hover:opacity-100">Esc</button>
        </div>
        <div className="flex gap-1 border-b border-[var(--card-border)] px-3 pb-2 text-xs">
          {q ? (['', 'user', 'assistant'] as const).map(r => (
            <button key={r} type="button" aria-pressed={role === r}
              className={`rounded-full px-3 py-1.5 ${role === r ? 'bg-indigo-500/15 font-semibold' : 'opacity-65 hover:opacity-100'}`}
              onClick={() => { change(text, r); input.current?.focus(); }}>
              {r ? labels[r] : isEn ? 'All' : '全部'}
            </button>
          )) : <span className="px-2 opacity-60">{isEn ? 'Recent chats' : '最近对话'}</span>}
        </div>
        <div className="h-[min(420px,54dvh)] overflow-y-auto overscroll-contain p-2" role="listbox" id={listId} aria-label={heading}>
          {hits.map((hit, i) => (
            <button type="button" role="option" key={JSON.stringify([hit.id, hit.messageId])} tabIndex={-1} id={listId + '-' + i}
              aria-selected={index === i} onMouseMove={() => setIndex(i)} onClick={() => void jump(hit)}
              className={`block w-full rounded-xl px-3 py-2.5 text-left ${index === i ? 'bg-indigo-500/10' : 'hover:bg-[var(--foreground)]/5'}`}>
              <span className="flex items-center gap-2">
                <span className="w-8 shrink-0 text-xs opacity-65">{labels[hit.role]}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{highlight(hit.title, q)}</span>
                {hit.archived && <span className="text-xs opacity-60">{isEn ? 'Archived' : '已归档'}</span>}
                <span className="text-[11px] tabular-nums opacity-50">{hit.updatedAt?.slice(0, 10)}</span>
              </span>
              {hit.snippet && <span className="ml-10 mt-1 line-clamp-2 break-all text-xs leading-5 opacity-80">{highlight(hit.snippet, q)}</span>}
            </button>
          ))}
          {!hits.length && !busy && <p className="py-12 text-center text-sm opacity-60">{isEn ? 'No matching chats' : '没有找到匹配的对话'}</p>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--card-border)] px-4 py-3 text-xs">
          <span role="status" className="opacity-65">
            {failed ? (isEn ? 'Unable to open message' : '无法打开这条记录') :
              loadingChat ? (isEn ? 'Opening…' : '正在打开…') :
              busy ? (isEn ? 'Searching…' : '搜索中…') :
              offline ? (isEn ? 'Searching loaded chats only' : '仅搜索已加载的对话') :
              isEn ? '↑ ↓ Navigate · Enter to open' : '↑ ↓ 选择 · 回车打开'}
          </span>
          {canLoad && <button type="button" onClick={loadMore} className="rounded-lg px-2 py-1 hover:bg-indigo-500/10">{isEn ? 'Load more' : '加载更多'}</button>}
        </div>
      </div>
    </dialog>
  );
}
