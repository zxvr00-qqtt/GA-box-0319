import {
  defaultKujiConfig,
  sanitizeKujiConfig,
  ticketsOf,
  totalTickets,
  validateKujiConfig,
  emptyKujiState,
  remainingTickets,
  tierSummary,
  isBoxFinished,
  syncOrder,
  drawTicket,
  resolveLastPrize,
  randomRemainingId,
  toggleRedeemed,
  prizeList,
  unredeemedCount,
  freshConfig,
  transferConfig,
  createKujiStateStore,
  canManage,
  TIER_KEYS,
  MAX_TIER_COUNT,
} from "../js/kuji.js";
import { store, buildDefaultData, normalizeData } from "../js/store.js";
import { buildContentPayload } from "../js/publish.js";
import { canAccessRoute } from "../js/auth.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function throws(fn, needle, msg) {
  try {
    fn();
  } catch (err) {
    if (!needle || String(err.message).includes(needle)) return;
    throw new Error(`${msg}: wrong error "${err.message}"`);
  }
  throw new Error(`${msg}: expected an error`);
}
function seq(values) {
  let i = 0;
  return () => values[i++ % values.length];
}
function memStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => void map.set(k, String(v)), removeItem: (k) => void map.delete(k) };
}

/** A small box: A x1, B x2, C x5 (the "A 1/1, C 3/5" example). */
function sampleConfig(extra = {}) {
  const config = defaultKujiConfig();
  config.boxId = "kuji_test";
  config.tiers = config.tiers.map((t) => {
    if (t.key === "A") return { ...t, enabled: true, count: 1, content: "大獎" };
    if (t.key === "B") return { ...t, enabled: true, count: 2, content: "小獎" };
    if (t.key === "C") return { ...t, enabled: true, count: 5, content: "任務" };
    return { ...t, enabled: false, count: 0, content: "", items: [] };
  });
  return { ...config, ...extra };
}

/* ---------- config ---------- */
const def = defaultKujiConfig();
assert(def.tiers.length === 12 && def.tiers.map((t) => t.key).join("") === "ABCDEFGHIJKL", "tiers A to L");
assert(TIER_KEYS.length === 12, "12 tier keys");
assert(validateKujiConfig(def) === "", "default config is valid");
assert(totalTickets(def) === 10, "default has 1+2+3+4 tickets");
assert(JSON.stringify(JSON.parse(JSON.stringify(def))) === JSON.stringify(def), "config is JSON-clean");

const messy = sanitizeKujiConfig({
  boxId: "  box1  ",
  rev: -4,
  tiers: [
    { key: "A", enabled: 1, count: 999, content: "  x ", items: ["a", "", "c", "", ""] },
    { key: "Z", enabled: true, count: 3 },
    { key: "B", enabled: true, count: "2.7", content: "b" },
    "junk",
  ],
  lastPrize: { mode: "weird", content: " 賞 ", poolIds: ["p", 3, ""], autoRandom: "yes" },
});
assert(messy.boxId === "box1" && messy.rev === 1, "box id trimmed, rev floored at 1");
assert(messy.tiers.length === 12, "always 12 tiers, unknown keys dropped");
assert(messy.tiers[0].count === MAX_TIER_COUNT && messy.tiers[0].content === "x", "count capped, text trimmed");
assert(messy.tiers[0].items.join("|") === "a||c", "trailing empty per-ticket lines trimmed");
assert(messy.tiers[1].count === 2, "count parsed to int");
assert(messy.lastPrize.mode === "fixed" && messy.lastPrize.autoRandom === true && messy.lastPrize.poolIds.join() === "p,3", "last prize sanitized");
assert(sanitizeKujiConfig(null).boxId === "kuji_default", "garbage becomes the default config");

const withItems = sampleConfig();
withItems.tiers[2] = { ...withItems.tiers[2], items: ["甲", "", "丙"] };
const ticketList = ticketsOf(withItems);
assert(ticketList.length === 8 && ticketList[0].id === "A-1" && ticketList[7].id === "C-5", "tickets listed in tier order");
assert(ticketList.find((t) => t.id === "C-1").content === "甲", "per-ticket content used");
assert(ticketList.find((t) => t.id === "C-2").content === "任務", "blank per-ticket line falls back to the tier content");
assert(ticketList.find((t) => t.id === "C-3").content === "丙", "third ticket has its own content");
assert(!ticketList.some((t) => t.tier === "D"), "disabled tiers have no tickets");
assert(validateKujiConfig({ ...def, tiers: def.tiers.map((t) => ({ ...t, enabled: false })) }).includes("至少"), "needs a tier");
const noText = sampleConfig();
noText.tiers[0].content = "";
assert(validateKujiConfig(noText).includes("A賞"), "tier content is required");
const noLast = sampleConfig();
noLast.lastPrize = { mode: "fixed", content: "", poolIds: [], autoRandom: false };
assert(validateKujiConfig(noLast).includes("最後賞"), "fixed last prize needs content");
noLast.lastPrize.mode = "open";
assert(validateKujiConfig(noLast) === "", "open last prize may be empty");

/* ---------- drawing without replacement ---------- */
{
  const config = sampleConfig();
  let state = emptyKujiState(config.boxId, 1);
  state = syncOrder(config, state, seq([0.3, 0.7, 0.1]));
  assert(state.order.length === 8 && new Set(state.order).size === 8, "layout holds each ticket once");
  assert(JSON.stringify(syncOrder(config, state, Math.random)) === JSON.stringify(state), "syncOrder is stable when nothing changed");
  assert(syncOrder(config, state, Math.random) === state, "unchanged order returns the same object");

  const drawnIds = [];
  const randoms = seq([0.1, 0.9, 0.5, 0.33, 0.77, 0.2, 0.6, 0.45]);
  let guard = 0;
  while (remainingTickets(config, state).length) {
    const id = randomRemainingId(config, state, randoms);
    const out = drawTicket(config, state, id, { now: 100 + guard });
    state = out.state;
    drawnIds.push(out.ticket.ticketId);
    assert(!state.order.includes(id), "drawn ticket leaves the grid");
    guard += 1;
    assert(guard < 20, "loop guard");
  }
  assert(drawnIds.length === 8 && new Set(drawnIds).size === 8, "every ticket drawn exactly once, no replacement");
  const byTier = {};
  for (const d of state.drawn) byTier[d.tier] = (byTier[d.tier] || 0) + 1;
  assert(byTier.A === 1 && byTier.B === 2 && byTier.C === 5, "draw counts match the configured counts");
  assert(isBoxFinished(config, state), "box finished after the last ticket");
  assert(randomRemainingId(config, state) === null, "nothing left to pick");
  throws(() => drawTicket(config, state, "A-1"), "已經抽過", "cannot draw from a finished box");
}

{
  const config = sampleConfig();
  let state = syncOrder(config, emptyKujiState(config.boxId, 1), () => 0.5);
  const first = drawTicket(config, state, "C-2", { now: 5 });
  assert(first.ticket.content === "任務" && first.finished === false && first.lastAward === null, "no 最後賞 before the last ticket");
  throws(() => drawTicket(config, first.state, "C-2"), "已經抽過", "same ticket twice is refused");
  throws(() => drawTicket(config, first.state, "Z-9"), "已經抽過", "unknown ticket is refused");
  assert(tierSummary(config, first.state).find((s) => s.key === "C").left === 4, "tier summary counts down");
  const text = tierSummary(config, first.state).map((s) => `${s.key}賞 ${s.left}/${s.total}`).join("，");
  assert(text === "A賞 1/1，B賞 2/2，C賞 4/5", `summary text: ${text}`);
}

/* ---------- 最後賞 award ---------- */
function drainExceptLast(config, now = 1000) {
  let state = syncOrder(config, emptyKujiState(config.boxId, 1), () => 0.5);
  const ids = remainingTickets(config, state).map((t) => t.id);
  for (const id of ids.slice(0, -1)) state = drawTicket(config, state, id, { now: now++ }).state;
  return { state, lastId: ids[ids.length - 1] };
}
{
  const config = sampleConfig();
  const { state, lastId } = drainExceptLast(config);
  assert(state.lastAward === null && state.finishedAt === null, "not awarded before the last ticket");
  const out = drawTicket(config, state, lastId, { now: 5000 });
  assert(out.finished && out.lastAward && out.state.lastAward, "last ticket awards 最後賞");
  assert(out.lastAward.content === "最後賞：指定一個獎勵" && out.lastAward.source === "fixed", "fixed 最後賞 content");
  assert(out.state.finishedAt === 5000, "finish time recorded");
  assert(prizeList(out.state)[0].last === true && prizeList(out.state).length === 9, "最後賞 listed first among 9 prizes");
}
{
  const config = sampleConfig({ lastPrize: { mode: "open", content: "手動換的賞", poolIds: ["x"], autoRandom: false } });
  const { state, lastId } = drainExceptLast(config);
  const out = drawTicket(config, state, lastId, { now: 1, lastPrizeItems: [{ text: "不該用到" }] });
  assert(out.lastAward.content === "手動換的賞" && out.lastAward.source === "manual", "open mode uses the manual content");
}
{
  const config = sampleConfig({ lastPrize: { mode: "open", content: "手動", poolIds: ["x"], autoRandom: true } });
  const { state, lastId } = drainExceptLast(config);
  const items = [{ text: "甲" }, { text: "乙" }, { text: "丙" }];
  const out = drawTicket(config, state, lastId, { now: 1, random: () => 0.7, lastPrizeItems: items });
  assert(out.lastAward.content === "丙" && out.lastAward.source === "auto", "autoRandom picks from the pools at the last draw");
  const noItems = drawTicket(config, state, lastId, { now: 1, lastPrizeItems: [] });
  assert(noItems.lastAward.content === "手動" && noItems.lastAward.source === "manual", "autoRandom with no pool items falls back to the manual text");
}
{
  const empty = sampleConfig({ lastPrize: { mode: "open", content: "", poolIds: [], autoRandom: false } });
  assert(resolveLastPrize(empty, []).source === "unset", "empty open 最後賞 is flagged unset");
  assert(resolveLastPrize(empty, [{ text: "備用" }], () => 0).content === "備用", "empty open 最後賞 falls back to a pool pick");
  const fixedEmpty = sampleConfig({ lastPrize: { mode: "fixed", content: "", poolIds: [], autoRandom: false } });
  assert(resolveLastPrize(fixedEmpty, []).source === "unset", "empty fixed 最後賞 flagged");
}
{
  const config = sampleConfig();
  const { state, lastId } = drainExceptLast(config);
  const done = drawTicket(config, state, lastId, { now: 1 }).state;
  // D adds one more C ticket after the box was finished: 最後賞 is not awarded a second time.
  const bigger = { ...config, tiers: config.tiers.map((t) => (t.key === "C" ? { ...t, count: 6 } : t)) };
  assert(remainingTickets(bigger, done).length === 1 && !isBoxFinished(bigger, done), "adding a ticket reopens the box");
  const synced = syncOrder(bigger, done, () => 0);
  const again = drawTicket(bigger, synced, synced.order[0], { now: 2 });
  assert(again.lastAward === null && again.state.lastAward === done.lastAward, "最後賞 is awarded once per box");
}

/* ---------- mid-box config edits stay consistent ---------- */
{
  const config = sampleConfig();
  let state = syncOrder(config, emptyKujiState(config.boxId, 1), () => 0.5);
  state = drawTicket(config, state, "C-4", { now: 1 }).state;
  state = drawTicket(config, state, "C-5", { now: 2 }).state;
  const shrunk = { ...config, tiers: config.tiers.map((t) => (t.key === "C" ? { ...t, count: 2 } : t)) };
  assert(remainingTickets(shrunk, state).filter((t) => t.tier === "C").length === 0, "count below drawn leaves nothing in that tier");
  const grown = { ...config, tiers: config.tiers.map((t) => (t.key === "C" ? { ...t, count: 8 } : t)) };
  const s = tierSummary(grown, state).find((x) => x.key === "C");
  assert(s.left === 6 && s.drawn === 2 && s.total === 8, "growing a count adds tickets: 6/8");
  const resynced = syncOrder(grown, state, seq([0.2, 0.9, 0.4]));
  assert(resynced.order.length === 6 + 1 + 2 && new Set(resynced.order).size === resynced.order.length, "new tickets are scattered into the layout");
  assert(!resynced.order.includes("C-4") && !resynced.order.includes("C-5"), "drawn tickets never come back");
}

/* ---------- redeem + permissions ---------- */
{
  const config = sampleConfig();
  const { state, lastId } = drainExceptLast(config);
  const done = drawTicket(config, state, lastId, { now: 9 }).state;
  assert(canManage("D") && !canManage("mitive") && !canManage(null), "only D manages");
  throws(() => toggleRedeemed(done, done.drawn[0].id, { role: "mitive" }), "只有 D", "mitive cannot toggle 已兌現");
  const on = toggleRedeemed(done, done.drawn[0].id, { role: "D" });
  assert(on.drawn[0].redeemed === true && done.drawn[0].redeemed === false, "D toggles on without mutating the old state");
  assert(toggleRedeemed(on, done.drawn[0].id, { role: "D" }).drawn[0].redeemed === false, "toggles back off");
  const last = toggleRedeemed(done, "last", { role: "D" });
  assert(last.lastAward.redeemed === true, "最後賞 can be marked 已兌現");
  assert(unredeemedCount(done) === 9 && unredeemedCount(last) === 8, "unredeemed count");
  throws(() => toggleRedeemed(done, "nope", { role: "D" }), "找不到", "unknown prize id");
}

/* ---------- reset: with and without transfer ---------- */
{
  const config = sampleConfig();
  config.tiers[2] = { ...config.tiers[2], items: ["c1", "c2", "c3", "c4", "c5"] };
  let state = syncOrder(config, emptyKujiState(config.boxId, 1), () => 0.5);
  state = drawTicket(config, state, "A-1", { now: 1 }).state; // A gone
  state = drawTicket(config, state, "B-1", { now: 2 }).state;
  state = drawTicket(config, state, "C-1", { now: 3 }).state;
  state = drawTicket(config, state, "C-3", { now: 4 }).state;

  const moved = transferConfig(config, state, { now: () => 777, random: () => 0.5 });
  const tier = (cfg, key) => cfg.tiers.find((t) => t.key === key);
  assert(moved.boxId !== config.boxId && moved.boxId.startsWith("kuji_"), "transfer opens a new box id");
  assert(moved.rev === config.rev + 1, "revision bumps");
  assert(tier(moved, "A").enabled === false && tier(moved, "A").count === 0, "tier with nothing left is switched off");
  assert(tier(moved, "A").content === "大獎", "switched-off tier keeps its text");
  assert(tier(moved, "B").count === 1 && tier(moved, "B").enabled, "B has 1 left");
  assert(tier(moved, "C").count === 3, "C has 3 of 5 left");
  assert(tier(moved, "C").items.join() === "c2,c4,c5", "per-ticket contents carry over for the undrawn tickets");
  assert(tier(moved, "B").items.length === 0, "uniform contents are not turned into per-ticket lists");
  assert(totalTickets(moved) === 4, "new box starts with the 4 undrawn tickets");
  assert(JSON.stringify(moved.lastPrize) === JSON.stringify(config.lastPrize), "最後賞 setup carries over");
  const movedState = emptyKujiState(moved.boxId);
  assert(remainingTickets(moved, movedState).length === 4 && movedState.drawn.length === 0, "new box has a clean draw state");
  assert(JSON.stringify(ticketsOf(moved).map((t) => t.content)) === JSON.stringify(["小獎", "c2", "c4", "c5"]), "tickets keep the right content");
  // D can adjust/add after the transfer
  const adjusted = { ...moved, tiers: moved.tiers.map((t) => (t.key === "A" ? { ...t, enabled: true, count: 1 } : t)) };
  assert(totalTickets(adjusted) === 5, "D can add a tier back");

  const fresh = freshConfig(config, { now: () => 888, random: () => 0.25 });
  assert(fresh.boxId !== config.boxId, "fresh reset opens a new box id");
  assert(totalTickets(fresh) === 8 && tier(fresh, "A").count === 1 && tier(fresh, "C").count === 5, "fresh reset keeps the saved counts");
  assert(tier(fresh, "C").items.join() === "c1,c2,c3,c4,c5", "fresh reset keeps the saved per-ticket contents");
  assert(remainingTickets(fresh, emptyKujiState(fresh.boxId)).length === 8, "fresh box is full");

  // transfer from an untouched box = same tickets
  const untouched = transferConfig(config, emptyKujiState(config.boxId));
  assert(totalTickets(untouched) === 8, "transfer of an untouched box keeps everything");
  // transfer when nothing is left
  let all = syncOrder(config, emptyKujiState(config.boxId, 1), () => 0.5);
  for (const t of ticketsOf(config)) all = drawTicket(config, all, t.id, { now: 1 }).state;
  assert(totalTickets(transferConfig(config, all)) === 0, "nothing left means an empty transfer");
}

/* ---------- state storage keyed by box id ---------- */
{
  const storage = memStorage();
  const states = createKujiStateStore(storage);
  const config = sampleConfig();
  assert(states.get(config.boxId).drawn.length === 0, "unknown box id gives a fresh state");
  let state = syncOrder(config, states.get(config.boxId), () => 0.5);
  state = drawTicket(config, state, "B-2", { now: 50 }).state;
  states.save(state);
  assert(states.get(config.boxId).drawn.length === 1, "state persists by box id");
  assert(JSON.stringify(JSON.parse(storage.getItem("task-game-box-kuji-state-v1"))).includes("B-2"), "stored as JSON under one key");
  // republish of the same box (new revision) keeps the draw state
  const republished = { ...config, rev: config.rev + 1, tiers: config.tiers.map((t) => (t.key === "C" ? { ...t, content: "新任務" } : t)) };
  assert(republished.boxId === config.boxId && states.get(republished.boxId).drawn.length === 1, "same box id keeps draw state across a republish");
  // a new box id is fresh, the old one is still there
  const reset = freshConfig(config);
  assert(states.get(reset.boxId).drawn.length === 0 && states.get(config.boxId).drawn.length === 1, "new box id starts fresh without erasing the old one");
  // old boxes are pruned to a handful
  for (let i = 0; i < 9; i += 1) states.save({ ...emptyKujiState(`box_${i}`, 1000 + i), updatedAt: 1000 + i });
  assert(states.ids().length === 6, "only the 6 most recent boxes are kept");
  // corrupt storage degrades to empty
  storage.setItem("task-game-box-kuji-state-v1", "{nope");
  assert(states.get("x").drawn.length === 0, "corrupt storage falls back to empty");
}

/* ---------- store + publish: config travels, draw state does not ---------- */
{
  store.resetToDefault();
  assert(store.getKujiConfig().boxId === "kuji_default", "store starts with the default box");
  const config = sampleConfig({ boxId: "kuji_published", rev: 4 });
  const saved = store.setKujiConfig(config);
  assert(saved.boxId === "kuji_published" && saved.rev === 4, "store saves the config");

  const payload = buildContentPayload({ version: 3, publishedAt: "2026-12-04T10:00:00+08:00", pools: store.getPools(), gameSettings: store.get().gameSettings, kuji: store.getKujiConfig() });
  assert(payload.kuji.boxId === "kuji_published" && payload.kuji.tiers.length === 12, "published content carries the box config with its id");
  assert(!("kuji" in buildContentPayload({ version: 1, pools: [], gameSettings: {} })), "no kuji key when none is given");
  const wire = JSON.parse(JSON.stringify(payload));
  assert(!JSON.stringify(wire).includes("drawn"), "draw state is not in the published content");

  // mitive's phone: has the default box + local draw state, then runs 更新題庫
  store.resetToDefault();
  const states = createKujiStateStore(memStorage());
  let local = syncOrder(store.getKujiConfig(), states.get("kuji_default"), () => 0.5);
  local = drawTicket(store.getKujiConfig(), local, "A-1", { now: 1 }).state;
  states.save(local);

  store.applyRemoteContent({ ...wire, version: 4 });
  assert(store.getKujiConfig().boxId === "kuji_published" && totalTickets(store.getKujiConfig()) === 8, "更新題庫 hands the tiers to the other phone");
  assert(states.get("kuji_published").drawn.length === 0, "a new box id means fresh draw state");
  assert(states.get("kuji_default").drawn.length === 1, "the old box's draw state is left alone");

  // pool-only update with the same box id: draw state survives
  states.save(drawTicket(store.getKujiConfig(), syncOrder(store.getKujiConfig(), states.get("kuji_published"), () => 0.5), "C-1", { now: 2 }).state);
  const poolsOnly = { ...wire, version: 5, pools: buildDefaultData().pools.slice(0, 2) };
  store.applyRemoteContent(poolsOnly);
  assert(store.getKujiConfig().boxId === "kuji_published", "same box id after a republish");
  assert(states.get("kuji_published").drawn.length === 1, "pool/content updates never wipe draw state");

  // older content.json without a kuji field keeps the local box
  const { kuji: _drop, ...legacy } = wire;
  store.applyRemoteContent({ ...legacy, version: 6 });
  assert(store.getKujiConfig().boxId === "kuji_published", "content without kuji keeps this phone's box");

  // export / import round trip
  const exported = store.exportJSON();
  store.resetToDefault();
  store.importJSON(exported);
  assert(store.getKujiConfig().boxId === "kuji_published", "export/import keeps the box config");
  assert(JSON.parse(exported).kuji.lastPrize.mode === "fixed", "export includes the box config");
  assert(normalizeData({ pools: [] }).kuji.boxId === "kuji_default", "data without kuji gets the default box");
  assert(!("box" in store.get().gameSettings) && !("kuji" in store.get().gameSettings), "old blind-box settings are gone");

  // deleting a pool prunes the 最後賞 pool list
  store.setKujiConfig({ ...sampleConfig(), lastPrize: { mode: "open", content: "", poolIds: ["exercise", "task"], autoRandom: true } });
  store.deletePool("exercise");
  assert(store.getKujiConfig().lastPrize.poolIds.join() === "task", "deleted pools leave the 最後賞 pool list");
  store.resetToDefault();
}

/* ---------- route guards ---------- */
assert(canAccessRoute({ name: "kujiSetup" }, "D"), "D can open the setup");
assert(!canAccessRoute({ name: "kujiSetup" }, "mitive"), "mitive cannot open the setup");
assert(canAccessRoute({ name: "game", id: "kuji" }, "mitive"), "mitive can open the draw screen");

console.log("kuji tests ok");
