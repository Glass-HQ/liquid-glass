/** Glass over a dense page, set by hand, to see how the page is read. See the lab's README. */

import { theEngine } from "../../../packages/liquid-glass/src/scene/engine";
import { lowered } from "../../../packages/liquid-glass/src/optics/recipe";

const mode = new URLSearchParams(location.search).get("mode") ?? "glass";
const engine = theEngine();

const add = (css: string, options = {}) => {
  const element = document.createElement("div");
  element.style.cssText = css;
  document.body.append(element);
  return engine.add(element, options);
};

if (mode === "identity") {
  const sheet = add("position:fixed;inset:0;pointer-events:none;z-index:99");
  sheet.look = ({ width, height }) => ({
    box: { x: 0, y: 0, width, height },
    recipe: lowered.lens,
    shapes: Float32Array.from([width / 2, height / 2, width / 2, height / 2, 0, 0, 0, 0]),
  });
} else if (mode === "glass") {
  add("position:fixed;left:16px;right:16px;bottom:20px;height:64px", { radius: "capsule" });
  add("position:fixed;left:16px;top:60px;width:240px;height:260px", { radius: 28 });
  add("position:fixed;right:16px;top:60px;width:120px;height:48px", {
    radius: "capsule",
    material: "clear",
  });
}
