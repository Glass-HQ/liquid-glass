/**
 * How glass gives under a finger. Pressed, it grows a little; pulled, it leans and stretches
 * towards the finger and swings back when let go. A lens does the same from its own speed: it
 * stretches as it speeds up and squashes as it brakes.
 */

import { clamp, mix, reducedMotion, soft, Spring } from "./spring";
import type { Timing } from "./spring";

const { abs, hypot, max, min, sign } = Math;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * How much of iOS's give a mouse gets. It goes further than a finger, and hides nothing of what
 * it presses.
 */
export const mouseShare = 0.5;

export interface Give {
  /** Points it grows by when pressed. */
  readonly lift: number;
  /** The higher, the harder it is to pull. */
  readonly stiffness: number;
  /** How much moving within it counts, next to pulling past its edge. */
  readonly inside: number;
  readonly held: Timing;
  readonly free: Timing;
  readonly glow: number;
  readonly glowAround: number;
}

/** Small glass gives more than large glass. */
function giveOf(width: number, height: number): Give {
  const t = clamp((min(width, height) - 44) / 116);
  const u = clamp((max(width, height) - 44) / 116);
  const small = max(width, height) < 120;
  return {
    lift: small ? 16 : mix(16, 4, t),
    stiffness: small ? 2000 : mix(6000, 24000, t),
    inside: 0.25,
    held: [mix(0.262, 0.314, u), 0.625],
    free: [mix(0.4, 0.36, u), mix(0.375, 0.6, u)],
    glow: small ? 1 : mix(1, 0, t),
    glowAround: small ? 1 : mix(0.3, 0.2, t),
  };
}

/** Scale around the centre, then a shift: what flexing does to a shape. */
class Bend {
  readonly scaleX = new Spring(1, [0.3, 1]);
  readonly scaleY = new Spring(1, [0.3, 1]);
  readonly x = new Spring(0, [0.3, 1]);
  readonly y = new Spring(0, [0.3, 1]);

  to([scaleX, scaleY, x, y]: readonly [number, number, number, number], timing: Timing): void {
    this.scaleX.to(scaleX, timing);
    this.scaleY.to(scaleY, timing);
    this.x.to(x, timing);
    this.y.to(y, timing);
  }

  step(dt: number): boolean {
    const moving = [this.scaleX.step(dt, 1e-5), this.scaleY.step(dt, 1e-5)];
    return [...moving, this.x.step(dt, 0.01), this.y.step(dt, 0.01)].includes(true);
  }
}

/** How a menu gives: hardly, until it is pulled past its edge. */
export const menuGive = (width: number, height: number): Give => ({
  lift: 0,
  stiffness: 6000,
  inside: 40 / max(width, height),
  held: [0.15, 0.5],
  free: [0.6, 0.5],
  glow: 0,
  glowAround: 0.5,
});

/** Glass under a finger. */
export class Flex extends Bend {
  readonly #glow = new Spring(0, [0.1, 1]);
  readonly #around = new Spring(0, [0.1, 1]);
  readonly #spread = new Spring(1, [0.5, 1]);
  readonly #glowX = new Spring(0, [0.15, 1]);
  readonly #glowY = new Spring(0, [0.15, 1]);
  #give = giveOf(44, 44);
  #size: readonly [number, number] = [44, 44];
  #from: Point | undefined;
  #pull = 1;
  #lift = 0;

  get held(): boolean {
    return this.#from !== undefined;
  }

  press(
    at: Point,
    width: number,
    height: number,
    mouse: boolean,
    give = giveOf(width, height),
  ): void {
    this.#give = give;
    this.#pull = mouse ? mouseShare : 1;
    // iOS's growth is for glass 44 high. What is made smaller for a mouse grows less in step.
    this.#lift = give.lift * (mouse ? mouseShare * min(1, min(width, height) / 44) : 1);
    this.#size = [width, height];
    this.#from = at;
    if (this.#around.value < 0.01) {
      this.#glowX.jump(at.x);
      this.#glowY.jump(at.y);
    }
    this.#spread.jump(1);
    this.#glow.to(1, [0.1, 1]);
    this.#around.to(1, [0.1, 1]);
    this.move(at);
  }

  move(at: Point): void {
    if (!this.#from) return;
    const [width, height] = this.#size;
    const { stiffness, held, inside: share } = this.#give;
    const inside = { x: clamp(at.x, 0, width), y: clamp(at.y, 0, height) };
    const x = at.x - this.#from.x;
    const y = at.y - this.#from.y;
    this.#glowX.to(inside.x);
    this.#glowY.to(inside.y);
    if (hypot(x, y) > 50) {
      this.#around.to(0.5, [0.5, 1]);
      this.#spread.to(2);
    }
    if (reducedMotion()) return;
    const pull = (total: number, within: number) =>
      (this.#pull * (abs(total) - (1 - share) * abs(within))) / stiffness;
    const pullX = pull(x, inside.x - this.#from.x);
    const pullY = pull(y, inside.y - this.#from.y);
    const grown = 1 + this.#lift / max(width, height);
    this.to(
      [
        grown + pullX - pullY,
        grown + pullY - pullX,
        width * sign(x) * pullX,
        height * sign(y) * pullY,
      ],
      held,
    );
  }

  release(): void {
    this.#from = undefined;
    this.to([1, 1, 0, 0], this.#give.free);
    this.#glow.to(0, [0.5, 1]);
    this.#around.to(0, [0.5, 1]);
    this.#spread.to(4);
  }

  /** The light under the finger, for a surface to draw. */
  get light() {
    if (this.#glow.value < 0.002 && this.#around.value < 0.002) return undefined;
    const [width, height] = this.#size;
    return {
      amount: this.#give.glowAround * this.#around.value,
      fill: this.#give.glow * this.#glow.value,
      x: this.#glowX.value,
      y: this.#glowY.value,
      radius: (min(160, 1.5 * min(width, height)) / 2) * this.#spread.value,
    };
  }

  override step(dt: number): boolean {
    const lit = [this.#glow, this.#around, this.#spread, this.#glowX, this.#glowY].map((it) =>
      it.step(dt, 0.002),
    );
    return [super.step(dt), ...lit].includes(true);
  }
}

/** A lens that gives with its own speed. */
export class Drift extends Bend {
  #at: Point | undefined;
  #velocity: Point | undefined;
  #speeding: Point = { x: 0, y: 0 };
  #still = 0;

  /** Follows the lens's centre. `width` and `height` are the size it is, or is becoming. */
  follow(at: Point, width: number, height: number, held: boolean, dt: number): void {
    if (reducedMotion()) return;
    this.#still += dt;
    if (this.#still < 0.0033) return;
    this.#sample(at, this.#still);
    this.#still = 0;
    const t = clamp((min(width, height) - 37) / 33);
    const strength = mix(2000, 2500, t);
    const movement = mix(10, 100, t);
    const [least, most] = [mix(0.9, 0.75, t), mix(1.1, 1.15, t)];
    const limits = (size: number) =>
      [max(least, 1 - movement / size), min(most, 1 + movement / size)] as const;
    const [lowX, highX] = limits(width);
    const [lowY, highY] = limits(height);
    const a = this.#speeding.x / strength;
    const b = this.#speeding.y / strength;
    const xx = soft(1 + a * (highX - 1), lowX, highX);
    const xy = soft(1 + a * (lowY - 1), lowY, highY);
    const yy = soft(1 + b * (highY - 1), lowY, highY);
    const yx = soft(1 + b * (lowX - 1), lowX, highX);
    const velocity = this.#velocity ?? { x: 0, y: 0 };
    const way = (value: number) => (value < 0 ? -1 : 1);
    this.to(
      [
        xx + yx - 1,
        xy + yy - 1,
        ((1 - xx) * width * way(velocity.x)) / 2,
        ((1 - yy) * height * way(velocity.y)) / 2,
      ],
      [mix(0.444, 0.5, t), held ? mix(0.56, 0.9, t) : mix(0.56, 1, t)],
    );
  }

  /** Smooths position, speed and the change of speed, each by three tenths a sample. */
  #sample(at: Point, dt: number): void {
    if (dt > 0.05 || !this.#at) {
      this.#at = at;
      this.#velocity = undefined;
      this.#speeding = { x: 0, y: 0 };
      return;
    }
    const last = this.#at;
    this.#at = { x: mix(last.x, at.x, 0.3), y: mix(last.y, at.y, 0.3) };
    const raw = { x: (this.#at.x - last.x) / dt, y: (this.#at.y - last.y) / dt };
    const before = this.#velocity;
    this.#velocity = before ? { x: mix(before.x, raw.x, 0.3), y: mix(before.y, raw.y, 0.3) } : raw;
    const change = (now: number, then: number) => (abs(now) - abs(then)) / dt;
    const speeding = {
      x: change(this.#velocity.x, before?.x ?? 0),
      y: change(this.#velocity.y, before?.y ?? 0),
    };
    this.#speeding = before
      ? { x: mix(this.#speeding.x, speeding.x, 0.3), y: mix(this.#speeding.y, speeding.y, 0.3) }
      : speeding;
  }
}
