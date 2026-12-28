// The pages beside the home page: one firm, one sheet, one form of address (28.12.2026). And the two blocks of the home page that
// say what else the program does: each limit stands there, and the services are those of packages/docs/integracje.md.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PORADNIKI, naHtml } from '../strony/poradnik.mjs';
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
  ...Object.keys(PORADNIKI),
];
let dist, cleanup;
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
    // the form is called so in the privacy policy, and its page has the name in the title
    const bez = tekst.replaceAll('„Twoja opinia”', '').replace('Twoja opinia · Stonekeep', '');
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
    assert.doesNotMatch(p === 'index.html' ? tekst.replaceAll('ul. Lipowa 7 · 00-000', '').replace(/ul\. [\p{L} ]+ \d+ · 00-000/gu, '') : tekst, /\bul\. |\b\d\d-\d{3}\b/, p);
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

test('the services on the home page are those of the table in the docs, with the same six that delete', () => {
  const doc = readFileSync(join(site, '../docs/integracje.md'), 'utf8');
  const tabela = doc.slice(doc.indexOf('<!-- generated:integration-state:start -->'), doc.indexOf('<!-- generated:integration-state:end -->'));
  const wiersze = [...tabela.matchAll(/^\| (.+) \|$/gm)].map((m) => m[1].split(' | ').map((x) => x.trim())).filter(([u]) => u !== 'Usługa' && !/^-+$/.test(u));
  const html = plik('index.html');
  const lista = [...czesc(html, '<details class="rozwijane" id="uslugi">', '</details>').matchAll(/<th scope="row">([^<]+)<\/th><td>([^<]+)</g)].map(([, u, co]) => [u, /usuwa/.test(co)]);
  assert.deepEqual(lista, wiersze.map((w) => [w[0], w[3] !== 'Nic']));
  const tekst = slowa(czesc(html, 'id="wiecej"', '</section>'));
  assert.equal(lista.length, 24);
  assert.match(tekst, /W usługach, 24 opisane/);
  assert.equal(lista.filter(([, usuwa]) => usuwa).length, 6);
  assert.match(tekst, /W sześciu z nich/);
});

test('no limit of what the program can do is lost', () => {
  const tekst = slowa(czesc(plik('index.html'), 'id="wiecej"', '</section>'));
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
  const html = czesc(plik('index.html'), 'id="sposoby"', '</section>\n\n      <section class="czesc" id="zaczac"');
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
  // one qualifier for the whole column and the sentence above the table, not a word in every cell (the owner, 28.12.2026)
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
    const dane = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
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
