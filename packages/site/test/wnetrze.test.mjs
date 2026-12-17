// The inside of the stone without a browser: which traced pictures count where, and whether the data the page loads is whole.
//   node --test packages/site/test/wnetrze.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { DANE, TON } from '../scena/wnetrze-dane.js';
import { gdzieSlowo, maskaSlowa, maskaZyl, wzorSkaly } from '../scena/wnetrze-maski.js';
import { wagi } from '../scena/wnetrze.js';
import { otworz, spacer } from '../scena/siatka.js';

const scena = new URL('../scena/', import.meta.url);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

for (const [uklad, D] of Object.entries(DANE))
  describe(`inside of the stone, ${uklad}`, () => {
    it('every file it asks for is there, and the eyes are upright', () => {
      const oczy = [...D.oczy, ...(D.usuniecie ? [D.usuniecie] : [])];
      for (const f of [D.siatka, ...[...oczy, ...Object.values(D.male)].map((o) => o.plik)])
        assert.ok(existsSync(new URL(f, scena)), f);
      for (const o of oczy) {
        for (const [a, b, w] of [
          [o.X, o.X, 1],
          [o.Y, o.Y, 1],
          [o.Z, o.Z, 1],
          [o.X, o.Y, 0],
          [o.Y, o.Z, 0],
        ])
          assert.ok(Math.abs(dot(a, b) - w) < 1e-4, `${o.n}: axes ${dot(a, b)} for ${w}`);
      }
      for (const o of D.oczy) assert.ok(o.p[0] <= o.p[1], `${o.n} holds [${o.p}]`);
      for (const m of Object.values(D.male))
        assert.ok(
          D.oczy.some((o) => o.n === m.oko),
          `${m.plik} belongs to the eye ${m.oko}`,
        );
    });

    it('a station stands alone on its stretch; between two the change is continuous and at most four count', () => {
      for (const lista of [D.oczy]) {
        for (const [i, o] of lista.entries())
          for (const p of o.p) {
            const w = wagi(p, lista);
            assert.ok(w[i] > 0.999, `${o.n} at ${p}: ${w[i]}`);
            assert.ok(Math.max(...w.filter((_, j) => j !== i)) < 0.031, `${o.n} at ${p}`);
          }
        let byly = wagi(0, lista);
        // fine steps: on the flight at 80 to 86 % the stations stand only 0.003 of the way apart
        for (let k = 1; k <= 40000; k++) {
          const w = wagi(k / 40000, lista);
          w.forEach((v, i) =>
            assert.ok(Math.abs(v - byly[i]) < 0.04, `${lista[i].n} jumps at ${k / 40000}`),
          );
          assert.ok([...w].filter((v) => v > 1e-4).length <= 4);
          assert.ok([...w].reduce((a, b) => a + b) > 0.9);
          byly = w;
        }
      }
    });

    it('the mesh opens: every triangle has its corners, blocks and vertices add up', () => {
      const q = inflateRawSync(readFileSync(new URL(D.siatka, scena)));
      const M = otworz(q.buffer.slice(q.byteOffset, q.byteOffset + q.byteLength));
      const { n, t, karty } = M.H;
      const { I } = spacer(M, n, t, karty);
      assert.equal(
        karty.reduce((s, k) => s + k[0], 0),
        t,
      );
      assert.equal(M.S.szary.length, n);
      assert.ok(I.every((v) => v < n));
      assert.ok(
        !D.usuniecie || karty.some((k) => k[3] === 'usuniecie'),
        'the rock that closes the place in „Usunięcie"',
      );
    });

    it('the rims of the word: the lime finds every letter, one after another, inside the frame of its station', () => {
      const { w, h, dane } = maskaSlowa(D.slowo),
        stacja = D.oczy.find((o) => o.n === D.slowo.oko),
        [x, y, sz, wy] = gdzieSlowo(D.slowo, stacja);
      assert.ok(x > 0 && y > 0 && x + sz < 1 && y + wy < 1, `the word lies at ${[x, y, sz, wy]}`);
      const [u0, , , v1] = D.slowo.okno,
        g = D.slowo.gestosc;
      for (const [i, [znak, a, b]] of D.slowo.znaki.entries()) {
        // the box of the letter in points of the mask
        const x0 = Math.max(0, Math.floor((a - 0.2 * D.slowo.K - u0) * g)),
          x1 = Math.ceil((a + D.slowo.K - u0) * g),
          y0 = Math.max(0, Math.floor((v1 - b - D.slowo.K * 1.5) * g)),
          y1 = Math.min(h, Math.ceil((v1 - b + D.slowo.K * 0.5) * g));
        let wnetrze = 0,
          brzeg = 0,
          najdalej = 0;
        for (let q = y0; q < y1; q++)
          for (let p = x0; p < x1; p++) {
            const [d, s] = dane.subarray((q * w + p) * 2);
            if (d < 100) wnetrze++;
            if (Math.abs(d - 128) < 20) {
              brzeg++;
              najdalej = Math.max(najdalej, s);
            }
          }
        assert.ok(wnetrze > 20 && brzeg > 40, `${znak}: inside ${wnetrze}, rim ${brzeg}`);
        // once round the letter; every next one ends a little later (PRZESUW and DROGA of wnetrze-maski.js)
        const koniec = (255 * (1 + 0.03 * i)) / 1.4;
        assert.ok(najdalej > koniec - 8, `${znak} (${i}) ends at ${najdalej}, not at ${koniec}`);
      }
    });

    it('the light arrives in the four cracks one after another and fills each chamber last', () => {
      const o = D.oczy.find((q) => q.n === D.zyly.oko),
        { w, h, dane } = maskaZyl(D.zyly, o);
      const { punkt, normalna, wzdluz, rog, komory, linie, start, czas } = D.zyly;
      assert.ok(Math.abs(dot(normalna, wzdluz)) < 1e-4 && Math.abs(dot(normalna, normalna) - 1) < 1e-3);
      /** Value of the mask where the eye sees the place (a along the wall, y height), or null outside its frame. */
      const tam = (a, y) => {
        const q = [0, 1, 2].map((k) => punkt[k] - rog[k] + rog[k] + wzdluz[k] * a),
          e = [q[0] - o.oko[0], y - o.oko[1], q[2] - o.oko[2]],
          z = -dot(e, o.Z),
          u = (o.cx + (o.f * dot(e, o.X)) / z) / o.w,
          v = (o.cy - (o.f * dot(e, o.Y)) / z) / o.h;
        return z > 0 && u > 0 && u < 1 && v > 0 && v < 1
          ? dane[Math.floor(v * h) * w + Math.floor(u * w)] / 255
          : null;
      };
      komory.forEach(([x, y], k) => {
        const t = tam(x, y);
        if (t != null)
          assert.ok(Math.abs(t - (start[k] + czas)) < 0.01, `chamber ${k} at ${t}`);
      });
      linie.forEach((l, k) => {
        let bylo = -1,
          widac = 0;
        for (let i = 2; i < l.length; i += 2)
          for (let s = 0; s < 1; s += 0.1) {
            const [a, y] = [0, 1].map((c) => (l[i - 2 + c] + (l[i + c] - l[i - 2 + c]) * s) / 100),
              t = tam(a, y);
            if (t == null) continue;
            widac++;
            assert.ok(t > bylo - 0.06, `crack ${k} runs back from ${bylo} to ${t}`);
            bylo = Math.max(bylo, t);
          }
        assert.ok(widac > 1, `crack ${k} is in the picture`);
      });
      for (let k = 1; k < 4; k++) assert.ok(start[k] > start[k - 1]);
      assert.ok(Math.abs(start[3] + czas - 1) < 1e-3, 'the last chamber is the end of the run');
    });
  });

it('the pattern of rock keeps its grain and loses the light it was cut with', () => {
  const w = 300,
    h = 200,
    dane = Uint8Array.from({ length: w * h }, (_, i) => {
      const x = i % w,
        y = (i / w) | 0;
      return 20 + 0.5 * x + (((x * 7 + y * 13) % 11) - 5) * (0.5 + x / 300);
    });
  const o = wzorSkaly({ w, h, dane }, [0.05, 0.05, 0.6], 128),
    srednia = (a, b) => {
      let s = 0;
      for (let j = 0; j < 128; j++) for (let i = a; i < b; i++) s += o.dane[j * 128 + i];
      return s / (128 * (b - a));
    };
  assert.equal(o.dane.length, 128 * 128);
  assert.ok(Math.abs(srednia(0, 64) - 128) < 8 && Math.abs(srednia(64, 128) - 128) < 8);
  assert.ok(new Set(o.dane).size > 20, 'the grain is still there');
});

it('the table of the print has 256 colours and grows with the brightness', () => {
  const t = Buffer.from(TON, 'base64');
  assert.equal(t.length, 768);
  for (let i = 1; i < 256; i++) assert.ok(t[i * 3 + 1] >= t[i * 3 - 2], `row ${i}`);
});
