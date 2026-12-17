// Node tests of the score: node --test packages/site/test/partytura.test.mjs
// They prove what can be proved without a browser: the pose is a pure, continuous function of progress without
// overshoot inside a segment, the plateaus are wide, both branches and both layouts are whole, every act can be reached.
import { DANE } from '../scena/wnetrze-dane.js';
import { wagi } from '../scena/wnetrze.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AKTY,
  DLUGOSC,
  KRZYWE,
  LOTY,
  PLATEAU,
  RYTM,
  STACJE,
  ZERWANIE,
  ROZWIN,
  SLAD,
  ZAMKNIECIE,
  SWIATLO,
  aktPrzy,
  calosc,
  czas,
  klucze,
  kameraStoi,
  postepDla,
  poza,
} from '../partytura.js';

const UKLADY = ['szeroki', 'wysoki'];
const GALEZIE = ['dostep', 'usuniecie'];
const krok = 0.001;
const siatka = [];
for (let p = 0; p <= 1 + 1e-9; p += krok) siatka.push(+p.toFixed(6));
// The camera, the light and the shadow are written in the time of the score (czas), the words in progress. What is said about the first is asked in that time
const siatkaCzasu = siatka.map(postepDla);
const zCzasu = (m, ...r) => poza(postepDla(m), ...r);

// range of every channel over the whole score, per layout (the scale of "how big is a jump")
function zakres(uklad) {
  const lo = {};
  const hi = {};
  for (const g of [0, 1])
    for (const p of siatka)
      for (const [k, v] of Object.entries(poza(p, g, uklad).poza)) {
        lo[k] = Math.min(lo[k] ?? Infinity, v);
        hi[k] = Math.max(hi[k] ?? -Infinity, v);
      }
  return Object.fromEntries(Object.keys(lo).map((k) => [k, hi[k] - lo[k]]));
}

test('every act is reachable and owns its station, its text and its still picture', () => {
  for (const [id, a, b] of AKTY) {
    for (const u of UKLADY) {
      const mid = poza((a + b) / 2, 'dostep', u);
      assert.equal(mid.akt, id);
      assert.equal(mid.stacja, id);
      assert.ok(mid.aktPostep > 0.45 && mid.aktPostep < 0.55);
    }
    assert.equal(aktPrzy(STACJE[id]), id, `station of ${id} lies in its act`);
    // each act is read in its own station: its text is there, fully
    const t = poza(STACJE[id], id === 'wybor' ? 'dostep' : 'dostep', 'szeroki').teksty;
    assert.ok(
      t[id] > 0.9 || (id === 'przed' && t[id] > 0.9),
      `text of ${id} at its station: ${t[id]}`,
    );
  }
  assert.equal(aktPrzy(1), 'cien');
  assert.equal(aktPrzy(0), 'przed');
  // the acts tile 0..1 without a gap
  for (let i = 1; i < AKTY.length; i++) assert.equal(AKTY[i][1], AKTY[i - 1][2]);
  assert.equal(AKTY[0][1], 0);
  assert.equal(AKTY.at(-1)[2], 1);
});

test('the pose is continuous: no jump between neighbouring progress values above 8 % of the channel travel', () => {
  for (const u of UKLADY) {
    const R = zakres(u);
    for (const g of [0, 0.5, 1]) {
      let prev = poza(0, g, u).poza;
      let worst = 0;
      let where = '';
      for (const p of siatkaCzasu.slice(1)) {
        const cur = poza(p, g, u).poza;
        for (const k in cur) {
          if (!(R[k] > 1e-9) || k === 'swiat') continue; // the change of world is judged on its own below
          // the jerk of the break (90 ms) is the one designed discontinuity of the score: 40 % of its channel per step at most
          const szarp = p > ZERWANIE.napiecie && p < ZERWANIE.szarpniecie + krok;
          const j = Math.abs(cur[k] - prev[k]) / R[k] / (szarp ? 6.5 : 1);
          if (j > worst) {
            worst = j;
            where = `${k}@${p}`;
          }
          assert.ok(Number.isFinite(cur[k]), `${k} finite at ${p}`);
        }
        prev = cur;
      }
      assert.ok(worst < 0.08, `${u}/${g}: worst jump ${worst.toFixed(4)} at ${where}`);
    }
  }
});

test('no overshoot: a channel turns round only at a key of the score, never inside a segment', () => {
  const keys = klucze.postepy;
  const blisko = (p) => keys.some((k) => Math.abs(k - p) < 0.0025);
  const krokI = 0.0005;
  for (const u of UKLADY)
    for (const g of [0, 1]) {
      const seria = [];
      for (let p = 0; p <= 1.0000001; p += krokI) seria.push([p, poza(Math.min(1, p), g, u).poza]);
      for (const k of Object.keys(seria[0][1])) {
        let dir = 0;
        for (let i = 1; i < seria.length; i++) {
          const d = seria[i][1][k] - seria[i - 1][1][k];
          if (Math.abs(d) < 1e-9) continue;
          const s = Math.sign(d);
          if (dir && s !== dir)
            assert.ok(
              blisko(seria[i][0]),
              `${u}/${g}: ${k} turns round inside a segment at ${seria[i][0].toFixed(4)}`,
            );
          dir = s;
        }
      }
    }
});

test('events run one way: the halves part, the shadow parts and stays, the world opens, the shadow straightens', () => {
  const seria = (k, g = 0, u = 'szeroki') => siatka.map((p) => poza(p, g, u).poza[k]);
  const jednaStrona = (xs, od, do_, rosnie) => {
    for (let i = od; i < do_; i++)
      assert.ok(rosnie ? xs[i + 1] >= xs[i] - 1e-9 : xs[i + 1] <= xs[i] + 1e-9, `step ${i}`);
  };
  const i = (p) => Math.round(p / krok);
  for (const g of [0, 1]) {
    jednaStrona(seria('szczelina', g), 0, i(0.79), true);
    jednaStrona(seria('szczelina', g), i(0.81), siatka.length - 1, false);
    jednaStrona(seria('cienRozwarcie', g), 0, siatka.length - 1, true);
    jednaStrona(seria('swiat', g), 0, i(0.43), true);
    jednaStrona(seria('swiat', g), i(0.8), siatka.length - 1, false);
    jednaStrona(seria('prostowanie', g), 0, siatka.length - 1, true);
    jednaStrona(seria('zylaGdzie', g), 0, siatka.length - 1, true);
    jednaStrona(seria('rysa', g), 0, siatka.length - 1, true);
  }
  // heavy things start late: the opening of the halves after the stop of the break is later than the light inside
  const start = (k) => siatka.find((p) => Math.abs(poza(p, 0).poza[k] - poza(0, 0).poza[k]) > 0.5);
  assert.ok(start('oknoAzymut') < start('szczelina'), 'light answers before the mass moves');
  assert.ok(poza(0.19).ziarnoT > 0 && poza(0.19).ziarnoT < 0.45, 'the grain rolls');
});

test('the break: build-up 350 ms, jerk 90 ms, stop 650 ms, in progress at the ordinary speed', () => {
  const sum = ZERWANIE.koniec - ZERWANIE.od;
  assert.ok(Math.abs(sum - 0.1188) < 0.0015, `the break fills its act: ${sum}`);
  const dtN = ((ZERWANIE.napiecie - ZERWANIE.od) / RYTM.predkosc) * 1000;
  const dtS = ((ZERWANIE.szarpniecie - ZERWANIE.napiecie) / RYTM.predkosc) * 1000;
  const dtK = ((ZERWANIE.koniec - ZERWANIE.szarpniecie) / RYTM.predkosc) * 1000;
  assert.ok(
    Math.abs(dtN - 350) < 2 && Math.abs(dtS - 90) < 2 && Math.abs(dtK - 650) < 2,
    `${dtN} ${dtS} ${dtK}`,
  );
  const a = poza(ZERWANIE.napiecie, 'dostep').poza;
  const b = poza(ZERWANIE.szarpniecie, 'dostep').poza;
  const pre = poza(ZERWANIE.napiecie - 0.02, 'dostep').poza;
  assert.equal(a.szczelina, 0, 'the stone is whole until the jerk');
  assert.ok(
    pre.cienRozwarcie > 0.01 && pre.cienRozwarcie < 0.15,
    'the shadow parts by a hair first',
  );
  assert.ok(
    pre.szczelina === 0 && pre.rysa > 0 && pre.rysa < 1,
    'then the hairline cracks run, the halves do not move',
  );
  assert.ok(
    b.szczelina >= 3 && b.szczelina <= 8 && b.uskok >= 3,
    `a jerk of a few millimetres: ${b.szczelina}`,
  );
  assert.ok(
    poza(ZERWANIE.koniec, 'dostep').poza.szczelina <= 10,
    'the heavy stop does not carry on',
  );
  // the camera stays on the stone through the whole break
  assert.ok(kameraStoi(0, ZERWANIE.koniec - 0.01), 'camera still during the break');
});

test('plateaus: the camera of the anamorphosis stands still on a wide range, the light goes on', () => {
  const [a, b] = PLATEAU.anamorfoza.map(postepDla);
  assert.ok(b - a >= 0.115, `width ${b - a}`);
  assert.ok(kameraStoi(a, b));
  for (const u of UKLADY)
    for (let p = a; p <= b; p += 0.002) {
      const k = poza(p, 'dostep', u).poza;
      const k0 = poza(a, 'dostep', u).poza;
      // the shifted lens may move the plate on the phone (the words come and go): it does not move the eye, so the word stays whole
      for (const n of klucze.kamera)
        if (u === 'szeroki' || n !== 'osY')
          assert.ok(Math.abs(k[n] - k0[n]) < 1e-9, `${n} at ${p}`);
    }
  // before and after it the camera is moving (the parallax that gives away the depth)
  assert.ok(!kameraStoi(a - 0.03, a));
  assert.ok(!kameraStoi(b, b + 0.02));
  // the light moves while the camera stands: the lime glint runs along the vein
  const l0 = poza(a + 0.01, 'dostep').poza;
  const l1 = poza(b - 0.005, 'dostep').poza;
  assert.ok(Math.abs(l1.zylaGdzie - l0.zylaGdzie) > 0.4 && zCzasu(0.474).poza.impuls > 1.5);
  // first the word alone, whole and in reading light, then the impulse, then the verdict
  const w = zCzasu(0.43);
  assert.ok(
    w.poza.impuls === 0 && w.poza.wsiak === 0 && w.teksty['anamorfoza-napis'] === 0 && w.plateau,
  );
  assert.ok(zCzasu(0.462).poza.impuls > 1 && poza(0.5).teksty['anamorfoza-napis'] === 1);
  assert.ok(poza((a + b) / 2).plateau && !poza(a - 0.01).plateau);
  // no sentence over a broken word: while one is read the eye stands on the point where the parts meet, and the reading light has come over them on the way there
  for (const p of siatka)
    if (poza(p).teksty.skala === 1) assert.ok(poza(p).plateau, `the word is whole at ${p}`);
  assert.ok(zCzasu(0.305).poza.czytelne === 0 && zCzasu(0.401).poza.czytelne === 1);
  for (const [u, D] of Object.entries(DANE))
    // in the plateau of the word one picture stands alone: nothing but the light of the score moves there
    for (const m of [PLATEAU.anamorfoza[0], 0.45, 0.5])
      assert.ok(Math.max(...wagi(m, D.oczy)) > 0.97, `${u}: one picture at ${m}`);
  // the point of the anamorphosis is the same in both layouts up to the lens
  assert.ok(
    Math.abs(poza(0.5, 'dostep', 'szeroki').poza.okoX - poza(0.5, 'dostep', 'wysoki').poza.okoX) <
      1e-9,
  );
});

test('the same pose forwards and backwards, whatever happened before (pure function)', () => {
  const fw = siatka.map((p) => JSON.stringify(poza(p, 'usuniecie', 'szeroki')));
  const bw = [...siatka]
    .reverse()
    .map((p) => JSON.stringify(poza(p, 'usuniecie', 'szeroki')))
    .reverse();
  assert.deepEqual(fw, bw);
  // a jump straight to the middle equals the walk to it
  let walk;
  for (let i = 0; i <= 60; i++) walk = poza(i / 100, 'dostep');
  assert.deepEqual(walk, poza(0.6, 'dostep'));
  // the result is fresh: changing it changes nothing
  const x = poza(0.5);
  x.poza.fov = 1;
  x.teksty.przed = 9;
  assert.notEqual(poza(0.5).poza.fov, 1);
  assert.notEqual(poza(0.5).teksty.przed, 9);
});

test('both branches: equal before the choice, different in it, equal again at the end, continuous in between', () => {
  for (const u of UKLADY) {
    for (const p of [0, 0.2, 0.45, 0.6, 0.68])
      assert.deepEqual(poza(p, 'dostep', u).poza, poza(p, 'usuniecie', u).poza, `p=${p}`);
    const d = poza(0.77, 'dostep', u).poza;
    const w = poza(0.77, 'usuniecie', u).poza;
    assert.ok(
      d.dostep === 1 && d.usuniecie === 0 && w.dostep === 0 && w.usuniecie === 1,
      'the light of the chosen action',
    );
    for (const p of [0.96, 0.99, 1])
      assert.deepEqual(poza(p, 'dostep', u).poza, poza(p, 'usuniecie', u).poza, `end p=${p}`);
    // a change of branch from the present position moves every channel monotonically between the two
    for (const k of ['usuniecie', 'dostep', 'okoX']) {
      let prev = poza(0.77, 0, u).poza[k];
      const dir = Math.sign(poza(0.77, 1, u).poza[k] - prev);
      for (let b = 0.1; b <= 1.0001; b += 0.1) {
        const v = poza(0.77, b, u).poza[k];
        assert.ok((v - prev) * dir >= -1e-12);
        prev = v;
      }
    }
    // texts follow the branch
    assert.ok(
      poza(0.77, 'dostep', u).teksty['wybor-dostep'] > 0.9 &&
        poza(0.77, 'dostep', u).teksty['wybor-usuniecie'] === 0,
    );
    assert.ok(poza(0.77, 'usuniecie', u).teksty['wybor-usuniecie'] > 0.9);
  }
});

test('both layouts: whole and finite everywhere, the phone differs in the lens, not in the story', () => {
  for (const u of UKLADY)
    for (const g of GALEZIE)
      for (const p of [0, 0.05, 0.13, 0.2, 0.3, 0.5, 0.65, 0.8, 0.95, 1, -3, 7, NaN]) {
        const r = poza(p, g, u);
        for (const [k, v] of Object.entries(r.poza))
          assert.ok(Number.isFinite(v), `${u} ${g} ${p} ${k}`);
        for (const [k, v] of Object.entries(r.teksty))
          assert.ok(v >= 0 && v <= 1, `text ${k}=${v}`);
        assert.ok(r.rozwin >= 0 && r.rozwin <= 1);
      }
  const s = poza(0, 'dostep', 'szeroki').poza;
  const w = poza(0, 'dostep', 'wysoki').poza;
  assert.ok(w.fov > s.fov, 'a tall frame needs a wider lens');
  assert.ok(
    poza(0.5, 'dostep', 'wysoki').poza.osY < 0,
    'the lifted picture leaves room for the text on a phone',
  );
  assert.equal(poza(0.5, 'dostep', 'szeroki').poza.osY, 0);
  for (const u of UKLADY) assert.equal(poza(0.5, 'dostep', u).akt, 'anamorfoza');
  assert.ok(DLUGOSC.wysoki < DLUGOSC.szeroki && DLUGOSC.druk < DLUGOSC.wysoki + 1);
  // the scene keys stay inside the ranges of the scene's own pose list when it is next to us
});

test('the keys stay inside the ranges of the pose list of the scene', async () => {
  let POZA;
  try {
    ({ POZA } = await import(new URL('../scena/poza.js', import.meta.url)));
  } catch {
    try {
      ({ POZA } = await import(
        fileURLToPath(new URL('../../render/poza.js', import.meta.url))
          .replace(/\\/g, '/')
          .replace(/^([A-Za-z]):/, 'file:///$1:')
      ));
    } catch {
      return;
    }
  }
  const nowe = new Set();
  for (const u of UKLADY)
    for (const g of [0, 1])
      for (const p of siatka.filter((_, i) => i % 5 === 0)) {
        for (const [k, v] of Object.entries(poza(p, g, u).poza)) {
          if (nowe.has(k)) continue;
          assert.ok(POZA[k], `the scene knows ${k}`);
          assert.ok(
            v >= POZA[k][0] - 1e-9 && v <= POZA[k][1] + 1e-9,
            `${k}=${v} at ${p} (${u}) outside ${POZA[k][0]}..${POZA[k][1]}`,
          );
        }
      }
});

test('lime only at the discrepancy and at the chosen action', () => {
  for (const g of GALEZIE)
    for (const p of siatka) {
      const q = poza(p, g, 'szeroki').poza;
      const m = czas(p);
      if (q.impuls > 0.05) assert.ok(m >= 0.44 && m <= 0.508, `lime glint at ${p}`);
      if (q.dostep > 0.5 || q.usuniecie > 0.5)
        assert.ok(m >= 0.715 && m <= 0.825, `lime of the action at ${p}`);
    }
  assert.ok(zCzasu(0.474).poza.impuls > 1);
  assert.ok(
    zCzasu(0.6801).poza.impuls === 0 && zCzasu(0.6801).poza.kanal === 1,
    'the endpoints of the channels are found without lime',
  );
});

test('the hand-over: closed stone, the first angle, the shadow stays split, the rules unroll and roll up again', () => {
  const s = poza(0).poza;
  const e = poza(1).poza;
  for (const k of [...klucze.kamera, 'szczelina', 'swiat', 'uskok'])
    assert.ok(Math.abs(s[k] - e[k]) < 1e-9, `${k} the same angle at the end`);
  assert.equal(e.cienRozwarcie, 1);
  assert.ok(s.cienRozwarcie === 0 && e.cienRozwarcie >= 1, 'the shadow stays split');
  assert.ok(
    zCzasu(ROZWIN[0] - 0.001).rozwin === 0 &&
      poza(1).rozwin === 1 &&
      poza(1).poza.prostowanie === 1,
  );
  const pol = (ROZWIN[0] + ROZWIN[1]) / 2;
  assert.ok(zCzasu(pol).rozwin > 0.3 && zCzasu(pol).rozwin < 0.7);
  assert.ok(
    zCzasu(ROZWIN[0] - 0.001).poza.szczelina < 0.05,
    'the halves have come together before the shadow moves',
  );
  assert.ok(
    ROZWIN[0] - ZAMKNIECIE[1] >= 0.005,
    'a pause of rest between the closing and the unrolling',
  );
  assert.ok(
    zCzasu(0.855).poza.swiat === 1 &&
      zCzasu(0.87).poza.swiat === 0 &&
      zCzasu(0.9).poza.szczelina > 10,
    'the camera is out through the far light; the last of the gap closes before the eyes of the visitor',
  );
});

test('reduced motion: a series of separate imprints, the same in the whole act, no flight', () => {
  const druk = (p, g = 'dostep') => poza(p, g, 'szeroki', { druk: true });
  for (const [id, a, b] of AKTY) {
    const x = druk(a + 0.001);
    const y = druk(b - 0.001);
    assert.deepEqual(x.poza, y.poza, id);
    assert.equal(x.teksty[id] ?? 1, 1);
  }
  const poses = AKTY.map(([, a]) => JSON.stringify(druk(a + 0.001).poza));
  assert.equal(new Set(poses).size, AKTY.length, 'seven different imprints');
  assert.equal(druk(0.5).teksty['anamorfoza-napis'], 1);
  assert.ok(druk(0.77, 'usuniecie').poza.usuniecie > druk(0.77, 'dostep').poza.usuniecie);
});

test('curves: each is monotone, rests at its ends where it should, and they differ per kind of thing', () => {
  for (const [n, f] of Object.entries(KRZYWE)) {
    let prev = -1;
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const v = f(Math.min(1, t));
      assert.ok(v >= prev - 1e-12, `${n} monotone`);
      prev = v;
    }
    assert.ok(Math.abs(f(0)) < 1e-12 && Math.abs(f(1) - 1) < 1e-12, n);
  }
  assert.ok(KRZYWE.out(0.2) > 0.4, 'light is far on at 20 %');
  assert.ok(KRZYWE.masa(0.2) < 0.06, 'mass has hardly started at 20 %');
  assert.ok(KRZYWE.grav(0.5) === 0.25, 'the grain falls with t squared');
});

test('on the real scene path: continuous, the point is exact, the lips are passed close, first angle returns', async () => {
  let PZ;
  try {
    PZ = await import(new URL('../scena/poza.js', import.meta.url));
  } catch {
    return;
  }
  if (!PZ.droga || !PZ.KADRY) return;
  for (const [u, w, h] of [
    ['szeroki', 1440, 900],
    ['wysoki', 390, 844],
  ]) {
    const hero = PZ.pozaHero(w, h, u);
    const opc = {
      hero,
      punkt: PZ.KADRY[u].punkt,
      droga: PZ.droga,
      dalej: {
        druga: (t) => PZ.druga(t, u),
        dostep: PZ.KADRY[u].dostep,
        usuniecie: PZ.KADRY[u].usuniecie,
        wyjscie: (t, H, g) => PZ.wyjscie(t, H, u, g, [w, h]),
      },
    };
    const R = {};
    const all = siatkaCzasu.map((p) => poza(p, 'dostep', u, opc).poza);
    for (const k of Object.keys(all[0]))
      R[k] = Math.max(...all.map((x) => x[k])) - Math.min(...all.map((x) => x[k]));
    let worst = 0;
    let where = '';
    for (let i = 1; i < all.length; i++) {
      const szarp = siatka[i] > ZERWANIE.napiecie && siatka[i] < ZERWANIE.szarpniecie + krok;
      for (const k in all[i]) {
        if (!(R[k] > 1e-9) || k.startsWith('cel') || k === 'swiat') continue; // the aim point is only a direction: judged below as an angle
        assert.ok(Number.isFinite(all[i][k]), `${k} ${siatka[i]}`);
        // the lens shift is judged by its absolute step, not by a share of its travel: its travel on the phone shrank from 0.325 to
        // 0.101 while the step stayed 0.0200 per 0.001 (0.01 of the picture height = 8 px at 844 for 4 px of scroll, a gentle parallax)
        // and a share of a small travel calls a gentle step a jump. 0.03 per step is under 3 px of picture per px of scroll.
        if (k.startsWith('os')) {
          const d = Math.abs(all[i][k] - all[i - 1][k]);
          assert.ok(
            d <= 0.03 * (szarp ? 6.5 : 1),
            `${u}: lens shift ${k} moves ${d.toFixed(4)} per step at ${siatka[i]} (<= 0.03)`,
          );
          continue;
        }
        const j = Math.abs(all[i][k] - all[i - 1][k]) / R[k] / (szarp ? 6.5 : 1);
        if (j > worst) {
          worst = j;
          where = `${k}@${siatka[i]}`;
        }
      }
    }
    assert.ok(worst < 0.1, `${u}: worst jump ${worst.toFixed(3)} at ${where}`);
    const dir = (q) => {
      const v = [q.celX - q.okoX, q.celY - q.okoY, q.celZ - q.okoZ];
      const l = Math.hypot(...v);
      return v.map((x) => x / l);
    };
    let kat = 0;
    for (let i = 1; i < all.length; i++) {
      const a = dir(all[i - 1]);
      const b = dir(all[i]);
      kat = Math.max(
        kat,
        (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI,
      );
    }
    assert.ok(
      kat < 2.12, // the turn from the niches to the far light (79 degrees) is the one fast turn. The chapter is 5.3 screens of scroll now, not 4.5: 2.12 here is the same turn per pixel as 1.8 was
      `${u}: the view direction turns ${kat.toFixed(2)} deg per 0.001 at most`,
    );
    const P = PZ.KADRY[u].punkt;
    for (const p of [PLATEAU.anamorfoza[0], 0.52, PLATEAU.anamorfoza[1]].map(postepDla))
      for (const k of klucze.kamera.slice(0, 7))
        assert.ok(Math.abs(poza(p, 'dostep', u, opc).poza[k] - P[k]) < 1e-9, `${k} at the point`);
    const a = poza(0, 'dostep', u, opc).poza;
    const e = poza(1, 'dostep', u, opc).poza;
    for (const k of klucze.kamera)
      assert.ok(Math.abs(a[k] - e[k]) < 1e-6, `${k} first angle at the end`);
    // the place where the world changes on the way out is the same place in the room, 1 m before its wall, and the frame there is all light
    const przed = zCzasu(SWIATLO - 0.002, 'dostep', u, opc).poza;
    const po = zCzasu(SWIATLO + 0.002, 'dostep', u, opc).poza;
    assert.ok(
      przed.swiat === 1 &&
        po.swiat === 0 &&
        Math.hypot(przed.okoX - po.okoX, przed.okoY - po.okoY, przed.okoZ - po.okoZ) < 0.35,
      `${u}: one path through the far light`,
    );
    // in the gorge the eye stands beside the axis (the word is in pieces), on the plateau exactly on the point
    const g = zCzasu(0.33, 'dostep', u, opc).poza;
    assert.ok(Math.abs(g.okoY - P.okoY) > 0.03, 'the fragments do not meet in the gorge');
    // the lips (droga t = 0.8) are passed while the crack is open by 110 mm
    assert.ok(zCzasu(0.291, 'dostep', u, opc).poza.szczelina >= 109);
  }
});

test('the world changes behind the dark near edge: swiat goes 0 to 1 within less than 0.01, never mixed anywhere else', () => {
  for (const u of UKLADY)
    for (const g of [0, 1]) {
      const s = (m) => zCzasu(m, g, u).poza.swiat;
      for (const [a, b] of [
        [0.25, 0.35],
        [0.84, 0.9],
      ]) {
        const mid = [];
        let lo = null;
        let hi = null;
        for (let p = a; p <= b + 1e-9; p += 0.0005) {
          const v = s(p);
          if (v > 0.001 && v < 0.999) mid.push(p);
        }
        lo = mid[0];
        hi = mid.at(-1);
        assert.ok(hi - lo < 0.01, `${u}: the mixed stretch ${lo}..${hi} is shorter than 0.01`);
      }
      assert.ok(s(0.26) === 0 && s(0.28) === 0, 'no grey, foggy mix at 0.26 and 0.28');
      assert.ok(s(0.3) === 1);
    }
});

test('the trace leads the crack: the shadow parts by a hair from 0.13, is never less open than the stone, and the notch is not swallowed', () => {
  const G = ZERWANIE;
  for (const u of UKLADY)
    for (const g of [0, 1]) {
      const r = (p) => poza(p, g, u).poza;
      assert.ok(
        r(G.od - 0.001).cienRozwarcie === 0 && r(0.115).cienRozwarcie > 0.03,
        'a visible hair before the tension',
      );
      for (const p of siatka) {
        const q = r(p);
        const otwarcie = q.cienRozwarcie / 1; // 0..1 of the last picture
        if (p < G.napiecie) assert.ok(q.szczelina === 0, 'the stone is whole before the tension');
        assert.ok(
          otwarcie + 1e-9 >= Math.min(1, q.szczelina / 110),
          `${u} ${p}: the shadow is at least as open as the gap of the stone`,
        );
        assert.ok(q.cienWrab >= 0 || q.cienWrab === undefined);
      }
      // the hero notch (cienWrab 1 = the first picture) must not be taken away by the score: it is never set below the default
      for (const p of siatka) {
        const w = r(p).cienWrab;
        assert.ok(w === undefined || w >= 1, `${u} ${p}: cienWrab not lowered`);
      }
      // the shadow knows first: the fuse burns and the places of the inside stand open in it within the first 10 %, while the stone shows nothing
      assert.ok(
        r(0.05).cienLont > 0.3 &&
          r(0.05).cienPokoje === 1 &&
          r(0.05).rysa === 0 &&
          r(0.05).szczelina === 0,
      );
      assert.ok(
        r(G.od).cienLont === 1 && r(G.od).rysa === 0,
        'the line reaches the foot, then the stone answers',
      );
      // then only the trace stays, through the break and after the way back, until the shadow has become the report
      for (const p of [0.1, 0.2, 0.25, ROZWIN[0], 1].map(postepDla))
        assert.ok(Math.abs(r(p).cienPokoje - SLAD) < 1e-9, `the trace at ${p}`);
      assert.ok(r(postepDla(0.9)).cienPokoje === 1, 'on the way back the places stand open again');
      // the trace opens before the stone: at the tension the shadow is already open, the stone is still whole
      assert.ok(r(G.napiecie).cienRozwarcie > 0.1 && r(G.napiecie - 0.001).szczelina === 0);
    }
});

test('the hand-over of the texts never thins the veil: druga-strona to wybor leaves no gap in the coverage of the two acts', () => {
  // the page draws each act with its own veil at the opacity clamp((visibility - 0.4) * 5); two veils in a symmetric cross-fade cover only
  // 1 - (1 - o1)(1 - o2) = 0.75 at the middle, and the left edge of the picture flickers for one frame (migotanie, p = 0.678)
  const o = (v) => Math.min(1, Math.max(0, (v - 0.4) * 5));
  for (const u of UKLADY)
    for (const g of GALEZIE) {
      let worst = 1;
      let where = 0;
      let moving = 0;
      for (let p = 0.64; p <= 0.72; p += 0.0002) {
        const q = poza(p, g, u);
        const t = q.teksty;
        const a = o(t['druga-strona']);
        const b = o(t.wybor);
        const pokrycie = q.zaslona.bok; // one ground for both acts, given by the score
        if (pokrycie < worst) {
          worst = pokrycie;
          where = p;
        }
        if (a > 0.02 && a < 0.98 && b > 0.02 && b < 0.98) moving++;
      }
      assert.ok(
        worst >= 0.97,
        `${u}/${g}: the two acts cover only ${worst.toFixed(3)} of the veil at p = ${where.toFixed(4)}`,
      );
      assert.ok(
        moving * 0.0002 <= 0.005,
        `${u}/${g}: both texts are half-visible together for ${(moving * 0.0002).toFixed(4)} of progress (a short overlap only)`,
      );
    }
});

test('the picture owns the screen: the dark ground and the push of the picture are there only with words', () => {
  for (const p of siatka) {
    const q = poza(p, 'dostep', 'wysoki', {
      pas: { skala: 0.3, anamorfoza: 0.4, 'druga-strona': 0.4, wybor: 0.45, cien: 0.2 },
    });
    const slowa = Math.max(
      q.teksty.skala,
      q.teksty['anamorfoza-napis'],
      q.teksty['druga-strona'],
      q.teksty.wybor,
    );
    if (q.zaslona.dol > 0.5) {
      const obok = [-0.02, -0.01, 0.01, 0.02].some((d) => {
        const t = poza(p + d, 'dostep', 'wysoki').teksty;
        return Math.max(t.skala, t['anamorfoza-napis'], t['druga-strona'], t.wybor) > 0.3;
      });
      assert.ok(slowa > 0.3 || obok, `ground without words at ${p}`);
    }
  }
  for (const p of [0.43, 0.44, 0.57, 0.583, 0.82, 0.85])
    assert.ok(
      poza(p, 'dostep', 'wysoki').zaslona.dol < 0.05,
      `the picture owns the screen at ${p}`,
    );
});

test('no empty stretch: between two sentences there is never more than 0.16 of the chapter, and a light, the shadow or the camera moves in it', () => {
  let pusto = 0;
  for (const p of siatka) {
    const t = poza(p).teksty;
    const jest = Object.values(t).some((v) => v > 0.5);
    pusto = jest ? 0 : pusto + krok;
    assert.ok(pusto <= 0.165, `silence of ${pusto.toFixed(3)} before ${p}`);
    if (!jest && p > krok && p < 1) {
      const a = poza(p - krok).poza;
      const b = poza(p).poza;
      assert.ok(
        Object.keys(a).some((k) => Math.abs(a[k] - b[k]) > 1e-6),
        `nothing moves at ${p}`,
      );
    }
  }
});

test('the time of the score: the first quarter as it is scrolled, then short flights and room for what is read, never back', () => {
  for (const p of siatka.filter((q) => q <= 0.28)) assert.equal(czas(p), p);
  for (let i = 1; i < siatka.length; i++) {
    const v = (czas(siatka[i]) - czas(siatka[i - 1])) / krok;
    assert.ok(v > 0.1 && v < 3.4, `speed ${v.toFixed(2)} at ${siatka[i]}`);
    assert.ok(Math.abs(postepDla(czas(siatka[i])) - siatka[i]) < 2e-5, `back at ${siatka[i]}`);
  }
  assert.equal(czas(1), 1);
});

test('flights: a page that stops inside one gets the whole picture at its nearer end, the same from both sides, never far away', () => {
  for (let i = 1; i < LOTY.length; i++) assert.ok(LOTY[i][0] >= LOTY[i - 1][2]);
  const cale = (p) => Object.values(poza(p).teksty).every((v) => v === 0 || v === 1);
  for (const p of siatka) {
    const c = calosc(p);
    assert.equal(calosc(c), c, `rest at ${c}`);
    assert.ok(Math.abs(c - p) <= 0.051, `the eye goes ${Math.abs(c - p).toFixed(3)} from ${p}`);
  }
  for (const [a, , b] of LOTY) assert.ok(cale(a) && cale(b), `words whole or none at ${a}, ${b}`);
  // the words of the acts inside the rock stand only over pictures that stand: the word that has come together, the four places
  for (const p of siatka) {
    const t = poza(p).teksty;
    const m = czas(p);
    if (Math.max(t.skala, t['anamorfoza-napis'], t['druga-strona'], t.wybor) > 0.5)
      assert.ok((m > 0.405 && m < 0.556) || (m > 0.65 && m < 0.8), `words at ${p}, score ${m}`);
  }
});
