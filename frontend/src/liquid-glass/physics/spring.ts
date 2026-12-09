/**
 * Analytical damped harmonic oscillator spring solver & velocity-driven
 * liquid squash-and-stretch helpers.
 *
 * Pure TypeScript, zero external dependencies, closed-form ODE integration
 * for unconditional stability across variable frame rates.
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface SpringConfig {
  /** Damping ratio (zeta): < 1 underdamped/bouncy, 1 critically damped, > 1 overdamped. */
  dampingRatio: number;
  /** Spring stiffness (omega0^2). Higher values respond faster. */
  stiffness: number;
  /** Rest tolerance for value and scaled velocity. Defaults to 0.001. */
  visibilityThreshold?: number;
}

export type SpringPresetName =
  | 'snappy'
  | 'bouncy'
  | 'smooth'
  | 'liquidBubble'
  | 'gentle'
  | 'stiff';

export const SPRING_PRESETS: Readonly<Record<SpringPresetName, Readonly<SpringConfig>>> = {
  snappy: {
    dampingRatio: 0.85,
    stiffness: 520,
    visibilityThreshold: 0.001,
  },
  bouncy: {
    dampingRatio: 0.55,
    stiffness: 320,
    visibilityThreshold: 0.001,
  },
  smooth: {
    dampingRatio: 1.0,
    stiffness: 260,
    visibilityThreshold: 0.001,
  },
  liquidBubble: {
    dampingRatio: 0.62,
    stiffness: 380,
    visibilityThreshold: 0.001,
  },
  gentle: {
    dampingRatio: 0.9,
    stiffness: 180,
    visibilityThreshold: 0.001,
  },
  stiff: {
    dampingRatio: 1.0,
    stiffness: 1000,
    visibilityThreshold: 0.001,
  },
} as const;

const MAX_DT_SECONDS = 0.064;
const CRITICAL_DAMPING_EPSILON = 1e-4;

/**
 * Closed-form 1D damped harmonic oscillator spring solver.
 */
export class SpringSolver {
  private dampingRatio: number;
  private stiffness: number;
  private threshold: number;

  private current: number;
  private currentVel: number;
  private target: number;

  constructor(
    initialValue: number = 0,
    config: SpringConfig = SPRING_PRESETS.smooth
  ) {
    this.current = initialValue;
    this.target = initialValue;
    this.currentVel = 0;
    this.dampingRatio = Math.max(0.01, config.dampingRatio);
    this.stiffness = Math.max(1, config.stiffness);
    this.threshold = Math.max(1e-6, config.visibilityThreshold ?? 0.001);
  }

  setConfig(config: Partial<SpringConfig>): void {
    if (config.dampingRatio !== undefined) {
      this.dampingRatio = Math.max(0.01, config.dampingRatio);
    }
    if (config.stiffness !== undefined) {
      this.stiffness = Math.max(1, config.stiffness);
    }
    if (config.visibilityThreshold !== undefined) {
      this.threshold = Math.max(1e-6, config.visibilityThreshold);
    }
  }

  setTarget(target: number): void {
    this.target = target;
  }

  snapTo(value: number): void {
    this.current = value;
    this.target = value;
    this.currentVel = 0;
  }

  setVelocity(velocity: number): void {
    this.currentVel = velocity;
  }

  impulse(deltaVelocity: number): void {
    this.currentVel += deltaVelocity;
  }

  get value(): number {
    return this.current;
  }

  get targetValue(): number {
    return this.target;
  }

  get velocity(): number {
    return this.currentVel;
  }

  get currentVelocity(): number {
    return this.currentVel;
  }

  isAtRest(): boolean {
    return (
      Math.abs(this.current - this.target) <= this.threshold &&
      Math.abs(this.currentVel) <= this.threshold * 5
    );
  }

  /**
   * Advances the spring by `dt` seconds and returns the updated value.
   */
  update(dt: number): number {
    if (dt <= 0) {
      return this.current;
    }

    if (this.isAtRest()) {
      this.current = this.target;
      this.currentVel = 0;
      return this.current;
    }

    const clampedDt = Math.min(dt, MAX_DT_SECONDS);
    const x0 = this.current - this.target;
    const v0 = this.currentVel;
    const zeta = this.dampingRatio;
    const omega0 = Math.sqrt(this.stiffness);

    let x: number;
    let v: number;

    if (zeta < 1.0 - CRITICAL_DAMPING_EPSILON) {
      // Underdamped oscillator
      const omegaD = omega0 * Math.sqrt(1.0 - zeta * zeta);
      const decay = Math.exp(-zeta * omega0 * clampedDt);
      const c1 = x0;
      const c2 = (v0 + zeta * omega0 * x0) / omegaD;

      const cosWd = Math.cos(omegaD * clampedDt);
      const sinWd = Math.sin(omegaD * clampedDt);

      x = decay * (c1 * cosWd + c2 * sinWd);
      v =
        -zeta * omega0 * x +
        decay * (-c1 * omegaD * sinWd + c2 * omegaD * cosWd);
    } else if (Math.abs(zeta - 1.0) <= CRITICAL_DAMPING_EPSILON) {
      // Critically damped oscillator
      const decay = Math.exp(-omega0 * clampedDt);
      const c1 = x0;
      const c2 = v0 + omega0 * x0;

      x = (c1 + c2 * clampedDt) * decay;
      v = (c2 - omega0 * (c1 + c2 * clampedDt)) * decay;
    } else {
      // Overdamped oscillator
      const gamma = omega0 * Math.sqrt(zeta * zeta - 1.0);
      const r1 = -zeta * omega0 + gamma;
      const r2 = -zeta * omega0 - gamma;

      const c2 = (v0 - r1 * x0) / (r2 - r1);
      const c1 = x0 - c2;

      const e1 = Math.exp(r1 * clampedDt);
      const e2 = Math.exp(r2 * clampedDt);

      x = c1 * e1 + c2 * e2;
      v = c1 * r1 * e1 + c2 * r2 * e2;
    }

    this.current = this.target + x;
    this.currentVel = v;

    if (this.isAtRest()) {
      this.current = this.target;
      this.currentVel = 0;
    }

    return this.current;
  }
}

/** Alias kept for compatibility with Compose-style naming. */
export const SpringSimulation = SpringSolver;

/**
 * Paired 2D analytical spring solver for pointer / droplet coordinates.
 */
export class Spring2D {
  public readonly x: SpringSolver;
  public readonly y: SpringSolver;

  constructor(
    initialX: number = 0,
    initialY: number = 0,
    config: SpringConfig = SPRING_PRESETS.smooth
  ) {
    this.x = new SpringSolver(initialX, config);
    this.y = new SpringSolver(initialY, config);
  }

  setTarget(x: number, y: number): void {
    this.x.setTarget(x);
    this.y.setTarget(y);
  }

  snapTo(x: number, y: number): void {
    this.x.snapTo(x);
    this.y.snapTo(y);
  }

  update(dt: number): Point2D {
    return {
      x: this.x.update(dt),
      y: this.y.update(dt),
    };
  }

  get value(): Point2D {
    return { x: this.x.value, y: this.y.value };
  }

  get velocity(): Point2D {
    return { x: this.x.velocity, y: this.y.velocity };
  }

  isAtRest(): boolean {
    return this.x.isAtRest() && this.y.isAtRest();
  }
}

export interface VelocityScaleOptions {
  /** Maximum stretch ratio along motion axis (e.g. 0.18 -> up to 1.18x). */
  maxStretch?: number;
  /** Sensitivity mapping velocity magnitude to stretch via tanh. */
  sensitivity?: number;
  /** Perpendicular squash coupling factor (0 = none, 1 = volume-preserving). */
  volumePreservation?: number;
  /** Optional base scale multiplier applied to both axes. */
  baseScale?: number;
  /** Maximum subtle shear/skew angle in degrees for diagonal motion. */
  maxSkewDeg?: number;
}

export interface VelocityScaleResult {
  scaleX: number;
  scaleY: number;
  skewXDeg: number;
  skewYDeg: number;
  speed: number;
  stretchAmount: number;
}

/**
 * Computes fluid droplet squash & stretch from a 2D velocity vector.
 * Uses smooth `tanh` saturation so fast gestures feel elastic and never invert.
 */
export function computeVelocityScale(
  velocityX: number,
  velocityY: number = 0,
  options: VelocityScaleOptions = {}
): VelocityScaleResult {
  const maxStretch = options.maxStretch ?? 0.18;
  const sensitivity = options.sensitivity ?? 0.00055;
  const volumePreservation = options.volumePreservation ?? 0.72;
  const baseScale = options.baseScale ?? 1.0;
  const maxSkewDeg = options.maxSkewDeg ?? 4.0;

  const speed = Math.hypot(velocityX, velocityY);
  if (speed < 1e-5) {
    return {
      scaleX: baseScale,
      scaleY: baseScale,
      skewXDeg: 0,
      skewYDeg: 0,
      speed: 0,
      stretchAmount: 0,
    };
  }

  const stretch = maxStretch * Math.tanh(speed * sensitivity);
  const absCos = Math.abs(velocityX) / speed;
  const absSin = Math.abs(velocityY) / speed;

  // Directional weights: horizontal motion stretches X & squashes Y, and vice versa.
  const cos2 = absCos * absCos;
  const sin2 = absSin * absSin;

  const stretchAlongX = 1.0 + stretch * cos2;
  const squashFromY = 1.0 / (1.0 + stretch * sin2 * volumePreservation);

  const stretchAlongY = 1.0 + stretch * sin2;
  const squashFromX = 1.0 / (1.0 + stretch * cos2 * volumePreservation);

  const scaleX = baseScale * stretchAlongX * squashFromY;
  const scaleY = baseScale * stretchAlongY * squashFromX;

  // Subtle signed shear when moving diagonally
  const dirX = velocityX / speed;
  const dirY = velocityY / speed;
  const diagFactor = dirX * dirY * Math.tanh(speed * sensitivity);
  const skewXDeg = diagFactor * maxSkewDeg;
  const skewYDeg = diagFactor * maxSkewDeg * 0.5;

  return {
    scaleX,
    scaleY,
    skewXDeg,
    skewYDeg,
    speed,
    stretchAmount: stretch,
  };
}

/**
 * Smooth hyperbolic-tangent rubber-band mapping matching iOS/Liquid Glass overscroll.
 * As `offset` grows, output asymptotically approaches `±maxOvershoot`.
 */
export function rubberBand(
  offset: number,
  maxOvershoot: number,
  resistance: number = 0.55
): number {
  if (maxOvershoot <= 0 || offset === 0) {
    return 0;
  }
  return maxOvershoot * Math.tanh((resistance * offset) / maxOvershoot);
}
