// The first block in a real browser: what static.test.mjs and blok1.test.mjs cannot see.
//   STONEKEEP_PLAYWRIGHT=<folder with node_modules/playwright-core> node packages/site/test/blok1-przegladarka.mjs (--dist <built folder> | --url <http://host:port>) [--json file]
// One screen in the ordinary flow, the states of the one event in their order, both stills, the page without script,
// with reduced motion and without WebGL, keyboard order, anchors, the warning about 0.9.0, layout shift, foreign
// hosts, console errors, print, and axe-core on the block when the tools folder has it. Nothing is installed or sent.
// From the lab of the scrolled chapter (scenariusze.mjs, removed 2026-12-24) it keeps what still means something here:
// the picture the canvas takes over is the picture of the still, a lost context falls back to the still, the words
// keep their contrast on the picture, nothing moves at rest, the window of a page zoomed to 200 %.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { launchEdge, loadPlaywright, serve, usage } from './lab.mjs';
import { helperPage, odstep, rozni, swiatlo } from './obraz.mjs';
import { STANY } from './selektory.mjs';
import { CHWILE, DLUGOSC, KADRY, KAMIEN, RYSA, WYSOKIE, szeroka } from '../blok1-dane.js';

const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : null);
const chromium = loadPlaywright();
if (!chromium || (!arg('--dist') && !arg('--url'))) {
  process.stdout.write(`${usage}\n`);
  process.exit(2);
}
let server = null;
let base = arg('--url');
if (!base) {
  server = serve(resolve(arg('--dist')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}
base = base.replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wyniki = [];
const sprawdz = (gdzie, co, ok, ile = '') => {
  wyniki.push({ gdzie, co, ok: !!ok, ile: String(ile) });
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${gdzie}: ${co}${ile === '' ? '' : ` (${ile})`}\n`);
};

const OKNA = [
  { n: '1900x950@1.5', w: 1900, h: 950, dpr: 1.5 },
  { n: '1440x900', w: 1440, h: 900 },
  { n: '1024x768', w: 1024, h: 768 },
  { n: '1280x620', w: 1280, h: 620 }, // low wide windows: the slab once ended 1 to 6 px above the edge
  { n: '1366x650', w: 1366, h: 650 },
  { n: '1100x500', w: 1100, h: 500 },
  { n: '768x1024', w: 768, h: 1024 },
  { n: '390x844@3', w: 390, h: 844, dpr: 3, tel: true },
  { n: '360x640@2', w: 360, h: 640, dpr: 2, tel: true },
  { n: '844x390', w: 844, h: 390, tel: true },
  { n: '720x450 (1440x900 at 200 %)', w: 720, h: 450 },
  { n: '375x465', w: 375, h: 465, tel: true, bezObrazu: true }, // the words without the picture: nothing plays
];
const ZDANIE = 'Stonekeep czyta kod sklepu i pokazuje pola, których brakuje w mapie, czyli w spisie danych osobowych.';
const UWAGA = /Usuwania i eksportu z wersji 0\.9\.0 nie uruchamiaj na danych, które są Ci potrzebne/;

const browser = await launchEdge(chromium);
const pomoc = await helperPage(browser);
const BEZ_WEBGL = (p) =>
  p.addInitScript(() => {
    const g = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (t, ...a) {
      return /webgl/.test(t) ? null : g.call(this, t, ...a);
    };
    if (window.OffscreenCanvas) OffscreenCanvas.prototype.getContext = () => null;
  });
/** Is the slab drawn in two halves? Looks at the picture, not at an attribute: a light line runs between the two links. */
async function plytaPeknieta(page, dpr = 1) {
  const r = await page.evaluate(() => {
    const [a, b] = [...document.querySelectorAll('.blok1 .plyta a')].map((e) => e.getBoundingClientRect());
    const jedenNadDrugim = b.top >= a.bottom - 2;
    // a strip across the border of the halves, where no letter stands
    return jedenNadDrugim ? { x: a.left + 6, y: (a.bottom + b.top) / 2 - 9, w: 14, h: 18 } : { x: (a.right + b.left) / 2 - 9, y: a.top + 5, w: 18, h: 9 };
  });
  const png = await page.screenshot({ clip: { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.w), height: Math.ceil(r.h) } });
  const [[, jasne]] = await swiatlo(pomoc, png, [{ x: 0, y: 0, w: r.w, h: r.h }], dpr);
  return jasne > 0.3;
}
const zrzutBloku = (page) => page.screenshot({ clip: { x: 0, y: 0, ...page.viewportSize() } });
async function otworz(o, opcje = {}, przed = null) {
  const ctx = await browser.newContext({
    viewport: { width: o.w, height: o.h },
    deviceScaleFactor: o.dpr ?? 1,
    hasTouch: !!o.tel,
    ...opcje,
  });
  const page = await ctx.newPage();
  const dziennik = { bledy: [], obce: [], prosby: [] };
  page.on('pageerror', (e) => dziennik.bledy.push(e.message));
  page.on('console', (m) => m.type() === 'error' && dziennik.bledy.push(m.text()));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['data:', 'blob:', 'about:'].includes(u.protocol)) {
      dziennik.prosby.push(u.pathname);
      if (u.origin !== new URL(base).origin) dziennik.obce.push(r.url());
    }
  });
  page.on('response', (r) => r.status() >= 400 && dziennik.bledy.push(`${r.status()} ${r.url()}`));
  // the states of the event as the page writes them, and every layout shift
  await page.addInitScript(() => {
    window.__stany = [];
    window.__rendery = []; // who draws the block, and in which state of the event it changed
    window.__cls = 0;
    const zapisz = () => {
      const html = document.documentElement;
      if (!html) return;
      const s = html.dataset.pekniecie ?? '';
      if (window.__stany.at(-1)?.[0] !== s) window.__stany.push([s, Math.round(performance.now()), !!document.querySelector('.blok1 .plyta[data-plyta-cala]')]);
    };
    // the document has no root element yet when this runs
    new MutationObserver(zapisz).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-pekniecie'] });
    new MutationObserver(() => {
      const r = document.querySelector('section.blok1')?.dataset.render ?? '';
      if (window.__rendery.at(-1)?.[0] !== r) window.__rendery.push([r, document.documentElement.dataset.pekniecie ?? '', Math.round(performance.now())]);
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-render'] });
    addEventListener('DOMContentLoaded', zapisz);
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      /* no layout-shift entries in this browser */
    }
  });
  if (przed) await przed(page);
  return { ctx, page, dziennik };
}
const koniecZdarzenia = (page, ms = 14000) =>
  page.waitForFunction(() => document.documentElement.dataset.pekniecie === 'bylo', null, { timeout: ms }).then(
    () => true,
    () => false,
  );

try {
  /* ---------- every window: one screen, ordinary flow, the event in its order ---------- */
  for (const o of OKNA) {
    const { ctx, page, dziennik } = await otworz(o);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const m = await page.evaluate(() => {
      const b = document.querySelector('section.blok1').getBoundingClientRect();
      const d = document.querySelector('section.blok2#jak').getBoundingClientRect();
      const p = document.querySelector('.blok1 .plyta');
      return {
        gora: b.top,
        wys: b.height,
        okno: innerHeight,
        nastepna: d.top - b.bottom,
        szer: document.documentElement.scrollWidth - innerWidth,
        stan: document.documentElement.dataset.pekniecie,
        cala: p.hasAttribute('data-plyta-cala'),
        powietrze: Math.min(innerHeight, b.bottom) - p.getBoundingClientRect().bottom,
        szeroko: matchMedia('(min-width: 64em)').matches,
        min: parseFloat(getComputedStyle(document.querySelector('section.blok1')).minHeight) || 0,
      };
    });
    sprawdz(o.n, 'the block begins at the top of the page', Math.abs(m.gora) < 1, m.gora);
    if (o.n === '844x390') sprawdz(o.n, 'a phone on its side: the block is no higher than the window, the foot of the stone is inside it', m.wys <= m.okno, `${m.wys} of ${m.okno}`);
    sprawdz(o.n, 'the block is one window high (or its smallest height in a very low window)', Math.abs(m.wys - Math.max(m.okno, m.min)) <= 1 || (o.h < 500 && m.wys <= m.okno + 1), `${m.wys} of ${m.okno}`);
    sprawdz(o.n, 'the second sentence follows directly', Math.abs(m.nastepna) < 1, m.nastepna);
    sprawdz(o.n, 'nothing is wider than the window', m.szer <= 0, m.szer);
    sprawdz(o.n, 'at least 20 px of air between the slab and the lower edge', m.powietrze >= 20, `${m.powietrze} px`);
    const peknietaNaPoczatku = await plytaPeknieta(page, o.dpr ?? 1);
    if (o.bezObrazu) sprawdz(o.n, 'no picture, so nothing waits: no state, the slab in two halves', m.stan === undefined && !m.cala && peknietaNaPoczatku, `${m.stan} ${m.cala}`);
    else if (m.szeroko) sprawdz(o.n, 'the stone waits whole, the slab with it', m.stan === 'czeka' && m.cala && !peknietaNaPoczatku, `${m.stan} ${m.cala} drawn split: ${peknietaNaPoczatku}`);
    // below 64em the slab does not take part: it stands between the words and the next section, far from the stone
    else sprawdz(o.n, 'the stone waits whole; the slab of a narrow window is in two halves from the first frame', m.stan === 'czeka' && peknietaNaPoczatku, `${m.stan} drawn split: ${peknietaNaPoczatku}`);
    // the words and both actions are there and can be used from the first moment
    const t = await page.evaluate(() => {
      const w = (e) => {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        return r.width > 0 && r.height > 0 && s.visibility === 'visible' && +s.opacity > 0.99;
      };
      const a = [...document.querySelectorAll('.blok1 .plyta a')];
      const naWierzchu = a.map((e) => {
        const r = e.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el === e || e.contains(el);
      });
      return {
        h1: document.querySelector('.blok1 h1').innerText.replace(/\s+/g, ' ').trim(),
        zdanie: document.querySelector('.blok1 .zdanie').innerText.replace(/\s+/g, ' ').trim(),
        // on a phone the two lines of the headline are placed one by one and the h1 itself has no box
        widac: [...document.querySelectorAll('.blok1 h1 .w'), document.querySelector('.blok1 .zdanie'), ...a].map(w),
        naWierzchu,
        wOknie: a.map((e) => e.getBoundingClientRect().bottom <= Math.max(innerHeight, document.querySelector('section.blok1').getBoundingClientRect().bottom) + 1),
      };
    });
    sprawdz(o.n, 'headline and sentence word for word', t.h1 === 'Gdzie trafiają dane?' && t.zdanie === ZDANIE, t.h1);
    sprawdz(o.n, 'headline, sentence and both links are visible at once', t.widac.every(Boolean), t.widac.join());
    sprawdz(o.n, 'both links can be clicked while the stone still waits', t.naWierzchu.every(Boolean) && t.wOknie.every(Boolean), `${t.naWierzchu.join()} ${t.wOknie.join()}`);
    // ordinary flow: the page scrolls from the first moment and the block goes with it
    const kadrPrzed = await page.evaluate(() => document.querySelector('.blok1 [data-scena-kadr]').getBoundingClientRect().top);
    await page.evaluate(() => scrollTo({ top: 240, behavior: 'instant' }));
    const poPrzewinieciu = await page.evaluate(() => {
      const kadr = document.querySelector('.blok1 [data-scena-kadr]');
      // a very low narrow window shows the words without the picture
      return [scrollY, document.querySelector('section.blok1').getBoundingClientRect().top, getComputedStyle(kadr).display === 'none' ? null : kadr.getBoundingClientRect().top, getComputedStyle(kadr).position, getComputedStyle(document.querySelector('section.blok1')).position];
    });
    sprawdz(o.n, 'the page scrolls at once and the block moves with it (nothing pinned)', poPrzewinieciu[0] === 240 && Math.abs(poPrzewinieciu[1] + 240) < 1 && (poPrzewinieciu[2] === null || Math.abs(poPrzewinieciu[2] - (kadrPrzed - 240)) < 1) && !/sticky|fixed/.test(`${poPrzewinieciu[3]} ${poPrzewinieciu[4]}`), poPrzewinieciu.join(' '));
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    const doszlo = o.bezObrazu ? (await sleep(4000), true) : await koniecZdarzenia(page);
    await sleep(300);
    const k = await page.evaluate(() => ({
      stany: window.__stany,
      cls: window.__cls,
      cala: document.querySelector('.blok1 .plyta').hasAttribute('data-plyta-cala'),
      render: document.querySelector('section.blok1').dataset.render,
      plocien: document.querySelectorAll('.blok1 canvas').length,
      ukryte: [...document.querySelectorAll('.blok1 canvas')].every((c) => c.getAttribute('aria-hidden') === 'true' && c.tabIndex === -1),
      calyWidac: getComputedStyle(document.querySelector('.blok1 .kadr-caly')).display !== 'none',
      zapas: document.querySelectorAll('.blok1 .kadr-zapas').length,
    }));
    const kolejnosc = k.stany.map((s) => s[0]).filter(Boolean);
    const wzor = o.bezObrazu ? [] : ['czeka', 'rysa', 'peka', 'bylo'];
    sprawdz(o.n, 'the event runs once, in its order, and ends', doszlo && kolejnosc.join() === wzor.join(), kolejnosc.join(' > '));
    sprawdz(o.n, 'every state is an agreed one', kolejnosc.every((s) => STANY.includes(s)));
    const peka = k.stany.find((s) => s[0] === 'peka');
    // (whole while it waits: checked above; the first entry is written before the body exists)
    if (!o.bezObrazu) sprawdz(o.n, 'the slab is whole while the hairline runs and split from the moment the stone gives', k.stany.filter((s) => s[0] === 'rysa').every((s) => s[2]) && peka && !peka[2] && !k.cala && (await plytaPeknieta(page, o.dpr ?? 1)), k.stany.map((s) => s.join(':')).join(' '));
    const start = k.stany.find((s) => s[0] === 'rysa')?.[1] ?? 0;
    const czas = [start, peka?.[1] ?? 0, k.stany.find((s) => s[0] === 'bylo')?.[1] ?? 0];
    // whoever draws it: nobody waits for a canvas longer than CZEKA_NA_SCENE (blok1.js), so the event begins about 3 s after the navigation at the latest
    if (!o.bezObrazu) sprawdz(o.n, 'the event starts within 3.5 s of the navigation', start > 0 && start < 3500, `${start} ms, drawn by ${k.render}`);
    if (!o.bezObrazu) sprawdz(o.n, 'the stone gives and comes to rest at the moments of the score, within three frames', Math.abs(czas[1] - czas[0] - CHWILE.zerwanie) <= 50 && Math.abs(czas[2] - czas[0] - DLUGOSC) <= 50, `${czas[1] - czas[0]} and ${czas[2] - czas[0]} ms`);
    sprawdz(o.n, 'nothing of the stills that play the event is left behind', k.zapas === 0, k.zapas);
    if (!o.bezObrazu) {
      await sleep(900);
      const [a, b] = [await zrzutBloku(page), (await sleep(400), await zrzutBloku(page))];
      const d = await rozni(pomoc, a, b, 320);
      sprawdz(o.n, 'at rest nothing moves', d.mean < 0.0005 && d.share === 0, `mean ${d.mean.toFixed(5)}, cells ${d.share}`);
      const zmiany = await page.evaluate(() => window.__rendery);
      sprawdz(o.n, 'after the end nobody else takes over the picture while it is in the window', zmiany.every((z) => z[1] !== 'bylo'), JSON.stringify(zmiany));
    }
    sprawdz(o.n, 'afterwards the whole stone is gone and the picture is the open one', !k.calyWidac && k.plocien <= 1 && k.ukryte, `render=${k.render}`);
    sprawdz(o.n, 'layout shift over the whole event below 0.01', k.cls < 0.01, k.cls.toFixed(4));
    sprawdz(o.n, 'no request leaves the site', dziennik.obce.length === 0, dziennik.obce.join(' '));
    sprawdz(o.n, 'no console error, no failed request', dziennik.bledy.length === 0, dziennik.bledy.join(' | '));
    await ctx.close();
  }

  const szer = OKNA[0];
  const tel = OKNA.find((x) => x.n === '390x844@3');

  /* ---------- without script ---------- */
  for (const o of [szer, tel]) {
    const { ctx, page, dziennik } = await otworz(o, { javaScriptEnabled: false });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const kadr = page.locator('.blok1 img[data-still="otwarty"]');
    sprawdz(`${o.n} no script`, 'the open stone is the picture', (await kadr.isVisible()) && !(await page.locator('.blok1 .kadr-caly').isVisible()));
    sprawdz(`${o.n} no script`, 'both links are visible and lead to their pages', (await page.locator('.blok1 .plyta a').evaluateAll((a) => a.map((e) => e.getAttribute('href')).join())) === 'raport-przykladowy.html,sprawdz-projekt.html' && (await page.locator('.blok1 .plyta a').first().isVisible()));
    sprawdz(`${o.n} no script`, 'the warning about 0.9.0 is visible text', (await page.locator('.uwaga-wersji').isVisible()) && UWAGA.test((await page.locator('.uwaga-wersji').innerText()).replace(/\s+/g, ' ')));
    sprawdz(`${o.n} no script`, 'no failed request', dziennik.bledy.length === 0, dziennik.bledy.join(' | '));
    const kadry = dziennik.prosby.filter((p) => /\/kadry\/(otwarty|caly|rysa)-/.test(p));
    sprawdz(`${o.n} no script`, 'one still is fetched, the open one', kadry.length === 1 && /otwarty-/.test(kadry[0]), kadry.join());
    await ctx.close();
  }

  /* ---------- reduced motion ---------- */
  for (const o of [szer, tel]) {
    const { ctx, page, dziennik } = await otworz(o, { reducedMotion: 'reduce' });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await sleep(2500);
    const r = await page.evaluate(() => ({
      stan: document.documentElement.dataset.pekniecie ?? '',
      stany: window.__stany.map((s) => s[0]).join(),
      plocien: document.querySelectorAll('.blok1 canvas').length,
      cala: document.querySelector('.blok1 .plyta').hasAttribute('data-plyta-cala'),
      caly: getComputedStyle(document.querySelector('.blok1 .kadr-caly')).display,
      cls: window.__cls,
    }));
    sprawdz(`${o.n} reduced motion`, 'nothing plays: the open stone, the split slab, no canvas', r.stan === '' && r.stany === '' && r.plocien === 0 && !r.cala && r.caly === 'none', JSON.stringify(r));
    sprawdz(`${o.n} reduced motion`, 'the whole stone is not fetched, nor the scene', !dziennik.prosby.some((p) => /kadry\/(caly|rysa)-|\/scena\/(scena|glsl|robotnik|kamien-|skora-)/.test(p)), dziennik.prosby.filter((p) => /caly-|scena/.test(p)).join());
    sprawdz(`${o.n} reduced motion`, 'no layout shift, no error', r.cls < 0.01 && dziennik.bledy.length === 0, `${r.cls} ${dziennik.bledy.join(' | ')}`);
    await ctx.close();
  }

  /* ---------- without WebGL: the same event, drawn with the two stills ---------- */
  let obrazBezWebgl = null;
  {
    const { ctx, page, dziennik } = await otworz(szer, {}, BEZ_WEBGL);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const doszlo = await koniecZdarzenia(page);
    const st = await page.evaluate(() => window.__stany);
    const rysa = st.find((s) => s[0] === 'rysa');
    sprawdz('no WebGL', 'the same states in the same order, ending on the open stone', doszlo && st.map((s) => s[0]).filter(Boolean).join() === 'czeka,rysa,peka,bylo', st.map((s) => s.join(':')).join(' '));
    sprawdz('no WebGL', 'it starts as soon as the stillness of the whole stone is over: nothing waits for a canvas that cannot come', rysa && rysa[1] < 2600, rysa?.[1]);
    sprawdz('no WebGL', 'the hairline is one small picture, asked for once', dziennik.prosby.filter((p) => /\/kadry\/rysa-/.test(p)).length === 1, dziennik.prosby.filter((p) => /rysa-/.test(p)).join());
    sprawdz('no WebGL', 'no error', dziennik.bledy.length === 0, dziennik.bledy.join(' | '));
    await sleep(600);
    obrazBezWebgl = await zrzutBloku(page);
    await ctx.close();
  }

  /* ---------- the stills play the event in the order of the scene (clock held, frame by frame) ---------- */
  for (const o of [szer, tel]) {
    const { ctx, page } = await otworz(o, {}, BEZ_WEBGL);
    await page.clock.install();
    await page.goto(`${base}/`, { waitUntil: 'load' });
    // the clock of the page is held while the stone still waits and then moved in steps of 8 ms, so the moment the event
    // begins is known to a frame and every sample below stands where it says
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 150));
    const odPoczatku = () => page.evaluate(() => { const r = window.__stany.find((s) => s[0] === 'rysa'); return r ? performance.now() - r[1] : -1; });
    let t = -1;
    for (let i = 0; i < 900 && t < 0; i++) {
      await page.clock.runFor(8);
      t = await odPoczatku();
    }
    // where things lie in this window: read from the still as the page shows it
    const g = await page.evaluate(() => {
      const img = document.querySelector('.blok1 img[data-still="otwarty"]');
      const b = img.getBoundingClientRect();
      return { plik: img.currentSrc, b: [b.left, b.top, b.width, b.height], pozycja: getComputedStyle(img).objectPosition };
    });
    const kadr = [...KADRY, ...WYSOKIE].find((x) => g.plik.includes(`-${x.nazwa}.`));
    const r = kadr.rama ?? szeroka(kadr.W, kadr.H);
    const skala = Math.max(g.b[2] / kadr.W, g.b[3] / kadr.H);
    const [px, py] = g.pozycja.split(' ').map((v, i) => (v.endsWith('%') ? ((g.b[2 + i] - (i ? kadr.H : kadr.W) * skala) * parseFloat(v)) / 100 : parseFloat(v)));
    const X = (x) => g.b[0] + px + x * skala;
    const Y = (y) => g.b[1] + py + y * skala;
    const F = (u, v) => [X(r.cx + u * r.f), Y(r.cy + v * r.f)];
    const [la, lb, lt, ld] = kadr.swiatlo;
    const podloga = Y(r.cy + 0.14035 * r.f);
    const [xl] = F(KAMIEN.lewa, 0);
    const [xr, yg] = F(KAMIEN.prawa, KAMIEN.gora);
    const [, ys] = F(0, KAMIEN.stopa);
    const [, yz] = F(0, KAMIEN.zebro);
    const srodek = F((RYSA[0][0] + RYSA[4][0]) / 2, 0); // the upper third of the line of the break leans a little to the left
    const pola = {
      // the upper part of the hairline, the whole stone, the light on the wall above and below, the light on the floor
      rysa: [srodek[0] - 22, yz + 4, 44, (ys - yz) * 0.3],
      kamien: [xl, yg, xr - xl, ys - yg],
      scianaGora: [X(la) - 6, Y(lt), X(lb) - X(la) + 12, (podloga - Y(lt)) * 0.3],
      scianaDol: [X(la) - 6, podloga - (podloga - Y(lt)) * 0.3, X(lb) - X(la) + 12, (podloga - Y(lt)) * 0.3 - 2],
      // between the line on the wall and the stone; where they stand close (a phone) the strip begins under the line and keeps 3 px off the edge of the stone, which is not floor
      podloga: xl - X(lb) > 24 ? [X(lb) + (xl - X(lb)) * 0.45, podloga + 2, (xl - X(lb)) * 0.5, ld * skala] : [X(la), podloga + 2, xl - 3 - X(la), ld * skala],
    };
    const okno = page.viewportSize();
    const zdjecia = async () => {
      const w = {};
      for (const [k, [x, y, sz, wy]] of Object.entries(pola)) {
        const x0 = Math.max(0, Math.floor(x)),
          y0 = Math.max(0, Math.floor(y));
        w[k] = await page.screenshot({ clip: { x: x0, y: y0, width: Math.max(2, Math.min(okno.width - x0, Math.ceil(sz))), height: Math.max(2, Math.min(okno.height - y0, Math.ceil(wy))) } });
      }
      return w;
    };
    const T = [0, 150, 380, 600, 800, 840, 880, 910, 940, 980, 1060, 1200, 1400, 1700, 2000];
    sprawdz(`${o.n} stills`, 'the held clock stands in the first frame of the event', t >= 0 && t <= 12, `${t} ms`);
    const zero = await zdjecia();
    const przebieg = [];
    for (const cel of T.slice(1)) {
      await page.clock.runFor(cel - t);
      t = cel;
      await sleep(90);
      const z = await zdjecia();
      const d = {};
      for (const k of Object.keys(pola)) d[k] = (await rozni(pomoc, zero[k], z[k], 48)).mean;
      przebieg.push({ t, ...d, plyta: await plytaPeknieta(page, o.dpr ?? 1), stan: await page.evaluate(() => document.documentElement.dataset.pekniecie) });
    }
    const pierwszy = (k, prog) => przebieg.find((p) => p[k] > prog)?.t ?? Infinity;
    const przed = przebieg.filter((p) => p.t < CHWILE.zerwanie);
    // thresholds: a hairline changes its strip by a few thousandths, the open stone changes the box of the stone by hundredths
    const kiedy = { rysa: pierwszy('rysa', 0.0008), kamien: pierwszy('kamien', 0.012), plyta: przebieg.find((p) => p.plyta)?.t ?? Infinity, scianaGora: pierwszy('scianaGora', 0.01), scianaDol: pierwszy('scianaDol', 0.01), podloga: pierwszy('podloga', 0.004) };
    const opis = `${JSON.stringify(kiedy)} | ${przebieg.map((p) => `${p.t}:${p.rysa.toFixed(4)}/${p.kamien.toFixed(4)}/${p.scianaGora.toFixed(4)}/${p.scianaDol.toFixed(4)}/${p.podloga.toFixed(4)}/${p.plyta ? 'split' : 'whole'}`).join(' ')}`;
    const n = `${o.n} stills`;
    sprawdz(n, 'first the hairline, and it is there within 150 ms', kiedy.rysa <= 150, opis);
    sprawdz(n, 'while only the hairline runs the stone is whole and no light has moved', przed.every((p) => p.kamien < 0.012 && p.scianaGora < 0.003 && p.scianaDol < 0.003 && p.podloga < 0.003 && p.stan === 'rysa'), opis);
    sprawdz(n, 'the stone gives at the break, in one step: whole 20 ms before, open 20 ms after', kiedy.kamien === 840, kiedy.kamien);
    if (o.tel) sprawdz(n, 'the slab of a narrow window was in two halves all the time', przebieg.every((p) => p.plyta), opis);
    // the halves of the slab part with a time constant of 32 ms (plyta.js): begun in the frame of the break, plainly apart 60 ms after it
    else sprawdz(n, 'the slab is whole while the stone is whole and breaks with it', przed.every((p) => !p.plyta) && kiedy.plyta >= kiedy.kamien && kiedy.plyta <= 880, opis);
    sprawdz(n, 'then the light: the wall from the top, never before the stone has given', kiedy.scianaGora >= kiedy.kamien && kiedy.scianaGora < kiedy.scianaDol && Number.isFinite(kiedy.scianaDol), opis);
    sprawdz(n, 'the floor has light only after the wall has it down to the floor', kiedy.podloga > kiedy.scianaDol && Number.isFinite(kiedy.podloga), opis);
    await page.clock.runFor(DLUGOSC - t + 60);
    await page.clock.resume();
    sprawdz(n, 'it ends on the open still with nothing left over', (await koniecZdarzenia(page, 5000)) && (await page.evaluate(() => document.querySelectorAll('.blok1 .kadr-zapas').length === 0 && document.querySelector('.blok1 img[data-still="caly"]').style.opacity === '')));
    await ctx.close();
  }

  /* ---------- the canvas shows the picture of the still: no jump whoever takes over; a lost context goes back to the still ---------- */
  {
    const { ctx, page, dziennik } = await otworz(szer);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await koniecZdarzenia(page);
    await page.waitForFunction(() => document.querySelector('section.blok1').dataset.render === 'canvas', null, { timeout: 12000 }).catch(() => {});
    await sleep(900);
    const render = await page.evaluate(() => document.querySelector('section.blok1').dataset.render);
    if (render !== 'canvas') process.stdout.write('skip canvas against still: this machine did not bring the scene up\n');
    else {
      const zywy = await zrzutBloku(page);
      const d = await rozni(pomoc, obrazBezWebgl, zywy);
      sprawdz('canvas', 'the open stone on the canvas is the open still (mean difference at most 0.03, no moved object)', d.mean <= 0.03 && d.share <= 0.02, `mean ${d.mean.toFixed(4)}, cells over 0.15: ${(d.share * 100).toFixed(2)} %`);
      const stracony = await page.evaluate(() => {
        const gl = document.querySelector('.blok1 canvas')?.getContext('webgl2');
        window.__utrata = gl?.getExtension('WEBGL_lose_context');
        window.__utrata?.loseContext();
        return !!window.__utrata;
      });
      if (!stracony) process.stdout.write('skip lost context: the scene draws in a worker here\n');
      else {
        await sleep(900);
        const po = await page.evaluate(() => document.querySelector('section.blok1').dataset.render);
        const d2 = await rozni(pomoc, obrazBezWebgl, await zrzutBloku(page));
        sprawdz('lost context', 'the page goes back to the still and shows the same open stone', po === 'still' && d2.mean <= 0.005, `render=${po}, mean ${d2.mean.toFixed(4)}`);
        await page.evaluate(() => window.__utrata.restoreContext());
        await sleep(1500);
        const d3 = await rozni(pomoc, obrazBezWebgl, await zrzutBloku(page));
        sprawdz('lost context', 'after the context is back the picture is complete and nothing has failed', d3.mean <= 0.03 && d3.share <= 0.02 && dziennik.bledy.length === 0, `mean ${d3.mean.toFixed(4)} ${dziennik.bledy.join(' | ')}`);
      }
    }
    await ctx.close();
  }

  /* ---------- a scene that arrives after the end (found 25.12.2026 in the first window of a fresh browser: the canvas came
     up over the still 70 ms after the stone had come to rest): in the window the still stays, untouched; the canvas takes
     over when the block is out of the window, and what the visitor finds on the way back is the same picture ---------- */
  {
    const { ctx, page, dziennik } = await otworz(szer);
    await page.route(/\/scena\/scena\.js/, async (r) => {
      await sleep(6500);
      await r.continue().catch(() => {});
    });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await koniecZdarzenia(page);
    await sleep(900); // as in every window: the browser draws the letters once more when the layers of the event are gone
    const a = await zrzutBloku(page);
    await sleep(7000); // the scene has come and is ready by now
    const [b, render] = [await zrzutBloku(page), await page.evaluate(() => document.querySelector('section.blok1').dataset.render)];
    const d = await rozni(pomoc, a, b, 320);
    sprawdz('late scene', 'in the window the still stays and nothing changes', render === 'still' && d.mean < 0.0002 && d.share === 0, `render=${render}, mean ${d.mean.toFixed(5)}, cells ${d.share}`);
    await page.evaluate(() => scrollTo(0, 2 * innerHeight));
    const przejal = await page.waitForFunction(() => document.querySelector('section.blok1').dataset.render === 'canvas', null, { timeout: 12000 }).then(
      () => true,
      () => false,
    );
    if (!przejal) process.stdout.write('skip late scene, the way back: this machine did not bring the scene up\n');
    else {
      await page.evaluate(() => scrollTo(0, 0));
      await sleep(1500);
      const c = await zrzutBloku(page);
      const d2 = await rozni(pomoc, a, c);
      sprawdz('late scene', 'out of the window the canvas takes over, and on the way back the picture is the same (mean at most 0.03, no moved object)', d2.mean <= 0.03 && d2.share <= 0.02 && dziennik.bledy.length === 0, `mean ${d2.mean.toFixed(4)}, cells over 0.15: ${(d2.share * 100).toFixed(2)} % ${dziennik.bledy.join(' | ')}`);
    }
    await ctx.close();
  }

  /* ---------- the words on the picture keep their contrast ---------- */
  for (const o of [szer, OKNA[2], tel, OKNA.find((x) => x.n === '844x390')]) {
    const { ctx, page } = await otworz(o, { reducedMotion: 'reduce' });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await sleep(500);
    const pola = await page.evaluate(() => [...document.querySelectorAll('.blok1 h1 .w'), document.querySelector('.blok1 .zdanie')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }));
    const l = await swiatlo(pomoc, await zrzutBloku(page), pola, o.dpr ?? 1);
    const k = l.map(([ciemne, jasne]) => (jasne + 0.05) / (ciemne + 0.05));
    sprawdz(`${o.n} contrast`, 'headline at least 7:1 and the sentence at least 4.5:1 against the picture behind them', k.slice(0, -1).every((v) => v >= 7) && k.at(-1) >= 4.5, k.map((v) => v.toFixed(1)).join(' '));
    await ctx.close();
  }

  /* ---------- leaving early and coming back ---------- */
  {
    const { ctx, page } = await otworz(szer);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await page.evaluate(() => scrollTo({ top: 2600, behavior: 'instant' }));
    await sleep(900);
    const daleko = await page.evaluate(() => document.documentElement.dataset.pekniecie);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await sleep(700);
    const wrocil = await page.evaluate(() => ({
      stan: document.documentElement.dataset.pekniecie,
      caly: getComputedStyle(document.querySelector('.blok1 .kadr-caly')).display,
      cala: document.querySelector('.blok1 .plyta').hasAttribute('data-plyta-cala'),
    }));
    sprawdz('leaving early', 'whoever scrolls away before the event finds the finished state on return', daleko === 'bylo' && wrocil.stan === 'bylo' && wrocil.caly === 'none' && !wrocil.cala, `${daleko} ${JSON.stringify(wrocil)}`);
    await ctx.close();
  }

  /* ---------- keyboard, anchors, the warning ---------- */
  {
    const { ctx, page } = await otworz(szer);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const kolej = [];
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press('Tab');
      kolej.push(await page.evaluate(() => { const a = document.activeElement; return a.closest('.blok1 .plyta') ? `plyta:${a.getAttribute('href')}` : a.closest('.glowa, header') ? 'glowa' : a.closest('#raport') ? 'raport' : a.className || a.tagName; }));
      if (kolej.at(-1) === 'raport') break;
    }
    const i1 = kolej.indexOf('plyta:raport-przykladowy.html');
    sprawdz('keyboard', 'after the header the two links of the slab come in reading order, then the report', i1 > 0 && kolej[i1 + 1] === 'plyta:sprawdz-projekt.html' && kolej[i1 + 2] === 'raport' && kolej.slice(1, i1).every((k) => k === 'glowa'), kolej.join(' > '));
    const fokus = await page.evaluate(() => { const a = document.querySelector('.blok1 .plyta a'); a.focus(); const s = getComputedStyle(a); return `${s.outlineStyle} ${s.outlineWidth}`; });
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const fokus2 = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return `${document.activeElement.matches(':focus-visible')} ${s.outlineStyle} ${parseFloat(s.outlineWidth)}`; });
    sprawdz('keyboard', 'a link of the slab shows its focus', /^true solid [2-9]/.test(fokus2), `${fokus2} (${fokus})`);
    // the ring has to be seen against what lies beside it: it runs inside the dark slab, not on the cream page
    const ring = await page.evaluate(() => {
      const a = document.activeElement,
        s = getComputedStyle(a),
        r = a.getBoundingClientRect(),
        od = parseFloat(s.outlineOffset),
        gr = parseFloat(s.outlineWidth);
      return { kolor: s.outlineColor, od, gr, pas: { x: r.left - od - gr + 30, y: r.top - od - gr, w: 60, h: gr }, obok: { x: r.left - od + 30, y: r.top - od + 2, w: 60, h: 3 } };
    });
    const [[pasC, pasJ], [obokC, obokJ]] = await swiatlo(pomoc, await zrzutBloku(page), [ring.pas, ring.obok], szer.dpr ?? 1);
    const kontrastRingu = ((pasC + pasJ) / 2 + 0.05) / ((obokC + obokJ) / 2 + 0.05);
    sprawdz('keyboard', 'the focus ring lies inside the slab and stands at least 3:1 against it', ring.od < 0 && Math.max(kontrastRingu, 1 / kontrastRingu) >= 3, `${ring.kolor} offset ${ring.od}px, ${kontrastRingu.toFixed(1)}:1`);
    await page.locator('.glowa a[href="#jak"]').first().click();
    await sleep(900);
    const jak = await page.evaluate(() => [location.hash, Math.round(document.querySelector('#jak').getBoundingClientRect().top), innerHeight]);
    sprawdz('anchors', '„Jak działa” leads to the second sentence', jak[0] === '#jak' && jak[1] >= -2 && jak[1] < jak[2] * 0.4, jak.join(' '));
    await ctx.close();
  }
  for (const o of [szer, tel]) {
    const { ctx, page } = await otworz(o);
    await page.goto(`${base}/#zostaje`, { waitUntil: 'load' });
    await sleep(1500);
    const z = await page.evaluate(() => {
      const u = document.querySelector('.uwaga-wersji');
      const r = u.getBoundingClientRect();
      const s = getComputedStyle(u);
      return {
        stan: document.documentElement.dataset.pekniecie ?? '',
        zostaje: Math.round(document.querySelector('#zostaje').getBoundingClientRect().top),
        okno: innerHeight,
        uwaga: [Math.round(r.top), Math.round(r.height), s.display, s.visibility, s.opacity, s.fontWeight, parseFloat(s.fontSize)],
        kontrast: [s.color, getComputedStyle(u.closest('section')).backgroundColor],
        tekst: u.innerText.replace(/\s+/g, ' '),
      };
    });
    sprawdz(`${o.n} #zostaje`, 'the old anchor lands in „Kto co robi”, and no event plays above', z.stan === '' && z.zostaje > -z.okno && z.zostaje < z.okno, `${z.zostaje}`);
    sprawdz(`${o.n} warning`, 'the warning about 0.9.0 is laid out, visible, bold and at least 16 px', z.uwaga[1] > 20 && z.uwaga[2] !== 'none' && z.uwaga[3] === 'visible' && z.uwaga[4] === '1' && +z.uwaga[5] >= 600 && z.uwaga[6] >= 16 && UWAGA.test(z.tekst), z.uwaga.join(' '));
    await page.locator('.uwaga-wersji').scrollIntoViewIfNeeded();
    const naWierzchu = await page.evaluate(() => { const u = document.querySelector('.uwaga-wersji'); const r = u.getBoundingClientRect(); const e = document.elementFromPoint(r.left + 12, r.top + r.height / 2); return !!e && (e === u || u.contains(e) || e.contains(u)); });
    sprawdz(`${o.n} warning`, 'nothing lies over the warning', naWierzchu);
    await ctx.close();
  }

  /* ---------- phones: the light keeps clear of the question mark. Measured in the picture, on both ways of drawing:
     ink = the dark pixels of the glyph, light = what the event made brighter by more than half the step between the
     shadow and the line of light. The numbers of the layout are not asked: they once agreed while the picture did not. ---------- */
  for (const o of [
    { n: '390x844', w: 390, h: 844 },
    { n: '360x640', w: 360, h: 640 },
    { n: '412x915', w: 412, h: 915 },
    { n: '430x932', w: 430, h: 932 },
  ]) {
    const mierz = {};
    for (const tryb of ['canvas', 'stills']) {
      const { ctx, page } = await otworz({ ...o, dpr: 2, tel: true }, {}, tryb === 'stills' ? BEZ_WEBGL : null);
      await page.goto(`${base}/`, { waitUntil: 'load' });
      await sleep(300);
      const stan = await page.evaluate(() => document.documentElement.dataset.pekniecie);
      const przed = await page.screenshot();
      await koniecZdarzenia(page);
      if (tryb === 'canvas') await page.waitForFunction(() => document.querySelector('.blok1').dataset.render === 'canvas', null, { timeout: 15000 }).catch(() => {});
      await sleep(1200);
      const po = await page.screenshot();
      const [pole, render] = await page.evaluate(() => {
        const t = [...document.querySelectorAll('.blok1 h1 .w')].at(-1).firstChild;
        const r = document.createRange();
        r.setStart(t, t.length - 1);
        r.setEnd(t, t.length);
        const q = r.getBoundingClientRect();
        return [{ x: q.left, y: q.top, w: q.width, h: q.height }, document.querySelector('.blok1').dataset.render, r.toString()];
      });
      const m = await odstep(pomoc, przed, po, pole, 2);
      mierz[tryb] = m.odstep;
      sprawdz(`${o.n} ${tryb}`, 'the picture before the event is the whole stone, drawn as this path draws', stan === 'czeka' && render === (tryb === 'canvas' ? 'canvas' : 'still'), `${stan}, ${render}`);
      sprawdz(`${o.n} ${tryb}`, 'the question mark and the light are both found in the picture', m.tusz > 300 && m.swiatlo > 300, `${m.tusz} px of ink, ${m.swiatlo} px of light`);
      sprawdz(`${o.n} ${tryb}`, 'at least 10 CSS px of clear air between the question mark and the light', m.odstep >= 10, `${m.odstep.toFixed(1)} px`);
      await ctx.close();
    }
    sprawdz(o.n, 'canvas and stills leave the same air beside the question mark', Math.abs(mierz.canvas - mierz.stills) <= 1.5, `${mierz.canvas.toFixed(1)} and ${mierz.stills.toFixed(1)} px`);
  }

  /* ---------- print: in the wide window, and at the width of a sheet of A4, where the layout of a narrow window applies
     (there the words stand by absolute places and the block once had no height on paper) ---------- */
  for (const o of [szer, { n: 'A4 794x1123', w: 794, h: 1123 }]) {
    const { ctx, page } = await otworz(o);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await koniecZdarzenia(page);
    await page.emulateMedia({ media: 'print' });
    const d = await page.evaluate(() => {
      // on paper: laid out, visible, and not cut away by a parent that clips (the block once had no height and hid its words)
      const w = (s) => {
        const e = typeof s === 'string' ? document.querySelector(s) : s;
        const r = e.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0) || getComputedStyle(e).visibility !== 'visible') return false;
        const [sx, sy] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; // its middle: the box of a line is taller than its letters
        for (let p = e.parentElement; p; p = p.parentElement) {
          const s = getComputedStyle(p),
            q = p.getBoundingClientRect();
          if (s.overflowX !== 'visible' && (sx < q.left || sx > q.right)) return false;
          if (s.overflowY !== 'visible' && (sy < q.top || sy > q.bottom)) return false;
        }
        return true;
      };
      return { h1: [...document.querySelectorAll('.blok1 h1 .w')].every(w), zdanie: w('.blok1 .zdanie'), a: w('.blok1 .plyta a'), uwaga: w('.uwaga-wersji'), drugie: w('.blok2 h2'), kadr: w('.blok1 [data-scena-kadr]'), plotno: [...document.querySelectorAll('.blok1 canvas')].every((c) => getComputedStyle(c).display === 'none' || c.getBoundingClientRect().height === 0) };
    });
    // paper has no links to follow and no stage: the words stay
    sprawdz(`${o.n} print`, 'headline, sentence, second sentence and the warning are printed; the slab, the stage and the canvas are not', d.h1 && d.zdanie && !d.a && d.uwaga && d.drugie && d.plotno && !d.kadr, JSON.stringify(d));
    await ctx.close();
  }

  /* ---------- axe-core on the two sections, when the tools folder has it ---------- */
  try {
    const req = createRequire(join(resolve(process.env.STONEKEEP_PLAYWRIGHT), 'x.cjs'));
    const axe = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');
    for (const o of [szer, tel]) {
      const { ctx, page } = await otworz(o);
      await page.goto(`${base}/`, { waitUntil: 'load' });
      await koniecZdarzenia(page);
      await page.addScriptTag({ content: axe });
      const v = await page.evaluate(async () => {
        const r = await window.axe.run({ include: [['.blok1'], ['.blok2'], ['.uwaga-wersji']] });
        return r.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      });
      sprawdz(`${o.n} axe`, 'no violation in the first block, the second sentence and the warning', v.length === 0, v.join(' | '));
      await ctx.close();
    }
  } catch (e) {
    process.stdout.write(`skip axe: ${e.message.split('\n')[0]}\n`);
  }
} finally {
  await pomoc.close();
  await browser.close();
  server?.close();
}
const zle = wyniki.filter((w) => !w.ok);
if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify(wyniki, null, 2));
process.stdout.write(`\n${wyniki.length - zle.length} of ${wyniki.length} checks passed\n`);
process.exit(zle.length ? 1 : 0);
