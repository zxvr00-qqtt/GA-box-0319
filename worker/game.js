/**
 * Online dice games for two phones: 骰鐘吹牛 (liar), 比大小 (compare), 骰子妞妞 (niuniu),
 * 骰子梭哈 (poker) and 快艇骰子 (yahtzee).
 *
 * Pairs are the chat pairs: D <-> GREACE ("greace") and D <-> MARISA ("marisa").
 * One GameRoom Durable Object per pair holds the current match. The server is
 * authoritative: it rolls every die, checks turns and bids, and decides the winner.
 * Each socket only ever receives its own player's view; the opponent's dice are
 * left out until the round is revealed.
 *
 * GET    /game/:convo                 { game }   your view of the current match
 * POST   /game/:convo/invite          { kind: "liar"|"compare"|"niuniu"|"poker"|"yahtzee", options? }
 * POST   /game/:convo/action          { action, bid?, options? }
 *        actions: accept, decline, cancel, leave, bid {count,face}, open, roll, shake, rematch,
 *                 pd-reroll {hold}, pd-stand, yz-roll {hold}, yz-score {category}
 * GET    /game/:convo/ws?token=       WebSocket; pushes { type:"state", game } on every change
 * DELETE /game/:convo                 D only: forget the pair's current match
 *
 * Invites and results are also posted into the pair's chat (which pushes the other
 * phone when it is not connected).
 */
import {
  LIAR_DICE_PER_PLAYER,
  addToTally,
  callOpen,
  canCallOpen,
  createRound,
  emptyTally,
  placeBid,
  rollHand,
  sanitizeLiarSettings,
} from "../js/liar-dice.js";
import { compareHands, sanitizeDuelSettings } from "../js/dice-duel.js";
import { compareNiuniu, evaluateNiuniu } from "../js/niuniu.js";
import { comparePokerDice, evaluatePokerDice, normalizeHold as normalizePokerHold } from "../js/poker-dice.js";
import {
  CATEGORIES as YZ_CATEGORIES,
  MAX_ROLLS as YZ_MAX_ROLLS,
  cardTotals,
  emptyCard,
  normalizeHold as normalizeYzHold,
  scoreCategory,
} from "../js/yahtzee.js";
import { CHAT_CONVOS, canAccessConvo, postChatMessage } from "./chat.js";

export const GAME_KINDS = Object.freeze(["liar", "compare", "niuniu", "poker", "yahtzee"]);
export const KIND_NAMES = Object.freeze({ liar: "骰鐘吹牛", compare: "比大小", niuniu: "骰子妞妞", poker: "骰子梭哈", yahtzee: "快艇骰子" });
export const NIUNIU_DICE_COUNT = 5;
export const INVITE_TTL_MS = 10 * 60 * 1000;
export const IDLE_TTL_MS = 30 * 60 * 1000;
export const COMPARE_DICE = 3;
const NAMES = { D: "D", greace: "GREACE", marisa: "MARISA", lisa: "LISA" };
const OPEN_STATES = new Set(["invited", "playing"]);
const MAX_PENALTY_ITEMS = 300;

export function nameOf(identity) {
  return NAMES[identity] || identity;
}

export function seatOf(identity) {
  return identity === "D" ? "D" : "mitive";
}

function otherSeat(seat) {
  return seat === "D" ? "mitive" : "D";
}

export function identityOfSeat(seat, convo) {
  return seat === "D" ? "D" : convo;
}

export class GameError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function secureRandom() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 4294967296;
}

function pickWeighted(items, random) {
  if (!items || !items.length) return "";
  const total = items.reduce((sum, it) => sum + (Number(it.weight) > 0 ? Number(it.weight) : 1), 0);
  let cursor = random() * total;
  for (const it of items) {
    cursor -= Number(it.weight) > 0 ? Number(it.weight) : 1;
    if (cursor <= 0) return String(it.text || "");
  }
  return String(items[items.length - 1].text || "");
}

/** Pull the dice settings and penalty items out of a player's content document. */
export function contextFromContent(doc) {
  const dice = doc?.gameSettings?.dice || {};
  const liarSettings = sanitizeLiarSettings(dice.liar);
  const pools = Array.isArray(doc?.pools) ? doc.pools : [];
  const itemsFrom = (ids) => {
    const wanted = new Set(Array.isArray(ids) ? ids.map(String) : []);
    const out = [];
    for (const pool of pools) {
      if (!wanted.has(String(pool?.id))) continue;
      for (const item of Array.isArray(pool.items) ? pool.items : []) {
        const text = String(item?.text || "").trim();
        if (text) out.push({ text: text.slice(0, 300), weight: Number(item.weight) > 0 ? Number(item.weight) : 1 });
      }
    }
    return out.slice(0, MAX_PENALTY_ITEMS);
  };
  return {
    liarSettings,
    liarPenalty: itemsFrom(liarSettings.penaltyPoolIds),
    comparePenalty: itemsFrom(dice.poolIds),
  };
}

export function emptyContext() {
  return contextFromContent({});
}

/** Expire stale invites and idle matches. */
export function refreshMatch(match, now = Date.now()) {
  if (!match) return null;
  if (match.status === "invited" && now - match.updatedAt > INVITE_TTL_MS) return { ...match, status: "expired", updatedAt: now };
  if (match.status === "playing" && now - match.updatedAt > IDLE_TTL_MS) return { ...match, status: "abandoned", endedBy: null, updatedAt: now };
  return match;
}

export function createInvite(current, { convo, by, kind, options, now = Date.now(), id }) {
  if (!GAME_KINDS.includes(kind)) throw new GameError(400, "不認得這個遊戲。");
  const cur = refreshMatch(current, now);
  if (cur && OPEN_STATES.has(cur.status)) {
    throw new GameError(409, cur.status === "invited" ? "已經有一個邀請在等回應。" : "還有一局在進行中。");
  }
  return {
    id: id || `g_${now.toString(36)}${Math.floor(secureRandom() * 1e9).toString(36)}`,
    convo,
    kind,
    status: "invited",
    inviter: by,
    createdAt: now,
    updatedAt: now,
    // 比大小 rules are D's; a player's invite waits for D's settings when D accepts.
    options: by === "D" ? sanitizeDuelSettings(options) : sanitizeDuelSettings(null),
    tally: emptyTally(),
    roundNo: 0,
    nextStarter: seatOf(by),
    round: null,
    penalty: "",
    context: null,
    endedBy: null,
  };
}

function startRound(match, { context, random, now }) {
  const ctx = context || match.context || emptyContext();
  let round;
  if (match.kind === "liar") {
    round = createRound({
      settings: ctx.liarSettings,
      starter: match.nextStarter,
      hands: { D: rollHand(random), mitive: rollHand(random) },
    });
  } else if (match.kind === "poker") {
    // 骰子梭哈: the server makes the first roll for both as the round starts.
    round = {
      dice: { D: rollFive(random), mitive: rollFive(random) },
      rerolled: { D: false, mitive: false },
      stood: { D: false, mitive: false },
      result: null,
    };
  } else if (match.kind === "yahtzee") {
    round = {
      cards: { D: emptyCard(), mitive: emptyCard() },
      turn: match.nextStarter === "mitive" ? "mitive" : "D",
      dice: null,
      rolls: 0,
      hold: [false, false, false, false, false],
      turns: 0,
      last: null,
      result: null,
    };
  } else {
    // compare and niuniu: each side rolls when they press the button
    round = { dice: { D: null, mitive: null }, result: null };
  }
  return { ...match, status: "playing", round, roundNo: match.roundNo + 1, penalty: "", context: ctx, updatedAt: now, endedBy: null };
}

function rollThree(random) {
  return Array.from({ length: COMPARE_DICE }, () => 1 + Math.floor(random() * 6));
}

function rollFive(random) {
  return Array.from({ length: NIUNIU_DICE_COUNT }, () => 1 + Math.floor(random() * 6));
}

/** Result line posted into the chat when a round ends. */
export function resultLine(match) {
  if (match.kind === "liar") {
    const loser = identityOfSeat(match.round.result.loser, match.convo);
    return `🎲 吹牛：${nameOf(loser)} 輸了`;
  }
  const r = match.round.result;
  if (match.kind === "niuniu" || match.kind === "poker" || match.kind === "yahtzee") {
    const tag = { niuniu: "妞妞", poker: "梭哈", yahtzee: "快艇" }[match.kind];
    if (!r.winner) return `🎲 ${tag}：平手`;
    return `🎲 ${tag}：${nameOf(identityOfSeat(otherSeat(r.winner), match.convo))} 輸了`;
  }
  if (!r.winner) return "🎲 比大小：平手";
  return `🎲 比大小：${nameOf(identityOfSeat(otherSeat(r.winner), match.convo))} 輸了`;
}

/**
 * Apply one player's action. Returns { match, line } where `line` is a chat line
 * to post (or ""). Throws GameError for anything not allowed.
 */
export function applyAction(current, { by, action, bid, options, move, context, random = secureRandom, now = Date.now() }) {
  const match = refreshMatch(current, now);
  if (!match) throw new GameError(404, "現在沒有對戰。");
  if (by !== "D" && by !== match.convo) throw new GameError(403, "沒有權限。");
  const seat = seatOf(by);
  const isInviter = by === match.inviter;
  const playing = match.status === "playing";

  switch (action) {
    case "accept": {
      if (match.status !== "invited") throw new GameError(409, "這個邀請已經失效。");
      if (isInviter) throw new GameError(409, "要等對方接受。");
      const next = by === "D" && match.kind === "compare" ? { ...match, options: sanitizeDuelSettings(options) } : match;
      return { match: startRound(next, { context, random, now }), line: "" };
    }
    case "decline":
      if (match.status !== "invited" || isInviter) throw new GameError(409, "這個邀請已經失效。");
      return { match: { ...match, status: "declined", endedBy: by, updatedAt: now }, line: "" };
    case "cancel":
      if (match.status !== "invited" || !isInviter) throw new GameError(409, "這個邀請已經失效。");
      return { match: { ...match, status: "cancelled", endedBy: by, updatedAt: now }, line: "" };
    case "leave":
      if (match.status === "invited") {
        return { match: { ...match, status: isInviter ? "cancelled" : "declined", endedBy: by, updatedAt: now }, line: "" };
      }
      if (!playing && match.status !== "finished") throw new GameError(409, "這局已經結束了。");
      return { match: { ...match, status: playing ? "abandoned" : "closed", endedBy: by, updatedAt: now }, line: "" };
    case "bid": {
      if (!playing || match.kind !== "liar") throw new GameError(409, "現在不能喊。");
      if (match.round.turn !== seat) throw new GameError(409, "還沒輪到你。");
      let round;
      try {
        round = placeBid(match.round, { count: Number(bid?.count), face: Number(bid?.face) });
      } catch (err) {
        throw new GameError(400, err.message || "這個喊法不行。");
      }
      return { match: { ...match, round, updatedAt: now }, line: "" };
    }
    case "open": {
      if (!playing || match.kind !== "liar") throw new GameError(409, "現在不能開。");
      if (match.round.turn !== seat) throw new GameError(409, "還沒輪到你。");
      if (!canCallOpen(match.round)) throw new GameError(409, "還沒有人喊，不能開。");
      const round = callOpen(match.round);
      const penalty = pickWeighted(match.context?.liarPenalty, random);
      const next = {
        ...match,
        round,
        status: "finished",
        penalty,
        tally: addToTally(match.tally, round.result.winner),
        nextStarter: round.result.loser,
        updatedAt: now,
      };
      return { match: next, line: resultLine(next) };
    }
    case "roll": {
      if (!playing || match.kind !== "compare") throw new GameError(409, "現在不能擲。");
      if (match.round.dice[seat]) throw new GameError(409, "你已經擲過了。");
      const dice = { ...match.round.dice, [seat]: rollThree(random) };
      if (!dice.D || !dice.mitive) {
        return { match: { ...match, round: { ...match.round, dice }, updatedAt: now }, line: "" };
      }
      const result = compareHands(dice.D, dice.mitive, match.options);
      const penalty = result.winner ? pickWeighted(match.context?.comparePenalty, random) : "";
      const next = {
        ...match,
        round: { dice, result },
        status: "finished",
        penalty,
        tally: result.winner ? addToTally(match.tally, result.winner) : match.tally,
        updatedAt: now,
      };
      return { match: next, line: resultLine(next) };
    }
    case "shake": {
      // 骰子妞妞: the server rolls your five dice; when both have rolled it judges and compares.
      if (!playing || match.kind !== "niuniu") throw new GameError(409, "現在不能搖。");
      if (match.round.dice[seat]) throw new GameError(409, "你已經搖過了。");
      const dice = { ...match.round.dice, [seat]: rollFive(random) };
      if (!dice.D || !dice.mitive) {
        return { match: { ...match, round: { ...match.round, dice }, updatedAt: now }, line: "" };
      }
      const cmp = compareNiuniu(dice.D, dice.mitive);
      const winner = cmp.outcome === "draw" ? null : cmp.outcome === "a" ? "D" : "mitive";
      const result = { winner, reason: cmp.reason, hands: { D: cmp.a, mitive: cmp.b } };
      const penalty = winner ? pickWeighted(match.context?.comparePenalty, random) : "";
      const next = {
        ...match,
        round: { dice, result },
        status: "finished",
        penalty,
        tally: winner ? addToTally(match.tally, winner) : match.tally,
        updatedAt: now,
      };
      return { match: next, line: resultLine(next) };
    }
    case "pd-reroll":
    case "pd-stand": {
      if (!playing || match.kind !== "poker") throw new GameError(409, "現在不能這樣做。");
      const r0 = match.round;
      if (r0.stood[seat]) throw new GameError(409, "你已經定牌了。");
      let dice = [...r0.dice[seat]];
      let rerolled = r0.rerolled[seat];
      if (action === "pd-reroll") {
        if (rerolled) throw new GameError(409, "這一局已經重搖過了。");
        let hold;
        try {
          hold = normalizePokerHold(move?.hold);
        } catch (err) {
          throw new GameError(400, err.message);
        }
        if (hold.every(Boolean)) throw new GameError(400, "沒有要重搖的骰子，直接定牌就好。");
        dice = dice.map((v, i) => (hold[i] ? v : 1 + Math.floor(random() * 6)));
        rerolled = true;
      }
      // a reroll settles the hand automatically
      const round = {
        ...r0,
        dice: { ...r0.dice, [seat]: dice },
        rerolled: { ...r0.rerolled, [seat]: rerolled },
        stood: { ...r0.stood, [seat]: true },
      };
      if (!round.stood.D || !round.stood.mitive) return { match: { ...match, round, updatedAt: now }, line: "" };
      const cmp = comparePokerDice(round.dice.D, round.dice.mitive);
      const winner = cmp.outcome === "draw" ? null : cmp.outcome === "a" ? "D" : "mitive";
      round.result = { winner, hands: { D: cmp.a, mitive: cmp.b } };
      const next = {
        ...match,
        round,
        status: "finished",
        penalty: winner ? pickWeighted(match.context?.comparePenalty, random) : "",
        tally: winner ? addToTally(match.tally, winner) : match.tally,
        updatedAt: now,
      };
      return { match: next, line: resultLine(next) };
    }
    case "yz-roll": {
      if (!playing || match.kind !== "yahtzee") throw new GameError(409, "現在不能搖。");
      const r0 = match.round;
      if (r0.turn !== seat) throw new GameError(409, "還沒輪到你。");
      if (r0.rolls >= YZ_MAX_ROLLS) throw new GameError(409, "這一回合已經搖了 3 次。");
      let dice;
      if (r0.rolls === 0 || !r0.dice) {
        dice = rollFive(random);
      } else {
        let hold;
        try {
          hold = normalizeYzHold(move?.hold);
        } catch (err) {
          throw new GameError(400, err.message);
        }
        if (hold.every(Boolean)) throw new GameError(400, "五顆都保留了，沒有要重搖的骰子。");
        dice = r0.dice.map((v, i) => (hold[i] ? v : 1 + Math.floor(random() * 6)));
      }
      const round = { ...r0, dice, rolls: r0.rolls + 1, hold: [false, false, false, false, false] };
      return { match: { ...match, round, updatedAt: now }, line: "" };
    }
    case "yz-hold": {
      // share the current player's lock choice so the other phone sees it live
      if (!playing || match.kind !== "yahtzee") throw new GameError(409, "現在不能這樣做。");
      const r0 = match.round;
      if (r0.turn !== seat) throw new GameError(409, "還沒輪到你。");
      if (!r0.dice || r0.rolls === 0) throw new GameError(409, "先搖骰。");
      let hold;
      try {
        hold = normalizeYzHold(move?.hold);
      } catch (err) {
        throw new GameError(400, err.message);
      }
      return { match: { ...match, round: { ...r0, hold }, updatedAt: now }, line: "" };
    }
    case "yz-score": {
      if (!playing || match.kind !== "yahtzee") throw new GameError(409, "現在不能填分。");
      const r0 = match.round;
      if (r0.turn !== seat) throw new GameError(409, "還沒輪到你。");
      if (!r0.dice || r0.rolls === 0) throw new GameError(409, "先搖骰才能填分。");
      const category = String(move?.category || "");
      if (!YZ_CATEGORIES.includes(category)) throw new GameError(400, "沒有這一格。");
      if (r0.cards[seat][category] !== null) throw new GameError(409, "這一格已經填過了。");
      const score = scoreCategory(category, r0.dice);
      const cards = { ...r0.cards, [seat]: { ...r0.cards[seat], [category]: score } };
      const totals = { D: cardTotals(cards.D), mitive: cardTotals(cards.mitive) };
      const last = { by: seat, category, score, dice: [...r0.dice] };
      if (totals.D.complete && totals.mitive.complete) {
        const winner = totals.D.total === totals.mitive.total ? null : totals.D.total > totals.mitive.total ? "D" : "mitive";
        const round = { ...r0, cards, dice: null, rolls: 0, hold: [false, false, false, false, false], turns: r0.turns + 1, last, result: { winner, totals } };
        const next = {
          ...match,
          round,
          status: "finished",
          penalty: winner ? pickWeighted(match.context?.comparePenalty, random) : "",
          tally: winner ? addToTally(match.tally, winner) : match.tally,
          updatedAt: now,
        };
        // alternate who starts the next game
        next.nextStarter = otherSeat(match.nextStarter === "mitive" ? "mitive" : "D");
        return { match: next, line: resultLine(next) };
      }
      const round = {
        ...r0,
        cards,
        turn: otherSeat(seat),
        dice: null,
        rolls: 0,
        hold: [false, false, false, false, false],
        turns: r0.turns + 1,
        last,
      };
      return { match: { ...match, round, updatedAt: now }, line: "" };
    }
    case "rematch": {
      if (match.status !== "finished") throw new GameError(409, "這局還沒結束。");
      const next = by === "D" && match.kind === "compare" && options ? { ...match, options: sanitizeDuelSettings(options) } : match;
      return { match: startRound(next, { context, random, now }), line: "" };
    }
    default:
      throw new GameError(400, "不認得這個動作。");
  }
}

function publicPoker(h) {
  return { rank: h.rank, name: h.name, groups: [...h.groups] };
}

function publicHand(h) {
  return {
    type: h.type,
    niu: h.niu,
    pip: h.pip,
    label: h.label,
    triple: [...h.triple],
    rest: [...h.rest],
    tripleSum: h.tripleSum,
    restSum: h.restSum,
  };
}

/** What one player may see. The opponent's dice appear only once the round is revealed. */
export function viewFor(match, identity, now = Date.now()) {
  const m = refreshMatch(match, now);
  if (!m) return { status: "none" };
  const me = seatOf(identity);
  const opp = otherSeat(me);
  const who = (seat) => identityOfSeat(seat, m.convo);
  const view = {
    id: m.id,
    kind: m.kind,
    kindName: KIND_NAMES[m.kind],
    status: m.status,
    convo: m.convo,
    me: identity,
    opponent: who(opp),
    inviter: m.inviter,
    endedBy: m.endedBy || null,
    roundNo: m.roundNo,
    updatedAt: m.updatedAt,
    expiresAt: m.status === "invited" ? m.updatedAt + INVITE_TTL_MS : null,
    tally: { me: m.tally?.[me] || 0, opp: m.tally?.[opp] || 0, rounds: m.tally?.rounds || 0 },
    options: m.kind === "compare" ? sanitizeDuelSettings(m.options) : null,
  };
  const round = m.round;
  if (!round || m.status === "invited") return view;
  const revealed = m.status === "finished";
  if (m.kind === "liar") {
    view.settings = round.settings;
    view.bids = round.bids.map((b) => ({ by: who(b.by), count: b.count, face: b.face }));
    view.turn = revealed || m.status !== "playing" ? null : who(round.turn);
    view.starter = who(round.starter);
    view.myDice = [...round.hands[me]];
    view.oppDiceCount = LIAR_DICE_PER_PLAYER;
    if (revealed && round.result) {
      const r = round.result;
      view.oppDice = [...round.hands[opp]];
      view.result = {
        caller: who(r.caller),
        bidder: who(r.bidder),
        bid: r.bid,
        actual: r.actual,
        exact: r.exact,
        wilds: r.wilds,
        wildActive: r.wildActive,
        winner: who(r.winner),
        loser: who(r.loser),
        myMarks: r.marks[me],
        oppMarks: r.marks[opp],
      };
      view.penalty = m.penalty || "";
    }
  } else if (m.kind === "niuniu") {
    view.myDice = round.dice[me] ? [...round.dice[me]] : null;
    // your own judgement is fine to show before the reveal; it only uses your dice
    view.myHand = round.dice[me] ? publicHand(evaluateNiuniu(round.dice[me])) : null;
    view.oppRolled = Boolean(round.dice[opp]);
    if (revealed && round.result) {
      const r = round.result;
      view.oppDice = [...round.dice[opp]];
      view.oppHand = publicHand(r.hands[opp]);
      view.result = {
        outcome: r.winner ? "win" : "draw",
        winner: r.winner ? who(r.winner) : null,
        loser: r.winner ? who(otherSeat(r.winner)) : null,
        reason: r.reason,
        myLabel: r.hands[me].label,
        oppLabel: r.hands[opp].label,
      };
      view.penalty = m.penalty || "";
    }
  } else if (m.kind === "poker") {
    view.myDice = [...round.dice[me]];
    view.myHand = publicPoker(evaluatePokerDice(round.dice[me]));
    view.myStood = Boolean(round.stood[me]);
    view.oppStood = Boolean(round.stood[opp]);
    view.myRerolled = Boolean(round.rerolled[me]);
    view.canReroll = !round.stood[me] && !round.rerolled[me];
    if (revealed && round.result) {
      const r = round.result;
      view.oppDice = [...round.dice[opp]];
      view.oppHand = publicPoker(r.hands[opp]);
      view.result = {
        outcome: r.winner ? "win" : "draw",
        winner: r.winner ? who(r.winner) : null,
        loser: r.winner ? who(otherSeat(r.winner)) : null,
        myLabel: r.hands[me].name,
        oppLabel: r.hands[opp].name,
      };
      view.penalty = m.penalty || "";
    }
  } else if (m.kind === "yahtzee") {
    // Yahtzee dice are on the table: both phones see the current roll and locks.
    const cards = round.cards;
    view.myCard = { ...cards[me] };
    view.oppCard = { ...cards[opp] };
    view.myTotals = cardTotals(cards[me]);
    view.oppTotals = cardTotals(cards[opp]);
    view.turn = revealed ? null : who(round.turn);
    view.turnSeat = revealed ? null : round.turn === me ? "me" : "opp";
    view.dice = round.dice ? [...round.dice] : null;
    view.rolls = round.rolls;
    view.rollsLeft = YZ_MAX_ROLLS - round.rolls;
    view.hold = [...round.hold];
    view.turns = round.turns;
    view.last = round.last ? { by: who(round.last.by), category: round.last.category, score: round.last.score, dice: [...round.last.dice] } : null;
    if (revealed && round.result) {
      const r = round.result;
      view.result = {
        outcome: r.winner ? "win" : "draw",
        winner: r.winner ? who(r.winner) : null,
        loser: r.winner ? who(otherSeat(r.winner)) : null,
        myTotal: r.totals[me].total,
        oppTotal: r.totals[opp].total,
        myLabel: `${r.totals[me].total} 分`,
        oppLabel: `${r.totals[opp].total} 分`,
      };
      view.penalty = m.penalty || "";
    }
  } else {
    view.myDice = round.dice[me] ? [...round.dice[me]] : null;
    view.oppRolled = Boolean(round.dice[opp]);
    if (revealed && round.result) {
      const r = round.result;
      view.oppDice = [...round.dice[opp]];
      const mine = me === "D" ? { hand: r.a, label: r.aLabel } : { hand: r.b, label: r.bLabel };
      const theirs = me === "D" ? { hand: r.b, label: r.bLabel } : { hand: r.a, label: r.aLabel };
      view.result = {
        outcome: r.winner ? "win" : "draw",
        winner: r.winner ? who(r.winner) : null,
        loser: r.winner ? who(otherSeat(r.winner)) : null,
        myLabel: mine.label,
        oppLabel: theirs.label,
      };
      view.penalty = m.penalty || "";
    }
  }
  return view;
}

/* ---------------------------------------------------------------- Durable Object */

export class GameRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    try {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    } catch {
      // not available outside the Workers runtime
    }
  }

  async load() {
    return (await this.ctx.storage.get("match")) || null;
  }

  sendViews(match) {
    for (const ws of this.ctx.getWebSockets()) {
      let info = null;
      try {
        info = ws.deserializeAttachment();
      } catch {
        info = null;
      }
      if (!info?.who) continue;
      try {
        ws.send(JSON.stringify({ type: "state", game: viewFor(match, info.who) }));
      } catch {
        // closing socket
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/view") {
      return reply({ game: viewFor(await this.load(), url.searchParams.get("who") || "") });
    }
    if (url.pathname === "/act" && request.method === "POST") {
      const body = await request.json();
      const now = Date.now();
      const current = await this.load();
      let out;
      try {
        if (body.op === "invite") {
          out = { match: createInvite(current, { convo: body.convo, by: body.by, kind: body.kind, options: body.options, now }), line: "" };
        } else {
          out = applyAction(current, { by: body.by, action: body.op, bid: body.bid, options: body.options, move: body.move, context: body.context, now });
        }
      } catch (err) {
        return reply({ error: err.message || "不行。" }, err instanceof GameError ? err.status : 500);
      }
      await this.ctx.storage.put("match", out.match);
      this.sendViews(out.match);
      return reply({ game: viewFor(out.match, body.by, now), line: out.line || "" });
    }
    if (url.pathname === "/clear" && request.method === "POST") {
      await this.ctx.storage.delete("match");
      this.sendViews(null);
      return reply({ ok: true });
    }
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected a websocket", { status: 426 });
    const who = request.headers.get("X-Game-Identity");
    if (!who) return new Response("forbidden", { status: 403 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [who]);
    server.serializeAttachment({ who, at: Date.now() });
    server.send(JSON.stringify({ type: "state", game: viewFor(await this.load(), who) }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (message === "ping") ws.send("pong");
  }

  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {
      // already closed
    }
  }

  async webSocketError() {}
}

/* ---------------------------------------------------------------- HTTP */

function gameRoom(env, convo) {
  return env.GAME.get(env.GAME.idFromName(convo));
}

async function loadContext(env, convo) {
  const row = await env.DB.prepare("SELECT doc FROM content WHERE id = ?").bind(convo).first();
  let doc = {};
  try {
    doc = row?.doc ? JSON.parse(row.doc) : {};
  } catch {
    doc = {};
  }
  return contextFromContent(doc);
}

async function act(env, convo, body) {
  const res = await gameRoom(env, convo).fetch("https://game-room/act", { method: "POST", body: JSON.stringify({ ...body, convo }) });
  return { status: res.status, data: await res.json() };
}

/**
 * Route /game/*. Returns a Response, or null when the path is not ours.
 * `h` carries helpers from index.js: json, readJsonBody, authenticate, verifyToken, originAllowed.
 */
export async function handleGameRoutes(request, env, ctx, url, h) {
  const path = url.pathname;
  if (!path.startsWith("/game/")) return null;
  const m = /^\/game\/([a-z]+)(?:\/(invite|action|ws))?$/.exec(path);
  if (!m) return h.json(request, { error: "找不到。" }, 404);
  const convo = m[1];
  const sub = m[2] || "";
  const method = request.method;
  if (!CHAT_CONVOS.includes(convo)) return h.json(request, { error: "找不到這個對戰。" }, 404);

  if (sub === "ws") {
    if (method !== "GET") return h.json(request, { error: "找不到。" }, 404);
    if (request.headers.get("Upgrade") !== "websocket") return h.json(request, { error: "需要 WebSocket。" }, 426);
    const origin = request.headers.get("Origin") || "";
    if (origin && !h.originAllowed(origin)) return h.json(request, { error: "不允許的來源。" }, 403);
    const identity = await h.verifyToken(env, url.searchParams.get("token") || "");
    if (!identity) return h.json(request, { error: "登入已失效，請重新登入。" }, 401);
    if (!canAccessConvo(identity, convo)) return h.json(request, { error: "沒有權限。" }, 403);
    if (!env.GAME) return h.json(request, { error: "連線對戰尚未啟用。" }, 503);
    const headers = new Headers(request.headers);
    headers.set("X-Game-Identity", identity);
    return gameRoom(env, convo).fetch(new Request("https://game-room/ws", { method: "GET", headers }));
  }

  const who = await h.authenticate(request, env);
  if (who.response) return who.response;
  const identity = who.identity;
  if (!canAccessConvo(identity, convo)) return h.json(request, { error: "沒有權限。" }, 403);
  if (!env.GAME) return h.json(request, { error: "連線對戰尚未啟用。" }, 503);

  if (!sub && method === "GET") {
    const res = await gameRoom(env, convo).fetch(`https://game-room/view?who=${encodeURIComponent(identity)}`);
    return h.json(request, await res.json());
  }
  if (!sub && method === "DELETE") {
    // D can wipe a pair's match (used to clean up after tests).
    if (identity !== "D") return h.json(request, { error: "沒有權限。" }, 403);
    await gameRoom(env, convo).fetch("https://game-room/clear", { method: "POST" });
    return h.json(request, { ok: true });
  }
  if (method !== "POST" || !sub) return h.json(request, { error: "找不到。" }, 404);

  const parsed = await h.readJsonBody(request);
  if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
  const body = parsed.body || {};

  let result;
  if (sub === "invite") {
    const kind = String(body.kind || "");
    result = await act(env, convo, { op: "invite", by: identity, kind, options: body.options });
    if (result.status === 200) {
      await postChatMessage(env, ctx, { convo, sender: identity, text: `🎲 邀請對戰：${KIND_NAMES[kind]}` });
    }
  } else {
    const action = String(body.action || "");
    const needsContext = action === "accept" || action === "rematch";
    const context = needsContext ? await loadContext(env, convo) : undefined;
    result = await act(env, convo, { op: action, by: identity, bid: body.bid, options: body.options, move: body.move, context });
    if (result.status === 200 && result.data.line) {
      await postChatMessage(env, ctx, { convo, sender: identity, text: result.data.line });
    }
  }
  if (result.status !== 200) return h.json(request, { error: result.data.error || "不行。" }, result.status);
  return h.json(request, { ok: true, game: result.data.game });
}
