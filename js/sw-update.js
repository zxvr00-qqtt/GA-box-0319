/**
 * Checks for a new service worker after login, logout, coming back to the app,
 * and every 30 minutes while it stays open. `reg.update()` is throttled so it
 * runs at most once a minute; a worker that is already waiting still shows the
 * update banner even when the network check is skipped.
 */
export const UPDATE_THROTTLE_MS = 60 * 1000;
export const UPDATE_INTERVAL_MS = 30 * 60 * 1000;

export function shouldCheck(lastCheck, now, throttleMs = UPDATE_THROTTLE_MS) {
  return !lastCheck || now - lastCheck >= throttleMs;
}

export function waitingWorker(reg) {
  return reg?.waiting || null;
}

/**
 * `onWaiting(worker)` is called when a new service worker is installed and
 * waiting (or already waiting when we look).
 */
export function createServiceWorkerUpdater({
  navigatorRef = globalThis.navigator,
  doc = globalThis.document,
  win = globalThis.window,
  onWaiting,
  scriptURL = "./sw.js",
  registerOptions = { scope: "./", updateViaCache: "none" },
  throttleMs = UPDATE_THROTTLE_MS,
  intervalMs = UPDATE_INTERVAL_MS,
  now = () => Date.now(),
} = {}) {
  let lastCheck = 0;
  let registration = null;
  let timer = 0;

  function showIfWaiting(reg = registration) {
    const waiting = waitingWorker(reg);
    if (waiting) onWaiting?.(waiting);
    return Boolean(waiting);
  }

  function watch(reg) {
    registration = reg;
    showIfWaiting(reg);
    reg.addEventListener("updatefound", () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigatorRef.serviceWorker?.controller) {
          onWaiting?.(reg.waiting || installing);
        }
      });
    });
  }

  async function check() {
    // A waiting worker must surface even when the network check is throttled
    // (e.g. the new version installed just before the app was backgrounded).
    const already = showIfWaiting();
    const t = now();
    if (!shouldCheck(lastCheck, t, throttleMs)) return already;
    lastCheck = t;
    try {
      if (!registration) {
        registration = (await navigatorRef.serviceWorker?.getRegistration?.(scriptURL)) || null;
        if (registration) watch(registration);
      }
      if (!registration?.update) return already;
      await registration.update();
    } catch {
      // offline or no service worker
    }
    return showIfWaiting();
  }

  async function start() {
    if (!navigatorRef.serviceWorker) return;
    try {
      const reg = await navigatorRef.serviceWorker.register(scriptURL, registerOptions);
      watch(reg);
    } catch {
      // ignore
    }
    navigatorRef.serviceWorker.addEventListener("controllerchange", () => {
      onWaiting?.(navigatorRef.serviceWorker.controller);
    });
    doc?.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") check();
    });
    if (intervalMs > 0 && win?.setInterval) {
      timer = win.setInterval(() => check(), intervalMs);
    }
  }

  function stop() {
    if (timer && win?.clearInterval) win.clearInterval(timer);
    timer = 0;
  }

  return { start, check, showIfWaiting, stop, getRegistration: () => registration };
}
