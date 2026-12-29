/**
 * What the scanner is not sure about. For a deletion and for a masked copy a question counts as
 * personal data, and what nobody asks about is named. Nothing of a person stays without a word.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  runMask,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const BASE = 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n';
const SCHEMA = `
  CREATE TABLE users (id int PRIMARY KEY, email text);
  CREATE TABLE companies (id int PRIMARY KEY, user_id int REFERENCES users (id), name text, nip text, email text);
  CREATE TABLE warehouses (id int PRIMARY KEY, user_id int REFERENCES users (id), adres text, email text);`;
const ROWS = `
  INSERT INTO users VALUES (1, 'a@example.test'), (2, 'b@example.test');
  INSERT INTO companies VALUES (1, 1, 'Jan Testowy Handel', '1234563218', 'f@example.test'),
                               (2, 2, 'Other', '5260001246', 'g@example.test');
  INSERT INTO warehouses VALUES (1, 1, 'ul. Testowa 1', 'm@example.test'), (2, 2, 'ul. Inna 2', 'n@example.test');`;

let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await sql(url, SCHEMA + ROWS);
});

const config = (tables = '') => parseConnectorConfig(BASE + tables, CONNECTOR_YAML).config;
const engine = (tables = ''): PostgresConnector =>
  new PostgresConnector({ config: config(tables), url, pii: { ...pii, datamap: undefined } });
const anonymize = (tables = '', dryRun = false): Promise<DeleteResult> =>
  engine(tables).delete('1', 'anonymize', { dryRun });
const first = async (query: string): Promise<Record<string, unknown>> =>
  (await sql(url, query))[0] ?? {};
const at = (list: readonly { table: string; column: string }[] | undefined): string[] =>
  (list ?? []).map((c) => `${c.table}.${c.column}`);

describe('anonymize', () => {
  it('clears the columns the scanner only asks about', async () => {
    const r = await anonymize();
    expect(await first('SELECT nip, email FROM companies WHERE id = 1')).toEqual({
      nip: null,
      email: null,
    });
    expect(await first('SELECT adres, email FROM warehouses WHERE id = 1')).toEqual({
      adres: null,
      email: null,
    });
    expect(r.skipped).toEqual([]);
    // the other person keeps everything
    expect(await first('SELECT nip FROM companies WHERE id = 2')).toEqual({ nip: '5260001246' });
    expect(await first('SELECT adres FROM warehouses WHERE id = 2')).toEqual({
      adres: 'ul. Inna 2',
    });
  });

  it('knows a link to the person by the foreign key, whatever the column is called', async () => {
    await sql(
      url,
      `CREATE TABLE partie (id int PRIMARY KEY, x int REFERENCES users (id), uwagi text);
       INSERT INTO partie VALUES (1, 1, 'secret');`,
    );
    const r = await anonymize('tables: { partie: { owner: x } }\n');
    expect(at(r.questions)).toContain('partie.uwagi');
    expect((await first('SELECT uwagi FROM partie')).uwagi).toBeNull();
  });

  it('lists them apart from what is known, and names what stays', async () => {
    const r = await anonymize('', true);
    expect(at(r.questions)).toEqual(['companies.nip', 'warehouses.adres']);
    expect(r.questions?.[0]?.why).toBe('unclear');
    expect(r.staying).toEqual([{ table: 'companies', column: 'name', cause: 'not_recognised' }]);
    // the dry run is only a plan
    expect(await first('SELECT nip FROM companies WHERE id = 1')).toEqual({ nip: '1234563218' });
    expect(JSON.stringify(r)).not.toMatch(/Testow|1234563218/);
  });

  it('keeps a column when a person decided so, and says that', async () => {
    const keep = `tables:\n  companies:\n    keep:\n      - { column: nip, reason: 'NIP of a company' }\n`;
    const r = await anonymize(keep);
    expect((await first('SELECT nip FROM companies WHERE id = 1')).nip).toBe('1234563218');
    expect(at(r.questions)).toEqual(['warehouses.adres']);
    expect(r.staying).toContainEqual({
      table: 'companies',
      column: 'nip',
      cause: 'kept',
      reason: 'NIP of a company',
    });
    expect(r.skipped).toEqual([]);
  });

  it('does not close over a certain finding that the config keeps', async () => {
    const r = await anonymize(
      `tables:\n  companies:\n    keep:\n      - { column: email, reason: test }\n`,
    );
    expect((await first('SELECT email FROM companies WHERE id = 1')).email).toBe('f@example.test');
    expect(at(r.skipped)).toEqual(['companies.email']);
  });

  it('refuses a decision about a column that does not exist or is also to be cleared', async () => {
    await expect(
      anonymize(`tables:\n  companies:\n    keep:\n      - { column: nipp, reason: test }\n`),
    ).rejects.toThrow(/companies\.nipp/);
    expect(() =>
      config(
        `tables:\n  companies:\n    anonymize: [nip]\n    keep:\n      - { column: nip, reason: test }\n`,
      ),
    ).toThrow(/nip/);
  });

  it('makes the decision and the list part of the plan', async () => {
    const before = (await anonymize('', true)).plan;
    await sql(url, 'ALTER TABLE companies RENAME COLUMN name TO nazwa_dostawcy_kodu');
    const after = (await anonymize('', true)).plan;
    expect(after?.rules).not.toBe(before?.rules);
  });

  it('keeps tables that hold only a question from passing without a word', async () => {
    await sql(
      url,
      "CREATE TABLE pacjenci (id int PRIMARY KEY, uwagi text); INSERT INTO pacjenci VALUES (1, 'x');",
    );
    const r = await anonymize('', true);
    expect(r.uncovered).toContainEqual({
      table: 'pacjenci',
      reason: 'not_linked',
      columns: ['uwagi'],
    });
  });
});

describe('constraints', () => {
  const people = (columns: string): Promise<unknown> =>
    sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, user_id int REFERENCES users (id), email text, ${columns})`,
    );
  const skipped = (r: DeleteResult): string[] => at(r.skipped);

  it('take a placeholder where NULL is refused', async () => {
    await people('uwagi text CHECK (uwagi IS NOT NULL), notatki text NOT NULL, CHECK (1 < 2)');
    await sql(url, `INSERT INTO klienci VALUES (1, 1, 'k@example.test', 'secret', 'secret')`);
    const r = await anonymize();
    const row = await first('SELECT uwagi, notatki FROM klienci');
    expect(row.uwagi).toMatch(/^anon_/);
    expect(row.notatki).toMatch(/^anon_/);
    expect(skipped(r)).toEqual([]);
    expect(r.steps.find((s) => s.table === 'klienci')?.remaining).toBe(0);
  });

  it('name the column that does not let its value go, and clear the rest', async () => {
    await people(`uwagi text NOT NULL CONSTRAINT krotko CHECK (uwagi IN ('tak', 'nie'))`);
    await sql(url, `INSERT INTO klienci VALUES (1, 1, 'k@example.test', 'tak')`);
    const dry = await anonymize('', true);
    const r = await anonymize();
    for (const x of [dry, r])
      expect(x.skipped).toEqual([
        {
          table: 'klienci',
          column: 'uwagi',
          reason: 'the CHECK constraint krotko refuses a placeholder',
        },
      ]);
    expect(await first('SELECT email, uwagi FROM klienci')).toEqual({ email: null, uwagi: 'tak' });
  });

  it('give one of two columns a value when at least one is required', async () => {
    await people('uwagi text, CHECK (num_nonnulls(email, uwagi) >= 1)');
    await sql(url, `INSERT INTO klienci VALUES (1, 1, 'k@example.test', 'secret')`);
    const r = await anonymize();
    const row = await first('SELECT email, uwagi FROM klienci');
    expect(JSON.stringify(row)).not.toMatch(/example\.test|secret/);
    expect(skipped(r)).toEqual([]);
  });

  it('do not let a fixed placeholder collide with the one of an earlier person', async () => {
    await people('telefon bigint NOT NULL UNIQUE');
    await sql(
      url,
      `INSERT INTO klienci VALUES (1, 1, 'k@example.test', 48123456789), (2, 2, 'l@example.test', 0)`,
    );
    const r = await anonymize();
    expect(skipped(r)).toEqual(['klienci.telefon']);
    expect((await first('SELECT email FROM klienci WHERE id = 1')).email).toBeNull();
    expect((await first('SELECT telefon FROM klienci WHERE id = 1')).telefon).toBe('48123456789');
  });

  it('read the rules of a domain', async () => {
    await sql(url, `CREATE DOMAIN krotki AS text CHECK (length(VALUE) < 10)`);
    await people('uwagi krotki NOT NULL, notatki krotki');
    await sql(url, `INSERT INTO klienci VALUES (1, 1, 'k@example.test', 'secret', 'secret')`);
    const r = await anonymize();
    expect(skipped(r)).toEqual(['klienci.uwagi']);
    expect((await first('SELECT notatki FROM klienci')).notatki).toBeNull();
  });

  it('leave a link alone: the row it leads to is judged on its own', async () => {
    await sql(url, 'CREATE TABLE kody (kod text PRIMARY KEY)');
    await people('grupa_wlasna text REFERENCES kody (kod)');
    await sql(
      url,
      `INSERT INTO kody VALUES ('x'); INSERT INTO klienci VALUES (1, 1, 'k@example.test', 'x')`,
    );
    const r = await anonymize();
    expect((await first('SELECT grupa_wlasna FROM klienci')).grupa_wlasna).toBe('x');
    expect(skipped(r)).toEqual([]);
  });
});

describe('a masked copy', () => {
  const SECRET = 'mask-secret-for-tests-0123456789';
  const mask = async (tables = '', dryRun = false) => {
    const target = await harness.newDatabase();
    await sql(target, SCHEMA);
    const result = await runMask({
      config: config(tables),
      sourceUrl: url,
      targetUrl: target,
      secret: SECRET,
      pii: { ...pii, datamap: undefined },
      dryRun,
    });
    return { result, target };
  };

  it('replaces what the scanner only asks about', async () => {
    const { result, target } = await mask();
    const row = {
      ...(await sql(target, 'SELECT nip FROM companies WHERE id = 1'))[0],
      ...(await sql(target, 'SELECT adres FROM warehouses WHERE id = 1'))[0],
    } as Record<string, unknown>;
    expect(row.nip).toBeTruthy();
    expect(row.nip).not.toBe('1234563218');
    expect(row.adres).toBeTruthy();
    expect(row.adres).not.toBe('ul. Testowa 1');
    const masked = result.tables.find((t) => t.table === 'companies')?.masked;
    expect(masked?.find((m) => m.column === 'nip')?.question).toBe('unclear');
    expect(masked?.find((m) => m.column === 'email')).not.toHaveProperty('question');
  });

  it('names what is copied as it is, also in the dry run', async () => {
    const { result } = await mask('', true);
    expect(at(result.unmasked)).toEqual(['companies.name']);
  });

  it('copies a column that the config keeps, and names it', async () => {
    const { result, target } = await mask('mask: { columns: { companies.nip: keep } }\n');
    expect((await sql(target, 'SELECT nip FROM companies WHERE id = 1'))[0]?.nip).toBe(
      '1234563218',
    );
    expect(result.unmasked).toContainEqual({ table: 'companies', column: 'nip', cause: 'kept' });
  });

  it('refuses before it copies when a type cannot be masked', async () => {
    await sql(url, `ALTER TABLE users ADD pseudonimy text[] NOT NULL DEFAULT '{}'`);
    const target = await harness.newDatabase();
    await sql(target, SCHEMA + `ALTER TABLE users ADD pseudonimy text[] NOT NULL DEFAULT '{}'`);
    await expect(
      runMask({
        config: config(),
        sourceUrl: url,
        targetUrl: target,
        secret: SECRET,
        pii: { ...pii, datamap: undefined },
      }),
    ).rejects.toThrow(/users\.pseudonimy.*mask\.columns/s);
  });
});

describe('the copy for the person (art. 15)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sk-questions-'));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('holds every column of the person, also the questions and what nobody recognised', async () => {
    const file = join(dir, 'copy.zip');
    await engine().export('1', { outFile: file });
    const zip = unzipSync(readFileSync(file));
    const text = Object.values(zip)
      .map((f) => strFromU8(f))
      .join('\n');
    for (const value of ['1234563218', 'ul. Testowa 1', 'Jan Testowy Handel'])
      expect(text).toContain(value);
    expect(text).not.toContain('5260001246');
  });

  it('says which tables it could not include', async () => {
    await sql(
      url,
      "CREATE TABLE pacjenci (id int PRIMARY KEY, uwagi text); INSERT INTO pacjenci VALUES (1, 'x');",
    );
    const r = await engine().export('1', { dryRun: true });
    expect(r.uncovered).toEqual([{ table: 'pacjenci', reason: 'not_linked', columns: ['uwagi'] }]);
  });
});

it('a breach and the discovery name the questions too', async () => {
  const impact = await engine().assessBreach(['companies']);
  expect(impact.tables[0]?.toCheck).toEqual(['nip']);
  const found = await engine().discover();
  const nip = found.tables
    .find((t) => t.name === 'companies')
    ?.columns.find((c) => c.name === 'nip');
  expect(nip?.pii?.question).toBe('unclear');
});
