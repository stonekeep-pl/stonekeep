// The report models are built from real runs, cases and reviews. The database and the provider are
// local fakes: they show how our code reads its own results, not how a real system behaves.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addCaseEvent,
  openCase,
  reviewChanges,
  viewCase,
  type DataMap,
  type DsarCase,
  type DsarEventInput,
} from '@stonekeep/core';
import type { DeleteResult } from '@stonekeep/core/engine';
import {
  createDefaultRegistry,
  runDeletion,
  type DeletionReport,
  type ManualConfirmation,
  type RetentionApproval,
  type SaasConnector,
} from '../src/index.js';
import { HttpError } from '../src/http.js';
import { buildReports, withoutBrackets, type ReportInput } from '../src/report/build.js';
import { renderClientReportHtml } from '../src/report/client-html.js';
import { renderTechnicalAppendixHtml } from '../src/report/technical-html.js';
import {
  MANIFEST_FILENAME,
  verifyReportFolder,
  writeReportFolder,
  type ReportMeta,
} from '../src/report/manifest.js';
import type { ReportManifest } from '../src/report/types.js';

const TODAY = '2026-12-15';
/** Any run, for a report that is not there. */
const RUN = '00000000-0000-4000-8000-000000000000';
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const entry = { by: 'osoba upoważniona', reason: 'zgodnie z planem' };

const invoices: RetentionApproval = {
  connector: 'postgres',
  resource: 'invoices',
  reference: 'ROPA: faktury',
  approvedBy: 'administrator',
  approvedOn: '2026-01-10',
  reviewBy: '2027-01-10',
};

function run(
  over: { dryRun?: boolean; db?: Partial<DeleteResult>; fails?: Error } = {},
): Promise<DeletionReport> {
  const p24: SaasConnector = {
    name: 'przelewy24',
    type: 'przelewy24',
    identityColumns: {},
    verifyCredentials: () => Promise.resolve(),
    erase: () =>
      over.fails
        ? Promise.reject(over.fails)
        : Promise.resolve({
            status: 'succeeded',
            steps: [],
            retained: [],
            note: 'surowa notatka ewa@example.test',
            coverage: ['transaction', 'blik_alias'].map((resource) => ({
              resource,
              state: 'manual_required',
              reason: 'no_erase_api',
              count: null,
            })),
          }),
  } as unknown as SaasConnector;
  return runDeletion({
    database: {
      lookupSubject: () => Promise.resolve({}),
      delete: (_subject, mode, { dryRun = true }) =>
        Promise.resolve({
          operation: 'delete',
          mode,
          dryRun,
          steps: [
            { table: 'users', action: 'delete', rows: 1, columns: [] },
            { table: 'user_addresses', action: 'delete', rows: 2, columns: [] },
            { table: 'invoices', action: 'retain', rows: 7, columns: [] },
          ],
          totalRows: 3,
          skipped: [],
          subjectFound: true,
          uncovered: [],
          ...over.db,
        }),
    },
    saas: [p24],
    subject: 'ewa@example.test',
    mode: 'delete',
    dryRun: over.dryRun ?? false,
    retentionApprovals: [invoices],
    now: () => new Date('2026-12-10T10:00:00Z'),
  });
}

const confirm = (report: DeletionReport, over: object = {}): ManualConfirmation => ({
  report: report.id,
  connector: 'przelewy24',
  resource: 'transaction',
  confirmedBy: 'administrator',
  confirmedOn: '2026-12-12',
  evidence: 'zgłoszenie DSR-2026-014/3',
  ...over,
});

/** Both manual steps at Przelewy24. */
const confirmAll = (report: DeletionReport, over: object = {}): ManualConfirmation[] =>
  ['transaction', 'blik_alias'].map((resource) => confirm(report, { resource, ...over }));

const attempt = (reportId?: string): DsarEventInput => ({
  type: 'step_attempted',
  ...entry,
  at: '2026-12-11T10:00:00+01:00',
  step: 'erase',
  ...(reportId ? { closure: { reportId, decision: 'open', canConfirm: false } } : {}),
});

/** An erasure request, settled up to `stop`. The run is named once it was tried. */
function caseUntil(
  reportId: string,
  stop?: 'before_erase' | 'erase' | 'answer_person',
  id = 'DSR-2026-014',
): DsarCase {
  let c = openCase(id, {
    ...entry,
    at: '2026-12-01T10:00:00+01:00',
    receivedAt: '2026-12-01T09:00:00+01:00',
    rights: ['erasure'],
  });
  const add = (e: DsarEventInput) => (c = addCaseEvent(c, e));
  for (;;) {
    const step = viewCase(c, TODAY).steps.find(
      (s) => s.status === 'ready' || s.status === 'attempted',
    );
    if (step?.id === 'erase' && step.status === 'ready') {
      if (stop === 'before_erase') return c;
      add(attempt(reportId));
      continue;
    }
    if (!step || step.id === stop) return c;
    add({
      type: 'step_settled',
      ...entry,
      at:
        step.status === 'ready' &&
        viewCase(c, TODAY).steps.some((s) => s.id === 'erase' && s.waitsFor.length > 0)
          ? '2026-12-05T10:00:00+01:00'
          : '2026-12-12T10:00:00+01:00',
      step: step.id,
      outcome: 'done',
      evidence: 'zgłoszenie 2026/14',
      ...(step.id === 'erase'
        ? { closure: { reportId, decision: 'closable', canConfirm: true } }
        : {}),
    });
  }
}

const input = (
  report: DeletionReport | undefined,
  over: Partial<ReportInput> = {},
): ReportInput => ({
  client: 'Sklep Przykładowy',
  project: 'sklep',
  caseNumber: 'DSR-2026-014',
  today: TODAY,
  labels: {
    tables: { users: 'Konta klientów', user_addresses: 'Adresy dostawy', invoices: 'Faktury' },
    systems: { postgres: 'sklep' },
  },
  context: {
    tool: { name: '@stonekeep/core', version: '0.9.0' },
    commit: COMMIT,
    dirty: false,
    dataMap: null,
    policy: null,
  },
  ...(report ? { deletion: { project: 'sklep', report }, confirmations: confirmAll(report) } : {}),
  dsar: { project: 'sklep', case: caseUntil(report?.id ?? RUN) },
  capabilities: createDefaultRegistry().listCapabilities(),
  ...over,
});

type Ending = Partial<Extract<DsarEventInput, { type: 'step_settled' }>>;
/** The erasure ends as given; every other step as the first outcome its rules allow. */
function ended(
  tried: string | undefined,
  erase: Ending,
  over: {
    decide?: 'refused';
    rights?: ('access' | 'erasure')[];
    /** Go on with this case instead of a new one. */
    from?: DsarCase;
    /** Leave this step open. */
    stop?: 'erase' | 'answer_person';
    on?: string;
    /** Record the attempt without the number of the run. */
    unnamed?: boolean;
  } = {},
): DsarCase {
  let c =
    over.from ??
    openCase('DSR-2026-014', {
      ...entry,
      at: '2026-12-01T10:00:00+01:00',
      receivedAt: '2026-12-01T09:00:00+01:00',
      rights: over.rights ?? ['erasure'],
    });
  const at = `${over.on ?? '2026-12-12'}T10:00:00+01:00`;
  const why = { ...entry, at, reason: 'powód opisany w zgłoszeniu', evidence: 'zgłoszenie 7' };
  for (;;) {
    const view = viewCase(c, TODAY);
    const step = view.steps.find((s) => s.status === 'ready');
    if (!step || step.id === over.stop) return c;
    if (step.id === 'erase' && tried !== undefined)
      c = addCaseEvent(c, {
        ...why,
        type: 'step_attempted',
        step: 'erase',
        ...(over.unnamed
          ? {}
          : { closure: { reportId: tried, decision: 'open', canConfirm: false } }),
      });
    const first = step.allowed[0] ?? 'done';
    c = addCaseEvent(c, {
      ...why,
      type: 'step_settled',
      step: step.id,
      outcome: step.id === 'decide_erasure' ? (over.decide ?? first) : first,
      ...(step.id === 'erase' ? erase : {}),
      ...(step.id === 'answer_person' && view.needsRemedies
        ? { statesRemedies: true as const }
        : {}),
    });
  }
}
const refusedByProvider: Ending = {
  outcome: 'not_carried_out',
  cause: 'provider_refused',
  partly: true,
};

type Right = 'access' | 'portability' | 'rectification' | 'restriction' | 'objection';
const only = (right: Right, stop?: 'answer_person'): DsarCase => {
  let c = openCase('DSR-2026-014', {
    ...entry,
    at: '2026-12-01T10:00:00+01:00',
    receivedAt: '2026-12-01T09:00:00+01:00',
    rights: [right],
  });
  for (;;) {
    const step = viewCase(c, TODAY).steps.find((s) => s.status === 'ready');
    if (!step || step.id === stop) return c;
    c = addCaseEvent(c, {
      ...entry,
      type: 'step_settled',
      at: '2026-12-05T10:00:00+01:00',
      step: step.id,
      outcome: step.allowed[0] ?? 'done',
      evidence: 'zgłoszenie 7',
    });
  }
};

describe('client report', () => {
  it('is closed when the run, the manual step and the case are settled', async () => {
    const report = await run();
    const { client, technical } = buildReports(input(report));
    expect(client).toMatchObject({ state: 'closed', simulation: false, openCount: 0 });
    expect(client.items).toEqual([
      expect.objectContaining({ label: 'Konta klientów', system: 'sklep', status: 'done' }),
      expect.objectContaining({ label: 'Adresy dostawy', status: 'done' }),
      expect.objectContaining({
        label: 'Faktury',
        status: 'kept',
        confirmation: { by: 'administrator', on: '2026-01-10', evidence: 'ROPA: faktury' },
      }),
      {
        label: 'Transakcje',
        system: 'Przelewy24',
        status: 'done',
        text: 'Wykonano ręcznie i zapisano dowód.',
        confirmation: {
          by: 'administrator',
          on: '2026-12-12',
          evidence: 'zgłoszenie DSR-2026-014/3',
        },
      },
      expect.objectContaining({ label: 'Aliasy BLIK', status: 'done' }),
    ]);
    expect(client.decisions).toEqual([
      { what: 'Faktury (sklep)', by: 'administrator', on: '2026-01-10' },
    ]);
    expect(client.nextDate?.on).toBe('2027-01-10');

    expect(technical).toMatchObject({ runId: report.id, commit: COMMIT });
    expect(technical.connectors[1]?.checkedAgainst).toMatch(/atrapa/);
    // and beside it: when the documentation was read, and that no real account was used
    expect(technical.connectors[1]?.checkedAgainst).toMatch(
      /dokumentacja dostawcy czytana 2026-12-\d\d.*na prawdziwym koncie dotąd nie sprawdzono/,
    );
    expect(technical.resources).toContainEqual({
      connector: 'postgres',
      resource: 'invoices',
      state: 'retained',
      reason: 'kept_by_rule',
      count: 7,
    });
  });

  it('holds no identifier, count, e-mail, note or error', async () => {
    const report = await run();
    const unsafe = confirmAll(report, { evidence: 'wpis w user_addresses' });
    const { client, technical } = buildReports(input(report, { confirmations: unsafe }));
    const text = JSON.stringify(client);
    for (const secret of [
      ...['users', 'user_addresses', 'invoices', 'transaction', 'postgres', 'przelewy24'],
      ...['@example', 'notatka', report.id, COMMIT],
    ])
      expect(text).not.toContain(secret);
    expect(client.items.at(-1)?.confirmation).toMatchObject({
      by: 'administrator',
      evidence: 'odnośnik zapisany w pliku decyzji',
    });
    expect(client.state).toBe('to_complete');
    expect(JSON.stringify(technical)).not.toContain('example.test');
  });

  it('numbers a table without a name and asks for the name', async () => {
    const report = await run();
    const { client, technical } = buildReports(
      input(report, {
        // Repeating the table name is not a name.
        labels: { tables: { users: 'Konta klientów', invoices: 'Tabela invoices' } },
      }),
    );
    expect(client.items.map((i) => i.label)).toEqual([
      'Konta klientów',
      'Dane w bazie, pozycja 1: brak nazwy dla klienta',
      'Dane w bazie, pozycja 2: brak nazwy dla klienta',
      'Transakcje',
      'Aliasy BLIK',
    ]);
    expect(client.state).toBe('to_complete');
    expect(client.openTasks).toContainEqual({
      text: 'Nadaj nazwę zrozumiałą dla klienta: Dane w bazie, pozycja 2',
      owner: 'osoba techniczna',
      due: null,
    });
    expect(JSON.stringify(client)).not.toMatch(/user_addresses|invoices/);
    expect(technical.howToVerify.join('\n')).toContain('pozycja 2” to invoices');
  });

  it('does not take a table name for the name of a system', async () => {
    const report = await run();
    const { client } = buildReports(
      input(report, {
        labels: {
          ...input(report).labels,
          systems: { postgres: 'users' },
          resources: { przelewy24: { transaction: 'invoices' } },
        },
      }),
    );
    expect(JSON.stringify(client)).not.toMatch(/users|invoices/);
    expect(client.items[0]?.system).toBe('baza danych projektu');
  });

  it('names a column that has to be changed by hand after its table', async () => {
    const report = await run({
      db: { skipped: [{ table: 'users', column: 'email', reason: 'primary key' }] },
    });
    const item = buildReports(input(report)).client.items.find((i) => i.label.includes('pole'));
    expect(item).toMatchObject({
      label: 'Konta klientów (pole do ręcznej zmiany)',
      status: 'to_complete',
    });
  });

  it('keeps a manual step open without a complete confirmation', async () => {
    const report = await run();
    for (const confirmations of [
      [],
      ...[' ', '-', '…', '\u200b', 'brak', 'n/d', 'x'].map((evidence) =>
        confirmAll(report, { evidence }),
      ),
      confirmAll(report, { confirmedBy: '--' }),
      confirmAll(report, { confirmedOn: '2026-12-09' }), // before the run
      [null as unknown as ManualConfirmation],
    ]) {
      const { client } = buildReports(input(report, { confirmations }));
      expect(client.state).toBe('to_complete');
      expect(client.items.at(-1)).toMatchObject({ status: 'to_complete' });
      expect(client.items.at(-1)?.confirmation).toBeUndefined();
      expect(client.openTasks[0]?.text).toBe(
        'Wykonaj ręcznie i zapisz dowód: Transakcje (Przelewy24)',
      );
    }
  });

  it('does not close after an approval has run out', async () => {
    const { client } = buildReports(input(await run(), { today: '2027-01-11' }));
    expect(client.state).toBe('to_complete');
    expect(client.openTasks).toMatchObject([
      {
        owner: 'administrator danych',
        text: expect.stringContaining('Faktury') as string,
      },
    ]);
  });

  it('never closes a dry run or a demonstration', async () => {
    const plan = buildReports(input(await run({ dryRun: true }))).client;
    expect(plan).toMatchObject({ state: 'simulation', simulation: true });
    expect(plan.items[0]?.status).toBe('to_complete');
    const demo = buildReports(input(await run(), { demonstration: true }));
    expect(demo.client).toMatchObject({ state: 'simulation', simulation: true });
    expect(demo.technical.simulation).toBe(true);
  });

  it('does not trust a database result that contradicts the dry run', async () => {
    const report = { ...(await run()), dryRun: true };
    const { client } = buildReports(input(report));
    expect(client.state).toBe('simulation');
    expect(client.items[0]).toMatchObject({ label: 'Konta klientów', status: 'to_complete' });
  });

  it('leaves values in the place of identifiers out of the appendix', async () => {
    const names = ['C:\\Users\\ewa', '/home/ewa', 'sk_live_abc', 'cus_ab8f2a9c1x', '600 100 200'];
    const fine = ['oauth2_tokens', 'zamówienia', 'order-items', 'public.users', 'backup20260101'];
    const report = await run({
      db: { uncovered: [...names, ...fine].map((table) => ({ table, reason: 'excluded' })) },
    });
    const shown = buildReports(input(report)).technical.resources.map((r) => r.resource);
    expect(shown.filter((r) => r === '(pominięto)')).toHaveLength(names.length);
    expect(shown).toEqual(expect.arrayContaining(fine));
  });

  it('stays open without the case, without a step or without the run', async () => {
    const report = await run();
    const noCase = buildReports(input(report, { dsar: undefined })).client;
    expect(noCase).toMatchObject({ state: 'to_complete', openCount: 2 });
    expect(noCase.openTasks[1]?.text).toContain('Dołącz sprawę');

    const unanswered = buildReports(
      input(report, { dsar: { case: caseUntil(report.id, 'answer_person') } }),
    );
    expect(unanswered.client.state).toBe('to_complete');
    expect(unanswered.client.openTasks[0]).toMatchObject({
      text: expect.stringContaining('Odpowiedz osobie') as string,
      owner: 'osoba prowadząca sprawę',
      due: '2026-12-31',
    });
    expect(unanswered.client.nextDate).toEqual({
      on: '2026-12-31',
      meaning: 'Zalecany dzień odpowiedzi osobie. Ostatni dzień terminu: 2027-01-04.',
    });
    expect(unanswered.technical.howToVerify.at(-1)).toContain('sprawa');

    const noRun = buildReports(input(undefined)).client;
    expect(noRun).toMatchObject({ state: 'to_complete', items: [] });
  });

  it('aims for the date the person was given', async () => {
    const report = await run();
    const extended = addCaseEvent(caseUntil(report.id, 'erase'), {
      type: 'extended',
      by: 'administrator',
      reason: 'wniosek jest złożony i dotyczy wielu systemów',
      evidence: 'zgłoszenie 2026/15',
      at: '2026-12-14T10:00:00+01:00',
      personToldAt: '2026-12-14T09:00:00+01:00',
      promisedUntil: '2027-01-29',
    });
    const { client } = buildReports(input(report, { dsar: { case: extended } }));
    expect(client.nextDate).toEqual({
      on: '2027-01-29',
      meaning: 'Przedłużony termin odpowiedzi, który podano osobie.',
    });
    const late = buildReports(input(report, { dsar: { case: extended }, today: '2027-01-30' }));
    expect(late.client.nextDate).toEqual({
      on: '2027-01-29',
      meaning:
        'Termin odpowiedzi osobie już minął i prawo nie daje więcej czasu. Trzeba odpowiedzieć bez zbędnej zwłoki.',
    });
  });

  it('does not accept an edited case file', async () => {
    const report = await run();
    const c = caseUntil(report.id, 'erase');
    const events = [...c.events, { type: 'closed', ...entry, at: '2026-12-14T10:00:00+01:00' }];
    const edited = { ...c, events } as DsarCase;
    expect(() => buildReports(input(report, { dsar: { case: edited } }))).toThrow(/open steps/);
  });

  it('stays open for a report of 0.9.0 and for states it does not know', async () => {
    const report = await run();
    const old = JSON.parse(JSON.stringify(report)) as Record<string, unknown> & {
      connectors: Record<string, unknown>[];
    };
    delete old['id'];
    delete old['request'];
    for (const c of old.connectors) delete c['coverage'];
    const asReport = old as unknown as DeletionReport;
    const dsar = { case: caseUntil(report.id) };
    const { client, technical } = buildReports(input(asReport, { confirmations: [], dsar }));
    expect(client.state).toBe('to_complete');
    expect(client.openTasks.some((t) => t.text.includes('starszej wersji'))).toBe(true);
    expect(technical.runId).toBeNull();

    const odd = JSON.parse(JSON.stringify(report)) as DeletionReport;
    Object.assign(odd.connectors[1] ?? {}, {
      coverage: [{ resource: 'transaction', state: 'vanished', reason: 'magic', count: 0 }],
    });
    const strange = buildReports(input(odd, { confirmations: [] })).client;
    expect(strange.state).toBe('to_complete');
    expect(strange.items.at(-2)).toMatchObject({
      unknown: true,
      text: 'Nie wiadomo, co się stało z tymi danymi.',
    });
  });

  it('a service in test mode: the client reads that, and the case stays open', async () => {
    const report = await run();
    const lives = { resource: 'live_data', state: 'unknown', reason: 'not_measured' } as const;
    Object.assign(report.connectors[1] ?? {}, {
      coverage: [{ ...lives, count: null, cause: 'test_mode' }],
    });
    const { client } = buildReports(input(report, { confirmations: [] }));
    expect(client.items.map((i) => i.text)).toContain(
      'Usługa działała w trybie testowym: prawdziwych danych nie sprawdzono.',
    );
    expect(client.state).toBe('to_complete');
  });

  it('refuses to mix projects, cases and runs', async () => {
    const report = await run();
    const other = await run();
    const mixed: Partial<ReportInput>[] = [
      { deletion: { project: 'inny', report } },
      { deletion: { caseNumber: 'DSR-2026-015', report } },
      { dsar: { project: 'inny', case: caseUntil(report.id) } },
      { dsar: { case: caseUntil(report.id, undefined, 'DSR-2026-015') } },
      { review: { project: 'inny', result: { version: 1, findings: [], ok: true } } },
      { labels: { project: 'inny' } },
      { runId: other.id },
      { dsar: { case: caseUntil(other.id) } },
      { confirmations: [confirm(other)] },
    ];
    for (const over of mixed)
      expect(() => buildReports(input(report, over))).toThrow(/another project, case or run/);
    expect(() => buildReports(input(report, { client: 'ewa@example.test' }))).toThrow(
      /Nazwa klienta: to wygląda na dane osobowe/,
    );
  });

  it('tells what changed in the data map without field names', async () => {
    const field = (entity: string, name: string, category: string): DataMap['fields'][number] => ({
      id: `${entity}.${name}`,
      entity,
      field: name,
      category,
      rule: 'r',
      confidence: 1,
      source: 'sql',
      location: { file: 'schema.sql', line: 1 },
    });
    const head: DataMap = {
      version: 1,
      fields: [
        field('users', 'phone_number', 'contact'),
        field('users', 'backup_email', 'contact'),
        field('newsletter', 'email', 'contact'),
      ],
    };
    const result = reviewChanges(
      { map: { version: 1, fields: [] } },
      { map: head, connectorRecipients: { 'users.phone_number': ['przelewy24'] } },
      { today: TODAY },
    );
    const { client, technical } = buildReports(
      input(await run(), { review: { project: 'sklep', result } }),
    );
    expect(client.changes).toHaveLength(3);
    expect(client.changes).toContainEqual({
      text: 'Nowe dane osobowe: Konta klientów',
      question: 'Do czego są potrzebne?',
    });
    expect(client.changes.map((c) => c.text)).toContain(
      'Nowy odbiorca danych (Przelewy24): Konta klientów',
    );
    expect(client.changes.map((c) => c.text)).toContain(
      'Nowe dane osobowe: Dane w bazie, pozycja 1',
    );
    expect(JSON.stringify(client)).not.toMatch(/phone_number|newsletter|backup_email/);
    expect(technical.reviewFindings).toHaveLength(result.findings.length);
  });
});

/** Invented values. None of them opens anything or belongs to anybody. */
const FORBIDDEN = [
  ...['anna.k@example.test', 'anna.k @ example.test', 'anna.k(at)example.test'],
  ...['anna kropka k małpa example', '600 100 200', '44051401359', 'ur. 14.05.1944'],
  ...['dowód osobisty ABC 123456', 'PL61109010140000071219812874', '192.168.10.15'],
  ...['sk_live_51AbcDefGhiJklMnop', 'sk-proj-AbcDefGhiJklMnop12', 'cus_N8f2a9c1Kq'],
  ...['AKIAIOSFODNN7EXAMPLE', 'ghp_16C7e42F292c6912E7710c838347Ae178B4a'],
  ...['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF', 'haslo: Zima2026!', 'hasło to Zima2026'],
  ...['sk_li\u200bve_51AbcDefGhiJklMnop', 'https://panel.example/klient/77?token=abc'],
  ...['https://ewa:tajne@panel.example/', 'Authorization: Bearer abcdefghijklmnop'],
  ...['pass: Zima', 'PIN 1234', 'pin: 12', 'hasło Zima', 'kod dostępu 4821', 'kod dostępu: zima'],
  ...['tajne: zima', 'tajne 12', 'zamówienie 123456789'],
  ...['hasło do panelu: Zima!', 'hasło – Zima!', 'klucz CRC 1a2b3c4d5e6f7a8b'],
  ...['wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'anna małpa example pl', 'dowód ABC123456'],
  ...['zgłoszenie 600100200', 'telefon 600100200', '600_100_200'],
  ...['SELECT * FROM orders WHERE id=7', 'const x = users.map(u => u.email)'],
  ...['C:\\Users\\anna\\x.pdf', '/home/anna/x.pdf', 'src/lib/klient.ts:12'],
];
const HARMLESS = [
  ...['zgłoszenie DSR-2026-014/3', 'ROPA: faktury', 'IOD', 'administrator danych'],
  ...['e-mail z 2026-12-04 w zgłoszeniu 2026/14', 'umowa nr 7, załącznik 2', 'segregator B/12'],
  ...['https://jira.example/DSR-14', 'Loginy i hasła klientów', 'Ewa & Syn, kawa @ dom'],
  ...['zamówienie nr 123456789', 'Kod dostępu do bramy', 'Pinezki'],
  ...['faktura nr 123456789', 'hasło zmieniono, zgłoszenie DSR-2026-014/3'],
  ...['Odpowiedz-dla-klienta-DSR-2026-014-wersja-ostateczna-2', 'Mała Małpa, zabawki'],
  ...['dowód w aktach sprawy 123', 'akta/2026/odpowiedz.pdf', 'Klucze do skrytek'],
];

describe('texts written by people', () => {
  type Put = (report: DeletionReport, value: string) => Partial<ReportInput>;
  const FIELDS: Readonly<Record<string, Put>> = {
    'Nazwa klienta': (_, client) => ({ client }),
    'Nazwa projektu': (_, project) => ({ project }),
    'Numer sprawy': (_, caseNumber) => ({ caseNumber }),
    'Nazwy, „tables”, pozycja 1': (_, v) => ({ labels: { tables: { users: v } } }),
    'Nazwy, „systems”, pozycja 1': (_, v) => ({ labels: { systems: { postgres: v } } }),
    'Nazwy, „resources”, pozycja 1': (_, v) => ({
      labels: { resources: { przelewy24: { transaction: v } } },
    }),
    'Zgoda 1, „approvedBy”': (_, v) => ({ approvals: [{ ...invoices, approvedBy: v }] }),
    'Zgoda 1, „reference”': (_, v) => ({ approvals: [{ ...invoices, reference: v }] }),
    'Potwierdzenie 1, „confirmedBy”': (r, v) => ({
      confirmations: confirmAll(r, { confirmedBy: v }),
    }),
    'Potwierdzenie 1, „evidence”': (r, v) => ({ confirmations: confirmAll(r, { evidence: v }) }),
  };

  it.each(Object.entries(FIELDS))('%s: refused by name, without the value', async (name, put) => {
    const report = await run();
    for (const value of FORBIDDEN) {
      let message = '';
      try {
        buildReports(input(report, put(report, value)));
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, value).toContain(`${name}: to wygląda na`);
      expect(message).not.toContain(value);
    }
  });

  it('also looks at the approvals kept in the deletion report', async () => {
    const report = await run();
    for (const r of report.request.resources)
      if (r.approval) r.approval = { ...r.approval, reference: 'haslo: Zima2026!' };
    expect(() => buildReports(input(report))).toThrow(/Zgoda w raporcie z usunięcia 1/);
  });

  it('says how to write the number of a document', async () => {
    const report = await run();
    const of = (evidence: string) => () =>
      buildReports(input(report, { confirmations: confirmAll(report, { evidence }) }));
    expect(of('zamówienie 987654321')).toThrow(
      /napisz „zamówienie nr 123456789” albo „faktura nr 123456789”/,
    );
    expect(of('faktura 987654321')).toThrow(/napisz/);
    expect(of('ewa@example.test')).not.toThrow(/napisz/);
    expect(of('zamówienie nr 987654321')).not.toThrow();
  });

  it('lets ordinary names, roles and references through', async () => {
    const report = await run();
    for (const value of HARMLESS) {
      const { client } = buildReports(
        input(report, { confirmations: confirmAll(report, { evidence: value }), client: value }),
      );
      expect(client.client).toBe(value);
      expect(client.items.at(-1)?.confirmation?.evidence, value).toBe(value);
    }
  });
});

describe('closed and open agree with the tasks', () => {
  it('says that columns kept their value, by number only, and does not call it a task', async () => {
    const report = await run();
    const without = buildReports(input(report)).client;
    const database = report.connectors.find((c) => c.database)?.database;
    if (!database) throw new Error('the run has no database');
    database.staying = [
      { table: 'users_kanarek', column: 'wskaznik_kanarek', cause: 'not_recognised' },
      { table: 'users_kanarek', column: 'plec_kanarek', cause: 'kept', reason: 'Jan Kanarek' },
      { table: 'users_kanarek', column: 'id_kanarek', cause: 'key' },
      { table: 'faktury_kanarek', column: 'nip_kanarek', cause: 'retained' },
    ];
    const { client } = buildReports(input(report));
    const more = client.scope.notChecked.filter((x) => !without.scope.notChecked.includes(x));
    expect(more).toHaveLength(2);
    expect(more[0]).toMatch(/pola nierozpoznane, których program nie zmienia: 1\. Zapytaj/);
    expect(more[1]).toMatch(/pola pozostawione bez zmian .*: 2$/);
    expect(JSON.stringify(client)).not.toContain('anarek');
    expect([client.state, client.openCount]).toEqual([without.state, without.openCount]);
  });

  describe('rows that stay after the link to the person was cut', () => {
    const unlinked = (columns: string[]) => ({
      db: { unlinked: [{ table: 'user_addresses', rows: 41, columns }] },
    });
    const all = (report: DeletionReport, over: Partial<ReportInput> = {}) =>
      buildReports(input(report, { confirmations: confirmAll(report), ...over }));
    const row = (c: { items: { label: string }[] }) =>
      c.items.find((i) => i.label.includes('nie wskazują już tej osoby'));

    it('with text: the report is open and one person has to read it', async () => {
      const report = await run(unlinked(['uwagi_kanarek']));
      const { client, technical } = all(report);
      expect(row(client)).toMatchObject({
        label: 'Adresy dostawy (wpisy zostają, ale nie wskazują już tej osoby)',
        status: 'to_complete',
        text: 'Usunięto powiązanie z osobą, ale treść wpisów została i może o niej mówić. Nikt jej jeszcze nie sprawdził.',
      });
      expect(client.state).toBe('to_complete');
      expect(client.openTasks.filter((t) => t.text.startsWith('Sprawdź treść wpisów'))).toEqual([
        expect.objectContaining({
          text: 'Sprawdź treść wpisów, które zostały: Adresy dostawy, wpisy bez wskazania osoby (sklep)',
          owner: 'osoba prowadząca sprawę',
        }),
      ]);
      // the number of rows and the names of columns are for the technical side only
      expect(JSON.stringify(client)).not.toMatch(/\b41\b|uwagi_kanarek|user_addresses|link:/);
      expect(technical.resources).toContainEqual(
        expect.objectContaining({ resource: 'link:user_addresses', count: 41 }),
      );
    });

    it('with a stored decision the text is kept and nothing is asked', async () => {
      const report = await run(unlinked(['uwagi']));
      const { client } = all(report, {
        approvals: [
          {
            connector: 'postgres',
            resource: 'link:user_addresses',
            approvedBy: 'administrator',
            approvedOn: '2026-12-09',
            reference: 'zgłoszenie DSR-2026-014/4',
          },
        ],
      });
      expect(row(client)).toMatchObject({
        status: 'kept',
        text: 'Usunięto powiązanie z osobą. Treść wpisów zostaje zgodnie z decyzją.',
        confirmation: { by: 'administrator', on: '2026-12-09' },
      });
      expect(client.openTasks.map((t) => t.text).join()).not.toContain('Sprawdź treść');
    });

    it('without text they are kept, never called done, and block nothing', async () => {
      const without = all(await run()).client;
      const { client } = all(await run(unlinked([])));
      expect(row(client)).toMatchObject({
        status: 'kept',
        text: 'Usunięto powiązanie z osobą. Wpisy zostały, program nie znalazł w nich pól z tekstem.',
      });
      expect([client.state, client.openCount]).toEqual([without.state, without.openCount]);
    });
  });

  it('asks about a step that the plugin declares and the run left out', async () => {
    const report = await run();
    report.connectors[1]?.coverage?.pop();
    // The confirmation is there, but it cannot replace what the run should have said.
    const { client, technical } = buildReports(input(report));
    expect(client.state).toBe('to_complete');
    expect(client.items.at(-1)).toMatchObject({
      label: 'Aliasy BLIK',
      status: 'to_complete',
      unknown: true,
    });
    expect(client.openTasks.map((t) => t.text)).toEqual([
      'Powtórz wykonanie, bo raport nic nie mówi o tym kroku: Aliasy BLIK (Przelewy24)',
    ]);
    expect(client.scope.notChecked).toContain('Przelewy24: Aliasy BLIK');
    expect(technical.resources.at(-1)).toMatchObject({ resource: 'blik_alias', state: 'unknown' });
  });

  it('does not ask for what hangs on a record that does not exist', async () => {
    const report = await run();
    report.connectors.push({
      connector: 'stripe',
      type: 'stripe',
      status: 'succeeded',
      durationMs: 1,
      coverage: [
        { resource: 'customer', state: 'no_match', reason: 'not_found_by_exact_id', count: 0 },
        // No customer, so no card of hers saved the older way either: the run says so itself.
        { resource: 'legacy_source', state: 'no_match', reason: 'not_found_by_exact_id', count: 0 },
        // Named in every Stripe report, because nothing can look for it.
        {
          resource: 'guest_payment',
          state: 'unknown',
          reason: 'not_covered',
          count: null,
          cause: 'out_of_reach',
        },
      ],
    });
    const confirmations = [
      ...confirmAll(report),
      confirm(report, { connector: 'stripe', resource: 'guest_payment' }),
    ];
    expect(buildReports(input(report, { confirmations })).client.state).toBe('closed');
    Object.assign(report.connectors[2]?.coverage?.[0] ?? {}, {
      state: 'executed',
      reason: 'acknowledged_by_system',
      count: 1,
    });
    const { client } = buildReports(input(report, { confirmations }));
    expect(client.items.filter((i) => i.unknown).map((i) => i.label)).toEqual([
      'Inni klienci z tym samym adresem e-mail',
      'Zapisane metody płatności',
      'Numery podatkowe klienta',
      'Faktury',
      'Subskrypcje',
      'Płatności i obciążenia przypisane do klienta',
    ]);
  });

  it('says whether the data map was compared', async () => {
    const report = await run();
    const without = buildReports(input(report));
    expect(without.client).toMatchObject({ changesCompared: false, changes: [] });
    expect(without.technical.changesCompared).toBe(false);
    const result = { version: 1 as const, findings: [], ok: true };
    const compared = buildReports(input(report, { review: { result } }));
    expect(compared.client).toMatchObject({ changesCompared: true, changes: [], state: 'closed' });
    expect(compared.technical.changesCompared).toBe(true);
  });

  it('is not closed next to a question, until the policy answers it', async () => {
    const report = await run();
    const finding = (rule: 'field-added' | 'decision-missing') => ({
      rule,
      fieldId: 'users.phone',
      blocking: false,
    });
    const of = (rules: ('field-added' | 'decision-missing')[], policy: boolean) =>
      buildReports(
        input(report, {
          review: { result: { version: 1, findings: rules.map(finding), ok: true } },
          context: {
            ...input(report).context,
            policy: policy ? { version: 1, sha256: 'a'.repeat(64) } : null,
          },
        }),
      ).client;
    expect(of(['field-added'], false)).toMatchObject({
      state: 'to_complete',
      openTasks: [{ text: 'Rozstrzygnij pytania przy zmianach w danych (1)' }],
    });
    expect(of(['field-added', 'decision-missing'], true).openCount).toBe(1);
    expect(of(['field-added'], true)).toMatchObject({
      state: 'closed',
      changes: [{ text: 'Nowe dane osobowe: Konta klientów', question: null }],
    });
  });

  it.each(['users.phone', 'app.users.phone', 'panel/users.phone', 'panel/app.users.phone'])(
    'names the table of %s for the client',
    async (fieldId) => {
      const findings = [{ rule: 'field-added' as const, fieldId, blocking: false }];
      const { client } = buildReports(
        input(await run(), { review: { result: { version: 1, findings, ok: true } } }),
      );
      expect(client.changes[0]?.text).toBe('Nowe dane osobowe: Konta klientów');
    },
  );

  it('shows every result as unknown unless the case names this run', async () => {
    const report = await run();
    const before = caseUntil(report.id, 'before_erase');
    const of = (c: DsarCase | undefined) =>
      buildReports(input(report, { dsar: c && { case: c } })).client;
    const expectUnknown = (client: ReturnType<typeof of>) => {
      expect(client.items.length).toBeGreaterThan(0);
      for (const item of client.items)
        expect(item).toMatchObject({ status: 'to_complete', unknown: true });
      expect(client).toMatchObject({ state: 'to_complete', decisions: [], scope: { checked: [] } });
      expect(client.openTasks).toContainEqual(
        expect.objectContaining({
          owner: 'osoba techniczna',
          text: 'Zapisz w sprawie numer tego wykonania albo dołącz właściwy raport: sprawa go nie wskazuje',
        }),
      );
    };
    expectUnknown(of(addCaseEvent(before, attempt(RUN))));
    expectUnknown(of(addCaseEvent(before, attempt()))); // tried, but no run is named
    expectUnknown(of(before));
    // This run was followed by another attempt, with or without a number.
    const tried = addCaseEvent(before, attempt(report.id));
    expectUnknown(of(addCaseEvent(tried, attempt(RUN))));
    expectUnknown(of(addCaseEvent(tried, attempt())));
    expectUnknown(of(undefined));
    const same = of(addCaseEvent(addCaseEvent(before, attempt(RUN)), attempt(report.id)));
    expect(same.items[0]?.status).toBe('done');
  });

  it('closes exactly when nothing is open, in every combination', async () => {
    const good = await run();
    const changed = (change: (r: DeletionReport) => unknown): DeletionReport => {
      const copy = structuredClone(good);
      change(copy);
      return copy;
    };
    // The first one of every list is the only one that may close.
    const runs: Record<string, DeletionReport | undefined> = {
      good,
      none: undefined,
      'dry run': changed((r) => (r.dryRun = true)),
      'dry run not stated': changed((r) => Reflect.deleteProperty(r, 'dryRun')),
      failed: changed((r) => (r.status = 'failed')),
      partial: changed((r) => (r.status = 'partial')),
      'no status': changed((r) => Reflect.deleteProperty(r, 'status')),
      'no connectors': changed((r) => (r.connectors = [])),
      'no id': changed((r) => Reflect.deleteProperty(r, 'id')),
      'no date': changed((r) => Reflect.deleteProperty(r, 'startedAt')),
      'before the request': changed((r) => (r.startedAt = '2026-11-30T08:00:00Z')),
      'after the case entry': changed((r) => (r.startedAt = '2026-12-13T08:00:00Z')),
      'in the future': changed((r) => (r.startedAt = '2027-12-13T08:00:00Z')),
      'step left out': changed((r) => r.connectors[1]?.coverage?.pop()),
      'connector left out': changed((r) => r.connectors.pop()),
      'nothing reported': changed((r) => r.connectors[1]?.coverage?.splice(0)),
      'changed but skipped': changed((r) =>
        Object.assign(r.connectors[1] ?? {}, {
          status: 'skipped',
          coverage: ['transaction', 'blik_alias'].map((resource) => ({
            resource,
            state: 'executed',
            reason: 'acknowledged_by_system',
            count: 1,
          })),
        }),
      ),
    };
    const cases: (DsarCase | undefined)[] = [
      caseUntil(good.id),
      undefined,
      caseUntil(good.id, 'erase'),
      caseUntil(good.id, 'answer_person'),
      // Tried, but the case does not say which run it was.
      addCaseEvent(caseUntil(good.id, 'before_erase'), attempt()),
      // The same, given up: lawful on its own, but not together with a run nobody named.
      ended(good.id, refusedByProvider, { unnamed: true }),
      only('access'),
      only('portability', 'answer_person'),
    ];
    const proofs: ((r: DeletionReport) => ManualConfirmation[])[] = [
      (r) => confirmAll(r),
      () => [],
      (r) => [confirm(r)],
    ];
    const review = (...findings: string[]): ReportInput['review'] => ({
      result: {
        version: 1,
        ok: true,
        findings: findings.map((rule) => ({ rule, fieldId: 'users.phone', blocking: false })),
      } as never,
    });
    const reviews = [undefined, review('field-removed')];
    const labels = [input(good).labels, {}];

    let closed = 0;
    let built = 0;
    const ids: [string, DeletionReport | undefined][] = Object.entries(runs);
    for (const [name, r] of ids)
      for (const [c, dsar] of cases.entries())
        for (const [p, proof] of proofs.entries())
          for (const [v, reviewed] of reviews.entries())
            for (const [l, label] of labels.entries())
              // A demonstration overrides everything else, so once per run is enough.
              for (const demonstration of c + p + v + l === 0 ? [false, true] : [false]) {
                const { client } = buildReports(
                  input(r, {
                    confirmations: r ? proof(r) : [],
                    dsar: dsar && { case: dsar },
                    review: reviewed,
                    labels: label,
                    demonstration,
                  }),
                );
                built += 1;
                const where = JSON.stringify([name, c, p, v, l, demonstration]);
                const simulation = demonstration || r?.dryRun === true;
                // Either the whole erasure, or a case that asks only for access and stands alone.
                const mayClose =
                  (name === 'good' && c + p + v + l === 0) ||
                  (name === 'none' && c === 6 && v === 0);
                expect(client.state, where).toBe(
                  simulation ? 'simulation' : mayClose ? 'closed' : 'to_complete',
                );
                expect(client.openCount, where).toBe(client.openTasks.length);
                expect(client.openCount === 0, where).toBe(client.state === 'closed');
                expect(
                  client.openTasks.every((t) => t.text !== '' && t.owner !== ''),
                  where,
                ).toBe(true);
                if (client.state === 'closed') {
                  closed += 1;
                  expect(client.items.every((i) => i.status !== 'to_complete')).toBe(true);
                  expect(client.changes.every((x) => x.question === null)).toBe(true);
                }
              }
    expect([built, closed]).toEqual([17 * 8 * 3 * 2 * 2 + 17, 1 + 3 * 2]);
  }, 60_000);
});

describe('what the owner of a small shop reads', () => {
  const lines = { table: 'invoice_items', reason: 'kept_with_parent', parent: 'invoices' } as const;
  const labels = {
    tables: {
      users: 'Konta klientów',
      user_addresses: 'Adresy dostawy',
      invoices: 'Faktury',
      invoice_items: 'Pozycje faktur',
    },
    systems: { postgres: 'sklep' },
  };

  it('a decision stands only at the table it was made for; what hangs on it says so', async () => {
    const report = await run({ db: { uncovered: [lines] } });
    const { client } = buildReports(input(report, { labels }));
    const items = client.items.find((i) => i.label === 'Pozycje faktur');
    expect(items).toEqual({
      label: 'Pozycje faktur',
      system: 'sklep',
      status: 'kept',
      text: 'Zostają, bo należą do innych danych, które zostają: Faktury. Program nie liczył tu wpisów tej osoby.',
    });
    expect(client.decisions.map((d) => d.what)).toEqual(['Faktury (sklep)']);
    expect(client.state).toBe('closed');

    // Approved on its own, it has its own decision.
    const own = { ...invoices, resource: 'invoice_items', reference: 'ROPA: pozycje' };
    const both = buildReports(input(report, { labels, approvals: [own] })).client;
    expect(both.items.find((i) => i.label === 'Pozycje faktur')?.confirmation?.evidence).toBe(
      'ROPA: pozycje',
    );
    expect(both.decisions).toHaveLength(2);

    // Without any decision nobody is told that it is settled.
    const open = buildReports(input(report, { labels, today: '2027-02-01' })).client;
    expect(open.items.find((i) => i.label === 'Pozycje faktur')).toMatchObject({
      status: 'to_complete',
      text: 'Należą do innych danych, które zostały: Faktury. Nikt jeszcze nie zatwierdził, na jakiej podstawie.',
    });
  });

  it('nothing stands as kept and as not checked', async () => {
    const report = await run({
      db: { uncovered: [lines, { table: 'newsletter', reason: 'excluded' }] },
    });
    const { client } = buildReports(
      input(report, {
        labels: { ...labels, tables: { ...labels.tables, newsletter: 'Newsletter' } },
        approvals: [{ ...invoices, resource: 'newsletter' }],
      }),
    );
    const kept = client.items.filter((i) => i.status === 'kept').map((i) => i.label);
    expect(kept).toEqual(['Faktury', 'Pozycje faktur', 'Newsletter']);
    for (const label of kept) expect(client.scope.notChecked.join('\n')).not.toContain(label);
    // Nobody counted there, and the line itself says it.
    expect(client.items.find((i) => i.label === 'Newsletter')?.text).toContain('nie liczył');
    expect(client.items.find((i) => i.label === 'Faktury')?.text).not.toContain('nie liczył');
  });

  it('words of a decision are a reason, not a proof', async () => {
    const report = await run();
    const html = renderClientReportHtml(buildReports(input(report)).client);
    const row = (label: string) =>
      html.split('<tr').find((r) => r.includes(`<b>${label}</b>`)) ?? '';
    expect(row('Faktury')).toContain('Uzasadnienie:');
    expect(row('Faktury')).not.toContain('Dowód:');
    expect(row('Transakcje')).toContain('Dowód:');
  });

  const http = (over: Partial<ConstructorParameters<typeof HttpError>[0]>) =>
    new HttpError({ connector: 'przelewy24', operation: 'DELETE /x', attempts: 3, ...over });

  it('an error of the service: its number, and what is really known about the data', async () => {
    const said = async (error: Error) => {
      const report = await run({ fails: error });
      const { client, technical } = buildReports(input(report, { confirmations: [] }));
      return {
        text: client.items.at(-1)?.text,
        tasks: client.openTasks.map((t) => t.text),
        error: technical.connectors[1]?.error,
      };
    };
    const broken = await said(http({ status: 500, code: 'internal', outcome: 'unknown' }));
    expect(broken.text).toBe(
      'Usługa odpowiedziała błędem 500. Polecenie mogła mimo to wykonać, więc nie wiadomo, czy dane tej osoby jeszcze tam są.',
    );
    expect(broken.error).toBe('HTTP 500, kod: internal, prób: 3, polecenie mogło zostać wykonane');
    const first = broken.tasks.findIndex((t) => t.startsWith('Najpierw sprawdź w panelu usługi'));
    const then = broken.tasks.findIndex((t) => t.startsWith('Dopiero potem'));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(then).toBeGreaterThan(first);

    const refused = await said(http({ status: 403, attempts: 1, outcome: 'not_done' }));
    expect(refused.text).toBe(
      'Usługa odmówiła (błąd 403). Tego polecenia nie wykonała, więc dane, których dotyczyło, zostały.',
    );
    expect(refused.error).toBe('HTTP 403, prób: 1, polecenia nie wykonano');
    expect(refused.tasks.join()).not.toContain('Najpierw sprawdź');

    const unread = await said(http({ status: 503 }));
    expect(unread.text).toBe(
      'Usługa odpowiedziała błędem 503 przy odczycie danych. Nie wiadomo, co tam jest. Sam odczyt niczego nie zmienił.',
    );
    expect(unread.error).toBe('HTTP 503, prób: 3');

    // A lost answer stays a lost answer.
    const lost = await said(http({ reason: 'network error', outcome: 'unknown' }));
    expect(lost.text).toBe(
      'Odpowiedź usługi zaginęła. Polecenie mogło zostać wykonane, więc nie wiadomo, czy dane tej osoby jeszcze tam są.',
    );
    const unproved = await said(
      http({ status: 200, code: 'change_not_proved', outcome: 'unknown' }),
    );
    expect(unproved.text).toBe(
      'Usługa odpowiedziała, ale jej odpowiedź nie potwierdza zmiany. Nie wiadomo, czy dane tej osoby jeszcze tam są.',
    );
  });

  it('the appendix shows the error on its page, and leaves out what could be a value', async () => {
    const failed = await run({ fails: http({ status: 500, outcome: 'unknown' }) });
    const page = (r: DeletionReport) =>
      renderTechnicalAppendixHtml(buildReports(input(r, { confirmations: [] })).technical);
    expect(page(failed)).toContain('HTTP 500, prób: 3');
    expect(page(await run())).not.toContain('<th scope="col">Błąd</th>');
    const edited = structuredClone(failed);
    Object.assign(edited.connectors[1]?.error ?? {}, {
      status: 'ewa@example.test',
      code: 'ewa@example.test',
      attempts: '<b>',
      message: 'ewa@example.test',
    });
    expect(page(edited)).not.toContain('ewa@example');
    expect(JSON.stringify(buildReports(input(edited, { confirmations: [] })))).not.toContain(
      'ewa@example',
    );
    // A short code may still be a key or the number of a customer at the service.
    for (const code of ['sk_live_51HxAbCdEf', 'cus_9s8D7fK2Lm']) {
      const keyed = structuredClone(failed);
      Object.assign(keyed.connectors[1]?.error ?? {}, { code });
      const built = buildReports(input(keyed, { confirmations: [] }));
      expect(built.technical.connectors[1]?.error, code).toBe(
        'HTTP 500, prób: 3, polecenie mogło zostać wykonane',
      );
      expect(page(keyed) + JSON.stringify(built), code).not.toContain(code);
    }
  });

  it('after somebody looked at the service nobody is told to repeat the run', async () => {
    const report = await run({ fails: http({ status: 500, outcome: 'unknown' }) });
    const looked = [confirm(report, { resource: '*' })];
    const { client } = buildReports(input(report, { confirmations: looked }));
    expect(client.openTasks).toEqual([]);
    expect(client.state).toBe('closed');
  });

  it('says in plain words that the connection was checked only against a stand-in', async () => {
    const done = { state: 'executed', reason: 'acknowledged_by_system', count: 1 } as const;
    const report = await run();
    Object.assign(report.connectors[1] ?? {}, {
      coverage: [
        { resource: 'transaction', ...done },
        { resource: 'blik_alias', ...done },
      ],
    });
    Reflect.deleteProperty(report, 'request');
    const says = (r: DeletionReport) =>
      buildReports(input(r, { confirmations: [] })).client.scope.notChecked.filter((l) =>
        l.includes('prawdziwym koncie'),
      );
    expect(says(report)).toEqual([
      'Przelewy24: połączenie programu z tą usługą sprawdzono dotąd najwyżej na atrapie, czyli programie, który ją udaje, nie na prawdziwym koncie. Zajrzyj do panelu usługi i sprawdź, czy wynik z tego raportu się zgadza',
    ]);
    // What a person did at the provider does not hang on our connection.
    expect(says(await run())).toEqual([]);
  });

  it('a case that says "closable" for an open run: the run decides and the contradiction is named', async () => {
    const report = await run();
    const { client } = buildReports(input(report, { confirmations: [] }));
    expect(client.results).toEqual([
      {
        right: 'Prawo do usunięcia danych',
        result: 'w toku',
        fulfilled: false,
        reason: 'sprawa mówi, że wykonano, ale raport z wykonania i decyzje tego nie potwierdzają',
      },
    ]);
    // The steps that the run left open are the tasks, not a riddle beside them.
    expect(client.openTasks).toHaveLength(2);
    expect(renderClientReportHtml(client)).not.toContain('<b>wykonano</b>');
    // Nobody can check it without the run.
    const alone = buildReports(input(undefined, { dsar: { case: caseUntil(report.id) } })).client
      .results[0];
    expect(alone).toMatchObject({
      fulfilled: false,
      reason: 'tak mówi sprawa; raportu z wykonania nie dołączono, więc tego nie sprawdzono',
    });
    expect(buildReports(input(report)).client.results[0]).toMatchObject({
      result: 'wykonano',
      fulfilled: true,
      reason: null,
    });
  });
});

describe('a case that ended without the work', () => {
  it('is closed, says what was not done and never looks fulfilled', async () => {
    const report = await run();
    const dsar = { project: 'sklep', case: ended(report.id, refusedByProvider) };
    const { client } = buildReports(input(report, { dsar, confirmations: [] }));
    expect(client).toMatchObject({ state: 'closed_unfulfilled', openCount: 0 });
    expect(client.results).toEqual([
      {
        right: 'Prawo do usunięcia danych',
        result: 'wykonano częściowo',
        fulfilled: false,
        reason: 'dostawca odmówił wykonania',
      },
    ]);
    expect(client.items.map((i) => [i.label, i.status])).toEqual([
      ['Konta klientów', 'done'],
      ['Adresy dostawy', 'done'],
      ['Faktury', 'kept'],
      ['Transakcje', 'not_done'],
      ['Aliasy BLIK', 'not_done'],
    ]);
    expect(client.items.at(-1)?.text).toBe(
      'Nie wykonano: dostawca odmówił wykonania. Dane mogły pozostać w systemie.',
    );
    const html = renderClientReportHtml(client);
    expect(html).toContain('Zamknięte, nie wykonano w całości');
    expect(html).not.toContain('Każda pozycja jest wykonana');
  });

  it('a run that failed for good is a result, not a task', async () => {
    const report = await run();
    report.status = 'failed';
    for (const c of report.connectors) {
      c.status = 'failed';
      delete c.coverage;
      delete c.database;
    }
    // The saved summary names the steps that the failed connectors did not reach.
    for (const key of ['request', 'planned']) Reflect.deleteProperty(report, key);
    const noEffect: Ending = { outcome: 'not_carried_out', cause: 'no_effect', partly: false };
    const dsar = { case: ended(report.id, noEffect) };
    const { client } = buildReports(input(report, { dsar, confirmations: [] }));
    expect(client).toMatchObject({
      state: 'closed_unfulfilled',
      results: [{ result: 'nie wykonano', reason: 'próba nie przyniosła skutku' }],
    });
    expect(client.items.map((i) => i.status)).toEqual(['not_done', 'not_done']);
  });

  it('never shows something done next to "no effect"', async () => {
    const report = await run(); // the database part of it succeeded
    const noEffect: Ending = { outcome: 'not_carried_out', cause: 'no_effect', partly: false };
    const dsar = { case: ended(report.id, noEffect) };
    const { client } = buildReports(input(report, { dsar, confirmations: [] }));
    expect(client.state).toBe('to_complete');
    expect(client.items.map((i) => i.status)).not.toContain('done');
    expect(client.openTasks.map((t) => t.text)).toEqual([
      'Wyjaśnij rozbieżność: według sprawy niczego nie zmieniono, a raport z wykonania pokazuje zmiany',
    ]);
  });

  it('an attempt without a run number does not vouch for any report', async () => {
    const report = await run();
    const dsar = { case: ended(report.id, refusedByProvider, { unnamed: true }) };
    const { client } = buildReports(input(report, { dsar, confirmations: [] }));
    expect(client.state).toBe('to_complete');
    for (const i of client.items) expect(i).toMatchObject({ status: 'to_complete', unknown: true });
  });

  it('still asks for decisions, for gaps in the report and about contradictions', async () => {
    const report = await run();
    const dsar = { case: ended(report.id, refusedByProvider) };
    const state = (over: Partial<ReportInput>, r = report) => {
      const { client } = buildReports(input(r, { dsar, confirmations: [], ...over }));
      return [client.state, client.openTasks.map((t) => t.text).join('; ')];
    };
    // Nobody approved keeping the invoices on that day.
    expect(state({ today: '2027-02-01' })).toEqual([
      'to_complete',
      expect.stringContaining('na jakiej podstawie dane zostają'),
    ]);
    const gap = structuredClone(report);
    gap.connectors[1]?.coverage?.pop();
    expect(state({}, gap)[1]).toContain('raport nic nie mówi o tym kroku: Aliasy BLIK');
    expect(state({ confirmations: confirmAll(report) })[1]).toContain('nie pokazuje braków');
    expect(state({ deletion: undefined })[1]).toContain('Dołącz raport z wykonania');
    const other = await run();
    expect(() => state({}, other)).not.toThrow();
    expect(state({}, other)[0]).toBe('to_complete');
  });

  it('a refused erasure needs no run, and a run then contradicts the case', async () => {
    const refused = { case: ended(undefined, {}, { decide: 'refused' }) };
    const { client } = buildReports(input(undefined, { dsar: refused }));
    expect(client).toMatchObject({
      state: 'closed_unfulfilled',
      results: [{ result: 'odmówiono', fulfilled: false, reason: null }],
    });
    const both = buildReports(input(await run(), { dsar: refused })).client;
    expect(both.state).toBe('to_complete');
    expect(both.openTasks.map((t) => t.text).join()).toContain('a sprawa go nie przewiduje');
  });

  it('gives the result of every right', async () => {
    const report = await run();
    const dsar = { case: ended(report.id, refusedByProvider, { rights: ['access', 'erasure'] }) };
    const { client } = buildReports(input(report, { dsar, confirmations: [] }));
    expect(client.results.map((r) => [r.right, r.result, r.fulfilled])).toEqual([
      ['Prawo dostępu do danych', 'wykonano', true],
      ['Prawo do usunięcia danych', 'wykonano częściowo', false],
    ]);
    expect(client.state).toBe('closed_unfulfilled');
  });

  it('follows a decision that was reopened, not the entry it replaced', async () => {
    const report = await run();
    // Refused on 5 December, looked at again before the person was answered, then carried out.
    const refused = ended(
      undefined,
      {},
      { decide: 'refused', on: '2026-12-05', stop: 'answer_person' },
    );
    const reopened = addCaseEvent(refused, {
      type: 'step_reopened',
      ...entry,
      reason: 'nowe informacje w zgłoszeniu',
      evidence: 'zgłoszenie 8',
      at: '2026-12-06T10:00:00+01:00',
      step: 'decide_erasure',
    });
    const closure = { decision: 'closable' as const, canConfirm: true };
    const settledBy = (reportId: string) =>
      ended(reportId, { closure: { ...closure, reportId } }, { from: reopened });
    const { client } = buildReports(input(report, { dsar: { case: settledBy(report.id) } }));
    // The older entry is from before the run and says "not needed"; neither may count any more.
    expect(client).toMatchObject({
      state: 'closed',
      openTasks: [],
      results: [{ result: 'wykonano', fulfilled: true }],
    });
    // The entry that counts still ties the case to one run.
    expect(() => buildReports(input(report, { dsar: { case: settledBy(RUN) } }))).toThrow(
      /erasure recorded in the case belongs to another/,
    );
  });

  it('a new case after the final answer does not take over the run of the old one', async () => {
    const report = await run();
    const old = ended(report.id, refusedByProvider);
    expect(() =>
      addCaseEvent(old, {
        type: 'step_reopened',
        ...entry,
        reason: 'nowe informacje w zgłoszeniu',
        evidence: 'zgłoszenie 8',
        at: '2026-12-13T10:00:00+01:00',
        step: 'decide_erasure',
      }),
    ).toThrow(/new case/);
    const next = openCase('DSR-2026-020', {
      ...entry,
      at: '2026-12-14T10:00:00+01:00',
      receivedAt: '2026-12-14T09:00:00+01:00',
      rights: ['erasure'],
    });
    const over = { caseNumber: next.id, dsar: { case: next } };
    const { client } = buildReports(input(report, over));
    expect(client).toMatchObject({ state: 'to_complete', results: [{ result: 'w toku' }] });
    expect(client.openTasks.map((t) => t.text).join()).toContain('Wyjaśnij daty');
    const deletion = { caseNumber: 'DSR-2026-014', report };
    expect(() => buildReports(input(report, { ...over, deletion }))).toThrow(/another project/);
  });

  it('an interim answer is shown, but does not meet the deadline', async () => {
    const report = await run();
    const attempted = addCaseEvent(ended(undefined, {}, { stop: 'erase' }), {
      ...entry,
      type: 'step_attempted',
      at: '2026-12-12T10:00:00+01:00',
      step: 'erase',
      closure: { reportId: report.id, decision: 'open', canConfirm: false },
    });
    const waiting = addCaseEvent(attempted, {
      ...entry,
      type: 'interim_answer',
      evidence: 'zgłoszenie 2026/14',
      at: '2026-12-13T10:00:00+01:00',
      sentAt: '2026-12-13T09:00:00+01:00',
      promised: '2027-01-20',
      waitingFor: 'odpowiedź dostawcy płatności',
    });
    const on = (today: string) => {
      const built = buildReports(input(report, { dsar: { case: waiting }, today }));
      return { ...built, html: renderClientReportHtml(built.client) };
    };
    const before = on(TODAY);
    expect(before.client).toMatchObject({
      state: 'to_complete',
      interim: { promised: '2027-01-20', promisePassed: false },
      nextDate: { on: '2026-12-31' },
    });
    expect(before.html).toContain('rozstrzyga prawnik');
    expect(before.html).toContain('Obiecany termin odpowiedzi końcowej: 20 stycznia 2027');
    expect(before.html).not.toContain('odpowiedź dostawcy płatności');

    const late = on('2027-01-21');
    expect(late.client.nextDate).toEqual({
      on: '2027-01-04',
      meaning:
        'Termin odpowiedzi osobie już minął i prawo nie daje więcej czasu. Trzeba odpowiedzieć bez zbędnej zwłoki.',
    });
    expect(late.html).toContain('nie został dotrzymany');
    expect(late.technical.interim?.sourceUrl).toMatch(/^https:/);
    expect(renderTechnicalAppendixHtml(late.technical)).toContain('Odpowiedź tymczasowa');
    expect(buildReports(input(report)).client.interim).toBeNull();
  });
});

describe('a case without an erasure', () => {
  it.each<Right>(['access', 'portability', 'rectification', 'restriction', 'objection'])(
    '%s closes on the case alone',
    (right) => {
      const { client } = buildReports(input(undefined, { dsar: { case: only(right) } }));
      expect(client).toMatchObject({
        state: 'closed',
        openTasks: [],
        items: [],
        erasureRequested: false,
        results: [{ result: 'wykonano', fulfilled: true }],
      });
      const html = renderClientReportHtml(client);
      expect(html).toContain('Usunięcie danych nie było częścią tego wniosku');
      expect(html + JSON.stringify(client)).not.toContain('Dołącz raport z wykonania');
    },
  );

  it('stays open while the case is, and asks only for what the case needs', () => {
    const dsar = { case: only('access', 'answer_person') };
    const { client } = buildReports(input(undefined, { dsar }));
    expect(client.state).toBe('to_complete');
    expect(client.openTasks.every((t) => t.text.startsWith('Sprawa: '))).toBe(true);
  });

  it('does not take over a deletion report that is there all the same', async () => {
    const { client } = buildReports(input(await run(), { dsar: { case: only('access') } }));
    expect(client.state).toBe('to_complete');
    for (const i of client.items) expect(i).toMatchObject({ status: 'to_complete', unknown: true });
    expect(renderClientReportHtml(client)).toContain('Nie wiadomo, czy to wykonano');
  });

  it('still needs the report when an erasure was asked for', async () => {
    const report = await run();
    const dsar = { case: caseUntil(report.id) };
    const { client } = buildReports(input(undefined, { dsar }));
    expect(client.openTasks.map((t) => t.text)).toEqual([
      'Dołącz raport z wykonania wniosku w systemach',
    ]);
  });
});

describe('a table missing from the report', () => {
  const asFile = (report: DeletionReport, summary: boolean, tables: string[]): DeletionReport => {
    const copy = structuredClone(report);
    const db = copy.connectors[0];
    if (db) {
      delete db.database;
      db.coverage = tables.map((resource) =>
        resource === 'invoices'
          ? { resource, state: 'retained', reason: 'kept_by_rule', count: 7 }
          : { resource, state: 'executed', reason: 'acknowledged_by_system', count: 1 },
      );
    }
    // Both were added together: a report with one of them and not the other was cut.
    if (!summary) for (const key of ['request', 'planned']) Reflect.deleteProperty(copy, key);
    return copy;
  };
  const all = ['users', 'user_addresses', 'invoices'];
  const of = (r: DeletionReport, over: Partial<ReportInput> = {}) =>
    buildReports(input(r, { approvals: [invoices], ...over })).client;

  it('is noticed by the summary of the run, or else by the data map', async () => {
    const report = await run();
    const cut = ['users', 'user_addresses'];
    expect(of(asFile(report, true, cut)).state).toBe('to_complete');
    // Names in the code differ from names in the database.
    const mapTables = ['User', 'UserAddress', 'Invoice'];
    expect(of(asFile(report, false, all), { mapTables }).state).toBe('closed');
    const client = of(asFile(report, false, cut), { mapTables });
    expect(client.state).toBe('to_complete');
    expect(client.openTasks[0]?.text).toContain('raport nic nie mówi o tych danych');
    expect(JSON.stringify(client)).not.toContain('Invoice');
  });

  it('keeps the schema: a table of another schema is another table', async () => {
    const file = asFile(await run(), false, all);
    const state = (...mapTables: string[]) => of(file, { mapTables }).state;
    expect(state('public.users')).toBe('closed');
    expect(state('users', 'archive.users')).toBe('to_complete');
    expect(state('archive.users')).toBe('to_complete');
    const both = asFile(await run(), false, [...all, 'archive.users']);
    const tables = { ...input(file).labels?.tables, 'archive.users': 'Dawne konta' };
    const over = { mapTables: ['users', 'archive.users'], labels: { tables } };
    expect(of(both, over).state).toBe('closed');
  });

  it('is noticed by the database part of the same report', async () => {
    const report = asFile(await run(), false, ['users', 'user_addresses', 'invoices']);
    const db = report.connectors[0];
    if (db)
      db.database = { steps: [], uncovered: [{ table: 'notatki', reason: 'excluded' }] } as never;
    const client = of(report);
    expect(client.state).toBe('to_complete');
    expect(client.openTasks[0]?.text).toContain('Dane w bazie, pozycja 1');
  });
});

describe('report folder', () => {
  const meta: ReportMeta = {
    project: 'sklep',
    caseNumber: 'DSR-2026-014',
    runId: 'run-1',
    simulation: false,
  };
  const technical = (over: object = {}): string =>
    JSON.stringify({ version: 1, kind: 'technical', ...meta, ...over });
  const files = [
    { path: 'zalacznik/techniczny.json', content: technical() },
    { path: 'raport.html', content: '<p>żółć</p>' },
  ];
  let base: string;
  let dir: string;
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'stonekeep-report-'));
    dir = join(base, 'raport');
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const manifestPath = (): string => join(dir, MANIFEST_FILENAME);
  /** What somebody with access to the folder can do: change the manifest to match. */
  const rewriteManifest = (change: (m: ReportManifest) => unknown): void => {
    const m = JSON.parse(readFileSync(manifestPath(), 'utf8')) as ReportManifest;
    writeFileSync(manifestPath(), JSON.stringify(change(m) ?? m));
  };

  it('writes files in a stable order and verifies them', () => {
    const first = writeReportFolder(dir, files, meta);
    const second = writeReportFolder(join(base, 'b'), [...files].reverse(), meta);
    expect(second.manifestSha256).toBe(first.manifestSha256);
    expect(first.manifest.files.map((f) => f.path)).toEqual([
      'raport.html',
      'zalacznik/techniczny.json',
    ]);
    expect(first.manifest.files[0]?.size).toBe(Buffer.byteLength('<p>żółć</p>'));
    expect(verifyReportFolder(dir)).toMatchObject({
      ok: true,
      problems: [],
      manifestSha256: first.manifestSha256,
    });
    expect(readdirSync(base).sort()).toEqual(['b', 'raport']); // no temporary folder is left
  });

  it('uses an empty folder and never an occupied one', () => {
    mkdirSync(dir);
    writeReportFolder(dir, files, meta);
    const before = readFileSync(manifestPath(), 'utf8');
    expect(() => writeReportFolder(dir, files, meta)).toThrow(/new or empty/);
    expect(readFileSync(manifestPath(), 'utf8')).toBe(before);
    writeFileSync(join(base, 'plik'), '');
    expect(() => writeReportFolder(join(base, 'plik'), files, meta)).toThrow(/new or empty/);
  });

  it('refuses unsafe, repeated and foreign files before writing', () => {
    const bad = [
      ...['../x', '/x', 'C:/x', 'C:x', 'a\\b', 'a//b', './a', 'a/..', '', 'a.', 'NUL.txt'],
      ...['raport.html:ukryte', 'manifest.json', 'MANIFEST.json', 'manifest.json/x'],
    ];
    for (const path of bad)
      expect(() => writeReportFolder(dir, [{ path, content: '' }], meta), path).toThrow(/Nothing/);
    const twice = ['a.html', 'A.html'].map((path) => ({ path, content: '' }));
    expect(() => writeReportFolder(dir, twice, meta)).toThrow(/same path/);
    const foreign = [{ path: 't.json', content: technical({ project: 'inny' }) }];
    expect(() => writeReportFolder(dir, foreign, meta)).toThrow(/another project/);
    expect(existsSync(dir)).toBe(false);
  });

  it('finds a changed, a missing and an extra file', () => {
    writeReportFolder(dir, files, meta);
    writeFileSync(join(dir, 'raport.html'), '<p>zolc____</p>'); // same size
    unlinkSync(join(dir, 'zalacznik', 'techniczny.json'));
    writeFileSync(join(dir, 'zalacznik', 'nowy.txt'), 'x');
    mkdirSync(join(dir, 'pusty'));
    expect(verifyReportFolder(dir)).toMatchObject({
      ok: false,
      problems: [
        { code: 'changed_file', path: 'raport.html' },
        { code: 'missing_file', path: 'zalacznik/techniczny.json' },
        { code: 'extra_file', path: 'pusty/' },
        { code: 'extra_file', path: 'zalacznik/nowy.txt' },
      ],
    });
  });

  it('sees a file replaced together with the manifest only with the sum kept outside', () => {
    const { manifestSha256 } = writeReportFolder(dir, files, meta);
    const copy = join(base, 'podmiana');
    writeReportFolder(copy, [{ path: 'raport.html', content: '<p>inna treść</p>' }], meta);
    rmSync(dir, { recursive: true });
    mkdirSync(dir);
    for (const f of readdirSync(copy)) writeFileSync(join(dir, f), readFileSync(join(copy, f)));

    const blind = verifyReportFolder(dir);
    expect(blind.ok).toBe(true); // that is the limit, and the result says so
    expect(blind.limitsPl.join(' ')).toMatch(/nie wykryje.*poza tym folderem.*kto przygotował/s);

    const checked = verifyReportFolder(dir, { expectedManifestSha256: manifestSha256 });
    expect(checked).toMatchObject({
      ok: false,
      problems: [{ code: 'changed_file', path: 'manifest.json' }],
    });
    expect(checked.limitsPl.join(' ')).toContain('dostawca usunął dane');
    expect(() => verifyReportFolder(dir, { expectedManifestSha256: '' })).toThrow(/64/);
  });

  it('accepts the sum as people paste it', () => {
    const { manifestSha256 } = writeReportFolder(dir, files, meta);
    const expectedManifestSha256 = ` SHA-256: ${manifestSha256.toUpperCase()}\n`;
    expect(verifyReportFolder(dir, { expectedManifestSha256 }).ok).toBe(true);
  });

  it('does not open unsafe paths from the manifest', () => {
    writeFileSync(join(base, 'obcy.txt'), 'x');
    for (const path of ['../obcy.txt', join(base, 'obcy.txt'), 'C:/obcy.txt', 'a\\..\\b', '/etc']) {
      rmSync(dir, { recursive: true, force: true });
      writeReportFolder(dir, files, meta);
      rewriteManifest((m) => void m.files.push({ path, size: 1, sha256: 'a'.repeat(64) }));
      expect(verifyReportFolder(dir).problems).toEqual([{ code: 'unsafe_path', path }]);
    }
  });

  it('does not follow a link or a junction', () => {
    writeReportFolder(dir, files, meta);
    const outside = join(base, 'poza');
    mkdirSync(outside);
    writeFileSync(join(outside, 'techniczny.json'), technical());
    rmSync(join(dir, 'zalacznik'), { recursive: true });
    symlinkSync(outside, join(dir, 'zalacznik'), 'junction');
    const { problems } = verifyReportFolder(dir);
    expect(problems).toContainEqual({ code: 'unsafe_path', path: 'zalacznik' });
    expect(problems).toContainEqual({ code: 'missing_file', path: 'zalacznik/techniczny.json' });

    symlinkSync(dir, join(base, 'skrot'), 'junction');
    expect(verifyReportFolder(join(base, 'skrot')).problems).toEqual([
      { code: 'unsafe_path', path: '.' },
    ]);
  });

  it('reports repeated entries, unknown versions and broken manifests', () => {
    const codes = (change: (m: ReportManifest) => unknown): string[] => {
      rmSync(dir, { recursive: true, force: true });
      writeReportFolder(dir, files, meta);
      rewriteManifest(change);
      return verifyReportFolder(dir).problems.map((p) => p.code);
    };
    expect(codes((m) => ({ ...m, files: [...m.files, ...m.files] }))).toEqual(['invalid_manifest']);
    expect(codes((m) => ({ ...m, version: 2 }))).toEqual(['unsupported_version']);
    expect(codes((m) => ({ ...m, files: [] }))).toEqual(['invalid_manifest']);
    expect(codes(() => [1])).toEqual(['invalid_manifest']);
    writeFileSync(manifestPath(), '{');
    expect(verifyReportFolder(dir).problems).toEqual([{ code: 'invalid_manifest' }]);
    unlinkSync(manifestPath());
    expect(verifyReportFolder(dir)).toMatchObject({
      manifestSha256: null,
      problems: [{ code: 'missing_file', path: 'manifest.json' }],
    });
  });

  it('finds files of another project, case or run', () => {
    const codes = (over: object): string[] => {
      rmSync(dir, { recursive: true, force: true });
      writeReportFolder(dir, files, meta);
      writeFileSync(join(dir, 'zalacznik', 'techniczny.json'), technical(over));
      return verifyReportFolder(dir).problems.map((p) => p.code);
    };
    expect(codes({ project: 'inny' })).toEqual(['changed_file', 'mixed_projects']);
    expect(codes({ caseNumber: 'DSR-2026-015' })).toEqual(['changed_file', 'mixed_reports']);
    expect(codes({ runId: 'run-2' })).toEqual(['changed_file', 'mixed_reports']);
    expect(codes({ version: 2 })).toEqual(['changed_file', 'unsupported_version']);

    // The manifest itself moved to another case.
    rmSync(dir, { recursive: true, force: true });
    writeReportFolder(dir, files, meta);
    rewriteManifest((m) => ({ ...m, caseNumber: 'DSR-2026-015' }));
    expect(verifyReportFolder(dir).problems).toEqual([{ code: 'mixed_reports' }]);
  });

  it('stores the models built for one request together', async () => {
    const report = await run();
    const { client, technical: appendix } = buildReports(input(report));
    const models = [
      { path: 'raport.json', content: JSON.stringify(client) },
      { path: 'zalacznik.json', content: JSON.stringify(appendix) },
    ];
    writeReportFolder(dir, models, { ...meta, runId: report.id });
    expect(verifyReportFolder(dir).ok).toBe(true);
  });
});

describe('withoutBrackets: the provider term in brackets is dropped, in linear time', () => {
  it('removes each bracket with the spaces before it', () => {
    expect(withoutBrackets('Zamówienia (orders)')).toBe('Zamówienia');
    expect(withoutBrackets('A  (x) B   (y)')).toBe('A B');
    expect(withoutBrackets('A (x)  (y) B')).toBe('A B');
    expect(withoutBrackets('Bez nawiasu')).toBe('Bez nawiasu');
    expect(withoutBrackets('Otwarty (nawias')).toBe('Otwarty (nawias');
    expect(withoutBrackets('A (b(c) d')).toBe('A d');
    expect(withoutBrackets(undefined)).toBeUndefined();
  });

  it.each([
    ['spaces then a letter', `${' '.repeat(80_000)}x`],
    ['opening brackets, no closing one', '('.repeat(80_000)],
    ['spaces and opening brackets', ' ('.repeat(40_000)],
  ])('does not slow down on %s', (_, label) => {
    const started = performance.now();
    withoutBrackets(label);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
