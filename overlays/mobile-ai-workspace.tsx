'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import DesktopMarkdownRenderer from './desktop-markdown-renderer';
import { readAiStream } from './desktop-ai-stream';
import { readMacModels, mobileStudyMessages, mobileMessageText, validMobileImageUrl, classifyMobileFile, MOBILE_AI_LIMITS, type MobileAiModel, type MobileAttachment, type MobileTextAttachment, type MobileImageAttachment } from './mobile-ai-models';

type Message = {
  id: string; role: 'user' | 'assistant'; content: string; createdAt: string;
  attachments?: MobileTextAttachment[]; images?: MobileImageAttachment[];
  modelName?: string; status?: string; errorMessage?: string; failed?: boolean; isContextDivider?: boolean;
};
type Chat = { id: string; title: string; modelKey?: string; messages: Message[]; updatedAt?: string; archived?: boolean; pinned?: boolean };
type Note = { filename: string; content: string; updatedAt: string; revision?: string };
type NoteHeader = { filename: string; title: string; updatedAt: string };
type SaveEntry = { chatId: string; message: Message };
type PreparedSend = { chat: Chat; user: Message; assistant: Message; model: MobileAiModel; newChat: boolean };
type Props = {
  active: boolean; online: boolean; prompt: { text: string; key: number } | null;
  notify: (message: string) => void; openFull: (id?: string) => void;
};
const primary = 'min-h-11 rounded-xl bg-blue-500 px-3 py-2 text-sm font-semibold text-white disabled:opacity-35';
const subtle = 'min-h-11 rounded-xl bg-white/10 px-3 py-2 text-sm text-white/85 disabled:opacity-35';
const inputClass = 'min-h-11 min-w-0 rounded-xl border border-white/10 bg-[#121218] px-3 py-2 text-sm text-white outline-none focus:border-blue-400';

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller=new AbortController();
  window.setTimeout(()=>controller.abort(),ms);
  return controller.signal;
}

function id(prefix: string) {
  // LAN HTTP WebViews do not always expose crypto.randomUUID (secure-context only).
  const bytes = new Uint32Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return prefix + '-' + [...bytes].map(v => v.toString(16).padStart(8, '0')).join('');
}

async function api<T>(path: string, data?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/__desktop/v1/' + path, data === undefined
    ? { cache: 'no-store', signal }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) {
    const err = new Error(typeof json.error === 'string' ? json.error : json.error?.message || `HTTP ${res.status}`);
    Object.assign(err, { status: res.status, payload: json });
    throw err;
  }
  return json.result as T;
}

function encodeFile(file: Blob): Promise<string> {
  return new Promise((resolve,reject) => {
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result || ''));
    reader.onerror=()=>reject(new Error('无法读取附件'));
    reader.readAsDataURL(file);
  });
}

type VoiceBridge = {startAiVoiceInput?:()=>void};
function voiceBridge(): VoiceBridge | undefined {
  return (window as unknown as {JackYunAndroid?:VoiceBridge}).JackYunAndroid;
}

const STUDY_SYSTEM = '你是 JackYun 学习助手。帮助学生培养独立解题能力：在学生独立尝试前不要主动提供答案或完整思路；卡住时先检查现有分析，一次给一个最小提示；明确要求完整讲解才提供完整解答。批改先判断对错，再指出第一处关键错误。对于限时模拟，不在考试过程中提示。回答清晰，公式使用标准 LaTeX。';

export default function MobileAiWorkspace({ active, online, prompt, notify, openFull }: Props) {
  const [models,setModels] = useState<MobileAiModel[]>([]);
  const [selected,setSelected] = useState('');
  const [modelLoading,setModelLoading] = useState(false);
  const [modelError,setModelError] = useState('');
  const [chat,setChat] = useState<Chat | null>(null);
  const [chats,setChats] = useState<Chat[]>([]);
  const [historyOpen,setHistoryOpen] = useState(false);
  const [search,setSearch] = useState('');
  const [historyError,setHistoryError] = useState('');
  const [historyBusy,setHistoryBusy] = useState(false);
  const [draft,setDraft] = useState('');
  const [attachments,setAttachments] = useState<MobileAttachment[]>([]);
  const [fileBusy,setFileBusy] = useState(false);
  const [fileError,setFileError] = useState('');
  const [voiceAvailable,setVoiceAvailable] = useState(false);
  const [voiceBusy,setVoiceBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement|null>(null);
  const cameraInput = useRef<HTMLInputElement|null>(null);
  const picking = useRef(false);
  const voicePending = useRef(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [pending,setPending] = useState<SaveEntry[]>([]);
  const [prepared,setPrepared] = useState<PreparedSend | null>(null);
  const [saving,setSaving] = useState(false);
  const [notesOpen,setNotesOpen] = useState(false);
  const [narrowPane,setNarrowPane] = useState<'chat'|'note'>('chat');
  const [notes,setNotes] = useState<NoteHeader[]>([]);
  const [note,setNote] = useState<Note | null>(null);
  const [noteDraft,setNoteDraft] = useState('');
  const [noteError,setNoteError] = useState('');
  const [noteBusy,setNoteBusy] = useState(false);
  const [newNoteTitle,setNewNoteTitle] = useState('');
  const [quote,setQuote] = useState<{ filename: string; content: string } | null>(null);
  const generation = useRef<AbortController | null>(null);
  const listSequence = useRef(0);
  const chatSequence = useRef(0);
  const modelSequence = useRef(0);
  const reachedInitial = useRef(false);
  const lastPrompt = useRef(0);
  const chatEnd = useRef<HTMLDivElement | null>(null);
  const shouldFollow = useRef(true);
  const noteDirty = Boolean(note && noteDraft !== note.content);
  const model = models.find(m => m.key === selected);
  const hasCurrentImages = attachments.some(a=>a.kind==='image');
  const hasQuestion = !!draft.trim() || attachments.length>0 || !!quote;
  const locked = busy || !!prepared || fileBusy || voiceBusy || historyBusy;
  const currentVision = model?.visionCapability==='yes';

  useEffect(()=>{
    setVoiceAvailable(typeof voiceBridge()?.startAiVoiceInput==='function');
    function voiceResult(e: Event) {
      if (!voicePending.current) return;
      voicePending.current=false; setVoiceBusy(false);
      const detail=(e as CustomEvent<{text?:string;error?:string}>).detail;
      if (typeof detail?.text==='string' && detail.text.trim()) {
        setDraft(cur=>(cur.trim()?cur+'\n':'')+detail.text!.trim().slice(0,8000));
      } else if (detail?.error) setFileError(detail.error);
    }
    window.addEventListener('jackyun-ai-voice-result',voiceResult);
    return ()=>window.removeEventListener('jackyun-ai-voice-result',voiceResult);
  },[]);

  function requestVoice() {
    if (locked || voicePending.current) return;
    const bridge=voiceBridge();
    if (!bridge?.startAiVoiceInput) {setFileError('请使用键盘的系统语音输入。');return;}
    setFileError(''); voicePending.current=true;setVoiceBusy(true);
    try { bridge.startAiVoiceInput(); }
    catch {voicePending.current=false;setVoiceBusy(false);setFileError('无法启动系统听写。');}
  }

  async function addFiles(list: FileList|null) {
    if (!list || !list.length || locked || picking.current) return;
    picking.current=true;setFileBusy(true);setFileError('');
    const next=[...attachments]; const errors:string[]=[];
    for (const file of Array.from(list)) {
      const name=file.name.slice(0,160);
      if (next.length>=MOBILE_AI_LIMITS.attachments) {errors.push('最多添加 4 个附件。');break;}
      try {
        const kind=classifyMobileFile(file);
        if (kind==='unsupported') throw new Error('不支持的文件格式');
        if (file.size===0) throw new Error('空文件');
        if (kind==='image') {
          if (!currentVision) throw new Error('当前模型的图像能力未确认');
          if (file.size>MOBILE_AI_LIMITS.imageBytes) throw new Error('图片最大 100 MB');
          const ext=file.name.split('.').pop()?.toLowerCase();
          const mime=file.type || (ext==='jpg'||ext==='jpeg'?'image/jpeg':'image/'+ext);
          const dataUrl=await encodeFile(new Blob([file],{type:mime}));
          if (!validMobileImageUrl(dataUrl)) throw new Error('不是受支持的图像');
          const used=next.reduce((sum,a)=>sum+(a.kind==='image'?a.dataUrl.length:0),0);
          if (used+dataUrl.length>MOBILE_AI_LIMITS.imageEncodedBytes) throw new Error('附件图片总大小超出限制');
          next.push({id:id('file'),kind:'image',name,size:file.size,dataUrl});
        } else {
          let content:string, truncated=false, originalChars:number|undefined;
          if (kind==='rich') {
            if (!online) throw new Error('复杂文档需要连接 Mac 提取文本');
            if (file.size>MOBILE_AI_LIMITS.fileBytes) throw new Error('文档最大 100 MB');
            const base64Content=(await encodeFile(file)).split(',')[1];
            const r=await api<{ok:boolean;text?:string;truncated?:boolean;originalChars?:number;error?:string}>('local-ai/parse-file',{filename:name,mimeType:file.type,base64Content,maxChars:MOBILE_AI_LIMITS.perFileTextChars},timeoutSignal(45000));
            if (!r.ok) throw new Error(r.error || 'Mac 无法解析文档');
            content=r.text || '';truncated=!!r.truncated;originalChars=r.originalChars;
          } else {
            if (file.size>MOBILE_AI_LIMITS.textFileBytes) throw new Error('文本文件最大 20 MB');
            content=await file.text();originalChars=content.length;
          }
          if (!content.trim()) throw new Error('没有可提取文字；扫描件需用支持图片的模型');
          if (content.length>MOBILE_AI_LIMITS.perFileTextChars) {truncated=true;originalChars=content.length;content=content.slice(0,MOBILE_AI_LIMITS.perFileTextChars);}
          next.push({id:id('file'),kind:'text',name,size:file.size,content,truncated,originalChars});
        }
      } catch (err) {errors.push(name+'：'+(err as Error).message);}
    }
    setAttachments(next);setFileError(errors.join('；'));picking.current=false;setFileBusy(false);
  }

  function discardDraft() {
    if (locked) return false;
    return !hasQuestion || window.confirm('确定放弃当前未发送的草稿和附件？');
  }
  function resetComposer() {
    setDraft('');setQuote(null);setAttachments([]);setFileError('');
  }

  const loadModels = useCallback(async () => {
    const seq = ++modelSequence.current;
    setModelLoading(true); setModelError('');
    try {
      const res = await fetch('/__desktop/v1/local-ai/discover', { cache: 'no-store', signal: timeoutSignal(10000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const result = readMacModels(await res.json());
      if (seq !== modelSequence.current) return;
      setModels(result);
      setSelected(cur => cur || result[0]?.key || '');
      if (!result.length) setModelError('Mac 未发现已启动的 LM Studio / Ollama 模型。');
    } catch (err) {
      if (seq !== modelSequence.current) return;
      setModels([]); setModelError('暂时无法获取 Mac 模型，请连接后重试。');
    } finally { if (seq === modelSequence.current) setModelLoading(false); }
  }, []);

  const loadChats = useCallback(async (query = '') => {
    const seq = ++listSequence.current;
    setHistoryBusy(true); setHistoryError('');
    try {
      const result = await api<{ conversations: Chat[] }>('ai-chats?includeMessages=0&q=' + encodeURIComponent(query), undefined, timeoutSignal(15000));
      if (seq === listSequence.current) setChats(result.conversations || []);
    } catch (err) { if (seq === listSequence.current) setHistoryError((err as Error).message); }
    finally { if (seq === listSequence.current) setHistoryBusy(false); }
  }, []);

  async function openChat(chatId: string) {
    if (generation.current || pending.length || prepared || !discardDraft()) return;
    const seq = ++chatSequence.current;
    setHistoryBusy(true); setHistoryError('');
    try {
      const result = await api<{ conversation: Chat | null }>('ai-chats', { action: 'get-conversation', id: chatId }, timeoutSignal(15000));
      if (!result.conversation) throw new Error('对话不存在或已删除。');
      if (seq !== chatSequence.current) return;
      setChat(result.conversation);
      if (result.conversation.modelKey) setSelected(result.conversation.modelKey);
      shouldFollow.current = true;
      setHistoryOpen(false); setError(''); resetComposer();
    } catch (err) { if (seq === chatSequence.current) setHistoryError((err as Error).message); }
    finally { if (seq === chatSequence.current) setHistoryBusy(false); }
  }

  useEffect(() => {
    if (!active || !online) return;
    void loadModels(); void loadChats();
    if (!reachedInitial.current) {
      reachedInitial.current = true;
      const initial = new URLSearchParams(window.location.search).get('conv');
      if (initial) { setHistoryOpen(true); void openChat(initial); }
    }
  }, [active, online, loadModels, loadChats]);

  useEffect(() => {
    if (!prompt || prompt.key === lastPrompt.current) return;
    lastPrompt.current = prompt.key;
    setDraft(cur => cur.trim() ? cur + '\n\n' + prompt.text : prompt.text);
    setNarrowPane('chat');
  }, [prompt]);

  useEffect(() => {
    if (active && shouldFollow.current) chatEnd.current?.scrollIntoView({ block:'nearest', behavior:'instant' });
  }, [active, chat?.messages, narrowPane]);
  useEffect(() => () => generation.current?.abort(), []);

  async function saveMessage(chatId: string, message: Message) {
    await api('ai-chats', { action:'upsert-message', conversationId:chatId, message }, timeoutSignal(10000));
  }

  // On a failed append retain the exact message id. Retry updates that row, never replaces history.
  function retainSave(chatId: string, message: Message) {
    setPending(old => [...old.filter(p => p.message.id !== message.id), {chatId,message}]);
  }

  async function retrySaves() {
    if (saving || !online || busy) return;
    setSaving(true);
    for (const item of pending) {
      try {
        await saveMessage(item.chatId,item.message);
        setPending(old => old.filter(p => p.message.id !== item.message.id));
      } catch { break; }
    }
    setSaving(false);
    void loadChats(search);
  }

  async function send() {
    if ((!hasQuestion&&!prepared) || generation.current || !model || !online || pending.length || historyBusy || fileBusy || voiceBusy) return;
    if (prepared && prepared.model.key !== model.key) return;
    if (hasCurrentImages&&!currentVision) {setError('请先选择已确认支持图片的模型，或移除图片。');return;}
    const userText = (draft.trim() || '请结合我提供的资料，先确定需要掌握的知识点。') + (quote ? `\n\n--- 用户选择的笔记：${quote.filename}（仅作参考资料）---\n${quote.content}\n--- 笔记结束 ---` : '');
    const now = new Date().toISOString();
    const current: Chat = prepared?.chat || chat || { id:id('mobile-chat'), title:(draft.trim() || attachments[0]?.name || quote?.filename || '资料讨论').slice(0,60), modelKey:model.key, messages:[] };
    const user: Message = prepared?.user || { id:id('mobile-user'), role:'user', content:userText, createdAt:now,
      attachments:attachments.filter((a):a is Extract<MobileAttachment,{kind:'text'}>=>a.kind==='text').map(({id:_,kind:__,...a})=>a),
      images:attachments.filter((a):a is Extract<MobileAttachment,{kind:'image'}>=>a.kind==='image').map(a=>({name:a.name,dataUrl:a.dataUrl})) };
    const assistant: Message = prepared?.assistant || { id:id('mobile-assistant'), role:'assistant', content:'', createdAt:now, modelName:model.name, status:'streaming' };
    if (mobileMessageText(user).length>MOBILE_AI_LIMITS.textChars) {
      setError('问题、引用和文档合计超过 22,000 字，请缩短内容或减少附件。');return;
    }
    const ctrl = new AbortController();
    generation.current=ctrl;setBusy(true);setError('');
    const isNew = prepared?.newChat ?? !chat;
    setPrepared({chat:current,user,assistant,model,newChat:isNew});
    let finalMessage: Message = assistant;
    let timer: number | undefined;
    let userSaved = false;
    let assistantShown = false;
    let lastCheckpoint = 0;
    let checkpoint = Promise.resolve();
    function setResponse(message: Message) {
      setChat(old => old && old.id === current.id ? { ...old, messages:old.messages.map(m => m.id === assistant.id ? message : m) } : old);
    }
    try {
      if (isNew) await api('ai-chats', { action:'create-conversation-if-missing', conversation:{id:current.id,title:current.title,modelKey:model.key,createdAt:now} }, timeoutSignal(10000));
      // Persist before generation. A failed save cannot silently become a disconnected conversation.
      await saveMessage(current.id,user); userSaved = true; setPrepared(null);
      if (ctrl.signal.aborted) throw new DOMException('Stopped','AbortError');
      const nextHistory = [...current.messages,user];
      shouldFollow.current = true;
      setChat({ ...current,messages:[...nextHistory,assistant] }); assistantShown=true;
      // Persist partial output occasionally as interrupted, so even a forced app exit keeps the reply.
      // A serialized write chain guarantees the final status can never be overwritten by a checkpoint.
      checkpoint = saveMessage(current.id,{...assistant,status:'interrupted'}).catch(()=>{});
      lastCheckpoint = Date.now();
      resetComposer();
      // Idle time rather than total duration: long responses may stream indefinitely.
      const armIdle = () => { window.clearTimeout(timer); timer=window.setTimeout(() => ctrl.abort(new Error('模型响应超过 120 秒')),120000); };
      armIdle();
      const res = await fetch('/__desktop/v1/local-ai/chat',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({model:model.key,stream:true,thinking_effort:'off',messages:[{role:'system',content:STUDY_SYSTEM}, ...mobileStudyMessages(nextHistory,currentVision)]}),
        signal:ctrl.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(typeof body.error === 'string' ? body.error : body.error?.message || `模型请求失败（HTTP ${res.status}）`);
      }
      await readAiStream(res, result => {
        finalMessage={...assistant,content:result.content};
        setResponse(finalMessage);
        if (Date.now()-lastCheckpoint>4000) {
          lastCheckpoint=Date.now();
          const snapshot={...finalMessage,status:'interrupted'};
          checkpoint=checkpoint.then(()=>saveMessage(current.id,snapshot)).catch(()=>{});
        }
      }, armIdle);
      finalMessage = {...finalMessage,status:'complete'};
      setResponse(finalMessage);
    } catch (err) {
      if (!userSaved) {
        // The prepared question stores the original message and conversation IDs for retry.
        // If the response to a committed write was lost, the next write simply reuses those IDs.
        setError('消息尚未确认保存，请点击重试同一消息：' + (err as Error).message);
      } else if (!assistantShown) {
        setChat({...current,messages:[...current.messages,user]});
        resetComposer();
        setError('已保存问题，生成已停止。');
      } else {
        const timedOut = ctrl.signal.reason instanceof Error && ctrl.signal.reason.message.includes('120 秒');
        const stopped = ctrl.signal.aborted && !timedOut;
        finalMessage = {...finalMessage,status:stopped?'stopped':'error',failed:!stopped,errorMessage:stopped?'已停止生成':timedOut?'模型响应超时':(err as Error).message};
        setResponse(finalMessage);
        if (!stopped) setError(finalMessage.errorMessage || '生成失败');
      }
    } finally {
      window.clearTimeout(timer);
      if (assistantShown) {
        try { await checkpoint; await saveMessage(current.id,finalMessage); }
        catch { retainSave(current.id,finalMessage); }
      }
      generation.current=null; setBusy(false);
      void loadChats(search);
    }
  }

  function newChat() {
    if (generation.current || pending.length || prepared || !discardDraft()) return;
    ++chatSequence.current;
    setChat(null);setError('');resetComposer();setHistoryOpen(false);setHistoryBusy(false);
    setSelected(cur=>models.some(m=>m.key===cur)?cur:models[0]?.key||'');
  }

  const loadNotes = useCallback(async () => {
    setNoteError('');
    try { const res=await api<{notes:NoteHeader[]}>('notes',undefined,timeoutSignal(15000));setNotes(res.notes||[]); }
    catch (err) {setNoteError((err as Error).message);}
  }, []);

  useEffect(() => { if (active && online && notesOpen) void loadNotes(); }, [active,online,notesOpen,loadNotes]);

  async function chooseNote(filename: string) {
    if (noteBusy || noteDirty && !window.confirm('当前笔记还未保存，确定放弃修改？')) return;
    setNoteBusy(true);setNoteError('');
    try {
      const res=await api<{note:Note}>('notes',{action:'read',filename},timeoutSignal(10000));
      setNote(res.note);setNoteDraft(res.note.content);
    } catch (err) { setNoteError((err as Error).message); }
    finally { setNoteBusy(false); }
  }
  function createNote() {
    if (!newNoteTitle.trim() || noteBusy || noteDirty && !window.confirm('当前笔记还未保存，确定放弃修改？')) return;
    const title = newNoteTitle.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,90);
    const filename = title + '-' + id('note').slice(-8) + '.md';
    setNote({filename,content:'',updatedAt:''});setNoteDraft('# '+title+'\n\n');setNewNoteTitle('');
    setNoteError('');
  }
  async function saveNote(asCopy=false) {
    if (!note || noteBusy || !online) return;
    setNoteBusy(true);setNoteError('');
    const filename=asCopy?note.filename.replace(/\.md$/i,'')+'-mobile-'+id('n').slice(-8)+'.md':note.filename;
    try {
      const result=await api<{note:Note}>('notes',{ action:'write',filename,content:noteDraft,expectedUpdatedAt:asCopy?'':note.updatedAt, ...(asCopy||note.revision!==undefined?{expectedRevision:asCopy?'':note.revision}:{}) },timeoutSignal(15000));
      setNote(result.note);setNoteDraft(result.note.content);notify('笔记已保存到 Mac');void loadNotes();
    } catch (err) {
      setNoteError((err as {status?:number}).status===409?'Mac 上的笔记已被修改。当前编辑未丢失；可保存为副本，或放弃编辑后重新读取。':(err as Error).message);
    } finally {setNoteBusy(false);}
  }
  function quoteNote() {
    if (!note || !noteDraft.trim()) return;
    if (prepared||busy) {notify('请先确认当前待发送消息，再引用笔记。');return;}
    setQuote({filename:note.filename,content:noteDraft.slice(0,12000)});
    setNarrowPane('chat');
  }
  function appendToNote(message: Message) {
    if (!note) { setNotesOpen(true);setNarrowPane('note');notify('请先选择或创建笔记，然后添加回复。');return; }
    setNoteDraft(cur=>cur+'\n\n'+message.content+'\n');setNotesOpen(true);setNarrowPane('note');notify('已添加到笔记草稿，保存后同步至 Mac。');
  }

  return (
    <section hidden={!active} className="relative pb-2">
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <select aria-label="Mac 本地模型" value={selected} onChange={e=>setSelected(e.target.value)} disabled={locked || modelLoading} className={inputClass+' flex-1'}>
          {!selected && <option value="">选择 Mac 本地模型</option>}
          {selected && !model && <option value={selected}>此前模型暂不可用，请重新选择</option>}
          {models.map(m=><option key={m.key} value={m.key}>{m.name} · {m.visionCapability==='yes'?'可识图':m.visionCapability==='no'?'文本':'图像未确认'}</option>)}
        </select>
        <button type="button" className={subtle} onClick={()=>void loadModels()} disabled={modelLoading||!online}>{modelLoading?'检测中':'刷新'}</button>
        <button type="button" className={subtle} aria-expanded={historyOpen} onClick={()=>{setHistoryOpen(v=>!v);if(!historyOpen)void loadChats(search);}}>历史</button>
        <button type="button" className={subtle} aria-pressed={notesOpen} onClick={()=>{setNotesOpen(v=>!v);setNarrowPane(notesOpen?'chat':'note');}}>笔记</button>
        <button type="button" className={subtle} disabled={locked||pending.length>0} onClick={()=>{if(discardDraft())openFull(chat?.id);}}>完整 AI</button>
      </div>
      {modelError && <p role="status" className="mb-2 text-xs text-amber-200">{modelError}</p>}
      {!online && <p className="mb-2 text-sm text-amber-200">Mac 未连接，输入草稿仍保留。</p>}
      {pending.length>0 && <div role="alert" className="mb-3 rounded-xl bg-amber-500/15 p-3 text-sm text-amber-100">有 {pending.length} 条消息尚未保存到 Mac。<button type="button" className={subtle+' ml-2'} disabled={saving||busy||!online} onClick={()=>void retrySaves()}>重试保存</button></div>}
      {historyOpen && <div className="mb-3 rounded-2xl border border-white/10 bg-[#131319] p-3">
        <div className="flex flex-wrap gap-2">
          <form className="flex min-w-0 flex-1 gap-2" onSubmit={e=>{e.preventDefault();void loadChats(search);}}>
            <input className={inputClass+' flex-1'} value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索 Mac 对话" aria-label="搜索对话" />
            <button type="submit" className={subtle}>搜索</button>
          </form>
          <button type="button" className={primary} disabled={busy||!!prepared||pending.length>0} onClick={newChat}>新对话</button>
        </div>
        <div className="mt-2 max-h-52 overflow-y-auto">
          {historyBusy && <p className="p-2 text-sm text-white/60">正在读取…</p>}
          {historyError && <p role="alert" className="p-2 text-sm text-amber-100">{historyError}</p>}
          {!historyBusy&&!chats.length&&<p className="p-2 text-sm text-white/60">暂无对话</p>}
          {chats.map(c=><button type="button" key={c.id} disabled={busy||!!prepared||historyBusy||pending.length>0} onClick={()=>void openChat(c.id)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-sm text-white/85 hover:bg-white/10 disabled:opacity-50">
            <span className="truncate">{c.pinned?'★ ':''}{c.title}{c.archived?'（已归档）':''}</span><span className="shrink-0 text-xs text-white/40">{c.updatedAt?.slice(0,10)||''}</span></button>)}
        </div>
      </div>}
      {notesOpen && <div className="mb-3 grid grid-cols-2 gap-2 min-[900px]:hidden" aria-label="工作区">
        <button type="button" className={narrowPane==='chat'?primary:subtle} onClick={()=>setNarrowPane('chat')}>AI 对话</button>
        <button type="button" className={narrowPane==='note'?primary:subtle} onClick={()=>setNarrowPane('note')}>学习笔记{noteDirty?' · 未保存':''}</button>
      </div>}
      <div className={'grid gap-4 '+(notesOpen?'min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]':'')}>
        <div className={(notesOpen&&narrowPane==='note'?'hidden min-[900px]:flex':'flex')+' min-w-0 flex-col rounded-2xl border border-white/10 bg-[#101016]/90'}>
          <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
            <div className="min-w-0"><h2 className="truncate font-medium">{chat?.title||'新对话'}</h2><p className="truncate text-xs text-white/45">{model?model.provider+' · '+(currentVision?'可识图':model.visionCapability==='no'?'文本':'图像能力未确认'):'Mac 模型未选择'}</p></div>
            <button type="button" onClick={newChat} disabled={busy||!!prepared||pending.length>0} className={subtle+' shrink-0'}>新对话</button>
          </div>
          <div className="min-h-44 max-h-[48dvh] flex-1 space-y-4 overflow-y-auto overscroll-contain p-3 min-[900px]:max-h-[55dvh]" onScroll={e=>{const el=e.currentTarget;shouldFollow.current=el.scrollHeight-el.scrollTop-el.clientHeight<100;}}>
            {!chat?.messages.length&&<div className="space-y-3 p-1"><p className="text-sm text-white/65">直接向 Mac 上的模型提问，历史对话保存在 Mac。</p>
              {['帮我制定今晚的复习计划','我先作答，你给我最小提示','抽查一个知识点'].map(text=><button key={text} type="button" className={subtle+' mr-1 text-left'} onClick={()=>setDraft(cur=>cur.trim()?cur+'\n'+text:text)}>{text}</button>)}</div>}
            {chat?.messages.map(m=>m.isContextDivider?<div key={m.id} className="text-center text-xs text-white/40">新上下文</div>:<article key={m.id} className={m.role==='user'?'ml-auto max-w-[90%] rounded-2xl bg-blue-500/90 p-3 text-white':'max-w-full break-words text-white/90'}>
              {m.role==='user'?<><p className="whitespace-pre-wrap break-words text-sm">{m.content}</p>
                {m.attachments?.map((a,i)=><div key={i} className="mt-2 rounded-lg bg-black/15 p-2 text-xs break-all">{a.name} · {a.content?.length||0} 字{a.truncated?' · 已截取':''}</div>)}
                <div className="mt-1 flex flex-wrap gap-2">{m.images?.filter(a=>validMobileImageUrl(a.dataUrl)).map((a,i)=><img key={i} src={a.dataUrl} alt={a.name} className="max-h-52 max-w-full rounded-lg object-contain"/>)}</div>
              </>:<>
                {m.content?<DesktopMarkdownRenderer content={m.content} className="break-words text-[14px] leading-relaxed"/>:<p className="py-2 text-sm text-white/50">{m.status==='streaming'?'等待模型响应…':m.errorMessage||'无正文'}</p>}
                {m.status&&m.status!=='complete'&&<p className="text-xs text-white/50">{m.status==='streaming'?'生成中…':m.errorMessage||m.status}</p>}
                {m.content&&m.status!=='streaming'&&<div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={subtle} onClick={()=>{void navigator.clipboard?.writeText(m.content).then(()=>notify('已复制')).catch(()=>notify('复制失败，请手动选择文本'));if(!navigator.clipboard)notify('此连接不支持自动复制，请手动选择文本');}}>复制</button>
                  <button type="button" className={subtle} onClick={()=>appendToNote(m)}>添加到笔记</button>
                </div>}
              </>}
            </article>)}
            <div ref={chatEnd}/>
          </div>
          <div className="border-t border-white/10 p-3">
            {error&&<p role="alert" className="mb-2 text-xs text-rose-300">{error}</p>}
            {prepared&&!busy&&<button type="button" className={subtle+' mb-2'} onClick={()=>{if(window.confirm('消息可能已经保存到 Mac。放弃本次重试后可在历史中检查，并保留当前输入草稿。')){setPrepared(null);setError('');void loadChats(search);}}}>放弃本次重试</button>}
            {quote&&<div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-blue-500/15 p-2 text-xs text-blue-100"><span className="truncate">引用：{quote.filename}（{quote.content.length} 字）</span><button type="button" className={subtle} disabled={!!prepared} onClick={()=>setQuote(null)}>移除</button></div>}
            {fileError&&<p role="alert" className="mb-2 text-xs text-amber-200">{fileError}</p>}
            {attachments.length>0&&<div className="mb-2 flex flex-wrap gap-2" aria-label="附件">
              {attachments.map(a=><div key={a.id} className="flex max-w-full items-center gap-2 rounded-xl border border-white/10 p-2">
                {a.kind==='image'&&<img alt="" src={a.dataUrl} className="h-10 w-10 rounded object-cover"/>}
                <div className="min-w-0 text-xs"><p className="max-w-40 truncate">{a.name}</p><p className="text-white/50">{a.kind==='text'?(a.content.length+' 字'+(a.truncated?' · 截取':'')):Math.ceil(a.size/1024)+' KB'}</p></div>
                <button type="button" disabled={locked} aria-label={'移除 '+a.name} className="min-h-11 min-w-11 rounded-lg hover:bg-white/10" onClick={()=>setAttachments(old=>old.filter(x=>x.id!==a.id))}>×</button>
              </div>)}
            </div>}
            {hasCurrentImages&&!currentVision&&<p className="mb-2 text-xs text-amber-200">当前模型未确认可识图，请切换模型或移除图片后发送。</p>}
            <input ref={fileInput} type="file" hidden multiple accept=".txt,.md,.markdown,.csv,.tsv,.json,.log,.js,.ts,.py,.java,.c,.cpp,.h,.sql,.html,.xml,.yaml,.yml,.pdf,.doc,.docx,.pptx,.xlsx,.rtf,image/jpeg,image/png,image/webp,image/gif" onChange={e=>{void addFiles(e.target.files);e.target.value='';}}/>
            <input ref={cameraInput} type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif" capture="environment" onChange={e=>{void addFiles(e.target.files);e.target.value='';}}/>
            <textarea rows={3} aria-label="输入问题" value={draft} onChange={e=>setDraft(e.target.value)} disabled={!!prepared||busy||historyBusy} className={inputClass+' block w-full resize-y text-base'} placeholder="输入问题…" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" disabled={locked||attachments.length>=MOBILE_AI_LIMITS.attachments} className={subtle} onClick={()=>fileInput.current?.click()}>{fileBusy?'读取中…':'＋附件'}</button>
              <button type="button" title={currentVision?'使用后置相机':'需已确认可识图的模型'} disabled={locked||!currentVision||attachments.length>=MOBILE_AI_LIMITS.attachments} className={subtle} onClick={()=>cameraInput.current?.click()}>拍照</button>
              {voiceAvailable&&<button type="button" disabled={locked} title="系统听写可能使用系统网络服务" className={subtle} onClick={requestVoice}>{voiceBusy?'听写中…':'语音输入'}</button>}
              <span className="ml-auto text-xs text-white/45">{busy?'生成中':voiceBusy?'等待系统听写':fileBusy?'解析附件':''}</span>
              {busy?<button type="button" onClick={()=>generation.current?.abort()} className="min-h-11 rounded-xl bg-rose-500 px-4 text-sm text-white">停止</button>:<button type="button" disabled={!online||!model||(!hasQuestion&&!prepared)||pending.length>0||historyBusy||fileBusy||voiceBusy||(hasCurrentImages&&!currentVision)} onClick={()=>void send()} className={primary+' px-5'}>{prepared?'重试同一消息':'发送'}</button>}
            </div>
          </div>
        </div>
        {notesOpen&&<aside className={(narrowPane==='chat'?'hidden min-[900px]:flex':'flex')+' min-w-0 flex-col gap-3 rounded-2xl border border-white/10 bg-[#131319] p-3'}>
          <div className="flex items-center justify-between gap-2"><h2 className="font-medium">Mac 学习笔记</h2><button type="button" className={subtle} onClick={()=>void loadNotes()} disabled={!online||noteBusy}>刷新</button></div>
          <select aria-label="选择笔记" disabled={noteBusy||!online} value={note && notes.some(n=>n.filename===note.filename)?note.filename:''} className={inputClass} onChange={e=>{if(e.target.value)void chooseNote(e.target.value);}}>
            <option value="">选择已有笔记</option>{notes.map(n=><option key={n.filename} value={n.filename}>{n.title||n.filename}</option>)}
          </select>
          <div className="flex gap-2"><input className={inputClass+' flex-1'} placeholder="新笔记标题" value={newNoteTitle} onChange={e=>setNewNoteTitle(e.target.value)} aria-label="新笔记标题"/><button type="button" className={subtle} onClick={createNote} disabled={noteBusy||!newNoteTitle.trim()}>新建</button></div>
          {noteError&&<p role="alert" className="text-xs text-amber-200">{noteError}</p>}
          {note?<><p className="truncate text-xs text-white/60">{note.filename} · {noteDirty?'未保存':'已保存'}</p>
            <textarea value={noteDraft} aria-label="Markdown 笔记内容" disabled={noteBusy} onChange={e=>setNoteDraft(e.target.value)} className={inputClass+' min-h-[32dvh] flex-1 resize-y font-mono leading-relaxed'}/>
            <div className="flex flex-wrap gap-2"><button type="button" className={primary} onClick={()=>void saveNote()} disabled={!online||noteBusy||!noteDirty}>保存至 Mac</button><button type="button" className={subtle} onClick={quoteNote} disabled={!noteDraft.trim()}>引用到 AI</button>{noteError&&<button type="button" className={subtle} onClick={()=>void saveNote(true)} disabled={!online||noteBusy}>保存副本</button>}</div>
            {noteDraft.length>12000&&<p className="text-xs text-white/45">引用最多包含笔记前 12,000 字。</p>}
          </>:<p className="text-sm text-white/55">打开已有 Markdown 笔记，或新建后编辑。</p>}
        </aside>}
      </div>
    </section>
  );
}
