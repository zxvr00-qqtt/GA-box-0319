// v48: solid-colour chat background.
import { readFileSync } from "node:fs";
import { CHAT_COLOR_PRESETS, normalizeColor, isLightColor } from "../js/wallpaper.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };

assert(JSON.stringify(CHAT_COLOR_PRESETS.map((p) => [p.name, p.color])) === JSON.stringify([["天空藍", "#87CEEB"], ["淡紫色", "#C8B6E2"], ["深藍", "#1E3A8A"], ["黑色", "#000000"], ["白色", "#FFFFFF"]]), "five presets in order");
assert(normalizeColor("#abc") === "#AABBCC" && normalizeColor(" #1e3a8a ") === "#1E3A8A" && normalizeColor("nope") === "", "client colour normalisation");
assert(isLightColor("#FFFFFF") && isLightColor("#87CEEB") && isLightColor("#C8B6E2"), "white and the light presets count as light");
assert(!isLightColor("#1E3A8A") && !isLightColor("#000000"), "深藍 and 黑色 count as dark");

const ui = readFileSync(new URL("../js/wallpaper.js", import.meta.url), "utf8");
assert(/data-wallpaper-mode="color"/.test(ui) && /data-wallpaper-mode="photo"/.test(ui), "chat background settings offer 照片 and 純色");
assert(/CHAT_COLOR_PRESETS\.map/.test(ui) && /data-wallpaper-custom/.test(ui) && /type="color"/.test(ui), "swatches come from the preset list, followed by the custom picker");
assert(/wallpaper-chat\/color/.test(ui), "the colour is saved to Cloudflare");
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert(/\.wallpaper-swatch \{[^}]*inset 0 0 0 1px/.test(css), "swatches have a thin outline");
assert(/data-chat-color-light="1"/.test(css), "labels turn dark on light colours");

if (failed) process.exit(1);
console.log("chat colour tests passed");
