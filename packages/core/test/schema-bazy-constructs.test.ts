/**
 * Single constructs and hostile files of the kinds of `schema-bazy.test.ts`. These cases were written with the
 * readers, on the development side: they say what a reader does at its edges, and that it ends.
 */
import { describe, expect, it } from 'vitest';
import { read } from './schema-kinds.js';

const M = "const mongoose = require('mongoose');\n";

describe('SQL of other servers', () => {
  it('a name with dots inside backticks stays one name where nothing speaks of BigQuery', () => {
    const r = read({
      'db/a.sql': 'CREATE TABLE `moja.tabela` (id int, x int CHECK (x < 5), y int);',
    });
    expect(r.ids).toEqual(['moja.tabela.id', 'moja.tabela.x', 'moja.tabela.y']);
    expect(r.field('moja.tabela.id')?.schema).toBeUndefined();
  });

  it('BigQuery: the path in backticks is split, the dataset is the schema', () => {
    const r = read({ 'db/a.sql': 'CREATE TABLE `projekt-1.zbior.t` (id INT64, s STRING);' });
    expect(r.ids).toEqual(['t.id', 't.s']);
    expect(r.field('t.id')?.schema).toBe('zbior');
  });

  it('a comparison is no type with brackets: the columns behind CHECK stay apart', () => {
    const r = read({
      'db/a.sql':
        'CREATE TABLE t (a int CHECK (a < 5), b int DEFAULT 1, c int CHECK (c > a), d array<int>, e int);',
    });
    expect(r.ids).toEqual(['t.a', 't.b', 't.c', 't.d', 't.e']);
    expect(r.field('t.d')?.rawType).toBe('array<int>');
  });

  it('Hive and Spark: a map is one column, a struct with names has fields, one without is one column', () => {
    const r = read({
      'db/a.sql':
        'CREATE TABLE h (m map<string,int>, s struct<a:int,b:string>, t struct<int,string>, u array<array<struct<q int>>>, v int);',
    });
    expect(r.ids).toEqual(['h.m', 'h.s.a', 'h.s.b', 'h.t', 'h.u[][].q', 'h.v']);
    expect(r.field('h.s.b')?.rawType).toBe('string');
  });

  it('a STRUCT that is dropped, renamed or made again takes its fields with it', () => {
    const r = read({
      'db/a.sql': [
        'CREATE TABLE z.t (id INT64, a STRUCT<x STRING, y STRING>, b STRUCT<k STRING>, c STRUCT<m STRING>);',
        'ALTER TABLE z.t DROP COLUMN a;',
        'ALTER TABLE z.t RENAME COLUMN b TO bb;',
        'ALTER TABLE z.t ADD COLUMN c STRING;',
      ].join('\n'),
    });
    expect(r.ids).toEqual(['t.bb.k', 't.c', 't.id']);
  });

  it('the type of a column ends before OPTIONS, a masking policy and a tag; a description is no type', () => {
    const r = read({
      'db/a.sql': [
        'CREATE TABLE z.t (a STRING(20) OPTIONS(description="opis a"), b INT64 OPTIONS(description=\'opis b\'));',
        "CREATE TABLE s (c VARCHAR(9) WITH MASKING POLICY p.q COMMENT 'opis c', d NUMBER WITH TAG (x.y = 'z'), e VARCHAR MASKING POLICY m);",
        "ALTER TABLE s ALTER COLUMN d COMMENT 'opis d';",
      ].join('\n'),
    });
    expect(
      ['t.a', 't.b', 's.c', 's.d', 's.e'].map((id) => [r.field(id)?.rawType, r.field(id)?.comment]),
    ).toEqual([
      ['STRING(20)', 'opis a'],
      ['INT64', 'opis b'],
      ['VARCHAR(9)', 'opis c'],
      ['NUMBER', 'opis d'],
      ['VARCHAR', undefined],
    ]);
  });

  it('SQL Server: MS_Description by position and by name, of a column only, also updated', () => {
    const r = read({
      'db/a.sql': [
        'CREATE TABLE dbo.T (A int, B int, C int)',
        'GO',
        "EXEC sp_addextendedproperty N'MS_Description', N'opis ''A''', N'SCHEMA', N'dbo', N'TABLE', N'T', N'COLUMN', N'A'",
        'GO',
        "EXEC sys.sp_addextendedproperty @level2name=N'B', @name=N'MS_Description', @value=N'opis B', @level0type=N'SCHEMA', @level0name=N'dbo', @level1type=N'TABLE', @level1name=N'T', @level2type=N'COLUMN'",
        'GO',
        "EXEC sp_updateextendedproperty @name=N'MS_Description', @value=N'nowy opis B', @level0type=N'SCHEMA', @level0name=N'dbo', @level1type=N'TABLE', @level1name=N'T', @level2type=N'COLUMN', @level2name=N'B'",
        'GO',
        "EXEC sp_addextendedproperty @name=N'MS_Description', @value=N'opis tabeli', @level0type=N'SCHEMA', @level0name=N'dbo', @level1type=N'TABLE', @level1name=N'T'",
        'GO',
        "EXEC sp_addextendedproperty @name=N'Inna', @value=N'nie opis', @level0type=N'SCHEMA', @level0name=N'dbo', @level1type=N'TABLE', @level1name=N'T', @level2type=N'COLUMN', @level2name=N'C'",
      ].join('\n'),
    });
    expect(['T.A', 'T.B', 'T.C'].map((id) => r.field(id)?.comment)).toEqual([
      "opis 'A'",
      'nowy opis B',
      undefined,
    ]);
    expect(r.notChecked).toEqual([]);
  });

  it('SQLite: a table name in single quotes is read, and its text is the name and nothing else', () => {
    const r = read({
      'db/a.sql':
        "CREATE TABLE IF NOT EXISTS 'kopia zapasowa'(id INTEGER PRIMARY KEY, c0, c1);\nCREATE TABLE 'x''y' (a);\nINSERT INTO t VALUES('CREATE TABLE ''nie'' (b)');",
    });
    expect(r.ids).toEqual(['kopia zapasowa.c0', 'kopia zapasowa.c1', 'kopia zapasowa.id', "x'y.a"]);
    expect(r.incomplete).toEqual([]);
  });
});

describe('Mongoose', () => {
  it('a regular expression, a template, a comment and a function open and close nothing', () => {
    const r = read({
      'models/a.js': `${M}const s = new mongoose.Schema({
  kod: { type: String, match: /^["'{]\\d{2}/ }, // komentarz { z klamrą
  opis: { type: String, default: \`a \${1 + { a: 1 }.a} }\` },
  /* { */ email: String,
  sprawdz(v) { return { a: v }; },
  get x() { return 1; },
  wynik: { type: Number, validate: (v) => v > 1 && v < 5 },
  ostatni: Date,
});
module.exports = mongoose.model('A', s);
`,
    });
    expect(r.ids).toEqual(['A.email', 'A.kod', 'A.opis', 'A.ostatni', 'A.wynik']);
    expect(r.notChecked).toEqual([]);
  });

  it('what the file does not fix is named with its line: a key, a type and a model name made at run time', () => {
    const r = read({
      'models/a.js': `${M}const s = new mongoose.Schema({
  [dynamiczne]: String,
  status: STATUSY,
  imie: String,
});
module.exports = mongoose.model(NAZWA, s);
`,
    });
    // the fields are not lost: they stand under the name of the variable
    expect(r.ids).toEqual(['s.imie', 's.status']);
    expect(r.named).toEqual(['models/a.js:2', 'models/a.js:3', 'models/a.js:4', 'models/a.js:7']);
  });

  it('a model whose schema is in another file is named, and the schema is listed where it is written', () => {
    const r = read({
      'models/klient.js': `${M}const { klientSchema } = require('../schemas/klient.schema');\nmodule.exports = mongoose.model('Klient', klientSchema);\n`,
      'schemas/klient.schema.js': `${M}module.exports = new mongoose.Schema({ imie: String, pesel: String });\n`,
    });
    expect(r.ids).toEqual(['klient.imie', 'klient.pesel']);
    expect(r.named).toEqual(['models/klient.js:3', 'schemas/klient.schema.js:2']);
  });

  it('a schema that is made and thrown away is named and not listed; one that is exported is listed', () => {
    const r = read({
      'models/opinia.js': 'new mongoose.Schema({ autor: String });\n',
      'models/wpis.js': `${M}module.exports = new mongoose.Schema({ tresc: String });\n`,
    });
    expect(r.ids).toEqual(['wpis.tresc']);
    expect(r.notChecked).toEqual([
      expect.objectContaining({ file: 'models/opinia.js', line: 1, kind: 'form' }),
      expect.objectContaining({ file: 'models/wpis.js', line: 2, kind: 'reference' }),
    ]);
  });

  it('a schema of another package with the same word is not read as Mongoose, and is named as before', () => {
    const r = read({
      'models/b.js':
        "const { Schema } = require('prosemirror-model');\nconst s = new Schema({ nodes: {}, marks: {} });\n",
    });
    expect(r.ids).toEqual([]);
    expect(r.notChecked).toEqual([
      expect.objectContaining({ file: 'models/b.js', name: 'Mongoose' }),
    ]);
  });

  it('the collection, a reference and the type of a list are kept', () => {
    const r = read({
      'models/a.ts': `import { Schema, model } from 'mongoose';
const s = new Schema({ tagi: [String], autor: { type: Schema.Types.ObjectId, ref: 'Osoba' } }, { collection: 'wpisy' });
export const Wpis = model('Wpis', s);
`,
    });
    expect(r.field('Wpis.tagi')).toMatchObject({
      rawType: 'String',
      fullType: 'String[]',
      tableName: 'wpisy',
    });
    expect(r.field('Wpis.autor')).toMatchObject({ rawType: 'ObjectId', references: 'Osoba' });
  });

  it('hostile: twenty thousand fields, a megabyte of open brackets and of slashes end in seconds', () => {
    const started = Date.now();
    const many = Array.from(
      { length: 20_000 },
      (_, i) => `  p${i}: { type: String, x: [{ a: Number }] },`,
    );
    const r = read({
      'models/a.js': `${M}const s = new mongoose.Schema({\n${many.join('\n')}\n});\nmodule.exports = mongoose.model('A', s);\n`,
      'models/b.js': `${M}const s = new mongoose.Schema(${'{ a: '.repeat(200_000)}`,
      'models/c.js': `${M}const s = new mongoose.Schema({ a: ${'/ '.repeat(500_000)} });`,
      'models/d.js': `${M}const s = new mongoose.Schema(${'[('.repeat(300_000)}`,
    });
    expect(r.ids.filter((id) => id.startsWith('A.'))).toHaveLength(20_000);
    expect(Date.now() - started).toBeLessThan(25_000);
  });
});

describe('validators of MongoDB', () => {
  it('reads a literal written without blanks, with tabs, with a pattern and with a comma in a description', () => {
    const r = read({
      'db/c.js': [
        "db.createCollection('a',{validator:{$jsonSchema:{bsonType:'object',properties:{x:{bsonType:'string',pattern:/^a,b$/}}}}});",
        "db.createCollection('d', {",
        '\tvalidator: {',
        '\t\t$jsonSchema: {',
        "\t\t\tproperties: { w: { bsonType: ['string', 'null'], description: 'opis, z przecinkiem: i dwukropkiem' } },",
        '\t\t},',
        '\t},',
        '});',
      ].join('\n'),
    });
    expect(r.ids).toEqual(['a.x', 'd.w']);
    expect(r.field('a.x')?.rawType).toBe('string');
    expect(r.field('d.w')).toMatchObject({ rawType: 'string', location: { line: 5 } });
    expect(r.field('d.w')?.comment).toBe('opis, z przecinkiem: i dwukropkiem');
    expect(r.notChecked).toEqual([]);
  });

  it('a validator and a schema kept in a variable of the file are read where a call uses them', () => {
    const r = read({
      'db/c.js': [
        "const v = { $jsonSchema: { bsonType: 'object', properties: { z: { bsonType: 'string' } } } };",
        "db.createCollection('c', { validator: v });",
        "const schemat = { bsonType: 'object', properties: { q: { bsonType: 'int' } } };",
        "db.createCollection('e', { validator: { $jsonSchema: schemat } });",
      ].join('\n'),
    });
    expect(r.ids).toEqual(['c.z', 'e.q']);
    expect(r.notChecked).toEqual([]);
  });

  it('names what is no literal and still reads the rest; a field given by a variable keeps its name', () => {
    const r = read({
      'db/c.js': [
        "db.createCollection('b', { validator: { $jsonSchema: { bsonType: 'object', properties: {",
        "  y: { bsonType: 'string' },",
        '  adres: adresSchema,',
        '  ...wspolne,',
        '} } } });',
        "db.createCollection('f', { validator: { $jsonSchema: zInnegoPliku } });",
        "db.createCollection('g', { validator: zInnegoPliku });",
        'const luzem = { $jsonSchema: { properties: { a: {} } } };',
      ].join('\n'),
    });
    expect(r.ids).toEqual(['b.adres', 'b.y']);
    expect(r.named).toEqual(['db/c.js:3', 'db/c.js:4', 'db/c.js:6', 'db/c.js:7', 'db/c.js:8']);
  });

  it('a validator in a JSON file: the collection is the one of the command, else the title, else the file', () => {
    const r = read({
      'db/a.json':
        '{"create":"osoby","validator":{"$jsonSchema":{"title":"Osoba","properties":{"imie":{"bsonType":"string"}}}}}',
      'db/b.json': '{"$jsonSchema":{"title":"firmy","properties":{"nip":{"bsonType":"string"}}}}',
      'db/umowy.validator.json':
        '{"validator":{"$jsonSchema":{"properties":{"strony":{"bsonType":"array","items":{"bsonType":"object","properties":{"pesel":{"bsonType":"string"}}}}}}}}',
    });
    expect(r.ids).toEqual(['firmy.nip', 'osoby.imie', 'umowy.strony[].pesel']);
  });

  it('hostile: a megabyte of open brackets behind $jsonSchema ends', () => {
    const started = Date.now();
    const r = read({
      'db/a.js': `db.createCollection('a', { validator: { $jsonSchema: ${'{ properties: '.repeat(100_000)}`,
      'db/b.js': `db.createCollection('b', { validator: { $jsonSchema: { properties: { ${Array.from({ length: 20_000 }, (_, i) => `p${i}: { bsonType: 'string' }`).join(', ')} } } } });`,
    });
    expect(r.ids.filter((id) => id.startsWith('b.'))).toHaveLength(20_000);
    expect(Date.now() - started).toBeLessThan(25_000);
  });
});

describe('dbt', () => {
  it('a name made from a template is said and not listed; another tool with a list of models is not dbt', () => {
    const r = read({
      'models/sch.yml':
        'version: 2\nmodels:\n  - name: "{{ var(\'x\') }}_m"\n    columns:\n      - name: a\n  - name: m2\n    columns:\n      - name: "{{ kol }}"\n      - name: b\n        data_type: varchar(9)\n',
      'ml/config.yml': 'models:\n  - resnet\n  - bert\nname: zestaw\n',
    });
    expect(r.ids).toEqual(['m2.b']);
    expect(r.field('m2.b')).toMatchObject({ rawType: 'varchar(9)', source: 'dbt' });
    expect(r.named).toEqual(['models/sch.yml:3', 'models/sch.yml:8']);
  });

  it('a source keeps its schema and the name the table has in the database', () => {
    const r = read({
      'models/src.yml':
        'version: 2\nsources:\n  - name: crm\n    schema: surowe\n    tables:\n      - name: osoby\n        identifier: osoby_2026\n        columns:\n          - name: pesel\n',
    });
    expect(r.field('osoby.pesel')).toMatchObject({ schema: 'surowe', tableName: 'osoby_2026' });
  });

  it('hostile: a file with syntax errors is said, a hundred thousand columns end in seconds', () => {
    const started = Date.now();
    const r = read({
      'models/zly.yml': 'version: 2\nmodels:\n  - name: m\n    columns: [\n      - name: a\n',
      'models/duzy.yml': `version: 2\nmodels:\n  - name: d\n    columns:\n${Array.from({ length: 100_000 }, (_, i) => `      - name: k${i}`).join('\n')}\n`,
    });
    expect(r.ids).toHaveLength(100_000);
    expect(r.incomplete.join()).toContain('models/zly.yml');
    expect(Date.now() - started).toBeLessThan(25_000);
  });
});

describe('composite types of Prisma', () => {
  it('a type that holds itself ends where it starts again, and that is said', () => {
    const r = read({
      'prisma/schema.prisma':
        'type A {\n  x String\n  b B?\n}\ntype B {\n  y String\n  a A?\n}\nmodel M {\n  id String @id @map("_id")\n  a  A\n  l  A[] @map("lista")\n  @@map("emy")\n}\n',
    });
    expect(r.ids).toEqual(['M.a.b.y', 'M.a.x', 'M.id', 'M.l[].b.y', 'M.l[].x']);
    expect(r.field('M.l[].x')).toMatchObject({ columnName: 'lista[].x', tableName: 'emy' });
    expect(r.field('M.a.x')?.columnName).toBeUndefined();
    expect(r.notChecked.map((n) => n.kind)).toEqual(['deep', 'deep']);
  });

  it('a schema without composite types reads as it did', () => {
    const r = read({
      'prisma/schema.prisma':
        'model U {\n  id Int @id\n  email String @map("e_mail")\n  posts P[]\n  @@map("users")\n}\nmodel P {\n  id Int @id\n  u U @relation(fields: [uId], references: [id])\n  uId Int\n}\nenum R {\n  A\n}\n',
    });
    expect(r.ids).toEqual(['P.id', 'P.uId', 'U.email', 'U.id']);
    expect(r.field('U.email')).toMatchObject({ columnName: 'e_mail', tableName: 'users' });
    expect(r.field('P.uId')?.references).toBe('U');
  });
});
