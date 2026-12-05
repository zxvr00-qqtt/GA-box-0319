import {
  login,
  PLAYERS,
  PLAYER_IDS,
  isPlayerId,
  playerName,
  getRole,
  getUserId,
  getSession,
  setRole,
  setSession,
  clearRole,
  getToken,
  setToken,
  getViewScope,
  setViewScope,
  activeScope,
  displayName,
  mitiveSeatName,
  isOwnerRole,
  canAccessRoute,
  isRole,
} from "../js/auth.js";
import { readFileSync } from "node:fs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

clearRole();
assert(getRole() === null && getUserId() === null && getToken() === "", "starts with no session");
assert(setRole("nope") === null && getRole() === null, "rejects unknown roles");
assert(setRole("D") === "D" && isOwnerRole(), "D is the owner role");
assert(getUserId() === null, "D has no player id");
assert(setRole("mitive", "greace") === "mitive" && getUserId() === "greace", "a mitive session stores which player");
assert(isOwnerRole() === false, "players are not the owner");
assert(setSession("mitive", "someone-else").userId === null, "an unknown player id is not kept");
assert(setSession("D", "greace").userId === null, "D never carries a player id");

assert(PLAYERS.map((p) => p.name).join() === "GREACE,MARISA" && PLAYER_IDS.join() === "greace,marisa", "two named players");
assert(isPlayerId("marisa") && !isPlayerId("D") && !isPlayerId("main"), "player ids");
assert(playerName("greace") === "GREACE" && playerName("marisa") === "MARISA" && playerName("x") === "", "player names");
assert(isRole("D") && isRole("mitive") && !isRole("greace"), "login entry roles are still D and mitive");

// What the app shows where it used to say "mitive"
setRole("mitive", "marisa");
assert(displayName() === "MARISA" && displayName("D") === "D", "chip shows the player name");
setRole("mitive", "greace");
assert(displayName() === "GREACE", "GREACE chip");
assert(activeScope() === "greace" && mitiveSeatName() === "GREACE", "a player's scope is their own");
setRole("mitive", "marisa");
assert(activeScope() === "marisa", "MARISA's scope");

// D chooses whom to configure
setRole("D");
setViewScope("greace");
assert(getViewScope() === "greace" && activeScope() === "greace", "D defaults to GREACE");
setViewScope("marisa");
assert(activeScope() === "marisa" && mitiveSeatName() === "MARISA", "D's switch decides the scope");
setViewScope("bogus");
assert(activeScope() === "marisa", "an unknown scope is ignored");
setRole("mitive", "greace");
assert(activeScope() === "greace", "D's view scope does not leak to a player");

// logout drops the role, the player and the token
setToken("abc");
assert(getToken() === "abc", "token is kept");
clearRole();
assert(getRole() === null && getUserId() === null && getToken() === "" && displayName() === "", "logout clears everything");

// route permissions: same for both players
for (const name of ["home", "game", "history", "bets", "bet", "betNew", "betStats", "wishes"]) {
  assert(canAccessRoute({ name }, "mitive"), `player can open ${name}`);
}
for (const name of ["owner", "pools", "pool", "data", "betManage", "kujiSetup"]) {
  assert(!canAccessRoute({ name }, "mitive"), `player cannot open ${name}`);
  assert(canAccessRoute({ name }, "D"), `D can open ${name}`);
}
assert(!canAccessRoute({ name: "home" }, null), "logged-out cannot access app routes");

// login goes through the Worker
const calls = [];
const okFetch = (player) => async (url, init) => {
  calls.push({ url: String(url), body: JSON.parse(init.body) });
  return new Response(JSON.stringify({ ok: true, role: "mitive", player, name: player.toUpperCase(), token: `tok-${player}` }), { status: 200 });
};
const session = await login("mitive", "1234", { fetchImpl: okFetch("marisa") });
assert(session && session.role === "mitive" && session.userId === "marisa" && session.name === "MARISA", "login returns the player");
assert(getRole() === "mitive" && getUserId() === "marisa" && getToken() === "tok-marisa", "login stores role, player and token");
assert(calls[0].url.endsWith("/login") && calls[0].body.role === "mitive" && calls[0].body.pin === "1234", "login posts role and PIN to the Worker");
clearRole();
assert((await login("mitive", "12", { fetchImpl: okFetch("greace") })) === null && calls.length === 1, "a malformed PIN never reaches the network");
assert((await login("greace", "1234", { fetchImpl: okFetch("greace") })) === null, "unknown role is refused");
const wrong = await login("D", "0000", { fetchImpl: async () => new Response(JSON.stringify({ error: "PIN 不正確" }), { status: 401 }) });
assert(wrong === null && getRole() === null && getToken() === "", "a wrong PIN starts no session");
let locked = null;
try {
  await login("D", "0000", { fetchImpl: async () => new Response(JSON.stringify({ error: "x", retryAfter: 600 }), { status: 429 }) });
} catch (err) {
  locked = err;
}
assert(locked && locked.status === 429 && locked.message.includes("10"), "a lockout is reported, not treated as a wrong PIN");
let offline = null;
try {
  await login("D", "0000", { fetchImpl: async () => { throw new TypeError("down"); } });
} catch (err) {
  offline = err;
}
assert(offline && offline.offline === true && getRole() === null, "offline login fails cleanly");
const mismatch = await login("D", "1234", { fetchImpl: okFetch("greace") });
assert(mismatch === null && getRole() === null, "a token for another role is not accepted");

// no PIN (or hash of one) lives in the client any more
const authSource = readFileSync(new URL("../js/auth.js", import.meta.url), "utf8");
assert(!/[a-f0-9]{64}/.test(authSource), "no PIN hash in auth.js");

console.log("auth tests ok");
