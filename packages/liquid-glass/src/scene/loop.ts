/** The frame loop. It runs in step with the page while something moves, and sleeps otherwise. */

/** The longest step motion takes at once, so a hiccup doesn't fling things. */
const longest = 1 / 30;

export class Loop {
  readonly #step: (now: number, dt: number) => boolean;
  #running = false;
  #last: number | undefined;

  /** `step` draws a frame and says whether there is more to come. */
  constructor(step: (now: number, dt: number) => boolean) {
    this.#step = step;
  }

  wake(): void {
    if (this.#running) return;
    this.#running = true;
    this.#last = undefined;
    requestAnimationFrame(this.#tick);
  }

  readonly #tick = (now: number): void => {
    const dt = Math.min(longest, (now - (this.#last ?? now - 1000 / 120)) / 1000);
    this.#last = now;
    if (this.#step(now, dt)) requestAnimationFrame(this.#tick);
    else this.#running = false;
  };
}
