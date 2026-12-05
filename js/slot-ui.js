import {
  buildReelStrip,
  pickIndex,
  neighborIndex,
  createSlotRound,
  shouldFinalize,
  finalizeRound,
  applyHold,
  applyRespin,
  applyNudge,
  describeSlotRules,
  sanitizeSlotRound,
  sanitizeSlotFruitSettings,
  currentTexts,
} from "./slot-machine.js";

const ITEM_H = 56;

function nextPicks(strips) {
  const bag = typeof window !== "undefined" ? window.__GAME_HUB_TEST_SLOT_PICKS : null;
  if (Array.isArray(bag) && bag.length) {
    const next = bag.shift();
    return [0, 1, 2].map((i) => {
      const len = Math.max(1, strips[i].length);
      const n = Number.parseInt(next?.[i], 10);
      return Number.isFinite(n) ? ((n % len) + len) % len : pickIndex(strips[i]);
    });
  }
  return strips.map((strip) => pickIndex(strip));
}

function itemAt(strip, index) {
  if (!strip.length) return { id: "empty", text: "（空）", weight: 1 };
  const i = ((Number(index) || 0) % strip.length + strip.length) % strip.length;
  return strip[i];
}

export function mountSlotMachine(root, ui, game, deps) {
  const {
    store,
    escapeHtml,
    haptic,
    delay,
    wait,
    actionsHtml,
    bindChangePools,
    prizeResultHtml,
    bindPrizeCopy,
    record,
    emptyHint,
    composeSlotResult,
    canConfigureGame,
  } = deps;

  const settingsOf = () => store.getGameSettings(game.id);
  const reelsMeta = () => settingsOf().reels;
  const stripsOf = () =>
    reelsMeta().map((reel, i) => {
      const strip = buildReelStrip(store.getItemsFromPools(reel.poolIds || []));
      return strip.length ? strip : [{ id: `empty-${i}`, text: "（空）", weight: 1 }];
    });
  const fruitOf = () => sanitizeSlotFruitSettings(settingsOf());
  const canSetup = () => canConfigureGame(ui?.getRole?.());

  const stripsNow = stripsOf();
  const hasAny = reelsMeta().some((reel) => store.getItemsFromPools(reel.poolIds || []).length);
  if (!hasAny) {
    emptyHint(root, "三個轉輪都還沒有題庫。請在設定裡為每一欄選一個題庫。", ui);
    return;
  }

  let strips = stripsNow;
  let round = sanitizeSlotRound(store.getSlotState(), settingsOf(), strips);
  let busy = false;

  const persist = (next) => {
    round = next;
    if (!next) store.clearSlotState();
    else store.setSlotState(next);
  };

  const resultText = () => composeSlotResult(currentTexts(strips, round?.indices || [0, 0, 0]));

  const fillStrip = (el, items, { mark } = {}) => {
    el.innerHTML = "";
    items.forEach((item, i) => {
      const node = document.createElement("div");
      node.className = "reel-item";
      if (mark && i === mark) node.classList.add("is-center");
      else if (mark != null && Math.abs(i - mark) === 1) node.classList.add("is-near");
      node.textContent = item.text;
      el.appendChild(node);
    });
  };

  const restItems = (reel) => {
    const strip = strips[reel];
    const idx = round ? round.indices[reel] : 0;
    return [itemAt(strip, idx - 1), itemAt(strip, idx), itemAt(strip, idx + 1)];
  };

  const setRest = (stripEl, reel) => {
    fillStrip(stripEl, restItems(reel), { mark: 1 });
    stripEl.style.transition = "none";
    stripEl.style.transform = "translateY(0px)";
  };

  const paint = () => {
    const fruit = fruitOf();
    const phase = !round ? "idle" : round.phase;
    const play = phase === "play";
    const done = phase === "done";
    const showFruit = fruit.holdNudge && (fruit.respins > 0 || fruit.nudges > 0);
    const rules = describeSlotRules(settingsOf());
    const roleNote = canSetup() ? "" : "這些規則由 D 設定。";

    const holdBtn = (i) => {
      if (!play || !showFruit) return "";
      const on = Boolean(round.held[i]);
      return `<button type="button" class="slot-hold${on ? " is-on" : ""}" data-act="hold" data-reel="${i}">${on ? "已保留" : "保留"}</button>`;
    };
    const nudgeBtn = (i, dir) => {
      if (!play || !showFruit || fruit.nudges === 0) return "";
      const disabled = busy || round.nudgesLeft <= 0 ? "disabled" : "";
      const dest = itemAt(strips[i], (round.indices[i] || 0) + dir).text;
      const up = dir < 0;
      return `<button type="button" class="slot-nudge${up ? "" : " is-down"}" data-act="nudge" data-reel="${i}" data-dir="${dir}" ${disabled} aria-label="${up ? "往上推到" : "往下推到"}${dest}">${up ? "▲" : "▼"}</button>`;
    };

    const playActions = play
      ? `<div class="slot-counters" data-respins="${round.respinsLeft}" data-nudges="${round.nudgesLeft}">
          <span>剩餘重轉 <strong data-count="respins">${round.respinsLeft}</strong></span>
          <span>剩餘推格 <strong data-count="nudges">${round.nudgesLeft}</strong></span>
        </div>
        <button type="button" class="btn btn-primary btn-block" data-act="respin" ${busy || round.respinsLeft <= 0 ? "disabled" : ""}>重轉沒保留的欄</button>
        <button type="button" class="btn btn-block" data-act="confirm-slot" ${busy ? "disabled" : ""}>確定</button>`
      : phase === "idle"
        ? `<button type="button" class="btn btn-primary btn-block" data-act="spin">拉桿開始</button>`
        : "";

    root.innerHTML = `
      <p class="slot-rules">${escapeHtml(rules)}${roleNote ? ` ${escapeHtml(roleNote)}` : ""}</p>
      <div class="slot-machine${play ? " is-play" : ""}${done ? " is-done" : ""}" data-slot-phase="${phase}"></div>
      <div data-result>${
        done ? prizeResultHtml(resultText(), { shuffleLabel: "再拉一次" }) : ""
      }</div>
      ${actionsHtml(playActions, ui)}`;

    const machine = root.querySelector(".slot-machine");
    reelsMeta().forEach((reel, i) => {
      const col = document.createElement("div");
      col.className = `slot-col${round?.held[i] ? " is-held" : ""}`;
      col.dataset.reel = String(i);
      col.innerHTML = `<div class="reel-label">${escapeHtml(reel.label || `第 ${i + 1} 欄`)}</div>
        ${nudgeBtn(i, -1)}
        <div class="reel">
          <div class="reel-window"></div>
          <div class="reel-strip"></div>
        </div>
        ${nudgeBtn(i, 1)}
        ${holdBtn(i)}`;
      setRest(col.querySelector(".reel-strip"), i);
      machine.appendChild(col);
    });

    bindChangePools(root, ui);
    if (done) {
      bindPrizeCopy(root, ui);
      root.querySelector("[data-act=shuffle]")?.addEventListener("click", () => {
        if (busy) return;
        persist(null);
        paint();
        startSpin({ fresh: true });
      });
    }
    root.querySelector("[data-act=spin]")?.addEventListener("click", () => startSpin({ fresh: true }));
    root.querySelector("[data-act=respin]")?.addEventListener("click", () => startSpin({ fresh: false }));
    root.querySelector("[data-act=confirm-slot]")?.addEventListener("click", () => confirmRound());
    root.querySelectorAll("[data-act=hold]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (busy || !round || round.phase !== "play") return;
        const result = applyHold(round, Number(btn.dataset.reel));
        if (!result.ok) {
          haptic([8, 30, 8]);
          toastOrHint(result.reason);
          return;
        }
        haptic(10);
        persist(result.round);
        paint();
      });
    });
    root.querySelectorAll("[data-act=nudge]").forEach((btn) => {
      btn.addEventListener("click", () => doNudge(Number(btn.dataset.reel), Number(btn.dataset.dir)));
    });
  };

  const toastOrHint = (message) => {
    if (ui.toast) ui.toast(message, 2200);
    else {
      let err = root.querySelector(".slot-err");
      if (!err) {
        err = document.createElement("p");
        err.className = "slot-err";
        root.querySelector(".slot-counters")?.after(err);
      }
      err.textContent = message;
    }
  };

  const spinOne = async (stripEl, reel, toIndex, { held = false } = {}) => {
    if (held) {
      setRest(stripEl, reel);
      return;
    }
    const strip = strips[reel];
    const len = Math.max(1, strip.length);
    const target = ((toIndex % len) + len) % len;
    const copies = 10;
    const loop = [];
    for (let n = 0; n < copies * len; n += 1) loop.push(strip[n % len]);
    const land = len * 6 + target;
    fillStrip(stripEl, loop, { mark: land });
    stripEl.style.transition = "none";
    stripEl.style.transform = "translateY(0px)";
    void stripEl.offsetWidth;
    const ms = delay(1100 + reel * 280);
    stripEl.style.transition = `transform ${ms / 1000}s cubic-bezier(0.12, 0.7, 0.08, 1)`;
    stripEl.style.transform = `translateY(${-ITEM_H * land}px)`;
    await wait(ms);
    setRestAfter(stripEl, reel, target);
  };

  const setRestAfter = (stripEl, reel, index) => {
    const strip = strips[reel];
    fillStrip(stripEl, [itemAt(strip, index - 1), itemAt(strip, index), itemAt(strip, index + 1)], { mark: 1 });
    stripEl.style.transition = "none";
    stripEl.style.transform = "translateY(0px)";
  };

  const startSpin = async ({ fresh }) => {
    if (busy) return;
    if (!fresh && (!round || round.phase !== "play" || round.respinsLeft <= 0)) return;
    busy = true;
    haptic(12);
    const btn = root.querySelector("[data-act=spin], [data-act=respin], [data-act=confirm-slot]");
    if (btn) btn.disabled = true;
    root.querySelectorAll("[data-act=hold], [data-act=nudge]").forEach((el) => {
      el.disabled = true;
    });

    const picks = nextPicks(strips);
    if (fresh) {
      strips = stripsOf();
      persist(null);
      // rebuild idle machine if we came from 再拉一次 mid-paint
      if (!root.querySelector(".reel-strip")) paint();
    }
    const held = fresh ? [false, false, false] : round.held;
    const finals = [0, 1, 2].map((i) => (held[i] ? round.indices[i] : picks[i]));
    const nodes = [...root.querySelectorAll(".reel-strip")];
    await Promise.all(nodes.map((el, i) => spinOne(el, i, finals[i], { held: held[i] })));
    haptic([12, 30, 18, 30, 28]);

    if (fresh) {
      let next = createSlotRound({ settings: settingsOf(), strips, indices: finals });
      if (shouldFinalize(next)) next = finalizeAndRecord(finalizeRound(next));
      persist(next);
    } else {
      const result = applyRespin(round, finals);
      if (!result.ok) {
        toastOrHint(result.reason);
        busy = false;
        paint();
        return;
      }
      let next = result.round;
      if (next.phase === "done") next = finalizeAndRecord(next);
      persist(next);
    }
    busy = false;
    paint();
  };

  const doNudge = async (reel, dir) => {
    if (busy || !round || round.phase !== "play" || round.nudgesLeft <= 0) return;
    const step = dir < 0 ? -1 : 1;
    const from = round.indices[reel];
    const to = neighborIndex(from, step, strips[reel].length);
    const result = applyNudge(round, reel, step, strips[reel].length);
    if (!result.ok) {
      toastOrHint(result.reason);
      return;
    }
    busy = true;
    haptic(10);
    const stripEl = root.querySelectorAll(".reel-strip")[reel];
    const strip = strips[reel];
    if (step === 1) {
      fillStrip(stripEl, [itemAt(strip, from - 1), itemAt(strip, from), itemAt(strip, to), itemAt(strip, to + 1)], { mark: 1 });
      stripEl.style.transition = "none";
      stripEl.style.transform = "translateY(0px)";
      void stripEl.offsetWidth;
      const ms = delay(280);
      stripEl.style.transition = `transform ${ms / 1000}s ease`;
      stripEl.style.transform = `translateY(${-ITEM_H}px)`;
      await wait(ms);
    } else {
      fillStrip(stripEl, [itemAt(strip, to - 1), itemAt(strip, to), itemAt(strip, from), itemAt(strip, from + 1)], { mark: 2 });
      stripEl.style.transition = "none";
      stripEl.style.transform = `translateY(${-ITEM_H}px)`;
      void stripEl.offsetWidth;
      const ms = delay(280);
      stripEl.style.transition = `transform ${ms / 1000}s ease`;
      stripEl.style.transform = "translateY(0px)";
      await wait(ms);
    }
    let next = result.round;
    if (next.phase === "done") next = finalizeAndRecord(next);
    persist(next);
    busy = false;
    paint();
  };

  const finalizeAndRecord = (next) => {
    const done = next.phase === "done" ? next : finalizeRound(next);
    if (!done.recorded) {
      const text = composeSlotResult(currentTexts(strips, done.indices));
      record(ui, game, text);
      return { ...done, recorded: true };
    }
    return done;
  };

  const confirmRound = () => {
    if (busy || !round || round.phase !== "play") return;
    haptic([12, 30, 20]);
    persist(finalizeAndRecord(finalizeRound(round)));
    paint();
  };

  paint();
}
