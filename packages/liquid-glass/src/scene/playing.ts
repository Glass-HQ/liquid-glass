/**
 * What the browser animates by itself. The page tells nothing of it while it plays, so glass has to
 * look for as long as it can show it, and only for that long: a spinner in another corner of the page
 * turns without waking any glass.
 */

import { px } from "../capture/css";
import type { Box } from "../capture/css";
import type { SpaceMap } from "../capture/spaces";

/** What moves and fades an element as a whole: following it is enough. */
const follows = /^(transform|translate|scale|opacity)$/;
/** What changes how an element looks, and nothing's place. */
const paints =
  /Color$|^(opacity|color|background.*|boxShadow|fill.*|stroke.*|clipPath|mask.*|webkitMask.*|visibility)$/;
/** What moves an element, and nothing around it. */
const moves = /^(transform|translate|scale|rotate)$/;
/** Pixels a shadow or an outline may reach. */
const bleed = 64;
/** What every keyframe has besides its properties. */
const timing = /^(offset|computedOffset|easing|composite)$/;

/** Where a keyframe has its element, from where it is laid out. */
interface Pose {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly turned: boolean;
}

/** One animation of an element, as far as glass is concerned. */
export interface Played {
  readonly animation: Animation;
  /** What is followed or drawn again: the element, or the drawing it is a part of. */
  readonly element: Element;
  /** It only slides, grows or fades. */
  readonly followed: boolean;
  readonly frames: readonly ComputedKeyframe[];
  /**
   * Its keyframes' properties, to tell whether something came of the time that went by. None if it
   * animates custom properties, which browsers leave out of the keyframes they give.
   */
  readonly names: readonly string[];
  /** Nobody can tell where it goes, or what it pushes around. */
  readonly loose: boolean;
  /** Viewport pixels it may get away from where it is now, and paint outside of it. */
  readonly far: number;
  /** Glass that it moves along. */
  readonly holds: boolean;
}

export class Playing {
  readonly #spaces: SpaceMap;
  /** Called when one ends that says so to nobody else. */
  readonly #ended: () => void;
  readonly #known = new WeakSet<Animation>();
  #all: Played[] = [];

  constructor(spaces: SpaceMap, ended: () => void) {
    this.#spaces = spaces;
    this.#ended = ended;
  }

  /** Looks again for what plays, after something that may have started or changed it. */
  scan(hosts: readonly Element[]): void {
    this.#all = [];
    for (const animation of document.getAnimations()) {
      const { effect, timeline } = animation;
      if (animation.playState !== "running" || !(effect instanceof KeyframeEffect)) continue;
      const { target } = effect;
      if (!target || effect.pseudoElement || target.closest("[data-lg-ignore]")) continue;
      // Animations inside an HTML-in-Canvas container repaint that canvas via `onpaint` directly.
      const hic = target.closest("[data-lg-hic-canvas]");
      if (hic && hic !== target && !hosts.some((host) => hic.contains(host))) continue;
      if (!this.#known.has(animation)) {
        this.#known.add(animation);
        for (const event of ["finish", "cancel", "remove"])
          animation.addEventListener(event, this.#ended);
      }
      const frames = effect.getKeyframes();
      const names = [...new Set(frames.flatMap(Object.keys))].filter((name) => !timing.test(name));
      const drawing = drawingOf(target);
      const element = drawing ?? target;
      // A drawing keeps what moves in it to itself.
      const far = !drawing
        ? farthest(target as HTMLElement, frames, names)
        : getComputedStyle(drawing).overflow === "visible"
          ? undefined
          : 0;
      this.#all.push({
        animation,
        element,
        followed:
          !drawing &&
          names.length > 0 &&
          names.every((name) => follows.test(name)) &&
          !turns(frames),
        frames,
        names,
        loose: far === undefined,
        far: (far ?? 0) + (paintsOutside(element) ? bleed : 4),
        // One that follows the scrolling only moves when the page says it scrolls.
        holds: timeline instanceof DocumentTimeline && hosts.some((host) => element.contains(host)),
      });
    }
  }

  /** Those that may get to one of these regions, as they are now. */
  near(regions: readonly Box[]): Played[] {
    if (this.#all.length === 0) return this.#all;
    return this.#all.filter((it) => {
      if (it.loose || it.holds) return true;
      const rect = it.element.getBoundingClientRect();
      const reach = this.#spaces.spanOf(it.element, rect);
      if (!reach) return true;
      const by = it.far;
      return regions.some(
        (region) =>
          reach.x - by < region.x + region.width &&
          reach.y - by < region.y + region.height &&
          reach.x + reach.width + by > region.x &&
          reach.y + reach.height + by > region.y,
      );
    });
  }
}

/** Whether something may show outside an element's box, such as a shadow. */
function paintsOutside(element: Element): boolean {
  if (element.childElementCount > 0 && !(element instanceof SVGElement)) return true;
  const { boxShadow, textShadow, filter, outlineStyle } = getComputedStyle(element);
  return ![boxShadow, textShadow, filter, outlineStyle].every((it) => it === "none");
}

/** The outermost drawing an element is inside of, if that cuts off what sticks out of it. */
function drawingOf(target: Element): Element | undefined {
  let outer: SVGSVGElement | undefined;
  for (let at = target.parentElement?.closest("svg"); at; at = at.parentElement?.closest("svg"))
    outer = at;
  return outer;
}

/** How far an animation may still take an element, in viewport pixels; undefined if anywhere. */
function farthest(
  element: HTMLElement,
  frames: readonly ComputedKeyframe[],
  names: readonly string[],
): number | undefined {
  if (!names.every((name) => paints.test(name) || moves.test(name))) return undefined;
  const moving = names.filter((name) => moves.test(name));
  if (moving.length === 0) return 0;
  const { offsetWidth: width, offsetHeight: height } = element;
  // Drawings have no size of their own, but these are laid out like any other box.
  const style = getComputedStyle(element);
  const size = { width: width ?? px(style.width), height: height ?? px(style.height) };
  const [originX = 0, originY = 0] = style.transformOrigin.split(" ").map(px);
  const poses: Pose[] = [];
  for (const frame of frames) {
    // A curve that overshoots goes past its keyframes, and a missing value is anyone's guess.
    if (overshoots(frame.easing) || frame.composite === "add" || frame.composite === "accumulate")
      return undefined;
    const pose = poseOf(frame, moving, size, style);
    if (!pose) return undefined;
    poses.push(pose);
  }
  const spread = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
  const turned = poses.some((pose) => pose.turned);
  const slid = Math.hypot(spread(poses.map(({ x }) => x)), spread(poses.map(({ y }) => y)));
  // From the point it turns around to its farthest corner, or to what sticks out of it.
  const radius = Math.hypot(
    Math.max(originX, Math.max(size.width, element.scrollWidth) - originX),
    Math.max(originY, Math.max(size.height, element.scrollHeight) - originY),
  );
  const scales = poses.map(({ scale }) => scale);
  // Where it turns around is in its box, unless someone put it elsewhere.
  const inside = originX <= size.width && originY <= size.height && originX >= 0 && originY >= 0;
  const swung = radius * (turned ? (inside ? 1 : 2) * Math.max(...scales) : spread(scales));
  // Turned halfway, a slide may go any way.
  const slides = turned ? 2 * Math.max(...poses.map(({ x, y }) => Math.hypot(x, y))) : slid;
  return (slides + swung) * zoomOf(element.parentElement);
}

/** Viewport pixels to one of an element's own, at most. */
function zoomOf(element: Element | null): number {
  let zoom = 1;
  for (let at = element; at; at = at.parentElement) {
    const { transform, scale } = getComputedStyle(at);
    if (transform !== "none") {
      const { a, b, c, d } = new DOMMatrixReadOnly(transform);
      zoom *= Math.max(Math.hypot(a, b), Math.hypot(c, d));
    }
    if (scale !== "none") zoom *= Math.max(...scale.split(" ").map(Number));
  }
  return Math.max(1, zoom);
}

const turns = (frames: readonly ComputedKeyframe[]): boolean =>
  frames.some((frame) => /rotate|skew|matrix|3d/.test(String(frame["transform"])));

/** Whether a curve leaves the range between two keyframes. */
function overshoots(easing: string): boolean {
  if (easing.startsWith("linear(")) return true;
  const [, y1 = 0, , y2 = 0] =
    /^cubic-bezier\((.*)\)/.exec(easing)?.[1]?.split(",").map(Number) ?? [];
  return Math.min(y1, y2) < 0 || Math.max(y1, y2) > 1;
}

/** Where a keyframe puts an element, or undefined if that takes more than reading it. */
function poseOf(
  frame: ComputedKeyframe,
  names: readonly string[],
  size: { readonly width: number; readonly height: number },
  style: CSSStyleDeclaration,
): Pose | undefined {
  let [x, y, scale, turned] = [0, 0, 1, false];
  const slide = (across = "0", down = "0") => {
    // What comes before it in the list has scaled it by now.
    x += scale * lengthOf(across, size.width, style);
    y += scale * lengthOf(down, size.height, style);
  };
  for (const name of names) {
    const value = frame[name];
    if (typeof value !== "string") return undefined;
    if (value === "none") continue;
    if (name === "translate") {
      const [across, down, deep] = value.split(" ");
      if (deep && px(deep) !== 0) return undefined;
      slide(across, down);
    } else if (name === "scale") scale *= Math.max(...value.split(" ").map((it) => Math.abs(+it)));
    else if (name === "rotate") {
      if (/[xy ]/.test(value.replace(/^z /, ""))) return undefined;
      turned = true;
    } else
      for (const [, method, given = ""] of value.matchAll(/([a-z\d]+)\(([^)]*)\)/gi)) {
        const by = given.split(",").map((it) => it.trim());
        const [a = "0", b, c] = by;
        if (method === "translate") slide(a, b);
        else if (method === "translateX") slide(a);
        else if (method === "translateY") slide("0", a);
        else if (method === "translate3d" && px(c!) === 0) slide(a, b);
        else if (/^scale[XY]?$/.test(method!)) scale *= Math.max(...by.map((it) => Math.abs(+it)));
        else if (/^rotateZ?$/.test(method!)) turned = true;
        else if (method === "matrix") {
          const [m11 = 1, m12 = 0, m21 = 0, m22 = 1, m41 = 0, m42 = 0] = by.map(Number);
          slide(`${m41}px`, `${m42}px`);
          scale *= Math.max(Math.hypot(m11, m12), Math.hypot(m21, m22));
          turned ||= m12 !== 0 || m21 !== 0;
        } else return undefined;
      }
  }
  return Number.isFinite(x + y + scale) ? { x, y, scale, turned } : undefined;
}

/** A length as keyframes have it, which may be as it was written. */
function lengthOf(value: string, basis: number, style: CSSStyleDeclaration): number {
  const [, number, unit] = /^(-?[\d.]+(?:e-?\d+)?)([a-z%]*)$/.exec(value) ?? [];
  const units: Record<string, number> = {
    "": 1,
    px: 1,
    "%": basis / 100,
    em: px(style.fontSize),
    rem: px(getComputedStyle(document.documentElement).fontSize),
    vw: innerWidth / 100,
    vh: innerHeight / 100,
  };
  return Number(number) * (units[unit ?? ""] ?? Number.NaN);
}

/** How an animation has its element look now, to compare with a moment ago. */
export function lookOf({ animation, names }: Played): string {
  const effect = animation.effect as KeyframeEffect;
  // What custom properties are for is up to the page, so any time that went by may show.
  if (names.length === 0) return String(effect.getComputedTiming().progress);
  const style = getComputedStyle(effect.target!);
  return names.map((name) => style[name as "color"]).join();
}

/**
 * Seconds until an animation can look different: none, unless it rests between two keyframes that
 * are the same, or moves in steps. Then nothing needs to look at it in between.
 */
export function untilStep({ animation, frames, names }: Played): number {
  const { effect, currentTime, playbackRate } = animation;
  if (!(effect instanceof KeyframeEffect) || typeof currentTime !== "number") return 0;
  const { progress, duration, direction } = effect.getComputedTiming();
  const { easing } = effect.getTiming();
  if (easing !== "linear" || direction !== "normal" || typeof duration !== "number") return 0;
  if (typeof progress !== "number" || playbackRate <= 0) return 0;
  const next = frames.findIndex(({ computedOffset }) => computedOffset > progress);
  const [from, to] = [frames[next - 1], frames[next]];
  if (!from || !to) return 0;
  const until = (offset: number) => ((offset - progress) * duration) / playbackRate / 1000;
  // One that leaves a property out is on its way to a later keyframe's.
  const rests = names.every((name) => from[name] !== undefined && from[name] === to[name]);
  if (rests && names.length > 0) return until(to.computedOffset);
  const [, count] = /^steps\((\d+)/.exec(from.easing) ?? [];
  if (!count) return 0;
  const length = to.computedOffset - from.computedOffset;
  const step = Math.floor(((progress - from.computedOffset) / length) * Number(count)) + 1;
  return until(from.computedOffset + (step / Number(count)) * length);
}
