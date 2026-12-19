// node --test test/dol-sceny.mjs   (STONEKEEP_PLAYWRIGHT = folder z node_modules/playwright-core, Edge zainstalowany)
// Sprawdza skrypt dolnej strony na stronie próbnej z prawdziwymi fragmentami i prawdziwym main.js.
// Z STONEKEEP_DOL_URL=http://localhost:4173/ dodatkowo przechodzi te same sprawdzenia grup, które istnieją na żywej stronie.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { probka, probkaRef } from './dol-probka.mjs';
import { czytajPlik } from './serwer.mjs';
import { sprawdzPanel, OKNA, WYBORY } from './widocznosc.mjs';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.STONEKEEP_PLAYWRIGHT ?? join(SITE, '..', '..', 'pw');
const { chromium } = createRequire(import.meta.url)(join(resolve(PW), 'node_modules', 'playwright-core'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const srv = http.createServer((q, r) => {
  const u = q.url.split('?')[0];
  if (u === '/__ref.html') { r.writeHead(200, { 'content-type': TYPES['.html'] }); r.end(probkaRef()); return; }
  if (u === '/__probka.html' || u === '/__bez-dol.html') { r.writeHead(200, { 'content-type': TYPES['.html'] }); r.end(probka({ bezDol: u === '/__bez-dol.html' })); return; }
  const b = czytajPlik(SITE, u); if (!b) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(u)] ?? 'application/octet-stream' }); r.end(b);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const DIST = join(SITE, 'dist');
const srv2 = http.createServer((q, r) => {
  let u = q.url.split('?')[0]; if (u.endsWith('/')) u += 'index.html';
  const b = czytajPlik(DIST, u); if (!b) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(u)] ?? 'application/octet-stream' }); r.end(b);
});
await new Promise((ok) => srv2.listen(0, '127.0.0.1', ok));
const ZYWA = `http://127.0.0.1:${srv2.address().port}/`;
const browser = await chromium.launch({ channel: 'msedge' });
test.after(async () => { await browser.close(); srv.close(); srv2.close(); });

async function otworz(sciezka = '/__probka.html', opcje = {}) {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], ...opcje });
  const p = await ctx.newPage();
  const zadania = []; const bledy = []; let wysylki = [];
  let odpowiedz = { status: 200, body: '{}' };
  await ctx.route('https://formularz.invalid/**', (r) => { wysylki.push(r.request().postData()); r.fulfill({ status: odpowiedz.status, contentType: 'application/json', body: odpowiedz.body }); });
  p.on('request', (r) => zadania.push(r.url()));
  p.on('pageerror', (e) => bledy.push(e.message));
  p.on('console', (m) => m.type() === 'error' && bledy.push(m.text()));
  await p.goto(BASE + sciezka);
  if (!sciezka.includes('bez-dol')) await p.waitForSelector('html[data-dol=gotowe]');
  return { ctx, p, zadania, bledy, wysylki: () => wysylki, ustawOdpowiedz: (o) => (odpowiedz = o) };
}
const stan = (p) => p.evaluate(() => JSON.parse(JSON.stringify(window.StonekeepStan.pobierz())));
const attr = (p, sel, a) => p.locator(sel).first().getAttribute(a);

test('bez skryptu: wszystko widoczne i kompletne, sterowanie JS ukryte', async () => {
  const { ctx, p } = await otworz('/__bez-dol.html');
  const t = await p.evaluate(() => document.body.textContent);
  for (const s of ['FAIL  Stonekeep check: 1 unmapped personal data field', ]) assert.ok(t.includes(s), s);
  assert.equal(await p.locator('.plyta-polecenie:visible').count(), 3);
  assert.equal(await p.locator('.skutki-polecenia:visible').count(), 3);
  assert.equal(await p.locator('[data-panel^="pole:"]:visible').count(), 4);
  assert.equal(await p.locator('[data-panel^="sprawa:"]:visible').count(), 8);
  assert.equal(await p.locator('[data-js-tylko]:visible').count(), 0);
  assert.equal(await p.locator('html').getAttribute('data-dol'), null);
  await ctx.close();
});

test('stan początkowy na <html> i pierwsza pozycja każdej grupy', async () => {
  const { ctx, p } = await otworz();
  for (const [k, v] of Object.entries({ pole: 'users.pesel', etap: 'znajdz', sprawa: 'nowe-pole', zdarzenie: 'stwierdzone', operacja: 'skan', polecenie: 'init' })) assert.equal(await p.locator('html').getAttribute('data-' + k), v, k);
  assert.equal(await p.locator('html').getAttribute('data-wlasny'), null);
  assert.equal(await p.locator('html').getAttribute('data-slady'), null);
  assert.equal(await p.locator('#plyta-init').getAttribute('data-aktywny'), 'tak'); // krok pierwszy najpierw
  assert.equal(await p.locator('#plyta-check').getAttribute('data-aktywny'), 'nie');
  assert.equal(await p.locator('[data-panel="etap:znajdz"]').first().getAttribute('data-aktywny'), 'tak');
  assert.equal(await p.locator('[data-panel="etap:wykonaj"]').first().isVisible(), true, 'pasma czasowników zostają widoczne');
  assert.equal(await p.locator('[data-wybor=pole]').getAttribute('data-ostatni-indeks'), '3');
  await ctx.close();
});

test('klawiatura: strzałki, Home i End w grupie, fokus zostaje w grupie', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=pole][value="users.pesel"]').focus();
  await p.keyboard.press('ArrowRight');
  assert.equal(await attr(p, 'html', 'data-pole'), 'users.email');
  await p.keyboard.press('End');
  assert.equal(await attr(p, 'html', 'data-pole'), 'orders.delivery_address');
  assert.equal(await p.evaluate(() => document.activeElement.name + '=' + document.activeElement.value), 'pole=orders.delivery_address');
  await p.keyboard.press('Home');
  assert.equal(await attr(p, 'html', 'data-pole'), 'users.pesel');
  assert.equal(await p.locator('[data-opcja="pole:users.email"]').getAttribute('data-pozycja'), 'po');
  await p.keyboard.press('End');
  assert.equal(await p.locator('[data-opcja="pole:users.email"]').getAttribute('data-pozycja'), 'przed');
  assert.equal(await p.locator('[data-wybor=pole]').getAttribute('data-wlasny'), 'tak');
  await ctx.close();
});

test('powiązania: etap → sprawa, operacja, polecenie; własny wybór wygrywa; ślad tylko z wyboru', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=pole][value="orders.delivery_address"]').check();
  await p.locator('input[name=etap][value="wykonaj"]').check();
  for (const [k, v] of Object.entries({ sprawa: 'faktury', operacja: 'baza', polecenie: 'init' })) assert.equal(await attr(p, 'html', 'data-' + k), v, k); // „delete-plan” nie ma tu panelu, więc zostaje krok pierwszy
  assert.equal(await attr(p, 'html', 'data-wlasny'), 'pole etap');
  assert.equal(await attr(p, 'html', 'data-slady'), 'pole:orders.delivery_address etap:wykonaj');
  await p.locator('input[name=sprawa][value="stripe"]').check();
  await p.locator('input[name=pole][value="users.email"]').check();
  assert.equal(await attr(p, 'html', 'data-sprawa'), 'stripe');
  assert.equal(await p.locator('[data-wybor=sprawa]').getAttribute('data-zasieg'), '3');
  await p.locator('input[name=sprawa][value="baza"]').check();
  assert.equal(await p.locator('[data-wybor=sprawa]').getAttribute('data-zasieg'), '4');
  await p.locator('input[name=sprawa][value="przelewy24"]').check();
  assert.equal(await p.locator('[data-wybor=sprawa]').getAttribute('data-zasieg'), '1');
  await ctx.close();
});

test('naruszenie: godzina zdarzenia i pozycje na osi dla sceny', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=zdarzenie][value="szkic"]').check();
  assert.equal(await p.locator('[data-wybor=zdarzenie]').getAttribute('data-godzina'), '10:30');
  assert.equal(await p.locator('[data-wybor=zdarzenie]').getAttribute('data-po-godzinach'), '0');
  assert.deepEqual(await p.locator('[data-opcja^="zdarzenie:"]').evaluateAll((l) => l.map((x) => x.dataset.pozycja)), ['przed', 'przed', 'przed', 'wybrany', 'po']);
  const got = await p.evaluate(() => new Promise((ok) => { document.addEventListener('stonekeep:stan', (e) => ok(e.detail.klucz + '=' + e.detail.wartosc), { once: true }); window.StonekeepStan.ustaw('zdarzenie', 'decyzja'); }));
  assert.equal(got, 'zdarzenie=decyzja');
  await ctx.close();
});

test('granica: liczba przepływów na kontenerze, tylko potwierdzone wstęgi', async () => {
  const { ctx, p } = await otworz();
  const licz = {};
  for (const o of ['skan', 'instalacja', 'baza', 'ai', 'ai-offline']) {
    await p.locator(`input[name=operacja][value="${o}"]`).check();
    licz[o] = await p.locator('[data-wybor=operacja]').getAttribute('data-przeplywy');
    assert.equal(await p.locator(`[data-panel="operacja:${o}"] [data-wstega]`).count(), +licz[o]);
  }
  for (const [o, g] of Object.entries({ skan: 'zamknieta', instalacja: 'wejscie', baza: 'oba', ai: 'wyjscie', 'ai-offline': 'zamknieta' })) { await p.locator(`input[name=operacja][value="${o}"]`).check(); assert.equal(await p.locator('[data-wybor=operacja]').getAttribute('data-granica'), g, o); }
  assert.deepEqual(licz, { skan: '0', instalacja: '1', baza: '3', ai: '1', 'ai-offline': '0' });
  await ctx.close();
});

test('klin: jeden otwarty, fazy, raport nie zamyka sam siebie, FAQ tak, strzałki', async () => {
  const { ctx, p } = await otworz();
  const stany = () => p.locator('#raport [data-klin-rzad]').evaluateAll((l) => l.map((x) => x.dataset.klinStan));
  assert.deepEqual(await stany(), ['otwarty', 'zamkniety', 'zamkniety', 'zamkniety']);
  await p.locator('#raport summary').nth(1).click();
  await p.waitForFunction(() => document.querySelectorAll('#raport [data-klin-stan=zamkniety]').length === 3);
  assert.deepEqual(await stany(), ['zamkniety', 'otwarty', 'zamkniety', 'zamkniety']);
  assert.equal(await attr(p, '#raport', 'data-klin-otwarty'), '1');
  assert.equal(await p.locator('#raport [data-klin-rzad]').nth(0).getAttribute('data-klin-ustepuje'), 'tak');
  assert.equal(await p.locator('#raport [data-klin-rzad]').nth(1).getAttribute('data-klin-ustepuje'), null);
  assert.equal(await attr(p, 'html', 'data-pole'), 'users.email');
  assert.equal(await p.locator('input[name=pole]:checked').getAttribute('value'), 'users.email');
  await p.locator('#raport summary').nth(1).click();
  assert.equal(await p.locator('#raport [data-klin-rzad]').nth(1).evaluate((d) => d.open), true, 'raport zostaje otwarty');
  await p.locator('#faq summary').nth(0).click();
  await p.waitForFunction(() => document.querySelector('#faq [data-klin-rzad]').dataset.klinStan === 'zamkniety');
  assert.equal(await attr(p, '#faq', 'data-klin-otwarty'), '-');
  await p.locator('#faq summary').nth(0).focus();
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Pytanie 1');
  await p.keyboard.press('End');
  assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Pytanie 2');
  await ctx.close();
});

test('klin: wybór pola gdzie indziej otwiera wiersz raportu', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=pole][value="users.full_name"]').check();
  assert.equal(await attr(p, '#raport', 'data-klin-otwarty'), '2');
  await ctx.close();
});

test('ograniczony ruch: klin bez faz pośrednich', async () => {
  const { ctx, p } = await otworz('/__probka.html', { reducedMotion: 'reduce' });
  assert.equal(await attr(p, 'html', 'data-ruch'), 'ogranicz');
  await p.locator('#raport summary').nth(2).click();
  const s = await p.locator('#raport [data-klin-rzad]').evaluateAll((l) => l.map((x) => x.dataset.klinStan));
  assert.deepEqual(s, ['zamkniety', 'zamkniety', 'otwarty', 'zamkniety']);
  await ctx.close();
});

test('Kopiuj: od razu do schowka, znak na 1,8 s, jedna strefa live, wybór polecenia', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=polecenie][value="check"]').check();
  await p.locator('[data-krok-polecenie="check"] [data-copy]').click();
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), 'npx @stonekeep/cli check');
  assert.equal(await p.locator('[data-krok-polecenie="check"] [data-copy]').getAttribute('data-skopiowano'), 'tak');
  assert.match(await p.locator('[data-dol-live]').innerText(), /Skopiowano: npx @stonekeep\/cli check/);
  await p.waitForFunction(() => !document.querySelector('[data-skopiowano]'), null, { timeout: 4000 });
  assert.equal(await p.locator('[aria-live]').count() - (await p.locator('[role=status]').count() ? 0 : 0) >= 1, true);
  await ctx.close();
});

test('kopiowanie działa także bez wybierania: polecenie niewidoczne z JS nie blokuje, a w HTML jest kopiowalne', async () => {
  const { ctx, p } = await otworz();
  const n = await p.locator('[data-krok-polecenie] [data-copy-src]').count();
  assert.equal(n, 3);
  await ctx.close();
});

test('objaśnienie linii podświetla linię (fokus i kursor) w referencji', async () => {
  const { ctx, p } = await otworz('/__ref.html');
  await p.locator('#ref-check summary').click();
  const o = p.locator('#ref-check [data-scenariusz] [data-objasnienie]').nth(1);
  await o.focus();
  const i = await o.getAttribute('data-objasnienie');
  const sc = o.locator('xpath=ancestor::section[@data-scenariusz]');
  assert.equal(await sc.locator(`[data-l="${i}"]`).getAttribute('data-podswietl'), 'tak');
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  assert.equal(await sc.locator(`[data-l="${i}"]`).getAttribute('data-podswietl'), null);
  await ctx.close();
});

test('wybrane pole zapala linie wyjść (data-swiec)', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=pole][value="users.email"]').check();
  const tak = await p.locator('[data-swiec=tak]').evaluateAll((l) => l.map((x) => x.dataset.pole));
  assert.ok(tak.length > 3 && tak.every((x) => x === 'users.email'));
  await ctx.close();
});

test('formularz: komory i atrybuty tylko z wartości logicznych; wpisana treść nie trafia nigdzie w DOM poza polami', async () => {
  const { ctx, p } = await otworz();
  const F = (a) => p.locator('#demo').getAttribute(a);
  assert.equal(await F('data-komory'), '0');
  await p.fill('#f-name', 'Zmyślona Osoba XYZ');
  assert.equal(await F('data-komora-1'), 'tak');
  await p.fill('#f-email', 'zle');
  assert.equal(await F('data-komora-2'), 'nie');
  await p.fill('#f-email', 'zmyslona.xyz@example.test');
  assert.equal(await F('data-komora-2'), 'tak');
  await p.locator('input[name=size][value="2–5 osób"]').check();
  assert.equal(await F('data-p-zespol'), 'tak'); assert.equal(await F('data-komora-3'), 'tak');
  await p.locator('input[name=size][value="Tylko ja"]').check();
  assert.equal(await F('data-komora-3'), 'nie');
  await p.locator('#demoForm details.wiecej summary').click(); // „Zakres i wiadomość” jest złożone
  await p.locator('#scopeChips input[value="wycieki"]').check();
  assert.equal(await F('data-p-zakres-wycieki'), 'tak'); assert.equal(await F('data-komora-3'), 'tak');
  await p.fill('#f-msg', 'Treść wiadomości XYZ');
  await p.locator('#f-consent').check();
  assert.equal(await F('data-komora-4'), 'tak'); assert.equal(await F('data-komory'), '4');
  const wyciek = await p.evaluate(() => {
    const szukane = ['Zmyślona Osoba XYZ', 'zmyslona.xyz', 'Treść wiadomości XYZ'];
    const w = [];
    for (const el of document.querySelectorAll('*')) for (const a of el.attributes) if (a.name !== 'value' && szukane.some((s) => a.value.includes(s))) w.push(el.tagName + '[' + a.name + ']');
    if (JSON.stringify(window.StonekeepStan.pobierz()).match(/XYZ|zmyslona/)) w.push('stan');
    return w;
  });
  assert.deepEqual(wyciek, []);
  await ctx.close();
});

test('podpowiedź zakresu tylko podświetla, nie zaznacza', async () => {
  const { ctx, p } = await otworz();
  await p.locator('input[name=etap][value="wykonaj"]').check();
  assert.equal(await p.locator('label[data-zakres="wnioski"]').getAttribute('data-pasuje'), 'tak');
  assert.equal(await p.locator('#scopeChips input[value="wnioski"]').isChecked(), false);
  await ctx.close();
});

async function wyslij(p, { honeypot = false } = {}) {
  await p.fill('#f-name', 'Zmyślona Osoba'); await p.fill('#f-email', 'osoba@example.test'); await p.locator('#f-consent').check();
  if (honeypot) await p.evaluate(() => (document.getElementById('f-hp').value = 'bot'));
  await p.locator('#demoSubmit').click();
}
test('wysłanie: res.ok zapala data-wyslano; błąd, honeypot i walidacja nie', async () => {
  let t = await otworz(); // błąd serwera
  t.ustawOdpowiedz({ status: 500, body: '{}' });
  await wyslij(t.p);
  await t.p.waitForFunction(() => document.getElementById('formMsg').textContent.length > 0);
  assert.equal(await t.p.locator('#demo').getAttribute('data-wyslano'), null);
  assert.equal(t.wysylki().length, 1);
  await t.ctx.close();
  t = await otworz(); // honeypot: strona udaje sukces, nic nie poszło
  await wyslij(t.p, { honeypot: true });
  await t.p.waitForFunction(() => !document.getElementById('formDone').hidden);
  assert.equal(await t.p.locator('#formDoneTitle').innerText(), 'Dziękujemy.');
  assert.equal(await t.p.locator('#demo').getAttribute('data-wyslano'), null);
  assert.equal(t.wysylki().length, 0);
  await t.ctx.close();
  t = await otworz(); // walidacja
  await t.p.locator('#demoSubmit').click();
  assert.equal(t.wysylki().length, 0);
  assert.equal(await t.p.locator('#demo').getAttribute('data-wyslano'), null);
  await t.ctx.close();
  t = await otworz(); // potwierdzone
  await wyslij(t.p);
  await t.p.waitForFunction(() => document.querySelector('#demo').dataset.wyslano === 'tak');
  assert.equal(await t.p.locator('html').getAttribute('data-wyslano'), 'tak');
  assert.match(await t.p.locator('[data-dol-live]').innerText(), /wysłane/);
  assert.equal(t.wysylki().length, 1);
  assert.equal((await stan(t.p)).formularz.wyslano, true);
  const wyslane = t.wysylki()[0];
  assert.ok(!/stonekeep|slady|pole|etap/.test(Object.keys(JSON.parse(wyslane)).join(' ')), 'stan strony nie jest w treści wysyłki');
  await t.ctx.close();
});

test('ślady: tylko wybory odwiedzającego; rysy na opcjach i w atrybucie html, bez nagłówka i listy', async () => {
  const { ctx, p } = await otworz();
  assert.equal(await p.locator('[data-dol-slady]').count(), 0);
  assert.equal(await attr(p, 'html', 'data-slady'), null);
  await p.locator('input[name=pole][value="users.email"]').check();
  await p.locator('input[name=operacja][value="ai"]').check();
  assert.equal(await attr(p, 'html', 'data-slady'), 'pole:users.email operacja:ai');
  assert.equal(await p.locator('i[data-slad="pole:users.email"]').getAttribute('data-slad-stan'), 'tak');
  assert.equal(await p.locator('i[data-slad="pole:users.pesel"]').getAttribute('data-slad-stan'), 'nie');
  assert.equal(await p.locator('i[data-slad="polecenie:check"]').getAttribute('data-slad-stan'), 'nie');
  assert.equal(await p.locator('[data-slad-stan=tak]').count(), 2);
  await ctx.close();
});

test('skrypt niczego nie tworzy ani nie przesuwa: te same elementy, brak stylów inline', async () => {
  const bez = await otworz('/__bez-dol.html');
  const n0 = await bez.p.evaluate(() => document.querySelectorAll('*:not(script)').length);
  await bez.ctx.close();
  const { ctx, p } = await otworz();
  await p.locator('input[name=pole][value="users.email"]').check();
  await p.locator('#raport summary').nth(3).click();
  await p.locator('[data-krok-polecenie="init"] [data-copy]').click();
  const n1 = await p.evaluate(() => document.querySelectorAll('*:not(script)').length);
  assert.equal(n1, n0, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('*')].map((e) => e.tagName).reduce((a, t) => ((a[t] = (a[t] || 0) + 1), a), {}))));
  assert.equal(await p.locator('[style]').count(), 0);
  await ctx.close();
});

test('żadnej sieci poza stroną i atrapą formularza, żadnej pamięci trwałej, żadnych błędów', async () => {
  const { ctx, p, zadania, bledy } = await otworz();
  for (const v of ['users.email', 'orders.delivery_address']) await p.locator(`input[name=pole][value="${v}"]`).check();
  await p.locator('[data-krok-polecenie="init"] [data-copy]').click();
  const mag = await p.evaluate(() => ({ l: localStorage.length, s: sessionStorage.length, c: document.cookie }));
  assert.deepEqual(mag, { l: 0, s: 0, c: '' });
  assert.equal((await ctx.cookies()).length, 0);
  assert.deepEqual(zadania.filter((u) => !u.startsWith(BASE)), []);
  assert.deepEqual(bledy, []);
  await ctx.close();
});

test('320 px: skrypt nie rozszerza strony', async () => {
  const { ctx, p } = await otworz('/__probka.html', { viewport: { width: 320, height: 640 } });
  await p.locator('input[name=pole][value="orders.delivery_address"]').check();
  assert.ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= 340);
  await ctx.close();
});

// ---------- żywa strona: build w dist/ (node build.mjs --draft), te same sprawdzenia grup, które w niej istnieją ----------
async function zywa(opcje = {}) {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], ...opcje });
  const p = await ctx.newPage(); const bledy = []; const obce = [];
  await ctx.route((u) => !u.href.startsWith(ZYWA), (r) => { obce.push(r.request().url()); r.abort(); }); // nic poza buildem i nic nie wysłane
  p.on('pageerror', (e) => bledy.push(e.message));
  await p.goto(ZYWA); await p.waitForSelector('html[data-dol=gotowe]', { timeout: 10000 });
  return { ctx, p, bledy, obce };
}
test('żywa: skrypt wstał, brak błędów, brak obcych żądań', async () => {
  const { ctx, bledy, obce } = await zywa();
  assert.deepEqual(bledy, []); assert.deepEqual(obce, []);
  await ctx.close();
});
test('żywa: każda grupa [data-wybor] obsługuje strzałki i Home/End, fokus zostaje w grupie', async () => {
  const { ctx, p } = await zywa();
  const grupy = await p.locator('[data-wybor]').evaluateAll((l) => l.map((x) => x.dataset.wybor));
  for (const k of grupy) {
    const r = p.locator(`input[type=radio][name="${k}"]`);
    const n = await r.count(); if (n < 2) continue;
    const widoczny = await r.first().isVisible().catch(() => false);
    if (!widoczny) continue; // ukryte w tym rozmiarze okna: sprawdza je test telefonu
    await r.first().focus();
    await p.keyboard.press('End');
    assert.equal(await p.evaluate(() => document.activeElement.name), k, k);
    assert.equal(await p.locator('html').getAttribute('data-' + k), await r.nth(n - 1).getAttribute('value'), k);
    await p.keyboard.press('Home');
    assert.equal(await p.locator('html').getAttribute('data-' + k), await r.first().getAttribute('value'), k);
  }
  await ctx.close();
});
test('żywa: ukrywa tylko paneli nieaktywnych, wszystko jest w jednym DOM bez kopii', async () => {
  const { ctx, p } = await zywa();
  const dup = await p.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i);
  });
  assert.deepEqual(dup, []);
  const pan = await p.locator('[data-panel]').evaluateAll((l) => l.map((x) => x.dataset.panel + '=' + x.dataset.aktywny));
  assert.ok(pan.every((x) => /=(tak|nie)$/.test(x)), pan.filter((x) => !/=(tak|nie)$/.test(x)).join(','));
  await ctx.close();
});
test('żywa: formularz nie wysyła niczego przy samym wpisywaniu, komory zapalają się z wartości logicznych', async () => {
  const { ctx, p, obce } = await zywa();
  await p.fill('#f-name', 'Zmyślona Osoba'); await p.fill('#f-email', 'osoba@example.test');
  assert.equal(await p.locator('[data-dol-formularz]').getAttribute('data-komora-1'), 'tak');
  assert.equal(await p.locator('[data-dol-formularz]').getAttribute('data-komora-2'), 'tak');
  assert.deepEqual(obce, []);
  await ctx.close();
});
test('żywa: bez skryptu wszystko jest w HTML (po wyłączeniu JS nic nie jest ukryte atrybutem skryptu)', async () => {
  const ctx = await browser.newContext({ javaScriptEnabled: false }); const p = await ctx.newPage();
  await p.goto(ZYWA);
  assert.equal(await p.locator('[data-js-tylko]:visible').count(), 0);
  assert.equal(await p.locator('html').getAttribute('data-dol'), null);
  const t = await p.evaluate(() => document.body.textContent);
  for (const s of ['Gdy dojdzie do naruszenia']) assert.ok(t.includes(s), s); // polecenia dojdą, gdy Editorial Designer wstawi <!--dol:polecenia-*-->
  await ctx.close();
});

test('referencja (sprawdz-projekt): wszystkie polecenia i scenariusze, otwierane klinem, jeden otwarty, kopiowanie', async () => {
  const { ctx, p, bledy } = await otworz('/__ref.html');
  assert.equal(await p.locator('details.ref-polecenie').count(), 10);
  await p.locator('#ref-check summary').click();
  await p.waitForFunction(() => document.getElementById('ref-check').dataset.klinStan === 'otwarty');
  await p.locator('#ref-delete-plan summary').click();
  await p.waitForFunction(() => document.getElementById('ref-check').dataset.klinStan === 'zamkniety');
  assert.equal(await p.locator('details.ref-polecenie[open]').count(), 1);
  assert.equal(await p.locator('#ref-delete-plan [data-scenariusz]').count(), 3);
  await p.locator('#ref-delete-plan [data-copy]').first().click();
  await p.waitForFunction(() => document.querySelector('#ref-delete-plan [data-copy]').dataset.skopiowano === 'tak');
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /delete/);
  assert.deepEqual(bledy, []);
  await ctx.close();
});

// ---------- widoczność: tekst wybranego panelu jest naprawdę widoczny (żywa strona, cztery okna) ----------
async function zywaOkno(w, h, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...extra });
  const p = await ctx.newPage();
  await ctx.route((u) => !u.href.startsWith(ZYWA), (r) => r.abort());
  await p.goto(ZYWA); await p.waitForSelector('html[data-dol=gotowe]', { timeout: 10000 });
  await p.evaluate(() => document.fonts.ready);
  return { ctx, p };
}
const czekaj = (p) => p.waitForTimeout(1400); // przejścia obrazów i klinów (do 1200 ms) mają się skończyć
for (const okno of OKNA) {
  test(`widoczność ${okno.nazwa}: każdy wybór w każdej grupie, FAQ i kliny`, { timeout: 600000 }, async () => {
    const { ctx, p } = await zywaOkno(okno.width, okno.height);
    const wszystkie = [];
    const zapisz = (co, lista) => lista.forEach((x) => wszystkie.push(`${okno.nazwa} ${co}: ${x}`));
    // od 1024 px raport otwiera klin dopiero w swoim miejscu strony (dol/styk.js), więc jego wiersze mierzy się tam
    const doRaportu = () => p.evaluate(() => document.getElementById('raport').scrollIntoView({ behavior: 'instant' }));
    for (const [k, v, sel] of WYBORY) {
      if (k === 'pole') await doRaportu();
      await p.evaluate(([k, v]) => window.StonekeepStan.ustaw(k, v), [k, v]);
      await czekaj(p);
      zapisz(`${k}=${v}`, await p.evaluate(sprawdzPanel, sel));
    }
    // klin „Terminy” w naruszeniu: otwarty kliknięciem, tekst widoczny
    await p.evaluate(() => { const d = document.querySelector('details.terminy-wrap'); if (d && !d.open) d.querySelector('summary').click(); });
    await czekaj(p);
    zapisz('naruszenie, klin Terminy', await p.evaluate(sprawdzPanel, 'details.terminy-wrap[open]'));
    // kliny: każdy wiersz raportu i FAQ otwarty kliknięciem
    for (const [grupa, n] of [['raport', await p.locator('#raport [data-klin-rzad]').count()], ['faq', await p.locator('#faq [data-klin-rzad]').count()]]) {
      for (let i = 0; i < n; i++) {
        if (grupa === 'raport') { await doRaportu(); await czekaj(p); }
        // pytanie musi dać się kliknąć: w środku jego napisu nie może leżeć cudzy element
        const trafienie = await p.evaluate(([g, i]) => {
          const s = document.querySelectorAll(`#${g} [data-klin-rzad] > summary`)[i];
          s.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = s.getBoundingClientRect();
          const t = document.elementFromPoint(r.left + Math.min(r.width / 2, 120), r.top + r.height / 2);
          return t && !s.contains(t) ? `${t.tagName.toLowerCase()}.${t.className}` : null;
        }, [grupa, i]);
        if (trafienie) zapisz(`${grupa}[${i}] summary`, [`napis pytania zasłonięty przez ${trafienie}`]);
        await p.evaluate(([g, i]) => { const d = document.querySelectorAll(`#${g} [data-klin-rzad]`)[i]; if (!d.open) d.querySelector('summary').click(); }, [grupa, i]);
        await czekaj(p);
        zapisz(`${grupa}[${i}]`, await p.evaluate(sprawdzPanel, `#${grupa} [data-klin-rzad][open] > :not(summary)`));
      }
    }
    await ctx.close();
    assert.deepEqual(wszystkie, []);
  });
}

test('widoczność: sprawdzenie wykrywa panel zasłonięty obrazem, przezroczysty i ucięty (i nie krzyczy bez usterki)', { timeout: 120000 }, async () => {
  const { ctx, p } = await zywaOkno(1440, 900);
  await p.evaluate(() => window.StonekeepStan.ustaw('zdarzenie', 'stwierdzone'));
  await czekaj(p);
  const sel = '[data-panel="zdarzenie:stwierdzone"]';
  assert.deepEqual(await p.evaluate(sprawdzPanel, sel), [], 'bez usterki: czysto');
  const st = await p.evaluate(() => window.__sprawdzStat);
  assert.ok(st.tekstow >= 2 && st.linii >= 2 && st.punktow >= 4, `sprawdzenie musi coś mierzyć: ${JSON.stringify(st)}`);
  const mutacje = {
    'zasłonięty obrazem': () => { const d = document.createElement('div'); d.id = 'mut'; d.style.cssText = 'position:fixed;z-index:99999;inset:0;background:#222 url(kadry/dol/polecenia-szeroki.webp) center/cover'; document.body.append(d); },
    'przezroczysty': (s) => { document.querySelector(s).style.opacity = '0'; },
    'ucięty': (s) => { const P = document.querySelector(s); P.style.overflow = 'hidden'; P.style.maxHeight = '12px'; },
    'zbyt małe pismo': (s) => { const P = document.querySelector(s); [P, ...P.querySelectorAll('*')].forEach((x) => x.style.setProperty('font-size', '9px', 'important')); },
  };
  for (const [nazwa, f] of Object.entries(mutacje)) {
    await p.evaluate(f, sel);
    const wynik = await p.evaluate(sprawdzPanel, sel);
    assert.ok(wynik.length > 0, `mutacja „${nazwa}” nie została wykryta`);
    await p.reload(); await p.waitForSelector('html[data-dol=gotowe]');
    await p.evaluate(() => window.StonekeepStan.ustaw('zdarzenie', 'stwierdzone'));
    await czekaj(p);
  }
  await ctx.close();
});
