"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import type { ComponentPropsWithRef, ReactElement, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { Highlight } from "../controls/highlight";
import { MenuPresence, SubmenuPresence } from "../controls/menu";
import type { MenuAlign } from "../controls/menu";
import { opensOnHold, opensOnPress, Picker } from "../controls/pick";
import type { Level, Opening } from "../controls/pick";
import type { Point } from "../motion/flex";
import { theEngine } from "../scene/engine";
import type { SurfaceOptions } from "../scene/surface";
import { mergeRefs, OnGlass, renderAs, useLatest, useSurface } from "./base";
import { GlassButton } from "./surface";

// ---- The menu and what opens it ----

interface Menu {
  readonly open: boolean;
  setOpen(open: boolean): void;
  /** What it belongs to: its button, or the area it opens in. */
  readonly trigger: RefObject<HTMLElement | null>;
  /** The button it grows out of, or the point. */
  readonly from: RefObject<HTMLElement | Point | null>;
  readonly opening: RefObject<Opening>;
  /** What had the focus before, and gets it back. */
  readonly focused: RefObject<HTMLElement | null>;
}
const MenuContext = createContext<Menu | null>(null);

function useMenu(): Menu {
  const menu = useContext(MenuContext);
  if (!menu) throw new Error("[liquid-glass] This belongs in a GlassMenu or a GlassContextMenu.");
  return menu;
}

export interface GlassMenuProps {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly children?: ReactNode;
}

/** A menu: a trigger, and the popup that it turns into. */
export function GlassMenu({
  open: given,
  defaultOpen = false,
  onOpenChange,
  children,
}: GlassMenuProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = given ?? own;
  const trigger = useRef<HTMLElement>(null);
  const from = useRef<HTMLElement | Point>(null);
  const opening = useRef<Opening>({});
  const focused = useRef<HTMLElement>(null);
  const setOpen = (next: boolean) => {
    if (next === open) return;
    if (given === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  const menu = { open, setOpen, trigger, from, opening, focused };
  return <MenuContext value={menu}>{children}</MenuContext>;
}

/** A menu that opens where it is asked for: by a right-click, a long press or the menu key. */
export const GlassContextMenu = GlassMenu;

export interface GlassMenuTriggerProps extends ComponentPropsWithRef<"button">, SurfaceOptions {
  /** Your own button, glass or not. By default a `GlassButton`. */
  readonly render?: ReactElement | undefined;
}

/** The button that turns into the menu. */
export function GlassMenuTrigger({ render, ref, ...rest }: GlassMenuTriggerProps) {
  const menu = useMenu();
  const button = useRef<HTMLButtonElement>(null);
  const latest = useLatest(menu);
  useLayoutEffect(
    () =>
      opensOnPress(button.current!, (how) => {
        const { opening, from, open, setOpen } = latest.current;
        opening.current = how;
        from.current = button.current;
        if (!open) setOpen(true);
      }),
    [],
  );
  useLayoutEffect(() => {
    menu.from.current ??= button.current;
  });
  const props = {
    "aria-haspopup": "menu",
    "aria-expanded": menu.open,
    "data-lg-menu-trigger": "",
    "data-popup-open": menu.open ? "" : undefined,
    ...rest,
    ref: mergeRefs(button, menu.trigger as RefObject<HTMLButtonElement | null>, ref),
  };
  return render ? (
    renderAs("button", render, props)
  ) : (
    <GlassButton {...props} aria-haspopup="menu" />
  );
}

export interface GlassContextMenuTriggerProps extends ComponentPropsWithRef<"div"> {
  readonly render?: ReactElement | undefined;
  /** A selector for what keeps the browser's own menu. */
  readonly ignore?: string | undefined;
}

/** What a context menu belongs to. */
export function GlassContextMenuTrigger({
  render,
  ignore,
  ref,
  ...rest
}: GlassContextMenuTriggerProps) {
  const menu = useMenu();
  const area = useRef<HTMLDivElement>(null);
  const latest = useLatest({ menu, ignore });
  useLayoutEffect(
    () =>
      opensOnHold(
        area.current!,
        (target) =>
          latest.current.ignore !== undefined && target.closest(latest.current.ignore) !== null,
        (at, how) => {
          const { from, opening, setOpen } = latest.current.menu;
          from.current = at;
          opening.current = how;
          setOpen(true);
        },
      ),
    [],
  );
  return renderAs("div", render, {
    "data-lg-context-trigger": "",
    "data-popup-open": menu.open ? "" : undefined,
    ...rest,
    ref: mergeRefs(area, menu.trigger as RefObject<HTMLDivElement | null>, ref),
  });
}

// ---- Its panels ----

interface Panel {
  readonly picker: Picker;
  readonly layer: HTMLElement;
  readonly host: HTMLElement;
  readonly list: HTMLElement;
  readonly side: number;
}
/** The panel a row or a submenu is in. */
const PanelContext = createContext<RefObject<Panel | null> | null>(null);

/** Stays true until what was open has closed. */
function useThere(open: boolean): readonly [boolean, () => void] {
  const [there, setThere] = useState(open);
  if (open && !there) setThere(true);
  return [there || open, () => setThere(false)];
}

const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

interface PanelProps extends ComponentPropsWithRef<"div"> {
  /** Frosted unless it says otherwise, as on iOS, where a menu from clear glass is dark frosted glass. */
  readonly material?: SurfaceOptions["material"];
  readonly appearance?: SurfaceOptions["appearance"];
}

export interface GlassMenuPopupProps extends PanelProps {
  readonly align?: MenuAlign | undefined;
  /** Where it renders: by default the body, or the modal dialog that is open. */
  readonly container?: Element | null | undefined;
}

/** The menu itself. */
export function GlassMenuPopup(props: GlassMenuPopupProps) {
  const menu = useMenu();
  const [there, gone] = useThere(menu.open);
  if (!there) return null;
  // The page around a modal dialog can't be used, so the menu goes inside.
  const container =
    props.container ?? [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.body;
  return createPortal(<Popup {...props} menu={menu} gone={gone} />, container);
}

function Popup({
  menu,
  gone,
  align = "auto",
  material = "regular",
  appearance,
  container: _container,
  children,
  ref,
  ...rest
}: GlassMenuPopupProps & { menu: Menu; gone: () => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const presence = useRef<MenuPresence>(null);
  const panel = useRef<Panel>(null);
  const leave = useRef<() => void>(null);
  const latest = useLatest(menu);
  const surface = useSurface(host, { material, appearance });
  useLayoutEffect(() => {
    // As light or dark as what it belongs to, and read the same way, wherever it renders.
    const trigger = latest.current.trigger.current;
    const engine = theEngine();
    if (trigger?.parentElement) {
      const { colorScheme, direction } = getComputedStyle(trigger.parentElement);
      const glass = trigger.closest("[data-lg-surface]");
      // From clear glass it is always dark, as on iOS.
      const clear = glass && engine.surfaceOf(glass)?.options.material === "clear";
      Object.assign(layer.current!.style, { colorScheme: clear ? "dark" : colorScheme, direction });
    }
    layer.current!.showPopover();
    const elements = { host: host.current!, list: list.current! };
    const { list: rows } = elements;
    const chosen = rows.querySelector<HTMLElement>("[data-current], [aria-checked=true]");
    if (chosen) rows.scrollTop = chosen.offsetTop - (rows.clientHeight - chosen.offsetHeight) / 2;
    const parts = { ...elements, surface: surface.current! };
    const made = new MenuPresence(engine, parts, align);
    const picker = new Picker(engine, layer.current!, () => latest.current.setOpen(false));
    presence.current = made;
    panel.current = {
      picker,
      layer: layer.current!,
      ...elements,
      get side() {
        return made.side;
      },
    };
    const sizes = new ResizeObserver(() => made.fit());
    sizes.observe(elements.host);
    return () => {
      sizes.disconnect();
      picker.remove();
      made.remove();
    };
  }, []);
  useLayoutEffect(() => {
    const made = presence.current!;
    const { picker } = panel.current!;
    if (menu.open) {
      const { from, focused, opening } = latest.current;
      focused.current = document.activeElement as HTMLElement | null;
      const level = {
        host: host.current!,
        list: list.current!,
        highlight: new Highlight(pill.current!),
      };
      leave.current = picker.add(level, opening.current);
      made.open(from.current ?? { x: innerWidth / 2, y: innerHeight / 2 });
      return;
    }
    leave.current?.();
    // Unless what was chosen has taken the focus somewhere else.
    if (layer.current!.contains(document.activeElement)) {
      const { from, focused } = latest.current;
      const back = from.current instanceof HTMLElement ? from.current : focused.current;
      back?.focus({ preventScroll: true, focusVisible: picker.keyed });
    }
    made.close(gone);
  }, [menu.open]);
  return (
    <div
      ref={layer}
      popover="manual"
      data-lg-menu-layer=""
      data-lg-closing={menu.open ? undefined : ""}
      onClick={stop}
      onPointerDown={stop}
      onKeyDown={stop}
      onContextMenu={stop}
    >
      <OnGlass surface={surface}>
        <PanelContext value={panel}>
          <div role="menu" tabIndex={-1} data-lg-menu-popup="" {...rest} ref={mergeRefs(host, ref)}>
            <div ref={list} data-lg-menu-list="">
              <span ref={pill} data-lg-highlight="" aria-hidden="true" />
              {children}
            </div>
          </div>
        </PanelContext>
      </OnGlass>
    </div>
  );
}

// ---- Rows ----

const Check = () => (
  <svg data-lg-check="" viewBox="0 0 15 15" aria-hidden="true">
    <path d="M2.2 8.3 5.6 12 12.6 2.9" />
  </svg>
);
const Chevron = () => (
  <svg data-lg-chevron="" viewBox="0 0 9 15" aria-hidden="true">
    <path d="M2 2 7 7.5 2 13" />
  </svg>
);

interface RowProps extends Omit<ComponentPropsWithRef<"div">, "onSelect"> {
  readonly icon?: ReactNode;
  /** A second, smaller line. */
  readonly detail?: ReactNode;
  /** The row for what is open or chosen now: it keeps the grey behind it. */
  readonly current?: boolean | undefined;
  readonly destructive?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  /** The element to be the row, such as a link. */
  readonly render?: ReactElement | undefined;
}

function Row({
  icon,
  detail,
  current,
  destructive,
  disabled,
  render,
  children,
  before,
  after,
  ...rest
}: RowProps & { before?: ReactNode; after?: ReactNode }) {
  return renderAs("div", render, {
    role: "menuitem",
    tabIndex: -1,
    "data-lg-row": "",
    "data-current": current ? "" : undefined,
    "data-destructive": destructive ? "" : undefined,
    "aria-disabled": disabled || undefined,
    ...rest,
    children: (
      <>
        {before}
        {icon && <span data-lg-row-icon="">{icon}</span>}
        <span data-lg-row-text="">
          {children}
          {detail && <span data-lg-row-detail="">{detail}</span>}
        </span>
        {after}
      </>
    ),
  });
}

export interface GlassMenuItemProps extends RowProps {
  /** Shows a check in front. Left out for a row that can't be checked. */
  readonly checked?: boolean | undefined;
  /** Whether choosing it closes the menu. */
  readonly closeOnSelect?: boolean | undefined;
  /** Chosen, by any means. `preventDefault()` keeps the menu open. */
  readonly onSelect?: ((event: Event) => void) | undefined;
}

export function GlassMenuItem({
  checked,
  closeOnSelect = true,
  onSelect,
  ...rest
}: GlassMenuItemProps) {
  const menu = useMenu();
  return (
    <Row
      {...(checked !== undefined && { role: "menuitemcheckbox", "aria-checked": checked })}
      {...rest}
      before={checked && <Check />}
      onClick={(event) => {
        rest.onClick?.(event);
        onSelect?.(event.nativeEvent);
        if (closeOnSelect && !event.isDefaultPrevented()) menu.setOpen(false);
      }}
    />
  );
}

/** A title over the rows that follow. */
export function GlassMenuHeading(props: ComponentPropsWithRef<"div">) {
  return <div role="presentation" data-lg-menu-heading="" {...props} />;
}

export function GlassMenuSeparator(props: ComponentPropsWithRef<"div">) {
  return <div role="separator" data-lg-menu-separator="" {...props} />;
}

// ---- Submenus ----

interface Submenu {
  readonly open: boolean;
  setOpen(open: boolean): void;
  readonly row: RefObject<HTMLElement | null>;
  /** The row's own props: it is the submenu's title, too. */
  readonly title: RefObject<RowProps>;
}
const SubmenuContext = createContext<Submenu | null>(null);

function useSubmenu(): Submenu {
  const submenu = useContext(SubmenuContext);
  if (!submenu) throw new Error("[liquid-glass] This belongs in a GlassMenuSubmenu.");
  return submenu;
}

export interface GlassMenuSubmenuProps {
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly children?: ReactNode;
}

/** A row that opens into a menu of its own, over the one it is in. */
export function GlassMenuSubmenu({ onOpenChange, children }: GlassMenuSubmenuProps) {
  const [open, setOwn] = useState(false);
  const row = useRef<HTMLElement>(null);
  const title = useRef<RowProps>({});
  const setOpen = (next: boolean) => {
    if (next === open) return;
    setOwn(next);
    onOpenChange?.(next);
  };
  return <SubmenuContext value={{ open, setOpen, row, title }}>{children}</SubmenuContext>;
}

export function GlassMenuSubmenuTrigger({ ref, ...props }: RowProps) {
  const submenu = useSubmenu();
  useLayoutEffect(() => {
    submenu.title.current = props;
  });
  return (
    <Row
      aria-haspopup="menu"
      aria-expanded={submenu.open}
      data-lg-leads=""
      {...props}
      ref={mergeRefs(submenu.row as RefObject<HTMLDivElement | null>, ref)}
      after={<Chevron />}
      onClick={(event) => {
        props.onClick?.(event);
        submenu.setOpen(true);
      }}
    />
  );
}

/** The submenu's rows. */
export function GlassMenuSubmenuPopup(props: PanelProps) {
  const submenu = useSubmenu();
  const parent = useContext(PanelContext);
  const [there, gone] = useThere(submenu.open);
  const layer = parent?.current?.layer;
  if (!there || !layer) return null;
  return createPortal(
    <SubmenuPanel {...props} submenu={submenu} parent={parent} gone={gone} />,
    layer,
  );
}

function SubmenuPanel({
  submenu,
  parent,
  gone,
  material = "regular",
  appearance,
  children,
  ref,
  ...rest
}: PanelProps & { submenu: Submenu; parent: RefObject<Panel | null>; gone: () => void }) {
  const menu = useMenu();
  const host = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const panel = useRef<Panel>(null);
  const presence = useRef<SubmenuPresence>(null);
  const leave = useRef<() => void>(null);
  const latest = useLatest(submenu);
  const surface = useSurface(host, { material, appearance });
  useLayoutEffect(() => {
    const under = parent.current!;
    const elements = { host: host.current!, list: list.current! };
    const parts = { ...elements, surface: surface.current! };
    const made = new SubmenuPresence(
      theEngine(),
      parts,
      submenu.row.current!,
      title.current!,
      under,
    );
    presence.current = made;
    panel.current = { ...elements, picker: under.picker, layer: under.layer, side: under.side };
    return () => {
      leave.current?.();
      made.remove();
    };
  }, []);
  const open = submenu.open && menu.open;
  useLayoutEffect(() => {
    if (open) {
      const level: Level = {
        host: host.current!,
        list: list.current!,
        highlight: new Highlight(pill.current!),
        row: latest.current.row.current!,
        back: () => latest.current.setOpen(false),
      };
      leave.current = panel.current!.picker.add(level);
      presence.current!.open();
      return;
    }
    leave.current?.();
    leave.current = null;
    // It doesn't come back with the menu.
    latest.current.setOpen(false);
    presence.current!.close(gone, !menu.open);
  }, [open]);
  const { onClick: _onClick, ...titled } = submenu.title.current;
  return (
    <OnGlass surface={surface}>
      <PanelContext value={panel}>
        <div
          role="menu"
          tabIndex={-1}
          data-lg-menu-popup="submenu"
          data-lg-closing={open ? undefined : ""}
          {...rest}
          ref={mergeRefs(host, ref)}
        >
          <div ref={list} data-lg-menu-list="">
            <span ref={pill} data-lg-highlight="" aria-hidden="true" />
            <Row
              {...titled}
              ref={title}
              data-lg-title=""
              data-lg-leads=""
              after={<Chevron />}
              onClick={() => submenu.setOpen(false)}
            />
            <GlassMenuSeparator />
            {children}
          </div>
        </div>
      </PanelContext>
    </OnGlass>
  );
}
