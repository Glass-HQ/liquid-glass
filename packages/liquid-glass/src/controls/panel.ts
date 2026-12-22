/** Panels without a button to grow from: a context menu at the pointer, a submenu on its row. */

import type { Engine } from "../scene/engine";
import type { Look, Surface } from "../scene/surface";
import { shapeOf } from "../scene/surface";
import type { Box } from "../optics/area";
import { at, outset } from "../optics/recipe";
import { clamp, mix, Spring } from "../motion/spring";
import type { Timing } from "../motion/spring";
import type { Point } from "../motion/flex";
import { Cut } from "./cut";
import type { Shape } from "./cut";

interface Shown extends Shape {
  readonly opacity: number;
}

abstract class Panel {
  protected readonly engine: Engine;
  protected readonly surface: Surface;
  protected readonly list: HTMLElement;
  readonly #cut: Cut;
  /** Where it belongs, and its size. */
  protected box: Box;
  #leaving = false;
  #done: (() => void) | undefined;

  constructor(engine: Engine, surface: Surface, list: HTMLElement, box: Box) {
    this.engine = engine;
    this.surface = surface;
    this.list = list;
    this.#cut = new Cut(list);
    this.box = box;
    surface.look = this.#look;
  }

  readonly #look = (): Look => {
    const { width, height } = this.box;
    const { box, radius, opacity } = this.shown();
    const recipe = this.surface.recipe(Math.min(width, height), devicePixelRatio).slice();
    recipe[at.opacity] = clamp(opacity);
    const margin = outset(recipe) + 16;
    return {
      recipe,
      shapes: Float32Array.from(shapeOf(box, radius)),
      box: { x: -margin, y: -margin, width: width + 2 * margin, height: height + 2 * margin },
    };
  };

  /** The shape now, in the panel's own pixels. */
  protected abstract shown(): Shown;
  protected abstract move(dt: number): boolean;
  protected abstract place(): void;
  protected abstract enter(): void;
  protected abstract leave(): void;

  /** Keeps the list, drawn at `at`, inside the glass. */
  protected cut(at: Point, scale: number): void {
    this.#cut.to(this.shown(), at, scale, !this.#leaving);
  }

  protected readonly step = (dt: number): boolean => {
    // A menu opened again elsewhere, while this one was closing, has taken over its glass.
    if (this.surface.look !== this.#look) return false;
    const moving = this.move(dt);
    if (moving) this.place();
    else if (this.#leaving) this.#done?.();
    else this.list.style.cssText = "";
    return moving;
  };

  /** Follows a menu that changed size while open. */
  resize(box: Box): void {
    this.box = box;
    this.engine.invalidate();
  }

  open(): void {
    this.#leaving = false;
    this.enter();
    this.engine.animate(this.step);
  }

  close(done: () => void): void {
    this.#done = done;
    this.#leaving = true;
    this.leave();
    this.engine.animate(this.step);
  }
}

/** Grows out of a point, as a context menu does. */
export class Growing extends Panel {
  readonly #open = new Spring(0, [0.32, 0.8]);
  readonly #from: Point;
  readonly #radius: number;

  constructor(
    engine: Engine,
    surface: Surface,
    list: HTMLElement,
    box: Box,
    from: Point,
    radius: number,
  ) {
    super(engine, surface, list, box);
    this.#from = { x: from.x - box.x, y: from.y - box.y };
    this.#radius = radius;
  }

  protected shown(): Shown {
    const amount = this.#open.value;
    const scale = mix(0.2, 1, amount);
    const { width, height } = this.box;
    const tall = mix(Math.min(height, 110), height, amount);
    const above = this.#from.y > height / 2;
    return {
      box: {
        x: this.#from.x * (1 - scale),
        y: above
          ? this.#from.y - tall * scale * (this.#from.y / height)
          : this.#from.y * (1 - scale),
        width: width * scale,
        height: tall * scale,
      },
      radius: this.#radius * scale,
      opacity: amount,
    };
  }

  protected move(dt: number): boolean {
    return this.#open.step(dt);
  }

  protected place(): void {
    const { box, opacity } = this.shown();
    const scale = box.width / this.box.width;
    const { style } = this.list;
    style.transformOrigin = "0 0";
    style.transform = `translate(${box.x}px, ${box.y}px) scale(${scale})`;
    this.cut(box, scale);
    style.opacity = String(clamp(opacity));
  }

  protected enter(): void {
    this.#open.to(1);
  }

  protected leave(): void {
    this.#open.to(0, [0.35, 0.85]);
  }
}

const pushes: Timing = [0.4, 0.85];
const pops: Timing = [0.4, 1];

/** Unfolds from a row over the menu that row is in, which steps back a little. */
export class Unfolding extends Panel {
  /** How far it is unfolded. */
  readonly #open = new Spring(0, pushes);
  readonly #seen = new Spring(0, pushes);
  readonly #row: Box;
  readonly #radius: number;
  readonly #title: HTMLElement;
  readonly #parent: HTMLElement;
  readonly #parentList: HTMLElement;
  /** Where the menu hangs from, 0 left to 1 right. */
  readonly #side: number;
  #vanishing = false;

  constructor(
    engine: Engine,
    surface: Surface,
    list: HTMLElement,
    box: Box,
    row: Box,
    title: HTMLElement,
    parent: { readonly host: HTMLElement; readonly list: HTMLElement; readonly side: number },
    radius: number,
  ) {
    super(engine, surface, list, box);
    this.#row = { ...row, x: row.x - box.x, y: row.y - box.y };
    this.#radius = radius;
    this.#title = title;
    this.#parent = parent.host;
    this.#parentList = parent.list;
    this.#side = parent.side;
  }

  protected shown(): Shown {
    const amount = this.#open.value;
    const { width, height } = this.box;
    const row = this.#row;
    const box = {
      x: mix(row.x, 0, amount),
      y: mix(row.y, 0, amount),
      width: Math.max(1, mix(row.width, width, amount)),
      height: Math.max(1, mix(row.height, height, amount)),
    };
    return {
      box,
      radius: Math.min(this.#radius, box.width / 2, box.height / 2),
      opacity: this.#seen.value,
    };
  }

  protected move(dt: number): boolean {
    return [this.#open.step(dt), this.#seen.step(dt)].includes(true);
  }

  protected place(): void {
    const { style } = this.list;
    if (this.#vanishing) {
      style.opacity = String(clamp(this.#seen.value * 2));
      return;
    }
    // Its title starts out exactly over the row, and is all there is to see at first.
    const { y } = this.shown().box;
    const at = { x: 0, y: y - this.#title.offsetTop * (1 - clamp(this.#open.value)) };
    style.transform = `translateY(${at.y}px)`;
    style.setProperty("--lg-unfolded", String(clamp(this.#open.value)));
    this.cut(at, 1);
    const back = clamp(this.#open.value, 0, 1.2);
    const { offsetWidth, offsetHeight, style: parent } = this.#parent;
    const shrunk = 0.03 * back;
    // About the top, on the side it hangs from; `scale` is taken by its give under a finger.
    parent.transform =
      back > 0
        ? `translate(${(this.#side - 0.5) * shrunk * offsetWidth}px, ${(-shrunk * offsetHeight) / 2}px) scale(${1 - shrunk})`
        : "";
    this.#parentList.style.opacity = back > 0 ? String(1 - 0.5 * clamp(back)) : "";
  }

  protected enter(): void {
    this.#vanishing = false;
    this.#open.to(1, pushes);
    this.#seen.to(1, pushes);
  }

  protected leave(): void {
    if (!this.#vanishing) this.#open.to(0, pops);
    this.#seen.to(0, pops);
  }

  /** Fades where it is, as the menu under it closes too. */
  vanish(done: () => void): void {
    this.#vanishing = true;
    this.#parent.style.transform = "";
    this.close(done);
  }
}
