'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

function numParam(params: Record<string, number | string | boolean> | undefined, key: string, fallback: number): number {
  const v = params?.[key];
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function LabSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  accent = '#6366f1',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  accent?: string;
  onChange: (v: number) => void;
}) {
  const displayVal = Number.isInteger(step) ? Math.round(value).toString() : value.toFixed(step < 0.1 ? 2 : 1);
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-zinc-300">{label}</span>
        <span className="font-mono text-xs font-semibold text-white">
          {displayVal}
          {unit ? <span className="ml-0.5 text-[11px] font-normal text-zinc-400">{unit}</span> : null}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ accentColor: accent }}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/12 outline-none"
      />
    </label>
  );
}

function LabMetric({
  label,
  value,
  sub,
  highlight = false,
}: {
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 ${
        highlight ? 'border-indigo-400/35 bg-indigo-500/12' : 'border-white/8 bg-white/[0.03]'
      }`}
    >
      <div className="text-[11px] font-medium text-zinc-400">{label}</div>
      <div className={`mt-0.5 font-mono text-base font-semibold tracking-tight ${highlight ? 'text-indigo-200' : 'text-zinc-100'}`}>
        {value}
      </div>
      {sub ? <div className="mt-0.5 text-[10.5px] text-zinc-500">{sub}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  8. Simple Harmonic Motion (SHM) Oscillator Lab                            */
/* -------------------------------------------------------------------------- */

export function ShmOscillatorLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initA = numParam(params, 'amplitude', 1.2);
  const initOmega = numParam(params, 'omega', 2.5);
  const initMass = numParam(params, 'mass', 1.0);
  const [amp, setAmp] = useState(initA);
  const [omega, setOmega] = useState(initOmega);
  const [mass, setMass] = useState(initMass);
  const [playing, setPlaying] = useState(true);
  const [t, setT] = useState(0);

  useEffect(() => {
    setAmp(initA);
    setOmega(initOmega);
    setMass(initMass);
    setT(0);
    setPlaying(true);
  }, [resetSignal, initA, initOmega, initMass]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setT((prev) => prev + dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const x = amp * Math.cos(omega * t);
  const v = -amp * omega * Math.sin(omega * t);
  const acc = -omega * omega * x;
  const kSpring = mass * omega * omega;
  const eTotal = 0.5 * kSpring * amp * amp;
  const ePot = 0.5 * kSpring * x * x;
  const eKin = Math.max(0, eTotal - ePot);
  const period = (2 * Math.PI) / omega;

  // Mass x position on spring (center 150, scale 44px per meter)
  const massX = 150 + (x / 2) * 84;
  // Build spring coils from x=28 to massX-16
  const springPath = useMemo(() => {
    const startX = 28;
    const endX = Math.max(52, massX - 16);
    const coils = 9;
    const pts = [`M ${startX} 92`];
    for (let i = 1; i <= coils; i += 1) {
      const px = startX + ((endX - startX) * (i - 0.5)) / coils;
      const py = i % 2 === 0 ? 78 : 106;
      pts.push(`L ${px.toFixed(1)} ${py}`);
    }
    pts.push(`L ${endX.toFixed(1)} 92`);
    return pts.join(' ');
  }, [massX]);

  // Displacement wave history
  const wavePath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const dt = (i / 120) * 4;
      const val = amp * Math.cos(omega * (t - dt));
      const sx = 285 + (i / 120) * 285;
      const sy = 92 - (val / 2) * 58;
      pts.push(`${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [amp, omega, t]);

  const keRatio = eTotal > 0 ? eKin / eTotal : 0;
  const peRatio = eTotal > 0 ? ePot / eTotal : 0;

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 185" className="h-auto w-full select-none">
          {/* Wall & Equilibrium */}
          <rect x="20" y="54" width="8" height="76" rx="2" fill="rgba(148,163,184,0.35)" />
          <line x1="150" y1="42" x2="150" y2="142" stroke="rgba(255,255,255,0.16)" strokeDasharray="3 3" />
          <path d={springPath} fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinejoin="round" />
          <rect x={massX - 16} y="74" width="32" height="36" rx="6" fill="rgba(99,102,241,0.3)" stroke="#818cf8" strokeWidth="2" />
          <text x={massX} y="96" textAnchor="middle" fill="#e0e7ff" fontSize="10.5" fontFamily="monospace">m</text>
          <text x="150" y="158" textAnchor="middle" fill="#64748b" fontSize="9.5">x = 0</text>

          {/* Waveform panel */}
          <rect x="275" y="24" width="308" height="136" rx="10" fill="rgba(255,255,255,0.02)" stroke="rgba(255,255,255,0.08)" />
          <line x1="285" y1="92" x2="572" y2="92" stroke="rgba(255,255,255,0.15)" />
          <path d={wavePath} fill="none" stroke="#38bdf8" strokeWidth="2.2" />
          <circle cx="285" cy={92 - (x / 2) * 58} r="4.5" fill="#34d399" stroke="#090c12" strokeWidth="1.5" />
          <text x="288" y="40" fill="#7dd3fc" fontSize="10" fontFamily="monospace">x(t) = A cos(ωt)</text>

          {/* Energy bars */}
          <rect x="20" y="168" width="110" height="7" rx="3.5" fill="rgba(255,255,255,0.08)" />
          <rect x="20" y="168" width={110 * keRatio} height="7" rx="3.5" fill="#34d399" />
          <text x="136" y="175" fill="#6ee7b7" fontSize="9.5" fontFamily="monospace">KE {(keRatio * 100).toFixed(0)}%</text>
          <rect x="200" y="168" width="110" height="7" rx="3.5" fill="rgba(255,255,255,0.08)" />
          <rect x="200" y="168" width={110 * peRatio} height="7" rx="3.5" fill="#fbbf24" />
          <text x="316" y="175" fill="#fde68a" fontSize="9.5" fontFamily="monospace">PE {(peRatio * 100).toFixed(0)}%</text>
        </svg>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/25 px-2.5 py-1 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/35"
        >
          <span className="material-icons-round text-[14px]">{playing ? 'pause' : 'play_arrow'}</span>
          <span>{playing ? (isEn ? 'Pause' : '暂停') : (isEn ? 'Play' : '播放')}</span>
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <LabSlider label={isEn ? 'Amplitude A' : '振幅 A'} value={amp} min={0.2} max={2} step={0.1} unit=" m" accent="#38bdf8" onChange={setAmp} />
        <LabSlider label={isEn ? 'Angular Freq ω' : '角频率 ω'} value={omega} min={0.5} max={6} step={0.1} unit=" rad/s" accent="#818cf8" onChange={setOmega} />
        <LabSlider label={isEn ? 'Mass m' : '质量 m'} value={mass} min={0.2} max={5} step={0.2} unit=" kg" accent="#34d399" onChange={setMass} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <LabMetric label={isEn ? 'Displacement x' : '瞬时位移 x'} value={`${x.toFixed(2)} m`} />
        <LabMetric label={isEn ? 'Velocity v' : '瞬时速度 v'} value={`${v.toFixed(2)} m/s`} />
        <LabMetric label={isEn ? 'Acceleration a' : '加速度 a = -ω²x'} value={`${acc.toFixed(2)} m/s²`} highlight />
        <LabMetric label={isEn ? 'Period T' : '周期 T'} value={`${period.toFixed(2)} s`} sub={`E = ${eTotal.toFixed(2)} J`} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  9. RC Charging / Discharging Circuit Lab                                  */
/* -------------------------------------------------------------------------- */

export function RcCircuitLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initR = numParam(params, 'r', 10); // kOhm
  const initC = numParam(params, 'c', 220); // uF
  const initV0 = numParam(params, 'v0', 12);
  const [rKOhm, setRKOhm] = useState(initR);
  const [cUF, setCUF] = useState(initC);
  const [v0, setV0] = useState(initV0);
  const [mode, setMode] = useState<'charge' | 'discharge'>('charge');
  const [tSec, setTSec] = useState(2.2);

  useEffect(() => {
    setRKOhm(initR);
    setCUF(initC);
    setV0(initV0);
    setMode('charge');
    setTSec(2.2);
  }, [resetSignal, initR, initC, initV0]);

  const tau = (rKOhm * 1000) * (cUF * 1e-6); // seconds
  const maxT = Math.max(1, tau * 5);
  const clampedT = Math.min(maxT, tSec);
  const vc = mode === 'charge' ? v0 * (1 - Math.exp(-clampedT / tau)) : v0 * Math.exp(-clampedT / tau);
  const currentMa = (v0 / rKOhm) * Math.exp(-clampedT / tau);

  const curvePath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const ti = (i / 120) * maxT;
      const vi = mode === 'charge' ? v0 * (1 - Math.exp(-ti / tau)) : v0 * Math.exp(-ti / tau);
      const sx = 46 + (ti / maxT) * 520;
      const sy = 166 - (vi / Math.max(1, v0)) * 132;
      pts.push(`${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [maxT, mode, v0, tau]);

  const tauX = 46 + (tau / maxT) * 520;
  const dotX = 46 + (clampedT / maxT) * 520;
  const dotY = 166 - (vc / Math.max(1, v0)) * 132;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5">
        {(['charge', 'discharge'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
              mode === m
                ? 'bg-indigo-500/30 text-indigo-200 ring-1 ring-indigo-400/50'
                : 'bg-white/5 text-zinc-400 hover:bg-white/10'
            }`}
          >
            {m === 'charge' ? (isEn ? 'Charging' : '电容充电') : (isEn ? 'Discharging' : '电容放电')}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 192" className="h-auto w-full select-none">
          <line x1="46" y1="166" x2="572" y2="166" stroke="rgba(255,255,255,0.22)" />
          <line x1="46" y1="26" x2="46" y2="166" stroke="rgba(255,255,255,0.22)" />
          {/* Time constant tau marker */}
          <line x1={tauX} y1="30" x2={tauX} y2="166" stroke="rgba(251,191,36,0.45)" strokeDasharray="4 3" />
          <text x={tauX + 5} y="42" fill="#fde68a" fontSize="10" fontFamily="monospace">τ = {tau.toFixed(2)}s ({mode === 'charge' ? '63.2%' : '36.8%'})</text>
          <path d={curvePath} fill="none" stroke="#38bdf8" strokeWidth="2.5" />
          <line x1={dotX} y1={dotY} x2={dotX} y2="166" stroke="rgba(52,211,153,0.4)" strokeDasharray="2 2" />
          <circle cx={dotX} cy={dotY} r="5" fill="#34d399" stroke="#090c12" strokeWidth="1.6" />
          <text x="568" y="183" textAnchor="end" fill="#94a3b8" fontSize="10">t (s)</text>
          <text x="52" y="22" fill="#94a3b8" fontSize="10">V_C (V)</text>
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <LabSlider label={isEn ? 'Resistance R' : '电阻 R'} value={rKOhm} min={1} max={100} step={1} unit=" kΩ" accent="#818cf8" onChange={setRKOhm} />
        <LabSlider label={isEn ? 'Capacitance C' : '电容 C'} value={cUF} min={10} max={1000} step={10} unit=" μF" accent="#38bdf8" onChange={setCUF} />
        <LabSlider label={isEn ? 'Supply Voltage V₀' : '电源电压 V₀'} value={v0} min={3} max={24} step={1} unit=" V" accent="#fbbf24" onChange={setV0} />
        <LabSlider label={isEn ? 'Inspect Time t' : '观测时刻 t'} value={clampedT} min={0} max={Number(maxT.toFixed(2))} step={Math.max(0.05, Number((maxT / 100).toFixed(2)))} unit=" s" accent="#34d399" onChange={setTSec} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <LabMetric label={isEn ? 'Time Constant τ = RC' : '时间常数 τ = RC'} value={`${tau.toFixed(2)} s`} highlight />
        <LabMetric label={isEn ? 'Capacitor V_C(t)' : '电容电压 V_C(t)'} value={`${vc.toFixed(2)} V`} sub={`${((vc / v0) * 100).toFixed(1)}% V₀`} />
        <LabMetric label={isEn ? 'Current I(t)' : '回路电流 I(t)'} value={`${currentMa.toFixed(2)} mA`} />
        <LabMetric label={isEn ? 'Stored Energy' : '电容储能'} value={`${(0.5 * cUF * 1e-6 * vc * vc * 1000).toFixed(2)} mJ`} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  10. Young's Double-Slit Interference Lab                                  */
/* -------------------------------------------------------------------------- */

function wavelengthToRgb(nm: number): string {
  if (nm < 440) return '#8b5cf6';
  if (nm < 490) return '#38bdf8';
  if (nm < 510) return '#2dd4bf';
  if (nm < 580) return '#4ade80';
  if (nm < 610) return '#facc15';
  if (nm < 645) return '#fb923c';
  return '#f43f5e';
}

export function DoubleSlitLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initLambda = numParam(params, 'lambda', 550); // nm
  const initD = numParam(params, 'd', 0.5); // mm
  const initL = numParam(params, 'L', 2.0); // m
  const [lambdaNm, setLambdaNm] = useState(initLambda);
  const [slitMm, setSlitMm] = useState(initD);
  const [screenM, setScreenM] = useState(initL);

  useEffect(() => {
    setLambdaNm(initLambda);
    setSlitMm(initD);
    setScreenM(initL);
  }, [resetSignal, initLambda, initD, initL]);

  const fringeMm = ((lambdaNm * 1e-9 * screenM) / (slitMm * 1e-3)) * 1000;
  const color = wavelengthToRgb(lambdaNm);

  const { intensityPath, stripes } = useMemo(() => {
    const pts: string[] = [];
    const bars: Array<{ x: number; opacity: number }> = [];
    const halfSpanMm = 12;
    for (let i = 0; i <= 180; i += 1) {
      const yMm = -halfSpanMm + (i / 180) * (halfSpanMm * 2);
      const beta = (Math.PI * yMm) / Math.max(0.2, fringeMm);
      const env = Math.exp(-(yMm * yMm) / 95);
      const intensity = Math.cos(beta) ** 2 * env;
      const sx = 30 + (i / 180) * 540;
      const sy = 112 - intensity * 82;
      pts.push(`${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`);
      if (i % 2 === 0) bars.push({ x: sx, opacity: intensity });
    }
    return { intensityPath: pts.join(' '), stripes: bars };
  }, [fringeMm]);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 180" className="h-auto w-full select-none">
          {/* Intensity curve */}
          <line x1="30" y1="112" x2="570" y2="112" stroke="rgba(255,255,255,0.18)" />
          <path d={intensityPath} fill="none" stroke={color} strokeWidth="2.3" />
          {/* Screen fringe band */}
          <rect x="30" y="126" width="540" height="34" rx="6" fill="#04060a" stroke="rgba(255,255,255,0.1)" />
          {stripes.map((s, idx) => (
            <rect key={idx} x={s.x - 3} y="127" width="6.5" height="32" fill={color} fillOpacity={Math.max(0.02, s.opacity * 0.95)} />
          ))}
          <text x="300" y="20" textAnchor="middle" fill="#cbd5e1" fontSize="10.5" fontFamily="monospace">
            Δy = λD / d = {fringeMm.toFixed(2)} mm  ({lambdaNm} nm)
          </text>
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <LabSlider label={isEn ? 'Wavelength λ' : '波长 λ'} value={lambdaNm} min={380} max={700} step={5} unit=" nm" accent={color} onChange={setLambdaNm} />
        <LabSlider label={isEn ? 'Slit Separation d' : '双缝间距 d'} value={slitMm} min={0.15} max={1.5} step={0.05} unit=" mm" accent="#818cf8" onChange={setSlitMm} />
        <LabSlider label={isEn ? 'Screen Distance D' : '双缝到屏距离 D'} value={screenM} min={0.5} max={4.0} step={0.1} unit=" m" accent="#38bdf8" onChange={setScreenM} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <LabMetric label={isEn ? 'Fringe Spacing Δy' : '条纹间距 Δy'} value={`${fringeMm.toFixed(2)} mm`} highlight />
        <LabMetric label={isEn ? 'Wavelength λ' : '光波长 λ'} value={`${lambdaNm} nm`} />
        <LabMetric label={isEn ? '1st Order Angle θ₁' : '一级明纹角 θ₁'} value={`${(((lambdaNm * 1e-9) / (slitMm * 1e-3)) * (180 / Math.PI)).toFixed(3)}°`} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  11. Normal Distribution & Z-Score Lab                                     */
/* -------------------------------------------------------------------------- */

function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-ax * ax);
  return sign * y;
}

function normalCdf(x: number, mu: number, sigma: number): number {
  return 0.5 * (1 + erfApprox((x - mu) / (sigma * Math.SQRT2)));
}

export function NormalDistributionLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initMu = numParam(params, 'mu', 0);
  const initSigma = numParam(params, 'sigma', 1);
  const initA = numParam(params, 'a', -1);
  const initB = numParam(params, 'b', 1);

  const [mu, setMu] = useState(initMu);
  const [sigma, setSigma] = useState(Math.max(0.3, initSigma));
  const [boundA, setBoundA] = useState(initA);
  const [boundB, setBoundB] = useState(initB);

  useEffect(() => {
    setMu(initMu);
    setSigma(Math.max(0.3, initSigma));
    setBoundA(initA);
    setBoundB(initB);
  }, [resetSignal, initMu, initSigma, initA, initB]);

  const lo = Math.min(boundA, boundB);
  const hi = Math.max(boundA, boundB);
  const prob = Math.max(0, normalCdf(hi, mu, sigma) - normalCdf(lo, mu, sigma));

  const xMin = -6;
  const xMax = 6;
  const pdf = (x: number) => Math.exp(-0.5 * ((x - mu) / sigma) ** 2) / (sigma * Math.sqrt(2 * Math.PI));
  const peakPdf = pdf(mu);
  const toX = (x: number) => 30 + ((x - xMin) / (xMax - xMin)) * 540;
  const toY = (val: number) => 166 - (val / Math.max(0.25, peakPdf * 1.15)) * 136;

  const { curvePath, shadePath } = useMemo(() => {
    const cPts: string[] = [];
    const sPts: string[] = [];
    for (let i = 0; i <= 180; i += 1) {
      const x = xMin + (i / 180) * (xMax - xMin);
      const sx = toX(x);
      const sy = toY(pdf(x));
      cPts.push(`${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`);
      if (x >= lo && x <= hi) {
        if (sPts.length === 0) sPts.push(`M ${toX(lo).toFixed(1)} 166 L ${toX(lo).toFixed(1)} ${toY(pdf(lo)).toFixed(1)}`);
        sPts.push(`L ${sx.toFixed(1)} ${sy.toFixed(1)}`);
      }
    }
    if (sPts.length > 0) sPts.push(`L ${toX(hi).toFixed(1)} ${toY(pdf(hi)).toFixed(1)} L ${toX(hi).toFixed(1)} 166 Z`);
    return { curvePath: cPts.join(' '), shadePath: sPts.join(' ') };
  }, [mu, sigma, lo, hi, peakPdf]);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 188" className="h-auto w-full select-none">
          <line x1="30" y1="166" x2="570" y2="166" stroke="rgba(255,255,255,0.22)" />
          {shadePath && <path d={shadePath} fill="rgba(99,102,241,0.34)" />}
          <path d={curvePath} fill="none" stroke="#38bdf8" strokeWidth="2.4" />
          <line x1={toX(mu)} y1="26" x2={toX(mu)} y2="166" stroke="rgba(255,255,255,0.22)" strokeDasharray="3 3" />
          <text x={toX(mu)} y="182" textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="monospace">μ={mu.toFixed(1)}</text>
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <LabSlider label={isEn ? 'Mean μ' : '均值 μ'} value={mu} min={-3} max={3} step={0.1} accent="#38bdf8" onChange={setMu} />
        <LabSlider label={isEn ? 'Std Dev σ' : '标准差 σ'} value={sigma} min={0.4} max={2.5} step={0.1} accent="#818cf8" onChange={setSigma} />
        <LabSlider label={isEn ? 'Lower Bound a' : '区间下界 a'} value={boundA} min={-5} max={5} step={0.1} accent="#34d399" onChange={setBoundA} />
        <LabSlider label={isEn ? 'Upper Bound b' : '区间上界 b'} value={boundB} min={-5} max={5} step={0.1} accent="#fbbf24" onChange={setBoundB} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <LabMetric label="P(a ≤ X ≤ b)" value={`${(prob * 100).toFixed(2)}%`} sub={prob.toFixed(4)} highlight />
        <LabMetric label="z(a)" value={((lo - mu) / sigma).toFixed(2)} />
        <LabMetric label="z(b)" value={((hi - mu) / sigma).toFixed(2)} />
        <LabMetric label={isEn ? 'Variance σ²' : '方差 σ²'} value={(sigma * sigma).toFixed(2)} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  12. Inclined Plane & Vector Forces Lab                                    */
/* -------------------------------------------------------------------------- */

export function VectorForcesLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initAngle = numParam(params, 'angle', 30);
  const initMass = numParam(params, 'mass', 5);
  const initMu = numParam(params, 'mu', 0.25);

  const [angle, setAngle] = useState(initAngle);
  const [mass, setMass] = useState(initMass);
  const [mu, setMu] = useState(initMu);

  useEffect(() => {
    setAngle(initAngle);
    setMass(initMass);
    setMu(initMu);
  }, [resetSignal, initAngle, initMass, initMu]);

  const g = 9.81;
  const rad = (angle * Math.PI) / 180;
  const weight = mass * g;
  const normal = weight * Math.cos(rad);
  const parallel = weight * Math.sin(rad);
  const maxFriction = mu * normal;
  const slipping = parallel > maxFriction;
  const friction = slipping ? maxFriction : parallel;
  const netForce = Math.max(0, parallel - friction);
  const acc = netForce / mass;

  // Center of block on ramp
  const cx = 310;
  const cy = 108;
  const scale = 1.1;

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 198" className="h-auto w-full select-none">
          {/* Ramp rotated around center */}
          <g transform={`translate(${cx}, ${cy}) rotate(${-angle})`}>
            <line x1="-180" y1="22" x2="180" y2="22" stroke="rgba(148,163,184,0.5)" strokeWidth="3" />
            <rect x="-22" y="-14" width="44" height="36" rx="5" fill="rgba(99,102,241,0.28)" stroke="#818cf8" strokeWidth="2" />
            {/* Normal force N */}
            <line x1="0" y1="-14" x2="0" y2={-14 - Math.min(68, normal * scale)} stroke="#38bdf8" strokeWidth="2.4" />
            <text x="8" y={-18 - Math.min(60, normal * scale)} fill="#7dd3fc" fontSize="10" fontFamily="monospace">N</text>
            {/* Friction f (up ramp) */}
            <line x1="22" y1="4" x2={22 + Math.min(80, friction * scale)} y2="4" stroke="#fbbf24" strokeWidth="2.4" />
            <text x={28 + Math.min(80, friction * scale)} y="8" fill="#fde68a" fontSize="10" fontFamily="monospace">f</text>
            {/* Parallel component mg sinθ (down ramp) */}
            <line x1="-22" y1="4" x2={-22 - Math.min(90, parallel * scale)} y2="4" stroke="#f472b6" strokeWidth="2.4" />
            <text x={-36 - Math.min(90, parallel * scale)} y="8" fill="#f9a8d4" fontSize="10" fontFamily="monospace">mg sinθ</text>
          </g>
          {/* Vertical Gravity mg (always straight down) */}
          <line x1={cx} y1={cy} x2={cx} y2={cy + Math.min(76, weight * scale)} stroke="#34d399" strokeWidth="2.4" strokeDasharray="4 2" />
          <text x={cx + 8} y={cy + Math.min(74, weight * scale)} fill="#6ee7b7" fontSize="10" fontFamily="monospace">mg = {weight.toFixed(1)} N</text>
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <LabSlider label={isEn ? 'Incline Angle θ' : '斜面倾角 θ'} value={angle} min={0} max={65} step={1} unit="°" accent="#818cf8" onChange={setAngle} />
        <LabSlider label={isEn ? 'Mass m' : '物体质量 m'} value={mass} min={1} max={20} step={0.5} unit=" kg" accent="#34d399" onChange={setMass} />
        <LabSlider label={isEn ? 'Friction μ' : '摩擦因数 μ'} value={mu} min={0} max={1.0} step={0.05} accent="#fbbf24" onChange={setMu} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <LabMetric label={isEn ? 'Status' : '运动状态'} value={slipping ? (isEn ? 'Accelerating' : '加速下滑') : (isEn ? 'Static' : '静止平衡')} highlight />
        <LabMetric label={isEn ? 'Acceleration a' : '加速度 a'} value={`${acc.toFixed(2)} m/s²`} sub={`F_net = ${netForce.toFixed(1)} N`} />
        <LabMetric label={isEn ? 'Normal N' : '支持力 N'} value={`${normal.toFixed(1)} N`} />
        <LabMetric label={isEn ? 'Friction f' : '摩擦力 f'} value={`${friction.toFixed(1)} N`} sub={`f_max = ${maxFriction.toFixed(1)} N`} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Inline Interactive Quiz Card (```jackyun-quiz / ```quiz)                  */
/* -------------------------------------------------------------------------- */

export interface QuizQuestionItem {
  question: string;
  options: string[];
  answerIndex: number;
  explanation?: string;
}

export interface QuizSpec {
  title?: string;
  questions: QuizQuestionItem[];
}

export function parseInteractiveQuizSpec(raw: string): QuizSpec | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```[a-zA-Z0-9_-]*\s*/, '')
    .replace(/```\s*$/, '')
    .trim();
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned.replace(/,\s*([}\]])/g, '$1')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const rawQs = Array.isArray(parsed.questions)
      ? parsed.questions
      : typeof parsed.question === 'string' && Array.isArray(parsed.options)
        ? [parsed]
        : [];
    const questions: QuizQuestionItem[] = rawQs
      .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object' && typeof (q as Record<string, unknown>).question === 'string' && Array.isArray((q as Record<string, unknown>).options)))
      .map((q) => ({
        question: String(q.question),
        options: (q.options as unknown[]).map((o) => String(o)),
        answerIndex: typeof q.answerIndex === 'number' ? q.answerIndex : Number(q.answer ?? 0),
        explanation: typeof q.explanation === 'string' ? q.explanation : undefined,
      }));
    if (questions.length === 0) return null;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : undefined,
      questions,
    };
  } catch {
    return null;
  }
}

export function DesktopInteractiveQuiz({
  rawJson,
  streaming = false,
}: {
  rawJson: string;
  streaming?: boolean;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const spec = useMemo(() => parseInteractiveQuizSpec(rawJson), [rawJson]);
  const [selected, setSelected] = useState<Record<number, number>>({});

  if (!spec) {
    if (streaming) {
      return (
        <div className="my-3 flex items-center gap-2.5 rounded-2xl border border-indigo-400/25 bg-[#0d1017]/95 px-4 py-3.5 text-xs text-zinc-300">
          <span className="material-icons-round animate-spin text-[16px] text-indigo-400">autorenew</span>
          <span>{isEn ? 'Preparing interactive quiz…' : '正在生成交互式随堂测验…'}</span>
        </div>
      );
    }
    return null;
  }

  const answeredCount = Object.keys(selected).length;
  const correctCount = spec.questions.reduce(
    (acc, q, idx) => (selected[idx] === q.answerIndex ? acc + 1 : acc),
    0,
  );

  return (
    <div className="not-prose my-3 overflow-hidden rounded-2xl border border-white/12 bg-[#0d1017] text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.35)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30">
            <span className="material-icons-round text-[15px]">quiz</span>
          </span>
          <span className="text-[13px] font-semibold text-white">
            {spec.title || (isEn ? 'Interactive Check-In Quiz' : '交互式知识点自测')}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span className="rounded-full bg-white/8 px-2.5 py-0.5 font-mono text-zinc-300">
            {correctCount}/{spec.questions.length}
          </span>
          {answeredCount > 0 && (
            <button
              type="button"
              onClick={() => setSelected({})}
              className="rounded-lg bg-white/5 px-2 py-0.5 text-zinc-300 hover:bg-white/12 hover:text-white"
            >
              {isEn ? 'Retry' : '重做'}
            </button>
          )}
        </div>
      </div>

      <div className="space-y-4 p-4">
        {spec.questions.map((q, qIdx) => {
          const picked = selected[qIdx];
          const hasPicked = picked !== undefined;
          return (
            <div key={qIdx} className="space-y-2 rounded-xl border border-white/8 bg-white/[0.02] p-3.5">
              <div className="text-[13px] font-medium leading-relaxed text-zinc-100">
                {spec.questions.length > 1 ? `${qIdx + 1}. ` : ''}{q.question}
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {q.options.map((opt, oIdx) => {
                  const isCorrect = oIdx === q.answerIndex;
                  const isPicked = picked === oIdx;
                  let cls = 'border-white/10 bg-white/[0.03] text-zinc-200 hover:bg-white/[0.08]';
                  if (hasPicked) {
                    if (isCorrect) cls = 'border-emerald-400/50 bg-emerald-500/18 text-emerald-200';
                    else if (isPicked) cls = 'border-rose-400/50 bg-rose-500/18 text-rose-200';
                    else cls = 'border-white/6 bg-white/[0.015] text-zinc-500';
                  }
                  return (
                    <button
                      key={oIdx}
                      type="button"
                      disabled={hasPicked}
                      onClick={() => setSelected((prev) => ({ ...prev, [qIdx]: oIdx }))}
                      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-all ${cls}`}
                    >
                      <span className="mt-0.5 font-mono text-[11px] font-semibold opacity-75">
                        {String.fromCharCode(65 + oIdx)}.
                      </span>
                      <span className="flex-1 leading-relaxed">{opt}</span>
                    </button>
                  );
                })}
              </div>
              {hasPicked && q.explanation && (
                <div className="mt-2 rounded-lg border border-indigo-400/20 bg-indigo-500/10 px-3 py-2 text-[11.5px] leading-relaxed text-indigo-100">
                  <span className="mr-1.5 font-semibold text-indigo-300">
                    {picked === q.answerIndex
                      ? (isEn ? 'Correct:' : '回答正确：')
                      : (isEn ? 'Explanation:' : '解析：')}
                  </span>
                  {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Offline Zero-Dependency Mermaid Flowchart Renderer (```mermaid)           */
/* -------------------------------------------------------------------------- */

interface MermaidNode {
  id: string;
  label: string;
  shape: 'rect' | 'round' | 'diamond';
}

interface MermaidEdge {
  from: string;
  to: string;
  label?: string;
}

function parseNodeToken(token: string): MermaidNode | null {
  const t = token.trim();
  if (!t) return null;
  const mRect = t.match(/^([A-Za-z0-9_]+)\s*\[([^\]]+)\]$/);
  if (mRect) return { id: mRect[1], label: mRect[2].replace(/^["']|["']$/g, '').trim(), shape: 'rect' };
  const mRound = t.match(/^([A-Za-z0-9_]+)\s*\(([^)]+)\)$/);
  if (mRound) return { id: mRound[1], label: mRound[2].replace(/^["']|["']$/g, '').trim(), shape: 'round' };
  const mDia = t.match(/^([A-Za-z0-9_]+)\s*\{([^}]+)\}$/);
  if (mDia) return { id: mDia[1], label: mDia[2].replace(/^["']|["']$/g, '').trim(), shape: 'diamond' };
  const mBare = t.match(/^([A-Za-z0-9_]+)$/);
  if (mBare) return { id: mBare[1], label: mBare[1], shape: 'rect' };
  return null;
}

function parseSimpleMermaid(code: string): { direction: 'TD' | 'LR'; nodes: MermaidNode[]; edges: MermaidEdge[] } | null {
  const lines = String(code || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/%%.*$/, '').trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  let direction: 'TD' | 'LR' = 'TD';
  const nodeMap = new Map<string, MermaidNode>();
  const edges: MermaidEdge[] = [];

  const upsert = (n: MermaidNode) => {
    const existing = nodeMap.get(n.id);
    if (!existing || (existing.label === existing.id && n.label !== n.id)) {
      nodeMap.set(n.id, n);
    }
  };

  for (const line of lines) {
    const dirMatch = line.match(/^(?:graph|flowchart)\s+(TD|TB|LR|RL)\b/i);
    if (dirMatch) {
      const d = dirMatch[1].toUpperCase();
      direction = d === 'LR' || d === 'RL' ? 'LR' : 'TD';
      continue;
    }
    if (/^(?:subgraph|end|classDef|class|style|linkStyle)\b/i.test(line)) continue;

    // Match A -->|label| B  or  A -- label --> B  or  A --> B
    const edgeMatch = line.match(/^(.+?)\s*(?:-->|-.->|==>)\s*(?:\|([^|]+)\|\s*)?(.+)$/) ||
      line.match(/^(.+?)\s*--\s*([^->]+?)\s*-->\s*(.+)$/);
    if (edgeMatch) {
      const lhs = parseNodeToken(edgeMatch[1]);
      const rhs = parseNodeToken(edgeMatch[3]);
      if (lhs && rhs) {
        upsert(lhs);
        upsert(rhs);
        edges.push({ from: lhs.id, to: rhs.id, label: edgeMatch[2]?.trim() || undefined });
      }
      continue;
    }
    const single = parseNodeToken(line.replace(/;$/, ''));
    if (single) upsert(single);
  }

  if (nodeMap.size === 0) return null;
  return { direction, nodes: Array.from(nodeMap.values()), edges };
}

export function DesktopMermaidDiagram({
  code,
  streaming = false,
}: {
  code: string;
  streaming?: boolean;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [showSource, setShowSource] = useState(false);

  const graph = useMemo(() => parseSimpleMermaid(code), [code]);

  const layout = useMemo(() => {
    if (!graph) return null;
    const { direction, nodes, edges } = graph;
    // Compute topological layers via BFS from roots
    const inDeg = new Map<string, number>();
    const adj = new Map<string, string[]>();
    for (const n of nodes) {
      inDeg.set(n.id, 0);
      adj.set(n.id, []);
    }
    for (const e of edges) {
      adj.get(e.from)?.push(e.to);
      inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
    }
    const level = new Map<string, number>();
    const queue = nodes.filter((n) => (inDeg.get(n.id) || 0) === 0).map((n) => n.id);
    if (queue.length === 0 && nodes.length > 0) queue.push(nodes[0].id);
    for (const id of queue) level.set(id, 0);

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const curLvl = level.get(cur) || 0;
      for (const nxt of adj.get(cur) || []) {
        if (!level.has(nxt)) {
          level.set(nxt, curLvl + 1);
          queue.push(nxt);
        }
      }
    }
    for (const n of nodes) {
      if (!level.has(n.id)) level.set(n.id, 0);
    }

    const groups = new Map<number, MermaidNode[]>();
    for (const n of nodes) {
      const lv = level.get(n.id) || 0;
      if (!groups.has(lv)) groups.set(lv, []);
      groups.get(lv)!.push(n);
    }
    const maxLv = Math.max(0, ...Array.from(groups.keys()));
    const maxPerRow = Math.max(1, ...Array.from(groups.values()).map((g) => g.length));

    const nodeW = 148;
    const nodeH = 44;
    const gapX = direction === 'LR' ? 62 : 28;
    const gapY = direction === 'LR' ? 28 : 54;
    const pad = 32;

    const coords = new Map<string, { x: number; y: number }>();
    let svgW = 400;
    let svgH = 200;

    if (direction === 'TD') {
      svgW = Math.max(420, maxPerRow * nodeW + (maxPerRow - 1) * gapX + pad * 2);
      svgH = Math.max(160, (maxLv + 1) * nodeH + maxLv * gapY + pad * 2);
      for (let lv = 0; lv <= maxLv; lv += 1) {
        const row = groups.get(lv) || [];
        const rowW = row.length * nodeW + Math.max(0, row.length - 1) * gapX;
        const startX = (svgW - rowW) / 2;
        row.forEach((n, idx) => {
          coords.set(n.id, {
            x: startX + idx * (nodeW + gapX) + nodeW / 2,
            y: pad + lv * (nodeH + gapY) + nodeH / 2,
          });
        });
      }
    } else {
      svgW = Math.max(460, (maxLv + 1) * nodeW + maxLv * gapX + pad * 2);
      svgH = Math.max(170, maxPerRow * nodeH + (maxPerRow - 1) * gapY + pad * 2);
      for (let lv = 0; lv <= maxLv; lv += 1) {
        const col = groups.get(lv) || [];
        const colH = col.length * nodeH + Math.max(0, col.length - 1) * gapY;
        const startY = (svgH - colH) / 2;
        col.forEach((n, idx) => {
          coords.set(n.id, {
            x: pad + lv * (nodeW + gapX) + nodeW / 2,
            y: startY + idx * (nodeH + gapY) + nodeH / 2,
          });
        });
      }
    }

    return { direction, nodes, edges, coords, nodeW, nodeH, svgW, svgH };
  }, [graph]);

  if (!layout) {
    if (streaming) {
      return (
        <div className="my-3 flex items-center gap-2.5 rounded-2xl border border-indigo-400/25 bg-[#0d1017]/95 px-4 py-3.5 text-xs text-zinc-300">
          <span className="material-icons-round animate-spin text-[16px] text-indigo-400">autorenew</span>
          <span>{isEn ? 'Rendering diagram…' : '正在生成流程图…'}</span>
        </div>
      );
    }
    return (
      <pre className="my-3 overflow-x-auto rounded-xl border border-zinc-800 bg-[#0d1117] p-3.5 font-mono text-xs text-zinc-300">
        {code}
      </pre>
    );
  }

  return (
    <div className="not-prose my-3 overflow-hidden rounded-2xl border border-white/12 bg-[#0d1017] text-zinc-100 shadow-sm">
      <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-4 py-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
          <span className="material-icons-round text-[15px] text-sky-400">account_tree</span>
          <span>{isEn ? 'Flowchart Diagram' : '流程图 / 结构图'}</span>
        </span>
        <button
          type="button"
          onClick={() => setShowSource((v) => !v)}
          className="rounded-lg bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/12 hover:text-white"
        >
          {showSource ? (isEn ? 'Diagram' : '查看图形') : (isEn ? 'Source' : '查看源码')}
        </button>
      </div>
      <div className="overflow-x-auto p-3">
        {showSource ? (
          <pre className="!m-0 overflow-auto rounded-xl border border-white/8 bg-[#080a0f] p-3 font-mono text-xs text-zinc-300">
            {code}
          </pre>
        ) : (
          <svg viewBox={`0 0 ${layout.svgW} ${layout.svgH}`} className="mx-auto h-auto max-w-full select-none">
            <defs>
              <marker id="jyMermaidArrow" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
                <polygon points="0 0, 8 3.5, 0 7" fill="#818cf8" />
              </marker>
            </defs>
            {layout.edges.map((e, idx) => {
              const p1 = layout.coords.get(e.from);
              const p2 = layout.coords.get(e.to);
              if (!p1 || !p2) return null;
              const isTd = layout.direction === 'TD';
              const x1 = isTd ? p1.x : p1.x + layout.nodeW / 2;
              const y1 = isTd ? p1.y + layout.nodeH / 2 : p1.y;
              const x2 = isTd ? p2.x : p2.x - layout.nodeW / 2 - 4;
              const y2 = isTd ? p2.y - layout.nodeH / 2 - 4 : p2.y;
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              return (
                <g key={idx}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#818cf8" strokeWidth="1.6" markerEnd="url(#jyMermaidArrow)" />
                  {e.label && (
                    <g>
                      <rect x={mx - 28} y={my - 9} width="56" height="17" rx="4" fill="#0d1017" stroke="rgba(129,140,248,0.35)" />
                      <text x={mx} y={my + 3} textAnchor="middle" fill="#c7d2fe" fontSize="9.5">
                        {e.label.slice(0, 12)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
            {layout.nodes.map((n) => {
              const pt = layout.coords.get(n.id);
              if (!pt) return null;
              const hw = layout.nodeW / 2;
              const hh = layout.nodeH / 2;
              return (
                <g key={n.id}>
                  {n.shape === 'diamond' ? (
                    <polygon
                      points={`${pt.x},${pt.y - hh - 4} ${pt.x + hw},${pt.y} ${pt.x},${pt.y + hh + 4} ${pt.x - hw},${pt.y}`}
                      fill="rgba(251,191,36,0.12)"
                      stroke="#fbbf24"
                      strokeWidth="1.5"
                    />
                  ) : (
                    <rect
                      x={pt.x - hw}
                      y={pt.y - hh}
                      width={layout.nodeW}
                      height={layout.nodeH}
                      rx={n.shape === 'round' ? 22 : 10}
                      fill="rgba(99,102,241,0.14)"
                      stroke="#818cf8"
                      strokeWidth="1.5"
                    />
                  )}
                  <text x={pt.x} y={pt.y + 4} textAnchor="middle" fill="#f1f5f9" fontSize="11" fontWeight="500">
                    {n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}

