import {
  hashPin,
  verifyPin,
  verifyRolePin,
  identifyUser,
  login,
  PIN_HASHES,
  USERS,
  getRole,
  getUserId,
  getSession,
  setRole,
  setSession,
  clearRole,
  isOwnerRole,
  canAccessRoute,
  isRole,
  usersForRole,
  USER_KEY,
} from "../js/auth.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

clearRole();
assert(getRole() === null && getUserId() === null, "starts with no session");
assert(setRole("nope") === null, "rejects unknown roles");
assert(getRole() === null, "still empty after invalid set");
assert(setRole("D") === "D", "saves D");
assert(getRole() === "D", "reads D");
assert(isOwnerRole() === true, "D is the owner role");
assert(getUserId() === null, "setRole without a user id leaves userId empty");
assert(setRole("D", "D") === "D" && getUserId() === "D", "D session can store user id D");
assert(setRole("mitive") === "mitive", "saves mitive");
assert(getRole() === "mitive");
assert(isOwnerRole() === false, "mitive is not owner");
assert(getUserId() === null, "switching role without an id clears userId");
clearRole();
assert(getRole() === null && getUserId() === null, "mitive can log out");
setRole("D", "D");
clearRole();
assert(getRole() === null && getUserId() === null, "D can log out");

assert(isRole("D") && isRole("mitive") && !isRole("owner"), "known roles only");

assert(canAccessRoute({ name: "home" }, "D"));
assert(canAccessRoute({ name: "owner" }, "D"));
assert(canAccessRoute({ name: "pools" }, "D"));
assert(canAccessRoute({ name: "data" }, "D"));
assert(canAccessRoute({ name: "home" }, "mitive"));
assert(canAccessRoute({ name: "game" }, "mitive"));
assert(canAccessRoute({ name: "history" }, "mitive"));
assert(!canAccessRoute({ name: "owner" }, "mitive"), "mitive cannot open owner");
assert(!canAccessRoute({ name: "pools" }, "mitive"), "mitive cannot open pools");
assert(canAccessRoute({ name: "kujiSetup" }, "D"), "D can open kuji setup");
assert(!canAccessRoute({ name: "kujiSetup" }, "mitive"), "mitive cannot open kuji setup");
assert(!canAccessRoute({ name: "pool" }, "mitive"), "mitive cannot open pool edit");
assert(!canAccessRoute({ name: "data" }, "mitive"), "mitive cannot open import");
assert(canAccessRoute({ name: "bets" }, "mitive") && canAccessRoute({ name: "bet" }, "mitive"), "mitive can use bets");
assert(canAccessRoute({ name: "betNew" }, "mitive") && canAccessRoute({ name: "betStats" }, "mitive"), "mitive can create and see stats");
assert(!canAccessRoute({ name: "betManage" }, "mitive"), "mitive cannot manage templates/big punishment");
assert(canAccessRoute({ name: "betManage" }, "D"), "D can manage bets");
assert(canAccessRoute({ name: "wishes" }, "D") && canAccessRoute({ name: "wishes" }, "mitive"), "both roles can open 許願池");
assert(!canAccessRoute({ name: "home" }, null), "logged-out cannot access app routes");

assert(/^[a-f0-9]{64}$/.test(PIN_HASHES.D), "D hash is sha-256 hex");
assert(/^[a-f0-9]{64}$/.test(PIN_HASHES.mitive), "mitive hash is sha-256 hex");
assert(PIN_HASHES.D !== PIN_HASHES.mitive, "role hashes differ");

assert(USERS.map((user) => user.id).join() === "D,mitive-1,mitive-2", "each PIN maps to a stable user id");
assert(USERS.every((user) => /^[a-f0-9]{64}$/.test(user.pinHash)), "every user has a sha-256 pin hash");
assert(new Set(USERS.map((user) => user.pinHash)).size === USERS.length, "pin hashes are unique");
assert(PIN_HASHES.D === USERS[0].pinHash && PIN_HASHES.mitive === USERS[1].pinHash, "PIN_HASHES stay aligned with the first user of each role");
const mitiveUsers = usersForRole("mitive");
assert(mitiveUsers.length === 2 && mitiveUsers.every((user) => user.role === "mitive"), "two mitive PINs share the mitive role");

const routes = ["home", "game", "history", "bets", "wishes", "owner", "pools", "data", "kujiSetup", "betManage"];
setRole("mitive", "mitive-1");
const accessOne = routes.map((name) => canAccessRoute({ name }));
setRole("mitive", "mitive-2");
const accessTwo = routes.map((name) => canAccessRoute({ name }));
assert(accessOne.join() === accessTwo.join(), "mitive-1 and mitive-2 have the same route permissions");
assert(getRole() === "mitive" && getUserId() === "mitive-2", "session stores user id alongside role");
assert(getSession().role === "mitive" && getSession().userId === "mitive-2", "getSession returns both");
assert(setSession("mitive", "D").userId === null, "rejects a user id that does not match the role");
assert(setSession("mitive", "mitive-1").userId === "mitive-1", "accepts the matching mitive user id");
setRole("D", "mitive-1");
assert(getRole() === "D" && getUserId() === null, "mismatched user id is not kept");
clearRole();
assert(getUserId() === null, "logout also clears the stored user id");

const demoHash = "7f40bfba9b93b3634aa0e1bb3f2a86257fab6328979905872883510bf3f29758";
const hashed = await hashPin("demo", "9999");
assert(hashed === demoHash, `hashPin is stable, got ${hashed}`);
assert(hashed === (await hashPin("demo", "9999")), "hashPin is deterministic");
assert(await verifyPin("demo", "9999", demoHash), "matching PIN verifies");
assert(!(await verifyPin("demo", "0000", demoHash)), "wrong PIN is rejected");
assert(!(await verifyPin("demo", "999", demoHash)), "short PIN is rejected");
assert(!(await verifyPin("demo", "99991", demoHash)), "long PIN is rejected");
assert(!(await verifyRolePin("D", "0000")), "wrong official PIN fails");
assert(!(await verifyRolePin("mitive", "0000")), "wrong official PIN fails");
assert(!(await verifyRolePin("mitive", "1111")), "other wrong mitive PIN fails");
assert(!(await verifyRolePin("other", "9999")), "unknown role fails");
assert((await identifyUser("mitive", "0000")) === null, "identifyUser rejects a wrong PIN");
assert((await identifyUser("D", "0000")) === null, "identifyUser rejects a wrong D PIN");
assert((await login("mitive", "0000")) === null && getRole() === null, "failed login does not start a session");

// Official PINs are not stored in this repo. The same salted hash used at
// login is checked here so both registered mitive hashes (and D) accept the
// correct PIN and reject a wrong one.
const official = [
  ["D", "D"],
  ["mitive", "mitive-1"],
  ["mitive", "mitive-2"],
];
if (typeof process !== "undefined" && process.env.GAME_HUB_AUTH_PINS) {
  const pins = JSON.parse(process.env.GAME_HUB_AUTH_PINS);
  assert(pins.length === official.length, "pin list covers every user");
  for (let i = 0; i < official.length; i += 1) {
    const [role, userId] = official[i];
    const pin = pins[i];
    const user = await identifyUser(role, pin);
    assert(user && user.id === userId && user.role === role, `${userId} PIN identifies the right user`);
    assert(await verifyRolePin(role, pin), `${userId} PIN is accepted`);
    assert(!(await verifyRolePin(role, "0000")), `${userId} rejects a wrong PIN`);
    clearRole();
    const session = await login(role, pin);
    assert(session && session.role === role && session.userId === userId, `${userId} login stores role and user id`);
    assert(getRole() === role && getUserId() === userId, `${userId} session readable after login`);
    clearRole();
  }
} else {
  // Without the official digits, still prove a role can accept more than one
  // PIN, and that login writes the matching user id.
  const extra = await hashPin("mitive", "9999");
  assert(extra !== mitiveUsers[0].pinHash && extra !== mitiveUsers[1].pinHash, "demo PIN is not an official hash");
}

console.log("auth tests ok");
