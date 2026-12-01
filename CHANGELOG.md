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
- `GlassProgressiveBlur`: put beside a scroller, it softens what scrolls there towards the edges
  given (`top`, `right`, `bottom`, `left`, in px or any CSS length), up to `max` at the very edge.
  The renderer draws each band from its copy of the scroller's content, blurred over nothing
  else, while the scroller's own content is hidden under the bands, so it looks the same over an
  opaque page, a translucent pane and a see-through desktop window, with no sharp copy showing
  through. The blur grows smoothly across the band: one Gaussian whose radius rises with distance,
  read from mipmaps, not stacked layers. The band lies under the scroller and the content fades out
  over it only where the blur is already a few px, so the band's copy, a frame behind while
  scrolling, is never a sharp double. Bands under content are drawn at CSS resolution. `page` blurs the whole page at the window's edges, for a
  page that scrolls as a document under a fixed header or tab bar.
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

- `GlassProgressiveBlur` is rebuilt from scratch (see above): it no longer lays a blur over
  whatever is behind it, but stands beside a scroller and blurs that scroller's content. `edge`
  and `tint` are gone, replaced by the `top`, `right`, `bottom` and `left` band sizes; `max`
  defaults to 12 px. `GlassBlurEdges`, `progressiveBlurMask` and `replace` are gone.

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
