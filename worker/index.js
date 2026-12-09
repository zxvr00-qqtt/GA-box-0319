/**
 * game-hub-api: content and wishes for the game hub, stored in D1.
 *
 * Identities (PINs are Worker secrets, never in this file):
 *   D       secret D_PIN         can read and write everything
 *   greace  secret GREACE_PIN    reads own content, reads and writes own wishes
 *   marisa  secret MARISA_PIN    reads own content, reads and writes own wishes
 *
 * POST   /login                   { role: "D"|"mitive", pin }  -> { token, role, player, name }
 * GET    /content?player=ID       own content (D: any)      Authorization: Bearer <token>
 * PUT    /content?player=ID       { content }  D only; the server bumps version and time
 * GET    /wishes[?player=ID]      own wishes (D: one player, or all when omitted)
 * POST   /wishes                  { text, player?, id?, createdAt?, fulfilled?, fulfilledAt? }
 * PATCH  /wishes/:id              { fulfilled }  D only
 * DELETE /wishes/:id              D, or the player who made that wish
 * GET    /content                 legacy, public, frozen copy for app versions before v25
 *
 * Chat, chat media and Web Push routes (/chat/*, /push/*) live in chat.js; online dice
 * games (/game/*) in game.js; the per-player location choice (/location-consent) in
 * consent.js; see the lists there.
 *
 * Instead of a token, a request may carry the PIN in an X-Pin header; both are
 * verified here. Failed PINs are rate limited per IP and globally.
 */
const ALLOWED_ORIGINS = ["https://zxvr00-qqtt.github.io"];
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const MAX_BODY = 400 * 1024;
const IP_LIMIT = 5; // failed PINs per IP ...
const IP_WINDOW_MS = 10 * 60 * 1000; // ... per 10 minutes
const GLOBAL_LIMIT = 30; // failed PINs from everyone per hour
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;
const FAIL_DELAY_MS = 500;
const TOKEN_TTL_MS = 120 * 24 * 60 * 60 * 1000;
const MAX_WISH_TEXT = 400;
const MAX_WISHES_PER_PLAYER = 200;

export const PLAYERS = Object.freeze({
  greace: { name: "GREACE", secret: "GREACE_PIN" },
  marisa: { name: "MARISA", secret: "MARISA_PIN" },
  lisa: { name: "LISA", secret: "LISA_PIN" },
});

import { handleChatRoutes } from "./chat.js";
import { handleGameRoutes } from "./game.js";
import { handleConsentRoutes } from "./consent.js";
import { handleWallpaperRoutes } from "./wallpaper.js";
export { ChatRoom } from "./chat.js";
export { GameRoom } from "./game.js";

function originAllowed(origin) {
  return ALLOWED_ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin);
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const ok = ALLOWED_ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin);
  const headers = {
    "Access-Control-Allow-Methods": "GET, PUT, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Pin",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (ok) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(request, body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      ...corsHeaders(request),
      ...extra,
    },
  });
}

function taipeiNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}:${get("second")}+08:00`;
}

const enc = new TextEncoder();

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(String(text))));
}

async function pinMatches(given, expected) {
  if (!expected) return false;
  const [a, b] = await Promise.all([sha256(`pin:${given}`), sha256(`pin:${expected}`)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function b64url(bytes) {
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text) {
  const pad = "=".repeat((4 - (text.length % 4)) % 4);
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

async function hmacKey(env, usage) {
  return crypto.subtle.importKey("raw", enc.encode(String(env.TOKEN_KEY || "")), { name: "HMAC", hash: "SHA-256" }, false, usage);
}

function secretFor(env, identity) {
  return identity === "D" ? env.D_PIN : env[PLAYERS[identity]?.secret];
}

/** Short fingerprint of the current PIN, so changing a PIN also invalidates old tokens. */
async function pinStamp(env, identity) {
  const bytes = await sha256(`stamp:${identity}:${secretFor(env, identity) || ""}`);
  return b64url(bytes).slice(0, 10);
}

export async function signToken(env, identity, now = Date.now()) {
  if (!env.TOKEN_KEY) throw new Error("TOKEN_KEY missing");
  const payload = { i: identity, e: now + TOKEN_TTL_MS, h: await pinStamp(env, identity) };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(env, ["sign"]), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

async function verifyToken(env, token, now = Date.now()) {
  if (!env.TOKEN_KEY || typeof token !== "string") return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(env, ["verify"]), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!payload || payload.e < now) return null;
    if (payload.i !== "D" && !PLAYERS[payload.i]) return null;
    if (payload.h !== (await pinStamp(env, payload.i))) return null;
    return payload.i;
  } catch {
    return null;
  }
}

/** Which identity does this PIN belong to? Checks every secret so timing does not reveal which. */
async function identityForPin(env, pin, allowed) {
  let found = null;
  for (const id of ["D", ...Object.keys(PLAYERS)]) {
    const hit = await pinMatches(pin, secretFor(env, id));
    if (hit && (!allowed || allowed.includes(id))) found = found || id;
  }
  return found;
}

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function validateContent(content) {
  if (!isObject(content)) return "內容格式不正確。";
  if (!Array.isArray(content.pools) || content.pools.length === 0 || content.pools.length > 60) {
    return "題庫數量不正確。";
  }
  for (const pool of content.pools) {
    if (!isObject(pool) || typeof pool.id !== "string" || typeof pool.name !== "string" || !Array.isArray(pool.items)) {
      return "題庫格式不正確。";
    }
    if (pool.items.length > 500) return "單一題庫的項目太多。";
  }
  if (!isObject(content.gameSettings)) return "遊戲設定格式不正確。";
  if (content.kuji !== undefined && !isObject(content.kuji)) return "一番賞設定格式不正確。";
  return "";
}

async function readRow(env, id) {
  const row = await env.DB.prepare("SELECT version, published_at, doc FROM content WHERE id = ?").bind(id).first();
  if (!row) return null;
  const doc = JSON.parse(row.doc);
  return { app: "任務遊戲盒", version: row.version, publishedAt: row.published_at, ...doc };
}

async function checkLimits(env, ip, now) {
  await env.DB.prepare("DELETE FROM pin_fail WHERE ts < ?").bind(now - GLOBAL_WINDOW_MS).run();
  const mine = await env.DB.prepare("SELECT COUNT(*) AS n, MIN(ts) AS first FROM pin_fail WHERE ip = ? AND ts > ?")
    .bind(ip, now - IP_WINDOW_MS)
    .first();
  if (mine && mine.n >= IP_LIMIT) {
    return Math.max(1, Math.ceil((mine.first + IP_WINDOW_MS - now) / 1000));
  }
  const all = await env.DB.prepare("SELECT COUNT(*) AS n, MIN(ts) AS first FROM pin_fail WHERE ts > ?")
    .bind(now - GLOBAL_WINDOW_MS)
    .first();
  if (all && all.n >= GLOBAL_LIMIT) {
    return Math.max(1, Math.ceil((all.first + GLOBAL_WINDOW_MS - now) / 1000));
  }
  return 0;
}

function tooMany(request, wait) {
  return json(request, { error: "嘗試太多次，請稍後再試。", retryAfter: wait }, 429, { "Retry-After": String(wait) });
}

async function recordFailure(env, ip, now) {
  await env.DB.prepare("INSERT INTO pin_fail (ip, ts) VALUES (?, ?)").bind(ip, now).run();
  await new Promise((resolve) => setTimeout(resolve, FAIL_DELAY_MS));
}

/**
 * Who is calling? Returns { identity } or { response } (401/429).
 * A bearer token is checked without touching the rate limit table; a bare PIN
 * header is counted like a login attempt.
 */
async function authenticate(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  if (bearer) {
    const identity = await verifyToken(env, bearer[1].trim());
    if (identity) return { identity };
    return { response: json(request, { error: "登入已失效，請重新登入。" }, 401) };
  }
  const pin = request.headers.get("X-Pin");
  if (pin != null) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const now = Date.now();
    const wait = await checkLimits(env, ip, now);
    if (wait) return { response: tooMany(request, wait) };
    const identity = await identityForPin(env, String(pin));
    if (!identity) {
      await recordFailure(env, ip, now);
      return { response: json(request, { error: "PIN 不正確。" }, 401) };
    }
    await env.DB.prepare("DELETE FROM pin_fail WHERE ip = ?").bind(ip).run();
    return { identity };
  }
  return { response: json(request, { error: "請先登入。" }, 401) };
}

async function readJsonBody(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY) return { error: "內容太大。", status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: "內容太大。", status: 413 };
  try {
    return { body: text ? JSON.parse(text) : {} };
  } catch {
    return { error: "內容不是有效的 JSON。", status: 400 };
  }
}

async function handleLogin(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Date.now();
  const wait = await checkLimits(env, ip, now);
  if (wait) return tooMany(request, wait);
  const parsed = await readJsonBody(request);
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status);
  const role = parsed.body?.role;
  if (role !== "D" && role !== "mitive") return json(request, { error: "身份不正確。" }, 400);
  const allowed = role === "D" ? ["D"] : Object.keys(PLAYERS);
  const identity = await identityForPin(env, String(parsed.body?.pin ?? ""), allowed);
  if (!identity) {
    await recordFailure(env, ip, now);
    return json(request, { error: "PIN 不正確。" }, 401);
  }
  await env.DB.prepare("DELETE FROM pin_fail WHERE ip = ?").bind(ip).run();
  const token = await signToken(env, identity);
  return json(request, {
    ok: true,
    role,
    player: identity === "D" ? null : identity,
    name: identity === "D" ? "D" : PLAYERS[identity].name,
    token,
  });
}

function playerParam(url, identity, { allowAll = false } = {}) {
  const raw = url.searchParams.get("player");
  if (raw == null || raw === "") {
    if (identity !== "D") return { player: identity };
    return allowAll ? { player: "all" } : { error: "請指定玩家。", status: 400 };
  }
  if (raw === "all" && allowAll) {
    return identity === "D" ? { player: "all" } : { error: "沒有權限。", status: 403 };
  }
  if (!PLAYERS[raw]) return { error: "找不到這位玩家。", status: 404 };
  if (identity !== "D" && identity !== raw) return { error: "沒有權限。", status: 403 };
  return { player: raw };
}

async function handleContentGet(request, env, url) {
  const hasPlayer = url.searchParams.has("player");
  const hasAuth = request.headers.has("Authorization") || request.headers.has("X-Pin");
  if (!hasPlayer && !hasAuth) {
    // Legacy public copy for older app versions; no longer updated.
    const legacy = await readRow(env, "main");
    return legacy ? json(request, legacy) : json(request, { error: "還沒有發布過題庫。" }, 404);
  }
  const who = await authenticate(request, env);
  if (who.response) return who.response;
  const target = playerParam(url, who.identity);
  if (target.error) return json(request, { error: target.error }, target.status);
  const content = await readRow(env, target.player);
  if (!content) return json(request, { error: "還沒有發布過題庫。" }, 404);
  return json(request, { ...content, player: target.player });
}

async function handleContentPut(request, env, url) {
  if (!url.searchParams.has("player")) {
    return json(request, { error: "請更新 App 後再同步。" }, 410);
  }
  const who = await authenticate(request, env);
  if (who.response) return who.response;
  if (who.identity !== "D") return json(request, { error: "只有 D 可以修改題庫。" }, 403);
  const target = playerParam(url, who.identity);
  if (target.error) return json(request, { error: target.error }, target.status);
  const parsed = await readJsonBody(request);
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status);
  const problem = validateContent(parsed.body?.content);
  if (problem) return json(request, { error: problem }, 400);

  const content = parsed.body.content;
  const current = await env.DB.prepare("SELECT version FROM content WHERE id = ?").bind(target.player).first();
  const version = (Number(current?.version) > 0 ? Number(current.version) : 0) + 1;
  const publishedAt = taipeiNow();
  const doc = JSON.stringify({
    pools: content.pools,
    gameSettings: content.gameSettings,
    ...(content.kuji ? { kuji: content.kuji } : {}),
  });
  await env.DB.prepare(
    "INSERT INTO content (id, version, published_at, doc) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET version = excluded.version, published_at = excluded.published_at, doc = excluded.doc"
  )
    .bind(target.player, version, publishedAt, doc)
    .run();
  return json(request, { ok: true, player: target.player, version, publishedAt });
}

/* ---------------------------------------------------------------- wishes */

function wishOut(row) {
  return {
    id: row.id,
    player: row.player,
    role: row.author,
    text: row.text,
    createdAt: row.created_at,
    fulfilled: Boolean(row.fulfilled),
    fulfilledAt: row.fulfilled ? row.fulfilled_at ?? row.created_at : null,
  };
}

async function listWishesFor(env, player) {
  const { results } = await env.DB.prepare(
    "SELECT id, player, author, text, created_at, fulfilled, fulfilled_at FROM wishes WHERE player = ? ORDER BY created_at DESC, id DESC"
  )
    .bind(player)
    .all();
  return (results || []).map(wishOut);
}

async function handleWishesGet(request, env, url) {
  const who = await authenticate(request, env);
  if (who.response) return who.response;
  const target = playerParam(url, who.identity, { allowAll: true });
  if (target.error) return json(request, { error: target.error }, target.status);
  if (target.player === "all") {
    const players = {};
    for (const id of Object.keys(PLAYERS)) players[id] = await listWishesFor(env, id);
    return json(request, { players });
  }
  return json(request, { player: target.player, wishes: await listWishesFor(env, target.player) });
}

async function handleWishPost(request, env, url) {
  const who = await authenticate(request, env);
  if (who.response) return who.response;
  const parsed = await readJsonBody(request);
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status);
  const body = parsed.body || {};

  let player;
  if (who.identity === "D") {
    player = String(body.player || url.searchParams.get("player") || "");
    if (!PLAYERS[player]) return json(request, { error: "請指定玩家。" }, 400);
  } else {
    player = who.identity;
    if (body.player && body.player !== player) return json(request, { error: "沒有權限。" }, 403);
  }
  const text = String(body.text ?? "").trim().slice(0, MAX_WISH_TEXT);
  if (!text) return json(request, { error: "請先寫下想做或想嘗試的事。" }, 400);
  const id = String(body.id || "").trim() || `wish_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return json(request, { error: "願望編號不正確。" }, 400);

  const existing = await env.DB.prepare("SELECT id, player FROM wishes WHERE id = ?").bind(id).first();
  if (existing) {
    // Retries (and migration reruns) are safe: the same id is never inserted twice.
    if (existing.player !== player) return json(request, { error: "願望編號已被使用。" }, 409);
    const row = await env.DB.prepare(
      "SELECT id, player, author, text, created_at, fulfilled, fulfilled_at FROM wishes WHERE id = ?"
    )
      .bind(id)
      .first();
    return json(request, { ok: true, existed: true, wish: wishOut(row) });
  }
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM wishes WHERE player = ?").bind(player).first();
  if (count && count.n >= MAX_WISHES_PER_PLAYER) return json(request, { error: "願望太多了，先刪掉一些再許。" }, 409);

  const now = Date.now();
  const createdAt = Number.isFinite(Number(body.createdAt)) && Number(body.createdAt) > 0 ? Math.min(Number(body.createdAt), now) : now;
  const fulfilled = who.identity === "D" && body.fulfilled ? 1 : 0;
  const fulfilledAt = fulfilled ? Math.min(Number(body.fulfilledAt) || createdAt, now) : null;
  const author = who.identity === "D" ? "D" : who.identity;
  await env.DB.prepare(
    "INSERT INTO wishes (id, player, author, text, created_at, fulfilled, fulfilled_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(id, player, author, text, createdAt, fulfilled, fulfilledAt)
    .run();
  return json(request, { ok: true, wish: wishOut({ id, player, author, text, created_at: createdAt, fulfilled, fulfilled_at: fulfilledAt }) }, 201);
}

async function handleWishPatch(request, env, id) {
  const who = await authenticate(request, env);
  if (who.response) return who.response;
  if (who.identity !== "D") return json(request, { error: "只有 D 可以標記已實現。" }, 403);
  const parsed = await readJsonBody(request);
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status);
  const row = await env.DB.prepare("SELECT id FROM wishes WHERE id = ?").bind(id).first();
  if (!row) return json(request, { error: "找不到這則願望。" }, 404);
  const fulfilled = parsed.body?.fulfilled ? 1 : 0;
  await env.DB.prepare("UPDATE wishes SET fulfilled = ?, fulfilled_at = ? WHERE id = ?")
    .bind(fulfilled, fulfilled ? Date.now() : null, id)
    .run();
  const out = await env.DB.prepare(
    "SELECT id, player, author, text, created_at, fulfilled, fulfilled_at FROM wishes WHERE id = ?"
  )
    .bind(id)
    .first();
  return json(request, { ok: true, wish: wishOut(out) });
}

async function handleWishDelete(request, env, id) {
  const who = await authenticate(request, env);
  if (who.response) return who.response;
  const row = await env.DB.prepare("SELECT id, player, author FROM wishes WHERE id = ?").bind(id).first();
  // A player must not learn whether another player's wish exists.
  if (!row || (who.identity !== "D" && row.player !== who.identity)) {
    return json(request, { error: "找不到這則願望。" }, 404);
  }
  if (who.identity !== "D" && row.author !== who.identity) {
    return json(request, { error: "只能刪掉自己許的願望。" }, 403);
  }
  await env.DB.prepare("DELETE FROM wishes WHERE id = ?").bind(id).run();
  return json(request, { ok: true });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    try {
      const path = url.pathname;
      const method = request.method;
      if (path === "/" || path === "/health") return json(request, { ok: true, service: "game-hub-api" });
      if (path === "/login" && method === "POST") return await handleLogin(request, env);
      if (path === "/content" && method === "GET") return await handleContentGet(request, env, url);
      if (path === "/content" && method === "PUT") return await handleContentPut(request, env, url);
      if (path === "/wishes" && method === "GET") return await handleWishesGet(request, env, url);
      if (path === "/wishes" && method === "POST") return await handleWishPost(request, env, url);
      const wishId = /^\/wishes\/([A-Za-z0-9_-]{1,64})$/.exec(path);
      if (wishId && method === "PATCH") return await handleWishPatch(request, env, wishId[1]);
      if (wishId && method === "DELETE") return await handleWishDelete(request, env, wishId[1]);
      const helpers = { json, readJsonBody, authenticate, verifyToken, originAllowed, corsHeaders };
      const chat = await handleChatRoutes(request, env, ctx, url, helpers);
      if (chat) return chat;
      const game = await handleGameRoutes(request, env, ctx, url, helpers);
      if (game) return game;
      const consent = await handleConsentRoutes(request, env, ctx, url, helpers);
      if (consent) return consent;
      const wallpaper = await handleWallpaperRoutes(request, env, ctx, url, helpers);
      if (wallpaper) return wallpaper;
      return json(request, { error: "找不到。" }, 404);
    } catch (err) {
      return json(request, { error: "伺服器發生錯誤。" }, 500);
    }
  },
};
