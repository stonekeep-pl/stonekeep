/**
 * What only a real PostgreSQL can prove: two sessions, broken connections, a pooler. One command:
 *
 *   DATABASE_URL=postgres://… node tools/postgres-proof/run.mjs
 *
 * Without a server the same file runs on PGlite, which has one session for everybody. A case that
 * needs more is then skipped BY NAME, and the runner counts it as not proven.
 */
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  type DeleteMode,
  type DeleteOptions,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, loadFixture, sql, startHarness, type PgHarness } from './harness.js';
import {
  runDeletion,
  type DeletionOptions,
  type DeletionReport,
} from '../../../connectors/src/index.js';

const ctx = loadEngineContext(CONNECTOR_YAML);
const yaml = readFileSync(CONNECTOR_YAML, 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-proof-'));
let harness: PgHarness;
let real: boolean;
let url: string;
let pool: { url: (database: string) => string; stop: () => void } | undefined;
let noPool = '';

beforeAll(async () => {
  harness = await startHarness();
  real = harness.backend !== 'pglite';
  if (real) await startPooler();
  else noPool = 'PGlite is one session: a pooler in front of it proves nothing';
}, 120_000);
afterAll(async () => {
  pool?.stop();
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
});

const onlyReal = (t: TestContext): void => {
  if (!real) t.skip('needs a real PostgreSQL: PGlite has one session');
};
const onlyPooled = (t: TestContext): void => {
  if (!pool) t.skip(`needs PgBouncer: ${noPool}`);
};

const engine = (at = url, lockTimeoutMs?: number): PostgresConnector => {
  const { config } = parseConnectorConfig(yaml, CONNECTOR_YAML);
  const connection = {
    ...config.connection,
    ...(lockTimeoutMs !== undefined ? { lockTimeoutMs } : {}),
  };
  return new PostgresConnector({ config: { ...config, connection }, url: at, pii: ctx.pii });
};
const run = (over: Partial<DeletionOptions> = {}): Promise<DeletionReport> =>
  runDeletion({
    database: engine(),
    saas: [],
    subject: '1',
    mode: 'delete',
    dryRun: false,
    ...over,
  });
const person = async (): Promise<number> =>
  (await sql(url, 'SELECT 1 FROM users WHERE id = 1')).length;
async function session<T>(fn: (c: pg.Client) => Promise<T>, at = url): Promise<T> {
  const c = new pg.Client({ connectionString: at });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}
/** Waits until somebody else's statement waits for a lock. */
async function waitsForLock(c: pg.Client): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    // Inside a transaction the list of sessions stays as it was first read.
    await c.query('SELECT pg_stat_clear_snapshot()');
    const r = await c.query(
      `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (r.rowCount) return;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('nobody waited for the lock');
}

/**
 * A door between the engine and the server. `before`: the server ends the session when COMMIT is
 * about to arrive. `after`: COMMIT arrives, its answer does not.
 */
async function door(when: 'before' | 'after', target: string, kill?: () => Promise<void>) {
  const to = new URL(target);
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(to.port || 5432), to.hostname);
    let armed = false;
    client.on('data', (data) => {
      // Only the COMMIT of a change; the dry part of the engine runs in READ ONLY transactions.
      const commit = data.toString('latin1').startsWith('Q') && data.includes('COMMIT\0');
      if (!commit) {
        upstream.write(data);
        return;
      }
      armed = true;
      if (when === 'after') upstream.write(data);
      else
        void (kill?.() ?? Promise.resolve()).then(() => {
          upstream.write(data); // to a session that no longer exists
          setTimeout(() => client.destroy(), 200);
        });
    });
    upstream.on('data', (data) => {
      if (!armed) client.write(data);
      else if (when === 'after') client.destroy();
    });
    for (const s of [client, upstream]) s.on('error', () => undefined);
    client.on('close', () => upstream.end());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as net.AddressInfo).port);
  return { url: url.href, close: () => server.close() };
}

describe('two sessions', () => {
  it('a second operator waits for the first and then finds nobody', async (t) => {
    onlyReal(t);
    await session(async (first) => {
      await first.query('BEGIN');
      await first.query('SELECT 1 FROM users WHERE id = 1 FOR UPDATE');
      const second = run();
      await waitsForLock(first);
      await first.query('DELETE FROM order_items');
      await first.query(
        'UPDATE invoices SET user_id = NULL, order_id = NULL WHERE user_id = 1 OR order_id IN (SELECT id FROM orders WHERE user_id = 1)',
      );
      await first.query('UPDATE users SET manager_id = NULL');
      await first.query(
        'DELETE FROM login_events WHERE user_email = (SELECT email FROM users WHERE id = 1)',
      );
      await first.query('DELETE FROM orders WHERE user_id = 1');
      await first.query('DELETE FROM users WHERE id = 1');
      await first.query('COMMIT');
      expect((await second).stopped?.reason).toBe('subject_not_found');
    });
  });

  it('a lock nobody gives back ends after the limit, with nothing changed', async (t) => {
    onlyReal(t);
    await session(async (other) => {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM users WHERE id = 1 FOR UPDATE');
      const r = await run({ database: engine(url, 500) });
      expect(r.status).toBe('failed');
      expect(r.connectors[0]?.error?.message).toContain('lock_not_available');
      await other.query('ROLLBACK');
    });
    expect(await person()).toBe(1);
  });

  it('two real runs at once: one erases, one finds nobody', async (t) => {
    onlyReal(t);
    const both = await Promise.all([run(), run()]);
    expect(both.map((r) => r.stopped?.reason ?? r.status).sort()).toEqual([
      'completed',
      'subject_not_found',
    ]);
  });

  it('the shop adds an order between the count and the deletion: nothing is lost unseen', async (t) => {
    onlyReal(t);
    // The order waits for the locked person, so it comes after the decision of the run either way.
    let late: Promise<unknown> = Promise.resolve();
    const r = await run({
      database: {
        lookupSubject: (...a) => engine().lookupSubject(...a),
        delete: (s: string, m: DeleteMode, o: DeleteOptions) =>
          engine().delete(s, m, {
            ...o,
            confirm: (facts) => {
              late = sql(url, 'INSERT INTO orders (user_id, total_cents) VALUES (1, 77)').then(
                () => 'in',
                () => 'refused',
              );
              return o.confirm?.(facts) ?? [];
            },
          }),
      },
    });
    const outcome = await late;
    const orders = await sql(url, 'SELECT 1 FROM orders WHERE total_cents = 77');
    // Either the run went through and the shop was told no, or the run stopped and the order is in.
    expect([r.status === 'completed', outcome, orders.length, await person()]).toEqual(
      r.status === 'completed' ? [true, 'refused', 0, 0] : [false, 'in', 1, 1],
    );
  });
});

describe('the server ends the session (pg_terminate_backend)', () => {
  const kill = () =>
    session(async (c) => {
      await c.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'stonekeep' AND datname = current_database()`,
      );
    });

  it('before COMMIT arrives: the server rolled back, and nobody claims a result', async (t) => {
    onlyReal(t);
    const d = await door('before', url, kill);
    const codes: string[] = [];
    const r = await run({ database: engine(d.url), onFinishCode: (c) => codes.push(c) });
    expect(r.status).toBe('failed');
    expect(r.request.canConfirm).toBe(false);
    expect(await person()).toBe(1);
    const { transaction } = await engine(d.url).checkErasure('1', codes[0]?.split('.')[1] ?? '');
    expect(transaction).toBe('aborted'); // told by another session
    d.close();
  });

  it('after COMMIT, before its answer: unknown, and the server itself gives the answer later', async () => {
    const d = await door('after', url);
    const codes: string[] = [];
    const r = await run({ database: engine(d.url), onFinishCode: (c) => codes.push(c) });
    expect(r.connectors[0]?.error?.code).toBe('commit_outcome_unknown');
    expect(await person()).toBe(0);
    const check = await engine(d.url).checkErasure('1', codes[0]?.split('.')[1] ?? '');
    expect(check).toMatchObject({ subjectFound: false, transaction: 'committed' });
    d.close();
  });
});

describe('the client is killed', () => {
  const LOADER = new URL('../../../cli/test/sources-loader.mjs', import.meta.url).href;
  /** Runs a real deletion in a process of its own; it prints `ready` and waits before COMMIT. */
  const start = (): ChildProcess => {
    const script = `
      import { PostgresConnector, loadEngineContext } from '@stonekeep/core/engine';
      const ctx = loadEngineContext(process.env.YAML);
      await new PostgresConnector({ config: ctx.connector.config, url: process.env.AT, pii: ctx.pii }).delete('1', 'delete', {
        dryRun: false,
        beforeCommit: () => { process.stdout.write('ready'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); },
      });`;
    return spawn(process.execPath, ['--import', LOADER, '--input-type=module', '-e', script], {
      cwd: join(CONNECTOR_YAML, '..', '..', '..'),
      env: { ...process.env, AT: url, YAML: CONNECTOR_YAML },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  };

  it('before COMMIT: the server rolls back by itself and frees the person', async (t) => {
    onlyReal(t);
    if (!('registerHooks' in nodeModule)) t.skip('needs Node 22.15');
    const child = start();
    await once(child.stdout as NodeJS.ReadableStream, 'data');
    child.kill('SIGKILL');
    await once(child, 'exit');
    // No ROLLBACK from anybody: the next operator simply gets the row.
    const again = await run();
    expect(again.status).toBe('completed');
    expect(await person()).toBe(0);
  }, 90_000);
});

describe('behind PgBouncer in transaction mode', () => {
  const at = (): string => pool?.url(new URL(url).pathname.slice(1)) ?? '';

  it('a whole deletion works, and the same plan is seen through the pool', async (t) => {
    onlyPooled(t);
    const seen = await run({ database: engine(at()), dryRun: true });
    const r = await run({ database: engine(at()), expectedPlan: seen.plan?.code });
    expect(r.status).toBe('completed');
    expect(await person()).toBe(0);
  });

  it('changes another client made on the same backend are not blamed on us', async (t) => {
    onlyPooled(t);
    await sql(url, 'CREATE SCHEMA shop; CREATE TABLE shop.log (t text)');
    // pool size 1: the next client gets the very backend that just wrote this.
    await session((c) => c.query(`INSERT INTO shop.log VALUES ('x')`), at());
    const r = await run({ database: engine(at()) });
    expect(r.stopped).toBeUndefined();
    expect(r.status).toBe('completed');
  });

  it('a change outside the plan is still found and rolled back', async (t) => {
    onlyPooled(t);
    await sql(
      url,
      `CREATE SCHEMA audit; CREATE TABLE audit.l (d jsonb);
       CREATE FUNCTION audit.f() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN INSERT INTO audit.l VALUES (to_jsonb(OLD)); RETURN OLD; END $$;
       CREATE TRIGGER a AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION audit.f()`,
    );
    const r = await run({ database: engine(at()) });
    expect(r.stopped?.reason).toBe('unplanned_change');
    expect(await person()).toBe(1);
  });

  it('the fate of a transaction is told through another pooled backend', async (t) => {
    onlyPooled(t);
    const codes: string[] = [];
    await run({ database: engine(at()), onFinishCode: (c) => codes.push(c) });
    await sql(
      url,
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`,
    );
    const check = await engine(at()).checkErasure('1', codes[0]?.split('.')[1] ?? '');
    expect(check.transaction).toBe('committed');
  });
});

describe('the facts the checks rely on', () => {
  it('the version, and the counters of changed rows with a deferred trigger', async () => {
    const [v] = await sql<{ v: string }>(url, 'SELECT version() AS v');
    process.stderr.write(`[postgres-proof] ${harness.backend}: ${v?.v.slice(0, 60) ?? '?'}\n`);
    await sql(
      url,
      `CREATE TABLE seen (n int); CREATE FUNCTION s() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN INSERT INTO seen VALUES (1); RETURN NULL; END $$;
       CREATE CONSTRAINT TRIGGER d AFTER DELETE ON users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION s()`,
    );
    const r = await run();
    expect(r.stopped).toMatchObject({ reason: 'unplanned_change', tables: ['seen'] });
    expect(await person()).toBe(1);
  });

  it('a role without rights still sees that a table is there', async (t) => {
    onlyReal(t);
    const role = `stonekeep_proof_${process.pid}`;
    const other = new URL(url);
    other.username = role;
    other.password = 'proof';
    await sql(url, `CREATE ROLE ${role} LOGIN PASSWORD 'proof'`);
    try {
      await sql(
        url,
        `GRANT SELECT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}; CREATE TABLE newsletter (email text)`,
      );
      const r = await engine(other.href).delete('1', 'delete', { dryRun: true });
      expect(r.sideEffects).toContainEqual({ table: 'newsletter', cause: 'no_rights', rows: null });
      // Is the mark of the server there without special rights? Else no code for a later run.
      expect((await engine(other.href).checkErasure('1', '3')).server).toBeDefined();
    } finally {
      await sql(url, `DROP OWNED BY ${role}; DROP ROLE ${role}`);
    }
  });
});

/**
 * PGBOUNCER_URL: a pooler that is already there, in transaction mode, for the same server. Otherwise
 * a `pgbouncer` from PATH is started on a free port. Neither: the cases are skipped by name.
 */
async function startPooler(): Promise<void> {
  const given = process.env.PGBOUNCER_URL;
  const withDatabase = (base: string) => (database: string) => {
    const u = new URL(base);
    u.pathname = `/${database}`;
    return u.href;
  };
  if (given) {
    pool = { url: withDatabase(given), stop: () => undefined };
    return;
  }
  if (spawnSync('pgbouncer', ['--version']).status !== 0) {
    noPool = 'no PGBOUNCER_URL and no `pgbouncer` in PATH';
    return;
  }
  const admin = new URL(process.env.STONEKEEP_TEST_DATABASE_URL ?? (await harness.newDatabase()));
  const free = net.createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as net.AddressInfo;
  free.close();
  const user = decodeURIComponent(admin.username);
  const password = decodeURIComponent(admin.password);
  writeFileSync(join(dir, 'users.txt'), `"${user}" "${password}"\n`, { mode: 0o600 });
  writeFileSync(
    join(dir, 'pgbouncer.ini'),
    `[databases]\n* = host=${admin.hostname} port=${admin.port || '5432'}\n[pgbouncer]\nlisten_addr = 127.0.0.1\nlisten_port = ${port}\n` +
      `auth_type = plain\nauth_file = ${join(dir, 'users.txt')}\npool_mode = transaction\ndefault_pool_size = 1\nignore_startup_parameters = extra_float_digits\n`,
    { mode: 0o600 },
  );
  const child = spawn('pgbouncer', [join(dir, 'pgbouncer.ini')], { stdio: 'ignore' });
  const u = new URL(admin.href);
  u.hostname = '127.0.0.1';
  u.port = String(port);
  for (let i = 0; ; i += 1) {
    try {
      await session((c) => c.query('SELECT 1'), u.href);
      break;
    } catch (error) {
      if (i < 40 && child.exitCode === null) {
        await new Promise((ok) => setTimeout(ok, 250));
        continue;
      }
      child.kill();
      noPool = `pgbouncer did not start: ${(error as Error).message}`;
      return;
    }
  }
  pool = { url: withDatabase(u.href), stop: () => child.kill() };
}
