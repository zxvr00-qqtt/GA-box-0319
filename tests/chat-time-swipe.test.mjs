import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lockAxis, revealShift, REVEAL_MAX } from "../js/chat-time-swipe.js";

// Direction lock: undecided under the threshold, leftward-horizontal -> x, otherwise y.
assert.equal(lockAxis(-6, 2), null, "small movement stays undecided");
assert.equal(lockAxis(-14, 3), "x", "leftward horizontal drag is taken over");
assert.equal(lockAxis(-12, 11), "y", "diagonal drag is left to scrolling");
assert.equal(lockAxis(20, 2), "y", "rightward drag is never a reveal");
assert.equal(lockAxis(2, -30), "y", "vertical drag scrolls");

// Resistance: ~1:1 at first, capped at REVEAL_MAX, never moves right.
assert.equal(revealShift(0), 0);
assert.equal(revealShift(40), 0, "rightward pull does nothing");
assert.ok(Math.abs(revealShift(-30) - 29.1) < 0.2, "small drag follows the finger");
assert.ok(revealShift(-66) > 55 && revealShift(-66) < 62, "66px pull shows most of the reveal");
assert.ok(revealShift(-400) <= REVEAL_MAX && revealShift(-400) > REVEAL_MAX - 0.5, "capped at the max");
let prev = 0;
for (let d = 1; d <= 300; d += 1) {
  const v = revealShift(-d);
  assert.ok(v >= prev, "monotonic");
  prev = v;
}

// Markup: no time / 已讀 under bubbles; hidden reveal time + read dot exist.
const ui = readFileSync(new URL("../js/chat-ui.js", import.meta.url), "utf8");
assert.ok(!ui.includes("chat-read\">已讀"), "已讀 text removed");
assert.ok(ui.includes('class="chat-time-reveal"'), "reveal time element");
assert.ok(ui.includes('class="chat-read-dot"'), "read dot element");
assert.ok(ui.includes("attachTimeReveal("), "swipe attached to the conversation");
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert.ok(/body\.is-chat \.chat-view \{[^}]*touch-action: pan-y/.test(css), "vertical scroll stays native");
console.log("chat-time-swipe tests ok");
