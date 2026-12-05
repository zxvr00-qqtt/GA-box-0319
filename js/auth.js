const ROLE_KEY = "task-game-box-session-role-v1";
const USER_KEY = "task-game-box-session-user-v1";
const PIN_SALT_PREFIX = "task-game-box-role";

export const ROLES = Object.freeze({
  D: "D",
  mitive: "mitive",
});

/**
 * Each PIN maps to a user id and a role. Hashes are salted SHA-256;
 * plain PINs are not stored in source. Both mitive users currently share
 * the same role permissions and the same on-device data.
 */
export const USERS = Object.freeze([
  {
    id: "D",
    role: "D",
    pinHash: "a9e390443337594f9d372ab7bdf49017cff9415ade7b794a9718cec4df284c1c",
  },
  {
    id: "mitive-1",
    role: "mitive",
    pinHash: "27dddabc91f15c3f1d018a9af96671ae3e712ca2015d00fe2a0a4fe5367f0b17",
  },
  {
    id: "mitive-2",
    role: "mitive",
    pinHash: "2a8b24e2f262a5afc6833ffcf714685d64d718e2c390f2830d94223d32fcf53e",
  },
]);

/** First hash for each role, kept for older callers and tests. */
export const PIN_HASHES = Object.freeze({
  D: USERS[0].pinHash,
  mitive: USERS[1].pinHash,
});

const OWNER_ROUTES = new Set(["owner", "pools", "pool", "data", "betManage", "kujiSetup"]);
const MITIVE_ROUTES = new Set(["home", "game", "history", "bets", "bet", "betNew", "betStats", "wishes"]);

function getStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // private mode may throw
  }
  if (!getStorage._mem) {
    const map = new Map();
    getStorage._mem = {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => {
        map.set(key, String(value));
      },
      removeItem: (key) => {
        map.delete(key);
      },
    };
  }
  return getStorage._mem;
}

function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function isRole(value) {
  return value === ROLES.D || value === ROLES.mitive;
}

export function getUser(id) {
  return USERS.find((user) => user.id === id) || null;
}

export function usersForRole(role) {
  return USERS.filter((user) => user.role === role);
}

export async function hashPin(role, pin) {
  const text = `${PIN_SALT_PREFIX}:${role}:${pin}`;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return bytesToHex(buf);
}

export async function verifyPin(role, pin, expectedHash) {
  if (!isRole(role) && role !== "demo") return false;
  if (!/^\d{4}$/.test(String(pin || ""))) return false;
  if (!expectedHash) return false;
  const actual = await hashPin(role, pin);
  return actual === expectedHash;
}

export async function identifyUser(role, pin) {
  if (!isRole(role)) return null;
  if (!/^\d{4}$/.test(String(pin || ""))) return null;
  const actual = await hashPin(role, pin);
  return USERS.find((user) => user.role === role && user.pinHash === actual) || null;
}

export async function verifyRolePin(role, pin) {
  return Boolean(await identifyUser(role, pin));
}

export function getRole() {
  try {
    const value = getStorage().getItem(ROLE_KEY);
    return isRole(value) ? value : null;
  } catch {
    return null;
  }
}

export function getUserId() {
  const role = getRole();
  if (!role) return null;
  try {
    const user = getUser(getStorage().getItem(USER_KEY));
    return user && user.role === role ? user.id : null;
  } catch {
    return null;
  }
}

export function getSession() {
  const role = getRole();
  if (!role) return { role: null, userId: null };
  return { role, userId: getUserId() };
}

export function setSession(role, userId) {
  if (!isRole(role)) return getSession();
  const user = getUser(userId);
  const resolvedId = user && user.role === role ? user.id : null;
  getStorage().setItem(ROLE_KEY, role);
  if (resolvedId) getStorage().setItem(USER_KEY, resolvedId);
  else getStorage().removeItem(USER_KEY);
  return { role, userId: resolvedId };
}

export function setRole(role, userId) {
  if (!isRole(role)) return getRole();
  setSession(role, userId);
  return role;
}

const PIN_SESSION_KEY = "task-game-box-owner-pin-session";

function sessionStore() {
  try {
    if (typeof sessionStorage !== "undefined") return sessionStorage;
  } catch {
    // private mode may throw
  }
  if (!sessionStore._mem) sessionStore._mem = new Map();
  const map = sessionStore._mem;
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

/** D's PIN lives only in this tab's sessionStorage, so publishing needs no extra prompt. */
export function rememberOwnerPin(pin) {
  if (/^\d{4}$/.test(String(pin))) sessionStore().setItem(PIN_SESSION_KEY, String(pin));
}

export function getRememberedOwnerPin() {
  return sessionStore().getItem(PIN_SESSION_KEY) || "";
}

export function forgetOwnerPin() {
  sessionStore().removeItem(PIN_SESSION_KEY);
}

export function clearRole() {
  getStorage().removeItem(ROLE_KEY);
  getStorage().removeItem(USER_KEY);
  forgetOwnerPin();
}

export async function login(role, pin) {
  const user = await identifyUser(role, pin);
  if (!user) return null;
  return setSession(user.role, user.id);
}

export function isOwnerRole(role = getRole()) {
  return role === ROLES.D;
}

export function canAccessRoute(route, role = getRole()) {
  if (!isRole(role)) return false;
  const name = route?.name || "home";
  if (role === ROLES.D) return true;
  if (OWNER_ROUTES.has(name)) return false;
  return MITIVE_ROUTES.has(name) || name === "home";
}

export { ROLE_KEY, USER_KEY, PIN_SALT_PREFIX };
