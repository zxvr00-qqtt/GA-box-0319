/**
 * 一番賞 screens: draw (both roles), setup + reset (D only).
 * Logic lives in kuji.js; this file only paints and wires events.
 *
 * ctx = { view, setChrome, go, toast, getRole }
 * Routes (app.js): #/game/kuji  -> renderKujiDraw
 *                  #/kuji/setup -> renderKujiSetup (D only, guarded in auth.js too)
 */
import { escapeHtml, haptic } from "./games.js";
import { store, weightedPick, formatTaipei } from "./store.js";
import {
  kujiStateStore,
  TIER_KEYS,
  MAX_TIER_COUNT,
  canManage,
  drawTicket,
  freshConfig,
  transferConfig,
  isBoxFinished,
  prizeList,
  remainingTickets,
  sanitizeKujiConfig,
  syncOrder,
  tierSummary,
  toggleRedeemed,
  totalTickets,
  unredeemedCount,
  validateKujiConfig,
} from "./kuji.js";

const TIER_HUES = [44, 332, 280, 200, 160, 20, 100, 250, 352, 70, 182, 300];

function hueOf(key) {
  const i = TIER_KEYS.indexOf(key);
  return TIER_HUES[i < 0 ? 0 : i];
}

function fast() {
  return typeof window !== "undefined" && window.__GAME_HUB_TEST_FAST;
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, fast() ? Math.min(ms, 60) : ms));
}

function multiline(value) {
  return escapeHtml(value).replace(/\n/g, "<br>");
}

function tierChip(key, label) {
  return `<span class="tier-chip" style="--h:${hueOf(key)}">${escapeHtml(label || `${key}賞`)}</span>`;
}

function modalRoot() {
  return document.getElementById("modal-root");
}

function closeDialog() {
  const root = modalRoot();
  if (root) root.innerHTML = "";
}

function openDialog(html) {
  const root = modalRoot();
  root.innerHTML = html;
  root.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeDialog));
  return root;
}

export function createKujiViews(ctx) {
  const { view, setChrome, go, toast, getRole } = ctx;
  const stateStore = ctx.stateStore || kujiStateStore;
  let busy = false;

  const isD = () => canManage(getRole());

  function loadBox() {
    const config = store.getKujiConfig();
    let state = stateStore.get(config.boxId);
    const synced = syncOrder(config, state);
    if (synced !== state) {
      state = synced;
      stateStore.save(state);
    }
    return { config, state };
  }

  function saveConfig(next) {
    return store.setKujiConfig({ ...next, rev: store.getKujiConfig().rev + 1 });
  }

  function lastPrizeItems(config) {
    return store.getItemsFromPools(config.lastPrize.poolIds);
  }

  function poolNamesOf(ids) {
    const names = store
      .getPools()
      .filter((p) => ids.includes(p.id))
      .map((p) => p.name);
    return names.length ? names.join("、") : "";
  }

  /* ------------------------------------------------------------ draw */

  function lastPrizeCard(config, state, finished) {
    const last = config.lastPrize;
    const items = lastPrizeItems(config);
    let line;
    if (state.lastAward) {
      line = `<p class="kuji-last-text">${multiline(state.lastAward.content)}</p>
        <p class="faint">最後賞已經送出</p>`;
    } else if (last.mode === "open" && last.autoRandom && items.length) {
      line = `<p class="kuji-last-text">抽完最後一張時，從${escapeHtml(poolNamesOf(last.poolIds))}隨機送出</p>`;
    } else if (last.content) {
      line = `<p class="kuji-last-text">${multiline(last.content)}</p>`;
    } else {
      line = `<p class="kuji-last-text faint">${isD() ? "還沒設定內容，可以按「改內容」或「隨機抽」" : "主人還沒設定"}</p>`;
    }
    const manage =
      isD() && last.mode === "open" && !state.lastAward && !finished
        ? `<div class="kuji-last-actions">
            <button type="button" class="btn" data-act="last-edit">改內容</button>
            <button type="button" class="btn" data-act="last-random">隨機抽</button>
          </div>`
        : "";
    return `<section class="kuji-last">
      <header><span class="kuji-star">★</span><strong>最後賞</strong>
        <span class="status-chip s-settled">${last.mode === "fixed" ? "固定" : "不固定"}</span></header>
      ${line}${manage}
    </section>`;
  }

  function prizeRows(state) {
    const list = prizeList(state);
    if (!list.length) return `<p class="faint">還沒有抽到獎，點上面的籤撕開看看。</p>`;
    return `<div class="kuji-prizes">${list
      .map((item) => {
        const status = item.redeemed ? "已兌現" : "未兌現";
        const control = isD()
          ? `<button type="button" class="kuji-redeem${item.redeemed ? " on" : ""}" data-redeem="${escapeHtml(item.id)}" aria-pressed="${item.redeemed}">${status}</button>`
          : `<span class="status-chip ${item.redeemed ? "s-settled" : "s-active"}">${status}</span>`;
        return `<article class="kuji-prize${item.last ? " is-last" : ""}${item.redeemed ? " is-done" : ""}">
          ${item.last ? `<span class="tier-chip is-last">最後賞</span>` : tierChip(item.tier, item.label)}
          <div class="kuji-prize-body">
            <div>${multiline(item.content)}</div>
            <small>${escapeHtml(formatTaipei(item.at))}</small>
          </div>
          ${control}
        </article>`;
      })
      .join("")}</div>`;
  }

  function renderKujiDraw() {
    closeDialog();
    busy = false;
    const d = isD();
    setChrome({
      title: "一番賞",
      subtitle: "抽籤，抽到什麼就是什麼",
      back: true,
      extraLabel: d ? "設定" : undefined,
      onExtra: d ? () => go("/kuji/setup") : null,
    });
    const { config, state } = loadBox();
    const left = remainingTickets(config, state);
    const summary = tierSummary(config, state);
    const total = left.length + state.drawn.length;
    const finished = isBoxFinished(config, state) && total > 0;
    const pct = total ? Math.round((left.length / total) * 100) : 0;

    if (!total) {
      view.innerHTML = `<div class="empty">還沒有設定賞級。${d ? "" : "請 D 先設定並發布，再按「更新題庫」。"}</div>
        ${d ? `<button type="button" class="btn btn-primary btn-block" data-act="setup">前往設定</button>` : ""}`;
      view.querySelector("[data-act=setup]")?.addEventListener("click", () => go("/kuji/setup"));
      return;
    }

    const boardHtml = finished
      ? `<section class="kuji-done">
          <h3>這一套抽完了</h3>
          <p>${state.lastAward ? "最後賞也送出去了。" : "所有籤都撕開了。"}</p>
          ${
            d
              ? `<button type="button" class="btn btn-primary btn-block" data-act="reset">重置，開新的一套</button>`
              : `<p class="faint">等 D 開新的一套，再按「更新題庫」。</p>`
          }
        </section>`
      : `<h3 class="section-title">點一張撕開</h3>
        <div class="kuji-grid" data-grid>${state.order
          .map(
            (id, i) => `<button type="button" class="kuji-ticket" data-ticket="${escapeHtml(id)}" aria-label="第 ${i + 1} 張籤">
              <span class="kt-star">★</span><span class="kt-no">${i + 1}</span></button>`
          )
          .join("")}</div>`;

    view.innerHTML = `
      <section class="kuji-summary">
        <div class="kuji-remain"><span>剩餘</span><strong data-left>${left.length}</strong><span>/ ${total} 張</span></div>
        <div class="meter"><span style="width:${pct}%"></span></div>
        <div class="kuji-tiers">${summary
          .map(
            (s) => `<span class="kuji-tier-chip${s.left === 0 ? " is-empty" : ""}" style="--h:${hueOf(s.key)}">
              <b>${s.key}賞</b> ${s.left}/${s.total}</span>`
          )
          .join("")}</div>
      </section>
      ${lastPrizeCard(config, state, finished)}
      ${boardHtml}
      <h3 class="section-title">抽到的獎${state.drawn.length || state.lastAward ? `（${prizeList(state).length}・未兌現 ${unredeemedCount(state)}）` : ""}</h3>
      ${prizeRows(state)}
      ${d && !finished ? `<div class="stack kuji-d-actions"><button type="button" class="btn btn-block" data-act="reset">提前重置</button></div>` : ""}`;

    view.querySelectorAll("[data-ticket]").forEach((btn) => {
      btn.addEventListener("click", () => tear(btn));
    });
    view.querySelector("[data-act=reset]")?.addEventListener("click", openResetDialog);
    view.querySelector("[data-act=last-edit]")?.addEventListener("click", openLastEdit);
    view.querySelector("[data-act=last-random]")?.addEventListener("click", randomLastPrize);
    view.querySelectorAll("[data-redeem]").forEach((btn) => {
      btn.addEventListener("click", () => {
        try {
          const current = loadBox();
          stateStore.save(toggleRedeemed(current.state, btn.dataset.redeem, { role: getRole() }));
          haptic(8);
          renderKujiDraw();
        } catch (err) {
          toast(err.message || "無法標記");
        }
      });
    });
  }

  async function tear(btn) {
    if (busy) return;
    busy = true;
    view.querySelectorAll("[data-ticket]").forEach((el) => {
      el.disabled = true;
    });
    const { config, state } = loadBox();
    let result;
    try {
      result = drawTicket(config, state, btn.dataset.ticket, { lastPrizeItems: lastPrizeItems(config) });
    } catch (err) {
      toast(err.message || "抽不到這張");
      renderKujiDraw();
      return;
    }
    stateStore.save(result.state);
    store.addHistory({
      gameId: "kuji",
      gameName: "一番賞",
      text: `${result.ticket.tier}賞：${result.ticket.content}`,
      poolNames: [],
      poolLabel: "",
    });
    if (result.lastAward) {
      store.addHistory({ gameId: "kuji", gameName: "一番賞", text: `最後賞：${result.lastAward.content}`, poolNames: [], poolLabel: "" });
    }
    haptic([8, 30, 20, 40]);
    btn.classList.add("is-tearing");
    await wait(620);
    await showReveal({
      key: result.ticket.tier,
      label: `${result.ticket.tier}賞`,
      content: result.ticket.content,
      left: remainingTickets(config, result.state).length,
      special: false,
    });
    if (result.lastAward) {
      haptic([16, 40, 24, 60]);
      await showReveal({ key: "", label: "最後賞", content: result.lastAward.content, left: 0, special: true });
    }
    renderKujiDraw();
  }

  function showReveal({ key, label, content, left, special }) {
    return new Promise((resolve) => {
      const root = openDialog(`
        <div class="backdrop"></div>
        <div class="kuji-reveal" role="dialog" aria-modal="true" aria-label="${escapeHtml(label)}">
          <div class="kr-card${special ? " is-special" : ""}" style="--h:${special ? 46 : hueOf(key)}">
            <div class="kr-tier">${escapeHtml(label)}</div>
            <div class="kr-content">${multiline(content)}</div>
            <div class="kr-note">${special ? "最後一張也撕開了，最後賞送你" : left > 0 ? `還剩 ${left} 張` : "這是最後一張"}</div>
          </div>
          <button type="button" class="btn btn-primary btn-block" data-take>${special ? "收下最後賞" : "收下"}</button>
        </div>`);
      root.querySelector("[data-take]").addEventListener("click", () => {
        closeDialog();
        resolve();
      });
    });
  }

  function openLastEdit() {
    if (!isD()) return;
    const { config } = loadBox();
    const root = openDialog(`
      <div class="backdrop" data-close></div>
      <div class="dialog" role="dialog" aria-modal="true">
        <h2>改最後賞內容</h2>
        <p>這一套抽完之前都可以改。改完要到「主人模式」發布，mitive 按「更新題庫」才會看到。</p>
        <div class="field"><input type="text" id="kl-edit" maxlength="300" value="${escapeHtml(config.lastPrize.content)}" /></div>
        <div class="stack">
          <button type="button" class="btn btn-primary btn-block" data-save>儲存</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
        </div>
      </div>`);
    root.querySelector("[data-save]").addEventListener("click", () => {
      const value = root.querySelector("#kl-edit").value.trim();
      saveConfig({ ...config, lastPrize: { ...config.lastPrize, content: value } });
      closeDialog();
      toast("已更新最後賞，記得發布");
      renderKujiDraw();
    });
  }

  function randomLastPrize() {
    if (!isD()) return;
    const { config } = loadBox();
    const items = lastPrizeItems(config);
    if (!items.length) {
      toast("請先到「設定」勾選最後賞要抽的題庫", 2600);
      return;
    }
    const picked = weightedPick(items);
    saveConfig({ ...config, lastPrize: { ...config.lastPrize, content: picked.text } });
    haptic(12);
    toast(`最後賞抽到：${picked.text}（記得發布）`, 2600);
    renderKujiDraw();
  }

  /* ------------------------------------------------------------ reset */

  function summarizeLeft(config, state) {
    const parts = tierSummary(config, state)
      .filter((s) => s.left > 0)
      .map((s) => `${s.key}賞 ${s.left}`);
    return parts.join("、");
  }

  function openResetDialog() {
    if (!isD()) return;
    const { config, state } = loadBox();
    const left = remainingTickets(config, state).length;
    const canTransfer = left > 0;
    let mode = canTransfer ? "transfer" : "fresh";
    const root = openDialog(`
      <div class="backdrop" data-close></div>
      <div class="dialog kuji-reset" role="dialog" aria-modal="true" aria-labelledby="kr-title">
        <h2 id="kr-title">重置這一套？</h2>
        <p>已抽 ${state.drawn.length} 張，還剩 ${left} 張沒抽。重置後會開新的一套，目前的抽獎進度會清掉。</p>
        <div class="kuji-opts" role="radiogroup" aria-label="未抽到的籤">
          <button type="button" class="kuji-opt${mode === "transfer" ? " on" : ""}" role="radio" aria-checked="${mode === "transfer"}" data-opt="transfer" ${canTransfer ? "" : "disabled"}>
            <strong>未抽到的直接轉移到新的一套</strong>
            <small>${canTransfer ? `新的一套從剩下的 ${escapeHtml(summarizeLeft(config, state))} 開始，之後還能調整、加張數` : "已經沒有剩下的籤"}</small>
          </button>
          <button type="button" class="kuji-opt${mode === "fresh" ? " on" : ""}" role="radio" aria-checked="${mode === "fresh"}" data-opt="fresh">
            <strong>不轉移，用已存的設定重開</strong>
            <small>回到設定裡的完整張數，共 ${totalTickets(config)} 張</small>
          </button>
        </div>
        <p class="faint">重置後要到「主人模式」發布，mitive 按「更新題庫」才會拿到新的一套。</p>
        <div class="stack">
          <button type="button" class="btn btn-danger btn-block" data-ok>重置</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
        </div>
      </div>`);
    root.querySelectorAll("[data-opt]").forEach((opt) => {
      opt.addEventListener("click", () => {
        if (opt.disabled) return;
        mode = opt.dataset.opt;
        root.querySelectorAll("[data-opt]").forEach((o) => {
          const on = o === opt;
          o.classList.toggle("on", on);
          o.setAttribute("aria-checked", String(on));
        });
      });
    });
    root.querySelector("[data-ok]").addEventListener("click", () => {
      const current = loadBox();
      const next = mode === "transfer" ? transferConfig(current.config, current.state) : freshConfig(current.config);
      store.setKujiConfig(next);
      closeDialog();
      haptic([10, 20, 10]);
      if (mode === "transfer") {
        toast(`已轉移 ${next.tiers.reduce((n, t) => n + (t.enabled ? t.count : 0), 0)} 張，可以調整後儲存`, 2600);
        go("/kuji/setup");
      } else {
        toast("已重置，從完整張數重新開始");
        go("/game/kuji");
      }
    });
  }

  /* ------------------------------------------------------------ setup (D) */

  function tierCard(tier) {
    const hue = hueOf(tier.key);
    const head = `<label class="kuji-tier-toggle">
        <input type="checkbox" data-f="enabled" ${tier.enabled ? "checked" : ""} />
        <span class="tier-chip" style="--h:${hue}">${tier.key}賞</span>
      </label>`;
    if (!tier.enabled) return `<section class="kuji-tier" data-tier="${tier.key}">${head}</section>`;
    return `<section class="kuji-tier on" data-tier="${tier.key}">
      <div class="kuji-tier-head">${head}
        <div class="stepper">
          <button type="button" data-step="-1" aria-label="${tier.key}賞少一張">−</button>
          <input type="number" inputmode="numeric" data-f="count" min="0" max="${MAX_TIER_COUNT}" value="${tier.count}" aria-label="${tier.key}賞張數" />
          <button type="button" data-step="1" aria-label="${tier.key}賞多一張">＋</button>
          <span class="faint">張</span>
        </div>
      </div>
      <input type="text" data-f="content" maxlength="200" placeholder="這一級的獎項內容" value="${escapeHtml(tier.content)}" />
      <details class="kuji-items" ${tier.items.length ? "open" : ""}>
        <summary>每張不同內容（選填）</summary>
        <textarea data-f="items" rows="3" placeholder="一行一張：第 1 行是第 1 張，空白行用上面的通用內容">${escapeHtml(tier.items.join("\n"))}</textarea>
      </details>
    </section>`;
  }

  function renderKujiSetup() {
    closeDialog();
    if (!isD()) {
      go("/game/kuji", { replace: true });
      return;
    }
    setChrome({ title: "一番賞設定", subtitle: "只有 D 可以改", back: true });
    const saved = store.getKujiConfig();
    const state = stateStore.get(saved.boxId);
    let draft = sanitizeKujiConfig(JSON.parse(JSON.stringify(saved)));
    const progress = remainingTickets(saved, state).length;

    const readDraft = () => {
      view.querySelectorAll(".kuji-tier").forEach((card) => {
        const tier = draft.tiers.find((t) => t.key === card.dataset.tier);
        if (!tier) return;
        tier.enabled = card.querySelector("[data-f=enabled]").checked;
        const count = card.querySelector("[data-f=count]");
        if (count) tier.count = Math.min(MAX_TIER_COUNT, Math.max(0, Number.parseInt(count.value, 10) || 0));
        const content = card.querySelector("[data-f=content]");
        if (content) tier.content = content.value.trim();
        const items = card.querySelector("[data-f=items]");
        if (items) tier.items = items.value.split("\n").map((line) => line.trim());
      });
      const lp = draft.lastPrize;
      const content = view.querySelector("#kl-content");
      if (content) lp.content = content.value.trim();
      const auto = view.querySelector("#kl-auto");
      if (auto) lp.autoRandom = auto.checked;
      const pools = [...view.querySelectorAll("[data-kl-pool]")];
      if (pools.length) lp.poolIds = pools.filter((el) => el.checked).map((el) => el.value);
    };

    const paint = () => {
      const lp = draft.lastPrize;
      const open = lp.mode === "open";
      const pools = store.getPools();
      const total = draft.tiers.reduce((n, t) => n + (t.enabled ? t.count : 0), 0);
      const on = draft.tiers.filter((t) => t.enabled && t.count > 0).length;
      view.innerHTML = `
        <p class="hint">選要用的賞級（A～L），設定每一級的張數和內容。<span data-total>共 ${total} 張、${on} 級。</span></p>
        <p class="faint">${
          progress < totalTickets(saved) || state.drawn.length
            ? `這一套已抽 ${state.drawn.length} 張、還剩 ${progress} 張。儲存後會接著抽，剩餘張數依新的設定計算。`
            : "這一套還沒有人抽過。"
        }</p>
        <div class="kuji-tier-list">${draft.tiers.map(tierCard).join("")}</div>
        <section class="kuji-last-setup">
          <h3 class="section-title">最後賞</h3>
          <p class="faint">抽完最後一張籤時一併送出。</p>
          <div class="seg" data-seg="lastMode">
            <button type="button" data-v="fixed" class="${open ? "" : "on"}">固定</button>
            <button type="button" data-v="open" class="${open ? "on" : ""}">不固定</button>
          </div>
          <div class="field">
            <label for="kl-content">${open ? "目前內容（可隨時改，也可以按隨機抽）" : "固定內容"}</label>
            <input type="text" id="kl-content" maxlength="300" placeholder="最後賞的內容" value="${escapeHtml(lp.content)}" />
          </div>
          ${
            open
              ? `<div class="field">
                  <div class="field-label">隨機抽的題庫（可複選）</div>
                  <div class="check-list">${
                    pools.length
                      ? pools
                          .map(
                            (p) => `<label class="check-row">
                              <input type="checkbox" data-kl-pool value="${escapeHtml(p.id)}" ${lp.poolIds.includes(p.id) ? "checked" : ""} />
                              <span>${escapeHtml(p.name)}</span><small>${p.items.length} 則</small></label>`
                          )
                          .join("")
                      : `<div class="empty">還沒有題庫，請先到「題庫管理」新增。</div>`
                  }</div>
                </div>
                <button type="button" class="btn btn-block" data-act="setup-random">隨機抽一個放進內容</button>
                <label class="check-row solo">
                  <input type="checkbox" id="kl-auto" ${lp.autoRandom ? "checked" : ""} />
                  <span>抽到最後一張時自動隨機抽</span>
                </label>`
              : ""
          }
        </section>
        <p class="bet-error" data-error role="alert"></p>
        <div class="stack">
          <button type="button" class="btn btn-primary btn-block" data-act="save">儲存</button>
          <button type="button" class="btn btn-block" data-act="save-publish">儲存，再去發布</button>
          <button type="button" class="btn btn-danger btn-block" data-act="reset">提前重置這一套</button>
        </div>
        <p class="faint">儲存後，到「主人模式」按「發布題庫」，mitive 按「更新題庫」就會拿到這份設定。同一套（編號沒變）會保留她已經抽的進度。</p>`;
      bind();
    };

    const refreshTotal = () => {
      readDraft();
      const total = draft.tiers.reduce((n, t) => n + (t.enabled ? t.count : 0), 0);
      const on = draft.tiers.filter((t) => t.enabled && t.count > 0).length;
      const el = view.querySelector("[data-total]");
      if (el) el.textContent = `共 ${total} 張、${on} 級。`;
    };

    const save = (then) => {
      readDraft();
      const clean = sanitizeKujiConfig(draft);
      const problem = validateKujiConfig(clean);
      const errorEl = view.querySelector("[data-error]");
      if (problem) {
        errorEl.textContent = problem;
        errorEl.scrollIntoView({ block: "center", behavior: fast() ? "auto" : "smooth" });
        return;
      }
      errorEl.textContent = "";
      saveConfig(clean);
      haptic(10);
      if (then === "publish") {
        toast("已儲存，接著到主人模式發布");
        go("/owner");
      } else {
        toast("已儲存。要讓 mitive 拿到，請到主人模式發布", 2800);
        go("/game/kuji");
      }
    };

    function bind() {
      view.querySelectorAll("[data-f=enabled]").forEach((box) => {
        box.addEventListener("change", () => {
          readDraft();
          const tier = draft.tiers.find((t) => t.key === box.closest(".kuji-tier").dataset.tier);
          if (tier.enabled && tier.count === 0) tier.count = 1;
          paint();
        });
      });
      view.querySelectorAll("[data-step]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const input = btn.closest(".stepper").querySelector("[data-f=count]");
          const next = Math.min(MAX_TIER_COUNT, Math.max(0, (Number.parseInt(input.value, 10) || 0) + Number(btn.dataset.step)));
          input.value = String(next);
          refreshTotal();
        });
      });
      view.querySelectorAll("[data-f=count]").forEach((input) => input.addEventListener("input", refreshTotal));
      view.querySelectorAll("[data-seg=lastMode] button").forEach((btn) => {
        btn.addEventListener("click", () => {
          readDraft();
          draft.lastPrize.mode = btn.dataset.v === "open" ? "open" : "fixed";
          paint();
        });
      });
      view.querySelector("[data-act=setup-random]")?.addEventListener("click", () => {
        readDraft();
        const items = store.getItemsFromPools(draft.lastPrize.poolIds);
        if (!items.length) {
          toast("請先勾選要抽的題庫", 2200);
          return;
        }
        draft.lastPrize.content = weightedPick(items).text;
        haptic(10);
        paint();
      });
      view.querySelector("[data-act=save]").addEventListener("click", () => save());
      view.querySelector("[data-act=save-publish]").addEventListener("click", () => save("publish"));
      view.querySelector("[data-act=reset]").addEventListener("click", openResetDialog);
    }

    paint();
  }

  return { renderKujiDraw, renderKujiSetup, openResetDialog };
}
