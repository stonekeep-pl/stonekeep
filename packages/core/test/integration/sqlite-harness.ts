/**
 * SQLite files for the integration tests, with invented data only. Each file is made in a folder of its own
 * and goes with its test. Every suite runs on both drivers: the module of Node.js and `better-sqlite3`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
export function open(path: string, options: { timeout?: number } = {}): Plain {
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (
      path: string,
      options: { enableForeignKeyConstraints: boolean; timeout: number },
    ) => NodeDb;
  };
  // As most programs open a file: the keys are declared and not enforced.
  const db = new DatabaseSync(path, {
    enableForeignKeyConstraints: false,
    timeout: options.timeout ?? 0,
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
