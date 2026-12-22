/**
 * How a menu opens: the button's glass and the menu's are one drop that flows from one shape into
 * the other. Two shapes that melt together: the menu growing out of the button, and the button
 * shrinking into a dot on its way to the menu. A bar's button takes the whole bar along.
 */

import type { Engine } from "../scene/engine";
import type { Look, Place, Surface } from "../scene/surface";
import { boxOf, shapeOf } from "../scene/surface";
import type { Box } from "../optics/area";
import { at, mixRecipes, outset } from "../optics/recipe";
import { clamp, mix, reducedMotion, Spring } from "../motion/spring";
import type { Timing } from "../motion/spring";
import { cut, softened } from "./cut";
import { boxAround, glassOf } from "./pieces";
import type { Source } from "./pieces";

const { max, min } = Math;

const opens: Timing = [0.35, 0.75];
const closes: Timing = [0.49, 0.8];

const nothing = () => null;

const centreOf = ({ x, y, width, height }: Box) => ({ x: x + width / 2, y: y + height / 2 });

class Blob {
  readonly x = new Spring(0, opens);
  readonly y = new Spring(0, opens);
  readonly width = new Spring(0, opens);
  readonly height = new Spring(0, opens);
  readonly scale = new Spring(0, opens);
  readonly radius = new Spring(0, opens);
  readonly kick = new Spring(0, opens);

  to(state: BlobState, timing: Timing): void {
    for (const name of ["x", "y", "width", "height", "scale", "radius"] as const)
      this[name].to(state[name], timing);
  }

  jump(state: BlobState): void {
    for (const name of ["x", "y", "width", "height", "scale", "radius"] as const)
      this[name].jump(state[name]);
  }

  step(dt: number): boolean {
    const { x, y, width, height, radius, kick, scale } = this;
    const moving = [x, y, width, height, radius, kick].map((it) => it.step(dt, 0.1));
    return [scale.step(dt, 1e-3), ...moving].includes(true);
  }

  get box(): Box {
    const scale = max(0, this.scale.value);
    const width = max(0, this.width.value) * scale;
    const height = max(0, this.height.value) * scale;
    return {
      x: this.x.value - width / 2,
      y: this.y.value + scale * this.kick.value - height / 2,
      width,
      height,
    };
  }

  get corner(): number {
    const most = min(this.width.value, this.height.value) / 2;
    return clamp(this.radius.value, 0, most) * this.scale.value;
  }
}

interface BlobState {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly radius: number;
}

export interface MorphParts {
  /** The menu's glass, already where the open menu belongs. */
  readonly surface: Surface;
  readonly list: HTMLElement;
  /** What it opens from. If that is glass, it flows into the menu. */
  readonly source: Source;
  readonly radius: number;
}

export class Morph {
  readonly #engine: Engine;
  readonly #parts: MorphParts;
  readonly #menu = new Blob();
  readonly #face = new Blob();
  /** How much of the menu's and of the source's content shows. */
  readonly #shown = new Spring(0, opens);
  readonly #faceShown = new Spring(1, opens);
  readonly #soft = new Spring(0, [0.07, 1]);
  readonly #blur = new Spring(0, [0.21, 1]);
  readonly #zoom = new Spring(1, [0.21, 1]);
  /** From the menu's glass to the source's. */
  readonly #glass = new Spring(0, [0.35, 0.85]);
  readonly #undrive: readonly (() => void)[];
  /** The menu and the glass it grows from, in the viewport. */
  #to: Box;
  #from!: Box;
  /** The source's faces before they move, and the box around them. */
  #homes!: readonly Box[];
  #around!: Box;
  #time = 0;
  #later: { at: number; run: () => void }[] = [];
  #open = false;
  #done: (() => void) | undefined;

  constructor(engine: Engine, parts: MorphParts, menu: Box) {
    this.#engine = engine;
    this.#parts = parts;
    this.#to = menu;
    this.#measure();
    const { faces } = parts.source;
    this.#undrive = faces.map((face) => engine.drive(face));
    // The menu's glass covers the button, so it shows the button's face on top.
    for (const face of faces) engine.roles.set(face, { only: parts.surface.id, front: true });
    this.#menu.jump(this.#collapsed());
    this.#face.jump(this.#source());
  }

  /** Finds where the source is when it isn't on its way into the menu. */
  #measure(): void {
    const { source } = this.#parts;
    const { faces } = source;
    const moved = faces.map(({ style }) => style.transform);
    for (const { style } of faces) style.transform = "";
    this.#homes = faces.map(boxOf);
    this.#around = boxAround(faces);
    this.#from = glassOf(source);
    for (const [i, { style }] of faces.entries()) style.transform = moved[i]!;
  }

  #collapsed(): BlobState {
    const { width, height } = this.#to;
    const scale = (min(this.#from.width, this.#from.height) * 0.5) / max(width, height);
    return { ...centreOf(this.#from), width, height: width, scale, radius: width / 2 };
  }

  #source(): BlobState {
    const { width, height } = this.#from;
    return { ...centreOf(this.#from), width, height, scale: 1, radius: min(width, height) / 2 };
  }

  open(): void {
    this.#go(true, opens);
    const { height } = this.#to;
    const timing: Timing = opens;
    const target = { ...centreOf(this.#to), width: this.#to.width, height, scale: 1 };
    this.#menu.to({ ...target, radius: this.#to.width }, timing);
    const side = min(this.#from.width, this.#from.height);
    const a = centreOf(this.#from);
    const b = centreOf(this.#to);
    this.#face.to(
      {
        x: mix(a.x, b.x, 0.25),
        y: mix(a.y, b.y, 0.25),
        width: side,
        height: side,
        scale: 0.25,
        radius: side / 2,
      },
      timing,
    );
    this.#face.width.to(side, [0.21, 1]);
    this.#face.height.to(side, [0.21, 1]);
    this.#kick(this.#menu, 1, timing);
    this.#later.push(
      { at: 0.07, run: () => this.#menu.radius.to(this.#parts.radius, timing) },
      { at: 0.084, run: () => this.#clear() },
      { at: 0.21, run: () => this.#soft.to(0, [0.42, 1]) },
    );
  }

  /** `menu` is where the menu is by now. */
  close(done: () => void, menu: Box): void {
    const { source, list } = this.#parts;
    this.#done = done;
    this.#to = menu;
    if (source.faces[0]!.isConnected) this.#measure();
    // Under a submenu it is dimmed already.
    this.#shown.value = min(this.#shown.value, Number(list.style.opacity || 1));
    this.#go(false, closes);
    this.#menu.to(this.#collapsed(), closes);
    this.#face.to(this.#source(), closes);
    this.#kick(this.#menu, 1, closes);
    this.#face.kick.to(-this.#kickOf() / 2, closes);
    this.#later.push(
      { at: 0.07, run: () => this.#clear() },
      { at: 0.07, run: () => this.#soft.to(0, [0.42, 1]) },
      { at: 0.105, run: () => this.#face.kick.to(0, closes) },
    );
  }

  #go(open: boolean, timing: Timing): void {
    this.#open = open;
    this.#parts.surface.look = this.#look;
    this.#time = 0;
    this.#later = [];
    this.#shown.to(open ? 1 : 0, reducedMotion() ? [0.2, 1] : timing);
    this.#faceShown.to(open ? 0 : 1, timing);
    this.#glass.to(open ? 0 : 1);
    // A menu of one row, as low as a mouse has it, would melt away whole in all of it.
    this.#soft.to(20 * clamp(this.#to.height / 64), [0.07, 1]);
    this.#blur.to(4, [0.21, 1]);
    this.#zoom.to(mix(1.65, 1.2, clamp((this.#to.height - 215) / 305)), [0.21, 1]);
    this.#engine.animate(this.#step);
  }

  #clear(): void {
    this.#blur.to(0, [0.315, 0.8]);
    this.#zoom.to(1, [0.315, 0.8]);
  }

  /** The menu drops away from its button and swings back. */
  #kickOf(): number {
    const down = centreOf(this.#to).y >= centreOf(this.#from).y;
    return (down ? 80 : -80) * clamp((this.#to.height - 60) / 140, 0.5, 1);
  }

  #kick(blob: Blob, strength: number, timing: Timing): void {
    blob.kick.to(this.#kickOf() * strength, [0.14, 1]);
    this.#later.push({ at: 0.07, run: () => blob.kick.to(0, timing) });
  }

  readonly #step = (dt: number): boolean => {
    const { surface } = this.#parts;
    let moving = [
      this.#menu.step(dt),
      this.#face.step(dt),
      this.#shown.step(dt),
      this.#faceShown.step(dt),
      this.#soft.step(dt, 0.05),
      this.#blur.step(dt, 0.02),
      this.#zoom.step(dt),
      this.#glass.step(dt),
    ].includes(true);
    this.#time += dt;
    while (this.#later[0] && this.#later[0].at <= this.#time) this.#later.shift()!.run();
    if (this.#later.length > 0) moving = true;
    if (moving) {
      const { surface: glass, faces } = this.#parts.source;
      for (const face of faces) glass?.away.add(face);
      this.#place();
      return true;
    }
    if (this.#open) {
      this.#parts.list.style.cssText = "";
      return false;
    }
    surface.look = nothing;
    this.#finish();
    return false;
  };

  /** Follows a menu that changed size while open. */
  resize(menu: Box): void {
    this.#to = menu;
    if (this.#later.length > 0) return;
    this.#menu.jump({
      ...centreOf(menu),
      width: menu.width,
      height: menu.height,
      scale: 1,
      radius: this.#parts.radius,
    });
    this.#engine.invalidate();
  }

  #place(): void {
    const { list, source } = this.#parts;
    const faceShown = String(clamp(this.#faceShown.value));
    if (reducedMotion()) {
      list.style.opacity = String(clamp(this.#shown.value));
      for (const { style } of source.faces) style.opacity = faceShown;
      return;
    }
    const box = this.#menu.box;
    const scale = max(1e-3, this.#menu.scale.value);
    const zoom = this.#zoom.value;
    const middle = centreOf(box);
    const size = scale * zoom;
    // The list hangs from the top of its shape at its own width, and zooms about the middle.
    const x = middle.x - (this.#to.width * size) / 2 - this.#to.x;
    const y = middle.y - (box.height * zoom) / 2 - this.#to.y;
    list.style.transformOrigin = "0 0";
    list.style.transform = `translate(${x}px, ${y}px) scale(${size})`;
    const local = { ...box, x: box.x - this.#to.x, y: box.y - this.#to.y };
    const shape = softened({ box: local, radius: this.#menu.corner }, this.#soft.value);
    cut(list, shape, { x, y }, size);
    list.style.opacity = String(clamp(this.#shown.value));
    const blur = this.#blur.value + 4 * max(0, 1 - this.#shown.value);
    list.style.filter = blur > 0.05 ? `blur(${blur / size}px)` : "";
    // The faces shrink together, towards their middle, and the drop closes in on them faster.
    const drop = softened({ box: this.#face.box, radius: this.#face.corner }, this.#soft.value);
    const now = centreOf(this.#face.box);
    const before = centreOf(this.#from);
    const shrunk = this.#shrunk;
    const soft = (4 * max(0, 1 - this.#faceShown.value)) / shrunk;
    for (const [i, face] of source.faces.entries()) {
      const home = this.#homes[i]!;
      const corner = {
        x: now.x + (home.x - before.x) * shrunk,
        y: now.y + (home.y - before.y) * shrunk,
      };
      const dx = corner.x - home.x + (home.width * (shrunk - 1)) / 2;
      const dy = corner.y - home.y + (home.height * (shrunk - 1)) / 2;
      face.style.transform = `translate(${dx}px, ${dy}px) scale(${shrunk})`;
      face.style.opacity = faceShown;
      face.style.filter = soft > 0.05 ? `blur(${soft}px)` : "";
      cut(face, drop, corner, (shrunk * home.width) / face.offsetWidth);
    }
  }

  /** The size of the source's faces, of what it was. */
  get #shrunk(): number {
    return max(1e-3, this.#face.scale.value);
  }

  readonly #look = (place: Place, surface: Surface): Look => {
    const { x, y, width, height } = this.#to;
    const side = min(width, height);
    const menu = surface.recipe(side, devicePixelRatio);
    const margin = outset(menu) + 24;
    const local = (box: Box): Box => ({ ...box, x: box.x - x, y: box.y - y });
    const from = local(this.#from);
    const left = min(0, from.x) - margin;
    const top = min(0, from.y) - margin;
    const box = {
      x: left,
      y: top,
      width: max(place.width, from.x + from.width) + margin - left,
      height: max(place.height, from.y + from.height) + margin - top,
    };
    if (reducedMotion()) {
      const recipe = menu.slice();
      recipe[at.opacity] = clamp(this.#shown.value);
      const whole = shapeOf({ x: 0, y: 0, width, height }, this.#parts.radius);
      return { box, recipe, shapes: Float32Array.from(whole) };
    }
    const { surface: glass, faces } = this.#parts.source;
    const small = (glass ?? surface).recipe(
      min(this.#from.width, this.#from.height),
      devicePixelRatio,
    );
    const shapes = shapeOf(local(this.#menu.box), this.#menu.corner);
    if (glass) {
      // The button may still be springing back from the press, and the drop goes along with it.
      const now = boxAround(faces);
      const face = this.#face.box;
      const sprung = now.width / (this.#around.width * this.#shrunk);
      const middle = centreOf(now);
      const [width, height] = [face.width * sprung, face.height * sprung];
      const drop = { x: middle.x - width / 2, y: middle.y - height / 2, width, height };
      shapes.push(...shapeOf(local(drop), this.#face.corner * sprung));
    }
    const recipe = mixRecipes(menu, small, clamp(this.#glass.value)).slice();
    // With no glass to turn back into, it goes as it came: out of nothing.
    if (!glass) recipe[at.opacity] = clamp(this.#shown.value * 4);
    return { box, recipe, shapes: Float32Array.from(shapes), soft: this.#soft.value };
  };

  /** Gives the button back. */
  #finish(): void {
    const { faces, surface } = this.#parts.source;
    for (const face of faces) {
      for (const name of ["transform", "opacity", "filter", "clipPath"] as const)
        face.style[name] = "";
      this.#engine.roles.delete(face);
      surface?.away.delete(face);
    }
    for (const undo of this.#undrive) undo();
    this.#done?.();
  }

  /** Stops where it is. */
  remove(): void {
    this.#done = undefined;
    this.#later = [];
    this.#finish();
  }
}
