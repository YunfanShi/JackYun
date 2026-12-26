'use client';

import { useEffect, useRef, useState } from 'react';
import { makeId } from './desktop-ai-workspace-utils';
import { workspaceStorage } from '@/lib/sync/repository';

type Prompt = { id: string; title: string; body: string };
type Props = { isEn: boolean; onInsert: (text: string) => void; onClose: () => void };
const key = 'jackyun-ai-quick-prompts-v1';
const variable = /\{\{([^{}\r\n]+)\}\}/g;

function examples(en: boolean): Prompt[] {
  const rows = en ? [
    ['One hint at a time', 'I am practising {{topic}}. Ask for the problem and my first attempt. Identify my first mistake and whether it concerns a concept, relationship or calculation. Give one small hint, then wait. Do not reveal the answer.'],
    ['The debugging lab', 'Help debug my {{language}} code. Expected behaviour: {{expected result}}. Actual behaviour: {{observed result}}. Ask for a minimal example if needed. Rank two likely causes and suggest one test that distinguishes them.'],
    ['Switch sides', 'Debate me on “{{motion}}”. I defend {{my position}}. Open with one strong objection. Wait for my rebuttal, then swap sides and point out the strongest argument we each missed.'],
    ['Mock interview', 'Interview me for {{role}}. Focus on {{skill}}. Ask one realistic question at a time, follow up on my reasoning, then after three rounds give specific feedback using my answers.'],
    ['A mystery in five clues', 'Create a fictional mystery set in {{setting}}. Decide the solution in advance. Reveal one clue per turn and let me investigate before continuing. After five clues ask for my deduction.'],
    ['IELTS speaking partner', 'Run IELTS Speaking Part 3 on {{topic}} in English. Ask one question at a time and adapt to my answers. After three answers, quote my two most important language mistakes and ask me to rephrase them.'],
    ['The 30-second pitch', 'Pitch {{idea}} to {{audience}} in 30 seconds. Start with a concrete problem, use one surprising comparison, and finish with a question. Do not invent figures.'],
  ] : [
    ['只给一个提示', '我在练习「{{知识点}}」。先让我发题目和首次独立作答，判断第一处卡点属于知识、关系建立还是计算。每次只给一个最小提示，然后等我继续，先别公布答案。'],
    ['调试实验室', '请帮我排查 {{编程语言}} 程序。预期是「{{预期行为}}」，实际是「{{实际现象}}」。缺少信息就先问我要最小复现。列出两个最可能的原因，设计一次能区分它们的测试。'],
    ['交换立场辩论', '围绕「{{辩题}}」和我辩论。我的立场是「{{我的立场}}」。先用一条有力的反驳开场，等我回应。之后我们交换立场，看看双方各自漏掉了什么论据。'],
    ['模拟面试官', '请担任「{{目标岗位}}」的面试官，重点考查「{{能力}}」。每次只问一个真实工作场景中的问题，根据我的回答继续追问。三轮之后引用我的原话给出具体反馈。'],
    ['五条线索破案', '在「{{故事地点}}」设计一桩虚构推理谜案。先确定唯一真相并保密，每轮给出一条线索，等我调查再继续。五条线索后让我推理真相。'],
    ['雅思口语陪练', '围绕「{{话题}}」用英语进行 IELTS Speaking Part 3。一次只问一个问题，根据我的回答追问。三轮后引用我的原话，指出两个最关键的表达问题，让我重新组织答案。'],
    ['30 秒说服挑战', '用 30 秒向「{{听众}}」介绍「{{想法}}」。从一个具体困扰讲起，用一个出人意料的类比解释，最后抛一个问题。不要编造数据。'],
  ];
  return rows.map(([title, body], i) => ({ id: 'example-' + i, title, body }));
}

function readPrompts(): Prompt[] {
  const data = JSON.parse(workspaceStorage.getItem(key) || '[]');
  if (!Array.isArray(data)) throw new Error('Invalid prompt list');
  return data.filter(p => typeof p?.id === 'string' && typeof p.title === 'string' && typeof p.body === 'string');
}

const field = 'w-full rounded-xl border border-[var(--card-border)] bg-[var(--foreground)]/[0.035] px-3 py-2 text-sm font-normal outline-none focus:border-sky-500';
const quiet = 'rounded-lg px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--foreground)]/[0.07] disabled:opacity-40';
const primary = 'rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40';

export default function DesktopAiQuickPrompts({ isEn: en, onInsert, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState<Prompt[]>([]);
  const [selected, setSelected] = useState('example-0');
  const [draft, setDraft] = useState<Prompt | null>(null);
  const [values, setValues] = useState(new Map<string, string>());
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(false);
  const builtins = examples(en);
  const custom = saved.find(p => p.id === selected);
  const current = custom ?? builtins.find(p => p.id === selected) ?? builtins[0];
  const body = draft?.body ?? current.body;
  const fields = [...new Set(Array.from(body.matchAll(variable), match => match[1].trim()).filter(Boolean))];
  const preview = body.replace(variable, (original, name: string) => values.get(name.trim())?.trim() || original);
  const ready = fields.every(name => values.get(name)?.trim());
  const heading = en ? 'Quick prompts' : '快捷模板';
  const cancel = en ? 'Cancel' : '取消';

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    try { setSaved(readPrompts()); } catch { setError(true); }
    return () => modal.close();
  }, []);

  function select(id: string) {
    setSelected(id);
    setValues(new Map());
    setDeleting(false);
    setDraft(null);
  }

  function persist(item: Prompt, remove = false) {
    try {
      const latest = readPrompts().filter(p => p.id !== item.id);
      const next = remove ? latest : [item, ...latest];
      workspaceStorage.setItem(key, JSON.stringify(next));
      setSaved(next);
      select(remove ? 'example-0' : item.id);
      setQuery('');
      setError(false);
    } catch { setError(true); }
  }

  function list(items: Prompt[], label: string) {
    const filtered = items.filter(item => (item.title + ' ' + item.body).toLowerCase().includes(query.trim().toLowerCase()));
    if (!filtered.length) return null;
    return <div>
      <h3 className="mb-1 mt-3 px-2 text-xs font-medium text-[var(--muted-foreground)]">{label}</h3>
      {filtered.map(item => <button key={item.id} type="button" disabled={Boolean(draft)} aria-pressed={current.id === item.id}
        className="block w-full truncate rounded-lg px-2.5 py-2 text-left text-sm hover:bg-[var(--foreground)]/[0.06] aria-pressed:bg-sky-500/15 aria-pressed:font-semibold disabled:opacity-50"
        onClick={() => select(item.id)}>{item.title}</button>)}
    </div>;
  }

  const mine = list(saved, en ? 'Mine' : '我的模板');
  const ideas = list(builtins, en ? 'Try these' : '灵感库');
  return (
    <dialog ref={dialog} aria-label={heading} onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto w-[min(780px,94vw)] rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-0 text-[var(--foreground)] shadow-2xl backdrop:bg-black/45 backdrop:backdrop-blur-sm">
      <header className="flex items-center justify-between border-b border-[var(--card-border)] px-5 py-3">
        <h2 className="font-semibold">{heading}</h2>
        <button type="button" className={quiet} onClick={onClose} aria-label={en ? 'Close' : '关闭'}>✕</button>
      </header>
      <div className="grid h-[min(540px,75dvh)] min-h-0 grid-rows-[28%_1fr] sm:grid-cols-[210px_1fr] sm:grid-rows-1">
        <aside className="min-h-0 overflow-y-auto border-b border-[var(--card-border)] p-3 sm:border-r sm:border-b-0">
          <button type="button" className={quiet + ' mb-1 w-full text-left text-sky-500'} disabled={Boolean(draft)}
            onClick={() => { setDeleting(false); setDraft({ id: '', title: '', body: '' }); }}>
            ＋ {en ? 'New template' : '新建模板'}
          </button>
          <input type="search" className={field} placeholder={en ? 'Search prompts' : '搜索模板'} value={query} onChange={e => setQuery(e.target.value)} />
          {mine}{ideas}
          {!mine && !ideas && <p className="p-3 text-xs">{en ? 'No matches' : '没有匹配的模板'}</p>}
        </aside>
        <section className="flex min-h-0 min-w-0 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            {error && <p role="alert" className="text-xs text-red-500">{en ? 'Could not read or save templates. Check storage and retry.' : '无法读写模板，请检查存储后重试。'}</p>}
            {draft ? <>
              <label className="block space-y-1 text-sm font-medium"><span>{en ? 'Name' : '模板名称'}</span>
                <input autoFocus className={field} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
              <label className="block space-y-1 text-sm font-medium"><span>{en ? 'Template' : '模板内容'}</span>
                <textarea className={field} rows={6} value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })}
                  placeholder={en ? 'Explain {{topic}} to {{audience}}.' : '请用{{听众}}能听懂的话解释{{概念}}。'} /></label>
              <p className="text-xs text-[var(--muted-foreground)]">{en ? 'Use {{name}} for a field. Repeated names share one value.' : '用 {{名称}} 插入填空，同名变量只需填一次。'}</p>
              {fields.length > 0 && <div className="flex flex-wrap gap-2">{fields.map(name =>
                <span key={name} className="max-w-full truncate rounded-md bg-sky-500/10 px-2 py-1 text-xs">{name}</span>)}</div>}
            </> : <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 break-words text-lg font-semibold">{current.title}</h3>
                <div>
                  <button type="button" className={quiet} onClick={() => { setDeleting(false); setDraft(custom ?? { ...current, id: '' }); }}>
                    {custom ? (en ? 'Edit' : '编辑') : (en ? 'Customize a copy' : '复制并修改')}
                  </button>
                  {custom && <button type="button" className={quiet + ' text-red-500'} onClick={() => setDeleting(true)}>{en ? 'Delete' : '删除'}</button>}
                </div>
              </div>
              {deleting && custom && <div className="flex flex-wrap items-center justify-between rounded-xl bg-red-500/10 p-2 text-xs">
                <span>{en ? 'Delete this template?' : '确定删除这个模板？'}</span>
                <div><button type="button" className={quiet} onClick={() => setDeleting(false)}>{cancel}</button>
                  <button type="button" className={quiet + ' text-red-500'} onClick={() => persist(custom, true)}>{en ? 'Delete' : '确认删除'}</button></div>
              </div>}
              {fields.map(name => <label key={name} className="block space-y-1 text-sm font-medium">
                <span className="break-words">{name}</span>
                <textarea rows={1} className={field} value={values.get(name) ?? ''} placeholder={en ? 'Enter a value' : '填写内容'}
                  onChange={e => setValues(new Map(values).set(name, e.target.value))} />
              </label>)}
              <div className="space-y-2">
                <h4 className="text-xs font-medium text-[var(--muted-foreground)]">{en ? 'Preview' : '预览'}</h4>
                <p className="rounded-xl bg-[var(--foreground)]/[0.045] p-3 text-sm leading-relaxed whitespace-pre-wrap break-words">{preview}</p>
              </div>
            </>}
          </div>
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--card-border)] px-5 py-3">
            {draft ? <>
              <button type="button" className={quiet} onClick={() => setDraft(null)}>{cancel}</button>
              <button type="button" className={primary} disabled={!draft.title.trim() || !draft.body.trim()}
                onClick={() => persist({ id: draft.id || makeId(), title: draft.title.trim(), body: draft.body.trim() })}>
                {en ? 'Save template' : '保存模板'}
              </button>
            </> : <>
              <span className="mr-auto text-xs text-[var(--muted-foreground)]">{en ? 'Review before sending' : '填入后可继续修改，不会自动发送'}</span>
              <button type="button" className={primary} disabled={!ready || deleting} onClick={() => { onInsert(preview); onClose(); }}>
                {en ? 'Insert prompt' : '填入输入框'}
              </button>
            </>}
          </footer>
        </section>
      </div>
    </dialog>
  );
}
