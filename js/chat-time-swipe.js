/**
 * v43: iMessage-style timestamps. The per-message time is no longer drawn under the
 * bubble; pressing on the message list and dragging left slides every bubble left and
 * brings each message's HH:MM in from the right edge. Letting go springs it back.
 *
 * Only a clearly horizontal, leftward drag is taken over. A vertical drag is left to
 * the browser (touch-action: pan-y), so the list still scrolls normally.
 */

export const REVEAL_MAX = 66; // px the bubbles can slide left at most
export const AXIS_THRESHOLD = 10; // px of movement before deciding horizontal vs vertical

/** Decide the gesture axis once the finger moved past the threshold. */
export function lockAxis(dx, dy, threshold = AXIS_THRESHOLD) {
  if (Math.hypot(dx, dy) < threshold) return null;
  // Leftward and clearly more horizontal than vertical.
  if (dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.3) return "x";
  return "y";
}

/** Finger travel to the left (negative dx) -> slide amount in px, 0..REVEAL_MAX, with resistance. */
export function revealShift(dx, max = REVEAL_MAX) {
  const pull = Math.max(0, -dx);
  const knee = max * 0.75; // follows the finger almost 1:1 up to here
  if (pull <= knee) return pull * 0.97;
  // Then resistance grows and the slide approaches `max`.
  const room = max - knee * 0.97;
  return knee * 0.97 + room * (1 - Math.exp(-(pull - knee) / room));
}

/**
 * Attach the drag-to-reveal behaviour to the scrolling message list.
 * Returns a detach function.
 */
export function attachTimeReveal(scroller, { max = REVEAL_MAX, threshold = AXIS_THRESHOLD } = {}) {
  if (!scroller) return () => {};
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let axis = null;
  let baseDx = 0;
  let shift = 0;
  let dragged = false;

  const setShift = (value, animate) => {
    shift = value;
    scroller.classList.toggle("is-revealing", value > 0.5);
    scroller.classList.toggle("is-snap-back", Boolean(animate));
    scroller.style.setProperty("--time-shift", `${value.toFixed(1)}px`);
  };

  const reset = (animate) => {
    pointerId = null;
    axis = null;
    setShift(0, animate);
  };

  const onDown = (event) => {
    if (pointerId !== null) return; // second finger: ignore (pinch etc.)
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.target.closest?.("video, input, textarea")) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    axis = null;
    baseDx = 0;
    dragged = false;
    if (shift > 0) setShift(0, false);
  };

  const onMove = (event) => {
    if (event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!axis) {
      axis = lockAxis(dx, dy, threshold);
      if (axis === "x") {
        baseDx = dx; // ignore the travel used to decide, so the slide starts from 0
        dragged = true;
        try {
          scroller.setPointerCapture?.(event.pointerId);
        } catch {
          // ignore
        }
      }
    }
    if (axis !== "x") return;
    if (event.cancelable) event.preventDefault();
    setShift(revealShift(dx - baseDx, max), false);
  };

  const onUp = (event) => {
    if (event.pointerId !== pointerId) return;
    const wasReveal = axis === "x";
    try {
      if (scroller.hasPointerCapture?.(event.pointerId)) scroller.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    reset(wasReveal);
  };

  // The browser took the gesture for vertical scrolling (pointercancel): snap back if needed.
  const onCancel = (event) => {
    if (event.pointerId !== pointerId) return;
    reset(shift > 0);
  };

  // A drag must not also count as a tap (open photo, play voice, open a map link).
  const onClick = (event) => {
    if (!dragged) return;
    dragged = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const onDragStart = (event) => {
    if (axis === "x") event.preventDefault();
  };

  scroller.addEventListener("pointerdown", onDown);
  scroller.addEventListener("pointermove", onMove, { passive: false });
  scroller.addEventListener("pointerup", onUp);
  scroller.addEventListener("pointercancel", onCancel);
  scroller.addEventListener("click", onClick, true);
  scroller.addEventListener("dragstart", onDragStart);

  return () => {
    scroller.removeEventListener("pointerdown", onDown);
    scroller.removeEventListener("pointermove", onMove);
    scroller.removeEventListener("pointerup", onUp);
    scroller.removeEventListener("pointercancel", onCancel);
    scroller.removeEventListener("click", onClick, true);
    scroller.removeEventListener("dragstart", onDragStart);
    scroller.classList.remove("is-revealing", "is-snap-back");
    scroller.style.removeProperty("--time-shift");
  };
}
