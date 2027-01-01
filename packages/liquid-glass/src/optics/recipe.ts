/**
 * Apple's glass recipes.
 *
 * iOS and macOS draw every piece of Liquid Glass with one private filter, `glassBackground`, plus a
 * highlight layer on top. What makes a tab bar look different from a menu is only the filter's
 * inputs, and those depend on the material, its shorter side and light or dark. The numbers here
 * are the filter's own inputs as read from UIKit on iOS 27 (tools/reference reads them again), so
 * they are measurements, not taste. Lengths are points, which are CSS pixels here.
 *
 * A recipe is one flat vector, so a control that turns from a pill into a lens interpolates it
 * like any other value.
 */

const fields = [
  // The ray through the bevel: how far it is bent, and how wide the bevel is.
  "innerAmount",
  "innerHeight",
  // A second ray, mixed in over the last point of the edge.
  "outerAmount",
  "outerHeight",
  "outerOpacity",
  // Blur of the bent backdrop: a radius, and its share at four depths from the edge.
  "blur",
  "blurDepth",
  "blurAt0",
  "blurAt1",
  "blurAt2",
  "blurAt3",
  // An unbent, blurred fill that lifts (light) or lowers (dark) the backdrop's contrast.
  "fillBlur",
  "fillDarken",
  "fillLighten",
  "fillNormal",
  // The face's tone: luma is mapped to black..white, chroma is scaled, white is laid over.
  "faceWhite",
  "faceBlack",
  "faceSaturation",
  "faceVeil",
  "maxLuma",
  // Colour bleeding in from beyond the edge, on large glass.
  "bleed",
  "bleedBlur",
  "bleedOpacity",
  "bleedWhite",
  "bleedBlack",
  "bleedSaturation",
  "bleedDarkens",
  /** How far refraction leans from the edge's normal towards the centre. */
  "ovalization",
  // The soft inner shadow.
  "ringWidth",
  "ringBlur",
  "ringOffset",
  "ringOpacity",
  "ringMask",
  // The drop shadow.
  "shadowOpacity",
  "shadowRadius",
  "shadowOffset",
  "shadowRed",
  "shadowGreen",
  "shadowBlue",
  "shadowAlpha",
  // The hairline around the edge, from the left and right.
  "rimAmount",
  "rimHeight",
  "rimSpread",
  "rimOffset",
  "rimBias",
  // The highlight along the top and bottom.
  "highlight",
  "highlightSpread",
  // It brightens what is under it: chroma and luma scaled, then lifted.
  "highlightSaturation",
  "highlightGain",
  "highlightLift",
  // Lenses only: colour fringes; how what is behind them is drawn in from around; and how the
  // control's own labels bend, once by themselves and once with the glass.
  "fringe",
  "fringeAngle",
  "fringeBand",
  "warpAmount",
  "warpHeight",
  "labelAmount",
  "labelHeight",
  "contentAmount",
  "contentHeight",
  // Ours: a colour wash (straight rgb and amount), light under a finger, and the whole's opacity.
  "tintRed",
  "tintGreen",
  "tintBlue",
  "tintAmount",
  /** How much the light under a finger multiplies what is there, up to white. */
  "glowGain",
  "glow",
  "glowFill",
  "glowX",
  "glowY",
  "glowRadius",
  "opacity",
  /** 1 where the backdrop is drawn at the display's own resolution. */
  "sharp",
] as const;

export type RecipeField = (typeof fields)[number];
export type Recipe = Record<RecipeField, number>;
export type RecipeVector = Float32Array;

export const recipeLength = fields.length;
/** Where each field sits in the vector. */
export const at = Object.fromEntries(fields.map((name, index) => [name, index])) as Recipe;

export function pack(recipe: Recipe): RecipeVector {
  return Float32Array.from(fields, (name) => recipe[name]);
}

export function mixRecipes(from: RecipeVector, to: RecipeVector, amount: number): RecipeVector {
  if (amount <= 0) return from;
  return from.map((value, index) => value + (to[index]! - value) * amount);
}

/** What the glass is for. Lifted, a selection is a `lens`, a switch's thumb a `knob` and a slider's a `thumb`. */
export type Material = "regular" | "clear" | Lifted;
export type Lifted = "lens" | "knob" | "thumb";

const { PI, min, max } = Math;
const clamp01 = (value: number) => min(1, max(0, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Glass that isn't there: the state a pill rests in before it lifts into a lens. */
const none: Recipe = {
  ...(Object.fromEntries(fields.map((name) => [name, 0])) as Recipe),
  innerHeight: 1,
  outerHeight: 1,
  blurDepth: -10,
  blurAt0: 1,
  blurAt1: 1,
  blurAt2: 1,
  blurAt3: 1,
  faceWhite: 1,
  faceSaturation: 1,
  maxLuma: 1,
  bleedWhite: 1,
  bleedSaturation: 1,
  ringBlur: 1,
  ringMask: 1,
  shadowRadius: 1,
  shadowOffset: 8,
  shadowAlpha: 1,
  rimAmount: 0.4,
  rimSpread: (5 * PI) / 12,
  highlightSpread: (80 * PI) / 180,
  highlightSaturation: 1.1765,
  highlightGain: 0.9118,
  highlightLift: 0.1471,
  fringeAngle: PI / 2,
  fringeBand: 1,
  warpHeight: 1,
  contentHeight: 1,
  glowGain: 1.67,
  opacity: 1,
  sharp: 1,
};

/** The hairline is a fraction of a device pixel, so it depends on the display. */
function rim(pixelRatio: number) {
  const pixel = 1 / pixelRatio;
  return pixel < 0.5
    ? { rimHeight: 1.6 * pixel, rimOffset: -1.6 * pixel, rimBias: -0.3 }
    : { rimHeight: pixel, rimOffset: -pixel, rimBias: -0.25 };
}

const highlightSpread = (side: number) => lerp((80 * PI) / 180, PI / 2, clamp01((side - 96) / 96));

function regular(side: number, dark: boolean, pixelRatio: number): Recipe {
  // Small glass (a button) turns into large glass (a menu) between 64 and 160 points.
  const large = clamp01((side - 64) / 96);
  return {
    ...none,
    ...rim(pixelRatio),
    innerAmount: -min(side / 2, 60),
    innerHeight: min(side / 4, 20),
    outerAmount: max(16, side / 4),
    outerHeight: max(16, side / 5),
    outerOpacity: 0.6,
    blur: 5,
    blurDepth: -side / 2,
    blurAt0: 0.8 * large,
    blurAt1: 0.4 * large,
    blurAt2: 0.5,
    blurAt3: 1,
    fillBlur: 8,
    fillDarken: dark ? 0.9 : 0,
    fillLighten: dark ? 0 : 0.9,
    fillNormal: 0.5,
    faceWhite: dark ? 1.125 : 1.03,
    faceBlack: dark ? 0.125 : 0.4,
    faceSaturation: dark ? 1.3 : 1.2,
    faceVeil: dark ? 0 : 0.2,
    maxLuma: dark ? max(0.35, 0.6 * (1 - large)) : 0.94,
    bleed: 0.35 * side,
    bleedBlur: large > 0 ? min(0.35 * side, 160) : 0,
    bleedOpacity: (dark ? 0.8 : 0.5) * large,
    bleedWhite: dark ? 0.5 : 1,
    bleedBlack: dark ? 0.125 : 0.9,
    bleedSaturation: dark ? 1 : 1.2,
    bleedDarkens: dark ? 0 : 1,
    ovalization: large > 0 ? 0.5 : 0,
    ringWidth: 4,
    ringBlur: 5,
    ringOffset: 8,
    ringOpacity: 0.06,
    ringMask: 1,
    shadowOpacity: lerp(0.04, dark ? 0.6 : 0.4, large),
    shadowRadius: lerp(4, 24, large),
    shadowAlpha: 0.3,
    rimSpread: dark ? (5 * PI) / 12 : (106 * PI) / 180,
    highlight: 1,
    highlightSpread: highlightSpread(side),
    glowGain: dark ? 4 : 1.67,
    sharp: 0,
  };
}

function clear(side: number, pixelRatio: number): Recipe {
  return {
    ...none,
    ...rim(pixelRatio),
    innerAmount: -min(0.65 * side, 60),
    innerHeight: min(0.36 * side, 20),
    outerAmount: 0.2 * side,
    outerHeight: 0.125 * side,
    blur: 0.75,
    blurDepth: -side / 2,
    blurAt0: 1,
    blurAt1: 0.5,
    blurAt2: 0.5,
    blurAt3: 1,
    faceWhite: 1.08,
    faceBlack: 0.125,
    faceSaturation: 1.06,
    ringMask: 0,
    shadowAlpha: 0.1,
    highlight: 1,
    highlightSpread: highlightSpread(side),
    highlightSaturation: 1.3333,
    highlightGain: 1.2667,
    highlightLift: 0.2,
  };
}

function lifted(side: number, kind: Lifted, dark: boolean, pixelRatio: number): Recipe {
  const knob = kind !== "lens";
  return {
    ...none,
    innerAmount: -min((knob ? 0.3 : 0.15) * side, 60),
    innerHeight: min((knob ? 0.18 : 0.1) * side, 20),
    faceBlack: knob ? 0.1 : 0,
    bleedDarkens: dark ? 0 : 1,
    ringWidth: 4,
    ringBlur: 3,
    ringOffset: 8,
    ringOpacity: knob ? (dark ? 0.4 : 0.15) : 0.1,
    ringMask: 0,
    shadowOpacity: knob ? 0.0018 : 0.001,
    shadowRadius: 8,
    shadowOffset: 7,
    rimAmount: 0.5,
    rimHeight: 1,
    rimSpread: (2 * PI) / 3,
    rimOffset: -2 / pixelRatio,
    rimBias: rim(pixelRatio).rimBias,
    highlight: 1,
    highlightSpread: highlightSpread(side),
    fringe: knob ? 0 : side / 19,
    fringeAngle: -PI / 12,
    fringeBand: 14,
    // Everything but a slider's thumb shows a little of what is around it.
    warpAmount: kind === "thumb" ? 0 : 9,
    warpHeight: 36,
    labelAmount: -17.5,
    labelHeight: 11.2,
    contentAmount: knob ? 0 : -0.2 * side,
    contentHeight: knob ? 1 : 0.16 * side,
  };
}

export interface RecipeOptions {
  /** The shape's shorter side. */
  readonly side: number;
  readonly dark: boolean;
  readonly pixelRatio: number;
}

export function recipeFor(material: Material, options: RecipeOptions): RecipeVector {
  const key = `${material} ${options.side} ${options.dark} ${options.pixelRatio}`;
  let recipe = recipes.get(key);
  if (!recipe) {
    // Glass that changes size runs through many.
    if (recipes.size > 200) recipes.clear();
    recipes.set(key, (recipe = make(material, options)));
  }
  return recipe;
}
const recipes = new Map<string, RecipeVector>();

function make(material: Material, { side, dark, pixelRatio }: RecipeOptions): RecipeVector {
  switch (material) {
    case "regular":
      return pack(regular(side, dark, pixelRatio));
    case "clear":
      return pack(clear(side, pixelRatio));
    default:
      return pack(lifted(side, material, dark, pixelRatio));
  }
}

/** What each lens turns into as it goes down. Under a thumb, the page blurs until it is covered. */
export const lowered: Record<Lifted, RecipeVector> = {
  lens: pack(none),
  knob: pack({ ...none, blur: 6, warpAmount: 50, warpHeight: 36 }),
  thumb: pack({ ...none, blur: 6 }),
};

/** How far around the glass its shadow and hairline reach, in points. */
export function outset(recipe: RecipeVector): number {
  const shadow =
    recipe[at.shadowOpacity]! > 0.002
      ? recipe[at.shadowRadius]! * 1.7 + recipe[at.shadowOffset]!
      : 0;
  const ring =
    recipe[at.ringMask]! < 1 && recipe[at.ringOpacity]! > 0
      ? recipe[at.ringBlur]! * 2 + recipe[at.ringOffset]! + recipe[at.ringWidth]!
      : 0;
  return Math.ceil(max(shadow, ring, 2));
}

/** How far beyond the glass it samples the page, in points. */
export function reach(recipe: RecipeVector): number {
  const bleed = recipe[at.bleedOpacity]! > 0 ? recipe[at.bleed]! : 0;
  const outer = recipe[at.outerOpacity]! > 0 ? recipe[at.outerAmount]! : 0;
  const blurred = max(recipe[at.blur]!, recipe[at.fillBlur]!, recipe[at.bleedBlur]! / 2);
  return max(bleed, outer) + 2 * blurred + 2;
}

/**
 * How far from a change behind the glass it can be seen in it, in points: as far as light is bent, and
 * until its blur leaves less of it than a display can show. A small change is gone sooner than a large
 * one. From `inside`, most light is bent away from it: glass draws in what is beyond its edge. A lens
 * may show any part of what is behind it anywhere.
 */
export function spread(
  recipe: RecipeVector,
  { width, height }: { readonly width: number; readonly height: number },
  inside: boolean,
): number {
  if (recipe[at.warpAmount]! || recipe[at.labelAmount]! || recipe[at.contentAmount]!) return 1e6;
  const tail = (radius: number, opacity = 1): number => {
    if (radius <= 0) return 0;
    const share = (length: number) => min(1, length / (2.5 * radius));
    // From black to white, with the contrast that the glass itself adds, down to half a step.
    const steps = 700 * opacity * share(width) * share(height);
    return steps > 1 ? 1.1 * radius * Math.sqrt(2 * Math.log(steps)) : 0;
  };
  const outward = inside ? 0.4 : 1;
  const blur = tail(recipe[at.blur]!);
  return (
    max(
      Math.abs(recipe[at.innerAmount]!) + blur,
      recipe[at.outerOpacity]! > 0 ? outward * recipe[at.outerAmount]! + blur : 0,
      recipe[at.fillNormal]! > 0 ? tail(recipe[at.fillBlur]!) : 0,
      recipe[at.bleedOpacity]! > 0
        ? outward * recipe[at.bleed]! + tail(recipe[at.bleedBlur]! / 2, recipe[at.bleedOpacity]!)
        : 0,
    ) + 4
  );
}
