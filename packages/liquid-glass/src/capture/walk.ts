/**
 * Walks the page and lists what it paints, in the order it paints it: boxes, text, pictures,
 * and the glass among them. Only elements that can show through some glass are looked at.
 */

import { decorate, displayText, ellipsize, linesOf, measure, paintLine, textStyle } from "./text";
import type { Decoration, TextStyle } from "./text";
import {
  backdropFilterOf,
  growRadii,
  inset,
  isClear,
  isOpaque,
  length,
  overlaps,
  px,
  radiiOf,
  scaleAndAngle,
  shadowsOf,
  sides,
  split,
} from "./css";
import type { Box, Radii } from "./css";
import { isGradient, paintGradient } from "./gradient";
import { drawing, fitted, picture, pictureOf } from "./pictures";
import type { Space, SpaceMap } from "./spaces";
import type { Frost } from "../protocol";

export type Paint = OffscreenCanvasRenderingContext2D;

/** A rounded box, in the pixels of a space, that hides what is outside it. */
export interface Cut extends Box {
  readonly space: Space;
  readonly radius: number;
}

export interface Scope {
  readonly space: Space;
  readonly cuts: readonly Cut[];
  readonly opacity: number;
  /** Only shown to this glass, or to every glass but this one. */
  readonly only: number;
  readonly except: number;
  /** Drawn over the one glass that shows it, instead of behind it. */
  readonly front: boolean;
  /** Bent by this lens as its own content, apart from what is behind it. */
  readonly content: number;
  /** Seen close up by a lens, so drawn at the display's own resolution. */
  readonly sharp: boolean;
}

/** One thing the page paints. Its box and its drawing are in the pixels of its space. */
export interface Item extends Scope {
  readonly kind: "item";
  readonly box: Box;
  /** Changes whenever the drawing would. */
  readonly key: string;
  /** The opaque colour it has all over its box, when it has one. */
  readonly solid?: string | undefined;
  paint(context: Paint): void;
  /** Blurs what is under it, and paints nothing. */
  readonly frost?: Frost;
  /** Shown straight from the element, every frame. */
  readonly live?: HTMLVideoElement | HTMLCanvasElement;
}

export interface GlassItem {
  readonly kind: "glass";
  readonly surface: number;
}

/** What the walk needs to know about the glass on the page. */
export interface Glass {
  readonly id: number;
  /** Extra viewport pixels of page it can show around its element. */
  readonly region: Box;
}

/** What a part of a control is to its lens. */
export type Role = Partial<Pick<Scope, "only" | "except" | "front" | "content" | "sharp">>;

export interface WalkInput {
  readonly root: Element;
  readonly spaces: SpaceMap;
  readonly glass: ReadonlyMap<Element, Glass>;
  readonly roles: ReadonlyMap<Element, Role>;
  /** The colour behind a page that paints none. */
  readonly backdrop: string;
}

interface State extends Scope {
  /** Pixels of the space to one of the element's own. */
  readonly zoom: number;
  readonly angle: number;
  readonly decorations: readonly Decoration[];
}

type Entry = Item | GlassItem;
interface Fragment {
  readonly z: number;
  readonly entries: Entry[];
}

const skipped = new Set([
  "SCRIPT",
  "STYLE",
  "LINK",
  "META",
  "TITLE",
  "HEAD",
  "NOSCRIPT",
  "TEMPLATE",
  "BR",
]);
/** Shadows, outlines and glyphs may reach this far out of their element. */
const bleed = 64;

export class Walk {
  readonly #input: WalkInput;
  readonly #regions: readonly Box[];
  /** Whether something under glass moves by itself, and has to be shown every frame. */
  readonly live: (HTMLVideoElement | HTMLCanvasElement)[] = [];

  readonly #top = new Set(document.querySelectorAll(":modal, :popover-open"));

  constructor(input: WalkInput) {
    this.#input = input;
    this.#regions = [...input.glass.values()].map((glass) => glass.region);
  }

  run(): Entry[] {
    const { root, spaces, backdrop } = this.#input;
    if (this.#regions.length === 0) return [];
    const space = spaces.root();
    const state: State = {
      space,
      cuts: [],
      opacity: 1,
      only: 0,
      except: 0,
      front: false,
      content: 0,
      sharp: false,
      zoom: 1,
      angle: 0,
      decorations: [],
    };
    const page = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };
    const color = pageColor(root) ?? backdrop;
    const under = this.#fill(state, page, color);
    const fragments: Fragment[] = [];
    const entries: Entry[] = [];
    this.#element(root, state, entries, fragments);
    const all = [under, ...stack(entries, fragments)];
    // Modal dialogs and popovers lie over everything, wherever they are in the document.
    for (const element of this.#top) {
      const above: Fragment[] = [];
      const style = getComputedStyle(element, "::backdrop");
      this.#top.delete(element);
      if (!isClear(style.backgroundColor))
        all.push({ ...this.#fill(state, page, style.backgroundColor), solid: undefined });
      this.#element(element, state, all, above);
      all.push(...stack([], above));
    }
    return all;
  }

  #fill(state: State, box: Box, color: string): Item {
    return {
      ...scope(state),
      kind: "item",
      box,
      key: `fill ${color}`,
      solid: color,
      paint(context) {
        context.fillStyle = color;
        context.fillRect(box.x, box.y, box.width, box.height);
      },
    };
  }

  /** Whether glass could show any of `box` in this space, now or after a little scrolling. */
  #seen(box: Box, space: Space): boolean {
    const x = box.x - bleed - space.slackX;
    const y = box.y - bleed - space.slackY;
    const width = box.width + 2 * (bleed + space.slackX);
    const height = box.height + 2 * (bleed + space.slackY);
    const wide = { x, y, width, height };
    return this.#regions.some((region) => overlaps(region, wide));
  }

  /** The same for a box in the space's own pixels. */
  #near(box: Box, space: Space): boolean {
    return this.#seen(space.outOf(box), space);
  }

  #children(
    node: Element,
    state: State,
    entries: Entry[],
    fragments: Fragment[],
    style: CSSStyleDeclaration,
  ): void {
    const parent = node.shadowRoot ?? node;
    let text: TextStyle | undefined;
    const nodes = node instanceof HTMLSlotElement ? node.assignedNodes({ flatten: true }) : [];
    for (const child of nodes.length > 0 ? nodes : parent.childNodes) {
      if (child instanceof Element) this.#element(child, state, entries, fragments);
      else if (child instanceof Text && child.data.trim() && style.visibility === "visible")
        this.#text(
          child,
          (text ??= textStyle(style, state.decorations)),
          state,
          entries,
          node,
          style,
        );
    }
  }

  #element(element: Element, outer: State, entries: Entry[], fragments: Fragment[]): void {
    if (
      skipped.has(element.tagName) ||
      element.hasAttribute("data-lg-ignore") ||
      this.#top.has(element)
    )
      return;
    const { spaces, glass, roles } = this.#input;
    const rect = element.getBoundingClientRect();
    const reach = spaces.reachOf(element, rect);
    if (reach && !this.#seen(reach, outer.space)) return;

    const style = getComputedStyle(element);
    if (style.display === "none") return;
    const role = roles.get(element);
    const opacity = role?.only ? 1 : Number(style.opacity);
    const own = scaleAndAngle(style);
    const angle = outer.angle + own.angle;
    const space = spaces.of(element, style, outer.space, angle !== 0);
    // An element that fades by itself has its opacity read every frame instead.
    if (opacity === 0 && !space.moving) return;
    if (style.contentVisibility === "hidden") return;

    const { position, zIndex } = style;
    const placed = position !== "static";
    let state: State = {
      ...outer,
      space,
      opacity: outer.opacity * (space.moving && space !== outer.space ? 1 : opacity),
      ...role,
      zoom: space !== outer.space && space.own ? 1 : outer.zoom * own.scale,
      angle,
      decorations: placed || style.display.startsWith("inline-") ? [] : outer.decorations,
      cuts: position === "fixed" ? [] : outer.cuts,
    };
    state = { ...state, decorations: decorate(style, state.decorations) };

    const box = space.into(rect);
    const frosted = backdropFilterOf(style);
    const contextual =
      (placed && zIndex !== "auto") ||
      position === "fixed" ||
      position === "sticky" ||
      opacity < 1 ||
      style.transform !== "none" ||
      style.scale !== "none" ||
      style.translate !== "none" ||
      style.rotate !== "none" ||
      style.filter !== "none" ||
      style.isolation === "isolate" ||
      style.mixBlendMode !== "normal" ||
      frosted !== null ||
      style.willChange === "transform" ||
      style.containerType !== "normal";

    if (!placed && !contextual && zIndex === "auto") {
      this.#paint(element, box, style, state, entries, fragments);
      return;
    }
    // Positioned elements paint after the content around them, stacking contexts as one piece.
    const mine: Entry[] = [];
    const inner: Fragment[] = [];
    fragments.push({ z: zIndex === "auto" ? 0 : Number(zIndex), entries: mine });
    this.#paint(
      element,
      box,
      style,
      state,
      mine,
      contextual ? inner : fragments,
      glass.get(element),
    );
    if (contextual) mine.splice(0, mine.length, ...stack(mine, inner));
  }

  #paint(
    element: Element,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
    fragments: Fragment[],
    glass?: Glass,
  ): void {
    const { space, zoom } = state;
    const visible = style.visibility === "visible";
    // GlassProgressiveBlur's band is one blur, not the five it is made of.
    const [side, size] = (element.getAttribute("data-lg-blur") ?? "").split(" ");
    const filter = size ? { radius: Number(size), color: unchanged } : backdropFilterOf(style);
    if (filter && visible && this.#near(rect, space)) {
      const frost: Frost = {
        radius: filter.radius * zoom,
        color: filter.color,
        side: blurSides[side as keyof typeof blurSides] ?? 0,
      };
      const radius = Math.max(0, ...radiiOf(style, rect, zoom).map(([x]) => x));
      const cuts = [...state.cuts, { ...rect, space, radius }];
      entries.push({
        ...scope({ ...state, cuts }),
        kind: "item",
        box: rect,
        key: "frost",
        paint() {},
        frost,
      });
    }
    if (size) return;
    if (style.display !== "contents" && visible) this.#box(element, rect, style, state, entries);
    // Glass lies on its element's background, under everything in it.
    if (glass) entries.push({ kind: "glass", surface: glass.id });
    if (visible && style.display === "list-item")
      this.#marker(element, rect, style, state, entries);
    if (visible) this.#pseudo(element, "::before", rect, style, state, entries);

    let inner = state;
    if (style.overflow !== "visible" || style.clipPath.startsWith("inset(")) {
      const borders = sides(style, "border").map((side) => side * zoom);
      const box = this.#cut(rect, borders, style, zoom);
      const radii = growRadii(radiiOf(style, rect, zoom), -Math.max(...borders));
      const radius = Math.max(0, ...radii.map(([x, y]) => Math.min(x, y)));
      inner = { ...state, cuts: [...state.cuts, { ...snapped(box), space, radius }] };
    }
    const content = this.#input.spaces.content(element, style, space, state.angle !== 0);
    if (content !== space) inner = { ...inner, space: content, zoom: content.own ? 1 : zoom };

    if (element instanceof HTMLImageElement) this.#image(element, rect, style, state, entries);
    else if (element instanceof HTMLVideoElement || element instanceof HTMLCanvasElement)
      this.#live(element, rect, style, state, entries);
    else if (element instanceof SVGSVGElement) this.#drawing(element, rect, style, state, entries);
    else if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    )
      this.#field(element, rect, style, { ...state, cuts: inner.cuts }, entries);
    else if (!(element instanceof HTMLIFrameElement))
      this.#children(element, inner, entries, fragments, style);
    if (visible) this.#pseudo(element, "::after", rect, style, state, entries);
  }

  #cut(rect: Box, borders: number[], style: CSSStyleDeclaration, zoom: number): Box {
    if (style.overflow !== "visible") {
      const box = inset(rect, borders);
      // `clip` may let one axis through.
      if (style.overflowX === "visible") return { ...box, x: -1e6, width: 2e6 };
      if (style.overflowY === "visible") return { ...box, y: -1e6, height: 2e6 };
      return box;
    }
    const [values = ""] = style.clipPath.slice(6, -1).split(" round ");
    const [top = "0px", right = top, bottom = top, left = right] = split(values, " ");
    const by = (value: string, basis: number) => length(value, basis / zoom) * zoom;
    return inset(rect, [
      by(top, rect.height),
      by(right, rect.width),
      by(bottom, rect.height),
      by(left, rect.width),
    ]);
  }

  /** Adds something painted in `box`, and up to `spread` around it. `paint` draws it there. */
  #add(
    state: State,
    entries: Entry[],
    box: Box,
    look: string,
    paint: (context: Paint, box: Box) => void,
    extra?: Partial<Item>,
    spread = 0,
  ): void {
    const { space, angle } = state;
    if (box.width <= 0 || box.height <= 0 || !this.#near(box, space)) return;
    const here = snapped(box);
    const { x, y, width, height } = here;
    entries.push({
      ...scope(state),
      kind: "item",
      box: grow(angle ? turned(here, angle) : here, spread),
      key: `${x},${y},${width},${height} ${state.zoom} ${angle} ${look}`,
      paint(context) {
        if (!angle) return paint(context, here);
        const cx = x + width / 2;
        const cy = y + height / 2;
        context.save();
        context.translate(cx, cy);
        context.rotate(angle);
        const [w, h] = unturned(width, height, angle);
        paint(context, { x: -w / 2, y: -h / 2, width: w, height: h });
        context.restore();
      },
      ...extra,
    });
  }

  #box(
    element: Element,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    const { zoom } = state;
    const image = style.backgroundImage;
    const color = style.backgroundColor;
    const widths = sides(style, "border");
    const lines = (["Top", "Right", "Bottom", "Left"] as const).map((side, index) => ({
      width: style[`border${side}Style`] === "none" ? 0 : widths[index]! * zoom,
      color: style[`border${side}Color`],
      style: style[`border${side}Style`],
    }));
    const bordered = lines.some((line) => line.width > 0 && !isClear(line.color));
    const shadows = shadowsOf(style.boxShadow, zoom).filter((shadow) => !isClear(shadow.color));
    const clipsText = style.backgroundClip.includes("text");
    const filled = !clipsText && !isClear(color);
    const pictured = !clipsText && image !== "none";
    if (!filled && !bordered && shadows.length === 0 && !pictured) return;
    // The page's own colour is already there.
    const isPage = element === document.body || element === document.documentElement;
    if (isPage && !bordered && !pictured && color === pageColor(this.#input.root)) return;

    const radii = radiiOf(style, rect, zoom);
    const images = pictured ? backgrounds(style, rect, zoom) : null;
    const spread = Math.max(
      0,
      ...shadows.map((it) =>
        it.inset ? 0 : it.blur + it.spread + Math.max(Math.abs(it.x), Math.abs(it.y)),
      ),
    );
    const look = [
      color,
      image,
      style.boxShadow,
      JSON.stringify(lines),
      JSON.stringify(radii),
      images?.key,
    ].join("|");
    const plain =
      filled &&
      !bordered &&
      !pictured &&
      shadows.length === 0 &&
      radii.length === 0 &&
      !state.angle &&
      isOpaque(color);
    this.#add(
      state,
      entries,
      rect,
      look,
      (context, box) => {
        const path = (at: Box, corners: Radii) => {
          context.beginPath();
          context.roundRect(
            at.x,
            at.y,
            at.width,
            at.height,
            corners.length ? corners.map(([x, y]) => ({ x, y })) : 0,
          );
        };
        const scale = Math.hypot(context.getTransform().a, context.getTransform().b);
        const shade = (shadow: (typeof shadows)[number], draw: () => void) => {
          context.save();
          context.shadowColor = shadow.color;
          context.shadowBlur = shadow.blur * scale;
          context.shadowOffsetX = (shadow.x + 9999) * scale;
          context.shadowOffsetY = shadow.y * scale;
          draw();
          context.restore();
        };
        for (const shadow of shadows.toReversed()) {
          if (shadow.inset) continue;
          context.save();
          // Shadows don't show through a translucent box.
          context.beginPath();
          context.rect(box.x - 9e3, box.y - 9e3, 18e3 + box.width, 18e3 + box.height);
          context.roundRect(
            box.x,
            box.y,
            box.width,
            box.height,
            radii.length ? radii.map(([x, y]) => ({ x, y })) : 0,
          );
          context.clip("evenodd");
          shade(shadow, () => {
            const by = shadow.spread;
            path(inset({ ...box, x: box.x - 9999 }, [-by, -by, -by, -by]), growRadii(radii, by));
            context.fill();
          });
          context.restore();
        }
        if (filled) {
          context.fillStyle = color;
          path(box, radii);
          context.fill();
        }
        const inside = inset(
          box,
          lines.map((line) => line.width),
        );
        const innerRadii = growRadii(radii, -Math.max(...lines.map((line) => line.width)));
        if (images) {
          context.save();
          path(box, radii);
          context.clip();
          images.paint(context, box);
          context.restore();
        }
        for (const shadow of shadows) {
          if (!shadow.inset) continue;
          context.save();
          path(inside, innerRadii);
          context.clip();
          shade(shadow, () => {
            const by = shadow.spread;
            const hole = inset({ ...inside, x: inside.x - 9999 }, [by, by, by, by]);
            const corners = growRadii(innerRadii, -by);
            context.beginPath();
            context.rect(hole.x - 999, hole.y - 999, hole.width + 1998, hole.height + 1998);
            context.roundRect(
              hole.x,
              hole.y,
              hole.width,
              hole.height,
              corners.length ? corners.map(([x, y]) => ({ x, y })) : 0,
            );
            context.fill("evenodd");
          });
          context.restore();
        }
        if (bordered) paintBorder(context, box, inside, radii, innerRadii, lines);
      },
      plain ? { solid: style.backgroundColor } : undefined,
      spread,
    );
  }

  /** `::before` and `::after` that are placed boxes: scrims, dots, underlines. */
  #pseudo(
    element: Element,
    which: "::before" | "::after",
    rect: Box,
    parent: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    const style = getComputedStyle(element, which);
    if (style.content === "none" || style.content === "normal" || style.display === "none") return;
    if (
      style.position !== "absolute" ||
      parent.position === "static" ||
      style.visibility !== "visible"
    )
      return;
    const { zoom } = state;
    const inside = inset(
      rect,
      sides(parent, "border").map((side) => side * zoom),
    );
    const box = {
      x: inside.x + px(style.left) * zoom,
      y: inside.y + px(style.top) * zoom,
      width: px(style.width) * zoom,
      height: px(style.height) * zoom,
    };
    if (style.transform !== "none") {
      const { e, f } = new DOMMatrixReadOnly(style.transform);
      box.x += e * zoom;
      box.y += f * zoom;
    }
    const opacity = Number(style.opacity);
    if (opacity > 0)
      this.#box(element, box, style, { ...state, opacity: state.opacity * opacity }, entries);
  }

  /** The dot or number beside a list item. */
  #marker(
    element: Element,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    const type = style.listStyleType;
    if (type === "none" || style.listStylePosition === "inside") return;
    const { zoom } = state;
    const look = textStyle(getComputedStyle(element, "::marker"), []);
    const dots: Record<string, string> = { disc: "•", circle: "◦", square: "▪" };
    const number =
      [...element.parentElement!.children].indexOf(element) +
      (Number(element.parentElement!.getAttribute("start")) || 1);
    const text = dots[type] ?? `${number}.`;
    const width = measure(text, look) * zoom;
    const height = (px(style.lineHeight) || look.size * 1.2) * zoom;
    const x = rect.x - width - look.size * 0.5 * zoom;
    const y = rect.y + px(style.paddingTop) * zoom;
    this.#add(state, entries, { x, y, width, height }, `${text}|${look.key}`, (context, box) =>
      paintLine(context, { ...box, text }, look, zoom),
    );
  }

  #text(
    node: Text,
    text: TextStyle,
    state: State,
    entries: Entry[],
    parent: Element,
    style: CSSStyleDeclaration,
  ): void {
    const gradient =
      style.backgroundClip.includes("text") && isGradient(style.backgroundImage)
        ? style.backgroundImage
        : "";
    if (isClear(text.color) && !gradient && text.shadows.length === 0) return;
    const { zoom } = state;
    const frame = state.space.into(parent.getBoundingClientRect());
    for (const line of linesOf(node, text, state.space, zoom)) {
      if (!line.text) continue;
      let { text: shown, width } = line;
      if (style.textOverflow === "ellipsis" && line.x + line.width > frame.x + frame.width + 1) {
        width = frame.x + frame.width - line.x - px(style.paddingRight) * zoom;
        shown = ellipsize(shown, text, width / zoom);
      }
      this.#add(
        state,
        entries,
        { ...line, width },
        `${shown}|${text.key}|${gradient}`,
        (context, box) => {
          const fill = gradient
            ? {
                css: gradient,
                box: {
                  x: box.x + frame.x - line.x,
                  y: box.y + frame.y - line.y,
                  width: frame.width,
                  height: frame.height,
                },
              }
            : undefined;
          paintLine(context, { ...box, text: shown }, text, zoom, fill);
        },
        {
          box: grow(
            line,
            text.size * 0.4 + Math.max(0, ...text.shadows.map((it) => it.blur + Math.abs(it.y))),
          ),
        },
      );
    }
  }

  #content(rect: Box, style: CSSStyleDeclaration, zoom: number): Box {
    const borders = sides(style, "border");
    return inset(
      rect,
      sides(style, "padding").map((side, index) => (side + borders[index]!) * zoom),
    );
  }

  #image(
    image: HTMLImageElement,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    const source = style.visibility === "visible" && pictureOf(image);
    if (!source) return;
    const radii = radiiOf(style, rect, state.zoom);
    this.#add(
      state,
      entries,
      rect,
      `${image.currentSrc}|${style.objectFit}|${style.objectPosition}|${JSON.stringify(radii)}`,
      (context, box) => {
        const content = this.#content(box, style, state.zoom);
        const at = fitted(style, content, image.naturalWidth, image.naturalHeight);
        context.save();
        context.beginPath();
        context.roundRect(
          content.x,
          content.y,
          content.width,
          content.height,
          radii.length ? radii.map(([x, y]) => ({ x, y })) : 0,
        );
        context.clip();
        context.drawImage(source, at.x, at.y, at.width, at.height);
        context.restore();
      },
    );
  }

  #live(
    element: HTMLVideoElement | HTMLCanvasElement,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    const width = element instanceof HTMLVideoElement ? element.videoWidth : element.width;
    const height = element instanceof HTMLVideoElement ? element.videoHeight : element.height;
    if (width === 0 || height === 0 || !this.#near(rect, state.space)) return;
    const content = this.#content(rect, style, state.zoom);
    const { space } = state;
    const radius = Math.max(0, ...radiiOf(style, rect, state.zoom).map(([x]) => x));
    this.live.push(element);
    const cut: Cut = { ...content, space, radius };
    const box = fitted(style, content, width, height);
    entries.push({
      ...scope({ ...state, cuts: [...state.cuts, cut] }),
      kind: "item",
      box,
      key: "live",
      paint() {},
      live: element,
    });
  }

  #drawing(
    svg: SVGSVGElement,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    if (style.visibility !== "visible" || !this.#near(rect, state.space)) return;
    const source = drawing(svg, style);
    if (!source) return;
    this.#add(state, entries, rect, source.src, (context, box) => {
      const content = this.#content(box, style, state.zoom);
      context.drawImage(source, content.x, content.y, content.width, content.height);
    });
  }

  #field(
    field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    rect: Box,
    style: CSSStyleDeclaration,
    state: State,
    entries: Entry[],
  ): void {
    if (style.visibility !== "visible") return;
    if (
      field instanceof HTMLInputElement &&
      /^(checkbox|radio|range|file|color|hidden)$/.test(field.type)
    )
      return;
    const empty = field.value === "";
    const placeholder = "placeholder" in field ? field.placeholder : "";
    let value =
      field instanceof HTMLSelectElement
        ? (field.selectedOptions[0]?.text ?? "")
        : field.value || placeholder;
    if (!value) return;
    if (!empty && field instanceof HTMLInputElement && field.type === "password")
      value = "•".repeat(value.length);
    const look = textStyle(
      empty && placeholder ? getComputedStyle(field, "::placeholder") : style,
      [],
    );
    const { zoom } = state;
    const content = this.#content(rect, style, zoom);
    const lineHeight = (px(style.lineHeight) || look.size * 1.2) * zoom;
    const many = field instanceof HTMLTextAreaElement;
    // A text area's wrapped lines aren't told by the browser, so only its own breaks are kept.
    for (const [index, raw] of (many ? value.split("\n") : [value]).entries()) {
      const y = many
        ? content.y + index * lineHeight - field.scrollTop * zoom
        : content.y + (content.height - lineHeight) / 2;
      const text = displayText(raw, look);
      if (!text) continue;
      this.#add(
        state,
        entries,
        { ...content, y, height: lineHeight },
        `${text}|${look.key}`,
        (context, box) => paintLine(context, { ...box, text }, look, zoom),
      );
    }
  }
}

const unchanged = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const blurSides = { top: 1, right: 2, bottom: 3, left: 4 } as const;

const scope = ({ space, cuts, opacity, only, except, front, content, sharp }: Scope): Scope => ({
  space,
  cuts,
  opacity,
  only,
  except,
  front,
  content,
  sharp,
});

/** Without the noise of measuring something that is scaled, which would pass for a change. */
const snapped = ({ x, y, width, height }: Box): Box => {
  const snap = (value: number) => Math.round(value * 16) / 16;
  return { x: snap(x), y: snap(y), width: snap(width), height: snap(height) };
};
const grow = (box: Box, by: number): Box => inset(box, [-by, -by, -by, -by]);

/** The colour the page is painted in all over: the root's, or else the body's. */
function pageColor(root: Element): string | undefined {
  for (const element of [root.ownerDocument.documentElement, root.ownerDocument.body]) {
    const { backgroundColor } = getComputedStyle(element);
    if (!isClear(backgroundColor)) return backgroundColor;
  }
  return undefined;
}

/** A stacking context's parts from back to front. */
function stack(content: readonly Entry[], fragments: readonly Fragment[]): Entry[] {
  const sorted = fragments.toSorted((a, b) => a.z - b.z);
  const split = sorted.findIndex((fragment) => fragment.z >= 0);
  const behind = split < 0 ? sorted : sorted.slice(0, split);
  const front = split < 0 ? [] : sorted.slice(split);
  return [...behind.flatMap((it) => it.entries), ...content, ...front.flatMap((it) => it.entries)];
}

/** The box around a turned box, and the size it had before turning. */
function turned(box: Box, angle: number): Box {
  return grow(box, Math.abs(Math.sin(angle)) * 4);
}
function unturned(width: number, height: number, angle: number): [number, number] {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const d = c * c - s * s;
  if (Math.abs(d) < 0.05) return [width / (c + s), height / (c + s)];
  return [(width * c - height * s) / d, (height * c - width * s) / d];
}

interface BorderLine {
  readonly width: number;
  readonly color: string;
  readonly style: string;
}

function paintBorder(
  context: Paint,
  box: Box,
  inside: Box,
  radii: Radii,
  innerRadii: Radii,
  lines: readonly BorderLine[],
): void {
  const corners = (list: Radii) => (list.length ? list.map(([x, y]) => ({ x, y })) : 0);
  const first = lines[0]!;
  const uniform = lines.every((line) => line.color === first.color && line.style === first.style);
  if (uniform && first.style !== "dashed" && first.style !== "dotted") {
    context.fillStyle = first.color;
    context.beginPath();
    context.roundRect(box.x, box.y, box.width, box.height, corners(radii));
    context.roundRect(inside.x, inside.y, inside.width, inside.height, corners(innerRadii));
    context.fill("evenodd");
    return;
  }
  context.save();
  context.beginPath();
  context.roundRect(box.x, box.y, box.width, box.height, corners(radii));
  context.clip();
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const edges = [
    [box.x, box.y, right, box.y],
    [right, box.y, right, bottom],
    [right, bottom, box.x, bottom],
    [box.x, bottom, box.x, box.y],
  ] as const;
  for (const [index, line] of lines.entries()) {
    if (line.width <= 0) continue;
    const [x0, y0, x1, y1] = edges[index]!;
    context.strokeStyle = line.color;
    context.lineWidth = line.width * 2;
    context.setLineDash(
      line.style === "dashed"
        ? [line.width * 2, line.width * 2]
        : line.style === "dotted"
          ? [line.width, line.width]
          : [],
    );
    context.beginPath();
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
  }
  context.restore();
}

/** An element's background images, back to front. */
function backgrounds(
  style: CSSStyleDeclaration,
  rect: Box,
  zoom: number,
): { key: string; paint(context: Paint, box: Box): void } {
  const list = (value: string) => split(value, ",");
  const [sizes, xs, ys, repeats, origins] = [
    list(style.backgroundSize),
    list(style.backgroundPositionX),
    list(style.backgroundPositionY),
    list(style.backgroundRepeat),
    list(style.backgroundOrigin),
  ] as [string[], string[], string[], string[], string[]];
  const borders = sides(style, "border");
  const paddings = sides(style, "padding");
  const layers = list(style.backgroundImage)
    .map((image, index) => {
      const from = (values: string[]) => values[index % values.length]!;
      const url = /^url\(["']?(.*?)["']?\)$/s.exec(image)?.[1];
      return {
        image,
        size: from(sizes),
        x: from(xs),
        y: from(ys),
        repeat: from(repeats),
        origin: from(origins),
        source: url ? picture(url) : null,
      };
    })
    .filter((layer) => layer.source || isGradient(layer.image));
  return {
    key: `${layers.map((layer) => layer.source?.src ?? "").join()} ${style.backgroundSize} ${style.backgroundPosition} ${style.backgroundRepeat} ${rect.width}`,
    paint(context, box) {
      for (const layer of layers.toReversed()) {
        const { source } = layer;
        const edge =
          layer.origin === "border-box"
            ? [0, 0, 0, 0]
            : layer.origin === "content-box"
              ? borders.map((side, i) => side + paddings[i]!)
              : borders;
        const area = inset(
          box,
          edge.map((side) => side * zoom),
        );
        const natural = {
          width: (source?.naturalWidth || area.width) * (source ? zoom : 1),
          height: (source?.naturalHeight || area.height) * (source ? zoom : 1),
        };
        let width: number;
        let height: number;
        if (layer.size === "cover" || layer.size === "contain") {
          const fit = layer.size === "cover" ? Math.max : Math.min;
          const scale = source ? fit(area.width / natural.width, area.height / natural.height) : 1;
          width = natural.width * scale;
          height = natural.height * scale;
        } else {
          const [w = "auto", h = "auto"] = split(layer.size, " ");
          const along = (value: string, basis: number) => length(value, basis / zoom) * zoom;
          width =
            w === "auto"
              ? h === "auto" || !source
                ? natural.width
                : (along(h, area.height) * natural.width) / natural.height
              : along(w, area.width);
          height =
            h === "auto"
              ? w === "auto" || !source
                ? natural.height
                : (width * natural.height) / natural.width
              : along(h, area.height);
        }
        if (width < 0.5 || height < 0.5) continue;
        const place = (value: string, basis: number, size: number) =>
          length(value, (basis - size) / zoom) * zoom;
        const x = area.x + place(layer.x, area.width, width);
        const y = area.y + place(layer.y, area.height, height);
        const [repeatX, repeatY = repeatX] =
          { "repeat-x": ["repeat", "no-repeat"], "repeat-y": ["no-repeat", "repeat"] }[
            layer.repeat
          ] ?? layer.repeat.split(" ");
        const startX = repeatX === "no-repeat" ? x : x - Math.ceil((x - box.x) / width) * width;
        const startY = repeatY === "no-repeat" ? y : y - Math.ceil((y - box.y) / height) * height;
        const endX = repeatX === "no-repeat" ? x + width : box.x + box.width;
        const endY = repeatY === "no-repeat" ? y + height : box.y + box.height;
        // Dots and grids repeat hundreds of times: one tile is drawn and repeated.
        const pattern = ((endX - startX) / width) * ((endY - startY) / height) > 16;
        const draw = (to: Paint, at: Box) => {
          if (source) to.drawImage(source, at.x, at.y, at.width, at.height);
          else paintGradient(to, layer.image, at);
        };
        if (pattern) {
          const density = context.getTransform().a;
          const tile = new OffscreenCanvas(
            Math.max(1, Math.round(width * density)),
            Math.max(1, Math.round(height * density)),
          );
          const tileContext = tile.getContext("2d")!;
          tileContext.scale(tile.width / width, tile.height / height);
          draw(tileContext, { x: 0, y: 0, width, height });
          const fill = context.createPattern(tile, "repeat")!;
          fill.setTransform(
            new DOMMatrix()
              .translate(startX, startY)
              .scale(width / tile.width, height / tile.height),
          );
          context.fillStyle = fill;
          context.fillRect(startX, startY, endX - startX, endY - startY);
          continue;
        }
        for (let top = startY; top < endY - 0.01; top += height)
          for (let left = startX; left < endX - 0.01; left += width)
            draw(context, { x: left, y: top, width, height });
      }
    },
  };
}
