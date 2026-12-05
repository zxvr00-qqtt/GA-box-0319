export const DEFAULT_REPO = {
  owner: "zxvr00-qqtt",
  repo: "GA-box-0319",
  branch: "main",
};

export const TOKEN_HELP_URL = "https://github.com/settings/personal-access-tokens/new";

export const CONTENT_PATH = "content.json";

/** Cloudflare Worker + D1 that stores the published content. D's PIN is checked there. */
export const WORKER_URL = "https://game-hub-api.zxvr00.workers.dev";

export const SEED_PUBLISHED_AT = "2026-12-04T05:00:00+08:00";

export function utf8ToBase64(text) {
  const str = String(text);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUtf8(b64) {
  const clean = String(b64 || "").replace(/\s/g, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(clean, "base64").toString("utf8");
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function formatPublishedAt(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}+08:00`;
}

export function formatPublishedAtDisplay(iso) {
  if (!iso) return "尚未發布";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const parts = new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

export function buildContentPayload({ version, publishedAt, pools, gameSettings, kuji }) {
  const payload = {
    app: "任務遊戲盒",
    version: Number(version) || 1,
    publishedAt: publishedAt || formatPublishedAt(),
    pools,
    gameSettings,
  };
  // 一番賞 box config (tiers, 最後賞, box id). Draw state is never published.
  if (kuji) payload.kuji = kuji;
  return payload;
}

export function isNewerRemote(remote, local) {
  const remoteVer = Number(remote?.version);
  const localVer = Number(local?.version);
  if (!Number.isFinite(remoteVer)) return false;
  if (!Number.isFinite(localVer)) return remoteVer > 0;
  if (remoteVer !== localVer) return remoteVer > localVer;
  const remoteAt = Date.parse(remote?.publishedAt);
  const localAt = Date.parse(local?.publishedAt);
  if (Number.isNaN(remoteAt)) return false;
  if (Number.isNaN(localAt)) return true;
  return remoteAt > localAt;
}

export function contentUrl(cacheBust = true) {
  return cacheBust ? `./content.json?t=${Date.now()}` : "./content.json";
}

export function githubRawContentUrl({
  owner = DEFAULT_REPO.owner,
  repo = DEFAULT_REPO.repo,
  branch = DEFAULT_REPO.branch,
  path = CONTENT_PATH,
  cacheBust = true,
} = {}) {
  const base = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`;
  return cacheBust ? `${base}?t=${Date.now()}` : base;
}

export function shouldUseContentMirror(href) {
  const raw = href || (typeof location !== "undefined" ? location.href : "");
  try {
    return new URL(raw, "http://localhost").hostname.endsWith("github.io");
  } catch {
    return false;
  }
}

export function contentFetchInit() {
  return {
    cache: "no-store",
    headers: {
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
  };
}

export async function readContentResponse(response) {
  if (!response.ok) {
    throw new Error(explainContentFetchError(response.status));
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("線上題庫不是有效的 JSON，請稍後再試。");
  }
  if (!data || typeof data !== "object" || !Array.isArray(data.pools)) {
    throw new Error("線上題庫格式不正確。");
  }
  return data;
}

export function pickNewestContent(payloads) {
  const list = (payloads || []).filter((item) => item && Array.isArray(item.pools));
  if (!list.length) return null;
  return list.reduce((best, item) => (isNewerRemote(item, best) ? item : best));
}

/**
 * Decide whether to apply a fetched payload.
 * dirty: true / false / null (unknown, e.g. a device with no sync snapshot yet).
 * reason: "load" for the silent start-up check, "button" for 更新題庫 / force-pull.
 */
export function planContentUpdate({ role, remote, local, dirty, reason = "load" } = {}) {
  if (!remote) return { action: "skip", reason: "no-remote" };
  const newer = isNewerRemote(remote, local);
  const hasEdits = dirty !== false;
  if (role !== "D") {
    if (reason === "button") {
      if (role === "mitive" || !hasEdits) return { action: "apply", reason: "mitive-pull" };
      return { action: "confirm", reason: "unpublished-edits" };
    }
    if (!newer) return { action: "skip", reason: "up-to-date" };
    if (role === "mitive") return { action: "apply", reason: "remote-newer" };
    // Not logged in: only auto-apply when we know there are no local edits.
    if (!hasEdits) return { action: "apply", reason: "remote-newer" };
    return { action: "skip", reason: "unknown-role" };
  }
  if (reason === "load") {
    if (!newer) return { action: "skip", reason: "up-to-date" };
    // A device that has never synced (dirty === null) should take the live
    // content, not treat factory defaults as unpublished edits.
    if (dirty === true) return { action: "confirm", reason: "unpublished-edits" };
    return { action: "apply", reason: "remote-newer" };
  }
  if (newer && !hasEdits) return { action: "apply", reason: "remote-newer" };
  if (hasEdits) return { action: "confirm", reason: "unpublished-edits" };
  return { action: "confirm", reason: "force-pull" };
}

export function workerContentUrl({ workerUrl = WORKER_URL, cacheBust = true, player } = {}) {
  const base = `${String(workerUrl).replace(/\/+$/, "")}/content`;
  const params = [];
  if (player) params.push(`player=${encodeURIComponent(player)}`);
  if (cacheBust) params.push(`t=${Date.now()}`);
  return params.length ? `${base}?${params.join("&")}` : base;
}

/**
 * Each player's content is read with the login token. Without a token there is
 * nothing to read from the Worker, so the caller falls back to the static file.
 */
async function fetchWorkerContent({ fetchImpl, workerUrl, cacheBust, player, token }) {
  if (!token) throw new Error("not signed in");
  const response = await fetchImpl(workerContentUrl({ workerUrl, cacheBust, player }), {
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}` },
  });
  return readContentResponse(response);
}

async function fetchStaticContent({ fetchImpl, url, cacheBust, mirrorUrl, href }) {
  const primary = url || contentUrl(cacheBust);
  const urls = [primary];
  if (url == null) {
    const mirror =
      mirrorUrl === undefined
        ? shouldUseContentMirror(href)
          ? githubRawContentUrl({ cacheBust })
          : null
        : mirrorUrl;
    if (mirror) urls.push(mirror);
  } else if (mirrorUrl) {
    urls.push(mirrorUrl);
  }

  const settled = await Promise.all(
    urls.map(async (target) => {
      try {
        const response = await fetchImpl(target, contentFetchInit());
        return await readContentResponse(response);
      } catch (err) {
        return err;
      }
    })
  );
  const payloads = settled.filter((item) => item && !(item instanceof Error));
  if (!payloads.length) {
    const firstErr = settled.find((item) => item instanceof Error);
    throw firstErr || new Error("讀取線上題庫失敗。");
  }
  return pickNewestContent(payloads);
}

/**
 * Latest published content. The Worker (D1) is the source of truth; if it cannot be
 * reached, fall back to the static content.json that ships with the site.
 * Passing `url` (tests, tools) reads only that static file.
 */
export async function fetchRemoteContent({
  fetchImpl = fetch,
  url,
  cacheBust = true,
  mirrorUrl,
  href,
  workerUrl = WORKER_URL,
  useWorker,
  player,
  token,
} = {}) {
  const wantWorker = useWorker === undefined ? url == null && Boolean(workerUrl) : Boolean(useWorker);
  if (wantWorker) {
    try {
      return await fetchWorkerContent({ fetchImpl, workerUrl, cacheBust, player, token });
    } catch {
      // fall through to the static copy
    }
  }
  return fetchStaticContent({ fetchImpl, url, cacheBust, mirrorUrl, href });
}

/** D publishes one player's content: PUT to the Worker with D's login token. */
export async function publishToWorker({
  token,
  pin,
  player,
  pools,
  gameSettings,
  kuji,
  workerUrl = WORKER_URL,
  fetchImpl = fetch,
} = {}) {
  // `pin` is accepted as the name sync.js uses for "the credential"; it is the token.
  const credential = String(token ?? pin ?? "").trim();
  if (!credential) throw new Error("請先登入。");
  if (!player) throw new Error("請先選擇要設定哪一位玩家。");
  let response;
  try {
    response = await fetchImpl(`${String(workerUrl).replace(/\/+$/, "")}/content?player=${encodeURIComponent(player)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${credential}` },
      body: JSON.stringify({ content: { pools, gameSettings, ...(kuji ? { kuji } : {}) } }),
    });
  } catch {
    throw new Error("連不上題庫伺服器，請檢查網路後再試。");
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const err = new Error(explainPublishError(response.status, body));
    err.status = response.status;
    throw err;
  }
  const version = Number(body?.version);
  if (!Number.isFinite(version) || !body?.publishedAt) {
    throw new Error("伺服器回應格式不正確。");
  }
  const payload = buildContentPayload({ version, publishedAt: body.publishedAt, pools, gameSettings, kuji });
  return { version, publishedAt: body.publishedAt, payload };
}

export function explainPublishError(status, body) {
  if (status === 401) return "登入已失效，沒有同步。請重新輸入 PIN。";
  if (status === 403) return "這個身份不能修改題庫。";
  if (status === 429) {
    const wait = Number(body?.retryAfter);
    const mins = Number.isFinite(wait) && wait > 0 ? Math.ceil(wait / 60) : null;
    return mins ? `PIN 試太多次了，請約 ${mins} 分鐘後再試。` : "嘗試太多次，請稍後再試。";
  }
  if (status === 413) return "內容太大，沒有發布。";
  if (status === 400) return body?.error ? `發布失敗：${body.error}` : "內容格式不正確，沒有發布。";
  return `發布失敗（${status}）。`;
}

export function explainContentFetchError(status) {
  if (status === 404) return "還沒有找到線上題庫。請確認網站已經上線，或請主人先發布一次。";
  if (status === 0) return "目前離線，沒辦法檢查更新。";
  return `讀取線上題庫失敗（${status}）。`;
}

export function explainGithubError(status, detail = "") {
  if (status === 401) return "權杖無效或已過期，請重新產生一組並貼上。";
  if (status === 403) {
    return "權杖沒有寫入權限。請確認已授予 Contents 的 Read and write，並且只選 GA-box-0319 這個專案。";
  }
  if (status === 404) {
    return "找不到專案或檔案。請確認擁有者與專案名稱正確，且權杖可以存取這個專案。";
  }
  if (status === 409 || status === 422) return "發布失敗，檔案可能剛被改過，請再試一次。";
  const extra = String(detail || "").trim();
  return extra ? `發布失敗（${status}）：${extra}` : `發布失敗（${status}）。`;
}

export function githubContentsUrl({ owner, repo, path = CONTENT_PATH, branch, apiBase = "https://api.github.com" }) {
  const url = `${apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}`;
  return branch ? `${url}?ref=${encodeURIComponent(branch)}` : url;
}

function authHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    Authorization: `Bearer ${token}`,
  };
}

export async function getRemoteFile({ owner, repo, branch, path = CONTENT_PATH, token, fetchImpl = fetch, apiBase = "https://api.github.com" }) {
  if (!token) throw new Error("請先在這台裝置填入 GitHub 權杖。");
  const response = await fetchImpl(githubContentsUrl({ owner, repo, path, branch, apiBase }), {
    headers: authHeaders(token),
  });
  if (response.status === 404) return { exists: false, sha: null, payload: null };
  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.json();
      detail = body.message || "";
    } catch {
      // ignore
    }
    throw new Error(explainGithubError(response.status, detail));
  }
  const body = await response.json();
  let payload = null;
  if (body.content) {
    try {
      payload = JSON.parse(base64ToUtf8(body.content));
    } catch {
      payload = null;
    }
  }
  return { exists: true, sha: body.sha, payload };
}

export async function publishContent({
  owner = DEFAULT_REPO.owner,
  repo = DEFAULT_REPO.repo,
  branch = DEFAULT_REPO.branch,
  path = CONTENT_PATH,
  token,
  pools,
  gameSettings,
  kuji,
  now = new Date(),
  fetchImpl = fetch,
  apiBase = "https://api.github.com",
}) {
  if (!String(token || "").trim()) throw new Error("請先在這台裝置填入 GitHub 權杖。");
  if (!String(owner || "").trim() || !String(repo || "").trim() || !String(branch || "").trim()) {
    throw new Error("請填寫完整的擁有者、專案名稱與分支。");
  }

  const current = await getRemoteFile({ owner, repo, branch, path, token, fetchImpl, apiBase });
  const nextVersion = (Number(current.payload?.version) > 0 ? Number(current.payload.version) : 0) + 1;
  const publishedAt = formatPublishedAt(now);
  const payload = buildContentPayload({ version: nextVersion, publishedAt, pools, gameSettings, kuji });
  const json = `${JSON.stringify(payload, null, 2)}\n`;
  const message = `發布題庫 ${formatPublishedAtDisplay(publishedAt)}`;

  const body = {
    message,
    content: utf8ToBase64(json),
    branch,
  };
  if (current.sha) body.sha = current.sha;

  const response = await fetchImpl(githubContentsUrl({ owner, repo, path, apiBase }), {
    method: "PUT",
    headers: {
      ...authHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let detail = "";
    try {
      const errBody = await response.json();
      detail = errBody.message || "";
    } catch {
      // ignore
    }
    throw new Error(explainGithubError(response.status, detail));
  }

  return {
    version: nextVersion,
    publishedAt,
    message,
    created: !current.exists,
    payload,
  };
}

export function successMessage(result) {
  return `已發布第 ${result.version} 版（${formatPublishedAtDisplay(result.publishedAt)}）。已經生效，mitive 重新打開 App 或按「更新題庫」就會拿到。`;
}
