import type { ComponentPropsWithRef, CSSProperties } from "react";

/** A band's size: CSS px, or any CSS length (`"calc(96px + env(safe-area-inset-top))"`). */
export type BlurSize = number | string;

type Side = "top" | "right" | "bottom" | "left";

export interface GlassProgressiveBlurProps extends ComponentPropsWithRef<"div"> {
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
   * Blur the window's edges, for a page that scrolls as a document (under a fixed header or tab
   * bar): the bands are fixed to the viewport, over an opaque page. It takes no children, and
   * `className` goes on each band. Default: false.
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

/** A fade along a band, as shares of it from its edge: gone by the first, whole by the second. */
type Fade = Readonly<{ gone: number; whole: number }>;

/**
 * The content fades out beneath its blurred copy, which takes over from it, so nothing sharp
 * shows through where the blur is strong.
 */
const CONTENT: Fade = { gone: 0.1, whole: 0.85 };
/**
 * Then the blurred copy dissolves too, before the edge: cut off there at full strength, it would
 * end in a straight line.
 */
const EDGE: Fade = { gone: 0, whole: 0.5 };

/** Where something shows along one axis, or null when neither of its ends has a band. */
const along = (
  start: BlurSize,
  end: BlurSize,
  towards: "bottom" | "right",
  { gone, whole }: Fade,
): string | null => {
  if (!present(start) && !present(end)) return null;
  const stops = (size: string) =>
    EASE.map(([alpha, at]) => {
      const share = gone + at * (whole - gone);
      return [+(1 - alpha).toFixed(3), `${size} * ${+share.toFixed(4)}`] as const;
    });
  const list = [
    ...(present(start) ? stops(css(start)).map(([a, at]) => `rgba(0,0,0,${a}) calc(${at})`) : []),
    ...(present(end)
      ? stops(css(end))
          .reverse()
          .map(([a, at]) => `rgba(0,0,0,${a}) calc(100% - ${at})`)
      : []),
  ];
  return `linear-gradient(to ${towards}, ${list.join(", ")})`;
};

/** A mask that fades something out along every band. */
const fadeOut = (
  { top, right, bottom, left }: Readonly<Record<Side, BlurSize>>,
  by: Fade,
): CSSProperties => {
  const images = [along(top, bottom, "bottom", by), along(left, right, "right", by)].filter(
    (image) => image !== null,
  );
  if (images.length === 0) return {};
  const image = images.join(", ");
  return {
    maskImage: image,
    WebkitMaskImage: image,
    maskComposite: "intersect",
    WebkitMaskComposite: "source-in",
  };
};

/**
 * A progressive blur: what scrolls inside it is blurred more and more towards the edges given
 * (`top`, `right`, `bottom`, `left`), up to `max`, the way content softens under a toolbar.
 *
 * Wrap the scroller in it, and size it as the scroller was: the scroller fills it. Or use `page`,
 * without children, for a page that scrolls as a document. Needs no `GlassScene`.
 *
 * Drawn by the browser itself: each band is a stack of `backdrop-filter` layers, each blurring
 * twice as much as the one before and masked to a shorter, eased reach from the edge, so the blur
 * is always in step with scrolling.
 *
 * A `backdrop-filter` paints its blurred copy over what it blurs, never in place of it. Over a
 * see-through surface that adds the surface's own tint again with every layer, until it's a solid
 * bar. So this element is the layers' backdrop root, which its mask makes it: they see only what
 * scrolls in it, not the surface behind it, and where nothing has scrolled under an edge there is
 * nothing to draw. Keep the surface's background outside: on an ancestor, not on this element or
 * the scroller.
 */
export function GlassProgressiveBlur({
  top = 0,
  right = 0,
  bottom = 0,
  left = 0,
  max = 64,
  page = false,
  className,
  style,
  children,
  ...props
}: GlassProgressiveBlurProps) {
  const sides: [Side, BlurSize][] = [
    ["top", top],
    ["right", right],
    ["bottom", bottom],
    ["left", left],
  ];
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
  const sizes = { top, right, bottom, left };
  return (
    <div
      data-lg-progressive=""
      {...props}
      className={className}
      style={{
        position: "relative",
        minHeight: 0,
        minWidth: 0,
        ...style,
        ...fadeOut(sizes, EDGE),
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)",
          width: "100%",
          height: "100%",
          ...fadeOut(sizes, CONTENT),
        }}
      >
        {children}
      </div>
      {bands}
    </div>
  );
}
