/**
 * 快艇骰子 (Yahtzee): the standard 13-box score card and its scoring.
 * Pure functions, no DOM. Imported by the Worker (which decides) and by the UI/tests.
 *
 * Upper section: 一點…六點 — sum of the dice showing that number.
 *   Upper total ≥ 63 → +35 bonus.
 * Lower section:
 *   三條   at least three alike → sum of all five dice
 *   四條   at least four alike  → sum of all five dice
 *   葫蘆   three alike + a pair of another number → 25. Five alike does NOT count as 葫蘆.
 *   小順   four in a row (1234 / 2345 / 3456) → 30
 *   大順   five in a row (12345 / 23456) → 40
 *   快艇   five alike → 50
 *   全選   sum of all five dice
 * (No extra-Yahtzee bonus and no joker rules.)
 */

export const YAHTZEE_DICE = 5;
export const UPPER_BONUS_AT = 63;
export const UPPER_BONUS = 35;
export const MAX_ROLLS = 3;

export const UPPER_CATS = Object.freeze(["ones", "twos", "threes", "fours", "fives", "sixes"]);
export const LOWER_CATS = Object.freeze(["three", "four", "full", "small", "large", "yahtzee", "chance"]);
export const CATEGORIES = Object.freeze([...UPPER_CATS, ...LOWER_CATS]);
export const CATEGORY_NAMES = Object.freeze({
  ones: "一點",
  twos: "二點",
  threes: "三點",
  fours: "四點",
  fives: "五點",
  sixes: "六點",
  three: "三條",
  four: "四條",
  full: "葫蘆",
  small: "小順",
  large: "大順",
  yahtzee: "快艇",
  chance: "全選",
});

export function normalizeFive(dice) {
  if (!Array.isArray(dice) || dice.length !== YAHTZEE_DICE) throw new Error("需要五顆骰子。");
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

const sum = (d) => d.reduce((s, v) => s + v, 0);

function hasRun(c, len) {
  let run = 0;
  for (let f = 1; f <= 6; f++) {
    run = c[f] ? run + 1 : 0;
    if (run >= len) return true;
  }
  return false;
}

/** Score five dice in one category (what the box would get if filled now). */
export function scoreCategory(category, dice) {
  if (!CATEGORIES.includes(category)) throw new Error("沒有這一格。");
  const d = normalizeFive(dice);
  const c = countsOf(d);
  const maxSame = Math.max(...c);
  const upperIdx = UPPER_CATS.indexOf(category);
  if (upperIdx >= 0) {
    const face = upperIdx + 1;
    return c[face] * face;
  }
  switch (category) {
    case "three":
      return maxSame >= 3 ? sum(d) : 0;
    case "four":
      return maxSame >= 4 ? sum(d) : 0;
    case "full":
      return c.includes(3) && c.includes(2) ? 25 : 0;
    case "small":
      return hasRun(c, 4) ? 30 : 0;
    case "large":
      return hasRun(c, 5) ? 40 : 0;
    case "yahtzee":
      return maxSame === 5 ? 50 : 0;
    case "chance":
      return sum(d);
    default:
      return 0;
  }
}

/** Preview for every category: { ones: 2, … }. */
export function previewScores(dice) {
  const out = {};
  for (const cat of CATEGORIES) out[cat] = scoreCategory(cat, dice);
  return out;
}

export function emptyCard() {
  const card = {};
  for (const cat of CATEGORIES) card[cat] = null;
  return card;
}

/** Totals for one card. */
export function cardTotals(card) {
  const c = card || {};
  const upper = UPPER_CATS.reduce((s, k) => s + (Number(c[k]) || 0), 0);
  const lower = LOWER_CATS.reduce((s, k) => s + (Number(c[k]) || 0), 0);
  const bonus = upper >= UPPER_BONUS_AT ? UPPER_BONUS : 0;
  const filled = CATEGORIES.filter((k) => c[k] !== null && c[k] !== undefined).length;
  const upperFilled = UPPER_CATS.filter((k) => c[k] !== null && c[k] !== undefined).length;
  return { upper, bonus, lower, total: upper + bonus + lower, filled, upperFilled, complete: filled === CATEGORIES.length };
}

export function normalizeHold(hold) {
  if (hold == null) return [false, false, false, false, false];
  if (!Array.isArray(hold) || hold.length !== YAHTZEE_DICE) throw new Error("保留的骰子格式不對。");
  return hold.map(Boolean);
}

export const YAHTZEE_RULES = Object.freeze([
  "兩人輪流，每人共 13 回合，每回合把分數填進計分表的一格。",
  "每回合最多搖 3 次。第 1、2 次搖完後，可以點骰子「保留」，再按「重搖」只重搖沒保留的。",
  "搖過至少 1 次後，點計分表上還沒填的格子就能填分；格子上會先顯示這一手能拿幾分。",
  "上區：一點到六點，各算該點數的總和。上區合計滿 63 分，加 35 分獎勵。",
  "三條／四條：至少 3／4 顆同點，得分為 5 顆總和。",
  "葫蘆：3 顆同點加另一個點數的一對，25 分（五顆同點不算葫蘆）。",
  "小順：連續 4 顆，30 分。大順：連續 5 顆，40 分。快艇：五顆同點，50 分。全選：5 顆總和。",
  "不符合的格子也可以填，但只能得 0 分。",
  "雙方 13 格都填完後比總分，高的贏，一樣就是平手。",
]);
