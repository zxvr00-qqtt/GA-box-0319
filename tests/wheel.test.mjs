import { store, sanitizeWheelMode, buildDefaultData } from "../js/store.js";
import {
  wheelItemSignature,
  syncWheelState,
  remainingWheelItems,
  orderedWheelItems,
  shuffleWheelOrder,
  markWheelRemoved,
  canConfigureGame,
  WHEEL_MODE_LABELS,
  wheelSettingsChanged,
} from "../js/games.js";
import { buildContentPayload } from "../js/publish.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(sanitizeWheelMode("remove") === "remove", "accepts remove");
assert(sanitizeWheelMode("stay") === "stay" && sanitizeWheelMode("nope") === "stay", "default is 一般");
assert(WHEEL_MODE_LABELS.stay === "一般" && WHEEL_MODE_LABELS.remove === "轉完拿掉", "labels");

store.resetToDefault();
assert(store.getGameSettings("wheel").mode === "stay", "default wheel mode is stay");
assert(buildDefaultData().gameSettings.wheel.mode === "stay", "buildDefaultData uses stay");

store.setGameSettings("wheel", { mode: "remove" });
assert(store.getGameSettings("wheel").mode === "remove", "mode persists");
store.setGameSettings("wheel", { mode: "weird" });
assert(store.getGameSettings("wheel").mode === "stay", "invalid mode falls back to stay");
store.setGameSettings("wheel", { mode: "remove", poolIds: ["task"] });
assert(store.getGameSettings("wheel").mode === "remove" && store.getGameSettings("wheel").poolIds.join() === "task", "mode and pools can be set together");

const items = [
  { id: "a", text: "A", weight: 1 },
  { id: "b", text: "B", weight: 1 },
  { id: "c", text: "C", weight: 1 },
];
const settings = { poolIds: ["p"], mode: "remove" };
const sig = wheelItemSignature(settings, items);
assert(sig === "remove|p|a,b,c", "signature includes mode, pools, and item ids: " + sig);

let state = syncWheelState(settings, items, null);
assert(state.signature === sig && state.removedIds.length === 0, "fresh state is empty");
assert(state.orderIds.join() === "a,b,c", "fresh state keeps original slice order");
state = markWheelRemoved(state, "b", settings, items);
assert(remainingWheelItems(items, state).map((i) => i.id).join() === "a,c", "removed item leaves the wheel");
state = markWheelRemoved(state, "b", settings, items);
assert(state.removedIds.join() === "b", "removing the same item twice is a no-op");
state = markWheelRemoved(state, "a", settings, items);
state = markWheelRemoved(state, "c", settings, items);
assert(remainingWheelItems(items, state).length === 0, "wheel can be emptied");

const oneLeft = remainingWheelItems(items, markWheelRemoved(syncWheelState(settings, items, null), "a", settings, items));
const afterOne = remainingWheelItems(
  items,
  markWheelRemoved({ signature: sig, removedIds: ["a"] }, "c", settings, items)
);
assert(afterOne.length === 1 && afterOne[0].id === "b", "a single remaining item stays on the wheel to be spun");

const stale = { signature: sig, removedIds: ["b"] };
assert(syncWheelState({ ...settings, mode: "stay" }, items, stale).removedIds.length === 0, "changing mode resets progress");
assert(syncWheelState({ ...settings, poolIds: ["other"] }, items, stale).removedIds.length === 0, "changing pools resets progress");
assert(syncWheelState(settings, items.slice(0, 2), stale).removedIds.length === 0, "changing the item set resets progress");
assert(syncWheelState(settings, items, stale).removedIds.join() === "b", "same signature keeps progress");
assert(syncWheelState(settings, items, { signature: sig, removedIds: ["b", "gone"] }).removedIds.join() === "b", "drops ids that are no longer in the set");

store.clearWheelState();
assert(store.getWheelState() === null, "cleared state is empty");
store.setWheelState({ signature: sig, removedIds: ["a"] });
assert(store.getWheelState().removedIds.join() === "a", "wheel state persists in its own key");
store.setWheelState({ signature: "", removedIds: ["a"] });
assert(store.getWheelState() === null, "invalid state is not saved");

store.resetToDefault();
store.clearWheelState();
store.setGameSettings("wheel", { mode: "remove", poolIds: ["adventure"] });
const payload = buildContentPayload({
  version: 10,
  publishedAt: "2026-12-04T22:00:00+08:00",
  pools: store.getPools(),
  gameSettings: store.get().gameSettings,
});
assert(payload.gameSettings.wheel.mode === "remove", "publish includes wheel mode");
assert(!JSON.stringify(payload).includes("removedIds"), "removed-item progress is not published");

store.resetToDefault();
assert(store.getGameSettings("wheel").mode === "stay", "local default before apply");
store.applyRemoteContent(payload);
assert(store.getGameSettings("wheel").mode === "remove", "更新題庫 delivers D's wheel mode");

const advItems = store.getItemsFromPools(["adventure"]);
const keepSig = wheelItemSignature({ poolIds: ["adventure"], mode: "remove" }, advItems);
store.setWheelState({ signature: keepSig, removedIds: [advItems[0].id] });
store.applyRemoteContent(payload);
const kept = syncWheelState(store.getGameSettings("wheel"), store.getItemsFromPools(["adventure"]), store.getWheelState());
assert(kept.removedIds.join() === advItems[0].id, "same published item set and mode keep local progress");

const stayPayload = buildContentPayload({
  version: 11,
  publishedAt: "2026-12-04T22:10:00+08:00",
  pools: store.getPools(),
  gameSettings: { ...store.get().gameSettings, wheel: { poolIds: ["adventure"], mode: "stay" } },
});
store.setWheelState({ signature: keepSig, removedIds: [advItems[0].id] });
store.applyRemoteContent(stayPayload);
const afterMode = syncWheelState(store.getGameSettings("wheel"), store.getItemsFromPools(["adventure"]), store.getWheelState());
assert(store.getGameSettings("wheel").mode === "stay", "published mode change is applied");
assert(afterMode.removedIds.length === 0, "a published mode change starts the wheel over");

store.setGameSettings("wheel", { mode: "remove", poolIds: ["adventure"] });
store.setWheelState({ signature: keepSig, removedIds: [advItems[0].id] });
const otherPools = store.getPools().map((pool) =>
  pool.id === "adventure"
    ? { ...pool, items: [{ id: "brand-new", text: "新項目", weight: 1 }] }
    : pool
);
const newSetPayload = buildContentPayload({
  version: 12,
  publishedAt: "2026-12-04T22:20:00+08:00",
  pools: otherPools,
  gameSettings: { wheel: { poolIds: ["adventure"], mode: "remove" } },
});
store.applyRemoteContent(newSetPayload);
const afterItems = syncWheelState(store.getGameSettings("wheel"), store.getItemsFromPools(["adventure"]), store.getWheelState());
assert(afterItems.removedIds.length === 0, "a published item-set change starts the wheel over");

assert(!wheelSettingsChanged({ mode: "remove", poolIds: ["a"] }, { mode: "remove", poolIds: ["a"] }), "same mode and pools are unchanged");
assert(wheelSettingsChanged({ mode: "stay", poolIds: ["a"] }, { mode: "remove", poolIds: ["a"] }), "mode change is detected");
assert(wheelSettingsChanged({ mode: "remove", poolIds: ["a"] }, { mode: "remove", poolIds: ["a", "b"] }), "pool change is detected");

assert(canConfigureGame("D") && !canConfigureGame("mitive"), "mode switch and reset stay D-only");

const base = syncWheelState(settings, items, null);
const afterRemoveB = markWheelRemoved(base, "b", settings, items);
assert(afterRemoveB.orderIds.join() === "a,c", "removing an item also drops it from the slice order");
assert(orderedWheelItems(items, afterRemoveB).map((i) => i.id).join() === "a,c", "ordered remaining follows orderIds");

const arranged = { ...afterRemoveB, orderIds: ["c", "a"] };
assert(orderedWheelItems(items, arranged).map((i) => i.id).join() === "c,a", "custom order is applied to remaining slices");
assert(arranged.removedIds.join() === "b", "ordering does not restore removed items");

const shuffled = shuffleWheelOrder(arranged, items, () => 0.99);
assert(shuffled.removedIds.join() === "b", "洗牌 does not refill or remove items");
assert(shuffled.orderIds.sort().join() === "a,c", "洗牌 only reorders remaining ids");
assert(!shuffled.orderIds.includes("b"), "洗牌 leaves removed items off the wheel");
assert(orderedWheelItems(items, shuffled).map((i) => i.id).sort().join() === "a,c", "remaining set is unchanged after 洗牌");

// Deterministic Fisher-Yates with random() always 0.99 swaps from the end, so [c,a] becomes [a,c]
assert(shuffleWheelOrder(arranged, items, () => 0).orderIds.join() === "a,c", "洗牌 can change slice positions");

const onlyOne = markWheelRemoved(afterRemoveB, "a", settings, items);
const noShuffle = shuffleWheelOrder(onlyOne, items, () => 0.99);
assert(noShuffle.changed === false && noShuffle.orderIds.join() === "c", "洗牌 is a no-op with fewer than two remaining slices");

const staySettings = { poolIds: ["p"], mode: "stay" };
const stayState = syncWheelState(staySettings, items, { signature: wheelItemSignature(staySettings, items), removedIds: ["a"], orderIds: ["c", "b", "a"] });
assert(stayState.removedIds.length === 0 && stayState.orderIds.join() === "c,b,a", "一般 mode ignores leftover removed ids but keeps a valid order");

store.setWheelState({ signature: sig, removedIds: ["b"], orderIds: ["c", "a"] });
const persisted = store.getWheelState();
assert(persisted.orderIds.join() === "c,a" && persisted.removedIds.join() === "b", "slice order persists with removed ids");
assert(!JSON.stringify(payload).includes("orderIds"), "slice order is not published");

const legacy = syncWheelState(settings, items, { signature: sig, removedIds: ["b"] });
assert(legacy.orderIds.join() === "a,c", "legacy state without orderIds is filled from remaining items");


store.clearWheelState();
console.log("wheel tests ok");
