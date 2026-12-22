"use client";

import { useRef, useState } from "react";
import type { ComponentPropsWithRef, ReactElement } from "react";
import type { SurfaceOptions } from "../scene/surface";
import { mergeRefs, OnGlass, renderAs, useGlass } from "./base";
import { GlassHighlight } from "./surface";

export interface GlassToolbarProps extends ComponentPropsWithRef<"div">, SurfaceOptions {}

const button = "[data-lg-toolbar-button]";

/** A row of buttons on one piece of glass, or on several with `GlassToolbarSpacer` in between. */
export function GlassToolbar({
  material,
  appearance,
  tint,
  radius = "capsule",
  children,
  ref,
  ...rest
}: GlassToolbarProps) {
  const host = useRef<HTMLDivElement>(null);
  const [pointed, point] = useState<HTMLElement | null>(null);
  const { surface } = useGlass(
    host,
    { material, appearance, tint, radius, interactive: true },
    () => {
      const bar = host.current!;
      const pieces = parts(bar);
      if (pieces.length === 1) return [{ elements: [bar], radius }];
      const pad = pieces[0]![0]!.offsetTop;
      return pieces.map((elements) => ({ elements, radius, pad }));
    },
  );
  return (
    <OnGlass surface={surface}>
      <div
        role="toolbar"
        data-lg-toolbar=""
        {...rest}
        ref={mergeRefs(host, ref)}
        onPointerOver={(event) => {
          rest.onPointerOver?.(event);
          const over = (event.target as Element).closest<HTMLElement>(button);
          point(event.pointerType === "mouse" && !over?.matches(":disabled") ? over : null);
        }}
        onPointerLeave={(event) => {
          rest.onPointerLeave?.(event);
          point(null);
        }}
      >
        <GlassHighlight target={pointed} />
        {children}
      </div>
    </OnGlass>
  );
}

/** What lies on each piece. */
function parts(bar: HTMLElement): HTMLElement[][] {
  const pieces: HTMLElement[][] = [[]];
  for (const child of bar.children as Iterable<Element> as Iterable<HTMLElement>) {
    if (child.hasAttribute("data-lg-spacer")) pieces.push([]);
    else if (!child.matches("[data-lg-ignore], [data-lg-highlight]")) pieces.at(-1)!.push(child);
  }
  return pieces.filter((piece) => piece.length > 0);
}

export interface GlassToolbarButtonProps extends ComponentPropsWithRef<"button"> {
  readonly render?: ReactElement | undefined;
}

export function GlassToolbarButton({ render, ...rest }: GlassToolbarButtonProps) {
  return renderAs("button", render, {
    type: render ? undefined : "button",
    "data-lg-toolbar-button": "",
    ...rest,
  });
}

export function GlassToolbarSeparator(props: ComponentPropsWithRef<"div">) {
  return (
    <div role="separator" aria-orientation="vertical" data-lg-toolbar-separator="" {...props} />
  );
}

/** Room between two pieces of glass. */
export function GlassToolbarSpacer(props: ComponentPropsWithRef<"div">) {
  return <div aria-hidden="true" data-lg-spacer="" {...props} />;
}
