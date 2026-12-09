import { useEffect, useState } from 'react';
import { resolveLiquidGlassTheme } from '../presets';
import type { BrowserCapability, LiquidGlassTheme, ResolvedTheme } from '../types';

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    brands?: ReadonlyArray<{ brand: string; version: string }>;
  };
}

let cachedSvgBackdropSupport: boolean | null = null;

/**
 * Accurately detects whether the current browser engine supports live DOM
 * `backdrop-filter: url(#svg-filter)` (Chromium / Edge / WebView2 / Android WebView).
 *
 * Safari / iOS WebKit and Firefox do not support SVG displacement filters inside
 * `backdrop-filter` and gracefully fall back to CSS `backdrop-filter: blur() saturate()`.
 */
export function detectSvgBackdropFilterSupport(): boolean {
  if (cachedSvgBackdropSupport !== null) {
    return cachedSvgBackdropSupport;
  }

  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    typeof CSS === 'undefined' ||
    typeof CSS.supports !== 'function'
  ) {
    return false;
  }

  const supportsUrlSyntax =
    CSS.supports('backdrop-filter', 'url(#lg-probe)') ||
    CSS.supports('-webkit-backdrop-filter', 'url(#lg-probe)');

  if (!supportsUrlSyntax) {
    cachedSvgBackdropSupport = false;
    return false;
  }

  const ua = navigator.userAgent || '';

  // iOS / iPadOS browsers all use WebKit under the hood (no SVG backdrop-filter)
  const isIOSWebKit =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOSWebKit) {
    cachedSvgBackdropSupport = false;
    return false;
  }

  // Firefox / Gecko does not reliably render SVG url() inside backdrop-filter
  if (/Firefox\/|FxiOS\//i.test(ua)) {
    cachedSvgBackdropSupport = false;
    return false;
  }

  // Check Client Hints brands first when available
  const uaData = (navigator as NavigatorWithUAData).userAgentData;
  if (uaData?.brands && uaData.brands.length > 0) {
    const hasChromiumBrand = uaData.brands.some((b) =>
      /Chromium|Google Chrome|Microsoft Edge|Opera|Brave|HeadlessChrome/i.test(b.brand)
    );
    if (hasChromiumBrand) {
      cachedSvgBackdropSupport = true;
      return true;
    }
  }

  // Fallback to UA + Chromium window signature
  const hasChromeUA = /Chrome\/|Chromium\/|Edg\/|OPR\/|Electron\/|wv\)/i.test(ua);
  const hasChromeGlobal = typeof (window as { chrome?: unknown }).chrome !== 'undefined';

  // Pure desktop Safari reports Safari/ without Chrome/Chromium/Edg/OPR
  const isPureSafari = /Safari\//i.test(ua) && !hasChromeUA;

  cachedSvgBackdropSupport = !isPureSafari && (hasChromeUA || hasChromeGlobal);
  return cachedSvgBackdropSupport;
}

function readMediaMatch(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(query).matches;
}

function getInitialCapability(): BrowserCapability {
  return {
    supportsSvgBackdropFilter: detectSvgBackdropFilterSupport(),
    prefersReducedMotion: readMediaMatch('(prefers-reduced-motion: reduce)'),
    prefersReducedTransparency: readMediaMatch('(prefers-reduced-transparency: reduce)'),
  };
}

/**
 * React hook exposing runtime SVG `backdrop-filter: url(#...)` support and
 * live `prefers-reduced-motion` / `prefers-reduced-transparency` accessibility preferences.
 */
export function useBackdropSupport(): BrowserCapability {
  const [capability, setCapability] = useState<BrowserCapability>(getInitialCapability);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const transparencyQuery = window.matchMedia('(prefers-reduced-transparency: reduce)');

    const sync = () => {
      const next: BrowserCapability = {
        supportsSvgBackdropFilter: detectSvgBackdropFilterSupport(),
        prefersReducedMotion: motionQuery.matches,
        prefersReducedTransparency: transparencyQuery.matches,
      };
      setCapability((prev) =>
        prev.supportsSvgBackdropFilter === next.supportsSvgBackdropFilter &&
        prev.prefersReducedMotion === next.prefersReducedMotion &&
        prev.prefersReducedTransparency === next.prefersReducedTransparency
          ? prev
          : next
      );
    };

    sync();

    const attach = (mql: MediaQueryList, handler: () => void) => {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', handler);
        return () => mql.removeEventListener('change', handler);
      }
      // Legacy fallback
      mql.addListener(handler);
      return () => mql.removeListener(handler);
    };

    const detachMotion = attach(motionQuery, sync);
    const detachTransparency = attach(transparencyQuery, sync);

    return () => {
      detachMotion();
      detachTransparency();
    };
  }, []);

  return capability;
}

/**
 * Resolves `'light' | 'dark' | 'auto'` reactively, listening to both
 * `prefers-color-scheme` and `data-theme` / `class` changes on `<html>`.
 */
export function useResolvedTheme(theme: LiquidGlassTheme = 'auto'): ResolvedTheme {
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    resolveLiquidGlassTheme(theme)
  );

  useEffect(() => {
    if (theme === 'light' || theme === 'dark') {
      setResolved(theme);
      return;
    }

    const sync = () => {
      const next = resolveLiquidGlassTheme('auto');
      setResolved((prev) => (prev === next ? prev : next));
    };

    sync();

    let observer: MutationObserver | null = null;
    if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(sync);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'class'],
      });
    }

    let detachMedia: (() => void) | null = null;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', sync);
        detachMedia = () => mql.removeEventListener('change', sync);
      } else {
        mql.addListener(sync);
        detachMedia = () => mql.removeListener(sync);
      }
    }

    return () => {
      observer?.disconnect();
      detachMedia?.();
    };
  }, [theme]);

  return theme === 'light' || theme === 'dark' ? theme : resolved;
}
