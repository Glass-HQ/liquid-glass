// Our side: serves web/ and plays the same touches in a headless Chrome.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer } from "vite";

const here = import.meta.dirname;
const out = `${here}/out/web`;
const binary = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(out, { recursive: true });

export async function start() {
  const server = await createServer({ configFile: `${here}/vite.config.ts`, logLevel: "error" });
  await server.listen();
  const profile = mkdtempSync(`${tmpdir()}/lg-reference-`);
  const browser = spawn(
    binary,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--enable-gpu",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const socketUrl = await new Promise((resolve) => {
    let said = "";
    browser.stderr.on("data", (chunk) => {
      said += chunk;
      const url = /ws:\/\/\S+/.exec(said)?.[0];
      if (url) resolve(url);
    });
  });
  const socket = new WebSocket(socketUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  let count = 0;
  const waiting = new Map();
  const listeners = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data);
    if (id) {
      const { resolve, reject } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    } else listeners.get(`${sessionId} ${method}`)?.(params);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      waiting.set(++count, { resolve, reject });
      socket.send(JSON.stringify({ id: count, method, params, sessionId }));
    });

  /** Opens the page with these keys, at iPhone 18 Pro's size. */
  async function open(keys) {
    // In a window of its own, and never in the background: Chrome draws no frames for those.
    const { targetId } = await send("Target.createTarget", { url: "about:blank", newWindow: true });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const page = {
      call,
      on: (method, listener) => listeners.set(`${sessionId} ${method}`, listener),
      async eval(expression) {
        const { result, exceptionDetails } = await call("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails)
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
      close: () => send("Target.closeTarget", { targetId }),
    };
    if (keys === undefined) return page;
    await call("Page.enable");
    await call("Runtime.enable");
    const errors = [];
    page.on("Runtime.exceptionThrown", ({ exceptionDetails: it }) =>
      errors.push(it.exception?.description ?? it.text),
    );
    await call("Emulation.setFocusEmulationEnabled", { enabled: true });
    await call("Emulation.setDeviceMetricsOverride", {
      width: 402,
      height: 874,
      deviceScaleFactor: 3,
      mobile: false,
    });
    await call("Emulation.setTouchEmulationEnabled", { enabled: true });
    const query = new URLSearchParams(
      keys.map((key) => [key.slice(0, key.indexOf("=")), key.slice(key.indexOf("=") + 1)]),
    );
    await call("Page.navigate", { url: `http://localhost:5320/?${query}` });
    for (let i = 0; (await page.eval("document.title")) !== "ready"; i++) {
      if (i > 200) throw new Error(`Our page never got ready. ${errors.join("\n")}`);
      await sleep(50);
    }
    await sleep(400);
    return page;
  }

  async function touch(page, keys) {
    const script = keys.find((key) => key.startsWith("TOUCH="))?.slice(6);
    let at = { x: 0, y: 0 };
    const send = (type) =>
      page.call("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [at] });
    for (const step of script?.split(";") ?? []) {
      const [verb, ...rest] = step.trim().split(" ");
      const [x, y, ms = 0] = rest.map(Number);
      if (verb === "down") {
        at = { x, y };
        await send("touchStart");
      } else if (verb === "up") await send("touchEnd");
      else if (verb === "wait") await sleep(x);
      else if (verb === "move") {
        const from = at;
        const began = performance.now();
        for (let t = 0; t < 1;) {
          t = ms ? Math.min(1, (performance.now() - began) / ms) : 1;
          at = { x: from.x + (x - from.x) * t, y: from.y + (y - from.y) * t };
          await send("touchMove");
          await sleep(6);
        }
      } else throw new Error(`Unknown touch step: ${verb}`);
    }
  }

  return {
    open,
    async shot(name, keys) {
      const page = await open(keys);
      await touch(page, keys);
      const { data } = await page.call("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
      await page.close();
      return `${out}/${name}.png`;
    },
    /** Frames of the touches, with the seconds each was shown at. */
    async film(keys) {
      const page = await open(keys);
      const frames = [];
      page.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
        frames.push({ data, at: metadata.timestamp });
        void page.call("Page.screencastFrameAck", { sessionId });
      });
      await page.call("Page.startScreencast", { format: "png", everyNthFrame: 1 });
      await sleep(150);
      await touch(page, keys);
      await page.call("Page.stopScreencast");
      await page.close();
      return frames;
    },
    async stop() {
      const gone = new Promise((resolve) => browser.on("exit", resolve));
      browser.kill();
      await gone;
      await server.close();
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
