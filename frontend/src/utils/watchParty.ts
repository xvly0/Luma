import type { PlaybackRequest, WatchPartyMedia, WatchPartyRoomSnapshot } from '../types';

export const WATCH_PARTY_BASE_URL = 'https://vela-watchparty.sincronized.workers.dev';

const PEER_ID_KEY = 'vela_party_peer_v1';
const PEER_NAME_KEY = 'vela_party_name_v1';

export function getOrCreatePeerId(): string {
  try {
    const existing = localStorage.getItem(PEER_ID_KEY);
    if (existing && existing.length >= 6) return existing;
    const next =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `peer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(PEER_ID_KEY, next);
    return next;
  } catch {
    return `peer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getSavedPartyName(): string {
  try {
    return localStorage.getItem(PEER_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function savePartyName(name: string): void {
  try {
    localStorage.setItem(PEER_NAME_KEY, name.trim().slice(0, 22));
  } catch {
  }
}

export function extractRoomCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const queryMatch = trimmed.match(/[?&]party=([A-Za-z0-9]+)/i);
  if (queryMatch) {
    return queryMatch[1].toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function buildPartyInviteUrl(code: string): string {
  if (typeof window === 'undefined') return `?party=${code}`;
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('party', code);
  return url.toString();
}

export function toPartyMedia(req: PlaybackRequest): WatchPartyMedia {
  return {
    titleId: req.titleId,
    slug: req.slug,
    titleName: req.titleName,
    type: req.type,
    cover: req.cover,
    year: req.year,
    seasonNumber: req.seasonNumber,
    episode: req.episode
      ? {
          id: req.episode.id,
          number: req.episode.number,
          name: req.episode.name,
          plot: req.episode.plot,
          duration: req.episode.duration,
          cover: req.episode.cover,
        }
      : undefined,
  };
}

export async function createWatchPartyRoom(params: {
  media: WatchPartyMedia;
  hostId: string;
  allowAllControls: boolean;
  initialPosition?: number;
}): Promise<{ code: string; hostId: string; room: WatchPartyRoomSnapshot }> {
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    code?: string;
    hostId?: string;
    room?: WatchPartyRoomSnapshot;
    error?: string;
  };
  if (!res.ok || !data.code || !data.room) {
    throw new Error(data.error || 'Impossibile creare la stanza Watch Party');
  }
  return {
    code: data.code,
    hostId: data.hostId || params.hostId,
    room: data.room,
  };
}

export async function fetchWatchPartyRoom(
  rawCode: string,
  signal?: AbortSignal
): Promise<{
  exists: boolean;
  room: WatchPartyRoomSnapshot;
  membersCount: number;
  serverTime: number;
}> {
  const code = extractRoomCode(rawCode);
  if (code.length < 4) {
    throw new Error('Inserisci un codice stanza valido');
  }
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/rooms/${encodeURIComponent(code)}`, {
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as {
    exists?: boolean;
    room?: WatchPartyRoomSnapshot;
    membersCount?: number;
    serverTime?: number;
    error?: string;
  };
  if (!res.ok || !data.exists || !data.room) {
    throw new Error(data.error || 'Stanza non trovata o scaduta');
  }
  return {
    exists: true,
    room: data.room,
    membersCount: data.membersCount ?? 0,
    serverTime: data.serverTime ?? Date.now(),
  };
}

export function buildWatchPartyWsUrl(
  code: string,
  peerId: string,
  name: string,
  isReconnect = false,
  avatar = '',
  color = ''
): string {
  const wsBase = WATCH_PARTY_BASE_URL.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
  const url = new URL(`${wsBase}/ws/room/${encodeURIComponent(code)}`);
  url.searchParams.set('peerId', peerId);
  url.searchParams.set('name', name.trim() || 'Ospite');
  if (avatar && avatar.startsWith('https://')) {
    url.searchParams.set('avatar', avatar.slice(0, 320));
  }
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
    url.searchParams.set('color', color.toLowerCase());
  }
  if (isReconnect) {
    url.searchParams.set('reconnect', '1');
  }
  return url.toString();
}
