// Pure helpers for the per-person App and chat backgrounds (v37).
import { readFileSync } from "node:fs";
import {
  clampOverlay, clampBlur, WALLPAPER_DEFAULTS, wallpaperCacheUrl, wallpaperApiPath,
  wallpaperKind, isChatWallpaperRoute, WALLPAPER_LIMIT,
} from "../js/wallpaper.js";
import { PHOTO_MAX_EDGE } from "../js/media.js";
import { WALLPAPER_LIMIT as SERVER_LIMIT, wallpaperKey, wallpaperPath } from "../worker/wallpaper.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };

assert(WALLPAPER_DEFAULTS.overlay === 40 && WALLPAPER_DEFAULTS.blur === 0, "default dim is 40%");
assert(clampOverlay(-10) === 0 && clampOverlay(40) === 40 && clampOverlay(81) === 80, "overlay clamp");
assert(clampBlur(13) === 12 && clampBlur(-1) === 0, "blur clamp");
assert(wallpaperKind("chat") === "chat" && wallpaperKind("app") === "app" && wallpaperKind("nope") === "app", "kind normalizes");
assert(isChatWallpaperRoute("chat") && isChatWallpaperRoute("chatConvo") && !isChatWallpaperRoute("home") && !isChatWallpaperRoute("duel"), "chat routes only");
assert(wallpaperCacheUrl("greace") === "/__wallpaper/greace" && wallpaperCacheUrl("greace", "chat") === "/__wallpaper-chat/greace", "cache urls are per person and kind");
assert(wallpaperApiPath("app", true) === "/wallpaper/meta" && wallpaperApiPath("chat") === "/wallpaper-chat", "api paths");
assert(wallpaperKey("greace") === "wallpaper/greace" && wallpaperKey("greace", "chat") === "wallpaper-chat/greace", "r2 keys");
assert(wallpaperPath("/wallpaper-chat/meta").kind === "chat" && wallpaperPath("/wallpaper-chat/meta").meta, "worker path parser");
assert(WALLPAPER_LIMIT === SERVER_LIMIT && PHOTO_MAX_EDGE === 1600, "caps unchanged");

const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
assert(sw.includes('"./js/wallpaper.js"'), "wallpaper.js is precached");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
assert(app.includes("createWallpaper") && app.includes('data-act="wallpaper"') && app.includes("currentRoute"), "home entry + route-aware sync");
const chat = readFileSync(new URL("../js/chat-ui.js", import.meta.url), "utf8");
assert(chat.includes("聊天背景") && chat.includes('openWallpaper?.("chat")'), "the chat bell sheet opens the chat wallpaper");
const ui = readFileSync(new URL("../js/wallpaper.js", import.meta.url), "utf8");
assert(ui.includes("App 背景") && ui.includes("聊天背景") && ui.includes("恢復聊天室為 App 背景"), "sheet has a segmented switch and a chat-only reset");
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert(css.includes("wallpaper-tabs") && css.includes("body.is-login #wallpaper"), "tab styles and login hide remain");

if (failed) process.exit(1);
console.log("wallpaper tests passed");
