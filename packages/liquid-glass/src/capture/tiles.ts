/**
 * Turns what the page paints into the renderer's layers. Each layer is cut into tiles, and a tile
 * is known by what is painted in it: the same content is never drawn twice, wherever it went.
 */

import { overlaps } from "./css";
import type { Box } from "./css";
import { newId } from "./live";
import type { Live } from "./live";
import type { Glass, GlassItem, Item, Paint } from "./walk";
import type { Layer, Placed } from "../render/page";
import type { Renderer } from "../render/renderer";
import type { Space } from "./spaces";

export interface TileGlass extends Glass {
  /** Texels per pixel it needs of the page. Glass that needs as many shares its tiles. */
  readonly density: number;
}

interface Above extends TileGlass {
  readonly space: Space;
}

interface Group {
  readonly items: Item[];
  /** The glass above it. */
  readonly under: Above[];
}

interface Tile {
  readonly id: number;
  used: number;
}

/** Texels across. A lens needs many for a small part of the page, frosted glass few for a large. */
const side = 384;
/** Tiles nothing shows any more are kept for this many draws, for when they scroll back. */
const keptFor = 30;

export class Tiles {
  readonly #renderer: Renderer;
  readonly #tiles = new Map<string, Tile>();
  readonly #live: Live;
  readonly #context: Paint = new OffscreenCanvas(side + 2, side + 2).getContext("2d", {
    willReadFrequently: true,
  })!;
  #clock = 0;
  #pixelRatio = 1;

  constructor(renderer: Renderer, live: Live) {
    this.#renderer = renderer;
    this.#context.imageSmoothingQuality = "high";
    this.#live = live;
  }

  /** The renderer lost its pictures. */
  reset(): void {
    this.#tiles.clear();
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
        const { density } = glass.get(group.surface)!;
        layers.push({ kind: "glass", surface: group.surface, density });
        continue;
      }
      const [first] = group.items as [Item];
      const images = first.live
        ? [{ id: this.#live.idOf(first.live), ...first.box, inset: 0, density: 0 }]
        : first.frost
          ? [{ id: 0, ...first.box, inset: 0, density: 0 }]
          : this.#tiled(group);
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
    for (const [key, tile] of this.#tiles) {
      if (this.#clock - tile.used < keptFor) continue;
      this.#renderer.dropImage(tile.id);
      this.#tiles.delete(key);
    }
    return layers;
  }

  #tiled({ items, under }: Group): Placed[] {
    if (items[0]!.front) return this.#tile(items, under, this.#pixelRatio, 0);
    return [...Map.groupBy(under, (it) => it.density)].flatMap(([density, those]) =>
      this.#tile(items, those, density, density),
    );
  }

  /** What `under` shows of these. Only glass of that density gets to see it, or any if it is 0. */
  #tile(
    items: readonly Item[],
    under: readonly Above[],
    density: number,
    shownAt: number,
  ): Placed[] {
    const { space } = items[0]!;
    const size = side / density;
    const cells = new Set<string>();
    const cellAt = (value: number) => Math.floor(value / size);
    // Never further than there is something: on screen, what is scaled to nearly nothing is all of
    // an endless plane.
    const { left, top, right, bottom } = around(items);
    for (const { region, space: own } of under) {
      const { x, y, width, height } = space.into(region);
      // What scrolls along with the glass stays where it is behind it.
      const slackX = own === space ? 0 : space.slackX / space.scaleX;
      const slackY = own === space ? 0 : space.slackY / space.scaleY;
      const [firstRow, lastRow] = [
        cellAt(Math.max(top, y - slackY)),
        cellAt(Math.min(bottom, y + height + slackY)),
      ];
      const [first, last] = [
        cellAt(Math.max(left, x - slackX)),
        cellAt(Math.min(right, x + width + slackX)),
      ];
      for (let row = firstRow; row <= lastRow; row++)
        for (let column = first; column <= last; column++) cells.add(`${column} ${row}`);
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
      const flat = inside.length === 1 && !!inside[0]!.solid && contains(inside[0]!, box);
      const key = flat
        ? `flat ${inside[0]!.solid}`
        : `${cell} ${density} ${inside.map(hashOf).join(" ")}`;
      const drawn = flat ? box : trimmed(box, around(inside), density);
      let tile = this.#tiles.get(key);
      if (!tile) {
        tile = { id: newId(), used: 0 };
        this.#tiles.set(key, tile);
        this.#draw(tile.id, inside, drawn, density, flat);
      }
      tile.used = this.#clock;
      placed.push({ id: tile.id, ...drawn, inset: flat ? 0 : 1, density: shownAt });
    }
    return placed;
  }

  /** Draws one tile; `flat` is one colour all over, which takes a single texel. */
  #draw(id: number, items: readonly Item[], box: Box, density: number, flat: boolean): void {
    const context = this.#context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, side + 2, side + 2);
    // One texel more on every side, so tiles meet without a seam.
    const edge = flat ? 0 : 1;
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
    const across = (length: number) => (flat ? 1 : Math.round(length * density) + 2);
    this.#renderer.setImage(id, context.canvas, across(box.width), across(box.height));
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

/** The sides of what is drawn. */
const around = (items: readonly Item[]) => ({
  left: Math.min(...items.map(({ box }) => box.x)),
  top: Math.min(...items.map(({ box }) => box.y)),
  right: Math.max(...items.map(({ box }) => box.x + box.width)),
  bottom: Math.max(...items.map(({ box }) => box.y + box.height)),
});

/** A tile without its empty sides, in whole texels. */
function trimmed(box: Box, to: ReturnType<typeof around>, density: number): Box {
  const texels = (length: number) => Math.min(side, Math.max(0, length * density));
  const left = Math.floor(texels(to.left - box.x)) / density;
  const top = Math.floor(texels(to.top - box.y)) / density;
  const right = Math.ceil(texels(to.right - box.x)) / density;
  const bottom = Math.ceil(texels(to.bottom - box.y)) / density;
  return { x: box.x + left, y: box.y + top, width: right - left, height: bottom - top };
}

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
  const above: Above[] = [];
  let last: { signature: string; group: Group } | undefined;
  for (const entry of entries.toReversed()) {
    if (entry.kind === "glass") {
      const surface = glass.get(entry.surface);
      if (!surface) continue;
      above.push({ ...surface, space: entry.space });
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
    const signature = `${space.id} ${entry.opacity} ${entry.only} ${entry.except} ${entry.front} ${entry.content} ${cutsKey(entry, false)}`;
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
