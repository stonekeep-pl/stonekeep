// auth.users.email and app.users.email are two fields with two decisions.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  ambiguousText,
  buildRopa,
  check,
  createDataMap,
  judgeTable,
  loadConfig,
  parseDataMap,
  parsePolicy,
  parseRopa,
  planMigration,
  reviewChanges,
  ropaTemplate,
  scan,
  serializeDataMap,
  type DataMap,
} from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
function project(files: Record<string, string>, config: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'stonekeep-identity-'));
  temps.push(root);
  const all = { ...files, 'stonekeep.config.json': JSON.stringify(config) };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return loadConfig(root);
}
const ids = (config: ReturnType<typeof loadConfig>) => scan(config).fields.map((f) => f.id);

const AUTH = 'CREATE TABLE auth.users (id int, email text, phone text);\n';
const APP = 'CREATE TABLE app.users (id int, email text);\n';
const PUBLIC = 'CREATE TABLE users (id int, email text);\n';

/** A map as 0.9.0 wrote it: no schema anywhere. */
const oldMap = (...names: string[]): DataMap =>
  parseDataMap(
    {
      version: 1,
      fields: names.map((id) => ({
        id,
        entity: id.split('.')[0],
        field: id.split('.')[1],
        category: 'contact',
        rule: id.split('.')[1],
        confidence: 0.95,
        source: 'sql',
        location: { file: 'a.sql', line: 1 },
      })),
    },
    'old',
  );

describe('ids', () => {
  it('keeps two schemas apart, and the default one out of the id', () => {
    expect(ids(project({ 'a.sql': AUTH + APP }))).toEqual([
      'app.users.email',
      'auth.users.email',
      'auth.users.phone',
    ]);
    expect(ids(project({ 'a.sql': PUBLIC }))).toEqual(['users.email']);
    expect(ids(project({ 'a.sql': PUBLIC.replace('users', 'public.users') }))).toEqual([
      'users.email',
    ]);
  });

  it('names the default schema where another one has the same table', () => {
    expect(ids(project({ 'a.sql': PUBLIC + AUTH }))).toContain('public.users.email');
  });

  it('keeps two databases of one file apart', () => {
    const sql = `USE sklep;\n${PUBLIC}USE panel;\n${PUBLIC}`;
    expect(ids(project({ 'a.sql': sql }))).toEqual(['panel.users.email', 'sklep.users.email']);
    expect(ids(project({ 'a.sql': `USE sklep;\n${PUBLIC}` }))).toEqual(['users.email']);
  });

  it('reads the schema of Prisma and TypeORM', () => {
    const prisma = 'model User {\n  id Int @id\n  email String\n\n  @@schema("auth")\n}\n';
    expect(ids(project({ 'schema.prisma': prisma }))).toEqual(['auth.User.email']);
    const entity = (options: string) =>
      `@Entity(${options})\nexport class User {\n  @Column()\n  email: string;\n}\n`;
    expect(ids(project({ 'u.entity.ts': entity("{ schema: 'auth' }") }))).toEqual([
      'auth.User.email',
    ]);
    expect(ids(project({ 'u.entity.ts': entity("'users', { schema: 'auth' }") }))).toEqual([
      'auth.User.email',
    ]);
    expect(ids(project({ 'u.entity.ts': entity("'users'") }))).toEqual(['User.email']);
  });

  it('keeps the named sources of one repository apart, without a note about two projects', () => {
    const files = { 'apps/panel/db/1.sql': PUBLIC, 'apps/sklep/db/1.sql': PUBLIC };
    const sources = { panel: ['apps/panel/**'], sklep: ['apps/sklep/**'] };
    const named = project(files, { sources });
    expect(ids(named)).toEqual(['panel/users.email', 'sklep/users.email']);
    expect(scan(named).warnings).toEqual([]);
    expect(scan(project(files)).warnings).toHaveLength(1);
  });

  it('judges a table by its own columns only', () => {
    const sql =
      'CREATE TABLE a.rekordy (nazwa text, kolor text);\nCREATE TABLE b.rekordy (nazwa text, email text);\n';
    const asked = scan(project({ 'a.sql': sql })).toCheck.map((f) => f.id);
    expect(asked.some((id) => id.startsWith('a.'))).toBe(false);
  });
});

describe('map format', () => {
  it('leaves an absent part out of the result', () => {
    const [f] = scan(project({ 'a.sql': PUBLIC })).fields;
    expect(Object.keys(f ?? {})).not.toContain('schema');
    expect(Object.keys(f ?? {})).not.toContain('dataSource');
  });

  it("takes a name of one line that is nobody's mailbox", () => {
    for (const name of ['', 'a@b.pl', 'a\nb'])
      expect(() => project({ 'a.sql': PUBLIC }, { project: name })).toThrow(/project/);
  });

  it('is version 1 as long as nothing needs more, and version 2 with the parts of the identity', () => {
    expect(createDataMap(scan(project({ 'a.sql': PUBLIC })).fields).version).toBe(1);
    const map = createDataMap(scan(project({ 'a.sql': AUTH + APP })).fields, {
      organization: 'Przykład sp. z o.o.',
      project: 'sklep',
    });
    const written = JSON.parse(serializeDataMap(map)) as Record<string, unknown>;
    expect(written).toMatchObject({ version: 2, project: 'sklep' });
    expect(written.fields).toContainEqual(
      expect.objectContaining({ id: 'auth.users.email', schema: 'auth', entity: 'users' }),
    );
    expect(parseDataMap(written, 'x')).toEqual(map);
  });

  it('refuses the map of another project in Polish', () => {
    const config = project({ 'a.sql': PUBLIC }, { project: 'sklep' });
    const foreign: DataMap = { ...oldMap(), version: 2, project: 'magazyn' };
    expect(() => check(config, foreign)).toThrow(/należy do projektu „magazyn”/);
    expect(check(config, { ...foreign, project: 'sklep' }).unmapped).toHaveLength(1);
  });
});

describe('old entries and decisions', () => {
  it('an old entry that fits one field stands for it', () => {
    const result = check(project({ 'a.sql': APP }), oldMap('users.email'));
    expect(result.ok).toBe(true);
    expect(result.stale).toEqual([]);
  });

  it('an old entry that fits two fields stands for neither, and says so in Polish', () => {
    const result = check(project({ 'a.sql': AUTH + APP }), oldMap('users.email', 'users.phone'));
    expect(result.ok).toBe(false);
    expect(result.unmapped.map((f) => f.id)).toEqual(['app.users.email', 'auth.users.email']);
    expect(result.stale).toEqual([]);
    expect(result.ambiguous).toEqual([
      { where: 'map', id: 'users.email', candidates: ['auth.users.email', 'app.users.email'] },
    ]);
    expect(result.ambiguous.map(ambiguousText).join()).toContain('pasuje do kilku pól');
  });

  it('also when one of the two is not personal, or is hidden by a marker', () => {
    const marked = AUTH.replace('phone text', 'phone text').replace(
      'CREATE',
      '-- stonekeep-ignore\nCREATE',
    );
    const result = check(project({ 'a.sql': marked + APP }), oldMap('users.email'));
    expect(result.ambiguous).toHaveLength(1);
  });

  it('each schema has its own decision in the config', () => {
    const overrides = { 'auth.users.email': { ignore: true } };
    expect(ids(project({ 'a.sql': AUTH + APP }, { overrides }))).toEqual([
      'app.users.email',
      'auth.users.phone',
    ]);
  });

  it('a short decision works for the one field it can mean, and for none of two', () => {
    const overrides = { 'users.email': { ignore: true } };
    expect(ids(project({ 'a.sql': APP }, { overrides }))).toEqual([]);
    const two = scan(project({ 'a.sql': AUTH + APP }, { overrides }));
    expect(two.fields.map((f) => f.id)).toContain('app.users.email');
    expect(two.fields.map((f) => f.id)).toContain('auth.users.email');
    expect(two.ambiguous).toMatchObject([{ where: 'overrides', id: 'users.email' }]);
  });

  it('the default schema can be named where it has to be', () => {
    const overrides = { 'public.users.email': { ignore: true } };
    expect(ids(project({ 'a.sql': PUBLIC + AUTH }, { overrides }))).toEqual([
      'auth.users.email',
      'auth.users.phone',
    ]);
  });
});

describe('a live table, whose schema nobody names', () => {
  const judged = (overrides: object) =>
    judgeTable(
      {
        name: 'users',
        columns: [
          { name: 'pole_x', type: 'text' },
          { name: 'email', type: 'text' },
        ],
      },
      project({}, { overrides }),
    ).found.map((f) => f.column);
  it('keeps a full decision that a column is personal, and not one that it is safe', () => {
    expect(judged({})).toEqual(['email']);
    expect(judged({ 'auth.users.pole_x': { category: 'identity' } })).toContain('pole_x');
    expect(judged({ 'auth.users.email': { ignore: true } })).toEqual(['email']);
    expect(judged({ 'app_users.email': { ignore: true } })).toEqual(['email']);
  });
});

describe('the review of a pull request that brings the new names', () => {
  const now = createDataMap(scan(project({ 'a.sql': AUTH + APP })).fields);
  const policy = (id: string) =>
    parsePolicy(`version: 1\nfields:\n  ${id}: { purpose: kontakt, owner: biuro }\n`);
  const asked = (before: string[], oldId: string) =>
    reviewChanges(
      { map: oldMap(...before), policy: policy(oldId) },
      { map: now, policy: policy('auth.users.phone') },
      { today: '2026-12-19' },
    ).findings.map((f) => `${f.rule} ${f.fieldId}`);
  it('knows a field under its new name, and asks about one it cannot tell', () => {
    const findings = asked(['users.phone', 'users.email'], 'users.phone');
    expect(findings.filter((f) => f.includes('phone'))).toEqual([]);
    expect(findings).toContain('field-added auth.users.email');
    expect(findings).toContain('field-added app.users.email');
  });
});

describe('planMigration', () => {
  const plan = (sql: string, map: DataMap, texts: Record<string, string> = {}, config = {}) =>
    planMigration({
      map,
      texts,
      identities: scan(project({ 'a.sql': sql })).identities,
      owner: config,
    });

  it('moves what fits one field and leaves open what fits two', () => {
    const policy =
      'version: 1\nfields:\n  # kontakt\n  users.phone: { purpose: dostawa, owner: biuro } # zostaje\n' +
      '  users.email: { purpose: konto, owner: biuro }\nexceptions:\n  - field: users.phone\n    rule: decision-missing\n';
    const config = JSON.stringify({ overrides: { 'users.phone': { category: 'contact' } } });
    const ropa = 'activities:\n  - id: a\n    fields: [users.phone, users.email]\n';
    const { items, texts } = plan(AUTH + APP, oldMap('users.email', 'users.phone'), {
      policy,
      config,
      ropa,
    });
    expect(items.filter((i) => i.state === 'ambiguous').map((i) => [i.file, i.id])).toEqual([
      ['map', 'users.email'],
      ['policy', 'users.email'],
      ['ropa', 'users.email'],
    ]);
    const map = parseDataMap(JSON.parse(texts.map ?? ''), 'new');
    expect(map.fields.map((f) => [f.id, f.schema])).toEqual([['auth.users.phone', 'auth']]);
    // only the names change: comments and order stay
    expect(texts.policy).toBe(policy.replaceAll('users.phone', 'auth.users.phone'));
    expect(texts.config).toBe(config.replace('users.phone', 'auth.users.phone'));
    expect(texts.ropa).toBe(ropa.replace('users.phone', 'auth.users.phone'));
  });

  it('moves one decision for several columns as a whole, or leaves it open', () => {
    const config = (key: string) => JSON.stringify({ overrides: { [key]: { ignore: true } } });
    const sql = AUTH.replace('phone', 'telefon_x text, phone') + APP;
    expect(plan(sql, oldMap(), { config: config('users.{phone,telefon_x}') }).texts.config).toBe(
      config('auth.users.{phone,telefon_x}'),
    );
    const open = plan(sql, oldMap(), { config: config('users.{phone,email}') });
    expect(open.texts).toEqual({});
    expect(open.items).toMatchObject([{ id: 'users.{phone,email}', state: 'ambiguous' }]);
  });

  it('does not put a second decision on a field that has one', () => {
    const config = JSON.stringify({
      overrides: { 'users.email': { ignore: true }, 'app.users.email': { category: 'contact' } },
    });
    const { items, texts } = plan(APP, oldMap(), { config });
    expect(items).toEqual([
      { file: 'config', id: 'users.email', state: 'taken', to: 'app.users.email' },
    ]);
    expect(texts).toEqual({});
  });

  it('has nothing to do in a project without schemas', () => {
    expect(plan(PUBLIC, oldMap('users.email'))).toEqual({ items: [], texts: {} });
  });

  it('keeps an entry whose field is gone, and says it', () => {
    const { items, texts } = plan(APP, oldMap('users.email', 'stare.email'));
    expect(items).toContainEqual({ file: 'map', id: 'stare.email', state: 'gone' });
    expect(texts.map).toContain('"stare.email"');
  });
});

describe('record of processing', () => {
  const datamap = createDataMap(scan(project({ 'a.sql': AUTH + APP })).fields);
  const record = (entities: string) =>
    buildRopa(
      parseRopa(
        parse(
          ropaTemplate(datamap, 'pl').replace(
            /entities:\n(?: +- .*\n)+/,
            `entities: [${entities}]\n`,
          ),
        ),
      ),
      datamap,
    );
  it('covers one schema or both', () => {
    expect(record('app.users').uncoveredEntities).toEqual(['auth.users']);
    expect(record('users').uncoveredEntities).toEqual([]);
    expect(ropaTemplate(datamap)).toContain('"auth.users"');
  });
});
