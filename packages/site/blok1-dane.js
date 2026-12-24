// The first block as numbers: where the stone stands in a window, and the one event in time. Pure: no DOM, no clock.
// blok1.js plays it on the canvas; the stills of kadry/ are these same poses, made by the same renderer.

/** Share of the width where the light falls through: the gap between „trafiają” and „dane?”. Every wide still is held there (object-position). */
export const OS = 0.47;
/** Share of the height where the wall meets the floor: the headline stands on it. */
export const PODLOGA = 0.765;
const ODSTEP = 5.419; // the middle of that gap, in font sizes from the left edge of the text
const LINIA = 0.054; // from the left edge of the shadow to the line of light, in focal lengths

/** The wide picture made for a window of exactly W x H. */
export function szeroka(W, H) {
  // a window near 4:3 is narrow for the headline beside the stone: there it is a little smaller (blok1.css, the same query)
  const wers = Math.min((W / H <= 43 / 30 ? 0.0736 : 0.0764) * W, 0.1528 * H);
  const os = Math.max(0.056 * W, OS * W - ODSTEP * 0.1528 * H);
  const f = Math.min(1.68 * H, 1.195 * W);
  const prawa = W - os; // the stone ends where the menu ends
  return {
    f,
    cx: prawa - 0.245 * f,
    cy: PODLOGA * H - 0.14035 * f,
    cien: os + ODSTEP * wers - LINIA * f,
  };
}

/**
 * The stills. Wide ones cover the window and are held at (OS, PODLOGA); `media` is the query of their <source>, the last has none.
 * The canvas stands exactly on the still of its window, so nothing moves when it takes over.
 * swiatlo, px of the still: left and right end of the line of light on the wall, where it begins at the top, and how far below the
 * foot of the wall it runs over the floor (measured from the two stills; the page without a canvas draws the light there).
 */
export const KADRY = [
  { nazwa: '4x3', W: 1440, H: 1080, media: '(max-aspect-ratio: 43/30)', swiatlo: [623, 682, 236, 125] },
  { nazwa: '3x2', W: 1620, H: 1080, media: '(max-aspect-ratio: 31/20)', swiatlo: [729, 792, 203, 134] },
  { nazwa: '16x10', W: 1728, H: 1080, media: '(max-aspect-ratio: 33/20)', swiatlo: [782, 848, 199, 137] },
  { nazwa: '17x10', W: 1836, H: 1080, media: '(max-aspect-ratio: 7/4)', swiatlo: [836, 905, 196, 140] },
  { nazwa: '16x9', W: 1944, H: 1080, media: '(max-aspect-ratio: 37/20)', swiatlo: [890, 962, 193, 143] },
  { nazwa: '19x10', W: 2052, H: 1080, media: '(max-aspect-ratio: 39/20)', swiatlo: [944, 1020, 189, 145] },
  { nazwa: 'szeroki', W: 2784, H: 1160, media: '', swiatlo: [1293, 1379, 197, 159] },
];
/** Phone and upright tablet: the picture hangs on the lower right corner of the window (przekroj-mobile.css), the canvas follows scena/poza.js uklad0. */
export const WYSOKIE = [
  // f: focal length of the still in its own pixels; the rest follows from the CSS that places it. cien: the light falls between „dane?” and the stone
  { nazwa: 'wysoki', W: 780, H: 2060, rama: { f: 1640, cx: 379.5, cy: 1086.5, cien: 323 }, swiatlo: [374, 418, 779, 46] },
  { nazwa: 'niski', W: 1052, H: 1760, rama: { f: 1224, cx: 742.8, cy: 896.6, cien: 614 }, swiatlo: [655, 688, 665, 70] },
];

/** The frame of the picture in a window w x h that shows the wide still `kadr` (cover, held at OS and PODLOGA). */
export function ramaOkna(w, h, kadr) {
  const r = szeroka(kadr.W, kadr.H);
  const s = Math.max(w / kadr.W, h / kadr.H);
  const dx = (w - kadr.W * s) * OS;
  const dy = (h - kadr.H * s) * PODLOGA;
  return { f: r.f * s, cx: r.cx * s + dx, cy: r.cy * s + dy, cien: r.cien * s + dx };
}

/* ---------- the event ---------- */
const kl = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const odc = (a, b, t) => kl((t - a) / (b - a));
const gl = (t) => t * t * (3 - 2 * t);
const wyj = (t, n = 3) => 1 - (1 - t) ** n; // comes to rest
const wej = (t, n = 2) => t ** n; // gathers way

/** Length of the event in ms; before it the stone stands whole for CISZA ms on a picture that is complete. */
/** The break in the light of the room (scena.js, opcje.zlom): reach from the far rim in metres, strength, glint of the crests. */
export const ZLOM = [0.24, 11, 1];
export const DLUGOSC = 2100;
export const CISZA = 1500;
/** The moments, ms: the hairline starts, stops in the grain, runs on, the stone gives. */
export const CHWILE = { rysa: 0, zawahanie: 380, dalej: 600, zerwanie: 820 };

/** The pose of the scene at t ms of the event (only the keys that change; the camera comes from the frame). t >= DLUGOSC: the open stone at rest. */
export function poza(t) {
  const { zawahanie, dalej, zerwanie } = CHWILE;
  // the hairline: from the notch down, a stop where the grain holds, then the rest at once
  const rysa =
    t < zawahanie
      ? 0.52 * wej(odc(0, zawahanie, t), 1.25)
      : t < dalej
        ? 0.52 + 0.03 * odc(zawahanie, dalej, t)
        : 0.55 + 0.45 * wej(odc(dalej, zerwanie, t), 2.2);
  const po = t - zerwanie; // ms after the stone has given
  const szarp = odc(0, 70, po); // the jerk
  const osiada = wyj(odc(70, 1000, po), 3); // the heavy halves come to rest: short, and then they stand
  const szczelina = po <= 0 ? 0 : 5 * szarp + 29 * osiada;
  return {
    rysa: po <= 0 ? rysa : 1,
    szczelina,
    uskok: po <= 0 ? 0 : 3.2 * szarp + 0.8 * osiada,
    odchyl: po <= 0 ? 0 : 0.45 * szarp + 0.6 * osiada,
    swiatloSzpary: po <= 0 ? 0 : 0.7 * szarp + 1.3 * gl(odc(70, 900, po)),
    cienPokoje: 0,
    cienWrab: po <= 0 ? 0 : 1,
    // light falls through the gap as soon as there is one: its line is on wall and floor almost with the jerk
    cienLont: po <= 0 ? 0 : wyj(odc(0, 240, po), 1.5),
    // thin first; it widens as the halves come to rest
    cienRozwarcie: po <= 0 ? 0 : wyj(odc(240, 1200, po), 3.2),
    cienUskok: 0, // a shifted shadow shows slivers ahead of the line of light
  };
}
/* ---------- the same event without a canvas: what blok1.js needs to play it between the two stills ---------- */
/** World height, m, where the hairline begins (a little above the rib of the honed face); the scene takes it as opcje.rysaZGory. */
export const RYSA_OD = 2.93;
/**
 * The stone in a still, in focal lengths from the middle (cx, cy) of its frame; the same in every still.
 * lewa, prawa: its left edge and a line safely right of it; gora, stopa: top and foot; zebro: the rib where the honed face begins;
 * wys: height in metres of that rib above the foot (the hairline is a line on this face).
 */
export const KAMIEN = { lewa: 0.0305, prawa: 0.27, gora: -0.262, stopa: 0.2422, zebro: -0.1667, wys: 2.88 };
/** The line of the break on the honed face, top to bottom, in the same measure (from kadry/rysa-*.webp). */
export const RYSA = [
  [0.0978, -0.1667], [0.0967, -0.159], [0.0978, -0.1408], [0.0934, -0.1105], [0.0854, -0.0786], [0.0863, -0.0576], [0.0794, -0.0334],
  [0.0769, 0.0311], [0.0733, 0.0504], [0.0824, 0.0868], [0.0796, 0.1143], [0.0887, 0.1507], [0.0852, 0.1766], [0.0874, 0.2097], [0.086, 0.2411],
]; // prettier-ignore
/** How far the right half stands from the left one in the open still: at the foot, in focal lengths, and its lean in radians. */
/** The lip of the right half on the rough top face in the open still, from its tip down towards the rib: same measure as RYSA. */
export const WARGA_GORY = [
  [0.1099, -0.2088],
  [0.109, -0.1992],
  [0.1099, -0.1877],
  [0.1136, -0.1786],
];
export const POLOWA = { przesuw: 0.00482, odchyl: 0.01495 };
/** Share of the hairline (rib to foot) that is drawn when the pose says `rysa`. */
export const koniecRysy = (rysa) => kl((KAMIEN.wys - (RYSA_OD - (RYSA_OD + 0.3) * rysa)) / KAMIEN.wys);
/**
 * The light without a canvas, from the pose: how far its line has come down the wall and over the floor (0..1 each), how strong it
 * is (thin first, then as wide as the gap), and how much of the whole stone's picture still lies over the open one.
 */
export function swiatloKadru(p, po) {
  const l = p.cienLont;
  return {
    sciana: kl(0.08 + 1.05 * l), // the notch at the top lets light through at once
    podloga: odc(0.86, 1, l),
    sila: l > 0 ? 0.55 + 0.45 * p.cienRozwarcie : 0,
    caly: 1 - gl(odc(240, 800, po)),
  };
}

/** The whole stone and the open one: the two stills. */
export const CALY = poza(-1);
export const OTWARTY = poza(DLUGOSC);
