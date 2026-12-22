/** The segmented control. The selected segment's pill lifts when dragged to another. */

import type { Engine } from "../scene/engine";
import { onDrag, pullOf } from "../motion/drag";
import { Lens } from "../motion/lens";
import { band, Spring } from "../motion/spring";

interface Segment {
  readonly element: HTMLElement;
  readonly left: number;
  readonly width: number;
}

const grows = [24, 16] as const;
/** A finger moves this far before it counts as a drag. */
const slop = 4;

export interface SelectionParts {
  readonly control: HTMLElement;
  readonly pill: HTMLElement;
}

export class SegmentedMotion {
  readonly #engine: Engine;
  readonly #parts: SelectionParts;
  readonly #lens: Lens;
  readonly #x = new Spring(0, [0.4, 0.85]);
  readonly #width = new Spring(0, [0.25, 1]);
  readonly #stop: () => void;
  #segments: Segment[] = [];
  #height = 0;
  #inset = 2;
  /** Its track is glass. */
  #floats = false;
  #selected = -1;
  #over: number | undefined;

  constructor(engine: Engine, parts: SelectionParts, onSelect: (index: number) => void) {
    this.#engine = engine;
    this.#parts = parts;
    this.#lens = new Lens(engine, { material: "lens", control: parts.control, pill: parts.pill });
    let start = 0;
    let pressed = -1;
    let moved = false;
    const dim = (index: number) => {
      for (const [at, { element }] of this.#segments.entries())
        element.toggleAttribute("data-pressed", at === index);
    };
    this.#stop = onDrag(parts.control, {
      down: ({ x }) => {
        pressed = this.#at(x);
        if (this.#segments[pressed]?.element.matches(":disabled")) return false;
        start = x;
        if (pressed === this.#selected) {
          this.#over = pressed;
          moved = false;
          this.#lens.lift();
          this.#run();
        } else dim(pressed);
      },
      move: ({ x, y }, event) => {
        if (this.#over === undefined) {
          const away = Math.max(-x, x - parts.control.offsetWidth, -y, y - this.#height) > 70;
          pressed = away ? -1 : this.#at(x);
          dim(pressed);
          return;
        }
        if (Math.abs(x - start) >= slop) moved = true;
        this.#over = this.#at(this.#centre(this.#selected) + x - start);
        const centre = this.#centre(this.#over);
        const wanted = this.#centre(this.#selected) + x - start;
        const low = this.#over === 0 ? centre : -Infinity;
        const high = this.#over === this.#segments.length - 1 ? centre : Infinity;
        const inside = Math.min(high, Math.max(low, wanted));
        this.#x.to(inside + band(wanted - inside, pullOf(event)), [0.2, 0.85]);
        this.#width.to(this.#pillWidth(this.#over));
        this.#run();
      },
      up: (_, cancelled) => {
        const dragged = this.#over !== undefined;
        const next = cancelled ? this.#selected : (this.#over ?? pressed);
        this.#over = undefined;
        dim(-1);
        if (next < 0) return;
        const changed = next !== this.#selected;
        // A tap on another segment lifts the pill for its flight there.
        if (!dragged && changed) this.#lens.lift();
        this.select(next);
        this.#lens.lower();
        if (changed || !(cancelled || moved)) onSelect(next);
      },
    });
  }

  #at(x: number): number {
    const last = this.#segments.length - 1;
    const index = this.#segments.findIndex(({ left, width }) => x < left + width);
    return index < 0 ? last : index;
  }

  #centre(index: number): number {
    const segment = this.#segments[index];
    return segment ? segment.left + segment.width / 2 : 0;
  }

  #pillWidth(index: number): number {
    return Math.max(0, (this.#segments[index]?.width ?? 0) - 2 * this.#inset);
  }

  select(index: number): void {
    const first = this.#selected < 0;
    if (index === this.#selected && !this.#lens.lifted && this.#x.target === this.#centre(index))
      return;
    this.#selected = index;
    if (this.#over !== undefined) return;
    this.#x.to(this.#centre(index), [0.4, 0.85]);
    this.#width.to(this.#pillWidth(index));
    if (first) {
      this.#x.jump(this.#x.target);
      this.#width.jump(this.#width.target);
    }
    this.#run();
  }

  /** Measures its segments again. */
  layout(items: readonly HTMLElement[]): void {
    const { control } = this.#parts;
    this.#height = control.offsetHeight;
    // 2 in 32 on a plain track, 4 in 48 on glass.
    this.#floats = control.dataset["lgSegmented"] === "glass";
    this.#inset = this.#height / (this.#floats ? 12 : 16);
    this.#forget();
    this.#segments = items.map((element) => ({
      element,
      left: element.offsetLeft,
      width: element.offsetWidth,
    }));
    for (const element of items)
      this.#engine.roles.set(element, { content: this.#lens.surface.id });
    if (this.#over !== undefined || this.#selected < 0) return;
    this.#x.jump(this.#centre(this.#selected));
    this.#width.jump(this.#pillWidth(this.#selected));
    this.#run();
  }

  #forget(): void {
    for (const { element } of this.#segments) this.#engine.roles.delete(element);
  }

  readonly #step = (dt: number): boolean => {
    const moving = [this.#x.step(dt, 0.01), this.#width.step(dt, 0.01)].includes(true);
    const width = this.#width.value;
    const height = this.#height - 2 * this.#inset;
    const k = this.#height / (this.#floats ? 48 : 32);
    this.#lens.place(
      { x: this.#x.value, y: this.#height / 2 },
      [width, height],
      [width + grows[0] * k, height + grows[1] * k],
    );
    return this.#lens.step(dt) || moving;
  };

  #run(): void {
    this.#engine.animate(this.#step);
  }

  remove(): void {
    this.#stop();
    this.#forget();
    this.#lens.remove();
  }
}
