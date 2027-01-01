/**
 * What videos and canvases under glass show. A video tells of every picture it puts on screen, and
 * is asked for none at any other time: it may not have one, however much it says it has loaded. A
 * canvas doesn't tell, so it is looked at every frame, unless the page says with `data-lg-still`, on
 * it or around it, that it tells by itself (`canvasDrawn`) or is finished, such as a page of a PDF.
 */

import type { Renderer } from "../render/renderer";

export type LiveElement = HTMLVideoElement | HTMLCanvasElement;

interface Watched {
  readonly id: number;
  /** Shows something the renderer doesn't have yet. */
  fresh: boolean;
  callback: number;
}

let ids = 0;

/** A number for a picture the renderer keeps. */
export const newId = (): number => ++ids;

const sourceOf = (element: LiveElement) =>
  element instanceof HTMLVideoElement ? element.currentSrc : "";
/** Whether it may show something else without telling. */
const isRestless = (element: LiveElement) =>
  element instanceof HTMLCanvasElement && !element.closest("[data-lg-still]");
/** What may not be read, because it shows something of another site. */
const closed = new WeakMap<LiveElement, string>();

/** Whether glass may show it. */
export const isOpen = (element: LiveElement): boolean => closed.get(element) !== sourceOf(element);

export class Live {
  readonly #renderer: Renderer;
  /** Called when a video shows its next picture. */
  readonly #changed: () => void;
  readonly #watched = new Map<LiveElement, Watched>();

  constructor(renderer: Renderer, changed: () => void) {
    this.#renderer = renderer;
    this.#changed = changed;
  }

  /** Whether something under glass may change without telling. */
  get restless(): boolean {
    return [...this.#watched.keys()].some(isRestless);
  }

  idOf(element: LiveElement): number {
    return this.#watched.get(element)!.id;
  }

  /** Watches these, and lets go of the others. */
  watch(elements: readonly LiveElement[]): void {
    const gone = new Set(this.#watched.keys());
    for (const element of elements) {
      if (gone.delete(element) || this.#watched.has(element)) continue;
      const watched: Watched = { id: newId(), fresh: true, callback: 0 };
      this.#watched.set(element, watched);
      if (element instanceof HTMLVideoElement) {
        watched.fresh = element.readyState >= element.HAVE_CURRENT_DATA;
        this.#follow(element, watched);
      }
    }
    for (const element of gone) this.#drop(element);
  }

  /** The renderer lost its pictures: the next `watch` starts over. */
  reset(): void {
    this.watch([]);
  }

  /** A canvas was drawn on. False if no glass shows it. */
  drawn(canvas: HTMLCanvasElement): boolean {
    const watched = this.#watched.get(canvas);
    if (watched) watched.fresh = true;
    return watched !== undefined;
  }

  /** Hands over what changed. */
  send(): void {
    for (const [element, watched] of this.#watched) {
      if (!watched.fresh) continue;
      watched.fresh = isRestless(element);
      // It may have been emptied since the page was looked at.
      const { width, height } = sizeOf(element);
      if (width === 0 || height === 0) continue;
      try {
        this.#renderer.setImage(watched.id, element, width, height);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "SecurityError")) throw error;
        closed.set(element, sourceOf(element));
        this.#drop(element);
        console.warn(
          "[liquid-glass] This can't be shown under glass, because it shows something of another " +
            "site that doesn't allow it (CORS). Set `crossorigin` where that is loaded:",
          element,
        );
      }
    }
  }

  #drop(element: LiveElement): void {
    const { id, callback } = this.#watched.get(element)!;
    if (element instanceof HTMLVideoElement) element.cancelVideoFrameCallback(callback);
    this.#renderer.dropImage(id);
    this.#watched.delete(element);
  }

  #follow(video: HTMLVideoElement, watched: Watched): void {
    watched.callback = video.requestVideoFrameCallback(() => {
      watched.fresh = true;
      this.#follow(video, watched);
      this.#changed();
    });
  }
}

/** How many pixels it has of its own. */
export const sizeOf = (element: LiveElement): { width: number; height: number } =>
  element instanceof HTMLVideoElement
    ? { width: element.videoWidth, height: element.videoHeight }
    : { width: element.width, height: element.height };
