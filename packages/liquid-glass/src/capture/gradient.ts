/** CSS gradients on a canvas, with CSS's own premultiplied (or Oklab) colour blending. */

import { length, split } from "./css";
import type { Box } from "./css";

export const isGradient = (image: string): boolean => image.includes("gradient(");

type Color = [number, number, number, number];
interface Stop {
  color: Color;
  at: number;
}

/** What a canvas gradient can't do itself: a radial gradient whose shape is an ellipse. */
export interface GradientFill {
  readonly style: CanvasGradient;
  /** Height over width, scaled around `centre`. */
  readonly squash: number;
  readonly centre: number;
}

const { PI, SQRT2, abs, cos, hypot, max, min, sin } = Math;
const units: Record<string, number> = { deg: PI / 180, grad: PI / 200, rad: 1, turn: 2 * PI };
const isNumber = (token = "") => /^-?[\d.]/.test(token);

function radians(token: string): number {
  return Number.parseFloat(token) * (units[token.replace(/^[-\d.e]+/, "")] ?? 1);
}

let probe: OffscreenCanvasRenderingContext2D | undefined;
const colors = new Map<string, Color>();

/** Any CSS colour as sRGB, straight alpha, 0 to 1. */
export function parseColor(css: string): Color {
  let color = colors.get(css);
  if (!color) {
    probe ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = probe.getImageData(0, 0, 1, 1).data;
    color = [r / 255, g / 255, b / 255, a / 255];
    if (colors.size > 1000) colors.clear();
    colors.set(css, color);
  }
  return color;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
type Matrix = readonly (readonly [number, number, number])[];
const times = (matrix: Matrix, v: readonly number[]) =>
  matrix.map((row) => row[0] * v[0]! + row[1] * v[1]! + row[2] * v[2]!);
const toCone: Matrix = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const toLab: Matrix = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const fromLab: Matrix = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const fromCone: Matrix = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const oklab = (color: Color) =>
  times(toLab, times(toCone, color.slice(0, 3).map(toLinear)).map(Math.cbrt));
const srgb = (lab: number[]) =>
  times(
    fromCone,
    times(fromLab, lab).map((c) => c ** 3),
  ).map((c) => toGamma(max(0, c)));

function blend(from: Color, to: Color, t: number, inOklab: boolean): string {
  const alpha = from[3] + (to[3] - from[3]) * t;
  const [a, b] = inOklab ? [oklab(from), oklab(to)] : [from, to];
  const mixed = [0, 1, 2].map(
    (i) => (a[i]! * from[3] * (1 - t) + b[i]! * to[3] * t) / max(alpha, 1e-6),
  );
  const [r, g, bl] = (inOklab ? srgb(mixed) : mixed).map((c) => c * 255);
  return `rgb(${r} ${g} ${bl} / ${alpha})`;
}

function parseStops(args: string[], size: number, turn: boolean): Stop[] {
  const stops: { color: Color; at: number | undefined }[] = [];
  for (const arg of args) {
    const tokens = split(arg, " ");
    const places = tokens.filter(isNumber);
    const color = tokens.find((token) => !isNumber(token));
    // A lone position is a blending hint; the straight blend it bends is close enough.
    if (!color) continue;
    const position = (token: string) =>
      turn && !token.endsWith("%") ? radians(token) / (2 * PI) : length(token, size) / size;
    const at = places.length > 0 ? places.map(position) : [undefined];
    for (const place of at) stops.push({ color: parseColor(color), at: place });
  }
  if (stops.length === 0) return [];
  stops[0]!.at ??= 0;
  stops.at(-1)!.at ??= 1;
  let last = 0;
  for (let index = 1; index < stops.length; index++) {
    const stop = stops[index]!;
    if (stop.at === undefined) continue;
    const from = stops[last]!.at!;
    stop.at = max(stop.at, from);
    for (let between = last + 1; between < index; between++)
      stops[between]!.at = from + ((stop.at - from) * (between - last)) / (index - last);
    last = index;
  }
  return stops as Stop[];
}

/** A CSS gradient over `box`, as something to fill with. */
export function gradientFill(
  context: OffscreenCanvasRenderingContext2D,
  css: string,
  box: Box,
): GradientFill | null {
  const { width, height } = box;
  const [, repeating, type, body = ""] =
    /^(repeating-)?(\w+)-gradient\((.*)\)$/s.exec(css.trim()) ?? [];
  if (!type || width <= 0 || height <= 0) return null;
  const args = split(body, ",");
  const first = split(args[0] ?? "", " ");
  const leads =
    isNumber(first[0]) || /^(to|at|from|in|circle|ellipse|closest|farthest)/.test(args[0]!);
  const prelude = leads ? first : [];
  if (leads) args.shift();
  const space = prelude.indexOf("in");
  const inOklab = space >= 0 && /^okl/.test(prelude[space + 1] ?? "");
  if (space >= 0) prelude.splice(space, prelude[space + 3] === "hue" ? 4 : 2);
  const at = prelude.indexOf("at");
  const [atX = "center", atY = "center"] = at < 0 ? [] : prelude.slice(at + 1);
  const cx = box.x + length(atX, width);
  const cy = box.y + length(atY, height);
  const shape = at < 0 ? prelude : prelude.slice(0, at);

  let size: number;
  let squash = 1;
  let make: (from: number, to: number) => CanvasGradient;
  if (type === "linear") {
    let angle = PI;
    if (shape[0] === "to") {
      const x = shape.includes("right") ? 1 : shape.includes("left") ? -1 : 0;
      const y = shape.includes("bottom") ? 1 : shape.includes("top") ? -1 : 0;
      angle = x && y ? Math.atan2(x * height, -y * width) : Math.atan2(x, -y);
    } else if (shape[0]) angle = radians(shape[0]);
    size = abs(width * sin(angle)) + abs(height * cos(angle));
    make = (from, to) => {
      const point = (t: number): [number, number] => [
        box.x + width / 2 + sin(angle) * size * (t - 0.5),
        box.y + height / 2 - cos(angle) * size * (t - 0.5),
      ];
      return context.createLinearGradient(...point(from), ...point(to));
    };
  } else if (type === "conic") {
    size = 1;
    const start = shape[0] === "from" ? radians(shape[1] ?? "0") : 0;
    make = () => context.createConicGradient(start - PI / 2, cx, cy);
  } else {
    const lengths = shape.filter(isNumber);
    const circle = shape.includes("circle") || (lengths.length === 1 && !shape.includes("ellipse"));
    const farthest = !shape.some((token) => token.startsWith("closest"));
    const toSide = shape.some((token) => token.endsWith("side"));
    const pick = farthest ? max : min;
    const dx = pick(abs(cx - box.x), abs(box.x + width - cx));
    const dy = pick(abs(cy - box.y), abs(box.y + height - cy));
    let ry: number;
    if (lengths[0]) {
      size = length(lengths[0], width);
      ry = circle ? size : length(lengths[1] ?? lengths[0], height);
    } else if (circle) size = ry = toSide ? pick(dx, dy) : hypot(dx, dy);
    else [size, ry] = toSide ? [dx, dy] : [dx * SQRT2, dy * SQRT2];
    size = max(size, 1e-3);
    squash = max(ry, 1e-3) / size;
    make = (from, to) =>
      context.createRadialGradient(cx, cy, max(0, from) * size, cx, cy, to * size);
  }

  let stops = parseStops(args, size, type === "conic");
  if (stops.length === 0) return null;
  let from = min(0, stops[0]!.at);
  let to = max(1, stops.at(-1)!.at);
  if (repeating) {
    const start = stops[0]!.at;
    const period = stops.at(-1)!.at - start;
    if (type === "radial") to = hypot(width, height * squash) / size;
    [from, to] = [0, max(1, to)];
    if (period > 1e-4 && to / period < 2000) {
      const once = stops;
      stops = [];
      for (let turn = Math.floor(-start / period); start + turn * period < to; turn++)
        for (const stop of once) stops.push({ color: stop.color, at: stop.at + turn * period });
    }
  }
  if (type === "conic") [from, to] = [0, 1];
  const style = make(from, to);
  const add = (place: number, color: string) => {
    const offset = (place - from) / (to - from);
    if (offset >= 0 && offset <= 1) style.addColorStop(offset, color);
  };
  for (const [index, stop] of stops.entries()) {
    const next = stops[index + 1];
    add(stop.at, blend(stop.color, stop.color, 0, false));
    if (!next) continue;
    // A canvas blends straight colours, so blends that differ from that get steps in between.
    const plain = !inOklab && stop.color[3] === next.color[3];
    for (let step = 1; !plain && step < 8; step++)
      add(
        stop.at + ((next.at - stop.at) * step) / 8,
        blend(stop.color, next.color, step / 8, inOklab),
      );
  }
  return { style, squash, centre: cy };
}

export function paintGradient(
  context: OffscreenCanvasRenderingContext2D,
  css: string,
  box: Box,
): void {
  const fill = gradientFill(context, css, box);
  if (!fill) return;
  const { style, squash, centre } = fill;
  context.save();
  context.beginPath();
  context.rect(box.x, box.y, box.width, box.height);
  context.clip();
  context.translate(0, centre);
  context.scale(1, squash);
  context.translate(0, -centre);
  context.fillStyle = style;
  context.fillRect(box.x, centre + (box.y - centre) / squash, box.width, box.height / squash);
  context.restore();
}
