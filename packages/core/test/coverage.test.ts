// What the parsers read, and what they say about the rest. A column that is skipped without a word is
// the worst result of all: the report then looks complete.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectSchemaFields, loadConfig, scan } from '../src/index.js';

function project<T>(files: Record<string, string>, use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-coverage-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const read = (files: Record<string, string>) =>
  project(files, (dir) => {
    const { fields, incomplete, warnings, notChecked } = collectSchemaFields(loadConfig(dir));
    return {
      ids: fields.map((f) => `${f.entity}.${f.field}`).sort(),
      types: Object.fromEntries(fields.map((f) => [`${f.entity}.${f.field}`, f.rawType])),
      incomplete,
      warnings,
      notChecked,
    };
  });
const sql = (text: string) => read({ 'db/schema.sql': text });
const found = (files: Record<string, string>) =>
  project(files, (dir) => {
    const result = scan(loadConfig(dir));
    return Object.fromEntries(result.fields.map((f) => [f.id, f.category]));
  });

describe('SQL: tables', () => {
  it('reads a table after the data rows of a pg_dump COPY', () => {
    const r = sql(`CREATE TABLE public.notes (id int, body text);
COPY public.notes (id, body) FROM stdin;
1\tit's O'Brien $$ /* ; CREATE TABLE fake (pesel text);
2\tCREATE TABLE fake2 (pesel text);
\\.

CREATE TABLE public.people (id int, pesel text);
`);
    expect(r.ids).toEqual(['notes.body', 'notes.id', 'people.id', 'people.pesel']);
    expect(r.incomplete).toEqual([]);
  });

  it('keeps tables of two schemas apart', () => {
    const r = sql(
      'CREATE TABLE hr.users (id int, pesel text);\nCREATE TABLE shop.users (id int, email text);',
    );
    expect(r.ids).toContain('users.pesel');
    expect(r.ids).toContain('users.email');
  });

  it('an ALTER without a schema still finds the table', () => {
    const r = sql('CREATE TABLE crm.users (id int);\nALTER TABLE users ADD COLUMN email text;');
    expect(r.ids).toEqual(['users.email', 'users.id']);
  });

  it('gives an inheriting table the columns of its parent', () => {
    const r = sql(
      'CREATE TABLE people (id int, pesel text);\nCREATE TABLE staff (salary int) INHERITS (people);',
    );
    expect(r.ids).toContain('staff.pesel');
    expect(r.ids).toContain('staff.salary');
  });

  it('takes a partition as a part of its table, not as a new one', () => {
    const r = sql(
      `CREATE TABLE logins (ip inet, at date) PARTITION BY RANGE (at);
CREATE TABLE logins_2026 PARTITION OF logins FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');`,
    );
    expect(r.ids).toEqual(['logins.at', 'logins.ip']);
    expect(r.incomplete).toEqual([]);
  });

  it('says so when the parent of a partition or a copy is nowhere', () => {
    expect(sql('CREATE TABLE a PARTITION OF b DEFAULT;').incomplete).toHaveLength(1);
    expect(sql('CREATE TABLE a (LIKE b);').incomplete).toHaveLength(1);
    expect(sql('CREATE TABLE a LIKE b;').incomplete).toHaveLength(1);
    expect(sql('CREATE TABLE a (x int) INHERITS (b);').incomplete).toHaveLength(1);
  });

  it('reads CREATE TABLE AS SELECT and SELECT INTO', () => {
    const base = 'CREATE TABLE people (id int, pesel char(11), mail text);\n';
    expect(
      sql(`${base}CREATE TABLE copy AS SELECT id, p.pesel, mail AS kontakt FROM people p;`).ids,
    ).toEqual(expect.arrayContaining(['copy.id', 'copy.pesel', 'copy.kontakt']));
    expect(sql(`${base}CREATE TABLE copy AS SELECT * FROM people;`).ids).toContain('copy.pesel');
    expect(sql(`${base}SELECT pesel, mail INTO copy FROM people;`).ids).toContain('copy.pesel');
    const unknown = sql('CREATE TABLE copy AS SELECT * FROM elsewhere;');
    expect(unknown.incomplete.join()).toContain('copy');
  });

  it.each([
    ['foreign', 'CREATE FOREIGN TABLE t (pesel text) SERVER s;', ['t.pesel']],
    ['external', 'CREATE EXTERNAL TABLE t (pesel text);', ['t.pesel']],
    ['T-SQL temporary name', 'CREATE TABLE #t (pesel nvarchar(11));', ['#t.pesel']],
    [
      'SQLite full-text',
      'CREATE VIRTUAL TABLE t USING fts5(nazwisko, tresc);',
      ['t.nazwisko', 't.tresc'],
    ],
    [
      'MySQL version comment',
      'CREATE TABLE /*!32312 IF NOT EXISTS*/ `t` (`pesel` char(11));',
      ['t.pesel'],
    ],
  ])('reads a %s table', (_name, text, ids) => {
    expect(sql(text).ids).toEqual(ids);
  });

  it('reports a table statement it does not understand', () => {
    const r = sql('CREATE TABLE ok (id int);\nCREATE TABLE t USING strange_thing;');
    expect(r.incomplete).toHaveLength(1);
    expect(r.incomplete[0]).toContain('db/schema.sql');
    expect(r.incomplete[0]).toContain('line 2');
  });

  it('reports a quote that is never closed instead of losing the rest of the file', () => {
    const r = sql(
      "CREATE TABLE a (id int);\nINSERT INTO a VALUES ('oops);\nCREATE TABLE b (pesel text);",
    );
    expect(r.incomplete.join()).toMatch(/line 2/);
  });

  it('reads on after MySQL DELIMITER blocks', () => {
    const body = (n: number) =>
      `DELIMITER $$\nCREATE TRIGGER t${n} BEFORE INSERT ON a FOR EACH ROW BEGIN SET NEW.x = 'a;b'; END$$\nCREATE PROCEDURE p${n}() BEGIN SELECT 1; END$$\nDELIMITER ;\n`;
    const r = sql(`CREATE TABLE a (x text);\n${body(1)}CREATE TABLE b (pesel text);`);
    expect(r.ids).toEqual(['a.x', 'b.pesel']);
    expect(r.incomplete).toEqual([]);
  });

  it('reads DDL inside a DO block and counts DDL inside a function', () => {
    const r = sql(`CREATE TABLE a (id int);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1) THEN ALTER TABLE a ADD COLUMN pesel text; END IF;
END $$;
CREATE FUNCTION f() RETURNS void AS $$ BEGIN CREATE TABLE inside (email text); END $$ LANGUAGE plpgsql;`);
    expect(r.ids).toEqual(['a.id', 'a.pesel']);
    expect(r.notChecked).toHaveLength(1);
    expect(r.notChecked[0]).toMatchObject({ file: 'db/schema.sql', line: 5 });
  });

  it('counts SQL that is put together at run time', () => {
    const r = sql("CREATE TABLE a (id int);\nEXEC('ALTER TABLE a ADD pesel varchar(11)');");
    expect(r.notChecked).toHaveLength(1);
  });
});

describe('SQL: changes of a table', () => {
  it('follows MySQL RENAME TABLE', () => {
    const r = sql('CREATE TABLE stara (pesel text);\nRENAME TABLE stara TO nowa, x TO y;');
    expect(r.ids).toEqual(['nowa.pesel']);
  });

  it('follows T-SQL sp_rename', () => {
    const r = sql(`CREATE TABLE dbo.Users (mail nvarchar(50));
EXEC sp_rename 'dbo.Users.mail', 'email', 'COLUMN';
EXEC sp_rename 'dbo.Users', 'Klienci';`);
    expect(r.ids).toEqual(['Klienci.email']);
  });

  it('reads every column of a T-SQL ADD list', () => {
    const r = sql(
      'CREATE TABLE t (id int);\nALTER TABLE t ADD email nvarchar(50), pesel char(11) NULL;',
    );
    expect(r.ids).toEqual(['t.email', 't.id', 't.pesel']);
  });

  it('takes over a new column type', () => {
    expect(
      sql('CREATE TABLE t (a int);\nALTER TABLE t ALTER COLUMN a TYPE text;').types['t.a'],
    ).toBe('text');
    expect(
      sql('CREATE TABLE t (a int);\nALTER TABLE t MODIFY COLUMN a varchar(9) NOT NULL;').types[
        't.a'
      ],
    ).toBe('varchar(9)');
  });

  it('counts an action it does not know, but not the usual ones', () => {
    const usual = sql(`CREATE TABLE t (a int);
ALTER TABLE ONLY t ADD CONSTRAINT pk PRIMARY KEY (a);
ALTER TABLE t OWNER TO admin;
ALTER TABLE t ENABLE ROW LEVEL SECURITY, ALTER COLUMN a SET NOT NULL, ENGINE=InnoDB;`);
    expect(usual.notChecked).toEqual([]);
    expect(sql('CREATE TABLE t (a int);\nALTER TABLE t FROBNICATE b;').notChecked).toHaveLength(1);
  });

  it('does not mistake the expression of a computed column for its type', () => {
    const r = sql(
      'CREATE TABLE t (urodzony date, wiek AS (datediff(year, urodzony, getdate())), pelne varchar(90) AS (concat(a, b)) STORED);',
    );
    expect(r.ids).toEqual(['t.pelne', 't.urodzony', 't.wiek']);
    expect(r.types['t.wiek']).toBeUndefined();
    expect(r.types['t.pelne']).toBe('varchar(90)');
  });
});

describe('SQL: views, types and comments', () => {
  it('reads a materialized view as a copy of the data', () => {
    const r = sql(
      'CREATE TABLE p (pesel text);\nCREATE MATERIALIZED VIEW mv AS SELECT pesel FROM p;',
    );
    expect(r.ids).toEqual(['mv.pesel', 'p.pesel']);
  });

  it('a plain view lists only what its tables do not already show', () => {
    const r = sql(`CREATE TABLE p (k1 text, email text);
CREATE VIEW v AS SELECT p.k1 AS pesel, p.email FROM p;
CREATE OR REPLACE VIEW w (nazwisko, imie) AS SELECT a, b FROM obca_tabela;`);
    expect(r.ids).toEqual(['p.email', 'p.k1', 'v.pesel', 'w.imie', 'w.nazwisko']);
  });

  it('says so when the columns of a view cannot be known', () => {
    const r = sql('CREATE TABLE p (id int);\nCREATE VIEW v AS SELECT * FROM obca;');
    expect(r.notChecked).toHaveLength(1);
  });

  it('reads composite types and tables made of them', () => {
    const r = sql(`CREATE TYPE adres_t AS (ulica text, kod_pocztowy text);
CREATE TYPE plec AS ENUM ('k', 'm');
CREATE TABLE firmy (siedziba adres_t);
CREATE TABLE adresy OF adres_t;`);
    expect(r.ids).toEqual([
      'adres_t.kod_pocztowy',
      'adres_t.ulica',
      'adresy.kod_pocztowy',
      'adresy.ulica',
      'firmy.siedziba',
    ]);
  });

  it('knows the base type of a domain, and its name speaks for the column', () => {
    const files = {
      'a.sql': 'CREATE DOMAIN nr_pesel AS char(11);\nCREATE TABLE klienci (pole7 nr_pesel);',
    };
    expect(found(files)).toEqual({ 'klienci.pole7': 'government_id' });
  });

  it('uses comments as a hint and never repeats them', () => {
    const files = {
      'a.sql': `CREATE TABLE klienci (p1 text, p2 text COMMENT 'Numer telefonu', p3 text);
COMMENT ON COLUMN klienci.p1 IS 'Numer PESEL';
COMMENT ON COLUMN klienci.p3 IS 'np. Jan Kowalski, jan@example.com';`,
    };
    expect(found(files)).toEqual({ 'klienci.p1': 'government_id', 'klienci.p2': 'contact' });
    project(files, (dir) => {
      const all = JSON.stringify([collectSchemaFields(loadConfig(dir)), scan(loadConfig(dir))]);
      expect(all).not.toMatch(/Kowalski|example\.com|Numer/);
    });
  });
});

describe('Prisma', () => {
  it('reads names with @map across files and native types', () => {
    const r = read({
      'prisma/schema/user.prisma':
        'model User {\n  id Int @id\n  addr Address?\n  gdzie String @db.Inet\n}\n',
      'prisma/schema/address.prisma': 'model Address {\n  id Int @id\n  ulica String\n}\n',
    });
    expect(r.ids).toEqual(['Address.id', 'Address.ulica', 'User.gdzie', 'User.id']);
  });

  it('counts a line it does not understand', () => {
    const r = read({ 's.prisma': 'model User {\n  id Int @id\n  email = String\n}\n' });
    expect(r.notChecked).toEqual([expect.objectContaining({ file: 's.prisma', line: 3 })]);
  });

  it('uses the table name of @@map as context', () => {
    expect(
      found({ 's.prisma': 'model M1 {\n  id Int @id\n  name String\n  @@map("klienci")\n}\n' }),
    ).toEqual({ 'M1.name': 'identity' });
  });
});

describe('TypeORM', () => {
  const base = `export abstract class Osoba {\n  @Column() email: string;\n}\n`;
  it('gives an entity the columns of its base class', () => {
    const r = read({
      'src/osoba.ts': base,
      'src/klient.entity.ts': `@Entity()\nexport class Klient extends Osoba {\n  @Column() nick: string;\n}\n`,
    });
    expect(r.ids).toEqual(['Klient.email', 'Klient.nick', 'Osoba.email']);
  });

  it('says so when the base class is nowhere', () => {
    const r = read({
      'src/klient.entity.ts': `import { Osoba } from '@firma/wspolne';\n@Entity()\nexport class Klient extends Osoba {\n  @Column() nick: string;\n}\n`,
    });
    expect(r.notChecked).toEqual([
      expect.objectContaining({ file: 'src/klient.entity.ts', line: 3 }),
    ]);
    const known = read({
      'src/a.entity.ts': `@Entity()\nexport class A extends BaseEntity {\n  @Column() nick: string;\n}\n`,
    });
    expect(known.notChecked).toEqual([]);
  });

  it('reads EntitySchema', () => {
    const r = read({
      'src/user.ts': `export const UserSchema = new EntitySchema({\n  name: 'User',\n  columns: {\n    id: { type: Number, primary: true },\n    email: { type: 'varchar', length: 80 },\n  },\n  relations: { posts: { type: 'one-to-many', target: 'Post' } },\n});\n`,
    });
    expect(r.ids).toEqual(['User.email', 'User.id']);
    expect(r.types['User.email']).toBe('varchar');
  });
});

describe('JSON Schema and OpenAPI', () => {
  it('follows a $ref to another file', () => {
    const r = read({
      'api/openapi.yaml':
        'openapi: 3.0.0\npaths: {}\ncomponents:\n  schemas:\n    User:\n      $ref: ./models.yaml#/User\n    Adres:\n      $ref: ./adres.yaml\n',
      'api/models.yaml': 'User:\n  type: object\n  properties:\n    pesel: { type: string }\n',
      'api/adres.yaml': 'type: object\nproperties:\n  ulica: { type: string }\n',
    });
    expect(r.ids).toEqual(expect.arrayContaining(['User.pesel', 'Adres.ulica']));
    expect(r.notChecked).toEqual([]);
  });

  it('says so when the target of a $ref is nowhere', () => {
    const r = read({
      'api/openapi.yaml':
        'openapi: 3.0.0\npaths: {}\ncomponents:\n  schemas:\n    A:\n      type: object\n      properties:\n        email: { type: string }\n        adres: { $ref: "https://example.com/adres.yaml" }\n',
    });
    expect(r.notChecked).toHaveLength(1);
  });

  it('gives a schema the fields it takes over with allOf', () => {
    const r = read({
      'openapi.yaml': `openapi: 3.0.0
paths: {}
components:
  schemas:
    Osoba:
      type: object
      properties:
        pesel: { type: string }
    Pracownik:
      allOf:
        - $ref: '#/components/schemas/Osoba'
        - type: object
          properties:
            pensja: { type: number }
`,
    });
    expect(r.ids).toEqual(['Osoba.pesel', 'Pracownik.pensja', 'Pracownik.pesel']);
  });

  it('reads shared parameters, bodies and responses', () => {
    const r = read({
      'openapi.yaml': `openapi: 3.0.0
paths:
  /a:
    get:
      parameters:
        - $ref: '#/components/parameters/Pesel'
components:
  parameters:
    Pesel: { name: pesel, in: query, schema: { type: string } }
  requestBodies:
    Nowy:
      content:
        application/json:
          schema: { type: object, properties: { nazwisko: { type: string } } }
  responses:
    Dane:
      content:
        application/json:
          schema: { type: object, properties: { telefon: { type: string } } }
`,
    });
    expect(r.ids).toEqual(
      expect.arrayContaining([
        'GET /a.query.pesel',
        'Nowy.request.nazwisko',
        'Dane.response.telefon',
      ]),
    );
  });

  it('reads maps, patterns and conditions', () => {
    const r = read({
      's.schema.json': JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: 'S',
        type: 'object',
        properties: {
          osoby: {
            type: 'object',
            additionalProperties: { type: 'object', properties: { pesel: { type: 'string' } } },
          },
        },
        then: { properties: { nip: { type: 'string' } } },
      }),
    });
    expect(r.ids).toEqual(['S.nip', 'S.osoby.*.pesel']);
  });

  it('recognises a schema without $schema, but not any file with "properties"', () => {
    const plain = { properties: { pesel: { type: 'string' }, adres: { type: 'object' } } };
    expect(read({ 'schemas/osoba.json': JSON.stringify(plain) }).ids).toContain('osoba.pesel');
    const other = { properties: { color: 'red', size: 3 } };
    expect(read({ 'x.json': JSON.stringify(other) }).ids).toEqual([]);
  });

  it('reads a field that may be null, as OpenAPI 3.1 and FastAPI write it', () => {
    const r = read({
      's.schema.json': JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: 'S',
        type: 'object',
        properties: { pesel: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
      }),
    });
    expect(r.ids).toEqual(['S.pesel']);
    expect(r.types['S.pesel']).toBe('string');
  });

  it('stops at a schema that contains itself', () => {
    const r = read({
      'openapi.yaml': `openapi: 3.0.0
paths: {}
components:
  schemas:
    Wezel:
      allOf:
        - $ref: '#/components/schemas/Wezel'
        - type: object
          properties:
            imie: { type: string }
`,
    });
    expect(r.ids).toEqual(['Wezel.imie']);
  });
});

describe('schema sources in a form that is not read', () => {
  it.each([
    ['Rails', 'db/schema.rb', 'create_table "users" do |t|\n  t.string "email"\nend\n'],
    [
      'Drizzle',
      'src/db/schema.ts',
      "export const users = pgTable('users', { email: text('email') });\n",
    ],
    ['Mongoose', 'models/user.js', 'const s = new mongoose.Schema({ email: String });\n'],
    ['Sequelize', 'models/user.js', "sequelize.define('User', { email: DataTypes.STRING });\n"],
    [
      'Hibernate',
      'src/main/java/K.java',
      '@Entity\npublic class K { @Column private String pesel; }\n',
    ],
    [
      'Liquibase',
      'db/changelog.xml',
      '<databaseChangeLog><createTable tableName="k"/></databaseChangeLog>\n',
    ],
    ['Entity Framework', 'Migrations/1_Init.cs', 'migrationBuilder.CreateTable(name: "K");\n'],
  ])('names %s next to a schema that was read', (_name, file, text) => {
    const r = read({ 'db/a.sql': 'CREATE TABLE a (id int);', [file]: text });
    expect(r.notChecked).toEqual([expect.objectContaining({ file })]);
  });

  it('reads the models of Django and of SQLAlchemy, so it does not name them (see schema-python.test.ts)', () => {
    const r = read({
      'db/a.sql': 'CREATE TABLE a (id int);',
      'app/models.py': 'class K(Base):\n    __tablename__ = "k"\n    pesel = Column(String)\n',
      'sklep/models.py':
        'from django.db import models\nclass Klient(models.Model):\n    email = models.EmailField()\n',
    });
    expect(r.notChecked).toEqual([]);
    expect(r.ids).toEqual(['a.id', 'k.pesel', 'sklep_klient.email', 'sklep_klient.id']);
  });

  it('names a migration of Django that it could not replay', () => {
    const file = 'app/migrations/0001_initial.py';
    const r = read({
      'db/a.sql': 'CREATE TABLE a (id int);',
      [file]: 'from django.db import migrations, models\nmigrations.CreateModel(name="K")\n',
    });
    expect(r.notChecked).toEqual([expect.objectContaining({ file })]);
  });

  it('reads the migrations of Laravel, so it does not name them (see schema-laravel.test.ts)', () => {
    const r = read({
      'db/a.sql': 'CREATE TABLE a (id int);',
      'database/migrations/2024_create_users.php':
        "<?php\nSchema::create('users', function (Blueprint $table) { $table->string('email'); });\n",
    });
    expect(r.notChecked).toEqual([]);
    expect(r.ids).toEqual(['a.id', 'users.email']);
  });

  it('stays quiet about ordinary code', () => {
    const r = read({
      'db/a.sql': 'CREATE TABLE a (id int);',
      'src/a.ts': 'export const schema = 1;\n',
      'src/b.py': 'print(1)\n',
      'models/c.js': 'module.exports = {};\n',
    });
    expect(r.notChecked).toEqual([]);
  });
});
