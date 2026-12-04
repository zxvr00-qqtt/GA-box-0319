import { store, buildDefaultData, clampGridSize, gridSizeFromSettings } from "../js/store.js";
import { buildGridState, shuffleRemainingCells, gridSizeOf, canConfigureGame } from "../js/games.js";
import { buildContentPayload } from "../js/publish.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(clampGridSize(2) === 2 && clampGridSize(9) === 9, "accepts 2–9");
assert(clampGridSize(1) === 2 && clampGridSize(12) === 9, "clamps outside 2–9");
assert(clampGridSize("nope", 4) === 4, "invalid falls back");

assert(gridSizeFromSettings({ size: 7 }) === 7, "explicit size wins");
assert(gridSizeFromSettings({ rows: 5, cols: 5 }) === 5, "square rows×cols migrate to size");
assert(gridSizeFromSettings({ rows: 4, cols: 4 }) === 4, "current 4×4 default stays 4");
assert(gridSizeFromSettings({ rows: 3, cols: 4 }) === 3, "non-square migrates to 3×3");
assert(gridSizeFromSettings({ rows: 4, cols: 5 }) === 3, "4×5 migrates to 3×3");
assert(gridSizeFromSettings({}, 4) === 4, "missing size uses fallback");
assert(gridSizeOf({ size: 8, rows: 3, cols: 3 }) === 8, "size is the source of truth");

store.resetToDefault();
const def = store.getGameSettings("grid");
assert(def.size === 4 && def.rows === 4 && def.cols === 4, "default grid is 4×4");
assert(buildDefaultData().gameSettings.grid.size === 4, "buildDefaultData uses size 4");

const applyGrid = (grid) => {
  store.applyRemoteContent({
    version: 1,
    publishedAt: "2026-12-04T12:00:00+08:00",
    pools: store.getPools(),
    gameSettings: { ...store.get().gameSettings, grid },
  });
};
applyGrid({ poolIds: def.poolIds, rows: 5, cols: 5 });
assert(store.getGameSettings("grid").size === 5, "published square rows×cols migrate to size");
applyGrid({ poolIds: def.poolIds, rows: 3, cols: 4 });
assert(store.getGameSettings("grid").size === 3 && store.getGameSettings("grid").rows === 3, "published non-square becomes 3×3");
store.setGameSettings("grid", { size: 9 });
assert(store.getGameSettings("grid").size === 9 && store.getGameSettings("grid").cols === 9, "size 9 writes rows/cols aliases");
store.setGameSettings("grid", { size: 1 });
assert(store.getGameSettings("grid").size === 2, "size 1 is clamped to 2");
store.setGameSettings("grid", { poolIds: ["task"] });
assert(store.getGameSettings("grid").size === 2, "pool-only patch keeps the current size");

const items = [
  { id: "a", text: "蘋果", poolName: "獎", weight: 1 },
  { id: "b", text: "香蕉", poolName: "獎", weight: 1 },
  { id: "c", text: "櫻桃", poolName: "獎", weight: 1 },
  { id: "d", text: "葡萄", poolName: "獎", weight: 1 },
];
const built = buildGridState({ size: 2, poolIds: ["x"] }, items, () => 0);
assert(built.cells.length === 4 && built.size === 2, "2×2 has 4 cells");
assert(built.cells.every((cell) => cell.opened === false && cell.text), "new cells are closed and filled");
assert(built.signature.startsWith("2x2|"), "signature stays N×N compatible");

const cells = [
  { text: "已開A", poolName: "p", opened: true },
  { text: "剩B", poolName: "p", opened: false },
  { text: "剩C", poolName: "p", opened: false },
  { text: "已開D", poolName: "p", opened: true },
];
const frozen = JSON.parse(JSON.stringify(cells));
const shuffled = shuffleRemainingCells(cells, () => 0);
assert(cells[1].text === "剩B", "shuffle does not mutate the input");
assert(shuffled[0].text === "已開A" && shuffled[0].opened === true, "opened first cell stays");
assert(shuffled[3].text === "已開D" && shuffled[3].opened === true, "opened last cell stays");
const remainBefore = frozen.filter((c) => !c.opened).map((c) => c.text).sort().join();
const remainAfter = [shuffled[1], shuffled[2]].filter((c) => !c.opened).map((c) => c.text).sort().join();
assert(remainBefore === remainAfter && remainAfter === "剩B,剩C", "remaining prize multiset is unchanged");
assert(shuffled[1].text !== "剩B" || shuffled[2].text !== "剩C", "remaining prizes actually move with a rotating shuffle");
assert(shuffled[1].opened === false && shuffled[2].opened === false, "unopened cells stay unopened");

const noop = shuffleRemainingCells(
  [
    { text: "A", opened: true },
    { text: "B", opened: false },
    { text: "C", opened: true },
  ],
  () => 0
);
assert(noop[1].text === "B" && noop[0].text === "A", "a single remaining prize stays put");

assert(canConfigureGame("D") && !canConfigureGame("mitive"), "size change and reset stay D-only");

store.resetToDefault();
store.setGameSettings("grid", { size: 6, poolIds: ["exercise"] });
const payload = buildContentPayload({
  version: 9,
  publishedAt: "2026-12-04T21:00:00+08:00",
  pools: store.getPools(),
  gameSettings: store.get().gameSettings,
});
assert(payload.gameSettings.grid.size === 6, "publish includes grid size");
store.resetToDefault();
assert(store.getGameSettings("grid").size === 4, "back to default before apply");
store.applyRemoteContent(payload);
assert(store.getGameSettings("grid").size === 6, "更新題庫 delivers D's grid size");
assert(store.getGameSettings("grid").rows === 6, "delivered size also fills rows/cols");

console.log("grid tests ok");
