import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SPRING_PRESETS, SpringSolver } from '../liquid-glass';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Drives silky-smooth spring entrance & exit directly on the LiquidGlassSurface
 * DOM node itself (never on an ancestor wrapper), preventing Chromium Backdrop Root
 * flashes on open and abrupt unmounts/snaps on close.
 */
export function useLiquidModalSpring(open: boolean, enabled: boolean) {
  const [mounted, setMounted] = useState(open);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const springRef = useRef<SpringSolver | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastMsRef = useRef<number>(0);

  if (!springRef.current) {
    springRef.current = new SpringSolver(open ? 1 : 0, SPRING_PRESETS.liquidBubble);
  }

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  const applyProgress = (p: number) => {
    const scrimOpacity = Math.max(0, Math.min(1, p));
    const panelOpacity = Math.max(0, Math.min(1, p * 1.25));
    const scale = 0.91 + 0.09 * p;
    const ty = (1 - p) * 14;

    if (scrimRef.current) {
      scrimRef.current.style.opacity = scrimOpacity.toFixed(4);
    }
    if (surfaceRef.current) {
      surfaceRef.current.style.opacity = panelOpacity.toFixed(4);
      surfaceRef.current.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    }
  };

  // Apply starting state synchronously before first paint so frame 0 never flashes at full scale
  useIsomorphicLayoutEffect(() => {
    if (!enabled || !mounted || !springRef.current) return;
    applyProgress(springRef.current.value);
  }, [enabled, mounted]);

  useEffect(() => {
    if (!enabled) {
      if (!open) setMounted(false);
      return;
    }
    if (!mounted) return;
    const spring = springRef.current;
    if (!spring) return;

    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduced) {
      spring.snapTo(open ? 1 : 0);
      applyProgress(open ? 1 : 0);
      if (!open) setMounted(false);
      return;
    }

    spring.setConfig(
      open
        ? { dampingRatio: 0.86, stiffness: 360, visibilityThreshold: 0.002 }
        : { dampingRatio: 1.0, stiffness: 520, visibilityThreshold: 0.004 }
    );
    spring.setTarget(open ? 1 : 0);
    applyProgress(spring.value);

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    lastMsRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMsRef.current) / 1000));
      lastMsRef.current = now;
      const val = spring.update(dt);
      applyProgress(val);

      if (!spring.isAtRest()) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        if (open) {
          // Settle cleanly onto crisp final values
          applyProgress(1);
        } else {
          setMounted(false);
        }
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [enabled, mounted, open]);

  return {
    mounted: enabled ? mounted : open,
    scrimRef,
    surfaceRef,
  };
}
