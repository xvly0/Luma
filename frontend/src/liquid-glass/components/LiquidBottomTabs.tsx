import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LiquidGlassSurface } from '../LiquidGlassSurface';
import { useResolvedTheme } from '../hooks';
import { DampedDragController, SpringSolver, type DampedDragState } from '../physics';
import type {
  HighlightConfig,
  LiquidGlassTheme,
  LiquidGlassVariant,
  TintInput,
} from '../types';
import { LiquidButton } from './LiquidButton';
import './components.css';

export interface LiquidTabItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number | string | boolean;
  disabled?: boolean;
}

export interface LiquidTabFabConfig {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  variant?: LiquidGlassVariant;
  tint?: TintInput;
  surfaceColor?: string;
  blur?: number;
  refractionAmount?: number;
  active?: boolean;
  disabled?: boolean;
}

export interface LiquidBottomTabsProps {
  /** Tab definitions (supports 2..8+ items; designed for 4+ iOS 26 tabs). */
  items: readonly LiquidTabItem[];
  /** Currently active tab id. */
  activeId: string;
  /** Fired when active tab changes via click, drag/scrub, or keyboard. */
  onChange: (id: string) => void;
  /** Optional adjacent circular floating action button (e.g. Search / Playground / Compose). */
  fab?: LiquidTabFabConfig;
  /** Material variant for the outer capsule tab bar ('regular' | 'clear' | 'tinted'). */
  variant?: LiquidGlassVariant;
  /** Optional tint for the tab bar when variant is 'tinted' or custom. */
  tint?: TintInput;
  /** Light/dark appearance adaptation. */
  theme?: LiquidGlassTheme;
  /** Optional accent color for active tab icon & label. */
  accentColor?: string;
  /** Optional override for chromatic aberration on the tab bar & lens bubble. */
  chromaticAberration?: boolean | number;
  /** Optional override for outer tab bar backdrop blur radius in px. */
  barBlur?: number;
  /** Optional override for outer tab bar refraction displacement in px. */
  barRefractionAmount?: number;
  /** Optional override for outer tab bar translucent body surface fill. */
  barSurfaceColor?: string;
  /** Show compact text labels beneath tab icons (default true). */
  showLabels?: boolean;
  /** Locks the active bubble into the pressed/scrubbing 1.393x crystal lens state for QA preview. */
  forceScrubPreview?: boolean;
  /** Disable SVG filter refraction and force CSS fallback. */
  disableSvgFilter?: boolean;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
}

const TRACK_PADDING_X = 4;
const BUBBLE_HEIGHT = 56;
/** Exact Kyant0 BackdropCatalog active bubble swell: 78dp / 56dp = 1.3929x. */
const BUBBLE_PRESSED_SCALE = 78 / BUBBLE_HEIGHT;
/** Keep SVG filter + visibility alive until lensOpacity (smoothstep 0.02..0.55) has reached exact 0.0. */
const LENS_ACTIVE_THRESHOLD = 0.015;
const REST_SCALE = 1.00001;
const REST_SCALE_EPS = 2e-5;

const TAB_DEFAULT_HIGHLIGHT: HighlightConfig = {
  style: 'default',
  width: 0.65,
  blurRadius: 0.25,
  alpha: 0.5,
  angle: 45,
  falloff: 1.0,
};

/** Exact Kyant0 BackdropCatalog crystal bubble magnifying lens scale (0.90x horizontal, 0.82x vertical). */
const TAB_BUBBLE_BACKDROP_SCALE = { x: 0.9, y: 0.82 } as const;
/** Keep Tab icon & label razor-sharp underneath the 0-blur crystal lens. */
const TAB_BUBBLE_QUALITY = { preBlur: 0 } as const;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function safeScale(s: number): number {
  return Math.abs(s - 1) <= REST_SCALE_EPS ? REST_SCALE : s;
}

/** Exact Jetpack Compose EaseOut = CubicBezierEasing(0.0, 0.0, 0.58, 1.0). */
function easeOutCubicBezier(x: number): number {
  const target = clamp(x, 0, 1);
  if (target <= 0) return 0;
  if (target >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const bx = mid * mid * (1.74 - 0.74 * mid);
    if (bx < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const u = (lo + hi) * 0.5;
  return u * u * (3 - 2 * u);
}

export function LiquidBottomTabs({
  items,
  activeId,
  onChange,
  fab,
  variant = 'regular',
  tint,
  theme = 'auto',
  accentColor,
  chromaticAberration,
  barBlur,
  barRefractionAmount,
  barSurfaceColor,
  showLabels = true,
  forceScrubPreview = false,
  disableSvgFilter,
  className,
  style,
  ariaLabel = 'Primary navigation',
}: LiquidBottomTabsProps): React.ReactElement {
  const resolvedTheme = useResolvedTheme(theme);
  const count = Math.max(1, items.length);
  const maxIndex = Math.max(0, count - 1);

  const activeIndex = useMemo(() => {
    const idx = items.findIndex((item) => item.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [items, activeId]);

  const enabledSnapPoints = useMemo(() => {
    const pts: number[] = [];
    for (let i = 0; i < items.length; i++) {
      if (!items[i].disabled) pts.push(i);
    }
    return pts.length > 0 ? pts : [0];
  }, [items]);

  const barSurfaceRef = useRef<HTMLElement | null>(null);
  const barGlowRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const underlayRef = useRef<HTMLDivElement | null>(null);
  const lensSurfaceRef = useRef<HTMLElement | null>(null);
  const tabBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [slotWidth, setSlotWidth] = useState<number>(76);
  const slotWidthRef = useRef<number>(76);
  slotWidthRef.current = slotWidth;
  const barWidthRef = useRef<number>(320);

  const [isScrubbing, setIsScrubbing] = useState(forceScrubPreview);
  const [liveHoverIndex, setLiveHoverIndex] = useState<number | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const forceScrubPreviewRef = useRef(forceScrubPreview);
  forceScrubPreviewRef.current = forceScrubPreview;

  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef<number>(0);
  const lastDragClientXRef = useRef<number>(0);
  const rawPanelOffsetRef = useRef<number>(0);
  const startTabIndexRef = useRef<number>(activeIndex);
  const hasDraggedRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const lastHoverReportedRef = useRef<number>(activeIndex);

  const panelOffsetSpringRef = useRef<SpringSolver | null>(null);
  if (!panelOffsetSpringRef.current) {
    panelOffsetSpringRef.current = new SpringSolver(0, {
      dampingRatio: 1.0,
      stiffness: 300,
      visibilityThreshold: 0.05,
    });
  }

  const controllerRef = useRef<DampedDragController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DampedDragController({
      initialValue: activeIndex,
      valueRange: [0, maxIndex],
      snapPoints: enabledSnapPoints,
      initialScale: 1.0,
      pressedScale: BUBBLE_PRESSED_SCALE,
      rubberBandOvershoot: 0,
      velocitySquashStrength: 0.14,
      momentumFactor: 0.08,
      axis: 'horizontal',
      valueSpring: { dampingRatio: 1.0, stiffness: 1000, visibilityThreshold: 0.0002 },
      pressProgressSpring: { dampingRatio: 1.0, stiffness: 450, visibilityThreshold: 0.0002 },
      scaleXSpring: { dampingRatio: 1.0, stiffness: 450, visibilityThreshold: 0.0002 },
      scaleYSpring: { dampingRatio: 1.0, stiffness: 450, visibilityThreshold: 0.0002 },
    });
  }

  const applyVisualState = useCallback((state: DampedDragState) => {
    const p = clamp(state.pressProgress, 0, 1);
    const sw = Math.max(32, slotWidthRef.current);
    const x = state.value * sw;

    // Kyant0 outer bar swell (1 -> 1 + 16/barWidth) & spring-damped ±4px EaseOut panelOffset.
    // Applied ONLY to .lgc-tabs-bar-surface, .lgc-tabs-bar-glow, and sibling item/bubble transforms —
    // NEVER on the shared ancestor .lgc-tabs-bar-shell or .lgc-tabs-track, which must remain
    // transform: none / will-change: auto so Chromium never traps child backdrop-filters in a Backdrop Root.
    const safeBarW = Math.max(200, barWidthRef.current);
    const rawBarScale = 1 + (16 / safeBarW) * p;
    const barScale = safeScale(rawBarScale);
    const barScaleDelta = rawBarScale - 1;
    const rawOffset = panelOffsetSpringRef.current ? panelOffsetSpringRef.current.value : 0;
    const f = clamp(rawOffset / safeBarW, -1, 1);
    const rawPanelOffsetX = f === 0 ? 0 : 4 * Math.sign(f) * easeOutCubicBezier(Math.abs(f));
    const panelOffsetX = Math.abs(rawPanelOffsetX) < 0.005 ? 0 : rawPanelOffsetX;
    const barTxStr = panelOffsetX === 0 ? '0px' : `${panelOffsetX.toFixed(2)}px`;
    const barScaleStr = barScale.toFixed(5);
    const barTransform = `translate3d(${barTxStr}, 0, 0) scale3d(${barScaleStr}, ${barScaleStr}, 1)`;

    if (barSurfaceRef.current) {
      barSurfaceRef.current.style.transform = barTransform;
    }

    const tabCount = itemsRef.current.length;
    const centerIndex = (tabCount - 1) * 0.5;
    const bubbleOffsetX = panelOffsetX + (state.value - centerIndex) * sw * barScaleDelta;
    const bubbleX = x + bubbleOffsetX;

    // Critically-damped scaleX/scaleY from DampedDragController guarantees 0 overshoot,
    // 0 reversals, and exact phase-lock on close while keeping smooth velocity stretch
    // during active horizontal scrubbing. Resting at 1.00001 avoids Viz/Skia identity snap.
    const sx = safeScale(Math.max(1.0, state.scaleX));
    const sy = safeScale(Math.max(1.0, state.scaleY));
    const transform = `translate3d(${bubbleX.toFixed(2)}px, 0, 0) scale3d(${sx.toFixed(5)}, ${sy.toFixed(5)}, 1)`;

    // Snap crystal lens opacity rapidly 0 -> 1 across a tight window [0.06..0.14] so the
    // magnifying { x: 0.90, y: 0.82 } backdrop-filter spends almost zero time semi-transparent
    // (eliminating double-icon ghosting on open/close) while preserving 100% of the original
    // magnifying droplet refraction and smooth spring scale / rim / shadow transitions.
    const lensOpacity = smoothstep(0.06, 0.14, p);
    const glassFxOpacity = smoothstep(0.06, 0.36, p);
    const underlayOpacity = clamp(1 - smoothstep(0.04, 0.14, p), 0, 1);

    const lensVisible =
      lensOpacity > 0.0005 ||
      p >= LENS_ACTIVE_THRESHOLD ||
      state.isPressed ||
      forceScrubPreviewRef.current;

    if (underlayRef.current) {
      underlayRef.current.style.transform = transform;
      underlayRef.current.style.opacity = underlayOpacity.toFixed(4);
    }

    // Apply transform, opacity, and visibility DIRECTLY on .lgc-tabs-lens-surface (the backdrop-filter
    // element itself) with NO intermediate wrapper so Chromium never creates a parent Backdrop Root
    // during active inspect or fade-out closing. Toggle inline backdropFilter='none' at rest while
    // keeping the SVG <filter> mounted & pre-decoded for instant frame-1 refraction on touch.
    const fxStr = lensVisible ? glassFxOpacity.toFixed(4) : '0';
    if (lensSurfaceRef.current) {
      lensSurfaceRef.current.style.transform = transform;
      lensSurfaceRef.current.style.opacity = lensVisible ? lensOpacity.toFixed(4) : '0';
      lensSurfaceRef.current.style.visibility = lensVisible ? 'visible' : 'hidden';
      lensSurfaceRef.current.style.backdropFilter = lensVisible ? '' : 'none';
      lensSurfaceRef.current.style.setProperty('-webkit-backdrop-filter', lensVisible ? '' : 'none');
      lensSurfaceRef.current.style.setProperty('--lg-rim-alpha-mul', fxStr);
      lensSurfaceRef.current.style.setProperty('--lg-inner-shadow-opacity', fxStr);
    }

    // Kyant0 InteractiveHighlight additive glow (+0.08 wash + +0.15 96px radial spotlight tracking bubble X)
    if (barGlowRef.current) {
      const glowCenterX = TRACK_PADDING_X + (state.value + 0.5) * sw;
      barGlowRef.current.style.setProperty('--lgc-glow-x', `${glowCenterX.toFixed(2)}px`);
      barGlowRef.current.style.transform = barTransform;
      barGlowRef.current.style.opacity = p.toFixed(4);
    }

    // Compensate smoothly for the crystal bubble's { x: 0.90, y: 0.82 } backdropScale
    // in exact lockstep with `lensOpacity`, and keep resting scale at 1.00001 so Chromium
    // never switches text/icon rasterization mode on the final closing frame.
    for (let i = 0; i < tabCount; i++) {
      const btn = tabBtnRefs.current[i];
      if (!btn) continue;
      const proximity = clamp(1 - Math.abs(i - state.value), 0, 1);
      const scaleFactor = lensOpacity * proximity;
      const tabScaleX = safeScale(1 + 0.15 * scaleFactor);
      const tabScaleY = safeScale(1 + 0.25 * scaleFactor);
      const itemOffsetX = panelOffsetX + (i - centerIndex) * sw * barScaleDelta;
      const itemTxStr = Math.abs(itemOffsetX) < 0.005 ? '0px' : `${itemOffsetX.toFixed(2)}px`;
      btn.style.transform = `translate3d(${itemTxStr}, 0, 0) scale3d(${tabScaleX.toFixed(5)}, ${tabScaleY.toFixed(5)}, 1)`;
    }

    if (state.isPressed && pointerIdRef.current !== null) {
      const nearest = Math.round(clamp(state.value, 0, Math.max(0, itemsRef.current.length - 1)));
      if (nearest !== lastHoverReportedRef.current) {
        lastHoverReportedRef.current = nearest;
        setLiveHoverIndex(nearest);
      }
    }
  }, []);

  const startLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const ctrl = controllerRef.current;
      if (!ctrl) {
        rafRef.current = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;

      const state = ctrl.update(dt);
      const panelSpring = panelOffsetSpringRef.current;
      if (panelSpring) {
        panelSpring.update(dt);
      }
      applyVisualState(state);

      if (!ctrl.isAtRest() || (panelSpring !== null && !panelSpring.isAtRest())) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [applyVisualState]);

  // Keep live DOM vars synchronized across commits
  useLayoutEffect(() => {
    const ctrl = controllerRef.current;
    if (ctrl) {
      applyVisualState(ctrl.getState());
    }
  });

  // Measure track width & per-tab slot width
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      // Prefer untransformed layout width so bar swell during scrub never skews slotWidth
      const layoutW = el.clientWidth > 0 ? el.clientWidth : rect.width;
      if (layoutW > 0) {
        barWidthRef.current = layoutW;
      }
      const innerWidth = Math.max(64, layoutW - TRACK_PADDING_X * 2);
      const nextSlot = innerWidth / Math.max(1, itemsRef.current.length);
      slotWidthRef.current = nextSlot;
      setSlotWidth((prev) => (Math.abs(prev - nextSlot) > 0.01 ? nextSlot : prev));

      const ctrl = controllerRef.current;
      if (ctrl) {
        applyVisualState(ctrl.getState());
      }
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [count, applyVisualState]);

  // Cleanup rAF on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Sync forceScrubPreview prop
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (forceScrubPreview) {
      startTabIndexRef.current = activeIndexRef.current;
      if (!ctrl.pressing) {
        ctrl.press();
      }
      setIsScrubbing(true);
      startLoop();
    } else if (pointerIdRef.current === null) {
      if (ctrl.pressing) {
        ctrl.release();
      }
      setIsScrubbing(false);
      startLoop();
    }
  }, [forceScrubPreview, startLoop]);

  // Keep range & snapPoints synchronized with item list
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setValueRange([0, maxIndex]);
    ctrl.setSnapPoints(enabledSnapPoints);
  }, [maxIndex, enabledSnapPoints]);

  // Smoothly animate bubble when activeId changes externally (e.g. scroll spy)
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || pointerIdRef.current !== null) return;
    if (Math.abs(ctrl.targetValue - activeIndex) > 0.001) {
      if (forceScrubPreviewRef.current) {
        ctrl.updateValue(activeIndex);
      } else {
        ctrl.animateToValue(activeIndex);
      }
      startLoop();
    }
  }, [activeIndex, startLoop]);

  const commitIndex = useCallback((idx: number) => {
    const item = itemsRef.current[idx];
    if (item && !item.disabled && item.id !== itemsRef.current[activeIndexRef.current]?.id) {
      onChangeRef.current(item.id);
    }
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button > 0 || itemsRef.current.length === 0 || pointerIdRef.current !== null) return;
      const ctrl = controllerRef.current;
      const track = trackRef.current;
      if (!ctrl || !track) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or interrupted touch pointers may reject capture
      }
      pointerIdRef.current = e.pointerId;
      startXRef.current = e.clientX;
      lastDragClientXRef.current = e.clientX;
      rawPanelOffsetRef.current = panelOffsetSpringRef.current?.value ?? 0;
      hasDraggedRef.current = false;

      const rect = track.getBoundingClientRect();
      const layoutW = track.clientWidth > 0 ? track.clientWidth : rect.width;
      if (layoutW > 0) {
        barWidthRef.current = layoutW;
      }
      const scaleRatio = layoutW > 0 && rect.width > 0 ? rect.width / layoutW : 1;
      const sw = Math.max(1, (layoutW - TRACK_PADDING_X * 2) / itemsRef.current.length);
      slotWidthRef.current = sw;

      const relX = (e.clientX - rect.left) / scaleRatio - TRACK_PADDING_X;
      const touchedIdx = clamp(Math.floor(relX / sw), 0, Math.max(0, itemsRef.current.length - 1));
      startTabIndexRef.current = touchedIdx;
      lastHoverReportedRef.current = touchedIdx;

      ctrl.press({ x: e.clientX, y: e.clientY });
      // Pull bubble immediately toward the touched tab for responsive iOS 26 feel
      if (!itemsRef.current[touchedIdx]?.disabled) {
        ctrl.updateValue(touchedIdx);
      }

      setLiveHoverIndex(touchedIdx);
      setIsScrubbing(true);
      startLoop();
    },
    [startLoop]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (pointerIdRef.current !== e.pointerId) return;
      const ctrl = controllerRef.current;
      if (!ctrl) return;

      const dx = e.clientX - lastDragClientXRef.current;
      lastDragClientXRef.current = e.clientX;

      if (!hasDraggedRef.current && Math.abs(e.clientX - startXRef.current) > 5) {
        hasDraggedRef.current = true;
      }

      if (hasDraggedRef.current) {
        const safeBarW = Math.max(200, barWidthRef.current);
        rawPanelOffsetRef.current = clamp(rawPanelOffsetRef.current + dx, -safeBarW, safeBarW);
        panelOffsetSpringRef.current?.snapTo(rawPanelOffsetRef.current);
        const spanPx = Math.max(1, Math.max(1, itemsRef.current.length - 1) * slotWidthRef.current);
        ctrl.updateDragPosition({ x: e.clientX, y: e.clientY }, spanPx, true);
        startLoop();
      }
    },
    [startLoop]
  );

  const finishPointer = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      if (pointerIdRef.current !== e.pointerId) return;
      pointerIdRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture was already released by the browser
      }

      const ctrl = controllerRef.current;
      const keepScrub = forceScrubPreviewRef.current;
      setIsScrubbing(keepScrub);
      setLiveHoverIndex(null);
      rawPanelOffsetRef.current = 0;
      panelOffsetSpringRef.current?.setTarget(0);
      if (!ctrl) return;

      if (cancelled) {
        ctrl.updateValue(activeIndexRef.current);
        if (!keepScrub) {
          ctrl.release();
        }
        startLoop();
        return;
      }

      if (!hasDraggedRef.current) {
        const tappedIdx = startTabIndexRef.current;
        if (!itemsRef.current[tappedIdx]?.disabled) {
          ctrl.updateValue(tappedIdx);
          if (!keepScrub) {
            ctrl.release();
          }
          startLoop();
          commitIndex(tappedIdx);
        } else {
          ctrl.updateValue(activeIndexRef.current);
          if (!keepScrub) {
            ctrl.release();
          }
          startLoop();
        }
      } else {
        const snappedIdx = clamp(
          Math.round(ctrl.targetValue),
          0,
          Math.max(0, itemsRef.current.length - 1)
        );
        if (keepScrub) {
          ctrl.updateValue(snappedIdx);
        } else {
          ctrl.release();
        }
        startLoop();
        const finalIdx = keepScrub
          ? snappedIdx
          : clamp(Math.round(ctrl.targetValue), 0, Math.max(0, itemsRef.current.length - 1));
        commitIndex(finalIdx);
      }
    },
    [commitIndex, startLoop]
  );

  const handleTabKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
      const list = itemsRef.current;
      if (list.length <= 1) return;

      const findNextEnabled = (start: number, stepDir: 1 | -1): number => {
        for (let offset = 1; offset <= list.length; offset++) {
          const candidate = (start + offset * stepDir + list.length) % list.length;
          if (!list[candidate].disabled) return candidate;
        }
        return start;
      };

      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') {
        nextIdx = findNextEnabled(currentIdx, 1);
      } else if (e.key === 'ArrowLeft') {
        nextIdx = findNextEnabled(currentIdx, -1);
      } else if (e.key === 'Home') {
        nextIdx = list.findIndex((item) => !item.disabled);
      } else if (e.key === 'End') {
        for (let i = list.length - 1; i >= 0; i--) {
          if (!list[i].disabled) {
            nextIdx = i;
            break;
          }
        }
      }

      if (nextIdx !== null && nextIdx >= 0) {
        e.preventDefault();
        tabBtnRefs.current[nextIdx]?.focus();
        const ctrl = controllerRef.current;
        if (ctrl) {
          if (forceScrubPreviewRef.current) {
            ctrl.updateValue(nextIdx);
          } else {
            ctrl.animateToValue(nextIdx);
          }
          startLoop();
        }
        commitIndex(nextIdx);
      }
    },
    [commitIndex, startLoop]
  );

  const effectiveBarBlur = barBlur !== undefined ? barBlur : variant === 'clear' ? 0 : 8;
  const effectiveBarRefraction = barRefractionAmount !== undefined ? barRefractionAmount : 24;
  const barChromatic = chromaticAberration !== undefined ? chromaticAberration : 0;
  const bubbleChromatic =
    chromaticAberration === undefined
      ? 1
      : chromaticAberration === false || chromaticAberration === 0
        ? 0
        : 1;
  const highlightedIndex = liveHoverIndex !== null ? liveHoverIndex : activeIndex;
  const effectiveLensDisabled = Boolean(disableSvgFilter);

  const lensSizeStyle = useMemo<React.CSSProperties>(
    () => ({ width: `${slotWidth}px` }),
    [slotWidth]
  );

  const wrapperStyle: React.CSSProperties = accentColor
    ? ({ ...style, '--lgc-tab-active-color': accentColor } as React.CSSProperties)
    : style ?? {};

  return (
    <div
      className={['lgc-scope', 'lgc-tabs-wrapper', className ?? ''].filter(Boolean).join(' ')}
      style={wrapperStyle}
      data-lgc-theme={resolvedTheme}
      data-lgc-variant={variant}
      data-scrubbing={isScrubbing || forceScrubPreview ? 'true' : undefined}
    >
      <nav className="lgc-tabs-bar-shell" aria-label={ariaLabel}>
        {/* Decorative frosted capsule bar as a sibling (NOT ancestor) so the 1.39x scrub lens is never trapped in a Backdrop Root */}
        <LiquidGlassSurface
          ref={barSurfaceRef}
          as="div"
          preset="tabBar"
          profile="circle-map"
          variant={variant}
          tint={tint}
          theme={theme}
          shape="capsule"
          blur={effectiveBarBlur}
          refractionHeight={24}
          refractionAmount={effectiveBarRefraction}
          surfaceColor={barSurfaceColor}
          depthEffect={0}
          chromaticAberration={barChromatic}
          highlight={TAB_DEFAULT_HIGHLIGHT}
          disableSvgFilter={disableSvgFilter}
          pointerEvents="none"
          aria-hidden="true"
          className="lgc-tabs-bar-surface"
        />

        {/* Kyant0 InteractiveHighlight additive glow (+0.08 wash + +0.15 96px radial spotlight tracking bubble X) */}
        <div ref={barGlowRef} className="lgc-tabs-bar-glow" aria-hidden="true" />

        <div
          ref={trackRef}
          role="tablist"
          aria-orientation="horizontal"
          className="lgc-tabs-track"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onLostPointerCapture={(e) => finishPointer(e, true)}
          onDragStart={(e) => e.preventDefault()}
        >
          {/* Clean flat resting highlight pill (sits BEHIND icons/labels; dissolves 1 -> 0 on scrub) */}
          <div
            ref={underlayRef}
            className="lgc-tabs-underlay-bubble"
            style={{ width: `${slotWidth}px` }}
            aria-hidden="true"
          />

          {/* Tab items (z-index: 2 — sit UNDER the z-index: 3 crystal droplet so icons & labels are genuinely refracted during press/scrub) */}
          {items.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const isHighlighted = idx === highlightedIndex;
            const showBadge =
              item.badge !== undefined && item.badge !== false && item.badge !== '';
            const isDotBadge = item.badge === true;

            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabBtnRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={!showLabels ? item.label : undefined}
                tabIndex={isSelected ? 0 : -1}
                disabled={item.disabled}
                data-active={isHighlighted ? 'true' : undefined}
                className="lgc-tabs-item"
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                <span className="lgc-tabs-icon-wrap" aria-hidden="true">
                  {item.icon}
                  {showBadge && (
                    <span
                      className={
                        isDotBadge ? 'lgc-tabs-badge lgc-tabs-badge--dot' : 'lgc-tabs-badge'
                      }
                    >
                      {!isDotBadge ? item.badge : null}
                    </span>
                  )}
                </span>
                {showLabels && <span className="lgc-tabs-label">{item.label}</span>}
              </button>
            );
          })}

          {/* 0-blur refractive crystal droplet floating ABOVE tab items (z-index: 3, pointer-events: none) so it refracts icons, labels, frosted bar, glow, and wallpaper in real time without any parent Backdrop Root */}
          <LiquidGlassSurface
            ref={lensSurfaceRef}
            preset="tabBubble"
            profile="circle-map"
            variant="clear"
            theme={theme}
            shape="capsule"
            blur={0}
            quality={TAB_BUBBLE_QUALITY}
            refractionHeight={10}
            refractionAmount={14}
            backdropScale={TAB_BUBBLE_BACKDROP_SCALE}
            depthEffect={0}
            chromaticAberration={bubbleChromatic}
            surfaceColor="transparent"
            highlight={TAB_DEFAULT_HIGHLIGHT}
            initialSize={{ width: Math.round(slotWidth), height: BUBBLE_HEIGHT }}
            morphProgress={0}
            interactive={false}
            interactiveHighlight={false}
            disableSvgFilter={effectiveLensDisabled}
            pointerEvents="none"
            aria-hidden="true"
            style={lensSizeStyle}
            className="lgc-tabs-lens-surface"
          />
        </div>
      </nav>

      {fab && (
        <LiquidButton
          shape="circle"
          size="lg"
          variant={fab.variant ?? (fab.tint ? 'tinted' : variant)}
          tint={fab.tint}
          surfaceColor={fab.surfaceColor}
          blur={fab.blur !== undefined ? fab.blur : effectiveBarBlur}
          refractionAmount={fab.refractionAmount !== undefined ? fab.refractionAmount : effectiveBarRefraction}
          theme={theme}
          active={fab.active}
          disabled={fab.disabled}
          chromaticAberration={barChromatic}
          disableSvgFilter={disableSvgFilter}
          onClick={fab.onClick}
          aria-label={fab.label}
          title={fab.label}
          className="lgc-tabs-fab-host"
          icon={<span className="lgc-tabs-fab-icon">{fab.icon}</span>}
        />
      )}
    </div>
  );
}
