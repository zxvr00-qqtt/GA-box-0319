import { DatabaseSync } from "node:sqlite";
import worker, { signToken } from "../worker/index.js";
import { cleanLocation, baseMime, MEDIA_LIMITS, msgOut } from "../worker/chat.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const SCHEMA = [
  "CREATE TABLE chat_messages (id TEXT PRIMARY KEY, convo TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'text', meta TEXT)",
  "CREATE TABLE chat_reads (convo TEXT NOT NULL, reader TEXT NOT NULL, last_read_at INTEGER NOT NULL, PRIMARY KEY (convo, reader))",
  "CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, identity TEXT NOT NULL, p256dh TEXT, auth TEXT, created_at INTEGER NOT NULL, last_status INTEGER, last_at INTEGER)",
  "CREATE TABLE pin_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL)",
  "CREATE TABLE location_consent (player TEXT PRIMARY KEY, choice TEXT NOT NULL, permission TEXT, device TEXT, updated_at INTEGER NOT NULL)",
  "CREATE TABLE location_consent_log (id INTEGER PRIMARY KEY AUTOINCREMENT, player TEXT NOT NULL, choice TEXT NOT NULL, permission TEXT, device TEXT, at INTEGER NOT NULL)",
];

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  for (const sql of SCHEMA) db.exec(sql);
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
  return { db, prepare };
}

function fakeR2() {
  const objects = new Map();
  return {
    objects,
    put: async (key, body, opts) => {
      const chunks = [];
      const reader = body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks);
      objects.set(key, { bytes, httpMetadata: opts?.httpMetadata, customMetadata: opts?.customMetadata });
      return { size: bytes.length };
    },
    get: async (key) => {
      const o = objects.get(key);
      if (!o) return null;
      return { body: new Response(o.bytes).body, size: o.bytes.length, httpMetadata: o.httpMetadata };
    },
    delete: async (key) => void objects.delete(key),
  };
}

const sent = [];
const chatNs = {
  idFromName: (n) => n,
  get: (id) => ({
    fetch: async (_url, init) => {
      sent.push({ room: id, event: JSON.parse(init.body) });
      return new Response(JSON.stringify({ online: ["greace", "marisa", "D"] }));
    },
  }),
};

const d1 = fakeD1();
const r2 = fakeR2();
const env = { DB: { prepare: d1.prepare }, CHAT: chatNs, MEDIA: r2, D_PIN: "4321", GREACE_PIN: "1111", MARISA_PIN: "2222",
  LISA_PIN: "3333", TOKEN_KEY: "unit-test-key" };
const tok = { D: await signToken(env, "D"), greace: await signToken(env, "greace"), marisa: await signToken(env, "marisa") };
const origin = "https://zxvr00-qqtt.github.io";

async function call(method, path, { as, body, raw, headers = {} } = {}) {
  const h = { Origin: origin, ...headers };
  if (as) h.Authorization = `Bearer ${tok[as]}`;
  let payload;
  if (raw !== undefined) {
    payload = raw;
    // Workers always see a Content-Length on an upload; Node's Request only adds it on the wire.
    if (!h["Content-Length"]) h["Content-Length"] = String(raw.byteLength ?? raw.length);
  } else if (body !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers: h, body: payload }), env);
  return res;
}
async function json(method, path, opts) {
  const res = await call(method, path, opts);
  let data = null;
  try {
    data = await res.clone().json();
  } catch {
    data = null;
  }
  return { status: res.status, data, res };
}

/* ---- helpers */
assert(baseMime("Audio/WebM; codecs=opus") === "audio/webm", "baseMime strips parameters");
const loc = cleanLocation({ lat: "25.0330123456", lng: 121.5654, acc: 35.4, at: Date.now() });
assert(loc && loc.lat === 25.033012 && loc.lng === 121.5654 && loc.acc === 35, "cleanLocation rounds coordinates and accuracy");
assert(cleanLocation({ lat: 91, lng: 0 }) === null && cleanLocation({ lat: 0, lng: 181 }) === null && cleanLocation({ lat: "x", lng: 1 }) === null, "cleanLocation rejects impossible coordinates");
assert(cleanLocation({ lat: 1, lng: 2, at: 5 }).at > 1e12, "cleanLocation replaces an implausible time");
assert(msgOut({ id: "a", convo: "greace", sender: "D", text: "hi", created_at: 1 }).kind === undefined, "text messages keep their old shape");
assert(msgOut({ id: "a", convo: "greace", sender: "D", text: "[位置]", created_at: 1, kind: "location", meta: '{"lat":1,"lng":2,"acc":3,"at":4}' }).loc.lng === 2, "location rows carry loc");
assert(msgOut({ id: "a", convo: "greace", sender: "D", text: "[照片]", created_at: 1, kind: "image", meta: '{"mime":"image/jpeg","size":9}' }).media.size === 9, "media rows carry media");

/* ---- location messages (send-only, one position per message) */
let r = await json("POST", "/chat/greace/messages", { as: "greace", body: { id: "loc_test_1", kind: "location", loc: { lat: 25.04, lng: 121.5, acc: 20, at: Date.now() } } });
assert(r.status === 201 && r.data.message.kind === "location" && r.data.message.text === "[位置]" && r.data.message.loc.acc === 20, "GREACE sends a location card");
assert(sent.some((s) => s.event.message?.id === "loc_test_1" && s.event.message.loc.lat === 25.04), "the live broadcast carries the location");
r = await json("POST", "/chat/greace/messages", { as: "greace", body: { kind: "location", loc: { lat: 200, lng: 0 } } });
assert(r.status === 400, "a bad position is refused");
r = await json("POST", "/chat/greace/messages", { as: "greace", body: { kind: "image", text: "x" } });
assert(r.status === 400, "images cannot be sent as plain JSON messages");
r = await json("GET", "/chat/greace/messages", { as: "D" });
assert(r.data.messages.at(-1).loc.lng === 121.5 && r.data.messages.at(-1).kind === "location", "history returns the location");
r = await json("GET", "/chat/convos", { as: "greace" });
assert(r.data.convos[0].last.text === "[位置]", "the conversation list previews [位置]");

/* ---- media upload and download */
const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
r = await json("POST", "/chat/greace/media?id=img_test_0001&kind=image&w=800&h=600", { as: "greace", raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 201 && r.data.message.kind === "image" && r.data.message.text === "[照片]" && r.data.message.media.w === 800 && r.data.message.media.size === png.length, "GREACE uploads a photo");
assert(r2.objects.has("chat/greace/img_test_0001"), "bytes land in R2 under the conversation");
let got = await call("GET", "/chat/greace/media/img_test_0001", { as: "D" });
assert(got.status === 200 && got.headers.get("Content-Type") === "image/jpeg" && Buffer.from(await got.arrayBuffer()).equals(png), "D downloads the photo byte for byte");
assert(got.headers.get("Access-Control-Allow-Origin") === origin && got.headers.get("X-Content-Type-Options") === "nosniff", "download has CORS and nosniff");
got = await call("GET", "/chat/greace/media/img_test_0001", { as: "marisa" });
assert(got.status === 403, "MARISA cannot read GREACE's media");
got = await call("GET", "/chat/greace/media/img_test_0001");
assert(got.status === 401, "no login, no media");
got = await call("GET", "/chat/marisa/media/img_test_0001", { as: "D" });
assert(got.status === 404, "the id only resolves inside its own conversation");
r = await json("POST", "/chat/greace/media?id=img_test_0001&kind=image", { as: "greace", raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 200 && r.data.existed === true, "a retried upload is idempotent");
r = await json("POST", "/chat/greace/media?id=img_test_0001&kind=image", { as: "D", raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 409, "someone else cannot reuse the id");

const audio = Buffer.alloc(2048, 7);
r = await json("POST", "/chat/marisa/media?id=aud_test_0001&kind=audio&dur=7300", { as: "marisa", raw: audio, headers: { "Content-Type": "audio/mp4;codecs=mp4a.40.2" } });
assert(r.status === 201 && r.data.message.media.dur === 7300 && r.data.message.media.mime === "audio/mp4" && r.data.message.text === "[語音]", "MARISA uploads a voice message with its duration");
r = await json("POST", "/chat/marisa/media?id=vid_test_0001&kind=video&dur=4000&w=720&h=1280", { as: "D", raw: Buffer.alloc(4096, 1), headers: { "Content-Type": "video/quicktime" } });
assert(r.status === 201 && r.data.message.text === "[影片]" && r.data.message.media.h === 1280, "D uploads a video");

r = await json("POST", "/chat/greace/media?id=bad_type_001&kind=image", { as: "greace", raw: png, headers: { "Content-Type": "text/html" } });
assert(r.status === 415, "an html body is refused");
r = await json("POST", "/chat/greace/media?id=bad_type_002&kind=audio", { as: "greace", raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 415, "the type must fit the kind");
r = await json("POST", "/chat/greace/media?id=bad_kind_001&kind=document", { as: "greace", raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 400, "unknown kind is refused");
r = await json("POST", "/chat/greace/media?id=too_big_0001&kind=audio", { as: "greace", raw: new Uint8Array(1), headers: { "Content-Type": "audio/mp4", "Content-Length": String(MEDIA_LIMITS.audio + 1) } });
assert(r.status === 413 && /20MB/.test(r.data.error), "over 20MB gets a friendly 413");
assert(!r2.objects.has("chat/greace/too_big_0001"), "nothing is stored for a refused upload");
assert(MEDIA_LIMITS.video === 25 * 1024 * 1024, "video cap is 25MB (a compressed 2 minute clip is about 18MB)");
r = await json("POST", "/chat/greace/media?id=too_big_0002&kind=video", { as: "greace", raw: new Uint8Array(1), headers: { "Content-Type": "video/mp4", "Content-Length": String(MEDIA_LIMITS.video + 1) } });
assert(r.status === 413 && /25MB/.test(r.data.error), "over 25MB video gets a friendly 413");
r = await json("POST", "/chat/greace/media?id=video_20mb_01&kind=video&dur=120000&w=540&h=960", { as: "greace", raw: new Uint8Array(21 * 1024 * 1024), headers: { "Content-Type": "video/mp4", "Content-Length": String(21 * 1024 * 1024) } });
assert(r.status === 201, "a 21MB video (over the old 20MB cap) is accepted");
r = await json("POST", "/chat/marisa/media?id=cross_000001&kind=image", { as: "greace", raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 403, "GREACE cannot upload into MARISA's conversation");
r = await json("POST", "/chat/greace/media?id=no_login_0001&kind=image", { raw: png, headers: { "Content-Type": "image/jpeg" } });
assert(r.status === 401, "uploads need a login");

const noR2 = { ...env, MEDIA: undefined };
const res503 = await worker.fetch(new Request("https://api.test/chat/greace/media?id=no_r2_000001&kind=image", { method: "POST", headers: { Origin: origin, Authorization: `Bearer ${tok.greace}`, "Content-Type": "image/jpeg", "Content-Length": String(png.length) }, body: png }), noR2);
assert(res503.status === 503, "without the bucket binding uploads say so instead of crashing");

/* ---- location consent log */
r = await json("GET", "/location-consent", { as: "greace" });
assert(r.status === 200 && r.data.consent === null, "a new player has no recorded choice");
r = await json("PUT", "/location-consent", { as: "greace", body: { choice: "allow", permission: "granted", device: "iPhone・主畫面 App" } });
assert(r.status === 200 && r.data.consent.choice === "allow" && r.data.consent.permission === "granted", "GREACE records allow + granted");
r = await json("PUT", "/location-consent", { as: "marisa", body: { choice: "deny", permission: "prompt" } });
assert(r.status === 200, "MARISA records deny");
r = await json("PUT", "/location-consent", { as: "marisa", body: { choice: "allow", permission: "denied" } });
assert(r.status === 200, "MARISA changes her mind; the system then said denied");
r = await json("PUT", "/location-consent", { as: "D", body: { choice: "allow", permission: "granted" } });
assert(r.status === 403, "D has no choice to record");
r = await json("PUT", "/location-consent", { as: "greace", body: { choice: "maybe" } });
assert(r.status === 400, "only allow or deny");
r = await json("PUT", "/location-consent", { as: "greace", body: { choice: "deny", permission: "<script>" } });
assert(r.status === 200 && r.data.consent.permission === "unknown", "unknown permission strings collapse to unknown");
r = await json("GET", "/location-consent", { as: "marisa" });
assert(r.data.consent.choice === "allow" && r.data.consent.permission === "denied" && !("players" in r.data) && !("log" in r.data), "a player sees only her own current choice");
r = await json("GET", "/location-consent", { as: "D" });
assert(r.data.players.greace.choice === "deny" && r.data.players.marisa.permission === "denied", "D sees both players' current choices");
assert(r.data.log.length === 4 && r.data.log[0].player === "greace" && r.data.log.map((e) => e.choice).join() === "deny,allow,deny,allow", "D sees the choice log, newest first");
assert(r.data.log.some((e) => e.device === "iPhone・主畫面 App"), "the device label is kept");
r = await json("GET", "/location-consent");
assert(r.status === 401, "the consent log needs a login");
for (let i = 0; i < 120; i++) await json("PUT", "/location-consent", { as: "greace", body: { choice: i % 2 ? "allow" : "deny", permission: "granted" } });
r = await json("GET", "/location-consent", { as: "D" });
assert(r.data.log.filter((e) => e.player === "greace").length === 100 && r.data.log.some((e) => e.player === "marisa"), "the log keeps the latest 100 per player");
const cols = d1.db.prepare("PRAGMA table_info(location_consent)").all().map((c) => c.name).join();
assert(!/lat|lng|coord|position/i.test(cols), "the consent table has nowhere to store a position");

console.log("media worker tests ok");
