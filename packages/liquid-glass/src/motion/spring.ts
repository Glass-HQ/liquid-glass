/** Springs as iOS gives them: a response in seconds and a damping ratio, solved exactly. */

export type Timing = readonly [response: number, damping: number];

const { PI, abs, cos, exp, max, min, sign, sin, sqrt, tanh } = Math;

export class Spring {
  value: number;
  target: number;
  velocity = 0;
  timing: Timing;

  constructor(value: number, timing: Timing) {
    this.value = this.target = value;
    this.timing = timing;
  }

  /** Heads for another value, keeping its speed. `impulse` throws it off a little harder. */
  to(target: number, timing = this.timing, impulse = 0): void {
    this.timing = timing;
    this.velocity += (target - this.target) * ((2 * PI) / timing[0]) ** 2 * impulse;
    this.target = target;
  }

  /** Is there at once. */
  jump(value: number): void {
    this.value = this.target = value;
    this.velocity = 0;
  }

  /** Moves on, and says whether it still moves. */
  step(dt: number, rest = 1e-3): boolean {
    const [response, damping] = this.timing;
    const w = (2 * PI) / response;
    const k = damping * w;
    const x = this.value - this.target;
    const b = this.velocity + k * x;
    const fall = exp(-k * dt);
    if (damping < 1) {
      const d = w * sqrt(1 - damping * damping);
      const [c, s] = [cos(d * dt), sin(d * dt)];
      const at = x * c + (b / d) * s;
      this.value = this.target + fall * at;
      this.velocity = fall * (b * c - d * x * s - k * at);
    } else {
      const at = x + b * dt;
      this.value = this.target + fall * at;
      this.velocity = fall * (b - k * at);
    }
    if (abs(this.value - this.target) > rest || abs(this.velocity) > rest * 10) return true;
    this.jump(this.target);
    return false;
  }
}

export const clamp = (value: number, low = 0, high = 1): number => min(high, max(low, value));
export const mix = (from: number, to: number, amount: number): number =>
  from + (to - from) * amount;

/** How far something gives when pulled past its end, up to 12. */
export const band = (distance: number, pull = 1): number =>
  sign(distance) * 12 * pull * (1 - 1 / ((0.55 * abs(distance)) / 12 + 1));

/** Bends a value that goes past its limits back towards them. */
export function soft(value: number, low: number, high: number): number {
  const give = (high - low) / 3;
  if (value < low) return low + give * tanh((0.55 * (value - low)) / give);
  if (value > high) return high + give * tanh((0.55 * (value - high)) / give);
  return value;
}

export const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
