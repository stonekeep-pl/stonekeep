// The split of the stone, as the page draws it: the crack of the slab, the border of „Co zostaje u Ciebie”, the final frame. One curve, the same that
// cuts the stone, its late shadow and the rules of the report. Made by narzedzia/pekniecie.mjs from the sculptor's own line; not edited by hand. No imports.

/** [t, d]: t along the split, 0 at the sheared top, 1 at the foot; d sideways, -1..1, to the right for whoever stands before the stone. */
export const PUNKTY = [
  [0, 1],
  [0.028, 0.978],
  [0.093, 0.671],
  [0.128, 0.755],
  [0.2, 0.428],
  [0.269, -0.122],
  [0.314, -0.049],
  [0.372, -0.563],
  [0.517, -0.738],
  [0.565, -1],
  [0.648, -0.343],
  [0.711, -0.537],
  [0.793, 0.119],
  [0.855, -0.155],
  [0.931, 0.009],
  [1, -0.1],
];
/** The same line with its knots only, for small drawings (a slab of 60 px). */
export const WEZLY = [
  [0, 1],
  [0.128, 0.755],
  [0.269, -0.122],
  [0.314, -0.049],
  [0.372, -0.563],
  [0.565, -1],
  [0.648, -0.343],
  [0.711, -0.537],
  [0.793, 0.119],
  [0.855, -0.155],
  [1, -0.1],
];
/** d = 1 is this share of the length: with it the split has its true proportion. */
export const WYCHYLENIE = 0.0313;

/** How far to the side the split is at t. */
export function bok(t, punkty = PUNKTY) {
  let i = 1;
  while (i < punkty.length - 1 && punkty[i][0] < t) i++;
  const [a, b] = [punkty[i - 1], punkty[i]];
  return a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0] || 1)));
}
/**
 * Points in px. dlugosc: how long the split is drawn; amp: px for d = 1 (left out: true proportion); poziom: lying, its top on the left;
 * lustro: mirrored, as in the late shadow on the wall; x, y: where its axis begins; od, do: only this part of it.
 */
export function linia(
  dlugosc,
  {
    amp = WYCHYLENIE * dlugosc,
    poziom = false,
    lustro = false,
    x = 0,
    y = 0,
    od = 0,
    do: kon = 1,
    punkty = PUNKTY,
  } = {},
) {
  const p = [
    [od, bok(od, punkty)],
    ...punkty.filter(([t]) => t > od && t < kon),
    [kon, bok(kon, punkty)],
  ];
  return p.map(([t, d]) => {
    const w = ((t - od) / (kon - od || 1)) * dlugosc,
      b = (lustro ? -d : d) * amp;
    return poziom ? [x + w, y + b] : [x + b, y + w];
  });
}
/** The same as the d of an SVG path. */
export const sciezka = (dlugosc, opcje) =>
  linia(dlugosc, opcje)
    .map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`)
    .join('');
