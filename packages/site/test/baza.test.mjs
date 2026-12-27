// The home page shows one real run of the demo (28.12.2026). These tests hold its numbers together: the rows of the first table,
// the counts of the second one and the lines of the protocol must say the same thing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../baza.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../baza.js', import.meta.url), 'utf8');
const arkusz = html.slice(html.indexOf('<fieldset class="arkusz">'), html.indexOf('</fieldset>'));
const wiersze = [...arkusz.matchAll(/<tr(?: class="([uz])")?><td class="s"[^>]*><span>[^<]*<\/span><\/td><th scope="row"><span>(\w+)</g)].map(
  ([, stan = '', tabela]) => ({ stan, tabela }),
);
const ile = (f) => wiersze.filter(f).length;

test('the first table holds the whole database: 26 rows, 11 gone, 2 changed, 13 the same', () => {
  assert.equal(wiersze.length, 26);
  assert.equal(ile((w) => w.stan === 'u'), 11);
  assert.equal(ile((w) => w.stan === 'z'), 2);
  assert.equal(new Set(wiersze.filter((w) => w.stan === 'u').map((w) => w.tabela)).size, 6);
  for (const [widok, n] of [['przed', 26], ['po', 15], ['roznice', 13]])
    assert.match(arkusz, new RegExp(`<label for="w-${widok}">[^<]+<b>${n}</b>`));
});

test('the counts per table are the rows of the first table', () => {
  const czesc = html.slice(html.indexOf('id="porownanie"'), html.indexOf('<tfoot>'));
  const liczby = [...czesc.matchAll(/<th scope="row">(\w+)<\/th>((?:<td class="r">\d+<\/td>){4})/g)];
  assert.equal(liczby.length, 9);
  for (const [, tabela, komorki] of liczby) {
    const [przed, usunieto, zmieniono, po] = [...komorki.matchAll(/\d+/g)].map(Number);
    const w = (stan) => ile((x) => x.tabela === tabela && (stan === undefined || x.stan === stan));
    assert.deepEqual([przed, usunieto, zmieniono, po], [w(), w('u'), w('z'), w() - w('u')], tabela);
  }
  assert.match(html, /Razem<\/th><td class="r">26<\/td><td class="r">11<\/td><td class="r">2<\/td><td class="r">15</);
});

test('the protocol repeats these numbers and says that it is an example', () => {
  const kartka = html.slice(html.indexOf('<article class="kartka"'), html.indexOf('</article>'));
  for (const s of ['PRZYKŁAD, dane wymyślone', '9 tabel, 26 wierszy', '11 wierszy w 6 tabelach; w 2 wierszach', '13 różnic', 'Nie jest oceną prawną'])
    assert.ok(kartka.includes(s), s);
});

test('Celina stands in the first table and in the restored copy with the same four rows', () => {
  const pierwsza = arkusz.slice(arkusz.indexOf('id="w-celina"'), arkusz.indexOf('id="w-towary"'));
  const kopia = html.slice(html.indexOf('Baza odtworzona z kopii: <b>4 wiersze</b>'), html.indexOf('id="protokol"'));
  const tabele = (s) => [...s.matchAll(/<th scope="row">(?:<span>)?(\w+)</g)].map((m) => m[1]);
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
