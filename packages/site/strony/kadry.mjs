// Pictures of the pages behind the split button, cut out of the approved stills of kadry/dol (no new render).
//   STONEKEEP_PLAYWRIGHT=<folder with node_modules/playwright-core> node strony/kadry.mjs
// krawedz.webp      the broken edge of the dark slab (granica-zamknieta), stone left, everything right of the break clear;
//                   the cut and its mirror, so it repeats along a page of any length. 210 px wide for 1:1 at 1900-2000 px.
// krawedz-dol.webp  the same break lying (granica-zamknieta-tablet, 1230 px), stone above, everything under it clear
// *-2x.webp         for dense and very wide screens: the stone is the same still enlarged, the outline is drawn anew at twice the size
// skala.webp        raw rock that the light has left (co-robi-slad, under the word)
// The outline is found between the pixels (where the light crosses the middle between stone and wall) and the pixels next to it take
// the colour of the stone behind them: no stair steps, no pale rim.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)(
  join(process.env.STONEKEEP_PLAYWRIGHT, 'node_modules', 'playwright-core'),
);
const b = await chromium.launch({ channel: 'msedge' });
const p = await b.newPage();
const src = (f) =>
  `data:image/webp;base64,${readFileSync(join(site, 'kadry', 'dol', f)).toString('base64')}`;

const cut = (file, box, opt) =>
  p.evaluate(
    async ([url, [x, y, w, h], { edge, lying, fade = 0, q, tile, k = 1, tone = 1 }]) => {
      const i = new Image();
      i.src = url;
      await i.decode();
      const draw = (sw, sh) => {
        const c = document.createElement('canvas');
        c.width = sw;
        c.height = sh;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.imageSmoothingQuality = 'high';
        g.drawImage(i, x, y, w, h, 0, 0, sw, sh);
        return [c, g];
      };
      const [c, g] = draw(w * k, h * k);
      if (edge) {
        const [, g1] = draw(w, h);
        const a1 = g1.getImageData(0, 0, w, h).data;
        const N = lying ? w : h,
          M = lying ? h : w;
        const lum = (n, m) => {
          const o = (lying ? m * w + n : n * w + m) * 4;
          return (a1[o] + a1[o + 1] + a1[o + 2]) / 3;
        };
        const mid = (v) => v.sort((s, t) => s - t)[v.length >> 1];
        const rough = [];
        for (let n = 0; n < N; n++) {
          let m = M - 1;
          while (m > 0 && lum(n, m) > lum(n, M - 1) * 0.72) m--;
          rough.push(m);
        }
        // a pale crystal at the very edge looks like wall: close slots narrower than 13 px, then drop single teeth
        const over = (v, z, fn) => v.map((_, n) => fn(...v.slice(Math.max(0, n - z), n + z + 1)));
        const shut = over(over(rough, 6, Math.max), 6, Math.min);
        const whole = over(over(shut, 1, Math.min), 1, Math.max);
        const fine = whole.map((r0, n) => {
          const pale = mid([4, 5, 6, 7, 8].map((o) => lum(n, Math.min(M - 1, r0 + o))));
          const stone = mid([3, 4, 5, 6, 7].map((o) => lum(n, Math.max(0, r0 - o))));
          const half = (pale + stone) / 2;
          for (let m = Math.min(M - 2, r0 + 4); m > r0 - 5 && m > 0; m--)
            if (lum(n, m) <= half)
              return m + (half - lum(n, m)) / Math.max(1, lum(n, m + 1) - lum(n, m));
          return r0;
        });
        const soft = fine.map((_, n) => {
          let s = 0,
            t = 0;
          for (let o = -3; o <= 3; o++) {
            const v = fine[Math.min(N - 1, Math.max(0, n + o))],
              e = Math.exp((-o * o) / 2.2);
            s += v * e;
            t += e;
          }
          return s / t;
        });
        const at = (n) => {
          const u = Math.max(0, Math.min(N - 1, (n + 0.5) / k - 0.5)),
            f = Math.floor(u);
          return (soft[f] + (soft[Math.min(N - 1, f + 1)] - soft[f]) * (u - f) + 0.5) * k - 0.5;
        };
        const W = w * k,
          d = g.getImageData(0, 0, W, h * k),
          a = d.data,
          o = (n, m) => (lying ? m * W + n : n * W + m) * 4;
        for (let n = 0; n < N * k; n++) {
          const e = at(n),
            inner = Math.max(0, Math.floor(e - 2.5 * k));
          for (let m = 0; m < M * k; m++) {
            const z = o(n, m);
            if (m > inner && m < e + 2) {
              const s = o(n, inner - ((m - inner) % Math.max(1, Math.min(inner, 3 * k))));
              a[z] = a[s];
              a[z + 1] = a[s + 1];
              a[z + 2] = a[s + 2];
            }
            for (let v = 0; v < 3; v++) a[z + v] *= tone;
            let al = Math.min(1, Math.max(0, e - m + 0.5));
            if (fade) al = Math.min(al, m / (fade * k));
            a[z + 3] = Math.round(255 * al);
          }
        }
        g.putImageData(d, 0, 0);
      }
      let out = c;
      if (tile) {
        out = document.createElement('canvas');
        out.width = c.width;
        out.height = 2 * c.height;
        const t = out.getContext('2d');
        t.drawImage(c, 0, 0);
        t.scale(1, -1);
        t.drawImage(c, 0, -2 * c.height);
      }
      const blob = await new Promise((r) => out.toBlob(r, 'image/webp', q));
      let s = '';
      for (const v of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(v);
      return btoa(s);
    },
    [src(file), box, opt],
  );
const save = async (name, ...a) => {
  const buf = Buffer.from(await cut(...a), 'base64');
  writeFileSync(join(site, 'kadry', name), buf);
  console.log(name, buf.length);
};
const PION = ['granica-zamknieta-szeroki.webp', [990, 0, 210, 1080]];
const LEZY = ['granica-zamknieta-tablet.webp', [0, 752, 1230, 259]];
await save('krawedz.webp', ...PION, { edge: true, fade: 24, q: 0.8, tile: true });
await save('krawedz-2x.webp', ...PION, { edge: true, fade: 24, q: 0.62, tile: true, k: 2 });
await save('krawedz-dol.webp', ...LEZY, { edge: true, lying: true, fade: 60, q: 0.78, tone: 0.84 });
await save('krawedz-dol-2x.webp', ...LEZY, { edge: true, lying: true, fade: 60, q: 0.6, k: 2, tone: 0.84 });
await save('skala.webp', 'co-robi-slad-szeroki.webp', [0, 900, 560, 800], { q: 0.72 });
await b.close();
