/**
 * Photos, video, voice and location for the chat (v34).
 * Pure helpers first (tested in node), then the few browser-only pieces that shrink a photo
 * and read a video's length. Nothing here talks to the network.
 */
export const MEDIA_LIMITS = Object.freeze({ image: 8 * 1024 * 1024, video: 25 * 1024 * 1024, audio: 20 * 1024 * 1024 });
export const MEDIA_LABELS = Object.freeze({ image: "[照片]", video: "[影片]", audio: "[語音]", location: "[位置]" });
export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_QUALITY = 0.82;
export const VOICE_MAX_MS = 120 * 1000;
export const VOICE_MIN_MS = 600;

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|3gp)$/i;
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|heic|heif)$/i;

/** "audio/webm;codecs=opus" -> "audio/webm" */
export function baseMime(type) {
  return String(type || "").split(";")[0].trim().toLowerCase();
}

/** "image" | "video" | null for a picked file (iOS sometimes leaves `type` empty). */
export function kindOfFile(file) {
  const type = baseMime(file?.type);
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  const name = String(file?.name || "");
  if (VIDEO_EXT.test(name)) return "video";
  if (IMAGE_EXT.test(name)) return "image";
  return null;
}

/** Friendly Chinese error for a file that cannot be sent, or "" when it is fine. */
export function uploadProblem(kind, size) {
  if (!kind) return "只能傳照片、影片或語音。";
  if (!size) return "這個檔案是空的。";
  if (size > MEDIA_LIMITS[kind]) {
    if (kind === "image") return "這張照片太大了，請換一張。";
    if (kind === "video") return `影片壓縮後還有 ${formatBytes(size)}，超過 25MB，請錄短一點（最長 2 分鐘）。`;
    return `語音太大了（${formatBytes(size)}），最多 20MB，請錄短一點。`;
  }
  return "";
}

/** Scale (w, h) down so the longest edge is at most `max`; never scales up. */
export function fitWithin(w, h, max = PHOTO_MAX_EDGE) {
  const longest = Math.max(w, h);
  if (!(longest > 0)) return { w: 0, h: 0 };
  if (longest <= max) return { w: Math.round(w), h: Math.round(h) };
  const scale = max / longest;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** 7300 -> "0:07", 125000 -> "2:05" */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The first recording format this browser can make. iOS Safari makes audio/mp4; Chrome prefers webm. */
export function pickRecorderMime(isTypeSupported) {
  const candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  for (const type of candidates) {
    try {
      if (isTypeSupported?.(type)) return type;
    } catch {
      // keep looking
    }
  }
  return "";
}

/** A short, honest accuracy line. */
export function formatAccuracy(acc) {
  const n = Number(acc);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n >= 1000) return `精確度約 ±${(n / 1000).toFixed(1)} 公里`;
  return `精確度約 ±${Math.round(n)} 公尺`;
}

export function formatCoords(lat, lng) {
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

/** Links that open a map at the point. Apple Maps on Apple devices, Google Maps everywhere. */
export function mapLinks(lat, lng) {
  const ll = `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
  return {
    apple: `https://maps.apple.com/?ll=${ll}&q=${encodeURIComponent("位置")}`,
    google: `https://www.google.com/maps/search/?api=1&query=${ll}`,
  };
}

export function isAppleDevice(ua = "", platform = "") {
  return /iphone|ipad|ipod|macintosh/i.test(`${ua} ${platform}`);
}

/** Preferred map link for this device. */
export function primaryMapLink(lat, lng, apple) {
  const links = mapLinks(lat, lng);
  return apple ? links.apple : links.google;
}

/** One-line reading of a browser geolocation error. */
export function explainGeoError(code) {
  if (code === 1) return "沒有拿到位置權限。請到 iPhone 的「設定 → 隱私權與安全性 → 定位服務」，打開 Safari 網站（或這個 App）的定位。";
  if (code === 3) return "定位花太久了，請到空曠一點的地方再試一次。";
  return "現在抓不到位置，請稍後再試。";
}

/* ------------------------------------------------------------- browser-only helpers */

function decodeImage(file) {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file, { imageOrientation: "from-image" }).then((bmp) => ({
      source: bmp,
      w: bmp.width,
      h: bmp.height,
      done: () => bmp.close?.(),
    }));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ source: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("這張照片打不開。"));
    };
    img.src = url;
  });
}

/**
 * Re-encode a photo as JPEG with its longest edge at most 1600px. Drawing it on a canvas also
 * drops the EXIF block, so a camera photo's GPS tag never leaves the phone. A GIF is sent as is.
 */
export async function preparePhoto(file) {
  if (baseMime(file.type) === "image/gif") {
    return { blob: file, mime: "image/gif", w: 0, h: 0 };
  }
  let decoded;
  try {
    decoded = await decodeImage(file);
  } catch {
    throw new Error("這張照片打不開，請換一張（或改拍 JPEG）。");
  }
  try {
    const { w, h } = fitWithin(decoded.w, decoded.h);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(decoded.source, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_QUALITY));
    if (!blob) throw new Error("照片處理失敗。");
    return { blob, mime: "image/jpeg", w, h };
  } finally {
    decoded.done?.();
  }
}

/** Length and size of a picked video, best effort (a few seconds at most). */
export function readVideoInfo(file, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    // v47: keep it inside the viewport (1px, almost transparent). iOS may not load a <video> that is not on the page.
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    video.setAttribute("aria-hidden", "true");
    video.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1;";
    document.body?.appendChild(video);
    let finished = false;
    const finish = (info) => {
      if (finished) return;
      finished = true;
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load?.();
      video.remove();
      resolve(info);
    };
    const timer = setTimeout(() => finish({ dur: 0, w: 0, h: 0 }), timeoutMs);
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      finish({ dur: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0, w: video.videoWidth || 0, h: video.videoHeight || 0 });
    };
    video.onerror = () => {
      clearTimeout(timer);
      finish({ dur: 0, w: 0, h: 0 });
    };
    video.src = url;
    try {
      video.load?.();
    } catch {
      // loads by itself
    }
  });
}
