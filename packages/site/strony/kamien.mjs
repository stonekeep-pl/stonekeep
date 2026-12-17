// The other side of the stone: what the two pages behind the split button share, drawn from one curve (scena/pekniecie.js).
// Everything here is aria-hidden decoration; the words of the pages never depend on it.
import { linia } from '../scena/pekniecie.js';

const d = (pts) => `M${pts.map(([x, y]) => `${+x.toFixed(1)} ${+y.toFixed(1)}`).join('L')}Z`;
const svg = (klasa, box, srodek) =>
  `<svg class="${klasa}" aria-hidden="true" focusable="false" viewBox="${box}" preserveAspectRatio="none">${srodek}</svg>`;

/** A joint that is still open: the fracture curve lying, wide at the mouth (left), almost shut at the far end. n chooses another stretch of it. */
export const fuga = (n) => {
  const [od, kon] = [[0, 1], [0.12, 0.93], [0.06, 1], [0, 0.86]][n % 4];
  const krzywa = linia(1000, { amp: 10, poziom: true, lustro: n % 2 === 1, od, do: kon, y: 40 });
  // the mouth: the light on the paper narrows into the stone, so the first stretch needs more points than the curve has
  const y = (x) => {
    const i = Math.max(1, krzywa.findIndex(([a]) => a >= x));
    const [[x0, y0], [x1, y1]] = [krzywa[i - 1], krzywa[i]];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  };
  const os = [0, 14, 30, 48, 70, ...krzywa.map(([x]) => x).filter((x) => x > 80)].map((x) => [x, y(x) - y(0) + 40]);
  const w = (x) => 1.2 + 10 * (1 - x / 1000) ** 1.6 + 7 * Math.max(0, 1 - x / 90) ** 1.5;
  const gora = os.map(([x, v]) => [x, v - w(x)]);
  const dol = os.map(([x, v], i) => [x, v + w(x) * (x < 80 ? 1 : i % 2 ? 0.8 : 1.1)]);
  // the lower face of the break, seen only inside the stone
  const wnetrze = os.map((p, i) => [p, i]).filter(([[x]]) => x > 80);
  const lico = [
    ...wnetrze.map(([[x, v]]) => [x, v]),
    ...wnetrze.map(([[x, v], i], k) => [x, v + (k ? w(x) * (i % 2 ? 1.75 : 1.5) + 1.2 : 0)]).reverse(),
  ];
  return svg(
    'fuga',
    '0 0 1000 80',
    `<path class="lico" d="${d(lico)}"/><path d="${d([...gora, ...dol.reverse()])}"/>`,
  );
};

/** The sign of the state: the slab of the button, small, its joint open. Lime: something waits here. */
export const znakOtwarta = (() => {
  const s = linia(100, { amp: 5 });
  const lewa = [[0, 0], ...s.map(([x, y]) => [x + 24, y]), [0, 100]];
  const prawa = [[70, 0], ...s.map(([x, y]) => [x + 37, y]), [70, 100]];
  return svg(
    'czeka',
    '0 0 70 100',
    `<path class="czeka-s" d="${d([[16, 1], [54, 1], [54, 99], [16, 99]])}"/><path d="${d(lewa)}"/><path d="${d(prawa)}"/>`,
  );
})();

/** The joint beside one entry: shut (a thin line, done) or still open (light comes through, a person is needed). */
export const spoina = (otwarta) => {
  const os = linia(100, { amp: 2.2, x: 5 });
  const w = otwarta ? 1.5 : 0.45;
  return svg(
    `spoina ${otwarta ? 'swieci' : 'zamknieta'}`,
    '0 0 10 100',
    `<path d="${d([...os.map(([x, y]) => [x - w, y]), ...os.map(([x, y]) => [x + w, y]).reverse()])}"/>`,
  );
};
