/** The switch. Its thumb lifts while held, and turns the switch once pulled far enough. */

import type { Engine } from "../scene/engine";
import { onDrag, pullOf, readsLeft } from "../motion/drag";
import { Lens } from "../motion/lens";
import { band, clamp, Spring } from "../motion/spring";

/** iOS's own size, which the control is drawn in and scaled from. */
const [width, height] = [63, 28];
const thumb = { off: 20.5, on: 42.5, rest: [37, 24], lifted: [58, 38.33] } as const;
/** How far the thumb is pulled before the switch turns. */
const turnAt = 25;
/** The colour is a long strip that slides in behind the track. */
const strip = 567;

export interface SwitchParts {
  readonly control: HTMLElement;
  readonly pill: HTMLElement;
  readonly fill: HTMLElement;
}

export class SwitchMotion {
  readonly #engine: Engine;
  readonly #parts: SwitchParts;
  readonly #lens: Lens;
  readonly #x: Spring;
  readonly #strip: Spring;
  readonly #stop: () => void;
  readonly #undrive: () => void;
  /** Where the finger wants the thumb, while it is down. */
  #pull = 0;
  /** How far past its ends it can be pulled. */
  #give = 1;
  #from = 0;
  #turnedAt = 0;
  #held = false;
  #tap = false;
  #on: boolean;
  #before: boolean;

  constructor(engine: Engine, parts: SwitchParts, on: boolean, onChange: (on: boolean) => void) {
    this.#engine = engine;
    this.#parts = parts;
    this.#on = this.#before = on;
    this.#x = new Spring(on ? thumb.on : thumb.off, [0.3, 1]);
    this.#strip = new Spring(on ? 0 : -strip, [0.68, 1]);
    this.#lens = new Lens(engine, { material: "knob", control: parts.control, pill: parts.pill });
    this.#undrive = engine.drive(parts.fill);
    this.#stop = onDrag(parts.control, {
      down: ({ x }, event) => {
        if (parts.control.matches(":disabled")) return false;
        this.#held = this.#tap = true;
        this.#from = x;
        this.#give = pullOf(event);
        this.#before = this.#on;
        this.#turnedAt = this.#pull = 0;
        this.#lens.lift();
        this.#run();
      },
      move: ({ x }) => {
        this.#pull = ((x - this.#from) / this.#scale) * (this.#mirrored ? -1 : 1);
        const needed = this.#on ? -turnAt : turnAt;
        const since = this.#pull - this.#turnedAt;
        if (Math.sign(since) !== Math.sign(needed) || Math.abs(since) <= turnAt) return;
        this.#tap = false;
        this.#turnedAt = this.#pull;
        this.#turn(!this.#on);
      },
      up: (_, cancelled) => {
        this.#held = false;
        if (cancelled) this.#turn(this.#before);
        else if (this.#tap) this.#turn(!this.#on);
        this.#lens.lower();
        if (this.#on !== this.#before) onChange(this.#on);
        this.#run();
      },
    });
    this.#step(0);
  }

  get #mirrored(): boolean {
    return readsLeft(this.#parts.control);
  }

  get #scale(): number {
    return this.#parts.control.offsetHeight / height || 1;
  }

  /** Follows a change from outside, like a key press. */
  set(on: boolean): void {
    if (on === this.#on || this.#held) return;
    this.#turn(on);
    this.#run();
  }

  #turn(on: boolean): void {
    if (on === this.#on) return;
    this.#on = on;
    this.#strip.velocity = 0;
    this.#strip.to(on ? 0 : -strip, on ? [0.68, 1] : [0.4, 1]);
  }

  readonly #step = (dt: number): boolean => {
    const at = (on: boolean) => (on ? thumb.on : thumb.off);
    const wanted = at(this.#held ? this.#before : this.#on) + (this.#held ? this.#pull : 0);
    const inside = clamp(wanted, thumb.off, thumb.on);
    this.#x.to(inside + band(wanted - inside, this.#give));
    const moving = [this.#x.step(dt, 0.01), this.#strip.step(dt, 0.5)].includes(true);
    const k = this.#scale;
    const side = this.#mirrored ? -1 : 1;
    const middle = (width * k) / 2;
    const sized = ([w, h]: readonly [number, number]) => [w * k, h * k] as const;
    this.#lens.place(
      { x: middle + (this.#x.value * k - middle) * side, y: (height / 2) * k },
      sized(thumb.rest),
      sized(thumb.lifted),
    );
    this.#parts.fill.style.transform = `translateX(${this.#strip.value * k * side}px)`;
    return this.#lens.step(dt) || moving;
  };

  #run(): void {
    this.#engine.animate(this.#step);
  }

  /** Measures again, after its size changed. */
  layout(): void {
    this.#run();
  }

  remove(): void {
    this.#stop();
    this.#undrive();
    this.#lens.remove();
  }
}
