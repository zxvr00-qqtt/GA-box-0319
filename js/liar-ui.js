import { mitiveSeatName } from "./auth.js";
import {
  LIAR_DICE_PER_PLAYER,
  LIAR_TOTAL_DICE,
  LIAR_MIN_COUNT_RANGE,
  addToTally,
  callOpen,
  canCallOpen,
  createRound,
  describeRules,
  emptyTally,
  formatBid,
  formatLiarText,
  minNextBid,
  opponentOf,
  placeBid,
  resultLines,
  sanitizeLiarSettings,
  validateBid,
} from "./liar-dice.js";

/**
 * 骰鐘吹牛 screens (pass-and-play on one phone).
 * Round and tally live in this module, so they survive leaving and re-entering the
 * game but not a page reload. A re-entered round always starts on the 交給 X screen.
 */
const session = {
  phase: "setup", // setup | shaking | handoff | turn | reveal
  round: null,
  tally: emptyTally(),
  starter: "D",
  peek: false,
  draft: null,
  penalty: "",
  nextBidError: "",
};

export function resetLiarSession() {
  session.phase = "setup";
  session.round = null;
  session.tally = emptyTally();
  session.starter = "D";
  session.peek = false;
  session.draft = null;
  session.penalty = "";
  session.nextBidError = "";
}

const PIP_SPOTS = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

export function liarDieHtml(n, mark = "") {
  const spots = PIP_SPOTS[n] || PIP_SPOTS[1];
  const pips = Array.from({ length: 9 }, (_, i) => `<i${spots.includes(i) ? ' class="on"' : ""}></i>`).join("");
  return `<span class="ldie${mark ? ` is-${mark}` : ""}" data-n="${n}" role="img" aria-label="${n} 點">${pips}</span>`;
}

export function cupHtml({ lifted = false, shaking = false, small = false } = {}) {
  const cls = `liar-cup${lifted ? " is-lifted" : ""}${shaking ? " is-shaking" : ""}${small ? " is-small" : ""}`;
  return `<span class="${cls}" aria-hidden="true"><span class="liar-cup-label">骰鐘</span></span>`;
}

export function mountLiarDice(root, ui, game, deps) {
  const { store, escapeHtml: esc, haptic, delay } = deps;
  const roleOf = () => ui.getRole?.() || null;
  const isD = () => roleOf() === "D";
  const rules = () => sanitizeLiarSettings(store.getGameSettings(game.id).liar);

  // Coming back into a round that was in progress: never show a hand without the handoff screen.
  if (session.phase === "turn" || session.phase === "shaking") session.phase = "handoff";
  session.peek = false;

  const penaltyNames = (ids) => deps.poolNames(ids);

  const ruleSummary = (cfg) => `規則：${describeRules(cfg)}`;

  const historyHtml = (round, { openLine = "" } = {}) => {
    if (!round || (!round.bids.length && !openLine)) return "";
    const rows = round.bids
      .map((bid, i) => `<li><span class="n">${i + 1}</span><b>${esc(bid.by)}</b> 喊 ${esc(formatBid(bid))}</li>`)
      .join("");
    const open = openLine ? `<li class="is-open"><span class="n">開</span>${esc(openLine)}</li>` : "";
    return `<section class="liar-history"><h3>這一局的喊法</h3><ol>${rows}${open}</ol></section>`;
  };

  const tallyHtml = () =>
    session.tally.rounds
      ? `<p class="liar-tally"><span>D <b>${session.tally.D}</b> 勝</span><span class="sep">：</span><span><b>${session.tally.mitive}</b> 勝 ${esc(mitiveSeatName())}</span><span class="faint">（共 ${session.tally.rounds} 局，重新整理頁面會歸零）</span></p>`
      : "";

  /* ---------- setup ---------- */
  const paintSetup = () => {
    const cfg = rules();
    const d = isD();
    const names = penaltyNames(cfg.penaltyPoolIds);
    const penaltyLine = names.length
      ? `輸家從「${names.join("、")}」抽一項處罰。`
      : "目前沒有處罰題庫，只比輸贏。";
    const settingsHtml = d
      ? `<div class="duel-toggles liar-toggles">
          <label class="check-row">
            <input type="checkbox" data-liar-tog="wild" ${cfg.wild ? "checked" : ""} />
            <span class="grow"><strong>1 點當萬用</strong><small>算點數時，1 可以當成任何點數</small></span>
          </label>
          <label class="check-row${cfg.wild ? "" : " is-locked"}">
            <input type="checkbox" data-liar-tog="zhai" ${cfg.zhai ? "checked" : ""} ${cfg.wild ? "" : "disabled"} />
            <span class="grow"><strong>喊過 1 就不再萬用（齋）</strong><small>${
              cfg.wild ? "只要有人喊過 1 點，這一局的 1 就不能再當萬用" : "要先開啟「1 點當萬用」才有用"
            }</small></span>
          </label>
        </div>
        <div class="field">
          <div class="field-label">開局至少喊幾個</div>
          <div class="seg liar-min-seg" data-seg="liarMin">
            ${Array.from({ length: LIAR_MIN_COUNT_RANGE[1] - LIAR_MIN_COUNT_RANGE[0] + 1 }, (_, i) => LIAR_MIN_COUNT_RANGE[0] + i)
              .map((n) => `<button type="button" data-v="${n}" class="${cfg.minCount === n ? "on" : ""}">${n}</button>`)
              .join("")}
          </div>
        </div>
        <p class="faint">${esc(penaltyLine)}</p>
        <button type="button" class="btn btn-ghost btn-block" data-act="liar-pool">選處罰題庫</button>`
      : `<p class="hint">${esc(ruleSummary(cfg))}。</p>
         <p class="faint">${esc(penaltyLine)}這些規則由 D 設定。</p>`;
    root.innerHTML = `
      ${deps.modeBarHtml()}
      <p class="hint">兩人用同一支手機輪流玩。每人 5 顆骰蓋在骰鐘下，輪流喊「幾個幾點」，不信就喊「開」。</p>
      ${settingsHtml}
      ${tallyHtml()}
      <div class="game-actions"><button type="button" class="btn btn-primary btn-block" data-act="liar-start">開始一局（${esc(session.starter)} 先喊）</button></div>`;
    deps.bindMode(false);

    root.querySelectorAll("[data-liar-tog]").forEach((input) => {
      input.addEventListener("change", () => {
        if (!isD()) return;
        const key = input.dataset.liarTog === "zhai" ? "zhai" : "wild";
        store.setGameSettings(game.id, { liar: { ...rules(), [key]: input.checked } });
        haptic(8);
        paintSetup();
      });
    });
    root.querySelectorAll("[data-seg=liarMin] button").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!isD()) return;
        store.setGameSettings(game.id, { liar: { ...rules(), minCount: Number(btn.dataset.v) } });
        haptic(8);
        paintSetup();
      });
    });
    root.querySelector("[data-act=liar-pool]")?.addEventListener("click", () => ui.openSettings?.());
    root.querySelector("[data-act=liar-start]")?.addEventListener("click", startRound);
  };

  /* ---------- round start ---------- */
  const startRound = () => {
    const cfg = rules();
    const hands = deps.rollHands();
    session.round = createRound({ settings: cfg, starter: session.starter, hands });
    session.penalty = "";
    session.peek = false;
    session.draft = null;
    session.phase = "shaking";
    haptic(12);
    paint();
    window.setTimeout(() => {
      if (session.phase !== "shaking") return;
      haptic([16, 30, 22]);
      session.phase = "handoff";
      if (root.isConnected) paint();
    }, delay(1500));
  };

  const paintShaking = () => {
    root.innerHTML = `
      <section class="liar-shake">
        <div class="liar-shake-cups">${cupHtml({ shaking: true })}${cupHtml({ shaking: true })}</div>
        <h2>搖骰中…</h2>
        <p class="faint">兩邊各 ${LIAR_DICE_PER_PLAYER} 顆，都蓋在骰鐘下面。</p>
      </section>`;
  };

  /* ---------- handoff ---------- */
  const paintHandoff = () => {
    const round = session.round;
    const who = round.turn;
    const last = round.bids[round.bids.length - 1];
    const line = last ? `上一手：${last.by} 喊 ${formatBid(last)}` : `這一局由 ${who} 先喊`;
    root.innerHTML = `
      <section class="liar-handoff">
        <div class="liar-handoff-cup">${cupHtml()}</div>
        <p class="liar-handoff-kicker">下一位</p>
        <h2>交給 ${esc(who)}</h2>
        <p class="faint">${esc(line)}</p>
        <p class="faint">確認只有 ${esc(who)} 在看螢幕再點下面的按鈕。</p>
        <div class="game-actions liar-handoff-actions"><button type="button" class="btn btn-primary btn-block" data-act="liar-ready">我是 ${esc(who)}，看我的骰子</button></div>
      </section>`;
    root.querySelector("[data-act=liar-ready]").addEventListener("click", () => {
      const prev = round.bids[round.bids.length - 1] || null;
      session.draft = minNextBid(prev, round.settings) || (prev ? { ...prev } : { count: round.settings.minCount, face: 2 });
      session.peek = false;
      session.phase = "turn";
      haptic(10);
      paint();
    });
  };

  /* ---------- turn ---------- */
  const paintTurn = () => {
    const round = session.round;
    const who = round.turn;
    const opp = opponentOf(who);
    const prev = round.bids[round.bids.length - 1] || null;
    const draft = session.draft || { count: round.settings.minCount, face: 2 };
    const check = validateBid(prev, draft, round.settings);
    const stuck = prev && !minNextBid(prev, round.settings);
    const err = stuck ? "已經沒辦法再加了，只能開" : check.ok ? "" : check.error;
    const own = round.hands[who];
    const bidNow = prev
      ? `<div class="liar-bid-now"><span class="label">目前</span><span class="text"><b>${esc(prev.by)}</b> 喊 ${esc(formatBid(prev))}</span></div>`
      : `<div class="liar-bid-now is-empty"><span class="label">目前</span><span class="text">還沒人喊，開局至少 ${round.settings.minCount} 個</span></div>`;
    const faces = [1, 2, 3, 4, 5, 6]
      .map((n) => `<button type="button" data-v="${n}" class="${draft.face === n ? "on" : ""}">${n}</button>`)
      .join("");
    root.innerHTML = `
      <div class="liar-turn">
        <p class="liar-turnbar"><span class="who">${esc(who)}</span> 的回合<span class="faint">　第 ${round.bids.length + 1} 手</span></p>
        <section class="liar-seat is-opp" aria-label="${esc(opp)} 的骰鐘">
          <div class="liar-seat-head"><b>${esc(opp)}</b><span class="faint">${LIAR_DICE_PER_PLAYER} 顆在骰鐘下</span></div>
          <div class="liar-stage is-small">${cupHtml({ small: true })}</div>
        </section>
        ${bidNow}
        <section class="liar-seat is-own">
          <div class="liar-seat-head"><b>${esc(who)}</b><span class="faint">你的骰子</span></div>
          <button type="button" class="liar-stage" data-act="liar-peek" aria-pressed="${session.peek}" aria-label="${session.peek ? "蓋回骰鐘" : "掀開骰鐘看骰子"}">
            ${session.peek ? `<span class="liar-dice">${own.map((n) => liarDieHtml(n)).join("")}</span>` : ""}
            ${cupHtml({ lifted: session.peek })}
          </button>
          <p class="faint liar-peek-hint">${session.peek ? "點骰鐘蓋回去，再喊" : "點骰鐘掀開，只看自己的"}</p>
        </section>
        <section class="liar-bidbox">
          <div class="liar-stepper">
            <button type="button" class="liar-step" data-act="count-dec" aria-label="少一個" ${draft.count <= 1 ? "disabled" : ""}>−</button>
            <div class="liar-count"><strong>${draft.count}</strong><span>個</span></div>
            <button type="button" class="liar-step" data-act="count-inc" aria-label="多一個" ${draft.count >= LIAR_TOTAL_DICE ? "disabled" : ""}>+</button>
          </div>
          <div class="seg liar-face-seg" data-seg="liarFace" aria-label="點數">${faces}</div>
          <p class="faint liar-err">${esc(err) || "&nbsp;"}</p>
          <button type="button" class="btn btn-primary btn-block" data-act="liar-bid" ${check.ok ? "" : "disabled"}>喊 ${esc(formatBid(draft))}</button>
          ${canCallOpen(round) ? `<button type="button" class="btn btn-block liar-open" data-act="liar-open">開　${esc(prev.by)} 喊的 ${esc(formatBid(prev))}</button>` : ""}
        </section>
        <p class="faint liar-rules">${esc(describeRules(round.settings))}</p>
        ${historyHtml(round)}
      </div>`;

    root.querySelector("[data-act=liar-peek]").addEventListener("click", () => {
      session.peek = !session.peek;
      haptic(8);
      paintTurn();
    });
    const setDraft = (patch) => {
      session.draft = { ...draft, ...patch };
      haptic(6);
      paintTurn();
    };
    root.querySelector("[data-act=count-dec]").addEventListener("click", () => setDraft({ count: Math.max(1, draft.count - 1) }));
    root.querySelector("[data-act=count-inc]").addEventListener("click", () => setDraft({ count: Math.min(LIAR_TOTAL_DICE, draft.count + 1) }));
    root.querySelectorAll("[data-seg=liarFace] button").forEach((btn) => {
      btn.addEventListener("click", () => setDraft({ face: Number(btn.dataset.v) }));
    });
    root.querySelector("[data-act=liar-bid]").addEventListener("click", () => {
      try {
        session.round = placeBid(round, draft);
      } catch (error) {
        ui.toast?.(error.message || "這個喊法不行");
        return;
      }
      session.peek = false;
      session.draft = null;
      session.phase = "handoff";
      haptic([12, 24, 12]);
      paint();
    });
    root.querySelector("[data-act=liar-open]")?.addEventListener("click", () => {
      ui.confirm({
        title: `開 ${prev.by} 的「${formatBid(prev)}」？`,
        body: "按下去會掀開全部 10 顆骰子，這一局就結束。",
        ok: "開",
        danger: true,
        onOk: () => doOpen(),
      });
    });
  };

  const doOpen = () => {
    const opened = callOpen(session.round);
    const result = opened.result;
    const penalty = deps.pickPenalty(opened.settings.penaltyPoolIds);
    session.round = opened;
    session.penalty = penalty;
    session.tally = addToTally(session.tally, result.winner);
    session.starter = result.loser;
    session.peek = false;
    session.phase = "reveal";
    deps.record(formatLiarText(result, { penalty }), opened.settings.penaltyPoolIds);
    haptic([18, 40, 28]);
    paint();
  };

  /* ---------- reveal ---------- */
  const paintReveal = () => {
    const round = session.round;
    const result = round.result;
    const lines = resultLines(result);
    if (session.penalty) lines.push(`處罰（${result.loser}）：${session.penalty}`);
    const seat = (who) => {
      const won = result.winner === who;
      const dice = round.hands[who]
        .map((n, i) => liarDieHtml(n, result.marks[who][i]))
        .join("");
      return `<section class="liar-seat is-reveal ${won ? "is-winner" : "is-loser"}" data-seat="${esc(who)}">
        <div class="liar-seat-head"><b>${esc(who === "mitive" ? mitiveSeatName() : who)}</b><span class="liar-badge">${won ? "贏" : "輸"}</span></div>
        <div class="liar-dice has-marks">${dice}</div>
      </section>`;
    };
    const openLine = `${result.caller} 喊「開」`;
    root.innerHTML = `
      ${deps.modeBarHtml()}
      ${deps.stripHtml(lines.join("\n"))}
      ${seat("D")}
      ${seat("mitive")}
      <p class="faint liar-legend"><span class="ldie-key is-match"></span>算進去的${result.wilds ? '<span class="ldie-key is-wild"></span>1 當萬用' : ""}</p>
      ${tallyHtml()}
      <div class="game-actions">
        <button type="button" class="btn btn-primary btn-block" data-act="liar-again">再來一局（${esc(session.starter)} 先喊）</button>
        <button type="button" class="btn btn-ghost btn-block" data-act="liar-setup">回規則畫面</button>
      </div>
      ${historyHtml(round, { openLine })}`;
    deps.bindMode(false);
    root.querySelector("[data-act=liar-again]").addEventListener("click", startRound);
    root.querySelector("[data-act=liar-setup]").addEventListener("click", () => {
      session.phase = "setup";
      session.round = null;
      paint();
    });
  };

  const paint = () => {
    if (session.phase === "shaking" && session.round) paintShaking();
    else if (session.phase === "handoff" && session.round) paintHandoff();
    else if (session.phase === "turn" && session.round) paintTurn();
    else if (session.phase === "reveal" && session.round?.result) paintReveal();
    else {
      session.phase = "setup";
      paintSetup();
    }
  };

  paint();
}
