import { DurableObject } from "cloudflare:workers";
import { handleSocialDoFetch, handleSocialWorkerRoute, initSocialTables } from "./social.js";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PEER_COLORS = [
  "#ff6b6b",
  "#4ecdc4",
  "#ffd166",
  "#a78bfa",
  "#60a5fa",
  "#f472b6",
  "#34d399",
  "#fb923c",
];

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResponse(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(origin),
    },
  });
}

function generateRoomCode(length = 5) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

function sanitizeCode(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

function sanitizeName(raw) {
  const cleaned = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 22);
  return cleaned || "Ospite";
}

function sanitizeAvatar(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("https://") && s.length <= 320) return s;
  if (
    s.length <= 28_000 &&
    /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s)
  ) {
    return s;
  }
  return "";
}

function sanitizeColor(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  return "";
}

function sanitizeVaultId(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (/^[a-f0-9]{16,64}$/.test(s)) return s;
  return "";
}

function extractBearerToken(request) {
  const h = request.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return "";
  const token = h.slice(7).trim();
  return token.length >= 16 && token.length <= 128 ? token : "";
}

async function sha256Hex(input) {
  const data = new TextEncoder().encode(String(input || ""));
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function pickColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PEER_COLORS[hash % PEER_COLORS.length];
}

export class WatchPartyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this._handledSockets = new WeakSet();
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          code TEXT NOT NULL,
          host_id TEXT NOT NULL,
          allow_all_controls INTEGER NOT NULL DEFAULT 0,
          media_json TEXT NOT NULL,
          playing INTEGER NOT NULL DEFAULT 0,
          position REAL NOT NULL DEFAULT 0,
          playback_rate REAL NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          peer_id TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          avatar TEXT NOT NULL DEFAULT '',
          text TEXT NOT NULL,
          is_system INTEGER NOT NULL DEFAULT 0,
          reply_json TEXT,
          reactions_json TEXT NOT NULL DEFAULT '{}',
          seen_json TEXT NOT NULL DEFAULT '[]',
          ts INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS room_peers (
          peer_id TEXT PRIMARY KEY,
          first_joined_at INTEGER NOT NULL,
          announced_left INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS pending_disconnects (
          peer_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          avatar TEXT NOT NULL DEFAULT '',
          joined_at INTEGER NOT NULL,
          grace_until INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS room_avatars (
          peer_id TEXT PRIMARY KEY,
          avatar TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_pair (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          sync_key TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_vault (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          auth_hash TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          iv TEXT NOT NULL,
          ciphertext TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_rl (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          window_start INTEGER NOT NULL,
          attempts INTEGER NOT NULL
        );
      `);
      initSocialTables(this.ctx.storage.sql);
      // Safe migrations for any already-initialized DO SQLite tables
      try {
        this.ctx.storage.sql.exec("ALTER TABLE chat_messages ADD COLUMN reply_json TEXT");
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(
          "ALTER TABLE chat_messages ADD COLUMN reactions_json TEXT NOT NULL DEFAULT '{}'"
        );
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(
          "ALTER TABLE chat_messages ADD COLUMN seen_json TEXT NOT NULL DEFAULT '[]'"
        );
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(
          "ALTER TABLE chat_messages ADD COLUMN avatar TEXT NOT NULL DEFAULT ''"
        );
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(
          "ALTER TABLE room_peers ADD COLUMN announced_left INTEGER NOT NULL DEFAULT 0"
        );
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(
          "ALTER TABLE room_state ADD COLUMN empty_expire_at INTEGER"
        );
      } catch {
        // column already exists
      }
      // Handle keepalive pings at the Cloudflare edge without waking the DO from hibernation
      this.ctx.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair("ping", "pong")
      );
    });
  }

  getRoomRow() {
    const rows = this.ctx.storage.sql
      .exec("SELECT * FROM room_state WHERE id = 1")
      .toArray();
    if (!rows.length) return null;
    const r = rows[0];
    let media = null;
    try {
      media = JSON.parse(r.media_json);
    } catch {
      media = null;
    }
    return {
      code: r.code,
      hostId: r.host_id,
      allowAllControls: Boolean(r.allow_all_controls),
      media,
      playing: Boolean(r.playing),
      position: Number(r.position) || 0,
      playbackRate: Number(r.playback_rate) || 1,
      updatedAt: Number(r.updated_at) || Date.now(),
      createdAt: Number(r.created_at) || Date.now(),
    };
  }

  getChatHistory() {
    const rows = this.ctx.storage.sql
      .exec(
        "SELECT id, peer_id, name, color, avatar, text, is_system, reply_json, reactions_json, seen_json, ts FROM chat_messages ORDER BY ts DESC LIMIT 50"
      )
      .toArray();
    return rows.reverse().map((m) => {
      let replyTo = undefined;
      let reactions = {};
      let seenBy = [];
      try {
        if (m.reply_json) replyTo = JSON.parse(m.reply_json);
      } catch {
        replyTo = undefined;
      }
      try {
        if (m.reactions_json) reactions = JSON.parse(m.reactions_json);
      } catch {
        reactions = {};
      }
      try {
        if (m.seen_json) {
          const parsed = JSON.parse(m.seen_json);
          if (Array.isArray(parsed)) seenBy = parsed;
        }
      } catch {
        seenBy = [];
      }
      return {
        id: m.id,
        peerId: m.peer_id,
        name: m.name,
        color: m.color,
        avatar: m.avatar || "",
        text: m.text,
        system: Boolean(m.is_system),
        replyTo,
        reactions,
        seenBy,
        ts: Number(m.ts),
      };
    });
  }

  appendChat(msg) {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO chat_messages (id, peer_id, name, color, avatar, text, is_system, reply_json, reactions_json, seen_json, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      msg.id,
      msg.peerId,
      msg.name,
      msg.color,
      msg.avatar || "",
      msg.text,
      msg.system ? 1 : 0,
      msg.replyTo ? JSON.stringify(msg.replyTo) : null,
      JSON.stringify(msg.reactions || {}),
      JSON.stringify(Array.isArray(msg.seenBy) ? msg.seenBy : []),
      msg.ts
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY ts DESC LIMIT 50)"
    );
  }

  getCustomAvatarMap() {
    const out = new Map();
    const rows = this.ctx.storage.sql
      .exec("SELECT peer_id, avatar FROM room_avatars")
      .toArray();
    for (const r of rows) {
      if (r.peer_id && r.avatar) {
        out.set(String(r.peer_id), String(r.avatar));
      }
    }
    return out;
  }

  getPeerAvatar(peerId, fallbackAvatar = "") {
    const rows = this.ctx.storage.sql
      .exec("SELECT avatar FROM room_avatars WHERE peer_id = ? LIMIT 1", peerId)
      .toArray();
    if (rows.length && rows[0].avatar) return String(rows[0].avatar);
    return fallbackAvatar || "";
  }

  getMembers(hostId, includePending = true) {
    const customAvatars = this.getCustomAvatarMap();
    const map = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment();
      if (!att || !att.peerId || att.kind === "sync" || att.kind === "social") continue;
      map.set(att.peerId, {
        peerId: att.peerId,
        name: att.name,
        color: att.color,
        avatar: customAvatars.get(att.peerId) || att.avatar || "",
        joinedAt: att.joinedAt,
        isHost: att.peerId === hostId,
      });
    }
    if (includePending) {
      const now = Date.now();
      const pendingRows = this.ctx.storage.sql
        .exec(
          "SELECT peer_id, name, color, avatar, joined_at FROM pending_disconnects WHERE grace_until > ?",
          now
        )
        .toArray();
      for (const p of pendingRows) {
        if (!map.has(p.peer_id)) {
          map.set(p.peer_id, {
            peerId: p.peer_id,
            name: p.name,
            color: p.color,
            avatar: customAvatars.get(p.peer_id) || p.avatar || "",
            joinedAt: Number(p.joined_at) || now,
            isHost: p.peer_id === hostId,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.joinedAt - b.joinedAt);
  }

  hasActiveSocketForPeer(peerId, excludeWs = null) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue;
      const att = ws.deserializeAttachment();
      if (att && att.kind !== "sync" && att.kind !== "social" && att.peerId === peerId) {
        return true;
      }
    }
    return false;
  }

  async scheduleNextAlarm() {
    const candidates = [];
    const pdRows = this.ctx.storage.sql
      .exec("SELECT MIN(grace_until) AS next_at FROM pending_disconnects")
      .toArray();
    if (pdRows.length && pdRows[0].next_at) {
      candidates.push(Number(pdRows[0].next_at));
    }
    const spRows = this.ctx.storage.sql
      .exec("SELECT MIN(expires_at) AS next_at FROM sync_pair")
      .toArray();
    if (spRows.length && spRows[0].next_at) {
      candidates.push(Number(spRows[0].next_at));
    }
    const rsRows = this.ctx.storage.sql
      .exec("SELECT empty_expire_at FROM room_state WHERE id = 1")
      .toArray();
    if (rsRows.length && rsRows[0].empty_expire_at) {
      candidates.push(Number(rsRows[0].empty_expire_at));
    }
    if (candidates.length > 0) {
      const earliest = Math.min(...candidates);
      await this.ctx.storage.setAlarm(earliest);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  broadcast(payload, excludeWs = null) {
    const encoded = JSON.stringify(payload);
    for (const client of this.ctx.getWebSockets()) {
      if (client === excludeWs) continue;
      const att = client.deserializeAttachment();
      if (att && (att.kind === "sync" || att.kind === "social")) continue;
      try {
        client.send(encoded);
      } catch {
        // ignore broken socket
      }
    }
  }

  broadcastSync(payload, excludeDeviceId = "") {
    const encoded = JSON.stringify(payload);
    for (const client of this.ctx.getWebSockets()) {
      const att = client.deserializeAttachment();
      if (!att || att.kind !== "sync") continue;
      if (excludeDeviceId && att.deviceId === excludeDeviceId) continue;
      try {
        client.send(encoded);
      } catch {
      }
    }
  }

  async finalizePeerLeave(peerId, name, excludeWs = null) {
    this.ctx.storage.sql.exec("DELETE FROM pending_disconnects WHERE peer_id = ?", peerId);
    if (this.hasActiveSocketForPeer(peerId, excludeWs)) return;

    const room = this.getRoomRow();
    if (!room) return;

    const now = Date.now();
    this.ctx.storage.sql.exec(
      "UPDATE room_peers SET announced_left = 1 WHERE peer_id = ?",
      peerId
    );

    const remaining = this.getMembers(room.hostId, true).filter((m) => m.peerId !== peerId);

    if (remaining.length === 0) {
      this.ctx.storage.sql.exec(
        "UPDATE room_state SET empty_expire_at = ? WHERE id = 1",
        now + 2 * 60 * 60 * 1000
      );
      await this.scheduleNextAlarm();
      return;
    }

    let nextHostId = room.hostId;
    if (peerId === room.hostId) {
      nextHostId = remaining[0].peerId;
      this.ctx.storage.sql.exec("UPDATE room_state SET host_id = ? WHERE id = 1", nextHostId);
    }

    const updatedMembers = remaining.map((m) => ({
      ...m,
      isHost: m.peerId === nextHostId,
    }));

    this.broadcast({ type: "members", hostId: nextHostId, members: updatedMembers }, excludeWs);
    this.broadcast({ type: "typing", peerId, name, isTyping: false }, excludeWs);

    const leaveMsg = {
      id: `sys-${now}-${Math.random().toString(36).slice(2, 7)}`,
      peerId: "system",
      name: "Sistema",
      color: "#9ca3af",
      text:
        nextHostId !== room.hostId
          ? `${name} ha lasciato la stanza · ${remaining[0].name} è ora l'host`
          : `${name} ha lasciato la stanza`,
      system: true,
      reactions: {},
      ts: now,
    };
    this.appendChat(leaveMsg);
    this.broadcast({ type: "chat", message: leaveMsg }, excludeWs);
    await this.scheduleNextAlarm();
  }

  async alarm() {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM sync_pair WHERE expires_at <= ?", now);

    // Finalize any peers whose disconnect grace period expired without reconnecting
    const expiredPeers = this.ctx.storage.sql
      .exec(
        "SELECT peer_id, name FROM pending_disconnects WHERE grace_until <= ?",
        now
      )
      .toArray();
    for (const p of expiredPeers) {
      await this.finalizePeerLeave(String(p.peer_id), String(p.name), null);
    }

    const hasPartySockets = this.ctx
      .getWebSockets()
      .some((w) => {
        const k = w.deserializeAttachment()?.kind;
        return k !== "sync" && k !== "social";
      });
    const hasPending =
      this.ctx.storage.sql.exec("SELECT 1 FROM pending_disconnects LIMIT 1").toArray().length > 0;

    if (!hasPartySockets && !hasPending) {
      const rsRows = this.ctx.storage.sql
        .exec("SELECT empty_expire_at FROM room_state WHERE id = 1")
        .toArray();
      if (rsRows.length && rsRows[0].empty_expire_at && Number(rsRows[0].empty_expire_at) <= now) {
        this.ctx.storage.sql.exec(
          "DELETE FROM room_state; DELETE FROM chat_messages; DELETE FROM room_peers; DELETE FROM pending_disconnects; DELETE FROM room_avatars;"
        );
      }
    }

    await this.scheduleNextAlarm();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "*";

    if (request.method === "POST" && url.pathname === "/sync-rl") {
      const now = Date.now();
      const windowMs = 60_000;
      const maxAttempts = 12;
      const rows = this.ctx.storage.sql
        .exec("SELECT window_start, attempts FROM sync_rl WHERE id = 1")
        .toArray();
      if (!rows.length || now - Number(rows[0].window_start) >= windowMs) {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO sync_rl (id, window_start, attempts) VALUES (1, ?, 1)",
          now
        );
        return jsonResponse({ allowed: true }, 200, origin);
      }
      const nextAttempts = Number(rows[0].attempts) + 1;
      this.ctx.storage.sql.exec("UPDATE sync_rl SET attempts = ? WHERE id = 1", nextAttempts);
      if (nextAttempts > maxAttempts) {
        return jsonResponse({ allowed: false }, 429, origin);
      }
      return jsonResponse({ allowed: true }, 200, origin);
    }

    if (request.method === "POST" && url.pathname === "/sync-pair/init") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Payload non valido" }, 400, origin);
      }
      const syncKey = String(body.syncKey || "").trim();
      if (syncKey.length < 24 || syncKey.length > 128) {
        return jsonResponse({ error: "Chiave sync non valida" }, 400, origin);
      }
      const now = Date.now();
      const expiresAt = now + 5 * 60 * 1000;
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO sync_pair (id, sync_key, expires_at) VALUES (1, ?, ?)",
        syncKey,
        expiresAt
      );
      await this.ctx.storage.setAlarm(expiresAt);
      return jsonResponse({ ok: true, expiresAt }, 201, origin);
    }

    if (request.method === "POST" && url.pathname === "/sync-pair/claim") {
      const now = Date.now();
      const rows = this.ctx.storage.sql
        .exec("SELECT sync_key, expires_at FROM sync_pair WHERE id = 1")
        .toArray();
      if (!rows.length) {
        return jsonResponse({ error: "Codice non valido o già utilizzato" }, 404, origin);
      }
      const row = rows[0];
      this.ctx.storage.sql.exec("DELETE FROM sync_pair");
      await this.ctx.storage.deleteAlarm();
      if (Number(row.expires_at) <= now) {
        return jsonResponse({ error: "Codice scaduto" }, 404, origin);
      }
      return jsonResponse({ ok: true, syncKey: String(row.sync_key) }, 200, origin);
    }

    if (url.pathname === "/sync-vault/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      const token = String(url.searchParams.get("token") || "").trim();
      if (token.length < 16 || token.length > 128) {
        return jsonResponse({ error: "Token mancante" }, 401, origin);
      }
      const authHash = await sha256Hex(token);
      const rows = this.ctx.storage.sql
        .exec("SELECT auth_hash, version FROM sync_vault WHERE id = 1")
        .toArray();
      if (rows.length && String(rows[0].auth_hash) !== authHash) {
        return jsonResponse({ error: "Non autorizzato" }, 403, origin);
      }
      const deviceId = String(url.searchParams.get("deviceId") || "").slice(0, 64);
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ kind: "sync", deviceId });
      server.send(
        JSON.stringify({
          type: "sync_ready",
          version: rows.length ? Number(rows[0].version) : 0,
        })
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST" && url.pathname === "/sync-vault/paired") {
      this.broadcastSync({ type: "device_paired", ts: Date.now() });
      return jsonResponse({ ok: true }, 200, origin);
    }

    if (url.pathname === "/sync-vault") {
      const token = extractBearerToken(request);
      if (!token) {
        return jsonResponse({ error: "Token mancante" }, 401, origin);
      }
      const authHash = await sha256Hex(token);

      if (request.method === "GET") {
        const rows = this.ctx.storage.sql
          .exec("SELECT auth_hash, version, iv, ciphertext, updated_at FROM sync_vault WHERE id = 1")
          .toArray();
        if (!rows.length) {
          return jsonResponse({ exists: false, version: 0 }, 200, origin);
        }
        const row = rows[0];
        if (String(row.auth_hash) !== authHash) {
          return jsonResponse({ error: "Non autorizzato" }, 403, origin);
        }
        return jsonResponse(
          {
            exists: true,
            version: Number(row.version),
            iv: String(row.iv),
            ciphertext: String(row.ciphertext),
            updatedAt: Number(row.updated_at),
          },
          200,
          origin
        );
      }

      if (request.method === "PUT") {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: "JSON non valido" }, 400, origin);
        }
        const iv = String(body.iv || "").trim();
        const ciphertext = String(body.ciphertext || "").trim();
        const expectedVersion = Number.isInteger(body.expectedVersion) ? body.expectedVersion : 0;
        if (!iv || iv.length > 64 || !ciphertext || ciphertext.length > 524_288) {
          return jsonResponse({ error: "Dati sync non validi" }, 400, origin);
        }

        const deviceId = String(request.headers.get("X-Device-Id") || "").slice(0, 64);
        const now = Date.now();
        const rows = this.ctx.storage.sql
          .exec("SELECT auth_hash, version, iv, ciphertext, updated_at FROM sync_vault WHERE id = 1")
          .toArray();

        if (!rows.length) {
          this.ctx.storage.sql.exec(
            "INSERT INTO sync_vault (id, auth_hash, version, iv, ciphertext, updated_at) VALUES (1, ?, 1, ?, ?, ?)",
            authHash,
            iv,
            ciphertext,
            now
          );
          this.broadcastSync({ type: "vault_updated", version: 1, updatedAt: now }, deviceId);
          return jsonResponse({ ok: true, version: 1, updatedAt: now }, 200, origin);
        }

        const row = rows[0];
        if (String(row.auth_hash) !== authHash) {
          return jsonResponse({ error: "Non autorizzato" }, 403, origin);
        }

        const currentVersion = Number(row.version);
        if (expectedVersion !== currentVersion) {
          return jsonResponse(
            {
              conflict: true,
              version: currentVersion,
              iv: String(row.iv),
              ciphertext: String(row.ciphertext),
              updatedAt: Number(row.updated_at),
            },
            409,
            origin
          );
        }

        const nextVersion = currentVersion + 1;
        this.ctx.storage.sql.exec(
          "UPDATE sync_vault SET version = ?, iv = ?, ciphertext = ?, updated_at = ? WHERE id = 1",
          nextVersion,
          iv,
          ciphertext,
          now
        );
        this.broadcastSync({ type: "vault_updated", version: nextVersion, updatedAt: now }, deviceId);
        return jsonResponse({ ok: true, version: nextVersion, updatedAt: now }, 200, origin);
      }

      return jsonResponse({ error: "Metodo non supportato" }, 405, origin);
    }

    if (request.method === "POST" && url.pathname === "/init") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Payload non valido" }, 400, origin);
      }

      const code = sanitizeCode(body.code);
      const hostId = String(body.hostId || crypto.randomUUID()).slice(0, 64);
      const allowAllControls = Boolean(body.allowAllControls);
      const media = body.media;
      const initialPosition =
        Number.isFinite(body.initialPosition) && body.initialPosition >= 0
          ? Number(body.initialPosition)
          : 0;

      if (!code || !media || !media.titleId || !media.titleName) {
        return jsonResponse({ error: "Dati stanza incompleti" }, 400, origin);
      }

      if (body.ifNotExists) {
        const existingRoom = this.getRoomRow();
        if (existingRoom) {
          const activeMembers = this.getMembers(existingRoom.hostId, true);
          const isRecentRoom = Date.now() - existingRoom.createdAt < 2 * 60 * 60 * 1000;
          if (activeMembers.length > 0 || isRecentRoom) {
            return jsonResponse({ error: "Codice stanza già in uso", collision: true }, 409, origin);
          }
        }
      }

      const now = Date.now();
      this.ctx.storage.sql.exec("DELETE FROM chat_messages; DELETE FROM room_peers; DELETE FROM pending_disconnects; DELETE FROM room_avatars;");
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO room_state
         (id, code, host_id, allow_all_controls, media_json, playing, position, playback_rate, updated_at, created_at, empty_expire_at)
         VALUES (1, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?)`,
        code,
        hostId,
        allowAllControls ? 1 : 0,
        JSON.stringify(media),
        initialPosition,
        now,
        now,
        now + 4 * 60 * 60 * 1000
      );

      await this.scheduleNextAlarm();

      const room = this.getRoomRow();
      return jsonResponse({ ok: true, code, hostId, room }, 201, origin);
    }

    if (request.method === "GET" && url.pathname === "/info") {
      const room = this.getRoomRow();
      if (!room) {
        return jsonResponse({ exists: false, error: "Stanza non trovata o scaduta" }, 404, origin);
      }
      const members = this.getMembers(room.hostId);
      return jsonResponse(
        {
          exists: true,
          room,
          membersCount: members.length,
          serverTime: Date.now(),
        },
        200,
        origin
      );
    }

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }

      const room = this.getRoomRow();
      if (!room) {
        return jsonResponse({ error: "Stanza non trovata" }, 404, origin);
      }

      const peerId = String(url.searchParams.get("peerId") || crypto.randomUUID()).slice(0, 64);
      const name = sanitizeName(url.searchParams.get("name"));
      const avatar = sanitizeAvatar(url.searchParams.get("avatar"));
      const color = sanitizeColor(url.searchParams.get("color")) || pickColor(peerId + name);
      const now = Date.now();

      let hadExistingSocket = false;
      for (const existing of this.ctx.getWebSockets()) {
        const att = existing.deserializeAttachment();
        if (att && att.kind !== "sync" && att.peerId === peerId) {
          hadExistingSocket = true;
          try {
            existing.close(1000, "reconnected");
          } catch {
            // ignore
          }
        }
      }

      const pendingRows = this.ctx.storage.sql
        .exec("SELECT joined_at FROM pending_disconnects WHERE peer_id = ? LIMIT 1", peerId)
        .toArray();
      const wasPendingDisconnect = pendingRows.length > 0;
      const preservedJoinedAt = wasPendingDisconnect ? Number(pendingRows[0].joined_at) || now : now;
      if (wasPendingDisconnect) {
        this.ctx.storage.sql.exec("DELETE FROM pending_disconnects WHERE peer_id = ?", peerId);
      }

      const visitedRows = this.ctx.storage.sql
        .exec("SELECT first_joined_at, announced_left FROM room_peers WHERE peer_id = ? LIMIT 1", peerId)
        .toArray();
      const hasVisited = visitedRows.length > 0;
      const hadAnnouncedLeave = hasVisited && Boolean(visitedRows[0].announced_left);

      if (!hasVisited) {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO room_peers (peer_id, first_joined_at, announced_left) VALUES (?, ?, 0)",
          peerId,
          now
        );
      } else {
        this.ctx.storage.sql.exec(
          "UPDATE room_peers SET announced_left = 0 WHERE peer_id = ?",
          peerId
        );
      }

      // Clear empty room expiration since someone is active
      this.ctx.storage.sql.exec("UPDATE room_state SET empty_expire_at = NULL WHERE id = 1");

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        peerId,
        name,
        color,
        avatar,
        joinedAt: hasVisited ? Number(visitedRows[0].first_joined_at) || preservedJoinedAt : preservedJoinedAt,
      });

      await this.scheduleNextAlarm();

      let currentHostId = room.hostId;
      const members = this.getMembers(currentHostId);
      const hostConnected = members.some((m) => m.peerId === currentHostId);
      if (!hostConnected && members.length === 1 && now - room.createdAt > 15_000) {
        currentHostId = peerId;
        this.ctx.storage.sql.exec("UPDATE room_state SET host_id = ? WHERE id = 1", currentHostId);
        room.hostId = currentHostId;
      }

      const updatedMembers = this.getMembers(currentHostId);

      // Silent reconnect for brief network blips, Cloudflare DO isolate recycles, or socket swaps:
      // only announce "si è riconnesso" if the room actually saw them leave, or "si è unito" on first join.
      const isSilentReconnect =
        wasPendingDisconnect || hadExistingSocket || (hasVisited && !hadAnnouncedLeave);
      const shouldAnnounce =
        !isSilentReconnect &&
        (hadAnnouncedLeave || !(peerId === room.hostId && updatedMembers.length === 1));
      let joinMsg = null;
      if (shouldAnnounce) {
        joinMsg = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 7)}`,
          peerId: "system",
          name: "Sistema",
          color: "#9ca3af",
          text: hadAnnouncedLeave ? `${name} si è riconnesso` : `${name} si è unito alla stanza`,
          system: true,
          reactions: {},
          seenBy: [],
          ts: now,
        };
        this.appendChat(joinMsg);
      }

      const chat = this.getChatHistory();
      const roomAvatars = Object.fromEntries(this.getCustomAvatarMap());

      server.send(
        JSON.stringify({
          type: "room_state",
          code: room.code,
          hostId: currentHostId,
          allowAllControls: room.allowAllControls,
          media: room.media,
          playing: room.playing,
          position: room.position,
          playbackRate: room.playbackRate,
          updatedAt: room.updatedAt,
          serverTime: Date.now(),
          members: updatedMembers,
          roomAvatars,
          chat,
        })
      );

      this.broadcast({ type: "members", hostId: currentHostId, members: updatedMembers }, server);
      if (joinMsg) {
        this.broadcast({ type: "chat", message: joinMsg }, server);
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    const socialResp = await handleSocialDoFetch(this.ctx, this.env, request, url, origin);
    if (socialResp) return socialResp;

    return new Response("Not found", { status: 404 });
  }

  async webSocketMessage(ws, rawMessage) {
    if (typeof rawMessage !== "string") return;
    if (rawMessage === "ping") {
      ws.send("pong");
      return;
    }

    let msg;
    try {
      msg = JSON.parse(rawMessage);
    } catch {
      return;
    }

    const att = ws.deserializeAttachment();
    if (!att || !att.peerId || att.kind === "sync" || att.kind === "social") return;

    const room = this.getRoomRow();
    if (!room) return;

    const now = Date.now();

    if (msg.type === "sync") {
      const canControl = att.peerId === room.hostId || room.allowAllControls;
      if (!canControl) {
        ws.send(
          JSON.stringify({
            type: "permission_denied",
            message: "Solo l'host può controllare la riproduzione",
          })
        );
        ws.send(
          JSON.stringify({
            type: "sync",
            action: "resync",
            playing: room.playing,
            position: room.position,
            playbackRate: room.playbackRate,
            updatedAt: room.updatedAt,
            serverTime: now,
            byPeerId: room.hostId,
            byName: "Host",
            media: room.media,
          })
        );
        return;
      }

      const action = String(msg.action || "seek");
      const playing =
        typeof msg.playing === "boolean"
          ? msg.playing
          : action === "play"
            ? true
            : action === "pause"
              ? false
              : room.playing;
      const position =
        Number.isFinite(msg.position) && msg.position >= 0 ? Number(msg.position) : room.position;
      const playbackRate =
        Number.isFinite(msg.playbackRate) && msg.playbackRate >= 0.25 && msg.playbackRate <= 4
          ? Number(msg.playbackRate)
          : room.playbackRate;
      const nextMedia =
        action === "episode" && msg.media && msg.media.titleId ? msg.media : room.media;

      this.ctx.storage.sql.exec(
        `UPDATE room_state
         SET playing = ?, position = ?, playback_rate = ?, media_json = ?, updated_at = ?
         WHERE id = 1`,
        playing ? 1 : 0,
        position,
        playbackRate,
        JSON.stringify(nextMedia),
        now
      );

      this.broadcast(
        {
          type: "sync",
          action,
          playing,
          position,
          playbackRate,
          updatedAt: now,
          serverTime: now,
          byPeerId: att.peerId,
          byName: att.name,
          media: nextMedia,
        },
        ws
      );

      if (action === "episode" && nextMedia?.episode?.number) {
        const epMsg = {
          id: `sys-${now}-${Math.random().toString(36).slice(2, 7)}`,
          peerId: "system",
          name: "Sistema",
          color: "#9ca3af",
          text: `${att.name} ha avviato Ep. ${nextMedia.episode.number}`,
          system: true,
          reactions: {},
          ts: now,
        };
        this.appendChat(epMsg);
        this.broadcast({ type: "chat", message: epMsg });
      }
      return;
    }

    if (msg.type === "set_avatar") {
      const nextAvatar = sanitizeAvatar(msg.avatar);
      if (nextAvatar) {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO room_avatars (peer_id, avatar) VALUES (?, ?)",
          att.peerId,
          nextAvatar
        );
      } else {
        this.ctx.storage.sql.exec("DELETE FROM room_avatars WHERE peer_id = ?", att.peerId);
      }
      const updatedMembers = this.getMembers(room.hostId);
      this.broadcast({ type: "members", hostId: room.hostId, members: updatedMembers });
      return;
    }

    if (msg.type === "chat") {
      const text = String(msg.text || "").trim().slice(0, 320);
      if (!text) return;
      let replyTo = undefined;
      if (msg.replyTo && typeof msg.replyTo === "object" && msg.replyTo.id) {
        replyTo = {
          id: String(msg.replyTo.id).slice(0, 64),
          name: sanitizeName(msg.replyTo.name),
          text: String(msg.replyTo.text || "").trim().slice(0, 140),
        };
      }
      const resolvedAvatar = this.getPeerAvatar(att.peerId, att.avatar);
      // Avoid duplicating multi-kilobyte base64 data URIs on every chat row/broadcast;
      // clients resolve custom data: avatars via memberList / roomAvatars keyed by peerId.
      const compactMsgAvatar = resolvedAvatar.startsWith("data:") ? "" : resolvedAvatar;
      const chatMsg = {
        id: `msg-${now}-${Math.random().toString(36).slice(2, 7)}`,
        peerId: att.peerId,
        name: att.name,
        color: att.color,
        avatar: compactMsgAvatar,
        text,
        system: false,
        replyTo,
        reactions: {},
        seenBy: [att.peerId],
        ts: now,
      };
      this.appendChat(chatMsg);
      this.broadcast({ type: "chat", message: chatMsg });
      return;
    }

    if (msg.type === "seen") {
      const rawIds = Array.isArray(msg.msgIds) ? msg.msgIds : [];
      if (!rawIds.length) return;
      const uniqueIds = Array.from(
        new Set(rawIds.map((x) => String(x || "").slice(0, 64)).filter(Boolean))
      ).slice(0, 50);
      if (!uniqueIds.length) return;

      const updates = [];
      for (const msgId of uniqueIds) {
        const rows = this.ctx.storage.sql
          .exec(
            "SELECT peer_id, is_system, seen_json FROM chat_messages WHERE id = ?",
            msgId
          )
          .toArray();
        if (!rows.length) continue;
        const row = rows[0];
        if (row.is_system || row.peer_id === att.peerId) continue;

        let seenBy = [];
        try {
          const parsed = JSON.parse(row.seen_json || "[]");
          if (Array.isArray(parsed)) seenBy = parsed;
        } catch {
          seenBy = [];
        }
        if (!seenBy.includes(att.peerId)) {
          seenBy.push(att.peerId);
          this.ctx.storage.sql.exec(
            "UPDATE chat_messages SET seen_json = ? WHERE id = ?",
            JSON.stringify(seenBy),
            msgId
          );
          updates.push({ msgId, seenBy });
        }
      }

      if (updates.length > 0) {
        this.broadcast({ type: "seen_update", updates });
      }
      return;
    }

    if (msg.type === "react") {
      const msgId = String(msg.msgId || "").slice(0, 64);
      const emoji = String(msg.emoji || "").trim().slice(0, 12);
      if (!msgId || !emoji) return;

      const rows = this.ctx.storage.sql
        .exec("SELECT reactions_json FROM chat_messages WHERE id = ?", msgId)
        .toArray();
      if (!rows.length) return;

      let reactions = {};
      try {
        reactions = JSON.parse(rows[0].reactions_json || "{}") || {};
      } catch {
        reactions = {};
      }

      const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
      const existsIdx = list.indexOf(att.peerId);
      if (existsIdx >= 0) {
        list.splice(existsIdx, 1);
      } else {
        list.push(att.peerId);
      }
      if (list.length > 0) {
        reactions[emoji] = list;
      } else {
        delete reactions[emoji];
      }

      this.ctx.storage.sql.exec(
        "UPDATE chat_messages SET reactions_json = ? WHERE id = ?",
        JSON.stringify(reactions),
        msgId
      );

      this.broadcast({
        type: "reaction",
        msgId,
        reactions,
      });
      return;
    }

    if (msg.type === "typing") {
      this.broadcast(
        {
          type: "typing",
          peerId: att.peerId,
          name: att.name,
          color: att.color,
          isTyping: Boolean(msg.isTyping),
        },
        ws
      );
      return;
    }

    if (msg.type === "set_permissions") {
      if (att.peerId !== room.hostId) return;
      const allowAll = Boolean(msg.allowAllControls);
      this.ctx.storage.sql.exec(
        "UPDATE room_state SET allow_all_controls = ? WHERE id = 1",
        allowAll ? 1 : 0
      );
      this.broadcast({
        type: "permissions",
        allowAllControls: allowAll,
        hostId: room.hostId,
      });
      const permMsg = {
        id: `sys-${now}-${Math.random().toString(36).slice(2, 7)}`,
        peerId: "system",
        name: "Sistema",
        color: "#9ca3af",
        text: allowAll
          ? `${att.name} ha abilitato i controlli per tutti`
          : `${att.name} ha riservato i controlli all'host`,
        system: true,
        reactions: {},
        ts: now,
      };
      this.appendChat(permMsg);
      this.broadcast({ type: "chat", message: permMsg });
    }
  }

  async handleDisconnect(ws, isExplicitLeave = false) {
    if (this._handledSockets.has(ws)) return;
    this._handledSockets.add(ws);

    const att = ws.deserializeAttachment();
    if (!att || !att.peerId || att.kind === "sync" || att.kind === "social") return;

    // If the same peer already opened a replacement socket, ignore this stale close
    if (this.hasActiveSocketForPeer(att.peerId, ws)) return;

    const room = this.getRoomRow();
    if (!room) return;

    if (isExplicitLeave) {
      await this.finalizePeerLeave(att.peerId, att.name, ws);
      return;
    }

    // Transient network / Cloudflare edge drop: grant a 12s grace window before
    // announcing leave or transferring host so quick auto-reconnects stay silent & seamless.
    const now = Date.now();
    const graceUntil = now + 12_000;
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO pending_disconnects
       (peer_id, name, color, avatar, joined_at, grace_until)
       VALUES (?, ?, ?, ?, ?, ?)`,
      att.peerId,
      att.name,
      att.color || "#60a5fa",
      att.avatar || "",
      Number(att.joinedAt) || now,
      graceUntil
    );
    this.broadcast({ type: "typing", peerId: att.peerId, name: att.name, isTyping: false }, ws);
    await this.scheduleNextAlarm();
  }

  async webSocketClose(ws, code, reason) {
    if (reason !== "reconnected") {
      const isExplicitLeave = code === 1000 && reason === "left";
      await this.handleDisconnect(ws, isExplicitLeave);
    }
    if (
      code >= 1000 &&
      code < 5000 &&
      ![1004, 1005, 1006, 1015].includes(code)
    ) {
      try {
        ws.close(code, reason);
      } catch {
        // already closed
      }
    }
  }

  async webSocketError(ws) {
    await this.handleDisconnect(ws, false);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "*";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (url.pathname === "/health" || url.pathname === "/") {
      return jsonResponse(
        { ok: true, service: "vela-watchparty", time: Date.now() },
        200,
        origin
      );
    }

    if (request.method === "POST" && url.pathname === "/api/sync/pair/create") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "JSON non valido" }, 400, origin);
      }
      const syncKey = String(body.syncKey || "").trim();
      if (syncKey.length < 24 || syncKey.length > 128) {
        return jsonResponse({ error: "Chiave sync non valida" }, 400, origin);
      }
      const code = generateRoomCode(6);
      const stub = env.PARTY_ROOMS.getByName(`sync-pair:${code}`);
      const res = await stub.fetch(
        new Request("https://do.internal/sync-pair/init", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify({ syncKey }),
        })
      );
      if (!res.ok) return res;
      const data = await res.json();
      return jsonResponse(
        {
          ok: true,
          code,
          formattedCode: `${code.slice(0, 3)}-${code.slice(3)}`,
          expiresAt: data.expiresAt,
        },
        201,
        origin
      );
    }

    if (request.method === "POST" && url.pathname === "/api/sync/pair/claim") {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const ipHash = (await sha256Hex(`rl:${ip}`)).slice(0, 24);
      const rlStub = env.PARTY_ROOMS.getByName(`sync-rl:${ipHash}`);
      const rlRes = await rlStub.fetch(
        new Request("https://do.internal/sync-rl", {
          method: "POST",
          headers: { Origin: origin },
        })
      );
      if (rlRes.status === 429) {
        return jsonResponse({ error: "Troppi tentativi, riprova tra un minuto" }, 429, origin);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "JSON non valido" }, 400, origin);
      }
      const code = sanitizeCode(body.code);
      if (code.length !== 6) {
        return jsonResponse({ error: "Inserisci un codice di 6 caratteri" }, 400, origin);
      }
      const stub = env.PARTY_ROOMS.getByName(`sync-pair:${code}`);
      const claimRes = await stub.fetch(
        new Request("https://do.internal/sync-pair/claim", {
          method: "POST",
          headers: { Origin: origin },
        })
      );
      if (!claimRes.ok) return claimRes;
      const claimData = await claimRes.json();
      if (claimData && claimData.syncKey) {
        const vaultId = (await sha256Hex(`luma-vault-id:${claimData.syncKey}`)).slice(0, 40);
        const vaultStub = env.PARTY_ROOMS.getByName(`sync-vault:${vaultId}`);
        await vaultStub.fetch(
          new Request("https://do.internal/sync-vault/paired", {
            method: "POST",
            headers: { Origin: origin },
          })
        );
      }
      return jsonResponse(claimData, 200, origin);
    }

    const syncWsMatch = url.pathname.match(/^\/ws\/sync\/vault\/([A-Za-z0-9]+)$/);
    if (syncWsMatch) {
      const vaultId = sanitizeVaultId(syncWsMatch[1]);
      if (!vaultId) {
        return jsonResponse({ error: "Vault ID non valido" }, 400, origin);
      }
      const stub = env.PARTY_ROOMS.getByName(`sync-vault:${vaultId}`);
      const forwardUrl = new URL("https://do.internal/sync-vault/ws");
      forwardUrl.search = url.search;
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    const syncVaultMatch = url.pathname.match(/^\/api\/sync\/vault\/([A-Za-z0-9]+)$/);
    if (syncVaultMatch && (request.method === "GET" || request.method === "PUT")) {
      const vaultId = sanitizeVaultId(syncVaultMatch[1]);
      if (!vaultId) {
        return jsonResponse({ error: "Vault ID non valido" }, 400, origin);
      }
      const stub = env.PARTY_ROOMS.getByName(`sync-vault:${vaultId}`);
      const headers = new Headers();
      headers.set("Origin", origin);
      const auth = request.headers.get("Authorization");
      if (auth) headers.set("Authorization", auth);
      const devId = request.headers.get("X-Device-Id");
      if (devId) headers.set("X-Device-Id", devId);
      if (request.method === "PUT") {
        headers.set("Content-Type", "application/json");
      }
      return stub.fetch(
        new Request("https://do.internal/sync-vault", {
          method: request.method,
          headers,
          body: request.method === "PUT" ? await request.text() : undefined,
        })
      );
    }

    if (request.method === "POST" && url.pathname === "/api/rooms") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "JSON non valido" }, 400, origin);
      }

      for (let attempt = 0; attempt < 5; attempt++) {
        const code = generateRoomCode(5);
        const stub = env.PARTY_ROOMS.getByName(code);
        const res = await stub.fetch(
          new Request("https://do.internal/init", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: origin,
            },
            body: JSON.stringify({ ...body, code, ifNotExists: attempt < 4 }),
          })
        );
        if (res.status === 409 && attempt < 4) {
          continue;
        }
        return res;
      }
      return jsonResponse({ error: "Impossibile generare un codice stanza libero" }, 503, origin);
    }

    const infoMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)$/);
    if (request.method === "GET" && infoMatch) {
      const code = sanitizeCode(infoMatch[1]);
      if (code.length < 4) {
        return jsonResponse({ exists: false, error: "Codice non valido" }, 400, origin);
      }
      const stub = env.PARTY_ROOMS.getByName(code);
      return stub.fetch(
        new Request("https://do.internal/info", {
          method: "GET",
          headers: { Origin: origin },
        })
      );
    }

    const wsMatch = url.pathname.match(/^\/ws\/room\/([A-Za-z0-9]+)$/);
    if (wsMatch) {
      const code = sanitizeCode(wsMatch[1]);
      if (code.length < 4) {
        return jsonResponse({ error: "Codice stanza non valido" }, 400, origin);
      }
      const stub = env.PARTY_ROOMS.getByName(code);
      const forwardUrl = new URL("https://do.internal/ws");
      forwardUrl.search = url.search;
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    const socialRouteResp = await handleSocialWorkerRoute(request, env, url, origin);
    if (socialRouteResp) return socialRouteResp;

    return jsonResponse({ error: "Not found" }, 404, origin);
  },
};
