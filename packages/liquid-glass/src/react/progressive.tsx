import { useLayoutEffect, useState, type ComponentPropsWithRef, type CSSProperties } from "react";
import { useMergedRef } from "./hooks";

/** A band's size: CSS px, or any CSS length (`"calc(96px + env(safe-area-inset-top))"`). */
export type BlurSize = number | string;

type Side = "top" | "right" | "bottom" | "left";

export interface GlassProgressiveBlurProps extends Omit<ComponentPropsWithRef<"div">, "children"> {
  /** Height of the blurred band along the top edge. 0 (the default): none. */
  top?: BlurSize;
  /** Width of the band along the right edge. */
  right?: BlurSize;
  /** Height of the band along the bottom edge. */
  bottom?: BlurSize;
  /** Width of the band along the left edge. */
  left?: BlurSize;
  /** The strongest blur, at the very edge, CSS px. Default: 64. */
  max?: number;
  /**
   * The scroller to blur the edges of. Default: the outermost scroller beside this element, in
   * the same parent.
   */
  scroller?: HTMLElement | null;
  /**
   * Blur the window's edges, for a page that scrolls as a document (under a fixed header or tab
   * bar): the bands are fixed to the viewport. `className` goes on each band. Default: false.
   */
  page?: boolean;
}

/**
 * The layers of a band, weakest first: each blurs what is behind it by a share of `max` and
 * shows over the first `reach` of the band from the edge, fading out along an eased curve, so
 * the blur grows smoothly towards the edge. Five layers doubling from max/16 to max.
 */
const LAYERS = [
  { share: 1 / 16, reach: 100 },
  { share: 1 / 8, reach: 82 },
  { share: 1 / 4, reach: 66 },
  { share: 1 / 2, reach: 50 },
  { share: 1, reach: 36 },
] as const;

/** The eased fade of each layer's mask: [opacity, position as a share of the layer's reach]. */
const EASE: readonly (readonly [number, number])[] = [
  [1, 0],
  [0.99, 0.081],
  [0.953, 0.155],
  [0.894, 0.225],
  [0.824, 0.29],
  [0.74, 0.353],
  [0.647, 0.412],
  [0.55, 0.471],
  [0.45, 0.529],
  [0.353, 0.588],
  [0.26, 0.647],
  [0.176, 0.71],
  [0.106, 0.775],
  [0.047, 0.845],
  [0.01, 0.919],
  [0, 1],
];

const away: Record<Side, string> = {
  top: "to bottom",
  bottom: "to top",
  left: "to right",
  right: "to left",
};

const mask = (side: Side, reach: number): string =>
  `linear-gradient(${away[side]}, ${EASE.map(
    ([alpha, at]) => `rgba(0,0,0,${alpha}) ${+(at * reach).toFixed(2)}%`,
  ).join(", ")})`;

const present = (size: BlurSize): boolean =>
  typeof size === "number" ? size > 0 : size !== "" && size !== "0" && size !== "0px";
const css = (size: BlurSize): string => (typeof size === "number" ? `${size}px` : size);

const bandStyle: Record<Side, (size: string) => CSSProperties> = {
  top: (size) => ({ top: 0, left: 0, right: 0, height: size }),
  bottom: (size) => ({ bottom: 0, left: 0, right: 0, height: size }),
  left: (size) => ({ left: 0, top: 0, bottom: 0, width: size }),
  right: (size) => ({ right: 0, top: 0, bottom: 0, width: size }),
};

function Band(props: {
  side: Side;
  size: BlurSize;
  max: number;
  page: boolean;
  className?: string | undefined;
}) {
  const { side, size, max, page, className } = props;
  return (
    <div
      aria-hidden="true"
      className={className}
      data-lg-blur-band={side}
      style={{
        position: page ? "fixed" : "absolute",
        pointerEvents: "none",
        ...bandStyle[side](css(size)),
      }}
    >
      {LAYERS.map(({ share, reach }) => {
        const blur = `blur(${+(max * share).toFixed(3)}px)`;
        const image = mask(side, reach);
        return (
          <div
            key={share}
            style={{
              position: "absolute",
              inset: 0,
              backdropFilter: blur,
              WebkitBackdropFilter: blur,
              maskImage: image,
              WebkitMaskImage: image,
            }}
          />
        );
      })}
    </div>
  );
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

/**
 * A progressive blur: what lies under the edges given (`top`, `right`, `bottom`, `left`) is
 * blurred more and more towards the edge, up to `max`, the way content softens under a toolbar.
 *
 * Drawn by the browser itself: each band is a stack of `backdrop-filter` layers, each blurring
 * twice as much as the one before and masked to a shorter, eased reach from the edge. The
 * browser blurs whatever is behind them as it paints, so the blur is always in step with
 * scrolling and picks up the colour of what passes under it. Needs no `GlassScene`.
 *
 * Put it beside a scroller, in the same parent, and it lies over the scroller's edges; or use
 * `page` for a page that scrolls as a document.
 */
export function GlassProgressiveBlur({
  top = 0,
  right = 0,
  bottom = 0,
  left = 0,
  max = 64,
  page = false,
  scroller: given = null,
  ref,
  className,
  style,
  ...props
}: GlassProgressiveBlurProps) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [found, setFound] = useState<HTMLElement | null>(null);
  const rootRef = useMergedRef<HTMLDivElement>(setRoot, ref);
  const scroller = page ? null : (given ?? found);
  const sides: [Side, BlurSize][] = [
    ["top", top],
    ["right", right],
    ["bottom", bottom],
    ["left", left],
  ];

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
      root.style.left = `${inner.left - outer.left - container.clientLeft + container.scrollLeft}px`;
      root.style.top = `${inner.top - outer.top - container.clientTop + container.scrollTop}px`;
      root.style.width = `${scroller.clientWidth}px`;
      root.style.height = `${scroller.clientHeight}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(scroller);
    if (root.parentElement) observer.observe(root.parentElement);
    return () => observer.disconnect();
  }, [root, scroller]);

  const bands = sides.map(([side, size]) =>
    present(size) ? (
      <Band
        key={side}
        side={side}
        size={size}
        max={max}
        page={page}
        className={page ? className : undefined}
      />
    ) : null,
  );
  if (page) return <>{bands}</>;
  return (
    <div
      data-lg-progressive=""
      aria-hidden="true"
      {...props}
      ref={rootRef}
      className={className}
      style={{ position: "absolute", pointerEvents: "none", ...style }}
    >
      {scroller ? bands : null}
    </div>
  );
}
