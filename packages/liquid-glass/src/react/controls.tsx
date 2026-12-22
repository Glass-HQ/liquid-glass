"use client";

import { Children, createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import type { ComponentPropsWithRef, KeyboardEvent, ReactNode } from "react";
import { PadMotion } from "../controls/pad";
import { SegmentedMotion } from "../controls/segmented";
import { nearest, SliderMotion } from "../controls/slider";
import { SwitchMotion } from "../controls/switch";
import { TabsMotion } from "../controls/tabs";
import { readsLeft } from "../motion/drag";
import { clamp } from "../motion/spring";
import { theEngine } from "../scene/engine";
import type { SurfaceOptions } from "../scene/surface";
import { mergeRefs, useGlass, useLatest } from "./base";
import { GlassSurface } from "./surface";

/** A value the app may keep itself, or leave to the control. */
function useValue<T>(given: T | undefined, initial: T, onChange: ((value: T) => void) | undefined) {
  const [own, setOwn] = useState(initial);
  const value = given === undefined ? own : given;
  const change = (next: T) => {
    if (given === undefined) setOwn(next);
    if (next !== value) onChange?.(next);
  };
  return [value, change] as const;
}

/** Runs when an element's size changes, and once to begin with. */
function onResize(element: HTMLElement, run: () => void): () => void {
  const observer = new ResizeObserver(run);
  observer.observe(element);
  return () => observer.disconnect();
}

// ---- Switch ----

export interface GlassSwitchProps extends Omit<
  ComponentPropsWithRef<"button">,
  "value" | "defaultValue"
> {
  readonly checked?: boolean | undefined;
  readonly defaultChecked?: boolean | undefined;
  readonly onCheckedChange?: ((checked: boolean) => void) | undefined;
  /** The track's colour when it is on. */
  readonly tint?: string | undefined;
  readonly name?: string | undefined;
}

/** A switch whose thumb lifts into a lens while held. */
export function GlassSwitch({
  checked,
  defaultChecked = false,
  onCheckedChange,
  tint,
  name,
  style,
  ref,
  ...rest
}: GlassSwitchProps) {
  const [on, change] = useValue(checked, defaultChecked, onCheckedChange);
  const control = useRef<HTMLButtonElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const motion = useRef<SwitchMotion>(null);
  const latest = useLatest(change);
  useLayoutEffect(() => {
    const parts = { control: control.current!, pill: pill.current!, fill: fill.current! };
    const made = new SwitchMotion(theEngine(), parts, on, (next) => latest.current(next));
    motion.current = made;
    const stop = onResize(parts.control, () => made.layout());
    return () => {
      stop();
      made.remove();
    };
  }, []);
  useLayoutEffect(() => motion.current?.set(on));
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-lg-switch=""
      {...rest}
      ref={mergeRefs(control, ref)}
      style={{ ...style, ...(tint && { "--lg-switch-on": tint }) }}
      onClick={(event) => {
        rest.onClick?.(event);
        // The motion answers to pointers; this is a key press.
        if (event.detail === 0 && !event.defaultPrevented) change(!on);
      }}
    >
      <span data-lg-track="">
        <span data-lg-fill="" ref={fill} />
      </span>
      <span data-lg-thumb="" ref={pill} />
      {name && <input type="hidden" name={name} value={on ? "on" : ""} disabled={!on} />}
    </button>
  );
}

// ---- Slider ----

export interface GlassSliderProps extends Omit<
  ComponentPropsWithRef<"div">,
  "defaultValue" | "onChange"
> {
  readonly value?: number | undefined;
  readonly defaultValue?: number | undefined;
  readonly onValueChange?: ((value: number) => void) | undefined;
  /** When it is let go. */
  readonly onValueCommitted?: ((value: number) => void) | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  /** The smallest change; 0 for any. */
  readonly step?: number | undefined;
  /** Marks at every step. */
  readonly ticks?: boolean | undefined;
  readonly tint?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Whether pressing the track jumps there. */
  readonly jumps?: boolean | undefined;
  readonly name?: string | undefined;
}

/** A slider whose thumb lifts into a lens while dragged. */
export function GlassSlider({
  value: given,
  defaultValue,
  onValueChange,
  onValueCommitted,
  min = 0,
  max = 100,
  step = 1,
  ticks,
  tint,
  disabled = false,
  jumps = true,
  name,
  style,
  ref,
  ...rest
}: GlassSliderProps) {
  const [value, change] = useValue(given, defaultValue ?? min, onValueChange);
  const control = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const motion = useRef<SliderMotion>(null);
  const span = max - min || 1;
  /** The value at a place from 0 to 1, without the noise of the arithmetic. */
  const valueAt = (at: number) => Number((min + at * span).toFixed(6));
  const options = {
    value: (value - min) / span,
    jumps,
    step: step / span,
    onChange: (at: number) => change(valueAt(at)),
    onCommit: (at: number) => onValueCommitted?.(valueAt(at)),
  };
  useLayoutEffect(() => {
    const parts = {
      control: control.current!,
      track: track.current!,
      fill: fill.current!,
      pill: pill.current!,
    };
    const made = new SliderMotion(theEngine(), parts, options);
    motion.current = made;
    const stop = onResize(parts.control, () => made.layout());
    return () => {
      stop();
      made.remove();
    };
  }, []);
  useLayoutEffect(() => {
    if (!motion.current) return;
    motion.current.options = options;
    motion.current.set(options.value);
  });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    rest.onKeyDown?.(event);
    const by = step || span / 100;
    const rtl = readsLeft(event.currentTarget) ? -1 : 1;
    const next = {
      ArrowRight: value + by * rtl,
      ArrowLeft: value - by * rtl,
      ArrowUp: value + by,
      ArrowDown: value - by,
      PageUp: value + span / 10,
      PageDown: value - span / 10,
      Home: min,
      End: max,
    }[event.key];
    if (next === undefined || disabled || event.defaultPrevented) return;
    event.preventDefault();
    const to = valueAt(nearest((next - min) / span, step / span));
    change(to);
    onValueCommitted?.(to);
  };
  const marks = ticks && step > 0 ? Math.min(100, Math.round(span / step)) : 0;
  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-disabled={disabled || undefined}
      data-disabled={disabled ? "" : undefined}
      data-lg-slider=""
      {...rest}
      ref={mergeRefs(control, ref)}
      onKeyDown={onKeyDown}
      style={{ ...style, ...(tint && { "--lg-slider-fill": tint }) }}
    >
      <span data-lg-track="" ref={track}>
        <span data-lg-fill="" ref={fill} />
      </span>
      {marks > 1 && (
        <span data-lg-ticks="">
          {Array.from({ length: marks + 1 }, (_, index) => (
            <span key={index} />
          ))}
        </span>
      )}
      <span data-lg-thumb="" ref={pill} />
      {name && <input type="hidden" name={name} value={value} />}
    </div>
  );
}

// ---- Pad ----

export interface GlassPadProps extends Omit<
  ComponentPropsWithRef<"div">,
  "defaultValue" | "onChange"
> {
  /** Where the handle is, from 0 to 1 and from the top left. */
  readonly value: Place;
  /** Where it is wanted. The app may keep it elsewhere, such as inside a circle. */
  readonly onValueChange: (value: Place) => void;
  /** When it is let go. */
  readonly onValueCommitted?: (() => void) | undefined;
  readonly disabled?: boolean | undefined;
}

export interface Place {
  readonly x: number;
  readonly y: number;
}

/** A slider in two directions, such as a colour wheel: a handle that lifts, on what you draw. */
export function GlassPad({
  value,
  onValueChange,
  onValueCommitted,
  disabled = false,
  ref,
  ...rest
}: GlassPadProps) {
  const control = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const motion = useRef<PadMotion>(null);
  const latest = useLatest({ change: onValueChange, commit: onValueCommitted });
  useLayoutEffect(() => {
    const parts = { control: control.current!, pill: pill.current! };
    const made = new PadMotion(theEngine(), parts, value, {
      change: (at) => latest.current.change(at),
      commit: () => latest.current.commit?.(),
    });
    motion.current = made;
    const stop = onResize(parts.control, () => made.layout());
    return () => {
      stop();
      made.remove();
    };
  }, []);
  useLayoutEffect(() => motion.current?.set(value));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    rest.onKeyDown?.(event);
    const by = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[
      event.key
    ];
    if (!by || disabled || event.defaultPrevented) return;
    event.preventDefault();
    onValueChange({ x: clamp(value.x + by[0]! / 40), y: clamp(value.y + by[1]! / 40) });
    onValueCommitted?.();
  };
  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-valuenow={Math.round(value.x * 100)}
      aria-disabled={disabled || undefined}
      data-disabled={disabled ? "" : undefined}
      data-lg-pad=""
      {...rest}
      ref={mergeRefs(control, ref)}
      onKeyDown={onKeyDown}
    >
      <span data-lg-thumb="" ref={pill} />
    </div>
  );
}

// ---- Choices: segments and tabs ----

interface Choice {
  readonly value: string | null;
  choose(value: string): void;
}
const Choices = createContext<Choice>({ value: null, choose: () => {} });

const itemsIn = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>("[data-lg-item]")];

/** Arrow keys, Home and End move between the items of a row, and choose them. */
function walk(event: KeyboardEvent<HTMLElement>, row: HTMLElement): void {
  const items = itemsIn(row).filter((item) => !item.matches(":disabled"));
  const at = items.indexOf(document.activeElement as HTMLElement);
  const rtl = readsLeft(row) ? -1 : 1;
  const next = {
    ArrowRight: at + rtl,
    ArrowDown: at + 1,
    ArrowLeft: at - rtl,
    ArrowUp: at - 1,
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (next === undefined || event.defaultPrevented) return;
  event.preventDefault();
  const item = items[(next + items.length) % items.length];
  item?.focus();
  item?.click();
}

interface ChoiceProps<Value extends string> {
  readonly value?: Value | null | undefined;
  readonly defaultValue?: Value | undefined;
  readonly onValueChange?: ((value: Value) => void) | undefined;
  /** Choosing what is chosen already, usually to go back to its start. */
  readonly onReselect?: ((value: Value) => void) | undefined;
}

export interface GlassSegmentedProps<Value extends string = string>
  extends Omit<ComponentPropsWithRef<"div">, "defaultValue" | "onChange">, ChoiceProps<Value> {
  /** `tabs` when it switches panels, `radio` when it picks a setting. */
  readonly kind?: "tabs" | "radio" | undefined;
  /** Makes its track glass, for one that floats over content. */
  readonly glass?: boolean | undefined;
}

/** What is chosen, and what choosing does. */
function useChoice<Value extends string>(
  given: Value | null | undefined,
  first: Value | undefined,
  onChange: ((value: Value) => void) | undefined,
  onReselect: ((value: Value) => void) | undefined,
): Choice {
  const [value, change] = useValue<string | null>(
    given,
    first ?? null,
    onChange as ((value: string | null) => void) | undefined,
  );
  const choose = (next: string) => (next === value ? onReselect?.(next as Value) : change(next));
  return { value, choose };
}

const Kind = createContext<"tabs" | "radio">("radio");

/** A choice between a few segments. Its pill lifts into a lens when dragged. */
export function GlassSegmented<Value extends string = string>({
  value: given,
  defaultValue,
  onValueChange,
  onReselect,
  kind = "radio",
  glass,
  children,
  ref,
  ...rest
}: GlassSegmentedProps<Value>) {
  const { value, choose } = useChoice(given, defaultValue, onValueChange, onReselect);
  const control = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const motion = useRef<SegmentedMotion>(null);
  const latest = useLatest(choose);
  useLayoutEffect(() => {
    const parts = { control: control.current!, pill: pill.current! };
    const made = new SegmentedMotion(theEngine(), parts, (index) => {
      const next = itemsIn(parts.control)[index]?.dataset["lgItem"];
      if (next !== undefined) latest.current(next);
    });
    motion.current = made;
    const stop = onResize(parts.control, () => made.layout(itemsIn(parts.control)));
    return () => {
      stop();
      made.remove();
    };
  }, []);
  const count = Children.count(children);
  useLayoutEffect(() => {
    const items = itemsIn(control.current!);
    motion.current?.layout(items);
  }, [count]);
  useLayoutEffect(() => {
    motion.current?.select(
      itemsIn(control.current!).findIndex((item) => item.dataset["lgItem"] === value),
    );
  }, [value, count]);
  const props = {
    ...rest,
    ref: mergeRefs(control, ref),
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      rest.onKeyDown?.(event);
      walk(event, event.currentTarget);
    },
    children: (
      <>
        <span data-lg-pill="" ref={pill} hidden={value === null} />
        <Kind value={kind}>
          <Choices value={{ value, choose }}>{children}</Choices>
        </Kind>
      </>
    ),
  };
  const role = kind === "tabs" ? "tablist" : "radiogroup";
  return glass ? (
    <GlassSurface interactive role={role} data-lg-segmented="glass" radius="capsule" {...props} />
  ) : (
    <div role={role} data-lg-segmented="" {...props} />
  );
}

export interface GlassSegmentedItemProps extends ComponentPropsWithRef<"button"> {
  readonly value: string;
}

export function GlassSegmentedItem({ value, children, ...rest }: GlassSegmentedItemProps) {
  const choice = useContext(Choices);
  const tabs = useContext(Kind) === "tabs";
  const selected = choice.value === value;
  return (
    <button
      type="button"
      role={tabs ? "tab" : "radio"}
      {...(tabs ? { "aria-selected": selected } : { "aria-checked": selected })}
      tabIndex={selected || choice.value === null ? 0 : -1}
      data-lg-item={value}
      data-lg-segment=""
      data-selected={selected ? "" : undefined}
      {...rest}
      onClick={(event) => {
        rest.onClick?.(event);
        if (event.detail === 0) choice.choose(value);
      }}
    >
      {children}
    </button>
  );
}

export interface GlassTabBarProps<Value extends string = string>
  extends
    Omit<ComponentPropsWithRef<"div">, "defaultValue" | "onChange">,
    ChoiceProps<Value>,
    SurfaceOptions {}

const Tinted = createContext(false);

/** iOS's floating tab bar. The selection lifts into a lens and follows the finger. */
export function GlassTabBar<Value extends string = string>({
  value: given,
  defaultValue,
  onValueChange,
  onReselect,
  material,
  appearance,
  tint,
  radius = "capsule",
  children,
  ref,
  ...rest
}: GlassTabBarProps<Value>) {
  const { value, choose } = useChoice(given, defaultValue, onValueChange, onReselect);
  const control = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const tinted = useRef<HTMLDivElement>(null);
  const motion = useRef<TabsMotion>(null);
  const latest = useLatest(choose);
  const { light } = useGlass(control, { material, appearance, tint, radius });
  useLayoutEffect(() => {
    const parts = {
      control: control.current!,
      pill: pill.current!,
      row: row.current!,
      tinted: tinted.current!,
    };
    const made = new TabsMotion(theEngine(), light, parts, (index) => {
      const next = itemsIn(parts.row)[index]?.dataset["lgItem"];
      if (next !== undefined) latest.current(next);
    });
    motion.current = made;
    const stop = onResize(parts.control, () =>
      made.layout(itemsIn(parts.row), itemsIn(parts.tinted)),
    );
    return () => {
      stop();
      made.remove();
    };
  }, []);
  const count = Children.count(children);
  useLayoutEffect(() => {
    motion.current?.layout(itemsIn(row.current!), itemsIn(tinted.current!));
  }, [count]);
  useLayoutEffect(() => {
    motion.current?.select(
      itemsIn(row.current!).findIndex((item) => item.dataset["lgItem"] === value),
    );
  }, [value, count]);
  return (
    <div
      role="tablist"
      data-lg-tabbar=""
      {...rest}
      ref={mergeRefs(control, ref)}
      onKeyDown={(event) => {
        rest.onKeyDown?.(event);
        walk(event, row.current!);
      }}
    >
      <span data-lg-pill="" ref={pill} hidden={value === null} />
      <Choices value={{ value, choose }}>
        <div data-lg-tabs="" ref={row}>
          {children}
        </div>
        <Tinted value>
          <div data-lg-tabs="tinted" ref={tinted} aria-hidden="true" inert>
            {children}
          </div>
        </Tinted>
      </Choices>
    </div>
  );
}

export interface GlassTabProps extends Omit<ComponentPropsWithRef<"button">, "value"> {
  readonly value: string;
  readonly icon?: ReactNode;
  readonly label?: ReactNode;
}

export function GlassTab({ value, icon, label, children, ref, id, ...rest }: GlassTabProps) {
  const choice = useContext(Choices);
  const copy = useContext(Tinted);
  const selected = choice.value === value;
  return (
    <button
      type="button"
      data-lg-item={value}
      data-lg-tab=""
      data-selected={selected ? "" : undefined}
      {...rest}
      {...(!copy && {
        ref,
        id,
        role: "tab",
        "aria-selected": selected,
        tabIndex: selected || choice.value === null ? 0 : -1,
      })}
      onClick={(event) => {
        rest.onClick?.(event);
        if (event.detail === 0) choice.choose(value);
      }}
    >
      {icon && <span data-lg-tab-icon="">{icon}</span>}
      <span data-lg-tab-label="">{label ?? children}</span>
    </button>
  );
}
