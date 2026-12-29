/**
 * The same table name in two places: the next step of one database, or two projects?
 * Both directions matter: a step must change the table, another project must not touch it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig, parsePrisma, parseSql, scan } from '../src/index.js';

type Files = Record<string, string>;
const sources = (files: Files) =>
  Object.entries(files).map(([path, content]) => ({ path, content }));

function replay(files: Files) {
  const problems: string[] = [];
  const notes: string[] = [];
  const fields = parseSql(
    sources(files),
    (p) => problems.push(p),
    (n) => notes.push(n),
  );
  const names = (entity: string) =>
    [...new Set(fields.filter((f) => f.entity === entity).map((f) => f.field))].sort();
  return { fields, problems, notes, names };
}

const FULL = 'CREATE TABLE users (id int, email text, pesel char(11));\n';
const SHORT = 'CREATE TABLE users (id int, email text);\n';

describe('two projects define the same table', () => {
  it.each<[string, Files]>([
    [
      'the second lacks the field',
      { 'apps/panel/migrations/1.sql': FULL, 'apps/sklep/migrations/1.sql': SHORT },
    ],
    [
      'the first lacks the field',
      { 'apps/panel/migrations/1.sql': SHORT, 'apps/sklep/migrations/1.sql': FULL },
    ],
    [
      'IF NOT EXISTS in the second',
      {
        'apps/panel/migrations/1.sql': SHORT,
        'apps/sklep/migrations/1.sql': FULL.replace('TABLE', 'TABLE IF NOT EXISTS'),
      },
    ],
    [
      'the second drops and creates its own table',
      {
        'apps/panel/migrations/1.sql': FULL,
        'apps/sklep/migrations/1.sql': `DROP TABLE IF EXISTS users;\n${SHORT}`,
      },
    ],
    [
      'the second drops its own column',
      {
        'apps/panel/migrations/1.sql': FULL,
        'apps/sklep/migrations/1.sql': FULL,
        'apps/sklep/migrations/2.sql': 'ALTER TABLE users DROP COLUMN pesel;',
      },
    ],
    [
      'the second alters a table it creates elsewhere, e.g. in an ORM',
      {
        'apps/panel/migrations/1.sql': FULL,
        'apps/sklep/migrations/2.sql': 'ALTER TABLE users DROP COLUMN pesel;',
      },
    ],
    [
      'the second renames the column of a table it creates elsewhere',
      {
        'apps/panel/migrations/1.sql': FULL,
        'apps/sklep/migrations/2.sql': 'ALTER TABLE users RENAME COLUMN pesel TO kod;',
      },
    ],
    [
      'the second drops a table it does not create',
      { 'apps/panel/migrations/1.sql': FULL, 'apps/sklep/migrations/2.sql': 'DROP TABLE users;' },
    ],
    [
      'the second renames another table to this name',
      {
        'apps/panel/migrations/1.sql': FULL,
        'apps/sklep/migrations/1.sql': 'CREATE TABLE osoby (id int);',
        'apps/sklep/migrations/2.sql': 'ALTER TABLE osoby RENAME TO users;',
      },
    ],
    ['plain folders', { 'panel/schema.sql': FULL, 'sklep/schema.sql': SHORT }],
    ['numbered project folders', { '1-panel/schema.sql': FULL, '2-sklep/schema.sql': SHORT }],
    [
      'one folder of migrations per service',
      { 'migrations/panel/1.sql': FULL, 'migrations/sklep/1.sql': SHORT },
    ],
    [
      'Prisma in both',
      {
        'apps/panel/prisma/migrations/20240101_init/migration.sql': FULL,
        'apps/sklep/prisma/migrations/20250101_init/migration.sql': SHORT,
      },
    ],
    ['dumps of two databases side by side', { 'sql/panel.sql': FULL, 'sql/sklep.sql': SHORT }],
    [
      'mysqldump files side by side',
      {
        'sql/panel.sql': `DROP TABLE IF EXISTS users;\n${FULL}`,
        'sql/sklep.sql': `DROP TABLE IF EXISTS users;\n${SHORT}`,
      },
    ],
    ['a test copy of the schema', { 'db/schema.sql': FULL, 'tests/fixtures/schema.sql': SHORT }],
  ])('keeps the personal field: %s', (_name, files) => {
    const { names, problems, notes } = replay(files);
    expect(names('users')).toContain('pesel');
    expect(problems).toEqual([]);
    expect(notes).toHaveLength(1);
  });

  it('keeps both definitions, each field with its own file', () => {
    const { fields } = replay({ 'panel/1.sql': FULL, 'sklep/1.sql': SHORT });
    expect(fields.map((f) => `${f.location.file}:${f.field}`)).toEqual([
      'panel/1.sql:id',
      'panel/1.sql:email',
      'panel/1.sql:pesel',
      'sklep/1.sql:id',
      'sklep/1.sql:email',
    ]);
  });

  it('says that they differ and names both files and the column', () => {
    const { notes } = replay({ 'panel/1.sql': FULL, 'sklep/1.sql': SHORT });
    expect(notes[0]).toContain('"users"');
    expect(notes[0]).toContain('panel/1.sql');
    expect(notes[0]).toContain('sklep/1.sql');
    expect(notes[0]).toContain('pesel');
  });

  it('says so too when two projects agree: one map entry stands for both', () => {
    expect(replay({ 'panel/1.sql': SHORT, 'sklep/1.sql': SHORT }).notes).toHaveLength(1);
  });

  it('each project still changes its own table', () => {
    const { fields } = replay({
      'panel/migrations/1.sql': FULL,
      'panel/migrations/2.sql':
        'ALTER TABLE users DROP COLUMN pesel; ALTER TABLE users ADD phone text;',
      'sklep/migrations/1.sql': FULL,
    });
    const of = (project: string) =>
      fields.filter((f) => f.location.file.startsWith(project)).map((f) => f.field);
    expect(of('panel')).toEqual(['id', 'email', 'phone']);
    expect(of('sklep')).toEqual(['id', 'email', 'pesel']);
  });
});

describe('the next step of one database', () => {
  it.each<[string, Files]>([
    [
      'ALTER in the next file',
      { 'migrations/1.sql': FULL, 'migrations/2.sql': 'ALTER TABLE users DROP COLUMN pesel;' },
    ],
    [
      'DROP, then CREATE again',
      { 'migrations/1.sql': FULL, 'migrations/2.sql': `DROP TABLE users;\n${SHORT}` },
    ],
    [
      'DROP IF EXISTS, then CREATE again',
      { 'migrations/1.sql': FULL, 'migrations/2.sql': `DROP TABLE IF EXISTS users;\n${SHORT}` },
    ],
    [
      'DROP in one file, CREATE in the next',
      {
        'migrations/1.sql': FULL,
        'migrations/2.sql': 'DROP TABLE users;',
        'migrations/3.sql': SHORT,
      },
    ],
    [
      'IF NOT EXISTS does nothing to an existing table',
      {
        'migrations/1.sql': SHORT,
        'migrations/2.sql': FULL.replace('TABLE', 'TABLE IF NOT EXISTS'),
      },
    ],
    ['DROP and CREATE again in one file', { 'schema.sql': `${FULL}DROP TABLE users;\n${SHORT}` }],
    [
      'Prisma: DROP and CREATE in a folder per migration',
      {
        'prisma/migrations/20240101_init/migration.sql': FULL,
        'prisma/migrations/20250101_kod/migration.sql': `DROP TABLE "users";\n${SHORT}`,
      },
    ],
    [
      'Prisma on SQLite: rebuilt under another name',
      {
        'apps/a/prisma/migrations/20240101_init/migration.sql': FULL,
        'apps/a/prisma/migrations/20250101_kod/migration.sql':
          'CREATE TABLE "new_users" (id int, email text);\nDROP TABLE "users";\nALTER TABLE "new_users" RENAME TO "users";',
      },
    ],
    [
      'the migrations folder is the scan root',
      {
        '20240101120000_init/migration.sql': FULL,
        '20250101120000_kod/migration.sql': 'ALTER TABLE users DROP COLUMN pesel;',
      },
    ],
    [
      'versions as folders',
      { 'db/v1/001.sql': FULL, 'db/v2/001.sql': 'ALTER TABLE users DROP COLUMN pesel;' },
    ],
    [
      'Flyway',
      {
        'src/main/resources/db/migration/V1__init.sql': FULL,
        'src/main/resources/db/migration/V2__kod.sql': 'ALTER TABLE users DROP COLUMN pesel;',
      },
    ],
    [
      'schema and changes in two folders of one project',
      {
        'app/db/base/users.sql': FULL,
        'app/db/changes/002.sql': 'ALTER TABLE users DROP COLUMN pesel;',
      },
    ],
    [
      'a baseline and numbered changes',
      { 'db/schema.sql': FULL, 'db/zmiany.sql': 'ALTER TABLE users DROP COLUMN pesel;' },
    ],
  ])('drops the old column: %s', (_name, files) => {
    const { names, problems, notes } = replay(files);
    expect(names('users')).toEqual(['email', 'id']);
    expect(problems).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('created again by the next number without DROP: the first one exists, so its fields stay', () => {
    for (const [first, second] of [
      [FULL, SHORT],
      [SHORT, FULL],
    ] as const) {
      const { names, notes } = replay({ 'migrations/1.sql': first, 'migrations/2.sql': second });
      expect(names('users')).toEqual(['email', 'id', 'pesel']);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toContain('pesel');
      expect(notes[0]).toContain('without DROP TABLE');
    }
  });

  it('a later step changes every definition of its own sequence', () => {
    const { names } = replay({
      'migrations/1.sql': FULL,
      'migrations/2.sql': FULL,
      'migrations/3.sql': 'ALTER TABLE users DROP COLUMN pesel;',
    });
    expect(names('users')).toEqual(['email', 'id']);
  });

  it('a table dropped by a later step is gone', () => {
    const { fields } = replay({
      'migrations/1.sql': FULL,
      'migrations/2.sql': 'DROP TABLE users;',
    });
    expect(fields).toEqual([]);
  });

  it('a snapshot that equals the migrations raises no question', () => {
    const { notes, names } = replay({
      'db/migrations/1.sql': SHORT,
      'db/migrations/2.sql': 'ALTER TABLE users ADD COLUMN pesel char(11);',
      'db/schema.sql': FULL,
    });
    expect(names('users')).toContain('pesel');
    expect(notes).toEqual([]);
  });

  it('a snapshot that still has a dropped field keeps it and asks', () => {
    const { notes, names } = replay({
      'db/migrations/1.sql': FULL,
      'db/migrations/2.sql': 'ALTER TABLE users DROP COLUMN pesel;',
      'db/schema.sql': FULL,
    });
    expect(names('users')).toContain('pesel');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('db/schema.sql');
  });
});

describe('one name in two databases or schemas of one file', () => {
  it.each<[string, string]>([
    [
      'PostgreSQL schemas',
      FULL.replace('users', 'auth.users') + SHORT.replace('users', 'app.users'),
    ],
    [
      'schemas, the second dropped first',
      `${FULL.replace('users', 'auth.users')}DROP TABLE IF EXISTS app.users;\n${SHORT.replace('users', 'app.users')}`,
    ],
    [
      'mysqldump --databases',
      `USE panel;\nDROP TABLE IF EXISTS users;\n${FULL}USE sklep;\nDROP TABLE IF EXISTS users;\n${SHORT}`,
    ],
    [
      'SQL Server with GO',
      `USE [panel]\nGO\n${FULL}GO\nUSE [sklep]\nGO\nDROP TABLE users\nGO\n${SHORT}GO\n`,
    ],
    [
      'a column dropped in the other schema',
      `${FULL.replace('users', 'auth.users')}${FULL.replace('users', 'app.users')}ALTER TABLE app.users DROP COLUMN pesel;`,
    ],
    ['created twice without DROP', FULL + SHORT],
  ])('keeps the personal field: %s', (_name, sql) => {
    const { names, notes, problems } = replay({ 'dump.sql': sql });
    expect(names('users')).toContain('pesel');
    expect(notes).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  it('a statement without a schema means the table of any schema', () => {
    const { names, notes } = replay({
      '1.sql': FULL.replace('users', 'public.users'),
      '2.sql': 'ALTER TABLE users DROP COLUMN pesel;',
    });
    expect(names('users')).toEqual(['email', 'id']);
    expect(notes).toEqual([]);
  });
});

describe('the other schema formats', () => {
  it('Prisma: a model of one project does not turn the enum of another into a relation', () => {
    const fields = parsePrisma(
      sources({
        'panel/schema.prisma': 'model Gender {\n  id Int @id\n}\n',
        'sklep/schema.prisma': 'enum Gender {\n  F\n  M\n}\nmodel Klient {\n  gender Gender\n}\n',
      }),
    );
    expect(fields.map((f) => `${f.entity}.${f.field}`)).toContain('Klient.gender');
  });

  it('Prisma: a relation to a model in another file of the same schema stays a relation', () => {
    const fields = parsePrisma(
      sources({
        'prisma/a.prisma': 'model Address {\n  id Int @id\n}\n',
        'prisma/b.prisma': 'model User {\n  address Address\n  email String\n}\n',
      }),
    );
    expect(fields.map((f) => f.field)).toEqual(['id', 'email']);
  });

  const temps: string[] = [];
  afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
  const PAIRS: Record<string, [string, string, string]> = {
    Prisma: [
      'schema.prisma',
      'model users {\n  id Int @id\n  pesel String\n}\n',
      'model users {\n  id Int @id\n}\n',
    ],
    TypeORM: [
      'user.entity.ts',
      '@Entity()\nexport class users {\n  @Column() pesel: string;\n}\n',
      '@Entity()\nexport class users {\n  @Column() kod: string;\n}\n',
    ],
    'JSON Schema': [
      'users.schema.json',
      '{"type":"object","title":"users","properties":{"pesel":{"type":"string"}}}',
      '{"type":"object","title":"users","properties":{"kod":{"type":"string"}}}',
    ],
    OpenAPI: [
      'api.yaml',
      'openapi: 3.0.0\ncomponents:\n  schemas:\n    users:\n      type: object\n      properties:\n        pesel: {type: string}\n',
      'openapi: 3.0.0\ncomponents:\n  schemas:\n    users:\n      type: object\n      properties:\n        kod: {type: string}\n',
    ],
    SQL: ['1.sql', FULL, SHORT],
  };
  it.each(Object.entries(PAIRS))(
    '%s: a scan of both projects finds the field, in either order',
    (_name, [file, full, short]) => {
      for (const [a, b] of [
        [full, short],
        [short, full],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), 'stonekeep-same-'));
        temps.push(root);
        for (const [dir, text] of [
          ['panel', a],
          ['sklep', b],
        ] as const) {
          mkdirSync(dirname(join(root, dir, file)), { recursive: true });
          writeFileSync(join(root, dir, file), text);
        }
        expect(scan(loadConfig(root)).fields.map((f) => f.id)).toContain('users.pesel');
      }
    },
  );
});
