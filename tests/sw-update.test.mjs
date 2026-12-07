import { readFileSync } from "node:fs";
import { APP_VERSION, versionLabel } from "../js/version.js";
import { shouldCheck, waitingWorker, createServiceWorkerUpdater, UPDATE_THROTTLE_MS, UPDATE_INTERVAL_MS } from "../js/sw-update.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(APP_VERSION === "v36" && versionLabel() === "版本 v36", "version label");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
assert(sw.includes(`const CACHE = "task-game-box-${APP_VERSION}"`), "sw.js CACHE matches APP_VERSION");
assert(sw.includes('"./js/version.js"') && sw.includes('"./js/sw-update.js"'), "version modules are precached");
const app = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
assert(app.includes("updateViaCache") || app.includes('createServiceWorkerUpdater('), "app uses the updater");
assert(app.includes("swUpdater.check()") && app.includes("function logout") && app.includes("swUpdater.start()"), "login, logout and start hook the updater");
assert(app.includes("data-app-version") && app.includes("versionLabel"), "the version is shown in the UI");

assert(shouldCheck(0, 1000), "first check is due");
assert(!shouldCheck(1000, 1000 + UPDATE_THROTTLE_MS - 1), "within a minute is throttled");
assert(shouldCheck(1000, 1000 + UPDATE_THROTTLE_MS), "after a minute is due");
assert(waitingWorker({ waiting: { id: 1 } }).id === 1 && waitingWorker({}) === null && waitingWorker(null) === null, "waiting worker");
assert(UPDATE_INTERVAL_MS === 30 * 60 * 1000, "periodical check is every 30 minutes");

/* ---- updater ---- */
function fakeReg({ waiting = null, update = async () => {} } = {}) {
  const listeners = {};
  return {
    waiting,
    installing: null,
    update,
    addEventListener: (n, fn) => {
      listeners[n] = fn;
    },
    _listeners: listeners,
  };
}

{
  const calls = [];
  const seen = [];
  const waiting = { id: "w1" };
  const reg = fakeReg({
    waiting: null,
    update: async () => {
      calls.push("update");
      reg.waiting = waiting;
    },
  });
  const nav = { serviceWorker: { register: async (url, opts) => (calls.push({ url, opts }), reg), getRegistration: async () => reg, addEventListener: () => {}, controller: { id: "old" } } };
  const vis = {};
  const doc = { visibilityState: "hidden", addEventListener: (n, fn) => (vis[n] = fn) };
  const intervals = [];
  const win = { setInterval: (fn, ms) => (intervals.push({ fn, ms }), 1), clearInterval: () => {} };
  let now = 10_000;
  const updater = createServiceWorkerUpdater({
    navigatorRef: nav,
    doc,
    win,
    now: () => now,
    onWaiting: (w) => seen.push(w),
  });
  await updater.start();
  assert(calls[0].url === "./sw.js" && calls[0].opts.updateViaCache === "none" && calls[0].opts.scope === "./", "registers with updateViaCache: none");
  assert(seen.length === 0, "no banner on first install when nothing is waiting");
  assert(intervals[0].ms === UPDATE_INTERVAL_MS, "starts a 30-minute timer");

  // A later update() finds a new worker and surfaces it.
  await updater.check();
  assert(calls.filter((c) => c === "update").length === 1 && seen[0] === waiting, "check() runs update() and shows the waiting worker");

  // Throttle: a second check within a minute must not hit the network...
  const updatesBefore = calls.filter((c) => c === "update").length;
  now += 30 * 1000;
  await updater.check();
  assert(calls.filter((c) => c === "update").length === updatesBefore, "throttled: update() skipped within a minute");
  // ...but a worker already waiting still shows the banner (resume after it was already installed).
  assert(seen.filter((w) => w === waiting).length >= 2, "already-waiting worker still shows the banner when throttled");

  // Coming back to the app runs the same path.
  now += UPDATE_THROTTLE_MS;
  doc.visibilityState = "visible";
  vis.visibilitychange();
  await new Promise((r) => setTimeout(r, 0));
  assert(calls.filter((c) => c === "update").length === updatesBefore + 1, "visibilitychange to visible runs update()");

  // Staying hidden does not.
  now += UPDATE_THROTTLE_MS;
  doc.visibilityState = "hidden";
  const n = calls.filter((c) => c === "update").length;
  vis.visibilitychange();
  await new Promise((r) => setTimeout(r, 0));
  assert(calls.filter((c) => c === "update").length === n, "hidden does not check");

  updater.stop();
}

{
  // Resume with a worker already waiting, and update() is a no-op (already fetched).
  const seen = [];
  const waiting = { id: "already" };
  const reg = fakeReg({ waiting, update: async () => {} });
  let now = 1;
  const updater = createServiceWorkerUpdater({
    navigatorRef: { serviceWorker: { register: async () => reg, addEventListener: () => {}, controller: {} } },
    doc: { addEventListener: () => {} },
    win: { setInterval: () => 0 },
    now: () => now,
    onWaiting: (w) => seen.push(w),
  });
  await updater.start();
  assert(seen[0] === waiting, "banner appears if a worker is already waiting at start");
  now += 10;
  await updater.check();
  assert(seen.length >= 2 && seen.at(-1) === waiting, "banner appears again on resume when waiting is already present");
}

console.log("sw-update tests ok");
