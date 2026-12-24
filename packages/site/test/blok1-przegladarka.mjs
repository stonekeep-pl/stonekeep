// The first block in a real browser: what static.test.mjs and blok1.test.mjs cannot see.
//   STONEKEEP_PLAYWRIGHT=<folder with node_modules/playwright-core> node packages/site/test/blok1-przegladarka.mjs (--dist <built folder> | --url <http://host:port>) [--json file]
// One screen in the ordinary flow, the states of the one event in their order, both stills, the page without script,
// with reduced motion and without WebGL, keyboard order, anchors, the warning about 0.9.0, layout shift, foreign
// hosts, console errors, print, and axe-core on the block when the tools folder has it. Nothing is installed or sent.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { launchEdge, loadPlaywright, serve, usage } from './lab.mjs';
import { STANY } from './selektory.mjs';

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
  { n: '768x1024', w: 768, h: 1024 },
  { n: '390x844@3', w: 390, h: 844, dpr: 3, tel: true },
  { n: '360x640@2', w: 360, h: 640, dpr: 2, tel: true },
  { n: '844x390', w: 844, h: 390, tel: true },
  { n: '375x465', w: 375, h: 465, tel: true, bezObrazu: true }, // the words without the picture: nothing plays
];
const ZDANIE = 'Stonekeep czyta kod sklepu i pokazuje pola, których brakuje w mapie, czyli w spisie danych osobowych.';
const UWAGA = /Usuwania i eksportu z wersji 0\.9\.0 nie uruchamiaj na danych, które są Ci potrzebne/;

const browser = await launchEdge(chromium);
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
    window.__cls = 0;
    const zapisz = () => {
      const html = document.documentElement;
      if (!html) return;
      const s = html.dataset.pekniecie ?? '';
      if (window.__stany.at(-1)?.[0] !== s) window.__stany.push([s, Math.round(performance.now()), !!document.querySelector('.blok1 .plyta[data-plyta-cala]')]);
    };
    // the document has no root element yet when this runs
    new MutationObserver(zapisz).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-pekniecie'] });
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
        min: parseFloat(getComputedStyle(document.querySelector('section.blok1')).minHeight) || 0,
      };
    });
    sprawdz(o.n, 'the block begins at the top of the page', Math.abs(m.gora) < 1, m.gora);
    sprawdz(o.n, 'the block is one window high (or its smallest height in a very low window)', Math.abs(m.wys - Math.max(m.okno, m.min)) <= 1 || (o.h < 500 && m.wys <= m.okno + 1), `${m.wys} of ${m.okno}`);
    sprawdz(o.n, 'the second sentence follows directly', Math.abs(m.nastepna) < 1, m.nastepna);
    sprawdz(o.n, 'nothing is wider than the window', m.szer <= 0, m.szer);
    if (o.bezObrazu) sprawdz(o.n, 'no picture, so nothing waits: no state, the slab in two halves', m.stan === undefined && !m.cala, `${m.stan} ${m.cala}`);
    else sprawdz(o.n, 'the stone waits whole, the slab with it', m.stan === 'czeka' && m.cala, `${m.stan} ${m.cala}`);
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
    await page.evaluate(() => scrollTo({ top: 240, behavior: 'instant' }));
    const poPrzewinieciu = await page.evaluate(() => {
      const kadr = document.querySelector('.blok1 [data-scena-kadr]');
      // a very low narrow window shows the words without the picture
      return [scrollY, document.querySelector('section.blok1').getBoundingClientRect().top, getComputedStyle(kadr).display === 'none' ? -240 : kadr.getBoundingClientRect().top, getComputedStyle(kadr).position, getComputedStyle(document.querySelector('section.blok1')).position];
    });
    sprawdz(o.n, 'the page scrolls at once and the block moves with it (nothing pinned)', poPrzewinieciu[0] === 240 && Math.abs(poPrzewinieciu[1] + 240) < 1 && Math.abs(poPrzewinieciu[2] + 240) < 1 && !/sticky|fixed/.test(`${poPrzewinieciu[3]} ${poPrzewinieciu[4]}`), poPrzewinieciu.join(' '));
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
    }));
    const kolejnosc = k.stany.map((s) => s[0]).filter(Boolean);
    const wzor = o.bezObrazu ? [] : kolejnosc.includes('bez-sceny') ? ['czeka', 'bez-sceny', 'bylo'] : ['czeka', 'rysa', 'peka', 'bylo'];
    sprawdz(o.n, 'the event runs once, in its order, and ends', doszlo && kolejnosc.join() === wzor.join(), kolejnosc.join(' > '));
    sprawdz(o.n, 'every state is an agreed one', kolejnosc.every((s) => STANY.includes(s)));
    const peka = k.stany.find((s) => s[0] === 'peka' || s[0] === 'bez-sceny');
    // (whole while it waits: checked above; the first entry is written before the body exists)
    if (!o.bezObrazu) sprawdz(o.n, 'the slab is whole while the hairline runs and split from the moment the stone gives', k.stany.filter((s) => s[0] === 'rysa').every((s) => s[2]) && peka && !peka[2] && !k.cala, k.stany.map((s) => s.join(':')).join(' '));
    const start = k.stany.find((s) => s[0] === 'rysa' || s[0] === 'bez-sceny')?.[1] ?? 0;
    if (!o.bezObrazu) sprawdz(o.n, 'the event starts within 6 s of the navigation', start > 0 && start < 6000, `${start} ms`);
    sprawdz(o.n, 'afterwards the whole stone is gone and the picture is the open one', !k.calyWidac && k.plocien <= 1 && k.ukryte, `render=${k.render}`);
    sprawdz(o.n, 'layout shift over the whole event below 0.01', k.cls < 0.01, k.cls.toFixed(4));
    sprawdz(o.n, 'no request leaves the site', dziennik.obce.length === 0, dziennik.obce.join(' '));
    sprawdz(o.n, 'no console error, no failed request', dziennik.bledy.length === 0, dziennik.bledy.join(' | '));
    await ctx.close();
  }

  const szer = OKNA[0];
  const tel = OKNA[4];

  /* ---------- without script ---------- */
  for (const o of [szer, tel]) {
    const { ctx, page, dziennik } = await otworz(o, { javaScriptEnabled: false });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const kadr = page.locator('.blok1 img[data-still="otwarty"]');
    sprawdz(`${o.n} no script`, 'the open stone is the picture', (await kadr.isVisible()) && !(await page.locator('.blok1 .kadr-caly').isVisible()));
    sprawdz(`${o.n} no script`, 'both links are visible and lead to their pages', (await page.locator('.blok1 .plyta a').evaluateAll((a) => a.map((e) => e.getAttribute('href')).join())) === 'raport-przykladowy.html,sprawdz-projekt.html' && (await page.locator('.blok1 .plyta a').first().isVisible()));
    sprawdz(`${o.n} no script`, 'the warning about 0.9.0 is visible text', (await page.locator('.uwaga-wersji').isVisible()) && UWAGA.test((await page.locator('.uwaga-wersji').innerText()).replace(/\s+/g, ' ')));
    sprawdz(`${o.n} no script`, 'no failed request', dziennik.bledy.length === 0, dziennik.bledy.join(' | '));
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
    sprawdz(`${o.n} reduced motion`, 'the whole stone is not fetched, nor the scene', !dziennik.prosby.some((p) => /kadry\/caly-|\/scena\/(scena|glsl|robotnik|kamien-|skora-)/.test(p)), dziennik.prosby.filter((p) => /caly-|scena/.test(p)).join());
    sprawdz(`${o.n} reduced motion`, 'no layout shift, no error', r.cls < 0.01 && dziennik.bledy.length === 0, `${r.cls} ${dziennik.bledy.join(' | ')}`);
    await ctx.close();
  }

  /* ---------- without WebGL: the same event between the two stills ---------- */
  {
    const { ctx, page, dziennik } = await otworz(szer, {}, (p) =>
      p.addInitScript(() => {
        const g = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (t, ...a) {
          return /webgl/.test(t) ? null : g.call(this, t, ...a);
        };
        if (window.OffscreenCanvas) OffscreenCanvas.prototype.getContext = () => null;
      }),
    );
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const doszlo = await koniecZdarzenia(page);
    const st = await page.evaluate(() => window.__stany);
    const bez = st.find((s) => s[0] === 'bez-sceny');
    sprawdz('no WebGL', 'the cut runs over the still and ends on the open stone', doszlo && st.map((s) => s[0]).filter(Boolean).join() === 'czeka,bez-sceny,bylo', st.map((s) => s.join(':')).join(' '));
    sprawdz('no WebGL', 'it starts no later than the stillness of the whole stone allows', bez && bez[1] < 4500, bez?.[1]);
    sprawdz('no WebGL', 'no error', dziennik.bledy.length === 0, dziennik.bledy.join(' | '));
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

  /* ---------- print ---------- */
  {
    const { ctx, page } = await otworz(szer);
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await koniecZdarzenia(page);
    await page.emulateMedia({ media: 'print' });
    const d = await page.evaluate(() => {
      const w = (s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility === 'visible'; };
      return { h1: w('.blok1 h1'), zdanie: w('.blok1 .zdanie'), a: w('.blok1 .plyta a'), uwaga: w('.uwaga-wersji'), drugie: w('.blok2 h2'), kadr: w('.blok1 [data-scena-kadr]'), plotno: [...document.querySelectorAll('.blok1 canvas')].every((c) => getComputedStyle(c).display === 'none' || c.getBoundingClientRect().height === 0) };
    });
    // paper has no links to follow and no stage: the words stay
    sprawdz('print', 'headline, sentence, second sentence and the warning are printed; the slab, the stage and the canvas are not', d.h1 && d.zdanie && !d.a && d.uwaga && d.drugie && d.plotno && !d.kadr, JSON.stringify(d));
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
  await browser.close();
  server?.close();
}
const zle = wyniki.filter((w) => !w.ok);
if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify(wyniki, null, 2));
process.stdout.write(`\n${wyniki.length - zle.length} of ${wyniki.length} checks passed\n`);
process.exit(zle.length ? 1 : 0);
