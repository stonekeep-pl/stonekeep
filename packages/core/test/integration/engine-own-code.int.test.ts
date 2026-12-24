/**
 * A dry run writes nothing, and it starts nothing of the shop either: no function that is not built in and
 * that nobody accepted. Every function here only leaves a notice, so a test can hear whether it ran. What
 * reading a table starts by itself cannot be avoided; it is named before the first table is read.
 */
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type EngineEvent,
} from '../../src/engine/index.js';
import { NAMES } from '../../src/engine/own-code.js';
import { CONNECTOR_YAML, asRole, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
/** Names of functions that said they ran, since the last reset. */
let heard: string[] = [];
type Connect = (this: pg.Client, ...args: unknown[]) => unknown;
const plain = Reflect.get(pg.Client.prototype, 'connect') as Connect;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  Reflect.set(pg.Client.prototype, 'connect', function (this: pg.Client, ...args: unknown[]) {
    this.on('notice', (n) => {
      const name = /^ran: (\w+)/.exec(n.message ?? '')?.[1];
      if (name !== undefined) heard.push(name);
    });
    return plain.apply(this, args);
  });
});
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'connect', plain);
});

const says = (name: string, args: string, returns: string, value: string): string =>
  `CREATE FUNCTION ${name}(${args}) RETURNS ${returns} LANGUAGE plpgsql AS $$BEGIN RAISE NOTICE 'ran: ${name}'; RETURN ${value}; END$$;`;
const connector = (
  yaml = '',
  at = url,
  logger: (e: EngineEvent) => void = () => undefined,
): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url: at,
    pii: { ...pii, datamap: undefined },
    logger,
  });
/** Every look that comes before anybody said yes to anything. */
async function everyLook(at = url, yaml = '') {
  heard = [];
  const c = connector(yaml, at);
  await c.identify();
  await c.canonicalKey('1');
  const results = {
    delete: await c.delete('1', 'delete', { dryRun: true }),
    anonymize: await c.delete('1', 'anonymize', { dryRun: true }),
    export: await c.export('1', { dryRun: true }),
  };
  return { ...results, heard: [...new Set(heard)].sort() };
}
const accept = (line: string): string =>
  `retentionApprovals:\n  - { connector: postgres, resource: 'trigger-function:${line}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`;

it('the test hears a function that runs', async () => {
  await sql(url, says('glosna', '', 'int', '1'));
  heard = [];
  await sql(url, 'SELECT glosna()');
  expect(heard).toEqual(['glosna']);
});

describe('a value that would replace personal data is not tried where that runs a function of the shop', () => {
  it.each([
    [
      'a CHECK of the table',
      'CREATE TABLE klienci (id int PRIMARY KEY, email text NOT NULL, CONSTRAINT w CHECK (sprawdz(email)));',
    ],
    [
      'a domain',
      'CREATE DOMAIN adres AS text CONSTRAINT w CHECK (sprawdz(VALUE)); CREATE TABLE klienci (id int PRIMARY KEY, email adres NOT NULL);',
    ],
  ])('%s', async (_name, table) => {
    await sql(
      url,
      `${says('sprawdz', 't text', 'boolean', 'true')} ${table} INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');`,
    );
    const r = await everyLook();
    expect(r.heard).toEqual([]);
    expect(r.anonymize.ran).toBeUndefined();
    // The plan says what it did not try, and what to read before it may.
    expect(r.anonymize.untried).toMatchObject([
      { table: 'klienci', columns: ['email'], guard: 'w', functions: ['sprawdz'] },
    ]);
    const [line = ''] = r.anonymize.untried?.[0]?.accept ?? [];
    expect(line).toMatch(/^sprawdz#[0-9a-f]{16}$/);

    heard = [];
    const yes = await connector(accept(line)).delete('1', 'anonymize', { dryRun: true });
    expect([...new Set(heard)]).toEqual(['sprawdz']);
    expect(yes.untried).toBeUndefined();
    expect(yes.ran).toMatchObject([{ function: 'sprawdz' }]);
  });

  it('a domain over another domain: no value fits by itself, so a person has to do it, and nothing runs', async () => {
    await sql(
      url,
      `${says('sprawdz', 't text', 'boolean', 'true')} CREATE DOMAIN adres AS text CHECK (sprawdz(VALUE)); CREATE DOMAIN adres2 AS adres;
       CREATE TABLE klienci (id int PRIMARY KEY, email adres2 NOT NULL); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');`,
    );
    const r = await everyLook();
    expect(r.heard).toEqual([]);
    expect(r.anonymize.skipped).toMatchObject([{ table: 'klienci', column: 'email' }]);
  });

  it('a rule of built-in functions only is tried as before', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text NOT NULL, CONSTRAINT krotko CHECK (length(email) < 20)); INSERT INTO klienci VALUES (1, 'ola@sklep.pl');`,
    );
    const { anonymize } = await everyLook();
    expect(anonymize.untried).toBeUndefined();
    expect(anonymize.skipped).toMatchObject([
      { column: 'email', reason: 'the CHECK constraint krotko refuses a placeholder' },
    ]);
  });
});

describe('a built-in function that runs a text is no proof that nothing of the shop runs', () => {
  it.each([
    [
      'a query as text',
      `query_to_xml('SELECT sprawdz(''x'')', true, true, '') IS NOT NULL AND email <> ''`,
    ],
    ['a table as text', `table_to_xml('slownik', true, true, '') IS NOT NULL AND email <> ''`],
    ['a name nobody here knows', `pg_column_size(email) < 500`],
    ['a setting that is changed', `set_config('stonekeep.proba', email, true) IS NOT NULL`],
  ])('%s: the value is not tried, and a person may accept the rule', async (_name, check) => {
    await sql(
      url,
      `${says('sprawdz', 't text', 'boolean', 'true')} CREATE TABLE slownik (n int);
       CREATE TABLE klienci (id int PRIMARY KEY, email text NOT NULL); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
       ALTER TABLE klienci ADD CONSTRAINT w CHECK (${check}) NOT VALID;`,
    );
    const r = await everyLook();
    expect(r.heard).toEqual([]);
    expect(r.anonymize.ran).toBeUndefined();
    expect(r.anonymize.untried).toMatchObject([
      { table: 'klienci', columns: ['email'], guard: 'w' },
    ]);
    const lines = r.anonymize.untried?.[0]?.accept ?? [];
    expect(lines.some((l) => /^rule klienci\.w#[0-9a-f]{16}$/.test(l))).toBe(true);
    // A function that stands only in the text of the rule has to be read as well.
    expect(lines.some((l) => l.startsWith('sprawdz#'))).toBe(check.includes('sprawdz'));
    const all = (l: readonly string[]): string =>
      `retentionApprovals:\n${l.map((x) => accept(x).split('\n')[1] ?? '').join('\n')}\n`;
    const yes = await connector(all(lines)).delete('1', 'anonymize', { dryRun: true });
    expect(yes.untried).toBeUndefined();
    expect(yes.ran?.length).toBeGreaterThan(0);
    // The same name with another text is another rule.
    await sql(
      url,
      `ALTER TABLE klienci DROP CONSTRAINT w; ALTER TABLE klienci ADD CONSTRAINT w CHECK (${check} AND id > 0) NOT VALID;`,
    );
    const changed = await connector(all(lines)).delete('1', 'anonymize', { dryRun: true });
    expect(changed.untried).toMatchObject([{ guard: 'w' }]);
  });

  it.each([
    `email ~ '^[^@]+@[^@]+$' AND length(trim(email)) > 2`,
    `lower(email) <> '' AND email NOT IN ('a', 'b') AND coalesce(email, '') <> 'x'`,
    `char_length(email) BETWEEN 1 AND 200 AND position('x' in email) >= 0`,
    `email LIKE '%' AND (CASE WHEN email = 'q' THEN 1 ELSE 2 END) = 2`,
    `split_part(email, '@', 1) <> '' AND email::varchar(300) IS NOT NULL`,
  ])('an ordinary rule is tried as before: %s', async (check) => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text NOT NULL, CONSTRAINT w CHECK (${check})); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');`,
    );
    const { anonymize } = await everyLook();
    expect(anonymize.untried).toBeUndefined();
  });

  it('a policy that runs a text is named before the first table is read', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl');
       ALTER TABLE klienci ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON klienci USING (pg_column_size(email) >= 0);`,
    );
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role};`,
      async (at) => {
        const r = await connector('', at).delete('1', 'delete', { dryRun: true });
        expect(r.mayRun).toMatchObject([
          { function: 'pg_column_size', why: 'policy', on: 'klienci' },
        ]);
      },
    );
  });

  it('a policy that turns a value into a domain is named, because the checks of the domain run', async () => {
    await sql(
      url,
      `${says('sprawdz', 't text', 'boolean', 'true')} CREATE DOMAIN adres AS text CHECK (sprawdz(VALUE));
       CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl');
       ALTER TABLE klienci ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON klienci USING (email::adres IS NOT NULL);`,
    );
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role};`,
      async (at) => {
        const r = await connector('', at).delete('1', 'delete', { dryRun: true });
        expect(r.mayRun).toMatchObject([{ function: 'adres', why: 'policy', on: 'klienci' }]);
      },
    );
  });

  it('a policy that only compares is no reason to name anything', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, kto text DEFAULT current_user); INSERT INTO klienci VALUES (1, 'ola@sklep.pl', 'x');
       ALTER TABLE klienci ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON klienci USING (kto = current_user OR coalesce(current_setting('app.kto', true), '') <> kto);`,
    );
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role};`,
      async (at) => {
        const r = await connector('', at).delete('1', 'delete', { dryRun: true });
        expect(r.mayRun).toBeUndefined();
      },
    );
  });
});

describe('two placeholders are compared the way the unique index does it', () => {
  // The operator says that every two values are the same, so it would decide the plan if it were asked.
  const own = (type: string): string =>
    `${says('porownaj', `a ${type}, b ${type}`, 'boolean', 'true')} CREATE OPERATOR public.= (LEFTARG = ${type}, RIGHTARG = ${type}, FUNCTION = porownaj);`;
  const shop = (type: string): string =>
    `CREATE TABLE klienci (id int PRIMARY KEY, email ${type} NOT NULL, inny ${type}); CREATE UNIQUE INDEX jeden ON klienci (email);
     INSERT INTO klienci (id, email) VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');`;

  it('not with an operator of the shop for a domain', async () => {
    await sql(url, `CREATE DOMAIN adres AS text; ${shop('adres')}`);
    const before = (await everyLook()).anonymize;
    await sql(url, own('adres'));
    const r = await everyLook();
    expect(r.heard).toEqual([]);
    expect(r.anonymize.skipped).toEqual(before.skipped);
    expect(r.anonymize.untried).toBeUndefined();
    expect(r.anonymize.ran).toBeUndefined();
  });

  it('not with one that stands before the built-in one in search_path', async (ctx) => {
    await sql(
      url,
      `${shop('text')} ${own('text')} DO $$BEGIN EXECUTE format('ALTER DATABASE %I SET search_path = public, pg_catalog', current_database()); END$$;`,
    );
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    const path = (await c.query<{ search_path: string }>('SHOW search_path')).rows[0]?.search_path;
    await c.end();
    if (path !== 'public, pg_catalog') ctx.skip('This server keeps one session for everybody.');
    const r = await everyLook();
    // Reading with a condition may start it, and that is named. The try may not.
    expect(r.anonymize.skipped).toEqual([]);
    expect(r.anonymize.untried).toBeUndefined();
  });

  it('a real conflict is still found, also with INCLUDE and in a domain', async () => {
    await sql(
      url,
      `CREATE DOMAIN dzien AS date; CREATE TABLE klienci (id int PRIMARY KEY, email text, data_urodzenia dzien NOT NULL); CREATE UNIQUE INDEX jeden ON klienci (data_urodzenia) INCLUDE (id);
       INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '1990-05-01'), (2, 'jan@sklep.pl', '1985-02-03');`,
    );
    // The placeholder of a date is always the same day, so the second one collides with the first.
    const first = await connector().delete('1', 'anonymize', { dryRun: true });
    expect(first.skipped).toEqual([]);
    await connector().delete('1', 'anonymize', { dryRun: false });
    const second = await connector().delete('2', 'anonymize', { dryRun: true });
    expect(second.skipped).toMatchObject([{ column: 'data_urodzenia' }]);
  });
});

describe('nothing of the shop runs in any look', () => {
  it('a key whose type is a domain with a check of its own', async () => {
    await sql(
      url,
      `${says('sprawdz', 'n int', 'boolean', 'true')} CREATE DOMAIN numer AS int CHECK (sprawdz(VALUE));
       CREATE TABLE klienci (id numer PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
       CREATE TABLE zamowienia (id numer PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), opis text); INSERT INTO zamowienia VALUES (10, 1, 'x');`,
    );
    const r = await everyLook();
    expect(r.heard).toEqual([]);
    expect(r.delete.steps.map((s) => [s.table, s.rows])).toContainEqual(['zamowienia', 1]);
  });

  it('triggers, rules, defaults, checks, views, indexes on expressions', async () => {
    await sql(
      url,
      `${says('sprawdz', 't text', 'boolean', 'true')} ${says('domyslna', '', 'text', "'x'")} ${says('wyzwalacz', '', 'trigger', 'NULL')}
       CREATE FUNCTION skrot(t text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$BEGIN RAISE NOTICE 'ran: skrot'; RETURN lower(t); END$$;
       CREATE TABLE klienci (id int PRIMARY KEY, email text, uwagi text DEFAULT domyslna());
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), opis text DEFAULT domyslna() CHECK (sprawdz(opis)));
       INSERT INTO klienci VALUES (1, 'ola@sklep.pl', 'x'), (2, 'jan@sklep.pl', 'y'); INSERT INTO zamowienia VALUES (10, 1, 'x');
       CREATE INDEX ON klienci (skrot(email)); CREATE INDEX ON zamowienia (id) WHERE skrot(opis) = 'x';
       CREATE VIEW widok AS SELECT skrot(email) AS e FROM klienci;
       CREATE RULE zapis AS ON DELETE TO zamowienia DO ALSO SELECT sprawdz(OLD.opis);
       CREATE TRIGGER t BEFORE DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION wyzwalacz(); ANALYZE;`,
    );
    const r = await everyLook();
    expect(r.heard).toEqual([]);
    expect(r.delete.mayRun).toBeUndefined();
    expect(r.delete.ran).toBeUndefined();
  });
});

describe('what reading starts by itself is named, before a table is read', () => {
  const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, stan text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl', 'a'), (2, 'jan@sklep.pl', 'b');`;

  it('a policy of row level security', async () => {
    await sql(
      url,
      `${SHOP} ${says('widzi', 'n int', 'boolean', 'true')} ALTER TABLE klienci ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON klienci USING (widzi(id));`,
    );
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role};`,
      async (at) => {
        const events: string[] = [];
        heard = [];
        const r = await connector('', at, (e) => {
          if (e.type === 'own_code') events.push(`${e.functions.join()}, heard ${heard.length}`);
        }).delete('1', 'delete', { dryRun: true });
        expect(r.mayRun).toMatchObject([{ function: 'widzi', why: 'policy', on: 'klienci' }]);
        expect(events[0]).toBe('widzi, heard 0');
        expect([...new Set(heard)]).toEqual(['widzi']);
        const copy = await connector('', at).export('1', { dryRun: true });
        expect(copy.mayRun).toMatchObject([{ function: 'widzi' }]);
      },
    );
  });

  it.each([
    [
      'a cast to text',
      `CREATE TYPE stan AS ENUM ('a', 'b'); ${says('na_tekst', 's stan', 'text', "'a'")} CREATE CAST (stan AS text) WITH FUNCTION na_tekst(stan);
       ALTER TABLE klienci ALTER COLUMN stan TYPE stan USING stan::stan;`,
      ['na_tekst', 'cast'],
    ],
    [
      'an operator with a sign the program uses',
      `${says('rowne', 'a text, b int', 'boolean', 'true')} CREATE OPERATOR = (FUNCTION = rowne, LEFTARG = text, RIGHTARG = int);`,
      ['rowne', 'operator'],
    ],
    [
      'a function called like a built-in one the program uses',
      says('json_build_array', 't text', 'json', "'[]'"),
      ['json_build_array', 'name'],
    ],
  ])('%s', async (_name, ddl, [fn, why]) => {
    await sql(url, `${SHOP} ${ddl}`);
    const r = await everyLook();
    for (const result of [r.delete, r.anonymize, r.export]) {
      // Named as a possibility. That it ran is not said, because nobody here can tell.
      expect(result.mayRun).toContainEqual(expect.objectContaining({ function: fn, why }));
      expect((result as { ran?: unknown }).ran).toBeUndefined();
    }
    // Nothing ran that was not named.
    expect(r.heard.filter((name) => name !== fn)).toEqual([]);
  });
});

it('every built-in function in our statements is on the list of names that the shop could have too', async () => {
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text NOT NULL CHECK (length(email) < 200), telefon text, dane jsonb);
     INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '+48 600 100 001', '{}'), (2, 'jan@sklep.pl', NULL, '{}');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), kontakt text);
     INSERT INTO zamowienia VALUES (10, 1, 2, 'ola2@sklep.pl'), (11, 2, 1, 'x');
     CREATE TABLE dziennik (linia text, dane jsonb); INSERT INTO dziennik VALUES ('mail do ola@sklep.pl', '{}');
     CREATE TABLE punkty (id int PRIMARY KEY, klient_nr int, ile int); INSERT INTO punkty VALUES (1, 1, 5);
     CREATE MATERIALIZED VIEW raport AS SELECT * FROM dziennik;`,
  );
  type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
  const query = Reflect.get(pg.Client.prototype, 'query') as Query;
  const sent: string[] = [];
  Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
    const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string }).text;
    sent.push(text ?? '');
    return query.apply(this, args);
  });
  try {
    await everyLook();
  } finally {
    Reflect.set(pg.Client.prototype, 'query', query);
  }
  // Words of the language that stand before a bracket, names that a statement gives itself, and types.
  const WORDS = new Set(
    (
      'and any array as case cast coalesce distinct else exists extract filter from in interval is lateral like materialized not ' +
      'nullif on only or over row rows select set then union using values when where with bit char numeric varchar'
    ).split(' '),
  );
  const names = new Set<string>();
  for (const text of sent) {
    const own = new Set(
      [...text.matchAll(/\b(?:AS|RECURSIVE|LATERAL|,)\s+([a-z_][a-z0-9_]*)\s*\(/g)].map(
        (m) => m[1],
      ),
    );
    const plain = text.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""');
    for (const [, name = ''] of plain.matchAll(/(?<![\w."])([a-z_][a-z0-9_]*)\(/g))
      // A single letter is the short name of a table in that statement.
      if (name.length > 1 && !WORDS.has(name) && !own.has(name)) names.add(name);
  }
  expect(names.size).toBeGreaterThan(20);
  expect([...names].filter((n) => !NAMES.includes(n)).sort()).toEqual([]);
});
