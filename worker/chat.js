/**
 * Private chat (D <-> GREACE, D <-> MARISA) and Web Push for game-hub-api.
 *
 * Conversations are named after the player: "greace" is D <-> GREACE, "marisa" is
 * D <-> MARISA. D may open both; a player only their own. Messages and read marks
 * live in D1. One ChatRoom Durable Object per conversation holds the open
 * WebSockets (hibernation API) and fans out new messages and read marks.
 *
 * GET    /chat/convos                      conversations you may open, with unread counts
 * GET    /chat/:convo/messages?before=&limit=   newest first page, oldest first in the list
 * POST   /chat/:convo/messages             { id?, text }  or  { id?, kind: "location", loc: { lat, lng, acc?, at? } }
 * POST   /chat/:convo/media?id=&kind=&dur=&w=&h=   raw bytes (image / video / audio) -> R2 + a message
 * GET    /chat/:convo/media/:id            the stored bytes, for the two people in that conversation only
 * POST   /chat/:convo/read                 { at }  you have read everything up to `at`
 * GET    /chat/:convo/ws?token=            WebSocket upgrade (browsers cannot send headers)
 * GET    /push/key                         VAPID public key
 * POST   /push/subscribe                   { endpoint, keys: { p256dh, auth } }
 * DELETE /push/subscribe                   { endpoint }
 * POST   /push/test                        send a test notification to your own devices
 *
 * Pushes carry no payload: the service worker always shows 「你有新訊息」, so no
 * message text ever leaves Cloudflare for a push service. Media and location messages
 * store a short label as their text ([照片] [影片] [語音] [位置]), which is what the
 * conversation list and older app versions show.
 *
 * Location is send-only: a location message exists only because its sender tapped 位置
 * and sent one position. Nothing here (or anywhere) tracks anyone.
 */

import { CHAT_CONVOS as ENABLED_CHATS, CHAT_NAMES } from "../js/chat.js";

// The list of enabled chats lives in js/chat.js so the app and the Worker always agree.
export const CHAT_CONVOS = ENABLED_CHATS;
export const MAX_CHAT_TEXT = 1000;
const PAGE_DEFAULT = 30;
const PAGE_MAX = 100;
const SEND_LIMIT_PER_MIN = 30;
/** Largest upload per kind. The client shrinks photos to ~1600px JPEG first, so 8MB is generous. */
export const MEDIA_LIMITS = Object.freeze({ image: 8 * 1024 * 1024, video: 25 * 1024 * 1024, audio: 20 * 1024 * 1024 });
export const MEDIA_TYPES = Object.freeze({
  image: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  video: ["video/mp4", "video/quicktime", "video/webm"],
  audio: ["audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac", "audio/mpeg", "audio/webm", "audio/ogg"],
});
export const MEDIA_LABELS = Object.freeze({ image: "[照片]", video: "[影片]", audio: "[語音]", location: "[位置]" });
const MEDIA_ID = /^[A-Za-z0-9_-]{6,64}$/;
/** A socket counts as "here" if it pinged within this window (the client pings every 25 s). */
export const ONLINE_WINDOW_MS = 70 * 1000;
const VAPID_SUBJECT = "https://zxvr00-qqtt.github.io/GA-box-0319/";
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)notify\.windows\.com$/,
];

const enc = new TextEncoder();

export function canAccessConvo(identity, convo) {
  return CHAT_CONVOS.includes(convo) && (identity === "D" || identity === convo);
}

/** The other person in a conversation. */
export function peerOf(identity, convo) {
  return identity === "D" ? convo : "D";
}

export function msgOut(row) {
  const out = { id: row.id, convo: row.convo, sender: row.sender, text: row.text, createdAt: row.created_at };
  const kind = row.kind || "text";
  if (kind !== "text") {
    let meta = null;
    try {
      meta = row.meta ? JSON.parse(row.meta) : null;
    } catch {
      meta = null;
    }
    out.kind = kind;
    if (kind === "location") out.loc = meta;
    else out.media = meta;
  }
  return out;
}

function clampInt(value, min, max) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
}

/** A location is two real coordinates, optionally an accuracy in metres and the time it was read. */
export function cleanLocation(loc, now = Date.now()) {
  const lat = Number(loc?.lat);
  const lng = Number(loc?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const acc = loc?.acc == null ? null : clampInt(loc.acc, 0, 1000000);
  const readAt = Number(loc?.at);
  const at = Number.isFinite(readAt) && Math.abs(readAt - now) < 24 * 3600 * 1000 ? Math.round(readAt) : now;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, acc, at };
}

/** "audio/webm;codecs=opus" -> "audio/webm" */
export function baseMime(type) {
  return String(type || "").split(";")[0].trim().toLowerCase();
}

function b64url(bytes) {
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isAllowedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------- Durable Object */

export class ChatRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    try {
      // Pings are answered without waking the object (and without billing duration).
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    } catch {
      // not available outside the Workers runtime
    }
  }

  /** Identities with a live socket: accepted or pinged within ONLINE_WINDOW_MS. */
  online(now = Date.now()) {
    const here = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      let info = null;
      try {
        info = ws.deserializeAttachment();
      } catch {
        info = null;
      }
      if (!info?.who) continue;
      let last = info.at || 0;
      try {
        const pinged = this.ctx.getWebSocketAutoResponseTimestamp?.(ws);
        if (pinged) last = Math.max(last, pinged.getTime());
      } catch {
        // ignore
      }
      if (now - last <= ONLINE_WINDOW_MS) here.add(info.who);
    }
    return [...here];
  }

  broadcast(text) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // closing socket
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const body = await request.text();
      const online = this.online();
      this.broadcast(body);
      return new Response(JSON.stringify({ online }), { headers: { "Content-Type": "application/json" } });
    }
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected a websocket", { status: 426 });
    }
    const who = request.headers.get("X-Chat-Identity");
    if (!who) return new Response("forbidden", { status: 403 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [who]);
    server.serializeAttachment({ who, at: Date.now() });
    server.send(JSON.stringify({ type: "hello", at: Date.now() }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    // Clients only ping (answered by the auto-response). Anything else just refreshes "here".
    try {
      const info = ws.deserializeAttachment() || {};
      ws.serializeAttachment({ ...info, at: Date.now() });
    } catch {
      // ignore
    }
    if (message === "ping") ws.send("pong");
  }

  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {
      // already closed
    }
  }

  async webSocketError() {}
}

/* ---------------------------------------------------------------- Web Push */

let vapidKeyCache = null;
async function vapidKey(env) {
  if (vapidKeyCache && vapidKeyCache.raw === env.VAPID_PRIVATE_JWK) return vapidKeyCache.key;
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  vapidKeyCache = { raw: env.VAPID_PRIVATE_JWK, key };
  return key;
}

/** VAPID (RFC 8292) Authorization header for one push service. */
export async function vapidAuthorization(env, endpoint, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: VAPID_SUBJECT })));
  const unsigned = `${header}.${claims}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidKey(env), enc.encode(unsigned)));
  return `vapid t=${unsigned}.${b64url(sig)}, k=${env.VAPID_PUBLIC}`;
}

/** Send a payload-less push to every device of `identity`. Dead subscriptions are removed. */
export async function sendPushTo(env, identity, { fetchImpl = fetch } = {}) {
  // Every push here is a chat notification: skip players whose chat is disabled.
  if (identity !== "D" && !CHAT_CONVOS.includes(identity)) return [];
  if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC) return [];
  const { results } = await env.DB.prepare("SELECT endpoint FROM push_subs WHERE identity = ?").bind(identity).all();
  const out = [];
  for (const { endpoint } of results || []) {
    let status = 0;
    try {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { Authorization: await vapidAuthorization(env, endpoint), TTL: "86400", Urgency: "high", "Content-Length": "0" },
      });
      status = res.status;
    } catch {
      status = -1;
    }
    out.push({ status });
    if (status === 404 || status === 410) {
      await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run();
    } else {
      await env.DB.prepare("UPDATE push_subs SET last_status = ?, last_at = ? WHERE endpoint = ?").bind(status, Date.now(), endpoint).run();
    }
  }
  return out;
}

/* ---------------------------------------------------------------- HTTP handlers */

function roomFor(env, convo) {
  return env.CHAT.get(env.CHAT.idFromName(convo));
}

async function notifyRoom(env, convo, event) {
  if (!env.CHAT) return [];
  try {
    const res = await roomFor(env, convo).fetch("https://chat-room/broadcast", { method: "POST", body: JSON.stringify(event) });
    const data = await res.json();
    return Array.isArray(data?.online) ? data.online : [];
  } catch {
    return [];
  }
}

async function readMarks(env, convo) {
  const { results } = await env.DB.prepare("SELECT reader, last_read_at FROM chat_reads WHERE convo = ?").bind(convo).all();
  const marks = {};
  for (const row of results || []) marks[row.reader] = row.last_read_at;
  return marks;
}

async function unreadCount(env, convo, identity) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM chat_messages WHERE convo = ? AND sender <> ? AND created_at > COALESCE((SELECT last_read_at FROM chat_reads WHERE convo = ? AND reader = ?), 0)"
  )
    .bind(convo, identity, convo, identity)
    .first();
  return row?.n || 0;
}

async function handleConvos(request, env, h, identity) {
  const convos = [];
  for (const convo of CHAT_CONVOS) {
    if (!canAccessConvo(identity, convo)) continue;
    const last = await env.DB.prepare("SELECT * FROM chat_messages WHERE convo = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(convo).first();
    const marks = await readMarks(env, convo);
    const peer = peerOf(identity, convo);
    convos.push({
      id: convo,
      peer,
      unread: await unreadCount(env, convo, identity),
      last: last ? msgOut(last) : null,
      myReadAt: marks[identity] || 0,
      peerReadAt: marks[peer] || 0,
    });
  }
  return h.json(request, { convos });
}

async function handleMessages(request, env, h, identity, convo, url) {
  const beforeRaw = Number(url.searchParams.get("before"));
  const before = Number.isFinite(beforeRaw) && beforeRaw > 0 ? beforeRaw : Number.MAX_SAFE_INTEGER;
  const limitRaw = Number(url.searchParams.get("limit"));
  const limit = Math.min(PAGE_MAX, Math.max(1, Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : PAGE_DEFAULT));
  const { results } = await env.DB.prepare(
    "SELECT * FROM chat_messages WHERE convo = ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT ?"
  )
    .bind(convo, before, limit + 1)
    .all();
  const rows = results || [];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse().map(msgOut);
  const marks = await readMarks(env, convo);
  const peer = peerOf(identity, convo);
  return h.json(request, { messages: page, hasMore, myReadAt: marks[identity] || 0, peerReadAt: marks[peer] || 0 });
}

async function markRead(env, convo, reader, at) {
  await env.DB.prepare(
    "INSERT INTO chat_reads (convo, reader, last_read_at) VALUES (?, ?, ?) ON CONFLICT(convo, reader) DO UPDATE SET last_read_at = MAX(last_read_at, excluded.last_read_at)"
  )
    .bind(convo, reader, at)
    .run();
  const row = await env.DB.prepare("SELECT last_read_at FROM chat_reads WHERE convo = ? AND reader = ?").bind(convo, reader).first();
  return row?.last_read_at || at;
}

async function handleSend(request, env, h, identity, convo, ctx) {
  const parsed = await h.readJsonBody(request);
  if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
  const wantedKind = parsed.body?.kind == null ? "text" : String(parsed.body.kind);
  if (wantedKind !== "text" && wantedKind !== "location") return h.json(request, { error: "照片、影片和語音要用上傳的方式傳送。" }, 400);
  let text = String(parsed.body?.text ?? "").trim();
  let meta = null;
  if (wantedKind === "location") {
    const loc = cleanLocation(parsed.body?.loc);
    if (!loc) return h.json(request, { error: "位置資料不正確。" }, 400);
    meta = loc;
    text = MEDIA_LABELS.location;
  } else {
    if (!text) return h.json(request, { error: "訊息不能是空的。" }, 400);
    if (text.length > MAX_CHAT_TEXT) return h.json(request, { error: `訊息最多 ${MAX_CHAT_TEXT} 個字。` }, 400);
  }
  const rawId = String(parsed.body?.id || "");
  const id = /^[A-Za-z0-9_-]{6,64}$/.test(rawId) ? rawId : `m_${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

  const existing = await env.DB.prepare("SELECT * FROM chat_messages WHERE id = ?").bind(id).first();
  if (existing) {
    if (existing.sender !== identity || existing.convo !== convo) return h.json(request, { error: "訊息編號重複。" }, 409);
    return h.json(request, { ok: true, existed: true, message: msgOut(existing) });
  }
  const now = Date.now();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE sender = ? AND created_at > ?").bind(identity, now - 60 * 1000).first();
  if (recent && recent.n >= SEND_LIMIT_PER_MIN) return h.json(request, { error: "訊息傳太快了，稍等一下。", retryAfter: 60 }, 429);

  const { message, delivery } = await postChatMessage(env, ctx, { id, convo, sender: identity, text, now, kind: wantedKind, meta });
  return h.json(request, { ok: true, message, ...(delivery ? { delivery } : {}) }, 201);
}

/* ---------------------------------------------------------------- media */

function mediaKey(convo, id) {
  return `chat/${convo}/${id}`;
}

function friendlyLimit(kind) {
  if (kind === "image") return "這張照片太大了，請換一張。";
  if (kind === "video") return "影片太大了，最多 25MB（壓縮後的 2 分鐘約 18MB），請錄短一點。";
  return "語音太大了，最多 20MB，請錄短一點。";
}

/** POST /chat/:convo/media — the bytes go to R2, and one message points at them. */
async function handleMediaUpload(request, env, h, identity, convo, url, ctx) {
  if (!env.MEDIA) return h.json(request, { error: "傳照片、影片和語音的功能還沒有啟用。" }, 503);
  const kind = String(url.searchParams.get("kind") || "");
  if (!MEDIA_TYPES[kind]) return h.json(request, { error: "不支援這種檔案。" }, 400);
  const mime = baseMime(request.headers.get("Content-Type"));
  if (!MEDIA_TYPES[kind].includes(mime)) return h.json(request, { error: "不支援這種檔案格式。" }, 415);
  const length = Number(request.headers.get("Content-Length"));
  if (!Number.isFinite(length) || length <= 0) return h.json(request, { error: "檔案是空的。" }, 400);
  if (length > MEDIA_LIMITS[kind]) return h.json(request, { error: friendlyLimit(kind) }, 413);

  const rawId = String(url.searchParams.get("id") || "");
  const id = MEDIA_ID.test(rawId) ? rawId : `m_${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const existing = await env.DB.prepare("SELECT * FROM chat_messages WHERE id = ?").bind(id).first();
  if (existing) {
    if (existing.sender !== identity || existing.convo !== convo) return h.json(request, { error: "訊息編號重複。" }, 409);
    return h.json(request, { ok: true, existed: true, message: msgOut(existing) });
  }
  const now = Date.now();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE sender = ? AND created_at > ?").bind(identity, now - 60 * 1000).first();
  if (recent && recent.n >= SEND_LIMIT_PER_MIN) return h.json(request, { error: "訊息傳太快了，稍等一下。", retryAfter: 60 }, 429);

  const key = mediaKey(convo, id);
  let stored;
  try {
    stored = await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: mime }, customMetadata: { sender: identity, kind } });
  } catch {
    return h.json(request, { error: "上傳失敗，請再試一次。" }, 502);
  }
  const size = Number(stored?.size ?? length);
  if (size > MEDIA_LIMITS[kind]) {
    await env.MEDIA.delete(key).catch(() => {});
    return h.json(request, { error: friendlyLimit(kind) }, 413);
  }
  const meta = { mime, size };
  const dur = clampInt(url.searchParams.get("dur"), 0, 6 * 3600 * 1000);
  const w = clampInt(url.searchParams.get("w"), 1, 20000);
  const hh = clampInt(url.searchParams.get("h"), 1, 20000);
  if (dur != null && kind !== "image") meta.dur = dur;
  if (w != null && hh != null && kind !== "audio") {
    meta.w = w;
    meta.h = hh;
  }
  const { message, delivery } = await postChatMessage(env, ctx, { id, convo, sender: identity, text: MEDIA_LABELS[kind], now, kind, meta });
  return h.json(request, { ok: true, message, ...(delivery ? { delivery } : {}) }, 201);
}

/** GET /chat/:convo/media/:id — only people who may open the conversation get here. */
async function handleMediaGet(request, env, h, convo, id) {
  if (!env.MEDIA) return h.json(request, { error: "找不到。" }, 404);
  const row = await env.DB.prepare("SELECT * FROM chat_messages WHERE id = ? AND convo = ?").bind(id, convo).first();
  if (!row || !MEDIA_TYPES[row.kind]) return h.json(request, { error: "找不到這個檔案。" }, 404);
  const object = await env.MEDIA.get(mediaKey(convo, id));
  if (!object) return h.json(request, { error: "找不到這個檔案。" }, 404);
  const meta = msgOut(row).media || {};
  return new Response(object.body, {
    status: 200,
    headers: {
      ...h.corsHeaders(request),
      "Content-Type": meta.mime || object.httpMetadata?.contentType || "application/octet-stream",
      "Content-Length": String(object.size),
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
      Vary: "Origin, Authorization",
    },
  });
}

/**
 * Store a message, mark it read for its sender, fan it out to the conversation's
 * sockets and push the peer if they are not here. Also used by the dice games for
 * their invite and result lines.
 */
export async function postChatMessage(env, ctx, { id, convo, sender, text, now = Date.now(), kind = "text", meta = null }) {
  if (!CHAT_CONVOS.includes(convo)) throw new Error("This chat is disabled.");
  const msgId = id || `m_${now.toString(36)}${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const metaJson = meta ? JSON.stringify(meta) : null;
  await env.DB.prepare("INSERT INTO chat_messages (id, convo, sender, text, created_at, kind, meta) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(msgId, convo, sender, text, now, kind, metaJson)
    .run();
  await markRead(env, convo, sender, now);
  const message = msgOut({ id: msgId, convo, sender, text, created_at: now, kind, meta: metaJson });
  const peer = peerOf(sender, convo);
  const work = (async () => {
    const online = await notifyRoom(env, convo, { type: "message", message });
    let pushed = null;
    if (!online.includes(peer)) pushed = await sendPushTo(env, peer);
    return { online, pushed };
  })();
  let delivery = null;
  if (ctx?.waitUntil) ctx.waitUntil(work.catch(() => {}));
  else delivery = await work;
  return { message, delivery };
}

async function handleRead(request, env, h, identity, convo) {
  const parsed = await h.readJsonBody(request);
  if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
  const now = Date.now();
  const at = Math.min(now, Math.max(0, Number(parsed.body?.at) || now));
  const saved = await markRead(env, convo, identity, at);
  await notifyRoom(env, convo, { type: "read", convo, reader: identity, at: saved });
  return h.json(request, { ok: true, readAt: saved });
}

async function handleSocket(request, env, h, convo, url) {
  if (request.headers.get("Upgrade") !== "websocket") return h.json(request, { error: "需要 WebSocket。" }, 426);
  const origin = request.headers.get("Origin") || "";
  if (origin && !h.originAllowed(origin)) return h.json(request, { error: "不允許的來源。" }, 403);
  const identity = await h.verifyToken(env, url.searchParams.get("token") || "");
  if (!identity) return h.json(request, { error: "登入已失效，請重新登入。" }, 401);
  if (!canAccessConvo(identity, convo)) return h.json(request, { error: "沒有權限。" }, 403);
  if (!env.CHAT) return h.json(request, { error: "即時連線尚未啟用。" }, 503);
  const headers = new Headers(request.headers);
  headers.set("X-Chat-Identity", identity);
  return roomFor(env, convo).fetch(new Request(`https://chat-room/ws`, { method: "GET", headers }));
}

async function handleSubscribe(request, env, h, identity) {
  const parsed = await h.readJsonBody(request);
  if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
  const sub = parsed.body || {};
  const endpoint = String(sub.endpoint || "");
  if (!isAllowedPushEndpoint(endpoint) || endpoint.length > 1000) return h.json(request, { error: "不支援的通知服務。" }, 400);
  const p256dh = String(sub.keys?.p256dh || "").slice(0, 200);
  const auth = String(sub.keys?.auth || "").slice(0, 100);
  const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE identity = ?").bind(identity).first();
  const exists = await env.DB.prepare("SELECT identity FROM push_subs WHERE endpoint = ?").bind(endpoint).first();
  if (!exists && mine && mine.n >= 10) return h.json(request, { error: "通知裝置太多了。" }, 409);
  await env.DB.prepare(
    "INSERT INTO push_subs (endpoint, identity, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET identity = excluded.identity, p256dh = excluded.p256dh, auth = excluded.auth"
  )
    .bind(endpoint, identity, p256dh, auth, Date.now())
    .run();
  return h.json(request, { ok: true });
}

async function handleUnsubscribe(request, env, h, identity) {
  const parsed = await h.readJsonBody(request);
  if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
  const endpoint = String(parsed.body?.endpoint || "");
  await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ? AND identity = ?").bind(endpoint, identity).run();
  return h.json(request, { ok: true });
}

/**
 * Route /chat/* and /push/*. Returns a Response, or null when the path is not ours.
 * `h` carries helpers from index.js: json, readJsonBody, authenticate, verifyToken, originAllowed.
 */
export async function handleChatRoutes(request, env, ctx, url, h) {
  const path = url.pathname;
  const method = request.method;
  if (!path.startsWith("/chat/") && !path.startsWith("/push/")) return null;

  const ws = /^\/chat\/([a-z]+)\/ws$/.exec(path);
  if (ws && method === "GET") return handleSocket(request, env, h, ws[1], url);

  if (path === "/push/key" && method === "GET") {
    return env.VAPID_PUBLIC ? h.json(request, { key: env.VAPID_PUBLIC }) : h.json(request, { error: "通知尚未啟用。" }, 503);
  }

  const who = await h.authenticate(request, env);
  if (who.response) return who.response;
  const identity = who.identity;

  // Disabled chats are closed to everyone, including stale clients. Stored data is kept.
  const closed = /^\/chat\/([a-z]+)\/(messages|read|media)(?:\/.*)?$/.exec(path);
  if (closed && closed[1] !== "D" && Object.prototype.hasOwnProperty.call(CHAT_NAMES, closed[1]) && !CHAT_CONVOS.includes(closed[1])) {
    return h.json(request, { error: "這個聊天室已關閉。" }, 403);
  }

  if (path === "/chat/convos" && method === "GET") return handleConvos(request, env, h, identity);
  if (path === "/push/subscribe" && method === "POST") {
    if (identity !== "D" && !CHAT_CONVOS.includes(identity)) return h.json(request, { error: "這個聊天室已關閉。" }, 403);
    return handleSubscribe(request, env, h, identity);
  }
  if (path === "/push/subscribe" && method === "DELETE") return handleUnsubscribe(request, env, h, identity);
  if (path === "/push/test" && method === "POST") {
    const results = await sendPushTo(env, identity);
    return h.json(request, { ok: true, sent: results.length, results });
  }

  const media = /^\/chat\/([a-z]+)\/media(?:\/([A-Za-z0-9_-]{6,64}))?$/.exec(path);
  if (media) {
    const convo = media[1];
    if (!CHAT_CONVOS.includes(convo)) return h.json(request, { error: "找不到這個對話。" }, 404);
    if (!canAccessConvo(identity, convo)) return h.json(request, { error: "沒有權限。" }, 403);
    if (!media[2] && method === "POST") return handleMediaUpload(request, env, h, identity, convo, url, ctx);
    if (media[2] && method === "GET") return handleMediaGet(request, env, h, convo, media[2]);
    return h.json(request, { error: "找不到。" }, 404);
  }

  const m = /^\/chat\/([a-z]+)\/(messages|read)$/.exec(path);
  if (m) {
    const convo = m[1];
    if (!CHAT_CONVOS.includes(convo)) return h.json(request, { error: "找不到這個對話。" }, 404);
    if (!canAccessConvo(identity, convo)) return h.json(request, { error: "沒有權限。" }, 403);
    if (m[2] === "messages" && method === "GET") return handleMessages(request, env, h, identity, convo, url);
    if (m[2] === "messages" && method === "POST") return handleSend(request, env, h, identity, convo, ctx);
    if (m[2] === "read" && method === "POST") return handleRead(request, env, h, identity, convo);
  }
  return h.json(request, { error: "找不到。" }, 404);
}
