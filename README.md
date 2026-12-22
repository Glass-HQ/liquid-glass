# Liquid Glass

Apple's Liquid Glass for the web: it bends, blurs and lights the real page behind it, with the
optics and the motion of iOS 27, in every browser.

```sh
npm install @glass-hq/liquid-glass
```

```tsx
import { GlassButton, GlassSurface } from "@glass-hq/liquid-glass/react";

<GlassSurface className="card" radius={32}>
  <GlassButton onClick={save}>Save</GlassButton>
</GlassSurface>;
```

The package's [README](packages/liquid-glass/README.md) covers every component and option, and
[glassapp.dev/liquid-glass](https://glassapp.dev/liquid-glass) shows them live.

## Repository

- `packages/liquid-glass`: the library.
- `apps/lab`: any component over any backdrop.
- `tools/reference`: Apple's own controls, and how ours compare. [AGENTS.md](AGENTS.md) says how to work
  with it.

```sh
bun install
bun run dev      # the lab, against the library's source
bun run build    # the library and the lab
bun run check    # format, lint and types
```

## How it works

| Folder in `src` | What it does                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `capture`       | Reads the page in the order it paints and draws what lies under glass into tiles. A tile is only drawn again when its content changes. |
| `render`        | The worker: puts the tiles behind each surface together, blurs them, and draws the glass in one shader.                                |
| `optics`        | Apple's recipes: how much each size of glass bends, blurs, tints and shines, in light and dark.                                        |
| `scene`         | The engine that ties them together, the surfaces, and the CSS.                                                                         |
| `motion`        | Springs, and how glass gives under a finger.                                                                                           |
| `controls`      | What each control does, without a framework.                                                                                           |
| `react`         | The components.                                                                                                                        |

## Releases

Set the version in `packages/liquid-glass/package.json`, add its section to
[CHANGELOG.md](CHANGELOG.md), commit, and push the tag `liquid-glass@<version>`. A prerelease
(`0.2.0-beta.0`) is published under `next` with the notes of the version it leads to.

## Thanks

[UiUi](https://github.com/ktiays/UiUi) by ktiays, a rebuild of UIKit in C++, showed where to look for
how Apple's controls move.

## License

[MIT](LICENSE)
