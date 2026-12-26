import { applyAction, createInvite, viewFor, GameError } from "../worker/game.js";
import { CATEGORIES, cardTotals } from "../js/yahtzee.js";
import { statusLine } from "../js/duel.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function throwsStatus(fn, status, msg) {
  try {
    fn();
  } catch (err) {
    assert(err instanceof GameError && err.status === status, `${msg}: got ${err.status} ${err.message}`);
    return;
  }
  throw new Error(`${msg}: did not throw`);
}
function dice(...faces) {
  const q = [...faces];
  return () => (q.length ? (q.shift() - 1) / 6 + 0.01 : 0.5);
}
const ctx = { liarSettings: {}, liarPenalty: [], comparePenalty: [{ text: "跳繩一分鐘", weight: 1 }] };
const t0 = 1_800_000_000_000;

for (const convo of ["greace", "marisa", "lisa"]) {
  const P = convo;
  let m = createInvite(null, { convo, by: "D", kind: "yahtzee", now: t0 });
  ({ match: m } = applyAction(m, { by: P, action: "accept", context: ctx, now: t0 + 1 }));
  assert(m.status === "playing" && m.round.turn === "D" && m.round.dice === null && m.round.rolls === 0, "inviter D starts, no dice yet");
  let v = viewFor(m, "D");
  assert(v.turn === "D" && statusLine(v) === "輪到你，按「搖骰」", `start status ${statusLine(v)}`);
  throwsStatus(() => applyAction(m, { by: P, action: "yz-roll", now: t0 + 2 }), 409, "not your turn");
  throwsStatus(() => applyAction(m, { by: "D", action: "yz-score", move: { category: "ones" }, now: t0 + 2 }), 409, "score before rolling");
  throwsStatus(() => applyAction(m, { by: "D", action: "yz-hold", move: { hold: [true, false, false, false, false] }, now: t0 + 2 }), 409, "hold before rolling");

  // D rolls 1,2,3,4,6
  ({ match: m } = applyAction(m, { by: "D", action: "yz-roll", random: dice(1, 2, 3, 4, 6), now: t0 + 3 }));
  assert(m.round.dice.join() === "1,2,3,4,6" && m.round.rolls === 1, "first roll");
  // lock first four, opponent sees the locks
  ({ match: m } = applyAction(m, { by: "D", action: "yz-hold", move: { hold: [true, true, true, true, false] }, now: t0 + 4 }));
  const pv = viewFor(m, P);
  assert(pv.dice.join() === "1,2,3,4,6" && pv.hold.join() === "true,true,true,true,false" && pv.turn === "D", "opponent sees dice and locks");
  throwsStatus(() => applyAction(m, { by: P, action: "yz-hold", move: { hold: [false, false, false, false, false] }, now: t0 + 4 }), 409, "opponent cannot change locks");
  // reroll last → 5 : large straight
  ({ match: m } = applyAction(m, { by: "D", action: "yz-roll", move: { hold: [true, true, true, true, false] }, random: dice(5), now: t0 + 5 }));
  assert(m.round.dice.join() === "1,2,3,4,5" && m.round.rolls === 2 && m.round.hold.every((h) => !h), "reroll keeps held dice, clears locks");
  ({ match: m } = applyAction(m, { by: "D", action: "yz-roll", move: { hold: [false, false, false, false, false] }, random: dice(1, 2, 3, 4, 5), now: t0 + 6 }));
  assert(m.round.rolls === 3, "third roll");
  throwsStatus(() => applyAction(m, { by: "D", action: "yz-roll", now: t0 + 7 }), 409, "no fourth roll");
  throwsStatus(() => applyAction(m, { by: "D", action: "yz-score", move: { category: "nope" }, now: t0 + 7 }), 400, "unknown category");
  ({ match: m } = applyAction(m, { by: "D", action: "yz-score", move: { category: "large" }, now: t0 + 8 }));
  assert(m.round.cards.D.large === 40 && m.round.turn === "mitive" && m.round.dice === null && m.round.rolls === 0, "score large, turn passes");
  assert(m.round.last.category === "large" && m.round.last.score === 40, "last move recorded");
  throwsStatus(() => applyAction(m, { by: "D", action: "yz-score", move: { category: "small" }, now: t0 + 9 }), 409, "cannot score on opponent's turn");

  // player: roll, score
  ({ match: m } = applyAction(m, { by: P, action: "yz-roll", random: dice(6, 6, 6, 6, 6), now: t0 + 10 }));
  throwsStatus(() => applyAction(m, { by: P, action: "yz-roll", move: { hold: [true, true, true, true, true] }, now: t0 + 11 }), 400, "all held: nothing to reroll");
  ({ match: m } = applyAction(m, { by: P, action: "yz-score", move: { category: "yahtzee" }, now: t0 + 12 }));
  assert(m.round.cards.mitive.yahtzee === 50 && m.round.turn === "D", "player scores 快艇");

  // finish the game: D fills the rest; make D's upper exactly reach bonus.
  // D already has large=40. Remaining D: ones..sixes, three, four, full, small, yahtzee, chance (12).
  const dPlan = [
    ["ones", [1, 1, 1, 2, 3], 3],
    ["twos", [2, 2, 2, 3, 4], 6],
    ["threes", [3, 3, 3, 4, 5], 9],
    ["fours", [4, 4, 4, 5, 6], 12],
    ["fives", [5, 5, 5, 6, 1], 15],
    ["sixes", [6, 6, 6, 1, 2], 18],
    ["three", [2, 2, 2, 5, 6], 17],
    ["four", [3, 3, 3, 3, 1], 13],
    ["full", [4, 4, 4, 1, 1], 25],
    ["small", [2, 3, 4, 5, 5], 30],
    ["yahtzee", [1, 2, 3, 5, 6], 0],
    ["chance", [6, 5, 4, 2, 1], 18],
  ];
  const pPlan = [
    ["ones", [1, 2, 3, 4, 5], 1],
    ["twos", [2, 2, 3, 4, 5], 4],
    ["threes", [3, 3, 3, 4, 5], 9],
    ["fours", [4, 4, 5, 6, 1], 8],
    ["fives", [5, 5, 6, 1, 2], 10],
    ["sixes", [6, 6, 1, 2, 3], 12],
    ["three", [2, 2, 2, 3, 4], 13],
    ["four", [1, 2, 3, 4, 5], 0],
    ["full", [1, 2, 3, 4, 5], 0],
    ["small", [1, 2, 3, 4, 6], 30],
    ["large", [2, 3, 4, 5, 6], 40],
    ["chance", [1, 1, 1, 1, 1], 5],
  ];
  let now = t0 + 20;
  let line = "";
  for (let i = 0; i < 12; i++) {
    assert(m.round.turn === "D", `D turn ${i}`);
    ({ match: m } = applyAction(m, { by: "D", action: "yz-roll", random: dice(...dPlan[i][1]), now: now++ }));
    ({ match: m } = applyAction(m, { by: "D", action: "yz-score", move: { category: dPlan[i][0] }, now: now++ }));
    assert(m.round.cards.D[dPlan[i][0]] === dPlan[i][2], `D ${dPlan[i][0]} = ${dPlan[i][2]}, got ${m.round.cards.D[dPlan[i][0]]}`);
    if (i === 0) throwsStatus(() => applyAction(m, { by: P, action: "yz-score", move: { category: "yahtzee" }, now }), 409, "score before own roll");
    ({ match: m } = applyAction(m, { by: P, action: "yz-roll", random: dice(...pPlan[i][1]), now: now++ }));
    if (i === 0) throwsStatus(() => applyAction(m, { by: P, action: "yz-score", move: { category: "yahtzee" }, now }), 409, "cannot refill a filled box");
    ({ match: m, line } = applyAction(m, { by: P, action: "yz-score", move: { category: pPlan[i][0] }, now: now++ }));
  }
  assert(m.status === "finished", "game ends after 26 turns");
  const dt = cardTotals(m.round.cards.D);
  const pt = cardTotals(m.round.cards.mitive);
  assert(dt.upper === 63 && dt.bonus === 35 && dt.complete, `D upper bonus: ${JSON.stringify(dt)}`);
  assert(dt.total === 40 + 63 + 35 + 17 + 13 + 25 + 30 + 0 + 18, `D total ${dt.total}`);
  assert(pt.bonus === 0 && pt.complete, "player no bonus");
  const de = viewFor(m, "D");
  assert(de.result.myTotal === dt.total && de.result.oppTotal === pt.total && de.result.winner === "D", "final result");
  assert(de.penalty === "跳繩一分鐘" && de.tally.me === 1 && de.tally.rounds === 1, "penalty and tally");
  assert(line === `🎲 快艇：${convo.toUpperCase()} 輸了`, `line ${line}`);
  assert(CATEGORIES.every((c) => de.myCard[c] !== null && de.oppCard[c] !== null), "both cards full in view");
  throwsStatus(() => applyAction(m, { by: "D", action: "yz-roll", now }), 409, "no rolling after the end");

  // rematch alternates the starter
  ({ match: m } = applyAction(m, { by: P, action: "rematch", context: ctx, now: now + 1 }));
  assert(m.status === "playing" && m.round.turn === "mitive" && m.roundNo === 2 && m.tally.D === 1, "rematch: other player starts");
  assert(CATEGORIES.every((c) => m.round.cards.D[c] === null), "fresh card");
}
console.log("yahtzee worker tests ok");
