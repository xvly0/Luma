const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateCode(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function sanitizeUserId(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return /^[a-z0-9_-]{12,48}$/.test(s) ? s : "";
}

function sanitizeCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

function sanitizeName(raw) {
  return String(raw || "").trim().replace(/\s+/g, " ").slice(0, 22) || "Ospite";
}

function sanitizeAvatar(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("https://") && s.length <= 320) return s;
  if (s.length <= 28_000 && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  return "";
}

function sanitizeColor(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : "";
}

function extractBearer(request) {
  const h = request.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return "";
  const t = h.slice(7).trim();
  return t.length >= 16 && t.length <= 128 ? t : "";
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(input || "")));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function jsonResp(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": origin || "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id",
      "Access-Control-Max-Age": "86400",
    },
  });
}

function b64uBytes(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(pem) {
  const clean = String(pem || "").replace(/-----BEGIN [^-]+-----/g, "").replace(/-----END [^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let fcmCache = { token: "", expiresAt: 0, projectId: "" };

async function getFcmAuth(env) {
  const raw = env && env.FCM_SERVICE_ACCOUNT_JSON ? String(env.FCM_SERVICE_ACCOUNT_JSON).trim() : "";
  if (!raw) return null;
  const now = Date.now();
  if (fcmCache.token && fcmCache.expiresAt > now + 60_000) {
    return { token: fcmCache.token, projectId: fcmCache.projectId };
  }
  let sa;
  try { sa = JSON.parse(raw); } catch { return null; }
  if (!sa || !sa.client_email || !sa.private_key || !sa.project_id) return null;
  const iat = Math.floor(now / 1000);
  const enc = new TextEncoder();
  const unsigned = `${b64uBytes(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })))}.${b64uBytes(enc.encode(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat,
    exp: iat + 3600,
  })))}`;
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(unsigned));
  const jwt = `${unsigned}.${b64uBytes(new Uint8Array(sig))}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data || !data.access_token) return null;
  fcmCache = { token: String(data.access_token), expiresAt: now + Math.max(300, Number(data.expires_in) || 3500) * 1000, projectId: String(sa.project_id) };
  return { token: fcmCache.token, projectId: fcmCache.projectId };
}

async function sendFcm(env, tokens, payload) {
  if (!Array.isArray(tokens) || !tokens.length) return { sent: 0, invalid: [] };
  const auth = await getFcmAuth(env);
  if (!auth) return { sent: 0, invalid: [], skipped: true };
  const data = {};
  for (const [k, v] of Object.entries(payload || {})) {
    if (v !== undefined && v !== null) data[k] = String(v).slice(0, 1024);
  }
  const invalid = [];
  let sent = 0;
  await Promise.all(tokens.map(async (tok) => {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(auth.projectId)}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: { token: tok, data, android: { priority: "HIGH", ttl: "3600s" } } }),
      });
      if (r.ok) sent += 1;
      else {
        const txt = await r.text().catch(() => "");
        if (r.status === 404 || txt.includes("UNREGISTERED") || txt.includes("INVALID_ARGUMENT")) invalid.push(tok);
      }
    } catch {}
  }));
  return { sent, invalid };
}

export function initSocialTables(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS friend_code_map (id INTEGER PRIMARY KEY CHECK (id = 1), user_id TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user_profile (id INTEGER PRIMARY KEY CHECK (id = 1), user_id TEXT NOT NULL, auth_hash TEXT NOT NULL, friend_code TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'Ospite', avatar TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user_friends (friend_id TEXT PRIMARY KEY, friend_code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT 'Ospite', avatar TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user_requests (peer_user_id TEXT PRIMARY KEY, friend_code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT 'Ospite', avatar TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '', direction TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user_invites (id TEXT PRIMARY KEY, room_code TEXT NOT NULL, from_id TEXT NOT NULL, from_name TEXT NOT NULL, from_avatar TEXT NOT NULL DEFAULT '', from_color TEXT NOT NULL DEFAULT '', media_json TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user_push_tokens (token TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'android', device_id TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
  `);
}

function broadcastSocial(ctx, payload, excludeDeviceId = "") {
  const encoded = JSON.stringify(payload);
  for (const c of ctx.getWebSockets()) {
    const att = c.deserializeAttachment();
    if (!att || att.kind !== "social") continue;
    if (excludeDeviceId && att.deviceId === excludeDeviceId) continue;
    try { c.send(encoded); } catch {}
  }
}

function getProfile(sql) {
  const rows = sql.exec("SELECT user_id, auth_hash, friend_code, name, avatar, color, updated_at FROM user_profile WHERE id = 1").toArray();
  if (!rows.length) return null;
  const r = rows[0];
  return { userId: String(r.user_id), authHash: String(r.auth_hash), friendCode: String(r.friend_code), name: String(r.name || "Ospite"), avatar: String(r.avatar || ""), color: String(r.color || ""), updatedAt: Number(r.updated_at) || 0 };
}

function getSnapshot(sql) {
  const now = Date.now();
  sql.exec("DELETE FROM user_invites WHERE expires_at <= ?", now);
  const p = getProfile(sql);
  const friends = sql.exec("SELECT friend_id, friend_code, name, avatar, color, added_at FROM user_friends ORDER BY added_at DESC").toArray().map((f) => ({
    userId: String(f.friend_id), friendCode: String(f.friend_code || ""), name: String(f.name || "Ospite"), avatar: String(f.avatar || ""), color: String(f.color || ""), addedAt: Number(f.added_at) || 0,
  }));
  const requests = sql.exec("SELECT peer_user_id, friend_code, name, avatar, color, direction, created_at FROM user_requests ORDER BY created_at DESC").toArray().map((r) => ({
    userId: String(r.peer_user_id), friendCode: String(r.friend_code || ""), name: String(r.name || "Ospite"), avatar: String(r.avatar || ""), color: String(r.color || ""), direction: String(r.direction || "incoming"), createdAt: Number(r.created_at) || 0,
  }));
  const invites = sql.exec("SELECT id, room_code, from_id, from_name, from_avatar, from_color, media_json, created_at, expires_at FROM user_invites ORDER BY created_at DESC LIMIT 30").toArray().map((inv) => {
    let media = null;
    try { media = JSON.parse(String(inv.media_json || "null")); } catch {}
    return { id: String(inv.id), roomCode: String(inv.room_code), fromId: String(inv.from_id), fromName: String(inv.from_name), fromAvatar: String(inv.from_avatar || ""), fromColor: String(inv.from_color || ""), media, createdAt: Number(inv.created_at) || 0, expiresAt: Number(inv.expires_at) || 0 };
  });
  return {
    friendCode: p ? p.friendCode : "",
    profile: p ? { userId: p.userId, friendCode: p.friendCode, name: p.name, avatar: p.avatar, color: p.color } : null,
    friends, requests, invites,
  };
}

function getAndroidTokens(sql) {
  return sql.exec("SELECT token FROM user_push_tokens WHERE platform = 'android'").toArray().map((r) => String(r.token)).filter((t) => t.length >= 20);
}

function pruneTokens(sql, list) {
  for (const t of list || []) sql.exec("DELETE FROM user_push_tokens WHERE token = ?", t);
}

export async function handleSocialDoFetch(ctx, env, request, url, origin) {
  const sql = ctx.storage.sql;

  if (request.method === "POST" && url.pathname === "/friend-code/claim") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    if (!userId) return jsonResp({ error: "User ID non valido" }, 400, origin);
    const ex = sql.exec("SELECT user_id FROM friend_code_map WHERE id = 1").toArray();
    if (ex.length) return String(ex[0].user_id) === userId ? jsonResp({ ok: true, userId }, 200, origin) : jsonResp({ error: "Occupato" }, 409, origin);
    sql.exec("INSERT INTO friend_code_map (id, user_id, created_at) VALUES (1, ?, ?)", userId, Date.now());
    return jsonResp({ ok: true, userId }, 201, origin);
  }

  if (request.method === "GET" && url.pathname === "/friend-code/resolve") {
    const rows = sql.exec("SELECT user_id FROM friend_code_map WHERE id = 1").toArray();
    return rows.length ? jsonResp({ ok: true, userId: String(rows[0].user_id) }, 200, origin) : jsonResp({ error: "Codice amico non trovato" }, 404, origin);
  }

  if (request.method === "GET" && url.pathname === "/social/presence") {
    const p = getProfile(sql);
    if (!p) return jsonResp({ exists: false, online: false }, 404, origin);
    const online = ctx.getWebSockets().some((w) => w.deserializeAttachment()?.kind === "social");
    return jsonResp({ exists: true, online, userId: p.userId, friendCode: p.friendCode, name: p.name, avatar: p.avatar, color: p.color }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/register") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    const token = String((body && body.authToken) || "").trim();
    const candidateCode = sanitizeCode(body && body.friendCode);
    if (!userId || token.length < 16 || token.length > 128) return jsonResp({ error: "Credenziali non valide" }, 400, origin);
    const authHash = await sha256Hex(token);
    const name = sanitizeName(body.name);
    const avatar = sanitizeAvatar(body.avatar);
    const color = sanitizeColor(body.color);
    const now = Date.now();
    const ex = getProfile(sql);
    if (ex) {
      if (ex.authHash !== authHash) return jsonResp({ error: "Non autorizzato" }, 403, origin);
      sql.exec("UPDATE user_profile SET name = ?, avatar = ?, color = ?, updated_at = ? WHERE id = 1", name, avatar, color, now);
      return jsonResp({ ok: true, created: false, ...getSnapshot(sql) }, 200, origin);
    }
    if (candidateCode.length !== 6) return jsonResp({ error: "Codice amico mancante" }, 400, origin);
    sql.exec("INSERT INTO user_profile (id, user_id, auth_hash, friend_code, name, avatar, color, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)", userId, authHash, candidateCode, name, avatar, color, now);
    return jsonResp({ ok: true, created: true, ...getSnapshot(sql) }, 201, origin);
  }

  if (url.pathname === "/social/ws") {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const token = String(url.searchParams.get("token") || "").trim();
    if (token.length < 16 || token.length > 128) return jsonResp({ error: "Token mancante" }, 401, origin);
    const authHash = await sha256Hex(token);
    const p = getProfile(sql);
    if (!p || p.authHash !== authHash) return jsonResp({ error: "Non autorizzato" }, 403, origin);
    const deviceId = String(url.searchParams.get("deviceId") || "").slice(0, 64);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    ctx.acceptWebSocket(server);
    server.serializeAttachment({ kind: "social", userId: p.userId, deviceId });
    server.send(JSON.stringify({ type: "social_ready", ...getSnapshot(sql) }));
    return new Response(null, { status: 101, webSocket: client });
  }

  if (request.method === "GET" && url.pathname === "/social/state") {
    const token = extractBearer(request);
    if (!token) return jsonResp({ error: "Token mancante" }, 401, origin);
    const p = getProfile(sql);
    if (!p) return jsonResp({ error: "Profilo non registrato" }, 404, origin);
    if (p.authHash !== (await sha256Hex(token))) return jsonResp({ error: "Non autorizzato" }, 403, origin);
    return jsonResp({ ok: true, ...getSnapshot(sql) }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/push-token") {
    const token = extractBearer(request);
    if (!token) return jsonResp({ error: "Token mancante" }, 401, origin);
    const p = getProfile(sql);
    if (!p || p.authHash !== (await sha256Hex(token))) return jsonResp({ error: "Non autorizzato" }, 403, origin);
    const body = await request.json().catch(() => null);
    const fcmTok = String((body && body.token) || "").trim();
    const platform = body && body.platform === "desktop" ? "desktop" : "android";
    const deviceId = String((body && body.deviceId) || "").slice(0, 64);
    if (fcmTok.length < 20 || fcmTok.length > 512) return jsonResp({ error: "Push token non valido" }, 400, origin);
    if (deviceId) sql.exec("DELETE FROM user_push_tokens WHERE device_id = ? AND token != ?", deviceId, fcmTok);
    sql.exec("INSERT OR REPLACE INTO user_push_tokens (token, platform, device_id, updated_at) VALUES (?, ?, ?, ?)", fcmTok, platform, deviceId, Date.now());
    sql.exec("DELETE FROM user_push_tokens WHERE token NOT IN (SELECT token FROM user_push_tokens ORDER BY updated_at DESC LIMIT 8)");
    return jsonResp({ ok: true }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/auth-check") {
    const token = extractBearer(request);
    if (!token) return jsonResp({ error: "Token mancante" }, 401, origin);
    const p = getProfile(sql);
    if (!p || p.authHash !== (await sha256Hex(token))) return jsonResp({ error: "Non autorizzato" }, 403, origin);
    return jsonResp({ ok: true, profile: p }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/request-out") {
    const body = await request.json().catch(() => null);
    const targetId = sanitizeUserId(body && body.targetId);
    if (!targetId) return jsonResp({ error: "Target non valido" }, 400, origin);
    if (sql.exec("SELECT 1 FROM user_friends WHERE friend_id = ? LIMIT 1", targetId).toArray().length) {
      return jsonResp({ error: "Siete già amici" }, 409, origin);
    }
    const ex = sql.exec("SELECT direction FROM user_requests WHERE peer_user_id = ? LIMIT 1", targetId).toArray();
    if (ex.length && String(ex[0].direction) === "incoming") return jsonResp({ ok: true, autoAccept: true }, 200, origin);
    sql.exec("INSERT OR REPLACE INTO user_requests (peer_user_id, friend_code, name, avatar, color, direction, created_at) VALUES (?, ?, ?, ?, ?, 'outgoing', ?)", targetId, sanitizeCode(body.friendCode), sanitizeName(body.name), sanitizeAvatar(body.avatar), sanitizeColor(body.color), Date.now());
    broadcastSocial(ctx, { type: "social_state_changed" });
    return jsonResp({ ok: true, autoAccept: false }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/request-in") {
    const body = await request.json().catch(() => null);
    const fromId = sanitizeUserId(body && body.fromId);
    if (!fromId) return jsonResp({ error: "Mittente non valido" }, 400, origin);
    const fromName = sanitizeName(body.name);
    const fromAvatar = sanitizeAvatar(body.avatar);
    const fromColor = sanitizeColor(body.color);
    const fromCode = sanitizeCode(body.friendCode);
    const now = Date.now();
    sql.exec("INSERT OR REPLACE INTO user_requests (peer_user_id, friend_code, name, avatar, color, direction, created_at) VALUES (?, ?, ?, ?, ?, 'incoming', ?)", fromId, fromCode, fromName, fromAvatar, fromColor, now);
    broadcastSocial(ctx, { type: "social_friend_request", request: { userId: fromId, friendCode: fromCode, name: fromName, avatar: fromAvatar, color: fromColor, direction: "incoming", createdAt: now } });
    const pr = await sendFcm(env, getAndroidTokens(sql), { kind: "friend_request", title: "Richiesta di amicizia", body: `${fromName} vuole aggiungerti agli amici su Luma`, fromName, fromId });
    pruneTokens(sql, pr.invalid);
    return jsonResp({ ok: true, pushSent: pr.sent }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/friend-add") {
    const body = await request.json().catch(() => null);
    const friendId = sanitizeUserId(body && body.friendId);
    if (!friendId) return jsonResp({ error: "Friend ID non valido" }, 400, origin);
    const friendName = sanitizeName(body.name);
    const friendAvatar = sanitizeAvatar(body.avatar);
    const friendColor = sanitizeColor(body.color);
    const friendCode = sanitizeCode(body.friendCode);
    const now = Date.now();
    sql.exec("DELETE FROM user_requests WHERE peer_user_id = ?", friendId);
    sql.exec("INSERT OR REPLACE INTO user_friends (friend_id, friend_code, name, avatar, color, added_at) VALUES (?, ?, ?, ?, ?, ?)", friendId, friendCode, friendName, friendAvatar, friendColor, now);
    broadcastSocial(ctx, { type: "social_friend_accepted", friend: { userId: friendId, friendCode, name: friendName, avatar: friendAvatar, color: friendColor, addedAt: now }, notify: Boolean(body.notify) });
    if (body.notify) {
      const pr = await sendFcm(env, getAndroidTokens(sql), { kind: "friend_accepted", title: "Amicizia accettata", body: `${friendName} ora è nei tuoi amici su Luma`, fromName: friendName, fromId: friendId });
      pruneTokens(sql, pr.invalid);
    }
    return jsonResp({ ok: true }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/request-remove") {
    const body = await request.json().catch(() => null);
    const peerId = sanitizeUserId(body && body.peerUserId);
    if (peerId) {
      sql.exec("DELETE FROM user_requests WHERE peer_user_id = ?", peerId);
      broadcastSocial(ctx, { type: "social_state_changed" });
    }
    return jsonResp({ ok: true }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/friend-remove") {
    const body = await request.json().catch(() => null);
    const friendId = sanitizeUserId(body && body.friendId);
    if (friendId) {
      sql.exec("DELETE FROM user_friends WHERE friend_id = ?", friendId);
      sql.exec("DELETE FROM user_requests WHERE peer_user_id = ?", friendId);
      broadcastSocial(ctx, { type: "social_state_changed" });
    }
    return jsonResp({ ok: true }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/internal/invite-in") {
    const body = await request.json().catch(() => null);
    const fromId = sanitizeUserId(body && body.fromId);
    const roomCode = sanitizeCode(body && body.roomCode);
    if (!fromId || roomCode.length < 4) return jsonResp({ error: "Invito non valido" }, 400, origin);
    if (!sql.exec("SELECT 1 FROM user_friends WHERE friend_id = ? LIMIT 1", fromId).toArray().length) {
      return jsonResp({ error: "Non sei negli amici di questo utente" }, 403, origin);
    }
    const fromName = sanitizeName(body.fromName);
    const fromAvatar = sanitizeAvatar(body.fromAvatar);
    const fromColor = sanitizeColor(body.fromColor);
    const media = body.media && typeof body.media === "object" ? body.media : null;
    const now = Date.now();
    const expiresAt = now + 2 * 60 * 60 * 1000;
    const inviteId = `inv-${now}-${Math.random().toString(36).slice(2, 7)}`;
    sql.exec("DELETE FROM user_invites WHERE from_id = ? AND room_code = ?", fromId, roomCode);
    sql.exec("INSERT INTO user_invites (id, room_code, from_id, from_name, from_avatar, from_color, media_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", inviteId, roomCode, fromId, fromName, fromAvatar, fromColor, JSON.stringify(media || {}), now, expiresAt);
    sql.exec("DELETE FROM user_invites WHERE id NOT IN (SELECT id FROM user_invites ORDER BY created_at DESC LIMIT 30)");
    const invite = { id: inviteId, roomCode, fromId, fromName, fromAvatar, fromColor, media, createdAt: now, expiresAt };
    broadcastSocial(ctx, { type: "social_invite", invite });
    const title = media && media.titleName ? String(media.titleName) : "un titolo";
    const ep = media && media.type === "tv" && media.episode && media.episode.number ? ` (S${media.seasonNumber || 1} E${media.episode.number})` : "";
    const pr = await sendFcm(env, getAndroidTokens(sql), { kind: "party_invite", inviteId, roomCode, fromName, title: `Watch Party · ${fromName}`, body: `Ti invita a guardare ${title}${ep}` });
    pruneTokens(sql, pr.invalid);
    return jsonResp({ ok: true, invite, pushSent: pr.sent }, 201, origin);
  }

  if (request.method === "POST" && url.pathname === "/social/invites/dismiss") {
    const token = extractBearer(request);
    if (!token) return jsonResp({ error: "Token mancante" }, 401, origin);
    const p = getProfile(sql);
    if (!p || p.authHash !== (await sha256Hex(token))) return jsonResp({ error: "Non autorizzato" }, 403, origin);
    const body = await request.json().catch(() => ({}));
    if (body.clearAll) sql.exec("DELETE FROM user_invites");
    else if (body.inviteId) sql.exec("DELETE FROM user_invites WHERE id = ?", String(body.inviteId));
    else if (body.roomCode) sql.exec("DELETE FROM user_invites WHERE room_code = ?", sanitizeCode(body.roomCode));
    broadcastSocial(ctx, { type: "social_state_changed" });
    return jsonResp({ ok: true, ...getSnapshot(sql) }, 200, origin);
  }

  return null;
}

async function enrichFriends(env, friends) {
  return Promise.all((friends || []).map(async (f) => {
    try {
      const r = await env.PARTY_ROOMS.getByName(`user-inbox:${f.userId}`).fetch(new Request("https://do.internal/social/presence"));
      if (r.ok) {
        const p = await r.json();
        return { ...f, online: Boolean(p.online), name: p.name || f.name, avatar: p.avatar !== undefined ? p.avatar : f.avatar, color: p.color !== undefined ? p.color : f.color, friendCode: p.friendCode || f.friendCode };
      }
    } catch {}
    return { ...f, online: false };
  }));
}

export async function handleSocialWorkerRoute(request, env, url, origin) {
  const wsMatch = url.pathname.match(/^\/ws\/social\/([a-zA-Z0-9_-]+)$/);
  if (wsMatch) {
    const userId = sanitizeUserId(wsMatch[1]);
    if (!userId) return jsonResp({ error: "User ID non valido" }, 400, origin);
    const fwd = new URL("https://do.internal/social/ws");
    fwd.search = url.search;
    return env.PARTY_ROOMS.getByName(`user-inbox:${userId}`).fetch(new Request(fwd.toString(), request));
  }

  if (request.method === "POST" && url.pathname === "/api/social/register") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    const authToken = String((body && body.authToken) || "").trim();
    if (!userId || authToken.length < 16 || authToken.length > 128) return jsonResp({ error: "Credenziali non valide" }, 400, origin);
    const uStub = env.PARTY_ROOMS.getByName(`user-inbox:${userId}`);
    const check = await uStub.fetch(new Request("https://do.internal/social/presence"));
    let claimed = "";
    if (check.status === 404) {
      for (let i = 0; i < 8; i++) {
        const code = generateCode(6);
        const cRes = await env.PARTY_ROOMS.getByName(`friend-code:${code}`).fetch(new Request("https://do.internal/friend-code/claim", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ userId }) }));
        if (cRes.ok) { claimed = code; break; }
      }
      if (!claimed) return jsonResp({ error: "Impossibile generare codice amico" }, 503, origin);
    }
    const reg = await uStub.fetch(new Request("https://do.internal/social/register", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ userId, authToken, friendCode: claimed, name: body.name, avatar: body.avatar, color: body.color }) }));
    if (!reg.ok) return reg;
    const snap = await reg.json();
    return jsonResp({ ...snap, friends: await enrichFriends(env, snap.friends) }, 200, origin);
  }

  const stMatch = url.pathname.match(/^\/api\/social\/state\/([a-zA-Z0-9_-]+)$/);
  if (request.method === "GET" && stMatch) {
    const userId = sanitizeUserId(stMatch[1]);
    if (!userId) return jsonResp({ error: "User ID non valido" }, 400, origin);
    const headers = new Headers({ Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) headers.set("Authorization", auth);
    const r = await env.PARTY_ROOMS.getByName(`user-inbox:${userId}`).fetch(new Request("https://do.internal/social/state", { method: "GET", headers }));
    if (!r.ok) return r;
    const snap = await r.json();
    return jsonResp({ ...snap, friends: await enrichFriends(env, snap.friends) }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/api/social/push-token") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    if (!userId) return jsonResp({ error: "User ID non valido" }, 400, origin);
    const headers = new Headers({ "Content-Type": "application/json", Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) headers.set("Authorization", auth);
    return env.PARTY_ROOMS.getByName(`user-inbox:${userId}`).fetch(new Request("https://do.internal/social/push-token", { method: "POST", headers, body: JSON.stringify(body) }));
  }

  if (request.method === "POST" && url.pathname === "/api/social/friends/request") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    const targetCode = sanitizeCode(body && body.targetCode);
    if (!userId || targetCode.length !== 6) return jsonResp({ error: "Inserisci un codice amico valido (6 caratteri)" }, 400, origin);
    const ah = new Headers({ Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) ah.set("Authorization", auth);
    const sStub = env.PARTY_ROOMS.getByName(`user-inbox:${userId}`);
    const aRes = await sStub.fetch(new Request("https://do.internal/social/internal/auth-check", { method: "POST", headers: ah }));
    if (!aRes.ok) return aRes;
    const { profile: sender } = await aRes.json();
    if (sender.friendCode === targetCode) return jsonResp({ error: "Non puoi aggiungere te stesso" }, 400, origin);
    const rRes = await env.PARTY_ROOMS.getByName(`friend-code:${targetCode}`).fetch(new Request("https://do.internal/friend-code/resolve"));
    if (!rRes.ok) return jsonResp({ error: "Nessun utente trovato con questo codice" }, 404, origin);
    const { userId: targetId } = await rRes.json();
    if (targetId === userId) return jsonResp({ error: "Non puoi aggiungere te stesso" }, 400, origin);
    const tStub = env.PARTY_ROOMS.getByName(`user-inbox:${targetId}`);
    const tPres = await tStub.fetch(new Request("https://do.internal/social/presence"));
    if (!tPres.ok) return jsonResp({ error: "Utente non trovato" }, 404, origin);
    const target = await tPres.json();
    const outRes = await sStub.fetch(new Request("https://do.internal/social/internal/request-out", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ targetId, friendCode: target.friendCode, name: target.name, avatar: target.avatar, color: target.color }) }));
    if (!outRes.ok) return outRes;
    const outData = await outRes.json();
    if (outData.autoAccept) {
      await Promise.all([
        sStub.fetch(new Request("https://do.internal/social/internal/friend-add", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ friendId: targetId, friendCode: target.friendCode, name: target.name, avatar: target.avatar, color: target.color, notify: false }) })),
        tStub.fetch(new Request("https://do.internal/social/internal/friend-add", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ friendId: sender.userId, friendCode: sender.friendCode, name: sender.name, avatar: sender.avatar, color: sender.color, notify: true }) })),
      ]);
      return jsonResp({ ok: true, accepted: true, targetName: target.name }, 200, origin);
    }
    await tStub.fetch(new Request("https://do.internal/social/internal/request-in", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ fromId: sender.userId, friendCode: sender.friendCode, name: sender.name, avatar: sender.avatar, color: sender.color }) }));
    return jsonResp({ ok: true, accepted: false, targetName: target.name }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/api/social/friends/respond") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    const fromId = sanitizeUserId(body && body.fromId);
    const action = body && body.action === "accept" ? "accept" : "decline";
    if (!userId || !fromId) return jsonResp({ error: "Parametri non validi" }, 400, origin);
    const ah = new Headers({ Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) ah.set("Authorization", auth);
    const uStub = env.PARTY_ROOMS.getByName(`user-inbox:${userId}`);
    const aRes = await uStub.fetch(new Request("https://do.internal/social/internal/auth-check", { method: "POST", headers: ah }));
    if (!aRes.ok) return aRes;
    const { profile: me } = await aRes.json();
    const oStub = env.PARTY_ROOMS.getByName(`user-inbox:${fromId}`);
    if (action === "decline") {
      await Promise.all([
        uStub.fetch(new Request("https://do.internal/social/internal/request-remove", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ peerUserId: fromId }) })),
        oStub.fetch(new Request("https://do.internal/social/internal/request-remove", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ peerUserId: userId }) })),
      ]);
      return jsonResp({ ok: true, action: "decline" }, 200, origin);
    }
    const oPres = await oStub.fetch(new Request("https://do.internal/social/presence"));
    const other = oPres.ok ? await oPres.json() : { userId: fromId, friendCode: "", name: "Ospite", avatar: "", color: "" };
    await Promise.all([
      uStub.fetch(new Request("https://do.internal/social/internal/friend-add", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ friendId: fromId, friendCode: other.friendCode, name: other.name, avatar: other.avatar, color: other.color, notify: false }) })),
      oStub.fetch(new Request("https://do.internal/social/internal/friend-add", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ friendId: me.userId, friendCode: me.friendCode, name: me.name, avatar: me.avatar, color: me.color, notify: true }) })),
    ]);
    return jsonResp({ ok: true, action: "accept" }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/api/social/friends/remove") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    const friendId = sanitizeUserId(body && body.friendId);
    if (!userId || !friendId) return jsonResp({ error: "Parametri non validi" }, 400, origin);
    const ah = new Headers({ Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) ah.set("Authorization", auth);
    const uStub = env.PARTY_ROOMS.getByName(`user-inbox:${userId}`);
    const aRes = await uStub.fetch(new Request("https://do.internal/social/internal/auth-check", { method: "POST", headers: ah }));
    if (!aRes.ok) return aRes;
    const oStub = env.PARTY_ROOMS.getByName(`user-inbox:${friendId}`);
    await Promise.all([
      uStub.fetch(new Request("https://do.internal/social/internal/friend-remove", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ friendId }) })),
      oStub.fetch(new Request("https://do.internal/social/internal/friend-remove", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ friendId: userId }) })),
    ]);
    return jsonResp({ ok: true }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/api/social/invites/send") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    const roomCode = sanitizeCode(body && body.roomCode);
    const targets = Array.from(new Set((Array.isArray(body && body.friendIds) ? body.friendIds : []).map((id) => sanitizeUserId(id)).filter((id) => id && id !== userId))).slice(0, 12);
    if (!userId || roomCode.length < 4 || !targets.length) return jsonResp({ error: "Seleziona almeno un amico e una stanza valida" }, 400, origin);
    const ah = new Headers({ Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) ah.set("Authorization", auth);
    const sStub = env.PARTY_ROOMS.getByName(`user-inbox:${userId}`);
    const aRes = await sStub.fetch(new Request("https://do.internal/social/internal/auth-check", { method: "POST", headers: ah }));
    if (!aRes.ok) return aRes;
    const { profile: sender } = await aRes.json();
    let delivered = 0;
    await Promise.all(targets.map(async (tid) => {
      try {
        const r = await env.PARTY_ROOMS.getByName(`user-inbox:${tid}`).fetch(new Request("https://do.internal/social/internal/invite-in", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ fromId: sender.userId, fromName: sender.name, fromAvatar: sender.avatar, fromColor: sender.color, roomCode, media: body.media || null }) }));
        if (r.ok) delivered += 1;
      } catch {}
    }));
    return jsonResp({ ok: true, delivered }, 200, origin);
  }

  if (request.method === "POST" && url.pathname === "/api/social/invites/dismiss") {
    const body = await request.json().catch(() => null);
    const userId = sanitizeUserId(body && body.userId);
    if (!userId) return jsonResp({ error: "User ID non valido" }, 400, origin);
    const headers = new Headers({ "Content-Type": "application/json", Origin: origin });
    const auth = request.headers.get("Authorization");
    if (auth) headers.set("Authorization", auth);
    return env.PARTY_ROOMS.getByName(`user-inbox:${userId}`).fetch(new Request("https://do.internal/social/invites/dismiss", { method: "POST", headers, body: JSON.stringify(body) }));
  }

  return null;
}
