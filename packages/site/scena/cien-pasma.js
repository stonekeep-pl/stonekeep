// The late shadow becomes the report: where it lies on the wall, how it is cut into five bands along its own outline, and the way of every band to its rule.
// Plain numbers, no WebGL: the scene draws with them (glsl.js, ARKUSZ), the tools measure them.
import { clamp } from './mat.js';

export const ILE = 5;
const plynnie = (a, b, x) => {
  const u = clamp((x - a) / (b - a));
  return u * u * u * (u * (6 * u - 15) + 10);
};
const mix = (a, b, t) => a + (b - a) * t;
const WIERSZY = 256; // rows of the table that says where the split opens

const RZEDOW = 512; // rows of the slide for the outline of the stone, from 0.1 m under the floor to 3.5 m
/**
 * The outline of the stone on the slide of the lamp: of all its vertices only the outermost of every row, for each half, and the highest; [u, y, 1 for the right
 * half, ...]. Made once for a lamp; everything that asks how far the shadow reaches works with these few points. Slide: uLs the lamp, uSn and uSu the plane
 * (glsl.js, SLAJD); linia(y): the split.
 */
export function zarysKamienia(czesci, { uLs: [lx, ly, lz], uSn: n, uSu: s }, linia) {
  const skraj = new Float32Array(RZEDOW * 8).fill(NaN), // for every row and half: the leftmost and the rightmost, u and y
    gora = [
      [0, -1],
      [0, -1],
    ],
    granica = Float32Array.from(
      { length: RZEDOW },
      (_, r) => -linia(((r + 0.5) / RZEDOW) * 3.6 - 0.1),
    );
  for (const { wierzcholki, n: ile } of czesci) {
    const v = new DataView(wierzcholki.buffer ?? wierzcholki, wierzcholki.byteOffset ?? 0);
    for (let i = 0; i < ile; i++) {
      const x = v.getFloat32(i * 28, true),
        h = v.getFloat32(i * 28 + 4, true),
        z = v.getFloat32(i * 28 + 8, true),
        a = lx - x,
        b = ly - h,
        c = lz - z,
        k = -(x * n[0] + h * n[1] + z * n[2]) / (a * n[0] + b * n[1] + c * n[2]), // from the vertex back to the lamp until the plane of the slide
        y = h + b * k,
        u = (x + a * k) * s[0] + y * s[1] + (z + c * k) * s[2],
        r = Math.max(0, Math.min(RZEDOW - 1, Math.floor(((y + 0.1) / 3.6) * RZEDOW))),
        p = u < granica[r] ? 1 : 0,
        j = (r * 2 + p) * 4;
      if (!(u >= skraj[j])) {
        skraj[j] = u;
        skraj[j + 1] = y;
      }
      if (!(u <= skraj[j + 2])) {
        skraj[j + 2] = u;
        skraj[j + 3] = y;
      }
      if (y > gora[p][1]) gora[p] = [u, y];
    }
  }
  const o = gora.flatMap(([u, y], p) => (y > 0 ? [u, y, p] : []));
  for (let j = 0; j < skraj.length; j += 2)
    if (!Number.isNaN(skraj[j])) o.push(skraj[j], skraj[j + 1], (j >> 2) & 1);
  return Float32Array.from(o);
}

/**
 * The shadow on the wall. rzuc(u, y): a point of the slide thrown onto the wall, [x, y]; zarys: zarysKamienia; linia(y): the split; rozw: how the halves of the shadow have parted [left, right, their turns], uskok: the right one slipped.
 * Gives the piece of the wall to print, for each band its piece of the print [left, right, middle, half height], and the open split over the height.
 */
export function wycinek({ rzuc, zarys, linia, rozw, uskok }) {
  // a point of the whole stone's shadow after the parting: the inverse of what the shader does
  const rozsun = (u, y, prawa) => {
    const zn = prawa ? -1 : 1,
      k = prawa ? rozw[2] : -rozw[3],
      c = Math.cos(k),
      d = Math.sin(k);
    return [c * u + d * y + zn * (prawa ? rozw[0] : rozw[1]), c * y - d * u - (prawa ? 0 : uskok)];
  };
  let x0 = 1e9,
    x1 = -1e9,
    y1 = 0;
  const P = [];
  for (let i = 0; i < zarys.length; i += 3) {
    const q = rzuc(...rozsun(zarys[i], zarys[i + 1], zarys[i + 2] > 0));
    if (!q) continue;
    P.push(q);
    x0 = Math.min(x0, q[0]);
    x1 = Math.max(x1, q[0]);
    y1 = Math.max(y1, q[1]);
  }
  const m = 0.04, // a little of the bare wall around it
    W = [x0 - m, 0, x1 - x0 + 2 * m, y1 + m],
    naU = (x) => (x - W[0]) / W[2],
    h = y1 / ILE,
    zrodlo = Array.from({ length: ILE }, (_, i) => {
      const g = y1 - h * i,
        l = P.filter((q) => q[1] <= g && q[1] >= g - h).map((q) => q[0]);
      return [naU(Math.min(...l)), naU(Math.max(...l)), (g - h / 2) / W[3], h / 2 / W[3]];
    });
  const szpara = new Float32Array(WIERSZY * 2);
  for (const prawa of [true, false]) {
    const L = [];
    for (let y = -0.2; y < 3.5; y += 0.02) {
      const q = rzuc(...rozsun(-linia(y), y, prawa));
      if (q) L.push(q);
    }
    for (let j = 0, i = 0; j < WIERSZY; j++) {
      const y = ((j + 0.5) / WIERSZY) * W[3];
      while (i < L.length - 2 && L[i + 1][1] < y) i++;
      const t = clamp((y - L[i][1]) / (L[i + 1][1] - L[i][1] || 1));
      szpara[j * 2 + (prawa ? 1 : 0)] = naU(mix(L[i][0], L[i + 1][0], t));
    }
  }
  return { wycinek: W, zrodlo, szpara };
}

/**
 * The five bands at the time s of the unrolling, CSS px: from [left, right, middle, half height] on the screen (kawalki) to the rules of the report
 * (reguly: { x, y, szer, pol }). Each is pulled out to its length, thins by as much and gathers its shade until it is ink. The one nearest to its rule
 * goes first: on a wide window the upper one, on the phone, where the report lies under the shadow, the lowest.
 */
export function pasma(s, kawalki, reguly) {
  const ciecie = plynnie(0, 0.14, s),
    wDol = reguly.length > 0 && reguly[0].y > kawalki.at(-1)[2];
  return kawalki.map(([a, b, y, h], i) => {
    const r = reguly[i],
      k = wDol ? ILE - 1 - i : i,
      t = r ? plynnie(0.1 + 0.045 * k, 0.78 + 0.045 * k, s) : 0,
      c = r ? { a: r.x, b: r.x + r.szer, y: r.y, h: r.pol ?? 0.5 } : { a, b, y, h },
      xa = mix(a, c.a, 1 - (1 - t) ** 1.5),
      xb = mix(b, c.b, t ** 1.25),
      ruch = Math.sin(Math.PI * t),
      ciagnie = ((h * (b - a)) / (xb - xa)) * (1 - t) ** 1.1; // the area of the shade stays what it was, then the light takes it from both sides
    return {
      pas: [xa, xb, mix(y, c.y, t), Math.max(ciagnie * (1 - 0.09 * ciecie), c.h)],
      stan: [
        plynnie(0.02, 0.5, t),
        0.2 * plynnie(0.3, 0.8, t),
        plynnie(0.35, 0.98, t),
        Math.min(40, (c.b - c.a) * 0.03) * ruch * (1 - 0.22 * k),
      ],
      klin: 0.45 * ruch,
    };
  });
}
