'use client';

import { useEffect, useState } from 'react';

const SPLASH_KEY = 'jackyun_desktop_boot_splash_shown_v1';

export default function DesktopBootSplash() {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'gone'>('gone');

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      if (sessionStorage.getItem(SPLASH_KEY) === '1') return;
      sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {
      // Proceed with splash even if sessionStorage is unavailable
    }
    setPhase('visible');
    const fadeTimer = window.setTimeout(() => setPhase('fading'), 950);
    const doneTimer = window.setTimeout(() => setPhase('gone'), 1400);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'gone') return null;

  return (
    <div
      role="presentation"
      onClick={() => setPhase('gone')}
      className={`fixed inset-0 z-[10000] flex flex-col items-center justify-center bg-[#070709] text-[#f4f4f5] transition-opacity duration-450 ease-out ${
        phase === 'fading' ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      {/* Subtle monochrome ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-[340px] w-[340px] rounded-full opacity-25 blur-3xl"
        style={{
          background: 'radial-gradient(circle, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 70%)',
        }}
      />

      <div
        className="relative grid h-20 w-20 place-items-center overflow-hidden rounded-[22px] border border-white/15 bg-[#121216] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
        style={{ animation: 'jySplashLogoIn 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards' }}
      >
        <img
          src="/Webicon.png"
          alt="JackYun"
          width={56}
          height={56}
          className="h-14 w-14 rounded-xl object-contain"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-10 bg-gradient-to-r from-transparent via-white/35 to-transparent"
          style={{ animation: 'jySplashSheen 820ms ease-in-out 220ms forwards' }}
        />
      </div>

      <div
        className="mt-5 text-center"
        style={{ animation: 'jySplashTextIn 460ms cubic-bezier(0.16, 1, 0.3, 1) 160ms both' }}
      >
        <div className="text-lg font-semibold tracking-[-0.025em] text-[#f4f4f5]">JackYun</div>
        <div className="mt-1 text-[11px] font-medium uppercase tracking-[0.22em] text-[#71717a]">
          Local-First Workspace
        </div>
      </div>
    </div>
  );
}
