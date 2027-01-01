/**
 * The page's coordinate systems. Everything is drawn once, in the space it lives in: the
 * document, a scroller's content, or an element that moves by itself. Scrolling and moving then
 * only change where a space is.
 */

import type { Box } from "./css";

let count = 0;

export class Space {
  readonly id = ++count;
  /** Where its zero is on screen, and screen pixels per pixel of its own. */
  x = 0;
  y = 0;
  scaleX = 1;
  scaleY = 1;
  opacity = 1;
  /** How far it may scroll before what comes into view must be drawn. */
  slackX = 0;
  slackY = 0;
  /** It moves or fades by itself, so its opacity is read along with its place. */
  moving = false;
  outer: Space | undefined;
  /** Turned, so its size on screen doesn't tell its scale. */
  turned = false;
  /** Where it was when the page was last drawn. */
  drawnX = 0;
  drawnY = 0;
  drawnScaleX = 1;
  drawnScaleY = 1;
  readonly element: Element;
  readonly #scrolls: boolean;

  constructor(element: Element, scrolls: boolean) {
    this.element = element;
    this.#scrolls = scrolls;
  }

  /** Whether its pixels are its element's own, before any scaling. */
  get own(): boolean {
    return this.element instanceof HTMLElement && !this.turned;
  }

  measure(): void {
    const { element } = this;
    const rect = element.getBoundingClientRect();
    const scale = (shown: number, laid: number) =>
      laid > 0 && Math.abs(laid - shown) > 0.5 ? shown / laid : 1;
    if (this.own) {
      this.scaleX = scale(rect.width, (element as HTMLElement).offsetWidth);
      this.scaleY = scale(rect.height, (element as HTMLElement).offsetHeight);
    }
    this.x = rect.x;
    this.y = rect.y;
    if (this.#scrolls && element !== document.documentElement) {
      this.x += (element.clientLeft - element.scrollLeft) * this.scaleX;
      this.y += (element.clientTop - element.scrollTop) * this.scaleY;
    }
    this.opacity =
      (this.outer?.opacity ?? 1) * (this.moving ? Number(getComputedStyle(element).opacity) : 1);
  }

  into(box: Box): Box {
    return {
      x: (box.x - this.x) / this.scaleX,
      y: (box.y - this.y) / this.scaleY,
      width: box.width / this.scaleX,
      height: box.height / this.scaleY,
    };
  }

  outOf(box: Box): Box {
    return {
      x: box.x * this.scaleX + this.x,
      y: box.y * this.scaleY + this.y,
      width: box.width * this.scaleX,
      height: box.height * this.scaleY,
    };
  }

  /**
   * Whether it went so far that content without a drawing may be in view, or grew so much that
   * what is in it was measured too small to be exact.
   */
  get strayed(): boolean {
    if (this.scaleX > 2 * this.drawnScaleX || this.scaleY > 2 * this.drawnScaleY) return true;
    const far = (moved: number, slack: number) => Math.abs(moved) > Math.max(1, slack - 96);
    return this.#scrolls || this.moving
      ? far(this.x - this.drawnX, this.slackX) || far(this.y - this.drawnY, this.slackY)
      : false;
  }
}

/** Drawn beyond what is in view, on an axis that scrolls. */
const slack = 384;
/** An element's `position` when none of its descendants can be anywhere else than around it. */
interface Overhang {
  readonly width: number;
  readonly height: number;
  /** How far descendants stick out, clockwise from the top; null when it can't be known. */
  readonly out: readonly [number, number, number, number] | null;
}

export class SpaceMap {
  /** Elements known to move by themselves: pills, panels, and whatever is animating. */
  readonly moving = new Set<Element>();
  #used = new Set<Space>();
  readonly #own = new WeakMap<Element, Space>();
  readonly #content = new WeakMap<Element, Space>();
  #overhang = new WeakMap<Element, Overhang>();

  /** The spaces the last walk ran into. */
  get used(): ReadonlySet<Space> {
    return this.#used;
  }

  begin(): void {
    this.#used = new Set();
  }

  root(): Space {
    const element = document.documentElement;
    const space = this.#use(this.#content, element, true, undefined, false);
    space.slackX = element.scrollWidth > element.clientWidth ? slack : 0;
    space.slackY = element.scrollHeight > element.clientHeight ? slack : 0;
    return space;
  }

  /** The space an element is drawn in. */
  of(element: Element, style: CSSStyleDeclaration, outer: Space, turned: boolean): Space {
    const moving = this.moving.has(element);
    if (!moving && style.position !== "fixed" && style.position !== "sticky") return outer;
    const space = this.#use(this.#own, element, false, outer, turned, moving);
    const fixed = style.position === "fixed" && !moving;
    space.slackX = fixed ? 0 : outer.slackX + (moving ? slack : 0);
    space.slackY = fixed ? 0 : outer.slackY + (moving ? slack : 0);
    return space;
  }

  /** The space of what is in an element, if it scrolls. */
  content(element: Element, style: CSSStyleDeclaration, outer: Space, turned: boolean): Space {
    const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";
    const x = scrolls(style.overflowX) && element.scrollWidth > element.clientWidth;
    const y = scrolls(style.overflowY) && element.scrollHeight > element.clientHeight;
    if ((!x && !y) || element === document.documentElement || element === document.scrollingElement)
      return outer;
    const space = this.#use(this.#content, element, true, outer, turned);
    space.slackX = outer.slackX + (x ? slack : 0);
    space.slackY = outer.slackY + (y ? slack : 0);
    return space;
  }

  #use(
    from: WeakMap<Element, Space>,
    element: Element,
    scrolls: boolean,
    outer: Space | undefined,
    turned: boolean,
    moving = false,
  ): Space {
    let space = from.get(element);
    if (!space) {
      space = new Space(element, scrolls);
      from.set(element, space);
    }
    space.moving = moving;
    space.turned = turned;
    space.outer = outer;
    space.measure();
    space.drawnX = space.x;
    space.drawnY = space.y;
    space.drawnScaleX = space.scaleX;
    space.drawnScaleY = space.scaleY;
    this.#used.add(space);
    return space;
  }

  /** The box around an element and all that is in it, or null when that can't be known. */
  reachOf(element: Element, rect: Box): Box | null {
    const out = this.#overhangOf(element, rect);
    return out && around(rect, out);
  }

  /** The same for an element that moves by itself, where it is now. */
  spanOf(element: Element, rect: Box): Box | null {
    if (element.childElementCount === 0) return rect;
    const out = this.#sum(element, rect, true);
    return out && around(rect, out);
  }

  /** The space of an element that moves by itself, once the page was drawn with it. */
  spaceOf(element: Element): Space | undefined {
    return this.#own.get(element);
  }

  /** Forgets what is known about an element that changed, and all it is in. */
  forget(node: Node | null): void {
    for (let at = node; at; at = at.parentNode ?? (at instanceof ShadowRoot ? at.host : null))
      if (at instanceof Element) this.#overhang.delete(at);
  }

  forgetAll(): void {
    this.#overhang = new WeakMap();
  }

  #overhangOf(element: Element, rect: Box): Overhang["out"] {
    const known = this.#overhang.get(element);
    if (known && known.width === rect.width && known.height === rect.height) return known.out;
    const out = this.#sum(element, rect);
    this.#overhang.set(element, { width: rect.width, height: rect.height, out });
    return out;
  }

  /** `itself` is for one that moves, but whose own place is known. */
  #sum(element: Element, rect: Box, itself = false): Overhang["out"] {
    const nothing = [0, 0, 0, 0] as const;
    const style = getComputedStyle(element);
    if (
      style.display === "none" ||
      element instanceof SVGElement ||
      element instanceof HTMLCanvasElement
    )
      return nothing;
    // These move without the elements around them.
    if (style.display === "contents") return null;
    if (!itself && (style.position === "fixed" || this.moving.has(element))) return null;
    if (style.overflowX !== "visible" && style.overflowY !== "visible") return nothing;
    let [top, right, bottom, left] = [0, 0, 0, 0];
    if (element instanceof HTMLElement) {
      right = Math.max(0, element.scrollWidth - element.clientWidth);
      bottom = Math.max(0, element.scrollHeight - element.clientHeight);
    }
    let known = true;
    for (const child of (element.shadowRoot ?? element).children) {
      const inner = child.getBoundingClientRect();
      const out = this.#overhangOf(child, inner);
      if (!out) {
        known = false;
        continue;
      }
      if (inner.width === 0 && inner.height === 0) continue;
      top = Math.max(top, rect.y - inner.y + out[0]);
      right = Math.max(right, inner.right - rect.x - rect.width + out[1]);
      bottom = Math.max(bottom, inner.bottom - rect.y - rect.height + out[2]);
      left = Math.max(left, rect.x - inner.x + out[3]);
    }
    return known ? [top, right, bottom, left] : null;
  }
}

const around = (rect: Box, [top, right, bottom, left]: NonNullable<Overhang["out"]>): Box => ({
  x: rect.x - left,
  y: rect.y - top,
  width: rect.width + left + right,
  height: rect.height + top + bottom,
});
