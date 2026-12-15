export type DownloadStatus = 'queued' | 'resolving' | 'downloading' | 'completed' | 'error';

export interface DownloadItem {
  key: string;
  titleId: number;
  slug: string;
  titleName: string;
  type: 'movie' | 'tv';
  cover: string;
  year: string;
  seasonNumber?: number | null;
  episodeId?: number | null;
  episodeNumber?: number | null;
  episodeName: string;
  status: DownloadStatus;
  progress: number;
  bytesDownloaded: number;
  totalSegments: number;
  downloadedSegments: number;
  createdAt: number;
  error: string;
}

export interface StartDownloadParams {
  titleId: number;
  slug: string;
  titleName: string;
  type: 'movie' | 'tv';
  cover: string;
  year: string;
  seasonNumber?: number | null;
  episodeId?: number | null;
  episodeNumber?: number | null;
  episodeName?: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') || '';

export function makeDownloadKey(titleId: number, episodeId?: number | null): string {
  return episodeId && episodeId > 0 ? `e_${titleId}_${episodeId}` : `m_${titleId}`;
}

export function buildOfflineHlsUrl(key: string): string {
  return `${API_BASE}/api/downloads/media/${encodeURIComponent(key)}/master.m3u8`;
}

export function formatDownloadBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export async function fetchDownloadsList(): Promise<DownloadItem[]> {
  try {
    const res = await fetch(`${API_BASE}/api/downloads`);
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: DownloadItem[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function apiStartDownload(params: StartDownloadParams): Promise<DownloadItem | null> {
  const sp = new URLSearchParams();
  sp.set('titleId', String(params.titleId));
  if (params.slug) sp.set('slug', params.slug);
  if (params.titleName) sp.set('titleName', params.titleName);
  sp.set('type', params.type);
  if (params.cover) sp.set('cover', params.cover);
  if (params.year) sp.set('year', params.year);
  if (params.seasonNumber) sp.set('seasonNumber', String(params.seasonNumber));
  if (params.episodeId) sp.set('episodeId', String(params.episodeId));
  if (params.episodeNumber) sp.set('episodeNumber', String(params.episodeNumber));
  if (params.episodeName) sp.set('episodeName', params.episodeName);

  const res = await fetch(`${API_BASE}/api/downloads/start?${sp.toString()}`, { method: 'POST' });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { item?: DownloadItem };
  return data.item ?? null;
}

export async function apiCancelDownload(key: string): Promise<DownloadItem[]> {
  const res = await fetch(
    `${API_BASE}/api/downloads/cancel?key=${encodeURIComponent(key)}`,
    { method: 'POST' }
  );
  if (!res.ok) return fetchDownloadsList();
  const data = (await res.json().catch(() => ({}))) as { items?: DownloadItem[] };
  return Array.isArray(data.items) ? data.items : [];
}

export async function apiDeleteDownload(opts: {
  key?: string;
  titleId?: number;
}): Promise<DownloadItem[]> {
  const sp = new URLSearchParams();
  if (opts.key) sp.set('key', opts.key);
  if (opts.titleId) sp.set('titleId', String(opts.titleId));
  const res = await fetch(`${API_BASE}/api/downloads/delete?${sp.toString()}`, {
    method: 'POST',
  });
  if (!res.ok) return fetchDownloadsList();
  const data = (await res.json().catch(() => ({}))) as { items?: DownloadItem[] };
  return Array.isArray(data.items) ? data.items : [];
}
