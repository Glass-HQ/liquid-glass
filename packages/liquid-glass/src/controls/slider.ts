/** The slider. Its thumb lifts while dragged, and the track gives when pulled past its ends. */

import type { Engine } from "../scene/engine";
import { onDrag, pullOf, readsLeft } from "../motion/drag";
import { Lens } from "../motion/lens";
import { band, clamp, mix, Spring } from "../motion/spring";

const thumb = { rest: [37, 24], lifted: [57.35, 37.2] } as const;
/** A finger this close to the thumb has it. */
const reach = 24;
/** Seconds of speed a flick carries on for. */
const coast = 0.099;

export interface SliderParts {
  readonly control: HTMLElement;
  readonly track: HTMLElement;
  readonly fill: HTMLElement;
  readonly pill: HTMLElement;
}

export interface SliderOptions {
  /** From 0 to 1. */
  readonly value: number;
  /** How far apart the values it may take are, from 0 to 1; 0 when it may take any. */
  readonly step: number;
  /** Pressing the track jumps there. */
  readonly jumps: boolean;
  onChange(value: number): void;
  onCommit(value: number): void;
}

/** The nearest value it may take. */
export const nearest = (value: number, step: number): number =>
  step > 0 ? Math.min(1, Math.round(clamp(value) / step) * step) : clamp(value);

/** Between two steps the thumb holds on to the one, then goes over to the other. */
function held(value: number, step: number): number {
  if (step <= 0 || value <= 0 || value >= 1) return value;
  const from = Math.floor(value / step);
  const over = 1 / (1 + Math.exp(-16 * (value / step - from - 0.5)));
  return mix(from * step, Math.min(1, (from + 1) * step), over);
}

export class SliderMotion {
  readonly #engine: Engine;
  readonly #parts: SliderParts;
  options: SliderOptions;
  readonly #lens: Lens;
  readonly #at: Spring;
  readonly #stop: () => void;
  #width = 0;
  #height = 0;
  #mirrored = false;
  #held = false;
  #goal: number;
  #pull = 1;

  constructor(engine: Engine, parts: SliderParts, options: SliderOptions) {
    this.#engine = engine;
    this.#parts = parts;
    this.options = options;
    this.#goal = options.value;
    this.#at = new Spring(options.value, [0.4, 1]);
    this.#lens = new Lens(engine, { material: "thumb", control: parts.control, pill: parts.pill });
    let last = 0;
    let before = 0;
    this.#stop = onDrag(parts.control, {
      down: (at, event) => {
        const x = this.#mirror(at.x);
        if (parts.control.matches("[data-disabled]")) return false;
        const near =
          Math.abs(x - this.#centre(this.#at.value)) <= Math.max(reach, this.#thumb[0] / 2);
        if (!near && !this.options.jumps) return false;
        this.#held = true;
        this.#pull = pullOf(event);
        last = x;
        before = this.#goal;
        this.#goal = near ? this.#at.value : this.#valueAt(x);
        this.#at.to(this.#stuck, near ? [0.4, 1] : [0.4, 0.8]);
        if (!near) this.#emit();
        this.#lens.lift();
        this.#run();
      },
      move: (at) => {
        const x = this.#mirror(at.x);
        this.#goal += (x - last) / this.#width;
        last = x;
        this.#at.to(this.#stuck, [0.4, 1]);
        this.#emit();
        this.#run();
      },
      up: (_at, cancelled) => {
        this.#held = false;
        const flicked = this.#at.value + coast * this.#at.velocity;
        const goes = Math.abs(flicked - this.#at.value) >= 10 / this.#width;
        // The page scrolls after all.
        const value = cancelled ? before : nearest(goes ? flicked : this.#goal, this.options.step);
        this.#goal = value;
        this.#at.to(value, [0.4, 1]);
        this.#lens.lower();
        this.options.onChange(value);
        this.options.onCommit(value);
        this.#run();
      },
    });
    this.layout();
    this.#step(0);
  }

  /** Where the thumb goes for a finger that is at the goal. */
  get #stuck(): number {
    return held(this.#goal, this.options.step);
  }

  #emit(): void {
    this.options.onChange(nearest(this.#goal, this.options.step));
  }

  /** Follows a change from outside. */
  set(value: number): void {
    if (this.#held || value === this.#goal) return;
    this.#goal = value;
    this.#at.to(value, [0.4, 0.8]);
    this.#run();
  }

  /** Measures again, after its size changed. */
  layout(): void {
    const { control } = this.#parts;
    this.#width = control.offsetWidth;
    this.#height = control.offsetHeight;
    this.#mirrored = readsLeft(control);
    this.#run();
  }

  /** Between the element's left and where the slider starts. */
  #mirror(x: number): number {
    return this.#mirrored ? this.#width - x : x;
  }

  /** iOS's slider is 34 high; the rest follows from that. */
  get #scale(): number {
    return this.#height / 34 || 1;
  }

  get #thumb(): readonly [number, number] {
    return [thumb.rest[0] * this.#scale, thumb.rest[1] * this.#scale];
  }

  #centre(value: number): number {
    const [width] = this.#thumb;
    return (this.#width - width) * clamp(value) + width / 2;
  }

  #valueAt(x: number): number {
    const [width] = this.#thumb;
    return clamp((x - width / 2) / (this.#width - width));
  }

  readonly #step = (dt: number): boolean => {
    const moving = this.#at.step(dt, 1e-4);
    const { value } = this.#at;
    const inside = clamp(value);
    const over = band((value - inside) * this.#width, this.#pull);
    const pulled = Math.abs(over);
    const [thumbWidth] = this.#thumb;
    const k = this.#scale;
    const width = this.#width + 0.73 * pulled;
    const height = mix(6, 2, clamp(pulled / 12)) * k;
    const left = (this.#width - width) / 2 + 0.77 * over;
    const start = left + (width - thumbWidth) * inside;
    const { track, fill } = this.#parts;
    track.style.insetInlineStart = `${left}px`;
    track.style.width = `${width}px`;
    track.style.height = `${height}px`;
    // Under the thumb, the fill reaches either end just as the thumb does.
    const under = inside <= 0.02 ? inside / 0.02 : inside >= 0.98 ? 2 - (1 - inside) / 0.02 : 1;
    fill.style.width = `${(width - thumbWidth) * inside + (thumbWidth / 2) * under}px`;
    const centre = { x: this.#mirror(start + thumbWidth / 2), y: this.#height / 2 };
    this.#lens.place(centre, this.#thumb, [thumb.lifted[0] * k, thumb.lifted[1] * k]);
    return this.#lens.step(dt) || moving;
  };

  #run(): void {
    this.#engine.animate(this.#step);
  }

  remove(): void {
    this.#stop();
    this.#lens.remove();
  }
}
