import type { RefractionProfile } from '../types';

export interface ProfileSample {
  /** Normalized surface elevation h(u) in [0, 1]. */
  height: number;
  /**
   * Finite, soft-clamped surface derivative dh/du with respect to normalized
   * inward bevel distance u in [0, 1]. Positive for convex, negative for concave.
   */
  slope: number;
  /**
   * For direct-displacement profiles (`circle-map`), signed normalized
   * displacement magnitude in [-1, 1] along outward normal (negative = inward).
   * `null` for physical Snell's law height-derivative profiles.
   */
  directMagnitude: number | null;
}

const DEFAULT_MAX_SLOPE = 3.5;

/**
 * Perlin's C2-continuous smootherstep on u in [0, 1]:
 * w(u) = 6u^5 - 15u^4 + 10u^3, with w'(0) = w'(1) = w''(0) = w''(1) = 0.
 */
export function smootherstep(u: number): number {
  const x = clamp01(u);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * First derivative of smootherstep: w'(u) = 30 u^2 (1 - u)^2.
 */
export function smootherstepDerivative(u: number): number {
  const x = clamp01(u);
  const inv = 1 - x;
  return 30 * x * x * inv * inv;
}

/**
 * Smooth hyperbolic soft-clamp for profile derivatives:
 *   s = s_raw / sqrt(1 + (s_raw / maxSlope)^2)
 *
 * Eliminates the u = 0 infinite-slope singularity of circular and squircle
 * profiles so 8-bit displacement quantization spreads cleanly across the entire
 * bevel instead of compressing into a harsh 1-2px step.
 */
export function softClampSlope(
  rawSlope: number,
  maxSlope: number = DEFAULT_MAX_SLOPE
): number {
  const ceiling = Math.max(0.25, maxSlope);
  if (!Number.isFinite(rawSlope)) {
    if (Number.isNaN(rawSlope)) return 0;
    return rawSlope > 0 ? ceiling : -ceiling;
  }
  if (rawSlope === 0) return 0;
  const ratio = rawSlope / ceiling;
  return rawSlope / Math.sqrt(1 + ratio * ratio);
}

/**
 * Convex squircle height: h(u) = (1 - (1 - u)^4)^(1/4).
 * Flat C2-smooth transition into the interior plateau at u = 1.
 */
function convexSquircleHeightAndSlope(
  u: number,
  maxSlope: number
): { height: number; slope: number } {
  const t = 1 - u;
  const t2 = t * t;
  const t4 = t2 * t2;
  const inner = Math.max(0, 1 - t4);

  if (inner <= 1e-12) {
    return { height: 0, slope: maxSlope };
  }

  const height = Math.pow(inner, 0.25);
  // dh/du = t^3 / (1 - t^4)^(3/4)
  const rawSlope = (t2 * t) / Math.pow(inner, 0.75);
  return {
    height,
    slope: softClampSlope(rawSlope, maxSlope),
  };
}

/**
 * Convex spherical dome height: h(u) = sqrt(1 - (1 - u)^2).
 */
function convexDomeHeightAndSlope(
  u: number,
  maxSlope: number
): { height: number; slope: number } {
  const t = 1 - u;
  const inner = Math.max(0, 1 - t * t);

  if (inner <= 1e-12) {
    return { height: 0, slope: maxSlope };
  }

  const height = Math.sqrt(inner);
  // dh/du = t / sqrt(1 - t^2)
  const rawSlope = t / height;
  return {
    height,
    slope: softClampSlope(rawSlope, maxSlope),
  };
}

/**
 * Concave diverging bowl height: h(u) = 1 - sqrt(1 - (1 - u)^2).
 * Tall outer rim sloping downward toward center (negative slope).
 */
function concaveHeightAndSlope(
  u: number,
  maxSlope: number
): { height: number; slope: number } {
  const t = 1 - u;
  const inner = Math.max(0, 1 - t * t);

  if (inner <= 1e-12) {
    return { height: 1, slope: -maxSlope };
  }

  const root = Math.sqrt(inner);
  const height = 1 - root;
  // dh/du = -t / sqrt(1 - t^2)
  const rawSlope = -t / root;
  return {
    height,
    slope: softClampSlope(rawSlope, maxSlope),
  };
}

/**
 * Raised convex outer lip transitioning via smootherstep into a shallow concave
 * inner dip, leveling smoothly to 0 at u = 1.
 */
function lipHeightAndSlope(
  u: number,
  maxSlope: number
): { height: number; slope: number } {
  const sq = convexSquircleHeightAndSlope(u, maxSlope);
  const cc = concaveHeightAndSlope(u, maxSlope);
  const w = smootherstep(u);
  const dw = smootherstepDerivative(u);

  const height = (1 - w) * sq.height + w * cc.height;
  // Both sq.slope and cc.slope are already finite (never 0 * Infinity -> NaN).
  const blendedSlope =
    (1 - w) * sq.slope + w * cc.slope + dw * (cc.height - sq.height);

  return {
    height: clamp01(height),
    slope: softClampSlope(blendedSlope, maxSlope),
  };
}

/**
 * Kyant0 BackdropCatalog direct `circle-map` displacement magnitude:
 *   m(u) = 1 - sqrt(1 - (1 - u)^2)
 * Maps u = 0 (edge) -> -1 (max inward pull) and u = 1 (interior) -> 0.
 */
function circleMapSample(u: number, maxSlope: number): ProfileSample {
  const t = 1 - u;
  const inner = Math.max(0, 1 - t * t);
  const root = Math.sqrt(inner);
  const magnitude = 1 - root;
  const dome = convexDomeHeightAndSlope(u, maxSlope);

  return {
    height: dome.height,
    slope: dome.slope,
    directMagnitude: -magnitude,
  };
}

/**
 * Evaluates surface height and finite-clamped slope for any supported
 * `RefractionProfile` at normalized inward bevel distance `u` (clamped to `[0, 1]`).
 *
 * Passing `u <= 0` returns the continuous boundary sample (`u = 0`) so
 * displacement extends smoothly beyond the element perimeter for anti-aliased
 * CSS `border-radius` clipping.
 */
export function evaluateRefractionProfile(
  profile: RefractionProfile,
  uInput: number,
  maxSlope: number = DEFAULT_MAX_SLOPE
): ProfileSample {
  const u = clamp01(uInput);

  switch (profile) {
    case 'convex-squircle': {
      const { height, slope } = convexSquircleHeightAndSlope(u, maxSlope);
      return { height, slope, directMagnitude: null };
    }
    case 'convex-dome': {
      const { height, slope } = convexDomeHeightAndSlope(u, maxSlope);
      return { height, slope, directMagnitude: null };
    }
    case 'concave': {
      const { height, slope } = concaveHeightAndSlope(u, maxSlope);
      return { height, slope, directMagnitude: null };
    }
    case 'lip': {
      const { height, slope } = lipHeightAndSlope(u, maxSlope);
      return { height, slope, directMagnitude: null };
    }
    case 'circle-map':
      return circleMapSample(u, maxSlope);
  }
}

/**
 * Kyant0 exact `depthEffect` normal blend (`Shaders.kt` L85-86):
 *   grad = normalize(baseGrad + depthEffect * normalize(centeredCoord))
 *
 * Applied ONLY inside the bevel (`-sd < refractionHeight`). The interior has
 * zero displacement, eliminating interior warping and interior chromatic fringing.
 */
export function blendDepthEffectNormal(
  baseGx: number,
  baseGy: number,
  px: number,
  py: number,
  depthEffect: number
): { gx: number; gy: number } {
  if (depthEffect <= 1e-6) {
    return { gx: baseGx, gy: baseGy };
  }

  const rLen = Math.hypot(px, py);
  if (rLen < 1e-6) {
    return { gx: baseGx, gy: baseGy };
  }

  const rx = px / rLen;
  const ry = py / rLen;
  const bx = baseGx + depthEffect * rx;
  const by = baseGy + depthEffect * ry;
  const bLen = Math.hypot(bx, by);
  if (bLen < 1e-6) {
    return { gx: baseGx, gy: baseGy };
  }

  return {
    gx: bx / bLen,
    gy: by / bLen,
  };
}

/**
 * @deprecated Kept for backwards compatibility only. In v2 (Kyant0 exact optics),
 * `depthEffect` acts exclusively inside the bevel via `blendDepthEffectNormal`,
 * producing strictly zero interior displacement.
 */
export function evaluateDepthEffectOffset(
  _px: number,
  _py: number,
  _halfWidth: number,
  _halfHeight: number,
  _depthEffect: number,
  _refractionAmount: number,
  _ior: number
): { dx: number; dy: number } {
  return { dx: 0, dy: 0 };
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}
