/* ============================================================================
   Luma Christmas Holiday Snow Engine
   Unified falling snow, accumulating snowdrift caps & typing/send puffs
   resting flush on both the Watch Party chat textarea and the Send button.
   ============================================================================ */

export function isChristmasSeason(date = new Date()): boolean {
  // Active throughout December (month index 11)
  return date.getMonth() === 11;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function createMulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 1831565813) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sizeHiDpiCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(0, width);
  const h = Math.max(0, height);
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function parseBorderRadius(
  style: CSSStyleDeclaration,
  prop: 'borderTopLeftRadius',
  fallback = 14
): number {
  const value = Number.parseFloat(style[prop]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export interface SnowRidgeTarget {
  x: number;
  y: number;
  w: number;
  cornerRadius: number;
  heightScale: number;
  edgeInset: number;
  seatOverlap: number;
  domeBoost: number;
  seedOffset: number;
}

interface RidgeState {
  target: SnowRidgeTarget;
  driftHeight: Float32Array;
  minDriftHeight: Float32Array;
  maxDriftHeight: Float32Array;
  cornerDrop: Float32Array;
  pathDirty: boolean;
  cachedPath: Path2D | null;
  cachedGradient: CanvasGradient | null;
  gradCtx: CanvasRenderingContext2D | null;
  gradY: number;
}

interface Snowflake {
  x: number;
  y: number;
  vy: number;
  r: number;
  a: number;
  sw: number;
  ph: number;
}

interface SnowPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  r: number;
}

const SNOW_DARK_PALETTE = {
  flakeRgb: '255,255,255',
  flakeAlphaScale: 0.94,
  puffRgb: '255,255,255',
  puffAlphaScale: 0.88,
  driftTopRgba: 'rgba(255,255,255,0.98)',
  driftBottomRgba: 'rgba(206,224,246,0.95)',
};

function smoothstep(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function buildRidgeState(target: SnowRidgeTarget, prev?: RidgeState): RidgeState {
  const len = Math.max(2, Math.round(target.w));
  const R = Math.max(1, target.cornerRadius);
  const edgeInset = target.edgeInset;
  const hScale = target.heightScale;

  if (prev && prev.driftHeight.length === len && Math.abs(prev.target.cornerRadius - R) < 0.5) {
    const moved =
      Math.abs(prev.target.x - target.x) > 0.5 || Math.abs(prev.target.y - target.y) > 0.5;
    return {
      ...prev,
      target,
      pathDirty: prev.pathDirty || moved,
    };
  }

  const driftHeight = new Float32Array(len);
  const minDriftHeight = new Float32Array(len);
  const maxDriftHeight = new Float32Array(len);
  const cornerDrop = new Float32Array(len);
  const taperSpan = Math.min(20, Math.max(5, (len - edgeInset * 2) * 0.3));
  const innerSpan = Math.max(1, len - edgeInset * 2);
  const phase = target.seedOffset;

  for (let i = 0; i < len; i++) {
    const center = i + 0.5;
    const distFromEnd = Math.min(center, len - center);
    const taper = smoothstep((distFromEnd - edgeInset) / taperSpan);
    const norm = clamp01((center - edgeInset) / innerSpan);
    const dome = target.domeBoost * Math.sin(Math.PI * norm);

    const baseInit =
      (1.85 +
        dome +
        0.85 * Math.sin((i + phase) * 0.055 + 1) +
        0.5 * Math.sin((i + phase) * 0.15 + 3.8) +
        0.25 * Math.sin((i + phase) * 0.31)) *
      hScale;
    driftHeight[i] = Math.max(0.4, baseInit) * taper;

    const baseMin =
      (1.2 +
        dome * 0.65 +
        0.25 * Math.sin((i + phase) * 0.06 + 1.4) +
        0.15 * Math.sin((i + phase) * 0.16 + 3.2)) *
      hScale;
    minDriftHeight[i] = Math.max(0.7 * hScale, baseMin) * taper;

    const organicCeiling =
      (6.2 +
        dome * 1.15 +
        1.85 * Math.sin((i + phase) * 0.028 + 0.6) +
        1.15 * Math.sin((i + phase) * 0.072 + 2.4) +
        0.65 * Math.sin((i + phase) * 0.15 + 4.1) +
        0.3 * Math.sin((i + phase) * 0.25 + 1.1)) *
      hScale;
    maxDriftHeight[i] = Math.max(2.3 * hScale, organicCeiling) * taper;

    if (distFromEnd >= R) {
      cornerDrop[i] = 0;
    } else {
      const dx = R - distFromEnd;
      cornerDrop[i] = R - Math.sqrt(Math.max(0, R * R - dx * dx));
    }
  }

  return {
    target,
    driftHeight,
    minDriftHeight,
    maxDriftHeight,
    cornerDrop,
    pathDirty: true,
    cachedPath: null,
    cachedGradient: null,
    gradCtx: null,
    gradY: -1,
  };
}

export interface HolidaySnowController {
  setTextLength: (len: number) => void;
  setReducedMotion: (flag: boolean) => void;
  destroy: () => void;
}

export function createMultiRidgeHolidaySnow(opts: {
  barEl: HTMLElement;
  overlayEl: HTMLElement;
  canvasEl: HTMLCanvasElement;
  inputEl: HTMLElement;
  sendBtnEl: HTMLElement;
  initialTextLength: number;
  reducedMotion: boolean;
}): HolidaySnowController {
  const { barEl, overlayEl, canvasEl, inputEl, sendBtnEl } = opts;
  const rand = createMulberry32(5);
  const flakes: Snowflake[] = [];
  const puffs: SnowPuff[] = [];
  let ridges: RidgeState[] = [];
  let canvasW = 0;
  let canvasH = 0;
  let maxRidgeY = 76;

  let isReducedMotion = opts.reducedMotion;
  let destroyed = false;
  let ctx: CanvasRenderingContext2D | null = null;
  let rafId = 0;
  let lastDrawTs = 0;
  let lastStepTs = 0;
  let isVisibleInViewport = true;
  let prevTextLen = opts.initialTextLength;
  let lastTypingPuffTs = 0;

  const TOP_OVERHANG = 74;
  const SIDE_PAD = 10;

  const resetFlake = (flake: Snowflake, fromTop: boolean): Snowflake => {
    flake.x = rand() * Math.max(1, canvasW);
    flake.y = fromTop ? -4 : rand() * Math.max(1, maxRidgeY);
    flake.vy = 13 + rand() * 15;
    flake.r = 0.6 + rand() * 0.95;
    flake.a = 0.34 + rand() * 0.48;
    flake.sw = 0.6 + rand() * 1.15;
    flake.ph = rand() * 6.28;
    return flake;
  };

  const puffRidge = (ridge: RidgeState, count: number, retainFactor: number) => {
    const len = ridge.driftHeight.length;
    const pad = Math.min(ridge.target.edgeInset + 2, Math.floor(len / 3));
    if (len <= pad * 2 + 2) return;
    for (let i = 0; i < len; i++) {
      ridge.driftHeight[i] = Math.max(ridge.minDriftHeight[i], ridge.driftHeight[i] * retainFactor);
    }
    ridge.pathDirty = true;
    const span = Math.max(1, len - pad * 2);
    for (let i = 0; i < count; i++) {
      const col = pad + Math.floor(rand() * span);
      puffs.push({
        x: ridge.target.x + col,
        y: ridge.target.y + ridge.cornerDrop[col] - Math.min(ridge.driftHeight[col], 4) - 1,
        vx: (rand() - 0.5) * 44,
        vy: -(8 + rand() * 28),
        life: 0,
        max: 0.68 + rand() * 0.55,
        r: 0.7 + rand() * 0.85,
      });
    }
  };

  const stepAndDraw = (timeSec: number, dt: number) => {
    if (!ctx || canvasW <= 0 || canvasH <= 0 || ridges.length === 0) return;
    const palette = SNOW_DARK_PALETTE;
    ctx.clearRect(0, 0, canvasW, canvasH);

    // 1. Falling snowflakes & Gaussian mound accumulation on either ridge
    if (dt > 0) {
      ctx.fillStyle = `rgb(${palette.flakeRgb})`;
      for (const flake of flakes) {
        const prevY = flake.y;
        flake.y += flake.vy * dt;
        flake.x += Math.sin(timeSec * flake.sw + flake.ph) * 6.5 * dt;

        let landed = false;
        for (const ridge of ridges) {
          const len = ridge.driftHeight.length;
          const inset = ridge.target.edgeInset;
          const col = Math.round(flake.x - ridge.target.x);
          if (col >= inset && col <= len - 1 - inset) {
            const surfaceY = ridge.target.y + ridge.cornerDrop[col] - ridge.driftHeight[col];
            if (prevY < surfaceY && flake.y >= surfaceY) {
              let grew = false;
              const spread = len < 60 ? 5 : 7;
              for (let dx = -spread; dx <= spread; dx++) {
                const idx = col + dx;
                if (idx >= inset && idx <= len - 1 - inset) {
                  const cap = ridge.maxDriftHeight[idx];
                  const nextH = Math.min(
                    cap,
                    ridge.driftHeight[idx] + 0.34 * flake.r * Math.exp((-dx * dx) / 14)
                  );
                  if (nextH > ridge.driftHeight[idx]) {
                    ridge.driftHeight[idx] = nextH;
                    grew = true;
                  }
                }
              }
              if (grew) ridge.pathDirty = true;
              resetFlake(flake, true);
              landed = true;
              break;
            }
          }
        }
        if (landed) continue;

        if (flake.y > canvasH + 4) {
          resetFlake(flake, true);
        }

        const fadeOutY = maxRidgeY + 4;
        const alpha =
          flake.a *
          palette.flakeAlphaScale *
          clamp01(flake.y / 22) *
          (flake.y > fadeOutY ? clamp01(1 - (flake.y - fadeOutY) / 16) : 1);

        if (alpha > 0.01) {
          ctx.globalAlpha = clamp01(alpha);
          ctx.beginPath();
          ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 2. Typing & Send snow puff particles
    if (puffs.length > 0) {
      ctx.fillStyle = `rgb(${palette.puffRgb})`;
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.life += dt;
        if (p.life > p.max) {
          puffs.splice(i, 1);
          continue;
        }
        p.vy += 70 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = clamp01(palette.puffAlphaScale * (1 - p.life / p.max));
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Cached Path2D snowdrift caps resting flush along each target's top border & rounded corners
    ctx.globalAlpha = 1;
    for (const ridge of ridges) {
      const len = ridge.driftHeight.length;
      const startI = ridge.target.edgeInset;
      const endI = len - 1 - ridge.target.edgeInset;
      if (endI <= startI + 2) continue;

      if (ridge.pathDirty || !ridge.cachedPath) {
        const p = new Path2D();
        p.moveTo(ridge.target.x + startI + 0.5, ridge.target.y + ridge.cornerDrop[startI]);
        for (let i = startI; i <= endI; i++) {
          p.lineTo(
            ridge.target.x + i + 0.5,
            ridge.target.y + ridge.cornerDrop[i] - ridge.driftHeight[i]
          );
        }
        for (let i = endI; i >= startI; i--) {
          const distFromEnd = Math.min(i + 0.5, len - (i + 0.5));
          const seatOverlap = ridge.target.seatOverlap * clamp01((distFromEnd - startI) / 6);
          p.lineTo(ridge.target.x + i + 0.5, ridge.target.y + ridge.cornerDrop[i] + seatOverlap);
        }
        p.closePath();
        ridge.cachedPath = p;
        ridge.pathDirty = false;
      }

      if (!ridge.cachedGradient || ridge.gradCtx !== ctx || ridge.gradY !== ridge.target.y) {
        const g = ctx.createLinearGradient(0, ridge.target.y - 12, 0, ridge.target.y + 3);
        g.addColorStop(0, palette.driftTopRgba);
        g.addColorStop(1, palette.driftBottomRgba);
        ridge.cachedGradient = g;
        ridge.gradCtx = ctx;
        ridge.gradY = ridge.target.y;
      }

      ctx.fillStyle = ridge.cachedGradient;
      ctx.fill(ridge.cachedPath);
    }
  };

  const stopLoop = () => {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastDrawTs = 0;
    lastStepTs = 0;
  };

  const tick = (ts: number) => {
    rafId = 0;
    if (destroyed || document.hidden || !isVisibleInViewport) {
      lastDrawTs = 0;
      lastStepTs = 0;
      return;
    }
    const activePuffs = puffs.length > 0;
    if (activePuffs || lastDrawTs === 0 || ts - lastDrawTs >= 33) {
      const dt = lastStepTs > 0 ? Math.min(0.05, (ts - lastStepTs) / 1000) : 0.016;
      lastDrawTs = ts;
      lastStepTs = ts;
      stepAndDraw(ts / 1000, dt);
    }
    rafId = requestAnimationFrame(tick);
  };

  const ensureLoop = () => {
    if (destroyed || isReducedMotion || document.hidden || !isVisibleInViewport) return;
    if (rafId === 0) {
      lastDrawTs = 0;
      lastStepTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  };

  const measure = () => {
    const barW = barEl.clientWidth;
    const inputW = inputEl.offsetWidth;
    const btnW = sendBtnEl.offsetWidth;
    if (barW <= 0 || inputW <= 16) return;

    const inputRadius = parseBorderRadius(getComputedStyle(inputEl), 'borderTopLeftRadius', 14);
    const btnRadius = parseBorderRadius(getComputedStyle(sendBtnEl), 'borderTopLeftRadius', 14);

    const inputLeftRel = inputEl.offsetLeft;
    const inputTopRel = inputEl.offsetTop;
    const btnLeftRel = sendBtnEl.offsetLeft;
    const btnTopRel = sendBtnEl.offsetTop;

    const nextW = Math.ceil(barW + SIDE_PAD * 2);
    const lowestRidgeTop = Math.max(inputTopRel, btnTopRel);
    const nextH = Math.ceil(TOP_OVERHANG + lowestRidgeTop + 26);

    canvasEl.style.left = `${-SIDE_PAD}px`;
    canvasEl.style.top = `${-TOP_OVERHANG}px`;

    canvasW = nextW;
    canvasH = nextH;
    ctx = sizeHiDpiCanvas(canvasEl, canvasW, canvasH);

    const targets: SnowRidgeTarget[] = [
      {
        x: inputLeftRel + SIDE_PAD,
        y: TOP_OVERHANG + inputTopRel + 0.5,
        w: inputW,
        cornerRadius: inputRadius,
        heightScale: 0.94,
        edgeInset: 5,
        seatOverlap: 0.55,
        domeBoost: 0,
        seedOffset: 0,
      },
    ];

    if (btnW >= 20) {
      targets.push({
        x: btnLeftRel + SIDE_PAD,
        y: TOP_OVERHANG + btnTopRel,
        w: btnW,
        cornerRadius: btnRadius,
        heightScale: 0.82,
        edgeInset: 6,
        seatOverlap: 0.3,
        domeBoost: 1.45,
        seedOffset: 71,
      });
    }

    ridges = targets.map((t, i) => buildRidgeState(t, ridges[i]));
    maxRidgeY = Math.max(...ridges.map((r) => r.target.y));

    if (flakes.length === 0 && canvasW > 0 && canvasH > 0) {
      const flakeCount = Math.max(18, Math.min(30, Math.round(canvasW / 13)));
      for (let i = 0; i < flakeCount; i++) {
        flakes.push(resetFlake({ x: 0, y: 0, vy: 0, r: 0, a: 0, sw: 0, ph: 0 }, false));
      }
    }

    if (isReducedMotion) {
      stepAndDraw(0, 0);
    } else {
      ensureLoop();
    }
  };

  measure();

  const ro = new ResizeObserver(() => measure());
  ro.observe(barEl);
  ro.observe(inputEl);
  ro.observe(sendBtnEl);

  const io = new IntersectionObserver(
    (entries) => {
      const latest = entries[entries.length - 1];
      isVisibleInViewport = latest ? latest.isIntersecting : false;
      if (isVisibleInViewport) ensureLoop();
      else stopLoop();
    },
    { rootMargin: '80px' }
  );
  io.observe(overlayEl);

  const onVisibility = () => {
    if (document.hidden) stopLoop();
    else ensureLoop();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const fireBigBurst = () => {
    if (isReducedMotion || document.hidden || !isVisibleInViewport) return;
    if (ridges[0]) puffRidge(ridges[0], 16, 0.48);
    if (ridges[1]) puffRidge(ridges[1], 7, 0.5);
    ensureLoop();
  };

  return {
    setTextLength(len: number) {
      if (!isReducedMotion && !document.hidden && isVisibleInViewport) {
        const now = performance.now();
        if (len === 0 && prevTextLen >= 1) {
          fireBigBurst();
        } else if (len > 0 && now - lastTypingPuffTs > 150) {
          lastTypingPuffTs = now;
          if (ridges[0]) puffRidge(ridges[0], 3, 0.94);
          if (ridges[1] && len % 4 === 0) puffRidge(ridges[1], 1, 0.97);
        }
      }
      prevTextLen = len;
    },
    setReducedMotion(flag: boolean) {
      isReducedMotion = Boolean(flag);
      if (isReducedMotion) {
        stopLoop();
        stepAndDraw(0, 0);
      } else {
        ensureLoop();
      }
    },
    destroy() {
      destroyed = true;
      stopLoop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
