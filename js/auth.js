const ROLE_KEY = "task-game-box-session-role-v1";
const USER_KEY = "task-game-box-session-user-v1";
const TOKEN_KEY = "task-game-box-session-token-v1";
const VIEW_SCOPE_KEY = "task-game-box-view-scope-v1";
import { cloudLogin } from "./cloud.js";

export const ROLES = Object.freeze({
  D: "D",
  mitive: "mitive",
});

/**
 * The two players who log in under the "mitive" entrance. The PIN decides who:
 * the Worker checks it, so no PIN or PIN hash lives in this repo.
 */
export const PLAYERS = Object.freeze([
  { id: "greace", name: "GREACE" },
  { id: "marisa", name: "MARISA" },
  { id: "lisa", name: "LISA" },
]);

export const PLAYER_IDS = Object.freeze(PLAYERS.map((player) => player.id));

const OWNER_ROUTES = new Set(["pools", "pool", "betManage", "kujiSetup", "location"]);
const MITIVE_ROUTES = new Set(["home", "game", "history", "bets", "bet", "betNew", "betStats", "wishes", "chat", "chatConvo", "duel", "duelConvo"]);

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

export function isRole(value) {
  return value === ROLES.D || value === ROLES.mitive;
}

export function isPlayerId(value) {
  return PLAYER_IDS.includes(value);
}

export function getPlayer(id) {
  return PLAYERS.find((player) => player.id === id) || null;
}

export function playerName(id) {
  return getPlayer(id)?.name || "";
}

export function getRole() {
  try {
    const value = getStorage().getItem(ROLE_KEY);
    return isRole(value) ? value : null;
  } catch {
    return null;
  }
}

/** The signed-in player's id ("greace" / "marisa"), or null for D and for logged-out. */
export function getUserId() {
  if (getRole() !== ROLES.mitive) return null;
  try {
    const id = getStorage().getItem(USER_KEY);
    return isPlayerId(id) ? id : null;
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
  const resolvedId = role === ROLES.mitive && isPlayerId(userId) ? userId : null;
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

/* The Worker's login token. It replaces the PIN for every later request. */
export function getToken() {
  try {
    return getStorage().getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  if (token) getStorage().setItem(TOKEN_KEY, String(token));
}

export function clearToken() {
  getStorage().removeItem(TOKEN_KEY);
}

/** D chooses which player is being configured; it only matters while D is signed in. */
export function getViewScope() {
  try {
    const id = getStorage().getItem(VIEW_SCOPE_KEY);
    return isPlayerId(id) ? id : PLAYER_IDS[0];
  } catch {
    return PLAYER_IDS[0];
  }
}

export function setViewScope(id) {
  if (isPlayerId(id)) getStorage().setItem(VIEW_SCOPE_KEY, id);
  return getViewScope();
}

/** Whose content, wishes and kuji this device is showing right now. */
export function activeScope() {
  const role = getRole();
  if (role === ROLES.D) return getViewScope();
  return getUserId() || PLAYER_IDS[0];
}

/** What the app shows where it used to say "mitive". */
export function displayName(role = getRole()) {
  if (role === ROLES.D) return "D";
  if (role === ROLES.mitive) return playerName(getUserId()) || "mitive";
  return "";
}

/** Name for the second seat in two-person games: the signed-in player, or the one D is configuring. */
export function mitiveSeatName() {
  return playerName(activeScope()) || "mitive";
}

export function clearRole() {
  getStorage().removeItem(ROLE_KEY);
  getStorage().removeItem(USER_KEY);
  clearToken();
}

/**
 * Sign in through the Worker. Returns { role, userId, name } on success, null when
 * the PIN is wrong; throws when the Worker is unreachable or the IP is locked out.
 */
export async function login(role, pin, opts = {}) {
  if (!isRole(role)) return null;
  if (!/^\d{4}$/.test(String(pin || ""))) return null;
  const result = await cloudLogin(role, pin, opts);
  if (!result) return null;
  if (result.role !== role) return null;
  const session = setSession(result.role, result.player);
  setToken(result.token);
  return { ...session, name: displayName(session.role) };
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

export { ROLE_KEY, USER_KEY, TOKEN_KEY, VIEW_SCOPE_KEY };
