// v48: zoom / pan clamping math for the chat photo viewer.
import { readFileSync } from "node:fs";
import { VIEWER_ZOOM, clampScale, clampPan, zoomAround, fitSize } from "../js/chat-viewer-zoom.js";

let failed = 0;
const assert = (cond, msg) => { if (!cond) { failed++; console.error("FAIL:", msg); } };
const near = (a, b) => Math.abs(a - b) < 1e-6;

assert(clampScale(0.2) === 1 && clampScale(9) === 5 && clampScale(2) === 2, "scale stays between 1x and 5x");
assert(clampScale(NaN) === 1, "bad scale falls back to 1x");
assert(VIEWER_ZOOM.doubleTap > 1 && VIEWER_ZOOM.doubleTap <= VIEWER_ZOOM.max, "double-tap zoom is within range");

// fit: a 1000x2000 photo in a 400x800 viewer fits exactly; a wide photo is limited by width
let f = fitSize(1000, 2000, 400, 800);
assert(near(f.w, 400) && near(f.h, 800), "tall photo fills the viewer");
f = fitSize(2000, 1000, 400, 800);
assert(near(f.w, 400) && near(f.h, 200), "wide photo is letterboxed");

// at 1x nothing can be panned
let p = clampPan({ scale: 1, tx: 120, ty: -80, baseW: 400, baseH: 800, viewW: 400, viewH: 800 });
assert(p.tx === 0 && p.ty === 0, "at 1x the image stays centred");

// 2x of a 400x800 image: 800x1600, so it can move 200 horizontally and 400 vertically
p = clampPan({ scale: 2, tx: 999, ty: -999, baseW: 400, baseH: 800, viewW: 400, viewH: 800 });
assert(p.tx === 200 && p.ty === -400, "pan is clamped to the image edges");
p = clampPan({ scale: 2, tx: 50, ty: -30, baseW: 400, baseH: 800, viewW: 400, viewH: 800 });
assert(p.tx === 50 && p.ty === -30, "pan inside the limits is kept");

// letterboxed wide image at 1.5x: 600x300 in 400x800 -> can move 100 horizontally, stays centred vertically
p = clampPan({ scale: 1.5, tx: -500, ty: 300, baseW: 400, baseH: 200, viewW: 400, viewH: 800 });
assert(p.tx === -100 && p.ty === 0, "a letterboxed image stays centred on the short axis");

// zooming keeps the point under the fingers fixed
const z = zoomAround({ scale: 1, tx: 0, ty: 0, nextScale: 2, px: 100, py: -50 });
assert(z.scale === 2 && near(z.tx, -100) && near(z.ty, 50), "zoom around a point keeps that point under the finger");
const back = zoomAround({ ...z, nextScale: 1, px: 100, py: -50 });
assert(back.scale === 1 && near(back.tx, 0) && near(back.ty, 0), "zooming back out returns to the centre");
assert(zoomAround({ scale: 2, tx: 0, ty: 0, nextScale: 20 }).scale === 5, "zoom around respects the max");

const ui = readFileSync(new URL("../js/chat-media-ui.js", import.meta.url), "utf8");
assert(/data-viewer-save/.test(ui) && /儲存/.test(ui) && /navigator\.share\(\{ files/.test(ui), "viewer has 儲存 using the share sheet");
assert(/window\.open\(url, "_blank"/.test(ui), "falls back to opening the image in a new tab");
const css = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
assert(/\.chat-viewer \{[^}]*touch-action: none/.test(css), "only the viewer takes the zoom gestures");
assert(/maximum-scale=1/.test(readFileSync(new URL("../index.html", import.meta.url), "utf8")), "the App-wide zoom lock stays");

if (failed) process.exit(1);
console.log("chat viewer zoom tests passed");
