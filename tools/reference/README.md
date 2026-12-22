# Reference

Apple's controls and ours, given the same touches and held against each other. It needs a Mac with Xcode
and the iOS 27 simulator, and Chrome.

```sh
node ios.mjs build                  # once, and after a change in ios/
node compare.mjs                    # every still
node compare.mjs lens-switch        # one: numbers, and out/lens-switch.png
node compare.mjs film submenu       # motion: out/film-submenu.png, Apple's frames over ours
node tree.mjs lens-switch           # the layers Apple draws it with, and their filters
```

- `ios/` is an app of plain UIKit controls. It is told what to show, and which touches to play, by the
  keys in `scenes.mjs`. The touches go in where the system's own do.
- `web/` is the same page made with the library.
- `scenes.mjs` lists what is compared. A new control starts here: add it to both sides, then a scene.
- `measured.md` holds the numbers read from iOS.

`mean` is how far off a part is on average and `p99` how far 99% of it stays under, both of 255. Glass
stays under 1.1 and 12. Higher numbers have a known cause: text and icons are drawn by another
engine (`lens-tab`, `bar-*`), and 1 px lines bleed differently (`regular-grid`). Look at the picture
before you trust either. Run one comparison at a time: two disturb each other's timing.

To give our own page real touches in WebKit, for scrolling, text selection and who has the finger:

```sh
node ios.mjs web touch "URL=http://localhost:5310/?component=Slider" \
  "TOUCH=down 172 301; move 232 180 200; up; wait 500" "RESULT=return scrollY"
```
