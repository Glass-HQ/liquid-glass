/** The frame loop. It runs in step with the page while something moves, and sleeps otherwise. */

/** The longest step motion takes at once, so a hiccup doesn't fling things. */
const longest = 1 / 30;

/**
 * A frame has two halves. `move` goes first, along with whatever the app animates. `draw` goes
 * last, when the app has moved everything, drawn its canvases, and the browser has laid it all out:
 * what it reads is what is about to be on screen, and costs nothing to read.
 *
 * Browsers have no event for that moment, but they tell of changed sizes in it. So there is an
 * element whose size changes with every frame.
 */
export class Loop {
  readonly #move: (now: number, dt: number) => void;
  readonly #draw: (now: number, dt: number) => boolean;
  readonly #sized = document.createElement("span");
  #frame = 0;
  #now: number | undefined;
  #dt = 0;
  #moved = false;

  /** `draw` says whether there is more to come. */
  constructor(move: (now: number, dt: number) => void, draw: (now: number, dt: number) => boolean) {
    this.#move = move;
    this.#draw = draw;
    this.#sized.setAttribute("data-lg-ignore", "");
    this.#sized.style.cssText = "position:fixed;contain:strict;visibility:hidden;width:1px";
    document.documentElement.append(this.#sized);
    new ResizeObserver(this.#laidOut).observe(this.#sized);
  }

  wake(): void {
    this.#frame ||= requestAnimationFrame(this.#tick);
  }

  /**
   * Draws at the end of the frame the page is in, or of the next one: for what happened before the
   * browser lays the page out, such as in an animation frame.
   */
  once(): void {
    if (this.#frame === 0 && !this.#moved) this.#begin(performance.now());
  }

  readonly #tick = (now: number): void => {
    // The page may not be laid out at all: then it goes on until it is.
    this.#frame = requestAnimationFrame(this.#tick);
    this.#begin(now);
    this.#move(now, this.#dt);
  };

  #begin(now: number): void {
    this.#dt = Math.min(longest, (now - (this.#now ?? now - 1000 / 120)) / 1000);
    this.#now = now;
    this.#sized.style.height = this.#sized.style.height === "1px" ? "2px" : "1px";
    this.#moved = true;
  }

  readonly #laidOut = (): void => {
    if (!this.#moved) return;
    this.#moved = false;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    if (this.#draw(this.#now!, this.#dt)) this.wake();
    else this.#now = undefined;
  };
}
