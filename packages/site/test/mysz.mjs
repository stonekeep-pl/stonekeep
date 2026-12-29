// node --test test/mysz.mjs   (STONEKEEP_PLAYWRIGHT = folder z node_modules/playwright-core, Edge zainstalowany; najpierw node build.mjs --draft)
// Prawdziwa mysz na dolnej stronie: każdy wybór, polecenie, klin i pole formularza dostaje klik w swój środek i przy krawędziach.
// Nic tu nie woła element.click() ani .check(): punkt musi należeć do sterowania (elementFromPoint), potem klika mysz (na telefonie palec)
// i sprawdzamy, czy stan strony naprawdę się zmienił. Stare testy klikały skryptem i nie widziały martwych przycisków.
// Okna: STONEKEEP_OKNA="390x844,820x1180" node --test test/mysz.mjs   (domyślnie 1900x950, 1440x900, 1024x768; do 1023 px z dotykiem)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { czytajPlik } from './serwer.mjs';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.STONEKEEP_PLAYWRIGHT ?? join(SITE, '..', '..', 'pw');
const { chromium } = createRequire(import.meta.url)(join(resolve(PW), 'node_modules', 'playwright-core'));
const DIST = join(SITE, 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const OKNA = (process.env.STONEKEEP_OKNA ?? '1900x950,1440x900,1024x768').split(',').map((o) => o.split('x').map(Number));

const srv = http.createServer((q, r) => {
  let u = q.url.split('?')[0]; if (u.endsWith('/')) u += 'index.html';
  const b = czytajPlik(DIST, u); if (!b) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(u)] ?? 'application/octet-stream' }); r.end(b);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ channel: 'msedge' });
test.after(async () => { await browser.close(); srv.close(); });

/* punkty w widocznym pudełku (inline: pierwsza linia): środek, 8 px od lewej i 8 px od prawej; zwraca to, co je zasłania */
function punkty(el, { szeroko, w }) {
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = [...el.getClientRects()].find((x) => x.width > 2 && x.height > 2);
  if (!r) return { brak: 'nie ma pudełka na ekranie' };
  const y = r.top + r.height / 2, P = [[r.left + r.width / 2, y]];
  if (szeroko) P.push([r.left + Math.min(8, r.width / 4), y], [r.right - Math.min(8, r.width / 4), y]);
  const wlasny = (w && el.closest(w)) ?? el.closest('label') ?? el;
  for (const [x, yy] of P) {
    const t = document.elementFromPoint(x, yy);
    if (!t || !(wlasny.contains(t) || t.contains(el) && t.closest('label,summary,a,button') === wlasny))
      return { brak: `punkt ${Math.round(x)},${Math.round(yy)} zasłania ${t ? `${t.tagName.toLowerCase()}.${t.className}#${t.id}` : 'nic (poza oknem)'}`, r: [r.x, r.y, r.width, r.height].map(Math.round) };
  }
  return { p: P[0], r: [r.x, r.y, r.width, r.height].map(Math.round) };
}

for (const [w, h] of OKNA) {
  const innerH = h, nazwa = `${w}x${h}`, dotyk = w < 1024;
  test(`mysz ${nazwa}: każde sterowanie dolnej strony odpowiada na klik`, { timeout: 600000 }, async (t) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce', hasTouch: dotyk, permissions: ['clipboard-read', 'clipboard-write'] });
    const p = await ctx.newPage(); const wyslane = [];
    await ctx.route((u) => !u.href.startsWith(BASE), (r) => { // atrapa: nic nie wychodzi na prawdziwy adres
      if (r.request().method() === 'POST') { wyslane.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); }
      return r.abort();
    });
    await p.goto(BASE); await p.waitForSelector('html[data-dol=gotowe]'); await p.evaluate(() => document.fonts.ready);
    await p.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; });
    await p.waitForTimeout(600);
    const klik = async (loc, { szeroko = true, w = null } = {}) => {
      const x = await loc.evaluate(punkty, { szeroko, w });
      if (x.brak) return x.brak;
      if (dotyk) await p.touchscreen.tap(...x.p); else await p.mouse.click(...x.p);
      await p.waitForTimeout(60);
      return null;
    };
    const zapis = async (kto, nazwy, f) => {
      const zle = [];
      for (const n of nazwy) { const b = await f(n); if (b) zle.push(`${n}: ${b}`); }
      await t.test(kto, () => assert.deepEqual(zle, []));
    };
    const stan = (k) => p.evaluate((k) => document.documentElement.dataset[k], k);

    // menu: „Jak działa” prowadzi do nagłówka tej części, nie na górę strony (do 0.9 celem był pierwszy akt rozdziału z przewijaniem, którego już nie ma)
    await zapis('menu: Jak działa', ['klik'], async () => {
      if (dotyk) { const b = await klik(p.locator('#menu summary')); if (b) return b; }
      const b = await klik(p.locator(`${dotyk ? '#menu' : '.indeks'} a[href="#jak"]`)); if (b) return b;
      // the page may glide there: wait until it stands still, at most three seconds
      for (let i = 0, y0 = -1; i < 15; i++) { await p.waitForTimeout(200); const y1 = await p.evaluate(() => scrollY); if (y1 === y0) break; y0 = y1; }
      const [y, gdzie, slowa] = await p.evaluate(() => { const h = document.getElementById('jak-h'), r = h.getBoundingClientRect(); let o = 1; for (let e = h; e; e = e.parentElement) o *= getComputedStyle(e).opacity; return [scrollY, location.hash, o > 0.99 && r.top >= 0 && r.bottom <= innerHeight]; });
      return y > innerH * 0.3 && gdzie === '#jak' && slowa ? null : `przewinięto o ${Math.round(y)} px, adres „${gdzie}”, nagłówek ${slowa ? 'widać' : 'nie stoi w oknie'}`;
    });
    // klawiatura: fokus w schowanym nagłówku pokazuje nagłówek, a strona stoi
    await zapis('nagłówek: fokus nie przewija strony', ['Tab'], async () => {
      await p.evaluate(() => { scrollTo({ top: document.getElementById('cennik').getBoundingClientRect().top + scrollY, behavior: 'instant' }); document.querySelector('.skip').focus({ preventScroll: true }); });
      await p.waitForTimeout(400); const y0 = await p.evaluate(() => scrollY);
      for (let i = 0; i < (dotyk ? 2 : 8); i++) {
        await p.keyboard.press('Tab'); await p.waitForTimeout(150);
        const [y, w, g] = await p.evaluate(() => { const e = document.activeElement; return [scrollY, e.textContent.trim().slice(0, 12), e.closest('.glowa') ? e.getBoundingClientRect().top : -1]; });
        if (Math.abs(y - y0) > 2 || g < -2) return `„${w}”: strona ${Math.round(y - y0)} px, odnośnik na ${Math.round(g)} px`;
      }
      return null;
    });
    // wybory: od ostatniego do pierwszego, żeby każdy klik coś zmieniał
    for (const g of await p.locator('[data-wybor]').evaluateAll((l) => l.map((x) => x.dataset.wybor))) {
      const w = await p.locator(`input[type=radio][name="${g}"]`).evaluateAll((l) => l.map((x) => x.value));
      await zapis(`wybór „${g}”`, w.reverse(), async (v) => {
        const b = await klik(p.locator(`label:has(input[name="${g}"][value="${v}"])`).first().locator(g === 'polecenie' ? '.tytul-kroku' : 'span').first());
        return b ?? ((await stan(g)) === v ? null : `po kliku wybrane jest „${await stan(g)}”`);
      });
    }
    // oś godzin: gdy sekcja stoi u góry okna, odpowiedź na klik (zdanie i pierwszy akapit) widać bez przewijania
    if (!dotyk) await zapis('naruszenie: odpowiedź w oknie', ['alarm', 'zakres', 'szkic', 'decyzja', 'stwierdzone'], async (v) => {
      await p.evaluate(() => scrollTo({ top: document.getElementById('naruszenie').getBoundingClientRect().top + scrollY, behavior: 'instant' }));
      const r = await p.locator(`label:has(input[name=zdarzenie][value=${v}]) time, label:has(input[name=zdarzenie][value=${v}]) span`).first().boundingBox();
      await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(60);
      const d = await p.evaluate((v) => document.querySelector(`#zd-${v} .dowod > p`).getBoundingClientRect().bottom, v);
      return d <= innerH ? null : `akapit kończy się ${Math.round(d - innerH)} px pod oknem`;
    });
    // trzy polecenia: klik w samo polecenie, w jego nazwę i w opis pokazuje jego wyjście na płycie; kopiowanie zostaje osobno
    const krok = (v, s) => p.locator(`[data-krok-polecenie="${v}"] ${s}`).first();
    for (const s of ['code[data-copy-src]', 'h3', ':scope > p'])
      await zapis(`polecenia: klik w ${s}`, ['check', 'porady', 'init'], async (v) => {
        const b = await klik(krok(v, s.replace(':scope > ', '')), { szeroko: false, w: '[data-krok-polecenie]' }); // na telefonie polecenie leży pod własnym „Kopiuj”: też wybiera
        return b ?? ((await p.locator(`#plyta-${v}`).isVisible()) && (await p.locator('.plyta-polecenie:visible').count()) === 1 ? null : `płyta pokazuje „${await stan('polecenie')}”`);
      });
    await zapis('polecenia: Kopiuj', ['init', 'porady', 'check'], async (v) => {
      const b = await klik(krok(v, '[data-copy]')); if (b) return b;
      const s = await p.evaluate(() => navigator.clipboard.readText());
      return s === `npx @stonekeep/cli ${v}` ? null : `w schowku „${s}”`;
    });
    // kliny: każdy zamknięty wiersz otwiera się od kliku w nazwę; wiersz raportu zostaje otwarty, reszta zamyka się drugim klikiem
    const n = await p.locator('.dol details:not(.zd) > summary').count();
    await zapis('kliny', [...Array(n).keys()], async (i) => {
      const s = p.locator('.dol details:not(.zd) > summary').nth(i), d = s.locator('..');
      if (!(await s.isVisible())) return null;
      const co = (await s.innerText()).trim().slice(0, 40), otw = () => d.evaluate((x) => x.open);
      if (await otw()) { if (await d.evaluate((x) => !!x.closest('[data-klin=raport]'))) return null; await klik(s); if (await otw()) return `${co}: nie zamyka się`; }
      const b = await klik(s); if (b) return `${co}: ${b}`;
      if (!(await otw())) return `${co}: nie otwiera się`;
      const tresc = await d.evaluate((x) => [...x.children].slice(1).some((c) => c.getBoundingClientRect().height > 20));
      if (!tresc) return `${co}: otwarty, ale treści nie ma`;
      if (!(await d.evaluate((x) => x.matches('.wiecej')))) await klik(s); // formularz zostaje otwarty na dalszą część
      return null;
    });
    // formularz: klik w pole daje fokus, klik w nazwę też; wybory i zgoda zmieniają się od kliku
    await zapis('formularz: pola', ['f-name', 'f-email', 'f-company', 'f-msg'], async (id) => {
      for (const s of [`#${id}`, `label[for="${id}"]`]) {
        await p.evaluate(() => document.activeElement?.blur());
        const b = await klik(p.locator(s), { szeroko: s[0] === '#' }); if (b) return `${s}: ${b}`;
        if ((await p.evaluate(() => document.activeElement?.id)) !== id) return `${s}: fokus ma ${await p.evaluate(() => document.activeElement?.id)}`;
      }
      return null;
    });
    for (const [co, s] of [['wielkość zespołu', 'input[name=size]'], ['zakres', '#scopeChips input']])
      await zapis(`formularz: ${co}`, (await p.locator(s).evaluateAll((l) => l.map((x) => x.value))).reverse(), async (v) => {
        const i = p.locator(`${s}[value="${v}"]`), b = await klik(p.locator(`label:has(${s.split(' ').pop()}[value="${v}"])`).locator('span'));
        return b ?? ((await i.isChecked()) ? null : 'klik nie wybiera');
      });
    await zapis('formularz: zgoda', ['kwadrat', 'zdanie'], async (co) => {
      const i = p.locator('#f-consent'), przed = await i.isChecked();
      const b = await klik(co === 'kwadrat' ? i : p.locator('.consent span').first(), { szeroko: false });
      return b ?? ((await i.isChecked()) !== przed ? null : 'klik nie zmienia zgody');
    });
    // błąd stoi pod swoim polem, pole ma znak, klik w „Umów demo” po poprawieniu wysyła (na atrapę)
    await zapis('formularz: błąd przy polu, wysłanie', ['cała droga'], async () => {
      await p.evaluate(() => { document.querySelector('#f-name').value = ''; document.querySelector('#f-email').value = ''; document.querySelector('#f-consent').checked = false; });
      const blisko = (id) => p.evaluate((id) => {
        const f = document.getElementById(id), k = (f.type === 'checkbox' ? f.closest('label') : f).getBoundingClientRect();
        const m = [...document.querySelectorAll('#demoForm .err, #formMsg')].find((x) => x.textContent.trim() && x.getClientRects().length && getComputedStyle(x).clipPath === 'none');
        if (!m) return 'komunikatu nie widać'; const r = m.getBoundingClientRect();
        if (r.top - k.bottom > 48 || r.top < k.bottom - 2 || Math.abs(r.left - k.left) > 48) return `komunikat ${Math.round(r.top - k.bottom)} px pod polem i ${Math.round(r.left - k.left)} px obok`;
        return f.getAttribute('aria-invalid') === 'true' ? null : 'pole bez aria-invalid';
      }, id);
      for (const [id, wpis] of [['f-name', 'Zmyślona Osoba'], ['f-email', 'osoba@example.test'], ['f-consent', null]]) {
        const b = await klik(p.locator('#demoSubmit')); if (b) return `Umów demo: ${b}`;
        const z = await blisko(id); if (z) return `${id}: ${z}`;
        if (wpis) { await klik(p.locator('#' + id), { szeroko: false }); await p.keyboard.type(wpis); } else await klik(p.locator('#f-consent'), { szeroko: false });
      }
      if (wyslane.length) return 'wysłano przed poprawieniem';
      await klik(p.locator('#demoSubmit')); await p.waitForTimeout(300);
      return wyslane.length === 1 && (await p.locator('#formDone').isVisible()) ? null : `wysłano ${wyslane.length} razy`;
    });
    await ctx.close();
  });
}
