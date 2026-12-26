'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadTextFile, type Conversation } from './desktop-ai-workspace-utils';
import { formatSelection, indexThread } from './desktop-ai-thread-index';

type View = 'questions' | 'select' | 'code' | 'cards';
const chip = 'rounded-xl px-3 py-2 text-xs transition hover:bg-white/10 disabled:opacity-40';
const primary = chip + ' bg-indigo-500 text-white hover:bg-indigo-400';

export default function ThreadTools({ chat, isEn, onClose, onInsert, onJump }: {
  chat: Conversation; isEn: boolean; onClose: () => void; onInsert: (text: string) => void; onJump: (id: string) => void;
}) {
  const t = (zh: string, en: string) => isEn ? en : zh;
  const modal = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<View>('questions');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const [notice, setNotice] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [deck, setDeck] = useState<number[]>([]);
  const [retry, setRetry] = useState<number[]>([]);
  const [total, setTotal] = useState(0);
  const { cards, code } = useMemo(() => indexThread(chat.messages), [chat.messages]);
  const text = useMemo(() => formatSelection(chat.messages, selected, isEn), [chat.messages, selected, isEn]);
  const card = cards[deck[0]];
  const q = query.toLowerCase().trim();
  const rows = chat.messages.filter(m => !m.isContextDivider && m.content.trim() && (view !== 'questions' || m.role === 'user') && m.content.toLowerCase().includes(q));
  const snippets = code.filter(c => (c.language + ' ' + c.body).toLowerCase().includes(q));
  const views: [View, string][] = [['questions', t('问题目录', 'Questions')], ['select', t('多选整理', 'Select')], ['code', t('代码', 'Code') + ' · ' + code.length], ['cards', t('抽卡复习', 'Flashcards') + ' · ' + cards.length]];
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function start(indices: number[]) {
    const shuffled = [...indices];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setTotal(shuffled.length); setDeck(shuffled); setRetry([]); setRevealed(false);
  }
  function jump(id: string) { onClose(); onJump(id); }
  function toggle(ids: string[]) {
    const next = new Set(selected);
    const remove = ids.every(id => next.has(id));
    for (const id of ids) { if (remove) next.delete(id); else next.add(id); }
    setSelected(next); setNotice('');
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice(t('已复制', 'Copied')); }
    catch { setNotice(t('复制失败，请手动选择文本', 'Could not copy. Select the text manually.')); }
  }
  return (
    <dialog ref={modal} aria-label={t('对话工具', 'Thread tools')} onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 m-auto w-[min(94vw,680px)] overflow-hidden rounded-3xl border border-white/15 bg-[#18191f] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/60">
      <div className="flex h-[min(78dvh,650px)] flex-col p-4 sm:p-5">
        <header className="flex items-center gap-3"><strong className="min-w-0 flex-1 truncate">{chat.title}</strong>
          <span role="status" className="text-xs text-emerald-300">{notice}</span>
          <button type="button" className={chip} aria-label={t('关闭', 'Close')} onClick={onClose}>✕</button>
        </header>
        <nav className="my-3 flex flex-wrap gap-1">
          {views.map(([id, label]) => <button type="button" key={id} aria-pressed={view === id}
            className={chip + (view === id ? ' bg-white/15 text-white' : ' text-zinc-400')}
            onClick={() => { setView(id); setQuery(''); setNotice(''); if (id === 'cards' && !total) start(cards.map((_,i) => i)); }}>{label}</button>)}
        </nav>
        {view !== 'cards' && <input className="mb-3 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-indigo-400"
          placeholder={view === 'code' ? t('按语言或代码查找', 'Language or code') : t('输入关键词', 'Filter by keyword')}
          value={query} onChange={e => setQuery(e.target.value)} />}
        <div key={view} className="min-h-0 flex-1 space-y-2 overflow-y-auto text-sm">
          {view === 'cards' ? (card ? <>
            <p className="mb-3 text-xs text-zinc-400">{total - deck.length + 1} / {total} · {t('使用本轮对话原文，答案未经核实', 'Original chat text, answers unverified')}</p>
            <p className="whitespace-pre-wrap break-words rounded-2xl bg-indigo-500/15 p-4 leading-6">{card.question.content}</p>
            {revealed && <p className="whitespace-pre-wrap break-words rounded-2xl bg-white/5 p-4 leading-6">{card.answer.content}</p>}
          </> : <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
            <strong>{total ? t('已掌握', 'Recalled') + ' ' + (total - retry.length) + ' / ' + total : t('有完整的文字问答后，就能抽卡复习', 'Complete a text exchange to review it here.')}</strong>
            {!!retry.length && <button className={primary} onClick={() => start(retry)}>{t('只重练没想起的', 'Review missed cards')} · {retry.length}</button>}
            {!!total && <button className={chip} onClick={() => start(cards.map((_, i) => i))}>{t('全部重新洗牌', 'Shuffle all')}</button>}
          </div>) : view === 'code' ? <>
            {!snippets.length && t('没有匹配的代码块', 'No matching code blocks')}
            {snippets.map((c, i) => <section key={c.id} className="rounded-2xl bg-black/25 p-3">
              <div className="flex flex-wrap items-center"><strong className="mr-auto text-xs text-indigo-300">{c.language}</strong>
                <button className={chip} onClick={() => jump(c.messageId)}>{t('原文', 'Locate')}</button>
                <button className={chip} onClick={() => void copy(c.body)}>{t('复制', 'Copy')}</button>
                <button className={chip} onClick={() => downloadTextFile('snippet-' + (i + 1) + '.txt', c.body, 'text/plain;charset=utf-8')}>{t('保存文本', 'Save text')}</button>
              </div>
              <pre className="max-h-60 overflow-auto p-2 text-xs">{c.body}</pre>
            </section>)}
          </> : <>
            {!rows.length && t('没有匹配的文字消息', 'No matching messages')}
            {rows.map((m,i) => <button type="button" key={m.id} onClick={() => view === 'select' ? toggle([m.id]) : jump(m.id)}
              className={'flex w-full items-start gap-3 rounded-xl p-3 text-left hover:bg-white/10 ' + (view === 'select' && selected.has(m.id) ? 'bg-indigo-500/20' : 'bg-white/5')}>
              <span className="shrink-0 text-xs text-indigo-300">{view === 'select' ? (selected.has(m.id) ? '☑ ' : '☐ ') + (m.role === 'user' ? t('我', 'You') : 'AI') : String(i+1).padStart(2,'0')}</span>
              <span className="line-clamp-3 break-words">{m.content}</span>
            </button>)}
          </>}
        </div>
        {view === 'select' && <footer className="mt-3 flex flex-wrap items-center gap-1 text-xs">
          <span className="mr-auto">{t('已选', 'Selected')} {selected.size}</span>
          <button className={chip} onClick={() => toggle(rows.map(m => m.id))}>{t('全选 / 取消', 'Toggle all')}</button>
          <button disabled={!text} className={chip} onClick={() => void copy(text)}>{t('复制', 'Copy')}</button>
          <button disabled={!text} className={chip} onClick={() => downloadTextFile('selection.md', text)}>{t('导出 MD', 'Export MD')}</button>
          <button disabled={!text} className={primary} onClick={() => { onClose(); onInsert(text.split('\n').map(l => '> ' + l).join('\n')); }}>{t('引用到输入框', 'Quote')}</button>
        </footer>}
        {view === 'cards' && card && <footer className="mt-3 flex justify-center gap-2">
          {!revealed ? <button className={primary} onClick={() => setRevealed(true)}>{t('翻开回答', 'Reveal answer')}</button> :
            [false,true].map(ok => <button key={String(ok)} className={ok ? primary : chip} onClick={() => {
              if (!ok) setRetry([...retry, deck[0]]);
              setDeck(deck.slice(1)); setRevealed(false);
              modal.current?.querySelector('div.overflow-y-auto')?.scrollTo(0,0);
            }}>{ok ? t('想起来了', 'Got it') : t('再练一次', 'Again')}</button>)}
        </footer>}
      </div>
    </dialog>
  );
}
