import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LiquidGlassSurface } from '../LiquidGlassSurface';
import { useResolvedTheme } from '../hooks';
import { SPRING_PRESETS, SpringSolver } from '../physics';
import type {
  CornerRadii,
  LiquidGlassTheme,
  LiquidGlassVariant,
  TintInput,
} from '../types';
import './components.css';

export interface LiquidDialogProps {
  /** Controls modal visibility with spring entrance & exit animations. */
  open: boolean;
  /** Called when the user dismisses the dialog via Escape, backdrop click, or close button. */
  onClose: () => void;
  /** Optional dialog title rendered in the header. */
  title?: React.ReactNode;
  /** Optional supporting description rendered below `title`. */
  description?: React.ReactNode;
  /** Optional footer slot for primary/secondary actions. */
  footer?: React.ReactNode;
  /** Material variant ('regular' | 'tinted' | 'clear' | 'custom'). Defaults to 'regular'. */
  variant?: LiquidGlassVariant;
  /** Translucent tint color or structured tint config. */
  tint?: TintInput;
  /** Light/dark appearance adaptation. */
  theme?: LiquidGlassTheme;
  /** Panel corner radius in px (default 40, matching Kyant0 DialogContent). */
  cornerRadius?: CornerRadii;
  /** Max width of the floating dialog panel (default 440). */
  maxWidth?: number | string;
  /** Allow dismissing by clicking the backdrop scrim (default true). */
  closeOnBackdropClick?: boolean;
  /** Allow dismissing via the Escape key (default true). */
  closeOnEscape?: boolean;
  /** Render the top-right dismiss button (default true). */
  showCloseButton?: boolean;
  /** Render into `document.body` via React portal (default true). */
  portal?: boolean;
  /** Override backdrop blur radius in px (defaults to 0 when variant is 'clear'). */
  blur?: number;
  /** Override chromatic aberration strength. */
  chromaticAberration?: boolean | number;
  /** Disable SVG filter refraction and force CSS fallback. */
  disableSvgFilter?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  ariaLabel?: string;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function LiquidDialog({
  open,
  onClose,
  title,
  description,
  footer,
  variant,
  tint,
  theme = 'auto',
  cornerRadius = 40,
  maxWidth = 440,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  showCloseButton = true,
  portal = true,
  blur,
  chromaticAberration = 0,
  disableSvgFilter,
  className,
  style,
  children,
  ariaLabel,
}: LiquidDialogProps): React.ReactElement | null {
  const autoId = useId();
  const titleId = title !== undefined ? `lgc-dialog-title-${autoId}` : undefined;
  const descId = description !== undefined ? `lgc-dialog-desc-${autoId}` : undefined;

  const resolvedTheme = useResolvedTheme(theme);
  const hasTint =
    tint !== undefined &&
    tint !== null &&
    (typeof tint === 'string' ? tint.trim().length > 0 && tint !== 'transparent' : true);
  const resolvedVariant: LiquidGlassVariant = variant ?? (hasTint ? 'tinted' : 'regular');
  const effectiveBlur =
    blur !== undefined
      ? blur
      : resolvedVariant === 'clear'
        ? 0
        : resolvedTheme === 'light'
          ? 16
          : 8;

  const [mounted, setMounted] = useState(open);

  const scrimRef = useRef<HTMLDivElement | null>(null);
  const panelWrapRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const springRef = useRef<SpringSolver | null>(null);
  if (!springRef.current) {
    springRef.current = new SpringSolver(open ? 1 : 0, SPRING_PRESETS.liquidBubble);
  }
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  const applySpringVisuals = useCallback((progress: number) => {
    const clampedOpacity = Math.max(0, Math.min(1, progress));
    if (scrimRef.current) {
      scrimRef.current.style.opacity = clampedOpacity.toFixed(4);
    }
    if (panelWrapRef.current) {
      const scale = 0.9 + 0.1 * progress;
      const translateY = (1 - progress) * 14;
      const panelOpacity = Math.max(0, Math.min(1, progress * 1.35));
      panelWrapRef.current.style.transform = `translate3d(0, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      panelWrapRef.current.style.opacity = panelOpacity.toFixed(4);
    }
  }, []);

  // Trigger mount & spring entrance/exit animation
  useEffect(() => {
    if (open) {
      setMounted(true);
    }
  }, [open]);

  useEffect(() => {
    if (!mounted) return;
    const spring = springRef.current;
    if (!spring) return;

    if (prefersReducedMotion()) {
      spring.snapTo(open ? 1 : 0);
      applySpringVisuals(open ? 1 : 0);
      if (!open) {
        setMounted(false);
      }
      return;
    }

    spring.setConfig(open ? SPRING_PRESETS.liquidBubble : SPRING_PRESETS.snappy);
    spring.setTarget(open ? 1 : 0);
    applySpringVisuals(spring.value);

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;

      const value = spring.update(dt);
      applySpringVisuals(value);

      if (!spring.isAtRest()) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        if (!open) {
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
  }, [mounted, open, applySpringVisuals]);

  // Focus capture, trap, restoration, and Escape handling
  useEffect(() => {
    if (!open || !mounted) return;

    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTimer = requestAnimationFrame(() => {
      const panel = panelWrapRef.current;
      if (!panel) return;
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (firstFocusable) {
        firstFocusable.focus({ preventScroll: true });
      } else {
        panel.focus({ preventScroll: true });
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscape) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const panel = panelWrapRef.current;
        if (!panel) return;
        const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) {
          e.preventDefault();
          panel.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || !panel.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !panel.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      cancelAnimationFrame(focusTimer);
      document.removeEventListener('keydown', handleKeyDown, true);
      previouslyFocusedRef.current?.focus({ preventScroll: true });
      previouslyFocusedRef.current = null;
    };
  }, [open, mounted, closeOnEscape]);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (closeOnBackdropClick && e.target === e.currentTarget) {
        onCloseRef.current();
      }
    },
    [closeOnBackdropClick]
  );

  if (!mounted) {
    return null;
  }

  const maxWidthCss = typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth;
  const hasHeader = title !== undefined || description !== undefined || showCloseButton;

  const initialProgress = springRef.current.value;
  const initialScrimOpacity = Math.max(0, Math.min(1, initialProgress));
  const initialPanelOpacity = Math.max(0, Math.min(1, initialProgress * 1.35));
  const initialScale = 0.9 + 0.1 * initialProgress;
  const initialTranslateY = (1 - initialProgress) * 14;

  const content = (
    <div
      className="lgc-scope lgc-dialog-portal"
      data-lgc-theme={resolvedTheme}
      data-lgc-variant={resolvedVariant}
      style={{ pointerEvents: open ? 'auto' : 'none' }}
    >
      <div
        ref={scrimRef}
        className="lgc-dialog-scrim"
        style={{ opacity: initialScrimOpacity }}
        onClick={handleBackdropClick}
        aria-hidden="true"
      />

      <div
        ref={panelWrapRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={!ariaLabel ? titleId : undefined}
        aria-describedby={descId}
        tabIndex={-1}
        className={['lgc-dialog-panel-wrap', className ?? ''].filter(Boolean).join(' ')}
        style={{
          maxWidth: maxWidthCss,
          opacity: initialPanelOpacity,
          transform: `translate3d(0, ${initialTranslateY.toFixed(2)}px, 0) scale(${initialScale.toFixed(4)})`,
          ...style,
        }}
      >
        <LiquidGlassSurface
          preset="dialog"
          profile="circle-map"
          variant={resolvedVariant}
          tint={tint}
          theme={theme}
          shape="rounded-rect"
          cornerRadius={cornerRadius}
          blur={effectiveBlur}
          refractionHeight={24}
          refractionAmount={48}
          depthEffect={1.0}
          chromaticAberration={chromaticAberration}
          highlight={{ style: 'plain' }}
          disableSvgFilter={disableSvgFilter}
          className="lgc-dialog-surface"
        >
          {hasHeader && (
            <div className="lgc-dialog-header">
              <div className="lgc-dialog-heading-group">
                {title !== undefined && (
                  <h2 id={titleId} className="lgc-dialog-title">
                    {title}
                  </h2>
                )}
                {description !== undefined && (
                  <p id={descId} className="lgc-dialog-description">
                    {description}
                  </p>
                )}
              </div>

              {showCloseButton && (
                <button
                  type="button"
                  className="lgc-dialog-close-btn"
                  aria-label="Close dialog"
                  onClick={onClose}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M3.25 3.25L10.75 10.75M10.75 3.25L3.25 10.75"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
            </div>
          )}

          {children !== undefined && children !== null && (
            <div className="lgc-dialog-body">{children}</div>
          )}

          {footer !== undefined && footer !== null && (
            <div className="lgc-dialog-footer">{footer}</div>
          )}
        </LiquidGlassSurface>
      </div>
    </div>
  );

  if (portal && typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }

  return content;
}
