/* global document, innerWidth, getComputedStyle */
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
  'usuwanie-danych-postgresql.html',
  'test-odtworzenia-kopii.html',
  'ankieta-klienta-usuwanie-danych.html',
  'kopie-zapasowe-usuwanie-danych.html',
  'protokol-usuniecia-danych.html',
  '404.html',
];
const SZEROKOSCI = [360, 390, 768, 1440, 1920];

for (const strona of STRONY) {
  test(strona, { timeout: 120000 }, async () => {
    for (const w of SZEROKOSCI) {
      const { context, page, log } = await openContext(browser, base, { w, h: w < 768 ? 844 : 900, mobile: w < 768, instrument: false, reducedMotion: 'reduce' });
      await page.goto(`${base}/${strona}`, { waitUntil: 'networkidle' });
      const stan = await page.evaluate(() => {
        const zle = [];
        for (const e of document.querySelectorAll('a, button, summary, input:not([type=hidden]), select')) {
          const r = e.getBoundingClientRect();
          if (!r.width || e.closest('.hp, .skip, .sr, p, li:not(.gora li, .dol li), td, dd, th, label') || getComputedStyle(e).position === 'absolute') continue;
          if (r.height < 40) zle.push(`${e.tagName} ${e.textContent.trim().slice(0, 30)} ${Math.round(r.height)}`);
        }
        return { bok: document.documentElement.scrollWidth - innerWidth, zle, ruch: document.getAnimations().filter((a) => a.playState === 'running').length, h1: document.querySelectorAll('h1').length };
      });
      assert.ok(stan.bok <= 0, `${w}: ${stan.bok} px wider than the window`);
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
