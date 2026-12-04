/**
 * 骰子比大小: classify and compare two 3-dice hands.
 * Settings live in their own localStorage key so content import never touches them.
 * DOM-free and testable.
 */

export const DUEL_STORAGE_KEY = "task-game-box-dice-duel-v1";

export function defaultDuelSettings() {
  return { mode: "liar", handRank: false, aceKill: false };
}

export function sanitizeDuelSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    // "draw" (抽出項目) was removed; any older saved value falls back to 骰鐘吹牛.
    mode: src.mode === "compare" ? "compare" : "liar",
    handRank: Boolean(src.handRank),
    aceKill: Boolean(src.aceKill),
  };
}

export function createDuelStore(storage) {
  const read = () => {
    try {
      const raw = storage.getItem(DUEL_STORAGE_KEY);
      return raw ? sanitizeDuelSettings(JSON.parse(raw)) : defaultDuelSettings();
    } catch {
      return defaultDuelSettings();
    }
  };
  const write = (patch) => {
    const next = sanitizeDuelSettings({ ...read(), ...patch });
    storage.setItem(DUEL_STORAGE_KEY, JSON.stringify(next));
    return next;
  };
  return { get: read, set: write };
}

function defaultStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // private mode may throw
  }
  if (!defaultStorage._mem) {
    const map = new Map();
    defaultStorage._mem = {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => {
        map.set(key, String(value));
      },
      removeItem: (key) => {
        map.delete(key);
      },
    };
  }
  return defaultStorage._mem;
}

export const duelStore = createDuelStore(defaultStorage());

function clampPip(value) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return 1;
  return Math.min(6, Math.max(1, n));
}

export function normalizeDice(dice) {
  const list = Array.isArray(dice) ? dice.map(clampPip) : [];
  while (list.length < 3) list.push(1);
  return list.slice(0, 3);
}

export function sortDice(dice) {
  return normalizeDice(dice).slice().sort((a, b) => a - b);
}

export function sumDice(dice) {
  return normalizeDice(dice).reduce((total, n) => total + n, 0);
}

export function formatDice(dice) {
  return normalizeDice(dice).join("-");
}

/** Classify a 3-dice hand. Rank 4=豹子, 3=順子, 2=一對, 1=散牌. */
export function classifyHand(dice) {
  const d = sortDice(dice);
  const sum = d[0] + d[1] + d[2];
  if (d[0] === d[1] && d[1] === d[2]) {
    return { type: "leopard", rank: 4, pip: d[0], kicker: 0, sum, dice: d, label: `豹子 ${d[0]}` };
  }
  if (d[1] === d[0] + 1 && d[2] === d[1] + 1) {
    return {
      type: "straight",
      rank: 3,
      pip: d[2],
      kicker: 0,
      sum,
      dice: d,
      label: `順子 ${d[0]}-${d[1]}-${d[2]}`,
    };
  }
  if (d[0] === d[1] || d[1] === d[2]) {
    const pip = d[1];
    const kicker = d[0] === d[1] ? d[2] : d[0];
    return { type: "pair", rank: 2, pip, kicker, sum, dice: d, label: `一對 ${pip}` };
  }
  return { type: "high", rank: 1, pip: 0, kicker: 0, sum, dice: d, label: `散牌 ${sum}` };
}

export function isAceLeopard(hand) {
  return Boolean(hand && hand.type === "leopard" && hand.pip === 1);
}

export function displayHandLabel(hand, { handRank = false, aceKill = false } = {}) {
  if (aceKill && isAceLeopard(hand)) return "1 豹通殺";
  if (!handRank) return `${hand.sum} 點`;
  return hand.label;
}

/**
 * Compare D's dice (`a`) with mitive's dice (`b`).
 * `handRank` off: compare total sum only (equal sum = draw).
 * `aceKill` on: 1-1-1 beats everything in both scoring modes (two aces = draw).
 */
export function compareHands(diceA, diceB, { handRank = false, aceKill = false } = {}) {
  const a = classifyHand(diceA);
  const b = classifyHand(diceB);
  const settings = { handRank: Boolean(handRank), aceKill: Boolean(aceKill) };

  const pick = (side) => {
    if (side === "a") return { winner: "D", outcome: "D" };
    if (side === "b") return { winner: "mitive", outcome: "mitive" };
    return { winner: null, outcome: "draw" };
  };

  const decide = () => {
    if (settings.aceKill) {
      const aAce = isAceLeopard(a);
      const bAce = isAceLeopard(b);
      if (aAce || bAce) {
        if (aAce && bAce) return null;
        return aAce ? "a" : "b";
      }
    }
    if (!settings.handRank) {
      if (a.sum === b.sum) return null;
      return a.sum > b.sum ? "a" : "b";
    }
    if (a.rank !== b.rank) return a.rank > b.rank ? "a" : "b";
    if (a.type === "pair") {
      if (a.pip !== b.pip) return a.pip > b.pip ? "a" : "b";
      if (a.kicker !== b.kicker) return a.kicker > b.kicker ? "a" : "b";
      return null;
    }
    if (a.type === "leopard" || a.type === "straight") {
      if (a.pip !== b.pip) return a.pip > b.pip ? "a" : "b";
      return null;
    }
    if (a.sum !== b.sum) return a.sum > b.sum ? "a" : "b";
    return null;
  };

  return {
    a,
    b,
    ...pick(decide()),
    settings,
    aLabel: displayHandLabel(a, settings),
    bLabel: displayHandLabel(b, settings),
  };
}

export function describeRules({ handRank = false, aceKill = false } = {}) {
  const rank = handRank ? "牌型優先開（豹子＞順子＞一對＞散牌）" : "只比三顆總和";
  const ace = aceKill ? "1 豹通殺開" : "1 豹通殺關";
  return `${rank}，${ace}`;
}

export function formatCompareText(result, { loserTask = "" } = {}) {
  const head =
    result.outcome === "draw" ? "比大小　平手" : `比大小　${result.winner} 贏`;
  const lines = [
    head,
    `D：${formatDice(result.a.dice)}　${result.aLabel}`,
    `mitive：${formatDice(result.b.dice)}　${result.bLabel}`,
    `規則：${describeRules(result.settings)}`,
  ];
  if (loserTask) {
    const who = result.winner === "D" ? "mitive" : result.winner === "mitive" ? "D" : "";
    lines.push(who ? `處罰（${who}）：${loserTask}` : `處罰：${loserTask}`);
  }
  return lines.join("\n");
}

/** Build a settled 對賭 record from a finished compare round. Both roles may call this. */
export function betFieldsFromCompare(result, { loserTask = "", now = Date.now() } = {}) {
  return {
    title: "骰子比大小",
    sideD: `${formatDice(result.a.dice)}　${result.aLabel}`,
    sideM: `${formatDice(result.b.dice)}　${result.bLabel}`,
    winCondition: describeRules(result.settings),
    loseCondition: "",
    drawCondition: "雙方結果相同則平手",
    drawRule: "none",
    winnerGets: "",
    loserDoes: loserTask || "",
    loserPoolIds: [],
    evidence: "同一支手機輪流擲三顆骰子，擲出後不可重擲",
    deadline: now,
  };
}
