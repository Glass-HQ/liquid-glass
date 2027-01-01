/** One piece of glass: an element, the canvas behind (or in front of) its content, its look. */

import type { Box } from "../optics/area";
import { at, mixRecipes, outset, recipeFor } from "../optics/recipe";
import type { RecipeVector } from "../optics/recipe";
import { length } from "../capture/css";
import { parseColor } from "../capture/gradient";
import type { Point } from "../motion/flex";

export type Appearance = "light" | "dark" | "auto";
export type Radius = number | "capsule" | readonly [number, number, number, number];

export interface SurfaceOptions {
  /** `regular` frosts what is behind it; `clear` only bends it. */
  readonly material?: "regular" | "clear" | undefined;
  /** `auto` follows the page's colour scheme and, on small glass, what is behind it. */
  readonly appearance?: Appearance | undefined;
  /** Any CSS colour, `var()` included. */
  readonly tint?: string | undefined;
  /** In pixels, one or clockwise from the top left. By default the element's `border-radius`. */
  readonly radius?: Radius | undefined;
}

/** What to draw for a surface now, in its element's own pixels. */
export interface Look {
  /** The canvas's box, from the element's corner. */
  readonly box: Box;
  readonly recipe: RecipeVector;
  readonly shapes: Float32Array;
  readonly melt?: number;
  readonly soft?: number;
}

/** Where an element is in the viewport. */
export function boxOf(element: Element): Box {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}

/** Where an element is, and how much it is scaled. */
export interface Place extends Box {
  readonly scaleX: number;
  readonly scaleY: number;
}

export function placeOf(element: HTMLElement): Place {
  const { x, y, width, height } = element.getBoundingClientRect();
  const scale = (shown: number, laid: number) =>
    laid > 0 && Math.abs(shown - laid) > 0.5 ? shown / laid : 1;
  const scaleX = scale(width, element.offsetWidth);
  const scaleY = scale(height, element.offsetHeight);
  return { x, y, width: width / scaleX, height: height / scaleY, scaleX, scaleY };
}

function shiftOf(element: HTMLElement, place: Place): Point {
  const shift = { x: 0, y: 0 };
  const whole = (value: number) => Number.isInteger(round(value * devicePixelRatio));
  if (whole(place.x) && whole(place.y)) return shift;
  for (let at: Element | null = element; at; at = at.parentElement) {
    const { transform, translate } = getComputedStyle(at);
    if (transform !== "none") {
      const { e, f } = new DOMMatrixReadOnly(transform);
      shift.x += e;
      shift.y += f;
    }
    if (translate !== "none") {
      const [x = "0px", y = "0px"] = translate.split(" ");
      const { offsetWidth = 0, offsetHeight = 0 } = at as Partial<HTMLElement>;
      shift.x += length(x, offsetWidth);
      shift.y += length(y, offsetHeight);
    }
  }
  return shift;
}

/** An element's corners as its styles have them. */
export function radiusOf(element: HTMLElement, style = getComputedStyle(element)): Radius {
  const [a, b, c, d] = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((it) => {
    const value = Number.parseFloat(it);
    return it.endsWith("%")
      ? (value / 100) * Math.min(element.offsetWidth, element.offsetHeight)
      : value;
  });
  return [a!, b!, c!, d!];
}

/** The numbers of one shape: centre, half size, radii. */
export function shapeOf(box: Box, radius: Radius): number[] {
  const { x, y, width, height } = box;
  const most = Math.min(width, height) / 2;
  const radii =
    typeof radius === "object"
      ? radius
      : [0, 0, 0, 0].map(() => (radius === "capsule" ? most : radius));
  return [
    x + width / 2,
    y + height / 2,
    width / 2,
    height / 2,
    ...radii.map((it) => Math.min(it, most)),
  ];
}

/** Light under a finger, in a surface's own pixels: how much, how much all over, where, how wide. */
export interface Glow {
  readonly amount: number;
  readonly fill: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

let ids = 0;

/** In the viewport, and how far the page was scrolled then. */
export interface Covered extends Box {
  readonly scrollX: number;
  readonly scrollY: number;
}

interface CanvasBox extends Box {
  readonly pixelRatio: number;
  /** From its element's corner: by layout, and what is left for a transform. */
  readonly left: number;
  readonly top: number;
  readonly shiftX: number;
  readonly shiftY: number;
}

export class Surface {
  readonly id = ++ids;
  readonly host: HTMLElement;
  readonly canvas = document.createElement("canvas");
  /** Holds the canvas, so that a shadow past the page's edge doesn't make the page wider. */
  readonly #layer = document.createElement("span");
  options: SurfaceOptions;
  /** Draws something else than its element's box: a lens, a menu that is opening. */
  look: ((place: Place, surface: Surface) => Look | null) | undefined;
  glow: Glow | undefined;
  /** The elements whose glass has turned into something else for now, such as a menu. */
  readonly away = new Set<Element>();
  /** How dark it is, 0 to 1; between the two while it changes over. */
  darkness = 0;
  /** Follows what is behind it, if it is small and nothing says otherwise. */
  luma: number | undefined;
  /** The part of the page that was drawn for it last. */
  covered: Covered | undefined;
  place: Place = { x: 0, y: 0, width: 0, height: 0, scaleX: 1, scaleY: 1 };
  /** How far it went since the last frame. */
  pace: Point = { x: 0, y: 0 };
  #tone: "light" | "dark" | undefined;
  /** The page's own scheme, and the one asked for. */
  #page: "light" | "dark" = "light";
  #scheme: "light" | "dark" = "light";
  readonly #listeners = new Set<() => void>();
  #radii: Radius = 0;
  /** How far transforms move its element. Only known when that isn't on a whole pixel. */
  #shift: Point = { x: 0, y: 0 };
  #tint: readonly number[] | undefined;
  /** The canvas's box on the page, and the pixels it has; none while there is nothing to see. */
  #canvasBox: CanvasBox | undefined;
  #style: string | undefined = "";
  /** It lies over its element's content, as a lens does. */
  readonly #above: boolean;
  #warned = false;

  constructor(host: HTMLElement, options: SurfaceOptions, above = false) {
    this.host = host;
    this.options = options;
    this.#above = above;
    this.#layer.setAttribute("aria-hidden", "true");
    this.#layer.setAttribute("data-lg-layer", above ? "above" : "");
    for (const part of [this.#layer, this.canvas]) part.setAttribute("data-lg-ignore", "");
    this.#layer.append(this.canvas);
    host.setAttribute("data-lg-surface", "");
    this.attach();
  }

  attach(): void {
    this.host.prepend(this.#layer);
  }

  get tone(): "light" | "dark" {
    return this.#tone ?? "light";
  }

  onTone(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Looks where its element is now. */
  locate(): void {
    const { x, y, width } = this.place;
    this.place = placeOf(this.host);
    const been = width > 0;
    this.pace = {
      x: been ? Math.abs(this.place.x - x) : 0,
      y: been ? Math.abs(this.place.y - y) : 0,
    };
  }

  /** Reads what only changes with the page's styles. */
  restyle(): void {
    const style = getComputedStyle(this.host);
    if (style.overflow !== "visible" && !this.#warned) {
      this.#warned = true;
      console.warn(
        "[liquid-glass] `overflow` on glass cuts off its shadow and rim. Put it on a child:",
        this.host,
      );
    }
    const { radius, tint, appearance = "auto" } = this.options;
    this.#radii = radius ?? radiusOf(this.host, style);
    this.#shift = shiftOf(this.host, this.place);
    this.canvas.style.color = tint ?? "";
    this.#tint = tint ? parseColor(getComputedStyle(this.canvas).color) : undefined;
    // Its own style may already follow its tone.
    const page = getComputedStyle(this.host.parentElement ?? this.host);
    const scheme = page.colorScheme;
    this.#page = /^(only )?dark$/.test(scheme)
      ? "dark"
      : /^(only )?light$/.test(scheme)
        ? "light"
        : scheme === "normal"
          ? // The page doesn't say. Light text means it is dark.
            luma(parseColor(page.color)) > 0.5
            ? "dark"
            : "light"
          : matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light";
    this.#scheme = appearance === "auto" ? this.#page : appearance;
  }

  /** Whether small glass may turn dark over dark content and light over light content. */
  get adapts(): boolean {
    const { appearance = "auto", tint } = this.options;
    return (
      appearance === "auto" &&
      !tint &&
      !this.#above &&
      Math.min(this.place.width, this.place.height) <= 88
    );
  }

  /** Settles on light or dark, moves towards it, and says whether it is there. */
  settle(dt: number): boolean {
    let next = this.#scheme;
    if (this.adapts && this.luma !== undefined) {
      const from = this.#tone ?? next;
      // It takes a clear difference to turn, and as clear a one to turn back.
      const [low, high] = this.#scheme === "light" ? [0.1, 0.3] : [0.7, 0.9];
      next = this.luma < low ? "dark" : this.luma > high ? "light" : from;
    }
    const goal = next === "dark" ? 1 : 0;
    if (next !== this.#tone) {
      if (this.#tone === undefined) this.darkness = goal;
      this.#tone = next;
      this.host.setAttribute("data-lg-tone", next);
      this.host.toggleAttribute("data-lg-flipped", next !== this.#page);
      for (const listener of this.#listeners) listener();
    }
    const step = dt / 0.3;
    this.darkness += Math.max(-step, Math.min(step, goal - this.darkness));
    return this.darkness === goal;
  }

  recipe(
    side: number,
    pixelRatio: number,
    material = this.options.material ?? "regular",
  ): RecipeVector {
    const of = (dark: boolean) => recipeFor(material, { side, dark, pixelRatio });
    const recipe = mixRecipes(of(false), of(true), this.darkness).slice();
    if (this.#tint) {
      const [r, g, b, amount] = this.#tint as [number, number, number, number];
      recipe.set([r, g, b, amount], at.tintRed);
    }
    if (this.glow) {
      const { amount, fill, x, y, radius } = this.glow;
      recipe.set([amount, fill, x, y, radius], at.glow);
    }
    return recipe;
  }

  /** How it looks now, or null when there is nothing to see. */
  looks(pixelRatio: number): Look | null {
    const { place } = this;
    if (this.look) return this.look(place, this);
    if (this.away.has(this.host)) return null;
    const { width, height } = place;
    if (width < 1 || height < 1) return null;
    const recipe = this.recipe(Math.min(width, height), pixelRatio);
    const margin = outset(recipe);
    return {
      recipe,
      box: { x: -margin, y: -margin, width: width + 2 * margin, height: height + 2 * margin },
      shapes: Float32Array.from(shapeOf({ x: 0, y: 0, width, height }, this.#radii)),
    };
  }

  /** Where the canvas goes for a look, on whole pixels of the display. `put` moves it there. */
  position(look: Look | null, pixelRatio: number): Box | undefined {
    this.#canvasBox = undefined;
    if (!look || look.shapes.length === 0) return undefined;
    const { box } = look;
    const { place, host } = this;
    const snap = (value: number) => Math.round(value * pixelRatio) / pixelRatio;
    const still = place.scaleX === 1 && place.scaleY === 1;
    const x = still ? snap(place.x + box.x) - place.x : box.x;
    const y = still ? snap(place.y + box.y) - place.y : box.y;
    const width = Math.ceil(box.width * pixelRatio) / pixelRatio;
    const height = Math.ceil(box.height * pixelRatio) / pixelRatio;
    // Browsers put a canvas on a whole pixel first and transform it after, so the fraction that
    // its host has from transforms can only be taken out by one.
    const laid = { x: place.x - this.#shift.x, y: place.y - this.#shift.y };
    const left = snap(laid.x + box.x) - laid.x;
    const top = snap(laid.y + box.y) - laid.y;
    this.#canvasBox = {
      x,
      y,
      width,
      height,
      pixelRatio,
      left: left - host.clientLeft,
      top: top - host.clientTop,
      shiftX: x - left,
      shiftY: y - top,
    };
    return { x, y, width, height };
  }

  put(): void {
    const box = this.#canvasBox;
    const style = box && Object.values(box).map(round).join();
    if (style === this.#style) return;
    this.#style = style;
    this.canvas.hidden = !box;
    if (!box) return;
    // As large as its picture, and made smaller: that way its sides are whole numbers.
    Object.assign(this.canvas.style, {
      left: `${round(box.left)}px`,
      top: `${round(box.top)}px`,
      translate: `${round(box.shiftX)}px ${round(box.shiftY)}px`,
      width: `${Math.round(box.width * box.pixelRatio)}px`,
      height: `${Math.round(box.height * box.pixelRatio)}px`,
      scale: String(1 / box.pixelRatio),
    });
  }

  detach(): void {
    this.#layer.remove();
    for (const name of ["data-lg-surface", "data-lg-tone", "data-lg-flipped"])
      this.host.removeAttribute(name);
  }
}

const luma = ([r = 0, g = 0, b = 0]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const round = (value: number) => Math.round(value * 1000) / 1000;
