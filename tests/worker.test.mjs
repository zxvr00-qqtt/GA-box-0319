import { DatabaseSync } from "node:sqlite";
import worker, { validateContent } from "../worker/index.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// A tiny D1 stand-in on a real in-memory SQLite, so the Worker's SQL is actually run.
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE content (id TEXT PRIMARY KEY, version INTEGER NOT NULL, published_at TEXT NOT NULL, doc TEXT NOT NULL)");
  db.exec("CREATE TABLE pin_fail (ip TEXT NOT NULL, ts INTEGER NOT NULL)");
  const prepare = (sql) => {
    let params = [];
    const stmt = {
      bind: (...args) => {
        params = args;
        return stmt;
      },
      first: async () => db.prepare(sql).get(...params) ?? null,
      run: async () => {
        db.prepare(sql).run(...params);
        return { success: true };
      },
    };
    return stmt;
  };
  return { db, prepare };
}

const seedDoc = { pools: [{ id: "a", name: "A", items: [{ id: "i1", text: "x", weight: 1 }] }], gameSettings: { wheel: { poolIds: ["a"] } } };
const d1 = fakeD1();
d1.db.prepare("INSERT INTO content (id, version, published_at, doc) VALUES ('main', 3, '2026-12-05T13:14:05+08:00', ?)").run(JSON.stringify(seedDoc));
const env = { DB: { prepare: d1.prepare }, D_PIN: "4321" };

const origin = "https://zxvr00-qqtt.github.io";
const req = (method, body, headers = {}) =>
  new Request("https://api.test/content", {
    method,
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "1.1.1.1", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

// GET is public, uncached, and shaped like content.json
let res = await worker.fetch(req("GET"), env);
let body = await res.json();
assert(res.status === 200 && body.version === 3 && body.publishedAt === "2026-12-05T13:14:05+08:00", "GET returns the stored document");
assert(body.pools[0].id === "a" && body.gameSettings.wheel.poolIds[0] === "a" && body.app === "任務遊戲盒", "GET has pools, gameSettings, app");
assert((res.headers.get("Cache-Control") || "").includes("no-store"), "GET is never cached");
assert(res.headers.get("Access-Control-Allow-Origin") === origin, "CORS allows the github.io origin");

res = await worker.fetch(new Request("https://api.test/content", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }), env);
assert(res.status === 204 && !res.headers.get("Access-Control-Allow-Origin"), "other origins get no CORS allowance");
res = await worker.fetch(new Request("https://api.test/content", { method: "OPTIONS", headers: { Origin: "http://localhost:8080" } }), env);
assert(res.headers.get("Access-Control-Allow-Origin") === "http://localhost:8080", "localhost is allowed");

// wrong PIN: rejected, nothing written
const content = { pools: [{ id: "a", name: "A", items: [{ id: "i2", text: "new", weight: 1 }] }], gameSettings: { wheel: { poolIds: ["a"] } } };
res = await worker.fetch(req("PUT", { pin: "1111", content }), env);
assert(res.status === 401, "wrong PIN is 401");
assert(d1.db.prepare("SELECT version FROM content").get().version === 3, "a wrong PIN changes nothing");
res = await worker.fetch(req("PUT", { content }), env);
assert(res.status === 401, "missing PIN is 401");

// right PIN: written, version and time bumped by the server
res = await worker.fetch(req("PUT", { pin: "4321", content, version: 99, publishedAt: "1999-01-01T00:00:00+08:00" }), env);
body = await res.json();
assert(res.status === 200 && body.ok && body.version === 4, "right PIN publishes and bumps the version");
assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(body.publishedAt) && !body.publishedAt.startsWith("1999"), "server sets publishedAt, client value is ignored");
res = await worker.fetch(req("GET"), env);
body = await res.json();
assert(body.version === 4 && body.pools[0].items[0].text === "new", "GET now serves the new content");

// validation
assert(validateContent({}) !== "" && validateContent({ pools: [], gameSettings: {} }) !== "", "validateContent rejects empty pools");
assert(validateContent(content) === "", "validateContent accepts a good document");
res = await worker.fetch(req("PUT", { pin: "4321", content: { pools: "nope", gameSettings: {} } }), env);
assert(res.status === 400, "bad content is 400 even with the right PIN");
assert(d1.db.prepare("SELECT version FROM content").get().version === 4, "bad content is not stored");

// brute-force protection: 5 failures per IP, then locked out (even for the right PIN)
const d2 = fakeD1();
d2.db.prepare("INSERT INTO content (id, version, published_at, doc) VALUES ('main', 1, 'x', ?)").run(JSON.stringify(seedDoc));
const env3 = { DB: { prepare: d2.prepare }, D_PIN: "4321" };
const t0 = Date.now();
for (let i = 0; i < 5; i += 1) {
  res = await worker.fetch(req("PUT", { pin: String(1000 + i), content }, { "CF-Connecting-IP": "9.9.9.9" }), env3);
  assert(res.status === 401, `failure ${i + 1} is 401`);
}
assert(Date.now() - t0 >= 5 * 400, "each failure is delayed");
res = await worker.fetch(req("PUT", { pin: "4321", content }, { "CF-Connecting-IP": "9.9.9.9" }), env3);
assert(res.status === 429 && Number(res.headers.get("Retry-After")) > 0, "the 6th try is locked out");
res = await worker.fetch(req("PUT", { pin: "4321", content }, { "CF-Connecting-IP": "8.8.8.8" }), env3);
assert(res.status === 200, "another IP is not locked out by one IP's failures");

// no PIN in the source
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
assert(!/\b0908\b|\b1546\b|\b1127\b/.test(src), "the Worker source has no PIN");

console.log("worker tests ok");
