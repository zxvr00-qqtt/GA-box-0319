import { store, formatTaipei, formatResultCopy, onPublishedContentChange } from "./store.js";
import {
  getRole,
  clearRole,
  login,
  isOwnerRole,
  canAccessRoute,
  getToken,
  setToken,
  clearToken,
  getUserId,
  activeScope,
  setViewScope,
  displayName,
  playerName,
  PLAYERS,
} from "./auth.js";
import { createBetViews } from "./bets-ui.js";
import { betStore, countPending } from "./bets.js";
import { createKujiViews } from "./kuji-ui.js";
import { KUJI_STATE_KEY, kujiStateStore } from "./kuji.js";
import { createWishViews, wishBannerHtml } from "./wishes-ui.js";
import { createChatViews } from "./chat-ui.js";
import { createDuelViews } from "./duel-ui.js";
import { renderLocationLog, isConsentPlayer } from "./location-consent.js";
import { createWallpaper } from "./wallpaper.js";
import { chatIdentity, convosFor } from "./chat.js";
import { APP_VERSION, versionLabel } from "./version.js";
import { createServiceWorkerUpdater } from "./sw-update.js";
import {
  AUTOLOCK_HIDDEN_KEY,
  AUTOLOCK_LOCKED_KEY,
  AUTOLOCK_OPTIONS,
  autolockLabel as autolockLabelOf,
  autolockMode,
  autolockSeconds,
  formatDuration,
  getAutolock,
  parseDurationInputs,
  splitDuration,
  locksOnHide,
  setAutolock,
  shouldLock,
} from "./autolock.js";
import { repairPush } from "./push.js";
import { wishStore, wishCacheKey } from "./wishes.js";
import { cloudListWishes } from "./cloud.js";
import { migrateLegacyWishes, legacyWishesPending } from "./wish-sync.js";
import {
  fetchRemoteContent,
  isNewerRemote,
  planContentUpdate,
  publishToWorker,
  formatPublishedAtDisplay,
} from "./publish.js";
import { createContentSync } from "./sync.js";
import {
  GAMES,
  mountGame,
  iconSvg,
  settingsFormHtml,
  bindSettingsExtras,
  readSettingsForm,
  haptic,
  escapeHtml,
  canConfigureGame,
  wheelSettingsChanged,
} from "./games.js";

const view = document.getElementById("view");
const titleEl = document.getElementById("title");
const subtitleEl = document.getElementById("subtitle");
const backBtn = document.getElementById("btn-back");
const extraBtn = document.getElementById("btn-extra");
const toastEl = document.getElementById("toast");
const modalRoot = document.getElementById("modal-root");

let currentGameId = null;
let toastTimer = 0;
let skipGamePicker = false;
let loginState = { role: null, digits: "", error: "", busy: false };

function parseRoute() {
  const raw = (location.hash || "#/").replace(/^#/, "") || "/";
  const parts = raw.split("/").filter(Boolean);
  if (!parts.length) return { name: "home" };
  if (parts[0] === "game" && parts[1]) return { name: "game", id: parts[1] === "box" ? "kuji" : parts[1] };
  if (parts[0] === "kuji" && parts[1] === "setup") return { name: "kujiSetup" };
  if (parts[0] === "wishes") return { name: "wishes" };
  if (parts[0] === "location") return { name: "location" };
  if (parts[0] === "chat") return parts[1] ? { name: "chatConvo", id: parts[1] } : { name: "chat" };
  if (parts[0] === "duel") return parts[1] ? { name: "duelConvo", id: parts[1] } : { name: "duel" };
  if (parts[0] === "pools" && parts[1]) return { name: "pool", id: parts[1] };
  if (parts[0] === "pools") return { name: "pools" };
  if (parts[0] === "history") return { name: "history" };
  if (parts[0] === "data") return { name: "data" };
  if (parts[0] === "owner") return { name: "owner" };
  if (parts[0] === "bets") {
    if (!parts[1]) return { name: "bets" };
    if (parts[1] === "new") return { name: "betNew" };
    if (parts[1] === "rematch" && parts[2]) return { name: "betNew", rematchOf: parts[2] };
    if (parts[1] === "stats") return { name: "betStats" };
    if (parts[1] === "manage") return { name: "betManage" };
    return { name: "bet", id: parts[1] };
  }
  return { name: "home" };
}

function toHash(path) {
  if (path.startsWith("#")) return path === "#" ? "#/" : path;
  return path.startsWith("/") ? `#${path}` : `#/${path}`;
}

function go(path, { replace = false } = {}) {
  const hash = toHash(path);
  if (replace) {
    history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
    render();
    return;
  }
  const current = location.hash || "#/";
  if (current === hash || (hash === "#/" && (current === "" || current === "#" || current === "#/"))) {
    render();
    return;
  }
  location.hash = hash;
}

let remoteInfo = null;
let checkingRemote = false;

function toast(message, duration = 1800) {
  toastEl.hidden = false;
  toastEl.textContent = message;
  requestAnimationFrame(() => toastEl.classList.add("show"));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove("show");
    window.setTimeout(() => {
      toastEl.hidden = true;
    }, 220);
  }, duration);
}

function notice({ title, body }) {
  confirm({ title, body, ok: "好", hideCancel: true });
}

function hasContentUpdate() {
  return isNewerRemote(remoteInfo, store.getContentMeta());
}

function applyRemotePayload(payload, { toastOnApply = true } = {}) {
  const meta = store.applyRemoteContent(payload);
  remoteInfo = payload;
  updateContentBadge();
  if (toastOnApply) toast(`已更新為第 ${meta.version} 版`, 2200);
  render();
  return meta;
}

function maybeApplyRemote(payload, reason) {
  if (!payload) return { action: "skip", reason: "no-remote" };
  const plan = planContentUpdate({
    role: getRole(),
    remote: payload,
    local: store.getContentMeta(),
    dirty: store.hasUnpublishedChanges(),
    reason,
  });
  if (plan.action === "apply") {
    applyRemotePayload(payload, { toastOnApply: reason === "button" || getRole() !== null });
  }
  return plan;
}

function confirmUnpublishedOverwrite(payload) {
  const when = formatPublishedAtDisplay(payload.publishedAt);
  confirm({
    title: "線上題庫較新",
    body: `線上是第 ${payload.version} 版（發布於 ${when}）。這台裝置還有還沒同步的修改，更新後會被覆蓋。本機的抽獎紀錄會保留。`,
    ok: "改用線上題庫",
    onOk: () => {
      try {
        applyRemotePayload(payload);
      } catch (err) {
        toast(err.message || "更新失敗", 2600);
      }
    },
  });
}

/** Per-player content is only served to a signed-in device; the token and player go with every read. */
function remoteOptions() {
  return { cacheBust: true, player: activeScope(), token: getToken() };
}

async function checkRemoteContent({ silent = true, force = false } = {}) {
  if (checkingRemote) {
    if (!force) return checkingRemote;
    await checkingRemote;
  }
  const run = (async () => {
    try {
      remoteInfo = await fetchRemoteContent(remoteOptions());
      maybeApplyRemote(remoteInfo, "load");
      updateContentBadge();
      if (isOwnerRole() && store.hasUnpublishedChanges() === true) contentSync.requestSync();
      return remoteInfo;
    } catch (err) {
      if (!silent) toast(err.message || "檢查更新失敗", 2600);
      return null;
    }
  })();
  checkingRemote = run;
  try {
    return await run;
  } finally {
    if (checkingRemote === run) checkingRemote = false;
  }
}

function updateContentBadge() {
  const badge = document.querySelector("[data-update-badge]");
  if (!badge) return;
  const newer = hasContentUpdate();
  badge.hidden = !newer;
  const row = document.querySelector("[data-act=update-content]");
  if (row) row.classList.toggle("has-update", newer);
}

function confirmApplyRemote(payload, { force = false } = {}) {
  const when = formatPublishedAtDisplay(payload.publishedAt);
  confirm({
    title: force ? "仍要用線上題庫覆蓋？" : "用線上題庫覆蓋？",
    body: `將用第 ${payload.version} 版（發布於 ${when}）覆蓋這台裝置的題庫與遊戲設定。本機的抽獎紀錄會保留，一番賞的進度也會保留（主人換了新的一套就從頭開始），已開始的戳格子或大富翁棋盤會重排。`,
    ok: force ? "仍要更新" : "更新題庫",
    onOk: () => {
      try {
        applyRemotePayload(payload);
      } catch (err) {
        toast(err.message || "更新失敗", 2600);
      }
    },
  });
}

async function handleUpdateContent() {
  if (checkingRemote) await checkingRemote;
  let payload;
  try {
    payload = await fetchRemoteContent(remoteOptions());
    remoteInfo = payload;
    updateContentBadge();
  } catch (err) {
    toast(err.message || "檢查更新失敗", 2600);
    return;
  }
  const plan = planContentUpdate({
    role: getRole(),
    remote: payload,
    local: store.getContentMeta(),
    dirty: store.hasUnpublishedChanges(),
    reason: "button",
  });
  try {
    if (plan.action === "apply") {
      applyRemotePayload(payload);
      return;
    }
    if (plan.reason === "unpublished-edits") {
      confirmUnpublishedOverwrite(payload);
      return;
    }
    confirmApplyRemote(payload, { force: plan.reason === "force-pull" });
  } catch (err) {
    toast(err.message || "更新失敗", 2600);
  }
}

async function copyText(text, okMessage = "已複製，可以貼到 Teams") {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast(okMessage);
      return true;
    }
  } catch {
    // fallback
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand("copy");
    toast(okMessage);
    return true;
  } catch {
    toast("複製失敗，請手動選取文字");
    return false;
  } finally {
    area.remove();
  }
}

function closeModal() {
  modalRoot.innerHTML = "";
}

function confirm({ title, body, ok = "確定", danger = false, onOk, onCancel, hideCancel = false }) {
  modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
      <h2 id="dlg-title">${escapeHtml(title)}</h2>
      <p>${escapeHtml(body)}</p>
      <div class="stack">
        <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"} btn-block" data-ok>${escapeHtml(
          ok
        )}</button>
        ${hideCancel ? "" : '<button type="button" class="btn btn-ghost btn-block" data-close>取消</button>'}
      </div>
    </div>`;
  const finish = (accepted) => {
    closeModal();
    if (accepted) onOk?.();
    else onCancel?.();
  };
  modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => finish(false)));
  modalRoot.querySelector("[data-ok]").addEventListener("click", () => finish(true));
}

/** The login expired (or the Worker rejected it): ask D for the PIN again and sign in; resolves to the new token. */
function askOwnerPin() {
  return new Promise((resolve) => {
    modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
      <h2 id="dlg-title">重新輸入 D 的 PIN</h2>
      <p>登入已失效，需要再輸入一次 PIN，才會把這次的修改同步到雲端。</p>
      <form>
        <div class="field">
          <label for="sync-pin">4 位數 PIN</label>
          <input id="sync-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="4 位數" />
        </div>
        <p class="pin-error" data-sync-pin-error></p>
        <div class="stack">
          <button type="submit" class="btn btn-primary btn-block">繼續同步</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
        </div>
      </form>
    </div>`;
    const input = modalRoot.querySelector("#sync-pin");
    const errorEl = modalRoot.querySelector("[data-sync-pin-error]");
    const done = (value) => {
      closeModal();
      resolve(value);
    };
    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => done(null)));
    modalRoot.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const pin = input.value.trim();
      if (!/^\d{4}$/.test(pin)) {
        input.focus();
        return;
      }
      errorEl.textContent = "";
      try {
        const result = await login("D", pin);
        if (!result) {
          errorEl.textContent = "PIN 不正確，請再試一次";
          input.value = "";
          input.focus();
          return;
        }
        done(getToken());
      } catch (err) {
        errorEl.textContent = err?.message || "登入失敗";
      }
    });
    input.focus();
  });
}

function askOverwriteRemote(remote) {
  return new Promise((resolve) => {
    confirm({
      title: "線上題庫較新",
      body: `線上是第 ${remote.version} 版（發布於 ${formatPublishedAtDisplay(remote.publishedAt)}）。要覆蓋並發布這台裝置的內容嗎？這台裝置還沒同步的修改會取代線上版本。`,
      ok: "覆蓋並發布",
      danger: true,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

const contentSync = createContentSync({
  store,
  isOwnerRole,
  // The credential is D's login token; a rejected one is dropped and D signs in again.
  getPin: getToken,
  rememberPin: setToken,
  forgetPin: clearToken,
  askPin: askOwnerPin,
  askOverwrite: askOverwriteRemote,
  getPlayer: () => store.getScope(),
  fetchRemote: ({ player, pin }) => fetchRemoteContent({ cacheBust: true, player, token: pin }),
  publish: ({ pin, player, ...content }) => publishToWorker({ token: pin, player, ...content }),
  onPublished: (result) => {
    remoteInfo = result.payload;
    updateContentBadge();
  },
});

if (typeof window !== "undefined") window.__GAME_HUB_SYNC = contentSync;

let syncHideTimer = 0;
function paintSyncStatus() {
  const el = document.getElementById("sync-status");
  if (!el) return;
  window.clearTimeout(syncHideTimer);
  if (!isOwnerRole()) {
    el.hidden = true;
    el.textContent = "";
    el.className = "sync-status";
    el.removeAttribute("role");
    return;
  }
  const { status, label } = contentSync.getState();
  if (!label || status === "idle") {
    el.hidden = true;
    el.textContent = "";
    el.className = "sync-status";
    return;
  }
  el.hidden = false;
  el.textContent = label;
  el.className = `sync-status is-${status}${status === "error" || status === "pin" ? " is-action" : ""}`;
  if (status === "synced") {
    syncHideTimer = window.setTimeout(() => {
      if (contentSync.getState().status === "synced") {
        el.hidden = true;
      }
    }, 3500);
  }
}

let pinNoticeShown = false;
contentSync.subscribe((state) => {
  paintSyncStatus();
  if (state.status === "pin" && !pinNoticeShown) {
    pinNoticeShown = true;
    notice({ title: "登入已失效", body: "沒有同步。本機的修改還在，點頂部的提示重新輸入 PIN 後就會同步。" });
  }
  if (state.status === "synced") pinNoticeShown = false;
});
onPublishedContentChange(() => contentSync.requestSync());
document.getElementById("sync-status")?.addEventListener("click", () => {
  const { status } = contentSync.getState();
  if (status === "error" || status === "pin") contentSync.requestSync({ immediate: true });
});


function openSettings(gameId) {
  if (!isOwnerRole()) return;
  modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <div class="sheet-handle"></div>
      <h2>遊戲設定</h2>
      ${scopeSwitchHtml()}
      <form id="settings-form">${settingsFormHtml(gameId)}</form>
      <div class="stack">
        <button type="button" class="btn btn-primary btn-block" data-save>儲存設定</button>
        <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
      </div>
      <div class="settings-reload">
        <button type="button" class="btn btn-ghost btn-block" data-act="force-pull">重新下載題庫</button>
        <p class="faint">用線上題庫覆蓋 ${escapeHtml(playerName(store.getScope()) || "")} 這台裝置上的內容。抽獎紀錄會保留。</p>
        ${appVersionHtml()}
      </div>
    </div>`;
  const sheet = modalRoot.querySelector(".sheet");
  bindSettingsExtras(sheet);
  bindScopeSwitch(sheet, () => openSettings(gameId));
  modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
  sheet.querySelector("[data-act=force-pull]").addEventListener("click", () => handleUpdateContent());
  modalRoot.querySelector("[data-save]").addEventListener("click", () => {
    const patch = readSettingsForm(gameId, sheet);
    const prevWheel = gameId === "wheel" ? store.getGameSettings(gameId) : null;
    store.setGameSettings(gameId, patch);
    if (gameId === "grid") store.setGridState(null);
    if (gameId === "board") store.setBoardState(null);
    if (gameId === "wheel" && wheelSettingsChanged(prevWheel, store.getGameSettings(gameId))) {
      store.clearWheelState();
    }
    closeModal();
    haptic(10);
    toast("設定已儲存");
    skipGamePicker = Boolean(document.querySelector(".is-playing"));
    render();
  });
}

function setChrome(opts) {
  titleEl.textContent = opts.title;
  if (opts.subtitle) {
    subtitleEl.hidden = false;
    subtitleEl.textContent = opts.subtitle;
  } else {
    subtitleEl.hidden = true;
    subtitleEl.textContent = "";
  }
  backBtn.hidden = !opts.back;
  extraBtn.hidden = !opts.extraLabel;
  extraBtn.setAttribute("aria-label", opts.extraLabel || "設定");
  extraBtn.onclick = opts.onExtra || null;
}


/* ---- Which player's content is on screen --------------------------------------------
 * A player always sees their own; D picks one with the switch and every page, game and
 * the auto-sync follow that choice. */
function applyScope() {
  const scope = activeScope();
  store.setScope(scope);
  wishStore.setKey(wishCacheKey(scope));
  kujiStateStore.setKey(scope === "greace" ? KUJI_STATE_KEY : `${KUJI_STATE_KEY}:${scope}`);
  return scope;
}

function scopeSwitchHtml() {
  if (!isOwnerRole()) return "";
  const current = store.getScope();
  return `<div class="scope-switch" data-scope-switch role="group" aria-label="設定對象">
    <span class="scope-switch-label">設定對象</span>
    <div class="seg">${PLAYERS.map(
      (player) =>
        `<button type="button" data-scope="${player.id}" class="${player.id === current ? "on" : ""}" aria-pressed="${
          player.id === current
        }">${escapeHtml(player.name)}</button>`
    ).join("")}</div>
  </div>`;
}

let switching = false;
async function switchScope(next) {
  if (!isOwnerRole() || switching || next === store.getScope()) return false;
  switching = true;
  try {
    // Push what is pending for the current player first, so nothing lands on the wrong list.
    if (store.hasUnpublishedChanges() === true) {
      contentSync.requestSync({ immediate: true });
      await contentSync.whenSettled();
    }
    setViewScope(next);
    applyScope();
    remoteInfo = null;
    await checkRemoteContent({ silent: true, force: true });
    void refreshWishes();
    return true;
  } finally {
    switching = false;
  }
}

function bindScopeSwitch(root, rerender) {
  root.querySelectorAll("[data-scope-switch] [data-scope]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.dataset.scope === store.getScope()) return;
      haptic(8);
      await switchScope(btn.dataset.scope);
      rerender();
    });
  });
}

/** Wishes written on a player's phone before the cloud list move up to that player's own list (once). */
let migrating = null;
function migrateLegacyForPlayer() {
  const token = getToken();
  if (isOwnerRole() || !token || legacyWishesPending() === 0) return Promise.resolve();
  if (!migrating) {
    migrating = migrateLegacyWishes({ token })
      .then((result) => {
        if (result.done && result.moved > 0) toast(`已把 ${result.moved} 則舊願望放進你的許願池`, 2400);
      })
      .catch(() => {})
      .finally(() => {
        migrating = null;
      });
  }
  return migrating;
}

/** Pull this scope's wishes from the Worker into the cache, then refresh the home banner. */
async function refreshWishes() {
  const token = getToken();
  if (!token || !getRole()) return;
  const scope = store.getScope();
  try {
    await migrateLegacyForPlayer();
    const data = await cloudListWishes({ token, player: isOwnerRole() ? scope : undefined });
    if (scope !== store.getScope()) return;
    wishStore.save({ wishes: data?.wishes || [] });
    updateWishBanner();
  } catch (err) {
    if (err?.status === 401) {
      // The token is no good any more (PIN rotated or expired): back to the login screen.
      chatViews.stop();
      clearRole();
      render();
    }
  }
}

function updateWishBanner() {
  const banner = view.querySelector(".wish-banner");
  if (!banner) return;
  const holder = document.createElement("div");
  holder.innerHTML = wishBannerHtml(wishStore.get());
  const next = holder.firstElementChild;
  banner.replaceWith(next);
  next.addEventListener("click", () => go(next.dataset.go));
}

const betViews = createBetViews({
  view,
  setChrome,
  go,
  toast,
  confirm,
  notice,
  getRole,
  copyText,
  formatTaipei,
  poolStore: store,
});

const wallpaper = createWallpaper({
  getToken,
  getIdentity: () => chatIdentity(getRole(), getUserId()),
  modalRoot,
  closeModal,
  toast,
  currentRoute: () => (getRole() ? parseRoute().name : "login"),
});

const chatViews = createChatViews({
  view,
  setChrome,
  go,
  toast,
  modalRoot,
  closeModal,
  getIdentity: () => chatIdentity(getRole(), getUserId()),
  getToken,
  currentRoute: () => (getRole() ? parseRoute().name : "login"),
  openWallpaper: (kind) => wallpaper.openSheet(kind),
  copyText,
});
if (typeof window !== "undefined") window.__GAME_HUB_CHAT = chatViews;

const duelViews = createDuelViews({
  view,
  setChrome,
  go,
  toast,
  getIdentity: () => chatIdentity(getRole(), getUserId()),
  getToken,
});

const kujiViews = createKujiViews({ view, setChrome, go, toast, getRole, scopeSwitchHtml: () => scopeSwitchHtml(), bindScopeSwitch: (root, rerender) => bindScopeSwitch(root, rerender) });
const wishViews = createWishViews({
  view,
  setChrome,
  go,
  toast,
  confirm,
  getRole,
  copyText,
  getToken,
  getUserId,
  getScope: () => store.getScope(),
  scopeSwitchHtml,
  bindScopeSwitch,
  scopeName: (id) => playerName(id) || String(id),
  onWishesChanged: updateWishBanner,
  beforeRefresh: migrateLegacyForPlayer,
});

function logout() {
  if (typeof unlock === "function") unlock();
  loginState = { role: null, digits: "", error: "", busy: false };
  chatViews.stop();
  duelViews.leave();
  wallpaper.clear();
  clearRole();
  paintSyncStatus();
  applyScope();
  swUpdater.check();
  go("/", { replace: true });
}

function roleCaption(role) {
  return role === "D" ? "主人，可編輯題庫，儲存後會自動同步" : "可玩遊戲、更新題庫、許願與查看紀錄";
}

function renderLogin() {
  setChrome({
    title: loginState.role ? "輸入 PIN" : "遊戲廳",
    subtitle: loginState.role || "",
    back: Boolean(loginState.role),
  });
  if (!loginState.role) {
    view.innerHTML = `
      <section class="login-screen">
        <p class="login-kicker">選擇身份</p>
        <h2>這台裝置要用哪一個身份？</h2>
        <div class="role-pick">
          <button type="button" class="role-card" data-role="D">
            <strong>D</strong>
          </button>
          <button type="button" class="role-card" data-role="mitive">
            <strong>mitive</strong>
          </button>
        </div>
        ${appVersionHtml()}
      </section>`;
    view.querySelectorAll("[data-role]").forEach((btn) => {
      btn.addEventListener("click", () => {
        loginState = { role: btn.dataset.role, digits: "", error: "", busy: false };
        haptic(8);
        renderLogin();
      });
    });
    return;
  }

  const filled = loginState.digits.length;
  const dots = Array.from(
    { length: 4 },
    (_, i) => `<span class="pin-dot${i < filled ? " filled" : ""}"></span>`
  ).join("");
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];
  view.innerHTML = `
    <section class="login-screen">
      <p class="login-kicker">以 ${escapeHtml(loginState.role)} 登入</p>
      <h2>輸入 4 位數 PIN</h2>
      <p class="hint">${escapeHtml(roleCaption(loginState.role))}</p>
      <div class="pin-dots${loginState.error ? " shake" : ""}" data-pin-dots>${dots}</div>
      <p class="pin-error" data-pin-error>${loginState.error ? escapeHtml(loginState.error) : ""}</p>
      <div class="pin-pad">
        ${keys
          .map((key) =>
            key === ""
              ? `<span class="pin-key-spacer"></span>`
              : key === "del"
                ? `<button type="button" class="pin-key pin-key-del" data-key="del" aria-label="刪除">⌫</button>`
                : `<button type="button" class="pin-key" data-key="${key}">${key}</button>`
          )
          .join("")}
      </div>
        ${appVersionHtml()}
    </section>`;

  const keypad = view.querySelectorAll("[data-key]");
  const setBusy = (busy) => {
    loginState.busy = busy;
    keypad.forEach((btn) => {
      btn.disabled = busy;
    });
  };

  const submitPin = async () => {
    if (loginState.busy || loginState.digits.length !== 4) return;
    setBusy(true);
    let user = null;
    let failure = "";
    try {
      user = await login(loginState.role, loginState.digits);
    } catch (err) {
      // Offline, or this network is locked out after too many wrong PINs.
      failure = err?.message || "登入失敗，請稍後再試";
    }
    if (!user) {
      haptic([12, 40, 18]);
      loginState.digits = "";
      loginState.error = failure || "PIN 不正確，請再試一次";
      loginState.busy = false;
      renderLogin();
      return;
    }
    haptic(16);
    loginState = { role: null, digits: "", error: "", busy: false };
    // Everything below belongs to whoever just signed in: their content, wishes and kuji progress.
    applyScope();
    remoteInfo = null;
    paintSyncStatus();
    toast(`已以 ${user.name} 登入`);
    chatViews.start();
    swUpdater.check();
    void (async () => {
      const payload = await checkRemoteContent({ silent: true, force: true });
      if (payload) maybeApplyRemote(payload, "load");
      void refreshWishes();
    })();
    go("/", { replace: true });
    // A player is asked about location right after logging in (once per install).
    void chatViews.consent.syncPending();
    void chatViews.consent.maybePrompt();
  };

  keypad.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (loginState.busy) return;
      const key = btn.dataset.key;
      loginState.error = "";
      if (key === "del") {
        loginState.digits = loginState.digits.slice(0, -1);
        renderLogin();
        return;
      }
      if (!/^\d$/.test(key) || loginState.digits.length >= 4) return;
      loginState.digits += key;
      renderLogin();
      if (loginState.digits.length === 4) {
        window.setTimeout(() => submitPin(), 40);
      }
    });
  });
}

function renderHome() {
  const role = getRole();
  setChrome({ title: "遊戲廳", subtitle: displayName(role) });
  const meta = store.getContentMeta();
  const versionLine = `目前：第 ${meta.version} 版・${formatPublishedAtDisplay(meta.publishedAt)}`;
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const isApple = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const hideTip = localStorage.getItem("task-game-box-hide-install") === "1";
  const tip =
    !standalone && !hideTip
      ? `<aside class="install-tip">
          <h3>放到手機主畫面</h3>
          ${
            isApple
              ? `<p>用 Safari 打開這個頁面後：</p>
                 <ol>
                   <li>點分享按鈕（方塊加向上箭頭）</li>
                   <li>選「加入主畫面」</li>
                   <li>以後從圖示打開，就會像 App 一樣全螢幕使用</li>
                 </ol>`
              : `<p>用瀏覽器選單的「加入主畫面」或「安裝應用程式」，就可以離線從桌面開啟。</p>`
          }
          <button type="button" class="btn btn-ghost" data-act="hide-tip">先不要顯示</button>
        </aside>`
      : "";

  const pendingBets = countPending(betStore.get().bets);
  view.innerHTML = `
    ${scopeSwitchHtml()}
    ${wishBannerHtml(wishStore.get())}
    ${chatViews.bannerHtml()}
    <section class="game-grid">
      ${GAMES.map(
        (game) => `<button type="button" class="game-card" data-game="${game.id}">
          <span class="game-icon">${iconSvg(game.id)}</span>
          <h3>${escapeHtml(game.name)}</h3>
          <p>${escapeHtml(game.desc)}</p>
        </button>`
      ).join("")}
      <button type="button" class="game-card" data-go="#/bets">
        <span class="game-icon">${iconSvg("bets")}</span>
        <h3>對賭${pendingBets > 0 && isOwnerRole(role) ? ` <span class="badge">待判定 ${pendingBets}</span>` : ""}</h3>
        <p>D 和 mitive 開賭約，寫條件、賭注與期限</p>
      </button>
    </section>
    ${
      isOwnerRole(role)
        ? `<section class="home-actions">
      <button type="button" class="action-row" data-go="#/pools">
        <span class="action-ico">${iconSvg("pools")}</span>
        <span class="grow"><strong>題庫管理</strong><span>新增、改寫或調整權重</span></span>
      </button>
      <button type="button" class="action-row" data-go="#/location">
        <span class="action-ico">📍</span>
        <span class="grow"><strong>位置權限紀錄</strong><span>GREACE、MARISA、LISA 選了允許還是不允許</span></span>
      </button>
    </section>`
        : ""
    }
    ${tip}
    <div class="home-dock">
      <button type="button" class="dock-btn dock-logout" data-act="logout">登出</button>
      <div class="dock-right">
        <span class="dock-role">目前身份：<strong>${escapeHtml(displayName(role))}</strong></span>
        <button type="button" class="dock-btn update-row" data-act="update-content" title="${escapeHtml(versionLine)}">
          更新題庫<span class="badge" data-update-badge hidden>新</span>
        </button>
        <button type="button" class="dock-btn" data-go="#/history">歷史紀錄</button>
        <button type="button" class="dock-btn" data-act="wallpaper">背景圖</button>
        ${
          // Location consent used to be changed from the chat settings; keep it reachable without a chat.
          isConsentPlayer(chatIdentity(role, getUserId())) && !convosFor(chatIdentity(role, getUserId())).length
            ? `<button type="button" class="dock-btn" data-act="location-consent">位置權限</button>`
            : ""
        }
        <button type="button" class="dock-btn" data-act="autolock" data-autolock-open>自動上鎖：${escapeHtml(autolockLabel())}</button>
      </div>
    </div>
    ${appVersionHtml()}`;

  bindScopeSwitch(view, renderHome);
  view.querySelectorAll("[data-game]").forEach((btn) => {
    btn.addEventListener("click", () => go(`/game/${btn.dataset.game}`));
  });
  view.querySelectorAll("[data-go]").forEach((btn) => {
    btn.addEventListener("click", () => go(btn.dataset.go));
  });
  view.querySelector("[data-act=hide-tip]")?.addEventListener("click", () => {
    localStorage.setItem("task-game-box-hide-install", "1");
    renderHome();
  });
  view.querySelector("[data-act=update-content]")?.addEventListener("click", () => {
    handleUpdateContent();
  });
  view.querySelector("[data-act=wallpaper]")?.addEventListener("click", () => wallpaper.openSheet());
  view.querySelector("[data-act=location-consent]")?.addEventListener("click", () => {
    void chatViews.consent.maybePrompt({ force: true });
  });
  view.querySelector("[data-act=autolock]")?.addEventListener("click", () => openAutolockSheet());
  view.querySelector("[data-act=logout]")?.addEventListener("click", () => {
    confirm({
      title: "登出？",
      body: "會回到登入畫面，下次進入需要再輸入 PIN。這台裝置上已儲存的賭約不會被清除。",
      ok: "登出",
      onOk: logout,
    });
  });
  updateContentBadge();
}

function renderPools() {
  setChrome({ title: "題庫管理", back: true });
  const pools = store.getPools();
  view.innerHTML = `
    ${scopeSwitchHtml()}
    <div class="section-head">
      <h2>共 ${pools.length} 個題庫</h2>
      <button type="button" class="btn btn-primary" data-act="add">新增題庫</button>
    </div>
    <p class="hint">遊戲設定裡可以勾選一個或多個題庫來混合使用。</p>
    <div class="list">
      ${pools
        .map(
          (pool) => `<button type="button" class="list-item" data-id="${escapeHtml(pool.id)}">
            <span class="grow"><strong>${escapeHtml(pool.name)}</strong>
            <span class="meta">${pool.items.length} 則項目</span></span>
            <span class="faint">編輯</span>
          </button>`
        )
        .join("")}
    </div>`;
  bindScopeSwitch(view, renderPools);
  view.querySelectorAll("[data-id]").forEach((btn) => {
    btn.addEventListener("click", () => go(`/pools/${btn.dataset.id}`));
  });
  view.querySelector("[data-act=add]").addEventListener("click", () => {
    openPrompt({
      title: "新增題庫",
      label: "題庫名稱",
      value: "",
      ok: "建立",
      onOk: (name) => {
        const pool = store.createPool(name);
        toast("已新增題庫");
        go(`/pools/${pool.id}`);
      },
    });
  });
}

function openPrompt({ title, label, value, ok, type = "text", onOk }) {
  modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="dialog" role="dialog" aria-modal="true">
      <h2>${escapeHtml(title)}</h2>
      <form>
        <div class="field">
          <label for="prompt-input">${escapeHtml(label)}</label>
          <input id="prompt-input" type="${type}" value="${escapeHtml(value ?? "")}" ${
            type === "number" ? 'min="1" step="1"' : ""
          } />
        </div>
        <div class="stack">
          <button type="submit" class="btn btn-primary btn-block">${escapeHtml(ok)}</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
        </div>
      </form>
    </div>`;
  const input = modalRoot.querySelector("#prompt-input");
  const form = modalRoot.querySelector("form");
  input.focus();
  input.select();
  modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const next = input.value.trim();
    if (!next) {
      input.focus();
      return;
    }
    closeModal();
    onOk(next);
  });
}

function renderPool(id) {
  const pool = store.getPool(id);
  if (!pool) {
    setChrome({ title: "題庫", back: true });
    view.innerHTML = `<div class="empty">找不到這個題庫。</div>`;
    return;
  }
  setChrome({
    title: pool.name,
    subtitle: `${pool.items.length} 則項目`,
    back: true,
    extraLabel: "更多",
    onExtra: () => openPoolMenu(pool),
  });
  view.innerHTML = `
    <p class="hint">權重愈高，被抽到的機會愈大。預設為 1。</p>
    <div class="list" data-list></div>
    <div class="stack" style="margin-top:16px">
      <button type="button" class="btn btn-primary btn-block" data-act="add">新增項目</button>
    </div>`;
  const list = view.querySelector("[data-list]");
  if (!pool.items.length) {
    list.innerHTML = `<div class="empty">還沒有項目，先加一則吧。</div>`;
  } else {
    pool.items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "item-edit";
      row.innerHTML = `
        <span class="grow"><strong>${escapeHtml(item.text)}</strong></span>
        <span class="weight-chip">×${item.weight}</span>
        <button type="button" class="icon-tiny" data-edit aria-label="編輯">✎</button>
        <button type="button" class="icon-tiny" data-del aria-label="刪除">✕</button>`;
      row.querySelector("[data-edit]").addEventListener("click", () => editItem(pool, item));
      row.querySelector("[data-del]").addEventListener("click", () => {
        confirm({
          title: "刪除這則項目？",
          body: item.text,
          ok: "刪除",
          danger: true,
          onOk: () => {
            store.deleteItem(pool.id, item.id);
            toast("已刪除");
            render();
          },
        });
      });
      list.appendChild(row);
    });
  }
  view.querySelector("[data-act=add]").addEventListener("click", () => editItem(pool, null));
}

function openPoolMenu(pool) {
  modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <div class="sheet-handle"></div>
      <h2>${escapeHtml(pool.name)}</h2>
      <div class="stack">
        <button type="button" class="btn btn-block" data-act="rename">重新命名</button>
        <button type="button" class="btn btn-danger btn-block" data-act="delete">刪除題庫</button>
        <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
      </div>
    </div>`;
  modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
  modalRoot.querySelector("[data-act=rename]").addEventListener("click", () => {
    closeModal();
    openPrompt({
      title: "重新命名",
      label: "題庫名稱",
      value: pool.name,
      ok: "儲存",
      onOk: (name) => {
        store.renamePool(pool.id, name);
        toast("已更新名稱");
        render();
      },
    });
  });
  modalRoot.querySelector("[data-act=delete]").addEventListener("click", () => {
    closeModal();
    confirm({
      title: "刪除整個題庫？",
      body: `「${pool.name}」裡的項目會一併刪除，而且無法復原。`,
      ok: "刪除題庫",
      danger: true,
      onOk: () => {
        store.deletePool(pool.id);
        toast("已刪除題庫");
        go("/pools");
      },
    });
  });
}

function editItem(pool, item) {
  modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="dialog" role="dialog" aria-modal="true">
      <h2>${item ? "編輯項目" : "新增項目"}</h2>
      <form>
        <div class="field">
          <label for="item-text">內容</label>
          <input id="item-text" type="text" maxlength="80" value="${escapeHtml(item?.text || "")}" placeholder="例如：深蹲" />
        </div>
        <div class="field">
          <label for="item-weight">權重（選填，預設 1）</label>
          <input id="item-weight" type="number" min="1" step="1" value="${item?.weight ?? 1}" />
        </div>
        <div class="stack">
          <button type="submit" class="btn btn-primary btn-block">儲存</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>取消</button>
        </div>
      </form>
    </div>`;
  const textInput = modalRoot.querySelector("#item-text");
  const weightInput = modalRoot.querySelector("#item-weight");
  textInput.focus();
  modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
  modalRoot.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const text = textInput.value.trim();
    const weight = Number(weightInput.value) || 1;
    if (!text) {
      textInput.focus();
      return;
    }
    if (item) store.updateItem(pool.id, item.id, { text, weight });
    else store.addItem(pool.id, text, weight);
    closeModal();
    toast("已儲存");
    render();
  });
}

function renderHistory() {
  setChrome({
    title: "歷史紀錄",
    back: true,
    extraLabel: store.getHistory().length ? "清空" : undefined,
    onExtra: store.getHistory().length
      ? () =>
          confirm({
            title: "清空歷史紀錄？",
            body: "只會清掉抽獎紀錄，題庫不會受影響。",
            ok: "清空",
            danger: true,
            onOk: () => {
              store.clearHistory();
              toast("已清空");
              render();
            },
          })
      : null,
  });
  const history = store.getHistory();
  if (!history.length) {
    view.innerHTML = `<div class="empty">還沒有紀錄。玩一次遊戲後，結果會出現在這裡。</div>`;
    return;
  }
  view.innerHTML = `<div class="list"></div>`;
  const list = view.querySelector(".list");
  history.forEach((entry) => {
    const card = document.createElement("article");
    card.className = "history-item";
    card.innerHTML = `
      <div class="when">${escapeHtml(entry.gameName)}・${escapeHtml(formatTaipei(entry.ts))}</div>
      ${entry.poolLabel ? `<div class="meta">${escapeHtml(entry.poolLabel)}</div>` : ""}
      <div class="body">${escapeHtml(entry.text)}</div>
      <button type="button" class="btn btn-block">複製結果</button>`;
    card.querySelector("button").addEventListener("click", () => copyText(formatResultCopy(entry)));
    list.appendChild(card);
  });
}

function renderGame(id) {
  const game = GAMES.find((g) => g.id === id);
  if (!game) {
    setChrome({ title: "遊戲", back: true });
    view.innerHTML = `<div class="empty">找不到這個遊戲。</div>`;
    return;
  }
  currentGameId = id;
  if (id === "kuji") {
    skipGamePicker = false;
    view.innerHTML = "";
    kujiViews.renderKujiDraw();
    return;
  }
  const canSetup = canConfigureGame(getRole());
  setChrome({
    title: game.name,
    subtitle: isOwnerRole() ? `${playerName(store.getScope())} 的內容` : undefined,
    back: true,
    extraLabel: canSetup ? "遊戲設定" : undefined,
    onExtra: canSetup ? () => openSettings(id) : undefined,
  });
  view.innerHTML = "";
  const resumePlay = skipGamePicker;
  skipGamePicker = false;
  mountGame(id, view, {
    openSettings: () => openSettings(id),
    onlineDuel: () => convosFor(chatIdentity(getRole(), getUserId())).length > 0,
    confirm,
    toast,
    copyResult: (entry) => copyText(formatResultCopy(entry)),
    copyText,
    onResult: () => {},
    getRole,
    notice,
  }, { resumePlay });
}

function render() {
  // The location question stays up through background re-renders (e.g. the content auto-update after login).
  // v47: the 「壓縮影片中」 dialog too, otherwise a background re-render makes it vanish while the video is still being squeezed.
  if (!modalRoot.querySelector("[data-loc-allow], [data-compress-dialog]")) closeModal();
  chatViews.leave();
  const nextRoute = parseRoute();
  if (nextRoute.name !== "duelConvo") duelViews.leave();
  currentGameId = null;
  const role = getRole();
  document.body.classList.toggle("is-login", !role);
  void wallpaper.sync();
  if (!role) {
    renderLogin();
    return;
  }
  const route = parseRoute();
  if (!canAccessRoute(route, role)) {
    go("/", { replace: true });
    return;
  }
  if (route.name === "game") renderGame(route.id);
  else if (route.name === "pools") renderPools();
  else if (route.name === "pool") renderPool(route.id);
  else if (route.name === "history") renderHistory();
  else if (route.name === "data" || route.name === "owner") {
    go("/", { replace: true });
    return;
  }
  else if (route.name === "kujiSetup") kujiViews.renderKujiSetup();
  else if (route.name === "bets") betViews.renderBetList();
  else if (route.name === "betNew") betViews.renderBetNew({ rematchOf: route.rematchOf || null });
  else if (route.name === "bet") betViews.renderBetDetail(route.id);
  else if (route.name === "betStats") betViews.renderBetStats();
  else if (route.name === "betManage") betViews.renderBetManage();
  else if (route.name === "wishes") wishViews.renderWishes();
  else if (route.name === "location") renderLocationLog({ view, setChrome, getToken });
  else if (route.name === "chat") chatViews.renderChatIndex();
  else if (route.name === "chatConvo") chatViews.renderConversation(route.id);
  else if (route.name === "duel") duelViews.renderDuelIndex();
  else if (route.name === "duelConvo") duelViews.renderDuel(route.id);
  else renderHome();
  window.scrollTo(0, 0);
}

backBtn.addEventListener("click", () => {
  if (!getRole() && loginState.role) {
    loginState = { role: null, digits: "", error: "", busy: false };
    renderLogin();
    return;
  }
  const route = parseRoute();
  if (route.name === "home") return;
  if (route.name === "pool") go("/pools", { replace: true });
  else if (["betNew", "bet", "betStats", "betManage"].includes(route.name)) go("/bets", { replace: true });
  else if (route.name === "kujiSetup") go("/game/kuji", { replace: true });
  else if (route.name === "chatConvo" && isOwnerRole()) go("/chat", { replace: true });
  else if (route.name === "duelConvo") go(`/chat/${route.id}`);
  else if (route.name === "duel") go("/game/dice", { replace: true });
  else go("/", { replace: true });
});

function appVersionHtml() {
  return `<p class="app-version" data-app-version>${escapeHtml(versionLabel(APP_VERSION))}</p>`;
}

function showUpdateBanner(worker) {
  const bar = document.getElementById("sw-banner");
  const btn = document.getElementById("sw-banner-btn");
  if (!bar || !btn) return;
  bar.hidden = false;
  btn.onclick = () => {
    try {
      worker?.postMessage?.({ type: "SKIP_WAITING" });
    } catch {
      // ignore
    }
    window.location.reload();
  };
}

const swUpdater = createServiceWorkerUpdater({
  onWaiting: showUpdateBanner,
});
if (typeof window !== "undefined") window.__GAME_HUB_SW = swUpdater;

function registerServiceWorker() {
  swUpdater.start();
}

window.addEventListener("hashchange", render);


/* ---------- v51: optional auto-lock ---------- */
const lockRoot = document.getElementById("lock-root");
let lockState = { digits: "", error: "", busy: false };
let locked = false;

const lsGet = (k) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k, v) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, String(v));
  } catch {
    // ignore
  }
};

function renderLock() {
  if (!lockRoot) return;
  const role = getRole();
  const filled = lockState.digits.length;
  const dots = Array.from({ length: 4 }, (_, i) => `<span class="pin-dot${i < filled ? " filled" : ""}"></span>`).join("");
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];
  lockRoot.innerHTML = `
    <section class="login-screen lock-screen" data-lock-screen>
      <p class="login-kicker">已上鎖</p>
      <h2>輸入 4 位數 PIN 解鎖</h2>
      <p class="hint">以 ${escapeHtml(role === "D" ? "D" : "mitive")} 的 PIN 解鎖</p>
      <div class="pin-dots${lockState.error ? " shake" : ""}">${dots}</div>
      <p class="pin-error">${lockState.error ? escapeHtml(lockState.error) : ""}</p>
      <div class="pin-pad">
        ${keys
          .map((key) =>
            key === ""
              ? `<span class="pin-key-spacer"></span>`
              : key === "del"
                ? `<button type="button" class="pin-key pin-key-del" data-lock-key="del" aria-label="刪除">⌫</button>`
                : `<button type="button" class="pin-key" data-lock-key="${key}">${key}</button>`
          )
          .join("")}
      </div>
      <button type="button" class="btn btn-ghost lock-switch" data-lock-logout>改用其他身份登入</button>
    </section>`;
  lockRoot.querySelectorAll("[data-lock-key]").forEach((btn) =>
    btn.addEventListener("click", () => {
      if (lockState.busy) return;
      const key = btn.dataset.lockKey;
      lockState.error = "";
      if (key === "del") lockState.digits = lockState.digits.slice(0, -1);
      else if (/^\d$/.test(key) && lockState.digits.length < 4) lockState.digits += key;
      renderLock();
      if (lockState.digits.length === 4) window.setTimeout(submitUnlock, 40);
    })
  );
  lockRoot.querySelector("[data-lock-logout]")?.addEventListener("click", () => {
    unlock(false);
    logout();
  });
}

async function submitUnlock() {
  if (!locked || lockState.busy || lockState.digits.length !== 4) return;
  lockState.busy = true;
  const before = chatIdentity(getRole(), getUserId());
  let user = null;
  let failure = "";
  try {
    user = await login(getRole(), lockState.digits);
  } catch (err) {
    failure = err?.message || "解鎖失敗，請稍後再試";
  }
  lockState.busy = false;
  if (!locked) return;
  if (!user) {
    haptic([12, 40, 18]);
    lockState.digits = "";
    lockState.error = failure || "PIN 不正確，請再試一次";
    renderLock();
    return;
  }
  haptic(16);
  const after = chatIdentity(getRole(), getUserId());
  unlock(true);
  if (after !== before) {
    // Another player's PIN: switch to that player from the home screen.
    chatViews.stop();
    duelViews.leave();
    applyScope();
    chatViews.start();
    toast(`已以 ${user.name} 登入`);
    go("/", { replace: true });
    render();
  }
}

function showLock() {
  if (!getRole() || !lockRoot) return;
  if (locked) return;
  locked = true;
  lsSet(AUTOLOCK_LOCKED_KEY, "1");
  lockState = { digits: "", error: "", busy: false };
  renderLock();
  lockRoot.hidden = false;
  document.body.classList.add("is-locked");
}

function unlock() {
  locked = false;
  lsSet(AUTOLOCK_LOCKED_KEY, null);
  lsSet(AUTOLOCK_HIDDEN_KEY, null);
  if (lockRoot) {
    lockRoot.hidden = true;
    lockRoot.innerHTML = "";
  }
  document.body.classList.remove("is-locked");
}

function checkLockOnReturn() {
  if (!getRole()) return;
  const wasLocked = lsGet(AUTOLOCK_LOCKED_KEY) === "1";
  if (locked) return;
  if (shouldLock({ setting: getAutolock(), hiddenAt: lsGet(AUTOLOCK_HIDDEN_KEY), wasLocked, loggedIn: true })) showLock();
  else lsSet(AUTOLOCK_HIDDEN_KEY, null);
}

function markHidden() {
  if (!getRole()) return;
  if (!lsGet(AUTOLOCK_HIDDEN_KEY)) lsSet(AUTOLOCK_HIDDEN_KEY, String(Date.now()));
  if (locksOnHide(getAutolock())) showLock();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) markHidden();
  else {
    checkLockOnReturn();
    void maybeRepairPush();
  }
});
window.addEventListener("pagehide", markHidden);
window.addEventListener("pageshow", () => checkLockOnReturn());

let autolockSheetCleanup = null;

function openAutolockSheet() {
  const cur = getAutolock();
  const mode = autolockMode(cur);
  const parts = splitDuration(autolockSeconds(cur));
  const field = (key, label, max, value) => `
          <label class="autolock-field">
            <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="${String(max).length}" autocomplete="off" enterkeyhint="done"
              data-autolock-${key} value="${value}" aria-label="${label}" />
            <span>${label}</span>
          </label>`;
  modalRoot.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="sheet autolock-sheet" role="dialog" aria-modal="true" aria-labelledby="autolock-title" data-autolock-sheet>
      <div class="sheet-handle"></div>
      <h2 id="autolock-title">自動上鎖</h2>
      <p class="hint">離開 App 後再回來，需要輸入 PIN 才能繼續。只影響這台手機。</p>
      <div class="autolock-options" role="radiogroup">
        ${AUTOLOCK_OPTIONS.map(
          (o) => `<button type="button" class="autolock-option${o.value === mode ? " on" : ""}" role="radio" aria-checked="${o.value === mode}" data-autolock="${o.value}">
            <span class="grow"><strong>${escapeHtml(o.label)}</strong><span class="faint">${escapeHtml(
              o.value === "timeout" && mode === "timeout" ? `目前：離開 ${formatDuration(autolockSeconds(cur))}後上鎖` : o.hint
            )}</span></span>
            <span class="autolock-check" aria-hidden="true">${o.value === mode ? "✓" : ""}</span>
          </button>`
        ).join("")}
      </div>
      <div class="autolock-custom" data-autolock-custom ${mode === "timeout" ? "" : "hidden"}>
        <p class="autolock-custom-title">離開多久後上鎖</p>
        <div class="autolock-fields">
          ${field("h", "小時", 99, parts.h)}
          ${field("m", "分鐘", 59, parts.m)}
          ${field("s", "秒", 59, parts.s)}
        </div>
        <p class="autolock-preview" data-autolock-preview></p>
        <p class="pin-error autolock-error" data-autolock-error aria-live="polite"></p>
        <button type="button" class="btn btn-primary btn-block" data-autolock-apply>套用</button>
      </div>
      <button type="button" class="btn btn-ghost btn-block" data-close>完成</button>
    </div>`;
  const sheet = modalRoot.querySelector("[data-autolock-sheet]");
  const custom = modalRoot.querySelector("[data-autolock-custom]");
  const inputs = ["h", "m", "s"].map((k) => modalRoot.querySelector(`[data-autolock-${k}]`));
  const preview = modalRoot.querySelector("[data-autolock-preview]");
  const errorEl = modalRoot.querySelector("[data-autolock-error]");
  const readInputs = () => parseDurationInputs(...inputs.map((i) => i.value));

  const refreshPreview = () => {
    const r = readInputs();
    preview.textContent = r.ok ? `離開 ${formatDuration(r.seconds)}後上鎖` : "";
    if (r.ok) errorEl.textContent = "";
  };
  inputs.forEach((input) => {
    input.addEventListener("input", refreshPreview);
    input.addEventListener("focus", () => {
      window.setTimeout(() => input.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyCustom();
      }
    });
  });
  refreshPreview();

  function applyCustom() {
    const r = readInputs();
    if (!r.ok) {
      errorEl.textContent = r.error;
      haptic([12, 40, 18]);
      return;
    }
    setAutolock(String(r.seconds));
    haptic(10);
    toast(`已設定：離開 ${formatDuration(r.seconds)}後上鎖`, 2200);
    openAutolockSheet();
    renderHome();
  }
  modalRoot.querySelector("[data-autolock-apply]").addEventListener("click", applyCustom);

  // Keep the sheet above the iPhone keyboard.
  const vv = window.visualViewport;
  autolockSheetCleanup?.();
  const fit = () => {
    if (!sheet.isConnected) {
      stopFit();
      return;
    }
    if (!vv) return;
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    sheet.style.bottom = `${kb}px`;
    sheet.style.maxHeight = `${Math.max(240, vv.height - 12)}px`;
    // Keep the inputs and 套用 inside the visible part of the sheet.
    if (kb > 0 && inputs.includes(document.activeElement)) {
      const apply = modalRoot.querySelector("[data-autolock-apply]");
      const limit = sheet.getBoundingClientRect().bottom - 12;
      const over = apply.getBoundingClientRect().bottom - limit;
      if (over > 0) sheet.scrollTop += over;
    }
  };
  vv?.addEventListener("resize", fit);
  vv?.addEventListener("scroll", fit);
  const stopFit = () => {
    vv?.removeEventListener("resize", fit);
    vv?.removeEventListener("scroll", fit);
    if (autolockSheetCleanup === stopFit) autolockSheetCleanup = null;
  };
  autolockSheetCleanup = stopFit;
  fit();

  modalRoot.querySelectorAll("[data-close]").forEach((el) =>
    el.addEventListener("click", () => {
      stopFit();
      closeModal();
    })
  );
  modalRoot.querySelectorAll("[data-autolock]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const v = btn.dataset.autolock;
      haptic(6);
      if (v === "timeout") {
        // only show the inputs; nothing changes until 套用
        modalRoot.querySelectorAll("[data-autolock]").forEach((b) => {
          const on = b === btn;
          b.classList.toggle("on", on);
          b.setAttribute("aria-checked", String(on));
          b.querySelector(".autolock-check").textContent = on ? "✓" : "";
        });
        custom.hidden = false;
        inputs[1].focus({ preventScroll: true });
        return;
      }
      setAutolock(v);
      stopFit();
      openAutolockSheet();
      renderHome();
    })
  );
}

function autolockLabel() {
  return autolockLabelOf(getAutolock());
}

/* ---------- v51: keep push subscriptions healthy ---------- */
let lastPushCheck = 0;
let pushResetNoticed = false;
async function maybeRepairPush({ force = false } = {}) {
  const identity = getRole() ? chatIdentity(getRole(), getUserId()) : null;
  if (!identity || !getToken() || locked || !convosFor(identity).length) return;
  const now = Date.now();
  if (!force && now - lastPushCheck < 60_000) return;
  lastPushCheck = now;
  const result = await repairPush({ token: getToken(), identity });
  if (result === "reset" && !pushResetNoticed) {
    pushResetNoticed = true;
    toast("通知權限已重置，請到設定重新開啟", 3200);
  }
}

function boot() {
  // A session from before the two-player login has no token: sign in once more.
  if (getRole() && !getToken()) clearRole();
  applyScope();
  if (getRole()) chatViews.start();
  render();
  checkLockOnReturn();
  if (getRole()) window.setTimeout(() => void maybeRepairPush({ force: true }), 1500);
  if (getRole()) {
    void chatViews.consent.syncPending();
    void chatViews.consent.maybePrompt();
  }
  checkRemoteContent({ silent: true });
  void refreshWishes();
}
if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

registerServiceWorker();

export { go, toast, copyText, render };
