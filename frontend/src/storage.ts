import type { EpisodeProgressMap, MediaItem, WatchProgressItem } from './types';

const LS_MY_LIST = 'vela_my_list_v1';
const LS_FAVORITES = 'vela_favorites_v1';
const LS_CONTINUE = 'vela_continue_v1';
const LS_EPISODE_PROGRESS = 'vela_ep_progress_v1';
const LS_RECENT_SEARCH = 'vela_recent_search_v1';

export function isEpisodeCompleted(currentTime: number, duration: number): boolean {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) {
    return false;
  }
  const remaining = duration - currentTime;
  const ratio = currentTime / duration;
  return ratio >= 0.94 || (remaining <= 120 && ratio >= 0.6);
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
  }
}

export function getMyList(): MediaItem[] {
  return readJson<MediaItem[]>(LS_MY_LIST, []);
}

export function setMyListAll(list: MediaItem[]): MediaItem[] {
  const safe = list.slice(0, 100);
  writeJson(LS_MY_LIST, safe);
  return safe;
}

export function toggleMyListItem(item: MediaItem): { list: MediaItem[]; added: boolean } {
  const current = getMyList();
  const exists = current.some((x) => x.id === item.id);
  const next = exists ? current.filter((x) => x.id !== item.id) : [item, ...current].slice(0, 100);
  writeJson(LS_MY_LIST, next);
  return { list: next, added: !exists };
}

export function isInMyList(id: number, list?: MediaItem[]): boolean {
  const src = list ?? getMyList();
  return src.some((x) => x.id === id);
}

export function getFavorites(): MediaItem[] {
  return readJson<MediaItem[]>(LS_FAVORITES, []);
}

export function setFavoritesAll(list: MediaItem[]): MediaItem[] {
  const safe = list.slice(0, 200);
  writeJson(LS_FAVORITES, safe);
  return safe;
}

export function toggleFavoriteItem(item: MediaItem): { list: MediaItem[]; favorite: boolean } {
  const current = getFavorites();
  const exists = current.some((x) => x.id === item.id);
  const next = exists ? current.filter((x) => x.id !== item.id) : [item, ...current].slice(0, 200);
  writeJson(LS_FAVORITES, next);
  return { list: next, favorite: !exists };
}

export function getContinueWatching(): WatchProgressItem[] {
  return readJson<WatchProgressItem[]>(LS_CONTINUE, []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function setContinueWatchingAll(items: WatchProgressItem[]): WatchProgressItem[] {
  const safe = items.slice(0, 30);
  writeJson(LS_CONTINUE, safe);
  return safe;
}

export function saveWatchProgress(entry: WatchProgressItem): WatchProgressItem[] {
  const current = getContinueWatching().filter((x) => x.id !== entry.id);
  const ratio = entry.duration > 0 ? entry.currentTime / entry.duration : 0;
  const next =
    entry.type === 'movie' && ratio > 0.96
      ? current
      : [entry, ...current].slice(0, 30);
  writeJson(LS_CONTINUE, next);
  return next;
}

export function removeWatchProgress(id: number): WatchProgressItem[] {
  const next = getContinueWatching().filter((x) => x.id !== id);
  writeJson(LS_CONTINUE, next);
  return next;
}

export function clearContinueWatching(): WatchProgressItem[] {
  writeJson(LS_CONTINUE, []);
  return [];
}

export function getProgressForTitle(id: number, list?: WatchProgressItem[]): WatchProgressItem | undefined {
  const src = list ?? getContinueWatching();
  return src.find((x) => x.id === id);
}

export function getEpisodeProgressMap(): EpisodeProgressMap {
  const stored = readJson<EpisodeProgressMap>(LS_EPISODE_PROGRESS, {});
  if (Object.keys(stored).length > 0) return stored;

  const cont = getContinueWatching();
  const seeded: EpisodeProgressMap = {};
  for (const item of cont) {
    if (item.type === 'tv' && item.episodeId && item.duration > 0) {
      seeded[`${item.id}:${item.episodeId}`] = {
        currentTime: item.currentTime,
        duration: item.duration,
        completed: isEpisodeCompleted(item.currentTime, item.duration),
        updatedAt: item.updatedAt,
      };
    }
  }
  if (Object.keys(seeded).length > 0) {
    writeJson(LS_EPISODE_PROGRESS, seeded);
  }
  return seeded;
}

export function setEpisodeProgressMap(map: EpisodeProgressMap): EpisodeProgressMap {
  writeJson(LS_EPISODE_PROGRESS, map);
  return map;
}

export function saveEpisodeProgress(
  titleId: number,
  episodeId: number,
  currentTime: number,
  duration: number
): EpisodeProgressMap {
  const current = getEpisodeProgressMap();
  const key = `${titleId}:${episodeId}`;
  const completed = isEpisodeCompleted(currentTime, duration);
  const next: EpisodeProgressMap = {
    ...current,
    [key]: {
      currentTime,
      duration,
      completed,
      updatedAt: Date.now(),
    },
  };

  const keys = Object.keys(next);
  if (keys.length > 500) {
    keys
      .sort((a, b) => (next[a]?.updatedAt || 0) - (next[b]?.updatedAt || 0))
      .slice(0, keys.length - 500)
      .forEach((k) => {
        delete next[k];
      });
  }

  writeJson(LS_EPISODE_PROGRESS, next);
  return next;
}

export function clearEpisodeProgress(): EpisodeProgressMap {
  writeJson(LS_EPISODE_PROGRESS, {});
  return {};
}

export function getRecentSearches(): string[] {
  return readJson<string[]>(LS_RECENT_SEARCH, []);
}

export function addRecentSearch(q: string): string[] {
  const clean = q.trim();
  if (clean.length < 2) return getRecentSearches();
  const prev = getRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase());
  const next = [clean, ...prev].slice(0, 8);
  writeJson(LS_RECENT_SEARCH, next);
  return next;
}

export function removeRecentSearch(q: string): string[] {
  const next = getRecentSearches().filter((x) => x !== q);
  writeJson(LS_RECENT_SEARCH, next);
  return next;
}

export function clearRecentSearches(): string[] {
  writeJson(LS_RECENT_SEARCH, []);
  return [];
}
