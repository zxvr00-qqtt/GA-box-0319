/**
 * 許願池 page. Both roles can add a wish and see the list; only D can
 * mark 已實現; the author (or D) can delete.
 */

import { escapeHtml, haptic } from "./games.js";
import {
  wishStore,
  listWishes,
  unfulfilledCount,
  canDeleteWish,
  canToggleFulfilled,
  formatWishTime,
  formatWishShare,
} from "./wishes.js";

const SPARKLE_ICON = `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="12" cy="13.2" r="6.2"/>
  <path d="M12 9.6v7.2M9 13.2h6"/>
  <path d="M12 3.2v2.2M7.4 5.4l1.3 1.5M16.6 5.4l-1.3 1.5"/>
</svg>`;

export function wishBannerHtml(data) {
  const open = unfulfilledCount(data);
  const badge = open > 0 ? `<span class="wish-banner-badge">${open} 則未實現</span>` : "";
  return `<button type="button" class="wish-banner" data-go="#/wishes">
    <span class="wish-banner-icon">${SPARKLE_ICON}</span>
    <span class="wish-banner-text">
      <strong>許願池</strong>
      <span>寫下想做或想嘗試的事</span>
    </span>
    ${badge}
    <span class="wish-banner-go" aria-hidden="true">›</span>
  </button>`;
}

export function createWishViews({ view, setChrome, toast, confirm, getRole, copyText }) {
  async function shareOrCopy(text) {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "許願池", text });
        return;
      } catch (err) {
        if (err && (err.name === "AbortError" || err.name === "NotAllowedError")) return;
      }
    }
    const ok = await copyText(text, "已複製，可以傳給對方");
    if (ok) return;
  }

  function renderWishes() {
    const role = getRole();
    const data = wishStore.get();
    const wishes = listWishes(data);
    const open = unfulfilledCount(data);
    setChrome({ title: "許願池", subtitle: "寫下想做或想嘗試的事", back: true });

    const list =
      wishes.length === 0
        ? `<div class="empty">還沒有人許願。寫下一件想做或想嘗試的事吧。</div>`
        : `<ul class="wish-list">
            ${wishes
              .map((wish) => {
                const canDel = canDeleteWish(wish, role);
                const status = wish.fulfilled
                  ? `<span class="status-chip s-settled">已實現</span>`
                  : `<span class="status-chip s-active">未實現</span>`;
                const toggle = canToggleFulfilled(role)
                  ? `<button type="button" class="kuji-redeem${wish.fulfilled ? " on" : ""}" data-act="toggle" data-id="${escapeHtml(wish.id)}">${
                      wish.fulfilled ? "已實現" : "未實現"
                    }</button>`
                  : status;
                const del = canDel
                  ? `<button type="button" class="wish-del" data-act="delete" data-id="${escapeHtml(wish.id)}">刪除</button>`
                  : "";
                return `<li class="wish-card${wish.fulfilled ? " is-done" : ""}">
                  <p class="wish-text">${escapeHtml(wish.text)}</p>
                  <div class="wish-meta">
                    <span class="wish-who">${escapeHtml(wish.role)}</span>
                    <span class="faint">${escapeHtml(formatWishTime(wish.createdAt))}</span>
                  </div>
                  <div class="wish-actions">${toggle}${del}</div>
                </li>`;
              })
              .join("")}
          </ul>`;

    const countLine = wishes.length
      ? `許過的願望（${wishes.length}${open ? `・未實現 ${open}` : "・都已實現"}）`
      : "許過的願望";

    view.innerHTML = `
      <form class="wish-compose" data-act="compose">
        <label class="field">
          <span class="field-label">想做或想嘗試的事</span>
          <textarea name="text" maxlength="400" rows="3" placeholder="隨便寫，例如想學一道菜、想試一次早起……"></textarea>
        </label>
        <button type="submit" class="btn btn-primary btn-block">許願</button>
      </form>
      <div class="wish-toolbar">
        <button type="button" class="btn btn-ghost btn-block" data-act="share" ${wishes.length ? "" : "disabled"}>複製全部</button>
      </div>
      <h3 class="section-title">${countLine}</h3>
      ${list}
      <p class="hint">願望存在這支手機裡，更新題庫或登出都不會清掉。兩邊目前還不會自動同步，要給對方看就按「複製全部」傳過去。</p>`;

    const form = view.querySelector("[data-act=compose]");
    const area = form.querySelector("textarea");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        wishStore.add(area.value, { role, now: Date.now() });
        haptic(10);
        toast("已許下這個願望");
        renderWishes();
      } catch (err) {
        toast(err.message || "許願失敗");
      }
    });

    view.querySelector("[data-act=share]")?.addEventListener("click", () => {
      shareOrCopy(formatWishShare(wishStore.get()));
    });

    view.querySelectorAll("[data-act=toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        try {
          const wish = wishStore.toggle(btn.dataset.id, { role, now: Date.now() });
          haptic(8);
          toast(wish.fulfilled ? "已標記為已實現" : "已改回未實現");
          renderWishes();
        } catch (err) {
          toast(err.message || "無法更新");
        }
      });
    });

    view.querySelectorAll("[data-act=delete]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wish = listWishes(wishStore.get()).find((item) => item.id === btn.dataset.id);
        confirm({
          title: "刪掉這則願望？",
          body: wish ? wish.text : "刪了就回不來。",
          ok: "刪除",
          danger: true,
          onOk: () => {
            try {
              wishStore.remove(btn.dataset.id, { role });
              toast("已刪除");
              renderWishes();
            } catch (err) {
              toast(err.message || "無法刪除");
            }
          },
        });
      });
    });
  }

  return { renderWishes, wishBannerHtml };
}
