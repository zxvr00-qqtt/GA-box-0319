import {
  utf8ToBase64,
  base64ToUtf8,
  formatPublishedAt,
  formatPublishedAtDisplay,
  buildContentPayload,
  isNewerRemote,
  fetchRemoteContent,
  getRemoteFile,
  publishContent,
  explainGithubError,
  successMessage,
  githubContentsUrl,
  SEED_PUBLISHED_AT,
} from "../js/publish.js";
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
    return {
      ok: true,
      status: 200,
      json: async () => remoteV2,
    };
  },
});
assert(fetched.version === 2, "fetchRemoteContent");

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
assert(successMessage(result).includes("1–2 分鐘") || successMessage(result).includes("1-2 分鐘"));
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

console.log("all publish/update tests passed");
