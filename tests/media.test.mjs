// Pure helpers for chat photos / video / voice / location and the location-consent bookkeeping.
import { readFileSync } from "node:fs";
import {
  MEDIA_LIMITS, MEDIA_LABELS, baseMime, kindOfFile, uploadProblem, fitWithin, formatDuration, formatBytes,
  pickRecorderMime, formatAccuracy, formatCoords, mapLinks, isAppleDevice, primaryMapLink, explainGeoError,
} from "../js/media.js";
import {
  CONSENT_KEY, isConsentPlayer, readLocalChoice, saveLocalChoice, needsConsentPrompt, locationLogHtml,
} from "../js/location-consent.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };

assert(baseMime("Audio/MP4; codecs=mp4a") === "audio/mp4", "baseMime strips params");
assert(kindOfFile({ type: "image/heic", name: "a.heic" }) === "image", "image kind");
assert(kindOfFile({ type: "video/quicktime" }) === "video", "video kind");
assert(kindOfFile({ type: "", name: "IMG_1.MOV" }) === "video", "video by extension when iOS leaves type empty");
assert(kindOfFile({ type: "application/pdf", name: "a.pdf" }) === null, "pdf rejected");
assert(MEDIA_LIMITS.video === 25 * 1024 * 1024 && MEDIA_LIMITS.audio === 20 * 1024 * 1024, "limits: video 25MB, voice 20MB");
assert(uploadProblem("video", MEDIA_LIMITS.video + 1).includes("25MB") && uploadProblem("audio", MEDIA_LIMITS.audio + 1).includes("20MB"), "oversize clips are explained");
assert(uploadProblem("image", 1000) === "" && uploadProblem("image", 0) !== "" && uploadProblem(null, 5) !== "", "upload problems");
assert(JSON.stringify(fitWithin(4000, 3000)) === JSON.stringify({ w: 1600, h: 1200 }), "downscale to 1600");
assert(JSON.stringify(fitWithin(800, 600)) === JSON.stringify({ w: 800, h: 600 }), "never upscale");
assert(formatDuration(7300) === "0:07" && formatDuration(125000) === "2:05" && formatDuration(-5) === "0:00", "duration");
assert(formatBytes(2048) === "2 KB" && formatBytes(5 * 1024 * 1024) === "5.0 MB", "bytes");
assert(pickRecorderMime((t) => t === "audio/mp4") === "audio/mp4", "iOS gets mp4");
assert(pickRecorderMime((t) => t.startsWith("audio/webm")) === "audio/webm;codecs=opus", "Chrome gets webm");
assert(pickRecorderMime(() => false) === "", "no format");
assert(formatAccuracy(12.4) === "精確度約 ±12 公尺" && formatAccuracy(2500).includes("公里") && formatAccuracy(NaN) === "", "accuracy");
assert(formatCoords(25.0330001, 121.5654) === "25.03300, 121.56540", "coords");
const links = mapLinks(25.033, 121.5654);
assert(links.apple.startsWith("https://maps.apple.com/?ll=25.033000,121.565400") && links.google.includes("query=25.033000,121.565400"), "map links");
assert(isAppleDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)") && !isAppleDevice("Linux Android"), "apple detection");
assert(primaryMapLink(1, 2, true).includes("apple") && primaryMapLink(1, 2, false).includes("google"), "primary link");
assert(explainGeoError(1).includes("定位") && explainGeoError(3).includes("太久") && explainGeoError(2) !== "", "geo errors");
assert(MEDIA_LABELS.image === "[照片]" && MEDIA_LABELS.video === "[影片]" && MEDIA_LABELS.audio === "[語音]" && MEDIA_LABELS.location === "[位置]", "preview labels");

// consent bookkeeping
const store = new Map();
const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
assert(isConsentPlayer("greace") && isConsentPlayer("marisa") && !isConsentPlayer("owner") && !isConsentPlayer(null), "only players are asked");
assert(needsConsentPrompt("greace", storage) && !needsConsentPrompt("owner", storage), "asked once, never for D");
saveLocalChoice("greace", { choice: "allow", permission: "granted", at: 1700000000000, synced: false }, storage);
assert(readLocalChoice("greace", storage)?.choice === "allow", "choice persisted");
assert(!needsConsentPrompt("greace", storage) && needsConsentPrompt("marisa", storage), "prompt is per player");
assert([...store.keys()].every((k) => k.startsWith(CONSENT_KEY)), "namespaced storage key");
const html = locationLogHtml({
  players: { greace: { choice: "allow", permission: "granted", updatedAt: 1700000000000, device: "iPhone" }, marisa: null },
  log: [{ player: "greace", choice: "allow", permission: "granted", at: 1700000000000, device: "iPhone" }],
});
assert(html.includes("允許") && html.includes("GREACE"), "owner log shows the choice");
// never any continuous tracking in the client
for (const f of ["js/media.js", "js/chat-media-ui.js", "js/location-consent.js", "js/chat-ui.js", "js/app.js"]) {
  assert(!/watchPosition/.test(readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), `${f} has no watchPosition`);
}
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
for (const f of ["media.js", "chat-media-ui.js", "location-consent.js"]) assert(sw.includes(`"./js/${f}"`), `${f} precached`);

if (failed) process.exit(1);
console.log("media tests passed");
