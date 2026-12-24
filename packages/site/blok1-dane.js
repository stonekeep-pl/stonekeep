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
 */
export const KADRY = [
  { nazwa: '4x3', W: 1440, H: 1080, media: '(max-aspect-ratio: 43/30)' },
  { nazwa: '3x2', W: 1620, H: 1080, media: '(max-aspect-ratio: 31/20)' },
  { nazwa: '16x10', W: 1728, H: 1080, media: '(max-aspect-ratio: 33/20)' },
  { nazwa: '17x10', W: 1836, H: 1080, media: '(max-aspect-ratio: 7/4)' },
  { nazwa: '16x9', W: 1944, H: 1080, media: '(max-aspect-ratio: 37/20)' },
  { nazwa: '19x10', W: 2052, H: 1080, media: '(max-aspect-ratio: 39/20)' },
  { nazwa: 'szeroki', W: 2592, H: 1080, media: '' },
];
/** Phone and upright tablet: the picture hangs on the lower right corner of the window (przekroj-mobile.css), the canvas follows scena/poza.js uklad0. */
export const WYSOKIE = [
  // f: focal length of the still in its own pixels; the rest follows from the CSS that places it. cien: the light falls between „dane?” and the stone
  { nazwa: 'wysoki', W: 780, H: 2060, rama: { f: 1640, cx: 379.5, cy: 1086.5, cien: 279 } },
  { nazwa: 'niski', W: 1052, H: 1760, rama: { f: 1224, cx: 742.8, cy: 896.6, cien: 560 } },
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
export const DLUGOSC = 3400;
export const CISZA = 1500;
/** The moments, ms: the hairline starts, stops in the grain, runs on, the stone gives. */
export const CHWILE = { rysa: 0, zawahanie: 430, dalej: 750, zerwanie: 1010 };

/** The pose of the scene at t ms of the event (only the keys that change; the camera comes from the frame). t >= DLUGOSC: the open stone at rest. */
export function poza(t) {
  const { zawahanie, dalej, zerwanie } = CHWILE;
  // the hairline: from the notch down, a stop where the grain holds, then the rest at once
  const rysa =
    t < zawahanie
      ? 0.52 * wej(odc(0, zawahanie, t), 1.7)
      : t < dalej
        ? 0.52 + 0.03 * odc(zawahanie, dalej, t)
        : 0.55 + 0.45 * wej(odc(dalej, zerwanie, t), 2.2);
  const po = t - zerwanie; // ms after the stone has given
  const szarp = odc(0, 70, po); // the jerk
  const osiada = wyj(odc(70, 2100, po), 4); // the heavy halves come to rest
  const szczelina = po <= 0 ? 0 : 5 * szarp + 29 * osiada;
  return {
    rysa: po <= 0 ? rysa : 1,
    szczelina,
    uskok: po <= 0 ? 0 : 3.2 * szarp + 0.8 * osiada,
    odchyl: po <= 0 ? 0 : 0.45 * szarp + 0.6 * osiada,
    swiatloSzpary: po <= 0 ? 0 : 0.7 * szarp + 1.3 * gl(odc(70, 1500, po)),
    okruchy: po <= 0 ? 0 : odc(0, 1300, po),
    cienPokoje: 0,
    cienWrab: po <= 0 ? 0 : 1,
    // light falls through the gap from the top: its line runs down the wall, over the floor and to the foot of the stone
    cienLont: po <= 0 ? 0 : wyj(odc(0, 620, po), 1.5),
    // the line is drawn thin first; it widens only when it has arrived, as the halves come to rest
    cienRozwarcie: po <= 0 ? 0 : wyj(odc(620, 2300, po), 3.2),
    cienUskok: 0, // a shifted shadow shows slivers ahead of the line of light
  };
}
/** The whole stone and the open one: the two stills. */
export const CALY = poza(-1);
export const OTWARTY = poza(DLUGOSC);
