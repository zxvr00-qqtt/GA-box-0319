/**
 * Squeeze a video on the phone before it is uploaded (v35), the way Teams does: about 540p on the short
 * side, H.264 at ~1.1 Mbps plus AAC, MP4. Two minutes come to roughly 18 MB.
 *
 *  1. WebCodecs: the clip plays muted (a bit faster than real time) in a <video>, each frame is scaled onto a
 *     canvas and handed to a VideoEncoder; the AAC audio of the original is copied over untouched (read with
 *     the tiny MP4 reader below), and js/vendor/mp4-muxer.mjs writes the new MP4.
 *  2. Fallback: canvas.captureStream + MediaRecorder, real time (a 2 minute clip takes 2 minutes).
 *  3. If both fail: the original is sent when it is at most 25 MB (the Worker's limit), otherwise a friendly error.
 *
 * v47: MARISA's iPhone sat at 「壓縮中 0%」. The <video> used for compression was parked off-screen
 * (left: -9999px, opacity 0), and iOS does not load or play such videos; waiting for its metadata had no
 * timeout. Now the <video> stays inside the viewport (1px, nearly transparent), and every wait has a timeout.
 *
 * Small clips that are already about this size skip the re-encode.
 */
import { baseMime, readVideoInfo, MEDIA_LIMITS } from "./media.js";

export const VIDEO_TARGET = Object.freeze({
  shortSide: 540,
  videoBps: 1_100_000,
  audioBps: 80_000,
  fps: 30,
  maxMs: 120_000,
  // a clip at or under this total bitrate and size is left alone
  skipTotalBps: 1_500_000,
  // the longest we will read from the phone (2 minutes of 4K is a few hundred MB)
  maxRawBytes: 1_500_000_000,
  // an unprocessed original is only sent when it is small enough (the Worker accepts videos up to 25 MB)
  originalMaxBytes: MEDIA_LIMITS.video,
  playbackRate: 2, // starting speed; it slows down by itself when frames get skipped
  minPlaybackRate: 1,
});

/** v47 timeouts (ms): every wait in the compression has a limit, so the dialog can never sit still forever. */
export const VIDEO_TIMEOUTS = Object.freeze({
  metadata: 9000, // waiting for the hidden <video> to load its metadata
  play: 8000, // waiting for play() to start
  stall: 7000, // no new frame for this long = stalled (was 20 s)
  flush: 14000, // waiting for the encoder to finish its queue
  recorderStop: 6000, // waiting for MediaRecorder to hand over its data
});

/**
 * Resolve/reject with `promise`, but reject with `onTimeout()` after `ms`, or as cancelled when `signal` aborts.
 * `promise` may be undefined (e.g. play() returns nothing on very old browsers): then it resolves at once.
 */
export function withLimit(promise, ms, onTimeout, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      fn(v);
    };
    const onAbort = () => finish(reject, abortError());
    const timer = setTimeout(() => finish(reject, onTimeout()), ms);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener?.("abort", onAbort, { once: true });
    Promise.resolve(promise).then((v) => finish(resolve, v), (e) => finish(reject, e));
  });
}

export class VideoProblem extends Error {
  constructor(message, code = "problem") {
    super(message);
    this.code = code;
  }
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** Output size: short side scaled to 540 (never up), aspect kept, both sides even. */
export function targetSize(w, h, shortSide = VIDEO_TARGET.shortSide) {
  const short = Math.min(w, h);
  if (!(short > 0)) return { w: 0, h: 0 };
  const scale = short > shortSide ? shortSide / short : 1;
  return { w: even(w * scale), h: even(h * scale) };
}

/** { skip, w, h, bps } for a picked clip. `skip` means: send the original as it is. */
export function planVideo({ w, h, dur, size, mime }) {
  const out = targetSize(w, h);
  const bps = dur > 0 ? (size * 8) / (dur / 1000) : Infinity;
  const small = Math.min(w, h) > 0 && Math.min(w, h) <= VIDEO_TARGET.shortSide + 4;
  const playable = /^video\/(mp4|quicktime|x-m4v)$/.test(baseMime(mime));
  const skip = small && playable && bps <= VIDEO_TARGET.skipTotalBps && size <= MEDIA_LIMITS.video;
  return { skip, w: out.w, h: out.h, bps };
}

/* ------------------------------------------------------------------ a tiny MP4 reader (audio track only) */

const textOf = (u8, at) => String.fromCharCode(u8[at], u8[at + 1], u8[at + 2], u8[at + 3]);

/** Child boxes of u8[start, end): [{type, body: start, end}] */
function childBoxes(u8, start, end) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const out = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = dv.getUint32(pos);
    const type = textOf(u8, pos + 4);
    let header = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(pos + 8));
      header = 16;
    } else if (size === 0) size = end - pos;
    if (size < header || pos + size > end) break;
    out.push({ type, body: pos + header, end: pos + size });
    pos += size;
  }
  return out;
}
const findBox = (u8, parent, type) => childBoxes(u8, parent.body, parent.end).find((b) => b.type === type);

/** Read a descriptor header: { tag, len, at (start of body) } */
function descriptor(u8, pos) {
  const tag = u8[pos];
  let len = 0;
  let at = pos + 1;
  for (let i = 0; i < 4; i++) {
    const b = u8[at++];
    len = (len << 7) | (b & 0x7f);
    if (!(b & 0x80)) break;
  }
  return { tag, len, at };
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** AudioSpecificConfig -> { objectType, sampleRate, channels } or null */
export function parseAudioSpecificConfig(asc) {
  if (!asc || asc.length < 2) return null;
  let bit = 0;
  const read = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = (v << 1) | ((asc[bit >> 3] >> (7 - (bit & 7))) & 1);
      bit++;
    }
    return v;
  };
  let objectType = read(5);
  if (objectType === 31) objectType = 32 + read(6);
  let idx = read(4);
  let sampleRate = idx === 15 ? read(24) : AAC_RATES[idx];
  const channels = read(4);
  if (!sampleRate || !channels) return null;
  return { objectType, sampleRate, channels };
}

/**
 * Find the audio samples of an MP4/MOV so they can be copied into the new file without re-encoding.
 * `source` = { size, read(start, length) -> Promise<Uint8Array> } (see blobSource).
 * Returns { track: null } when the file has no audio, { track: {...} } for AAC-LC audio,
 * and null when the file cannot be read this way (not MP4, other audio codec, ...).
 */
export async function readMp4Audio(source) {
  try {
    // 1. top-level scan for moov
    let moov = null;
    let pos = 0;
    while (pos + 8 <= source.size) {
      const head = await source.read(pos, 16);
      const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
      let size = dv.getUint32(0);
      const type = textOf(head, 4);
      if (size === 1) size = Number(dv.getBigUint64(8));
      else if (size === 0) size = source.size - pos;
      if (size < 8) return null;
      if (type === "moov") {
        if (size > 64 * 1024 * 1024) return null;
        moov = await source.read(pos, size);
        break;
      }
      pos += size;
    }
    if (!moov) return null;
    const root = { body: 8, end: moov.length };
    if (textOf(moov, 4) !== "moov") return null;
    const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
    let found = null;
    for (const trak of childBoxes(moov, root.body, root.end).filter((b) => b.type === "trak")) {
      const mdia = findBox(moov, trak, "mdia");
      const hdlr = mdia && findBox(moov, mdia, "hdlr");
      if (!hdlr || textOf(moov, hdlr.body + 8) !== "soun") continue;
      if (found) return null; // several audio tracks: do not guess
      found = { mdia };
    }
    if (!found) return { track: null };
    const { mdia } = found;
    const mdhd = findBox(moov, mdia, "mdhd");
    const version = moov[mdhd.body];
    const timescale = version === 1 ? dv.getUint32(mdhd.body + 20) : dv.getUint32(mdhd.body + 12);
    if (!timescale) return null;
    const stbl = findBox(moov, findBox(moov, mdia, "minf"), "stbl");
    // codec config
    const stsd = findBox(moov, stbl, "stsd");
    const entry = childBoxes(moov, stsd.body + 8, stsd.end)[0];
    if (!entry || entry.type !== "mp4a") return null;
    const soundVersion = dv.getUint16(entry.body + 8);
    const afterFields = entry.body + 28 + (soundVersion === 1 ? 16 : soundVersion === 2 ? 36 : 0);
    const esds = childBoxes(moov, afterFields, entry.end).find((b) => b.type === "esds");
    if (!esds) return null;
    let p = esds.body + 4;
    let asc = null;
    const es = descriptor(moov, p);
    if (es.tag === 3) {
      const flags = moov[es.at + 2];
      p = es.at + 3;
      if (flags & 0x80) p += 2;
      if (flags & 0x40) p += 1 + moov[p];
      if (flags & 0x20) p += 2;
      const dc = descriptor(moov, p);
      if (dc.tag === 4 && moov[dc.at] === 0x40) {
        const ds = descriptor(moov, dc.at + 13);
        if (ds.tag === 5) asc = moov.slice(ds.at, ds.at + ds.len);
      }
    }
    const cfg = parseAudioSpecificConfig(asc);
    if (!cfg || cfg.objectType !== 2) return null;

    // 2. sample tables
    const stsz = findBox(moov, stbl, "stsz");
    const stsc = findBox(moov, stbl, "stsc");
    const stts = findBox(moov, stbl, "stts");
    const stco = findBox(moov, stbl, "stco");
    const co64 = findBox(moov, stbl, "co64");
    if (!stsz || !stsc || !stts || !(stco || co64)) return null;
    const fixed = dv.getUint32(stsz.body + 4);
    const count = dv.getUint32(stsz.body + 8);
    if (count === 0 || count > 2_000_000) return null;
    const sizes = new Uint32Array(count);
    for (let i = 0; i < count; i++) sizes[i] = fixed || dv.getUint32(stsz.body + 12 + i * 4);
    const stscN = dv.getUint32(stsc.body + 4);
    const runs = [];
    for (let i = 0; i < stscN; i++) runs.push({ first: dv.getUint32(stsc.body + 8 + i * 12), per: dv.getUint32(stsc.body + 12 + i * 12) });
    const chunkBox = stco || co64;
    const chunkN = dv.getUint32(chunkBox.body + 4);
    const chunkOffset = (i) => (stco ? dv.getUint32(chunkBox.body + 8 + i * 4) : Number(dv.getBigUint64(chunkBox.body + 8 + i * 8)));
    const sttsN = dv.getUint32(stts.body + 4);
    const deltas = new Uint32Array(count);
    let s = 0;
    for (let i = 0; i < sttsN && s < count; i++) {
      const n = dv.getUint32(stts.body + 8 + i * 8);
      const d = dv.getUint32(stts.body + 12 + i * 8);
      for (let k = 0; k < n && s < count; k++) deltas[s++] = d;
    }
    // 3. flatten to samples
    const samples = [];
    let sample = 0;
    let dts = 0;
    for (let c = 0; c < chunkN && sample < count; c++) {
      let per = 0;
      for (const r of runs) if (r.first <= c + 1) per = r.per;
      let offset = chunkOffset(c);
      for (let k = 0; k < per && sample < count; k++, sample++) {
        samples.push({ offset, size: sizes[sample], ts: Math.round((dts * 1e6) / timescale), dur: Math.round((deltas[sample] * 1e6) / timescale) });
        offset += sizes[sample];
        dts += deltas[sample];
      }
    }
    if (!samples.length) return null;
    return { track: { asc, sampleRate: cfg.sampleRate, channels: cfg.channels, samples } };
  } catch {
    return null;
  }
}

export function blobSource(blob) {
  return { size: blob.size, read: async (start, length) => new Uint8Array(await blob.slice(start, start + length).arrayBuffer()) };
}

/** Read every audio sample's bytes (one slice per run of neighbouring samples). */
export async function readAudioSamples(source, samples, signal) {
  const out = [];
  let i = 0;
  while (i < samples.length) {
    if (signal?.aborted) throw new VideoProblem("cancelled", "cancelled");
    let j = i;
    let end = samples[i].offset + samples[i].size;
    while (j + 1 < samples.length && samples[j + 1].offset === end && end - samples[i].offset < 4 * 1024 * 1024) {
      j++;
      end += samples[j].size;
    }
    const run = await source.read(samples[i].offset, end - samples[i].offset);
    let at = 0;
    for (let k = i; k <= j; k++) {
      out.push(run.subarray(at, at + samples[k].size));
      at += samples[k].size;
    }
    i = j + 1;
  }
  return out;
}

/* ------------------------------------------------------------------ browser helpers */

const abortError = () => new VideoProblem("cancelled", "cancelled");

export function webCodecsAvailable() {
  return typeof VideoEncoder === "function" && typeof VideoFrame === "function" && typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;
}

async function pickVideoConfig(w, h) {
  const candidates = ["avc1.4d0028", "avc1.640028", "avc1.42001f", "avc1.42e01f"];
  for (const codec of candidates) {
    const config = { codec, width: w, height: h, bitrate: VIDEO_TARGET.videoBps, framerate: VIDEO_TARGET.fps, latencyMode: "quality", bitrateMode: "variable", avc: { format: "avc" } };
    try {
      const res = await VideoEncoder.isConfigSupported(config);
      if (res?.supported) return res.config || config;
    } catch {
      // try the next profile
    }
  }
  return null;
}

/**
 * A <video> for reading a picked clip. v47: it stays inside the viewport, 1px and almost transparent.
 * Before, it sat at left: -9999px with opacity 0, and iOS Safari / the home-screen app may never load a
 * video that is off-screen or fully invisible, which left 「壓縮中 0%」 stuck forever.
 */
export const HIDDEN_VIDEO_STYLE =
  "position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1;";

function openVideo(file, signal) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("playsinline", "");
  video.setAttribute("muted", "");
  video.setAttribute("aria-hidden", "true");
  video.style.cssText = HIDDEN_VIDEO_STYLE;
  document.body.appendChild(video);
  let timer = null;
  let onAbort = null;
  const loaded = new Promise((resolve, reject) => {
    video.onloadedmetadata = () => resolve(video);
    video.onerror = () => reject(new VideoProblem("這支影片讀不出來。", "unreadable"));
    timer = setTimeout(() => reject(new VideoProblem("影片載入逾時", "load-timeout")), VIDEO_TIMEOUTS.metadata);
    onAbort = () => reject(abortError());
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
  const ready = loaded.finally(() => {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener?.("abort", onAbort);
  });
  video.src = url;
  try {
    video.load?.();
  } catch {
    // some browsers load by themselves
  }
  const close = () => {
    clearTimeout(timer);
    video.pause();
    video.removeAttribute("src");
    try {
      video.load?.();
    } catch {
      // ignore
    }
    video.remove();
    URL.revokeObjectURL(url);
  };
  // on timeout or error the element and its object URL go away right here (the caller's finally may never run)
  ready.catch(() => close());
  return { video, ready, close };
}

/** play() that cannot hang: rejects when the browser refuses, or when it has not started after a few seconds. */
function startPlayback(video) {
  let p;
  try {
    p = video.play();
  } catch (err) {
    return Promise.reject(err);
  }
  return withLimit(p, VIDEO_TIMEOUTS.play, () => new VideoProblem("video did not start", "stalled"));
}

/* ------------------------------------------------------------------ path 1: WebCodecs */

async function compressWithWebCodecs(file, { w, h, dur, onProgress, signal }) {
  if (!webCodecsAvailable()) throw new VideoProblem("no WebCodecs", "unsupported");
  const config = await pickVideoConfig(w, h);
  if (!config) throw new VideoProblem("no H.264 encoder", "unsupported");
  // audio first: when the original's sound can't be copied, this path is not the right one
  const source = blobSource(file);
  const parsed = await readMp4Audio(source);
  if (!parsed) throw new VideoProblem("audio can't be copied", "unsupported");
  const audio = parsed.track;
  const audioBytes = audio ? await readAudioSamples(source, audio.samples, signal) : null;
  const { Muxer, ArrayBufferTarget } = await import("./vendor/mp4-muxer.mjs");
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: w, height: h, frameRate: VIDEO_TARGET.fps },
    ...(audio ? { audio: { codec: "aac", numberOfChannels: audio.channels, sampleRate: audio.sampleRate } } : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "cross-track-offset",
  });

  const opened = openVideo(file, signal);
  let encoder = null;
  let failure = null;
  const stats = { frames: 0, rate: VIDEO_TARGET.playbackRate };
  try {
    const video = await opened.ready;
    if (signal?.aborted) throw abortError();
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { alpha: false });
    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (err) {
          failure = failure || err;
        }
      },
      error: (err) => {
        failure = failure || err;
      },
    });
    encoder.configure(config);

    await new Promise((resolve, reject) => {
      let nextT = -1; // the next slot on the 30 fps grid
      let prevT = -1;
      let seen = 0;
      let missed = 0;
      let rate = VIDEO_TARGET.playbackRate;
      let frames = 0;
      let lastKey = -1;
      let finished = false;
      let lastProgressAt = Date.now();
      const watchdog = setInterval(() => {
        if (Date.now() - lastProgressAt > VIDEO_TIMEOUTS.stall) done(new VideoProblem("video stalled", "stalled"));
      }, 2000);
      const done = (err) => {
        if (finished) return;
        finished = true;
        stats.frames = frames;
        stats.rate = rate;
        clearInterval(watchdog);
        signal?.removeEventListener("abort", onAbort);
        video.pause();
        err ? reject(err) : resolve();
      };
      const onAbort = () => done(abortError());
      signal?.addEventListener("abort", onAbort);
      encoder.ondequeue = () => {
        if (!finished && video.paused && !video.ended && encoder.encodeQueueSize <= 2) video.play().catch(() => {});
      };
      const onFrame = (_now, meta) => {
        if (finished) return;
        if (failure) return done(failure);
        const t = meta.mediaTime;
        lastProgressAt = Date.now();
        const step = 1 / VIDEO_TARGET.fps;
        // Frames the page could not keep up with show up as big jumps of the clip time: slow down a notch.
        if (prevT >= 0 && t - prevT > step * 1.6) missed++;
        prevT = t;
        if (++seen >= 30) {
          if (missed >= 3 && rate > VIDEO_TARGET.minPlaybackRate) {
            rate = Math.max(VIDEO_TARGET.minPlaybackRate, rate - 0.25);
            video.playbackRate = rate;
          }
          seen = 0;
          missed = 0;
        }
        if (nextT < 0 || t >= nextT - 0.008) {
          // keep an even ~30 fps grid: take the first frame at or after each slot, never burst to catch up
          nextT = nextT < 0 || nextT < t - step ? t + step : nextT + step;
          ctx.drawImage(video, 0, 0, w, h);
          const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / VIDEO_TARGET.fps) });
          const key = lastKey < 0 || t - lastKey >= 2;
          if (key) lastKey = t;
          encoder.encode(frame, { keyFrame: key });
          frame.close();
          frames++;
        }
        onProgress?.(Math.min(0.97, dur > 0 ? t / (dur / 1000) : 0));
        if (encoder.encodeQueueSize > 8) video.pause();
        video.requestVideoFrameCallback(onFrame);
      };
      video.onended = () => done(frames ? null : new VideoProblem("no frames", "stalled"));
      video.onerror = () => done(new VideoProblem("這支影片讀不出來。", "unreadable"));
      video.playbackRate = rate;
      video.requestVideoFrameCallback(onFrame);
      startPlayback(video).catch((err) => done(err));
    });
    await withLimit(
      encoder.flush(),
      VIDEO_TIMEOUTS.flush,
      () => new VideoProblem("encoder did not finish", "timeout"),
      signal
    );
    if (failure) throw failure;
    if (audio) {
      audio.samples.forEach((s, i) => {
        muxer.addAudioChunkRaw(
          audioBytes[i],
          "key",
          s.ts,
          s.dur,
          i === 0 ? { decoderConfig: { codec: "mp4a.40.2", numberOfChannels: audio.channels, sampleRate: audio.sampleRate, description: audio.asc } } : undefined
        );
      });
    }
    muxer.finalize();
    onProgress?.(1);
    return { blob: new Blob([target.buffer], { type: "video/mp4" }), path: "webcodecs", audio: audio ? "copied" : "none", frames: stats.frames, rate: stats.rate };
  } finally {
    try {
      encoder?.state !== "closed" && encoder?.close();
    } catch {
      // already closed
    }
    opened.close();
  }
}

/* ------------------------------------------------------------------ path 2: MediaRecorder (real time) */

export function pickVideoRecorderMime(isTypeSupported, ua = "") {
  const list = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1.4d0028,mp4a.40.2"];
  // Safari answers a bare "video/mp4" with H.264 + AAC; Chrome would answer with VP9 + Opus, which iPhones can't play.
  if (!/Chrome|Chromium|Edg|Firefox/.test(ua)) list.push("video/mp4");
  for (const type of list) {
    try {
      if (isTypeSupported?.(type)) return type;
    } catch {
      // next
    }
  }
  return "";
}

async function compressWithMediaRecorder(file, { w, h, dur, onProgress, signal }) {
  if (typeof MediaRecorder !== "function" || !HTMLCanvasElement.prototype.captureStream) throw new VideoProblem("no MediaRecorder", "unsupported");
  const mime = pickVideoRecorderMime((t) => MediaRecorder.isTypeSupported(t), navigator.userAgent || "");
  if (!mime) throw new VideoProblem("no mp4 recording", "unsupported");
  const opened = openVideo(file, signal);
  let audioCtx = null;
  try {
    const video = await opened.ready;
    video.muted = false;
    video.volume = 1;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { alpha: false });
    const stream = canvas.captureStream(VIDEO_TARGET.fps);
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      try {
        audioCtx = new AudioContextClass();
        const dest = audioCtx.createMediaStreamDestination();
        audioCtx.createMediaElementSource(video).connect(dest); // not connected to the speakers
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
        await audioCtx.resume?.();
      } catch {
        // no sound capture: the clip would be silent, which is worse than failing
        throw new VideoProblem("can't capture audio", "unsupported");
      }
    }
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: VIDEO_TARGET.videoBps, audioBitsPerSecond: VIDEO_TARGET.audioBps });
    const parts = [];
    recorder.ondataavailable = (e) => e.data?.size && parts.push(e.data);
    const stopped = new Promise((resolve, reject) => {
      recorder.onstop = resolve;
      recorder.onerror = (e) => reject(e.error || new VideoProblem("recorder failed", "unsupported"));
    });
    await new Promise((resolve, reject) => {
      let finished = false;
      let lastProgressAt = Date.now();
      const watchdog = setInterval(() => {
        if (Date.now() - lastProgressAt > VIDEO_TIMEOUTS.stall) done(new VideoProblem("video stalled", "stalled"));
      }, 2000);
      const done = (err) => {
        if (finished) return;
        finished = true;
        clearInterval(watchdog);
        signal?.removeEventListener("abort", onAbort);
        video.pause();
        err ? reject(err) : resolve();
      };
      const onAbort = () => done(abortError());
      signal?.addEventListener("abort", onAbort);
      const draw = () => {
        if (finished) return;
        lastProgressAt = Date.now();
        ctx.drawImage(video, 0, 0, w, h);
        onProgress?.(Math.min(0.97, dur > 0 ? video.currentTime / (dur / 1000) : 0));
        video.requestVideoFrameCallback ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
      };
      video.onended = () => done(null);
      video.onerror = () => done(new VideoProblem("這支影片讀不出來。", "unreadable"));
      video.playbackRate = 1;
      recorder.start(1000);
      draw();
      startPlayback(video).catch((err) => done(err));
    });
    if (recorder.state !== "inactive") recorder.stop();
    await withLimit(stopped, VIDEO_TIMEOUTS.recorderStop, () => new VideoProblem("recorder did not finish", "timeout"), signal);
    const blob = new Blob(parts, { type: baseMime(mime) });
    if (!blob.size) throw new VideoProblem("empty recording", "unsupported");
    onProgress?.(1);
    return { blob, path: "mediarecorder", audio: audioCtx ? "recorded" : "none" };
  } finally {
    try {
      await audioCtx?.close();
    } catch {
      // ignore
    }
    opened.close();
  }
}

/* ------------------------------------------------------------------ the entry point */

/**
 * Get a picked video ready for upload.
 * Resolves { blob, mime, dur, w, h, path, inBytes, ms } or throws VideoProblem (code "cancelled" when the user cancels).
 */
export async function prepareVideo(file, { onProgress, signal } = {}) {
  const t0 = Date.now();
  if (file.size > VIDEO_TARGET.maxRawBytes) throw new VideoProblem("這支影片太大了，請錄短一點（最長 2 分鐘）。");
  const mime = baseMime(file.type) || "video/mp4";
  const info = await readVideoInfo(file, 8000);
  if (signal?.aborted) throw abortError();
  if (info.dur > VIDEO_TARGET.maxMs + 500) throw new VideoProblem("錄影最長 2 分鐘，請剪短一點再傳。", "too-long");
  const plan = info.w && info.h ? planVideo({ ...info, size: file.size, mime }) : { skip: false, w: 0, h: 0 };
  const result = (blob, path, extra = {}) => ({
    blob,
    mime: baseMime(blob.type) || "video/mp4",
    dur: info.dur,
    w: path === "original" ? info.w : plan.w,
    h: path === "original" ? info.h : plan.h,
    path,
    inBytes: file.size,
    ms: Date.now() - t0,
    ...extra,
  });
  if (plan.skip) return result(file, "original", { mime });

  const canFallBack = file.size <= VIDEO_TARGET.originalMaxBytes;
  let lastError = null;
  if (info.w && info.h) {
    const opts = { w: plan.w, h: plan.h, dur: info.dur, onProgress, signal };
    for (const run of [compressWithWebCodecs, compressWithMediaRecorder]) {
      try {
        const out = await run(file, opts);
        if (out.blob.size > MEDIA_LIMITS.video) throw new VideoProblem("壓縮後還是太大，請錄短一點。", "too-big");
        if (canFallBack && out.blob.size >= file.size) return result(file, "original", { mime });
        return result(out.blob, out.path, { audio: out.audio, frames: out.frames, rate: out.rate });
      } catch (err) {
        if (err?.code === "cancelled" || signal?.aborted) throw abortError();
        if (err?.code === "too-big") throw err;
        lastError = err;
        // v47: if the clip cannot even be loaded, the second player would wait for the same thing again
        if (err?.code === "load-timeout" || err?.code === "unreadable") break;
      }
    }
  }
  if (canFallBack) return result(file, "original", { mime, error: String(lastError?.message || lastError || "") });
  const timedOut = ["load-timeout", "timeout", "stalled"].includes(lastError?.code);
  throw new VideoProblem(
    timedOut
      ? "影片壓縮逾時，而且原檔超過 25MB，請錄短一點或換一支（最長 2 分鐘）。"
      : "這支影片壓不起來，而且原檔超過 25MB，請錄短一點或換一支（最長 2 分鐘）。",
    "failed"
  );
}
