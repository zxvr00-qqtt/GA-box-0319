/**
 * Keeps one WebSocket per conversation open while the app is in the foreground, so new
 * messages and read marks arrive instantly and the Worker knows not to send a push.
 * Sockets close when the app goes to the background (then pushes take over).
 */
import { chatSocketUrl } from "./chat-api.js";

const PING_MS = 25 * 1000;

export function createChatLive({ urlFor = chatSocketUrl, WebSocketImpl = globalThis.WebSocket, doc = globalThis.document, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, setIntervalFn = setInterval, clearIntervalFn = clearInterval } = {}) {
  const listeners = new Set();
  const sockets = new Map(); // convo -> { ws, ping, retry, attempts }
  let token = "";
  let convos = [];
  let running = false;
  let hiddenSeen = false; // the page went to the background since the last resume
  let resumeTimer = 0;

  const emit = (event) => listeners.forEach((fn) => fn(event));

  function close(convo) {
    const entry = sockets.get(convo);
    if (!entry) return;
    clearIntervalFn(entry.ping);
    clearTimeoutFn(entry.retry);
    entry.closing = true;
    try {
      entry.ws?.close(1000, "bye");
    } catch {
      // ignore
    }
    sockets.delete(convo);
    emit({ type: "status", convo, connected: false });
  }

  function open(convo) {
    if (!running || !token || !WebSocketImpl) return;
    if (doc && doc.visibilityState === "hidden") return;
    const prev = sockets.get(convo);
    if (prev && prev.ws && prev.ws.readyState <= 1) return;
    const entry = prev || { attempts: 0 };
    let ws;
    try {
      ws = new WebSocketImpl(urlFor(convo, token));
    } catch {
      return;
    }
    entry.ws = ws;
    entry.closing = false;
    sockets.set(convo, entry);
    ws.onopen = () => {
      entry.attempts = 0;
      clearIntervalFn(entry.ping);
      entry.ping = setIntervalFn(() => {
        try {
          if (ws.readyState === 1) ws.send("ping");
        } catch {
          // ignore
        }
      }, PING_MS);
      emit({ type: "status", convo, connected: true });
    };
    ws.onmessage = (event) => {
      if (event.data === "pong") return;
      let data = null;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data && data.type) emit({ ...data, convo: data.convo || data.message?.convo || convo });
    };
    ws.onclose = (event) => {
      clearIntervalFn(entry.ping);
      if (entry.closing || !running || sockets.get(convo) !== entry) return;
      emit({ type: "status", convo, connected: false });
      if (event?.code === 1008 || event?.code === 4401) return;
      entry.attempts += 1;
      const wait = Math.min(30000, 1000 * 2 ** Math.min(entry.attempts, 5));
      entry.retry = setTimeoutFn(() => open(convo), wait);
    };
    ws.onerror = () => {};
  }

  const win = doc?.defaultView || globalThis.window || null;
  const RESUME_DEBOUNCE_MS = 250;

  function goBackground() {
    if (!running) return;
    hiddenSeen = true;
    clearTimeoutFn(resumeTimer);
    resumeTimer = 0;
    [...sockets.keys()].forEach(close);
  }

  // v42: iOS home-screen apps do not always fire visibilitychange when they come back
  // (and a socket can die silently while suspended), so pageshow, focus and online
  // also count as "back in the foreground". Several of them firing together are
  // collapsed into one resume.
  function comeForeground(reason) {
    if (!running) return;
    if (doc && doc.visibilityState === "hidden") return;
    clearTimeoutFn(resumeTimer);
    resumeTimer = setTimeoutFn(() => {
      resumeTimer = 0;
      if (!running || (doc && doc.visibilityState === "hidden")) return;
      const wasAway = hiddenSeen;
      hiddenSeen = false;
      convos.forEach((convo) => {
        const entry = sockets.get(convo);
        const state = entry?.ws?.readyState;
        if (wasAway && entry && state !== undefined && state <= 1) {
          // Was away: the socket may be silently dead but still say OPEN. Reconnect.
          close(convo);
        }
        open(convo);
      });
      emit({ type: "resume", reason, wasAway });
    }, RESUME_DEBOUNCE_MS);
  }

  function onVisibility() {
    if (!running) return;
    if (doc.visibilityState === "hidden") goBackground();
    else comeForeground("visibilitychange");
  }
  const onPageShow = (e) => comeForeground(e?.persisted ? "pageshow-persisted" : "pageshow");
  const onFocus = () => comeForeground("focus");
  const onOnline = () => comeForeground("online");
  // pagehide also fires for ordinary in-app navigations on some engines, so only treat
  // it as "away" when the page is actually hidden.
  const onPageHide = () => {
    if (!doc || doc.visibilityState === "hidden") goBackground();
  };
  const onFreeze = () => goBackground();

  return {
    start(nextToken, nextConvos) {
      const same = running && token === nextToken && nextConvos.join() === convos.join();
      if (same) return;
      this.stop();
      token = nextToken;
      convos = [...nextConvos];
      running = true;
      doc?.addEventListener?.("visibilitychange", onVisibility);
      doc?.addEventListener?.("freeze", onFreeze);
      win?.addEventListener?.("pageshow", onPageShow);
      win?.addEventListener?.("pagehide", onPageHide);
      win?.addEventListener?.("focus", onFocus);
      win?.addEventListener?.("online", onOnline);
      convos.forEach(open);
    },
    stop() {
      running = false;
      doc?.removeEventListener?.("visibilitychange", onVisibility);
      doc?.removeEventListener?.("freeze", onFreeze);
      win?.removeEventListener?.("pageshow", onPageShow);
      win?.removeEventListener?.("pagehide", onPageHide);
      win?.removeEventListener?.("focus", onFocus);
      win?.removeEventListener?.("online", onOnline);
      clearTimeoutFn(resumeTimer);
      resumeTimer = 0;
      hiddenSeen = false;
      [...sockets.keys()].forEach(close);
      token = "";
      convos = [];
    },
    isConnected(convo) {
      return sockets.get(convo)?.ws?.readyState === 1;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
