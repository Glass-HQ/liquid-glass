/**
 * Several pieces of glass drawn as one, so that neighbours melt into each other when they come
 * close: the parts of a toolbar, or buttons that touch when pressed.
 */

import type { Box } from "../optics/area";
import { outset } from "../optics/recipe";
import type { Engine } from "../scene/engine";
import { radiusOf, shapeOf } from "../scene/surface";
import type { Look, Place, Radius, Surface } from "../scene/surface";

export interface Piece {
  /** The elements it lies behind, side by side. */
  readonly elements: readonly HTMLElement[];
  /** By default the first element's `border-radius`. */
  readonly radius?: Radius | undefined;
  /** Glass around them. */
  readonly pad?: number;
  /** It is a bar: a menu that opens from one of its buttons is made of all of it. */
  readonly bar?: boolean;
}

const drawn = new WeakMap<Surface, () => readonly Piece[]>();

/** What a menu opens from: the button, or everything on the piece of glass that it shares. */
export interface Source {
  readonly faces: readonly HTMLElement[];
  readonly pad: number;
  /** Draws the glass, if there is any. */
  readonly surface?: Surface | undefined;
}

export function sourceOf(engine: Engine, button: HTMLElement): Source {
  const host = button.closest("[data-lg-surface]");
  const surface = host ? engine.surfaceOf(host) : undefined;
  if (surface && host !== button) {
    const piece = drawn
      .get(surface)?.()
      .find(({ elements, bar }) =>
        elements.some((it) => it === button || (bar && it.contains(button))),
      );
    if (piece) return { faces: piece.elements, pad: piece.pad ?? 0, surface };
  }
  return { faces: [button], pad: 0, surface: host === button ? surface : undefined };
}

/** The box around elements, in the viewport. */
export function boxAround(elements: readonly Element[]): Box {
  const rects = elements.map((element) => element.getBoundingClientRect());
  const x = Math.min(...rects.map((rect) => rect.left));
  const y = Math.min(...rects.map((rect) => rect.top));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.right)) - x,
    height: Math.max(...rects.map((rect) => rect.bottom)) - y,
  };
}

/** The box of a source's glass, in the viewport. */
export function glassOf({ faces, pad }: Source): Box {
  const { x, y, width, height } = boxAround(faces);
  return { x: x - pad, y: y - pad, width: width + 2 * pad, height: height + 2 * pad };
}

export function drawPieces(surface: Surface, pieces: () => readonly Piece[], melt: number): void {
  drawn.set(surface, pieces);
  surface.look = (place) => look(surface, place, pieces(), melt);
}

function look(surface: Surface, place: Place, pieces: readonly Piece[], melt: number): Look | null {
  const shapes: number[] = [];
  let side = Infinity;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { elements, radius, pad = 0 } of pieces) {
    if (elements.some((element) => surface.away.has(element))) continue;
    const around = boxAround(elements);
    const width = around.width / place.scaleX + 2 * pad;
    const height = around.height / place.scaleY + 2 * pad;
    if (!(width > 0 && height > 0)) continue;
    side = Math.min(side, width, height);
    const x = (around.x - place.x) / place.scaleX - pad;
    const y = (around.y - place.y) / place.scaleY - pad;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
    const box = { x, y, width, height };
    shapes.push(...shapeOf(box, radius ?? radiusOf(elements[0]!)));
  }
  if (shapes.length === 0) return null;
  const recipe = surface.recipe(side, devicePixelRatio);
  // Tight union box around the visible pieces plus room for shadows, rim, and press flex,
  // avoiding full-host canvases when a group reserves tall empty space (e.g. an expandable composer).
  const margin = outset(recipe) + 16;
  return {
    recipe,
    melt,
    shapes: Float32Array.from(shapes),
    box: {
      x: minX - margin,
      y: minY - margin,
      width: maxX - minX + 2 * margin,
      height: maxY - minY + 2 * margin,
    },
  };
}
