/**
 * HTML-in-Canvas GPU progressive blur.
 *
 * When Chromium's `CanvasDrawElement` (`gl.texElementImage2D` + `<canvas layoutsubtree>` + `onpaint`)
 * is available, a `GlassProgressiveBlur` canvas uploads its direct DOM child straight on the GPU,
 * builds the exact QuartzCore 13-tap `blur.frag` mip pyramid, and runs `frost.frag` over the
 * configured edges with zero CSS `backdrop-filter` layers and zero DOM walking.
 */

import blurSource from "./blur.frag?raw";
import { createTarget, deleteTarget, Program, TargetPool } from "./gl";
import type { Target } from "./gl";
import vertexSource from "./glass.vert?raw";
import tileSource from "./tile.frag?raw";

/**
 * Progressive edge blur for HTML-in-Canvas: matches CSS `GlassProgressiveBlur`'s tight falloff
 * (sharp text all the way up to the header/composer edge, ramping smoothly into the full 64px
 * QuartzCore mipmap pyramid behind the bar so early color bleed is preserved without an overly
 * tall blur zone).
 */
const hicFrostSource = `#version 300 es
precision highp float;
uniform sampler2D uImage;
uniform vec4 uBox;
uniform vec4 uClip;
uniform float uClipRadius;
uniform float uOpacity;
uniform float uBlur;
uniform int uSide;
in vec2 vUnit;
out vec4 color;

void main() {
  vec2 q = abs(gl_FragCoord.xy - uClip.xy) - uClip.zw + uClipRadius;
  float distance = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - uClipRadius;
  float inside = clamp(0.5 - distance, 0.0, 1.0) * uOpacity;
  vec4 sharp = textureLod(uImage, vUnit, 0.0);
  if (inside <= 0.0) {
    color = sharp;
    return;
  }
  float t = 1.0;
  if (uSide > 0) {
    vec2 depth = (gl_FragCoord.xy - uBox.xy) / uBox.zw;
    float away = uSide == 1 ? depth.y : uSide == 2 ? 1.0 - depth.x : uSide == 3 ? 1.0 - depth.y : depth.x;
    t = clamp(1.0 - away, 0.0, 1.0);
  }
  // Steep power curve keeps text razor-sharp in the outer half of the band while reaching full
  // 64px radius (and early color bleed) under the header/composer.
  float radius = uBlur * pow(t, 3.2);
  float texels = radius * 1.4;
  float level = max(0.0, log2(texels < 2.0 ? texels * 0.5 + 1.0 : texels));
  vec4 soft = textureLod(uImage, vUnit, level);
  float blend = smoothstep(0.15, 0.55, t) * inside;
  color = mix(sharp, soft, blend);
}
`;

export interface BlurEdges {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

interface HicCanvas extends HTMLCanvasElement {
  onpaint: ((event: Event) => void) | null;
  requestPaint?: () => void;
  updateElementGeometry?: (element: Element, transform: DOMMatrix) => void;
}

interface HicWebGL2 extends WebGL2RenderingContext {
  texElementImage2D(target: GLenum, internalformat: GLenum, element: Element): void;
  updateElementGeometry?: (element: Element, transform: DOMMatrix) => void;
}

function isHicCanvas(canvas: HTMLCanvasElement): canvas is HicCanvas {
  return "onpaint" in canvas;
}

function isHicWebGL2(gl: WebGL2RenderingContext | null): gl is HicWebGL2 {
  return gl !== null && "texElementImage2D" in gl;
}

interface Band {
  readonly side: 1 | 2 | 3 | 4;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const intersects = (a: Band, b: Band): boolean =>
  a.x - 2 < b.x + b.width &&
  a.x + a.width + 2 > b.x &&
  a.y - 2 < b.y + b.height &&
  a.y + a.height + 2 > b.y;

/** Whether the browser supports HTML-in-Canvas (`gl.texElementImage2D` and `canvas.onpaint`). */
export function supportsHtmlInCanvas(): boolean {
  return (
    typeof WebGL2RenderingContext !== "undefined" &&
    "texElementImage2D" in WebGL2RenderingContext.prototype &&
    typeof HTMLCanvasElement !== "undefined" &&
    "onpaint" in HTMLCanvasElement.prototype
  );
}

export class HicBlur {
  readonly #canvas: HicCanvas;
  readonly #child: HTMLElement;
  readonly #gl: HicWebGL2;
  readonly #onPainted: (canvas: HTMLCanvasElement) => void;
  #tile!: Program;
  #blur!: Program;
  #frost!: Program;
  #pool!: TargetPool;
  #source: WebGLTexture | null = null;
  #vao: WebGLVertexArrayObject | null = null;
  #cached: Target | null = null;
  #cachedWidth = 0;
  #cachedHeight = 0;
  #blurDirty = true;
  #edges: BlurEdges = { top: 0, right: 0, bottom: 0, left: 0 };
  #max = 64;
  #dpr = 1;
  #compiled = false;
  #lost = false;
  #disposed = false;
  #retryFrame = 0;
  readonly #mutations: MutationObserver;

  readonly #markBlurDirty = (): void => {
    this.#blurDirty = true;
  };

  readonly #onLost = (event: Event): void => {
    event.preventDefault();
    this.#lost = true;
    this.#cached = null;
    this.#blurDirty = true;
  };

  readonly #onRestored = (): void => {
    if (this.#disposed) return;
    this.#lost = false;
    this.#blurDirty = true;
    this.#start();
    this.#requestPaint();
  };

  readonly #onPaint = (): void => {
    this.paint();
  };

  static readonly #dirtyEvents = [
    "scroll",
    "wheel",
    "pointermove",
    "pointerdown",
    "pointerup",
    "keydown",
    "input",
    "focusin",
    "focusout",
    "transitionstart",
    "animationstart",
  ] as const;

  constructor(
    canvas: HTMLCanvasElement,
    child: HTMLElement,
    onPainted: (canvas: HTMLCanvasElement) => void,
  ) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
    if (!isHicCanvas(canvas) || !isHicWebGL2(gl))
      throw new Error("HTML-in-Canvas WebGL2 context isn't available");
    this.#canvas = canvas;
    this.#child = child;
    this.#gl = gl;
    this.#onPainted = onPainted;
    this.#mutations = new MutationObserver(this.#markBlurDirty);
    this.#mutations.observe(child, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    for (const type of HicBlur.#dirtyEvents) {
      child.addEventListener(type, this.#markBlurDirty, { capture: true, passive: true });
    }
    document.addEventListener("selectionchange", this.#markBlurDirty);
    this.#canvas.addEventListener("webglcontextlost", this.#onLost);
    this.#canvas.addEventListener("webglcontextrestored", this.#onRestored);
    this.#start();
    this.#canvas.onpaint = this.#onPaint;
  }

  #start(): void {
    const gl = this.#gl;
    this.#compiled = false;
    this.#tile = new Program(gl, vertexSource, tileSource);
    this.#blur = new Program(gl, vertexSource, blurSource);
    this.#frost = new Program(gl, vertexSource, hicFrostSource);
    this.#pool = new TargetPool(gl);
    this.#source = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.#source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.disable(gl.BLEND);
    this.#vao = gl.createVertexArray();
    gl.bindVertexArray(this.#vao);
  }

  /** Updates edge blur sizes (CSS px) and max radius, triggering a repaint if changed. */
  configure(edges: BlurEdges, max: number): void {
    if (
      this.#edges.top === edges.top &&
      this.#edges.right === edges.right &&
      this.#edges.bottom === edges.bottom &&
      this.#edges.left === edges.left &&
      this.#max === max
    )
      return;
    this.#edges = edges;
    this.#max = max;
    this.#blurDirty = true;
    this.#requestPaint();
  }

  /** Updates the backing store dimensions from CSS box size and DPR. Returns true if resized. */
  resize(cssWidth: number, cssHeight: number, dpr: number): boolean {
    this.#dpr = dpr;
    const width = Math.max(0, Math.round(cssWidth * dpr));
    const height = Math.max(0, Math.round(cssHeight * dpr));
    const changed = this.#canvas.width !== width || this.#canvas.height !== height;
    if (changed) {
      this.#canvas.width = width;
      this.#canvas.height = height;
      this.#blurDirty = true;
    }
    this.#syncGeometry();
    if (changed && width > 0 && height > 0) this.#requestPaint();
    return changed;
  }

  /**
   * True when `onpaint` was triggered solely by a blinking caret strictly inside the unblurred
   * interior (no scroll, input, DOM mutation, pointer move, media, or running animations).
   */
  #isCaretOnlyPaint(width: number, height: number): boolean {
    if (this.#blurDirty || !this.#cached) return false;
    if (this.#cachedWidth !== width || this.#cachedHeight !== height) return false;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !this.#child.contains(active)) return false;
    const editable =
      active.isContentEditable || active.tagName === "TEXTAREA" || active.tagName === "INPUT";
    if (!editable) return false;
    if (this.#child.querySelector("video, canvas, iframe") !== null) return false;
    if (
      typeof this.#child.getAnimations === "function" &&
      this.#child.getAnimations({ subtree: true }).some((anim) => anim.playState === "running")
    ) {
      return false;
    }
    const rect = this.#canvas.getBoundingClientRect();
    let caret: DOMRect | null = null;
    if (active.isContentEditable) {
      const selection = window.getSelection();
      if (!selection || !selection.isCollapsed || selection.rangeCount === 0) return false;
      const range = selection.getRangeAt(0);
      caret = range.getClientRects()[0] ?? range.getBoundingClientRect();
    } else {
      caret = active.getBoundingClientRect();
    }
    if (!caret || (caret.width === 0 && caret.height === 0)) return false;
    const margin = this.#max;
    const safeTop = rect.top + (this.#edges.top > 0 ? this.#edges.top + margin : 0);
    const safeBottom = rect.bottom - (this.#edges.bottom > 0 ? this.#edges.bottom + margin : 0);
    const safeLeft = rect.left + (this.#edges.left > 0 ? this.#edges.left + margin : 0);
    const safeRight = rect.right - (this.#edges.right > 0 ? this.#edges.right + margin : 0);
    return (
      caret.top > safeTop &&
      caret.bottom < safeBottom &&
      caret.left > safeLeft &&
      caret.right < safeRight
    );
  }

  /** Runs on `canvas.onpaint`: uploads the child on GPU and composites progressive blur. */
  paint(): void {
    if (this.#disposed || this.#lost || this.#gl.isContextLost() || !this.#child.isConnected)
      return;
    const width = this.#canvas.width;
    const height = this.#canvas.height;
    if (width <= 0 || height <= 0) return;
    this.#compiled ||= [this.#tile, this.#blur, this.#frost].every((program) => program.ready);
    if (!this.#compiled) {
      this.#retryFrame ||= requestAnimationFrame(() => {
        this.#retryFrame = 0;
        this.#requestPaint();
      });
      return;
    }

    const gl = this.#gl;
    gl.bindVertexArray(this.#vao);
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, this.#source);
    gl.texElementImage2D(gl.TEXTURE_2D, gl.RGBA8, this.#child);
    this.#syncGeometry();

    const dpr = this.#dpr;
    const clamp = (value: number, limit: number) => Math.min(limit, Math.max(0, value * dpr));
    const top = clamp(this.#edges.top, height);
    const right = clamp(this.#edges.right, width);
    const bottom = clamp(this.#edges.bottom, height);
    const left = clamp(this.#edges.left, width);
    const bands: Band[] = [];
    if (top > 0.5) bands.push({ side: 1, x: 0, y: 0, width, height: top });
    if (right > 0.5) bands.push({ side: 2, x: width - right, y: 0, width: right, height });
    if (bottom > 0.5) bands.push({ side: 3, x: 0, y: height - bottom, width, height: bottom });
    if (left > 0.5) bands.push({ side: 4, x: 0, y: 0, width: left, height });

    if (bands.length === 0 || this.#max <= 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.bindTexture(gl.TEXTURE_2D, this.#source);
      this.#tile.draw({
        uTarget: [width, height],
        uRect: [0, 0, width, height],
        uSource: [0, 1, 1, -1],
        uClip: [width / 2, height / 2, width / 2, height / 2],
        uClipRadius: 0,
        uOpacity: 1,
      });
      this.#onPainted(this.#canvas);
      return;
    }

    // Fast path for a blinking caret strictly inside the unblurred interior: update the sharp
    // middle and stamp the cached blurred edge strips without rebuilding the 9-level mip pyramid.
    if (this.#isCaretOnlyPaint(width, height) && this.#cached) {
      const cached = this.#cached;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.bindTexture(gl.TEXTURE_2D, this.#source);
      this.#tile.draw({
        uTarget: [width, height],
        uRect: [0, 0, width, height],
        uSource: [0, 1, 1, -1],
        uClip: [width / 2, height / 2, width / 2, height / 2],
        uClipRadius: 0,
        uOpacity: 1,
      });
      gl.enable(gl.SCISSOR_TEST);
      gl.bindTexture(gl.TEXTURE_2D, cached.texture);
      for (const band of bands) {
        // Band coordinates are top-down; default framebuffer scissor is bottom-up.
        const sx = Math.max(0, Math.floor(band.x));
        const sw = Math.min(width - sx, Math.ceil(band.x + band.width) - sx);
        const sy = Math.max(0, Math.floor(height - (band.y + band.height)));
        const sh = Math.min(height - sy, Math.ceil(height - band.y) - sy);
        if (sw <= 0 || sh <= 0) continue;
        gl.scissor(sx, sy, sw, sh);
        this.#tile.draw({
          uTarget: [width, height],
          uRect: [0, 0, width, height],
          uSource: [0, height / cached.height, width / cached.width, -height / cached.height],
          uClip: [width / 2, height / 2, width / 2, height / 2],
          uClipRadius: 0,
          uOpacity: 1,
        });
      }
      gl.disable(gl.SCISSOR_TEST);
      return;
    }

    const blurPx = this.#max * dpr;
    const levels = Math.max(2, Math.min(9, Math.ceil(Math.log2(blurPx * 1.2 * 1.6)) + 1));
    // Round padded dimensions up to multiples of 2^(levels-1) so every mip aligns with zero stretch.
    const step = 2 ** (levels - 1);
    const pw = Math.ceil(width / step) * step;
    const ph = Math.ceil(height / step) * step;
    let from = this.#pool.get(pw, ph, levels);

    // Copy child into level 0, extending padding via CLAMP_TO_EDGE so right/bottom edges never bleed dark.
    gl.bindFramebuffer(gl.FRAMEBUFFER, from.framebuffers[0]!);
    gl.viewport(0, 0, pw, ph);
    gl.bindTexture(gl.TEXTURE_2D, this.#source);
    this.#tile.draw({
      uTarget: [pw, ph],
      uRect: [0, 0, pw, ph],
      uSource: [0, 0, pw / width, ph / height],
      uClip: [pw / 2, ph / 2, pw / 2, ph / 2],
      uClipRadius: 0,
      uOpacity: 1,
    });
    this.#soften(from);

    if (!this.#cached || this.#cached.width !== pw || this.#cached.height !== ph) {
      if (this.#cached) deleteTarget(gl, this.#cached);
      this.#cached = createTarget(gl, pw, ph, 1);
    }

    const separated = bands.every((a, index) =>
      bands.slice(index + 1).every((b) => !intersects(a, b)),
    );
    let result: Target;
    if (separated) {
      const out = this.#cached;
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.framebuffers[0]!);
      gl.viewport(0, 0, pw, ph);
      for (const [index, band] of bands.entries()) {
        if (index > 0) {
          gl.enable(gl.SCISSOR_TEST);
          const sx = Math.max(0, Math.floor(band.x) - 1);
          const sy = Math.max(0, Math.floor(band.y) - 1);
          const sw = Math.min(pw - sx, Math.ceil(band.x + band.width) - sx + 1);
          const sh = Math.min(ph - sy, Math.ceil(band.y + band.height) - sy + 1);
          gl.scissor(sx, sy, sw, sh);
        }
        this.#frost.draw({
          uTarget: [pw, ph],
          uRect: [0, 0, pw, ph],
          uBox: [band.x, band.y, band.width, band.height],
          uClip: [
            band.x + band.width / 2,
            band.y + band.height / 2,
            band.width / 2,
            band.height / 2,
          ],
          uClipRadius: 0,
          uOpacity: 1,
          uBlur: blurPx,
          uSide: band.side,
        });
      }
      if (bands.length > 1) gl.disable(gl.SCISSOR_TEST);
      result = out;
    } else {
      for (const [index, band] of bands.entries()) {
        const last = index === bands.length - 1;
        if (index > 0) this.#soften(from);
        const to = last ? this.#cached : this.#pool.get(pw, ph, levels, from);
        gl.bindTexture(gl.TEXTURE_2D, from.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.framebuffers[0]!);
        gl.viewport(0, 0, pw, ph);
        this.#frost.draw({
          uTarget: [pw, ph],
          uRect: [0, 0, pw, ph],
          uBox: [band.x, band.y, band.width, band.height],
          uClip: [
            band.x + band.width / 2,
            band.y + band.height / 2,
            band.width / 2,
            band.height / 2,
          ],
          uClipRadius: 0,
          uOpacity: 1,
          uBlur: blurPx,
          uSide: band.side,
        });
        from = to;
      }
      result = from;
    }

    this.#cachedWidth = width;
    this.#cachedHeight = height;
    this.#blurDirty = false;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.bindTexture(gl.TEXTURE_2D, result.texture);
    this.#tile.draw({
      uTarget: [width, height],
      uRect: [0, 0, width, height],
      uSource: [0, height / ph, width / pw, -height / ph],
      uClip: [width / 2, height / 2, width / 2, height / 2],
      uClipRadius: 0,
      uOpacity: 1,
    });
    this.#pool.sweep();
    this.#onPainted(this.#canvas);
  }

  /** Builds the QuartzCore 13-tap blur pyramid across every level of `target`. */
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

  #syncGeometry(): void {
    const matrix = new DOMMatrix();
    if (typeof this.#canvas.updateElementGeometry === "function")
      this.#canvas.updateElementGeometry(this.#child, matrix);
    else if (typeof this.#gl.updateElementGeometry === "function")
      this.#gl.updateElementGeometry(this.#child, matrix);
  }

  #requestPaint(): void {
    if (this.#disposed) return;
    if (typeof this.#canvas.requestPaint === "function") this.#canvas.requestPaint();
    else this.paint();
  }

  dispose(): void {
    this.#disposed = true;
    cancelAnimationFrame(this.#retryFrame);
    this.#mutations.disconnect();
    for (const type of HicBlur.#dirtyEvents) {
      this.#child.removeEventListener(type, this.#markBlurDirty, { capture: true });
    }
    document.removeEventListener("selectionchange", this.#markBlurDirty);
    this.#canvas.onpaint = null;
    this.#canvas.removeEventListener("webglcontextlost", this.#onLost);
    this.#canvas.removeEventListener("webglcontextrestored", this.#onRestored);
    if (!this.#lost && !this.#gl.isContextLost()) {
      const gl = this.#gl;
      this.#tile.dispose();
      this.#blur.dispose();
      this.#frost.dispose();
      this.#pool.dispose();
      if (this.#cached) deleteTarget(gl, this.#cached);
      if (this.#source) gl.deleteTexture(this.#source);
      if (this.#vao) gl.deleteVertexArray(this.#vao);
    }
    this.#cached = null;
  }
}
