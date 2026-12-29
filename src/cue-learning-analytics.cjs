'use strict';

// One read-only calculation shared by Companion, the desktop planner and AI launch.
// A "repair" requires a later calendar day's first non-practice review; a same-day
// correction, helped recall or legacy stable status alone cannot manufacture progress.
const MODES = {
  quick: { label: '快速回忆', factor: 0.75, prompt: '快速回忆模式：每波 3–5 张简短知识卡，只问必要条件、定义或公式。先独立作答，答错只指出第一处关键错误并给最小提示；我要求完整讲解时再展开。不要新增题目。' },
  feynman: { label: '深度费曼', factor: 1.35, prompt: '深度费曼模式：每波 1–3 张，先让我用自己的话解释原理和适用条件；只追问必要遗漏，不提前透露答案。需要讲解时先锁首次评分。' },
  weak: { label: '薄弱点专项', factor: 1.2, prompt: '薄弱点专项：仅复习本批已有的薄弱知识卡。先独立回忆，定位概念或适用条件的首个错误；提示后成功不改写原先评分，不自动出变式或新增卡。' },
  exam: { label: '考前冲刺', factor: 0.9, prompt: '考前冲刺是知识点复习，不是限时模拟考试。保留英文考纲术语，快速核查定义、公式适用条件与易混点。先独立作答再反馈；不扩大考纲、不新增练习。' },
};
const modeKey = x => Object.hasOwn(MODES, x) ? x : 'feynman';
const budgetValue = x => [15,30,60].includes(Number(x)) ? Number(x) : 15;
const normalize = x => String(x || '').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'');
const subjectKey = x => {
  const n=normalize(x);
  if (['puremath','puremathematics','纯数','纯数学','puremath1','puremath2'].includes(n)) return 'puremath';
  if (['computerscience','cs','计算机','计算机科学'].includes(n)) return 'cs';
  if (['physics','物理'].includes(n)) return 'physics';
  if (['statistics','statistic','统计','统计学'].includes(n)) return 'statistics';
  if (['mechanics','力学'].includes(n)) return 'mechanics';
  return n;
};
function classifyReview(r) {
  const grade = Number(r.fsrsGrade);
  if (r.pointRecall?.hinted?.length || r.pointRecall?.missed?.length) return 'weak';
  if (r.sameDayWeak || ['partial','unclear'].includes(r.weakestStatus) || r.recallMode === 'hinted' || r.recallMode === 'after-explanation' ||
      grade === 1 || grade === 2 || ['unclear','partial'].includes(r.status)) return 'weak';
  if (r.recallMode === 'independent' && (grade >= 3 || r.status === 'stable')) return 'independent';
  if (grade === 3 || grade === 4) return 'rated'; // A/B under grading protocol, but no explicit recall-mode evidence
  return 'unverified';
}
const isSuccess = state => state === 'independent' || state === 'rated';
const blank = () => ({total:0,due:0,independent:0,rated:0,weak:0,unverified:0,unreviewed:0,suspended:0,deferred:0});
const toSummary = b => ({...b, supported:b.independent+b.rated, coverage:b.total-b.suspended ? Math.round(100*(b.independent+b.rated)/(b.total-b.suspended)) : null});
const range = minutes => ({minutes:Math.ceil(minutes),low:Math.ceil(minutes*.8),high:Math.ceil(minutes*1.35)});
function buildCueLearningAnalytics({cues, reviews, exams=[], today, isDue, localDateKey, addDays, options={}}) {
  const mode=modeKey(options.mode), budget=budgetValue(options.budget);
  const subject=String(options.subject||'').trim(), unit=String(options.unit||'').trim();
  const exclude=new Set(Array.isArray(options.excludeIds)?options.excludeIds.map(String):[]);
  const allowed=Array.isArray(options.planIds)?new Set(options.planIds.map(String)):null;
  const map=new Map(cues.filter(c=>c?.id).map(c=>[c.id,c]));
  const byCue=new Map(), samples=new Map();
  for(const r of reviews){
    if(!map.has(r?.cueId)||!r.reviewedAt||!Number.isFinite(Date.parse(r.reviewedAt))) continue;
    const date=localDateKey(r.reviewedAt);
    if(!date||date>today) continue;
    if(!r.practiceOnly){
      if(!byCue.has(r.cueId))byCue.set(r.cueId,[]);
      byCue.get(r.cueId).push({...r,date});
    }
    const sec=Number(r.focusSeconds ?? r.evidence?.focusSeconds);
    if(Number.isFinite(sec)&&sec>=5&&sec<=900){
      if(!samples.has(r.cueId))samples.set(r.cueId,[]);
      samples.get(r.cueId).push({sec,at:r.reviewedAt});
    }
  }
  const daysByCue=new Map(), repairEvents=[], currentRepairs=[];
  const weekStart=addDays(today,-6), previousStart=addDays(today,-13), previousEnd=addDays(today,-7);
  const weeks=[{start:previousStart,end:previousEnd},{start:weekStart,end:today}].map(w=>({...w,reviewed:0,independent:0,gradedRecall:0,repaired:0,regressed:0,newEvidence:0}));
  const overall=blank(), subjectGroups=new Map(), queue=[];
  const normalizedExams=exams.filter(e=>!e.archived&&!e.completed&&e.examDate>=today&&e.examDate<=addDays(today,30))
    .map(e=>({subjectKey:subjectKey(e.subject||e.subjectName),title:e.title,examDate:e.examDate,days:Math.max(0,Math.round((Date.parse(e.examDate+'T12:00:00Z')-Date.parse(today+'T12:00:00Z'))/86400000))}))
    .sort((a,b)=>a.days-b.days);
  for(const cue of map.values()){
    const subjectName=String(cue.subjectName||'未分类').trim()||'未分类';
    const unitName=String(cue.unit||'综合单元').trim()||'综合单元';
    const history=(byCue.get(cue.id)||[]).sort((a,b)=>Date.parse(a.reviewedAt)-Date.parse(b.reviewedAt)||String(a.id).localeCompare(String(b.id)));
    const daily=[];
    let lastDate='';
    for(const r of history){ if(r.date===lastDate)continue; lastDate=r.date; daily.push({date:r.date,state:classifyReview(r),grade:r.fsrsGrade,pointRecall:r.pointRecall}); }
    daysByCue.set(cue.id,daily);
    const latest=daily.at(-1);
    // A legacy card with a last-reviewed timestamp but no usable record is unverified, not new.
    const state=latest?.state || (cue.lastReviewedAt?'unverified':'unreviewed');
    const due=isDue(cue,today);
    if(!subjectGroups.has(subjectName))subjectGroups.set(subjectName,{subject:subjectName,stats:blank(),units:new Map()});
    const group=subjectGroups.get(subjectName);
    if(!group.units.has(unitName))group.units.set(unitName,blank());
    for(const b of [overall,group.stats,group.units.get(unitName)]){
      b.total++;
      if(cue.reviewSuspended){b.suspended++;continue;}
      b[state]++;
      if(due)b.due++;
      if(cue.reviewSkippedOn===today)b.deferred++;
    }
    if(cue.reviewSuspended)continue;
    let weak=null,lastRepair=null;
    for (const d of daily){
      if(d.state==='weak')weak=d;
      else if(isSuccess(d.state)&&weak&&d.date>weak.date){
        const event={cueId:cue.id,subject:subjectName,unit:unitName,prompt:String(cue.prompt||'').slice(0,160),from:weak.date,to:d.date,confidence:d.state};
        repairEvents.push(event);lastRepair=event;weak=null;
      }
    }
    if(lastRepair&&isSuccess(state))currentRepairs.push(lastRepair);
    for(const w of weeks){
      const period=daily.filter(d=>d.date>=w.start&&d.date<=w.end);
      if(!period.length)continue;
      w.reviewed++;
      if(period.some(d=>d.state==='independent'))w.independent++;
      else if(period.some(d=>d.state==='rated'))w.gradedRecall++;
      const prior=daily.filter(d=>d.date<w.start).at(-1);
      if(!prior)w.newEvidence++;
      if(isSuccess(prior?.state)&&period.at(-1).state==='weak')w.regressed++;
    }
    if (!due || exclude.has(cue.id) || (allowed && !allowed.has(cue.id)) || (subject && subject!==subjectName) || (unit && unit!==unitName)) continue;
    const measured=(samples.get(cue.id)||[]).sort((a,b)=>b.at.localeCompare(a.at)).slice(0,3).map(x=>x.sec).sort((a,b)=>a-b);
    const average=Number(cue.avgFocusSeconds);
    const calibrated=measured.length>0||(Number.isFinite(average)&&average>=5&&average<=900&&Number(cue.focusSamples)>0);
    const baseline=measured.length ? measured[Math.floor(measured.length/2)]/60 : calibrated ? average/60 : (String(cue.prompt||'').length>140?2.5:1.5)+(Array.isArray(cue.markingPoints)&&cue.markingPoints.length>4?0.75:0);
    const minutes=Math.max(.5,Math.min(15,Math.round(baseline*MODES[mode].factor*10)/10));
    const exam=normalizedExams.find(e=>e.subjectKey&&e.subjectKey===subjectKey(subjectName));
    const overdue=Boolean(cue.nextReviewDate&&cue.nextReviewDate<today);
    const weakCue=state==='weak'||(!latest&&['partial','unclear'].includes(cue.status)&&Boolean(cue.lastReviewedAt));
    const reasons=[];
    let priority=overdue?25:0;
    if(overdue)reasons.push('逾期');
    if(weakCue){priority+=35;reasons.push('上次薄弱');}
    if(latest?.pointRecall?.missed?.length){priority+=16;reasons.push('仍有未答出采分点');}
    else if(latest?.pointRecall?.hinted?.length){priority+=6;reasons.push('提示后答出，待独立确认');}
    if(cue.reviewImportant){priority+=20;reasons.push('重点卡');}
    if(exam){priority+=(mode==='exam'?120:40)/(1+exam.days/4);reasons.push(exam.days===0?'今日考试':exam.days+' 天后考试');}
    if(state==='unreviewed'){priority-=8;reasons.push('未有复习记录');}
    if(mode==='quick')priority+=Math.max(0,12-minutes*4);
    queue.push({id:cue.id,subject:subjectName,unit:unitName,prompt:String(cue.prompt||'').slice(0,160),minutes,calibrated,priority,weak:weakCue,exam:exam?{title:exam.title,days:exam.days}:null,reasons:reasons.length?reasons:['正常到期']});
  }
  for(const w of weeks)w.repaired=new Set(repairEvents.filter(e=>e.to>=w.start&&e.to<=w.end).map(e=>e.cueId)).size;
  const eligible=queue.filter(c=>mode!=='weak'||c.weak).sort((a,b)=>b.priority-a.priority||a.minutes-b.minutes||a.id.localeCompare(b.id));
  const selected=[];let spent=0;
  for(const c of eligible){if(spent+c.minutes>budget+1e-6)continue; selected.push(c);spent+=c.minutes;}
  const forecast=range(eligible.reduce((sum,c)=>sum+c.minutes,0));
  const recentRepairs=repairEvents.sort((a,b)=>b.to.localeCompare(a.to)||a.cueId.localeCompare(b.cueId));
  const list=[];const seen=new Set();
  for(const e of recentRepairs){if(seen.has(e.cueId))continue;seen.add(e.cueId);list.push({...e,current:currentRepairs.some(r=>r.cueId===e.cueId)});if(list.length>=30)break;}
  return {
    date:today, overview:toSummary(overall),
    masteryMap:[...subjectGroups.values()].map(g=>({subject:g.subject,...toSummary(g.stats),units:[...g.units.entries()].map(([unit,b])=>({unit,...toSummary(b)})).sort((a,b)=>b.due-a.due||a.unit.localeCompare(b.unit))})).sort((a,b)=>b.due-a.due||a.subject.localeCompare(b.subject)),
    repair:{currentCount:currentRepairs.length,weekCount:weeks[1].repaired,items:list},
    weekly:{current:weeks[1],previous:weeks[0]},
    plan:{mode,budget,subject,unit,scopeDue:queue.length,eligibleCount:eligible.length,forecast,calibratedCount:eligible.filter(c=>c.calibrated).length,
      estimatedMinutes:Math.ceil(spent),selectedIds:selected.map(c=>c.id),selectedCount:selected.length,remaining:eligible.length-selected.length,
      preview:selected.slice(0,12).map(({priority,...c})=>c),nearestExam:eligible.filter(c=>c.exam).map(c=>c.exam).sort((a,b)=>a.days-b.days)[0]||null}
  };
}
module.exports={buildCueLearningAnalytics,MODES,modeKey,budgetValue,classifyReview};
