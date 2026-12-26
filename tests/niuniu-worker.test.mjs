import { applyAction, createInvite, resultLine, viewFor, GameError, GAME_KINDS, KIND_NAMES } from "../worker/game.js";
import { parseChatGameText, statusLine, revealLines, DUEL_KIND_NAMES } from "../js/duel.js";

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

assert(GAME_KINDS.includes("niuniu") && KIND_NAMES.niuniu === "骰子妞妞" && DUEL_KIND_NAMES.niuniu === "骰子妞妞", "niuniu is a game kind");
assert(parseChatGameText("🎲 邀請對戰：骰子妞妞")?.kind === "niuniu", "invite card recognised");
assert(parseChatGameText("🎲 妞妞：D 輸了")?.type === "result" && parseChatGameText("🎲 妞妞：平手")?.type === "result", "result lines recognised");

for (const convo of ["greace", "marisa", "lisa"]) {
  let m = createInvite(null, { convo, by: convo, kind: "niuniu", now: t0 });
  assert(m.kind === "niuniu" && m.status === "invited", `${convo} can be invited to 妞妞`);
  ({ match: m } = applyAction(m, { by: "D", action: "accept", context: ctx, now: t0 + 1 }));
  assert(m.status === "playing" && m.roundNo === 1 && !m.round.dice.D && !m.round.dice.mitive, "round starts with no dice");
  throwsStatus(() => applyAction(m, { by: "D", action: "roll", now: t0 + 2 }), 409, "比大小 roll is not accepted in 妞妞");

  // player shakes first: 1,3,6,4,6 → 牛牛
  ({ match: m } = applyAction(m, { by: convo, action: "shake", random: dice(1, 3, 6, 4, 6), now: t0 + 3 }));
  throwsStatus(() => applyAction(m, { by: convo, action: "shake", now: t0 + 4 }), 409, "one shake each");
  const pv = viewFor(m, convo, t0 + 4);
  assert(pv.myDice.join() === "1,3,6,4,6" && pv.myHand.label === "牛牛" && pv.myHand.triple.length === 3 && pv.myHand.rest.length === 2, "own dice and judgement shown");
  assert(pv.oppRolled === false && pv.oppDice === undefined, "opponent not rolled yet");
  assert(statusLine(pv) === "等待對方搖骰…", `waiting text: ${statusLine(pv)}`);
  const dv = viewFor(m, "D", t0 + 4);
  assert(dv.myDice === null && dv.myHand === null && dv.oppRolled === true && dv.oppDice === undefined, "D cannot see the other dice");
  assert(!JSON.stringify(dv).includes("1,3,6,4,6") && !JSON.stringify(dv).includes("[1,3,6,4,6]"), "dice not leaked in D's view");
  assert(statusLine(dv).includes("已經搖好了"), `D sees the other side is ready: ${statusLine(dv)}`);

  // D shakes 2,3,5,5,5 → 牛牛 too; dice 6,6,4,3,1 vs 5,5,5,3,2 → player wins on dice
  let line;
  ({ match: m, line } = applyAction(m, { by: "D", action: "shake", random: dice(2, 3, 5, 5, 5), now: t0 + 5 }));
  assert(m.status === "finished" && line === "🎲 妞妞：D 輸了", `result line: ${line}`);
  const dEnd = viewFor(m, "D", t0 + 5);
  assert(dEnd.oppDice.join() === "1,3,6,4,6" && dEnd.result.winner === convo && dEnd.result.loser === "D" && dEnd.result.reason === "dice", "reveal shows both and the tie-break");
  assert(dEnd.result.myLabel === "牛牛" && dEnd.result.oppLabel === "牛牛" && dEnd.oppHand.label === "牛牛", "labels");
  assert(dEnd.penalty === "跳繩一分鐘" && dEnd.tally.me === 0 && dEnd.tally.opp === 1 && dEnd.tally.rounds === 1, "tally and penalty");
  assert(revealLines(dEnd).some((l) => l.includes("牛數一樣")), "tie-break explained");
  const pEnd = viewFor(m, convo, t0 + 5);
  assert(pEnd.result.winner === convo && pEnd.oppDice.join() === "2,3,5,5,5" && pEnd.tally.me === 1, "player's view of the win");
  throwsStatus(() => applyAction(m, { by: "D", action: "shake", now: t0 + 6 }), 409, "no shaking after the reveal");

  // rematch keeps the tally; leopard beats 牛牛; draw gives no penalty
  ({ match: m } = applyAction(m, { by: convo, action: "rematch", context: ctx, now: t0 + 7 }));
  assert(m.status === "playing" && m.roundNo === 2 && m.tally.mitive === 1, "rematch");
  ({ match: m } = applyAction(m, { by: "D", action: "shake", random: dice(1, 3, 6, 4, 6), now: t0 + 8 }));
  ({ match: m, line } = applyAction(m, { by: convo, action: "shake", random: dice(2, 2, 2, 2, 2), now: t0 + 9 }));
  assert(line === "🎲 妞妞：D 輸了" && viewFor(m, convo, t0 + 9).result.myLabel === "豹子 2", "豹子 2 beats 牛牛");
  ({ match: m } = applyAction(m, { by: "D", action: "rematch", context: ctx, now: t0 + 10 }));
  ({ match: m } = applyAction(m, { by: "D", action: "shake", random: dice(6, 1, 3, 1, 6), now: t0 + 11 }));
  ({ match: m, line } = applyAction(m, { by: convo, action: "shake", random: dice(1, 6, 6, 3, 1), now: t0 + 12 }));
  const draw = viewFor(m, "D", t0 + 12);
  assert(line === "🎲 妞妞：平手" && draw.result.outcome === "draw" && !draw.penalty && draw.tally.rounds === 2, "same dice → draw, no penalty, tally unchanged");
  assert(statusLine(draw) === "平手", "draw headline");

  // leaving
  ({ match: m } = applyAction(m, { by: "D", action: "leave", now: t0 + 13 }));
  assert(m.status === "closed", "leave after finish closes");
}
throwsStatus(() => applyAction(createInvite(null, { convo: "lisa", by: "D", kind: "niuniu", now: t0 }), { by: "marisa", action: "accept", now: t0 }), 403, "other players cannot join");
assert(typeof resultLine === "function", "resultLine exported");
console.log("niuniu worker tests ok");
