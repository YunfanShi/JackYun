'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '@/components/language-provider';
import {
  DoubleSlitLab,
  NormalDistributionLab,
  RcCircuitLab,
  ShmOscillatorLab,
  VectorForcesLab,
} from './desktop-interactive-labs-ext';

export type BuiltinVizType =
  | 'malus_law'
  | 'doppler_effect'
  | 'wave_superposition'
  | 'function_transform'
  | 'projectile_motion'
  | 'derivative_tangent'
  | 'shm_oscillator'
  | 'rc_circuit'
  | 'double_slit'
  | 'normal_distribution'
  | 'vector_forces'
  | 'generic_formula';

export interface GenericSliderDef {
  id: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  value?: number;
  unit?: string;
}

export interface GenericOutputDef {
  label: string;
  expr: string;
  unit?: string;
  precision?: number;
  highlight?: boolean;
}

export interface GenericPlotDef {
  xVar: string;
  expr: string;
  xLabel?: string;
  yLabel?: string;
  minX?: number;
  maxX?: number;
}

export interface InteractiveVizSpec {
  type: BuiltinVizType;
  title?: string;
  subtitle?: string;
  formula?: string;
  hint?: string;
  params?: Record<string, number | string | boolean>;
  sliders?: GenericSliderDef[];
  outputs?: GenericOutputDef[];
  plot?: GenericPlotDef;
}

/* -------------------------------------------------------------------------- */
/*  Safe Recursive-Descent Math Expression Evaluator (zero eval / Function)   */
/* -------------------------------------------------------------------------- */

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  sinh: (x) => Math.sinh(x),
  cosh: (x) => Math.cosh(x),
  tanh: (x) => Math.tanh(x),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  abs: (x) => Math.abs(x),
  exp: (x) => Math.exp(x),
  ln: (x) => Math.log(x),
  log: (x) => Math.log10(x),
  log10: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  pow: (a, b) => Math.pow(a, b),
  rad: (deg) => (deg * Math.PI) / 180,
  deg: (rad) => (rad * 180) / Math.PI,
};

export function evaluateSafeMathExpr(expr: string, vars: Record<string, number>): number {
  const input = String(expr || '').trim();
  if (!input) return NaN;
  let pos = 0;

  const skipWs = () => {
    while (pos < input.length && /\s/.test(input[pos])) pos += 1;
  };

  const peek = () => {
    skipWs();
    return input[pos] || '';
  };

  const parseExpression = (): number => {
    let left = parseTerm();
    while (true) {
      const ch = peek();
      if (ch === '+') {
        pos += 1;
        left += parseTerm();
      } else if (ch === '-') {
        pos += 1;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (true) {
      const ch = peek();
      if (ch === '*') {
        pos += 1;
        left *= parsePower();
      } else if (ch === '/') {
        pos += 1;
        const r = parsePower();
        left = r === 0 ? NaN : left / r;
      } else if (ch === '%') {
        pos += 1;
        const r = parsePower();
        left = r === 0 ? NaN : left % r;
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    skipWs();
    if (input[pos] === '^') {
      pos += 1;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    if (input[pos] === '*' && input[pos + 1] === '*') {
      pos += 2;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    const ch = peek();
    if (ch === '+') {
      pos += 1;
      return parseUnary();
    }
    if (ch === '-') {
      pos += 1;
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const ch = peek();
    if (ch === '(') {
      pos += 1;
      const val = parseExpression();
      if (peek() === ')') pos += 1;
      return val;
    }
    if (/[0-9.]/.test(ch)) {
      const start = pos;
      while (pos < input.length && /[0-9.]/.test(input[pos])) pos += 1;
      if (input[pos] === 'e' || input[pos] === 'E') {
        pos += 1;
        if (input[pos] === '+' || input[pos] === '-') pos += 1;
        while (pos < input.length && /[0-9]/.test(input[pos])) pos += 1;
      }
      return Number(input.slice(start, pos));
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = pos;
      while (pos < input.length && /[a-zA-Z0-9_]/.test(input[pos])) pos += 1;
      const ident = input.slice(start, pos);
      const lower = ident.toLowerCase();
      if (peek() === '(') {
        pos += 1;
        const args: number[] = [];
        if (peek() !== ')') {
          args.push(parseExpression());
          while (peek() === ',') {
            pos += 1;
            args.push(parseExpression());
          }
        }
        if (peek() === ')') pos += 1;
        const fn = MATH_FUNCS[lower];
        return fn ? fn(...args) : NaN;
      }
      if (Object.prototype.hasOwnProperty.call(vars, ident)) return vars[ident];
      if (Object.prototype.hasOwnProperty.call(vars, lower)) return vars[lower];
      if (lower === 'pi') return Math.PI;
      if (lower === 'e') return Math.E;
      return NaN;
    }
    return NaN;
  };

  try {
    const result = parseExpression();
    return Number.isFinite(result) ? result : NaN;
  } catch {
    return NaN;
  }
}

/* -------------------------------------------------------------------------- */
/*  Spec Parsing with Forgiving JSON Repair                                   */
/* -------------------------------------------------------------------------- */

const TYPE_ALIASES: Record<string, BuiltinVizType> = {
  malus: 'malus_law',
  malus_law: 'malus_law',
  polarization: 'malus_law',
  doppler: 'doppler_effect',
  doppler_effect: 'doppler_effect',
  wave: 'wave_superposition',
  waves: 'wave_superposition',
  interference: 'wave_superposition',
  superposition: 'wave_superposition',
  wave_superposition: 'wave_superposition',
  function: 'function_transform',
  transform: 'function_transform',
  transformation: 'function_transform',
  function_transform: 'function_transform',
  graph: 'function_transform',
  projectile: 'projectile_motion',
  projectile_motion: 'projectile_motion',
  kinematics: 'projectile_motion',
  derivative: 'derivative_tangent',
  tangent: 'derivative_tangent',
  calculus: 'derivative_tangent',
  derivative_tangent: 'derivative_tangent',
  shm: 'shm_oscillator',
  shm_oscillator: 'shm_oscillator',
  oscillator: 'shm_oscillator',
  harmonic: 'shm_oscillator',
  rc: 'rc_circuit',
  rc_circuit: 'rc_circuit',
  capacitor: 'rc_circuit',
  double_slit: 'double_slit',
  young: 'double_slit',
  slit: 'double_slit',
  normal: 'normal_distribution',
  normal_distribution: 'normal_distribution',
  gaussian: 'normal_distribution',
  zscore: 'normal_distribution',
  forces: 'vector_forces',
  incline: 'vector_forces',
  inclined_plane: 'vector_forces',
  vector_forces: 'vector_forces',
  formula: 'generic_formula',
  generic: 'generic_formula',
  calculator: 'generic_formula',
  generic_formula: 'generic_formula',
};

export function parseInteractiveVizSpec(raw: string): InteractiveVizSpec | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```[a-zA-Z0-9_-]*\s*/, '')
    .replace(/```\s*$/, '')
    .trim();
  if (!cleaned) return null;

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    // Attempt forgiving repair for trailing commas
    try {
      const repaired = cleaned.replace(/,\s*([}\]])/g, '$1');
      parsed = JSON.parse(repaired) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const rawType = String(parsed.type || parsed.kind || parsed.lab || 'generic_formula')
    .toLowerCase()
    .trim()
    .replace(/[-\s]+/g, '_');
  const resolvedType = TYPE_ALIASES[rawType] || (Array.isArray(parsed.sliders) ? 'generic_formula' : null);
  if (!resolvedType) return null;

  return {
    type: resolvedType,
    title: typeof parsed.title === 'string' ? parsed.title : undefined,
    subtitle: typeof parsed.subtitle === 'string' ? parsed.subtitle : undefined,
    formula: typeof parsed.formula === 'string' ? parsed.formula : undefined,
    hint: typeof parsed.hint === 'string' ? parsed.hint : undefined,
    params: parsed.params && typeof parsed.params === 'object' ? (parsed.params as Record<string, number | string | boolean>) : undefined,
    sliders: Array.isArray(parsed.sliders) ? (parsed.sliders as GenericSliderDef[]) : undefined,
    outputs: Array.isArray(parsed.outputs) ? (parsed.outputs as GenericOutputDef[]) : undefined,
    plot: parsed.plot && typeof parsed.plot === 'object' ? (parsed.plot as GenericPlotDef) : undefined,
  };
}

function numParam(params: Record<string, number | string | boolean> | undefined, key: string, fallback: number): number {
  const v = params?.[key];
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function strParam(params: Record<string, number | string | boolean> | undefined, key: string, fallback: string): string {
  const v = params?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

/* -------------------------------------------------------------------------- */
/*  Shared Obsidian Slider & Metric Primitives                                */
/* -------------------------------------------------------------------------- */

function VizSlider({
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
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/12 outline-none transition-opacity hover:opacity-100"
      />
      <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
        <span>{min}{unit}</span>
        <span>{max}{unit}</span>
      </div>
    </label>
  );
}

function MetricCard({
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
        highlight
          ? 'border-indigo-400/35 bg-indigo-500/12'
          : 'border-white/8 bg-white/[0.03]'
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
/*  1. Malus's Law (Polarization) Lab                                         */
/* -------------------------------------------------------------------------- */

function MalusLawLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initAngle = numParam(params, 'angle', 45);
  const initI0 = numParam(params, 'i0', 100);
  const [angle, setAngle] = useState(initAngle);
  const [i0, setI0] = useState(initI0);

  useEffect(() => {
    setAngle(initAngle);
    setI0(initI0);
  }, [resetSignal, initAngle, initI0]);

  const rad = (angle * Math.PI) / 180;
  const cosVal = Math.cos(rad);
  const ratio = cosVal * cosVal;
  const transmitted = i0 * ratio;

  // Build input wave (vertical) and output wave (scaled by |cos θ|)
  const inputWavePath = useMemo(() => {
    const pts: string[] = [];
    for (let x = 0; x <= 140; x += 2) {
      const y = 95 - Math.sin((x / 140) * Math.PI * 4) * 34;
      pts.push(`${x === 0 ? 'M' : 'L'} ${(86 + x).toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, []);

  const outputWavePath = useMemo(() => {
    const amp = 34 * Math.abs(cosVal);
    const pts: string[] = [];
    for (let x = 0; x <= 150; x += 2) {
      const y = 95 - Math.sin((x / 150) * Math.PI * 4) * amp;
      pts.push(`${x === 0 ? 'M' : 'L'} ${(272 + x).toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [cosVal]);

  // Mini cos^2(theta) curve
  const cos2CurvePath = useMemo(() => {
    const pts: string[] = [];
    for (let deg = 0; deg <= 180; deg += 3) {
      const x = 445 + (deg / 180) * 125;
      const r = Math.cos((deg * Math.PI) / 180);
      const y = 148 - r * r * 92;
      pts.push(`${deg === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, []);

  const dotX = 445 + (angle / 180) * 125;
  const dotY = 148 - ratio * 92;

  // Analyzer axis line endpoints centered at (252, 95)
  const axisDx = Math.sin(rad) * 44;
  const axisDy = -Math.cos(rad) * 44;

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 190" className="h-auto w-full select-none">
          <defs>
            <linearGradient id="jyMalusBeam" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0.95" />
            </linearGradient>
          </defs>
          {/* Optical axis */}
          <line x1="20" y1="95" x2="424" y2="95" stroke="rgba(255,255,255,0.14)" strokeDasharray="4 4" />

          {/* Light source */}
          <circle cx="38" cy="95" r="16" fill="rgba(56,189,248,0.14)" stroke="#38bdf8" strokeWidth="1.5" />
          <circle cx="38" cy="95" r="6" fill="#7dd3fc" />
          <text x="38" y="132" textAnchor="middle" fill="#94a3b8" fontSize="10">
            {isEn ? 'Source' : '偏振光源'}
          </text>

          {/* Polarizer 1 (fixed 0 deg) */}
          <rect x="74" y="42" width="12" height="106" rx="4" fill="rgba(99,102,241,0.18)" stroke="#818cf8" strokeWidth="1.4" />
          <line x1="80" y1="50" x2="80" y2="140" stroke="#c7d2fe" strokeWidth="2" />
          <text x="80" y="166" textAnchor="middle" fill="#a5b4fc" fontSize="10">P₁ (0°)</text>

          {/* Incident polarized wave */}
          <path d={inputWavePath} fill="none" stroke="url(#jyMalusBeam)" strokeWidth="2.2" />
          <text x="156" y="42" textAnchor="middle" fill="#7dd3fc" fontSize="10.5" fontFamily="monospace">
            I₀ = {i0.toFixed(0)}
          </text>

          {/* Analyzer 2 (rotatable) */}
          <ellipse cx="252" cy="95" rx="22" ry="52" fill="rgba(168,85,247,0.12)" stroke="#a78bfa" strokeWidth="1.5" />
          <line x1={252 - axisDx} y1={95 - axisDy} x2={252 + axisDx} y2={95 + axisDy} stroke="#f0abfc" strokeWidth="2.4" strokeLinecap="round" />
          <text x="252" y="166" textAnchor="middle" fill="#d8b4fe" fontSize="10">
            P₂ ({angle}°)
          </text>

          {/* Transmitted wave */}
          <path
            d={outputWavePath}
            fill="none"
            stroke="#34d399"
            strokeWidth={Math.max(1.2, 2.6 * Math.abs(cosVal))}
            strokeOpacity={Math.max(0.18, ratio)}
          />
          <text x="347" y="42" textAnchor="middle" fill="#6ee7b7" fontSize="10.5" fontFamily="monospace">
            I = {transmitted.toFixed(1)} ({(ratio * 100).toFixed(1)}%)
          </text>

          {/* Mini cos^2(theta) graph */}
          <rect x="434" y="28" width="150" height="140" rx="10" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.08)" />
          <line x1="445" y1="148" x2="572" y2="148" stroke="rgba(255,255,255,0.22)" />
          <line x1="445" y1="50" x2="445" y2="148" stroke="rgba(255,255,255,0.22)" />
          <path d={cos2CurvePath} fill="none" stroke="#818cf8" strokeWidth="2" />
          <line x1={dotX} y1={dotY} x2={dotX} y2="148" stroke="rgba(52,211,153,0.45)" strokeDasharray="2 2" />
          <circle cx={dotX} cy={dotY} r="4.5" fill="#34d399" stroke="#090c12" strokeWidth="1.5" />
          <text x="508" y="43" textAnchor="middle" fill="#cbd5e1" fontSize="10" fontFamily="monospace">
            I / I₀ = cos²θ
          </text>
          <text x="445" y="161" textAnchor="middle" fill="#64748b" fontSize="9">0°</text>
          <text x="507" y="161" textAnchor="middle" fill="#64748b" fontSize="9">90°</text>
          <text x="570" y="161" textAnchor="middle" fill="#64748b" fontSize="9">180°</text>
        </svg>
      </div>

      {/* Angle quick presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-zinc-400">{isEn ? 'Presets:' : '典型角度：'}</span>
        {[0, 30, 45, 60, 90, 120, 180].map((deg) => (
          <button
            key={deg}
            type="button"
            onClick={() => setAngle(deg)}
            className={`rounded-lg px-2 py-1 font-mono text-[11px] transition-colors ${
              angle === deg
                ? 'bg-indigo-500/30 font-semibold text-indigo-200 ring-1 ring-indigo-400/50'
                : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {deg}°
          </button>
        ))}
      </div>

      {/* Controls */}
      <div className="grid gap-4 sm:grid-cols-2">
        <VizSlider
          label={isEn ? 'Polarizer Angle θ' : '偏振轴夹角 θ'}
          value={angle}
          min={0}
          max={180}
          step={1}
          unit="°"
          accent="#818cf8"
          onChange={setAngle}
        />
        <VizSlider
          label={isEn ? 'Incident Intensity I₀' : '入射光强 I₀'}
          value={i0}
          min={10}
          max={200}
          step={5}
          unit=" W/m²"
          accent="#38bdf8"
          onChange={setI0}
        />
      </div>

      {/* Live metrics */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricCard label={isEn ? 'Angle θ' : '夹角 θ'} value={`${angle}°`} sub={`${rad.toFixed(2)} rad`} />
        <MetricCard label="cos θ" value={cosVal.toFixed(3)} sub={`cos²θ = ${ratio.toFixed(3)}`} />
        <MetricCard label={isEn ? 'Transmitted Ratio' : '透射光强比例'} value={`${(ratio * 100).toFixed(1)}%`} highlight />
        <MetricCard label={isEn ? 'Transmitted I' : '透射光强 I'} value={`${transmitted.toFixed(1)}`} sub="W/m²" />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  2. Doppler Effect Animated Lab                                            */
/* -------------------------------------------------------------------------- */

function DopplerEffectLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initMach = numParam(params, 'mach', 0.45);
  const initFs = numParam(params, 'fs', 440);
  const [mach, setMach] = useState(Math.max(-0.85, Math.min(0.85, initMach)));
  const [fs, setFs] = useState(initFs);
  const [playing, setPlaying] = useState(true);
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    setMach(Math.max(-0.85, Math.min(0.85, initMach)));
    setFs(initFs);
    setPlaying(true);
  }, [resetSignal, initMach, initFs]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setPhase((p) => (p + dt * 1.45) % 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const vSound = 340;
  const vs = mach * vSound;
  const fRight = fs * (vSound / (vSound - vs));
  const fLeft = fs * (vSound / (vSound + vs));
  const lambda0 = vSound / fs;
  const lambdaRight = vSound / fRight;
  const lambdaLeft = vSound / fLeft;

  const sourceX = 300;
  const sourceY = 96;
  const ringCount = 7;

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 192" className="h-auto w-full select-none">
          {/* Concentric shifted wavefronts */}
          {Array.from({ length: ringCount }).map((_, idx) => {
            const age = idx + phase;
            const r = age * 28;
            const cx = sourceX - mach * r;
            const opacity = Math.max(0.08, 1 - age / (ringCount + 0.5));
            return (
              <circle
                key={idx}
                cx={cx}
                cy={sourceY}
                r={r}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.6"
                strokeOpacity={opacity}
              />
            );
          })}

          {/* Observer Left */}
          <circle cx="52" cy={sourceY} r="9" fill="rgba(168,85,247,0.22)" stroke="#c084fc" strokeWidth="1.6" />
          <text x="52" y="128" textAnchor="middle" fill="#d8b4fe" fontSize="10">
            {isEn ? 'Observer A' : '观察者 A'}
          </text>
          <text x="52" y="143" textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="monospace">
            {fLeft.toFixed(0)} Hz
          </text>

          {/* Observer Right */}
          <circle cx="548" cy={sourceY} r="9" fill="rgba(52,211,153,0.22)" stroke="#34d399" strokeWidth="1.6" />
          <text x="548" y="128" textAnchor="middle" fill="#6ee7b7" fontSize="10">
            {isEn ? 'Observer B' : '观察者 B'}
          </text>
          <text x="548" y="143" textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="monospace">
            {fRight.toFixed(0)} Hz
          </text>

          {/* Moving source */}
          <circle cx={sourceX} cy={sourceY} r="8" fill="#818cf8" stroke="#e0e7ff" strokeWidth="1.8" />
          {Math.abs(mach) > 0.03 && (
            <line
              x1={sourceX}
              y1={sourceY}
              x2={sourceX + mach * 54}
              y2={sourceY}
              stroke="#fbbf24"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          )}
          <text x={sourceX} y="24" textAnchor="middle" fill="#e2e8f0" fontSize="10.5" fontFamily="monospace">
            v_s = {vs >= 0 ? '+' : ''}{vs.toFixed(0)} m/s ({mach >= 0 ? '→' : '←'} {Math.abs(mach).toFixed(2)}v)
          </text>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/25 px-2.5 py-1 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/35"
          >
            <span className="material-icons-round text-[14px]">{playing ? 'pause' : 'play_arrow'}</span>
            <span>{playing ? (isEn ? 'Pause' : '暂停') : (isEn ? 'Play' : '播放')}</span>
          </button>
          {[0, 0.3, 0.6, 0.85, -0.5].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMach(m)}
              className={`rounded-lg px-2 py-1 font-mono text-[11px] ${
                Math.abs(mach - m) < 0.02
                  ? 'bg-white/15 text-white'
                  : 'bg-white/5 text-zinc-400 hover:bg-white/10'
              }`}
            >
              {m === 0 ? (isEn ? 'Static' : '静止') : `${m > 0 ? '+' : ''}${m}v`}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <VizSlider
          label={isEn ? 'Source Velocity (v_s / v)' : '波源速度比 v_s / v'}
          value={mach}
          min={-0.85}
          max={0.85}
          step={0.05}
          unit=" v"
          accent="#fbbf24"
          onChange={setMach}
        />
        <VizSlider
          label={isEn ? 'Source Frequency f_s' : '波源频率 f_s'}
          value={fs}
          min={100}
          max={1000}
          step={10}
          unit=" Hz"
          accent="#38bdf8"
          onChange={setFs}
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricCard label={isEn ? 'Observer A (Left)' : '观察者 A（左）'} value={`${fLeft.toFixed(1)} Hz`} sub={`λ = ${lambdaLeft.toFixed(2)} m`} />
        <MetricCard label={isEn ? 'Observer B (Right)' : '观察者 B（右）'} value={`${fRight.toFixed(1)} Hz`} sub={`λ = ${lambdaRight.toFixed(2)} m`} highlight />
        <MetricCard label={isEn ? 'Rest Wavelength' : '静止波长 λ₀'} value={`${lambda0.toFixed(2)} m`} sub="v = 340 m/s" />
        <MetricCard label={isEn ? 'Shift Ratio (B/A)' : '频移比 (B/A)'} value={`${(fRight / fLeft).toFixed(2)}×`} sub={`Mach ${Math.abs(mach).toFixed(2)}`} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  3. Wave Superposition & Interference Lab                                  */
/* -------------------------------------------------------------------------- */

function WaveSuperpositionLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initA1 = numParam(params, 'a1', 1);
  const initA2 = numParam(params, 'a2', 1);
  const initPhase = numParam(params, 'phase', 0);
  const initFreqRatio = numParam(params, 'freqRatio', 1);

  const [a1, setA1] = useState(initA1);
  const [a2, setA2] = useState(initA2);
  const [phaseDeg, setPhaseDeg] = useState(initPhase);
  const [freqRatio, setFreqRatio] = useState(initFreqRatio);

  useEffect(() => {
    setA1(initA1);
    setA2(initA2);
    setPhaseDeg(initPhase);
    setFreqRatio(initFreqRatio);
  }, [resetSignal, initA1, initA2, initPhase, initFreqRatio]);

  const phaseRad = (phaseDeg * Math.PI) / 180;

  const { p1, p2, pSum, maxAmp } = useMemo(() => {
    const w1: string[] = [];
    const w2: string[] = [];
    const ws: string[] = [];
    let peak = 0;
    const scaleY = 30;
    const midY = 100;
    for (let i = 0; i <= 240; i += 1) {
      const t = (i / 240) * Math.PI * 6;
      const x = 24 + (i / 240) * 552;
      const y1 = a1 * Math.sin(t);
      const y2 = a2 * Math.sin(t * freqRatio + phaseRad);
      const ys = y1 + y2;
      peak = Math.max(peak, Math.abs(ys));
      w1.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${(midY - y1 * scaleY).toFixed(1)}`);
      w2.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${(midY - y2 * scaleY).toFixed(1)}`);
      ws.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${(midY - ys * scaleY).toFixed(1)}`);
    }
    return { p1: w1.join(' '), p2: w2.join(' '), pSum: ws.join(' '), maxAmp: peak };
  }, [a1, a2, phaseRad, freqRatio]);

  const statusText = useMemo(() => {
    if (Math.abs(freqRatio - 1) > 0.04) return isEn ? 'Beat / Modulation' : '拍频 / 频率调制';
    if (phaseDeg % 360 === 0) return isEn ? 'Constructive' : '完全相长干涉';
    if (Math.abs((phaseDeg % 360) - 180) <= 5) return isEn ? 'Destructive' : '完全相消干涉';
    return isEn ? 'Partial Interference' : '部分干涉叠加';
  }, [freqRatio, phaseDeg, isEn]);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 200" className="h-auto w-full select-none">
          <line x1="24" y1="100" x2="576" y2="100" stroke="rgba(255,255,255,0.16)" />
          <path d={p1} fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="4 3" strokeOpacity="0.7" />
          <path d={p2} fill="none" stroke="#c084fc" strokeWidth="1.5" strokeDasharray="4 3" strokeOpacity="0.7" />
          <path d={pSum} fill="none" stroke="#34d399" strokeWidth="2.6" />
          {/* Legend */}
          <g fontSize="10" fontFamily="monospace">
            <line x1="30" y1="18" x2="48" y2="18" stroke="#38bdf8" strokeWidth="2" strokeDasharray="3 2" />
            <text x="54" y="21" fill="#7dd3fc">y₁</text>
            <line x1="88" y1="18" x2="106" y2="18" stroke="#c084fc" strokeWidth="2" strokeDasharray="3 2" />
            <text x="112" y="21" fill="#d8b4fe">y₂</text>
            <line x1="146" y1="18" x2="164" y2="18" stroke="#34d399" strokeWidth="2.6" />
            <text x="170" y="21" fill="#6ee7b7">y₁ + y₂</text>
          </g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { label: isEn ? 'Constructive (0°)' : '相长干涉 0°', phase: 0, f: 1 },
          { label: isEn ? 'Destructive (180°)' : '相消干涉 180°', phase: 180, f: 1 },
          { label: isEn ? 'Quadrature (90°)' : '正交 90°', phase: 90, f: 1 },
          { label: isEn ? 'Beats (1.2×)' : '拍频 Beats', phase: 0, f: 1.2 },
        ].map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setPhaseDeg(p.phase);
              setFreqRatio(p.f);
            }}
            className="rounded-lg bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/12 hover:text-white"
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <VizSlider label={isEn ? 'Phase Difference Δφ' : '相位差 Δφ'} value={phaseDeg} min={0} max={360} step={5} unit="°" accent="#34d399" onChange={setPhaseDeg} />
        <VizSlider label={isEn ? 'Frequency Ratio f₂/f₁' : '频率比 f₂ / f₁'} value={freqRatio} min={0.5} max={2} step={0.05} unit="×" accent="#c084fc" onChange={setFreqRatio} />
        <VizSlider label={isEn ? 'Amplitude A₁' : '波 1 振幅 A₁'} value={a1} min={0.2} max={1.5} step={0.1} accent="#38bdf8" onChange={setA1} />
        <VizSlider label={isEn ? 'Amplitude A₂' : '波 2 振幅 A₂'} value={a2} min={0.2} max={1.5} step={0.1} accent="#a78bfa" onChange={setA2} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <MetricCard label={isEn ? 'Interference Mode' : '叠加状态'} value={statusText} highlight />
        <MetricCard label={isEn ? 'Resultant Peak' : '合成最大振幅'} value={maxAmp.toFixed(2)} sub={`A₁+A₂ = ${(a1 + a2).toFixed(1)}`} />
        <MetricCard label={isEn ? 'Phase Δφ' : '相位差 Δφ'} value={`${phaseDeg}°`} sub={`${(phaseDeg / 180).toFixed(2)}π rad`} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  4. Function Transformation Lab y = a * f(b(x - c)) + d                    */
/* -------------------------------------------------------------------------- */

const BASE_FUNCS: Array<{ id: string; label: string; fn: (x: number) => number }> = [
  { id: 'sin', label: 'sin(x)', fn: (x) => Math.sin(x) },
  { id: 'cos', label: 'cos(x)', fn: (x) => Math.cos(x) },
  { id: 'quadratic', label: 'x²', fn: (x) => x * x },
  { id: 'cubic', label: 'x³', fn: (x) => x * x * x * 0.25 },
  { id: 'exp', label: 'eˣ', fn: (x) => Math.exp(x * 0.6) },
  { id: 'abs', label: '|x|', fn: (x) => Math.abs(x) },
];

function FunctionTransformLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initFn = strParam(params, 'fn', 'sin');
  const initA = numParam(params, 'a', 1.5);
  const initB = numParam(params, 'b', 1);
  const initC = numParam(params, 'c', 0);
  const initD = numParam(params, 'd', 0);

  const [fnId, setFnId] = useState(BASE_FUNCS.some((f) => f.id === initFn) ? initFn : 'sin');
  const [a, setA] = useState(initA);
  const [b, setB] = useState(initB);
  const [c, setC] = useState(initC);
  const [d, setD] = useState(initD);

  useEffect(() => {
    setFnId(BASE_FUNCS.some((f) => f.id === initFn) ? initFn : 'sin');
    setA(initA);
    setB(initB);
    setC(initC);
    setD(initD);
  }, [resetSignal, initFn, initA, initB, initC, initD]);

  const activeFn = BASE_FUNCS.find((f) => f.id === fnId) || BASE_FUNCS[0];

  const { basePath, transPath } = useMemo(() => {
    const xMin = -6;
    const xMax = 6;
    const yMin = -4;
    const yMax = 4;
    const toSvgX = (x: number) => 30 + ((x - xMin) / (xMax - xMin)) * 540;
    const toSvgY = (y: number) => 200 - ((y - yMin) / (yMax - yMin)) * 180;

    const build = (evalFn: (x: number) => number) => {
      const segs: string[] = [];
      let penDown = false;
      for (let i = 0; i <= 260; i += 1) {
        const x = xMin + (i / 260) * (xMax - xMin);
        const y = evalFn(x);
        if (!Number.isFinite(y) || y < yMin - 2 || y > yMax + 2) {
          penDown = false;
          continue;
        }
        const sx = toSvgX(x).toFixed(1);
        const sy = toSvgY(Math.max(yMin - 1, Math.min(yMax + 1, y))).toFixed(1);
        segs.push(`${penDown ? 'L' : 'M'} ${sx} ${sy}`);
        penDown = true;
      }
      return segs.join(' ');
    };

    return {
      basePath: build((x) => activeFn.fn(x)),
      transPath: build((x) => a * activeFn.fn(b * (x - c)) + d),
    };
  }, [activeFn, a, b, c, d]);

  const refX = 30 + ((c - -6) / 12) * 540;
  const refY = 200 - ((d - -4) / 8) * 180;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {BASE_FUNCS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFnId(f.id)}
            className={`rounded-lg px-2.5 py-1 font-mono text-xs transition-colors ${
              fnId === f.id
                ? 'bg-indigo-500/30 font-semibold text-indigo-200 ring-1 ring-indigo-400/50'
                : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            f(x) = {f.label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 220" className="h-auto w-full select-none">
          {/* Grid */}
          {[-4, -2, 0, 2, 4].map((gx) => {
            const x = 30 + ((gx + 6) / 12) * 540;
            return <line key={`gx-${gx}`} x1={x} y1="20" x2={x} y2="200" stroke={gx === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.06)'} />;
          })}
          {[-2, 0, 2].map((gy) => {
            const y = 200 - ((gy + 4) / 8) * 180;
            return <line key={`gy-${gy}`} x1="30" y1={y} x2="570" y2={y} stroke={gy === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.06)'} />;
          })}

          {/* Original f(x) */}
          <path d={basePath} fill="none" stroke="rgba(148,163,184,0.45)" strokeWidth="1.6" strokeDasharray="5 4" />
          {/* Transformed g(x) */}
          <path d={transPath} fill="none" stroke="#38bdf8" strokeWidth="2.6" />
          {/* Shift anchor (c, d) */}
          <circle cx={Math.max(30, Math.min(570, refX))} cy={Math.max(20, Math.min(200, refY))} r="4.5" fill="#f472b6" stroke="#090c12" strokeWidth="1.5" />

          <text x="42" y="34" fill="#94a3b8" fontSize="10" fontFamily="monospace">
            --- f(x) = {activeFn.label}
          </text>
          <text x="42" y="48" fill="#7dd3fc" fontSize="10.5" fontFamily="monospace">
            ─── g(x) = {a.toFixed(1)}·f({b.toFixed(1)}(x {c >= 0 ? '-' : '+'} {Math.abs(c).toFixed(1)})) {d >= 0 ? '+' : '-'} {Math.abs(d).toFixed(1)}
          </text>
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <VizSlider label={isEn ? 'Vertical Scale a' : '纵向拉伸 / 翻转 a'} value={a} min={-3} max={3} step={0.1} accent="#38bdf8" onChange={setA} />
        <VizSlider label={isEn ? 'Horizontal Scale b' : '横向压缩 b'} value={b} min={0.25} max={3} step={0.05} accent="#818cf8" onChange={setB} />
        <VizSlider label={isEn ? 'Horizontal Shift c' : '水平平移 c'} value={c} min={-4} max={4} step={0.2} accent="#f472b6" onChange={setC} />
        <VizSlider label={isEn ? 'Vertical Shift d' : '垂直平移 d'} value={d} min={-3} max={3} step={0.2} accent="#34d399" onChange={setD} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  5. Projectile Motion Lab                                                  */
/* -------------------------------------------------------------------------- */

function ProjectileMotionLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initV0 = numParam(params, 'v0', 24);
  const initAngle = numParam(params, 'angle', 45);
  const initG = numParam(params, 'g', 9.81);
  const initH0 = numParam(params, 'h0', 0);

  const [v0, setV0] = useState(initV0);
  const [angle, setAngle] = useState(initAngle);
  const [g, setG] = useState(initG);
  const [h0, setH0] = useState(initH0);
  const [tRatio, setTRatio] = useState(0.5);

  useEffect(() => {
    setV0(initV0);
    setAngle(initAngle);
    setG(initG);
    setH0(initH0);
    setTRatio(0.5);
  }, [resetSignal, initV0, initAngle, initG, initH0]);

  const rad = (angle * Math.PI) / 180;
  const vx = v0 * Math.cos(rad);
  const vy0 = v0 * Math.sin(rad);
  const tFlight = (vy0 + Math.sqrt(vy0 * vy0 + 2 * g * h0)) / g;
  const range = vx * tFlight;
  const maxHeight = h0 + (vy0 * vy0) / (2 * g);

  const tCurr = tRatio * tFlight;
  const xCurr = vx * tCurr;
  const yCurr = Math.max(0, h0 + vy0 * tCurr - 0.5 * g * tCurr * tCurr);
  const vyCurr = vy0 - g * tCurr;
  const speedCurr = Math.sqrt(vx * vx + vyCurr * vyCurr);

  const maxXScale = Math.max(20, range * 1.12);
  const maxYScale = Math.max(10, maxHeight * 1.25);
  const toSvgX = (x: number) => 36 + (x / maxXScale) * 530;
  const toSvgY = (y: number) => 176 - (y / maxYScale) * 146;

  const trajPath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 100; i += 1) {
      const t = (i / 100) * tFlight;
      const x = vx * t;
      const y = Math.max(0, h0 + vy0 * t - 0.5 * g * t * t);
      pts.push(`${i === 0 ? 'M' : 'L'} ${toSvgX(x).toFixed(1)} ${toSvgY(y).toFixed(1)}`);
    }
    return pts.join(' ');
  }, [tFlight, vx, vy0, h0, g, maxXScale, maxYScale]);

  const bx = toSvgX(xCurr);
  const by = toSvgY(yCurr);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 200" className="h-auto w-full select-none">
          {/* Ground */}
          <line x1="24" y1="176" x2="576" y2="176" stroke="rgba(255,255,255,0.24)" strokeWidth="1.5" />
          {/* Launch pedestal if h0 > 0 */}
          {h0 > 0 && (
            <rect x="28" y={toSvgY(h0)} width="12" height={176 - toSvgY(h0)} fill="rgba(148,163,184,0.25)" />
          )}
          {/* Trajectory */}
          <path d={trajPath} fill="none" stroke="#818cf8" strokeWidth="2.2" strokeDasharray="5 3" />
          {/* Velocity vectors at current t */}
          <line x1={bx} y1={by} x2={bx + vx * 1.4} y2={by} stroke="#38bdf8" strokeWidth="2" />
          <line x1={bx} y1={by} x2={bx} y2={by - vyCurr * 1.4} stroke="#fbbf24" strokeWidth="2" />
          {/* Ball */}
          <circle cx={bx} cy={by} r="6" fill="#34d399" stroke="#090c12" strokeWidth="1.6" />
          <text x={Math.min(520, bx + 10)} y={Math.max(24, by - 10)} fill="#e2e8f0" fontSize="10" fontFamily="monospace">
            t={tCurr.toFixed(2)}s | v={speedCurr.toFixed(1)} m/s
          </text>
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <VizSlider label={isEn ? 'Initial Speed v₀' : '初速度 v₀'} value={v0} min={5} max={50} step={1} unit=" m/s" accent="#818cf8" onChange={setV0} />
        <VizSlider label={isEn ? 'Launch Angle θ' : '抛射角 θ'} value={angle} min={0} max={85} step={1} unit="°" accent="#38bdf8" onChange={setAngle} />
        <VizSlider label={isEn ? 'Time Scrub t / T' : '飞行进度 t / T'} value={tRatio} min={0} max={1} step={0.02} accent="#34d399" onChange={setTRatio} />
        <VizSlider label={isEn ? 'Gravity g' : '重力加速度 g'} value={g} min={1.6} max={24.8} step={0.1} unit=" m/s²" accent="#fbbf24" onChange={setG} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricCard label={isEn ? 'Horizontal Range R' : '水平射程 R'} value={`${range.toFixed(1)} m`} highlight />
        <MetricCard label={isEn ? 'Max Height H' : '最大高度 H'} value={`${maxHeight.toFixed(1)} m`} />
        <MetricCard label={isEn ? 'Flight Time T' : '飞行时间 T'} value={`${tFlight.toFixed(2)} s`} />
        <MetricCard label={isEn ? 'Velocity (vₓ, vᵧ)' : '瞬时速度 (vₓ, vᵧ)'} value={`(${vx.toFixed(1)}, ${vyCurr.toFixed(1)})`} sub="m/s" />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  6. Derivative & Tangent Slope Lab                                         */
/* -------------------------------------------------------------------------- */

const CALC_FUNCS: Array<{ id: string; label: string; f: (x: number) => number; df: (x: number) => number }> = [
  { id: 'quad', label: 'x²', f: (x) => 0.4 * x * x - 1, df: (x) => 0.8 * x },
  { id: 'cubic', label: '0.2x³ - x', f: (x) => 0.2 * x * x * x - x, df: (x) => 0.6 * x * x - 1 },
  { id: 'sin', label: '2 sin(x)', f: (x) => 2 * Math.sin(x), df: (x) => 2 * Math.cos(x) },
  { id: 'exp', label: 'e^(0.5x)', f: (x) => Math.exp(0.5 * x) - 1, df: (x) => 0.5 * Math.exp(0.5 * x) },
];

function DerivativeTangentLab({
  params,
  resetSignal,
  isEn,
}: {
  params?: Record<string, number | string | boolean>;
  resetSignal: number;
  isEn: boolean;
}) {
  const initFn = strParam(params, 'fn', 'cubic');
  const initX0 = numParam(params, 'x0', 1);
  const [fnId, setFnId] = useState(CALC_FUNCS.some((c) => c.id === initFn) ? initFn : 'cubic');
  const [x0, setX0] = useState(initX0);
  const [h, setH] = useState(1.0);

  useEffect(() => {
    setFnId(CALC_FUNCS.some((c) => c.id === initFn) ? initFn : 'cubic');
    setX0(initX0);
    setH(1.0);
  }, [resetSignal, initFn, initX0]);

  const item = CALC_FUNCS.find((c) => c.id === fnId) || CALC_FUNCS[0];
  const y0 = item.f(x0);
  const slope = item.df(x0);
  const y1 = item.f(x0 + h);
  const secantSlope = (y1 - y0) / h;

  const toSvgX = (x: number) => 30 + ((x + 4) / 8) * 540;
  const toSvgY = (y: number) => 200 - ((y + 3.5) / 7) * 180;

  const curvePath = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 200; i += 1) {
      const x = -4 + (i / 200) * 8;
      const y = item.f(x);
      pts.push(`${i === 0 ? 'M' : 'L'} ${toSvgX(x).toFixed(1)} ${toSvgY(Math.max(-4.5, Math.min(4.5, y))).toFixed(1)}`);
    }
    return pts.join(' ');
  }, [item]);

  // Tangent line segment around x0
  const tx1 = x0 - 1.8;
  const ty1 = y0 + slope * (tx1 - x0);
  const tx2 = x0 + 1.8;
  const ty2 = y0 + slope * (tx2 - x0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {CALC_FUNCS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setFnId(c.id)}
            className={`rounded-lg px-2.5 py-1 font-mono text-xs ${
              fnId === c.id
                ? 'bg-indigo-500/30 font-semibold text-indigo-200 ring-1 ring-indigo-400/50'
                : 'bg-white/5 text-zinc-400 hover:bg-white/10'
            }`}
          >
            f(x) = {c.label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
        <svg viewBox="0 0 600 220" className="h-auto w-full select-none">
          <line x1="30" y1={toSvgY(0)} x2="570" y2={toSvgY(0)} stroke="rgba(255,255,255,0.22)" />
          <line x1={toSvgX(0)} y1="20" x2={toSvgX(0)} y2="200" stroke="rgba(255,255,255,0.22)" />
          <path d={curvePath} fill="none" stroke="#818cf8" strokeWidth="2.4" />
          {/* Secant line */}
          <line
            x1={toSvgX(x0)}
            y1={toSvgY(y0)}
            x2={toSvgX(x0 + h)}
            y2={toSvgY(y1)}
            stroke="#fbbf24"
            strokeWidth="1.6"
            strokeDasharray="4 3"
          />
          {/* Tangent line */}
          <line x1={toSvgX(tx1)} y1={toSvgY(ty1)} x2={toSvgX(tx2)} y2={toSvgY(ty2)} stroke="#34d399" strokeWidth="2.2" />
          <circle cx={toSvgX(x0)} cy={toSvgY(y0)} r="5" fill="#34d399" stroke="#090c12" strokeWidth="1.6" />
          <circle cx={toSvgX(x0 + h)} cy={toSvgY(y1)} r="4" fill="#fbbf24" stroke="#090c12" strokeWidth="1.4" />
        </svg>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <VizSlider label={isEn ? 'Point x₀' : '切点横坐标 x₀'} value={x0} min={-3} max={3} step={0.1} accent="#34d399" onChange={setX0} />
        <VizSlider label={isEn ? 'Secant Step h' : '割线增量 h → 0'} value={h} min={0.05} max={2} step={0.05} accent="#fbbf24" onChange={setH} />
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <MetricCard label="f(x₀)" value={y0.toFixed(2)} sub={`x₀ = ${x0.toFixed(1)}`} />
        <MetricCard label={isEn ? "Tangent Slope f'(x₀)" : "切线斜率 f'(x₀)"} value={slope.toFixed(3)} highlight />
        <MetricCard label={isEn ? 'Secant Δy/Δx' : '割线斜率 Δy/Δx'} value={secantSlope.toFixed(3)} sub={`h = ${h.toFixed(2)}`} />
        <MetricCard label={isEn ? 'Error |sec - tan|' : '逼近误差'} value={Math.abs(secantSlope - slope).toFixed(3)} />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  7. Generic AI-Driven Formula & Plot Lab                                   */
/* -------------------------------------------------------------------------- */

function GenericFormulaLab({
  spec,
  resetSignal,
  isEn,
}: {
  spec: InteractiveVizSpec;
  resetSignal: number;
  isEn: boolean;
}) {
  const sliders = useMemo(() => (Array.isArray(spec.sliders) ? spec.sliders : []), [spec.sliders]);
  const outputs = useMemo(() => (Array.isArray(spec.outputs) ? spec.outputs : []), [spec.outputs]);

  const initialValues = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of sliders) {
      map[s.id] = typeof s.value === 'number' && Number.isFinite(s.value) ? s.value : (s.min + s.max) / 2;
    }
    return map;
  }, [sliders]);

  const [values, setValues] = useState<Record<string, number>>(initialValues);

  useEffect(() => {
    setValues(initialValues);
  }, [resetSignal, initialValues]);

  const plotData = useMemo(() => {
    if (!spec.plot?.xVar || !spec.plot?.expr) return null;
    const xSlider = sliders.find((s) => s.id === spec.plot?.xVar);
    const minX = spec.plot.minX ?? xSlider?.min ?? 0;
    const maxX = spec.plot.maxX ?? xSlider?.max ?? 10;
    if (maxX <= minX) return null;

    const pts: Array<{ x: number; y: number }> = [];
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i <= 120; i += 1) {
      const x = minX + (i / 120) * (maxX - minX);
      const y = evaluateSafeMathExpr(spec.plot.expr, { ...values, [spec.plot.xVar]: x });
      if (Number.isFinite(y)) {
        pts.push({ x, y });
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    if (pts.length < 2 || !Number.isFinite(minY) || !Number.isFinite(maxY)) return null;
    if (Math.abs(maxY - minY) < 1e-6) {
      minY -= 1;
      maxY += 1;
    }
    const padY = (maxY - minY) * 0.12;
    const loY = minY - padY;
    const hiY = maxY + padY;
    const toX = (x: number) => 42 + ((x - minX) / (maxX - minX)) * 524;
    const toY = (y: number) => 172 - ((y - loY) / (hiY - loY)) * 144;

    const path = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.x).toFixed(1)} ${toY(p.y).toFixed(1)}`).join(' ');
    const currX = values[spec.plot.xVar] ?? (minX + maxX) / 2;
    const currY = evaluateSafeMathExpr(spec.plot.expr, values);
    return {
      path,
      minX,
      maxX,
      loY,
      hiY,
      dotX: toX(currX),
      dotY: Number.isFinite(currY) ? toY(currY) : null,
      currY,
    };
  }, [spec.plot, sliders, values]);

  return (
    <div className="space-y-4">
      {plotData && (
        <div className="overflow-hidden rounded-xl border border-white/8 bg-[#090c12] p-2">
          <svg viewBox="0 0 600 196" className="h-auto w-full select-none">
            <line x1="42" y1="172" x2="566" y2="172" stroke="rgba(255,255,255,0.22)" />
            <line x1="42" y1="24" x2="42" y2="172" stroke="rgba(255,255,255,0.22)" />
            <path d={plotData.path} fill="none" stroke="#38bdf8" strokeWidth="2.4" />
            {plotData.dotY !== null && (
              <>
                <line x1={plotData.dotX} y1={plotData.dotY} x2={plotData.dotX} y2="172" stroke="rgba(52,211,153,0.4)" strokeDasharray="3 3" />
                <circle cx={plotData.dotX} cy={plotData.dotY} r="5" fill="#34d399" stroke="#090c12" strokeWidth="1.6" />
              </>
            )}
            <text x="566" y="188" textAnchor="end" fill="#94a3b8" fontSize="10">
              {spec.plot?.xLabel || spec.plot?.xVar}
            </text>
            <text x="48" y="20" fill="#94a3b8" fontSize="10">
              {spec.plot?.yLabel || 'y'}
            </text>
          </svg>
        </div>
      )}

      {sliders.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {sliders.map((s) => (
            <VizSlider
              key={s.id}
              label={s.label}
              value={values[s.id] ?? s.min}
              min={s.min}
              max={s.max}
              step={s.step ?? (s.max - s.min) / 100}
              unit={s.unit ? ` ${s.unit}` : ''}
              onChange={(v) => setValues((prev) => ({ ...prev, [s.id]: v }))}
            />
          ))}
        </div>
      )}

      {outputs.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {outputs.map((out, idx) => {
            const val = evaluateSafeMathExpr(out.expr, values);
            const prec = typeof out.precision === 'number' ? out.precision : 2;
            const formatted = Number.isFinite(val) ? val.toFixed(prec) : '—';
            return (
              <MetricCard
                key={`${out.label}-${idx}`}
                label={out.label}
                value={`${formatted}${out.unit ? ` ${out.unit}` : ''}`}
                highlight={out.highlight}
              />
            );
          })}
        </div>
      )}

      {sliders.length === 0 && outputs.length === 0 && (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs text-zinc-400">
          {isEn ? 'No interactive parameters defined.' : '未配置交互滑块或计算指标。'}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Default Titles & Shell Frame                                              */
/* -------------------------------------------------------------------------- */

function getDefaultTitle(type: BuiltinVizType, isEn: boolean): string {
  switch (type) {
    case 'malus_law':
      return isEn ? "Malus's Law Polarization Lab" : '马吕斯定律交互实验';
    case 'doppler_effect':
      return isEn ? 'Doppler Effect Wavefront Lab' : '多普勒效应动态演示';
    case 'wave_superposition':
      return isEn ? 'Wave Superposition & Interference' : '波的叠加与干涉实验室';
    case 'function_transform':
      return isEn ? 'Function Transformation Explorer' : '函数图像变换交互演示';
    case 'projectile_motion':
      return isEn ? 'Projectile Motion & Velocity Vectors' : '抛体运动与速度分解实验';
    case 'derivative_tangent':
      return isEn ? 'Derivative & Tangent Line Explorer' : '导数与切线斜率交互演示';
    case 'shm_oscillator':
      return isEn ? 'Simple Harmonic Motion (SHM) Lab' : '简谐振动（SHM）与能量交互实验';
    case 'rc_circuit':
      return isEn ? 'RC Charging & Discharging Circuit' : 'RC 充放电电路交互实验';
    case 'double_slit':
      return isEn ? "Young's Double-Slit Interference" : '杨氏双缝干涉交互实验';
    case 'normal_distribution':
      return isEn ? 'Normal Distribution & Z-Score Explorer' : '正态分布与概率密度交互演示';
    case 'vector_forces':
      return isEn ? 'Inclined Plane & Force Resolution' : '斜面受力分解与摩擦力实验';
    default:
      return isEn ? 'Interactive Visual Lab' : '交互式可视化实验室';
  }
}

function getDefaultFormula(type: BuiltinVizType): string {
  switch (type) {
    case 'malus_law':
      return 'I = I₀ cos²θ';
    case 'doppler_effect':
      return 'f₀ = f_s · v / (v ∓ v_s)';
    case 'wave_superposition':
      return 'y = A₁ sin(ωt) + A₂ sin(rωt + Δφ)';
    case 'function_transform':
      return 'g(x) = a · f(b(x - c)) + d';
    case 'projectile_motion':
      return 'x = v₀cosθ·t ,  y = h₀ + v₀sinθ·t - ½gt²';
    case 'derivative_tangent':
      return "f'(x₀) = lim_{h→0} [f(x₀+h) - f(x₀)] / h";
    case 'shm_oscillator':
      return 'x(t) = A cos(ωt) ,  a = -ω²x';
    case 'rc_circuit':
      return 'V_C(t) = V₀(1 - e^{-t/RC}) ,  τ = RC';
    case 'double_slit':
      return 'Δy = λD / d';
    case 'normal_distribution':
      return 'X ~ N(μ, σ²) ,  Z = (X - μ) / σ';
    case 'vector_forces':
      return 'F_net = mg sinθ - μ mg cosθ = ma';
    default:
      return '';
  }
}

export default function DesktopInteractiveViz({
  rawJson,
  streaming = false,
}: {
  rawJson: string;
  streaming?: boolean;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const spec = useMemo(() => parseInteractiveVizSpec(rawJson), [rawJson]);

  if (!spec) {
    if (streaming) {
      return (
        <div className="my-3 flex items-center gap-2.5 rounded-2xl border border-indigo-400/25 bg-[#0d1017]/95 px-4 py-3.5 text-xs text-zinc-300 shadow-sm">
          <span className="material-icons-round animate-spin text-[16px] text-indigo-400">autorenew</span>
          <span>{isEn ? 'Building interactive visualization…' : '正在构建交互式可视化组件…'}</span>
        </div>
      );
    }
    return (
      <div className="my-3 overflow-hidden rounded-xl border border-zinc-800 bg-[#0d1117] text-zinc-100">
        <div className="flex items-center justify-between border-b border-white/10 bg-[#161b22] px-3 py-1.5 text-[11px] text-zinc-400">
          <span className="font-mono uppercase">jackyun-viz</span>
          <span className="text-amber-300">{isEn ? 'Invalid JSON spec' : '交互配置 JSON 格式不完整'}</span>
        </div>
        <pre className="!m-0 overflow-x-auto !border-0 !bg-transparent px-3.5 py-3 font-mono text-xs text-zinc-300">
          {rawJson}
        </pre>
      </div>
    );
  }

  const title = spec.title || getDefaultTitle(spec.type, isEn);
  const formula = spec.formula || getDefaultFormula(spec.type);

  const renderLab = () => {
    switch (spec.type) {
      case 'malus_law':
        return <MalusLawLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'doppler_effect':
        return <DopplerEffectLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'wave_superposition':
        return <WaveSuperpositionLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'function_transform':
        return <FunctionTransformLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'projectile_motion':
        return <ProjectileMotionLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'derivative_tangent':
        return <DerivativeTangentLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'shm_oscillator':
        return <ShmOscillatorLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'rc_circuit':
        return <RcCircuitLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'double_slit':
        return <DoubleSlitLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'normal_distribution':
        return <NormalDistributionLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      case 'vector_forces':
        return <VectorForcesLab params={spec.params} resetSignal={resetSignal} isEn={isEn} />;
      default:
        return <GenericFormulaLab spec={spec} resetSignal={resetSignal} isEn={isEn} />;
    }
  };

  const cardBody = (
    <div
      ref={containerRef}
      className="overflow-hidden rounded-2xl border border-white/12 bg-[#0d1017] text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.35)]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
            <span className="material-icons-round text-[15px]">tune</span>
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-white">{title}</div>
            {formula && (
              <div className="truncate font-mono text-[11px] text-indigo-300/90">{formula}</div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setResetSignal((n) => n + 1)}
            title={isEn ? 'Reset parameters' : '重置参数'}
            className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:bg-white/12 hover:text-white"
          >
            <span className="material-icons-round text-[13px]">restart_alt</span>
            <span>{isEn ? 'Reset' : '重置'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition-colors ${
              showSource ? 'bg-indigo-500/25 text-indigo-200' : 'bg-white/5 text-zinc-300 hover:bg-white/12 hover:text-white'
            }`}
          >
            <span className="material-icons-round text-[13px]">code</span>
            <span>{showSource ? (isEn ? 'Visual' : '视图') : (isEn ? 'Spec' : '源码')}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? (isEn ? 'Exit fullscreen' : '退出全屏') : (isEn ? 'Expand' : '全屏查看')}
            className="inline-flex items-center justify-center rounded-lg bg-white/5 p-1 text-zinc-300 transition-colors hover:bg-white/12 hover:text-white"
          >
            <span className="material-icons-round text-[14px]">{expanded ? 'close_fullscreen' : 'open_in_full'}</span>
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="p-4">
        {showSource ? (
          <pre className="!m-0 max-h-[360px] overflow-auto rounded-xl border border-white/10 bg-[#080a0f] p-3 font-mono text-xs text-zinc-300">
            {rawJson}
          </pre>
        ) : (
          renderLab()
        )}
        {spec.hint && !showSource && (
          <p className="mt-3 mb-0 border-t border-white/8 pt-2.5 text-[11.5px] leading-relaxed text-zinc-400">
            {spec.hint}
          </p>
        )}
      </div>
    </div>
  );

  if (expanded) {
    return (
      <div
        className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        onClick={() => setExpanded(false)}
      >
        <div className="w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
          {cardBody}
        </div>
      </div>
    );
  }

  return <div className="not-prose my-3">{cardBody}</div>;
}
