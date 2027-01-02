/**
 * 聊天 pages: D picks GREACE or MARISA; a player goes straight to the chat with D.
 * Messages arrive live through chat-live.js; history pages back 30 at a time.
 */
import { escapeHtml, haptic } from "./games.js";
import {
  CHAT_CONVOS,
  convosFor,
  canOpenConvo,
  peerOf,
  nameOf,
  makeMessageId,
  formatChatTime,
  formatListTime,
  mergeMessages,
  groupByDay,
  lastReadOwnId,
  totalUnread,
  cleanChatText,
  MAX_CHAT_TEXT,
} from "./chat.js";
import { listConvos, listMessages, sendMessage, sendLocation, uploadMedia, markRead, pushTest } from "./chat-api.js";
import { createChatMedia, PLUS_ICON, CAMERA_ICON, MIC_ICON } from "./chat-media-ui.js";
import { createLocationConsent, isConsentPlayer } from "./location-consent.js";
import { MEDIA_LABELS } from "./media.js";
import { createChatLive } from "./chat-live.js";
import { attachComposeToViewport } from "./chat-keyboard.js";
import { attachTimeReveal } from "./chat-time-swipe.js";
import { handleChatLinkClick, linkifyChatText } from "./chat-links.js";
import { parseChatGameText, DUEL_KIND_NAMES } from "./duel.js";
import { getPushPref, enablePush, disablePush, isPushSupported, isIOS, isStandalone } from "./push.js";

const CHAT_ICON = `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
  <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17H11l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5Z"/>
  <path d="M8 10.5h8M8 13.5h5"/>
</svg>`;
const BELL_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 16.5h11l-1.3-2V10a4.2 4.2 0 0 0-8.4 0v4.5l-1.3 2Z"/><path d="M10.3 19a1.8 1.8 0 0 0 3.4 0"/></svg>`;
const UNREAD_KEY = "task-game-box-chat-unread-v1";

export function createChatViews({ view, setChrome, go, toast, modalRoot, closeModal, getIdentity, getToken, currentRoute, openWallpaper, copyText: chatCopyText }) {
  // v51: chat links open a small menu instead of jumping straight out of the app.
  view.addEventListener("click", (event) => {
    handleChatLinkClick(event, { modalRoot, closeModal, toast, copyText: chatCopyText });
  });
  const live = createChatLive();
  const consent = createLocationConsent({ modalRoot, getIdentity, getToken, toast, closeModal });
  const media = createChatMedia({ modalRoot, closeModal, toast, getToken, getIdentity, consent });
  const summary = new Map(); // convo -> { unread, last, myReadAt, peerReadAt }
  const threads = new Map(); // convo -> { messages, hasMore, myReadAt, peerReadAt, loaded }
  const unreadListeners = new Set();
  let openConvo = null;
  let renderToken = 0;
  let readTimer = 0;
  let detachKeyboard = null;
  let detachTimeReveal = null;
  let detachExtras = null;

  /* ---------- unread ---------- */
  // Counts cached by v52 and earlier included LISA's chat.
  const UNREAD_SCOPE = CHAT_CONVOS.join(",");
  function cachedUnread() {
    try {
      const id = getIdentity() || "";
      const scope = localStorage.getItem(`${UNREAD_KEY}-scope:${id}`) || "greace,marisa,lisa";
      if (scope !== UNREAD_SCOPE) return 0;
      return Number(localStorage.getItem(`${UNREAD_KEY}:${id}`)) || 0;
    } catch {
      return 0;
    }
  }
  function unreadTotal() {
    if (!convosFor(getIdentity()).length) return 0;
    return summary.size ? totalUnread([...summary.values()]) : cachedUnread();
  }
  function emitUnread() {
    const n = unreadTotal();
    try {
      localStorage.setItem(`${UNREAD_KEY}:${getIdentity() || ""}`, String(n));
      localStorage.setItem(`${UNREAD_KEY}-scope:${getIdentity() || ""}`, UNREAD_SCOPE);
    } catch {
      // ignore
    }
    unreadListeners.forEach((fn) => fn(n));
    paintIndexBadges();
  }

  async function refreshSummary() {
    const token = getToken();
    if (!token || !getIdentity() || !convosFor(getIdentity()).length) return;
    try {
      const convos = await listConvos({ token });
      for (const c of convos) {
        if (canOpenConvo(getIdentity(), c.id)) summary.set(c.id, c);
      }
      emitUnread();
    } catch {
      // offline: keep the cached count
    }
  }

  /* ---------- live events ---------- */
  live.subscribe((event) => {
    if (event.type === "resume") {
      void onForeground();
      return;
    }
    if (event.type === "message" && event.message) {
      const msg = event.message;
      const convo = msg.convo;
      if (!canOpenConvo(getIdentity(), convo)) return;
      const thread = threads.get(convo);
      if (thread?.loaded) thread.messages = mergeMessages(thread.messages, [msg]);
      const sum = summary.get(convo) || { id: convo, unread: 0, myReadAt: 0, peerReadAt: 0 };
      sum.last = msg;
      const me = getIdentity();
      if (msg.sender !== me) {
        const viewing = openConvo === convo && document.visibilityState === "visible";
        if (!viewing) {
          sum.unread = (sum.unread || 0) + 1;
          if (!currentRoute().startsWith("chat")) toast(`${nameOf(msg.sender)} 傳來新訊息`, 2200);
          else if (openConvo && openConvo !== convo) toast(`${nameOf(convo)} 那邊有新訊息`, 2200);
        }
      }
      summary.set(convo, sum);
      emitUnread();
      if (openConvo === convo) {
        paintThread({ stick: true });
        scheduleRead();
      }
      if (currentRoute() === "chat" && !openConvo) paintIndexList();
      return;
    }
    if (event.type === "read") {
      const convo = event.convo;
      const me = getIdentity();
      const thread = threads.get(convo);
      const sum = summary.get(convo);
      if (event.reader === me) {
        if (thread) thread.myReadAt = Math.max(thread.myReadAt || 0, event.at);
        if (sum) {
          sum.myReadAt = Math.max(sum.myReadAt || 0, event.at);
          sum.unread = 0;
          emitUnread();
        }
      } else {
        if (thread) thread.peerReadAt = Math.max(thread.peerReadAt || 0, event.at);
        if (sum) sum.peerReadAt = Math.max(sum.peerReadAt || 0, event.at);
      }
      if (openConvo === convo) paintThread({ stick: false });
    }
  });

  /* ---------- back to the foreground (v42) ---------- */
  // What is drawn for a thread: message ids and their pending/failed state, plus read marks.
  function threadSignature(thread) {
    if (!thread?.loaded) return "";
    const ids = thread.messages.map((m) => `${m.id}${m.pending ? "p" : ""}${m.failed ? "f" : ""}`).join(",");
    return `${ids}|${thread.peerReadAt || 0}`;
  }

  let foregroundRun = null;
  let foregroundAgain = false;
  /**
   * Refetch what is on screen after the app returns from the background: the open
   * conversation's latest messages (repainted only if something changed, so a playing
   * video is left alone), or the chat list / home unread badges. A resume that arrives
   * while a refetch is running queues exactly one more run.
   */
  function onForeground() {
    if (foregroundRun) {
      foregroundAgain = true;
      return foregroundRun;
    }
    foregroundRun = (async () => {
      const summaryRun = refreshSummary();
      const convo = openConvo;
      if (convo) {
        const before = threadSignature(threads.get(convo));
        const thread = await loadLatest(convo);
        if (thread && openConvo === convo && threadSignature(thread) !== before) {
          // stick: keeps the view at the bottom only if the user was already near it.
          paintThread({ stick: true });
          scheduleRead();
        }
      }
      await summaryRun;
      if (currentRoute() === "chat" && !openConvo) paintIndexList();
    })().finally(() => {
      foregroundRun = null;
      if (foregroundAgain) {
        foregroundAgain = false;
        void onForeground();
      }
    });
    return foregroundRun;
  }

  function start() {
    const identity = getIdentity();
    const token = getToken();
    if (!identity || !token || !convosFor(identity).length) return stop();
    live.start(token, convosFor(identity));
    refreshSummary();
  }

  function stop() {
    live.stop();
    summary.clear();
    threads.clear();
    openConvo = null;
    media.clear();
  }

  /* ---------- home banner ---------- */
  function bannerHtml() {
    const identity = getIdentity();
    const mine = convosFor(identity);
    if (!mine.length) return "";
    const n = unreadTotal();
    const sub = identity === "D" ? `和 ${mine.map(nameOf).join("、")} 私聊` : "和 D 私聊";
    return `<button type="button" class="chat-banner" data-go="#/chat">
      <span class="chat-banner-icon">${CHAT_ICON}</span>
      <span class="chat-banner-text"><strong>聊天</strong><span>${escapeHtml(sub)}</span></span>
      <span class="chat-badge" data-chat-badge ${n > 0 ? "" : "hidden"}>${n > 99 ? "99+" : n}</span>
      <span class="wish-banner-go" aria-hidden="true">›</span>
    </button>`;
  }

  function paintIndexBadges() {
    const n = unreadTotal();
    document.querySelectorAll("[data-chat-badge]").forEach((el) => {
      el.hidden = n <= 0;
      el.textContent = n > 99 ? "99+" : String(n);
    });
  }

  function onUnreadChange(fn) {
    unreadListeners.add(fn);
    return () => unreadListeners.delete(fn);
  }

  /* ---------- notification settings ---------- */
  function openNotifySettings() {
    const identity = getIdentity();
    const on = getPushPref(identity);
    const supported = isPushSupported(window);
    const iosHint = isIOS(navigator) && !isStandalone(window);
    modalRoot.innerHTML = `
      <div class="backdrop" data-close></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="notify-title">
        <div class="sheet-handle"></div>
        <h2 id="notify-title">新訊息提醒</h2>
        <label class="toggle-row">
          <span class="grow"><strong>收到新訊息時通知我</strong><span class="faint">只會顯示「活動簽到已刷新」，不會顯示內容。</span></span>
          <input type="checkbox" class="switch" data-notify-toggle ${on ? "checked" : ""} ${supported || on ? "" : "disabled"} />
        </label>
        <p class="hint notify-hint">iPhone 要先用 Safari 的「分享 → 加入主畫面」，再從主畫面的圖示打開 App，才能收到通知（iOS 16.4 以上）。${
          iosHint ? "<br><strong>這台 iPhone 目前不是從主畫面打開的。</strong>" : ""
        }</p>
        ${supported ? "" : `<p class="faint">這個瀏覽器目前不支援通知。</p>`}
        <p class="faint" data-notify-status></p>
        <div class="toggle-row">
          <span class="grow"><strong>聊天背景</strong><span class="faint">只套用在聊天室。還沒選的話會用你的 App 背景。</span></span>
          <button type="button" class="btn btn-ghost" data-wallpaper-open>設定</button>
        </div>
        ${
          isConsentPlayer(identity)
            ? `<div class="toggle-row loc-setting">
          <span class="grow"><strong>位置</strong><span class="faint">目前：${escapeHtml(consent.currentSummary(identity))}。只有你在聊天按「位置」時才會取得一次。</span></span>
          <button type="button" class="btn btn-ghost" data-loc-change>重新選擇</button>
        </div>`
            : ""
        }
        <div class="stack">
          <button type="button" class="btn btn-ghost btn-block" data-notify-test ${on ? "" : "hidden"}>傳一則測試通知給自己</button>
          <button type="button" class="btn btn-ghost btn-block" data-close>關閉</button>
        </div>
      </div>`;
    const status = modalRoot.querySelector("[data-notify-status]");
    const toggle = modalRoot.querySelector("[data-notify-toggle]");
    const testBtn = modalRoot.querySelector("[data-notify-test]");
    modalRoot.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
    modalRoot.querySelector("[data-wallpaper-open]")?.addEventListener("click", () => {
      closeModal();
      openWallpaper?.("chat");
    });
    modalRoot.querySelector("[data-loc-change]")?.addEventListener("click", () => {
      closeModal();
      consent.maybePrompt({ force: true });
    });
    toggle.addEventListener("change", async () => {
      toggle.disabled = true;
      status.textContent = toggle.checked ? "開啟中…" : "關閉中…";
      try {
        if (toggle.checked) {
          await enablePush({ token: getToken(), identity });
          status.textContent = "已開啟。App 不在畫面上時，有新訊息會通知你。";
          testBtn.hidden = false;
        } else {
          await disablePush({ token: getToken(), identity });
          status.textContent = "已關閉。";
          testBtn.hidden = true;
        }
      } catch (err) {
        toggle.checked = getPushPref(identity);
        status.textContent = err?.message || "設定失敗，請稍後再試。";
      } finally {
        toggle.disabled = false;
      }
    });
    testBtn.addEventListener("click", async () => {
      try {
        const r = await pushTest({ token: getToken() });
        status.textContent = r.sent ? "已送出，幾秒內會收到。" : "這台裝置還沒有登記通知，請先關掉再打開一次。";
      } catch (err) {
        status.textContent = err?.message || "測試失敗。";
      }
    });
  }

  function chrome(title, back = true) {
    setChrome({ title, back, extraLabel: "新訊息提醒", onExtra: openNotifySettings });
    const extra = document.getElementById("btn-extra");
    if (extra && !extra.dataset.bell) {
      extra.dataset.prevIcon = extra.innerHTML;
    }
    if (extra) {
      extra.innerHTML = BELL_ICON;
      extra.dataset.bell = "1";
    }
  }

  /* ---------- conversation list (D) ---------- */
  function paintIndexList() {
    const list = view.querySelector("[data-chat-list]");
    if (!list) return;
    const identity = getIdentity();
    list.innerHTML = convosFor(identity)
      .map((convo) => {
        const s = summary.get(convo) || {};
        const peer = peerOf(identity, convo);
        const last = s.last;
        const preview = last ? `${last.sender === identity ? "你：" : ""}${last.text}` : "還沒有訊息";
        return `<button type="button" class="chat-row" data-open="${convo}">
          <span class="chat-avatar">${escapeHtml(nameOf(peer).slice(0, 1))}</span>
          <span class="grow">
            <span class="chat-row-top"><strong>${escapeHtml(nameOf(peer))}</strong><span class="faint">${last ? escapeHtml(formatListTime(last.createdAt)) : ""}</span></span>
            <span class="chat-row-preview${s.unread ? " is-unread" : ""}">${escapeHtml(preview)}</span>
          </span>
          ${s.unread ? `<span class="chat-badge">${s.unread > 99 ? "99+" : s.unread}</span>` : ""}
        </button>`;
      })
      .join("");
    list.querySelectorAll("[data-open]").forEach((btn) => btn.addEventListener("click", () => go(`/chat/${btn.dataset.open}`)));
  }

  function renderChatIndex() {
    const identity = getIdentity();
    const mine = convosFor(identity);
    if (identity !== "D") {
      if (mine[0]) go(`/chat/${mine[0]}`, { replace: true });
      else go("/", { replace: true });
      return;
    }
    openConvo = null;
    renderToken += 1;
    chrome("聊天");
    view.innerHTML = `
      <p class="hint">選一個人聊天。她們只看得到自己和你的對話。</p>
      <div class="chat-list" data-chat-list></div>`;
    paintIndexList();
    refreshSummary().then(paintIndexList);
  }

  /* ---------- one conversation ---------- */
  function threadScroller() {
    const inner = view.querySelector(".chat-view");
    if (inner && document.body.classList.contains("is-chat")) return inner;
    return document.scrollingElement || document.documentElement;
  }
  function nearBottom() {
    const doc = threadScroller();
    return doc.scrollHeight - (doc.scrollTop + doc.clientHeight) < 160;
  }
  function toBottom() {
    const doc = threadScroller();
    doc.scrollTop = doc.scrollHeight;
  }

  /** v47: while a photo / video / voice is uploading, show how far it got (「傳送中 42%」). */
  function uploadStateText(msg) {
    return Number.isFinite(msg.uploadPct) && msg.uploadPct > 0 ? `傳送中 ${Math.min(99, Math.round(msg.uploadPct * 100))}%` : "傳送中…";
  }

  function messageHtml(msg, me, readId) {
    const mine = msg.sender === me;
    // v43: the time is hidden on the right and slides in when the list is dragged left;
    // 「已讀」 text is replaced by one small dot on the latest read message of mine.
    const state = msg.failed
      ? `<button type="button" class="chat-retry" data-retry="${escapeHtml(msg.id)}">沒送出，點一下重試</button>`
      : msg.pending
        ? `<span class="faint" data-upload-state="${escapeHtml(msg.id)}">${uploadStateText(msg)}</span>`
        : "";
    const time = formatChatTime(msg.createdAt);
    const readMark = mine && msg.id === readId ? `<span class="chat-read-dot" role="img" aria-label="已讀" title="已讀"></span>` : "";
    const isMedia = ["image", "video", "audio", "location"].includes(msg.kind);
    const game = isMedia ? null : parseChatGameText(msg.text);
    const bubble = isMedia
      ? media.mediaBubble(msg, mine)
      : game?.type === "invite"
        ? `<div class="chat-bubble chat-card"><span class="chat-card-icon">🎲</span><span class="chat-card-text"><strong>${escapeHtml(mine ? "你發出對戰邀請" : `${nameOf(msg.sender)} 邀請你對戰`)}</strong><span>${escapeHtml(DUEL_KIND_NAMES[game.kind])}・兩支手機連線</span></span><button type="button" class="chat-card-btn" data-duel-go>${mine ? "查看" : "加入"}</button></div>`
        : game?.type === "result"
          ? `<div class="chat-bubble chat-game-line" data-duel-go role="button" tabindex="0">${escapeHtml(msg.text)}</div>`
          : `<div class="chat-bubble">${linkifyChatText(msg.text)}</div>`;
    return `<li class="chat-msg ${mine ? "is-mine" : "is-theirs"}${game ? " is-game" : ""}${isMedia ? ` is-media is-${msg.kind}` : ""}${msg.pending ? " is-pending" : ""}${msg.failed ? " is-failed" : ""}" data-id="${escapeHtml(msg.id)}">
      <div class="chat-bubble-wrap">${bubble}${readMark}</div>
      ${state ? `<div class="chat-meta">${state}</div>` : ""}
      <span class="chat-time-reveal" aria-hidden="true">${escapeHtml(time)}</span>
    </li>`;
  }

  function paintThread({ stick = false, keepOffset = null } = {}) {
    if (!openConvo) return;
    const list = view.querySelector("[data-chat-thread]");
    if (!list) return;
    const thread = threads.get(openConvo);
    const me = getIdentity();
    const wasNear = nearBottom();
    if (!thread?.loaded) {
      list.innerHTML = `<li class="chat-empty faint">載入中…</li>`;
      return;
    }
    const readId = lastReadOwnId(thread.messages, me, thread.peerReadAt || 0);
    const groups = groupByDay(thread.messages);
    list.innerHTML = groups.length
      ? groups
          .map((g) => `<li class="chat-day"><span>${escapeHtml(g.label)}</span></li>${g.messages.map((m) => messageHtml(m, me, readId)).join("")}`)
          .join("")
      : `<li class="chat-empty faint">還沒有訊息，打聲招呼吧。</li>`;
    const more = view.querySelector("[data-chat-more]");
    if (more) more.hidden = !thread.hasMore;
    list.querySelectorAll("[data-retry]").forEach((btn) => btn.addEventListener("click", () => resend(btn.dataset.retry)));
    list.querySelectorAll("[data-duel-go]").forEach((el) => el.addEventListener("click", () => go(`/duel/${openConvo}`)));
    media.hydrate(list, openConvo, thread.messages);
    if (keepOffset != null) {
      const doc = threadScroller();
      doc.scrollTop = doc.scrollHeight - keepOffset;
    } else if (stick && wasNear) toBottom();
  }

  async function loadLatest(convo) {
    const token = getToken();
    try {
      const page = await listMessages({ token, convo, limit: 30 });
      const prev = threads.get(convo);
      // v42: keep everything already loaded (older pages too) and merge the fresh latest
      // page in; the server copy wins over a pending/failed local copy.
      const thread = {
        messages: mergeMessages(prev?.loaded ? prev.messages : [], page.messages),
        hasMore: prev?.loaded ? prev.hasMore || page.hasMore : page.hasMore,
        myReadAt: page.myReadAt,
        peerReadAt: page.peerReadAt,
        loaded: true,
      };
      threads.set(convo, thread);
      return thread;
    } catch (err) {
      if (!threads.get(convo)?.loaded) {
        const list = view.querySelector("[data-chat-thread]");
        if (list && openConvo === convo) list.innerHTML = `<li class="chat-empty faint">${escapeHtml(err?.offline ? "目前連不上伺服器。" : err?.message || "載入失敗。")}</li>`;
      }
      return null;
    }
  }

  async function loadOlder() {
    const convo = openConvo;
    const thread = threads.get(convo);
    if (!thread?.loaded || !thread.hasMore) return;
    const oldest = thread.messages.find((m) => !m.pending && !m.failed);
    const btn = view.querySelector("[data-chat-more]");
    if (btn) btn.disabled = true;
    try {
      const page = await listMessages({ token: getToken(), convo, before: oldest?.createdAt, limit: 30 });
      if (openConvo !== convo) return;
      const doc = threadScroller();
      const offset = doc.scrollHeight - doc.scrollTop;
      thread.messages = mergeMessages(page.messages, thread.messages);
      thread.hasMore = page.hasMore;
      paintThread({ keepOffset: offset });
    } catch (err) {
      toast(err?.message || "載入失敗", 2200);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function scheduleRead() {
    window.clearTimeout(readTimer);
    readTimer = window.setTimeout(async () => {
      const convo = openConvo;
      if (!convo || document.visibilityState !== "visible") return;
      const thread = threads.get(convo);
      const me = getIdentity();
      const latestTheirs = [...(thread?.messages || [])].reverse().find((m) => m.sender !== me && !m.pending);
      if (!latestTheirs || latestTheirs.createdAt <= (thread.myReadAt || 0)) {
        const sum = summary.get(convo);
        if (sum && sum.unread) {
          sum.unread = 0;
          emitUnread();
        }
        return;
      }
      thread.myReadAt = latestTheirs.createdAt;
      const sum = summary.get(convo);
      if (sum) {
        sum.unread = 0;
        sum.myReadAt = latestTheirs.createdAt;
      }
      emitUnread();
      try {
        await markRead({ token: getToken(), convo, at: latestTheirs.createdAt });
      } catch {
        // retried next time the chat opens
      }
    }, 350);
  }

  /** Send one message of any kind: plain text, a location card, or an uploaded photo / video / voice. */
  async function transmit(convo, msg) {
    if (msg.kind === "location") return sendLocation({ token: getToken(), convo, id: msg.id, loc: msg.loc });
    if (msg.kind === "image" || msg.kind === "video" || msg.kind === "audio") {
      const payload = media.payloadOf(msg.id);
      if (!payload) throw new Error("這個檔案已經找不到了，請重新選一次。");
      const saved = await uploadMedia({
        token: getToken(),
        convo,
        id: msg.id,
        kind: payload.kind,
        blob: payload.blob,
        mime: payload.mime,
        dur: payload.dur,
        w: payload.w,
        h: payload.h,
        onProgress: (ratio) => {
          msg.uploadPct = ratio;
          // update just this label, so the thread is not repainted on every progress event
          const label = view.querySelector(`[data-upload-state="${CSS.escape(msg.id)}"]`);
          if (label) label.textContent = uploadStateText(msg);
        },
      });
      media.settle(msg.id);
      return saved;
    }
    return sendMessage({ token: getToken(), convo, id: msg.id, text: msg.text });
  }

  async function deliver(convo, msg) {
    try {
      const saved = await transmit(convo, msg);
      const thread = threads.get(convo);
      if (thread) thread.messages = mergeMessages(thread.messages.filter((m) => m.id !== msg.id), [saved]);
      const sum = summary.get(convo);
      if (sum) sum.last = saved;
    } catch (err) {
      const thread = threads.get(convo);
      if (thread) thread.messages = thread.messages.map((m) => (m.id === msg.id ? { ...m, pending: false, failed: true } : m));
      toast(err?.message || "沒送出", 2400);
    }
    if (openConvo === convo) paintThread({ stick: true });
  }

  /** Show a media or location message right away (dimmed, 「傳送中…」) and send it. */
  function queueExtra(convo, fields) {
    const msg = { id: makeMessageId(), convo, sender: getIdentity(), createdAt: Date.now(), pending: true, ...fields };
    const thread = threads.get(convo) || { messages: [], hasMore: false, myReadAt: 0, peerReadAt: 0, loaded: true };
    thread.messages = mergeMessages(thread.messages, [msg]);
    threads.set(convo, thread);
    haptic(6);
    if (openConvo === convo) {
      paintThread();
      toBottom();
      window.setTimeout(toBottom, 80);
    }
    return deliver(convo, msg);
  }

  function sendMediaPayload(convo, payload) {
    const id = makeMessageId();
    // The id is chosen here so the sender's own copy (a blob: URL) is found again when the saved message replaces this one.
    media.remember(id, payload);
    const msg = {
      id,
      convo,
      sender: getIdentity(),
      text: MEDIA_LABELS[payload.kind],
      createdAt: Date.now(),
      pending: true,
      kind: payload.kind,
      media: { mime: payload.mime, size: payload.blob.size, dur: payload.dur, w: payload.w, h: payload.h },
    };
    const thread = threads.get(convo) || { messages: [], hasMore: false, myReadAt: 0, peerReadAt: 0, loaded: true };
    thread.messages = mergeMessages(thread.messages, [msg]);
    threads.set(convo, thread);
    haptic(6);
    if (openConvo === convo) {
      paintThread();
      toBottom();
      window.setTimeout(toBottom, 80);
    }
    return deliver(convo, msg);
  }

  function resend(id) {
    const convo = openConvo;
    const thread = threads.get(convo);
    const msg = thread?.messages.find((m) => m.id === id);
    if (!msg) return;
    thread.messages = thread.messages.map((m) => (m.id === id ? { ...m, pending: true, failed: false } : m));
    paintThread({ stick: true });
    deliver(convo, msg);
  }

  function renderConversation(convo) {
    const identity = getIdentity();
    if (!canOpenConvo(identity, convo)) {
      go("/chat", { replace: true });
      return;
    }
    openConvo = convo;
    const myRender = ++renderToken;
    const peer = peerOf(identity, convo);
    chrome(nameOf(peer));
    document.body.classList.add("is-chat");
    const page = document.scrollingElement || document.documentElement;
    if (page) page.scrollTop = 0;
    window.scrollTo(0, 0);
    view.innerHTML = `
      <section class="chat-view">
        <button type="button" class="btn btn-ghost btn-block chat-more" data-chat-more hidden>載入更早的訊息</button>
        <ul class="chat-thread" data-chat-thread></ul>
      </section>
      <form class="chat-compose" data-chat-compose>
        <div class="chat-rec" data-chat-rec hidden role="status"><span class="chat-rec-dot"></span><strong>錄音中 <span data-rec-time>0:00</span></strong><span class="faint" data-rec-hint>往左滑取消，放開送出</span></div>
        <button type="button" class="chat-plus" data-chat-plus aria-label="更多" title="更多">${PLUS_ICON}</button>
        <button type="button" class="chat-game-btn" data-chat-game aria-label="邀請對戰" title="邀請對戰">🎲</button>
        <textarea rows="1" maxlength="${MAX_CHAT_TEXT}" placeholder="輸入訊息" aria-label="輸入訊息"></textarea>
        <button type="button" class="chat-icon-btn chat-cam" data-chat-camera aria-label="相機" title="相機">${CAMERA_ICON}</button>
        <button type="button" class="chat-icon-btn chat-mic" data-chat-mic aria-label="按住錄音" title="按住錄音，放開送出">${MIC_ICON}</button>
        <button type="submit" class="chat-send" aria-label="送出" hidden>送出</button>
        <input type="file" accept="image/*,video/*" capture="environment" data-chat-camera-input hidden />
        <input type="file" accept="image/*,video/*" multiple data-chat-album-input hidden />
      </form>`;
    const form = view.querySelector("[data-chat-compose]");
    const area = form.querySelector("textarea");
    const sendBtn = form.querySelector(".chat-send");
    const micBtn = form.querySelector("[data-chat-mic]");
    const fit = () => {
      area.style.height = "auto";
      area.style.height = `${Math.min(120, area.scrollHeight)}px`;
      // Like other chat apps: the mic turns into 送出 once there is something to send.
      const hasText = area.value.trim().length > 0;
      sendBtn.hidden = !hasText;
      micBtn.hidden = hasText;
    };
    area.addEventListener("input", fit);
    area.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && window.matchMedia("(pointer: fine)").matches) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = cleanChatText(area.value);
      if (!text) return;
      const msg = { id: makeMessageId(), convo, sender: identity, text, createdAt: Date.now(), pending: true };
      const thread = threads.get(convo) || { messages: [], hasMore: false, myReadAt: 0, peerReadAt: 0, loaded: true };
      thread.messages = mergeMessages(thread.messages, [msg]);
      threads.set(convo, thread);
      area.value = "";
      fit();
      haptic(6);
      paintThread();
      toBottom();
      deliver(convo, msg);
    });
    view.querySelector("[data-chat-more]").addEventListener("click", loadOlder);
    form.querySelector("[data-chat-game]").addEventListener("click", () => go(`/duel/${convo}`));
    detachExtras?.();
    detachExtras = media.bindCompose(form, {
      onMedia: (payload) => sendMediaPayload(convo, payload),
      onLocation: (loc) => queueExtra(convo, { text: MEDIA_LABELS.location, kind: "location", loc }),
    });
    detachTimeReveal?.();
    detachTimeReveal = attachTimeReveal(view.querySelector(".chat-view"));
    detachKeyboard?.();
    detachKeyboard = attachComposeToViewport(form, {
      onOpen: () => {
        // Keyboard just opened: keep the newest messages right above the input.
        toBottom();
        window.setTimeout(toBottom, 120);
      },
    });

    paintThread();
    toBottom();
    loadLatest(convo).then((thread) => {
      if (myRender !== renderToken || openConvo !== convo) return;
      if (thread) {
        paintThread();
        toBottom();
        scheduleRead();
      }
    });
  }

  /** Called by the app on every route change so it knows whether a chat is on screen. */
  function leave() {
    openConvo = null;
    detachExtras?.();
    detachExtras = null;
    detachKeyboard?.();
    detachKeyboard = null;
    detachTimeReveal?.();
    detachTimeReveal = null;
    document.body.classList.remove("is-chat");
    const extra = document.getElementById("btn-extra");
    if (extra?.dataset.bell) {
      extra.innerHTML = extra.dataset.prevIcon || extra.innerHTML;
      delete extra.dataset.bell;
    }
  }

  return { renderChatIndex, renderConversation, leave, start, stop, refreshSummary, bannerHtml, unreadTotal, onUnreadChange, openNotifySettings, live, consent };
}
