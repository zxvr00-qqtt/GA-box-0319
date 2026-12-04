import {
  createBet, settleBet, canSettle, betStatus, sortBets, countPending, addRaise, canRaise,
  canRematch, rematchFields, linkRematch, computeStats, resetBigPunishment, newlyTriggered,
  templateFromBet, betFromTemplate, sanitizeBetData, createBetStore, needsLoserDraw,
  describeResult, winnerFromRoll, loserOf, formatBetCopy, BET_STORAGE_KEY,
} from "../js/bets.js";
import { createRequire } from "node:module";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function throws(fn, msg) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, msg);
}

const T0 = Date.parse("2026-12-05T10:00:00+08:00");
const H = 3600 * 1000;
let n = 0;
const make = (over = {}, role = "D", now = T0) =>
  createBet({ title: `賭約${++n}`, deadline: now + 24 * H, drawRule: "none", ...over }, { role, now, id: `b${n}` });

// ---- create / validation
throws(() => createBet({ title: "", deadline: T0 + H }, { role: "D", now: T0 }), "title required");
throws(() => createBet({ title: "x" }, { role: "D", now: T0 }), "deadline required");
const a = make({ sideD: "會成功", sideM: "不會" });
assert(a.createdBy === "D" && a.result === null && a.raise === null, "fresh bet shape");
assert(make({}, "mitive").createdBy === "mitive", "mitive can create");

// ---- status + ordering
assert(betStatus(a, T0 + H) === "active", "active before deadline");
assert(betStatus(a, T0 + 25 * H) === "expired", "expired after deadline, unsettled");
const settledA = settleBet(a, "D", { role: "D", now: T0 + 30 * H });
assert(betStatus(settledA, T0 + 99 * H) === "settled", "settled wins over expiry");
const early = make({ deadline: T0 + 2 * H });
const late = make({ deadline: T0 + 48 * H });
const expired = make({ deadline: T0 - H });
const done = settleBet(make(), "mitive", { role: "D", now: T0 + 5 * H });
const order = sortBets([done, expired, late, early], T0).map((b) => b.id);
assert(order.join() === [early.id, late.id, expired.id, done.id].join(), `active first: ${order}`);
assert(countPending([done, expired, late], T0) === 1, "pending counts expired only");

// ---- settle permissions + outcomes
assert(canSettle("D") && !canSettle("mitive") && !canSettle(null), "only D settles");
throws(() => settleBet(make(), "D", { role: "mitive" }), "mitive cannot settle");
throws(() => settleBet(make(), "nope", { role: "D" }), "bad outcome rejected");
throws(() => settleBet(settledA, "mitive", { role: "D" }), "no double settle");
const dWin = settleBet(make(), "D", { role: "D", now: T0 + H });
assert(dWin.result.winner === "D" && loserOf(dWin.result) === "mitive", "D win -> mitive loses");
const mWin = settleBet(make(), "mitive", { role: "D", now: T0 + H });
assert(mWin.result.winner === "mitive" && loserOf(mWin.result) === "D", "mitive win");
assert(describeResult(mWin.result) === "mitive 贏", "describe win");

// ---- draw rules
const drawNone = settleBet(make({ drawRule: "none" }), "draw", { role: "D", now: T0 + H });
assert(drawNone.result.winner === null && loserOf(drawNone.result) === null, "draw none: no winner");
const drawBoth = settleBet(make({ drawRule: "both" }), "draw", { role: "D", now: T0 + H });
assert(drawBoth.result.winner === null, "draw both: still a draw");
const randomBet = make({ drawRule: "random" });
throws(() => settleBet(randomBet, "draw", { role: "D" }), "random draw needs a roll");
assert(winnerFromRoll(1) === "D" && winnerFromRoll(4) === "mitive" && winnerFromRoll(5) === "D", "roll parity");
const drawRoll = settleBet(randomBet, "draw", { role: "D", now: T0 + H, roll: 4 });
assert(drawRoll.result.outcome === "draw" && drawRoll.result.winner === "mitive" && drawRoll.result.tiebreakRoll === 4, "random tiebreak");
assert(describeResult(drawRoll.result).includes("擲出 4"), "describe tiebreak");
const withPool = make({ loserPoolIds: ["penalty"], drawRule: "none" });
assert(needsLoserDraw(withPool, "D") && !needsLoserDraw(withPool, "draw"), "pool draw on win only (draw none)");
assert(needsLoserDraw({ ...withPool, drawRule: "both" }, "draw"), "pool draw on draw-both");
assert(!needsLoserDraw(make(), "D"), "no pool, no draw");
const taskBet = settleBet(withPool, "D", { role: "D", now: T0 + H, loserTask: "深蹲 30 下" });
assert(taskBet.result.loserTask === "深蹲 30 下", "loser task kept");

// ---- raise
const open = make({ loserDoes: "伏地挺身 20" });
assert(canRaise(open), "can raise once");
const raised = addRaise(open, "再加 10 下", { role: "mitive", now: T0 + H });
assert(raised.raise.text === "再加 10 下" && raised.raise.by === "mitive", "raise recorded");
assert(!canRaise(raised), "only one raise");
throws(() => addRaise(raised, "又加", { role: "D" }), "second raise rejected");
throws(() => addRaise(open, "  ", { role: "D" }), "empty raise rejected");
throws(() => addRaise(dWin, "x", { role: "D" }), "no raise after settle");

// ---- rematch
assert(!canRematch(open) && canRematch(dWin) && !canRematch(drawNone), "rematch only after a decided bet");
const rf = rematchFields({ ...dWin, loserDoes: "伏地挺身 20" });
assert(rf.title.startsWith("雙倍或免除｜") && rf.linkedFrom === dWin.id, "rematch fields link back");
assert(rf.loserDoes === "伏地挺身 20（雙倍）", "rematch doubles the stake");
assert(rf.winnerGets.includes("mitive") && rf.winnerGets.includes("免除"), "rematch waives for loser");
throws(() => createBet(rf, { role: "mitive", now: T0 + 2 * H }), "rematch still needs a deadline");
const rematch = createBet({ ...rf, deadline: T0 + 30 * H }, { role: "mitive", now: T0 + 2 * H, id: "rm1" });
assert(rematch.linkedFrom === dWin.id, "rematch is linked");
const linked = linkRematch([dWin, rematch], dWin.id, rematch.id);
assert(linked[0].rematchId === "rm1" && !canRematch(linked[0]), "original knows its rematch; no second rematch");

// ---- stats + streaks
const results = ["D", "D", "D", "mitive", "draw", "mitive", "mitive"];
let t = T0;
const history = results.map((r) => {
  t += H;
  return settleBet(make({ drawRule: "none" }), r, { role: "D", now: t });
});
const stats = computeStats([...history, make()], { lossThreshold: 3 });
assert(stats.settledCount === 7, "only settled bets count");
assert(stats.D.win === 3 && stats.D.loss === 3 && stats.D.draw === 1, `D record ${JSON.stringify(stats.D)}`);
assert(stats.mitive.win === 3 && stats.mitive.loss === 3 && stats.mitive.draw === 1, "mirrored for mitive");
assert(stats.D.streak.type === "loss" && stats.D.streak.count === 2, `D streak ${JSON.stringify(stats.D.streak)}`);
assert(stats.mitive.streak.type === "win" && stats.mitive.streak.count === 2, "mitive streak");
assert(stats.D.bestWinStreak === 3, "best win streak");
assert(stats.D.winRate === 43, "win rate rounds");
assert(computeStats([]).D.streak.type === null, "empty stats have no streak");
// draw breaks a streak
const brk = ["D", "draw", "D"].map((r, i) => settleBet(make(), r, { role: "D", now: T0 + (i + 1) * H }));
assert(computeStats(brk).D.streak.type === "win" && computeStats(brk).D.streak.count === 1, "draw breaks streak");
assert(computeStats(brk).D.bestWinStreak === 1, "best streak broken by draw");
// random tiebreak counts as decided
const tb = settleBet(make({ drawRule: "random" }), "draw", { role: "D", now: T0 + H, roll: 3 });
const tbStats = computeStats([tb]);
assert(tbStats.D.win === 1 && tbStats.mitive.loss === 1 && tbStats.D.draw === 0, "tiebreak decides win/loss");

// ---- big punishment trigger + reset
const settings = { lossThreshold: 3, bigPunishment: "跳繩 200 下", resetAt: { D: 0, mitive: 0 } };
assert(stats.triggered.join() === "D,mitive", "both at 3 losses");
const two = history.slice(0, 5); // D W W W L D?  -> mitive losses = 3 (first three D wins)
assert(computeStats(two, settings).triggered.join() === "mitive", "mitive lost 3 of first 5");
const onlyTwo = history.slice(0, 2);
assert(computeStats(onlyTwo, settings).triggered.length === 0, "below threshold");
assert(newlyTriggered(history.slice(0, 2), history.slice(0, 3), settings).join() === "mitive", "third loss triggers");
assert(newlyTriggered(history.slice(0, 3), history.slice(0, 4), settings).length === 0, "already triggered isn't new");
const reset = resetBigPunishment(settings, "mitive", history[2].result.settledAt + 1);
assert(computeStats(history.slice(0, 3), reset).triggered.length === 0, "reset clears the counter");
assert(computeStats(history.slice(0, 3), reset).mitive.loss === 3, "reset keeps the record");
assert(computeStats(history.slice(0, 4), reset).mitive.lossesSinceReset === 0, "later D win isn't a mitive loss");
const off = computeStats(history, { ...settings, lossThreshold: 0 });
assert(off.triggered.length === 0, "threshold 0 turns it off");

// ---- templates
const src = make({ title: "練臀全做完", winnerGets: "免一次", loserDoes: "多做 10 下", loserPoolIds: ["penalty"], drawRule: "both", deadline: T0 + 48 * H });
const tpl = templateFromBet(src, { id: "tpl1" });
assert(tpl.id === "tpl1" && tpl.deadlineHours === 48 && tpl.drawRule === "both", "template keeps shape + span");
const fromTpl = betFromTemplate(tpl, { role: "D", now: T0 + 5 * H, id: "nb1" });
assert(fromTpl.deadline === T0 + 5 * H + 48 * H && fromTpl.result === null && fromTpl.title === "練臀全做完", "template opens a fresh bet");
assert(fromTpl.loserPoolIds.join() === "penalty", "template keeps pool ids");

// ---- JSON clean + storage
const data = sanitizeBetData(JSON.parse(JSON.stringify({ bets: [dWin, raised, rematch], templates: [tpl], settings })));
assert(data.bets.length === 3 && data.templates.length === 1, "JSON round trip");
assert(data.bets[0].result.winner === "D" && data.bets[1].raise.text === "再加 10 下", "round trip keeps fields");
assert(sanitizeBetData(null).bets.length === 0 && sanitizeBetData({ bets: [{ nope: 1 }] }).bets.length === 0, "garbage is dropped");
const mem = new Map();
const store = createBetStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) });
store.addBet(dWin);
store.addBet(open);
assert(store.get().bets.length === 2 && store.getBet(open.id).title === open.title, "store add/get");
store.updateBet(addRaise(open, "加碼", { role: "D" }));
assert(store.getBet(open.id).raise.text === "加碼", "store update");
store.addTemplate(tpl);
store.setSettings({ lossThreshold: 5, bigPunishment: "大處罰" });
assert(store.get().settings.lossThreshold === 5 && store.get().templates.length === 1, "store settings/templates");
store.deleteBet(dWin.id);
assert(store.get().bets.length === 1, "store delete");
assert(JSON.parse(mem.get(BET_STORAGE_KEY)).version === 1, "stored as plain JSON");

// ---- copy text
const copy = formatBetCopy(raised, { formatTime: () => "2026/12/05 10:00", now: T0 });
assert(copy.includes("【對賭】") && copy.includes("加注（mitive）：再加 10 下") && copy.includes("期限：2026/12/05 10:00"), "copy text");

console.log("bets tests ok");
