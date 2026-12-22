/**
 * Several pieces of glass drawn as one, so that neighbours melt into each other when they come
 * close: the parts of a toolbar, or buttons that touch when pressed.
 */

import { outset } from "../optics/recipe";
import { radiusOf, shapeOf } from "../scene/surface";
import type { Look, Place, Radius, Surface } from "../scene/surface";

export interface Piece {
  /** The elements it lies behind, side by side. */
  readonly elements: readonly HTMLElement[];
  /** By default the first element's `border-radius`. */
  readonly radius?: Radius | undefined;
  /** Glass around them. */
  readonly pad?: number;
}

export function drawPieces(surface: Surface, pieces: () => readonly Piece[], melt: number): void {
  surface.look = (place) => look(surface, place, pieces(), melt);
}

function look(surface: Surface, place: Place, pieces: readonly Piece[], melt: number): Look | null {
  const shapes: number[] = [];
  let side = Infinity;
  for (const { elements, radius, pad = 0 } of pieces) {
    const rects = elements.map((element) => element.getBoundingClientRect());
    const left = Math.min(...rects.map((rect) => rect.left)) - pad * place.scaleX;
    const top = Math.min(...rects.map((rect) => rect.top)) - pad * place.scaleY;
    const width = (Math.max(...rects.map((rect) => rect.right)) - left) / place.scaleX + pad;
    const height = (Math.max(...rects.map((rect) => rect.bottom)) - top) / place.scaleY + pad;
    if (!(width > 0 && height > 0)) continue;
    side = Math.min(side, width, height);
    const box = {
      x: (left - place.x) / place.scaleX,
      y: (top - place.y) / place.scaleY,
      width,
      height,
    };
    shapes.push(...shapeOf(box, radius ?? radiusOf(elements[0]!)));
  }
  if (shapes.length === 0) return null;
  const recipe = surface.recipe(side, devicePixelRatio);
  // Room for a pressed piece to grow and lean, and the same whatever size the pieces have now: a
  // canvas that moves shows its last picture in the wrong place for a frame.
  const most = surface.recipe(Math.min(place.width, place.height), devicePixelRatio);
  const margin = outset(most) + 16;
  return {
    recipe,
    melt,
    shapes: Float32Array.from(shapes),
    box: {
      x: -margin,
      y: -margin,
      width: place.width + 2 * margin,
      height: place.height + 2 * margin,
    },
  };
}
