// What is compared: the keys both apps take, and the parts of the picture that count, in points.
const controls = ["SCENE=controls", "BG=grid"];
const pieces = {
  small: [20, 80, 48, 48],
  button: [90, 80, 200, 48],
  bar: [20, 150, 360, 64],
  card: [20, 240, 300, 160],
  menu: [20, 430, 360, 280],
};
const glass = (...keys) => ({ keys: ["SCENE=glass", ...keys], parts: pieces });

export const scenes = {
  "regular-day": glass("BG=day"),
  "regular-night": glass("BG=night"),
  "regular-pattern": glass("BG=pattern"),
  "regular-grid": glass("BG=grid"),
  "dark-day": glass("BG=day", "STYLE=dark"),
  "dark-pattern": glass("BG=pattern", "STYLE=dark"),
  "clear-day": glass("BG=day", "MATERIAL=clear"),
  "clear-pattern": glass("BG=pattern", "MATERIAL=clear"),
  "tint-day": glass("BG=day", "TINT=007aff,34c759,ff9500"),
  "lens-switch": {
    keys: [...controls, "TOUCH=down 85 114; wait 700"],
    parts: { lens: [50, 90, 66, 48] },
  },
  "lens-slider": {
    keys: [...controls, "TOUCH=down 160 177; wait 700"],
    parts: { lens: [126, 154, 68, 46] },
  },
  "lens-segment": {
    keys: [...controls, "TOUCH=down 190 286; wait 700"],
    parts: { lens: [126, 260, 128, 52] },
  },
  "lens-tab": {
    keys: [...controls, "TOUCH=down 200 822; wait 700"],
    parts: { lens: [110, 780, 130, 86] },
  },
  "lens-tab-first": {
    keys: [...controls, "TOUCH=down 60 822; wait 700"],
    parts: { lens: [8, 780, 130, 86] },
  },
  ...Object.fromEntries(
    [
      ["bar-segments", "BG=day"],
      ["bar-segments-white", "BG=white"],
      ["bar-segments-dark", "BG=night", "STYLE=dark"],
      ["lens-bar-segment", "BG=day", "TOUCH=down 201 86; wait 700"],
    ].map(([name, ...keys]) => [
      name,
      { keys: ["SCENE=bar", ...keys], parts: { bar: [90, 50, 222, 72] } },
    ]),
  ),
  "bar-search": {
    keys: [...controls, "SEARCH=active", "TOUCH=down 256 822; wait 700"],
    parts: { bar: [180, 780, 206, 86] },
  },
};

/** Motion, for the eye: the part of the screen to look at, and the time between two frames in ms. */
export const films = {
  switch: {
    keys: [...controls, "TOUCH=down 85 114; wait 350; up; wait 900"],
    part: [30, 80, 90, 66],
    step: 50,
  },
  slider: {
    keys: [...controls, "TOUCH=down 160 177; wait 200; move 260 177 250; up; wait 700"],
    part: [30, 150, 320, 54],
    step: 60,
  },
  // Held and let go where it is: how the lens turns back into the thumb.
  "slider-lower": {
    keys: [...controls, "TOUCH=down 160 177; wait 600; up; wait 1000"],
    part: [110, 145, 100, 64],
    step: 33,
  },
  stepped: {
    keys: [...controls, "TOUCH=down 190 227; wait 200; move 290 227 900; wait 200; up; wait 500"],
    part: [30, 200, 320, 54],
    step: 100,
  },
  segments: {
    keys: [...controls, "TOUCH=down 190 286; wait 200; move 290 286 250; up; wait 600"],
    part: [30, 256, 320, 60],
    step: 60,
  },
  tabs: {
    keys: [...controls, "TOUCH=down 60 822; wait 200; move 250 822 300; up; wait 700"],
    part: [4, 776, 394, 92],
    step: 60,
  },
  search: {
    keys: [
      "SCENE=controls",
      "BG=day",
      "SEARCH=active",
      "TOUCH=down 256 822; wait 400; up; wait 700; down 350 822; wait 300; up; wait 200",
    ],
    part: [150, 776, 252, 92],
    step: 60,
  },
  button: {
    keys: [...controls, "TOUCH=down 194 354; wait 250; move 224 374 200; wait 200; up; wait 700"],
    part: [150, 310, 100, 90],
    step: 60,
  },
  menu: {
    keys: [...controls, "TOUCH=down 95 354; wait 60; up; wait 700; down 330 700; up; wait 700"],
    part: [20, 310, 290, 230],
    step: 60,
  },
  "menu-bar": {
    keys: [
      "SCENE=toolbar",
      "BG=day",
      "TOUCH=down 97 84; wait 60; up; wait 700; down 200 700; up; wait 700",
    ],
    part: [6, 50, 280, 150],
    step: 60,
  },
  "menu-lone": {
    keys: [
      "SCENE=toolbar",
      "BG=day",
      "TOUCH=down 364 84; wait 60; up; wait 700; down 200 700; up; wait 700",
    ],
    part: [120, 50, 276, 150],
    step: 60,
  },
  hold: {
    keys: [
      ...controls,
      "TOUCH=down 194 354; wait 600; up; wait 500; down 95 354; wait 60; up; wait 700; down 150 446; wait 500; move 150 390 50; wait 400; move 150 700 50; up; wait 300",
    ],
    part: [20, 310, 290, 230],
    step: 100,
  },
  "hold-dark": {
    keys: [
      ...controls,
      "STYLE=dark",
      "TOUCH=down 194 354; wait 600; up; wait 500; down 95 354; wait 60; up; wait 700; down 150 446; wait 500; move 150 390 50; wait 400; move 150 700 50; up; wait 300",
    ],
    part: [20, 310, 290, 230],
    step: 100,
  },
  submenu: {
    keys: [
      ...controls,
      "TOUCH=down 95 354; wait 60; up; wait 700; down 150 446; wait 40; up; wait 800; down 150 446; wait 40; up; wait 700",
    ],
    part: [20, 310, 290, 260],
    step: 60,
  },
};
