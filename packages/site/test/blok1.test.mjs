// Node tests of the first block: node --test packages/site/test/blok1.test.mjs
// They prove what can be proved without a browser: the one event is a pure function of time that never runs back,
// it starts on the whole stone and ends at rest on exactly the open still; in every window the light stands between
// the two words of the headline and the stone stands inside the picture.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import {
  CALY,
  CHWILE,
  CISZA,
  DLUGOSC,
  KADRY,
  KAMIEN,
  OS,
  OTWARTY,
  PODLOGA,
  POLOWA,
  RYSA,
  RYSA_OD,
  WYSOKIE,
  ZLOM,
  koniecRysy,
  poza,
  ramaOkna,
  swiatloKadru,
  szeroka,
} from '../blok1-dane.js';
import { POZA as ZAKRES, cienHero, pozaHero } from '../scena/poza.js';

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const KLUCZE = Object.keys(OTWARTY);
const co = (krok, fn) => {
  for (let t = -200; t <= DLUGOSC + 600; t += krok) fn(t, poza(t));
};

test('the pose is a pure function of time with the same keys at every moment, all of them keys of the scene', () => {
  co(7, (t, p) => {
    assert.deepEqual(Object.keys(p), KLUCZE, `t=${t}`);
    assert.deepEqual(poza(t), p, `t=${t}: a second call gives another pose`);
    for (const k of KLUCZE) {
      assert.ok(Number.isFinite(p[k]), `t=${t} ${k}=${p[k]}`);
      const z = ZAKRES[k];
      assert.ok(z, `${k} is no key of scena/poza.js`);
      assert.ok(p[k] >= z[0] - 1e-9 && p[k] <= z[1] + 1e-9, `t=${t} ${k}=${p[k]} outside ${z[0]}..${z[1]}`);
    }
  });
  const kod = src('blok1-dane.js');
  assert.doesNotMatch(kod, /Math\.random|Date\.now|performance\.|document\.|window\.|scrollY/);
});

test('before the event and at its first moment the stone is whole: nothing is open, no light falls through', () => {
  for (const t of [-1e6, -1, 0]) {
    const p = poza(t);
    for (const k of KLUCZE) assert.equal(p[k], 0, `t=${t} ${k}`);
  }
  assert.deepEqual(CALY, poza(-1));
});

test('nothing runs back: every key only grows, in steps a frame can follow', () => {
  let przed = poza(-200);
  co(1, (t, p) => {
    for (const k of KLUCZE)
      assert.ok(p[k] >= przed[k] - 1e-12, `t=${t}: ${k} falls from ${przed[k]} to ${p[k]}`);
    // one millisecond never moves the gap by more than a millimetre and a half (the jerk), nor the hairline by 1 %
    assert.ok(p.szczelina - przed.szczelina <= 1.5, `t=${t}: the gap jumps ${p.szczelina - przed.szczelina} mm`);
    if (t < CHWILE.zerwanie) assert.ok(p.rysa - przed.rysa <= 0.01, `t=${t}: the hairline jumps`);
    przed = p;
  });
});

test('the hairline runs from the top, waits where the grain holds, and only then the stone gives', () => {
  const { rysa, zawahanie, dalej, zerwanie } = CHWILE;
  assert.ok(rysa === 0 && rysa < zawahanie && zawahanie < dalej && dalej < zerwanie && zerwanie < DLUGOSC);
  // the critic's rhythm of 2026-12-24: a held breath of about a fifth of a second, not a pause one could count
  assert.ok(dalej - zawahanie >= 180 && dalej - zawahanie <= 300, 'the wait is felt and is not a stall');
  assert.ok(zerwanie <= 900, 'the stone gives within a second of the first sign');
  const a = poza(zawahanie).rysa;
  const b = poza(dalej).rysa;
  assert.ok(a > 0.4 && a < 0.65, `it waits about half way down (${a})`);
  assert.ok(b - a < 0.05, `while it waits it hardly moves (${b - a})`);
  assert.ok(poza(zerwanie - 1).rysa > 0.98, 'the hairline has arrived when the stone gives');
  co(5, (t, p) => {
    if (t <= zerwanie) {
      for (const k of KLUCZE) if (k !== 'rysa') assert.equal(p[k], 0, `t=${t}: ${k} moves before the stone gives`);
    } else assert.equal(p.rysa, 1, `t=${t}`);
  });
  // the break is a jerk: a fifth of the opening within 100 ms; then a short heavy settling, done a second after the break
  const pierwsze = poza(zerwanie + 100).szczelina / OTWARTY.szczelina;
  assert.ok(pierwsze > 0.15 && pierwsze < 0.45, `after 100 ms ${pierwsze}`);
  assert.ok(poza(zerwanie + 480).szczelina / OTWARTY.szczelina > 0.75, 'the halves are nearly at rest half a second after the break');
  assert.ok(poza(zerwanie + 1000).szczelina / OTWARTY.szczelina > 0.999);
});

test('the light comes after the break and from the top: its line runs down first, then it widens', () => {
  const { zerwanie } = CHWILE;
  let bieg = false;
  co(5, (t, p) => {
    if (p.cienLont < 1) assert.equal(p.cienRozwarcie, 0, `t=${t}: the line widens before it has arrived`);
    if (p.cienLont > 0 && p.cienLont < 1) bieg = true;
    assert.equal(p.cienUskok, 0, 'a shifted shadow shows slivers ahead of the line');
    assert.equal(p.cienPokoje, 0);
  });
  assert.ok(bieg, 'the line of light is never seen on its way');
  // the light follows at once: on its way 120 ms after the break, down the wall within a quarter of a second
  assert.ok(poza(zerwanie + 120).cienLont > 0.3 && poza(zerwanie + 120).cienLont < 1);
  assert.equal(poza(zerwanie + 240).cienLont, 1);
  assert.ok(poza(zerwanie + 300).cienRozwarcie > 0, 'the line begins to widen as soon as it has arrived');
});

test('the event ends at rest on exactly the open still, and stays', () => {
  for (const t of [DLUGOSC, DLUGOSC + 1, DLUGOSC + 5000, 1e9]) assert.deepEqual(poza(t), OTWARTY, `t=${t}`);
  // it has come to rest before the end: the last 80 ms move nothing a pixel could show
  const p = poza(DLUGOSC - 80);
  for (const k of KLUCZE) assert.ok(Math.abs(OTWARTY[k] - p[k]) <= 1e-3 * (ZAKRES[k][1] - ZAKRES[k][0]), k);
  assert.equal(OTWARTY.rysa, 1);
  assert.equal(OTWARTY.cienLont, 1);
  assert.equal(OTWARTY.cienRozwarcie, 1);
  assert.ok(OTWARTY.szczelina >= 26 && OTWARTY.szczelina <= 36, `the gap is ${OTWARTY.szczelina} mm`);
  assert.ok(OTWARTY.swiatloSzpary > 0);
});

test('the whole stone is read as whole first, and the visitor is never kept long', () => {
  assert.ok(CISZA >= 1200 && CISZA <= 2000, `stillness ${CISZA} ms`);
  assert.ok(DLUGOSC >= 1800 && DLUGOSC <= 2600, `event ${DLUGOSC} ms`);
  const kod = src('blok1.js');
  const czeka = +kod.match(/const CZEKA_NA_SCENE = (\d+);/)[1];
  assert.ok(czeka <= 2500, 'nobody waits longer than 2.5 s for a canvas: then the stills play the event');
  assert.ok(czeka > CISZA);
});

test('the break of the stone is lit: reach, strength and glint are numbers the scene accepts', () => {
  assert.equal(ZLOM.length, 3);
  assert.ok(ZLOM[0] > 0.1 && ZLOM[0] < 0.5 && ZLOM[1] > 0 && ZLOM[2] >= 0 && ZLOM[2] <= 1);
  assert.match(src('blok1.js'), /zlom: ZLOM,/);
  assert.match(src('scena/scena.js'), /uZlom: opcje\.zlom \?\?/);
});

/* ---------- where the stone stands ---------- */

// the headline as the CSS sets it (blok1.css): its size, its left edge, and the middle of the gap between the words
const naglowek = (W, H) => {
  const wers = Math.min((W / H <= 43 / 30 ? 0.0736 : 0.0764) * W, 0.1528 * H);
  const os = Math.max(0.056 * W, OS * W - 5.419 * 0.1528 * H);
  return { wers, os, przerwa: os + 5.419 * wers, koniec: os + 8.052 * wers }; // „Gdzie trafiają dane?” in Jost is 8.052 font sizes long
};

test('blok1.css and blok1-dane.js place the headline by the same numbers', () => {
  const css = src('blok1.css');
  assert.match(css, /--b1-wers: min\(7\.64vw, 15\.28svh\);/);
  assert.match(css, /@media \(min-width: 64em\) and \(max-aspect-ratio: 43\/30\) \{\s*:root \{\s*--b1-wers: min\(7\.36vw, 15\.28svh\);/);
  assert.match(css, /--b1-os: max\(5\.6vw, calc\(47vw - 82\.8svh\)\);/);
  assert.match(css, /--b1-podloga: 76\.5svh;/);
  assert.match(css, /object-position: 47% 76\.5%;/);
  assert.equal(OS, 0.47);
  assert.equal(PODLOGA, 0.765);
  assert.ok(Math.abs(5.419 * 15.28 - 82.8) < 0.01, 'the gap of the words is 5.419 font sizes from the left edge');
  assert.equal(KADRY.find((k) => k.media === '(max-aspect-ratio: 43/30)').nazwa, '4x3');
});

test('in every wide still the light falls into the gap between „trafiają” and „dane?” and the stone keeps clear of the words', () => {
  for (const k of KADRY) {
    const r = szeroka(k.W, k.H);
    const n = naglowek(k.W, k.H);
    for (const x of Object.values(r)) assert.ok(Number.isFinite(x));
    // the line of light, 0.054 focal lengths right of the left edge of the shadow, stands in the middle of the gap
    assert.ok(Math.abs(r.cien + 0.054 * r.f - n.przerwa) < 0.5, `${k.nazwa}: the light misses the gap`);
    // the floor of the picture is the line the headline stands on
    assert.ok(Math.abs(r.cy + 0.14035 * r.f - PODLOGA * k.H) < 0.5, `${k.nazwa}: floor`);
    // the stone: its right edge ends with the menu, its left edge leaves the question mark at least 0.4 of a font size
    // (measured on the stills: the dark body of the stone reaches from 0.0305 to 0.2256 focal lengths right of cx; the pale broken rim goes on to 0.245)
    const prawa = r.cx + 0.245 * r.f;
    const lewa = r.cx + 0.0305 * r.f;
    assert.ok(Math.abs(prawa - (k.W - n.os)) < 0.5, `${k.nazwa}: right edge`);
    assert.ok(lewa - n.koniec >= 0.4 * n.wers, `${k.nazwa}: the question mark is ${Math.round(lewa - n.koniec)} px from the stone`);
    // the whole stone is inside the picture: its top below the menu line
    assert.ok(r.cy - 0.252 * r.f > 0.03 * k.H, `${k.nazwa}: the top of the stone is cut`);
  }
});

test('a window that shows a still by "cover" gets the frame of that still, moved and scaled with it', () => {
  for (const k of KADRY) {
    assert.deepEqual(ramaOkna(k.W, k.H, k), szeroka(k.W, k.H), `${k.nazwa} at its own size`);
    for (const [w, h] of [
      [k.W * 0.5, k.H * 0.5],
      [k.W * 0.7, k.H * 0.75],
      [k.W * 0.8, k.H * 0.7],
    ]) {
      const r = ramaOkna(w, h, k);
      const s = Math.max(w / k.W, h / k.H);
      const z = szeroka(k.W, k.H);
      assert.ok(Math.abs(r.f - z.f * s) < 1e-9);
      // the point held by object-position stays where it is: OS of the width, PODLOGA of the height
      const xo = (x) => x * s + (w - k.W * s) * OS;
      const yo = (y) => y * s + (h - k.H * s) * PODLOGA;
      assert.ok(Math.abs(r.cx - xo(z.cx)) < 1e-9 && Math.abs(r.cy - yo(z.cy)) < 1e-9 && Math.abs(r.cien - xo(z.cien)) < 1e-9);
      assert.ok(Math.abs(xo(OS * k.W) - OS * w) < 1e-9 && Math.abs(yo(PODLOGA * k.H) - PODLOGA * h) < 1e-9);
    }
  }
});

test('the stills are ordered from the narrowest window to the widest, the last one without a query', () => {
  const granice = KADRY.map((k) => (k.media ? k.media.match(/^\(max-aspect-ratio: (\d+)\/(\d+)\)$/) : null));
  assert.equal(KADRY.at(-1).media, '');
  let przed = 0;
  KADRY.slice(0, -1).forEach((k, i) => {
    assert.ok(granice[i], `${k.nazwa}: ${k.media}`);
    const g = granice[i][1] / granice[i][2];
    assert.ok(g > przed, `${k.nazwa} comes too late`);
    // the still serves windows up to its limit: it is drawn for a window a little narrower than that limit
    assert.ok(k.W / k.H <= g && k.W / k.H > przed, `${k.nazwa}: ${k.W}x${k.H} lies outside its own query`);
    przed = g;
  });
  assert.ok(KADRY.at(-1).W / KADRY.at(-1).H > przed);
  assert.deepEqual(WYSOKIE.map((k) => k.nazwa), ['wysoki', 'niski']);
  for (const k of WYSOKIE) {
    assert.ok(k.H > k.W);
    for (const x of Object.values(k.rama)) assert.ok(Number.isFinite(x));
    assert.ok(k.rama.cien > 0 && k.rama.cien < k.rama.cx, `${k.nazwa}: the light stands left of the stone, inside the picture`);
  }
});

test('the first pose of the scene takes the frame of the block', () => {
  const k = KADRY.at(-1);
  const r = szeroka(k.W, k.H);
  const p = pozaHero(k.W, k.H, 'szeroki', r);
  for (const x of Object.values(p)) assert.ok(typeof x !== 'number' || Number.isFinite(x));
  assert.notDeepEqual(p, pozaHero(k.W, k.H, 'szeroki', { ...r, cx: r.cx + 100 }), 'the frame does not reach the camera');
  assert.notDeepEqual(
    cienHero(k.W, k.H, 'szeroki', r),
    cienHero(k.W, k.H, 'szeroki', { ...r, cien: r.cien + 100 }),
    'the frame does not reach the shadow',
  );
});

/* ---------- the event drawn with the two stills (blok1.js, zapas) ---------- */
test('the hairline of the stills is the hairline of the scene: one start, one line, one end', () => {
  assert.match(src('blok1.js'), /rysaZGory: RYSA_OD,/, 'the scene starts the hairline where the data say');
  assert.match(src('scena/scena.js'), /typeof opcje\.rysaZGory === 'number' \? opcje\.rysaZGory/);
  assert.ok(RYSA_OD > KAMIEN.wys && RYSA_OD < KAMIEN.wys + 0.2, 'it starts at the rib, just above the honed face');
  assert.equal(koniecRysy(0), 0);
  assert.equal(koniecRysy(1), 1);
  let przed = 0;
  for (let r = 0; r <= 1.0001; r += 0.01) {
    const k = koniecRysy(Math.min(1, r));
    assert.ok(k >= przed - 1e-12 && k <= 1, `rysa=${r}`);
    przed = k;
  }
  // the line of the break on the honed face: from the rib to the foot, top down, inside the stone
  assert.equal(RYSA[0][1], KAMIEN.zebro);
  assert.ok(Math.abs(RYSA.at(-1)[1] - KAMIEN.stopa) < 0.003);
  RYSA.forEach(([u, v], i) => {
    assert.ok(u > KAMIEN.lewa && u < KAMIEN.prawa, `point ${i} lies on the stone`);
    if (i) assert.ok(v > RYSA[i - 1][1], `point ${i} lies below the one before`);
  });
  assert.ok(POLOWA.przesuw > 0 && POLOWA.przesuw < 0.02 && POLOWA.odchyl > 0 && POLOWA.odchyl < 0.05);
});

test('with the stills the light keeps the order of the scene: wall from the top, then the floor, never before the break', () => {
  const { zerwanie } = CHWILE;
  let sciana = 0,
    podloga = 0,
    caly = 1;
  for (let po = 0; po <= DLUGOSC - zerwanie; po += 5) {
    const w = swiatloKadru(poza(zerwanie + po), po);
    for (const k of ['sciana', 'podloga', 'sila', 'caly']) assert.ok(w[k] >= 0 && w[k] <= 1, `po=${po} ${k}=${w[k]}`);
    assert.ok(w.sciana >= sciana && w.podloga >= podloga && w.caly <= caly, `po=${po}: something runs back`);
    if (w.podloga > 0) assert.ok(w.sciana >= 0.95, `po=${po}: the floor has light before the wall has it`);
    [sciana, podloga, caly] = [w.sciana, w.podloga, w.caly];
  }
  assert.equal(swiatloKadru(poza(zerwanie), 0).sila, 0, 'no light at the moment of the break');
  assert.equal(swiatloKadru(poza(zerwanie + 30), 30).podloga, 0);
  const koniec = swiatloKadru(OTWARTY, DLUGOSC - zerwanie);
  assert.deepEqual([koniec.sciana, koniec.podloga, koniec.sila, koniec.caly], [1, 1, 1, 0], 'it ends on exactly the open still');
});

test('every still knows where its line of light lies and has its hairline as a small picture of its own', () => {
  const strona = src('index.html');
  for (const k of [...KADRY, ...WYSOKIE]) {
    const [l, p, g, d] = k.swiatlo;
    assert.ok(l >= 0 && l < p && p <= k.W && g >= 0 && g < k.H && d > 0, `${k.nazwa}: ${k.swiatlo}`);
    const r = k.rama ?? szeroka(k.W, k.H);
    assert.ok(p < r.cx + KAMIEN.lewa * r.f, `${k.nazwa}: the light on the wall lies left of the stone`);
    const plik = new URL(`../kadry/rysa-${k.nazwa}.webp`, import.meta.url);
    assert.ok(existsSync(plik), `kadry/rysa-${k.nazwa}.webp`);
    assert.ok(statSync(plik).size <= 5000, `rysa-${k.nazwa}.webp weighs ${statSync(plik).size} B`);
  }
  assert.doesNotMatch(strona, /rysa-/, 'the page does not ask for the hairline: only blok1.js does, when the canvas is late');
  assert.match(src('blok1.js'), /replace\(\/otwarty-\(\?=\[\^\/\]\*\$\)\/, 'rysa-'\)/);
});
