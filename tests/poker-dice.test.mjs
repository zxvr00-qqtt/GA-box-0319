import { POKER_RULES, comparePokerDice, evaluatePokerDice, normalizeHold } from "../js/poker-dice.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const name = (d) => evaluatePokerDice(d).name;
const win = (a, b) => comparePokerDice(a, b).outcome;

assert(name([6, 6, 6, 6, 6]) === "五條", "five of a kind");
assert(name([1, 1, 1, 1, 1]) === "五條", "five ones");
assert(name([2, 2, 2, 2, 5]) === "鐵支", "four of a kind");
assert(name([3, 3, 3, 5, 5]) === "葫蘆", "full house");
assert(name([2, 3, 4, 5, 6]) === "大順", "big straight");
assert(name([5, 4, 3, 2, 1]) === "小順", "small straight");
assert(name([4, 4, 4, 2, 6]) === "三條", "three of a kind");
assert(name([6, 6, 3, 3, 1]) === "兩胚", "two pair");
assert(name([5, 5, 1, 3, 2]) === "一胚", "one pair");
assert(name([1, 2, 4, 5, 6]) === "散牌", "high card");
assert(name([1, 3, 4, 5, 6]) === "散牌", "1-3-4-5-6 is not a straight");
assert(name([1, 2, 3, 4, 6]) === "散牌", "1-2-3-4-6 is not a straight");

// ranking across categories
assert(win([1, 1, 1, 1, 1], [6, 6, 6, 6, 5]) === "a", "五條 beats 鐵支");
assert(win([2, 2, 2, 2, 1], [6, 6, 6, 5, 5]) === "a", "鐵支 beats 葫蘆");
assert(win([1, 1, 1, 2, 2], [2, 3, 4, 5, 6]) === "a", "葫蘆 beats 大順");
assert(win([1, 2, 3, 4, 5], [6, 6, 6, 5, 4]) === "a", "小順 beats 三條");
assert(win([2, 2, 2, 1, 3], [6, 6, 5, 5, 4]) === "a", "三條 beats 兩胚");
assert(win([1, 1, 2, 2, 3], [6, 6, 5, 4, 3]) === "a", "兩胚 beats 一胚");
assert(win([1, 1, 2, 3, 4], [6, 5, 4, 3, 1]) === "a", "一胚 beats 散牌");

// same category tie-breaks
assert(win([6, 6, 6, 6, 6], [5, 5, 5, 5, 5]) === "a", "五條 compare pip");
assert(win([3, 3, 3, 3, 1], [2, 2, 2, 2, 6]) === "a", "鐵支 compare the four first");
assert(win([4, 4, 4, 4, 6], [4, 4, 4, 4, 2]) === "a", "鐵支 then kicker");
assert(win([5, 5, 5, 1, 1], [4, 4, 4, 6, 6]) === "a", "葫蘆 compare the three first");
assert(win([2, 2, 2, 6, 6], [2, 2, 2, 3, 3]) === "a", "葫蘆 then pair");
assert(win([2, 3, 4, 5, 6], [1, 2, 3, 4, 5]) === "a", "大順 beats 小順");
assert(win([1, 2, 3, 4, 5], [5, 4, 3, 2, 1]) === "draw", "same straight is a draw");
assert(win([3, 3, 3, 6, 1], [3, 3, 3, 5, 4]) === "a", "三條 kickers high to low");
assert(win([6, 6, 2, 2, 1], [5, 5, 4, 4, 6]) === "a", "兩胚 compare high pair");
assert(win([6, 6, 3, 3, 1], [6, 6, 2, 2, 5]) === "a", "兩胚 compare low pair");
assert(win([6, 6, 3, 3, 5], [6, 6, 3, 3, 2]) === "a", "兩胚 compare kicker");
assert(win([4, 4, 6, 2, 1], [4, 4, 5, 3, 2]) === "a", "一胚 kickers");
assert(win([6, 5, 4, 2, 1], [6, 5, 3, 2, 1]) === "a", "散牌 high to low");
assert(win([6, 5, 4, 2, 1], [1, 2, 4, 5, 6]) === "draw", "same dice different order is a draw");
assert(win([2, 2, 2, 2, 2], [2, 2, 2, 2, 2]) === "draw", "identical five is a draw");

// groups for highlighting
assert(evaluatePokerDice([6, 6, 3, 3, 1]).groups.join() === "0,1,2,3", "two pair highlights both pairs");
assert(evaluatePokerDice([1, 2, 4, 5, 6]).groups.length === 0, "high card highlights nothing");

// exhaustive: every hand gets a rank, compare is antisymmetric
let n = 0;
const all = [];
for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) for (let d = 1; d <= 6; d++) for (let e = 1; e <= 6; e++) all.push([a, b, c, d, e]);
for (const h of all) {
  const r = evaluatePokerDice(h).rank;
  assert(r >= 1 && r <= 8, "rank range");
  n++;
}
assert(n === 7776, "all hands");
for (let i = 0; i < all.length; i += 37) for (let j = 0; j < all.length; j += 53) {
  const x = win(all[i], all[j]);
  const y = win(all[j], all[i]);
  assert((x === "draw" && y === "draw") || (x === "a" && y === "b") || (x === "b" && y === "a"), "antisymmetric");
}
let bad = 0;
try { evaluatePokerDice([1, 2, 3]); } catch { bad++; }
try { evaluatePokerDice([1, 2, 3, 4, 7]); } catch { bad++; }
assert(bad === 2, "invalid dice rejected");
assert(normalizeHold(null).every((h) => !h) && normalizeHold([1, 0, true, false, 1]).join() === "true,false,true,false,true", "hold mask");
assert(POKER_RULES.length >= 5, "rules text");
console.log("poker-dice.test.mjs ok");
