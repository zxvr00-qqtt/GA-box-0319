import {
  store,
  weightedPick,
  weightedBag,
  shuffle,
  composeSlotResult,
  mapDiceToItem,
  drawDiceItems,
  formatPoolLabel,
  poolNamesFromSettings,
  clampGridSize,
  gridSizeFromSettings,
  sanitizeWheelMode,
} from "./store.js";
import {
  duelStore,
  compareHands,
  classifyHand,
  displayHandLabel,
  formatCompareText,
  betFieldsFromCompare,
} from "./dice-duel.js";
import { betStore, recordSettledBet, newlyTriggered } from "./bets.js";

export const GAMES = [
  {
    id: "wheel",
    name: "轉盤",
    type: 1,
    typeLabel: "第 1 類・抽出一項",
    desc: "轉動轉盤，停在哪格就做哪項",
  },
  {
    id: "cards",
    name: "抽卡",
    type: 1,
    typeLabel: "第 1 類・抽出一項",
    desc: "從洗好的牌堆翻出一張",
  },
  {
    id: "grid",
    name: "戳格子",
    type: 1,
    typeLabel: "第 1 類・抽出一項",
    desc: "點開格子揭曉任務，開過的會留下",
  },
  {
    id: "kuji",
    name: "一番賞",
    type: 1,
    typeLabel: "第 1 類・抽出一項",
    desc: "A～L 賞一整套籤，抽過不放回，抽完送最後賞",
  },
  {
    id: "dice",
    name: "骰子",
    type: 2,
    typeLabel: "第 2 類・擲點組合",
    desc: "一次可擲 1 到 6 顆抽出項目，或兩人比大小",
  },
  {
    id: "slots",
    name: "老虎機",
    type: 2,
    typeLabel: "第 2 類・擲點組合",
    desc: "三欄分別抽出動作、次數與附加條件",
  },
  {
    id: "board",
    name: "大富翁",
    type: 2,
    typeLabel: "第 2 類・擲點組合",
    desc: "擲骰前進，停在哪一格就做那一格",
  },
];

export function haptic(pattern = 12) {
  try {
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore
  }
}

export function iconSvg(id) {
  const icons = {
    wheel:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M3.5 12h17M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
    cards:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="7" y="4" width="11" height="15" rx="2"/><path d="M6 7c-1.4.4-2 1.4-2 3v8a2 2 0 0 0 2 2h8"/></svg>',
    grid:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/></svg>',
    kuji:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8.5a1.8 1.8 0 0 0 0 3.6V16a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 16v-3.9a1.8 1.8 0 0 0 0-3.6V6.5A1.5 1.5 0 0 0 18.5 5h-13A1.5 1.5 0 0 0 4 6.5v2Z"/><path d="m12 8.2.9 1.9 2.1.3-1.5 1.5.4 2.1-1.9-1-1.9 1 .4-2.1L9 10.4l2.1-.3.9-1.9Z"/></svg>',
    dice:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/></svg>',
    slots:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M9 4v16M15 4v16M3.5 9h17M3.5 15h17"/></svg>',
    board:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 8h17M3.5 16h17M8 3.5v17M16 3.5v17"/></svg>',
    pools:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 7h12M6 12h12M6 17h8"/></svg>',
    history:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/></svg>',
    data:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v10M8 9l4-4 4 4M6 16v3h12v-3"/></svg>',
    bets:
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 4v16M6 8h12"/><path d="M6 8 3.5 14a2.5 2.5 0 0 0 5 0L6 8ZM18 8l-2.5 6a2.5 2.5 0 0 0 5 0L18 8Z"/><path d="M8.5 20h7"/></svg>',
    owner:
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="3.2"/><path d="M6.5 19.5c.6-3.2 2.6-5 5.5-5s4.9 1.8 5.5 5"/></svg>',
  };
  return icons[id] || icons.kuji;
}

function itemsForGame(gameId) {
  const settings = store.getGameSettings(gameId);
  return store.getItemsFromPools(settings.poolIds || []);
}

function currentPoolNames(gameId) {
  return poolNamesFromSettings(gameId, store.getGameSettings(gameId), store.getPools());
}

function currentPoolLabel(gameId) {
  return formatPoolLabel(currentPoolNames(gameId));
}

function delay(ms) {
  const fast = typeof window !== "undefined" && window.__GAME_HUB_TEST_FAST;
  return fast ? Math.min(Number(ms) || 0, 60) : ms;
}

export function canConfigureGame(role) {
  return role === "D";
}

export function shouldShowPoolPicker(role, options = {}) {
  if (options.resumePlay) return false;
  return canConfigureGame(role);
}

function actionsHtml(inner, ui) {
  const change = canConfigureGame(ui?.getRole?.())
    ? `<button type="button" class="btn btn-block" data-act="change-pools">換題庫</button>`
    : "";
  return `<div class="game-actions">${inner}${change}</div>`;
}

function bindChangePools(root, ui) {
  root.querySelector("[data-act=change-pools]")?.addEventListener("click", () => ui.changePools?.());
}

function emptyHint(root, message, ui) {
  if (!canConfigureGame(ui?.getRole?.())) {
    root.innerHTML = `<div class="empty">目前沒有可抽的題目。請等 D 選好題庫並到「主人模式」發布後，再按「更新題庫」。</div>`;
    return;
  }
  root.innerHTML = `<div class="empty">${escapeHtml(message)}</div>
    ${actionsHtml(`<button type="button" class="btn btn-primary btn-block" data-act="settings">前往設定題庫</button>`, ui)}`;
  root.querySelector("[data-act=settings]")?.addEventListener("click", () => ui.openSettings());
  bindChangePools(root, ui);
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resultBlock(text, poolLabel) {
  return `<article class="result-card">
    <div class="label">本次結果</div>
    <div class="text">${escapeHtml(text)}</div>
    ${poolLabel ? `<div class="result-pools" data-pool-label>${escapeHtml(poolLabel)}</div>` : ""}
  </article>
  <div class="result-actions" style="margin-bottom:16px">
    <button type="button" class="btn btn-block" data-copy-result>複製結果</button>
  </div>`;
}

function paintResult(el, entry, ui) {
  if (!el) return;
  el.innerHTML = resultBlock(entry.text, entry.poolLabel || formatPoolLabel(entry.poolNames));
  el.querySelector("[data-copy-result]")?.addEventListener("click", () => {
    ui.copyResult?.(entry);
  });
}

function record(ui, game, text) {
  const poolNames = currentPoolNames(game.id);
  const entry = store.addHistory({
    gameId: game.id,
    gameName: game.name,
    text,
    poolNames,
    poolLabel: formatPoolLabel(poolNames),
  });
  ui.onResult?.(entry);
  return entry;
}

const mounts = {
  wheel: mountWheel,
  cards: mountCards,
  grid: mountGrid,
  dice: mountDice,
  slots: mountSlots,
  board: mountBoard,
};

export function mountGame(gameId, root, ui, options = {}) {
  const game = GAMES.find((g) => g.id === gameId);
  if (!game) {
    root.innerHTML = `<div class="empty">找不到這個遊戲</div>`;
    return;
  }

  const showPicker = () => {
    root.innerHTML = "";
    const screen = document.createElement("div");
    screen.className = `game-screen pool-picker game-id-${gameId}`;
    root.appendChild(screen);
    mountPoolPicker(screen, game, ui, showPlay);
  };

  const showPlay = () => {
    root.innerHTML = "";
    const screen = document.createElement("div");
    screen.className = `game-screen game-id-${gameId} is-playing`;
    root.appendChild(screen);
    mounts[gameId](screen, { ...ui, changePools: showPicker }, game);
  };

  if (shouldShowPoolPicker(ui?.getRole?.(), options)) showPicker();
  else showPlay();
}

function countItems(poolIds) {
  return store.getItemsFromPools(poolIds || []).length;
}

function readPickerSelection(root, gameId) {
  if (gameId === "slots") {
    const settings = store.getGameSettings(gameId);
    return {
      reels: [0, 1, 2].map((i) => ({
        label: settings.reels[i]?.label || `第 ${i + 1} 欄`,
        poolIds: [...root.querySelectorAll(`input[name=reel-${i}]:checked`)].map((el) => el.value),
      })),
    };
  }
  return {
    poolIds: [...root.querySelectorAll('input[name="poolIds"]:checked')].map((el) => el.value),
  };
}

function pickerIsValid(gameId, selection) {
  if (gameId === "slots") {
    return (selection.reels || []).every((reel) => countItems(reel.poolIds) > 0);
  }
  return countItems(selection.poolIds) > 0;
}

function pickerSummary(gameId, selection) {
  if (gameId === "slots") {
    const parts = (selection.reels || []).map((reel) => {
      const names = store
        .getPools()
        .filter((p) => (reel.poolIds || []).includes(p.id))
        .map((p) => p.name);
      const n = countItems(reel.poolIds);
      return `${reel.label || "欄"}：${names.length ? names.join("、") : "尚未選擇"}（${n} 則）`;
    });
    return parts.join(" ／ ");
  }
  const names = store.getPools().filter((p) => (selection.poolIds || []).includes(p.id)).map((p) => p.name);
  const n = countItems(selection.poolIds);
  if (!names.length) return "請至少選擇一個有項目的題庫";
  return `已選 ${names.join("、")}，共 ${n} 則項目`;
}

function poolCheckList(selected, name) {
  const pools = store.getPools();
  if (!pools.length) return `<div class="empty">還沒有題庫，請先到「題庫管理」新增。</div>`;
  return pools
    .map(
      (p) => `<label class="check">
        <input type="checkbox" name="${name}" value="${escapeHtml(p.id)}" ${
          selected.includes(p.id) ? "checked" : ""
        } />
        <span class="grow">${escapeHtml(p.name)}</span>
        <span class="pool-count">${p.items.length} 則</span>
      </label>`
    )
    .join("");
}

function mountPoolPicker(root, game, ui, onStart) {
  const settings = store.getGameSettings(game.id);
  const slots = game.id === "slots";
  const body = slots
    ? settings.reels
        .map(
          (reel, i) => `<div class="field">
        <div class="field-label">${escapeHtml(reel.label || `第 ${i + 1} 欄`)}（可複選合併）</div>
        <div class="check-list">${poolCheckList(reel.poolIds || [], `reel-${i}`)}</div>
      </div>`
        )
        .join("")
    : `<div class="check-list">${poolCheckList(settings.poolIds || [], "poolIds")}</div>`;

  const hint = slots
    ? "為三個轉輪各選題庫，每一欄都要有項目才能開始。可複選合併。"
    : "可一次勾選多個題庫，項目會混合在一起抽。";

  root.innerHTML = `
    <h2 class="picker-title">選擇題庫</h2>
    <p class="hint">${hint}</p>
    <p class="faint">選好後要讓 mitive 用這組題庫，請到「主人模式」發布，對方再按「更新題庫」。</p>
    ${body}
    <p class="faint" data-summary></p>
    <div class="stack" style="margin-top:16px">
      <button type="button" class="btn btn-primary btn-block" data-act="start">開始遊戲</button>
    </div>`;

  const startBtn = root.querySelector("[data-act=start]");
  const summary = root.querySelector("[data-summary]");

  const refresh = () => {
    const selection = readPickerSelection(root, game.id);
    const valid = pickerIsValid(game.id, selection);
    startBtn.disabled = !valid;
    summary.textContent = pickerSummary(game.id, selection);
  };

  root.querySelectorAll('input[type=checkbox]').forEach((input) => {
    input.addEventListener("change", refresh);
  });
  startBtn.addEventListener("click", () => {
    const selection = readPickerSelection(root, game.id);
    if (!pickerIsValid(game.id, selection)) return;
    const prevWheel = game.id === "wheel" ? store.getGameSettings(game.id) : null;
    store.setGameSettings(game.id, selection);
    if (game.id === "grid") store.setGridState(null);
    if (game.id === "board") store.setBoardState(null);
    if (game.id === "wheel" && wheelSettingsChanged(prevWheel, store.getGameSettings(game.id))) {
      store.clearWheelState();
    }
    haptic(10);
    onStart();
  });
  refresh();
}

/* ---------------- Wheel ---------------- */
const WHEEL_COLORS = [
  "#ff5fa8",
  "#c084fc",
  "#818cf8",
  "#fb7185",
  "#f9a8d4",
  "#a78bfa",
  "#67e8f9",
  "#fbbf24",
  "#34d399",
  "#f472b6",
];

export const WHEEL_MODE_LABELS = Object.freeze({
  stay: "一般",
  remove: "轉完拿掉",
});

export function wheelItemSignature(settings, items) {
  const mode = sanitizeWheelMode(settings?.mode);
  const ids = (items || []).map((item) => item.id).join(",");
  return `${mode}|${(settings?.poolIds || []).join(",")}|${ids}`;
}

export function syncWheelState(settings, items, state) {
  const signature = wheelItemSignature(settings, items);
  const list = items || [];
  const allIds = list.map((item) => item.id);
  if (!state || state.signature !== signature) {
    return { signature, removedIds: [], orderIds: [...allIds] };
  }
  const valid = new Set(allIds);
  const stay = sanitizeWheelMode(settings?.mode) === "stay";
  const removedIds = stay ? [] : (state.removedIds || []).filter((id) => valid.has(id));
  const remaining = allIds.filter((id) => !removedIds.includes(id));
  const remainingSet = new Set(remaining);
  const orderIds = (state.orderIds || []).filter((id) => remainingSet.has(id));
  for (const id of remaining) {
    if (!orderIds.includes(id)) orderIds.push(id);
  }
  return { signature, removedIds, orderIds };
}

export function wheelSettingsChanged(prev, next) {
  const a = prev || {};
  const b = next || {};
  if (sanitizeWheelMode(a.mode) !== sanitizeWheelMode(b.mode)) return true;
  return (a.poolIds || []).join(",") !== (b.poolIds || []).join(",");
}

export function remainingWheelItems(items, state) {
  const removed = new Set(state?.removedIds || []);
  return (items || []).filter((item) => !removed.has(item.id));
}

export function orderedWheelItems(items, state) {
  const remaining = remainingWheelItems(items, state);
  const index = new Map((state?.orderIds || []).map((id, i) => [id, i]));
  return remaining
    .map((item, orig) => ({ item, orig, pos: index.has(item.id) ? index.get(item.id) : Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => (a.pos - b.pos) || (a.orig - b.orig))
    .map((row) => row.item);
}

export function shuffleWheelOrder(state, items, random = Math.random) {
  const remaining = orderedWheelItems(items, state);
  const orderIds = remaining.map((item) => item.id);
  if (orderIds.length < 2) {
    return { signature: state?.signature || "", removedIds: [...(state?.removedIds || [])], orderIds, changed: false };
  }
  const shuffledIds = shuffle(orderIds, random);
  return {
    signature: state?.signature || "",
    removedIds: [...(state?.removedIds || [])],
    orderIds: shuffledIds,
    changed: shuffledIds.join(",") !== orderIds.join(","),
  };
}

export function markWheelRemoved(state, itemId, settings, items) {
  const current = syncWheelState(settings, items, state);
  if (itemId && !current.removedIds.includes(itemId)) {
    current.removedIds = [...current.removedIds, itemId];
  }
  current.orderIds = (current.orderIds || []).filter((id) => id !== itemId);
  return current;
}

export function prizeResultHtml(text) {
  const lastText = text || "";
  return `
    <article class="poke-result${lastText ? "" : " is-empty"}">
      <span class="label">開獎</span>
      <span class="text">${lastText ? escapeHtml(lastText) : ""}</span>
    </article>
    <div class="poke-actions">
      <button type="button" class="btn poke-copy" data-act="copy" ${lastText ? "" : "disabled"}>COPY</button>
      <button type="button" class="btn poke-shuffle" data-act="shuffle">洗牌</button>
    </div>`;
}

function bindPrizeCopy(root, ui) {
  root.querySelector("[data-act=copy]")?.addEventListener("click", () => {
    const text = (root.querySelector(".poke-result .text")?.textContent || "").trim();
    if (!text) return;
    if (ui.copyText) ui.copyText(text, "已複製");
    else ui.copyResult?.({ text });
  });
}

function mountWheel(root, ui, game) {
  const roleOf = () => ui.getRole?.() || null;
  const canSetup = () => canConfigureGame(roleOf());
  let lastEntry = null;
  let angle = 0;
  let busy = false;

  const settingsOf = () => store.getGameSettings(game.id);
  const allItems = () => itemsForGame(game.id);
  const modeOf = () => sanitizeWheelMode(settingsOf().mode);

  const loadState = () => {
    const settings = settingsOf();
    const items = allItems();
    const next = syncWheelState(settings, items, store.getWheelState());
    store.setWheelState(next);
    return next;
  };

  const paint = (opts = {}) => {
    const settings = settingsOf();
    const items = allItems();
    const mode = modeOf();
    if (!items.length) {
      emptyHint(root, "這個轉盤還沒有題目。請在設定裡勾選題庫，或先到「題庫管理」加入項目。", ui);
      return;
    }
    const state = loadState();
    const remaining = orderedWheelItems(items, state);
    const finished = mode === "remove" && remaining.length === 0;
    const modeBar = canSetup()
      ? `<div class="seg wheel-mode-seg" data-seg="wheelMode">
          <button type="button" data-v="stay" class="${mode === "stay" ? "on" : ""}">一般</button>
          <button type="button" data-v="remove" class="${mode === "remove" ? "on" : ""}">轉完拿掉</button>
        </div>`
      : `<p class="faint wheel-mode-label">目前模式：${WHEEL_MODE_LABELS[mode]}</p>`;
    const hint =
      mode === "remove"
        ? finished
          ? `<p class="hint">轉盤上的項目都轉過了。</p>`
          : `<p class="hint">還剩 ${remaining.length} / ${items.length} 項，轉到的項目會從轉盤上拿掉。</p>`
        : "";
    const wheel =
      finished
        ? `<div class="empty">已經轉完這一輪。${canSetup() ? "" : "請等 D 重置轉盤。"}</div>`
        : `<div class="wheel-wrap">
        <div class="wheel-pointer" aria-hidden="true"></div>
        <canvas class="wheel-canvas" width="640" height="640" aria-label="轉盤"></canvas>
        <div class="wheel-hub" aria-hidden="true"></div>
      </div>`;
    const spinLabel = lastEntry ? "再轉一次" : "旋轉轉盤";
    const spinBtn =
      finished || !remaining.length
        ? ""
        : `<button type="button" class="btn btn-primary btn-block" data-act="spin">${spinLabel}</button>`;
    const resetBtn =
      canSetup() && mode === "remove"
        ? `<button type="button" class="btn btn-ghost btn-block" data-act="reset">重置</button>`
        : "";

    root.innerHTML = `
      ${modeBar}
      ${hint}
      ${wheel}
      ${prizeResultHtml(lastEntry?.text || "")}
      ${actionsHtml(`${spinBtn}${resetBtn}`, ui)}`;

    bindPrizeCopy(root, ui);
    bindChangePools(root, ui);

    const canvas = root.querySelector("canvas");
    if (canvas && remaining.length) drawWheel(canvas, remaining, 0);

    root.querySelectorAll("[data-seg=wheelMode] button").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!canSetup() || busy) return;
        const next = sanitizeWheelMode(btn.dataset.v);
        if (next === mode) return;
        const apply = () => {
          store.setGameSettings(game.id, { mode: next });
          store.clearWheelState();
          lastEntry = null;
          angle = 0;
          haptic(8);
          paint();
        };
        if (mode === "remove" && state.removedIds.length) {
          ui.confirm({
            title: next === "stay" ? "改回一般模式？" : "重設轉盤模式？",
            body: "已拿掉的項目會全部放回轉盤。",
            ok: "切換",
            onOk: apply,
          });
        } else apply();
      });
    });

    root.querySelector("[data-act=reset]")?.addEventListener("click", () => {
      if (!canSetup() || busy) return;
      ui.confirm({
        title: "重置轉盤？",
        body: "會把已拿掉的項目全部放回轉盤，從頭再轉。這不是洗牌。",
        ok: "重置",
        danger: true,
        onOk: () => {
          store.clearWheelState();
          lastEntry = null;
          angle = 0;
          haptic(12);
          paint();
        },
      });
    });

    root.querySelector("[data-act=shuffle]")?.addEventListener("click", () => {
      if (busy) return;
      if (remaining.length < 2) {
        ui.toast?.("剩下不到兩項，不用洗牌");
        return;
      }
      const next = shuffleWheelOrder(state, items);
      store.setWheelState(next);
      angle = 0;
      haptic(10);
      ui.toast?.("已把剩下的項目重新排在轉盤上");
      paint();
    });

    const btn = root.querySelector("[data-act=spin]");
    btn?.addEventListener("click", () => {
      if (busy || !remaining.length) return;
      const picked = weightedPick(remaining);
      if (!picked) return;
      busy = true;
      btn.disabled = true;
      haptic(15);
      const index = remaining.indexOf(picked);
      const segs = segmentAngles(remaining);
      const mid = segs[index].mid;
      const current = ((angle % 360) + 360) % 360;
      const wanted = ((-90 - mid) % 360 + 360) % 360;
      let delta = wanted - current;
      if (delta < 0) delta += 360;
      angle += 360 * 6 + delta + (Math.random() * 6 - 3);
      const spinMs = delay(4300);
      if (canvas) {
        canvas.style.transition = `transform ${spinMs / 1000}s cubic-bezier(0.12, 0.7, 0.08, 1)`;
        canvas.style.transform = `rotate(${angle}deg)`;
      }
      window.setTimeout(() => {
        haptic([18, 40, 28]);
        lastEntry = record(ui, game, picked.text);
        if (mode === "remove") {
          store.setWheelState(markWheelRemoved(store.getWheelState(), picked.id, settings, items));
          angle = 0;
          busy = false;
          paint();
          return;
        }
        const article = root.querySelector(".poke-result");
        const textEl = root.querySelector(".poke-result .text");
        const copyBtn = root.querySelector("[data-act=copy]");
        if (article) article.classList.remove("is-empty");
        if (textEl) textEl.textContent = lastEntry.text;
        if (copyBtn) copyBtn.disabled = false;
        btn.disabled = false;
        btn.textContent = "再轉一次";
        busy = false;
      }, spinMs);
    });
  };

  paint();
}

function segmentAngles(items) {
  const total = items.reduce((s, i) => s + (Number(i.weight) > 0 ? Number(i.weight) : 1), 0);
  let cursor = -90;
  return items.map((item) => {
    const span = ((Number(item.weight) > 0 ? Number(item.weight) : 1) / total) * 360;
    const start = cursor;
    const end = cursor + span;
    cursor = end;
    return { start, end, mid: (start + end) / 2, item };
  });
}

export function drawWheel(canvas, items, rotation = 0) {
  const ctx = canvas.getContext("2d");
  const size = canvas.width;
  const r = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(r, r);
  ctx.rotate((rotation * Math.PI) / 180);
  const segs = segmentAngles(items);
  segs.forEach((seg, i) => {
    const a0 = (seg.start * Math.PI) / 180;
    const a1 = (seg.end * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r - 6, a0, a1);
    ctx.closePath();
    ctx.fillStyle = WHEEL_COLORS[i % WHEEL_COLORS.length];
    ctx.fill();
    ctx.strokeStyle = "rgba(16,10,22,0.35)";
    ctx.lineWidth = 2;
    ctx.stroke();

    const mid = (a0 + a1) / 2;
    const span = seg.end - seg.start;
    ctx.save();
    ctx.rotate(mid);
    const flip = Math.cos(mid) < 0;
    if (flip) ctx.rotate(Math.PI);
    ctx.fillStyle = "#1a0b16";
    ctx.font = `700 ${span < 14 ? 18 : span < 22 ? 22 : 26}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = flip ? "left" : "right";
    ctx.textBaseline = "middle";
    const label = truncate(seg.item.text, span < 16 ? 6 : 10);
    ctx.fillText(label, flip ? -(r - 28) : r - 28, 0);
    ctx.restore();
  });
  ctx.restore();
}

function truncate(text, max) {
  const s = String(text);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/* ---------------- Cards ---------------- */
function mountCards(root, ui, game) {
  let deck = [];
  let current = null;
  let flipped = false;

  const deal = () => {
    const items = itemsForGame(game.id);
    if (!items.length) {
      emptyHint(root, "牌堆是空的。請在設定裡勾選題庫，或先到「題庫管理」加入項目。", ui);
      return false;
    }
    deck = shuffle(weightedBag(items));
    current = null;
    flipped = false;
    return true;
  };

  const drawNext = () => {
    if (!deck.length) deal();
    current = deck.shift() || null;
    flipped = false;
  };

  const paint = () => {
    if (!itemsForGame(game.id).length) {
      deal();
      return;
    }
    const front = current ? current.text : "牌堆已抽完，請重新洗牌";
    root.innerHTML = `
      <p class="deck-meta">剩餘 ${deck.length} 張${current && !flipped ? "（含這張未翻開）" : ""}</p>
      <div class="deck-area">
        ${deck.length || (current && !flipped) ? `<div class="deck-shadow s1"></div><div class="deck-shadow s2"></div>` : ""}
        <div class="draw-card${flipped ? " flipped" : ""}" role="button" tabindex="0" aria-label="點擊翻牌">
          <div class="face face-back">✦</div>
          <div class="face face-front">${escapeHtml(front)}</div>
        </div>
      </div>
      <div data-result></div>
      ${actionsHtml(
        flipped || !current
          ? `<button type="button" class="btn btn-primary btn-block" data-act="next">${
              deck.length ? "再抽一張" : "重新洗牌並抽"
            }</button>`
          : `<button type="button" class="btn btn-primary btn-block" data-act="flip">翻開這張卡</button>`
      , ui)}`;
    const card = root.querySelector(".draw-card");
    const flip = () => {
      if (flipped || !current) return;
      flipped = true;
      haptic(18);
      card.classList.add("flipped");
      lastEntry = record(ui, game, current.text);
      window.setTimeout(paint, delay(650));
    };
    card?.addEventListener("click", flip);
    card?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        flip();
      }
    });
    root.querySelector("[data-act=flip]")?.addEventListener("click", flip);
    root.querySelector("[data-act=next]")?.addEventListener("click", () => {
      if (!deck.length) deal();
      drawNext();
      lastEntry = null;
      haptic(10);
      paint();
    });
    if (flipped && lastEntry) paintResult(root.querySelector("[data-result]"), lastEntry, ui);
    bindChangePools(root, ui);
  };

  let lastEntry = null;
  if (!deal()) return;
  drawNext();
  paint();
}

/* ---------------- Grid ---------------- */
export function gridSizeOf(settings) {
  return gridSizeFromSettings(settings, 4);
}

function gridSignature(settings, items) {
  const size = gridSizeOf(settings);
  const ids = items.map((i) => i.id).join(",");
  return `${size}x${size}|${(settings.poolIds || []).join(",")}|${ids}`;
}

export function buildGridState(settings, items, random = Math.random) {
  const size = gridSizeOf(settings);
  const total = size * size;
  const bag = shuffle(weightedBag(items), random);
  const cells = [];
  for (let i = 0; i < total; i += 1) {
    const item = bag[i % Math.max(bag.length, 1)] || { text: "", poolName: "" };
    cells.push({ text: item.text || "", poolName: item.poolName || "", opened: false });
  }
  return {
    signature: gridSignature(settings, items),
    size,
    rows: size,
    cols: size,
    cells,
  };
}

/** Reassign remaining prizes among unopened cells. Opened cells stay put. */
export function shuffleRemainingCells(cells, random = Math.random) {
  const list = Array.isArray(cells) ? cells.map((cell) => ({ ...cell })) : [];
  const closed = [];
  for (let i = 0; i < list.length; i += 1) {
    if (!list[i].opened) closed.push(i);
  }
  const prizes = shuffle(
    closed.map((i) => ({ text: list[i].text, poolName: list[i].poolName })),
    random
  );
  closed.forEach((index, i) => {
    list[index] = {
      ...list[index],
      text: prizes[i].text,
      poolName: prizes[i].poolName,
      opened: false,
    };
  });
  return list;
}

function mountGrid(root, ui, game) {
  const roleOf = () => ui.getRole?.() || null;
  const canSetup = () => canConfigureGame(roleOf());
  const items = () => itemsForGame(game.id);
  const settingsOf = () => store.getGameSettings(game.id);

  if (!items().length) {
    emptyHint(root, "格子還沒有內容。請在設定裡勾選題庫，或先到「題庫管理」加入項目。", ui);
    return;
  }

  let state = store.getGridState();
  if (
    !state ||
    state.signature !== gridSignature(settingsOf(), items()) ||
    !Array.isArray(state.cells) ||
    state.cells.length !== gridSizeOf(settingsOf()) ** 2
  ) {
    state = buildGridState(settingsOf(), items());
    store.setGridState(state);
  }

  const applyState = (next) => {
    state = next;
    store.setGridState(state);
  };

  const refill = () => {
    applyState(buildGridState(settingsOf(), items()));
    lastEntry = null;
  };

  const paint = (justIndex = -1) => {
    const size = state.size || gridSizeOf(settingsOf());
    const opened = state.cells.filter((cell) => cell.opened).length;
    const lastText = lastEntry?.text || "";
    const sizeBar = canSetup()
      ? `<div class="seg poke-size" data-seg="gridSize">
          ${[2, 3, 4, 5, 6, 7, 8, 9]
            .map((n) => `<button type="button" data-v="${n}" class="${size === n ? "on" : ""}">${n}</button>`)
            .join("")}
        </div>`
      : "";
    const resetBtn = canSetup()
      ? `<button type="button" class="btn btn-ghost btn-block" data-act="reset">重置</button>`
      : "";

    root.innerHTML = `
      ${sizeBar}
      <div class="poke-grid" style="grid-template-columns:repeat(${size},minmax(0,1fr))" data-size="${size}"></div>
      ${prizeResultHtml(lastText)}
      ${resetBtn}`;

    const grid = root.querySelector(".poke-grid");
    state.cells.forEach((cell, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `poke-cell${cell.opened ? " opened" : ""}${index === justIndex ? " just-opened" : ""}`;
      btn.setAttribute("aria-label", cell.opened ? cell.text : "未開啟的格子");
      btn.innerHTML = cell.opened
        ? `<span class="reveal">${escapeHtml(cell.text)}</span>`
        : `<span class="cover"></span>`;
      if (!cell.opened) {
        btn.addEventListener("click", () => {
          cell.opened = true;
          store.setGridState(state);
          haptic([10, 30, 16]);
          lastEntry = record(ui, game, cell.text);
          paint(index);
        });
      }
      grid.appendChild(btn);
    });

    root.querySelectorAll("[data-seg=gridSize] button").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!canSetup()) return;
        const next = clampGridSize(btn.dataset.v, size);
        if (next === size) return;
        const change = () => {
          store.setGameSettings(game.id, { size: next });
          refill();
          haptic(10);
          paint();
        };
        if (opened) {
          ui.confirm({
            title: `改成 ${next}×${next}？`,
            body: "會重新從題庫配獎，並把所有格子蓋上。",
            ok: "改大小",
            onOk: change,
          });
        } else change();
      });
    });

    bindPrizeCopy(root, ui);

    root.querySelector("[data-act=shuffle]")?.addEventListener("click", () => {
      const closed = state.cells.filter((cell) => !cell.opened).length;
      if (closed < 2) {
        ui.toast?.("剩下不到兩格，不用洗牌");
        return;
      }
      applyState({ ...state, cells: shuffleRemainingCells(state.cells) });
      haptic(10);
      ui.toast?.("已把剩下的獎重新分到未開的格子");
      paint();
    });

    root.querySelector("[data-act=reset]")?.addEventListener("click", () => {
      if (!canSetup()) return;
      ui.confirm({
        title: "重置格子？",
        body: "會重新從題庫配獎，並把所有格子蓋上。已揭開的也會清掉。這不是洗牌。",
        ok: "重置",
        danger: true,
        onOk: () => {
          refill();
          haptic(12);
          paint();
        },
      });
    });
  };

  let lastEntry = null;
  paint();
}

/* ---------------- Dice ---------------- */
const DIE_FACE_ANGLES = {
  1: [0, 0],
  2: [-90, 0],
  3: [0, -90],
  4: [0, 90],
  5: [90, 0],
  6: [0, 180],
};

function dieTransform(n, spinX = 0, spinY = 0) {
  const [x, y] = DIE_FACE_ANGLES[n];
  return `rotateX(${spinX + x}deg) rotateY(${spinY + y}deg)`;
}

function dieMarkup(index) {
  const cube = `<div class="die">${[1, 2, 3, 4, 5, 6]
    .map((n) => {
      const rot =
        n === 1
          ? "rotateY(0deg)"
          : n === 6
            ? "rotateY(180deg)"
            : n === 3
              ? "rotateY(90deg)"
              : n === 4
                ? "rotateY(-90deg)"
                : n === 2
                  ? "rotateX(90deg)"
                  : "rotateX(-90deg)";
      return `<div class="die-face" data-n="${n}" style="transform:${rot} translateZ(calc(var(--die-size, 88px) / 2))">${pips(n)}</div>`;
    })
    .join("")}</div>`;
  if (index == null) return cube;
  return `<div class="die-wrap">${cube}<span class="die-label">骰 ${index + 1}</span></div>`;
}

export function formatDiceResult(picks) {
  return (picks || [])
    .map((item, i) => `骰 ${i + 1}　${item.text}`)
    .join("\n");
}

function pips(n) {
  return `<div class="pips">${Array.from({ length: 9 }, () => `<span class="pip"></span>`).join("")}</div>`;
}

function clampDiceCount(value) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return 1;
  return Math.min(6, Math.max(1, n));
}

function modeSwitchHtml(mode) {
  return `<div class="seg dice-mode-seg" data-seg="diceMode">
      <button type="button" data-v="draw" class="${mode === "draw" ? "on" : ""}">抽出項目</button>
      <button type="button" data-v="compare" class="${mode === "compare" ? "on" : ""}">比大小</button>
    </div>`;
}

function rollPips(count) {
  const bag = typeof window !== "undefined" ? window.__GAME_HUB_TEST_ROLLS : null;
  const rolls = [];
  for (let i = 0; i < count; i += 1) {
    if (Array.isArray(bag) && bag.length) {
      const next = bag.shift();
      if (Array.isArray(next)) {
        const padded = [...next];
        while (padded.length < count) padded.push(1 + Math.floor(Math.random() * 6));
        return padded.slice(0, count).map((n) => {
          const v = Number.parseInt(n, 10);
          return Number.isFinite(v) ? Math.min(6, Math.max(1, v)) : 1 + Math.floor(Math.random() * 6);
        });
      }
      const v = Number.parseInt(next, 10);
      rolls.push(Number.isFinite(v) ? Math.min(6, Math.max(1, v)) : 1 + Math.floor(Math.random() * 6));
    } else {
      rolls.push(1 + Math.floor(Math.random() * 6));
    }
  }
  return rolls;
}

function animateDice(diceEls, rolls, done) {
  const rollMs = delay(1150);
  [...diceEls].forEach((die, i) => {
    const spinX = 360 * (4 + i);
    const spinY = 360 * (3 + i);
    die.style.transition = "none";
    die.style.transform = `rotateX(${spinX - 240}deg) rotateY(${spinY + 160}deg)`;
    void die.offsetWidth;
    die.style.transition = `transform ${rollMs / 1000}s cubic-bezier(0.2, 0.6, 0.2, 1)`;
    die.style.transform = dieTransform(rolls[i], spinX, spinY);
  });
  window.setTimeout(done, rollMs + 80);
}

function mountDice(root, ui, game) {
  let lastEntry = null;
  let lastRolls = [];
  let rolling = false;
  let dRolls = null;
  let mRolls = null;
  let lastCompare = null;
  let loserTask = "";
  let recorded = false;

  const roleOf = () => ui.getRole?.() || null;
  const canEditToggles = () => roleOf() === "D" && !dRolls && !rolling;

  const resetCompare = () => {
    dRolls = null;
    mRolls = null;
    lastCompare = null;
    loserTask = "";
    recorded = false;
  };

  const bindMode = (locked) => {
    root.querySelectorAll("[data-seg=diceMode] button").forEach((btn) => {
      btn.disabled = Boolean(locked || rolling);
      btn.addEventListener("click", () => {
        if (locked || rolling) return;
        const next = btn.dataset.v === "compare" ? "compare" : "draw";
        if (next === duelStore.get().mode) return;
        duelStore.set({ mode: next });
        lastEntry = null;
        lastRolls = [];
        resetCompare();
        haptic(8);
        paint();
      });
    });
  };

  const paintDraw = () => {
    const mode = "draw";
    const settings = store.getGameSettings(game.id);
    const items = itemsForGame(game.id);
    const count = clampDiceCount(settings.diceCount);
    if (!items.length) {
      emptyHint(root, "還沒有可抽出的題目。請先換題庫，或到「題庫管理」加入項目。", ui);
      root.insertAdjacentHTML("afterbegin", modeSwitchHtml(mode));
      bindMode(false);
      return;
    }
    root.innerHTML = `
      ${modeSwitchHtml(mode)}
      ${
        canConfigureGame(roleOf())
          ? `<div class="field dice-count-field">
        <div class="field-label">骰子數量</div>
        <div class="seg dice-count-seg" data-seg="diceCount">
          ${[1, 2, 3, 4, 5, 6]
            .map((n) => `<button type="button" data-v="${n}" class="${count === n ? "on" : ""}">${n}</button>`)
            .join("")}
        </div>
      </div>
      <p class="hint">一次擲出 ${count} 顆，每顆從題庫抽出一個項目${count > 1 && items.length >= count ? "，盡量不重複" : ""}。</p>`
          : `<p class="hint">這次擲 ${count} 顆，每顆從題庫抽出一個項目${count > 1 && items.length >= count ? "，盡量不重複" : ""}。骰子數量由 D 設定。</p>`
      }
      <div class="dice-row" data-count="${count}">${Array.from({ length: count }, (_, i) => dieMarkup(i)).join("")}</div>
      <div data-result></div>
      ${actionsHtml(`<button type="button" class="btn btn-primary btn-block" data-act="roll">${lastEntry ? "再擲一次" : "擲骰"}</button>`, ui)}`;
    const dice = [...root.querySelectorAll(".die")];
    dice.forEach((die, i) => {
      const shown = lastRolls[i] || ((i % 6) + 1);
      die.style.transform = dieTransform(shown);
    });
    if (lastEntry) paintResult(root.querySelector("[data-result]"), lastEntry, ui);
    bindChangePools(root, ui);
    bindMode(false);
    if (canConfigureGame(roleOf())) {
      root.querySelectorAll("[data-seg=diceCount] button").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (rolling) return;
          const next = clampDiceCount(btn.dataset.v);
          if (next === count) return;
          store.setGameSettings(game.id, { diceCount: next });
          lastEntry = null;
          lastRolls = [];
          haptic(8);
          paint();
        });
      });
    }
    const rollBtn = root.querySelector("[data-act=roll]");
    rollBtn.addEventListener("click", () => {
      if (rolling) return;
      rolling = true;
      rollBtn.disabled = true;
      root.querySelectorAll("[data-seg=diceCount] button, [data-seg=diceMode] button").forEach((b) => {
        b.disabled = true;
      });
      haptic(12);
      const rolls = rollPips(count);
      const picks = drawDiceItems(items, count);
      animateDice(dice, rolls, () => {
        haptic([16, 30, 22]);
        lastRolls = rolls;
        lastEntry = record(ui, game, formatDiceResult(picks));
        rolling = false;
        paint();
      });
    });
  };

  const paintCompare = () => {
    const duel = duelStore.get();
    const items = itemsForGame(game.id);
    const poolLabel = currentPoolLabel(game.id);
    const editable = canEditToggles();
    const midRound = Boolean(dRolls);
    const dHand = dRolls ? classifyHand(dRolls) : null;
    const mHand = mRolls ? classifyHand(mRolls) : null;
    const dLabel = dHand ? displayHandLabel(dHand, duel) : "";
    const mLabel = mHand ? displayHandLabel(mHand, duel) : "";
    const turn = !dRolls ? "D" : !mRolls ? "mitive" : "";
    const winner = lastCompare?.winner || "";

    const side = (who, rolls, label, isTurn, isWin) => `
      <section class="duel-side${isTurn ? " is-turn" : ""}${isWin ? " is-win" : ""}" data-side="${who}">
        <header class="duel-side-head">
          <h3>${who}</h3>
          <span class="duel-hand">${escapeHtml(label || (isTurn ? "輪到擲骰" : "等待中"))}</span>
        </header>
        <div class="dice-row" data-count="3" data-who="${who}">${Array.from({ length: 3 }, (_, i) => dieMarkup(i)).join("")}</div>
      </section>`;

    let actions = "";
    if (!dRolls) actions = `<button type="button" class="btn btn-primary btn-block" data-act="roll">D 擲骰</button>`;
    else if (!mRolls) actions = `<button type="button" class="btn btn-primary btn-block" data-act="roll">mitive 擲骰</button>`;
    else if (lastCompare?.outcome === "draw") {
      actions = `<button type="button" class="btn btn-primary btn-block" data-act="reroll">重擲</button>`;
    } else {
      actions = `<button type="button" class="btn btn-primary btn-block" data-act="reroll">再來一局</button>`;
    }
    if (lastCompare && !recorded) {
      actions += `<button type="button" class="btn btn-block" data-act="record-bet">記入對賭戰績</button>`;
    } else if (recorded) {
      actions += `<p class="faint" data-recorded>已記入對賭戰績</p>`;
    }

    let outcomeHtml = "";
    if (lastCompare) {
      const title =
        lastCompare.outcome === "draw" ? "平手" : `${escapeHtml(lastCompare.winner)} 贏`;
      const punish =
        lastCompare.winner && loserTask
          ? `<p>輸家 ${escapeHtml(lastCompare.winner === "D" ? "mitive" : "D")} 抽到：${escapeHtml(loserTask)}</p>`
          : lastCompare.winner && !loserTask
            ? `<p class="faint">沒有可抽的處罰題庫，這局只比出勝負。</p>`
            : `<p class="faint">結果相同，可以重擲。</p>`;
      outcomeHtml = `<article class="result-card duel-result">
        <div class="label">本次結果</div>
        <div class="text">${title}</div>
        <p class="faint">${escapeHtml(lastCompare.aLabel)}　對　${escapeHtml(lastCompare.bLabel)}</p>
        ${punish}
      </article>`;
    }

    root.innerHTML = `
      ${modeSwitchHtml("compare")}
      <div class="duel-toggles">
        <label class="check-row${editable ? "" : " is-locked"}">
          <input type="checkbox" data-tog="handRank" ${duel.handRank ? "checked" : ""} ${editable ? "" : "disabled"} />
          <span class="grow"><strong>牌型優先</strong><small>開了之後 444 比 665 大；關掉就只比三顆總和</small></span>
        </label>
        <label class="check-row${editable ? "" : " is-locked"}">
          <input type="checkbox" data-tog="aceKill" ${duel.aceKill ? "checked" : ""} ${editable ? "" : "disabled"} />
          <span class="grow"><strong>1 豹通殺</strong><small>1-1-1 贏過所有牌，兩種計分都適用</small></span>
        </label>
        ${roleOf() === "D" ? "" : '<p class="faint">這兩項由 D 設定</p>'}
      </div>
      <p class="hint">同一支手機輪流擲三顆，先 D 再 mitive，擲出就不能重來。</p>
      <p class="faint">輸家從「${escapeHtml(poolLabel)}」抽一項處罰${items.length ? "" : "（還沒選題庫）"}。</p>
      <div class="duel-boards">
        ${side("D", dRolls, dLabel, turn === "D", winner === "D")}
        ${side("mitive", mRolls, mLabel, turn === "mitive", winner === "mitive")}
      </div>
      <div data-result>${outcomeHtml}</div>
      ${actionsHtml(actions, ui)}`;

    const applyShown = (who, rolls) => {
      root.querySelectorAll(`.dice-row[data-who="${who}"] .die`).forEach((die, i) => {
        die.style.transform = dieTransform((rolls && rolls[i]) || 1);
        if (!rolls) die.classList.add("is-pending");
      });
    };
    applyShown("D", dRolls);
    applyShown("mitive", mRolls);

    bindChangePools(root, ui);
    bindMode(midRound);
    root.querySelectorAll("[data-tog]").forEach((input) => {
      input.addEventListener("change", () => {
        if (!canEditToggles()) {
          input.checked = Boolean(duelStore.get()[input.dataset.tog]);
          return;
        }
        duelStore.set({ [input.dataset.tog]: input.checked });
        haptic(8);
        paint();
      });
    });
    root.querySelector("[data-act=reroll]")?.addEventListener("click", () => {
      if (rolling) return;
      resetCompare();
      haptic(8);
      paint();
    });
    root.querySelector("[data-act=record-bet]")?.addEventListener("click", () => {
      if (!lastCompare || recorded) return;
      try {
        const now = Date.now();
        const fields = betFieldsFromCompare(lastCompare, { loserTask, now });
        const before = betStore.get();
        const bet = recordSettledBet(
          fields,
          { outcome: lastCompare.outcome, winner: lastCompare.winner, loserTask },
          { role: roleOf() || "D", now },
        );
        betStore.addBet(bet);
        recorded = true;
        const after = betStore.get();
        const fired = newlyTriggered(before.bets, after.bets, after.settings);
        haptic([16, 30, 22]);
        ui.toast?.("已記入對賭戰績");
        if (fired.length) {
          ui.notice?.({
            title: "大處罰觸發",
            body: `${fired.join("、")} 已輸滿 ${after.settings.lossThreshold} 場。${
              after.settings.bigPunishment || "（D 還沒設定大處罰內容）"
            }`,
          });
        }
        paint();
      } catch (err) {
        ui.toast?.(err.message || "記入失敗");
      }
    });
    const rollBtn = root.querySelector("[data-act=roll]");
    rollBtn?.addEventListener("click", () => {
      if (rolling) return;
      const who = dRolls ? "mitive" : "D";
      rolling = true;
      rollBtn.disabled = true;
      root.querySelectorAll("[data-seg=diceMode] button, [data-tog]").forEach((el) => {
        el.disabled = true;
      });
      haptic(12);
      const rolls = rollPips(3);
      const dice = root.querySelectorAll(`.dice-row[data-who="${who}"] .die`);
      dice.forEach((die) => die.classList.remove("is-pending"));
      animateDice(dice, rolls, () => {
        haptic([16, 30, 22]);
        if (who === "D") dRolls = rolls;
        else {
          mRolls = rolls;
          lastCompare = compareHands(dRolls, mRolls, duelStore.get());
          loserTask = lastCompare.winner && items.length ? (window.__GAME_HUB_TEST_PUNISH || weightedPick(items).text) : "";
          recorded = false;
          record(ui, game, formatCompareText(lastCompare, { loserTask }));
        }
        rolling = false;
        paint();
      });
    });
  };

  const paint = () => {
    if (duelStore.get().mode === "compare") paintCompare();
    else paintDraw();
  };

  paint();
}

/* ---------------- Slots ---------------- */
function reelItems(poolIds) {
  const items = store.getItemsFromPools(poolIds || []);
  return items.length ? items : [{ id: "empty", text: "（空）", weight: 1 }];
}

function mountSlots(root, ui, game) {
  const settings = store.getGameSettings(game.id);
  const reelsMeta = settings.reels;
  const sources = reelsMeta.map((reel) => reelItems(reel.poolIds));
  const hasAny = reelsMeta.some((reel) => store.getItemsFromPools(reel.poolIds || []).length);
  if (!hasAny) {
    emptyHint(root, "三個轉輪都還沒有題庫。請在設定裡為每一欄選一個題庫。", ui);
    return;
  }

  const ITEM_H = 56;
  const paint = (locked = null) => {
    root.innerHTML = `
      <div class="slot-machine"></div>
      <div data-result>${locked ? resultBlock(locked) : ""}</div>
      ${actionsHtml('<button type="button" class="btn btn-primary btn-block" data-act="spin">拉桿開始</button>', ui)}`;
    const machine = root.querySelector(".slot-machine");
    const strips = [];
    reelsMeta.forEach((reel, i) => {
      const col = document.createElement("div");
      const loop = [];
      const src = sources[i];
      for (let n = 0; n < 18; n += 1) loop.push(src[n % src.length]);
      col.innerHTML = `<div class="reel-label">${escapeHtml(reel.label || `第 ${i + 1} 欄`)}</div>
        <div class="reel"><div class="reel-window"></div><div class="reel-strip"></div></div>`;
      const strip = col.querySelector(".reel-strip");
      loop.forEach((item) => {
        const el = document.createElement("div");
        el.className = "reel-item";
        el.textContent = item.text;
        strip.appendChild(el);
      });
      strip.style.transform = `translateY(${-ITEM_H * 2}px)`;
      machine.appendChild(col);
      strips.push({ strip, loop, src });
    });

    const btn = root.querySelector("[data-act=spin]");
    bindChangePools(root, ui);
    btn.addEventListener("click", () => {
      btn.disabled = true;
      haptic(12);
      const picks = sources.map((src) => {
        const real = src.filter((x) => x.id !== "empty");
        return weightedPick(real.length ? real : src);
      });
      strips.forEach((entry, i) => {
        const offset = 8 + i * 2;
        const idx = offset;
        // put pick at idx
        entry.loop[idx] = picks[i];
        entry.strip.children[idx].textContent = picks[i].text;
        const y = -ITEM_H * (idx - 1);
        entry.strip.style.transition = "none";
        entry.strip.style.transform = "translateY(0px)";
        void entry.strip.offsetWidth;
        const spinMs = delay(1400 + i * 350);
        entry.strip.style.transition = `transform ${spinMs / 1000}s cubic-bezier(0.12, 0.7, 0.08, 1)`;
        entry.strip.style.transform = `translateY(${y}px)`;
      });
      window.setTimeout(() => {
        haptic([12, 30, 18, 30, 28]);
        const text = composeSlotResult(picks.map((p) => p.text));
        paintResult(root.querySelector("[data-result]"), record(ui, game, text), ui);
        btn.disabled = false;
        btn.textContent = "再拉一次";
      }, delay(1400 + 2 * 350 + 80));
    });
  };
  paint();
}

/* ---------------- Monopoly board ---------------- */
export const BOARD_PATH = [
  [5, 0],
  [5, 1],
  [5, 2],
  [5, 3],
  [5, 4],
  [5, 5],
  [4, 5],
  [3, 5],
  [2, 5],
  [1, 5],
  [0, 5],
  [0, 4],
  [0, 3],
  [0, 2],
  [0, 1],
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
];

function boardSignature(settings, items) {
  return `${settings.squareCount}|${(settings.poolIds || []).join(",")}|${items.map((i) => i.id).join(",")}`;
}

function buildBoardState(settings, items) {
  const count = 20;
  const bag = shuffle(weightedBag(items));
  const squares = Array.from({ length: count }, (_, i) => {
    const item = bag[i % Math.max(1, bag.length)];
    return { text: item ? item.text : "（空）", poolName: item?.poolName || "" };
  });
  return {
    signature: boardSignature(settings, items),
    position: 0,
    squares,
  };
}

function mountBoard(root, ui, game) {
  const settings = store.getGameSettings(game.id);
  const items = itemsForGame(game.id);
  if (!items.length) {
    emptyHint(root, "棋盤還沒有格子內容。請在設定裡勾選題庫，或先到「題庫管理」加入項目。", ui);
    return;
  }
  let state = store.getBoardState();
  if (!state || state.signature !== boardSignature(settings, items) || !Array.isArray(state.squares) || state.squares.length !== 20) {
    state = buildBoardState(settings, items);
    store.setBoardState(state);
  }

  const paint = (resultText = "", rolling = false) => {
    root.innerHTML = `
      <div class="board-wrap">
        <div class="board" aria-label="大富翁棋盤"></div>
      </div>
      <div data-result>${resultText ? resultBlock(resultText) : ""}</div>
      ${actionsHtml(`<button type="button" class="btn btn-primary btn-block" data-act="roll" ${rolling ? "disabled" : ""}>擲骰前進</button>
        <button type="button" class="btn btn-block" data-act="reset">重新佈局棋盤</button>`, ui)}`;
    const board = root.querySelector(".board");
    BOARD_PATH.forEach(([row, col], i) => {
      const el = document.createElement("div");
      el.className = `square${i === 0 ? " start" : ""}${i === state.position ? " here" : ""}`;
      el.style.gridRow = String(row + 1);
      el.style.gridColumn = String(col + 1);
      el.innerHTML = `<span class="sq-num">${i === 0 ? "起" : i + 1}</span><span class="sq-text">${escapeHtml(
        state.squares[i].text
      )}</span>`;
      if (i === state.position) {
        const token = document.createElement("div");
        token.className = "token";
        el.appendChild(token);
      }
      board.appendChild(el);
    });
    const center = document.createElement("div");
    center.className = "board-center";
    center.innerHTML = `<div class="mini-die" data-die>•</div><p>停在第 ${state.position + 1} 格</p>`;
    board.appendChild(center);

    bindChangePools(root, ui);
    root.querySelector("[data-act=roll]").addEventListener("click", async () => {
      const btn = root.querySelector("[data-act=roll]");
      btn.disabled = true;
      const steps = 1 + Math.floor(Math.random() * 6);
      center.querySelector("[data-die]").textContent = String(steps);
      haptic(10);
      for (let s = 1; s <= steps; s += 1) {
        state.position = (state.position + 1) % 20;
        store.setBoardState(state);
        highlightBoard(board, state.position);
        haptic(8);
        await wait(delay(220));
      }
      const text = `${state.squares[state.position].text}\n（擲出 ${steps}，停在第 ${state.position + 1} 格）`;
      paintResult(root.querySelector("[data-result]"), record(ui, game, text), ui);
      haptic([16, 30, 24]);
      center.querySelector("p").textContent = `停在第 ${state.position + 1} 格`;
      btn.disabled = false;
      btn.textContent = "再擲一次";
    });

    root.querySelector("[data-act=reset]").addEventListener("click", () => {
      ui.confirm({
        title: "重新佈局棋盤？",
        body: "會重新從題庫填滿 20 格，並把棋子送回起點。",
        ok: "重新佈局",
        onOk: () => {
          state = buildBoardState(store.getGameSettings(game.id), itemsForGame(game.id));
          store.setBoardState(state);
          haptic(12);
          paint();
        },
      });
    });
  };
  paint();
}

function highlightBoard(board, position) {
  board.querySelectorAll(".square").forEach((el, i) => {
    // squares were appended in path order first, then center
  });
  const squares = [...board.querySelectorAll(".square")];
  squares.forEach((el, i) => {
    el.classList.toggle("here", i === position);
    const old = el.querySelector(".token");
    if (old) old.remove();
    if (i === position) {
      const token = document.createElement("div");
      token.className = "token";
      el.appendChild(token);
    }
  });
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/* ---------------- Settings form ---------------- */
export function settingsFormHtml(gameId) {
  const game = GAMES.find((g) => g.id === gameId);
  const settings = store.getGameSettings(gameId);
  const pools = store.getPools();
  const poolChecks = (selected, name) =>
    pools
      .map(
        (p) => `<label class="check">
          <input type="checkbox" name="${name}" value="${escapeHtml(p.id)}" ${
            selected.includes(p.id) ? "checked" : ""
          } />
          <span class="grow">${escapeHtml(p.name)}</span>
          <span class="pool-count">${p.items.length} 則</span>
        </label>`
      )
      .join("");

  if (gameId === "slots") {
    const reels = settings.reels
      .map(
        (reel, i) => `<div class="field">
          <label>第 ${i + 1} 欄名稱</label>
          <input type="text" name="reel-label-${i}" value="${escapeHtml(reel.label)}" maxlength="12" />
        </div>
        <div class="field">
          <div class="field-label">第 ${i + 1} 欄題庫（可複選合併）</div>
          <div class="check-list">${poolChecks(reel.poolIds || [], `reel-${i}`)}</div>
        </div>`
      )
      .join("");
    return `<p class="hint">${escapeHtml(game.name)}會把三欄結果組成一句任務。</p>${reels}`;
  }

  let extra = "";
  if (gameId === "wheel") {
    const mode = sanitizeWheelMode(settings.mode);
    extra = `
      <div class="field">
        <div class="field-label">轉盤模式</div>
        <div class="seg" data-seg="wheelMode">
          <button type="button" data-v="stay" class="${mode === "stay" ? "on" : ""}">一般</button>
          <button type="button" data-v="remove" class="${mode === "remove" ? "on" : ""}">轉完拿掉</button>
        </div>
      </div>
      <p class="faint">「轉完拿掉」時，轉到的項目會從轉盤上消失。這個設定和遊戲畫面最上面的開關是同一項。要讓 mitive 用新的模式，請到「主人模式」發布。</p>`;
  }
  if (gameId === "dice") {
    const diceCount = clampDiceCount(settings.diceCount);
    extra = `
      <div class="field">
        <div class="field-label">骰子數量</div>
        <div class="seg dice-count-seg" data-seg="diceCount">
          ${[1, 2, 3, 4, 5, 6]
            .map((n) => `<button type="button" data-v="${n}" class="${diceCount === n ? "on" : ""}">${n} 顆</button>`)
            .join("")}
        </div>
      </div>
      <p class="faint">每顆骰子會從題庫抽出一個項目，和遊戲畫面裡的選擇是同一項設定。</p>`;
  }
  if (gameId === "grid") {
    const size = gridSizeOf(settings);
    extra = `
      <div class="field">
        <div class="field-label">格子大小</div>
        <div class="seg poke-size" data-seg="gridSize">
          ${[2, 3, 4, 5, 6, 7, 8, 9]
            .map((n) => `<button type="button" data-v="${n}" class="${size === n ? "on" : ""}">${n}×${n}</button>`)
            .join("")}
        </div>
      </div>
      <p class="faint">和遊戲畫面最上面的 2–9 是同一項設定。改了會重新配獎。要讓 mitive 用新的大小，請到「主人模式」發布。</p>`;
  }
  if (gameId === "board") {
    extra = `<p class="faint">棋盤固定 20 格，會從勾選的題庫混合後填滿。若要立刻重排，請到遊戲畫面按「重新佈局棋盤」。</p>`;
  }

  return `<p class="hint">可同時勾選多個題庫，項目會合併在一起抽。</p>
    <div class="check-list">${poolChecks(settings.poolIds || [], "poolIds")}</div>
    ${extra}`;
}

export function bindSettingsExtras(sheet) {
  sheet.querySelectorAll(".seg").forEach((seg) => {
    seg.addEventListener("click", (event) => {
      const btn = event.target.closest("button");
      if (!btn) return;
      seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    });
  });
}

export function readSettingsForm(gameId, sheet) {
  const settings = store.getGameSettings(gameId);
  if (gameId === "slots") {
    const reels = [0, 1, 2].map((i) => ({
      label: sheet.querySelector(`[name=reel-label-${i}]`)?.value.trim() || `第 ${i + 1} 欄`,
      poolIds: [...sheet.querySelectorAll(`input[name=reel-${i}]:checked`)].map((el) => el.value),
    }));
    return { reels };
  }
  const poolIds = [...sheet.querySelectorAll('input[name="poolIds"]:checked')].map((el) => el.value);
  const patch = { poolIds };
  if (gameId === "wheel") {
    patch.mode = sanitizeWheelMode(sheet.querySelector("[data-seg=wheelMode] button.on")?.dataset.v);
  }
  if (gameId === "dice") {
    const count = sheet.querySelector("[data-seg=diceCount] button.on")?.dataset.v;
    patch.diceCount = clampDiceCount(count);
  }
  if (gameId === "grid") {
    const picked = sheet.querySelector("[data-seg=gridSize] button.on")?.dataset.v;
    patch.size = clampGridSize(picked, gridSizeOf(settings));
  }
  return patch;
}
