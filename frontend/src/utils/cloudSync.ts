import { getOrCreatePeerId, WATCH_PARTY_BASE_URL } from './watchParty';
import type { AppSettings } from '../settings';
import type { EpisodeProgressMap, MediaItem, WatchProgressItem } from '../types';

const LS_SYNC_KEY = 'vela_sync_key_v1';
const LS_SYNC_META = 'vela_sync_meta_v1';
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export type SyncableSettings = Omit<AppSettings, 'mobileGridCols' | 'fullscreenOrientation'>;

export interface SyncLedgerEntry<T> {
  active: boolean;
  updatedAt: number;
  item?: T;
}

interface LocalSyncMeta {
  vaultVersion: number;
  myList: Record<string, SyncLedgerEntry<MediaItem>>;
  favorites: Record<string, SyncLedgerEntry<MediaItem>>;
  continueWatching: Record<string, SyncLedgerEntry<WatchProgressItem>>;
  settingsUpdatedAt: number;
}

interface SyncVaultPayload {
  schema: 1;
  myList: Record<string, SyncLedgerEntry<MediaItem>>;
  favorites: Record<string, SyncLedgerEntry<MediaItem>>;
  continueWatching: Record<string, SyncLedgerEntry<WatchProgressItem>>;
  episodeProgress: EpisodeProgressMap;
  settings: {
    updatedAt: number;
    values: Partial<SyncableSettings>;
  };
}

export interface SyncAppSnapshot {
  myList: MediaItem[];
  favorites: MediaItem[];
  continueList: WatchProgressItem[];
  episodeProgress: EpisodeProgressMap;
  settings: AppSettings;
}

export interface MergedSyncResult {
  myList: MediaItem[];
  favorites: MediaItem[];
  continueList: WatchProgressItem[];
  episodeProgress: EpisodeProgressMap;
  settingsPatch: Partial<SyncableSettings> | null;
}

interface DerivedSecrets {
  syncKey: string;
  vaultId: string;
  authToken: string;
  aesKey: CryptoKey;
}

let cachedSecrets: DerivedSecrets | null = null;
let syncInFlight: Promise<boolean> | null = null;
let syncPendingAgain = false;

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

function generateSyncKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function getSyncKey(): string {
  try {
    return localStorage.getItem(LS_SYNC_KEY) || '';
  } catch {
    return '';
  }
}

export function isDeviceSynced(): boolean {
  return getSyncKey().length >= 24;
}

function persistDesktopSyncKey(key: string): void {
  fetch('/api/sync-key', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ syncKey: key }),
  }).catch(() => {});
}

function clearDesktopSyncKey(): void {
  fetch('/api/sync-key', { method: 'DELETE' }).catch(() => {});
}

export async function hydrateSyncKeyFromDesktop(): Promise<boolean> {
  const localKey = getSyncKey();
  if (localKey.length >= 24) {
    persistDesktopSyncKey(localKey);
    return true;
  }
  try {
    const resp = await fetch('/api/sync-key', { cache: 'no-store' });
    if (!resp.ok) return false;
    const data = (await resp.json()) as { syncKey?: string };
    const diskKey = typeof data.syncKey === 'string' ? data.syncKey.trim() : '';
    if (diskKey.length >= 24 && diskKey.length <= 128) {
      cachedSecrets = null;
      try {
        localStorage.setItem(LS_SYNC_KEY, diskKey);
      } catch {
      }
      return true;
    }
  } catch {
  }
  return false;
}

function saveSyncKey(key: string): void {
  cachedSecrets = null;
  try {
    localStorage.setItem(LS_SYNC_KEY, key);
  } catch {
  }
  persistDesktopSyncKey(key);
}

export function unlinkSyncDevice(): void {
  cachedSecrets = null;
  try {
    localStorage.removeItem(LS_SYNC_KEY);
    const meta = readMeta();
    meta.vaultVersion = 0;
    writeMeta(meta);
  } catch {
  }
  clearDesktopSyncKey();
}

function readMeta(): LocalSyncMeta {
  try {
    const raw = localStorage.getItem(LS_SYNC_META);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalSyncMeta>;
      return {
        vaultVersion: typeof parsed.vaultVersion === 'number' ? parsed.vaultVersion : 0,
        myList: parsed.myList && typeof parsed.myList === 'object' ? parsed.myList : {},
        favorites: parsed.favorites && typeof parsed.favorites === 'object' ? parsed.favorites : {},
        continueWatching:
          parsed.continueWatching && typeof parsed.continueWatching === 'object'
            ? parsed.continueWatching
            : {},
        settingsUpdatedAt:
          typeof parsed.settingsUpdatedAt === 'number' ? parsed.settingsUpdatedAt : 0,
      };
    }
  } catch {
  }
  return {
    vaultVersion: 0,
    myList: {},
    favorites: {},
    continueWatching: {},
    settingsUpdatedAt: 0,
  };
}

function writeMeta(meta: LocalSyncMeta): void {
  try {
    localStorage.setItem(LS_SYNC_META, JSON.stringify(meta));
  } catch {
  }
}

export function recordMyListChange(id: number, active: boolean, item?: MediaItem): void {
  const meta = readMeta();
  meta.myList[String(id)] = active
    ? { active: true, updatedAt: Date.now(), item }
    : { active: false, updatedAt: Date.now() };
  writeMeta(meta);
}

export function recordFavoriteChange(id: number, active: boolean, item?: MediaItem): void {
  const meta = readMeta();
  meta.favorites[String(id)] = active
    ? { active: true, updatedAt: Date.now(), item }
    : { active: false, updatedAt: Date.now() };
  writeMeta(meta);
}

export function recordContinueChange(id: number, active: boolean, item?: WatchProgressItem): void {
  const meta = readMeta();
  meta.continueWatching[String(id)] = active
    ? { active: true, updatedAt: item?.updatedAt || Date.now(), item }
    : { active: false, updatedAt: Date.now() };
  writeMeta(meta);
}

export function recordContinueClear(existingIds: number[]): void {
  const meta = readMeta();
  const now = Date.now();
  for (const id of existingIds) {
    meta.continueWatching[String(id)] = { active: false, updatedAt: now };
  }
  writeMeta(meta);
}

export function recordSettingsChange(): void {
  const meta = readMeta();
  meta.settingsUpdatedAt = Date.now();
  writeMeta(meta);
}

export function extractSyncableSettings(s: AppSettings): SyncableSettings {
  const { mobileGridCols: _m, fullscreenOrientation: _f, ...rest } = s;
  return rest;
}

function buildLocalPayload(snapshot: SyncAppSnapshot): { payload: SyncVaultPayload; meta: LocalSyncMeta } {
  const meta = readMeta();
  let mutated = false;
  const seedTs = 1;

  for (let i = 0; i < snapshot.myList.length; i++) {
    const it = snapshot.myList[i];
    const k = String(it.id);
    if (!meta.myList[k]) {
      meta.myList[k] = { active: true, updatedAt: seedTs + (snapshot.myList.length - i), item: it };
      mutated = true;
    } else if (meta.myList[k].active && !meta.myList[k].item) {
      meta.myList[k] = { ...meta.myList[k], item: it };
      mutated = true;
    }
  }

  for (let i = 0; i < snapshot.favorites.length; i++) {
    const it = snapshot.favorites[i];
    const k = String(it.id);
    if (!meta.favorites[k]) {
      meta.favorites[k] = {
        active: true,
        updatedAt: seedTs + (snapshot.favorites.length - i),
        item: it,
      };
      mutated = true;
    } else if (meta.favorites[k].active && !meta.favorites[k].item) {
      meta.favorites[k] = { ...meta.favorites[k], item: it };
      mutated = true;
    }
  }

  for (const it of snapshot.continueList) {
    const k = String(it.id);
    const existing = meta.continueWatching[k];
    if (!existing || (existing.active && (it.updatedAt || 0) >= existing.updatedAt)) {
      meta.continueWatching[k] = {
        active: true,
        updatedAt: it.updatedAt || Date.now(),
        item: it,
      };
      mutated = true;
    }
  }

  if (mutated) {
    writeMeta(meta);
  }

  const payload: SyncVaultPayload = {
    schema: 1,
    myList: meta.myList,
    favorites: meta.favorites,
    continueWatching: meta.continueWatching,
    episodeProgress: snapshot.episodeProgress,
    settings: {
      updatedAt: meta.settingsUpdatedAt,
      values: extractSyncableSettings(snapshot.settings),
    },
  };

  return { payload, meta };
}

function mergeLedger<T>(
  local: Record<string, SyncLedgerEntry<T>>,
  remote: Record<string, SyncLedgerEntry<T>> | undefined,
  maxActive: number,
  getOrderTs?: (item: T, fallback: number) => number
): { ledger: Record<string, SyncLedgerEntry<T>>; activeItems: T[] } {
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  const merged: Record<string, SyncLedgerEntry<T>> = {};
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);

  for (const k of keys) {
    const l = local?.[k];
    const r = remote?.[k];
    let winner: SyncLedgerEntry<T> | undefined;
    if (l && r) {
      if (r.updatedAt > l.updatedAt) {
        winner = r;
      } else if (l.updatedAt > r.updatedAt) {
        winner = l;
      } else {
        winner = r.active && !l.active ? r : l;
      }
    } else {
      winner = l || r;
    }
    if (!winner) continue;
    if (!winner.active && winner.updatedAt < cutoff) continue;
    if (winner.active && !winner.item) continue;
    merged[k] = winner;
  }

  const activeEntries = Object.entries(merged)
    .filter(([, v]) => v.active && v.item)
    .sort(([, a], [, b]) => {
      const ta = getOrderTs ? getOrderTs(a.item as T, a.updatedAt) : a.updatedAt;
      const tb = getOrderTs ? getOrderTs(b.item as T, b.updatedAt) : b.updatedAt;
      return tb - ta;
    })
    .slice(0, maxActive);

  const activeItems = activeEntries.map(([, v]) => v.item as T);
  return { ledger: merged, activeItems };
}

function mergeEpisodeProgress(
  local: EpisodeProgressMap,
  remote?: EpisodeProgressMap
): EpisodeProgressMap {
  const merged: EpisodeProgressMap = {};
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
  for (const k of keys) {
    const l = local?.[k];
    const r = remote?.[k];
    if (l && r) {
      merged[k] = (r.updatedAt || 0) >= (l.updatedAt || 0) ? r : l;
    } else if (l || r) {
      merged[k] = (l || r)!;
    }
  }
  const allKeys = Object.keys(merged);
  if (allKeys.length > 500) {
    allKeys
      .sort((a, b) => (merged[a]?.updatedAt || 0) - (merged[b]?.updatedAt || 0))
      .slice(0, allKeys.length - 500)
      .forEach((k) => {
        delete merged[k];
      });
  }
  return merged;
}

function mergePayloads(
  local: SyncVaultPayload,
  remote: SyncVaultPayload
): {
  mergedPayload: SyncVaultPayload;
  result: MergedSyncResult;
  nextSettingsUpdatedAt: number;
} {
  const myListRes = mergeLedger(local.myList, remote.myList, 100);
  const favRes = mergeLedger(local.favorites, remote.favorites, 200);
  const contRes = mergeLedger(
    local.continueWatching,
    remote.continueWatching,
    30,
    (it, fb) => it.updatedAt || fb
  );
  const epRes = mergeEpisodeProgress(local.episodeProgress, remote.episodeProgress);

  const localSetTs = local.settings?.updatedAt || 0;
  const remoteSetTs = remote.settings?.updatedAt || 0;
  const useRemoteSettings =
    Boolean(remote.settings?.values) && remoteSetTs > localSetTs;

  const mergedSettingsValues = useRemoteSettings
    ? { ...local.settings.values, ...remote.settings.values }
    : local.settings.values;
  const nextSettingsUpdatedAt = Math.max(localSetTs, remoteSetTs);

  const mergedPayload: SyncVaultPayload = {
    schema: 1,
    myList: myListRes.ledger,
    favorites: favRes.ledger,
    continueWatching: contRes.ledger,
    episodeProgress: epRes,
    settings: {
      updatedAt: nextSettingsUpdatedAt,
      values: mergedSettingsValues,
    },
  };

  return {
    mergedPayload,
    result: {
      myList: myListRes.activeItems,
      favorites: favRes.activeItems,
      continueList: contRes.activeItems,
      episodeProgress: epRes,
      settingsPatch: useRemoteSettings ? remote.settings.values : null,
    },
    nextSettingsUpdatedAt,
  };
}

async function deriveSecrets(syncKey: string): Promise<DerivedSecrets> {
  if (cachedSecrets && cachedSecrets.syncKey === syncKey) {
    return cachedSecrets;
  }
  const [idHash, authHash, aesRaw] = await Promise.all([
    sha256Bytes(`luma-vault-id:${syncKey}`),
    sha256Bytes(`luma-vault-auth:${syncKey}`),
    sha256Bytes(`luma-vault-aes:${syncKey}`),
  ]);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    aesRaw.buffer as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
  cachedSecrets = {
    syncKey,
    vaultId: toHex(idHash).slice(0, 40),
    authToken: toBase64Url(authHash),
    aesKey,
  };
  return cachedSecrets;
}

async function encryptPayload(
  aesKey: CryptoKey,
  payload: SyncVaultPayload
): Promise<{ iv: string; ciphertext: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    plain
  );
  return {
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

async function decryptPayload(
  aesKey: CryptoKey,
  ivB64: string,
  cipherB64: string
): Promise<SyncVaultPayload | null> {
  try {
    const iv = fromBase64(ivB64);
    const cipher = fromBase64(cipherB64);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      aesKey,
      cipher.buffer as ArrayBuffer
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as SyncVaultPayload;
    if (!parsed || parsed.schema !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function runSyncOnce(
  getSnapshot: () => SyncAppSnapshot,
  applyMerged: (res: MergedSyncResult) => void
): Promise<boolean> {
  const syncKey = getSyncKey();
  if (syncKey.length < 24 || typeof crypto === 'undefined' || !crypto.subtle) {
    return false;
  }

  const secrets = await deriveSecrets(syncKey);
  const vaultUrl = `${WATCH_PARTY_BASE_URL}/api/sync/vault/${secrets.vaultId}`;
  const headers = {
    Authorization: `Bearer ${secrets.authToken}`,
  };

  const getResp = await fetch(vaultUrl, { method: 'GET', headers });
  if (!getResp.ok) return false;
  const remoteMeta = (await getResp.json()) as {
    exists?: boolean;
    version?: number;
    iv?: string;
    ciphertext?: string;
  };

  const { payload: localPayload, meta } = buildLocalPayload(getSnapshot());
  let workingPayload = localPayload;
  let remotePayload: SyncVaultPayload | null = null;
  let remoteVersion = typeof remoteMeta.version === 'number' ? remoteMeta.version : 0;

  if (remoteMeta.exists && remoteMeta.iv && remoteMeta.ciphertext) {
    remotePayload = await decryptPayload(secrets.aesKey, remoteMeta.iv, remoteMeta.ciphertext);
    if (remotePayload) {
      const merged = mergePayloads(localPayload, remotePayload);
      workingPayload = merged.mergedPayload;
      meta.myList = workingPayload.myList;
      meta.favorites = workingPayload.favorites;
      meta.continueWatching = workingPayload.continueWatching;
      meta.settingsUpdatedAt = merged.nextSettingsUpdatedAt;
      meta.vaultVersion = remoteVersion;
      writeMeta(meta);
      applyMerged(merged.result);
    }
  }

  const needsPush =
    !remotePayload || JSON.stringify(workingPayload) !== JSON.stringify(remotePayload);

  if (!needsPush) {
    return true;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const encrypted = await encryptPayload(secrets.aesKey, workingPayload);
    const putResp = await fetch(vaultUrl, {
      method: 'PUT',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'X-Device-Id': getOrCreatePeerId(),
      },
      body: JSON.stringify({
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext,
        expectedVersion: remoteVersion,
      }),
    });

    if (putResp.ok) {
      const res = (await putResp.json()) as { version?: number };
      meta.vaultVersion = typeof res.version === 'number' ? res.version : remoteVersion + 1;
      writeMeta(meta);
      return true;
    }

    if (putResp.status === 409) {
      const conflict = (await putResp.json()) as {
        version?: number;
        iv?: string;
        ciphertext?: string;
      };
      remoteVersion = typeof conflict.version === 'number' ? conflict.version : remoteVersion;
      if (conflict.iv && conflict.ciphertext) {
        const latestRemote = await decryptPayload(secrets.aesKey, conflict.iv, conflict.ciphertext);
        if (latestRemote) {
          const merged = mergePayloads(workingPayload, latestRemote);
          workingPayload = merged.mergedPayload;
          meta.myList = workingPayload.myList;
          meta.favorites = workingPayload.favorites;
          meta.continueWatching = workingPayload.continueWatching;
          meta.settingsUpdatedAt = merged.nextSettingsUpdatedAt;
          meta.vaultVersion = remoteVersion;
          writeMeta(meta);
          applyMerged(merged.result);
          continue;
        }
      }
    }
    return false;
  }

  return false;
}

export function performCloudSync(
  getSnapshot: () => SyncAppSnapshot,
  applyMerged: (res: MergedSyncResult) => void
): Promise<boolean> {
  if (!isDeviceSynced()) return Promise.resolve(false);
  if (syncInFlight) {
    syncPendingAgain = true;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      const ok = await runSyncOnce(getSnapshot, applyMerged);
      return ok;
    } catch {
      return false;
    } finally {
      syncInFlight = null;
      if (syncPendingAgain) {
        syncPendingAgain = false;
        void performCloudSync(getSnapshot, applyMerged);
      }
    }
  })();

  return syncInFlight;
}

export async function createPairingCode(
  getSnapshot: () => SyncAppSnapshot,
  applyMerged: (res: MergedSyncResult) => void
): Promise<{ code: string; formattedCode: string; expiresAt: number }> {
  let syncKey = getSyncKey();
  if (syncKey.length < 24) {
    syncKey = generateSyncKey();
    saveSyncKey(syncKey);
  }

  // Push current encrypted state first so the newly paired device receives it immediately.
  await performCloudSync(getSnapshot, applyMerged);

  const resp = await fetch(`${WATCH_PARTY_BASE_URL}/api/sync/pair/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ syncKey }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    formattedCode?: string;
    expiresAt?: number;
    error?: string;
  };
  if (!resp.ok || !data.code || !data.formattedCode) {
    throw new Error(data.error || 'Impossibile generare il codice di collegamento');
  }
  return {
    code: data.code,
    formattedCode: data.formattedCode,
    expiresAt: data.expiresAt || Date.now() + 5 * 60 * 1000,
  };
}

export async function claimPairingCode(
  rawCode: string,
  getSnapshot: () => SyncAppSnapshot,
  applyMerged: (res: MergedSyncResult) => void
): Promise<boolean> {
  const clean = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (clean.length !== 6) {
    throw new Error('Inserisci un codice valido di 6 caratteri');
  }

  const resp = await fetch(`${WATCH_PARTY_BASE_URL}/api/sync/pair/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: clean }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    syncKey?: string;
    error?: string;
  };
  if (!resp.ok || !data.syncKey) {
    throw new Error(data.error || 'Codice non valido o scaduto');
  }

  saveSyncKey(data.syncKey);
  const meta = readMeta();
  meta.vaultVersion = 0;
  writeMeta(meta);

  await performCloudSync(getSnapshot, applyMerged);
  return true;
}

export function subscribeCloudSyncEvents(callbacks: {
  onVaultUpdated: () => void;
  onDevicePaired: () => void;
}): () => void {
  const syncKey = getSyncKey();
  if (syncKey.length < 24 || typeof WebSocket === 'undefined' || typeof crypto === 'undefined' || !crypto.subtle) {
    return () => {};
  }

  let disposed = false;
  let ws: WebSocket | null = null;
  let pingTimer: number | null = null;
  let reconnectTimer: number | null = null;
  let backoffMs = 2000;

  const clearTimers = () => {
    if (pingTimer) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = async () => {
    if (disposed || getSyncKey() !== syncKey) return;
    try {
      const secrets = await deriveSecrets(syncKey);
      if (disposed) return;
      const wsBase = WATCH_PARTY_BASE_URL.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
      const url = new URL(`${wsBase}/ws/sync/vault/${secrets.vaultId}`);
      url.searchParams.set('token', secrets.authToken);
      url.searchParams.set('deviceId', getOrCreatePeerId());

      const socket = new WebSocket(url.toString());
      ws = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        backoffMs = 2000;
        clearTimers();
        pingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send('ping');
          }
        }, 30_000);
      };

      socket.onmessage = (ev) => {
        if (typeof ev.data !== 'string' || ev.data === 'pong') return;
        try {
          const msg = JSON.parse(ev.data) as { type?: string; version?: number };
          if (msg.type === 'vault_updated') {
            callbacks.onVaultUpdated();
          } else if (msg.type === 'device_paired') {
            callbacks.onDevicePaired();
            callbacks.onVaultUpdated();
          } else if (msg.type === 'sync_ready' && typeof msg.version === 'number') {
            const localVer = readMeta().vaultVersion;
            if (msg.version > localVer) {
              callbacks.onVaultUpdated();
            }
          }
        } catch {
        }
      };

      socket.onclose = () => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (disposed || getSyncKey() !== syncKey) return;
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          backoffMs = Math.min(15_000, backoffMs * 2);
          void connect();
        }, backoffMs);
      };

      socket.onerror = () => {
        try {
          socket.close();
        } catch {
        }
      };
    } catch {
    }
  };

  void connect();

  return () => {
    disposed = true;
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch {
      }
      ws = null;
    }
  };
}
