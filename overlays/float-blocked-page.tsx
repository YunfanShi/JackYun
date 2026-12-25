'use client';

import { useEffect, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

export default function FloatBlockedPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [url, setUrl] = useState('');
  const [rule, setRule] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setUrl(params.get('url') || '');
    setRule(params.get('rule') || (isEn ? 'Focus Shield Rule' : '专注拦截规则'));
    setReason(params.get('reason') || (isEn ? 'Class / Deep Focus Session' : '上课 / 深度专注时段'));
  }, [isEn]);

  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-[#09090d] px-6 text-[#f5f5f7]">
      {/* Unified JackYun Obsidian Glass Fluid Mesh */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-36 -top-36 h-[560px] w-[560px] rounded-full bg-indigo-600/30 blur-[120px]" />
        <div className="absolute -bottom-40 -right-36 h-[580px] w-[580px] rounded-full bg-violet-700/25 blur-[120px]" />
      </div>

      <div className="relative z-10 w-full max-w-lg rounded-[30px] border border-white/[0.11] bg-white/[0.052] p-8 shadow-[0_32px_90px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-3xl">
        <div className="inline-flex items-center gap-2 rounded-full border border-blue-400/25 bg-blue-500/12 px-3.5 py-1 text-xs font-semibold text-blue-200">
          <span className="h-2 w-2 rounded-full bg-blue-400 shadow-[0_0_8px_rgba(96,165,250,0.85)]" />
          <span>{isEn ? 'JackYun Focus · Shield Active' : 'JackYun Focus · 专注守护中'}</span>
        </div>

        <h1 className="mt-5 text-[24px] font-semibold tracking-[-0.03em] text-white">
          {isEn ? 'Stay calm and finish this session first.' : '保持平静，先完成当前专注时段。'}
        </h1>
        <p className="mt-2.5 text-sm leading-6 text-white/55">
          {isEn ? (
            <>
              Currently in <strong className="text-white/90">{reason}</strong>; this URL matched rule{' '}
              <strong className="text-white/90">“{rule}”</strong>.
            </>
          ) : (
            <>
              当前处于 <strong className="text-white/90">{reason}</strong>，已自动拦截命中规则{' '}
              <strong className="text-white/90">「{rule}」</strong> 的页面。
            </>
          )}
        </p>

        {url && (
          <div className="mt-5 break-all rounded-2xl border border-white/[0.08] bg-black/35 px-4 py-3 font-mono text-xs text-white/60">
            {url}
          </div>
        )}

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <a
            href="/focus"
            className="inline-flex items-center rounded-full bg-white px-6 py-2.5 text-xs font-semibold text-[#09090d] shadow-lg transition-transform hover:opacity-92 active:scale-95"
          >
            {isEn ? 'Return to Focus Center' : '返回专注中心'}
          </a>
          <button
            type="button"
            onClick={() => window.history.back()}
            className="inline-flex items-center rounded-full border border-white/15 bg-white/[0.06] px-5 py-2.5 text-xs font-medium text-white/80 transition-colors hover:bg-white/[0.12]"
          >
            {isEn ? 'Go Back' : '返回上一页'}
          </button>
        </div>
      </div>
    </div>
  );
}
