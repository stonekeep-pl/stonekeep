// The home page shows one real run of the demo (28.12.2026). These tests hold its numbers together: the rows of the first table,
// the lines before and after and the answers of the protocol must say the same thing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, render } from '../render.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../baza.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../baza.js', import.meta.url), 'utf8');
const arkusz = html.slice(html.indexOf('<fieldset class="arkusz">'), html.indexOf('</fieldset>'));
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
  const zapis = html.slice(html.indexOf('id="roznice"'), html.indexOf('id="zasada"'));
  let tabela = '';
  const linie = [...zapis.matchAll(/<tr>(?:<th scope="rowgroup"[^>]*>(\w+)<[\s\S]*?<\/th>)?<td>.*?<\/td><td( class="usu")?>/g)].map(([, t, usu]) => {
    tabela = t ?? tabela;
    return `${tabela} ${usu ? 'u' : 'z'}`;
  });
  assert.equal(linie.length, 13);
  assert.deepEqual(linie.sort(), wiersze.filter((w) => w.stan).map((w) => `${w.tabela} ${w.stan}`).sort());
});

test('the protocol repeats these numbers, leads to the proofs and says that it is an example and a trial', () => {
  const kartka = html.slice(html.indexOf('<article class="kartka"'), html.indexOf('</article>'));
  for (const s of ['PRZYKŁAD, dane wymyślone', 'usunięto próbnie', '9 tabel, 26 wierszy', '11 wierszy w 6 tabelach; w 2 wierszach', '13 różnic', '4 wiersze w 4 tabelach', 'Nie jest oceną prawną'])
    assert.ok(kartka.includes(s), s);
  const litery = [...kartka.matchAll(/<a href="#(dowod-[ab])" aria-label="Dowód ([AB]): [^"]+">([AB])</g)];
  assert.deepEqual(litery.map((l) => l[3]).join(''), 'BBBA');
  for (const [, id, a, b] of litery) {
    assert.equal(a, b);
    assert.equal(html.split(`id="${id}"`).length, 2, id);
  }
});

test('the heading is written once and the shared title takes it from the page', () => {
  // since 28.12.2026 the title of the window says what people look for (search audit, point 4); the question stays in the share
  assert.equal(html.match(/<h1[ >]/g).length, 1);
  assert.match(html, /<title>Protokół próby usunięcia danych osobowych · Stonekeep<\/title>/);
  assert.match(html, /property="og:title" content="Stonekeep: \{\{h1\}\}"/);
  const glowa = render(html, loadConfig(fileURLToPath(new URL('..', import.meta.url))));
  const h1 = glowa.match(/<h1[^>]*>([^<]+)</)[1];
  assert.ok(glowa.includes(`property="og:title" content="Stonekeep: ${h1[0].toLowerCase()}${h1.slice(1)}"`));
});

test('the maker is one man: "ja", never "nasz"; his name stands only where he answers for something', () => {
  const tekst = html.replace(/<article class="kartka"[\s\S]*?<\/article>|<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace('naszych klientów?', '');
  assert.doesNotMatch(tekst, /(?<![\p{L}])(?:nasz\p{L}*|nam|my)(?![\p{L}])/iu);
  assert.equal(html.split('<b>{{founder.name}}</b>').length, 2);
  assert.doesNotMatch(html.slice(0, html.indexOf('id="kto"')), /founder\.|company\./);
  // 0.9.0 went out without the trials on databases with hidden traps: the page may promise them only from 0.10.0 on
  assert.match(html, /Od wersji 0\.10\.0 program musi przed wydaniem przejść testy na prawdziwych bazach i próby na bazach z ukrytymi pułapkami\./);
  // he studies, but the university has no part in the project: said beside the name, and nothing of it in the structured data
  const strona = render(html, loadConfig(fileURLToPath(new URL('..', import.meta.url))));
  assert.match(strona, /Student Politechniki Warszawskiej, kierunek Cyberbezpieczeństwo<\/p>\s*<p class="mala">Stonekeep to mój własny projekt\. Uczelnia go nie prowadzi\./);
  assert.doesNotMatch(strona.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/)[0], /Politechnik|Student|alumniOf|affiliation/);
});

test('the paid work says what it waits for, and nobody promises an hour with a plan', () => {
  const start = html.slice(html.indexOf('id="zaczac"'), html.indexOf('id="kto"'));
  assert.match(start, /po zarejestrowaniu firmy/);
  assert.match(start, /jeszcze nie wiem/);
  assert.match(start, /To nie jest oferta w rozumieniu Kodeksu cywilnego/);
  assert.doesNotMatch(start, /Godzina/i);
});

test('the form chooses nothing beforehand and asks what the client asked', () => {
  const form = html.slice(html.indexOf('<form id="demoForm"'), html.indexOf('</form>'));
  assert.doesNotMatch(form, /\schecked|\sselected|type="checkbox"/);
  assert.match(form, /<label for="f-msg">O co zapytał klient\?/);
});

test('Celina stands in the first table and in the restored copy with the same four rows', () => {
  const pierwsza = arkusz.slice(arkusz.indexOf('id="w-celina"'), arkusz.indexOf('id="w-towary"'));
  const kopia = html.slice(html.indexOf('Baza odtworzona z kopii: <b>4 wiersze</b>'), html.indexOf('id="porownanie"'));
  const tabele = (s) => [...s.matchAll(/<th scope="row">(?:<span>)?(?:<u>)?(\w+)</g)].map((m) => m[1]);
  assert.deepEqual(tabele(pierwsza), ['users', 'addresses', 'login_events', 'support_tickets']);
  assert.deepEqual(tabele(kopia), tabele(pierwsza));
});

test('the page warns about deletion in the published version while the next one is pending', () => {
  assert.match(html, /<!--if:release\.pending-->[\s\S]*?nie ma jeszcze w npm[\s\S]*?GHSA-xcqr-f4x9-fp5q[\s\S]*?<!--\/if:release\.pending-->/);
});

test('no promises that cannot be shown, no price, no long dash, nothing from outside', () => {
  const tekst = html.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ');
  for (const zle of [/—|–/, /zgodn[aey] z RODO/i, /certyfik/i, /zaufali/i, /lider/i, /\d\s*zł/, /gwarantujemy/i]) assert.doesNotMatch(tekst, zle);
  assert.doesNotMatch(css, /@import|url\(|@font-face|animation/);
  assert.doesNotMatch(html, /<(?:script|img|link rel="stylesheet")[^>]+(?:src|href)="https?:/);
  assert.equal([...js.matchAll(/fetch\(/g)].length, 1);
});
