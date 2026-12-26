/**
 * 骰子梭哈 (poker dice / 話呸): judge one five-dice hand and compare two hands.
 * Pure functions, no DOM. Imported by the Worker (which decides) and by the UI/tests.
 *
 * Strength (high → low), 6 is the highest pip and 1 the lowest:
 *   五條 (five of a kind)      compare the pip
 *   鐵支 (four of a kind)      compare the four, then the kicker
 *   葫蘆 (full house)          compare the three, then the pair
 *   順子 (straight)            大順 2-3-4-5-6 > 小順 1-2-3-4-5
 *   三條 (three of a kind)     compare the three, then the two kickers high → low
 *   兩胚 (two pair)            compare the high pair, the low pair, then the kicker
 *   一胚 (one pair)            compare the pair, then the three kickers high → low
 *   散牌 (high card)           compare all five high → low
 * Identical hands are a draw.
 */

export const POKER_DICE = 5;

export function normalizeFive(dice) {
  if (!Array.isArray(dice) || dice.length !== POKER_DICE) throw new Error("需要五顆骰子。");
  return dice.map((v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 6) throw new Error("骰子點數要是 1 到 6。");
    return n;
  });
}

function countsOf(d) {
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const v of d) c[v]++;
  return c;
}

/** Faces that appear exactly `n` times, highest first. */
function facesWith(c, n) {
  const out = [];
  for (let f = 6; f >= 1; f--) if (c[f] === n) out.push(f);
  return out;
}

/**
 * Judge five dice. Returns { rank, name, key, dice, sorted, groups }.
 * rank: 8 五條 … 1 散牌. key: tie-break numbers, compared left to right.
 * groups: indices into `dice` that make the hand (the matching dice), for highlighting.
 */
export function evaluatePokerDice(dice) {
  const d = normalizeFive(dice);
  const c = countsOf(d);
  const sorted = d.slice().sort((a, b) => b - a);
  const idxOf = (faces) => d.map((v, i) => (faces.includes(v) ? i : -1)).filter((i) => i >= 0);
  const make = (rank, name, key, faces) => ({ rank, name, key, dice: d, sorted, groups: idxOf(faces) });

  const five = facesWith(c, 5);
  if (five.length) return make(8, "五條", [five[0]], five);
  const four = facesWith(c, 4);
  if (four.length) return make(7, "鐵支", [four[0], facesWith(c, 1)[0]], four);
  const three = facesWith(c, 3);
  const pairs = facesWith(c, 2);
  if (three.length && pairs.length) return make(6, "葫蘆", [three[0], pairs[0]], [three[0], pairs[0]]);
  const uniq = sorted.join("");
  if (uniq === "65432") return make(5, "大順", [2], [1, 2, 3, 4, 5, 6]);
  if (uniq === "54321") return make(5, "小順", [1], [1, 2, 3, 4, 5]);
  if (three.length) return make(4, "三條", [three[0], ...facesWith(c, 1)], three);
  if (pairs.length === 2) return make(3, "兩胚", [pairs[0], pairs[1], facesWith(c, 1)[0]], pairs);
  if (pairs.length === 1) return make(2, "一胚", [pairs[0], ...facesWith(c, 1)], pairs);
  return make(1, "散牌", sorted, []);
}

/** Short label, e.g. "葫蘆", "大順". */
export function pokerLabel(hand) {
  return hand ? hand.name : "";
}

/**
 * Compare A with B. Returns { a, b, outcome: "a" | "b" | "draw" }.
 */
export function comparePokerDice(diceA, diceB) {
  const a = evaluatePokerDice(diceA);
  const b = evaluatePokerDice(diceB);
  let outcome = "draw";
  if (a.rank !== b.rank) outcome = a.rank > b.rank ? "a" : "b";
  else {
    const n = Math.max(a.key.length, b.key.length);
    for (let i = 0; i < n; i++) {
      const x = a.key[i] ?? 0;
      const y = b.key[i] ?? 0;
      if (x !== y) {
        outcome = x > y ? "a" : "b";
        break;
      }
    }
  }
  return { a, b, outcome };
}

/** Normalise a hold mask (true = keep) to five booleans. */
export function normalizeHold(hold) {
  if (hold == null) return [false, false, false, false, false];
  if (!Array.isArray(hold) || hold.length !== POKER_DICE) throw new Error("保留的骰子格式不對。");
  return hold.map(Boolean);
}

export const POKER_RULES = Object.freeze([
  "每人 5 顆骰子，由伺服器先搖一次，只看得到自己的。",
  "可以點骰子選「保留」，再按「重搖」把沒保留的重搖一次；每局最多重搖 1 次。",
  "不想重搖就直接按「定牌」。重搖之後會自動定牌。",
  "大小：五條 ＞ 鐵支 ＞ 葫蘆 ＞ 順子 ＞ 三條 ＞ 兩胚 ＞ 一胚 ＞ 散牌。",
  "順子：大順 2-3-4-5-6 ＞ 小順 1-2-3-4-5。",
  "同樣的牌型比點數：先比成組的點數，再比剩下的散骰，6 最大、1 最小。",
  "雙方都定牌就自動開牌，完全一樣就是平手。",
]);
