// Zapis w repozytorium musi być tym, co daje kod, a strona ma pokazywać wyjście programu w całości.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ZAPIS, sumaPrzykladu, zbuduj } from './odbiorca.mjs';
import { esc } from './widok.mjs';

let out;
let r;
let html;
before(() => {
  out = mkdtempSync(join(tmpdir(), 'stonekeep-odbiorca-test-'));
  r = zbuduj(out, { dzien: readFileSync(join(ZAPIS, 'dzien.txt'), 'utf8').trim(), zapis: true });
  html = readFileSync(join(out, 'pokaz.html'), 'utf8');
});
after(() => rmSync(out, { recursive: true, force: true, maxRetries: 5 }));

test('zapis w repozytorium jest wynikiem kodu, bajt w bajt', () => {
  const files = readdirSync(ZAPIS, { recursive: true, withFileTypes: true }).filter((f) =>
    f.isFile(),
  );
  assert.equal(files.length, 8);
  for (const f of files.filter((x) => x.name !== 'dzien.txt')) {
    const path = join(f.parentPath, f.name).slice(ZAPIS.length + 1);
    assert.equal(
      readFileSync(join(ZAPIS, path), 'utf8'),
      readFileSync(join(out, path), 'utf8'),
      `${path}: uruchom node examples/sklep-wisla/odbiorca.mjs --zapis`,
    );
  }
});

test('trzy stany: ta sama baza, jeden nowy odbiorca, potem go nie ma', () => {
  assert.deepEqual(
    Object.values(r).map((s) => [s.kod, s.dokad.join()]),
    [
      [0, 'Kurier Bałtyk'],
      [1, 'Kurier Bałtyk,Asystent Fala'],
      [0, 'Kurier Bałtyk'],
    ],
  );
  assert.match(r.ryzyko.tekst, /\[zablokuj\].*„users\.telefon”.*„Asystent Fala”.*src\/pomoc\.ts:6/);
  assert.doesNotMatch(r.ryzyko.tekst, /Nowe pole z danymi osobowymi/);
});

test('strona ma całe wyjście poleceń, datę i słowo „zapis”', () => {
  const bezZnaku = html.replace(/<strong class="powod">(.*?)<\/strong>/g, '$1');
  for (const s of Object.values(r)) assert.ok(bezZnaku.includes(esc(s.tekst)), s.id);
  assert.equal(html.match(/<strong class="powod">[^<]*\[zablokuj\]/g).length, 1);
  for (const e of r.ryzyko.raport.entries) assert.ok(html.includes(esc(e.question)));
  assert.match(html, /ZAPIS z dnia \d{1,2} \p{L}+ 20\d\d\./u);
});

test('strona niczego nie pobiera i niczego nie obiecuje', () => {
  assert.doesNotMatch(html, /<script|https?:\/\/|url\(|@import/);
  assert.doesNotMatch(html, /zgodn(y|e|a|ość) z RODO|gwarant|KSC|NIS2/i);
  assert.doesNotMatch(html, /example\.test|[A-Z]:\\/);
});

test('zdania strony należą tylko do przygotowanych plików', () => {
  const kopia = join(out, 'kopia');
  for (const f of ['projekt', 'wydania', 'odbiorca'])
    cpSync(new URL(f, import.meta.url), join(kopia, f), { recursive: true });
  assert.equal(sumaPrzykladu(kopia), sumaPrzykladu());
  // Telefon mógłby iść dalej przez funkcję z innego pliku, a program by tego nie zobaczył.
  writeFileSync(join(kopia, 'odbiorca/poprawka/src/wyslij.ts'), 'export const x = 1;\n');
  assert.notEqual(sumaPrzykladu(kopia), sumaPrzykladu());
  assert.doesNotMatch(html, /już nie<|Wycofano zmianę/);
  assert.match(html, /nie widać już/);
});
