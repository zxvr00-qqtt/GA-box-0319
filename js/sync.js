import { isNewerRemote } from "./publish.js";

export const SYNC_DEBOUNCE_MS = 1000;

export function syncLabel(status, message = "") {
  if (status === "syncing") return "同步中…";
  if (status === "synced") return "已同步";
  if (status === "pin") return message || "需要 PIN 才能同步";
  if (status === "error") return "同步失敗，點此重試";
  return "";
}

/**
 * Debounced publisher for D's content edits.
 * Prompts (PIN, overwrite) are injected so this module stays free of DOM.
 */
export function createContentSync({
  store,
  isOwnerRole,
  getPin,
  getPlayer,
  rememberPin,
  forgetPin,
  askPin,
  askOverwrite,
  fetchRemote,
  publish,
  onPublished,
  debounceMs = SYNC_DEBOUNCE_MS,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  let status = "idle";
  let message = "";
  const listeners = new Set();
  let timer = 0;
  let inFlight = false;
  let queued = false;
  /** After a cancelled or wrong PIN, do not auto-prompt again until the user taps retry. */
  let holdForPin = false;
  let overwriteAllowedFor = null;

  function getState() {
    return { status, message, label: syncLabel(status, message) };
  }

  function emit() {
    const state = getState();
    for (const fn of listeners) {
      try {
        fn(state);
      } catch {
        // a listener must not break sync
      }
    }
  }

  function setState(next, msg = "") {
    status = next;
    message = msg;
    emit();
  }

  function subscribe(fn) {
    listeners.add(fn);
    fn(getState());
    return () => listeners.delete(fn);
  }

  function needsPublish() {
    return store.hasUnpublishedChanges() !== false;
  }

  async function readPin() {
    // The "pin" is whatever credential the app holds: D's login token.
    let pin = String(getPin?.() || "").trim();
    if (pin) return pin;
    const entered = await askPin?.();
    pin = String(entered || "").trim();
    if (!pin) return "";
    rememberPin?.(pin);
    return pin;
  }

  async function flush() {
    if (!isOwnerRole?.()) return;
    if (!needsPublish()) {
      if (status === "syncing" || status === "error") setState("synced");
      return;
    }
    if (inFlight) {
      queued = true;
      return;
    }
    inFlight = true;
    setState("syncing");
    try {
      const pin = await readPin();
      if (!pin) {
        holdForPin = true;
        setState("pin", "需要 PIN 才能同步");
        return;
      }
      holdForPin = false;
      // Which player's content this save belongs to is fixed for the whole flush.
      const player = getPlayer?.() || null;

      let remote = null;
      try {
        remote = await fetchRemote({ player, pin });
      } catch {
        remote = null;
      }
      const local = store.getContentMeta();
      if (remote && isNewerRemote(remote, local)) {
        const already = overwriteAllowedFor === `${player}:${remote.version}`;
        if (!already) {
          const ok = await askOverwrite(remote);
          if (!ok) {
            setState("error", "線上有較新版本，尚未覆蓋");
            return;
          }
          overwriteAllowedFor = `${player}:${remote.version}`;
        }
      }

      const sent = store.contentFingerprint();
      const result = await publish({
        pin,
        player,
        pools: store.getPools(),
        gameSettings: store.get().gameSettings,
        kuji: store.getKujiConfig(),
      });
      store.setContentMeta({ version: result.version, publishedAt: result.publishedAt });
      overwriteAllowedFor = null;
      onPublished?.(result);
      if (store.contentFingerprint() === sent) {
        store.markContentSynced();
        setState("synced");
      } else {
        // An edit landed while the PUT was in flight: keep dirty and publish again.
        queued = true;
      }
    } catch (err) {
      if (err && err.status === 401) {
        forgetPin?.();
        holdForPin = true;
        setState("pin", "登入已失效，點此輸入 PIN");
        return;
      }
      setState("error", err?.message || "同步失敗");
    } finally {
      inFlight = false;
      const again = queued;
      queued = false;
      // Only chain another PUT after a successful one. A failed PUT must not loop.
      if (again && needsPublish() && !holdForPin && status !== "error" && status !== "pin") {
        await flush();
      }
    }
  }

  function requestSync({ immediate = false } = {}) {
    if (!isOwnerRole?.()) return;
    if (holdForPin && !immediate && !String(getPin?.() || "")) {
      return;
    }
    if (inFlight) {
      queued = true;
      if (timer) {
        clearTimeoutFn(timer);
        timer = 0;
      }
      return;
    }
    if (immediate) {
      holdForPin = false;
      if (timer) {
        clearTimeoutFn(timer);
        timer = 0;
      }
      return flush();
    }
    if (timer) clearTimeoutFn(timer);
    timer = setTimeoutFn(() => {
      timer = 0;
      return flush();
    }, debounceMs);
  }

  /** Resolves once no PUT is running; used before switching to another player. */
  async function whenSettled() {
    for (let i = 0; i < 200 && inFlight; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  return {
    requestSync,
    whenSettled,
    getState,
    subscribe,
    /** Test hook: run any pending debounce now. */
    _flushNow: flush,
  };
}
