/** The page as the renderer gets it. */

import type { RecipeVector } from "../optics/recipe";

/**
 * A space is one coordinate system of the page: the document, a scroller's content, something
 * fixed or animating. Content is drawn once in its space; scrolling only moves the space.
 * Five numbers each: x, y, scale across and down, opacity, in viewport pixels.
 */
export type Spaces = Float32Array;
export const spaceSize = 5;

export interface Clip {
  readonly space: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

export interface Placed {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Texels around it that only exist to blend with its neighbours. */
  readonly inset: number;
  /** Drawn for glass of this density, or for any if it is 0. */
  readonly density: number;
}

/** An element that filters what is behind it: evenly, or from one side (1 top, clockwise) on. */
export interface Frost {
  readonly radius: number;
  /** Three rows of red, green, blue and bias. */
  readonly color: readonly number[];
  readonly side: 0 | 1 | 2 | 3 | 4;
}

/** The page in paint order: drawn tiles, live images (video, canvas) and other glass. */
export type Layer =
  | {
      readonly kind: "images";
      readonly space: number;
      readonly opacity: number;
      /** Only shown to this glass, or to all but this one; 0 for none. */
      readonly only: number;
      readonly except: number;
      /** Drawn over that glass, instead of behind it. */
      readonly front: boolean;
      /** What this lens bends as its own content; 0 for none. */
      readonly content: number;
      readonly clips: readonly Clip[];
      /** With `frost`, the boxes of what blurs the layers under it. */
      readonly images: readonly Placed[];
      readonly frost?: Frost | undefined;
    }
  | { readonly kind: "glass"; readonly surface: number; readonly density: number };

/** One surface as it should look now. */
export interface SurfaceFrame {
  readonly id: number;
  /** The canvas in viewport pixels: its corner, and viewport pixels per pixel of its own. */
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
  /** The canvas's size, and where the element's corner is in it, in the surface's own pixels. */
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
  readonly recipe: RecipeVector;
  readonly dark: boolean;
  /** Eight numbers a shape: centre, half size, radii clockwise from the top left. */
  readonly shapes: Float32Array;
  /** How far apart shapes start to melt together. */
  readonly melt: number;
  /** How far the outline is blurred: shapes flow into one, and small ones drown. */
  readonly soft: number;
  /** It turns light or dark with what is behind it, so the brightness of that is wanted. */
  readonly adapts: boolean;
}
