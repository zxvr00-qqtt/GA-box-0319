/**
 * Keeps the chat screen inside the visible area above the iPhone keyboard (v39).
 *
 * On iOS 26 standalone PWAs, window.innerHeight follows the visual viewport, so
 * `innerHeight - visualViewport.height` stays ~0 and the old "keyboard open"
 * check never fired. The compose bar then stayed `position: fixed; bottom: 0`
 * with its home-indicator padding (`10px + env(safe-area-inset-bottom)`), which
 * left a dark band between the input and the keyboard's ▲▼✓ bar.
 *
 * We remember the full layout height while nothing is focused, compare it with
 * the visual viewport's bottom (offsetTop + height), and publish:
 *   --vv-top     visual viewport offset, so the chat shell starts at the visible top
 *   --vv-bottom  visual viewport bottom, used as `bottom: calc(100% - var(--vv-bottom))`
 *                so the engine resolves it against the fixed containing block
 * The chat shell is a flex column; the compose bar is the last in-flow child.
 */

export function visibleBottom({ vvHeight, vvOffsetTop }) {
  return Math.max(0, Math.round((Number(vvOffsetTop) || 0) + (Number(vvHeight) || 0)));
}

/** The keyboard counts as open when it hides a real chunk of the screen. */
export function keyboardIsOpen(hidden, { baseline = 0 } = {}) {
  return hidden > Math.max(80, baseline * 0.12);
}

export function hiddenBelow({ baseline, vvHeight, vvOffsetTop }) {
  return Math.max(0, Math.round(baseline - visibleBottom({ vvHeight, vvOffsetTop })));
}

function measureVh(doc) {
  const probe = doc.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;height:100vh;width:0;visibility:hidden;pointer-events:none;";
  doc.documentElement.appendChild(probe);
  const h = probe.offsetHeight;
  probe.remove();
  return h;
}

export function attachComposeToViewport(bar, { win = globalThis.window, doc = globalThis.document, onOpen } = {}) {
  if (!win) return () => {};
  const vvOf = () => win.__GAME_HUB_TEST_VV || win.visualViewport || null;
  let frame = 0;
  let wasOpen = false;
  let baseline = 0;
  let baselineWidth = win.innerWidth || 0;

  const stableHeight = () => {
    const client = doc.documentElement?.clientHeight || 0;
    const inner = win.innerHeight || 0;
    let vh = 0;
    try {
      vh = measureVh(doc);
    } catch {
      vh = 0;
    }
    return Math.max(client, inner, vh);
  };

  const editableFocused = () => {
    const el = doc.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return tag === "TEXTAREA" || tag === "INPUT" || el.isContentEditable;
  };

  const root = doc.documentElement;

  const update = () => {
    frame = 0;
    const vv = vvOf();
    const width = win.innerWidth || 0;
    if (width && baselineWidth && width !== baselineWidth) {
      baseline = 0;
      baselineWidth = width;
    }
    const focused = editableFocused() || Boolean(bar && bar.contains?.(doc.activeElement));
    const stable = stableHeight();
    if (!focused) baseline = Math.max(baseline, stable);
    else if (!baseline) baseline = Math.max(stable, vv ? visibleBottom({ vvHeight: vv.height, vvOffsetTop: vv.offsetTop }) : 0);

    const vvHeight = vv ? vv.height : stable;
    const vvOffsetTop = vv ? vv.offsetTop || 0 : 0;
    const bottom = visibleBottom({ vvHeight, vvOffsetTop });
    const hidden = hiddenBelow({ baseline: baseline || stable, vvHeight, vvOffsetTop });
    const open = focused && keyboardIsOpen(hidden, { baseline: baseline || stable });

    root.style.setProperty("--vv-top", `${Math.round(vvOffsetTop)}px`);
    root.style.setProperty("--vv-height", `${Math.round(vvHeight)}px`);
    root.style.setProperty("--vv-bottom", `${bottom}px`);
    doc.body.classList.toggle("kb-open", open);

    // The compose bar is in normal flow at the bottom of the chat shell.
    // Clear the old inline pin so it cannot be lifted twice.
    if (bar) {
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
  win.addEventListener("orientationchange", schedule);
  doc.addEventListener("focusin", schedule);
  const onFocusOut = () => win.setTimeout(schedule, 80);
  doc.addEventListener("focusout", onFocusOut);
  update();

  return () => {
    vv?.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
    win.removeEventListener("resize", schedule);
    win.removeEventListener("orientationchange", schedule);
    doc.removeEventListener?.("focusin", schedule);
    doc.removeEventListener?.("focusout", onFocusOut);
    doc.body.classList.remove("kb-open");
    root.style.removeProperty("--vv-top");
    root.style.removeProperty("--vv-height");
    root.style.removeProperty("--vv-bottom");
    if (bar) {
      bar.style.top = "";
      bar.style.bottom = "";
    }
  };
}
