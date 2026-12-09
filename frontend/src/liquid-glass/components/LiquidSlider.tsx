import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { LiquidGlassSurface } from '../LiquidGlassSurface';
import { useResolvedTheme } from '../hooks';
import { DampedDragController, type DampedDragState } from '../physics';
import type { HighlightConfig, LiquidGlassTheme } from '../types';
import './components.css';

export interface LiquidSliderProps {
  /** Controlled numeric value inside `[min, max]`. */
  value: number;
  /** Minimum slider value (default 0). */
  min?: number;
  /** Maximum slider value (default 100). */
  max?: number;
  /** Step increment for quantization and keyboard arrows (default 1). */
  step?: number;
  /** Fired continuously as the slider is dragged or adjusted. */
  onChange: (value: number) => void;
  /** Optional callback fired when dragging stops or keyboard commit occurs. */
  onChangeEnd?: (value: number) => void;
  /** Disables interaction. */
  disabled?: boolean;
  /** Active track accent color (defaults to Kyant0/iOS blue '#0088FF' light / '#0091FF' dark). */
  activeColor?: string;
  /** Optional visible label above the slider track. */
  label?: React.ReactNode;
  /** Show live formatted numeric readout alongside `label` (defaults to true when `label` is set). */
  showValue?: boolean;
  /** Custom value readout formatter. */
  formatValue?: (value: number) => string;
  /** Light/dark appearance adaptation. */
  theme?: LiquidGlassTheme;
  /** Optional override for chromatic aberration on the refractive lens thumb (default 1). */
  chromaticAberration?: boolean | number;
  /** Locks the thumb into the pressed 1.5x crystal-droplet state for live inspection / QA. */
  forcePressed?: boolean;
  /** Disable SVG filter refraction and force CSS fallback. */
  disableSvgFilter?: boolean;
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
}

/** Exact v8 geometry: 40x24 capsule thumb scaling smoothly 1.0 -> 1.5x over a 6px flat inset track. */
const SLIDER_THUMB_WIDTH = 40;
const SLIDER_THUMB_HALF = SLIDER_THUMB_WIDTH / 2;
const SLIDER_PRESSED_SCALE = 1.5;
const THUMB_INITIAL_SIZE = { width: 40, height: 24 } as const;
const SLIDER_BACKDROP_SCALE = { x: 1, y: 1 } as const;
const SLIDER_THUMB_HIGHLIGHT: HighlightConfig = {
  style: 'ambient',
  width: 0.45,
  blurRadius: 0.2,
  alpha: 1.0,
};
const REST_SCALE = 1.00001;
const REST_SCALE_EPS = 2e-5;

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

function quantizeValue(raw: number, min: number, max: number, step?: number): number {
  const clamped = clamp(raw, min, max);
  if (!step || step <= 0 || !Number.isFinite(step)) return clamped;
  const steps = Math.round((clamped - min) / step);
  const snapped = min + steps * step;
  const stepStr = step.toString();
  const decimals = stepStr.includes('.') ? stepStr.split('.')[1].length : 0;
  const rounded = Number(snapped.toFixed(Math.min(8, decimals + 2)));
  return clamp(rounded, min, max);
}

function defaultFormatValue(value: number, step?: number): string {
  if (!step || step >= 1) {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }
  const decimals = Math.min(3, (step.toString().split('.')[1] || '').length);
  return value.toFixed(decimals);
}

export function LiquidSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  onChangeEnd,
  disabled = false,
  activeColor,
  label,
  showValue,
  formatValue,
  theme = 'auto',
  chromaticAberration = 1,
  forcePressed = false,
  disableSvgFilter,
  id,
  className,
  style,
  ariaLabel,
}: LiquidSliderProps): React.ReactElement {
  const autoId = useId();
  const controlId = id ?? `lgc-slider-${autoId}`;
  const labelId = label !== undefined ? `${controlId}-label` : undefined;

  const resolvedTheme = useResolvedTheme(theme);
  const resolvedActiveColor =
    activeColor ?? (resolvedTheme === 'dark' ? '#0091FF' : '#0088FF');
  const safeMax = max > min ? max : min + 1;
  const safeValue = clamp(value, min, safeMax);

  const controlRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbWrapRef = useRef<HTMLDivElement | null>(null);
  const thumbSurfaceRef = useRef<HTMLElement | null>(null);
  const thumbCoreRef = useRef<HTMLDivElement | null>(null);

  const trackWidthRef = useRef<number>(180);
  const trackOffsetRef = useRef<number>(SLIDER_THUMB_HALF);
  const lastAppliedRef = useRef<{
    p: number;
    frac: number;
    centerX: number;
    sx: number;
    sy: number;
  } | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  const valueRef = useRef(safeValue);
  valueRef.current = safeValue;
  const lastEmittedRef = useRef(safeValue);
  const minRef = useRef(min);
  minRef.current = min;
  const maxRef = useRef(safeMax);
  maxRef.current = safeMax;
  const stepRef = useRef(step);
  stepRef.current = step;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onChangeEndRef = useRef(onChangeEnd);
  onChangeEndRef.current = onChangeEnd;
  const forcePressedRef = useRef(forcePressed);
  forcePressedRef.current = forcePressed;

  const [isDragging, setIsDragging] = useState(forcePressed);

  const controllerRef = useRef<DampedDragController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DampedDragController({
      initialValue: safeValue,
      valueRange: [min, safeMax],
      visibilityThreshold: Math.max(1e-5, (safeMax - min) * 0.0002),
      initialScale: 1.0,
      pressedScale: SLIDER_PRESSED_SCALE,
      rubberBandOvershoot: 0,
      velocitySquashStrength: 0.12,
      momentumFactor: 0.035,
      axis: 'horizontal',
      valueSpring: { dampingRatio: 1.0, stiffness: 1000 },
      pressProgressSpring: { dampingRatio: 1.0, stiffness: 450, visibilityThreshold: 0.0002 },
      scaleXSpring: { dampingRatio: 1.0, stiffness: 450, visibilityThreshold: 0.0002 },
      scaleYSpring: { dampingRatio: 1.0, stiffness: 450, visibilityThreshold: 0.0002 },
    });
  }

  const applyVisualState = useCallback((state: DampedDragState) => {
    const p = clamp(state.pressProgress, 0, 1);
    const frac = clamp(state.clampedProgress, 0, 1);
    const trackW = Math.max(1, trackWidthRef.current);
    const trackLeft = trackOffsetRef.current;

    // Exact Kyant0 LiquidSlider geometry: .lgc-slider-track is inset by SLIDER_THUMB_HALF (20px)
    // on both sides. Thumb center travels from x = trackLeft (0%) to x = trackLeft + trackW (100%),
    // and the blue fill scales strictly linearly from 0% to 100% of trackW with zero endpoint snap.
    const centerX = trackLeft + frac * trackW;

    // Critically-damped scaleX/scaleY from DampedDragController guarantees 0 overshoot,
    // 0 reversals, and exact phase-lock on close while keeping smooth velocity stretch
    // during active horizontal drag. Resting at 1.00001 prevents Chromium Viz/Skia snap.
    const sx = safeScale(Math.max(1.0, state.scaleX));
    const sy = safeScale(Math.max(1.0, state.scaleY));

    const prev = lastAppliedRef.current;
    if (
      prev !== null &&
      Math.abs(prev.p - p) < 1e-5 &&
      Math.abs(prev.frac - frac) < 1e-5 &&
      Math.abs(prev.centerX - centerX) < 1e-3 &&
      Math.abs(prev.sx - sx) < 1e-5 &&
      Math.abs(prev.sy - sy) < 1e-5
    ) {
      return;
    }
    lastAppliedRef.current = { p, frac, centerX, sx, sy };

    // Solidify the #FFFFFF pill core cleanly ahead of p -> 0 (opaque by p <= 0.15)
    // while dissolving rim & inner shadow smoothly so the refracted interior is completely
    // veiled before rest — zero visible refraction shift or tremor on close.
    const coreOpacity = clamp(1 - smoothstep(0.15, 0.85, p), 0, 1);
    const glassFxOpacity = smoothstep(0.15, 0.9, p);
    const fxStr = glassFxOpacity.toFixed(4);

    if (thumbWrapRef.current) {
      thumbWrapRef.current.style.transform = `translate3d(${centerX.toFixed(2)}px, 0, 0) scale3d(${sx.toFixed(5)}, ${sy.toFixed(5)}, 1)`;
      thumbWrapRef.current.style.setProperty('--lg-rim-alpha-mul', fxStr);
      thumbWrapRef.current.style.setProperty('--lg-inner-shadow-opacity', fxStr);
    }
    if (thumbSurfaceRef.current) {
      thumbSurfaceRef.current.style.setProperty('--lg-rim-alpha-mul', fxStr);
      thumbSurfaceRef.current.style.setProperty('--lg-inner-shadow-opacity', fxStr);
    }
    if (fillRef.current) {
      fillRef.current.style.width = `${(frac * 100).toFixed(4)}%`;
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
      applyVisualState(state);

      if (!ctrl.isAtRest()) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [applyVisualState]);

  const getTrackMetrics = useCallback(() => {
    const trackEl = trackRef.current;
    const controlEl = controlRef.current;
    if (trackEl && controlEl) {
      const trackRect = trackEl.getBoundingClientRect();
      const controlRect = controlEl.getBoundingClientRect();
      if (trackRect.width > 0) {
        trackWidthRef.current = trackRect.width;
        trackOffsetRef.current = trackRect.left - controlRect.left;
        return trackRect;
      }
    }
    if (controlEl) {
      const rect = controlEl.getBoundingClientRect();
      const fallbackW = Math.max(1, rect.width - SLIDER_THUMB_WIDTH);
      trackWidthRef.current = fallbackW;
      trackOffsetRef.current = SLIDER_THUMB_HALF;
      return {
        left: rect.left + SLIDER_THUMB_HALF,
        right: rect.left + SLIDER_THUMB_HALF + fallbackW,
        width: fallbackW,
      };
    }
    return null;
  }, []);

  // Keep live DOM geometry & vars synchronized across commits before paint
  useLayoutEffect(() => {
    getTrackMetrics();
    const ctrl = controllerRef.current;
    if (ctrl) {
      applyVisualState(ctrl.getState());
    }
  });

  // Measure inset track width dynamically on resize
  useEffect(() => {
    const trackEl = trackRef.current;
    const controlEl = controlRef.current;
    if (!trackEl && !controlEl) return;

    const measure = () => {
      if (getTrackMetrics()) {
        const ctrl = controllerRef.current;
        if (ctrl) {
          applyVisualState(ctrl.getState());
        }
      }
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      if (trackEl) ro.observe(trackEl);
      if (controlEl) ro.observe(controlEl);
      return () => ro.disconnect();
    }
    return undefined;
  }, [applyVisualState, getTrackMetrics]);

  // Cleanup rAF on unmount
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
      setIsDragging(true);
      startLoop();
    } else if (pointerIdRef.current === null) {
      if (ctrl.pressing) {
        ctrl.release();
      }
      setIsDragging(false);
      startLoop();
    }
  }, [forcePressed, startLoop]);

  // Keep valueRange in sync if min/max change
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setValueRange([min, safeMax]);
    applyVisualState(ctrl.getState());
  }, [min, safeMax, applyVisualState]);

  // Sync external controlled value updates when not actively dragging
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || pointerIdRef.current !== null) return;
    lastEmittedRef.current = safeValue;
    if (Math.abs(ctrl.targetValue - safeValue) > 1e-4) {
      ctrl.updateValue(safeValue);
      startLoop();
    }
  }, [safeValue, startLoop]);

  const emitQuantized = useCallback((rawVal: number) => {
    const q = quantizeValue(rawVal, minRef.current, maxRef.current, stepRef.current);
    if (Math.abs(q - lastEmittedRef.current) > 1e-9) {
      lastEmittedRef.current = q;
      onChangeRef.current(q);
    }
    return q;
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || e.button > 0 || pointerIdRef.current !== null) return;
      const ctrl = controllerRef.current;
      const trackRect = getTrackMetrics();
      if (!ctrl || !trackRect) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or interrupted touch pointers may reject capture
      }
      pointerIdRef.current = e.pointerId;

      const trackW = Math.max(1, trackRect.width);
      const clampedX = clamp(e.clientX, trackRect.left, trackRect.right);
      const normalized = clamp((clampedX - trackRect.left) / trackW, 0, 1);
      const targetVal = minRef.current + normalized * (maxRef.current - minRef.current);

      ctrl.press({ x: clampedX, y: e.clientY });
      ctrl.updateValue(targetVal);
      emitQuantized(targetVal);

      setIsDragging(true);
      startLoop();
    },
    [disabled, emitQuantized, getTrackMetrics, startLoop]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || pointerIdRef.current !== e.pointerId) return;
      const ctrl = controllerRef.current;
      const trackRect = getTrackMetrics();
      if (!ctrl || !trackRect) return;

      const trackW = Math.max(1, trackRect.width);
      const clampedX = clamp(e.clientX, trackRect.left, trackRect.right);
      const normalized = clamp((clampedX - trackRect.left) / trackW, 0, 1);
      const targetVal = minRef.current + normalized * (maxRef.current - minRef.current);

      ctrl.updateDragPosition({ x: clampedX, y: e.clientY }, trackW, true);
      ctrl.updateValue(targetVal);
      emitQuantized(targetVal);
      startLoop();
    },
    [disabled, emitQuantized, getTrackMetrics, startLoop]
  );

  const finishPointer = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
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
      setIsDragging(keepPressed);
      if (!ctrl) return;

      if (!keepPressed) {
        ctrl.release();
      }
      const finalQ = emitQuantized(ctrl.targetValue);
      if (Math.abs(finalQ - ctrl.targetValue) > 1e-6) {
        ctrl.updateValue(finalQ);
      }
      startLoop();
      onChangeEndRef.current?.(finalQ);
    },
    [emitQuantized, startLoop]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const s = stepRef.current > 0 ? stepRef.current : (maxRef.current - minRef.current) / 100;
      const bigStep = s * 10;
      let next: number | null = null;

      switch (e.key) {
        case 'ArrowRight':
        case 'ArrowUp':
          next = valueRef.current + s;
          break;
        case 'ArrowLeft':
        case 'ArrowDown':
          next = valueRef.current - s;
          break;
        case 'PageUp':
          next = valueRef.current + bigStep;
          break;
        case 'PageDown':
          next = valueRef.current - bigStep;
          break;
        case 'Home':
          next = minRef.current;
          break;
        case 'End':
          next = maxRef.current;
          break;
        default:
          return;
      }

      e.preventDefault();
      const q = quantizeValue(next, minRef.current, maxRef.current, stepRef.current);
      const ctrl = controllerRef.current;
      if (ctrl) {
        if (forcePressedRef.current) {
          ctrl.updateValue(q);
        } else {
          ctrl.animateToValue(q);
        }
        startLoop();
      }
      if (Math.abs(q - lastEmittedRef.current) > 1e-9) {
        lastEmittedRef.current = q;
        onChangeRef.current(q);
      }
      onChangeEndRef.current?.(q);
    },
    [disabled, startLoop]
  );

  const formattedValue = formatValue
    ? formatValue(safeValue)
    : defaultFormatValue(safeValue, step);
  const shouldShowValue = showValue ?? label !== undefined;

  const rootClasses = [
    'lgc-scope',
    'lgc-slider-root',
    disabled ? 'lgc-slider-root--disabled' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={rootClasses} style={style} data-lgc-theme={resolvedTheme}>
      {(label !== undefined || shouldShowValue) && (
        <div className="lgc-slider-header">
          {label !== undefined && (
            <span id={labelId} className="lgc-slider-label">
              {label}
            </span>
          )}
          {shouldShowValue && <span className="lgc-slider-value">{formattedValue}</span>}
        </div>
      )}

      <div
        ref={controlRef}
        id={controlId}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-valuemin={min}
        aria-valuemax={safeMax}
        aria-valuenow={safeValue}
        aria-valuetext={formattedValue}
        aria-disabled={disabled || undefined}
        aria-label={ariaLabel}
        aria-labelledby={!ariaLabel ? labelId : undefined}
        data-dragging={isDragging || forcePressed ? 'true' : undefined}
        className="lgc-slider-control"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onLostPointerCapture={finishPointer}
        onDragStart={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
      >
        <div ref={trackRef} className="lgc-slider-track" aria-hidden="true">
          <div
            ref={fillRef}
            className="lgc-slider-fill"
            style={{ background: resolvedActiveColor }}
          />
        </div>

        <div ref={thumbWrapRef} className="lgc-slider-thumb-wrap" aria-hidden="true">
          <LiquidGlassSurface
            ref={thumbSurfaceRef}
            preset="sliderThumb"
            profile="circle-map"
            variant="clear"
            theme={theme}
            blur={0}
            refractionHeight={10}
            refractionAmount={14}
            backdropScale={SLIDER_BACKDROP_SCALE}
            depthEffect={0}
            chromaticAberration={chromaticAberration}
            surfaceColor="transparent"
            highlight={SLIDER_THUMB_HIGHLIGHT}
            initialSize={THUMB_INITIAL_SIZE}
            morphProgress={0}
            interactive={false}
            interactiveHighlight={false}
            disableSvgFilter={disableSvgFilter}
            pointerEvents="none"
            className="lgc-slider-thumb-surface"
          >
            <div ref={thumbCoreRef} className="lgc-slider-thumb-core" />
          </LiquidGlassSurface>
        </div>
      </div>
    </div>
  );
}
