// The pages beside the home page: one firm, one sheet, one form of address (28.12.2026). And the two blocks of the home page that
// say what else the program does: each limit stands there, and the services are those of packages/docs/integracje.md.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { PORADNIKI, naHtml } from '../strony/poradnik.mjs';
import { loadConfig, render, validate } from '../render.mjs';
import { poTekscie, typografia } from '../strony/typografia.mjs';
import { buildCopy } from './build-copy.mjs';

const site = fileURLToPath(new URL('..', import.meta.url));
const PODSTRONY = [
  'sprawdz-projekt.html',
  'start.html',
  'raport-przykladowy.html',
  'raport-dla-klienta.html',
  'zalacznik-techniczny.html',
  'polityka-prywatnosci.html',
  'demo.html',
  'opinia.html',
  'jak-podlaczyc.html',
  'proba-krok-po-kroku.html',
  ...Object.keys(PORADNIKI),
];
let dist, cleanup;
const zrodlo = (f) => readFileSync(join(site, f), 'utf8');
const plik = (f) => readFileSync(join(dist, f), 'utf8');
before(async () => ({ dist, cleanup } = await buildCopy(site)));
after(() => cleanup?.());

const czesc = (html, od, po) => html.slice(html.indexOf(od), html.indexOf(po, html.indexOf(od)) + po.length);
const slowa = (html) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|\s+/g, ' ')
    // the copy is built with a stand-in address (build-copy.mjs); podglad.html is finished before
    .replace(', ul. Przykładowa 1, 00-001 Warszawa', '');

test('one header and one footer: word for word those of the home page', () => {
  const dom = plik('index.html');
  const wzor = [czesc(dom, '<header', '</header>'), czesc(dom, '<footer', '</footer>')].map((x) => slowa(x).trim());
  for (const f of [...PODSTRONY, 'podglad.html', '404.html', 'przyklad/index.html']) {
    const html = plik(f);
    assert.deepEqual([czesc(html, '<header class="gora"', '</header>'), czesc(html, '<footer class="dol"', '</footer>')].map((x) => slowa(x).trim()), wzor, f);
  }
});

test('one shared sheet; nothing of the old look is asked for', () => {
  for (const f of [...PODSTRONY, 'podglad.html', '404.html', 'przyklad/index.html']) {
    const html = plik(f);
    if (f !== 'podglad.html') assert.match(html, /<link rel="stylesheet" href="(?:\.\.\/|\/)?wspolne\.css\?v=[0-9a-f]{10}"/, f);
    assert.doesNotMatch(html, /Jost|kamien|plyta|og-przekroj|og-baza|fonts\//, f);
  }
});

test('every link and every file that a page asks for exists', () => {
  for (const f of [...PODSTRONY, '404.html', 'przyklad/index.html']) {
    for (const [, cel] of plik(f).matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      if (/^(https?:|mailto:|#|data:)/.test(cel)) continue;
      const [sciezka, id] = cel.replace(/\?v=\w+/, '').split('#');
      const pelna = sciezka.startsWith('/') ? join(dist, sciezka) : join(dist, f, '..', sciezka);
      const p = /[\\/]$/.test(pelna) || sciezka === './' ? join(pelna, 'index.html') : pelna;
      assert.ok(existsSync(p), `${f}: ${cel}`);
      if (id) assert.match(readFileSync(p, 'utf8'), new RegExp(`id="${id}"`), `${f}: ${cel}`);
    }
  }
});

test('titles, descriptions and the shared picture: each page its own, with the words for it', () => {
  const tytuly = new Set();
  for (const f of ['index.html', ...PODSTRONY, 'podglad.html']) {
    const html = plik(f);
    const m = (re) => html.match(re)?.[1];
    const tytul = m(/<title>([^<]+)</);
    assert.ok(!tytuly.has(tytul), `${f}: ${tytul}`);
    tytuly.add(tytul);
    assert.ok((m(/name="description"\s+content="([^"]+)"/) ?? '').length > 40, f);
    const obraz = m(/property="og:image"\s+content="https:\/\/stonekeep\.pl\/([^"]+)"/);
    assert.ok(existsSync(join(dist, obraz)), `${f}: ${obraz}`);
    assert.ok(m(/property="og:image:alt"\s+content="([^"]+)"/).length > 40, f);
  }
});

test('what is not for the search engines says so and stays out of the sitemap', () => {
  const mapa = plik('sitemap.xml');
  for (const f of ['demo.html', 'opinia.html', '404.html', 'raport-dla-klienta.html', 'zalacznik-techniczny.html', 'przyklad/index.html']) {
    assert.match(plik(f), /<meta name="robots" content="noindex"/, f);
    assert.ok(!mapa.includes(f), f);
  }
  // the day is written by hand for each page: the day of the build would prove nothing
  assert.doesNotMatch(readFileSync(join(site, 'build.mjs'), 'utf8'), /const today/);
  for (const [, dzien] of mapa.matchAll(/<lastmod>([^<]*)</g)) assert.match(dzien, /^\d{4}-\d{2}-\d{2}$/);
});

test('the page of a wrong address works at any depth', () => {
  for (const [, cel] of plik('404.html').matchAll(/\s(?:href|src)="([^"]*)"/g)) assert.match(cel, /^(\/|https:|mailto:|#)/, cel);
});

test('"Państwo" on every page; only the letter to the programmer says "Ty"', () => {
  const ty = /(?<![\p{L}])(?:Tw[oó]j\p{L}*|Ciebie|Tobie|Tobą|Ci|Cię|Ty|masz|chcesz|możesz|wskażesz|zobaczysz|wskaż|poproś|skopiuj|zapytaj|przejrzyj|uruchom|wybierz)(?![\p{L}])/u;
  for (const f of [...PODSTRONY, 'podglad.html', '404.html']) {
    // the letter and the recordings of the program stand in <pre>; "Wskaż pliki" on a button is the name of an action, as "Kopiuj"
    const tekst = slowa(plik(f).replace(/<pre[\s\S]*?<\/pre\s*>|<code[\s\S]*?<\/code\s*>/g, ' ').replace(/<span class="przycisk[\s\S]*?<\/span>/g, ' '));
    // the form is called so in the privacy policy
    const bez = tekst.replaceAll('„Państwa opinia”', '');
    assert.equal(bez.match(ty)?.[0], undefined, `${f}: ${bez.slice(Math.max(0, bez.search(ty) - 60), bez.search(ty) + 60)}`);
  }
  for (const f of ['podglad/ui.js', 'podglad/zdania.js', 'skrypty/kontakt.js'])
    for (const [, zdanie] of readFileSync(join(site, f), 'utf8').matchAll(/['`]([^'`\n]*[\p{L}] [^'`\n]*)['`]/gu)) assert.doesNotMatch(zdanie, new RegExp(ty.source, 'iu'), `${f}: ${zdanie}`);
});

test('no postal address of the owner anywhere while none is set', async () => {
  const { loadConfig, pages, render, template } = await import('../render.mjs');
  const cfg = loadConfig(site);
  if (cfg.company.address) return;
  for (const p of pages) {
    // the only address is the one of the office that takes complaints
    const tekst = slowa(render(template(site, p), cfg)).replace(/ul\. Stanisława Moniuszki 1A, 00-014 Warszawa/, '');
    assert.doesNotMatch(p === 'proba-krok-po-kroku.html' ? tekst.replaceAll('ul. Lipowa 7 · 00-000', '').replace(/ul\. [\p{L} ]+ \d+ · 00-000/gu, '') : tekst, /\bul\. |\b\d\d-\d{3}\b/, p);
  }
});

test('delete and export of the published version are not described: one sentence says why, and the rows come back with the next one', async () => {
  const html = plik('sprawdz-projekt.html');
  const i = html.indexOf('id="nie-uzywac"');
  assert.ok(i > 0);
  const przed = html.slice(0, i);
  assert.equal((przed.match(/<details/g) ?? []).length, (przed.match(/<\/details>/g) ?? []).length, 'it stands in no closed row');
  assert.match(slowa(html.slice(i, i + 600)), /delete i export: w wersji 0\.9\.0 proszę ich nie używać, bo mogą objąć dane innych osób\. Opis wróci razem z wersją 0\.10\.0/);
  assert.match(html.slice(i, i + 600), /GHSA-xcqr-f4x9-fp5q/);
  assert.doesNotMatch(html, /id="ref-(?:delete-plan|export)"|cli (?:delete|export) /);
  // when nothing is pending the full rows stand there again and the sentence is gone
  const { loadConfig, render, template } = await import('../render.mjs');
  const cfg = loadConfig(site);
  const potem = render(template(site, 'sprawdz-projekt.html'), { ...cfg, release: { ...cfg.release, pending: '' } });
  assert.match(potem, /id="ref-delete-plan"[\s\S]*id="ref-export"/);
  assert.doesNotMatch(potem, /nie-uzywac/);
});

test('the services on the page for programmers are those of the table in the docs, with the same six that delete', () => {
  const doc = readFileSync(join(site, '../docs/integracje.md'), 'utf8');
  const tabela = doc.slice(doc.indexOf('<!-- generated:integration-state:start -->'), doc.indexOf('<!-- generated:integration-state:end -->'));
  const wiersze = [...tabela.matchAll(/^\| (.+) \|$/gm)].map((m) => m[1].split(' | ').map((x) => x.trim())).filter(([u]) => u !== 'Usługa' && !/^-+$/.test(u));
  const html = plik('proba-krok-po-kroku.html');
  const lista = [...czesc(html, '<details class="rozwijane" id="uslugi">', '</details>').matchAll(/<th scope="row">([^<]+)<\/th><td>([^<]+)</g)].map(([, u, co]) => [u, /usuwa/.test(co)]);
  assert.deepEqual(lista, wiersze.map((w) => [w[0], w[3] !== 'Nic']));
  const tekst = slowa(czesc(html, 'id="wiecej"', '</section>'));
  assert.equal(lista.length, 24);
  assert.match(tekst, /W usługach, 24 opisane/);
  assert.equal(lista.filter(([, usuwa]) => usuwa).length, 6);
  assert.match(tekst, /W sześciu z nich/);
});

test('no limit of what the program can do is lost', () => {
  const tekst = slowa(czesc(plik('proba-krok-po-kroku.html'), 'id="wiecej"', '</section>'));
  for (const granica of [
    'której nie ma jeszcze w npm',
    'tak, na sprawdzonych wersjach',
    'tak, na Linuksie i w Windows',
    'nie, tylko człowiek',
    'usuwa albo czyści część danych',
    'co człowiek ma zrobić ręcznie',
    'na atrapach',
    'sprawdzono dotąd część działań w PayU i Fakturowni',
  ])
    assert.ok(tekst.includes(granica), granica);
});

test('three ways: the same words in the table and on a phone, no names, no superlatives, equal weight in the last row', () => {
  const html = czesc(plik('proba-krok-po-kroku.html'), 'id="sposoby"', '</section>');
  const tabele = html.match(/<table[\s\S]*?<\/table>/g);
  assert.equal(tabele.length, 2, 'seven rows that tell most, the others behind one press');
  const tabela = tabele.join('');
  const telefon = slowa(html.replace(/<table[\s\S]*?<\/table>/g, ''));
  // an answer that several rows share is one cell over all of them, so that a screen reader says it at each
  let ponad = [0, ''];
  const wiersze = [...tabela.matchAll(/<tr(?: class="wybor")?><th scope="row">([\s\S]*?)<\/th><td>([\s\S]*?)<\/td>(?:<td(?: rowspan="(\d+)")?>([\s\S]*?)<\/td>)?<td class="my">([\s\S]*?)<\/td>/g)].map(([, pytanie, a, ile, b, c]) => {
    if (b !== undefined) ponad = [Number(ile ?? 1), b];
    ponad[0] -= 1;
    assert.ok(ponad[0] >= 0, pytanie);
    return [pytanie, a, ponad[1], c].map((x) => slowa(x).trim());
  });
  assert.equal(wiersze.length, 15);
  assert.equal(tabele[0].match(/scope="row"/g).length, 7);
  assert.match(tabele[0], /class="wybor"><th scope="row">Kiedy to lepszy wybór/);
  const [, skrypt, program, my] = ['', 'Własny skrypt SQL: ', 'Program do dokumentacji RODO: ', 'Stonekeep: '];
  for (const [pytanie, a, b, c] of wiersze) {
    const czesc1 = telefon.slice(telefon.indexOf(`${pytanie} `)).slice(0, 600);
    assert.ok(czesc1.includes(my + c), pytanie);
    assert.ok(czesc1.includes(skrypt + a), pytanie);
    // four times the same answer: said once above the list
    if (b === 'poza jego zakresem') assert.ok(!czesc1.slice(czesc1.indexOf(skrypt + a) + (skrypt + a).length).trim().startsWith(program), pytanie);
    else assert.ok(czesc1.includes(program + b), pytanie);
  }
  // one qualifier for the whole column and the sentence above the table, not a word in every cell
  assert.doesNotMatch(slowa(html), /zwykle/i);
  for (const x of tabele) assert.match(x, /<th scope="col">Program do dokumentacji RODO <small>typowo<\/small><\/th>/);
  assert.ok(telefon.includes('Wiersze „Program do dokumentacji RODO” opisują typowy program. Gdzie takiego wiersza nie ma, pytanie jest poza jego zakresem.'));
  assert.match(slowa(html.slice(0, html.indexOf('<table'))), /Opisy innych sposobów są ogólne: poszczególne programy różnią się, a niektóre łączą się też z bazą danych\./);
  assert.doesNotMatch(slowa(html), /najleps|najbardziej|lepsz\p{L}* (?:od|niż)|jedyn|gwarant|✓|✔|✗|✘/iu);
});

test('a guide knows its notation and refuses anything else', () => {
  const { html, spis } = naHtml('## Jak łatwo?\n\nTekst z `kodem *x*` i **grubym**, [link](a.html).\n\n| A | B |\n|---|---|\n| 1 | [ ] |\n\n```bash\na < b\n```\n\n1. raz\n2. dwa\n\n> cytat\n>\n> drugi akapit\n');
  assert.deepEqual(spis, [['jak-latwo', 'Jak łatwo?']]);
  assert.match(html, /<h2 id="jak-latwo">/);
  assert.match(html, /<code>kodem \*x\*<\/code> i <b>grubym<\/b>, <a href="a\.html">link<\/a>/);
  assert.match(html, /<th scope="row">1<\/th><td>\[&nbsp;\]<\/td>/);
  assert.match(html, /a &lt; b/);
  assert.match(html, /<ol><li>raz<\/li><li>dwa<\/li><\/ol>/);
  assert.match(html, /<blockquote><p>cytat<\/p><p>drugi akapit<\/p><\/blockquote>/);
  for (const zle of ['# Tytuł', '![zły obraz](a b.svg)', '![bez drugiego układu](a.svg)', '**bez końca', '```ruby\nx\n```', '| A | B |\n|---|---|\n| 1 |', '<b>x</b>']) assert.throws(() => naHtml(zle), /guide/, zle);
});

test('the guides: author, true dates, sources, no advice of a lawyer near the top, the warning about 0.9.0', () => {
  assert.equal(Object.keys(PORADNIKI).length, 5);
  for (const [f, p] of Object.entries(PORADNIKI)) {
    const html = plik(f);
    const [dane] = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
    assert.equal(dane['@type'], 'Article');
    assert.equal(dane.dateModified, p.zmieniono);
    assert.ok(dane.datePublished <= dane.dateModified);
    assert.ok(dane.author.name.length > 5 && !/\{\{/.test(dane.author.name));
    assert.match(html, /<div class="zrodla">\s*<p><b>Źródła<\/b>/, f);
    const artykul = czesc(html, '<article', '</article>');
    assert.match(slowa(artykul.slice(0, artykul.indexOf('<h2'))), /Nie jestem prawnikiem i to nie jest porada prawna[\s\S]*28\.12\.2026|28\.12\.2026[\s\S]*Nie jestem prawnikiem i to nie jest porada prawna/, f);
    assert.match(slowa(html), /Do wydania wersji 0\.10\.0 proszę nie używać go do usuwania ani eksportu/, f);
  }
  // what must stand beside the words that a firm may take over, and the question that nobody has decided
  const ankieta = slowa(plik('ankieta-klienta-usuwanie-danych.html'));
  assert.equal(ankieta.match(/Przykład sformułowania, a nie wzór prawny\. Terminy, podstawy i zapisy umowy firma sprawdza sama\. „?Poziom|Przykład sformułowania, a nie wzór prawny\./g).length, 3);
  assert.match(slowa(plik('kopie-zapasowe-usuwanie-danych.html')), /Sporne: czy wystarczy poczekać[\s\S]*Przeciw:[\s\S]*Za ostrożnością[\s\S]*Rozstrzygnięcia nie znalazłem/);
});

test('the guides lead to each other, and the footer of every page to all five', () => {
  const pliki = Object.keys(PORADNIKI);
  for (const f of ['index.html', 'demo.html', ...pliki]) {
    const stopka = czesc(plik(f), '<footer class="dol"', '</footer>');
    for (const p of pliki) assert.ok(stopka.includes(`href="${p}"`), `${f} -> ${p}`);
  }
  for (const f of pliki) {
    const cele = [...czesc(plik(f), '<article', '</article>').matchAll(/href="([\w-]+\.html)"/g)].map((m) => m[1]);
    assert.ok(cele.some((c) => c !== f && pliki.includes(c)), `${f} leads to no other guide`);
  }
});

test('a filled form says on its own sheet that it is an example, an empty one does not', () => {
  for (const f of ['test-odtworzenia-kopii.html', 'protokol-usuniecia-danych.html']) {
    const wzory = plik(f).split('<div class="wzor">').slice(1).map((x) => x.split('</div>')[0]);
    assert.equal(wzory.length, 2, f);
    assert.doesNotMatch(wzory[0], /PRZYKŁAD/, f);
    assert.match(wzory[1], /PRZYKŁAD, dane wymyślone/, f);
    for (const w of wzory) assert.match(w, /Czego nie sprawdzono/, f);
  }
});

test('how to connect: four worries with their proofs first, the warning and the limits in sight, each command with its version', () => {
  const html = plik('jak-podlaczyc.html');
  const ekran = html.slice(html.indexOf('<main'), html.indexOf('id="sposoby"'));
  assert.equal(ekran.match(/<div class="pytanie">/g).length, 4);
  assert.equal(ekran.match(/<div class="pytanie">[\s\S]*?<\/div>/g).filter((x) => x.includes('<pre')).length, 3);
  assert.match(slowa(ekran), /Co działa dziś\.[\s\S]*Poleceń delete i export z wersji 0\.9\.0 proszę nie uruchamiać/);
  assert.match(slowa(czesc(html, 'id="pilnowac"', '<div class="obok">')), /Dla kogo\.[\s\S]*Laravel, Django i Doctrine: dziś tylko sposób 1/);
  assert.doesNotMatch(html, /<details/, 'nothing of it is closed');
  // a command without its version would fetch another program on another day
  const polecenia = [...html.matchAll(/<code id="p\d+">([\s\S]*?)<\/code>/g)].map((m) => slowa(m[1]));
  assert.equal(polecenia.length, 6);
  for (const p of polecenia) {
    assert.doesNotMatch(p, /@stonekeep\/cli(?!@0\.9\.0)/, p);
    assert.doesNotMatch(p, /\b(?:delete|export)\b/, p);
  }
  // hints for the designer and the notes of the team stay in the drafts
  assert.doesNotMatch(slowa(html), /\*\[|Nie na stronę|zakładka strony|gotowy dla projektanta/);
  assert.match(html, /id="dla-szefa"/);
  // one man speaks, as on the home page; "nas" and "zbieramy" stand only in the questions that a team asks itself
  assert.doesNotMatch(slowa(czesc(html, '<main', '</main>')), /(?<!\p{L})(?:nasz\p{L}*|(?:do|u|od) nas|nam|nie my|sprzedajemy)(?!\p{L})/iu);
  for (const f of ['index.html', 'start.html', 'sprawdz-projekt.html']) assert.match(czesc(plik(f), '<main', '</main>'), /href="jak-podlaczyc\.html"/, f);
});

test('one form for a talk: demo.html has none and sends on; opinia.html names the months of the policy', () => {
  const demo = plik('demo.html');
  assert.doesNotMatch(demo, /<form|<input|site-config|kontakt\.js/);
  assert.match(demo, /location\.replace\('\.\/#demo'\)/);
  assert.match(demo, /<meta http-equiv="refresh" content="0; url=\.\/#demo"/);
  assert.match(czesc(demo, '<main', '</main>'), /href="\.\/#demo"/);
  assert.match(plik('index.html'), /id="demo"[\s\S]*<form id="demoForm"/);
  const miesiace = /Najpóźniej (\d+) miesięcy po ostatniej wiadomości/.exec(slowa(plik('polityka-prywatnosci.html')))[1];
  assert.ok(slowa(plik('opinia.html')).includes(`usunę je najpóźniej ${miesiace} miesięcy po ostatniej wiadomości albo wcześniej, po cofnięciu zgody.`));
  for (const f of ['index.html', 'demo.html', 'opinia.html']) assert.doesNotMatch(slowa(plik(f)), /po zakończeniu kontaktu/, f);
});

test('Polish typesetting: no one-letter word ends a line, on any page', () => {
  for (const f of ['index.html', ...PODSTRONY, 'podglad.html', '404.html', 'przyklad/index.html']) {
    const zle = [];
    const html = plik(f);
    poTekscie(html.slice(html.indexOf('<body')), (tekst) => {
      for (const m of tekst.matchAll(/(?<=^|[\s(„>])[aiouwzAIOUWZ][ \n\t]+(?=\S)/g)) zle.push(tekst.slice(Math.max(0, m.index - 20), m.index + 25).trim());
      return tekst;
    });
    assert.deepEqual(zle, [], f);
  }
  const nb = (s) => s.replaceAll('~', '\u00a0');
  assert.equal(typografia('<p>na fakturze i u Bogdana, i w Windows, w <a href="x">bazie</a> 10 listopada 2026</p>'), nb('<p>na fakturze i~u~Bogdana, i~w~Windows, w~<a href="x">bazie</a> 10~listopada 2026</p>'));
  assert.equal(typografia('<p>W <b>art. 17 ust. 3 lit. b RODO</b></p><p>art. 17 RODO</p>'), nb('<p>W~<b>art.~17 ust.~3 lit.~b RODO</b></p><p>art.~17~RODO</p>'));
  assert.equal(typografia('<pre>a b i c</pre><code>rm i x</code><script>a b</script>'), '<pre>a b i c</pre><code>rm i x</code><script>a b</script>', 'commands stay letter for letter');
});

test('one warning, one colour: delete and export of 0.9.0 stand beside the same red bar everywhere', () => {
  for (const [f, znak] of [['index.html', '<p class="gdzie zle">'], ['sprawdz-projekt.html', '<p class="gdzie zle" id="nie-uzywac">'], ['jak-podlaczyc.html', '<div class="pasek">']]) {
    const html = plik(f);
    assert.ok(html.split(znak).slice(1).some((x) => /0\.9\.0[\s\S]*innych\s+osób/.test(x.slice(0, 900))), f);
  }
  assert.match(plik('jak-podlaczyc.html'), /\.pasek \{\s*border-left: 4px solid var\(--strata\)/);
});

test('free help stands beside the situation it helps in; the proofs lead on to the talk', () => {
  const kiedy = czesc(plik('index.html'), 'id="kiedy"', '</div>');
  assert.match(slowa(kiedy), /Ankieta już przyszła\?/);
  assert.deepEqual([...kiedy.matchAll(/<a[^>]*href="([\w-]+\.html)"/g)].map((m) => m[1]), ['ankieta-klienta-usuwanie-danych.html', 'protokol-usuniecia-danych.html']);
  const protokol = czesc(plik('proba-krok-po-kroku.html'), 'id="protokol"', '</section>\n\n');
  assert.match(protokol.slice(protokol.lastIndexOf('.pdf')), /<a class="przycisk" href="\.\/#demo"/);
});

test('the proofs moved: the home page leads to them from the menu, the table and their old addresses', () => {
  const dom = plik('index.html');
  assert.match(czesc(dom, '<header', '</header>'), /href="proba-krok-po-kroku\.html">Dla programisty</);
  assert.match(czesc(dom, 'id="samemu"', '</section>'), /href="proba-krok-po-kroku\.html#polecenia"/);
  const proba = plik('proba-krok-po-kroku.html');
  const [, lista] = /const PRZENIESIONE = \[([^\]]+)\]/.exec(zrodlo('baza.js'));
  const adresy = [...lista.matchAll(/'([\w-]+)'/g)].map((m) => m[1]);
  for (const a of ['protokol', 'kopia', 'porownanie', 'polecenia']) assert.ok(adresy.includes(a) && dom.includes(`id="${a}"`), `${a}: also without a script`);
  for (const a of adresy) assert.equal(proba.split(`id="${a}"`).length, 2, a);
  // nobody is sent through the old address by a page of ours
  for (const f of ['index.html', ...PODSTRONY, 'podglad.html']) assert.doesNotMatch(plik(f), new RegExp(`href="${f === 'index.html' ? '(?:\\./)?' : '\\./'}#(?:${adresy.join('|')})"`), f);
});

test('what can be checked is linked, only to the public main branch', () => {
  const kto = czesc(plik('index.html'), 'id="kto"', '</section>');
  const linki = [...kto.matchAll(/href="(https:\/\/github\.com[^"]+)"/g)].map((m) => m[1].replace('https://github.com/stonekeep-pl/stonekeep/', ''));
  assert.deepEqual(linki, ['commits/main', 'tree/main/packages/core/test', 'security/advisories/GHSA-xcqr-f4x9-fp5q', 'blob/main/LICENSE']);
  // the trials with hidden traps are not public yet: that sentence promises no link
  assert.doesNotMatch(kto, /<a [^>]*>[^<]*pułapk/);
  assert.doesNotMatch(czesc(kto, 'class="osoba"', '</div>'), /class="(?:mala|dla)"/, 'nothing about him in small print');
});

test('the databases are shown, code and services are one closed part that says what does not work; the form asks for the question of the client first', () => {
  const html = plik('index.html');
  const program = plik('proba-krok-po-kroku.html');
  const wiecej = czesc(program, 'id="wiecej"', '</section>');
  assert.match(html, /href="proba-krok-po-kroku\.html#wiecej"/);
  assert.match(html, /href="proba-krok-po-kroku\.html#sposoby"/);
  assert.match(wiecej, /<details class="rozwijane" id="mozliwosci">\s*<summary>Kod i\s24 usługi: co działa, a\sco nie<\/summary>/);
  // the databases stand open, only code and services are folded
  assert.ok(wiecej.indexOf('class="t bazy"') < wiecej.indexOf('id="mozliwosci"'));
  assert.ok(wiecej.indexOf('id="uslugi"') > wiecej.indexOf('id="mozliwosci"'));
  const demo = czesc(html, 'id="demo"', '</section>');
  assert.deepEqual([...demo.matchAll(/<(?:input|textarea) id="([\w-]+)"/g)].map((m) => m[1]).filter((x) => x !== 'f-hp'), ['f-msg', 'f-name', 'f-email', 'f-company']);
  assert.match(slowa(demo), /Bezpłatnie\. Płatne testy usunięcia danych zacznę po wydaniu wersji 0\.10\.0 i rejestracji firmy\./);
  assert.match(slowa(demo), /Odpowiada [\p{L} ]+, w ciągu dwóch dni roboczych\./u);
  const telefon = program.slice(program.indexOf('<div class="sposoby-telefon">'));
  assert.match(telefon, /^<div class="sposoby-telefon">\s*<div>\s*<h3>Kiedy to lepszy wybór<\/h3>/);
  assert.match(plik('start.html'), /<h2><a href="proba-krok-po-kroku\.html#protokol">Zobaczyć przykładowy protokół<\/a><\/h2>/);
});

test('tags for the search engines: each indexable page has a title and a description of its own and names itself', () => {
  const mapa = [...plik('sitemap.xml').matchAll(/<loc>https:\/\/stonekeep\.pl\/([^<]*)<\/loc>/g)].map((m) => m[1] || 'index.html');
  const wszystkie = ['index.html', 'podglad.html', '404.html', 'przyklad/index.html', ...PODSTRONY];
  const tytuly = new Map();
  const opisy = new Map();
  for (const f of wszystkie) {
    // podglad.html carries a whole program, with pages that it writes
    const html = plik(f).replace(/<script>[\s\S]*?<\/script>/g, '');
    const m = (re) => html.match(re)?.[1];
    const tytul = m(/<title>([^<]+)<\/title>/).replaceAll('\u00a0', ' ');
    assert.equal(tytuly.get(tytul), undefined, `${f} and ${tytuly.get(tytul)}: one title`);
    tytuly.set(tytul, f);
    const dlaWyszukiwarki = !/<meta name="robots" content="noindex"/.test(html);
    // what may be found stands in the sitemap, and nothing else does
    assert.equal(mapa.includes(f), dlaWyszukiwarki, f);
    if (!dlaWyszukiwarki) continue;
    assert.ok(tytul.length >= 25 && tytul.length <= 72, `${f}: title of ${tytul.length} characters`);
    const opis = m(/name="description"\s+content="([^"]+)"/);
    assert.ok(opis?.length >= 60 && opis.length <= 175, `${f}: description of ${opis?.length} characters`);
    assert.equal(opisy.get(opis), undefined, `${f} and ${opisy.get(opis)}: one description`);
    opisy.set(opis, f);
    assert.equal(m(/<link rel="canonical" href="([^"]+)"/), `https://stonekeep.pl/${f === 'index.html' ? '' : f}`, f);
    assert.equal(html.match(/<h1[ >]/g).length, 1, f);
  }
  assert.equal(opisy.size, 13);
});

test('structured data say only what the page shows, and never a version of the program', () => {
  const tekstZ = (s) => slowa(s).replaceAll('\u00a0', ' ').trim();
  for (const f of ['index.html', 'podglad.html', '404.html', 'przyklad/index.html', ...PODSTRONY]) {
    const html = plik(f);
    for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      const { '@graph': graf } = JSON.parse(json);
      assert.doesNotMatch(json, /softwareVersion|\d+\.\d+\.\d+|FAQPage|aggregateRating|"review"|streetAddress|PostalAddress|telephone/i, f);
      if (!PORADNIKI[f]) continue;
      const [artykul, okruchy] = graf;
      assert.deepEqual([artykul['@type'], okruchy['@type'], graf.length], ['Article', 'BreadcrumbList', 2], f);
      assert.equal(artykul.headline, tekstZ(html.match(/<h1>([\s\S]*?)<\/h1>/)[1]), f);
      // the author, by the name of the footer, and the day stand in sight under the heading, the same as in the data
      const pod = html.match(/<\/h1>\s*<p class="mala">([\s\S]*?)<\/p>/)[1];
      assert.ok(tekstZ(pod).startsWith(`${artykul.author.name}, `), f);
      assert.ok(tekstZ(czesc(html, '<footer class="dol"', '</footer>')).includes(artykul.author.name), f);
      const dni = [...pod.matchAll(/<time datetime="([^"]+)">/g)].map((m) => m[1]);
      assert.deepEqual(dni, [...new Set([artykul.datePublished, artykul.dateModified])], f);
      assert.match(artykul.author.url, /^https:\/\/stonekeep\.pl\/#kto$/);
      assert.equal(okruchy.itemListElement.map((x) => x.name).join(' / '), tekstZ(html.match(/<p class="okruchy">([\s\S]*?)<\/p>/)[1]), f);
      assert.match(html, /property="og:type" content="article"/, f);
      assert.ok(plik('sitemap.xml').includes(`${f}</loc><lastmod>${artykul.dateModified}</lastmod>`), `${f}: the day in the sitemap`);
    }
    if (!PORADNIKI[f] && f !== '404.html') assert.match(html, /property="og:type" content="website"/, f);
  }
  assert.match(plik('index.html'), /id="kto"/);
});

test('a heading with new words keeps its old address, and each guide is linked by words that say what it is', () => {
  for (const [f, id, nowe] of [
    ['kopie-zapasowe-usuwanie-danych.html', 'co-mowi-uodo', 'Co mówi UODO o danych osobowych w kopiach zapasowych?'],
    ['protokol-usuniecia-danych.html', 'czy-ten-wzor-nadaje-sie-na', 'Czy ten wzór nadaje się na koniec umowy powierzenia?'],
    ['protokol-usuniecia-danych.html', 'a-po-prawdziwym-usunieciu-w-produkcji', 'Co zapisać po usunięciu w bazie produkcyjnej?'],
  ]) {
    const html = plik(f);
    assert.equal(slowa(html.match(new RegExp(`<h2 id="${id}">([\\s\\S]*?)<\\/h2>`))[1]).replaceAll('\u00a0', ' '), nowe);
    assert.match(html, new RegExp(`<a href="#${id}">`), 'the contents lead there');
  }
  const linki = (f) => [...czesc(plik(f), '<main', '</main>').matchAll(/<a[^>]*href="([^"#]+\.html)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [m[1], slowa(m[2]).replaceAll('\u00a0', ' ').trim()]);
  for (const f of ['index.html', ...PODSTRONY]) for (const [cel, slowaLinku] of linki(f)) if (PORADNIKI[cel]) assert.ok(slowaLinku.split(' ').length >= 3, `${f} -> ${cel}: "${slowaLinku}"`);
  assert.ok(linki('jak-podlaczyc.html').some(([c, s]) => c === 'podglad.html' && s === 'Podobne sprawdzenie w przeglądarce, bez instalacji'));
});

test('the price stands in one source, all pages say the same, and it is an announcement, not a shop', () => {
  const cfg = loadConfig(site);
  const { first, full, care, careMore } = cfg.price;
  const kwoty = new Set([first, full, care, careMore, first * 1.23, full * 1.23, care * 1.23, careMore * 1.23].map((n) => { const gr = Math.round(n * 100); return gr % 100 === 0 ? String(gr / 100) : (gr / 100).toFixed(2).replace('.', ','); }));
  for (const f of ['index.html', 'podglad.html', ...PODSTRONY]) {
    const slowa = plik(f).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ');
    if (f === 'index.html') for (const n of kwoty) assert.ok(slowa.includes(`${n} zł`), n);
    for (const [, n] of slowa.matchAll(/(\d[\d ]*) zł (?:netto|brutto)/g)) assert.ok(kwoty.has(n.replace(/ /g, '')), `${f}: ${n} zł`);
    assert.doesNotMatch(slowa, /Cenę podam przed zleceniem|rabat|promocj/i, f);
  }
  const zrodloStrony = zrodlo('index.html');
  assert.doesNotMatch(zrodloStrony, /\b(1 ?500|2 ?500|1 ?845|3 ?075|299|490)(?: |&nbsp;)zł/, 'a number written by hand');
  const cena = plik('index.html').match(/<section class="czesc szara" id="cena"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(cena, /<(s|del|strike)\b|line-through|zamiast|Zamów\b|Kup\b/);
  assert.match(cena.replace(/&nbsp;|\u00a0/g, ' '), /nie oferta w rozumieniu Kodeksu cywilnego\. Zamówień jeszcze nie przyjmuję\./);
  assert.match(cena, /class="przycisk glowny" href="#demo"/);
  // no price of the trial in the structured data while nothing can be ordered
  const dane = plik('index.html').match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/)[0];
  assert.deepEqual([...dane.matchAll(/"price":"([^"]*)"/g)].map((m) => m[1]), ['0']);
  // the three orders are gone: the lower price leaves the page and nothing is left half said
  const potem = render(zrodloStrony, { ...cfg, price: { ...cfg.price, firstLeft: 0 } }).replace(/&nbsp;|\u00a0/g, ' ');
  assert.doesNotMatch(potem, new RegExp(`${first}(?: |&nbsp;)zł|Wolne:|pierwsze trzy (?:zlecenia|umowy)|Niższa cena|<!--if`));
  assert.match(potem, new RegExp(`<p class="stawka"><span><b>${full} zł netto</b> \\(z VAT ${full * 1.23} zł\\)</span> <span class="co-miesiac">`));
  assert.match(validate({ ...cfg, price: { ...cfg.price, firstLeft: 4 } }).errors.join(), /firstLeft/);
  assert.match(validate({ ...cfg, price: undefined }).errors.join(), /price/);
});

test('the example as files: each marked, with its size on the page, and nothing in it of the computer it was made on', () => {
  const strona = plik('proba-krok-po-kroku.html').replace(/&nbsp;|\u00a0/g, ' ');
  const pelny = plik('index.html').replace(/&nbsp;|\u00a0/g, ' ').match(/href="protokol-pelny\.pdf"[^>]*>[^<]+<\/a> \(PDF, 9 stron, (\d+) kB\)/)?.[1];
  assert.equal(pelny, String(Math.round(readFileSync(join(dist, 'protokol-pelny.pdf')).length / 1000)));
  for (const [f, stron] of [['protokol-stonekeep.pdf', '1 strona'], ['porownanie.pdf', '1 strona'], ['protokol-pelny.pdf', '9 stron']]) {
    const pdf = readFileSync(join(dist, f));
    assert.ok(pdf.length < 1_000_000, `${f}: ${pdf.length}`);
    assert.ok(strona.includes(`(PDF, ${stron}, ${Math.round(pdf.length / 1000)} kB)`), `${f}: the page names another size`);
    const surowy = pdf.toString('latin1');
    assert.match(surowy, /\/Marked true/, f);
    assert.match(surowy, /\/Lang\s*\(pl\)/, f);
    assert.equal((surowy.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length, Number.parseInt(stron, 10), f);
    // what is packed is read too
    let rozpakowane = 0;
    let t = surowy;
    for (const m of surowy.matchAll(/(?<!end)stream\r?\n/g)) {
      const od = m.index + m[0].length;
      try {
        t += inflateSync(pdf.subarray(od, pdf.indexOf('endstream', od))).toString('latin1');
        rozpakowane++;
      } catch {
        // a stream that is not packed this way stands in `surowy` as it is
      }
    }
    assert.ok(rozpakowane > 3, `${f}: ${rozpakowane} streams read`);
    assert.doesNotMatch(t, /Mozilla|Headless|Windows NT|file:\/\/\/|Users[\\/]/i, f);
  }
  // an example is not to be found instead of the guide: it stays out of the search engines
  for (const f of ['protokol-stonekeep.pdf', 'porownanie.pdf', 'protokol-pelny.pdf']) assert.ok(plik('robots.txt').includes(`Disallow: /${f}\n`), f);
});

test('free and paid side by side: four steps, each with its price and with what it gives; the monthly part says what a month holds', () => {
  const cfg = loadConfig(site);
  const czyste = (x) => slowa(x).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const samemu = czesc(plik('index.html'), 'id="samemu"', '</section>');
  const karty = samemu.match(/<ol class="stopnie">[\s\S]*<\/ol>/)[0].split(/<h3>/).slice(1);
  const { first, full, care, careMore } = cfg.price;
  assert.deepEqual(karty.map((k) => [czyste(k.slice(0, k.indexOf('</h3>'))), czyste(k.match(/<p class="kwota">([\s\S]*?)<\/p>/)[1]), k.match(/<ul>[\s\S]*?<\/ul>/)[0].split('<li>').length - 1]), [
    ['Program', '0 zł', 4],
    ['Test usunięcia danych', `${first} zł netto raz; pierwsze trzy umowy, potem ${full} zł netto`, 4],
    ['Wdrożenie', 'Stała cena raz; ustalimy ją przed umową', 3],
    ['Panel i opieka', `Planowana cena ${care} zł netto miesięcznie za jedną aplikację; ${careMore} zł netto za dwie i więcej w jednej firmie. Agencje z wieloma klientami: cena osobno`, 5],
  ]);
  for (const z of ['raz w miesiącu program sprawdza u Państwa', 'kodu nie dostaję', 'Panel działa na serwerze, który prowadzę. Trafiają tam dane spraw i użytkowników panelu, a nie Państwa baza.', 'raz na kwartał krótki raport', 'do godziny odpowiedzi na pytania w miesiącu', 'rezygnacja z miesięcznym wyprzedzeniem']) assert.ok(czyste(karty[3]).includes(z), z);
  // the free step loses nothing: what one does alone is linked in it
  for (const cel of ['proba-krok-po-kroku.html#polecenia', 'protokol-usuniecia-danych.html', 'kopie-zapasowe-usuwanie-danych.html']) assert.ok(karty[0].includes(`href="${cel}"`), cel);
  assert.match(czyste(samemu), /robi program, także gdy pracują Państwo beze mnie\. Płacą Państwo za moją pracę wokół niego i za panel\./);
  // the warning about the version of today is open text in the same section, in no folded part, and leaves with release.pending
  assert.doesNotMatch(samemu, /<details/);
  assert.equal(/Proszę nią nie usuwać ani nie eksportować danych, bo może to objąć także dane innych osób\./.test(czyste(samemu)), Boolean(cfg.release.pending));
  const potem = render(zrodlo('index.html'), { ...cfg, release: { ...cfg.release, pending: '' } });
  assert.doesNotMatch(czesc(potem, 'id="samemu"', '</section>'), /od wersji 0\.10\.0|Dziś jest tam/);
  // a lower price that is used up leaves the card too
  assert.match(czyste(render(zrodlo('index.html'), { ...cfg, price: { ...cfg.price, firstLeft: 0 } })), new RegExp(`Test usunięcia danych ${full} zł netto raz `));
});

test('the price section: the order with the payment last, the amounts, when one pays, the limits, the note with the seller', () => {
  const html = czesc(plik('index.html'), 'id="cena"', '</section>');
  const cena = slowa(html.replace(/\u00a0/g, ' '));
  assert.doesNotMatch(html, /<details/);
  const kolejno = ['Zapłata', 'zł netto', 'Płacą Państwo dopiero po otrzymaniu trzech plików', 'Wynik testu nie zmienia ceny', 'Na razie tylko PostgreSQL', 'Pierwsze trzy umowy są tańsze', 'Szukanie, usuwanie i liczenie robi program', 'Zapowiedź przyszłych usług tylko dla firm', 'Liczy się dzień podpisania umowy, rozmowa nie rezerwuje ceny', 'Cena panelu z opieką może się zmienić do dnia startu', 'Sprzedawca:', 'Firma nie jest jeszcze zarejestrowana'].map((s) => cena.indexOf(s));
  assert.ok(kolejno.every((n) => n > 0), String(kolejno));
  assert.deepEqual(kolejno, [...kolejno].sort((a, b) => a - b));
  // nobody can sign yet: how many of the three are free is not shown (config.js keeps the number)
  assert.doesNotMatch(cena, /Wolne:/);
});

