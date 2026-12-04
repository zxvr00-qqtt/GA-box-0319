const ROLE_KEY = "task-game-box-session-role-v1";
const PIN_SALT_PREFIX = "task-game-box-role";

export const ROLES = Object.freeze({
  D: "D",
  mitive: "mitive",
});

/** Salted SHA-256 of each role's PIN. Plain PINs are not stored in source. */
export const PIN_HASHES = Object.freeze({
  D: "a9e390443337594f9d372ab7bdf49017cff9415ade7b794a9718cec4df284c1c",
  mitive: "27dddabc91f15c3f1d018a9af96671ae3e712ca2015d00fe2a0a4fe5367f0b17",
});

const OWNER_ROUTES = new Set(["owner", "pools", "pool", "data", "betManage"]);
const MITIVE_ROUTES = new Set(["home", "game", "history", "bets", "bet", "betNew", "betStats"]);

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

export async function verifyRolePin(role, pin) {
  if (!isRole(role)) return false;
  return verifyPin(role, pin, PIN_HASHES[role]);
}

export function getRole() {
  try {
    const value = getStorage().getItem(ROLE_KEY);
    return isRole(value) ? value : null;
  } catch {
    return null;
  }
}

export function setRole(role) {
  if (!isRole(role)) return getRole();
  getStorage().setItem(ROLE_KEY, role);
  return role;
}

export function clearRole() {
  if (getRole() === ROLES.mitive) return getRole();
  getStorage().removeItem(ROLE_KEY);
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

export { ROLE_KEY, PIN_SALT_PREFIX };
