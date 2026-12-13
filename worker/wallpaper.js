/**
 * Per-person background images for game-hub-api (v38).
 *
 * /wallpaper        App background (home and games)
 * /wallpaper-chat   chat-room background (falls back to the App one in the client)
 * GET the JPEG (404 if none), GET /meta, PUT a JPEG, PATCH { overlay, blur, scale, fx, fy }, DELETE.
 *
 * R2 keys: wallpaper/{identity} and wallpaper-chat/{identity}. Only that person can
 * read or write them. Overlay, blur, and the relative crop (scale, fx, fy) live in
 * the object's custom metadata, so no D1 table is needed.
 *
 * v48: the chat background can be a solid colour instead of a photo. It lives in its own R2 object
 * wallpaper-chat-color/{identity} (JSON body { color, overlay }), so photo objects are never rewritten.
 * Choosing a colour deletes the chat photo, uploading a chat photo deletes the colour, and DELETE of
 * /wallpaper-chat removes both. GET /wallpaper-chat/meta adds `color` (null when none).
 */
export const WALLPAPER_LIMIT = 4 * 1024 * 1024;
export const WALLPAPER_DEFAULTS = Object.freeze({ overlay: 40, blur: 0, scale: 1, fx: 0.5, fy: 0.5 });
export const WALLPAPER_IDENTITIES = Object.freeze(["D", "greace", "marisa", "lisa"]);
export const WALLPAPER_KINDS = Object.freeze({ app: "app", chat: "chat" });
export const WALLPAPER_PREFIX = Object.freeze({ app: "wallpaper/", chat: "wallpaper-chat/" });
export const WALLPAPER_SCALE_MIN = 0.1;
export const WALLPAPER_SCALE_MAX = 3;
export const CHAT_COLOR_PREFIX = "wallpaper-chat-color/";
export const CHAT_COLOR_DEFAULT_OVERLAY = 0;

/** "#rgb" or "#rrggbb" (any case) -> "#RRGGBB", otherwise null. */
export function normalizeColor(value) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value ?? "").trim());
  if (!m) return null;
  let hex = m[1].toUpperCase();
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  return `#${hex}`;
}

export function chatColorKey(identity) {
  return `${CHAT_COLOR_PREFIX}${identity}`;
}

async function readChatColor(env, identity) {
  const object = await env.MEDIA.get(chatColorKey(identity));
  if (!object) return null;
  let data = null;
  try {
    data = JSON.parse(await new Response(object.body).text());
  } catch {
    data = null;
  }
  const color = normalizeColor(data?.color);
  if (!color) return null;
  return { color, overlay: clampOverlay(data?.overlay, CHAT_COLOR_DEFAULT_OVERLAY), updatedAt: Number(data?.updatedAt) || 0 };
}

const JPEG = "image/jpeg";

/** Parse /wallpaper or /wallpaper-chat, optionally /meta. */
export function wallpaperPath(pathname) {
  const m = /^\/wallpaper(?:-(chat))?(\/meta)?$/.exec(pathname);
  if (!m) return null;
  return { kind: m[1] ? "chat" : "app", meta: Boolean(m[2]) };
}

export function wallpaperKey(identity, kind = "app") {
  const prefix = WALLPAPER_PREFIX[kind] || WALLPAPER_PREFIX.app;
  return `${prefix}${identity}`;
}

export function clampOverlay(value, fallback = WALLPAPER_DEFAULTS.overlay) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(80, Math.max(0, n)) : fallback;
}

export function clampBlur(value, fallback = WALLPAPER_DEFAULTS.blur) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(12, Math.max(0, n)) : fallback;
}

export function clampScale(value, fallback = WALLPAPER_DEFAULTS.scale) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(WALLPAPER_SCALE_MAX, Math.max(WALLPAPER_SCALE_MIN, Math.round(n * 10000) / 10000));
}

export function clampFocal(value, fallback = 0.5) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(3, Math.max(-2, Math.round(n * 10000) / 10000));
}

function settingsOf(meta = {}) {
  return {
    overlay: clampOverlay(meta.overlay),
    blur: clampBlur(meta.blur),
    scale: clampScale(meta.scale),
    fx: clampFocal(meta.fx),
    fy: clampFocal(meta.fy),
    w: Math.max(0, Math.round(Number(meta.w)) || 0),
    h: Math.max(0, Math.round(Number(meta.h)) || 0),
    updatedAt: Number(meta.updatedAt) || 0,
  };
}

function metaToStored(settings) {
  return {
    overlay: String(settings.overlay),
    blur: String(settings.blur),
    scale: String(settings.scale),
    fx: String(settings.fx),
    fy: String(settings.fy),
    w: String(settings.w),
    h: String(settings.h),
    updatedAt: String(settings.updatedAt),
  };
}

function publicSettings(settings, size = 0) {
  return {
    has: true,
    overlay: settings.overlay,
    blur: settings.blur,
    scale: settings.scale,
    fx: settings.fx,
    fy: settings.fy,
    w: settings.w,
    h: settings.h,
    size: Number(size) || 0,
    updatedAt: settings.updatedAt,
  };
}

function metaHeaders(request, h, extra = {}) {
  return {
    ...h.corsHeaders(request),
    "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin, Authorization",
    ...extra,
  };
}

function payloadOf(object, has) {
  if (!has) {
    return { has: false, ...WALLPAPER_DEFAULTS, w: 0, h: 0, size: 0, updatedAt: 0 };
  }
  const settings = settingsOf(object?.customMetadata || {});
  return publicSettings(settings, object.size);
}

export async function handleWallpaperRoutes(request, env, ctx, url, h) {
  const colorRoute = url.pathname === "/wallpaper-chat/color";
  const parsedPath = colorRoute ? { kind: "chat", meta: false } : wallpaperPath(url.pathname);
  if (!parsedPath) return null;
  const { kind, meta } = parsedPath;

  const auth = await h.authenticate(request, env);
  if (auth.response) return auth.response;
  const identity = auth.identity;
  if (!WALLPAPER_IDENTITIES.includes(identity)) return h.json(request, { error: "請先登入。" }, 401);
  if (!env.MEDIA) return h.json(request, { error: "背景圖功能還沒有啟用。" }, 503);

  const key = wallpaperKey(identity, kind);
  const method = request.method;

  if (meta && method === "GET") {
    const object = await env.MEDIA.head(key);
    const payload = payloadOf(object, Boolean(object));
    if (kind === "chat") {
      const solid = await readChatColor(env, identity);
      payload.color = solid && !object ? solid.color : null;
      if (solid && !object) {
        payload.colorOverlay = solid.overlay;
        payload.colorUpdatedAt = solid.updatedAt;
      }
    }
    return h.json(request, payload);
  }

  if (colorRoute && method === "PUT") {
    const parsed = await h.readJsonBody(request);
    if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
    const color = normalizeColor(parsed.body?.color);
    if (!color) return h.json(request, { error: "顏色格式不對。" }, 400);
    const prev = await readChatColor(env, identity);
    const overlay = parsed.body?.overlay != null ? clampOverlay(parsed.body.overlay) : prev ? prev.overlay : CHAT_COLOR_DEFAULT_OVERLAY;
    const updatedAt = Date.now();
    try {
      await env.MEDIA.put(chatColorKey(identity), JSON.stringify({ color, overlay, updatedAt }), {
        httpMetadata: { contentType: "application/json" },
      });
      // a chat uses either a photo or a colour
      await env.MEDIA.delete(key);
    } catch {
      return h.json(request, { error: "儲存失敗，請再試一次。" }, 502);
    }
    return h.json(request, { ok: true, color: { color, overlay, updatedAt } });
  }

  if (colorRoute) return h.json(request, { error: "找不到。" }, 404);

  if (!meta && method === "GET") {
    const object = await env.MEDIA.get(key);
    if (!object) return h.json(request, { error: "還沒有設定背景圖。" }, 404);
    const etag = object.httpEtag || object.etag || `"${object.customMetadata?.updatedAt || "0"}-${object.size}"`;
    if (request.headers.get("If-None-Match") === etag) {
      return new Response(null, { status: 304, headers: metaHeaders(request, h, { ETag: etag }) });
    }
    const settings = settingsOf(object.customMetadata);
    return new Response(object.body, {
      status: 200,
      headers: metaHeaders(request, h, {
        "Content-Type": object.httpMetadata?.contentType || JPEG,
        "Content-Length": String(object.size),
        "Content-Disposition": "inline",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        ETag: etag,
        "X-Wallpaper-Overlay": String(settings.overlay),
        "X-Wallpaper-Blur": String(settings.blur),
        "X-Wallpaper-Scale": String(settings.scale),
        "X-Wallpaper-Fx": String(settings.fx),
        "X-Wallpaper-Fy": String(settings.fy),
      }),
    });
  }

  if (!meta && method === "PUT") {
    const mime = String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (mime !== JPEG) return h.json(request, { error: "請用 JPEG 圖片。" }, 415);
    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isFinite(length) || length <= 0) return h.json(request, { error: "檔案是空的。" }, 400);
    if (length > WALLPAPER_LIMIT) return h.json(request, { error: "這張照片太大了，請換一張。" }, 413);
    const overlay = clampOverlay(url.searchParams.get("overlay"));
    const blur = clampBlur(url.searchParams.get("blur"));
    const scale = url.searchParams.has("scale") ? clampScale(url.searchParams.get("scale")) : WALLPAPER_DEFAULTS.scale;
    const fx = url.searchParams.has("fx") ? clampFocal(url.searchParams.get("fx")) : WALLPAPER_DEFAULTS.fx;
    const fy = url.searchParams.has("fy") ? clampFocal(url.searchParams.get("fy")) : WALLPAPER_DEFAULTS.fy;
    const w = Math.max(0, Math.round(Number(url.searchParams.get("w"))) || 0);
    const hh = Math.max(0, Math.round(Number(url.searchParams.get("h"))) || 0);
    const updatedAt = Date.now();
    const settings = { overlay, blur, scale, fx, fy, w, h: hh, updatedAt };
    let stored;
    try {
      stored = await env.MEDIA.put(key, request.body, {
        httpMetadata: { contentType: JPEG },
        customMetadata: metaToStored(settings),
      });
      if (kind === "chat") await env.MEDIA.delete(chatColorKey(identity)).catch(() => {});
    } catch {
      return h.json(request, { error: "上傳失敗，請再試一次。" }, 502);
    }
    const size = Number(stored?.size ?? length);
    if (size > WALLPAPER_LIMIT) {
      await env.MEDIA.delete(key).catch(() => {});
      return h.json(request, { error: "這張照片太大了，請換一張。" }, 413);
    }
    return h.json(request, { ok: true, wallpaper: publicSettings(settings, size) }, 201);
  }

  if (!meta && method === "PATCH") {
    const parsed = await h.readJsonBody(request);
    if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
    const object = await env.MEDIA.head(key);
    if (!object) return h.json(request, { error: "還沒有設定背景圖。" }, 404);
    const prev = settingsOf(object.customMetadata);
    const overlay = parsed.body?.overlay != null ? clampOverlay(parsed.body.overlay) : prev.overlay;
    const blur = parsed.body?.blur != null ? clampBlur(parsed.body.blur) : prev.blur;
    const scale = parsed.body?.scale != null ? clampScale(parsed.body.scale) : prev.scale;
    const fx = parsed.body?.fx != null ? clampFocal(parsed.body.fx) : prev.fx;
    const fy = parsed.body?.fy != null ? clampFocal(parsed.body.fy) : prev.fy;
    const updatedAt = Date.now();
    const settings = { overlay, blur, scale, fx, fy, w: prev.w, h: prev.h, updatedAt };
    const fresh = await env.MEDIA.get(key);
    if (!fresh) return h.json(request, { error: "還沒有設定背景圖。" }, 404);
    try {
      await env.MEDIA.put(key, fresh.body, {
        httpMetadata: { contentType: fresh.httpMetadata?.contentType || JPEG },
        customMetadata: metaToStored(settings),
      });
    } catch {
      return h.json(request, { error: "儲存失敗，請再試一次。" }, 502);
    }
    return h.json(request, { ok: true, wallpaper: publicSettings(settings, object.size) });
  }

  if (!meta && method === "DELETE") {
    await env.MEDIA.delete(key).catch(() => {});
    if (kind === "chat") await env.MEDIA.delete(chatColorKey(identity)).catch(() => {});
    return h.json(request, { ok: true, wallpaper: { has: false, ...WALLPAPER_DEFAULTS, w: 0, h: 0, size: 0, updatedAt: 0 } });
  }

  return h.json(request, { error: "找不到。" }, 404);
}
