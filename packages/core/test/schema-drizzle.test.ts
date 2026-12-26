/**
 * Tables of Drizzle ORM. The example project (an invented Polish school) and the list of its columns
 * were written before the parser (the columns under the names of the database; they were renamed to
 * the keys when a measurement of flows showed that the keys are what the code follows); the cases under "single constructs", "several kinds" and "hostile"
 * after it. The files of the example end in `.ts.txt`, so that the compiler of this repository does
 * not take them for its own code; the test reads them as `.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { categories, example, inFolder, measure, read } from './schema-kinds.js';

const SCHOOL = example('drizzle-szkola');
function school(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(SCHOOL, dir), { withFileTypes: true })) {
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else out[rel.replace(/\.txt$/, '')] = readFileSync(join(SCHOOL, rel), 'utf8');
    }
  };
  walk('');
  return out;
}
const lineOf = (file: string, text: string): number => {
  const src = school()[file] ?? '';
  const at = src.indexOf(text);
  if (at === -1) throw new Error(`"${text}" is not in ${file}`);
  return src.slice(0, at).split('\n').length;
};
const S = 'src/db/schema/';

const TABLES: Record<string, string[]> = {
  uczniowie: [
    'id',
    'imie',
    'nazwisko',
    'pesel',
    'dataUrodzenia',
    'plec',
    'adresZamieszkania',
    'klasaId',
    'orzeczenieONiepelnosprawnosci',
    // spread from wspolne.ts
    'utworzono',
    'zmieniono',
  ],
  // the callback form; two columns without a name take the name of their key
  opiekunowie: ['id', 'uczenId', 'imieINazwisko', 'telefon', 'email'],
  klasy: ['id', 'nazwa', 'rokSzkolny', 'wychowawcaId'],
  nauczyciele: ['id', 'imie', 'nazwisko', 'emailSluzbowy', 'nip', 'numerKonta'],
  // in the schema `dziennik`
  oceny: ['id', 'uczenId', 'przedmiot', 'ocena', 'uwagaNauczyciela'],
  // `pgTable as tabela`
  karty_zdrowia: ['id', 'uczenId', 'alergie', 'lekiStale', 'grupaKrwi'],
  // listed under the name as written, and said: a creator changes the name
  sale: ['id', 'numer'],
  // without the columns spread from a package, and said
  wycieczki: ['id', 'cel'],
};
const COLUMNS = Object.entries(TABLES).flatMap(([t, cs]) => cs.map((c) => `${t}.${c}`));
const UNREAD = [
  `${S}nieczytelne.ts:${lineOf(`${S}nieczytelne.ts`, "tworz('sale'")}`,
  `${S}nieczytelne.ts:${lineOf(`${S}nieczytelne.ts`, 'pgTable(`archiwum_')}`,
  `${S}nieczytelne.ts:${lineOf(`${S}nieczytelne.ts`, '...obce')}`,
  `${S}nieczytelne.ts:${lineOf(`${S}nieczytelne.ts`, "pgTable('zgody'")}`,
  `${S}nieczytelne.ts:${lineOf(`${S}nieczytelne.ts`, "pgView('widok_uczniow'")}`,
];

describe('the school: tables of Drizzle', () => {
  const got = read(school());

  it('measure: every column found once, none invented, every unread place named', () => {
    const m = measure(got, { columns: COLUMNS, unread: UNREAD });
    expect(m.missed).toEqual([]);
    expect(m.wrong).toEqual([]);
    expect(`${m.found} of ${m.all}`).toBe('40 of 40');
    expect(`${m.named} of ${m.unread}`).toBe('5 of 5');
    expect(got.named).toEqual([...UNREAD].sort());
    expect(new Set(got.ids).size).toBe(got.ids.length);
    expect(got.incomplete).toEqual([]);
  });

  it('a column carries its file and line, its type and its key', () => {
    expect(got.field('uczniowie.pesel')).toMatchObject({
      source: 'drizzle',
      rawType: 'char',
      fullType: 'char(11)',
      location: {
        file: `${S}uczniowie.ts`,
        line: lineOf(`${S}uczniowie.ts`, "pesel: char('pesel', { length: 11 }).notNull()"),
      },
    });
    expect(got.field('uczniowie.id')).toMatchObject({ primaryKey: true, rawType: 'serial' });
    // the key of the code is the field; the column of the database stands beside it
    expect(got.field('uczniowie.dataUrodzenia')?.columnName).toBe('data_urodzenia');
    expect(got.field('uczniowie.pesel')?.columnName).toBeUndefined();
    expect(got.field('uczniowie.plec')?.rawType).toBe('plec');
    expect(got.field('opiekunowie.telefon')).toMatchObject({
      rawType: 'varchar',
      fullType: 'varchar(20)',
    });
    expect(got.field('opiekunowie.id')).toMatchObject({ primaryKey: true, rawType: 'serial' });
  });

  it('a reference names the table of the variable, also across files and over several lines', () => {
    expect(got.field('uczniowie.klasaId')?.references).toBe('klasy');
    expect(got.field('klasy.wychowawcaId')?.references).toBe('nauczyciele');
    expect(got.field('opiekunowie.uczenId')?.references).toBe('uczniowie');
    expect(got.field('karty_zdrowia.uczenId')?.references).toBe('uczniowie');
  });

  it('columns spread from another file point at that file; a schema is kept', () => {
    expect(got.field('uczniowie.utworzono')).toMatchObject({
      rawType: 'timestamp',
      location: { file: `${S}wspolne.ts`, line: 5 },
    });
    expect(got.field('oceny.ocena')).toMatchObject({ schema: 'dziennik', rawType: 'smallint' });
    expect(got.field('uczniowie.pesel')?.schema).toBeUndefined();
  });

  it('what is no table is none: a comment, an enum, a form, an HTML table, rows of a seed', () => {
    expect(got.ids.filter((id) => /zakomentowana|plec\.|formularz|widok|seed/i.test(id))).toEqual(
      [],
    );
    expect(got.ids.filter((id) => /numerLegitymacji|archiwum|zgody/.test(id))).toEqual([]);
    expect(Object.keys(TABLES).sort()).toEqual(
      [...new Set(got.fields.map((f) => f.entity))].sort(),
    );
  });

  it('each unread place says what it is', () => {
    const what = Object.fromEntries(got.notChecked.map((n) => [n.line ?? 0, n]));
    const line = (text: string): number => lineOf(`${S}nieczytelne.ts`, text);
    expect(what[line("tworz('sale'")]?.what).toContain('gets its real name from a function');
    expect(what[line('pgTable(`archiwum_')]?.what).toContain('name is made at run time');
    expect(what[line('...obce')]).toMatchObject({ kind: 'base', name: 'obce' });
    expect(what[line("pgTable('zgody'")]?.what).toContain('columns are not written in place');
    expect(what[line("pgView('widok_uczniow'")]).toMatchObject({
      kind: 'view',
      name: 'widok_uczniow',
    });
  });

  it('the scan finds the personal data of the school and leaves the classes alone', () => {
    const { map, asked } = inFolder(school(), categories);
    const known = new Set([...Object.keys(map), ...asked]);
    for (const id of [
      'uczniowie.pesel',
      'uczniowie.nazwisko',
      'uczniowie.dataUrodzenia',
      'uczniowie.adresZamieszkania',
      'opiekunowie.telefon',
      'opiekunowie.email',
      'nauczyciele.nip',
      'nauczyciele.numerKonta',
      'karty_zdrowia.alergie',
    ])
      expect(known.has(id), id).toBe(true);
    expect(map['uczniowie.pesel']).toBe('government_id');
    expect(Object.keys(map).filter((id) => /^(?:klasy|sale)\./.test(id))).toEqual([]);
  });
});

const PG = `import { integer, pgTable, serial, text, varchar } from 'drizzle-orm/pg-core';\n`;

describe('single constructs', () => {
  it('MySQL, SQLite and SingleStore; a namespace import; require', () => {
    const got = read({
      'src/db/a.ts': `import { mysqlTable, varchar } from 'drizzle-orm/mysql-core';\nexport const a = mysqlTable('a', { pesel: varchar('pesel', { length: 11 }) });\n`,
      'src/db/b.ts': `import * as s from "drizzle-orm/sqlite-core";\nexport const b = s.sqliteTable("b", { pesel: s.text("pesel") });\n`,
      'src/db/c.ts': `import { singlestoreTable, text } from 'drizzle-orm/singlestore-core';\nexport const c = singlestoreTable('c', { pesel: text() });\n`,
      'db/d.js': `const { pgTable, text: tekst } = require('drizzle-orm/pg-core');\nmodule.exports.d = pgTable('d', { pesel: tekst('nr_pesel') });\n`,
    });
    expect(got.ids).toEqual(['a.pesel', 'b.pesel', 'c.pesel', 'd.pesel']);
    expect(got.field('a.pesel')?.fullType).toBe('varchar(11)');
    expect(got.field('d.pesel')).toMatchObject({ rawType: 'tekst', columnName: 'nr_pesel' });
    expect(got.named).toEqual([]);
  });

  it('a callback with a body and return; quoted keys; a column from a variable is listed and said', () => {
    const got = read({
      'src/db/a.ts': `${PG}const kolumnaEmail = varchar('adres_email', { length: 180 });\nconst id = serial('id');\nexport const a = pgTable('a', (t) => {\n  return {\n    id,\n    'nr-domu': t.text('nr_domu'),\n    email: kolumnaEmail,\n  };\n});\n`,
    });
    expect(got.ids).toEqual(['a.email', 'a.id', 'a.nr-domu']);
    expect(got.named).toEqual(['src/db/a.ts:6', 'src/db/a.ts:8']);
    expect(got.notChecked[0]?.what).toContain('comes from a variable');
  });

  it('the columns of a table given by a variable of the files are read', () => {
    const got = read({
      'src/db/a.ts': `${PG}const kolumny = { id: serial('id'), pesel: varchar('pesel', { length: 11 }) };\nexport const a = pgTable('a', kolumny);\nexport const b = pgTable('b', { ...kolumny, nip: text('nip') });\n`,
    });
    expect(got.ids).toEqual(['a.id', 'a.pesel', 'b.id', 'b.nip', 'b.pesel']);
    expect(got.named).toEqual([]);
  });

  it('a name with a control character or made at run time is refused and named; quotes stay', () => {
    const got = read({
      'src/db/a.ts': `${PG}const p = 'x';\nexport const a = pgTable('a', {\n  zla: text('zl\\na'),\n  dynamiczna: text(\`kol_\${p}\`),\n  zmienna: text(p),\n  cudzyslow: text("o'sob\\"a"),\n  dobra: text('dobra'),\n});\nexport const b = pgTable('b' + p, { pesel: text('pesel') });\nexport const c = pgTable(p, { pesel: text('pesel') });\n`,
    });
    expect(got.ids).toEqual(['a.dobra']);
    expect(got.named).toEqual([
      'src/db/a.ts:10',
      'src/db/a.ts:11',
      'src/db/a.ts:4',
      'src/db/a.ts:5',
      'src/db/a.ts:6',
      'src/db/a.ts:7',
    ]);
  });

  it('a schema whose name is made at run time: the tables are listed without it, and it is said', () => {
    const got = read({
      'src/db/a.ts': `import { pgSchema, text } from 'drizzle-orm/pg-core';\nconst s = pgSchema(process.env.SCHEMA ?? 'x');\nexport const a = s.table('a', { pesel: text('pesel') });\nexport const w = s.view('w').as((q) => q);\n`,
    });
    expect(got.ids).toEqual(['a.pesel']);
    expect(got.field('a.pesel')?.schema).toBeUndefined();
    expect(got.named).toEqual(['src/db/a.ts:2', 'src/db/a.ts:4']);
  });

  it('a table call in a text or of another library is no table; one without the import stays named', () => {
    const got = read({
      'src/db/a.ts': `${PG}const opis = "pgTable('falszywa', { pesel: text('pesel') })";\nexport const a = pgTable('a', { opis: text('opis').default("x = pgTable('b', {})") });\n`,
      'src/app/b.ts': `import { pgTable } from '../moje-narzedzia';\nexport const x = pgTable('raport', { pesel: 1 });\n`,
      'src/db/schema.ts': `import { pgTable, text } from '../core';\nexport const u = pgTable('u', { pesel: text('pesel') });\n`,
    });
    expect(got.ids).toEqual(['a.opis']);
    expect(got.notChecked.map((n) => `${n.file} ${n.name ?? ''}`).sort()).toEqual([
      'src/app/b.ts Drizzle',
      'src/db/schema.ts Drizzle',
    ]);
  });
});

describe('several kinds in one project', () => {
  const schema = `${PG}export const klienci = pgTable('klienci', {\n  id: serial('id').primaryKey(),\n  pesel: varchar('pesel', { length: 11 }),\n  telefonDodatkowy: text('telefon_dodatkowy'),\n});\n`;

  it('the migrations Drizzle wrote lie beside the schema: the field of the SQL stays, once', () => {
    const got = read({
      'src/db/schema.ts': schema,
      'drizzle/0000_init.sql': `CREATE TABLE "klienci" (\n  "id" serial PRIMARY KEY NOT NULL,\n  "pesel" varchar(11)\n);\n`,
    });
    expect(got.fields.map((f) => `${f.entity}.${f.field} ${f.source}`).sort()).toEqual([
      'klienci.id sql',
      'klienci.pesel sql',
      'klienci.telefonDodatkowy drizzle',
    ]);
    expect(got.warnings.filter((w) => /differ/i.test(w))).toEqual([]);
  });

  it('the same table name in another project of the repository is not taken for the double', () => {
    const got = read({
      'apps/api/src/db/schema.ts': schema,
      'apps/stary/schema.sql': `CREATE TABLE klienci (id INT, pesel CHAR(11));\n`,
    });
    expect(got.fields.map((f) => `${f.entity}.${f.field} ${f.source}`).sort()).toEqual([
      'klienci.id drizzle',
      'klienci.id sql',
      'klienci.pesel drizzle',
      'klienci.pesel sql',
      'klienci.telefonDodatkowy drizzle',
    ]);
  });

  it('entities of TypeORM in the same project are read as before', () => {
    const got = read({
      'src/db/schema.ts': schema,
      'src/entity/User.ts': `import { Column, Entity } from 'typeorm';\n@Entity()\nexport class User {\n  @Column()\n  email: string;\n}\n`,
    });
    expect(got.ids).toEqual([
      'User.email',
      'klienci.id',
      'klienci.pesel',
      'klienci.telefonDodatkowy',
    ]);
  });
});

describe('hostile files', () => {
  const timed = (files: Record<string, string>): ReturnType<typeof read> => {
    const start = Date.now();
    const got = read(files);
    expect(Date.now() - start).toBeLessThan(20_000);
    return got;
  };

  it('a table of twenty thousand columns, and two thousand tables', () => {
    const columns = Array.from({ length: 20_000 }, (_, i) => `  k${i}: text('k${i}'),`).join('\n');
    const tables = Array.from(
      { length: 2000 },
      (_, i) => `export const t${i} = pgTable('t${i}', { pesel: text('pesel') });`,
    ).join('\n');
    const got = timed({
      'src/db/a.ts': `${PG}export const a = pgTable('a', {\n${columns}\n});\n${tables}\n`,
    });
    expect(got.fields).toHaveLength(22_000);
  });

  it('a megabyte of table calls that never close, and tables nested in tables', () => {
    const open = timed({ 'src/db/a.ts': `${PG}${"pgTable('a', {".repeat(70_000)}\n` });
    expect(open.ids).toEqual([]);
    expect(open.incomplete.join('\n')).toContain('never close');
    const nested = timed({
      'src/db/a.ts': `${PG}export const a = ${"pgTable('a', { x: ".repeat(30_000)}text('x')${' })'.repeat(30_000)};\n`,
    });
    expect(nested.ids.length + nested.named.length + nested.incomplete.length).toBeGreaterThan(0);
  });

  it('a megabyte in a name, in blanks and in an unclosed text', () => {
    const got = timed({
      'src/db/a.ts': `${PG}export const a = pgTable('a', {\n  pesel: text('${'p'.repeat(1_000_000)}'),\n  nip${' '.repeat(1_000_000)}: text('nip'),\n});\nexport const b = pgTable('b', { opis: text('nigdy nie zamkniety\n`,
    });
    expect(got.ids).toContain('a.nip');
    expect(got.incomplete.join('\n')).toMatch(/A name of 1000000 characters/);
  });

  it('objects of columns that spread each other in a circle', () => {
    const got = timed({
      'src/db/a.ts': `${PG}const x = { ...y, a: text('a') };\nconst y = { ...x, b: text('b') };\nexport const t = pgTable('t', { ...x, c: text('c') });\n`,
    });
    expect(got.ids).toEqual(expect.arrayContaining(['t.a', 't.b', 't.c']));
    expect(got.named.length).toBeGreaterThan(0);
  });
});
