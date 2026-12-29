// Ways in which a request once looked finished although it was not, each against the real engine.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '@stonekeep/core/engine';
import {
  CONNECTOR_YAML,
  ACCOUNTS_HANDLED,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  assessRequest,
  createSaasConnectors,
  databaseCoverage,
  runDeletion,
  type AssessableReport,
  type DeletionReport,
  type RetentionApproval,
} from '../src/index.js';

const ctx = loadEngineContext(CONNECTOR_YAML);
const today = new Date('2026-12-15T10:00:00Z');
const approval = (resource: string, over: Partial<RetentionApproval> = {}): RetentionApproval => ({
  connector: 'postgres',
  resource,
  reference: 'ROPA: faktury',
  approvedBy: 'właściciel sklepu',
  approvedOn: '2026-01-10',
  ...over,
});
let harness: PgHarness;
let url: string;

const yaml = (tables: string): string => `
version: 1
connector: postgres
subject: { table: users, key: id }
tables:
${tables}
${ACCOUNTS_HANDLED}`;
const RETAIN = `
  support_tickets: { owner: requester_id, foreignKeys: [{ column: requester_id, references: users.id }] }
  invoices: { retain: { reason: Tax law, anonymize: [billing_email, billing_name] } }`;

const anonymize = () =>
  new PostgresConnector({
    config: parseConnectorConfig(yaml(RETAIN)).config,
    url,
    pii: ctx.pii,
  }).delete('1', 'anonymize', { dryRun: false });

async function run(
  subject: string,
  over: { tables?: string; approvals?: RetentionApproval[]; dryRun?: boolean } = {},
): Promise<DeletionReport> {
  return runDeletion({
    database: new PostgresConnector({
      config: parseConnectorConfig(yaml(over.tables ?? RETAIN)).config,
      url,
      pii: ctx.pii,
    }),
    saas: [],
    subject,
    mode: 'delete',
    dryRun: over.dryRun ?? false,
    retentionApprovals: over.approvals ?? [],
    now: () => today,
  });
}
const stateOf = (r: DeletionReport, resource: string) =>
  r.request.resources.find((x) => x.resource === resource);

beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
});

describe('a request is not closed by accident', () => {
  it('closes only when the retained table and its lines have an approved basis', async () => {
    const r = await run('1', { approvals: [approval('invoices')] });
    expect(stateOf(r, 'invoices')).toMatchObject({ state: 'retained', approval: {} });
    expect(stateOf(r, 'invoice_lines')).toMatchObject({
      state: 'retained',
      reason: 'kept_with_parent',
      parent: 'invoices',
      count: null,
      approval: { resource: 'invoices' },
    });
    expect(r.request).toMatchObject({ decision: 'closable', canConfirm: true });
  });

  it('running again does not get around a missing approval', async () => {
    const first = await run('1');
    expect(first.request.decision).toBe('open');
    const second = await run('1');
    // The key names nobody now, so the run stops. Until 0.9.0 this was called "completed".
    expect(second).toMatchObject({ status: 'failed', stopped: { reason: 'subject_not_found' } });
    expect(second.request.decision).toBe('open');
    const states = second.request.resources.map((x) => [x.resource, x.reason, x.count]);
    expect(states).toContainEqual(['*', 'subject_not_found', null]);
    expect(states).toContainEqual(['invoices', 'kept_by_rule', null]);

    // Confirming that the key was right does not settle the invoices nobody approved.
    const confirmation = {
      report: second.id,
      connector: 'postgres',
      resource: '*',
      confirmedBy: 'administrator',
      confirmedOn: '2026-12-15',
      evidence: 'raport z pierwszego przebiegu',
    };
    const decide = (approvals: RetentionApproval[]) =>
      assessRequest(second, { today: '2026-12-15', approvals, confirmations: [confirmation] });
    expect(decide([]).decision).toBe('open');
    expect(decide([approval('invoices')]).decision).toBe('closable');
  });

  it('a second anonymisation, where the person still exists, also needs the approval', async () => {
    const database = new PostgresConnector({
      config: parseConnectorConfig(yaml(RETAIN)).config,
      url,
      pii: ctx.pii,
    });
    await database.delete('1', 'anonymize', { dryRun: false });
    const again = await database.delete('1', 'anonymize', { dryRun: false });
    expect(again.subjectFound).toBe(true);
    expect(databaseCoverage(again).find((c) => c.resource === 'invoices')).toMatchObject({
      state: 'retained',
      count: 0,
    });
  });

  it('an unknown subject key is not proof of absence', async () => {
    const r = await run('999999', { approvals: [approval('invoices')] });
    expect(r.request).toMatchObject({
      decision: 'open',
      nextActions: [{ code: 'check_subject_key', connector: 'postgres' }],
    });
    expect(stateOf(r, 'orders')).toBeUndefined(); // nothing is claimed about tables
  });

  it('names the tables the plan does not touch', async () => {
    await sql(url, 'CREATE TABLE newsletter (id serial PRIMARY KEY, imie_nazwisko text)');
    await sql(url, "INSERT INTO newsletter (imie_nazwisko) VALUES ('Synthetic Person')");
    const tables = `
  support_tickets: { exclude: true, foreignKeys: [{ column: requester_id, references: users.id }] }
  invoices: { retain: { reason: Tax law } }`;
    const r = await run('1', { tables, approvals: [approval('invoices')] });
    expect(stateOf(r, 'support_tickets')).toMatchObject({
      state: 'unknown',
      reason: 'not_covered',
    });
    expect(stateOf(r, 'newsletter')).toMatchObject({ state: 'unknown', reason: 'not_covered' });
    expect(stateOf(r, 'products')).toBeUndefined(); // no personal data, no link
    expect(r.request.decision).toBe('open');

    const decided = assessRequest(r, {
      today: '2026-12-15',
      approvals: ['invoices', 'support_tickets', 'newsletter'].map((t) => approval(t)),
    });
    expect(decided.decision).toBe('closable');
  });

  it('reads back: rows a trigger kept are not reported as gone', async () => {
    await sql(
      url,
      `CREATE FUNCTION keep() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`,
    );
    await sql(
      url,
      `CREATE TRIGGER soft BEFORE DELETE ON support_tickets FOR EACH ROW EXECUTE FUNCTION keep()`,
    );
    const all = async (): Promise<unknown[]> =>
      await sql(url, 'SELECT id, requester_id FROM support_tickets ORDER BY id');
    const before = await all();
    const r = await run('1', { approvals: [approval('invoices')] });
    // Half a deletion is none: everything is rolled back, and the table is named.
    expect(r.stopped).toMatchObject({ reason: 'rows_stayed', tables: ['support_tickets'] });
    expect(r.stopped?.messagePl).toContain('wyzwalacz soft (tabela support_tickets)');
    expect(await all()).toEqual(before);
    expect(await sql(url, 'SELECT 1 FROM users WHERE id = 1')).toHaveLength(1);
    expect(r.request.decision).toBe('open');
  });

  it('anonymisation names linked tables in which it knows no personal field', async () => {
    await sql(
      url,
      'CREATE TABLE notatki (id serial PRIMARY KEY, user_id int REFERENCES users, tresc text)',
    );
    await sql(url, "INSERT INTO notatki (user_id, tresc) VALUES (1, 'synthetic')");
    await sql(
      url,
      `CREATE TABLE kafelki (id serial PRIMARY KEY, user_id int REFERENCES users, kolor text);
       INSERT INTO kafelki (user_id, kolor) VALUES (1, 'synthetic')`,
    );
    const database = new PostgresConnector({
      config: parseConnectorConfig(yaml(RETAIN)).config,
      url,
      pii: ctx.pii,
    });
    const result = await database.delete('1', 'anonymize', { dryRun: false });
    const coverage = databaseCoverage(result);
    expect(coverage.find((c) => c.resource === 'kafelki')).toMatchObject({ reason: 'not_covered' });
    expect(result.staying).toContainEqual({
      table: 'kafelki',
      column: 'kolor',
      cause: 'not_recognised',
    });
    // Free text is only a question for the scanner. It is cleared, not left with a note.
    expect(coverage.find((c) => c.resource === 'notatki')).toMatchObject({ state: 'executed' });
    expect(await sql(url, 'SELECT tresc FROM notatki')).toEqual([{ tresc: null }]);
    // login_events.user_email follows users.email through ON UPDATE CASCADE: nothing to do by hand.
    expect(coverage.some((c) => c.resource === 'login_events.user_email')).toBe(false);
    expect(
      await sql(url, "SELECT 1 FROM login_events WHERE user_email LIKE '%wonderland%'"),
    ).toEqual([]);
  });

  it('a key into a dictionary table is not "updated by its parent"', async () => {
    await sql(url, 'CREATE TABLE slownik (kod text PRIMARY KEY)');
    await sql(
      url,
      'INSERT INTO slownik SELECT DISTINCT city FROM addresses WHERE city IS NOT NULL',
    );
    await sql(
      url,
      'ALTER TABLE addresses ADD FOREIGN KEY (city) REFERENCES slownik (kod) ON UPDATE CASCADE',
    );
    const result = await anonymize();
    const cities = await sql(url, 'SELECT city FROM addresses WHERE user_id = 1');
    expect(cities.some((r) => r.city !== null)).toBe(true); // the city is still there
    expect(databaseCoverage(result)).toContainEqual(
      expect.objectContaining({ resource: 'addresses.city', state: 'manual_required' }),
    );
  });

  it('reads back anonymised values: a trigger that restores them undoes the whole run', async () => {
    await sql(
      url,
      'CREATE FUNCTION undo() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$',
    );
    await sql(
      url,
      'CREATE TRIGGER undo BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION undo()',
    );
    const all = (): Promise<unknown[]> =>
      sql(
        url,
        'SELECT u::text FROM users u UNION ALL SELECT t::text FROM support_tickets t ORDER BY 1',
      );
    const before = await all();
    await expect(anonymize()).rejects.toMatchObject({
      reason: 'rows_stayed',
      findings: [{ table: 'users', rows: 1, trigger: 'undo' }],
    });
    expect(await all()).toEqual(before);
  });

  it('anonymisation asks nothing about linked tables that can hold no text', async () => {
    const coverage = databaseCoverage(await anonymize());
    expect(coverage.map((c) => c.resource)).not.toContain('orders');
    expect(coverage.filter((c) => c.reason === 'still_present')).toEqual([]);
  });

  it('anonymises and reads back a required money column', async () => {
    await sql(url, "ALTER TABLE users ADD COLUMN salary money NOT NULL DEFAULT '12.50'");
    const result = await anonymize();
    expect(result.subjectFound).toBe(true);
    const still = databaseCoverage(result).filter((c) => c.reason === 'still_present');
    expect(still).toEqual([]);
  });

  it('names linked tables with text in an array or in the primary key', async () => {
    await sql(
      url,
      'CREATE TABLE tagi (id serial PRIMARY KEY, user_id int REFERENCES users, uwagi text[])',
    );
    await sql(
      url,
      'CREATE TABLE karty (oznaczenie text PRIMARY KEY, user_id int REFERENCES users)',
    );
    const coverage = databaseCoverage(await anonymize());
    for (const resource of ['tagi', 'karty'])
      expect(coverage, resource).toContainEqual(
        expect.objectContaining({ resource, reason: 'not_covered' }),
      );
  });

  it('uses the calendar day in Warsaw for approvals', async () => {
    const at = (iso: string, approvals: RetentionApproval[]) =>
      runDeletion({
        database: {
          lookupSubject: () => Promise.resolve(null),
          delete: () =>
            Promise.resolve({
              operation: 'delete',
              mode: 'delete',
              dryRun: false,
              steps: [{ table: 'invoices', action: 'retain', rows: 1, columns: [] }],
              totalRows: 1,
              skipped: [],
              subjectFound: true,
              uncovered: [],
            }),
        },
        saas: [],
        subject: 'x',
        mode: 'delete',
        dryRun: false,
        retentionApprovals: approvals,
        now: () => new Date(iso),
      });
    const half = '2026-12-15T23:30:00Z'; // 00:30 on 16 December in Warsaw
    const ends = await at(half, [approval('invoices', { reviewBy: '2026-12-15' })]);
    expect(ends.request.decision).toBe('open');
    const starts = await at(half, [approval('invoices', { approvedOn: '2026-12-16' })]);
    expect(starts.request.decision).toBe('closable');
  });

  it('a dry run lists the same gaps and changes nothing', async () => {
    const r = await run('1', { dryRun: true });
    expect(r.request.decision).toBe('simulation');
    expect(stateOf(r, 'invoice_lines')).toMatchObject({ reason: 'kept_with_parent' });
    expect(await sql(url, 'SELECT 1 FROM users WHERE id = 1')).toHaveLength(1);
  });
});

describe('reports that cannot be trusted stay open', () => {
  const report = (coverage: unknown, extra: object = { dryRun: false }): AssessableReport =>
    ({
      id: 'run-1',
      startedAt: '2026-11-30T10:00:00.000Z',
      ...extra,
      connectors: [{ connector: 'x', type: 'x', status: 'succeeded', coverage }],
    }) as unknown as AssessableReport;
  const done = {
    resource: 'user',
    state: 'executed',
    reason: 'acknowledged_by_system',
    count: 1,
  };

  it('control: a well-formed report closes', () => {
    expect(assessRequest(report([done])).decision).toBe('closable');
  });

  it.each([
    ['an unknown state', [{ ...done, state: 'pending' }]],
    ['a missing state', [{ resource: 'user', reason: 'dry_run', count: 1 }]],
    ['a null entry', [null]],
    ['a string instead of a list', 'executed'],
    ['done but not measured', [{ ...done, reason: 'not_measured', count: null }]],
    ['done without a number', [{ ...done, count: null }]],
    [
      'absent after an inconclusive search',
      [{ ...done, state: 'no_match', reason: 'search_not_conclusive', count: 0 }],
    ],
    [
      'absent with a number',
      [{ ...done, state: 'no_match', reason: 'not_found_by_exact_id', count: 3 }],
    ],
    ['a negative number', [{ ...done, count: -1 }]],
  ])('%s', (_, coverage) => {
    const r = assessRequest(report(coverage));
    expect(r.decision).toBe('open');
    expect(r.resources[0]).toMatchObject({
      state: 'unknown',
      reason: 'invalid_report',
      count: null,
    });
  });

  it.each([[{}], [{ dryRun: null }], [{ dryRun: 'false' }]])(
    'without a clear "not a dry run": %j',
    (extra) => {
      expect(assessRequest(report([done], extra)).canConfirm).toBe(false);
    },
  );

  it.each([['aborted'], [undefined], [null]])('a connector with status %j', (status) => {
    const r = report([done]);
    (r.connectors as unknown as { status: unknown }[])[0] = { ...r.connectors[0], status };
    expect(assessRequest(r).canConfirm).toBe(false);
  });

  it('a 0.9.0 database report stays open: it does not say which tables it left alone', () => {
    const old = {
      dryRun: false,
      connectors: [
        {
          connector: 'postgres',
          type: 'postgres',
          status: 'succeeded',
          database: {
            operation: 'delete',
            mode: 'delete',
            dryRun: false,
            totalRows: 4,
            steps: [{ table: 'users', action: 'delete', rows: 1, columns: [] }],
            skipped: [],
          },
        },
      ],
    } as const;
    expect(assessRequest(old as unknown as AssessableReport)).toMatchObject({
      decision: 'open',
      resources: [{ reason: 'no_report' }, { resource: 'users', state: 'executed' }],
    });
  });

  it('a connector entry that is not an object', () => {
    const r = { dryRun: false, connectors: [null, 'x'] } as unknown as AssessableReport;
    expect(assessRequest(r)).toMatchObject({ decision: 'open', resources: [{}, {}] });
  });

  it('a database result with missing or null row counts', () => {
    for (const rows of [null, undefined, '3']) {
      const r = assessRequest({
        dryRun: false,
        connectors: [
          {
            connector: 'postgres',
            type: 'postgres',
            status: 'succeeded',
            database: {
              dryRun: false,
              steps: [{ table: 'users', action: 'delete', rows }],
              skipped: [],
            },
          },
        ],
      } as unknown as AssessableReport);
      expect(r).toMatchObject({
        decision: 'open',
        resources: [{ reason: 'invalid_report', count: null }],
      });
    }
  });

  it.each([
    ['approvedOn', ''],
    ['approvedOn', ' 2026-01-01'],
    ['approvedOn', '01.01.2026'],
    ['approvedOn', '2026-02-30'],
    ['reviewBy', '31.12.2099'],
    ['approvedBy', ' '],
    ['reference', ''],
  ])('an approval with %s = %j does not count', (key, value) => {
    const kept = report([{ ...done, state: 'retained', reason: 'kept_by_rule' }]);
    const good = approval('user', { connector: 'x' });
    expect(assessRequest(kept, { approvals: [good] }).decision).toBe('closable');
    expect(assessRequest(kept, { approvals: [{ ...good, [key]: value }] }).decision).toBe('open');
  });

  it('a confirmation without evidence or a role does not count', () => {
    const manual = report([
      { resource: 'user', state: 'manual_required', reason: 'no_erase_api', count: null },
    ]);
    const good = {
      report: 'run-1',
      connector: 'x',
      resource: 'user',
      confirmedBy: 'IOD',
      confirmedOn: '2026-12-01',
      evidence: 'sprawa 1',
    };
    const today = '2026-12-15';
    expect(assessRequest(manual, { today, confirmations: [good] }).decision).toBe('closable');
    for (const bad of [{ evidence: ' ' }, { confirmedBy: '' }, { confirmedOn: '1.12.2026' }])
      expect(assessRequest(manual, { today, confirmations: [{ ...good, ...bad }] }).decision).toBe(
        'open',
      );
  });

  it('a SaaS connector cannot take a name the report uses itself', async () => {
    for (const name of ['postgres', 'consent-ledger'])
      await expect(
        createSaasConnectors([{ type: 'przelewy24', name, posId: '12345', apiKey: 'env:K' }], {
          K: 'k',
        }),
      ).rejects.toThrow(/reserved/);
  });
});
