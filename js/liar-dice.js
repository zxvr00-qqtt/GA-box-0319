/**
 * 骰鐘吹牛 (Liar's dice, 大話骰) rules for two players on one phone.
 * Each player hides 5 dice under a cup. Players take turns raising a bid
 * ("N 個 M 點") or calling 開. DOM-free and testable.
 */

export const LIAR_DICE_PER_PLAYER = 5;
export const LIAR_TOTAL_DICE = LIAR_DICE_PER_PLAYER * 2;
export const LIAR_MIN_COUNT_RANGE = [1, 5];
export const LIAR_PLAYERS = Object.freeze(["D", "mitive"]);

export function opponentOf(who) {
  return who === "D" ? "mitive" : "D";
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function defaultLiarSettings() {
  return { wild: true, zhai: true, minCount: 2, penaltyPoolIds: [] };
}

export function sanitizeLiarSettings(raw, fallback = defaultLiarSettings()) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const base = fallback && typeof fallback === "object" ? fallback : defaultLiarSettings();
  const ids = Array.isArray(src.penaltyPoolIds)
    ? [...new Set(src.penaltyPoolIds.map((id) => String(id)).filter(Boolean))]
    : Array.isArray(base.penaltyPoolIds)
      ? [...base.penaltyPoolIds]
      : [];
  return {
    wild: typeof src.wild === "boolean" ? src.wild : Boolean(base.wild),
    zhai: typeof src.zhai === "boolean" ? src.zhai : Boolean(base.zhai),
    minCount: clampInt(src.minCount, LIAR_MIN_COUNT_RANGE[0], LIAR_MIN_COUNT_RANGE[1], clampInt(base.minCount, 1, 5, 2)),
    penaltyPoolIds: ids,
  };
}

/** Rank used only to decide whether a bid is higher. With 1s wild, a bid on 1 is the highest face. */
export function faceRank(face, settings) {
  return settings?.wild && face === 1 ? 7 : face;
}

export function formatBid(bid) {
  return `${bid.count} 個 ${bid.face} 點`;
}

export function isValidBidShape(bid) {
  return (
    Boolean(bid) &&
    Number.isInteger(bid.count) &&
    Number.isInteger(bid.face) &&
    bid.count >= 1 &&
    bid.count <= LIAR_TOTAL_DICE &&
    bid.face >= 1 &&
    bid.face <= 6
  );
}

/** Has anyone bid on 1s this round? (When 齋 is on, that ends the wildness of 1s.) */
export function oneWasBid(bids) {
  return (bids || []).some((bid) => bid.face === 1);
}

/** Are 1s wild for counting right now? */
export function wildActive(settings, bids) {
  if (!settings?.wild) return false;
  if (settings.zhai && oneWasBid(bids)) return false;
  return true;
}

export function validateBid(prev, next, settings) {
  if (!isValidBidShape(next)) return { ok: false, error: "這個喊法不正確" };
  if (!prev) {
    if (next.count < settings.minCount) {
      return { ok: false, error: `開局至少要喊 ${settings.minCount} 個` };
    }
    return { ok: true, error: "" };
  }
  if (next.count > prev.count) return { ok: true, error: "" };
  if (next.count === prev.count && faceRank(next.face, settings) > faceRank(prev.face, settings)) {
    return { ok: true, error: "" };
  }
  return { ok: false, error: `要比「${formatBid(prev)}」更大：個數更多，或同個數、點數更大` };
}

/** Lowest legal bid for a given count (the lowest-ranked face that still raises), or null. */
export function lowestFaceFor(count, prev, settings) {
  let best = null;
  for (let face = 1; face <= 6; face += 1) {
    const bid = { count, face };
    if (!validateBid(prev, bid, settings).ok) continue;
    if (!best || faceRank(face, settings) < faceRank(best.face, settings)) best = bid;
  }
  return best;
}

/** Smallest legal next bid, or null when nothing can be raised any more. */
export function minNextBid(prev, settings) {
  if (!prev) return { count: Math.max(1, settings.minCount), face: 2 };
  for (let count = prev.count; count <= LIAR_TOTAL_DICE; count += 1) {
    const bid = lowestFaceFor(count, prev, settings);
    if (bid) return bid;
  }
  return null;
}

export function rollHand(random = Math.random) {
  return Array.from({ length: LIAR_DICE_PER_PLAYER }, () => 1 + Math.floor(random() * 6));
}

export function sanitizeHand(dice) {
  const list = Array.isArray(dice) ? dice.map((n) => clampInt(n, 1, 6, 1)) : [];
  while (list.length < LIAR_DICE_PER_PLAYER) list.push(1);
  return list.slice(0, LIAR_DICE_PER_PLAYER);
}

export function createRound({ settings, starter = "D", hands }) {
  const cfg = sanitizeLiarSettings(settings);
  return {
    settings: cfg,
    starter: LIAR_PLAYERS.includes(starter) ? starter : "D",
    turn: LIAR_PLAYERS.includes(starter) ? starter : "D",
    hands: {
      D: sanitizeHand(hands?.D),
      mitive: sanitizeHand(hands?.mitive),
    },
    bids: [],
    result: null,
  };
}

/** Place a bid for the player whose turn it is. Returns the next round or throws. */
export function placeBid(round, bid) {
  if (!round || round.result) throw new Error("這一局已經結束");
  const next = { count: Number(bid?.count), face: Number(bid?.face) };
  const prev = round.bids[round.bids.length - 1] || null;
  const check = validateBid(prev, next, round.settings);
  if (!check.ok) throw new Error(check.error);
  return {
    ...round,
    bids: [...round.bids, { by: round.turn, count: next.count, face: next.face }],
    turn: opponentOf(round.turn),
  };
}

export function canCallOpen(round) {
  return Boolean(round && !round.result && round.bids.length > 0);
}

/** Count the dice that match a bid. Face 1 bids never count wild dice (they are already 1s). */
export function countBid(hands, bid, settings, bids) {
  const wild = wildActive(settings, bids);
  const marks = { D: [], mitive: [] };
  let exact = 0;
  let wilds = 0;
  for (const who of LIAR_PLAYERS) {
    for (const die of hands[who]) {
      if (die === bid.face) {
        exact += 1;
        marks[who].push("match");
      } else if (wild && bid.face !== 1 && die === 1) {
        wilds += 1;
        marks[who].push("wild");
      } else {
        marks[who].push("");
      }
    }
  }
  return { actual: exact + wilds, exact, wilds, wildActive: wild, marks };
}

/** The player whose turn it is calls 開 on the previous bid. */
export function callOpen(round) {
  if (!canCallOpen(round)) throw new Error("還沒有人喊，不能開");
  const caller = round.turn;
  const last = round.bids[round.bids.length - 1];
  const bidder = last.by;
  const counted = countBid(round.hands, last, round.settings, round.bids);
  const bidderWins = counted.actual >= last.count;
  const winner = bidderWins ? bidder : caller;
  const loser = opponentOf(winner);
  const result = {
    caller,
    bidder,
    bid: { count: last.count, face: last.face },
    actual: counted.actual,
    exact: counted.exact,
    wilds: counted.wilds,
    wildActive: counted.wildActive,
    marks: counted.marks,
    bidderWins,
    winner,
    loser,
  };
  return { ...round, result };
}

export function emptyTally() {
  return { D: 0, mitive: 0, rounds: 0 };
}

export function addToTally(tally, winner) {
  const next = { ...emptyTally(), ...(tally || {}) };
  if (LIAR_PLAYERS.includes(winner)) {
    next[winner] += 1;
    next.rounds += 1;
  }
  return next;
}

export function describeRules(settings) {
  const s = sanitizeLiarSettings(settings);
  const parts = [];
  if (s.wild) {
    parts.push(s.zhai ? "1 點當萬用（喊過 1 就不再萬用）" : "1 點當萬用");
  } else {
    parts.push("1 點不當萬用");
  }
  parts.push(`開局至少 ${s.minCount} 個`);
  return parts.join("・");
}

/** Two short lines for the 開獎 strip: who lost, then what was bid and what was really there. */
export function resultLines(result) {
  const extra = result.wilds > 0 ? `（含 ${result.wilds} 個 1 當萬用）` : "";
  return [
    `${result.loser} 輸`,
    `${result.bidder} 喊 ${formatBid(result.bid)}，${result.caller} 開，實際 ${result.actual} 個${extra}`,
  ];
}

export function resultSummary(result) {
  return resultLines(result).join("　");
}

export function formatLiarText(result, { penalty = "" } = {}) {
  const lines = [`骰鐘吹牛　${resultSummary(result)}`];
  if (penalty) lines.push(`處罰（${result.loser}）：${penalty}`);
  return lines.join("\n");
}
