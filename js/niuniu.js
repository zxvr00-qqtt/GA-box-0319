/**
 * 骰子妞妞 (five-dice niu niu): judge one hand and compare two hands.
 * Pure functions, no DOM. Imported by the Worker (which decides) and by the UI/tests.
 *
 * Hand strength (high → low):
 *   豹子 (all five equal, 6 > … > 1)  >  牛牛  >  牛九 … 牛一  >  沒牛
 * 有牛: some three dice add up to a multiple of 10 (10 or 20). The other two decide the
 * 牛數: their sum mod 10, where 0 means 牛牛. When several triples work, the one that
 * gives the biggest 牛數 is used.
 * Ties (same 牛數, or both 沒牛): compare all five dice sorted high → low; all equal = draw.
 */

export const NIUNIU_DICE = 5;
const CN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

export function normalizeFive(dice) {
  if (!Array.isArray(dice) || dice.length !== NIUNIU_DICE) throw new Error("需要五顆骰子。");
  return dice.map((v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 6) throw new Error("骰子點數要是 1 到 6。");
    return n;
  });
}

export function niuLabel(niu) {
  if (niu === 10) return "牛牛";
  if (niu >= 1 && niu <= 9) return `牛${CN[niu]}`;
  return "沒牛";
}

const TRIPLES = [];
for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) TRIPLES.push([a, b, c]);

/** Judge five dice. Returns type, niu, the chosen triple / rest (indices into `dice`), label. */
export function evaluateNiuniu(dice) {
  const d = normalizeFive(dice);
  const sorted = d.slice().sort((x, y) => y - x);
  if (d.every((v) => v === d[0])) {
    return { type: "leopard", niu: 0, pip: d[0], dice: d, sorted, triple: [], rest: [], tripleSum: 0, restSum: 0, label: `豹子 ${d[0]}` };
  }
  let best = null;
  for (const t of TRIPLES) {
    const sum = t.reduce((s, i) => s + d[i], 0);
    if (sum % 10 !== 0) continue;
    const rest = [0, 1, 2, 3, 4].filter((i) => !t.includes(i));
    const restSum = d[rest[0]] + d[rest[1]];
    const niu = restSum % 10 === 0 ? 10 : restSum % 10;
    if (!best || niu > best.niu) best = { triple: t, rest, tripleSum: sum, restSum, niu };
    if (best.niu === 10) break;
  }
  if (!best) {
    return { type: "none", niu: 0, pip: 0, dice: d, sorted, triple: [], rest: [], tripleSum: 0, restSum: 0, label: "沒牛" };
  }
  return { type: "niu", pip: 0, dice: d, sorted, ...best, label: niuLabel(best.niu) };
}

function strength(h) {
  if (h.type === "leopard") return 11;
  if (h.type === "niu") return h.niu;
  return 0;
}

function compareSorted(a, b) {
  for (let i = 0; i < NIUNIU_DICE; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

/**
 * Compare hand A with hand B. Returns { a, b, outcome: "a" | "b" | "draw", reason }.
 * reason: "leopard" | "niu" | "dice" (tie broken by dice) | "draw".
 */
export function compareNiuniu(diceA, diceB) {
  const a = evaluateNiuniu(diceA);
  const b = evaluateNiuniu(diceB);
  let outcome;
  let reason;
  if (a.type === "leopard" && b.type === "leopard") {
    outcome = a.pip === b.pip ? "draw" : a.pip > b.pip ? "a" : "b";
    reason = outcome === "draw" ? "draw" : "leopard";
  } else if (strength(a) !== strength(b)) {
    outcome = strength(a) > strength(b) ? "a" : "b";
    reason = a.type === "leopard" || b.type === "leopard" ? "leopard" : "niu";
  } else {
    const c = compareSorted(a.sorted, b.sorted);
    outcome = c === 0 ? "draw" : c > 0 ? "a" : "b";
    reason = c === 0 ? "draw" : "dice";
  }
  return { a, b, outcome, reason };
}

/** Short explanation of how the hand was judged, e.g. "1+3+6=10，剩 4+6=10". */
export function explainNiuniu(hand) {
  if (!hand) return "";
  if (hand.type === "leopard") return "五顆都一樣";
  if (hand.type !== "niu") return "任三顆都湊不出 10 的倍數";
  const t = hand.triple.map((i) => hand.dice[i]).join("+");
  const r = hand.rest.map((i) => hand.dice[i]).join("+");
  return `${t}=${hand.tripleSum}，剩 ${r}=${hand.restSum}`;
}

export const NIUNIU_RULES = Object.freeze([
  "每人 5 顆骰子，各自按「搖骰」，只看得到自己的。",
  "從 5 顆裡挑 3 顆，加起來是 10 或 20 就是「有牛」；剩下 2 顆相加，取個位數就是牛數。",
  "剩下 2 顆加起來是 10 或 20，就是最大的「牛牛」。",
  "有好幾種挑法時，系統會自動選牛數最大的那一種。",
  "大小：豹子（五顆一樣）＞ 牛牛 ＞ 牛九 ＞ … ＞ 牛一 ＞ 沒牛。豹子之間比點數，6 最大。",
  "牛數一樣（或都沒牛）時，把 5 顆由大到小一顆一顆比；全部一樣就是平手。",
  "雙方都搖完就自動開牌，輸的一方可以再來一局。",
]);
