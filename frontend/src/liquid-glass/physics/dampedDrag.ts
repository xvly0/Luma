import {
  SPRING_PRESETS,
  SpringSolver,
  computeVelocityScale,
  rubberBand,
  type Point2D,
  type SpringConfig,
} from './spring';

export interface DampedDragOptions {
  /** Initial value inside `valueRange`. Defaults to `0`. */
  initialValue?: number;
  /** Clamp bounds `[min, max]`. Defaults to `[0, 1]`. */
  valueRange?: [number, number];
  /** Rest tolerance for value spring. Defaults to `0.001`. */
  visibilityThreshold?: number;
  /** Resting scale of the draggable glass thumb/bubble. Defaults to `1.0`. */
  initialScale?: number;
  /** Inflated scale while pressed/scrubbing. Defaults to `1.18`. */
  pressedScale?: number;
  /**
   * Maximum rubber-band overshoot while dragging past bounds, expressed as a
   * fraction of the range span (e.g. `0.08` = 8% overscroll). Defaults to `0.08`.
   */
  rubberBandOvershoot?: number;
  /** Optional discrete snap points (e.g. tab indices `[0, 1, 2, 3]` or `[0, 1]`). */
  snapPoints?: number[];
  /**
   * Velocity projection time (in seconds) on release for flick momentum.
   * Defaults to `0.09`. Set `0` to disable momentum.
   */
  momentumFactor?: number;
  /**
   * Strength of velocity-driven squash & stretch deformation while scrubbing.
   * Defaults to `0.16`.
   */
  velocitySquashStrength?: number;
  /** Primary drag axis for directional squash & stretch. Defaults to `'horizontal'`. */
  axis?: 'horizontal' | 'vertical';
  /** Optional custom spring configs. */
  valueSpring?: Partial<SpringConfig>;
  pressProgressSpring?: Partial<SpringConfig>;
  scaleXSpring?: Partial<SpringConfig>;
  scaleYSpring?: Partial<SpringConfig>;
  /** Callbacks. */
  onValueChange?: (value: number) => void;
  onDragStarted?: (pos: Point2D) => void;
  onDragStopped?: (finalValue: number) => void;
}

export interface DampedDragState {
  value: number;
  targetValue: number;
  /** Normalized progress `0..1` (may briefly exceed `0..1` during rubber-band overshoot). */
  progress: number;
  /** Clamped normalized progress `0..1`. */
  clampedProgress: number;
  pressProgress: number;
  scaleX: number;
  scaleY: number;
  /** Smoothed normalized velocity (range-spans per second). */
  velocity: number;
  isPressed: boolean;
  /** Signed overshoot outside `[min, max]`, `0` when inside bounds. */
  overshoot: number;
}

/**
 * Spring-damped drag & scrub controller for interactive Liquid Glass controls:
 * bottom-tab sliding bubble, toggle switch thumb, slider thumb, and draggable pills.
 *
 * Features:
 * - Analytical spring interpolation for value, velocity, press progress, and scaleX/Y
 * - Rubber-band boundary resistance while dragging beyond `[min, max]`
 * - Velocity-driven liquid squash & stretch deformation
 * - Release momentum projection + optional discrete snap points
 */
export class DampedDragController {
  private valueRange: [number, number];
  private initialScale: number;
  private pressedScale: number;
  private rubberBandOvershoot: number;
  private snapPoints: number[] | null;
  private momentumFactor: number;
  private velocitySquashStrength: number;
  private axis: 'horizontal' | 'vertical';

  private valueSpring: SpringSolver;
  private velocitySpring: SpringSolver;
  private pressProgressSpring: SpringSolver;
  private scaleXSpring: SpringSolver;
  private scaleYSpring: SpringSolver;
  private pressStiffness: number;
  private scaleXStiffness: number;
  private scaleYStiffness: number;

  private lastPos: Point2D = { x: 0, y: 0 };
  private lastPosTime: number = 0;
  private rawUnclampedTarget: number;
  private rawVelocity: number = 0;
  private isPressed: boolean = false;
  private pendingRelease: boolean = false;

  public onValueChange?: (value: number) => void;
  public onDragStarted?: (pos: Point2D) => void;
  public onDragStopped?: (finalValue: number) => void;

  constructor(options: DampedDragOptions = {}) {
    this.valueRange = options.valueRange ? [...options.valueRange] : [0, 1];
    const [min, max] = this.valueRange;
    const initialValue = clamp(options.initialValue ?? min, min, max);
    const threshold = options.visibilityThreshold ?? 0.001;

    this.initialScale = options.initialScale ?? 1.0;
    this.pressedScale = options.pressedScale ?? 1.18;
    this.rubberBandOvershoot = Math.max(0, options.rubberBandOvershoot ?? 0.08);
    this.snapPoints =
      options.snapPoints && options.snapPoints.length > 0
        ? [...options.snapPoints].sort((a, b) => a - b)
        : null;
    this.momentumFactor = Math.max(0, options.momentumFactor ?? 0.09);
    this.velocitySquashStrength = Math.max(0, options.velocitySquashStrength ?? 0.16);
    this.axis = options.axis ?? 'horizontal';

    this.rawUnclampedTarget = initialValue;

    this.onValueChange = options.onValueChange;
    this.onDragStarted = options.onDragStarted;
    this.onDragStopped = options.onDragStopped;

    this.valueSpring = new SpringSolver(initialValue, {
      dampingRatio: 1.0,
      stiffness: 1000,
      visibilityThreshold: threshold,
      ...options.valueSpring,
    });

    this.velocitySpring = new SpringSolver(0, {
      dampingRatio: 1.0,
      stiffness: 320,
      visibilityThreshold: threshold * 10,
    });

    this.pressStiffness = options.pressProgressSpring?.stiffness ?? 450;
    this.scaleXStiffness = options.scaleXSpring?.stiffness ?? 450;
    this.scaleYStiffness = options.scaleYSpring?.stiffness ?? 450;

    this.pressProgressSpring = new SpringSolver(0, {
      dampingRatio: 1.0,
      stiffness: this.pressStiffness,
      visibilityThreshold: 0.0002,
      ...options.pressProgressSpring,
    });

    this.scaleXSpring = new SpringSolver(this.initialScale, {
      dampingRatio: 1.0,
      stiffness: this.scaleXStiffness,
      visibilityThreshold: 0.0002,
      ...options.scaleXSpring,
    });

    this.scaleYSpring = new SpringSolver(this.initialScale, {
      dampingRatio: 1.0,
      stiffness: this.scaleYStiffness,
      visibilityThreshold: 0.0002,
      ...options.scaleYSpring,
    });
  }

  get value(): number {
    return this.valueSpring.value;
  }

  get targetValue(): number {
    return this.valueSpring.targetValue;
  }

  get progress(): number {
    const [min, max] = this.valueRange;
    if (max <= min) return 0;
    return (this.valueSpring.value - min) / (max - min);
  }

  get clampedProgress(): number {
    return clamp(this.progress, 0, 1);
  }

  get pressProgress(): number {
    return this.pressProgressSpring.value;
  }

  get scaleX(): number {
    return this.scaleXSpring.value;
  }

  get scaleY(): number {
    return this.scaleYSpring.value;
  }

  get velocity(): number {
    return this.velocitySpring.value;
  }

  get pressing(): boolean {
    return this.isPressed;
  }

  get overshoot(): number {
    const [min, max] = this.valueRange;
    const v = this.valueSpring.value;
    if (v < min) return v - min;
    if (v > max) return v - max;
    return 0;
  }

  setValueRange(range: [number, number]): void {
    this.valueRange = [range[0], range[1]];
    const clamped = clamp(this.valueSpring.targetValue, range[0], range[1]);
    this.rawUnclampedTarget = clamped;
    this.valueSpring.setTarget(clamped);
  }

  setSnapPoints(points: number[] | null): void {
    this.snapPoints =
      points && points.length > 0 ? [...points].sort((a, b) => a - b) : null;
  }

  press(pos?: Point2D): void {
    const [min, max] = this.valueRange;
    this.isPressed = true;
    this.pendingRelease = false;
    this.rawUnclampedTarget = clamp(this.valueSpring.targetValue, min, max);
    this.rawVelocity = 0;
    this.velocitySpring.setTarget(0);

    if (pos) {
      this.lastPos = { x: pos.x, y: pos.y };
      this.lastPosTime = nowMs();
      this.onDragStarted?.(pos);
    }

    this.pressProgressSpring.setTarget(1.0);
    this.scaleXSpring.setTarget(this.pressedScale);
    this.scaleYSpring.setTarget(this.pressedScale);
  }

  /**
   * Updates drag state from pointer screen/client coordinates along a track of `trackLength` pixels.
   */
  updateDragPosition(
    pos: Point2D,
    trackLength: number,
    isHorizontal: boolean = this.axis === 'horizontal'
  ): void {
    if (trackLength <= 0) return;

    const now = nowMs();
    const dt = (now - this.lastPosTime) / 1000;
    const delta = isHorizontal ? pos.x - this.lastPos.x : pos.y - this.lastPos.y;

    this.lastPos = { x: pos.x, y: pos.y };
    this.lastPosTime = now;

    const [min, max] = this.valueRange;
    const rangeSpan = max - min;
    const prevClampedValue = clamp(this.rawUnclampedTarget, min, max);
    const valueDelta = rangeSpan > 0 ? (delta / trackLength) * rangeSpan : 0;

    if (this.rubberBandOvershoot <= 0) {
      this.rawUnclampedTarget = clamp(this.rawUnclampedTarget + valueDelta, min, max);
    } else {
      this.rawUnclampedTarget += valueDelta;
    }

    const dampedTarget = this.applyRubberBand(this.rawUnclampedTarget);
    this.valueSpring.setTarget(dampedTarget);

    // Emit clamped logical value to listeners during drag
    const clampedValue = clamp(dampedTarget, min, max);
    const effectiveDelta = clampedValue - prevClampedValue;

    // Compute velocity strictly from EFFECTIVE clamped movement so dragging further
    // past min/max boundaries injects 0 velocity and causes zero wobble.
    if (dt > 0.001) {
      if (Math.abs(effectiveDelta) < 1e-6 || rangeSpan <= 0) {
        this.rawVelocity = 0;
        this.velocitySpring.setTarget(0);
      } else {
        const instantVelocity = effectiveDelta / (rangeSpan * dt);
        // Light EMA to keep pointer jitter from causing high-frequency scale jitter
        this.rawVelocity = this.rawVelocity * 0.35 + instantVelocity * 0.65;
        this.velocitySpring.setTarget(this.rawVelocity);
      }
    }

    this.onValueChange?.(clampedValue);
  }

  /**
   * Sets target directly from a normalized `[0, 1]` track position (e.g. clicking on a track).
   */
  setFromNormalized(normalized: number): void {
    const [min, max] = this.valueRange;
    const target = min + clamp(normalized, 0, 1) * (max - min);
    this.updateValue(target);
  }

  /**
   * Smoothly animates value to `target` (clamped to `valueRange`).
   */
  updateValue(target: number): void {
    const [min, max] = this.valueRange;
    const clamped = clamp(target, min, max);
    this.rawUnclampedTarget = clamped;
    this.valueSpring.setTarget(clamped);
    this.onValueChange?.(clamped);
  }

  /**
   * Immediately teleports value and resets velocity without spring animation.
   */
  snapToValue(target: number): void {
    const [min, max] = this.valueRange;
    const clamped = clamp(target, min, max);
    this.rawUnclampedTarget = clamped;
    this.rawVelocity = 0;
    this.valueSpring.snapTo(clamped);
    this.velocitySpring.snapTo(0);
  }

  /**
   * Convenience for programmatic tap/click transitions: inflates briefly while gliding to `target`.
   */
  animateToValue(target: number): void {
    this.press();
    this.updateValue(target);
    this.release();
  }

  /**
   * Releases the drag, applying momentum projection, boundary clamp, and optional snap points.
   */
  release(): void {
    this.isPressed = false;
    const [min, max] = this.valueRange;
    const rangeSpan = max - min;

    // Project flick momentum in value space
    const projected =
      this.rawUnclampedTarget +
      this.velocitySpring.value * this.momentumFactor * rangeSpan;
    let resolvedTarget = clamp(projected, min, max);

    if (this.snapPoints && this.snapPoints.length > 0) {
      resolvedTarget = findNearestSnapPoint(resolvedTarget, this.snapPoints);
    }

    this.rawUnclampedTarget = resolvedTarget;
    this.valueSpring.setTarget(resolvedTarget);
    this.onValueChange?.(resolvedTarget);

    const threshold = Math.max(0.001, rangeSpan * 0.025);
    if (Math.abs(this.valueSpring.value - resolvedTarget) > threshold) {
      this.pendingRelease = true;
    } else {
      this.finishRelease();
    }
  }

  private clampClosingSpringVelocity(
    spring: SpringSolver,
    target: number,
    stiffness: number
  ): void {
    const dx = spring.value - target;
    if (dx <= 0) {
      spring.setVelocity(0);
      return;
    }
    const omega = Math.sqrt(Math.max(1, stiffness));
    const minVel = -omega * dx * 0.85;
    if (spring.velocity > 0) {
      spring.setVelocity(0);
    } else if (spring.velocity < minVel) {
      spring.setVelocity(minVel);
    }
  }

  private finishRelease(): void {
    this.pendingRelease = false;
    this.rawVelocity = 0;
    this.pressProgressSpring.setTarget(0.0);
    this.scaleXSpring.setTarget(this.initialScale);
    this.scaleYSpring.setTarget(this.initialScale);
    this.velocitySpring.setTarget(0.0);
    // Guarantee strictly monotonic closing with zero reversals or undershoot even
    // when releasing directly from a fast directional drag/flick.
    this.clampClosingSpringVelocity(this.pressProgressSpring, 0.0, this.pressStiffness);
    this.clampClosingSpringVelocity(this.scaleXSpring, this.initialScale, this.scaleXStiffness);
    this.clampClosingSpringVelocity(this.scaleYSpring, this.initialScale, this.scaleYStiffness);
    this.onDragStopped?.(this.valueSpring.targetValue);
  }

  private applyRubberBand(unclamped: number): number {
    const [min, max] = this.valueRange;
    const span = max - min;
    const maxOvershoot = span * this.rubberBandOvershoot;

    if (unclamped < min) {
      return min - rubberBand(min - unclamped, maxOvershoot, 0.55);
    }
    if (unclamped > max) {
      return max + rubberBand(unclamped - max, maxOvershoot, 0.55);
    }
    return unclamped;
  }

  /**
   * Steps all internal springs by `dt` seconds and returns the current state snapshot.
   */
  update(dt: number): DampedDragState {
    this.valueSpring.update(dt);
    this.velocitySpring.update(dt);
    this.pressProgressSpring.update(dt);

    // Layer velocity-driven liquid squash & stretch onto the target scale while actively
    // dragging (`isPressed`). During `pendingRelease` (after pointer lift while gliding to
    // snap target), allow tap-glides starting from rest to keep inflating smoothly, but NEVER
    // expand a velocity-squashed axis upward right before closing (eliminates Y-axis hiccup).
    if (this.isPressed) {
      const baseScale = this.pressedScale;
      const vel = this.velocitySpring.value;
      const vx = this.axis === 'horizontal' ? vel : 0;
      const vy = this.axis === 'vertical' ? vel : 0;

      // Also add slight stretch when pulling into rubber-band boundary
      const overshootRatio =
        this.valueRange[1] > this.valueRange[0]
          ? Math.abs(this.overshoot) / (this.valueRange[1] - this.valueRange[0])
          : 0;

      const velScale = computeVelocityScale(vx, vy, {
        maxStretch: this.velocitySquashStrength,
        sensitivity: 0.42,
        volumePreservation: 0.65,
        baseScale,
      });

      const boundaryStretch = 1 + overshootRatio * 0.45;
      const boundarySquash = 1 / Math.sqrt(boundaryStretch);

      const targetScaleX =
        this.axis === 'horizontal'
          ? velScale.scaleX * boundaryStretch
          : velScale.scaleX * boundarySquash;
      const targetScaleY =
        this.axis === 'vertical'
          ? velScale.scaleY * boundaryStretch
          : velScale.scaleY * boundarySquash;

      this.scaleXSpring.setTarget(targetScaleX);
      this.scaleYSpring.setTarget(targetScaleY);
    } else if (this.pendingRelease) {
      if (this.pressProgressSpring.value > 0.5) {
        // Releasing from an active drag: never expand either axis upward before closing
        const holdX = Math.min(this.pressedScale, this.scaleXSpring.value);
        const holdY = Math.min(this.pressedScale, this.scaleYSpring.value);
        this.scaleXSpring.setTarget(holdX);
        this.scaleYSpring.setTarget(holdY);
        if (this.scaleXSpring.velocity > 0) this.scaleXSpring.setVelocity(0);
        if (this.scaleYSpring.velocity > 0) this.scaleYSpring.setVelocity(0);
      } else {
        // Programmatic tap-glide (`animateToValue`) inflating cleanly from rest
        this.scaleXSpring.setTarget(this.pressedScale);
        this.scaleYSpring.setTarget(this.pressedScale);
      }
    }

    this.scaleXSpring.update(dt);
    this.scaleYSpring.update(dt);

    if (this.pendingRelease && !this.isPressed) {
      const [min, max] = this.valueRange;
      const threshold = Math.max(0.001, (max - min) * 0.025);
      if (Math.abs(this.valueSpring.value - this.valueSpring.targetValue) <= threshold) {
        this.finishRelease();
      }
    }

    // Decay stale velocity smoothly if finger pauses on glass
    if (this.isPressed && nowMs() - this.lastPosTime > 40) {
      this.rawVelocity *= 0.82;
      if (Math.abs(this.rawVelocity) < 0.01) {
        this.rawVelocity = 0;
      }
      this.velocitySpring.setTarget(this.rawVelocity);
    }

    return this.getState();
  }

  getState(): DampedDragState {
    return {
      value: this.value,
      targetValue: this.targetValue,
      progress: this.progress,
      clampedProgress: this.clampedProgress,
      pressProgress: this.pressProgress,
      scaleX: this.scaleX,
      scaleY: this.scaleY,
      velocity: this.velocity,
      isPressed: this.isPressed,
      overshoot: this.overshoot,
    };
  }

  isAtRest(): boolean {
    return (
      !this.isPressed &&
      !this.pendingRelease &&
      this.valueSpring.isAtRest() &&
      this.velocitySpring.isAtRest() &&
      this.pressProgressSpring.isAtRest() &&
      this.scaleXSpring.isAtRest() &&
      this.scaleYSpring.isAtRest()
    );
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function findNearestSnapPoint(value: number, points: number[]): number {
  let best = points[0];
  let bestDist = Math.abs(value - best);
  for (let i = 1; i < points.length; i++) {
    const dist = Math.abs(value - points[i]);
    if (dist < bestDist) {
      best = points[i];
      bestDist = dist;
    }
  }
  return best;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
