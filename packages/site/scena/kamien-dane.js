// The chosen stone in numbers, made by narzedzia/zamroz-kamien.mjs. Do not edit by hand.
/** Line of the split on the front, from the top down: [across for the viewer, height], metres; azimuth of the split, degrees. */
export const RYSA = [
  [-0.1, 3.3],
  [-0.112, 2.82],
  [-0.14, 2.63],
  [-0.132, 2.53],
  [-0.162, 2.32],
  [-0.212, 2.12],
  [-0.205, 1.99],
  [-0.252, 1.82],
  [-0.268, 1.4],
  [-0.292, 1.26],
  [-0.232, 1.02],
  [-0.25, 0.84],
  [-0.19, 0.6],
  [-0.215, 0.42],
  [-0.2, 0.2],
  [-0.21, 0],
  [-0.21, -0.3],
];
export const AZYMUT = -4;
/** pudlo: box of the stone; gladkie: honed faces [plane, middle and swell]; sciecie: slope of the sheared top under the grain; tor: its track */
export const KAMIEN = {
  pudlo: [-0.625, -0.03, -0.635, 0.855, 3.395, 0.545],
  gladkie: [
    [
      [-0.587771, 0.006981, 0.808997, 0.372243],
      [-0.12, 1.5, 0.36, 0.07],
    ],
    [
      [-0.951042, 0.005585, 0.309012, 0.550866],
      [-0.5757, 0.6, 0, 0],
    ],
  ],
  sciecie: [0.571497, 0.649295, 0.501805, 1.814091],
  tor: [
    [-0.448883, 3.228742, -0.031389],
    [-0.279297, 3.054867, -0.01953],
    [-0.109712, 2.900821, -0.007672],
  ],
};
/** Light, room, matter and the first drawing as the sculptor set them; places from the foot of the stone. */
export const SWIATLO = {
  oko: [-0.8, 1.6, 6.9],
  lampa: { p: [7.573555, 4.4, -3.858919], L: [9.2, 9.35, 9.5], r: 0.16 },
  lampy: [
    {
      p: [-4.750436, 3.2, 2.115031],
      u: [0.203368, 0, 0.456773],
      v: [0, 2.6, 0],
      L: [11, 11.1, 11.4],
      spec: 1,
      diff: 0.1,
      edge: 0.9,
    },
    {
      p: [0.1, 4.7, -2],
      u: [-1.6, 0, 0],
      v: [0, 0.6, 0.85],
      L: [43, 41.7, 39.6],
      spec: 0.2,
      diff: 1,
      edge: 0.6,
    },
    {
      p: [-2.755448, 2, -3.16978],
      u: [-0.377355, 0, 0.32803],
      v: [0, 2.2, 0],
      L: [2.4, 2.48, 2.56],
      spec: 1,
      diff: 0,
      edge: 0.7,
    },
  ],
  krawedz: [-0.5785, 0.6, 0.002],
  env: {
    sufit: [0.62, 0.61, 0.59],
    hala: [0.28, 0.274, 0.264],
    prawa: [0.4, 0.392, 0.38],
    lewa: [0.44, 0.431, 0.414],
  },
  flaga: 0.35,
  sala: -4.5,
  podloga: { a: [0.865, 0.824, 0.754], f0: 0.03, r: 0.32, fuga: 0.004, plyta: 0 },
  sciana: [0.875, 0.834, 0.768],
  bazalt: [0.026, 0.7, 0.02, 0.31, 0.043, 0.046, 0.6, 0.03],
  mika: [210, 0.7, 0.28, 0.1],
  kant: 0.9,
  wrab: [0.0125, 2.5, 0.8, 0.8],
  ton: { exp: 1.09, biel: 2.6, nasyc: 1.25, ziarno: 0.004, krzywa: [1.24, 0.97, 0.25, 0.245] },
  pozna: {
    p: [5.251103, 1.95, 8.274414],
    r: 0.034,
    L: [1, 0.974, 0.915],
    sila: [0.6, 0.54],
    rowne: [0.16, 2.75],
    blask: [0.4, 2, 8.5, 0.8],
    patrz: -4,
    sciesnij: 1.12,
    os: [0, 0],
  },
  przesun: [2.4, 0, 0],
};
