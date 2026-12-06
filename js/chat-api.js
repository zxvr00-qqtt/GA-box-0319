/** HTTP side of chat and push. Everything takes an injectable fetch for tests. */
import { cloudRequest, explainCloudError } from "./cloud.js";
import { WORKER_URL } from "./publish.js";

function fail(result) {
  const err = new Error(explainCloudError(result.status, result.data));
  err.status = result.status;
  return err;
}

async function call(path, opts) {
  const result = await cloudRequest(path, opts);
  if (!result.ok) throw fail(result);
  return result.data;
}

export function listConvos({ token, ...opts } = {}) {
  return call("/chat/convos", { ...opts, token }).then((d) => d?.convos || []);
}

export function listMessages({ token, convo, before, limit, ...opts } = {}) {
  const q = new URLSearchParams();
  if (before) q.set("before", String(before));
  if (limit) q.set("limit", String(limit));
  const qs = q.toString();
  return call(`/chat/${encodeURIComponent(convo)}/messages${qs ? `?${qs}` : ""}`, { ...opts, token });
}

export function sendMessage({ token, convo, id, text, ...opts } = {}) {
  return call(`/chat/${encodeURIComponent(convo)}/messages`, { ...opts, token, method: "POST", body: { id, text } }).then((d) => d.message);
}

/** One position the person just read with the 位置 button. The server stores it as a chat message and nothing else. */
export function sendLocation({ token, convo, id, loc, ...opts } = {}) {
  return call(`/chat/${encodeURIComponent(convo)}/messages`, { ...opts, token, method: "POST", body: { id, kind: "location", loc } }).then((d) => d.message);
}

function mediaUrl(convo, id, workerUrl) {
  return `${String(workerUrl).replace(/\/+$/, "")}/chat/${encodeURIComponent(convo)}/media/${encodeURIComponent(id)}`;
}

async function readError(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const err = new Error(explainCloudError(response.status, data));
  err.status = response.status;
  return err;
}

/** Upload a photo, video or voice recording; the Worker stores it and creates the chat message. */
export async function uploadMedia({ token, convo, id, kind, blob, mime, dur, w, h, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const q = new URLSearchParams({ id, kind });
  if (dur) q.set("dur", String(Math.round(dur)));
  if (w && h) {
    q.set("w", String(w));
    q.set("h", String(h));
  }
  let response;
  try {
    response = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}/chat/${encodeURIComponent(convo)}/media?${q}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": mime },
      body: blob,
      cache: "no-store",
    });
  } catch {
    const err = new Error("連不上伺服器，請檢查網路後再試。");
    err.offline = true;
    throw err;
  }
  if (!response.ok) throw await readError(response);
  const data = await response.json();
  return data.message;
}

/** The stored bytes of one media message, as a Blob. The login rides in a header, so this cannot be an <img src>. */
export async function fetchMediaBlob({ token, convo, id, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  let response;
  try {
    response = await fetchImpl(mediaUrl(convo, id, workerUrl), { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    const err = new Error("連不上伺服器，請檢查網路後再試。");
    err.offline = true;
    throw err;
  }
  if (!response.ok) throw await readError(response);
  return response.blob();
}

/** A player's own choice (D gets everyone's, plus the log). */
export function getLocationConsent({ token, ...opts } = {}) {
  return call("/location-consent", { ...opts, token });
}

export function putLocationConsent({ token, choice, permission, device, ...opts } = {}) {
  return call("/location-consent", { ...opts, token, method: "PUT", body: { choice, permission, device } });
}

export function markRead({ token, convo, at, ...opts } = {}) {
  return call(`/chat/${encodeURIComponent(convo)}/read`, { ...opts, token, method: "POST", body: { at } });
}

export function pushKey(opts = {}) {
  return call("/push/key", opts).then((d) => d.key);
}

export function pushSubscribe({ token, subscription, ...opts } = {}) {
  return call("/push/subscribe", { ...opts, token, method: "POST", body: subscription });
}

export function pushUnsubscribe({ token, endpoint, ...opts } = {}) {
  return call("/push/subscribe", { ...opts, token, method: "DELETE", body: { endpoint } });
}

export function pushTest({ token, ...opts } = {}) {
  return call("/push/test", { ...opts, token, method: "POST", body: {} });
}

/** wss:// URL for a conversation; the token rides in the query because browsers cannot set WebSocket headers. */
export function chatSocketUrl(convo, token, workerUrl = WORKER_URL) {
  const base = String(workerUrl).replace(/\/+$/, "").replace(/^http/, "ws");
  return `${base}/chat/${encodeURIComponent(convo)}/ws?token=${encodeURIComponent(token)}`;
}
