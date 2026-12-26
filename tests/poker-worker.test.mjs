import { applyAction, createInvite, viewFor, GameError, GAME_KINDS, KIND_NAMES } from "../worker/game.js";
import { parseChatGameText, statusLine, DUEL_KIND_NAMES } from "../js/duel.js";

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

assert(GAME_KINDS.includes("poker") && KIND_NAMES.poker === "骰子梭哈" && DUEL_KIND_NAMES.poker === "骰子梭哈", "poker is a kind");
assert(GAME_KINDS.includes("yahtzee") && KIND_NAMES.yahtzee === "快艇骰子" && DUEL_KIND_NAMES.yahtzee === "快艇骰子", "yahtzee is a kind");
assert(parseChatGameText("🎲 邀請對戰：骰子梭哈")?.kind === "poker" && parseChatGameText("🎲 邀請對戰：快艇骰子")?.kind === "yahtzee", "invite cards");
assert(parseChatGameText("🎲 梭哈：平手")?.type === "result" && parseChatGameText("🎲 快艇：D 輸了")?.type === "result", "result lines");

for (const convo of ["greace", "marisa", "lisa"]) {
  let m = createInvite(null, { convo, by: "D", kind: "poker", now: t0 });
  let line;
  // first rolls: D 1,2,3,4,6 (散牌) ; player 3,3,5,5,1 (兩胚)
  ({ match: m } = applyAction(m, { by: convo, action: "accept", context: ctx, random: dice(1, 2, 3, 4, 6, 3, 3, 5, 5, 1), now: t0 + 1 }));
  assert(m.status === "playing" && m.round.dice.D.join() === "1,2,3,4,6" && m.round.dice.mitive.join() === "3,3,5,5,1", "server rolls both at start");
  const dv = viewFor(m, "D", t0 + 2);
  assert(dv.myDice.join() === "1,2,3,4,6" && dv.myHand.name === "散牌" && dv.oppDice === undefined && dv.canReroll, "D sees own dice and hand only");
  assert(!JSON.stringify(dv).includes("3,3,5,5,1"), "opponent dice hidden");
  throwsStatus(() => applyAction(m, { by: "D", action: "shake", now: t0 + 2 }), 409, "妞妞 shake not allowed");
  throwsStatus(() => applyAction(m, { by: "D", action: "pd-reroll", move: { hold: [true, true, true, true, true] }, now: t0 + 2 }), 400, "reroll with nothing to reroll");
  throwsStatus(() => applyAction(m, { by: "D", action: "pd-reroll", move: { hold: [true] }, now: t0 + 2 }), 400, "bad hold mask");

  // D keeps 2,3,4,6 and rerolls the 1 → 5 : 大順
  ({ match: m } = applyAction(m, { by: "D", action: "pd-reroll", move: { hold: [false, true, true, true, true] }, random: dice(5), now: t0 + 3 }));
  assert(m.round.dice.D.join() === "5,2,3,4,6" && m.round.stood.D && m.round.rerolled.D && m.status === "playing", "reroll keeps held dice and stands");
  throwsStatus(() => applyAction(m, { by: "D", action: "pd-reroll", move: { hold: [false, false, false, false, false] }, now: t0 + 4 }), 409, "already stood");
  throwsStatus(() => applyAction(m, { by: "D", action: "pd-stand", now: t0 + 4 }), 409, "stand twice");
  const dw = viewFor(m, "D", t0 + 4);
  assert(dw.myHand.name === "大順" && statusLine(dw) === "等待對方定牌…", `waiting: ${statusLine(dw)}`);
  const pw = viewFor(m, convo, t0 + 4);
  assert(pw.oppStood === true && pw.myStood === false && statusLine(pw).includes("已經定牌"), "player sees D stood");

  // player stands directly: 兩胚
  ({ match: m, line } = applyAction(m, { by: convo, action: "pd-stand", now: t0 + 5 }));
  assert(m.status === "finished" && line === `🎲 梭哈：${convo.toUpperCase()} 輸了`, `result line ${line}`);
  const de = viewFor(m, "D", t0 + 5);
  assert(de.result.winner === "D" && de.result.myLabel === "大順" && de.result.oppLabel === "兩胚" && de.oppDice.join() === "3,3,5,5,1", "reveal");
  assert(de.penalty === "跳繩一分鐘" && de.tally.me === 1, "penalty and tally");

  // rematch: player rerolls into 五條, D stands; draw case after
  ({ match: m } = applyAction(m, { by: "D", action: "rematch", context: ctx, random: dice(6, 6, 2, 3, 4, 1, 1, 1, 1, 2), now: t0 + 6 }));
  ({ match: m } = applyAction(m, { by: convo, action: "pd-reroll", move: { hold: [true, true, true, true, false] }, random: dice(1), now: t0 + 7 }));
  ({ match: m, line } = applyAction(m, { by: "D", action: "pd-stand", now: t0 + 8 }));
  assert(m.status === "finished" && line === "🎲 梭哈：D 輸了" && viewFor(m, convo).result.myLabel === "五條", "五條 wins");

  ({ match: m } = applyAction(m, { by: "D", action: "rematch", context: ctx, random: dice(2, 3, 4, 5, 6, 6, 5, 4, 3, 2), now: t0 + 9 }));
  ({ match: m } = applyAction(m, { by: "D", action: "pd-stand", now: t0 + 10 }));
  ({ match: m, line } = applyAction(m, { by: convo, action: "pd-stand", now: t0 + 11 }));
  const dr = viewFor(m, "D");
  assert(line === "🎲 梭哈：平手" && dr.result.outcome === "draw" && !dr.penalty && dr.tally.rounds === 2, "same straight draw, no penalty");
}
throwsStatus(() => applyAction(createInvite(null, { convo: "lisa", by: "D", kind: "poker", now: t0 }), { by: "marisa", action: "accept", now: t0 }), 403, "others cannot join");
console.log("poker worker tests ok");
