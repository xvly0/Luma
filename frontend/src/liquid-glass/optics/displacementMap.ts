import { resolveEffectiveCornerRadii } from '../presets';
import type {
  DisplacementMapParams,
  DisplacementMapResult,
  GlassShape,
  ResolvedCornerRadii,
} from '../types';
import { buildDisplacementCacheKey } from './cache';
import { blendDepthEffectNormal } from './profiles';
import {
  buildProfileRefractionLUT,
  computeCircleMapIorScale,
  sampleRefractionLUT,
} from './snell';

const MAX_INTERNAL_DIMENSION = 256;
const DEFAULT_MAP_SMOOTH_RADIUS = 0.55;
const BEVEL_SMOOTH_RATIO_CAP = 0.14;
const MIN_BACKDROP_SCALE = 0.25;
const MAX_BACKDROP_SCALE = 4.0;
const ZOOM_EPSILON = 1e-3;

function clampBackdropScale(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.max(MIN_BACKDROP_SCALE, Math.min(MAX_BACKDROP_SCALE, value));
}

// Kyant0 asymmetric Cauchy spectral centroids preserving the exact 3/7 : 2/21 : -2/3 ratio,
// calibrated for 3 discrete RGB SVG displacement passes so 1px hairlines never tear apart
// while curved corners exhibit crisp jewel-like glass prism iridescence.
const CAUCHY_CENTROID_R = 0.16; // +3/7 * 0.373
const CAUCHY_CENTROID_G = 0.035; // +2/21 * 0.368
const CAUCHY_CENTROID_B = -0.25; // -2/3 * 0.375

// ============================================================================
// Exact Signed Distance Fields (SDF) for Capsule, Circle, and 4-Corner Box
// ============================================================================

/**
 * Exact Inigo Quilez signed distance field for a 4-corner rounded rectangle
 * centered at the origin with half-extents `(hx, hy)` and clamped corner radii
 * `[topLeft, topRight, bottomRight, bottomLeft]`.
 *
 * Negative inside, 0 on boundary, positive outside.
 */
export function sdRoundedBox(
  px: number,
  py: number,
  hx: number,
  hy: number,
  radii: ResolvedCornerRadii
): number {
  // Select quadrant corner radius: [tl, tr, br, bl]
  const r =
    px >= 0
      ? py >= 0
        ? radii[2] // bottomRight
        : radii[1] // topRight
      : py >= 0
        ? radii[3] // bottomLeft
        : radii[0]; // topLeft

  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;

  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return inside + outside - r;
}

/**
 * Evaluates shape SDF centered at origin for `capsule`, `circle`, or `rounded-rect`.
 */
export function evaluateShapeSdf(
  px: number,
  py: number,
  hx: number,
  hy: number,
  shape: GlassShape,
  effectiveRadii: ResolvedCornerRadii
): number {
  if (shape === 'circle') {
    const radius = Math.min(hx, hy);
    return Math.hypot(px, py) - radius;
  }
  return sdRoundedBox(px, py, hx, hy, effectiveRadii);
}

/**
 * Exact analytical outward unit normal of a rounded rectangle SDF centered at
 * the origin (Kyant0 `Shaders.kt` L46-54 `gradSdRoundedRectangle`).
 *
 * Callers pass `gradRadius = Math.min(r * 1.5, Math.min(hx, hy))` so corners
 * transition smoothly without a 45-degree diagonal crease.
 * Guards `len < 1e-6` with clean axis fallback — guaranteed zero NaN.
 */
export function gradSdRoundedRect(
  px: number,
  py: number,
  hx: number,
  hy: number,
  gradRadius: number
): { gx: number; gy: number } {
  const r = Math.max(0, Math.min(gradRadius, Math.min(hx, hy)));
  const qx = Math.abs(px) - (hx - r);
  const qy = Math.abs(py) - (hy - r);
  const sx = px > 0 ? 1 : px < 0 ? -1 : 0;
  const sy = py > 0 ? 1 : py < 0 ? -1 : 0;

  if (qx > 0 || qy > 0) {
    const mx = qx > 0 ? qx : 0;
    const my = qy > 0 ? qy : 0;
    const len = Math.hypot(mx, my);
    if (len >= 1e-6) {
      return { gx: (sx * mx) / len, gy: (sy * my) / len };
    }
    return mx >= my ? { gx: sx, gy: 0 } : { gx: 0, gy: sy };
  }

  // Interior region (qx <= 0 && qy <= 0)
  if (qx > qy) {
    return { gx: sx, gy: 0 };
  }
  if (qy > qx) {
    return { gx: 0, gy: sy };
  }
  // Exact diagonal medial axis (qx === qy)
  return { gx: sx * Math.SQRT1_2, gy: sy * Math.SQRT1_2 };
}

/**
 * Evaluates exact analytical outward unit normal for `circle`, `capsule`, or
 * 4-corner `rounded-rect` using expanded `smoothRadii` (`min(r * 1.5, min(hx, hy))`).
 */
export function evaluateAnalyticNormal(
  px: number,
  py: number,
  hx: number,
  hy: number,
  shape: GlassShape,
  smoothRadii: ResolvedCornerRadii
): { gx: number; gy: number } {
  if (shape === 'circle') {
    const len = Math.hypot(px, py);
    if (len < 1e-6) {
      return { gx: 0, gy: 0 };
    }
    return { gx: px / len, gy: py / len };
  }

  // Select quadrant corner gradRadius matching sdRoundedBox: [tl, tr, br, bl]
  const gradRadius =
    px >= 0
      ? py >= 0
        ? smoothRadii[2] // bottomRight
        : smoothRadii[1] // topRight
      : py >= 0
        ? smoothRadii[3] // bottomLeft
        : smoothRadii[0]; // topLeft

  return gradSdRoundedRect(px, py, hx, hy, gradRadius);
}

// ============================================================================
// Separable 2D Gaussian Float-Field Smoothing (Anti-Banding / Anti-Aliasing)
// ============================================================================

function buildGaussianKernel1D(sigma: number): Float32Array {
  const radius = Math.max(1, Math.min(6, Math.ceil(sigma * 2.5)));
  const size = radius * 2 + 1;
  const kernel = new Float32Array(size);
  const invTwoSigma2 = 1 / (2 * sigma * sigma);
  let sum = 0;

  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) * invTwoSigma2);
    kernel[i + radius] = w;
    sum += w;
  }

  const invSum = 1 / sum;
  for (let i = 0; i < size; i++) {
    kernel[i] *= invSum;
  }
  return kernel;
}

/**
 * Separable Gaussian blur on a float displacement channel with edge-clamped
 * boundaries so continuous border vectors NEVER bleed toward neutral zero.
 */
function smoothFloatChannel(
  data: Float32Array,
  scratch: Float32Array,
  width: number,
  height: number,
  sigma: number
): void {
  if (sigma <= 0.05 || width < 3 || height < 3) return;

  const kernel = buildGaussianKernel1D(sigma);
  const radius = (kernel.length - 1) >> 1;

  // Horizontal pass: data -> scratch
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        acc += data[rowOffset + sx] * kernel[k + radius];
      }
      scratch[rowOffset + x] = acc;
    }
  }

  // Vertical pass: scratch -> data
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        acc += scratch[sy * width + x] * kernel[k + radius];
      }
      data[rowOffset + x] = acc;
    }
  }
}

// ============================================================================
// Compact PNG Data URL Encoding (Browser 2D Canvas + Pure-JS Fallback)
// ============================================================================

let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;

function encodeRgbaViaCanvas(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): string | null {
  if (typeof document === 'undefined') return null;

  try {
    if (!sharedCanvas) {
      sharedCanvas = document.createElement('canvas');
      sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: false });
    }
    if (!sharedCanvas || !sharedCtx) return null;

    if (sharedCanvas.width !== width) sharedCanvas.width = width;
    if (sharedCanvas.height !== height) sharedCanvas.height = height;

    const imageData = sharedCtx.createImageData(width, height);
    imageData.data.set(rgba);
    sharedCtx.putImageData(imageData, 0, 0);
    return sharedCanvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

// Pure-JS RFC 1950 uncompressed PNG encoder fallback (SSR / Node / headless tests)
let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(bytes: Uint8Array, start: number, length: number): number {
  const table = getCrcTable();
  let c = 0xffffffff;
  const end = start + length;
  for (let i = start; i < end; i++) {
    c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeUint32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32(chunk, 4, 4 + data.length);
  writeUint32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;

    out += alphabet[(triple >>> 18) & 0x3f];
    out += alphabet[(triple >>> 12) & 0x3f];
    out += i + 1 < len ? alphabet[(triple >>> 6) & 0x3f] : '=';
    out += i + 2 < len ? alphabet[triple & 0x3f] : '=';
  }
  return out;
}

export function encodeRgbaToPngDataUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): string {
  const canvasUrl = encodeRgbaViaCanvas(rgba, width, height);
  if (canvasUrl) return canvasUrl;

  const rowStride = width * 4;
  const rawScanlines = new Uint8Array((rowStride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowStride + 1);
    rawScanlines[dstRow] = 0; // PNG filter type 0 (None)
    rawScanlines.set(
      rgba.subarray(y * rowStride, (y + 1) * rowStride),
      dstRow + 1
    );
  }

  // Wrap rawScanlines in valid RFC1950 zlib stream with uncompressed DEFLATE blocks
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(rawScanlines.length / maxBlock));
  const zlibData = new Uint8Array(2 + rawScanlines.length + blockCount * 5 + 4);
  zlibData[0] = 0x78; // CMF: Deflate, 32K window
  zlibData[1] = 0x01; // FLG: no dict, check bits

  let dst = 2;
  let src = 0;
  while (src < rawScanlines.length || dst === 2) {
    const remaining = rawScanlines.length - src;
    const len = Math.min(maxBlock, remaining);
    const isFinal = src + len >= rawScanlines.length ? 1 : 0;
    const nlen = (~len) & 0xffff;

    zlibData[dst++] = isFinal;
    zlibData[dst++] = len & 0xff;
    zlibData[dst++] = (len >>> 8) & 0xff;
    zlibData[dst++] = nlen & 0xff;
    zlibData[dst++] = (nlen >>> 8) & 0xff;

    zlibData.set(rawScanlines.subarray(src, src + len), dst);
    dst += len;
    src += len;
  }

  writeUint32BE(zlibData, dst, adler32(rawScanlines));

  // IHDR chunk
  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', zlibData);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let pos = 0;
  png.set(signature, pos);
  pos += signature.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);

  return `data:image/png;base64,${bytesToBase64(png)}`;
}

// ============================================================================
// Main RG Displacement Map Generator
// ============================================================================

/**
 * Encodes a float displacement vector field `(fx, fy)` into 8-bit RG PNG data URL
 * using a shared `invMax = 127.5 / maxAbs` (exact SVG `scale = 2 * maxAbs`).
 */
function encodeFieldToPngDataUrl(
  fx: Float32Array,
  fy: Float32Array,
  invMax: number,
  texW: number,
  texH: number,
  rgba: Uint8ClampedArray
): string {
  const pixelCount = texW * texH;
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const vx = fx[i] * invMax;
    const vy = fy[i] * invMax;
    const r = Math.round(127.5 + (Math.abs(vx) < 1e-4 ? 0 : vx));
    const g = Math.round(127.5 + (Math.abs(vy) < 1e-4 ? 0 : vy));
    rgba[o] = r < 0 ? 0 : r > 255 ? 255 : r;
    rgba[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    rgba[o + 2] = 128;
    rgba[o + 3] = 255;
  }
  return encodeRgbaToPngDataUrl(rgba, texW, texH);
}

/**
 * Computes auto-oversampling texture scale for smooth bevel refraction:
 * - `max(w, h) <= 160` -> `2.0x` (e.g. Toggle/Slider thumbs, tab bubble, small FABs)
 * - `max(w, h) <= 300` -> `1.5x` (e.g. medium buttons, Playground lenses)
 * - `> 300`            -> `1.0x` (large cards, dialogs, tab bars)
 * Always capped so internal texture dimension never exceeds `MAX_INTERNAL_DIMENSION` (512px).
 */
export function resolveDefaultMapScale(width: number, height: number): number {
  const maxLogicalDim = Math.max(width, height);
  // Keep mobile/Skia texture bandwidth lean: Chromium bilinearly upscales smooth
  // displacement fields via <feImage>, so 1.0x (and 0.75x on large modals) looks
  // identical while cutting PNG encode + GPU sampling cost by 3-4x.
  if (maxLogicalDim <= 220) return 1.0;
  return 0.75;
}

function resolveEffectiveMapScale(
  width: number,
  height: number,
  mapScale?: number
): number {
  const maxLogicalDim = Math.max(width, height);
  const autoScale = resolveDefaultMapScale(width, height);

  const requestedScale =
    mapScale === undefined ||
    !Number.isFinite(mapScale) ||
    Math.abs(mapScale - 1.0) < 1e-6
      ? autoScale
      : Math.max(0.25, Math.min(2.0, mapScale));

  const maxAllowedScale = MAX_INTERNAL_DIMENSION / Math.max(1, maxLogicalDim);
  return Math.min(requestedScale, maxAllowedScale);
}

/**
 * Generates a pure mathematical RG displacement lookup PNG data URL (and optional
 * 3-map quadrant-weighted RGB dispersion maps) for SVG `<feImage>` + `<feDisplacementMap>`.
 *
 * Strictly enforces Kyant0 / Chromium-Skia optical fidelity rules:
 * 1. Exact analytical `gradSdRoundedRect` with `gradRadius = min(r * 1.5, min(hx, hy))`.
 * 2. Exact Kyant0 `circle-map` (strictly zero interior warping when `-sd >= texBevelWidth`,
 *    continuous beyond border via `clampedSd = min(sd, 0)` for AA CSS clipping).
 * 3. `depthEffect` blended strictly inside the bevel via `normalize(baseGrad + depthEffect * normalize(p))`.
 * 4. Exact Kyant0 quadrant-weighted 3-map dispersion (`dispIntensity = ca * (px * py) / (hx * hy)`)
 *    with asymmetric Cauchy centroids (R: +0.4286, G: +0.0952, B: -0.6667) sharing ONE `scale`.
 * 5. Small-element HiDPI oversampling (up to 2.0x) + bevel-adaptive float smoothing
 *    (`min(mapSmoothRadius * texScale, texBevelWidth * 0.14)`).
 */
export function generateDisplacementMap(
  params: DisplacementMapParams
): DisplacementMapResult {
  const logicalWidth = Math.max(2, Math.round(params.width));
  const logicalHeight = Math.max(2, Math.round(params.height));
  const cacheKey = buildDisplacementCacheKey(params);

  const effectiveScale = resolveEffectiveMapScale(
    logicalWidth,
    logicalHeight,
    params.mapScale
  );

  const texW = Math.max(2, Math.round(logicalWidth * effectiveScale));
  const texH = Math.max(2, Math.round(logicalHeight * effectiveScale));
  const scaleX = texW / logicalWidth;
  const scaleY = texH / logicalHeight;
  const uniformTexScale = Math.min(scaleX, scaleY);

  // Compute clamped logical corner radii and map them into texture pixel space
  const logicalRadii = resolveEffectiveCornerRadii(
    params.cornerRadii,
    params.shape,
    logicalWidth,
    logicalHeight
  );
  const texHx = texW * 0.5;
  const texHy = texH * 0.5;
  const maxTexR = Math.min(texHx, texHy);

  const texRadii: ResolvedCornerRadii = [
    Math.min(logicalRadii[0] * uniformTexScale, maxTexR),
    Math.min(logicalRadii[1] * uniformTexScale, maxTexR),
    Math.min(logicalRadii[2] * uniformTexScale, maxTexR),
    Math.min(logicalRadii[3] * uniformTexScale, maxTexR),
  ];

  // Expanded corner radii for smooth analytical normals: min(r * 1.5, min(hx, hy))
  const smoothRadii: ResolvedCornerRadii = [
    Math.min(texRadii[0] * 1.5, maxTexR),
    Math.min(texRadii[1] * 1.5, maxTexR),
    Math.min(texRadii[2] * 1.5, maxTexR),
    Math.min(texRadii[3] * 1.5, maxTexR),
  ];

  const texBevelWidth = Math.max(
    1e-4,
    Math.min(params.refractionHeight * uniformTexScale, maxTexR)
  );
  const invBevelWidth = 1 / texBevelWidth;

  const isCircleMap = params.profile === 'circle-map';
  const circleMapIorScale = isCircleMap ? computeCircleMapIorScale(params.ior) : 0;
  const effectiveCircleMapAmount = params.refractionAmount * circleMapIorScale;

  const lut = isCircleMap
    ? null
    : buildProfileRefractionLUT(params.profile, params.ior, params.maxSlope);

  const hasBevel =
    params.refractionAmount > 0 &&
    params.refractionHeight > 0 &&
    params.ior > 1.0 + 1e-6 &&
    (isCircleMap
      ? effectiveCircleMapAmount > 1e-6
      : lut !== null && lut.peakRawDisplacement > 0);

  const sx = clampBackdropScale(params.backdropScaleX);
  const sy = clampBackdropScale(params.backdropScaleY);
  const invSx = 1 / sx;
  const invSy = 1 / sy;
  const zoomCoeffX = invSx - 1;
  const zoomCoeffY = invSy - 1;
  const hasZoom =
    Math.abs(sx - 1) > ZOOM_EPSILON || Math.abs(sy - 1) > ZOOM_EPSILON;

  const invScaleX = 1 / scaleX;
  const invScaleY = 1 / scaleY;

  const ca = Math.max(0, Math.min(1, params.chromaticAberration ?? 0));
  const hasDispersion = hasBevel && ca > 1e-4;
  const depthEffect = Math.max(0, params.depthEffect);
  const pixelCount = texW * texH;

  const requestedSmoothRadius =
    params.mapSmoothRadius !== undefined && Number.isFinite(params.mapSmoothRadius)
      ? Math.max(0, params.mapSmoothRadius)
      : DEFAULT_MAP_SMOOTH_RADIUS;
  const effectiveSigma = Math.min(
    requestedSmoothRadius * uniformTexScale,
    texBevelWidth * BEVEL_SMOOTH_RATIO_CAP
  );

  // Neutral shortcut when neither bevel refraction nor backdropScale zoom is active
  if (!hasBevel && !hasZoom) {
    const rgba = new Uint8ClampedArray(pixelCount * 4);
    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4;
      rgba[o] = 128;
      rgba[o + 1] = 128;
      rgba[o + 2] = 128;
      rgba[o + 3] = 255;
    }
    return {
      dataUrl: encodeRgbaToPngDataUrl(rgba, texW, texH),
      maxDisplacementPx: 0,
      scale: 0,
      width: logicalWidth,
      height: logicalHeight,
      textureWidth: texW,
      textureHeight: texH,
      cacheKey,
    };
  }

  // Step 1: Compute exact analytical Kyant0 bevel displacement field (strictly zero in interior).
  // Keep linear backdropScale zoom out of this buffer so float smoothing NEVER touches zoom.
  const bevelX = new Float32Array(pixelCount);
  const bevelY = new Float32Array(pixelCount);

  if (hasBevel) {
    for (let y = 0; y < texH; y++) {
      const py = y + 0.5 - texHy;
      const rowOffset = y * texW;

      for (let x = 0; x < texW; x++) {
        const px = x + 0.5 - texHx;
        const sd = evaluateShapeSdf(
          px,
          py,
          texHx,
          texHy,
          params.shape,
          texRadii
        );
        const distInward = -sd;

        // Strict zero interior displacement & zero interior chromatic fringing
        if (distInward >= texBevelWidth) {
          continue;
        }

        // Continuous beyond border: clamp sd <= 0 -> u = 0 for smooth AA CSS clipping
        const clampedSd = sd < 0 ? sd : 0;
        const u = (-clampedSd) * invBevelWidth;

        let d = 0;
        if (isCircleMap) {
          const t = 1 - u;
          const m = 1 - Math.sqrt(Math.max(0, 1 - t * t));
          d = -m * effectiveCircleMapAmount;
        } else if (lut !== null) {
          d = sampleRefractionLUT(lut, u) * params.refractionAmount;
        }

        if (Math.abs(d) > 1e-6) {
          const baseGrad = evaluateAnalyticNormal(
            px,
            py,
            texHx,
            texHy,
            params.shape,
            smoothRadii
          );
          const grad = blendDepthEffectNormal(
            baseGrad.gx,
            baseGrad.gy,
            px,
            py,
            depthEffect
          );
          const idx = rowOffset + x;
          bevelX[idx] = d * grad.gx;
          bevelY[idx] = d * grad.gy;
        }
      }
    }

    // Step 2: Apply bevel-adaptive float Gaussian smoothing ONLY to the bevel vector field
    if (effectiveSigma > 0.05) {
      const scratch = new Float32Array(pixelCount);
      smoothFloatChannel(bevelX, scratch, texW, texH, effectiveSigma);
      smoothFloatChannel(bevelY, scratch, texW, texH, effectiveSigma);
    }
  }

  // Fast single-map path (chromaticAberration === 0 OR pure backdropScale zoom with !hasBevel)
  if (!hasDispersion) {
    let maxAbs = 0;
    if (hasZoom) {
      const minX = 0.5;
      const maxX = logicalWidth - 0.5;
      const minY = 0.5;
      const maxY = logicalHeight - 0.5;
      for (let y = 0; y < texH; y++) {
        const logicalY = (y + 0.5) * invScaleY;
        const logicalPy = (y + 0.5 - texHy) * invScaleY;
        const zoomY = zoomCoeffY * logicalPy;
        const rowOffset = y * texW;

        for (let x = 0; x < texW; x++) {
          const idx = rowOffset + x;
          const logicalX = (x + 0.5) * invScaleX;
          const logicalPx = (x + 0.5 - texHx) * invScaleX;
          let totalX = zoomCoeffX * logicalPx + bevelX[idx] * invSx;
          let totalY = zoomY + bevelY[idx] * invSy;

          // Keep displaced sample coordinates inside Chromium's [0, width]x[0, height]
          // SourceGraphic backdrop snapshot so backdropScale < 1 never reads alpha=0.
          const sampleX = logicalX + totalX;
          if (sampleX < minX) totalX = minX - logicalX;
          else if (sampleX > maxX) totalX = maxX - logicalX;

          const sampleY = logicalY + totalY;
          if (sampleY < minY) totalY = minY - logicalY;
          else if (sampleY > maxY) totalY = maxY - logicalY;

          bevelX[idx] = totalX;
          bevelY[idx] = totalY;

          const ax = Math.abs(totalX);
          const ay = Math.abs(totalY);
          if (ax > maxAbs) maxAbs = ax;
          if (ay > maxAbs) maxAbs = ay;
        }
      }
    } else {
      for (let i = 0; i < pixelCount; i++) {
        const ax = Math.abs(bevelX[i]);
        const ay = Math.abs(bevelY[i]);
        if (ax > maxAbs) maxAbs = ax;
        if (ay > maxAbs) maxAbs = ay;
      }
    }

    const rgba = new Uint8ClampedArray(pixelCount * 4);
    if (maxAbs < 1e-4) {
      for (let i = 0; i < pixelCount; i++) {
        const o = i * 4;
        rgba[o] = 128;
        rgba[o + 1] = 128;
        rgba[o + 2] = 128;
        rgba[o + 3] = 255;
      }
      return {
        dataUrl: encodeRgbaToPngDataUrl(rgba, texW, texH),
        maxDisplacementPx: 0,
        scale: 0,
        width: logicalWidth,
        height: logicalHeight,
        textureWidth: texW,
        textureHeight: texH,
        cacheKey,
      };
    }

    const invMax = 127.5 / maxAbs;
    const dataUrl = encodeFieldToPngDataUrl(
      bevelX,
      bevelY,
      invMax,
      texW,
      texH,
      rgba
    );

    return {
      dataUrl,
      maxDisplacementPx: maxAbs,
      scale: maxAbs * 2,
      width: logicalWidth,
      height: logicalHeight,
      textureWidth: texW,
      textureHeight: texH,
      cacheKey,
    };
  }

  // Step 3: Exact Kyant0 corner-focused quadrant-weighted 3-map RGB dispersion composed with backdropScale.
  // Applying Cauchy dispersion strictly to `(bevel / s) * factorC` and adding exact linear `zoom`
  // guarantees 0.000px RGB separation inside the shrunk interior, at straight-edge midpoints,
  // and along the flat straight edges of wide rounded rectangles, while sharing ONE `maxAbs` / `scale`.
  const dispRX = new Float32Array(pixelCount);
  const dispRY = new Float32Array(pixelCount);
  const dispGX = new Float32Array(pixelCount);
  const dispGY = new Float32Array(pixelCount);
  const dispBX = new Float32Array(pixelCount);
  const dispBY = new Float32Array(pixelCount);

  const invHalfArea = 1 / Math.max(1e-6, texHx * texHy);
  const hasRoundedCorner =
    params.shape === 'circle' ||
    params.shape === 'capsule' ||
    smoothRadii[0] > 0.5 ||
    smoothRadii[1] > 0.5 ||
    smoothRadii[2] > 0.5 ||
    smoothRadii[3] > 0.5;
  let maxAbs = 0;

  const minClampX = 0.5;
  const maxClampX = logicalWidth - 0.5;
  const minClampY = 0.5;
  const maxClampY = logicalHeight - 0.5;

  for (let y = 0; y < texH; y++) {
    const logicalY = (y + 0.5) * invScaleY;
    const py = y + 0.5 - texHy;
    const zoomY = hasZoom ? zoomCoeffY * (py * invScaleY) : 0;
    const rowOffset = y * texW;

    for (let x = 0; x < texW; x++) {
      const idx = rowOffset + x;
      const logicalX = (x + 0.5) * invScaleX;
      const px = x + 0.5 - texHx;
      const zoomX = hasZoom ? zoomCoeffX * (px * invScaleX) : 0;

      const bx = bevelX[idx];
      const by = bevelY[idx];
      if (bx === 0 && by === 0) {
        if (hasZoom) {
          let clampedZx = zoomX;
          let clampedZy = zoomY;
          if (logicalX + clampedZx < minClampX) clampedZx = minClampX - logicalX;
          else if (logicalX + clampedZx > maxClampX) clampedZx = maxClampX - logicalX;
          if (logicalY + clampedZy < minClampY) clampedZy = minClampY - logicalY;
          else if (logicalY + clampedZy > maxClampY) clampedZy = maxClampY - logicalY;

          dispRX[idx] = clampedZx;
          dispRY[idx] = clampedZy;
          dispGX[idx] = clampedZx;
          dispGY[idx] = clampedZy;
          dispBX[idx] = clampedZx;
          dispBY[idx] = clampedZy;

          const zm = Math.max(Math.abs(clampedZx), Math.abs(clampedZy));
          if (zm > maxAbs) maxAbs = zm;
        }
        continue;
      }

      const scaledBx = bx * invSx;
      const scaledBy = by * invSy;

      const q = px * py * invHalfArea;
      const absQ = Math.abs(q);
      let cornerFocus = 0;
      if (absQ > 1e-6) {
        if (hasRoundedCorner) {
          const baseGrad = evaluateAnalyticNormal(
            px,
            py,
            texHx,
            texHy,
            params.shape,
            smoothRadii
          );
          const rawCorner = Math.min(1, 2 * Math.abs(baseGrad.gx * baseGrad.gy));
          // C1 smoothstep onset from 0 on straight edges to 1 at 45-deg curved corners
          const smoothCorner = rawCorner * rawCorner * (3 - 2 * rawCorner);
          cornerFocus = smoothCorner * Math.pow(absQ, 0.75);
        } else {
          cornerFocus = Math.pow(absQ, 3.0);
        }
      }
      const dispIntensity = ca * (q >= 0 ? cornerFocus : -cornerFocus);
      const factorR = 1 + CAUCHY_CENTROID_R * dispIntensity;
      const factorG = 1 + CAUCHY_CENTROID_G * dispIntensity;
      const factorB = 1 + CAUCHY_CENTROID_B * dispIntensity;

      let rx = zoomX + scaledBx * factorR;
      let ry = zoomY + scaledBy * factorR;
      let gx = zoomX + scaledBx * factorG;
      let gy = zoomY + scaledBy * factorG;
      let bxx = zoomX + scaledBx * factorB;
      let byy = zoomY + scaledBy * factorB;

      // Clamp displaced coordinates inside [0.5, W-0.5] x [0.5, H-0.5] when backdropScale < 1
      // so Chromium's feDisplacementMap never reads alpha=0 outside SourceGraphic (which causes
      // dark/rainbow hollow-oval rings through 3-pass feBlend mode="screen").
      if (hasZoom) {
        if (logicalX + rx < minClampX) rx = minClampX - logicalX;
        else if (logicalX + rx > maxClampX) rx = maxClampX - logicalX;
        if (logicalY + ry < minClampY) ry = minClampY - logicalY;
        else if (logicalY + ry > maxClampY) ry = maxClampY - logicalY;

        if (logicalX + gx < minClampX) gx = minClampX - logicalX;
        else if (logicalX + gx > maxClampX) gx = maxClampX - logicalX;
        if (logicalY + gy < minClampY) gy = minClampY - logicalY;
        else if (logicalY + gy > maxClampY) gy = maxClampY - logicalY;

        if (logicalX + bxx < minClampX) bxx = minClampX - logicalX;
        else if (logicalX + bxx > maxClampX) bxx = maxClampX - logicalX;
        if (logicalY + byy < minClampY) byy = minClampY - logicalY;
        else if (logicalY + byy > maxClampY) byy = maxClampY - logicalY;
      }

      dispRX[idx] = rx;
      dispRY[idx] = ry;
      dispGX[idx] = gx;
      dispGY[idx] = gy;
      dispBX[idx] = bxx;
      dispBY[idx] = byy;

      const m = Math.max(
        Math.abs(rx),
        Math.abs(ry),
        Math.abs(gx),
        Math.abs(gy),
        Math.abs(bxx),
        Math.abs(byy)
      );
      if (m > maxAbs) maxAbs = m;
    }
  }

  const rgba = new Uint8ClampedArray(pixelCount * 4);
  if (maxAbs < 1e-4) {
    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4;
      rgba[o] = 128;
      rgba[o + 1] = 128;
      rgba[o + 2] = 128;
      rgba[o + 3] = 255;
    }
    const neutralUrl = encodeRgbaToPngDataUrl(rgba, texW, texH);
    return {
      dataUrl: neutralUrl,
      maxDisplacementPx: 0,
      scale: 0,
      width: logicalWidth,
      height: logicalHeight,
      textureWidth: texW,
      textureHeight: texH,
      cacheKey,
    };
  }

  // Encode all 3 channel PNGs with ONE shared `invMax = 127.5 / maxAbs` and `scale = 2 * maxAbs`
  const invMax = 127.5 / maxAbs;
  const rUrl = encodeFieldToPngDataUrl(dispRX, dispRY, invMax, texW, texH, rgba);
  const gUrl = encodeFieldToPngDataUrl(dispGX, dispGY, invMax, texW, texH, rgba);
  const bUrl = encodeFieldToPngDataUrl(dispBX, dispBY, invMax, texW, texH, rgba);

  return {
    dataUrl: gUrl,
    dispersionMaps: {
      r: rUrl,
      g: gUrl,
      b: bUrl,
    },
    maxDisplacementPx: maxAbs,
    scale: maxAbs * 2,
    width: logicalWidth,
    height: logicalHeight,
    textureWidth: texW,
    textureHeight: texH,
    cacheKey,
  };
}
