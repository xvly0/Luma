import {
  SpringSolver,
  rubberBand,
  type Point2D,
  type SpringConfig,
} from './spring';

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface InteractiveHighlightOptions {
  /** Glow intensity when hovered (without pressing). Defaults to `0.45`. */
  hoverIntensity?: number;
  /** Glow intensity when pressed. Defaults to `1.0`. */
  pressIntensity?: number;
  /** Subtle scale-up expansion in pixels while pressed. Defaults to `4.0`. */
  maxPressScalePx?: number;
  /** Optional spring config overrides for press transitions (dampingRatio clamped >= 1.0). */
  pressSpring?: Partial<SpringConfig>;
  /** Optional spring config overrides for glow transitions. */
  glowSpring?: Partial<SpringConfig>;
  /** Optional spring config overrides for pointer coordinate smoothing. */
  positionSpring?: Partial<SpringConfig>;
}

export interface HighlightState {
  /** Smoothed local X coordinate in pixels relative to element top-left. */
  x: number;
  /** Smoothed local Y coordinate in pixels relative to element top-left. */
  y: number;
  /** Normalized X coordinate (`0..1`) for CSS radial-gradient positioning. */
  normalizedX: number;
  /** Normalized Y coordinate (`0..1`) for CSS radial-gradient positioning. */
  normalizedY: number;
  /** Smoothed bloom intensity (`0..1`) for `mix-blend-mode: plus-lighter`. */
  intensity: number;
  /** Smoothed press progress (`0..1`). */
  pressProgress: number;
  /** Smoothed hover progress (`0..1`). */
  hoverProgress: number;
  isPressed: boolean;
  isHovered: boolean;
}

export interface DragTransformResult {
  translationX: number;
  translationY: number;
  scaleX: number;
  scaleY: number;
  pressProgress: number;
  cursorOffset: Point2D;
}

/**
 * Pointer & touch tracking controller driving Apple-style Liquid Glass
 * `mix-blend-mode: plus-lighter` interactive bloom and tactile press deformation.
 */
export class InteractiveHighlightController {
  private readonly hoverIntensity: number;
  private readonly pressIntensity: number;
  private readonly maxPressScalePx: number;

  private pressProgressSpring: SpringSolver;
  private hoverProgressSpring: SpringSolver;
  private glowIntensitySpring: SpringSolver;
  private posXSpring: SpringSolver;
  private posYSpring: SpringSolver;
  private dragOffsetXSpring: SpringSolver;
  private dragOffsetYSpring: SpringSolver;

  private startPos: Point2D = { x: 0, y: 0 };
  private startClientPos: Point2D = { x: 0, y: 0 };
  private currentRawPos: Point2D = { x: 0, y: 0 };
  private lastWidth: number = 1;
  private lastHeight: number = 1;
  private isPressed: boolean = false;
  private isHovered: boolean = false;

  constructor(options: InteractiveHighlightOptions = {}) {
    this.hoverIntensity = options.hoverIntensity ?? 0.45;
    this.pressIntensity = options.pressIntensity ?? 1.0;
    this.maxPressScalePx = options.maxPressScalePx ?? 4.0;

    // Critically/over-damped press spring (dampingRatio >= 1.0, stiffness 420) guarantees
    // snappy, strictly monotonic release with ZERO negative overshoot or ghost second bounce.
    const pressCfg: SpringConfig = {
      dampingRatio: Math.max(1.0, options.pressSpring?.dampingRatio ?? 1.0),
      stiffness: options.pressSpring?.stiffness ?? 420,
      visibilityThreshold: options.pressSpring?.visibilityThreshold ?? 0.001,
    };

    // Smooth glow spring (default 0.9 / 320, clamped >= 0.85 so bloom never bounces after release)
    const glowCfg: SpringConfig = {
      dampingRatio: Math.max(0.85, options.glowSpring?.dampingRatio ?? 0.9),
      stiffness: options.glowSpring?.stiffness ?? 320,
      visibilityThreshold: options.glowSpring?.visibilityThreshold ?? 0.001,
    };

    // Critically damped pointer-offset return spring prevents sign-reversal wobble on release
    const posCfg: SpringConfig = {
      dampingRatio: Math.max(0.95, options.positionSpring?.dampingRatio ?? 1.0),
      stiffness: options.positionSpring?.stiffness ?? 360,
      visibilityThreshold: options.positionSpring?.visibilityThreshold ?? 0.1,
    };

    this.pressProgressSpring = new SpringSolver(0, pressCfg);
    this.hoverProgressSpring = new SpringSolver(0, {
      dampingRatio: 0.9,
      stiffness: 320,
      visibilityThreshold: 0.001,
    });
    this.glowIntensitySpring = new SpringSolver(0, glowCfg);
    this.posXSpring = new SpringSolver(0, posCfg);
    this.posYSpring = new SpringSolver(0, posCfg);
    this.dragOffsetXSpring = new SpringSolver(0, posCfg);
    this.dragOffsetYSpring = new SpringSolver(0, posCfg);
  }

  get pressProgress(): number {
    return this.pressProgressSpring.value;
  }

  get hoverProgress(): number {
    return this.hoverProgressSpring.value;
  }

  get intensity(): number {
    return Math.max(0, Math.min(1, this.glowIntensitySpring.value));
  }

  get offset(): Point2D {
    return {
      x: this.dragOffsetXSpring.value,
      y: this.dragOffsetYSpring.value,
    };
  }

  get pointerPosition(): Point2D {
    return {
      x: this.posXSpring.value,
      y: this.posYSpring.value,
    };
  }

  get rawPosition(): Point2D {
    return { ...this.currentRawPos };
  }

  onPointerEnter(clientX: number, clientY: number, rect: RectLike): void {
    this.isHovered = true;
    this.captureRect(rect);

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    this.currentRawPos = { x: localX, y: localY };

    // Snap glow origin on fresh entry so bloom appears right under the pointer
    if (!this.isPressed && this.glowIntensitySpring.value < 0.05) {
      this.posXSpring.snapTo(localX);
      this.posYSpring.snapTo(localY);
    } else {
      this.posXSpring.setTarget(localX);
      this.posYSpring.setTarget(localY);
    }

    this.hoverProgressSpring.setTarget(1.0);
    if (!this.isPressed) {
      this.glowIntensitySpring.setTarget(this.hoverIntensity);
    }
  }

  onPointerDown(clientX: number, clientY: number, rect: RectLike): void {
    this.isPressed = true;
    this.captureRect(rect);

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    this.startPos = { x: localX, y: localY };
    this.startClientPos = { x: clientX, y: clientY };
    this.currentRawPos = { x: localX, y: localY };

    this.posXSpring.snapTo(localX);
    this.posYSpring.snapTo(localY);
    this.dragOffsetXSpring.snapTo(0);
    this.dragOffsetYSpring.snapTo(0);
    this.pressProgressSpring.setTarget(1.0);
    this.glowIntensitySpring.setTarget(this.pressIntensity);
  }

  onPointerMove(clientX: number, clientY: number, rect: RectLike): void {
    if (!this.isPressed && !this.isHovered) return;
    this.captureRect(rect);

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    this.currentRawPos = { x: localX, y: localY };

    if (this.isPressed) {
      // Immediate tracking under finger/press for zero-lag tactile response.
      // Drag offset uses pure viewport delta so CSS scale3d around center never
      // feeds back into a spurious rubber-band pull jump near button edges.
      this.posXSpring.snapTo(localX);
      this.posYSpring.snapTo(localY);
      this.dragOffsetXSpring.snapTo(clientX - this.startClientPos.x);
      this.dragOffsetYSpring.snapTo(clientY - this.startClientPos.y);
    } else {
      // Smooth spring follow for hover bloom only (never disturbs release drag offset)
      this.posXSpring.setTarget(localX);
      this.posYSpring.setTarget(localY);
    }
  }

  onPointerUp(isCoarsePointer: boolean = false): void {
    this.isPressed = false;
    if (isCoarsePointer) {
      this.isHovered = false;
      this.hoverProgressSpring.setTarget(0.0);
    }
    this.pressProgressSpring.setTarget(0.0);
    this.glowIntensitySpring.setTarget(this.isHovered ? this.hoverIntensity : 0.0);
    // Monotonically return press drag offset to zero regardless of desktop hover state
    this.dragOffsetXSpring.setTarget(0);
    this.dragOffsetYSpring.setTarget(0);
    if (!this.isHovered) {
      this.posXSpring.setTarget(this.startPos.x);
      this.posYSpring.setTarget(this.startPos.y);
    }
  }

  onPointerCancel(): void {
    this.isPressed = false;
    this.isHovered = false;
    this.pressProgressSpring.setTarget(0.0);
    this.hoverProgressSpring.setTarget(0.0);
    this.glowIntensitySpring.setTarget(0.0);
    this.dragOffsetXSpring.setTarget(0);
    this.dragOffsetYSpring.setTarget(0);
    this.posXSpring.setTarget(this.startPos.x);
    this.posYSpring.setTarget(this.startPos.y);
  }

  onPointerLeave(): void {
    this.isHovered = false;
    this.hoverProgressSpring.setTarget(0.0);
    if (!this.isPressed) {
      this.glowIntensitySpring.setTarget(0.0);
    }
  }

  update(dt: number): HighlightState {
    this.pressProgressSpring.update(dt);
    this.hoverProgressSpring.update(dt);
    this.glowIntensitySpring.update(dt);

    if (!this.isPressed) {
      this.posXSpring.update(dt);
      this.posYSpring.update(dt);
      this.dragOffsetXSpring.update(dt);
      this.dragOffsetYSpring.update(dt);
    }

    return this.getState();
  }

  getState(): HighlightState {
    const x = this.posXSpring.value;
    const y = this.posYSpring.value;
    return {
      x,
      y,
      normalizedX: this.lastWidth > 0 ? Math.max(0, Math.min(1, x / this.lastWidth)) : 0.5,
      normalizedY: this.lastHeight > 0 ? Math.max(0, Math.min(1, y / this.lastHeight)) : 0.5,
      intensity: this.intensity,
      pressProgress: Math.max(0, Math.min(1, this.pressProgressSpring.value)),
      hoverProgress: Math.max(0, Math.min(1, this.hoverProgressSpring.value)),
      isPressed: this.isPressed,
      isHovered: this.isHovered,
    };
  }

  /**
   * Computes tactile liquid button squash, stretch, and tanh rubber-band pull
   * while pressing and dragging slightly off-center.
   */
  computeButtonTransform(width: number, height: number): DragTransformResult {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const rawProgress = Math.max(0, Math.min(1, this.pressProgress));
    const progress = rawProgress < 1e-4 ? 0 : rawProgress;
    const baseScale = 1.0 + (this.maxPressScalePx / safeH) * progress;

    const minDimension = Math.min(safeW, safeH);
    const maxDimension = Math.max(safeW, safeH);
    const initialDerivative = 0.05;

    const off = this.offset;
    const transX = progress > 0 ? rubberBand(off.x, minDimension, initialDerivative) * progress : 0;
    const transY = progress > 0 ? rubberBand(off.y, minDimension, initialDerivative) * progress : 0;

    const maxDragScale = (this.maxPressScalePx / safeH) * progress;
    const offsetAngle = Math.atan2(off.y, off.x);

    const scaleX =
      baseScale +
      maxDragScale *
        Math.abs((Math.cos(offsetAngle) * off.x) / maxDimension) *
        Math.min(1.0, safeW / safeH);

    const scaleY =
      baseScale +
      maxDragScale *
        Math.abs((Math.sin(offsetAngle) * off.y) / maxDimension) *
        Math.min(1.0, safeH / safeW);

    return {
      translationX: Math.abs(transX) < 0.005 ? 0 : transX,
      translationY: Math.abs(transY) < 0.005 ? 0 : transY,
      scaleX: Math.abs(scaleX - 1) < 1e-4 ? 1 : scaleX,
      scaleY: Math.abs(scaleY - 1) < 1e-4 ? 1 : scaleY,
      pressProgress: progress,
      cursorOffset: off,
    };
  }

  /**
   * Generates a CSS multi-layer gradient matching Kyant0 `InteractiveHighlight.kt`
   * (`+0.08` full wash + `+0.15` radial spotlight at `1.5 * minDim`, smoothstep `0.5r..r`),
   * ready for an overlay using `mix-blend-mode: plus-lighter`.
   */
  toCssGradient(
    rgbColor: string = '255, 255, 255',
    radiusPx?: number,
    maxAlpha: number = 0.15,
    washAlpha: number = 0.08
  ): string {
    const state = this.getState();
    const minDim = Math.min(this.lastWidth, this.lastHeight);
    const effectiveRadiusPx = radiusPx ?? 1.5 * minDim;
    const radialPeak = (state.intensity * maxAlpha).toFixed(4);
    const radialMid = (state.intensity * maxAlpha * 0.5).toFixed(4);
    const wash = (state.intensity * washAlpha).toFixed(4);
    const xPct = (state.normalizedX * 100).toFixed(2);
    const yPct = (state.normalizedY * 100).toFixed(2);
    return `radial-gradient(circle ${effectiveRadiusPx.toFixed(1)}px at ${xPct}% ${yPct}%, rgba(${rgbColor}, ${radialPeak}) 0%, rgba(${rgbColor}, ${radialPeak}) 48%, rgba(${rgbColor}, ${radialMid}) 74%, rgba(${rgbColor}, 0) 100%), linear-gradient(rgba(${rgbColor}, ${wash}), rgba(${rgbColor}, ${wash}))`;
  }

  isAtRest(): boolean {
    return (
      !this.isPressed &&
      this.pressProgressSpring.isAtRest() &&
      this.hoverProgressSpring.isAtRest() &&
      this.glowIntensitySpring.isAtRest() &&
      this.posXSpring.isAtRest() &&
      this.posYSpring.isAtRest() &&
      this.dragOffsetXSpring.isAtRest() &&
      this.dragOffsetYSpring.isAtRest()
    );
  }

  private captureRect(rect: RectLike): void {
    this.lastWidth = Math.max(1, rect.width);
    this.lastHeight = Math.max(1, rect.height);
  }
}
