/**
 * 許願池 page. Wishes live in the Worker, one list per player. A player sees and
 * manages only their own list; D sees both (switch at the top) and can mark 已實現.
 * The page draws from the local cache first, then refreshes from the Worker.
 */

import { escapeHtml, haptic } from "./games.js";
import {
  wishStore,
  makeWishId,
  listWishes,
  unfulfilledCount,
  canDeleteWish,
  canToggleFulfilled,
  formatWishTime,
  formatWishShare,
  authorLabel,
} from "./wishes.js";
import { cloudListWishes, cloudAddWish, cloudSetFulfilled, cloudDeleteWish } from "./cloud.js";
import { legacyWishesPending, migrateLegacyWishes } from "./wish-sync.js";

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

export function createWishViews({
  view,
  setChrome,
  toast,
  confirm,
  getRole,
  copyText,
  getToken = () => "",
  getUserId = () => null,
  getScope = () => "greace",
  scopeSwitchHtml = () => "",
  bindScopeSwitch = () => {},
  scopeName = (id) => String(id || "").toUpperCase(),
  onWishesChanged = () => {},
  beforeRefresh = async () => {},
  api = { cloudListWishes, cloudAddWish, cloudSetFulfilled, cloudDeleteWish },
}) {
  let renderId = 0;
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

  function actorOf(role) {
    return role === "D" ? "D" : getUserId() || role;
  }

  function renderWishes() {
    const myRender = ++renderId;
    const role = getRole();
    const actor = actorOf(role);
    const isD = role === "D";
    const scope = getScope();
    const token = getToken();
    setChrome({ title: "許願池", subtitle: isD ? `${scopeName(scope)} 的願望` : "寫下想做或想嘗試的事", back: true });

    let status = "";
    let busy = false;
    const legacyCount = isD ? legacyWishesPending() : 0;

    const draw = () => {
      const data = wishStore.get();
      const wishes = listWishes(data);
      const open = unfulfilledCount(data);
      const list =
        wishes.length === 0
          ? `<div class="empty">${isD ? `${escapeHtml(scopeName(scope))} 還沒有願望。` : "還沒有人許願。寫下一件想做或想嘗試的事吧。"}</div>`
          : `<ul class="wish-list">
            ${wishes
              .map((wish) => {
                const canDel = canDeleteWish(wish, actor);
                const stat = wish.fulfilled
                  ? `<span class="status-chip s-settled">已實現</span>`
                  : `<span class="status-chip s-active">未實現</span>`;
                const toggle = canToggleFulfilled(role)
                  ? `<button type="button" class="kuji-redeem${wish.fulfilled ? " on" : ""}" data-act="toggle" data-id="${escapeHtml(wish.id)}">${
                      wish.fulfilled ? "已實現" : "未實現"
                    }</button>`
                  : stat;
                const del = canDel
                  ? `<button type="button" class="wish-del" data-act="delete" data-id="${escapeHtml(wish.id)}">刪除</button>`
                  : "";
                return `<li class="wish-card${wish.fulfilled ? " is-done" : ""}">
                  <p class="wish-text">${escapeHtml(wish.text)}</p>
                  <div class="wish-meta">
                    <span class="wish-who">${escapeHtml(authorLabel(wish.role))}</span>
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
      const draft = view.querySelector("textarea")?.value ?? "";

      view.innerHTML = `
      ${isD ? scopeSwitchHtml() : ""}
      <form class="wish-compose" data-act="compose">
        <label class="field">
          <span class="field-label">想做或想嘗試的事</span>
          <textarea name="text" maxlength="400" rows="3" placeholder="隨便寫，例如想學一道菜、想試一次早起……"></textarea>
        </label>
        <button type="submit" class="btn btn-primary btn-block" ${busy ? "disabled" : ""}>許願</button>
      </form>
      <div class="wish-toolbar">
        <button type="button" class="btn btn-ghost btn-block" data-act="share" ${wishes.length ? "" : "disabled"}>複製全部</button>
        ${
          legacyCount > 0
            ? `<button type="button" class="btn btn-ghost btn-block" data-act="import-legacy">把這支手機上的舊願望（${legacyCount}）放進 ${escapeHtml(scopeName(scope))} 的許願池</button>`
            : ""
        }
      </div>
      <h3 class="section-title">${countLine}</h3>
      <p class="faint wish-status" data-wish-status ${status ? "" : "hidden"}>${escapeHtml(status)}</p>
      ${list}
      <p class="hint">${
        isD
          ? "兩位玩家各有自己的許願池，用上面的開關切換。他們只看得到自己的。"
          : "願望存在雲端，只有你和 D 看得到。換手機登入也還在。"
      }</p>`;
      view.querySelector("textarea").value = draft;
      bind();
    };

    const refresh = async () => {
      if (!token) return;
      try {
        await beforeRefresh();
        const data = await api.cloudListWishes({ token, player: isD ? scope : undefined });
        if (myRender !== renderId) return;
        wishStore.save({ wishes: data?.wishes || [] });
        status = "";
        onWishesChanged();
      } catch (err) {
        if (myRender !== renderId) return;
        status = err?.offline ? "目前連不上伺服器，顯示的是上次的內容。" : err?.message || "更新願望失敗。";
      }
      draw();
    };

    const withBusy = async (fn) => {
      if (busy) return;
      busy = true;
      const btn = view.querySelector("[data-act=compose] button[type=submit]");
      if (btn) btn.disabled = true;
      try {
        await fn();
      } finally {
        busy = false;
        if (myRender === renderId) {
          const again = view.querySelector("[data-act=compose] button[type=submit]");
          if (again) again.disabled = false;
        }
      }
    };

    function bind() {
      bindScopeSwitch(view, () => renderWishes());
      const form = view.querySelector("[data-act=compose]");
      const area = form.querySelector("textarea");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const text = area.value.trim();
        if (!text) {
          toast("請先寫下想做或想嘗試的事。");
          return;
        }
        withBusy(async () => {
          try {
            const wish = await api.cloudAddWish({
              token,
              player: isD ? scope : undefined,
              wish: { id: makeWishId(), text, createdAt: Date.now() },
            });
            wishStore.save({ wishes: [wish, ...listWishes(wishStore.get())] });
            haptic(10);
            toast("已許下這個願望");
            onWishesChanged();
            area.value = "";
            draw();
          } catch (err) {
            toast(err?.message || "許願失敗", 2400);
          }
        });
      });

      view.querySelector("[data-act=share]")?.addEventListener("click", () => {
        shareOrCopy(formatWishShare(wishStore.get()));
      });

      view.querySelector("[data-act=import-legacy]")?.addEventListener("click", () => {
        withBusy(async () => {
          const result = await migrateLegacyWishes({ token, player: scope });
          if (result.done) {
            toast(`已放進 ${scopeName(scope)} 的許願池（${result.moved} 則）`, 2400);
            renderWishes();
          } else {
            toast("有些願望沒傳上去，稍後再試。", 2400);
          }
        });
      });

      view.querySelectorAll("[data-act=toggle]").forEach((btn) => {
        btn.addEventListener("click", () => {
          withBusy(async () => {
            const current = listWishes(wishStore.get()).find((item) => item.id === btn.dataset.id);
            try {
              const wish = await api.cloudSetFulfilled({ token, id: btn.dataset.id, fulfilled: !current?.fulfilled });
              wishStore.save({ wishes: listWishes(wishStore.get()).map((item) => (item.id === wish.id ? wish : item)) });
              haptic(8);
              toast(wish.fulfilled ? "已標記為已實現" : "已改回未實現");
              onWishesChanged();
              draw();
            } catch (err) {
              toast(err?.message || "無法更新", 2400);
            }
          });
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
              withBusy(async () => {
                try {
                  await api.cloudDeleteWish({ token, id: btn.dataset.id });
                  wishStore.save({ wishes: listWishes(wishStore.get()).filter((item) => item.id !== btn.dataset.id) });
                  toast("已刪除");
                  onWishesChanged();
                  draw();
                } catch (err) {
                  toast(err?.message || "無法刪除", 2400);
                }
              });
            },
          });
        });
      });
    }

    draw();
    refresh();
  }

  return { renderWishes, wishBannerHtml };
}
