import {
  AUTOLOCK_DEFAULT,
  AUTOLOCK_MAX_SECONDS,
  AUTOLOCK_OPTIONS,
  autolockLabel,
  autolockMode,
  autolockSeconds,
  formatDuration,
  getAutolock,
  locksOnHide,
  normalizeAutolock,
  parseDurationInputs,
  setAutolock,
  shouldLock,
  splitDuration,
} from "../js/autolock.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function mem() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

assert(AUTOLOCK_OPTIONS.map((o) => o.value).join() === "immediate,timeout,off", "three modes");
assert(AUTOLOCK_DEFAULT === "300", "default 5 minutes");
assert(AUTOLOCK_MAX_SECONDS === 359999, "max is 99:59:59");

// v51 values keep working
assert(normalizeAutolock(null) === "300" && normalizeAutolock("junk") === "300" && normalizeAutolock("off") === "off", "normalize");
for (const v of ["60", "300", "900"]) assert(normalizeAutolock(v) === v && autolockMode(v) === "timeout", `v51 value ${v} kept`);
assert(autolockMode("immediate") === "immediate" && autolockMode("off") === "off" && autolockMode(null) === "timeout", "modes");
// custom seconds
for (const v of ["1", "45", "150", "9000", "359999"]) assert(normalizeAutolock(v) === v, `custom ${v} kept`);
for (const v of ["0", "-5", "360000", "1.5", "1e3", "timeout", ""]) assert(normalizeAutolock(v) === "300", `invalid stored ${v} → default`);

const s = mem();
assert(getAutolock(s) === "300", "unset → default");
setAutolock("immediate", s);
assert(getAutolock(s) === "immediate", "saved immediate");
setAutolock("9000", s);
assert(getAutolock(s) === "9000" && autolockSeconds(getAutolock(s)) === 9000, "saved custom seconds");
setAutolock("nope", s);
assert(getAutolock(s) === "300", "bad value falls back to default");

// labels
assert(formatDuration(45) === "45 秒", "45 秒");
assert(formatDuration(9000) === "2 小時 30 分鐘", "2 小時 30 分鐘");
assert(formatDuration(3605) === "1 小時 5 秒", "1 小時 5 秒");
assert(formatDuration(60) === "1 分鐘" && formatDuration(300) === "5 分鐘" && formatDuration(900) === "15 分鐘", "v51 labels");
assert(formatDuration(359999) === "99 小時 59 分鐘 59 秒", "max label");
assert(JSON.stringify(splitDuration(9000)) === '{"h":2,"m":30,"s":0}', "split");
assert(autolockLabel("9000") === "離開 2 小時 30 分鐘後", `label ${autolockLabel("9000")}`);
assert(autolockLabel("45") === "離開 45 秒後", "seconds label");
assert(autolockLabel("immediate") === "離開畫面立即上鎖" && autolockLabel("off") === "關閉", "mode labels");
assert(autolockLabel("300") === "離開 5 分鐘後", "default label");

// input parsing
let r = parseDurationInputs("2", "30", "");
assert(r.ok && r.seconds === 9000, "2h30m");
r = parseDurationInputs("", "", "45");
assert(r.ok && r.seconds === 45, "45s");
r = parseDurationInputs("99", "59", "59");
assert(r.ok && r.seconds === 359999, "max ok");
r = parseDurationInputs("0", "0", "1");
assert(r.ok && r.seconds === 1, "1 second ok");
for (const [h, m, sec, msg] of [
  ["", "", "", "時間至少要 1 秒。"],
  ["0", "0", "0", "時間至少要 1 秒。"],
  ["", "60", "", "分鐘最多 59。"],
  ["", "", "60", "秒最多 59。"],
  ["100", "", "", "小時最多 99。"],
  ["1.5", "", "", "小時只能填數字。"],
  ["", "-1", "", "分鐘只能填數字。"],
  ["", "", "abc", "秒只能填數字。"],
]) {
  r = parseDurationInputs(h, m, sec);
  assert(!r.ok && r.error === msg, `reject ${h}/${m}/${sec}: got ${r.error}`);
}

// lock timing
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
assert(!shouldLock({ setting: "45", hiddenAt: t0, now: t0 + 44_000 }), "custom 45 s: 44 s → no lock");
assert(shouldLock({ setting: "45", hiddenAt: t0, now: t0 + 45_000 }), "custom 45 s: 45 s → lock");
assert(!shouldLock({ setting: "1", hiddenAt: t0, now: t0 + 999 }), "custom 1 s: 0.999 s → no lock");
assert(shouldLock({ setting: "1", hiddenAt: t0, now: t0 + 1000 }), "custom 1 s → lock");
assert(shouldLock({ setting: "9000", hiddenAt: t0, now: t0 + 9_000_000 }), "custom 2h30m → lock");
assert(shouldLock({ setting: "359999", hiddenAt: t0, now: t0 + 359_999_000 }), "max → lock");
assert(shouldLock({ setting: "900", hiddenAt: 0, now: t0, wasLocked: true }), "still locked after a cold start");
assert(shouldLock({ setting: "45", hiddenAt: 0, now: t0, wasLocked: true }), "custom still locked after a cold start");
assert(!shouldLock({ setting: "off", hiddenAt: 0, now: t0, wasLocked: true }), "turning it off unlocks");
assert(locksOnHide("immediate") && !locksOnHide("300") && !locksOnHide("45") && !locksOnHide("off"), "cover on hide only for immediate");
console.log("autolock.test.mjs ok");
