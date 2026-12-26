/**
 * Online dice games (two phones): small DOM-free helpers shared by the UI and tests.
 * The server decides everything; these only describe what a view means.
 */
import { minNextBid, validateBid, formatBid } from "./liar-dice.js";

export const DUEL_KINDS = Object.freeze(["liar", "compare", "niuniu", "poker", "yahtzee"]);
export const DUEL_KIND_NAMES = Object.freeze({ liar: "骰鐘吹牛", compare: "比大小", niuniu: "骰子妞妞", poker: "骰子梭哈", yahtzee: "快艇骰子" });
const NAMES = { D: "D", greace: "GREACE", marisa: "MARISA", lisa: "LISA" };

export function duelName(identity) {
  return NAMES[identity] || identity || "";
}

export const INVITE_PREFIX = "🎲 邀請對戰：";

/** Recognise the lines the server posts into the chat. */
export function parseChatGameText(text) {
  const s = String(text || "");
  if (s.startsWith(INVITE_PREFIX)) {
    const name = s.slice(INVITE_PREFIX.length);
    const kind = Object.keys(DUEL_KIND_NAMES).find((k) => DUEL_KIND_NAMES[k] === name);
    return kind ? { type: "invite", kind } : null;
  }
  if (/^🎲 (吹牛|比大小|妞妞|梭哈|快艇)：/.test(s)) return { type: "result" };
  return null;
}

export function isOpenStatus(status) {
  return status === "invited" || status === "playing";
}

export function isMyTurn(view) {
  return Boolean(view && view.status === "playing" && view.kind === "liar" && view.turn === view.me);
}

/** Bid the stepper should start from on my turn. */
export function defaultDraft(view) {
  const bids = view?.bids || [];
  const prev = bids[bids.length - 1] || null;
  const settings = view?.settings || { minCount: 2, wild: true, zhai: true };
  return minNextBid(prev, settings) || (prev ? { count: prev.count, face: prev.face } : { count: settings.minCount, face: 2 });
}

export function checkDraft(view, draft) {
  const bids = view?.bids || [];
  const prev = bids[bids.length - 1] || null;
  const settings = view?.settings || { minCount: 2, wild: true, zhai: true };
  if (prev && !minNextBid(prev, settings)) return { ok: false, error: "已經沒辦法再加了，只能開" };
  return validateBid(prev, draft, settings);
}

/** One headline for the current state, from my point of view. */
export function statusLine(view) {
  if (!view || view.status === "none") return "";
  const opp = duelName(view.opponent);
  const kind = DUEL_KIND_NAMES[view.kind] || "";
  switch (view.status) {
    case "invited":
      return view.inviter === view.me ? `已邀請 ${opp} 玩${kind}，等對方接受…` : `${opp} 邀請你玩${kind}`;
    case "playing":
      if (view.kind === "liar") return view.turn === view.me ? "輪到你喊" : `等 ${opp} 喊…`;
      if (view.kind === "niuniu") {
        if (!view.myDice) return view.oppRolled ? `輪到你搖骰（${opp} 已經搖好了）` : "輪到你搖骰";
        return view.oppRolled ? "揭曉中…" : "等待對方搖骰…";
      }
      if (view.kind === "poker") {
        if (!view.myStood) return view.oppStood ? `輪到你定牌（${opp} 已經定牌了）` : "選要保留的骰子，或直接定牌";
        return view.oppStood ? "揭曉中…" : "等待對方定牌…";
      }
      if (view.kind === "yahtzee") {
        const mine = view.turn === view.me;
        if (!view.dice) return mine ? "輪到你，按「搖骰」" : `輪到 ${opp} 搖骰…`;
        return mine ? `輪到你（還能重搖 ${view.rollsLeft} 次）` : `${opp} 的回合…`;
      }
      if (!view.myDice) return "輪到你擲骰";
      return view.oppRolled ? "揭曉中…" : `等 ${opp} 擲骰…`;
    case "finished": {
      const r = view.result || {};
      if (r.outcome === "draw") return "平手";
      return r.loser === view.me ? "你輸了" : `${opp} 輸了`;
    }
    case "declined":
      return view.endedBy === view.me ? "你沒有接受邀請。" : `${opp} 沒有接受邀請。`;
    case "cancelled":
      return view.endedBy === view.me ? "你取消了邀請。" : `${opp} 取消了邀請。`;
    case "expired":
      return "邀請已經過期了。";
    case "abandoned":
      return view.endedBy ? (view.endedBy === view.me ? "你離開了這局。" : `${opp} 離開了這局。`) : "太久沒動作，這局結束了。";
    case "closed":
      return "這局結束了。";
    default:
      return "";
  }
}

/** Short result lines for the 開獎 strip. */
export function revealLines(view) {
  const r = view?.result;
  if (!r) return [];
  if (view.kind === "liar") {
    const extra = r.wilds > 0 ? `（含 ${r.wilds} 個 1 當萬用）` : "";
    const lines = [`${duelName(r.loser)} 輸`, `${duelName(r.bidder)} 喊 ${formatBid(r.bid)}，${duelName(r.caller)} 開，實際 ${r.actual} 個${extra}`];
    if (view.penalty) lines.push(`處罰（${duelName(r.loser)}）：${view.penalty}`);
    return lines;
  }
  const lines = [r.outcome === "draw" ? "平手" : `${duelName(r.winner)} 贏`, `你 ${r.myLabel}　對　${duelName(view.opponent)} ${r.oppLabel}`];
  if (view.kind === "yahtzee") lines[1] = `你 ${r.myTotal} 分　對　${duelName(view.opponent)} ${r.oppTotal} 分`;
  if (view.kind === "niuniu" && r.reason === "dice") lines.push("牛數一樣，比 5 顆骰子由大到小");
  if (view.kind === "poker" && r.myLabel && r.myLabel === r.oppLabel && r.outcome !== "draw") lines.push("牌型一樣，比點數大小");
  if (view.penalty && r.loser) lines.push(`處罰（${duelName(r.loser)}）：${view.penalty}`);
  return lines;
}

/** Keep the newest view: a late reply must not undo a newer socket update. */
export function newerView(current, incoming) {
  if (!incoming) return current;
  if (!current || current.status === "none") return incoming;
  if (incoming.status === "none") return incoming;
  if (incoming.id !== current.id) return (incoming.updatedAt || 0) >= (current.updatedAt || 0) ? incoming : current;
  return (incoming.updatedAt || 0) >= (current.updatedAt || 0) ? incoming : current;
}
