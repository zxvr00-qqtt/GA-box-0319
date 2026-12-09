import { DatabaseSync } from "node:sqlite";
import worker, { signToken, ChatRoom } from "../worker/index.js";
import { canAccessConvo, peerOf, isAllowedPushEndpoint, vapidAuthorization, sendPushTo, ONLINE_WINDOW_MS } from "../worker/chat.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export const CHAT_SCHEMA = [
  "CREATE TABLE chat_messages (id TEXT PRIMARY KEY, convo TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'text', meta TEXT)",
  "CREATE INDEX chat_messages_convo_created ON chat_messages (convo, created_at)",
  "CREATE TABLE chat_reads (convo TEXT NOT NULL, reader TEXT NOT NULL, last_read_at INTEGER NOT NULL, PRIMARY KEY (convo, reader))",
  "CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, identity TEXT NOT NULL, p256dh TEXT, auth TEXT, created_at INTEGER NOT NULL, last_status INTEGER, last_at INTEGER)",
  "CREATE TABLE pin_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL)",
];

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  for (const sql of CHAT_SCHEMA) db.exec(sql);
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

// Fake Durable Object namespace: records broadcasts, reports who is "online" per room.
function fakeChat() {
  const sent = [];
  const online = { greace: [], marisa: [] };
  return {
    sent,
    online,
    idFromName: (name) => name,
    get: (id) => ({
      fetch: async (url, init) => {
        if (String(url).endsWith("/broadcast")) {
          sent.push({ room: id, event: JSON.parse(init.body) });
          return new Response(JSON.stringify({ online: online[id] }));
        }
        return new Response("ws", { status: 200, headers: { "X-Room": id, "X-Who": init?.headers?.get?.("X-Chat-Identity") || url.headers?.get("X-Chat-Identity") || "" } });
      },
    }),
  };
}

const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
const b64u = (bytes) => Buffer.from(bytes).toString("base64url");

const d1 = fakeD1();
const chat = fakeChat();
const env = {
  DB: { prepare: d1.prepare },
  CHAT: chat,
  D_PIN: "4321",
  GREACE_PIN: "1111",
  MARISA_PIN: "2222",
  LISA_PIN: "3333",
  TOKEN_KEY: "unit-test-key",
  VAPID_PRIVATE_JWK: JSON.stringify(privJwk),
  VAPID_PUBLIC: b64u(pubRaw),
};
const tok = { D: await signToken(env, "D"), greace: await signToken(env, "greace"), marisa: await signToken(env, "marisa") };
const origin = "https://zxvr00-qqtt.github.io";
async function call(method, path, { as, body, headers = {} } = {}) {
  const h = { Origin: origin, ...headers };
  if (as) h.Authorization = `Bearer ${tok[as]}`;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data, res };
}

/* ---- pure rules ---- */
assert(canAccessConvo("D", "greace") && canAccessConvo("D", "marisa"), "D can open both");
assert(canAccessConvo("greace", "greace") && !canAccessConvo("greace", "marisa"), "GREACE only her own");
assert(canAccessConvo("marisa", "marisa") && !canAccessConvo("marisa", "greace"), "MARISA only her own");
assert(!canAccessConvo("D", "main") && !canAccessConvo("greace", "D"), "unknown conversations");
assert(peerOf("D", "marisa") === "marisa" && peerOf("greace", "greace") === "D", "peers");
assert(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), "FCM allowed");
assert(isAllowedPushEndpoint("https://web.push.apple.com/QAB"), "Apple allowed");
assert(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"), "Mozilla allowed");
assert(!isAllowedPushEndpoint("https://evil.example/fcm.googleapis.com"), "other hosts refused");
assert(!isAllowedPushEndpoint("http://fcm.googleapis.com/x"), "plain http refused");

/* ---- access control ---- */
assert((await call("GET", "/chat/convos")).status === 401, "needs login");
const dConvos = await call("GET", "/chat/convos", { as: "D" });
assert(dConvos.status === 200 && dConvos.data.convos.map((c) => c.id).join() === "greace,marisa,lisa", "D lists all three conversations");
const gConvos = await call("GET", "/chat/convos", { as: "greace" });
assert(gConvos.data.convos.length === 1 && gConvos.data.convos[0].id === "greace" && gConvos.data.convos[0].peer === "D", "GREACE lists only hers");
for (const [as, convo] of [["marisa", "greace"], ["greace", "marisa"]]) {
  assert((await call("GET", `/chat/${convo}/messages`, { as })).status === 403, `${as} cannot read ${convo}`);
  assert((await call("POST", `/chat/${convo}/messages`, { as, body: { text: "hi" } })).status === 403, `${as} cannot write ${convo}`);
  assert((await call("POST", `/chat/${convo}/read`, { as, body: {} })).status === 403, `${as} cannot mark ${convo}`);
}
assert((await call("GET", "/chat/nobody/messages", { as: "D" })).status === 404, "unknown conversation is 404");

/* ---- sending, broadcast, push when the peer is away ---- */
const pushCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  pushCalls.push({ url: String(url), init });
  return new Response(null, { status: url.includes("gone") ? 410 : 201 });
};
try {
  assert((await call("POST", "/push/subscribe", { as: "greace", body: { endpoint: "https://evil.example/x", keys: {} } })).status === 400, "foreign endpoint refused");
  assert((await call("POST", "/push/subscribe", { as: "greace", body: { endpoint: "https://fcm.googleapis.com/fcm/send/g1", keys: { p256dh: "p", auth: "a" } } })).status === 200, "GREACE subscribes");
  assert((await call("POST", "/push/subscribe", { as: "greace", body: { endpoint: "https://fcm.googleapis.com/fcm/send/gone", keys: { p256dh: "p", auth: "a" } } })).status === 200, "a second (dead) device");

  const sent = await call("POST", "/chat/greace/messages", { as: "D", body: { id: "msg_test_001", text: "  晚安 🌙  " } });
  assert(sent.status === 201 && sent.data.message.text === "晚安 🌙" && sent.data.message.sender === "D", "D sends to GREACE");
  assert(chat.sent.length === 1 && chat.sent[0].room === "greace" && chat.sent[0].event.type === "message", "broadcast to the GREACE room only");
  assert(sent.data.delivery.pushed.length === 2, "GREACE was away: pushed to both devices");
  const fcm = pushCalls.find((c) => c.url.endsWith("/g1"));
  assert(fcm && fcm.init.method === "POST" && fcm.init.headers.TTL === "86400" && !fcm.init.body, "payload-less push");
  assert(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/.test(fcm.init.headers.Authorization), "VAPID header");
  const gone = d1.db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE endpoint LIKE '%gone'").get();
  assert(gone.n === 0, "a 410 subscription is removed");
  const kept = d1.db.prepare("SELECT last_status FROM push_subs WHERE endpoint LIKE '%g1'").get();
  assert(kept.last_status === 201, "push status is recorded");

  // idempotent resend
  const again = await call("POST", "/chat/greace/messages", { as: "D", body: { id: "msg_test_001", text: "晚安 🌙" } });
  assert(again.status === 200 && again.data.existed === true, "same id is not stored twice");
  assert((await call("POST", "/chat/greace/messages", { as: "greace", body: { id: "msg_test_001", text: "x" } })).status === 409, "another sender cannot reuse an id");

  // peer online -> no push
  chat.online.greace = ["greace"];
  pushCalls.length = 0;
  const live = await call("POST", "/chat/greace/messages", { as: "D", body: { text: "在嗎" } });
  assert(live.status === 201 && live.data.delivery.pushed === null && pushCalls.length === 0, "no push while GREACE is connected");
  chat.online.greace = [];

  // validation
  assert((await call("POST", "/chat/greace/messages", { as: "D", body: { text: "   " } })).status === 400, "empty text refused");
  assert((await call("POST", "/chat/greace/messages", { as: "D", body: { text: "a".repeat(1001) } })).status === 400, "too long refused");

  // VAPID JWT verifies with the public key
  const auth = await vapidAuthorization(env, "https://fcm.googleapis.com/fcm/send/x", Date.UTC(2026, 11, 6));
  const jwt = /t=([^,]+)/.exec(auth)[1];
  const [hdr, claims, sig] = jwt.split(".");
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, keyPair.publicKey, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${hdr}.${claims}`));
  const claimObj = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert(ok && claimObj.aud === "https://fcm.googleapis.com" && claimObj.sub.startsWith("https://"), "the VAPID JWT is signed and scoped to the push service");

  // without VAPID secrets nothing is sent
  assert((await sendPushTo({ ...env, VAPID_PRIVATE_JWK: "" }, "greace")).length === 0, "no keys, no push");

  // test push to yourself
  const t = await call("POST", "/push/test", { as: "greace" });
  assert(t.status === 200 && t.data.sent === 1, "test push reaches your own device");

  // unsubscribe only removes your own
  assert((await call("DELETE", "/push/subscribe", { as: "marisa", body: { endpoint: "https://fcm.googleapis.com/fcm/send/g1" } })).status === 200, "ok");
  assert(d1.db.prepare("SELECT COUNT(*) AS n FROM push_subs").get().n === 1, "MARISA cannot remove GREACE's device");
  await call("DELETE", "/push/subscribe", { as: "greace", body: { endpoint: "https://fcm.googleapis.com/fcm/send/g1" } });
  assert(d1.db.prepare("SELECT COUNT(*) AS n FROM push_subs").get().n === 0, "GREACE removes her device");
} finally {
  globalThis.fetch = realFetch;
}

/* ---- unread counts and read marks ---- */
let g = (await call("GET", "/chat/convos", { as: "greace" })).data.convos[0];
assert(g.unread === 2 && g.last.text === "在嗎", "GREACE has 2 unread");
let d = (await call("GET", "/chat/convos", { as: "D" })).data.convos;
assert(d.find((c) => c.id === "greace").unread === 0, "D's own messages are not unread for D");
const read = await call("POST", "/chat/greace/read", { as: "greace", body: { at: g.last.createdAt } });
assert(read.status === 200 && read.data.readAt === g.last.createdAt, "GREACE marks read");
assert(chat.sent.at(-1).event.type === "read" && chat.sent.at(-1).event.reader === "greace", "read mark is broadcast");
g = (await call("GET", "/chat/convos", { as: "greace" })).data.convos[0];
assert(g.unread === 0, "no unread after reading");
d = (await call("GET", "/chat/convos", { as: "D" })).data.convos.find((c) => c.id === "greace");
assert(d.peerReadAt === g.myReadAt && d.peerReadAt > 0, "D can see GREACE's read mark");
await call("POST", "/chat/greace/read", { as: "greace", body: { at: 1 } });
assert((await call("GET", "/chat/convos", { as: "greace" })).data.convos[0].myReadAt === g.myReadAt, "read marks never move back");

/* ---- paging ---- */
const ins = d1.db.prepare("INSERT INTO chat_messages (id, convo, sender, text, created_at) VALUES (?, 'marisa', ?, ?, ?)");
for (let i = 0; i < 45; i += 1) ins.run(`page_${String(i).padStart(3, "0")}`, i % 2 ? "D" : "marisa", `第 ${i} 則`, 1000 + i);
const p1 = await call("GET", "/chat/marisa/messages?limit=20", { as: "marisa" });
assert(p1.data.messages.length === 20 && p1.data.hasMore && p1.data.messages[0].text === "第 25 則" && p1.data.messages[19].text === "第 44 則", "newest page, oldest first");
const p2 = await call("GET", `/chat/marisa/messages?limit=20&before=${p1.data.messages[0].createdAt}`, { as: "marisa" });
assert(p2.data.messages.at(-1).text === "第 24 則" && p2.data.hasMore, "page back");
const p3 = await call("GET", `/chat/marisa/messages?limit=20&before=${p2.data.messages[0].createdAt}`, { as: "marisa" });
assert(p3.data.messages.length === 5 && !p3.data.hasMore, "last page");
assert((await call("GET", "/chat/marisa/messages?limit=999", { as: "D" })).data.messages.length === 45, "page size is capped at 100");

/* ---- send rate limit ---- */
const now = Date.now();
const burst = d1.db.prepare("INSERT INTO chat_messages (id, convo, sender, text, created_at) VALUES (?, 'marisa', 'marisa', 'x', ?)");
for (let i = 0; i < 30; i += 1) burst.run(`burst_${i}`, now - 1000);
assert((await call("POST", "/chat/marisa/messages", { as: "marisa", body: { text: "too fast" } })).status === 429, "30 messages a minute per person");

/* ---- WebSocket upgrade is gated ---- */
async function wsCall(convo, token, extra = {}) {
  const h = { Upgrade: "websocket", Origin: origin, ...extra };
  const res = await worker.fetch(new Request(`https://api.test/chat/${convo}/ws?token=${encodeURIComponent(token)}`, { headers: h }), env);
  return res;
}
assert((await wsCall("greace", "bad")).status === 401, "ws needs a valid token");
assert((await wsCall("greace", tok.marisa)).status === 403, "MARISA cannot join GREACE's room");
assert((await wsCall("greace", tok.greace, { Origin: "https://evil.example" })).status === 403, "foreign origin refused");
const okWs = await wsCall("greace", tok.greace);
assert(okWs.headers.get("X-Room") === "greace", "GREACE joins her room");
const noUpgrade = await worker.fetch(new Request(`https://api.test/chat/greace/ws?token=${tok.greace}`, { headers: { Origin: origin } }), env);
assert(noUpgrade.status === 426, "plain GET is refused");
assert((await call("GET", "/push/key")).data.key === env.VAPID_PUBLIC, "public key is served");

/* ---- the Durable Object's presence rules ---- */
{
  const socks = [];
  const mk = (who, at, pinged) => {
    let att = { who, at };
    const sent = [];
    const ws = { sent, send: (t) => sent.push(t), serializeAttachment: (v) => (att = v), deserializeAttachment: () => att, pinged };
    socks.push(ws);
    return ws;
  };
  const ctx = {
    getWebSockets: () => socks,
    getWebSocketAutoResponseTimestamp: (ws) => (ws.pinged ? new Date(ws.pinged) : null),
  };
  const room = new ChatRoom(ctx, {});
  const t0 = Date.now();
  const fresh = mk("D", t0 - 1000);
  mk("greace", t0 - ONLINE_WINDOW_MS - 5000); // stale: phone went to sleep
  mk("marisa", t0 - ONLINE_WINDOW_MS - 5000, t0 - 2000); // old socket, but it pinged recently
  assert(room.online(t0).sort().join() === "D,marisa", "a silent socket does not count as online");
  const res = await room.fetch(new Request("https://chat-room/broadcast", { method: "POST", body: JSON.stringify({ type: "message" }) }));
  assert((await res.json()).online.length === 2 && fresh.sent.length === 1, "broadcast reaches every socket");
  await room.webSocketMessage(socks[1], "hello");
  assert(room.online().includes("greace"), "any message refreshes a socket");
}

console.log("chat worker tests ok");
