import {
  useContext,
  useLayoutEffect,
  useState,
  type ComponentPropsWithRef,
  type CSSProperties,
} from "react";
import type { BlurEdge } from "../protocol";
import { SceneContext, useGlassSurface, useMergedRef } from "./hooks";

/** A band's size: CSS px, or any CSS length (`"calc(96px + env(safe-area-inset-top))"`). */
export type BlurSize = number | string;

export interface GlassProgressiveBlurProps extends Omit<ComponentPropsWithRef<"div">, "children"> {
  /** Height of the blurred band along the scroller's top edge. 0 (the default): none. */
  top?: BlurSize;
  /** Width of the band along the right edge. */
  right?: BlurSize;
  /** Height of the band along the bottom edge. */
  bottom?: BlurSize;
  /** Width of the band along the left edge. */
  left?: BlurSize;
  /** How blurred content is at the very edge: a Gaussian's sigma, CSS px. Default: 12. */
  max?: number;
  /**
   * The scroller whose content blurs. Default: the outermost scroller beside this element, in
   * the same parent.
   */
  scroller?: HTMLElement | null;
  /**
   * Blur the whole page at the window's edges, for a page that scrolls as a document (under a
   * fixed header or tab bar): the bands are fixed to the viewport and blur everything the page
   * draws under them, its background included, but what is fixed to the viewport. The page must
   * be opaque there. `className` goes on each band. Default: false.
   */
  page?: boolean;
}

const present = (size: BlurSize): boolean =>
  typeof size === "number" ? size > 0 : size !== "" && size !== "0" && size !== "0px";
const css = (size: BlurSize): string => (typeof size === "number" ? `${size}px` : size);

/**
 * Over a scroller the band lies under the content, and the two cross-fade between 30% and 80% of
 * the way from the band's inner side to the edge (the shader fades the band in over the same
 * stretch). The blur is already a few px there, so the band's copy, drawn by the worker a frame
 * behind the scrolling content, is soft wherever it shows: no sharp doubles, no seam.
 */
const BAND_FADE = 1;
const CONTENT_FADE = [0.3, 0.8] as const;

/** The content's opacity at `t` (0: the band's inner side, 1: the edge), eased. */
const contentAlpha = (t: number): number => {
  const x = Math.min(1, Math.max(0, (t - CONTENT_FADE[0]) / (CONTENT_FADE[1] - CONTENT_FADE[0])));
  return 1 - x * x * (3 - 2 * x);
};

/** Points along a band where the content's opacity is given to the mask. */
const STOPS = Array.from({ length: 9 }, (_, index) => index / 8);

/** A mask that fades the scroller's content out under the bands along one axis. */
function axisMask(direction: "bottom" | "right", start: BlurSize, end: BlurSize): string | null {
  if (!present(start) && !present(end)) return null;
  const at = (size: BlurSize, t: number) => `calc(${css(size)} * ${+(1 - t).toFixed(4)})`;
  const stops = [
    ...(present(start)
      ? STOPS.toReversed().map((t) => `rgba(0,0,0,${contentAlpha(t).toFixed(3)}) ${at(start, t)}`)
      : ["#000 0px"]),
    ...(present(end)
      ? STOPS.map((t) => `rgba(0,0,0,${contentAlpha(t).toFixed(3)}) calc(100% - ${at(end, t)})`)
      : ["#000 100%"]),
  ];
  return `linear-gradient(to ${direction}, ${stops.join(", ")})`;
}

const scrolls = (value: string): boolean =>
  value === "auto" || value === "scroll" || value === "overlay";

/** The outermost scroller under `parent`, besides `except`, breadth first and a few levels deep. */
function findScroller(parent: Element, except: Element): HTMLElement | null {
  let level: Element[] = [...parent.children].filter((child) => child !== except);
  for (let depth = 0; depth < 8 && level.length; depth += 1) {
    const next: Element[] = [];
    for (const element of level) {
      if (!(element instanceof HTMLElement)) continue;
      const style = getComputedStyle(element);
      if (scrolls(style.overflowY) || scrolls(style.overflowX)) return element;
      next.push(...element.children);
    }
    level = next;
  }
  return null;
}

const bandStyle: Record<BlurEdge, (size: string) => CSSProperties> = {
  top: (size) => ({ top: 0, left: 0, right: 0, height: size }),
  bottom: (size) => ({ bottom: 0, left: 0, right: 0, height: size }),
  left: (size) => ({ left: 0, top: 0, bottom: 0, width: size }),
  right: (size) => ({ right: 0, top: 0, bottom: 0, width: size }),
};

function Band(props: {
  side: BlurEdge;
  size: BlurSize;
  max: number;
  page: boolean;
  scroller: HTMLElement | null;
  className?: string | undefined;
}) {
  const { side, size, max, page, scroller, className } = props;
  const { ref } = useGlassSurface({
    blur: { side, max, fade: page ? 0 : BAND_FADE, page, scroller },
    bleed: 0,
    body: false,
    adaptive: false,
  });
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={className}
      data-lg-blur-band={side}
      style={{ position: page ? "fixed" : "absolute", ...bandStyle[side](css(size)) }}
    />
  );
}

/**
 * A progressive blur: content softens as it scrolls towards the edges given (`top`, `right`,
 * `bottom`, `left`), blurred more and more up to `max` at the very edge, the way it does under a
 * toolbar or a composer. Put it beside the scroller, in the same parent: it lays itself over the
 * scroller's edges.
 *
 * The scene's renderer draws each band from its own copy of the scroller's content (the copy it
 * draws glass from), blurred more and more towards the edge, over nothing else, and lays it under
 * the scroller, whose own content fades out over it. Nothing behind the content is drawn twice,
 * so it looks the same over an opaque page, a translucent pane and a see-through desktop window.
 * What isn't in the scroller (a floating header, a composer) stays as it is.
 *
 * For a page that scrolls as a document, use `page`. Needs a `GlassScene`; without one, or where
 * glass is unavailable, the content shows unblurred.
 */
export function GlassProgressiveBlur({
  top = 0,
  right = 0,
  bottom = 0,
  left = 0,
  max = 12,
  page = false,
  scroller: given = null,
  ref,
  className,
  style,
  ...props
}: GlassProgressiveBlurProps) {
  const context = useContext(SceneContext);
  const drawn = Boolean(context?.scene) && !context?.failed;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [found, setFound] = useState<HTMLElement | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useMergedRef<HTMLDivElement>(setRoot, ref);
  const scroller = page ? null : (given ?? found);
  const sides: [BlurEdge, BlurSize][] = [
    ["top", top],
    ["right", right],
    ["bottom", bottom],
    ["left", left],
  ];
  const masks = [axisMask("bottom", top, bottom), axisMask("right", left, right)].filter(
    (mask): mask is string => mask !== null,
  );
  const mask = masks.join(", ");

  // The scroller beside this element, looked for again only once it has left.
  useLayoutEffect(() => {
    const parent = root?.parentElement;
    if (page || given || !root || !parent) return;
    let current: HTMLElement | null = null;
    const find = () => {
      if (current?.isConnected && parent.contains(current)) return;
      current = findScroller(parent, root);
      setFound(current);
    };
    find();
    const observer = new MutationObserver(find);
    observer.observe(parent, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [root, page, given]);

  // Over the scroller's box, wherever it sits in the parent.
  useLayoutEffect(() => {
    if (!root || !scroller) return;
    const place = () => {
      const container = root.offsetParent ?? document.documentElement;
      const outer = container.getBoundingClientRect();
      const inner = scroller.getBoundingClientRect();
      const x = inner.left - outer.left - container.clientLeft + container.scrollLeft;
      const y = inner.top - outer.top - container.clientTop + container.scrollTop;
      root.style.left = `${x}px`;
      root.style.top = `${y}px`;
      root.style.width = `${inner.width}px`;
      root.style.height = `${inner.height}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(scroller);
    if (root.parentElement) observer.observe(root.parentElement);
    return () => observer.disconnect();
  }, [root, scroller]);

  // The bands lie under the scroller's content, inside its parent, which is made a stacking
  // context for it (as glass surfaces are) so they stay above the parent's own background.
  useLayoutEffect(() => {
    const parent = root?.parentElement;
    if (!parent || page) return;
    const before = parent.style.isolation;
    if (getComputedStyle(parent).isolation !== "isolate") parent.style.isolation = "isolate";
    return () => {
      parent.style.isolation = before;
    };
  }, [root, page]);

  // The scroller's own content fades out over the bands, unless glass can't draw them.
  const many = masks.length > 1;
  useLayoutEffect(() => {
    if (!scroller || !drawn || failed || !mask) return;
    const { style: own } = scroller;
    const before = [
      own.getPropertyValue("mask-image"),
      own.getPropertyValue("-webkit-mask-image"),
      own.getPropertyValue("mask-composite"),
      own.getPropertyValue("-webkit-mask-composite"),
    ] as const;
    own.setProperty("mask-image", mask);
    own.setProperty("-webkit-mask-image", mask);
    if (many) {
      own.setProperty("mask-composite", "intersect");
      own.setProperty("-webkit-mask-composite", "source-in");
    }
    return () => {
      own.setProperty("mask-image", before[0]);
      own.setProperty("-webkit-mask-image", before[1]);
      own.setProperty("mask-composite", before[2]);
      own.setProperty("-webkit-mask-composite", before[3]);
    };
  }, [scroller, drawn, failed, mask, many]);

  // Glass that fails falls back to CSS: the bands then draw nothing, so the content shows.
  useLayoutEffect(() => {
    if (!root) return;
    const check = () => setFailed(Boolean(root.querySelector("[data-lg-fallback]")));
    check();
    const observer = new MutationObserver(check);
    observer.observe(root, { subtree: true, attributeFilter: ["data-lg-fallback"] });
    return () => observer.disconnect();
  }, [root]);

  const bands =
    drawn && (page || scroller)
      ? sides.map(([side, size]) =>
          present(size) ? (
            <Band
              key={side}
              side={side}
              size={size}
              max={max}
              page={page}
              scroller={scroller}
              className={page ? className : undefined}
            />
          ) : null,
        )
      : null;
  if (page) return <>{bands}</>;
  return (
    <div
      data-lg-progressive=""
      aria-hidden="true"
      {...props}
      ref={rootRef}
      className={className}
      style={{ position: "absolute", zIndex: -1, pointerEvents: "none", ...style }}
    >
      {bands}
    </div>
  );
}
