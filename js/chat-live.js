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

  function onVisibility() {
    if (!running) return;
    if (doc.visibilityState === "hidden") {
      [...sockets.keys()].forEach(close);
    } else {
      convos.forEach(open);
      emit({ type: "resume" });
    }
  }

  return {
    start(nextToken, nextConvos) {
      const same = running && token === nextToken && nextConvos.join() === convos.join();
      if (same) return;
      this.stop();
      token = nextToken;
      convos = [...nextConvos];
      running = true;
      doc?.addEventListener?.("visibilitychange", onVisibility);
      convos.forEach(open);
    },
    stop() {
      running = false;
      doc?.removeEventListener?.("visibilitychange", onVisibility);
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
