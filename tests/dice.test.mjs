import { drawDiceItems, store, buildDefaultData } from "../js/store.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const items = [
  { id: "a", text: "深蹲", weight: 1 },
  { id: "b", text: "棒式", weight: 1 },
  { id: "c", text: "臀橋", weight: 1 },
  { id: "d", text: "弓步", weight: 1 },
];

assert(drawDiceItems([], 3).length === 0, "empty pool yields no picks");
assert(drawDiceItems(items, 0).length === 1, "count below 1 still draws one");
assert(drawDiceItems(items, 9).length === 6, "count above 6 is capped");

const unique = drawDiceItems(items, 4, () => 0);
assert(unique.length === 4, "draws requested count");
const ids = unique.map((item) => item.id);
assert(new Set(ids).size === 4, `avoids duplicates when pool is large enough: ${ids.join(",")}`);

const seq = [0, 0, 0, 0, 0, 0];
let i = 0;
const alwaysFirst = () => {
  const value = seq[i] ?? 0;
  i += 1;
  return value;
};
const partial = drawDiceItems(items, 3, alwaysFirst);
assert(new Set(partial.map((item) => item.id)).size === 3, "weighted first-picks still unique");

const short = drawDiceItems(items.slice(0, 2), 5, () => 0);
assert(short.length === 5, "fills count even when pool is smaller");
assert(short.every((item) => item.id === "a" || item.id === "b"), "repeats only after unique items are used");
assert(new Set(short.slice(0, 2).map((item) => item.id)).size === 2, "first unique slots stay distinct");

store.resetToDefault();
store.setGameSettings("dice", { diceCount: 4 });
assert(store.getGameSettings("dice").diceCount === 4, "persists a count between 1 and 6");
store.setGameSettings("dice", { diceCount: 9 });
assert(store.getGameSettings("dice").diceCount === 6, "sanitizes counts above 6");
store.setGameSettings("dice", { diceCount: 0 });
assert(store.getGameSettings("dice").diceCount === 1, "sanitizes counts below 1");

assert(buildDefaultData().gameSettings.dice.diceCount === 1, "default remains 1");

console.log("dice tests ok");
