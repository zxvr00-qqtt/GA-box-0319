import {
  chatIdentity,
  convosFor,
  canOpenConvo,
  peerOf,
  nameOf,
  makeMessageId,
  formatChatTime,
  formatChatDay,
  formatListTime,
  taipeiDayKey,
  mergeMessages,
  groupByDay,
  lastReadOwnId,
  totalUnread,
  cleanChatText,
} from "../js/chat.js";
import { listConvos, listMessages, sendMessage, markRead, pushSubscribe, pushUnsubscribe, chatSocketUrl } from "../js/chat-api.js";
import { getPushPref, setPushPref, urlBase64ToUint8Array, enablePush, isIOS, isPushSupported } from "../js/push.js";
import { createChatLive } from "../js/chat-live.js";
import { canAccessRoute } from "../js/auth.js";
import { readFileSync } from "node:fs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* ---- who talks to whom ---- */
assert(chatIdentity("D", null) === "D" && chatIdentity("mitive", "marisa") === "marisa" && chatIdentity("mitive", null) === null, "identity");
assert(convosFor("D").join() === "greace,marisa,lisa" && convosFor("greace").join() === "greace" && convosFor(null).length === 0, "conversations");
assert(canOpenConvo("marisa", "marisa") && !canOpenConvo("marisa", "greace") && canOpenConvo("D", "greace"), "who may open what");
assert(peerOf("D", "greace") === "greace" && peerOf("marisa", "marisa") === "D", "peer");
assert(nameOf("greace") === "GREACE" && nameOf("D") === "D", "names");
assert(/^m_[a-z0-9]{6,}$/.test(makeMessageId()) && makeMessageId() !== makeMessageId(), "ids");
for (const name of ["chat", "chatConvo"]) assert(canAccessRoute({ name }, "mitive") && canAccessRoute({ name }, "D"), `${name} route open to everyone signed in`);

/* ---- Taipei time ---- */
const t = Date.parse("2026-12-06T21:05:00+08:00");
assert(formatChatTime(t) === "21:05", `time ${formatChatTime(t)}`);
assert(formatChatTime(Date.parse("2026-12-06T00:07:00+08:00")) === "00:07", "midnight");
assert(taipeiDayKey(Date.parse("2026-12-06T23:30:00+08:00")) === "2026-12-06" && taipeiDayKey(Date.parse("2026-12-06T16:30:00Z")) === "2026-12-07", "day key uses Taipei");
assert(formatChatDay(t, t + 3600e3) === "今天" && formatChatDay(t, t + 86400e3) === "昨天", "today / yesterday");
assert(formatChatDay(Date.parse("2026-12-04T10:00:00+08:00"), t) === "12/4（五）", formatChatDay(Date.parse("2026-12-04T10:00:00+08:00"), t));
assert(formatChatDay(Date.parse("2025-12-04T10:00:00+08:00"), t) === "2025/12/4（四）", "other year");
assert(formatListTime(t, t + 60e3) === "21:05" && formatListTime(t, t + 2 * 86400e3) !== "21:05", "list time");

/* ---- merging and grouping ---- */
const a = { id: "a", sender: "D", text: "1", createdAt: 1 };
const b = { id: "b", sender: "greace", text: "2", createdAt: 2 };
const pend = { id: "c", sender: "D", text: "3", createdAt: 3, pending: true };
const merged = mergeMessages([b, pend], [a, b]);
assert(merged.map((m) => m.id).join() === "a,b,c", "merge dedupes and sorts");
const saved = { id: "c", sender: "D", text: "3", createdAt: 4 };
assert(!mergeMessages(merged, [saved]).find((m) => m.id === "c").pending, "server copy replaces the pending one");
assert(!mergeMessages([saved], [{ ...saved, pending: true }]).find((m) => m.id === "c").pending, "a pending copy never replaces the server copy");
const days = groupByDay([{ id: "x", createdAt: Date.parse("2026-12-05T23:59:00+08:00") }, { id: "y", createdAt: Date.parse("2026-12-06T00:01:00+08:00") }], t);
assert(days.length === 2 && days[0].label === "昨天" && days[1].label === "今天", "day separators follow Taipei midnight");
assert(lastReadOwnId([a, b, { id: "d", sender: "D", createdAt: 5 }], "D", 3) === "a", "已讀 sits on my last message the peer has read");
assert(lastReadOwnId([a], "D", 0) === null, "nothing read yet");
assert(totalUnread([{ unread: 2 }, { unread: 3 }, {}]) === 5, "unread total");
assert(cleanChatText("  hi 🙂 \r\n") === "hi 🙂" && cleanChatText("   ") === "" && cleanChatText("x".repeat(1001)) === "", "text cleaning");

/* ---- API client ---- */
const seen = [];
const fetchImpl = async (url, init) => {
  seen.push({ url: String(url), method: init.method, auth: init.headers.Authorization, body: init.body ? JSON.parse(init.body) : null });
  if (String(url).includes("/convos")) return new Response(JSON.stringify({ convos: [{ id: "greace", unread: 1 }] }));
  if (init.method === "POST" && String(url).endsWith("/messages")) return new Response(JSON.stringify({ ok: true, message: { id: "m1" } }), { status: 201 });
  return new Response(JSON.stringify({ messages: [], hasMore: false, ok: true }));
};
assert((await listConvos({ token: "T", fetchImpl }))[0].id === "greace" && seen[0].auth === "Bearer T", "list conversations");
await listMessages({ token: "T", convo: "marisa", before: 123, limit: 30, fetchImpl });
assert(seen[1].url.endsWith("/chat/marisa/messages?before=123&limit=30"), seen[1].url);
assert((await sendMessage({ token: "T", convo: "greace", id: "m1", text: "hi", fetchImpl })).id === "m1" && seen[2].body.text === "hi", "send");
await markRead({ token: "T", convo: "greace", at: 99, fetchImpl });
assert(seen[3].url.endsWith("/chat/greace/read") && seen[3].body.at === 99, "read");
await pushSubscribe({ token: "T", subscription: { endpoint: "https://fcm.googleapis.com/x", keys: {} }, fetchImpl });
await pushUnsubscribe({ token: "T", endpoint: "https://fcm.googleapis.com/x", fetchImpl });
assert(seen[4].method === "POST" && seen[5].method === "DELETE" && seen[5].body.endpoint.includes("fcm"), "subscribe / unsubscribe");
let forbidden = null;
try {
  await listMessages({ token: "T", convo: "greace", fetchImpl: async () => new Response(JSON.stringify({ error: "沒有權限。" }), { status: 403 }) });
} catch (err) {
  forbidden = err;
}
assert(forbidden && forbidden.status === 403, "403 surfaces");
assert(chatSocketUrl("greace", "a.b", "https://x.workers.dev/") === "wss://x.workers.dev/chat/greace/ws?token=a.b", "socket url");

/* ---- push helpers ---- */
const mem = new Map();
const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
assert(getPushPref("greace", store) === false, "notifications default to off");
setPushPref("greace", true, store);
assert(getPushPref("greace", store) && !getPushPref("marisa", store), "per person");
setPushPref("greace", false, store);
assert(!getPushPref("greace", store), "turns off");
const key = urlBase64ToUint8Array("BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM");
assert(key.length === 65 && key[0] === 4, "VAPID key decodes to an uncompressed P-256 point");
assert(isIOS({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X)" }) && !isIOS({ userAgent: "Mozilla/5.0 (Linux; Android 14)" }), "iOS detection");
assert(!isPushSupported({ navigator: {} }), "no service worker, no push");
let unsupported = null;
try {
  await enablePush({ token: "T", identity: "greace", win: { navigator: { userAgent: "iPhone" }, matchMedia: () => ({ matches: false }) } });
} catch (err) {
  unsupported = err;
}
assert(unsupported && unsupported.message.includes("主畫面"), "iPhone outside the Home Screen gets the hint");
let denied = null;
try {
  await enablePush({ token: "T", identity: "greace", win: { navigator: { serviceWorker: {}, userAgent: "x" }, PushManager: {}, Notification: { requestPermission: async () => "denied" } } });
} catch (err) {
  denied = err;
}
assert(denied && denied.message.includes("權限"), "denied permission is explained");

/* ---- live sockets ---- */
{
  const made = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      made.push(this);
    }
    send(t) {
      this.sent.push(t);
    }
    close() {
      this.readyState = 3;
      this.onclose?.({ code: 1000 });
    }
  }
  const listeners = {};
  const doc = { visibilityState: "visible", addEventListener: (n, fn) => (listeners[n] = fn), removeEventListener: () => {} };
  const timers = [];
  const live = createChatLive({
    WebSocketImpl: FakeWS,
    doc,
    setTimeoutFn: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimeoutFn: () => {},
    setIntervalFn: (fn) => ((live._ping = fn), 1),
    clearIntervalFn: () => {},
  });
  const events = [];
  live.subscribe((e) => events.push(e));
  live.start("TOK", ["greace", "marisa"]);
  assert(made.length === 2 && made[0].url.includes("/chat/greace/ws?token=TOK") && made[1].url.includes("/chat/marisa/ws"), "one socket per conversation");
  made[0].readyState = 1;
  made[0].onopen();
  assert(live.isConnected("greace") && events.some((e) => e.type === "status" && e.connected), "connected");
  live._ping();
  assert(made[0].sent.includes("ping"), "keeps the socket alive with pings");
  made[0].onmessage({ data: JSON.stringify({ type: "message", message: { id: "x", convo: "greace", sender: "D", text: "hi", createdAt: 1 } }) });
  made[0].onmessage({ data: "pong" });
  assert(events.filter((e) => e.type === "message").length === 1 && events.at(-1).convo === "greace", "messages are emitted with their conversation");
  // dropped connection retries with backoff
  made[1].readyState = 3;
  made[1].onclose({ code: 1006 });
  assert(timers.length === 1 && timers[0].ms === 2000, "reconnects after 2 s");
  timers[0].fn();
  assert(made.length === 3 && made[2].url.includes("/chat/marisa/ws"), "reconnected");
  // background closes everything so the Worker sends pushes instead
  doc.visibilityState = "hidden";
  listeners.visibilitychange();
  assert(made.filter((w) => w.readyState === 3).length >= 2 && !live.isConnected("greace"), "closes in the background");
  doc.visibilityState = "visible";
  listeners.visibilitychange();
  const flushResume = () => {
    const pending = timers.filter((t) => t.ms === 250 && !t.done);
    pending.forEach((t) => {
      t.done = true;
      t.fn();
    });
  };
  flushResume();
  assert(made.length === 5 && events.some((e) => e.type === "resume"), "reopens on return");

  // v42: iOS may come back without visibilitychange; pageshow / focus / online count too,
  // and several of them together give exactly one resume. A silently dead socket that
  // still says OPEN is reconnected after being away.
  const winL = {};
  const docL = { visibilityState: "visible", defaultView: winL, addEventListener: (n, fn) => (winL["doc:" + n] = fn), removeEventListener: () => {} };
  winL.addEventListener = (n, fn) => (winL[n] = fn);
  winL.removeEventListener = () => {};
  const made2 = [];
  class FakeWS2 extends FakeWS {
    constructor(url) {
      super(url);
      made2.push(this);
    }
  }
  const timers2 = [];
  const live2 = createChatLive({
    WebSocketImpl: FakeWS2,
    doc: docL,
    setTimeoutFn: (fn, ms) => (timers2.push({ fn, ms }), timers2.length),
    clearTimeoutFn: (id) => {
      if (timers2[id - 1]) timers2[id - 1].done = true;
    },
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });
  const resumes = [];
  live2.subscribe((e) => e.type === "resume" && resumes.push(e));
  live2.start("TOK", ["D"]);
  made2[0].readyState = 1;
  made2[0].onopen();
  winL["doc:visibilitychange"] && (docL.visibilityState = "hidden");
  winL["doc:visibilitychange"]();
  assert(!live2.isConnected("D"), "hidden closes the socket");
  docL.visibilityState = "visible";
  winL.pageshow({ persisted: true });
  winL.focus();
  winL.online();
  timers2.filter((t) => t.ms === 250 && !t.done).forEach((t) => {
    t.done = true;
    t.fn();
  });
  assert(resumes.length === 1 && resumes[0].wasAway, "pageshow + focus + online -> one resume, marked as returning");
  assert(made2.length === 2 && live2.isConnected("D") === false, "reconnected with a fresh socket");

  // Socket silently dead (still OPEN) while away, no hidden event: pageshow alone reconnects it.
  made2[1].readyState = 1;
  made2[1].onopen();
  winL.pagehide(); // visibility still visible -> not "away"
  winL.pageshow({});
  timers2.filter((t) => t.ms === 250 && !t.done).forEach((t) => {
    t.done = true;
    t.fn();
  });
  assert(resumes.length === 2 && made2.length === 2, "pagehide without hidden does not force a reconnect");
  winL["doc:freeze"]();
  winL.focus();
  timers2.filter((t) => t.ms === 250 && !t.done).forEach((t) => {
    t.done = true;
    t.fn();
  });
  assert(resumes.length === 3 && made2.length === 3, "after a freeze, coming back replaces the possibly dead socket");
  live2.stop();
  live.stop();
  assert(!live.isConnected("greace"), "stop closes sockets");
}

/* ---- service worker ---- */
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
assert(sw.includes('"task-game-box-v51"'), "SW is v51");
assert(sw.includes('addEventListener("push"') && sw.includes("活動簽到已刷新") && sw.includes(`showNotification("遊戲"`) && sw.includes('addEventListener("notificationclick"') && sw.includes("#/chat"), "SW shows a discreet notification that opens the chat");
for (const f of ["chat.js", "chat-api.js", "chat-live.js", "chat-ui.js", "push.js"]) assert(sw.includes(`"./js/${f}"`), `${f} is precached`);

console.log("chat tests ok");
