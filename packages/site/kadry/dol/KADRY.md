# Pictures of the lower page (owner: Executive Creative Director)

State 2026-12-16 evening: second version, dead pixels cleaned, calm grounds without blocks. Names, sizes, poses and anchors are final; files are replaced in place by better ones. Source: `scratchpad/V3/ecd` (`obrazy.mjs` list, `silnik/pozy.js` poses, `node produkuj.mjs <pattern>`).

## Three rules for using them
1. **szeroki** (from 1024 px) is 1920x1080 and fills the window with `object-fit: cover` and the `object-position` below. The position is the place in the picture that must not move: it stands at the same share of the window in every window. Put text that belongs to a place in the stone at that share.
   Exceptions, never cut, `width: 100%; height: auto`, anchored at the top: `co-robi-*-szeroki` (1920x1720) and `cennik-szeroki` (1920x1960). The section may be shorter than the picture (hide the rest below), never wider.
2. **tablet** (641 to 1023 px, 1230 px wide) and **wysoki** (to 640 px, 780 px wide) are never cut: `width: 100%; height: auto`, the section is at least as tall as the picture, text positions in shares of the picture width (`cqw`). So 320 and 430 px look like 390. When the text needs more room than the picture has, the section goes on in the colour of the picture's lower edge.
3. `ziarno.png` (144 px, clear) lies over every picture as a repeating background, opacity 0.5.
4. States of one section share one pose to the pixel. The first state is an `<img>`, the others lie over it (never instead of it) and come in by opacity in 420 ms (back 1200 ms). Load the first state with `loading="lazy"`, the others when the section is within one window or at the first choice. No state may be asked for before the first screen is live.

`alt` is empty everywhere: each picture stands behind its own text and repeats it. Exception `final`: alt below.

## List
| section | file (add `-szeroki`, `-tablet`, `-wysoki`) | states | object-position wide | colour of the lower edge |
|---|---|---|---|---|
| #raport | `raport-otwarty` (alpha, no tablet file: use szeroki) | closed = no picture, only the rule | see Anchors | transparent |
| #faq | `szczelina-niska` (wide, alpha: a low crack that runs out into a point; stretched over the answer, 100% 100%) | open answer | the text ends above 55 % of the height | transparent |
| folds (GitHub Actions, terminy, cały fragment, jeszcze cztery) | `szczelina-gleboka` (wide, alpha; border-image 110 330 230 0) | open fold | inside at a median of 36 of 255 | transparent |
| #funkcje | `co-robi-znajdz`, `-wykonaj`, `-slad`; phone one file `co-robi-wszystkie` | the lamp on one material, the others faint. One pose, the bands do NOT change their width: the word would jump from one matter to the other, and the light says it better | not cover: width 100 %, 1920x1720 | the three bands run on; phone and tablet have their own `co-robi-wszystkie` |
| #zakres | `zakres-4` (light reaches deep into the level of the person), `-3`, `-2`, `-1` (only the lip); raw rock stays faint in every state, it is out of reach. The drilled band of the first render is gone: the middle level is the quarry wall of `kadry/kamieniolom-szeroki`, the lips are the edge of `kadry/krawedz-dol-2x`, the boulders come from act 4; composed in a 2D canvas, no new render. `-tablet` and `-wysoki` the same way. | lamp height | 50% 45% | #262626 |
| #naruszenie | `naruszenie-00` (= 10:05), `-12`, `-24`, `-36`, `-48`, `-60`, `-72` | hours after the confirmation, every 12 h wide, every 24 h phone and tablet; fallback of the live sundial. 1920x1530: the first 1080 rows are the window, the rest is floor | 51.6%, floor line at row 793 | #504b42 |
| #bezpieczenstwo | `granica-zamknieta` (DEFAULT, the most silent picture: even the break sleeps), `-wyjscie`, `-wejscie`, `-oba` | ribbon of light; the three states are half clear pictures over `zamknieta` | 56.5% 48% | two grounds, covered by szew-skala |
| #start | `polecenia` | the slab for the terminal | 72% 50% | #c4bdaf |
| #cennik | `cennik` | one | not cover: width 100 %, 1920x1960 | #efebe4 |
| #final | `final` | one | 64% 0% | #e4ded2 |
| #demo | `nisza-gora`, `nisza-srodek`, `nisza-dol` (`-szeroki`, phone `-wysoki`, 780 px = the whole width) | one; the light is CSS | stretched, see Anchors | #cdc8bc, phone #d2cdc1 |
| footer | `kamien-krawedz` (1920x325, 55 KB, clear above): the break of the former still `granica-szeroki.webp` (removed with the scrolled chapter) at its own size, turned over, tone lowered, the square notch at x 1640 filled; no new render | one | 0% 0% | #1c1c1b |

Case to lamp height in #zakres: 4 Baza PostgreSQL; 3 Nowe pole w kodzie, Stripe, Mailchimp i Auth0; 2 PayU, Faktury i kopie zapasowe, Naruszenie; 1 Przelewy24.
Operation to border: skan and ai-offline `zamknieta`; instalacja `wejscie`; ai `wyjscie`; baza `oba`.

## Anchors (shares of the picture: x, y, width, height)
- raport szeroki: 1330x470 for a window of 1900: width 70 vw, its line y = 120/470 lies on the rule under `users.pesel`. The point of the wedge is at x 94.6 %. Room for text: x 8 to 78 %, y 31 to 60 %.
- raport wysoki: width 100 vw, rule at y 110/800 = 13.75 %, text y 17 to 58 %. The same two files are the open row of the FAQ.
- co-robi szeroki (shares of WIDTH, because the height is free): word from x 5.6 to 94 %, its line at y 24.5 % of the width; verbs from y 34 %, entries from y 41 %; from y 45 % downwards the rock is calm and the light even. Borders of the materials between x 32 and 38 % and between 64 and 70 %: keep text inside 5.6 to 31 %, 39 to 62 %, 71.5 to 94.4 %.
- zakres szeroki: shade for the sentence of level 2: y 43 to 51 %; level 3: y 71 to 79 %.
- granica szeroki: lip x 54 to 61 %; `wyjscie` and `wejscie` y 46 to 60 % at x 63 %; `oba`: out y 33 to 45 %, in y 68 to 78 %.
- nisza (from 1024 px, instead of formularz-ciemny-szeroki): `nisza-gora`, `nisza-srodek`, `nisza-dol` (1920x224, x184, x482), made by `prowadzenie/nisza.mjs`: the same hollow without its four chambers, rows 70-294, 294-478, 478-960. Drawn 112 vw wide, 12 vw to the left of the window; the middle band is stretched to the height of the form. The recesses of the fields are drawn by CSS. The split below takes its relief from the real rock of `co-robi-znajdz`; `tynk.webp` (384x384, grey 128 = nothing, soft-light) is the plaster laid over it at a fixed scale. `formularz-ciemny` stays only for the head of the privacy page. `final-szeroki` runs out into #e4dcd1 by itself.

`final` alt: „Czarny kamień widziany z góry. Jego cień kładzie się na podłodze i ma szczelinę.”

- zakres wysoki: sentence 1 y 0 to 27 %, 2 y 32 to 44 %, 3 y 67 to 78 % of the height; tablet 0 to 29, 33 to 43, 66 to 76 %. Heading and cases stand above the picture on #262626.
- Tablet has no file of its own for the report wedge and the seams: use szeroki at 100 % width.

## Seams: three, and no fourth
A seam is a picture with alpha that lies over the TOP of the next section (`position: absolute; top: 0; left: 0; width: 100%; height: auto; z-index` above its picture, `pointer-events: none`). What is above its line has exactly the colour of the section before, so the section before needs no shape of its own: no clip-path, no zigzag, no repetition.
| between | file | line in the file | why here |
|---|---|---|---|
| #raport and #funkcje | `szew-tynk` (wide 1920x330, phone 780x260) | the edge lies in the first 12 to 95 px at 1920, shade gone 120 px under it | plaster ends, rock begins; colour above #f5f2ea |
| #naruszenie and #bezpieczenstwo | `szew-zmierzch` | 27 % | the dusk floor breaks off, behind it the parted stone; colour above #504b42 |
| #bezpieczenstwo and #start | `szew-skala` | 27 % | the rock ends, plaster begins; here the part UNDER the line is opaque #f5f2ea and the part above is clear: lay it over the END of #bezpieczenstwo (`bottom: 0`) |

Everywhere else a straight edge or a run of colour:
- #zakres to #naruszenie: dark goes into dark. Run of colour over at most 12 svh, no edge.
- #start to #cennik, #cennik to #faq, #faq to #final, #final to #demo: one plaster wall. The colour changes by a run of 12 svh; the shadow in `final` leaves the window at the bottom and must not be cut by an edge with another colour.
- #demo to footer: `kamien-krawedz` in `.foot::before`, so the page ends on the edge of the stone. From 64em the same picture, flatter and darker, is the upper rim of #zakres over the end of #funkcje.

## Colours above
So that one wall goes on under two sections, these pictures BEGIN in the colour in which the section before ends; the section before must end in it too: `polecenia` #f5f2ea (after szew-skala), `cennik` #c4bdaf, `final` #f5f2ea, `formularz` #e4ded2, `naruszenie` #262626. #cennik ends in #efebe4, #faq is #f5f2ea: let the FAQ ground run from one to the other over 12 svh.
The floor line of the dusk picture: 41.3 % of the width (wide), 134.5 % (phone), 93.1 % (tablet) below its top.
- cennik (all three sizes and `cennik-pokoj-wysoki`): the fall of light on the pale face and the sheen on the polished one were laid in afterwards in a 2D canvas; the mask comes from the pixels of the picture itself, wall, shadow and outline are untouched.
