'use client';

import { useEffect, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

export default function FloatFocusGuardPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [blocked, setBlocked] = useState('');
  const [kind, setKind] = useState('app');
  const [focusLabel, setFocusLabel] = useState(isEn ? 'Focus Session' : '专注时段');
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [totalBlocks, setTotalBlocks] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setBlocked(params.get('blocked') || '');
    setKind(params.get('kind') || 'app');

    const load = async () => {
      try {
        const res = await fetch('/__desktop/v1/focus', { cache: 'no-store' });
        if (!res.ok) return;
        const j = await res.json();
        const st = j?.result?.status;
        if (st) {
          setFocusLabel(st.label || (isEn ? 'Focus Session' : '专注时段'));
          setRemainingSec(st.remainingSec ?? null);
          setTotalBlocks(st.todayStats?.totalBlocks ?? 0);
        }
      } catch {
        // Quiet
      }
    };
    void load();
    const onVis = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', onVis);
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 2000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
    };
  }, [isEn]);

  const fmt = (sec: number | null) => {
    if (sec === null) return isEn ? 'Active' : '进行中';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  async function backToStudy() {
    await fetch('/__desktop/v1/windows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'focus-main', path: '/focus' }),
    }).catch(() => {});
  }

  return (
    <div
      className="flex min-h-screen flex-col justify-between bg-[#09090b] p-5 text-[#f4f4f5] select-none"
      style={{ backgroundColor: '#09090b', color: '#f4f4f5' }}
    >
      <div>
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>{isEn ? 'JackYun Focus Shield' : 'JackYun Focus Shield · 专注守护'}</span>
        </div>

        <h1 className="mt-4 text-lg font-semibold tracking-tight text-white">
          {blocked
            ? (isEn ? `Blocked: ${blocked}` : `已拦截：${blocked}`)
            : (isEn ? 'Deep Focus Protection Active' : '当前处于深度专注保护中')}
        </h1>
        <p className="mt-1.5 text-xs leading-5 text-zinc-400">
          {kind === 'url'
            ? (isEn ? 'This URL matched your focus rule. Your study context has been preserved.' : '该网址命中了你的专注管控规则，系统已为你保持专注上下文。')
            : (isEn ? 'You are in a scheduled class or focus session. Return to your study task.' : '当前正在上课或专注时段，建议暂时远离娱乐软件，回到你的学习任务。')}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3">
            <div className="text-[10px] text-zinc-500">{isEn ? 'Current Session' : '当前时段'}</div>
            <div className="mt-1 truncate text-xs font-semibold text-zinc-100">{focusLabel}</div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#121216] p-3">
            <div className="text-[10px] text-zinc-500">{isEn ? 'Remaining / Blocks Today' : '剩余时间 / 今日拦截'}</div>
            <div className="mt-1 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
              {fmt(remainingSec)} · {isEn ? `${totalBlocks}x` : `${totalBlocks} 次`}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void backToStudy()}
          className="flex-1 rounded-xl bg-[#f4f4f5] px-4 py-2.5 text-xs font-semibold text-[#09090b] transition-opacity hover:opacity-90"
        >
          {isEn ? 'Return to JackYun Study' : '回到 JackYun 学习台'}
        </button>
      </div>
    </div>
  );
}
