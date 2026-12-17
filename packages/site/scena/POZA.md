# The pose of the scene

Made from `scena/poza.js` by `node narzedzia/poza-md.mjs`. Do not edit by hand.

The scene knows numbers, not progress. `partytura.js` returns an object with any of these keys; keys that are left out keep their last value.
Numbers outside the range are cut to it (and reported once by the event `blad`, code `zakres`). An unknown key is an error.

```js
import { pozaHero, miesz, torZiarna, KADRY } from './scena/poza.js'; // pure, works in Node
import { createScene } from './scena/scena.js';

const scena = createScene(canvas, { uklad: 'szeroki' | 'wysoki', jakosc: 'pelna' | 'lekka' }); // made for one layout: when the window takes the other one, make it again
await scena.gotowa;            // true when the card has finished the first frame, false when the scene cannot run (keep the still)
await scena.naEkranie();       // true when the pose given last stands on the canvas (also after a lost context); then, and not before, show the canvas. false: the scene is gone
await scena.wnetrze;           // true when the quarry is ready, false when it will never be. Until then the gap and the inside are dark
scena.ustaw(poza);             // any number of times a frame; one picture is drawn at the next animation frame
scena.kotwice();               // places on the screen in CSS px, see below; null before the first frame
scena.naCieniu(x, y);          // where a point of the canvas lies in the late shadow: metres on the stone, [to the right, up]; null when it meets neither floor nor wall
scena.rozmiar(szer, wys);      // optional, the scene watches the canvas itself
scena.zatrzymaj(); scena.wznow();
scena.na(zdarzenie, f);        // returns the function that stops listening
scena.reguly([{ x, y, szer, pol }, …5]); // where the rules of the report lie, CSS px from the corner of the canvas; pol: half their thickness
scena.gosc(light);             // another place of the page has the canvas on loan (PLOTNO.md); null: the chapter again
scena.pomiary(); scena.zniszcz(); // pomiary().start: the start stage by stage in ms, .programy: every program, .obrazy: every picture
```

## Space
Metres. (0, 0, 0) is the floor under the stone, y up, +z towards the viewer, +x to the right. The stone (K2) is 3.36 m high, the wall stands at z = -4.5. The canvas is always the whole window; where the stone stands in it says `pozaHero(szer, wys, uklad)`.
The camera has **one path in these metres for the whole chapter**, also inside the crack: the quarry is 11.2 times larger than the stone, the scene
carries the camera over by itself, so 1 cm of the path inside is 11 cm of the quarry. Nothing has to be switched except `swiat`.

## Rules for the time-line
- `szczelina` 0 means the whole stone: one mesh, no line, no light. Any value above 0 draws the two parts.
- `rysa` (the hairline) belongs to the time before the break. The shadow that stands open (`cienRozwarcie`) takes it off the closed stone, whole at 0.4: then only the shadow remembers.
- The late shadow is a section through the stone: `cienLont` burns the notch down the wall, what it passes opens, `cienPokoje` says how bright the four places stand in it (cien-pokoje.js: the niches of the other side, same order and shape).
- `prostowanie` cuts that shadow along its own outline into five bands and lets them become the rules (cien-pasma.js); `papier` makes the room the sheet of the page. At 1 and 1 the canvas and the report share their points.
- `users.pesel` is whole only from `KADRY[uklad].punkt`. Beside it the pieces drift by 1.5 px (at 900 px of height) for every 0.9 mm of the path sideways or
  up, but only by 0.15 px for the same step along the view. Arrive **along the line of sight**, then stand still: that is the wide plateau.
- `swiat`: 0 outside, 1 inside is enough. Within 1.2 m before the lips of the open gap the scene decides by the place of the eye alone, so the last strip of the gallery leaves the frame by itself and is never cut off.
- The pose must be complete at every progress value: the pause test holds everywhere, not only at the key poses.
- The scene smooths nothing. Heavy and light things differ only because the time-line gives them different curves.

## Keys
| key | range | default | unit | act | drawn | meaning |
|---|---|---|---|---|---|---|
| `okoX` | -40 … 40 | -0.8 | m | always | yes | camera: to the right of the foot of the stone |
| `okoY` | 0.02 … 20 | 1.9 | m | always | yes | camera: above the floor |
| `okoZ` | -40 … 40 | 6.9 | m | always | yes | camera: towards the viewer |
| `celX` | -40 … 40 | -0.8 | m | always | yes | point the camera looks at |
| `celY` | -5 … 20 | 1.9 | m | always | yes | (as above) |
| `celZ` | -40 … 40 | 0 | m | always | yes | (as above) |
| `fov` | 8 … 80 | 33.4 | deg | always | yes | vertical angle of view. As swiat goes to 1 the scene keeps the width of the field instead (that of a stage 1440 x 844, on a phone 390 x 422), so the letters and the niches fit every window |
| `osX` | -1.5 … 1.5 | 0.4083 | half-frame | always | yes | shifted lens: moves the picture (here to the right) without turning the camera; verticals stay vertical |
| `osY` | -1.5 … 1.5 | 0.1289 | half-frame | always | yes | the same upwards |
| `przechyl` | -10 … 10 | 0 | deg | always | yes | roll; leave it at 0 unless the stone itself moves |
| `swiat` | 0 … 1 | 0 | - | skala | yes | 1 only the quarry. Between: the quarry shows in the open gap alone, behind the lips (to 0.25 the gap goes dark, to 0.5 the quarry comes out of that dark). The scene raises it by itself when the eye comes near the open gap (from 4.8 m, whole at 1.7 m) and when it passes the lips, so the score needs only 0 outside and 1 inside |
| `szczelina` | 0 … 420 | 0 | mm | swiatlo | yes | the stone parts by this much; the heavy left part gives way by one seventh of it, the splinter takes the rest. 0 is the whole stone, without any line |
| `uskok` | -30 … 30 | 0 | mm | swiatlo | yes | the splinter drops by this much along the crack (the snap: a few mm) |
| `odchyl` | -5 … 5 | 0 | deg | swiatlo | yes | the splinter leans away about its foot |
| `rysa` | 0 … 1 | 0 | - | swiatlo | yes | hairline crack on the stone that is still whole: runs from the notch down to the foot and branches. Only while szczelina is 0 |
| `swiatloSzpary` | 0 … 4 | 0 | - | swiatlo | yes | light that stands in the open gap and lies on the fresh break |
| `okruchy` | 0 … 1 | 0 | - | swiatlo | yes | crumbs and a little dust that the break throws out: share of their fall, 0 and 1 show nothing |
| `ziarno` | 0 … 6 | 0 | - | swiatlo | yes | size of the grain of sand; 0 hides it, 1 is 14 mm across |
| `ziarnoX` | -3 … 3 | 0 | m | swiatlo | yes | its place. torZiarna(t) gives a whole run: rolls down the sheared face, over the edge, into the crack |
| `ziarnoY` | -1 … 4 | 3 | m | swiatlo | yes | (as above) |
| `ziarnoZ` | -3 … 3 | 0 | m | swiatlo | yes | (as above) |
| `ziarnoObrot` | -7200 … 7200 | 0 | deg | swiatlo | yes | how far it has rolled |
| `lampa` | 0 … 3 | 1 | - | outside the stone | yes | raking lamp that only the stone sees |
| `lampaAzymut` | -180 … 180 | 72 | deg | outside the stone | yes | where it stands: 0 at the viewer, 90 on the right |
| `lampaWysokosc` | 0 … 80 | 4 | deg | outside the stone | yes | how high, seen from the middle of the stone |
| `okno` | 0 … 3 | 1 | - | outside the stone | yes | tall window: the long soft highlight on the quiet plane |
| `oknoAzymut` | -150 … 30 | -80 | deg | outside the stone | yes | its place; moving it by some 20 deg sweeps the highlight over the plane (the one slow glint while loading) |
| `podSwiatlo` | 0 … 1 | 0 | - | skala | yes | the stone turns black against the light of the room, the gallery stays light. Near the open gap the scene does it by itself (from 3.6 m, whole at 0.8 m); the key can only add to it |
| `pokoj` | 0 … 2 | 1 | - | outside the stone | yes | light of the room on wall, floor and stone; 1 keeps the wall at the bone of the page |
| `ekspozycja` | -3 … 3 | 0 | EV | always | yes | (as above) |
| `cien` | 0 … 1.4 | 1 | - | outside the stone | yes | density of the late shadow on floor and wall. The contact shadow at the foot is always there and has no number |
| `cienWrab` | 0 … 1 | 1 | - | przed | yes | the notch in the upper edge of the late shadow; 1 is the first picture |
| `cienLont` | 0 … 1 | 0 | - | przed | yes | the notch of the late shadow burns on like a fuse: down the wall, over the floor, to the foot of the stone (1). What it passes opens |
| `cienPokoje` | 0 … 1 | 0 | - | przed | yes | the late shadow is a section through the stone: how bright the four places of the inside stand that the fuse has passed (cien-pokoje.js). Faint light leaves only the floor by each door |
| `cienOko` | -1 … 1 | 0 | m | przed | yes | the eye before that section goes aside: the places turn by their depth |
| `blysk` | 0 … 1 | 0 | - | przed | yes | the same section as a flash, found by the hand: its strength |
| `blyskDo` | -0.6 … 3.6 | 3.5 | m | przed | yes | how far down the flash has run |
| `reka` | 0 … 1 | 0 | - | przed | yes | light the visitor holds over the shadow: near it the places show |
| `rekaX` | -3 … 3 | 0 | m | przed | yes | where it is: metres on the stone, to the right |
| `rekaY` | -2 … 5 | 1.5 | m | przed | yes | and up |
| `papier` | 0 … 1 | 0 | - | cien | yes | the room becomes the sheet of the page: wall and floor go over to the colour of the paper, the lower edge first |
| `miejsce` | 0 … 1 | 0 | - | inside the quarry | yes | where on the way through the stone the eye is (the time of the score, `czas(p)` in partytura.js): says which of the traced pictures lie on the rock (wnetrze.js) |
| `impuls` | 0 … 4 | 0 | - | anamorfoza | yes | lime glint that runs along the rims of the strokes; zylaGdzie says how far |
| `czytelne` | 0 … 1 | 0 | - | skala | yes | the reading light comes over the word from left to right: 0 as dim as at the entrance, 1 as traced at the pause |
| `wsiak` | 0 … 2 | 0 | - | anamorfoza | yes | light that has sunk into the strokes and shines back out of the rock |
| `cienRozwarcie` | 0 … 1.6 | 0 | - | cien | yes | the late shadow parts along the whole line; 1 is the last picture. Does not depend on szczelina |
| `cienUskok` | -80 … 80 | 0 | mm | swiatlo | yes | jolt: the right part of the late shadow slips down along its line; the shadow answers before the stone does |
| `godzina` | 0 … 72 | 0 | h | zegar | yes | only while the canvas is lent to the section on breaches (wieczor.js): hours after the confirmation. The late lamp goes round and the shadow draws back into the stone |
| `prostowanie` | 0 … 1 | 0 | - | cien | yes | the split of the shadow divides into five strands that straighten into the rules of the report; the figure of the shadow fades only when they stand. At 1 they lie exactly on the places given to reguly() |
| `zylaGdzie` | 0 … 1 | 0 | - | anamorfoza | yes | how far it has run along the vein |
| `kanal` | 0 … 1 | 0 | - | druga-strona | yes | how far the light that sank into the letters has come in the cracks of the wall; the four chambers are reached one after another |
| `dostep` | 0 … 1 | 0 | - | wybor | yes | branch „Dostęp”: side light passes through the layers of the niches and gathers their print |
| `usuniecie` | 0 … 1 | 0 | - | wybor | yes | branch „Usunięcie”: the profile closes flush with the wall, the cards in PayU close by half, at Przelewy24 the light stops at the threshold, the invoice stays standing |

## Files
Before the first picture: scena.js and what it imports, one set of the stone per device. After it: wnetrze*.js (the inside), and near its section wieczor.js (the evening of the sundial). The set: `kamien-2048.bin` and `skora-{l,p}-{a,b}-2048.webp` for `jakosc: 'pelna'`, the same names with 1024 for `'lekka'`.
The mesh is deflated numbers (siatka.js reads them), the pictures are grey planes: slopes, height, tone, openness and the light of the room on every place of the stone (skora.glsl.js
puts them together). `sala-dane.js`: wall, floor and the weight of the stone on the floor. `pekniecie.js`: the line of the break for the page. All of it is made by the
sculptor's own numbers, nothing is drawn by hand; the bake is not part of the page.

## Anchors: scena.kotwice()
CSS px from the upper left corner of the canvas, `[x, y]`; a point behind the camera is null.
| name | what |
|---|---|
| `kamien` | box of the stone `{ x, y, szer, wys }` |
| `oko` | the through-opening |
| `rysa` | polyline of the crack on the front of the stone, top to bottom |
| `wrab` | mouth of the notch in the shadow on the wall |
| `cien` | box of the shadow on the wall |
| `ziarno` | the grain |
| `napis` | box of users.pesel (inside) |
| `nisze` | `{ profil, payu, p24, faktura }`, each `{ x, y, szer, wys, widoczna }`: upper left corner as it stands on the screen, size of its box, whether the eye sees it (inside only) |
| `pasma` | the five bands of the cut shadow as they are now: `[left, right, middle, half thickness]` each, from above; null while the shadow is whole |
| `rozjazd` | px by which the pieces of users.pesel are apart; below 1.5 it reads as one |

## Events: scena.na(name, f)
`gotowa`, `wnetrze` (the quarry is ready, 1 to 3 s after the first frame, also the mark `scena-wnetrze`; until then `swiat` acts as 0), `klatka` (a frame was drawn), `spoczynek` (the still picture is
refined with 16 samples, nothing runs any more), `wolno` (too slow even at the smallest size of the picture in motion: go back to stills), `utrata`, `powrot` (context lost, restored),
`blad` (Error with `kod`: `gl` fatal, `wnetrze` the stone goes on without the quarry, `zakres` a number was cut).
