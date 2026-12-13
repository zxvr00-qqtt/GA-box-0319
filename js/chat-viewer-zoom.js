/**
 * v48: zoom and pan math for the chat photo viewer. Pure functions, so they can be unit tested.
 * The transform is translate(tx, ty) scale(s) with origin at the centre of the viewer.
 * tx/ty are screen pixels from the centre.
 */

export const VIEWER_ZOOM = Object.freeze({ min: 1, max: 5, doubleTap: 2.5 });

export function clampScale(scale, { min = VIEWER_ZOOM.min, max = VIEWER_ZOOM.max } = {}) {
  const s = Number(scale);
  if (!Number.isFinite(s)) return min;
  return Math.min(max, Math.max(min, s));
}

/**
 * Keep the image from being dragged off screen.
 * baseW/baseH: the image size at scale 1 (already fitted inside the viewer).
 * viewW/viewH: the viewer size.
 * If the scaled image is smaller than the viewer on an axis, it stays centred on that axis.
 */
export function clampPan({ scale, tx, ty, baseW, baseH, viewW, viewH }) {
  const s = clampScale(scale);
  const maxX = Math.max(0, (baseW * s - viewW) / 2);
  const maxY = Math.max(0, (baseH * s - viewH) / 2);
  const cx = Math.min(maxX, Math.max(-maxX, Number(tx) || 0));
  const cy = Math.min(maxY, Math.max(-maxY, Number(ty) || 0));
  return { tx: cx === 0 ? 0 : cx, ty: cy === 0 ? 0 : cy };
}

/**
 * Zoom to `nextScale` while keeping the point under (px, py) (viewer coordinates, from the centre) fixed.
 */
export function zoomAround({ scale, tx, ty, nextScale, px = 0, py = 0 }) {
  const s0 = clampScale(scale);
  const s1 = clampScale(nextScale);
  const k = s1 / s0;
  return { scale: s1, tx: px - (px - tx) * k, ty: py - (py - ty) * k };
}

/** Size of an image fitted with object-fit: contain inside the viewer. */
export function fitSize(imgW, imgH, viewW, viewH) {
  const iw = Math.max(1, Number(imgW) || 1);
  const ih = Math.max(1, Number(imgH) || 1);
  const k = Math.min(viewW / iw, viewH / ih);
  return { w: iw * k, h: ih * k };
}
