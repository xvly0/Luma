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
  buildColorGradingMatrix,
  buildDispersionPasses,
  buildDisplacementMapParams,
  buildSvgFilterSpec,
} from './svgFilter';
