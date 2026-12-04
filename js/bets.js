/**
 * 對賭 (bets between D and mitive): pure, JSON-serializable data model and logic.
 * Data lives in its own localStorage key on each device (no sync yet), so pool
 * import/update never touches it. Everything here is DOM-free and testable.
 */

export const BET_STORAGE_KEY = "task-game-box-bets-v1";
export const BET_ROLES = Object.freeze(["D", "mitive"]);
export const DRAW_RULES = Object.freeze({
  none: "雙方都免",
  both: "雙方都罰",
  random: "丟骰子決定",
});
export const STATUS = Object.freeze({
  active: "進行中",
  expired: "已過期待判定",
  settled: "已結算",
});

const DEFAULT_SETTINGS = Object.freeze({
  lossThreshold: 3,
  bigPunishment: "",
  resetAt: { D: 0, mitive: 0 },
});

function text(value, max = 600) {
  return String(value ?? "").trim().slice(0, max);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isRole(value) {
  return value === "D" || value === "mitive";
}

export function otherRole(role) {
  return role === "D" ? "mitive" : role === "mitive" ? "D" : null;
}

export function makeId(prefix = "bet", random = Math.random, now = Date.now) {
  return `${prefix}_${now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`;
}

export function emptyBetData() {
  return {
    version: 1,
    bets: [],
    templates: [],
    settings: { lossThreshold: 3, bigPunishment: "", resetAt: { D: 0, mitive: 0 } },
  };
}

/* ---------- sanitizing (also used when reading localStorage) ---------- */

function sanitizeIdList(value) {
  return Array.isArray(value) ? value.map((v) => String(v)).filter(Boolean) : [];
}

function sanitizeResult(raw) {
  if (!raw || typeof raw !== "object") return null;
  const outcome = raw.outcome === "D" || raw.outcome === "mitive" || raw.outcome === "draw" ? raw.outcome : null;
  if (!outcome) return null;
  const winner = isRole(raw.winner) ? raw.winner : outcome === "draw" ? null : outcome;
  return {
    outcome,
    winner,
    settledAt: num(raw.settledAt, Date.now()),
    settledBy: isRole(raw.settledBy) ? raw.settledBy : "D",
    tiebreakRoll: raw.tiebreakRoll == null ? null : Math.min(6, Math.max(1, Math.round(num(raw.tiebreakRoll, 1)))),
    loserTask: text(raw.loserTask),
  };
}

export function sanitizeBet(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = text(raw.title, 120);
  if (!title) return null;
  const drawRule = Object.hasOwn(DRAW_RULES, raw.drawRule) ? raw.drawRule : "none";
  const raise =
    raw.raise && typeof raw.raise === "object" && text(raw.raise.text)
      ? {
          by: isRole(raw.raise.by) ? raw.raise.by : "D",
          text: text(raw.raise.text, 300),
          at: num(raw.raise.at, Date.now()),
        }
      : null;
  return {
    id: text(raw.id, 80) || makeId("bet"),
    createdAt: num(raw.createdAt, Date.now()),
    createdBy: isRole(raw.createdBy) ? raw.createdBy : "D",
    title,
    sideD: text(raw.sideD, 200),
    sideM: text(raw.sideM, 200),
    winCondition: text(raw.winCondition),
    loseCondition: text(raw.loseCondition),
    drawCondition: text(raw.drawCondition),
    drawRule,
    winnerGets: text(raw.winnerGets, 300),
    loserDoes: text(raw.loserDoes, 300),
    loserPoolIds: sanitizeIdList(raw.loserPoolIds),
    evidence: text(raw.evidence, 300),
    deadline: num(raw.deadline, 0),
    raise,
    linkedFrom: raw.linkedFrom ? text(raw.linkedFrom, 80) : null,
    rematchId: raw.rematchId ? text(raw.rematchId, 80) : null,
    result: sanitizeResult(raw.result),
  };
}

export function sanitizeTemplate(raw) {
  if (!raw || typeof raw !== "object") return null;
  const base = sanitizeBet({ ...raw, title: raw.title || raw.name });
  if (!base) return null;
  return {
    id: text(raw.id, 80) || makeId("tpl"),
    name: text(raw.name, 80) || base.title,
    title: base.title,
    sideD: base.sideD,
    sideM: base.sideM,
    winCondition: base.winCondition,
    loseCondition: base.loseCondition,
    drawCondition: base.drawCondition,
    drawRule: base.drawRule,
    winnerGets: base.winnerGets,
    loserDoes: base.loserDoes,
    loserPoolIds: base.loserPoolIds,
    evidence: base.evidence,
    deadlineHours: Math.min(24 * 365, Math.max(1, Math.round(num(raw.deadlineHours, 24)))),
  };
}

export function sanitizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const resetAt = src.resetAt && typeof src.resetAt === "object" ? src.resetAt : {};
  return {
    lossThreshold: Math.min(99, Math.max(0, Math.round(num(src.lossThreshold, DEFAULT_SETTINGS.lossThreshold)))),
    bigPunishment: text(src.bigPunishment, 400),
    resetAt: { D: num(resetAt.D, 0), mitive: num(resetAt.mitive, 0) },
  };
}

export function sanitizeBetData(raw) {
  if (!raw || typeof raw !== "object") return emptyBetData();
  return {
    version: 1,
    bets: (Array.isArray(raw.bets) ? raw.bets : []).map(sanitizeBet).filter(Boolean),
    templates: (Array.isArray(raw.templates) ? raw.templates : []).map(sanitizeTemplate).filter(Boolean),
    settings: sanitizeSettings(raw.settings),
  };
}

/* ---------- creating bets ---------- */

export function createBet(fields, { role = "D", now = Date.now(), id } = {}) {
  const bet = sanitizeBet({
    ...fields,
    id: id || makeId("bet"),
    createdAt: now,
    createdBy: isRole(role) ? role : "D",
    raise: null,
    rematchId: null,
    result: null,
  });
  if (!bet) throw new Error("請填寫主題。");
  if (!(bet.deadline > 0)) throw new Error("請設定期限。");
  return bet;
}

/* ---------- status / ordering ---------- */

export function betStatus(bet, now = Date.now()) {
  if (bet.result) return "settled";
  if (bet.deadline > 0 && now > bet.deadline) return "expired";
  return "active";
}

const STATUS_ORDER = { active: 0, expired: 1, settled: 2 };

export function sortBets(bets, now = Date.now()) {
  return [...bets].sort((a, b) => {
    const sa = betStatus(a, now);
    const sb = betStatus(b, now);
    if (sa !== sb) return STATUS_ORDER[sa] - STATUS_ORDER[sb];
    if (sa === "settled") return b.result.settledAt - a.result.settledAt;
    return a.deadline - b.deadline;
  });
}

export function countPending(bets, now = Date.now()) {
  return bets.filter((bet) => betStatus(bet, now) === "expired").length;
}

/* ---------- settling (only D) ---------- */

export function canSettle(role) {
  return role === "D";
}

export function loserOf(result) {
  if (!result || !result.winner) return null;
  return otherRole(result.winner);
}

/** Odd roll -> D, even roll -> mitive. */
export function winnerFromRoll(roll) {
  return Number(roll) % 2 === 1 ? "D" : "mitive";
}

/**
 * Settle a bet. `outcome` is "D" (D wins), "mitive" (mitive wins) or "draw".
 * A draw with rule "random" needs a die `roll` (1-6) and then names a winner.
 */
export function settleBet(bet, outcome, { role, now = Date.now(), roll = null, loserTask = "" } = {}) {
  if (!canSettle(role)) throw new Error("只有 D 可以判定結果。");
  if (bet.result) throw new Error("這個賭約已經結算了。");
  if (outcome !== "D" && outcome !== "mitive" && outcome !== "draw") throw new Error("判定結果不正確。");
  let winner = outcome === "draw" ? null : outcome;
  let tiebreakRoll = null;
  if (outcome === "draw" && bet.drawRule === "random") {
    const value = Number(roll);
    if (!Number.isFinite(value) || value < 1 || value > 6) throw new Error("需要先擲骰決定。");
    tiebreakRoll = Math.round(value);
    winner = winnerFromRoll(tiebreakRoll);
  }
  return {
    ...bet,
    result: {
      outcome,
      winner,
      settledAt: now,
      settledBy: "D",
      tiebreakRoll,
      loserTask: text(loserTask),
    },
  };
}

/** Does this settled bet need a punishment drawn from the pools? */
export function needsLoserDraw(bet, outcome) {
  if (!bet.loserPoolIds.length) return false;
  if (outcome === "draw") return bet.drawRule === "both" || bet.drawRule === "random";
  return true;
}

/** Who has to carry out the stake, as a plain description. */
export function describeResult(result) {
  if (!result) return "";
  if (result.outcome === "draw") {
    if (result.winner) return `平手，擲出 ${result.tiebreakRoll} 點，${result.winner} 贏`;
    return "平手";
  }
  return `${result.winner} 贏`;
}

/* ---------- 加注 (one raise) ---------- */

export function canRaise(bet) {
  return !bet.result && !bet.raise;
}

export function addRaise(bet, raiseText, { role, now = Date.now() } = {}) {
  if (bet.result) throw new Error("已結算的賭約不能加注。");
  if (bet.raise) throw new Error("每個賭約只能加注一次。");
  if (!isRole(role)) throw new Error("身份不正確。");
  const value = text(raiseText, 300);
  if (!value) throw new Error("請寫下要加的賭注。");
  return { ...bet, raise: { by: role, text: value, at: now } };
}

/* ---------- 雙倍或免除 (rematch) ---------- */

export function canRematch(bet) {
  return Boolean(bet.result && bet.result.winner && !bet.rematchId);
}

/** Fields for a linked "double or nothing" bet; the caller creates it and links it back. */
export function rematchFields(bet) {
  const loser = loserOf(bet.result);
  const original = bet.loserDoes || "原本的賭注";
  return {
    title: `雙倍或免除｜${bet.title}`,
    sideD: bet.sideD,
    sideM: bet.sideM,
    winCondition: bet.winCondition,
    loseCondition: bet.loseCondition,
    drawCondition: bet.drawCondition,
    drawRule: bet.drawRule,
    winnerGets: loser ? `${loser} 贏了：上一場的賭注全部免除` : "上一場的賭注免除",
    loserDoes: `${original}（雙倍）`,
    loserPoolIds: bet.loserPoolIds,
    evidence: bet.evidence,
    linkedFrom: bet.id,
  };
}

export function linkRematch(bets, originalId, rematchId) {
  return bets.map((bet) => (bet.id === originalId ? { ...bet, rematchId } : bet));
}

/* ---------- 戰績 ---------- */

function emptyRoleStats() {
  return {
    win: 0,
    loss: 0,
    draw: 0,
    total: 0,
    winRate: 0,
    streak: { type: null, count: 0 },
    bestWinStreak: 0,
    lossesSinceReset: 0,
  };
}

function outcomeFor(result, role) {
  if (!result.winner) return "draw";
  return result.winner === role ? "win" : "loss";
}

export function computeStats(bets, settings = DEFAULT_SETTINGS) {
  const clean = sanitizeSettings(settings);
  const settled = bets
    .filter((bet) => bet.result)
    .sort((a, b) => a.result.settledAt - b.result.settledAt);
  const stats = { D: emptyRoleStats(), mitive: emptyRoleStats() };
  for (const role of BET_ROLES) {
    const s = stats[role];
    let run = 0;
    for (const bet of settled) {
      const kind = outcomeFor(bet.result, role);
      s[kind] += 1;
      s.total += 1;
      if (kind === "win") {
        run += 1;
        s.bestWinStreak = Math.max(s.bestWinStreak, run);
      } else {
        run = 0;
      }
      if (kind === "loss" && bet.result.settledAt > clean.resetAt[role]) s.lossesSinceReset += 1;
      if (s.streak.type === kind) s.streak.count += 1;
      else s.streak = { type: kind, count: 1 };
    }
    s.winRate = s.total ? Math.round((s.win / s.total) * 100) : 0;
  }
  const threshold = clean.lossThreshold;
  const triggered = threshold > 0 ? BET_ROLES.filter((role) => stats[role].lossesSinceReset >= threshold) : [];
  return {
    D: stats.D,
    mitive: stats.mitive,
    settledCount: settled.length,
    threshold,
    bigPunishment: clean.bigPunishment,
    triggered,
  };
}

export function resetBigPunishment(settings, role, now = Date.now()) {
  const clean = sanitizeSettings(settings);
  if (!isRole(role)) return clean;
  return { ...clean, resetAt: { ...clean.resetAt, [role]: now } };
}

/** Roles that became triggered by moving from `before` to `after` bets. */
export function newlyTriggered(beforeBets, afterBets, settings) {
  const before = computeStats(beforeBets, settings).triggered;
  const after = computeStats(afterBets, settings).triggered;
  return after.filter((role) => !before.includes(role));
}

/* ---------- templates ---------- */

export function templateFromBet(bet, { id, now = Date.now(), name } = {}) {
  const span = bet.deadline > bet.createdAt ? bet.deadline - bet.createdAt : 24 * 3600 * 1000;
  return sanitizeTemplate({
    id: id || makeId("tpl"),
    name: name || bet.title,
    title: bet.title.replace(/^雙倍或免除｜/, ""),
    sideD: bet.sideD,
    sideM: bet.sideM,
    winCondition: bet.winCondition,
    loseCondition: bet.loseCondition,
    drawCondition: bet.drawCondition,
    drawRule: bet.drawRule,
    winnerGets: bet.winnerGets,
    loserDoes: bet.loserDoes,
    loserPoolIds: bet.loserPoolIds,
    evidence: bet.evidence,
    deadlineHours: Math.max(1, Math.round(span / 3600000)),
    createdAt: now,
  });
}

export function betFromTemplate(template, { role = "D", now = Date.now(), id } = {}) {
  return createBet(
    {
      title: template.title,
      sideD: template.sideD,
      sideM: template.sideM,
      winCondition: template.winCondition,
      loseCondition: template.loseCondition,
      drawCondition: template.drawCondition,
      drawRule: template.drawRule,
      winnerGets: template.winnerGets,
      loserDoes: template.loserDoes,
      loserPoolIds: template.loserPoolIds,
      evidence: template.evidence,
      deadline: now + template.deadlineHours * 3600 * 1000,
    },
    { role, now, id }
  );
}

/* ---------- copy text ---------- */

export function formatBetCopy(bet, { formatTime, now = Date.now() } = {}) {
  const fmt = formatTime || ((ts) => new Date(ts).toISOString());
  const lines = [`【對賭】${bet.title}`, `狀態：${STATUS[betStatus(bet, now)]}`];
  if (bet.sideD) lines.push(`D 押：${bet.sideD}`);
  if (bet.sideM) lines.push(`mitive 押：${bet.sideM}`);
  if (bet.winCondition) lines.push(`贏的條件：${bet.winCondition}`);
  if (bet.loseCondition) lines.push(`輸的條件：${bet.loseCondition}`);
  if (bet.drawCondition) lines.push(`平手條件：${bet.drawCondition}（${DRAW_RULES[bet.drawRule]}）`);
  if (bet.winnerGets) lines.push(`贏家得到：${bet.winnerGets}`);
  if (bet.loserDoes) lines.push(`輸家要做：${bet.loserDoes}`);
  if (bet.raise) lines.push(`加注（${bet.raise.by}）：${bet.raise.text}`);
  if (bet.evidence) lines.push(`證據：${bet.evidence}`);
  lines.push(`期限：${fmt(bet.deadline)}`);
  if (bet.result) {
    lines.push(`結果：${describeResult(bet.result)}`);
    if (bet.result.loserTask) lines.push(`抽到的處罰：${bet.result.loserTask}`);
  }
  return lines.join("\n");
}

/* ---------- storage ---------- */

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

/**
 * Record an already-decided result (for example 骰子比大小) as a settled bet.
 * Unlike settleBet this is allowed for both roles, because the game itself
 * decided the winner; D is not "judging" after the fact.
 */
export function recordSettledBet(fields, result, { role = "D", now = Date.now(), id } = {}) {
  const outcome = result?.outcome;
  if (outcome !== "D" && outcome !== "mitive" && outcome !== "draw") {
    throw new Error("判定結果不正確。");
  }
  const createdBy = isRole(role) ? role : "D";
  const bet = sanitizeBet({
    ...fields,
    id: id || makeId("bet"),
    createdAt: now,
    createdBy,
    deadline: num(fields?.deadline, now) || now,
    raise: null,
    rematchId: null,
    result: {
      outcome,
      winner: isRole(result.winner) ? result.winner : outcome === "draw" ? null : outcome,
      settledAt: now,
      settledBy: createdBy,
      loserTask: text(result.loserTask),
    },
  });
  if (!bet) throw new Error("請填寫主題。");
  return bet;
}

export function createBetStore(storage = defaultStorage()) {
  const read = () => {
    try {
      const raw = storage.getItem(BET_STORAGE_KEY);
      return raw ? sanitizeBetData(JSON.parse(raw)) : emptyBetData();
    } catch {
      return emptyBetData();
    }
  };
  const write = (data) => {
    const clean = sanitizeBetData(data);
    storage.setItem(BET_STORAGE_KEY, JSON.stringify(clean));
    return clean;
  };
  return {
    get: read,
    save: write,
    getBet(id) {
      return read().bets.find((bet) => bet.id === id) || null;
    },
    addBet(bet) {
      const data = read();
      data.bets = [bet, ...data.bets.filter((b) => b.id !== bet.id)];
      write(data);
      return bet;
    },
    updateBet(bet) {
      const data = read();
      data.bets = data.bets.map((b) => (b.id === bet.id ? bet : b));
      write(data);
      return bet;
    },
    replaceBets(bets) {
      const data = read();
      data.bets = bets;
      return write(data);
    },
    deleteBet(id) {
      const data = read();
      data.bets = data.bets.filter((b) => b.id !== id);
      write(data);
    },
    addTemplate(template) {
      const data = read();
      data.templates = [template, ...data.templates.filter((t) => t.id !== template.id)];
      write(data);
      return template;
    },
    deleteTemplate(id) {
      const data = read();
      data.templates = data.templates.filter((t) => t.id !== id);
      write(data);
    },
    setSettings(settings) {
      const data = read();
      data.settings = sanitizeSettings(settings);
      write(data);
      return data.settings;
    },
  };
}

export const betStore = createBetStore();
