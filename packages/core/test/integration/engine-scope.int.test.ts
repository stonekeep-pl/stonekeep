/**
 * What the engine may touch. A deletion names exactly one person, changes nothing outside its plan
 * and says what it cannot see. PGlite has one session for everybody, so waiting for the lock of
 * another operator and pooled connections are not shown here: see postgres-proof.int.test.ts.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteMode,
  type DeleteResult,
} from '../../src/engine/index.js';
import {
  CONNECTOR_YAML,
  asRole,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from './harness.js';

const ctx = loadEngineContext(CONNECTOR_YAML);
const base = readFileSync(CONNECTOR_YAML, 'utf8');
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
  await loadFixture(url);
});

interface Options {
  dryRun?: boolean;
  yaml?: string;
  subject?: string;
  mode?: DeleteMode;
}
const connector = (yaml = base): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(yaml, CONNECTOR_YAML).config,
    url,
    pii: ctx.pii,
  });
const run = (o: Options = {}): Promise<DeleteResult> =>
  connector(o.yaml).delete(o.subject ?? '1', o.mode ?? 'delete', { dryRun: o.dryRun ?? false });

interface Refusal {
  message: string;
  reason?: string;
  findings?: { table: string; cause: string }[];
}
const refusal = (o: Options = {}): Promise<Refusal | undefined> =>
  run(o).then(
    () => undefined,
    (e: unknown) => e as Refusal,
  );
const count = async (from: string): Promise<number> =>
  (await sql<{ n: number }>(url, `SELECT count(*)::int AS n FROM ${from}`))[0]?.n ?? -1;
/** The engine connects as a role that has only these rights. */
const withRights = <T>(grants: (role: string) => string, work: () => Promise<T>): Promise<T> =>
  asRole(harness, url, grants, async (login) => {
    const admin = url;
    url = login;
    try {
      return await work();
    } finally {
      url = admin;
    }
  });
const ALL = (role: string): string => `GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role};`;
const person = (): Promise<number> => count('users WHERE id = 1');
const found = (r: DeleteResult): string[] =>
  (r.sideEffects ?? []).map((f) => `${f.cause} ${f.table}`);
const excludeAddresses = base.replace('tables:\n', 'tables:\n  addresses:\n    exclude: true\n');
const accept = (table: string, dates = "approvedOn: '2026-01-01'"): string =>
  `${base}\nretentionApprovals:\n  - { connector: postgres, resource: 'trigger-table:${table}', reference: 'ROPA: dziennik zmian', approvedBy: właściciel sklepu, ${dates} }\n`;

describe('exactly one person', () => {
  const byPhone = base.replace('key: id', 'key: phone');

  it.each([true, false])(
    'a key that fits two people changes nothing (dry run: %s)',
    async (dryRun) => {
      await sql(
        url,
        `UPDATE users SET phone = 'firma-1' WHERE id IN (1, 2);
         CREATE FUNCTION loud() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ran'; END $$;
         CREATE TRIGGER s BEFORE UPDATE ON invoices EXECUTE FUNCTION loud()`, // the first step of the plan
      );
      const e = await refusal({ dryRun, yaml: byPhone, subject: 'firma-1' });
      expect(e?.reason).toBe('subject_not_unique');
      expect(e?.message).not.toContain('firma-1');
      expect(await count('users')).toBe(3);
    },
  );

  it('a key that fits nobody runs no changing statement', async () => {
    // A statement trigger fires although no row matches: it proves whether the statement ran.
    await sql(
      url,
      `CREATE FUNCTION loud() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ran'; END $$;
       CREATE TRIGGER s BEFORE DELETE ON orders EXECUTE FUNCTION loud()`,
    );
    const r = await run({ subject: '999999' });
    expect(r).toMatchObject({ subjectFound: false, totalRows: 0 });
    expect(r.steps.map((s) => s.table)).toContain('invoices');
  });

  it('locks the row of the person before anything else is changed', async () => {
    const e = await withRights(
      (role) => `GRANT SELECT, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
      () => refusal(),
    );
    // FOR UPDATE needs the right to update; the plan itself would first fail on "invoices".
    expect(e?.message).toContain('during subject lock');
    expect(await person()).toBe(1);
  });

  it('a second person who gets the same key during the run stops it as well', async () => {
    // That person has no other rows, so no foreign key would stop the deletion either.
    await sql(
      url,
      `INSERT INTO users (id, email, full_name) VALUES (4, 'synthetic@example.test', 'Osoba');
       UPDATE users SET phone = 'firma-1' WHERE id = 1;
       CREATE FUNCTION same() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN UPDATE users SET phone = 'firma-1' WHERE id = 4; RETURN OLD; END $$;
       CREATE TRIGGER s AFTER DELETE ON orders FOR EACH ROW EXECUTE FUNCTION same()`,
    );
    const e = await refusal({ yaml: byPhone, subject: 'firma-1' });
    expect(await count('users')).toBe(4);
    // the row is named by its primary key, so the other person was never in danger
    expect(e?.reason).toBe('unplanned_change');
  });

  it('a lookup never takes one of several people', async () => {
    await sql(url, "UPDATE users SET phone = 'firma-1' WHERE id IN (1, 2)");
    await expect(connector(byPhone).lookupSubject('firma-1', ['email'])).rejects.toMatchObject({
      reason: 'subject_not_unique',
    });
  });
});

describe('the database would delete more than the plan', () => {
  const invoicesElsewhere = `CREATE SCHEMA ksiegowosc;
    CREATE TABLE ksiegowosc.faktury (id serial PRIMARY KEY, user_id int REFERENCES public.users (id) ON DELETE CASCADE);
    CREATE TABLE ksiegowosc.pozycje (id serial PRIMARY KEY, faktura int REFERENCES ksiegowosc.faktury (id) ON DELETE CASCADE);
    INSERT INTO ksiegowosc.faktury (user_id) VALUES (1);
    INSERT INTO ksiegowosc.pozycje (faktura) VALUES (1);`;

  it('a cascade into another schema is refused before the start and stands in the dry run', async () => {
    await sql(url, invoicesElsewhere);
    const dry = await run({ dryRun: true });
    expect(dry.refusals).toEqual([
      { table: 'ksiegowosc.faktury', cause: 'cascade_outside_plan', rows: 1 },
      { table: 'ksiegowosc.pozycje', cause: 'cascade_outside_plan', rows: null },
    ]);
    const e = await refusal();
    expect(e).toMatchObject({ reason: 'scope_refused', findings: dry.refusals });
    expect(e?.message).toContain('ksiegowosc.faktury');
    expect(await person()).toBe(1);
    expect(await count('ksiegowosc.faktury')).toBe(1);
    expect(await count('orders WHERE user_id = 1')).toBe(2);
  });

  it('does not stop for a person who has no rows there', async () => {
    await sql(url, invoicesElsewhere);
    const r = await run({ subject: '3' });
    expect(r.refusals).toBeUndefined();
    expect(await count('users WHERE id = 3')).toBe(0);
    expect(await count('ksiegowosc.faktury')).toBe(1);
  });

  it('a cascade into an excluded table is refused', async () => {
    const dry = await run({ dryRun: true, yaml: excludeAddresses });
    expect(dry.refusals).toEqual([{ table: 'addresses', cause: 'cascade_into_excluded', rows: 1 }]);
    expect((await refusal({ yaml: excludeAddresses }))?.reason).toBe('scope_refused');
    expect(await person()).toBe(1);
    expect(await count('addresses WHERE user_id = 1')).toBe(1);
  });

  it('also when the config ignores the foreign keys of the database', async () => {
    const e = await refusal({
      yaml: base.replace('datamap:', 'useDatabaseForeignKeys: false\ndatamap:'),
    });
    expect(e?.reason).toBe('scope_refused');
    expect(e?.findings?.map((f) => f.table)).toEqual(
      expect.arrayContaining(['addresses', 'invoices']),
    );
    expect(await count('invoices')).toBe(2);
  });

  it('a cascade into a table the role cannot read is refused, because nobody can count it', async () => {
    await sql(url, invoicesElsewhere);
    const e = await withRights(ALL, () => refusal());
    expect(e?.findings?.[0]).toEqual({
      table: 'ksiegowosc.faktury',
      cause: 'cascade_outside_plan',
      rows: null,
      // Said with the refusal, so that the output can name the reason and the way on.
      unread: ['ksiegowosc.faktury'],
    });
    expect(await person()).toBe(1);
  });

  it('retained invoices with ON DELETE CASCADE are no reason to refuse: the link is cut first', async () => {
    const r = await run();
    expect(r.refusals).toBeUndefined();
    expect(await count('invoices')).toBe(2);
  });
});

describe('what may keep data is named', () => {
  it('a table in another schema whose link is only cleared', async () => {
    await sql(
      url,
      `CREATE SCHEMA crm;
       CREATE TABLE crm.notes (id serial PRIMARY KEY, user_id int REFERENCES public.users (id) ON DELETE SET NULL, email text);
       INSERT INTO crm.notes (user_id, email) VALUES (1, 'synthetic@example.test')`,
    );
    const finding = { table: 'crm.notes', cause: 'link_cleared', rows: 1 };
    expect((await run({ dryRun: true })).sideEffects).toContainEqual(finding);
    expect((await run()).sideEffects).toContainEqual(finding);
    expect(await person()).toBe(0);
    expect(await count('crm.notes WHERE email IS NOT NULL')).toBe(1);
  });

  it('a linked table in another schema when the person is only anonymised', async () => {
    await sql(
      url,
      `CREATE SCHEMA crm;
       CREATE TABLE crm.notes (id serial PRIMARY KEY, user_id int REFERENCES public.users (id), email text);
       CREATE TABLE crm.logins (id serial PRIMARY KEY, email text REFERENCES public.users (email) ON UPDATE CASCADE);
       INSERT INTO crm.notes (user_id, email) VALUES (1, 'synthetic@example.test');
       INSERT INTO crm.logins (email) SELECT email FROM public.users WHERE id = 1`,
    );
    const r = await run({ mode: 'anonymize' });
    expect(found(r)).toEqual(
      expect.arrayContaining(['linked_outside crm.notes', 'linked_outside crm.logins']),
    );
    // A key to her is no find in a text: the database keeps it right by itself.
    expect(r.uncovered?.filter((u) => u.table === 'crm.logins' && u.rows !== undefined)).toEqual(
      [],
    );
    expect(await count(`crm.logins WHERE email LIKE 'anon_%'`)).toBe(1); // the database followed
  });

  it('triggers and rules on the tables that change, not on others', async () => {
    await sql(
      url,
      `CREATE FUNCTION quiet() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
       CREATE TRIGGER on_delete BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION quiet();
       CREATE TRIGGER on_insert BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION quiet();
       CREATE TRIGGER on_update AFTER UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION quiet();
       CREATE TRIGGER elsewhere BEFORE DELETE ON products FOR EACH ROW EXECUTE FUNCTION quiet();
       CREATE TRIGGER off BEFORE DELETE ON orders FOR EACH ROW EXECUTE FUNCTION quiet();
       ALTER TABLE orders DISABLE TRIGGER off;
       CREATE RULE copy AS ON DELETE TO addresses DO ALSO NOTIFY gone;`,
    );
    const named = (r: DeleteResult): string[] =>
      (r.sideEffects ?? [])
        .filter((f) => f.cause === 'trigger')
        .map((f) => `${f.table}.${f.trigger ?? ''}`)
        .sort();
    const expected = ['addresses.copy', 'invoices.on_update', 'users.on_delete'];
    expect(named(await run({ dryRun: true }))).toEqual(expected);
    expect(named(await run())).toEqual(expected);
  });

  it('row level security that hides rows from the role', async () => {
    await sql(
      url,
      `ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
       CREATE POLICY p ON support_tickets USING (false)`,
    );
    expect(found(await run({ dryRun: true }))).toEqual([]); // the owner sees everything
    const r = await withRights(ALL, () => run());
    expect(r.sideEffects).toContainEqual({
      table: 'support_tickets',
      cause: 'row_security',
      rows: null,
    });
  });

  it('tables and columns the role has no rights to', async () => {
    await sql(
      url,
      `CREATE TABLE newsletter (id serial PRIMARY KEY, email text);
       CREATE TABLE contacts (id serial PRIMARY KEY, email text)`,
    );
    const r = await withRights(
      (role) =>
        `${ALL(role)} REVOKE ALL ON newsletter, contacts FROM ${role}; GRANT SELECT (id) ON contacts TO ${role}`,
      () => run({ dryRun: true }),
    );
    expect(found(r)).toEqual(
      expect.arrayContaining(['no_rights newsletter', 'no_rights contacts']),
    );
  });

  it('a materialized view over the changed tables, also through a plain view', async () => {
    await sql(
      url,
      `CREATE VIEW people AS SELECT id, email FROM users;
       CREATE MATERIALIZED VIEW people_cache AS SELECT * FROM people`,
    );
    expect(found(await run())).toContain('materialized_view people_cache');
    expect(await count('people_cache WHERE id = 1')).toBe(1);
  });

  it('nothing is named for a plain schema', async () => {
    const r = await run();
    expect(r.sideEffects).toBeUndefined();
    expect(r.refusals).toBeUndefined();
  });
});

describe('the last check before COMMIT', () => {
  const AUDIT = `CREATE SCHEMA audit;
    CREATE TABLE audit.logged_actions (id serial PRIMARY KEY, row_data jsonb);
    CREATE FUNCTION audit.log() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN INSERT INTO audit.logged_actions (row_data) VALUES (to_jsonb(OLD)); RETURN OLD; END $$;`;
  const TRIGGER = {
    immediate: `${AUDIT} CREATE TRIGGER a AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION audit.log()`,
    deferred: `${AUDIT} CREATE CONSTRAINT TRIGGER a AFTER DELETE ON users
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION audit.log()`,
  };

  it.each(['immediate', 'deferred'] as const)(
    'a trigger (%s) that writes elsewhere: everything is rolled back',
    async (kind) => {
      await sql(url, TRIGGER[kind]);
      const e = await refusal();
      expect(e).toMatchObject({
        reason: 'unplanned_change',
        findings: [{ table: 'audit.logged_actions', cause: 'unplanned_change', rows: 1 }],
      });
      expect(e?.message).toContain('audit.logged_actions');
      expect(await person()).toBe(1);
      expect(await count('audit.logged_actions')).toBe(0);
      expect(await count('orders WHERE user_id = 1')).toBe(2);
    },
  );

  it('a person can accept that table by its exact name; it stays listed', async () => {
    await sql(url, TRIGGER.immediate);
    for (const other of ['audit.*', '*', 'logged_actions', 'audit.logged_action'])
      expect((await refusal({ yaml: accept(other) }))?.reason).toBe('unplanned_change');
    const r = await run({ yaml: accept('audit.logged_actions') });
    expect(r.sideEffects).toContainEqual({
      table: 'audit.logged_actions',
      cause: 'trigger_table',
      rows: 1,
    });
    expect(await person()).toBe(0);
  });

  it('an expired or future acceptance does not count', async () => {
    await sql(url, TRIGGER.immediate);
    for (const dates of [
      "approvedOn: '2099-01-01'",
      "approvedOn: '2020-01-01', reviewBy: '2020-02-01'",
    ])
      expect((await refusal({ yaml: accept('audit.logged_actions', dates) }))?.reason).toBe(
        'unplanned_change',
      );
  });

  it('an acceptance never covers a deletion in that table', async () => {
    await sql(url, TRIGGER.immediate);
    await sql(
      url,
      `INSERT INTO audit.logged_actions (row_data) VALUES (NULL);
       CREATE OR REPLACE FUNCTION audit.log() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN DELETE FROM audit.logged_actions; RETURN OLD; END $$`,
    );
    const e = await refusal({ yaml: accept('audit.logged_actions') });
    expect(e?.reason).toBe('unplanned_change');
    expect(await count('audit.logged_actions')).toBe(1);
  });

  it('a copy into a table of the same plan is noticed, because a plan never inserts', async () => {
    await sql(
      url,
      `CREATE FUNCTION keep() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN INSERT INTO support_tickets (requester_id, body) VALUES (2, OLD.email); RETURN OLD; END $$;
       CREATE TRIGGER k AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION keep()`,
    );
    expect((await refusal())?.findings).toEqual([
      { table: 'support_tickets', cause: 'unplanned_change', rows: 1 },
    ]);
    expect(await person()).toBe(1);
  });

  it('changes of an earlier transaction in the same session are not blamed on this one', async () => {
    await sql(url, `${AUDIT} INSERT INTO audit.logged_actions (row_data) VALUES ('{}')`);
    await expect(run()).resolves.toMatchObject({ subjectFound: true });
  });

  it('refuses when the server does not count changes', async () => {
    // For the session of PGlite; on a server for the connections that the engine opens from now on.
    const of =
      harness.backend === 'pglite' ? '' : `ALTER DATABASE "${new URL(url).pathname.slice(1)}" `;
    await sql(url, `${of}SET track_counts = off`);
    const e = await refusal();
    await sql(url, `${of}RESET track_counts`);
    expect(e?.reason).toBe('changes_not_counted');
    expect(e?.message).toContain('track_counts');
    expect(await person()).toBe(1);
  });

  it('partitions count as the table they belong to', async () => {
    await sql(
      url,
      `CREATE TABLE visits (user_id int NOT NULL REFERENCES users (id), at date NOT NULL, email text) PARTITION BY RANGE (at);
       CREATE SCHEMA parts;
       CREATE TABLE parts.visits_2026 PARTITION OF visits FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
       INSERT INTO visits VALUES (1, '2026-05-05', 'synthetic@example.test')`,
    );
    const r = await run();
    expect(r.steps).toContainEqual(
      expect.objectContaining({ table: 'visits', action: 'delete', rows: 1 }),
    );
    expect(await count('visits')).toBe(0);
  });
});
