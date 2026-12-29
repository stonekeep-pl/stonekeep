/* global document, getComputedStyle */
// STONEKEEP_PLAYWRIGHT=%LOCALAPPDATA%/Stonekeep/tools/visual node --test test/podstrony.mjs      (first: node build.mjs)
// Every built page in Edge at five widths: axe, nothing wider than the window, targets for a finger, no error, no request outside,
// the same without scripts, the skip link by keyboard, nothing that moves with reduced motion, forms on one printed page each.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { launchEdge, loadPlaywright, openContext, serve } from './lab.mjs';

const chromium = loadPlaywright();
if (!chromium) throw new Error('STONEKEEP_PLAYWRIGHT does not point at a folder with playwright-core');
const DIST = process.env.STONEKEEP_DIST ?? join(dirname(fileURLToPath(import.meta.url)), '../dist');
const axe = readFileSync(createRequire(join(resolve(process.env.STONEKEEP_PLAYWRIGHT), 'x.cjs')).resolve('axe-core/axe.min.js'), 'utf8');
const server = serve(DIST);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchEdge(chromium);
after(async () => {
  await browser.close();
  server.close();
});

const STRONY = process.env.STONEKEEP_STRONY?.split(',') ?? [
  'index.html',
  'sprawdz-projekt.html',
  'start.html',
  'podglad.html',
  'raport-przykladowy.html',
  'raport-dla-klienta.html',
  'zalacznik-techniczny.html',
  'przyklad/index.html',
  'polityka-prywatnosci.html',
  'opinia.html',
  'jak-podlaczyc.html',
  'proba-krok-po-kroku.html',
  'usuwanie-danych-postgresql.html',
  'test-odtworzenia-kopii.html',
  'ankieta-klienta-usuwanie-danych.html',
  'kopie-zapasowe-usuwanie-danych.html',
  'protokol-usuniecia-danych.html',
  '404.html',
];
const SZEROKOSCI = [360, 390, 768, 1100, 1440, 1900];

for (const strona of STRONY) {
  test(strona, { timeout: 120000 }, async () => {
    for (const w of SZEROKOSCI) {
      const { context, page, log } = await openContext(browser, base, { w, h: w < 768 ? 844 : 900, mobile: w < 768, instrument: false, reducedMotion: 'reduce' });
      await page.goto(`${base}/${strona}`, { waitUntil: 'networkidle' });
      const stan = await page.evaluate((szer) => {
        const zle = [];
        for (const e of document.querySelectorAll('a, button, summary, input:not([type=hidden]), select')) {
          const r = e.getBoundingClientRect();
          if (!r.width || e.closest('.hp, .skip, .sr, p, li:not(.gora li, .dol li), td, dd, th, label') || getComputedStyle(e).position === 'absolute') continue;
          if (r.height < 40) zle.push(`${e.tagName} ${e.textContent.trim().slice(0, 30)} ${Math.round(r.height)}`);
        }
        // the width asked for: an emulated phone widens its own window until everything fits, and innerWidth would say that all is well
        const bok = document.documentElement.scrollWidth - szer;
        return { bok, zle, ruch: document.getAnimations().filter((a) => a.playState === 'running').length, h1: document.querySelectorAll('h1').length };
      }, w);
      assert.ok(stan.bok <= 0, `${w}: ${stan.bok} px wider than the window`);
      // each folded part by itself: opened, it stays inside the page too, and its parts stand one under another
      const otwarte = await page.evaluate((szer) => {
        const zle = [];
        for (const d of document.querySelectorAll('main details')) {
          const bylo = d.open;
          d.open = true;
          const x = document.documentElement.scrollWidth - szer;
          if (x > 0) zle.push(`${d.id || d.textContent.trim().slice(0, 30)}: ${x} px`);
          d.open = bylo;
        }
        return zle;
      }, w);
      assert.deepEqual(otwarte, [], `${w}: opened parts wider than the window`);
      assert.equal(stan.ruch, 0, `${w}: something moves`);
      assert.equal(stan.h1, 1, `${w}: h1`);
      if (w < 768) assert.deepEqual(stan.zle, [], `${w}: too small for a finger`);
      assert.deepEqual(log.external, [], `${w}: a request outside`);
      assert.deepEqual([...log.consoleErrors, ...log.failed], [], `${w}: errors`);
      if (w === 390 || w === 1440) {
        // the policy of podglad.html lets no other script in; evaluate goes past it
        await page.evaluate(axe);
        const wynik = await page.evaluate(async () => {
          // the frame holds an original document with a checksum: it is the program's, not of this page
          const r = await window.axe.run({ exclude: [['iframe']] }, { iframes: false });
          return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
        });
        assert.deepEqual(wynik, [], `${w}: axe`);
      }
      if (w === 1440) {
        await page.keyboard.press('Tab');
        const skok = await page.evaluate(() => {
          const a = document.activeElement;
          const r = a.getBoundingClientRect();
          return [a.className, r.top >= 0, document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a];
        });
        assert.deepEqual(skok, ['skip', true, true], 'the skip link is first and lies on top');
      }
      await context.close();
    }
    // without scripts the text, the header and the footer are all there
    const { context, page } = await openContext(browser, base, { w: 390, h: 844, mobile: true, js: false });
    await page.goto(`${base}/${strona}`, { waitUntil: 'load' });
    assert.ok((await page.locator('main').innerText()).length > 60);
    assert.ok(await page.locator('.gora').isVisible());
    assert.ok(await page.locator('.dol').isVisible());
    await context.close();
  });
}

for (const wzor of ['test-odtworzenia-kopii.html', 'protokol-usuniecia-danych.html']) test(`${wzor}: its forms print on one page each, the filled one with its mark`, { timeout: 60000 }, async () => {
  const { context, page } = await openContext(browser, base, { w: 1440, h: 900, instrument: false });
  await page.goto(`${base}/${wzor}`, { waitUntil: 'load' });
  // A4 less the margins of the page: 297 - 2 x 14 mm; the width is the one of the sheet
  await page.setViewportSize({ width: Math.round((180 / 25.4) * 96), height: 1000 });
  await page.emulateMedia({ media: 'print' });
  const wzory = await page.locator('.wzor').evaluateAll((a) => a.map((e) => [e.getBoundingClientRect().height, getComputedStyle(e).breakBefore, getComputedStyle(e).breakAfter, e.innerText.includes('PRZYKŁAD, dane wymyślone')]));
  assert.equal(wzory.length, 2);
  for (const [h, przed, po] of wzory) {
    assert.ok(h <= (269 / 25.4) * 96, `${Math.round(h)} px is more than one page`);
    assert.deepEqual([przed, po], ['page', 'page']);
  }
  assert.deepEqual(wzory.map((x) => x[3]), [false, true]);
  await context.close();
});

test('jak-podlaczyc.html: a press copies exactly the command that stands there', { timeout: 60000 }, async () => {
  if (process.env.STONEKEEP_STRONY && !STRONY.includes('jak-podlaczyc.html')) return;
  const { context, page } = await openContext(browser, base, { w: 390, h: 844, mobile: true, instrument: false });
  await page.goto(`${base}/jak-podlaczyc.html`, { waitUntil: 'load' });
  const przyciski = page.locator('[data-kopiuj]');
  assert.equal(await przyciski.count(), 7);
  for (let i = 0; i < 7; i += 1) {
    const b = przyciski.nth(i);
    await b.click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-kopiuj]')[n].textContent === 'Skopiowano', i);
    const [jest, ma] = await page.evaluate(async (n) => [await navigator.clipboard.readText(), document.querySelector(document.querySelectorAll('[data-kopiuj]')[n].dataset.kopiuj).textContent.trim()], i);
    assert.equal(jest.replace(/\r\n/g, '\n'), ma);
  }
  await context.close();
});

test('demo.html: the old address leads straight to the one form, with scripts and without', { timeout: 60000 }, async () => {
  for (const js of [true, false]) {
    const { context, page, log } = await openContext(browser, base, { w: 390, h: 844, mobile: true, js, instrument: false });
    await page.goto(`${base}/demo.html`, { waitUntil: 'commit' });
    await page.waitForURL(`${base}/#demo`, { timeout: 8000 });
    await page.waitForLoadState('load');
    assert.ok(await page.locator('#demoForm').isVisible());
    if (js) {
      // the way back leads past the old address, not into it again
      assert.equal(await page.evaluate(() => history.length), 2);
      assert.deepEqual(log.consoleErrors, []);
    }
    assert.deepEqual(log.external, []);
    await context.close();
  }
});

test('the abilities on the page for programmers: an address inside the closed part opens it, the old address on the home page leads there, a press works without scripts', { timeout: 60000 }, async () => {
  const { context, page } = await openContext(browser, base, { w: 1440, h: 900, instrument: false });
  const otwarte = () => page.waitForFunction(() => { const [m, u] = ['mozliwosci', 'uslugi'].map((x) => document.getElementById(x)); const y = u?.getBoundingClientRect().top; return m?.open && y > -5 && y < innerHeight; });
  await page.goto(`${base}/proba-krok-po-kroku.html#uslugi`, { waitUntil: 'load' });
  await otwarte();
  await page.goto(`${base}/?stary#uslugi`, { waitUntil: 'load' });
  await page.waitForURL(`${base}/proba-krok-po-kroku.html#uslugi`);
  await otwarte();
  await context.close();
  const bez = await openContext(browser, base, { w: 390, h: 844, mobile: true, js: false });
  await bez.page.goto(`${base}/proba-krok-po-kroku.html`, { waitUntil: 'load' });
  assert.ok(await bez.page.locator('.bazy').isVisible(), 'the databases need no press');
  await bez.page.locator('#mozliwosci > summary').click();
  assert.ok(await bez.page.locator('#uslugi > summary').isVisible());
  await bez.context.close();
});

test('index.html: the old addresses of the proofs lead to the page where they stand now; without a script to the way there', { timeout: 60000 }, async () => {
  const { context, page } = await openContext(browser, base, { w: 1440, h: 900, instrument: false });
  for (const a of ['protokol', 'kopia', 'porownanie', 'polecenia', 'dowod-a']) {
    await page.goto(`${base}/?${a}#${a}`, { waitUntil: 'load' });
    await page.waitForURL(`${base}/proba-krok-po-kroku.html#${a}`);
    await page.waitForFunction((x) => { const y = document.getElementById(x)?.getBoundingClientRect().top; return y > -5 && y < innerHeight; }, a);
  }
  // the parts of the home page itself stay where they are
  await page.goto(`${base}/?cena#cena`, { waitUntil: 'load' });
  await page.waitForTimeout(300);
  assert.equal(page.url(), `${base}/?cena#cena`);
  await context.close();
  const bez = await openContext(browser, base, { w: 390, h: 844, mobile: true, js: false });
  for (const a of ['protokol', 'kopia', 'porownanie', 'polecenia']) {
    await bez.page.goto(`${base}/?${a}#${a}`, { waitUntil: 'load' });
    const r = await bez.page.locator('[data-cta="tech-proba"]').boundingBox();
    assert.ok(r.y > 0 && r.y < 844, `${a}: the way on stands on the screen`);
  }
  await bez.context.close();
});

test('index.html: the first screen shows the fine and the way out together, the amount on one line; without the fine the buttons too', { timeout: 60000 }, async () => {
  for (const [w, h] of [[360, 780], [390, 844], [768, 1024], [1280, 720], [1440, 900], [1900, 1000]]) {
    const { context, page } = await openContext(browser, base, { w, h, mobile: w < 768, instrument: false });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    const dol = async (s) => { const r = await page.locator(s).boundingBox(); return r.y + r.height; };
    if (await page.locator('.kara').count()) {
      const kwota = await page.locator('.kara .ile b').evaluate((x) => { const r = document.createRange(); r.selectNodeContents(x); const q = r.getBoundingClientRect(); return [q.right, q.height, parseFloat(getComputedStyle(x).fontSize)]; });
      assert.ok(kwota[0] <= w, `${w}: the amount ends at ${Math.round(kwota[0])}`);
      assert.ok(kwota[1] < 1.6 * kwota[2], `${w}: the amount stands on one line`);
      // on a phone the two numbers with their limits fill the first screen and the heading of the way out begins on it; on a computer it stands there whole
      const poczatek = (await page.locator('.wejscie h1').boundingBox()).y;
      assert.ok((w < 768 ? poczatek + 20 : await dol('.wejscie h1')) < h, `${w}: the heading stands at ${Math.round(poczatek)} of ${h}`);
      // the sentence that the trial does not protect belongs to the same glance on a computer
      if (w === 1440) assert.ok((await dol('.nie-chroni')) <= h, `${w}: the sentence ends at ${Math.round(await dol('.nie-chroni'))} of ${h}`);
    } else assert.ok((await dol('.wejscie .przyciski')) < h * 0.88, `${w}: the buttons end at ${Math.round(await dol('.wejscie .przyciski'))} of ${h}`);
    await context.close();
  }
});

test('index.html, proba-krok-po-kroku.html: with the text of a phone enlarged to 150 and 200 % nothing scrolls sideways', { timeout: 60000 }, async () => {
  // found on 28.12.2026 by a measurement of 64 windows: the table of the databases kept 275 px
  for (const strona of ['', 'proba-krok-po-kroku.html'])
    for (const w of [195, 215, 240, 260, 287, 320]) {
      const { context, page } = await openContext(browser, base, { w, h: 480, instrument: false });
      await page.goto(`${base}/${strona}`, { waitUntil: 'load' });
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= w, `${strona} ${w}`);
      await context.close();
    }
});

test('index.html: failure and success of the form are marked by a bar beside the words, not by colour alone', { timeout: 60000 }, async () => {
  for (const [status, sel, kolor] of [[500, '#formMsg', 'rgb(163, 18, 58)'], [200, '#formDone', 'rgb(61, 100, 20)']]) {
    const stub = { status, calls: [] };
    const { context, page, log } = await openContext(browser, base, { w: 1440, h: 900, instrument: false, stub });
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await page.fill('#f-name', 'Jan Testowy');
    await page.fill('#f-email', 'test@example.com');
    await page.click('#demoSubmit');
    await page.waitForFunction((s) => { const e = document.querySelector(s); return !e.hidden && e.textContent.trim() && getComputedStyle(e).borderLeftWidth === '4px'; }, sel);
    assert.equal(await page.locator(sel).evaluate((e) => getComputedStyle(e).borderLeftColor), kolor);
    assert.equal(stub.calls.filter((c) => c.method === 'POST').length, 1);
    assert.deepEqual(log.external, [], 'nothing left this computer');
    await context.close();
  }
});

test('jak-podlaczyc.html: on a phone no output of the program is cut', { timeout: 30000 }, async () => {
  const { context, page } = await openContext(browser, base, { w: 390, h: 844, mobile: true, instrument: false });
  await page.goto(`${base}/jak-podlaczyc.html`, { waitUntil: 'load' });
  assert.deepEqual(await page.locator('pre').evaluateAll((a) => a.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent.slice(0, 40))), []);
  await context.close();
});
