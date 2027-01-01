"use client";

import {
  createElement,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ComponentPropsWithRef, CSSProperties } from "react";
import { HicBlur, supportsHtmlInCanvas } from "../render/hic-blur";
import type { BlurEdges } from "../render/hic-blur";
import { notifyCanvasDrawn, notifyHicResize } from "../scene/engine";
import { BlurNestContext, mergeRefs, useLatest } from "./base";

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
  /**
   * Use HTML-in-Canvas GPU progressive blur when supported (default `true`). Pass `false` for
   * lightweight edge fades around containers with small continuously-animating canvases (like a
   * sidebar list of orbs) so those micro-animations don't trigger full-container GPU captures.
   */
  readonly gpu?: boolean | undefined;
}

/** The content is as large as the space it is given, however large what is in it. */
const whole = "minmax(0, 1fr) / minmax(0, 1fr)";

const sides = ["top", "right", "bottom", "left"] as const;
type Side = (typeof sides)[number];

/** Three tuned smooth steps reach from the edge in, with 40% fewer GPU backdrop-filter passes. */
const steps = [
  [0.125, 100],
  [0.35, 72],
  [0.75, 42],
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
      ...(end ? stops(end, "100% - ").toReversed() : []),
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

const subscribeNever = () => () => {};

function resolveCssPx(
  host: HTMLElement,
  size: BlurSize | undefined,
  axis: "width" | "height",
): number {
  if (size === undefined || size === 0) return 0;
  if (typeof size === "number") return Math.max(0, size);
  const trimmed = size.trim();
  if (trimmed === "" || trimmed === "0") return 0;
  const pxMatch = /^(-?[\d.]+)px$/.exec(trimmed);
  if (pxMatch) return Math.max(0, Number(pxMatch[1]));
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.setAttribute("data-lg-ignore", "");
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;${axis}:${trimmed}`;
  host.append(probe);
  const pixels = probe.getBoundingClientRect()[axis];
  probe.remove();
  return Math.max(0, pixels);
}

function resolveEdges(host: HTMLElement, sizes: Sizes): BlurEdges {
  return {
    top: resolveCssPx(host, sizes.top, "height"),
    right: resolveCssPx(host, sizes.right, "width"),
    bottom: resolveCssPx(host, sizes.bottom, "height"),
    left: resolveCssPx(host, sizes.left, "width"),
  };
}

function HicProgressiveBlur({
  top,
  right,
  bottom,
  left,
  max,
  children,
  style,
  ref,
  onFallback,
  ...rest
}: Omit<GlassProgressiveBlurProps, "page" | "max"> & {
  readonly max: number;
  readonly onFallback: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const childRef = useRef<HTMLDivElement>(null);
  const blurRef = useRef<HicBlur | null>(null);
  const configRef = useLatest({ top, right, bottom, left, max });
  const fallbackRef = useLatest(onFallback);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const child = childRef.current;
    if (!host || !canvas || !child) return;
    if (!canvas.hasAttribute("layoutsubtree")) canvas.setAttribute("layoutsubtree", "");

    let blur: HicBlur;
    try {
      blur = new HicBlur(canvas, child, notifyCanvasDrawn);
    } catch {
      fallbackRef.current();
      return;
    }
    blurRef.current = blur;

    const sync = () => {
      const { top: t, right: r, bottom: b, left: l, max: m } = configRef.current;
      const rect = host.getBoundingClientRect();
      const dpr = devicePixelRatio || 1;
      blur.configure(resolveEdges(host, { top: t, right: r, bottom: b, left: l }), m);
      if (blur.resize(rect.width, rect.height, dpr)) notifyHicResize(canvas);
    };

    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(host);

    let media: MediaQueryList | undefined;
    let disposed = false;
    const watchDpr = () => {
      if (disposed) return;
      media = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      media.addEventListener("change", onDprChange, { once: true });
    };
    const onDprChange = () => {
      watchDpr();
      sync();
    };
    watchDpr();

    return () => {
      disposed = true;
      media?.removeEventListener("change", onDprChange);
      observer.disconnect();
      blur.dispose();
      blurRef.current = null;
    };
  }, [configRef, fallbackRef]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const blur = blurRef.current;
    if (!host || !blur) return;
    blur.configure(resolveEdges(host, { top, right, bottom, left }), max);
  }, [top, right, bottom, left, max]);

  const sizes = { top, right, bottom, left };
  return (
    <div
      {...rest}
      ref={mergeRefs(hostRef, ref)}
      style={{ position: "relative", ...style, ...dissolve(sizes, 0, 0.5) }}
    >
      {createElement(
        "canvas",
        {
          ref: canvasRef,
          layoutsubtree: "",
          "data-lg-hic-canvas": "",
          "data-lg-blur-host": "",
          "data-lg-still": "",
          style: {
            position: "absolute",
            inset: 0,
            display: "block",
            width: "100%",
            height: "100%",
            objectFit: "fill",
          } satisfies CSSProperties,
        } as Record<string, unknown>,
        <div
          ref={childRef}
          style={{
            display: "grid",
            gridTemplate: whole,
            width: "100%",
            height: "100%",
            ...dissolve(sizes, 0.08, 0.6),
          }}
        >
          {children}
        </div>,
      )}
    </div>
  );
}

/**
 * Content that softens more and more towards an edge, as under iOS's bars.
 *
 * When HTML-in-Canvas (`gl.texElementImage2D` + `canvas.onpaint`) is supported, wraps its children
 * in a `<canvas layoutsubtree>` and runs the exact QuartzCore `blur.frag` pyramid and `frost.frag`
 * progressive blur on the GPU with zero CSS `backdrop-filter` layers and zero DOM walking.
 * Otherwise falls back to three smooth `backdrop-filter` bands.
 */
export function GlassProgressiveBlur({
  top,
  right,
  bottom,
  left,
  max = 64,
  page = false,
  gpu = true,
  children,
  style,
  ...rest
}: GlassProgressiveBlurProps) {
  const hicSupported = useSyncExternalStore(subscribeNever, supportsHtmlInCanvas, () => false);
  const [failed, setFailed] = useState(false);
  const [nestedGlass, setNestedGlass] = useState(false);
  const [prevGpu, setPrevGpu] = useState(gpu);
  if (prevGpu !== gpu) {
    setPrevGpu(gpu);
    if (gpu && nestedGlass) setNestedGlass(false);
  }
  const onNestedGlass = useCallback(() => setNestedGlass(true), []);

  if (gpu && hicSupported && !failed && !nestedGlass && !page && children != null) {
    return (
      <BlurNestContext value={onNestedGlass}>
        <HicProgressiveBlur
          top={top}
          right={right}
          bottom={bottom}
          left={left}
          max={max}
          style={style}
          onFallback={() => setFailed(true)}
          {...rest}
        >
          {children}
        </HicProgressiveBlur>
      </BlurNestContext>
    );
  }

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
