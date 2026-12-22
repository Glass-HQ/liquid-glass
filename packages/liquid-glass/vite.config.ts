import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";

/** Shaders and CSS ship as strings, which no bundler minifies: this takes out comments and indents. */
const strings = {
  name: "strings",
  enforce: "pre",
  transform(code: string, id: string) {
    if (!/\.(frag|vert|css)\?raw$/.test(id)) return;
    const source = JSON.parse(code.slice(code.indexOf('"'), code.lastIndexOf('"') + 1)) as string;
    const short = source.replace(/\/\/.*$|\/\*[^]*?\*\//gm, "").replace(/^\s+/gm, "");
    return `export default ${JSON.stringify(short)}`;
  },
} as const;

export default defineConfig({
  plugins: [
    strings,
    {
      name: "styles",
      // For pages rendered on a server, to look right before the script is there.
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "styles.css",
          source: readFileSync("src/scene/styles.css"),
        });
      },
    },
  ],
  // The worker and its shaders are inlined, so apps need no bundler setup to load them.
  worker: { format: "es", plugins: () => [strings] },
  build: {
    target: "es2023",
    lib: {
      entry: { index: "src/index.ts", react: "src/react/index.ts" },
      formats: ["es"],
    },
    rolldownOptions: {
      external: (id) => /^(react|react-dom)(\/|$)/.test(id),
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "engine-[hash].js",
        banner: (chunk) => (chunk.name === "react" ? '"use client";' : ""),
      },
    },
  },
});
