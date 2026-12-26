/** HTTP side of the online dice games. Everything takes an injectable fetch for tests. */
import { cloudRequest, explainCloudError } from "./cloud.js";
import { WORKER_URL } from "./publish.js";

async function call(path, opts) {
  const result = await cloudRequest(path, opts);
  if (!result.ok) {
    const err = new Error(explainCloudError(result.status, result.data));
    err.status = result.status;
    throw err;
  }
  return result.data;
}

export function getGame({ token, convo, ...opts } = {}) {
  return call(`/game/${encodeURIComponent(convo)}`, { ...opts, token }).then((d) => d.game);
}

export function inviteGame({ token, convo, kind, options, ...opts } = {}) {
  return call(`/game/${encodeURIComponent(convo)}/invite`, { ...opts, token, method: "POST", body: { kind, options } }).then((d) => d.game);
}

export function gameAction({ token, convo, action, bid, options, move, ...opts } = {}) {
  return call(`/game/${encodeURIComponent(convo)}/action`, { ...opts, token, method: "POST", body: { action, bid, options, move } }).then((d) => d.game);
}

export function gameSocketUrl(convo, token, workerUrl = WORKER_URL) {
  const base = String(workerUrl).replace(/\/+$/, "").replace(/^http/, "ws");
  return `${base}/game/${encodeURIComponent(convo)}/ws?token=${encodeURIComponent(token)}`;
}
