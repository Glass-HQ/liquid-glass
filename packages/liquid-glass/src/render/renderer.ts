/**
 * Draws glass.
 *
 * It works like a browser's compositor. The page arrives as a list of layers in paint order:
 * tiles of drawn content, live images, and other glass. For each surface the renderer puts
 * together the part of the page behind it, blurs that into a chain of ever softer levels, and
 * runs the glass shader over it. What changed behind a surface since last time is a rectangle, and
 * only as much of the glass is drawn again as can show it. That is what changed for the glass above.
 *
 * It draws in the same task as the page's own changes, never in a worker: a picture from a worker
 * gets on screen when it likes, a frame before or after the elements it belongs to.
 */

import { backdropArea, backdropDensity, shapeSize } from "../optics/area";
import { tintMatrix, toneMatrix } from "../optics/color";
import { at, recipeLength, spread } from "../optics/recipe";
import { spaceSize } from "./page";
import type { Frost, Layer, Spaces, SurfaceFrame } from "./page";
import blurSource from "./blur.frag?raw";
import frostSource from "./frost.frag?raw";
import { createTarget, deleteTarget, Program, TargetPool } from "./gl";
import type { Target } from "./gl";
import glassSource from "./glass.frag?raw";
import vertexSource from "./glass.vert?raw";
import tileSource from "./tile.frag?raw";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Origin = Pick<Rect, "x" | "y">;

interface Image {
  texture: WebGLTexture | null;
  version: number;
  width: number;
  height: number;
}

interface Surface {
  readonly id: number;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  /** How it looked by itself, and what was behind it from the corner of its area on. */
  signature: number[];
  pieces: readonly Piece[];
  area: Rect;
  /** The frame it was last looked at, and the part of it that was drawn again then, if any. */
  seen: number;
  damage: Rect | undefined;
  /** All that changed behind it since it was last drawn whole, from the corner of its area on. */
  changed: Rect | undefined;
  /** Whether the brightness behind it has been read since it changed. */
  measured: boolean;
  frame: SurfaceFrame | null;
  /** Kept while other glass lies over this one, and when it last did. */
  output: Target | null;
  outputUsed: number;
}

/** One image to draw into a backdrop, in viewport pixels. */
interface Piece {
  /** What it is a picture of: glass, or a version of an image. */
  readonly of: number;
  readonly texture: WebGLTexture | null;
  /** The part of the texture to draw. */
  readonly source: readonly number[];
  readonly rect: Rect;
  readonly clip: Rect;
  readonly clipRadius: number;
  readonly opacity: number;
  /** Goes over the glass. */
  readonly front: boolean;
  /** Is the lens's own content, not what is behind it. */
  readonly content: boolean;
  /** It blurs what is drawn so far, in place of drawing something. */
  readonly frost?: Frost | undefined;
  /** Glass of which a part looks different than a frame ago. */
  readonly damage?: Rect | undefined;
}

/** What of a surface to draw: all of it, a part, or only the brightness behind it. */
type Part = Rect | "all" | "meter";

/** Brightness on its way back from the GPU. */
interface Reading {
  readonly id: number;
  readonly buffer: WebGLBuffer;
  readonly bytes: number;
  readonly done: WebGLSync;
}

const maxShapes = 8;
/** Draws after which a picture of glass that nothing lies over any more is let go of. */
const keptFor = 240;
const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

const defines = `${Object.entries(at)
  .map(([name, index]) => `#define ${name} ${index}`)
  .join("\n")}\n#define RECIPE_LENGTH ${recipeLength}\n`;

const intersect = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y,
  };
};
const isEmpty = (rect: Rect) => rect.width <= 0 || rect.height <= 0;
const unite = (a: Rect | undefined, b: Rect): Rect => {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};
const grow = ({ x, y, width, height }: Rect, by: number): Rect => ({
  x: x - by,
  y: y - by,
  width: width + 2 * by,
  height: height + 2 * by,
});
const boxOf = ({ x, y, width, height, scaleX, scaleY }: SurfaceFrame): Rect => ({
  x,
  y,
  width: width * scaleX,
  height: height * scaleY,
});

export class Renderer {
  #canvas = new OffscreenCanvas(1, 1);
  #gl!: WebGL2RenderingContext;
  #tile!: Program;
  #blur!: Program;
  #frost!: Program;
  #glass!: Program;
  #pool!: TargetPool;
  readonly #images = new Map<number, Image>();
  readonly #surfaces = new Map<number, Surface>();
  readonly #changed: () => void;
  #readings: Reading[] = [];
  #layers: readonly Layer[] = [];
  #version = 0;
  #clock = 0;
  #compiled = false;
  /** The GPU went away, and may come back. */
  lost = false;
  /** Whether something changed behind glass that adapts, and its brightness wasn't read yet. */
  unmeasured = false;

  /** `restored` is called when all pictures have to be set again, `changed` to be drawn again. */
  constructor(restored: () => void, changed: () => void) {
    this.#changed = changed;
    this.#bindCanvas(restored);
    this.#start();
  }

  #bindCanvas(restored: () => void): void {
    this.#canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.lost = true;
    });
    this.#canvas.addEventListener("webglcontextrestored", () => {
      // Chrome stops drawing straight from a WebGL OffscreenCanvas after context loss; replace
      // the OffscreenCanvas once on restore so normal frames never need transferToImageBitmap().
      this.#canvas = new OffscreenCanvas(1, 1);
      this.lost = false;
      this.#bindCanvas(restored);
      this.#start();
      restored();
    });
    const gl = this.#canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: "low-power",
    });
    if (!gl) throw new Error("WebGL2 isn't available in this browser");
    this.#gl = gl;
  }

  #start(): void {
    const gl = this.#gl;
    this.#compiled = false;
    this.#images.clear();
    this.#readings = [];
    for (const surface of this.#surfaces.values()) {
      surface.signature = [];
      surface.output = null;
    }
    this.#tile = new Program(gl, vertexSource, tileSource);
    this.#blur = new Program(gl, vertexSource, blurSource);
    this.#frost = new Program(gl, vertexSource, frostSource);
    this.#glass = new Program(
      gl,
      vertexSource,
      glassSource.replace("precision highp float;", `precision highp float;\n${defines}`),
    );
    this.#pool = new TargetPool(gl);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(gl.createVertexArray());
  }

  /** Whether the shaders are compiled. Until then the page goes on without glass. */
  get ready(): boolean {
    if (this.lost || this.#gl.isContextLost()) return false;
    this.#compiled ||= [this.#tile, this.#blur, this.#frost, this.#glass].every((it) => it.ready);
    return this.#compiled;
  }

  addSurface(id: number, canvas: HTMLCanvasElement): void {
    const surface: Surface = {
      id,
      canvas,
      context: canvas.getContext("2d")!,
      signature: [],
      pieces: [],
      area: { x: 0, y: 0, width: 0, height: 0 },
      seen: 0,
      damage: undefined,
      changed: undefined,
      measured: false,
      frame: null,
      output: null,
      outputUsed: 0,
    };
    canvas.addEventListener("contextrestored", () => {
      surface.signature = [];
      this.#changed();
    });
    this.#surfaces.set(id, surface);
  }

  removeSurface(id: number): void {
    const output = this.#surfaces.get(id)?.output;
    if (output) deleteTarget(this.#gl, output);
    this.#surfaces.delete(id);
  }

  /** Keeps what a canvas or video shows now, from its top left corner on. */
  setImage(
    id: number,
    source: OffscreenCanvas | HTMLCanvasElement | HTMLVideoElement,
    width: number,
    height: number,
  ): void {
    const gl = this.#gl;
    let image = this.#images.get(id);
    if (!image) {
      image = { texture: gl.createTexture(), version: 0, width: 0, height: 0 };
      gl.bindTexture(gl.TEXTURE_2D, image.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      this.#images.set(id, image);
    }
    gl.bindTexture(gl.TEXTURE_2D, image.texture);
    const { RGBA, UNSIGNED_BYTE } = gl;
    if (image.width === width && image.height === height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, RGBA, UNSIGNED_BYTE, source);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, RGBA, width, height, 0, RGBA, UNSIGNED_BYTE, source);
      image.width = width;
      image.height = height;
    }
    image.version = ++this.#version;
  }

  dropImage(id: number): void {
    const image = this.#images.get(id);
    if (image) this.#gl.deleteTexture(image.texture);
    this.#images.delete(id);
  }

  /** Draws of every surface what changed. `meter` is whether it's time to read brightness. */
  draw(
    pixelRatio: number,
    spaces: Spaces,
    layers: readonly Layer[],
    frames: readonly SurfaceFrame[],
    meter: boolean,
  ): void {
    this.#clock++;
    this.#layers = layers;
    this.unmeasured = false;
    for (const frame of frames) this.#surfaces.get(frame.id)!.frame = frame;
    const drawn: { surface: Surface; row: number; part: Rect; whole: boolean }[] = [];
    let row = 0;
    const present = () => {
      if (drawn.length === 0) return;
      for (const { surface, row: from, part, whole } of drawn) {
        const { canvas, context } = surface;
        const { x, y, width, height } = part;
        if (whole && (canvas.width !== width || canvas.height !== height)) {
          canvas.width = width;
          canvas.height = height;
        }
        if (whole) {
          context.globalCompositeOperation = "copy";
        } else {
          context.globalCompositeOperation = "source-over";
          context.clearRect(x, y, width, height);
        }
        context.drawImage(this.#canvas, 0, from, width, height, x, y, width, height);
      }
      drawn.length = 0;
      row = 0;
    };

    for (const [index, layer] of layers.entries()) {
      if (layer.kind !== "glass") continue;
      const surface = this.#surfaces.get(layer.surface);
      const frame = surface?.frame;
      if (!surface || !frame || frame.width <= 0 || frame.height <= 0) continue;
      const area = backdropArea(frame, pixelRatio);
      const pieces = this.#pieces(index, spaces, area, pixelRatio);
      const signature = signatureOf(frame, area, pixelRatio);
      const same = surface.seen === this.#clock - 1 && isSame(signature, surface.signature);
      const change = same ? changeOf(surface.pieces, surface.area, pieces, area) : undefined;
      Object.assign(surface, { signature, pieces, area, seen: this.#clock });
      surface.damage = same ? change && damageOf(surface, frame, change) : boxOf(frame);
      if (surface.damage) surface.measured = false;
      const read = meter && frame.adapts && !surface.measured;
      if (read) surface.measured = true;
      else if (frame.adapts && !surface.measured) this.unmeasured = true;
      if (!surface.damage) {
        if (read) this.#surface(surface, frame, pieces, area, pixelRatio, -1, "meter");
        continue;
      }

      const whole = { x: 0, y: 0, ...sizeOf(frame, pixelRatio) };
      const part = (!read && partOf(frame, surface.damage, pieces, whole, pixelRatio)) || whole;
      if (part === whole) {
        surface.changed = undefined;
        surface.damage = boxOf(frame);
      }
      const { width, height } = part;
      // Every surface of the frame shares one canvas, stacked, so it is handed over once.
      if (row > 0 && row + height > Math.max(this.#canvas.height, 2048)) present();
      const tall = row + height;
      if (this.#canvas.width < width || this.#canvas.height < tall) {
        present();
        this.#canvas.width = Math.max(this.#canvas.width, width);
        // Tall enough for the next frame to be handed over at once.
        this.#canvas.height = Math.max(Math.min(2 * this.#canvas.height, 2048), tall);
      }
      this.#surface(
        surface,
        frame,
        pieces,
        area,
        pixelRatio,
        row,
        part === whole ? "all" : part,
        read,
      );
      drawn.push({ surface, row, part, whole: part === whole });
      row += height;
    }
    present();
    this.#pool.sweep();
    for (const surface of this.#surfaces.values())
      if (surface.output && this.#clock - surface.outputUsed > keptFor) {
        deleteTarget(this.#gl, surface.output);
        surface.output = null;
      }
  }

  /** What the page shows in `area` (viewport pixels) under a layer, back to front. */
  #pieces(index: number, spaces: Spaces, area: Rect, pixelRatio: number): Piece[] {
    const place = (space: number, { x, y, width, height }: Rect): Rect => {
      const at = space * spaceSize;
      const scaleX = spaces[at + 2]!;
      const scaleY = spaces[at + 3]!;
      return {
        x: spaces[at]! + x * scaleX,
        y: spaces[at + 1]! + y * scaleY,
        width: width * scaleX,
        height: height * scaleY,
      };
    };
    const pieces: Piece[] = [];
    const add = (piece: Piece) => {
      if (!isEmpty(intersect(piece.rect, piece.clip))) pieces.push(piece);
    };
    const self = this.#layers[index] as Extract<Layer, { kind: "glass" }>;
    const viewer = self.surface;
    for (const [below, layer] of this.#layers.slice(0, index).entries()) {
      if (layer.kind === "glass") {
        const under = this.#surfaces.get(layer.surface);
        if (!under?.frame) continue;
        const rect = boxOf(under.frame);
        if (isEmpty(intersect(rect, area))) continue;
        if (!under.output) this.#keep(under, below, spaces, pixelRatio);
        under.outputUsed = this.#clock;
        const { texture } = under.output!;
        const source = [0, 0, 1, 1];
        add({
          of: -layer.surface,
          texture,
          source,
          rect,
          clip: area,
          clipRadius: 0,
          opacity: 1,
          front: false,
          content: false,
          damage: under.damage,
        });
        continue;
      }
      if ((layer.only && layer.only !== viewer) || layer.except === viewer) continue;
      const opacity = layer.opacity * spaces[layer.space * spaceSize + 4]!;
      let clip = area;
      let clipRadius = 0;
      for (const it of layer.clips) {
        const placed = place(it.space, it);
        const radius = it.radius * spaces[it.space * spaceSize + 2]!;
        if (radius > 0 && !contains(placed, clip, radius)) clipRadius = radius;
        clip = intersect(clip, placed);
      }
      if (isEmpty(clip) || opacity <= 0) continue;
      for (const placed of layer.images) {
        if (placed.density && placed.density !== self.density) continue;
        const frost = layer.frost && {
          ...layer.frost,
          radius: layer.frost.radius * spaces[layer.space * spaceSize + 2]!,
        };
        const image = frost ? nothing : this.#images.get(placed.id);
        if (!image) continue;
        const [u, v] = [placed.inset / image.width, placed.inset / image.height];
        add({
          of: image.version,
          texture: image.texture,
          source: [u, v, 1 - 2 * u, 1 - 2 * v],
          rect: place(layer.space, placed),
          clip,
          clipRadius,
          opacity,
          front: layer.front,
          content: layer.content === viewer,
          frost,
        });
      }
    }
    return pieces;
  }

  /** Glass that other glass lies over is drawn into a texture too, from now on. */
  #keep(surface: Surface, index: number, spaces: Spaces, pixelRatio: number): void {
    const frame = surface.frame!;
    const { width, height } = sizeOf(frame, pixelRatio);
    surface.output = createTarget(this.#gl, width, height);
    const area = backdropArea(frame, pixelRatio);
    const pieces = this.#pieces(index, spaces, area, pixelRatio);
    this.#surface(surface, frame, pieces, area, pixelRatio, -1, "all");
  }

  #surface(
    surface: Surface,
    frame: SurfaceFrame,
    pieces: readonly Piece[],
    whole: Rect,
    pixelRatio: number,
    row: number,
    part: Part,
    read = part === "meter",
  ): void {
    const gl = this.#gl;
    const recipe = frame.recipe;
    const density = backdropDensity(recipe, pixelRatio);
    const radius = Math.max(
      recipe[at.blur]! * Math.max(recipe[at.blurAt0]!, recipe[at.blurAt2]!, recipe[at.blurAt3]!),
      recipe[at.fillNormal]! > 0 ? recipe[at.fillBlur]! : 0,
      recipe[at.bleedOpacity]! > 0 ? recipe[at.bleedBlur]! / 2 : 0,
    );
    const frosted = Math.max(0, ...pieces.map(({ frost }) => (frost ? 1.2 * frost.radius : 0)));
    const softest = Math.max(radius, frosted);
    const levels = softest > 0 ? Math.max(2, Math.ceil(Math.log2(softest * density * 1.6)) + 1) : 1;
    const area =
      typeof part === "object" ? behind(part, frame, whole, levels, density, pixelRatio) : whole;
    // Sizes come in steps, so glass that grows a little keeps its texture.
    const step = Math.max(64, 2 ** (levels - 1));
    const width = Math.ceil((area.width * density) / step) * step;
    const height = Math.ceil((area.height * density) / step) * step;
    let backdrop = this.#pool.get(width, height, levels);

    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, backdrop.framebuffers[0]!);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const target = [width, height] as const;
    for (const piece of pieces) {
      if (piece.front || piece.content) continue;
      if (piece.frost) backdrop = this.#freeze(backdrop, piece, piece.frost, area, density);
      else this.#piece(piece, area, density, density, target);
    }
    const contents = pieces.filter((piece) => piece.content);
    const content = contents.length > 0 ? this.#pool.get(width, height, 1, backdrop) : undefined;
    if (content) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, content.framebuffers[0]!);
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const piece of contents) this.#piece(piece, area, density, density, target);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, content.texture);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.disable(gl.BLEND);
    this.#soften(backdrop);
    const shapes = Math.min(maxShapes, frame.shapes.length / shapeSize);
    const boxes = new Float32Array(maxShapes * 4);
    const radii = new Float32Array(maxShapes * 4);
    for (let index = 0; index < shapes; index++) {
      const from = index * shapeSize;
      boxes.set(frame.shapes.subarray(from, from + 4), index * 4);
      radii.set(frame.shapes.subarray(from + 4, from + 8), index * 4);
    }
    const pixel = 1 / pixelRatio;
    const uniforms = {
      uBackdrop: 0,
      uContent: 1,
      uHasContent: content ? 1 : 0,
      uCount: shapes,
      uShape: boxes,
      uRadii: radii,
      uMelt: frame.melt,
      uSoft: frame.soft,
      uRecipe: recipe,
      uPixel: pixel,
      uDensity: density * frame.scaleX,
      // From the element's own pixels to the viewport, to the backdrop's texture.
      uMap: [
        (frame.scaleX * density) / width,
        (frame.scaleY * density) / height,
        ((frame.x + frame.originX * frame.scaleX - area.x) * density) / width,
        ((frame.y + frame.originY * frame.scaleY - area.y) * density) / height,
      ] as const,
      uFace: toneMatrix(
        recipe[at.faceWhite]!,
        recipe[at.faceBlack]!,
        recipe[at.faceSaturation]!,
        recipe[at.faceVeil]!,
      ),
      uBleed: toneMatrix(
        recipe[at.bleedWhite]!,
        recipe[at.bleedBlack]!,
        recipe[at.bleedSaturation]!,
        0,
      ),
      uTint: tintMatrix(
        recipe[at.tintRed]!,
        recipe[at.tintGreen]!,
        recipe[at.tintBlue]!,
        frame.dark,
      ),
      uTintOut: frame.dark ? 0 : 1,
    };
    if (read) this.#measure(frame.id, backdrop, boxes, shapes, uniforms.uMap);
    if (part === "meter") return;

    const { width: allWidth, height: allHeight } = sizeOf(frame, pixelRatio);
    const {
      x: left,
      y: top,
      width: outWidth,
      height: outHeight,
    } = part === "all" ? { x: 0, y: 0, width: allWidth, height: allHeight } : part;
    gl.bindTexture(gl.TEXTURE_2D, backdrop.texture);

    if (surface.output) {
      if (surface.output.width !== allWidth || surface.output.height !== allHeight) {
        deleteTarget(gl, surface.output);
        surface.output = createTarget(gl, allWidth, allHeight);
        gl.bindTexture(gl.TEXTURE_2D, backdrop.texture);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, surface.output.framebuffers[0]!);
      gl.viewport(0, 0, allWidth, allHeight);
      this.#glass.draw({
        ...uniforms,
        uTarget: [allWidth, allHeight],
        uRect: [left, top, outWidth, outHeight],
        uFragment: [pixel, pixel, -frame.originX, -frame.originY],
      });
    }
    if (row < 0) return;
    // The canvas counts rows from the bottom.
    const bottom = this.#canvas.height - row - outHeight;
    const canvas = [this.#canvas.width, this.#canvas.height] as const;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, ...canvas);
    if (surface.output) {
      gl.bindTexture(gl.TEXTURE_2D, surface.output.texture);
      this.#tile.draw({
        uTarget: canvas,
        uRect: [0, bottom, outWidth, outHeight],
        uSource: [
          left / allWidth,
          (top + outHeight) / allHeight,
          outWidth / allWidth,
          -outHeight / allHeight,
        ],
        uClip: [outWidth / 2, bottom + outHeight / 2, outWidth, outHeight],
        uClipRadius: 0,
        uOpacity: 1,
      });
    } else
      this.#glass.draw({
        ...uniforms,
        uTarget: canvas,
        uRect: [0, bottom, outWidth, outHeight],
        uFragment: [
          pixel,
          -pixel,
          left * pixel - frame.originX,
          (bottom + outHeight + top) * pixel - frame.originY,
        ],
      });
    gl.enable(gl.BLEND);
    const scale = pixelRatio / frame.scaleX;
    const from = { x: frame.x, y: frame.y + (bottom + outHeight) / scale };
    for (const piece of pieces) if (piece.front) this.#piece(piece, from, scale, -scale, canvas);
  }

  /** Copies a backdrop with the part under a frosted element blurred, and goes on in the copy. */
  #freeze(
    from: Target,
    piece: Piece,
    { radius, color, side }: Frost,
    area: Rect,
    density: number,
  ): Target {
    const gl = this.#gl;
    const { width, height, levels } = from;
    gl.disable(gl.BLEND);
    this.#soften(from);
    const to = this.#pool.get(width, height, levels, from);
    gl.bindTexture(gl.TEXTURE_2D, from.texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.framebuffers[0]!);
    gl.viewport(0, 0, width, height);
    this.#frost.draw({
      uTarget: [width, height],
      uRect: [0, 0, width, height],
      uBox: boxIn(piece, area, density, density),
      ...clipIn(piece, area, density, density),
      uOpacity: piece.opacity,
      uBlur: radius * density,
      uSide: side,
      uColor: color,
    });
    gl.enable(gl.BLEND);
    return to;
  }

  /** Draws a piece into the bound target, which shows the page from `origin` on. */
  #piece(
    piece: Piece,
    origin: Origin,
    scaleX: number,
    scaleY: number,
    target: readonly [number, number],
  ): void {
    const gl = this.#gl;
    gl.bindTexture(gl.TEXTURE_2D, piece.texture);
    this.#tile.draw({
      uTarget: target,
      uRect: boxIn(piece, origin, scaleX, scaleY),
      uSource: piece.source,
      ...clipIn(piece, origin, scaleX, scaleY),
      uOpacity: piece.opacity,
    });
  }

  /**
   * Fills the levels of a backdrop, each the one above blurred. On desktop/Apple GPUs we render
   * directly into each mip level via `TEXTURE_BASE_LEVEL`/`TEXTURE_MAX_LEVEL` (avoiding 8
   * `copyTexSubImage2D` Metal blit-encoder flushes per surface). Android keeps the aside copy
   * because some mobile drivers reject sampling and writing different levels of the same texture.
   */
  #soften({ texture, width: full, height: tall, levels, framebuffers }: Target): void {
    const gl = this.#gl;
    if (levels === 1) return;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (isAndroid) {
      const aside = this.#pool.get(full >> 1 || 1, tall >> 1 || 1, 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, aside.framebuffers[0]!);
      for (let level = 1; level < levels; level++) {
        const width = full >> level || 1;
        const height = tall >> level || 1;
        gl.viewport(0, 0, width, height);
        this.#blur.draw({
          uTarget: [width, height],
          uRect: [0, 0, width, height],
          uTexel: [1 / width, 1 / height],
          uLevel: level - 1,
        });
        gl.copyTexSubImage2D(gl.TEXTURE_2D, level, 0, 0, 0, 0, width, height);
      }
      return;
    }
    for (let level = 1; level < levels; level++) {
      const width = full >> level || 1;
      const height = tall >> level || 1;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, level - 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, level - 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[level]!);
      gl.viewport(0, 0, width, height);
      this.#blur.draw({
        uTarget: [width, height],
        uRect: [0, 0, width, height],
        uTexel: [1 / width, 1 / height],
        uLevel: 0,
      });
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels - 1);
  }

  /** Asks for the brightness under the glass itself, from its backdrop's softest level. */
  #measure(
    id: number,
    target: Target,
    boxes: Float32Array,
    count: number,
    [scaleX, scaleY, x, y]: readonly [number, number, number, number],
  ): void {
    const gl = this.#gl;
    const level = target.levels - 1;
    const [wide, tall] = [target.width >> level || 1, target.height >> level || 1];
    let [left, top, right, bottom] = [1, 1, 0, 0];
    for (let from = 0; from < count * 4; from += 4) {
      const [centreX, centreY, halfX, halfY] = boxes.subarray(from, from + 4);
      left = Math.min(left, x + (centreX! - halfX!) * scaleX);
      right = Math.max(right, x + (centreX! + halfX!) * scaleX);
      top = Math.min(top, y + (centreY! - halfY!) * scaleY);
      bottom = Math.max(bottom, y + (centreY! + halfY!) * scaleY);
    }
    const column = Math.min(wide - 1, Math.max(0, Math.round(left * wide)));
    const row = Math.min(tall - 1, Math.max(0, Math.round(top * tall)));
    const width = Math.max(1, Math.min(wide, Math.round(right * wide)) - column);
    const height = Math.max(1, Math.min(tall, Math.round(bottom * tall)) - row);
    const bytes = width * height * 4;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffers[level]!);
    gl.readPixels(column, row, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    this.#readings.push({ id, buffer, bytes, done });
  }

  /** Whether brightness that was asked for is still to come. */
  get measuring(): boolean {
    return this.#readings.length > 0;
  }

  /** The brightness that has come in since last time, 0 to 1, by surface. */
  *measured(): Generator<readonly [id: number, luma: number]> {
    const gl = this.#gl;
    while (this.#readings[0]) {
      const { id, buffer, bytes, done } = this.#readings[0];
      if (gl.getSyncParameter(done, gl.SYNC_STATUS) !== gl.SIGNALED) return;
      this.#readings.shift();
      const pixels = new Uint8Array(bytes);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(buffer);
      gl.deleteSync(done);
      let sum = 0;
      let covered = 0;
      for (let index = 0; index < bytes; index += 4) {
        sum += 0.2126 * pixels[index]! + 0.7152 * pixels[index + 1]! + 0.0722 * pixels[index + 2]!;
        covered += pixels[index + 3]!;
      }
      yield [id, covered > 0 ? sum / covered : 1];
    }
  }
}

/** Whether a rounded clip's corners all lie outside what is left to draw. */
function contains(clip: Rect, area: Rect, radius: number): boolean {
  return (
    clip.x + radius <= area.x &&
    clip.y + radius <= area.y &&
    clip.x + clip.width - radius >= area.x + area.width &&
    clip.y + clip.height - radius >= area.y + area.height
  );
}

/** A piece's box in the pixels of a target that shows the page from `origin` on. */
const boxIn = ({ rect }: Piece, origin: Origin, scaleX: number, scaleY: number) => [
  (rect.x - origin.x) * scaleX,
  (rect.y - origin.y) * scaleY,
  rect.width * scaleX,
  rect.height * scaleY,
];

const clipIn = ({ clip, clipRadius }: Piece, origin: Origin, scaleX: number, scaleY: number) => ({
  uClip: [
    (clip.x + clip.width / 2 - origin.x) * scaleX,
    (clip.y + clip.height / 2 - origin.y) * scaleY,
    (clip.width / 2) * scaleX,
    (clip.height / 2) * Math.abs(scaleY),
  ],
  uClipRadius: clipRadius * scaleX,
});

/** Stands in for the picture of something that has none. */
const nothing: Image = { texture: null, version: 0, width: 1, height: 1 };

/** Differences too small to see don't count. */
const near = (value: number): number => Math.round(value * 64);

/** Its canvas, in pixels of the display. */
const sizeOf = (frame: SurfaceFrame, pixelRatio: number) => ({
  width: Math.max(1, Math.round(frame.width * pixelRatio)),
  height: Math.max(1, Math.round(frame.height * pixelRatio)),
});

/** A surface as it looks by itself. */
const signatureOf = (frame: SurfaceFrame, area: Rect, pixelRatio: number): number[] => [
  pixelRatio,
  area.width,
  area.height,
  frame.scaleX,
  frame.scaleY,
  frame.width,
  frame.height,
  frame.originX,
  frame.originY,
  frame.melt,
  frame.soft,
  frame.dark ? 1 : 0,
  ...frame.shapes,
  ...frame.recipe,
];

const isSame = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** Whether two rectangles are in the same place, each seen from the corner of an area. */
const inPlace = (a: Rect, from: Rect, b: Rect, to: Rect): boolean =>
  near(a.x - from.x) === near(b.x - to.x) &&
  near(a.y - from.y) === near(b.y - to.y) &&
  near(a.width) === near(b.width) &&
  near(a.height) === near(b.height);

/**
 * The part of what is behind a surface that is different from last time, in the viewport. Glass that
 * moves along with the page sees no difference.
 */
function changeOf(
  before: readonly Piece[],
  from: Rect,
  now: readonly Piece[],
  to: Rect,
): Rect | undefined {
  const kept = (a: Piece | undefined, b: Piece | undefined): boolean =>
    a !== undefined &&
    b !== undefined &&
    a.of === b.of &&
    near(a.opacity) === near(b.opacity) &&
    near(a.clipRadius) === near(b.clipRadius) &&
    a.front === b.front &&
    a.content === b.content &&
    inPlace(a.rect, from, b.rect, to) &&
    inPlace(a.clip, from, b.clip, to) &&
    near(a.frost?.radius ?? 0) === near(b.frost?.radius ?? 0) &&
    isSame(a.frost?.color ?? [], b.frost?.color ?? []);
  // What is in the page's order before and after the difference is the same.
  let first = 0;
  while (first < now.length && kept(before[first], now[first])) first++;
  let last = 0;
  while (
    last < Math.min(now.length, before.length) - first &&
    kept(before[before.length - 1 - last], now[now.length - 1 - last])
  )
    last++;
  let change: Rect | undefined;
  const count = ({ rect, clip }: Piece, x = 0, y = 0) => {
    const shown = intersect(rect, clip);
    change = unite(change, { ...shown, x: shown.x + x, y: shown.y + y });
  };
  for (const piece of before.slice(first, before.length - last))
    count(piece, to.x - from.x, to.y - from.y);
  for (const [index, piece] of now.entries()) {
    if (index >= first && index < now.length - last) count(piece);
    const { damage, frost, rect, clip } = piece;
    if (damage) {
      const shown = intersect(damage, clip);
      if (!isEmpty(shown)) change = unite(change, shown);
    }
    // It blurs what changed under it.
    if (frost && change) {
      const shown = intersect(grow(change, 3 * frost.radius), intersect(rect, clip));
      if (!isEmpty(shown) && !isEmpty(intersect(change, rect))) change = unite(change, shown);
    }
  }
  return change;
}

/** The part of a surface that shows a change behind it. */
function damageOf(surface: Surface, frame: SurfaceFrame, change: Rect): Rect | undefined {
  const { x, y } = surface.area;
  // What is too faint to see of one change adds up with that of others, so they count as one.
  const all = unite(surface.changed, { ...change, x: change.x - x, y: change.y - y });
  surface.changed = all;
  const here = { ...all, x: all.x + x, y: all.y + y };
  const size = { width: all.width / frame.scaleX, height: all.height / frame.scaleY };
  const seen = grow(here, spread(frame.recipe, size, isInside(here, frame)) * frame.scaleX);
  const damage = intersect(seen, boxOf(frame));
  return isEmpty(damage) ? undefined : damage;
}

/** Whether a rectangle is all behind the glass, and none of it beside. */
function isInside({ x, y, width, height }: Rect, frame: SurfaceFrame): boolean {
  if (frame.shapes.length !== shapeSize) return false;
  const [centreX, centreY, halfX, halfY] = frame.shapes as unknown as [
    number,
    number,
    number,
    number,
  ];
  const left = frame.x + (frame.originX + centreX - halfX) * frame.scaleX;
  const top = frame.y + (frame.originY + centreY - halfY) * frame.scaleY;
  return (
    x >= left &&
    y >= top &&
    x + width <= left + 2 * halfX * frame.scaleX &&
    y + height <= top + 2 * halfY * frame.scaleY
  );
}

/** The pixels of a surface to draw for its damage, or nothing if it isn't worth less than all. */
function partOf(
  frame: SurfaceFrame,
  damage: Rect,
  pieces: readonly Piece[],
  whole: Rect,
  pixelRatio: number,
): Rect | undefined {
  if (frame.scaleX !== 1 || frame.scaleY !== 1) return undefined;
  if (pieces.some((piece) => piece.front || piece.content)) return undefined;
  const x = Math.max(0, Math.floor((damage.x - frame.x) * pixelRatio));
  const y = Math.max(0, Math.floor((damage.y - frame.y) * pixelRatio));
  const right = Math.min(whole.width, Math.ceil((damage.x + damage.width - frame.x) * pixelRatio));
  const bottom = Math.min(
    whole.height,
    Math.ceil((damage.y + damage.height - frame.y) * pixelRatio),
  );
  const part = { x, y, width: right - x, height: bottom - y };
  return part.width * part.height < 0.7 * whole.width * whole.height ? part : undefined;
}

/**
 * What a part of a surface needs of what is behind it all. It starts where a texel of the softest level
 * does, so that a part is blurred exactly as the whole was.
 */
function behind(
  part: Rect,
  frame: SurfaceFrame,
  whole: Rect,
  levels: number,
  density: number,
  pixelRatio: number,
): Rect {
  const by = spread(frame.recipe, { width: 1e6, height: 1e6 }, false);
  const texel = 2 ** (levels - 1) / density;
  const down = (value: number, from: number) =>
    from + Math.max(0, Math.floor((value - from) / texel)) * texel;
  const x = down(frame.x + part.x / pixelRatio - by, whole.x);
  const y = down(frame.y + part.y / pixelRatio - by, whole.y);
  return {
    x,
    y,
    width: Math.min(whole.x + whole.width, frame.x + (part.x + part.width) / pixelRatio + by) - x,
    height:
      Math.min(whole.y + whole.height, frame.y + (part.y + part.height) / pixelRatio + by) - y,
  };
}
