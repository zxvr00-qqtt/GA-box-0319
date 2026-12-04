import { canConfigureGame, shouldShowPoolPicker } from "../js/games.js";
import { store } from "../js/store.js";
import { buildContentPayload } from "../js/publish.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

assert(canConfigureGame("D") === true, "D can configure pools");
assert(canConfigureGame("mitive") === false, "mitive cannot configure pools");
assert(canConfigureGame("mitive-1") === false && canConfigureGame("mitive-2") === false, "user ids are not treated as D");
assert(canConfigureGame(null) === false, "logged-out cannot configure");

assert(shouldShowPoolPicker("D") === true, "D sees the pool picker on entry");
assert(shouldShowPoolPicker("D", { resumePlay: true }) === false, "D skips the picker when resuming play");
assert(shouldShowPoolPicker("mitive") === false, "mitive skips the picker and goes straight to play");
assert(shouldShowPoolPicker("mitive", { resumePlay: true }) === false, "mitive never sees the picker");

store.resetToDefault();
store.setGameSettings("dice", { poolIds: ["penalty", "task"], diceCount: 3 });
store.setGameSettings("wheel", { poolIds: ["exercise"] });
const dice = store.getGameSettings("dice");
const wheel = store.getGameSettings("wheel");
assert(dice.poolIds.join() === "penalty,task" && dice.diceCount === 3, "D's local pool and dice-count settings persist");
assert(wheel.poolIds.join() === "exercise", "wheel pool selection persists");

const payload = buildContentPayload({
  version: 8,
  publishedAt: "2026-12-04T20:00:00+08:00",
  pools: store.getPools(),
  gameSettings: store.get().gameSettings,
});
assert(payload.gameSettings.dice.poolIds.join() === "penalty,task", "publish includes dice pool selection");
assert(payload.gameSettings.dice.diceCount === 3, "publish includes dice count");
assert(payload.gameSettings.wheel.poolIds.join() === "exercise", "publish includes wheel pool selection");

store.resetToDefault();
assert(store.getGameSettings("dice").diceCount === 1, "local device is back on defaults");
store.applyRemoteContent(payload);
assert(store.getGameSettings("dice").poolIds.join() === "penalty,task", "更新題庫 delivers D's pool selection");
assert(store.getGameSettings("dice").diceCount === 3, "更新題庫 delivers D's dice count");
assert(store.getGameSettings("wheel").poolIds.join() === "exercise", "更新題庫 delivers wheel pools");

console.log("games-access tests ok");
