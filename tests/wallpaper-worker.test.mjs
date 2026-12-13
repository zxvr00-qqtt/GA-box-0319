import { DatabaseSync } from "node:sqlite";
import worker, { signToken } from "../worker/index.js";
import { WALLPAPER_LIMIT, wallpaperKey, wallpaperPath, clampOverlay, clampBlur, clampScale, clampFocal, WALLPAPER_DEFAULTS } from "../worker/wallpaper.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE pin_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL)");
  const prepare = (sql) => {
    let params = [];
    const stmt = {
      bind: (...args) => ((params = args), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params) }),
      run: async () => (db.prepare(sql).run(...params), { success: true }),
    };
    return stmt;
  };
  return { prepare };
}

function fakeR2() {
  const objects = new Map();
  const wrap = (o, key) => {
    const etag = `"${o.customMetadata?.updatedAt || "0"}-${o.bytes.length}"`;
    return {
      body: new Response(o.bytes).body,
      size: o.bytes.length,
      httpMetadata: o.httpMetadata,
      customMetadata: { ...o.customMetadata },
      etag,
      httpEtag: etag,
    };
  };
  return {
    objects,
    put: async (key, body, opts) => {
      const chunks = [];
      if (body && typeof body.getReader === "function") {
        const reader = body.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
      } else if (body instanceof Uint8Array) {
        chunks.push(body);
      } else if (body) {
        chunks.push(Buffer.from(body));
      }
      const bytes = Buffer.concat(chunks);
      objects.set(key, { bytes, httpMetadata: opts?.httpMetadata, customMetadata: opts?.customMetadata || {} });
      return { size: bytes.length };
    },
    get: async (key) => (objects.has(key) ? wrap(objects.get(key), key) : null),
    head: async (key) => (objects.has(key) ? wrap(objects.get(key), key) : null),
    delete: async (key) => void objects.delete(key),
  };
}

const r2 = fakeR2();
const env = { DB: fakeD1(), MEDIA: r2, D_PIN: "4321", GREACE_PIN: "1111", MARISA_PIN: "2222",
  LISA_PIN: "3333", TOKEN_KEY: "unit-test-key" };
const tok = { D: await signToken(env, "D"), greace: await signToken(env, "greace"), marisa: await signToken(env, "marisa") };
const origin = "https://zxvr00-qqtt.github.io";
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 1, 2, 3, 4]);

async function call(method, path, { as, raw, body, headers = {} } = {}) {
  const h = { Origin: origin, ...headers };
  if (as) h.Authorization = `Bearer ${tok[as]}`;
  let payload;
  if (raw !== undefined) {
    payload = raw;
    if (h["Content-Length"] == null) h["Content-Length"] = String(raw.byteLength ?? raw.length ?? 0);
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h["Content-Type"] = h["Content-Type"] || "application/json";
  }
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers: h, body: payload }), env);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data, headers: res.headers, text };
}

assert(clampOverlay(-5) === 0 && clampOverlay(40) === 40 && clampOverlay(99) === 80 && clampOverlay("x") === 40, "overlay clamp");
assert(clampBlur(3) === 3 && clampBlur(99) === 12 && clampBlur(undefined) === 0, "blur clamp");
assert(clampScale(undefined) === 1 && clampScale(0) === 0.1 && clampScale(9) === 3 && clampFocal("x") === 0.5, "crop clamp");
assert(WALLPAPER_DEFAULTS.scale === 1 && WALLPAPER_DEFAULTS.fx === 0.5, "default crop is cover/center");
assert(wallpaperKey("greace") === "wallpaper/greace" && wallpaperKey("D") === "wallpaper/D", "r2 keys are per person");
assert(wallpaperKey("greace", "chat") === "wallpaper-chat/greace" && wallpaperKey("D", "chat") === "wallpaper-chat/D", "chat keys are separate");
assert(wallpaperPath("/wallpaper").kind === "app" && wallpaperPath("/wallpaper/meta").meta && wallpaperPath("/wallpaper-chat").kind === "chat" && wallpaperPath("/wallpaper-chat/meta").meta && wallpaperPath("/chat") === null, "path parser");

let r = await call("GET", "/wallpaper/meta");
assert(r.status === 401, "meta needs a login");
r = await call("GET", "/wallpaper/meta", { as: "greace" });
assert(r.status === 200 && r.data.has === false && r.data.overlay === WALLPAPER_DEFAULTS.overlay, "a new person has no wallpaper");

r = await call("PUT", "/wallpaper?overlay=50&blur=2&w=1600&h=900", { as: "greace", raw: jpeg, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 201 && r.data.wallpaper.has && r.data.wallpaper.overlay === 50 && r.data.wallpaper.blur === 2 && r.data.wallpaper.w === 1600, "GREACE uploads a wallpaper");
assert(r.data.wallpaper.scale === 1 && r.data.wallpaper.fx === 0.5 && r.data.wallpaper.fy === 0.5, "a PUT without crop defaults to cover/center");
assert(r2.objects.has("wallpaper/greace") && !r2.objects.has("wallpaper/D") && !r2.objects.has("wallpaper/marisa"), "only GREACE's object is stored");

r = await call("GET", "/wallpaper/meta", { as: "greace" });
assert(r.status === 200 && r.data.has && r.data.overlay === 50 && r.data.blur === 2 && r.data.size === jpeg.length, "meta returns her settings");
assert(r.data.scale === 1 && r.data.fx === 0.5 && r.data.fy === 0.5, "meta includes the default crop");

r = await call("GET", "/wallpaper", { as: "greace" });
assert(r.status === 200 && r.headers.get("Content-Type") === "image/jpeg" && r.headers.get("X-Wallpaper-Overlay") === "50", "GET returns the JPEG");
assert(r.headers.get("X-Wallpaper-Scale") === "1" && r.headers.get("X-Wallpaper-Fx") === "0.5", "GET also sends crop headers");
assert(r.headers.get("Cache-Control").includes("private"), "the image is private");
const etag = r.headers.get("ETag");
assert(etag, "an ETag is sent");
r = await call("GET", "/wallpaper", { as: "greace", headers: { "If-None-Match": etag } });
assert(r.status === 304, "If-None-Match returns 304");

r = await call("GET", "/wallpaper", { as: "D" });
assert(r.status === 404, "D cannot read GREACE's wallpaper");
r = await call("GET", "/wallpaper", { as: "marisa" });
assert(r.status === 404, "MARISA cannot read GREACE's wallpaper");
r = await call("DELETE", "/wallpaper", { as: "D" });
assert(r.status === 200 && r2.objects.has("wallpaper/greace"), "D's reset does not delete GREACE's picture");

r = await call("PATCH", "/wallpaper", { as: "greace", body: { overlay: 70, blur: 4 } });
assert(r.status === 200 && r.data.wallpaper.overlay === 70 && r.data.wallpaper.blur === 4, "overlay can change without re-uploading");

assert(r2.objects.get("wallpaper/greace").bytes.equals(Buffer.from(jpeg)), "the JPEG is unchanged after a PATCH");

r = await call("PATCH", "/wallpaper", { as: "greace", body: { scale: 0.4, fx: 0.3, fy: 0.7 } });
assert(r.status === 200 && r.data.wallpaper.scale === 0.4 && r.data.wallpaper.fx === 0.3 && r.data.wallpaper.fy === 0.7, "crop can change without re-uploading");
assert(r.data.wallpaper.overlay === 70 && r.data.wallpaper.blur === 4, "a crop PATCH keeps overlay and blur");
assert(r2.objects.get("wallpaper/greace").bytes.equals(Buffer.from(jpeg)), "the JPEG is still unchanged after a crop PATCH");
r = await call("PATCH", "/wallpaper", { as: "greace", body: { overlay: 60 } });
assert(r.status === 200 && r.data.wallpaper.overlay === 60 && r.data.wallpaper.scale === 0.4 && r.data.wallpaper.fx === 0.3, "an overlay PATCH keeps the crop");

r = await call("PUT", "/wallpaper?overlay=50&blur=2&w=1600&h=900&scale=0.35&fx=0.25&fy=0.8", { as: "greace", raw: jpeg, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 201 && r.data.wallpaper.scale === 0.35 && r.data.wallpaper.fx === 0.25 && r.data.wallpaper.fy === 0.8, "PUT can include a crop");

// Old objects stored before v38 have no scale/fx/fy in metadata.
const legacy = r2.objects.get("wallpaper/greace");
legacy.customMetadata = { overlay: "50", blur: "2", w: "1600", h: "900", updatedAt: String(Date.now()) };
r = await call("GET", "/wallpaper/meta", { as: "greace" });
assert(r.status === 200 && r.data.scale === 1 && r.data.fx === 0.5 && r.data.fy === 0.5, "legacy metadata defaults to cover/center");


r = await call("PATCH", "/wallpaper", { as: "greace", body: { overlay: 999 } });
assert(r.status === 200 && r.data.wallpaper.overlay === 80, "out-of-range overlay is clamped");

r = await call("PUT", "/wallpaper", { as: "greace", raw: jpeg, headers: { "Content-Type": "image/png" } });
assert(r.status === 415, "only JPEG is accepted");
r = await call("PUT", "/wallpaper", { as: "greace", raw: new Uint8Array(1), headers: { "Content-Type": "image/jpeg", "Content-Length": String(WALLPAPER_LIMIT + 1) } });
assert(r.status === 413, "oversize is refused");
r = await call("PUT", "/wallpaper", { raw: jpeg, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 401, "upload needs a login");

r = await call("PUT", "/wallpaper?overlay=20&w=800&h=800", { as: "D", raw: jpeg, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 201 && r2.objects.has("wallpaper/D"), "D can set his own");
assert(r2.objects.has("wallpaper/greace"), "GREACE's picture is still there");

r = await call("DELETE", "/wallpaper", { as: "greace" });
assert(r.status === 200 && r.data.wallpaper.has === false && !r2.objects.has("wallpaper/greace"), "GREACE can reset");
r = await call("GET", "/wallpaper/meta", { as: "greace" });
assert(r.status === 200 && r.data.has === false, "meta is empty after reset");
r = await call("PATCH", "/wallpaper", { as: "greace", body: { overlay: 10 } });
assert(r.status === 404, "cannot patch when there is no picture");
assert(r2.objects.has("wallpaper/D"), "resetting GREACE leaves D's picture");

const noR2 = { ...env, MEDIA: undefined };
const res503 = await worker.fetch(new Request("https://api.test/wallpaper/meta", { method: "GET", headers: { Origin: origin, Authorization: `Bearer ${tok.greace}` } }), noR2);
assert(res503.status === 503, "without the bucket the route says so");

/* ---- chat wallpaper is a separate object ---- */
const chatJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 9, 8, 7, 6]);
r = await call("PUT", "/wallpaper-chat?overlay=30&blur=1&w=800&h=1200", { as: "greace", raw: chatJpeg, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 201 && r.data.wallpaper.overlay === 30 && r.data.wallpaper.h === 1200, "GREACE uploads a chat wallpaper");
assert(r2.objects.has("wallpaper-chat/greace") && r2.objects.has("wallpaper/D") && !r2.objects.has("wallpaper/greace"), "chat object is stored next to D's leftover app picture, not over it");
r = await call("GET", "/wallpaper-chat/meta", { as: "greace" });
assert(r.status === 200 && r.data.has && r.data.overlay === 30, "chat meta is independent");
r = await call("GET", "/wallpaper/meta", { as: "greace" });
assert(r.status === 200 && r.data.has === false, "her App wallpaper is still empty");
r = await call("GET", "/wallpaper-chat", { as: "D" });
assert(r.status === 404, "D cannot read GREACE's chat wallpaper");
r = await call("GET", "/wallpaper-chat", { as: "marisa" });
assert(r.status === 404, "MARISA cannot read GREACE's chat wallpaper");
r = await call("PATCH", "/wallpaper-chat", { as: "greace", body: { overlay: 55 } });
assert(r.status === 200 && r.data.wallpaper.overlay === 55 && r.data.wallpaper.blur === 1, "chat overlay can change on its own");
r = await call("DELETE", "/wallpaper-chat", { as: "greace" });
assert(r.status === 200 && !r2.objects.has("wallpaper-chat/greace") && r2.objects.has("wallpaper/D"), "resetting the chat wallpaper leaves the App one (and D's) alone");
r = await call("GET", "/wallpaper-chat/meta", { as: "greace" });
assert(r.status === 200 && r.data.has === false, "chat meta is empty after reset");

/* ---- v48: solid-colour chat background ---- */
{
  const { normalizeColor, chatColorKey } = await import("../worker/wallpaper.js");
  assert(normalizeColor("#87ceeb") === "#87CEEB" && normalizeColor("#fff") === "#FFFFFF", "colours are normalised");
  assert(normalizeColor("red") === null && normalizeColor("#12345") === null && normalizeColor("") === null, "bad colours are rejected");
  assert(chatColorKey("marisa") === "wallpaper-chat-color/marisa", "colour key is per identity");
  const dBefore = JSON.stringify([...(r2.objects.get("wallpaper/D")?.customMetadata ? Object.entries(r2.objects.get("wallpaper/D").customMetadata) : [])]);
  r = await call("GET", "/wallpaper-chat/meta", { as: "marisa" });
  assert(r.status === 200 && r.data.color === null, "no colour at first");
  r = await call("PUT", "/wallpaper-chat?w=10&h=10", { as: "marisa", raw: chatJpeg, headers: { "Content-Type": "image/jpeg" } });
  assert(r.status === 201 && r2.objects.has("wallpaper-chat/marisa"), "MARISA has a chat photo");
  r = await call("PUT", "/wallpaper-chat/color", { as: "marisa", body: { color: "#1e3a8a" } });
  assert(r.status === 200 && r.data.color.color === "#1E3A8A", "she picks 深藍");
  assert(r2.objects.has("wallpaper-chat-color/marisa") && !r2.objects.has("wallpaper-chat/marisa"), "the colour replaces the chat photo");
  r = await call("GET", "/wallpaper-chat/meta", { as: "marisa" });
  assert(r.status === 200 && r.data.has === false && r.data.color === "#1E3A8A", "chat meta reports the colour (old clients see no photo)");
  r = await call("GET", "/wallpaper-chat/meta", { as: "greace" });
  assert(r.status === 200 && r.data.color === null, "another person does not get her colour");
  r = await call("PUT", "/wallpaper-chat/color", { as: "marisa", body: { color: "blue" } });
  assert(r.status === 400, "a bad colour is refused");
  r = await call("PUT", "/wallpaper-chat/color", { body: { color: "#000000" } });
  assert(r.status === 401, "colour needs a login");
  r = await call("PUT", "/wallpaper-chat?w=10&h=10", { as: "marisa", raw: chatJpeg, headers: { "Content-Type": "image/jpeg" } });
  assert(r.status === 201 && !r2.objects.has("wallpaper-chat-color/marisa"), "uploading a chat photo removes the colour");
  r = await call("GET", "/wallpaper-chat/meta", { as: "marisa" });
  assert(r.data.has === true && r.data.color === null, "meta is back to the photo");
  await call("PUT", "/wallpaper-chat/color", { as: "marisa", body: { color: "#ffffff" } });
  r = await call("DELETE", "/wallpaper-chat", { as: "marisa" });
  assert(r.status === 200 && !r2.objects.has("wallpaper-chat-color/marisa") && !r2.objects.has("wallpaper-chat/marisa"), "reset removes the colour too");
  r = await call("GET", "/wallpaper-chat/meta", { as: "marisa" });
  assert(r.data.has === false && r.data.color === null, "after reset the chat falls back");
  const dAfter = JSON.stringify([...(r2.objects.get("wallpaper/D")?.customMetadata ? Object.entries(r2.objects.get("wallpaper/D").customMetadata) : [])]);
  assert(dBefore === dAfter && r2.objects.has("wallpaper/D"), "D's App wallpaper is untouched");
}

console.log("wallpaper worker tests ok");
