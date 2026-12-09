/**
 * Location, send-only (v34).
 *
 * GREACE and MARISA are asked once per install, right after logging in, whether she is willing
 * to send her location from the chat. 允許 triggers the system permission with ONE
 * getCurrentPosition call whose result is thrown away. The answer and what the browser then said
 * (granted / denied) go to the Worker for D to read. A position is only ever read again when she
 * taps 位置 in the chat, and then it goes into that one chat message. There is no watchPosition,
 * no background reading and no silent send anywhere in the app.
 */
import { getLocationConsent, putLocationConsent } from "./chat-api.js";
import { escapeHtml } from "./games.js";
import { formatChatDay, formatChatTime, nameOf } from "./chat.js";

export const CONSENT_KEY = "task-game-box-location-choice-v1";
export const CONSENT_PLAYERS = Object.freeze(["greace", "marisa", "lisa"]);

export function isConsentPlayer(identity) {
  return CONSENT_PLAYERS.includes(identity);
}

const storageOf = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
};

/** What this install remembers: { choice, permission, at, synced } or null. */
export function readLocalChoice(identity, storage = storageOf()) {
  try {
    const raw = storage?.getItem(`${CONSENT_KEY}:${identity}`);
    const rec = raw ? JSON.parse(raw) : null;
    return rec && (rec.choice === "allow" || rec.choice === "deny") ? rec : null;
  } catch {
    return null;
  }
}

export function saveLocalChoice(identity, rec, storage = storageOf()) {
  try {
    storage?.setItem(`${CONSENT_KEY}:${identity}`, JSON.stringify(rec));
  } catch {
    // private mode: she will just be asked again next time
  }
}

/** The question is shown to a player whose install has no answer yet. */
export function needsConsentPrompt(identity, storage = storageOf()) {
  return isConsentPlayer(identity) && !readLocalChoice(identity, storage);
}

export function deviceLabel(nav = globalThis.navigator, win = globalThis.window) {
  const ua = String(nav?.userAgent || "");
  const standalone = nav?.standalone === true || win?.matchMedia?.("(display-mode: standalone)")?.matches === true;
  const kind = /iphone/i.test(ua) ? "iPhone" : /ipad/i.test(ua) ? "iPad" : /android/i.test(ua) ? "Android" : "電腦";
  return `${kind}・${standalone ? "主畫面 App" : "瀏覽器"}`;
}

/** "granted" | "denied" | "prompt" | "unknown" from the Permissions API (Safari 16+ has it for geolocation). */
export async function readPermissionState(nav = globalThis.navigator) {
  try {
    const status = await nav?.permissions?.query?.({ name: "geolocation" });
    return ["granted", "denied", "prompt"].includes(status?.state) ? status.state : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * One getCurrentPosition whose coordinates are discarded: it exists only to make the system show
 * its permission question. Returns "granted" | "denied" | "unavailable" | "unknown".
 */
export async function askSystemPermission(nav = globalThis.navigator) {
  const geo = nav?.geolocation;
  if (!geo?.getCurrentPosition) return "unavailable";
  const outcome = await new Promise((resolve) => {
    geo.getCurrentPosition(
      () => resolve("granted"),
      (err) => resolve(err?.code === 1 ? "denied" : "error"),
      { enableHighAccuracy: false, timeout: 20000, maximumAge: 600000 }
    );
  });
  if (outcome !== "error") return outcome;
  // Timed out or no fix: the permission may still have been given.
  const state = await readPermissionState(nav);
  return state === "granted" || state === "denied" ? state : "unknown";
}

export const CHOICE_LABEL = Object.freeze({ allow: "允許", deny: "不允許" });
export const PERMISSION_LABEL = Object.freeze({
  granted: "系統：已允許",
  denied: "系統：已拒絕",
  prompt: "系統：還沒問過",
  unavailable: "系統：這台不支援",
  unknown: "系統：不確定",
});

export function formatLogTime(ts) {
  return `${formatChatDay(ts)} ${formatChatTime(ts)}`;
}

/* ------------------------------------------------------------------ the question (players) */

export function createLocationConsent({ modalRoot, getIdentity, getToken, toast, closeModal }) {
  /** Send the answer to D's log; remember locally either way. Returns true when the server has it. */
  async function record(identity, choice, permission) {
    const rec = { choice, permission, at: Date.now(), synced: false };
    saveLocalChoice(identity, rec);
    try {
      await putLocationConsent({ token: getToken(), choice, permission, device: deviceLabel() });
      rec.synced = true;
      saveLocalChoice(identity, rec);
      return true;
    } catch {
      return false;
    }
  }

  /** An answer that could not be sent (offline) is sent the next time the app starts or someone logs in. */
  async function syncPending() {
    const identity = getIdentity();
    if (!isConsentPlayer(identity) || !getToken()) return;
    const rec = readLocalChoice(identity);
    if (!rec || rec.synced) return;
    try {
      await putLocationConsent({ token: getToken(), choice: rec.choice, permission: rec.permission || "unknown", device: deviceLabel() });
      saveLocalChoice(identity, { ...rec, synced: true });
    } catch {
      // try again next start
    }
  }

  function currentSummary(identity) {
    const rec = readLocalChoice(identity);
    if (!rec) return "還沒選擇";
    return `${CHOICE_LABEL[rec.choice]}（${PERMISSION_LABEL[rec.permission] || PERMISSION_LABEL.unknown}）`;
  }

  /** Show the question. `force` asks again even when this install already answered. */
  function maybePrompt({ force = false } = {}) {
    const identity = getIdentity();
    if (!isConsentPlayer(identity)) return Promise.resolve(null);
    if (!force && !needsConsentPrompt(identity)) return Promise.resolve(null);
    // The page may have closed an earlier question (a route change clears the modal), so look at the DOM.
    if (modalRoot.querySelector("[data-loc-allow]")) return Promise.resolve(null);
    return new Promise((resolve) => {
      const previous = readLocalChoice(identity);
      modalRoot.innerHTML = `
        <div class="backdrop" data-loc-backdrop></div>
        <div class="dialog loc-dialog" role="dialog" aria-modal="true" aria-labelledby="loc-title">
          <h2 id="loc-title">要開啟「位置」功能嗎？</h2>
          <p>位置只會在你按下聊天裡的「位置」時，才取得<strong>一次</strong>你現在的位置，傳給 D。</p>
          <ul class="loc-points">
            <li>不會在背景追蹤你，也不會自動傳送。</li>
            <li>沒有按「位置」，就不會取得你的位置。</li>
            <li>D 看得到你選了「允許」還是「不允許」，以及你自己傳出去的位置。</li>
          </ul>
          ${previous ? `<p class="faint">目前的選擇：${escapeHtml(currentSummary(identity))}</p>` : ""}
          <div class="stack">
            <button type="button" class="btn btn-primary btn-block" data-loc-allow>允許</button>
            <button type="button" class="btn btn-ghost btn-block" data-loc-deny>不允許</button>
          </div>
          <p class="faint loc-status" data-loc-status role="status"></p>
        </div>`;
      const status = modalRoot.querySelector("[data-loc-status]");
      const buttons = [...modalRoot.querySelectorAll("[data-loc-allow], [data-loc-deny]")];
      const finish = (result) => {
        closeModal();
        resolve(result);
      };
      modalRoot.querySelector("[data-loc-deny]").addEventListener("click", async () => {
        buttons.forEach((b) => (b.disabled = true));
        const permission = await readPermissionState();
        const sent = await record(identity, "deny", permission);
        toast(sent ? "已記下：不允許。想傳位置時，在聊天按 ＋ → 位置 會再問你。" : "已記下，連上網路後會自動回報。", 2800);
        finish({ choice: "deny", permission });
      });
      modalRoot.querySelector("[data-loc-allow]").addEventListener("click", async () => {
        buttons.forEach((b) => (b.disabled = true));
        status.textContent = "請在跳出的視窗按「允許」…";
        const permission = await askSystemPermission();
        const sent = await record(identity, "allow", permission);
        if (permission === "denied") toast("你在系統那邊選了不允許。之後想傳位置，要到 iPhone 設定開啟。", 3600);
        else if (permission === "granted") toast(sent ? "已允許。要傳位置時，在聊天按 ＋ → 位置。" : "已允許，連上網路後會自動回報。", 2800);
        else toast("已記下你的選擇。", 2200);
        finish({ choice: "allow", permission });
      });
    });
  }

  return { maybePrompt, syncPending, currentSummary };
}

/* ------------------------------------------------------------------ D's log */

function playerCard(id, rec) {
  const name = nameOf(id);
  if (!rec) {
    return `<article class="loc-card"><h3>${escapeHtml(name)}</h3><p class="loc-choice is-none">還沒有選擇</p><p class="faint">她登入後會被問一次。</p></article>`;
  }
  return `<article class="loc-card">
    <h3>${escapeHtml(name)}</h3>
    <p class="loc-choice ${rec.choice === "allow" ? "is-allow" : "is-deny"}">${escapeHtml(CHOICE_LABEL[rec.choice] || rec.choice)}</p>
    <p class="faint">${escapeHtml(PERMISSION_LABEL[rec.permission] || PERMISSION_LABEL.unknown)}</p>
    <p class="faint">${escapeHtml(formatLogTime(rec.updatedAt))}${rec.device ? `・${escapeHtml(rec.device)}` : ""}</p>
  </article>`;
}

export function locationLogHtml(data) {
  const players = data?.players || {};
  const log = data?.log || [];
  return `
    <p class="hint">這裡只記錄 GREACE、MARISA、LISA 在 App 裡選了「允許」或「不允許」，以及系統那邊最後的定位權限。App 不會追蹤任何人的位置；你只會看到她們自己按聊天裡「位置」傳給你的那幾筆。</p>
    <div class="loc-cards">${CONSENT_PLAYERS.map((id) => playerCard(id, players[id])).join("")}</div>
    <h3 class="loc-log-title">選擇紀錄</h3>
    ${
      log.length
        ? `<ul class="loc-log">${log
            .map(
              (e) => `<li class="loc-log-row">
        <span class="loc-log-who">${escapeHtml(nameOf(e.player))}</span>
        <span class="loc-choice ${e.choice === "allow" ? "is-allow" : "is-deny"}">${escapeHtml(CHOICE_LABEL[e.choice] || e.choice)}</span>
        <span class="faint grow">${escapeHtml(PERMISSION_LABEL[e.permission] || PERMISSION_LABEL.unknown)}${e.device ? `・${escapeHtml(e.device)}` : ""}</span>
        <span class="faint loc-log-time">${escapeHtml(formatLogTime(e.at))}</span>
      </li>`
            )
            .join("")}</ul>`
        : `<p class="faint">還沒有紀錄。GREACE、MARISA、LISA 登入後會各被問一次。</p>`
    }`;
}

export function renderLocationLog({ view, setChrome, getToken }) {
  setChrome({ title: "位置權限紀錄", back: true });
  view.innerHTML = `<section class="loc-view"><p class="faint" data-loc-loading>載入中…</p></section>`;
  const root = view.querySelector(".loc-view");
  getLocationConsent({ token: getToken() })
    .then((data) => {
      if (!root.isConnected) return;
      root.innerHTML = locationLogHtml(data);
    })
    .catch((err) => {
      if (root.isConnected) root.innerHTML = `<p class="faint">${escapeHtml(err?.message || "載入失敗。")}</p>`;
    });
}
