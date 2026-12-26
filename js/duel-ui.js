/**
 * 連線對戰: 骰鐘吹牛, 比大小 and 骰子妞妞 on two phones (D vs GREACE, D vs MARISA).
 * The Worker's GameRoom rolls the dice and decides; this page only shows the view the
 * server sends and posts the player's moves. Live updates come over a WebSocket.
 */
import { escapeHtml, haptic } from "./games.js";
import { liarDieHtml, cupHtml } from "./liar-ui.js";
import { describeRules as describeLiarRules, formatBid, LIAR_TOTAL_DICE } from "./liar-dice.js";
import { duelStore, describeRules as describeCompareRules } from "./dice-duel.js";
import { NIUNIU_RULES, explainNiuniu } from "./niuniu.js";
import { convosFor, canOpenConvo, peerOf } from "./chat.js";
import { getGame, inviteGame, gameAction, gameSocketUrl } from "./duel-api.js";
import { createChatLive } from "./chat-live.js";
import {
  DUEL_KINDS,
  DUEL_KIND_NAMES,
  duelName,
  isMyTurn,
  defaultDraft,
  checkDraft,
  statusLine,
  revealLines,
  newerView,
} from "./duel.js";

export function createDuelViews({ view, setChrome, go, toast, getIdentity, getToken }) {
  let live = null;
  let unsubscribe = null;
  let convo = null;
  let game = null;
  let draft = null;
  let draftKey = "";
  let busy = false;
  let confirmOpen = false;
  let kindChoice = null;
  let renderToken = 0;
  let shaking = false; // 妞妞: local shake animation while the roll is on its way
  let shakeTimer = 0;
  let rulesOpen = false;

  const esc = escapeHtml;

  function stopLive() {
    unsubscribe?.();
    unsubscribe = null;
    live?.stop();
    live = null;
  }

  function leave() {
    stopLive();
    convo = null;
    game = null;
    draft = null;
    confirmOpen = false;
    busy = false;
  }

  /* ---------- #/duel : D picks who to play ---------- */
  function renderDuelIndex() {
    const identity = getIdentity();
    const mine = convosFor(identity);
    if (identity !== "D") {
      if (mine[0]) go(`/duel/${mine[0]}`, { replace: true });
      else go("/", { replace: true });
      return;
    }
    setChrome({ title: "連線對戰", back: true });
    view.innerHTML = `
      <p class="hint">選一個人，用兩支手機對戰。骰子由伺服器擲，誰都偷看不到對方的。</p>
      <div class="chat-list">
        ${mine
          .map(
            (c) => `<button type="button" class="chat-row" data-duel-open="${c}">
              <span class="chat-avatar">${esc(duelName(c).slice(0, 1))}</span>
              <span class="grow"><span class="chat-row-top"><strong>${esc(duelName(c))}</strong></span>
              <span class="chat-row-preview" data-duel-status="${c}">骰鐘吹牛・比大小・骰子妞妞</span></span>
            </button>`
          )
          .join("")}
      </div>`;
    view.querySelectorAll("[data-duel-open]").forEach((b) => b.addEventListener("click", () => go(`/duel/${b.dataset.duelOpen}`)));
    for (const c of mine) {
      getGame({ token: getToken(), convo: c })
        .then((g) => {
          const el = view.querySelector(`[data-duel-status="${c}"]`);
          if (el && g && g.status !== "none") el.textContent = `${g.kindName}・${statusLine(g)}`;
        })
        .catch(() => {});
    }
  }

  /* ---------- #/duel/:convo ---------- */
  function renderDuel(target) {
    const identity = getIdentity();
    if (!canOpenConvo(identity, target)) {
      go("/duel", { replace: true });
      return;
    }
    if (convo !== target) {
      leave();
      convo = target;
    }
    const myRender = ++renderToken;
    setChrome({ title: `對戰 ${duelName(peerOf(identity, target))}`, back: true });
    view.innerHTML = `<section class="duel-online" data-duel><p class="faint">載入中…</p></section>`;
    if (!live) {
      live = createChatLive({ urlFor: gameSocketUrl });
      unsubscribe = live.subscribe((event) => {
        if (event.type === "state" && event.convo === convo) apply(event.game);
        if (event.type === "resume" && convo) refresh();
      });
      live.start(getToken(), [target]);
    }
    refresh().then(() => {
      if (myRender === renderToken && !game) paint();
    });
  }

  async function refresh() {
    const c = convo;
    try {
      const g = await getGame({ token: getToken(), convo: c });
      if (c === convo) apply(g);
    } catch (err) {
      if (c === convo && !game) {
        const root = view.querySelector("[data-duel]");
        if (root) root.innerHTML = `<p class="faint">${esc(err?.message || "連不上伺服器。")}</p>`;
      }
    }
  }

  function apply(next) {
    const before = game;
    game = newerView(game, next);
    if (game === before) return;
    const key = `${game.id}:${game.roundNo}:${(game.bids || []).length}`;
    if (key !== draftKey) {
      draftKey = key;
      draft = null;
      confirmOpen = false;
    }
    if (before && before.status !== game.status && (game.status === "finished" || game.status === "playing")) haptic([14, 28, 14]);
    paint();
  }

  async function send(fn) {
    if (busy) return;
    busy = true;
    paint();
    try {
      const g = await fn();
      apply(g);
    } catch (err) {
      toast(err?.message || "沒有成功，請再試一次。", 2400);
      refresh();
    } finally {
      busy = false;
      paint();
    }
  }

  const duelOptions = () => {
    const s = duelStore.get();
    return { handRank: s.handRank, aceKill: s.aceKill };
  };

  const act = (action, extra = {}) =>
    send(() => gameAction({ token: getToken(), convo, action, options: getIdentity() === "D" ? duelOptions() : undefined, ...extra }));

  /* ---------- painting ---------- */
  function paint() {
    const root = view.querySelector("[data-duel]");
    if (!root || !convo) return;
    const g = game || { status: "none" };
    if (g.status === "invited") root.innerHTML = invitedHtml(g);
    else if (g.status === "playing" && g.kind === "liar") root.innerHTML = liarPlayingHtml(g);
    else if (g.status === "playing" && g.kind === "niuniu") root.innerHTML = niuniuPlayingHtml(g);
    else if (g.status === "playing") root.innerHTML = comparePlayingHtml(g);
    else if (g.status === "finished" && g.kind === "niuniu") root.innerHTML = niuniuFinishedHtml(g);
    else if (g.status === "finished") root.innerHTML = finishedHtml(g);
    else root.innerHTML = lobbyHtml(g);
    bind(root, g);
  }

  const dis = () => (busy ? "disabled" : "");

  function lobbyHtml(g) {
    const peer = duelName(peerOf(getIdentity(), convo));
    const kind = kindChoice || duelStore.get().mode || "liar";
    const ended = g.status !== "none" ? `<p class="faint duel-ended">${esc(statusLine(g))}</p>` : "";
    const rules =
      kind === "niuniu"
        ? "每人 5 顆骰子，各自搖骰。挑 3 顆湊 10 的倍數，剩下 2 顆算牛數，比誰的牛大。"
        : kind === "liar"
        ? "每人 5 顆骰，輪流喊「幾個幾點」，不信就喊「開」。規則和處罰照 D 的設定。"
        : getIdentity() === "D"
          ? `各擲三顆比大小（${describeCompareRules(duelStore.get())}）。`
          : "各擲三顆比大小，規則照 D 的設定。";
    return `
      <div class="duel-hero">${cupHtml()}<h2>和 ${esc(peer)} 連線對戰</h2><p class="faint">兩支手機各玩各的，骰子由伺服器擲。</p></div>
      ${ended}
      <div class="seg dice-mode-seg" data-seg="duelKind">
        <button type="button" data-v="liar" class="${kind === "liar" ? "on" : ""}">骰鐘吹牛</button>
        <button type="button" data-v="compare" class="${kind === "compare" ? "on" : ""}">比大小</button>
        <button type="button" data-v="niuniu" class="${kind === "niuniu" ? "on" : ""}">骰子妞妞</button>
      </div>
      <p class="hint">${esc(rules)}</p>
      ${kind === "niuniu" ? niuniuRulesHtml() : ""}
      <div class="game-actions"><button type="button" class="btn btn-primary btn-block" data-duel-act="invite" ${dis()}>🎲 邀請 ${esc(peer)}</button></div>
      <p class="faint">邀請會出現在你們的聊天室，對方點開就能加入。</p>`;
  }

  function invitedHtml(g) {
    const mineInvite = g.inviter === g.me;
    const mins = g.expiresAt ? Math.max(1, Math.ceil((g.expiresAt - Date.now()) / 60000)) : 10;
    return `
      <div class="duel-hero">${cupHtml({ shaking: !mineInvite })}<h2>${esc(statusLine(g))}</h2>
      <p class="faint">${mineInvite ? `對方 ${mins} 分鐘內沒接受，邀請就會失效。` : "接受後就開始，骰子由伺服器擲。"}</p></div>
      <div class="game-actions">
        ${
          mineInvite
            ? `<button type="button" class="btn btn-ghost btn-block" data-duel-act="cancel" ${dis()}>取消邀請</button>`
            : `<button type="button" class="btn btn-primary btn-block" data-duel-act="accept" ${dis()}>接受，開始${esc(g.kindName)}</button>
               <button type="button" class="btn btn-ghost btn-block" data-duel-act="decline" ${dis()}>這次不要</button>`
        }
      </div>`;
  }

  function historyHtml(g, openLine = "") {
    const bids = g.bids || [];
    if (!bids.length && !openLine) return "";
    const rows = bids.map((b, i) => `<li><span class="n">${i + 1}</span><b>${esc(duelName(b.by))}</b> 喊 ${esc(formatBid(b))}</li>`).join("");
    const open = openLine ? `<li class="is-open"><span class="n">開</span>${esc(openLine)}</li>` : "";
    return `<section class="liar-history"><h3>這一局的喊法</h3><ol>${rows}${open}</ol></section>`;
  }

  function tallyHtml(g) {
    if (!g.tally?.rounds) return "";
    return `<p class="liar-tally"><span>你 <b>${g.tally.me}</b> 勝</span><span class="sep">：</span><span><b>${g.tally.opp}</b> 勝 ${esc(duelName(g.opponent))}</span><span class="faint">（共 ${g.tally.rounds} 局）</span></p>`;
  }

  function liarPlayingHtml(g) {
    const opp = duelName(g.opponent);
    const bids = g.bids || [];
    const prev = bids[bids.length - 1] || null;
    const mine = isMyTurn(g);
    const bidNow = prev
      ? `<div class="liar-bid-now"><span class="label">目前</span><span class="text"><b>${esc(duelName(prev.by))}</b> 喊 ${esc(formatBid(prev))}</span></div>`
      : `<div class="liar-bid-now is-empty"><span class="label">目前</span><span class="text">還沒人喊，開局至少 ${g.settings?.minCount ?? 2} 個</span></div>`;
    let box = "";
    if (mine) {
      const d = draft || defaultDraft(g);
      draft = d;
      const check = checkDraft(g, d);
      const faces = [1, 2, 3, 4, 5, 6].map((n) => `<button type="button" data-v="${n}" class="${d.face === n ? "on" : ""}">${n}</button>`).join("");
      box = `<section class="liar-bidbox">
          <div class="liar-stepper">
            <button type="button" class="liar-step" data-duel-act="count-dec" aria-label="少一個" ${d.count <= 1 ? "disabled" : ""}>−</button>
            <div class="liar-count"><strong>${d.count}</strong><span>個</span></div>
            <button type="button" class="liar-step" data-duel-act="count-inc" aria-label="多一個" ${d.count >= LIAR_TOTAL_DICE ? "disabled" : ""}>+</button>
          </div>
          <div class="seg liar-face-seg" data-seg="duelFace" aria-label="點數">${faces}</div>
          <p class="faint liar-err">${esc(check.ok ? "" : check.error) || "&nbsp;"}</p>
          <button type="button" class="btn btn-primary btn-block" data-duel-act="bid" ${check.ok && !busy ? "" : "disabled"}>喊 ${esc(formatBid(d))}</button>
          ${
            prev
              ? `<button type="button" class="btn btn-block liar-open${confirmOpen ? " is-confirm" : ""}" data-duel-act="open" ${dis()}>${
                  confirmOpen ? `確定開 ${esc(duelName(prev.by))} 的 ${esc(formatBid(prev))}？` : `開　${esc(duelName(prev.by))} 喊的 ${esc(formatBid(prev))}`
                }</button>`
              : ""
          }
        </section>`;
    } else {
      box = `<section class="liar-wait"><p>${esc(opp)} 正在想…</p><p class="faint">輪到你時這裡會出現喊的按鈕。</p></section>`;
    }
    return `
      <div class="liar-turn duel-live">
        <p class="liar-turnbar${mine ? " is-mine" : ""}"><span class="who">${esc(mine ? "你" : opp)}</span> 的回合<span class="faint">　第 ${bids.length + 1} 手・第 ${g.roundNo} 局</span></p>
        <section class="liar-seat is-opp" aria-label="${esc(opp)} 的骰鐘">
          <div class="liar-seat-head"><b>${esc(opp)}</b><span class="faint">${g.oppDiceCount || 5} 顆在骰鐘下</span></div>
          <div class="liar-stage is-small">${cupHtml({ small: true })}</div>
        </section>
        ${bidNow}
        <section class="liar-seat is-own">
          <div class="liar-seat-head"><b>你</b><span class="faint">只有你看得到</span></div>
          <div class="liar-dice duel-own">${(g.myDice || []).map((n) => liarDieHtml(n)).join("")}</div>
        </section>
        ${box}
        <p class="faint liar-rules">${esc(describeLiarRules(g.settings || {}))}</p>
        ${historyHtml(g)}
        ${tallyHtml(g)}
        <button type="button" class="btn btn-ghost btn-block duel-leave" data-duel-act="leave" ${dis()}>離開這局</button>
      </div>`;
  }

  function diceRow(list, marks = []) {
    return `<div class="liar-dice${marks.length ? " has-marks" : ""}">${list.map((n, i) => liarDieHtml(n, marks[i] || "")).join("")}</div>`;
  }

  function comparePlayingHtml(g) {
    const opp = duelName(g.opponent);
    const me = g.myDice
      ? diceRow(g.myDice)
      : `<button type="button" class="btn btn-primary btn-block" data-duel-act="roll" ${dis()}>擲骰（三顆）</button>`;
    return `
      <div class="duel-live">
        <p class="liar-turnbar${!g.myDice ? " is-mine" : ""}">${esc(statusLine(g))}<span class="faint">　第 ${g.roundNo} 局</span></p>
        <p class="faint">${esc(describeCompareRules(g.options || {}))}</p>
        <section class="liar-seat is-opp"><div class="liar-seat-head"><b>${esc(opp)}</b><span class="faint">${g.oppRolled ? "已擲，蓋著等揭曉" : "還沒擲"}</span></div>
          <div class="liar-stage is-small">${cupHtml({ small: true, shaking: !g.oppRolled })}</div></section>
        <section class="liar-seat is-own"><div class="liar-seat-head"><b>你</b><span class="faint">${g.myDice ? "已擲" : "輪到你"}</span></div>${me}</section>
        ${tallyHtml(g)}
        <button type="button" class="btn btn-ghost btn-block duel-leave" data-duel-act="leave" ${dis()}>離開這局</button>
      </div>`;
  }

  function finishedHtml(g) {
    const r = g.result || {};
    const lines = revealLines(g);
    const won = (who) => (r.outcome === "draw" ? "" : r.winner === who ? "is-winner" : "is-loser");
    const badge = (who) => (r.outcome === "draw" ? "平" : r.winner === who ? "贏" : "輸");
    const seat = (who, label, dice, marks) => `
      <section class="liar-seat is-reveal ${won(who)}">
        <div class="liar-seat-head"><b>${esc(label)}</b><span class="liar-badge">${badge(who)}</span></div>
        ${diceRow(dice || [], marks || [])}
      </section>`;
    const strip = `<article class="result-card prize-result duel-reveal"><div class="label">開獎</div><div class="text">${lines.map((l) => esc(l)).join("<br>")}</div></article>`;
    const openLine = g.kind === "liar" && r.caller ? `${duelName(r.caller)} 喊「開」` : "";
    const legend =
      g.kind === "liar"
        ? `<p class="faint liar-legend"><span class="ldie-key is-match"></span>算進去的${r.wilds ? '<span class="ldie-key is-wild"></span>1 當萬用' : ""}</p>`
        : "";
    return `
      <div class="duel-live">
        <p class="liar-turnbar is-result">${esc(statusLine(g))}<span class="faint">　${esc(g.kindName)}・第 ${g.roundNo} 局</span></p>
        ${strip}
        ${seat(g.me, `你${g.kind === "compare" ? `　${r.myLabel || ""}` : ""}`, g.myDice, r.myMarks)}
        ${seat(g.opponent, `${duelName(g.opponent)}${g.kind === "compare" ? `　${r.oppLabel || ""}` : ""}`, g.oppDice, r.oppMarks)}
        ${legend}
        ${tallyHtml(g)}
        <div class="game-actions">
          <button type="button" class="btn btn-primary btn-block" data-duel-act="rematch" ${dis()}>再來一局</button>
          <button type="button" class="btn btn-ghost btn-block" data-duel-act="close" ${dis()}>不玩了，回聊天</button>
        </div>
        ${historyHtml(g, openLine)}
      </div>`;
  }

  function bind(root, g) {
    root.querySelectorAll("[data-nn-rules]").forEach((d) =>
      d.addEventListener("toggle", () => {
        rulesOpen = d.open;
      })
    );
    root.querySelectorAll("[data-seg=duelKind] button").forEach((b) =>
      b.addEventListener("click", () => {
        kindChoice = DUEL_KINDS.includes(b.dataset.v) ? b.dataset.v : "liar";
        haptic(6);
        paint();
      })
    );
    root.querySelectorAll("[data-seg=duelFace] button").forEach((b) =>
      b.addEventListener("click", () => {
        draft = { ...(draft || defaultDraft(g)), face: Number(b.dataset.v) };
        confirmOpen = false;
        haptic(6);
        paint();
      })
    );
    root.querySelectorAll("[data-duel-act]").forEach((b) =>
      b.addEventListener("click", () => {
        const a = b.dataset.duelAct;
        if (a === "count-dec" || a === "count-inc") {
          const d = draft || defaultDraft(g);
          draft = { ...d, count: Math.min(LIAR_TOTAL_DICE, Math.max(1, d.count + (a === "count-inc" ? 1 : -1))) };
          confirmOpen = false;
          haptic(6);
          paint();
          return;
        }
        if (a === "invite") {
          const kind = kindChoice || duelStore.get().mode || "liar";
          send(() => inviteGame({ token: getToken(), convo, kind, options: getIdentity() === "D" ? duelOptions() : undefined }));
          return;
        }
        if (a === "bid") {
          const d = draft || defaultDraft(g);
          haptic([12, 24, 12]);
          act("bid", { bid: { count: d.count, face: d.face } });
          return;
        }
        if (a === "open") {
          if (!confirmOpen) {
            confirmOpen = true;
            haptic(10);
            paint();
            return;
          }
          confirmOpen = false;
          act("open");
          return;
        }
        if (a === "close") {
          gameAction({ token: getToken(), convo, action: "leave" }).catch(() => {});
          go(`/chat/${convo}`);
          return;
        }
        if (a === "shake") {
          shake();
          return;
        }
        act(a);
      })
    );
  }

  /* ---------- 骰子妞妞 ---------- */
  function shake() {
    if (busy || shaking) return;
    shaking = true;
    haptic([10, 40, 10, 40, 18]);
    paint();
    const started = Date.now();
    send(() => gameAction({ token: getToken(), convo, action: "shake" })).finally(() => {
      // keep the shake visible for a moment even on a fast connection
      const wait = Math.max(0, 750 - (Date.now() - started));
      clearTimeout(shakeTimer);
      shakeTimer = setTimeout(() => {
        shaking = false;
        paint();
      }, wait);
    });
  }

  function niuniuRulesHtml() {
    return `<details class="nn-rules"${rulesOpen ? " open" : ""} data-nn-rules>
        <summary>骰子妞妞怎麼玩？</summary>
        <ol>${NIUNIU_RULES.map((r) => `<li>${esc(r)}</li>`).join("")}</ol>
      </details>`;
  }

  /** Five dice split into the 湊10 triple and the remaining two (or plain for 豹子 / 沒牛). */
  function niuniuHandHtml(dice, hand, { animate = false } = {}) {
    if (!dice) return "";
    const die = (i, cls) => {
      const n = dice[i];
      return liarDieHtml(n).replace('class="ldie', `class="ldie${cls ? ` ${cls}` : ""}${animate ? " nn-pop" : ""}`);
    };
    if (hand && hand.type === "niu") {
      return `<div class="nn-split">
          <div class="nn-group is-ten"><div class="nn-dice">${hand.triple.map((i) => die(i, "is-ten")).join("")}</div><span class="nn-cap">湊 10：${hand.tripleSum}</span></div>
          <div class="nn-group is-rest"><div class="nn-dice">${hand.rest.map((i) => die(i, "is-rest")).join("")}</div><span class="nn-cap">剩 ${hand.restSum}</span></div>
        </div>
        <p class="nn-label"><b>${esc(hand.label)}</b><span class="faint">${esc(explainNiuniu({ ...hand, dice }))}</span></p>`;
    }
    return `<div class="nn-dice nn-plain">${dice.map((_, i) => die(i, hand?.type === "leopard" ? "is-leopard" : "")).join("")}</div>
        ${hand ? `<p class="nn-label"><b>${esc(hand.label)}</b><span class="faint">${esc(explainNiuniu({ ...hand, dice }))}</span></p>` : ""}`;
  }

  function niuniuPlayingHtml(g) {
    const opp = duelName(g.opponent);
    const rolled = Boolean(g.myDice) && !shaking;
    const mine = shaking
      ? `<div class="liar-stage is-small nn-shaking">${cupHtml({ small: true, shaking: true })}</div><p class="faint nn-center">搖骰中…</p>`
      : rolled
        ? niuniuHandHtml(g.myDice, g.myHand, { animate: true })
        : `<button type="button" class="btn btn-primary btn-block nn-shake-btn" data-duel-act="shake" ${dis()}>🎲 搖骰（五顆）</button>`;
    return `
      <div class="duel-live nn-live">
        <p class="liar-turnbar${!rolled ? " is-mine" : ""}">${esc(shaking ? "搖骰中…" : statusLine(g))}<span class="faint">　骰子妞妞・第 ${g.roundNo} 局</span></p>
        <section class="liar-seat is-opp"><div class="liar-seat-head"><b>${esc(opp)}</b><span class="faint">${g.oppRolled ? "已搖好，蓋著等開牌" : "還沒搖"}</span></div>
          <div class="liar-stage is-small">${cupHtml({ small: true, shaking: !g.oppRolled })}</div></section>
        <section class="liar-seat is-own"><div class="liar-seat-head"><b>你</b><span class="faint">${rolled ? "只有你看得到" : "輪到你"}</span></div>${mine}</section>
        ${rolled && !g.oppRolled ? `<p class="nn-wait">等待對方搖骰…</p>` : ""}
        ${tallyHtml(g)}
        ${niuniuRulesHtml()}
        <button type="button" class="btn btn-ghost btn-block duel-leave" data-duel-act="leave" ${dis()}>離開這局</button>
      </div>`;
  }

  function niuniuFinishedHtml(g) {
    const r = g.result || {};
    const lines = revealLines(g);
    const won = (who) => (r.outcome === "draw" ? "" : r.winner === who ? "is-winner" : "is-loser");
    const badge = (who) => (r.outcome === "draw" ? "平" : r.winner === who ? "贏" : "輸");
    return `
      <div class="duel-live nn-live">
        <p class="liar-turnbar is-result">${esc(statusLine(g))}<span class="faint">　骰子妞妞・第 ${g.roundNo} 局</span></p>
        <article class="result-card prize-result duel-reveal"><div class="label">開牌</div><div class="text">${lines.map((l) => esc(l)).join("<br>")}</div></article>
        <section class="liar-seat is-reveal ${won(g.me)}">
          <div class="liar-seat-head"><b>你　${esc(r.myLabel || "")}</b><span class="liar-badge">${badge(g.me)}</span></div>
          ${niuniuHandHtml(g.myDice, g.myHand, { animate: true })}
        </section>
        <section class="liar-seat is-reveal ${won(g.opponent)}">
          <div class="liar-seat-head"><b>${esc(duelName(g.opponent))}　${esc(r.oppLabel || "")}</b><span class="liar-badge">${badge(g.opponent)}</span></div>
          ${niuniuHandHtml(g.oppDice, g.oppHand, { animate: true })}
        </section>
        ${tallyHtml(g)}
        <div class="game-actions">
          <button type="button" class="btn btn-primary btn-block" data-duel-act="rematch" ${dis()}>再來一局</button>
          <button type="button" class="btn btn-ghost btn-block" data-duel-act="close" ${dis()}>不玩了，回聊天</button>
        </div>
        ${niuniuRulesHtml()}
      </div>`;
  }

  return { renderDuelIndex, renderDuel, leave };
}
