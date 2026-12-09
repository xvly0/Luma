import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import type { ElementDimensions } from '../types';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface UseElementSizeOptions {
  /** Initial dimensions before first DOM measurement / ResizeObserver callback. */
  initialSize?: ElementDimensions;
  /**
   * Pixel quantization step to avoid redundant SVG displacement map
   * regenerations on sub-pixel layout fluctuations. Defaults to `1`.
   */
  quantizePx?: number;
  /** Disable observation when not needed (e.g. CSS fallback mode). */
  disabled?: boolean;
}

function quantizeDimension(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const safeStep = step > 0 ? step : 1;
  return Math.max(1, Math.round(value / safeStep) * safeStep);
}

/**
 * Reads an element's untransformed CSS border-box size so spring scale/stretch
 * transforms never trigger spurious displacement map regenerations.
 */
function measureElementBorderBox(el: HTMLElement): ElementDimensions {
  const offsetW = el.offsetWidth;
  const offsetH = el.offsetHeight;
  if (offsetW > 0 || offsetH > 0) {
    return { width: offsetW, height: offsetH };
  }
  const rect = el.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

/**
 * Observes an element's CSS border-box dimensions via `ResizeObserver` with
 * rAF batching and pixel quantization for smooth, jank-free SVG filter updates.
 */
export function useElementSize(
  ref: RefObject<HTMLElement | null>,
  options: UseElementSizeOptions = {}
): ElementDimensions {
  const { initialSize, quantizePx = 1, disabled = false } = options;

  const [size, setSize] = useState<ElementDimensions>(() => ({
    width: initialSize ? quantizeDimension(initialSize.width, quantizePx) : 0,
    height: initialSize ? quantizeDimension(initialSize.height, quantizePx) : 0,
  }));

  useIsomorphicLayoutEffect(() => {
    if (disabled) return;
    const el = ref.current;
    if (!el) return;

    let rafId: number | null = null;
    let pendingWidth = 0;
    let pendingHeight = 0;

    const commitSize = (rawWidth: number, rawHeight: number) => {
      const nextWidth = quantizeDimension(rawWidth, quantizePx);
      const nextHeight = quantizeDimension(rawHeight, quantizePx);
      setSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight }
      );
    };

    const scheduleCommit = (rawWidth: number, rawHeight: number) => {
      pendingWidth = rawWidth;
      pendingHeight = rawHeight;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        commitSize(pendingWidth, pendingHeight);
      });
    };

    // Immediate synchronous initial measurement on mount
    const initial = measureElementBorderBox(el);
    if (initial.width > 0 && initial.height > 0) {
      commitSize(initial.width, initial.height);
    }

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;

      // Prefer borderBoxSize (untransformed CSS border-box matching backdrop-filter)
      const rawBorderBox = entry.borderBoxSize as
        | readonly ResizeObserverSize[]
        | ResizeObserverSize
        | undefined;
      const borderBox = Array.isArray(rawBorderBox) ? rawBorderBox[0] : rawBorderBox;

      if (borderBox && (borderBox.inlineSize > 0 || borderBox.blockSize > 0)) {
        scheduleCommit(borderBox.inlineSize, borderBox.blockSize);
        return;
      }

      const fallback = measureElementBorderBox(el);
      scheduleCommit(fallback.width, fallback.height);
    });

    observer.observe(el, { box: 'border-box' });

    return () => {
      observer.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [ref, quantizePx, disabled]);

  return size;
}
