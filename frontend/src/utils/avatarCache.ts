import { useEffect, useState } from 'react';

const AVATAR_CACHE_KEY = 'vela_profile_avatar_cache_v1';
const TARGET_SIZE = 192;

interface CachedAvatarRecord {
  url: string;
  dataUrl: string;
}

const memCache = new Map<string, string>();
const pinnedImages = new Map<string, HTMLImageElement>();
const inflight = new Map<string, Promise<string>>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  listeners.forEach((fn) => fn());
}

function pinDecodedImage(url: string, src: string): void {
  if (typeof Image === 'undefined') return;
  const existing = pinnedImages.get(url);
  if (existing && existing.src === src) return;
  const img = new Image();
  img.decoding = 'sync';
  img.src = src;
  pinnedImages.set(url, img);
}

(function hydrateFromStorage() {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(AVATAR_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<CachedAvatarRecord>;
    if (
      typeof parsed.url === 'string' &&
      parsed.url &&
      typeof parsed.dataUrl === 'string' &&
      parsed.dataUrl.startsWith('data:image/')
    ) {
      memCache.set(parsed.url, parsed.dataUrl);
      pinDecodedImage(parsed.url, parsed.dataUrl);
    }
  } catch {
  }
})();

function compressBlobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || TARGET_SIZE;
        const h = img.naturalHeight || TARGET_SIZE;
        const side = Math.min(w, h);
        const sx = Math.floor((w - side) / 2);
        const sy = Math.floor((h - side) / 2);
        const canvas = document.createElement('canvas');
        canvas.width = TARGET_SIZE;
        canvas.height = TARGET_SIZE;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, sx, sy, side, side, 0, 0, TARGET_SIZE, TARGET_SIZE);
          const webp = canvas.toDataURL('image/webp', 0.88);
          if (webp.startsWith('data:image/webp')) {
            URL.revokeObjectURL(objectUrl);
            resolve(webp);
            return;
          }
          const png = canvas.toDataURL('image/png');
          URL.revokeObjectURL(objectUrl);
          resolve(png);
          return;
        }
      } catch {
      }
      URL.revokeObjectURL(objectUrl);
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve('');
    };
    img.src = objectUrl;
  });
}

export function getCachedAvatarSrc(url?: string | null): string {
  if (!url) return '';
  return memCache.get(url) || url;
}

export function clearCachedProfileAvatar(): void {
  memCache.clear();
  pinnedImages.clear();
  try {
    localStorage.removeItem(AVATAR_CACHE_KEY);
  } catch {
  }
  notifyListeners();
}

export function warmProfileAvatarCache(url?: string | null): Promise<string> {
  if (!url) return Promise.resolve('');
  if (!url.startsWith('http')) return Promise.resolve(url);

  const cached = memCache.get(url);
  if (cached) {
    pinDecodedImage(url, cached);
    return Promise.resolve(cached);
  }

  const pending = inflight.get(url);
  if (pending) return pending;

  const job = (async () => {
    try {
      const resp = await fetch(url, { mode: 'cors', cache: 'force-cache' });
      if (!resp.ok) return url;
      const blob = await resp.blob();
      const dataUrl = await compressBlobToDataUrl(blob);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        memCache.clear();
        memCache.set(url, dataUrl);
        pinDecodedImage(url, dataUrl);
        try {
          localStorage.setItem(AVATAR_CACHE_KEY, JSON.stringify({ url, dataUrl }));
        } catch {
        }
        notifyListeners();
        return dataUrl;
      }
      return url;
    } catch {
      return url;
    } finally {
      inflight.delete(url);
    }
  })();

  inflight.set(url, job);
  return job;
}

export function useCachedAvatarSrc(url?: string | null): string {
  const [src, setSrc] = useState<string>(() => getCachedAvatarSrc(url));

  useEffect(() => {
    setSrc(getCachedAvatarSrc(url));
    if (!url) return;
    const onUpdate = () => setSrc(getCachedAvatarSrc(url));
    listeners.add(onUpdate);
    if (!memCache.has(url) && url.startsWith('http')) {
      void warmProfileAvatarCache(url);
    }
    return () => {
      listeners.delete(onUpdate);
    };
  }, [url]);

  return src;
}
