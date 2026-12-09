import React from 'react';
import { LiquidGlassSurface } from '../LiquidGlassSurface';
import { useResolvedTheme } from '../hooks';
import type { LiquidGlassOptions, LiquidGlassVariant } from '../types';
import './components.css';

export type LiquidCardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface LiquidCardProps
  extends Omit<LiquidGlassOptions, 'preset'>,
    Omit<React.HTMLAttributes<HTMLDivElement>, 'color' | 'title'> {
  /** Custom header slot rendered above the card body. */
  header?: React.ReactNode;
  /** Title shorthand rendered inside the default header slot. */
  title?: React.ReactNode;
  /** Subtitle shorthand rendered below `title`. */
  subtitle?: React.ReactNode;
  /** Footer slot rendered below the card body with an adaptive glass hairline divider. */
  footer?: React.ReactNode;
  /** Body padding preset ('none' | 'sm' | 'md' | 'lg'). Defaults to 'md'. */
  padding?: LiquidCardPadding;
  children?: React.ReactNode;
}

export function LiquidCard({
  header,
  title,
  subtitle,
  footer,
  padding = 'md',
  variant,
  tint,
  theme = 'auto',
  shape = 'rounded-rect',
  cornerRadius = 24,
  blur,
  interactive,
  interactiveHighlight,
  className,
  children,
  ...surfaceRest
}: LiquidCardProps): React.ReactElement {
  const resolvedTheme = useResolvedTheme(theme);
  const hasTint =
    tint !== undefined &&
    tint !== null &&
    (typeof tint === 'string' ? tint.trim().length > 0 && tint !== 'transparent' : true);
  const resolvedVariant: LiquidGlassVariant = variant ?? (hasTint ? 'tinted' : 'regular');
  const effectiveBlur = blur !== undefined ? blur : resolvedVariant === 'clear' ? 0 : undefined;

  const isInteractiveEnabled =
    typeof interactive === 'boolean' ? interactive : Boolean(interactive?.enabled ?? interactive);

  const hasHeader = header !== undefined || title !== undefined || subtitle !== undefined;

  return (
    <LiquidGlassSurface
      preset="card"
      variant={resolvedVariant}
      tint={tint}
      theme={theme}
      shape={shape}
      cornerRadius={cornerRadius}
      blur={effectiveBlur}
      interactive={interactive}
      interactiveHighlight={interactiveHighlight ?? isInteractiveEnabled}
      data-lgc-theme={resolvedTheme}
      data-lgc-variant={resolvedVariant}
      className={['lgc-scope', 'lgc-card-surface', className ?? ''].filter(Boolean).join(' ')}
      {...surfaceRest}
    >
      {hasHeader && (
        <div className="lgc-card-header">
          {header !== undefined ? (
            header
          ) : (
            <>
              {title !== undefined && <h3 className="lgc-card-title">{title}</h3>}
              {subtitle !== undefined && <p className="lgc-card-subtitle">{subtitle}</p>}
            </>
          )}
        </div>
      )}

      {children !== undefined && children !== null && (
        <div className={`lgc-card-body lgc-card-body--${padding}`}>{children}</div>
      )}

      {footer !== undefined && footer !== null && (
        <div className="lgc-card-footer">{footer}</div>
      )}
    </LiquidGlassSurface>
  );
}
