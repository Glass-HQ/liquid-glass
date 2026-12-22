/**
 * What videos and canvases under glass show. A video tells of every picture it puts on screen, and
 * is asked for none at any other time: it may not have one, however much it says it has loaded. A
 * canvas doesn't tell, so it is looked at every frame.
 */

import type { ToWorker } from "../protocol";

export type LiveElement = HTMLVideoElement | HTMLCanvasElement;

interface Watched {
  readonly id: number;
  /** Shown since the last one was sent. */
  picture: ImageBitmap | VideoFrame | undefined;
  callback: number;
}

let ids = 0;

/** A number for a picture the renderer keeps. */
export const newId = (): number => ++ids;

export class Live {
  readonly #post: (message: ToWorker, transfer?: Transferable[]) => void;
  /** Called when a video shows its next picture. */
  readonly #changed: () => void;
  readonly #watched = new Map<LiveElement, Watched>();
  #scratch: OffscreenCanvas | undefined;

  constructor(post: (message: ToWorker, transfer?: Transferable[]) => void, changed: () => void) {
    this.#post = post;
    this.#changed = changed;
  }

  /** Whether something under glass may change without telling. */
  get restless(): boolean {
    return [...this.#watched.keys()].some((element) => element instanceof HTMLCanvasElement);
  }

  idOf(element: LiveElement): number {
    return this.#watched.get(element)!.id;
  }

  /** Watches these, and lets go of the others. */
  watch(elements: readonly LiveElement[]): void {
    const gone = new Set(this.#watched.keys());
    for (const element of elements) {
      if (gone.delete(element) || this.#watched.has(element)) continue;
      const watched: Watched = { id: newId(), picture: undefined, callback: 0 };
      this.#watched.set(element, watched);
      if (element instanceof HTMLVideoElement) {
        watched.picture = this.#copy(element);
        this.#follow(element, watched);
      }
    }
    if (gone.size === 0) return;
    const dropped: number[] = [];
    for (const element of gone) {
      const { id, picture, callback } = this.#watched.get(element)!;
      if (element instanceof HTMLVideoElement) element.cancelVideoFrameCallback(callback);
      picture?.close();
      dropped.push(id);
      this.#watched.delete(element);
    }
    this.#post({ type: "drop", ids: dropped });
  }

  /** The renderer lost its pictures: the next `watch` starts over. */
  reset(): void {
    this.watch([]);
  }

  /** Sends what changed. */
  send(): void {
    for (const [element, watched] of this.#watched) {
      const image = element instanceof HTMLCanvasElement ? this.#copy(element) : watched.picture;
      if (!image) continue;
      watched.picture = undefined;
      const drawn = image instanceof ImageBitmap;
      this.#post({ type: "image", id: watched.id, image, drawn }, [image]);
    }
  }

  #follow(video: HTMLVideoElement, watched: Watched): void {
    watched.callback = video.requestVideoFrameCallback(() => {
      watched.picture?.close();
      watched.picture = new VideoFrame(video, { timestamp: 0 });
      this.#follow(video, watched);
      this.#changed();
    });
  }

  /**
   * What an element shows now; nothing at all if a video has no picture yet. A `VideoFrame` of a
   * canvas would do, but Safari reads it back from the GPU first.
   */
  #copy(element: LiveElement): ImageBitmap {
    const video = element instanceof HTMLVideoElement;
    const width = video ? element.videoWidth : element.width;
    const height = video ? element.videoHeight : element.height;
    const canvas = (this.#scratch ??= new OffscreenCanvas(1, 1));
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(element, 0, 0, width, height);
    return canvas.transferToImageBitmap();
  }
}
