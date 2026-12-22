/**
 * Choosing from a menu: by tapping a row, by sliding a finger from the button to it, by pointing,
 * or with the keyboard.
 */

import { byMouse, readsLeft } from "../motion/drag";
import { Flex, menuGive } from "../motion/flex";
import type { Point } from "../motion/flex";
import type { Engine } from "../scene/engine";
import type { Highlight } from "./highlight";
import { Bender } from "./press";

/** How a menu came to be opened. */
export interface Opening {
  readonly from?: PointerEvent | undefined;
  /** By key: the first row is lit at once. */
  readonly byKey?: boolean;
}

/** One menu, or a submenu over it. */
export interface Level {
  readonly host: HTMLElement;
  readonly list: HTMLElement;
  readonly highlight: Highlight;
  /** Of a submenu: the row it opened from, and what goes back there. */
  readonly row?: HTMLElement;
  readonly back?: () => void;
}

/** A finger moves this far before it counts as a drag. */
const slop = 10;
/** A finger rests this long before a row lights under it. */
const rests = 150;
/** Resting on a row with a submenu opens it. */
const opensAfter = 500;
/** Typing goes on with the same word within this time. */
const word = 700;

const rowsOf = (list: HTMLElement) => [
  ...list.querySelectorAll<HTMLElement>("[data-lg-row]:not([aria-disabled=true])"),
];

interface Press {
  readonly id: number;
  readonly from: Point;
  /** It opened the menu, and hasn't chosen anything until it moves. */
  readonly opened: boolean;
  readonly flex: Flex | undefined;
  readonly toLocal: (event: PointerEvent) => Point;
  moved: boolean;
  lit: boolean;
  /** The row that just opened or closed a submenu, until the finger leaves it. */
  skip: HTMLElement | null | undefined;
}

export class Picker {
  readonly #engine: Engine;
  readonly #close: () => void;
  readonly #levels: Level[] = [];
  readonly #abort = new AbortController();
  #row: HTMLElement | null = null;
  #press: Press | undefined;
  /** Whether a key was the last to be used. */
  keyed = false;
  #wait = 0;
  #typed = "";
  #typedAt = 0;

  constructor(engine: Engine, layer: HTMLElement, close: () => void) {
    this.#engine = engine;
    this.#close = close;
    const { signal } = this.#abort;
    layer.addEventListener("pointerdown", (event) => this.#down(event), { signal });
    // A finger scrolls a list that is too long, unless it rested on a row first. Otherwise it
    // slides from row to row.
    layer.addEventListener(
      "touchmove",
      (event) => {
        const list = this.#top?.list;
        const scrolls = list && list.scrollHeight > list.clientHeight;
        if (this.#press && (this.#press.lit || !scrolls) && event.cancelable)
          event.preventDefault();
      },
      { signal, passive: false },
    );
    layer.addEventListener("keydown", (event) => this.#key(event), { signal });
    layer.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
    window.addEventListener("pointermove", (event) => this.#move(event), { signal });
    window.addEventListener("pointerup", (event) => this.#up(event), { signal });
    window.addEventListener("pointercancel", (event) => this.#cancel(event), { signal });
  }

  get #top(): Level | undefined {
    return this.#levels.at(-1);
  }

  /** Adds a menu over the ones there are. Returns what takes it away again. */
  add(level: Level, { from, byKey = !from && this.keyed }: Opening = {}): () => void {
    this.keyed = byKey;
    this.light(null);
    this.#levels.push(level);
    if (from)
      this.#press = {
        id: from.pointerId,
        from: { x: from.clientX, y: from.clientY },
        opened: true,
        flex: undefined,
        toLocal: () => ({ x: 0, y: 0 }),
        moved: false,
        lit: false,
        skip: undefined,
      };
    else if (this.#press) this.#press.skip = null;
    // The first row of a submenu is its title.
    if (byKey) this.light(rowsOf(level.list)[level.row ? 1 : 0] ?? null);
    else level.host.focus({ preventScroll: true });
    return () => {
      this.light(null);
      this.#levels.splice(this.#levels.indexOf(level), 1);
      this.#top?.host.focus({ preventScroll: true });
      if (this.keyed) this.light(level.row ?? null);
      if (this.#press) this.#press.skip = null;
    };
  }

  /** Lights a row, or none. */
  light(row: HTMLElement | null): void {
    if (row === this.#row) return;
    this.#row?.removeAttribute("data-highlighted");
    row?.setAttribute("data-highlighted", "");
    this.#row = row;
    this.#top?.highlight.to(row);
    if (row) row.focus({ preventScroll: true });
    else this.#top?.host.focus({ preventScroll: true });
    this.#rest();
  }

  /** Waits on a lit row that leads somewhere, while it is held. */
  #rest(): void {
    clearTimeout(this.#wait);
    const row = this.#row;
    if (!this.#press || !row?.hasAttribute("data-lg-leads")) return;
    this.#wait = window.setTimeout(() => row.click(), opensAfter);
  }

  #rowAt({ clientX, clientY }: PointerEvent): HTMLElement | null {
    const list = this.#top?.list;
    const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-lg-row]");
    return row && list?.contains(row) && row.ariaDisabled !== "true" ? row : null;
  }

  #down(event: PointerEvent): void {
    this.keyed = false;
    const target = event.target as Element;
    const top = this.#top;
    if (!top || this.#press) return;
    if (!top.host.contains(target)) {
      swallowClick();
      if (top.back && this.#levels.some(({ host }) => host.contains(target))) top.back();
      else this.#close();
      return;
    }
    const row = this.#rowAt(event);
    // A slider or a field of the app's own in the menu does its own thing.
    if (!row && target.closest("button, input, textarea, select, a, [role=slider], [role=switch]"))
      return;
    const { host } = top;
    const rect = host.getBoundingClientRect();
    const toLocal = ({ clientX, clientY }: PointerEvent) => ({
      x: clientX - rect.x,
      y: clientY - rect.y,
    });
    const flex = new Flex();
    const { width, height } = rect;
    flex.press(toLocal(event), width, height, byMouse(event), menuGive(width, height));
    this.#bend(host, flex);
    const press: Press = {
      id: event.pointerId,
      from: { x: event.clientX, y: event.clientY },
      opened: false,
      flex,
      toLocal,
      moved: false,
      lit: event.pointerType === "mouse",
      skip: undefined,
    };
    this.#press = press;
    if (press.lit) this.light(row);
    else
      this.#wait = window.setTimeout(() => {
        press.lit = true;
        this.light(row);
      }, rests);
  }

  #bend(host: HTMLElement, flex: Flex): void {
    const bender = new Bender(host);
    const surface = this.#engine.surfaceOf(host);
    this.#engine.animate((dt) => {
      const moving = flex.step(dt);
      bender.apply(flex);
      if (surface) surface.glow = flex.light;
      return moving || flex.held;
    });
  }

  #move(event: PointerEvent): void {
    const press = this.#press;
    if (!press) {
      if (event.pointerType === "mouse") this.light(this.#rowAt(event));
      return;
    }
    if (event.pointerId !== press.id) return;
    press.flex?.move(press.toLocal(event));
    const far = Math.max(
      Math.abs(event.clientX - press.from.x),
      Math.abs(event.clientY - press.from.y),
    );
    if (far >= slop) press.moved = press.lit = true;
    if (press.opened && !press.moved && event.pointerType !== "mouse") return;
    if (press.lit) this.light(this.#under(press, event));
  }

  #under(press: Press, event: PointerEvent): HTMLElement | null {
    const row = this.#rowAt(event);
    if (press.skip === null) press.skip = row ?? undefined;
    if (press.skip === row) return null;
    press.skip = undefined;
    return row;
  }

  #up(event: PointerEvent): void {
    const press = this.#press;
    if (!press || event.pointerId !== press.id) return;
    const row = press.opened && !press.moved ? null : this.#under(press, event);
    this.#cancel(event);
    swallowClick();
    if (row) this.#choose(row, event);
  }

  #cancel(event: PointerEvent): void {
    if (event.pointerId !== this.#press?.id) return;
    this.#press.flex?.release();
    this.#press = undefined;
    clearTimeout(this.#wait);
    if (event.pointerType !== "mouse") this.light(null);
  }

  #choose(
    row: HTMLElement,
    { metaKey, ctrlKey, shiftKey, altKey }: MouseEvent | KeyboardEvent,
  ): void {
    const keys = { metaKey, ctrlKey, shiftKey, altKey };
    row.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, view: window, ...keys }),
    );
  }

  #key(event: KeyboardEvent): void {
    const { key } = event;
    const top = this.#top;
    if (!top) return;
    this.keyed = true;
    const [into, back] = readsLeft(top.list)
      ? ["ArrowLeft", "ArrowRight"]
      : ["ArrowRight", "ArrowLeft"];
    const typing = (event.target as Element).closest("input, textarea, select, [role=slider]");
    const rows = rowsOf(top.list);
    const at = this.#row ? rows.indexOf(this.#row) : -1;
    const go = (index: number) => {
      const row = rows[(index + rows.length) % rows.length] ?? null;
      this.light(row);
      row?.scrollIntoView({ block: "nearest" });
    };
    if (key === "Escape") {
      if (top.back) top.back();
      else this.#close();
    } else if (key === "Tab") this.#close();
    else if (typing) return;
    else if (key === "ArrowDown") go(at + 1);
    else if (key === "ArrowUp") go(at < 0 ? -1 : at - 1);
    else if (key === "Home") go(0);
    else if (key === "End") go(-1);
    else if (key === back) top.back?.();
    else if (key === "Enter" || key === into || (key === " " && !this.#typed)) {
      if (this.#row && (key !== into || this.#row.hasAttribute("data-lg-leads")))
        this.#choose(this.#row, event);
    } else if (key.length === 1 && !event.metaKey && !event.ctrlKey) {
      if (event.timeStamp - this.#typedAt > word) this.#typed = "";
      this.#typedAt = event.timeStamp;
      this.#typed += key.toLowerCase();
      const found = [...rows.slice(at + (this.#typed.length > 1 ? 0 : 1)), ...rows].find((row) =>
        (row.ariaLabel ?? row.textContent).trim().toLowerCase().startsWith(this.#typed),
      );
      if (found) go(rows.indexOf(found));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  remove(): void {
    this.#abort.abort();
    clearTimeout(this.#wait);
  }
}

/** Takes the click a browser makes of a press that a menu has answered already. */
function swallowClick(): void {
  const armed = new AbortController();
  const abort = () => armed.abort();
  const options = { capture: true, signal: armed.signal };
  addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      abort();
    },
    options,
  );
  addEventListener("pointerdown", abort, options);
  addEventListener("keydown", abort, options);
}

/** Opens a menu when its button is pressed: at once by mouse, after a moment's rest by finger. */
export function opensOnPress(button: HTMLElement, open: (how: Opening) => void): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  let waiting: { event: PointerEvent; timer: number } | undefined;
  let holds = false;
  const stop = () => {
    clearTimeout(waiting?.timer);
    waiting = undefined;
  };
  const off = () => button.matches(":disabled, [aria-disabled=true]");
  button.addEventListener(
    "pointerdown",
    (event) => {
      holds = false;
      if (event.button !== 0 || off()) return;
      const go = () => {
        stop();
        holds = true;
        swallowClick();
        open({ from: event });
      };
      if (event.pointerType === "mouse") go();
      else waiting = { event, timer: window.setTimeout(go, rests) };
    },
    { signal },
  );
  // The press goes on in the menu, so it mustn't take the focus back to the button.
  button.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  window.addEventListener(
    "pointermove",
    ({ pointerId, clientX, clientY }) => {
      if (!waiting || pointerId !== waiting.event.pointerId) return;
      const { clientX: x, clientY: y } = waiting.event;
      if (Math.max(Math.abs(clientX - x), Math.abs(clientY - y)) > slop) stop();
    },
    { signal },
  );
  window.addEventListener("pointercancel", stop, { signal });
  button.addEventListener(
    "pointerup",
    () => {
      if (!waiting) return;
      stop();
      swallowClick();
      open({});
    },
    { signal },
  );
  // Once the menu is open, the finger is the menu's: it doesn't scroll the page.
  button.addEventListener("touchmove", (event) => holds && event.preventDefault(), {
    signal,
    passive: false,
  });
  button.addEventListener(
    "click",
    (event) => {
      if (event.detail === 0 && !off()) open({ byKey: true });
    },
    { signal },
  );
  button.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "ArrowDown" || off()) return;
      event.preventDefault();
      open({ byKey: true });
    },
    { signal },
  );
  return () => {
    stop();
    abort.abort();
  };
}

/** A finger rests this long before a context menu opens. */
const longPress = 500;

/** Opens a context menu on a right-click, a long press or the menu key. */
export function opensOnHold(
  area: HTMLElement,
  ignores: (target: Element) => boolean,
  open: (at: Point, how: Opening) => void,
): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  let waiting: { event: PointerEvent; timer: number } | undefined;
  let holds = false;
  let last: PointerEvent | undefined;
  const stop = () => {
    clearTimeout(waiting?.timer);
    waiting = undefined;
  };
  area.addEventListener(
    "pointerdown",
    (event) => {
      holds = false;
      last = event;
      if (event.pointerType === "mouse" || !event.isPrimary || ignores(event.target as Element))
        return;
      const go = () => {
        stop();
        holds = true;
        swallowClick();
        open({ x: event.clientX, y: event.clientY }, { from: event });
      };
      waiting = { event, timer: window.setTimeout(go, longPress) };
    },
    { signal },
  );
  window.addEventListener(
    "pointermove",
    ({ pointerId, clientX, clientY }) => {
      if (!waiting || pointerId !== waiting.event.pointerId) return;
      const { clientX: x, clientY: y } = waiting.event;
      if (Math.max(Math.abs(clientX - x), Math.abs(clientY - y)) > slop) stop();
    },
    { signal },
  );
  for (const type of ["pointerup", "pointercancel"] as const)
    window.addEventListener(type, stop, { signal });
  area.addEventListener("touchmove", (event) => holds && event.preventDefault(), {
    signal,
    passive: false,
  });
  area.addEventListener(
    "contextmenu",
    (event) => {
      if (event.defaultPrevented || ignores(event.target as Element)) return;
      event.preventDefault();
      event.stopPropagation();
      // Android asks for one at the end of a long press, too.
      if (waiting || holds) return;
      const byKey = event.button !== 2 && !event.ctrlKey;
      const rect = (event.target as Element).getBoundingClientRect();
      if (byKey) open({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, { byKey });
      else open({ x: event.clientX, y: event.clientY }, { from: last });
    },
    { signal },
  );
  return () => {
    stop();
    abort.abort();
  };
}
