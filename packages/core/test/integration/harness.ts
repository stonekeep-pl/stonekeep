import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { ConnectorConfig } from '../../src/engine/config.js';
import type { Catalog } from '../../src/engine/catalog.js';
import { wholeMessages } from '../../../../tools/pglite/whole-messages.mjs';

/**
 * Postgres for integration tests, in order of preference:
 *  1. `STONEKEEP_TEST_DATABASE_URL` — an existing server (admin URL).
 *  2. Testcontainers (`postgres:16-alpine`) — needs a Docker-compatible runtime.
 *  3. PGlite (Postgres compiled to WASM) served over the wire protocol —
 *     fallback for machines without Docker. Set `STONEKEEP_TEST_REQUIRE_DOCKER=1`
 *     (CI does) to fail instead of falling back.
 */
/** For tests of packages that do not depend on it themselves. */
export { pg };

export type Backend = 'external' | 'testcontainers' | 'pglite';

export interface PgHarness {
  backend: Backend;
  /** Create an empty database and return its connection URL. */
  newDatabase(): Promise<string>;
  stop(): Promise<void>;
}

export const FIXTURE_DIR = fileURLToPath(
  new URL('../../../../fixtures/postgres-shop/', import.meta.url),
);
export const CONNECTOR_YAML = `${FIXTURE_DIR}stonekeep.connector.yaml`;
const SCHEMA_SQL = readFileSync(`${FIXTURE_DIR}schema.sql`, 'utf8');
const SEED_SQL = readFileSync(`${FIXTURE_DIR}seed.sql`, 'utf8');

let counter = 0;

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/**
 * On a server that others use too, each run makes its own databases and drops exactly those at the
 * end. `STONEKEEP_TEST_DB_PREFIX` names them, so that what a killed run left is easy to find.
 */
function serverDatabases(adminUrl: string, backend: Backend, stop: () => Promise<void>): PgHarness {
  const prefix = (process.env.STONEKEEP_TEST_DB_PREFIX ?? 'stonekeep_test').replace(/\W/g, '_');
  const made = new Set<string>();
  const drop = async (name: string): Promise<void> => {
    if (!made.has(name)) return;
    await sql(adminUrl, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).then(
      () => made.delete(name),
      (error: unknown) =>
        process.stderr.write(`[stonekeep tests] ${name} was left behind: ${String(error)}\n`),
    );
  };
  return {
    backend,
    async newDatabase() {
      const name = `${prefix}_${process.pid}_${Date.now()}_${++counter}`;
      await sql(adminUrl, `CREATE DATABASE "${name}"`);
      made.add(name);
      // Each drop waits for a checkpoint of the server. Fourteen at the end of a file took longer than
      // the hook may take, and all of them stayed. So each goes with its test, also a failed one.
      if (backend === 'external') await whenTestEnds(() => drop(name));
      return withDatabase(adminUrl, name);
    },
    async stop() {
      if (backend === 'external') await Promise.all([...made].map(drop));
      await stop();
    },
  };
}

/**
 * Run `close` when the current test ends. False outside a test, e.g. in `beforeAll`: such a database
 * belongs to the whole file and is closed by `stop()`.
 */
async function whenTestEnds(close: () => Promise<void>): Promise<boolean> {
  try {
    const { onTestFinished } = await import('vitest');
    onTestFinished(close);
    return true;
  } catch {
    return false;
  }
}

async function pgliteHarness(): Promise<PgHarness> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { PGLiteSocketHandler, PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  wholeMessages(PGLiteSocketHandler.prototype);
  const running = new Set<() => Promise<void>>();
  return {
    backend: 'pglite',
    async newDatabase() {
      const db = await PGlite.create();
      const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
      await server.start();
      const port = server.getServerConn().split(':').pop() ?? '';
      const close = async (): Promise<void> => {
        if (!running.delete(close)) return;
        await server.stop().catch(() => undefined);
        await db.close().catch(() => undefined);
      };
      running.add(close);
      // Each database holds about 200 MB. Kept until the end of a file with forty tests, they took
      // all the memory of the computer.
      await whenTestEnds(close);
      return `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
    },
    async stop() {
      for (const close of [...running]) await close();
    },
  };
}

/** The tables as the engine of this server sees them. `read`: how PostgreSQL is asked. */
export async function catalogOf(
  url: string,
  config: ConnectorConfig,
  read: (client: pg.Client) => Promise<Catalog>,
): Promise<Catalog> {
  if (process.env.STONEKEEP_TEST_ENGINE !== undefined)
    return (await import('./mysql-harness.js')).mysqlCatalog(url, config);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await read(client);
  } finally {
    await client.end();
  }
}

export async function startHarness(): Promise<PgHarness> {
  const other = process.env.STONEKEEP_TEST_ENGINE;
  if (other !== undefined) {
    const { mysqlHarness, SERVERS } = await import('./mysql-harness.js');
    const server = SERVERS.find((s) => s.name === other);
    if (!server) throw new Error(`no server for STONEKEEP_TEST_ENGINE=${other}`);
    return mysqlHarness(server);
  }
  const external = process.env.STONEKEEP_TEST_DATABASE_URL;
  if (external) return serverDatabases(external, 'external', () => Promise.resolve());
  try {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const container = await new PostgreSqlContainer('postgres:16-alpine').start();
    return serverDatabases(container.getConnectionUri(), 'testcontainers', async () => {
      await container.stop();
    });
  } catch (error) {
    if (process.env.STONEKEEP_TEST_REQUIRE_DOCKER === '1') throw error;
    process.stderr.write(
      '[stonekeep tests] No container runtime found; using PGlite (Postgres/WASM) instead of testcontainers.\n',
    );
    return pgliteHarness();
  }
}

/** The major version, for what an older server does not know. */
export const majorVersion = async (url: string): Promise<number> =>
  Math.floor(
    Number(
      (await sql<{ v: string }>(url, "SELECT current_setting('server_version_num') AS v"))[0]?.v,
    ) / 10_000,
  );
export const NO_ATOMIC =
  'BEGIN ATOMIC exists from PostgreSQL 14, so no function of 13 has such a body.';

/** Run one statement (or a multi-statement script without params) on a short-lived connection. */
export async function sql<T extends pg.QueryResultRow = Record<string, unknown>>(
  url: string,
  text: string,
  params?: unknown[],
): Promise<T[]> {
  if (/^(?:mysql|mariadb):/.test(url))
    return (await import('./mysql-harness.js')).sqlHere<T>(url, text, params);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const result = await client.query<T>(text, params);
    // Multi-statement scripts return an array of results.
    return Array.isArray(result) ? [] : result.rows;
  } finally {
    await client.end();
  }
}

/** The same database as if it were new. */
export async function emptied(url: string): Promise<void> {
  if (/^(?:mysql|mariadb):/.test(url)) await (await import('./mysql-harness.js')).dropTables(url);
  else await sql(url, 'DROP SCHEMA public CASCADE; CREATE SCHEMA public');
}

let roles = 0;

/**
 * Do something as a role with fewer rights. `grants` gets its name. A server needs a login of its
 * own, because the engine opens its own connections; the name is new each time, because roles belong
 * to the whole server. PGlite has one session for everybody, so there the role is set in it.
 */
export async function asRole<T>(
  harness: PgHarness,
  admin: string,
  grants: (role: string) => string,
  work: (url: string) => Promise<T>,
): Promise<T> {
  const role = `stonekeep_role_${process.pid}_${++roles}`;
  await sql(admin, `CREATE ROLE ${role} LOGIN PASSWORD 'proof'; ${grants(role)}`);
  if (harness.backend === 'pglite') {
    await sql(admin, `SET ROLE ${role}`);
    try {
      return await work(admin);
    } finally {
      await sql(admin, 'RESET ROLE');
    }
  }
  const login = new URL(admin);
  login.username = role;
  login.password = 'proof';
  try {
    return await work(login.href);
  } finally {
    await sql(admin, `DROP OWNED BY ${role}; DROP ROLE ${role}`);
  }
}

export async function loadSchema(url: string): Promise<void> {
  await sql(url, SCHEMA_SQL);
}

/** The name the server gives, which `--database` has to repeat. PGlite calls every database so, whatever the address says. */
export const databaseIn = (url: string): string => {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  return name === 'postgres' ? 'template1' : name;
};

/** `accounts: false`: nobody has an account at Stripe or Auth0, so a request can close without them. */
export async function loadFixture(url: string, given: { accounts?: false } = {}): Promise<void> {
  await sql(url, SCHEMA_SQL);
  await sql(url, SEED_SQL);
  if (given.accounts === false)
    await sql(url, 'UPDATE users SET stripe_customer_id = NULL, auth0_user_id = NULL');
}

/**
 * For the config of a test that is about something else: the accounts of the seeded people at Stripe and Auth0
 * are handled. Without it a request rightly stays open, because nobody deletes them there.
 */
export const ACCOUNTS_HANDLED = `
saas:
  - { type: stripe, identity: { customerId: { column: stripe_customer_id } } }
  - { type: auth0, identity: { userId: { column: auth0_user_id } } }
`;

/** Every personal-data value in seed.sql. None may appear in results, logs or masked output. */
export const SEED_PII = [
  'alice.liddell@wonderland-mail.net',
  'bob.marley.reggae@islandnet.org',
  'carol.danvers@starforce-hq.io',
  'Alice Liddell',
  'Bobby Marlowe',
  'Carol Danvers',
  '+44 20 7946 0958',
  '+1 (415) 555-0199',
  '+49 30 901820',
  '198.51.100.23',
  '198.51.100.24',
  '203.0.113.77',
  '192.0.2.144',
  '1990-05-04',
  '1985-02-06',
  '1979-11-30',
  '7 Rabbit Hole Lane',
  '56 Hope Road',
  '1 Hala Way',
  'OX1 3BG',
  'Oxfordshire',
  'Kingstonville',
  'Berlinchen',
  'Please call me back',
  'cus_Alice00000001',
  'cus_Bob000000002',
  'auth0|alice0001',
  'auth0|bob0002',
] as const;

/** Assert that a serialized value contains none of the seed PII strings. */
export function findPii(value: unknown): string[] {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return SEED_PII.filter((p) => text.includes(p));
}
