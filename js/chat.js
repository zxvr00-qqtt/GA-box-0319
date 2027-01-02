/**
 * Chat helpers with no DOM: who talks to whom, Taipei time labels, merging pages.
 * Conversations are named after the player: "greace" is D <-> GREACE.
 */
// v53: players who have a chat with D. Shared with the Worker.
// To restore LISA's chat, add "lisa" back here and deploy both the Worker and the site.
// Disabling a chat never deletes its stored messages or media.
export const CHAT_CONVOS = Object.freeze(["greace", "marisa"]);
export const CHAT_NAMES = Object.freeze({ D: "D", greace: "GREACE", marisa: "MARISA", lisa: "LISA" });
export const MAX_CHAT_TEXT = 1000;

/** The signed-in identity: "D", or the player id. */
export function chatIdentity(role, userId) {
  if (role === "D") return "D";
  // Identity stays valid for every player (location consent, wallpapers), even without chat.
  return userId !== "D" && Object.prototype.hasOwnProperty.call(CHAT_NAMES, userId || "") ? userId : null;
}

export function convosFor(identity) {
  if (identity === "D") return [...CHAT_CONVOS];
  return CHAT_CONVOS.includes(identity) ? [identity] : [];
}

export function canOpenConvo(identity, convo) {
  return convosFor(identity).includes(convo);
}

export function peerOf(identity, convo) {
  return identity === "D" ? convo : "D";
}

export function nameOf(id) {
  return CHAT_NAMES[id] || String(id || "");
}

export function makeMessageId(random = Math.random, now = Date.now) {
  return `m_${now().toString(36)}${Math.floor(random() * 36 ** 8).toString(36).padStart(8, "0")}`;
}

const TZ = "Asia/Taipei";
const timeFmt = new Intl.DateTimeFormat("zh-TW", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

/** "21:05" in Taipei time. */
export function formatChatTime(ts) {
  const parts = timeFmt.formatToParts(new Date(ts));
  const h = parts.find((p) => p.type === "hour")?.value ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${h === "24" ? "00" : h}:${m}`;
}

/** "2026-12-06" in Taipei time, for grouping. */
export function taipeiDayKey(ts) {
  return dayFmt.format(new Date(ts));
}

/** "今天" / "昨天" / "12/04（五）" / "2025/12/04（四）" */
export function formatChatDay(ts, now = Date.now()) {
  const key = taipeiDayKey(ts);
  if (key === taipeiDayKey(now)) return "今天";
  if (key === taipeiDayKey(now - 86400000)) return "昨天";
  const [y, m, d] = key.split("-");
  const weekday = WEEK[new Date(`${key}T12:00:00+08:00`).getUTCDay()];
  const sameYear = y === taipeiDayKey(now).slice(0, 4);
  return `${sameYear ? "" : `${y}/`}${Number(m)}/${Number(d)}（${weekday}）`;
}

/** Short label for a conversation list: time today, otherwise the day. */
export function formatListTime(ts, now = Date.now()) {
  return taipeiDayKey(ts) === taipeiDayKey(now) ? formatChatTime(ts) : formatChatDay(ts, now);
}

/** Merge messages by id (server copy wins over a pending one), oldest first. */
export function mergeMessages(list, incoming) {
  const byId = new Map();
  for (const msg of [...(list || []), ...(incoming || [])]) {
    if (!msg || !msg.id) continue;
    const prev = byId.get(msg.id);
    // A pending (or failed) local copy never replaces the server's copy.
    if (!prev || !(msg.pending || msg.failed) || prev.pending || prev.failed) byId.set(msg.id, msg);
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)));
}

/** Messages split into day groups, for 「今天」-style separators. */
export function groupByDay(messages, now = Date.now()) {
  const groups = [];
  for (const msg of messages) {
    const key = taipeiDayKey(msg.createdAt);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: formatChatDay(msg.createdAt, now), messages: [] };
      groups.push(group);
    }
    group.messages.push(msg);
  }
  return groups;
}

/** Id of my newest message the peer has read, for the 「已讀」 mark. */
export function lastReadOwnId(messages, me, peerReadAt) {
  let hit = null;
  for (const msg of messages) {
    if (msg.sender === me && !msg.pending && msg.createdAt <= peerReadAt) hit = msg.id;
  }
  return hit;
}

export function totalUnread(convos) {
  return (convos || []).reduce((n, c) => n + (Number(c?.unread) || 0), 0);
}

/** Validate before sending; returns the trimmed text or "" when it cannot be sent. */
export function cleanChatText(text) {
  const clean = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (!clean || clean.length > MAX_CHAT_TEXT) return "";
  return clean;
}
