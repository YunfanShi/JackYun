'use client';

import { useEffect, useRef } from 'react';
import {
  cueConstellations,
  cueGalaxyPoint,
  CUE_STAR_COLORS,
  type CueAnimationSituation,
  type CueStar,
} from '@/lib/learning/cue-game';
import styles from './cue-game-panel.module.css';

type ThemePalette = {
  void: string;
  nebulaA: string;
  nebulaB: string;
  nebulaC: string;
  coreWarm: string;
  coreHalo: string;
  dust: string;
  accent: string;
};

const THEME_PALETTES: Record<string, ThemePalette> = {
  ice: {
    void: '#02050d',
    nebulaA: '#1d4ed8',
    nebulaB: '#38bdf8',
    nebulaC: '#6366f1',
    coreWarm: '#fff4d8',
    coreHalo: '#7dd3fc',
    dust: '#b8d4ff',
    accent: '#93c5fd',
  },
  violet: {
    void: '#05030e',
    nebulaA: '#6d28d9',
    nebulaB: '#c084fc',
    nebulaC: '#2563eb',
    coreWarm: '#fdf2ff',
    coreHalo: '#c084fc',
    dust: '#d8b4fe',
    accent: '#e879f9',
  },
  rose: {
    void: '#08030a',
    nebulaA: '#be185d',
    nebulaB: '#fb7185',
    nebulaC: '#6366f1',
    coreWarm: '#fff1f2',
    coreHalo: '#fda4af',
    dust: '#fbcfe8',
    accent: '#f9a8d4',
  },
  amber: {
    void: '#080503',
    nebulaA: '#b45309',
    nebulaB: '#fbbf24',
    nebulaC: '#7c2d12',
    coreWarm: '#fffbeb',
    coreHalo: '#fcd34d',
    dust: '#fde68a',
    accent: '#fdba74',
  },
  aurora: {
    void: '#02080b',
    nebulaA: '#0f766e',
    nebulaB: '#34d399',
    nebulaC: '#0284c7',
    coreWarm: '#ecfeff',
    coreHalo: '#5eead4',
    dust: '#99f6e4',
    accent: '#67e8f9',
  },
  midnight: {
    void: '#02040b',
    nebulaA: '#1e3a8a',
    nebulaB: '#3b82f6',
    nebulaC: '#312e81',
    coreWarm: '#e0ecff',
    coreHalo: '#60a5fa',
    dust: '#93b4e8',
    accent: '#818cf8',
  },
  pearl: {
    void: '#05070e',
    nebulaA: '#475569',
    nebulaB: '#cbd5e1',
    nebulaC: '#4338ca',
    coreWarm: '#ffffff',
    coreHalo: '#e2e8f0',
    dust: '#e2e8f0',
    accent: '#c7d2fe',
  },
  emerald: {
    void: '#020907',
    nebulaA: '#047857',
    nebulaB: '#34d399',
    nebulaC: '#0e7490',
    coreWarm: '#ecfdf5',
    coreHalo: '#6ee7b7',
    dust: '#a7f3d0',
    accent: '#5eead4',
  },
  sunset: {
    void: '#0a0406',
    nebulaA: '#c2410c',
    nebulaB: '#fb7185',
    nebulaC: '#6d28d9',
    coreWarm: '#fff7ed',
    coreHalo: '#fdba74',
    dust: '#fed7aa',
    accent: '#fda4af',
  },
  nebula: {
    void: '#040310',
    nebulaA: '#4338ca',
    nebulaB: '#a855f7',
    nebulaC: '#06b6d4',
    coreWarm: '#f5f3ff',
    coreHalo: '#a78bfa',
    dust: '#c4b5fd',
    accent: '#67e8f9',
  },
};

function seededRandom(seedStart: number) {
  let seed = seedStart >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function withAlpha(hex: string, alpha: number) {
  const clamped = Math.max(0, Math.min(1, alpha));
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${clamped.toFixed(3)})`;
}

// Soft Gaussian star bloom sprite
function glowSprite(color: string, size = 64) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const ctx = sprite.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const glow = ctx.createRadialGradient(half, half, 0, half, half, half);
    glow.addColorStop(0, '#ffffff');
    glow.addColorStop(0.08, withAlpha(color, 0.95));
    glow.addColorStop(0.22, withAlpha(color, 0.45));
    glow.addColorStop(0.52, withAlpha(color, 0.11));
    glow.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);
  }
  return sprite;
}

// High-craft 4-point optical diffraction flare sprite (十字星芒) for hero & CUE stars
function flareSprite(color: string, size = 128) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const ctx = sprite.getContext('2d');
  if (!ctx) return sprite;
  const c = size / 2;

  // Soft outer chromatic corona
  const corona = ctx.createRadialGradient(c, c, 0, c, c, c * 0.72);
  corona.addColorStop(0, '#ffffff');
  corona.addColorStop(0.09, withAlpha(color, 0.9));
  corona.addColorStop(0.24, withAlpha(color, 0.32));
  corona.addColorStop(0.55, withAlpha(color, 0.07));
  corona.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = corona;
  ctx.fillRect(0, 0, size, size);

  // Primary horizontal & vertical diffraction spikes
  const drawSpike = (angle: number, length: number, thickness: number, alpha: number) => {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(angle);
    const grad = ctx.createLinearGradient(-length, 0, length, 0);
    grad.addColorStop(0, withAlpha(color, 0));
    grad.addColorStop(0.32, withAlpha(color, alpha * 0.35));
    grad.addColorStop(0.47, withAlpha('#ffffff', alpha * 0.85));
    grad.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
    grad.addColorStop(0.53, withAlpha('#ffffff', alpha * 0.85));
    grad.addColorStop(0.68, withAlpha(color, alpha * 0.35));
    grad.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-length, 0);
    ctx.quadraticCurveTo(0, -thickness, length, 0);
    ctx.quadraticCurveTo(0, thickness, -length, 0);
    ctx.fill();
    ctx.restore();
  };

  drawSpike(0, c * 0.96, 1.5, 0.92);
  drawSpike(Math.PI / 2, c * 0.96, 1.5, 0.92);
  // Subtle diagonal secondary rays
  drawSpike(Math.PI / 4, c * 0.44, 0.85, 0.42);
  drawSpike(-Math.PI / 4, c * 0.44, 0.85, 0.42);

  // Pin-sharp brilliant star core
  const core = ctx.createRadialGradient(c, c, 0, c, c, c * 0.14);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.5, 'rgba(255,255,255,0.85)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.14, 0, Math.PI * 2);
  ctx.fill();

  return sprite;
}

// Pre-rendered volumetric Milky Way + multi-hue nebula backdrop (cached offscreen for sub-ms blitting)
function buildNebulaCanvas(width: number, height: number, palette: ThemePalette) {
  const scale = 0.5;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { alpha: false });
  if (!ctx) return off;

  // 1. Deep space base gradient
  const base = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.82);
  base.addColorStop(0, withAlpha(palette.nebulaA, 0.18));
  base.addColorStop(0.45, withAlpha(palette.nebulaC, 0.09));
  base.addColorStop(1, palette.void);
  ctx.fillStyle = palette.void;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // 2. Sweeping diagonal Milky Way luminous ribbon
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(-0.34);
  ctx.globalCompositeOperation = 'screen';

  const bandClouds: Array<[number, number, number, number, string, number]> = [
    [-w * 0.34, -h * 0.05, w * 0.42, h * 0.24, palette.nebulaA, 0.34],
    [w * 0.32, h * 0.04, w * 0.44, h * 0.25, palette.nebulaB, 0.3],
    [-w * 0.14, h * 0.12, w * 0.36, h * 0.22, palette.nebulaC, 0.28],
    [w * 0.15, -h * 0.13, w * 0.38, h * 0.22, palette.nebulaA, 0.26],
    [0, 0, w * 0.58, h * 0.18, palette.nebulaB, 0.19],
    [-w * 0.46, h * 0.06, w * 0.28, h * 0.2, palette.nebulaC, 0.24],
    [w * 0.46, -h * 0.06, w * 0.28, h * 0.2, palette.nebulaC, 0.24],
  ];

  for (const [cx, cy, rx, ry, color, alpha] of bandClouds) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / Math.max(1, rx));
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(0, withAlpha(color, alpha));
    grad.addColorStop(0.45, withAlpha(color, alpha * 0.42));
    grad.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Subtle dark cosmic dust rift carving depth through the Milky Way
  ctx.globalCompositeOperation = 'source-over';
  const rift = ctx.createLinearGradient(0, -h * 0.09, 0, h * 0.09);
  rift.addColorStop(0, withAlpha(palette.void, 0));
  rift.addColorStop(0.42, withAlpha(palette.void, 0.26));
  rift.addColorStop(0.58, withAlpha(palette.void, 0.22));
  rift.addColorStop(1, withAlpha(palette.void, 0));
  ctx.fillStyle = rift;
  ctx.fillRect(-w * 0.75, -h * 0.1, w * 1.5, h * 0.2);

  // Warm-to-cool luminous galactic bulge
  ctx.globalCompositeOperation = 'screen';
  const coreOuter = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.min(w, h) * 0.34);
  coreOuter.addColorStop(0, withAlpha(palette.coreWarm, 0.26));
  coreOuter.addColorStop(0.28, withAlpha(palette.coreHalo, 0.16));
  coreOuter.addColorStop(0.65, withAlpha(palette.nebulaA, 0.07));
  coreOuter.addColorStop(1, withAlpha(palette.void, 0));
  ctx.fillStyle = coreOuter;
  ctx.beginPath();
  ctx.arc(0, 0, Math.min(w, h) * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 3. Framing peripheral nebula blooms (so left/right/corner margins look dramatic around the study card)
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const rimBlooms: Array<[number, number, number, string, number]> = [
    [w * 0.08, h * 0.16, Math.max(w, h) * 0.32, palette.nebulaB, 0.22],
    [w * 0.92, h * 0.82, Math.max(w, h) * 0.34, palette.nebulaC, 0.24],
    [w * 0.88, h * 0.14, Math.max(w, h) * 0.26, palette.nebulaA, 0.2],
    [w * 0.11, h * 0.84, Math.max(w, h) * 0.28, palette.nebulaA, 0.18],
  ];
  for (const [bx, by, br, color, alpha] of rimBlooms) {
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    g.addColorStop(0, withAlpha(color, alpha));
    g.addColorStop(0.5, withAlpha(color, alpha * 0.35));
    g.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();

  return off;
}

type DeepStar = {
  nx: number;
  ny: number;
  r: number;
  color: string;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
};

type HeroStar = {
  nx: number;
  ny: number;
  size: number;
  spriteIdx: number;
  baseAlpha: number;
  pulseSpeed: number;
  pulsePhase: number;
};

type ShootingStar = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  bornAt: number;
  duration: number;
};

export default function CueUniverseBackdrop({
  stars,
  animations,
  highlight,
  celebration,
  theme,
  quiet = false,
}: {
  quiet?: boolean;
  theme?: string;
  stars: CueStar[];
  animations: boolean;
  highlight?: string;
  celebration?: { situation: CueAnimationSituation; variant: number };
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phaseRef = useRef(-0.55);
  const previousPaint = useRef<number | null>(null);
  const arrivals = useRef(new Map<string, number>());
  const knownStars = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (quiet) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !context) return;

    const born = performance.now();
    const palette = THEME_PALETTES[theme ?? 'ice'] ?? THEME_PALETTES.ice;

    const points = stars.map((star) => {
      if (knownStars.current !== null && !knownStars.current.has(star.id)) {
        arrivals.current.set(star.id, born);
      }
      return { ...cueGalaxyPoint(star.id), star, arrivedAt: arrivals.current.get(star.id) };
    });
    knownStars.current = new Set(stars.map((star) => star.id));

    const pointById = new Map(points.map((p) => [p.star.id, p]));
    const constellations = cueConstellations(stars);

    const device = navigator as Navigator & { deviceMemory?: number };
    const lightweight =
      (device.deviceMemory !== undefined && device.deviceMemory <= 4) ||
      (device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 4);

    // Spiral galaxy dust field
    const dustCount = lightweight ? 300 : 600;
    const dust = Array.from({ length: dustCount }, (_, i) => {
      const pt = cueGalaxyPoint(`ambient-${i}`);
      return {
        ...pt,
        twinklePhase: (i * 1.6180339) % (Math.PI * 2),
        twinkleSpeed: 0.0007 + (i % 7) * 0.00022,
        warm: pt.radius < 0.34,
      };
    });

    // Deep background spectral starfield (deterministic so theme/star updates never jump)
    const randDeep = seededRandom(0x5a7f91c3);
    const spectralColors = ['#cfe4ff', '#f8fafc', '#fef3c7', '#fdba74', palette.accent, '#e0f2fe'];
    const deepStarCount = lightweight ? 120 : 260;
    const deepStars: DeepStar[] = Array.from({ length: deepStarCount }, () => {
      const pick = randDeep();
      const color =
        pick < 0.28
          ? spectralColors[0]
          : pick < 0.62
            ? spectralColors[1]
            : pick < 0.82
              ? spectralColors[2]
              : pick < 0.92
                ? spectralColors[3]
                : pick < 0.97
                  ? spectralColors[4]
                  : spectralColors[5];
      return {
        nx: randDeep(),
        ny: randDeep(),
        r: 0.45 + Math.pow(randDeep(), 2.6) * 1.55,
        color,
        baseAlpha: 0.24 + randDeep() * 0.62,
        twinkleSpeed: 0.0005 + randDeep() * 0.0014,
        twinklePhase: randDeep() * Math.PI * 2,
      };
    });

    // Hero blazing stars ("耀星") framed around the periphery so they dazzle without competing with central text
    const randHero = seededRandom(0x9e3779b9);
    const heroCount = lightweight ? 8 : 14;
    const heroStars: HeroStar[] = Array.from({ length: heroCount }, (_, i) => {
      // Bias hero stars toward outer 58%-96% viewport framing ring
      let nx = randHero();
      let ny = randHero();
      const dx = nx - 0.5;
      const dy = ny - 0.5;
      const dist = Math.hypot(dx * 1.1, dy * 1.35);
      if (dist < 0.34) {
        const pushAngle = Math.atan2(dy, dx) + (i % 2 === 0 ? 0.2 : -0.2);
        const targetDist = 0.38 + randHero() * 0.24;
        nx = Math.max(0.03, Math.min(0.97, 0.5 + Math.cos(pushAngle) * targetDist));
        ny = Math.max(0.04, Math.min(0.96, 0.5 + Math.sin(pushAngle) * (targetDist * 0.82)));
      }
      return {
        nx,
        ny,
        size: 26 + Math.pow(randHero(), 1.8) * 44,
        spriteIdx: i % 4,
        baseAlpha: 0.56 + randHero() * 0.36,
        pulseSpeed: 0.00045 + randHero() * 0.0009,
        pulsePhase: randHero() * Math.PI * 2,
      };
    });

    // Cached optical sprites
    const glowSprites = {
      stable: glowSprite(CUE_STAR_COLORS.stable, 72),
      partial: glowSprite(CUE_STAR_COLORS.partial, 72),
      unclear: glowSprite(CUE_STAR_COLORS.unclear, 72),
      dust: glowSprite(palette.dust, 64),
      warm: glowSprite(palette.coreWarm, 64),
      accent: glowSprite(palette.accent, 64),
    };
    const cueFlares = {
      stable: flareSprite(CUE_STAR_COLORS.stable, 128),
      partial: flareSprite(CUE_STAR_COLORS.partial, 128),
      unclear: flareSprite(CUE_STAR_COLORS.unclear, 128),
    };
    const heroFlares = [
      flareSprite('#ffffff', 128),
      flareSprite(palette.accent, 128),
      flareSprite('#fde68a', 128),
      flareSprite(palette.dust, 128),
    ];

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let height = 0;
    let frame = 0;
    let lastFrame = 0;
    let nebulaCanvas: HTMLCanvasElement | null = null;
    let meteor: ShootingStar | null = null;
    let nextMeteorAt = born + 4500;

    const moving = () =>
      animations && !reduced.matches && document.documentElement.dataset.reducedMotion !== 'true';

    const project = (point: ReturnType<typeof cueGalaxyPoint>, phase: number) => {
      const angle = point.angle + phase;
      const x = Math.cos(angle) * point.radius;
      const y = Math.sin(angle) * point.radius;
      const depth = 1 / (1.55 + y * 0.32 + point.z * 0.16);
      const scale = Math.max(width * 1.24, height * 1.18);
      return {
        x: width * 0.5 + (x * 0.94 - y * 0.24) * scale * depth,
        y: height * 0.51 + (y * 0.52 + point.z) * scale * depth,
        depth,
      };
    };

    const spawnMeteor = (now: number) => {
      // Spawn strictly along outer/upper sky corridors so it never crosses central reading text
      const fromRight = Math.random() > 0.35;
      const topBand = Math.random() < 0.72;
      const startX = fromRight ? width * (0.68 + Math.random() * 0.28) : width * (0.04 + Math.random() * 0.28);
      const startY = topBand ? height * (0.04 + Math.random() * 0.2) : height * (0.72 + Math.random() * 0.18);
      const speed = 260 + Math.random() * 190;
      const angle = fromRight ? Math.PI - (0.32 + Math.random() * 0.24) : 0.32 + Math.random() * 0.24;
      meteor = {
        x: startX,
        y: startY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * (topBand ? 0.62 : -0.45),
        length: 75 + Math.random() * 75,
        bornAt: now,
        duration: 950 + Math.random() * 450,
      };
      nextMeteorAt = now + 7500 + Math.random() * 6500;
    };

    const paint = (now: number) => {
      const animate = moving();
      const elapsed = Math.min(100, now - (previousPaint.current ?? now));
      previousPaint.current = now;
      if (animate && !document.hidden) {
        phaseRef.current += elapsed * 0.0000038;
      }
      const phase = phaseRef.current;

      // 1. Pre-rendered volumetric Milky Way + multi-band nebulae
      if (nebulaCanvas) {
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1;
        context.drawImage(nebulaCanvas, 0, 0, width, height);
      } else {
        context.fillStyle = palette.void;
        context.fillRect(0, 0, width, height);
      }

      // Subtle living galactic core breath
      const coreBreath = animate ? 0.92 + Math.sin(now * 0.00055) * 0.08 : 1;
      context.globalCompositeOperation = 'lighter';
      const core = context.createRadialGradient(
        width * 0.5,
        height * 0.51,
        0,
        width * 0.5,
        height * 0.51,
        Math.min(width, height) * 0.28,
      );
      core.addColorStop(0, withAlpha(palette.coreWarm, 0.22 * coreBreath));
      core.addColorStop(0.24, withAlpha(palette.coreHalo, 0.13 * coreBreath));
      core.addColorStop(0.6, withAlpha(palette.nebulaA, 0.05 * coreBreath));
      core.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = core;
      context.fillRect(0, 0, width, height);

      // 2. Deep spectral starfield with organic diamond twinkle
      for (const s of deepStars) {
        const twinkle = animate
          ? 0.58 + 0.42 * Math.sin(now * s.twinkleSpeed + s.twinklePhase)
          : 0.85;
        context.globalAlpha = s.baseAlpha * twinkle;
        context.fillStyle = s.color;
        context.beginPath();
        context.arc(s.nx * width, s.ny * height, s.r, 0, Math.PI * 2);
        context.fill();
      }

      // 3. Grand 3D spiral galaxy dust & luminous star clusters
      context.fillStyle = palette.dust;
      context.globalAlpha = 0.48;
      context.beginPath();
      for (const point of dust) {
        const p = project(point, phase);
        const r = point.size * p.depth * 1.08;
        context.moveTo(p.x + r, p.y);
        context.arc(p.x, p.y, r, 0, Math.PI * 2);
      }
      context.fill();

      // Luminous glowing knots along the spiral arms
      for (let i = 0; i < dust.length; i += 13) {
        const d = dust[i];
        const p = project(d, phase);
        const twinkle = animate ? 0.72 + 0.28 * Math.sin(now * d.twinkleSpeed + d.twinklePhase) : 0.9;
        const size = (13 + d.size * 8.5) * p.depth;
        context.globalAlpha = 0.48 * twinkle;
        const sprite = d.warm
          ? glowSprites.warm
          : i % 26 === 0
            ? glowSprites.accent
            : glowSprites.dust;
        context.drawImage(sprite, p.x - size / 2, p.y - size / 2, size, size);
      }

      // 4. Blazing Hero Stars ("群星展耀" 十字星芒耀星)
      for (const hero of heroStars) {
        const pulse = animate
          ? 0.7 + 0.3 * Math.sin(now * hero.pulseSpeed + hero.pulsePhase)
          : 0.92;
        const size = hero.size * (0.92 + pulse * 0.14);
        const hx = hero.nx * width;
        const hy = hero.ny * height;
        context.globalAlpha = hero.baseAlpha * pulse;
        context.drawImage(heroFlares[hero.spriteIdx], hx - size / 2, hy - size / 2, size, size);
      }

      // 5. Constellation filaments weaving today's studied CUE stars together
      if (constellations.length > 0) {
        context.strokeStyle = withAlpha(palette.dust, 0.22);
        context.lineWidth = 0.75;
        context.globalAlpha = 0.7;
        for (const group of constellations) {
          context.beginPath();
          let started = false;
          for (const star of group) {
            const pt = pointById.get(star.id);
            if (!pt) continue;
            const p = project(pt, phase);
            if (!started) {
              context.moveTo(p.x, p.y);
              started = true;
            } else {
              context.lineTo(p.x, p.y);
            }
          }
          context.stroke();
        }
      }

      // 6. User's lit CUE stars (jewel-bright diffraction star + core + arrival shockwave)
      for (const point of points) {
        const p = project(point, phase);
        const age =
          animate && point.arrivedAt !== undefined
            ? Math.min(1, (now - point.arrivedAt) / 1400)
            : 1;
        const arrival = Math.sin(age * Math.PI) * (point.arrivedAt !== undefined ? 18 : 0);
        const shimmer = animate ? 0.88 + 0.12 * Math.sin(now * 0.0014 + point.angle * 3) : 1;
        const flareSize = (36 + point.size * 14 + arrival) * p.depth;
        const glowSize = (28 + point.size * 10 + arrival * 0.7) * p.depth;

        context.globalAlpha = (0.38 + age * 0.56) * shimmer;
        context.drawImage(
          glowSprites[point.star.status],
          p.x - glowSize / 2,
          p.y - glowSize / 2,
          glowSize,
          glowSize,
        );
        context.globalAlpha = (0.45 + age * 0.52) * shimmer;
        context.drawImage(
          cueFlares[point.star.status],
          p.x - flareSize / 2,
          p.y - flareSize / 2,
          flareSize,
          flareSize,
        );
        context.globalAlpha = 0.95;
        context.fillStyle = '#ffffff';
        context.beginPath();
        context.arc(p.x, p.y, (1.25 + point.size * 0.4) * p.depth, 0, Math.PI * 2);
        context.fill();

        if (highlight === point.star.cueId && age < 1 && animate) {
          context.globalAlpha = (1 - age) * 0.62;
          context.strokeStyle = CUE_STAR_COLORS[point.star.status];
          context.lineWidth = 0.9;
          context.beginPath();
          context.arc(p.x, p.y, 5 + age * 28, 0, Math.PI * 2);
          context.stroke();
        }
      }

      // 7. Delicate peripheral shooting star (rare, graceful, never distracts center reading)
      if (animate && !lightweight) {
        if (!meteor && now >= nextMeteorAt) {
          spawnMeteor(now);
        }
        if (meteor) {
          const progress = (now - meteor.bornAt) / meteor.duration;
          if (progress >= 1) {
            meteor = null;
          } else {
            const t = (now - meteor.bornAt) / 1000;
            const mx = meteor.x + meteor.vx * t;
            const my = meteor.y + meteor.vy * t;
            const speed = Math.hypot(meteor.vx, meteor.vy) || 1;
            const tx = mx - (meteor.vx / speed) * meteor.length;
            const ty = my - (meteor.vy / speed) * meteor.length;
            const envelope = Math.sin(progress * Math.PI);
            const grad = context.createLinearGradient(mx, my, tx, ty);
            grad.addColorStop(0, withAlpha('#ffffff', 0.85 * envelope));
            grad.addColorStop(0.22, withAlpha(palette.accent, 0.45 * envelope));
            grad.addColorStop(1, 'rgba(255,255,255,0)');
            context.globalAlpha = 1;
            context.strokeStyle = grad;
            context.lineWidth = 1.4;
            context.lineCap = 'round';
            context.beginPath();
            context.moveTo(mx, my);
            context.lineTo(tx, ty);
            context.stroke();
            context.globalAlpha = 0.75 * envelope;
            context.drawImage(heroFlares[0], mx - 11, my - 11, 22, 22);
          }
        }
      }

      // 8. Constellation / Level-up cosmic wave
      if (celebration && ['constellation', 'level'].includes(celebration.situation) && animate) {
        const age = Math.min(1, (now - born) / 1700);
        const waveAlpha = Math.sin(age * Math.PI) * 0.34;
        context.globalAlpha = waveAlpha;
        context.strokeStyle = celebration.situation === 'level' ? '#fde68a' : palette.accent;
        context.lineWidth = 0.85;
        context.beginPath();
        const radius = (42 + age * 140) * (1 + celebration.variant * 0.2);
        context.ellipse(
          width * 0.5,
          height * 0.51,
          radius * 2.1,
          radius * 0.82,
          -0.25 + celebration.variant * 0.3,
          0,
          Math.PI * 2,
        );
        context.stroke();
      }

      // 9. Study-safe subtle center sanctuary cushion (keeps flashcards effortlessly crisp)
      context.globalCompositeOperation = 'source-over';
      context.globalAlpha = 1;
      const sanctuary = context.createRadialGradient(
        width * 0.5,
        height * 0.49,
        0,
        width * 0.5,
        height * 0.49,
        Math.min(width, height) * 0.48,
      );
      sanctuary.addColorStop(0, withAlpha(palette.void, 0.34));
      sanctuary.addColorStop(0.55, withAlpha(palette.void, 0.14));
      sanctuary.addColorStop(1, withAlpha(palette.void, 0));
      context.fillStyle = sanctuary;
      context.fillRect(0, 0, width, height);
    };

    const tick = (now: number) => {
      if (document.hidden || !moving()) {
        frame = 0;
        return;
      }
      if (now - lastFrame >= 1000 / (lightweight ? 10 : 15)) {
        paint(now);
        lastFrame = now;
      }
      frame = requestAnimationFrame(tick);
    };

    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      paint(performance.now());
      if (!document.hidden && moving()) frame = requestAnimationFrame(tick);
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      nebulaCanvas = buildNebulaCanvas(width, height, palette);
      refresh();
    };

    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-reduced-motion'],
    });
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', refresh);
    reduced.addEventListener('change', refresh);
    resize();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', refresh);
      reduced.removeEventListener('change', refresh);
    };
  }, [stars, animations, highlight, celebration, theme, quiet]);

  return (
    <div
      className={styles.backdrop}
      data-cue-universe-background
      data-cue-theme={theme ?? 'ice'}
      data-motion={animations}
      data-quiet={quiet || undefined}
      data-stars={stars.length}
      role="img"
      aria-label={`已点亮 ${stars.length} 颗星的学习星空`}
    >
      {!quiet && <canvas ref={canvasRef} aria-hidden="true" />}
      <div className={styles.vignette} />
    </div>
  );
}
