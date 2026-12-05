/**
 * 一番賞 (Ichiban Kuji): pure, DOM-free, JSON-clean logic.
 *
 * Two separate pieces of data, on purpose:
 *  - CONFIG (the box: tiers A-L, counts, contents, 最後賞, a box id). It lives in the
 *    main store and travels inside content.json, so a publish reaches mitive's phone.
 *  - DRAW STATE (what was torn open, redeemed flags, 最後賞 award). It lives in its own
 *    localStorage key, keyed by box id. A pool update or a republish of the same box id
 *    never touches it; a new box id simply has no state yet, i.e. a fresh box.
 *
 * A ticket id is "<tier>-<n>" (A-1, A-2 ...). Remaining tickets per tier are
 * max(0, count - drawn in that tier), so changing a count mid-box stays consistent.
 */

export const KUJI_STATE_KEY = "task-game-box-kuji-state-v1";
export const TIER_KEYS = Object.freeze("ABCDEFGHIJKL".split(""));
export const MAX_TIER_COUNT = 50;
export const MAX_KEPT_BOXES = 6;
export const DEFAULT_BOX_ID = "kuji_default";
export const LAST_MODES = Object.freeze({ fixed: "固定", open: "不固定" });

function text(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function plain(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function makeBoxId(now = Date.now, random = Math.random) {
  return `kuji_${now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`;
}

/* ---------------- config ---------------- */

const DEFAULT_TIERS = {
  A: { enabled: true, count: 1, content: "大獎：指定一個獎勵" },
  B: { enabled: true, count: 2, content: "小獎：免做一次處罰" },
  C: { enabled: true, count: 3, content: "任務：完成今日待辦其中一項" },
  D: { enabled: true, count: 4, content: "安慰獎：喝一杯水" },
};

export function defaultKujiConfig() {
  return {
    version: 1,
    boxId: DEFAULT_BOX_ID,
    rev: 1,
    name: "一番賞",
    tiers: TIER_KEYS.map((key) => {
      const preset = DEFAULT_TIERS[key];
      return {
        key,
        enabled: Boolean(preset),
        count: preset ? preset.count : 0,
        content: preset ? preset.content : "",
        items: [],
      };
    }),
    lastPrize: { mode: "fixed", content: "最後賞：指定一個獎勵", poolIds: [], autoRandom: false },
  };
}

function sanitizeTier(raw, key) {
  const src = plain(raw) ? raw : {};
  const count = clampInt(src.count, 0, MAX_TIER_COUNT, 0);
  const items = (Array.isArray(src.items) ? src.items : [])
    .slice(0, MAX_TIER_COUNT)
    .map((item) => text(item));
  while (items.length && !items[items.length - 1]) items.pop();
  return {
    key,
    enabled: Boolean(src.enabled),
    count,
    content: text(src.content),
    items,
  };
}

export function sanitizeLastPrize(raw) {
  const src = plain(raw) ? raw : {};
  return {
    mode: src.mode === "open" ? "open" : "fixed",
    content: text(src.content, 300),
    poolIds: (Array.isArray(src.poolIds) ? src.poolIds : []).map((id) => String(id)).filter(Boolean),
    autoRandom: Boolean(src.autoRandom),
  };
}

/** Clean any incoming object (localStorage, content.json, import) into a valid config. */
export function sanitizeKujiConfig(raw) {
  if (!plain(raw)) return defaultKujiConfig();
  const byKey = new Map();
  for (const tier of Array.isArray(raw.tiers) ? raw.tiers : []) {
    if (plain(tier) && TIER_KEYS.includes(String(tier.key))) byKey.set(String(tier.key), tier);
  }
  return {
    version: 1,
    boxId: text(raw.boxId, 60) || DEFAULT_BOX_ID,
    rev: clampInt(raw.rev, 1, 1e9, 1),
    name: text(raw.name, 30) || "一番賞",
    tiers: TIER_KEYS.map((key) => sanitizeTier(byKey.get(key), key)),
    lastPrize: sanitizeLastPrize(raw.lastPrize),
  };
}

export function enabledTiers(config) {
  return config.tiers.filter((tier) => tier.enabled && tier.count > 0);
}

function tierContent(tier, index) {
  return tier.items[index - 1] || tier.content;
}

/** Every ticket in the box as configured, in tier order. */
export function ticketsOf(config) {
  const list = [];
  for (const tier of enabledTiers(config)) {
    for (let i = 1; i <= tier.count; i += 1) {
      list.push({ id: `${tier.key}-${i}`, tier: tier.key, index: i, content: tierContent(tier, i) });
    }
  }
  return list;
}

export function totalTickets(config) {
  return enabledTiers(config).reduce((sum, tier) => sum + tier.count, 0);
}

/** A config problem a person can fix, or "" when it is ready to publish and play. */
export function validateKujiConfig(config) {
  const tiers = enabledTiers(config);
  if (!tiers.length) return "請至少啟用一個賞級，並設定張數。";
  for (const tier of tiers) {
    for (let i = 1; i <= tier.count; i += 1) {
      if (!tierContent(tier, i)) return `${tier.key}賞 還沒有填內容。`;
    }
  }
  if (config.lastPrize.mode === "fixed" && !config.lastPrize.content) return "最後賞設為固定，請填入內容。";
  return "";
}

/* ---------------- draw state ---------------- */

export function emptyKujiState(boxId, now = Date.now()) {
  return { boxId, createdAt: now, updatedAt: now, order: [], drawn: [], lastAward: null, finishedAt: null };
}

function sanitizeDrawn(raw) {
  if (!plain(raw)) return null;
  const ticketId = text(raw.ticketId, 20);
  const tier = text(raw.tier, 2);
  if (!ticketId || !TIER_KEYS.includes(tier)) return null;
  return {
    id: text(raw.id, 60) || `draw_${ticketId}`,
    ticketId,
    tier,
    index: clampInt(raw.index, 1, MAX_TIER_COUNT, 1),
    content: text(raw.content, 300),
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    redeemed: Boolean(raw.redeemed),
  };
}

function sanitizeAward(raw) {
  if (!plain(raw)) return null;
  const source = ["fixed", "manual", "auto", "unset"].includes(raw.source) ? raw.source : "fixed";
  return {
    id: "last",
    content: text(raw.content, 300),
    source,
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    redeemed: Boolean(raw.redeemed),
  };
}

export function sanitizeKujiState(raw, boxId) {
  const src = plain(raw) ? raw : {};
  const id = text(src.boxId, 60) || boxId || DEFAULT_BOX_ID;
  const now = Date.now();
  return {
    boxId: id,
    createdAt: Number.isFinite(Number(src.createdAt)) ? Number(src.createdAt) : now,
    updatedAt: Number.isFinite(Number(src.updatedAt)) ? Number(src.updatedAt) : now,
    order: (Array.isArray(src.order) ? src.order : []).map((v) => text(v, 20)).filter(Boolean),
    drawn: (Array.isArray(src.drawn) ? src.drawn : []).map(sanitizeDrawn).filter(Boolean),
    lastAward: sanitizeAward(src.lastAward),
    finishedAt: Number.isFinite(Number(src.finishedAt)) ? Number(src.finishedAt) : null,
  };
}

export function drawnCountByTier(state) {
  const counts = {};
  for (const entry of state.drawn) counts[entry.tier] = (counts[entry.tier] || 0) + 1;
  return counts;
}

/** Tickets still face-down: per tier, undrawn ids, trimmed to count - drawn. */
export function remainingTickets(config, state) {
  const drawnIds = new Set(state.drawn.map((entry) => entry.ticketId));
  const drawnBy = drawnCountByTier(state);
  const left = [];
  for (const tier of enabledTiers(config)) {
    const allowed = Math.max(0, tier.count - (drawnBy[tier.key] || 0));
    let taken = 0;
    for (let i = 1; i <= tier.count && taken < allowed; i += 1) {
      const id = `${tier.key}-${i}`;
      if (drawnIds.has(id)) continue;
      left.push({ id, tier: tier.key, index: i, content: tierContent(tier, i) });
      taken += 1;
    }
  }
  return left;
}

/** Per-tier numbers for the "A賞 1/1, C賞 3/5" display. total = left + drawn. */
export function tierSummary(config, state) {
  const drawnBy = drawnCountByTier(state);
  return enabledTiers(config).map((tier) => {
    const drawn = drawnBy[tier.key] || 0;
    const left = Math.max(0, tier.count - drawn);
    return { key: tier.key, left, drawn, total: left + drawn };
  });
}

export function isBoxFinished(config, state) {
  return remainingTickets(config, state).length === 0 && (state.drawn.length > 0 || totalTickets(config) > 0);
}

export function shuffled(list, random = Math.random) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Keep `state.order` (the face-down layout) in step with the config: drop tickets that
 * are gone, keep the rest where they were, and scatter new tickets into random places.
 */
export function syncOrder(config, state, random = Math.random) {
  const remaining = remainingTickets(config, state).map((t) => t.id);
  const want = new Set(remaining);
  const kept = [];
  const seen = new Set();
  for (const id of state.order) {
    if (want.has(id) && !seen.has(id)) {
      kept.push(id);
      seen.add(id);
    }
  }
  const missing = shuffled(remaining.filter((id) => !seen.has(id)), random);
  for (const id of missing) {
    const at = kept.length ? Math.floor(random() * (kept.length + 1)) : 0;
    kept.splice(at, 0, id);
  }
  if (kept.length === state.order.length && kept.every((id, i) => id === state.order[i])) return state;
  return { ...state, order: kept };
}

/** Choose the 最後賞 content at the moment the last ticket goes. */
export function resolveLastPrize(config, items = [], random = Math.random) {
  const last = config.lastPrize;
  const pick = () => {
    if (!items.length) return "";
    return String(items[Math.min(items.length - 1, Math.floor(random() * items.length))].text || "").trim();
  };
  if (last.mode === "fixed") {
    return { content: last.content || "（最後賞還沒有設定內容）", source: last.content ? "fixed" : "unset" };
  }
  if (last.autoRandom) {
    const content = pick();
    if (content) return { content, source: "auto" };
  }
  if (last.content) return { content: last.content, source: "manual" };
  const fallback = pick();
  if (fallback) return { content: fallback, source: "auto" };
  return { content: "（最後賞還沒有設定內容）", source: "unset" };
}

/**
 * Tear open one ticket. Throws if the ticket is not face-down any more (no replacement).
 * When it was the last ticket, also awards 最後賞 (once per box).
 * `lastPrizeItems` are the items of the pools picked for 最後賞 (for random draws).
 */
export function drawTicket(config, state, ticketId, { now = Date.now(), random = Math.random, lastPrizeItems = [] } = {}) {
  const ticket = remainingTickets(config, state).find((t) => t.id === ticketId);
  if (!ticket) throw new Error("這張已經抽過了。");
  const drawnEntry = {
    id: `draw_${ticket.id}_${now.toString(36)}`,
    ticketId: ticket.id,
    tier: ticket.tier,
    index: ticket.index,
    content: ticket.content,
    at: now,
    redeemed: false,
  };
  let next = {
    ...state,
    updatedAt: now,
    order: state.order.filter((id) => id !== ticket.id),
    drawn: [...state.drawn, drawnEntry],
  };
  let lastAward = null;
  const finished = remainingTickets(config, next).length === 0;
  if (finished) {
    next.finishedAt = now;
    if (!next.lastAward) {
      const picked = resolveLastPrize(config, lastPrizeItems, random);
      lastAward = { id: "last", content: picked.content, source: picked.source, at: now, redeemed: false };
      next.lastAward = lastAward;
    }
  }
  return { state: next, ticket: drawnEntry, lastAward, finished };
}

/** Pick a random face-down ticket id (for a "random tear" shortcut and for tests). */
export function randomRemainingId(config, state, random = Math.random) {
  const left = remainingTickets(config, state);
  if (!left.length) return null;
  return left[Math.min(left.length - 1, Math.floor(random() * left.length))].id;
}

/* ---------------- permissions + redeem ---------------- */

export function canManage(role) {
  return role === "D";
}

export function toggleRedeemed(state, drawId, { role, now = Date.now() } = {}) {
  if (!canManage(role)) throw new Error("只有 D 可以標記兌現。");
  if (drawId === "last") {
    if (!state.lastAward) throw new Error("找不到這個獎項。");
    return { ...state, updatedAt: now, lastAward: { ...state.lastAward, redeemed: !state.lastAward.redeemed } };
  }
  if (!state.drawn.some((entry) => entry.id === drawId)) throw new Error("找不到這個獎項。");
  return {
    ...state,
    updatedAt: now,
    drawn: state.drawn.map((entry) => (entry.id === drawId ? { ...entry, redeemed: !entry.redeemed } : entry)),
  };
}

/** Prizes won so far, newest first, 最後賞 on top when it exists. */
export function prizeList(state) {
  const list = [...state.drawn].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
  const items = list.map((entry) => ({ id: entry.id, tier: entry.tier, label: `${entry.tier}賞`, content: entry.content, at: entry.at, redeemed: entry.redeemed, last: false }));
  if (state.lastAward) {
    items.unshift({ id: "last", tier: "", label: "最後賞", content: state.lastAward.content, at: state.lastAward.at, redeemed: state.lastAward.redeemed, last: true });
  }
  return items;
}

export function unredeemedCount(state) {
  return prizeList(state).filter((item) => !item.redeemed).length;
}

/* ---------------- reset ---------------- */

/** Same saved config, brand-new box id: the next draw starts from the full counts. */
export function freshConfig(config, { now = Date.now, random = Math.random } = {}) {
  return { ...config, boxId: makeBoxId(now, random), rev: config.rev + 1 };
}

/**
 * New box that starts with only the undrawn tickets: counts become what is left per
 * tier (contents kept, including per-ticket ones). Tiers with nothing left are turned
 * off but keep their text so D can switch them back on.
 */
export function transferConfig(config, state, { now = Date.now, random = Math.random } = {}) {
  const left = remainingTickets(config, state);
  const tiers = config.tiers.map((tier) => {
    const mine = left.filter((t) => t.tier === tier.key);
    if (!mine.length) return { ...tier, enabled: false, count: 0, items: [] };
    const contents = mine.map((t) => t.content);
    const uniform = contents.every((c) => c === tier.content);
    return { ...tier, enabled: true, count: mine.length, items: uniform ? [] : contents };
  });
  return { ...config, boxId: makeBoxId(now, random), rev: config.rev + 1, tiers };
}

/* ---------------- state store (one localStorage key, keyed by box id) ---------------- */

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function defaultStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // private mode may throw
  }
  if (!defaultStorage._mem) defaultStorage._mem = memoryStorage();
  return defaultStorage._mem;
}

export function createKujiStateStore(storage = defaultStorage()) {
  let stateKey = KUJI_STATE_KEY;
  const readAll = () => {
    try {
      const raw = storage.getItem(stateKey);
      const parsed = raw ? JSON.parse(raw) : null;
      const boxes = plain(parsed?.boxes) ? parsed.boxes : {};
      const out = {};
      for (const [id, value] of Object.entries(boxes)) out[id] = sanitizeKujiState(value, id);
      return out;
    } catch {
      return {};
    }
  };
  const writeAll = (boxes) => {
    const ids = Object.keys(boxes)
      .sort((a, b) => boxes[b].updatedAt - boxes[a].updatedAt)
      .slice(0, MAX_KEPT_BOXES);
    const kept = {};
    for (const id of ids) kept[id] = boxes[id];
    storage.setItem(stateKey, JSON.stringify({ version: 1, boxes: kept }));
    return kept;
  };
  return {
    /** Draw progress is per device and per player: D switches key when switching player. */
    setKey(key) {
      stateKey = key || KUJI_STATE_KEY;
    },
    /** The state for a box id; a box id that was never drawn from is simply empty. */
    get(boxId) {
      return readAll()[boxId] || emptyKujiState(boxId);
    },
    has(boxId) {
      return Boolean(readAll()[boxId]);
    },
    save(state) {
      const boxes = readAll();
      boxes[state.boxId] = sanitizeKujiState(state, state.boxId);
      writeAll(boxes);
      return boxes[state.boxId];
    },
    ids() {
      return Object.keys(readAll());
    },
  };
}

export const kujiStateStore = createKujiStateStore();
