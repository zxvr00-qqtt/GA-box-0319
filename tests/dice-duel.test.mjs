import {
  classifyHand,
  compareHands,
  displayHandLabel,
  formatCompareText,
  betFieldsFromCompare,
  sanitizeDuelSettings,
  defaultDuelSettings,
  createDuelStore,
} from "../js/dice-duel.js";
import { recordSettledBet, computeStats, betStore, emptyBetData, canSettle } from "../js/bets.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function cmp(a, b, opts) {
  return compareHands(a, b, opts);
}

// classify
assert(classifyHand([4, 4, 4]).type === "leopard" && classifyHand([4, 4, 4]).pip === 4, "444 is 豹子 4");
assert(classifyHand([1, 1, 1]).label === "豹子 1", "111 label");
assert(classifyHand([4, 5, 6]).type === "straight" && classifyHand([4, 5, 6]).pip === 6, "456 is 順子");
assert(classifyHand([3, 1, 2]).type === "straight", "shuffled 123 is 順子");
assert(classifyHand([6, 1, 2]).type === "high", "612 is not a wrapping 順子");
assert(classifyHand([3, 3, 5]).type === "pair" && classifyHand([3, 3, 5]).pip === 3 && classifyHand([3, 3, 5]).kicker === 5, "335 is 一對 3");
assert(classifyHand([6, 6, 5]).label === "一對 6", "665 is 一對 6");
assert(classifyHand([2, 5, 6]).type === "high" && classifyHand([2, 5, 6]).sum === 13, "256 is 散牌 13");

// 444 vs 665, both modes
const off = { handRank: false, aceKill: false };
const on = { handRank: true, aceKill: false };
assert(cmp([6, 6, 5], [4, 4, 4], off).winner === "D" && cmp([6, 6, 5], [4, 4, 4], off).a.sum === 17, "sum mode: 665=17 beats 444=12");
assert(cmp([4, 4, 4], [6, 6, 5], on).winner === "D" && cmp([4, 4, 4], [6, 6, 5], on).a.type === "leopard", "牌型優先: 444 豹子 beats 665 一對");
assert(cmp([6, 6, 5], [4, 4, 4], on).winner === "mitive", "牌型優先: 665 loses to 444");

// 1 豹通殺, both scoring modes
assert(cmp([1, 1, 1], [6, 6, 6], { handRank: false, aceKill: true }).winner === "D", "tongsha on + sum: 111 beats 666");
assert(cmp([6, 6, 6], [1, 1, 1], { handRank: true, aceKill: true }).winner === "mitive", "tongsha on + 牌型: 666 loses to 111");
assert(cmp([1, 1, 1], [6, 6, 6], { handRank: true, aceKill: false }).winner === "mitive", "tongsha off + 牌型: 666 beats 111");
assert(cmp([1, 1, 1], [6, 6, 6], { handRank: false, aceKill: false }).winner === "mitive", "tongsha off + sum: 18 beats 3");
assert(cmp([1, 1, 1], [2, 3, 4], { handRank: true, aceKill: true }).winner === "D", "tongsha beats a 順子");
assert(cmp([1, 1, 1], [1, 1, 1], { handRank: true, aceKill: true }).outcome === "draw", "two 1-leopards tie");

// 456 vs 335
assert(cmp([4, 5, 6], [3, 3, 5], on).winner === "D" && cmp([4, 5, 6], [3, 3, 5], on).a.type === "straight", "牌型: 順子 456 beats 一對 3");
assert(cmp([4, 5, 6], [3, 3, 5], off).winner === "D", "sum: 15 beats 11");
assert(cmp([1, 2, 3], [4, 5, 6], on).winner === "mitive", "higher 順子 wins");

// 223 vs 226
assert(cmp([2, 2, 3], [2, 2, 6], on).winner === "mitive", "same pair, higher kicker wins");
assert(cmp([2, 2, 3], [2, 2, 6], off).winner === "mitive", "sum: 10 beats 7");
assert(cmp([5, 5, 1], [3, 3, 6], on).winner === "D", "higher pair beats lower pair even with smaller kicker");

// ties
assert(cmp([4, 4, 4], [4, 4, 4], on).outcome === "draw", "identical 豹子 is 平手");
assert(cmp([6, 6, 5], [6, 6, 5], off).outcome === "draw", "identical 一對 is 平手");
assert(cmp([4, 5, 6], [4, 5, 6], on).outcome === "draw", "identical 順子 is 平手");
assert(cmp([2, 5, 6], [3, 4, 6], off).outcome === "draw", "equal sums 13 = 平手 in sum mode");
assert(cmp([6, 5, 3], [6, 6, 2], off).outcome === "draw", "653 and 662 both 14, 平手 when 牌型優先 off");
assert(cmp([6, 5, 3], [6, 6, 2], on).winner === "mitive", "牌型優先: 一對 6 beats 散牌 14");

// labels
assert(displayHandLabel(classifyHand([4, 4, 4]), on) === "豹子 4", "label 豹子 4");
assert(displayHandLabel(classifyHand([6, 6, 5]), off) === "17 點", "sum mode shows total");
assert(displayHandLabel(classifyHand([1, 1, 1]), { handRank: true, aceKill: true }) === "1 豹通殺", "ace label");

// settings
assert(defaultDuelSettings().mode === "liar" && defaultDuelSettings().handRank === false && defaultDuelSettings().aceKill === false, "defaults");
assert(sanitizeDuelSettings({ mode: "compare", handRank: 1, aceKill: "yes" }).handRank === true, "truthy toggles");
assert(sanitizeDuelSettings({ mode: "nope" }).mode === "liar", "unknown mode falls back to 骰鐘吹牛");
assert(sanitizeDuelSettings({ mode: "draw" }).mode === "liar", "old saved 抽出項目 mode migrates to 骰鐘吹牛");
const mem = { map: new Map(), getItem(k){return this.map.has(k)?this.map.get(k):null;}, setItem(k,v){this.map.set(k,String(v));}, removeItem(k){this.map.delete(k);} };
const store = createDuelStore(mem);
assert(store.get().mode === "liar", "empty store defaults");
assert(store.set({ mode: "compare", handRank: true }).mode === "compare", "persists mode");
assert(store.get().handRank === true, "reads back");

// record into 對賭, including as mitive
assert(canSettle("mitive") === false, "settle is still D-only");
const finished = cmp([4, 4, 4], [6, 6, 5], on);
const fields = betFieldsFromCompare(finished, { loserTask: "深蹲 30 下", now: 1000 });
assert(fields.title === "骰子比大小", "bet title");
const recorded = recordSettledBet(fields, { outcome: finished.outcome, winner: finished.winner, loserTask: "深蹲 30 下" }, { role: "mitive", now: 1000, id: "bet_test_duel" });
assert(recorded.result.winner === "D" && recorded.result.settledBy === "mitive", "mitive can auto-record a dice result");
assert(recorded.result.loserTask === "深蹲 30 下", "punishment stored");
const data = emptyBetData();
data.bets = [recorded];
const stats = computeStats(data.bets, data.settings);
assert(stats.D.win === 1 && stats.mitive.loss === 1, "stats pick up the recorded duel");
assert(formatCompareText(finished, { loserTask: "深蹲 30 下" }).includes("D 贏"), "copy text names the winner");

console.log("dice-duel tests ok");
