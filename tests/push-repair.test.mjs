import { pushPrefKey, repairPush } from "../js/push.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function mem(entries = {}) {
  const m = new Map(Object.entries(entries));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
// repairPush uses the module's own storage (localStorage); provide one.
const ls = mem();
globalThis.localStorage = ls;

function fakeWin({ permission = "granted", sub = null, supported = true } = {}) {
  const state = { sub, subscribed: 0 };
  const reg = {
    pushManager: {
      getSubscription: async () => state.sub,
      subscribe: async () => {
        state.subscribed++;
        state.sub = { endpoint: "https://push.example/new", toJSON: () => ({ endpoint: "https://push.example/new" }) };
        return state.sub;
      },
    },
  };
  const win = { navigator: { serviceWorker: { ready: Promise.resolve(reg) } }, Notification: { permission }, PushManager: function () {} };
  if (!supported) delete win.PushManager;
  return { win, state };
}
function fakeApi() {
  const calls = [];
  return { calls, pushKey: async () => "BAAA", pushSubscribe: async (x) => calls.push(x) };
}

// pref off → skip
ls.removeItem(pushPrefKey("marisa"));
let { win } = fakeWin();
assert((await repairPush({ token: "t", identity: "marisa", win, api: fakeApi() })) === "skip", "pref off → skip");

ls.setItem(pushPrefKey("marisa"), "on");
// subscription present → ok, re-registered
let f = fakeWin({ sub: { endpoint: "https://push.example/old", toJSON: () => ({ endpoint: "https://push.example/old" }) } });
let api = fakeApi();
assert((await repairPush({ token: "t", identity: "marisa", win: f.win, api })) === "ok" && f.state.subscribed === 0 && api.calls.length === 1, "existing subscription kept and synced");

// subscription gone, permission granted → resubscribe
f = fakeWin({ sub: null });
api = fakeApi();
assert((await repairPush({ token: "t", identity: "marisa", win: f.win, api })) === "resubscribed" && f.state.subscribed === 1, "missing subscription restored");
assert(api.calls[0].subscription.endpoint === "https://push.example/new", "new subscription sent to Worker");

// permission reset → reset, pref cleared
for (const permission of ["default", "denied"]) {
  ls.setItem(pushPrefKey("marisa"), "on");
  f = fakeWin({ permission });
  assert((await repairPush({ token: "t", identity: "marisa", win: f.win, api: fakeApi() })) === "reset", `permission ${permission} → reset`);
  assert(ls.getItem(pushPrefKey("marisa")) === null, "pref cleared after reset");
}

// unsupported → skip
ls.setItem(pushPrefKey("D"), "on");
f = fakeWin({ supported: false });
assert((await repairPush({ token: "t", identity: "D", win: f.win, api: fakeApi() })) === "skip", "unsupported → skip");
assert((await repairPush({ token: "", identity: "D", win: f.win, api: fakeApi() })) === "skip", "no token → skip");
console.log("push-repair.test.mjs ok");
