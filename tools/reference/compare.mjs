// Holds our glass against Apple's.
//
//   node compare.mjs [scene…]          stills: how far each part is off, and out/<scene>.png with
//                                      Apple's, ours and the difference times six
//   node compare.mjs film <film…>      motion: out/film-<film>.png, Apple's frames over ours
//                                      (both movies stay in out/ios and out/web)
//   --apple                            takes Apple's side again; it is kept otherwise
//
// Differences are in 255ths: `mean` over the part, and `p99`, the value 99% of it stays under.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as ios from "./ios.mjs";
import { films, scenes } from "./scenes.mjs";
import { start } from "./web.mjs";

const here = import.meta.dirname;
const flags = new Set(process.argv.slice(2).filter((it) => it.startsWith("--")));
const wanted = process.argv.slice(2).filter((it) => !it.startsWith("--"));
const kept = (path) => !flags.has("--apple") && existsSync(path);
const backdropOf = (keys) => keys.find((key) => key.startsWith("BG="))?.slice(3) ?? "day";
const url = (path) => `data:image/png;base64,${readFileSync(path).toString("base64")}`;

/** The backdrop as Apple draws it, so that only the glass can differ. */
async function backdrop(keys) {
  const name = `backdrop-${backdropOf(keys)}`;
  if (!existsSync(`${here}/out/ios/${name}.png`))
    await ios.shot(name, ["SCENE=glass", `BG=${backdropOf(keys)}`, "GLASS=-300,-300,10,10,5"]);
}

/** Runs in the browser: compares two pictures and draws them side by side. */
async function measure(apple, ours, parts) {
  const load = async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = new OffscreenCanvas(1206, 2622);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, 1206, 2622);
    return context;
  };
  const [a, b] = [await load(apple), await load(ours)];
  const margin = 14;
  const rows = {};
  const boxes = Object.entries(parts).map(([name, [x, y, w, h]]) => {
    const box = [x - margin, y - margin, w + 2 * margin, h + 2 * margin].map((it) => it * 3);
    const [p, q] = [a.getImageData(...box).data, b.getImageData(...box).data];
    const off = [];
    for (let i = 0; i < p.length; i++) if (i % 4 !== 3) off.push(Math.abs(p[i] - q[i]));
    const mean = off.reduce((sum, it) => sum + it, 0) / off.length;
    rows[name] = {
      mean: Number(mean.toFixed(2)),
      p99: off.sort((m, n) => m - n)[Math.floor(off.length * 0.99)],
    };
    return box;
  });
  const width = Math.max(...boxes.map((box) => box[2]));
  const height = boxes.reduce((sum, box) => sum + box[3] + 12, 0);
  const canvas = document.createElement("canvas");
  canvas.width = width * 3 + 24;
  canvas.height = height;
  const context = canvas.getContext("2d");
  let top = 0;
  for (const [x, y, w, h] of boxes) {
    context.drawImage(a.canvas, x, y, w, h, 0, top, w, h);
    context.drawImage(b.canvas, x, y, w, h, width + 12, top, w, h);
    const [p, q] = [a.getImageData(x, y, w, h), b.getImageData(x, y, w, h)];
    for (let i = 0; i < p.data.length; i++)
      if (i % 4 !== 3) p.data[i] = Math.abs(p.data[i] - q.data[i]) * 6;
    context.putImageData(p, 2 * width + 24, top);
    top += h + 12;
  }
  return { rows, picture: canvas.toDataURL("image/png") };
}

async function compare(name) {
  const scene = scenes[name];
  if (!scene)
    throw new Error(`No scene called ${name}. There are: ${Object.keys(scenes).join(", ")}`);
  const theirs = `${here}/out/ios/${name}.png`;
  const mine = await web.shot(name, scene.keys);
  const page = await web.open();
  const { rows, picture } = await page.eval(
    `(${measure})(${JSON.stringify(url(theirs))}, ${JSON.stringify(url(mine))}, ${JSON.stringify(scene.parts)})`,
  );
  await page.close();
  writeFileSync(`${here}/out/${name}.png`, Buffer.from(picture.split(",")[1], "base64"));
  for (const [part, { mean, p99 }] of Object.entries(rows))
    console.log(
      `${name.padEnd(18)} ${part.padEnd(8)} mean ${mean.toFixed(2).padStart(6)}   p99 ${String(p99).padStart(4)}`,
    );
}

async function film(name) {
  const scene = films[name];
  if (!scene)
    throw new Error(`No film called ${name}. There are: ${Object.keys(films).join(", ")}`);
  const {
    keys,
    part: [x, y, width, height],
    step,
  } = scene;
  const movie = `${here}/out/ios/film-${name}.mov`;
  if (!kept(movie)) await ios.film(`film-${name}`, keys);
  const folder = mkdtempSync(`${tmpdir()}/lg-film-`);
  const frames = await web.film(keys);
  const list = frames.map(({ data, at }, index) => {
    writeFileSync(`${folder}/${index}.png`, Buffer.from(data, "base64"));
    const next = frames[index + 1]?.at ?? at + 0.1;
    return `file '${folder}/${index}.png'\nduration ${Math.max(0.001, next - at)}`;
  });
  writeFileSync(`${folder}/list.txt`, `ffconcat version 1.0\n${list.join("\n")}\n`);
  const zoom = Math.min(3, 190 / width);
  const columns = Math.floor(1900 / (width * zoom + 4));
  const crop = `scale=1206:2622,crop=${width * 3}:${height * 3}:${x * 3}:${y * 3},scale=${Math.round(width * zoom)}:-2`;
  const tile = `fps=1000/${step},${crop},tile=${columns}x${Math.ceil(40 / columns)}:padding=4:color=magenta`;
  const ffmpeg = (...args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
  ffmpeg("-i", movie, "-vf", tile, "-frames:v", "1", `${folder}/apple.png`);
  const mine = `${here}/out/web/film-${name}.mov`;
  ffmpeg(
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    `${folder}/list.txt`,
    "-r",
    "60",
    "-c:v",
    "libx264",
    "-qp",
    "4",
    "-pix_fmt",
    "yuv444p",
    mine,
  );
  ffmpeg("-i", mine, "-vf", tile, "-frames:v", "1", `${folder}/ours.png`);
  ffmpeg(
    "-i",
    `${folder}/apple.png`,
    "-i",
    `${folder}/ours.png`,
    "-filter_complex",
    "[0]pad=iw:ih+24:color=magenta[a];[a][1]vstack",
    `${here}/out/film-${name}.png`,
  );
  rmSync(folder, { recursive: true, force: true });
  console.log(`out/film-${name}.png  (Apple's over ours, ${step} ms a frame)`);
}

const filming = wanted[0] === "film";
const names = filming ? wanted.slice(1) : wanted.length > 0 ? wanted : Object.keys(scenes);
mkdirSync(`${here}/out`, { recursive: true });
// The simulator shows one app at a time, so Apple's side goes first, one by one.
for (const name of names) await backdrop((filming ? films : scenes)[name].keys);
if (!filming)
  for (const name of names)
    if (!kept(`${here}/out/ios/${name}.png`)) await ios.shot(name, scenes[name].keys);
const web = await start();
try {
  if (filming) for (const name of names) await film(name);
  else {
    // Four at a time: more pages than that starve each other.
    const left = names.values();
    const work = async () => {
      for (const name of left) await compare(name);
    };
    await Promise.all([work(), work(), work(), work()]);
  }
} finally {
  await web.stop();
}
