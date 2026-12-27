/**
 * New-message notifications (Web Push). Off by default; each person turns it on for
 * their own device. The push itself carries no text: the service worker shows 「活動簽到已刷新」.
 */
import { pushKey, pushSubscribe, pushUnsubscribe } from "./chat-api.js";

export const PUSH_PREF_PREFIX = "task-game-box-push-v1";
export const pushPrefKey = (identity) => `${PUSH_PREF_PREFIX}:${identity}`;

function storage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function getPushPref(identity, store = storage()) {
  return Boolean(store && identity && store.getItem(pushPrefKey(identity)) === "on");
}

export function setPushPref(identity, on, store = storage()) {
  if (!store || !identity) return;
  if (on) store.setItem(pushPrefKey(identity), "on");
  else store.removeItem(pushPrefKey(identity));
}

export function isPushSupported(win = globalThis) {
  return Boolean(win?.navigator?.serviceWorker && win.PushManager && win.Notification);
}

export function isIOS(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || "");
  return /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && Number(nav?.maxTouchPoints) > 1);
}

export function isStandalone(win = globalThis) {
  try {
    return Boolean(win.matchMedia?.("(display-mode: standalone)").matches || win.navigator?.standalone === true);
  } catch {
    return false;
  }
}

/** base64url VAPID key -> Uint8Array for pushManager.subscribe. */
export function urlBase64ToUint8Array(text) {
  const pad = "=".repeat((4 - (text.length % 4)) % 4);
  const b64 = (text + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

/** Ask permission, subscribe this device and register it with the Worker. Throws a readable Error. */
export async function enablePush({ token, identity, win = globalThis } = {}) {
  if (!isPushSupported(win)) {
    throw new Error(isIOS(win.navigator) && !isStandalone(win) ? "iPhone 要先把 App 加到主畫面，才能開啟通知。" : "這個瀏覽器不支援通知。");
  }
  const permission = await win.Notification.requestPermission();
  if (permission !== "granted") throw new Error("沒有取得通知權限。可以到手機設定裡允許後再開啟。");
  const reg = await win.navigator.serviceWorker.ready;
  const key = await pushKey();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
  await pushSubscribe({ token, subscription: sub.toJSON() });
  setPushPref(identity, true);
  return sub;
}

/** Remove this device from the Worker and the browser. Local preference turns off even if offline. */
export async function disablePush({ token, identity, win = globalThis } = {}) {
  setPushPref(identity, false);
  if (!isPushSupported(win)) return;
  const reg = await win.navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  try {
    await pushUnsubscribe({ token, endpoint: sub.endpoint });
  } finally {
    await sub.unsubscribe().catch(() => {});
  }
}

/**
 * v51: background check that a device which turned notifications on still has its subscription.
 * Returns one of:
 *   "skip"        not applicable (pref off, unsupported, offline errors…)
 *   "ok"          subscription still there (re-registered with the Worker)
 *   "resubscribed" subscription was gone but permission is granted → silently subscribed again
 *   "reset"       permission is no longer granted → preference cleared
 */
export async function repairPush({ token, identity, win = globalThis, api = { pushKey, pushSubscribe } } = {}) {
  if (!identity || !token || !getPushPref(identity)) return "skip";
  if (!isPushSupported(win)) return "skip";
  const permission = win.Notification.permission;
  if (permission !== "granted") {
    setPushPref(identity, false);
    return "reset";
  }
  try {
    const reg = await win.navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    let status = "ok";
    if (!sub) {
      const key = await api.pushKey();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
      status = "resubscribed";
    }
    await api.pushSubscribe({ token, subscription: sub.toJSON() });
    return status;
  } catch {
    return "skip";
  }
}
