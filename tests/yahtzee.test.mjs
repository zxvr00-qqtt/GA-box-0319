import { CATEGORIES, UPPER_BONUS, YAHTZEE_RULES, cardTotals, emptyCard, previewScores, scoreCategory } from "../js/yahtzee.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const s = (cat, d) => scoreCategory(cat, d);

assert(CATEGORIES.length === 13, "13 categories");
assert(s("ones", [1, 1, 3, 1, 5]) === 3 && s("sixes", [6, 6, 6, 2, 1]) === 18 && s("fours", [1, 2, 3, 5, 6]) === 0, "upper section");
assert(s("three", [4, 4, 4, 2, 1]) === 15 && s("three", [4, 4, 2, 2, 1]) === 0, "三條");
assert(s("three", [5, 5, 5, 5, 5]) === 25, "五條 also counts as 三條");
assert(s("four", [4, 4, 4, 4, 1]) === 17 && s("four", [4, 4, 4, 2, 1]) === 0, "四條");
assert(s("full", [3, 3, 3, 2, 2]) === 25 && s("full", [3, 3, 2, 2, 1]) === 0, "葫蘆");
assert(s("full", [6, 6, 6, 6, 6]) === 0, "五條不算葫蘆");
assert(s("small", [1, 2, 3, 4, 4]) === 30 && s("small", [2, 3, 4, 5, 1]) === 30 && s("small", [3, 4, 5, 6, 6]) === 30, "小順");
assert(s("small", [1, 2, 3, 5, 6]) === 0 && s("small", [1, 2, 4, 6, 6]) === 0, "not 小順");
assert(s("small", [1, 2, 3, 4, 5]) === 30, "大順 also counts as 小順");
assert(s("large", [1, 2, 3, 4, 5]) === 40 && s("large", [6, 5, 4, 3, 2]) === 40 && s("large", [1, 2, 3, 4, 6]) === 0, "大順");
assert(s("yahtzee", [2, 2, 2, 2, 2]) === 50 && s("yahtzee", [2, 2, 2, 2, 3]) === 0, "快艇");
assert(s("chance", [1, 2, 3, 4, 5]) === 15, "全選");
assert(Object.keys(previewScores([1, 1, 1, 1, 1])).length === 13, "preview covers all");

const card = emptyCard();
assert(cardTotals(card).total === 0 && cardTotals(card).filled === 0, "empty card");
Object.assign(card, { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18 });
let t = cardTotals(card);
assert(t.upper === 63 && t.bonus === UPPER_BONUS && t.total === 98, "upper 63 gets +35");
card.sixes = 12;
t = cardTotals(card);
assert(t.upper === 57 && t.bonus === 0, "upper 57 no bonus");
card.sixes = 24;
Object.assign(card, { three: 20, four: 0, full: 25, small: 30, large: 40, yahtzee: 50, chance: 22 });
t = cardTotals(card);
assert(t.upper === 69 && t.bonus === 35 && t.lower === 187 && t.total === 291 && t.complete, "full card totals");
assert(YAHTZEE_RULES.some((r) => r.includes("五顆同點不算葫蘆")), "rules explain full house");
let bad = 0;
try { scoreCategory("nope", [1, 1, 1, 1, 1]); } catch { bad++; }
assert(bad === 1, "unknown category rejected");
console.log("yahtzee.test.mjs ok");
