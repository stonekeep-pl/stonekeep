import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { DeleteMode, DeleteResult } from '@stonekeep/core/engine';
import {
  assessRequest,
  createSaasConnectors,
  runDeletion,
  type AssessableConnector,
  type AssessableReport,
  type CoverageReason,
  type CoverageState,
  type DatabaseConnector,
  type DeletionOptions,
  type ResourceCoverage,
  type RetentionApproval,
  type SaasConnector,
  type SaasOutcome,
} from '../src/index.js';
import { testHttp } from './fakes.js';

// All data here is synthetic. Fakes and msw handlers prove how THIS code reacts to the answers we
// script; they say nothing about how the real providers behave.

const NOW = new Date('2026-06-15T10:00:00Z');
const TODAY = '2026-06-15';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

// ------------------------------------------------------------------ in-memory fakes

function dbResult(
  rows: number,
  opts: { dryRun: boolean; retainRows?: number; mode?: DeleteMode },
): DeleteResult {
  return {
    operation: 'delete',
    mode: opts.mode ?? 'delete',
    dryRun: opts.dryRun,
    steps: [
      { table: 'users', action: 'delete', rows, columns: [] },
      ...(opts.retainRows !== undefined
        ? [
            {
              table: 'invoices',
              action: 'retain' as const,
              rows: opts.retainRows,
              columns: [],
              reason: 'tax',
            },
          ]
        : []),
    ],
    totalRows: rows,
    skipped: [],
    subjectFound: true,
    uncovered: [],
  };
}

class FakeDb implements DatabaseConnector {
  deleteCalls = 0;
  constructor(
    private readonly rows = 1,
    private readonly lookup: Record<string, string | null> | null = { email: 'a@example.com' },
    private readonly retainRows?: number,
  ) {}
  lookupSubject(): Promise<Record<string, string | null> | null> {
    return Promise.resolve(this.lookup);
  }
  delete(_s: string, mode: DeleteMode, o: { dryRun: boolean }): Promise<DeleteResult> {
    this.deleteCalls++;
    return Promise.resolve(
      dbResult(this.rows, {
        dryRun: o.dryRun,
        mode,
        ...(this.retainRows !== undefined ? { retainRows: this.retainRows } : {}),
      }),
    );
  }
}

class FakeSaas implements SaasConnector {
  readonly identityColumns: Readonly<Record<string, string>> = {};
  eraseCalls = 0;
  constructor(
    readonly name: string,
    private readonly outcome: SaasOutcome | Error,
    private readonly credentialError?: Error,
  ) {}
  readonly type = 'fake';
  account(): Promise<{ id: string }> {
    return Promise.resolve({ id: `acct-${this.name}` });
  }
  verifyCredentials(): Promise<void> {
    return this.credentialError ? Promise.reject(this.credentialError) : Promise.resolve();
  }
  erase(): Promise<SaasOutcome> {
    this.eraseCalls++;
    return this.outcome instanceof Error
      ? Promise.reject(this.outcome)
      : Promise.resolve(this.outcome);
  }
}

const cov = (
  resource: string,
  state: CoverageState,
  count: number | null = null,
  reason: ResourceCoverage['reason'] = 'acknowledged_by_system',
): ResourceCoverage => ({ resource, state, reason, count });

const outcome = (
  status: SaasOutcome['status'],
  coverage?: ResourceCoverage[],
  note?: string,
): SaasOutcome => ({
  status,
  steps: [],
  retained: [],
  ...(note !== undefined ? { note } : {}),
  ...(coverage ? { coverage } : {}),
});

async function run(over: Partial<DeletionOptions> & Pick<DeletionOptions, 'saas'>) {
  // Whose account it is has its own tests; here a person has accepted each of them.
  const accepted = await Promise.all(
    over.saas.map(async (c) => [c.name, (await c.account?.())?.id ?? ''] as const),
  );
  return runDeletion({
    database: new FakeDb(),
    subject: '1',
    mode: 'delete',
    dryRun: false,
    now: () => NOW,
    acceptedAccounts: Object.fromEntries(accepted),
    ...over,
  });
}

// ------------------------------------------------------------------ real plugins over msw

const P24_ENTRY = {
  type: 'przelewy24',
  posId: '123456',
  apiKey: 'env:P24_KEY',
  identity: { email: { column: 'email' } },
  apiBase: 'https://p24.test',
};
const PAYU_ENTRY = {
  type: 'payu',
  clientId: 'env:PAYU_ID',
  clientSecret: 'env:PAYU_SECRET',
  identity: { email: { column: 'email' }, extCustomerId: { column: 'ext_id' } },
  apiBase: 'https://payu.test',
};
const ENV = { P24_KEY: 'k-test', PAYU_ID: '300746', PAYU_SECRET: 's-test' };

function plugin(entry: unknown): Promise<SaasConnector[]> {
  return createSaasConnectors([entry], ENV, { http: testHttp() });
}

function p24Handlers() {
  return [http.get('https://p24.test/api/v1/testAccess', () => HttpResponse.json({ data: true }))];
}
function payuHandlers(methods: Record<string, unknown>) {
  return [
    http.post('https://payu.test/pl/standard/user/oauth/authorize', () =>
      HttpResponse.json({ access_token: 'tok-test' }),
    ),
    http.get('https://payu.test/api/v2_1/paymethods', () => HttpResponse.json(methods)),
    http.delete(
      'https://payu.test/api/v2_1/tokens/:t',
      () => new HttpResponse(null, { status: 204 }),
    ),
  ];
}

// ------------------------------------------------------------------ v1 semantics

describe('technical status stays as in v1', () => {
  it('succeeded + skipped connectors still give status completed', async () => {
    const report = await run({
      saas: [new FakeSaas('a', outcome('skipped', undefined, 'not done'))],
    });
    expect(report.status).toBe('completed');
    expect(report.connectors.map((c) => c.status)).toEqual(['succeeded', 'skipped']);
    expect(report.request.decision).toBe('open');
  });

  it('a record that is still there is a failure, however politely the provider answered', async () => {
    const left = {
      resource: 'contact',
      state: 'unknown',
      reason: 'not_measured',
      count: 1,
      cause: 'still_there',
    } as const;
    const report = await run({ saas: [new FakeSaas('a', outcome('succeeded', [left]))] });
    expect(report.status).toBe('partial');
    expect(report.request.decision).toBe('open');
  });

  it('a failing connector still gives partial; credential abort gives failed', async () => {
    const partial = await run({ saas: [new FakeSaas('a', new Error('boom'))] });
    expect(partial.status).toBe('partial');
    const aborted = await run({
      saas: [new FakeSaas('a', outcome('succeeded'), new Error('bad key'))],
    });
    expect(aborted.status).toBe('failed');
    expect(aborted.abortedAt).toBe('credentials');
  });
});

// ------------------------------------------------------------------ real plugins (1-3)

describe('request assessment with the real plugins', () => {
  it('1: database OK + Przelewy24 -> open, manual step, count null (not 0)', async () => {
    server.use(...p24Handlers());
    const report = await run({ saas: await plugin(P24_ENTRY) });
    expect(report.request.decision).toBe('open');
    expect(report.request.canConfirm).toBe(false);
    const p24 = report.request.resources.filter((r) => r.connector === 'przelewy24');
    expect(p24.length).toBeGreaterThan(0);
    expect(p24.some((r) => r.state === 'manual_required')).toBe(true);
    for (const r of p24) expect(r.count).toBeNull();
    expect(
      report.request.nextActions.some(
        (a) => a.code === 'do_manual_step' && a.connector === 'przelewy24',
      ),
    ).toBe(true);
  });

  it('2: PayU without extCustomerId -> missing identifier, open', async () => {
    server.use(...payuHandlers({ cardTokens: [] }));
    const report = await run({
      database: new FakeDb(1, { email: 'a@example.com', ext_id: null }),
      saas: await plugin(PAYU_ENTRY),
    });
    expect(report.request.decision).toBe('open');
    expect(report.request.canConfirm).toBe(false);
    const payu = report.request.resources.filter((r) => r.connector === 'payu');
    expect(payu.some((r) => r.state === 'missing_identifier')).toBe(true);
    expect(
      report.request.nextActions.some(
        (a) => a.code === 'provide_identifier' && a.connector === 'payu',
      ),
    ).toBe(true);
  });

  it('3: PayU with BLIK tokens -> not closable, and the BLIK resource is named', async () => {
    server.use(...payuHandlers({ cardTokens: [{ value: 'c1' }], blikTokens: [{}, {}] }));
    const report = await run({
      database: new FakeDb(1, { email: 'a@example.com', ext_id: 'ext-1' }),
      saas: await plugin(PAYU_ENTRY),
    });
    expect(report.request.decision).toBe('open');
    expect(report.request.canConfirm).toBe(false);
    const blik = report.request.resources.find(
      (r) => r.connector === 'payu' && r.resource === 'blik_token',
    );
    expect(blik).toBeDefined();
    expect(['retained', 'manual_required']).toContain(blik?.state);
    expect(
      report.request.nextActions.some((a) => a.connector === 'payu' && a.resource === 'blik_token'),
    ).toBe(true);
  });
});

// ------------------------------------------------------------------ fakes (4-10)

describe('request assessment with in-memory connectors', () => {
  it('4: only skipped connectors without coverage -> open, unknown', async () => {
    const report = await run({
      saas: [new FakeSaas('s1', outcome('skipped', undefined, 'skipped'))],
    });
    const r = report.request.resources.find((x) => x.connector === 's1');
    expect(r?.state).toBe('unknown');
    expect(report.request.decision).toBe('open');
    expect(report.request.canConfirm).toBe(false);
  });

  it('5: proven absence (exact id, nothing found) -> closable', async () => {
    const report = await run({
      saas: [
        new FakeSaas(
          's1',
          outcome('succeeded', [cov('customer', 'no_match', 0, 'not_found_by_exact_id')]),
        ),
      ],
    });
    expect(report.request.decision).toBe('closable');
    expect(report.request.canConfirm).toBe(true);
  });

  it('7: retention needs a matching, valid approval', async () => {
    const saas = () => [
      new FakeSaas('s1', outcome('succeeded', [cov('invoice', 'retained', 3, 'kept_by_rule')])),
    ];
    const ok: RetentionApproval = {
      connector: 's1',
      resource: 'invoice',
      reference: 'ROPA: faktury',
      approvedBy: 'właściciel sklepu',
      approvedOn: '2026-01-10',
      reviewBy: '2027-01-10',
    };
    const decide = async (approvals?: RetentionApproval[]) =>
      (await run({ saas: saas(), ...(approvals ? { retentionApprovals: approvals } : {}) }))
        .request;

    expect((await decide()).decision).toBe('open');
    expect((await decide([])).decision).toBe('open');
    const good = await decide([ok]);
    expect(good.decision).toBe('closable');
    expect(good.canConfirm).toBe(true);

    for (const bad of [
      { ...ok, resource: 'receipt' },
      { ...ok, connector: 's2' },
      { ...ok, approvedOn: '2026-06-16' },
      { ...ok, approvedOn: '2099-01-01', reviewBy: undefined },
      { ...ok, reviewBy: '2026-06-14' },
    ] satisfies RetentionApproval[]) {
      const r = await decide([bad]);
      expect(r.decision).toBe('open');
      expect(r.canConfirm).toBe(false);
      expect(r.nextActions.some((a) => a.code === 'approve_retention')).toBe(true);
    }
  });

  it('7b: approval valid on the review date itself and without review date', async () => {
    const base: RetentionApproval = {
      connector: 's1',
      resource: 'invoice',
      reference: 'p-1',
      approvedBy: 'właściciel sklepu',
      approvedOn: TODAY,
    };
    for (const a of [base, { ...base, reviewBy: TODAY }]) {
      const r = await run({
        saas: [
          new FakeSaas('s1', outcome('succeeded', [cov('invoice', 'retained', 1, 'kept_by_rule')])),
        ],
        retentionApprovals: [a],
      });
      expect(r.request.decision).toBe('closable');
    }
  });

  it('7c: database retention (invoices) also needs an approval', async () => {
    const db = () => new FakeDb(1, { email: 'a@example.com' }, 2);
    const saas = [new FakeSaas('s1', outcome('succeeded', [cov('customer', 'executed', 1)]))];
    expect((await run({ database: db(), saas })).request.decision).toBe('open');
    const closed = await run({
      database: db(),
      saas,
      retentionApprovals: [
        {
          connector: 'postgres',
          resource: 'invoices',
          reference: 'ROPA',
          approvedBy: 'właściciel sklepu',
          approvedOn: '2026-01-01',
        },
      ],
    });
    expect(closed.request.decision).toBe('closable');
  });

  it('8: connector failure -> open + error action; credential abort -> nothing done, open', async () => {
    const failed = await run({ saas: [new FakeSaas('s1', new Error('boom'))] });
    expect(failed.request.decision).toBe('open');
    expect(failed.request.resources.some((r) => r.connector === 's1' && r.state === 'error')).toBe(
      true,
    );
    expect(failed.request.nextActions.some((a) => a.code === 'fix_error_and_retry')).toBe(true);

    const db = new FakeDb();
    const s = new FakeSaas('s1', outcome('succeeded', [cov('c', 'executed', 1)]), new Error('bad'));
    const aborted = await run({ database: db, saas: [s] });
    expect(db.deleteCalls).toBe(0);
    expect(s.eraseCalls).toBe(0);
    expect(aborted.abortedAt).toBe('credentials');
    expect(aborted.request.decision).toBe('open');
    expect(aborted.request.canConfirm).toBe(false);
    expect(aborted.request.resources.every((r) => r.state !== 'executed')).toBe(true);
  });

  it('9: full success -> closable, canConfirm true', async () => {
    const report = await run({
      saas: [
        new FakeSaas('s1', outcome('succeeded', [cov('customer', 'executed', 1)])),
        new FakeSaas(
          's2',
          outcome('succeeded', [cov('user', 'no_match', 0, 'not_found_by_exact_id')]),
        ),
      ],
    });
    expect(report.status).toBe('completed');
    expect(report.request.decision).toBe('closable');
    expect(report.request.canConfirm).toBe(true);
    expect(report.request.nextActions).toEqual([]);
  });

  it('10: dry run is a simulation, even when a connector wrongly claims executed', async () => {
    const report = await run({
      dryRun: true,
      saas: [new FakeSaas('s1', outcome('succeeded', [cov('customer', 'executed', 1)]))],
    });
    expect(report.request.decision).toBe('simulation');
    expect(report.request.canConfirm).toBe(false);
    const r = report.request.resources.find((x) => x.connector === 's1');
    expect(r?.state).not.toBe('executed');
    expect(report.request.resources.some((x) => x.state === 'executed')).toBe(false);
  });

  it('10b: dry run is the default and never confirms', async () => {
    const report = await runDeletion({
      database: new FakeDb(),
      saas: [
        new FakeSaas(
          's1',
          outcome('succeeded', [cov('c', 'no_match', 0, 'not_found_by_exact_id')]),
        ),
      ],
      subject: '1',
      mode: 'delete',
    });
    expect(report.dryRun).toBe(true);
    expect(report.request.canConfirm).toBe(false);
  });
});

// ------------------------------------------------------------------ old reports (6)

describe('6: reports written by 0.9.0', () => {
  // Literal JSON as 0.9.0 saved it: no `coverage`, no `request`.
  const OLD = `{
    "dryRun": false,
    "connectors": [
      { "connector": "postgres", "type": "postgres", "status": "succeeded",
        "database": { "operation": "delete", "mode": "delete", "dryRun": false,
          "steps": [{ "table": "users", "action": "delete", "rows": 1, "columns": [] }],
          "totalRows": 1, "skipped": [] } },
      { "connector": "przelewy24", "type": "przelewy24", "status": "skipped",
        "steps": [], "retained": [{ "resource": "transaction", "count": 0, "reason": "no erase API" }],
        "note": "already erased" },
      { "connector": "stripe", "type": "stripe", "status": "succeeded",
        "steps": [{ "action": "delete", "resource": "customer", "count": 1 }],
        "retained": [], "note": "already erased" }
    ]
  }`;

  it('SaaS parts are unknown, never derived from the note, and nothing throws', () => {
    const report = JSON.parse(OLD) as AssessableReport;
    let a!: ReturnType<typeof assessRequest>;
    expect(() => {
      a = assessRequest(report, { today: TODAY });
    }).not.toThrow();
    for (const name of ['przelewy24', 'stripe']) {
      const rs = a.resources.filter((r) => r.connector === name);
      expect(rs.length).toBeGreaterThan(0);
      expect(rs.every((r) => r.state === 'unknown')).toBe(true);
      expect(rs.every((r) => r.count === null)).toBe(true);
    }
    expect(a.decision).toBe('open');
    expect(a.canConfirm).toBe(false);
  });

  it('also copes with an empty database step list and a missing note', () => {
    const report = JSON.parse(
      '{"dryRun":false,"connectors":[{"connector":"x","type":"x","status":"succeeded"}]}',
    ) as AssessableReport;
    const a = assessRequest(report, { today: TODAY });
    expect(a.decision).toBe('open');
  });
});

// ------------------------------------------------------------------ property (11)

const STATES = [
  'executed',
  'planned',
  'no_match',
  'unknown',
  'missing_identifier',
  'manual_required',
  'retained',
  'error',
] as const;
const DATES = ['2026-01-01', '2026-06-15', '2026-12-31'] as const;

const resourceArb = fc.record({
  resource: fc.constantFrom('a', 'b'),
  state: fc.constantFrom(...STATES),
  reason: fc.constantFrom('acknowledged_by_system', 'kept_by_rule', 'not_found_by_exact_id'),
  count: fc.option(fc.nat(5), { nil: null }),
});
const connectorArb: fc.Arbitrary<AssessableConnector> = fc
  .record({
    connector: fc.constantFrom('c1', 'c2', 'c3'),
    status: fc.constantFrom('succeeded', 'skipped', 'failed'),
    coverage: fc.option(fc.array(resourceArb, { maxLength: 3 }), { nil: undefined }),
  })
  .map(({ coverage, ...c }) => ({ ...c, type: 'fake', ...(coverage ? { coverage } : {}) }));
const approvalArb = fc.record({
  connector: fc.constantFrom('c1', 'c2', 'c3'),
  resource: fc.constantFrom('a', 'b'),
  reference: fc.constant('ref'),
  approvedBy: fc.constant('właściciel sklepu'),
  approvedOn: fc.constantFrom(...DATES),
  reviewBy: fc.option(fc.constantFrom(...DATES), { nil: undefined }),
});

function oracle(report: AssessableReport, approvals: readonly RetentionApproval[]): boolean {
  if (report.dryRun || report.connectors.length === 0) return false;
  return report.connectors.every((c) => {
    if (c.status === 'failed') return false;
    if (!c.coverage || c.coverage.length === 0) return false;
    return c.coverage.every((r) => {
      // A state counts only with the reason and the number that belong to it.
      if (r.state === 'executed') return r.reason === 'acknowledged_by_system' && r.count !== null;
      if (r.state === 'no_match') return r.reason === 'not_found_by_exact_id' && r.count === 0;
      if (r.state !== 'retained' || r.reason !== 'kept_by_rule') return false;
      return approvals.some(
        (a) =>
          a.connector === c.connector &&
          a.resource === r.resource &&
          a.approvedOn <= TODAY &&
          (a.reviewBy === undefined || a.reviewBy >= TODAY),
      );
    });
  });
}

describe('11: property', () => {
  it('canConfirm only for a real run where every resource is settled', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.array(connectorArb, { maxLength: 4 }),
        fc.array(approvalArb, { maxLength: 4 }),
        (dryRun, connectors, approvals) => {
          const report: AssessableReport = { dryRun, connectors };
          const a = assessRequest(report, { approvals, today: TODAY });
          expect(a.canConfirm).toBe(oracle(report, approvals));
          expect(a.canConfirm).toBe(a.decision === 'closable');
          if (dryRun) expect(a.decision).toBe('simulation');
          if (connectors.length === 0) expect(a.canConfirm).toBe(false);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('an empty connector list never confirms', () => {
    for (const dryRun of [true, false])
      expect(assessRequest({ dryRun, connectors: [] }, { today: TODAY }).canConfirm).toBe(false);
  });

  it('through runDeletion: same rule with fakes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.array(
          fc.oneof(
            fc
              .array(resourceArb, { minLength: 1, maxLength: 2 })
              .map((c) => outcome('succeeded', c)),
            fc.constant(outcome('skipped')),
            fc.constant(new Error('x')),
          ),
          { maxLength: 3 },
        ),
        async (dryRun, outs) => {
          const saas = outs.map((o, i) => new FakeSaas(`c${i + 1}`, o));
          const report = await run({ dryRun, saas });
          if (dryRun) expect(report.request.canConfirm).toBe(false);
          const bad = report.request.resources.some(
            (r) => !['executed', 'no_match', 'retained'].includes(r.state),
          );
          if (report.request.canConfirm) {
            expect(bad).toBe(false);
            expect(report.request.resources.every((r) => r.state !== 'retained')).toBe(true);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('manual confirmation', () => {
  const one = (state: CoverageState, reason: CoverageReason) =>
    ({
      id: 'run-1',
      startedAt: '2026-12-05T10:00:00.000Z',
      dryRun: false,
      connectors: [
        {
          connector: 'p24',
          type: 'przelewy24',
          status: 'succeeded',
          coverage: [{ resource: 'transaction', state, reason, count: null }],
        },
      ],
    }) as const;
  const confirmation = {
    report: 'run-1',
    connector: 'p24',
    resource: 'transaction',
    confirmedBy: 'IOD',
    confirmedOn: '2026-12-10',
    evidence: 'sprawa 2026/14',
  };
  const today = '2026-12-15';

  it.each([
    ['manual_required', 'no_erase_api'],
    ['unknown', 'search_not_conclusive'],
    ['missing_identifier', 'identifier_not_available'],
  ] as const)('settles %s and keeps the original state visible', (state, reason) => {
    expect(assessRequest(one(state, reason), { today }).decision).toBe('open');
    const r = assessRequest(one(state, reason), { today, confirmations: [confirmation] });
    expect(r).toMatchObject({ decision: 'closable', canConfirm: true, nextActions: [] });
    expect(r.resources[0]).toMatchObject({ state, count: null, confirmation });
  });

  it.each([
    ['error', 'operation_failed'],
    ['planned', 'not_started'],
    ['retained', 'kept_by_rule'],
  ] as const)('cannot confirm away %s', (state, reason) => {
    const r = assessRequest(one(state, reason), { today, confirmations: [confirmation] });
    expect(r.decision).toBe('open');
  });

  it.each([
    ['another connector', { ...confirmation, connector: 'payu' }],
    ['another resource', { ...confirmation, resource: 'order' }],
    ['a future date', { ...confirmation, confirmedOn: '2026-12-16' }],
    ['another report', { ...confirmation, report: 'run-0' }],
    ['a day before the run', { ...confirmation, confirmedOn: '2026-12-04' }],
  ])('ignores a confirmation for %s', (_, c) => {
    const r = assessRequest(one('manual_required', 'no_erase_api'), { today, confirmations: [c] });
    expect(r.decision).toBe('open');
  });

  it('accepts none for an old report, which has no number and no date to check against', () => {
    const base = one('manual_required', 'no_erase_api');
    const noId: AssessableReport = {
      dryRun: false,
      startedAt: base.startedAt,
      connectors: base.connectors,
    };
    const noDate: AssessableReport = { dryRun: false, id: base.id, connectors: base.connectors };
    for (const old of [noId, noDate])
      expect(assessRequest(old, { today, confirmations: [confirmation] }).decision).toBe('open');
  });

  it('never turns a dry run into a closed request', () => {
    const r = assessRequest(
      { ...one('manual_required', 'no_erase_api'), dryRun: true },
      { today, confirmations: [confirmation] },
    );
    expect(r).toMatchObject({ decision: 'simulation', canConfirm: false });
  });
});
