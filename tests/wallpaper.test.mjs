// Pure helpers for the per-person background image (v36).
import { readFileSync } from "node:fs";
import { clampOverlay, clampBlur, WALLPAPER_DEFAULTS, wallpaperCacheUrl, WALLPAPER_LIMIT } from "../js/wallpaper.js";
import { PHOTO_MAX_EDGE } from "../js/media.js";
import { WALLPAPER_LIMIT as SERVER_LIMIT, wallpaperKey } from "../worker/wallpaper.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };

assert(WALLPAPER_DEFAULTS.overlay === 40 && WALLPAPER_DEFAULTS.blur === 0, "default dim is 40%");
assert(clampOverlay(-10) === 0 && clampOverlay(40) === 40 && clampOverlay(81) === 80 && clampOverlay("no") === 40, "overlay clamp");
assert(clampBlur(-1) === 0 && clampBlur(12) === 12 && clampBlur(13) === 12, "blur clamp");
assert(wallpaperCacheUrl("greace") === "/__wallpaper/greace" && wallpaperCacheUrl("D") === "/__wallpaper/D", "cache urls are per person");
assert(wallpaperKey("greace") === "wallpaper/greace" && wallpaperKey("D") === "wallpaper/D", "r2 keys match");
assert(WALLPAPER_LIMIT === SERVER_LIMIT && WALLPAPER_LIMIT === 4 * 1024 * 1024, "client and server share the 4MB cap");
assert(PHOTO_MAX_EDGE === 1600, "photos (and wallpapers) shrink to 1600px");

const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
assert(sw.includes('"./js/wallpaper.js"'), "wallpaper.js is precached");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
assert(app.includes("createWallpaper") && app.includes('data-act="wallpaper"') && app.includes("wallpaper.sync"), "home has a 背景圖 entry and syncs on render");
const chat = readFileSync(new URL("../js/chat-ui.js", import.meta.url), "utf8");
assert(chat.includes("背景圖") && chat.includes("openWallpaper"), "the chat bell sheet has a 背景圖 row");
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert(css.includes("body.has-wallpaper") && css.includes("body.is-login #wallpaper") && css.includes("background-size: cover"), "css: cover, hidden on the login screen");
assert(!/background-attachment:\s*fixed/.test(css.split("每人自己的背景圖")[1] || ""), "no background-attachment:fixed (broken on iOS)");
const worker = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
assert(worker.includes("handleWallpaperRoutes"), "the Worker serves /wallpaper");

if (failed) process.exit(1);
console.log("wallpaper tests passed");
