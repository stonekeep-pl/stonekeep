# PLOTNO.md: how a lower section borrows the one picture of the page

Owner: scene engineer. For: Editorial Designer (HTML, CSS), Product Experience Designer (data-*), Creative Director (stills). Version 1, 2026-12-16, works in the page as assembled at 21:10.
Code: `zegar.js` (the sundial), `scena/wieczor.js` (its evening light and frames), `blok1.js` (`pozycz`, the loan; the sundial receives it as `sterowanie`), `przekroj.js` (loads `zegar.js` two windows before its section).

There is one WebGL context on the page. It belongs to the chapter. While the chapter is out of sight the sundial of „Gdy dojdzie do naruszenia” has it; the chapter shows its still meanwhile and always gets it back first.

## 1. What the section has to do: one attribute
Put `data-dol-plotno` on the element that holds the still of hour 00:

```html
<div class="tlo" data-stany="naruszenie" data-dol-plotno>
  <picture class="stan stan-00"> … <img src="kadry/dol/naruszenie-00-szeroki.webp" …> </picture>
</div>
```

- The element must be positioned (`relative` or `absolute`). A layer with the canvas is laid in as its last child, over its whole box, without pointer events; it brings the coloured edges of the stills with it (#262626 above, #504b42 below).
- The first `<img>` in it is the measure: the live stone stands on the stone of that picture, for every size, `object-fit` (cover, contain, fill, none) and `object-position`. Its file name tells the frame: `-szeroki`, `-tablet`, `-wysoki`. No `transform` on the picture.
- Where that `<img>` is put away (`display: none`, phone and tablet), the background of the place is the measure: its first `url()` layer, with a width in lengths, height `auto` and a position in lengths (`vw`, `px`; no `cover`, no per cent). The layers written before it (a veil) are laid over the live picture too. Anything else: the still stays.
- `mask`, `overflow` and the grain (`::after`, `z-index: 1`) work as before: the canvas lies under them.
- Never ask for the stills 12 to 72 with a live sundial; they are only for a page without the scene.

## 2. What the section gets
| where | what | when |
|---|---|---|
| the place | `data-zegar="zywy"` | while the live picture stands over the still |
| its `section` | `--godziny` 0..1 | share of the 72 hours the shadow shows now; not there without the scene, so write `var(--godziny, 0)` |

Nothing else is written, nothing is moved, no height changes.

## 3. What moves the shadow
The hour is the larger of the two, and nothing runs by itself:
- the event: `data-po-godzinach` on `[data-wybor="zdarzenie"]` (0, 0, 0, 0, 1), read at `stonekeep:stan` with `klucz: 'zdarzenie'`. In the first hour the edge of the shadow moves by 14 px of 1005: that is the truth, and it is not a scale;
- the scroll: the hours begin when the axis (`.godz li` or the labels of `[data-wybor="zdarzenie"]`) stands whole in the window, on a wide window not before the top of the section is 5 % of a window height above its upper edge, and run for 55 % of a window height. A low place (under 0.7 of the window: phone, tablet) is sooner out of sight: there they run until its top is 8 % above the window, at least for 35 %. They begin with the hour at which the edge of the shadow stands at the left end of „Stwierdzone” (wide and tablet 0 h, at 390 px 11 h). The shadow draws back into the stone while one reads on.

At 0 h the left edge of the shadow meets the line of the floor at 24.7 % of the wide still (475 of 1920), 7.7 % on the phone, 7.3 % on the tablet: the place of „Stwierdzone”. At 72 h it has gone behind the stone.
The page says what it said: the term counts from the confirmation, as far as possible; Stonekeep does not count the time and sends no reminders. So: no number that runs, no clock, no „zostało”.

## 4. Without the scene
Reduced motion, saved data, no WebGL2, no JS, a lost context, a page opened directly at `#naruszenie` (the scene starts only when the chapter has been in view): the still of hour 00 stays, every event and every text is there. All five events of the example lie in the first hour, so 00 is true for all of them.

| event | hours | still |
|---|---|---|
| alarm, stwierdzone, zakres, szkic | 0 | `naruszenie-00` |
| decyzja | 1 | `naruszenie-00` (the still for 12 would be a lie) |

## 5. Tones, for words on the picture
The live picture has the tones of the stills (fitted to them, mean difference 2 to 3 of 255 outside the stone). Contrast of `#ebe7dc`:
| place | brightest | contrast |
|---|---|---|
| wall left of the shadow (x under 24 %) | #645f57 | 5.1 and more |
| wall between shadow and stone, brightest at 45 to 62 % of the height of the window | #7d776e | **3.6**: large words only, small ones need a shade of their own |
| in the shadow | #120e08 | 15 |
| floor | #6c675e | 4.5 and more |

The shadow leaves: words that stand on it at 0 h stand on the wall from about 20 h on (x 25 to 48 % of the wide picture). Choose their tone for the wall.

## 6. For a second guest (none is planned)
```js
const blisko = sterowanie.pozycz({
  miejsce,                       // positioned element, gets the canvas as its last child
  ustaw(scena, szer, wys) {},    // before its first picture: scena.gosc(light and lamp), scena.ustaw(pose)
  stoi() {},                     // the picture stands and comes up over the still in 420 ms
  koniec() {},                   // the canvas has gone: the still counts again
});
blisko(true);                    // the place is near (the canvas is given when the frame of the chapter is more than two windows away and the scene is complete)
```
One guest at a time; `pozycz(null)` takes it back. A guest never draws in a loop: it calls `scena.ustaw` when its number changes, the scene refines the picture once and stops.

Pose: key `godzina` (0..72), everything else as in `scena/POZA.md`. Light: object of `wieczor(kadr)` in `scena/wieczor.js`, with the frames of the stills in `KADRY_ZEGARA`.

## 7. Cost
One frame of the moving shadow at 1900x1514 and full size: 12.5 ms on the Iris Xe beside another render (stone 6.1, room 4.8, print 1.5); the size of the picture in motion follows the card as in the chapter, so a frame stays near 11.5 ms. At rest nothing is drawn and no frame is asked for. Code: 4.3 KB gzip (zegar.js 2.5, wieczor.js 1.8), fetched two windows before the section. The way back to the chapter takes 0.4 to 0.5 s, all of it under the still.

## 8. Checked
1900x950, 390x844 and 820x1180: the loan, 0 to 72 h by the scroll, the event „Decyzja”, silence at rest, the way back, no page error (narzedzia/zegar.mjs). Against the still of hour 00 the live wide picture differs by 2 to 3 of 255 in the mean. The tablet still is older than the others (17:17, a warmer print): the Creative Director has it on his list.

## Since the join with the report (23:15)
From 1024 px on the frame of the chapter stays pinned for one more window while the report opens its wedge in the table. So the loan looks at the frame itself ([data-scena-kadr]), not at the section: the canvas leaves only when the frame is more than two windows away, and is called back as soon as it comes nearer. Measured at 1440x900, scrolling up at 3600 px/s: the canvas stands again 253 ms before the frame comes into view (narzedzia/styk.mjs). `data-postep="1.0000"` and `[data-raport][data-stan="pelny"]` are a contract with the report: at that moment its table takes the place of the rows of the chapter on the same points; the five lines of the canvas have let go of them between 99.4 and 99.8 % (`kryje` in sterowanie.reguly(), scena.js uKryje).
