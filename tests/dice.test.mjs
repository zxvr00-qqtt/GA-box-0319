import { store, buildDefaultData } from "../js/store.js";
import { defaultLiarSettings } from "../js/liar-dice.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// Defaults: 骰鐘吹牛 rules, no dice count / index mode left over.
const defaults = buildDefaultData().gameSettings.dice;
assert(!("diceCount" in defaults) && !("mode" in defaults), "defaults no longer carry the old 抽出項目 fields");
assert(JSON.stringify(defaults.liar) === JSON.stringify(defaultLiarSettings()), "default liar rules");
assert(defaults.liar.wild === true && defaults.liar.zhai === true && defaults.liar.minCount === 2, "1 wild, 齋 and min 2 are on by default");
assert(defaults.liar.penaltyPoolIds.length === 0, "no loser penalty by default");
assert(defaults.poolIds.join() === "exercise", "poolIds still feeds 比大小 penalties");

// Settings that were saved or published before this change migrate safely.
store.resetToDefault();
store.applyRemoteContent({
  version: 5,
  publishedAt: "2026-12-04T05:00:00+08:00",
  pools: store.getPools(),
  gameSettings: { dice: { poolIds: ["exercise", "task"], diceCount: 4, mode: "multiplier" } },
});
let dice = store.getGameSettings("dice");
assert(dice.poolIds.join() === "exercise,task", "old published pools are kept");
assert(!("diceCount" in dice) && !("mode" in dice), "old diceCount and mode are dropped");
assert(dice.liar.minCount === 2 && dice.liar.wild && dice.liar.zhai, "old content gets default liar rules");

// Setting new rules, with bad values clamped.
store.setGameSettings("dice", { liar: { wild: false, zhai: true, minCount: 9, penaltyPoolIds: ["penalty", "penalty", ""] } });
dice = store.getGameSettings("dice");
assert(dice.liar.wild === false && dice.liar.zhai === true, "toggles persist");
assert(dice.liar.minCount === 5, "min opening count is capped at 5");
assert(dice.liar.penaltyPoolIds.join() === "penalty", "penalty pool ids are de-duplicated and cleaned");
store.setGameSettings("dice", { liar: { minCount: 0 } });
assert(store.getGameSettings("dice").liar.minCount === 1, "min opening count is at least 1");
assert(store.getGameSettings("dice").liar.wild === false, "a partial patch keeps the other rules");
store.setGameSettings("dice", { liar: { minCount: "abc" } });
assert(store.getGameSettings("dice").liar.minCount === 2, "an invalid count falls back to the default 2");
store.setGameSettings("dice", { poolIds: ["task"] });
assert(store.getGameSettings("dice").liar.penaltyPoolIds.join() === "penalty", "changing the 比大小 pools leaves the liar penalty pool alone");

// Round trip through export/import keeps clean dice settings.
store.resetToDefault();
store.setGameSettings("dice", { liar: { minCount: 3 } });
const exported = JSON.parse(store.exportJSON());
assert(exported.gameSettings.dice.liar.minCount === 3 && !("diceCount" in exported.gameSettings.dice), "export carries only the new fields");

console.log("dice tests ok");
