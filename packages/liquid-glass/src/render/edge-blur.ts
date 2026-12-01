import type { BlurEdge } from "../protocol";
import { compileProgram, type GL, uniforms } from "./gl";
import type { Box } from "./rect";
import fullscreenVertex from "./shaders/fullscreen.vert.glsl?raw";
import edgeBlurFragment from "./shaders/edge-blur.frag.glsl?raw";

const UNIFORMS = [
  "uSource",
  "uSourceOrigin",
  "uSourceSize",
  "uValid",
  "uOrigin",
  "uSpot",
  "uDpr",
  "uFlip",
  "uAxis",
  "uAlong",
  "uRamp",
  "uMax",
  "uFade",
] as const;

/** A render target with mip levels, so the blur can read it at any scale. */
export interface MipTarget {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
  readonly width: number;
  readonly height: number;
}

function createMipTarget(gl: GL, width: number, height: number): MipTarget {
  const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, framebuffer, width, height };
}

function deleteMipTarget(gl: GL, target: MipTarget | null): void {
  if (!target) return;
  gl.deleteTexture(target.texture);
  gl.deleteFramebuffer(target.framebuffer);
}

/** A scratch target at least `width` × `height`, grown in steps so it is rarely reallocated. */
function ensure(gl: GL, target: MipTarget | null, width: number, height: number): MipTarget {
  if (target && target.width >= width && target.height >= height) return target;
  deleteMipTarget(gl, target);
  const step = (value: number) => Math.ceil(value / 256) * 256;
  return createMipTarget(
    gl,
    Math.max(step(width), target?.width ?? 0),
    Math.max(step(height), target?.height ?? 0),
  );
}

/** One band to blur: where it is, and how. All boxes in screen CSS px. */
export interface EdgeBlurJob {
  /** The band on screen. */
  readonly band: Box;
  readonly side: BlurEdge;
  /** Sigma at the strong side, CSS px. */
  readonly max: number;
  /** The share of the band, from its weak side, over which it fades in (0: drawn whole). */
  readonly fade: number;
}

/** How far a band reads past itself: three sigma of its strongest blur. */
export const edgeBlurReach = (max: number): number => Math.ceil(3 * max) + 2;

/**
 * Progressive blur: content blurred more and more towards one side of a band. The content is
 * painted into a source target by the caller (`source`, then `blur`), blurred across the band
 * into a scratch target, then along it into the canvas.
 */
export class EdgeBlurPass {
  private readonly program: WebGLProgram;
  private readonly u: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private sourceTarget: MipTarget | null = null;
  private acrossTarget: MipTarget | null = null;

  constructor(private readonly gl: GL) {
    this.program = compileProgram(gl, "edge blur", fullscreenVertex, edgeBlurFragment);
    this.u = uniforms(gl, this.program, UNIFORMS);
  }

  /** The CSS px a job reads: the band and its reach, inside the viewport. */
  sourceBox(job: EdgeBlurJob, view: Box): Box {
    const r = edgeBlurReach(job.max);
    return [
      Math.max(view[0], job.band[0] - r),
      Math.max(view[1], job.band[1] - r),
      Math.min(view[2], job.band[2] + r),
      Math.min(view[3], job.band[3] + r),
    ];
  }

  /** A source target for `box` at `dpr`, cleared to `clear`, for the caller to paint into. */
  source(box: Box, dpr: number, clear: readonly [number, number, number, number]): MipTarget {
    const gl = this.gl;
    const width = Math.max(1, Math.ceil((box[2] - box[0]) * dpr));
    const height = Math.max(1, Math.ceil((box[3] - box[1]) * dpr));
    this.sourceTarget = ensure(gl, this.sourceTarget, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sourceTarget.framebuffer);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(clear[0], clear[1], clear[2], clear[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return this.sourceTarget;
  }

  /**
   * Blur the painted source (`box`, as given to `source`) into the bound canvas at `spot`
   * (device px, top-down), the band's top-left there.
   */
  blur(
    job: EdgeBlurJob,
    box: Box,
    dpr: number,
    spot: readonly [number, number],
    canvasHeight: number,
  ): void {
    const gl = this.gl;
    const source = this.sourceTarget;
    if (!source) return;
    const { band, side, max } = job;
    const alongY = side === "top" || side === "bottom";
    // Where the blur is none (the weak side) and full (the strong side), along its axis.
    const ramp: [number, number] =
      side === "top"
        ? [band[3], band[1]]
        : side === "bottom"
          ? [band[1], band[3]]
          : side === "left"
            ? [band[2], band[0]]
            : [band[0], band[2]];
    // First across the band, over its whole reach along it; then along it, into the band only.
    const across: Box = alongY
      ? [band[0], box[1], band[2], box[3]]
      : [box[0], band[1], box[2], band[3]];
    const acrossWidth = Math.max(1, Math.ceil((across[2] - across[0]) * dpr));
    const acrossHeight = Math.max(1, Math.ceil((across[3] - across[1]) * dpr));
    this.acrossTarget = ensure(gl, this.acrossTarget, acrossWidth, acrossHeight);
    const target = this.acrossTarget;

    gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.useProgram(this.program);
    const u = this.u;
    gl.disable(gl.BLEND);
    gl.enable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uSource, 0);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1i(u.uAlong, alongY ? 1 : 0);
    gl.uniform2f(u.uRamp, ramp[0], ramp[1]);
    gl.uniform1f(u.uMax, max);

    // Across. The scratch target is cleared whole: its coarser mip levels reach past the band,
    // where an earlier band's pixels would otherwise bleed in.
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, acrossWidth, acrossHeight);
    gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.uniform2f(u.uSourceOrigin, box[0], box[1]);
    gl.uniform2f(u.uSourceSize, source.width / dpr, source.height / dpr);
    gl.uniform4f(u.uValid, box[0], box[1], box[2], box[3]);
    gl.uniform2f(u.uOrigin, across[0], across[1]);
    gl.uniform2f(u.uSpot, 0, 0);
    gl.uniform1f(u.uFlip, 0);
    gl.uniform2f(u.uAxis, alongY ? 1 : 0, alongY ? 0 : 1);
    gl.uniform1f(u.uFade, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Along, into the canvas (bottom-up).
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    const width = Math.max(1, Math.ceil((band[2] - band[0]) * dpr));
    const height = Math.max(1, Math.ceil((band[3] - band[1]) * dpr));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, canvasHeight);
    gl.scissor(spot[0], canvasHeight - spot[1] - height, width, height);
    gl.uniform2f(u.uSourceOrigin, across[0], across[1]);
    gl.uniform2f(u.uSourceSize, target.width / dpr, target.height / dpr);
    gl.uniform4f(u.uValid, across[0], across[1], across[2], across[3]);
    gl.uniform2f(u.uOrigin, band[0], band[1]);
    gl.uniform2f(u.uSpot, spot[0], spot[1]);
    gl.uniform1f(u.uFlip, canvasHeight);
    gl.uniform2f(u.uAxis, alongY ? 0 : 1, alongY ? 1 : 0);
    gl.uniform1f(u.uFade, job.fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  }

  dispose(): void {
    deleteMipTarget(this.gl, this.sourceTarget);
    deleteMipTarget(this.gl, this.acrossTarget);
    this.sourceTarget = null;
    this.acrossTarget = null;
  }
}
