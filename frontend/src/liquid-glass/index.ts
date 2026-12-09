// Core Surface & SVG Filter
export { LiquidGlassSurface } from './LiquidGlassSurface';
export { LiquidGlassFilter, type LiquidGlassFilterProps } from './LiquidGlassFilter';

// Types
export type {
  BrowserCapability,
  CornerRadii,
  CornerRadiiObject,
  CornerRadiiTuple,
  DisplacementMapParams,
  DisplacementMapResult,
  ElementDimensions,
  GlassShape,
  HighlightConfig,
  HighlightInput,
  HighlightStyle,
  InnerShadowConfig,
  InnerShadowInput,
  InteractiveConfig,
  InteractiveHighlightConfig,
  InteractiveHighlightInput,
  InteractiveInput,
  LiquidGlassOptions,
  LiquidGlassPresetName,
  LiquidGlassSurfaceProps,
  LiquidGlassTheme,
  LiquidGlassVariant,
  OpticalQualityConfig,
  RefractionProfile,
  ResolvedCornerRadii,
  ResolvedHighlightConfig,
  ResolvedInnerShadowConfig,
  ResolvedInteractiveConfig,
  ResolvedInteractiveHighlightConfig,
  ResolvedLiquidGlassConfig,
  ResolvedOpticalQualityConfig,
  ResolvedShadowConfig,
  ResolvedTheme,
  ResolvedTintConfig,
  ShadowConfig,
  ShadowInput,
  ShadowOffset,
  SvgDispersionChannelSpec,
  SvgFilterSpec,
  TintBlendMode,
  TintConfig,
  TintInput,
} from './types';

// Presets & Resolution Helpers
export {
  LIQUID_GLASS_PRESETS,
  resolveCornerRadii,
  resolveEffectiveCornerRadii,
  resolveLiquidGlassConfig,
  resolveLiquidGlassTheme,
} from './presets';

// React Hooks
export {
  detectSvgBackdropFilterSupport,
  useBackdropSupport,
  useElementSize,
  useLiquidGlassPhysics,
  useResolvedTheme,
  type LiquidGlassPointerHandlers,
  type UseElementSizeOptions,
  type UseLiquidGlassPhysicsOptions,
} from './hooks';

// Pure Optics & SVG Filter Engine
export {
  DisplacementMapCache,
  buildColorGradingMatrix,
  buildDispersionPasses,
  buildDisplacementCacheKey,
  buildDisplacementMapParams,
  buildProfileRefractionLUT,
  buildSvgFilterSpec,
  computeSnellDisplacement,
  displacementMapCache,
  encodeRgbaToPngDataUrl,
  evaluateBevelRefractionRaw,
  evaluateDepthEffectOffset,
  evaluateRefractionProfile,
  evaluateShapeSdf,
  generateDisplacementMap,
  sampleRefractionLUT,
  sdRoundedBox,
  smootherstep,
  smootherstepDerivative,
  softClampSlope,
  type DisplacementCacheStats,
  type ProfileRefractionLUT,
  type ProfileSample,
  type SnellRefractionSample,
} from './optics';

// Physics & Spring Interaction Engine
export {
  DampedDragController,
  InteractiveHighlightController,
  SPRING_PRESETS,
  Spring2D,
  SpringSimulation,
  SpringSolver,
  computeVelocityScale,
  rubberBand,
  type DampedDragOptions,
  type DampedDragState,
  type DragTransformResult,
  type HighlightState,
  type InteractiveHighlightOptions,
  type Point2D,
  type RectLike,
  type SpringConfig,
  type SpringPresetName,
  type VelocityScaleOptions,
  type VelocityScaleResult,
} from './physics';

// Interactive BackdropCatalog Components
export * from './components';

