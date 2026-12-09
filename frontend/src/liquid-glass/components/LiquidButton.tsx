import React, { useCallback, useState } from 'react';
import { LiquidGlassSurface } from '../LiquidGlassSurface';
import { useResolvedTheme } from '../hooks';
import type {
  CornerRadii,
  GlassShape,
  HighlightConfig,
  HighlightInput,
  InteractiveHighlightInput,
  InteractiveInput,
  LiquidGlassTheme,
  LiquidGlassVariant,
  TintInput,
} from '../types';
import './components.css';

export type LiquidButtonSize = 'sm' | 'md' | 'lg';

export interface LiquidButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'color'> {
  /** Apple HIG material variant (auto-defaults to 'tinted' when `tint` is provided). */
  variant?: LiquidGlassVariant;
  /** Translucent tint color or structured tint config. */
  tint?: TintInput;
  /** Optional translucent glass body surface fill override (e.g. 'rgba(255,255,255,0.30)'). */
  surfaceColor?: string;
  /** Light/dark appearance adaptation. */
  theme?: LiquidGlassTheme;
  /** Button height & typography scale ('sm' | 'md' | 'lg'). Defaults to 'md'. */
  size?: LiquidButtonSize;
  /** Button surface geometry ('capsule' | 'circle' | 'rounded-rect'). Defaults to 'capsule'. */
  shape?: GlassShape;
  /** Corner radius override for 'rounded-rect' shape. */
  cornerRadius?: CornerRadii;
  /** Optional leading icon element. */
  icon?: React.ReactNode;
  /** Optional trailing icon element. */
  trailingIcon?: React.ReactNode;
  /** Expand button to fill container width. */
  fullWidth?: boolean;
  /** Override chromatic aberration strength. */
  chromaticAberration?: boolean | number;
  /** Override backdrop blur radius in px (default 2, matching Kyant0 LiquidButton.kt). */
  blur?: number;
  /** Override optical bevel width in px (default 12). */
  refractionHeight?: number;
  /** Override optical refraction displacement in px (default 24). */
  refractionAmount?: number;
  /** Toggle or configure spring press squash & stretch (defaults to true when enabled). */
  interactive?: InteractiveInput;
  /** Toggle or configure pointer-tracking radial specular bloom. */
  interactiveHighlight?: InteractiveHighlightInput;
  /** Active / selected toggle state (sets `aria-pressed` when boolean). */
  active?: boolean;
  /** Optional custom specular rim highlight override. */
  highlight?: HighlightInput;
  /** Toggle backdrop vibrancy / saturation boost (set false with blur=0 + disableSvgFilter for zero backdrop-filter readback). */
  vibrancy?: boolean;
  /** Disable SVG filter refraction and force CSS fallback. */
  disableSvgFilter?: boolean;
}

const DEFAULT_RECT_RADIUS: Record<LiquidButtonSize, number> = {
  sm: 10,
  md: 14,
  lg: 18,
};

const BUTTON_DEFAULT_HIGHLIGHT: HighlightConfig = {
  style: 'default',
  width: 0.65,
  blurRadius: 0.25,
  alpha: 0.5,
  angle: 45,
  falloff: 1.0,
};

function hasExplicitAlpha(color: string): boolean {
  const trimmed = color.trim().toLowerCase();
  if (trimmed.startsWith('rgba(') || trimmed.startsWith('hsla(')) return true;
  if (trimmed.includes('/')) return true;
  if (trimmed.startsWith('#') && (trimmed.length === 5 || trimmed.length === 9)) return true;
  return trimmed === 'transparent';
}

function resolveButtonTint(
  tint: TintInput | undefined,
  variant: LiquidGlassVariant
): TintInput | undefined {
  if (tint === undefined || tint === null || variant !== 'tinted') {
    return tint;
  }
  if (typeof tint === 'string') {
    const trimmed = tint.trim();
    if (!trimmed || trimmed === 'transparent' || hasExplicitAlpha(trimmed)) {
      return tint;
    }
    return {
      color: trimmed,
      opacity: 0.75,
      blendMode: 'normal',
    };
  }
  if (tint.opacity === undefined && !hasExplicitAlpha(tint.color)) {
    return {
      ...tint,
      opacity: 0.75,
    };
  }
  return tint;
}

export const LiquidButton = React.forwardRef<HTMLButtonElement, LiquidButtonProps>(
  function LiquidButton(
    {
      variant,
      tint,
      surfaceColor,
      theme = 'auto',
      size = 'md',
      shape = 'capsule',
      cornerRadius,
      icon,
      trailingIcon,
      fullWidth = false,
      chromaticAberration = 0,
      blur,
      refractionHeight = 12,
      refractionAmount = 24,
      interactive = true,
      interactiveHighlight = true,
      active,
      highlight,
      vibrancy,
      disableSvgFilter,
      disabled = false,
      type = 'button',
      className,
      style,
      children,
      onKeyDown,
      onKeyUp,
      onBlur,
      ...buttonProps
    },
    ref
  ) {
    const [kbdPressed, setKbdPressed] = useState(false);

    const resolvedTheme = useResolvedTheme(theme);
    const hasTint =
      tint !== undefined &&
      tint !== null &&
      (typeof tint === 'string' ? tint.trim().length > 0 && tint !== 'transparent' : true);
    const resolvedVariant: LiquidGlassVariant = variant ?? (hasTint ? 'tinted' : 'regular');
    const resolvedTint = resolveButtonTint(tint, resolvedVariant);
    const effectiveBlur = blur !== undefined ? blur : 2;
    const effectiveCornerRadius =
      shape === 'rounded-rect' ? cornerRadius ?? DEFAULT_RECT_RADIUS[size] : cornerRadius;

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (!disabled && (e.key === ' ' || e.key === 'Enter')) {
          setKbdPressed(true);
        }
        onKeyDown?.(e);
      },
      [disabled, onKeyDown]
    );

    const handleKeyUp = useCallback(
      (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (e.key === ' ' || e.key === 'Enter') {
          setKbdPressed(false);
        }
        onKeyUp?.(e);
      },
      [onKeyUp]
    );

    const handleBlur = useCallback(
      (e: React.FocusEvent<HTMLButtonElement>) => {
        setKbdPressed(false);
        onBlur?.(e);
      },
      [onBlur]
    );

    const hostClasses = [
      'lgc-scope',
      'lgc-btn-host',
      `lgc-btn-host--${size}`,
      shape === 'circle' ? 'lgc-btn-host--circle' : '',
      fullWidth ? 'lgc-btn-host--full' : '',
      className ?? '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        aria-pressed={active !== undefined ? active : buttonProps['aria-pressed']}
        data-lgc-theme={resolvedTheme}
        data-lgc-variant={resolvedVariant}
        data-kbd-pressed={kbdPressed ? 'true' : undefined}
        data-active={active ? 'true' : undefined}
        className={hostClasses}
        style={style}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onBlur={handleBlur}
        {...buttonProps}
      >
        <LiquidGlassSurface
          preset="button"
          profile="circle-map"
          variant={resolvedVariant}
          tint={resolvedTint}
          surfaceColor={surfaceColor}
          theme={theme}
          shape={shape}
          cornerRadius={effectiveCornerRadius}
          blur={effectiveBlur}
          refractionHeight={refractionHeight}
          refractionAmount={refractionAmount}
          depthEffect={0}
          chromaticAberration={chromaticAberration}
          vibrancy={vibrancy}
          highlight={highlight !== undefined ? highlight : BUTTON_DEFAULT_HIGHLIGHT}
          interactive={disabled ? false : interactive}
          interactiveHighlight={disabled ? false : interactiveHighlight}
          disableSvgFilter={disableSvgFilter}
          className="lgc-btn-surface"
        >
          <span className="lgc-btn-content">
            {icon !== undefined && icon !== null && (
              <span className="lgc-btn-icon" aria-hidden="true">
                {icon}
              </span>
            )}
            {children}
            {trailingIcon !== undefined && trailingIcon !== null && (
              <span className="lgc-btn-icon" aria-hidden="true">
                {trailingIcon}
              </span>
            )}
          </span>
        </LiquidGlassSurface>
      </button>
    );
  }
);
