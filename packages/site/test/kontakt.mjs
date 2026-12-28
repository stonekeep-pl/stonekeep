/* global document */
// node --test test/kontakt.mjs   (STONEKEEP_PLAYWRIGHT = folder z node_modules/playwright-core, Edge zainstalowany; najpierw node build.mjs)
// Kontakt bez wysyłania: blok #demo na stronie głównej, demo.html i opinia.html, w oknach 1900 i 390, samą klawiaturą i bez JavaScriptu.
// Każde żądanie poza serwerem testowym przechwytuje Playwright route (odpowiada sam albo przerywa), więc żadne nie wychodzi do sieci;
// test sprawdza też, że każde żądanie do adresu formularza zostało przechwycone u nas (liczy je z dwóch stron).
// Adres formularza bierze ze zbudowanej strony: prawdziwy (w kopii publicznej) albo formularz.invalid (w prywatnej), nigdy nie jest wołany.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchEdge, loadPlaywright, serve } from './lab.mjs';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(SITE, 'dist');
const chromium = loadPlaywright();
if (!chromium) throw new Error('STONEKEEP_PLAYWRIGHT does not point at a folder with playwright-core');
const CONF = JSON.parse(/<script id="site-config"[^>]*>([\s\S]*?)<\/script>/.exec(readFileSync(join(DIST, 'demo.html'), 'utf8'))[1]);
const ENDPOINT = CONF.demoEndpoint;
const MAIL = CONF.contactEmail;
assert.match(ENDPOINT, /^https:\/\//);
const HOST = new URL(ENDPOINT).host;
const server = serve(DIST);
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await launchEdge(chromium);
test.after(async () => {
  await browser.close();
  server.close();
});

const OKNA = [
  ['1900', 1900, 950, false],
  ['390', 390, 844, true],
];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };

/** A page whose every request outside the test server is answered or aborted here. `odpowiedz`: 200 | 500 | 'siec' (aborted). */
async function otworz({ w, h, mobile = false, js = true, odpowiedz = 200, bezEndpointu = false }) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile, locale: 'pl-PL', reducedMotion: 'reduce', javaScriptEnabled: js });
  const wywolania = []; // what the endpoint was asked
  const obce = []; // everything else that left the test server (aborted)
  let zdarzenia = 0; // requests to the endpoint host that the browser reports
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith(BASE)) {
      if (bezEndpointu && req.resourceType() === 'document') {
        const res = await route.fetch();
        const body = (await res.text()).replace(/("demoEndpoint"\s*:\s*)"[^"]*"/, '$1""');
        return route.fulfill({ response: res, body });
      }
      return route.continue();
    }
    if (new URL(url).host === HOST) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      wywolania.push({ method: req.method(), type: req.headers()['content-type'], body: req.postData(), url });
      if (odpowiedz === 'siec') return route.abort('failed');
      return route.fulfill({ status: odpowiedz, contentType: 'application/json', headers: CORS, body: odpowiedz === 200 ? '{"ok":true}' : '{"error":"x"}' });
    }
    obce.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('request', (r) => { if (new URL(r.url()).host === HOST && r.method() !== 'OPTIONS') zdarzenia++; });
  const bledy = [];
  page.on('pageerror', (e) => bledy.push(String(e.message)));
  return { context, page, wywolania, obce, bledy, zdarzenia: () => zdarzenia };
}
const koniec = async (s) => {
  assert.deepEqual(s.bledy, [], 'błędy skryptu');
  assert.equal(s.zdarzenia(), s.wywolania.length, 'żądanie do adresu formularza, którego route nie przechwycił');
  assert.deepEqual(s.obce.filter((u) => !/\.(woff2?|png|svg|webp|ico)(\?|$)/.test(u)), [], 'żądania poza serwerem testowym');
  await s.context.close();
};

const idz = async (page, sciezka) => {
  await page.goto(BASE + sciezka, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
};

/** Moves focus by Tab (and Shift+Tab when the target is behind) until the element has it. Nothing here touches the mouse. */
async function dojdz(page, sel) {
  const jest = () => page.evaluate((s) => document.activeElement?.matches(s) ?? false, sel);
  for (let i = 0; i < 160 && !(await jest()); i++) await page.keyboard.press('Tab');
  for (let i = 0; i < 320 && !(await jest()); i++) await page.keyboard.press('Shift+Tab');
  assert.ok(await jest(), `klawiatura nie dociera do ${sel}`);
}
const wpisz = async (page, sel, tekst) => {
  await dojdz(page, sel);
  await page.keyboard.press('Control+A');
  if (tekst) await page.keyboard.type(tekst);
  else await page.keyboard.press('Backspace');
};
const wybierz = async (page, sel) => { await dojdz(page, sel); await page.keyboard.press('Space'); };
const widac = (page, sel) => page.locator(sel).isVisible();
const tekst = (page, sel) => page.locator(sel).innerText();

const STRONY = {
  home: {
    sciezka: '/', formularz: '#demoForm', przycisk: '#demoSubmit', komunikat: '#formMsg', gotowe: '#formDone',
    tytulGotowe: 'Dziękuję. Wiadomość dotarła.',
    nazwa: '#f-name', email: '#f-email', firma: '#f-company',
    // the form of 28.12.2026: four fields and no box of consent (art. 6(1)(b) or (f)), so nothing about it can be missing
    prosty: true,
  },
  demo: { sciezka: '/demo.html', formularz: '#demoForm', przycisk: '#demoSubmit', komunikat: '#formMsg', gotowe: '#formDone', tytulGotowe: 'Dziękuję. Wiadomość dotarła.', nazwa: '#f-name', email: '#f-email', firma: '#f-company' },
};
const DANE = { imie: 'Jan Testowy', email: 'test@example.com', firma: 'Testowa Spółka', wiadomosc: 'Proszę o demo, to jest test.' };

for (const [klucz, S] of Object.entries(STRONY)) {
  for (const [okno, w, h, mobile] of OKNA) {
    test(`${klucz} ${okno}: samą klawiaturą — błędy po polsku, potem poprawne wysłanie z dokładnym ładunkiem`, { timeout: 120000 }, async () => {
      const s = await otworz({ w, h, mobile });
      const { page } = s;
      await idz(page, S.sciezka);
      // nic nie wpisane: komunikat o imieniu, fokus w polu, żadne żądanie
      await dojdz(page, S.przycisk); await page.keyboard.press('Enter');
      assert.equal(await tekst(page, '#e-name'), 'Proszę podać imię i nazwisko.');
      assert.ok(await page.evaluate(() => document.activeElement.id === 'f-name'));
      assert.equal(await page.getAttribute('#f-name', 'aria-invalid'), 'true');
      assert.equal(s.wywolania.length, 0);
      await wpisz(page, S.nazwa, DANE.imie);
      assert.equal(await widac(page, '#e-name'), false, 'błąd znika po wpisaniu');
      // zły adres
      await wpisz(page, S.email, 'to-nie-adres');
      await dojdz(page, S.przycisk); await page.keyboard.press('Enter');
      assert.equal(await tekst(page, '#e-email'), 'Proszę podać poprawny adres e-mail.');
      assert.ok(await page.evaluate(() => document.activeElement.id === 'f-email'));
      await wpisz(page, S.email, DANE.email);
      // brak zgody
      if (S.prosty) assert.equal(await page.locator('#f-consent').count(), 0);
      else {
        await dojdz(page, S.przycisk); await page.keyboard.press('Enter');
        assert.equal(await tekst(page, '#e-consent'), 'Bez zgody na kontakt nie mogę odpowiedzieć.');
        assert.ok(await page.evaluate(() => document.activeElement.id === 'f-consent'));
      }
      assert.equal(s.wywolania.length, 0, 'nic nie poszło przy błędach');
      // reszta: firma, zespół strzałką, zakres spacją, wiadomość, zgoda
      await wpisz(page, S.firma, DANE.firma);
      if (!S.prosty) {
        await dojdz(page, 'input[name=size]:checked'); await page.keyboard.press('ArrowRight');
        await wybierz(page, '#scopeChips input[value="Wycieki"]');
        await wybierz(page, '#scopeChips input[value="Zgody"]');
      }
      await wpisz(page, '#f-msg', DANE.wiadomosc);
      if (!S.prosty) await wybierz(page, '#f-consent');
      await dojdz(page, S.przycisk); await page.keyboard.press('Enter');
      await page.waitForSelector(`${S.gotowe}:not([hidden])`);
      assert.equal(s.wywolania.length, 1);
      const [c] = s.wywolania;
      assert.equal(c.method, 'POST');
      assert.match(c.type, /^application\/json/);
      assert.equal(c.url, ENDPOINT);
      assert.deepEqual(JSON.parse(c.body), {
        name: DANE.imie, email: DANE.email, company: DANE.firma, size: S.prosty ? '' : '2–5 osób',
        message: S.prosty ? DANE.wiadomosc : `Zakres: Wycieki, Zgody\n${DANE.wiadomosc}`, source: `${BASE}${S.sciezka}`,
      });
      assert.equal(await widac(page, S.formularz), false, 'formularz znika po wysłaniu');
      assert.equal(await page.locator('#formDoneTitle').innerText(), S.tytulGotowe);
      assert.ok(await page.evaluate(() => document.activeElement.id === 'formDone'), 'fokus na potwierdzeniu');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nie przewija się w bok');
      await koniec(s);
    });

    test(`${klucz} ${okno}: serwer odpowiada 500, sieć pada, to samo pole z pułapką — stany błędu i pułapki`, { timeout: 120000 }, async () => {
      for (const odpowiedz of [500, 'siec']) {
        const s = await otworz({ w, h, mobile, odpowiedz });
        const { page } = s;
        await idz(page, S.sciezka);
        await page.fill(S.nazwa, DANE.imie); await page.fill(S.email, DANE.email); if (!S.prosty) await page.check('#f-consent', { force: true });
        await page.focus(S.przycisk); await page.keyboard.press('Enter');
        await page.waitForFunction((id) => /Nie udało się wysłać/.test(document.querySelector(id).textContent), S.komunikat);
        assert.match(await tekst(page, S.komunikat), new RegExp(`Tekst został w formularzu\\. Proszę spróbować ponownie albo napisać na ${MAIL.replace('.', '\\.')}`));
        assert.equal(s.wywolania.length, 1, String(odpowiedz));
        assert.equal(await widac(page, S.formularz), true, 'formularz zostaje, nic nie zginęło');
        assert.equal(await widac(page, S.gotowe), false, 'brak fałszywego potwierdzenia');
        assert.equal(await page.isDisabled(S.przycisk), false, 'przycisk znów działa');
        assert.equal(await page.inputValue(S.nazwa), DANE.imie);
        await koniec(s);
      }
      // pułapka: pole, którego człowiek nie widzi
      const p = await otworz({ w, h, mobile });
      await idz(p.page, S.sciezka);
      await p.page.fill(S.nazwa, DANE.imie); await p.page.fill(S.email, DANE.email); if (!S.prosty) await p.page.check('#f-consent', { force: true });
      await p.page.evaluate(() => { document.querySelector('#f-hp').value = 'http://spam.example'; });
      await p.page.focus(S.przycisk); await p.page.keyboard.press('Enter');
      await p.page.waitForSelector(`${S.gotowe}:not([hidden])`);
      assert.equal(p.wywolania.length, 0, 'pułapka: nic nie wysłano');
      await koniec(p);
    });

    test(`${klucz} ${okno}: bez adresu formularza nic nie jest wysyłane, strona daje przygotowaną wiadomość pocztową`, { timeout: 120000 }, async () => {
      const s = await otworz({ w, h, mobile, bezEndpointu: true });
      const { page } = s;
      await idz(page, S.sciezka);
      await page.fill(S.nazwa, DANE.imie); await page.fill(S.email, DANE.email); if (!S.prosty) await page.check('#f-consent', { force: true });
      await page.focus(S.przycisk); await page.keyboard.press('Enter');
      if (klucz === 'home') {
        // the home page opens the visitor's mail program itself (baza.js); there is no link to read, so the page says what it did
        await page.waitForSelector(`${S.gotowe}:not([hidden])`);
        assert.match(await page.locator('#formDoneTitle').innerText(), /program pocztowy/);
      } else {
        await page.waitForSelector(`${S.gotowe}:not([hidden])`);
        const href = await page.getAttribute('#formDoneLink', 'href');
        assert.ok(href.startsWith(`mailto:${MAIL}?subject=`), href);
        const body = decodeURIComponent(/body=(.*)$/.exec(href)[1]);
        assert.match(body, /Imię i nazwisko: Jan Testowy/);
        assert.match(body, /E-mail: test@example\.com/);
        assert.equal(await widac(page, '#formDoneMail'), true);
        assert.match(await page.locator('#formDoneTitle').innerText(), /Nic nie zostało jeszcze wysłane/);
      }
      assert.equal(s.wywolania.length, 0);
      await koniec(s);
    });
  }
}

const OPINIA = { sciezka: '/opinia.html' };
for (const [okno, w, h, mobile] of OKNA) {
  test(`opinia ${okno}: samą klawiaturą — ocena wymagana, anonimowo i z odpowiedzią, dokładny ładunek`, { timeout: 120000 }, async () => {
    const s = await otworz({ w, h, mobile });
    const { page } = s;
    await idz(page, OPINIA.sciezka);
    await dojdz(page, '#go'); await page.keyboard.press('Enter');
    assert.equal(await tekst(page, '#e-rating'), 'Proszę wybrać ocenę od 1 do 5.');
    assert.ok(await page.evaluate(() => document.activeElement.name === 'rating'));
    assert.equal(s.wywolania.length, 0);
    // strzałka w prawo = więcej gwiazdek: pierwsza gwiazdka, trzy razy w prawo = 4
    await dojdz(page, 'input[name=rating]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    assert.equal(await page.inputValue('input[name=rating]:checked'), '4');
    assert.equal(await widac(page, '#e-rating'), false);
    // e-mail bez zgody
    await wpisz(page, '#f-email', 'zly');
    await dojdz(page, '#go'); await page.keyboard.press('Enter');
    assert.equal(await tekst(page, '#e-email'), 'Proszę podać poprawny adres e-mail albo zostawić to pole puste.');
    await wpisz(page, '#f-email', DANE.email);
    await dojdz(page, '#go'); await page.keyboard.press('Enter');
    assert.equal(await tekst(page, '#e-consent'), 'Żebym mógł odpisać, potrzebna jest zgoda. Można też usunąć imię i adres e-mail.');
    assert.equal(s.wywolania.length, 0);
    // anonimowo: bez imienia i adresu
    await wpisz(page, '#f-email', '');
    await wybierz(page, '#tried input[value="scan"]');
    await wpisz(page, '#env', 'Node 22, Windows 11');
    await wpisz(page, '#worked', 'Skan znalazł pole z numerem PESEL.');
    await wpisz(page, '#missing', 'Brakuje obsługi Drizzle.');
    assert.equal(await tekst(page, '#c-worked'), `${'Skan znalazł pole z numerem PESEL.'.length} / 1200`);
    await dojdz(page, '#go'); await page.keyboard.press('Enter');
    await page.waitForSelector('#formDone:not([hidden])');
    assert.equal(s.wywolania.length, 1);
    const a = JSON.parse(s.wywolania[0].body);
    assert.deepEqual(Object.keys(a).sort(), ['company', 'email', 'message', 'name', 'size', 'source']);
    assert.equal(a.name, 'Anonim'); assert.equal(a.email, MAIL); assert.equal(a.company, 'opinia'); assert.equal(a.size, 'Ocena 4/5');
    assert.equal(a.source, `${BASE}/opinia.html`);
    assert.equal(a.message, ['OPINIA o Stonekeep (formularz opinia.html)', 'Ocena: 4/5 (Dobrze)', 'Opinia anonimowa: odwiedzający nie podał adresu, nie ma komu odpisać.', 'Przetestowano: scan', 'Środowisko: Node 22, Windows 11', '', 'Co działa dobrze:', 'Skan znalazł pole z numerem PESEL.', '', 'Czego zabrakło lub co było niejasne:', 'Brakuje obsługi Drizzle.'].join('\n'));
    assert.equal(await page.locator('#formDoneTitle').innerText(), 'Dziękuję za opinię.');
    await koniec(s);

    // z imieniem, adresem i zgodą: opinia idzie pod ich danymi
    const t = await otworz({ w, h, mobile });
    await idz(t.page, OPINIA.sciezka);
    await dojdz(t.page, 'input[name=rating]'); for (let i = 0; i < 4; i++) await t.page.keyboard.press('ArrowRight');
    await wpisz(t.page, '#f-name', DANE.imie); await wpisz(t.page, '#f-email', DANE.email); await wybierz(t.page, '#f-consent');
    await dojdz(t.page, '#go'); await t.page.keyboard.press('Enter');
    await t.page.waitForSelector('#formDone:not([hidden])');
    const b = JSON.parse(t.wywolania[0].body);
    assert.equal(b.name, DANE.imie); assert.equal(b.email, DANE.email); assert.equal(b.size, 'Ocena 5/5');
    assert.match(b.message, /Odpowiedź: tak, zgoda zaznaczona/);
    await koniec(t);
  });

  test(`opinia ${okno}: serwer 500, sieć pada, pułapka, brak adresu formularza`, { timeout: 120000 }, async () => {
    for (const odpowiedz of [500, 'siec']) {
      const s = await otworz({ w, h, mobile, odpowiedz });
      await idz(s.page, OPINIA.sciezka);
      await s.page.click('label[for=r3]');
      await s.page.focus('#go'); await s.page.keyboard.press('Enter');
      await s.page.waitForFunction(() => /Nie udało się wysłać/.test(document.querySelector('#msg').textContent));
      assert.equal(s.wywolania.length, 1);
      assert.equal(await widac(s.page, '#fb'), true);
      assert.equal(await widac(s.page, '#formDone'), false);
      await koniec(s);
    }
    const p = await otworz({ w, h, mobile });
    await idz(p.page, OPINIA.sciezka);
    await p.page.click('label[for=r3]');
    await p.page.evaluate(() => { document.querySelector('#f-hp').value = 'x'; });
    await p.page.focus('#go'); await p.page.keyboard.press('Enter');
    await p.page.waitForSelector('#formDone:not([hidden])');
    assert.equal(p.wywolania.length, 0);
    await koniec(p);
    const q = await otworz({ w, h, mobile, bezEndpointu: true });
    await idz(q.page, OPINIA.sciezka);
    await q.page.click('label[for=r2]');
    await q.page.focus('#go'); await q.page.keyboard.press('Enter');
    await q.page.waitForSelector('#formDone:not([hidden])');
    const href = await q.page.getAttribute('#formDoneLink', 'href');
    assert.ok(href.startsWith(`mailto:${MAIL}?subject=`));
    assert.match(decodeURIComponent(href), /Ocena: 2\/5/);
    assert.equal(q.wywolania.length, 0);
    await koniec(q);
  });
}

for (const [okno, w, h, mobile] of OKNA) {
  test(`bez JavaScriptu ${okno}: formularze są zwykłymi formularzami pocztowymi, nic nie wychodzi`, { timeout: 120000 }, async () => {
    for (const [sciezka, formularz] of [['/', '#demoForm'], ['/demo.html', '#demoForm'], ['/opinia.html', '#fb']]) {
      const s = await otworz({ w, h, mobile, js: false });
      const { page } = s;
      await page.goto(BASE + sciezka, { waitUntil: 'load' });
      assert.equal(await page.getAttribute(formularz, 'method'), 'post', sciezka);
      assert.equal(await page.getAttribute(formularz, 'action'), `mailto:${MAIL}`, sciezka);
      assert.equal(await page.getAttribute(formularz, 'enctype'), 'text/plain');
      // dane nie trafią do adresu strony (to robi GET), a pusty formularz zatrzymuje przeglądarka
      const wynik = await page.evaluate((f) => { const el = document.querySelector(f); return { prawda: el.checkValidity(), noval: el.noValidate }; }, formularz);
      if (sciezka !== '/opinia.html') assert.equal(wynik.prawda, false, `${sciezka}: pusty formularz przechodzi`);
      assert.equal(wynik.noval, false);
      assert.ok(await page.locator('p.bez-js, noscript p.mala').first().isVisible(), `${sciezka}: wyjaśnienie, co robi przycisk bez skryptu`);
      assert.match(await page.locator('p.bez-js, noscript p.mala').first().innerText(), /program pocztowy/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${sciezka}: przewija się w bok`);
      assert.equal(await page.locator(`${formularz} :is(input,textarea):visible`).count() > 3, true, `${sciezka}: pola widoczne`);
      assert.equal(s.wywolania.length, 0);
      await koniec(s);
    }
  });
}
