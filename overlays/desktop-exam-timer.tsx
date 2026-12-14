'use client';
import { useState } from 'react';

const presets = [
  ...['P1','P2','P3','P4','M1','M2','M3','S1','S2','S3','FP1','FP2','FP3'].map(name => ({ title: `Edexcel IAL 数学 ${name}`, minutes: 90, marks: 75 })),
  { title: 'CAIE 9702 物理 P1 · 选择题', minutes: 75, marks: 40 },
  { title: 'CAIE 9702 物理 P2', minutes: 75, marks: 60 },
  { title: 'CAIE 9702 物理 P3 · 实验', minutes: 120, marks: 40 },
  { title: 'CAIE 9702 物理 P4', minutes: 120, marks: 100 },
  { title: 'CAIE 9702 物理 P5 · 实验设计', minutes: 75, marks: 30 },
  { title: 'CAIE 9618 计算机 P1', minutes: 90, marks: 75 },
  { title: 'CAIE 9618 计算机 P2', minutes: 120, marks: 75 },
  { title: 'CAIE 9618 计算机 P3', minutes: 90, marks: 75 },
  { title: 'CAIE 9618 计算机 P4', minutes: 150, marks: 75 },
];
export default function DesktopExamTimer({ onStart }: { onStart: (paper: {title:string; minutes:number; marks:number; strict:boolean; questionCount:number}) => void }) {
  const [selected, setSelected] = useState('0');
  const [minutes, setMinutes] = useState(90);
  const [marks, setMarks] = useState(75);
  const [strict, setStrict] = useState(false);
  const [questionCount, setQuestionCount] = useState(10);
  const [error, setError] = useState('');
  const field = 'rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2';
  function start() {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440 || !Number.isInteger(marks) || marks < 1 || marks > 1000 || !Number.isInteger(questionCount) || questionCount < 1 || questionCount > 300 || minutes * 60 / questionCount < 10) { setError('请填写有效的总时长、总分和题数，每题建议时间至少 10 秒。'); return; }
    setError('');
    onStart({ title: selected === 'custom' ? '自定义试卷' : presets[Number(selected)].title, minutes, marks, strict, questionCount });
  }
  return <section className="mx-auto max-w-4xl space-y-4 p-5 text-[var(--foreground)]">
    <h1 className="text-xl font-semibold">整卷考试计时</h1>
    <div className="space-y-4 rounded-2xl border border-[var(--card-border)] p-4">
      <label className="block">试卷预设<select className={`${field} mt-2 block w-full`} value={selected} onChange={event => { const value = event.target.value; setSelected(value); if (value !== 'custom') { setMinutes(presets[Number(value)].minutes); setMarks(presets[Number(value)].marks); setQuestionCount(presets[Number(value)].title.includes('选择题') ? 40 : /物理 P[35]/.test(presets[Number(value)].title) ? 2 : 10); } }}><option value="custom">自定义试卷</option>{presets.map((p,i) => <option key={p.title} value={i}>{p.title} · {p.minutes} 分钟 · {p.marks} 分</option>)}</select></label>
      <div className="flex flex-wrap gap-4"><label>总时长（分钟） <input className={`${field} w-24`} type="number" min="1" max="1440" value={minutes} onChange={e => setMinutes(Number(e.target.value))} /></label><label>总分 <input className={`${field} w-24`} type="number" min="1" max="1000" value={marks} onChange={e => setMarks(Number(e.target.value))} /></label></div>
      <label className="block">题目数量（可按手头试卷调整） <input className={`${field} w-24`} type="number" min="1" max="300" value={questionCount} onChange={e => setQuestionCount(Number(e.target.value))} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={strict} onChange={e => setStrict(e.target.checked)} />严格模式（开始后不能暂停）</label>
      <p className="text-sm text-[var(--muted-foreground)]">每题建议时间按题目数量平均分配，总和等于整卷时间。题目超时后可继续，整卷倒计时结束时自动结束。</p>
      <button className={field} onClick={start}>开始考试</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
