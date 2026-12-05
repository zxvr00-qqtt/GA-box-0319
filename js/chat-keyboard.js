/**
 * Keeps the chat input glued to the top of the on-screen keyboard.
 *
 * iOS Safari (browser and Home Screen app) does not shrink the layout viewport when the
 * keyboard opens; only the visual viewport shrinks and pans. A `position: fixed; bottom: 0`
 * bar then ends up wherever Safari's scroll puts the layout viewport, which left a gap
 * above the keyboard's ▲▼✓ bar. Instead we pin the bar to the bottom edge of the visual
 * viewport and drop the home-indicator padding while the keyboard covers it.
 */

/** Pixels of the layout viewport hidden below the visual viewport (the keyboard, mostly). */
export function keyboardInset({ layoutHeight, vvHeight, vvOffsetTop }) {
  return Math.max(0, Math.round(layoutHeight - vvHeight - vvOffsetTop));
}

/** The keyboard counts as open when it hides a real chunk of the screen. */
export function keyboardIsOpen(inset, { layoutHeight = 0 } = {}) {
  return inset > Math.max(60, layoutHeight * 0.12);
}

/** Top of the bar in layout-viewport pixels so its bottom edge meets the visual viewport's. */
export function composeTop({ vvHeight, vvOffsetTop, barHeight }) {
  return Math.round(vvOffsetTop + vvHeight - barHeight);
}

export function attachComposeToViewport(bar, { win = globalThis.window, doc = globalThis.document, onOpen } = {}) {
  if (!bar || !win) return () => {};
  const vvOf = () => win.__GAME_HUB_TEST_VV || win.visualViewport || null;
  let frame = 0;
  let wasOpen = false;

  const update = () => {
    frame = 0;
    const vv = vvOf();
    if (!vv) return;
    const layoutHeight = win.innerHeight;
    const inset = keyboardInset({ layoutHeight, vvHeight: vv.height, vvOffsetTop: vv.offsetTop || 0 });
    const open = keyboardIsOpen(inset, { layoutHeight });
    doc.body.classList.toggle("kb-open", open);
    if (open) {
      const top = composeTop({ vvHeight: vv.height, vvOffsetTop: vv.offsetTop || 0, barHeight: bar.offsetHeight });
      bar.style.top = `${top}px`;
      bar.style.bottom = "auto";
    } else {
      bar.style.top = "";
      bar.style.bottom = "";
    }
    if (open && !wasOpen) onOpen?.();
    wasOpen = open;
  };
  const schedule = () => {
    if (frame) return;
    frame = -1;
    (win.requestAnimationFrame || ((fn) => win.setTimeout(fn, 16)))(update);
  };
  const vv = win.visualViewport;
  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  win.addEventListener("resize", schedule);
  bar.addEventListener("focusin", schedule);
  bar.addEventListener("focusout", () => win.setTimeout(schedule, 60));
  update();
  return () => {
    vv?.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
    win.removeEventListener("resize", schedule);
    doc.body.classList.remove("kb-open");
    bar.style.top = "";
    bar.style.bottom = "";
  };
}
