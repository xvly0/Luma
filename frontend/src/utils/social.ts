import type { WatchPartyMedia } from '../types';
import { getSyncKey } from './cloudSync';
import { getOrCreatePeerId, WATCH_PARTY_BASE_URL } from './watchParty';

const LS_LOCAL_SOCIAL = 'vela_social_id_v1';

export interface SocialIdentity {
  userId: string;
  authToken: string;
  fromSync: boolean;
}

export interface SocialFriend {
  userId: string;
  friendCode: string;
  name: string;
  avatar: string;
  color: string;
  addedAt: number;
  online?: boolean;
}

export interface SocialFriendRequest {
  userId: string;
  friendCode: string;
  name: string;
  avatar: string;
  color: string;
  direction: 'incoming' | 'outgoing';
  createdAt: number;
}

export interface SocialInvite {
  id: string;
  roomCode: string;
  fromId: string;
  fromName: string;
  fromAvatar: string;
  fromColor: string;
  media: WatchPartyMedia | null;
  createdAt: number;
  expiresAt: number;
}

export interface SocialSnapshot {
  friendCode: string;
  friends: SocialFriend[];
  requests: SocialFriendRequest[];
  invites: SocialInvite[];
}

export interface NativeSocialAction {
  kind: string;
  roomCode: string;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(bytesLen: number): string {
  const arr = new Uint8Array(bytesLen);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function resolveSocialIdentity(): Promise<SocialIdentity> {
  const syncKey = getSyncKey();
  if (syncKey && syncKey.length >= 24) {
    const [uidHash, tokHash] = await Promise.all([
      sha256Hex(`luma-social-uid:${syncKey}`),
      sha256Hex(`luma-social-tok:${syncKey}`),
    ]);
    return {
      userId: uidHash.slice(0, 24),
      authToken: tokHash.slice(0, 48),
      fromSync: true,
    };
  }

  try {
    const raw = localStorage.getItem(LS_LOCAL_SOCIAL);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SocialIdentity>;
      if (
        typeof parsed.userId === 'string' &&
        parsed.userId.length >= 12 &&
        typeof parsed.authToken === 'string' &&
        parsed.authToken.length >= 16
      ) {
        return {
          userId: parsed.userId,
          authToken: parsed.authToken,
          fromSync: false,
        };
      }
    }
  } catch {
  }

  const fresh: SocialIdentity = {
    userId: randomHex(12),
    authToken: randomHex(24),
    fromSync: false,
  };
  try {
    localStorage.setItem(LS_LOCAL_SOCIAL, JSON.stringify(fresh));
  } catch {
  }
  return fresh;
}

export function formatFriendCode(raw: string): string {
  const clean = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

export function sanitizeFriendCodeInput(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export async function registerSocialProfile(
  identity: SocialIdentity,
  profile: { name: string; avatar: string; color: string }
): Promise<SocialSnapshot> {
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/social/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: identity.userId,
      authToken: identity.authToken,
      name: profile.name.trim() || 'Ospite',
      avatar: profile.avatar || '',
      color: profile.color || '',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SocialSnapshot> & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Impossibile collegare il profilo amici');
  }
  return {
    friendCode: data.friendCode || '',
    friends: Array.isArray(data.friends) ? data.friends : [],
    requests: Array.isArray(data.requests) ? data.requests : [],
    invites: Array.isArray(data.invites) ? data.invites : [],
  };
}

export async function fetchSocialState(identity: SocialIdentity): Promise<SocialSnapshot> {
  const res = await fetch(
    `${WATCH_PARTY_BASE_URL}/api/social/state/${encodeURIComponent(identity.userId)}`,
    {
      headers: { Authorization: `Bearer ${identity.authToken}` },
    }
  );
  const data = (await res.json().catch(() => ({}))) as Partial<SocialSnapshot> & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Impossibile aggiornare gli amici');
  }
  return {
    friendCode: data.friendCode || '',
    friends: Array.isArray(data.friends) ? data.friends : [],
    requests: Array.isArray(data.requests) ? data.requests : [],
    invites: Array.isArray(data.invites) ? data.invites : [],
  };
}

export async function registerPushToken(
  identity: SocialIdentity,
  token: string,
  platform: 'android' | 'desktop' = 'android'
): Promise<void> {
  if (!token || token.length < 20) return;
  await fetch(`${WATCH_PARTY_BASE_URL}/api/social/push-token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.authToken}`,
    },
    body: JSON.stringify({
      userId: identity.userId,
      token,
      platform,
      deviceId: getOrCreatePeerId(),
    }),
  }).catch(() => {});
}

export async function sendFriendRequest(
  identity: SocialIdentity,
  targetCode: string
): Promise<{ accepted: boolean; targetName: string }> {
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/social/friends/request`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.authToken}`,
    },
    body: JSON.stringify({
      userId: identity.userId,
      targetCode: sanitizeFriendCodeInput(targetCode),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    accepted?: boolean;
    targetName?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Impossibile inviare la richiesta');
  }
  return {
    accepted: Boolean(data.accepted),
    targetName: data.targetName || 'Amico',
  };
}

export async function respondFriendRequest(
  identity: SocialIdentity,
  fromId: string,
  action: 'accept' | 'decline'
): Promise<void> {
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/social/friends/respond`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.authToken}`,
    },
    body: JSON.stringify({
      userId: identity.userId,
      fromId,
      action,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Impossibile completare la richiesta');
  }
}

export async function removeFriend(
  identity: SocialIdentity,
  friendId: string
): Promise<void> {
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/social/friends/remove`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.authToken}`,
    },
    body: JSON.stringify({
      userId: identity.userId,
      friendId,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Impossibile rimuovere amico');
  }
}

export async function sendWatchPartyInvites(
  identity: SocialIdentity,
  params: {
    friendIds: string[];
    roomCode: string;
    media: WatchPartyMedia | null;
  }
): Promise<number> {
  if (!params.friendIds.length || !params.roomCode) return 0;
  const res = await fetch(`${WATCH_PARTY_BASE_URL}/api/social/invites/send`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.authToken}`,
    },
    body: JSON.stringify({
      userId: identity.userId,
      friendIds: params.friendIds,
      roomCode: params.roomCode,
      media: params.media,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { delivered?: number; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Impossibile inviare inviti');
  }
  return Number(data.delivered) || 0;
}

export async function dismissSocialInvite(
  identity: SocialIdentity,
  opts: { inviteId?: string; roomCode?: string; clearAll?: boolean }
): Promise<void> {
  await fetch(`${WATCH_PARTY_BASE_URL}/api/social/invites/dismiss`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.authToken}`,
    },
    body: JSON.stringify({
      userId: identity.userId,
      ...opts,
    }),
  }).catch(() => {});
}

export function buildSocialWsUrl(identity: SocialIdentity): string {
  const wsBase = WATCH_PARTY_BASE_URL.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
  const url = new URL(`${wsBase}/ws/social/${encodeURIComponent(identity.userId)}`);
  url.searchParams.set('token', identity.authToken);
  url.searchParams.set('deviceId', getOrCreatePeerId());
  return url.toString();
}

interface AndroidSocialBridge {
  getFcmToken?: () => string;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => boolean;
  consumePendingAction?: () => string;
}

function getAndroidBridge(): AndroidSocialBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { VelaAndroid?: AndroidSocialBridge }).VelaAndroid || null;
}

export function isAndroidApp(): boolean {
  return Boolean(getAndroidBridge());
}

export function getAndroidFcmToken(): string {
  try {
    return getAndroidBridge()?.getFcmToken?.() || '';
  } catch {
    return '';
  }
}

export function hasAndroidNotificationPermission(): boolean {
  try {
    const b = getAndroidBridge();
    if (!b || typeof b.hasNotificationPermission !== 'function') return true;
    return Boolean(b.hasNotificationPermission());
  } catch {
    return true;
  }
}

export function requestAndroidNotificationPermission(): void {
  try {
    getAndroidBridge()?.requestNotificationPermission?.();
  } catch {
  }
}

export function consumeAndroidPendingAction(): NativeSocialAction | null {
  try {
    const raw = getAndroidBridge()?.consumePendingAction?.() || '';
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeSocialAction>;
    if (!parsed.kind && !parsed.roomCode) return null;
    return {
      kind: String(parsed.kind || ''),
      roomCode: String(parsed.roomCode || ''),
    };
  } catch {
    return null;
  }
}

function isLocalDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
}

export function requestDesktopNotificationPermission(): void {
  if (isAndroidApp() || typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

export function fireDesktopNotification(
  title: string,
  body: string,
  onClick?: () => void
): void {
  if (isAndroidApp() || typeof window === 'undefined') return;
  if (isLocalDesktop()) {
    fetch('/api/desktop/attention', { method: 'POST' }).catch(() => {});
  }
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
    try {
      const n = new Notification(title, { body, silent: false });
      n.onclick = () => {
        if (isLocalDesktop()) {
          fetch('/api/desktop/focus', { method: 'POST' }).catch(() => {});
        }
        window.focus();
        onClick?.();
        n.close();
      };
    } catch {
    }
  }
}
