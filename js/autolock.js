/**
 * v51: optional auto-lock. Each device keeps its own choice in localStorage.
 * Pure helpers (no DOM) so the timing rules can be unit tested.
 */

export const AUTOLOCK_KEY = "task-game-box-autolock-v1";
export const AUTOLOCK_HIDDEN_KEY = "task-game-box-autolock-hidden-v1";
export const AUTOLOCK_LOCKED_KEY = "task-game-box-autolock-locked-v1";
export const AUTOLOCK_DEFAULT = "300";

export const AUTOLOCK_OPTIONS = Object.freeze([
  { value: "immediate", label: "離開畫面立即上鎖", hint: "切到別的 App 或回到主畫面就上鎖" },
  { value: "60", label: "1 分鐘", hint: "離開超過 1 分鐘再回來要輸入 PIN" },
  { value: "300", label: "5 分鐘", hint: "離開超過 5 分鐘再回來要輸入 PIN（預設）" },
  { value: "900", label: "15 分鐘", hint: "離開超過 15 分鐘再回來要輸入 PIN" },
  { value: "off", label: "關閉", hint: "不會自動上鎖" },
]);

export function normalizeAutolock(value) {
  const v = String(value ?? "");
  return AUTOLOCK_OPTIONS.some((o) => o.value === v) ? v : AUTOLOCK_DEFAULT;
}

function store(s) {
  if (s) return s;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function getAutolock(s) {
  try {
    return normalizeAutolock(store(s)?.getItem(AUTOLOCK_KEY));
  } catch {
    return AUTOLOCK_DEFAULT;
  }
}

export function setAutolock(value, s) {
  const v = normalizeAutolock(value);
  try {
    store(s)?.setItem(AUTOLOCK_KEY, v);
  } catch {
    // ignore
  }
  return v;
}

/**
 * Should the app be locked when it comes back (or starts)?
 * setting: one of the option values. hiddenAt: ms when the app was last left (0/null = unknown).
 * wasLocked: the lock was showing when the app was last closed.
 */
export function shouldLock({ setting, hiddenAt, now = Date.now(), wasLocked = false, loggedIn = true }) {
  if (!loggedIn) return false;
  const s = normalizeAutolock(setting);
  if (s === "off") return false;
  if (wasLocked) return true;
  const at = Number(hiddenAt) || 0;
  if (!at) return false;
  if (s === "immediate") return true;
  return now - at >= Number(s) * 1000;
}

/** Should the cover go up the moment the app goes to the background? */
export function locksOnHide(setting) {
  return normalizeAutolock(setting) === "immediate";
}
