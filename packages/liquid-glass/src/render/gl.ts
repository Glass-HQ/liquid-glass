/** The little WebGL2 the renderer needs: programs with typed uniforms, and reused textures. */

export type Uniforms = Record<string, number | readonly number[] | Float32Array>;

export class Program {
  readonly #gl: WebGL2RenderingContext;
  readonly #program: WebGLProgram;
  readonly #uniforms = new Map<string, { location: WebGLUniformLocation; type: number }>();

  constructor(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
    this.#gl = gl;
    this.#program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(this.#program, shader);
    }
    gl.linkProgram(this.#program);
    if (!gl.getProgramParameter(this.#program, gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(this.#program)!.map((it) => gl.getShaderInfoLog(it));
      throw new Error(`Shader failed: ${logs.join(" ")} ${gl.getProgramInfoLog(this.#program)}`);
    }
    const count = gl.getProgramParameter(this.#program, gl.ACTIVE_UNIFORMS) as number;
    for (let index = 0; index < count; index++) {
      const { name, type } = gl.getActiveUniform(this.#program, index)!;
      const location = gl.getUniformLocation(this.#program, name)!;
      this.#uniforms.set(name.replace("[0]", ""), { location, type });
    }
  }

  /** Draws one rectangle. */
  draw(uniforms: Uniforms): void {
    const gl = this.#gl;
    gl.useProgram(this.#program);
    for (const [name, value] of Object.entries(uniforms)) {
      const uniform = this.#uniforms.get(name);
      if (!uniform) continue;
      const { location, type } = uniform;
      if (typeof value === "number") {
        if (type === gl.FLOAT) gl.uniform1f(location, value);
        else gl.uniform1i(location, value);
      } else if (type === gl.FLOAT) gl.uniform1fv(location, value);
      else if (type === gl.FLOAT_VEC2) gl.uniform2fv(location, value);
      else gl.uniform4fv(location, value);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/** A texture that can be drawn into, one framebuffer per level. */
export interface Target {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
  readonly levels: number;
  readonly framebuffers: readonly WebGLFramebuffer[];
}

export function createTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  levels = 1,
): Target {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
  );
  const framebuffers = Array.from({ length: levels }, (_, level) => {
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, level);
    return framebuffer;
  });
  return { texture, width, height, levels, framebuffers };
}

export function deleteTarget(gl: WebGL2RenderingContext, target: Target): void {
  gl.deleteTexture(target.texture);
  for (const framebuffer of target.framebuffers) gl.deleteFramebuffer(framebuffer);
}

/** Backdrops are drawn one after the other, so surfaces of one size share a texture. */
export class TargetPool {
  readonly #gl: WebGL2RenderingContext;
  readonly #targets = new Map<string, { target: Target; used: number }>();
  #clock = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.#gl = gl;
  }

  /** `other` is one of the same size that is still in use. */
  get(width: number, height: number, levels: number, other?: Target): Target {
    const size = `${width} ${height} ${levels}`;
    const key = other && this.#targets.get(size)?.target === other ? `${size} other` : size;
    let entry = this.#targets.get(key);
    if (!entry) {
      entry = { target: createTarget(this.#gl, width, height, levels), used: 0 };
      this.#targets.set(key, entry);
    }
    entry.used = this.#clock;
    return entry.target;
  }

  /** Lets go of sizes that haven't been drawn for a while. */
  sweep(): void {
    this.#clock++;
    for (const [key, { target, used }] of this.#targets) {
      if (this.#clock - used < 240) continue;
      deleteTarget(this.#gl, target);
      this.#targets.delete(key);
    }
  }
}
