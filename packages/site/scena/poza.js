// The pose: one flat record of numbers, the only thing the time-line says to the scene. No DOM here, no WebGL.
// POZA.md is made from this table: node narzedzia/poza-md.mjs
import { SWIATLO } from './kamien-dane.js';

// key: [least, most, default, unit, act, meaning]
export const POZA = {
  okoX: [-40, 40, -0.8, 'm', 'all', 'camera: to the right of the foot of the stone'],
  okoY: [0.02, 20, 1.9, 'm', 'all', 'camera: above the floor'],
  okoZ: [-40, 40, 6.9, 'm', 'all', 'camera: towards the viewer'],
  celX: [-40, 40, -0.8, 'm', 'all', 'point the camera looks at'],
  celY: [-5, 20, 1.9, 'm', 'all', ''],
  celZ: [-40, 40, 0, 'm', 'all', ''],
  fov: [
    8,
    80,
    33.4,
    'deg',
    'all',
    'vertical angle of view. As swiat goes to 1 the scene keeps the width of the field instead (that of a stage 1440 x 844, on a phone 390 x 422), so the letters and the niches fit every window',
  ],
  osX: [
    -1.5,
    1.5,
    0.4083,
    'half-frame',
    'all',
    'shifted lens: moves the picture (here to the right) without turning the camera; verticals stay vertical',
  ],
  osY: [-1.5, 1.5, 0.1289, 'half-frame', 'all', 'the same upwards'],
  przechyl: [-10, 10, 0, 'deg', 'all', 'roll; leave it at 0 unless the stone itself moves'],
  swiat: [
    0,
    1,
    0,
    '-',
    'skala',
    '1 only the quarry. Between: the quarry shows in the open gap alone, behind the lips (to 0.25 the gap goes dark, to 0.5 the quarry comes out of that dark). The scene raises it by itself when the eye comes near the open gap (from 4.8 m, whole at 1.7 m) and when it passes the lips, so the score needs only 0 outside and 1 inside',
  ],

  szczelina: [
    0,
    420,
    0,
    'mm',
    'swiatlo',
    'the stone parts by this much; the heavy left part gives way by one seventh of it, the splinter takes the rest. 0 is the whole stone, without any line',
  ],
  uskok: [
    -30,
    30,
    0,
    'mm',
    'swiatlo',
    'the splinter drops by this much along the crack (the snap: a few mm)',
  ],
  odchyl: [-5, 5, 0, 'deg', 'swiatlo', 'the splinter leans away about its foot'],
  rysa: [
    0,
    1,
    0,
    '-',
    'swiatlo',
    'hairline crack on the stone that is still whole: runs from the notch down to the foot and branches. Only while szczelina is 0',
  ],
  swiatloSzpary: [
    0,
    4,
    0,
    '-',
    'swiatlo',
    'light that stands in the open gap and lies on the fresh break',
  ],

  lampa: [0, 3, 1, '-', 'outside', 'raking lamp that only the stone sees'],
  lampaAzymut: [
    -180,
    180,
    72,
    'deg',
    'outside',
    'where it stands: 0 at the viewer, 90 on the right',
  ],
  lampaWysokosc: [0, 80, 4, 'deg', 'outside', 'how high, seen from the middle of the stone'],
  okno: [0, 3, 1, '-', 'outside', 'tall window: the long soft highlight on the quiet plane'],
  oknoAzymut: [
    -150,
    30,
    -80,
    'deg',
    'outside',
    'its place; moving it by some 20 deg sweeps the highlight over the plane (the one slow glint while loading)',
  ],
  podSwiatlo: [
    0,
    1,
    0,
    '-',
    'skala',
    'the stone turns black against the light of the room, the gallery stays light. Near the open gap the scene does it by itself (from 3.6 m, whole at 0.8 m); the key can only add to it',
  ],
  pokoj: [
    0,
    2,
    1,
    '-',
    'outside',
    'light of the room on wall, floor and stone; 1 keeps the wall at the bone of the page',
  ],
  ekspozycja: [-3, 3, 0, 'EV', 'all', ''],

  cien: [
    0,
    1.4,
    1,
    '-',
    'outside',
    'density of the late shadow on floor and wall. The contact shadow at the foot is always there and has no number',
  ],
  cienWrab: [
    0,
    1,
    1,
    '-',
    'przed',
    'the notch in the upper edge of the late shadow; 1 is the first picture',
  ],
  cienLont: [
    0,
    1,
    0,
    '-',
    'przed',
    'the notch of the late shadow burns on like a fuse: down the wall, over the floor, to the foot of the stone (1). What it passes opens',
  ],
  cienPokoje: [
    0,
    1,
    0,
    '-',
    'przed',
    'the late shadow is a section through the stone: how bright the four places of the inside stand that the fuse has passed (cien-pokoje.js). Faint light leaves only the floor by each door',
  ],
  cienOko: [
    -1,
    1,
    0,
    'm',
    'przed',
    'the eye before that section goes aside: the places turn by their depth',
  ],
  blysk: [0, 1, 0, '-', 'przed', 'the same section as a flash, found by the hand: its strength'],
  blyskDo: [-0.6, 3.6, 3.5, 'm', 'przed', 'how far down the flash has run'],
  reka: [0, 1, 0, '-', 'przed', 'light the visitor holds over the shadow: near it the places show'],
  rekaX: [-3, 3, 0, 'm', 'przed', 'where it is: metres on the stone, to the right'],
  rekaY: [-2, 5, 1.5, 'm', 'przed', 'and up'],
  papier: [
    0,
    1,
    0,
    '-',
    'cien',
    'the room becomes the sheet of the page: wall and floor go over to the colour of the paper, the lower edge first',
  ],
  miejsce: [
    0,
    1,
    0,
    '-',
    'inside',
    'where on the way through the stone the eye is (the progress of the score): says which of the traced pictures lie on the rock (wnetrze.js)',
  ],
  impuls: [
    0,
    4,
    0,
    '-',
    'anamorfoza',
    'lime glint that runs along the rims of the strokes; zylaGdzie says how far',
  ],
  czytelne: [
    0,
    1,
    0,
    '-',
    'skala',
    'the reading light comes over the word from left to right: 0 as dim as at the entrance, 1 as traced at the pause',
  ],
  wsiak: [
    0,
    2,
    0,
    '-',
    'anamorfoza',
    'light that has sunk into the strokes and shines back out of the rock',
  ],
  cienRozwarcie: [
    0,
    1.6,
    0,
    '-',
    'cien',
    'the late shadow parts along the whole line; 1 is the last picture. Does not depend on szczelina',
  ],
  cienUskok: [
    -80,
    80,
    0,
    'mm',
    'swiatlo',
    'jolt: the right part of the late shadow slips down along its line; the shadow answers before the stone does',
  ],
  godzina: [
    0,
    72,
    0,
    'h',
    'zegar',
    'only while the canvas is lent to the section on breaches (wieczor.js): hours after the confirmation. The late lamp goes round and the shadow draws back into the stone',
  ],
  prostowanie: [
    0,
    1,
    0,
    '-',
    'cien',
    'the split of the shadow divides into five strands that straighten into the rules of the report; the figure of the shadow fades only when they stand. At 1 they lie exactly on the places given to reguly()',
  ],

  zylaGdzie: [0, 1, 0, '-', 'anamorfoza', 'how far it has run along the vein'],

  kanal: [
    0,
    1,
    0,
    '-',
    'druga-strona',
    'how far the light that sank into the letters has come in the cracks of the wall; the four chambers are reached one after another',
  ],
  dostep: [
    0,
    1,
    0,
    '-',
    'wybor',
    'branch „Dostęp”: side light passes through the layers of the niches and gathers their print',
  ],
  usuniecie: [
    0,
    1,
    0,
    '-',
    'wybor',
    'branch „Usunięcie”: the profile closes flush with the wall, the cards in PayU close by half, at Przelewy24 the light stops at the threshold, the invoice stays standing',
  ],
};

export const domyslna = () => Object.fromEntries(Object.entries(POZA).map(([k, v]) => [k, v[2]]));

/**
 * The first picture for every window, as the sculptor and the typographer laid it out: one eye, one stone; the window only moves the plate behind the
 * lens and turns the lamp of the late shadow. szer, wys: the canvas, CSS px; it is always the whole window. Which layout is for the page to say.
 * Wide: the stone's left edge at 74 % of the width, the floor line at 73.5 % of the height, the left edge of the shadow under the stem of the "d".
 * Phone: headline above, the stone in the middle, the floor below for the words and the two buttons; hung on the lower edge, so a short screen takes
 * away air and never the place of the words.
 */
export function uklad0(szer, wys, uklad = szer / wys < 1.2 ? 'wysoki' : 'szeroki') {
  if (uklad !== 'wysoki') {
    const f = wys * 1.516;
    return {
      f,
      cx: szer * 0.741 - f * 0.03,
      cy: wys * 0.7347 - f * 0.14035,
      cien: szer * 0.5158,
      wysLampy: LP0.p[1],
      wrab: SWIATLO.wrab,
    };
  }
  const f =
    wys / szer >= 2.125
      ? 2.1026 * szer
      : Math.max(60, Math.min(1.569 * szer, (wys - 346) / 0.5195));
  return {
    f,
    cx: 0.948 * szer - 0.2195 * f,
    cy: wys - 218 - 0.2643 * f,
    cien: 0.052 * szer,
    wysLampy: 2.1,
    wrab: [0.016, 2.5, 0.8, 0.8],
  };
}
const LP0 = SWIATLO.pozna,
  ODL = Math.hypot(LP0.p[0], LP0.p[2]);
/** The stone that throws the late shadow is turned towards the viewer and squeezed across the lamp: 2 x 2 over the floor. az: degrees. */
function obrotCienia(az) {
  const al = (az * Math.PI) / 180,
    t = ((az - LP0.patrz) * Math.PI) / 180,
    e = [Math.cos(al), -Math.sin(al)],
    q = LP0.sciesnij - 1,
    R = [Math.cos(t), -Math.sin(t), Math.sin(t), Math.cos(t)],
    A = [1 + q * e[0] * e[0], q * e[0] * e[1], q * e[0] * e[1], 1 + q * e[1] * e[1]];
  return [
    R[0] * A[0] + R[1] * A[1],
    R[2] * A[0] + R[3] * A[1],
    R[0] * A[2] + R[1] * A[3],
    R[2] * A[2] + R[3] * A[3],
  ];
}
/**
 * Late lamp at a distance and a height, turned until the left edge of the shadow meets the floor line at x (pixels of the picture u: { f, cx }). The stone
 * turns with it, so the outline it throws is always the one the viewer knows.
 */
export function lampaNa(
  u,
  x,
  { odl = ODL, wys = u.wysLampy, wrab = u.wrab, od = -10, po = 60 } = {},
) {
  const [ox, , oz] = SWIATLO.oko,
    [kx, , kz] = SWIATLO.krawedz,
    z = SWIATLO.sala;
  const gdzie = (az) => {
    const M = obrotCienia(az),
      D = M[0] * M[3] - M[1] * M[2],
      x2 = (kx * M[3] - kz * M[2]) / D,
      zz = (kz * M[0] - kx * M[1]) / D,
      l = [Math.sin((az * Math.PI) / 180) * odl, Math.cos((az * Math.PI) / 180) * odl],
      X = l[0] + ((x2 - l[0]) * (z - l[1])) / (zz - l[1]);
    return u.cx + (u.f * (X - ox)) / (oz - z);
  };
  let [a, b] = [od, po];
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (gdzie(m) > x) a = m;
    else b = m;
  }
  return { az: a, odl, wys, sciesnij: LP0.sciesnij, obrot: obrotCienia(a), wrab };
}
/** The late lamp of the first picture in a window. */
export function cienHero(szer, wys, uklad, rama) {
  const u = { ...uklad0(szer, wys, uklad), ...rama };
  return lampaNa(u, u.cien);
}
/** The first picture as a pose. rama: { f, cx, cy, cien } of a still with a frame of its own. */
export function pozaHero(szer, wys, uklad, rama) {
  const u = { ...uklad0(szer, wys, uklad), ...rama },
    o = SWIATLO.oko;
  return kadr({ okoX: o[0], okoY: o[1], okoZ: o[2] }, u.f, szer, wys, u.cx, u.cy);
}
/** Camera straight ahead: focal length and the point of the horizon straight in front of the eye, both in pixels of a W x H drawing. */
function kadr(oko, f, W, H, cx, cy) {
  return {
    ...domyslna(),
    ...oko,
    celX: oko.okoX,
    celY: oko.okoY,
    celZ: 0,
    fov: (2 * Math.atan(H / 2 / f) * 180) / Math.PI,
    osX: (2 * cx) / W - 1,
    osY: 1 - (2 * cy) / H,
  };
}
