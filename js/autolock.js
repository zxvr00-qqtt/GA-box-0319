/**
 * v51: optional auto-lock. Each device keeps its own choice in localStorage.
 * Pure helpers (no DOM) so the timing rules can be unit tested.
 */

export const AUTOLOCK_KEY = "task-game-box-autolock-v1";
export const AUTOLOCK_HIDDEN_KEY = "task-game-box-autolock-hidden-v1";
export const AUTOLOCK_LOCKED_KEY = "task-game-box-autolock-locked-v1";
export const AUTOLOCK_DEFAULT = "300";

/**
 * v52: three modes. "immediate" and "off" behave as before; any other stored value is a
 * timeout in seconds (1 … 359999 = 99 小時 59 分鐘 59 秒). v51 saved "60" / "300" / "900",
 * which are just timeouts, so they keep working unchanged.
 */
export const AUTOLOCK_MAX_SECONDS = 99 * 3600 + 59 * 60 + 59;

export const AUTOLOCK_OPTIONS = Object.freeze([
  { value: "immediate", label: "離開畫面立即上鎖", hint: "切到別的 App 或回到主畫面就上鎖" },
  { value: "timeout", label: "離開一段時間後上鎖", hint: "時間可以自己設定，最短 1 秒，最長 99 小時 59 分鐘 59 秒" },
  { value: "off", label: "關閉", hint: "不會自動上鎖" },
]);

function isTimeoutValue(v) {
  return /^\d{1,6}$/.test(v) && Number(v) >= 1 && Number(v) <= AUTOLOCK_MAX_SECONDS;
}

/** Stored value → "immediate" | "off" | "<seconds>". Unknown values fall back to the default. */
export function normalizeAutolock(value) {
  const v = String(value ?? "").trim();
  if (v === "immediate" || v === "off") return v;
  return isTimeoutValue(v) ? String(Number(v)) : AUTOLOCK_DEFAULT;
}

/** Which of the three modes a stored value belongs to. */
export function autolockMode(value) {
  const v = normalizeAutolock(value);
  return v === "immediate" || v === "off" ? v : "timeout";
}

/** Timeout seconds of a stored value (default when it is not a timeout). */
export function autolockSeconds(value) {
  const v = normalizeAutolock(value);
  return v === "immediate" || v === "off" ? Number(AUTOLOCK_DEFAULT) : Number(v);
}

export function splitDuration(seconds) {
  const t = Math.max(0, Math.floor(Number(seconds) || 0));
  return { h: Math.floor(t / 3600), m: Math.floor((t % 3600) / 60), s: t % 60 };
}

/** 「2 小時 30 分鐘」, 「45 秒」, 「1 小時 5 秒」 — zero parts are left out. */
export function formatDuration(seconds) {
  const { h, m, s } = splitDuration(seconds);
  const parts = [];
  if (h) parts.push(`${h} 小時`);
  if (m) parts.push(`${m} 分鐘`);
  if (s) parts.push(`${s} 秒`);
  return parts.join(" ") || "0 秒";
}

/** Short label for the current setting, used on the home screen button. */
export function autolockLabel(value) {
  const v = normalizeAutolock(value);
  if (v === "immediate") return "離開畫面立即上鎖";
  if (v === "off") return "關閉";
  return `離開 ${formatDuration(Number(v))}後`;
}

/**
 * Validate the three inputs. Empty fields count as 0. Returns { ok, seconds, error }.
 */
export function parseDurationInputs(h, m, s) {
  const fields = [
    ["小時", h, 99],
    ["分鐘", m, 59],
    ["秒", s, 59],
  ];
  const nums = [];
  for (const [name, raw, max] of fields) {
    const text = String(raw ?? "").trim();
    if (text === "") {
      nums.push(0);
      continue;
    }
    if (!/^\d+$/.test(text)) return { ok: false, seconds: 0, error: `${name}只能填數字。` };
    const n = Number(text);
    if (n > max) return { ok: false, seconds: 0, error: `${name}最多 ${max}。` };
    nums.push(n);
  }
  const seconds = nums[0] * 3600 + nums[1] * 60 + nums[2];
  if (seconds < 1) return { ok: false, seconds: 0, error: "時間至少要 1 秒。" };
  if (seconds > AUTOLOCK_MAX_SECONDS) return { ok: false, seconds: 0, error: "時間最長 99 小時 59 分鐘 59 秒。" };
  return { ok: true, seconds, error: "" };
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
