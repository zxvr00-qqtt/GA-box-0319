/**
 * Moves wishes that only exist in this device's localStorage (made before the cloud
 * list) up to the Worker. Safe to run again: the Worker ignores an id it already has.
 */
import { WISH_STORAGE_KEY, listWishes } from "./wishes.js";
import { cloudAddWish } from "./cloud.js";

export const WISH_MIGRATED_KEY = "task-game-box-wishes-migrated-v1";

function defaultStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // private mode may throw
  }
  return null;
}

export function readLegacyWishes(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(WISH_STORAGE_KEY);
    return raw ? listWishes(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function legacyWishesPending(storage = defaultStorage()) {
  if (!storage) return 0;
  if (storage.getItem(WISH_MIGRATED_KEY)) return 0;
  return readLegacyWishes(storage).length;
}

/**
 * Upload every legacy wish to `player`'s cloud list (a player's own phone passes no
 * `player`; D passes the player whose list should receive them). The old local copy is
 * left in place as a backup. Returns { moved, done }; done is false if any upload failed.
 */
export async function migrateLegacyWishes({ token, player, storage = defaultStorage(), ...opts } = {}) {
  if (!storage || !token) return { moved: 0, done: false };
  if (storage.getItem(WISH_MIGRATED_KEY)) return { moved: 0, done: true };
  const wishes = readLegacyWishes(storage);
  let moved = 0;
  // Oldest first, so the cloud list keeps the original order.
  for (const wish of [...wishes].reverse()) {
    try {
      await cloudAddWish({
        token,
        player,
        wish: { id: wish.id, text: wish.text, createdAt: wish.createdAt, fulfilled: wish.fulfilled, fulfilledAt: wish.fulfilledAt },
        ...opts,
      });
      moved += 1;
    } catch {
      return { moved, done: false };
    }
  }
  storage.setItem(WISH_MIGRATED_KEY, new Date().toISOString());
  return { moved, done: true };
}
