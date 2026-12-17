// A PNG with a palette of 256 colours, without libraries: node brand/paleta.mjs in.png out.png
// The stone and the bone wall have few hues, so 256 colours chosen from the picture itself are enough for both.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export function czytaj(png) {
  let p = 8,
    w = 0,
    h = 0,
    typ = 0,
    idat = [];
  while (p < png.length) {
    const n = png.readUInt32BE(p),
      t = png.toString('latin1', p + 4, p + 8),
      d = png.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      typ = d[9];
      if (d[8] !== 8 || d[12]) throw new Error('only 8-bit PNG without interlace');
    }
    if (t === 'IDAT') idat.push(d);
    p += 12 + n;
  }
  const k = { 2: 3, 6: 4 }[typ];
  if (!k) throw new Error('only RGB or RGBA');
  const s = inflateSync(Buffer.concat(idat)),
    l = w * k,
    o = Buffer.alloc(l * h),
    rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const f = s[y * (l + 1)];
    for (let x = 0; x < l; x++) {
      const a = x >= k ? o[y * l + x - k] : 0,
        b = y ? o[(y - 1) * l + x] : 0,
        c = x >= k && y ? o[(y - 1) * l + x - k] : 0,
        q = a + b - c;
      const pa = Math.abs(q - a),
        pb = Math.abs(q - b),
        pc = Math.abs(q - c),
        v =
          f === 1
            ? a
            : f === 2
              ? b
              : f === 3
                ? (a + b) >> 1
                : f === 4
                  ? pa <= pb && pa <= pc
                    ? a
                    : pb <= pc
                      ? b
                      : c
                  : 0;
      o[y * l + x] = (s[y * (l + 1) + 1 + x] + v) & 255;
    }
  }
  for (let i = 0; i < w * h; i++) for (let j = 0; j < 3; j++) rgb[i * 3 + j] = o[i * k + j];
  return { w, h, rgb };
}

const crcT = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});
const blok = (t, d) => {
  const b = Buffer.concat([Buffer.from(t, 'latin1'), d]),
    o = Buffer.alloc(b.length + 8);
  let c = ~0;
  for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
  o.writeUInt32BE(d.length, 0);
  b.copy(o, 4);
  o.writeUInt32BE(~c >>> 0, b.length + 4);
  return o;
};

export function paleta(png, ile = 256) {
  const { w, h, rgb } = czytaj(png),
    H = new Map();
  for (let i = 0; i < rgb.length; i += 3) {
    const c = (rgb[i] << 16) | (rgb[i + 1] << 8) | rgb[i + 2];
    H.set(c, (H.get(c) || 0) + 1);
  }
  const K = [...H].map(([c, n]) => [c >> 16, (c >> 8) & 255, c & 255, n]);
  // median cut by spread times the root of the weight, then a few rounds of averaging
  let P = [K];
  while (P.length < Math.min(ile, K.length)) {
    let bi = -1,
      bs = -1,
      bo = 0;
    P.forEach((q, i) => {
      if (q.length < 2) return;
      let n = 0;
      for (const c of q) n += c[3];
      for (let j = 0; j < 3; j++) {
        let a = 255,
          b = 0;
        for (const c of q) {
          if (c[j] < a) a = c[j];
          if (c[j] > b) b = c[j];
        }
        const s = (b - a) * Math.pow(n, 0.35) * [0.9, 1.2, 0.7][j];
        if (s > bs) {
          bs = s;
          bi = i;
          bo = j;
        }
      }
    });
    if (bi < 0) break;
    const q = P[bi].sort((a, b) => a[bo] - b[bo]);
    let n = 0,
      s = 0,
      m = 0;
    for (const c of q) n += c[3];
    while (m < q.length - 1 && s + q[m][3] < n / 2) s += q[m++][3];
    m = Math.max(1, m);
    P.splice(bi, 1, q.slice(0, m), q.slice(m));
  }
  let C = P.map((q) => {
    const s = [0, 0, 0, 0];
    for (const c of q) {
      for (let j = 0; j < 3; j++) s[j] += c[j] * c[3];
      s[3] += c[3];
    }
    return s.slice(0, 3).map((v) => v / s[3]);
  });
  const naj = (c) => {
    let b = 1e9,
      k = 0;
    for (let i = 0; i < C.length; i++) {
      const d = 2 * (c[0] - C[i][0]) ** 2 + 4 * (c[1] - C[i][1]) ** 2 + 2 * (c[2] - C[i][2]) ** 2;
      if (d < b) {
        b = d;
        k = i;
      }
    }
    return k;
  };
  for (let r = 0; r < 4; r++) {
    const s = C.map(() => [0, 0, 0, 0]);
    for (const c of K) {
      const q = s[naj(c)];
      for (let j = 0; j < 3; j++) q[j] += c[j] * c[3];
      q[3] += c[3];
    }
    C = C.map((c, i) => (s[i][3] ? s[i].slice(0, 3).map((v) => v / s[i][3]) : c));
  }
  C = C.map((c) => c.map(Math.round)).sort(
    (a, b) => a[0] + 2 * a[1] + a[2] - (b[0] + 2 * b[1] + b[2]),
  );
  const M = new Map(),
    px = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) {
    const c = (rgb[i * 3] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3 + 2];
    let k = M.get(c);
    if (k === undefined) M.set(c, (k = naj([c >> 16, (c >> 8) & 255, c & 255])));
    px[i] = k;
  }
  let best = null;
  for (const f of [0, 1, 2, 4]) {
    const s = Buffer.alloc((w + 1) * h);
    for (let y = 0; y < h; y++) {
      s[y * (w + 1)] = f;
      for (let x = 0; x < w; x++) {
        const a = x ? px[y * w + x - 1] : 0,
          b = y ? px[(y - 1) * w + x] : 0,
          c = x && y ? px[(y - 1) * w + x - 1] : 0,
          q = a + b - c,
          pa = Math.abs(q - a),
          pb = Math.abs(q - b),
          pc = Math.abs(q - c);
        s[y * (w + 1) + 1 + x] =
          px[y * w + x] -
          (f === 1 ? a : f === 2 ? b : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0);
      }
    }
    for (const strategy of [0, 1]) {
      const z = deflateSync(s, { level: 9, memLevel: 9, strategy });
      if (!best || z.length < best.length) best = z;
    }
  }
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w, 0);
  ih.writeUInt32BE(h, 4);
  ih.set([8, 3, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    blok('IHDR', ih),
    blok('sRGB', Buffer.from([0])),
    blok('PLTE', Buffer.from(C.flat())),
    blok('IDAT', best),
    blok('IEND', Buffer.alloc(0)),
  ]);
}

/** Replaces a full-colour screenshot with its 256-colour version; returns the weight in kB. */
export function odchudz(plik, limit = 300) {
  const png = paleta(readFileSync(plik)),
    kb = Math.round(png.length / 1000);
  if (kb > limit) throw new Error(`${plik}: ${kb} kB, the limit is ${limit} kB`);
  writeFileSync(plik, png);
  return kb;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const o = paleta(readFileSync(process.argv[2]));
  writeFileSync(process.argv[3], o);
  console.log(process.argv[3], Math.round(o.length / 1000) + ' kB');
}
