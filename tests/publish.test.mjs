import {
  utf8ToBase64,
  base64ToUtf8,
  formatPublishedAt,
  formatPublishedAtDisplay,
  buildContentPayload,
  isNewerRemote,
  fetchRemoteContent,
  planContentUpdate,
  pickNewestContent,
  githubRawContentUrl,
  shouldUseContentMirror,
  contentFetchInit,
  getRemoteFile,
  publishContent,
  explainGithubError,
  successMessage,
  githubContentsUrl,
  SEED_PUBLISHED_AT,
  publishToWorker,
  explainPublishError,
  workerContentUrl,
  WORKER_URL,
} from "../js/publish.js";
import { readFileSync } from "node:fs";
import { buildDefaultData, store } from "../js/store.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// UTF-8-safe base64, including CJK
const sample = "深蹲 20下，加做一組\n任務遊戲盒";
const encoded = utf8ToBase64(sample);
assert(base64ToUtf8(encoded) === sample, "utf8 base64 roundtrip");
assert(!encoded.includes("深蹲"), "base64 is ascii");

const at = formatPublishedAt(new Date("2026-12-03T21:05:00Z"));
assert(at === "2026-12-04T05:05:00+08:00", `publishedAt ${at}`);
assert(formatPublishedAtDisplay(at) === "2026/12/04 05:05", formatPublishedAtDisplay(at));

const payload = buildContentPayload({
  version: 1,
  publishedAt: SEED_PUBLISHED_AT,
  pools: [{ id: "exercise", name: "運動項目", items: [] }],
  gameSettings: {},
});
assert(payload.app === "任務遊戲盒");
assert(payload.version === 1);
assert(payload.publishedAt === SEED_PUBLISHED_AT);

assert(isNewerRemote({ version: 2 }, { version: 1 }) === true);
assert(isNewerRemote({ version: 1 }, { version: 1 }) === false);
assert(isNewerRemote({ version: 1 }, { version: 3 }) === false);
assert(isNewerRemote({}, { version: 1 }) === false);
assert(
  isNewerRemote(
    { version: 2, publishedAt: "2026-12-05T02:00:00+08:00" },
    { version: 2, publishedAt: "2026-12-05T01:00:00+08:00" }
  ) === true,
  "same version, later publishedAt is newer"
);
assert(
  isNewerRemote(
    { version: 2, publishedAt: "2026-12-05T01:00:00+08:00" },
    { version: 2, publishedAt: "2026-12-05T02:00:00+08:00" }
  ) === false,
  "same version, earlier publishedAt is not newer"
);
assert(
  isNewerRemote(
    { version: 2, publishedAt: "2026-12-05T01:52:54+08:00" },
    { version: 2, publishedAt: "2026-12-05T01:52:54+08:00" }
  ) === false,
  "identical version and timestamp is not newer"
);

assert(explainGithubError(401).includes("權杖無效"));
assert(explainGithubError(403).includes("Contents"));
assert(explainGithubError(404).includes("找不到"));

const defaults = buildDefaultData();
store.resetToDefault();
let localMeta = store.getContentMeta();
assert(localMeta.version === 1, "seed meta");

store.addItem("exercise", "臨時動作", 1);
store.applyRemoteContent({
  version: 2,
  publishedAt: "2026-12-04T06:00:00+08:00",
  pools: defaults.pools,
  gameSettings: defaults.gameSettings,
});
assert(!store.getItemsFromPools(["exercise"]).some((i) => i.text === "臨時動作"), "apply overwrites pools");
assert(store.getContentMeta().version === 2, "meta updated");

// Mocked fetch: update path
const remoteV2 = buildContentPayload({
  version: 2,
  publishedAt: "2026-12-04T06:10:00+08:00",
  pools: defaults.pools,
  gameSettings: defaults.gameSettings,
});

const fetched = await fetchRemoteContent({
  url: "./content.json?t=1",
  cacheBust: false,
  fetchImpl: async (url, opts) => {
    assert(String(url).includes("content.json"), url);
    assert(opts.cache === "no-store", "no-store");
    assert(opts.headers["Cache-Control"] === "no-cache", "Cache-Control");
    return {
      ok: true,
      status: 200,
      json: async () => remoteV2,
    };
  },
});
assert(fetched.version === 2, "fetchRemoteContent");

const stalePages = buildContentPayload({
  version: 2,
  publishedAt: "2026-12-05T01:52:54+08:00",
  pools: defaults.pools,
  gameSettings: defaults.gameSettings,
});
const freshMirror = buildContentPayload({
  version: 3,
  publishedAt: "2026-12-05T13:14:05+08:00",
  pools: defaults.pools,
  gameSettings: defaults.gameSettings,
});
const fetchedNewer = await fetchRemoteContent({
  url: "./content.json?t=1",
  mirrorUrl: "https://raw.githubusercontent.com/zxvr00-qqtt/GA-box-0319/main/content.json?t=1",
  fetchImpl: async (url, opts) => {
    assert(opts.cache === "no-store", "mirror no-store");
    const payload = String(url).includes("raw.githubusercontent.com") ? freshMirror : stalePages;
    return { ok: true, status: 200, json: async () => payload };
  },
});
assert(fetchedNewer.version === 3, "fetch prefers the newer of Pages and the GitHub raw mirror");
assert(pickNewestContent([stalePages, freshMirror]).version === 3, "pickNewestContent");
assert(shouldUseContentMirror("https://zxvr00-qqtt.github.io/GA-box-0319/") === true, "pages host uses mirror");
assert(shouldUseContentMirror("http://127.0.0.1:8775/") === false, "local dev does not use live mirror");
assert(githubRawContentUrl({ cacheBust: false }).endsWith("/zxvr00-qqtt/GA-box-0319/main/content.json"), "raw url");
assert(contentFetchInit().cache === "no-store", "contentFetchInit");

// Mocked GitHub GET + PUT
const calls = [];
const fakeToken = "github_pat_TEST_NOT_REAL";
const existingJson = `${JSON.stringify({ version: 3, pools: [], gameSettings: {} }, null, 2)}\n`;

const result = await publishContent({
  owner: "zxvr00-qqtt",
  repo: "GA-box-0319",
  branch: "main",
  token: fakeToken,
  pools: defaults.pools,
  gameSettings: defaults.gameSettings,
  now: new Date("2026-12-03T22:00:00Z"),
  apiBase: "https://api.example.test",
  fetchImpl: async (url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET", opts });
    if ((opts.method || "GET") === "GET") {
      assert(url.includes("/repos/zxvr00-qqtt/GA-box-0319/contents/content.json"));
      assert(url.includes("ref=main"));
      assert(opts.headers.Authorization === `Bearer ${fakeToken}`);
      return {
        ok: true,
        status: 200,
        json: async () => ({ sha: "abc123", content: utf8ToBase64(existingJson) }),
      };
    }
    const body = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ content: { sha: "new" }, commit: {} }) };
  },
});

assert(calls.length === 2, `calls ${calls.length}`);
assert(calls[0].method === "GET");
assert(calls[1].method === "PUT");
assert(calls[1].url === "https://api.example.test/repos/zxvr00-qqtt/GA-box-0319/contents/content.json");
const putBody = JSON.parse(calls[1].opts.body);
assert(putBody.sha === "abc123", "sends current sha");
assert(putBody.branch === "main");
const published = JSON.parse(base64ToUtf8(putBody.content));
assert(published.version === 4, `version+1 got ${published.version}`);
assert(published.publishedAt === "2026-12-04T06:00:00+08:00", published.publishedAt);
assert(published.pools.length === 6, "pools included");
assert(putBody.message.includes("2026/12/04 06:00"), putBody.message);
assert(result.version === 4);
assert(successMessage(result).includes("已經生效"));
assert(successMessage(result).includes("第 4 版"));

// First publish (no existing file)
const createCalls = [];
const created = await publishContent({
  token: fakeToken,
  pools: defaults.pools,
  gameSettings: defaults.gameSettings,
  now: new Date("2026-12-03T22:00:00Z"),
  apiBase: "https://api.example.test",
  fetchImpl: async (url, opts = {}) => {
    createCalls.push(opts.method || "GET");
    if ((opts.method || "GET") === "GET") {
      return { ok: false, status: 404, json: async () => ({ message: "Not Found" }) };
    }
    const body = JSON.parse(opts.body);
    assert(!body.sha, "no sha on create");
    const parsed = JSON.parse(base64ToUtf8(body.content));
    assert(parsed.version === 1, `create starts at 1, got ${parsed.version}`);
    return { ok: true, status: 201, json: async () => ({}) };
  },
});
assert(created.version === 1 && created.created === true, "create file");

// Auth error
let failed = false;
try {
  await publishContent({
    token: fakeToken,
    pools: defaults.pools,
    gameSettings: defaults.gameSettings,
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ message: "Bad credentials" }) }),
  });
} catch (err) {
  failed = err.message.includes("權杖無效");
}
assert(failed, "401 message");

try {
  await publishContent({ token: "", pools: [], gameSettings: {} });
  assert(false, "empty token should throw");
} catch (err) {
  assert(err.message.includes("權杖"), err.message);
}

const owner = store.getOwnerConfig();
assert(owner.owner === "zxvr00-qqtt" && owner.repo === "GA-box-0319" && owner.branch === "main");
store.setOwnerConfig({ token: "secret-token-value" });
assert(store.getOwnerConfig().token === "secret-token-value");
const exported = store.exportJSON();
assert(!exported.includes("secret-token-value"), "token must not appear in export");
store.clearOwnerToken();
assert(store.getOwnerConfig().token === "");

assert(githubContentsUrl({ owner: "zxvr00-qqtt", repo: "GA-box-0319", branch: "main" }).endsWith("/contents/content.json?ref=main"));


// Dirty snapshot and apply by pool id (including the new 老虎機附加 pool)
store.resetToDefault();
assert(store.hasUnpublishedChanges() === null, "legacy / reset has no sync snapshot");
store.addItem("exercise", "臨時動作", 1);
store.applyRemoteContent({
  version: 3,
  publishedAt: "2026-12-05T13:14:05+08:00",
  pools: [
    { id: "truth", name: "真心話", items: [{ text: "互動時最開心的時刻", weight: 1 }] },
    { id: "exercise", name: "運動項目", items: [{ text: "直腿鞠躬", weight: 1 }] },
    { id: "penalty", name: "處罰", items: [{ text: "加做一組", weight: 1 }] },
    { id: "slotBonus", name: "老虎機附加", items: [{ text: "自己決定次數", weight: 1 }] },
  ],
  gameSettings: defaults.gameSettings,
});
assert(store.hasUnpublishedChanges() === false, "apply marks the snapshot clean");
assert(store.getPool("truth").items[0].text === "互動時最開心的時刻", "truth replaced by id");
assert(store.getPool("exercise").items[0].text === "直腿鞠躬", "exercise replaced by id");
assert(store.getPool("slotBonus")?.name === "老虎機附加", "new pool is added");
assert(!store.getItemsFromPools(["exercise"]).some((i) => i.text === "臨時動作"), "old local item is gone");
assert(!store.getPool("adventure"), "pools not in the payload are dropped");
store.addItem("truth", "還沒發布的題", 1);
assert(store.hasUnpublishedChanges() === true, "local edit is dirty");

const metaV2 = { version: 2, publishedAt: "2026-12-05T01:52:54+08:00" };
const remoteV3 = { version: 3, publishedAt: "2026-12-05T13:14:05+08:00" };
assert(planContentUpdate({ role: "mitive", remote: remoteV3, local: metaV2, dirty: false, reason: "load" }).action === "apply");
assert(planContentUpdate({ role: "mitive", remote: remoteV3, local: remoteV3, dirty: false, reason: "button" }).action === "apply", "mitive button always applies");
assert(planContentUpdate({ role: "D", remote: remoteV3, local: metaV2, dirty: false, reason: "load" }).action === "apply", "clean D auto-applies a newer remote on load");
assert(planContentUpdate({ role: "D", remote: remoteV3, local: metaV2, dirty: true, reason: "load" }).action === "confirm", "dirty D confirms on load");
assert(planContentUpdate({ role: "D", remote: remoteV3, local: metaV2, dirty: null, reason: "load" }).action === "apply", "D with no sync snapshot auto-applies live content");
assert(planContentUpdate({ role: "D", remote: metaV2, local: metaV2, dirty: false, reason: "button" }).reason === "force-pull", "clean D can force-pull the same version");
assert(planContentUpdate({ role: "D", remote: remoteV3, local: metaV2, dirty: false, reason: "button" }).action === "apply");
assert(planContentUpdate({ role: null, remote: remoteV3, local: metaV2, dirty: null, reason: "load" }).action === "skip", "logged-out unknown dirty does not auto-apply");
assert(planContentUpdate({ role: null, remote: remoteV3, local: metaV2, dirty: false, reason: "load" }).action === "apply", "logged-out clean device auto-applies");
assert(planContentUpdate({ role: "mitive", remote: null, local: metaV2, dirty: false, reason: "load" }).action === "skip");


// ---- Worker (D1) content source ----
const jsonRes = (status, data) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const workerDoc = { app: "任務遊戲盒", version: 7, publishedAt: "2026-12-05T20:00:00+08:00", pools: [], gameSettings: {} };
const staticDoc = { app: "任務遊戲盒", version: 3, publishedAt: "2026-12-05T13:14:05+08:00", pools: [], gameSettings: {} };

const seenUrls = [];
const fromWorker = await fetchRemoteContent({
  fetchImpl: async (u, init) => {
    seenUrls.push([String(u), init]);
    return String(u).startsWith(WORKER_URL) ? jsonRes(200, workerDoc) : jsonRes(200, staticDoc);
  },
  href: "https://zxvr00-qqtt.github.io/GA-box-0319/",
  player: "marisa",
  token: "tok-123",
});
assert(fromWorker.version === 7, "Worker content is preferred");
assert(seenUrls.length === 1 && seenUrls[0][0].startsWith(`${WORKER_URL}/content?player=marisa&t=`), "only the Worker is asked, for that player");
assert(seenUrls[0][1].cache === "no-store" && seenUrls[0][1].headers.Authorization === "Bearer tok-123", "Worker GET carries the login token");

// no token (not signed in) -> never asks the Worker, reads the static copy
const noTokenCalls = [];
const noToken = await fetchRemoteContent({
  fetchImpl: async (u) => {
    noTokenCalls.push(String(u));
    return jsonRes(200, staticDoc);
  },
  href: "http://localhost/",
  mirrorUrl: null,
  player: "greace",
});
assert(noToken.version === 3 && !noTokenCalls.some((u) => u.startsWith(WORKER_URL)), "without a token the static content.json is used");

const fellBack = await fetchRemoteContent({
  fetchImpl: async (u) => {
    if (String(u).startsWith(WORKER_URL)) throw new TypeError("network down");
    return jsonRes(200, staticDoc);
  },
  href: "http://localhost/",
  mirrorUrl: null,
  player: "greace",
  token: "t",
});
assert(fellBack.version === 3, "falls back to content.json when the Worker is unreachable");
const fellBack2 = await fetchRemoteContent({
  fetchImpl: async (u) => (String(u).startsWith(WORKER_URL) ? jsonRes(500, { error: "x" }) : jsonRes(200, staticDoc)),
  href: "http://localhost/",
  mirrorUrl: null,
  player: "greace",
  token: "t",
});
assert(fellBack2.version === 3, "falls back to content.json on a Worker error");
assert(workerContentUrl({ cacheBust: false }) === `${WORKER_URL}/content`, "workerContentUrl");
assert(workerContentUrl({ cacheBust: false, player: "greace" }) === `${WORKER_URL}/content?player=greace`, "workerContentUrl per player");

// publishing goes to the Worker with the PIN; the Worker decides version and time
let putCall = null;
const workerPublished = await publishToWorker({
  token: "tok-d",
  player: "greace",
  pools: [{ id: "p", name: "P", items: [] }],
  gameSettings: { a: 1 },
  fetchImpl: async (u, init) => {
    putCall = { u: String(u), init };
    return jsonRes(200, { ok: true, version: 8, publishedAt: "2026-12-05T21:00:00+08:00" });
  },
});
const sent = JSON.parse(putCall.init.body);
assert(putCall.u === `${WORKER_URL}/content?player=greace` && putCall.init.method === "PUT", "publish is a PUT /content for one player");
assert(putCall.init.headers.Authorization === "Bearer tok-d" && !("pin" in sent), "publish sends the token, never a PIN");
assert(sent.content.pools[0].id === "p" && sent.content.gameSettings.a === 1, "publish sends the content");
assert(!("version" in sent) && !("version" in sent.content), "client does not choose the version");
assert(workerPublished.version === 8 && workerPublished.payload.version === 8 && workerPublished.publishedAt.endsWith("+08:00"), "publish returns the server version");

async function publishFails(status, body) {
  try {
    await publishToWorker({ token: "t", player: "greace", pools: [], gameSettings: {}, fetchImpl: async () => jsonRes(status, body) });
  } catch (err) {
    return err;
  }
  return null;
}
const e401 = await publishFails(401, { error: "bad pin" });
assert(e401 && e401.status === 401 && e401.message.includes("登入已失效"), "an expired login is reported");
const e403 = await publishFails(403, { error: "no" });
assert(e403 && e403.status === 403, "a forbidden write is reported");
const e429 = await publishFails(429, { error: "locked", retryAfter: 600 });
assert(e429 && e429.status === 429 && e429.message.includes("10"), "lockout shows minutes");
assert(explainPublishError(500, null).includes("500"), "other errors show the status");
let noPin = null;
try {
  await publishToWorker({ token: "", player: "greace", pools: [], gameSettings: {}, fetchImpl: async () => jsonRes(200, {}) });
} catch (err) {
  noPin = err;
}
assert(noPin && noPin.message.includes("登入"), "publishing without a login is refused locally");
let noPlayer = null;
try {
  await publishToWorker({ token: "t", pools: [], gameSettings: {}, fetchImpl: async () => jsonRes(200, {}) });
} catch (err) {
  noPlayer = err;
}
assert(noPlayer && noPlayer.message.includes("玩家"), "publishing without a player is refused locally");
let offline = null;
try {
  await publishToWorker({ token: "t", player: "greace", pools: [], gameSettings: {}, fetchImpl: async () => { throw new TypeError("x"); } });
} catch (err) {
  offline = err;
}
assert(offline && offline.message.includes("連不上"), "offline publish is explained");
assert(successMessage({ version: 8, publishedAt: "2026-12-05T21:00:00+08:00" }).includes("已經生效"), "success message says it is live");

const swSource = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
assert(swSource.includes('const CACHE = "task-game-box-v25"'), "SW cache is v25");
assert(!swSource.includes("./content.json") || !/const ASSETS = \[[^\]]*content\.json/.test(swSource), "content.json is not precached");
assert(!/ASSETS = \[[\s\S]*content\.json[\s\S]*\]/.test(swSource.split("function")[0]), "content.json not in ASSETS");
assert(swSource.includes('samePath(request.url, "./content.json")'), "SW special-cases content.json");
assert(swSource.includes('fetch(request, { cache: "no-store" })'), "SW fetches content.json with no-store");
assert(notCached(swSource), "SW does not cache.put content.json");

function notCached(src) {
  const start = src.indexOf('samePath(request.url, "./content.json")');
  const block = src.slice(start, src.indexOf("if (isNetworkFirst", start));
  return block.includes("no-store") && !block.includes("cache.put");
}

console.log("all publish/update tests passed");
