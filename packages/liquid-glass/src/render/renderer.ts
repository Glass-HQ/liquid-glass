/**
 * Draws glass.
 *
 * It works like a browser's compositor. The page arrives as a list of layers in paint order:
 * tiles of drawn content, live images, and other glass. For each surface the renderer puts
 * together the part of the page behind it, blurs that into a chain of ever softer levels, and
 * runs the glass shader over it. A surface is drawn again only if something in that part, or the
 * surface itself, is different from last time.
 */

import { backdropArea, backdropDensity, shapeSize } from "../optics/area";
import { tintMatrix, toneMatrix } from "../optics/color";
import { at, recipeLength } from "../optics/recipe";
import { spaceSize } from "../protocol";
import type { Frost, Layer, Spaces, SurfaceFrame } from "../protocol";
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
  /** Its colours aren't multiplied by its alpha yet. */
  straight: boolean;
  width: number;
  height: number;
}

interface Surface {
  readonly id: number;
  readonly canvas: OffscreenCanvas;
  readonly context: OffscreenCanvasRenderingContext2D;
  /** What it was last drawn from. */
  signature: number[];
  /** Whether the brightness behind it has been read since it changed. */
  measured: boolean;
  frame: SurfaceFrame | null;
  /** Kept when other glass lies over this one. */
  output: Target | null;
  version: number;
}

/** One image to draw into a backdrop, in viewport pixels. */
interface Piece {
  readonly texture: WebGLTexture | null;
  readonly straight: boolean;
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
}

const maxShapes = 8;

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

export class Renderer {
  readonly #canvas = new OffscreenCanvas(1, 1);
  readonly #gl: WebGL2RenderingContext;
  readonly #tile: Program;
  readonly #blur: Program;
  readonly #frost: Program;
  readonly #glass: Program;
  readonly #pool: TargetPool;
  readonly #images = new Map<number, Image>();
  readonly #surfaces = new Map<number, Surface>();
  /** Whether bitmaps taken from a 2D canvas arrive with straight alpha, as in WebKit. */
  readonly #straight: boolean;
  #layers: readonly Layer[] = [];
  #version = 0;

  constructor(onLost: () => void) {
    this.#canvas.addEventListener("webglcontextlost", onLost);
    const gl = this.#canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 isn't available in this browser");
    this.#gl = gl;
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
    this.#straight = this.#arrivesStraight();
  }

  /** Moves to a new GPU context, with the surfaces of the old one. */
  adopt(old: Renderer): void {
    for (const { id, canvas, context } of old.#surfaces.values())
      this.#surfaces.set(id, blank(id, canvas, context));
  }

  #arrivesStraight(): boolean {
    const gl = this.#gl;
    const canvas = new OffscreenCanvas(1, 1);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.fillStyle = "rgb(255 255 255 / 0.5)";
    context.fillRect(0, 0, 1, 1);
    const probe = createTarget(gl, 1, 1);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      canvas.transferToImageBitmap(),
    );
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    deleteTarget(gl, probe);
    return pixel[0]! > 200;
  }

  addSurface(id: number, canvas: OffscreenCanvas): void {
    const context = canvas.getContext("2d")!;
    context.globalCompositeOperation = "copy";
    this.#surfaces.set(id, blank(id, canvas, context));
  }

  removeSurface(id: number): void {
    const output = this.#surfaces.get(id)?.output;
    if (output) deleteTarget(this.#gl, output);
    this.#surfaces.delete(id);
  }

  setImage(id: number, source: ImageBitmap | VideoFrame, drawn: boolean): void {
    const gl = this.#gl;
    const width = "displayWidth" in source ? source.displayWidth : source.width;
    const height = "displayHeight" in source ? source.displayHeight : source.height;
    let image = this.#images.get(id);
    if (!image) {
      image = { texture: gl.createTexture(), version: 0, straight: false, width: 0, height: 0 };
      gl.bindTexture(gl.TEXTURE_2D, image.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      this.#images.set(id, image);
    }
    gl.bindTexture(gl.TEXTURE_2D, image.texture);
    // Safari copies a live picture on the GPU, but only into a texture made anew.
    if (drawn && image.width === width && image.height === height)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    source.close();
    image.width = width;
    image.height = height;
    image.version = ++this.#version;
    image.straight = drawn && this.#straight;
  }

  dropImages(ids: readonly number[]): void {
    for (const id of ids) {
      const image = this.#images.get(id);
      if (image) this.#gl.deleteTexture(image.texture);
      this.#images.delete(id);
    }
  }

  /** Draws every surface that changed. Returns how many, and the brightness asked for. */
  draw(
    pixelRatio: number,
    spaces: Spaces,
    layers: readonly Layer[] | undefined,
    frames: readonly SurfaceFrame[],
  ): { drew: number; luma: number[] } {
    if (layers) this.#layers = layers;
    for (const frame of frames) {
      const surface = this.#surfaces.get(frame.id);
      if (surface) surface.frame = frame;
    }
    const luma: number[] = [];
    const drawn: { surface: Surface; row: number; width: number; height: number }[] = [];
    let row = 0;
    const present = () => {
      if (drawn.length === 0) return;
      const bitmap = this.#canvas.transferToImageBitmap();
      for (const { surface, row: from, width, height } of drawn) {
        if (surface.canvas.width !== width || surface.canvas.height !== height) {
          surface.canvas.width = width;
          surface.canvas.height = height;
          surface.context.globalCompositeOperation = "copy";
        }
        surface.context.drawImage(bitmap, 0, from, width, height, 0, 0, width, height);
      }
      bitmap.close();
      drawn.length = 0;
      row = 0;
    };

    let drew = 0;
    for (const [index, layer] of this.#layers.entries()) {
      if (layer.kind !== "glass") continue;
      const surface = this.#surfaces.get(layer.surface);
      const frame = surface?.frame;
      if (!surface || !frame || frame.width <= 0 || frame.height <= 0) continue;
      const area = backdropArea(frame, pixelRatio);
      const signature: number[] = [pixelRatio];
      const pieces = this.#pieces(index, spaces, area, signature, pixelRatio);
      sign(frame, signature);
      const measured = surface.measured || !frame.meter;
      if (measured && same(signature, surface.signature)) continue;
      surface.signature = signature;
      surface.measured = frame.meter;

      const width = Math.round(frame.width * pixelRatio);
      const height = Math.round(frame.height * pixelRatio);
      // Every surface of the frame shares one canvas, stacked, so it is handed over once.
      if (row > 0 && row + height > Math.max(this.#canvas.height, 2048)) present();
      const tall = row + height;
      if (this.#canvas.width < width || this.#canvas.height < tall) {
        present();
        this.#canvas.width = Math.max(this.#canvas.width, width);
        // Tall enough for the next frame to be handed over at once.
        this.#canvas.height = Math.max(Math.min(2 * this.#canvas.height, 2048), tall);
      }
      this.#surface(surface, frame, pieces, area, pixelRatio, row, luma);
      drawn.push({ surface, row, width, height });
      row += height;
      drew++;
    }
    present();
    this.#pool.sweep();
    return { drew, luma };
  }

  /** What the page shows in `area` (viewport pixels) under a layer, back to front. */
  #pieces(
    index: number,
    spaces: Spaces,
    area: Rect,
    signature: number[],
    pixelRatio: number,
  ): Piece[] {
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
    // Only what can be seen from this surface counts, so glass that moves along with the page
    // isn't drawn again.
    const sign = (rect: Rect) => {
      signature.push(near(rect.x - area.x), near(rect.y - area.y));
      signature.push(near(rect.width), near(rect.height));
    };
    const add = (piece: Piece, version: number) => {
      if (isEmpty(intersect(piece.rect, piece.clip))) return;
      pieces.push(piece);
      signature.push(version, near(piece.opacity), near(piece.clipRadius));
      sign(piece.rect);
      if (piece.clip !== area) sign(piece.clip);
    };
    const self = this.#layers[index]!;
    const viewer = self.kind === "glass" ? self.surface : 0;
    for (const [below, layer] of this.#layers.slice(0, index).entries()) {
      if (layer.kind === "glass") {
        const under = this.#surfaces.get(layer.surface);
        if (!under?.frame) continue;
        const { x, y, width, height, scaleX, scaleY } = under.frame;
        const rect = { x, y, width: width * scaleX, height: height * scaleY };
        if (isEmpty(intersect(rect, area))) continue;
        if (!under.output) this.#keep(under, below, spaces, pixelRatio);
        const { texture } = under.output!;
        const source = [0, 0, 1, 1];
        add(
          {
            texture,
            straight: false,
            source,
            rect,
            clip: area,
            clipRadius: 0,
            opacity: 1,
            front: false,
            content: false,
          },
          under.version,
        );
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
        const frost = layer.frost && {
          ...layer.frost,
          radius: layer.frost.radius * spaces[layer.space * spaceSize + 2]!,
        };
        const image = frost ? nothing : this.#images.get(placed.id);
        if (!image) continue;
        if (frost) signature.push(near(frost.radius), ...frost.color);
        const [u, v] = [placed.inset / image.width, placed.inset / image.height];
        add(
          {
            texture: image.texture,
            straight: image.straight,
            source: [u, v, 1 - 2 * u, 1 - 2 * v],
            rect: place(layer.space, placed),
            clip,
            clipRadius,
            opacity,
            front: layer.front,
            content: layer.content === viewer,
            frost,
          },
          image.version,
        );
      }
    }
    return pieces;
  }

  /** Glass that other glass lies over is drawn into a texture too, from now on. */
  #keep(surface: Surface, index: number, spaces: Spaces, pixelRatio: number): void {
    const frame = surface.frame!;
    const width = Math.max(1, Math.round(frame.width * pixelRatio));
    const height = Math.max(1, Math.round(frame.height * pixelRatio));
    surface.output = createTarget(this.#gl, width, height);
    const area = backdropArea(frame, pixelRatio);
    const pieces = this.#pieces(index, spaces, area, [], pixelRatio);
    this.#surface(surface, frame, pieces, area, pixelRatio, -1, []);
  }

  #surface(
    surface: Surface,
    frame: SurfaceFrame,
    pieces: readonly Piece[],
    area: Rect,
    pixelRatio: number,
    row: number,
    luma: number[],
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
    if (frame.meter) luma.push(frame.id, this.#brightness(backdrop, boxes, shapes, uniforms.uMap));

    const outWidth = Math.round(frame.width * pixelRatio);
    const outHeight = Math.round(frame.height * pixelRatio);
    gl.bindTexture(gl.TEXTURE_2D, backdrop.texture);

    if (surface.output) {
      if (surface.output.width !== outWidth || surface.output.height !== outHeight) {
        deleteTarget(gl, surface.output);
        surface.output = createTarget(gl, outWidth, outHeight);
        gl.bindTexture(gl.TEXTURE_2D, backdrop.texture);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, surface.output.framebuffers[0]!);
      gl.viewport(0, 0, outWidth, outHeight);
      this.#glass.draw({
        ...uniforms,
        uTarget: [outWidth, outHeight],
        uRect: [0, 0, outWidth, outHeight],
        uFragment: [pixel, pixel, -frame.originX, -frame.originY],
      });
      surface.version = ++this.#version;
    }
    if (row < 0) return;
    // The canvas counts rows from the bottom.
    const bottom = this.#canvas.height - row - outHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.#canvas.width, this.#canvas.height);
    this.#glass.draw({
      ...uniforms,
      uTarget: [this.#canvas.width, this.#canvas.height],
      uRect: [0, bottom, outWidth, outHeight],
      uFragment: [pixel, -pixel, -frame.originX, (bottom + outHeight) * pixel - frame.originY],
    });
    gl.enable(gl.BLEND);
    const scale = pixelRatio / frame.scaleX;
    const from = { x: frame.x, y: frame.y + (bottom + outHeight) / scale };
    const canvas = [this.#canvas.width, this.#canvas.height] as const;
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
      uStraight: piece.straight ? 1 : 0,
      ...clipIn(piece, origin, scaleX, scaleY),
      uOpacity: piece.opacity,
    });
  }

  /**
   * Fills the levels of a backdrop, each the one above blurred. Drawn aside and copied in, because
   * some Android drivers refuse to draw into a texture they read from, whichever the level.
   */
  #soften({ texture, width: full, height: tall, levels }: Target): void {
    const gl = this.#gl;
    if (levels === 1) return;
    const aside = this.#pool.get(full >> 1 || 1, tall >> 1 || 1, 1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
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
  }

  /** The average brightness under the glass itself, 0 to 1, read from its backdrop's softest level. */
  #brightness(
    target: Target,
    boxes: Float32Array,
    count: number,
    [scaleX, scaleY, x, y]: readonly [number, number, number, number],
  ): number {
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
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffers[level]!);
    gl.readPixels(column, row, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let sum = 0;
    let covered = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      sum += 0.2126 * pixels[index]! + 0.7152 * pixels[index + 1]! + 0.0722 * pixels[index + 2]!;
      covered += pixels[index + 3]!;
    }
    return covered > 0 ? sum / covered : 1;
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
const nothing: Image = { texture: null, version: 0, straight: false, width: 1, height: 1 };

const blank = (
  id: number,
  canvas: OffscreenCanvas,
  context: OffscreenCanvasRenderingContext2D,
): Surface => ({
  id,
  canvas,
  context,
  signature: [],
  measured: false,
  frame: null,
  output: null,
  version: 0,
});

/** Differences too small to see don't count. */
const near = (value: number): number => Math.round(value * 64);

function sign(frame: SurfaceFrame, signature: number[]): void {
  signature.push(frame.scaleX, frame.scaleY, frame.width, frame.height);
  signature.push(frame.originX, frame.originY, frame.melt, frame.soft, frame.dark ? 1 : 0);
  signature.push(...frame.shapes, ...frame.recipe);
}

function same(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
