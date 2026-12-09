/**
 * 許願池: free-text wishes. The source of truth is the Worker (D1), one list per
 * player; this device keeps a cache of the list it is showing under its own
 * localStorage key. The old on-device key (WISH_STORAGE_KEY) only remains so wishes
 * made before the cloud list existed can be moved up once.
 * Everything here is DOM-free and testable.
 */

/** Wishes made before v25 lived only on the device under this key. */
export const WISH_STORAGE_KEY = "task-game-box-wishes-v1";
/** Cache of the cloud list, one key per player: task-game-box-wishes-v2:<player>. */
export const WISH_CACHE_PREFIX = "task-game-box-wishes-v2";
export const wishCacheKey = (scope) => `${WISH_CACHE_PREFIX}:${scope}`;
const AUTHOR_NAMES = { D: "D", mitive: "mitive", greace: "GREACE", marisa: "MARISA", lisa: "LISA" };
export function authorLabel(role) {
  return AUTHOR_NAMES[role] || String(role || "");
}
export const MAX_WISH_TEXT = 400;
export const MAX_WISHES = 200;

function text(value, max = MAX_WISH_TEXT) {
  return String(value ?? "").trim().slice(0, max);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isRole(value) {
  // "mitive" is the author of wishes made before the two players were split.
  return value === "D" || value === "mitive" || value === "greace" || value === "marisa" || value === "lisa";
}

export function makeWishId(random = Math.random, now = Date.now) {
  return `wish_${now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`;
}

export function emptyWishData() {
  return { version: 1, wishes: [] };
}

export function sanitizeWish(raw) {
  if (!raw || typeof raw !== "object") return null;
  const body = text(raw.text);
  if (!body) return null;
  const role = isRole(raw.role) ? raw.role : isRole(raw.createdBy) ? raw.createdBy : null;
  if (!role) return null;
  const id = String(raw.id || "").trim() || makeWishId();
  const createdAt = num(raw.createdAt, Date.now());
  const fulfilled = Boolean(raw.fulfilled);
  const fulfilledAt = fulfilled ? num(raw.fulfilledAt, createdAt) || createdAt : null;
  return { id, text: body, role, createdAt, fulfilled, fulfilledAt };
}

export function sanitizeWishData(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const wishes = Array.isArray(source.wishes)
    ? source.wishes.map(sanitizeWish).filter(Boolean)
    : [];
  const seen = new Set();
  const unique = [];
  for (const wish of wishes) {
    if (seen.has(wish.id)) continue;
    seen.add(wish.id);
    unique.push(wish);
  }
  unique.sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
  return { version: 1, wishes: unique.slice(0, MAX_WISHES) };
}

export function listWishes(data) {
  return sanitizeWishData(data).wishes;
}

export function unfulfilledCount(data) {
  return listWishes(data).filter((wish) => !wish.fulfilled).length;
}

export function addWish(data, body, { role, now = Date.now(), id } = {}) {
  if (!isRole(role)) throw new Error("請先登入再許願。");
  const clean = text(body);
  if (!clean) throw new Error("請先寫下想做或想嘗試的事。");
  const wish = sanitizeWish({
    id: id || makeWishId(Math.random, () => now),
    text: clean,
    role,
    createdAt: now,
    fulfilled: false,
    fulfilledAt: null,
  });
  const next = listWishes(data).filter((item) => item.id !== wish.id);
  return { data: sanitizeWishData({ wishes: [wish, ...next] }), wish };
}

export function canToggleFulfilled(role) {
  return role === "D";
}

export function toggleFulfilled(data, id, { role, now = Date.now() } = {}) {
  if (!canToggleFulfilled(role)) throw new Error("只有 D 可以標記已實現。");
  const wishes = listWishes(data);
  const current = wishes.find((wish) => wish.id === id);
  if (!current) throw new Error("找不到這則願望。");
  const fulfilled = !current.fulfilled;
  const next = wishes.map((wish) =>
    wish.id === id
      ? { ...wish, fulfilled, fulfilledAt: fulfilled ? now : null }
      : wish
  );
  return { data: sanitizeWishData({ wishes: next }), wish: next.find((wish) => wish.id === id) };
}

export function canDeleteWish(wish, role) {
  if (!wish) return false;
  if (role === "D") return true;
  return isRole(role) && role === wish.role;
}

export function deleteWish(data, id, { role } = {}) {
  const wishes = listWishes(data);
  const current = wishes.find((wish) => wish.id === id);
  if (!current) throw new Error("找不到這則願望。");
  if (!canDeleteWish(current, role)) throw new Error("只能刪掉自己許的願望。");
  return {
    data: sanitizeWishData({ wishes: wishes.filter((wish) => wish.id !== id) }),
    wish: current,
  };
}

export function formatWishTime(ts) {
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

export function formatWishShare(data) {
  const wishes = listWishes(data);
  if (!wishes.length) return "許願池（還沒有願望）";
  const lines = [`許願池（${wishes.length} 則）`, ""];
  for (const wish of wishes) {
    const status = wish.fulfilled ? "已實現" : "未實現";
    lines.push(wish.text);
    lines.push(`${authorLabel(wish.role)}・${formatWishTime(wish.createdAt)}・${status}`);
    lines.push("");
  }
  return lines.join("\n").trim();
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

function defaultStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // private mode may throw
  }
  if (!defaultStorage._mem) defaultStorage._mem = memoryStorage();
  return defaultStorage._mem;
}

export function createWishStore(storage = defaultStorage(), { key = WISH_STORAGE_KEY } = {}) {
  let storageKey = key;
  const read = () => {
    try {
      const raw = storage.getItem(storageKey);
      return raw ? sanitizeWishData(JSON.parse(raw)) : emptyWishData();
    } catch {
      return emptyWishData();
    }
  };
  const write = (data) => {
    const clean = sanitizeWishData(data);
    storage.setItem(storageKey, JSON.stringify(clean));
    return clean;
  };
  return {
    get: read,
    save: write,
    /** Point this store at another key (the cache for another player). */
    setKey(next) {
      storageKey = next || key;
    },
    getKey() {
      return storageKey;
    },
    add(body, opts) {
      const { data, wish } = addWish(read(), body, opts);
      write(data);
      return wish;
    },
    toggle(id, opts) {
      const { data, wish } = toggleFulfilled(read(), id, opts);
      write(data);
      return wish;
    },
    remove(id, opts) {
      const { data, wish } = deleteWish(read(), id, opts);
      write(data);
      return wish;
    },
  };
}

/** Local cache of the cloud list for the player being shown. The app points it at the right key. */
export const wishStore = createWishStore(undefined, { key: wishCacheKey("greace") });
/** Wishes from before the cloud list, still sitting in this device's localStorage. */
export const legacyWishStore = createWishStore();
