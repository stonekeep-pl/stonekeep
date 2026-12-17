// The pose: one flat record of numbers, the only thing the time-line says to the scene. No DOM here, no WebGL.
// Two poses can be mixed key by key. POZA.md is made from this table: node narzedzia/poza-md.mjs
import { PUNKT, naZewnatrz } from './przejscie.js';
import { KAMIEN, SWIATLO } from './kamien-dane.js';
import { KU, PRZEZ, przod } from './zlom.js';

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
  okruchy: [
    0,
    1,
    0,
    '-',
    'swiatlo',
    'crumbs and a little dust that the break throws out: share of their fall, 0 and 1 show nothing',
  ],

  ziarno: [0, 6, 0, '-', 'swiatlo', 'size of the grain of sand; 0 hides it, 1 is 14 mm across'],
  ziarnoX: [
    -3,
    3,
    0,
    'm',
    'swiatlo',
    'its place. torZiarna(t) gives a whole run: rolls down the sheared face, over the edge, into the crack',
  ],
  ziarnoY: [-1, 4, 3, 'm', 'swiatlo', ''],
  ziarnoZ: [-3, 3, 0, 'm', 'swiatlo', ''],
  ziarnoObrot: [-7200, 7200, 0, 'deg', 'swiatlo', 'how far it has rolled'],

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

/** Mixes two poses key by key; a key missing in one of them is taken from the other. t may be an object { key: t } with '*' for the rest. */
export function miesz(a, b, t) {
  const o = { ...a };
  for (const k in b) {
    const s = typeof t === 'number' ? t : (t[k] ?? t['*'] ?? 0);
    o[k] = k in a ? a[k] + (b[k] - a[k]) * s : b[k];
  }
  return o;
}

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
  { odl = ODL, wys = u.wysLampy, wrab = u.wrab, od = 10, po = 60 } = {},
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

/** Poses with a name of their own, filled in by the scene as they are built. punkt: the only place from which users.pesel is whole. */
const oko = naZewnatrz(PUNKT.oko),
  cel = naZewnatrz([PUNKT.oko[0], PUNKT.oko[1], PUNKT.oko[2] - 11.2]);
const punkt = {
  okoX: oko[0],
  okoY: oko[1],
  okoZ: oko[2],
  celX: cel[0],
  celY: cel[1],
  celZ: cel[2],
  fov: PUNKT.fov,
  osX: 0.325,
  osY: 0.04,
  swiat: 1,
};
export const KADRY = {
  szeroki: { punkt },
  wysoki: { punkt: { ...punkt, osX: 0, osY: 0.09 } },
};
const PRZOD = przod(oko[1]) - 0.045,
  OS = oko; // depth of the ribbon behind the lips at the height of the eye; the axis of the way in
const plynnie = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * u * (u * (6 * u - 15) + 10);
};
/**
 * The way in, t 0..1 from the first picture to KADRY[uklad].punkt: camera keys only. The distance to the gap shrinks by a constant factor and
 * from t = 0.72 the eye runs along the line of sight. The eye passes the lips at t = DROGA.wargi:
 * there the crack must already be open by 110 mm (8 cm of free room on both sides). For the way out run t back.
 */
export const DROGA = { wargi: 0.8 };
export function droga(t0, hero, uklad = 'szeroki') {
  const t = Math.min(1, Math.max(0, t0)) ** 2.142; // the lips fall on 0.8
  const P = KADRY[uklad].punkt,
    H = [hero.okoX, hero.okoY, hero.okoZ],
    q = H.map((v, i) => v - OS[i]),
    bok = PRZEZ[0] * q[0] + PRZEZ[2] * q[2],
    k0 = KU[0] * OS[0] + KU[2] * OS[2];
  const D0 = KU[0] * q[0] + KU[2] * q[2] + k0 - PRZOD,
    D1 = k0 - PRZOD,
    W = 0.78; // distance to the ribbon at the start and, below zero, at the point
  const c = Math.log((D0 + W) / (D1 + W)),
    D = (D0 + W) * Math.exp(-c * t) - W,
    s = Math.max(0, (D - 0.35) / (D0 - 0.35));
  const b = bok * s ** 1.12 * (1 - plynnie(0.2, 0.5, t)),
    y = P.okoY + (H[1] - P.okoY) * (1 - plynnie(0.05, 0.5, t)),
    w = plynnie(0, 0.5, t),
    r = D - D1;
  const o = [OS[0] + PRZEZ[0] * b + KU[0] * r, y, OS[2] + PRZEZ[2] * b + KU[2] * r],
    m = (a, z, u) => a + (z - a) * u;
  // Straight ahead at the start, along the axis at the end: the direction turns by four degrees on the way. The words stay on the left all the time.
  return {
    okoX: o[0],
    okoY: o[1],
    okoZ: o[2],
    celX: o[0] - KU[0] * w,
    celY: o[1],
    celZ: o[2] - 1 + (1 - KU[2]) * w,
    fov: m(hero.fov, P.fov, plynnie(0.15, 0.95, t)),
    osX: m(hero.osX, P.osX, w),
    osY: m(hero.osY, P.osY, w),
  };
}
/** Camera keys for an eye inside the quarry, metres inside; obrot: degrees to the right of the axis, w gore: degrees up. */
export function zWnetrza([x, y, z], obrot, gora, reszta) {
  const e = naZewnatrz([x, y, z]),
    a = (obrot * Math.PI) / 180,
    b = (gora * Math.PI) / 180,
    d = [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)];
  return {
    okoX: e[0],
    okoY: e[1],
    okoZ: e[2],
    celX: e[0] + PRZEZ[0] * d[0] + KU[0] * d[2],
    celY: e[1] + d[1],
    celZ: e[2] + PRZEZ[2] * d[0] + KU[2] * d[2],
    osY: reszta.osX > 0.3 ? 0 : 0.09,
    przechyl: 0,
    ...reszta,
  };
}
// Round the edge of the letter: places of the eye (X, Z) and how far it has turned
const SLAD = [
  [0.1, -7, 0],
  [0.22, -10.2, 4],
  [0.36, -13.4, 24],
  [-0.75, -16.0, 57],
  [-3.1, -17.6, 80],
];
/** From the point round the edge of the last letter to the other side, t 0..1. Camera keys only. */
export function druga(t, uklad = 'szeroki') {
  const n = SLAD.length - 1,
    f = Math.min(n - 1e-6, Math.max(0, t) * n),
    i = Math.floor(f),
    u = f - i,
    p = [SLAD[Math.max(0, i - 1)], SLAD[i], SLAD[i + 1], SLAD[Math.min(n, i + 2)]];
  const cr = (j) =>
    0.5 *
    (2 * p[1][j] +
      (p[2][j] - p[0][j]) * u +
      (2 * p[0][j] - 5 * p[1][j] + 4 * p[2][j] - p[3][j]) * u * u +
      (3 * p[1][j] - p[0][j] - 3 * p[2][j] + p[3][j]) * u ** 3);
  const P = KADRY[uklad].punkt,
    tel = uklad === 'wysoki',
    w = plynnie(0.15, 0.95, t);
  return zWnetrza([cr(0), PUNKT.oko[1], cr(1)], cr(2), 0, {
    fov: P.fov + ((tel ? 57.5 : 51.5) - P.fov) * w,
    osX: P.osX + ((tel ? 0.04 : 0.379) - P.osX) * w,
  });
}
Object.assign(KADRY.szeroki, {
  druga: druga(1, 'szeroki'),
  dostep: zWnetrza([-2.8, 15.05, -17.65], 79, 0, { fov: 54.3, osX: 0.345 }),
  usuniecie: zWnetrza([-2.75, 14.95, -17.35], 81, 0, { fov: 53.5, osX: 0.414 }),
});
Object.assign(KADRY.wysoki, {
  druga: druga(1, 'wysoki'),
  dostep: zWnetrza([-2.8, 15.05, -17.65], 79, 0, { fov: 60.5, osX: -0.01 }),
  usuniecie: zWnetrza([-2.75, 14.95, -17.35], 81, 0, { fov: 59.7, osX: 0.09 }),
});
const CIEMNIA = { dostep: [-2.8, 15.05, -17.65, 79], usuniecie: [-2.75, 14.95, -17.35, 81] }; // where the eye stands at the choice
const WSPINACZKA = [
  [-2.35, 15.75, -17.9, 59, 0],
  [-1.3, 17.1, -19.3, 33, 1],
  [0.15, 18.9, -23.2, 10, 1],
  [1.2, 19.8, -29.5, 1.5, 0],
  [1.6, 20, -37.5, 0, 0],
  [1.66, 20, -43.9, 0, 0],
];
/** Where the split of the late shadow stands on the wall at the height of the eye, and how near the eye comes to it. */
const ROZDARCIE = { odKrawedzi: 0.69, y: 1.95, odl: 1.75 };
/** Where the left edge of the late shadow stands on the wall: the lamp is turned per window, so the place belongs to the window. */
const krawedz = (hero, [w, h], uklad) => {
  const u = uklad0(w, h, uklad);
  return hero.okoX + ((u.cien - u.cx) / u.f) * (hero.okoZ - SWIATLO.sala);
};
/**
 * The way out, t 0..1. To WYJSCIE.swiatlo inside: it turns away from the niches, climbs over the middle wall and runs into the blade of light until nothing
 * else is in the frame. That place lies in the room, 1 m before the wall: there the pose goes from the quarry to the gallery (swiat 1 to 0) and nobody sees it.
 * Then along the wall to the split of the shadow, and back from it to the first picture. The stone is closed by then.
 */
export const WYJSCIE = { swiatlo: 0.56, cien: 0.7 };
export function wyjscie(
  t0,
  hero,
  uklad = 'szeroki',
  galaz = 'dostep',
  okno = uklad === 'wysoki' ? [390, 844] : [1440, 900],
) {
  const t = Math.min(1, Math.max(0, t0)),
    tel = uklad === 'wysoki',
    S0 = KADRY[uklad][galaz],
    m = (a, z, u) => a + (z - a) * u;
  if (t < WYJSCIE.swiatlo) {
    const W = [[...CIEMNIA[galaz], 0], ...WSPINACZKA],
      n = W.length - 1,
      f = Math.min(n - 1e-6, (t / WYJSCIE.swiatlo) * n),
      i = Math.floor(f),
      u = f - i,
      q = [W[Math.max(0, i - 1)], W[i], W[i + 1], W[Math.min(n, i + 2)]],
      cr = (j) =>
        0.5 *
        (2 * q[1][j] +
          (q[2][j] - q[0][j]) * u +
          (2 * q[0][j] - 5 * q[1][j] + 4 * q[2][j] - q[3][j]) * u * u +
          (3 * q[1][j] - q[0][j] - 3 * q[2][j] + q[3][j]) * u ** 3),
      w = plynnie(0, 0.75, t / WYJSCIE.swiatlo);
    return zWnetrza([cr(0), cr(1), cr(2)], cr(3), cr(4), {
      fov: m(S0.fov, tel ? 52 : 46, w),
      osX: m(S0.osX, 0, w),
      osY: m(S0.osY, 0, w),
    });
  }
  const E = naZewnatrz(WSPINACZKA.at(-1).slice(0, 3)),
    R = { ...ROZDARCIE, x: krawedz(hero, okno, uklad) + ROZDARCIE.odKrawedzi },
    z0 = SWIATLO.sala + R.odl,
    u = plynnie(0, 1, (t - WYJSCIE.swiatlo) / (WYJSCIE.cien - WYJSCIE.swiatlo)),
    s = plynnie(0, 1, (t - WYJSCIE.cien) / (1 - WYJSCIE.cien)),
    D = hero.okoZ - SWIATLO.sala,
    d = R.odl * (D / R.odl) ** s,
    g = (d - R.odl) / (D - R.odl),
    x = t < WYJSCIE.cien ? m(E[0], R.x, u) : m(R.x, hero.okoX, g),
    y = t < WYJSCIE.cien ? m(E[1], R.y, u) : m(R.y, hero.okoY, g),
    z = t < WYJSCIE.cien ? m(E[2], z0, u) : SWIATLO.sala + d,
    k = t < WYJSCIE.cien ? 1 - u : 0,
    fov = m(tel ? 52 : 46, hero.fov, s);
  return {
    okoX: x,
    okoY: y,
    okoZ: z,
    celX: x - KU[0] * k,
    celY: y,
    celZ: z - 1 + (1 - KU[2]) * k,
    fov,
    osX: m(0, hero.osX, s),
    osY: m(0, hero.osY, s),
  };
}
/**
 * The run of the grain, t 0..1: to 0.45 it rolls down the sheared face to the mouth of the crack, then it falls in between the halves.
 * Give it size with the key ziarno. The turn is that of a real roll: path through radius.
 */
export function torZiarna(t) {
  const [A, S, B] = KAMIEN.tor,
    u = Math.min(1, t / 0.45),
    v = Math.max(0, (t - 0.45) / 0.55),
    s = u ** 1.35,
    r = 0.014;
  const hop = 0.018 * Math.abs(Math.sin(u * 9.4)) * (1 - u) * Math.min(1, u * 6); // it is not round
  const p = A.map((a, i) => a + (4 * S[i] - 3 * a - B[i]) * s + 2 * (a + B[i] - 2 * S[i]) * s * s); // the sheared top is a little hollow: a curve through three places of it
  return {
    ziarnoX: p[0] + 0.012 * v,
    ziarnoY: p[1] + hop - 2.25 * v,
    ziarnoZ: p[2] + 0.07 * v,
    ziarnoObrot: -((0.42 * s + 0.5 * v) / r) * 57.3,
  };
}
/** Keys the picture answers to; the document POZA.md marks them. */
export const RYSOWANE = Object.keys(POZA);
