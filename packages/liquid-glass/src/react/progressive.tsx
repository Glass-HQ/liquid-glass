import type { ComponentPropsWithRef } from "react";

/** The side a progressive blur is strongest at; it fades to nothing at the opposite side. */
export type BlurEdge = "top" | "right" | "bottom" | "left";

export interface GlassProgressiveBlurProps extends ComponentPropsWithRef<"div"> {
  /** The side the blur is strongest at; it fades out towards the opposite side. Default: "top". */
  edge?: BlurEdge;
  /** CSS color the blur fades into at its strong side (a bar's color). Default: none. */
  tint?: string | null;
  /** Blur radius at the strong side, CSS px. Default: 24. */
  max?: number;
}

/** Layers, each twice the blur of the one before. */
const LAYERS = 7;

const toward: Record<BlurEdge, string> = {
  top: "to top",
  right: "to right",
  bottom: "to bottom",
  left: "to left",
};

/**
 * A progressive blur: what is behind the element is blurred most at one side and not at all at
 * the other, the way content softens as it scrolls under a toolbar.
 *
 * The browser draws it, not the glass renderer: stacked `backdrop-filter` layers, each twice as
 * strong as the last, each faded in and out by a gradient mask so neighbours cross-fade and the
 * blur deepens smoothly. It blurs the real page, in step with scrolling, and looks the same in
 * every browser. It needs no `GlassScene`. Size and place it with CSS (it is a plain `div`,
 * `pointer-events: none`).
 *
 * It needs something opaque behind it. To soften a scroller's edges where the page or window is
 * see-through, use `GlassBlurEdges`.
 */
export function GlassProgressiveBlur({
  edge = "top",
  tint = null,
  max = 24,
  style,
  children,
  ...props
}: GlassProgressiveBlurProps) {
  const direction = toward[edge];
  // Bands of three steps overlapping by two, so neighbouring blurs cross-fade.
  const step = 100 / (LAYERS + 1);
  return (
    <div
      aria-hidden="true"
      data-lg-progressive=""
      {...props}
      style={{ pointerEvents: "none", overflow: "hidden", ...style }}
    >
      {Array.from({ length: LAYERS }, (_, i) => {
        const blur = max / 2 ** (LAYERS - 1 - i);
        const stops =
          i === LAYERS - 1
            ? `transparent ${i * step}%, #000 ${(i + 1) * step}%`
            : `transparent ${i * step}%, #000 ${(i + 1) * step}%, #000 ${(i + 2) * step}%, transparent ${(i + 3) * step}%`;
        const mask = `linear-gradient(${direction}, ${stops})`;
        const filter = `blur(${blur.toFixed(2)}px)`;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              inset: 0,
              backdropFilter: filter,
              WebkitBackdropFilter: filter,
              maskImage: mask,
              WebkitMaskImage: mask,
            }}
          />
        );
      })}
      {tint && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `linear-gradient(${direction}, transparent, ${tint})`,
          }}
        />
      )}
      {children}
    </div>
  );
}

export interface GlassBlurEdgesProps extends ComponentPropsWithRef<"div"> {
  /** Height of the softened band at the top, CSS px. 0 (the default) leaves the top sharp. */
  top?: number;
  /** Height of the softened band at the bottom, CSS px. 0 (the default) leaves the bottom sharp. */
  bottom?: number;
  /** Blur radius at the very edge, CSS px. Default: 24. */
  max?: number;
}

/**
 * A scroller's edges, softened: wrap the scrolling content, and it blurs and fades out as it
 * reaches the top or bottom band, the way content passes under a toolbar or a composer.
 *
 * Use it rather than laying a `GlassProgressiveBlur` over a scroller when nothing opaque is
 * behind the content, such as in a see-through (vibrancy) desktop window. There a backdrop blur
 * alone fails twice: the browser fills the window's transparent pixels with black, and the sharp
 * content still shows through the blurred copy. This element is the blur's backdrop root, so the
 * blur sees only the content inside it, and the content fades out under the bands, so only its
 * blurred copy remains at the edge. It looks the same over an opaque page.
 *
 * It is a plain `div` that fills its parent's height by default; size it like the scroller.
 */
export function GlassBlurEdges({
  top = 0,
  bottom = 0,
  max = 24,
  style,
  children,
  ...props
}: GlassBlurEdgesProps) {
  const fade =
    top > 0 || bottom > 0
      ? `linear-gradient(to bottom, transparent, #000 ${top}px, #000 calc(100% - ${bottom}px), transparent)`
      : undefined;
  const band = { position: "absolute", insetInline: 0, zIndex: 1 } as const;
  return (
    <div
      data-lg-blur-edges=""
      {...props}
      // The backdrop root: the bands blur this element's content, never the window behind it.
      style={{ position: "relative", height: "100%", minHeight: 0, willChange: "filter", ...style }}
    >
      <div style={{ height: "100%", minHeight: 0, maskImage: fade, WebkitMaskImage: fade }}>
        {children}
      </div>
      {top > 0 && (
        <GlassProgressiveBlur edge="top" max={max} style={{ ...band, top: 0, height: top }} />
      )}
      {bottom > 0 && (
        <GlassProgressiveBlur
          edge="bottom"
          max={max}
          style={{ ...band, bottom: 0, height: bottom }}
        />
      )}
    </div>
  );
}
