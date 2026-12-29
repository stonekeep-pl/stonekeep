// proba-krok-po-kroku.html shows one real run of the demo (28.12.2026; until that evening it stood on the home page). These tests hold its numbers together: the rows of the first table,
// the lines before and after and the answers of the protocol must say the same thing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, render } from '../render.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const proba = readFileSync(new URL('../strony/proba.html', import.meta.url), 'utf8');
const css = ['baza', 'proba'].map((f) => readFileSync(new URL(`../${f}.css`, import.meta.url), 'utf8')).join('\n');
const js = readFileSync(new URL('../baza.js', import.meta.url), 'utf8');
const arkusz = proba.slice(proba.indexOf('<fieldset class="arkusz">'), proba.indexOf('</fieldset>'));
const wiersze = [...arkusz.matchAll(/<tr(?: class="([uz])")?><td class="s"[^>]*><span>[^<]*<\/span><\/td><th scope="row"><span><u>(\w+)</g)].map(
  ([, stan = '', tabela]) => ({ stan, tabela }),
);
const ile = (f) => wiersze.filter(f).length;

test('the first table holds the whole database: 26 rows, 11 gone, 2 changed, 13 the same', () => {
  assert.equal(wiersze.length, 26);
  assert.equal(ile((w) => w.stan === 'u'), 11);
  assert.equal(ile((w) => w.stan === 'z'), 2);
  assert.equal(new Set(wiersze.filter((w) => w.stan === 'u').map((w) => w.tabela)).size, 6);
  for (const [widok, n] of [['przed', 26], ['po', 15], ['roznice', 13]])
    assert.match(arkusz, new RegExp(`<label for="w-${widok}">.+? <b>${n}</b></label>`));
});

test('the lines before and after are the 13 changed rows of the first table', () => {
  const zapis = proba.slice(proba.indexOf('id="roznice"'), proba.indexOf('id="polecenia" aria'));
  let tabela = '';
  const linie = [...zapis.matchAll(/<tr>(?:<th scope="rowgroup"[^>]*>(\w+)<[\s\S]*?<\/th>)?<td>.*?<\/td><td( class="usu")?>/g)].map(([, t, usu]) => {
    tabela = t ?? tabela;
    return `${tabela} ${usu ? 'u' : 'z'}`;
  });
  assert.equal(linie.length, 13);
  assert.deepEqual(linie.sort(), wiersze.filter((w) => w.stan).map((w) => `${w.tabela} ${w.stan}`).sort());
});

test('the protocol repeats these numbers, leads to the proofs and says that it is an example and a trial', () => {
  const kartka = proba.slice(proba.indexOf('<article class="kartka protokol"'), proba.indexOf('</article>'));
  for (const s of ['PRZYKŁAD, dane wymyślone', 'Z bazy próbnej, odtworzonej z kopii zapasowej', '9 tabel, 26 wierszy', '11 wierszy tej osoby z 6 tabel. Zmieniono 2 wiersze', '13 różnic', '4 wiersze w 4 tabelach', 'To nie jest niezależny audyt', 'Nie jest oceną prawną'])
    assert.ok(kartka.replace(/&nbsp;/g, ' ').includes(s), s);
  // the four figures: gone, changed, outside the plan, kept; and twelve answers
  assert.deepEqual([...kartka.slice(kartka.indexOf('class="liczby"')).matchAll(/<p><b>(\d+)<\/b>/g)].map((m) => Number(m[1])), [11, 2, 0, 1]);
  assert.equal(kartka.match(/<th scope="row">/g).length, 12);
  const litery = [...kartka.matchAll(/<a href="#(dowod-[ab])" aria-label="Dowód ([AB]): [^"]+">([AB])</g)];
  assert.deepEqual(litery.map((l) => l[3]).join(''), 'BBBA');
  for (const [, id, a, b] of litery) {
    assert.equal(a, b);
    assert.equal(proba.split(`id="${id}"`).length, 2, id);
  }
});

test('one heading in each state of the page; a shared link asks a question and names no fine', () => {
  // the title of the window comes from the list of tags (28.12.2026): the name first, then what is done
  assert.match(html, /<title>Stonekeep: test usunięcia danych osobowych na kopii bazy<\/title>/);
  const cfg = loadConfig(fileURLToPath(new URL('..', import.meta.url)));
  for (const show of [true, false]) {
    const strona = render(html, { ...cfg, fine: { show } });
    assert.equal(strona.match(/<h1[ >]/g).length, 1);
    assert.match(strona, /property="og:title" content="Stonekeep: klient prosi o usunięcie danych\. Gdzie one są\?"/);
    assert.doesNotMatch(strona.slice(0, strona.indexOf('</head>')), /(?<!\p{L})kar(?:a|y|ę|ą)(?!\p{L})/iu);
  }
});

test('the maker is one man: "ja", never "nasz"; his name stands only where he answers for something', () => {
  const tekst = `${html} ${proba}`.replace(/<article class="kartka protokol"[\s\S]*?<\/article>|<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace('naszych klientów?', '').replace('naszym przykładzie', '');
  assert.doesNotMatch(tekst, /(?<![\p{L}])(?:nasz\p{L}*|nam|my)(?![\p{L}])/iu);
  assert.equal(html.split('<b>{{founder.name}}</b>').length, 2);
  // above "Kto za tym stoi" the name stands once: beside the price, where the seller has to be named
  const cena = html.match(/<p class="zapowiedz">[\s\S]*?<\/p>/)[0];
  assert.match(cena, /Sprzedawca: \{\{founder\.name\}\}, <a href="mailto:kontakt@stonekeep\.pl">kontakt@stonekeep\.pl<\/a>\. Firma nie jest jeszcze zarejestrowana\./);
  assert.doesNotMatch(html.slice(0, html.indexOf('id="kto"')).replace(cena, cena.replace('{{founder.name}}', '')), /founder\.|company\./);
  // 0.9.0 went out without the trials on databases with hidden traps: the page may promise them only from 0.10.0 on
  assert.match(html, /Od wersji 0\.10\.0 program musi przed wydaniem przejść testy programu na prawdziwych bazach i na bazach z ukrytymi pułapkami\./);
  // he studies, but the university has no part in the project: said beside the name, and nothing of it in the structured data
  const strona = render(html, loadConfig(fileURLToPath(new URL('..', import.meta.url))));
  assert.match(strona, /Student Politechniki Warszawskiej, kierunek Cyberbezpieczeństwo<\/p>\s*<p>Stonekeep to mój własny projekt\. Uczelnia go nie prowadzi\./);
  assert.doesNotMatch(strona.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/)[0], /Politechnik|Student|alumniOf|affiliation/);
});

test('the paid work says what it waits for, in the same words everywhere, and nobody promises an hour', () => {
  // the condition stood in three wordings until 29.12.2026
  const strona = render(html, loadConfig(fileURLToPath(new URL('..', import.meta.url)))).replace(/&nbsp;|\u00a0/g, ' ');
  assert.equal(strona.split('Płatne testy usunięcia danych zacznę po wydaniu wersji 0.10.0 i rejestracji firmy.').length, 3);
  assert.doesNotMatch(strona, /zlecenia przyjmę|zleceń jeszcze nie przyjmuję|po zarejestrowaniu firmy/);
  assert.match(html, /nie oferta w rozumieniu Kodeksu cywilnego/);
  const start = html.slice(html.indexOf('id="zaczac"'), html.indexOf('</section>', html.indexOf('id="zaczac"'))).replace(/<[^>]+>/g, '');
  assert.match(start, /ktoś, kto odtworzy kopię, programista, który zna aplikację, i osoba, która zatwierdzi plan, inna niż ta, która usuwa\. Ile godzin to zajmie, jeszcze nie wiem/);
  assert.doesNotMatch(html, /\d+ godzin/);
});

test('the form chooses nothing beforehand and asks what it is about', () => {
  const form = html.slice(html.indexOf('<form id="demoForm"'), html.indexOf('</form>'));
  assert.doesNotMatch(form, /\schecked|\sselected|type="checkbox"/);
  assert.match(form, /<label for="f-msg">O co chodzi\? /);
});

test('Celina stands in the first table and in the restored copy with the same four rows', () => {
  const pierwsza = arkusz.slice(arkusz.indexOf('id="w-celina"'), arkusz.indexOf('id="w-towary"'));
  const kopia = proba.slice(proba.indexOf('Baza odtworzona z kopii: <b>4 wiersze</b>'), proba.indexOf('id="porownanie"'));
  const tabele = (s) => [...s.matchAll(/<th scope="row">(?:<span>)?(?:<u>)?(\w+)</g)].map((m) => m[1]);
  assert.deepEqual(tabele(pierwsza), ['users', 'addresses', 'login_events', 'support_tickets']);
  assert.deepEqual(tabele(kopia), tabele(pierwsza));
});

test('the page warns about deletion in the published version while the next one is pending', () => {
  assert.match(html, /<!--if:release\.pending-->[\s\S]*?nie ma jeszcze w npm[\s\S]*?GHSA-xcqr-f4x9-fp5q[\s\S]*?<!--\/if:release\.pending-->/);
});

test('no promises that cannot be shown, no price, no long dash, nothing from outside', () => {
  // one sentence says that there is NO certificate; it stands once, and only it is taken out before the search
  const zaprzeczenie = 'W żadnym przypadku nie ma porady prawnej, certyfikatu, niezależnego audytu ani czyszczenia kopii zapasowych.';
  assert.equal(html.split(zaprzeczenie).length, 2);
  const tekst = `${html} ${proba}`.replace(zaprzeczenie, ' ').replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ');
  for (const zle of [/—|–/, /zgodn[aey] z RODO/i, /certyfik/i, /zaufali/i, /lider/i, /\d\s*zł/, /gwarantujemy/i]) assert.doesNotMatch(tekst, zle);
  assert.doesNotMatch(css, /@import|url\(|@font-face|animation/);
  assert.doesNotMatch(html, /<(?:script|img|link rel="stylesheet")[^>]+(?:src|href)="https?:/);
  assert.equal([...js.matchAll(/fetch\(/g)].length, 1);
});

test('the first screen says what is offered, without the words that nobody understood', () => {
  // 28.12.2026: first-time readers stopped at "ankieta", at the invented people and at "Dowód". Above the price none of
  // it stands without being explained
  const gora = html.slice(html.indexOf('<section class="czesc wejscie"'), html.indexOf('id="cena"'));
  const slowa = gora.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.doesNotMatch(slowa, /\b(?:Anna|Bogdan|Celina)\b|Dowód|pg_dump|\bdiff\b/);
  const ekran = gora.slice(0, gora.indexOf('</section>'));
  assert.doesNotMatch(ekran.replace(/<!--[\s\S]*?-->/g, ''), /ankiet|protok|PostgreSQL/i);
  assert.ok(ekran.match(/<p class="lead">([^<]+)</)[1].split(/\s+/).length <= 40);
  // the copy holds real data: nothing on the site may say that it does not
  assert.doesNotMatch(`${html} ${proba}`, /nie na prawdziwych danych|bez prawdziwych danych/i);
});

test('no note to ourselves with the path of a working file goes out', () => {
  assert.doesNotMatch(html, /Zespol\/|krytyka\/|Prawo\/|Marketing\//);
});

test('the first block: two numbers that the public list adds up to, their limits beside them, the way out right under them; config.js takes it off; no fine anywhere else', () => {
  // the sum of all fines and one that a small firm can picture as its own, each with its limits beside it
  const cfg = loadConfig(fileURLToPath(new URL('..', import.meta.url)));
  const czysto = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/&nbsp;|\u00a0/g, ' ');
  const slowa = (s) => czysto(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,:)])/g, '$1');
  const oKarze = /(?<!\p{L})kar(?:a|y|ę|ą|om|ami|ach|ze|ne|nych)(?!\p{L})|(?<!\p{L})grzywn|59 437/iu;
  const zl = (gr) => `${String(gr / 100n).replace(/\B(?=(\d{3})+$)/g, ' ')},${String(gr % 100n).padStart(2, '0')} zł`;
  // every sum is added up again from the list that anybody can download
  const [glowka, ...wiersze] = readFileSync(new URL('../kary-uodo-2019-2025.csv', import.meta.url), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((w) => w.split(';'));
  assert.deepEqual(glowka, ['Data decyzji', 'Sygnatura', 'Numer kary w decyzji', 'Kwota w zł', 'Stan na 28.12.2026', 'Źródło kwoty']);
  const gr = (w) => { assert.match(w[3], /^\d+,\d\d$/); return BigInt(w[3].replace(',', '')); };
  const suma = (r) => r.reduce((a, w) => a + gr(w), 0n);
  for (const w of wiersze) { assert.equal(w.length, 6); assert.match(w[5], /^https:\/\/(?:orzeczenia\.|bip\.)?uodo\.gov\.pl\//); assert.match(w[4], /^(?:prawomocna|nieprawomocna|nieustalony)$/); assert.ok(w[0] >= '2019-04-25' && w[0] <= '2025-12-29'); }
  const jest = render(html, { ...cfg, fine: { show: true } });
  const pierwsza = jest.indexOf('<section', jest.indexOf('<main'));
  assert.ok(jest.startsWith('<section class="kara"', pierwsza));
  const blok = jest.slice(pierwsza, jest.indexOf('</section>', pierwsza) + 10), t = slowa(blok);
  assert.match(blok, /^<section class="kara"[^>]* data-nosnippet>/, 'a search result never shows the amount without its limits');
  assert.equal(new Set(wiersze.map((w) => w[1])).size, 106); assert.ok(t.includes(`Suma ${wiersze.length} kar nałożonych przez UODO za naruszenia RODO w latach 2019 do 2025 ${zl(suma(wiersze))}`), t.slice(0, 160));
  assert.ok(t.includes(`Jako prawomocne potwierdziłem ${zl(suma(wiersze.filter((w) => w[4] === 'prawomocna')))}, reszta może się zmienić.`));
  const trzy = [...wiersze].sort((a, b) => (gr(b) > gr(a) ? 1 : -1)).slice(0, 3);
  assert.ok(t.includes(`Trzy największe, dla banku, sieci restauracji i sprzedawcy energii, to ${(Number((suma(trzy) * 1000n + suma(wiersze) / 2n) / suma(wiersze)) / 10).toString().replace('.', ',')} % kwoty`));
  const nakazy = [['DOKE.561.2.2024', 'doke_561_2', '25 255 zł'], ['DOKE.561.18.2023', 'doke_561_18', '23 580 zł'], ['DKE.561.15.2021', 'dke_561_15', '9139 zł']];
  for (const [syg, link, kwota] of nakazy) { const w = wiersze.find((x) => x[1] === syg); assert.equal(w[4], 'prawomocna'); assert.equal(zl(gr(w)).replace(',00', '').replace('9 139', '9139'), kwota); assert.ok(t.includes(kwota) && blok.includes(w[5]) && w[5].includes(link)); }
  const razem = suma(wiersze.filter((w) => nakazy.some((n) => n[0] === w[1]))); assert.equal(razem, 5797400n); assert.ok(t.includes('Trzy kary za niewykonanie nakazu usunięcia to razem 57 974 zł, około 0,1 % sumy.')); assert.equal(Math.round(Number((razem * 10000n) / suma(wiersze)) / 10), 1);
  for (const zdanie of ['za niewykonanie nakazu usunięcia jednego numeru telefonu', 'bez kar uchylonych, o których wiem, także nieprawomocnie', 'bez 7 kar na łącznie 96 741 zł, których decyzji nie znalazłem', 'stan na 28.12.2026']) assert.ok(t.includes(zdanie), zdanie);
  // in the open part: what the sum is not, in one line
  assert.ok(slowa(blok.replace(/<details[\s\S]*?<\/details>/, '')).includes('Głównie za inne naruszenia niż usuwanie danych. Większość kwoty nieprawomocna.'));
  assert.match(blok, /href="kary-uodo-2019-2025\.csv"/); assert.doesNotMatch(blok, /przycisk|<img|<h\d/, 'no button, no photograph, and the heading of the page stays the offer');
  assert.doesNotMatch(blok, /<svg/, 'no chart of fines by year: it was read as fines for deletion (29.12.2026)');
  // the way out follows at once, and says before its buttons what the trial does not do
  const dalej = jest.slice(pierwsza + blok.length, jest.indexOf('</section>', pierwsza + blok.length));
  assert.match(czysto(dalej), /^\s*<section class="czesc wejscie"/);
  const zdanie = /<p class="nie-chroni">\s*Ani test, ani program nie chronią przed karą\./.exec(czysto(dalej));
  assert.ok(zdanie && zdanie.index < czysto(dalej).indexOf('class="przyciski"'));
  assert.doesNotMatch([...css.matchAll(/\.kara[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(), /--strata|red|animation|border(?!-bottom)/);
  // nowhere else: title, description, the words of the link picture, the price, the rest of the page and the page for programmers
  assert.doesNotMatch(czysto(jest.replace(blok, '').replace(dalej, '')), oKarze);
  assert.doesNotMatch(czysto(proba), oKarze);
  // the switch takes all of it off; whatever is not true counts as off
  for (const fine of [{ show: false }, {}, undefined]) {
    const bez = render(html, { ...cfg, fine });
    assert.doesNotMatch(bez, /class="(?:kara|droga)"/);
    // the whole earlier block comes back: the question, what is done in five lines, the plan of the example
    const t = slowa(bez.slice(bez.indexOf('<section class="czesc wejscie"'), bez.indexOf('</section>', bez.indexOf('<section class="czesc wejscie"'))));
    for (const z of ['Klient prosi o usunięcie danych. Gdzie one są?', 'Prowadzę test na kopii bazy, na Państwa komputerze:', 'Szukamy danych klienta w bazie i pytamy programistę.', 'Decydują Państwo, co usunąć, a co zostawić, np. faktury.', 'Programista usuwa i sprawdza, czy nie zniknęły dane innych.', 'Szukamy w kopii osób już usuniętych, które Państwo wskażą.', 'Zostają Państwu plan i dokument z wynikiem.', 'PRZYKŁAD, dane wymyślone', 'Plan zatwierdzony przed testem']) assert.ok(t.includes(z), z);
    assert.doesNotMatch(czysto(bez), oKarze);
    assert.match(czysto(bez).slice(czysto(bez).indexOf('<main')), /^<main[^>]*>\s*<section class="czesc wejscie"/);
  }
});

test('the chain of the page: each part follows from the one above, and what is paid for stands before the price', () => {
  const kolejno = ['class="kara"', 'class="czesc wejscie"', 'id="przebieg"', 'id="samemu"', 'id="po-probie"', 'id="kto"', 'id="cena"', 'id="faq"', 'id="protokol"', 'id="demo"'].map((s) => html.indexOf(s));
  assert.ok(kolejno.every((n) => n > 0), String(kolejno));
  assert.deepEqual(kolejno, [...kolejno].sort((a, b) => a - b));
  const slowa = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
  const od = (id) => slowa(html.slice(html.indexOf(`id="${id}"`), html.indexOf('</section>', html.indexOf(`id="${id}"`))));
  assert.match(od('samemu'), /Program jest bezpłatny\. Co daje płatna pomoc\?/);
  // the program is free; the trial, the work of connecting it and the panel with care are paid; each says whether it can be had
  const stopnie = [...html.match(/<ol class="stopnie">[\s\S]*<\/ol>/)[0].replace(/<!--if:release\.pending-->[\s\S]*?<!--\/if:release\.pending-->/g, '').matchAll(/<span class="kto-robi[^>]*>([^<]+)<\/span>\s*<h3>([^<]+)<\/h3>/g)].filter((m) => m[2] !== '').map((m) => [m[2], m[1]]);
  assert.deepEqual(stopnie, [['Program', 'bezpłatnie'], ['Test usunięcia danych', 'zapowiedź, od tego zaczniemy'], ['Wdrożenie', 'zapowiedź, po teście'], ['Panel i opieka', 'w przygotowaniu']]);
  assert.doesNotMatch(`${html} ${proba}`.replace(/<[^>]+>/g, ' '), /cały Stonekeep jest bezpłatny/i);
  assert.match(od('cena'), /Rozmowa 20 minut, bezpłatnie Umowa ze stałą ceną Test na kopii bazy Protokół dostają go Państwo Zapłata dopiero teraz/);
  // without and with: measured on 29.12.2026 on the shop of the page for programmers. "13" is the number of her changed rows there, and what a
  // search for her name, e-mail and phone does not show is counted here again from those very rows
  const wszystkie = proba.slice(proba.indexOf('Wszystkie 13 różnic'), proba.indexOf('id="polecenia"'));
  const przed = [...wszystkie.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => slowa(x[1]))).filter((x) => x.length >= 2).map((x) => x.at(-2));
  assert.equal(przed.length, 13);
  const widac = przed.filter((w) => /anna|kalina|000 100 200/i.test(w)).length;
  const roznica = html.slice(html.indexOf('<div class="roznica">'), html.indexOf('id="wraca"'));
  const kwadraty = [...roznica.matchAll(/<b>(\d+)<\/b>\s*<svg[^>]*>([\s\S]*?)<\/svg>/g)].map((m) => [Number(m[1]), m[2].split('<rect').length - 1, m[2].split('class="brak"').length - 1]);
  assert.deepEqual(kwadraty, [[widac, 13, 13 - widac], [13, 13, 0]]);
  assert.equal(widac, 5);
  assert.match(slowa(roznica), /Po nazwisku, e-mailu i telefonie\./, 'what "without" means is said');
  assert.match(slowa(roznica), /Przy 2 wierszach program zapytał, czy to dane tej osoby\./);
  // what makes the comparison fair: one simple way is named, a good programmer can do the same, and the runs can be read
  assert.equal(roznica.split('Bez Stonekeep: proste szukanie i zwykłe polecenia SQL').length, 4, 'in the head and at both answers on a phone');
  assert.match(slowa(roznica), /Programista, który dobrze zna bazę, może znaleźć te wiersze i sprawdzić liczby także sam\./);
  assert.match(roznica, /href="proba-krok-po-kroku\.html#bez-i-ze"/);
  assert.match(slowa(roznica), /taki błąd podłożyłem celowo/);
  const zapis = slowa(proba.slice(proba.indexOf('id="bez-i-ze"'), proba.indexOf('</section>', proba.indexOf('id="bez-i-ze"'))));
  for (const z of ['Wynik: 5', 'kod 5', 'COMMIT']) assert.ok(zapis.includes(z), z);
  assert.match(slowa(roznica), /Program nie znajduje wszystkiego i nie zauważy błędu w samym planie\./);
  // the seconds are those of the table on the page for programmers, rounded outwards, and are said to be the time of the program only
  const czasy = [...proba.slice(proba.indexOf('Czas planu i usunięcia dla pięciu osób')).matchAll(/<td>(\d+,\d)&nbsp;s<\/td><td>(\d+,\d)&nbsp;s<\/td>/g)].map((m) => [m[1], m[2]].map((x) => Number(x.replace(',', '.'))));
  assert.equal(czasy.length, 5);
  for (const [k, nazwa] of [[0, 'Szuka i układa plan'], [1, 'Usuwa i porównuje z planem']]) {
    const [, od, doIlu] = new RegExp(`<h3>${nazwa}<\\/h3>\\s*<p class="ile-trwa">(\\d+)&nbsp;do&nbsp;(\\d+)&nbsp;s<`).exec(html);
    const lista = czasy.map((x) => x[k]);
    assert.deepEqual([Number(od), Number(doIlu)], [Math.round(Math.min(...lista)), Math.ceil(Math.max(...lista))]);
  }
  assert.match(slowa(html), /Czas ludzi zmierzę przy pierwszych firmach\./);
  assert.doesNotMatch(slowa(roznica), /%|razy (?:szybciej|więcej)|oszczęd/, 'nothing that was not measured');
});

test('one set of conditions on every page: what is free, what will be paid, when one pays and for what', () => {
  // the same conditions wherever the page speaks of them
  const czyste = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
  const podlacz = czyste(readFileSync(new URL('../strony/podlacz/dzis.md', import.meta.url), 'utf8'));
  const dom = czyste(html);
  const program = czyste(proba);
  assert.match(dom, /Płacą Państwo za moją pracę wokół niego i za panel\./);
  assert.match(dom, /Zapowiedź przyszłych usług tylko dla firm \(test, wdrożenie, panel z opieką\), nie oferta w rozumieniu Kodeksu cywilnego\. Zamówień jeszcze nie przyjmuję\./);
  assert.equal(program.split('test ze mną, wdrożenie i panel będą płatne').length, 3, 'in the table and in the list for a phone');
  assert.doesNotMatch(dom + program, /pomoc płatna/);
  assert.match(dom, /Zapis z tymi liczbami w trzech plikach PDF, także gdy wynik jest niekorzystny\./);
  assert.match(dom, /Płacą Państwo dopiero po otrzymaniu trzech plików z protokołem, a jeśli testu nie da się zrobić na Państwa bazie, nie płacą Państwo nic\./);
  assert.match(program, /Jeśli testu nie da się zrobić, nic Państwo nie płacą/);
  assert.match(podlacz, /moja pomoc przy wdrożeniu i panel do prowadzenia spraw\. Dziś ich nie sprzedaję, bo firma nie jest jeszcze zarejestrowana/);
});

test('the program does the work and is seen doing it; a person decides in between', () => {
  // at first sight it must be clear that the program works and a person decides
  const slowa = (x) => x.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ').trim();
  const samo = html.match(/<ol class="samo">[\s\S]*?<\/ol>/)[0];
  const kroki = [...samo.matchAll(/<li class="(maszyna|czlowiek)">\s*<span class="kto-robi">([^<]+)<\/span>\s*<h3>([^<]+)</g)].map((m) => m.slice(1));
  assert.deepEqual(kroki, [['maszyna', 'Stonekeep sam', 'Szuka i układa plan'], ['czlowiek', 'Państwo', 'Decydują'], ['maszyna', 'Stonekeep sam', 'Usuwa i porównuje z planem']]);
  assert.match(slowa(samo), /pyta o miejsca, które rozpozna jako wątpliwe/);
  assert.match(slowa(samo), /Bez Państwa zgody nic nie znika\./);
  // dark is the program, in the steps and among the four prices; and it is never said to find everything
  assert.match(html, /<li class="teraz">\s*<span class="kto-robi maszyna">bezpłatnie/);
  assert.match(css, /\.samo \.maszyna \{\s*background: var\(--grafit\)/);
  assert.doesNotMatch(slowa(html), /(?<!nie )znajduje (?:wszystk|całość)|w całej bazie|automatycznie zgodn/i);
});

test('the use of the paid test and the reason of its price: the page itself, what changes, what is in it; one name for it everywhere', () => {
  const blok = html.slice(html.indexOf('id="po-probie"'), html.indexOf('</section>', html.indexOf('id="po-probie"')));
  const slowa = (x) => x.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ').replace(/ ([.,:)])/g, '$1').trim();
  // papers can be generated in a second. The answers can not, and each number is the one of the example
  assert.match(slowa(blok), /Dokument można wygenerować w sekundę\. Wynik trzeba sprawdzić na bazie/);
  assert.match(slowa(blok), /Przykład dla wymyślonego sklepu\. W tym przykładzie test nazywa się jeszcze próbą\./);
  assert.match(slowa(blok), /Bez testu, przykład Po teście, przykład/);
  const wiersze = [...blok.match(/<tbody>[\s\S]*?<\/tbody>/)[0].matchAll(/<tr>[\s\S]*?<\/tr>/g)].map((m) => slowa(m[0]));
  assert.equal(wiersze.length, 3);
  const przyklad = slowa(proba);
  assert.match(wiersze[0], /Odtworzona\. Wróciła 1 usunięta osoba i 4 jej wiersze/);
  assert.match(przyklad, /W bazie próbnej tak: 4 wiersze w 4 tabelach\. Sprawdzono 1 osobę/);
  assert.match(wiersze[1], /0 zmian poza planem/);
  assert.match(przyklad, /nie wykazało zmian poza planem/);
  assert.match(wiersze[2], /widać 5 wierszy; .*Znalezione 13 wierszy: 11 usunięto, 2 wyczyszczono/);
  assert.match(przyklad, /11 wierszy tej osoby z 6 tabel\. Zmieniono 2 wiersze/);
  assert.equal(blok.match(/<ul class="w-cenie">[\s\S]*?<\/ul>/)[0].split('<li>').length - 1, 5);
  assert.match(slowa(blok), /Płacą Państwo dopiero po teście, gdy dostaną Państwo jego wyniki w trzech plikach\. Jeśli testu nie da się zrobić na Państwa bazie, nie płacą Państwo nic\. Cena jest stała, bez zaliczki: jedna aplikacja, jedna baza PostgreSQL do/);
  assert.match(blok, /<div class="za-ile">\s*<div>\s*<span class="kto-robi">zapowiedź</, 'nobody can buy it yet');
  assert.doesNotMatch(slowa(blok), /oszczęd|taniej niż|tylko \d|audyt od|test penetracyjny|mniejsze ryzyko/i);
  // the service has one name; "próba" is left only where the page tells of runs of its own and of the word in the example
  const reszta = slowa(html.slice(html.indexOf('<main'))).replace('Moje dwie próby na bazie wymyślonego sklepu', '').replace('test nazywa się jeszcze próbą', '');
  assert.doesNotMatch(reszta, /(?<!\p{L})(?:prób(?:a|y|ę|ie|ą|ach|om)?|próbie)(?!\p{L})/iu);
  assert.match(html, /<h3>Test usunięcia danych<\/h3>/);
});
