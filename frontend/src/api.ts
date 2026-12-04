import type {
  HomeResponse,
  MediaFilter,
  SearchResponse,
  SeasonEpisodesResponse,
  StreamResponse,
  TitleDetail,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') || '';

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { signal });
  if (!res.ok) {
    let msg = `Errore HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body && body.error) msg = body.error;
    } catch {
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function fetchHome(filter: MediaFilter = 'all', signal?: AbortSignal): Promise<HomeResponse> {
  return requestJson<HomeResponse>(`/api/home?filter=${encodeURIComponent(filter)}`, signal);
}

export function searchCatalog(
  params: { q?: string; type?: MediaFilter; genre?: number | null; page?: number; sort?: string },
  signal?: AbortSignal
): Promise<SearchResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.type && params.type !== 'all') sp.set('type', params.type);
  if (params.genre) sp.set('genre', String(params.genre));
  if (params.page && params.page > 1) sp.set('page', String(params.page));
  if (params.sort && params.sort !== 'views') sp.set('sort', params.sort);
  return requestJson<SearchResponse>(`/api/search?${sp.toString()}`, signal);
}

export function fetchTitleDetail(id: number, slug: string, signal?: AbortSignal): Promise<TitleDetail> {
  const safeSlug = encodeURIComponent(slug || 'title');
  return requestJson<TitleDetail>(`/api/title/${id}/${safeSlug}`, signal);
}

export function fetchSeasonEpisodes(
  id: number,
  slug: string,
  seasonNumber: number,
  signal?: AbortSignal
): Promise<SeasonEpisodesResponse> {
  const safeSlug = encodeURIComponent(slug || 'title');
  return requestJson<SeasonEpisodesResponse>(`/api/title/${id}/${safeSlug}/season/${seasonNumber}`, signal);
}

export function fetchStreamUrl(
  titleId: number,
  episodeId?: number | null,
  refresh = false,
  signal?: AbortSignal
): Promise<StreamResponse> {
  const sp = new URLSearchParams();
  if (episodeId) sp.set('episodeId', String(episodeId));
  if (refresh) sp.set('refresh', '1');
  const q = sp.toString();
  return requestJson<StreamResponse>(`/api/stream/${titleId}${q ? `?${q}` : ''}`, signal);
}

export function fetchPreviewStream(
  titleId: number,
  slug: string,
  signal?: AbortSignal
): Promise<StreamResponse> {
  const safeSlug = encodeURIComponent(slug || 'title');
  return requestJson<StreamResponse>(`/api/preview/${titleId}/${safeSlug}`, signal);
}
