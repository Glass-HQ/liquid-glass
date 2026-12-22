# Working on Liquid Glass

The aim is that nobody can tell it from Apple's, on iOS. Nothing here is a matter of taste: when you
don't know how something should look or move, ask iOS.

1. Show it in the reference app next to ours ([tools/reference](tools/reference/README.md)): a still
   for a look, a film for motion, the layer tree for numbers.
2. Change the library until the difference is gone or has a cause you can name.
3. Write what you measured in `tools/reference/measured.md`.
4. Try it by hand in the lab (`bun run dev`), over several backdrops, in light and dark, regular and
   clear, with a mouse and on a phone.
5. Run every comparison again, then `bun run check`.

## Rules

- **Fix causes.** No special case for one app or one browser, no fallback that hides a failure.
- **iOS, not macOS**: its sizes, its motion, submenus in place. Where a mouse needs something else,
  its size is a CSS variable under `pointer: fine` in `styles.css`, and how much it gives is `mouseShare`.
- **Nothing in the way of the page.** Work is only done when something under glass changed; the page
  scrolls unless a finger rests on a control; a glass element takes no more room than its box.
- **Small.** The library has no dependencies. Delete what a change makes unnecessary.
- **Names and comments** say what a thing is in plain words. A number that came from iOS says so.

## Where things are

The folders of `packages/liquid-glass/src` are described in the [README](README.md#how-it-works). A
look is a recipe in `optics`, drawn by `render/glass.frag`. A control is a class in `controls` that
moves springs, and a thin React component around it.
