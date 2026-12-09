import { store } from "../js/store.js";
import { buildContentPayload } from "../js/publish.js";
import { createContentSync } from "../js/sync.js";
import { createWishStore, wishCacheKey, WISH_STORAGE_KEY, authorLabel, canDeleteWish } from "../js/wishes.js";
import { migrateLegacyWishes, legacyWishesPending, readLegacyWishes, WISH_MIGRATED_KEY } from "../js/wish-sync.js";
import { cloudListWishes, cloudAddWish, cloudSetFulfilled, cloudDeleteWish } from "../js/cloud.js";
import { createKujiStateStore, KUJI_STATE_KEY } from "../js/kuji.js";
import { readdirSync, readFileSync } from "node:fs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const memStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    keys: () => [...map.keys()],
  };
};
const json = (status, body) => new Response(JSON.stringify(body), { status });

/* ---- store: each player has their own content ---- */
store.setScope("greace");
store.resetToDefault();
store.addItem("truth", "只有 GREACE 有", 1);
const greaceIds = store.getPools().map((p) => p.id).join();
store.setGameSettings("wheel", { mode: "remove" });
store.setScope("marisa");
assert(store.getScope() === "marisa", "scope switched");
assert(!store.getPools().some((p) => p.items.some((i) => i.text === "只有 GREACE 有")), "MARISA does not see GREACE's item");
store.addItem("truth", "只有 MARISA 有", 1);
store.setGameSettings("wheel", { mode: "stay" });
store.setScope("greace");
assert(store.getPools().some((p) => p.items.some((i) => i.text === "只有 GREACE 有")), "GREACE still has their item after switching back");
assert(!store.getPools().some((p) => p.items.some((i) => i.text === "只有 MARISA 有")), "GREACE does not see MARISA's item");
assert(store.getGameSettings("wheel").mode === "remove", "settings are per player (GREACE)");
store.setScope("marisa");
assert(store.getGameSettings("wheel").mode === "stay", "settings are per player (MARISA)");

// version / sync snapshot are per player too
store.setScope("greace");
store.applyRemoteContent(buildContentPayload({ version: 9, publishedAt: "2026-12-06T10:00:00+08:00", pools: store.getPools(), gameSettings: store.get().gameSettings, kuji: store.getKujiConfig() }));
assert(store.getContentMeta().version === 9 && store.hasUnpublishedChanges() === false, "GREACE is synced at v9");
store.setScope("marisa");
assert(store.getContentMeta().version !== 9, "MARISA's version is her own");
store.setScope("greace");
assert(store.getContentMeta().version === 9, "GREACE's version survives the round trip");
assert(!(store.setScope("nobody") !== "greace"), "an unknown scope is ignored");

/* ---- kuji progress is per player ---- */
{
  const storage = memStorage();
  const kuji = createKujiStateStore(storage);
  kuji.setKey(`${KUJI_STATE_KEY}:marisa`);
  kuji.save({ ...kuji.get("box1"), boxId: "box1", drawn: [] });
  assert(storage.keys().join() === `${KUJI_STATE_KEY}:marisa`, "kuji state is written under the player's key");
  kuji.setKey(KUJI_STATE_KEY);
  assert(!kuji.has("box1"), "the other player has no state for that box");
}

/* ---- wishes: cache per player, labels ---- */
{
  const storage = memStorage();
  const a = createWishStore(storage, { key: wishCacheKey("greace") });
  const b = createWishStore(storage, { key: wishCacheKey("greace") });
  a.save({ wishes: [{ id: "w1", text: "去海邊", role: "greace", createdAt: 1 }] });
  b.setKey(wishCacheKey("marisa"));
  assert(b.get().wishes.length === 0, "MARISA's cache is empty");
  assert(a.get().wishes.length === 1 && a.get().wishes[0].role === "greace", "GREACE's cache keeps a greace-authored wish");
  assert(wishCacheKey("marisa") === "task-game-box-wishes-v2:marisa", "cache key format");
  assert(authorLabel("greace") === "GREACE" && authorLabel("marisa") === "MARISA" && authorLabel("D") === "D", "author labels");
  assert(canDeleteWish({ role: "greace" }, "greace") && !canDeleteWish({ role: "greace" }, "marisa") && canDeleteWish({ role: "greace" }, "D"), "delete rights");
}

/* ---- cloud client ---- */
{
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), method: init.method, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : null });
    if (init.method === "GET") return json(200, { wishes: [{ id: "a" }] });
    if (init.method === "POST") return json(201, { ok: true, wish: { id: "n", text: "t" } });
    if (init.method === "PATCH") return json(200, { ok: true, wish: { id: "n", fulfilled: true } });
    return json(200, { ok: true });
  };
  const list = await cloudListWishes({ token: "T", player: "marisa", fetchImpl });
  assert(list.wishes.length === 1 && seen[0].url.endsWith("/wishes?player=marisa") && seen[0].auth === "Bearer T", "list wishes for a player");
  await cloudListWishes({ token: "T", fetchImpl });
  assert(seen[1].url.endsWith("/wishes"), "a player lists without a player param");
  const added = await cloudAddWish({ token: "T", player: "greace", wish: { id: "n", text: "t" }, fetchImpl });
  assert(added.id === "n" && seen[2].body.player === "greace" && seen[2].body.text === "t", "add wish carries the player for D");
  await cloudAddWish({ token: "T", wish: { id: "n", text: "t" }, fetchImpl });
  assert(!("player" in seen[3].body), "a player never names a player");
  const done = await cloudSetFulfilled({ token: "T", id: "n", fulfilled: true, fetchImpl });
  assert(done.fulfilled === true && seen[4].method === "PATCH" && seen[4].url.endsWith("/wishes/n") && seen[4].body.fulfilled === true, "mark fulfilled");
  assert((await cloudDeleteWish({ token: "T", id: "n", fetchImpl })) === true && seen[5].method === "DELETE", "delete");
  assert((await cloudDeleteWish({ token: "T", id: "gone", fetchImpl: async () => json(404, { error: "x" }) })) === true, "deleting a missing wish is fine");
  let err = null;
  try {
    await cloudListWishes({ token: "bad", fetchImpl: async () => json(401, { error: "登入已失效" }) });
  } catch (e) {
    err = e;
  }
  assert(err && err.status === 401, "a 401 is surfaced with its status");
  err = null;
  try {
    await cloudAddWish({ token: "T", wish: { id: "x", text: "y" }, fetchImpl: async () => { throw new TypeError("down"); } });
  } catch (e) {
    err = e;
  }
  assert(err && err.offline === true, "offline errors are flagged");
}

/* ---- legacy wishes move up once ---- */
{
  const storage = memStorage();
  assert(legacyWishesPending(storage) === 0, "nothing pending on a clean device");
  storage.setItem(
    WISH_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      wishes: [
        { id: "w_old", text: "舊的", role: "mitive", createdAt: 1000, fulfilled: false },
        { id: "w_new", text: "新的", role: "mitive", createdAt: 2000, fulfilled: false },
      ],
    })
  );
  assert(legacyWishesPending(storage) === 2 && readLegacyWishes(storage).length === 2, "two legacy wishes are pending");
  const posted = [];
  const fetchImpl = async (url, init) => {
    posted.push(JSON.parse(init.body));
    return json(201, { ok: true, wish: {} });
  };
  const result = await migrateLegacyWishes({ token: "T", storage, fetchImpl });
  assert(result.done && result.moved === 2 && posted.map((p) => p.id).join() === "w_old,w_new", "uploaded oldest first");
  assert(posted.every((p) => !("player" in p)), "a player's own phone does not name a player");
  assert(legacyWishesPending(storage) === 0 && storage.getItem(WISH_MIGRATED_KEY), "marked as moved");
  assert(storage.getItem(WISH_STORAGE_KEY), "the local copy stays as a backup");
  const again = await migrateLegacyWishes({ token: "T", storage, fetchImpl });
  assert(again.done && again.moved === 0 && posted.length === 2, "does not upload twice");

  // D can pick the list that receives them
  const storage2 = memStorage();
  storage2.setItem(WISH_STORAGE_KEY, JSON.stringify({ version: 1, wishes: [{ id: "w1", text: "x", role: "D", createdAt: 5, fulfilled: true, fulfilledAt: 9 }] }));
  const asD = [];
  await migrateLegacyWishes({ token: "T", player: "marisa", storage: storage2, fetchImpl: async (u, init) => (asD.push(JSON.parse(init.body)), json(201, { ok: true, wish: {} })) });
  assert(asD[0].player === "marisa" && asD[0].fulfilled === true, "D's import targets the chosen player");

  // a failed upload stops and is retried later
  const storage3 = memStorage();
  storage3.setItem(WISH_STORAGE_KEY, JSON.stringify({ version: 1, wishes: [{ id: "w1", text: "x", role: "mitive", createdAt: 5 }] }));
  const failed = await migrateLegacyWishes({ token: "T", storage: storage3, fetchImpl: async () => { throw new TypeError("down"); } });
  assert(!failed.done && legacyWishesPending(storage3) === 1, "an offline attempt leaves the wishes pending");
  assert(!(await migrateLegacyWishes({ token: "", storage: storage3, fetchImpl })).done, "no token, no upload");
}

/* ---- auto-sync writes only the chosen player's content ---- */
{
  store.setScope("greace");
  store.resetToDefault();
  const base = buildContentPayload({ version: 4, publishedAt: "2026-12-06T10:00:00+08:00", pools: store.getPools(), gameSettings: store.get().gameSettings, kuji: store.getKujiConfig() });
  store.applyRemoteContent(base);
  const fetched = [];
  const puts = [];
  const sync = createContentSync({
    store,
    isOwnerRole: () => true,
    getPin: () => "TOKEN",
    rememberPin() {},
    forgetPin() {},
    askPin: async () => "",
    askOverwrite: async () => true,
    getPlayer: () => store.getScope(),
    fetchRemote: async ({ player, pin }) => (fetched.push([player, pin]), base),
    publish: async (body) => {
      puts.push(body);
      return { version: 5, publishedAt: "2026-12-06T11:00:00+08:00", payload: buildContentPayload({ version: 5, publishedAt: "2026-12-06T11:00:00+08:00", pools: body.pools, gameSettings: body.gameSettings, kuji: body.kuji }) };
    },
    debounceMs: 1,
  });
  store.addItem("truth", "給 GREACE", 1);
  sync.requestSync({ immediate: true });
  await sync.whenSettled();
  assert(puts.length === 1 && puts[0].player === "greace" && puts[0].pin === "TOKEN", "PUT is for GREACE with the token");
  assert(fetched.length === 1 && fetched[0][0] === "greace", "the conflict check asks for GREACE's version");
  assert(store.hasUnpublishedChanges() === false, "GREACE is synced");
}

/* ---- the repo carries no PIN hashes ---- */
{
  const dir = new URL("../js/", import.meta.url);
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".js")) continue;
    const src = readFileSync(new URL(file, dir), "utf8");
    assert(!/\b[a-f0-9]{64}\b/.test(src), `${file} contains no sha-256 hash`);
  }
}

console.log("players tests ok");

/* ---- v45: LISA is a third player, same as GREACE and MARISA ---- */
{
  const { PLAYERS: clientPlayers, PLAYER_IDS, isPlayerId } = await import("../js/auth.js");
  const { PLAYERS: workerPlayers } = await import("../worker/index.js");
  const { CHAT_CONVOS, convosFor, canOpenConvo, nameOf } = await import("../js/chat.js");
  const { CONSENT_PLAYERS, isConsentPlayer } = await import("../js/location-consent.js");
  const { WALLPAPER_IDENTITIES } = await import("../worker/wallpaper.js");
  assert(PLAYER_IDS.includes("lisa") && clientPlayers.find((p) => p.id === "lisa")?.name === "LISA", "client knows LISA");
  assert(workerPlayers.lisa?.name === "LISA" && workerPlayers.lisa?.secret === "LISA_PIN", "worker knows LISA and her secret name");
  assert(CHAT_CONVOS.includes("lisa") && convosFor("D").includes("lisa") && convosFor("lisa").join() === "lisa", "LISA has her own D chat");
  assert(!canOpenConvo("lisa", "greace") && !canOpenConvo("greace", "lisa") && !canOpenConvo("marisa", "lisa"), "players cannot open LISA's chat, nor she theirs");
  assert(nameOf("lisa") === "LISA", "LISA display name");
  assert(isConsentPlayer("lisa") && CONSENT_PLAYERS.length === 3, "LISA gets the location question");
  assert(WALLPAPER_IDENTITIES.includes("lisa"), "LISA can store a wallpaper");
  store.setScope("lisa");
  assert(store.getScope() === "lisa", "LISA has her own content scope");
  store.addItem("truth", "只有 LISA 有", 1);
  store.setScope("greace");
  assert(!store.getPools().some((p) => p.items.some((i) => i.text === "只有 LISA 有")), "GREACE does not see LISA's item");
  store.setScope("marisa");
  assert(!store.getPools().some((p) => p.items.some((i) => i.text === "只有 LISA 有")), "MARISA does not see LISA's item");
  assert(wishCacheKey("lisa") === "task-game-box-wishes-v2:lisa", "LISA's wish cache is separate");
  console.log("v45 LISA checks ok");
}
