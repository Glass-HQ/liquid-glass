# @glass-hq/liquid-glass

Apple's Liquid Glass for the web. It bends, blurs and lights the real page behind it, with the
optics and the motion of iOS 27, and looks the same in Chrome, Safari, Firefox, Electron and on
Android.

- **The page itself is behind the glass**: text, images, videos, canvases, other glass. Nothing to
  wrap and nothing to register.
- **Every control of iOS**: buttons that lean when pulled, menus that grow out of their button,
  switches, sliders, segmented controls and a tab bar whose selection lifts into a lens.
- **Real elements on top.** What people read, click and hear stays HTML; the glass is a picture
  behind it, drawn in the same frame.
- **No dependencies**, and about 36 KB for the first piece of glass or 53 KB for everything
  (gzip, with its CSS).

[See it live](https://glassapp.dev/liquid-glass)

## Install

```sh
npm install @glass-hq/liquid-glass
```

React 19 is optional; the components need it, `glass()` doesn't. There is nothing to configure.

## React

```tsx
import { GlassButton, GlassSurface } from "@glass-hq/liquid-glass/react";

export function App() {
  return (
    <>
      <main>Your page</main>
      <GlassSurface className="card" radius={32}>
        <GlassButton onClick={save}>Save</GlassButton>
      </GlassSurface>
    </>
  );
}
```

Components pass on every prop of the element they are (`className`, `style`, `ref`, handlers), and
those that take `render` can be another element: `<GlassButton render={<a href="/new" />}>`.

## Any other framework, or none

```ts
import { glass } from "@glass-hq/liquid-glass";

const card = glass(document.querySelector(".card")!, { radius: 32, interactive: true });
card.update({ radius: 32, tint: "#0088ff" });
card.remove();
```

## Glass

`GlassSurface`, `GlassButton`, `GlassToolbar`, `GlassTabBar`, `GlassGroup`, the menus and `glass()`
share these options:

| Option       | Values                                                 | Default                                          |
| ------------ | ------------------------------------------------------ | ------------------------------------------------ |
| `material`   | `"regular"`, `"clear"`                                 | `"regular"`: frosted. Clear bends without frost. |
| `appearance` | `"auto"`, `"light"`, `"dark"`                          | `"auto"`: the page's own `color-scheme`          |
| `tint`       | a CSS colour                                           | none. Its alpha is the strength.                 |
| `radius`     | pixels, `"capsule"`, or four numbers from the top left | the element's `border-radius`                    |

With `appearance="auto"` and no tint, glass up to 88 px on its shorter side turns dark or light with
what is behind it, as on iOS, and its label turns with it. `useGlassTone()` tells which it is.

`interactive` on a `GlassSurface` makes it grow when pressed and lean when pulled, as buttons do.

`GlassProvider` sets the `material` and `appearance` for all glass in it. Its `backdrop` is the
colour behind a page that paints none, as in an Electron window that shows the desktop (`setGlassBackdrop()`
without React). Glass works without a provider.

## Components

### Buttons and bars

```tsx
<GlassToolbar aria-label="Playback">
  <GlassToolbarButton aria-label="Play"><PlayIcon /></GlassToolbarButton>
  <GlassToolbarButton aria-label="Next"><NextIcon /></GlassToolbarButton>
  <GlassToolbarSpacer /> {/* splits the glass; a GlassToolbarSeparator draws a line */}
  <GlassToolbarButton aria-label="Search"><SearchIcon /></GlassToolbarButton>
</GlassToolbar>

<GlassTabBar value={tab} onValueChange={setTab} aria-label="Tabs">
  <GlassTab value="home" icon={<HomeIcon />} label="Home" />
  <GlassTab value="you" icon={<UserIcon />} label="You" />
</GlassTabBar>
```

`GlassGroup` draws the glass in it as one piece, so that buttons and bars melt together when they
come closer than `spacing` (8 px). A tab bar with a search button beside it is a group with a
`spacing` of 6, and 8 px between them, or 6 px at the sizes for a mouse. Keep its pieces within the group's box, or no more than 16 px outside.

### Controls

```tsx
<GlassSwitch checked={on} onCheckedChange={setOn} aria-label="Wi-Fi" />

<GlassSlider value={volume} onValueChange={setVolume} aria-label="Volume" />

<GlassSegmented value={period} onValueChange={setPeriod} aria-label="Period">
  <GlassSegmentedItem value="day">Day</GlassSegmentedItem>
  <GlassSegmentedItem value="week">Week</GlassSegmentedItem>
</GlassSegmented>
```

All of them also work uncontrolled with `defaultValue` or `defaultChecked`. A switch and a slider
with a `name` are part of a form.

- `GlassSlider`: `min`, `max`, `step` (0 for any value; the thumb holds on to each step), `ticks`,
  `tint`, `jumps={false}` to only move from the thumb, and `onValueCommitted` for when it is let go.
- `GlassPad`: a slider in two directions, such as a colour wheel. You draw what it lies on and keep
  its `value`, `{ x, y }` from 0 to 1; `--lg-pad-fill` is the colour inside its handle.
- `GlassSegmented`: `kind="tabs"` when it switches panels, and `glass` for one that floats over
  content.
- `GlassSegmented` and `GlassTabBar`: `onReselect` for choosing what is chosen already, usually to
  scroll back up.

### Menus

```tsx
<GlassMenu>
  <GlassMenuTrigger aria-label="More">
    <MoreIcon />
  </GlassMenuTrigger>
  <GlassMenuPopup>
    <GlassMenuItem icon={<ShareIcon />} onSelect={share}>
      Share
    </GlassMenuItem>
    <GlassMenuItem checked={pinned} onSelect={togglePin}>
      Pinned
    </GlassMenuItem>
    <GlassMenuSubmenu>
      <GlassMenuSubmenuTrigger>Add to</GlassMenuSubmenuTrigger>
      <GlassMenuSubmenuPopup>
        <GlassMenuItem onSelect={addToLibrary}>Library</GlassMenuItem>
      </GlassMenuSubmenuPopup>
    </GlassMenuSubmenu>
    <GlassMenuSeparator />
    <GlassMenuItem destructive onSelect={remove}>
      Delete
    </GlassMenuItem>
  </GlassMenuPopup>
</GlassMenu>
```

A menu opens on press, so one gesture can open it, slide to a row and choose it. It covers the
whole page and stays inside the window. Submenus open in place, over the menu they are in. From a
toolbar's button, the whole piece of glass that the button is on turns into the menu, as on iOS.
Arrow keys, Home, End, Escape and typing a row's first letters work too.

For a right-click or a long press, put a `GlassContextMenuTrigger` around the area and use
`GlassContextMenu` in place of `GlassMenu`. Its `ignore` is a selector for what keeps the browser's
own menu.

`GlassMenuItem` also takes `detail` (a smaller second line), `current`, `disabled` and
`closeOnSelect={false}`. An open menu's trigger has `data-popup-open`.

As on iOS, no menu is clear: one opened from clear glass is dark, frosted glass, so it can be read over
anything.

### Under bars

```tsx
<GlassProgressiveBlur top={96}>
  <div className="scroller">…</div>
</GlassProgressiveBlur>
```

What scrolls blurs more and more towards the edges given (`top`, `right`, `bottom`, `left`), up to
`max` (64 px). For a page that scrolls as a whole, render `<GlassProgressiveBlur page top={96} />`
without children.

Where what scrolls lies on a see-through surface, give that surface its background outside of
`GlassProgressiveBlur`, not on it or on the scroller: the blur would show the colour twice.

`GlassHighlight` is the pill that slides under the row pointed at, for lists of your own: give it
the row as `target`.

## Styling

Sizes and colours are CSS variables, set on the control or anywhere above it. The rest of a
component's look is in the cascade layer `liquid-glass`, so any CSS of yours outside a layer wins.

On a phone or tablet the sizes are iOS's. Where the main pointer is a mouse or trackpad, everything is
smaller. They have their value everywhere, so what stands beside a control can use it: a button is as
tall as a tab bar with `--lg-button-height: var(--lg-tab-bar-height)`. Only a segmented control's
depends on the control, which is taller on glass. To keep iOS's sizes with a mouse too:

```html
<html data-lg-sizes="touch">
```

Text and icons of your own keep their size; change them with `@media (pointer: fine)`. A round button
is one with `padding: 0` and `aspect-ratio: 1`.

| Variable                                                         | What it sets                                                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `--lg-button-height`, `--lg-button-padding`                      | A button's height and side padding                                                        |
| `--lg-toolbar-item-size`, `--lg-toolbar-item-padding`            | A toolbar's buttons                                                                       |
| `--lg-toolbar-gap`, `--lg-toolbar-padding`, `--lg-toolbar-space` | The room between and around them, and a spacer's                                          |
| `--lg-tab-bar-height`, `--lg-tab-icon-size`, `--lg-tab-tint`     | A tab bar's height, its icons, and the chosen tab's colour                                |
| `--lg-segmented-height`                                          | A segmented control's height                                                              |
| `--lg-switch-height`, `--lg-switch-on`                           | A switch's height, and its colour when on                                                 |
| `--lg-slider-height`, `--lg-slider-fill`, `--lg-slider-track`    | A slider's height and its two colours                                                     |
| `--lg-menu-font`                                                 | A menu's text size, which the rest of the menu follows: 17px, or 13px with a mouse        |
| `--lg-menu-row`, `--lg-menu-padding`, `--lg-menu-width`          | A menu's rows, the room around them, and its width. Its corners follow from the first two |
| `--lg-highlight`, `--lg-row-radius`                              | The highlight pill                                                                        |
| `--lg-focus-ring`                                                | The outline around what the keyboard is on                                                |

The library adds its CSS itself when the first glass mounts. If you render on a server, import
`@glass-hq/liquid-glass/styles.css` as well, so controls have their size before that.

## Good to know

- `overflow` other than `visible` on a glass element cuts off its shadow and rim. Clip a child
  instead. The console names elements that do this.
- Images from another website need CORS headers to show through glass. The console names those that
  don't have them.
- `data-lg-ignore` on an element keeps it out of what glass shows.
- What is inside an `iframe` can't be seen through glass. What a CSS mask hides still can.
- An animation that never ends costs more than the glass does. On a MacBook Pro with an M4 Pro, one 20px
  spinner turning smoothly under a sidebar took 13 W, and 2.3 W in twelve steps with
  `animation-timing-function: steps(12)`. Glass only follows the steps.
- A canvas under glass is looked at on every frame, because it doesn't tell when it's drawn on. Mark it with
  `data-lg-still` and call `canvasDrawn(canvas)` after drawing, and glass only does something then.
- `followGlass(element)` is for an element you move yourself, frame by frame. Glass over it, or in it, then
  follows without drawing the page again. Call what it returns when you're done.
- `refreshGlass()` draws the glass again after a change it can't notice. `glassDrawn()` resolves
  once all glass shows the page as it is now, for example before a window is shown.
- `animateGlass(step)` runs `step` just before each frame of glass until it returns false, for glass
  you move or resize with your own springs. Inside a `GlassGroup` of a fixed size, a piece can
  change size without the glass falling behind what is on it.
- With a mouse, glass gives half as much as under a finger: it grows less when pressed, and leans
  less when pulled.
- A finger that rests on a control has it; a quick swipe over one scrolls the page, as on iOS.
- Motion follows `prefers-reduced-motion`, and controls read right to left where the page does.

It needs WebGL2, `OffscreenCanvas`, popovers and `light-dark()`: Safari 17.5, Chrome 123,
Firefox 128 or later.

## License

[MIT](LICENSE)
