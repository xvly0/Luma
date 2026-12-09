import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ACCENT_COLORS, type AccentId, type AppSettings, type GlassProfileId } from '../settings';
import type { TintConfig } from '../liquid-glass';

export interface MobileLiquidGlassState {
  /** True when running inside Luma Android WebView or a mobile viewport/touch screen. */
  isMobile: boolean;
  /** True when Liquid Glass is actively enabled (works on both desktop and mobile). */
  enabled: boolean;
  /** User's chosen accent id. */
  accentId: AccentId;
  /** Active accent hex color. */
  accentHex: string;
  /** Optical profile ('light' | 'balanced' | 'vivid'). */
  profile: GlassProfileId;
  /** Live user-tuned refraction intensity in px (0..42). */
  refraction: number;
  /** Live user-tuned blur radius in px (0..12). */
  blur: number;
  /** Live user-tuned luminous surface veil alpha (0..0.28). */
  surfaceOpacity: number;
  /** Live user-tuned chromatic aberration toggle. */
  chromatic: boolean;
  /** Cohesive neutral frosted glass body veil (prevents pitch-black tiles on OLED dark themes). */
  neutralSurface: string;
  /** Slightly lighter veil for secondary buttons (Watch Party, Dettagli, Player pills). */
  controlSurface: string;
  /** Cohesive tinted glass config for primary play/action buttons (tracks user accent). */
  primaryTint: TintConfig;
  /** Text color guaranteed legible on top of `primaryTint`. */
  primaryTintText: string;
  /** Subtle accent-matched tint for active states (e.g. saved/selected without clashing hues). */
  softAccentTint: TintConfig;
  /** Emerald saved/confirm tinted glass config. */
  savedTint: TintConfig;
  /** Rose favorite tinted glass config. */
  favoriteTint: TintConfig;
  /** Amber/gold live preview / trailer tinted glass config. */
  amberTint: TintConfig;
  /** Active tab accent color inside LiquidBottomTabs. */
  navActiveColor: string;
  /** Whether reduced motion is enabled in Luma settings. */
  reducedMotion: boolean;
}

const DEFAULT_CONTEXT: MobileLiquidGlassState = {
  isMobile: false,
  enabled: false,
  accentId: 'red',
  accentHex: '#E50914',
  profile: 'balanced',
  refraction: 24,
  blur: 1.5,
  surfaceOpacity: 0.12,
  chromatic: true,
  neutralSurface: 'rgba(255, 255, 255, 0.12)',
  controlSurface: 'rgba(255, 255, 255, 0.14)',
  primaryTint: { color: '#E50914', opacity: 0.62, blendMode: 'normal' },
  primaryTintText: '#FFFFFF',
  softAccentTint: { color: '#E50914', opacity: 0.34, blendMode: 'normal' },
  savedTint: { color: '#10B981', opacity: 0.42, blendMode: 'normal' },
  favoriteTint: { color: '#F43F5E', opacity: 0.44, blendMode: 'normal' },
  amberTint: { color: '#F59E0B', opacity: 0.42, blendMode: 'normal' },
  navActiveColor: '#FFFFFF',
  reducedMotion: false,
};

const MobileLiquidGlassContext = createContext<MobileLiquidGlassState>(DEFAULT_CONTEXT);

function detectIsMobile(): boolean {
  if (typeof window === 'undefined') return false;
  const hasAndroidBridge = Boolean(
    (window as unknown as { VelaAndroid?: unknown }).VelaAndroid
  );
  if (hasAndroidBridge) return true;
  if (typeof window.matchMedia !== 'function') {
    return window.innerWidth <= 820;
  }
  const narrow = window.matchMedia('(max-width: 820px)').matches;
  const coarseMobile = window.matchMedia('(pointer: coarse) and (max-width: 1024px)').matches;
  return narrow || coarseMobile;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));
}

interface MobileLiquidGlassProviderProps {
  settings: AppSettings;
  children: React.ReactNode;
}

export function MobileLiquidGlassProvider({
  settings,
  children,
}: MobileLiquidGlassProviderProps) {
  const [isMobile, setIsMobile] = useState<boolean>(() => detectIsMobile());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mqNarrow = window.matchMedia('(max-width: 820px)');
    const mqCoarse = window.matchMedia('(pointer: coarse) and (max-width: 1024px)');
    const sync = () => setIsMobile(detectIsMobile());
    sync();
    mqNarrow.addEventListener?.('change', sync);
    mqCoarse.addEventListener?.('change', sync);
    window.addEventListener('resize', sync, { passive: true });
    return () => {
      mqNarrow.removeEventListener?.('change', sync);
      mqCoarse.removeEventListener?.('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  const enabled = Boolean(settings.liquidGlassMobile);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.liquidGlass = enabled ? 'true' : 'false';
    document.documentElement.dataset.mobileLiquidGlass = enabled && isMobile ? 'true' : 'false';
    return () => {
      document.documentElement.dataset.liquidGlass = 'false';
      document.documentElement.dataset.mobileLiquidGlass = 'false';
    };
  }, [enabled, isMobile]);

  const value = useMemo<MobileLiquidGlassState>(() => {
    const accentId = settings.accent || 'red';
    const accentHex = ACCENT_COLORS[accentId]?.hex || '#E50914';
    const isWhiteAccent = accentId === 'white';
    const profile: GlassProfileId = settings.glassProfile || 'balanced';
    const refraction = clamp(settings.glassRefraction ?? 24, 0, 42);
    const blur = clamp(settings.glassBlur ?? 1.5, 0, 12);
    const surfaceOpacity = clamp(settings.glassSurfaceOpacity ?? 0.12, 0.02, 0.28);
    const chromatic = settings.glassChromatic ?? true;

    const neutralAlpha = Number(surfaceOpacity.toFixed(3));
    const controlAlpha = Number(Math.min(0.32, surfaceOpacity + 0.03).toFixed(3));

    return {
      isMobile,
      enabled,
      accentId,
      accentHex,
      profile,
      refraction,
      blur,
      surfaceOpacity,
      chromatic,
      neutralSurface: `rgba(255, 255, 255, ${neutralAlpha})`,
      controlSurface: `rgba(255, 255, 255, ${controlAlpha})`,
      primaryTint: isWhiteAccent
        ? { color: '#F1F5F9', opacity: 0.72, blendMode: 'normal' }
        : { color: accentHex, opacity: 0.62, blendMode: 'normal' },
      primaryTintText: isWhiteAccent ? '#090A0D' : '#FFFFFF',
      softAccentTint: isWhiteAccent
        ? { color: '#FFFFFF', opacity: 0.22, blendMode: 'normal' }
        : { color: accentHex, opacity: 0.34, blendMode: 'normal' },
      savedTint: { color: '#10B981', opacity: 0.42, blendMode: 'normal' },
      favoriteTint: { color: '#F43F5E', opacity: 0.44, blendMode: 'normal' },
      amberTint: { color: '#F59E0B', opacity: 0.42, blendMode: 'normal' },
      navActiveColor: isWhiteAccent ? '#FFFFFF' : accentHex,
      reducedMotion: Boolean(settings.reducedMotion),
    };
  }, [
    isMobile,
    enabled,
    settings.accent,
    settings.glassProfile,
    settings.glassRefraction,
    settings.glassBlur,
    settings.glassSurfaceOpacity,
    settings.glassChromatic,
    settings.reducedMotion,
  ]);

  return (
    <MobileLiquidGlassContext.Provider value={value}>
      {children}
    </MobileLiquidGlassContext.Provider>
  );
}

export function useMobileLiquidGlass(): MobileLiquidGlassState {
  return useContext(MobileLiquidGlassContext);
}
