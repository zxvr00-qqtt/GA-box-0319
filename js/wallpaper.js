/**
 * Per-person background images (v37). Each signed-in person can pick an App
 * background (home and games) and a separate chat-room background. If the chat
 * one is not set, the chat thread falls back to the App background. Both are
 * compressed on the phone, stored in R2 under that login, and cached on the
 * device, so they survive deleting and re-adding the Home Screen icon.
 */
import { WORKER_URL } from "./publish.js";
import { cloudRequest, explainCloudError } from "./cloud.js";
import { preparePhoto, formatBytes } from "./media.js";
import { escapeHtml, haptic } from "./games.js";

export const WALLPAPER_DEFAULTS = Object.freeze({ overlay: 40, blur: 0 });
export const WALLPAPER_LIMIT = 4 * 1024 * 1024;
export const WALLPAPER_KINDS = Object.freeze(["app", "chat"]);
const CACHE_NAME = "task-game-box-wallpaper-v1";
const META_KEY = "task-game-box-wallpaper-meta-v1";
const MAX_RAW = 40 * 1024 * 1024;

export function clampOverlay(value, fallback = WALLPAPER_DEFAULTS.overlay) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(80, Math.max(0, n)) : fallback;
}

export function clampBlur(value, fallback = WALLPAPER_DEFAULTS.blur) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(12, Math.max(0, n)) : fallback;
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

function metaStorageKey(identity, kind = "app") {
  return wallpaperKind(kind) === "chat" ? `${META_KEY}:chat:${identity}` : `${META_KEY}:${identity}`;
}

function readLocalMeta(identity, kind = "app", storage = localStorageOf()) {
  try {
    const rec = JSON.parse(storage?.getItem(metaStorageKey(identity, kind)) || "null");
    if (!rec || rec.has === false) return rec?.has === false ? { has: false, ...WALLPAPER_DEFAULTS } : null;
    return { has: true, overlay: clampOverlay(rec.overlay), blur: clampBlur(rec.blur), etag: rec.etag || "", updatedAt: rec.updatedAt || 0 };
  } catch {
    return null;
  }
}

function writeLocalMeta(identity, kind, rec, storage = localStorageOf()) {
  try {
    storage?.setItem(metaStorageKey(identity, kind), JSON.stringify(rec));
  } catch {
    // private mode
  }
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

export async function readCachedWallpaper(identity, kind = "app") {
  if (!identity) return null;
  const meta = readLocalMeta(identity, kind);
  const cache = await cacheOf();
  const res = cache ? await cache.match(wallpaperCacheUrl(identity, kind)) : null;
  if (!res || !meta?.has) return meta?.has === false ? { has: false } : null;
  const blob = await res.blob();
  return { has: true, blob, overlay: meta.overlay, blur: meta.blur, etag: meta.etag, updatedAt: meta.updatedAt };
}

export async function writeCachedWallpaper(identity, kind, { blob, overlay, blur, etag, updatedAt }) {
  const cache = await cacheOf();
  if (cache && blob) {
    await cache.put(wallpaperCacheUrl(identity, kind), new Response(blob, { headers: { "Content-Type": "image/jpeg" } }));
  }
  writeLocalMeta(identity, kind, { has: true, overlay: clampOverlay(overlay), blur: clampBlur(blur), etag: etag || "", updatedAt: updatedAt || 0 });
}

export async function clearCachedWallpaper(identity, kind = "app") {
  const cache = await cacheOf();
  try {
    await cache?.delete(wallpaperCacheUrl(identity, kind));
  } catch {
    // ignore
  }
  writeLocalMeta(identity, kind, { has: false, ...WALLPAPER_DEFAULTS });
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
  return { blob: await res.blob(), etag: res.headers.get("ETag") || etag || "", overlay: clampOverlay(res.headers.get("X-Wallpaper-Overlay")), blur: clampBlur(res.headers.get("X-Wallpaper-Blur")) };
}

export async function uploadWallpaper({ token, kind = "app", blob, overlay, blur, w, h, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const q = new URLSearchParams({ overlay: String(clampOverlay(overlay)), blur: String(clampBlur(blur)) });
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

export async function patchWallpaper({ token, kind = "app", overlay, blur, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const result = await cloudRequest(wallpaperApiPath(kind), { method: "PATCH", token, body: { overlay, blur }, fetchImpl, workerUrl });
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
  if (root) return root;
  root = document.createElement("div");
  root.id = "wallpaper";
  root.hidden = true;
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `<div id="wallpaper-image"></div><div id="wallpaper-dim"></div>`;
  document.body.insertBefore(root, document.body.firstChild);
  return root;
}

export function paintWallpaper({ url = "", overlay = WALLPAPER_DEFAULTS.overlay, blur = WALLPAPER_DEFAULTS.blur, on = true, kind = "" } = {}) {
  const root = ensureLayer();
  const image = root.querySelector("#wallpaper-image");
  const dim = root.querySelector("#wallpaper-dim");
  const show = Boolean(on && url);
  root.hidden = !show;
  document.body.classList.toggle("has-wallpaper", show);
  document.body.dataset.wallpaperKind = show ? wallpaperKind(kind || "app") : "";
  if (image) {
    image.style.backgroundImage = show ? `url("${url}")` : "";
    image.style.filter = show && blur > 0 ? `blur(${blur}px)` : "";
  }
  if (dim) dim.style.opacity = show ? String(clampOverlay(overlay) / 100) : "";
}

function emptySlot() {
  return { has: false, overlay: WALLPAPER_DEFAULTS.overlay, blur: WALLPAPER_DEFAULTS.blur, url: "", blob: null };
}

export function createWallpaper({ getToken, getIdentity, modalRoot, closeModal, toast, currentRoute }) {
  const slots = { app: emptySlot(), chat: emptySlot() };
  let currentIdentity = "";
  let loaded = false;
  let syncing = null;

  const revoke = (kind) => {
    const slot = slots[kind];
    if (slot?.url) URL.revokeObjectURL(slot.url);
    if (slot) slot.url = "";
  };

  const hide = () => paintWallpaper({ on: false });

  const rememberBlob = (kind, blob, { overlay, blur }) => {
    revoke(kind);
    const url = URL.createObjectURL(blob);
    slots[kind] = { has: true, overlay: clampOverlay(overlay), blur: clampBlur(blur), url, blob };
  };

  const loggedIn = () => Boolean(getIdentity() && getToken() && !document.body.classList.contains("is-login"));

  /** Which picture should be on the page right now: the chat one, the App one, or nothing. */
  function visibleKind() {
    if (!loggedIn()) return null;
    if (isChatWallpaperRoute(currentRoute?.()) && slots.chat.has && slots.chat.url) return "chat";
    if (slots.app.has && slots.app.url) return "app";
    return null;
  }

  function applyVisible() {
    const kind = visibleKind();
    if (!kind) {
      hide();
      return;
    }
    const slot = slots[kind];
    paintWallpaper({ url: slot.url, overlay: slot.overlay, blur: slot.blur, on: true, kind });
  }

  async function applyCache(identity, kind) {
    const cached = await readCachedWallpaper(identity, kind);
    if (getIdentity() !== identity) return cached;
    if (cached?.has && cached.blob) rememberBlob(kind, cached.blob, cached);
    else slots[kind] = emptySlot();
    return cached;
  }

  async function refreshFromNetwork(identity, kind, cached) {
    const token = getToken();
    if (!token) return;
    const remote = await fetchWallpaperMeta({ token, kind });
    if (getIdentity() !== identity) return;
    if (!remote.has) {
      if (cached?.has) await clearCachedWallpaper(identity, kind);
      if (getIdentity() === identity) {
        revoke(kind);
        slots[kind] = emptySlot();
      }
      return;
    }
    const same = cached?.has && cached.updatedAt === remote.updatedAt && cached.overlay === remote.overlay && cached.blur === remote.blur;
    let blob = same ? cached.blob : null;
    let etag = cached?.etag || "";
    if (!blob) {
      const got = await fetchWallpaperBlob({ token, kind, etag });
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
    await writeCachedWallpaper(identity, kind, { blob, overlay: remote.overlay, blur: remote.blur, etag, updatedAt: remote.updatedAt });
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
    if (cached?.blob) await writeCachedWallpaper(identity, kind, { ...cached, overlay: wallpaper.overlay, blur: wallpaper.blur, updatedAt: wallpaper.updatedAt });
    if (getIdentity() === identity) previewAt(kind, wallpaper.overlay, wallpaper.blur);
    return wallpaper;
  }

  async function setFromFile(kind, file) {
    if (file.size > MAX_RAW) throw new Error("這張照片太大了，請換一張。");
    const prepared = await preparePhoto(file);
    if (prepared.mime !== "image/jpeg") throw new Error("請改選一張照片（JPEG）。");
    if (prepared.blob.size > WALLPAPER_LIMIT) throw new Error(`壓完還有 ${formatBytes(prepared.blob.size)}，請換一張較簡單的照片。`);
    const identity = getIdentity();
    const slot = slots[kind];
    const overlay = slot.has ? slot.overlay : WALLPAPER_DEFAULTS.overlay;
    const blur = slot.has ? slot.blur : WALLPAPER_DEFAULTS.blur;
    const wallpaper = await uploadWallpaper({ token: getToken(), kind, blob: prepared.blob, overlay, blur, w: prepared.w, h: prepared.h });
    await writeCachedWallpaper(identity, kind, { blob: prepared.blob, overlay: wallpaper.overlay, blur: wallpaper.blur, updatedAt: wallpaper.updatedAt });
    if (getIdentity() === identity) {
      rememberBlob(kind, prepared.blob, wallpaper);
      applyVisible();
    }
    return wallpaper;
  }

  async function reset(kind) {
    const identity = getIdentity();
    await deleteWallpaper({ token: getToken(), kind });
    await clearCachedWallpaper(identity, kind);
    if (getIdentity() === identity) {
      revoke(kind);
      slots[kind] = emptySlot();
      applyVisible();
    }
  }

  function openSheet(kind = "app") {
    const identity = getIdentity();
    if (!identity) return;
    kind = wallpaperKind(kind);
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
        <p class="faint">這是「${escapeHtml(who)}」的${kind === "chat" ? "聊天背景" : "App 背景"}。${escapeHtml(blurb)}</p>
        <div class="wallpaper-preview${previewUrl ? " is-on" : ""}" data-wallpaper-preview>
          <div class="wallpaper-preview-image" data-wallpaper-preview-image style="${previewUrl ? `background-image:url('${previewUrl}');${state.blur ? `filter:blur(${state.blur}px)` : ""}` : ""}"></div>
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
          <button type="button" class="btn btn-ghost btn-block" data-wallpaper-reset ${previewUrl ? "" : "hidden"}>恢復預設</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>關閉</button>
        </div>
      </div>`;

    const overlayInput = modalRoot.querySelector("[data-wallpaper-overlay]");
    const blurInput = modalRoot.querySelector("[data-wallpaper-blur]");
    const overlayVal = modalRoot.querySelector("[data-overlay-val]");
    const blurVal = modalRoot.querySelector("[data-blur-val]");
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
      if (previewImage) previewImage.style.filter = state.blur ? `blur(${state.blur}px)` : "";
      if (previewDim) previewDim.style.opacity = String(state.overlay / 100);
      previewAt(kind, state.overlay, state.blur);
    };
    const queueSave = () => {
      state.dirty = true;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => void flush(), 400);
    };

    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", async () => {
      closed = true;
      await flush();
      if (!closed) return;
      closeModal();
    }));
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
        await setFromFile(kind, file);
        haptic(8);
        toast(kind === "chat" ? "聊天背景已套用" : "背景圖已套用", 1800);
        closeModal();
        openSheet(kind);
      } catch (err) {
        toast(err?.message || "這張照片沒有用上，請換一張。", 3200);
      }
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
