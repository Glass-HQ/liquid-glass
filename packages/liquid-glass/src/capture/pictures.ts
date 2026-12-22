/** Pictures: `<img>`, CSS images and inline SVG, as something a canvas may draw and read back. */

import { length, split } from "./css";
import type { Box } from "./css";

export type Picture = HTMLImageElement;

const loaded = new Map<string, Picture | null>();
const warned = new Set<string>();
let onLoad: () => void = () => {};

/** Called whenever a picture that was asked for has arrived. */
export function whenPicturesLoad(listener: () => void): void {
  onLoad = listener;
}

/** A picture by address, or null until it is there. */
export function picture(source: string): Picture | null {
  const known = loaded.get(source);
  if (known !== undefined) return known;
  // Drawings that change leave their old versions behind.
  if (loaded.size > 500) for (const old of [...loaded.keys()].slice(0, 100)) loaded.delete(old);
  loaded.set(source, null);
  const image = new Image();
  if (!source.startsWith("data:")) image.crossOrigin = "anonymous";
  image.src = source;
  image.decode().then(
    () => {
      if (!isReadable(image)) return warn(source, "it holds a <foreignObject>");
      loaded.set(source, image);
      onLoad();
    },
    () => warn(source, "its server doesn't allow it (CORS)"),
  );
  return null;
}

function warn(source: string, reason: string): void {
  if (warned.has(source)) return;
  warned.add(source);
  console.warn(
    `[liquid-glass] This image can't be shown under glass, because ${reason}: ` +
      source.slice(0, 200),
  );
}

const readable = new WeakMap<HTMLImageElement, { source: string; ok: boolean }>();

/**
 * Whether the browser lets a drawing of it be read back. Its address doesn't tell: that may lead
 * on to another site.
 */
function isReadable(image: HTMLImageElement): boolean {
  const source = image.currentSrc;
  const known = readable.get(image);
  if (known?.source === source) return known.ok;
  const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, 1, 1);
  let ok = true;
  try {
    context.getImageData(0, 0, 1, 1);
  } catch {
    ok = false;
  }
  readable.set(image, { source, ok });
  return ok;
}

/** An `<img>` as a picture. One from another origin is asked for again, with CORS. */
export function pictureOf(image: HTMLImageElement): Picture | null {
  if (!image.complete || image.naturalWidth === 0) return null;
  return isReadable(image) ? image : picture(image.currentSrc);
}

/** Where `object-fit` and `object-position` put a picture in a box. */
export function fitted(style: CSSStyleDeclaration, box: Box, width: number, height: number): Box {
  const contain = Math.min(box.width / width, box.height / height);
  const cover = Math.max(box.width / width, box.height / height);
  const scale = {
    contain,
    cover,
    none: 1,
    "scale-down": Math.min(1, contain),
  }[style.objectFit];
  if (scale === undefined) return box;
  const [x = "50%", y = "50%"] = split(style.objectPosition, " ");
  const size = { width: width * scale, height: height * scale };
  return {
    x: box.x + length(x, box.width - size.width),
    y: box.y + length(y, box.height - size.height),
    ...size,
  };
}

// What an SVG drawn as an image can't see of the page it came from.
const paint =
  "fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset opacity color stop-color stop-opacity clip-rule visibility font-family font-size font-weight text-anchor".split(
    " ",
  );
const drawings = new WeakMap<SVGSVGElement, { look: string; source: string }>();

export function forgetDrawing(node: Node): void {
  const svg = node instanceof Element ? node : node.parentElement;
  for (let at = svg?.closest("svg"); at; at = at.parentElement?.closest("svg")) drawings.delete(at);
}

/** An inline SVG as a picture, with the page's styles written into it. */
export function drawing(svg: SVGSVGElement, style: CSSStyleDeclaration): Picture | null {
  const width = svg.clientWidth || svg.getBoundingClientRect().width;
  const height = svg.clientHeight || svg.getBoundingClientRect().height;
  const look = [width, height, style.color, style.fill, style.stroke, style.strokeWidth].join();
  let known = drawings.get(svg);
  if (known?.look !== look) {
    known = { look, source: serialize(svg, width, height) };
    drawings.set(svg, known);
  }
  return picture(known.source);
}

function serialize(svg: SVGSVGElement, width: number, height: number): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll<SVGElement>("*")];
  for (const [index, element] of [copy, ...copy.querySelectorAll<SVGElement>("*")].entries()) {
    const original = from[index]!;
    const style = getComputedStyle(original);
    if (index === 0) element.removeAttribute("style");
    for (const name of paint) element.style.setProperty(name, style.getPropertyValue(name));
    if (style.display === "none") element.style.display = "none";
    if (index > 0 && !original.hasAttribute("transform") && style.transform !== "none") {
      element.style.transform = style.transform;
      element.style.transformOrigin = style.transformOrigin;
      element.style.transformBox = style.transformBox;
    }
  }
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.style.opacity = "1";
  // Symbols, gradients and masks may live elsewhere on the page.
  const wanted = new Set(
    [...copy.outerHTML.matchAll(/(?:url\(["'&quot;]*|href=")#([\w-]+)/g)].map((match) => match[1]!),
  );
  for (const id of wanted) {
    const found = document.getElementById(id);
    if (found && !svg.contains(found) && !found.contains(svg)) copy.prepend(found.cloneNode(true));
  }
  const markup = new XMLSerializer().serializeToString(copy);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}
