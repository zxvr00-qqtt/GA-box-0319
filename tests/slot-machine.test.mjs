import {
  defaultSlotFruitSettings,
  sanitizeSlotFruitSettings,
  sanitizeSlotSettings,
  clampSlotCount,
  buildReelStrip,
  pickIndex,
  neighborIndex,
  slotRoundSignature,
  startingCounters,
  createSlotRound,
  shouldFinalize,
  finalizeRound,
  toggleHold,
  applyHold,
  applyRespin,
  applyNudge,
  describeSlotRules,
  sanitizeSlotRound,
  currentTexts,
} from "../js/slot-machine.js";
import { buildDefaultData, store } from "../js/store.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const defaults = defaultSlotFruitSettings();
assert(defaults.holdNudge === true && defaults.respins === 1 && defaults.nudges === 1, "defaults: on, 1 respin, 1 nudge");
assert(clampSlotCount(-2, 1) === 0 && clampSlotCount(9, 1) === 3 && clampSlotCount("x", 2) === 2, "counts clamp to 0–3");

const missing = sanitizeSlotFruitSettings({}, defaults);
assert(missing.holdNudge === true && missing.respins === 1 && missing.nudges === 1, "missing fields get defaults");
assert(sanitizeSlotFruitSettings({ holdNudge: false, respins: 0, nudges: 3 }).holdNudge === false, "explicit off is kept");
assert(sanitizeSlotFruitSettings({ respins: 99, nudges: -1 }).respins === 3 && sanitizeSlotFruitSettings({ respins: 99, nudges: -1 }).nudges === 0, "out of range is clamped");

const oldPublished = sanitizeSlotSettings({
  reels: [
    { label: "動作", poolIds: ["exercise"] },
    { label: "次數", poolIds: ["count"] },
    { label: "附加條件", poolIds: ["penalty"] },
  ],
});
assert(oldPublished.holdNudge === true && oldPublished.respins === 1 && oldPublished.nudges === 1, "content.json without fruit fields gets defaults");
assert(oldPublished.reels[2].poolIds.join() === "penalty", "third reel still maps to 處罰");

store.resetToDefault();
assert(store.getGameSettings("slots").holdNudge === true, "store default holdNudge on");
assert(store.getGameSettings("slots").reels[2].poolIds.join() === "penalty", "store default third reel is 處罰");
store.setGameSettings("slots", { reels: store.getGameSettings("slots").reels });
assert(store.getGameSettings("slots").holdNudge === true && store.getGameSettings("slots").respins === 1, "a reels-only patch keeps fruit defaults");
store.setGameSettings("slots", { holdNudge: false, respins: 2, nudges: 0 });
assert(store.getGameSettings("slots").holdNudge === false && store.getGameSettings("slots").respins === 2 && store.getGameSettings("slots").nudges === 0, "fruit patch is stored");
assert(store.getGameSettings("slots").reels[0].poolIds.join() === "exercise", "fruit patch keeps reels");

store.applyRemoteContent({
  version: 3,
  publishedAt: "2026-12-05T13:14:05+08:00",
  pools: buildDefaultData().pools,
  gameSettings: {
    ...buildDefaultData().gameSettings,
    slots: {
      reels: [
        { label: "動作", poolIds: ["exercise"] },
        { label: "次數", poolIds: ["count"] },
        { label: "附加條件", poolIds: ["penalty"] },
      ],
    },
  },
});
assert(store.getGameSettings("slots").holdNudge === true && store.getGameSettings("slots").respins === 1, "applyRemote fills fruit defaults when the payload omits them");

const strip = buildReelStrip([
  { id: "a", text: "深蹲", weight: 2 },
  { id: "b", text: "棒式", weight: 1 },
  { id: "a", text: "深蹲", weight: 2 },
  { id: "empty", text: "（空）", weight: 1 },
  { id: "c", text: "   ", weight: 1 },
]);
assert(strip.map((i) => i.id).join() === "a,b", "strip is unique and skips empty");
assert(neighborIndex(0, -1, 3) === 2 && neighborIndex(2, 1, 3) === 0, "nudge wraps around the strip");
assert(pickIndex(strip, () => 0) === 0, "weighted pick can land on the first item");
assert(pickIndex(strip, () => 0.99) === strip.length - 1, "weighted pick can land on the last item");

const sources = [
  [{ id: "e1", text: "深蹲", weight: 1 }, { id: "e2", text: "棒式", weight: 1 }, { id: "e3", text: "開合跳", weight: 1 }],
  [{ id: "c1", text: "10下", weight: 1 }, { id: "c2", text: "20下", weight: 1 }],
  [{ id: "p1", text: "加做一組", weight: 1 }, { id: "p2", text: "休息少 10 秒", weight: 1 }],
];
const settings = { ...oldPublished, holdNudge: true, respins: 1, nudges: 1 };
const strips = sources.map(buildReelStrip);
let round = createSlotRound({ settings, strips, indices: [0, 0, 0] });
assert(round.phase === "play" && round.respinsLeft === 1 && round.nudgesLeft === 1, "new round starts with the configured counters");
assert(currentTexts(strips, round.indices).join(" / ") === "深蹲 / 10下 / 加做一組", "starting window texts");
assert(!shouldFinalize(round), "a fresh 1/1 round is not finished");

const heldAll = toggleHold([true, true, false], 2);
assert(!heldAll.ok && heldAll.held.join() === "true,true,false", "cannot hold every reel");
const holdFirst = applyHold(round, 0);
assert(holdFirst.ok && holdFirst.round.held[0] === true, "can hold the first reel");
round = holdFirst.round;
const respin = applyRespin(round, [2, 1, 1]);
assert(respin.ok, "respin is allowed");
round = respin.round;
assert(round.indices.join() === "0,1,1", "held reel 0 stayed at 0; others took the new indices");
assert(round.respinsLeft === 0, "respin spends a counter");

const nudged = applyNudge(round, 1, 1, strips[1].length);
assert(nudged.ok, "nudge is allowed");
round = nudged.round;
assert(round.indices[1] === 0, "次數 reel 20下 nudged +1 wraps to 10下 (strip length 2)");
assert(round.phase === "done" && round.respinsLeft === 0 && round.nudgesLeft === 0, "last nudge finalizes the round");

const blocked = applyNudge(round, 1, 1, 2);
assert(!blocked.ok, "cannot nudge after the round is final");

const zero = createSlotRound({ settings: { ...settings, respins: 0, nudges: 0 }, strips, indices: [1, 1, 1] });
assert(shouldFinalize(zero), "0 respin and 0 nudge means the first pull is final");
assert(startingCounters({ holdNudge: false, respins: 3, nudges: 3 }).respinsLeft === 0, "disabled hold/nudge starts with no counters even if counts are set");

const rules = describeSlotRules(settings);
assert(rules.includes("重轉 1") && rules.includes("推一格 1") && rules.includes("不能三欄都保留"), rules);
assert(describeSlotRules({ holdNudge: false }).includes("拉完就定案"), "disabled rules text");

const sig = slotRoundSignature(settings, strips);
const saved = { ...createSlotRound({ settings, strips, indices: [1, 0, 1] }), held: [true, false, false], respinsLeft: 0, nudgesLeft: 1, signature: sig };
const restored = sanitizeSlotRound(saved, settings, strips);
assert(restored && restored.indices.join() === "1,0,1" && restored.held[0] === true && restored.nudgesLeft === 1, "in-progress round restores");
const stale = sanitizeSlotRound(saved, { ...settings, respins: 2 }, strips);
assert(stale === null, "a settings change drops the saved round");
const done = sanitizeSlotRound({ ...saved, phase: "done", recorded: true }, settings, strips);
assert(done.phase === "done" && done.recorded === true, "finished round restores");

console.log("slot-machine tests ok");
