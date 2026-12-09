import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker, { validateContent, signToken } from "../worker/index.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// A tiny D1 stand-in on a real in-memory SQLite, so the Worker's SQL actually runs.
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE content (id TEXT PRIMARY KEY, version INTEGER NOT NULL, published_at TEXT NOT NULL, doc TEXT NOT NULL)");
  db.exec("CREATE TABLE pin_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL)");
  db.exec(
    "CREATE TABLE wishes (id TEXT PRIMARY KEY, player TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, fulfilled INTEGER NOT NULL DEFAULT 0, fulfilled_at INTEGER)"
  );
  const prepare = (sql) => {
    let params = [];
    const stmt = {
      bind: (...args) => {
        params = args;
        return stmt;
      },
      first: async () => db.prepare(sql).get(...params) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...params) }),
      run: async () => {
        db.prepare(sql).run(...params);
        return { success: true };
      },
    };
    return stmt;
  };
  return { db, prepare };
}

const docFor = (label) => ({
  pools: [{ id: "truth", name: "真心話", items: [{ id: "i1", text: label, weight: 1 }] }],
  gameSettings: { wheel: { poolIds: ["truth"] } },
});

function makeEnv() {
  const d1 = fakeD1();
  const seed = d1.db.prepare("INSERT INTO content (id, version, published_at, doc) VALUES (?, ?, '2026-12-05T13:14:05+08:00', ?)");
  seed.run("main", 8, JSON.stringify(docFor("legacy")));
  seed.run("greace", 8, JSON.stringify(docFor("greace-seed")));
  seed.run("marisa", 8, JSON.stringify(docFor("marisa-seed")));
  return { d1, env: { DB: { prepare: d1.prepare }, D_PIN: "4321", GREACE_PIN: "1111", MARISA_PIN: "2222",
  LISA_PIN: "3333", TOKEN_KEY: "unit-test-key" } };
}

const origin = "https://zxvr00-qqtt.github.io";
let ipCounter = 10;
function call(env, method, path, { token, pin, body, ip = "1.1.1.1", headers = {} } = {}) {
  const h = { Origin: origin, "CF-Connecting-IP": ip, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (pin != null) h["X-Pin"] = pin;
  if (body !== undefined) h["Content-Type"] = "application/json";
  return worker.fetch(
    new Request(`https://api.test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }),
    env
  );
}
async function login(env, role, pin, ip = "1.1.1.1") {
  const res = await call(env, "POST", "/login", { body: { role, pin }, ip });
  return { res, data: await res.json() };
}

const { d1, env } = makeEnv();

// ---- legacy public copy is frozen and still readable
let res = await call(env, "GET", "/content");
let body = await res.json();
assert(res.status === 200 && body.pools[0].items[0].text === "legacy" && body.version === 8, "legacy GET /content serves the frozen main row");
assert((res.headers.get("Cache-Control") || "").includes("no-store"), "never cached");
assert(res.headers.get("Access-Control-Allow-Origin") === origin, "CORS allows the github.io origin");
res = await call(env, "PUT", "/content", { body: { pin: "4321", content: docFor("x") } });
assert(res.status === 410, "legacy PUT without a player is refused");

res = await worker.fetch(new Request("https://api.test/content", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }), env);
assert(res.status === 204 && !res.headers.get("Access-Control-Allow-Origin"), "other origins get no CORS allowance");
res = await worker.fetch(new Request("https://api.test/content", { method: "OPTIONS", headers: { Origin: "http://localhost:8080" } }), env);
assert(res.headers.get("Access-Control-Allow-Origin") === "http://localhost:8080", "localhost is allowed");
assert((res.headers.get("Access-Control-Allow-Headers") || "").includes("Authorization"), "Authorization is an allowed header");

// ---- login: the PIN decides who you are
let r = await login(env, "D", "4321");
assert(r.res.status === 200 && r.data.role === "D" && r.data.player === null && r.data.token, "D logs in with D_PIN");
const tokD = r.data.token;
r = await login(env, "mitive", "1111");
assert(r.res.status === 200 && r.data.player === "greace" && r.data.name === "GREACE", "PIN 1111 under mitive is GREACE");
const tokG = r.data.token;
r = await login(env, "mitive", "2222");
assert(r.data.player === "marisa" && r.data.name === "MARISA", "the other PIN is MARISA");
const tokM = r.data.token;
r = await login(env, "mitive", "3333");
assert(r.data.player === "lisa" && r.data.name === "LISA", "v45: LISA's PIN under mitive is LISA");
const tokL = r.data.token;
assert((await login(env, "D", "1111")).res.status === 401, "a player PIN does not log in as D");
assert((await login(env, "mitive", "4321")).res.status === 401, "D's PIN does not log in as a player");
assert((await login(env, "mitive", "0000")).res.status === 401, "wrong PIN is 401");
assert((await login(env, "nobody", "1111")).res.status === 400, "unknown role is 400");
assert(JSON.stringify(r.data).includes("2222") === false, "login response does not echo the PIN");

// ---- content reads: per player and gated
res = await call(env, "GET", "/content?player=greace");
assert(res.status === 401, "player content needs a login");
res = await call(env, "GET", "/content?player=greace", { token: tokG });
body = await res.json();
assert(res.status === 200 && body.pools[0].items[0].text === "greace-seed" && body.player === "greace", "GREACE reads her own content");
res = await call(env, "GET", "/content", { token: tokG });
assert((await res.json()).pools[0].items[0].text === "greace-seed", "a player without ?player gets her own");
res = await call(env, "GET", "/content?player=marisa", { token: tokG });
assert(res.status === 403, "GREACE cannot read MARISA's content");
res = await call(env, "GET", "/content?player=marisa", { token: tokD });
assert((await res.json()).pools[0].items[0].text === "marisa-seed", "D reads any player's content");
res = await call(env, "GET", "/content?player=greace", { pin: "2222" });
assert(res.status === 403, "an X-Pin header is verified server-side too");
res = await call(env, "GET", "/content?player=greace", { pin: "1111" });
assert(res.status === 200, "own PIN header works");
res = await call(env, "GET", "/content?player=greace", { token: tokG + "x" });
assert(res.status === 401, "tampered token is rejected");
res = await call(env, "GET", "/content?player=nobody", { token: tokD });
assert(res.status === 404, "unknown player is 404");
res = await call(env, "GET", "/content?player=lisa", { token: tokG });
assert(res.status === 403, "v45: GREACE cannot read LISA's content");
res = await call(env, "GET", "/content?player=greace", { token: tokL });
assert(res.status === 403, "v45: LISA cannot read GREACE's content");
res = await call(env, "GET", "/content?player=lisa", { token: tokD });
assert(res.status === 404, "v45: LISA has no content until it is seeded");

// ---- content writes: D only, one player at a time, versions per player
res = await call(env, "PUT", "/content?player=greace", { token: tokG, body: { content: docFor("hack") } });
assert(res.status === 403, "a player cannot write content");
const edited = docFor("greace-edit");
res = await call(env, "PUT", "/content?player=greace", { token: tokD, body: { content: edited, version: 99, publishedAt: "1999" } });
body = await res.json();
assert(res.status === 200 && body.version === 9 && body.player === "greace" && !body.publishedAt.startsWith("1999"), "D writes GREACE; the server picks version and time");
assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(body.publishedAt), "Taipei timestamp");
res = await call(env, "GET", "/content?player=greace", { token: tokG });
assert((await res.json()).pools[0].items[0].text === "greace-edit", "GREACE sees the edit");
res = await call(env, "GET", "/content?player=marisa", { token: tokM });
body = await res.json();
assert(body.pools[0].items[0].text === "marisa-seed" && body.version === 8, "MARISA's content and version are untouched");
assert(d1.db.prepare("SELECT doc FROM content WHERE id='main'").get().doc.includes("legacy"), "legacy row untouched");
res = await call(env, "PUT", "/content?player=marisa", { token: tokD, body: { content: docFor("marisa-edit") } });
assert((await res.json()).version === 9, "versions count per player");
res = await call(env, "PUT", "/content?player=greace", { token: tokD, body: { content: { pools: "nope", gameSettings: {} } } });
assert(res.status === 400, "bad content is 400");
assert(validateContent({}) !== "" && validateContent(docFor("a")) === "", "validateContent");

// ---- wishes
res = await call(env, "GET", "/wishes");
assert(res.status === 401, "wishes need a login");
res = await call(env, "POST", "/wishes", { token: tokG, body: { text: "  想學做提拉米蘇  ", id: "w_g1" } });
body = await res.json();
assert(res.status === 201 && body.wish.player === "greace" && body.wish.role === "greace" && body.wish.text === "想學做提拉米蘇", "GREACE adds a wish, authored by her");
res = await call(env, "POST", "/wishes", { token: tokG, body: { text: "再來一個", id: "w_g2", role: "D", player: "greace" } });
assert((await res.json()).wish.role === "greace", "a player cannot claim D authorship");
res = await call(env, "POST", "/wishes", { token: tokG, body: { text: "偷放進別人的", player: "marisa" } });
assert(res.status === 403, "GREACE cannot write into MARISA's list");
res = await call(env, "POST", "/wishes", { token: tokG, body: { text: "  ", id: "blank" } });
assert(res.status === 400, "blank wish is 400");
res = await call(env, "POST", "/wishes", { token: tokG, body: { text: "想學做提拉米蘇", id: "w_g1" } });
body = await res.json();
assert(res.status === 200 && body.existed === true, "re-sending the same id is idempotent");
res = await call(env, "POST", "/wishes", { token: tokG, body: { text: "舊願望", id: "w_old", createdAt: 1700000000000 } });
assert((await res.json()).wish.createdAt === 1700000000000, "migration keeps the original time");

res = await call(env, "GET", "/wishes", { token: tokM });
body = await res.json();
assert(res.status === 200 && body.player === "marisa" && body.wishes.length === 0, "MARISA sees none of GREACE's wishes");
res = await call(env, "GET", "/wishes?player=greace", { token: tokM });
assert(res.status === 403, "MARISA cannot ask for GREACE's wishes");
res = await call(env, "GET", "/wishes?player=all", { token: tokM });
assert(res.status === 403, "a player cannot ask for everything");
res = await call(env, "GET", "/wishes", { token: tokG });
body = await res.json();
assert(body.wishes.length === 3 && body.wishes[0].id === "w_g2", "GREACE sees her own, newest first");
res = await call(env, "GET", "/wishes", { token: tokD });
body = await res.json();
assert(body.players.greace.length === 3 && body.players.marisa.length === 0, "D sees both players' lists");
res = await call(env, "GET", "/wishes?player=greace", { token: tokD });
assert((await res.json()).wishes.length === 3, "D can ask for one player");

res = await call(env, "POST", "/wishes", { token: tokD, body: { text: "D 幫 MARISA 許的", player: "marisa", id: "w_d1" } });
assert((await res.json()).wish.role === "D", "D can add a wish to a player's list");
res = await call(env, "POST", "/wishes", { token: tokD, body: { text: "沒指定玩家" } });
assert(res.status === 400, "D must name the player");
res = await call(env, "POST", "/wishes", { token: tokM, body: { text: "撞編號", id: "w_g1" } });
assert(res.status === 409, "an id used by another player's wish is refused");

res = await call(env, "PATCH", "/wishes/w_g1", { token: tokG, body: { fulfilled: true } });
assert(res.status === 403, "a player cannot mark 已實現");
res = await call(env, "PATCH", "/wishes/w_g1", { token: tokD, body: { fulfilled: true } });
body = await res.json();
assert(res.status === 200 && body.wish.fulfilled === true && body.wish.fulfilledAt > 0, "D marks 已實現");
res = await call(env, "PATCH", "/wishes/w_g1", { token: tokD, body: { fulfilled: false } });
assert((await res.json()).wish.fulfilled === false, "D can undo it");
res = await call(env, "PATCH", "/wishes/missing", { token: tokD, body: { fulfilled: true } });
assert(res.status === 404, "PATCH on a missing wish is 404");

res = await call(env, "DELETE", "/wishes/w_g1", { token: tokM });
assert(res.status === 404, "MARISA cannot delete (or probe) GREACE's wish");
assert(d1.db.prepare("SELECT COUNT(*) AS n FROM wishes WHERE id='w_g1'").get().n === 1, "it is still there");
res = await call(env, "DELETE", "/wishes/w_d1", { token: tokM });
assert(res.status === 403, "a player cannot delete a wish D made in her list");
res = await call(env, "DELETE", "/wishes/w_g1", { token: tokG });
assert(res.status === 200, "a player deletes her own wish");
res = await call(env, "DELETE", "/wishes/w_g2", { token: tokD });
assert(res.status === 200, "D deletes any wish");
res = await call(env, "DELETE", "/wishes/w_d1", { token: tokD });
res = await call(env, "DELETE", "/wishes/w_old", { token: tokD });
assert(d1.db.prepare("SELECT COUNT(*) AS n FROM wishes").get().n === 0, "all test wishes cleaned up");

// ---- tokens
const stale = await signToken(env, "greace", Date.now() - 200 * 24 * 60 * 60 * 1000);
res = await call(env, "GET", "/content?player=greace", { token: stale });
assert(res.status === 401, "an expired token is rejected");
const rotated = { ...env, GREACE_PIN: "9999" };
res = await call(env, "GET", "/content?player=greace", { token: tokG });
assert(res.status === 200, "token valid under the current PIN");
res = await worker.fetch(new Request("https://api.test/content?player=greace", { headers: { Authorization: `Bearer ${tokG}`, Origin: origin } }), rotated);
assert(res.status === 401, "changing a PIN invalidates its old tokens");
res = await worker.fetch(new Request("https://api.test/content?player=greace", { headers: { Authorization: `Bearer ${tokG}`, Origin: origin } }), { ...env, TOKEN_KEY: "other" });
assert(res.status === 401, "a token signed with another key is rejected");

// ---- brute force: 5 failures per IP, then 429 even for the right PIN
const t0 = Date.now();
for (let i = 0; i < 5; i += 1) {
  assert((await login(env, "mitive", String(5000 + i), "9.9.9.9")).res.status === 401, `failure ${i + 1} is 401`);
}
assert(Date.now() - t0 >= 5 * 400, "each failure is delayed");
const locked = await login(env, "mitive", "1111", "9.9.9.9");
assert(locked.res.status === 429 && Number(locked.res.headers.get("Retry-After")) > 0, "6th try is locked out");
res = await call(env, "GET", "/content?player=greace", { pin: "1111", ip: "9.9.9.9" });
assert(res.status === 429, "the lockout also covers X-Pin requests");
res = await call(env, "GET", "/content?player=greace", { token: tokG, ip: "9.9.9.9" });
assert(res.status === 200, "a valid token still works from a locked-out IP");
assert((await login(env, "mitive", "1111", "8.8.8.8")).res.status === 200, "another IP is unaffected");

// ---- no PIN or key in the source
const src = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
assert(!/["'`]\d{4}["'`]/.test(src), "the Worker source has no 4-digit PIN literal");

console.log("worker tests ok");
