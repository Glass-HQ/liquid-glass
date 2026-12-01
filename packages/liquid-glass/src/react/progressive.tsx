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
