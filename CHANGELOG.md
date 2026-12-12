# Changelog

## 0.0.3

A new engine. Every glass surface is now drawn by one WebGL2 renderer in a worker, from a copy of
the page it captures itself: no `backdrop-filter` and no SVG filters, so glass looks the same in
Chrome, Safari, Firefox and Electron, and moves at the display's rate, up to 120 Hz on iPhone.

### New

- `GlassTabBar` and `GlassTab`: a floating tab bar whose selection lifts into a lens you can drag.
- `GlassSegmented` and `GlassSegmentedItem`: a segmented control.
- `GlassGroup`: glass inside it is drawn as one piece, so neighbours melt together as they near.
- `GlassColorPicker`: a hue and saturation wheel whose knob lifts into a lens while dragged.
- `GlassHighlight`: a pill inside a surface that follows a target, like the row under the pointer.
- `GlassToolbarSeparator`, and `GlassToolbarSpacer` is fixed or flexible.
- Menus morph out of their button and back into it. They render over the whole page, stay inside
  the window, scroll when long, and jump to a row as you type its first letters.
- `GlassContextMenu` and `GlassContextMenuTrigger`: the same menu, opened at the pointer.
- `specular`: the glass's highlights turn toward the pointer, or with the device's tilt. Off by
  default.
- `tintAmount` on the scene: regular glass from clear to tinted.
- Glass adapts to what is behind it, so labels on it stay readable (`adaptive`, `useGlassTone`).
  It changes calmly: only when the change would show, after the content has called for it for a
  moment, and with a half-second fade of the glass, its dimming and its labels, never a cut.
  Glass sitting close together (a bar and the buttons beside it) adapts as one group.
- `GlassProgressiveBlur`: wrap a scroller in it (or use `page`, for the window's edges), and what
  scrolls blurs more and more towards the edges given (`top`, `right`, `bottom`, `left`, in px or
  any CSS length), up to `max` (64 px). The browser draws it: five `backdrop-filter` layers, each
  blurring twice as much and masked to a shorter eased reach, so it stays in step with scrolling.
  The layers see only what is inside it, never the surface behind, so a see-through surface keeps
  its tint up to the edge and nothing shows until something scrolls under it. It needs no
  `GlassScene`.
- `preloadGlassEngine()` loads the engine, and starts its renderer on its WebGL context and
  shaders, before any scene needs them. A scene that mounts once the engine is there draws its
  surfaces in the same commit, and its first frame is drawn at once rather than on the next one.
- `scene.drawn()` resolves once every visible surface's glass is on screen and settled, so an app
  can keep a window hidden until its first frame shows its glass.
- Glass far apart no longer repaints or frosts the page between it. A bar at the top and one at
  the bottom of a long page each keep their own part of the backdrop.
- The texture atlas starts small, grows as it fills, and gives pages back once content that
  scrolled away has left them mostly empty. Scrolling a long page under glass no longer holds
  hundreds of megabytes of GPU memory.
- Every surface that changed in a frame is drawn into the renderer's canvas in one pass, after
  all the backdrops and frost it needs. Drawing them one by one, with frost and measurements in
  between, started a new GPU pass on the canvas for each. Content scrolling under several glass
  surfaces costs about 40% less of the GPU process's time.
- Readings of what is behind glass are spaced out, so glass that redraws every frame doesn't
  wait on the GPU every frame.

### Breaking changes

- `GlassProgressiveBlur` is rebuilt from scratch (see above): it wraps the scroller it softens
  instead of lying over or beside it. `edge`, `tint` and `scroller` are gone, replaced by the
  `top`, `right`, `bottom` and `left` band sizes and the children; `max` defaults to 64 px.
  `GlassBlurEdges`, `progressiveBlurMask` and `replace` are gone.

- `GlassTabBar` takes iOS 26's measures and owns them: a 58 px bar of regular glass, 28 px icons
  and 10 px labels that app styles can't override (tune them with `--lg-tab-width`,
  `--lg-tab-icon-size` and `--lg-tab-selected-color`). Tabs ask for 104 px each and shrink evenly
  to fit, so any number of tabs fits a phone; there is no 100 px minimum anymore.

- React components come from `@glass-sdk/liquid-glass/react`; the root entry is the scene for
  plain JavaScript (`createGlassScene`). The `/core`, `/dom`, `/gpu` and `/styles.css` entry
  points are gone, and there is no stylesheet to import: the library injects its own.
- `GlassMenuContent` is now `GlassMenuPopup`, and `GlassMenuSubmenuContent` is
  `GlassMenuSubmenuPopup`.
- `GlassTabs*` are replaced by `GlassTabBar` and `GlassSegmented`, and `GlassShapeContainer` by
  `GlassGroup`.
- `GlassContent`, `GlassScrollEdges`, `GlassCorner`, `GlassForeground`, `GlassMotion`,
  `GlassShape`, `GlassToolbarGroup`, `GlassToolbarLink`, the menu's checkbox, radio and group
  items, and the `lens` material are gone.
- Components keep their names but not all their props; see the README.
