/**
 * SQLite files for the integration tests, with invented data only. Each file is made in a folder of its own
 * and goes with its test. Every suite runs on both drivers: the module of Node.js and `better-sqlite3`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import type { ConnectorConfig } from '../../src/engine/config.js';
import { loadEngineContext, parseConnectorConfig } from '../../src/engine/index.js';
import type { EngineEvent } from '../../src/engine/types.js';
import { PROOF, SqliteConnector } from '../../src/engine/sqlite.js';
import { sqliteDrivers, type SqliteDriver } from '../../src/optional.js';
import { CONNECTOR_YAML, FIXTURE_DIR } from './harness.js';

const require = createRequire(import.meta.url);

export const DRIVERS: readonly SqliteDriver[] = sqliteDrivers();

/** A plain connection for the tests themselves: what a program of the shop would have. */
export interface Plain {
  exec: (sql: string) => void;
  all: <T = Record<string, unknown>>(sql: string) => T[];
  close: () => void;
}
interface NodeDb {
  exec: (sql: string) => void;
  prepare: (sql: string) => { all: () => unknown[] };
  close: () => void;
}
/** `schema`: the statements of the file may be rewritten (`writable_schema`), which Node refuses by default. */
export function open(path: string, options: { timeout?: number; schema?: true } = {}): Plain {
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (
      path: string,
      options: { enableForeignKeyConstraints: boolean; timeout: number; defensive?: boolean },
    ) => NodeDb;
  };
  // As most programs open a file: the keys are declared and not enforced.
  const db = new DatabaseSync(path, {
    enableForeignKeyConstraints: false,
    timeout: options.timeout ?? 0,
    ...(options.schema === true ? { defensive: false } : {}),
  });
  return {
    exec: (sql) => {
      db.exec(sql);
    },
    all: <T>(sql: string) => db.prepare(sql).all() as T[],
    close: () => {
      db.close();
    },
  };
}

const OTHER = fileURLToPath(new URL('./sqlite-other-process.mjs', import.meta.url));

/**
 * The same file open in ANOTHER process, as the application of the shop has it. A second connection inside the
 * process of the test proves nothing about locks: with `better-sqlite3` there are two SQLite libraries in one
 * process then, and on Linux and macOS a lock belongs to the process, so they do not see each other's.
 */
export interface OtherProcess {
  exec: (sql: string) => Promise<void>;
  all: <T = Record<string, unknown>>(sql: string) => Promise<T[]>;
  close: () => Promise<void>;
}
interface Answer {
  ready?: true;
  rows?: unknown[];
  error?: string;
}
export async function otherProcess(path: string): Promise<OtherProcess> {
  const child = spawn(process.execPath, [OTHER, path], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const answer = async (): Promise<Answer> => {
    const next = await lines.next();
    if (next.done === true) throw new Error('the other process ended early');
    return JSON.parse(next.value) as Answer;
  };
  const ask = async (sql: string, rows: boolean): Promise<unknown[]> => {
    child.stdin.write(`${JSON.stringify({ sql, rows })}\n`);
    const said = await answer();
    if (said.error !== undefined) throw new Error(said.error);
    return said.rows ?? [];
  };
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    const ended = new Promise((resolve) => child.once('exit', resolve));
    child.stdin.end(`${JSON.stringify({ end: true })}\n`);
    await ended;
  };
  onTestFinished(close);
  if ((await answer()).ready !== true) throw new Error('the other process did not open the file');
  return {
    exec: async (sql) => {
      await ask(sql, false);
    },
    all: async <T>(sql: string) => (await ask(sql, true)) as T[],
    close,
  };
}
/** One statement of another process, while this one waits: what it answered, an error as text. */
export function otherProcessOnce(path: string, sql: string): { error?: string } {
  const done = spawnSync(process.execPath, [OTHER, path, sql], { encoding: 'utf8' });
  return JSON.parse(done.stdout.trim()) as { error?: string };
}

/** A new file with this SQL in it. The folder goes when the test ends. */
export function newFile(sql: string, name = 'sklep.sqlite'): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-sqlite-'));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const path = join(dir, name);
  const db = open(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
  return path;
}

export const query = <T = Record<string, unknown>>(path: string, sql: string): T[] => {
  const db = open(path);
  try {
    return db.all<T>(sql);
  } finally {
    db.close();
  }
};
export const count = (path: string, table: string, where = '1'): number =>
  Number(query<{ n: number }>(path, `SELECT count(*) AS n FROM ${table} WHERE ${where}`)[0]?.n);

/** The shop of `fixtures/postgres-shop` in the words of SQLite: the same tables, keys and rows. */
export const shopSql = (): string => {
  const schema = readFileSync(`${FIXTURE_DIR}schema.sql`, 'utf8')
    .replace(/\bSERIAL PRIMARY KEY\b/g, 'INTEGER PRIMARY KEY')
    .replace(/\bBIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY\b/g, 'INTEGER PRIMARY KEY')
    .replace(/\bINET\b/g, 'TEXT')
    .replace(/\bTIMESTAMPTZ\b/g, 'DATETIME')
    .replace(/\bDEFAULT now\(\)/g, 'DEFAULT CURRENT_TIMESTAMP');
  const seed = readFileSync(`${FIXTURE_DIR}seed.sql`, 'utf8').replace(/^SELECT setval.*$/gm, '');
  return `${schema}\n${seed}`;
};

export const shopYaml = (): string =>
  readFileSync(CONNECTOR_YAML, 'utf8')
    .replace('connector: postgres', 'connector: sqlite')
    .replace(/^ {2}schema: public\n/m, '');

const ctx = loadEngineContext(CONNECTOR_YAML);

/** The connector of the program: it cannot change a file. `writes`: the one of the proofs. */
export function connector(
  path: string,
  driver: SqliteDriver,
  options: {
    yaml?: string;
    writes?: boolean;
    events?: EngineEvent[];
    config?: (c: ConnectorConfig) => ConnectorConfig;
    /** Without the data map of the shop: columns are known by the rules alone. */
    rulesOnly?: boolean;
  } = {},
): SqliteConnector {
  const { config } = parseConnectorConfig(options.yaml ?? shopYaml(), CONNECTOR_YAML);
  return new SqliteConnector(
    {
      config: options.config ? options.config(config) : config,
      url: path,
      pii: options.rulesOnly ? { ...ctx.pii, datamap: undefined } : ctx.pii,
      ...(options.events ? { logger: (e: EngineEvent) => options.events?.push(e) } : {}),
    },
    { driver, ...(options.writes ? { writes: PROOF } : {}) },
  );
}
