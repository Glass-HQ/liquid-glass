"use client";

import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ComponentProps, ComponentPropsWithRef, ReactElement } from "react";
import { drawPieces } from "../controls/pieces";
import type { Piece } from "../controls/pieces";
import { Highlight } from "../controls/highlight";
import type { Surface, SurfaceOptions } from "../scene/surface";
import {
  GroupContext,
  mergeRefs,
  OnGlass,
  renderAs,
  SurfaceContext,
  useGlass,
  useLatest,
  useSurface,
} from "./base";

export interface GlassOptions extends SurfaceOptions {
  /** Gives under a finger: grows when pressed, leans when pulled. */
  readonly interactive?: boolean | undefined;
}

export interface GlassSurfaceProps extends ComponentPropsWithRef<"div">, GlassOptions {
  /** The element to make glass, such as a link. A `div` when left out. */
  readonly render?: ReactElement | undefined;
}

/** A piece of glass. Its children are on it; the page is behind it. */
export function GlassSurface({
  render,
  material,
  appearance,
  tint,
  radius,
  interactive,
  ref,
  ...rest
}: GlassSurfaceProps) {
  const host = useRef<HTMLDivElement>(null);
  const { surface } = useGlass(host, { material, appearance, tint, radius, interactive });
  return (
    <OnGlass surface={surface}>
      {renderAs("div", render, { ...rest, ref: mergeRefs(host, ref) })}
    </OnGlass>
  );
}

export interface GlassGroupProps extends ComponentPropsWithRef<"div">, SurfaceOptions {
  /** How close pieces come before they melt together, in pixels. */
  readonly spacing?: number | undefined;
}

/** Draws the glass in it as one, so that pieces that come close flow into each other. */
export function GlassGroup({
  spacing = 8,
  material,
  appearance,
  tint,
  ref,
  ...rest
}: GlassGroupProps) {
  const host = useRef<HTMLDivElement>(null);
  const [pieces] = useState(() => new Set<() => readonly Piece[]>());
  const surface = useSurface(host, { material, appearance, tint }, (made) =>
    drawPieces(made, () => [...pieces].flatMap((part) => part()), spacing),
  );
  const [group] = useState({ surface, pieces });
  return (
    <GroupContext value={group}>
      <div data-lg-group="" {...rest} ref={mergeRefs(host, ref)} />
    </GroupContext>
  );
}

export interface GlassButtonProps extends ComponentPropsWithRef<"button">, SurfaceOptions {
  readonly render?: ReactElement | undefined;
}

/** A button of glass. */
export function GlassButton({ render, radius = "capsule", ...rest }: GlassButtonProps) {
  return (
    <GlassSurface
      {...({
        type: render ? undefined : "button",
        "data-lg-button": "",
        ...rest,
      } as GlassSurfaceProps)}
      radius={radius}
      interactive
      render={render ?? <button />}
    />
  );
}

/** Whether the glass around a component is light or dark right now; null outside of glass. */
export function useGlassTone(): "light" | "dark" | null {
  const surface = useContext(SurfaceContext);
  const [ready, setReady] = useState<Surface | null>(null);
  // The glass around it is made after what is in it.
  useEffect(() => setReady(surface?.current ?? null), [surface]);
  return useSyncExternalStore(
    (listener) => ready?.onTone(listener) ?? (() => {}),
    () => ready?.tone ?? null,
    () => null,
  );
}

export interface GlassHighlightProps extends ComponentProps<"span"> {
  /** The element to lie under. It fades away when there is none. */
  readonly target: HTMLElement | null;
}

/** A pill that slides under whichever row is pointed at. */
export function GlassHighlight({ target, ref, ...rest }: GlassHighlightProps) {
  const pill = useRef<HTMLSpanElement>(null);
  const highlight = useRef<Highlight>(null);
  const latest = useLatest(target);
  useLayoutEffect(() => {
    highlight.current ??= new Highlight(pill.current!);
    highlight.current.to(latest.current);
  }, [target]);
  return <span aria-hidden="true" data-lg-highlight="" {...rest} ref={mergeRefs(pill, ref)} />;
}
