/**
 * Per-person background images (v38). Each signed-in person can pick an App
 * background (home and games) and a separate chat-room background. If the chat
 * one is not set, the chat thread falls back to the App background. Both are
 * compressed on the phone, stored in R2 under that login, and cached on the
 * device, so they survive deleting and re-adding the Home Screen icon. Scale
 * is a multiplier of "cover" (1 = fill the screen, smaller shows the whole
 * photo). fx/fy are the image point kept at the centre, so the crop looks the
 * same across screen sizes.
 */
import { WORKER_URL } from "./publish.js";
import { cloudRequest, explainCloudError } from "./cloud.js";
import { preparePhoto, formatBytes } from "./media.js";
import { escapeHtml, haptic } from "./games.js";

export const WALLPAPER_DEFAULTS = Object.freeze({ overlay: 40, blur: 0, scale: 1, fx: 0.5, fy: 0.5 });
export const WALLPAPER_LIMIT = 4 * 1024 * 1024;
export const WALLPAPER_KINDS = Object.freeze(["app", "chat"]);
export const WALLPAPER_SCALE_MIN = 0.1;
export const WALLPAPER_SCALE_MAX = 3;
const CACHE_NAME = "task-game-box-wallpaper-v1";
const META_KEY = "task-game-box-wallpaper-meta-v1";
const MAX_RAW = 40 * 1024 * 1024;
const COLOR_KEY = "task-game-box-chat-color-v1";

/**
 * v48: preset swatches for the solid-colour chat background, in display order.
 * Kept as data so the row can be changed later (add, remove or reorder entries).
 */
export const CHAT_COLOR_PRESETS = Object.freeze([
  Object.freeze({ name: "天空藍", color: "#87CEEB" }),
  Object.freeze({ name: "淡紫色", color: "#C8B6E2" }),
  Object.freeze({ name: "深藍", color: "#1E3A8A" }),
  Object.freeze({ name: "黑色", color: "#000000" }),
  Object.freeze({ name: "白色", color: "#FFFFFF" }),
]);

/** "#rgb" / "#rrggbb" -> "#RRGGBB", otherwise "". */
export function normalizeColor(value) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value ?? "").trim());
  if (!m) return "";
  let hex = m[1].toUpperCase();
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  return `#${hex}`;
}

function readLocalColor(identity) {
  try {
    return normalizeColor(localStorageOf()?.getItem(`${COLOR_KEY}:${identity}`));
  } catch {
    return "";
  }
}

function writeLocalColor(identity, color) {
  try {
    const store = localStorageOf();
    if (!store) return;
    if (color) store.setItem(`${COLOR_KEY}:${identity}`, color);
    else store.removeItem(`${COLOR_KEY}:${identity}`);
  } catch {
    // private mode
  }
}

/** Relative luminance test: light colours get dark preview labels. */
export function isLightColor(value) {
  const hex = normalizeColor(value);
  if (!hex) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

export async function putChatColor({ token, color, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const result = await cloudRequest("/wallpaper-chat/color", { method: "PUT", token, body: { color }, fetchImpl, workerUrl });
  if (!result.ok) {
    const err = new Error(explainCloudError(result.status, result.data));
    err.status = result.status;
    throw err;
  }
  return result.data.color;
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

export function wallpaperKind(value) {
  return value === "chat" ? "chat" : "app";
}

/** Chat index and the open thread use the chat background (or fall back to the App one). */
export function isChatWallpaperRoute(name) {
  return name === "chat" || name === "chatConvo";
}

export function wallpaperApiPath(kind, meta = false) {
  const base = wallpaperKind(kind) === "chat" ? "/wallpaper-chat" : "/wallpaper";
  return meta ? `${base}/meta` : base;
}

export function wallpaperCacheUrl(identity, kind = "app") {
  const suffix = wallpaperKind(kind) === "chat" ? "-chat" : "";
  return `/__wallpaper${suffix}/${encodeURIComponent(identity)}`;
}

export function coverScale(viewW, viewH, imgW, imgH) {
  const vw = Math.max(1, Number(viewW) || 1);
  const vh = Math.max(1, Number(viewH) || 1);
  const iw = Math.max(1, Number(imgW) || 1);
  const ih = Math.max(1, Number(imgH) || 1);
  return Math.max(vw / iw, vh / ih);
}

export function containScale(viewW, viewH, imgW, imgH) {
  const vw = Math.max(1, Number(viewW) || 1);
  const vh = Math.max(1, Number(viewH) || 1);
  const iw = Math.max(1, Number(imgW) || 1);
  const ih = Math.max(1, Number(imgH) || 1);
  return Math.min(vw / iw, vh / ih);
}

/** Smallest user scale (relative to cover) that still shows the whole photo. */
export function minUserScale(viewW, viewH, imgW, imgH) {
  const cover = coverScale(viewW, viewH, imgW, imgH);
  const contain = containScale(viewW, viewH, imgW, imgH);
  if (!(cover > 0)) return 1;
  return Math.max(WALLPAPER_SCALE_MIN, contain / cover);
}

function clampAxis(focal, view, drawn) {
  const mid = view / 2;
  if (drawn >= view - 0.5) {
    const minF = mid / drawn;
    const maxF = 1 - minF;
    return Math.min(maxF, Math.max(minF, focal));
  }
  const minF = 1 - mid / drawn;
  const maxF = mid / drawn;
  return Math.min(maxF, Math.max(minF, focal));
}

/**
 * Place the photo in a viewport. `scale` is a multiplier of cover (1 = today's
 * fill-the-screen crop). `fx`/`fy` are the image-space point (typically 0–1)
 * kept at the centre of the screen.
 */
export function wallpaperLayout({ viewW, viewH, imgW, imgH, scale = 1, fx = 0.5, fy = 0.5 } = {}) {
  const vw = Math.max(1, Number(viewW) || 1);
  const vh = Math.max(1, Number(viewH) || 1);
  const iw = Math.max(1, Number(imgW) || 1);
  const ih = Math.max(1, Number(imgH) || 1);
  const cover = coverScale(vw, vh, iw, ih);
  const minS = minUserScale(vw, vh, iw, ih);
  const rawScale = Number(scale);
  const s = Math.min(WALLPAPER_SCALE_MAX, Math.max(minS, Number.isFinite(rawScale) ? rawScale : 1));
  const width = iw * cover * s;
  const height = ih * cover * s;
  let x = Number(fx);
  let y = Number(fy);
  if (!Number.isFinite(x)) x = 0.5;
  if (!Number.isFinite(y)) y = 0.5;
  x = clampAxis(x, vw, width);
  y = clampAxis(y, vh, height);
  return {
    scale: Math.round(s * 10000) / 10000,
    fx: Math.round(x * 10000) / 10000,
    fy: Math.round(y * 10000) / 10000,
    width,
    height,
    left: vw / 2 - x * width,
    top: vh / 2 - y * height,
    cover,
  };
}

export function applyImageBox(image, fill, url, layout, blur = 0) {
  if (!image || !url) return;
  const safe = String(url).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  image.style.backgroundImage = `url("${safe}")`;
  image.style.backgroundSize = "100% 100%";
  image.style.backgroundRepeat = "no-repeat";
  image.style.backgroundPosition = "0 0";
  image.style.left = `${layout.left}px`;
  image.style.top = `${layout.top}px`;
  image.style.width = `${layout.width}px`;
  image.style.height = `${layout.height}px`;
  image.style.right = "auto";
  image.style.bottom = "auto";
  image.style.filter = blur ? `blur(${blur}px)` : "";
  if (fill) {
    fill.style.backgroundImage = `url("${safe}")`;
    fill.hidden = false;
  }
}

function imageSize(url, fallbackW = 0, fallbackH = 0) {
  if (fallbackW > 0 && fallbackH > 0) return Promise.resolve({ w: fallbackW, h: fallbackH });
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
    img.onerror = () => resolve({ w: Math.max(1, fallbackW), h: Math.max(1, fallbackH) });
    img.src = url;
  });
}

function metaStorageKey(identity, kind = "app") {
  return wallpaperKind(kind) === "chat" ? `${META_KEY}:chat:${identity}` : `${META_KEY}:${identity}`;
}

function localStorageOf() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

async function cacheOf() {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

function cropFrom(data = {}) {
  return {
    overlay: clampOverlay(data.overlay),
    blur: clampBlur(data.blur),
    scale: clampScale(data.scale),
    fx: clampFocal(data.fx),
    fy: clampFocal(data.fy),
    w: Math.max(0, Math.round(Number(data.w)) || 0),
    h: Math.max(0, Math.round(Number(data.h)) || 0),
  };
}

function readLocalMeta(identity, kind = "app") {
  try {
    const raw = localStorageOf()?.getItem(metaStorageKey(identity, kind));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data.has === false) return { has: false, ...WALLPAPER_DEFAULTS, w: 0, h: 0 };
    return { has: true, ...cropFrom(data), etag: data.etag || "", updatedAt: Number(data.updatedAt) || 0 };
  } catch {
    return null;
  }
}

function writeLocalMeta(identity, kind, meta) {
  try {
    localStorageOf()?.setItem(metaStorageKey(identity, kind), JSON.stringify(meta));
  } catch {
    // private mode
  }
}

export async function readCachedWallpaper(identity, kind = "app") {
  if (!identity) return null;
  const meta = readLocalMeta(identity, kind);
  const cache = await cacheOf();
  const res = cache ? await cache.match(wallpaperCacheUrl(identity, kind)) : null;
  if (!res || !meta?.has) return meta?.has === false ? { has: false } : null;
  const blob = await res.blob();
  return { has: true, blob, ...cropFrom(meta), etag: meta.etag, updatedAt: meta.updatedAt };
}

export async function writeCachedWallpaper(identity, kind, entry) {
  const cache = await cacheOf();
  if (cache && entry.blob) {
    await cache.put(wallpaperCacheUrl(identity, kind), new Response(entry.blob, { headers: { "Content-Type": "image/jpeg" } }));
  }
  const crop = cropFrom(entry);
  writeLocalMeta(identity, kind, { has: true, ...crop, etag: entry.etag || "", updatedAt: entry.updatedAt || 0 });
}

export async function clearCachedWallpaper(identity, kind = "app") {
  const cache = await cacheOf();
  try {
    await cache?.delete(wallpaperCacheUrl(identity, kind));
  } catch {
    // ignore
  }
  writeLocalMeta(identity, kind, { has: false, ...WALLPAPER_DEFAULTS, w: 0, h: 0 });
}

async function readError(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const err = new Error(explainCloudError(response.status, data) || data?.error || "失敗，請再試一次。");
  err.status = response.status;
  return err;
}

export async function fetchWallpaperMeta({ token, kind = "app", fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const res = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}${wallpaperApiPath(kind, true)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) throw await readError(res);
  return res.json();
}

export async function fetchWallpaperBlob({ token, kind = "app", etag, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (etag) headers["If-None-Match"] = etag;
  const res = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}${wallpaperApiPath(kind)}`, { headers, cache: "no-store" });
  if (res.status === 304) return { unchanged: true, etag };
  if (res.status === 404) return { missing: true };
  if (!res.ok) throw await readError(res);
  return {
    blob: await res.blob(),
    etag: res.headers.get("ETag") || etag || "",
    ...cropFrom({
      overlay: res.headers.get("X-Wallpaper-Overlay"),
      blur: res.headers.get("X-Wallpaper-Blur"),
      scale: res.headers.get("X-Wallpaper-Scale"),
      fx: res.headers.get("X-Wallpaper-Fx"),
      fy: res.headers.get("X-Wallpaper-Fy"),
    }),
  };
}

export async function uploadWallpaper({ token, kind = "app", blob, overlay, blur, scale, fx, fy, w, h, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const q = new URLSearchParams({
    overlay: String(clampOverlay(overlay)),
    blur: String(clampBlur(blur)),
    scale: String(clampScale(scale)),
    fx: String(clampFocal(fx)),
    fy: String(clampFocal(fy)),
  });
  if (w && h) {
    q.set("w", String(w));
    q.set("h", String(h));
  }
  const res = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}${wallpaperApiPath(kind)}?${q}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
    body: blob,
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res);
  return (await res.json()).wallpaper;
}

export async function patchWallpaper({ token, kind = "app", overlay, blur, scale, fx, fy, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const body = {};
  if (overlay != null) body.overlay = overlay;
  if (blur != null) body.blur = blur;
  if (scale != null) body.scale = scale;
  if (fx != null) body.fx = fx;
  if (fy != null) body.fy = fy;
  const result = await cloudRequest(wallpaperApiPath(kind), { method: "PATCH", token, body, fetchImpl, workerUrl });
  if (!result.ok) {
    const err = new Error(explainCloudError(result.status, result.data));
    err.status = result.status;
    throw err;
  }
  return result.data.wallpaper;
}

export async function deleteWallpaper({ token, kind = "app", fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const result = await cloudRequest(wallpaperApiPath(kind), { method: "DELETE", token, fetchImpl, workerUrl });
  if (!result.ok) {
    const err = new Error(explainCloudError(result.status, result.data));
    err.status = result.status;
    throw err;
  }
  return result.data.wallpaper;
}

/* ------------------------------------------------------------------ applying it to the page */

function ensureLayer() {
  let root = document.getElementById("wallpaper");
  if (root) {
    if (!root.querySelector("#wallpaper-fill")) {
      const fill = document.createElement("div");
      fill.id = "wallpaper-fill";
      root.insertBefore(fill, root.firstChild);
    }
    return root;
  }
  root = document.createElement("div");
  root.id = "wallpaper";
  root.hidden = true;
  root.innerHTML = `<div id="wallpaper-fill"></div><div id="wallpaper-image"></div><div id="wallpaper-dim"></div>`;
  document.body.prepend(root);
  return root;
}

export function createWallpaper({ getToken, getIdentity, currentRoute, modalRoot, toast, closeModal }) {
  const slots = { app: emptySlot(), chat: emptySlot() };
  let currentIdentity = "";
  let loaded = false;
  let syncing = null;
  let paintGen = 0;
  let adjustSession = null;

  function emptySlot() {
    return { has: false, url: "", color: "", ...WALLPAPER_DEFAULTS, w: 0, h: 0 };
  }

  function revoke(kind) {
    const slot = slots[kind];
    if (slot?.url) URL.revokeObjectURL(slot.url);
  }

  function rememberBlob(kind, blob, meta = {}) {
    revoke(kind);
    slots[kind] = { has: true, url: URL.createObjectURL(blob), ...cropFrom(meta) };
  }

  const loggedIn = () => Boolean(getIdentity() && getToken() && !document.body.classList.contains("is-login"));

  function visibleKind() {
    if (!loggedIn()) return "";
    const route = currentRoute?.() || "";
    if (isChatWallpaperRoute(route) && (slots.chat.has || slots.chat.color)) return "chat";
    if (slots.app.has) return "app";
    return "";
  }

  function hide() {
    clearColorPaint();
    const root = document.getElementById("wallpaper");
    if (root) root.hidden = true;
    document.body.classList.remove("has-wallpaper");
    delete document.body.dataset.wallpaperKind;
    delete document.body.dataset.wallpaperScale;
    delete document.body.dataset.wallpaperFx;
    delete document.body.dataset.wallpaperFy;
  }

  function applyLayoutTo(slot, image, fill, viewHost) {
    const viewW = viewHost?.clientWidth || window.innerWidth;
    const viewH = viewHost?.clientHeight || window.innerHeight;
    const layout = wallpaperLayout({
      viewW,
      viewH,
      imgW: slot.w || 1,
      imgH: slot.h || 1,
      scale: slot.scale,
      fx: slot.fx,
      fy: slot.fy,
    });
    applyImageBox(image, fill, slot.url, layout, slot.blur);
    return layout;
  }

  /** v48: a solid colour fills the chat background; the photo layers and the dimming are off. */
  function paintColor(color) {
    const root = ensureLayer();
    const fill = root.querySelector("#wallpaper-fill");
    const image = root.querySelector("#wallpaper-image");
    const dim = root.querySelector("#wallpaper-dim");
    paintGen++;
    document.body.classList.add("has-wallpaper", "has-chat-color");
    root.hidden = false;
    fill.style.backgroundImage = "none";
    fill.style.backgroundColor = color;
    fill.style.filter = "none";
    image.style.backgroundImage = "none";
    dim.style.opacity = "0";
    document.body.dataset.wallpaperKind = "chat";
    document.body.dataset.chatColor = color;
    document.body.dataset.chatColorLight = isLightColor(color) ? "1" : "0";
  }

  function clearColorPaint() {
    document.body.classList.remove("has-chat-color");
    delete document.body.dataset.chatColor;
    delete document.body.dataset.chatColorLight;
    const fill = document.getElementById("wallpaper-fill");
    if (fill && fill.style.backgroundColor) {
      fill.style.backgroundColor = "";
      fill.style.filter = "";
    }
  }

  async function paintWallpaper(slot) {
    const root = ensureLayer();
    const fill = root.querySelector("#wallpaper-fill");
    const image = root.querySelector("#wallpaper-image");
    const dim = root.querySelector("#wallpaper-dim");
    if (!slot?.has || !slot.url) {
      hide();
      return;
    }
    const gen = ++paintGen;
    if (!(slot.w > 0 && slot.h > 0)) {
      const size = await imageSize(slot.url, slot.w, slot.h);
      if (gen !== paintGen) return;
      slot.w = size.w;
      slot.h = size.h;
    }
    if (gen !== paintGen) return;
    clearColorPaint();
    document.body.classList.add("has-wallpaper");
    root.hidden = false;
    const layout = applyLayoutTo(slot, image, fill, root);
    dim.style.opacity = String(slot.overlay / 100);
    document.body.dataset.wallpaperKind = visibleKind();
    document.body.dataset.wallpaperScale = String(layout.scale);
    document.body.dataset.wallpaperFx = String(layout.fx);
    document.body.dataset.wallpaperFy = String(layout.fy);
  }

  function applyVisible() {
    const kind = visibleKind();
    const slot = kind ? slots[kind] : null;
    if (kind === "chat" && slot?.color) paintColor(slot.color);
    else if (slot?.has) void paintWallpaper(slot);
    else hide();
    document.body.dataset.wallpaperKind = slot?.has ? kind : "";
  }

  function watchViewport() {
    if (watchViewport.bound) return;
    watchViewport.bound = true;
    const relayout = () => {
      if (document.body.classList.contains("has-wallpaper")) applyVisible();
      if (adjustSession?.paint) adjustSession.paint();
    };
    window.addEventListener("resize", relayout);
    window.addEventListener("orientationchange", relayout);
    globalThis.visualViewport?.addEventListener("resize", relayout);
  }

  function setChatColor(identity, color) {
    color = normalizeColor(color);
    writeLocalColor(identity, color);
    if (getIdentity() !== identity) return;
    if (color) {
      revoke("chat");
      slots.chat = { ...emptySlot(), color };
    } else if (slots.chat.color) {
      slots.chat = emptySlot();
    }
  }

  async function applyCache(identity, kind) {
    if (kind === "chat") {
      const color = readLocalColor(identity);
      if (color && getIdentity() === identity) {
        slots.chat = { ...emptySlot(), color };
        return null;
      }
    }
    const cached = await readCachedWallpaper(identity, kind);
    if (cached?.has && cached.blob && getIdentity() === identity) rememberBlob(kind, cached.blob, cached);
    return cached;
  }

  async function refreshFromNetwork(identity, kind, cached) {
    const remote = await fetchWallpaperMeta({ token: getToken(), kind });
    if (getIdentity() !== identity) return;
    if (kind === "chat" && normalizeColor(remote.color) && !remote.has) {
      await clearCachedWallpaper(identity, kind);
      setChatColor(identity, remote.color);
      return;
    }
    if (kind === "chat" && slots.chat.color) setChatColor(identity, "");
    if (!remote.has) {
      await clearCachedWallpaper(identity, kind);
      revoke(kind);
      slots[kind] = emptySlot();
      return;
    }
    const same = cached?.has
      && cached.updatedAt === remote.updatedAt
      && cached.overlay === remote.overlay
      && cached.blur === remote.blur
      && cached.scale === remote.scale
      && cached.fx === remote.fx
      && cached.fy === remote.fy;
    let blob = cached?.blob;
    let etag = cached?.etag;
    if (!same) {
      const got = await fetchWallpaperBlob({ token: getToken(), kind, etag });
      if (getIdentity() !== identity) return;
      if (got.missing) {
        await clearCachedWallpaper(identity, kind);
        revoke(kind);
        slots[kind] = emptySlot();
        return;
      }
      if (got.unchanged) blob = cached.blob;
      else {
        blob = got.blob;
        etag = got.etag;
      }
    }
    if (!blob) return;
    await writeCachedWallpaper(identity, kind, { blob, ...cropFrom(remote), etag, updatedAt: remote.updatedAt });
    if (getIdentity() === identity) rememberBlob(kind, blob, remote);
  }

  async function loadIdentity(identity) {
    const cached = {};
    for (const kind of WALLPAPER_KINDS) cached[kind] = await applyCache(identity, kind);
    applyVisible();
    await Promise.all(WALLPAPER_KINDS.map((kind) => refreshFromNetwork(identity, kind, cached[kind])));
    if (getIdentity() === identity) applyVisible();
  }

  async function sync() {
    if (!loggedIn()) {
      currentIdentity = "";
      loaded = false;
      hide();
      return;
    }
    const identity = getIdentity();
    if (identity !== currentIdentity) {
      for (const kind of WALLPAPER_KINDS) {
        revoke(kind);
        slots[kind] = emptySlot();
      }
      currentIdentity = identity;
      loaded = false;
    }
    watchViewport();
    applyVisible();
    if (loaded) return;
    if (syncing) return syncing;
    const run = (async () => {
      try {
        await loadIdentity(identity);
        if (getIdentity() === identity) loaded = true;
      } catch {
        // offline: the cached pictures (if any) are already on the page
      }
    })();
    syncing = run;
    try {
      await run;
    } finally {
      if (syncing === run) syncing = null;
    }
  }

  function previewAt(kind, overlay, blur) {
    const slot = slots[kind];
    if (!slot.has || !slot.url) return;
    slot.overlay = clampOverlay(overlay);
    slot.blur = clampBlur(blur);
    if (visibleKind() === kind) applyVisible();
  }

  async function saveSettings(kind, overlay, blur) {
    const identity = getIdentity();
    const wallpaper = await patchWallpaper({ token: getToken(), kind, overlay, blur });
    const cached = await readCachedWallpaper(identity, kind);
    if (cached?.blob) await writeCachedWallpaper(identity, kind, { ...cached, ...cropFrom(wallpaper), updatedAt: wallpaper.updatedAt });
    if (getIdentity() === identity) {
      Object.assign(slots[kind], cropFrom(wallpaper));
      previewAt(kind, wallpaper.overlay, wallpaper.blur);
    }
    return wallpaper;
  }

  async function saveCrop(kind, scale, fx, fy) {
    const identity = getIdentity();
    const wallpaper = await patchWallpaper({ token: getToken(), kind, scale, fx, fy });
    const cached = await readCachedWallpaper(identity, kind);
    if (cached?.blob) await writeCachedWallpaper(identity, kind, { ...cached, ...cropFrom(wallpaper), updatedAt: wallpaper.updatedAt });
    if (getIdentity() === identity) {
      Object.assign(slots[kind], cropFrom(wallpaper));
      applyVisible();
    }
    return wallpaper;
  }

  async function chooseChatColor(color) {
    const identity = getIdentity();
    color = normalizeColor(color);
    if (!color) throw new Error("顏色格式不對。");
    await putChatColor({ token: getToken(), color });
    await clearCachedWallpaper(identity, "chat");
    setChatColor(identity, color);
    applyVisible();
  }

  async function reset(kind) {
    const identity = getIdentity();
    await deleteWallpaper({ token: getToken(), kind });
    await clearCachedWallpaper(identity, kind);
    if (kind === "chat") setChatColor(identity, "");
    if (getIdentity() === identity) {
      revoke(kind);
      slots[kind] = emptySlot();
      applyVisible();
    }
  }

  function ensureAdjust() {
    document.getElementById("wallpaper-adjust")?.remove();
    const root = document.createElement("div");
    root.id = "wallpaper-adjust";
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "wallpaper-adjust-title");
    root.innerHTML = `
      <div class="wallpaper-adjust-stage" data-adjust-stage>
        <div class="wallpaper-adjust-fill" data-adjust-fill></div>
        <div class="wallpaper-adjust-image" data-adjust-image></div>
        <div class="wallpaper-adjust-dim" data-adjust-dim></div>
      </div>
      <div class="wallpaper-adjust-bar">
        <h2 id="wallpaper-adjust-title">調整位置／縮放</h2>
        <p class="wallpaper-adjust-hint">兩指縮放，拖曳移動位置</p>
        <label class="wallpaper-adjust-slider">
          <span>縮放 <strong data-adjust-scale-label></strong></span>
          <input type="range" min="0" max="1000" step="1" value="0" data-adjust-scale />
        </label>
        <div class="wallpaper-adjust-actions">
          <button type="button" class="btn btn-ghost" data-adjust-cancel>取消</button>
          <button type="button" class="btn btn-ghost" data-adjust-reset>重置</button>
          <button type="button" class="btn btn-primary" data-adjust-done>完成</button>
        </div>
      </div>`;
    document.body.appendChild(root);
    return root;
  }

  function closeAdjust() {
    const session = adjustSession;
    adjustSession = null;
    session?.detach?.();
    const root = document.getElementById("wallpaper-adjust");
    if (root) {
      root.hidden = true;
      root.querySelector("[data-adjust-done]")?.removeAttribute("disabled");
    }
    document.body.classList.remove("is-adjusting-wallpaper");
    if (session?.revokeUrl) {
      try { URL.revokeObjectURL(session.revokeUrl); } catch { /* ignore */ }
    }
  }

  function openAdjust({ kind, url, blob, w, h, overlay, blur, scale, fx, fy, pending = null, onDone, onCancel }) {
    closeAdjust();
    const root = ensureAdjust();
    let localUrl = url;
    let revokeUrl = "";
    if (!localUrl && blob) {
      localUrl = URL.createObjectURL(blob);
      revokeUrl = localUrl;
    }
    const size = { w: Math.max(0, Number(w) || 0), h: Math.max(0, Number(h) || 0) };
    const crop = {
      scale: clampScale(scale),
      fx: clampFocal(fx),
      fy: clampFocal(fy),
    };
    const dimOverlay = clampOverlay(overlay);
    const dimBlur = clampBlur(blur);
    const pointers = new Map();
    let dragging = null;
    let pinching = null;
    let moved = false;
    let lastTap = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    const stage = root.querySelector("[data-adjust-stage]");
    const image = root.querySelector("[data-adjust-image]");
    const fill = root.querySelector("[data-adjust-fill]");
    const dim = root.querySelector("[data-adjust-dim]");
    const slider = root.querySelector("[data-adjust-scale]");
    const label = root.querySelector("[data-adjust-scale-label]");

    const viewSize = () => ({
      viewW: stage.clientWidth || window.innerWidth,
      viewH: stage.clientHeight || window.innerHeight,
    });

    const paint = () => {
      if (!localUrl || !(size.w > 0 && size.h > 0)) return;
      const { viewW, viewH } = viewSize();
      const layout = wallpaperLayout({ viewW, viewH, imgW: size.w, imgH: size.h, scale: crop.scale, fx: crop.fx, fy: crop.fy });
      crop.scale = layout.scale;
      crop.fx = layout.fx;
      crop.fy = layout.fy;
      applyImageBox(image, fill, localUrl, layout, dimBlur);
      dim.style.opacity = String(dimOverlay / 100);
      const minS = minUserScale(viewW, viewH, size.w, size.h);
      const span = WALLPAPER_SCALE_MAX - minS || 1;
      slider.value = String(Math.round(Math.min(1, Math.max(0, (layout.scale - minS) / span)) * 1000));
      if (Math.abs(layout.scale - 1) < 0.02) label.textContent = "填滿";
      else if (Math.abs(layout.scale - minS) < 0.02) label.textContent = "完整";
      else label.textContent = `${Math.round(layout.scale * 100)}%`;
    };

    const resetCover = () => {
      crop.scale = 1;
      crop.fx = 0.5;
      crop.fy = 0.5;
      paint();
    };

    const zoomAround = (nextScale, cx, cy) => {
      const { viewW, viewH } = viewSize();
      const before = wallpaperLayout({ viewW, viewH, imgW: size.w, imgH: size.h, scale: crop.scale, fx: crop.fx, fy: crop.fy });
      const ix = crop.fx + (cx - viewW / 2) / before.width;
      const iy = crop.fy + (cy - viewH / 2) / before.height;
      const minS = minUserScale(viewW, viewH, size.w, size.h);
      crop.scale = Math.min(WALLPAPER_SCALE_MAX, Math.max(minS, nextScale));
      const after = wallpaperLayout({ viewW, viewH, imgW: size.w, imgH: size.h, scale: crop.scale, fx: crop.fx, fy: crop.fy });
      crop.fx = ix - (cx - viewW / 2) / after.width;
      crop.fy = iy - (cy - viewH / 2) / after.height;
    };

    const onPointerDown = (e) => {
      if (e.button && e.button !== 0) return;
      e.preventDefault();
      try { stage.setPointerCapture(e.pointerId); } catch { /* synthesized events have no pointer capture */ }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinching = {
          dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
          scale: crop.scale,
          cx: (a.x + b.x) / 2,
          cy: (a.y + b.y) / 2,
        };
        dragging = null;
      } else {
        dragging = { x: e.clientX, y: e.clientY, fx: crop.fx, fy: crop.fy };
      }
    };

    const onPointerMove = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size >= 2 && pinching) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        zoomAround(pinching.scale * (dist / pinching.dist), pinching.cx, pinching.cy);
        const layout = wallpaperLayout({ ...viewSize(), imgW: size.w, imgH: size.h, scale: crop.scale, fx: crop.fx, fy: crop.fy });
        crop.fx -= (cx - pinching.cx) / layout.width;
        crop.fy -= (cy - pinching.cy) / layout.height;
        pinching = { dist, scale: crop.scale, cx, cy };
        moved = true;
        paint();
        return;
      }
      if (dragging && pointers.size === 1) {
        const dx = e.clientX - dragging.x;
        const dy = e.clientY - dragging.y;
        if (Math.hypot(dx, dy) > 2) moved = true;
        const layout = wallpaperLayout({ ...viewSize(), imgW: size.w, imgH: size.h, scale: crop.scale, fx: crop.fx, fy: crop.fy });
        crop.fx = dragging.fx - dx / layout.width;
        crop.fy = dragging.fy - dy / layout.height;
        paint();
      }
    };

    const onPointerUp = (e) => {
      const wasDragging = pointers.has(e.pointerId);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinching = null;
      if (pointers.size === 0) {
        if (wasDragging && !moved) {
          const now = Date.now();
          if (now - lastTap < 320 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 28) {
            resetCover();
            lastTap = 0;
          } else {
            lastTap = now;
            lastTapX = e.clientX;
            lastTapY = e.clientY;
          }
        }
        dragging = null;
      } else if (pointers.size === 1) {
        const p = [...pointers.values()][0];
        dragging = { x: p.x, y: p.y, fx: crop.fx, fy: crop.fy };
      }
      try { stage.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };

    const onSlider = () => {
      const { viewW, viewH } = viewSize();
      const minS = minUserScale(viewW, viewH, size.w, size.h);
      const t = Number(slider.value) / 1000;
      crop.scale = minS + t * (WALLPAPER_SCALE_MAX - minS);
      paint();
    };

    const finish = async () => {
      const doneBtn = root.querySelector("[data-adjust-done]");
      doneBtn.disabled = true;
      try {
        const identity = getIdentity();
        if (pending) {
          const wallpaper = await uploadWallpaper({
            token: getToken(),
            kind,
            blob: pending.blob,
            overlay: dimOverlay,
            blur: dimBlur,
            scale: crop.scale,
            fx: crop.fx,
            fy: crop.fy,
            w: pending.w,
            h: pending.h,
          });
          await writeCachedWallpaper(identity, kind, { blob: pending.blob, ...cropFrom(wallpaper), updatedAt: wallpaper.updatedAt });
          if (kind === "chat") writeLocalColor(identity, ""); // the Worker drops the colour when a chat photo is uploaded
          if (getIdentity() === identity) {
            rememberBlob(kind, pending.blob, wallpaper);
            applyVisible();
          }
        } else {
          await saveCrop(kind, crop.scale, crop.fx, crop.fy);
        }
        haptic(8);
        const done = onDone;
        closeAdjust();
        done?.();
      } catch (err) {
        doneBtn.disabled = false;
        toast(err?.message || "位置沒有存到雲端，請再試一次。", 2800);
      }
    };

    const cancel = () => {
      const cb = onCancel;
      closeAdjust();
      cb?.();
    };

    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    slider.addEventListener("input", onSlider);
    root.querySelector("[data-adjust-reset]").addEventListener("click", resetCover);
    root.querySelector("[data-adjust-cancel]").addEventListener("click", cancel);
    root.querySelector("[data-adjust-done]").addEventListener("click", () => void finish());

    adjustSession = {
      paint,
      revokeUrl,
      kind,
      detach: () => {
        stage.removeEventListener("pointerdown", onPointerDown);
        stage.removeEventListener("pointermove", onPointerMove);
        stage.removeEventListener("pointerup", onPointerUp);
        stage.removeEventListener("pointercancel", onPointerUp);
        slider.removeEventListener("input", onSlider);
      },
    };
    root.hidden = false;
    document.body.classList.add("is-adjusting-wallpaper");
    void (async () => {
      if (!(size.w > 0 && size.h > 0) && localUrl) {
        const measured = await imageSize(localUrl);
        size.w = measured.w;
        size.h = measured.h;
      }
      if (adjustSession?.paint === paint) paint();
    })();
  }

  function modeTabsHtml(colorOn) {
    return `
        <div class="wallpaper-tabs wallpaper-modes" role="tablist" aria-label="聊天背景樣式" data-wallpaper-modes>
          <button type="button" class="wallpaper-tab${colorOn ? "" : " is-on"}" data-wallpaper-mode="photo" role="tab" aria-selected="${!colorOn}">照片</button>
          <button type="button" class="wallpaper-tab${colorOn ? " is-on" : ""}" data-wallpaper-mode="color" role="tab" aria-selected="${colorOn}">純色</button>
        </div>`;
  }

  function bindModeTabs(kind) {
    modalRoot.querySelectorAll("[data-wallpaper-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeModal();
        openSheet(kind, btn.dataset.wallpaperMode === "color" ? "color" : "photo");
      });
    });
  }

  /** v48: 純色 chat background — five presets from CHAT_COLOR_PRESETS, then a custom colour picker. */
  function openColorSheet() {
    const identity = getIdentity();
    const kind = "chat";
    const current = slots.chat.color;
    const who = identity === "D" ? "D" : identity.toUpperCase();
    const preset = CHAT_COLOR_PRESETS.find((p) => p.color === current);
    const label = current ? `目前：${preset ? `${preset.name} ` : "自訂 "}${current}` : slots.chat.has ? "目前是照片背景" : "還沒有選純色";
    const swatches = CHAT_COLOR_PRESETS.map(
      (p) => `<button type="button" class="wallpaper-swatch${p.color === current ? " is-on" : ""}" data-wallpaper-color="${p.color}" style="--swatch:${p.color}" aria-label="${escapeHtml(p.name)} ${p.color}" aria-pressed="${p.color === current}" title="${escapeHtml(p.name)}"></button>`
    ).join("");
    const custom = current && !preset ? current : "#87CEEB";
    modalRoot.innerHTML = `
      <div class="backdrop" data-close></div>
      <div class="sheet wallpaper-sheet" role="dialog" aria-modal="true" aria-labelledby="wallpaper-title">
        <div class="sheet-handle"></div>
        <h2 id="wallpaper-title">背景圖</h2>
        <div class="wallpaper-tabs" role="tablist" aria-label="背景種類">
          <button type="button" class="wallpaper-tab" data-wallpaper-kind="app" role="tab" aria-selected="false">App 背景</button>
          <button type="button" class="wallpaper-tab is-on" data-wallpaper-kind="chat" role="tab" aria-selected="true">聊天背景</button>
        </div>
        ${modeTabsHtml(true)}
        <p class="faint">這是「${escapeHtml(who)}」的聊天背景。只套用在聊天室，照片和純色只能選一種。顏色存在雲端，換手機也還在。</p>
        <div class="wallpaper-preview is-on wallpaper-color-preview" data-wallpaper-preview ${current ? `style="background:${current}"` : ""}>
          <span class="wallpaper-preview-label${current && isLightColor(current) ? " is-dark" : ""}" data-color-label>${escapeHtml(label)}</span>
        </div>
        <div class="wallpaper-swatches" data-wallpaper-swatches role="group" aria-label="預設顏色">
          ${swatches}
          <label class="wallpaper-swatch wallpaper-swatch-custom${current && !preset ? " is-on" : ""}" title="自訂顏色">
            <input type="color" value="${custom}" data-wallpaper-custom aria-label="自訂顏色" />
            <span aria-hidden="true">＋</span>
          </label>
        </div>
        <p class="wallpaper-swatch-names faint">${CHAT_COLOR_PRESETS.map((p) => escapeHtml(p.name)).join("・")}・自訂</p>
        <div class="stack">
          <button type="button" class="btn btn-ghost btn-block" data-wallpaper-reset ${current || slots.chat.has ? "" : "hidden"}>恢復預設</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>關閉</button>
        </div>
      </div>`;

    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
    bindModeTabs(kind);
    modalRoot.querySelector("[data-wallpaper-kind=app]").addEventListener("click", () => {
      closeModal();
      openSheet("app");
    });

    let saving = false;
    const pick = async (value) => {
      const color = normalizeColor(value);
      if (!color || saving) return;
      if (color === slots.chat.color) return;
      saving = true;
      try {
        await chooseChatColor(color);
        haptic(8);
        toast("聊天背景已換成純色", 1600);
        closeModal();
        openColorSheet();
      } catch (err) {
        toast(err?.message || "顏色沒有存到雲端，請再試一次。", 2800);
      } finally {
        saving = false;
      }
    };
    modalRoot.querySelectorAll("[data-wallpaper-color]").forEach((btn) => btn.addEventListener("click", () => void pick(btn.dataset.wallpaperColor)));
    const customInput = modalRoot.querySelector("[data-wallpaper-custom]");
    customInput.addEventListener("change", () => void pick(customInput.value));

    modalRoot.querySelector("[data-wallpaper-reset]")?.addEventListener("click", () => {
      closeModal();
      modalRoot.innerHTML = `
        <div class="backdrop" data-close></div>
        <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
          <h2 id="dlg-title">恢復聊天室的預設背景？</h2>
          <p>會拿掉聊天室的純色或背景圖，聊天室會改用你的 App 背景。App 背景不會被拿掉。</p>
          <div class="stack">
            <button type="button" class="btn btn-primary btn-block" data-wallpaper-reset-ok>恢復預設</button>
            <button type="button" class="btn btn-ghost btn-block" data-wallpaper-reset-back>返回</button>
          </div>
        </div>`;
      modalRoot.querySelector("[data-close]")?.addEventListener("click", closeModal);
      modalRoot.querySelector("[data-wallpaper-reset-back]").addEventListener("click", () => {
        closeModal();
        openColorSheet();
      });
      modalRoot.querySelector("[data-wallpaper-reset-ok]").addEventListener("click", async () => {
        try {
          await reset(kind);
          haptic(8);
          toast("已恢復聊天室為 App 背景", 1800);
          closeModal();
        } catch (err) {
          toast(err?.message || "還沒恢復，請再試一次。", 2800);
        }
      });
    });
  }

  function openSheet(kind = "app", mode = "") {
    const identity = getIdentity();
    if (!identity) return;
    kind = wallpaperKind(kind);
    // v48: the chat background is either a photo or a solid colour
    const colorMode = kind === "chat" && (mode === "color" || (!mode && Boolean(slots.chat.color)));
    if (colorMode) return openColorSheet();
    const slot = slots[kind];
    const state = { overlay: slot.has ? slot.overlay : WALLPAPER_DEFAULTS.overlay, blur: slot.has ? slot.blur : WALLPAPER_DEFAULTS.blur, dirty: false };
    const previewUrl = slot.has && slot.url ? slot.url : "";
    const who = identity === "D" ? "D" : identity.toUpperCase();
    const blurb = kind === "chat"
      ? `只套用在聊天室。還沒選的話，聊天室會用你的 App 背景。登入畫面不會變。照片存在雲端，重裝 App 也還在。`
      : `套用在首頁和遊戲。聊天室可以另外選一張；還沒選的話，聊天室也用這張。登入畫面還是原來的深色背景。`;
    const emptyLabel = kind === "chat" ? (slots.app.has ? "還沒有獨立的聊天背景（目前用 App 背景）" : "還沒有聊天背景") : "還沒有背景圖";
    const resetCopy = kind === "chat"
      ? { title: "恢復聊天室的預設背景？", body: "只會拿掉聊天室的背景圖，聊天室會改用你的 App 背景。App 背景不會被拿掉。" }
      : { title: "恢復預設背景？", body: "會拿掉 App 的背景圖，首頁和遊戲回到原來的深色背景。聊天室如果有自己的背景，不會受影響。" };

    modalRoot.innerHTML = `
      <div class="backdrop" data-close></div>
      <div class="sheet wallpaper-sheet" role="dialog" aria-modal="true" aria-labelledby="wallpaper-title">
        <div class="sheet-handle"></div>
        <h2 id="wallpaper-title">背景圖</h2>
        <div class="wallpaper-tabs" role="tablist" aria-label="背景種類">
          <button type="button" class="wallpaper-tab${kind === "app" ? " is-on" : ""}" data-wallpaper-kind="app" role="tab" aria-selected="${kind === "app"}">App 背景</button>
          <button type="button" class="wallpaper-tab${kind === "chat" ? " is-on" : ""}" data-wallpaper-kind="chat" role="tab" aria-selected="${kind === "chat"}">聊天背景</button>
        </div>
        ${kind === "chat" ? modeTabsHtml(false) : ""}
        <p class="faint">這是「${escapeHtml(who)}」的${kind === "chat" ? "聊天背景" : "App 背景"}。${escapeHtml(blurb)}</p>
        <div class="wallpaper-preview${previewUrl ? " is-on" : ""}" data-wallpaper-preview>
          <div class="wallpaper-preview-fill" data-wallpaper-preview-fill></div>
          <div class="wallpaper-preview-image" data-wallpaper-preview-image></div>
          <div class="wallpaper-preview-dim" data-wallpaper-preview-dim style="opacity:${previewUrl ? state.overlay / 100 : 0}"></div>
          <span class="wallpaper-preview-label">${previewUrl ? "預覽" : emptyLabel}</span>
        </div>
        <label class="wallpaper-slider">
          <span>暗度 <strong data-overlay-val>${state.overlay}%</strong></span>
          <input type="range" min="0" max="80" step="5" value="${state.overlay}" data-wallpaper-overlay ${previewUrl ? "" : "disabled"} />
        </label>
        <label class="wallpaper-slider">
          <span>模糊 <strong data-blur-val>${state.blur}</strong></span>
          <input type="range" min="0" max="12" step="1" value="${state.blur}" data-wallpaper-blur ${previewUrl ? "" : "disabled"} />
        </label>
        <input type="file" accept="image/*" data-wallpaper-input hidden />
        <div class="stack">
          <button type="button" class="btn btn-primary btn-block" data-wallpaper-pick>從相簿選擇</button>
          <button type="button" class="btn btn-ghost btn-block" data-wallpaper-adjust ${previewUrl ? "" : "hidden"}>調整位置／縮放</button>
          <button type="button" class="btn btn-ghost btn-block" data-wallpaper-reset ${previewUrl ? "" : "hidden"}>恢復預設</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>關閉</button>
        </div>
      </div>`;

    const overlayInput = modalRoot.querySelector("[data-wallpaper-overlay]");
    const blurInput = modalRoot.querySelector("[data-wallpaper-blur]");
    const overlayVal = modalRoot.querySelector("[data-overlay-val]");
    const blurVal = modalRoot.querySelector("[data-blur-val]");
    const previewBox = modalRoot.querySelector("[data-wallpaper-preview]");
    const previewFill = modalRoot.querySelector("[data-wallpaper-preview-fill]");
    const previewImage = modalRoot.querySelector("[data-wallpaper-preview-image]");
    const previewDim = modalRoot.querySelector("[data-wallpaper-preview-dim]");
    const fileInput = modalRoot.querySelector("[data-wallpaper-input]");
    let saveTimer = 0;
    let closed = false;

    const flush = async () => {
      window.clearTimeout(saveTimer);
      if (state.dirty && slots[kind].has) {
        try {
          await saveSettings(kind, state.overlay, state.blur);
          state.dirty = false;
        } catch (err) {
          toast(err?.message || "暗度沒有存到雲端，請再試一次。", 2800);
        }
      }
    };

    const paintPreview = () => {
      overlayVal.textContent = `${state.overlay}%`;
      blurVal.textContent = String(state.blur);
      if (previewDim) previewDim.style.opacity = String(previewUrl ? state.overlay / 100 : 0);
      if (previewUrl && slots[kind].has) {
        const view = { ...slots[kind], overlay: state.overlay, blur: state.blur, url: previewUrl };
        applyLayoutTo(view, previewImage, previewFill, previewBox);
      }
      previewAt(kind, state.overlay, state.blur);
    };
    const queueSave = () => {
      state.dirty = true;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => void flush(), 400);
    };

    requestAnimationFrame(paintPreview);

    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", async () => {
      closed = true;
      await flush();
      if (!closed) return;
      closeModal();
    }));
    bindModeTabs(kind);
    modalRoot.querySelectorAll("[data-wallpaper-kind]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const next = wallpaperKind(btn.dataset.wallpaperKind);
        if (next === kind) return;
        await flush();
        closeModal();
        openSheet(next);
      });
    });
    overlayInput.addEventListener("input", () => {
      state.overlay = clampOverlay(overlayInput.value);
      paintPreview();
      queueSave();
    });
    blurInput.addEventListener("input", () => {
      state.blur = clampBlur(blurInput.value);
      paintPreview();
      queueSave();
    });
    modalRoot.querySelector("[data-wallpaper-pick]").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      toast("處理中…", 1500);
      try {
        if (file.size > MAX_RAW) throw new Error("這張照片太大了，請換一張。");
        const prepared = await preparePhoto(file);
        if (prepared.mime !== "image/jpeg") throw new Error("請改選一張照片（JPEG）。");
        if (prepared.blob.size > WALLPAPER_LIMIT) throw new Error(`壓完還有 ${formatBytes(prepared.blob.size)}，請換一張較簡單的照片。`);
        await flush();
        closed = true;
        closeModal();
        openAdjust({
          kind,
          blob: prepared.blob,
          w: prepared.w,
          h: prepared.h,
          overlay: slots[kind].has ? slots[kind].overlay : WALLPAPER_DEFAULTS.overlay,
          blur: slots[kind].has ? slots[kind].blur : WALLPAPER_DEFAULTS.blur,
          scale: 1,
          fx: 0.5,
          fy: 0.5,
          pending: prepared,
          onDone: () => {
            toast(kind === "chat" ? "聊天背景已套用" : "背景圖已套用", 1800);
            openSheet(kind);
          },
          onCancel: () => openSheet(kind),
        });
      } catch (err) {
        toast(err?.message || "這張照片沒有用上，請換一張。", 3200);
      }
    });
    modalRoot.querySelector("[data-wallpaper-adjust]")?.addEventListener("click", async () => {
      if (!slots[kind].has) return;
      await flush();
      closed = true;
      closeModal();
      const current = slots[kind];
      openAdjust({
        kind,
        url: current.url,
        w: current.w,
        h: current.h,
        overlay: current.overlay,
        blur: current.blur,
        scale: current.scale,
        fx: current.fx,
        fy: current.fy,
        onDone: () => {
          toast("已調整背景位置", 1800);
          openSheet(kind);
        },
        onCancel: () => openSheet(kind),
      });
    });
    modalRoot.querySelector("[data-wallpaper-reset]")?.addEventListener("click", () => {
      window.clearTimeout(saveTimer);
      closeModal();
      modalRoot.innerHTML = `
        <div class="backdrop" data-close></div>
        <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
          <h2 id="dlg-title">${escapeHtml(resetCopy.title)}</h2>
          <p>${escapeHtml(resetCopy.body)}</p>
          <div class="stack">
            <button type="button" class="btn btn-primary btn-block" data-wallpaper-reset-ok>恢復預設</button>
            <button type="button" class="btn btn-ghost btn-block" data-wallpaper-reset-back>返回</button>
          </div>
        </div>`;
      modalRoot.querySelector("[data-close]")?.addEventListener("click", closeModal);
      modalRoot.querySelector("[data-wallpaper-reset-back]").addEventListener("click", () => {
        closeModal();
        openSheet(kind);
      });
      modalRoot.querySelector("[data-wallpaper-reset-ok]").addEventListener("click", async () => {
        try {
          await reset(kind);
          haptic(8);
          toast(kind === "chat" ? "已恢復聊天室為 App 背景" : "已恢復預設背景", 1800);
          closeModal();
        } catch (err) {
          toast(err?.message || "還沒恢復，請再試一次。", 2800);
        }
      });
    });
  }

  return { sync, clear: hide, openSheet, previewAt };
}
