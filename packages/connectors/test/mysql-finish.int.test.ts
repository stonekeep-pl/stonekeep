/**
 * MySQL and MariaDB forget a transaction as soon as it ends, so nobody can ask them later whether it was
 * committed. A run that got the answer to COMMIT knows it, and only such a run gives a code with which
 * a later one may finish at the providers. A lost answer gives none.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  MysqlConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
} from '@stonekeep/core/engine';
import { CommitUnknownError } from '@stonekeep/core';
import { CONNECTOR_YAML } from '../../core/test/integration/harness.js';
import { mysqlHarness, run, SERVERS } from '../../core/test/integration/mysql-harness.js';
import {
  runDeletion,
  type DeletionOptions,
  type SaasConnector,
  type SaasOutcome,
} from '../src/index.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const provider = (down: { now: boolean }, erased: string[]): SaasConnector => ({
  name: 'stripe',
  type: 'stripe',
  identityColumns: { customerId: 'stripe_id' },
  verifyCredentials: () => Promise.resolve(),
  erase: (identity): Promise<SaasOutcome> => {
    if (down.now) return Promise.reject(new Error('the provider is down'));
    erased.push(identity.customerId ?? '');
    return Promise.resolve({
      status: 'succeeded',
      steps: [{ action: 'delete', resource: 'customer', count: 1 }],
      retained: [],
    });
  },
});

// Without a server the file would have no test at all, and that is an error, not a skip.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  afterAll(() => harness.stop());

  async function shop(Engine: typeof MysqlConnector = MysqlConnector) {
    const p = await harness.place();
    await run(
      p.admin,
      `CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60), stripe_id varchar(60));
       INSERT INTO klienci VALUES (1, 'Anna', 'cus_anna'), (2, 'Bartek', 'cus_bartek');`,
    );
    const down = { now: true };
    const erased: string[] = [];
    const database = new Engine({
      config: parseConnectorConfig(
        'version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n',
      ).config,
      url: p.url,
      pii: { ...pii, datamap: undefined },
    });
    const codes: string[] = [];
    const go = (more: Partial<DeletionOptions> = {}) =>
      runDeletion({
        subject: '1',
        mode: 'delete',
        dryRun: false,
        database,
        saas: [provider(down, erased)],
        onFinishCode: (code) => codes.push(code),
        ...more,
      });
    return { p, down, erased, codes, go };
  }
  const typed = { identityOverrides: { stripe: { customerId: 'cus_anna' } } };

  it('a provider that was down is finished later, with the code of the first run', async () => {
    const { down, erased, codes, go } = await shop();
    const first = await go();
    expect(first.status).toBe('partial');
    expect(codes).toHaveLength(1);
    expect(first.hints.join(' ')).toContain(`--finish-earlier-erasure ${codes[0] ?? ''}`);
    down.now = false;
    // Without the code nobody is found, and no provider is called.
    expect((await go(typed)).stopped?.reason).toBe('subject_not_found');
    expect(erased).toEqual([]);
    const later = await go({ ...typed, finishEarlierErasure: codes[0] ?? '' });
    expect(later.status).toBe('completed');
    expect(erased).toEqual(['cus_anna']);
  });

  it('the code is for this person only, and not while she is in the database', async () => {
    const { p, down, erased, codes, go } = await shop();
    await go();
    down.now = false;
    const code = codes[0] ?? '';
    const refused = 'not issued for this subject';
    await expect(go({ ...typed, subject: '2', finishEarlierErasure: code })).rejects.toThrow(
      refused,
    );
    const other = `${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}`;
    await expect(go({ ...typed, finishEarlierErasure: other })).rejects.toThrow(refused);
    await run(p.admin, "INSERT INTO klienci VALUES (1, 'Anna', 'cus_anna')");
    await expect(go({ ...typed, finishEarlierErasure: code })).rejects.toThrow(
      'is in the database',
    );
    expect(erased).toEqual([]);
  });

  it('the code counts for 30 days', async () => {
    const { down, erased, codes, go } = await shop();
    await go();
    down.now = false;
    const code = codes[0] ?? '';
    const after = (days: number) => () => new Date(Date.now() + days * 86_400_000);
    await expect(go({ ...typed, finishEarlierErasure: code, now: after(31) })).rejects.toThrow(
      'older than 30 days',
    );
    expect(erased).toEqual([]);
    expect((await go({ ...typed, finishEarlierErasure: code, now: after(29) })).status).toBe(
      'completed',
    );
  });

  it('a run that did not get the answer to COMMIT gives no code', async () => {
    class Lost extends MysqlConnector {
      override async delete(...a: Parameters<MysqlConnector['delete']>): Promise<DeleteResult> {
        await super.delete(...a);
        throw new CommitUnknownError('the deletion');
      }
    }
    const { p, codes, go, erased } = await shop(Lost);
    const r = await go();
    expect(r.status).toBe('failed');
    expect(codes).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('--finish-earlier-erasure ');
    expect(erased).toEqual([]);
    expect(await run(p.admin, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
  });

  it('nobody gets a code for a person who was not there, for a dry run or for an anonymisation', async () => {
    const { codes, go } = await shop();
    await go({ subject: '77' });
    await go({ dryRun: true });
    await go({ mode: 'anonymize' });
    expect(codes).toEqual([]);
  });
});
