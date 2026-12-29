// podglad.html without a browser: the built worker runs in an empty context that has no Buffer, no require
// and no network, so it can only use what a browser gives it. The run in real browsers:
//   node packages/site/test/podglad-przegladarki.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { LIMIT_GZIP, robotnik, strona } from '../podglad/buduj.mjs';
import { rozpakuj } from '../podglad/zamiast/zasady.js';
import { KATEGORIE } from '../podglad/zdania.js';
import { wycinek } from '../podglad/wycinek.mjs';
import { spakuj, wzorzec } from '../podglad/zasady.mjs';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(site, '../..');
const CLI = join(repo, 'packages/cli/bin/stonekeep.js');
const temps = [];
after(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
const folder = () => {
  const d = mkdtempSync(join(tmpdir(), 'podglad-'));
  temps.push(d);
  return d;
};

const kod = await robotnik();
/** A fresh worker. Returns a function that gives it one task and waits for the answer. */
function nowy() {
  let odbierz;
  let nadaj;
  const self = {
    addEventListener: (_, f) => (nadaj = f),
    postMessage: (x) => odbierz(x),
  };
  const swiat = { self, TextDecoder, TextEncoder, URL, crypto, WeakMap, console: undefined };
  vm.createContext(swiat);
  vm.runInContext(kod, swiat);
  return (typ, dane) =>
    new Promise((ok) => {
      odbierz = ok;
      nadaj({ data: { typ, ...dane } });
    });
}
const zadanie = async (typ, dane) => {
  const r = await nowy()(typ, dane);
  assert.equal(r.ok, true, r.blad);
  return structuredClone(r.wynik);
};

const wszystkie = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort();
const wczytaj = (dir, nazwy = wszystkie(dir)) =>
  nazwy.map((path) => ({ path, bytes: new Uint8Array(readFileSync(join(dir, path))) }));
const zapisz = (pliki) => {
  const dir = folder();
  for (const [nazwa, tresc] of Object.entries(pliki)) {
    mkdirSync(dirname(join(dir, nazwa)), { recursive: true });
    writeFileSync(join(dir, nazwa), tresc);
  }
  return dir;
};
const schemat = (pliki, odmowy = []) => zadanie('schemat', { pliki, odmowy, dzien: '2026-12-16' });
/** `scan --json` ends with 2 when nothing was read and still prints the result. */
function cli(dir) {
  let out;
  try {
    out = execFileSync(process.execPath, [CLI, 'scan', dir, '--dry-run', '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 1e8,
    });
  } catch (e) {
    out = e.stdout;
  }
  return JSON.parse(out);
}

const PIEC = {
  '01-postgres.sql':
    'CREATE TABLE klienci (\n  id bigserial PRIMARY KEY,\n  "imię" text NOT NULL,\n  nazwisko text,\n  pesel char(11),\n  email text, -- stonekeep-ignore\n  uwagi text\n);\nALTER TABLE klienci ADD COLUMN telefon varchar(20);\n',
  '02-sqlserver-utf16.sql': Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(
      'CREATE TABLE [dbo].[Pracownicy] (\r\n  [Id] int,\r\n  [Nazwisko] nvarchar(80),\r\n  [NrRachunku] nvarchar(28)\r\n);\r\n',
      'utf16le',
    ),
  ]),
  '03-schema.prisma':
    'model User {\n  id Int @id\n  email String @unique\n  firstName String? @map("first_name")\n  orders Order[]\n}\nmodel Order {\n  id Int @id\n  shippingAddress String\n  user User @relation(fields: [id], references: [id])\n}\n',
  '04-pacjent.entity.ts':
    "import { Column, Entity } from 'typeorm';\n@Entity('pacjenci')\nexport class Pacjent {\n  @Column() imie: string;\n  @Column({ name: 'data_urodzenia', type: 'date' }) dataUrodzenia: Date;\n  @Column({ nullable: true }) diagnoza?: string;\n}\n",
  '05-api.yaml':
    'openapi: 3.0.3\ninfo: { title: API, version: 1.0.0 }\npaths: {}\ncomponents:\n  schemas:\n    Zamowienie:\n      type: object\n      properties:\n        kupujacy:\n          type: object\n          properties:\n            email: { type: string, format: email }\n            adres: { type: string }\n',
};

describe('the built page', () => {
  it('is what buduj.mjs writes, and stays under the limit', async () => {
    const html = readFileSync(join(site, 'podglad.html'), 'utf8');
    assert.ok(html === (await strona()), 'run: node packages/site/podglad/buduj.mjs');
    // 128 KB, more than any other page: here finding more fields is the product, the rules load on this
    // page only, and it has to work as one file without a network. See LIMIT_GZIP.
    assert.equal(LIMIT_GZIP, 128 * 1024);
    assert.ok(gzipSync(html).length <= LIMIT_GZIP, `${gzipSync(html).length} B`);
  });

  it('carries every rule of the CLI, only written shorter', () => {
    const plik = JSON.parse(
      readFileSync(join(repo, 'packages/core/rules/default-rules.json'), 'utf8'),
    );
    assert.deepEqual(rozpakuj(JSON.parse(JSON.stringify(spakuj(plik)))), wzorzec(plik));
    // what the notation cannot say stays as it is
    const obce = {
      version: 1,
      words: {
        forms: { mail: 'mail emails email 2fa 2fb', x: 'Duze male', y: '' },
        question: 'is has',
      },
      rules: [
        {
          id: 'x',
          match: [
            {
              words: ['a|b', 'c'],
              alone: true,
              head: true,
              not: 'd e',
              type: 'date',
              table: 'f',
              confidence: 0.55,
            },
            { pattern: '^a=b!c:(d|e)$', confidence: 0.07 },
            { words: ['a'], confidence: 0.123 },
            { words: ['a'], confidence: 1, nowy: ['klucz'] },
          ],
        },
        { id: 'y', match: [{ words: ['a'], alone: false, confidence: 0.5 }] },
      ],
    };
    assert.deepEqual(rozpakuj(JSON.parse(JSON.stringify(spakuj(obce)))), wzorzec(obce));
    assert.equal(rozpakuj(spakuj(obce)).words.forms.mail, '2fa 2fb email emails mail');
    const nowe = {
      version: 1,
      rules: [
        { id: 'zażółć', match: [{ words: ['a'], near: 'b|c', table: 'd', confidence: 0.5 }] },
        { id: 'y', match: [{ words: ['a'], nowyKlucz: { co: '\u0001 & 😀' }, confidence: 0.5 }] },
      ],
    };
    assert.deepEqual(rozpakuj(spakuj(nowe)), wzorzec(nowe));
    // one worker: other rules after these are read again
    assert.deepEqual(rozpakuj(spakuj(obce)), wzorzec(obce));
  });

  it('has words for every category of the rules', () => {
    const { rules } = JSON.parse(
      readFileSync(join(repo, 'packages/core/rules/default-rules.json'), 'utf8'),
    );
    for (const { category } of rules)
      assert.ok(Object.hasOwn(KATEGORIE, category), `no words for "${category}" in zdania.js`);
  });

  it('reads YAML like the CLI without the parts of the library that were left out', async () => {
    const api = (dodatek, pole = 'email') =>
      `openapi: 3.0.3\ninfo: { title: A, version: 1 }\n${dodatek}components:\n  schemas:\n    Klient:\n      type: object\n      properties:\n        ${pole}: { type: string }\n`;
    const dir = zapisz({
      'klucz-lista.yaml': api('x-a:\n  ? [a, b]\n  : 1\n'),
      'typy.yaml': api(
        'x-a: !!timestamp 2026-12-16\nx-b: !!binary aGVq\nx-c: !!set { a, b }\nx-d: !!omap [a: 1]\nx-e: !!pairs [a: 1]\n',
        'telefon',
      ),
    });
    const s = await schemat(wczytaj(dir));
    assert.deepEqual(s.fields, cli(dir).fields);
    assert.deepEqual(s.fields.map((f) => f.id).sort(), ['Klient.email', 'Klient.telefon']);
    assert.deepEqual(s.incomplete, []);
  });

  it('says that it did not read a file in YAML 1.1 instead of reading it another way', async () => {
    const dir = zapisz({
      'stary.yaml':
        '%YAML 1.1\n---\nopenapi: 3.0.3\ninfo: { title: A, version: 1 }\ncomponents:\n  schemas:\n    Klient:\n      type: object\n      properties:\n        email: { type: string }\n',
      'a.sql': 'CREATE TABLE klienci (email text);\n',
    });
    const s = await schemat(wczytaj(dir));
    assert.deepEqual(
      s.fields.map((f) => f.id),
      ['klienci.email'],
    );
    assert.equal(s.incomplete.length, 1);
    assert.ok(
      s.niesprawdzone.some((x) => x.startsWith('stary.yaml')),
      s.niesprawdzone.join('\n'),
    );
  });

  it('allows only its own script and style, and no address at all', async () => {
    // the script that leaves www stands before the policy (www.test.mjs); without it, taken away by its exact text, one script is left
    const cala = readFileSync(join(site, 'podglad.html'), 'utf8');
    const www = (await import('../render.mjs')).bezWww('https://stonekeep.pl');
    assert.equal(cala.split(www).length, 2);
    assert.ok(cala.indexOf(www) < cala.indexOf('Content-Security-Policy'));
    const html = cala.replace(www, '');
    const csp = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
    for (const zasada of ["default-src 'none'", "connect-src 'none'", "form-action 'none'"])
      assert.ok(csp.includes(zasada), zasada);
    assert.doesNotMatch(csp, /unsafe|https?:|\*|data:/);
    for (const [znacznik, dyrektywa] of [
      ['script', 'script-src'],
      ['style', 'style-src'],
    ]) {
      // the script holds style sheets of its own in strings: look at the page without it
      const strona = znacznik === 'script' ? html : html.replace(/<script>[\s\S]*<\/script>/, '');
      const tresci = [
        ...strona.matchAll(new RegExp(`<${znacznik}>([\\s\\S]*?)</${znacznik}>`, 'g')),
      ];
      assert.equal(tresci.length, 1);
      const suma = createHash('sha256').update(tresci[0][1]).digest('base64');
      assert.ok(csp.includes(`${dyrektywa} 'sha256-${suma}'`), `${dyrektywa} does not fit`);
    }
  });

  it('takes from the shared style what the page has, and nothing is missing', () => {
    const css =
      '@font-face{font-family:J;src:url(a)}:root{--a:1}.jest,.obce{a:1}.obce b{a:2}:is(.obce,.jest) i{a:3}:is(.obce,.inne) i{a:4}details:not(.obce)>summary{a:5}@media print{.obce{a:6}.jest:has(.obce){a:7}}@media print{.obce{a:8}}.jest::before{content:"}.obce{"}';
    assert.equal(
      wycinek(css, '<p class="jest">'),
      '@font-face{font-family:J;src:url(a)}:root{--a:1}.jest{a:1}:is(.obce,.jest) i{a:3}details:not(.obce)>summary{a:5}.jest::before{content:"}.obce{"}',
    );
    // every class of the page that the shared style knows still has its rules
    const html = readFileSync(join(site, 'podglad.html'), 'utf8');
    const styl = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
    const wspolny =
      readFileSync(join(site, 'strony/kamien.css'), 'utf8') +
      readFileSync(join(site, 'strony/wspolne.mjs'), 'utf8').split('`')[1];
    const strona = html.replace(/<(style|script)>[\s\S]*?<\/\1>/g, '');
    const klasy = new Set(
      [...strona.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)),
    );
    assert.ok(klasy.size > 10);
    for (const k of klasy)
      if (new RegExp(`\\.${k}(?![\\w-])`).test(wspolny))
        assert.match(styl, new RegExp(`\\.${k}(?![\\w-])`), k);
  });

  it('has the head and the foot of the neighbouring pages', async () => {
    const html = readFileSync(join(site, 'podglad.html'), 'utf8');
    const { render, template, loadConfig } = await import('../render.mjs');
    const sasiad = render(template(site, 'raport-przykladowy.html'), loadConfig(site));
    const adresy = (x, od, po) =>
      [...x.slice(x.indexOf(od), x.indexOf(po)).matchAll(/<a[^>]* href="([^"]+)"/g)].map((m) =>
        // the tool can be saved on a disk, where "./" is a folder: there the home page has its full address
        m[1].replace(/^\.\//, `${loadConfig(site).siteUrl}/`),
      );
    for (const [od, po] of [
      ['<header', '</header>'],
      ['<footer', '</footer>'],
    ]) {
      assert.ok(adresy(html, od, po).length >= 3);
      assert.deepEqual(adresy(html, od, po), adresy(sasiad, od, po));
    }
  });

  it('has no way to make markup from text, to store or to send', () => {
    const ui = readFileSync(join(site, 'podglad/ui.js'), 'utf8');
    assert.doesNotMatch(
      ui,
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|\beval\(|new Function|localStorage|sessionStorage|indexedDB|caches\.|cookie|\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|srcdoc/,
    );
  });
});

describe('the same result as the CLI', () => {
  const zestawy = {
    'five kinds of schema files': () => zapisz(PIEC),
    'fixtures of the repository': () => join(repo, 'fixtures'),
    'examples of the repository': () => join(repo, 'examples'),
    'broken files': () =>
      zapisz({
        'urwany.sql': 'CREATE TABLE a (\n email text,\n',
        'binarny.sql': Buffer.from([0, 1, 2, 3, 0, 255]),
        'urwany.prisma': 'model X {\n email String\n',
        'zly.yaml': 'openapi: 3.0.0\ncomponents: [zle\n',
        'dobry.sql': 'CREATE TABLE b (pesel char(11));\n',
        'pusty.sql': '',
      }),
    'two projects with one table name': () =>
      zapisz({
        'panel/1.sql': 'CREATE TABLE users (email text, pesel char(11));\n',
        'sklep/1.sql': 'CREATE TABLE users (email text);\n',
      }),
    'a project with its own settings': () =>
      zapisz({
        ...PIEC,
        'stary/1.sql': 'CREATE TABLE stare (pesel char(11));\n',
        'stonekeep.config.json': JSON.stringify({
          exclude: ['stary'],
          minConfidence: 0.93,
          overrides: { 'klienci.uwagi': { category: 'health' }, 'User.email': { ignore: true } },
        }),
      }),
    'no schema at all': () => zapisz({ 'docker-compose.yml': 'services: {}\n' }),
  };
  for (const [nazwa, dir] of Object.entries(zestawy))
    it(nazwa, async () => {
      const gdzie = dir();
      const a = await schemat(wczytaj(gdzie));
      const b = cli(gdzie);
      assert.deepEqual(a.fields, b.fields);
      assert.equal(a.filesScanned, b.filesScanned);
      assert.equal(a.schemaFieldCount, b.schemaFields);
      assert.deepEqual(a.incomplete, b.incomplete);
      assert.deepEqual(a.reasons, b.reasons);
      assert.deepEqual(a.toCheck, b.toCheck);
      assert.deepEqual(a.notChecked, b.notChecked);
      assert.equal(a.pytania.length, b.toCheck.length);
      assert.equal(a.warnings.length, b.warnings.length);
    });

  it('says which old name is unclear, in the words of the CLI', async () => {
    const wpis = {
      id: 'users.email',
      entity: 'users',
      field: 'email',
      category: 'contact',
      rule: 'email',
      confidence: 0.95,
      source: 'sql',
      location: { file: '1.sql', line: 1 },
    };
    const dir = zapisz({
      '1.sql': 'CREATE TABLE auth.users (email text);\nCREATE TABLE app.users (email text);\n',
      'stonekeep-datamap.json': JSON.stringify({ version: 1, fields: [wpis] }),
      'stonekeep.config.json': JSON.stringify({ overrides: { 'users.email': { ignore: true } } }),
    });
    const a = await schemat(wczytaj(dir));
    const r = spawnSync(process.execPath, [CLI, 'check', dir], { encoding: 'utf8' });
    const zdania = a.warnings.filter((w) => w.includes('pasuje do kilku pól'));
    assert.equal(zdania.length, 2);
    for (const z of zdania) assert.ok(r.stdout.includes(z), z);
  });

  it('the file of the result is the map that the CLI writes and accepts', async () => {
    const dir = zapisz(PIEC);
    const a = await schemat(wczytaj(dir));
    execFileSync(process.execPath, [CLI, 'scan', dir], { stdio: 'ignore' });
    assert.equal(a.dataMap, readFileSync(join(dir, 'stonekeep-datamap.json'), 'utf8'));
  });
});

/**
 * Four kinds of schema that the program reads and the page does not carry a reader for. Beside each
 * stands a table in SQL, which both read alike.
 */
const TYLKO_PROGRAM = {
  'a migration of Laravel': {
    'database/migrations/2026_01_10_000000_create_klienci_table.php':
      "<?php\nuse Illuminate\\Database\\Migrations\\Migration;\nuse Illuminate\\Database\\Schema\\Blueprint;\nuse Illuminate\\Support\\Facades\\Schema;\n\nreturn new class extends Migration {\n    public function up(): void\n    {\n        Schema::create('klienci', function (Blueprint $table) {\n            $table->id();\n            $table->string('nazwisko');\n            $table->string('pesel', 11)->nullable();\n            $table->string('email');\n        });\n    }\n};\n",
  },
  'an entity of Doctrine in PHP': {
    'src/Entity/Pacjent.php':
      "<?php\nnamespace App\\Entity;\n\nuse Doctrine\\ORM\\Mapping as ORM;\n\n#[ORM\\Entity]\n#[ORM\\Table(name: 'pacjenci')]\nclass Pacjent\n{\n    #[ORM\\Id]\n    #[ORM\\Column]\n    private int $id;\n\n    #[ORM\\Column(length: 11)]\n    private string $pesel;\n\n    #[ORM\\Column(name: 'data_urodzenia', type: 'date')]\n    private \\DateTimeInterface $dataUrodzenia;\n\n    #[ORM\\Column(nullable: true)]\n    private ?string $diagnoza = null;\n}\n",
  },
  'a mapping of Doctrine in XML': {
    'config/doctrine/Uczen.orm.xml':
      '<?xml version="1.0" encoding="UTF-8"?>\n<doctrine-mapping xmlns="http://doctrine-project.org/schemas/orm/doctrine-mapping">\n  <entity name="App\\Entity\\Uczen" table="uczniowie">\n    <id name="id" type="integer"/>\n    <field name="nazwisko" type="string"/>\n    <field name="pesel" type="string" length="11"/>\n    <field name="adresZamieszkania" column="adres_zamieszkania" type="string"/>\n  </entity>\n</doctrine-mapping>\n',
    // the class the mapping describes: without it the program says that a parent is not known
    'src/Entity/Uczen.php': '<?php\nnamespace App\\Entity;\n\nclass Uczen\n{\n    private int $id;\n}\n',
  },
  'a schema of Drizzle': {
    'src/db/schema.ts':
      "import { pgTable, serial, text, varchar } from 'drizzle-orm/pg-core';\n\nexport const opiekunowie = pgTable('opiekunowie', {\n  id: serial('id').primaryKey(),\n  nazwisko: text('nazwisko').notNull(),\n  telefon: varchar('telefon', { length: 20 }),\n  email: text('email'),\n});\n",
  },
};
const ZWYKLY = { 'db/001.sql': 'CREATE TABLE zamowienia (id int, adres_dostawy text);\n' };
const ZDANIE = 'tego pliku ta strona nie czyta, czyta go program: stonekeep scan';

describe('a schema that only the program reads', () => {
  for (const [nazwa, pliki] of Object.entries(TYLKO_PROGRAM)) {
    const [plik] = Object.keys(pliki);
    const nazwany = { file: plik, kind: 'form', what: 'read by the program only' };

    it(`${nazwa}: the page names the file, and differs from the CLI by it alone`, async () => {
      const dir = zapisz({ ...pliki, ...ZWYKLY });
      const a = await schemat(wczytaj(dir));
      const b = cli(dir);
      const zPliku = b.fields.filter((f) => f.location.file === plik);
      // the program reads the file: personal fields come out of it
      assert.ok(zPliku.length >= 2, JSON.stringify(b.fields.map((f) => f.id)));
      assert.deepEqual(
        b.notChecked.filter((n) => n.file === plik),
        [],
      );
      // the page has the rest unchanged, and for this file one named place in the stead of its fields
      assert.deepEqual(
        a.fields,
        b.fields.filter((f) => f.location.file !== plik),
      );
      assert.deepEqual(
        a.toCheck,
        b.toCheck.filter((f) => f.location.file !== plik),
      );
      assert.deepEqual(a.notChecked, [...b.notChecked, nazwany]);
      assert.deepEqual(a.incomplete, b.incomplete);
      // the program read the file, the page did not, and does not count it as read
      assert.equal(a.filesScanned, b.filesScanned - 1);
      assert.deepEqual(a.tylkoProgram, [plik]);
      assert.ok(a.niesprawdzone.includes(`${plik}: ${ZDANIE}`), a.niesprawdzone.join('\n'));
      assert.match(a.niewiadome, /nieodczytane miejsca: 1/);
      // the words for a form that nobody reads would be false here
      assert.ok(!a.niesprawdzone.join('\n').includes('tej postaci Stonekeep nie czyta'));
      assert.ok(a.plik.includes(ZDANIE) && a.tekst.includes(ZDANIE));
    });

    it(`${nazwa} alone: not "no schema", the file is named`, async () => {
      const dir = zapisz(pliki);
      const a = await schemat(wczytaj(dir));
      const b = cli(dir);
      assert.ok(b.fields.length >= 2);
      assert.equal(a.nothingRead, true);
      assert.equal(a.filesScanned, b.filesScanned - 1);
      assert.deepEqual(a.fields, []);
      assert.deepEqual(a.notChecked, [nazwany]);
      assert.deepEqual(a.tylkoProgram, [plik]);
      assert.ok(a.niesprawdzone.includes(`${plik}: ${ZDANIE}`));
    });

    it(`${nazwa}: the file is opened, not refused as code`, async () => {
      const p = await zadanie('plan', {
        pliki: [{ sciezka: plik, rozmiar: 10, wskazany: false }],
      });
      assert.deepEqual(p.czytaj, [0]);
      assert.deepEqual(p.odmowy, []);
    });
  }

  it('several such files stand in one sentence, each by its name', async () => {
    const wszystko = Object.assign({}, ...Object.values(TYLKO_PROGRAM), ZWYKLY);
    const a = await schemat(wczytaj(zapisz(wszystko)));
    const nazwy = Object.values(TYLKO_PROGRAM).map((p) => Object.keys(p)[0]);
    assert.deepEqual([...a.tylkoProgram].sort(), [...nazwy].sort());
    const zdanie = a.niesprawdzone.find((x) =>
      x.startsWith('Tych plików ta strona nie czyta, czyta je program: stonekeep scan (4): '),
    );
    assert.ok(zdanie, a.niesprawdzone.join('\n'));
    for (const n of nazwy) assert.ok(zdanie.includes(n), n);
    assert.deepEqual(
      a.fields.map((f) => f.id),
      ['zamowienia.adres_dostawy'],
    );
  });

  it('a file of PHP, XML or TypeScript without such a schema is not named so', async () => {
    const a = await schemat(
      wczytaj(
        zapisz({
          ...ZWYKLY,
          'src/Entity/Pomocnik.php': '<?php\nnamespace App\\Entity;\nclass Pomocnik { public string $email; }\n',
          'database/migrations/readme.php': '<?php\nreturn [];\n',
          'config/doctrine/inne.orm.xml': '<?xml version="1.0"?>\n<lista><pozycja/></lista>\n',
          'src/db/schema.ts': 'export const wersja = 3;\n',
        }),
      ),
    );
    assert.deepEqual(a.tylkoProgram, []);
    assert.ok(!a.niesprawdzone.join('\n').includes('ta strona nie czyta'));
  });

  it('tells a migration in PHP by the marks of the program', async () => {
    const strona = await import('../podglad/zamiast/znaki-migracji.js');
    const program = await import('../../core/dist/parsers/php-migrations.js');
    const przyklady = join(repo, 'packages/core/test/schematy');
    const proby = [
      ...wszystkie(przyklady).map((n) => [n, readFileSync(join(przyklady, n), 'utf8')]),
      ...Object.values(TYLKO_PROGRAM).flatMap((p) => Object.entries(p)),
      ['database/migrations/a.php', '<?php class A { function up() {} }'],
      ['database/Migration/A.PHP', '<?php class A { FUNCTION UP () {} }'],
      ['src/a.php', '<?php class A { function up() {} }'],
      ['src/a.php', '<?php Schema :: create ("x", fn () => 1);'],
      ['src/a.php', '<?php $this->addSql("CREATE TABLE a (b int)");'],
      ['src/a.php', '<?php DB :: unprepared ("x"); DB::select("y");'],
      ['src/a.php', '<?php $this -> createTable ("x");'],
      ['migrations/x/a.php', '<?php echo 1;'],
      ['migrations/a.php.txt', '<?php function up() {}'],
    ];
    assert.ok(proby.length > 20, String(proby.length));
    let tak = 0;
    for (const [sciezka, tresc] of proby) {
      assert.equal(strona.isPhpMigrationPath(sciezka), program.isPhpMigrationPath(sciezka), sciezka);
      const znak = program.looksLikePhpMigration(tresc, sciezka);
      assert.equal(strona.looksLikePhpMigration(tresc, sciezka), znak, sciezka);
      tak += Number(znak);
    }
    assert.ok(tak >= 6 && tak < proby.length, String(tak));
  });
});

describe('what a person is told', () => {
  const jeden = (sql, ...reszta) =>
    schemat(
      [{ path: 'db/1.sql', bytes: new TextEncoder().encode(sql) }, ...reszta],
      [{ powod: 'kod', ile: 3, przyklady: ['a.js'] }],
    );

  it('no table is not "no personal data"', async () => {
    const a = await jeden('SELECT 1;');
    assert.equal(a.nothingRead, true);
    assert.equal(a.plik, undefined); // nothing to pass on
  });

  it('every result says what was not checked, also when nothing was found', async () => {
    const a = await jeden('CREATE TABLE t (a int, uwagi text);');
    assert.deepEqual(a.fields, []);
    assert.deepEqual(a.others, ['t.a', 't.uwagi']); // the scan asks nothing about a neutral table
    assert.match(a.plik, /Pozostałe pola, o które program nie pyta \(2\)/);
    assert.ok(a.niesprawdzone.some((x) => x.includes('kod programu')));
    assert.ok(a.niesprawdzone.some((x) => x.includes('Wartości w bazie')));
    for (const x of [...a.niesprawdzone]) assert.ok(a.plik.includes(x.slice(0, 40)), x);
  });

  it('what nobody can judge is counted in the headline and asked, apart from what was found', async () => {
    const a = await jeden(
      'CREATE TABLE klienci (id int, email text, uwagi text, wskaznik_qx text, nip char(10));\nCREATE TABLE firmy (id int, nazwa text, nip char(10));\nCREATE VIEW v AS SELECT * FROM inna;\n',
    );
    const pytane = a.pytania.map((f) => f.id);
    assert.ok(pytane.includes('klienci.uwagi') && pytane.includes('klienci.wskaznik_qx'));
    for (const id of pytane) assert.ok(!a.fields.some((f) => f.id === id), id);
    assert.equal(a.niewiadome, `nierozpoznane: ${pytane.length}, nieodczytane miejsca: 1`);
    const uwagi = a.pytania.find((f) => f.id === 'klienci.uwagi');
    assert.match(uwagi.pytanie, /ludzie mogą tu wpisać dane osobowe/);
    assert.match(a.powody['klienci.email'], /„mail”|„email”|„e mail”/);
    assert.ok(a.niesprawdzone.some((x) => /^db\/1\.sql, wiersz 3: widok „v”/.test(x)));
    // none of it waits for a decision
    for (const f of a.decyzje) assert.ok(!pytane.includes(f.id), f.id);
    for (const x of [a.plik, a.tekst]) {
      assert.match(x, /klienci\.uwagi/);
      assert.match(x, /ludzie mogą tu wpisać dane osobowe/);
      assert.match(x, /widok „v”/);
    }
    assert.match(a.plik, /<h2>Do sprawdzenia przez człowieka: \d/);
    assert.match(a.plik, /nierozpoznane: \d/);
    assert.match(a.tekst, /Tych pól program nie rozpoznał/);
  });

  it('compares with the saved map and puts new fields first', async () => {
    const stara = await jeden('CREATE TABLE t (email text, telefon text);');
    const mapa = { path: 'stonekeep-datamap.json', bytes: new TextEncoder().encode(stara.dataMap) };
    const a = await jeden('CREATE TABLE t (email text, pesel char(11), haslo text);', mapa);
    assert.deepEqual(a.changes.added.map((f) => f.id).sort(), ['t.haslo', 't.pesel']);
    assert.deepEqual(
      a.changes.gone.map((f) => f.id),
      ['t.telefon'],
    );
    assert.ok(a.decyzje[0].nowe);
    assert.match(a.plik, /Nowe pole: <code>t\.pesel<\/code>/);
    assert.match(a.tekst, /t\.pesel .*nowe/);
    assert.match(a.tekst, /npx\.cmd @stonekeep\/cli scan --dry-run/);
  });

  it('a broken map or settings file stops the analysis, like in the CLI', async () => {
    for (const path of ['stonekeep-datamap.json', 'stonekeep.config.json']) {
      const a = await jeden('CREATE TABLE t (email text);', {
        path,
        bytes: new TextEncoder().encode('{ "version": 1, '),
      });
      assert.deepEqual(a, { ustawienia: true });
    }
  });

  it('messages for a person are Polish', async () => {
    const a = await schemat(
      wczytaj(
        zapisz({
          'a.sql': 'CREATE TABLE a (\n email text,\n',
          'b.prisma': 'model X {\n email String\n',
          'c.entity.ts': '@Entity()\nexport class C {\n  @Column() email: string;\n',
          'd.yaml': 'openapi: 3.0.0\ncomponents: [zle\n',
          'e.sql': Buffer.from([0, 1, 2]),
          'p/1.sql': 'CREATE TABLE u (pesel text);',
          's/1.sql': 'CREATE TABLE u (email text);',
          's/2.sql': 'ALTER TABLE z DROP COLUMN a;',
          'p/2.sql': 'CREATE TABLE z (a text);',
        }),
      ),
    );
    assert.equal(a.incomplete.length, 5);
    for (const x of [...a.niesprawdzone, ...a.warnings])
      assert.doesNotMatch(x, /\b(the|could|not|with|table|skipped|defined|read)\b/i, x);
  });

  it('names from a file cannot become markup in the file that is passed on', async () => {
    const zle = '<img src=x onerror=alert(1)>';
    const a = await jeden(
      `CREATE TABLE "${zle}" ("pesel" text, "</code><script>x</script>" text);`,
    );
    assert.ok(a.fields.length > 0);
    assert.doesNotMatch(a.plik, /<img|<script|<iframe|onerror=alert\(1\)>/i);
    assert.match(a.plik, /&lt;img/);
    assert.match(a.plik, /default-src 'none'/);
  });
});

describe('files that stay closed', () => {
  const powody = async (nazwy, wskazany = false, rozmiar = 10) => {
    const p = await zadanie('plan', {
      pliki: nazwy.map((sciezka) => ({ sciezka, rozmiar, wskazany })),
    });
    const out = Object.fromEntries(p.czytaj.map((i) => [nazwy[i], 'czytam']));
    for (const o of p.odmowy) for (const x of o.przyklady) out[x] = o.powod;
    return out;
  };
  const przypadki = {
    sekret: [
      '.env',
      '.env.local',
      'app/.env.production',
      'prod.env',
      'klucz.pem',
      'server.key',
      'cert.p12',
      'id_rsa',
      'id_ed25519.pub',
      '.npmrc',
      '.pgpass',
      'credentials.json',
      'google-service-account.json',
      'secrets.yaml',
      'app.secret.json',
      'terraform.tfstate',
      'terraform.tfstate.backup',
      'schema.sql.gpg',
    ],
    archiwum: ['raport.zip', 'kopia.tar.gz', 'db.sql.gz', 'a.7z', 'b.rar', 'C.ZIP'],
    kod: [
      'index.js',
      'app.tsx',
      'src/server.ts',
      'typy.d.ts',
      'm.py',
      'db.php',
      'app/Http/Controllers/KlientController.php',
      'database/seeders/DatabaseSeeder.php',
      'strona.html',
    ],
    dane: ['klienci.csv', 'baza.sqlite', 'backup.bak', 'x.dump', 'lista.xlsx'],
    folder: ['node_modules/a/schema.sql', '.git/x.sql', 'dist/schema.prisma'],
    inne: ['README.md', 'Dockerfile', 'logo.png', 'apps/x/stonekeep.config.json'],
    json: ['package.json', 'config.json', 'pl.json', 'docker-compose.yml', 'values.yaml'],
    czytam: [
      'db/001.sql',
      'db/004_password_resets.sql',
      'db/refresh_tokens.sql',
      'prisma/schema.prisma',
      'src/user.entity.ts',
      'src/entities/User.ts',
      'openapi.yaml',
      'docs/api/v1.json',
      'user.schema.json',
      'stonekeep.config.json',
      'stonekeep-datamap.json',
    ],
  };
  for (const [powod, nazwy] of Object.entries(przypadki))
    it(`${powod}: ${nazwy.slice(0, 3).join(', ')}...`, async () => {
      const r = await powody(nazwy);
      for (const n of nazwy) assert.equal(r[n], powod, n);
    });

  it('pointing at a JSON or YAML file opens it, but never a file of secrets', async () => {
    const r = await powody(['klient.json', 'credentials.json', '.env', 'kod.js'], true);
    assert.deepEqual(r, {
      'klient.json': 'czytam',
      'credentials.json': 'sekret',
      '.env': 'sekret',
      'kod.js': 'kod',
    });
  });

  it('big files, too many files and too many bytes are named, not cut quietly', async () => {
    assert.equal((await powody(['zrzut.sql'], true, 6e6))['zrzut.sql'], 'duzy');
    const wiele = Array.from({ length: 2500 }, (_, i) => `db/${i}.sql`);
    const p = await zadanie('plan', {
      pliki: wiele.map((sciezka) => ({ sciezka, rozmiar: 1, wskazany: false })),
    });
    assert.equal(p.czytaj.length, 2000);
    assert.deepEqual([p.odmowy[0].powod, p.odmowy[0].ile], ['limit', 500]);
    const ciezkie = await zadanie('plan', {
      pliki: wiele.slice(0, 10).map((sciezka) => ({ sciezka, rozmiar: 4e6, wskazany: false })),
    });
    assert.ok(ciezkie.bajty <= 30 * 1024 * 1024);
    assert.ok(ciezkie.odmowy[0].ile > 0);
  });

  it('a big file that reached the scanner all the same would be a gap, not "no schema"', async () => {
    const bytes = new Uint8Array(6 * 1024 * 1024).fill(32);
    bytes.set(new TextEncoder().encode('{"a":1}'));
    const a = await schemat([
      { path: 'db/1.sql', bytes: new TextEncoder().encode('CREATE TABLE k (email text);') },
      { path: 'wielki.json', bytes },
    ]);
    assert.ok(
      a.niesprawdzone.some((x) => x.includes('wielki.json')),
      JSON.stringify([a.niesprawdzone, a.warnings, a.incomplete]),
    );
  });

  it('the choice by name loses no personal field of the fixtures', async () => {
    const dir = join(repo, 'fixtures');
    const nazwy = wszystkie(dir);
    const p = await zadanie('plan', {
      pliki: nazwy.map((sciezka) => ({ sciezka, rozmiar: 1, wskazany: false })),
    });
    const a = await schemat(
      wczytaj(
        dir,
        p.czytaj.map((i) => nazwy[i]),
      ),
    );
    assert.deepEqual(
      a.fields.map((f) => f.id),
      cli(dir).fields.map((f) => f.id),
    );
  });
});

describe('a report', () => {
  const ORYGINAL = join(site, 'przyklad/raport');
  const kopia = () => {
    const dir = join(folder(), 'raport');
    cpSync(ORYGINAL, dir, { recursive: true });
    return dir;
  };
  const otworz = (dir, suma = '') => zadanie('raport', { pliki: wczytaj(dir), suma });
  const sumaPliku = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
  /** Changes the model and writes a manifest that fits again: what a careful forger would do. */
  const podrob = (dir, zmien, { manifest = (m) => m } = {}) => {
    const plik = join(dir, 'raport-dla-klienta.json');
    writeFileSync(plik, JSON.stringify(zmien(JSON.parse(readFileSync(plik, 'utf8')))));
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    for (const f of m.files) {
      f.size = readFileSync(join(dir, f.path)).length;
      f.sha256 = sumaPliku(join(dir, f.path));
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest(m)));
  };

  it('the example opens, fits its manifest, and its page says the same as its data', async () => {
    const w = await otworz(ORYGINAL);
    assert.equal(w.stan, 'zgodny');
    assert.equal(w.strona, 'zgodna');
    assert.equal(w.suma, sumaPliku(join(ORYGINAL, 'manifest.json')));
    assert.ok(w.raport.openCount > 0);
  });

  it('agrees with `stonekeep report verify` about the sum', async () => {
    const suma = sumaPliku(join(ORYGINAL, 'manifest.json'));
    assert.equal((await otworz(ORYGINAL, suma)).stan, 'zgodny');
    const inna = await otworz(ORYGINAL, '0'.repeat(64));
    assert.equal(inna.stan, 'zmieniony');
    assert.deepEqual(inna.problemy, [{ code: 'changed_file', path: 'manifest.json' }]);
  });

  it('one changed byte, a missing and an added file are recognised', async () => {
    const bajt = kopia();
    const f = join(bajt, 'raport-dla-klienta.html');
    const b = readFileSync(f);
    b[400] ^= 1;
    writeFileSync(f, b);
    assert.deepEqual((await otworz(bajt)).problemy, [
      { code: 'changed_file', path: 'raport-dla-klienta.html' },
    ]);
    const brak = kopia();
    rmSync(join(brak, 'zalacznik-techniczny.json'));
    assert.equal((await otworz(brak)).stan, 'zmieniony');
    const dodany = kopia();
    writeFileSync(join(dodany, 'nowy.html'), 'x');
    assert.equal((await otworz(dodany)).stan, 'zmieniony');
  });

  it('a changed page with a new manifest is caught by comparing it with the data', async () => {
    const dir = kopia();
    const f = join(dir, 'raport-dla-klienta.html');
    writeFileSync(f, readFileSync(f, 'utf8').replace('Symulacja', 'Zamknięte'));
    podrob(dir, (m) => m);
    const w = await otworz(dir);
    assert.equal(w.stan, 'zgodny'); // the manifest alone cannot tell
    assert.equal(w.strona, 'inna');
  });

  it('an unknown version is refused, in the manifest and in the model', async () => {
    const m = kopia();
    podrob(m, (x) => x, { manifest: (x) => ({ ...x, version: 2 }) });
    const w = await otworz(m);
    assert.equal(w.stan, 'wersja');
    assert.equal(w.raport, undefined);
    const d = kopia();
    podrob(d, (x) => ({ ...x, version: 7 }));
    const w2 = await otworz(d);
    assert.equal(w2.stan, 'wersja');
    assert.equal(w2.raport, undefined);
  });

  it('a model that contradicts itself or has other fields is not shown', async () => {
    const zmiany = {
      'closed with open tasks': (x) => ({ ...x, simulation: false, state: 'closed' }),
      'a wrong count': (x) => ({ ...x, openCount: 0 }),
      'fewer open fields than it lists': (x) => ({ ...x, toCheck: { ...x.toCheck, total: 0 } }),
      'an unknown field': (x) => ({ ...x, html: '<b>x</b>' }),
      'an object instead of text': (x) => ({ ...x, client: { toString: 'x' } }),
      'an endless text': (x) => ({ ...x, client: 'x'.repeat(5000) }),
      'too many rows': (x) => ({ ...x, scope: { checked: Array(5000).fill('x'), notChecked: [] } }),
      'a date that is none': (x) => ({ ...x, createdOn: 'javascript:alert(1)' }),
      null: () => null,
    };
    for (const [nazwa, zmien] of Object.entries(zmiany)) {
      const dir = kopia();
      podrob(dir, zmien);
      const w = await otworz(dir);
      assert.equal(w.stan, 'nieczytelny', nazwa);
      assert.equal(w.raport, undefined, nazwa);
    }
  });

  it('no manifest, a broken one and an unsafe path inside it', async () => {
    const bez = kopia();
    rmSync(join(bez, 'manifest.json'));
    assert.equal((await otworz(bez)).stan, 'manifest');
    const zly = kopia();
    writeFileSync(join(zly, 'manifest.json'), '{"version":1');
    assert.equal((await otworz(zly)).stan, 'manifest');
    const wyjscie = kopia();
    podrob(wyjscie, (x) => x, {
      manifest: (m) => ({
        ...m,
        files: [...m.files, { path: '../../haslo.json', size: 1, sha256: '0'.repeat(64) }],
      }),
    });
    const w = await otworz(wyjscie);
    assert.equal(w.stan, 'zmieniony');
    assert.ok(w.problemy.some((p) => p.code === 'unsafe_path'));
  });

  it('archives, scripts, pictures and huge files are refused by name and size', async () => {
    const zle = await zadanie('nazwyRaportu', {
      pliki: [
        { sciezka: 'manifest.json', rozmiar: 800 },
        { sciezka: 'raport.zip', rozmiar: 42_000 },
        { sciezka: 'x.svg', rozmiar: 10 },
        { sciezka: 'x.js', rozmiar: 10 },
        { sciezka: 'wielki.json', rozmiar: 5 * 1024 * 1024 },
      ],
    });
    assert.deepEqual(zle, ['raport.zip', 'x.svg', 'x.js', 'wielki.json']);
  });
});

describe('the report of a change', () => {
  const git = (dir, ...a) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...a], {
      stdio: 'ignore',
    });
  const polecenie = (dir, ...a) =>
    execFileSync(process.execPath, [CLI, ...a], { cwd: dir, stdio: 'ignore' });
  /** Written by the real program in a real repository, once. */
  let wzor;
  const raportZmiany = () => {
    if (!wzor) {
      const dir = zapisz({
        'db/1.sql': 'CREATE TABLE users (id int, email text, tel text, uwagi text);\n',
      });
      git(dir, 'init', '-q', '-b', 'main');
      polecenie(dir, 'scan');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'a');
      git(dir, 'switch', '-q', '-c', 'b');
      writeFileSync(
        join(dir, 'db/2.sql'),
        'ALTER TABLE users ADD pesel char(11);\nALTER TABLE users DROP COLUMN tel;\n',
      );
      polecenie(dir, 'scan');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'b');
      polecenie(dir, 'report', 'create', '--client', 'Sklep', '--base', 'main', '-o', 'raport');
      wzor = join(dir, 'raport');
    }
    const kopia = join(folder(), 'raport');
    cpSync(wzor, kopia, { recursive: true });
    return kopia;
  };
  const otworz = (dir) => zadanie('raport', { pliki: wczytaj(dir), suma: '' });
  const podrob = (dir, zmien) => {
    const plik = join(dir, 'raport-zmiany.json');
    writeFileSync(plik, JSON.stringify(zmien(JSON.parse(readFileSync(plik, 'utf8')))));
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    for (const f of m.files) {
      const b = readFileSync(join(dir, f.path));
      f.size = b.length;
      f.sha256 = createHash('sha256').update(b).digest('hex');
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m));
  };

  it('opens, fits its manifest, and its page says the same as its data', async () => {
    const w = await otworz(raportZmiany());
    assert.equal(w.stan, 'zgodny');
    assert.equal(w.strona, 'zgodna');
    assert.equal(w.raport.kind, 'change');
    assert.deepEqual(
      w.raport.added.map((f) => [f.name, f.file, f.line]),
      [['users.pesel', 'db/2.sql', 1]],
    );
    assert.equal(w.raport.openCount, 1);
    assert.deepEqual(
      w.raport.toCheck.fields.map((f) => [f.name, f.line]),
      [['users.uwagi', 1]],
    );
  });

  it('one changed byte is recognised', async () => {
    const dir = raportZmiany();
    const f = join(dir, 'raport-zmiany.json');
    writeFileSync(f, readFileSync(f, 'utf8').replace('users.pesel', 'users.login'));
    const w = await otworz(dir);
    assert.equal(w.stan, 'zmieniony');
    assert.deepEqual(w.problemy, [{ code: 'changed_file', path: 'raport-zmiany.json' }]);
  });

  it('a model that contradicts itself is not shown, also with a manifest that fits', async () => {
    const zmiany = {
      'decided with an open question': (x) => ({ ...x, state: 'decided' }),
      'nothing changed, with fields': (x) => ({ ...x, state: 'no_change', openCount: 0 }),
      'a wrong count': (x) => ({ ...x, openCount: 0 }),
      'gaps that the state hides': (x) => ({ ...x, gaps: ['brakuje pliku'] }),
      'an unknown field': (x) => ({ ...x, html: '<b>x</b>' }),
      'a line that is no number': (x) => ({
        ...x,
        added: x.added.map((f) => ({ ...f, line: '<b>1</b>' })),
      }),
    };
    for (const [nazwa, zmien] of Object.entries(zmiany)) {
      const dir = raportZmiany();
      podrob(dir, zmien);
      const w = await otworz(dir);
      assert.equal(w.stan, 'nieczytelny', nazwa);
      assert.equal(w.raport, undefined, nazwa);
    }
  });

  it('a newer version is refused', async () => {
    const dir = raportZmiany();
    podrob(dir, (x) => ({ ...x, version: 2 }));
    assert.equal((await otworz(dir)).stan, 'wersja');
  });
});

it('the file name that stands in for ropa.ts is the one of the core', async () => {
  const { ROPA_FILENAME } = await import('../podglad/zamiast/ropa.js');
  const rdzen = readFileSync(join(repo, 'packages/core/src/ropa.ts'), 'utf8');
  assert.ok(rdzen.includes(`export const ROPA_FILENAME = '${ROPA_FILENAME}';`));
});

it('the worker stays inside its context: no require and no network is even looked for', () => {
  for (const x of [
    'require(',
    'process.',
    'fetch(',
    'XMLHttpRequest',
    'importScripts',
    'WebSocket',
  ])
    assert.ok(!kod.includes(x), x);
  assert.ok(existsSync(CLI));
});
