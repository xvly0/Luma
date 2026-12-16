import type {
  DisplacementMapParams,
  DisplacementMapResult,
  ElementDimensions,
  ResolvedLiquidGlassConfig,
  SvgDispersionChannelSpec,
  SvgFilterSpec,
} from '../types';
import {
  DisplacementMapCache,
  displacementMapCache,
} from './cache';
import { generateDisplacementMap } from './displacementMap';

// Rec.709 luminance weights matching Apple / Kyant0 vibrancy color matrix
const REC709_R = 0.2126;
const REC709_G = 0.7152;
const REC709_B = 0.0722;

// 4x5 feColorMatrix isolation matrices (preserve alpha = 1 for clean screen blend)
const ISOLATE_RED_MATRIX =
  '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0';
const ISOLATE_GREEN_MATRIX =
  '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0';
const ISOLATE_BLUE_MATRIX =
  '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0';

/**
 * Default subtle pre-blur (in px) applied in clear mode (`blur === 0`) before
 * `<feDisplacementMap>` to eliminate Chromium/Skia nearest-neighbor aliasing
 * while preserving crystal-clear transparency.
 */
export const DEFAULT_CLEAR_MICRO_BLUR_PX = 0.3;

/**
 * Blur thresholds for automatic optical refraction attenuation:
 * - `blur <= 4.0px`: 100% full Snell refraction & RGB dispersion (preserves light/balanced/vivid crispness).
 * - `4.0px < blur < 7.5px`: smoothly scales down refraction amplitude/bevel, drops 3-pass RGB
 *   chromatic dispersion above 5.5px, and halves displacement map resolution (3–4x faster GPU).
 * - `blur >= 7.5px`: callers bypass SVG `<feDisplacementMap>` completely and render via native
 *   hardware-accelerated CSS `backdrop-filter: blur(...)` while keeping vector rim highlights.
 */
export const HIGH_BLUR_ATTENUATION_START_PX = 4.0;
export const HIGH_BLUR_SVG_BYPASS_PX = 7.5;

export interface HighBlurAttenuation {
  bypassSvg: boolean;
  refractionAmountScale: number;
  refractionHeightScale: number;
  chromaticScale: number;
  maxMapScale: number;
}

export function computeHighBlurAttenuation(blur: number): HighBlurAttenuation {
  const b = Number.isFinite(blur) ? Math.max(0, blur) : 0;
  if (b <= HIGH_BLUR_ATTENUATION_START_PX) {
    return {
      bypassSvg: false,
      refractionAmountScale: 1,
      refractionHeightScale: 1,
      chromaticScale: 1,
      maxMapScale: 1,
    };
  }
  if (b >= HIGH_BLUR_SVG_BYPASS_PX) {
    return {
      bypassSvg: true,
      refractionAmountScale: 0,
      refractionHeightScale: 0,
      chromaticScale: 0,
      maxMapScale: 0.5,
    };
  }
  const t = (b - HIGH_BLUR_ATTENUATION_START_PX) / (HIGH_BLUR_SVG_BYPASS_PX - HIGH_BLUR_ATTENUATION_START_PX);
  const chromaticScale = b >= 5.5 ? 0 : Math.max(0, 1 - (b - HIGH_BLUR_ATTENUATION_START_PX) / 1.5);
  return {
    bypassSvg: false,
    refractionAmountScale: Number((1 - 0.78 * t).toFixed(3)),
    refractionHeightScale: Number((1 - 0.50 * t).toFixed(3)),
    chromaticScale: Number(chromaticScale.toFixed(3)),
    maxMapScale: b >= 4.5 ? 0.5 : 1,
  };
}

/**
 * Fallback scale spread factor when `buildDispersionPasses` is invoked directly
 * without 3-map `dispersionMaps`.
 */
const DISPERSION_SPREAD_FACTOR = 0.16;

/**
 * Builds a combined 20-number 4x5 `<feColorMatrix type="matrix">` values string
 * encoding Rec.709 saturation (vibrancy), contrast, and additive brightness.
 *
 * Returns `null` when grading is identity so the SVG filter omits the extra pass.
 */
export function buildColorGradingMatrix(
  saturation: number,
  brightness: number,
  contrast: number
): string | null {
  const s = Number.isFinite(saturation) ? Math.max(0, saturation) : 1.0;
  const b = Number.isFinite(brightness) ? brightness : 0.0;
  const c = Number.isFinite(contrast) ? Math.max(0, contrast) : 1.0;

  if (
    Math.abs(s - 1.0) < 1e-4 &&
    Math.abs(b) < 1e-4 &&
    Math.abs(c - 1.0) < 1e-4
  ) {
    return null;
  }

  const invS = 1 - s;
  const sr = invS * REC709_R;
  const sg = invS * REC709_G;
  const sb = invS * REC709_B;

  const r0 = c * (sr + s);
  const r1 = c * sg;
  const r2 = c * sb;

  const g0 = c * sr;
  const g1 = c * (sg + s);
  const g2 = c * sb;

  const b0 = c * sr;
  const b1 = c * sg;
  const b2 = c * (sb + s);

  const offset = 0.5 * (1 - c) + b;

  const fmt = (n: number) => Number(n.toFixed(4)).toString();

  return [
    fmt(r0), fmt(r1), fmt(r2), '0', fmt(offset),
    fmt(g0), fmt(g1), fmt(g2), '0', fmt(offset),
    fmt(b0), fmt(b1), fmt(b2), '0', fmt(offset),
    '0', '0', '0', '1', '0',
  ].join(' ');
}

/**
 * Builds the 3 RGB dispersion passes (`R`, `G`, `B`) for true chromatic aberration
 * via 3 `<feDisplacementMap>` -> `<feColorMatrix>` -> `<feBlend mode="screen">`.
 *
 * When `dispersionMaps` is provided (Kyant0 exact quadrant-weighted 3-map mode),
 * all 3 passes share the EXACT SAME `scale` and carry their own per-channel
 * `mapDataUrl` + `imageResultId` (`lg_disp_r/g/b`), guaranteeing 0.000px RGB
 * separation in the interior and along straight-edge midpoints.
 */
export function buildDispersionPasses(
  baseScale: number,
  chromaticAberration: number,
  dispersionMaps?: DisplacementMapResult['dispersionMaps']
): readonly [
  SvgDispersionChannelSpec,
  SvgDispersionChannelSpec,
  SvgDispersionChannelSpec,
] | null {
  if (baseScale <= 0.01 || chromaticAberration <= 1e-4) {
    return null;
  }

  if (dispersionMaps) {
    const sharedScale = Number(baseScale.toFixed(3));
    return [
      {
        channel: 'R',
        scale: sharedScale,
        isolateMatrix: ISOLATE_RED_MATRIX,
        displacedResultId: 'dispR',
        isolatedResultId: 'chanR',
        mapDataUrl: dispersionMaps.r,
        imageResultId: 'lg_disp_r',
      },
      {
        channel: 'G',
        scale: sharedScale,
        isolateMatrix: ISOLATE_GREEN_MATRIX,
        displacedResultId: 'dispG',
        isolatedResultId: 'chanG',
        mapDataUrl: dispersionMaps.g,
        imageResultId: 'lg_disp_g',
      },
      {
        channel: 'B',
        scale: sharedScale,
        isolateMatrix: ISOLATE_BLUE_MATRIX,
        displacedResultId: 'dispB',
        isolatedResultId: 'chanB',
        mapDataUrl: dispersionMaps.b,
        imageResultId: 'lg_disp_b',
      },
    ] as const;
  }

  const spread = Math.max(0, Math.min(1, chromaticAberration)) * DISPERSION_SPREAD_FACTOR;
  const scaleR = Number((baseScale * (1 + spread)).toFixed(3));
  const scaleG = Number(baseScale.toFixed(3));
  const scaleB = Number((baseScale * (1 - spread)).toFixed(3));

  return [
    {
      channel: 'R',
      scale: scaleR,
      isolateMatrix: ISOLATE_RED_MATRIX,
      displacedResultId: 'dispR',
      isolatedResultId: 'chanR',
    },
    {
      channel: 'G',
      scale: scaleG,
      isolateMatrix: ISOLATE_GREEN_MATRIX,
      displacedResultId: 'dispG',
      isolatedResultId: 'chanG',
    },
    {
      channel: 'B',
      scale: scaleB,
      isolateMatrix: ISOLATE_BLUE_MATRIX,
      displacedResultId: 'dispB',
      isolatedResultId: 'chanB',
    },
  ] as const;
}

/**
 * Extracts `DisplacementMapParams` from a resolved Liquid Glass config and
 * measured DOM box dimensions, including `chromaticAberration` for 3-map caching.
 */
export function buildDisplacementMapParams(
  config: ResolvedLiquidGlassConfig,
  dimensions: ElementDimensions
): DisplacementMapParams {
  return {
    width: Math.max(2, Math.round(dimensions.width)),
    height: Math.max(2, Math.round(dimensions.height)),
    shape: config.shape,
    cornerRadii: config.cornerRadii,
    refractionHeight: config.refractionHeight,
    refractionAmount: config.refractionAmount,
    profile: config.profile,
    depthEffect: config.depthEffect,
    ior: config.ior,
    mapSmoothRadius: config.quality.mapSmoothRadius,
    maxSlope: config.quality.maxSlope,
    mapScale: config.quality.mapScale,
    chromaticAberration: config.chromaticAberration,
    backdropScaleX: config.backdropScale.x,
    backdropScaleY: config.backdropScale.y,
  };
}

/**
 * Builds the complete, pure-data `SvgFilterSpec` describing the SVG `<filter>`
 * primitive pipeline for `<LiquidGlassFilter>`.
 *
 * Enforces all Chromium/Skia + Kyant0 rules:
 * - `colorInterpolationFilters: 'sRGB'` (never `linearRGB`, which distorts 128 midpoint)
 * - `blurEdgeMode: 'duplicate'` on every `<feGaussianBlur>`
 * - Light clear-mode micro-blur (`quality.preBlur`, default `0.3px`) before displacement
 * - Zero raster specular highlight inside `<filter>` (handled in CSS/SVG vector layer)
 * - Fast single-pass displacement when `chromaticAberration === 0`;
 *   Kyant0 quadrant-weighted 3-map RGB dispersion with shared `scale` when `> 0`
 * - Rec.709 color grading (`vibrancy`/`saturation`/`brightness`/`contrast`)
 */
export function buildSvgFilterSpec(
  config: ResolvedLiquidGlassConfig,
  dimensions: ElementDimensions,
  cache: DisplacementMapCache = displacementMapCache
): SvgFilterSpec {
  const width = Math.max(2, Math.round(dimensions.width));
  const height = Math.max(2, Math.round(dimensions.height));

  const hasZoom =
    width >= 2 &&
    height >= 2 &&
    (Math.abs(config.backdropScale.x - 1) > 1e-3 ||
      Math.abs(config.backdropScale.y - 1) > 1e-3);

  const blurAtten = hasZoom
    ? {
        bypassSvg: false,
        refractionAmountScale: 1,
        refractionHeightScale: 1,
        chromaticScale: 1,
        maxMapScale: 1,
      }
    : computeHighBlurAttenuation(config.blur);

  const effectiveRefractionAmount = config.refractionAmount * blurAtten.refractionAmountScale;
  const effectiveRefractionHeight = config.refractionHeight * blurAtten.refractionHeightScale;
  const effectiveChromatic = config.chromaticAberration * blurAtten.chromaticScale;
  const effectiveMapScale = Math.min(config.quality.mapScale, blurAtten.maxMapScale);

  const wantsBevel =
    width >= 2 &&
    height >= 2 &&
    effectiveRefractionAmount > 0.25 &&
    effectiveRefractionHeight > 0.25 &&
    config.ior > 1.0 + 1e-6;
  const wantsRefraction = wantsBevel || hasZoom;

  let displacementMap: DisplacementMapResult | null = null;
  if (wantsRefraction) {
    const mapParams: DisplacementMapParams = {
      ...buildDisplacementMapParams(config, { width, height }),
      refractionAmount: Number(effectiveRefractionAmount.toFixed(2)),
      refractionHeight: Number(effectiveRefractionHeight.toFixed(2)),
      chromaticAberration: effectiveChromatic,
      mapScale: effectiveMapScale,
    };
    displacementMap = cache.getOrCreate(mapParams, generateDisplacementMap);
  }

  const clearMicroBlurPx =
    Number.isFinite(config.quality.preBlur) && config.quality.preBlur >= 0
      ? config.quality.preBlur
      : DEFAULT_CLEAR_MICRO_BLUR_PX;

  const hasRefraction = displacementMap !== null && displacementMap.scale > 0.01;
  const preBlurStdDeviation =
    config.blur > 0
      ? hasRefraction
        ? Math.max(config.blur, clearMicroBlurPx)
        : config.blur
      : hasRefraction
        ? clearMicroBlurPx
        : 0;

  const dispersionPasses =
    hasRefraction &&
    wantsBevel &&
    displacementMap !== null &&
    effectiveChromatic > 1e-4
      ? buildDispersionPasses(
          displacementMap.scale,
          effectiveChromatic,
          displacementMap.dispersionMaps
        )
      : null;

  const colorMatrixValues = buildColorGradingMatrix(
    config.saturation,
    config.brightness,
    config.contrast
  );

  let finalResultId = 'SourceGraphic';
  if (colorMatrixValues !== null) {
    finalResultId = 'graded';
  } else if (dispersionPasses !== null) {
    finalResultId = 'dispersed';
  } else if (hasRefraction) {
    finalResultId = 'refracted';
  } else if (preBlurStdDeviation > 0) {
    finalResultId = 'blurred';
  }

  return {
    colorInterpolationFilters: 'sRGB',
    width,
    height,
    preBlurStdDeviation: Number(preBlurStdDeviation.toFixed(3)),
    blurEdgeMode: 'duplicate',
    hasRefraction,
    displacementMap: hasRefraction ? displacementMap : null,
    dispersionPasses,
    colorMatrixValues,
    finalResultId,
  };
}
