import { evaluateNiuniu, compareNiuniu, niuLabel, explainNiuniu, NIUNIU_RULES } from "../js/niuniu.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const ev = (d) => evaluateNiuniu(d);
const cmp = (a, b) => compareNiuniu(a, b).outcome;

/* ---- labels ---- */
assert(niuLabel(10) === "牛牛" && niuLabel(9) === "牛九" && niuLabel(1) === "牛一" && niuLabel(0) === "沒牛", "labels");

/* ---- 豹子 ---- */
for (let p = 1; p <= 6; p++) {
  const h = ev([p, p, p, p, p]);
  assert(h.type === "leopard" && h.pip === p && h.label === `豹子 ${p}`, `leopard ${p}`);
}
assert(cmp([6, 6, 6, 6, 6], [5, 5, 5, 5, 5]) === "a", "leopard 6 beats leopard 5");
assert(cmp([1, 1, 1, 1, 1], [2, 2, 2, 2, 2]) === "b", "leopard 1 loses to leopard 2");
assert(cmp([3, 3, 3, 3, 3], [3, 3, 3, 3, 3]) === "draw", "same leopard is a draw");
assert(cmp([1, 1, 1, 1, 1], [6, 6, 6, 4, 6]) === "a", "smallest leopard still beats 牛牛");

/* ---- 牛牛 and 牛九..牛一 ---- */
assert(ev([1, 3, 6, 4, 6]).label === "牛牛" && ev([1, 3, 6, 4, 6]).niu === 10, "1+3+6=10, rest 4+6=10 → 牛牛");
assert(ev([2, 2, 6, 5, 5]).label === "牛牛", "2+2+6=10, rest 5+5=10 → 牛牛");
assert(ev([2, 3, 5, 4, 6]).label === "牛牛", "2+3+5, rest 4+6 → 牛牛");
assert(ev([2, 4, 4, 6, 6]).label === "牛二" || ev([2, 4, 4, 6, 6]).label === "牛牛", "2+4+4 judged");
assert(ev([3, 3, 4, 6, 6]).label === "牛二", "3+3+4=10, rest 6+6=12 → 牛二");
// every 牛數 1..9 reachable
const want = { 1: [1, 3, 6, 5, 6], 2: [3, 3, 4, 6, 6], 3: [1, 3, 6, 1, 2], 4: [1, 3, 6, 2, 2], 5: [1, 3, 6, 2, 3], 6: [1, 3, 6, 2, 4], 7: [1, 3, 6, 1, 6], 8: [1, 3, 6, 2, 6], 9: [1, 3, 6, 3, 6] };
for (const [n, d] of Object.entries(want)) {
  const h = ev(d);
  assert(h.type === "niu" && h.niu === Number(n), `${d} should be 牛${n}, got ${h.label}`);
}
assert(ev([1, 3, 6, 5, 6]).restSum === 11, "rest 11 → 牛一");

/* ---- 沒牛 ---- */
assert(ev([1, 1, 1, 1, 2]).type === "none" && ev([1, 1, 1, 1, 2]).label === "沒牛", "all ones and a two: 沒牛");
assert(ev([1, 1, 1, 2, 2]).type === "none", "1,1,1,2,2: 沒牛");

/* ---- several triples: pick the best 牛數 ---- */
{
  // 2,4,4,6,6: 2+4+4=10 rest 6+6=12 → 牛二; 4+6+... no. 2+6+...: 2+4+6=12 no.
  const h = ev([2, 4, 4, 6, 6]);
  assert(h.label === "牛二", `2,4,4,6,6 → 牛二, got ${h.label}`);
}
{
  // 5,5,5,5,6: 5+5+...: 5+5+5=15 no; 5+5+6=16 no → 沒牛
  assert(ev([5, 5, 5, 5, 6]).type === "none", "5,5,5,5,6 沒牛");
}
{
  // 4,6,5,5,2: 4+6+... ; 5+5+...: 4+5+... ; triples: 4+6+5=15, 4+6+2=12, 4+5+5=14, 4+5+2=11, 6+5+5=16, 6+5+2=13, 5+5+2=12 → 沒牛
  assert(ev([4, 6, 5, 5, 2]).type === "none", "4,6,5,5,2 沒牛");
}
{
  // 1,4,5,2,6: 1+4+5=10 rest 2+6=8 → 牛八; 2+...: 1+2+...; 4+6+...=; 1+4+5 only? 2+4+... ; 1+3 no.
  // triples: 1+4+5=10 (rest 2+6=8), 1+4+2=7, 1+4+6=11, 1+5+2=8, 1+5+6=12, 1+2+6=9, 4+5+2=11, 4+5+6=15, 4+2+6=12, 5+2+6=13
  const h = ev([1, 4, 5, 2, 6]);
  assert(h.label === "牛八", `1,4,5,2,6 → 牛八, got ${h.label}`);
}
{
  // 2,3,5,4,6 has two ways: 2+3+5=10 rest 4+6=10 牛牛; 2+4+...: 3+...; 4+6+...
  // 3+5+...: also 2+3+5. 4+6+2=12, 3+4+...: 2+4+4 no.
  const h = ev([2, 3, 5, 4, 6]);
  assert(h.niu === 10, "best is 牛牛");
}
{
  // Construct a hand with two valid triples giving different 牛數.
  // 1,2,7? dice max 6. 6,4,6,4,4:
  // triples of 6,4,6,4,4: 6+4+6=16, 6+4+4=14, 6+6+4=16, 4+6+4=14, 6+4+4=14, 4+4+4=12, 6+4+4=14 ... none 10/20.
  // 3,3,4,1,6: 3+3+4=10 rest 1+6=7 牛七; 3+1+6=10 rest 3+4=7; 3+3+...; 4+6+...=; 1+...: 3+1+6=10.
  const h = ev([3, 3, 4, 1, 6]);
  assert(h.niu === 7, `3,3,4,1,6 → 牛七, got ${h.label}`);
}
{
  // 1,9? 4,4,2,3,5: 4+4+2=10 rest 3+5=8 牛八; 2+3+5=10 rest 4+4=8 牛八; 4+3+...: 4+3+5=12; 4+2+...:4+2+5=11, 4+2+3=9; 4+3+2=9; 3+5+4=12; 2+5+4=11; 3+5+2=10 rest 4+4.
  const h = ev([4, 4, 2, 3, 5]);
  assert(h.niu === 8, `4,4,2,3,5 → 牛八, got ${h.label}`);
}
{
  // 6,6,6,1,1: 6+6+...: 6+6+6=18; 6+6+1=13; 6+1+1=8 → 沒牛? 6+3 no. yes 沒牛
  assert(ev([6, 6, 6, 1, 1]).type === "none", "6,6,6,1,1 沒牛");
}
{
  // 20 sum triple: 6,6,8 no. 6,6,6,2,2: 6+6+6=18; 6+6+2=14; 6+2+2=10 rest 6+6=12 牛二
  const h = ev([6, 6, 6, 2, 2]);
  assert(h.label === "牛二", `6,6,6,2,2 → 牛二, got ${h.label}`);
  // 5,5,5,5,5 leopard handled above. 4,6,6,4,6: 4+6+6=16; 6+6+6=18; 4+4+6=14; 4+6+4=14 → 沒牛
}

/* ---- exhaustive: chosen 牛數 is the maximum over all triples, and leopard only when all equal ---- */
{
  let checked = 0;
  const idx = [];
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) idx.push([a, b, c]);
  for (let n = 0; n < 6 ** 5; n++) {
    const d = [];
    let x = n;
    for (let k = 0; k < 5; k++) {
      d.push((x % 6) + 1);
      x = Math.floor(x / 6);
    }
    const h = ev(d);
    checked++;
    if (d.every((v) => v === d[0])) {
      assert(h.type === "leopard", "leopard detection");
      continue;
    }
    let best = 0;
    for (const t of idx) {
      const s = t.reduce((q, i) => q + d[i], 0);
      if (s % 10) continue;
      const rest = [0, 1, 2, 3, 4].filter((i) => !t.includes(i));
      const rs = d[rest[0]] + d[rest[1]];
      best = Math.max(best, rs % 10 === 0 ? 10 : rs % 10);
    }
    if (best === 0) assert(h.type === "none", `${d} should be 沒牛`);
    else assert(h.type === "niu" && h.niu === best, `${d} best ${best} got ${h.label}`);
    if (h.type === "niu") {
      assert(h.triple.length === 3 && h.rest.length === 2, "split sizes");
      assert(h.tripleSum % 10 === 0, "triple is a multiple of 10");
      assert([...h.triple, ...h.rest].sort().join() === "0,1,2,3,4", "split covers all five");
    }
  }
  assert(checked === 7776, "all hands checked");
}

/* ---- comparison ---- */
assert(cmp([1, 3, 6, 4, 6], [1, 3, 6, 3, 6]) === "a", "牛牛 beats 牛九");
assert(cmp([1, 3, 6, 3, 6], [1, 3, 6, 2, 6]) === "a", "牛九 beats 牛八");
assert(cmp([1, 3, 6, 5, 6], [1, 1, 1, 1, 2]) === "a", "牛一 beats 沒牛");
assert(cmp([1, 1, 1, 1, 2], [1, 3, 6, 5, 6]) === "b", "沒牛 loses to 牛一");
assert(cmp([5, 5, 5, 5, 5], [1, 1, 1, 1, 2]) === "a", "leopard beats 沒牛");

// same 牛數: compare dice high → low
{
  // both 牛七: 1,3,6,1,6 sorted 6,6,3,1,1 ; 2,3,5,1,6 sorted 6,5,3,2,1 → first has 6 vs 5 at second position
  const a = [1, 3, 6, 1, 6];
  const b = [2, 3, 5, 1, 6];
  assert(ev(a).niu === 7 && ev(b).niu === 7, `both 牛七 (${ev(a).label}, ${ev(b).label})`);
  assert(cmp(a, b) === "a" && cmp(b, a) === "b", "same 牛數 decided by dice");
  assert(compareNiuniu(a, b).reason === "dice", "reason dice");
}
// same dice in different order = draw
assert(cmp([1, 3, 6, 1, 6], [6, 1, 6, 3, 1]) === "draw", "same multiset is a draw");
// both 沒牛
{
  const a = [1, 1, 1, 1, 2];
  const b = [1, 1, 1, 2, 2];
  assert(ev(a).type === "none" && ev(b).type === "none", "both 沒牛");
  assert(cmp(b, a) === "a", "沒牛: 2,2,1,1,1 beats 2,1,1,1,1");
  assert(cmp(a, [2, 1, 1, 1, 1]) === "draw", "沒牛 same dice draw");
}
// both 牛牛 decided by dice
{
  const a = [1, 3, 6, 4, 6]; // 6,6,4,3,1
  const b = [2, 3, 5, 5, 5]; // 5,5,5,3,2
  assert(ev(a).niu === 10 && ev(b).niu === 10, "both 牛牛");
  assert(cmp(a, b) === "a", "牛牛 tie broken by highest die");
}
// symmetry
{
  const hands = [[6, 6, 6, 6, 6], [1, 3, 6, 4, 6], [1, 3, 6, 3, 6], [1, 1, 1, 1, 2], [2, 3, 5, 5, 5], [3, 3, 4, 6, 6]];
  for (const a of hands) for (const b of hands) {
    const x = cmp(a, b);
    const y = cmp(b, a);
    const flip = { a: "b", b: "a", draw: "draw" };
    assert(flip[x] === y, `symmetry ${a} vs ${b}`);
  }
}

/* ---- errors and explanations ---- */
for (const bad of [[1, 2, 3], [1, 2, 3, 4, 7], [1, 2, 3, 4, 0], null, "12345"]) {
  let threw = false;
  try {
    ev(bad);
  } catch {
    threw = true;
  }
  assert(threw, `rejects ${JSON.stringify(bad)}`);
}
assert(explainNiuniu(ev([1, 3, 6, 4, 6])) === "1+3+6=10，剩 4+6=10", "explain niu");
assert(explainNiuniu(ev([2, 2, 2, 2, 2])) === "五顆都一樣", "explain leopard");
assert(NIUNIU_RULES.length >= 5, "rules text");

console.log("niuniu.test.mjs ok");
