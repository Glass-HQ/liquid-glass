// Apple's side: builds the reference app, plays touches on real controls, and takes pictures.
//
//   node ios.mjs build
//   node ios.mjs shot  <name> [KEY=value…]             a still, and its layer tree
//   node ios.mjs film  <name> [KEY=value…]             a movie of the touches
//   node ios.mjs web   <name> URL=… [SETUP=js] [RESULT=js]   the touches on a page of ours: prints what
//                                                      RESULT returns, and takes a still
//
// The keys are the app's (ios/Reference.swift): SCENE, BG, STYLE, MATERIAL, GLASS, TINT, SEARCH, TOUCH.
// Pictures land in out/ios. compare.mjs calls this for you.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const device = "LG-Reference";
const app = "dev.liquid-glass.reference";
const here = import.meta.dirname;
const out = `${here}/out/ios`;
const run = (command, ...args) =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const simctl = (...args) => run("xcrun", "simctl", ...args);

function boot() {
  if (!simctl("list", "devices").includes(device)) simctl("create", device, "iPhone 18 Pro");
  if (!simctl("list", "devices", "booted").includes(device)) simctl("boot", device);
  simctl("bootstatus", device);
}

function build() {
  boot();
  const bundle = `${here}/out/Reference.app`;
  rmSync(bundle, { recursive: true, force: true });
  mkdirSync(bundle, { recursive: true });
  copyFileSync(`${here}/ios/Info.plist`, `${bundle}/Info.plist`);
  for (const photo of ["day", "night"])
    run(
      "sips",
      "-s",
      "format",
      "png",
      `${here}/../../apps/lab/public/${photo}.webp`,
      "--out",
      `${bundle}/${photo}.png`,
    );
  const sources = readdirSync(`${here}/ios`).filter((name) => name.endsWith(".swift"));
  run(
    "xcrun",
    "-sdk",
    "iphonesimulator",
    "swiftc",
    "-swift-version",
    "5",
    "-target",
    "arm64-apple-ios26.0-simulator",
    "-O",
    ...sources.map((name) => `${here}/ios/${name}`),
    "-o",
    `${bundle}/Reference`,
  );
  run("codesign", "-s", "-", "-f", bundle);
  simctl("install", device, bundle);
}

/** Starts the app with these keys, and waits until it says it has reached `mark`. */
async function open(keys) {
  const documents = `${simctl("get_app_container", device, app, "data")}/Documents`;
  for (const mark of ["ready", "done"]) rmSync(`${documents}/${mark}`, { force: true });
  const env = { ...process.env };
  for (const key of keys)
    env[`SIMCTL_CHILD_${key.slice(0, key.indexOf("="))}`] = key.slice(key.indexOf("=") + 1);
  execFileSync("xcrun", ["simctl", "launch", "--terminate-running-process", device, app], { env });
  const reached = async (mark) => {
    for (let i = 0; i < 750; i++) {
      if (existsSync(`${documents}/${mark}`)) return;
      await sleep(20);
    }
    throw new Error(`The reference app never got to "${mark}". Look at its crash log.`);
  };
  return { documents, reached };
}

mkdirSync(out, { recursive: true });

/** A still, taken when the touches have been played (and a finger that isn't lifted is still down). */
export async function shot(name, keys) {
  boot();
  const { documents, reached } = await open(keys);
  await reached("done");
  run("xcrun", "simctl", "io", device, "screenshot", `${out}/${name}.png`);
  const touched = keys.some((key) => key.startsWith("TOUCH="));
  copyFileSync(`${documents}/${touched ? "touched" : "layers"}.json`, `${out}/${name}.json`);
  return `${out}/${name}.png`;
}

/** Plays touches on a web page, and gives what it says after them. */
export async function web(name, keys) {
  boot();
  const { documents, reached } = await open(["SCENE=web", ...keys]);
  await reached("done");
  run("xcrun", "simctl", "io", device, "screenshot", `${out}/${name}.png`);
  return readFileSync(`${documents}/result`, "utf8");
}

export async function film(name, keys) {
  boot();
  const { reached } = await open(keys);
  const movie = `${out}/${name}.mov`;
  await reached("ready");
  const recorder = spawn(
    "xcrun",
    ["simctl", "io", device, "recordVideo", "--codec", "h264", "--force", movie],
    { stdio: "ignore" },
  );
  await reached("done");
  recorder.kill("SIGINT");
  await new Promise((resolve) => recorder.on("exit", resolve));
  return movie;
}

if (process.argv[1] === import.meta.filename) {
  const [verb, name, ...keys] = process.argv.slice(2);
  if (verb === "build") build();
  else if (verb === "shot") console.log(await shot(name, keys));
  else if (verb === "film") console.log(await film(name, keys));
  else if (verb === "web") console.log(await web(name, keys));
  else throw new Error("build, shot, film or web?");
}
