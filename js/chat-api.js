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
