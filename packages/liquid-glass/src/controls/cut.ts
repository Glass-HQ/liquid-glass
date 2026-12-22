/** Cuts a moving menu's list to the shape of the glass behind it. */

import type { Point } from "../motion/flex";
import type { Box } from "../optics/area";

export interface Shape {
  readonly box: Box;
  readonly radius: number;
}

export class Cut {
  readonly #list: HTMLElement;
  #last: Shape | undefined;

  constructor(list: HTMLElement) {
    this.#list = list;
  }

  /**
   * `at` is where the list's corner is and `scale` how large it is drawn, `shape` is in the same
   * pixels. A busy display shows the glass a frame after the list, so while it `grows` the list
   * keeps to the shape of the frame before.
   */
  to(shape: Shape, at: Point, scale: number, grows: boolean): void {
    const { box, radius } = (grows && this.#last) || shape;
    this.#last = shape;
    const { offsetWidth, offsetHeight, style } = this.#list;
    const left = (box.x - at.x) / scale;
    const top = (box.y - at.y) / scale;
    const right = offsetWidth - left - box.width / scale;
    const bottom = offsetHeight - top - box.height / scale;
    style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius / scale}px)`;
  }
}
