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
    <div
      className="grid min-h-screen place-items-center bg-[#070a0f] px-6 text-[#f4f4f5]"
      style={{ backgroundColor: '#070a0f', color: '#f4f4f5' }}
    >
      <div className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#10131a] p-8 shadow-[0_32px_80px_rgba(0,0,0,0.6)]">
        <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-3 py-1 text-xs font-medium text-cyan-200">
          <span className="h-2 w-2 rounded-full bg-cyan-400" />
          <span>{isEn ? 'JackYun Focus · Page Blocked' : 'JackYun Focus · 网页已拦截'}</span>
        </div>

        <h1 className="mt-5 text-2xl font-semibold tracking-[-0.03em] text-white">
          {isEn ? 'Stay calm and finish this session first.' : '保持深海般的平静，先完成这一节。'}
        </h1>
        <p className="mt-2 text-sm leading-6 text-zinc-400">
          {isEn ? (
            <>
              Currently in <strong className="text-zinc-200">{reason}</strong>; this URL matched rule{' '}
              <strong className="text-zinc-200">“{rule}”</strong>.
            </>
          ) : (
            <>
              当前处于 <strong className="text-zinc-200">{reason}</strong>，你访问的网址命中了规则{' '}
              <strong className="text-zinc-200">「{rule}」</strong>。
            </>
          )}
        </p>

        {url && (
          <div className="mt-5 break-all rounded-xl border border-white/10 bg-black/40 px-4 py-3 font-mono text-xs text-zinc-400">
            {url}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <a
            href="/focus"
            className="inline-flex items-center rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90"
          >
            {isEn ? 'Open Focus Center' : '打开 JackYun 专注中心'}
          </a>
          <button
            type="button"
            onClick={() => window.history.back()}
            className="inline-flex items-center rounded-xl border border-white/20 px-4 py-2.5 text-xs font-medium text-zinc-300 hover:border-white/30"
          >
            {isEn ? 'Go Back' : '返回上一页'}
          </button>
        </div>
      </div>
    </div>
  );
}
