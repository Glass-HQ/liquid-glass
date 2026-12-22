/** Glass that gives under a finger: buttons, bars, anything `interactive`. */

import type { Engine } from "../scene/engine";
import type { Glow } from "../scene/surface";
import { byMouse, onDrag } from "../motion/drag";
import { Flex } from "../motion/flex";

/** Bends an element on top of where its own styles put it. */
export class Bender {
  readonly #element: HTMLElement;
  /** The element's own `translate`, while it is bent. */
  #own: readonly [string, string] | undefined;

  constructor(element: HTMLElement) {
    this.#element = element;
  }

  apply({ scaleX, scaleY, x, y }: Flex): void {
    const { style } = this.#element;
    if (scaleX.value === 1 && scaleY.value === 1 && x.value === 0 && y.value === 0) {
      if (this.#own) style.scale = style.translate = "";
      this.#own = undefined;
      return;
    }
    if (!this.#own) {
      const [left = "0px", top = "0px"] = getComputedStyle(this.#element)
        .translate.replace("none", "0px")
        .split(" ");
      this.#own = [left, top];
    }
    const [left, top] = this.#own;
    style.scale = `${scaleX.value} ${scaleY.value}`;
    style.translate = `calc(${left} + ${x.value * scaleX.value}px) calc(${top} + ${y.value * scaleY.value}px)`;
  }
}

/** Lights the glass an element is on. */
export type Light = (glow: Glow | undefined) => void;

/** Makes an element give under a finger. */
export function pressable(engine: Engine, host: HTMLElement, light: Light): () => void {
  const flex = new Flex();
  const bender = new Bender(host);
  let undrive: (() => void) | undefined;
  const step = (dt: number) => {
    const moving = flex.step(dt);
    bender.apply(flex);
    light(flex.light);
    if (!moving && !flex.held) {
      undrive?.();
      undrive = undefined;
    }
    return moving;
  };
  const stop = onDrag(host, {
    down(at, event) {
      if (host.matches(":disabled, [aria-disabled=true]")) return false;
      undrive ??= engine.drive(host);
      host.setAttribute("data-lg-pressed", "");
      flex.press(at, host.offsetWidth, host.offsetHeight, byMouse(event));
      engine.animate(step);
    },
    move(at) {
      flex.move(at);
      engine.animate(step);
    },
    up() {
      host.removeAttribute("data-lg-pressed");
      flex.release();
      engine.animate(step);
    },
  });
  return () => {
    stop();
    undrive?.();
  };
}
