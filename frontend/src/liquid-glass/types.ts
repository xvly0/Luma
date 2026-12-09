import type React from 'react';

// ============================================================================
// Geometry
// ============================================================================

/** Supported Liquid Glass geometric shapes. */
export type GlassShape = 'capsule' | 'circle' | 'rounded-rect';

/** Explicit 4-corner radius tuple: [topLeft, topRight, bottomRight, bottomLeft] in px. */
export type CornerRadiiTuple = readonly [number, number, number, number];

/** Explicit 4-corner radius object in px. */
export interface CornerRadiiObject {
  topLeft?: number;
  topRight?: number;
  bottomRight?: number;
  bottomLeft?: number;
}

/** User-facing corner radius specification in px. */
export type CornerRadii = number | CornerRadiiTuple | CornerRadiiObject;

/** Normalized 4-corner radii tuple [topLeft, topRight, bottomRight, bottomLeft] in px. */
export type ResolvedCornerRadii = readonly [number, number, number, number];

/** Measured DOM box dimensions in CSS pixels. */
export interface ElementDimensions {
  width: number;
  height: number;
}

// ============================================================================
// Refraction & Optical Profiles
// ============================================================================

/**
 * Bevel surface height / refraction profile functions over normalized inward
 * distance u in [0, 1] across `refractionHeight`:
 *
 * - `convex-squircle`: Apple iOS 26 / kube.io squircle (1 - (1 - u)^4)^(1/4),
 *   smooth flat-to-curve interior transition with no visible inner crease.
 * - `convex-dome`: Spherical dome sqrt(1 - (1 - u)^2), stronger curved lens feel.
 * - `circle-map`: Kyant0 BackdropCatalog direct displacement 1 - sqrt(1 - (1 - u)^2).
 * - `concave`: Diverging bowl 1 - sqrt(1 - (1 - u)^2), bends rays outward.
 * - `lip`: Blended convex outer rim + shallow concave inner dip via smootherstep.
 *
 * All height-derivative profiles MUST enforce finite slope at u = 0 (soft clamp)
 * so 8-bit displacement map precision distributes smoothly across the bevel.
 */
export type RefractionProfile =
  | 'convex-squircle'
  | 'convex-dome'
  | 'circle-map'
  | 'concave'
  | 'lip';

/**
 * Uniform or per-axis pre-lens scale applied to the sampled backdrop BEFORE
 * bevel refraction (Kyant0 `scale(...)` + `lens(...)` composition).
 * Values `< 1` shrink the backdrop inside the lens (e.g. `{ x: 0.75, y: 0.75 }`
 * for Toggle, `{ x: 1.0, y: 0.82 }` for BottomTabs bubble).
 */
export type BackdropScale = number | { readonly x?: number; readonly y?: number };

/** Normalized per-axis pre-lens backdrop scale `{ x, y }` (default `{ x: 1, y: 1 }`). */
export type ResolvedBackdropScale = { readonly x: number; readonly y: number };

/**
 * Low-level Chromium/Skia anti-pixelation quality knobs.
 * Defaults enforce the mandatory Chromium/Skia engineering rules.
 */
export interface OpticalQualityConfig {
  /**
   * Subtle Gaussian pre-blur (in px) applied before feDisplacementMap when
   * `blur === 0` (clear mode) to suppress Skia nearest-neighbor aliasing
   * without making clear glass look frosted. Default: 0.3 (range 0.25..0.5).
   */
  preBlur?: number;
  /**
   * Optional alias for `preBlur` (clear-mode micro-blur in px, default 0.3).
   */
  clearMicroBlur?: number;
  /**
   * Bevel-adaptive smoothing radius (in px) applied to the float displacement
   * vector field prior to 8-bit RG PNG quantization.
   * Effective sigma is capped at `min(mapSmoothRadius * texScale, texBevelWidth * 0.14)`.
   * Default: 0.55.
   */
  mapSmoothRadius?: number;
  /**
   * Soft slope clamp ceiling for Snell's law profiles to eliminate slope
   * singularity at u = 0. Default: 3.5.
   */
  maxSlope?: number;
  /**
   * Internal displacement map resolution scale (0.25..2.0).
   * When omitted or 1.0, auto-oversamples small surfaces (2.0x for max(w, h) <= 160,
   * 1.5x for <= 300, 1.0x above), always capped at 512px internal dimension.
   */
  mapScale?: number;
}

export interface ResolvedOpticalQualityConfig {
  preBlur: number;
  mapSmoothRadius: number;
  maxSlope: number;
  mapScale: number;
}

// ============================================================================
// Material Variants, Theme, Tint & Color Grading
// ============================================================================

/** Core Apple iOS 26 / Liquid Glass material variants. */
export type LiquidGlassVariant = 'clear' | 'regular' | 'tinted' | 'custom';

/** Adaptive appearance mode. */
export type LiquidGlassTheme = 'light' | 'dark' | 'auto';

/** Concrete resolved theme after evaluating `auto`. */
export type ResolvedTheme = 'light' | 'dark';

/** Supported CSS blend modes for tint overlays. */
export type TintBlendMode =
  | 'normal'
  | 'hue'
  | 'color'
  | 'soft-light'
  | 'overlay'
  | 'multiply'
  | 'screen';

/** Structured tint overlay configuration. */
export interface TintConfig {
  /** CSS color string (e.g. '#0088FF', 'rgba(0, 136, 255, 0.35)'). */
  color: string;
  /** Layer opacity 0..1 (default 0.32 for tinted variant, 1.0 if color already has alpha). */
  opacity?: number;
  /** CSS mix-blend-mode for the tint layer (default 'normal'). */
  blendMode?: TintBlendMode;
}

export type TintInput = string | TintConfig | null;

export interface ResolvedTintConfig {
  enabled: boolean;
  color: string;
  opacity: number;
  blendMode: TintBlendMode;
}

// ============================================================================
// Vector Specular Rim Highlight & Interactive Bloom
// ============================================================================

/**
 * Vector specular/Fresnel rim highlight style (NEVER rasterized inside <filter>):
 * - `default`: Directional dual-lobe specular rim aligned to `angle`.
 * - `ambient`: Soft wrap-around ambient rim highlight.
 * - `plain`: Uniform hairline glass border.
 * - `none`: Disabled.
 */
export type HighlightStyle = 'default' | 'ambient' | 'plain' | 'none';

export interface HighlightConfig {
  style?: HighlightStyle;
  /** Border stroke thickness in px (default 1.0 - 1.25). */
  width?: number;
  /** Softness / vector blur radius in px (default 0.5). */
  blurRadius?: number;
  /** Overall rim opacity 0..1. */
  alpha?: number;
  /** Specular color (default '#ffffff'). */
  color?: string;
  /** Directional light angle in degrees (default 45). */
  angle?: number;
  /** Specular angular falloff exponent (default 1.5). */
  falloff?: number;
}

export type HighlightInput = HighlightConfig | boolean | null;

export interface ResolvedHighlightConfig {
  enabled: boolean;
  style: HighlightStyle;
  width: number;
  blurRadius: number;
  alpha: number;
  color: string;
  angle: number;
  falloff: number;
}

/** Pointer-tracking radial bloom (`mix-blend-mode: plus-lighter`) configuration. */
export interface InteractiveHighlightConfig {
  enabled?: boolean;
  /** Bloom color (default 'rgba(255, 255, 255, 0.28)'). */
  color?: string;
  /** Radial bloom radius in px (default 120). */
  radius?: number;
  /** Peak bloom intensity 0..1 (default 0.75). */
  intensity?: number;
  /** Follow pointer on hover (desktop). Default: true. */
  trackHover?: boolean;
  /** Intensify bloom on press/touch. Default: true. */
  trackPress?: boolean;
}

export type InteractiveHighlightInput = InteractiveHighlightConfig | boolean | null;

export interface ResolvedInteractiveHighlightConfig {
  enabled: boolean;
  color: string;
  radius: number;
  intensity: number;
  trackHover: boolean;
  trackPress: boolean;
}

// ============================================================================
// Shadows (Outer Drop Shadow & Inner Bevel Shadow)
// ============================================================================

export interface ShadowOffset {
  x: number;
  y: number;
}

export interface ShadowConfig {
  enabled?: boolean;
  /** Blur radius in px (default 20). */
  radius?: number;
  /** Spread radius in px (default 0). */
  spread?: number;
  /** Shadow offset in px (default { x: 0, y: 6 }). */
  offset?: ShadowOffset;
  /** Base CSS shadow color (default '#000000' or rgba). */
  color?: string;
  /** Opacity multiplier 0..1. */
  alpha?: number;
}

export type ShadowInput = ShadowConfig | boolean | null;

export interface ResolvedShadowConfig {
  enabled: boolean;
  radius: number;
  spread: number;
  offset: ShadowOffset;
  color: string;
  alpha: number;
}

export interface InnerShadowConfig {
  enabled?: boolean;
  /** Inner bevel blur radius in px (default 12). */
  radius?: number;
  /** Inner shadow offset in px (default { x: 0, y: 2 }). */
  offset?: ShadowOffset;
  /** Inner shadow color (default '#000000'). */
  color?: string;
  /** Opacity multiplier 0..1. */
  alpha?: number;
}

export type InnerShadowInput = InnerShadowConfig | boolean | null;

export interface ResolvedInnerShadowConfig {
  enabled: boolean;
  radius: number;
  offset: ShadowOffset;
  color: string;
  alpha: number;
}

// ============================================================================
// Interactivity (Squash & Stretch + Press Glow + Velocity Morphing)
// ============================================================================

export interface InteractiveConfig {
  enabled?: boolean;
  /** Target scale when pressed (default 1.04 for buttons, higher for draggable pills). */
  pressScale?: number;
  /** Enable directional rubber-band squash & stretch during press/drag (default true). */
  squashStretch?: boolean;
  /** Enable velocity-driven scaleX/scaleY deformation (default true). */
  velocityMorph?: boolean;
  /** Rubber-band pointer-drag translation derivative (default 0.05, matching Kyant0). */
  rubberBand?: number;
  /** Spring damping ratio for interactive response (default 0.55). */
  springDamping?: number;
  /** Spring stiffness for interactive response (default 320). */
  springStiffness?: number;
}

export type InteractiveInput = InteractiveConfig | boolean;

export interface ResolvedInteractiveConfig {
  enabled: boolean;
  pressScale: number;
  squashStretch: boolean;
  velocityMorph: boolean;
  rubberBand: number;
  springDamping: number;
  springStiffness: number;
}

// ============================================================================
// Preset Names & Core Options / Props
// ============================================================================

/** Built-in material variants and BackdropCatalog component presets. */
export type LiquidGlassPresetName =
  | 'clear'
  | 'regular'
  | 'tinted'
  | 'tabBar'
  | 'tabBubble'
  | 'button'
  | 'toggleThumb'
  | 'sliderThumb'
  | 'dialog'
  | 'card';

/**
 * Complete user-facing Liquid Glass configuration options.
 * All fields are optional and resolve cleanly against `preset` -> `variant` -> `theme`.
 */
export interface LiquidGlassOptions {
  // Preset / Variant / Theme
  /** Named BackdropCatalog or material preset (applied before explicit overrides). */
  preset?: LiquidGlassPresetName;
  /** Core Apple HIG material variant: 'clear' | 'regular' | 'tinted' | 'custom'. */
  variant?: LiquidGlassVariant;
  /** Light/dark appearance adaptation (default 'auto'). */
  theme?: LiquidGlassTheme;

  // Geometry
  /** Surface shape (default 'rounded-rect'). */
  shape?: GlassShape;
  /** Corner radius in px (uniform number, 4-tuple, or 4-corner object). */
  cornerRadius?: CornerRadii;

  // Refraction & Optical Profile
  /** Bevel width / edge thickness in px where refraction occurs (default 12..24). */
  refractionHeight?: number;
  /** Max optical refraction pixel shift on the bevel (default 16..28). */
  refractionAmount?: number;
  /** Bevel surface curvature profile (default 'convex-squircle'). */
  profile?: RefractionProfile;
  /**
   * Radial center curvature factor for thick-lens magnification.
   * `false` -> 0, `true` -> 0.5, or explicit number in [0, 1.5].
   */
  depthEffect?: boolean | number;
  /** Index of Refraction (default 1.5 for crown glass; 1.0 disables Snell bending). */
  ior?: number;
  /**
   * Pre-lens backdrop scale (`number` or `{ x?, y? }`, default `{ x: 1, y: 1 }`).
   * Values `< 1` shrink the sampled backdrop inside the lens before bevel refraction.
   */
  readonly backdropScale?: BackdropScale;

  // Dispersion (Chromatic Aberration)
  /**
   * RGB chromatic dispersion strength:
   * `false` / `0` -> single-pass feDisplacementMap (fastest);
   * `true` -> 0.35; or number in [0, 1].
   */
  chromaticAberration?: boolean | number;

  // Blur & Anti-Pixelation Quality
  /**
   * Backdrop Gaussian blur radius in px (0..N).
   * In `clear` mode this defaults to `0` (micro-blur 0.3..0.5px is handled
   * internally before displacement to prevent pixelation without frosting).
   */
  blur?: number;
  /** Optional fine-grained Chromium/Skia anti-pixelation parameters. */
  quality?: OpticalQualityConfig;

  // Tint, Surface Fill & Vibrancy
  /** Translucent tint color string or structured tint config. */
  tint?: TintInput;
  /** Translucent glass body fill (e.g. 'rgba(255, 255, 255, 0.28)'). */
  surfaceColor?: string;
  /** Enable Apple/Kyant0 color vibrancy boost (sets saturation ~1.45 unless overridden). */
  vibrancy?: boolean;
  /** Backdrop color saturation multiplier (default 1.0, or ~1.45 when vibrancy=true). */
  saturation?: number;
  /** Additive backdrop brightness shift in [-1, 1] (default 0). */
  brightness?: number;
  /** Backdrop contrast multiplier in [0, 2] (default 1.0). */
  contrast?: number;

  // Vector Highlights & Shadows
  /** Vector specular/Fresnel rim highlight (NEVER raster inside <filter>). */
  highlight?: HighlightInput;
  /** Pointer-tracking interactive radial bloom (`mix-blend-mode: plus-lighter`). */
  interactiveHighlight?: InteractiveHighlightInput;
  /** Outer drop shadow. */
  shadow?: ShadowInput;
  /** Inner embossed bevel shadow. */
  innerShadow?: InnerShadowInput;

  // Interactivity
  /** Interactive squash & stretch, press glow, and velocity morphing. */
  interactive?: InteractiveInput;

  // Runtime / Accessibility Overrides
  /** Force graceful CSS `backdrop-filter: blur() saturate()` fallback (skips SVG filter). */
  disableSvgFilter?: boolean;
}

/** Fully resolved, non-nullable Liquid Glass configuration produced by `resolveLiquidGlassConfig`. */
export interface ResolvedLiquidGlassConfig {
  preset: LiquidGlassPresetName | null;
  variant: LiquidGlassVariant;
  theme: ResolvedTheme;

  shape: GlassShape;
  cornerRadii: ResolvedCornerRadii;

  refractionHeight: number;
  refractionAmount: number;
  profile: RefractionProfile;
  depthEffect: number;
  ior: number;
  chromaticAberration: number;
  readonly backdropScale: ResolvedBackdropScale;

  blur: number;
  quality: ResolvedOpticalQualityConfig;

  tint: ResolvedTintConfig;
  surfaceColor: string;
  vibrancy: boolean;
  saturation: number;
  brightness: number;
  contrast: number;

  highlight: ResolvedHighlightConfig;
  interactiveHighlight: ResolvedInteractiveHighlightConfig;
  shadow: ResolvedShadowConfig;
  innerShadow: ResolvedInnerShadowConfig;
  interactive: ResolvedInteractiveConfig;

  disableSvgFilter: boolean;
}

/** React props for the core `<LiquidGlassSurface>` component. */
export interface LiquidGlassSurfaceProps
  extends LiquidGlassOptions,
    Omit<React.HTMLAttributes<HTMLDivElement>, 'color'> {
  /** HTML tag or wrapper role override if desired (defaults to 'div'). */
  as?: 'div' | 'section' | 'nav' | 'header' | 'footer' | 'aside' | 'button';
  /** Optional explicit width/height override before ResizeObserver fires. */
  initialSize?: ElementDimensions;
  /** External press/morph progress 0..1 (used by Toggle/Slider/TabBubble). */
  morphProgress?: number;
  /**
   * Optional 0..1 multiplier for vector specular/ambient rim highlight opacity
   * (maps to CSS variable `--lg-rim-alpha-mul` for 60fps morphing).
   */
  rimOpacity?: number;
  /**
   * Optional 0..1 multiplier for inner bevel shadow opacity
   * (maps to CSS variable `--lg-inner-shadow-opacity` for 60fps morphing).
   */
  innerShadowOpacity?: number;
  /** Disable pointer events on the glass container itself. */
  pointerEvents?: React.CSSProperties['pointerEvents'];
  children?: React.ReactNode;
}

// ============================================================================
// Optics Engine & SVG Filter Contracts (shared by optics/ and surface/)
// ============================================================================

/** Exact geometry + optical input parameters for generating/caching an RG displacement map. */
export interface DisplacementMapParams {
  width: number;
  height: number;
  shape: GlassShape;
  cornerRadii: ResolvedCornerRadii;
  refractionHeight: number;
  refractionAmount: number;
  profile: RefractionProfile;
  depthEffect: number;
  ior: number;
  mapSmoothRadius: number;
  maxSlope: number;
  mapScale?: number;
  /**
   * Chromatic aberration strength in [0, 1].
   * When > 0, generates Kyant0 quadrant-weighted 3-map RGB dispersion sharing one scale.
   */
  chromaticAberration?: number;
  /** Pre-lens horizontal backdrop scale in [0.25, 4] (default 1). */
  readonly backdropScaleX?: number;
  /** Pre-lens vertical backdrop scale in [0.25, 4] (default 1). */
  readonly backdropScaleY?: number;
}

/**
 * Generated RG displacement texture for `<feImage>` + `<feDisplacementMap>`.
 *
 * Remember Chromium/SVG `feDisplacementMap` 0.5 factor:
 *   dx = scale * (R / 255 - 0.5)
 *   maxDisplacementPx = scale / 2
 *   => scale = 2 * maxDisplacementPx
 */
export interface DisplacementMapResult {
  /** Data URL (PNG/BMP) containing the RG-encoded smooth displacement field. */
  dataUrl: string;
  /**
   * Optional Kyant0 quadrant-weighted per-channel RGB displacement PNG data URLs,
   * all encoded with ONE shared `scale = 2 * maxDisplacementPx` so interior and
   * straight-edge midpoints have exact 0.000px RGB separation.
   */
  dispersionMaps?: {
    r: string;
    g: string;
    b: string;
  };
  /** Actual maximum pixel displacement encoded at channel extrema (0 or 255). */
  maxDisplacementPx: number;
  /** Ready-to-use SVG `feDisplacementMap` `scale` attribute (= 2 * maxDisplacementPx). */
  scale: number;
  /** Logical CSS width in px this map targets. */
  width: number;
  /** Logical CSS height in px this map targets. */
  height: number;
  /** Internal encoded PNG pixel width (may exceed `width` via HiDPI oversampling). */
  textureWidth?: number;
  /** Internal encoded PNG pixel height (may exceed `height` via HiDPI oversampling). */
  textureHeight?: number;
  /** Quantized cache key for LRU deduplication. */
  cacheKey: string;
}

/** Single RGB channel pass inside chromatic aberration SVG filter graph. */
export interface SvgDispersionChannelSpec {
  channel: 'R' | 'G' | 'B';
  scale: number;
  /** 20-number 4x5 feColorMatrix isolating this single channel while preserving alpha. */
  isolateMatrix: string;
  displacedResultId: string;
  isolatedResultId: string;
  /** Optional per-channel displacement PNG data URL for Kyant0 3-map dispersion. */
  mapDataUrl?: string;
  /** Optional `<feImage>` result id (`lg_disp_r` | `lg_disp_g` | `lg_disp_b`). */
  imageResultId?: string;
}

/**
 * Pure data specification describing the `<filter>` primitive graph to render
 * in `<LiquidGlassFilter>`. Keeps `optics/svgFilter.ts` 100% pure TypeScript
 * with zero React dependency.
 */
export interface SvgFilterSpec {
  /** Always `'sRGB'` (CRITICAL: `linearRGB` shifts the 128 neutral midpoint in Chromium). */
  colorInterpolationFilters: 'sRGB';
  /** Filter width in px. */
  width: number;
  /** Filter height in px. */
  height: number;
  /**
   * Pre-displacement blur stdDeviation in px (`> 0` whenever blur > 0 OR
   * clear-mode micro-blur 0.3..0.5px is active). ALWAYS paired with `edgeMode="duplicate"`.
   */
  preBlurStdDeviation: number;
  /** Always `'duplicate'` on every `<feGaussianBlur>`. */
  blurEdgeMode: 'duplicate';
  /** Whether refraction displacement is active (`displacementMap !== null && scale > 0`). */
  hasRefraction: boolean;
  /** Base displacement map result (null if refractionAmount <= 0). */
  displacementMap: DisplacementMapResult | null;
  /**
   * When chromatic aberration is active (`> 0`), 3 staggered RGB passes recombined
   * via `<feBlend mode="screen">`. Otherwise `null` (single-pass displacement).
   */
  dispersionPasses: readonly [
    SvgDispersionChannelSpec,
    SvgDispersionChannelSpec,
    SvgDispersionChannelSpec,
  ] | null;
  /**
   * Combined saturation/contrast/brightness 4x5 `<feColorMatrix>` values string,
   * or `null` when color grading is identity (saturation=1, brightness=0, contrast=1).
   */
  colorMatrixValues: string | null;
  /** Name of the final output primitive result (`'final'` etc.). */
  finalResultId: string;
}

/** Runtime browser & accessibility capability flags. */
export interface BrowserCapability {
  /** True on Chromium (Chrome, Edge, WebView2, Android WebView) supporting `backdrop-filter: url(#id)`. */
  supportsSvgBackdropFilter: boolean;
  /** Mirrors `prefers-reduced-motion: reduce`. */
  prefersReducedMotion: boolean;
  /** Mirrors `prefers-reduced-transparency: reduce`. */
  prefersReducedTransparency: boolean;
}
