import type { Box } from './presence';

/** Map a box in the zoomed preview back into the original camera frame. */
export function zoomBox(zoom: number, box: Box = { x: 0, y: 0, w: 1, h: 1 }): Box {
  const z = Number.isFinite(zoom) ? Math.max(1, Math.min(4, zoom)) : 1;
  const inset = (1 - 1 / z) / 2;
  return { x: inset + box.x / z, y: inset + box.y / z, w: box.w / z, h: box.h / z };
}
