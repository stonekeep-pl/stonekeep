/**
 * Deletion that stops half way, from the first lookup to the assessment of the request: the real
 * engine on Postgres (PGlite when there is no server), the real journal and vault, and one mock
 * provider. The mock shows what Stonekeep does with an answer, not how any provider behaves.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assessRequest, type AssessableReport } from '../../../connectors/src/coverage.js';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import {
  FileIdentityVault,
  ProtectedIdentity,
  RecoveryJournal,
  approvedRefs,
  databaseExecutor,
  newOperationId,
  planHash,
  reconcile,
  runOperation,
  type OperationPlan,
  type RunResult,
  type StepExecutor,
} from '../../src/recovery/index.js';
import { ACCOUNT, MockProvider, type Failure } from '../recovery-fakes.js';
import { CONNECTOR_YAML, loadFixture, sql, startHarness, type PgHarness } from './harness.js';

const HOUR = 3_600_000;
const SCOPE = { client: 'acme', project: 'shop' };
const CUSTOMER = 'cus_SyntheticFlow01';
const root = mkdtempSync(join(tmpdir(), 'stonekeep-flow-'));
const journals: RecoveryJournal[] = [];
let harness: PgHarness;

beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  for (const j of journals) j.close();
  await harness.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** The journal knows steps, not records, so a finished step says nothing about coverage. */
const reportOf = (r: RunResult, startedAt: string): AssessableReport => ({
  id: r.operationId,
  startedAt,
  dryRun: false,
  connectors: r.steps.map((s) => ({
    connector: s.step,
    type: s.step,
    status: s.state === 'succeeded' ? 'succeeded' : 'failed',
  })),
});

describe('a deletion interrupted after the database COMMIT', () => {
  it.each<{ lost: Failure; after: string; calls: number }>([
    // The provider had acted: the probe finds nothing and the call is not repeated.
    { lost: 'timeout_after_effect', after: 'succeeded', calls: 1 },
    // It had not: the probe still finds the person, and the approved run repeats the call once.
    { lost: 'refused', after: 'failed_no_effect', calls: 2 },
  ])(
    'answer lost ($lost): resumed without the database row',
    async ({ lost, after, calls }) => {
      const url = await harness.newDatabase();
      await loadFixture(url);
      const { pii } = loadEngineContext(CONNECTOR_YAML);
      const { config } = parseConnectorConfig(readFileSync(CONNECTOR_YAML, 'utf8'), CONNECTOR_YAML);
      const database = new PostgresConnector({ config, url, pii });
      const rows = async (): Promise<number> =>
        (await sql(url, "SELECT 1 FROM users WHERE id::text = '1'")).length;

      let ms = Date.now();
      const now = (): Date => new Date(ms);
      const directory = join(root, lost);
      const vault = new FileIdentityVault({
        directory,
        env: { STONEKEEP_IDENTITY_SECRET: 'synthetic-secret-for-tests-0123456789' },
        now,
      });

      // 1. The identifiers are stored before anything irreversible happens.
      expect(await database.lookupSubject('1', ['id'])).not.toBeNull();
      const operationId = newOperationId();
      const put = (values: Record<string, string>) =>
        vault.put(new ProtectedIdentity(values), {
          ttlMs: 24 * HOUR,
          context: { ...SCOPE, operationId },
        });
      const refs = {
        postgres: await put({ subject: '1' }),
        crm: await put({ customerId: CUSTOMER }),
      };

      // 2. Plan and approval.
      const databaseAccount = async (): Promise<string> =>
        (await sql<{ d: string }>(url, 'SELECT current_database() AS d'))[0]?.d ?? '';
      const dbAccount = await databaseAccount();
      const plan: OperationPlan = {
        version: 1,
        ...SCOPE,
        mode: 'delete',
        configHash: 'synthetic-config',
        steps: [
          {
            id: 'postgres',
            kind: 'database',
            after: [],
            repeat: 'reconcile_first',
            account: dbAccount,
          },
          {
            id: 'crm',
            kind: 'external',
            after: ['postgres'],
            repeat: 'reconcile_first',
            account: ACCOUNT,
          },
        ],
      };
      const startedAt = now().toISOString();
      const approval = {
        operationId,
        identityRefs: approvedRefs(refs),
        planHash: planHash(plan),
        approvedBy: 'IOD',
        approvedAt: startedAt,
        expiresAt: new Date(ms + 24 * HOUR).toISOString(),
      };

      // 3. The database is done, the answer of the provider is lost, and the process dies.
      const path = join(root, `${lost}.db`);
      const open = (): RecoveryJournal => {
        const j = RecoveryJournal.open(path, { ...SCOPE, now });
        journals.push(j);
        return j;
      };
      const provider = new MockProvider({ schedule: [lost] });
      const postgres = databaseExecutor({
        database,
        mode: 'delete',
        keyColumn: 'id',
        account: databaseAccount,
      });
      const first = open();
      const dying: StepExecutor = {
        account: provider.account,
        execute: async (identity) => {
          await provider.execute(identity).catch(() => undefined);
          first.close(); // nothing more reaches the journal, as after a kill
        },
      };
      await expect(
        runOperation({
          personFields: ['subject', 'customerId'],
          journal: first,
          plan,
          approval,
          executors: { postgres, crm: dying },
          identities: { vault, refs },
        }),
      ).rejects.toThrow();
      expect(await rows()).toBe(0);

      // 4. A new process. Until the lease ends it must wait; then it asks before it acts.
      const journal = RecoveryJournal.open(path, { ...SCOPE, now, create: false });
      journals.push(journal);
      const executors = { postgres, crm: provider };
      const resume = { journal, operationId, plan, executors, identities: { vault } };
      await expect(reconcile(resume)).rejects.toMatchObject({ reason: 'lease_held' });
      ms += 61_000;
      expect(journal.operation(operationId).steps.map((s) => s.state)).toEqual([
        'succeeded',
        'unknown',
      ]);
      const checked = await reconcile(resume);
      expect(checked.steps[1]?.state).toBe(after);
      expect(provider.log.filter((c) => c.kind === 'execute')).toHaveLength(1); // asked, not repeated

      // 5. Continue: the plan comes from the current configuration, the journal compares it.
      const done = await runOperation({
        personFields: ['subject', 'customerId'],
        journal,
        plan,
        approval: journal.operation(operationId).approval,
        executors,
        identities: { vault },
      });
      expect(done.status).toBe('complete');
      expect(provider.present).toBe(false);
      expect(provider.effectiveErases).toBe(1);
      expect(provider.log.filter((c) => c.kind === 'execute')).toHaveLength(calls);

      // 6. Every step succeeded, and the request still cannot be closed: no step says which records
      // were found, kept or left out. A person has to look at each system.
      const report = reportOf(done, startedAt);
      const today = startedAt.slice(0, 10);
      const assessed = assessRequest(report, { today });
      expect(assessed).toMatchObject({ decision: 'open', canConfirm: false });
      expect(assessed.nextActions).toEqual([
        { code: 'check_with_provider', connector: 'postgres' },
        { code: 'check_with_provider', connector: 'crm' },
      ]);

      // 7. No identifier in the journal, and none left in the vault.
      const bytes = readFileSync(path).toString('latin1');
      expect(bytes).not.toContain(CUSTOMER);
      expect(readdirSync(directory).filter((f) => /[0-9a-f]{32}/.test(f))).toEqual([]);
      expect(journal.verify().entries).toBe(journal.history().length);
    },
    240_000,
  );

  it('an interrupted step never counts as done in the assessment', () => {
    const result: RunResult = {
      operationId: newOperationId(),
      planHash: '0'.repeat(64),
      status: 'incomplete',
      steps: [
        {
          step: 'postgres',
          state: 'succeeded',
          attempts: 1,
          updatedAt: '2031-03-01T10:00:00.000Z',
        },
        { step: 'crm', state: 'unknown', attempts: 1, updatedAt: '2031-03-01T10:00:00.000Z' },
      ],
    };
    const r = assessRequest(reportOf(result, '2031-03-01T10:00:00.000Z'), { today: '2031-03-01' });
    expect(r.decision).toBe('open');
  });
});
