# Changelog

## 0.2.0

- **HTML-in-Canvas GPU progressive blur.** When Chromium's `CanvasDrawElement` (`gl.texElementImage2D` and `<canvas layoutsubtree>`) is available, `GlassProgressiveBlur` uploads its child directly on the GPU, builds a half-resolution QuartzCore blur pyramid straight into mip framebuffers, and composites sharp content and edge blur directly to screen with zero CSS `backdrop-filter` layers. Pass `gpu={false}` to opt out, and nested `GlassSurface`/`GlassGroup` descendants automatically fall back cleanly.
- **Glass rests unless something you can see through it changes.** Animations away from glass, stepped keyframes between steps, `data-lg-ignore` subtrees, and interior blinking carets no longer wake the renderer or trigger full DOM walks.
- **Faster rendering and lower GPU memory everywhere.** `GlassGroup` sizes its canvas to the tight union of its visible pieces, `Renderer` renders mipmaps directly on desktop/Apple GPUs (no `copyTexSubImage2D` flushes), updates canvas textures in place with `texSubImage2D`, and draws straight from its `OffscreenCanvas` instead of creating and destroying an `ImageBitmap` every frame.
- **New helpers:** `canvasDrawn(canvas)` to notify glass when a `data-lg-still` canvas redraws, and `followGlass(element)` to move an element frame by frame without redrawing the page behind it.
- Guarded WebGL shader readiness and disposal against lost contexts and disposed programs, and switched WebGL2 contexts to `powerPreference: "low-power"`.

## 0.1.3

- `data-lg-still` on a canvas, or around it, says that what it shows is finished, such as a page of a
  PDF. Glass over it then draws once and rests, instead of looking at it every frame.
- The size variables have their value on touch screens too, as they did with a mouse. A button given
  `--lg-button-height: var(--lg-tab-bar-height)` was 44px beside a bar of 62px on a phone.

## 0.1.2

- No more flashes on iPhone and iPad. Glass was drawn in a worker, whose pictures Safari put on screen
  a frame or more before the page was ready for them: a small copy of a switch, a tab or a menu showed
  up beside it on the first touch. Glass is now drawn in the same frame as the page around it.
- Glass doesn't stop until the page is loaded again. An element that grew from almost nothing, a video,
  canvas or redirected image of another site, or a GPU that went away could end it for good, and leave
  moving glass at the size it had. What can't be shown under glass is now left out and named in the
  console, with the reason.
- A menu that opens from a toolbar's button is made of the whole piece of glass the button is on, as on
  iOS. In a `GlassGroup`, a button turns into its menu as well.
- A menu's rows no longer stick out of its glass while it opens and closes.
- A WebGL canvas that the page draws after the glass is no longer missing under it.
- About a sixth of the GPU memory for the page under the glass.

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
