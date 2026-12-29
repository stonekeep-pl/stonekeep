// The split: where it runs. Its relief lives on the card (pole.glsl.js); the page needs only the line, its direction and where the front of the stone is.
import { AZYMUT, KAMIEN, RYSA } from './kamien-dane.js';
const a0 = (AZYMUT * Math.PI) / 180;
export const PRZEZ = [Math.cos(a0), 0, -Math.sin(a0)],
  KU = [Math.sin(a0), 0, Math.cos(a0)]; // across the split (to the right for the viewer) and towards the viewer
let tab = null;
/** The exact line as the card computed it: 1024 heights from -0.3 to 3.3, every second number. */
export const ustawLinie = (t) => (tab = t);
/** Where the split is at height y on the front of the stone: exactly the line of the late shadow. */
export function linia(y) {
  if (tab) return tab[2 * Math.min(1023, Math.max(0, Math.round(((y + 0.3) / 3.6) * 1024 - 0.5)))];
  let i = 1;
  while (i < RYSA.length - 1 && RYSA[i][1] > y) i++;
  const [p, q] = [RYSA[i - 1], RYSA[i]];
  return p[0] + (q[0] - p[0]) * Math.min(1, Math.max(0, (p[1] - y) / (p[1] - q[1])));
}
/** How far towards the viewer the honed face is at height y, right on the line. */
export function przod(y) {
  const [n, , , d] = [KAMIEN.gladkie[0][0], 0, 0, KAMIEN.gladkie[0][0][3]],
    i = RYSA.findIndex((p) => p[1] <= y),
    [p, q] = [RYSA[i - 1], RYSA[i]],
    x = p[0] + ((q[0] - p[0]) * (p[1] - y)) / (p[1] - q[1]);
  return (d - n[0] * PRZEZ[0] * x - n[1] * y - n[2] * PRZEZ[2] * x) / (n[0] * KU[0] + n[2] * KU[2]);
}
