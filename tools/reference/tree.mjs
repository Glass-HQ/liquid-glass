// Prints a layer tree that `ios.mjs shot` wrote: node tree.mjs <name> [text the branch must contain]
import { readFileSync } from "node:fs";

const [name, wanted = ""] = process.argv.slice(2);
const root = JSON.parse(readFileSync(`${import.meta.dirname}/out/ios/${name}.json`, "utf8"));
const noise = /^(name|type|enabled|accessibility|cachesInputImage)$/;
const short = (value) =>
  typeof value === "number"
    ? String(Math.round(value * 1000) / 1000)
    : Array.isArray(value)
      ? `[${value.map(short)}]`
      : typeof value === "object" && value
        ? `{${Object.entries(value)
            .filter(([k, v]) => !noise.test(k) && v !== null && v !== 0 && v !== "<null>")
            .map(([k, v]) => `${k}=${short(v)}`)
            .join(" ")}}`
        : String(value).replace(/\s+/g, " ").slice(0, 200);

const has = (layer) => JSON.stringify(layer).includes(wanted);
function print(layer, depth) {
  if (!has(layer)) return;
  const { class: kind, view, frame, layers = [], mask, filters = [], ...rest } = layer;
  delete rest.bounds;
  console.log(`${"  ".repeat(depth)}${kind}${view ? ` <${view}>` : ""} ${frame} ${short(rest)}`);
  for (const filter of filters)
    console.log(`${"  ".repeat(depth + 1)}~ ${filter.type} ${short(filter)}`);
  if (mask) {
    console.log(`${"  ".repeat(depth + 1)}mask:`);
    print(mask, depth + 2);
  }
  for (const below of layers) print(below, depth + 1);
}
print(root, 0);
