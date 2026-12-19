// node --test test/formularz-nisza.mjs   (STONEKEEP_PLAYWRIGHT = folder z node_modules/playwright-core, Edge zainstalowany; najpierw node build.mjs --draft)
// Formularz od 1024 px stoi w zagłębieniu po kamieniu i zagłębienie rośnie razem z nim. Zastępuje formularz-komory.mjs (pola w komorach obrazu).
// Sprawdza w pięciu oknach i czterech stanach (pusty, błąd, otwarty zakres, pismo 200 %): każde pole leży na gładkiej ścianie (środkowy pas obrazu,
// na prawo od skosu); ma co najmniej 48 px wysokości i mieści długie nazwisko i adres; nazwa stoi nad ramką fokusu; nic na nic nie zachodzi.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { czytajPlik } from './serwer.mjs';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.STONEKEEP_PLAYWRIGHT ?? join(SITE, '..', '..', 'pw');
const { chromium } = createRequire(import.meta.url)(join(resolve(PW), 'node_modules', 'playwright-core'));
const DIST = join(SITE, 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  let u = q.url.split('?')[0]; if (u.endsWith('/')) u += 'index.html';
  const b = czytajPlik(DIST, u); if (!b) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(u)] ?? 'application/octet-stream' }); r.end(b);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ channel: 'msedge' });
test.after(async () => { await browser.close(); srv.close(); });

function zmierz() {
  const zle = [], R = (e) => e.getBoundingClientRect(), $$ = (s) => [...document.querySelectorAll(s)].filter((e) => R(e).width && getComputedStyle(e).visibility !== 'hidden');
  const sciana = R(document.querySelectorAll('.nisza img')[1]);
  // skos z lewej: w obrazie 1920 px od x 105 na górze pasa do x 401 na dole; prawa krawędź od x 1822 do x 1795
  const lewo = (y) => sciana.left + ((105 + (296 * (y - sciana.top)) / sciana.height) / 1920) * sciana.width, prawo = sciana.left + (1795 / 1920) * sciana.width;
  const pola = $$('#demoForm input:not([type=radio],[type=checkbox],#f-hp), #demoForm textarea, #demoForm .seg, #demoForm .chips span, #f-consent, #demoSubmit');
  for (const e of pola) {
    const r = R(e), n = e.id || e.textContent.trim().slice(0, 20);
    if (r.top < sciana.top - 1 || r.bottom > sciana.bottom + 1) zle.push(`${n}: poza ścianą w pionie (${Math.round(r.top - sciana.top)}, ${Math.round(sciana.bottom - r.bottom)})`);
    if (r.left < lewo(r.bottom) || r.right > prawo) zle.push(`${n}: wychodzi na skos (${Math.round(r.left - lewo(r.bottom))}, ${Math.round(prawo - r.right)})`);
    if (e.id !== 'f-consent' && r.height < 48) zle.push(`${n}: ${Math.round(r.height)} px wysokości`);
    if (/^f-(name|email|company)$/.test(e.id) && e.scrollWidth > e.clientWidth) zle.push(`${n}: ucina wpis (${e.scrollWidth} w ${e.clientWidth} px)`);
  }
  for (const id of ['f-name', 'f-email', 'f-company', 'f-msg']) { // ramka fokusu: 3 px grubości, 3 px odstępu
    const l = $$(`label[for="${id}"]`)[0], k = document.getElementById(id); if (!l || !R(k).height) continue;
    const t = document.createRange(); t.selectNodeContents(l); const b = t.getBoundingClientRect().bottom;
    if (R(k).top - b < 6) zle.push(`${id}: nazwa ${Math.round(R(k).top - b)} px nad polem, ramka fokusu ją przetnie`);
  }
  const bloki = $$('#demoForm label[for]:not(.consent), #demoForm legend, #demoForm input:not([type=radio],[type=checkbox],#f-hp), #demoForm textarea, #demoForm .seg, #demoForm .chips label, #demoForm summary, #demoForm .hint, #demoForm .err, #demoForm .consent, #demoSubmit, #demo .wst, #demo .next li, #demo .demo-alt');
  bloki.forEach((a, i) => bloki.slice(i + 1).forEach((b) => {
    const p = R(a), q = R(b); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) zle.push(`${a.textContent.trim().slice(0, 20) || a.id} zachodzi na ${b.textContent.trim().slice(0, 20) || b.id}`);
  }));
  if (document.documentElement.scrollWidth > innerWidth) zle.push('przewija się w bok');
  return { zle, n: pola.length };
}

for (const [w, h] of [[1024, 768], [1280, 720], [1440, 900], [1900, 950], [2560, 1300]]) {
  test(`formularz ${w}x${h}: pola na ścianie zagłębienia, nic się nie zakrywa`, { timeout: 60000 }, async () => {
    const p = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
    await p.route((u) => !u.href.startsWith(BASE), (r) => r.abort());
    await p.goto(BASE); await p.waitForSelector('html[data-dol=gotowe]'); await p.evaluate(() => document.fonts.ready);
    const wynik = {}; const stan = async (n) => { await p.waitForTimeout(100); const r = await p.evaluate(zmierz); assert.ok(r.n >= 6, `mierzy tylko ${r.n} pól`); if (r.zle.length) wynik[n] = r.zle; };
    await p.fill('#f-name', 'Aleksandra Przykładowa-Zmyślona'); await p.fill('#f-email', 'aleksandra.zmyslona@example.test'); await p.fill('#f-company', 'Zmyślona Spółka Przykładowa'); await stan('wypełniony');
    await p.fill('#f-email', 'bez małpy'); await p.evaluate(() => document.getElementById('demoForm').requestSubmit()); await stan('błąd');
    await p.evaluate(() => (document.querySelector('.wiecej').open = true)); await stan('otwarty zakres');
    await p.fill('#f-email', ''); await p.fill('#f-name', ''); await p.fill('#f-company', '');
    await p.addStyleTag({ content: '.dol{--drobny:34px!important;--opis:38px!important}' }); await stan('pismo 200 %');
    await p.close();
    assert.deepEqual(wynik, {});
  });
}

test('sprawdzenie wykrywa pole przesunięte na skos i nazwę w ramce fokusu', async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await p.route((u) => !u.href.startsWith(BASE), (r) => r.abort());
  await p.goto(BASE); await p.waitForSelector('html[data-dol=gotowe]');
  await p.addStyleTag({ content: '#demo [data-komora="3"]{transform:translateX(-190px)}#demo label[for=f-name]{padding-bottom:2px!important}' });
  const { zle } = await p.evaluate(zmierz);
  assert.ok(zle.some((z) => /f-company: wychodzi na skos/.test(z)), zle.join('; ')); assert.ok(zle.some((z) => /f-name: nazwa/.test(z)), zle.join('; '));
  await p.close();
});
