/** How much of the page a surface shows, and how finely. */

import type { SurfaceFrame } from "../render/page";
import { at, reach } from "./recipe";
import type { RecipeVector } from "./recipe";

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Numbers a shape takes in `SurfaceFrame.shapes`. */
export const shapeSize = 8;

/** Texels per CSS pixel a backdrop is drawn at. The softer the glass, the fewer it takes. */
export function backdropDensity(recipe: RecipeVector, pixelRatio: number): number {
  if (recipe[at.sharp]! > 0.5) return pixelRatio;
  return recipe[at.blurAt0]! > 0.4 ? 0.75 : Math.min(1.5, Math.max(1, pixelRatio));
}

/** Texels per CSS pixel the page is drawn at for it: as many, or two that become one evenly. */
export function pageDensity(recipe: RecipeVector, pixelRatio: number): number {
  const density = backdropDensity(recipe, pixelRatio);
  return density < 1 ? 2 * density : density;
}

/**
 * The part of the page a surface can show, in viewport pixels. It starts on a whole texel, so that
 * what is behind moving glass keeps still in it.
 */
export function backdropArea(frame: SurfaceFrame, pixelRatio: number): Box {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const { shapes } = frame;
  for (let index = 0; index < shapes.length; index += shapeSize) {
    left = Math.min(left, shapes[index]! - shapes[index + 2]!);
    right = Math.max(right, shapes[index]! + shapes[index + 2]!);
    top = Math.min(top, shapes[index + 1]! - shapes[index + 3]!);
    bottom = Math.max(bottom, shapes[index + 1]! + shapes[index + 3]!);
  }
  const margin = reach(frame.recipe);
  const density = backdropDensity(frame.recipe, pixelRatio);
  const snap = (value: number) => Math.floor(value * density) / density;
  return {
    x: snap(frame.x + (frame.originX + left - margin) * frame.scaleX),
    y: snap(frame.y + (frame.originY + top - margin) * frame.scaleY),
    width: Math.ceil((right - left + 2 * margin) * frame.scaleX) + 2,
    height: Math.ceil((bottom - top + 2 * margin) * frame.scaleY) + 2,
  };
}
