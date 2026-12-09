import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { LiquidGlassSurface } from '../LiquidGlassSurface';
import { useResolvedTheme } from '../hooks';
import { DampedDragController, type DampedDragState } from '../physics';
import type { HighlightConfig, LiquidGlassTheme } from '../types';
import './components.css';

export interface LiquidToggleProps {
  /** Controlled checked state. */
  checked: boolean;
  /** Called when the toggle state changes via click, drag, or keyboard. */
  onChange: (checked: boolean) => void;
  /** Disables pointer and keyboard interaction. */
  disabled?: boolean;
  /** Active track accent color (defaults to Kyant0/iOS green '#34C759' light / '#30D158' dark). */
  activeColor?: string;
  /** Light/dark appearance adaptation. */
  theme?: LiquidGlassTheme;
  /** Optional visible label rendered next to the toggle. */
  label?: React.ReactNode;
  /** Optional helper description rendered beneath `label`. */
  description?: React.ReactNode;
  /** Optional override for chromatic aberration on the refractive lens thumb (default 1). */
  chromaticAberration?: boolean | number;
  /** Locks the thumb into the pressed 1.5x crystal-droplet state for live inspection / QA. */
  forcePressed?: boolean;
  /** Disable SVG filter refraction and force CSS fallback. */
  disableSvgFilter?: boolean;
  id?: string;
  name?: string;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
}

/** Exact Kyant0 geometry: 64px track - 40px thumb - 4px horizontal inset (2px each side) = 20px travel. */
const TOGGLE_TRAVEL_PX = 20;
const TOGGLE_TRACK_W = 64;
const TOGGLE_TRACK_H = 28;
const TOGGLE_TRACK_HALF_W = TOGGLE_TRACK_W / 2;
const TOGGLE_TRACK_HALF_H = TOGGLE_TRACK_H / 2;
const TOGGLE_THUMB_BASE_CENTER_X = 22;
const TOGGLE_THUMB_HALF_W = 20;
const TOGGLE_THUMB_HALF_H = 12;
/** Padding around the 64x28 track for the unified GPU-composited SVG stage (112x76). */
const TOGGLE_STAGE_PAD = 24;
const TOGGLE_STAGE_W = TOGGLE_TRACK_W + TOGGLE_STAGE_PAD * 2;
const TOGGLE_STAGE_H = TOGGLE_TRACK_H + TOGGLE_STAGE_PAD * 2;
const TOGGLE_PRESSED_SCALE = 1.6;
const THUMB_INITIAL_SIZE = { width: 40, height: 24 } as const;
const TOGGLE_BACKDROP_SCALE = { x: 1, y: 1 } as const;
const TOGGLE_INNER_TRACK_SCALE_X = 0.72;
const TOGGLE_INNER_TRACK_SCALE_Y = 0.75;
const TOGGLE_REFRACTION_HEIGHT = 4.5;
const TOGGLE_REFRACTION_AMOUNT = 9.8;
const TOGGLE_THUMB_HIGHLIGHT: HighlightConfig = {
  style: 'ambient',
  width: 0.45,
  blurRadius: 0.2,
  alpha: 1.0,
};
const REST_SCALE = 1.00001;
const REST_SCALE_EPS = 2e-5;

type RgbaTuple = readonly [number, number, number, number];
const TRACK_OFF_LIGHT: RgbaTuple = [120, 120, 120, 0.2];
const TRACK_OFF_DARK: RgbaTuple = [120, 120, 128, 0.36];

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function safeScale(s: number): number {
  return Math.abs(s - 1) <= REST_SCALE_EPS ? REST_SCALE : s;
}

function parseColorToRgba(color: string): RgbaTuple | null {
  const c = color.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(c);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16),
        1,
      ];
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(c);
  if (rgbMatch) {
    return [
      Number(rgbMatch[1]),
      Number(rgbMatch[2]),
      Number(rgbMatch[3]),
      rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1,
    ];
  }
  return null;
}

function formatLerpedTrackColor(
  offColor: RgbaTuple,
  onColor: RgbaTuple | null,
  fallbackOnCss: string,
  fraction: number
): string {
  const t = clamp(fraction, 0, 1);
  if (!onColor) {
    const pct = Number((t * 100).toFixed(2));
    return `color-mix(in srgb, ${fallbackOnCss} ${pct}%, rgba(${offColor[0]}, ${offColor[1]}, ${offColor[2]}, ${offColor[3]}))`;
  }
  const r = Math.round(lerp(offColor[0], onColor[0], t));
  const g = Math.round(lerp(offColor[1], onColor[1], t));
  const b = Math.round(lerp(offColor[2], onColor[2], t));
  const a = Number(lerp(offColor[3], onColor[3], t).toFixed(4));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function LiquidToggle({
  checked,
  onChange,
  disabled = false,
  activeColor,
  theme = 'auto',
  label,
  description,
  chromaticAberration = 1,
  forcePressed = false,
  disableSvgFilter,
  id,
  name,
  className,
  style,
  ariaLabel,
}: LiquidToggleProps): React.ReactElement {
  const autoId = useId();
  const safeId = autoId.replace(/[^a-zA-Z0-9_-]/g, '');
  const controlId = id ?? `lgc-toggle-${autoId}`;
  const maskId = `lgc-toggle-cutout-${safeId}`;
  const clipId = `lgc-toggle-scaled-clip-${safeId}`;
  const labelId = label !== undefined ? `${controlId}-label` : undefined;
  const descId = description !== undefined ? `${controlId}-desc` : undefined;

  const resolvedTheme = useResolvedTheme(theme);
  const resolvedActiveColor =
    activeColor ?? (resolvedTheme === 'dark' ? '#30D158' : '#34C759');
  const trackOffRgba: RgbaTuple =
    resolvedTheme === 'dark' ? TRACK_OFF_DARK : TRACK_OFF_LIGHT;
  const trackOnRgba = parseColorToRgba(resolvedActiveColor);

  const trackOuterRectRef = useRef<SVGRectElement | null>(null);
  const cutoutRectRef = useRef<SVGRectElement | null>(null);
  const clipRectRef = useRef<SVGRectElement | null>(null);
  const scaledTrackGroupRef = useRef<SVGGElement | null>(null);
  const scaledTrackRectRef = useRef<SVGRectElement | null>(null);
  const thumbWrapRef = useRef<HTMLDivElement | null>(null);
  const thumbSurfaceRef = useRef<HTMLElement | null>(null);
  const thumbCoreRef = useRef<HTMLDivElement | null>(null);
  const lastAppliedRef = useRef<{
    p: number;
    x: number;
    sx: number;
    sy: number;
    trackBg: string;
  } | null>(null);
  const initialTrackBgRef = useRef<string | null>(null);
  if (initialTrackBgRef.current === null) {
    initialTrackBgRef.current = formatLerpedTrackColor(
      trackOffRgba,
      trackOnRgba,
      resolvedActiveColor,
      checked ? 1 : 0
    );
  }

  const trackColorConfigRef = useRef({
    offRgba: trackOffRgba,
    onRgba: trackOnRgba,
    activeCss: resolvedActiveColor,
  });
  trackColorConfigRef.current = {
    offRgba: trackOffRgba,
    onRgba: trackOnRgba,
    activeCss: resolvedActiveColor,
  };

  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const forcePressedRef = useRef(forcePressed);
  forcePressedRef.current = forcePressed;

  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef<number>(0);
  const hasDraggedRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  const [isPressedVisual, setIsPressedVisual] = useState(forcePressed);

  const controllerRef = useRef<DampedDragController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DampedDragController({
      initialValue: checked ? 1 : 0,
      valueRange: [0, 1],
      snapPoints: [0, 1],
      visibilityThreshold: 0.0002,
      initialScale: 1.0,
      pressedScale: TOGGLE_PRESSED_SCALE,
      rubberBandOvershoot: 0,
      velocitySquashStrength: 0.1,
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
    const x = state.clampedProgress * TOGGLE_TRAVEL_PX;
    const cx = TOGGLE_THUMB_BASE_CENTER_X + x;

    // Critically-damped scaleX/scaleY from DampedDragController guarantees 0 overshoot,
    // 0 reversals, and exact phase-lock on close while keeping smooth velocity stretch
    // during active horizontal drag. Resting at 1.00001 prevents Chromium Viz/Skia snap.
    const rawSx = Math.max(1.0, state.scaleX);
    const rawSy = Math.max(1.0, state.scaleY);
    const sx = safeScale(rawSx);
    const sy = safeScale(rawSy);

    // Exact Kyant0 continuous RGBA track color lerp: lerp(trackColor, accentColor, fraction)
    const cfg = trackColorConfigRef.current;
    const trackBg = formatLerpedTrackColor(
      cfg.offRgba,
      cfg.onRgba,
      cfg.activeCss,
      state.clampedProgress
    );

    // Skip redundant DOM/SVG attribute writes once settled so Chromium never re-rasterizes
    // the track mask/clip layer unnecessarily.
    const prev = lastAppliedRef.current;
    if (
      prev !== null &&
      Math.abs(prev.p - p) < 1e-5 &&
      Math.abs(prev.x - x) < 1e-4 &&
      Math.abs(prev.sx - sx) < 1e-5 &&
      Math.abs(prev.sy - sy) < 1e-5 &&
      prev.trackBg === trackBg
    ) {
      return;
    }
    lastAppliedRef.current = { p, x, sx, sy, trackBg };

    // Solidify the #FFFFFF pill core cleanly ahead of p -> 0 (opaque by p <= 0.16)
    // and fade rim/inner-shadow smoothly so the crystal interior is completely veiled
    // before the final settle. Keep inner track fixed at (0.72, 0.75) and fade its
    // cutout/opacity purely under the opaque white pill (p in [0.02, 0.18]).
    const coreOpacity = clamp(1 - smoothstep(0.16, 0.86, p), 0, 1);
    const glassFxOpacity = smoothstep(0.15, 0.9, p);
    const trackCutoutOpacity = smoothstep(0.02, 0.18, p);

    const hw = TOGGLE_THUMB_HALF_W * rawSx;
    const hh = TOGGLE_THUMB_HALF_H * rawSy;
    const rectXStr = (cx - hw).toFixed(3);
    const rectYStr = (TOGGLE_TRACK_HALF_H - hh).toFixed(3);
    const rectWStr = (hw * 2).toFixed(3);
    const rectHStr = (hh * 2).toFixed(3);
    const rectRStr = hh.toFixed(3);
    const fxStr = glassFxOpacity.toFixed(4);
    const cutoutStr = trackCutoutOpacity.toFixed(4);

    if (trackOuterRectRef.current) {
      trackOuterRectRef.current.setAttribute('fill', trackBg);
    }

    // Both the outer track cutout mask and the scaled inner track clip share the EXACT
    // same vector coordinates inside a single permanently GPU-composited <svg> stage —
    // eliminating CSS clip-path: inset() pixel rounding and layer promotion/demotion jitter.
    if (cutoutRectRef.current) {
      cutoutRectRef.current.setAttribute('x', rectXStr);
      cutoutRectRef.current.setAttribute('y', rectYStr);
      cutoutRectRef.current.setAttribute('width', rectWStr);
      cutoutRectRef.current.setAttribute('height', rectHStr);
      cutoutRectRef.current.setAttribute('rx', rectRStr);
      cutoutRectRef.current.setAttribute('ry', rectRStr);
      cutoutRectRef.current.setAttribute('fill-opacity', cutoutStr);
    }

    if (clipRectRef.current) {
      clipRectRef.current.setAttribute('x', rectXStr);
      clipRectRef.current.setAttribute('y', rectYStr);
      clipRectRef.current.setAttribute('width', rectWStr);
      clipRectRef.current.setAttribute('height', rectHStr);
      clipRectRef.current.setAttribute('rx', rectRStr);
      clipRectRef.current.setAttribute('ry', rectRStr);
    }

    if (scaledTrackGroupRef.current) {
      scaledTrackGroupRef.current.setAttribute('opacity', cutoutStr);
    }

    if (scaledTrackRectRef.current) {
      // Exact v8 scaling of the 64x28 track at (0.72, 0.75) around thumb center (cx, 14):
      // constant scale prevents any inner-track shifting or shrinking while closing.
      const scaledLeft = cx * (1 - TOGGLE_INNER_TRACK_SCALE_X);
      const scaledW = TOGGLE_TRACK_W * TOGGLE_INNER_TRACK_SCALE_X;
      const scaledTop = TOGGLE_TRACK_HALF_H * (1 - TOGGLE_INNER_TRACK_SCALE_Y);
      const scaledH = TOGGLE_TRACK_H * TOGGLE_INNER_TRACK_SCALE_Y;
      const scaledRx = TOGGLE_TRACK_HALF_H * TOGGLE_INNER_TRACK_SCALE_X;
      const scaledRy = TOGGLE_TRACK_HALF_H * TOGGLE_INNER_TRACK_SCALE_Y;
      scaledTrackRectRef.current.setAttribute('x', scaledLeft.toFixed(3));
      scaledTrackRectRef.current.setAttribute('y', scaledTop.toFixed(3));
      scaledTrackRectRef.current.setAttribute('width', scaledW.toFixed(3));
      scaledTrackRectRef.current.setAttribute('height', scaledH.toFixed(3));
      scaledTrackRectRef.current.setAttribute('rx', scaledRx.toFixed(3));
      scaledTrackRectRef.current.setAttribute('ry', scaledRy.toFixed(3));
      scaledTrackRectRef.current.setAttribute('fill', trackBg);
    }

    if (thumbWrapRef.current) {
      thumbWrapRef.current.style.transform = `translate3d(${x.toFixed(3)}px, 0, 0) scale3d(${sx.toFixed(5)}, ${sy.toFixed(5)}, 1)`;
      thumbWrapRef.current.style.setProperty('--lg-rim-alpha-mul', fxStr);
      thumbWrapRef.current.style.setProperty('--lg-inner-shadow-opacity', fxStr);
    }
    if (thumbSurfaceRef.current) {
      thumbSurfaceRef.current.style.setProperty('--lg-rim-alpha-mul', fxStr);
      thumbSurfaceRef.current.style.setProperty('--lg-inner-shadow-opacity', fxStr);
    }
    if (thumbCoreRef.current) {
      thumbCoreRef.current.style.opacity = coreOpacity.toFixed(4);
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

      const forceInspectSettled =
        forcePressedRef.current &&
        pointerIdRef.current === null &&
        Math.abs(state.pressProgress - 1) <= 0.00025 &&
        Math.abs(state.scaleX - TOGGLE_PRESSED_SCALE) <= 0.0005 &&
        Math.abs(state.scaleY - TOGGLE_PRESSED_SCALE) <= 0.0005 &&
        Math.abs(state.value - state.targetValue) <= 0.00025 &&
        Math.abs(state.velocity) <= 0.001;

      if (forceInspectSettled) {
        applyVisualState({
          ...state,
          value: state.targetValue,
          clampedProgress: clamp(state.targetValue, 0, 1),
          pressProgress: 1,
          scaleX: TOGGLE_PRESSED_SCALE,
          scaleY: TOGGLE_PRESSED_SCALE,
          velocity: 0,
        });
        rafRef.current = null;
        return;
      }

      applyVisualState(state);

      if (!ctrl.isAtRest()) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [applyVisualState]);

  // Keep live DOM vars synchronized across commits & cleanup rAF on unmount
  useLayoutEffect(() => {
    const ctrl = controllerRef.current;
    if (ctrl) {
      applyVisualState(ctrl.getState());
    }
  });

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Sync forcePressed preview prop
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (forcePressed) {
      if (!ctrl.pressing) {
        ctrl.press();
      }
      setIsPressedVisual(true);
      startLoop();
    } else if (pointerIdRef.current === null) {
      if (ctrl.pressing) {
        ctrl.release();
      }
      setIsPressedVisual(false);
      startLoop();
    }
  }, [forcePressed, startLoop]);

  // Sync external checked prop updates when not actively dragging
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || pointerIdRef.current !== null) return;
    const target = checked ? 1 : 0;
    if (Math.abs(ctrl.targetValue - target) > 0.001) {
      ctrl.updateValue(target);
      startLoop();
    }
  }, [checked, startLoop]);

  const triggerToggle = useCallback(() => {
    if (disabled) return;
    const ctrl = controllerRef.current;
    const next = !checkedRef.current;
    if (ctrl) {
      if (forcePressedRef.current) {
        ctrl.updateValue(next ? 1 : 0);
      } else {
        ctrl.animateToValue(next ? 1 : 0);
      }
      startLoop();
    }
    onChangeRef.current(next);
  }, [disabled, startLoop]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || e.button > 0 || pointerIdRef.current !== null) return;
      const ctrl = controllerRef.current;
      if (!ctrl) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or interrupted touch pointers may reject capture
      }
      pointerIdRef.current = e.pointerId;
      startXRef.current = e.clientX;
      hasDraggedRef.current = false;

      ctrl.press({ x: e.clientX, y: e.clientY });
      setIsPressedVisual(true);
      startLoop();
    },
    [disabled, startLoop]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || pointerIdRef.current !== e.pointerId) return;
      const ctrl = controllerRef.current;
      if (!ctrl) return;

      if (!hasDraggedRef.current && Math.abs(e.clientX - startXRef.current) > 5) {
        hasDraggedRef.current = true;
      }
      if (hasDraggedRef.current) {
        ctrl.updateDragPosition({ x: e.clientX, y: e.clientY }, TOGGLE_TRAVEL_PX, true);
        startLoop();
      }
    },
    [disabled, startLoop]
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
      const keepPressed = forcePressedRef.current;
      setIsPressedVisual(keepPressed);
      if (!ctrl) return;

      if (cancelled) {
        ctrl.updateValue(checkedRef.current ? 1 : 0);
        if (!keepPressed) {
          ctrl.release();
        }
        startLoop();
        return;
      }

      if (!hasDraggedRef.current) {
        const next = !checkedRef.current;
        ctrl.updateValue(next ? 1 : 0);
        if (!keepPressed) {
          ctrl.release();
        }
        startLoop();
        onChangeRef.current(next);
      } else {
        const snappedChecked = ctrl.targetValue >= 0.5;
        if (keepPressed) {
          ctrl.updateValue(snappedChecked ? 1 : 0);
        } else {
          ctrl.release();
        }
        startLoop();
        const resolvedChecked = keepPressed ? snappedChecked : ctrl.targetValue >= 0.5;
        if (resolvedChecked !== checkedRef.current) {
          onChangeRef.current(resolvedChecked);
        }
      }
    },
    [startLoop]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        triggerToggle();
      } else if (e.key === 'ArrowRight' && !checkedRef.current) {
        e.preventDefault();
        triggerToggle();
      } else if (e.key === 'ArrowLeft' && checkedRef.current) {
        e.preventDefault();
        triggerToggle();
      }
    },
    [disabled, triggerToggle]
  );

  const rowClasses = [
    'lgc-scope',
    'lgc-toggle-row',
    disabled ? 'lgc-toggle-row--disabled' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={rowClasses} style={style} data-lgc-theme={resolvedTheme}>
      {name && <input type="hidden" name={name} value={checked ? 'on' : 'off'} />}

      <div
        id={controlId}
        role="switch"
        tabIndex={disabled ? -1 : 0}
        aria-checked={checked}
        aria-disabled={disabled || undefined}
        aria-label={ariaLabel}
        aria-labelledby={!ariaLabel ? labelId : undefined}
        aria-describedby={descId}
        data-pressed={isPressedVisual || forcePressed ? 'true' : undefined}
        className="lgc-toggle-control"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onLostPointerCapture={(e) => finishPointer(e, true)}
        onDragStart={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
      >
        {/* Single permanently GPU-composited SVG stage unifying outer track cutout and
            clipped inner scaled track in the exact same vector coordinate system (zero CSS
            clip-path rounding or compositor layer promotion/demotion jitter). */}
        <svg
          className="lgc-toggle-track-svg"
          viewBox={`${-TOGGLE_STAGE_PAD} ${-TOGGLE_STAGE_PAD} ${TOGGLE_STAGE_W} ${TOGGLE_STAGE_H}`}
          width={TOGGLE_STAGE_W}
          height={TOGGLE_STAGE_H}
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <mask
              id={maskId}
              maskUnits="userSpaceOnUse"
              maskContentUnits="userSpaceOnUse"
              x={-TOGGLE_STAGE_PAD}
              y={-TOGGLE_STAGE_PAD}
              width={TOGGLE_STAGE_W}
              height={TOGGLE_STAGE_H}
            >
              <rect
                x={-TOGGLE_STAGE_PAD}
                y={-TOGGLE_STAGE_PAD}
                width={TOGGLE_STAGE_W}
                height={TOGGLE_STAGE_H}
                fill="white"
              />
              <rect
                ref={cutoutRectRef}
                x="2"
                y="2"
                width="40"
                height="24"
                rx="12"
                ry="12"
                fill="black"
                fillOpacity="0"
                shapeRendering="geometricPrecision"
              />
            </mask>
            <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
              <rect
                ref={clipRectRef}
                x="2"
                y="2"
                width="40"
                height="24"
                rx="12"
                ry="12"
                shapeRendering="geometricPrecision"
              />
            </clipPath>
          </defs>

          <rect
            ref={trackOuterRectRef}
            x="0"
            y="0"
            width={TOGGLE_TRACK_W}
            height={TOGGLE_TRACK_H}
            rx={TOGGLE_TRACK_HALF_H}
            ry={TOGGLE_TRACK_HALF_H}
            fill={initialTrackBgRef.current}
            mask={`url(#${maskId})`}
            shapeRendering="geometricPrecision"
          />

          <g ref={scaledTrackGroupRef} clipPath={`url(#${clipId})`} opacity="0">
            <rect
              ref={scaledTrackRectRef}
              x="0"
              y="0"
              width={TOGGLE_TRACK_W}
              height={TOGGLE_TRACK_H}
              rx={TOGGLE_TRACK_HALF_H}
              ry={TOGGLE_TRACK_HALF_H}
              fill={initialTrackBgRef.current}
              shapeRendering="geometricPrecision"
            />
          </g>
        </svg>

        <div ref={thumbWrapRef} className="lgc-toggle-thumb-wrap" aria-hidden="true">
          <LiquidGlassSurface
            ref={thumbSurfaceRef}
            preset="toggleThumb"
            profile="circle-map"
            variant="clear"
            theme={theme}
            blur={0}
            refractionHeight={TOGGLE_REFRACTION_HEIGHT}
            refractionAmount={TOGGLE_REFRACTION_AMOUNT}
            backdropScale={TOGGLE_BACKDROP_SCALE}
            depthEffect={0}
            chromaticAberration={chromaticAberration}
            surfaceColor="transparent"
            highlight={TOGGLE_THUMB_HIGHLIGHT}
            initialSize={THUMB_INITIAL_SIZE}
            morphProgress={0}
            interactive={false}
            interactiveHighlight={false}
            disableSvgFilter={disableSvgFilter}
            pointerEvents="none"
            className="lgc-toggle-thumb-surface"
          >
            <div ref={thumbCoreRef} className="lgc-toggle-thumb-core" />
          </LiquidGlassSurface>
        </div>
      </div>

      {(label !== undefined || description !== undefined) && (
        <div className="lgc-toggle-text" onClick={triggerToggle}>
          {label !== undefined && (
            <span id={labelId} className="lgc-toggle-label">
              {label}
            </span>
          )}
          {description !== undefined && (
            <span id={descId} className="lgc-toggle-description">
              {description}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
