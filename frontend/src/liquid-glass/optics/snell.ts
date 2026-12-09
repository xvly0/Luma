import type { RefractionProfile } from '../types';
import { evaluateRefractionProfile } from './profiles';

export interface SnellRefractionSample {
  /** Incident angle theta_1 in radians between normal ray and surface normal. */
  incidentAngleRad: number;
  /** Refracted angle theta_2 in radians inside the glass medium. */
  refractedAngleRad: number;
  /** Angular deflection delta = theta_1 - theta_2 in radians. */
  deflectionRad: number;
  /**
   * Signed unnormalized lateral displacement along the outward SDF normal:
   * - Negative = bends inward (convex magnifying lens)
   * - Positive = bends outward (concave diverging bowl)
   */
  rawDisplacement: number;
}

export interface ProfileRefractionLUT {
  /** Pre-sampled signed normalized shifts in [-1, 1] over u in [0, 1]. */
  readonly samples: Float32Array;
  /** Peak absolute raw displacement before normalization. */
  readonly peakRawDisplacement: number;
  /** Number of segments (samples.length - 1). */
  readonly segments: number;
}

/**
 * Constant unit slab thickness for Snell's law refraction.
 * Using constant `thickness = 1.0` (`tan(delta(slope))`) rather than `height + 0.5`
 * guarantees strictly monotonic displacement from `u = 0` to `u = 1` for
 * `convex-squircle` and `convex-dome`, eliminating the v1 double-fold caustic ridge.
 */
const UNIT_SLAB_THICKNESS = 1.0;
const DEFAULT_IOR = 1.5;

/**
 * Smooth IOR multiplier for direct `circle-map` refraction:
 * - `ior <= 1.0` -> `0.0` (no bending)
 * - `ior === 1.5` (crown glass default) -> exact `1.0`
 * - scales gently up to `2.0` for high-index Playground adjustments.
 */
export function computeCircleMapIorScale(ior: number = DEFAULT_IOR): number {
  if (!Number.isFinite(ior) || ior <= 1.0 + 1e-6) {
    return 0;
  }
  return Math.min(2.0, (ior - 1.0) / 0.5);
}

/**
 * Exact Snell's law refraction for a perpendicular camera ray entering a glass
 * medium of index `ior` (default 1.5 for crown glass) across a surface with
 * finite inward bevel slope `slope = dh/du` and constant unit slab thickness.
 *
 * Physics:
 *   n1 * sin(theta1) = n2 * sin(theta2), with n1 = 1.0, n2 = ior
 *   sin(theta1) = |s| / sqrt(1 + s^2)
 *   sin(theta2) = sin(theta1) / ior
 *   delta = theta1 - theta2
 *   lateralShift = -sign(s) * thickness * tan(delta)  (thickness = 1.0)
 */
export function computeSnellDisplacement(
  _height: number,
  slope: number,
  ior: number = DEFAULT_IOR,
  slabThickness: number = UNIT_SLAB_THICKNESS
): SnellRefractionSample {
  if (ior <= 1.0 + 1e-6 || Math.abs(slope) < 1e-8) {
    return {
      incidentAngleRad: 0,
      refractedAngleRad: 0,
      deflectionRad: 0,
      rawDisplacement: 0,
    };
  }

  const absSlope = Math.abs(slope);
  const sinTheta1 = absSlope / Math.sqrt(1 + absSlope * absSlope);
  const sinTheta2 = Math.min(0.999999, sinTheta1 / ior);

  const theta1 = Math.asin(Math.min(0.999999, sinTheta1));
  const theta2 = Math.asin(sinTheta2);
  const delta = theta1 - theta2;

  const thickness = Math.max(0, slabThickness);
  const magnitude = thickness * Math.tan(delta);
  const sign = slope > 0 ? -1 : 1;

  return {
    incidentAngleRad: theta1,
    refractedAngleRad: theta2,
    deflectionRad: delta,
    rawDisplacement: sign * magnitude,
  };
}

/**
 * Computes signed raw bevel displacement for any `RefractionProfile` at `u in [0, 1]`.
 */
export function evaluateBevelRefractionRaw(
  profile: RefractionProfile,
  u: number,
  ior: number = DEFAULT_IOR,
  maxSlope: number = 3.5
): number {
  if (ior <= 1.0 + 1e-6) {
    return 0;
  }

  const sample = evaluateRefractionProfile(profile, u, maxSlope);
  if (sample.directMagnitude !== null) {
    return sample.directMagnitude * computeCircleMapIorScale(ior);
  }

  return computeSnellDisplacement(sample.height, sample.slope, ior).rawDisplacement;
}

/**
 * Builds a fast 1D normalized lookup table over `u in [0, 1]` for a given
 * profile, IOR, and slope clamp. Normalizing by peak magnitude guarantees that
 * `refractionAmount` directly controls the exact peak pixel shift on the bevel
 * while preserving the exact relative Snell curve shape across all 8-bit levels.
 */
export function buildProfileRefractionLUT(
  profile: RefractionProfile,
  ior: number = DEFAULT_IOR,
  maxSlope: number = 3.5,
  segments: number = 128
): ProfileRefractionLUT {
  const count = Math.max(16, Math.round(segments));
  const samples = new Float32Array(count + 1);

  if (ior <= 1.0 + 1e-6) {
    return {
      samples,
      peakRawDisplacement: 0,
      segments: count,
    };
  }

  let peak = 0;
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    const raw = evaluateBevelRefractionRaw(profile, u, ior, maxSlope);
    samples[i] = raw;
    const absRaw = Math.abs(raw);
    if (absRaw > peak) {
      peak = absRaw;
    }
  }

  if (peak > 1e-8) {
    const invPeak = 1 / peak;
    for (let i = 0; i <= count; i++) {
      samples[i] *= invPeak;
    }
  }

  return {
    samples,
    peakRawDisplacement: peak,
    segments: count,
  };
}

/**
 * Linearly interpolates a precomputed `ProfileRefractionLUT` at `u in [0, 1]`.
 * Clamps `u <= 0` to `samples[0]` so displacement stays continuous outside borders.
 */
export function sampleRefractionLUT(lut: ProfileRefractionLUT, u: number): number {
  if (u <= 0) return lut.samples[0];
  if (u >= 1) return lut.samples[lut.segments];

  const scaled = u * lut.segments;
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const a = lut.samples[idx];
  const b = lut.samples[idx + 1];
  return a + (b - a) * frac;
}
