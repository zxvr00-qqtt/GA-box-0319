/**
 * game-hub-api: stores the published content document in D1.
 *   GET  /content  public, never cached
 *   PUT  /content  body { pin, content }  — D's PIN is checked here (Worker secret D_PIN)
 * The PIN is never in this file. D1 binding: DB. Secret binding: D_PIN.
 */
const ALLOWED_ORIGINS = ["https://zxvr00-qqtt.github.io"];
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const MAX_BODY = 400 * 1024;
const IP_LIMIT = 5; // failed PINs per IP ...
const IP_WINDOW_MS = 10 * 60 * 1000; // ... per 10 minutes
const GLOBAL_LIMIT = 30; // failed PINs from everyone per hour
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;
const FAIL_DELAY_MS = 500;

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const ok = ALLOWED_ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin);
  const headers = {
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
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

async function sha256(text) {
  const bytes = new TextEncoder().encode(String(text));
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function pinMatches(given, expected) {
  if (!expected) return false;
  const [a, b] = await Promise.all([sha256(`pin:${given}`), sha256(`pin:${expected}`)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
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

async function readRow(env) {
  const row = await env.DB.prepare("SELECT version, published_at, doc FROM content WHERE id = 'main'").first();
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

async function handlePut(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const now = Date.now();
  const wait = await checkLimits(env, ip, now);
  if (wait) {
    return json(request, { error: "嘗試太多次，請稍後再試。", retryAfter: wait }, 429, { "Retry-After": String(wait) });
  }

  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY) return json(request, { error: "內容太大。" }, 413);
  const text = await request.text();
  if (text.length > MAX_BODY) return json(request, { error: "內容太大。" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json(request, { error: "內容不是有效的 JSON。" }, 400);
  }

  if (!(await pinMatches(String(body?.pin ?? ""), env.D_PIN))) {
    await env.DB.prepare("INSERT INTO pin_fail (ip, ts) VALUES (?, ?)").bind(ip, now).run();
    await new Promise((resolve) => setTimeout(resolve, FAIL_DELAY_MS));
    return json(request, { error: "PIN 不正確。" }, 401);
  }
  await env.DB.prepare("DELETE FROM pin_fail WHERE ip = ?").bind(ip).run();

  const problem = validateContent(body.content);
  if (problem) return json(request, { error: problem }, 400);

  const current = await env.DB.prepare("SELECT version FROM content WHERE id = 'main'").first();
  const version = (Number(current?.version) > 0 ? Number(current.version) : 0) + 1;
  const publishedAt = taipeiNow();
  const doc = JSON.stringify({
    pools: body.content.pools,
    gameSettings: body.content.gameSettings,
    ...(body.content.kuji ? { kuji: body.content.kuji } : {}),
  });
  await env.DB.prepare(
    "INSERT INTO content (id, version, published_at, doc) VALUES ('main', ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET version = excluded.version, published_at = excluded.published_at, doc = excluded.doc"
  )
    .bind(version, publishedAt, doc)
    .run();
  return json(request, { ok: true, version, publishedAt });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    try {
      if (url.pathname === "/" || url.pathname === "/health") {
        return json(request, { ok: true, service: "game-hub-api" });
      }
      if (url.pathname === "/content" && request.method === "GET") {
        const content = await readRow(env);
        if (!content) return json(request, { error: "還沒有發布過題庫。" }, 404);
        return json(request, content);
      }
      if (url.pathname === "/content" && request.method === "PUT") {
        return await handlePut(request, env);
      }
      return json(request, { error: "找不到。" }, 404);
    } catch (err) {
      return json(request, { error: "伺服器發生錯誤。" }, 500);
    }
  },
};
