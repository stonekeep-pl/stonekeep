// Where the lime runs along the rims of the letters, and when the light arrives in the cracks: two small pictures made from a handful of numbers, away from the
// page (wnetrze-robotnik.js). Nothing of this is fetched as a picture. Outlines and cracks: wnetrze-dane.js.

/** Nearest place on a chain of points [x, y, way, ...]: squared distance, way there. With `zamknieta` also whether the place lies inside (crossings to the right). */
function najblizej(l, x, y) {
  let d = 1e9,
    s = 0,
    wnetrze = false;
  for (let i = 3; i < l.length; i += 3) {
    const ax = l[i - 3],
      ay = l[i - 2],
      bx = l[i] - ax,
      by = l[i + 1] - ay,
      t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1))),
      q = (x - ax - bx * t) ** 2 + (y - ay - by * t) ** 2;
    if (q < d) {
      d = q;
      s = l[i - 1] + (l[i + 2] - l[i - 1]) * t;
    }
    if (ay > y !== l[i + 1] > y && x < ax + (bx * (y - ay)) / by) wnetrze = !wnetrze;
  }
  return [d, s, wnetrze];
}
/** Adds the way (0 to 1) to a chain of plain points. */
function zDroga(punkty, x0, y0, k) {
  const l = [];
  let s = 0;
  for (let i = 0; i < punkty.length; i += 2) {
    const x = x0 + punkty[i] * k,
      y = y0 + punkty[i + 1] * k;
    if (i) s += Math.hypot(x - l.at(-3), y - l.at(-2));
    l.push(x, y, s);
  }
  for (let i = 2; i < l.length; i += 3) l[i] /= s;
  return l;
}

const PRZESUW = 0.03; // how much later each next letter begins
export const DROGA = 1.4; // the second byte of a rim stands for this much way: the last letter ends below it
/**
 * The word as its station sees it. Two bytes a point: distance to the nearest rim (128 on the rim, less inside the stroke), and where on its way round that rim the
 * place lies, later letters later. okno: left, right, below, above as tangents; K: width of a letter; pismo: closed outlines in 1/500 of a letter.
 */
export function maskaSlowa({ okno: [u0, u1, v0, v1], K, gestosc, zasieg, znaki, pismo }) {
  const w = Math.round((u1 - u0) * gestosc),
    h = Math.round((v1 - v0) * gestosc),
    dane = new Uint8Array(w * h * 2),
    R = zasieg * gestosc,
    blisko = new Float32Array(w * h).fill(R * R);
  for (let i = 0; i < w * h; i++) dane[i * 2] = 255;
  znaki.forEach(([znak, x, y], nr) => {
    const k = (K * gestosc) / 500,
      linie = pismo[znak].map((p) => zDroga(p, (x - u0) * gestosc, (y - v0) * gestosc, k)),
      xs = linie.flatMap((l) => l.filter((_, i) => i % 3 === 0)),
      ys = linie.flatMap((l) => l.filter((_, i) => i % 3 === 1));
    for (
      let j = Math.max(0, Math.floor(Math.min(...ys) - R));
      j < Math.min(h, Math.max(...ys) + R);
      j++
    )
      for (
        let i = Math.max(0, Math.floor(Math.min(...xs) - R));
        i < Math.min(w, Math.max(...xs) + R);
        i++
      ) {
        let d = 1e9,
          s = 0,
          wn = false;
        for (const l of linie) {
          const [a, b, c] = najblizej(l, i + 0.5, j + 0.5);
          if (a < d) [d, s] = [a, b];
          if (c) wn = !wn;
        }
        const n = (h - 1 - j) * w + i; // rows from above
        if (d >= blisko[n]) {
          if (wn && d >= R * R) dane[n * 2] = 0;
          continue;
        }
        blisko[n] = d;
        dane[n * 2] = Math.round(127.5 + (wn ? -127.5 : 127.5) * (Math.sqrt(d) / R));
        dane[n * 2 + 1] = Math.round((255 * (s + PRZESUW * nr)) / DROGA);
      }
  });
  return { w, h, dane };
}
/** In the pictures of the mask: its place in the frame of the eye (left, above, width, height as shares). */
export const gdzieSlowo = ({ okno: [u0, u1, v0, v1] }, { f, cx, cy, w, h }) => [
  (cx + u0 * f) / w,
  (cy - v1 * f) / h,
  ((u1 - u0) * f) / w,
  ((v1 - v0) * f) / h,
];

/**
 * When the light that sank into the letters arrives, for every place the station at the wall sees: 0 at the beginning of the run, 1 at its end. Each crack begins at
 * its own time and takes `czas`; a chamber lights up when its crack has reached it. Between two cracks the times flow into each other.
 */
export function maskaZyl(
  { punkt, normalna, wzdluz, rog, komory, linie, start, czas },
  o,
  skala = 0.15,
) {
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    w = Math.round(o.w * skala),
    h = Math.round(o.h * skala),
    dane = new Uint8Array(w * h).fill(255),
    l = linie.map((p) => zDroga(p, 0, 0, 0.01)),
    g = dot(normalna, punkt) - dot(normalna, o.oko);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = ((i + 0.5) / skala - o.cx) / o.f,
        b = (o.cy - (j + 0.5) / skala) / o.f,
        r = [0, 1, 2].map((k) => o.X[k] * a + o.Y[k] * b - o.Z[k]),
        t = g / dot(normalna, r);
      if (!(t > 0) || t > 60) continue;
      const q = [0, 1, 2].map((k) => o.oko[k] + r[k] * t - rog[k]),
        x = dot(q, wzdluz),
        y = q[1] + rog[1],
        n = komory.findIndex(([kx, ky, sx, sy]) => Math.abs(x - kx) < sx && Math.abs(y - ky) < sy);
      let kiedy = n < 0 ? 0 : start[n] + czas;
      if (n < 0) {
        let s = 0;
        l.forEach((p, k) => {
          const [d, droga] = najblizej(p, x, y),
            m = 1 / (d + 0.02) ** 2;
          s += m;
          kiedy += m * (start[k] + czas * droga);
        });
        kiedy /= s;
      }
      dane[j * w + i] = Math.round(255 * Math.max(0, Math.min(1, kiedy)));
    }
  return { w, h, dane };
}

/**
 * The grain of plain rock, cut from a traced picture. The piece is made smaller until its grain is as fine as a point, its own light is evened out, and then many
 * small scraps of it are laid over each other at random, so the pattern has no seam, no mirror and no figure that comes back (128 = as bright as the surroundings).
 * gdzie: left, above, size, as shares of the picture's width and height.
 */
export function wzorSkaly({ w, h, dane }, [x, y, s], n = 384) {
  const x0 = Math.round(x * w),
    y0 = Math.round(y * h),
    k = Math.min(Math.round(s * w), w - x0, h - y0),
    m = 112, // the piece in points after it was made smaller
    a = new Float32Array(m * m);
  for (let j = 0; j < m; j++)
    for (let i = 0; i < m; i++) {
      const [l, p, g, d] = [i, i + 1, j, j + 1].map((v) => Math.floor((v * k) / m));
      let q = 0;
      for (let b = g; b < Math.max(d, g + 1); b++)
        for (let c = l; c < Math.max(p, l + 1); c++) q += dane[(y0 + b) * w + x0 + c] + 2;
      a[j * m + i] = q / (Math.max(d - g, 1) * Math.max(p - l, 1));
    }
  // against the mean of its neighbourhood: sums over every rectangle from the corner give the mean of any square in four steps
  const S = new Float64Array((m + 1) * (m + 1)),
    R = 11;
  for (let j = 0; j < m; j++)
    for (let i = 0, r = 0; i < m; i++)
      S[(j + 1) * (m + 1) + i + 1] = S[j * (m + 1) + i + 1] + (r += a[j * m + i]);
  const rzezba = a.map((v, q) => {
    const i = q % m,
      j = (q - i) / m,
      [l, p, g, d] = [
        Math.max(0, i - R),
        Math.min(m, i + R + 1),
        Math.max(0, j - R),
        Math.min(m, j + R + 1),
      ],
      suma = S[d * (m + 1) + p] - S[g * (m + 1) + p] - S[d * (m + 1) + l] + S[g * (m + 1) + l];
    return (v * (p - l) * (d - g)) / suma - 1;
  });
  // scraps of 64 points, one every 32, faded at their rims so that the strength of the grain stays the same everywhere
  const L = 64,
    f = Float32Array.from({ length: L }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / L)),
    o = new Float32Array(n * n);
  let los = 7;
  const losuj = (do_) => ((los = (los * 48271) % 2147483647) / 2147483647) * do_;
  for (let gy = 0; gy < n; gy += L / 2)
    for (let gx = 0; gx < n; gx += L / 2) {
      const ox = Math.floor(losuj(m - L)),
        oy = Math.floor(losuj(m - L)),
        lustro = losuj(1) < 0.5;
      for (let j = 0; j < L; j++)
        for (let i = 0; i < L; i++)
          o[((gy + j) % n) * n + ((gx + i) % n)] +=
            f[i] * f[j] * rzezba[(oy + j) * m + ox + (lustro ? L - 1 - i : i)];
    }
  let s2 = 0;
  for (const v of o) s2 += v * v;
  const sila = 0.24 / Math.sqrt(s2 / o.length);
  return { w: n, h: n, dane: Uint8Array.from(o, (v) => clamp(128 * (1 + v * sila), 0, 255)) };
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, Math.round(v)));
