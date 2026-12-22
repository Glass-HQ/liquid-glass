/** Cuts a moving menu's list to the shape of the glass behind it. */

import type { Point } from "../motion/flex";
import type { Box } from "../optics/area";

export interface Shape {
  readonly box: Box;
  readonly radius: number;
}

/** What is left of a shape whose outline is blurred by `soft`. As in `glass.frag`. */
export function softened({ box, radius }: Shape, soft: number): Shape {
  const half = Math.min(box.width, box.height) / 2;
  const round = Math.min(1, radius / (half || 1)) * soft;
  const by = half - Math.sqrt(Math.max(0, half * half - 1.57 * round * round));
  return {
    box: {
      x: box.x + by,
      y: box.y + by,
      width: box.width - 2 * by,
      height: box.height - 2 * by,
    },
    radius: Math.max(0, radius - by),
  };
}

/**
 * `at` is where the list's corner is and `scale` how large it is drawn, `shape` is in the same
 * pixels.
 */
export function cut(list: HTMLElement, { box, radius }: Shape, at: Point, scale: number): void {
  const { offsetWidth, offsetHeight, style } = list;
  const left = (box.x - at.x) / scale;
  const top = (box.y - at.y) / scale;
  const right = offsetWidth - left - box.width / scale;
  const bottom = offsetHeight - top - box.height / scale;
  style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius / scale}px)`;
}
