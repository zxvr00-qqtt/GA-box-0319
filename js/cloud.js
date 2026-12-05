/**
 * Thin client for the game-hub-api Worker: login, per-player content, wishes.
 * Everything takes an injectable fetch so it can be tested without a network.
 */
import { WORKER_URL } from "./publish.js";

function endpoint(workerUrl, path) {
  return `${String(workerUrl).replace(/\/+$/, "")}${path}`;
}

/** Network failures become an Error with `offline = true`; HTTP errors carry `status`. */
export async function cloudRequest(path, { method = "GET", token, body, fetchImpl = fetch, workerUrl = WORKER_URL } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetchImpl(endpoint(workerUrl, path), {
      method,
      headers,
      cache: "no-store",
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    const err = new Error("連不上伺服器，請檢查網路後再試。");
    err.offline = true;
    throw err;
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data };
}

export function explainCloudError(status, data) {
  if (status === 401) return data?.error || "登入已失效，請重新登入。";
  if (status === 403) return "沒有權限。";
  if (status === 429) {
    const wait = Number(data?.retryAfter);
    const mins = Number.isFinite(wait) && wait > 0 ? Math.ceil(wait / 60) : null;
    return mins ? `試太多次了，請約 ${mins} 分鐘後再試。` : "嘗試太多次，請稍後再試。";
  }
  if (data?.error) return data.error;
  return `伺服器回應異常（${status}）。`;
}

function failure(result) {
  const err = new Error(explainCloudError(result.status, result.data));
  err.status = result.status;
  return err;
}

/** Returns { token, role, player, name }, or null when the PIN is wrong. Throws if offline or locked out. */
export async function cloudLogin(role, pin, opts = {}) {
  const result = await cloudRequest("/login", { ...opts, method: "POST", body: { role, pin: String(pin ?? "") } });
  if (result.ok && result.data?.token) return result.data;
  if (result.status === 401) return null;
  throw failure(result);
}

export async function cloudListWishes({ token, player, ...opts } = {}) {
  const query = player ? `?player=${encodeURIComponent(player)}` : "";
  const result = await cloudRequest(`/wishes${query}`, { ...opts, token });
  if (!result.ok) throw failure(result);
  return result.data;
}

export async function cloudAddWish({ token, wish, player, ...opts } = {}) {
  const result = await cloudRequest("/wishes", { ...opts, token, method: "POST", body: { ...wish, ...(player ? { player } : {}) } });
  if (!result.ok) throw failure(result);
  return result.data.wish;
}

export async function cloudSetFulfilled({ token, id, fulfilled, ...opts } = {}) {
  const result = await cloudRequest(`/wishes/${encodeURIComponent(id)}`, { ...opts, token, method: "PATCH", body: { fulfilled: Boolean(fulfilled) } });
  if (!result.ok) throw failure(result);
  return result.data.wish;
}

export async function cloudDeleteWish({ token, id, ...opts } = {}) {
  const result = await cloudRequest(`/wishes/${encodeURIComponent(id)}`, { ...opts, token, method: "DELETE" });
  if (!result.ok && result.status !== 404) throw failure(result);
  return true;
}
