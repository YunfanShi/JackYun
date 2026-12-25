'use client';

import { useEffect, useState } from 'react';

const SPLASH_KEY = 'jackyun_desktop_boot_splash_v2';

export default function DesktopBootSplash() {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'gone'>('gone');

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    const url = new URL(window.location.href);
    // Never block remote LAN browsers or /m mobile app with a Mac desktop boot splash
    const isLocalDesktop = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (!isLocalDesktop || url.pathname.startsWith('/m')) return;
    const forcedByBoot = url.searchParams.get('jy_boot') === '1';
    if (forcedByBoot) {
      url.searchParams.delete('jy_boot');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } else {
      try {
        if (sessionStorage.getItem(SPLASH_KEY) === '1') return;
      } catch {
        // Proceed
      }
    }
    try {
      sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {}

    setPhase('visible');
    const fadeTimer = window.setTimeout(() => setPhase('fading'), 1250);
    const doneTimer = window.setTimeout(() => setPhase('gone'), 1750);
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
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483000,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#070709',
        color: '#f4f4f5',
        opacity: phase === 'fading' ? 0 : 1,
        pointerEvents: phase === 'fading' ? 'none' : 'auto',
        transition: 'opacity 480ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          width: 380,
          height: 380,
          borderRadius: '9999px',
          background: 'radial-gradient(circle, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 70%)',
          filter: 'blur(40px)',
          pointerEvents: 'none',
        }}
      />

      <div
        style={{
          position: 'relative',
          width: 88,
          height: 88,
          borderRadius: 24,
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          backgroundColor: '#121216',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: '0 28px 80px rgba(0,0,0,0.72)',
          animation: 'jySplashLogoIn 560ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
        }}
      >
        <img
          src="/Webicon.png"
          alt="JackYun"
          width={60}
          height={60}
          style={{ width: 60, height: 60, borderRadius: 14, objectFit: 'contain' }}
        />
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: '0 auto 0 0',
            width: 44,
            background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.38), transparent)',
            animation: 'jySplashSheen 900ms ease-in-out 260ms forwards',
            pointerEvents: 'none',
          }}
        />
      </div>

      <div
        style={{
          marginTop: 22,
          textAlign: 'center',
          animation: 'jySplashTextIn 500ms cubic-bezier(0.16, 1, 0.3, 1) 180ms both',
        }}
      >
        <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.03em', color: '#f4f4f5' }}>
          JackYun
        </div>
        <div
          style={{
            marginTop: 6,
            fontSize: 11,
            fontWeight: 500,
            letterSpacing: '0.24em',
            textTransform: 'uppercase',
            color: '#71717a',
          }}
        >
          Desktop Workspace
        </div>
      </div>
    </div>
  );
}
