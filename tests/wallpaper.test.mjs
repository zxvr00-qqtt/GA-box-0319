// Pure helpers for the per-person App and chat backgrounds (v38).
import { readFileSync } from "node:fs";
import {
  clampOverlay, clampBlur, clampScale, clampFocal, WALLPAPER_DEFAULTS, WALLPAPER_SCALE_MIN, WALLPAPER_SCALE_MAX,
  wallpaperCacheUrl, wallpaperApiPath, wallpaperKind, isChatWallpaperRoute, WALLPAPER_LIMIT,
  coverScale, containScale, minUserScale, wallpaperLayout,
} from "../js/wallpaper.js";
import { PHOTO_MAX_EDGE } from "../js/media.js";
import { WALLPAPER_LIMIT as SERVER_LIMIT, wallpaperKey, wallpaperPath, clampScale as serverClampScale, clampFocal as serverClampFocal } from "../worker/wallpaper.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };
const almost = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

assert(WALLPAPER_DEFAULTS.overlay === 40 && WALLPAPER_DEFAULTS.blur === 0, "default dim is 40%");
assert(WALLPAPER_DEFAULTS.scale === 1 && WALLPAPER_DEFAULTS.fx === 0.5 && WALLPAPER_DEFAULTS.fy === 0.5, "default crop is cover/center");
assert(clampOverlay(-10) === 0 && clampOverlay(40) === 40 && clampOverlay(81) === 80, "overlay clamp");
assert(clampBlur(13) === 12 && clampBlur(-1) === 0, "blur clamp");
assert(clampScale(undefined) === 1 && clampScale("nope") === 1 && clampScale(0) === WALLPAPER_SCALE_MIN && clampScale(9) === WALLPAPER_SCALE_MAX, "scale clamp defaults and bounds");
assert(clampScale(0.26) === 0.26 && clampFocal(0.33) === 0.33, "crop values keep four decimals");
assert(clampFocal(undefined) === 0.5 && clampFocal(-3) === -2 && clampFocal(8) === 3, "focal clamp");
assert(serverClampScale(0.4) === clampScale(0.4) && serverClampFocal(1.2) === clampFocal(1.2), "client and worker clamps match");
assert(wallpaperKind("chat") === "chat" && wallpaperKind("app") === "app" && wallpaperKind("nope") === "app", "kind normalizes");
assert(isChatWallpaperRoute("chat") && isChatWallpaperRoute("chatConvo") && !isChatWallpaperRoute("home") && !isChatWallpaperRoute("duel"), "chat routes only");
assert(wallpaperCacheUrl("greace") === "/__wallpaper/greace" && wallpaperCacheUrl("greace", "chat") === "/__wallpaper-chat/greace", "cache urls are per person and kind");
assert(wallpaperApiPath("app", true) === "/wallpaper/meta" && wallpaperApiPath("chat") === "/wallpaper-chat", "api paths");
assert(wallpaperKey("greace") === "wallpaper/greace" && wallpaperKey("greace", "chat") === "wallpaper-chat/greace", "r2 keys");
assert(wallpaperPath("/wallpaper-chat/meta").kind === "chat" && wallpaperPath("/wallpaper-chat/meta").meta, "worker path parser");
assert(WALLPAPER_LIMIT === SERVER_LIMIT && PHOTO_MAX_EDGE === 1600, "caps unchanged");

// 390×844 phone, 1600×900 landscape photo
const view = { viewW: 390, viewH: 844 };
const img = { imgW: 1600, imgH: 900 };
const cover = coverScale(390, 844, 1600, 900);
const contain = containScale(390, 844, 1600, 900);
assert(almost(cover, 844 / 900) && almost(contain, 390 / 1600), "cover fills height, contain fills width");
assert(almost(minUserScale(390, 844, 1600, 900), contain / cover), "min scale is contain/cover");

const filled = wallpaperLayout({ ...view, ...img, scale: 1, fx: 0.5, fy: 0.5 });
assert(almost(filled.scale, 1) && almost(filled.height, 844) && filled.width > 390, "cover fills the short side and crops the long one");
assert(almost(filled.top, 0) && filled.left < 0, "cover is vertically flush and horizontally cropped");

const fit = wallpaperLayout({ ...view, ...img, scale: 0.01, fx: 0.5, fy: 0.5 });
assert(almost(fit.scale, contain / cover) && almost(fit.width, 390) && fit.height < 844, "zooming out below cover shows the whole width");
assert(almost(fit.left, 0) && fit.top > 0, "a fitted landscape photo is letterboxed top and bottom");

const dragged = wallpaperLayout({ ...view, ...img, scale: fit.scale, fx: 0.2, fy: 0.8 });
assert(almost(dragged.width, 390), "drag keeps the fitted size");
assert(dragged.top >= -0.5 && dragged.top + dragged.height <= 844.5, "letterboxed photo stays fully visible vertically");
assert(almost(dragged.left, 0), "fitted width still spans the screen");

const zoomed = wallpaperLayout({ ...view, ...img, scale: 2, fx: 0.2, fy: 0.8 });
assert(zoomed.left <= 0.5 && zoomed.left + zoomed.width >= 389.5, "zoomed-in crop still covers horizontally");
assert(zoomed.top <= 0.5 && zoomed.top + zoomed.height >= 843.5, "zoomed-in crop still covers vertically");

const missing = wallpaperLayout({ ...view, ...img });
assert(almost(missing.scale, 1) && almost(missing.fx, 0.5) && almost(missing.fy, 0.5), "omitted crop defaults to cover/center");

const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
assert(sw.includes('"./js/wallpaper.js"'), "wallpaper.js is precached");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
assert(app.includes("createWallpaper") && app.includes('data-act="wallpaper"') && app.includes("currentRoute"), "home entry + route-aware sync");
const chat = readFileSync(new URL("../js/chat-ui.js", import.meta.url), "utf8");
assert(chat.includes("聊天背景") && chat.includes('openWallpaper?.("chat")'), "the chat bell sheet opens the chat wallpaper");
const ui = readFileSync(new URL("../js/wallpaper.js", import.meta.url), "utf8");
assert(ui.includes("App 背景") && ui.includes("聊天背景") && ui.includes("恢復聊天室為 App 背景"), "sheet has a segmented switch and a chat-only reset");
assert(ui.includes("調整位置／縮放") && ui.includes("wallpaper-adjust") && ui.includes("重置") && ui.includes("兩指縮放"), "adjust mode is in the sheet and the preview");
assert(!ui.includes("background-attachment: fixed") && !ui.includes("backgroundAttachment = \"fixed\""), "no fixed attachment");
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert(css.includes("wallpaper-tabs") && css.includes("body.is-login #wallpaper"), "tab styles and login hide remain");
assert(css.includes("#wallpaper-fill") && css.includes("#wallpaper-adjust") && css.includes("touch-action: none"), "fill layer and adjust stage");
assert(!css.includes("background-attachment: fixed") && !css.includes("background-attachment:fixed"), "css does not use fixed attachment");

if (failed) process.exit(1);
console.log("wallpaper tests passed");
