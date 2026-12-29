// One access + erasure request from receipt to closure, on the real engine and the real case model.
// Przelewy24 is a local mock: it shows how our code handles a manual step, not what P24 does.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  addCaseEvent,
  openCase,
  parseCase,
  renderDsarTemplate,
  viewCase,
  type DsarCase,
  type DsarEventInput,
  type RightStepId,
} from '@stonekeep/core';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '@stonekeep/core/engine';
import {
  CONNECTOR_YAML,
  findPii,
  ACCOUNTS_HANDLED,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  assessRequest,
  createSaasConnectors,
  runDeletion,
  type RequestAssessment,
} from '../src/index.js';
import { testHttp } from './fakes.js';

const server = setupServer(
  http.get('https://sandbox.przelewy24.pl/api/v1/testAccess', () =>
    HttpResponse.json({ data: true }),
  ),
);
let harness: PgHarness;
let url: string;
let dir: string;
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
  await loadFixture(url);
  server.listen({ onUnhandledRequest: 'error' });
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-dsar-'));
});
afterAll(async () => {
  server.close();
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

it('copy first, then erasure, a manual step, and only then closure', async () => {
  const ctx = loadEngineContext(CONNECTOR_YAML);
  const config = parseConnectorConfig(
    `${readFileSync(CONNECTOR_YAML, 'utf8')}${ACCOUNTS_HANDLED}`,
    CONNECTOR_YAML,
  ).config;
  const database = new PostgresConnector({ config, url, pii: ctx.pii });
  const saas = await createSaasConnectors(
    [{ type: 'przelewy24', posId: '12345', apiKey: 'env:P24' }],
    { P24: 'synthetic' },
    { http: testHttp() },
  );
  const approvals = [
    {
      connector: 'postgres',
      resource: 'invoices',
      reference: 'ROPA: faktury',
      approvedBy: 'administrator',
      approvedOn: '2026-01-10',
    },
  ];
  let minute = 0;
  const at = () => `2026-12-01T10:${String(minute++).padStart(2, '0')}:00+01:00`;
  const entry = { by: 'osoba upoważniona', reason: 'zgodnie z planem' };
  let c: DsarCase = openCase('DSR-2026-014', {
    ...entry,
    at: at(),
    receivedAt: '2026-12-01T09:12:00+01:00',
    rights: ['access', 'erasure'],
  });
  const add = (e: DsarEventInput) => (c = addCaseEvent(c, e));
  const done = (step: RightStepId, evidence: string, more: object = {}) =>
    add({
      type: 'step_settled',
      ...entry,
      at: at(),
      step,
      outcome: 'done',
      evidence,
      ...more,
    });
  const readyUntil = (stop: RightStepId[]) => {
    for (;;) {
      const s = viewCase(c, '2026-12-01').steps.find(
        (x) => x.status === 'ready' && !stop.includes(x.id),
      );
      if (!s) return;
      done(s.id, `notatka: ${s.id}`);
    }
  };

  // 1 December 2026 -> 1 January is a holiday, 2-3 January a weekend.
  expect(viewCase(c, '2026-12-01').deadline).toMatchObject({
    safeDate: '2027-01-01',
    recommendedDate: '2026-12-31',
    deadline: '2027-01-04',
  });

  // Access: the copy is made from the database before anything is erased.
  readyUntil(['prepare_copy', 'erase', 'answer_person', 'minimise_case_file', 'notify_recipients']);
  const outFile = join(dir, 'kopia.zip');
  const copy = await database.export('1', { outFile });
  expect(existsSync(outFile)).toBe(true);
  done('prepare_copy', `kopia sha256 ${copy.sha256?.slice(0, 8) ?? ''}`);
  readyUntil(['erase', 'answer_person', 'minimise_case_file', 'notify_recipients']);
  expect(viewCase(c, '2026-12-01').steps.find((s) => s.id === 'erase')?.status).toBe('ready');

  // A dry run changes nothing and cannot settle the step.
  const run = (dryRun: boolean) =>
    runDeletion({
      database,
      saas,
      subject: '1',
      mode: 'delete',
      dryRun,
      retentionApprovals: approvals,
    });
  const plan = await run(true);
  const closureOf = (reportId: string, r: RequestAssessment) => ({
    closure: { reportId, decision: r.decision, canConfirm: r.canConfirm },
  });
  expect(() => done('erase', 'raport próbny', closureOf(plan.id, plan.request))).toThrow(
    /closable/,
  );

  // The real run is technically complete, but Przelewy24 needs a person.
  const report = await run(false);
  expect(report.status).toBe('completed');
  expect(report.request.decision).toBe('open');
  expect(() => done('erase', 'raport z usunięcia', closureOf(report.id, report.request))).toThrow(
    /closable/,
  );
  add({
    type: 'step_attempted',
    ...entry,
    at: at(),
    step: 'erase',
    evidence: 'raport z usunięcia',
    ...closureOf(report.id, report.request),
  });
  // An approved erasure cannot be waved away while a provider still holds data.
  expect(() =>
    add({
      type: 'step_settled',
      ...entry,
      at: at(),
      step: 'erase',
      outcome: 'not_needed',
      evidence: 'raport z usunięcia',
    }),
  ).toThrow(/cannot end as/);
  expect(await sql(url, 'SELECT 1 FROM users WHERE id = 1')).toHaveLength(0);
  expect(await sql(url, 'SELECT 1 FROM users WHERE id = 2')).toHaveLength(1);
  expect(() =>
    renderDsarTemplate('closing', { requestClosable: report.request.canConfirm }),
  ).toThrow();

  // The provider answered; a person records both resources with a reference, and only then does
  // the assessment close.
  const confirmed = (...resources: string[]) =>
    assessRequest(report, {
      approvals,
      today: '2099-01-01',
      confirmations: resources.map((resource) => ({
        report: report.id,
        connector: 'przelewy24',
        resource,
        confirmedBy: 'administrator',
        confirmedOn: '2098-12-31',
        evidence: 'korespondencja DSR-2026-014/3',
      })),
    });
  expect(confirmed('transaction').decision).toBe('open');
  expect(confirmed('blik_alias').decision).toBe('open');
  const after = confirmed('transaction', 'blik_alias');
  expect(after).toMatchObject({ decision: 'closable', canConfirm: true });
  done('erase', 'korespondencja DSR-2026-014/3', closureOf(report.id, after));
  readyUntil([]);
  add({ type: 'closed', ...entry, at: at() });

  const view = viewCase(c, '2026-12-20');
  expect(view).toMatchObject({
    closed: true,
    closedLate: false,
    openSteps: [],
    answeredOn: '2026-12-01',
  });
  expect(c.events).toContainEqual(
    expect.objectContaining({
      step: 'erase',
      outcome: 'done',
      closure: { reportId: report.id, decision: 'closable', canConfirm: true },
    }),
  );
  for (const e of c.events) expect([e.by, e.at, e.reason].every((x) => x.length > 0)).toBe(true);
  const saved = JSON.stringify(c);
  expect(findPii(saved)).toEqual([]);
  expect(parseCase(JSON.parse(saved))).toEqual(c);
});
