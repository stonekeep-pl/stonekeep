// The evening of the section „Gdy dojdzie do naruszenia”, for the one picture of the page while it is lent to it (PLOTNO.md). The same stone, the same room and
// the same line of the floor as on the first screen. The late lamp is now the strongest light. It goes round the stone with the hours after the confirmation,
// so the shadow measures the 72 hours and draws back into the stone. Frames and tones are those of the creative director's stills
// (kadry/dol/naruszenie-*.webp), so the still and the picture that takes its place are the same.
import { lampaNa, pozaHero } from './poza.js';

/**
 * Frames of the stills in their own pixels: width and height of the file, focal length, the point straight ahead, where the left edge of the shadow stands
 * after 0 and after 72 hours; height of the lamp; share of the height over which the picture runs into the colour of the section below.
 */
export const KADRY_ZEGARA = {
  szeroki: {
    w: 1920,
    h: 1530,
    f: 1651.196,
    cx: 1373.184,
    cy: 561.731,
    x0: 475,
    x72: 1480,
    wys: 1.75,
    dno: 0.2,
  },
  wysoki: {
    w: 780,
    h: 1688,
    f: 1640.028,
    cx: 380.014,
    cy: 818.546,
    x0: 60,
    x72: 560,
    wys: 1.9,
    dno: 0.07,
  },
  tablet: {
    w: 1230,
    h: 1770,
    f: 2408.085,
    cx: 671.425,
    cy: 806.543,
    x0: 90,
    x72: 800,
    wys: 1.9,
    dno: 0.07,
  },
};
/** The stills begin in the colour of the section above and end in that of the section below. The live picture gets the same edges as a layer of its own. */
const BRZEGI = { gora: [38, 38, 38, 0.1], dol: [80, 75, 66] };
export function brzegi({ gora, wysokosc, dno }) {
  const kroki = Array.from({ length: 9 }, (_, i) => i / 8),
    z = (t) => t * t * (3 - 2 * t),
    [r, g, b, ile] = BRZEGI.gora,
    [r2, g2, b2] = BRZEGI.dol,
    px = (v) => `${v.toFixed(2)}px`;
  return [
    `linear-gradient(to bottom,${kroki.map((t) => `rgb(${r} ${g} ${b}/${z(1 - t).toFixed(4)}) ${px(gora + t * ile * wysokosc)}`).join()})`,
    `linear-gradient(to bottom,${kroki.map((t) => `rgb(${r2} ${g2} ${b2}/${z(t).toFixed(4)}) ${px(gora + (1 - dno + t * 0.92 * dno) * wysokosc)}`).join()})`,
  ].join();
}
const E = 0.135 / 1.09; // his exposure against that of the day
const sc = (v, k) => v.map((q) => q * k);
/**
 * How the light of the room falls off in the evening against the day, for red, green and blue: exponents of a square surface over the wall (across, up) and
 * the floor (across, depth), measured on his stills.
 */
const SCIANA = [
  [-2.278, -0.0566, -0.0323, -0.0078, -0.001, -0.0059],
  [-2.2542, -0.0571, -0.0316, -0.008, -0.0014, -0.0068],
  [-2.1961, -0.0568, -0.0358, -0.0084, -0.0018, -0.0074],
];
const PODLOGA = [
  [-2.3197, 0.004, 0.025, -0.004, -0.002, -0.0057],
  [-2.3032, 0.0026, 0.0273, -0.0046, -0.0024, -0.0063],
  [-2.2217, 0.0076, 0.0231, -0.0052, -0.004, -0.0067],
];
const spad = ([a, b, c, d, e, f], x, y) =>
  Math.exp(a + b * x + c * y + d * x * x + e * x * y + f * y * y);

/**
 * kadr: { f, cx, cy, x0, x72, wys } in pixels of the canvas. Gives the pose for an hour (0..72) and the light for scena.gosc().
 */
export function wieczor(kadr) {
  const godzina = (h) => kadr.x0 + ((kadr.x72 - kadr.x0) * h) / 72,
    klucz = [kadr.f, kadr.cx, kadr.x0, kadr.x72].join(' ');
  return {
    poza: (h, szer, wys) => ({
      ...pozaHero(szer, wys, 'szeroki', kadr),
      godzina: h,
    }),
    swiatlo: {
      klucz: (p) => `${klucz} ${p.godzina}`,
      lampa: (p) =>
        lampaNa(kadr, godzina(p.godzina), {
          odl: 7.4,
          wys: kadr.wys,
          // the light gap in the shadow: the split, 4 cm open, thinner towards the foot
          wrab: [0.0192, 0.55, 0.5, 1],
          od: -70,
          po: 62,
        }),
      swiatlo: (p) => ({
        lampa: sc([44, 43.7, 42.8], E),
        lampy: [sc([46, 44.4, 41], E), sc([38.7, 37.53, 35.64], E), sc([9.6, 9.92, 10.24], E)],
        bazalt: [0.061, 0.7, 0.047, 0.31, 0.043, 0.05, -1, 0.03],
        odbite: 0.3,
        druk: {
          uTonK: [1.09 * (1 - (0.18 * p.godzina) / 72), 1.25, 0, 0],
          uSila: [0.926, 0.923],
          uBarwa: [1, 1.0105, 1.0265],
        },
      }),
      tlo: [0.2, 0.12, 0.2, 0.2].map((k) => [k * E, k * E * 0.985, k * E * 0.955]),
      /** The baked light of the day, darkened to the evening: upper half the wall (across, up to 6 m), lower half the floor (across, depth from the wall). */
      pokoj(dom, { x0, x1, z0, z1 }) {
        const d = new Float32Array(dom.length);
        for (let j = 0; j < 128; j++)
          for (let i = 0; i < 128; i++) {
            const k = (j * 128 + i) * 4,
              x = x0 + ((i + 0.5) / 128) * (x1 - x0),
              t = ((j % 64) + 0.5) / 64,
              [w, y] = j < 64 ? [SCIANA, 6 * t * t] : [PODLOGA, (z1 - z0) * t * t];
            for (let c = 0; c < 3; c++) d[k + c] = dom[k + c] * spad(w[c], x, y);
            d[k + 3] = dom[k + 3];
          }
        return d;
      },
    },
  };
}
