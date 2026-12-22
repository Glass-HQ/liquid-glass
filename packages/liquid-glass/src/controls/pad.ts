/** A slider in two directions. Its handle lifts while held, over whatever the app draws there. */

import type { Engine } from "../scene/engine";
import { onDrag } from "../motion/drag";
import type { Point } from "../motion/flex";
import { Lens } from "../motion/lens";
import { clamp, Spring } from "../motion/spring";

const handle = { rest: [28, 28], lifted: [48, 48] } as const;
/** A finger this close to the handle's centre has it. */
const reach = 24;

export interface PadParts {
  readonly control: HTMLElement;
  readonly pill: HTMLElement;
}

export class PadMotion {
  readonly #engine: Engine;
  readonly #parts: PadParts;
  readonly #lens: Lens;
  readonly #x: Spring;
  readonly #y: Spring;
  readonly #stop: () => void;

  /** Places go from 0 to 1, from the top left. */
  constructor(
    engine: Engine,
    parts: PadParts,
    at: Point,
    on: { change(at: Point): void; commit(): void },
  ) {
    this.#engine = engine;
    this.#parts = parts;
    this.#x = new Spring(at.x, [0.4, 1]);
    this.#y = new Spring(at.y, [0.4, 1]);
    this.#lens = new Lens(engine, { material: "thumb", control: parts.control, pill: parts.pill });
    /** From the finger to the handle's centre. */
    let off: Point = { x: 0, y: 0 };
    const follow = ({ x, y }: Point) => {
      const { offsetWidth: width, offsetHeight: height } = parts.control;
      on.change({ x: clamp((x + off.x) / width), y: clamp((y + off.y) / height) });
    };
    this.#stop = onDrag(parts.control, {
      down: (finger) => {
        if (parts.control.matches("[data-disabled]")) return false;
        const x = this.#x.value * parts.control.offsetWidth - finger.x;
        const y = this.#y.value * parts.control.offsetHeight - finger.y;
        const near = Math.hypot(x, y) <= reach;
        off = near ? { x, y } : { x: 0, y: 0 };
        this.#lens.lift();
        if (!near) follow(finger);
        this.layout();
      },
      move: follow,
      up: () => {
        this.#lens.lower();
        on.commit();
        this.layout();
      },
    });
    this.#step(0);
  }

  /** Goes where the app says it is, which may not be where the finger is. */
  set({ x, y }: Point): void {
    if (x === this.#x.target && y === this.#y.target) return;
    this.#x.to(x);
    this.#y.to(y);
    this.layout();
  }

  /** Measures again, after its size changed. */
  layout(): void {
    this.#engine.animate(this.#step);
  }

  readonly #step = (dt: number): boolean => {
    const { offsetWidth: width, offsetHeight: height } = this.#parts.control;
    const moving = [this.#x.step(dt, 1e-4), this.#y.step(dt, 1e-4)].includes(true);
    const centre = { x: this.#x.value * width, y: this.#y.value * height };
    this.#lens.place(centre, handle.rest, handle.lifted);
    return this.#lens.step(dt) || moving;
  };

  remove(): void {
    this.#stop();
    this.#lens.remove();
  }
}
