/**
 * Turns what the page paints into the renderer's layers. Each layer is cut into tiles, and a tile
 * is known by what is painted in it: the same content is never drawn twice, wherever it went.
 */

import { overlaps } from "./css";
import type { Box } from "./css";
import type { Glass, GlassItem, Item, Paint } from "./walk";
import type { Layer, Placed, ToWorker } from "../protocol";
import type { Space } from "./spaces";

export interface TileGlass extends Glass {
  /** Texels per pixel it needs of the page. */
  readonly density: number;
}

interface Group {
  readonly items: Item[];
  /** The glass above it. */
  readonly under: TileGlass[];
}

interface Tile {
  readonly id: number;
  used: number;
}

const side = 256;
/** Tiles nothing shows any more are kept for this many draws, for when they scroll back. */
const keptFor = 30;

let ids = 0;

export class Tiles {
  readonly #post: (message: ToWorker, transfer?: Transferable[]) => void;
  readonly #tiles = new Map<string, Tile>();
  readonly #live = new Map<Element, number>();
  #canvas: OffscreenCanvas | undefined;
  #context: Paint | undefined;
  #clock = 0;
  #pixelRatio = 1;

  constructor(post: (message: ToWorker, transfer?: Transferable[]) => void) {
    this.#post = post;
  }

  /** The renderer lost its pictures. */
  reset(): void {
    this.#tiles.clear();
  }

  idOf(element: Element): number {
    let id = this.#live.get(element);
    if (!id) this.#live.set(element, (id = ++ids));
    return id;
  }

  /** Lists the page as layers, drawing the tiles that are new. `place` numbers the spaces. */
  layers(
    entries: readonly (Item | GlassItem)[],
    glass: ReadonlyMap<number, TileGlass>,
    place: (space: Space) => number,
    pixelRatio: number,
  ): Layer[] {
    this.#clock++;
    this.#pixelRatio = pixelRatio;
    const layers: Layer[] = [];
    for (const group of groups(entries, glass)) {
      if ("surface" in group) {
        layers.push({ kind: "glass", surface: group.surface });
        continue;
      }
      const [first] = group.items as [Item];
      const images = first.live
        ? [{ id: this.idOf(first.live), ...first.box, inset: 0 }]
        : first.frost
          ? [{ id: 0, ...first.box, inset: 0 }]
          : this.#tile(group);
      if (images.length === 0) continue;
      layers.push({
        kind: "images",
        space: place(first.space),
        opacity: first.opacity,
        only: first.only,
        except: first.except,
        front: first.front,
        content: first.content,
        clips: first.cuts
          .filter((cut) => alone(first) || cut.space !== first.space)
          .map(({ space, x, y, width, height, radius }) => ({
            space: place(space),
            x,
            y,
            width,
            height,
            radius,
          })),
        images,
        frost: first.frost,
      });
    }
    const unused: number[] = [];
    for (const [key, tile] of this.#tiles) {
      if (this.#clock - tile.used < keptFor) continue;
      unused.push(tile.id);
      this.#tiles.delete(key);
    }
    if (unused.length > 0) this.#post({ type: "drop", ids: unused });
    return layers;
  }

  #tile({ items, under }: Group): Placed[] {
    const { space } = items[0]!;
    const density = items[0]!.sharp ? this.#pixelRatio : Math.max(...under.map((it) => it.density));
    const size = Math.round(side * density) / density;
    const slackX = space.slackX / space.scaleX;
    const slackY = space.slackY / space.scaleY;
    const cells = new Set<string>();
    const cellAt = (value: number) => Math.floor(value / size);
    for (const { region } of under) {
      const { x, y, width, height } = space.into(region);
      for (let row = cellAt(y - slackY); row <= cellAt(y + height + slackY); row++)
        for (let column = cellAt(x - slackX); column <= cellAt(x + width + slackX); column++)
          cells.add(`${column} ${row}`);
    }
    const placed: Placed[] = [];
    for (const cell of cells) {
      const [column, row] = cell.split(" ").map(Number) as [number, number];
      const box = { x: column * size, y: row * size, width: size, height: size };
      let inside = items.filter(
        (item) =>
          overlaps(item.box, box) &&
          item.cuts.every((cut) => cut.space !== space || overlaps(cut, box)),
      );
      const cover = inside.findLastIndex((item) => item.solid && contains(item, box));
      if (cover > 0) inside = inside.slice(cover);
      if (inside.length === 0) continue;
      const flat = inside.length === 1 && inside[0]!.solid && contains(inside[0]!, box);
      const key = flat
        ? `flat ${inside[0]!.solid}`
        : `${cell} ${density} ${inside.map(hashOf).join(" ")}`;
      let tile = this.#tiles.get(key);
      if (!tile) {
        tile = { id: ++ids, used: 0 };
        this.#tiles.set(key, tile);
        const image = this.#draw(inside, box, density, flat ? 1 : Math.round(side * density));
        this.#post({ type: "image", id: tile.id, image, drawn: true }, [image]);
      }
      tile.used = this.#clock;
      placed.push({ id: tile.id, ...box, inset: flat ? 0 : 1 });
    }
    return placed;
  }

  #draw(items: readonly Item[], box: Box, density: number, texels: number): ImageBitmap {
    const size = texels === 1 ? 1 : texels + 2;
    if (!this.#canvas) {
      this.#canvas = new OffscreenCanvas(size, size);
      this.#context = this.#canvas.getContext("2d", { willReadFrequently: true })!;
    }
    const context = this.#context!;
    this.#canvas.width = this.#canvas.height = size;
    context.imageSmoothingQuality = "high";
    // One texel more on every side, so tiles meet without a seam.
    const edge = texels === 1 ? 0 : 1;
    for (const item of items) {
      context.setTransform(density, 0, 0, density, edge - box.x * density, edge - box.y * density);
      context.save();
      for (const cut of item.cuts) {
        if (cut.space !== item.space) continue;
        context.beginPath();
        context.roundRect(cut.x, cut.y, cut.width, cut.height, cut.radius);
        context.clip();
      }
      item.paint(context);
      context.restore();
    }
    return this.#canvas.transferToImageBitmap();
  }
}

/** Not drawn into a tile, but by the renderer. */
const alone = (item: Item) => Boolean(item.live ?? item.frost);

const contains = (item: Item, box: Box): boolean => {
  const holds = (outer: Box) =>
    outer.x <= box.x &&
    outer.y <= box.y &&
    outer.x + outer.width >= box.x + box.width &&
    outer.y + outer.height >= box.y + box.height;
  return (
    holds(item.box) &&
    item.cuts.every((cut) => cut.space !== item.space || (cut.radius === 0 && holds(cut)))
  );
};

const cutsKey = (item: Item, own: boolean): string =>
  item.cuts
    .filter((cut) => (cut.space === item.space) === own)
    .map((cut) => [cut.space.id, cut.x, cut.y, cut.width, cut.height, cut.radius].join())
    .join(";");

const hashes = new WeakMap<Item, string>();
function hashOf(item: Item): string {
  let hash = hashes.get(item);
  if (hash === undefined) hashes.set(item, (hash = digest(`${item.key}${cutsKey(item, true)}`)));
  return hash;
}

/** cyrb53, by bryc: 53 bits, enough to tell a page's items apart. */
function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Neighbours in paint order that move and fade together, without what no glass can show. */
function groups(
  entries: readonly (Item | GlassItem)[],
  glass: ReadonlyMap<number, TileGlass>,
): (Group | GlassItem)[] {
  const result: (Group | GlassItem)[] = [];
  const above: TileGlass[] = [];
  let last: { signature: string; group: Group } | undefined;
  for (const entry of entries.toReversed()) {
    if (entry.kind === "glass") {
      const surface = glass.get(entry.surface);
      if (!surface) continue;
      above.push(surface);
      result.push(entry);
      last = undefined;
      continue;
    }
    const { space } = entry;
    const box = space.outOf(entry.box);
    const near = {
      x: box.x - space.slackX,
      y: box.y - space.slackY,
      width: box.width + 2 * space.slackX,
      height: box.height + 2 * space.slackY,
    };
    const shown = above.some(
      ({ id, region }) =>
        id !== entry.except && (!entry.only || entry.only === id) && overlaps(region, near),
    );
    if (!shown) continue;
    const signature = `${space.id} ${entry.opacity} ${entry.only} ${entry.except} ${entry.front} ${entry.content} ${entry.sharp} ${cutsKey(entry, false)}`;
    if (last?.signature === signature && !alone(entry)) last.group.items.unshift(entry);
    else {
      const group = {
        items: [entry],
        under: above.filter(({ id }) => id !== entry.except && (!entry.only || entry.only === id)),
      };
      result.push(group);
      last = alone(entry) ? undefined : { signature, group };
    }
  }
  return result.reverse();
}
