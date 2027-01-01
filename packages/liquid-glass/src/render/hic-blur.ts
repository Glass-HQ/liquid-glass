/**
 * HTML-in-Canvas GPU progressive blur.
 *
 * When Chromium's `CanvasDrawElement` (`gl.texElementImage2D` + `<canvas layoutsubtree>` + `onpaint`)
 * is available, a `GlassProgressiveBlur` canvas uploads its direct DOM child straight on the GPU,
 * builds a half-resolution QuartzCore 13-tap `blur.frag` mip pyramid directly into mip FBOs (zero
 * `copyTexSubImage2D` blit flushes), and composites the sharp interior + progressive blurred edge
 * bands directly to the screen with zero intermediate full-pane FBO and zero CSS `backdrop-filter`.
 */

import blurSource from "./blur.frag?raw";
import { createTarget, deleteTarget, Program } from "./gl";
import type { Target } from "./gl";
import vertexSource from "./glass.vert?raw";
import tileSource from "./tile.frag?raw";

const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

/**
 * Direct-to-screen progressive edge blur for HTML-in-Canvas: samples sharp full-resolution pixels
 * from `uSharp` (`texElementImage2D` texture) and blurred pixels from `uSoft` (half-resolution
 * QuartzCore mipmap pyramid), keeping text razor-sharp up to the header/composer edge while
 * preserving full 64px early color bleed underneath.
 */
const hicFrostSource = `#version 300 es
precision highp float;
uniform sampler2D uSharp;
uniform sampler2D uSoft;
uniform vec2 uScreen;
uniform vec2 uPyramid;
uniform vec4 uBox;
uniform float uBlur;
uniform int uSide;
out vec4 color;

void main() {
  vec2 sharpUv = vec2(gl_FragCoord.x / uScreen.x, 1.0 - gl_FragCoord.y / uScreen.y);
  vec4 sharp = texture(uSharp, sharpUv);
  float away = uSide == 1
    ? (uScreen.y - gl_FragCoord.y) / uBox.w
    : uSide == 2
      ? (uScreen.x - gl_FragCoord.x) / uBox.z
      : uSide == 3
        ? gl_FragCoord.y / uBox.w
        : gl_FragCoord.x / uBox.z;
  float t = clamp(1.0 - away, 0.0, 1.0);
  // Steep power curve keeps text razor-sharp in the outer half of the band while reaching full
  // 64px radius (and early color bleed) under the header/composer.
  float radius = uBlur * pow(t, 3.2);
  float texels = radius * 1.4;
  // uSoft level 0 is already 2x downsampled from uSharp, so subtract 1 mip level.
  float level = max(0.0, log2(max(1.0, texels * 0.5)));
  vec2 softUv = vec2(
    gl_FragCoord.x / (2.0 * uPyramid.x),
    (uScreen.y - gl_FragCoord.y) / (2.0 * uPyramid.y)
  );
  vec4 soft = textureLod(uSoft, softUv, level);
  float blend = smoothstep(0.15, 0.55, t);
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

/** Bottom-up screen-space band rectangle for default framebuffer rendering. */
interface Band {
  readonly side: 1 | 2 | 3 | 4;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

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
  #source: WebGLTexture | null = null;
  #vao: WebGLVertexArrayObject | null = null;
  #pyramid: Target | null = null;
  #aside: Target | null = null;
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
    this.#pyramid = null;
    this.#aside = null;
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
    if (this.#blurDirty || !this.#pyramid) return false;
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

  /** Runs on `canvas.onpaint`: uploads the child on GPU and composites progressive blur directly. */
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
    gl.activeTexture(gl.TEXTURE0);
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
    if (top > 0.5) bands.push({ side: 1, x: 0, y: height - top, width, height: top });
    if (right > 0.5) bands.push({ side: 2, x: width - right, y: 0, width: right, height });
    if (bottom > 0.5) bands.push({ side: 3, x: 0, y: 0, width, height: bottom });
    if (left > 0.5) bands.push({ side: 4, x: 0, y: 0, width: left, height });

    if (bands.length === 0 || this.#max <= 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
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

    const blurPx = this.#max * dpr;
    const caretOnly = this.#isCaretOnlyPaint(width, height);
    if (!caretOnly) {
      // Half-resolution pyramid: 4x fewer pixels and VRAM than full-res, with level 0 built
      // directly from the full-res DOM upload via hardware bilinear downsampling.
      const levels = Math.max(2, Math.min(8, Math.ceil(Math.log2(blurPx * 0.7 * 1.6)) + 1));
      const step = 2 ** (levels - 1);
      const pw = Math.ceil(Math.ceil(width / 2) / step) * step;
      const ph = Math.ceil(Math.ceil(height / 2) / step) * step;
      if (
        !this.#pyramid ||
        this.#pyramid.width !== pw ||
        this.#pyramid.height !== ph ||
        this.#pyramid.levels !== levels
      ) {
        if (this.#pyramid) deleteTarget(gl, this.#pyramid);
        this.#pyramid = createTarget(gl, pw, ph, levels);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.#pyramid.framebuffers[0]!);
      gl.viewport(0, 0, pw, ph);
      gl.bindTexture(gl.TEXTURE_2D, this.#source);
      this.#tile.draw({
        uTarget: [pw, ph],
        uRect: [0, 0, pw, ph],
        uSource: [0, 0, (pw * 2) / width, (ph * 2) / height],
        uClip: [pw / 2, ph / 2, pw / 2, ph / 2],
        uClipRadius: 0,
        uOpacity: 1,
      });
      this.#soften(this.#pyramid);
      this.#cachedWidth = width;
      this.#cachedHeight = height;
      this.#blurDirty = false;
    }

    const pyramid = this.#pyramid!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);

    // Draw the unblurred interior straight from `#source` with zero overdraw when only vertical
    // bands are active (the common case for scrolling lists and panes).
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.#source);
    if (left <= 0.5 && right <= 0.5) {
      const midH = Math.max(0, height - top - bottom);
      if (midH > 0) {
        this.#tile.draw({
          uTarget: [width, height],
          uRect: [0, bottom, width, midH],
          uSource: [0, 1 - bottom / height, 1, -midH / height],
          uClip: [width / 2, height / 2, width / 2, height / 2],
          uClipRadius: 0,
          uOpacity: 1,
        });
      }
    } else {
      this.#tile.draw({
        uTarget: [width, height],
        uRect: [0, 0, width, height],
        uSource: [0, 1, 1, -1],
        uClip: [width / 2, height / 2, width / 2, height / 2],
        uClipRadius: 0,
        uOpacity: 1,
      });
    }

    // Composite each progressive blur band directly to the default framebuffer (zero intermediate FBO).
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pyramid.texture);
    for (const band of bands) {
      this.#frost.draw({
        uTarget: [width, height],
        uRect: [band.x, band.y, band.width, band.height],
        uSharp: 0,
        uSoft: 1,
        uScreen: [width, height],
        uPyramid: [pyramid.width, pyramid.height],
        uBox: [band.x, band.y, band.width, band.height],
        uBlur: blurPx,
        uSide: band.side,
      });
    }
    gl.activeTexture(gl.TEXTURE0);

    if (!caretOnly) this.#onPainted(this.#canvas);
  }

  /** Builds the QuartzCore 13-tap blur pyramid directly into mip FBOs (no copyTexSubImage2D on desktop). */
  #soften({ texture, width: full, height: tall, levels, framebuffers }: Target): void {
    const gl = this.#gl;
    if (levels === 1) return;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (isAndroid) {
      const aw = full >> 1 || 1;
      const ah = tall >> 1 || 1;
      if (!this.#aside || this.#aside.width !== aw || this.#aside.height !== ah) {
        if (this.#aside) deleteTarget(gl, this.#aside);
        this.#aside = createTarget(gl, aw, ah, 1);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.#aside.framebuffers[0]!);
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
      if (this.#pyramid) deleteTarget(gl, this.#pyramid);
      if (this.#aside) deleteTarget(gl, this.#aside);
      if (this.#source) gl.deleteTexture(this.#source);
      if (this.#vao) gl.deleteVertexArray(this.#vao);
    }
    this.#pyramid = null;
    this.#aside = null;
  }
}
