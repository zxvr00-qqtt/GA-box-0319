import { escapeHtml, haptic } from "./games.js";
import { weightedPick } from "./store.js";
import { mitiveSeatName } from "./auth.js";

/** What the second seat is called on screen: the player D is dealing with. */
const seatName = (who) => (who === "mitive" ? mitiveSeatName() : who);
import {
  betStore,
  betStatus,
  sortBets,
  createBet,
  settleBet,
  canSettle,
  needsLoserDraw,
  describeResult,
  loserOf,
  winnerFromRoll,
  canRaise,
  addRaise,
  canRematch,
  rematchFields,
  templateFromBet,
  betFromTemplate,
  computeStats,
  resetBigPunishment,
  newlyTriggered,
  formatBetCopy,
  DRAW_RULES,
  STATUS,
} from "./bets.js";

const DICE = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

function pad(n) {
  return String(n).padStart(2, "0");
}

function toLocalInput(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

export function createBetViews(ctx) {
  const { view, setChrome, go, toast, confirm, notice, getRole, copyText, formatTaipei, poolStore } = ctx;

  const chip = (status) => `<span class="status-chip s-${status}">${escapeHtml(STATUS[status])}</span>`;

  const row = (label, value) =>
    value ? `<div class="kv"><span class="k">${escapeHtml(label)}</span><span class="v">${multiline(value)}</span></div>` : "";

  function stakeSummary(bet) {
    if (bet.result) return describeResult(bet.result);
    const parts = [];
    if (bet.loserDoes) parts.push(`輸家：${bet.loserDoes}`);
    else if (bet.loserPoolIds.length) parts.push("輸家：判定時從題庫抽");
    if (bet.winnerGets) parts.push(`贏家：${bet.winnerGets}`);
    return parts.join("　") || "未填賭注";
  }

  /* ---------------- list ---------------- */
  function renderBetList() {
    setChrome({ title: "對賭", subtitle: `D 與 ${seatName("mitive")} 的賭約`, back: true });
    const role = getRole();
    const data = betStore.get();
    const now = Date.now();
    const bets = sortBets(data.bets, now);
    const isD = canSettle(role);
    const templates = isD
      ? data.templates
          .map(
            (tpl) =>
              `<button type="button" class="tpl-chip" data-tpl="${escapeHtml(tpl.id)}">一鍵開局：${escapeHtml(tpl.name)}</button>`
          )
          .join("")
      : "";
    view.innerHTML = `
      <div class="bet-actions">
        <button type="button" class="btn btn-primary" data-act="new">新增賭約</button>
        <button type="button" class="btn" data-act="stats">戰績</button>
        ${isD ? '<button type="button" class="btn" data-act="manage">設定與範本</button>' : ""}
      </div>
      ${templates ? `<div class="tpl-row" aria-label="賭約範本">${templates}</div>` : ""}
      ${
        bets.length
          ? `<div class="bet-list">${bets
              .map((bet) => {
                const status = betStatus(bet, now);
                return `<button type="button" class="bet-card" data-id="${escapeHtml(bet.id)}">
                  <span class="bet-card-top">${chip(status)}<span class="bet-when">${
                    bet.result ? `結算 ${escapeHtml(formatTaipei(bet.result.settledAt))}` : `期限 ${escapeHtml(formatTaipei(bet.deadline))}`
                  }</span></span>
                  <strong class="bet-title">${escapeHtml(bet.title)}</strong>
                  <span class="bet-sub">${escapeHtml(stakeSummary(bet))}</span>
                </button>`;
              })
              .join("")}</div>`
          : `<div class="empty">還沒有賭約。按「新增賭約」開第一局。</div>`
      }`;
    view.querySelector("[data-act=new]").addEventListener("click", () => go("/bets/new"));
    view.querySelector("[data-act=stats]").addEventListener("click", () => go("/bets/stats"));
    view.querySelector("[data-act=manage]")?.addEventListener("click", () => go("/bets/manage"));
    view.querySelectorAll("[data-id]").forEach((btn) => btn.addEventListener("click", () => go(`/bets/${btn.dataset.id}`)));
    view.querySelectorAll("[data-tpl]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const tpl = betStore.get().templates.find((t) => t.id === btn.dataset.tpl);
        if (!tpl) return;
        try {
          const bet = betFromTemplate(tpl, { role: getRole() });
          betStore.addBet(bet);
          haptic(12);
          toast("已用範本開局");
          go(`/bets/${bet.id}`, { replace: true });
        } catch (err) {
          toast(err.message || "開局失敗");
        }
      })
    );
  }

  /* ---------------- new bet form ---------------- */
  function renderBetNew({ rematchOf = null } = {}) {
    const role = getRole();
    let prefill = {};
    let origin = null;
    if (rematchOf) {
      origin = betStore.getBet(rematchOf);
      if (!origin || !canRematch(origin)) {
        go("/bets", { replace: true });
        return;
      }
      prefill = rematchFields(origin);
    }
    setChrome({ title: rematchOf ? "雙倍或免除" : "新增賭約", back: true });
    const pools = poolStore.getPools();
    const isD = canSettle(role);
    const val = (key) => escapeHtml(prefill[key] || "");
    const deadline = toLocalInput(Date.now() + 24 * 3600 * 1000);
    const rule = prefill.drawRule || "none";
    view.innerHTML = `
      <form id="bet-form" class="bet-form" autocomplete="off">
        ${origin ? `<p class="hint">接續自「${escapeHtml(origin.title.replace(/^雙倍或免除｜/, ""))}」。輸家翻盤就免除，再輸就雙倍；內容都可以再改。</p>` : ""}
        <div class="field"><label for="bf-title">主題</label>
          <input id="bf-title" type="text" maxlength="120" placeholder="例如：這週練臀能不能全做完" value="${val("title")}" /></div>
        <div class="field-pair">
          <div class="field"><label for="bf-sided">D 押</label>
            <input id="bf-sided" type="text" maxlength="200" placeholder="例如：做得完" value="${val("sideD")}" /></div>
          <div class="field"><label for="bf-sidem">${escapeHtml(seatName("mitive"))} 押</label>
            <input id="bf-sidem" type="text" maxlength="200" placeholder="例如：做不完" value="${val("sideM")}" /></div>
        </div>
        <div class="field"><label for="bf-win">贏的條件（D 贏）</label>
          <textarea id="bf-win" rows="2" maxlength="600" placeholder="怎樣算 D 贏">${val("winCondition")}</textarea></div>
        <div class="field"><label for="bf-lose">輸的條件（D 輸，也就是 ${escapeHtml(seatName("mitive"))} 贏）</label>
          <textarea id="bf-lose" rows="2" maxlength="600" placeholder="怎樣算 D 輸">${val("loseCondition")}</textarea></div>
        <div class="field"><label for="bf-draw">平手條件</label>
          <textarea id="bf-draw" rows="2" maxlength="600" placeholder="例如：剛好達標，或雙方都沒做到">${val("drawCondition")}</textarea></div>
        <div class="field"><div class="field-label">平手怎麼處理</div>
          <div class="seg" data-seg="drawRule">
            ${Object.entries(DRAW_RULES)
              .map(([key, label]) => `<button type="button" data-v="${key}" class="${rule === key ? "on" : ""}">${escapeHtml(label)}</button>`)
              .join("")}
          </div></div>
        <div class="field"><label for="bf-winget">贏家得到</label>
          <input id="bf-winget" type="text" maxlength="300" placeholder="例如：免做一次訓練" value="${val("winnerGets")}" /></div>
        <div class="field"><label for="bf-lose-do">輸家要做</label>
          <input id="bf-lose-do" type="text" maxlength="300" placeholder="例如：深蹲 50 下" value="${val("loserDoes")}" /></div>
        <div class="field"><div class="field-label">也可以在判定時，從題庫替輸家抽一項（可複選）</div>
          <div class="check-list" data-pools>
            ${pools
              .map(
                (pool) => `<label class="check-row"><input type="checkbox" value="${escapeHtml(pool.id)}" ${
                  (prefill.loserPoolIds || []).includes(pool.id) ? "checked" : ""
                } /><span>${escapeHtml(pool.name)}</span><small>${pool.items.length} 則</small></label>`
              )
              .join("")}
          </div></div>
        <div class="field"><label for="bf-evidence">證據（要怎麼證明）</label>
          <input id="bf-evidence" type="text" maxlength="300" placeholder="例如：傳計時截圖或影片" value="${val("evidence")}" /></div>
        <div class="field"><label for="bf-deadline">期限</label>
          <input id="bf-deadline" type="datetime-local" value="${deadline}" /></div>
        ${
          isD
            ? `<label class="check-row solo"><input id="bf-template" type="checkbox" /><span>同時存成範本</span></label>`
            : ""
        }
        <p class="bet-error" data-error></p>
        <div class="stack">
          <button type="submit" class="btn btn-primary btn-block">開局</button>
          <button type="button" class="btn btn-ghost btn-block" data-act="cancel">取消</button>
        </div>
      </form>`;
    let drawRule = rule;
    view.querySelectorAll("[data-seg=drawRule] button").forEach((btn) =>
      btn.addEventListener("click", () => {
        drawRule = btn.dataset.v;
        view.querySelectorAll("[data-seg=drawRule] button").forEach((b) => b.classList.toggle("on", b === btn));
      })
    );
    view.querySelector("[data-act=cancel]").addEventListener("click", () => go("/bets", { replace: true }));
    view.querySelector("#bet-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const get = (id) => view.querySelector(id).value;
      const deadlineMs = new Date(get("#bf-deadline")).getTime();
      try {
        const bet = createBet(
          {
            title: get("#bf-title"),
            sideD: get("#bf-sided"),
            sideM: get("#bf-sidem"),
            winCondition: get("#bf-win"),
            loseCondition: get("#bf-lose"),
            drawCondition: get("#bf-draw"),
            drawRule,
            winnerGets: get("#bf-winget"),
            loserDoes: get("#bf-lose-do"),
            loserPoolIds: [...view.querySelectorAll("[data-pools] input:checked")].map((el) => el.value),
            evidence: get("#bf-evidence"),
            deadline: Number.isFinite(deadlineMs) ? deadlineMs : 0,
            linkedFrom: origin ? origin.id : null,
          },
          { role }
        );
        betStore.addBet(bet);
        if (origin) betStore.updateBet({ ...betStore.getBet(origin.id), rematchId: bet.id });
        if (isD && view.querySelector("#bf-template")?.checked) betStore.addTemplate(templateFromBet(bet));
        haptic(14);
        toast("賭約已開局");
        go(`/bets/${bet.id}`, { replace: true });
      } catch (err) {
        view.querySelector("[data-error]").textContent = err.message || "開局失敗";
      }
    });
  }

  /* ---------------- detail ---------------- */
  function renderBetDetail(id) {
    const bet = betStore.getBet(id);
    if (!bet) {
      setChrome({ title: "賭約", back: true });
      view.innerHTML = `<div class="empty">找不到這個賭約。</div>`;
      return;
    }
    const role = getRole();
    const isD = canSettle(role);
    const now = Date.now();
    const status = betStatus(bet, now);
    setChrome({ title: "賭約", subtitle: STATUS[status], back: true });
    const origin = bet.linkedFrom ? betStore.getBet(bet.linkedFrom) : null;
    const rematch = bet.rematchId ? betStore.getBet(bet.rematchId) : null;
    const loser = loserOf(bet.result);
    const draw = bet.result && bet.result.outcome === "draw";

    let resultHtml = "";
    if (bet.result) {
      const lines = [];
      if (loser) {
        lines.push(`輸家 <strong>${escapeHtml(loser)}</strong> 要做：${escapeHtml(bet.loserDoes || "（沒有寫）")}`);
        if (bet.result.loserTask) lines.push(`抽到的處罰：<strong>${escapeHtml(bet.result.loserTask)}</strong>`);
        if (bet.winnerGets) lines.push(`贏家 <strong>${escapeHtml(bet.result.winner)}</strong> 得到：${escapeHtml(bet.winnerGets)}`);
      } else if (draw && bet.drawRule === "both") {
        lines.push(`雙方都要做：${escapeHtml(bet.loserDoes || "（沒有寫）")}`);
        if (bet.result.loserTask) lines.push(`抽到的處罰：<strong>${escapeHtml(bet.result.loserTask)}</strong>`);
      } else {
        lines.push("雙方都免，這局不用執行。");
      }
      if (bet.raise) lines.push(`加注（${escapeHtml(bet.raise.by)}）：${escapeHtml(bet.raise.text)}`);
      resultHtml = `<section class="bet-result">
          <div class="bet-result-head">結果：${escapeHtml(describeResult(bet.result))}</div>
          ${lines.map((line) => `<p>${line}</p>`).join("")}
          <p class="faint">由 D 於 ${escapeHtml(formatTaipei(bet.result.settledAt))} 判定</p>
        </section>`;
    }

    const deadlineNote =
      status === "settled" ? "" : status === "expired" ? "（已過期，等 D 判定）" : "";
    view.innerHTML = `
      <article class="bet-detail">
        <div class="bet-detail-head">${chip(status)}<span class="faint">${escapeHtml(bet.createdBy)} 於 ${escapeHtml(
          formatTaipei(bet.createdAt)
        )} 開局</span></div>
        <h2 class="bet-detail-title">${escapeHtml(bet.title)}</h2>
        ${origin ? `<button type="button" class="linkish bet-link" data-open="${escapeHtml(origin.id)}">接續自：${escapeHtml(origin.title)}</button>` : ""}
        <section class="bet-block">
          ${row("D 押", bet.sideD)}${row(`${seatName("mitive")} 押`, bet.sideM)}
        </section>
        <section class="bet-block">
          ${row("贏的條件（D 贏）", bet.winCondition)}${row("輸的條件（D 輸）", bet.loseCondition)}
          ${row("平手條件", bet.drawCondition)}${row("平手處理", DRAW_RULES[bet.drawRule])}
        </section>
        <section class="bet-block">
          ${row("贏家得到", bet.winnerGets)}${row("輸家要做", bet.loserDoes)}
          ${bet.loserPoolIds.length ? row("題庫抽處罰", `判定時從「${poolStore.getPools().filter((p) => bet.loserPoolIds.includes(p.id)).map((p) => p.name).join("、") || "已刪除的題庫"}」抽一項`) : ""}
          ${bet.raise ? row(`加注（${bet.raise.by}）`, bet.raise.text) : ""}
        </section>
        <section class="bet-block">
          ${row("證據", bet.evidence)}${row("期限", `${formatTaipei(bet.deadline)}${deadlineNote}`)}
        </section>
        ${resultHtml}
        <div data-reveal></div>
        <div class="bet-buttons" data-actions>
          ${
            !bet.result
              ? isD
                ? `<div class="settle-row" role="group" aria-label="判定結果">
                    <button type="button" class="btn btn-primary" data-settle="D">D 贏</button>
                    <button type="button" class="btn btn-primary" data-settle="mitive">${escapeHtml(seatName("mitive"))} 贏</button>
                    <button type="button" class="btn" data-settle="draw">平手</button>
                  </div>`
                : `<p class="bet-note">結果由 D 判定，這裡只能查看。</p>`
              : ""
          }
          ${canRaise(bet) ? `<button type="button" class="btn btn-block" data-act="raise">加注</button>` : ""}
          <form class="raise-form" data-raise-form hidden>
            <input type="text" maxlength="300" placeholder="要加什麼賭注？" data-raise-input />
            <button type="submit" class="btn btn-primary">送出</button>
          </form>
          ${canRematch(bet) ? `<button type="button" class="btn btn-block" data-act="rematch">雙倍或免除</button>` : ""}
          ${rematch ? `<button type="button" class="btn btn-block" data-open="${escapeHtml(rematch.id)}">查看接續賭約</button>` : ""}
          <button type="button" class="btn btn-block" data-act="copy">複製賭約</button>
          ${isD ? `<button type="button" class="btn btn-block" data-act="template">存成範本</button>
          <button type="button" class="btn btn-danger btn-block" data-act="delete">刪除賭約</button>` : ""}
        </div>
      </article>`;

    view.querySelectorAll("[data-open]").forEach((el) => el.addEventListener("click", () => go(`/bets/${el.dataset.open}`)));
    view.querySelector("[data-act=copy]").addEventListener("click", () => copyText(formatBetCopy(bet, { formatTime: formatTaipei, now })));
    view.querySelector("[data-act=rematch]")?.addEventListener("click", () => go(`/bets/rematch/${bet.id}`));

    const raiseBtn = view.querySelector("[data-act=raise]");
    const raiseForm = view.querySelector("[data-raise-form]");
    raiseBtn?.addEventListener("click", () => {
      raiseForm.hidden = !raiseForm.hidden;
      if (!raiseForm.hidden) raiseForm.querySelector("input").focus();
    });
    raiseForm.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        const next = addRaise(betStore.getBet(bet.id), raiseForm.querySelector("input").value, { role });
        betStore.updateBet(next);
        toast("已加注");
        renderBetDetail(bet.id);
      } catch (err) {
        toast(err.message || "加注失敗");
      }
    });

    if (isD) {
      view.querySelector("[data-act=template]").addEventListener("click", () => {
        betStore.addTemplate(templateFromBet(bet));
        toast("已存成範本");
      });
      view.querySelector("[data-act=delete]").addEventListener("click", () =>
        confirm({
          title: "刪除這個賭約？",
          body: "刪掉後戰績也會跟著重算，無法復原。",
          ok: "刪除",
          danger: true,
          onOk: () => {
            betStore.deleteBet(bet.id);
            toast("已刪除");
            go("/bets", { replace: true });
          },
        })
      );
      view.querySelectorAll("[data-settle]").forEach((btn) =>
        btn.addEventListener("click", () => {
          const outcome = btn.dataset.settle;
          const label = outcome === "draw" ? "平手" : `${outcome} 贏`;
          const extra =
            outcome === "draw"
              ? `平手處理：${DRAW_RULES[bet.drawRule]}。`
              : "";
          confirm({
            title: `判定「${label}」？`,
            body: `${extra}判定後就不能再改，確定嗎？`,
            ok: `判定${label}`,
            onOk: () => settle(bet.id, outcome),
          });
        })
      );
    }
  }

  async function settle(id, outcome) {
    const bet = betStore.getBet(id);
    if (!bet || bet.result) return;
    let roll = null;
    if (outcome === "draw" && bet.drawRule === "random") {
      roll = 1 + Math.floor(Math.random() * 6);
      const box = view.querySelector("[data-reveal]");
      const actions = view.querySelector("[data-actions]");
      if (actions) actions.hidden = true;
      if (box) {
        box.innerHTML = `<div class="dice-reveal"><div class="die-glyph" data-glyph>⚀</div>
          <p>平手，擲骰決定：奇數 D 贏、偶數 ${escapeHtml(seatName("mitive"))} 贏</p></div>`;
        const glyph = box.querySelector("[data-glyph]");
        const end = Date.now() + (fast() ? 60 : 1100);
        while (Date.now() < end) {
          glyph.textContent = DICE[Math.floor(Math.random() * 6)];
          haptic(6);
          await wait(80);
        }
        glyph.textContent = DICE[roll - 1];
        box.querySelector("p").textContent = `擲出 ${roll} 點：${winnerFromRoll(roll)} 贏`;
        await wait(1000);
      }
    }
    let loserTask = "";
    if (needsLoserDraw(bet, outcome)) {
      const items = poolStore.getItemsFromPools(bet.loserPoolIds);
      if (items.length) loserTask = weightedPick(items).text;
    }
    try {
      const before = betStore.get();
      const settled = settleBet(bet, outcome, { role: getRole(), roll, loserTask });
      betStore.updateBet(settled);
      const after = betStore.get();
      haptic([16, 30, 22]);
      renderBetDetail(id);
      const fired = newlyTriggered(before.bets, after.bets, after.settings);
      if (fired.length) {
        notice({
          title: "大處罰觸發",
          body: `${fired.join("、")} 已輸滿 ${after.settings.lossThreshold} 場。${
            after.settings.bigPunishment || "（D 還沒設定大處罰內容）"
          }`,
        });
      }
    } catch (err) {
      toast(err.message || "判定失敗");
      renderBetDetail(id);
    }
  }

  /* ---------------- stats ---------------- */
  function streakText(streak) {
    if (!streak.type) return "還沒有紀錄";
    const label = streak.type === "win" ? "連勝" : streak.type === "loss" ? "連敗" : "平手";
    return streak.type === "draw" && streak.count === 1 ? "平手" : `${label} ${streak.count}`;
  }

  function renderBetStats() {
    setChrome({ title: "戰績", subtitle: "對賭", back: true });
    const role = getRole();
    const data = betStore.get();
    const stats = computeStats(data.bets, data.settings);
    const card = (name) => {
      const s = stats[name];
      const meter =
        stats.threshold > 0
          ? `<div class="meter"><span style="width:${Math.min(100, Math.round((s.lossesSinceReset / stats.threshold) * 100))}%"></span></div>
             <p class="faint">離大處罰：已輸 ${s.lossesSinceReset} / ${stats.threshold} 場</p>`
          : `<p class="faint">大處罰未開啟</p>`;
      return `<section class="stat-card" data-stat="${escapeHtml(name)}">
          <h3>${escapeHtml(seatName(name))}</h3>
          <div class="stat-line"><span class="stat-big win">${s.win}</span><span>勝</span>
            <span class="stat-big loss">${s.loss}</span><span>敗</span>
            <span class="stat-big">${s.draw}</span><span>平</span></div>
          <p class="stat-sub">勝率 ${s.winRate}%・目前${escapeHtml(streakText(s.streak))}・最高連勝 ${s.bestWinStreak}</p>
          ${meter}
        </section>`;
    };
    const triggered = stats.triggered
      .map(
        (name) => `<section class="big-punish">
          <strong>大處罰觸發：${escapeHtml(name)}</strong>
          <p>${stats.bigPunishment ? multiline(stats.bigPunishment) : "D 還沒設定大處罰內容"}</p>
          ${canSettle(role) ? `<button type="button" class="btn btn-block" data-reset="${escapeHtml(name)}">${escapeHtml(name)} 已執行，歸零</button>` : ""}
        </section>`
      )
      .join("");
    const recent = data.bets
      .filter((bet) => bet.result)
      .sort((a, b) => b.result.settledAt - a.result.settledAt)
      .slice(0, 8);
    view.innerHTML = `
      <p class="hint">共結算 ${stats.settledCount} 場。平手後擲骰決出勝負的，算勝負；雙方都免或都罰的算平手。</p>
      ${triggered}
      <div class="stat-grid">${card("D")}${card("mitive")}</div>
      <h2 class="section-title">最近結果</h2>
      ${
        recent.length
          ? `<div class="bet-list">${recent
              .map(
                (bet) => `<button type="button" class="bet-card" data-id="${escapeHtml(bet.id)}">
                  <span class="bet-card-top"><span class="status-chip s-settled">${escapeHtml(describeResult(bet.result))}</span><span class="bet-when">${escapeHtml(
                    formatTaipei(bet.result.settledAt)
                  )}</span></span><strong class="bet-title">${escapeHtml(bet.title)}</strong></button>`
              )
              .join("")}</div>`
          : `<div class="empty">還沒有結算的賭約。</div>`
      }`;
    view.querySelectorAll("[data-id]").forEach((btn) => btn.addEventListener("click", () => go(`/bets/${btn.dataset.id}`)));
    view.querySelectorAll("[data-reset]").forEach((btn) =>
      btn.addEventListener("click", () =>
        confirm({
          title: `${btn.dataset.reset} 已執行大處罰？`,
          body: "會把這個人的輸場數歸零重新計算，勝負紀錄不會被刪掉。",
          ok: "歸零",
          onOk: () => {
            betStore.setSettings(resetBigPunishment(betStore.get().settings, btn.dataset.reset));
            toast("已歸零");
            renderBetStats();
          },
        })
      )
    );
  }

  /* ---------------- manage (D only) ---------------- */
  function renderBetManage() {
    setChrome({ title: "設定與範本", subtitle: "對賭", back: true });
    if (!canSettle(getRole())) {
      go("/bets", { replace: true });
      return;
    }
    const data = betStore.get();
    view.innerHTML = `
      <h2 class="section-title">大處罰</h2>
      <p class="hint">任何一方累積輸滿幾場，就會出現大處罰。填 0 代表關閉。</p>
      <div class="field"><label for="bm-n">輸滿幾場觸發</label>
        <input id="bm-n" type="number" inputmode="numeric" min="0" max="99" value="${data.settings.lossThreshold}" /></div>
      <div class="field"><label for="bm-text">大處罰內容</label>
        <textarea id="bm-text" rows="3" maxlength="400" placeholder="例如：跳繩 200 下並拍影片">${escapeHtml(data.settings.bigPunishment)}</textarea></div>
      <button type="button" class="btn btn-primary btn-block" data-act="save">儲存</button>
      <h2 class="section-title">賭約範本</h2>
      <p class="hint">在賭約畫面按「存成範本」，或開局時勾「同時存成範本」。到賭約清單點範本就能一鍵開局。</p>
      ${
        data.templates.length
          ? `<div class="list">${data.templates
              .map(
                (tpl) => `<div class="list-item"><span class="grow"><strong>${escapeHtml(tpl.name)}</strong>
                  <span class="meta">期限 ${tpl.deadlineHours} 小時・${escapeHtml(DRAW_RULES[tpl.drawRule])}</span></span>
                  <button type="button" class="btn btn-danger" data-del="${escapeHtml(tpl.id)}">刪除</button></div>`
              )
              .join("")}</div>`
          : `<div class="empty">還沒有範本。</div>`
      }`;
    view.querySelector("[data-act=save]").addEventListener("click", () => {
      betStore.setSettings({
        ...betStore.get().settings,
        lossThreshold: view.querySelector("#bm-n").value,
        bigPunishment: view.querySelector("#bm-text").value,
      });
      toast("已儲存");
    });
    view.querySelectorAll("[data-del]").forEach((btn) =>
      btn.addEventListener("click", () => {
        betStore.deleteTemplate(btn.dataset.del);
        toast("已刪除範本");
        renderBetManage();
      })
    );
  }

  return { renderBetList, renderBetNew, renderBetDetail, renderBetStats, renderBetManage };
}
