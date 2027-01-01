"use client";

import {
  cloneElement,
  createContext,
  createElement,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactElement, ReactNode, Ref, RefObject } from "react";
import { drawPieces } from "../controls/pieces";
import type { Piece } from "../controls/pieces";
import { pressable } from "../controls/press";
import type { Light } from "../controls/press";
import { theEngine } from "../scene/engine";
import type { Appearance, Surface, SurfaceOptions } from "../scene/surface";

/** What glass takes when nothing nearer says otherwise. */
export interface GlassDefaults {
  readonly material?: "regular" | "clear" | undefined;
  readonly appearance?: Appearance | undefined;
}

export interface GlassProviderProps extends GlassDefaults {
  /**
   * The colour behind a page that paints none of its own, as in an app with a see-through window.
   * Any CSS colour, `var()` included.
   */
  readonly backdrop?: string | undefined;
  readonly children?: ReactNode;
}

const Defaults = createContext<GlassDefaults>({});

/** Sets the material and appearance for all glass in it. Glass works without one, too. */
export function GlassProvider({ material, appearance, backdrop, children }: GlassProviderProps) {
  const outer = useContext(Defaults);
  useLayoutEffect(() => {
    if (backdrop !== undefined) theEngine().backdrop = backdrop;
  }, [backdrop]);
  const value = {
    material: material ?? outer.material,
    appearance: appearance ?? outer.appearance,
  };
  return <Defaults value={value}>{children}</Defaults>;
}

/** The surface a component is in. */
export const SurfaceContext = createContext<RefObject<Surface | null> | null>(null);

/**
 * Notifies an enclosing `<GlassProgressiveBlur>` that a Liquid Glass surface is rendered inside
 * its DOM subtree (not portaled outside it), so HTML-in-Canvas falls back to CSS blur instead of
 * trapping the nested glass inside `<canvas layoutsubtree>`.
 */
export const BlurNestContext = createContext<(() => void) | null>(null);

/** Makes an element glass while it is mounted. */
export function useSurface(
  host: RefObject<HTMLElement | null>,
  options: SurfaceOptions,
  setUp?: (surface: Surface) => (() => void) | void,
  wanted: () => boolean = () => true,
): RefObject<Surface | null> {
  const surface = useRef<Surface | null>(null);
  const defaults = useContext(Defaults);
  const notifyBlurNested = useContext(BlurNestContext);
  const { radius, tint } = options;
  const material = options.material ?? defaults.material;
  const appearance = options.appearance ?? defaults.appearance;
  const latest = useRef(options);
  latest.current = { radius, tint, material, appearance };
  useLayoutEffect(() => {
    if (!wanted()) return;
    const element = host.current!;
    if (notifyBlurNested && element.closest("[data-lg-blur-host]") !== null) notifyBlurNested();
    const engine = theEngine();
    const made = engine.add(element, latest.current);
    surface.current = made;
    const undo = setUp?.(made);
    return () => {
      undo?.();
      engine.remove(made);
      surface.current = null;
    };
    // The set-up belongs to the element, which stays the same.
  }, []);
  useLayoutEffect(() => {
    if (!surface.current || surface.current.options === latest.current) return;
    surface.current.options = latest.current;
    theEngine().invalidate();
  }, [String(radius), tint, material, appearance]);
  return surface;
}

/** What lies on glass: glass among it is on its own again. */
export function OnGlass({
  surface,
  children,
}: {
  readonly surface: RefObject<Surface | null>;
  readonly children: ReactNode;
}) {
  return (
    <SurfaceContext value={surface}>
      <GroupContext value={null}>{children}</GroupContext>
    </SurfaceContext>
  );
}

type Pieces = () => readonly Piece[];

/** Glass that is drawn as one: its surface, and the pieces of it. */
export interface Group {
  readonly surface: RefObject<Surface | null>;
  readonly pieces: Set<Pieces>;
}
export const GroupContext = createContext<Group | null>(null);

export interface Glass {
  /** The surface it is drawn by: its own, or its group's. */
  readonly surface: RefObject<Surface | null>;
  /** Lights it under a finger. */
  readonly light: Light;
}

/** Makes an element glass: a part of the group it is in, or else on its own. */
export function useGlass(
  host: RefObject<HTMLElement | null>,
  { interactive, ...options }: SurfaceOptions & { readonly interactive?: boolean | undefined },
  /** The pieces it falls into, all with its corners. By default it is one. */
  split?: (host: HTMLElement) => readonly Piece[],
): Glass {
  const group = useContext(GroupContext);
  // What opens from a group, such as a dialog, renders outside it: glass of its own.
  const grouped = () => group !== null && host.current!.closest("[data-lg-group]") !== null;
  const radius = useLatest(options.radius);
  const piecesOf =
    (element: HTMLElement): Pieces =>
    () =>
      (split?.(element) ?? [{ elements: [element] }]).map((piece) => ({
        ...piece,
        radius: radius.current,
      }));
  const own = useSurface(
    host,
    options,
    (surface) => (split ? drawPieces(surface, piecesOf(surface.host), 0) : undefined),
    () => !grouped(),
  );
  useLayoutEffect(() => {
    if (!group || !grouped()) return;
    const part = piecesOf(host.current!);
    group.pieces.add(part);
    theEngine().invalidate();
    return () => {
      group.pieces.delete(part);
      theEngine().invalidate();
    };
  }, [group]);
  const [glass] = useState((): Glass => {
    const surface = {
      get current() {
        return own.current ?? group?.surface.current ?? null;
      },
    };
    /** From the group's corner to the element's, while it is lit. */
    let from: { x: number; y: number } | undefined;
    const light: Light = (glow) => {
      const lit = surface.current;
      if (!lit) return;
      if (!glow || lit === own.current) {
        from = undefined;
        lit.glow = glow;
        return;
      }
      if (!from) {
        const [inner, outer] = [host.current!, lit.host].map((it) => it.getBoundingClientRect());
        from = { x: inner!.x - outer!.x, y: inner!.y - outer!.y };
      }
      // Light all over would be all over the group.
      lit.glow = { ...glow, fill: 0, x: glow.x + from.x, y: glow.y + from.y };
    };
    return { surface, light };
  });
  useLayoutEffect(
    () => (interactive ? pressable(theEngine(), host.current!, glass.light) : undefined),
    [interactive],
  );
  return glass;
}

type Props = Record<string, unknown>;

/** The element's own props win, except that classes, styles, handlers and refs of both count. */
export function mergeProps(base: Props, own: Props): Props {
  const merged = { ...base, ...own };
  for (const [name, theirs] of Object.entries(own)) {
    const ours = base[name];
    if (ours === undefined) continue;
    if (theirs === undefined) merged[name] = ours;
    else if (name === "className") merged[name] = `${ours as string} ${theirs as string}`;
    else if (name === "style")
      merged[name] = { ...(ours as CSSProperties), ...(theirs as CSSProperties) };
    else if (name === "ref") merged[name] = mergeRefs(ours as Ref<unknown>, theirs as Ref<unknown>);
    else if (/^on[A-Z]/.test(name) && typeof theirs === "function" && typeof ours === "function")
      merged[name] = (...args: unknown[]) => {
        (theirs as (...args: unknown[]) => void)(...args);
        (ours as (...args: unknown[]) => void)(...args);
      };
  }
  return merged;
}

export function mergeRefs<T>(...refs: (Ref<T> | undefined)[]) {
  return (value: T | null) => {
    const undo = refs.map((ref) => {
      if (typeof ref === "function") return ref(value) ?? (() => void ref(null));
      if (ref) ref.current = value;
      return () => {
        if (ref) ref.current = null;
      };
    });
    return () => {
      for (const it of undo) it();
    };
  };
}

/** Renders `tag`, or the element given in its place, with `props`. */
export function renderAs(
  tag: string,
  render: ReactElement | undefined,
  props: Props,
): ReactElement {
  if (!render) return createElement(tag, props);
  const own = render.props as Props;
  const { children } = props;
  const merged = mergeProps(props, own);
  return cloneElement(render, children === undefined ? merged : { ...merged, children });
}

/** Keeps a callback's latest version in reach of code that was set up once. */
export function useLatest<T>(value: T): RefObject<T> {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}
