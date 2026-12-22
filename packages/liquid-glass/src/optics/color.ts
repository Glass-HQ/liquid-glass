/** The colour matrices of the glass filter: rows of (r, g, b, bias). */

const lumaWeights = [0.2126, 0.7152, 0.0722] as const;

/** Maps luma to `black`..`white`, scales chroma, then lays `veil` of white over the result. */
export function toneMatrix(
  white: number,
  black: number,
  saturation: number,
  veil: number,
): Float32Array {
  const keep = 1 - veil;
  const matrix = new Float32Array(12);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++)
      matrix[row * 4 + column] =
        keep *
        (lumaWeights[column]! * (white - black - saturation) + (row === column ? saturation : 0));
    matrix[row * 4 + 3] = keep * black + veil;
  }
  return matrix;
}

/** A colour made more or less vivid and light, by its HSL. */
function shifted(color: readonly number[], vividness: number, lightness: number): number[] {
  const high = Math.max(...color);
  const low = Math.min(...color);
  const light = (high + low) / 2;
  const chroma = high - low;
  const range = (at: number) => 1 - Math.abs(2 * at - 1);
  const goal = light * lightness;
  const scale = (vividness * range(goal)) / Math.max(range(light), 1e-6);
  return color.map((channel) => goal + (chroma > 0 ? (channel - light) * scale : 0));
}

/**
 * How tinted glass colours what is behind it: the tint, deeper over dark content on light glass and
 * paler over light content on dark glass. Fitted to what iOS 27 does for 32 colours.
 */
export function tintMatrix(red: number, green: number, blue: number, dark: boolean): Float32Array {
  const color = [red, green, blue];
  const high = Math.max(...color);
  const matrix = new Float32Array(12);
  if (high - Math.min(...color) < 1 / 512) {
    const white = Math.max(high + (1 - high) * 0.8, 1 / 256);
    const black = Math.min(high * 0.2, 255 / 256);
    for (let row = 0; row < 3; row++) {
      matrix[row * 5] = 0.25 / white / (1 - black);
      matrix[row * 4 + 3] = ((0.75 * high) / white + 1 - 1 / white) / (1 - black);
    }
    return matrix;
  }
  // Two colours, for what is dark and what is light behind the glass, and a line through them.
  const from = 0.15;
  const to = dark ? 0.75 : 1;
  const deep = dark ? color : shifted(color, 1.2, 0.6).map((it) => Math.min(1, Math.max(0, it)));
  const pale = dark ? shifted(color, 0.95, 1.1) : color;
  for (let row = 0; row < 3; row++) {
    const slope = (pale[row]! - deep[row]!) / (to - from);
    for (let column = 0; column < 3; column++)
      matrix[row * 4 + column] = slope * lumaWeights[column]!;
    matrix[row * 4 + 3] = deep[row]! - slope * from;
  }
  return matrix;
}
