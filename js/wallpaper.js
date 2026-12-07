/**
 * Per-person background image (v36). Each signed-in person picks a photo from their album;
 * it is compressed on the phone, stored in R2 under their login, and shown behind the whole
 * app (not the login screen). Overlay and blur travel with the picture, so they survive
 * deleting and re-adding the Home Screen icon.
 */
import { WORKER_URL } from "./publish.js";
import { cloudRequest, explainCloudError } from "./cloud.js";
import { preparePhoto, formatBytes } from "./media.js";
import { escapeHtml, haptic } from "./games.js";

export const WALLPAPER_DEFAULTS = Object.freeze({ overlay: 40, blur: 0 });
export const WALLPAPER_LIMIT = 4 * 1024 * 1024;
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

export function wallpaperCacheUrl(identity) {
  return `/__wallpaper/${encodeURIComponent(identity)}`;
}

function metaStorageKey(identity) {
  return `${META_KEY}:${identity}`;
}

function readLocalMeta(identity, storage = localStorageOf()) {
  try {
    const rec = JSON.parse(storage?.getItem(metaStorageKey(identity)) || "null");
    if (!rec || rec.has === false) return rec?.has === false ? { has: false, ...WALLPAPER_DEFAULTS } : null;
    return { has: true, overlay: clampOverlay(rec.overlay), blur: clampBlur(rec.blur), etag: rec.etag || "", updatedAt: rec.updatedAt || 0 };
  } catch {
    return null;
  }
}

function writeLocalMeta(identity, rec, storage = localStorageOf()) {
  try {
    storage?.setItem(metaStorageKey(identity), JSON.stringify(rec));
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

export async function readCachedWallpaper(identity) {
  if (!identity) return null;
  const meta = readLocalMeta(identity);
  const cache = await cacheOf();
  const res = cache ? await cache.match(wallpaperCacheUrl(identity)) : null;
  if (!res || !meta?.has) return meta?.has === false ? { has: false } : null;
  const blob = await res.blob();
  return { has: true, blob, overlay: meta.overlay, blur: meta.blur, etag: meta.etag, updatedAt: meta.updatedAt };
}

export async function writeCachedWallpaper(identity, { blob, overlay, blur, etag, updatedAt }) {
  const cache = await cacheOf();
  if (cache && blob) {
    await cache.put(wallpaperCacheUrl(identity), new Response(blob, { headers: { "Content-Type": "image/jpeg" } }));
  }
  writeLocalMeta(identity, { has: true, overlay: clampOverlay(overlay), blur: clampBlur(blur), etag: etag || "", updatedAt: updatedAt || 0 });
}

export async function clearCachedWallpaper(identity) {
  const cache = await cacheOf();
  try {
    await cache?.delete(wallpaperCacheUrl(identity));
  } catch {
    // ignore
  }
  writeLocalMeta(identity, { has: false, ...WALLPAPER_DEFAULTS });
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

export async function fetchWallpaperMeta({ token, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const res = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}/wallpaper/meta`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) throw await readError(res);
  return res.json();
}

export async function fetchWallpaperBlob({ token, etag, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (etag) headers["If-None-Match"] = etag;
  const res = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}/wallpaper`, { headers, cache: "no-store" });
  if (res.status === 304) return { unchanged: true, etag };
  if (res.status === 404) return { missing: true };
  if (!res.ok) throw await readError(res);
  return { blob: await res.blob(), etag: res.headers.get("ETag") || etag || "", overlay: clampOverlay(res.headers.get("X-Wallpaper-Overlay")), blur: clampBlur(res.headers.get("X-Wallpaper-Blur")) };
}

export async function uploadWallpaper({ token, blob, overlay, blur, w, h, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const q = new URLSearchParams({ overlay: String(clampOverlay(overlay)), blur: String(clampBlur(blur)) });
  if (w && h) {
    q.set("w", String(w));
    q.set("h", String(h));
  }
  const res = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}/wallpaper?${q}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
    body: blob,
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res);
  return (await res.json()).wallpaper;
}

export async function patchWallpaper({ token, overlay, blur, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const result = await cloudRequest("/wallpaper", { method: "PATCH", token, body: { overlay, blur }, fetchImpl, workerUrl });
  if (!result.ok) {
    const err = new Error(explainCloudError(result.status, result.data));
    err.status = result.status;
    throw err;
  }
  return result.data.wallpaper;
}

export async function deleteWallpaper({ token, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const result = await cloudRequest("/wallpaper", { method: "DELETE", token, fetchImpl, workerUrl });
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

export function paintWallpaper({ url = "", overlay = WALLPAPER_DEFAULTS.overlay, blur = WALLPAPER_DEFAULTS.blur, on = true } = {}) {
  const root = ensureLayer();
  const image = root.querySelector("#wallpaper-image");
  const dim = root.querySelector("#wallpaper-dim");
  const show = Boolean(on && url);
  root.hidden = !show;
  document.body.classList.toggle("has-wallpaper", show);
  if (image) {
    image.style.backgroundImage = show ? `url("${url}")` : "";
    image.style.filter = show && blur > 0 ? `blur(${blur}px)` : "";
  }
  if (dim) dim.style.opacity = show ? String(clampOverlay(overlay) / 100) : "";
}

export function createWallpaper({ getToken, getIdentity, modalRoot, closeModal, toast }) {
  let currentUrl = "";
  let currentIdentity = "";
  let shown = { has: false, overlay: WALLPAPER_DEFAULTS.overlay, blur: WALLPAPER_DEFAULTS.blur };
  let syncing = null;

  const revoke = () => {
    if (currentUrl) {
      URL.revokeObjectURL(currentUrl);
      currentUrl = "";
    }
  };

  const hide = () => {
    paintWallpaper({ on: false });
  };

  const showBlob = (blob, { overlay, blur }) => {
    revoke();
    currentUrl = URL.createObjectURL(blob);
    shown = { has: true, overlay: clampOverlay(overlay), blur: clampBlur(blur) };
    paintWallpaper({ url: currentUrl, overlay: shown.overlay, blur: shown.blur, on: true });
  };

  const loggedIn = () => Boolean(getIdentity() && getToken() && !document.body.classList.contains("is-login"));

  async function applyCache(identity) {
    const cached = await readCachedWallpaper(identity);
    if (getIdentity() !== identity) return cached;
    if (cached?.has && cached.blob) showBlob(cached.blob, cached);
    else hide();
    return cached;
  }

  async function refreshFromNetwork(identity, cached) {
    const token = getToken();
    if (!token) return;
    const remote = await fetchWallpaperMeta({ token });
    if (getIdentity() !== identity) return;
    if (!remote.has) {
      if (cached?.has) await clearCachedWallpaper(identity);
      if (getIdentity() === identity) {
        shown = { has: false, ...WALLPAPER_DEFAULTS };
        hide();
      }
      return;
    }
    const same = cached?.has && cached.updatedAt === remote.updatedAt && cached.overlay === remote.overlay && cached.blur === remote.blur;
    let blob = same ? cached.blob : null;
    let etag = cached?.etag || "";
    if (!blob) {
      const got = await fetchWallpaperBlob({ token, etag });
      if (getIdentity() !== identity) return;
      if (got.missing) {
        await clearCachedWallpaper(identity);
        hide();
        return;
      }
      if (got.unchanged) blob = cached.blob;
      else {
        blob = got.blob;
        etag = got.etag;
      }
    }
    if (!blob) return;
    await writeCachedWallpaper(identity, { blob, overlay: remote.overlay, blur: remote.blur, etag, updatedAt: remote.updatedAt });
    if (getIdentity() === identity) showBlob(blob, remote);
  }

  async function sync() {
    const identity = getIdentity();
    if (!loggedIn()) {
      currentIdentity = "";
      hide();
      return;
    }
    if (syncing && currentIdentity === identity) return syncing;
    currentIdentity = identity;
    const run = (async () => {
      const cached = await applyCache(identity);
      try {
        await refreshFromNetwork(identity, cached);
      } catch {
        // offline: the cached picture (if any) is already on the page
      }
    })();
    syncing = run;
    try {
      await run;
    } finally {
      if (syncing === run) syncing = null;
    }
  }

  function previewAt(overlay, blur) {
    if (!shown.has || !currentUrl) return;
    shown = { ...shown, overlay: clampOverlay(overlay), blur: clampBlur(blur) };
    paintWallpaper({ url: currentUrl, overlay: shown.overlay, blur: shown.blur, on: true });
  }

  async function saveSettings(overlay, blur) {
    const identity = getIdentity();
    const token = getToken();
    const wallpaper = await patchWallpaper({ token, overlay, blur });
    const cached = await readCachedWallpaper(identity);
    if (cached?.blob) await writeCachedWallpaper(identity, { ...cached, overlay: wallpaper.overlay, blur: wallpaper.blur, updatedAt: wallpaper.updatedAt });
    if (getIdentity() === identity) previewAt(wallpaper.overlay, wallpaper.blur);
    return wallpaper;
  }

  async function setFromFile(file) {
    if (file.size > MAX_RAW) throw new Error("這張照片太大了，請換一張。");
    const prepared = await preparePhoto(file);
    if (prepared.mime !== "image/jpeg") throw new Error("請改選一張照片（JPEG）。");
    if (prepared.blob.size > WALLPAPER_LIMIT) throw new Error(`壓完還有 ${formatBytes(prepared.blob.size)}，請換一張較簡單的照片。`);
    const identity = getIdentity();
    const token = getToken();
    const overlay = shown.has ? shown.overlay : WALLPAPER_DEFAULTS.overlay;
    const blur = shown.has ? shown.blur : WALLPAPER_DEFAULTS.blur;
    const wallpaper = await uploadWallpaper({ token, blob: prepared.blob, overlay, blur, w: prepared.w, h: prepared.h });
    await writeCachedWallpaper(identity, { blob: prepared.blob, overlay: wallpaper.overlay, blur: wallpaper.blur, updatedAt: wallpaper.updatedAt });
    if (getIdentity() === identity) showBlob(prepared.blob, wallpaper);
    return wallpaper;
  }

  async function reset() {
    const identity = getIdentity();
    const token = getToken();
    await deleteWallpaper({ token });
    await clearCachedWallpaper(identity);
    shown = { has: false, ...WALLPAPER_DEFAULTS };
    if (getIdentity() === identity) {
      revoke();
      hide();
    }
  }

  function openSheet() {
    const identity = getIdentity();
    if (!identity) return;
    const state = { overlay: shown.has ? shown.overlay : WALLPAPER_DEFAULTS.overlay, blur: shown.has ? shown.blur : WALLPAPER_DEFAULTS.blur, dirty: false, saving: false };
    const previewUrl = shown.has && currentUrl ? currentUrl : "";
    modalRoot.innerHTML = `
      <div class="backdrop" data-close></div>
      <div class="sheet wallpaper-sheet" role="dialog" aria-modal="true" aria-labelledby="wallpaper-title">
        <div class="sheet-handle"></div>
        <h2 id="wallpaper-title">背景圖</h2>
        <p class="faint">只會套用在這台裝置登入的「${escapeHtml(identity === "D" ? "D" : identity.toUpperCase())}」，登入畫面還是原來的深色背景。照片會先在手機上壓縮再存到雲端，重裝 App 也還在。</p>
        <div class="wallpaper-preview${previewUrl ? " is-on" : ""}" data-wallpaper-preview>
          <div class="wallpaper-preview-image" data-wallpaper-preview-image style="${previewUrl ? `background-image:url('${previewUrl}');${state.blur ? `filter:blur(${state.blur}px)` : ""}` : ""}"></div>
          <div class="wallpaper-preview-dim" data-wallpaper-preview-dim style="opacity:${previewUrl ? state.overlay / 100 : 0}"></div>
          <span class="wallpaper-preview-label">${previewUrl ? "預覽" : "還沒有背景圖"}</span>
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
    const preview = modalRoot.querySelector("[data-wallpaper-preview]");
    const previewImage = modalRoot.querySelector("[data-wallpaper-preview-image]");
    const previewDim = modalRoot.querySelector("[data-wallpaper-preview-dim]");
    const fileInput = modalRoot.querySelector("[data-wallpaper-input]");
    let saveTimer = 0;

    const paintPreview = () => {
      overlayVal.textContent = `${state.overlay}%`;
      blurVal.textContent = String(state.blur);
      if (previewImage) previewImage.style.filter = state.blur ? `blur(${state.blur}px)` : "";
      if (previewDim) previewDim.style.opacity = String(state.overlay / 100);
      previewAt(state.overlay, state.blur);
    };
    const queueSave = () => {
      state.dirty = true;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(async () => {
        if (!state.dirty || !shown.has) return;
        state.saving = true;
        try {
          await saveSettings(state.overlay, state.blur);
          state.dirty = false;
        } catch (err) {
          toast(err?.message || "暗度沒有存到雲端，請再試一次。", 2800);
        } finally {
          state.saving = false;
        }
      }, 400);
    };

    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", async () => {
      window.clearTimeout(saveTimer);
      if (state.dirty && shown.has) {
        try {
          await saveSettings(state.overlay, state.blur);
        } catch {
          // already toasted on the timer path; closing still closes
        }
      }
      closeModal();
    }));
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
        await setFromFile(file);
        haptic(8);
        toast("背景圖已套用", 1800);
        closeModal();
        openSheet();
      } catch (err) {
        toast(err?.message || "這張照片沒有用上，請換一張。", 3200);
      }
    });
    modalRoot.querySelector("[data-wallpaper-reset]")?.addEventListener("click", () => {
      closeModal();
      const confirmRoot = modalRoot;
      // app.js confirm is not in scope; a small in-sheet confirm keeps this module self-contained.
      modalRoot.innerHTML = `
        <div class="backdrop" data-close></div>
        <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
          <h2 id="dlg-title">恢復預設背景？</h2>
          <p>會拿掉你選的背景圖，回到原來的深色背景。隨時可以再選一張。</p>
          <div class="stack">
            <button type="button" class="btn btn-primary btn-block" data-wallpaper-reset-ok>恢復預設</button>
            <button type="button" class="btn btn-ghost btn-block" data-wallpaper-reset-back>返回</button>
          </div>
        </div>`;
      modalRoot.querySelector("[data-close]")?.addEventListener("click", closeModal);
      modalRoot.querySelector("[data-wallpaper-reset-back]").addEventListener("click", () => {
        closeModal();
        openSheet();
      });
      modalRoot.querySelector("[data-wallpaper-reset-ok]").addEventListener("click", async () => {
        try {
          await reset();
          haptic(8);
          toast("已恢復預設背景", 1800);
          closeModal();
        } catch (err) {
          toast(err?.message || "還沒恢復，請再試一次。", 2800);
        }
      });
      void confirmRoot;
    });
  }

  return { sync, clear: hide, openSheet, previewAt };
}
