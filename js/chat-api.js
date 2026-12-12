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
export async function uploadMedia({ token, convo, id, kind, blob, mime, dur, w, h, fetchImpl, workerUrl = WORKER_URL, onProgress, signal, stallMs = 45000, xhrFactory } = {}) {
  const q = new URLSearchParams({ id, kind });
  if (dur) q.set("dur", String(Math.round(dur)));
  if (w && h) {
    q.set("w", String(w));
    q.set("h", String(h));
  }
  const url = `${String(workerUrl).replace(/\/+$/, "")}/chat/${encodeURIComponent(convo)}/media?${q}`;
  // v47: in the browser, XMLHttpRequest reports upload progress and can give up when nothing moves for a while.
  const makeXhr = xhrFactory || (typeof XMLHttpRequest === "function" ? () => new XMLHttpRequest() : null);
  if (!fetchImpl && makeXhr) return uploadWithXhr({ url, token, mime, blob, onProgress, signal, stallMs, makeXhr });
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": mime },
      body: blob,
      cache: "no-store",
      ...(signal ? { signal } : {}),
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

const offlineError = (message = "連不上伺服器，請檢查網路後再試。") => {
  const err = new Error(message);
  err.offline = true;
  return err;
};

function uploadWithXhr({ url, token, mime, blob, onProgress, signal, stallMs, makeXhr }) {
  return new Promise((resolve, reject) => {
    const xhr = makeXhr();
    let settled = false;
    let stallTimer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(stallTimer);
      signal?.removeEventListener?.("abort", onAbort);
      fn(value);
    };
    const armStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        finish(reject, offlineError("上傳卡住了，請檢查網路後點「重試」。"));
        try {
          xhr.abort();
        } catch {
          // ignore
        }
      }, stallMs);
    };
    const onAbort = () => {
      finish(reject, offlineError("上傳已取消。"));
      try {
        xhr.abort();
      } catch {
        // ignore
      }
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener?.("abort", onAbort, { once: true });
    xhr.open("POST", url, true);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", mime);
    if (xhr.upload) {
      xhr.upload.onprogress = (e) => {
        armStall();
        if (e.lengthComputable && e.total > 0) onProgress?.(Math.min(1, e.loaded / e.total));
      };
      xhr.upload.onload = () => {
        armStall();
        onProgress?.(1);
      };
    }
    xhr.onload = () => {
      const status = xhr.status;
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (status >= 200 && status < 300) {
        if (!data?.message) return finish(reject, new Error(explainCloudError(status, data)));
        return finish(resolve, data.message);
      }
      const err = new Error(explainCloudError(status, data));
      err.status = status;
      finish(reject, err);
    };
    xhr.onerror = () => finish(reject, offlineError());
    xhr.ontimeout = () => finish(reject, offlineError("上傳逾時，請檢查網路後點「重試」。"));
    xhr.onabort = () => finish(reject, offlineError());
    armStall();
    try {
      xhr.send(blob);
    } catch {
      finish(reject, offlineError());
    }
  });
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
