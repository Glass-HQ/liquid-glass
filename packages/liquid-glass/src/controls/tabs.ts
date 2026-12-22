/**
 * The tab bar. Its selection is a pill that lifts into a lens under the finger; through the lens
 * the tabs are tinted and a little larger. Pulled past its ends, the whole bar gives.
 */

import type { Engine } from "../scene/engine";
import { byMouse, onDrag } from "../motion/drag";
import { Flex } from "../motion/flex";
import { Lens } from "../motion/lens";
import { clamp, Spring } from "../motion/spring";
import type { SelectionParts } from "./segmented";
import { Bender } from "./press";
import type { Light } from "./press";

const inset = 4;
/** How much larger the lens is, on a bar of iOS's height. */
const grows = 16 / 62;
const magnified = 0.16;

export interface TabParts extends SelectionParts {
  /** The tabs, and their tinted copy that only the lens shows. */
  readonly row: HTMLElement;
  readonly tinted: HTMLElement;
}

export class TabsMotion {
  readonly #engine: Engine;
  readonly #parts: TabParts;
  readonly #lens: Lens;
  readonly #flex = new Flex();
  readonly #bender: Bender;
  readonly #x = new Spring(0, [0.4, 0.85]);
  readonly #light: Light;
  readonly #stop: () => void;
  readonly #undo: (() => void)[] = [];
  #copies: HTMLElement[] = [];
  #tabs: { left: number; width: number }[] = [];
  #size = { width: 0, height: 0 };
  #selected = -1;
  #held = false;
  #dragged = false;
  #landing = false;
  #scale = "";

  constructor(engine: Engine, light: Light, parts: TabParts, onSelect: (index: number) => void) {
    this.#engine = engine;
    this.#light = light;
    this.#bender = new Bender(parts.control);
    this.#parts = parts;
    this.#lens = new Lens(engine, { material: "lens", control: parts.control, pill: parts.pill });
    engine.roles.set(parts.row, { except: this.#lens.surface.id });
    engine.roles.set(parts.tinted, {
      only: this.#lens.surface.id,
      content: this.#lens.surface.id,
    });
    this.#undo.push(engine.drive(parts.control));
    let anchor = 0;
    let start = 0;
    let over = 0;
    this.#stop = onDrag(parts.control, {
      down: (at, event) => {
        over = this.#at(at.x);
        anchor = at.x - this.#centre(over);
        start = at.x;
        this.#held = true;
        this.#dragged = this.#landing = false;
        this.#lens.lift();
        this.#x.to(this.#centre(over), [0.4, 0.85]);
        this.#flex.press(at, this.#size.width, this.#size.height, byMouse(event));
        this.#run();
      },
      move: (at) => {
        this.#flex.move(at);
        if (Math.abs(at.x - start) >= inset) this.#dragged = true;
        if (this.#dragged) {
          const half = (this.#tabs[over]?.width ?? 0) / 2;
          this.#x.to(clamp(at.x - anchor, half, this.#size.width - half), [0.2, 0.85]);
          over = this.#at(at.x);
        }
        this.#run();
      },
      up: (_, cancelled) => {
        this.#held = false;
        this.#flex.release();
        const next = cancelled ? this.#selected : over;
        const again = next === this.#selected;
        // It is let go over its tab, not wherever the finger left.
        if (Math.abs(this.#x.value - this.#x.target) < 8) this.#lens.lower();
        else this.#landing = true;
        this.#selected = next;
        this.#x.to(this.#centre(next), [0.4, 0.85]);
        if (!cancelled && (!again || !this.#dragged)) onSelect(next);
        this.#run();
      },
    });
  }

  /** The tab under a point. Neighbours overlap, and the selected one goes first. */
  #at(x: number): number {
    const has = ({ left, width }: { left: number; width: number }) => x >= left && x < left + width;
    const selected = this.#tabs[this.#selected];
    if (selected && has(selected)) return this.#selected;
    let best = 0;
    for (const index of this.#tabs.keys())
      if (Math.abs(this.#centre(index) - x) < Math.abs(this.#centre(best) - x)) best = index;
    return best;
  }

  #centre(index: number): number {
    const tab = this.#tabs[index];
    return tab ? tab.left + tab.width / 2 : 0;
  }

  select(index: number): void {
    if (this.#held || index === this.#selected) return;
    const first = this.#selected < 0;
    this.#selected = index;
    this.#x.to(this.#centre(index), [0.4, 0.85]);
    if (first) this.#x.jump(this.#x.target);
    this.#run();
  }

  layout(items: readonly HTMLElement[], copies: readonly HTMLElement[]): void {
    const { control } = this.#parts;
    this.#size = { width: control.offsetWidth, height: control.offsetHeight };
    this.#tabs = items.map((element) => ({ left: element.offsetLeft, width: element.offsetWidth }));
    if (copies.some((copy, index) => copy !== this.#copies[index])) {
      for (const undo of this.#undo.splice(1)) undo();
      for (const copy of copies) this.#undo.push(this.#engine.drive(copy));
      this.#copies = [...copies];
    }
    if (this.#held || this.#selected < 0) return;
    this.#x.jump(this.#centre(this.#selected));
    this.#run();
  }

  readonly #step = (dt: number): boolean => {
    const moving = [this.#x.step(dt, 0.01), this.#flex.step(dt)].includes(true);
    if (this.#landing && Math.abs(this.#x.value - this.#x.target) < 8) {
      this.#landing = false;
      this.#lens.lower();
    }
    const { width, height } = this.#size;
    const tab = this.#tabs[Math.max(0, this.#selected)]?.width ?? width;
    const rest = [tab, height - 2 * inset] as const;
    const lifted = [rest[0] + grows * height, rest[1] + grows * height] as const;
    this.#lens.place({ x: this.#x.value, y: height / 2 }, rest, lifted);
    const lens = this.#lens.step(dt);
    const scale = `scale(${1 + magnified * clamp(this.#lens.size.value)})`;
    if (scale !== this.#scale) {
      this.#scale = scale;
      for (const copy of this.#copies) copy.style.transform = scale;
    }
    this.#bender.apply(this.#flex);
    this.#light(this.#flex.light);
    return lens || moving || this.#held;
  };

  #run(): void {
    this.#engine.animate(this.#step);
  }

  remove(): void {
    this.#stop();
    for (const undo of this.#undo) undo();
    this.#engine.roles.delete(this.#parts.row);
    this.#engine.roles.delete(this.#parts.tinted);
    this.#lens.remove();
  }
}
