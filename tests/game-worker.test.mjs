import { DatabaseSync } from "node:sqlite";
import worker, { signToken } from "../worker/index.js";
import {
  GameRoom,
  GameError,
  applyAction,
  contextFromContent,
  createInvite,
  refreshMatch,
  resultLine,
  viewFor,
  INVITE_TTL_MS,
  IDLE_TTL_MS,
} from "../worker/game.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function throwsStatus(fn, status, msg) {
  try {
    fn();
  } catch (err) {
    assert(err instanceof GameError && err.status === status, `${msg}: got ${err.status} ${err.message}`);
    return;
  }
  throw new Error(`${msg}: did not throw`);
}
/** random() that yields the given die faces in order (1..6), then keeps returning 0.5. */
function dice(...faces) {
  const q = [...faces];
  return () => (q.length ? (q.shift() - 1) / 6 + 0.01 : 0.5);
}

const content = {
  pools: [
    { id: "penalty", name: "處罰", items: [{ id: "p1", text: "做十個深蹲", weight: 1 }] },
    { id: "exercise", name: "運動", items: [{ id: "e1", text: "跳繩一分鐘", weight: 1 }] },
  ],
  gameSettings: { dice: { poolIds: ["exercise"], liar: { wild: true, zhai: true, minCount: 2, penaltyPoolIds: ["penalty"] } } },
};
const ctx = contextFromContent(content);
assert(ctx.liarPenalty[0].text === "做十個深蹲" && ctx.comparePenalty[0].text === "跳繩一分鐘", "context picks penalty items from the player's own pools");
assert(contextFromContent({}).liarSettings.minCount === 2 && contextFromContent(null).liarPenalty.length === 0, "defaults with no content");

/* ---------------- 吹牛: a whole round ---------------- */
const t0 = 1_800_000_000_000;
let m = createInvite(null, { convo: "greace", by: "D", kind: "liar", now: t0 });
assert(m.status === "invited" && m.inviter === "D", "invite");
throwsStatus(() => createInvite(m, { convo: "greace", by: "greace", kind: "liar", now: t0 + 1 }), 409, "second invite while one is open");
throwsStatus(() => applyAction(m, { by: "D", action: "accept", context: ctx, now: t0 + 1 }), 409, "inviter cannot accept own invite");
throwsStatus(() => applyAction(m, { by: "marisa", action: "accept", context: ctx, now: t0 + 1 }), 403, "MARISA is not in this match");
throwsStatus(() => applyAction(m, { by: "greace", action: "bid", bid: { count: 2, face: 3 }, now: t0 + 1 }), 409, "no bids before accepting");

// D: 2 2 3 1 6   GREACE: 5 5 5 4 1
({ match: m } = applyAction(m, { by: "greace", action: "accept", context: ctx, random: dice(2, 2, 3, 1, 6, 5, 5, 5, 4, 1), now: t0 + 2 }));
assert(m.status === "playing" && m.round.turn === "D", "inviter's seat starts the first round");
const vD = viewFor(m, "D", t0 + 2);
const vG = viewFor(m, "greace", t0 + 2);
assert(vD.myDice.join() === "2,2,3,1,6" && vG.myDice.join() === "5,5,5,4,1", "each sees their own dice");
for (const v of [vD, vG]) {
  assert(v.oppDice === undefined && v.result === undefined && !("hands" in v) && !("round" in v) && !("context" in v), "no opponent dice, round or penalty list in a mid-round view");
}
assert(!JSON.stringify(vG).includes("[2,2,3,1,6]") && !JSON.stringify(vG).includes('"2,2,3,1,6"'), "GREACE's payload has no trace of D's hand");
assert(!JSON.stringify(vD).includes("[5,5,5,4,1]"), "D's payload has no trace of GREACE's hand");
assert(vD.turn === "D" && vG.turn === "D" && vG.opponent === "D" && vD.opponent === "greace", "both see whose turn it is");

throwsStatus(() => applyAction(m, { by: "greace", action: "bid", bid: { count: 3, face: 5 }, now: t0 + 3 }), 409, "not GREACE's turn");
throwsStatus(() => applyAction(m, { by: "D", action: "open", now: t0 + 3 }), 409, "cannot open before any bid");
throwsStatus(() => applyAction(m, { by: "D", action: "bid", bid: { count: 1, face: 3 }, now: t0 + 3 }), 400, "opening bid below the minimum");
({ match: m } = applyAction(m, { by: "D", action: "bid", bid: { count: 3, face: 2 }, now: t0 + 4 }));
throwsStatus(() => applyAction(m, { by: "greace", action: "bid", bid: { count: 3, face: 2 }, now: t0 + 5 }), 400, "bid must raise");
({ match: m } = applyAction(m, { by: "greace", action: "bid", bid: { count: 4, face: 5 }, now: t0 + 5 }));
assert(viewFor(m, "D", t0 + 5).bids.map((b) => `${b.by}:${b.count}x${b.face}`).join() === "D:3x2,greace:4x5", "bid history uses names");
let line;
({ match: m, line } = applyAction(m, { by: "D", action: "open", random: () => 0, now: t0 + 6 }));
// 5s: GREACE 5,5,5 + wild 1s (D's 1 and GREACE's 1) = 5 >= 4, so GREACE (the bidder) wins.
assert(m.status === "finished" && m.round.result.actual === 5 && m.round.result.winner === "mitive", "server counts with 1s wild");
assert(line === "🎲 吹牛：D 輸了" && resultLine(m) === line, "chat result line");
const rD = viewFor(m, "D", t0 + 6);
const rG = viewFor(m, "greace", t0 + 6);
assert(rD.oppDice.join() === "5,5,5,4,1" && rG.oppDice.join() === "2,2,3,1,6", "reveal shows both hands");
assert(rD.result.loser === "D" && rG.result.winner === "greace" && rD.result.actual === 5, "reveal result in names");
assert(rD.penalty === "做十個深蹲", "loser penalty from GREACE's penalty pool");
assert(rG.tally.me === 1 && rD.tally.opp === 1 && rD.tally.rounds === 1, "tally");
assert(rD.result.myMarks.length === 5 && rD.result.oppMarks.filter(Boolean).length === 4, "marks for the reveal");
throwsStatus(() => applyAction(m, { by: "greace", action: "bid", bid: { count: 5, face: 5 }, now: t0 + 7 }), 409, "no bids after the reveal");

({ match: m } = applyAction(m, { by: "greace", action: "rematch", context: ctx, random: dice(6, 6, 6, 6, 6, 2, 2, 2, 2, 2), now: t0 + 8 }));
assert(m.status === "playing" && m.roundNo === 2 && m.round.turn === "D" && m.round.bids.length === 0, "rematch: the loser opens");
assert(viewFor(m, "greace", t0 + 8).oppDice === undefined, "rematch hides dice again");

// Leaving mid-round never reveals the opponent's dice.
({ match: m } = applyAction(m, { by: "D", action: "leave", now: t0 + 9 }));
assert(m.status === "abandoned" && viewFor(m, "greace", t0 + 9).oppDice === undefined, "abandoned keeps dice hidden");

/* ---------------- 比大小 ---------------- */
let c = createInvite(m, { convo: "greace", by: "greace", kind: "compare", now: t0 + 10 });
assert(c.inviter === "greace" && c.options.handRank === false, "GREACE may invite after the last match ended");
({ match: c } = applyAction(c, { by: "D", action: "accept", options: { handRank: true, aceKill: true }, context: ctx, now: t0 + 11 }));
assert(c.options.handRank && c.options.aceKill, "D's 比大小 rules apply when D accepts");
({ match: c } = applyAction(c, { by: "greace", action: "roll", random: dice(4, 4, 4), now: t0 + 12 }));
throwsStatus(() => applyAction(c, { by: "greace", action: "roll", now: t0 + 13 }), 409, "one roll each");
let cD = viewFor(c, "D", t0 + 12);
assert(cD.myDice === null && cD.oppRolled === true && cD.oppDice === undefined && !JSON.stringify(cD).includes("[4,4,4]"), "D knows GREACE rolled but not what");
assert(viewFor(c, "greace", t0 + 12).myDice.join() === "4,4,4", "GREACE sees her own roll");
({ match: c, line } = applyAction(c, { by: "D", action: "roll", random: dice(6, 6, 5), now: t0 + 14 }));
assert(c.status === "finished" && line === "🎲 比大小：D 輸了", "豹子 beats a pair with 牌型優先");
cD = viewFor(c, "D", t0 + 14);
assert(cD.oppDice.join() === "4,4,4" && cD.result.loser === "D" && cD.result.oppLabel === "豹子 4" && cD.penalty === "跳繩一分鐘", "compare reveal and penalty");
({ match: c } = applyAction(c, { by: "D", action: "rematch", options: { handRank: false, aceKill: false }, context: ctx, now: t0 + 15 }));
({ match: c } = applyAction(c, { by: "D", action: "roll", random: dice(1, 2, 3), now: t0 + 16 }));
({ match: c, line } = applyAction(c, { by: "greace", action: "roll", random: dice(3, 2, 1), now: t0 + 17 }));
assert(line === "🎲 比大小：平手" && viewFor(c, "D", t0 + 17).result.outcome === "draw" && !viewFor(c, "D", t0 + 17).penalty, "draw, no penalty");

/* ---------------- invites, timeouts ---------------- */
let i = createInvite(null, { convo: "marisa", by: "marisa", kind: "liar", now: t0 });
throwsStatus(() => applyAction(i, { by: "marisa", action: "decline", now: t0 + 1 }), 409, "inviter cannot decline");
assert(applyAction(i, { by: "D", action: "decline", now: t0 + 1 }).match.status === "declined", "D declines");
assert(applyAction(i, { by: "marisa", action: "cancel", now: t0 + 1 }).match.status === "cancelled", "MARISA cancels");
assert(refreshMatch(i, t0 + INVITE_TTL_MS + 1).status === "expired", "invites expire");
assert(createInvite(i, { convo: "marisa", by: "D", kind: "compare", now: t0 + INVITE_TTL_MS + 1 }).status === "invited", "a new invite replaces an expired one");
throwsStatus(() => applyAction(i, { by: "D", action: "accept", context: ctx, now: t0 + INVITE_TTL_MS + 1 }), 409, "expired invite cannot be accepted");
let idle = applyAction(i, { by: "D", action: "accept", context: ctx, now: t0 + 5 }).match;
assert(refreshMatch(idle, t0 + 5 + IDLE_TTL_MS + 1).status === "abandoned", "idle matches are abandoned");
throwsStatus(() => createInvite(null, { convo: "greace", by: "D", kind: "roulette", now: t0 }), 400, "unknown game");

/* ---------------- Durable Object + routes ---------------- */
const db = new DatabaseSync(":memory:");
for (const sql of [
  "CREATE TABLE chat_messages (id TEXT PRIMARY KEY, convo TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'text', meta TEXT)",
  "CREATE TABLE chat_reads (convo TEXT NOT NULL, reader TEXT NOT NULL, last_read_at INTEGER NOT NULL, PRIMARY KEY (convo, reader))",
  "CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, identity TEXT NOT NULL, p256dh TEXT, auth TEXT, created_at INTEGER NOT NULL, last_status INTEGER, last_at INTEGER)",
  "CREATE TABLE content (id TEXT PRIMARY KEY, version INTEGER, published_at INTEGER, doc TEXT)",
  "CREATE TABLE pin_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL)",
]) db.exec(sql);
db.prepare("INSERT INTO content (id, version, published_at, doc) VALUES (?, 1, 0, ?)").run("greace", JSON.stringify(content));
const D1 = {
  prepare: (sql) => {
    let params = [];
    const stmt = {
      bind: (...a) => ((params = a), stmt),
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params) }),
      run: async () => (db.prepare(sql).run(...params), { success: true }),
    };
    return stmt;
  },
};
// Each room is a real GameRoom with in-memory storage and fake sockets that record what they receive.
const rooms = new Map();
const sockets = { greace: [], marisa: [] };
function fakeSocket(who) {
  const got = [];
  return { got, deserializeAttachment: () => ({ who }), send: (t) => got.push(JSON.parse(t)) };
}
sockets.greace.push(fakeSocket("D"), fakeSocket("greace"));
const GAME = {
  idFromName: (n) => n,
  get: (id) => {
    if (!rooms.has(id)) {
      const store = new Map();
      const roomCtx = {
        storage: { get: async (k) => structuredClone(store.get(k)), put: async (k, v) => void store.set(k, structuredClone(v)), delete: async (k) => void store.delete(k) },
        getWebSockets: () => sockets[id] || [],
        acceptWebSocket: () => {},
      };
      rooms.set(id, new GameRoom(roomCtx, {}));
    }
    const room = rooms.get(id);
    return { fetch: (url, init) => room.fetch(url instanceof Request ? url : new Request(url, init)) };
  },
};
const chatSent = [];
const env = {
  DB: D1,
  GAME,
  CHAT: { idFromName: (n) => n, get: () => ({ fetch: async (u, init) => (chatSent.push(JSON.parse(init.body)), new Response(JSON.stringify({ online: ["D", "greace"] }))) }) },
  D_PIN: "4321",
  GREACE_PIN: "1111",
  MARISA_PIN: "2222",
  LISA_PIN: "3333",
  TOKEN_KEY: "unit-test-key",
};
const tok = { D: await signToken(env, "D"), greace: await signToken(env, "greace"), marisa: await signToken(env, "marisa") };
async function call(method, path, { as, body, headers = {} } = {}) {
  const h = { Origin: "https://zxvr00-qqtt.github.io", ...headers };
  if (as) h.Authorization = `Bearer ${tok[as]}`;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, data: await res.json().catch(() => null) };
}

assert((await call("GET", "/game/greace")).status === 401, "needs login");
assert((await call("GET", "/game/greace", { as: "D" })).data.game.status === "none", "no match yet");
for (const [as, convo] of [["marisa", "greace"], ["greace", "marisa"]]) {
  assert((await call("GET", `/game/${convo}`, { as })).status === 403, `${as} cannot see ${convo}'s game`);
  assert((await call("POST", `/game/${convo}/invite`, { as, body: { kind: "liar" } })).status === 403, `${as} cannot invite in ${convo}`);
  assert((await call("POST", `/game/${convo}/action`, { as, body: { action: "accept" } })).status === 403, `${as} cannot join ${convo}`);
}
const wsBad = await call("GET", `/game/greace/ws?token=${tok.marisa}`, { headers: { Upgrade: "websocket" } });
assert(wsBad.status === 403, "MARISA's socket to GREACE's game is refused");
assert((await call("GET", `/game/greace/ws?token=nope`, { headers: { Upgrade: "websocket" } })).status === 401, "bad token socket");
assert((await call("GET", "/game/nobody", { as: "D" })).status === 404, "unknown pair");

const inv = await call("POST", "/game/greace/invite", { as: "D", body: { kind: "liar" } });
assert(inv.status === 200 && inv.data.game.status === "invited", "D invites GREACE over HTTP");
assert(db.prepare("SELECT text, sender FROM chat_messages").all().some((r) => r.text === "🎲 邀請對戰：骰鐘吹牛" && r.sender === "D"), "invite card posted into the chat");
assert(chatSent.some((e) => e.type === "message" && e.message.text.startsWith("🎲 邀請對戰")), "invite fanned out to the chat sockets");
assert((await call("POST", "/game/greace/invite", { as: "greace", body: { kind: "compare" } })).status === 409, "one open match per pair");
const acc = await call("POST", "/game/greace/action", { as: "greace", body: { action: "accept" } });
assert(acc.status === 200 && acc.data.game.status === "playing" && acc.data.game.myDice.length === 5, "GREACE accepts and gets her dice");
const [sockD, sockG] = sockets.greace;
const lastD = sockD.got.at(-1).game;
const lastG = sockG.got.at(-1).game;
assert(lastD.myDice.join() !== undefined && lastD.oppDice === undefined && lastG.oppDice === undefined, "sockets get per-player views");
assert(!JSON.stringify(sockG.got).includes(JSON.stringify(lastD.myDice)) || lastD.myDice.join() === lastG.myDice.join(), "GREACE's socket never got D's hand");
assert(lastD.settings.minCount === 2 && lastD.turn === "D", "settings from GREACE's content, D (inviter) starts");
assert((await call("POST", "/game/greace/action", { as: "greace", body: { action: "bid", bid: { count: 3, face: 4 } } })).status === 409, "turn enforced over HTTP");
assert((await call("POST", "/game/greace/action", { as: "D", body: { action: "bid", bid: { count: 2, face: 3 } } })).status === 200, "D bids");
const opened = await call("POST", "/game/greace/action", { as: "greace", body: { action: "open" } });
assert(opened.status === 200 && opened.data.game.status === "finished" && opened.data.game.oppDice.length === 5, "GREACE opens and sees D's dice");
const resultRow = db.prepare("SELECT text, sender FROM chat_messages WHERE text LIKE '🎲 吹牛：%'").get();
assert(resultRow && /^🎲 吹牛：(D|GREACE) 輸了$/.test(resultRow.text) && resultRow.sender === "greace", "result line in the chat");
assert(sockD.got.at(-1).game.status === "finished" && sockD.got.at(-1).game.oppDice.length === 5, "D's socket gets the reveal");
const re = await call("POST", "/game/greace/action", { as: "D", body: { action: "rematch" } });
assert(re.status === 200 && re.data.game.status === "playing" && re.data.game.roundNo === 2, "rematch over HTTP");

assert((await call("DELETE", "/game/greace", { as: "greace" })).status === 403, "only D may clear");
assert((await call("DELETE", "/game/greace", { as: "D" })).status === 200, "D clears");
assert((await call("GET", "/game/greace", { as: "greace" })).data.game.status === "none", "cleared");
assert(sockG.got.at(-1).game.status === "none", "sockets hear the clear");

console.log("game worker tests ok");
