import { createContentSync, syncLabel, SYNC_DEBOUNCE_MS } from "../js/sync.js";
import { store, onPublishedContentChange } from "../js/store.js";
import { buildContentPayload } from "../js/publish.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(syncLabel("syncing") === "同步中…");
assert(syncLabel("synced") === "已同步");
assert(syncLabel("error") === "同步失敗，點此重試");
assert(syncLabel("pin", "PIN 不正確") === "PIN 不正確");
assert(syncLabel("pin") === "需要 PIN 才能同步");
assert(syncLabel("idle") === "");
assert(SYNC_DEBOUNCE_MS === 1000, "default debounce is 1s");

function fakeClock() {
  let now = 0;
  const timers = [];
  return {
    now: () => now,
    setTimeoutFn(fn, ms) {
      const id = { at: now + ms, fn, cleared: false };
      timers.push(id);
      return id;
    },
    clearTimeoutFn(id) {
      if (id) id.cleared = true;
    },
    async advance(ms) {
      now += ms;
      const due = timers.filter((t) => !t.cleared && t.at <= now).sort((a, b) => a.at - b.at);
      for (const t of due) {
        t.cleared = true;
        await t.fn();
      }
    },
  };
}

function seedLocal(version = 3) {
  store.resetToDefault();
  const payload = buildContentPayload({
    version,
    publishedAt: "2026-12-05T13:14:05+08:00",
    pools: store.getPools(),
    gameSettings: store.get().gameSettings,
    kuji: store.getKujiConfig(),
  });
  store.applyRemoteContent(payload);
  return payload;
}

function makeSync(overrides = {}) {
  const clock = fakeClock();
  const puts = [];
  const pinsAsked = [];
  const overwritesAsked = [];
  const published = [];
  let pin = overrides.pin ?? "tok-test";
  let remote = overrides.remote ?? seedLocal(3);
  const fetchImpl = overrides.fetchRemote ?? (async () => remote);
  const publish = overrides.publish ?? (async (body) => {
    puts.push(body);
    const version = (remote?.version || 3) + 1;
    const publishedAt = "2026-12-05T23:00:00+08:00";
    remote = buildContentPayload({
      version,
      publishedAt,
      pools: body.pools,
      gameSettings: body.gameSettings,
      kuji: body.kuji,
    });
    return { version, publishedAt, payload: remote };
  });
  const sync = createContentSync({
    store,
    isOwnerRole: () => overrides.role !== "mitive",
    getPin: () => pin,
    rememberPin: (value) => {
      pin = value;
    },
    forgetPin: () => {
      pin = "";
    },
    askPin: async () => {
      pinsAsked.push(true);
      return overrides.askPin ? overrides.askPin() : pin;
    },
    askOverwrite: async (doc) => {
      overwritesAsked.push(doc.version);
      return overrides.askOverwrite ? overrides.askOverwrite(doc) : true;
    },
    fetchRemote: fetchImpl,
    publish,
    onPublished: (result) => published.push(result),
    debounceMs: overrides.debounceMs ?? 1000,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  return { sync, clock, puts, pinsAsked, overwritesAsked, published, getPin: () => pin, setPin: (v) => { pin = v; }, setRemote: (v) => { remote = v; }, getRemote: () => remote };
}

// hook fires only for published fields
seedLocal(3);
let hooked = 0;
const stop = onPublishedContentChange(() => {
  hooked += 1;
});
store.addHistory({ gameId: "wheel", gameName: "轉盤", text: "x", poolNames: [] });
store.setGridState({ size: 3, cells: [] });
assert(hooked === 0, "play state does not notify");
store.addItem("truth", "同步測試", 1);
assert(hooked === 1, "adding a pool item notifies");
store.setGameSettings("wheel", { mode: "remove" });
assert(hooked >= 2, "game settings notify");
stop();

// two rapid edits: one PUT after 1s
{
  const { sync, clock, puts, published } = makeSync();
  store.addItem("truth", "A", 1);
  sync.requestSync();
  store.addItem("truth", "B", 1);
  sync.requestSync();
  assert(puts.length === 0, "debounce holds the PUT");
  assert(sync.getState().status === "idle" || sync.getState().status === "syncing");
  await clock.advance(999);
  assert(puts.length === 0, "still waiting at 999ms");
  await clock.advance(1);
  assert(puts.length === 1, "one PUT after 1s");
  assert(puts[0].pin === "tok-test" && puts[0].pools.some((p) => p.items.some((i) => i.text === "B")), "PUT has the latest items");
  assert(published[0].version === 4 && store.getContentMeta().version === 4, "local meta follows the server");
  assert(sync.getState().status === "synced" && sync.getState().label === "已同步");
}

// no PUT when nothing changed
{
  const { sync, clock, puts } = makeSync();
  sync.requestSync();
  await clock.advance(1000);
  assert(puts.length === 0, "clean device does not publish");
}

// mitive never publishes
{
  const { sync, clock, puts } = makeSync({ role: "mitive" });
  store.addItem("truth", "mitive-edit", 1);
  sync.requestSync({ immediate: true });
  await clock.advance(1000);
  assert(puts.length === 0, "mitive does not publish");
}

// missing PIN: prompt once, then publish
{
  const { sync, clock, puts, pinsAsked, setPin } = makeSync();
  setPin("");
  let prompted = "";
  const s2 = makeSync({
    pin: "",
    askPin: () => {
      prompted = "tok-test";
      return "tok-test";
    },
  });
  // rebuild with empty starting pin
  seedLocal(3);
  const clock2 = s2.clock;
  store.addItem("truth", "need-pin", 1);
  s2.sync.requestSync();
  await clock2.advance(1000);
  assert(s2.pinsAsked.length === 1 && s2.puts.length === 1, "asks for the PIN once and publishes");
  assert(s2.getPin() === "tok-test", "remembers the entered PIN");
  void sync;
  void clock;
  void puts;
  void pinsAsked;
  void prompted;
}

// cancelling the PIN prompt does not loop
{
  seedLocal(3);
  const { sync, clock, puts, pinsAsked } = makeSync({
    pin: "",
    askPin: () => "",
  });
  store.addItem("truth", "cancel-pin", 1);
  sync.requestSync();
  await clock.advance(1000);
  assert(pinsAsked.length === 1 && puts.length === 0, "cancelled PIN publishes nothing");
  assert(sync.getState().status === "pin", "status asks for a PIN");
  store.addItem("truth", "again", 1);
  sync.requestSync();
  await clock.advance(1000);
  assert(pinsAsked.length === 1 && puts.length === 0, "a later auto-save does not re-prompt");
  await sync.requestSync({ immediate: true });
  assert(pinsAsked.length === 2, "tapping retry prompts again");
}

// wrong PIN: show PIN 不正確, do not retry in a loop
{
  seedLocal(3);
  let calls = 0;
  const { sync, clock, puts, getPin } = makeSync({
    publish: async () => {
      calls += 1;
      const err = new Error("PIN 不正確，沒有發布。");
      err.status = 401;
      throw err;
    },
  });
  store.addItem("truth", "bad-pin", 1);
  sync.requestSync();
  await clock.advance(1000);
  assert(calls === 1 && puts.length === 0, "one rejected PUT");
  assert(sync.getState().status === "pin" && sync.getState().label === "登入已失效，點此輸入 PIN", "expired login label");
  assert(getPin() === "", "forgotten after 401");
  store.addItem("truth", "bad-pin-2", 1);
  sync.requestSync();
  await clock.advance(1000);
  assert(calls === 1, "does not retry the wrong PIN automatically");
}

// network error: local edit kept, retry on next save / tap
{
  seedLocal(3);
  let fail = true;
  const { sync, clock, puts } = makeSync({
    publish: async (body) => {
      if (fail) throw new Error("連不上題庫伺服器，請檢查網路後再試。");
      puts.push(body);
      return { version: 4, publishedAt: "2026-12-05T23:00:00+08:00", payload: {} };
    },
  });
  store.addItem("truth", "offline", 1);
  const kept = store.getPool("truth").items.some((i) => i.text === "offline");
  sync.requestSync();
  await clock.advance(1000);
  assert(kept && store.getPool("truth").items.some((i) => i.text === "offline"), "local edit is kept");
  assert(sync.getState().status === "error" && sync.getState().label === "同步失敗，點此重試");
  assert(store.getContentMeta().version === 3, "meta is unchanged after a failed PUT");
  fail = false;
  await sync.requestSync({ immediate: true });
  assert(puts.length === 1 && sync.getState().status === "synced", "retry publishes");
  assert(store.getContentMeta().version === 4, "meta updates after a successful retry");
}

// remote newer: ask before overwrite
{
  seedLocal(3);
  const newer = buildContentPayload({
    version: 9,
    publishedAt: "2026-12-06T01:00:00+08:00",
    pools: store.getPools(),
    gameSettings: store.get().gameSettings,
  });
  let allow = false;
  const { sync, clock, puts, overwritesAsked, setRemote } = makeSync({
    askOverwrite: () => allow,
  });
  setRemote(newer);
  store.addItem("truth", "conflict", 1);
  sync.requestSync();
  await clock.advance(1000);
  assert(overwritesAsked[0] === 9 && puts.length === 0, "asks and does not overwrite when cancelled");
  assert(sync.getState().status === "error");
  allow = true;
  await sync.requestSync({ immediate: true });
  assert(overwritesAsked.length === 2 && puts.length === 1, "a confirmed overwrite publishes");
  assert(store.getContentMeta().version === 10, "server still assigns the next version");
}

// in-flight edits are queued into a second PUT
{
  seedLocal(3);
  let release;
  const gate = new Promise((res) => {
    release = res;
  });
  let started = 0;
  const { sync, clock, puts } = makeSync({
    publish: async (body) => {
      started += 1;
      if (started === 1) await gate;
      puts.push(body);
      return { version: 3 + puts.length, publishedAt: "2026-12-05T23:00:00+08:00", payload: {} };
    },
  });
  store.addItem("truth", "first", 1);
  const flying = sync.requestSync({ immediate: true });
  for (let i = 0; i < 20 && started === 0; i += 1) await Promise.resolve();
  assert(started === 1, "first PUT started");
  store.addItem("truth", "second", 1);
  sync.requestSync();
  release();
  await flying;
  assert(puts.length === 2, "a change during the first PUT is sent afterwards");
  assert(puts[1].pools.some((p) => p.items.some((i) => i.text === "second")), "second PUT has the later edit");
}

console.log("sync tests ok");
