/**
 * The engine on an SQLite file. Every decision about rows is made by the same code as for PostgreSQL; here is
 * only what a file does differently from a server. The evidence is in `test/integration/sqlite-*.int.test.ts`,
 * which run on `node:sqlite` and on `better-sqlite3`.
 *
 * What works: `discover`, the search for one person, `export`, and `delete` or `anonymize` without `--apply`.
 * The file is opened read-only for all of them. Changing the file (`delete --apply`) is open to the command
 * line where an independent review ran the proofs, and refused everywhere else: see `RELEASED`.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { CommitUnknownError, StonekeepError } from '../errors.js';
import { normalizeName } from '../normalize.js';
import { openSqliteFile, sqliteDrivers, type SqliteDriver, type SqliteFile } from '../optional.js';
import { getColumn, type Catalog, type TableInfo } from './catalog.js';
import { valueKind } from './coltypes.js';
import type { Dialect } from './dialect.js';
import {
  PostgresConnector,
  type Gate,
  type PostgresConnectorOptions,
  type Types,
} from './postgres.js';
import { EngineStop, subjectNotUnique, type Surroundings } from './scope.js';
import { exportTypes, q, qt, sanitizeDbError } from './sql.js';
import {
  catalogOf,
  codeOf,
  MAIN,
  readWorld,
  schemaMarkSqlite,
  sqlite,
  surroundingsOf,
  type SqliteWorld,
} from './sqlite-catalog.js';
import { eventsThatReach } from './sqlite-triggers.js';
import { defineFunctions, FUNCTIONS, render } from './sqlite-sql.js';
import {
  CONFIRMED_BY_RUN,
  type DatabaseTarget,
  type ErasureCheck,
  type ScopeFinding,
  type UncoveredTable,
} from './types.js';
import type { Unseen } from './ways-out.js';

/**
 * The switch of the tests: with this very object the write path opens on any system, for the proofs. Nothing of
 * the program passes it. No flag, variable or config is ever read for either switch.
 */
export const PROOF: unique symbol = Symbol('stonekeep sqlite write path, for its proofs');

/**
 * The switch of the program, passed by `createPostgresConnector` when the command line asks for a real run. It
 * opens the write path only where an independent review ran the proofs: see `sqliteWritesHere`.
 */
export const RELEASED: unique symbol = Symbol('stonekeep sqlite write path, where it was proven');

/** The systems the proofs of the write path were run on, with both drivers, by somebody else. */
export const SQLITE_WRITES_PROVEN_ON: readonly string[] = ['linux', 'win32'];

export type SqliteWritesHere =
  { driver: SqliteDriver } | { refused: 'platform' | 'node'; platform: string; node: string };

/**
 * May a run of the program change an SQLite file in this process? Only on a system of the list, and only
 * through `node:sqlite` of Node.js 22.13 or later (older ones have it behind a flag, as an experiment) or through
 * `better-sqlite3`. Everything else was never checked, and is refused before a file is opened.
 */
export function sqliteWritesHere(
  here: { platform?: string; node?: string; drivers?: readonly SqliteDriver[] } = {},
): SqliteWritesHere {
  const platform = here.platform ?? process.platform;
  const node = here.node ?? process.versions.node;
  const drivers = here.drivers ?? sqliteDrivers();
  if (!SQLITE_WRITES_PROVEN_ON.includes(platform)) return { refused: 'platform', platform, node };
  const [major = 0, minor = 0] = node.split('.').map(Number);
  if (drivers.includes('node:sqlite') && (major > 22 || (major === 22 && minor >= 13)))
    return { driver: 'node:sqlite' };
  if (drivers.includes('better-sqlite3')) return { driver: 'better-sqlite3' };
  return { refused: 'node', platform, node };
}

/** Said by the engine to a caller that is not the command line with `--apply`. */
export const WRITES_REFUSED =
  'Changing an SQLite file is refused here: only `stonekeep delete --apply` on the command line does it. Nothing was changed. The plan without --apply and the export work.';

const SYSTEMS: Readonly<Record<string, string>> = { darwin: 'macOS', freebsd: 'FreeBSD' };
/** Said by the engine; the command line says the same in Polish before it opens anything. */
export const writesRefusedHere = (here: Exclude<SqliteWritesHere, { driver: unknown }>): string =>
  here.refused === 'platform'
    ? `Changing an SQLite file was checked on Linux and Windows only, and this system is ${SYSTEMS[here.platform] ?? here.platform}: it was not checked here. Nothing was opened or changed. The plan without --apply and the export work.`
    : `Changing an SQLite file needs the SQLite of Node.js 22.13 or later, or the package better-sqlite3, and this Node.js ${here.node} has neither. Nothing was opened or changed. The plan without --apply and the export work.`;

interface Answer {
  rows: Record<string, unknown>[];
  rowCount: number;
}

/** Primary result codes of SQLite, for the driver that gives a number. */
const CODES: Readonly<Record<number, string>> = {
  1: 'SQLITE_ERROR',
  5: 'SQLITE_BUSY',
  6: 'SQLITE_LOCKED',
  8: 'SQLITE_READONLY',
  9: 'SQLITE_INTERRUPT',
  10: 'SQLITE_IOERR',
  11: 'SQLITE_CORRUPT',
  13: 'SQLITE_FULL',
  14: 'SQLITE_CANTOPEN',
  19: 'SQLITE_CONSTRAINT',
  20: 'SQLITE_MISMATCH',
  23: 'SQLITE_AUTH',
  26: 'SQLITE_NOTADB',
};
const CONSTRAINTS: Readonly<Record<number, string>> = {
  275: 'SQLITE_CONSTRAINT_CHECK',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
  1299: 'SQLITE_CONSTRAINT_NOTNULL',
  1555: 'SQLITE_CONSTRAINT_PRIMARYKEY',
  1811: 'SQLITE_CONSTRAINT_TRIGGER',
  2067: 'SQLITE_CONSTRAINT_UNIQUE',
};

/**
 * What a driver threw, as the engine reads an error of PostgreSQL: a code, and the name of a table or column
 * where SQLite itself names one. The text of SQLite is not kept: `RAISE(ABORT, …)` of a trigger puts whatever
 * the file says into it.
 */
/** SQLite compares the names of tables without the case of ASCII letters. */
const fold = (name: string): string => name.replace(/[A-Z]/g, (c) => c.toLowerCase());

export function sqliteError(error: unknown): Error {
  if (error instanceof StonekeepError) return error;
  const {
    code,
    errcode,
    message = '',
  } = error as {
    code?: unknown;
    errcode?: unknown;
    message?: string;
  };
  let name =
    typeof errcode === 'number'
      ? (CONSTRAINTS[errcode] ?? CODES[errcode & 0xff] ?? 'SQLITE_ERROR')
      : typeof code === 'string' && /^SQLITE_[A-Z_]+$/.test(code)
        ? code
        : undefined;
  // A comparison that exists only inside the program of the shop (`COLLATE` with a name of its own). Its name
  // comes from the file and is not repeated.
  if (/^no such collation sequence: /.test(message))
    return new StonekeepError(
      'DATABASE',
      'The file uses a collation of its application (COLLATE with a name that only that program defines), so SQLite cannot compare those texts in this connection. Nobody here can tell which rows such a comparison reaches. Nothing was changed.',
    );
  if (name === undefined) return new Error('database driver error');
  // What the catalog named a moment ago is not there any more: the codes by which the engine knows that.
  if (/^no such table: /.test(message)) name = '42P01';
  else if (/^no such column: /.test(message)) name = '42703';
  const failed =
    /^(?:UNIQUE|NOT NULL) constraint failed: ([\p{L}_][\p{L}\p{N}_$]*)\.([\p{L}_][\p{L}\p{N}_$]*)$/u.exec(
      message,
    );
  return Object.assign(new Error('database error'), {
    code: name,
    severity: 'ERROR',
    ...(failed ? { table: failed[1], column: failed[2] } : {}),
  });
}

/** A value of SQLite as the text the driver of PostgreSQL would give: digits, a text, bytes as `\x…`. */
const asText = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isInteger(value) ? value.toFixed(1) : String(value);
  if (value instanceof Uint8Array) return `\\x${Buffer.from(value).toString('hex')}`;
  return typeof value === 'boolean' ? String(value) : null;
};

const WRITES = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;

/**
 * One open file that answers like the driver of PostgreSQL: text values, `$1`, `rowCount`. It also counts what
 * its own statements changed, for the comparison before COMMIT.
 */
export class SqliteSession {
  /** Rows changed by the statements of this session since the transaction began, without triggers and cascades. */
  changed = 0;
  constructor(readonly file: SqliteFile) {}

  query(
    input: string | { text: string; values?: unknown[] },
    params: readonly unknown[] = [],
  ): Promise<Answer> {
    try {
      return Promise.resolve(this.run(input, params));
    } catch (error) {
      return Promise.reject(sqliteError(error));
    }
  }

  /** Rows with the values as SQLite keeps them (numbers, texts, bytes), for a copy. */
  natural(text: string, params: readonly unknown[]): Record<string, unknown>[] {
    try {
      return this.file.prepare(render(text, params)).all();
    } catch (error) {
      throw sqliteError(error);
    }
  }

  private run(
    input: string | { text: string; values?: unknown[] },
    params: readonly unknown[],
  ): Answer {
    const { text, values = params } = typeof input === 'string' ? { text: input } : input;
    const statement = this.file.prepare(render(text, values));
    if (!statement.reader) {
      const { changes } = statement.run();
      if (WRITES.test(text)) this.changed += changes;
      return { rows: [], rowCount: WRITES.test(text) ? changes : 0 };
    }
    const rows = statement.all();
    return {
      rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, asText(v)]))),
      rowCount: rows.length,
    };
  }
}

/**
 * Where the file is. The variable holds a path or a `file:` URL of a file on this computer. A database in
 * memory is nobody's data, and a URL with options (`?mode=`, `?immutable=`) would decide how the file is opened
 * instead of the engine.
 */
export function sqlitePath(address: string, cwd = process.cwd()): string {
  const refuse = (why: string): never => {
    throw new StonekeepError(
      'CONFIG',
      `${why} Give the path of the SQLite file, or a file: URL without options. Nothing was read.`,
    );
  };
  const text = address.trim();
  if (text === '' || /^(?:file:)?:memory:/i.test(text) || /^file::memory:/i.test(text))
    return refuse('A database in memory cannot be read.');
  if (/^[a-z][a-z0-9+.-]{1,}:/i.test(text) && !/^file:/i.test(text) && !/^[a-z]:[\\/]/i.test(text))
    return refuse('This address is not a file.');
  if (/^file:/i.test(text)) {
    if (/[?#]/.test(text)) return refuse('A file: URL with options is not taken.');
    try {
      return fileURLToPath(text);
    } catch {
      return refuse('This file: URL names no file of this computer.');
    }
  }
  return isAbsolute(text) ? text : resolve(cwd, text);
}

/** The first bytes of every SQLite file. */
const MAGIC = Buffer.from('SQLite format 3\u0000', 'latin1');

/**
 * Other SQLite files in the folder of this one, by their first bytes: a second database that the application
 * attaches (ATTACH), a copy, a backup. Nothing here opens them. Only their number is told.
 */
export function sqliteFilesBeside(address: string): number {
  let path: string;
  try {
    path = realpathSync(sqlitePath(address));
  } catch {
    return 0;
  }
  const folder = dirname(path);
  let found = 0;
  for (const name of readdirSync(folder)) {
    const file = join(folder, name);
    if (file === path || /-(?:wal|shm|journal)$/.test(name)) continue;
    try {
      if (!statSync(file).isFile()) continue;
      const head = Buffer.alloc(MAGIC.length);
      const fd = openSync(file, 'r');
      try {
        readSync(fd, head, 0, MAGIC.length, 0);
      } finally {
        closeSync(fd);
      }
      if (head.equals(MAGIC)) found += 1;
    } catch {
      // a file nobody may read is not counted
    }
  }
  return found;
}

const notProven = (): EngineStop =>
  new EngineStop(
    'changes_not_counted',
    'SQLite did not say how many rows this run changed, so nobody could notice an unplanned change. Nothing was changed.',
  );

export class SqliteConnector extends PostgresConnector {
  protected override readonly sql: Dialect = sqlite;
  private session: SqliteSession | undefined;
  private readonly driver: SqliteDriver | undefined;
  private readonly proved: boolean;
  /** Why a real run is refused, in a sentence. */
  private readonly refusal: string;
  /** Set only while a run that may change the file is open. */
  private writing = false;
  /** The run in the words of a stop: an anonymization that was rolled back is not called a deletion. */
  private what: 'deletion' | 'anonymization' = 'deletion';
  /** Before the first change: every table with its number of rows, and what SQLite counted so far. */
  private before: { total: number; rows: Map<string, number> } | undefined;
  /** The rows of the plan that go or change, by table, as the engine handed them over before the gate. */
  private does: { deleted: ReadonlySet<string>; changed: ReadonlySet<string> } | undefined;
  private planned:
    | {
        ids: Parameters<PostgresConnector['largeObjects']>[2];
        going: Parameters<PostgresConnector['largeObjects']>[3];
      }
    | undefined;

  constructor(
    options: PostgresConnectorOptions,
    internal: {
      driver?: SqliteDriver;
      writes?: typeof PROOF | typeof RELEASED;
      /** For tests of the refusal: the system and the Node.js this process is taken for. */
      platform?: string;
      node?: string;
    } = {},
  ) {
    super({
      ...options,
      config: {
        ...options.config,
        // `public` is the default for PostgreSQL. A file has one database, and SQLite calls it `main`.
        connection: { ...options.config.connection, schema: MAIN },
      },
    });
    if (!['public', MAIN].includes(options.config.connection.schema))
      throw new StonekeepError(
        'CONFIG',
        `connection.schema: an SQLite file has one database, "main". Leave the line out. Nothing was read.`,
      );
    const here =
      internal.writes === RELEASED
        ? sqliteWritesHere({
            ...(internal.platform !== undefined ? { platform: internal.platform } : {}),
            ...(internal.node !== undefined ? { node: internal.node } : {}),
            ...(internal.driver !== undefined ? { drivers: [internal.driver] } : {}),
          })
        : undefined;
    this.driver = internal.driver ?? (here && 'driver' in here ? here.driver : undefined);
    this.proved = internal.writes === PROOF || (here !== undefined && 'driver' in here);
    this.refusal =
      here !== undefined && 'refused' in here ? writesRefusedHere(here) : WRITES_REFUSED;
  }

  /** Results and reports name the database: a person reads "SQLite" and not the id of the connector. */
  override get server(): 'sqlite' {
    return 'sqlite';
  }

  protected override targetOf(): Promise<DatabaseTarget> {
    const database = basename(sqlitePath(this.url));
    return Promise.resolve({ server: 'sqlite', host: null, port: null, database, user: null });
  }

  /** The file, checked before anything is opened: it is there, and it is a file. */
  private path(): string {
    const path = sqlitePath(this.url);
    if (!existsSync(path) || !statSync(path).isFile())
      throw new StonekeepError(
        'DATABASE',
        'The SQLite file of the address does not exist. Nothing was created, read or changed.',
      );
    return path;
  }

  protected override async withClient<T>(
    context: string,
    _types: Types,
    fn: (client: pg.Client) => Promise<T>,
  ): Promise<T> {
    const writes = this.writing;
    if (writes && !this.proved) throw new StonekeepError('SAFETY', this.refusal);
    let file: SqliteFile | undefined;
    try {
      file = openSqliteFile(this.path(), {
        readOnly: !writes,
        timeoutMs: this.config.connection.lockTimeoutMs,
        ...(this.driver ? { driver: this.driver } : {}),
      });
      // Views and triggers of the file may not call the functions defined below, or any other of a program.
      file.exec('PRAGMA trusted_schema = OFF');
      if (writes) {
        // The declared keys decide what a deletion takes along, so they have to work in this connection,
        // whatever the programs that write the file do.
        file.exec('PRAGMA foreign_keys = ON');
        file.exec('PRAGMA recursive_triggers = OFF');
      } else file.exec('PRAGMA query_only = ON');
      defineFunctions(file);
      const session = new SqliteSession(file);
      const client = session as unknown as pg.Client;
      const asked = writes ? 'foreign_keys' : 'query_only';
      const set = new SqliteSession(file).query(`SELECT ${asked} AS v FROM pragma_${asked}`);
      if ((await set).rows[0]?.['v'] !== '1')
        throw new StonekeepError(
          'DATABASE',
          `SQLite did not take the setting ${asked}. Nothing was read or changed.`,
        );
      this.session = session;
      return await fn(client);
    } catch (error) {
      // Always a word for what was being done, also for a caller that gave none.
      throw sanitizeDbError(
        sqliteError(error),
        typeof (context as unknown) === 'string' && context !== '' ? context : 'reading the file',
      );
    } finally {
      this.session = undefined;
      try {
        // An open transaction ends here without COMMIT.
        file?.close();
      } catch {
        // already closed
      }
    }
  }

  protected override async transaction<T>(
    client: pg.Client,
    begin: string,
    fn: () => Promise<T>,
    unchanged: () => boolean = () => false,
  ): Promise<T> {
    const readOnly = begin.includes('READ ONLY');
    if (!readOnly && !this.writing) throw new StonekeepError('SAFETY', this.refusal);
    // A write takes the file at once: nobody else writes until the end, and a busy file is said now.
    await client.query(readOnly ? 'BEGIN DEFERRED' : 'BEGIN IMMEDIATE');
    // The first read fixes what a read-only transaction sees until its end.
    await client.query('SELECT 1 FROM main.sqlite_schema LIMIT 1');
    if (this.session) this.session.changed = 0;
    this.before = undefined;
    try {
      const result = await fn();
      if (readOnly || unchanged()) await client.query('ROLLBACK').catch(() => undefined);
      else
        await client.query('COMMIT').catch(async (error: unknown) => {
          const { code = '' } = error as { code?: string };
          // A busy file or a key that is checked at the end: SQLite keeps the transaction open, and the
          // rollback below ends it. After any other error nobody knows what is in the file.
          if (!/^SQLITE_(?:BUSY|CONSTRAINT)/.test(code))
            throw new CommitUnknownError('the deletion');
          await client.query('ROLLBACK').catch(() => {
            throw new CommitUnknownError('the deletion');
          });
          throw error;
        });
      return result;
    } catch (error) {
      if (!(error instanceof CommitUnknownError))
        await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  /** The file itself: where it lies and which file of the disk it is. A copy of it is another database. */
  protected override serverMark(): Promise<string | undefined> {
    try {
      const path = realpathSync(this.path());
      const { dev, ino, birthtimeMs } = statSync(path);
      const { table, key } = this.config.subject;
      return Promise.resolve(JSON.stringify([path, dev, ino, birthtimeMs, MAIN, table, key]));
    } catch {
      return Promise.resolve(undefined);
    }
  }
  protected override planMark(): Promise<string | undefined> {
    return this.serverMark();
  }
  /** A file does not remember what became of a transaction: see `CONFIRMED_BY_RUN`. */
  protected override transactionId(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  override async checkErasure(subject: string, transactionId: string): Promise<ErasureCheck> {
    return this.withClient('erasure check', exportTypes, async (client) => ({
      server: await this.serverMark(),
      subjectFound: await this.onePerson(client, subject),
      ...(transactionId === CONFIRMED_BY_RUN
        ? { transaction: 'committed' as const, byRun: true as const }
        : { transaction: 'unknown' as const }),
    }));
  }

  protected override async introspect(client: pg.Client): Promise<Catalog> {
    return catalogOf(await readWorld(client), sqlite);
  }
  protected override async surroundings(client: pg.Client): Promise<Surroundings> {
    return surroundingsOf(await readWorld(client));
  }
  /**
   * Other SQLite files in the folder: a database the application attaches (ATTACH) is seen only by the
   * connection that attached it, and a copy of the file holds her rows as well. Nobody here opens them, so a
   * copy does not call itself whole and a plan names them.
   */
  private beside(): UncoveredTable[] {
    const files = sqliteFilesBeside(this.url);
    return files > 0 ? [{ table: '*', reason: 'not_readable', rows: files }] : [];
  }
  protected override blind(): Promise<UncoveredTable[]> {
    return Promise.resolve(this.beside());
  }

  /**
   * `=` of SQLite finds `WAS@x` for `was@x` in a column with NOCASE, and the number 7 for the text `7`. A row
   * that is only similar is nobody, and two similar rows are too many.
   */
  protected override async onePerson(client: pg.Client, subject: string): Promise<boolean> {
    const { table, key } = this.config.subject;
    const r = await client.query<{ same: string }>(
      `SELECT ${sqlite.eq(q(key), '$1')} AS same FROM ${qt(MAIN, table)} WHERE ${q(key)} = $1 LIMIT 2`,
      [subject],
    );
    if (r.rows.length > 1) throw subjectNotUnique();
    return String(r.rows[0]?.same) === '1';
  }
  protected override async schemaText(client: pg.Client): Promise<string> {
    return codeOf(await readWorld(client));
  }
  /** A file publishes nothing. Copies of the file itself (backups, a replica made by a tool) nobody sees from here. */
  protected override copies(
    ...[, deleted, changed]: Parameters<PostgresConnector['copies']>
  ): ReturnType<PostgresConnector['copies']> {
    // Asked just before `gate`, with the tables the plan deletes from and those it changes otherwise.
    this.does = { deleted: new Set(deleted), changed: new Set(changed) };
    return Promise.resolve({ refusals: [], sideEffects: [] });
  }
  /**
   * Bytes lie in the row itself and go with it. Asked just before `gate` with the rows of the plan, which the
   * gate needs to count what a key reaches by its collation (`byCollation`).
   */
  protected override largeObjects(
    ...[, , ids, going]: Parameters<PostgresConnector['largeObjects']>
  ): ReturnType<PostgresConnector['largeObjects']> {
    this.planned = { ids, going };
    return Promise.resolve({ hers: new Map(), shared: [], blind: false });
  }
  protected override schemaMark(client: pg.Client): Promise<string> {
    return schemaMarkSqlite(client);
  }
  /**
   * A trigger of SQLite is SQL of the file and nothing else: it can call no program, and a function it names
   * that is not built into SQLite does not exist in this connection, so its statement ends with an error and
   * the run with a rollback. What a trigger changes is counted before COMMIT (`watch`).
   */
  protected override unseen(): Promise<Unseen> {
    return Promise.resolve({ refused: [], trusted: [] });
  }

  override async delete(
    ...args: Parameters<PostgresConnector['delete']>
  ): ReturnType<PostgresConnector['delete']> {
    const [, mode, options = {}] = args;
    // A caller without types may leave the mode out. Nothing is planned for a run nobody named, and no
    // message is built around a missing word ("… during undefined").
    if ((mode as unknown) !== 'delete' && (mode as unknown) !== 'anonymize')
      throw new StonekeepError(
        'CONFIG',
        'Say what the run does: the mode is "delete" or "anonymize". Nothing was read.',
      );
    const changes = options.dryRun === false;
    this.what = mode === 'anonymize' ? 'anonymization' : 'deletion';
    // Before the file is opened at all.
    if (changes && !this.proved) throw new StonekeepError('SAFETY', this.refusal);
    this.writing = changes;
    try {
      const result = await super.delete(...args);
      const beside = this.beside();
      return beside.length === 0
        ? result
        : { ...result, uncovered: [...(result.uncovered ?? []), ...beside] };
    } finally {
      this.writing = false;
      this.planned = undefined;
      this.does = undefined;
    }
  }

  override async canonicalKey(subject: string): Promise<string> {
    return this.withClient('subject key', exportTypes, async (client) => {
      const { table, key } = this.config.subject;
      const info = (await this.introspect(client)).tables.get(table);
      const type = info && getColumn(info, key)?.udtName;
      return type === 'int8' && /^\s*[+-]?\d+\s*$/.test(subject)
        ? BigInt(subject.trim().replace(/^\+/, '')).toString()
        : subject;
    });
  }

  override async mentionsPerson(subject: string, text: string): Promise<boolean> {
    return this.withClient('reason check', exportTypes, async (client) => {
      const { table, key } = this.config.subject;
      const info = (await this.introspect(client)).tables.get(table);
      const columns = (info?.columns ?? []).filter((c) => valueKind(c) === 'text');
      const r = await client.query<Record<string, string | null>>(
        `SELECT ${[key, ...columns.map((c) => c.name)].map((c) => `CAST(${q(c)} AS TEXT) AS ${q(c)}`).join(', ')} FROM ${qt(MAIN, table)} WHERE ${q(key)} = $1 LIMIT 1`,
        [subject],
      );
      const words = (value: string): string[] =>
        normalizeName(value)
          .split('_')
          .filter(
            (w) => w.length >= 4 && !/^(?:true|false|null|aktywny|active|klient|user)$/.test(w),
          );
      const said = new Set(words(text));
      return columns.some((c) => words(r.rows[0]?.[c.name] ?? '').some((w) => said.has(w)));
    });
  }

  /** The values as the file keeps them: a number as a number, a text as a text, bytes as `\x…`. */
  protected override async readRows(
    client: pg.Client,
    info: TableInfo,
    from: string,
    params: unknown[],
  ): Promise<Record<string, unknown>[]> {
    const rows = await Promise.resolve(
      (client as unknown as SqliteSession).natural(
        `SELECT ${info.columns.map((c) => q(c.name)).join(', ')} FROM ${from}`,
        params,
      ),
    );
    const value = (v: unknown): unknown => {
      if (typeof v === 'bigint')
        return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(v)
          : v.toString();
      return v instanceof Uint8Array ? `\\x${Buffer.from(v).toString('hex')}` : (v ?? null);
    };
    return rows.map((r) => Object.fromEntries(info.columns.map((c) => [c.name, value(r[c.name])])));
  }

  /** The clock of the database is the clock of this computer. */
  protected override sameDay(): Promise<void> {
    return Promise.resolve();
  }

  override assessBreach(): Promise<never> {
    return Promise.reject(
      new StonekeepError('CONFIG', '`breach` works only with PostgreSQL. Nothing was read.'),
    );
  }

  // ------------------------------------------------------------- may it run?

  protected override async gate(client: pg.Client, run: Gate): Promise<ScopeFinding[]> {
    const out = await super.gate(client, run);
    const world = await readWorld(client);
    const no = (table: string): void => {
      if (!out.some((f) => f.table === table && f.why === 'sqlite_table'))
        out.push({ table, cause: 'not_supported', rows: null, why: 'sqlite_table' });
    };
    const identities = await sqlite.other?.identities(client, run.catalog);
    for (const table of [...run.changing].sort()) {
      const real = world.tables.get(table);
      // A virtual table and the tables behind it are changed by its module, in ways no count here follows.
      if (real?.kind !== 'table') no(table);
      // Without a key and without a rowid two equal rows cannot be told apart.
      if (identities?.get(table)?.types[0] === 'digest') no(table);
      // SQLite refuses every change of a table whose key names no unique columns of its parent.
      if (world.keys.some((k) => k.broken && (k.table === table || k.parent === table))) no(table);
    }
    // The file's own rules would be read with the functions of this program.
    const own = new RegExp(`\\b(?:${FUNCTIONS.join('|')})\\s*\\(`, 'i');
    const texts = [
      ...[...world.tables.values()].map((t) => t.sql),
      ...world.triggers.map((t) => t.sql),
      ...world.indexes.map((i) => i.sql),
    ];
    if (run.changing.size > 0 && texts.some((sql) => own.test(sql))) no(run.config.subject.table);
    for (const one of await this.byCollation(client, world)) out.push(one);
    // A trigger that keeps a virtual table in step, as a shop does with its full-text index. The module of that
    // table moves rows in tables of its own, so the count after the run can never agree with the plan: the plan
    // says already that the run would be taken back, and does not only name the trigger.
    // Only an event the run really causes counts: a deletion fires no UPDATE trigger, and a table whose rows
    // are only updated fires no DELETE trigger. `UPDATE OF columns` counts as every UPDATE.
    const reach = eventsThatReach(
      world.triggers,
      [...world.tables.values()]
        .filter((t) => t.kind === 'virtual' || t.kind === 'shadow')
        .map((t) => t.name),
    );
    const { does } = this;
    for (const table of [...run.changing].sort()) {
      const events = reach.get(fold(table));
      const deletes = does === undefined || does.deleted.has(table);
      const updates = does === undefined || does.changed.has(table);
      if (!((deletes && events?.has('delete')) || (updates && events?.has('update')))) continue;
      out.push({ table, cause: 'not_supported', rows: null, why: 'sqlite_trigger_virtual' });
    }
    return out;
  }

  /**
   * SQLite follows a foreign key by the collation of the PARENT column: under `login TEXT UNIQUE COLLATE
   * NOCASE` the child rows `Bogna` and `BOGNA` both belong to the parent `Bogna`, and a cascade or SET NULL
   * reaches both. The plan compares sign by sign and holds only the first. The other rows are counted here, with
   * SQLite's own comparison, and named: nobody has said whose they are. NOCASE folds only the 26 letters of
   * ASCII and RTRIM only spaces at the end, as SQLite does it. A collation of the application does not exist in
   * this connection, so nothing can be counted and the key is refused with that reason.
   */
  private async byCollation(client: pg.Client, world: SqliteWorld): Promise<ScopeFinding[]> {
    const out: ScopeFinding[] = [];
    const { planned } = this;
    for (const key of world.keys) {
      const hers = key.parent === undefined ? [] : (planned?.going.get(key.parent) ?? []);
      const loose = key.collations.map((names) => names.filter((name) => name !== 'BINARY'));
      if (key.parent === undefined || key.broken || hers.length === 0) continue;
      if (loose.every((names) => names.length === 0)) continue;
      const columns = [...key.columns];
      if (loose.flat().some((name) => name !== 'NOCASE' && name !== 'RTRIM')) {
        out.push({
          table: key.table,
          cause: 'not_supported',
          rows: null,
          columns,
          why: 'sqlite_collation',
        });
        continue;
      }
      const params: unknown[] = [];
      const among = planned?.ids.among(key.parent, hers, params) ?? '0';
      const pairs = key.columns.map((column, i) => ({
        child: `c.${q(column)}`,
        parent: `p.${q(key.refColumns[i] ?? '')}`,
        // Two indexes that disagree: each of their collations reaches rows.
        names: loose[i] ?? [],
      }));
      const reached = pairs
        .map(({ child, parent, names }) =>
          names.length === 0
            ? `${child} = ${parent} COLLATE BINARY`
            : `(${names.map((name) => `${child} = ${parent} COLLATE ${name}`).join(' OR ')})`,
        )
        .join(' AND ');
      const exactly = pairs.map(({ child, parent }) => sqlite.eq(child, parent)).join(' AND ');
      const rows = await this.count(
        client,
        `SELECT count(*) AS n FROM ${qt(MAIN, key.table)} AS c WHERE EXISTS (SELECT 1 FROM ${qt(MAIN, key.parent)} AS p WHERE ${among} AND ${reached} AND NOT (${exactly}))`,
        params,
      );
      if (rows > 0) out.push({ table: key.table, cause: 'collation_key', rows, columns });
    }
    return out;
  }

  // ----------------------------------------------------------- what changed?

  private async count(client: pg.Client, sql: string, params: unknown[] = []): Promise<number> {
    const n = Number((await client.query<{ n: string }>(sql, params)).rows[0]?.n);
    if (!Number.isSafeInteger(n)) throw notProven();
    return n;
  }
  private async sizes(client: pg.Client): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const t of (await readWorld(client)).tables.values())
      if (t.kind !== 'view' && !t.unreadable)
        out.set(t.name, await this.count(client, `SELECT count(*) AS n FROM ${qt(MAIN, t.name)}`));
    return out;
  }

  /**
   * `total_changes()` counts every row that a statement of this connection inserted, changed or deleted, also
   * inside a trigger and by the action of a foreign key. Before the first change it is read once, with the
   * number of rows of every table.
   */
  protected override async countsChanges(client: pg.Client): Promise<void> {
    this.before = {
      total: await this.count(client, 'SELECT total_changes() AS n'),
      rows: await this.sizes(client),
    };
    if (this.session) this.session.changed = 0;
  }

  /**
   * After the last change: SQLite has to have counted exactly the rows of the plan, and every table has to hold
   * exactly as many rows as the plan leaves. A difference is explained only by rows that a trigger added to a
   * table a person accepted; anything else ends with a rollback.
   */
  protected override watch(client: pg.Client): ReturnType<PostgresConnector['watch']> {
    return Promise.resolve(async ({ done, effects }, accepts) => {
      const { before, session } = this;
      if (!before || !session) throw notProven();
      const own = session.changed;
      const cascades = [...effects.values()];
      const expected = own + cascades.reduce<number>((n, x) => n + (x ?? 0), 0);
      const found = (await this.count(client, 'SELECT total_changes() AS n')) - before.total;
      const after = await this.sizes(client);
      // Table by table: more or fewer rows than the plan leaves. A table that a key of the plan reaches is
      // counted by `effects`, which does not say whether its rows went or lost a link.
      const off: { table: string; rows: number }[] = [];
      for (const table of new Set([...before.rows.keys(), ...after.keys()])) {
        if (effects.has(table)) continue;
        const rows =
          (after.get(table) ?? 0) - (before.rows.get(table) ?? 0) + (done.get(table)?.deleted ?? 0);
        if (rows !== 0) off.push({ table, rows });
      }
      if (found === expected && off.length === 0 && !cascades.includes(null)) return [];
      const explained =
        !cascades.includes(null) &&
        off.length > 0 &&
        off.every((g) => g.rows > 0) &&
        off.reduce((n, g) => n + g.rows, 0) === found - expected;
      const strange = off.filter((g) => !accepts(g.table));
      if (explained && strange.length === 0)
        return off.map((g) => ({ ...g, cause: 'trigger_table' as const }));
      if (explained)
        throw new EngineStop(
          'unplanned_change',
          `The ${this.what} also added rows outside the plan, through a trigger: ${strange.map((g) => `${g.table} (${g.rows})`).join(', ')}. Everything was rolled back.`,
          strange.map((g) => ({ ...g, cause: 'unplanned_change', noAccept: true })),
        );
      const tables = [
        ...new Set([
          ...[...done].filter(([, d]) => d.deleted + d.updated > 0).map(([t]) => t),
          ...off.map((g) => g.table),
        ]),
      ].sort();
      throw new EngineStop(
        'unplanned_change',
        `The ${this.what} changed ${found} rows and the plan explains ${expected}, probably through a trigger or a cascade of: ${tables.join(', ')}. Everything was rolled back.`,
        tables.map((table) => ({
          table,
          cause: 'unplanned_change',
          rows: found - expected,
          noAccept: true,
        })),
      );
    });
  }
}
