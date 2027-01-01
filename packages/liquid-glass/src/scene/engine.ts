/**
 * Keeps the glass on a page up to date: watches the page, draws what changed of it, follows what
 * moves, and has the glass over it drawn in the same frame. There is one per page.
 */

import { Live } from "../capture/live";
import { forgetDrawing, whenPicturesLoad } from "../capture/pictures";
import { Space, SpaceMap } from "../capture/spaces";
import { forgetFonts } from "../capture/text";
import { Tiles } from "../capture/tiles";
import type { TileGlass } from "../capture/tiles";
import { Walk } from "../capture/walk";
import type { Role } from "../capture/walk";
import { overlaps } from "../capture/css";
import { backdropArea, pageDensity } from "../optics/area";
import type { Box } from "../optics/area";
import { spaceSize } from "../render/page";
import type { Layer, SurfaceFrame } from "../render/page";
import { Renderer } from "../render/renderer";
import { Loop } from "./loop";
import { lookOf, Playing, untilStep } from "./playing";
import type { Played } from "./playing";
import { addStyles } from "./styles";
import { Surface } from "./surface";
import type { Covered, SurfaceOptions } from "./surface";

/** Moves something on by `dt` seconds. True while it hasn't come to rest. */
export type Ticker = (dt: number, now: number) => boolean;

type Near = Map<Animation, { readonly played: Played; readonly look: string }>;

/** How often glass that adapts looks at what is behind it. */
const meterEvery = 250;
/** Pixels of page drawn around glass that moves by itself, so it isn't drawn again every frame. */
const roam = 96;
/** Frames of its own speed that the page is drawn ahead of moving glass. */
const ahead = 16;
/** Margin around glass regions when deciding whether a DOM mutation or hover can be seen. */
const reachMargin = 128;

const geometryProps = new Set([
  "transform",
  "translate",
  "top",
  "left",
  "right",
  "bottom",
  "height",
  "width",
]);
const transformProps = new Set(["transform", "translate"]);
const structuralTags = new Set(["HTML", "BODY", "HEAD", "STYLE", "LINK"]);

export class Engine {
  readonly #renderer = new Renderer(
    () => {
      this.#tiles.reset();
      this.#live.reset();
      this.invalidate();
    },
    () => this.invalidate(),
  );
  /** Holds the colour behind the page, for the browser to work out what a `var()` in it means. */
  readonly #behind = document.createElement("style");
  /** What plays under glass. */
  readonly #live = new Live(this.#renderer, () => this.wake());
  readonly #tiles = new Tiles(this.#renderer, this.#live);
  readonly #surfaces = new Map<Element, Surface>();
  readonly #tickers = new Set<Ticker>();
  /** What a lens treats differently from the rest of the page. */
  readonly roles = new Map<Element, Role>();
  readonly #spaces = new SpaceMap();
  /** Elements this library moves: their own style changes are no news. */
  readonly #driven = new Map<Element, number>();
  readonly #playing = new Playing(this.#spaces, () => this.#played());
  /** What plays near glass, how it looked last, and the elements that move with it. */
  #near: Near = new Map();
  readonly #animated = new Set<Element>();
  /** The spaces that some glass shows something of. */
  #shownSpaces = new Set<Space>();
  /** Elements visited within reach of some glass on the last walk. */
  #seen = new WeakSet<Element>();
  /** Active glass regions from the last frame. */
  #regions: Box[] = [];
  #maxGlassBottom = -Infinity;
  #dirty = true;
  #restyle = true;
  /** An animation may have started, or have been changed. */
  #scan = true;
  #layers: Layer[] = [];
  #order: Space[] = [];
  #shown = "";
  #meteredAt = 0;
  /** Wakes the loop when there is something to do that isn't due yet. */
  #alarm: ReturnType<typeof setTimeout> | undefined;
  #waiting: (() => void)[] = [];
  readonly #sizes = new ResizeObserver(() => this.invalidate());
  /** After `#sizes`, so it draws knowing of them. */
  readonly #loop = new Loop(
    (now, dt) => {
      for (const ticker of this.#tickers) if (!ticker(dt, now)) this.#tickers.delete(ticker);
    },
    (now, dt) => this.#draw(now, dt),
  );

  constructor() {
    addStyles();
    this.#behind.setAttribute("data-lg-ignore", "");
    document.head.append(this.#behind);
    this.backdrop = "Canvas";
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
    this.#renderer.addSurface(surface.id, surface.canvas);
    this.invalidate();
    return surface;
  }

  remove(surface: Surface): void {
    this.#surfaces.delete(surface.host);
    this.#sizes.unobserve(surface.host);
    this.#renderer.removeSurface(surface.id);
    surface.detach();
    // Nothing draws any more, so nothing else would let go of the videos.
    if (this.#surfaces.size === 0) {
      this.#live.reset();
      this.#regions = [];
      this.#maxGlassBottom = -Infinity;
    }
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
    this.#dirty = true;
    this.#played();
  }

  /** Draws a frame, and goes on for as long as something moves. */
  wake(): void {
    if (this.#surfaces.size > 0 && document.visibilityState === "visible") this.#loop.wake();
  }

  /** The page drew on a canvas that is otherwise taken to be finished. */
  canvasDrawn(canvas: HTMLCanvasElement): void {
    if (this.#live.drawn(canvas) && document.visibilityState === "visible") this.#loop.once();
  }

  /** An HTML-in-Canvas backdrop resized (for instance from 0 to non-zero on mount). */
  hicResized(canvas: HTMLCanvasElement): void {
    if (this.#surfaces.size === 0) return;
    if (this.#regions.length === 0 || this.#mayAffectGlass(canvas)) this.invalidate();
  }

  /** An animation started, ended or changed, as any change to the page may make one do. */
  #played(): void {
    this.#scan = this.#restyle = true;
    this.wake();
  }

  // ---- What can change ----

  #watch(): void {
    const changed = () => this.invalidate();
    const everywhere = { capture: true, passive: true } as const;
    addEventListener(
      "scroll",
      (event) => {
        // Scrolling inside an HTML-in-Canvas container repaints via `onpaint` -> `canvasDrawn`.
        if (event.target instanceof Node && this.#insideHic(event.target)) return;
        this.wake();
      },
      everywhere,
    );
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
      (event) => {
        if (event.buttons !== 0 || this.#surfaces.size === 0) return;
        const target = event.target instanceof Element ? event.target : null;
        const from = event.relatedTarget instanceof Element ? event.relatedTarget : null;
        if ((target && this.#mayAffectGlass(target)) || (from && this.#mayAffectGlass(from)))
          changed();
      },
      everywhere,
    );
    // The pointer left the page, and nothing is under it any more.
    document.addEventListener(
      "pointerout",
      (event) => {
        if (event.relatedTarget || this.#surfaces.size === 0) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target || this.#mayAffectGlass(target)) changed();
      },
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
      addEventListener(
        event,
        (it) => {
          if (it.target instanceof Node && this.#insideHic(it.target)) return;
          changed();
        },
        everywhere,
      );
    for (const event of [
      "transitionrun",
      "animationstart",
      "transitionend",
      "transitioncancel",
      "animationend",
      "animationcancel",
    ])
      addEventListener(
        event,
        (it) => {
          if (it.target instanceof Node && this.#insideHic(it.target)) return;
          this.#played();
        },
        everywhere,
      );
    // Loading is told to the document, never to the window.
    for (const event of ["load", "loadeddata", "emptied"])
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
      attributeOldValue: true,
      characterData: true,
    });
  }

  #mutated(records: readonly MutationRecord[]): void {
    let changed = false;
    for (const { target, type, attributeName, oldValue, addedNodes, removedNodes } of records) {
      const targetElement = target instanceof Element ? target : target.parentElement;
      if (targetElement?.closest("[data-lg-ignore]") !== null) continue;
      if (type === "attributes") {
        const element = target as Element;
        if (attributeName?.startsWith("data-lg-") || attributeName?.startsWith("data-scroll-"))
          continue;
        if (attributeName === "style" && this.#driven.has(element)) continue;
      } else if (type === "childList") {
        // Setting `textContent`, as React does for plain text, takes the canvas out as well.
        const surface = this.#surfaces.get(target as Element);
        if (surface && !surface.canvas.isConnected) surface.attach();
        const ours = (node: Node) => node instanceof Element && node.hasAttribute("data-lg-ignore");
        if ([...addedNodes, ...removedNodes].every(ours)) continue;
      }
      // Mutations strictly inside an HTML-in-Canvas subtree repaint via `onpaint` on GPU.
      if (this.#insideHic(target)) continue;
      if (this.#canSkipMutation(target, type, attributeName, oldValue, addedNodes)) continue;
      this.#spaces.forget(target);
      forgetDrawing(target);
      changed = true;
    }
    if (!changed) return;
    this.invalidate();
  }

  /** Whether a node sits strictly inside an HTML-in-Canvas container that holds no glass surface. */
  #insideHic(node: Node): boolean {
    const element = node instanceof Element ? node : node.parentElement;
    const hic = element?.closest("[data-lg-hic-canvas]");
    return Boolean(hic && hic !== element && !this.#hasSurfaceIn(hic));
  }

  #hasSurfaceIn(root: Node): boolean {
    for (const host of this.#surfaces.keys()) if (root.contains(host)) return true;
    return false;
  }

  #rectOverlapsGlass(rect: Box, margin = reachMargin): boolean {
    if (this.#regions.length === 0) return false;
    const wide = {
      x: rect.x - margin,
      y: rect.y - margin,
      width: rect.width + 2 * margin,
      height: rect.height + 2 * margin,
    };
    return this.#regions.some((region) => overlaps(region, wide));
  }

  #mayAffectGlass(element: Element, margin = reachMargin): boolean {
    if (this.#surfaces.size === 0 || this.#insideHic(element)) return false;
    if (this.#seen.has(element) || this.#hasSurfaceIn(element)) return true;
    return this.#rectOverlapsGlass(element.getBoundingClientRect(), margin);
  }

  /** Whether a DOM mutation cannot visually affect any glass surface or shift anything under one. */
  #canSkipMutation(
    target: Node,
    type: MutationRecord["type"],
    attributeName: string | null,
    oldValue: string | null,
    addedNodes: NodeList,
  ): boolean {
    if (this.#surfaces.size === 0) return true;
    if (this.#regions.length === 0) return false;
    const element = target instanceof Element ? target : target.parentElement;
    if (!element || structuralTags.has(element.tagName)) return false;
    if (this.#seen.has(element) || this.#hasSurfaceIn(element)) return false;
    if (type === "childList") {
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (
          this.#hasSurfaceIn(node) ||
          this.#rectOverlapsGlass(node.getBoundingClientRect(), reachMargin)
        )
          return false;
      }
    }
    const rect = element.getBoundingClientRect();
    if (this.#rectOverlapsGlass(rect, reachMargin)) return false;
    if (type === "attributes" && attributeName === "style") {
      const kind = styleChangeKind(oldValue, element.getAttribute("style"));
      if (kind === "transform") return true;
      if (kind === "geometry") {
        if (rect.y > this.#maxGlassBottom + reachMargin) return true;
        if (getComputedStyle(element).position === "absolute") return true;
        if (this.#isConfinedAway(element, rect)) return true;
      }
    }
    return this.#isConfinedAway(element, rect);
  }

  /** Whether `element` is clipped inside a pane that doesn't overlap glass, or isolated away from it. */
  #isConfinedAway(element: Element, rect: Box): boolean {
    for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
      if (this.#hasSurfaceIn(at)) return false;
      const style = getComputedStyle(at);
      if (style.overflowX !== "visible" && style.overflowY !== "visible") {
        if (!this.#rectOverlapsGlass(at.getBoundingClientRect(), reachMargin)) return true;
        return (
          rect.y > this.#maxGlassBottom + reachMargin ||
          getComputedStyle(element).position === "absolute"
        );
      }
    }
    return false;
  }

  /** Follows what the browser animates near glass: what slides and fades is moved, the rest drawn again. */
  #keepUp(regions: readonly Box[]): void {
    if (this.#scan) this.#playing.scan([...this.#surfaces.keys()]);
    this.#scan = false;
    const near: Near = new Map();
    const moving = new Set<Element>();
    for (const played of this.#playing.near(regions)) {
      const { animation, element, followed } = played;
      // Drawn on its own, so what is around it isn't drawn again with it.
      moving.add(element);
      if (followed) {
        near.set(animation, { played, look: "" });
        continue;
      }
      const look = lookOf(played);
      near.set(animation, { played, look });
      if (this.#near.get(animation)?.look !== look && this.#shows(played)) this.#dirty = true;
    }
    // It ended, or something else plays now.
    if (near.size !== this.#near.size || [...near.keys()].some((it) => !this.#near.has(it)))
      this.#dirty = true;
    this.#near = near;
    for (const element of this.#animated)
      if (!moving.has(element)) {
        this.#animated.delete(element);
        if (!this.#driven.has(element)) this.#spaces.moving.delete(element);
        this.#spaces.forget(element);
        this.#dirty = true;
      }
    for (const element of moving)
      if (!this.#animated.has(element)) {
        this.#animated.add(element);
        this.#spaces.moving.add(element);
        this.#spaces.forget(element);
        this.#dirty = true;
      }
  }

  /** Whether some glass shows it, or goes with it. */
  #shows({ element, holds }: Played): boolean {
    const space = this.#spaces.spaceOf(element);
    return holds || (space !== undefined && this.#shownSpaces.has(space));
  }

  /** Milliseconds until what plays needs another frame: 0 for the next, and `Infinity` for never. */
  #untilPlayed(): number {
    let least = Infinity;
    for (const [animation, { played }] of this.#near) {
      // Glass it scrolls along with is told of the scrolling.
      if (!(animation.timeline instanceof DocumentTimeline)) continue;
      if (animation.playState !== "running" || !(played.loose || this.#shows(played))) continue;
      least = Math.min(least, 1000 * untilStep(played));
    }
    return least;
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

  // ---- A frame ----

  #draw(now: number, dt: number): boolean {
    if (this.#surfaces.size === 0 || document.visibilityState !== "visible") return false;
    if (!this.#renderer.ready) return this.#tickers.size > 0 || !this.#renderer.lost;

    const pixelRatio = devicePixelRatio;
    const meter = now - this.#meteredAt >= meterEvery;
    if (meter) this.#meteredAt = now;
    let settled = true;
    const frames: SurfaceFrame[] = [];
    const glass = new Map<Element, TileGlass>();
    const byId = new Map<number, TileGlass>();
    const view = { x: -64, y: -64, width: innerWidth + 128, height: innerHeight + 128 };
    const surfaces = [...this.#surfaces.values()];
    for (const [id, luma] of this.#renderer.measured())
      for (const surface of surfaces) if (surface.id === id) surface.luma = luma;
    // Reading comes first and writing after, so the page isn't laid out again in between.
    for (const surface of surfaces) {
      surface.locate();
      if (this.#restyle) surface.restyle();
    }
    this.#restyle = false;
    for (const space of this.#spaces.used) space.measure();
    for (const surface of surfaces) {
      if (!surface.settle(dt)) settled = false;
      const look = surface.looks(pixelRatio);
      const box = surface.position(look, pixelRatio);
      if (!look || !box) continue;
      const { place } = surface;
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
        adapts: surface.adapts,
      };
      const region = backdropArea(frame, pixelRatio);
      if (!overlaps(region, view)) continue;
      frames.push(frame);
      const escaped = surface.covered !== undefined && !this.#covers(surface.covered, region);
      if (escaped) this.#dirty = true;
      const { x: across, y: down } = surface.pace;
      // Glass that moves by itself would otherwise have the page drawn for each step it takes.
      const room = (pace: number, most: number) =>
        pace === 0 && !escaped ? 0 : Math.min(most, Math.max(roam, ahead * pace));
      const roomX = room(across, innerWidth);
      const roomY = room(down, innerHeight);
      const entry = {
        id: surface.id,
        region: {
          x: region.x - roomX,
          y: region.y - roomY,
          width: region.width + 2 * roomX,
          height: region.height + 2 * roomY,
        },
        density: pageDensity(look.recipe, pixelRatio),
      };
      glass.set(surface.host, entry);
      byId.set(surface.id, entry);
    }

    const regions = [...glass.values()].map(({ region }) => region);
    this.#regions = regions;
    this.#maxGlassBottom =
      regions.length > 0
        ? Math.max(...regions.map((region) => region.y + region.height))
        : -Infinity;
    this.#keepUp(regions);
    const shown = frames.map((frame) => frame.id).join();
    const strayed = [...this.#spaces.used].some((space) => space.strayed);
    if (this.#dirty || strayed || shown !== this.#shown) {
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
    for (const surface of surfaces) surface.put();
    this.#live.send();
    this.#renderer.draw(pixelRatio, spaces, this.#layers, frames, meter);
    for (const done of this.#waiting.splice(0)) done();
    if (
      this.#tickers.size > 0 ||
      this.#live.restless ||
      this.#renderer.measuring ||
      this.#scan ||
      !settled
    )
      return true;
    const wait = Math.min(
      this.#untilPlayed(),
      this.#renderer.unmeasured ? this.#meteredAt + meterEvery - now : Infinity,
    );
    // Sooner than a timer is exact, it is the next frame.
    if (wait < 12) return true;
    clearTimeout(this.#alarm);
    if (wait < Infinity) this.#alarm = setTimeout(() => this.wake(), wait - 4);
    return false;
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
    this.#seen = walk.seen;
    this.#live.watch(walk.live);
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
    this.#shownSpaces = new Set();
    for (let space of this.#order as (Space | undefined)[])
      for (; space && !this.#shownSpaces.has(space); space = space.outer)
        this.#shownSpaces.add(space);
  }
}

/** Parses inline `style` text into a property map to classify geometry-only updates. */
function parseStyle(text: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!text) return map;
  for (const part of text.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (name) map.set(name, value);
  }
  return map;
}

function styleChangeKind(
  before: string | null,
  after: string | null,
): "transform" | "geometry" | false {
  const oldMap = parseStyle(before);
  const newMap = parseStyle(after);
  let kind: "transform" | "geometry" = "transform";
  for (const key of new Set([...oldMap.keys(), ...newMap.keys()])) {
    if (oldMap.get(key) === newMap.get(key)) continue;
    if (transformProps.has(key)) continue;
    if (geometryProps.has(key)) {
      kind = "geometry";
      continue;
    }
    return false;
  }
  return kind;
}

let engine: Engine | undefined;

/** The page's engine. It starts with the first glass. */
export function theEngine(): Engine {
  return (engine ??= new Engine());
}

/** Notifies the active engine (if any) that a still or HTML-in-Canvas canvas was painted. */
export function notifyCanvasDrawn(canvas: HTMLCanvasElement): void {
  engine?.canvasDrawn(canvas);
}

/** Notifies the active engine (if any) that an HTML-in-Canvas container resized. */
export function notifyHicResize(canvas: HTMLCanvasElement): void {
  engine?.hicResized(canvas);
}
