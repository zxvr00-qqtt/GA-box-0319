import {
  LIAR_TOTAL_DICE,
  addToTally,
  callOpen,
  canCallOpen,
  countBid,
  createRound,
  defaultLiarSettings,
  describeRules,
  emptyTally,
  faceRank,
  formatBid,
  formatLiarText,
  lowestFaceFor,
  minNextBid,
  opponentOf,
  placeBid,
  resultLines,
  resultSummary,
  rollHand,
  sanitizeLiarSettings,
  validateBid,
  wildActive,
} from "../js/liar-dice.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const wild = { wild: true, zhai: true, minCount: 2, penaltyPoolIds: [] };
const wildNoZhai = { ...wild, zhai: false };
const plain = { ...wild, wild: false, zhai: false };
const ok = (prev, next, s = wild) => validateBid(prev, next, s).ok;

// settings
assert(JSON.stringify(defaultLiarSettings()) === JSON.stringify(wild), "defaults: 1 wild, 齋 on, min 2, no penalty");
assert(sanitizeLiarSettings({ minCount: 99 }).minCount === 5, "min count capped at 5");
assert(sanitizeLiarSettings({ minCount: -3 }).minCount === 1, "min count at least 1");
assert(sanitizeLiarSettings({ wild: false }).zhai === true, "zhai stays stored even if wild is off");
assert(sanitizeLiarSettings({ penaltyPoolIds: ["a", "a", "b", 7] }).penaltyPoolIds.join() === "a,b,7", "penalty ids de-duplicated");
assert(sanitizeLiarSettings(null).wild === true, "garbage falls back to defaults");

// bid shape and opening bid
assert(!ok(null, { count: 1, face: 3 }), "opening below the minimum is rejected");
assert(ok(null, { count: 2, face: 6 }), "opening at the minimum is fine");
assert(ok(null, { count: 2, face: 1 }), "opening on 1s is fine");
assert(ok(null, { count: 1, face: 3 }, { ...wild, minCount: 1 }), "min count 1 allows a single die");
assert(!ok(null, { count: 4, face: 7 }), "face 7 is not a die");
assert(!ok(null, { count: 4, face: 0 }), "face 0 is not a die");
assert(!ok(null, { count: LIAR_TOTAL_DICE + 1, face: 2 }), "more than 10 dice is impossible");
assert(!ok(null, { count: 2.5, face: 2 }), "fractional counts are rejected");
assert(validateBid(null, { count: 1, face: 2 }, wild).error.includes("至少"), "opening error mentions the minimum");

// raising: higher count, or same count with a higher face
const prev = { count: 3, face: 4 };
assert(ok(prev, { count: 4, face: 2 }), "higher count with a lower face is a raise");
assert(ok(prev, { count: 3, face: 5 }), "same count, higher face is a raise");
assert(!ok(prev, { count: 3, face: 4 }), "repeating the bid is not a raise");
assert(!ok(prev, { count: 3, face: 3 }), "same count, lower face is rejected");
assert(!ok(prev, { count: 2, face: 6 }), "lower count is rejected");
assert(ok({ count: 3, face: 6 }, { count: 4, face: 2 }), "after 3 個 6 you must go up in count");

// 1s are the highest face when wild, the lowest when not
assert(faceRank(1, wild) === 7 && faceRank(1, plain) === 1 && faceRank(5, wild) === 5, "face ranks");
assert(ok({ count: 3, face: 6 }, { count: 3, face: 1 }, wild), "wild: 3 個 1 beats 3 個 6");
assert(!ok({ count: 3, face: 1 }, { count: 3, face: 6 }, wild), "wild: 3 個 6 does not beat 3 個 1");
assert(!ok({ count: 3, face: 2 }, { count: 3, face: 1 }, plain), "not wild: 3 個 1 is below 3 個 2");
assert(ok({ count: 3, face: 1 }, { count: 3, face: 2 }, plain), "not wild: 3 個 2 beats 3 個 1");
assert(ok({ count: 3, face: 1 }, { count: 4, face: 2 }, wild), "wild: after 3 個 1 go up in count");

// smallest legal next bid
assert(JSON.stringify(minNextBid(null, wild)) === JSON.stringify({ count: 2, face: 2 }), "opening suggestion");
assert(JSON.stringify(minNextBid(null, { ...wild, minCount: 4 })) === JSON.stringify({ count: 4, face: 2 }), "opening suggestion follows the minimum");
assert(JSON.stringify(minNextBid({ count: 3, face: 4 }, wild)) === JSON.stringify({ count: 3, face: 5 }), "next after 3 個 4");
assert(JSON.stringify(minNextBid({ count: 3, face: 6 }, wild)) === JSON.stringify({ count: 3, face: 1 }), "wild: next after 3 個 6 is 3 個 1");
assert(JSON.stringify(minNextBid({ count: 3, face: 6 }, plain)) === JSON.stringify({ count: 4, face: 1 }), "not wild: next after 3 個 6 is 4 個 1");
assert(JSON.stringify(minNextBid({ count: 3, face: 1 }, wild)) === JSON.stringify({ count: 4, face: 2 }), "wild: next after 3 個 1 is 4 個 2");
assert(minNextBid({ count: 10, face: 1 }, wild) === null, "nothing above 10 個 1 when wild");
assert(minNextBid({ count: 10, face: 6 }, plain) === null, "nothing above 10 個 6 when not wild");
assert(JSON.stringify(lowestFaceFor(5, { count: 3, face: 4 }, wild)) === JSON.stringify({ count: 5, face: 2 }), "lowest face for a higher count");

// the wild rule and 齋
assert(wildActive(wild, []) === true, "wild on, no bids: 1s are wild");
assert(wildActive(plain, []) === false, "wild off: never wild");
assert(wildActive(wild, [{ by: "D", count: 2, face: 3 }]) === true, "bids on other faces keep 1s wild");
assert(wildActive(wild, [{ by: "D", count: 2, face: 3 }, { by: "mitive", count: 2, face: 1 }]) === false, "齋: after a bid on 1, 1s stop being wild");
assert(wildActive(wildNoZhai, [{ by: "mitive", count: 2, face: 1 }]) === true, "without 齋, 1s stay wild after a bid on 1");

// counting
const hands = { D: [1, 2, 2, 3, 6], mitive: [2, 4, 1, 5, 5] };
let c = countBid(hands, { count: 4, face: 2 }, wild, []);
assert(c.exact === 3 && c.wilds === 2 && c.actual === 5, "2s: three exact plus two wild 1s");
assert(c.marks.D.join() === "wild,match,match,,", "D's counted dice are marked");
assert(c.marks.mitive.join() === "match,,wild,,", "mitive's counted dice are marked");
c = countBid(hands, { count: 2, face: 1 }, wild, []);
assert(c.exact === 2 && c.wilds === 0 && c.actual === 2, "a bid on 1s only counts 1s (no double counting)");
c = countBid(hands, { count: 4, face: 2 }, plain, []);
assert(c.actual === 3 && c.wilds === 0, "wild off: only exact 2s");
c = countBid(hands, { count: 4, face: 2 }, wild, [{ by: "D", count: 2, face: 1 }, { by: "mitive", count: 4, face: 2 }]);
assert(c.actual === 3 && c.wilds === 0, "齋 after a 1 bid: 1s no longer count for 2s");
c = countBid(hands, { count: 4, face: 2 }, wildNoZhai, [{ by: "D", count: 2, face: 1 }, { by: "mitive", count: 4, face: 2 }]);
assert(c.actual === 5, "no 齋: 1s still wild after a 1 bid");
c = countBid(hands, { count: 3, face: 5 }, wild, []);
assert(c.exact === 2 && c.wilds === 2 && c.actual === 4, "5s: two exact plus two wild");
assert(countBid({ D: [6, 6, 6, 6, 6], mitive: [6, 6, 6, 6, 6] }, { count: 10, face: 6 }, wild, []).actual === 10, "all ten dice can match");

// rolling
const rolled = rollHand(() => 0.999);
assert(rolled.length === 5 && rolled.every((n) => n === 6), "a hand is five dice, 1–6");
assert(rollHand(() => 0).every((n) => n === 1), "lowest roll is 1");

// a whole round
const round0 = createRound({ settings: wild, starter: "D", hands });
assert(round0.turn === "D" && round0.bids.length === 0 && !round0.result, "round starts with the starter's turn");
assert(!canCallOpen(round0), "cannot call 開 before any bid");
let threw = false;
try { callOpen(round0); } catch { threw = true; }
assert(threw, "calling 開 with no bid throws");

let round = placeBid(round0, { count: 2, face: 3 });
assert(round.turn === "mitive" && round.bids[0].by === "D", "bid passes the turn");
threw = false;
try { placeBid(round, { count: 2, face: 3 }); } catch (error) { threw = error.message.includes("更大"); }
assert(threw, "a non-raise is rejected with a reason");
round = placeBid(round, { count: 4, face: 2 });
assert(round.turn === "D" && round.bids.length === 2, "turns alternate");
assert(canCallOpen(round), "can call 開 after a bid");

// D (to move) calls on mitive's 4 個 2: actual is 5 (3 exact + 2 wild) → bidder mitive wins
let opened = callOpen(round);
assert(opened.result.caller === "D" && opened.result.bidder === "mitive", "the mover calls on the previous bidder");
assert(opened.result.actual === 5 && opened.result.wilds === 2, "reveal counts the wild 1s");
assert(opened.result.bidderWins && opened.result.winner === "mitive" && opened.result.loser === "D", "actual >= bid: the bidder wins");
assert(resultSummary(opened.result).startsWith("D 輸"), "summary names the loser first");
assert(resultLines(opened.result).length === 2 && resultLines(opened.result)[0] === "D 輸" && resultLines(opened.result)[1].includes("實際 5 個（含 2 個 1 當萬用）"), "strip lines: loser, then the count");
assert(formatLiarText(opened.result, { penalty: "做十下" }).includes("處罰（D）：做十下"), "text includes the penalty");
assert(!formatLiarText(opened.result).includes("處罰"), "no penalty line without a penalty");
threw = false;
try { placeBid(opened, { count: 9, face: 2 }); } catch { threw = true; }
assert(threw, "no bids after the round is over");

// exactly equal counts: bidder still wins
const exact = callOpen(placeBid(placeBid(createRound({ settings: wild, hands }), { count: 2, face: 6 }), { count: 5, face: 2 }));
assert(exact.result.actual === 5 && exact.result.bidderWins, "equal to the bid counts as a win for the bidder");
assert(exact.result.bidder === "mitive" && exact.result.winner === "mitive", "bid 5, actual 5: bidder wins");

// over-bid: caller wins
const over = callOpen(placeBid(placeBid(createRound({ settings: wild, hands }), { count: 2, face: 6 }), { count: 6, face: 2 }));
assert(over.result.actual === 5 && !over.result.bidderWins, "bid 6, actual 5: bidder loses");
assert(over.result.winner === "D" && over.result.loser === "mitive", "caller D wins when the bid is too high");

// 齋 in a real round: someone bids 1, so 1s stop being wild for the final count
const zhaiRound = callOpen(
  placeBid(placeBid(placeBid(createRound({ settings: wild, hands }), { count: 2, face: 3 }), { count: 2, face: 1 }), { count: 4, face: 2 })
);
assert(zhaiRound.result.wildActive === false && zhaiRound.result.actual === 3 && zhaiRound.result.wilds === 0, "齋: final count ignores 1s");
assert(zhaiRound.result.bidder === "D" && zhaiRound.result.caller === "mitive" && zhaiRound.result.winner === "mitive", "齋: D's 4 個 2 falls short, caller mitive wins");
const noZhaiRound = callOpen(
  placeBid(placeBid(placeBid(createRound({ settings: wildNoZhai, hands }), { count: 2, face: 3 }), { count: 2, face: 1 }), { count: 4, face: 2 })
);
assert(noZhaiRound.result.actual === 5 && noZhaiRound.result.winner === "D", "without 齋 the same bids win for the bidder D");

// settings are snapshotted for the round
const snap = createRound({ settings: { ...wild, minCount: 4 }, hands });
assert(snap.settings.minCount === 4, "the round keeps its own rules");
threw = false;
try { placeBid(snap, { count: 3, face: 2 }); } catch { threw = true; }
assert(threw, "min opening count is enforced by the round");

// tally and helpers
let tally = emptyTally();
tally = addToTally(tally, "D");
tally = addToTally(tally, "mitive");
tally = addToTally(tally, "D");
assert(tally.D === 2 && tally.mitive === 1 && tally.rounds === 3, "win tally");
assert(addToTally(tally, "nobody").rounds === 3, "unknown winners are ignored");
assert(opponentOf("D") === "mitive" && opponentOf("mitive") === "D", "opponent");
assert(formatBid({ count: 3, face: 4 }) === "3 個 4 點", "bid format");
assert(describeRules(wild).includes("萬用") && describeRules(wild).includes("齋") === false && describeRules(wild).includes("喊過 1"), "rules text mentions 齋");
assert(describeRules(plain).includes("不當萬用"), "rules text when 1 is not wild");

console.log("liar-dice tests ok");
