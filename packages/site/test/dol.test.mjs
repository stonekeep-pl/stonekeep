// node --test testy/   (z folderu produkt)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const TU = join(SITE, 'dol', 'dane');
const J = (p) => JSON.parse(readFileSync(join(TU, p), 'utf8'));
const N = J('nagranie.json');
const terminal = J('terminal.json');
const sciezka = J('sciezka-pola.json');
const ktoCo = J('kto-co.json');
const naruszenie = J('naruszenie.json');
const granica = J('granica.json');
const formularz = J('formularz.json');
const zatw = J('zatwierdzone.json');

const CLI = process.env.STONEKEEP_CLI ?? join(SITE, '..', '..', 'v090', 'packages', 'cli', 'bin', 'stonekeep.js');
const czysc = (t) => t.replace(/[A-Z]:\\[^\s:]*?sk-nagranie-[^\\\s]+\\[^\\\s]+/g, '<katalog-projektu>');
const wszystkiePolecenia = [...terminal.polecenia, ...terminal.baza.polecenia];

test('nagranie pochodzi z 0.9.0, a polecenia lokalne nie łączyły się z siecią', () => {
  assert.equal(N.wersja, '0.9.0');
  const lokalne = N.kroki.filter((k) => k.probyPetliZwrotnej === 0);
  assert.ok(lokalne.length >= 15);
  for (const k of N.kroki) assert.equal(k.probyPolaczenOutside, 0, k.id);
});

test('wyjścia na stronie są dokładnie wyjściami z nagrania', () => {
  for (const p of wszystkiePolecenia)
    for (const sc of p.scenariusze) {
      const k = N.kroki.find((x) => x.id === sc.id);
      const out = czysc(k.stdout).replace(/\s+$/, '');
      const err = czysc(k.stderr).replace(/\s+$/, '');
      const zdane = sc.wyjscie.filter((l) => l.s === 'out').map((l) => l.t).join('\n');
      const zerr = sc.wyjscie.filter((l) => l.s === 'err').map((l) => l.t).join('\n');
      assert.equal(zdane, out, sc.id);
      assert.equal(zerr, err, sc.id);
      assert.equal(sc.kod, k.kod, sc.id);
    }
});

test('każde objaśnienie wskazuje istniejącą linię, a kod wyjścia ma znaczenie', () => {
  for (const p of wszystkiePolecenia) {
    assert.ok(p.czyta.length && p.zapisuje.length && p.nigdy.length && p.kody.length, p.id);
    for (const sc of p.scenariusze) {
      assert.ok(sc.objasnienia.length > 0, sc.id);
      for (const o of sc.objasnienia) assert.ok(sc.wyjscie[o.linia].t.includes(o.fragment), `${sc.id}: ${o.fragment}`);
      assert.ok(p.kody.some((k) => k.kod === sc.kod), `${p.id}: brak znaczenia kodu ${sc.kod} (${sc.id})`);
    }
  }
});

test('„zapisuje” zgadza się z listą plików przed i po', () => {
  const by = (id) => terminal.polecenia.find((p) => p.id === id).scenariusze;
  for (const id of ['porady', 'check']) for (const sc of by(id)) assert.deepEqual(sc.zmiany, { dodane: [], zmienione: [], usuniete: [] }, sc.id);
  assert.deepEqual(by('scan-dry')[0].zmiany.dodane, []);
  assert.deepEqual(by('scan')[0].zmiany.zmienione, ['stonekeep-datamap.json']);
  assert.equal(by('dokumenty')[0].zmiany.dodane.length, 12);
  assert.equal(by('dokumenty')[1].zmiany.dodane.length, 0);
  assert.ok(by('init')[0].zmiany.dodane.includes('.github/workflows/stonekeep.yml'));
  assert.ok(!by('init')[1].zmiany.dodane.includes('.github/workflows/stonekeep.yml'));
  assert.equal(by('init')[3].zmiany.dodane.length, 0);
});

test('trzy polecenia: kody 0, 1 i 2 mają nagranie', () => {
  const kody = new Set(terminal.polecenia.find((p) => p.id === 'check').scenariusze.map((s) => s.kod));
  assert.deepEqual([...kody].sort(), [0, 1, 2]);
});

test('ścieżka: cztery pola, każde z trzema etapami i własną prawdą', () => {
  assert.deepEqual(sciezka.pola.map((p) => p.id), ['users.pesel', 'users.email', 'users.full_name', 'orders.delivery_address']);
  for (const p of sciezka.pola) {
    for (const e of ['znajdz', 'wykonaj', 'slad']) assert.ok(p.etapy[e], p.id + e);
    assert.ok(p.etapy.wykonaj.kroki[0].wynik.maPole, p.id + ': pole jest w kopii');
    assert.ok(p.etapy.wykonaj.zmiana.kontrola, p.id + ': stan bazy po --apply zgadza się z opisem');
  }
  const pesel = sciezka.pola[0];
  assert.match(pesel.etapy.znajdz.wyjscia[0].linie.join('\n'), /FAIL/);
  const adres = sciezka.pola[3];
  assert.equal(adres.etapy.wykonaj.zmiana.po, null);
  assert.ok(sciezka.pola.slice(1).every((p) => p.etapy.znajdz.uwaga));
  assert.ok(pesel.etapy.slad.porada);
  assert.equal(sciezka.pola[1].etapy.slad.porada, null);
});

test('naruszenie: pięć zdarzeń, ryzyko zależy od PESEL', () => {
  assert.equal(naruszenie.zdarzenia.length, 5);
  const z = naruszenie.zdarzenia.find((x) => x.id === 'zakres').artefakt;
  assert.equal(z.wyciag.risk, 'high');
  assert.equal(z.wyciagBezPesel.risk, 'elevated');
  assert.equal(z.wyciag.records, 4160);
  assert.match(naruszenie.zdarzenia.find((x) => x.id === 'stwierdzone').artefakt.linie[0], /2026-12-19T09:05:00/);
  assert.equal(naruszenie.zdarzenia[0].artefakt, null);
});

test('granica: pięć operacji, lokalnie 0 prób połączenia', () => {
  assert.equal(granica.operacje.length, 5);
  assert.equal(granica.lokalnaKontrola.wynik, 0);
  for (const o of granica.operacje) assert.ok(o.dowod && (o.dowod.rodzaj === 'straz' || o.dowod.opis), o.id);
  assert.equal(granica.operacje.find((o) => o.id === 'ai-offline').przeplywy.length, 0);
});

test('kto co robi: osiem spraw, trzy poziomy i poziom dowodu każdej', () => {
  assert.equal(ktoCo.sprawy.length, 8);
  for (const s of ktoCo.sprawy) {
    assert.ok(s.poziomy.auto && s.poziomy.czlowiek && s.poziomy.poza, s.id);
    assert.ok(['nagranie', 'nagranie-cudze', 'opis'].includes(s.dowod.rodzaj), s.id);
  }
  const m = new Set(ktoCo.sprawy.map((s) => s.id));
  for (const v of Object.values(ktoCo.powiazania.sprawaDoOperacji)) assert.ok(v);
  for (const l of Object.values(ktoCo.powiazania.poleDoSprawy)) for (const s of l) assert.ok(m.has(s), s);
});

test('formularz: tylko wartości logiczne, wysłanie tylko po res.ok', () => {
  assert.match(formularz.wyslanie.wyzwalaWylacznie, /ok/);
  assert.ok(formularz.wyslanie.niewyzwalaja.some((x) => /honeypot/.test(x)));
});

// ---- teksty ----
const norm = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\{\{release\.current\}\}/g, '0.9.0').replace(/\s+/g, ' ');

test('zdania zatwierdzone występują na obecnej stronie', () => {
  const strona = norm(readFileSync(join(SITE, 'index.html'), 'utf8'));
  const brak = zatw.filter((z) => !strona.includes(norm(z)));
  assert.deepEqual(brak, []);
});

function csv(t) {
  const rows = []; let cur = []; let f = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',') { cur.push(f); f = ''; }
    else if (c === '\n') { cur.push(f); rows.push(cur); cur = []; f = ''; } else f += c;
  }
  return rows;
}
test('każde nowe zdanie jest w nowe-teksty.csv z dowodem i wersją', () => {
  const rows = csv(readFileSync(join(TU, 'nowe-teksty.csv'), 'utf8'));
  assert.deepEqual(rows[0], ['tekst', 'miejsce', 'powod', 'polecenie_dowodu', 'wersja', 'strona']);
  const nowe = new Set();
  for (const r of rows.slice(1)) {
    assert.equal(r.length, 6);
    assert.ok(r.every((x) => x.length > 0), r[0]);
    assert.ok(['home', 'sprawdz-projekt', 'home, sprawdz-projekt'].includes(r[5]), r[0]);
    assert.ok(['0.9.0', 'w następnej wersji'].includes(r[4]), r[0]);
    nowe.add(r[0]);
  }
  // zdania fragmentów pilnuje osobny test niżej; surowe dane (dol/dane/*.json) są materiałem do pliku claims
});

test('objaśnienia po linii są zapisane w nowe-teksty.csv (zbiorczy wpis z dowodem)', () => {
  const rows = csv(readFileSync(join(TU, 'nowe-teksty.csv'), 'utf8'));
  assert.ok(rows.some((r) => r[1] === 'terminal: objaśnienia po linii'), 'brak wpisów zbiorczych');
});

test('stan.js i app.js nie mają pamięci trwałej ani sieci', () => {
  for (const f of ['dol.js', 'stan.js', 'klin.js', 'wybory.js', 'polecenia.js', 'formularz.js', 'slady.js']) {
    const src = readFileSync(join(SITE, 'dol', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /localStorage|sessionStorage|document\.cookie|indexedDB|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/, f);
  }
});

test('odtworzenie: skrypt z danych tworzy projekt i daje to samo wyjście co nagranie', () => {
  if (!existsSync(CLI)) return; // bez zbudowanego CLI 0.9.0 ten test jest pominięty
  const d = mkdtempSync(join(tmpdir(), 'sk-odtworz-'));
  try {
    const sh = join(d, 'odtworz.sh');
    writeFileSync(sh, terminal.projekt.odtworz.bash.replace(/^# printf/m, '# printf'));
    const r = spawnSync('bash', [sh], { cwd: d, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const p = join(d, 'sklep-demo');
    const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: p, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NO_COLOR: '1' } });
    const rec = (id) => N.kroki.find((k) => k.id === id);
    const a = run('scan', '--dry-run');
    assert.equal(a.stdout, rec('scan-dry').stdout);
    run('init');
    run('check');
    writeFileSync(join(p, 'migrations', '002_pesel.sql'), terminal.projekt.pliki[2].tresc);
    const c = run('check');
    assert.equal(c.status, 1);
    assert.equal(c.stdout, rec('check-fail').stdout);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ================= stan.js =================
import { utworzStan, podpowiedzi, odcisk } from '../dol/stan.js';

const pow = JSON.parse(readFileSync(join(TU, 'kto-co.json'), 'utf8')).powiazania;

test('stan początkowy to users.pesel / znajdz', () => {
  const s = utworzStan().pobierz();
  assert.equal(s.pole, 'users.pesel'); assert.equal(s.etap, 'znajdz'); assert.deepEqual(s.slady, []);
});
test('odrzuca nieznane klucze i wartości', () => {
  const s = utworzStan();
  assert.throws(() => s.ustaw('pole', 'users.haslo'), RangeError);
  assert.throws(() => s.ustaw('nic', 'x'), RangeError);
  assert.throws(() => s.ustaw('pole', '__proto__'), RangeError);
  assert.throws(() => s.ustaw('pole', 'users.email', { zrodlo: 'x' }), RangeError);
});
test('wybór użytkownika zostawia ślad, powiązanie nie, i nie nadpisuje wyboru', () => {
  const s = utworzStan();
  assert.equal(s.ustaw('sprawa', 'baza', { zrodlo: 'powiazanie' }), true);
  assert.deepEqual(s.pobierz().slady, []);
  s.ustaw('sprawa', 'stripe');
  assert.equal(s.ustaw('sprawa', 'faktury', { zrodlo: 'powiazanie' }), false);
  assert.equal(s.pobierz().sprawa, 'stripe');
  s.ustaw('sprawa', 'stripe');
  assert.equal(s.pobierz().slady.length, 1);
});
test('zdarzenia: nasłuch, subskrypcja i zdarzenie na elemencie', () => {
  const cel = new EventTarget(); const got = []; const got2 = [];
  const s = utworzStan({ cel });
  s.nasluchuj((e) => got.push(e.detail.klucz));
  cel.addEventListener('stonekeep:stan', (e) => got2.push(e.detail.wartosc));
  const off = s.subskrybuj((d) => got.push('sub:' + d.klucz));
  s.ustaw('etap', 'wykonaj');
  assert.deepEqual(got, ['etap', 'sub:etap']); assert.deepEqual(got2, ['wykonaj']);
  off(); s.ustaw('etap', 'slad'); assert.equal(got.length, 3);
});
test('stan jest zamrożony: zewnętrzna zmiana nie wpływa na pamięć', () => {
  const s = utworzStan(); const k = s.pobierz();
  assert.throws(() => { 'use strict'; k.pole = 'x'; }, TypeError);
  assert.throws(() => k.slady.push(1), TypeError);
});
test('formularz przyjmuje tylko wartości logiczne', () => {
  const s = utworzStan();
  assert.throws(() => s.ustawFormularz({ imie: 'Jan Kowalski' }), TypeError);
  assert.throws(() => s.ustawFormularz({ email: 1 }), TypeError);
  assert.throws(() => s.ustawFormularz({ zakres: ['dowolny tekst'] }), TypeError);
  assert.throws(() => s.ustawFormularz({ haslo: true }), RangeError);
  assert.throws(() => s.ustawFormularz({ wyslano: true }), RangeError);
  s.ustawFormularz({ imie: true, email: true, zakres: ['wycieki', 'wycieki'] });
  assert.deepEqual(s.odcisk(), ['p-imie', 'p-email', 'p-zakres-wycieki']);
  assert.equal(JSON.stringify(s.pobierz()).includes('Kowalski'), false);
});
test('odcisk nie zależy od treści, tylko od wartości logicznych', () => {
  assert.deepEqual(odcisk({ imie: false, email: false, firma: false, zespol: true, wiadomosc: false, zgoda: false, zakres: [], wyslano: false }), ['p-zespol']);
});
test('wysłanie liczy się tylko po potwierdzeniu (true), raz', () => {
  const s = utworzStan();
  for (const v of [false, undefined, null, 'ok', 1, {}]) assert.equal(s.potwierdzWyslanie(v), false);
  assert.equal(s.pobierz().formularz.wyslano, false);
  assert.equal(s.potwierdzWyslanie(true), true); assert.equal(s.potwierdzWyslanie(true), false);
  assert.deepEqual(s.odcisk(), ['p-wyslano']);
});
test('podpowiedzi: etap prowadzi do sprawy, adres do faktur, polecenie z etapu', () => {
  const s = utworzStan();
  s.ustaw('pole', 'orders.delivery_address'); s.ustaw('etap', 'wykonaj');
  let p = podpowiedzi(s.pobierz(), pow);
  assert.equal(p.sprawa, 'faktury'); assert.equal(p.operacja, 'baza'); assert.equal(p.polecenie, 'delete-plan');
  s.ustaw('pole', 'users.email');
  p = podpowiedzi(s.pobierz(), pow);
  assert.equal(p.sprawa, 'baza');
  assert.equal(p.naruszenie.kategoria, 'contact');
});
test('reset czyści wszystko', () => {
  const s = utworzStan(); s.ustaw('pole', 'users.email'); s.ustawFormularz({ zgoda: true }); s.reset();
  const k = s.pobierz(); assert.equal(k.pole, 'users.pesel'); assert.deepEqual(k.slady, []); assert.deepEqual(s.odcisk(), []);
});

// ---- umowa fragmentów z atrybutami i budżet skryptu ----
import { gzipSync } from 'node:zlib';
import { readdirSync } from 'node:fs';
import * as ST from '../dol/stan.js';

test('budżet: skrypty dolnej strony razem ≤ 22 KB gzip', () => {
  const dir = join(SITE, 'dol');
  const pliki = readdirSync(dir).filter((f) => f.endsWith('.js'));
  const gz = pliki.reduce((s, f) => s + gzipSync(readFileSync(join(dir, f))).length, 0);
  assert.ok(gz <= 22 * 1024, `gzip ${gz} B`);
});

test('fragmenty: wartości radiów i paneli należą do list w stan.js', () => {
  const lista = { pole: ST.POLA, etap: ST.ETAPY, sprawa: ST.SPRAWY, zdarzenie: ST.ZDARZENIA, operacja: ST.OPERACJE, polecenie: ST.POLECENIA };
  const dir = join(TU, 'fragmenty');
  let ile = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.html'))) {
    const t = readFileSync(join(dir, f), 'utf8');
    for (const m of t.matchAll(/data-(?:panel|opcja|slad)="([a-z]+):([^"]+)"/g)) {
      ile++;
      assert.ok(lista[m[1]]?.includes(m[2]), `${f}: ${m[1]}:${m[2]}`);
    }
    for (const m of t.matchAll(/<input type="radio" name="([a-z]+)" value="([^"]+)"/g)) assert.ok(lista[m[1]]?.includes(m[2]), `${f}: radio ${m[1]}=${m[2]}`);
  }
  assert.ok(ile > 60);
});

test('fragmenty zawierają wyjścia z nagrania dosłownie (jako tekst HTML)', () => {
  const t = readFileSync(join(TU, 'fragmenty', 'ref-polecenia.html'), 'utf8').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  for (const l of N.kroki.find((k) => k.id === 'check-fail').stdout.split('\n').filter(Boolean)) assert.ok(t.includes(l.trim()), l);
});

test('powiazania.js zgadza się z kto-co.json i formularz.json', async () => {
  const m = await import('../dol/powiazania.js');
  assert.deepEqual(m.POWIAZANIA, ktoCo.powiazania);
  assert.deepEqual(m.ZAKRES_Z_SLADOW, formularz.podpowiedzi.sladDoZakresu);
});

// ---- zdania dla właściciela sklepu: tylko to, co zatwierdzone lub nowe z dowodem ----
test('kto co robi: trzy poziomy każdej sprawy to dosłownie zdania tabeli z index.html', () => {
  const strona = readFileSync(join(SITE, 'index.html'), 'utf8');
  const tb = strona.slice(strona.indexOf('<table class="modes">'), strona.indexOf('</table>', strona.indexOf('<table class="modes">')));
  const wiersze = [...tb.matchAll(/<tr>\s*<th scope="row">([\s\S]*?)<\/th>([\s\S]*?)<\/tr>/g)].map((m) => [norm(m[1]).trim(), [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => norm(c[1]).trim())]);
  assert.equal(wiersze.length, 8);
  for (const [i, [nazwa, td]] of wiersze.entries()) {
    const s = ktoCo.sprawy[i];
    assert.equal(norm(s.nazwa).trim(), nazwa);
    assert.deepEqual([s.poziomy.auto, s.poziomy.czlowiek, s.poziomy.poza].map((x) => norm(x).trim()), td, s.id);
  }
  const frag = norm(readFileSync(join(TU, 'fragmenty', 'kto-co.html'), 'utf8'));
  for (const [, td] of wiersze) for (const x of td) assert.ok(frag.includes(x), x);
  assert.ok(!ktoCo.sprawy.some((s) => s.lacza), 'łączniki między poziomami zostały usunięte');
});

test('fragmenty nie niosą dowodów dla nas ani zdań powtarzających tekst obok', () => {
  const dir = join(TU, 'fragmenty');
  const wszystko = readdirSync(dir).filter((f) => f.endsWith('.html')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  for (const zakazane of ['Lokalna kontrola', 'Dowód:', 'zapisie straży', 'Próby połączenia', 'straż', 'Po stronie człowieka', 'Zostaje po tym kroku']) assert.ok(!wszystko.includes(zakazane), zakazane);
  for (const id of ['alarm', 'stwierdzone', 'decyzja']) assert.equal(readFileSync(join(dir, `naruszenie-${id}.html`), 'utf8').trim(), '', 'bez polskiej linii szkicu nie ma prawej kolumny');
  const szkic = norm(N.zgloszenie).replace(/\*\*/g, '');
  for (const id of ['zakres', 'szkic']) {
    const h = readFileSync(join(dir, `naruszenie-${id}.html`), 'utf8');
    assert.match(h, /<p class="plik">Ze szkicu zgłoszenia<\/p>/);
    const linia = norm(h.match(/<p class="art">([\s\S]*?)<\/p>/)[1]).trim();
    assert.doesNotMatch(linia, /[*#`]|\d{4}-\d{2}-\d{2}|T\d\d:/, id);
    assert.ok(szkic.includes(linia), `${id}: linia nie pochodzi ze szkicu`);
    assert.equal((h.match(/class="art"/g) ?? []).length, 1);
  }
});

test('każde zdanie fragmentów (4+ słów, poza zapisem wyjść) jest zatwierdzone, nowe z CSV albo z nagrania', () => {
  const rows = csv(readFileSync(join(TU, 'nowe-teksty.csv'), 'utf8')).slice(1).map((r) => norm(r[0]).trim());
  const znane = [...rows, ...zatw.map((z) => norm(z).trim())];
  const nagr = norm(N.zgloszenie.replace(/\*\*/g, '') + JSON.stringify(N) + Object.values(N.rodo).join('\n') + N.zgloszenie + JSON.stringify(terminal) + JSON.stringify(sciezka));
  const dir = join(TU, 'fragmenty');
  const luki = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.html'))) {
    const t = readFileSync(join(dir, f), 'utf8').replace(/<(pre|code)[\s\S]*?<\/\1>/g, ' ').replace(/<(?:b|h[1-6]|p|li|span|small|summary|dt|dd|i)[^>]*>/g, '\n');
    for (const c of t.split(/<[^>]+>|\n/).map((x) => norm(x).trim()).filter((x) => x.split(' ').length >= 4 && !x.split(/,\s*/).every((w) => /^[\w./-]+$/.test(w)))) if (!znane.some((k) => k.includes(c) || c.includes(k)) && !nagr.includes(c)) luki.push(`${f}: ${c.slice(0, 80)}`);
  }
  assert.deepEqual(luki, []);
});

test('nowe-teksty.csv zawiera tylko to, co naprawdę stoi we fragmentach (albo zbiorczy wpis objaśnień)', () => {
  const dir = join(TU, 'fragmenty');
  const frag = norm(readdirSync(dir).filter((f) => f.endsWith('.html')).map((f) => readFileSync(join(dir, f), 'utf8')).join(' '));
  const obce = csv(readFileSync(join(TU, 'nowe-teksty.csv'), 'utf8')).slice(1).filter((r) => r[1] !== 'terminal: objaśnienia po linii' && !frag.includes(norm(r[0]).trim()));
  assert.deepEqual(obce.map((r) => r[0]), []);
});

test('strona główna: tylko trzy polecenia, po jednym nagraniu i najwyżej czterech objaśnieniach; reszta w referencji', () => {
  const dir = join(TU, 'fragmenty');
  const plyta = readFileSync(join(dir, 'polecenia-plyta.html'), 'utf8');
  assert.equal((plyta.match(/class="plyta-polecenie"/g) ?? []).length, 3);
  assert.equal((plyta.match(/data-scenariusz=/g) ?? []).length, 3);
  assert.ok(!plyta.includes('data-objasnienie'), 'objaśnienia tylko w referencji');
  for (const blok of plyta.split('class="plyta-polecenie"').slice(1)) { const n = (blok.match(/class="l[ "]/g) ?? []).length; assert.ok(n >= 1 && n + 1 <= 15, `płyta: ${n} linii`); assert.match(blok, /Skrót wyjścia/); }
  for (const id of ['init', 'porady', 'check']) {
    const s = readFileSync(join(dir, `polecenia-skutki-${id}.html`), 'utf8');
    assert.match(s, new RegExp(`^<div class="skutki-polecenia" id="skutki-${id}" data-panel="polecenie:${id}">`));
    assert.equal((s.match(/<dt>/g) ?? []).length, 3, 'dokładnie trzy linie');
    assert.ok(!/Pojawiają|Kody wyjścia|<ul>/.test(s));
  }
  const ref = readFileSync(join(dir, 'ref-polecenia.html'), 'utf8');
  const wszystkie = [...terminal.polecenia, ...terminal.baza.polecenia];
  assert.equal(wszystkie.length, 10);
  assert.equal((ref.match(/class="klinowy ref-polecenie"/g) ?? []).length, 10);
  assert.equal((ref.match(/class="scenariusz"/g) ?? []).length, wszystkie.reduce((s, p) => s + p.scenariusze.length, 0));
  assert.equal(readFileSync(join(dir, 'slady.html'), 'utf8').trim(), '', 'ślady bez nagłówka i listy');
  const sc = readFileSync(join(dir, 'sciezka.html'), 'utf8');
  assert.equal((sc.match(/class="pasmo"/g) ?? []).length, 12, 'jedna linia na etap dla czterech pól');
});

test('skutki poleceń: zdania kończą się kropką, dwa zdania nie są sklejone bez znaku', () => {
  const dir = join(TU, 'fragmenty');
  const nazwy = readdirSync(dir).filter((f) => f.startsWith('polecenia-skutki-'));
  const WLASNE = new Set(['SQL', 'CI', 'AI', 'API', 'PostgreSQL', 'Auth0', 'Stripe', 'Schema', 'TypeORM', 'OpenAPI', 'Mailchimp', 'GitHub', 'GitLab', 'Ty', 'Actions', 'TODO', 'Polsce', 'UTC']);
  const zle = [];
  for (const f of nazwy) {
    const t = readFileSync(join(dir, f), 'utf8').replace(/<(pre|code)[\s\S]*?<\/\1>/g, ' ');
    for (const c of t.split(/<[^>]+>/).map((x) => norm(x).trim()).filter(Boolean)) {
      for (const m of c.matchAll(/[a-ząćęłńóśźż)]\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-Za-ząćęłńóśźż0-9]+)/g)) if (!WLASNE.has(m[1])) zle.push(`${f}: …${c.slice(Math.max(0, m.index - 20), m.index + 25)}`);
    }
    for (const m of t.matchAll(/<(?:dd|li|p)[^>]*>([^<]{25,})<\/(?:dd|li|p)>/g)) {
      const x = norm(m[1]).trim();
      if (x.split(' ').length >= 5 && !/[.!?:…)]$/.test(x) && !/^[\w./-]+(, [\w./-]+)+$/.test(x) && !/^(Kod|Ze szkicu|Skrót)/.test(x)) zle.push(`${f}: bez znaku na końcu: ${x.slice(-40)}`);
    }
  }
  assert.deepEqual(zle, []);
});

test('płyta: skrót init i porady ma najwyżej 3 linie, każda do 54 znaków, i podpis „Skrót”; linie są dosłowne z nagrania', () => {
  const plyta = readFileSync(join(TU, 'fragmenty', 'polecenia-plyta.html'), 'utf8');
  const bloki = Object.fromEntries(plyta.split('class="plyta-polecenie"').slice(1).map((b) => [b.match(/id="plyta-([a-z]+)"/)?.[1] ?? b.match(/data-panel="polecenie:([a-z]+)"/)[1], b]));
  for (const [id, sc] of [['init', 'init'], ['porady', 'porady-1'], ['check', 'check-fail']]) {
    const b = bloki[id] ?? Object.values(bloki).find((x) => x.includes(`polecenie:${id}`));
    const linie = [...b.matchAll(/<span class="l[^"]*" data-l="\d+"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => norm(m[1]).replace(/\s+$/, ''));
    assert.ok(linie.length >= 1 && linie.length <= (id === 'check' ? 2 : 3), `${id}: ${linie.length} linii`);
    if (id !== 'check') for (const l of linie) assert.ok(l.length <= 54, `${id}: linia ma ${l.length} znaków: ${l}`);
    assert.match(b, /Skrót wyjścia/);
    const zr = terminal.polecenia.find((p) => p.id === id).scenariusze.find((s) => s.id === sc).wyjscie.map((l) => norm(l.t).replace(/\s+$/, ''));
    for (const l of linie) assert.ok(zr.includes(l), `${id}: linia spoza nagrania: ${l}`);
  }
});
