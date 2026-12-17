// From the metres of the stone to the metres of the quarry inside it and back. The camera has one path, in the metres of the stone; here it is carried
// over without a jump, so nothing ever works with tiny differences of large numbers. Small on purpose: the first picture needs it, the quarry comes later.
import { add, dot, mul, sub } from './mat.js';
import { KU, PRZEZ, linia, przod } from './zlom.js';

export const RAZY = 11.2; // the quarry is this many times larger than the stone
const WYS = 1.5; // the eye goes in at this height; across: the middle of the gap when the split is open by 110 mm
const WEJSCIE = add([0, WYS, 0], add(mul(PRZEZ, linia(WYS) + 0.039), KU, przod(WYS) + 0.137));
export const POZIOM = 15; // the height of the eye inside
export function doWnetrza(p) {
  const q = sub(p, WEJSCIE);
  return [dot(q, PRZEZ) * RAZY, q[1] * RAZY + POZIOM, dot(q, KU) * RAZY];
}
export function naZewnatrz(P) {
  return add(
    add(add(WEJSCIE, PRZEZ, P[0] / RAZY), [0, 1, 0], (P[1] - POZIOM) / RAZY),
    KU,
    P[2] / RAZY,
  );
}
export const kierunekDoWnetrza = (v) => [dot(v, PRZEZ), v[1], dot(v, KU)];

/** The eye of the anamorphosis; it looks straight along -Z. */
export const PUNKT = { oko: [0.1, POZIOM, -7], fov: 48.5 };
/** Shape of the stage the angle of view is meant for. Inside the stone the lens keeps the width of the field and not its height: the drawing fits every window. */
export const KSZTALT = { szeroki: 1440 / 844, wysoki: 390 / 422 };
/** The traced pictures are this narrow: in a still narrower window the sides are cut, as object-fit: cover does with the stills. */
export const NAJWEZSZY = { szeroki: 4 / 3, wysoki: 390 / 960 };
