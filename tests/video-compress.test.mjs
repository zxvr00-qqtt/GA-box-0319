// The pure parts of on-phone video compression (v35): sizes, the skip rule, the MP4 audio reader, limits.
import { readFileSync } from "node:fs";
import { VIDEO_TARGET, VIDEO_TIMEOUTS, HIDDEN_VIDEO_STYLE, withLimit, targetSize, planVideo, readMp4Audio, readAudioSamples, blobSource, parseAudioSpecificConfig, pickVideoRecorderMime, VideoProblem } from "../js/video-compress.js";
import { MEDIA_LIMITS } from "../js/media.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// target: 540p on the short side, aspect and orientation kept, even numbers
assert(same(targetSize(1920, 1080), { w: 960, h: 540 }), "landscape 1080p -> 960x540");
assert(same(targetSize(1080, 1920), { w: 540, h: 960 }), "portrait 1080p -> 540x960");
assert(same(targetSize(3840, 2160), { w: 960, h: 540 }), "4K -> 960x540");
assert(same(targetSize(480, 640), { w: 480, h: 640 }), "never scales up");
assert(same(targetSize(1000, 750), { w: 720, h: 540 }), "4:3 keeps its ratio");
assert(targetSize(1082, 1923).w % 2 === 0 && targetSize(1082, 1923).h % 2 === 0, "odd sources give even sizes");
assert(VIDEO_TARGET.maxMs === 120000 && VIDEO_TARGET.videoBps === 1_100_000 && VIDEO_TARGET.shortSide === 540, "targets match the Teams reference");
// 2 minutes at the target fits the 25MB cap, with room for audio up to 128 kbps
assert(((VIDEO_TARGET.videoBps + 128_000) * 120) / 8 < MEDIA_LIMITS.video, "2 min of video + audio is under the cap");
assert(VIDEO_TARGET.originalMaxBytes === 25 * 1024 * 1024, "v47: originals are sent when 25MB or less (the Worker limit)");

// skip rule
assert(planVideo({ w: 540, h: 960, dur: 30000, size: 4_700_000, mime: "video/mp4" }).skip, "the Teams clip itself is left alone");
assert(!planVideo({ w: 1080, h: 1920, dur: 30000, size: 4_700_000, mime: "video/mp4" }).skip, "1080p is always re-encoded");
assert(!planVideo({ w: 540, h: 960, dur: 30000, size: 20_000_000, mime: "video/mp4" }).skip, "540p at a high bitrate is re-encoded");
assert(!planVideo({ w: 480, h: 640, dur: 5000, size: 300_000, mime: "video/webm" }).skip, "only mp4/mov is skipped");
assert(planVideo({ w: 1920, h: 1080, dur: 60000, size: 1 }).w === 960, "plan carries the target size");

// MP4 audio reader on a real (tiny) file
const withAudio = readFileSync(new URL("./fixtures/tiny-aac.mp4", import.meta.url));
const noAudio = readFileSync(new URL("./fixtures/tiny-silent.mp4", import.meta.url));
const src = blobSource(new Blob([withAudio]));
const parsed = await readMp4Audio(src);
assert(parsed?.track, "finds the AAC track");
assert(parsed.track.sampleRate === 44100 && parsed.track.channels === 2, "sample rate and channels come from the AAC config");
assert(parsed.track.samples.length === 45, "all 45 AAC frames are listed");
assert(parsed.track.samples[0].ts === 0 && parsed.track.samples[1].ts > 0, "timestamps start at 0 and grow");
const lastTs = parsed.track.samples.at(-1).ts;
assert(lastTs > 900000 && lastTs < 1100000, "the last frame is about 1 s in");
assert(parsed.track.asc[0] >> 3 === 2, "AAC-LC config bytes are returned");
const bytes = await readAudioSamples(src, parsed.track.samples);
assert(bytes.length === 45 && bytes.every((b, i) => b.length === parsed.track.samples[i].size && b.length > 0), "every frame's bytes are read back");
assert((await readMp4Audio(blobSource(new Blob([noAudio])))).track === null, "a clip without sound says so (video only)");
assert((await readMp4Audio(blobSource(new Blob([Buffer.from("not an mp4 at all, just text")])))) === null, "garbage is not guessed at");
assert(same(parseAudioSpecificConfig(new Uint8Array([0x12, 0x10])), { objectType: 2, sampleRate: 44100, channels: 2 }), "ASC 44.1k stereo");
assert(parseAudioSpecificConfig(new Uint8Array([])) === null, "empty ASC");

// MediaRecorder fallback only accepts H.264 mp4 (Chrome's bare video/mp4 is VP9)
assert(pickVideoRecorderMime((t) => t === "video/mp4", "Mozilla/5.0 (iPhone) Safari") === "video/mp4", "Safari may use bare mp4");
assert(pickVideoRecorderMime((t) => t === "video/mp4", "Mozilla/5.0 Chrome/150 Safari") === "", "Chrome may not");
assert(pickVideoRecorderMime((t) => t.startsWith("video/mp4;codecs=avc1.42E01E"), "Chrome") !== "", "an explicit H.264 type is fine");
assert(new VideoProblem("x", "cancelled").code === "cancelled", "VideoProblem carries a code");

// wiring
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
for (const f of ["video-compress.js", "vendor/mp4-muxer.mjs"]) assert(sw.includes(`"./js/${f}"`), `${f} precached`);
const ui = readFileSync(new URL("../js/chat-media-ui.js", import.meta.url), "utf8");
assert(/prepareVideo/.test(ui) && /壓縮中/.test(ui) && /data-compress-cancel/.test(ui), "chat UI compresses videos with a progress dialog and cancel");

// ---- v47: nothing may sit at 「壓縮中 0%」 forever
const vc = readFileSync(new URL("../js/video-compress.js", import.meta.url), "utf8");
const mediaSrc = readFileSync(new URL("../js/media.js", import.meta.url), "utf8");
const styleLines = (src) => src.split("\n").filter((l) => /cssText\s*=/.test(l)).join("\n");
assert(!/-9999px/.test(styleLines(vc) + styleLines(mediaSrc) + HIDDEN_VIDEO_STYLE), "the hidden <video> is no longer parked off-screen");
assert(/video\.style\.cssText = HIDDEN_VIDEO_STYLE/.test(vc), "the compression <video> uses the in-viewport style");
assert(/right:0;bottom:0;width:1px;height:1px;opacity:0\.01/.test(HIDDEN_VIDEO_STYLE), "the hidden <video> stays inside the viewport, almost transparent");
assert(!/opacity:0;/.test(HIDDEN_VIDEO_STYLE), "the hidden <video> is not fully invisible");
assert(VIDEO_TIMEOUTS.metadata >= 8000 && VIDEO_TIMEOUTS.metadata <= 10000, "metadata wait times out after ~8-10 s");
assert(VIDEO_TIMEOUTS.flush >= 12000 && VIDEO_TIMEOUTS.flush <= 15000, "encoder flush times out after ~12-15 s");
assert(VIDEO_TIMEOUTS.stall >= 6000 && VIDEO_TIMEOUTS.stall <= 8000, "no-frame watchdog gives up after ~7 s");
assert((vc.match(/Date\.now\(\) - lastProgressAt > VIDEO_TIMEOUTS\.stall/g) || []).length === 2, "both compression paths use the shorter stall watchdog");
assert(!/lastProgressAt > 20000/.test(vc), "the old 20 s watchdog is gone");
assert(/VIDEO_TIMEOUTS\.metadata/.test(vc) && /ready\.catch\(\(\) => close\(\)\)/.test(vc), "waiting for metadata has a timeout and cleans up the element");
assert(/withLimit\(\s*encoder\.flush\(\)/.test(vc), "encoder.flush() has a timeout");
assert((vc.match(/startPlayback\(video\)\.catch/g) || []).length === 2, "play() is guarded by a timeout in both paths");
assert(/appendChild\(video\)/.test(mediaSrc), "readVideoInfo puts its <video> on the page too");

// withLimit: resolves normally, times out, and honours cancel
assert((await withLimit(Promise.resolve(7), 1000, () => new Error("t"))) === 7, "withLimit passes a result through");
{
  const t0 = Date.now();
  let err = null;
  try {
    await withLimit(new Promise(() => {}), 60, () => new VideoProblem("影片載入逾時", "load-timeout"));
  } catch (e) {
    err = e;
  }
  assert(err?.code === "load-timeout" && Date.now() - t0 < 1000, "withLimit rejects a wait that never finishes (loadedmetadata hang)");
}
{
  let err = null;
  try {
    await withLimit(new Promise(() => {}), 60, () => new VideoProblem("encoder did not finish", "timeout"));
  } catch (e) {
    err = e;
  }
  assert(err?.code === "timeout", "withLimit rejects a flush that never finishes");
}
{
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  let err = null;
  try {
    await withLimit(new Promise(() => {}), 5000, () => new Error("t"), ac.signal);
  } catch (e) {
    err = e;
  }
  assert(err?.code === "cancelled", "cancel stops a pending wait right away");
}
assert(/err\?\.code === "load-timeout" \|\| err\?\.code === "unreadable"\) break/.test(vc), "a clip that cannot load does not wait again in the second path");
assert(/影片壓縮逾時，而且原檔超過 25MB/.test(vc), "a timed-out clip over 25MB gets a clear error");

// dialog survives background re-renders; cancel gives feedback
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
assert(/\[data-loc-allow\], \[data-compress-dialog\]/.test(app), "background render() keeps the compression dialog");
assert(/data-compress-dialog/.test(ui) && /取消中…/.test(ui), "the compression dialog is marked and cancel shows it is stopping");

// upload: progress + stall timeout through XMLHttpRequest
const api = readFileSync(new URL("../js/chat-api.js", import.meta.url), "utf8");
assert(/xhr\.upload\.onprogress/.test(api) && /stallMs/.test(api), "upload reports progress and gives up when stalled");
const chatUi = readFileSync(new URL("../js/chat-ui.js", import.meta.url), "utf8");
assert(/傳送中 \$\{/.test(chatUi) && /onProgress/.test(chatUi), "the pending bubble shows upload %");
{
  const { uploadMedia } = await import("../js/chat-api.js");
  const fake = (behaviour) => () => {
    const xhr = { upload: {}, status: 0, responseText: "", open() {}, setRequestHeader() {}, abort() { this.onabort?.(); }, send() { behaviour(this); } };
    return xhr;
  };
  const seen = [];
  const msg = await uploadMedia({
    token: "t", convo: "x", id: "m_123456", kind: "video", blob: new Blob(["abc"]), mime: "video/mp4",
    onProgress: (r) => seen.push(r),
    xhrFactory: fake((x) => {
      x.upload.onprogress({ lengthComputable: true, loaded: 1, total: 4 });
      x.upload.onprogress({ lengthComputable: true, loaded: 4, total: 4 });
      x.status = 201; x.responseText = JSON.stringify({ ok: true, message: { id: "m_123456" } });
      setTimeout(() => x.onload(), 0);
    }),
  });
  assert(msg?.id === "m_123456" && same(seen, [0.25, 1]), "XHR upload returns the saved message and reports progress");
  let err = null;
  try {
    await uploadMedia({ token: "t", convo: "x", id: "m_123456", kind: "video", blob: new Blob(["abc"]), mime: "video/mp4", stallMs: 40, xhrFactory: fake(() => {}) });
  } catch (e) {
    err = e;
  }
  assert(err?.offline && /卡住/.test(err.message), "an upload that stops moving fails with a clear message instead of hanging");
  err = null;
  try {
    await uploadMedia({
      token: "t", convo: "x", id: "m_123456", kind: "video", blob: new Blob(["abc"]), mime: "video/mp4",
      xhrFactory: fake((x) => { x.status = 413; x.responseText = JSON.stringify({ error: "影片太大了" }); setTimeout(() => x.onload(), 0); }),
    });
  } catch (e) {
    err = e;
  }
  assert(err?.status === 413 && err.message === "影片太大了", "a rejected upload reports the server's message");
}

if (failed) process.exit(1);
console.log("video compress tests passed");
