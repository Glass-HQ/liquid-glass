/**
 * The lens: a control's pill or thumb that lifts off its track while held. At rest it is an
 * ordinary element. Lifting, it turns into clear glass that bends the control under it.
 */

import type { Engine } from "../scene/engine";
import type { Look, Surface } from "../scene/surface";
import { shapeOf } from "../scene/surface";
import { lowered, mixRecipes, recipeFor } from "../optics/recipe";
import type { Lifted } from "../optics/recipe";
import { Drift } from "./flex";
import type { Point } from "./flex";
import { clamp, mix, Spring } from "./spring";
import type { Timing } from "./spring";

export interface LensOptions {
  readonly material: Lifted;
  /** The control. The lens may leave it by `margin`. */
  readonly control: HTMLElement;
  /** What is there while the lens isn't. */
  readonly pill: HTMLElement;
  readonly margin?: number;
}

type Size = readonly [width: number, height: number];

/** A thumb springs up and down, a selection glides. */
const thumbs = {
  up: { size: [0.27, 0.625] as Timing, impulse: 0.032 },
  down: { size: [0.5, 0.7] as Timing, impulse: 0.016 },
};
const glides = { size: [0.25, 1] as Timing, impulse: 0 };
const timings = { knob: thumbs, thumb: thumbs, lens: { up: glides, down: glides } };
const fade: Timing = [0.4, 1];
/** Once up, it stays up at least this long. */
const hang = 0.22;

export class Lens {
  readonly surface: Surface;
  /** How far it is lifted, by size (may overshoot) and by look. */
  readonly size = new Spring(0, [0.25, 1]);
  readonly glass = new Spring(0, [0.25, 1]);
  readonly #drift = new Drift();
  readonly #options: LensOptions;
  readonly #engine: Engine;
  readonly #undrive: () => void;
  readonly #host = document.createElement("span");
  #at: Point = { x: 0, y: 0 };
  #rest: Size = [0, 0];
  #lifted: Size = [0, 0];
  #held = false;
  #up = 0;
  #pillSize = "";

  constructor(engine: Engine, options: LensOptions) {
    this.#engine = engine;
    this.#options = options;
    this.#host.setAttribute("data-lg-lens", "");
    options.control.append(this.#host);
    this.surface = engine.add(this.#host, {}, true);
    this.surface.look = (place) => this.#look(place.width, place.height);
    this.#undrive = engine.drive(options.pill);
    engine.roles.set(options.control, { sharp: true });
    // A thumb fades on top of what the lens blurs. A selection may itself be glass on the page.
    if (options.material !== "lens") engine.roles.set(options.pill, { content: this.surface.id });
  }

  /** Whether it is off its track, or on its way. */
  get lifted(): boolean {
    return this.#held || this.glass.value > 0;
  }

  lift(): void {
    this.#held = true;
    this.#up = 0;
    const { size, impulse } = timings[this.#options.material].up;
    this.size.to(1, size, impulse);
    this.glass.to(1, size, impulse);
  }

  lower(): void {
    this.#held = false;
  }

  /** Puts it somewhere: its centre in the control, its size at rest and lifted. */
  place(at: Point, rest: Size, lifted: Size): void {
    this.#at = at;
    this.#rest = rest;
    this.#lifted = lifted;
  }

  step(dt: number): boolean {
    this.#up += dt;
    if (!this.#held && this.size.target === 1 && this.#up >= hang) {
      const { size, impulse } = timings[this.#options.material].down;
      this.size.to(0, size, impulse);
      this.glass.to(0, fade);
    }
    const wasUp = this.glass.value > 0 || this.glass.target > 0;
    // The pill stays whole until its lens is on screen.
    const seen = this.glass.value === 0 || this.surface.shown ? dt : 0;
    let moving = [this.size.step(dt), this.glass.step(seen, 0.002)].includes(true);
    if (wasUp) {
      if (this.#drift.step(dt)) moving = true;
      const [width, height] = this.size.target === 1 ? this.#lifted : this.#rest;
      const drawn = { x: this.#at.x + this.#drift.x.value, y: this.#at.y + this.#drift.y.value };
      this.#drift.follow(drawn, width, height, this.#held, dt);
    }
    // Only once the glass is on screen, and until it leaves: the control looks different under it.
    this.#options.control.toggleAttribute("data-lg-lifted", this.glass.value > 0.5);
    this.#movePill();
    return moving || this.size.target === 1;
  }

  /** Its box now, bent by its own speed. */
  #box() {
    const amount = this.size.value;
    const { scaleX, scaleY, x, y } = this.#drift;
    const width = mix(this.#rest[0], this.#lifted[0], amount) * scaleX.value;
    const height = mix(this.#rest[1], this.#lifted[1], amount) * scaleY.value;
    return {
      x: this.#at.x + x.value * scaleX.value - width / 2,
      y: this.#at.y + y.value * scaleY.value - height / 2,
      width,
      height,
    };
  }

  #movePill(): void {
    const { pill } = this.#options;
    const [width, height] = this.#rest;
    const size = `${width}px ${height}px`;
    if (size !== this.#pillSize) {
      this.#pillSize = size;
      pill.style.width = `${width}px`;
      pill.style.height = `${height}px`;
      this.#engine.invalidate();
    }
    const box = this.#box();
    const [scaleX, scaleY] = [box.width / (width || 1), box.height / (height || 1)];
    pill.style.transform =
      scaleX === 1 && scaleY === 1
        ? `translate(${box.x}px, ${box.y}px)`
        : `translate(${box.x}px, ${box.y}px) scale(${scaleX}, ${scaleY})`;
    pill.style.opacity = String(1 - clamp(this.glass.value));
  }

  #look(controlWidth: number, controlHeight: number): Look | null {
    const amount = clamp(this.glass.value);
    if (amount === 0) return null;
    const { margin = 32, material } = this.#options;
    const box = this.#box();
    const side = Math.min(box.width, box.height);
    const lifted = recipeFor(material, {
      side,
      dark: this.surface.darkness > 0.5,
      pixelRatio: devicePixelRatio,
    });
    return {
      recipe: mixRecipes(lowered[material], lifted, amount),
      box: {
        x: -margin,
        y: -margin,
        width: controlWidth + 2 * margin,
        height: controlHeight + 2 * margin,
      },
      shapes: Float32Array.from(shapeOf(box, "capsule")),
    };
  }

  remove(): void {
    this.#undrive();
    this.#engine.roles.delete(this.#options.control);
    this.#engine.roles.delete(this.#options.pill);
    this.#engine.remove(this.surface);
    this.#host.remove();
  }
}
