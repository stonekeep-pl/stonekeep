/** A project whose schema Stonekeep cannot read must never look like a checked project. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';

const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

const PROJECTS: Record<string, Record<string, string>> = {
  'an empty folder': {},
  // Django stood here until its models were read (schema-python.test.ts in core); Rails is still not read
  'Rails schema': {
    'db/schema.rb': 'create_table "users" do |t|\n  t.string "pesel"\nend\n',
  },
  'Rails next to JSON and YAML that are no schema': {
    'db/schema.rb': 'create_table "users" do |t|\n  t.string "pesel"\nend\n',
    'docker-compose.yml': 'services:\n  db:\n    image: postgres:16\n',
    'settings.json': '{"debug": true}',
  },
  'Liquibase XML': {
    'db/changelog.xml':
      '<databaseChangeLog><changeSet id="1" author="x"><createTable tableName="users"><column name="pesel" type="char(11)"/></createTable></changeSet></databaseChangeLog>',
  },
  'SQL without any table': { 'migrations/001.sql': 'CREATE INDEX i ON users (email);\n' },
};

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-nothing-'));
  temps.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
async function run(argv: string[], env: Io['env'] = {}) {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: tmpdir(),
    env,
  };
  return { code: await main(argv, io), stdout, stderr };
}
const MAP = 'stonekeep-datamap.json';

describe.each(Object.entries(PROJECTS))('%s', (_name, files) => {
  it('scan: says that nothing was read, fails and writes no map', async () => {
    const dir = project(files);
    const r = await run(['scan', dir]);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('Nie odczytano żadnego schematu');
    expect(r.stderr).toContain('Prism');
    expect(r.stderr).toContain('pg_dump --schema-only');
    expect(existsSync(join(dir, MAP))).toBe(false);
    const json = await run(['scan', dir, '--json']);
    expect(json.code).toBe(EXIT_ERROR);
    const out = JSON.parse(json.stdout) as { datamap: null; incomplete: string[] };
    expect(out.datamap).toBeNull();
    expect(out.incomplete.join()).toContain('No schema was read');
    expect(existsSync(join(dir, MAP))).toBe(false);
  });

  it.each([
    ['no map yet', undefined],
    ['mapped before', '{"version":1,"fields":[]}'],
  ])('check (%s): exit 2 in every format, never OK', async (_kind, map) => {
    const dir = project({ ...files, ...(map !== undefined ? { [MAP]: map } : {}) });
    for (const format of ['text', 'github']) {
      const r = await run(['check', dir, '--format', format]);
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.stdout + r.stderr).toContain(
        map === undefined ? 'stonekeep' : 'Nie odczytano żadnego schematu',
      );
      expect(r.stdout).not.toMatch(/^OK/m);
    }
  });

  it('init: refuses instead of writing an empty map', async () => {
    const dir = project(files);
    const r = await run(['init', dir, '--ci', 'none']);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('Nie odczytano żadnego schematu');
    for (const f of [MAP, 'stonekeep.config.json', 'stonekeep.ropa.yaml'])
      expect(existsSync(join(dir, f))).toBe(false);
  });
});

describe('Django models', () => {
  it('are read: the scan finds the field and writes the map', async () => {
    const dir = project({
      'app/models.py':
        'from django.db import models\nclass User(models.Model):\n    pesel = models.CharField(max_length=11)\n',
    });
    const r = await run(['scan', dir]);
    expect(r.code).toBe(EXIT_OK);
    const map = JSON.parse(readFileSync(join(dir, MAP), 'utf8')) as { fields: { id: string }[] };
    expect(map.fields.map((f) => f.id)).toEqual(['app_user.pesel']);
  });
});

describe('a project that was mapped before', () => {
  const entry = {
    id: 'users.email',
    entity: 'users',
    field: 'email',
    category: 'contact',
    rule: 'email',
    confidence: 1,
    source: 'sql',
    location: { file: 'migrations/001.sql', line: 1 },
  };
  const mapped = JSON.stringify({ version: 1, fields: [entry] });

  it('fails when nothing is read any more, also with --allow-incomplete, and keeps the map', async () => {
    const dir = project({ [MAP]: mapped });
    for (const more of [[], ['--allow-incomplete'], ['--strict']])
      expect((await run(['check', dir, ...more])).code).toBe(EXIT_ERROR);
    expect((await run(['scan', dir])).code).toBe(EXIT_ERROR);
    expect(readFileSync(join(dir, MAP), 'utf8')).toBe(mapped);
  });

  it('JSON and SARIF say it too', async () => {
    const dir = project({ [MAP]: mapped });
    for (const more of [[], ['--allow-incomplete']]) {
      const json = await run(['check', dir, '--format', 'json', ...more]);
      expect(json.code).toBe(EXIT_ERROR);
      expect(JSON.parse(json.stdout)).toMatchObject({ ok: false, nothingRead: true });
      const sarif = await run(['check', dir, '--format', 'sarif', ...more]);
      expect(sarif.code).toBe(EXIT_ERROR);
      const log = JSON.parse(sarif.stdout) as {
        runs: {
          invocations: { executionSuccessful: boolean }[];
          results: { ruleId: string; level: string; locations: unknown[] }[];
        }[];
      };
      expect(log.runs[0]?.invocations[0]?.executionSuccessful).toBe(false);
      expect(log.runs[0]?.results[0]).toMatchObject({
        ruleId: 'stonekeep/nothing-read',
        level: 'error',
      });
      expect(log.runs[0]?.results[0]?.locations).toHaveLength(1);
    }
  });
});

it('the only schema file cannot be parsed: the reason is that file, and it is no success', async () => {
  const dir = project({
    [MAP]: '{"version":1,"fields":[]}',
    'schema.prisma': 'model User {\n  email String\n',
  });
  for (const more of [[], ['--allow-incomplete']]) {
    const r = await run(['check', dir, ...more]);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stdout).toContain('schema.prisma');
    expect(r.stdout + r.stderr).not.toMatch(/No schema was read|Nie odczytano żadnego schematu/);
  }
});

it('control: a schema without personal data is a result, not a failure', async () => {
  const dir = project({ 'migrations/001.sql': 'CREATE TABLE products (sku text, price int);\n' });
  expect((await run(['scan', dir])).code).toBe(EXIT_OK);
  const check = await run(['check', dir, '--format', 'json']);
  expect(check.code).toBe(EXIT_OK);
  expect(JSON.parse(check.stdout)).not.toHaveProperty('nothingRead');
});
