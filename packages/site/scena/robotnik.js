// Geometry and pictures away from the page: unpacks the mesh of the stone (kamien.bin), the room, and the skins.
import { clamp } from './mat.js';
import { SALA } from './sala-dane.js';
import { rozpakuj } from './siatka.js';

const zRoznic = (d, k) => {
  const o = Float32Array.from(d);
  for (let i = k; i < o.length; i++) o[i] += o[i - k];
  return o;
};
const cr = (a, b, c, d, t) =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
/** A coarse net (nx x ny, k numbers a knot, knots on the rim) as a w x h picture: a smooth cubic, so nothing steps. */
function gladko(d, nx, ny, k, w, h, pisz) {
  const g = (x, y, j) => d[(clamp(y, 0, ny - 1) * nx + clamp(x, 0, nx - 1)) * k + j];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1)) * (nx - 1),
        v = (y / (h - 1)) * (ny - 1),
        i = Math.min(nx - 2, Math.floor(u)),
        m = Math.min(ny - 2, Math.floor(v));
      for (let j = 0; j < k; j++)
        pisz(
          (y * w + x) * 4 + j,
          cr(
            ...[-1, 0, 1, 2].map((e) => cr(...[-1, 0, 1, 2].map((f) => g(i + f, m + e, j)), u - i)),
            v - m,
          ),
        );
    }
}
/** The room (sala-dane.js) as one picture: wall in the upper half, floor in the lower. */
function dom() {
  const o = new Float32Array(128 * 128 * 4);
  [SALA.sciana, SALA.podloga].forEach(({ n: [nx, ny], d }, w) =>
    gladko(
      zRoznic(d, 3 + w),
      nx,
      ny,
      3 + w,
      128,
      64,
      (i, v) => (o[w * 128 * 64 * 4 + i] = v / 1000),
    ),
  );
  return o;
}
/** What the standing stone leaves of the floor's light, wide: two planes of the net next to each other in one picture of 96 x 96. */
function kontakt() {
  const { n, d, ...reszta } = SALA.kontakt,
    l = zRoznic(d, 1),
    m = n[0] * n[1],
    o = new Uint8Array(96 * 96 * 2);
  for (const p of [0, 1])
    gladko(l.subarray(p * m, p * m + m), ...n, 1, 96, 96, (i, v) => {
      o[(i >> 1) + p] = Math.round(clamp(v / 212.5, 0, 1) * 255);
    });
  return { ...reszta, n: [96, 96], d: o };
}
const losy = () => {
  const a = new Uint8Array(64 ** 3 * 4);
  let s = 20261216;
  for (let i = 0; i < a.length; i++) {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    a[i] = (t ^ (t >>> 14)) >>> 24;
  }
  return a;
};

export async function policz(co, d) {
  const t = performance.now();
  if (co === 'skora') {
    // Grey pictures (the skin of the stone; later the traced frames of the inside): one channel is taken out here, so the page passes a quarter of the
    // bytes and converts nothing. What comes behind the first picture stands back for anything the page itself asks for
    const o = {};
    await Promise.all(
      Object.entries(d).map(async ([n, url]) => {
        const avif = url.includes('.avif'),
          w = await fetch(url, avif ? { priority: 'low' } : undefined);
        if (!w.ok) throw new Error(`${n} ${w.status}`);
        const b = avif ? new Blob([await w.arrayBuffer()], { type: 'image/avif' }) : await w.blob(),
          t1 = performance.now(),
          im = await createImageBitmap(b, {
            colorSpaceConversion: 'none',
            premultiplyAlpha: 'none',
          }),
          { width, height } = im,
          t2 = performance.now(),
          dane = new Uint8Array(width * height),
          k = new OffscreenCanvas(width, 512),
          g = k.getContext('2d', { willReadFrequently: true });
        for (let y = 0; y < height; y += 512) {
          const h = Math.min(512, height - y);
          g.drawImage(im, 0, -y);
          const q = new Uint32Array(g.getImageData(0, 0, width, h).data.buffer);
          for (let i = 0, j = y * width; i < q.length; i++) dane[j + i] = q[i];
        }
        im.close();
        o[n] = {
          w: width,
          h: height,
          dane,
          kB: Math.round(b.size / 1024),
          pobranie: Math.round(t1 - t),
          dekodowanie: Math.round(t2 - t1),
          kanal: Math.round(performance.now() - t2),
        };
      }),
    );
    return o;
  }
  if (co === 'kamien') {
    const o = await fetch(d);
    if (!o.ok) throw new Error(`kamien ${o.status}`);
    const bin = await o.arrayBuffer(),
      t1 = performance.now(),
      surowe = await new Response(
        new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw')),
      ).arrayBuffer();
    return {
      ...rozpakuj(surowe),
      losy: losy(),
      pokoj: {
        x0: SALA.x0,
        x1: SALA.x1,
        z1: SALA.z1,
        dom: dom(),
        stopa: SALA.stopa,
        kontakt: kontakt(),
      },
      pobranieMs: t1 - t,
      ms: performance.now() - t1,
      bajty: bin.byteLength,
    };
  }
  throw new Error(`robotnik: ${co}`);
}
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope)
  globalThis.onmessage = async ({ data: [co, d] }) => {
    try {
      const w = await policz(co, d),
        b = new Set(),
        zbierz = (x) => {
          if (ArrayBuffer.isView(x)) b.add(x.buffer);
          else if (x instanceof ArrayBuffer) b.add(x);
          else if (x && typeof x === 'object') Object.values(x).forEach(zbierz);
        };
      zbierz(w);
      globalThis.postMessage([co, w], [...b]);
    } catch (e) {
      globalThis.postMessage([co, null, String(e?.message ?? e)]);
    }
  };
