import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const library = (path: string) => here(`../../packages/liquid-glass/src/${path}`);

export default defineConfig({
  root: here("web"),
  // Apple's backdrops, as the reference app drew them.
  publicDir: here("out/ios"),
  cacheDir: here("node_modules/.vite"),
  plugins: [react()],
  worker: { format: "es" },
  server: { port: 5320, strictPort: true, hmr: false },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: /^@glass-hq\/liquid-glass\/react$/, replacement: library("react/index.ts") },
      { find: /^@glass-hq\/liquid-glass$/, replacement: library("index.ts") },
    ],
  },
});
