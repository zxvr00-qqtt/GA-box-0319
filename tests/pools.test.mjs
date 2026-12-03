import { formatPoolLabel, formatResultCopy, poolNamesFromSettings, store, buildDefaultData } from "../js/store.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(formatPoolLabel(["運動項目", "次數"]) === "題庫：運動項目、次數");
assert(formatPoolLabel([]) === "");
assert(formatPoolLabel(["  "]) === "");

const ts = Date.parse("2026-12-03T20:30:00Z");
assert(
  formatResultCopy({ gameName: "轉盤", ts, text: "深蹲" }) === "【轉盤】2026/12/04 04:30\n深蹲",
  "copy without pools stays compatible"
);
assert(
  formatResultCopy({
    gameName: "轉盤",
    ts,
    text: "深蹲",
    poolNames: ["大冒險", "任務"],
  }) === "【轉盤】2026/12/04 04:30\n題庫：大冒險、任務\n深蹲"
);

store.resetToDefault();
const data = store.get();
const names = poolNamesFromSettings("wheel", data.gameSettings.wheel, data.pools);
assert(names.join("、") === "大冒險、任務", names.join("、"));
const slotNames = poolNamesFromSettings("slots", data.gameSettings.slots, data.pools);
assert(slotNames.join("、") === "運動項目、次數、處罰", slotNames.join("、"));

const entry = store.addHistory({
  gameId: "wheel",
  gameName: "轉盤",
  text: "深蹲",
  poolNames: ["大冒險", "任務"],
});
assert(entry.poolLabel === "題庫：大冒險、任務");
assert(store.getHistory()[0].poolLabel === "題庫：大冒險、任務");

console.log("pool label tests passed");
