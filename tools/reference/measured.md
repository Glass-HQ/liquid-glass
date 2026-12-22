# Measured on iOS 27.2

Read from the reference app: its layer trees (`tree.mjs`), its stills and its films. Points, seconds,
0 to 255 for colours.

## Lens

| Lifts from                                     | To           | Grows by |
| ---------------------------------------------- | ------------ | -------- |
| Switch, 37 × 24                                | 58 × 38.33   |          |
| Slider, 37 × 24                                | 57.35 × 37.2 |          |
| Segment, plain (32 high) or on glass (48 high) |              | 24 × 16  |
| Tab                                            |              | 16 × 16  |

- It shows a little of what is around it: at the rim the page is sampled up to 9 pt further out
  (height 36), never outside the lens's own box. The slider's lens does not.
- What is on the control (a label, an icon) is bent by its own, stronger lens: -17.5 over 11.2 pt.
- Coloured fringes run along the edge only.
- Going down, a thumb doesn't stay clear: what it shows blurs, by 6 pt at the end, while the white
  comes back over it. The centre of a slider's is three quarters white after .13 s and white after
  .3 s, long before it is done shrinking. A switch's also draws in what is around it, up to 50 pt.

## Light under a finger

- The little glow multiplies by 1 / (1 - white): 1.67 in light, 4 in dark, held at full white. Its
  strength in the centre is .393. The big glow adds .05.
- A button's label fades to about 60% while pressed. That is the button's highlight, not the light.
- A highlighted menu row is about 12% black in light and 15% white in dark.

## Bars

- A search tab on its own: 62 × 62, 8 from the bar, one group of glass with a smoothness of 6. It
  touches the bar only as it grows under a finger.
- Segments in a navigation bar: 48 high, 15 pt text of the same weight whether chosen or not, and the
  same selection as a tab bar's, 4 from the edge: darker than the glass in light and in dark.
  Pressed, the bar grows as a button does.

## Slider

- With steps, it does hold on to them while dragged: between two, the thumb is at
  `1 / (1 + e^(-16 (t - 1/2)))` of the way. Apple's waits for 10 pt of movement first; ours doesn't.

## Menus

- A menu opened from clear glass is dark, frosted glass, over a white page too. There is no clear menu.
- While it opens, the button and the menu are one shape because their distance field is blurred (0, 20,
  0), not because of a melting radius. The list itself is bent as well, which a page can't do to its
  elements.
- From a bar's button, all of the glass that the button shares turns into the menu, and the bar's other
  glass stays. The menu keeps to that glass: centred on its button if the glass is wider than the
  menu, else at the edge it opens from. What was on it shrinks slower than the glass, which cuts it
  off.
- A submenu is as wide as its menu. Its title keeps the layout of the row it came from, whatever the
  rows below it make room for. The menu behind it shrinks to .97 and fades to half.

## Touch

- A control has the finger once it has rested on it for about .15 s; a swipe that starts at once
  scrolls. A finger on a slider's thumb always has the thumb.
