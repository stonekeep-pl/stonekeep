/** A saved report with parts cut out must not pass as a whole one, or as one of an older version. */
import { describe, expect, it } from 'vitest';
import {
  assessRequest,
  runDeletion,
  type AssessableReport,
  type DatabaseConnector,
  type RequestAssessment,
  type SaasConnector,
} from '../src/index.js';

const database: DatabaseConnector = {
  lookupSubject: () => Promise.resolve({ email: 'synthetic@example.test' }),
  delete: (_subject, mode, { dryRun = true }) =>
    Promise.resolve({
      operation: 'delete',
      mode,
      dryRun,
      steps: [{ table: 'users', action: 'delete', rows: 1, columns: [] }],
      totalRows: 1,
      skipped: [],
      subjectFound: true,
      uncovered: [],
    }),
};
const provider = (works: boolean): SaasConnector => ({
  name: 'stripe',
  type: 'stripe',
  identityColumns: { email: 'email' },
  verifyCredentials: () => Promise.resolve(),
  account: () => Promise.resolve({ id: 'acct_1' }),
  erase: () =>
    works
      ? Promise.resolve({
          status: 'succeeded',
          steps: [],
          retained: [],
          coverage: [
            { resource: 'customer', state: 'executed', reason: 'acknowledged_by_system', count: 1 },
          ],
        })
      : Promise.reject(new Error('down')),
});

type Saved = Record<string, unknown> & {
  connectors: Record<string, unknown>[];
  request: Record<string, unknown>;
};
async function saved(works: boolean): Promise<Saved> {
  const report = await runDeletion({
    database,
    saas: [provider(works)],
    subject: '1',
    mode: 'delete',
    dryRun: false,
    acceptedAccounts: { stripe: 'acct_1' },
  });
  return JSON.parse(JSON.stringify(report)) as Saved;
}
const judge = (r: object): RequestAssessment =>
  assessRequest(r as AssessableReport, { savedFile: true });
const codes = (r: object): string[] => (judge(r).problems ?? []).map((p) => p.code);

describe('a saved report', () => {
  it('as it was written: closable, and with a failed provider open without any problem', async () => {
    expect(judge(await saved(true))).toMatchObject({ decision: 'closable' });
    const failed = judge(await saved(false));
    expect(failed.decision).toBe('open');
    expect(failed.problems).toBeUndefined();
  });

  it('the attack: the failed system and four fields are gone', async () => {
    const r = await saved(false);
    r.connectors.splice(1, 1);
    for (const field of ['planned', 'request', 'operation']) Reflect.deleteProperty(r, field);
    expect(codes(r)).toEqual(['assessment_missing']);
    expect(judge(r).canConfirm).toBe(false);
    // One more field each time: something newer than 0.9.0 is still left.
    delete r.id;
    expect(codes(r)).toEqual(['assessment_missing']);
    for (const field of ['plan', 'stopped', 'retention']) Reflect.deleteProperty(r, field);
    const db = r.connectors[0]?.database as Record<string, unknown>;
    expect(codes(r)).toEqual(['assessment_missing']);
    // Nothing newer is left: it looks like 0.9.0, which cannot be checked.
    for (const field of ['uncovered', 'subjectFound']) Reflect.deleteProperty(db, field);
    expect(codes(r)).toEqual(['older_format']);
    expect(judge(r).canConfirm).toBe(false);
  });

  it('no confirmation settles an older format', () => {
    const old = {
      operation: 'delete',
      mode: 'delete',
      dryRun: false,
      status: 'completed',
      startedAt: '2026-05-01T10:00:00.000Z',
      finishedAt: '2026-05-01T10:00:01.000Z',
      connectors: [
        {
          connector: 'postgres',
          type: 'postgres',
          status: 'succeeded',
          database: { operation: 'delete', mode: 'delete', dryRun: false, steps: [], skipped: [] },
        },
      ],
      hints: [],
    };
    const a = judge(old);
    expect(a.problems).toEqual([{ code: 'older_format' }]);
    expect(a.nextActions[0]).toMatchObject({ cause: 'older_format' });
    expect(a.decision).toBe('open');
    expect(a.resources.length).toBeGreaterThan(0); // still readable
  });

  it.each<[string, (r: Saved) => void]>([
    ['no list of planned systems', (r) => delete r.planned],
    ['no id', (r) => delete r.id],
    ['another operation', (r) => (r.operation = 'export')],
    ['a later version of the assessment', (r) => (r.request.version = 2)],
    ['an assessment without resources', (r) => delete r.request.resources],
    ['an assessment that is a word', (r) => Object.assign(r, { request: 'closable' })],
  ])('%s: refused as an unknown structure', async (_name, change) => {
    const r = await saved(true);
    change(r);
    expect(codes(r)).toContain('unknown_format');
    expect(judge(r).canConfirm).toBe(false);
  });
});
