import type {
  DisplacementMapParams,
  DisplacementMapResult,
} from '../types';

export interface DisplacementCacheStats {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
}

function quantize(value: number, step: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number((Math.round(value / step) * step).toFixed(4));
}

/**
 * Builds a deterministic, quantized cache key from geometry and optical params
 * so sub-pixel ResizeObserver jitter and identical re-renders hit cache cleanly.
 */
export function buildDisplacementCacheKey(
  params: DisplacementMapParams
): string {
  const w = Math.max(2, Math.round(params.width));
  const h = Math.max(2, Math.round(params.height));
  const [tl, tr, br, bl] = params.cornerRadii;

  const rKey =
    params.shape === 'capsule' || params.shape === 'circle'
      ? params.shape
      : `${quantize(tl, 0.5)},${quantize(tr, 0.5)},${quantize(br, 0.5)},${quantize(bl, 0.5)}`;

  return [
    w,
    h,
    params.shape,
    rKey,
    params.profile,
    quantize(params.refractionHeight, 0.5),
    quantize(params.refractionAmount, 0.5),
    quantize(params.depthEffect, 0.02),
    quantize(params.ior, 0.01),
    quantize(params.mapSmoothRadius, 0.05),
    quantize(params.maxSlope, 0.05),
    quantize(params.mapScale ?? 1.0, 0.05),
    quantize(params.chromaticAberration ?? 0, 0.01),
    quantize(params.backdropScaleX ?? 1, 0.01),
    quantize(params.backdropScaleY ?? 1, 0.01),
  ].join('|');
}

/**
 * O(1) Least-Recently-Used (LRU) cache for generated RG displacement maps.
 */
export class DisplacementMapCache {
  private readonly maxEntries: number;
  private readonly store: Map<string, DisplacementMapResult> = new Map();

  private hits: number = 0;
  private misses: number = 0;
  private evictions: number = 0;

  constructor(maxEntries: number = 64) {
    this.maxEntries = Math.max(4, Math.floor(maxEntries));
  }

  get size(): number {
    return this.store.size;
  }

  has(key: string): boolean {
    return this.store.has(key);
  }

  get(key: string): DisplacementMapResult | undefined {
    const existing = this.store.get(key);
    if (!existing) {
      this.misses++;
      return undefined;
    }

    // Refresh recency (Map preserves insertion order)
    this.store.delete(key);
    this.store.set(key, existing);
    this.hits++;
    return existing;
  }

  set(key: string, value: DisplacementMapResult): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.evictions++;
      }
    }
    this.store.set(key, value);
  }

  getOrCreate(
    params: DisplacementMapParams,
    factory: (params: DisplacementMapParams) => DisplacementMapResult
  ): DisplacementMapResult {
    const key = buildDisplacementCacheKey(params);
    const cached = this.get(key);
    if (cached) {
      return cached;
    }

    const created = factory(params);
    this.set(key, created);
    return created;
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  getStats(): DisplacementCacheStats {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}

/** Default shared LRU cache instance for all LiquidGlassSurface instances. */
export const displacementMapCache = new DisplacementMapCache(64);
