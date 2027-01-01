/** Liquid Glass without a framework. The React components are in `@glass-hq/liquid-glass/react`. */

import { pressable } from "./controls/press";
import { theEngine } from "./scene/engine";
import type { Ticker } from "./scene/engine";
import type { SurfaceOptions } from "./scene/surface";

export type { Appearance, Radius, SurfaceOptions } from "./scene/surface";

export interface GlassOptions extends SurfaceOptions {
  /** Gives under a finger: grows when pressed, leans when pulled. */
  readonly interactive?: boolean | undefined;
}

export interface Glass {
  /** Whether it is light or dark right now. */
  readonly tone: "light" | "dark";
  onTone(listener: () => void): () => void;
  update(options: SurfaceOptions): void;
  remove(): void;
}

/** Makes an element glass. */
export function glass(element: HTMLElement, { interactive, ...options }: GlassOptions = {}): Glass {
  const engine = theEngine();
  const surface = engine.add(element, options);
  const stop = interactive
    ? pressable(engine, element, (glow) => {
        surface.glow = glow;
      })
    : undefined;
  return {
    get tone() {
      return surface.tone;
    },
    onTone: (listener) => surface.onTone(listener),
    update(next) {
      surface.options = next;
      engine.invalidate();
    },
    remove() {
      stop?.();
      engine.remove(surface);
    },
  };
}

/** Resolves when all glass shows the page as it is now. */
export const glassDrawn = (): Promise<void> => theEngine().drawn();

/** Draws the glass again after a change it can't notice, such as a canvas you drew into once. */
export const refreshGlass = (): void => theEngine().invalidate();

/**
 * Says that you drew on a canvas marked `data-lg-still`. Glass over it shows that in the same frame, and
 * rests again: for a canvas that changes now and then, or slower than the screen.
 */
export const canvasDrawn = (canvas: HTMLCanvasElement): void => theEngine().canvasDrawn(canvas);

/**
 * Runs `step` just before each frame of glass until it returns false, so that glass you move
 * yourself keeps up with what is on it. `step` gets the seconds since the last frame.
 */
export const animateGlass = (step: Ticker): void => theEngine().animate(step);

/**
 * Says that you move `element` yourself, frame by frame, until the returned function is called. Glass
 * over or in it follows it then, and the page isn't drawn again for each step it takes.
 */
export const followGlass = (element: Element): (() => void) => theEngine().drive(element);

/** The colour behind a page that paints none, as in an app with a see-through window. */
export const setGlassBackdrop = (color: string): void => {
  theEngine().backdrop = color;
};
