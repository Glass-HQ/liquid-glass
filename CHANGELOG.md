# Changelog

## 0.1.1

- Glass no longer stops for good when a video starts, changes source or closes under it. It threw
  "Failed to construct 'VideoFrame': Invalid source state".
- A video that is paused costs nothing, and one that plays is copied once for each of its pictures,
  no longer for each frame of the screen.

## 0.1.0

Written from the start, from Apple's own numbers: the optics of every size of glass, light and dark,
regular and clear, and the motion of iOS's controls and menus.

- **Nothing to set up.** Glass sees the whole page: text, images, videos, canvases, other glass, and
  modal dialogs, popovers and blurred bars as the page shows them.
- **Every control of iOS** in `@glass-hq/liquid-glass/react`: surfaces, buttons, toolbars, tab bars,
  switches, sliders, segmented controls, menus with submenus in place, context menus, a pad (a slider
  in two directions) and progressive blur. `glass(element, options)` for any other framework or none.
- **The motion of iOS.** Buttons and bars grow and lean under a finger, menus grow out of their button
  and choose in the same gesture, and selections lift into a lens. `animateGlass(step)` runs your own
  motion in step with the glass.
- **Readable by itself.** Small glass turns dark or light with what is behind it, and its label with it.
- **For a mouse too.** Where the main pointer is a mouse, controls are smaller and give half as much.
  `data-lg-sizes="touch"` on the root keeps iOS's sizes.
- **Everywhere.** The same in Chrome, Safari, Firefox, Electron and on Android, and right to left where
  the page is.
- **Small.** No dependencies, and about 50 KB for everything.

### Coming from 0.0

- `GlassScene`, `useGlassScene`, `preloadGlassEngine` and `createGlassScene` are gone. Remove the
  scene; use `GlassProvider` where it set `material` or `appearance`.
- `floating`, `specular`, `tintAmount`, `adaptive`, `labelsInGlass` and `bleed` are gone.
- `GlassColorPicker` is gone. Use `GlassPad` over a colour wheel of your own.
- Submenus open over their menu, not to the side; `side`, `offset` and `radius` on menu popups are gone.
  For other corners, give them a `border-radius`.
- An open menu's trigger has `data-popup-open`.
- `GlassSlider` calls `onValueCommitted` when it is let go.
- CSS variables have new names; see the
  [README](https://github.com/Glass-HQ/liquid-glass/blob/main/packages/liquid-glass/README.md#styling).
