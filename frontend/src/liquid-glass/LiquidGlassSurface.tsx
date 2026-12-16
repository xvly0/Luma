import React, {
  forwardRef,
  useCallback,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
} from 'react';
import { LiquidGlassFilter } from './LiquidGlassFilter';
import {
  useBackdropSupport,
  useElementSize,
  useLiquidGlassPhysics,
  useResolvedTheme,
} from './hooks';
import { buildSvgFilterSpec, HIGH_BLUR_SVG_BYPASS_PX } from './optics';
import { resolveLiquidGlassConfig } from './presets';
import type {
  GlassShape,
  LiquidGlassOptions,
  LiquidGlassSurfaceProps,
  ResolvedHighlightConfig,
  ResolvedInnerShadowConfig,
  ResolvedLiquidGlassConfig,
  ResolvedShadowConfig,
  ResolvedTintConfig,
} from './types';
import './styles/liquid-glass.css';

// ============================================================================
// Pure CSS Style Builders (Vector Fresnel Rim, Shadows, CSS Fallback)
// ============================================================================

function toCssBorderRadius(config: ResolvedLiquidGlassConfig): string {
  if (config.shape === 'capsule' || config.shape === 'circle') {
    return '9999px';
  }
  const [tl, tr, br, bl] = config.cornerRadii;
  if (tl === tr && tr === br && br === bl) {
    return `${tl}px`;
  }
  return `${tl}px ${tr}px ${br}px ${bl}px`;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function colorWithAlpha(color: string, alpha: number): string {
  const clamped = clamp01(alpha);
  if (clamped <= 0) return 'transparent';
  const normalized = color.trim().toLowerCase();
  if (normalized === '#000' || normalized === '#000000' || normalized === 'black') {
    return `rgba(0, 0, 0, ${Number(clamped.toFixed(4))})`;
  }
  if (normalized === '#fff' || normalized === '#ffffff' || normalized === 'white') {
    return `rgba(255, 255, 255, ${Number(clamped.toFixed(4))})`;
  }
  const pct = Math.round(clamped * 1000) / 10;
  if (pct >= 100) return color;
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}

/**
 * Minimal CSS gradient fallback used ONLY before ResizeObserver measures
 * element dimensions (`!hasMeasuredSize`). Once measured, `<VectorRimHighlight>`
 * renders the exact Kyant0 normal-accurate vector SVG rim.
 */
function buildFallbackRimGradient(
  highlight: ResolvedHighlightConfig,
  tint: ResolvedTintConfig
): string | null {
  if (
    !highlight.enabled ||
    highlight.style === 'none' ||
    highlight.alpha <= 0 ||
    highlight.width <= 0
  ) {
    return null;
  }

  const baseColor =
    tint.enabled && tint.color && tint.color !== 'transparent'
      ? `color-mix(in srgb, ${highlight.color} 64%, ${tint.color} 36%)`
      : highlight.color;

  if (highlight.style === 'plain') {
    return `linear-gradient(180deg, ${baseColor} 0%, ${baseColor} 100%)`;
  }

  if (highlight.style === 'ambient') {
    return [
      'linear-gradient(135deg,',
      'rgba(0, 0, 0, 0.38) 0%,',
      'transparent 50%,',
      'rgba(255, 255, 255, 0.38) 100%)',
    ].join(' ');
  }

  return [
    'linear-gradient(135deg,',
    `${baseColor} 0%,`,
    'transparent 50%,',
    `${baseColor} 100%)`,
  ].join(' ');
}

function buildOuterShadowCss(shadow: ResolvedShadowConfig): string {
  if (!shadow.enabled || shadow.alpha <= 0) {
    return 'none';
  }
  const primaryColor = colorWithAlpha(shadow.color, shadow.alpha);
  return `${shadow.offset.x}px ${shadow.offset.y}px ${shadow.radius}px ${shadow.spread}px ${primaryColor}`;
}

// ============================================================================
// Exact Kyant0 Normal-Accurate Vector SVG Specular/Ambient Rim Highlight
// ============================================================================

const AMBIENT_RIM_INTENSITY = 0.38;

function fmtSvg(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function clampCornerRadiiForSvg(
  radii: readonly [number, number, number, number],
  shape: GlassShape,
  w: number,
  h: number
): [number, number, number, number] {
  if (shape === 'capsule' || shape === 'circle') {
    const r = Math.min(w, h) * 0.5;
    return [r, r, r, r];
  }
  let tl = Math.max(0, radii[0]);
  let tr = Math.max(0, radii[1]);
  let br = Math.max(0, radii[2]);
  let bl = Math.max(0, radii[3]);

  const scale = Math.min(
    1,
    tl + tr > 0 ? w / (tl + tr) : 1,
    bl + br > 0 ? w / (bl + br) : 1,
    tl + bl > 0 ? h / (tl + bl) : 1,
    tr + br > 0 ? h / (tr + br) : 1
  );
  if (scale < 1) {
    tl *= scale;
    tr *= scale;
    br *= scale;
    bl *= scale;
  }
  return [tl, tr, br, bl];
}

function buildRoundedRectPath(
  w: number,
  h: number,
  radii: readonly [number, number, number, number]
): string {
  const [tl, tr, br, bl] = radii;
  const parts: string[] = [`M ${fmtSvg(tl)} 0`, `H ${fmtSvg(w - tr)}`];
  if (tr > 0.01) {
    parts.push(`A ${fmtSvg(tr)} ${fmtSvg(tr)} 0 0 1 ${fmtSvg(w)} ${fmtSvg(tr)}`);
  }
  parts.push(`V ${fmtSvg(h - br)}`);
  if (br > 0.01) {
    parts.push(`A ${fmtSvg(br)} ${fmtSvg(br)} 0 0 1 ${fmtSvg(w - br)} ${fmtSvg(h)}`);
  }
  parts.push(`H ${fmtSvg(bl)}`);
  if (bl > 0.01) {
    parts.push(`A ${fmtSvg(bl)} ${fmtSvg(bl)} 0 0 1 0 ${fmtSvg(h - bl)}`);
  }
  parts.push(`V ${fmtSvg(tl)}`);
  if (tl > 0.01) {
    parts.push(`A ${fmtSvg(tl)} ${fmtSvg(tl)} 0 0 1 ${fmtSvg(tl)} 0`);
  }
  parts.push('Z');
  return parts.join(' ');
}

interface RimGradientStop {
  offset: string;
  color: string;
  opacity: number;
}

function buildCornerGradientStops(
  style: 'default' | 'ambient',
  rimColor: string,
  falloff: number
): RimGradientStop[] {
  const safeFalloff = Math.max(0.2, falloff);
  const isLinear = Math.abs(safeFalloff - 1.0) < 1e-3;
  const halfSteps = isLinear ? 1 : 8;
  const stops: RimGradientStop[] = [];

  if (style === 'ambient') {
    // Negative side: t in [0, 0.5) => d = 2t - 1 in [-1, 0) -> pure black
    for (let i = 0; i < halfSteps; i++) {
      const t = (i / halfSteps) * 0.5;
      const d = 2 * t - 1;
      stops.push({
        offset: `${(t * 100).toFixed(2)}%`,
        color: '#000000',
        opacity: Number((AMBIENT_RIM_INTENSITY * Math.pow(Math.abs(d), safeFalloff)).toFixed(4)),
      });
    }
    // Dual stops at exact d = 0 (t = 0.5) so black never interpolates through gray into white
    stops.push({ offset: '50%', color: '#000000', opacity: 0 });
    stops.push({ offset: '50%', color: '#ffffff', opacity: 0 });
    // Positive side: t in (0.5, 1] => d = 2t - 1 in (0, +1] -> pure white
    for (let i = 1; i <= halfSteps; i++) {
      const t = 0.5 + (i / halfSteps) * 0.5;
      const d = 2 * t - 1;
      stops.push({
        offset: `${(t * 100).toFixed(2)}%`,
        color: '#ffffff',
        opacity: Number((AMBIENT_RIM_INTENSITY * Math.pow(Math.abs(d), safeFalloff)).toFixed(4)),
      });
    }
    return stops;
  }

  // 'default': symmetric pow(|d|, falloff) white/rimColor highlight
  const totalSteps = halfSteps * 2;
  for (let i = 0; i <= totalSteps; i++) {
    const t = i / totalSteps;
    const d = 2 * t - 1;
    stops.push({
      offset: `${(t * 100).toFixed(2)}%`,
      color: rimColor,
      opacity: Number(Math.pow(Math.abs(d), safeFalloff).toFixed(4)),
    });
  }
  return stops;
}

interface VectorRimHighlightProps {
  idPrefix: string;
  width: number;
  height: number;
  shape: GlassShape;
  tl: number;
  tr: number;
  br: number;
  bl: number;
  highlightStyle: 'default' | 'ambient' | 'plain';
  strokeWidthPx: number;
  blurRadius: number;
  color: string;
  angle: number;
  falloff: number;
}

const VectorRimHighlight = React.memo(function VectorRimHighlight({
  idPrefix,
  width,
  height,
  shape,
  tl: rawTl,
  tr: rawTr,
  br: rawBr,
  bl: rawBl,
  highlightStyle,
  strokeWidthPx,
  blurRadius,
  color,
  angle,
  falloff: rawFalloff,
}: VectorRimHighlightProps): React.ReactElement | null {
  if (strokeWidthPx <= 0 || width < 2 || height < 2) {
    return null;
  }

  const radii = clampCornerRadiiForSvg([rawTl, rawTr, rawBr, rawBl], shape, width, height);
  const [tl, tr, br, bl] = radii;
  const fullPath = buildRoundedRectPath(width, height, radii);

  // Exact Kyant0 interior clip: strokeWidth = width * 2 clipped to exact inner outline.
  // Skip offscreen SVG <feGaussianBlur> for sub-pixel blurRadius (< 0.8px) — it is
  // visually imperceptible on a 0.65px vector stroke yet doubles Skia GPU filter passes!
  const strokeWidth = Number((strokeWidthPx * 2).toFixed(4));
  const hasBlur = blurRadius >= 0.8;
  const blurStd = hasBlur ? Number((blurRadius * 0.85).toFixed(4)) : 0;
  const filterPad = hasBlur ? Math.ceil(blurRadius * 3 + strokeWidth + 2) : 0;

  const clipId = `${idPrefix}-rim-clip`;
  const blurId = `${idPrefix}-rim-blur`;
  const rimColor = color || '#ffffff';

  if (highlightStyle === 'plain') {
    return (
      <svg
        className="lg-rim-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clipId}>
            <path d={fullPath} />
          </clipPath>
          {hasBlur && (
            <filter
              id={blurId}
              filterUnits="userSpaceOnUse"
              x={-filterPad}
              y={-filterPad}
              width={width + filterPad * 2}
              height={height + filterPad * 2}
              colorInterpolationFilters="sRGB"
            >
              <feGaussianBlur stdDeviation={blurStd} />
            </filter>
          )}
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <g filter={hasBlur ? `url(#${blurId})` : undefined}>
            <path
              d={fullPath}
              fill="none"
              stroke={rimColor}
              strokeWidth={strokeWidth}
              shapeRendering="geometricPrecision"
            />
          </g>
        </g>
      </svg>
    );
  }

  const style: 'default' | 'ambient' = highlightStyle;
  const angleRad = (angle * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const falloff = Math.max(0.2, rawFalloff);
  const stops = buildCornerGradientStops(style, rimColor, falloff);

  // 4 straight edges with exact constant normal dot products:
  // top: (0, -1) -> -sinA; right: (1, 0) -> cosA; bottom: (0, 1) -> sinA; left: (-1, 0) -> -cosA
  const edges: Array<{ key: string; dAttr: string; dot: number }> = [];
  if (width - tl - tr > 0.01) {
    edges.push({
      key: 'top',
      dAttr: `M ${fmtSvg(tl)} 0 L ${fmtSvg(width - tr)} 0`,
      dot: -sinA,
    });
  }
  if (height - tr - br > 0.01) {
    edges.push({
      key: 'right',
      dAttr: `M ${fmtSvg(width)} ${fmtSvg(tr)} L ${fmtSvg(width)} ${fmtSvg(height - br)}`,
      dot: cosA,
    });
  }
  if (width - br - bl > 0.01) {
    edges.push({
      key: 'bottom',
      dAttr: `M ${fmtSvg(width - br)} ${fmtSvg(height)} L ${fmtSvg(bl)} ${fmtSvg(height)}`,
      dot: sinA,
    });
  }
  if (height - bl - tl > 0.01) {
    edges.push({
      key: 'left',
      dAttr: `M 0 ${fmtSvg(height - bl)} L 0 ${fmtSvg(tl)}`,
      dot: -cosA,
    });
  }

  // 4 quarter-circle corner arcs: dot(normal, lightDir) is EXACTLY linear along (cosA, sinA)
  const corners: Array<{
    key: string;
    gradId: string;
    cx: number;
    cy: number;
    r: number;
    dAttr: string;
  }> = [];

  if (tl > 0.01) {
    corners.push({
      key: 'tl',
      gradId: `${idPrefix}-rg-tl`,
      cx: tl,
      cy: tl,
      r: tl,
      dAttr: `M 0 ${fmtSvg(tl)} A ${fmtSvg(tl)} ${fmtSvg(tl)} 0 0 1 ${fmtSvg(tl)} 0`,
    });
  }
  if (tr > 0.01) {
    corners.push({
      key: 'tr',
      gradId: `${idPrefix}-rg-tr`,
      cx: width - tr,
      cy: tr,
      r: tr,
      dAttr: `M ${fmtSvg(width - tr)} 0 A ${fmtSvg(tr)} ${fmtSvg(tr)} 0 0 1 ${fmtSvg(width)} ${fmtSvg(tr)}`,
    });
  }
  if (br > 0.01) {
    corners.push({
      key: 'br',
      gradId: `${idPrefix}-rg-br`,
      cx: width - br,
      cy: height - br,
      r: br,
      dAttr: `M ${fmtSvg(width)} ${fmtSvg(height - br)} A ${fmtSvg(br)} ${fmtSvg(br)} 0 0 1 ${fmtSvg(width - br)} ${fmtSvg(height)}`,
    });
  }
  if (bl > 0.01) {
    corners.push({
      key: 'bl',
      gradId: `${idPrefix}-rg-bl`,
      cx: bl,
      cy: height - bl,
      r: bl,
      dAttr: `M ${fmtSvg(bl)} ${fmtSvg(height)} A ${fmtSvg(bl)} ${fmtSvg(bl)} 0 0 1 0 ${fmtSvg(height - bl)}`,
    });
  }

  return (
    <svg
      className="lg-rim-svg"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={fullPath} />
        </clipPath>
        {hasBlur && (
          <filter
            id={blurId}
            filterUnits="userSpaceOnUse"
            x={-filterPad}
            y={-filterPad}
            width={width + filterPad * 2}
            height={height + filterPad * 2}
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur stdDeviation={blurStd} />
          </filter>
        )}
        {corners.map((corner) => (
          <linearGradient
            key={corner.gradId}
            id={corner.gradId}
            gradientUnits="userSpaceOnUse"
            x1={fmtSvg(corner.cx - corner.r * cosA)}
            y1={fmtSvg(corner.cy - corner.r * sinA)}
            x2={fmtSvg(corner.cx + corner.r * cosA)}
            y2={fmtSvg(corner.cy + corner.r * sinA)}
          >
            {stops.map((s, idx) => (
              <stop
                key={idx}
                offset={s.offset}
                stopColor={s.color}
                stopOpacity={s.opacity}
              />
            ))}
          </linearGradient>
        ))}
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g filter={hasBlur ? `url(#${blurId})` : undefined}>
          {edges.map((edge) => {
            const mag = Math.pow(Math.abs(edge.dot), falloff);
            const opacity =
              style === 'ambient' ? AMBIENT_RIM_INTENSITY * mag : mag;
            if (opacity <= 0.0005) return null;
            const stroke =
              style === 'ambient'
                ? edge.dot < 0
                  ? '#000000'
                  : '#ffffff'
                : rimColor;
            return (
              <path
                key={edge.key}
                d={edge.dAttr}
                fill="none"
                stroke={stroke}
                strokeOpacity={Number(opacity.toFixed(4))}
                strokeWidth={strokeWidth}
                strokeLinecap="butt"
                shapeRendering="geometricPrecision"
              />
            );
          })}
          {corners.map((corner) => (
            <path
              key={corner.key}
              d={corner.dAttr}
              fill="none"
              stroke={`url(#${corner.gradId})`}
              strokeWidth={strokeWidth}
              strokeLinecap="butt"
              shapeRendering="geometricPrecision"
            />
          ))}
        </g>
      </g>
    </svg>
  );
});

/**
 * Exact Kyant0 single-sided directional top-meniscus inner shadow:
 * `inset ${offsetX}px ${offsetY}px ${radius}px 0px rgba(0, 0, 0, ${alpha})`
 * (matching Kyant0 `offset = (0, radius)`, `Black @ 0.15`, NOT symmetric white/black).
 */
function buildInnerShadowCss(innerShadow: ResolvedInnerShadowConfig): string {
  if (!innerShadow.enabled || innerShadow.alpha <= 0) {
    return 'none';
  }
  const shadowColor = colorWithAlpha(innerShadow.color, innerShadow.alpha);
  return `inset ${innerShadow.offset.x}px ${innerShadow.offset.y}px ${innerShadow.radius}px 0px ${shadowColor}`;
}

function buildCssFallbackBackdropFilter(
  config: ResolvedLiquidGlassConfig,
  prefersReducedTransparency: boolean
): string {
  if (prefersReducedTransparency) {
    return 'none';
  }
  const parts: string[] = [];
  if (config.blur > 0) {
    parts.push(`blur(${config.blur}px)`);
  }
  if (Math.abs(config.saturation - 1) > 0.01) {
    parts.push(`saturate(${config.saturation.toFixed(2)})`);
  }
  if (Math.abs(config.brightness) > 0.01) {
    parts.push(`brightness(${Math.max(0, 1 + config.brightness).toFixed(2)})`);
  }
  if (Math.abs(config.contrast - 1) > 0.01) {
    parts.push(`contrast(${config.contrast.toFixed(2)})`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

// ============================================================================
// Core `<LiquidGlassSurface>` Component
// ============================================================================

/**
 * Core real-DOM Apple iOS 26 / Kyant0 Liquid Glass surface component.
 *
 * Uses live Chromium `backdrop-filter: url(#svg-filter)` with Snell's law
 * displacement maps, optional 3-channel RGB chromatic dispersion, purely vector
 * CSS Fresnel rim highlights, `mix-blend-mode: plus-lighter` interactive bloom,
 * spring squash & stretch, and graceful CSS fallback on Firefox/Safari.
 */
export const LiquidGlassSurface = forwardRef<HTMLElement, LiquidGlassSurfaceProps>(
  function LiquidGlassSurface(props, forwardedRef) {
    const {
      // LiquidGlassOptions
      preset,
      variant,
      theme = 'auto',
      shape,
      cornerRadius,
      refractionHeight,
      refractionAmount,
      profile,
      depthEffect,
      ior,
      backdropScale,
      chromaticAberration,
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

      // Surface-specific props
      as = 'div',
      initialSize,
      morphProgress = 0,
      rimOpacity,
      innerShadowOpacity,
      pointerEvents,
      children,

      // DOM attributes
      className,
      style,
      onPointerEnter,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onPointerLeave,
      ...restHtmlProps
    } = props;

    const internalRef = useRef<HTMLElement | null>(null);
    const setRefs = useCallback(
      (node: HTMLElement | null) => {
        internalRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          (forwardedRef as React.MutableRefObject<HTMLElement | null>).current = node;
        }
      },
      [forwardedRef]
    );

    const rawId = useId();
    const baseFilterId = useMemo(
      () => `lg-filter-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
      [rawId]
    );
    const filterRevRef = useRef(0);
    const prevFilterSpecRef = useRef<ReturnType<typeof buildSvgFilterSpec> | null>(null);

    const resolvedTheme = useResolvedTheme(theme);
    const capability = useBackdropSupport();

    const glassOptions: LiquidGlassOptions = {
      preset,
      variant,
      theme: resolvedTheme,
      shape,
      cornerRadius,
      refractionHeight,
      refractionAmount,
      profile,
      depthEffect,
      ior,
      backdropScale,
      chromaticAberration,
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

    const config = resolveLiquidGlassConfig(glassOptions);

    const hasBackdropZoom =
      Math.abs(config.backdropScale.x - 1) > 1e-3 ||
      Math.abs(config.backdropScale.y - 1) > 1e-3;
    const highBlurFastPath =
      config.blur >= HIGH_BLUR_SVG_BYPASS_PX && !hasBackdropZoom;

    const canUseSvgFilter =
      capability.supportsSvgBackdropFilter &&
      !config.disableSvgFilter &&
      !capability.prefersReducedTransparency &&
      !highBlurFastPath;

    const hasActiveHighlight =
      config.highlight.enabled &&
      config.highlight.style !== 'none' &&
      config.highlight.alpha > 0 &&
      config.highlight.width > 0;

    const elementSize = useElementSize(internalRef, {
      initialSize,
      quantizePx: 2,
      disabled: !canUseSvgFilter && !hasActiveHighlight,
    });

    const hasMeasuredSize = elementSize.width >= 2 && elementSize.height >= 2;
    const useSvgRim = hasActiveHighlight && hasMeasuredSize;

    // Cache-backed SVG filter spec (LRU deduplicated inside optics engine)
    const filterSpec = useMemo(() => {
      if (!canUseSvgFilter || !hasMeasuredSize) {
        return null;
      }
      return buildSvgFilterSpec(config, elementSize);
    }, [
      canUseSvgFilter,
      hasMeasuredSize,
      elementSize.width,
      elementSize.height,
      config.shape,
      config.cornerRadii[0],
      config.cornerRadii[1],
      config.cornerRadii[2],
      config.cornerRadii[3],
      config.refractionHeight,
      config.refractionAmount,
      config.profile,
      config.depthEffect,
      config.ior,
      config.backdropScale.x,
      config.backdropScale.y,
      config.chromaticAberration,
      config.blur,
      config.quality.preBlur,
      config.quality.mapSmoothRadius,
      config.quality.maxSlope,
      config.quality.mapScale,
      config.saturation,
      config.brightness,
      config.contrast,
    ]);

    if (filterSpec !== prevFilterSpecRef.current) {
      prevFilterSpecRef.current = filterSpec;
      filterRevRef.current += 1;
    }

    // Include revision suffix only when filterSpec changes so Chromium's
    // compositor immediately invalidates cached SkImageFilter on live edits.
    const filterId = `${baseFilterId}-${filterRevRef.current}`;
    const svgFilterActive = Boolean(canUseSvgFilter && filterSpec);

    const physicsHandlers = useLiquidGlassPhysics({
      elementRef: internalRef,
      interactive: config.interactive,
      interactiveHighlight: config.interactiveHighlight,
      morphProgress,
      reducedMotion: capability.prefersReducedMotion,
    });

    const handlePointerEnter: React.PointerEventHandler<HTMLElement> = (e) => {
      physicsHandlers.onPointerEnter(e);
      onPointerEnter?.(e as React.PointerEvent<HTMLDivElement>);
    };
    const handlePointerDown: React.PointerEventHandler<HTMLElement> = (e) => {
      physicsHandlers.onPointerDown(e);
      onPointerDown?.(e as React.PointerEvent<HTMLDivElement>);
    };
    const handlePointerMove: React.PointerEventHandler<HTMLElement> = (e) => {
      physicsHandlers.onPointerMove(e);
      onPointerMove?.(e as React.PointerEvent<HTMLDivElement>);
    };
    const handlePointerUp: React.PointerEventHandler<HTMLElement> = (e) => {
      physicsHandlers.onPointerUp(e);
      onPointerUp?.(e as React.PointerEvent<HTMLDivElement>);
    };
    const handlePointerCancel: React.PointerEventHandler<HTMLElement> = (e) => {
      physicsHandlers.onPointerCancel(e);
      onPointerCancel?.(e as React.PointerEvent<HTMLDivElement>);
    };
    const handlePointerLeave: React.PointerEventHandler<HTMLElement> = (e) => {
      physicsHandlers.onPointerLeave(e);
      onPointerLeave?.(e as React.PointerEvent<HTMLDivElement>);
    };

    const fallbackRimGradient = useMemo(
      () => (useSvgRim ? null : buildFallbackRimGradient(config.highlight, config.tint)),
      [
        useSvgRim,
        config.highlight.enabled,
        config.highlight.style,
        config.highlight.width,
        config.highlight.alpha,
        config.highlight.color,
        config.tint.enabled,
        config.tint.color,
      ]
    );

    const outerShadowCss = useMemo(
      () => buildOuterShadowCss(config.shadow),
      [
        config.shadow.enabled,
        config.shadow.radius,
        config.shadow.spread,
        config.shadow.offset.x,
        config.shadow.offset.y,
        config.shadow.color,
        config.shadow.alpha,
      ]
    );

    const innerShadowCss = useMemo(
      () => buildInnerShadowCss(config.innerShadow),
      [
        config.innerShadow.enabled,
        config.innerShadow.radius,
        config.innerShadow.offset.x,
        config.innerShadow.offset.y,
        config.innerShadow.color,
        config.innerShadow.alpha,
      ]
    );

    const cssFallbackBackdrop = useMemo(
      () => buildCssFallbackBackdropFilter(config, capability.prefersReducedTransparency),
      [
        config.blur,
        config.saturation,
        config.brightness,
        config.contrast,
        capability.prefersReducedTransparency,
      ]
    );

    const backdropFilterValue = svgFilterActive
      ? `url(#${filterId})`
      : cssFallbackBackdrop;

    const borderRadiusCss = toCssBorderRadius(config);
    const rimBlendMode = config.highlight.style === 'ambient' ? 'normal' : 'plus-lighter';

    const resolvedBloomRadius = hasMeasuredSize
      ? Math.max(24, 1.5 * Math.min(elementSize.width, elementSize.height))
      : config.interactiveHighlight.radius;

    const cssVars: Record<string, string | number | undefined> = {
      '--lg-radius': borderRadiusCss,
      '--lg-backdrop-filter': backdropFilterValue,
      '--lg-outer-shadow': outerShadowCss,
      '--lg-inner-shadow': innerShadowCss,
      '--lg-surface-color': config.surfaceColor,
      '--lg-tint-color': config.tint.enabled ? config.tint.color : 'transparent',
      '--lg-tint-opacity': config.tint.enabled ? config.tint.opacity : 0,
      '--lg-tint-hue-opacity':
        config.tint.enabled && config.tint.blendMode === 'normal'
          ? Number(Math.min(1, config.tint.opacity / 0.5).toFixed(4))
          : 0,
      '--lg-tint-blend': config.tint.blendMode,
      '--lg-rim-width': `${config.highlight.width}px`,
      '--lg-rim-base-opacity': config.highlight.alpha,
      '--lg-rim-alpha': config.highlight.alpha,
      '--lg-rim-blend': rimBlendMode,
      '--lg-rim-gradient': fallbackRimGradient ?? 'none',
      '--lg-bloom-color': config.interactiveHighlight.color,
      '--lg-bloom-radius': `${resolvedBloomRadius.toFixed(1)}px`,
      ...(rimOpacity !== undefined ? { '--lg-rim-alpha-mul': clamp01(rimOpacity) } : null),
      ...(innerShadowOpacity !== undefined
        ? { '--lg-inner-shadow-opacity': clamp01(innerShadowOpacity) }
        : null),
    };

    const mergedStyle: CSSProperties = {
      ...(cssVars as CSSProperties),
      ...(pointerEvents !== undefined ? { pointerEvents } : null),
      ...style,
    };

    const mergedClassName = className ? `lg-surface ${className}` : 'lg-surface';
    const Tag = as as React.ElementType;

    const needsPointerListeners =
      config.interactive.enabled ||
      config.interactiveHighlight.enabled ||
      Boolean(
        onPointerEnter ||
          onPointerDown ||
          onPointerMove ||
          onPointerUp ||
          onPointerCancel ||
          onPointerLeave
      );

    return (
      <Tag
        ref={setRefs}
        className={mergedClassName}
        style={mergedStyle}
        data-lg-variant={config.variant}
        data-lg-theme={config.theme}
        data-lg-shape={config.shape}
        data-lg-mode={svgFilterActive ? 'svg' : 'css-fallback'}
        data-lg-interactive={config.interactive.enabled ? 'true' : 'false'}
        data-lg-highlight={hasActiveHighlight ? 'true' : 'false'}
        data-lg-svg-rim={useSvgRim ? 'true' : 'false'}
        data-lg-highlight-style={config.highlight.style}
        onPointerEnter={needsPointerListeners ? handlePointerEnter : undefined}
        onPointerDown={needsPointerListeners ? handlePointerDown : undefined}
        onPointerMove={needsPointerListeners ? handlePointerMove : undefined}
        onPointerUp={needsPointerListeners ? handlePointerUp : undefined}
        onPointerCancel={needsPointerListeners ? handlePointerCancel : undefined}
        onPointerLeave={needsPointerListeners ? handlePointerLeave : undefined}
        {...restHtmlProps}
      >
        {svgFilterActive && (
          <LiquidGlassFilter filterId={filterId} spec={filterSpec} />
        )}

        <span aria-hidden="true" className="lg-surface-layer" />

        {config.tint.enabled && config.tint.blendMode === 'normal' && (
          <span aria-hidden="true" className="lg-tint-hue-layer" />
        )}
        {config.tint.enabled && (
          <span aria-hidden="true" className="lg-tint-layer" />
        )}
        {config.innerShadow.enabled && config.innerShadow.alpha > 0 && (
          <span aria-hidden="true" className="lg-inner-shadow-layer" />
        )}

        {children}

        {config.interactiveHighlight.enabled && (
          <span aria-hidden="true" className="lg-bloom-layer" />
        )}

        {useSvgRim && config.highlight.style !== 'none' && (
          <VectorRimHighlight
            idPrefix={baseFilterId}
            width={elementSize.width}
            height={elementSize.height}
            shape={config.shape}
            tl={config.cornerRadii[0]}
            tr={config.cornerRadii[1]}
            br={config.cornerRadii[2]}
            bl={config.cornerRadii[3]}
            highlightStyle={config.highlight.style}
            strokeWidthPx={config.highlight.width}
            blurRadius={config.highlight.blurRadius}
            color={config.highlight.color}
            angle={config.highlight.angle}
            falloff={config.highlight.falloff}
          />
        )}
      </Tag>
    );
  }
);
