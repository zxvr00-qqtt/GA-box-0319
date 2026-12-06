// The pure parts of on-phone video compression (v35): sizes, the skip rule, the MP4 audio reader, limits.
import { readFileSync } from "node:fs";
import { VIDEO_TARGET, targetSize, planVideo, readMp4Audio, readAudioSamples, blobSource, parseAudioSpecificConfig, pickVideoRecorderMime, VideoProblem } from "../js/video-compress.js";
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
assert(VIDEO_TARGET.originalMaxBytes === 20 * 1024 * 1024, "originals are only sent when 20MB or less");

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

if (failed) process.exit(1);
console.log("video compress tests passed");
