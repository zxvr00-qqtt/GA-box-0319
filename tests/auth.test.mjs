import {
  hashPin,
  verifyPin,
  verifyRolePin,
  PIN_HASHES,
  getRole,
  setRole,
  clearRole,
  isOwnerRole,
  canAccessRoute,
  isRole,
} from "../js/auth.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

clearRole();
assert(getRole() === null, "starts with no role");
assert(setRole("nope") === null, "rejects unknown roles");
assert(getRole() === null, "still empty after invalid set");
assert(setRole("D") === "D", "saves D");
assert(getRole() === "D", "reads D");
assert(isOwnerRole() === true, "D is the owner role");
assert(setRole("mitive") === "mitive", "saves mitive");
assert(getRole() === "mitive");
assert(isOwnerRole() === false, "mitive is not owner");
clearRole();
assert(getRole() === null, "mitive can log out");
setRole("D");
clearRole();
assert(getRole() === null, "D can log out");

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
assert(!canAccessRoute({ name: "home" }, null), "logged-out cannot access app routes");
assert(canAccessRoute({ name: "wishes" }, "D") && canAccessRoute({ name: "wishes" }, "mitive"), "both roles can open 許願池");


assert(/^[a-f0-9]{64}$/.test(PIN_HASHES.D), "D hash is sha-256 hex");
assert(/^[a-f0-9]{64}$/.test(PIN_HASHES.mitive), "mitive hash is sha-256 hex");
assert(PIN_HASHES.D !== PIN_HASHES.mitive, "role hashes differ");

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
assert(!(await verifyRolePin("other", "9999")), "unknown role fails");

console.log("auth tests ok");
