import type { FromWorker, ToWorker } from "../protocol";
import { Renderer } from "./renderer";

const send = (message: FromWorker) => self.postMessage(message);

function start(): Renderer {
  const renderer: Renderer = new Renderer(() => {
    // Phones reset the GPU while a page is in the background. Its pictures are gone.
    current = start();
    current.adopt(renderer);
    send({ type: "lost" });
  });
  return renderer;
}

let current: Renderer;
try {
  current = start();
  self.addEventListener("message", ({ data }: MessageEvent<ToWorker>) => {
    switch (data.type) {
      case "surface":
        return current.addSurface(data.id, data.canvas);
      case "remove":
        return current.removeSurface(data.id);
      case "image":
        return current.setImage(data.id, data.image, data.drawn);
      case "drop":
        return current.dropImages(data.ids);
      default:
        return send({
          type: "drawn",
          ...current.draw(data.pixelRatio, data.spaces, data.layers, data.surfaces),
        });
    }
  });
} catch (error) {
  send({ type: "failed", reason: error instanceof Error ? error.message : String(error) });
}
