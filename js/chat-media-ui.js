/**
 * Chat extras (v34): the + sheet (媒體, 位置), the camera button, hold-to-talk voice, and the bubbles
 * for photos, video, voice and location.
 *
 * chat-ui.js owns the thread and the sending; this file turns taps into ready-to-send payloads
 * ({ kind, blob, mime, dur, w, h } or a location) and draws the bubbles. Photos and video are fetched
 * with the login in a header, so they become blob: URLs; the sender keeps her own copy locally and
 * never downloads it again.
 */
import { escapeHtml, haptic } from "./games.js";
import { fetchMediaBlob } from "./chat-api.js";
import { formatChatTime } from "./chat.js";
import { isConsentPlayer, readLocalChoice } from "./location-consent.js";
import {
  baseMime,
  kindOfFile,
  uploadProblem,
  preparePhoto,
  formatDuration,
  formatBytes,
  formatAccuracy,
  formatCoords,
  mapLinks,
  isAppleDevice,
  explainGeoError,
  pickRecorderMime,
  VOICE_MAX_MS,
  VOICE_MIN_MS,
} from "./media.js";
import { prepareVideo } from "./video-compress.js";
import { VIEWER_ZOOM, clampScale, clampPan, zoomAround, fitSize } from "./chat-viewer-zoom.js";

const ICON = (body, size = 24) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
export const PLUS_ICON = ICON('<path d="M12 5v14M5 12h14"/>', 26);
export const CAMERA_ICON = ICON('<path d="M4.5 8.5h3l1.4-2h6.2l1.4 2h3a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.4"/>', 26);
export const MIC_ICON = ICON('<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>', 26);
const IMAGE_ICON = ICON('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 18 5-5 3.5 3.5 2.5-2.5 4 4"/>', 24);
const PIN_ICON = ICON('<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11Z"/><circle cx="12" cy="10" r="2.4"/>', 24);
const PLAY_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>`;
const PAUSE_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>`;

const MAX_PICK = 10;
const MAX_RAW_PHOTO = 40 * 1024 * 1024;

export function frameRatio(w, h) {
  const r = Number(w) > 0 && Number(h) > 0 ? Number(w) / Number(h) : 4 / 3;
  return Math.min(1.8, Math.max(0.6, r));
}

export function createChatMedia({ modalRoot, closeModal, toast, getToken, getIdentity, consent }) {
  const urls = new Map(); // message id -> blob: URL (own sends and everything already downloaded)
  const loading = new Map(); // message id -> Promise<string>
  const outbox = new Map(); // message id -> payload still to upload (kept for 「點一下重試」)
  let playing = null; // { id, audio }
  let viewer = null;

  /* ------------------------------------------------------------------ bytes */
  function remember(id, payload) {
    outbox.set(id, payload);
    if (payload.blob && !urls.has(id)) urls.set(id, URL.createObjectURL(payload.blob));
  }
  const payloadOf = (id) => outbox.get(id) || null;
  const settle = (id) => outbox.delete(id);

  function blobUrl(convo, id) {
    if (urls.has(id)) return Promise.resolve(urls.get(id));
    if (loading.has(id)) return loading.get(id);
    const job = fetchMediaBlob({ token: getToken(), convo, id })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        urls.set(id, url);
        return url;
      })
      .finally(() => loading.delete(id));
    loading.set(id, job);
    return job;
  }

  function clear() {
    stopPlayback();
    closeViewer();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    loading.clear();
    outbox.clear();
  }

  /* ------------------------------------------------------------------ bubbles */
  function mediaBubble(msg, mine) {
    const m = msg.media || {};
    const id = escapeHtml(msg.id);
    if (msg.kind === "image") {
      return `<div class="chat-bubble chat-media" data-media="${id}" data-kind="image">
        <button type="button" class="chat-frame" style="--ar:${frameRatio(m.w, m.h)}" data-media-open aria-label="看照片"><img alt="照片" data-media-img hidden /><span class="chat-frame-state faint" data-media-state>載入中…</span></button>
      </div>`;
    }
    if (msg.kind === "video") {
      return `<div class="chat-bubble chat-media" data-media="${id}" data-kind="video">
        <div class="chat-frame is-video" style="--ar:${frameRatio(m.w, m.h)}" data-video-frame>
          <button type="button" class="chat-video-play" data-video-play aria-label="播放影片">${PLAY_ICON}<span>影片${m.dur ? `・${formatDuration(m.dur)}` : ""}${m.size ? `・${formatBytes(m.size)}` : ""}</span></button>
        </div>
      </div>`;
    }
    if (msg.kind === "audio") {
      return `<div class="chat-bubble chat-voice" data-media="${id}" data-kind="audio">
        <button type="button" class="chat-voice-btn" data-voice-play aria-label="播放語音">${PLAY_ICON}</button>
        <span class="chat-voice-bar" data-voice-bar><span class="chat-voice-fill" data-voice-fill></span></span>
        <span class="chat-voice-time" data-voice-time>${formatDuration(m.dur)}</span>
      </div>`;
    }
    if (msg.kind === "location") {
      const loc = msg.loc || {};
      const apple = isAppleDevice(navigator.userAgent, navigator.platform);
      const links = mapLinks(loc.lat, loc.lng);
      const main = apple ? links.apple : links.google;
      const alt = apple ? links.google : links.apple;
      const acc = formatAccuracy(loc.acc);
      return `<div class="chat-bubble chat-loc" data-kind="location">
        <a class="chat-loc-main" href="${escapeHtml(main)}" target="_blank" rel="noopener noreferrer">
          <span class="chat-loc-pin">${PIN_ICON}</span>
          <span class="chat-loc-text"><strong>${mine ? "你傳了位置" : "傳來位置"}</strong><span>${escapeHtml(formatCoords(loc.lat, loc.lng))}</span><span>${escapeHtml([acc, loc.at ? formatChatTime(loc.at) : ""].filter(Boolean).join("・"))}</span></span>
          <span class="chat-card-btn">${apple ? "Apple 地圖" : "Google 地圖"}</span>
        </a>
        <a class="chat-loc-alt" href="${escapeHtml(alt)}" target="_blank" rel="noopener noreferrer">改用 ${apple ? "Google" : "Apple"} 地圖開啟</a>
      </div>`;
    }
    return "";
  }

  /* ------------------------------------------------------------------ playback */
  function stopPlayback() {
    if (!playing) return;
    try {
      playing.audio.pause();
    } catch {
      // ignore
    }
    playing = null;
  }

  /** 0..1. A webm recording reports an infinite duration, so fall back to the length stored with the message. */
  function progressOf(audio, totalMs) {
    const len = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalMs / 1000;
    return len > 0 ? Math.min(1, audio.currentTime / len) : 0;
  }

  function paintVoice(el, state) {
    const btn = el.querySelector("[data-voice-play]");
    const fill = el.querySelector("[data-voice-fill]");
    const time = el.querySelector("[data-voice-time]");
    if (btn) btn.innerHTML = state.playing ? PAUSE_ICON : PLAY_ICON;
    if (btn) btn.setAttribute("aria-label", state.playing ? "暫停" : "播放語音");
    if (fill) fill.style.width = `${Math.round((state.progress || 0) * 100)}%`;
    if (time && state.label) time.textContent = state.label;
  }

  function bindVoice(el, convo, msg) {
    const btn = el.querySelector("[data-voice-play]");
    const total = msg.media?.dur || 0;
    if (playing?.id === msg.id) {
      // The thread was redrawn while this one plays: pick the bubble back up.
      playing.el = el;
      paintVoice(el, { playing: !playing.audio.paused, progress: progressOf(playing.audio, playing.total) });
    }
    btn.addEventListener("click", async () => {
      if (playing?.id === msg.id) {
        if (playing.audio.paused) await playing.audio.play().catch(() => {});
        else playing.audio.pause();
        paintVoice(playing.el, { playing: !playing.audio.paused, progress: progressOf(playing.audio, playing.total) });
        return;
      }
      const previous = playing;
      stopPlayback();
      if (previous?.el?.isConnected) paintVoice(previous.el, { playing: false, progress: 0, label: formatDuration(previous.total) });
      btn.disabled = true;
      let url;
      try {
        url = await blobUrl(convo, msg.id);
      } catch (err) {
        btn.disabled = false;
        toast(err?.message || "語音載入失敗", 2400);
        return;
      }
      btn.disabled = false;
      const audio = new Audio(url);
      const state = { id: msg.id, audio, el, total };
      playing = state;
      audio.addEventListener("timeupdate", () => {
        if (playing !== state || !state.el.isConnected) return;
        paintVoice(state.el, { playing: !audio.paused, progress: progressOf(audio, total), label: formatDuration(audio.currentTime * 1000) });
      });
      const finish = () => {
        if (playing === state) playing = null;
        if (state.el.isConnected) paintVoice(state.el, { playing: false, progress: 0, label: formatDuration(total) });
      };
      audio.addEventListener("ended", finish);
      audio.addEventListener("pause", () => {
        if (playing === state && state.el.isConnected) paintVoice(state.el, { playing: false, progress: progressOf(audio, total) });
      });
      audio.addEventListener("play", () => {
        if (state.el.isConnected) paintVoice(state.el, { playing: true, progress: 0 });
      });
      audio.addEventListener("error", () => {
        finish();
        toast("這則語音播不出來", 2400);
      });
      haptic(6);
      audio.play().catch(() => {
        finish();
        toast("無法播放，請再按一次", 2200);
      });
    });
  }

  function bindImage(el, convo, msg) {
    const img = el.querySelector("[data-media-img]");
    const state = el.querySelector("[data-media-state]");
    const open = el.querySelector("[data-media-open]");
    const show = (url) => {
      img.src = url;
      img.hidden = false;
      state.hidden = true;
      open.onclick = () => openViewer(url);
    };
    if (urls.has(msg.id)) {
      show(urls.get(msg.id));
      return;
    }
    open.onclick = () => {
      if (state.dataset.failed) load();
    };
    const load = () => {
      state.hidden = false;
      state.textContent = "載入中…";
      delete state.dataset.failed;
      blobUrl(convo, msg.id)
        .then((url) => el.isConnected && show(url))
        .catch((err) => {
          if (!el.isConnected) return;
          state.textContent = err?.offline ? "沒有網路，點一下重試" : "照片載入失敗，點一下重試";
          state.dataset.failed = "1";
        });
    };
    load();
  }

  function bindVideo(el, convo, msg) {
    const frame = el.querySelector("[data-video-frame]");
    const btn = el.querySelector("[data-video-play]");
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      const label = btn.querySelector("span");
      if (label) label.textContent = urls.has(msg.id) ? "準備中…" : "下載中…";
      try {
        const url = await blobUrl(convo, msg.id);
        frame.classList.add("is-playing");
        frame.innerHTML = `<video controls playsinline autoplay src="${escapeHtml(url)}"></video>`;
      } catch (err) {
        btn.disabled = false;
        if (label) label.textContent = err?.offline ? "沒有網路，點一下重試" : "載入失敗，點一下重試";
      }
    });
  }

  /** Wire up every media bubble inside a freshly drawn thread. */
  function hydrate(root, convo, messages) {
    const byId = new Map(messages.map((m) => [m.id, m]));
    root.querySelectorAll("[data-media]").forEach((el) => {
      const msg = byId.get(el.dataset.media);
      if (!msg) return;
      if (el.dataset.kind === "image") bindImage(el, convo, msg);
      else if (el.dataset.kind === "video") bindVideo(el, convo, msg);
      else if (el.dataset.kind === "audio") bindVoice(el, convo, msg);
    });
  }

  /* ------------------------------------------------------------------ viewer */
  // v48: pinch / double-tap zoom, drag to pan while zoomed, and a 儲存 button (iOS share sheet -> 儲存影像).
  function closeViewer() {
    viewer?.cleanup?.();
    viewer?.remove();
    viewer = null;
  }

  async function saveViewerImage(url, btn) {
    btn.disabled = true;
    try {
      const blob = await (await fetch(url)).blob();
      const type = blob.type || "image/jpeg";
      const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : type === "image/gif" ? "gif" : "jpg";
      const file = new File([blob], `photo-${Date.now()}.${ext}`, { type });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (err) {
          if (err?.name === "AbortError") return; // the user closed the share sheet
        }
      }
      window.open(url, "_blank", "noopener");
      toast("已在新分頁打開照片，長按照片就能儲存。", 3200);
    } catch {
      toast("照片還沒準備好，請再試一次。", 2400);
    } finally {
      btn.disabled = false;
    }
  }

  function openViewer(url) {
    closeViewer();
    viewer = document.createElement("div");
    viewer.className = "chat-viewer";
    viewer.innerHTML = `<button type="button" class="chat-viewer-save" data-viewer-save>儲存</button><button type="button" class="chat-viewer-close" aria-label="關閉">✕</button><img alt="照片" draggable="false" src="${escapeHtml(url)}" />`;
    const root = viewer;
    const img = root.querySelector("img");
    const saveBtn = root.querySelector("[data-viewer-save]");
    root.querySelector(".chat-viewer-close").addEventListener("click", (e) => {
      e.stopPropagation();
      closeViewer();
    });
    saveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void saveViewerImage(url, saveBtn);
    });

    let scale = 1;
    let tx = 0;
    let ty = 0;
    const pointers = new Map();
    let gesture = null; // { kind: "pan" | "pinch", moved, start..., }
    let lastTap = { t: 0, x: 0, y: 0 };
    let suppressTap = false;

    const view = () => ({ w: root.clientWidth || window.innerWidth, h: root.clientHeight || window.innerHeight });
    const base = () => {
      const v = view();
      return fitSize(img.naturalWidth, img.naturalHeight, v.w, v.h);
    };
    const centreOf = (clientX, clientY) => {
      const r = root.getBoundingClientRect();
      return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
    };
    const apply = (animate = false) => {
      const v = view();
      const b = base();
      ({ tx, ty } = clampPan({ scale, tx, ty, baseW: b.w, baseH: b.h, viewW: v.w, viewH: v.h }));
      img.style.transition = animate ? "transform 0.2s ease" : "none";
      img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      root.classList.toggle("is-zoomed", scale > 1.01);
    };
    const zoomTo = (next, px, py, animate = true) => {
      const z = zoomAround({ scale, tx, ty, nextScale: next, px, py });
      scale = z.scale;
      tx = z.tx;
      ty = z.ty;
      apply(animate);
    };

    const midpoint = () => {
      const pts = [...pointers.values()];
      const a = pts[0];
      const b = pts[1] || a;
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };

    const onDown = (e) => {
      if (e.target.closest("button")) return;
      root.setPointerCapture?.(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        gesture = { kind: "pan", moved: false, sx: e.clientX, sy: e.clientY, tx, ty, target: e.target };
      } else if (pointers.size === 2) {
        const m = midpoint();
        gesture = { kind: "pinch", moved: true, d: m.d || 1, scale, tx, ty, mid: centreOf(m.x, m.y) };
        suppressTap = true;
      }
    };
    const onMove = (e) => {
      if (!pointers.has(e.pointerId) || !gesture) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture.kind === "pinch" && pointers.size >= 2) {
        const m = midpoint();
        const next = clampScale(gesture.scale * (m.d / gesture.d));
        const c = centreOf(m.x, m.y);
        const k = next / gesture.scale;
        scale = next;
        // keep the image point that was under the starting midpoint under the current midpoint
        tx = c.x - (gesture.mid.x - gesture.tx) * k;
        ty = c.y - (gesture.mid.y - gesture.ty) * k;
        apply();
      } else if (gesture.kind === "pan" && pointers.size === 1) {
        const dx = e.clientX - gesture.sx;
        const dy = e.clientY - gesture.sy;
        if (Math.hypot(dx, dy) > 8) gesture.moved = true;
        if (scale > 1.01) {
          tx = gesture.tx + dx;
          ty = gesture.ty + dy;
          apply();
        }
      }
    };
    const onUp = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      const g = gesture;
      if (pointers.size === 1 && g?.kind === "pinch") {
        const [p] = [...pointers.values()];
        gesture = { kind: "pan", moved: true, sx: p.x, sy: p.y, tx, ty, target: null };
        return;
      }
      if (pointers.size > 0) return;
      gesture = null;
      if (!g) return;
      if (g.kind === "pinch" || g.moved) {
        suppressTap = true;
        if (scale < 1.02) {
          scale = 1;
          tx = 0;
          ty = 0;
        }
        apply(true);
        window.setTimeout(() => (suppressTap = false), 350);
        return;
      }
      // a tap
      const now = Date.now();
      const dbl = now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
      if (dbl) {
        lastTap = { t: 0, x: 0, y: 0 };
        suppressTap = true;
        const c = centreOf(e.clientX, e.clientY);
        if (scale > 1.01) {
          scale = 1;
          tx = 0;
          ty = 0;
          apply(true);
        } else {
          zoomTo(VIEWER_ZOOM.doubleTap, c.x, c.y, true);
        }
        window.setTimeout(() => (suppressTap = false), 350);
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      // single tap on the backdrop (not the picture) closes, unless zoomed
      if (e.target === root && scale <= 1.01) {
        window.setTimeout(() => {
          if (viewer === root && Date.now() - lastTap.t >= 300 && scale <= 1.01) closeViewer();
        }, 310);
      }
    };
    const onCancel = (e) => {
      pointers.delete(e.pointerId);
      if (!pointers.size) gesture = null;
    };
    const blockGesture = (e) => e.preventDefault();
    root.addEventListener("pointerdown", onDown);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerup", onUp);
    root.addEventListener("pointercancel", onCancel);
    root.addEventListener("gesturestart", blockGesture);
    root.addEventListener("dblclick", (e) => e.preventDefault());
    img.addEventListener("load", () => apply());
    viewer.cleanup = () => {};
    document.body.appendChild(viewer);
    apply();
  }
  window.addEventListener("hashchange", closeViewer);

  /* ------------------------------------------------------------------ files -> payloads */
  async function payloadsFromFiles(files) {
    const picked = [...files].slice(0, MAX_PICK);
    if (files.length > MAX_PICK) toast(`一次最多傳 ${MAX_PICK} 個，先傳前 ${MAX_PICK} 個。`, 2600);
    const out = [];
    for (const file of picked) {
      const kind = kindOfFile(file);
      try {
        if (kind === "image") {
          if (file.size > MAX_RAW_PHOTO) throw new Error("這張照片太大了，請換一張。");
          const prepared = await preparePhoto(file);
          const problem = uploadProblem("image", prepared.blob.size);
          if (problem) throw new Error(problem);
          out.push({ kind: "image", blob: prepared.blob, mime: prepared.mime, w: prepared.w, h: prepared.h });
        } else if (kind === "video") {
          const label = picked.length > 1 ? `第 ${picked.indexOf(file) + 1} / ${picked.length} 個` : "";
          const prepared = await compressWithDialog(file, label);
          const problem = uploadProblem("video", prepared.blob.size);
          if (problem) throw new Error(problem);
          out.push({ kind: "video", blob: prepared.blob, mime: prepared.mime, dur: prepared.dur, w: prepared.w, h: prepared.h });
        } else {
          throw new Error(uploadProblem(null, file.size));
        }
      } catch (err) {
        if (err?.code === "cancelled") toast("已取消", 1400);
        else toast(err?.message || "這個檔案傳不了", 3600);
      }
    }
    return out;
  }

  /** 壓縮中 xx% with a cancel button, while a video is squeezed on the phone. */
  async function compressWithDialog(file, label) {
    const controller = new AbortController();
    modalRoot.innerHTML = `
      <div class="backdrop"></div>
      <div class="dialog compress-dialog" role="dialog" aria-modal="true" aria-label="壓縮影片" data-compress-dialog>
        <h3>壓縮影片中${label ? `（${escapeHtml(label)}）` : ""}</h3>
        <p class="faint">先在手機上壓小再傳，兩分鐘的影片大約 18MB。請停在這個畫面。</p>
        <div class="compress-bar"><div class="compress-fill" data-compress-fill></div></div>
        <p class="compress-pct" data-compress-pct>壓縮中 0%</p>
        <button type="button" class="btn btn-ghost btn-block" data-compress-cancel>取消</button>
      </div>`;
    const fill = modalRoot.querySelector("[data-compress-fill]");
    const pct = modalRoot.querySelector("[data-compress-pct]");
    const cancelBtn = modalRoot.querySelector("[data-compress-cancel]");
    cancelBtn.addEventListener("click", () => {
      controller.abort();
      cancelBtn.disabled = true;
      cancelBtn.textContent = "取消中…";
    });
    const paint = (ratio) => {
      const n = Math.max(0, Math.min(100, Math.round(ratio * 100)));
      if (fill) fill.style.width = `${n}%`;
      if (pct) pct.textContent = n >= 100 ? "整理檔案…" : `壓縮中 ${n}%`;
    };
    try {
      return await prepareVideo(file, { onProgress: paint, signal: controller.signal });
    } finally {
      closeModal();
    }
  }

  /* ------------------------------------------------------------------ location (one tap, one reading) */
  function readPositionOnce() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation?.getCurrentPosition) {
        reject(Object.assign(new Error("unavailable"), { code: 2 }));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
  }

  let locating = false;
  async function sendLocationFlow(onLocation) {
    if (locating) return;
    const identity = getIdentity();
    if (isConsentPlayer(identity)) {
      const saved = readLocalChoice(identity);
      if (saved?.choice !== "allow") {
        // She has not said yes in the app (or said no): ask again instead of reading her position.
        await consent.maybePrompt({ force: true });
        return;
      }
    }
    locating = true;
    toast("定位中…", 15000);
    try {
      const pos = await readPositionOnce();
      const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy), at: Date.now() };
      await onLocation(loc);
      toast("位置已傳送", 1800);
    } catch (err) {
      toast(explainGeoError(err?.code), 4600);
    } finally {
      locating = false;
    }
  }

  /* ------------------------------------------------------------------ compose controls */
  function openPlusSheet({ onPickMedia, onLocation }) {
    modalRoot.innerHTML = `
      <div class="backdrop" data-close></div>
      <div class="sheet chat-plus-sheet" role="dialog" aria-modal="true" aria-label="傳送">
        <div class="sheet-handle"></div>
        <button type="button" class="plus-row" data-plus-media><span class="plus-ico">${IMAGE_ICON}</span><span>媒體</span></button>
        <button type="button" class="plus-row" data-plus-location><span class="plus-ico">${PIN_ICON}</span><span>位置</span></button>
      </div>`;
    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
    modalRoot.querySelector("[data-plus-media]").addEventListener("click", () => {
      closeModal();
      onPickMedia();
    });
    modalRoot.querySelector("[data-plus-location]").addEventListener("click", () => {
      closeModal();
      sendLocationFlow(onLocation);
    });
  }

  /**
   * Hook the + / camera / mic buttons of the compose bar.
   * onMedia(payload) and onLocation(loc) are called with things ready to send.
   */
  function bindCompose(form, { onMedia, onLocation }) {
    const plus = form.querySelector("[data-chat-plus]");
    const cameraBtn = form.querySelector("[data-chat-camera]");
    const cameraInput = form.querySelector("[data-chat-camera-input]");
    const albumInput = form.querySelector("[data-chat-album-input]");
    const mic = form.querySelector("[data-chat-mic]");
    const recBar = form.querySelector("[data-chat-rec]");

    const sendFiles = async (input) => {
      const files = [...(input.files || [])];
      input.value = "";
      if (!files.length) return;
      toast("處理中…", 1500);
      for (const payload of await payloadsFromFiles(files)) await onMedia(payload);
    };
    cameraInput.addEventListener("change", () => sendFiles(cameraInput));
    albumInput.addEventListener("change", () => sendFiles(albumInput));
    cameraBtn.addEventListener("click", () => cameraInput.click());
    plus.addEventListener("click", () => openPlusSheet({ onPickMedia: () => albumInput.click(), onLocation }));

    /* hold to talk */
    let rec = null; // the recording in progress
    let holding = false;
    const setRecUi = (seconds, cancelling) => {
      recBar.hidden = false;
      recBar.classList.toggle("is-cancel", cancelling);
      recBar.querySelector("[data-rec-time]").textContent = formatDuration(seconds * 1000);
      recBar.querySelector("[data-rec-hint]").textContent = cancelling ? "放開就取消" : "往左滑取消，放開送出";
    };
    const hideRecUi = () => {
      recBar.hidden = true;
      mic.classList.remove("is-recording");
    };

    function endRecording({ send }) {
      const r = rec;
      if (!r || r.ended) return;
      r.ended = true;
      r.send = send;
      window.clearInterval(r.timer);
      window.clearTimeout(r.limit);
      hideRecUi();
      try {
        if (r.recorder.state !== "inactive") r.recorder.stop();
        else r.finalize();
      } catch {
        r.finalize();
      }
    }

    async function beginRecording(event) {
      if (rec || holding) return;
      if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) {
        toast("這個瀏覽器不能錄音。", 2600);
        return;
      }
      holding = true;
      const startX = event.clientX;
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        holding = false;
        toast("沒有麥克風權限。請到 iPhone 設定開啟這個 App（或 Safari）的麥克風。", 4200);
        return;
      }
      if (!holding) {
        // Let go while the permission question was up: the mic is now allowed; hold again to talk.
        stream.getTracks().forEach((t) => t.stop());
        toast("麥克風已經可以用了，按住說話、放開就送出。", 2600);
        return;
      }
      const mimeType = pickRecorderMime((type) => MediaRecorder.isTypeSupported(type));
      let recorder;
      try {
        recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        holding = false;
        toast("這個瀏覽器不能錄音。", 2600);
        return;
      }
      const chunks = [];
      const startedAt = Date.now();
      const state = { recorder, stream, startX, cancelling: false, ended: false, send: false };
      state.finalize = async () => {
        stream.getTracks().forEach((t) => t.stop());
        rec = null;
        holding = false;
        const dur = Date.now() - startedAt;
        if (!state.send) return;
        if (dur < VOICE_MIN_MS) {
          toast("說話時間太短了，按住久一點。", 2200);
          return;
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/mp4" });
        const problem = uploadProblem("audio", blob.size);
        if (problem) {
          toast(problem, 3200);
          return;
        }
        await onMedia({ kind: "audio", blob, mime: baseMime(blob.type) || "audio/mp4", dur });
      };
      recorder.addEventListener("dataavailable", (e) => e.data?.size && chunks.push(e.data));
      recorder.addEventListener("stop", () => state.finalize());
      rec = state;
      mic.classList.add("is-recording");
      haptic(10);
      recorder.start();
      setRecUi(0, false);
      state.timer = window.setInterval(() => setRecUi((Date.now() - startedAt) / 1000, state.cancelling), 200);
      state.limit = window.setTimeout(() => {
        toast("錄音最長 2 分鐘，已自動送出。", 2400);
        endRecording({ send: true });
      }, VOICE_MAX_MS);
      if (!holding) endRecording({ send: false });
    }

    mic.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      try {
        mic.setPointerCapture(event.pointerId);
      } catch {
        // not supported
      }
      beginRecording(event);
    });
    mic.addEventListener("pointermove", (event) => {
      if (!rec) return;
      rec.cancelling = event.clientX < rec.startX - 70 || event.clientY < (mic.getBoundingClientRect().top - 90);
      setRecUi(0, rec.cancelling);
    });
    const release = (cancelled) => {
      holding = false;
      if (rec) endRecording({ send: !(cancelled || rec.cancelling) });
    };
    mic.addEventListener("pointerup", () => release(false));
    mic.addEventListener("pointercancel", () => release(true));
    mic.addEventListener("contextmenu", (event) => event.preventDefault());

    return () => {
      if (rec) endRecording({ send: false });
    };
  }

  return { mediaBubble, hydrate, bindCompose, remember, payloadOf, settle, clear, blobUrl };
}
