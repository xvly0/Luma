import type {
  BackdropScale,
  CornerRadii,
  GlassShape,
  HighlightConfig,
  HighlightInput,
  InnerShadowConfig,
  InnerShadowInput,
  InteractiveConfig,
  InteractiveHighlightConfig,
  InteractiveHighlightInput,
  InteractiveInput,
  LiquidGlassOptions,
  LiquidGlassPresetName,
  LiquidGlassTheme,
  LiquidGlassVariant,
  OpticalQualityConfig,
  ResolvedBackdropScale,
  ResolvedCornerRadii,
  ResolvedHighlightConfig,
  ResolvedInnerShadowConfig,
  ResolvedInteractiveConfig,
  ResolvedInteractiveHighlightConfig,
  ResolvedLiquidGlassConfig,
  ResolvedOpticalQualityConfig,
  ResolvedShadowConfig,
  ResolvedTheme,
  ResolvedTintConfig,
  ShadowConfig,
  ShadowInput,
  TintConfig,
  TintInput,
} from './types';

// ============================================================================
// Numeric & Color Helpers
// ============================================================================

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function hasExplicitAlpha(color: string): boolean {
  const trimmed = color.trim().toLowerCase();
  if (trimmed.startsWith('rgba(') || trimmed.startsWith('hsla(')) return true;
  if (trimmed.includes('/')) return true; // CSS Color 4 syntax e.g. rgb(0 0 0 / 0.3)
  if (trimmed.startsWith('#') && (trimmed.length === 5 || trimmed.length === 9)) return true;
  if (trimmed === 'transparent') return true;
  return false;
}

/**
 * Resolves `'auto'` theme by inspecting document theme attributes/classes
 * and `prefers-color-scheme: dark`, with an SSR-safe fallback.
 */
export function resolveLiquidGlassTheme(theme: LiquidGlassTheme = 'auto'): ResolvedTheme {
  if (theme === 'light' || theme === 'dark') {
    return theme;
  }

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    const dataTheme = root.getAttribute('data-theme')?.toLowerCase();
    if (dataTheme === 'light' || dataTheme === 'dark') {
      return dataTheme;
    }
    if (root.classList.contains('light')) return 'light';
    if (root.classList.contains('dark')) return 'dark';
  }

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    if (window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  }

  return 'dark';
}

function isCornerRadiiTuple(value: CornerRadii): value is readonly [number, number, number, number] {
  return Array.isArray(value);
}

/**
 * Normalizes any `CornerRadii` input into a 4-tuple `[tl, tr, br, bl]` in px.
 */
export function resolveCornerRadii(
  cornerRadius: CornerRadii | undefined,
  shape: GlassShape,
  fallbackRadius: number = 24
): ResolvedCornerRadii {
  if (shape === 'capsule' || shape === 'circle') {
    // Geometry / CSS layer clamps capsule & circle radii to min(w, h) / 2.
    return [9999, 9999, 9999, 9999];
  }

  if (cornerRadius === undefined) {
    const r = Math.max(0, fallbackRadius);
    return [r, r, r, r];
  }

  if (typeof cornerRadius === 'number') {
    const r = Math.max(0, cornerRadius);
    return [r, r, r, r];
  }

  if (isCornerRadiiTuple(cornerRadius)) {
    return [
      Math.max(0, cornerRadius[0] ?? fallbackRadius),
      Math.max(0, cornerRadius[1] ?? fallbackRadius),
      Math.max(0, cornerRadius[2] ?? fallbackRadius),
      Math.max(0, cornerRadius[3] ?? fallbackRadius),
    ];
  }

  return [
    Math.max(0, cornerRadius.topLeft ?? fallbackRadius),
    Math.max(0, cornerRadius.topRight ?? fallbackRadius),
    Math.max(0, cornerRadius.bottomRight ?? fallbackRadius),
    Math.max(0, cornerRadius.bottomLeft ?? fallbackRadius),
  ];
}

/**
 * Clamps resolved 4-corner radii to actual element dimensions so SDF math and
 * CSS `border-radius` stay 1:1 aligned.
 */
export function resolveEffectiveCornerRadii(
  radii: ResolvedCornerRadii,
  shape: GlassShape,
  width: number,
  height: number
): ResolvedCornerRadii {
  const maxR = Math.max(0, Math.min(width, height) * 0.5);
  if (shape === 'capsule' || shape === 'circle') {
    return [maxR, maxR, maxR, maxR];
  }
  return [
    Math.min(radii[0], maxR),
    Math.min(radii[1], maxR),
    Math.min(radii[2], maxR),
    Math.min(radii[3], maxR),
  ];
}

// ============================================================================
// Core Variant Baselines (Apple iOS 26 HIG + Chromium/Skia Anti-Pixelation)
// ============================================================================

interface VariantBaseline {
  shape: GlassShape;
  cornerRadius: number;
  refractionHeight: number;
  refractionAmount: number;
  profile: ResolvedLiquidGlassConfig['profile'];
  depthEffect: number;
  ior: number;
  chromaticAberration: number;
  blur: number;
  quality: ResolvedOpticalQualityConfig;
  vibrancy: boolean;
  vibrancySaturation: number;
  brightness: Record<ResolvedTheme, number>;
  contrast: number;
  surfaceColor: Record<ResolvedTheme, string>;
  defaultTint: ResolvedTintConfig;
  highlight: Record<ResolvedTheme, ResolvedHighlightConfig>;
  interactiveHighlight: Record<ResolvedTheme, ResolvedInteractiveHighlightConfig>;
  shadow: Record<ResolvedTheme, ResolvedShadowConfig>;
  innerShadow: Record<ResolvedTheme, ResolvedInnerShadowConfig>;
  interactive: ResolvedInteractiveConfig;
}

const DEFAULT_QUALITY: ResolvedOpticalQualityConfig = {
  // Subtle 0.3px clear-mode pre-blur suppresses Skia nearest-neighbor aliasing without
  // making clear glass look frosted; 0.55px bevel-adaptive float smoothing before 8-bit quantization.
  preBlur: 0.3,
  mapSmoothRadius: 0.55,
  // Finite-slope clamp for optional Snell's law profiles.
  maxSlope: 3.5,
  mapScale: 1.0,
};

const DEFAULT_INTERACTIVE: ResolvedInteractiveConfig = {
  enabled: false,
  pressScale: 1 + 4 / 48,
  squashStretch: true,
  velocityMorph: true,
  rubberBand: 0.05,
  springDamping: 0.5,
  springStiffness: 300,
};

function makeHighlight(
  _theme: ResolvedTheme,
  overrides: Partial<ResolvedHighlightConfig> = {}
): ResolvedHighlightConfig {
  return {
    enabled: true,
    style: 'default',
    width: 0.65,
    blurRadius: 0.25,
    alpha: 0.5,
    color: '#ffffff',
    angle: 45,
    falloff: 1.0,
    ...overrides,
  };
}

function makeInteractiveHighlight(
  _theme: ResolvedTheme,
  overrides: Partial<ResolvedInteractiveHighlightConfig> = {}
): ResolvedInteractiveHighlightConfig {
  return {
    enabled: false,
    color: 'rgba(255, 255, 255, 0.15)',
    radius: 72,
    intensity: 1.0,
    trackHover: true,
    trackPress: true,
    ...overrides,
  };
}

function makeShadow(
  _theme: ResolvedTheme,
  overrides: Partial<ResolvedShadowConfig> = {}
): ResolvedShadowConfig {
  return {
    enabled: true,
    radius: 24,
    spread: 0,
    offset: { x: 0, y: 4 },
    color: '#000000',
    alpha: 0.1,
    ...overrides,
  };
}

function makeInnerShadow(
  _theme: ResolvedTheme,
  overrides: Partial<ResolvedInnerShadowConfig> = {}
): ResolvedInnerShadowConfig {
  return {
    enabled: false,
    radius: 8,
    offset: { x: 0, y: 8 },
    color: '#000000',
    alpha: 0.15,
    ...overrides,
  };
}

const VARIANT_BASELINES: Record<LiquidGlassVariant, VariantBaseline> = {
  /**
   * Apple HIG `.clear` / Kyant0 Clear Glass:
   * Crystal-clear circle-map optical refraction over vivid photos/video/media.
   * NEVER defaults to blur >= 2px (`blur = 0`, relies on 0.3px micro-blur only).
   */
  clear: {
    shape: 'rounded-rect',
    cornerRadius: 24,
    refractionHeight: 20,
    refractionAmount: 36,
    profile: 'circle-map',
    depthEffect: 0.6,
    ior: 1.5,
    chromaticAberration: 0,
    blur: 0,
    quality: { ...DEFAULT_QUALITY },
    vibrancy: true,
    vibrancySaturation: 1.5,
    brightness: { light: 0, dark: 0 },
    contrast: 1.0,
    surfaceColor: {
      light: 'rgba(255, 255, 255, 0.04)',
      dark: 'rgba(255, 255, 255, 0.04)',
    },
    defaultTint: {
      enabled: false,
      color: 'transparent',
      opacity: 0,
      blendMode: 'normal',
    },
    highlight: {
      light: makeHighlight('light', { style: 'default', width: 0.65, blurRadius: 0.25, alpha: 0.5, falloff: 1.0 }),
      dark: makeHighlight('dark', { style: 'default', width: 0.65, blurRadius: 0.25, alpha: 0.5, falloff: 1.0 }),
    },
    interactiveHighlight: {
      light: makeInteractiveHighlight('light'),
      dark: makeInteractiveHighlight('dark'),
    },
    shadow: {
      light: makeShadow('light', { radius: 24, offset: { x: 0, y: 4 }, alpha: 0.1 }),
      dark: makeShadow('dark', { radius: 24, offset: { x: 0, y: 4 }, alpha: 0.1 }),
    },
    innerShadow: {
      light: makeInnerShadow('light', { enabled: false }),
      dark: makeInnerShadow('dark', { enabled: false }),
    },
    interactive: { ...DEFAULT_INTERACTIVE },
  },

  /**
   * Apple HIG `.regular` / Kyant0 Regular Glass:
   * Adaptive control material with balanced frost, vibrancy (1.5), and crisp circle-map
   * bevel refraction to keep floating navigation/controls legible over scrolling content.
   */
  regular: {
    shape: 'rounded-rect',
    cornerRadius: 24,
    refractionHeight: 16,
    refractionAmount: 32,
    profile: 'circle-map',
    depthEffect: 0,
    ior: 1.5,
    chromaticAberration: 0,
    blur: 8,
    quality: { ...DEFAULT_QUALITY },
    vibrancy: true,
    vibrancySaturation: 1.5,
    brightness: { light: 0, dark: 0 },
    contrast: 1.0,
    surfaceColor: {
      light: 'rgba(250, 250, 250, 0.45)',
      dark: 'rgba(18, 18, 22, 0.42)',
    },
    defaultTint: {
      enabled: false,
      color: 'transparent',
      opacity: 0,
      blendMode: 'normal',
    },
    highlight: {
      light: makeHighlight('light', { style: 'default', width: 0.65, blurRadius: 0.25, alpha: 0.5, falloff: 1.0 }),
      dark: makeHighlight('dark', { style: 'default', width: 0.65, blurRadius: 0.25, alpha: 0.5, falloff: 1.0 }),
    },
    interactiveHighlight: {
      light: makeInteractiveHighlight('light'),
      dark: makeInteractiveHighlight('dark'),
    },
    shadow: {
      light: makeShadow('light', { radius: 24, offset: { x: 0, y: 4 }, alpha: 0.1 }),
      dark: makeShadow('dark', { radius: 24, offset: { x: 0, y: 4 }, alpha: 0.1 }),
    },
    innerShadow: {
      light: makeInnerShadow('light', { enabled: false }),
      dark: makeInnerShadow('dark', { enabled: false }),
    },
    interactive: { ...DEFAULT_INTERACTIVE },
  },

  /**
   * Apple HIG Tinted Glass / Kyant0 Tinted Glass:
   * Rich colored translucent glass (opacity 0.62) with crisp specular rim contrast.
   */
  tinted: {
    shape: 'rounded-rect',
    cornerRadius: 24,
    refractionHeight: 14,
    refractionAmount: 28,
    profile: 'circle-map',
    depthEffect: 0,
    ior: 1.5,
    chromaticAberration: 0,
    blur: 6,
    quality: { ...DEFAULT_QUALITY },
    vibrancy: true,
    vibrancySaturation: 1.5,
    brightness: { light: 0, dark: 0 },
    contrast: 1.0,
    surfaceColor: {
      light: 'transparent',
      dark: 'transparent',
    },
    defaultTint: {
      enabled: true,
      color: '#0088FF',
      opacity: 0.62,
      blendMode: 'normal',
    },
    highlight: {
      light: makeHighlight('light', { style: 'default', width: 0.65, blurRadius: 0.25, alpha: 0.5, falloff: 1.0 }),
      dark: makeHighlight('dark', { style: 'default', width: 0.65, blurRadius: 0.25, alpha: 0.5, falloff: 1.0 }),
    },
    interactiveHighlight: {
      light: makeInteractiveHighlight('light'),
      dark: makeInteractiveHighlight('dark'),
    },
    shadow: {
      light: makeShadow('light', { radius: 24, offset: { x: 0, y: 4 }, alpha: 0.1 }),
      dark: makeShadow('dark', { radius: 24, offset: { x: 0, y: 4 }, alpha: 0.1 }),
    },
    innerShadow: {
      light: makeInnerShadow('light', { enabled: false }),
      dark: makeInnerShadow('dark', { enabled: false }),
    },
    interactive: { ...DEFAULT_INTERACTIVE },
  },

  /**
   * Neutral baseline for manual / Playground tuning.
   */
  custom: {
    shape: 'rounded-rect',
    cornerRadius: 24,
    refractionHeight: 16,
    refractionAmount: 32,
    profile: 'circle-map',
    depthEffect: 0,
    ior: 1.5,
    chromaticAberration: 0,
    blur: 0,
    quality: { ...DEFAULT_QUALITY },
    vibrancy: false,
    vibrancySaturation: 1.5,
    brightness: { light: 0, dark: 0 },
    contrast: 1.0,
    surfaceColor: {
      light: 'rgba(255, 255, 255, 0.04)',
      dark: 'rgba(255, 255, 255, 0.04)',
    },
    defaultTint: {
      enabled: false,
      color: 'transparent',
      opacity: 0,
      blendMode: 'normal',
    },
    highlight: {
      light: makeHighlight('light', { style: 'plain', width: 0.65, blurRadius: 0.25, alpha: 0.38 }),
      dark: makeHighlight('dark', { style: 'plain', width: 0.65, blurRadius: 0.25, alpha: 0.38 }),
    },
    interactiveHighlight: {
      light: makeInteractiveHighlight('light'),
      dark: makeInteractiveHighlight('dark'),
    },
    shadow: {
      light: makeShadow('light', { enabled: false, alpha: 0 }),
      dark: makeShadow('dark', { enabled: false, alpha: 0 }),
    },
    innerShadow: {
      light: makeInnerShadow('light', { enabled: false, alpha: 0 }),
      dark: makeInnerShadow('dark', { enabled: false, alpha: 0 }),
    },
    interactive: { ...DEFAULT_INTERACTIVE },
  },
};

// ============================================================================
// Named Material & Kyant0 BackdropCatalog Presets
// ============================================================================

/**
 * Theme-specific overrides for Kyant0 BackdropCatalog presets whose exact
 * parameters differ between Light and Dark mode (`tabBar`, `dialog`).
 */
const PRESET_THEME_OVERRIDES: Partial<
  Record<LiquidGlassPresetName, Record<ResolvedTheme, Partial<LiquidGlassOptions>>>
> = {
  tabBar: {
    light: {
      surfaceColor: 'rgba(250, 250, 250, 0.40)',
    },
    dark: {
      surfaceColor: 'rgba(18, 18, 18, 0.40)',
    },
  },
  dialog: {
    light: {
      blur: 16,
      brightness: 0.2,
      surfaceColor: 'rgba(250, 250, 250, 0.60)',
    },
    dark: {
      blur: 8,
      brightness: 0,
      surfaceColor: 'rgba(18, 18, 18, 0.40)',
    },
  },
};

export const LIQUID_GLASS_PRESETS: Readonly<Record<LiquidGlassPresetName, LiquidGlassOptions>> = {
  /** Apple HIG / Kyant0 Clear Glass — sharp circle-map refraction over vibrant media. */
  clear: {
    variant: 'clear',
    shape: 'rounded-rect',
    cornerRadius: 24,
    profile: 'circle-map',
    blur: 0,
    refractionHeight: 20,
    refractionAmount: 36,
    depthEffect: 0.6,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    surfaceColor: 'rgba(255, 255, 255, 0.04)',
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
  },

  /** Apple HIG / Kyant0 Regular Glass — balanced adaptive frost + circle-map rim refraction. */
  regular: {
    variant: 'regular',
    shape: 'rounded-rect',
    cornerRadius: 24,
    profile: 'circle-map',
    blur: 8,
    refractionHeight: 16,
    refractionAmount: 32,
    depthEffect: 0,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
  },

  /** Apple HIG / Kyant0 Tinted Glass — rich translucent accent glass with crisp rim. */
  tinted: {
    variant: 'tinted',
    shape: 'rounded-rect',
    cornerRadius: 24,
    profile: 'circle-map',
    blur: 6,
    refractionHeight: 14,
    refractionAmount: 28,
    depthEffect: 0,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
  },

  /** Kyant0 BackdropCatalog floating capsule bottom tab bar container. */
  tabBar: {
    variant: 'regular',
    shape: 'capsule',
    profile: 'circle-map',
    blur: 8,
    refractionHeight: 24,
    refractionAmount: 24,
    depthEffect: 0,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
    shadow: {
      enabled: true,
      radius: 24,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.1,
    },
    innerShadow: false,
  },

  /** Kyant0 BackdropCatalog floating magnifying lens bubble inside bottom tabs. */
  tabBubble: {
    variant: 'clear',
    shape: 'capsule',
    profile: 'circle-map',
    blur: 0,
    refractionHeight: 10,
    refractionAmount: 14,
    depthEffect: 0,
    chromaticAberration: 1.0,
    backdropScale: { x: 1.0, y: 0.82 },
    vibrancy: false,
    surfaceColor: 'rgba(0, 0, 0, 0.03)',
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
    shadow: {
      enabled: true,
      radius: 24,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.1,
    },
    innerShadow: {
      enabled: true,
      radius: 8,
      offset: { x: 0, y: 8 },
      color: '#000000',
      alpha: 0.15,
    },
    interactive: {
      enabled: true,
      pressScale: 78 / 56,
      squashStretch: true,
      velocityMorph: true,
      rubberBand: 0.05,
    },
    interactiveHighlight: false,
  },

  /** Kyant0 BackdropCatalog interactive Liquid Button pill. */
  button: {
    variant: 'regular',
    shape: 'capsule',
    profile: 'circle-map',
    blur: 2,
    refractionHeight: 12,
    refractionAmount: 24,
    depthEffect: 0,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
    shadow: {
      enabled: true,
      radius: 24,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.1,
    },
    innerShadow: false,
    interactive: {
      enabled: true,
      pressScale: 1 + 4 / 48,
      squashStretch: true,
      velocityMorph: false,
      rubberBand: 0.05,
      springDamping: 0.5,
      springStiffness: 300,
    },
    interactiveHighlight: true,
  },

  /** Kyant0 BackdropCatalog LiquidToggle capsule thumb (40x24 scaling smoothly to 1.6x). */
  toggleThumb: {
    variant: 'clear',
    shape: 'capsule',
    profile: 'circle-map',
    blur: 0,
    refractionHeight: 4.5,
    refractionAmount: 9.8,
    depthEffect: 0,
    chromaticAberration: 1.0,
    backdropScale: { x: 1.0, y: 1.0 },
    vibrancy: false,
    saturation: 1.0,
    surfaceColor: 'transparent',
    highlight: {
      style: 'ambient',
      width: 0.45,
      blurRadius: 0.2,
      alpha: 1.0,
    },
    shadow: {
      enabled: true,
      radius: 4,
      offset: { x: 0, y: 1 },
      color: '#000000',
      alpha: 0.05,
    },
    innerShadow: {
      enabled: true,
      radius: 4,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.15,
    },
    interactive: {
      enabled: true,
      pressScale: 1.6,
      squashStretch: true,
      velocityMorph: true,
      rubberBand: 0.04,
    },
    interactiveHighlight: false,
  },

  /** Kyant0 BackdropCatalog LiquidSlider magnifying glass thumb (40x24 scaling smoothly to 1.5x). */
  sliderThumb: {
    variant: 'clear',
    shape: 'capsule',
    profile: 'circle-map',
    blur: 0,
    refractionHeight: 10,
    refractionAmount: 14,
    depthEffect: 0,
    chromaticAberration: 1.0,
    backdropScale: { x: 1, y: 1 },
    vibrancy: false,
    saturation: 1.0,
    surfaceColor: 'transparent',
    highlight: {
      style: 'ambient',
      width: 0.45,
      blurRadius: 0.2,
      alpha: 1.0,
    },
    shadow: {
      enabled: true,
      radius: 4,
      offset: { x: 0, y: 1 },
      color: '#000000',
      alpha: 0.05,
    },
    innerShadow: {
      enabled: true,
      radius: 4,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.15,
    },
    interactive: {
      enabled: true,
      pressScale: 1.5,
      squashStretch: true,
      velocityMorph: true,
      rubberBand: 0.04,
    },
    interactiveHighlight: false,
  },

  /** Kyant0 BackdropCatalog elevated Liquid Dialog / modal sheet. */
  dialog: {
    variant: 'regular',
    shape: 'rounded-rect',
    cornerRadius: 40,
    profile: 'circle-map',
    blur: 16,
    refractionHeight: 24,
    refractionAmount: 48,
    depthEffect: 1.0,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    highlight: {
      style: 'plain',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.38,
    },
    shadow: {
      enabled: true,
      radius: 24,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.1,
    },
    innerShadow: false,
  },

  /** Versatile floating Liquid Glass card container. */
  card: {
    variant: 'regular',
    shape: 'rounded-rect',
    cornerRadius: 24,
    profile: 'circle-map',
    blur: 8,
    refractionHeight: 16,
    refractionAmount: 32,
    depthEffect: 0,
    chromaticAberration: 0,
    vibrancy: true,
    saturation: 1.5,
    highlight: {
      style: 'default',
      width: 0.65,
      blurRadius: 0.25,
      alpha: 0.5,
      angle: 45,
      falloff: 1.0,
    },
    shadow: {
      enabled: true,
      radius: 24,
      offset: { x: 0, y: 4 },
      color: '#000000',
      alpha: 0.1,
    },
    innerShadow: false,
  },
};

// ============================================================================
// Sub-Config Resolution Helpers
// ============================================================================

function resolveTint(
  base: ResolvedTintConfig,
  presetInput: TintInput | undefined,
  userInput: TintInput | undefined,
  variant: LiquidGlassVariant
): ResolvedTintConfig {
  const input = userInput !== undefined ? userInput : presetInput;
  if (input === undefined) return { ...base };
  if (input === null) {
    return { enabled: false, color: 'transparent', opacity: 0, blendMode: 'normal' };
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || trimmed === 'none' || trimmed === 'transparent') {
      return { enabled: false, color: 'transparent', opacity: 0, blendMode: 'normal' };
    }
    const defaultOpacity = hasExplicitAlpha(trimmed)
      ? 1.0
      : variant === 'tinted'
        ? 0.62
        : 0.24;
    return {
      enabled: true,
      color: trimmed,
      opacity: defaultOpacity,
      blendMode: base.blendMode,
    };
  }
  const cfg: TintConfig = input;
  const trimmed = cfg.color.trim();
  const defaultOpacity = hasExplicitAlpha(trimmed) ? 1.0 : 0.32;
  return {
    enabled: trimmed.length > 0 && trimmed !== 'transparent' && (cfg.opacity ?? defaultOpacity) > 0,
    color: trimmed,
    opacity: clamp(cfg.opacity ?? defaultOpacity, 0, 1),
    blendMode: cfg.blendMode ?? base.blendMode,
  };
}

function resolveHighlight(
  base: ResolvedHighlightConfig,
  presetInput: HighlightInput | undefined,
  userInput: HighlightInput | undefined
): ResolvedHighlightConfig {
  let current: ResolvedHighlightConfig = { ...base };

  const applyLayer = (input: HighlightInput | undefined) => {
    if (input === undefined) return;
    if (input === false || input === null) {
      current = { ...current, enabled: false, style: 'none', alpha: 0 };
      return;
    }
    if (input === true) {
      current = {
        ...base,
        enabled: true,
        style: base.style === 'none' ? 'default' : base.style,
      };
      return;
    }
    const cfg: HighlightConfig = input;
    const style = cfg.style ?? (current.style === 'none' ? 'default' : current.style);
    const styleChanged = cfg.style !== undefined && cfg.style !== current.style;
    const styleDefaultAlpha =
      style === 'plain' ? 0.38 : style === 'ambient' ? 1.0 : 0.5;
    const styleDefaultWidth = style === 'ambient' ? 0.45 : 0.65;
    const styleDefaultBlur = style === 'ambient' ? 0.2 : 0.25;
    const resolvedAlpha = clamp(
      cfg.alpha ?? (styleChanged ? styleDefaultAlpha : current.alpha > 0 ? current.alpha : base.alpha),
      0,
      1
    );
    const enabled = style !== 'none' && resolvedAlpha > 0;
    current = {
      enabled,
      style,
      width: clamp(cfg.width ?? (styleChanged ? styleDefaultWidth : current.width), 0, 8),
      blurRadius: clamp(
        cfg.blurRadius ?? (styleChanged ? styleDefaultBlur : current.blurRadius),
        0,
        12
      ),
      alpha: resolvedAlpha,
      color: cfg.color ?? current.color,
      angle: Number.isFinite(cfg.angle) ? (cfg.angle as number) : current.angle,
      falloff: clamp(cfg.falloff ?? current.falloff, 0.2, 8),
    };
  };

  applyLayer(presetInput);
  applyLayer(userInput);
  return current;
}

function resolveShadow(
  base: ResolvedShadowConfig,
  presetInput: ShadowInput | undefined,
  userInput: ShadowInput | undefined
): ResolvedShadowConfig {
  let current: ResolvedShadowConfig = { ...base, offset: { ...base.offset } };

  const applyLayer = (input: ShadowInput | undefined) => {
    if (input === undefined) return;
    if (input === false || input === null) {
      current = { ...current, enabled: false, alpha: 0 };
      return;
    }
    if (input === true) {
      current = {
        ...base,
        offset: { ...base.offset },
        enabled: true,
        alpha: base.alpha > 0 ? base.alpha : 0.1,
      };
      return;
    }
    const cfg: ShadowConfig = input;
    const alpha = clamp(cfg.alpha ?? (current.alpha > 0 ? current.alpha : 0.1), 0, 1);
    current = {
      enabled: cfg.enabled ?? alpha > 0,
      radius: clamp(cfg.radius ?? current.radius, 0, 128),
      spread: clamp(cfg.spread ?? current.spread, -32, 32),
      offset: cfg.offset ? { x: cfg.offset.x, y: cfg.offset.y } : { ...current.offset },
      color: cfg.color ?? current.color,
      alpha,
    };
  };

  applyLayer(presetInput);
  applyLayer(userInput);
  return current;
}

function resolveInnerShadow(
  base: ResolvedInnerShadowConfig,
  presetInput: InnerShadowInput | undefined,
  userInput: InnerShadowInput | undefined
): ResolvedInnerShadowConfig {
  let current: ResolvedInnerShadowConfig = { ...base, offset: { ...base.offset } };

  const applyLayer = (input: InnerShadowInput | undefined) => {
    if (input === undefined) return;
    if (input === false || input === null) {
      current = { ...current, enabled: false, alpha: 0 };
      return;
    }
    if (input === true) {
      current = {
        ...base,
        offset: { ...base.offset },
        enabled: true,
        alpha: base.alpha > 0 ? base.alpha : 0.16,
      };
      return;
    }
    const cfg: InnerShadowConfig = input;
    const alpha = clamp(cfg.alpha ?? (current.alpha > 0 ? current.alpha : 0.16), 0, 1);
    current = {
      enabled: cfg.enabled ?? alpha > 0,
      radius: clamp(cfg.radius ?? current.radius, 0, 64),
      offset: cfg.offset ? { x: cfg.offset.x, y: cfg.offset.y } : { ...current.offset },
      color: cfg.color ?? current.color,
      alpha,
    };
  };

  applyLayer(presetInput);
  applyLayer(userInput);
  return current;
}

function resolveInteractive(
  base: ResolvedInteractiveConfig,
  presetInput: InteractiveInput | undefined,
  userInput: InteractiveInput | undefined
): ResolvedInteractiveConfig {
  let current: ResolvedInteractiveConfig = { ...base };

  const applyLayer = (input: InteractiveInput | undefined) => {
    if (input === undefined) return;
    if (typeof input === 'boolean') {
      current = { ...current, enabled: input };
      return;
    }
    const cfg: InteractiveConfig = input;
    current = {
      enabled: cfg.enabled ?? true,
      pressScale: clamp(cfg.pressScale ?? current.pressScale, 0.8, 2.0),
      squashStretch: cfg.squashStretch ?? current.squashStretch,
      velocityMorph: cfg.velocityMorph ?? current.velocityMorph,
      rubberBand: clamp(cfg.rubberBand ?? current.rubberBand, 0, 0.3),
      springDamping: clamp(cfg.springDamping ?? current.springDamping, 0.15, 2.0),
      springStiffness: clamp(cfg.springStiffness ?? current.springStiffness, 50, 2000),
    };
  };

  applyLayer(presetInput);
  applyLayer(userInput);
  return current;
}

function resolveInteractiveHighlight(
  base: ResolvedInteractiveHighlightConfig,
  presetInput: InteractiveHighlightInput | undefined,
  userInput: InteractiveHighlightInput | undefined,
  interactiveEnabled: boolean
): ResolvedInteractiveHighlightConfig {
  let current: ResolvedInteractiveHighlightConfig = {
    ...base,
    enabled: base.enabled || interactiveEnabled,
  };

  const applyLayer = (input: InteractiveHighlightInput | undefined) => {
    if (input === undefined) return;
    if (input === false || input === null) {
      current = { ...current, enabled: false };
      return;
    }
    if (input === true) {
      current = { ...current, enabled: true };
      return;
    }
    const cfg: InteractiveHighlightConfig = input;
    current = {
      enabled: cfg.enabled ?? true,
      color: cfg.color ?? current.color,
      radius: clamp(cfg.radius ?? current.radius, 24, 480),
      intensity: clamp(cfg.intensity ?? current.intensity, 0, 1),
      trackHover: cfg.trackHover ?? current.trackHover,
      trackPress: cfg.trackPress ?? current.trackPress,
    };
  };

  applyLayer(presetInput);
  applyLayer(userInput);
  return current;
}

function resolveQuality(
  base: ResolvedOpticalQualityConfig,
  presetQuality: OpticalQualityConfig | undefined,
  userQuality: OpticalQualityConfig | undefined
): ResolvedOpticalQualityConfig {
  const merged = { ...base, ...presetQuality, ...userQuality };
  const rawPreBlur =
    userQuality?.preBlur ??
    userQuality?.clearMicroBlur ??
    presetQuality?.preBlur ??
    presetQuality?.clearMicroBlur ??
    base.preBlur;
  return {
    preBlur: clamp(rawPreBlur, 0, 2),
    mapSmoothRadius: clamp(merged.mapSmoothRadius, 0, 4),
    maxSlope: clamp(merged.maxSlope, 0.5, 12),
    mapScale: clamp(merged.mapScale, 0.25, 2.0),
  };
}

function resolveDepthEffect(
  base: number,
  presetVal: boolean | number | undefined,
  userVal: boolean | number | undefined
): number {
  const raw = userVal !== undefined ? userVal : presetVal;
  if (raw === undefined) return base;
  if (typeof raw === 'boolean') return raw ? 1.0 : 0;
  return clamp(raw, 0, 1.5);
}

function resolveChromaticAberration(
  base: number,
  presetVal: boolean | number | undefined,
  userVal: boolean | number | undefined
): number {
  const raw = userVal !== undefined ? userVal : presetVal;
  if (raw === undefined) return base;
  if (typeof raw === 'boolean') return raw ? 1.0 : 0;
  return clamp(raw, 0, 1);
}

function resolveBackdropScale(
  presetVal: BackdropScale | undefined,
  userVal: BackdropScale | undefined
): ResolvedBackdropScale {
  const raw = userVal !== undefined ? userVal : presetVal;
  if (raw === undefined) {
    return { x: 1, y: 1 };
  }
  if (typeof raw === 'number') {
    const s = clamp(raw, 0.25, 4);
    return { x: s, y: s };
  }
  return {
    x: clamp(raw.x ?? 1, 0.25, 4),
    y: clamp(raw.y ?? 1, 0.25, 4),
  };
}

// ============================================================================
// Main Config Resolver
// ============================================================================

/**
 * Resolves a complete, strictly typed `ResolvedLiquidGlassConfig` by layering:
 *   1. Variant + Theme baseline (`clear` | `regular` | `tinted` | `custom`)
 *   2. Optional BackdropCatalog `preset` overrides (+ theme-specific preset tuning)
 *   3. Explicit caller `options` overrides
 */
export function resolveLiquidGlassConfig(
  options: LiquidGlassOptions = {}
): ResolvedLiquidGlassConfig {
  const presetName = options.preset ?? null;
  const rawPresetConfig = presetName ? LIQUID_GLASS_PRESETS[presetName] : undefined;

  const variant: LiquidGlassVariant = options.variant ?? rawPresetConfig?.variant ?? 'regular';
  const theme: ResolvedTheme = resolveLiquidGlassTheme(
    options.theme ?? rawPresetConfig?.theme ?? 'auto'
  );
  const presetThemeOverride = presetName ? PRESET_THEME_OVERRIDES[presetName]?.[theme] : undefined;
  const presetConfig: LiquidGlassOptions | undefined =
    rawPresetConfig && presetThemeOverride
      ? { ...rawPresetConfig, ...presetThemeOverride }
      : rawPresetConfig;
  const base = VARIANT_BASELINES[variant];

  const shape: GlassShape = options.shape ?? presetConfig?.shape ?? base.shape;
  const cornerRadii = resolveCornerRadii(
    options.cornerRadius ?? presetConfig?.cornerRadius,
    shape,
    base.cornerRadius
  );

  const refractionHeight = clamp(
    options.refractionHeight ?? presetConfig?.refractionHeight ?? base.refractionHeight,
    0,
    160
  );
  const refractionAmount = clamp(
    options.refractionAmount ?? presetConfig?.refractionAmount ?? base.refractionAmount,
    0,
    160
  );
  const profile = options.profile ?? presetConfig?.profile ?? base.profile;
  const depthEffect = resolveDepthEffect(
    base.depthEffect,
    presetConfig?.depthEffect,
    options.depthEffect
  );
  const ior = clamp(options.ior ?? presetConfig?.ior ?? base.ior, 1.0, 2.5);
  const chromaticAberration = resolveChromaticAberration(
    base.chromaticAberration,
    presetConfig?.chromaticAberration,
    options.chromaticAberration
  );
  const backdropScale = resolveBackdropScale(
    presetConfig?.backdropScale,
    options.backdropScale
  );

  const blur = clamp(options.blur ?? presetConfig?.blur ?? base.blur, 0, 64);
  const quality = resolveQuality(base.quality, presetConfig?.quality, options.quality);

  const vibrancy = options.vibrancy ?? presetConfig?.vibrancy ?? base.vibrancy;
  const explicitSaturation =
    options.saturation !== undefined
      ? options.saturation
      : options.vibrancy === false
        ? 1.0
        : presetConfig?.saturation;
  const saturation = clamp(
    explicitSaturation !== undefined
      ? explicitSaturation
      : vibrancy
        ? base.vibrancySaturation
        : 1.0,
    0,
    3.0
  );
  const brightness = clamp(
    options.brightness ?? presetConfig?.brightness ?? base.brightness[theme],
    -1.0,
    1.0
  );
  const contrast = clamp(
    options.contrast ?? presetConfig?.contrast ?? base.contrast,
    0,
    2.5
  );

  const tint = resolveTint(base.defaultTint, presetConfig?.tint, options.tint, variant);
  const surfaceColor =
    options.surfaceColor ?? presetConfig?.surfaceColor ?? base.surfaceColor[theme];

  const highlight = resolveHighlight(
    base.highlight[theme],
    presetConfig?.highlight,
    options.highlight
  );
  const shadow = resolveShadow(base.shadow[theme], presetConfig?.shadow, options.shadow);
  const innerShadow = resolveInnerShadow(
    base.innerShadow[theme],
    presetConfig?.innerShadow,
    options.innerShadow
  );
  const interactive = resolveInteractive(
    base.interactive,
    presetConfig?.interactive,
    options.interactive
  );
  const interactiveHighlight = resolveInteractiveHighlight(
    base.interactiveHighlight[theme],
    presetConfig?.interactiveHighlight,
    options.interactiveHighlight,
    interactive.enabled
  );

  const disableSvgFilter =
    options.disableSvgFilter ?? presetConfig?.disableSvgFilter ?? false;

  return {
    preset: presetName,
    variant,
    theme,
    shape,
    cornerRadii,
    refractionHeight,
    refractionAmount,
    profile,
    depthEffect,
    ior,
    chromaticAberration,
    backdropScale,
    blur,
    quality,
    tint,
    surfaceColor,
    vibrancy,
    saturation,
    brightness,
    contrast,
    highlight,
    interactiveHighlight,
    shadow,
    innerShadow,
    interactive,
    disableSvgFilter,
  };
}
