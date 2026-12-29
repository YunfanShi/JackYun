'use client';

import { useEffect, useState } from 'react';
import type { CueBudget } from '@/lib/learning/cue-budget';
import type { ScheduleControlState } from '@/lib/learning/schedule-control';

type Mode = 'quick' | 'feynman' | 'weak' | 'exam';
const modes: Record<Mode, {label:string;description:string}> = {
  quick:{label:'快速回忆',description:'较短的到期卡，快速核查必要条件。'},
  feynman:{label:'深度费曼',description:'先独立解释，再针对遗漏追问。'},
  weak:{label:'薄弱点专项',description:'只选已经到期、最近证据薄弱的知识卡。'},
  exam:{label:'考前冲刺',description:'优先与近期考试匹配的到期知识卡。'},
};
type Evidence = {total:number;due:number;independent:number;rated:number;weak:number;unverified:number;unreviewed:number;suspended:number;deferred:number;supported:number;coverage:number|null};
type Unit = Evidence & {unit:string};
type Subject = Evidence & {subject:string;units:Unit[]};
type Week = {start:string;end:string;reviewed:number;independent:number;gradedRecall:number;repaired:number;regressed:number;newEvidence:number};
type Repair = {cueId:string;subject:string;unit:string;prompt:string;from:string;to:string;confidence:'independent'|'rated';current:boolean};
type Plan = {mode:Mode;budget:CueBudget;subject:string;unit:string;scopeDue:number;eligibleCount:number;forecast:{minutes:number;low:number;high:number};calibratedCount:number;estimatedMinutes:number;selectedIds:string[];selectedCount:number;remaining:number;preview:{id:string;prompt:string;subject:string;unit:string;minutes:number;calibrated:boolean;reasons:string[]}[];nearestExam:{title:string;days:number}|null};
type Analytics = {date:string;overview:Evidence;masteryMap:Subject[];repair:{currentCount:number;weekCount:number;items:Repair[]};weekly:{current:Week;previous:Week};plan:Plan};

function EvidenceBar({data}:{data:Evidence}) {
  const denominator=Math.max(1,data.total-data.suspended);
  const parts=[['明确独立',data.independent,'bg-emerald-600'],['A/B 评级',data.rated,'bg-teal-400'],['薄弱',data.weak,'bg-amber-500'],['证据不足',data.unverified,'bg-slate-400'],['未复习',data.unreviewed,'bg-slate-300/40']] as const;
  return <div role="img" aria-label={parts.map(([label,count])=>label+' '+count).join('，')} className="flex h-2 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
    {parts.map(([label,count,color])=><div key={label} title={label+' '+count} className={color} style={{width:count/denominator*100+'%'}}/>)}
  </div>;
}

export default function DesktopCueBudgetPanel({state,today,onSchedule,onStartNow}:{
  state:ScheduleControlState;today:string;onSchedule:(ids:string[])=>Promise<void>;onStartNow?:(ids:string[],budget:CueBudget)=>Promise<void>|void;
}) {
  const [budget,setBudget]=useState<CueBudget>(15);
  const [mode,setMode]=useState<Mode>('feynman');
  const [subject,setSubject]=useState('');
  const [unit,setUnit]=useState('');
  const [data,setData]=useState<Analytics|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [refresh,setRefresh]=useState(0);

  useEffect(()=>{
    const ctl=new AbortController();
    setLoading(true);setError('');
    const timer=setTimeout(async()=>{
      try {
        const res=await fetch('/__desktop/v1/sql',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cue-learning-analytics',mode,budget,subject,unit}),signal:ctl.signal});
        const j=await res.json();
        if(!res.ok||!j.result?.plan)throw new Error(j.error||'无法读取 Mac CUE 分析');
        if(!ctl.signal.aborted){setData(j.result);setLoading(false);}
      }catch(e){if(!ctl.signal.aborted){setError(e instanceof Error?e.message:'读取失败');setLoading(false);}}
    },250);
    return()=>{clearTimeout(timer);ctl.abort();};
  },[state.cues,state.cueReviews,today,mode,budget,subject,unit,refresh]);

  const plan=data?.plan;
  const ready=Boolean(plan&&plan.mode===mode&&plan.budget===budget&&plan.subject===subject&&plan.unit===unit&&!loading&&!error);
  const selected=ready?plan!.selectedIds:[];
  const units=data?.masteryMap.find(s=>s.subject===subject)?.units||[];
  const buttonClass="min-h-10 rounded-xl border border-[var(--card-border)] px-3 py-2 text-xs font-semibold transition disabled:opacity-40";
  const handleAction=async(kind:'schedule'|'local'|'ai')=>{
    if(!selected.length||busy)return;
    setBusy(true);setError('');setNotice('');
    try {
      if(kind==='schedule'){await onSchedule(selected);setNotice('已提交今日日程安排，其他卡片保留原到期日。');}
      else if(kind==='local')await onStartNow?.(selected,budget);
      else {
        const res=await fetch('/__desktop/v1/companion/cue-quiz/launch-split',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({learningMode:mode,budget,subject,unit,limit:5,openChrome:true,openWindow:true})});
        const j=await res.json();
        if(!res.ok||!j.ok||j.emptyDue)throw new Error(j.error||'当前没有可推送的卡片');
        setNotice('已提交 Companion 首批复习，等待 ChatGPT 接收。');
      }
    }catch(e){setError(e instanceof Error?e.message:'操作未确认');}
    finally{setBusy(false);}
  };
  return <section className="my-3 rounded-3xl border border-[var(--card-border)] bg-[var(--card)] p-4 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-base font-semibold">CUE 学习工作台</h2><p className="mt-1 text-xs text-[var(--muted-foreground)]">与 Companion 共用 Mac SQLite 分析 · {data?.date||today}</p></div>
      <button type="button" onClick={()=>setRefresh(n=>n+1)} className={buttonClass}>刷新</button>
    </header>
    <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {[
        ['当前到期',data?.overview.due],
        ['独立 / A-B 证据',data?.overview.supported],
        ['仍薄弱',data?.overview.weak],
        ['本周跨日修复',data?.repair.weekCount],
      ].map(([label,value])=><div key={label} className="rounded-2xl bg-[var(--background)] p-3"><div className="text-2xl font-semibold tabular-nums">{value??'—'}</div><div className="mt-1 text-xs text-[var(--muted-foreground)]">{label}</div></div>)}
    </div>
    <div className="mt-4 rounded-2xl border border-[var(--card-border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">按可用时间安排复习</h3><span className="text-xs text-[var(--muted-foreground)]">建议不会修改原到期日</span></div>
      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {(Object.keys(modes) as Mode[]).map(k=><button key={k} type="button" onClick={()=>setMode(k)} aria-pressed={mode===k} className={buttonClass+(mode===k?' bg-[var(--brand)] text-white dark:text-[#202124]':'')}>{modes[k].label}</button>)}
      </div>
      <p className="mt-2 text-xs text-[var(--muted-foreground)]">{modes[mode].description}</p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <select aria-label="学科" value={subject} onChange={e=>{setSubject(e.target.value);setUnit('');}} className={buttonClass+' bg-[var(--background)]'}>
          <option value="">全部学科</option>{data?.masteryMap.map(s=><option key={s.subject} value={s.subject}>{s.subject} · 待 {s.due}</option>)}
        </select>
        <select aria-label="章节" value={unit} disabled={!subject} onChange={e=>setUnit(e.target.value)} className={buttonClass+' bg-[var(--background)]'}>
          <option value="">全部章节</option>{units.map(u=><option key={u.unit} value={u.unit}>{u.unit} · 待 {u.due}</option>)}
        </select>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-xs text-[var(--muted-foreground)]">本次可用时间</span>{([15,30,60] as CueBudget[]).map(n=><button key={n} type="button" aria-pressed={budget===n} onClick={()=>setBudget(n)} className={buttonClass+(budget===n?' bg-[var(--brand)] text-white dark:text-[#202124]':'')}>{n} 分钟</button>)}</div>
      {ready&&plan ? <div className="mt-3 space-y-2">
        <div className="rounded-xl bg-[var(--background)] p-3"><p className="text-lg font-semibold tabular-nums">建议 {plan.selectedCount} 张 · 约 {plan.estimatedMinutes} 分钟</p><p className="mt-1 text-xs text-[var(--muted-foreground)]">当前模式 {plan.eligibleCount} 张，全部预计 {plan.forecast.low}–{plan.forecast.high} 分钟；{plan.calibratedCount} 张有实测依据。{plan.remaining} 张仍留在队列。{plan.nearestExam? ' 近期考试：'+plan.nearestExam.title+'（'+plan.nearestExam.days+' 天）':''}</p></div>
        {plan.preview.length>0&&<details><summary className="cursor-pointer text-xs font-semibold">推荐内容</summary><ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">{plan.preview.map(c=><li key={c.id} className="rounded-xl bg-[var(--background)] p-2 text-xs"><div className="font-medium">{c.prompt}</div><div className="mt-1 text-[var(--muted-foreground)]">{c.subject} · {c.minutes} 分钟{c.calibrated?'（实测参考）':'（估时）'} · {c.reasons.join(' / ')}</div></li>)}</ul></details>}
      </div>:<p className="mt-3 text-xs text-[var(--muted-foreground)]">{loading?'正在计算当前计划…':'当前范围的计划尚未确认，请刷新。'}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy||!selected.length} onClick={()=>void handleAction('ai')} className={buttonClass+' bg-[var(--brand)] text-white dark:text-[#202124]'}>通过 Companion 开始</button>
        {onStartNow&&<button type="button" disabled={busy||!selected.length} onClick={()=>void handleAction('local')} className={buttonClass}>本地卡片复习</button>}
        <button type="button" disabled={busy||!selected.length} onClick={()=>void handleAction('schedule')} className={buttonClass}>加入今日日程</button>
      </div>
      {notice&&<p role="status" className="mt-2 text-xs text-emerald-600 dark:text-emerald-300">{notice}</p>}
      {error&&<p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-300">{error}</p>}
    </div>
    {data&&<div className="mt-3 grid gap-2 lg:grid-cols-2">
      <details className="rounded-2xl border border-[var(--card-border)] p-3 lg:col-span-2">
        <summary className="cursor-pointer text-sm font-semibold">知识掌握地图 · {data.overview.coverage??'—'}% 有独立 / A-B 证据</summary>
        <p className="my-2 text-xs text-[var(--muted-foreground)]">深绿明确独立、青绿 A/B 评级支持、橙薄弱、灰未验证/未复习；不是考试分数。</p>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{data.masteryMap.map(s=><details key={s.subject} className="rounded-xl bg-[var(--background)] p-3"><summary className="cursor-pointer text-sm font-semibold">{s.subject} · {s.supported}/{s.total-s.suspended}</summary><div className="mt-2"><EvidenceBar data={s}/><div className="mt-1 text-xs text-[var(--muted-foreground)]">薄弱 {s.weak} · 到期 {s.due} · 未复习 {s.unreviewed}</div></div><div className="mt-2 max-h-64 space-y-2 overflow-y-auto">{s.units.map(u=><button key={u.unit} type="button" onClick={()=>{setSubject(s.subject);setUnit(u.unit);}} className="block w-full rounded-lg p-2 text-left text-xs hover:bg-black/5 dark:hover:bg-white/5"><div className="mb-1 flex justify-between gap-2"><span>{u.unit}</span><span className="shrink-0 tabular-nums">{u.supported}/{u.total-u.suspended} · 待 {u.due}</span></div><EvidenceBar data={u}/></button>)}</div></details>)}</div>
      </details>
      <details className="rounded-2xl border border-[var(--card-border)] p-3"><summary className="cursor-pointer text-sm font-semibold">知识修复 · 本周 {data.repair.weekCount} 张</summary><p className="my-2 text-xs text-[var(--muted-foreground)]">当前仍有较好回忆证据的修复卡 {data.repair.currentCount} 张；只认跨日首次回忆，提示后成功不算。</p><ul className="max-h-72 space-y-2 overflow-y-auto">{data.repair.items.map(r=><li key={r.cueId} className="rounded-xl bg-[var(--background)] p-2 text-xs"><p className="font-medium">{r.prompt}</p><p className="mt-1 text-[var(--muted-foreground)]">{r.subject} · {r.from.slice(5)} → {r.to.slice(5)} · {r.confidence==='independent'?'明确独立':'A/B 证据'}{r.current?'':' · 后续证据需复核'}</p></li>)}</ul>{!data.repair.items.length&&<p className="text-xs text-[var(--muted-foreground)]">暂未观察到跨日修复记录。</p>}</details>
      <details className="rounded-2xl border border-[var(--card-border)] p-3"><summary className="cursor-pointer text-sm font-semibold">滚动七日学习报告</summary><table className="mt-2 w-full text-left text-xs"><thead><tr className="text-[var(--muted-foreground)]"><th className="py-1">证据变化</th><th>最近 7 日</th><th>此前 7 日</th></tr></thead><tbody>{([
        ['参与复习','reviewed'],['明确独立回忆','independent'],['仅 A/B 评级支持','gradedRecall'],['跨日修复','repaired'],['此前回忆较好 → 薄弱','regressed'],['新增复习证据','newEvidence'],
      ] as const).map(([label,key])=><tr key={key} className="border-t border-[var(--card-border)]"><td className="py-2">{label}</td><td className="tabular-nums">{data.weekly.current[key]}</td><td className="tabular-nums">{data.weekly.previous[key]}</td></tr>)}</tbody></table></details>
    </div>}
  </section>;
}
