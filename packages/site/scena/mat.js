// Vectors and column-major matrices in double precision; they become Float32 only at the uniform.
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.sqrt(dot(a, a));
export const norm = (a) => mul(a, 1 / (len(a) || 1));
export const mix = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const gladko = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const RAD = Math.PI / 180;

export const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mm(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
  return o;
}
export const mv = (m, v, w = 1) =>
  [0, 1, 2, 3].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
export const mp = (m, v) => mv(m, v).slice(0, 3);

/** Camera frame: rows are right, up, back. */
export function widok(oko, cel, przechyl = 0) {
  const z = norm(sub(oko, cel));
  let x = norm(cross([0, 1, 0], z));
  if (!len(x)) x = [1, 0, 0];
  let y = cross(z, x);
  if (przechyl) {
    const c = Math.cos(przechyl),
      s = Math.sin(przechyl);
    [x, y] = [add(mul(x, c), y, s), add(mul(y, c), x, -s)];
  }
  return {
    x,
    y,
    z,
    m: [
      x[0],
      y[0],
      z[0],
      0,
      x[1],
      y[1],
      z[1],
      0,
      x[2],
      y[2],
      z[2],
      0,
      -dot(x, oko),
      -dot(y, oko),
      -dot(z, oko),
      1,
    ],
  };
}
/** Perspective with a shifted lens; shift is in half-frames. */
export function perspektywa(fov, aspect, blisko, daleko, sx = 0, sy = 0) {
  const f = 1 / Math.tan((fov * RAD) / 2);
  return [
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    sx,
    sy,
    (daleko + blisko) / (blisko - daleko),
    -1,
    0,
    0,
    (2 * daleko * blisko) / (blisko - daleko),
    0,
  ];
}
export const ortho = (rx, ry, blisko, daleko) => [
  1 / rx,
  0,
  0,
  0,
  0,
  1 / ry,
  0,
  0,
  0,
  0,
  -2 / (daleko - blisko),
  0,
  0,
  0,
  -(daleko + blisko) / (daleko - blisko),
  1,
];
/** Rigid move: turn about a pivot (degrees, x then y then z) and shift. */
export function ruch(shift, kat = [0, 0, 0], os = [0, 0, 0]) {
  if (!kat[0] && !kat[1] && !kat[2]) {
    const m = I4();
    [m[12], m[13], m[14]] = shift;
    return m;
  }
  const [a, b, c] = kat.map((v) => v * RAD);
  const rx = [
    1,
    0,
    0,
    0,
    0,
    Math.cos(a),
    Math.sin(a),
    0,
    0,
    -Math.sin(a),
    Math.cos(a),
    0,
    0,
    0,
    0,
    1,
  ];
  const ry = [
    Math.cos(b),
    0,
    -Math.sin(b),
    0,
    0,
    1,
    0,
    0,
    Math.sin(b),
    0,
    Math.cos(b),
    0,
    0,
    0,
    0,
    1,
  ];
  const rz = [
    Math.cos(c),
    Math.sin(c),
    0,
    0,
    -Math.sin(c),
    Math.cos(c),
    0,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  ];
  const r = mm(rz, mm(ry, rx));
  const p = mp(r, os);
  for (let i = 0; i < 3; i++) r[12 + i] = os[i] - p[i] + shift[i];
  return r;
}
export function odwrotna(m) {
  // rigid only
  const t = [m[12], m[13], m[14]];
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  const p = mp(r, t);
  r[12] = -p[0];
  r[13] = -p[1];
  r[14] = -p[2];
  return r;
}
export const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
