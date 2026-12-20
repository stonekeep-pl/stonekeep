import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConsentLedger } from '@stonekeep/core/consent';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '@stonekeep/core/engine';
import {
  CONNECTOR_YAML,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  consentLedgerStep,
  runDeletion,
  type DeletionOptions,
  type SaasConnector,
} from '../src/index.js';

/**
 * A real TCP proxy between the engine and the database. It breaks the answer to COMMIT, which a
 * stubbed `query` cannot show: the driver also emits `error`, and that used to end the process.
 */
type Fault = 'silence' | 'drop-answer' | 'drop-after' | 'drop-before' | { code: string };

const errorResponse = (code: string): Buffer => {
  const fields = Buffer.from(`SFATAL\0VFATAL\0C${code}\0Mserver conn crashed?\0\0`);
  const head = Buffer.alloc(5);
  head.write('E');
  head.writeInt32BE(fields.length + 4, 1);
  return Buffer.concat([head, fields]);
};

async function faultyProxy(target: string, fault: Fault) {
  const { port } = new URL(target);
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(port), '127.0.0.1');
    let armed = false;
    client.on('data', (data) => {
      if (data.toString('latin1').startsWith('Q') && data.includes('COMMIT\0')) {
        armed = true;
        if (fault === 'drop-before') {
          client.destroy();
          upstream.destroy();
          return;
        }
      }
      upstream.write(data);
    });
    upstream.on('data', (data) => {
      if (!armed) client.write(data);
      else if (data.includes('COMMIT')) {
        if (fault === 'drop-after') client.end(data);
        else if (typeof fault === 'object') client.end(errorResponse(fault.code));
        else if (fault === 'drop-answer') client.destroy();
      }
    });
    client.on('error', () => undefined);
    upstream.on('error', () => undefined);
    client.on('close', () => upstream.end());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = new URL(target);
  url.port = String((server.address() as net.AddressInfo).port);
  return { url: url.href, close: () => server.close() };
}

const ctx = loadEngineContext(CONNECTOR_YAML);
const yaml = readFileSync(CONNECTOR_YAML, 'utf8');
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

const engine = (at: string, statementTimeoutMs?: number): PostgresConnector => {
  const { config } = parseConnectorConfig(yaml, CONNECTOR_YAML);
  const connection = {
    ...config.connection,
    ...(statementTimeoutMs !== undefined ? { statementTimeoutMs } : {}),
  };
  return new PostgresConnector({ config: { ...config, connection }, url: at, pii: ctx.pii });
};
const run = (over: Partial<DeletionOptions> = {}) =>
  runDeletion({
    database: engine(url),
    saas: [],
    subject: '1',
    mode: 'delete',
    dryRun: false,
    ...over,
  });
const exists = async (): Promise<boolean> =>
  (await sql(url, 'SELECT 1 FROM users WHERE id = 1')).length === 1;

describe('the connection breaks during COMMIT', () => {
  // 08P01 is what a connection pooler answers when it lost the server; 57P01 is a server shutdown.
  it.each<[string, Fault]>([
    ['no answer', 'drop-answer'],
    ['an error from a pooler', { code: '08P01' }],
    ['a shutdown', { code: '57P01' }],
    ['a code that says so itself', { code: '40003' }],
    ['a code nobody knows', { code: 'ZZ999' }],
  ])('%s: the change was made, so it is never called a rollback', async (_name, fault) => {
    const proxy = await faultyProxy(url, fault);
    const report = await run({ database: engine(proxy.url) });
    proxy.close();
    expect(report.connectors[0]?.error?.code).toBe('commit_outcome_unknown');
    expect(report.hints.join(' ')).toContain('Nie wiadomo, czy baza zatwierdziła');
    expect(report.hints.join(' ')).not.toContain('Baza wycofała transakcję');
    expect(report.request.canConfirm).toBe(false);
    expect(await exists()).toBe(false);
  });

  it('a server that never answers does not keep the run waiting for ever', async () => {
    const proxy = await faultyProxy(url, 'silence');
    const started = Date.now();
    const report = await run({ database: engine(proxy.url, 1_000) });
    proxy.close();
    expect(report.connectors[0]?.error?.code).toBe('commit_outcome_unknown');
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(await exists()).toBe(false);
  }, 30_000);

  it('is unknown also when COMMIT never arrived', async () => {
    const proxy = await faultyProxy(url, 'drop-before');
    const report = await run({ database: engine(proxy.url) });
    proxy.close();
    expect(report.connectors[0]?.error?.code).toBe('commit_outcome_unknown');
    // A server ends the transaction with the connection. PGlite has one session for everybody, so
    // the transaction stays open there until somebody rolls it back; elsewhere this only warns.
    await sql(url, 'ROLLBACK');
    expect(await exists()).toBe(true);
  });

  it('a constraint checked at COMMIT is a certain rollback', async () => {
    await sql(
      url,
      `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'no' USING ERRCODE = '23514'; END $$`,
    );
    await sql(
      url,
      `CREATE CONSTRAINT TRIGGER t AFTER DELETE ON users DEFERRABLE INITIALLY DEFERRED
         FOR EACH ROW EXECUTE FUNCTION refuse()`,
    );
    const report = await run();
    expect(report.status).toBe('failed');
    expect(report.hints.join(' ')).toContain('Baza wycofała transakcję');
    expect(await exists()).toBe(true);
  });
});

describe('advice after a partial failure', () => {
  const openLedger = (): ConsentLedger => {
    const ledger = ConsentLedger.open(':memory:', { secret: 'ledger-secret-0123456789abcdef0123' });
    ledger.record({ subject: '1', purpose: 'analytics', action: 'granted', source: 'banner' });
    return ledger;
  };
  const brokenOnce = (ledger: ConsentLedger) => ({
    name: 'consent-ledger',
    type: 'ledger',
    finishCode: (subject: string, context: string) => ledger.finishCode(subject, context),
    run: () => Promise.reject(new Error('busy')),
  });

  const codeOf = (hints: string[]): string =>
    /--finish-earlier-erasure (\S+)/.exec(hints.join(' '))?.[1] ?? '';

  it('an erasure the ledger missed can be recorded later with the code of that run', async () => {
    const ledger = openLedger();
    const first = await run({ postErasure: [brokenOnce(ledger)] });
    const code = codeOf(first.hints);
    expect(code).not.toBe('');

    const plain = await run({ postErasure: [consentLedgerStep(ledger)] });
    expect(plain.connectors.at(-1)?.status).toBe('skipped');
    expect(ledger.status('1').erased).toBe(false);

    const finished = await run({
      postErasure: [consentLedgerStep(ledger)],
      finishEarlierErasure: code,
    });
    expect(finished.connectors.at(-1)?.status).toBe('succeeded');
    expect(ledger.status('1').erased).toBe(true);
    expect(ledger.exportEvidence('1').entries.at(-1)?.content?.source).toBe(
      'stonekeep-delete-recorded-later',
    );
    ledger.close();
  });

  /** The code names the server as the driver reached it, so both runs go through one address. */
  const atProxy = async (fault: Fault, fn: (at: string) => Promise<void>): Promise<void> => {
    const proxy = await faultyProxy(url, fault);
    await fn(proxy.url).finally(() => proxy.close());
  };

  it('after a lost answer the same code records the erasure, if the server committed it', async () => {
    const ledger = openLedger();
    const postErasure = [consentLedgerStep(ledger)];
    await atProxy('drop-answer', async (at) => {
      const codes: string[] = [];
      const lost = await run({
        database: engine(at),
        postErasure,
        onFinishCode: (c) => codes.push(c),
      });
      expect(codes).toEqual([codeOf(lost.hints)]);
      // The second run only reads the subject, so the proxy has no COMMIT of a change to break.
      const check = await engine(at).checkErasure('1', codes[0]?.split('.')[1] ?? '');
      expect(check).toMatchObject({ subjectFound: false, transaction: 'committed' });
      const nobody = await run({ database: engine(at), subject: '999', postErasure });
      expect(codeOf(nobody.hints)).toBe('');
      expect(nobody.hints.join(' ')).toContain('No person has this key');
      expect(nobody.connectors[0]?.error).toBeUndefined(); // no COMMIT, so no lost answer either
    });
    ledger.close();
  });

  it('a deletion the server rolled back is never recorded', async () => {
    const ledger = openLedger();
    const postErasure = [consentLedgerStep(ledger)];
    await atProxy('drop-before', async (at) => {
      const lost = await run({ database: engine(at), postErasure });
      const finishEarlierErasure = codeOf(lost.hints);
      await sql(url, 'ROLLBACK'); // see above: PGlite keeps the transaction of a lost connection
      await expect(
        run({ database: engine(at), postErasure, finishEarlierErasure }),
      ).rejects.toThrow('This subject is in the database');
      const { transaction } = await engine(at).checkErasure(
        '1',
        finishEarlierErasure.split('.')[1] ?? '',
      );
      expect(transaction).toBe('aborted');
    });
    expect(ledger.status('1').erased).toBe(false);
    ledger.close();
  });

  it.each(['aborted', 'in progress', 'unknown'] as const)(
    'a transaction that is %s proves nothing',
    async (transaction) => {
      const ledger = openLedger();
      const code = codeOf((await run({ postErasure: [brokenOnce(ledger)] })).hints);
      const database = engine(url);
      const real = database.checkErasure.bind(database);
      database.checkErasure = async (...args) => ({ ...(await real(...args)), transaction });
      await expect(
        run({ database, postErasure: [consentLedgerStep(ledger)], finishEarlierErasure: code }),
      ).rejects.toThrow('Nothing was changed');
      expect(ledger.status('1').erased).toBe(false);
      ledger.close();
    },
  );

  it('a code is used up once the person gives a new consent', async () => {
    const ledger = openLedger();
    const code = codeOf((await run({ postErasure: [brokenOnce(ledger)] })).hints);
    await new Promise((resolve) => setTimeout(resolve, 5));
    ledger.record({ subject: '1', purpose: 'newsletter', action: 'granted', source: 'form' });
    const report = await run({
      postErasure: [consentLedgerStep(ledger)],
      finishEarlierErasure: code,
    });
    expect(report.connectors.at(-1)?.status).toBe('failed');
    expect(report.hints.join(' ')).toContain('nowsze zgody dla tego klucza');
    expect(ledger.status('1').purposes.newsletter?.granted).toBe(true);
    ledger.close();
  });

  it('a person whom a deferred trigger brings back is found before COMMIT and not recorded as erased', async () => {
    const ledger = openLedger();
    await sql(
      url,
      `CREATE FUNCTION bring_back() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN INSERT INTO users SELECT OLD.*; RETURN NULL; END $$`,
    );
    await sql(
      url,
      `CREATE CONSTRAINT TRIGGER b AFTER DELETE ON users DEFERRABLE INITIALLY DEFERRED
         FOR EACH ROW EXECUTE FUNCTION bring_back()`,
    );
    const report = await run({ postErasure: [consentLedgerStep(ledger)] });
    expect(await exists()).toBe(true);
    expect(report.stopped?.reason).toBe('rows_stayed');
    expect(report.request.canConfirm).toBe(false);
    expect(ledger.status('1').erased).toBe(false);
    ledger.close();
  });

  it('a result that could not be checked after COMMIT is not recorded, but can be later', async () => {
    const ledger = openLedger();
    await atProxy('drop-after', async (at) => {
      const report = await run({ database: engine(at), postErasure: [consentLedgerStep(ledger)] });
      expect(report.connectors[0]).toMatchObject({
        status: 'succeeded',
        database: { unverified: true },
      });
      expect(report.connectors.at(-1)?.status).toBe('skipped');
      expect(report.request.canConfirm).toBe(false);
      expect(codeOf(report.hints)).not.toBe('');
    });
    expect(ledger.status('1').erased).toBe(false);
    ledger.close();
  });

  it('a record that fails again keeps the code and does not blame the key', async () => {
    const ledger = openLedger();
    const broken = [brokenOnce(ledger)];
    const code = codeOf((await run({ postErasure: broken })).hints);
    const again = await run({ postErasure: broken, finishEarlierErasure: code });
    expect(again.hints.join(' ')).toContain('z tym samym kodem --finish-earlier-erasure');
    expect(again.hints.join(' ')).not.toContain('Sprawdź klucz');
    await run({ postErasure: [consentLedgerStep(ledger)], finishEarlierErasure: code });
    expect(ledger.status('1').erased).toBe(true);
    ledger.close();
  });

  it('a person whom a trigger kept in the database is not recorded as erased', async () => {
    const ledger = openLedger();
    await sql(
      url,
      `CREATE FUNCTION keep() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`,
    );
    await sql(url, 'CREATE TRIGGER k BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION keep()');
    const report = await run({ postErasure: [consentLedgerStep(ledger)] });
    expect(await exists()).toBe(true);
    expect(report.stopped?.reason).toBe('rows_stayed');
    expect(report.stopped?.messagePl).toContain('Zmiany w tej bazie wycofano');
    expect(codeOf(report.hints)).toBe('');
    expect(ledger.status('1')).toMatchObject({ erased: false });

    await atProxy('drop-answer', async (at) => {
      // It never comes to a COMMIT whose answer could be lost.
      const lost = await run({ database: engine(at), postErasure: [consentLedgerStep(ledger)] });
      expect(codeOf(lost.hints)).toBe('');
      expect(lost.stopped?.reason).toBe('rows_stayed');
      expect(await exists()).toBe(true);
    });
    ledger.close();
  });

  it('a code never becomes a proof for another person, another database or somebody who is still there', async () => {
    const ledger = openLedger();
    ledger.record({ subject: '999', purpose: 'analytics', action: 'granted', source: 'banner' });
    const postErasure = [consentLedgerStep(ledger)];
    const code = codeOf((await run({ postErasure: [brokenOnce(ledger)] })).hints);

    const refused = 'was not issued for this subject and this database';
    await expect(run({ subject: '999', postErasure, finishEarlierErasure: code })).rejects.toThrow(
      refused,
    );
    const other = await harness.newDatabase();
    await loadFixture(other);
    // The driver follows ?host= and ?port=, so the address in front of them says nothing.
    const { hostname, port, pathname } = new URL(other);
    const disguised = new URL(url);
    disguised.pathname = pathname;
    disguised.searchParams.set('host', hostname);
    disguised.searchParams.set('port', port);
    for (const at of [other, disguised.href]) {
      await expect(
        run({ database: engine(at), postErasure, finishEarlierErasure: code }),
      ).rejects.toThrow(refused);
    }
    for (const bad of ['', 'x', code.slice(0, -1), `${code}0`, code.replace(/.$/, 'z')])
      await expect(run({ postErasure, finishEarlierErasure: bad })).rejects.toThrow(refused);

    // The row is back, e.g. from a backup: the erasure has to be repeated, not recorded.
    await sql(url, "INSERT INTO users (id, email, full_name) VALUES (1, 'a@example.test', 'A')");
    await expect(run({ postErasure, finishEarlierErasure: code })).rejects.toThrow(
      'This subject is in the database',
    );
    expect(await exists()).toBe(true);
    expect(ledger.status('1').erased).toBe(false);
    expect(ledger.status('999').erased).toBe(false);
    expect(ledger.verify().entries).toBe(2);
    ledger.close();
  });

  it.each(['delete', 'anonymize'] as const)(
    'a lost SaaS answer after %s warns that the provider may have acted',
    async (mode) => {
      const lost: SaasConnector = {
        name: 'mail',
        type: 'mailchimp',
        identityColumns: { email: 'email' },
        verifyCredentials: () => Promise.resolve(),
        erase: () => Promise.reject(new Error('ETIMEDOUT')),
      };
      const hints = (await run({ mode, saas: [lost] })).hints.join(' ');
      expect(hints).toContain('mogła zaginąć już po zmianie u dostawcy');
      expect(hints).toContain('--saas-identity-env');
      expect(hints).toContain(
        mode === 'delete' ? 'nie ma już w bazie' : 'już w bazie zanonimizowane',
      );
    },
  );
});
