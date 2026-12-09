import { useCallback, useEffect, useRef, type PointerEventHandler, type RefObject } from 'react';
import {
  InteractiveHighlightController,
  SpringSolver,
  computeVelocityScale,
  rubberBand,
} from '../physics';
import type {
  ResolvedInteractiveConfig,
  ResolvedInteractiveHighlightConfig,
} from '../types';

export interface UseLiquidGlassPhysicsOptions {
  /** Ref to the LiquidGlassSurface root DOM element. */
  elementRef: RefObject<HTMLElement | null>;
  /** Resolved interactive spring / squash-and-stretch config. */
  interactive: ResolvedInteractiveConfig;
  /** Resolved pointer-tracking radial bloom config. */
  interactiveHighlight: ResolvedInteractiveHighlightConfig;
  /** External morph progress (0..1) from draggable controls (Toggle/Slider/TabBubble). */
  morphProgress?: number;
  /** Optional external velocity vector in px/s for velocity-driven squash & stretch. */
  externalVelocity?: { x: number; y: number } | null;
  /** Disable motion deformation when user prefers reduced motion. */
  reducedMotion?: boolean;
}

export interface LiquidGlassPointerHandlers {
  onPointerEnter: PointerEventHandler<HTMLElement>;
  onPointerDown: PointerEventHandler<HTMLElement>;
  onPointerMove: PointerEventHandler<HTMLElement>;
  onPointerUp: PointerEventHandler<HTMLElement>;
  onPointerCancel: PointerEventHandler<HTMLElement>;
  onPointerLeave: PointerEventHandler<HTMLElement>;
}

// Non-identity rest scale (1 + 1e-5, ~0.003px on a 300px control) prevents Chromium's
// Viz/Skia compositor from toggling IsIdentityOrIntegerTranslation() at the exact final
// release frame (1.00001 -> 1.00000), which otherwise snaps both the surface border and
// its internal `backdrop-filter: url(#...)` refraction by ~1-2 device pixels on PC.
const INTERACTIVE_REST_SCALE = 1.00001;
const INTERACTIVE_REST_SCALE_STR = '1.00001';
const INTERACTIVE_UNIT_GUARD_EPS = 2e-5;

function formatInteractiveScale(scale: number): string {
  if (!Number.isFinite(scale) || Math.abs(scale - 1) <= INTERACTIVE_UNIT_GUARD_EPS) {
    return INTERACTIVE_REST_SCALE_STR;
  }
  return scale.toFixed(5);
}

/**
 * Drives 60fps spring-based squash & stretch, rubber-band press pull,
 * external velocity morphing, and `mix-blend-mode: plus-lighter` pointer bloom
 * by writing CSS custom properties directly to the surface DOM node inside a
 * self-stopping `requestAnimationFrame` loop (zero per-frame React re-renders).
 */
export function useLiquidGlassPhysics(
  options: UseLiquidGlassPhysicsOptions
): LiquidGlassPointerHandlers {
  const {
    elementRef,
    interactive,
    interactiveHighlight,
    morphProgress = 0,
    externalVelocity = null,
    reducedMotion = false,
  } = options;

  const isActive = interactive.enabled || interactiveHighlight.enabled || morphProgress > 0;

  const controllerRef = useRef<InteractiveHighlightController | null>(null);
  const morphSpringRef = useRef<SpringSolver | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number>(0);

  // Track pointer velocity during press/drag for velocity-driven morphing
  const pointerVelRef = useRef<{ x: number; y: number; lastX: number; lastY: number; lastMs: number }>({
    x: 0,
    y: 0,
    lastX: 0,
    lastY: 0,
    lastMs: 0,
  });

  // Keep latest options in a ref so the rAF loop always reads current values without restarting
  const optsRef = useRef(options);
  optsRef.current = options;

  const getController = useCallback((): InteractiveHighlightController => {
    if (!controllerRef.current) {
      // Enforce critically damped pressProgressSpring (>= 1.0) so NO caller preset
      // (springDamping: 0.5-0.6) can re-introduce clamped-at-zero ghost second bounce.
      controllerRef.current = new InteractiveHighlightController({
        hoverIntensity: 0.45,
        pressIntensity: 1.0,
        pressSpring: {
          dampingRatio: Math.max(1.0, optsRef.current.interactive.springDamping),
          stiffness: Math.max(420, optsRef.current.interactive.springStiffness),
        },
        glowSpring: {
          dampingRatio: Math.max(0.9, optsRef.current.interactive.springDamping),
          stiffness: Math.max(320, optsRef.current.interactive.springStiffness),
        },
        positionSpring: {
          dampingRatio: 1.0,
          stiffness: 360,
        },
      });
    }
    return controllerRef.current;
  }, []);

  const getMorphSpring = useCallback((): SpringSolver => {
    if (!morphSpringRef.current) {
      morphSpringRef.current = new SpringSolver(optsRef.current.morphProgress ?? 0, {
        dampingRatio: optsRef.current.interactive.springDamping,
        stiffness: optsRef.current.interactive.springStiffness,
        visibilityThreshold: 0.001,
      });
    }
    return morphSpringRef.current;
  }, []);

  const writeVarsToDom = useCallback(() => {
    const el = optsRef.current.elementRef.current;
    if (!el) return;

    const {
      interactive: interCfg,
      interactiveHighlight: bloomCfg,
      externalVelocity: extVel,
      reducedMotion: isReduced,
    } = optsRef.current;

    const ctrl = getController();
    const morphSpring = getMorphSpring();
    const state = ctrl.getState();
    const morph = Math.max(0, Math.min(1, morphSpring.value));

    const width = Math.max(1, el.offsetWidth);
    const height = Math.max(1, el.offsetHeight);
    const minDim = Math.min(width, height);
    const maxDim = Math.max(width, height);

    // 1. Interactive pointer bloom CSS custom properties (Kyant0: 1.5 * minDim radial + 0.08 wash)
    if (bloomCfg.enabled) {
      const bloomOpacity = Math.max(0, Math.min(1, state.intensity * bloomCfg.intensity));
      const dynamicBloomRadius = Math.max(24, 1.5 * minDim);
      el.style.setProperty('--lg-pointer-x', `${(state.normalizedX * 100).toFixed(2)}%`);
      el.style.setProperty('--lg-pointer-y', `${(state.normalizedY * 100).toFixed(2)}%`);
      el.style.setProperty('--lg-bloom-radius', `${dynamicBloomRadius.toFixed(1)}px`);
      el.style.setProperty('--lg-bloom-opacity', bloomOpacity.toFixed(4));
    }

    // 2. Interactive spring squash & stretch + subtle rubber-band pull
    if (interCfg.enabled && !isReduced) {
      const rawActiveProgress = Math.max(state.pressProgress, morph);
      const activeProgress = rawActiveProgress < 1e-4 ? 0 : rawActiveProgress;
      // Subtle tactile press swell (~1.03 on standard buttons) while preserving explicit
      // larger droplet morph scales (e.g. 1.393x tabBubble, 1.5x toggle/slider thumb).
      const heightAdaptiveScale = 1 + 1.5 / Math.max(height, 28);
      const effectivePressScale =
        interCfg.pressScale > 1.15 || interCfg.pressScale < 1
          ? interCfg.pressScale
          : heightAdaptiveScale;
      const baseScale = 1 + (effectivePressScale - 1) * activeProgress;

      let tx = 0;
      let ty = 0;
      let scaleX = baseScale;
      let scaleY = baseScale;

      if (interCfg.squashStretch && activeProgress > 0) {
        const off = ctrl.offset;
        if (Math.abs(off.x) > 0.01 || Math.abs(off.y) > 0.01) {
          const maxShift = Math.min(2.5, minDim * 0.06);
          tx = Math.max(
            -2.5,
            Math.min(2.5, rubberBand(off.x, maxShift, interCfg.rubberBand * 0.35) * activeProgress)
          );
          ty = Math.max(
            -2.5,
            Math.min(2.5, rubberBand(off.y, maxShift, interCfg.rubberBand * 0.35) * activeProgress)
          );

          const dragScaleGain = Math.min(0.016, Math.max(0.008, (effectivePressScale - 1) * 0.32)) * activeProgress;
          const angle = Math.atan2(off.y, off.x);
          const pullX = Math.min(
            1,
            Math.abs((Math.cos(angle) * off.x) / maxDim) * Math.min(1, width / height)
          );
          const pullY = Math.min(
            1,
            Math.abs((Math.sin(angle) * off.y) / maxDim) * Math.min(1, height / width)
          );

          scaleX += dragScaleGain * pullX;
          scaleY += dragScaleGain * pullY;
        }
      }

      if (interCfg.velocityMorph) {
        const vx = extVel
          ? extVel.x
          : activeProgress > 0
            ? pointerVelRef.current.x * activeProgress
            : 0;
        const vy = extVel
          ? extVel.y
          : activeProgress > 0
            ? pointerVelRef.current.y * activeProgress
            : 0;
        if (Math.abs(vx) > 2 || Math.abs(vy) > 2) {
          const velRes = computeVelocityScale(vx, vy, {
            maxStretch: 0.14,
            sensitivity: 0.0005,
            volumePreservation: 0.7,
            baseScale: 1.0,
          });
          scaleX *= velRes.scaleX;
          scaleY *= velRes.scaleY;
        }
      }

      // Guarantee exact 0px offset at rest and smooth landing onto INTERACTIVE_REST_SCALE
      // without ever hitting exact 1.00000 (prevents Chromium backdrop-filter layer snap).
      if (Math.abs(tx) < 0.005) tx = 0;
      if (Math.abs(ty) < 0.005) ty = 0;
      if (Math.abs(scaleX - 1) <= INTERACTIVE_UNIT_GUARD_EPS) scaleX = INTERACTIVE_REST_SCALE;
      if (Math.abs(scaleY - 1) <= INTERACTIVE_UNIT_GUARD_EPS) scaleY = INTERACTIVE_REST_SCALE;

      el.style.setProperty('--lg-tx', tx === 0 ? '0px' : `${tx.toFixed(2)}px`);
      el.style.setProperty('--lg-ty', ty === 0 ? '0px' : `${ty.toFixed(2)}px`);
      el.style.setProperty('--lg-scale-x', formatInteractiveScale(scaleX));
      el.style.setProperty('--lg-scale-y', formatInteractiveScale(scaleY));
    } else if (interCfg.enabled && isReduced) {
      el.style.setProperty('--lg-tx', '0px');
      el.style.setProperty('--lg-ty', '0px');
      el.style.setProperty('--lg-scale-x', '1');
      el.style.setProperty('--lg-scale-y', '1');
    }
  }, [getController, getMorphSpring]);

  const startLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastFrameMsRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (now: number) => {
      const dt = Math.min(0.064, Math.max(0.001, (now - lastFrameMsRef.current) / 1000));
      lastFrameMsRef.current = now;

      const ctrl = getController();
      const morphSpring = getMorphSpring();

      ctrl.update(dt);
      morphSpring.update(dt);

      // Exponentially decay tracked pointer velocity so stretch settles cleanly
      const vel = pointerVelRef.current;
      vel.x *= Math.exp(-14 * dt);
      vel.y *= Math.exp(-14 * dt);
      if (Math.abs(vel.x) < 0.5) vel.x = 0;
      if (Math.abs(vel.y) < 0.5) vel.y = 0;

      writeVarsToDom();

      const extVel = optsRef.current.externalVelocity;
      const hasExternalVel =
        extVel !== null && extVel !== undefined && (Math.abs(extVel.x) > 2 || Math.abs(extVel.y) > 2);
      const settled =
        ctrl.isAtRest() &&
        morphSpring.isAtRest() &&
        vel.x === 0 &&
        vel.y === 0 &&
        !hasExternalVel;

      if (settled) {
        rafIdRef.current = null;
      } else {
        rafIdRef.current = window.requestAnimationFrame(tick);
      }
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [getController, getMorphSpring, writeVarsToDom]);

  // Sync external morphProgress & velocity into the spring loop
  useEffect(() => {
    if (!isActive) return;
    const morphSpring = getMorphSpring();
    morphSpring.setConfig({
      dampingRatio: interactive.springDamping,
      stiffness: interactive.springStiffness,
    });
    if (reducedMotion) {
      morphSpring.snapTo(morphProgress);
      writeVarsToDom();
    } else {
      morphSpring.setTarget(morphProgress);
      startLoop();
    }
  }, [
    isActive,
    morphProgress,
    externalVelocity?.x,
    externalVelocity?.y,
    interactive.springDamping,
    interactive.springStiffness,
    reducedMotion,
    getMorphSpring,
    startLoop,
    writeVarsToDom,
  ]);

  // Reset transform/bloom vars cleanly if interactive flags are toggled off dynamically
  useEffect(() => {
    const el = elementRef.current;
    if (!el) return;
    if (!interactive.enabled || reducedMotion) {
      el.style.setProperty('--lg-tx', '0px');
      el.style.setProperty('--lg-ty', '0px');
      el.style.setProperty('--lg-scale-x', '1');
      el.style.setProperty('--lg-scale-y', '1');
    }
    if (!interactiveHighlight.enabled) {
      el.style.setProperty('--lg-bloom-opacity', '0');
    }
  }, [elementRef, interactive.enabled, interactiveHighlight.enabled, reducedMotion]);

  // Cleanup animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const onPointerEnter = useCallback<PointerEventHandler<HTMLElement>>(
    (e) => {
      if (e.pointerType === 'touch') return;
      const { interactiveHighlight: bloomCfg, interactive: interCfg } = optsRef.current;
      if (!bloomCfg.enabled && !interCfg.enabled) return;
      if (bloomCfg.enabled && !bloomCfg.trackHover && !interCfg.enabled) return;
      const el = elementRef.current;
      if (!el) return;
      if (bloomCfg.trackHover) {
        getController().onPointerEnter(e.clientX, e.clientY, el.getBoundingClientRect());
        startLoop();
      }
    },
    [elementRef, getController, startLoop]
  );

  const onPointerDown = useCallback<PointerEventHandler<HTMLElement>>(
    (e) => {
      const { interactiveHighlight: bloomCfg, interactive: interCfg } = optsRef.current;
      if (!bloomCfg.enabled && !interCfg.enabled) return;
      const el = elementRef.current;
      if (!el) return;

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      pointerVelRef.current = { x: 0, y: 0, lastX: e.clientX, lastY: e.clientY, lastMs: now };

      if (interCfg.enabled || bloomCfg.trackPress) {
        getController().onPointerDown(e.clientX, e.clientY, el.getBoundingClientRect());
        startLoop();
      }
    },
    [elementRef, getController, startLoop]
  );

  const onPointerMove = useCallback<PointerEventHandler<HTMLElement>>(
    (e) => {
      const { interactiveHighlight: bloomCfg, interactive: interCfg } = optsRef.current;
      if (!bloomCfg.enabled && !interCfg.enabled) return;
      const ctrl = getController();
      if (e.pointerType === 'touch' && !ctrl.getState().isPressed) return;
      const el = elementRef.current;
      if (!el) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const vel = pointerVelRef.current;
      const dt = (now - vel.lastMs) / 1000;
      if (dt > 0.002 && ctrl.getState().isPressed) {
        const vx = (e.clientX - vel.lastX) / dt;
        const vy = (e.clientY - vel.lastY) / dt;
        vel.x = vel.x * 0.4 + vx * 0.6;
        vel.y = vel.y * 0.4 + vy * 0.6;
      }
      vel.lastX = e.clientX;
      vel.lastY = e.clientY;
      vel.lastMs = now;

      ctrl.onPointerMove(e.clientX, e.clientY, el.getBoundingClientRect());
      startLoop();
    },
    [elementRef, getController, startLoop]
  );

  const onPointerUp = useCallback<PointerEventHandler<HTMLElement>>(
    (e) => {
      if (!controllerRef.current) return;
      const isCoarsePointer = e.pointerType === 'touch' || e.pointerType === 'pen';
      controllerRef.current.onPointerUp(isCoarsePointer);
      startLoop();
    },
    [startLoop]
  );

  const onPointerCancel = useCallback<PointerEventHandler<HTMLElement>>(() => {
    if (!controllerRef.current) return;
    controllerRef.current.onPointerCancel();
    startLoop();
  }, [startLoop]);

  const onPointerLeave = useCallback<PointerEventHandler<HTMLElement>>(() => {
    if (!controllerRef.current) return;
    controllerRef.current.onPointerLeave();
    if (controllerRef.current.getState().isPressed) {
      controllerRef.current.onPointerUp();
    }
    startLoop();
  }, [startLoop]);

  return {
    onPointerEnter,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
  };
}
