import { defaultKujiConfig, sanitizeKujiConfig } from "./kuji.js";
import { defaultLiarSettings, sanitizeLiarSettings } from "./liar-dice.js";
import { defaultSlotFruitSettings, sanitizeSlotFruitSettings } from "./slot-machine.js";

const STORAGE_KEY = "task-game-box-v1";
const CONTENT_META_KEY = "task-game-box-content-meta-v1";
const CONTENT_SYNC_KEY = "task-game-box-content-sync-v1";
const OWNER_KEY = "task-game-box-owner-v1";
const WHEEL_STATE_KEY = "task-game-box-wheel-state-v1";
const SLOT_STATE_KEY = "task-game-box-slot-state-v1";
const SCOPE_ORDER = ["greace", "marisa"];
const DEFAULT_SCOPE = SCOPE_ORDER[0];

/**
 * Each player has their own pools, game settings and 一番賞. A device only ever holds
 * the scope it is showing: a player's phone has their own, D's phone switches between
 * the two. GREACE's scope keeps the original storage keys, so existing data carries over.
 */
export const CONTENT_SCOPES = Object.freeze([...SCOPE_ORDER]);
let scope = DEFAULT_SCOPE;
const scopedKey = (base, id = scope) => (id === DEFAULT_SCOPE ? base : `${base}:${id}`);


export const GAME_IDS = ["wheel", "cards", "grid", "dice", "slots", "board"];

export const DEFAULT_POOL_DEFS = [
  {
    id: "adventure",
    name: "大冒險",
    items: [
      ["當眾唸一段繞口令", 1],
      ["做十個開合跳", 1],
      ["用非慣用手寫一句話", 1],
      ["閉眼轉三圈再走直線", 1],
    ],
  },
  {
    id: "truth",
    name: "真心話",
    items: [
      ["最近一次覺得開心的事是什麼？", 1],
      ["最近想學的一件事？", 1],
      ["推薦一首最近在聽的歌", 1],
      ["這個月最想完成的小事？", 1],
    ],
  },
  {
    id: "exercise",
    name: "運動項目",
    items: [
      ["深蹲", 1],
      ["棒式", 1],
      ["臀橋", 1],
      ["開合跳", 1],
      ["伏地挺身", 1],
    ],
  },
  {
    id: "count",
    name: "次數",
    items: [
      ["10下", 1],
      ["20下", 1],
      ["15下", 1],
      ["1分鐘", 1],
      ["30秒", 1],
      ["2組", 1],
    ],
  },
  {
    id: "task",
    name: "任務",
    items: [
      ["完成今日待辦其中一項", 1],
      ["喝一杯水", 1],
      ["伸展五分鐘", 1],
      ["整理桌面", 1],
    ],
  },
  {
    id: "penalty",
    name: "處罰",
    items: [
      ["加做一組", 1],
      ["休息少 10 秒", 1],
      ["下一輪再抽一次", 1],
      ["次數加半", 1],
    ],
  },
];

function uid(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36)}`;
}

function makeItems(pairs) {
  return pairs.map(([text, weight], index) => ({
    id: `item_${index}_${text.length}`,
    text,
    weight: Number(weight) > 0 ? Number(weight) : 1,
  }));
}

export function buildDefaultData() {
  const pools = DEFAULT_POOL_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    items: makeItems(def.items),
  }));
  return {
    version: 1,
    pools,
    gameSettings: {
      wheel: { poolIds: ["adventure", "task"], mode: "stay" },
      cards: { poolIds: ["adventure", "task"] },
      grid: { poolIds: ["adventure", "truth", "task"], size: 4, rows: 4, cols: 4 },
      dice: { poolIds: ["exercise"], liar: defaultLiarSettings() },
      slots: {
        reels: [
          { label: "動作", poolIds: ["exercise"] },
          { label: "次數", poolIds: ["count"] },
          { label: "附加條件", poolIds: ["penalty"] },
        ],
        ...defaultSlotFruitSettings(),
      },
      board: { poolIds: ["adventure", "truth", "task", "penalty", "exercise"], squareCount: 20 },
    },
    kuji: defaultKujiConfig(),
    history: [],
    gridState: null,
    boardState: null,
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeItem(raw, index) {
  if (!isPlainObject(raw) && typeof raw !== "string") return null;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return null;
    return { id: uid("item"), text, weight: 1 };
  }
  const text = String(raw.text ?? "").trim();
  if (!text) return null;
  const weight = Number(raw.weight);
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid("item"),
    text,
    weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
  };
}

function sanitizePool(raw, index) {
  if (!isPlainObject(raw)) return null;
  const name = String(raw.name ?? "").trim();
  if (!name) return null;
  const items = Array.isArray(raw.items)
    ? raw.items.map((item, i) => sanitizeItem(item, i)).filter(Boolean)
    : [];
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid("pool"),
    name,
    items,
  };
}

function defaultSettingsFor(gameId) {
  return buildDefaultData().gameSettings[gameId];
}

export function clampGridSize(value, fallback = 4) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(9, Math.max(2, n));
}

/** Prefer explicit size; keep a square rows×cols; otherwise fall back to 3×3. */
export function gridSizeFromSettings(raw, fallback = 4) {
  if (!raw || typeof raw !== "object") return clampGridSize(fallback, 4);
  if (raw.size != null && String(raw.size).trim() !== "") {
    return clampGridSize(raw.size, fallback);
  }
  const rows = Number.parseInt(raw.rows, 10);
  const cols = Number.parseInt(raw.cols, 10);
  if (Number.isFinite(rows) && Number.isFinite(cols)) {
    if (rows === cols) return clampGridSize(rows, fallback);
    return 3;
  }
  if (Number.isFinite(rows)) return clampGridSize(rows, fallback);
  if (Number.isFinite(cols)) return clampGridSize(cols, fallback);
  return clampGridSize(fallback, 4);
}

function sanitizeGameSettings(raw) {

  const base = buildDefaultData().gameSettings;
  if (!isPlainObject(raw)) return base;
  const next = { ...base };
  for (const id of GAME_IDS) {
    const incoming = raw[id];
    if (!isPlainObject(incoming)) continue;
    if (id === "slots") {
      const reelsIn = Array.isArray(incoming.reels) ? incoming.reels : [];
      next.slots = {
        reels: [0, 1, 2].map((i) => {
          const reel = isPlainObject(reelsIn[i]) ? reelsIn[i] : {};
          const fallback = base.slots.reels[i];
          return {
            label: String(reel.label ?? fallback.label).trim() || fallback.label,
            poolIds: sanitizeIdList(reel.poolIds, fallback.poolIds),
          };
        }),
        ...sanitizeSlotFruitSettings(incoming, base.slots),
      };
      continue;
    }
    const fallback = base[id];
    const merged = {
      ...fallback,
      poolIds: sanitizeIdList(incoming.poolIds, fallback.poolIds),
    };
    if (id === "grid") {
      const size = gridSizeFromSettings(incoming, fallback.size || 4);
      merged.size = size;
      merged.rows = size;
      merged.cols = size;
    }
    if (id === "dice") {
      // 抽出項目 mode is gone: diceCount / mode (index|multiplier) from older saves and
      // published content are dropped here. poolIds now only feeds 比大小 penalties.
      merged.liar = sanitizeLiarSettings(incoming.liar, fallback.liar);
    }
    if (id === "wheel") {
      merged.mode = incoming.mode === "remove" ? "remove" : "stay";
    }
    if (id === "board") {
      merged.squareCount = 20;
    }
    next[id] = merged;
  }
  return next;
}

function sanitizeIdList(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const ids = value.map((id) => String(id)).filter(Boolean);
  return ids;
}

export function sanitizeWheelMode(value) {
  return value === "remove" ? "remove" : "stay";
}

export function sanitizeWheelState(raw) {
  if (!isPlainObject(raw)) return null;
  const signature = String(raw.signature || "").trim();
  if (!signature) return null;
  const removedIds = Array.isArray(raw.removedIds)
    ? [...new Set(raw.removedIds.map((id) => String(id)).filter(Boolean))]
    : [];
  const orderIds = Array.isArray(raw.orderIds)
    ? [...new Set(raw.orderIds.map((id) => String(id)).filter(Boolean))]
    : [];
  return { signature, removedIds, orderIds };
}

function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isPlainObject)
    .map((entry) => ({
      id: typeof entry.id === "string" && entry.id ? entry.id : uid("hist"),
      ts: Number.isFinite(Number(entry.ts)) ? Number(entry.ts) : Date.now(),
      gameId: String(entry.gameId ?? ""),
      gameName: String(entry.gameName ?? ""),
      text: String(entry.text ?? "").trim(),
      poolNames: Array.isArray(entry.poolNames) ? entry.poolNames.map((n) => String(n)).filter(Boolean) : [],
      poolLabel: String(entry.poolLabel ?? ""),
    }))
    .filter((entry) => entry.text)
    .slice(0, 80);
}

export function normalizeData(raw) {
  const defaults = buildDefaultData();
  if (!isPlainObject(raw)) return defaults;
  const pools = Array.isArray(raw.pools)
    ? raw.pools.map((p, i) => sanitizePool(p, i)).filter(Boolean)
    : defaults.pools;
  return {
    version: 1,
    pools: pools.length ? pools : defaults.pools,
    gameSettings: sanitizeGameSettings(raw.gameSettings),
    kuji: isPlainObject(raw.kuji) ? sanitizeKujiConfig(raw.kuji) : defaults.kuji,
    history: sanitizeHistory(raw.history),
    gridState: isPlainObject(raw.gridState) ? raw.gridState : null,
    boardState: isPlainObject(raw.boardState) ? raw.boardState : null,
  };
}

export function weightedPick(items, random = Math.random) {
  if (!items || !items.length) return null;
  const total = items.reduce((sum, item) => sum + (Number(item.weight) > 0 ? Number(item.weight) : 1), 0);
  let cursor = random() * total;
  for (const item of items) {
    cursor -= Number(item.weight) > 0 ? Number(item.weight) : 1;
    if (cursor <= 0) return item;
  }
  return items[items.length - 1];
}

export function weightedBag(items) {
  const bag = [];
  for (const item of items) {
    const copies = Math.max(1, Math.min(20, Math.round(Number(item.weight) || 1)));
    for (let i = 0; i < copies; i += 1) bag.push(item);
  }
  return bag;
}

export function shuffle(list, random = Math.random) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function composeSlotResult(parts) {
  const clean = parts.map((part) => String(part ?? "").trim()).filter(Boolean);
  if (!clean.length) return "";
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} ${clean[1]}`;
  return `${clean[0]} ${clean[1]}，${clean.slice(2).join("，")}`;
}

export function formatTaipei(ts) {
  const date = new Date(ts);
  const parts = new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

export function formatPoolLabel(names) {
  const list = (names || []).map((name) => String(name).trim()).filter(Boolean);
  return list.length ? `題庫：${list.join("、")}` : "";
}

export function poolNamesFromSettings(gameId, settings, pools) {
  const list = pools || [];
  const ids = [];
  if (gameId === "slots") {
    for (const reel of settings?.reels || []) {
      for (const id of reel.poolIds || []) ids.push(id);
    }
  } else {
    for (const id of settings?.poolIds || []) ids.push(id);
  }
  const seen = new Set();
  const names = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const pool = list.find((item) => item.id === id);
    if (pool?.name) names.push(pool.name);
  }
  return names;
}

export function formatResultCopy(entry) {
  const header = `【${entry.gameName}】${formatTaipei(entry.ts)}`;
  const poolLine = entry.poolLabel || formatPoolLabel(entry.poolNames);
  return [header, poolLine, entry.text].filter(Boolean).join("\n");
}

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

function getStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // private mode may throw
  }
  if (!getStorage._mem) getStorage._mem = memoryStorage();
  return getStorage._mem;
}

function loadData() {
  try {
    const raw = getStorage().getItem(scopedKey(STORAGE_KEY));
    if (raw) return normalizeData(JSON.parse(raw));
    const fresh = buildDefaultData();
    if (scope !== DEFAULT_SCOPE) {
      // A scope seen for the first time starts from the defaults; only the play history
      // of this device is carried over. The real content arrives from the Worker.
      const legacy = getStorage().getItem(STORAGE_KEY);
      const history = legacy ? JSON.parse(legacy)?.history : null;
      if (Array.isArray(history)) return normalizeData({ ...fresh, history });
    }
    return fresh;
  } catch {
    return buildDefaultData();
  }
}

function persist(data) {
  getStorage().setItem(scopedKey(STORAGE_KEY), JSON.stringify(data));
}

const contentChangeListeners = new Set();

/** Listen for writes that belong in the published document (pools, gameSettings, kuji). */
export function onPublishedContentChange(fn) {
  contentChangeListeners.add(fn);
  return () => contentChangeListeners.delete(fn);
}

function persistPublished() {
  persist(data);
  for (const fn of contentChangeListeners) {
    try {
      fn();
    } catch {
      // a listener must not break a save
    }
  }
}

let data = loadData();

function prunePoolRefs() {
  const ids = new Set(data.pools.map((p) => p.id));
  const keep = (list) => (list || []).filter((id) => ids.has(id));
  for (const gameId of GAME_IDS) {
    const settings = data.gameSettings[gameId];
    if (gameId === "slots") {
      settings.reels.forEach((reel) => {
        reel.poolIds = keep(reel.poolIds);
      });
    } else {
      settings.poolIds = keep(settings.poolIds);
    }
  }
  if (data.kuji) data.kuji.lastPrize.poolIds = keep(data.kuji.lastPrize.poolIds);
}

export const store = {
  get() {
    return data;
  },

  getScope() {
    return scope;
  },

  /** Switch to another player's content. Saves the current scope first. */
  setScope(next) {
    if (!SCOPE_ORDER.includes(next) || next === scope) return scope;
    persist(data);
    scope = next;
    data = loadData();
    return scope;
  },

  save() {
    persist(data);
  },

  reload() {
    data = loadData();
    return data;
  },

  resetToDefault() {
    data = buildDefaultData();
    persist(data);
    this.setContentMeta({ version: 1, publishedAt: "2026-12-04T05:00:00+08:00" });
    this.clearContentSync();
    return data;
  },

  getPools() {
    return data.pools;
  },

  getPool(id) {
    return data.pools.find((p) => p.id === id) || null;
  },

  createPool(name) {
    const pool = { id: uid("pool"), name: String(name).trim() || "未命名題庫", items: [] };
    data.pools.push(pool);
    persistPublished();
    return pool;
  },

  renamePool(id, name) {
    const pool = this.getPool(id);
    if (!pool) return null;
    const next = String(name).trim();
    if (!next) return pool;
    pool.name = next;
    persistPublished();
    return pool;
  },

  deletePool(id) {
    const index = data.pools.findIndex((p) => p.id === id);
    if (index < 0) return false;
    data.pools.splice(index, 1);
    prunePoolRefs();
    if (data.gridState) data.gridState = null;
    if (data.boardState) data.boardState = null;
    persistPublished();
    return true;
  },

  addItem(poolId, text, weight = 1) {
    const pool = this.getPool(poolId);
    if (!pool) return null;
    const clean = String(text).trim();
    if (!clean) return null;
    const item = {
      id: uid("item"),
      text: clean,
      weight: Number(weight) > 0 ? Number(weight) : 1,
    };
    pool.items.push(item);
    persistPublished();
    return item;
  },

  updateItem(poolId, itemId, fields) {
    const pool = this.getPool(poolId);
    if (!pool) return null;
    const item = pool.items.find((i) => i.id === itemId);
    if (!item) return null;
    if (fields.text !== undefined) {
      const clean = String(fields.text).trim();
      if (clean) item.text = clean;
    }
    if (fields.weight !== undefined) {
      const weight = Number(fields.weight);
      if (Number.isFinite(weight) && weight > 0) item.weight = weight;
    }
    persistPublished();
    return item;
  },

  deleteItem(poolId, itemId) {
    const pool = this.getPool(poolId);
    if (!pool) return false;
    const index = pool.items.findIndex((i) => i.id === itemId);
    if (index < 0) return false;
    pool.items.splice(index, 1);
    persistPublished();
    return true;
  },

  getItemsFromPools(poolIds) {
    const wanted = new Set(poolIds || []);
    const items = [];
    for (const pool of data.pools) {
      if (!wanted.has(pool.id)) continue;
      for (const item of pool.items) {
        items.push({
          ...item,
          poolId: pool.id,
          poolName: pool.name,
        });
      }
    }
    return items;
  },

  getGameSettings(gameId) {
    return data.gameSettings[gameId] || defaultSettingsFor(gameId);
  },

  setGameSettings(gameId, patch) {
    const current = this.getGameSettings(gameId);
    if (gameId === "slots") {
      data.gameSettings.slots = {
        reels: (patch.reels || current.reels).map((reel, i) => ({
          label: String(reel.label ?? current.reels[i]?.label ?? `欄 ${i + 1}`),
          poolIds: [...(reel.poolIds || [])],
        })),
        holdNudge: patch.holdNudge === undefined ? current.holdNudge : patch.holdNudge,
        respins: patch.respins === undefined ? current.respins : patch.respins,
        nudges: patch.nudges === undefined ? current.nudges : patch.nudges,
      };
    } else {
      const merged = { ...current, ...patch };
      // Partial rule patches (e.g. only minCount) keep the other 骰鐘吹牛 rules.
      if (gameId === "dice" && patch.liar && typeof patch.liar === "object") {
        merged.liar = { ...current.liar, ...patch.liar };
      }
      data.gameSettings[gameId] = merged;
    }
    data.gameSettings = sanitizeGameSettings(data.gameSettings);
    persistPublished();
    return data.gameSettings[gameId];
  },

  addHistory({ gameId, gameName, text, poolNames, poolLabel }) {
    const names = Array.isArray(poolNames) ? poolNames.map((n) => String(n)).filter(Boolean) : [];
    const entry = {
      id: uid("hist"),
      ts: Date.now(),
      gameId,
      gameName,
      text: String(text).trim(),
      poolNames: names,
      poolLabel: String(poolLabel || formatPoolLabel(names)),
    };
    data.history.unshift(entry);
    data.history = data.history.slice(0, 80);
    persist(data);
    return entry;
  },

  getKujiConfig() {
    return data.kuji;
  },

  setKujiConfig(config) {
    data.kuji = sanitizeKujiConfig(config);
    persistPublished();
    return data.kuji;
  },

  getHistory() {
    return data.history;
  },

  clearHistory() {
    data.history = [];
    persist(data);
  },

  getGridState() {
    return data.gridState;
  },

  setGridState(state) {
    data.gridState = state;
    persist(data);
  },

  getBoardState() {
    return data.boardState;
  },

  setBoardState(state) {
    data.boardState = state;
    persist(data);
  },

  getWheelState() {
    try {
      const raw = getStorage().getItem(scopedKey(WHEEL_STATE_KEY));
      return raw ? sanitizeWheelState(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  },

  setWheelState(state) {
    const clean = sanitizeWheelState(state);
    if (!clean) {
      getStorage().removeItem(scopedKey(WHEEL_STATE_KEY));
      return null;
    }
    getStorage().setItem(scopedKey(WHEEL_STATE_KEY), JSON.stringify(clean));
    return clean;
  },

  clearWheelState() {
    getStorage().removeItem(scopedKey(WHEEL_STATE_KEY));
  },

  getSlotState() {
    try {
      const raw = getStorage().getItem(scopedKey(SLOT_STATE_KEY));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  setSlotState(state) {
    if (!state) {
      getStorage().removeItem(scopedKey(SLOT_STATE_KEY));
      return null;
    }
    getStorage().setItem(scopedKey(SLOT_STATE_KEY), JSON.stringify(state));
    return state;
  },

  clearSlotState() {
    getStorage().removeItem(scopedKey(SLOT_STATE_KEY));
  },

  exportJSON() {
    const payload = {
      app: "任務遊戲盒",
      version: 1,
      exportedAt: new Date().toISOString(),
      pools: data.pools,
      gameSettings: data.gameSettings,
      kuji: data.kuji,
      history: data.history,
      gridState: data.gridState,
      boardState: data.boardState,
    };
    return JSON.stringify(payload, null, 2);
  },

  importJSON(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("JSON 格式不正確，請貼上完整的匯出內容。");
    }
    if (!isPlainObject(parsed)) {
      throw new Error("匯入資料不是有效的物件。");
    }
    const source = parsed.pools ? parsed : parsed.data;
    data = normalizeData(source);
    prunePoolRefs();
    persistPublished();
    return data;
  },

  getContentMeta() {
    return loadMeta();
  },

  setContentMeta(meta) {
    const next = {
      version: Number(meta?.version) > 0 ? Number(meta.version) : 1,
      publishedAt: meta?.publishedAt || null,
    };
    getStorage().setItem(scopedKey(CONTENT_META_KEY), JSON.stringify(next));
    return next;
  },

  applyRemoteContent(payload) {
    if (!isPlainObject(payload) || !Array.isArray(payload.pools)) {
      throw new Error("線上題庫格式不正確。");
    }
    data = normalizeData({
      pools: payload.pools,
      gameSettings: payload.gameSettings,
      // An older content.json has no 一番賞 box: keep the one on this device.
      kuji: isPlainObject(payload.kuji) ? payload.kuji : data.kuji,
      history: data.history,
      gridState: null,
      boardState: null,
    });
    prunePoolRefs();
    persist(data);
    const meta = this.setContentMeta({
      version: payload.version,
      publishedAt: payload.publishedAt,
    });
    this.markContentSynced();
    return meta;
  },

  contentFingerprint(source = data) {
    return JSON.stringify({
      pools: source.pools,
      gameSettings: source.gameSettings,
      kuji: source.kuji,
    });
  },

  markContentSynced() {
    getStorage().setItem(scopedKey(CONTENT_SYNC_KEY), this.contentFingerprint(data));
  },

  clearContentSync() {
    getStorage().removeItem(scopedKey(CONTENT_SYNC_KEY));
  },

  /** true if local pools/settings differ from the last applied or published copy. null if unknown. */
  hasUnpublishedChanges() {
    const snap = getStorage().getItem(scopedKey(CONTENT_SYNC_KEY));
    if (snap == null) return null;
    return snap !== this.contentFingerprint(data);
  },

  getOwnerConfig() {
    const cfg = loadOwner();
    return {
      owner: String(cfg.owner || DEFAULT_OWNER.owner),
      repo: String(cfg.repo || DEFAULT_OWNER.repo),
      branch: String(cfg.branch || DEFAULT_OWNER.branch),
      token: String(cfg.token || ""),
    };
  },

  setOwnerConfig(patch) {
    const current = this.getOwnerConfig();
    const next = {
      owner: String(patch.owner ?? current.owner).trim() || DEFAULT_OWNER.owner,
      repo: String(patch.repo ?? current.repo).trim() || DEFAULT_OWNER.repo,
      branch: String(patch.branch ?? current.branch).trim() || DEFAULT_OWNER.branch,
      token: patch.token === undefined ? current.token : String(patch.token || ""),
    };
    getStorage().setItem(OWNER_KEY, JSON.stringify(next));
    return next;
  },

  clearOwnerToken() {
    return this.setOwnerConfig({ token: "" });
  },
};

const DEFAULT_OWNER = {
  owner: "zxvr00-qqtt",
  repo: "GA-box-0319",
  branch: "main",
  token: "",
};

const SEED_META = { version: 1, publishedAt: "2026-12-04T05:00:00+08:00" };

function loadMeta() {
  try {
    const raw = getStorage().getItem(scopedKey(CONTENT_META_KEY));
    if (!raw) return { ...SEED_META };
    const parsed = JSON.parse(raw);
    return {
      version: Number(parsed.version) > 0 ? Number(parsed.version) : SEED_META.version,
      publishedAt: parsed.publishedAt || SEED_META.publishedAt,
    };
  } catch {
    return { ...SEED_META };
  }
}

function loadOwner() {
  try {
    const raw = getStorage().getItem(OWNER_KEY);
    if (!raw) return { ...DEFAULT_OWNER };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_OWNER, ...parsed };
  } catch {
    return { ...DEFAULT_OWNER };
  }
}

export { uid, SEED_META, DEFAULT_OWNER };
