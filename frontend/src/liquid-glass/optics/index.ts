export {
  evaluateDepthEffectOffset,
  evaluateRefractionProfile,
  smootherstep,
  smootherstepDerivative,
  softClampSlope,
  type ProfileSample,
} from './profiles';

export {
  buildProfileRefractionLUT,
  computeSnellDisplacement,
  evaluateBevelRefractionRaw,
  sampleRefractionLUT,
  type ProfileRefractionLUT,
  type SnellRefractionSample,
} from './snell';

export {
  encodeRgbaToPngDataUrl,
  evaluateShapeSdf,
  generateDisplacementMap,
  sdRoundedBox,
} from './displacementMap';

export {
  DisplacementMapCache,
  buildDisplacementCacheKey,
  displacementMapCache,
  type DisplacementCacheStats,
} from './cache';

export {
  DEFAULT_CLEAR_MICRO_BLUR_PX,
  HIGH_BLUR_ATTENUATION_START_PX,
  HIGH_BLUR_SVG_BYPASS_PX,
  computeHighBlurAttenuation,
  buildColorGradingMatrix,
  buildDispersionPasses,
  buildDisplacementMapParams,
  buildSvgFilterSpec,
} from './svgFilter';
