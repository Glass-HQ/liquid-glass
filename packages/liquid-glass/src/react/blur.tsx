"use client";

import type { ComponentPropsWithRef, CSSProperties } from "react";

/** In pixels, or any CSS length. */
export type BlurSize = number | string;

export interface GlassProgressiveBlurProps extends ComponentPropsWithRef<"div"> {
  /** How far the blur reaches in from each edge. */
  readonly top?: BlurSize | undefined;
  readonly right?: BlurSize | undefined;
  readonly bottom?: BlurSize | undefined;
  readonly left?: BlurSize | undefined;
  /** The blur at the very edge, in pixels. */
  readonly max?: number | undefined;
  /** At the window's edges, for a page that scrolls under a bar. It takes no children. */
  readonly page?: boolean | undefined;
}

/** The content is as large as the space it is given, however large what is in it. */
const whole = "minmax(0, 1fr) / minmax(0, 1fr)";

const sides = ["top", "right", "bottom", "left"] as const;
type Side = (typeof sides)[number];

/** Each step blurs twice as much as the one before and reaches less far in, so they add up smoothly. */
const steps = [
  [1 / 16, 100],
  [1 / 8, 82],
  [1 / 4, 66],
  [1 / 2, 50],
  [1, 36],
] as const;

/** An S-curve from 0 to 1, because a straight fade shows where it starts and ends. */
const curve = Array.from({ length: 9 }, (_, index) => {
  const at = index / 8;
  return [at, at * at * (3 - 2 * at)] as const;
});
const stop = (alpha: number, at: string) => `rgb(0 0 0 / ${alpha.toFixed(3)}) ${at}`;

const fade = (side: Side, reach: number) => {
  const stops = curve.map(([at, amount]) => stop(1 - amount, `${(at * reach).toFixed(1)}%`));
  const away = { top: "bottom", bottom: "top", left: "right", right: "left" }[side];
  return `linear-gradient(to ${away}, ${stops.join()})`;
};

const length = (size: BlurSize) => (typeof size === "number" ? `${size}px` : size);

type Sizes = Readonly<Record<Side, BlurSize | undefined>>;

/** Fades an element out towards its blurred edges: gone at one share of a band, full at another. */
function dissolve(sizes: Sizes, gone: number, full: number): CSSProperties {
  const along = (towards: "right" | "bottom", start?: BlurSize, end?: BlurSize) => {
    const stops = (size: BlurSize, from: string) =>
      curve.map(([at, amount]) => {
        const share = (gone + at * (full - gone)).toFixed(3);
        return stop(amount, `calc(${from}${length(size)} * ${share})`);
      });
    if (!start && !end) return [];
    const list = [
      ...(start ? stops(start, "") : []),
      ...(end ? stops(end, "100% - ").reverse() : []),
    ];
    return [`linear-gradient(to ${towards}, ${list.join()})`];
  };
  const masks = [
    ...along("bottom", sizes.top, sizes.bottom),
    ...along("right", sizes.left, sizes.right),
  ].join();
  if (!masks) return {};
  return {
    maskImage: masks,
    WebkitMaskImage: masks,
    maskComposite: "intersect",
    WebkitMaskComposite: "source-in",
  };
}

function band(side: Side, size: BlurSize, page: boolean): CSSProperties {
  const across = side === "top" || side === "bottom";
  return {
    position: page ? "fixed" : "absolute",
    pointerEvents: "none",
    [side]: 0,
    ...(across ? { left: 0, right: 0, height: size } : { top: 0, bottom: 0, width: size }),
  };
}

/**
 * Content that softens more and more towards an edge, as under iOS's bars.
 *
 * `backdrop-filter` lays a blurred copy over what it blurs. Over a see-through surface, five of
 * them would add its colour up to a solid bar. The mask around it all keeps that surface out of
 * their sight, so its background belongs outside, and the content fades out under its copies.
 */
export function GlassProgressiveBlur({
  top,
  right,
  bottom,
  left,
  max = 64,
  page = false,
  children,
  style,
  ...rest
}: GlassProgressiveBlurProps) {
  const sizes = { top, right, bottom, left };
  const bands = sides.map((side) => {
    const size = sizes[side];
    if (!size) return null;
    return (
      <div
        key={side}
        aria-hidden="true"
        data-lg-blur={`${side} ${max}`}
        {...(page && rest)}
        style={{ ...band(side, size, page), ...(page && style) }}
      >
        {steps.map(([share, reach]) => {
          const backdropFilter = `blur(${max * share}px)`;
          const maskImage = fade(side, reach);
          return (
            <div
              key={share}
              style={{
                position: "absolute",
                inset: 0,
                backdropFilter,
                WebkitBackdropFilter: backdropFilter,
                maskImage,
                WebkitMaskImage: maskImage,
              }}
            />
          );
        })}
      </div>
    );
  });
  if (page) return bands;
  return (
    <div {...rest} style={{ position: "relative", ...style, ...dissolve(sizes, 0, 0.5) }}>
      <div
        style={{
          display: "grid",
          gridTemplate: whole,
          height: "100%",
          ...dissolve(sizes, 0.1, 0.85),
        }}
      >
        {children}
      </div>
      {bands}
    </div>
  );
}
