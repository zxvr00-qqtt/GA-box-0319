/** British fruit-machine rules for the 3-reel 老虎機. DOM-free. */

export const SLOT_COUNTER_RANGE = [0, 3];
export const SLOT_REEL_COUNT = 3;

export function defaultSlotFruitSettings() {
  return { holdNudge: true, respins: 1, nudges: 1 };
}

export function clampSlotCount(value, fallback = 1) {
  const n = Number.parseInt(value, 10);
  const fb = Number.isFinite(Number.parseInt(fallback, 10)) ? Number.parseInt(fallback, 10) : 1;
  const base = Number.isFinite(n) ? n : fb;
  const [lo, hi] = SLOT_COUNTER_RANGE;
  return Math.min(hi, Math.max(lo, base));
}

export function sanitizeSlotFruitSettings(raw, fallback = defaultSlotFruitSettings()) {
  const base = fallback && typeof fallback === "object" ? fallback : defaultSlotFruitSettings();
  const src = raw && typeof raw === "object" ? raw : {};
  const holdNudge = src.holdNudge === undefined ? Boolean(base.holdNudge) : Boolean(src.holdNudge);
  return {
    holdNudge,
    respins: clampSlotCount(src.respins, base.respins),
    nudges: clampSlotCount(src.nudges, base.nudges),
  };
}

/** Merge published/local slot settings; missing fruit-machine fields get the defaults. */
export function sanitizeSlotSettings(incoming, fallback) {
  const base = fallback && typeof fallback === "object" ? fallback : { reels: [], ...defaultSlotFruitSettings() };
  const src = incoming && typeof incoming === "object" ? incoming : {};
  const reelsIn = Array.isArray(src.reels) ? src.reels : [];
  const fruit = sanitizeSlotFruitSettings(src, base);
  const reels = [0, 1, 2].map((i) => {
    const reel = reelsIn[i] && typeof reelsIn[i] === "object" ? reelsIn[i] : {};
    const fb = base.reels?.[i] || { label: `第 ${i + 1} 欄`, poolIds: [] };
    const label = String(reel.label ?? fb.label).trim() || fb.label;
    const poolIds = Array.isArray(reel.poolIds) ? reel.poolIds.map((id) => String(id)).filter(Boolean) : [...(fb.poolIds || [])];
    return { label, poolIds: poolIds.length ? poolIds : [...(fb.poolIds || [])] };
  });
  return { reels, ...fruit };
}

export function buildReelStrip(items) {
  const list = Array.isArray(items) ? items : [];
  const seen = new Set();
  const strip = [];
  for (const item of list) {
    if (!item || item.id === "empty") continue;
    const text = String(item.text ?? "").trim();
    if (!text) continue;
    const key = item.id != null ? String(item.id) : text;
    if (seen.has(key)) continue;
    seen.add(key);
    strip.push({
      id: String(item.id || key),
      text,
      weight: Number(item.weight) > 0 ? Number(item.weight) : 1,
      poolName: item.poolName || "",
    });
  }
  return strip;
}

export function neighborIndex(index, dir, length) {
  if (!length) return 0;
  const i = ((Number(index) || 0) + Number(dir)) % length;
  return i < 0 ? i + length : i;
}

export function pickIndex(strip, random = Math.random) {
  if (!strip.length) return 0;
  const total = strip.reduce((sum, item) => sum + (Number(item.weight) > 0 ? Number(item.weight) : 1), 0);
  let cursor = random() * total;
  for (let i = 0; i < strip.length; i += 1) {
    cursor -= Number(strip[i].weight) > 0 ? Number(strip[i].weight) : 1;
    if (cursor <= 0) return i;
  }
  return strip.length - 1;
}

export function slotRoundSignature(settings, strips) {
  const fruit = sanitizeSlotFruitSettings(settings);
  const reelPart = (strips || [])
    .map((strip, i) => {
      const ids = (strip || []).map((item) => item.id).join(",");
      const pools = (settings.reels?.[i]?.poolIds || []).join("+");
      return `${pools}:${ids}`;
    })
    .join("|");
  return `${fruit.holdNudge ? 1 : 0}:${fruit.respins}:${fruit.nudges}||${reelPart}`;
}

export function startingCounters(settings) {
  const fruit = sanitizeSlotFruitSettings(settings);
  if (!fruit.holdNudge) return { respinsLeft: 0, nudgesLeft: 0 };
  return { respinsLeft: fruit.respins, nudgesLeft: fruit.nudges };
}

export function createSlotRound({ settings, strips, indices }) {
  const cleanStrips = [0, 1, 2].map((i) => buildReelStrip(strips?.[i] || []));
  const cleanIndices = [0, 1, 2].map((i) => {
    const len = cleanStrips[i].length;
    const n = Number.parseInt(indices?.[i], 10);
    if (!len) return 0;
    return Number.isFinite(n) ? ((n % len) + len) % len : 0;
  });
  const counters = startingCounters(settings);
  return {
    signature: slotRoundSignature(settings, cleanStrips),
    phase: "play",
    indices: cleanIndices,
    held: [false, false, false],
    respinsLeft: counters.respinsLeft,
    nudgesLeft: counters.nudgesLeft,
    recorded: false,
  };
}

export function shouldFinalize(round) {
  if (!round || round.phase === "done") return true;
  return Number(round.respinsLeft) <= 0 && Number(round.nudgesLeft) <= 0;
}

export function finalizeRound(round) {
  if (!round) return null;
  return { ...round, phase: "done", held: [false, false, false] };
}

export function toggleHold(held, index) {
  const list = Array.isArray(held) ? held.slice(0, 3) : [false, false, false];
  while (list.length < 3) list.push(false);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i > 2) {
    return { ok: false, held: list, reason: "沒有這一欄" };
  }
  const next = list.map((flag, idx) => (idx === i ? !flag : Boolean(flag)));
  if (next.every(Boolean)) {
    return { ok: false, held: list, reason: "至少要留一欄可以重轉，不能全部保留" };
  }
  return { ok: true, held: next };
}

export function applyHold(round, index) {
  if (!round || round.phase !== "play") {
    return { ok: false, round, reason: "這一輪已經定案了" };
  }
  const result = toggleHold(round.held, index);
  if (!result.ok) return { ok: false, round, reason: result.reason };
  return { ok: true, round: { ...round, held: result.held } };
}

export function applyRespin(round, nextIndices) {
  if (!round || round.phase !== "play") {
    return { ok: false, round, reason: "這一輪已經定案了" };
  }
  if (round.respinsLeft <= 0) {
    return { ok: false, round, reason: "沒有剩餘的重轉了" };
  }
  if ((round.held || []).every(Boolean)) {
    return { ok: false, round, reason: "至少要留一欄可以重轉，不能全部保留" };
  }
  const indices = [0, 1, 2].map((i) => {
    if (round.held[i]) return round.indices[i];
    const n = Number.parseInt(nextIndices?.[i], 10);
    return Number.isFinite(n) ? n : round.indices[i];
  });
  const next = { ...round, indices, respinsLeft: round.respinsLeft - 1 };
  return { ok: true, round: shouldFinalize(next) ? finalizeRound(next) : next };
}

export function applyNudge(round, reelIndex, dir, stripLength) {
  if (!round || round.phase !== "play") {
    return { ok: false, round, reason: "這一輪已經定案了" };
  }
  if (round.nudgesLeft <= 0) {
    return { ok: false, round, reason: "沒有剩餘的推格了" };
  }
  const i = Number(reelIndex);
  if (!Number.isInteger(i) || i < 0 || i > 2) {
    return { ok: false, round, reason: "沒有這一欄" };
  }
  const step = Number(dir) < 0 ? -1 : Number(dir) > 0 ? 1 : 0;
  if (!step) return { ok: false, round, reason: "請選擇往上或往下推" };
  const len = Number(stripLength) > 0 ? Number(stripLength) : 1;
  const indices = round.indices.slice();
  indices[i] = neighborIndex(indices[i], step, len);
  const next = { ...round, indices, nudgesLeft: round.nudgesLeft - 1 };
  return { ok: true, round: shouldFinalize(next) ? finalizeRound(next) : next };
}

export function describeSlotRules(settings) {
  const fruit = sanitizeSlotFruitSettings(settings);
  if (!fruit.holdNudge) return "拉完就定案，沒有保留或推格。";
  if (fruit.respins === 0 && fruit.nudges === 0) return "這一輪沒有重轉或推格，拉完就定案。";
  const parts = [];
  if (fruit.respins > 0) parts.push(`可重轉 ${fruit.respins} 次`);
  if (fruit.nudges > 0) parts.push(`可推一格 ${fruit.nudges} 次`);
  return `每輪${parts.join("、")}。可先點欄位「保留」，再重轉沒保留的；不能三欄都保留。推一格是把某一欄往上或往下移一項。`;
}

export function sanitizeSlotRound(raw, settings, strips) {
  if (!raw || typeof raw !== "object") return null;
  const cleanStrips = [0, 1, 2].map((i) => buildReelStrip(strips?.[i] || []));
  const signature = slotRoundSignature(settings, cleanStrips);
  if (raw.signature !== signature) return null;
  const phase = raw.phase === "done" ? "done" : "play";
  const indices = [0, 1, 2].map((i) => {
    const len = Math.max(1, cleanStrips[i].length);
    const n = Number.parseInt(raw.indices?.[i], 10);
    return Number.isFinite(n) ? ((n % len) + len) % len : 0;
  });
  const held = [0, 1, 2].map((i) => Boolean(raw.held?.[i]));
  if (held.every(Boolean)) {
    held[2] = false;
  }
  const counters = startingCounters(settings);
  const respinsLeft = Math.min(counters.respinsLeft, Math.max(0, Number.parseInt(raw.respinsLeft, 10)));
  const nudgesLeft = Math.min(counters.nudgesLeft, Math.max(0, Number.parseInt(raw.nudgesLeft, 10)));
  const round = {
    signature,
    phase,
    indices,
    held: phase === "done" ? [false, false, false] : held,
    respinsLeft: Number.isFinite(respinsLeft) ? respinsLeft : 0,
    nudgesLeft: Number.isFinite(nudgesLeft) ? nudgesLeft : 0,
    recorded: Boolean(raw.recorded),
  };
  if (phase === "play" && shouldFinalize(round)) return finalizeRound(round);
  return round;
}

export function currentTexts(strips, indices) {
  return [0, 1, 2].map((i) => {
    const strip = strips?.[i] || [];
    if (!strip.length) return "（空）";
    const idx = ((Number(indices?.[i]) || 0) % strip.length + strip.length) % strip.length;
    return strip[idx]?.text || "（空）";
  });
}
