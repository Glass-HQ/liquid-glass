/** Puts a menu on screen: where it goes, and which way it opens. */

import { readsLeft } from "../motion/drag";
import type { Point } from "../motion/flex";
import type { Box } from "../optics/area";
import type { Engine } from "../scene/engine";
import type { Surface } from "../scene/surface";
import { boxOf } from "../scene/surface";
import { Morph } from "./morph";
import { Growing, Unfolding } from "./panel";
import { glassOf, sourceOf } from "./pieces";
import type { Source } from "./pieces";

/** Which edge of its button a menu keeps to. `auto` goes by the side of the screen it is on. */
export type MenuAlign = "auto" | "start" | "center" | "end";

const edge = 8;

export interface MenuParts {
  readonly host: HTMLElement;
  readonly list: HTMLElement;
  readonly surface: Surface;
}

/** Its corners are its element's. */
const cornerOf = (host: HTMLElement) => Number.parseFloat(getComputedStyle(host).borderRadius);

const within = (at: number, size: number, room: number) =>
  Math.max(edge, Math.min(at, room - edge - size));

function put(host: HTMLElement, x: number, y: number): Box {
  const box = { x, y, width: host.offsetWidth, height: host.offsetHeight };
  host.style.left = `${x}px`;
  host.style.top = `${y}px`;
  return box;
}

/** A menu that opens from a button, which it covers, or at a point. */
export class MenuPresence {
  readonly #engine: Engine;
  readonly #parts: MenuParts;
  #from: HTMLElement | Point | undefined;
  readonly #align: MenuAlign;
  readonly #undrive: readonly (() => void)[];
  #morph: Morph | undefined;
  #growing: Growing | undefined;
  /** The side it hangs from, 0 left to 1 right. */
  side = 0.5;
  #opening = false;

  constructor(engine: Engine, parts: MenuParts, align: MenuAlign) {
    this.#engine = engine;
    this.#parts = parts;
    this.#align = align;
    this.#undrive = [engine.drive(parts.host), engine.drive(parts.list)];
  }

  open(from: HTMLElement | Point): void {
    this.#opening = true;
    if (this.#morph && from === this.#from) {
      this.#morph.open();
      return;
    }
    this.#from = from;
    const { host, surface, list } = this.#parts;
    const radius = cornerOf(host);
    this.#morph?.remove();
    if (from instanceof HTMLElement) {
      const source = sourceOf(this.#engine, from);
      const box = this.#placeOver(from, source);
      this.#morph = new Morph(this.#engine, { surface, list, source, radius }, box);
      this.#morph.open();
    } else {
      const box = this.#placeAt(from);
      this.#growing = new Growing(this.#engine, surface, list, box, from, radius);
      this.#growing.open();
    }
  }

  #placeAt({ x, y }: Point): Box {
    const { host } = this.#parts;
    const { offsetWidth: width, offsetHeight: height } = host;
    this.side = 0;
    return put(host, within(x + 2, width, innerWidth), within(y, height, innerHeight));
  }

  #placeOver(from: HTMLElement, source: Source): Box {
    const { host } = this.#parts;
    const { offsetWidth: width, offsetHeight: height } = host;
    const button = boxOf(from);
    const glass = glassOf(source);
    const middle = glass.x + glass.width / 2;
    const rtl = readsLeft(from);
    const off = middle - innerWidth / 2;
    const dead = Math.max(innerWidth * 0.05, 2);
    this.side =
      this.#align === "center"
        ? 0.5
        : this.#align === "auto"
          ? off > dead
            ? 1
            : off < -dead
              ? 0
              : 0.5
          : (this.#align === "end") === rtl
            ? 0
            : 1;
    const along = (box: Box, side: number) => box.x + (box.width - width) * side;
    let x = along(glass, this.side);
    if (glass.width > width && source.faces[0] !== from) {
      // In the middle of its button, as far as the bar goes.
      const wanted = along(button, this.#align === "auto" ? 0.5 : this.side);
      x = Math.max(glass.x, Math.min(wanted, glass.x + glass.width - width));
    }
    const down = glass.y + glass.height / 2 <= innerHeight / 2;
    const y = down ? glass.y : glass.y + glass.height - height;
    return put(host, within(x, width, innerWidth), within(y, height, innerHeight));
  }

  /** Moves back inside the window after its content changed. */
  fit(): void {
    if (!this.#opening) return;
    const { host } = this.#parts;
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = host;
    const box = put(
      host,
      within(offsetLeft, offsetWidth, innerWidth),
      within(offsetTop, offsetHeight, innerHeight),
    );
    this.#morph?.resize(box);
    this.#growing?.resize(box);
  }

  close(done: () => void): void {
    this.#opening = false;
    const {
      offsetLeft: x,
      offsetTop: y,
      offsetWidth: width,
      offsetHeight: height,
    } = this.#parts.host;
    this.#morph?.close(done, { x, y, width, height });
    this.#growing?.close(done);
  }

  remove(): void {
    this.#morph?.remove();
    for (const undo of this.#undrive) undo();
  }
}

/** A submenu, which opens over the menu it is in, its title over the row it came from. */
export class SubmenuPresence {
  readonly #unfolding: Unfolding;
  readonly #undrive: readonly (() => void)[];
  readonly #row: HTMLElement;

  constructor(
    engine: Engine,
    { host, list, surface }: MenuParts,
    row: HTMLElement,
    title: HTMLElement,
    parent: { readonly host: HTMLElement; readonly list: HTMLElement; readonly side: number },
  ) {
    const under = boxOf(parent.host);
    const from = boxOf(row);
    // It is the same menu, a level further: as wide, with text and rows of the same size.
    host.style.width = `${under.width}px`;
    const same = getComputedStyle(parent.host);
    host.style.setProperty("--lg-menu-font", same.fontSize);
    for (const name of ["--row", "--around", "--lg-menu-corner"])
      host.style.setProperty(name, same.getPropertyValue(name));
    // The title is laid out as the row is, whatever the rows under it make room for.
    for (const name of ["--lead", "--indent"])
      title.style.setProperty(name, getComputedStyle(row).getPropertyValue(name));
    const sunk = under.y + (from.y - under.y) * 0.97;
    const y = within(sunk - title.offsetTop, host.offsetHeight, innerHeight);
    const box = put(host, under.x, y);
    this.#undrive = [engine.drive(host), engine.drive(list)];
    this.#unfolding = new Unfolding(
      engine,
      surface,
      list,
      box,
      from,
      title,
      parent,
      cornerOf(host),
    );
    // Its title takes the place of the row.
    this.#row = row;
    row.setAttribute("data-lg-open", "");
  }

  open(): void {
    this.#unfolding.open();
  }

  /** Folds back into its row, or fades away with the whole menu. */
  close(done: () => void, whole: boolean): void {
    if (whole) this.#unfolding.vanish(done);
    else this.#unfolding.close(done);
  }

  remove(): void {
    this.#row.removeAttribute("data-lg-open");
    for (const undo of this.#undrive) undo();
  }
}
