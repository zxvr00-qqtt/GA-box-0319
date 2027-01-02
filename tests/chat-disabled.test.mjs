// v53: LISA's chat is disabled; stored history stays, other chats are unchanged.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker, { signToken } from "../worker/index.js";
import * as serverChat from "../worker/chat.js";
import * as clientChat from "../js/chat.js";
import { isConsentPlayer } from "../js/location-consent.js";
import { WALLPAPER_IDENTITIES } from "../worker/wallpaper.js";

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
const tok = { D: await signToken(env, "D"), greace: await signToken(env, "greace"), marisa: await signToken(env, "marisa"), lisa: await signToken(env, "lisa") };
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

assert.deepEqual([...clientChat.CHAT_CONVOS], ["greace", "marisa"]);
assert.deepEqual([...serverChat.CHAT_CONVOS], [...clientChat.CHAT_CONVOS], "app and Worker share the list");
assert.deepEqual(clientChat.convosFor("D"), ["greace", "marisa"]);
assert.deepEqual(clientChat.convosFor("lisa"), []);
assert.equal(clientChat.canOpenConvo("D", "lisa"), false);
assert.equal(clientChat.canOpenConvo("lisa", "lisa"), false);
assert.equal(clientChat.chatIdentity("mitive", "lisa"), "lisa", "LISA keeps her identity for non-chat features");
assert.equal(clientChat.chatIdentity("mitive", "nobody"), null);
assert.equal(clientChat.nameOf("lisa"), "LISA");
for (const p of ["greace", "marisa"]) {
  assert.deepEqual(clientChat.convosFor(p), [p]);
  assert.equal(clientChat.canOpenConvo(p, p), true);
  assert.equal(clientChat.canOpenConvo("D", p), true);
}
assert(isConsentPlayer("lisa"), "LISA keeps location consent");
assert(WALLPAPER_IDENTITIES.includes("lisa"), "LISA keeps wallpaper");

/* ---- seeded history ---- */
const now = Date.now() - 1000;
for (const c of ["greace", "marisa", "lisa"]) {
  d1.db.prepare("INSERT INTO chat_messages (id, convo, sender, text, created_at) VALUES (?, ?, ?, ?, ?)").run(`old_${c}`, c, c, `old ${c}`, now);
}
d1.db.prepare("INSERT INTO chat_messages (id, convo, sender, text, created_at, kind, meta) VALUES (?, ?, ?, ?, ?, ?, ?)")
  .run("old_lisa_photo", "lisa", "D", "[照片]", now + 1, "image", JSON.stringify({ type: "image/png", size: 3 }));
d1.db.prepare("INSERT INTO chat_reads (convo, reader, last_read_at) VALUES (?, ?, ?)").run("lisa", "D", now);
r2.objects.set("chat/lisa/old_lisa_photo", { bytes: Buffer.from([1, 2, 3]), httpMetadata: { contentType: "image/png" } });

const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
env.VAPID_PRIVATE_JWK = JSON.stringify(await crypto.subtle.exportKey("jwk", keyPair.privateKey));
env.VAPID_PUBLIC = Buffer.from(new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey))).toString("base64url");
for (const id of ["D", "greace", "marisa", "lisa"]) {
  d1.db.prepare("INSERT INTO push_subs (endpoint, identity, created_at) VALUES (?, ?, ?)").run(`https://fcm.googleapis.com/fcm/send/${id}`, id, now);
}
chatNs.get = (id) => ({
  fetch: async (url, init) => {
    sent.push({ room: id, event: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ online: [] }));
  },
});
const gameCalls = [];
env.GAME = {
  idFromName: (n) => n,
  get: (id) => ({
    fetch: async (url, init) => {
      gameCalls.push(id);
      return new Response(JSON.stringify({ game: { status: "none" } }));
    },
  }),
};

const lisaState = () => JSON.stringify({
  messages: d1.db.prepare("SELECT * FROM chat_messages WHERE convo = 'lisa' ORDER BY id").all(),
  reads: d1.db.prepare("SELECT * FROM chat_reads WHERE convo = 'lisa'").all(),
  subs: d1.db.prepare("SELECT * FROM push_subs WHERE identity = 'lisa'").all(),
  media: [...r2.objects.get("chat/lisa/old_lisa_photo").bytes],
});
const before = lisaState();

const pushes = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  pushes.push(String(url));
  return new Response(null, { status: 201 });
};
try {
  const login = await json("POST", "/login", { body: { role: "mitive", pin: "3333" } });
  assert.equal(login.status, 200, "LISA can still log in");

  const d = await json("GET", "/chat/convos", { as: "D" });
  assert.equal(d.status, 200);
  assert.deepEqual(d.data.convos.map((c) => c.id), ["greace", "marisa"], "D no longer lists LISA");
  const l = await json("GET", "/chat/convos", { as: "lisa" });
  assert.equal(l.status, 200);
  assert.deepEqual(l.data.convos, [], "LISA has no conversations");

  for (const as of ["D", "lisa", "greace", "marisa"]) {
    const blocked = [
      await json("GET", "/chat/lisa/messages", { as }),
      await json("POST", "/chat/lisa/messages", { as, body: { text: "should not save" } }),
      await json("POST", "/chat/lisa/messages", { as, body: { kind: "location", loc: { lat: 25, lng: 121, at: Date.now() } } }),
      await json("POST", "/chat/lisa/read", { as, body: { at: Date.now() } }),
      await json("POST", "/chat/lisa/media?id=new_photo_1&kind=image", { as, raw: new Uint8Array([1, 2, 3]), headers: { "Content-Type": "image/png" } }),
      await json("GET", "/chat/lisa/media/old_lisa_photo", { as }),
      await json("GET", `/chat/lisa/ws?token=${tok[as]}`, { headers: { Upgrade: "websocket" } }),
      await json("GET", "/chat/lisa/other", { as }),
      await json("GET", "/game/lisa", { as }),
      await json("POST", "/game/lisa/invite", { as, body: { kind: "liar" } }),
      await json("GET", `/game/lisa/ws?token=${tok[as]}`, { headers: { Upgrade: "websocket" } }),
    ];
    for (const r of blocked) assert([403, 404].includes(r.status), `${as}: disabled chat rejected, got ${r.status}`);
  }
  assert.equal((await json("GET", "/chat/lisa/messages", { as: "D" })).status, 403);
  assert.equal((await json("GET", "/chat/lisa/messages", { as: "lisa" })).status, 403);
  assert.equal(gameCalls.length, 0, "disabled duel never reaches the game room");
  assert.equal(sent.length, 0, "disabled chat never reaches the chat room");

  const sub = await json("POST", "/push/subscribe", { as: "lisa", body: { endpoint: "https://fcm.googleapis.com/fcm/send/lisa-new", keys: { p256dh: "p", auth: "a" } } });
  assert.equal(sub.status, 403, "stale LISA client cannot register chat pushes");
  const testPush = await json("POST", "/push/test", { as: "lisa", body: {} });
  assert.equal(testPush.status, 200);
  assert.equal(testPush.data.sent, 0);
  assert.deepEqual(await serverChat.sendPushTo(env, "lisa"), []);
  await assert.rejects(() => serverChat.postChatMessage(env, null, { convo: "lisa", sender: "D", text: "direct" }));
  assert.equal(pushes.length, 0, "no push for the disabled chat");

  /* ---- remaining chats still work ---- */
  for (const p of ["greace", "marisa"]) {
    const read = await json("GET", `/chat/${p}/messages`, { as: p });
    assert.equal(read.status, 200);
    assert.equal(read.data.messages[0].text, `old ${p}`);
    pushes.length = 0;
    const fromD = await json("POST", `/chat/${p}/messages`, { as: "D", body: { text: `hello ${p}` } });
    assert.equal(fromD.status, 201);
    assert.deepEqual(pushes, [`https://fcm.googleapis.com/fcm/send/${p}`]);
    pushes.length = 0;
    const reply = await json("POST", `/chat/${p}/messages`, { as: p, body: { text: `hello D from ${p}` } });
    assert.equal(reply.status, 201);
    assert.deepEqual(pushes, ["https://fcm.googleapis.com/fcm/send/D"]);
    assert.equal((await json("GET", `/game/${p}`, { as: p })).status, 200, `${p} duels remain`);
  }

  /* ---- LISA's other server features ---- */
  assert.equal((await json("PUT", "/location-consent", { as: "lisa", body: { choice: "deny", permission: "unknown", device: "test" } })).status, 200);
  assert.equal((await json("GET", "/location-consent", { as: "lisa" })).data.consent.choice, "deny");

  assert.equal(lisaState(), before, "LISA's messages, read marks, media and push subscription are untouched");
  assert.equal(r2.objects.size, 1, "no media added or deleted");
} finally {
  globalThis.fetch = realFetch;
}

/* ---- frontend wiring ---- */
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const ui = read("js/chat-ui.js");
assert(!ui.includes("MARISA、LISA"), "home banner does not name LISA");
assert.match(ui, /function bannerHtml\(\) \{\s+const identity = getIdentity\(\);\s+const mine = convosFor\(identity\);\s+if \(!mine\.length\) return "";/);
assert.match(read("js/app.js"), /onlineDuel: \(\) => convosFor\(chatIdentity\(getRole\(\), getUserId\(\)\)\)\.length > 0/);
assert.match(read("js/app.js"), /data-act="location-consent"/, "LISA can still change location consent from home");
console.log("chat-disabled tests ok");
