import { parseChatGameText, isMyTurn, defaultDraft, checkDraft, statusLine, revealLines, newerView, duelName, INVITE_PREFIX } from "../js/duel.js";
import { getGame, inviteGame, gameAction, gameSocketUrl } from "../js/duel-api.js";
import { visibleBottom, hiddenBelow, keyboardIsOpen, attachComposeToViewport } from "../js/chat-keyboard.js";
import { canAccessRoute } from "../js/auth.js";
import { readFileSync } from "node:fs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* ---- chat lines ---- */
assert(parseChatGameText(`${INVITE_PREFIX}骰鐘吹牛`).kind === "liar" && parseChatGameText("🎲 邀請對戰：比大小").kind === "compare", "invite cards");
assert(parseChatGameText("🎲 吹牛：D 輸了").type === "result" && parseChatGameText("🎲 比大小：平手").type === "result", "result lines");
assert(parseChatGameText("🎲 好想玩") === null && parseChatGameText("hi") === null && parseChatGameText("🎲 邀請對戰：撲克") === null, "ordinary text stays text");
for (const name of ["duel", "duelConvo"]) assert(canAccessRoute({ name }, "mitive") && canAccessRoute({ name }, "D"), `${name} open to everyone signed in`);
assert(duelName("greace") === "GREACE" && duelName("D") === "D", "names");

/* ---- views ---- */
const base = { id: "g1", kind: "liar", me: "greace", opponent: "D", inviter: "D", roundNo: 1, updatedAt: 10, settings: { wild: true, zhai: true, minCount: 2 } };
const invitedMe = { ...base, status: "invited" };
assert(statusLine(invitedMe) === "D 邀請你玩骰鐘吹牛" && statusLine({ ...invitedMe, me: "D", opponent: "greace" }) === "已邀請 GREACE 玩骰鐘吹牛，等對方接受…", "invite lines");
const playing = { ...base, status: "playing", turn: "greace", bids: [{ by: "D", count: 3, face: 4 }], myDice: [1, 2, 3, 4, 5] };
assert(isMyTurn(playing) && statusLine(playing) === "輪到你喊" && !isMyTurn({ ...playing, turn: "D" }) && statusLine({ ...playing, turn: "D" }) === "等 D 喊…", "whose turn");
const d = defaultDraft(playing);
assert(d.count === 3 && d.face === 5 && checkDraft(playing, d).ok, "default draft is the smallest raise");
assert(!checkDraft(playing, { count: 3, face: 3 }).ok, "lower bid refused before sending");
assert(defaultDraft({ ...playing, bids: [] }).count === 2, "opening draft uses the minimum");
assert(!checkDraft({ ...playing, bids: [{ by: "D", count: 10, face: 1 }] }, { count: 10, face: 1 }).ok, "nothing left to raise");
const fin = {
  ...base,
  status: "finished",
  myDice: [5, 5, 1, 2, 3],
  oppDice: [2, 2, 2, 6, 6],
  result: { caller: "greace", bidder: "D", bid: { count: 4, face: 2 }, actual: 4, wilds: 1, winner: "D", loser: "greace" },
  penalty: "深蹲十下",
};
assert(statusLine(fin) === "你輸了", "loser headline");
assert(revealLines(fin).join("|") === "GREACE 輸|D 喊 4 個 2 點，GREACE 開，實際 4 個（含 1 個 1 當萬用）|處罰（GREACE）：深蹲十下", revealLines(fin).join("|"));
const cmp = { ...base, kind: "compare", status: "finished", result: { outcome: "draw", winner: null, loser: null, myLabel: "9 點", oppLabel: "9 點" } };
assert(statusLine(cmp) === "平手" && revealLines(cmp)[0] === "平手", "draw");
assert(statusLine({ ...base, kind: "compare", status: "playing", myDice: null }) === "輪到你擲骰", "compare: my roll");
assert(statusLine({ ...base, kind: "compare", status: "playing", myDice: [1, 2, 3], oppRolled: false }) === "等 D 擲骰…", "compare: waiting");
assert(statusLine({ ...base, status: "abandoned", endedBy: "D" }) === "D 離開了這局。" && statusLine({ ...base, status: "expired" }).includes("過期"), "ended lines");
assert(newerView({ ...playing, updatedAt: 20 }, { ...playing, updatedAt: 15 }).updatedAt === 20, "late reply does not undo a newer update");
assert(newerView({ ...playing, updatedAt: 20 }, { ...fin, updatedAt: 21 }).status === "finished", "newer wins");
assert(newerView(null, { status: "none" }).status === "none", "empty");

/* ---- API ---- */
const seen = [];
const fetchImpl = async (url, init) => {
  seen.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
  return new Response(JSON.stringify({ ok: true, game: { status: "invited" } }));
};
await getGame({ token: "T", convo: "greace", fetchImpl });
await inviteGame({ token: "T", convo: "greace", kind: "liar", fetchImpl });
await gameAction({ token: "T", convo: "greace", action: "bid", bid: { count: 3, face: 4 }, fetchImpl });
assert(seen[0].url.endsWith("/game/greace") && seen[0].method === "GET", "get");
assert(seen[1].url.endsWith("/game/greace/invite") && seen[1].body.kind === "liar", "invite");
assert(seen[2].url.endsWith("/game/greace/action") && seen[2].body.action === "bid" && seen[2].body.bid.face === 4, "action");
assert(gameSocketUrl("marisa", "a.b", "https://x.dev") === "wss://x.dev/game/marisa/ws?token=a.b", "socket url");

/* ---- keyboard ---- */
// iPhone 390x844. Keyboard + accessory hide the bottom. iOS 26 may also pan the visual viewport.
assert(visibleBottom({ vvHeight: 508, vvOffsetTop: 0 }) === 508, "visible bottom");
assert(visibleBottom({ vvHeight: 500, vvOffsetTop: 40 }) === 540, "visible bottom after a pan");
assert(hiddenBelow({ baseline: 844, vvHeight: 508, vvOffsetTop: 0 }) === 336, "hidden strip");
assert(hiddenBelow({ baseline: 844, vvHeight: 508, vvOffsetTop: 120 }) === 216, "hidden strip after a pan");
assert(!keyboardIsOpen(0, { baseline: 844 }) && keyboardIsOpen(336, { baseline: 844 }) && !keyboardIsOpen(40, { baseline: 844 }), "open threshold");
{
  const classes = new Set();
  const handlers = {};
  const props = {};
  const bar = { offsetHeight: 64, style: {}, contains: () => false };
  const vv = { height: 844, offsetTop: 0, addEventListener: (n, fn) => (handlers[n] = fn), removeEventListener: () => {} };
  const win = { innerHeight: 508, innerWidth: 390, visualViewport: vv, addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: (fn) => (fn(), 1), setTimeout: (fn) => fn() };
  const root = {
    clientHeight: 844,
    style: { setProperty: (k, v) => (props[k] = v), removeProperty: (k) => delete props[k] },
    appendChild: () => {},
  };
  const doc = {
    documentElement: root,
    activeElement: null,
    body: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), remove: (c) => classes.delete(c) } },
    addEventListener: (n, fn) => (handlers["doc-" + n] = fn),
    createElement: () => ({ style: {}, offsetHeight: 844, remove() {} }),
  };
  let opened = 0;
  const detach = attachComposeToViewport(bar, { win, doc, onOpen: () => opened++ });
  assert(!classes.has("kb-open"), "no focus: keyboard treated as closed");
  assert(props["--vv-bottom"] === "844px", "closed visual bottom is the full height");

  // iOS 26: innerHeight already equals the visual viewport, so only the stable baseline shows the keyboard.
  doc.activeElement = { tagName: "TEXTAREA" };
  vv.height = 508;
  handlers.resize();
  assert(classes.has("kb-open") && opened === 1, "focused field + shrunk visual viewport marks the keyboard open");
  assert(props["--vv-bottom"] === "508px", "shell bottom follows the visual viewport");
  assert(bar.style.top === "" && bar.style.bottom === "", "compose bar is not pinned with inline top");

  // v40: a pan moves the visual viewport down by 40 but its height is unchanged, so the
  // keyboard top stays at 508 in layout coordinates... only if the pan also shrinks the
  // visual viewport. Simulate a pan that keeps the keyboard edge: offsetTop 40, height 468.
  vv.offsetTop = 40;
  vv.height = 468;
  handlers.scroll();
  assert(props["--vv-bottom"] === "508px", "a visual-viewport pan does not move the keyboard edge");
  assert(classes.has("kb-open"), "keyboard stays open during a pan");
  vv.offsetTop = 0;
  vv.height = 508;

  doc.activeElement = null;
  vv.height = 844;
  vv.offsetTop = 0;
  handlers["doc-focusout"]?.();
  handlers.resize();
  assert(!classes.has("kb-open"), "blurring closes the keyboard state");
  detach();
}
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert(/\.chat-compose textarea \{[^}]*font-size: 16px/.test(css), "chat input is 16px so iOS does not zoom");
assert(css.includes("body.kb-open .chat-compose"), "no safe-area padding while the keyboard is open");

/* ---- SW ---- */
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
for (const f of ["duel.js", "duel-api.js", "duel-ui.js", "chat-keyboard.js"]) assert(sw.includes(`"./js/${f}"`), `${f} precached`);

console.log("duel tests ok");
