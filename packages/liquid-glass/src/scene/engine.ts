/**
 * Keeps the glass on a page up to date: watches the page, draws what changed of it, follows what
 * moves, and hands the rest to the render worker. There is one per page.
 */

import { forgetDrawing, whenPicturesLoad } from "../capture/pictures";
import { Space, SpaceMap } from "../capture/spaces";
import { forgetFonts } from "../capture/text";
import { Tiles } from "../capture/tiles";
import type { TileGlass } from "../capture/tiles";
import { Walk } from "../capture/walk";
import type { Role } from "../capture/walk";
import { overlaps } from "../capture/css";
import { backdropArea, backdropDensity } from "../optics/area";
import type { Box } from "../optics/area";
import { spaceSize } from "../protocol";
import type { FromWorker, Layer, SurfaceFrame, ToWorker } from "../protocol";
import RenderWorker from "../render/worker?worker&inline";
import { Loop } from "./loop";
import { addStyles } from "./styles";
import { placeOf, Surface } from "./surface";
import type { Covered, SurfaceOptions } from "./surface";

/** Moves something on by `dt` seconds. True while it hasn't come to rest. */
export type Ticker = (dt: number, now: number) => boolean;

/** Frames the worker may be behind before the page waits for it. */
const inFlight = 2;
/** How often glass that adapts looks at what is behind it. */
const meterEvery = 250;
/** Pixels of page drawn around glass that moves by itself, so it isn't drawn again every frame. */
const roam = 96;
/** The loop goes on this long after the last sign of movement: until the glass has seen the end. */
const linger = meterEvery + 50;
/** What an animation may change without its element having to be drawn again. */
const followable = /^(transform|translate|scale|opacity|offset|computedOffset|easing|composite)$/;

export class Engine {
  readonly #worker = new RenderWorker({ name: "liquid-glass" });
  /** Holds the colour behind the page, for the browser to work out what a `var()` in it means. */
  readonly #behind = document.createElement("style");
  readonly #loop = new Loop((now, dt) => this.#step(now, dt));
  #scratch: OffscreenCanvas | undefined;
  readonly #tiles = new Tiles((message, transfer) => this.#post(message, transfer));
  readonly #surfaces = new Map<Element, Surface>();
  readonly #tickers = new Set<Ticker>();
  /** What a lens treats differently from the rest of the page. */
  readonly roles = new Map<Element, Role>();
  readonly #spaces = new SpaceMap();
  /** Elements this library moves: their own style changes are no news. */
  readonly #driven = new Map<Element, number>();
  readonly #animated = new Set<Element>();
  #dirty = true;
  #restyle = true;
  #layers: Layer[] = [];
  #order: Space[] = [];
  #shown = "";
  #live: (HTMLVideoElement | HTMLCanvasElement)[] = [];
  /** The surfaces in the frames the worker hasn't drawn yet. */
  readonly #pending: Surface[][] = [];
  #awakeUntil = 0;
  #meteredAt = 0;
  #animating = false;
  #waiting: (() => void)[] = [];

  constructor() {
    addStyles();
    this.#behind.setAttribute("data-lg-ignore", "");
    document.head.append(this.#behind);
    this.backdrop = "Canvas";
    this.#worker.addEventListener("message", ({ data }: MessageEvent<FromWorker>) =>
      this.#receive(data),
    );
    this.#worker.addEventListener("error", (event) => {
      throw new Error(`[liquid-glass] The renderer stopped: ${event.message}`);
    });
    whenPicturesLoad(() => this.invalidate());
    this.#watch();
  }

  /** The colour behind a page that paints none, as in a see-through window. */
  set backdrop(color: string) {
    this.#behind.style.color = color;
    this.invalidate();
  }

  add(host: HTMLElement, options: SurfaceOptions = {}, above = false): Surface {
    const surface = new Surface(host, options, above);
    this.#surfaces.set(host, surface);
    this.#sizes.observe(host);
    const canvas = surface.canvas.transferControlToOffscreen();
    this.#post({ type: "surface", id: surface.id, canvas }, [canvas]);
    this.invalidate();
    return surface;
  }

  remove(surface: Surface): void {
    this.#surfaces.delete(surface.host);
    this.#sizes.unobserve(surface.host);
    this.#post({ type: "remove", id: surface.id });
    surface.detach();
    this.invalidate();
  }

  surfaceOf(element: Element): Surface | undefined {
    return this.#surfaces.get(element);
  }

  /** Runs with every frame until it is at rest. */
  animate(ticker: Ticker): void {
    this.#tickers.add(ticker);
    this.wake();
  }

  /** Follows an element that this library moves, without drawing it again. */
  drive(element: Element): () => void {
    const holders = this.#driven.get(element) ?? 0;
    this.#driven.set(element, holders + 1);
    this.#spaces.moving.add(element);
    if (holders === 0) this.invalidate();
    return () => {
      const left = this.#driven.get(element)! - 1;
      this.#driven.set(element, left);
      if (left > 0) return;
      this.#driven.delete(element);
      this.#spaces.moving.delete(element);
      this.#spaces.forget(element);
      this.invalidate();
    };
  }

  /** Resolves once everything asked for so far is on screen. */
  drawn(): Promise<void> {
    this.invalidate();
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  /** Something on the page looks different. */
  invalidate(): void {
    this.#dirty = this.#restyle = true;
    this.wake();
  }

  wake(): void {
    this.#awakeUntil = performance.now() + linger;
    if (this.#surfaces.size > 0 && document.visibilityState === "visible") this.#loop.wake();
  }

  readonly #sizes = new ResizeObserver(() => this.invalidate());

  #post(message: ToWorker, transfer: Transferable[] = []): void {
    this.#worker.postMessage(message, transfer);
  }

  #receive(message: FromWorker): void {
    switch (message.type) {
      case "drawn": {
        for (const surface of this.#pending.shift()!) surface.shown = !surface.canvas.hidden;
        if (!this.#dirty && this.#pending.length === 0)
          for (const done of this.#waiting.splice(0)) done();
        for (let index = 0; index < message.luma.length; index += 2)
          for (const surface of this.#surfaces.values())
            if (surface.id === message.luma[index]) {
              const luma = message.luma[index + 1]!;
              if (Math.abs(luma - (surface.luma ?? -1)) > 0.01) this.wake();
              surface.luma = luma;
            }
        break;
      }
      case "lost":
        this.#tiles.reset();
        this.invalidate();
        break;
      case "failed":
        throw new Error(`[liquid-glass] ${message.reason}`);
    }
  }

  // ---- What can change ----

  #watch(): void {
    const changed = () => this.invalidate();
    const moved = () => this.wake();
    const everywhere = { capture: true, passive: true } as const;
    addEventListener("scroll", moved, everywhere);
    const resized = () => {
      this.#spaces.forgetAll();
      this.invalidate();
    };
    addEventListener("resize", resized);
    // A window that goes to another display may keep its size.
    const denser = () => {
      const here = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      here.addEventListener("change", () => (denser(), resized()), { once: true });
    };
    denser();
    // Hovering, pressing and focusing restyle elements without a trace in the DOM.
    document.addEventListener(
      "pointerover",
      ({ buttons }) => buttons === 0 && changed(),
      everywhere,
    );
    for (const event of [
      "pointerdown",
      "pointerup",
      "focusin",
      "focusout",
      "input",
      "change",
      "toggle",
    ])
      addEventListener(event, changed, everywhere);
    for (const event of [
      "transitionrun",
      "animationstart",
      "transitionend",
      "transitioncancel",
      "animationend",
    ])
      addEventListener(
        event,
        () => {
          this.#animating = true;
          changed();
        },
        everywhere,
      );
    // Loading is told to the document, never to the window.
    for (const event of ["load", "loadeddata"])
      document.addEventListener(event, changed, everywhere);
    document.addEventListener("visibilitychange", changed);
    document.fonts.addEventListener("loadingdone", () => {
      forgetFonts();
      this.#spaces.forgetAll();
      this.invalidate();
    });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", changed);
    new MutationObserver((records) => this.#mutated(records)).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  }

  #mutated(records: readonly MutationRecord[]): void {
    let changed = false;
    for (const { target, type, attributeName, addedNodes, removedNodes } of records) {
      if (type === "attributes") {
        const element = target as Element;
        if (element.hasAttribute("data-lg-ignore") || attributeName?.startsWith("data-lg-"))
          continue;
        if (attributeName === "style" && this.#driven.has(element)) continue;
      } else if (type === "childList") {
        // Setting `textContent`, as React does for plain text, takes the canvas out as well.
        const surface = this.#surfaces.get(target as Element);
        if (surface && !surface.canvas.isConnected) surface.attach();
        const ours = (node: Node) => node instanceof Element && node.hasAttribute("data-lg-ignore");
        if ([...addedNodes, ...removedNodes].every(ours)) continue;
      }
      this.#spaces.forget(target);
      forgetDrawing(target);
      changed = true;
    }
    if (!changed) return;
    // A change may have started an animation that sends no events.
    this.#animating = true;
    this.invalidate();
  }

  /** Finds what the browser animates. Slides and fades are followed, the rest is drawn again. */
  #findAnimated(): void {
    this.#animating = false;
    const before = this.#animated.size;
    const found = new Set<Element>();
    for (const animation of document.getAnimations()) {
      const { effect } = animation;
      if (animation.playState !== "running" || !(effect instanceof KeyframeEffect)) continue;
      const { target } = effect;
      if (!target || effect.pseudoElement || target.closest("[data-lg-ignore]")) continue;
      this.#animating = true;
      const followed = effect
        .getKeyframes()
        .every(
          (frame) =>
            Object.keys(frame).every((name) => followable.test(name)) &&
            !/rotate|skew|matrix|3d/.test(String(frame.transform)),
        );
      // Drawn on its own, so what is around it isn't drawn again with it.
      if (!target.matches("svg *")) found.add(target);
      if (!followed && this.#underGlass(target)) this.#dirty = true;
    }
    for (const element of this.#animated)
      if (!found.has(element)) {
        this.#animated.delete(element);
        if (!this.#driven.has(element)) this.#spaces.moving.delete(element);
        this.#spaces.forget(element);
        this.#dirty = true;
      }
    for (const element of found)
      if (!this.#animated.has(element)) {
        this.#animated.add(element);
        this.#spaces.moving.add(element);
        this.#spaces.forget(element);
        this.#dirty = true;
      }
    if (before !== this.#animated.size) this.#dirty = true;
  }

  /** Whether what was drawn for glass still is all it shows, as it stays in view or scrolls along. */
  #covers(drawn: Covered, now: Box): boolean {
    const holds = (x: number, y: number) =>
      now.x >= x &&
      now.y >= y &&
      now.x + now.width <= x + drawn.width &&
      now.y + now.height <= y + drawn.height;
    return (
      holds(drawn.x, drawn.y) ||
      holds(drawn.x + drawn.scrollX - scrollX, drawn.y + drawn.scrollY - scrollY)
    );
  }

  #underGlass(element: Element): boolean {
    const rect = element.getBoundingClientRect();
    return [...this.#surfaces.values()].some((surface) => {
      const { x, y, width, height, scaleX, scaleY } = surface.place;
      const margin = 100;
      return overlaps(rect, {
        x: x - margin,
        y: y - margin,
        width: width * scaleX + 2 * margin,
        height: height * scaleY + 2 * margin,
      });
    });
  }

  // ---- A frame ----

  #step(now: number, dt: number): boolean {
    if (this.#surfaces.size === 0 || document.visibilityState !== "visible") return false;
    if (this.#pending.length >= inFlight) return true;

    for (const ticker of this.#tickers) if (!ticker(dt, now)) this.#tickers.delete(ticker);
    if (this.#animating) this.#findAnimated();

    const pixelRatio = devicePixelRatio;
    const meter = now - this.#meteredAt > meterEvery;
    if (meter) this.#meteredAt = now;
    let settled = true;
    const frames: SurfaceFrame[] = [];
    const glass = new Map<Element, TileGlass>();
    const byId = new Map<number, TileGlass>();
    const view = { x: -64, y: -64, width: innerWidth + 128, height: innerHeight + 128 };
    const surfaces = [...this.#surfaces.values()];
    // Reading comes first and writing after, so the browser lays the page out once.
    for (const surface of surfaces) {
      surface.place = placeOf(surface.host);
      if (this.#restyle) surface.restyle();
    }
    this.#restyle = false;
    for (const surface of surfaces) {
      if (!surface.settle(dt)) settled = false;
      const look = surface.looks(pixelRatio);
      const visible = look !== null && look.shapes.length > 0;
      if (surface.canvas.hidden === visible) {
        surface.canvas.hidden = !visible;
        surface.shown = false;
      }
      if (!visible) continue;
      const { place } = surface;
      const box = surface.position(look, pixelRatio);
      const frame: SurfaceFrame = {
        id: surface.id,
        x: place.x + box.x * place.scaleX,
        y: place.y + box.y * place.scaleY,
        scaleX: place.scaleX,
        scaleY: place.scaleY,
        width: box.width,
        height: box.height,
        originX: -box.x,
        originY: -box.y,
        recipe: look.recipe,
        dark: surface.darkness > 0.5,
        shapes: look.shapes,
        melt: look.melt ?? 0,
        soft: look.soft ?? 0,
        meter: meter && surface.adapts,
      };
      const region = backdropArea(frame, pixelRatio);
      if (!overlaps(region, view)) {
        // Nobody can see whether it is there.
        surface.shown = true;
        continue;
      }
      frames.push(frame);
      const escaped = surface.covered !== undefined && !this.#covers(surface.covered, region);
      if (escaped) this.#dirty = true;
      const room = escaped ? roam : 0;
      const entry = {
        id: surface.id,
        region: {
          x: region.x - room,
          y: region.y - room,
          width: region.width + 2 * room,
          height: region.height + 2 * room,
        },
        density: Math.max(1, backdropDensity(look.recipe, pixelRatio)),
      };
      glass.set(surface.host, entry);
      byId.set(surface.id, entry);
    }

    const shown = frames.map((frame) => frame.id).join();
    for (const space of this.#spaces.used) space.measure();
    const strayed = [...this.#spaces.used].some((space) => space.strayed);
    const draw = this.#dirty || strayed || shown !== this.#shown;
    if (draw) {
      this.#dirty = false;
      this.#shown = shown;
      for (const surface of surfaces) {
        const region = byId.get(surface.id)?.region;
        surface.covered = region && { ...region, scrollX, scrollY };
      }
      this.#drawPage(glass, byId, pixelRatio);
    }
    const spaces = new Float32Array(this.#order.length * spaceSize);
    for (const [index, { x, y, scaleX, scaleY, opacity }] of this.#order.entries())
      spaces.set([x, y, scaleX, scaleY, opacity], index * spaceSize);
    this.#showLive();
    this.#pending.push(surfaces.filter(({ id }) => byId.has(id)));
    this.#post({
      type: "frame",
      pixelRatio,
      spaces,
      surfaces: frames,
      ...(draw && { layers: this.#layers }),
    });
    return (
      this.#tickers.size > 0 ||
      this.#animating ||
      this.#live.length > 0 ||
      this.#dirty ||
      !settled ||
      now < this.#awakeUntil
    );
  }

  #drawPage(
    glass: ReadonlyMap<Element, TileGlass>,
    byId: ReadonlyMap<number, TileGlass>,
    pixelRatio: number,
  ): void {
    this.#spaces.begin();
    const walk = new Walk({
      root: document.documentElement,
      spaces: this.#spaces,
      glass,
      roles: this.roles,
      backdrop: getComputedStyle(this.#behind).color,
    });
    const entries = walk.run();
    this.#live = walk.live;
    this.#order = [];
    const places = new Map<Space, number>();
    this.#layers = this.#tiles.layers(
      entries,
      byId,
      (space) => {
        let place = places.get(space);
        if (place === undefined) {
          place = this.#order.push(space) - 1;
          places.set(space, place);
        }
        return place;
      },
      pixelRatio,
    );
  }

  /** A `VideoFrame` of a canvas would do, but Safari reads it back from the GPU first. */
  #copy(element: HTMLCanvasElement): ImageBitmap {
    const { width, height } = element;
    const canvas = (this.#scratch ??= new OffscreenCanvas(1, 1));
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(element, 0, 0);
    return canvas.transferToImageBitmap();
  }

  /** Sends what videos and canvases under glass show now. */
  #showLive(): void {
    for (const element of this.#live) {
      // Ready to play comes before there is a first picture.
      if (
        element instanceof HTMLVideoElement &&
        element.getVideoPlaybackQuality().totalVideoFrames === 0
      )
        continue;
      const drawn = element instanceof HTMLCanvasElement;
      const image = drawn ? this.#copy(element) : new VideoFrame(element, { timestamp: 0 });
      this.#post({ type: "image", id: this.#tiles.idOf(element), image, drawn }, [image]);
    }
  }
}

let engine: Engine | undefined;

/** The page's engine. It starts with the first glass. */
export function theEngine(): Engine {
  return (engine ??= new Engine());
}
