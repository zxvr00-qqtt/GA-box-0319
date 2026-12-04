import {
  addWish,
  toggleFulfilled,
  deleteWish,
  canToggleFulfilled,
  canDeleteWish,
  listWishes,
  unfulfilledCount,
  sanitizeWishData,
  formatWishShare,
  formatWishTime,
  createWishStore,
  emptyWishData,
  WISH_STORAGE_KEY,
  MAX_WISH_TEXT,
} from "../js/wishes.js";
import { store } from "../js/store.js";
import { clearRole } from "../js/auth.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function throws(fn, msg) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, msg);
}

const T0 = Date.parse("2026-12-04T18:00:00+08:00");
const M = 60 * 1000;

const add = (data, text, role, now, id) => addWish(data, text, { role, now, id }).data;

// ---- add
throws(() => addWish(emptyWishData(), "  ", { role: "mitive", now: T0 }), "blank wish rejected");
throws(() => addWish(emptyWishData(), "想學做蛋糕", { role: "guest", now: T0 }), "unknown role rejected");
const first = addWish(emptyWishData(), "  想學做提拉米蘇  ", { role: "mitive", now: T0, id: "w1" });
assert(first.wish.text === "想學做提拉米蘇" && first.wish.role === "mitive" && first.wish.fulfilled === false, "text trimmed, open by default");
let data = add(first.data, "想試試看周末不看手機", "D", T0 + M, "w2");
data = add(data, "想去看一次日出", "mitive", T0 + 2 * M, "w3");
const listed = listWishes(data);
assert(listed.map((w) => w.id).join() === "w3,w2,w1", "newest first");
assert(unfulfilledCount(data) === 3, "all open");
const long = "好".repeat(MAX_WISH_TEXT + 20);
assert(addWish(emptyWishData(), long, { role: "D", now: T0, id: "long" }).wish.text.length === MAX_WISH_TEXT, "text is capped");

// ---- toggle: D only
assert(canToggleFulfilled("D") && !canToggleFulfilled("mitive") && !canToggleFulfilled(null), "only D can toggle 已實現");
throws(() => toggleFulfilled(data, "w3", { role: "mitive", now: T0 + 3 * M }), "mitive cannot mark fulfilled");
const marked = toggleFulfilled(data, "w3", { role: "D", now: T0 + 3 * M });
assert(marked.wish.fulfilled === true && marked.wish.fulfilledAt === T0 + 3 * M, "D marks 已實現");
assert(unfulfilledCount(marked.data) === 2, "count drops after fulfill");
const undone = toggleFulfilled(marked.data, "w3", { role: "D", now: T0 + 4 * M });
assert(undone.wish.fulfilled === false && undone.wish.fulfilledAt === null, "D can clear 已實現");

// ---- delete: author or D
const w1 = listWishes(data).find((w) => w.id === "w1");
const w2 = listWishes(data).find((w) => w.id === "w2");
assert(canDeleteWish(w1, "mitive") && canDeleteWish(w1, "D"), "author and D can delete mitive's wish");
assert(!canDeleteWish(w2, "mitive") && canDeleteWish(w2, "D"), "mitive cannot delete D's wish");
throws(() => deleteWish(data, "w2", { role: "mitive" }), "mitive cannot delete D's wish");
const afterOwn = deleteWish(data, "w1", { role: "mitive" });
assert(!listWishes(afterOwn.data).some((w) => w.id === "w1"), "author can delete own wish");
const afterD = deleteWish(data, "w3", { role: "D" });
assert(!listWishes(afterD.data).some((w) => w.id === "w3"), "D can delete any wish");
throws(() => deleteWish(data, "missing", { role: "D" }), "missing id rejected");

// ---- share text
const share = formatWishShare(marked.data);
assert(share.startsWith("許願池（3 則）") && share.includes("想學做提拉米蘇") && share.includes("mitive・") && share.includes("已實現") && share.includes("未實現"), "share lists all wishes with role, time, status");
assert(formatWishTime(T0) === "2026/12/04 18:00", "times are Asia/Taipei");
assert(formatWishShare(emptyWishData()) === "許願池（還沒有願望）", "empty share");

// ---- sanitize
const dirty = sanitizeWishData({
  version: 9,
  wishes: [
    { id: "dup", text: "A", role: "D", createdAt: T0 },
    { id: "dup", text: "B", role: "mitive", createdAt: T0 + M },
    { text: "  ", role: "D", createdAt: T0 },
    { id: "ok", text: "有效", role: "mitive", createdAt: T0 - M, fulfilled: 1, fulfilledAt: "nope" },
  ],
});
assert(dirty.version === 1 && dirty.wishes.length === 2 && dirty.wishes[0].id === "dup" && dirty.wishes[0].text === "A", "drops blanks, keeps first id");
assert(dirty.wishes[1].fulfilled === true && typeof dirty.wishes[1].fulfilledAt === "number", "fulfilledAt coerced");

// ---- store key is isolated from logout / pool import / remote update
const mem = (() => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
})();
const isolated = createWishStore(mem);
isolated.add("想學游泳", { role: "mitive", now: T0, id: "iso1" });
assert(mem.getItem(WISH_STORAGE_KEY).includes("想學游泳"), "written to the wishes key");
isolated.toggle("iso1", { role: "D", now: T0 + M });
assert(isolated.get().wishes[0].fulfilled === true, "store toggle persists");
isolated.remove("iso1", { role: "mitive" });
assert(isolated.get().wishes.length === 0, "store delete persists");
isolated.add("還想再許一個", { role: "mitive", now: T0, id: "keep" });

// The default store (used by the app) must survive import / remote apply / logout.
const appStore = createWishStore();
appStore.add("隔離測試願望", { role: "D", now: T0, id: "persist-1" });
const before = appStore.get().wishes.find((w) => w.id === "persist-1");
assert(before && before.text === "隔離測試願望", "default store accepts a wish");
const snapshot = store.exportJSON();
assert(!snapshot.includes("隔離測試願望") && !snapshot.includes("persist-1"), "export JSON does not include wishes");
store.importJSON(snapshot);
assert(appStore.get().wishes.some((w) => w.id === "persist-1"), "JSON import does not wipe wishes");
store.applyRemoteContent({
  version: 1,
  publishedAt: "2026-12-04T12:00:00+08:00",
  pools: store.getPools(),
  gameSettings: store.get().gameSettings,
});
assert(appStore.get().wishes.some((w) => w.id === "persist-1"), "更新題庫 does not wipe wishes");
clearRole();
assert(appStore.get().wishes.some((w) => w.id === "persist-1"), "logout does not wipe wishes");
appStore.remove("persist-1", { role: "D" });

console.log("wishes tests ok");
