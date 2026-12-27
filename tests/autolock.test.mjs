import { AUTOLOCK_DEFAULT, AUTOLOCK_OPTIONS, getAutolock, locksOnHide, normalizeAutolock, setAutolock, shouldLock } from "../js/autolock.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

assert(AUTOLOCK_OPTIONS.map((o) => o.value).join() === "immediate,60,300,900,off", "five options");
assert(AUTOLOCK_DEFAULT === "300", "default 5 minutes");
assert(normalizeAutolock(null) === "300" && normalizeAutolock("junk") === "300" && normalizeAutolock("off") === "off", "normalize");
const s = mem();
assert(getAutolock(s) === "300", "unset → default");
setAutolock("immediate", s);
assert(getAutolock(s) === "immediate", "saved");
setAutolock("nope", s);
assert(getAutolock(s) === "300", "bad value falls back to default");

const t0 = 1_800_000_000_000;
assert(!shouldLock({ setting: "off", hiddenAt: t0, now: t0 + 1e9, wasLocked: true }), "off never locks");
assert(!shouldLock({ setting: "300", hiddenAt: t0, now: t0 + 1e9, loggedIn: false }), "logged out never locks");
assert(!shouldLock({ setting: "300", hiddenAt: 0, now: t0 }), "never left → no lock");
assert(shouldLock({ setting: "immediate", hiddenAt: t0, now: t0 + 500 }), "immediate locks after any leave");
assert(!shouldLock({ setting: "60", hiddenAt: t0, now: t0 + 59_000 }), "1 min: 59 s → no lock");
assert(shouldLock({ setting: "60", hiddenAt: t0, now: t0 + 60_000 }), "1 min: 60 s → lock");
assert(!shouldLock({ setting: "300", hiddenAt: t0, now: t0 + 299_000 }), "5 min: 299 s → no lock");
assert(shouldLock({ setting: "300", hiddenAt: t0, now: t0 + 300_000 }), "5 min: 300 s → lock");
assert(!shouldLock({ setting: "900", hiddenAt: t0, now: t0 + 899_000 }), "15 min: 899 s → no lock");
assert(shouldLock({ setting: "900", hiddenAt: t0, now: t0 + 900_000 }), "15 min: 900 s → lock");
assert(shouldLock({ setting: "900", hiddenAt: 0, now: t0, wasLocked: true }), "still locked after a cold start");
assert(!shouldLock({ setting: "off", hiddenAt: 0, now: t0, wasLocked: true }), "turning it off unlocks");
assert(locksOnHide("immediate") && !locksOnHide("300") && !locksOnHide("off"), "cover on hide only for immediate");
console.log("autolock.test.mjs ok");
