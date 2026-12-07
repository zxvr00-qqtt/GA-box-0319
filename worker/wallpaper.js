/**
 * Per-person background images for game-hub-api (v37).
 *
 * /wallpaper        App background (home and games)
 * /wallpaper-chat   chat-room background (falls back to the App one in the client)
 * GET the JPEG (404 if none), GET /meta, PUT a JPEG, PATCH { overlay, blur }, DELETE.
 *
 * R2 keys: wallpaper/{identity} and wallpaper-chat/{identity}. Only that person can
 * read or write them. Overlay and blur live in the object's custom metadata, so no
 * D1 table is needed.
 */
export const WALLPAPER_LIMIT = 4 * 1024 * 1024;
export const WALLPAPER_DEFAULTS = Object.freeze({ overlay: 40, blur: 0 });
export const WALLPAPER_IDENTITIES = Object.freeze(["D", "greace", "marisa"]);
export const WALLPAPER_KINDS = Object.freeze({ app: "app", chat: "chat" });
export const WALLPAPER_PREFIX = Object.freeze({ app: "wallpaper/", chat: "wallpaper-chat/" });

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

function settingsOf(meta = {}) {
  return {
    overlay: clampOverlay(meta.overlay),
    blur: clampBlur(meta.blur),
    w: Math.max(0, Math.round(Number(meta.w)) || 0),
    h: Math.max(0, Math.round(Number(meta.h)) || 0),
    updatedAt: Number(meta.updatedAt) || 0,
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
  const settings = settingsOf(object?.customMetadata || {});
  return {
    has: Boolean(has),
    overlay: settings.overlay,
    blur: settings.blur,
    w: settings.w,
    h: settings.h,
    size: has ? Number(object.size) || 0 : 0,
    updatedAt: has ? settings.updatedAt : 0,
  };
}

export async function handleWallpaperRoutes(request, env, ctx, url, h) {
  const parsedPath = wallpaperPath(url.pathname);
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
    return h.json(request, payloadOf(object, Boolean(object)));
  }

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
    const w = Math.max(0, Math.round(Number(url.searchParams.get("w"))) || 0);
    const hh = Math.max(0, Math.round(Number(url.searchParams.get("h"))) || 0);
    const updatedAt = Date.now();
    let stored;
    try {
      stored = await env.MEDIA.put(key, request.body, {
        httpMetadata: { contentType: JPEG },
        customMetadata: { overlay: String(overlay), blur: String(blur), w: String(w), h: String(hh), updatedAt: String(updatedAt) },
      });
    } catch {
      return h.json(request, { error: "上傳失敗，請再試一次。" }, 502);
    }
    const size = Number(stored?.size ?? length);
    if (size > WALLPAPER_LIMIT) {
      await env.MEDIA.delete(key).catch(() => {});
      return h.json(request, { error: "這張照片太大了，請換一張。" }, 413);
    }
    return h.json(request, { ok: true, wallpaper: { has: true, overlay, blur, w, h: hh, size, updatedAt } }, 201);
  }

  if (!meta && method === "PATCH") {
    const parsed = await h.readJsonBody(request);
    if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
    const object = await env.MEDIA.head(key);
    if (!object) return h.json(request, { error: "還沒有設定背景圖。" }, 404);
    const prev = settingsOf(object.customMetadata);
    const overlay = parsed.body?.overlay != null ? clampOverlay(parsed.body.overlay) : prev.overlay;
    const blur = parsed.body?.blur != null ? clampBlur(parsed.body.blur) : prev.blur;
    const updatedAt = Date.now();
    const fresh = await env.MEDIA.get(key);
    if (!fresh) return h.json(request, { error: "還沒有設定背景圖。" }, 404);
    try {
      await env.MEDIA.put(key, fresh.body, {
        httpMetadata: { contentType: fresh.httpMetadata?.contentType || JPEG },
        customMetadata: { overlay: String(overlay), blur: String(blur), w: String(prev.w), h: String(prev.h), updatedAt: String(updatedAt) },
      });
    } catch {
      return h.json(request, { error: "儲存失敗，請再試一次。" }, 502);
    }
    return h.json(request, { ok: true, wallpaper: { has: true, overlay, blur, w: prev.w, h: prev.h, size: Number(object.size) || 0, updatedAt } });
  }

  if (!meta && method === "DELETE") {
    await env.MEDIA.delete(key).catch(() => {});
    return h.json(request, { ok: true, wallpaper: { has: false, ...WALLPAPER_DEFAULTS, w: 0, h: 0, size: 0, updatedAt: 0 } });
  }

  return h.json(request, { error: "找不到。" }, 404);
}
