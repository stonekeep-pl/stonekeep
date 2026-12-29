/**
 * The engine on MySQL and MariaDB. Every decision about rows is made by the same code as for
 * PostgreSQL; here is only what these servers do differently. The evidence is in
 * `test/integration/mysql-*.int.test.ts`, which run on both servers.
 */
import { randomBytes } from 'node:crypto';
import type { Connection, FieldPacket, QueryOptions, ResultSetHeader } from 'mysql2/promise';
import type pg from 'pg';
import { CommitUnknownError, StonekeepError } from '../errors.js';
import { normalizeName } from '../normalize.js';
import { loadOptional } from '../optional.js';
import { getColumn, type Catalog, type TableInfo } from './catalog.js';
import { ANSWER_MARGIN_MS } from './commit.js';
import { valueKind } from './coltypes.js';
import { exactly, type Dialect } from './dialect.js';
import {
  codeMark,
  exactName,
  introspectMysql,
  isMaria,
  mysql,
  namesOfServer,
  readDatabases,
  readNotes,
  readSurroundingsMysql,
  REGEX_LIMIT,
  schemaMarkMysql,
} from './mysql-catalog.js';
import { render } from './mysql-sql.js';
import { acceptances } from './fingerprint.js';
import type { Unseen } from './ways-out.js';
import {
  effectsOf,
  isFresh,
  isSeen,
  isUnread,
  keyOf,
  markIn,
  readWorld,
} from './mysql-triggers.js';
import {
  PostgresConnector,
  type Gate,
  type PostgresConnectorOptions,
  type Types,
} from './postgres.js';
import { EngineStop, subjectNotUnique, type Surroundings } from './scope.js';
import { peopleSql, shopConfig, shopOf, type ShopConfig, type ShopPerson } from './shop-config.js';
import { exportTypes, q, qt, sanitizeDbError } from './sql.js';
import {
  CONFIRMED_BY_RUN,
  type DatabaseTarget,
  type ErasureCheck,
  type RunNote,
  type ScopeFinding,
  type UncoveredTable,
  type UnsupportedReason,
} from './types.js';

import { serverName, SETTINGS_SQL, testedLine, testedList, whyUntested } from './mysql-tested.js';
export { TESTED_SERVERS, type TestedServer } from './mysql-tested.js';

/** Errors by which the server says that COMMIT did not happen: deadlock and lost certification. */
const ROLLED_BACK = new Set([1213, 3101]);
/** After these the transaction, or a part of it, is gone, whatever the next statement would do. */
const TRANSACTION_LOST = new Set([1205, 1213, 1317, 1969, 3024, 3101]);

interface Answer {
  rows: Record<string, unknown>[];
  rowCount: number;
}

/**
 * One connection that answers like the driver of PostgreSQL: text values, `$1`, `rowCount`. It also
 * counts what its own statements changed, for the comparison before COMMIT.
 */
export class MysqlSession {
  /** Rows really changed since the transaction began, without triggers and cascades. */
  changed = 0;
  maria = false;
  /** Errors that end only a statement of the search, and that the search expects. */
  mayEnd: ReadonlySet<number> = new Set();
  private lost = false;

  constructor(
    private readonly connection: Connection,
    private readonly timeoutMs: number,
  ) {
    // Without a listener a lost connection ends the process.
    connection.on('error', () => (this.lost = true));
  }

  async query(
    input: string | { text: string; values?: unknown[]; query_timeout?: number },
    params: readonly unknown[] = [],
  ): Promise<Answer> {
    const { text, values = params } = typeof input === 'string' ? { text: input } : input;
    // A server that gave up a transaction runs the next statement on its own and keeps it.
    if (this.lost && text !== 'ROLLBACK')
      throw new StonekeepError('DATABASE', 'The database gave up this transaction');
    const options: QueryOptions = {
      sql: render(text, values),
      typeCast: (field) => field.string('utf8'),
      timeout: this.timeoutMs + ANSWER_MARGIN_MS,
    };
    try {
      const [result] = (await this.connection.query(options)) as [unknown, FieldPacket[]];
      if (this.maria && text.includes(' REGEXP ')) {
        const [warnings] = (await this.connection.query('SHOW WARNINGS')) as unknown as [
          { Code: number }[],
        ];
        if (warnings.some((w) => w.Code === REGEX_LIMIT))
          throw Object.assign(new Error(), { errno: REGEX_LIMIT, sqlState: '42000' });
      }
      if (Array.isArray(result))
        return { rows: result as Record<string, unknown>[], rowCount: result.length };
      const { affectedRows, info } = result as ResultSetHeader;
      // An UPDATE answers with the rows it found; only "Changed: n" says how many are different now.
      this.changed += /^\s*UPDATE\b/i.test(text)
        ? Number(/\bchanged:\s*(\d+)/i.exec(info)?.[1] ?? 0)
        : affectedRows;
      return { rows: [], rowCount: affectedRows };
    } catch (error) {
      const { errno, code, sqlState, message } = error as {
        errno?: number;
        code?: string;
        sqlState?: string;
        message?: string;
      };
      if (
        sqlState === undefined ||
        (TRANSACTION_LOST.has(errno ?? 0) && !this.mayEnd.has(errno ?? 0))
      )
        this.lost = true;
      // The text of the server can hold values. The code and the number cannot.
      throw Object.assign(new Error('database error'), {
        errno,
        // A lock that another session holds: the table, as PostgreSQL names it, read from the statement.
        ...(LOCKED.has(errno ?? 0) ? lockedTable(text) : {}),
        // A right that is missing: the server names the table itself, as PostgreSQL does in 42501.
        ...(DENIED.has(errno ?? 0) ? deniedTable(message ?? '', text) : {}),
        // The driver knows the names of MySQL; MariaDB counts its own errors on from 1900.
        code: this.maria && (errno ?? 0) >= 1900 ? `MARIADB_${errno}` : (code ?? 'unknown'),
        ...(sqlState !== undefined ? { severity: 'ERROR' } : {}),
      });
    }
  }

  begin(): void {
    this.changed = 0;
  }
}

/** ER_LOCK_WAIT_TIMEOUT and ER_LOCK_NOWAIT: another session holds what this statement needs. */
const LOCKED = new Set([1205, 3572]);
/** ER_TABLEACCESS_DENIED_ERROR and ER_COLUMNACCESS_DENIED_ERROR: this login may not read all of a table. */
const DENIED = new Set([1142, 1143]);
/**
 * The table of `SELECT command denied to user 'u'@'h' for table 'db.t'` (MySQL; MariaDB writes `db`.`t`, and
 * 1143 `for column 'c' in table 't'`). Only a plain name is taken, never the login or anything else of the
 * message; without one, the table of a statement that names only one.
 */
export const deniedTable = (
  message: string,
  text: string,
): { table?: string; command?: string } => {
  const command = /^(SELECT|INSERT|UPDATE|DELETE) command denied/.exec(message)?.[1];
  const right = command === undefined ? {} : { command };
  const m =
    /(?:for|in) table [`']?(?:[^`'.\s]+[`']?\.[`']?)?([\p{L}_][\p{L}\p{N}_$]{0,63})[`']?$/u.exec(
      message,
    );
  return { ...(m?.[1] === undefined ? lockedTable(text) : { table: m[1] }), ...right };
};
/**
 * The table of a statement that names exactly one: only a name, never a value. A statement with `WITH`, or with
 * a second table in a subquery or a join, could have waited for any of them, so it names none.
 */
export const lockedTable = (text: string): { table?: string } => {
  if (/^\s*WITH\b/i.test(text)) return {};
  const names = new Set(
    [...text.matchAll(/\b(?:FROM|UPDATE|INTO|JOIN)\s+(?:"(?:[^"]|"")+"\.)?"((?:[^"]|"")+)"/gi)].map(
      (m) => (m[1] ?? '').replaceAll('""', '"'),
    ),
  );
  const bare = /\b(?:FROM|UPDATE|INTO|JOIN)\s+(?!")/i.test(text);
  const [only] = [...names];
  return names.size === 1 && !bare && only !== undefined ? { table: only } : {};
};

/**
 * MySQL from 8.0.22 may push a condition of an outer query into a derived table. Measured on 8.4.7 (Windows), and
 * by the cloud on the three builds of 8.0.46: a
 * condition outside a UNION ALL over a CTE lost a row that was there, so the phone of another person was not seen
 * (`standsIn` of own-values.ts). The session of the program goes without it, and is checked: a server or a proxy
 * that does not take the setting is refused rather than searched with a wrong answer possible.
 */
export async function withoutPushdown(client: pg.Client): Promise<void> {
  const [v] = (await client.query<{ v: string }>('SELECT VERSION() AS v')).rows;
  const [major = 0, minor = 0, patch = 0] = /^(\d+)\.(\d+)\.(\d+)/
    .exec(v?.v ?? '')
    ?.slice(1)
    .map(Number) ?? [0, 0, 0];
  if (major < 8 || (major === 8 && minor === 0 && patch < 22)) return;
  await client.query("SET SESSION optimizer_switch = 'derived_condition_pushdown=off'");
  const [s] = (await client.query<{ s: string }>('SELECT @@SESSION.optimizer_switch AS s')).rows;
  if (!/(?:^|,)derived_condition_pushdown=off(?:,|$)/.test(s?.s ?? ''))
    throw new StonekeepError(
      'DATABASE',
      `The server MySQL ${v?.v ?? '(version unknown)'} did not keep derived_condition_pushdown=off for this connection. With it on, MySQL left out a row of a search (measured on 8.4.7 and 8.0.46). A proxy or a pool of connections can drop the settings of a session: connect to the server directly. Nothing was read or changed.`,
    );
}

/**
 * Is the session in the database of the URL? Names of databases follow `lower_case_table_names`: 0 compares
 * them as written, 1 and 2 without regard to letter case. A rule nobody knows is no match.
 */
export function sameDatabase(asked: string, now: unknown, names: unknown): boolean {
  if (typeof now !== 'string') return false;
  const rule = typeof names === 'number' || typeof names === 'string' ? String(names) : '';
  if (rule === '0') return now === asked;
  return (rule === '1' || rule === '2') && now.toLowerCase() === asked.toLowerCase();
}

/**
 * What a person reads when the server refuses the login the database. On MySQL 8.0 rights that come only through a
 * role on a name with `\_` or on a pattern do not count (measured on 8.0.46; 8.4 counts them): that cause is
 * named where the server is 8.0 and a role is active, and with "if" where nobody could ask the server.
 */
export function refusedDatabase(
  database: string,
  server: { version: string; role: string | null } | undefined,
): string {
  const general = `The server does not let this login into the database "${database}" (ER_DBACCESS_DENIED_ERROR). Nothing was read or changed. Check the grants of this login, also those that come through a role.`;
  const cause = [
    'On MySQL 8.0 rights that come only through a role on a database name with `\\_` or on a pattern do not count.',
    'A login that keeps an active role stays refused, even with its own grant on such a name (measured on 8.0.46; MySQL 8.4 counts them). Ways out:',
    '- take the role from the login (or stop it being its default role) and grant the rights to the login directly;',
    '- move to MySQL 8.4;',
    '- grant the role the name without the backslash: then `_` stands for any one character, so the role also gets every other database whose name differs only there.',
  ].join('\n');
  if (server === undefined)
    return `${general}\nIf this server is MySQL 8.0 and the login has a role, this applies:\n${cause}`;
  const role = server.role !== null && server.role !== '' && server.role !== 'NONE';
  return /^8\.0\./.test(server.version) && !/mariadb/i.test(server.version) && role
    ? `${general}\n${cause}`
    : general;
}

/** `Connection` options from a URL. Nothing else of the URL reaches the driver. */
function address(url: string): {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: { rejectUnauthorized: true };
  allowPublicKeyRetrieval?: true;
} {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new StonekeepError('CONFIG', 'The database URL cannot be read');
  }
  if (u.protocol !== 'mysql:' && u.protocol !== 'mariadb:')
    throw new StonekeepError('CONFIG', 'The database URL must start with mysql:// or mariadb://');
  const database = decodeURIComponent(u.pathname.slice(1));
  if (database === '')
    throw new StonekeepError('CONFIG', 'The database URL must name the database: …/database');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return {
    host,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database,
    ...(/^(?:1|true|require|verify)/.test(u.searchParams.get('ssl') ?? '')
      ? { ssl: { rejectUnauthorized: true as const } }
      : {}),
    // Nobody stands between this program and the same computer; elsewhere the driver refuses.
    ...(/^(?:127\.0\.0\.1|localhost|::1)$/.test(host)
      ? { allowPublicKeyRetrieval: true as const }
      : {}),
  };
}

const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

const notProven = (): EngineStop =>
  new EngineStop(
    'changes_not_counted',
    'The server did not say how many rows this transaction changed, so a change outside the plan ' +
      'would go unnoticed. Nothing was changed. The login needs the PROCESS privilege, and a server ' +
      'with very many open transactions does not list them all: try again when it is less busy.',
  );

/**
 * The same number from the report of InnoDB, which is made anew for every question. It is a text with
 * statements of other people in it, so it counts only when exactly one transaction is ours.
 */
export function changedInReport(report: string, connection: string): number | undefined {
  const ours = report
    .split(/^---TRANSACTION /m)
    .slice(1)
    .flatMap((part) => {
      const lines = part.split(/\r?\n/);
      const at = lines.findIndex((l) => /^(?:MySQL|MariaDB) thread id \d+,/.test(l));
      return at > 0 && lines[at]?.split(/[ ,]/)[3] === connection ? [lines.slice(0, at)] : [];
    });
  const [lines, second] = ours;
  if (lines === undefined || second !== undefined) return undefined;
  const entries = lines.flatMap((l) => /(?:^|, )undo log entries (\d+)$/.exec(l)?.[1] ?? []);
  return entries.length > 1 ? undefined : Number(entries[0] ?? 0);
}

export class MysqlConnector extends PostgresConnector {
  protected override readonly sql: Dialect = mysql;
  private maria = false;
  private named = false;
  /** What really answered, not what the config says. */
  override get server(): 'mysql' | 'mariadb' {
    return this.maria ? 'mariadb' : 'mysql';
  }
  private session: MysqlSession | undefined;

  constructor(options: PostgresConnectorOptions) {
    const { connection } = options.config;
    super({
      ...options,
      config: {
        ...options.config,
        // `public` is the default for PostgreSQL. Here a schema is a database.
        connection:
          connection.schema === 'public'
            ? { ...connection, schema: address(options.url).database }
            : connection,
      },
    });
    // Until the server answers, the config says which one it is: a run that cannot connect names it too.
    this.maria = options.config.connector === 'mariadb';
  }

  protected override async withClient<T>(
    context: string,
    _types: Types,
    fn: (client: pg.Client) => Promise<T>,
  ): Promise<T> {
    const driver = await loadOptional(['mysql2'], () => import('mysql2/promise'));
    const { statementTimeoutMs, lockTimeoutMs } = this.config.connection;
    let connection: Connection | undefined;
    try {
      const { database, ...where } = address(this.url);
      // Without a default database, then `USE` and a check: the session is proved to be in the database of the
      // URL before anything else runs. Measured with tools/mysql-proof/roles-80.mjs: where the rights come only
      // through a role on a name with `\_` or on a pattern, MySQL 8.0.46 refuses the default database at connect
      // and `USE` alike, and 8.4.13 allows both; only full names would work there, and the program does not use
      // them. Such a refusal is said with its cause (`refusedDatabase`).
      connection = await driver.createConnection({
        ...where,
        charset: 'utf8mb4',
        connectTimeout: 10_000,
        enableKeepAlive: true,
      });
      // Before anything else. No statement of the program may run in another database than that of the URL.
      await connection.query(`USE \`${database.replaceAll('`', '``')}\``);
      const [here] = (await connection.query(
        'SELECT DATABASE() AS d, @@lower_case_table_names AS n',
      )) as unknown as [{ d: unknown; n: unknown }[]];
      if (!sameDatabase(database, here[0]?.d, here[0]?.n))
        throw new StonekeepError(
          'DATABASE',
          `After USE the connection is not in the database "${database}" of the URL. Nothing was read or changed.`,
        );
      const session = new MysqlSession(connection, statementTimeoutMs);
      const client = session as unknown as pg.Client;
      this.maria = session.maria = await isMaria(client);
      const lockSeconds = Math.max(1, Math.ceil(lockTimeoutMs / 1000));
      // Any of these can be set for the whole server, and some of them change what a statement does.
      await client.query('SET NAMES utf8mb4');
      for (const setting of [
        "sql_mode = 'ANSI_QUOTES,NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'",
        'autocommit = 1',
        'completion_type = 0',
        'foreign_key_checks = 1',
        'unique_checks = 1',
        // MySQL would refuse a deletion by key when it finds a full scan cheaper.
        'sql_safe_updates = 0',
        'sql_select_limit = 18446744073709551615',
        'sql_big_selects = 1',
        `innodb_lock_wait_timeout = ${lockSeconds}`,
        `lock_wait_timeout = ${lockSeconds}`,
        this.maria
          ? `max_statement_time = ${statementTimeoutMs / 1000}`
          : `max_execution_time = ${statementTimeoutMs}`,
        ...(this.maria
          ? ['check_constraint_checks = 1', "default_regex_flags = ''"]
          : // Otherwise the time a table was made can be a day old.
            ['information_schema_stats_expiry = 0']),
      ])
        await client.query(`SET SESSION ${setting}`);
      // `init_connect` of the server can set another one, and then a copy has `?` instead of `Ł`.
      const sets = await client.query<Record<'a' | 'b' | 'c', string>>(
        'SELECT @@character_set_client AS a, @@character_set_connection AS b, @@character_set_results AS c',
      );
      if (Object.values(sets.rows[0] ?? {}).some((x) => x !== 'utf8mb4') || sets.rows.length !== 1)
        throw new StonekeepError(
          'DATABASE',
          'The server does not keep the character set utf8mb4 for this connection, so letters would be lost. Nothing was read or changed.',
        );
      if (!this.maria) await withoutPushdown(client);
      this.session = session;
      if (!this.named) this.config = await namesOfServer(client, this.config);
      this.named = true;
      return await fn(client);
    } catch (error) {
      // ER_DBACCESS_DENIED_ERROR, at USE or later: no right of this login reaches the database, as the server
      // counts them. The connection usually still answers who the server is and which role is active.
      if ((error as { errno?: unknown }).errno === 1044) {
        const asked = connection
          ? await connection
              .query('SELECT VERSION() AS v, CURRENT_ROLE() AS r')
              .then(([rows]) => (rows as { v: unknown; r: unknown }[])[0])
              .catch(() => undefined)
          : undefined;
        throw new StonekeepError(
          'DATABASE',
          refusedDatabase(
            address(this.url).database,
            typeof asked?.v === 'string'
              ? { version: asked.v, role: typeof asked.r === 'string' ? asked.r : null }
              : undefined,
          ),
        );
      }
      throw sanitizeDbError(error, context);
    } finally {
      // `end` waits for the answer to a statement that may never come.
      await Promise.race([connection?.end().catch(() => undefined), wait(1000)]);
      connection?.destroy();
    }
  }

  protected override async transaction<T>(
    client: pg.Client,
    begin: string,
    fn: () => Promise<T>,
    unchanged: () => boolean = () => false,
  ): Promise<T> {
    const readOnly = begin.includes('READ ONLY');
    await client.query(
      `SET TRANSACTION ISOLATION LEVEL ${readOnly ? 'REPEATABLE READ' : 'READ COMMITTED'}`,
    );
    await client.query(
      `START TRANSACTION ${readOnly ? 'WITH CONSISTENT SNAPSHOT, READ ONLY' : 'READ WRITE'}`,
    );
    this.session?.begin();
    try {
      const result = await fn();
      if (readOnly || unchanged()) await client.query('ROLLBACK').catch(() => undefined);
      else
        await client.query('COMMIT').catch((error: unknown) => {
          if (ROLLED_BACK.has((error as { errno?: number }).errno ?? 0)) throw error;
          throw new CommitUnknownError('the deletion');
        });
      return result;
    } catch (error) {
      if (!(error instanceof CommitUnknownError))
        await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof EngineStop && this.unsure.size > 0)
        error.partly = [...this.unsure.keys()].sort();
      throw error;
    }
  }

  protected override serverMark(client: pg.Client): Promise<string | undefined> {
    const { host, port, database } = address(this.url);
    const { table, key } = this.config.subject;
    return client
      .query<Record<string, string>>(
        `SELECT ${this.maria ? '@@server_uid' : '@@server_uuid'} AS id, @@hostname AS host, @@port AS port`,
      )
      .then(
        ({ rows: [r] }) =>
          r === undefined
            ? undefined
            : JSON.stringify([
                ...[r.id, r.host, r.port, host, port, database],
                ...[this.config.connection.schema, table, key],
              ]),
        () => undefined,
      );
  }
  protected override planMark(client: pg.Client): Promise<string | undefined> {
    return this.serverMark(client);
  }

  /** These servers do not remember what became of a transaction: see `CONFIRMED_BY_RUN`. */
  protected override transactionId(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  override async checkErasure(subject: string, transactionId: string): Promise<ErasureCheck> {
    return this.withClient('erasure check', exportTypes, async (client) => ({
      server: await this.serverMark(client),
      subjectFound: await this.onePerson(client, subject),
      ...(transactionId === CONFIRMED_BY_RUN
        ? { transaction: 'committed' as const, byRun: true as const }
        : { transaction: 'unknown' as const }),
    }));
  }

  protected override introspect(client: pg.Client): Promise<Catalog> {
    return introspectMysql(client, this.config.connection.schema);
  }
  protected override async surroundings(client: pg.Client): Promise<Surroundings> {
    const { schema } = this.config.connection;
    this.notes = await readNotes(client, schema);
    if (await this.eventsUnseen(client)) this.notes.push({ kind: 'events_unseen' });
    this.seen = await readDatabases(client);
    return readSurroundingsMysql(client, schema);
  }
  private notes: RunNote[] = [];
  /** GRANT lines that took a right away the last time it was asked, and whether each matching line was asked. */
  private takenAway: string[] = [];
  private byEachLine = false;
  /** Accepted functions with a hidden text that may run: what they write, no rollback has to take back. */
  private readonly unsure = new Map<string, string>();
  private seen: string[] = [];
  protected override readonly searchedDatabases = (): string[] => this.seen;
  private withNotes<T extends object>(result: T): T {
    // The same object: a copy that a person confirmed is known by the result of its dry run.
    const databases = this.searchedDatabases();
    return Object.assign(
      result,
      this.notes.length > 0 ? { notes: this.notes } : {},
      databases.length > 0 ? { databases } : {},
    );
  }
  protected override async targetOf(client: pg.Client): Promise<DatabaseTarget> {
    const r = await client.query<{ d: string; u: string }>(
      'SELECT DATABASE() AS d, CURRENT_USER() AS u',
    );
    const { host, port } = address(this.url);
    return {
      server: this.server,
      host,
      port,
      database: r.rows[0]?.d ?? '',
      user: r.rows[0]?.u ?? null,
    };
  }
  override async delete(
    ...args: Parameters<PostgresConnector['delete']>
  ): ReturnType<PostgresConnector['delete']> {
    const result = this.withNotes(await super.delete(...args));
    if (this.unsure.size === 0) return result;
    // Accepted, and nobody here read it: whoever reads the result has to know that it ran.
    const hidden = [...this.unsure].map(([f, on]) => ({ function: f, on, why: 'hidden' as const }));
    return Object.assign(result, { ran: [...(result.ran ?? []), ...hidden] });
  }
  override async export(
    ...args: Parameters<PostgresConnector['export']>
  ): ReturnType<PostgresConnector['export']> {
    return this.withNotes(await super.export(...args));
  }

  /**
   * `=` finds `WĄS@x` for `was@x` and 7 for `7 stones`. A row that is only similar is nobody, and two
   * similar rows are too many: the conditions of the plan use the same `=`.
   */
  protected override async onePerson(
    client: pg.Client,
    subject: string,
    lock = false,
  ): Promise<boolean> {
    const { table, key } = this.config.subject;
    const r = await client.query<{ same: string }>(
      `SELECT ${exactly(q(key))} = ${exactly('$1')} AS same FROM ${qt(this.config.connection.schema, table)}
        WHERE ${q(key)} = $1 LIMIT 2${lock ? ' FOR UPDATE' : ''}`,
      [subject],
    );
    if (r.rows.length > 1) throw subjectNotUnique();
    return r.rows[0]?.same === '1';
  }
  protected override schemaText(client: pg.Client): Promise<string> {
    return codeMark(client);
  }
  /** No publication and no slot here. Replicas follow the binary log, and what they filter nobody sees. */
  protected override copies(): ReturnType<PostgresConnector['copies']> {
    return Promise.resolve({ refusals: [], sideEffects: [] });
  }
  /** Files lie in the row itself and go with it. */
  protected override largeObjects(): ReturnType<PostgresConnector['largeObjects']> {
    return Promise.resolve({ hers: new Map(), shared: [], blind: false });
  }
  protected override schemaMark(client: pg.Client): Promise<string> {
    return schemaMarkMysql(client, this.config.connection.schema);
  }
  /** Tables that triggers of this run add rows to, with their size before: see `watch`. */
  private readonly growing = new Map<string, { at: string; before: number }>();

  protected override async unseen(
    client: pg.Client,
    { firing, around }: Parameters<PostgresConnector['unseen']>[1],
    accepted: ReadonlySet<string>,
  ): Promise<Unseen> {
    this.growing.clear();
    this.unsure.clear();
    if (firing.length === 0) return { refused: [], trusted: [] };
    const world = await readWorld(client);
    const found = new Map<string, ScopeFinding>();
    const said = acceptances(accepted);
    const names = new Map(
      [...around.relations].map(([name, rel]) => [keyOf(rel.schema, rel.name), { name, rel }]),
    );
    for (const { table, trigger = '' } of firing) {
      const rel = around.relations.get(table);
      const code = world.triggers
        .get(keyOf(rel?.schema ?? '', rel?.name ?? ''))
        ?.find((t) => t.name === trigger && t.schema === rel?.schema && t.table === rel.name);
      const { ways, writes, beyond, sequences } = code
        ? effectsOf(code, world)
        : { ways: [trigger], writes: [], beyond: [], sequences: [] };
      for (const name of beyond)
        found.set(`${table} ${name}`, {
          table,
          cause: 'not_supported',
          why: 'beyond',
          function: name,
          rows: null,
        });
      for (const way of ways) {
        const schema = rel?.schema ?? '';
        const seen = isSeen(way, schema, world);
        const { mark, blind } = markIn(way, schema, world);
        const before = said.get(way);
        // Accepted, and what it does is hidden: a stopped run cannot say that all of it was taken back.
        if (seen && blind && before?.has(mark) === true) this.unsure.set(way, table);
        if (!seen || before?.has(mark) !== true)
          found.set(`${table} ${way}`, {
            table,
            cause: 'unseen_function',
            function: way,
            // What this login does not see cannot be accepted: nobody would notice that it changed.
            ...(seen ? { accept: `${way}#${mark}` } : {}),
            ...(before === undefined
              ? {}
              : { accepted: [...before].some((m) => m !== undefined) ? 'changed' : 'unmarked' }),
            ...(blind ? { blind: true as const } : {}),
            ...(isUnread(way, schema, world) ? { bodyUnread: true as const } : {}),
            rows: null,
          });
        else if (isFresh(way, schema, world))
          found.set(`${table} ${way}`, {
            table,
            cause: 'not_supported',
            why: 'just_changed',
            function: way,
            rows: null,
          });
      }
      this.notes.push(...sequences.map((name): RunNote => ({ kind: 'sequence', name })));
      for (const key of writes) {
        const there = names.get(key);
        if (there)
          this.growing.set(there.name, { at: qt(there.rel.schema, there.rel.name), before: 0 });
      }
    }
    return { refused: [...found.values()], trusted: [] };
  }
  private async sizeOf(client: pg.Client, at: string): Promise<number> {
    return Number(
      (await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${at}`)).rows[0]?.n,
    );
  }

  /** A connector config for this shop, made from the tables that are really there. */
  shop(): Promise<ShopConfig | undefined> {
    return this.withClient('shop config', exportTypes, async (client) =>
      shopConfig(await this.introspect(client)),
    );
  }

  /** Accounts and guests of this shop with one address. `undefined`: not a shop. */
  shopPeople(email: string): Promise<ShopPerson[] | undefined> {
    return this.withClient('shop search', exportTypes, async (client) => {
      const catalog = await this.introspect(client);
      const shop = shopOf(catalog);
      if (!shop) return undefined;
      const r = await client.query<
        Record<'id' | 'guest' | 'orders', string> & { shop: string | null }
      >(peopleSql(shop, catalog), [email]);
      return r.rows.map((p) => ({
        id: p.id,
        guest: p.guest === '1',
        ...(p.shop !== null ? { shop: p.shop } : {}),
        orders: Number(p.orders),
      }));
    });
  }

  override async canonicalKey(subject: string): Promise<string> {
    return this.withClient('subject key', exportTypes, async (client) => {
      const { table, key } = this.config.subject;
      const info = (await this.introspect(client)).tables.get(table);
      const type = info && getColumn(info, key)?.udtName;
      if (type === 'uuid') return subject.trim().toLowerCase();
      return /^int[248]$/.test(type ?? '') && /^\s*[+-]?\d+\s*$/.test(subject)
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
        `SELECT ${[key, ...columns.map((c) => c.name)].map(q).join(', ')} FROM ${qt(this.config.connection.schema, table)} WHERE ${q(key)} = $1 LIMIT 1`,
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

  protected override async readRows(
    client: pg.Client,
    info: TableInfo,
    from: string,
    params: unknown[],
  ): Promise<Record<string, unknown>[]> {
    // `*` leaves out invisible columns, and bytes are no text.
    const select = info.columns.map((c) =>
      c.udtName === 'bytea' ? `CONCAT('\\x', LOWER(HEX(${q(c.name)}))) AS ${q(c.name)}` : q(c.name),
    );
    const { rows } = await client.query<Record<string, string | null>>(
      `SELECT ${select.join(', ')} FROM ${from}`,
      params,
    );
    return rows.map((r) =>
      Object.fromEntries(
        info.columns.map(({ name, udtName }) => [name, lossless(r[name] ?? null, udtName)]),
      ),
    );
  }

  protected override async sameDay(client: pg.Client): Promise<void> {
    const r = await client.query<{ t: string }>('SELECT UNIX_TIMESTAMP() AS t');
    if (Math.abs(Number(r.rows[0]?.t ?? 0) * 1000 - Date.now()) > 2 * 86_400_000)
      throw new EngineStop(
        'clock_differs',
        'The clock of this computer and the clock of the database are more than two days apart. Nothing was changed. Set the right time first: dates decide what may be deleted.',
      );
  }

  override assessBreach(): Promise<never> {
    return Promise.reject(
      new StonekeepError('CONFIG', '`breach` works only with PostgreSQL. Nothing was read.'),
    );
  }

  // ------------------------------------------------------------- may it run?

  protected override async gate(client: pg.Client, run: Gate): Promise<ScopeFinding[]> {
    const { catalog, config, around, changing } = run;
    const out = await super.gate(client, run);
    const { schema } = catalog;
    const no = (table: string, why: UnsupportedReason): void => {
      out.push({ table, cause: 'not_supported', rows: null, why });
    };
    const person = config.subject.table;

    const [server] = (
      await client.query<{ v: string; os: string; about: string }>(
        'SELECT VERSION() AS v, @@version_compile_os AS os, @@version_comment AS about',
      )
    ).rows;
    const cluster = await client.query(
      "SHOW VARIABLES WHERE Variable_name = 'wsrep_on' AND Value = 'ON'",
    );
    // At every run: a server that was proved with other settings is not the proved server.
    const settings = await client.query<{ Variable_name: string; Value: string }>(SETTINGS_SQL);
    const here = new Map(settings.rows.map((r) => [r.Variable_name, r.Value]));
    const asked = {
      version: server?.v ?? '',
      system: server?.os ?? '',
      build: server?.about ?? '',
    };
    const known = server !== undefined && testedLine(asked, here) !== undefined;
    if ((cluster.rowCount ?? 0) > 0) no(person, 'cluster');
    if (!known)
      out.push({
        table: person,
        cause: 'not_supported',
        rows: null,
        why: 'server_untested',
        untested: { server: serverName(asked), tested: testedList(), ...whyUntested(asked, here) },
      });
    if (shopOf(catalog)) no(person, 'platform');
    this.takenAway = [];
    if (!(await this.seesEverything(client, schema, around)))
      out.push({
        table: person,
        cause: 'not_supported',
        rows: null,
        why: 'no_proof',
        ...(this.takenAway.length > 0
          ? {
              grants: this.takenAway,
              grantsBy: this.byEachLine ? ('each' as const) : ('one' as const),
            }
          : {}),
      });

    const kinds = new Map(
      (
        await client.query<{ t: string; kind: string; engine: string | null }>(
          `SELECT TABLE_NAME AS t, TABLE_TYPE AS kind, ENGINE AS engine FROM information_schema.TABLES WHERE ${exactName('TABLE_SCHEMA', '$1')}`,
          [schema],
        )
      ).rows.map((r) => [r.t, r]),
    );
    const identities = await mysql.other?.identities(client, catalog);
    for (const table of [...changing].sort()) {
      const kind = kinds.get(table);
      if (kind?.engine?.toLowerCase() !== 'innodb') no(table, 'no_transactions');
      if (kind?.kind !== 'BASE TABLE') no(table, 'versioned');
      if (identities?.get(table)?.types[0] === 'digest') no(table, 'no_row_key');
    }
    return out;
  }

  /** The GRANT lines of this login, with those of its active roles, and whether a role is active. */
  private async rights(client: pg.Client): Promise<{ lines: string[]; roles: boolean }> {
    const role = (await client.query<{ r: string | null }>('SELECT CURRENT_ROLE() AS r')).rows[0]
      ?.r;
    const roles = role != null && role !== 'NONE';
    const show = async (whom: string): Promise<string[]> =>
      (await client.query<Record<string, string>>(`SHOW GRANTS FOR ${whom}`)).rows.map(
        (r) => Object.values(r)[0] ?? '',
      );
    if (!roles) return { lines: await show('CURRENT_USER()'), roles };
    // MySQL writes the rights of its roles into the lines of the login; MariaDB shows them only for the role.
    if (!this.maria) return { lines: await show(`CURRENT_USER() USING ${role}`), roles };
    // MariaDB lists the rights of the roles inside the current one by itself, levels deep. Asking for an inner role
    // directly would need rights this login does not have, and a "no" of that would refuse for nothing.
    const lines = [
      ...(await show('CURRENT_USER()')),
      ...(await show(`\`${role.replaceAll('`', '``')}\``).catch(() => ['nobody knows'])),
    ];
    return { lines, roles };
  }
  /** With this setting MySQL has no wildcards in a grant, and so no sign that takes their meaning away. */
  private async plainNames(client: pg.Client): Promise<boolean> {
    const r = await client.query<{ Value: string }>(
      "SHOW VARIABLES WHERE Variable_name = 'partial_revokes'",
    );
    return r.rows[0]?.Value === 'ON';
  }
  /** The server runs events, and this login sees only those of databases it has the right EVENT on. */
  private async eventsUnseen(client: pg.Client): Promise<boolean> {
    const r = await client.query<{ on: string }>('SELECT @@GLOBAL.event_scheduler AS "on"');
    if (!/^(?:ON|1)$/i.test(r.rows[0]?.on ?? '')) return false;
    const { lines } = await this.rights(client);
    // 1. With partial_revokes a REVOKE takes EVENT away from a database even under a grant on *.*.
    if (lines.some((l) => !l.startsWith('GRANT ') && !DEFAULT_ROLE.test(l))) return true;
    return !lines.some((line) => {
      // 3. `%` stands for every database as *.* does.
      const [, rights = ''] = /^GRANT (.+?) ON (?:\*|[`"]%[`"])\.\* TO /.exec(line) ?? [];
      return rights === 'ALL PRIVILEGES' || rights.split(', ').includes('EVENT');
    });
  }
  private async holds(client: pg.Client, wanted: string[], schema: string): Promise<boolean> {
    const { lines, roles } = await this.rights(client);
    const plain = await this.plainNames(client);
    const missing = wanted.map((right) =>
      lacking(lines, right, schema, plain, this.maria ? 'mariadb' : 'mysql', roles),
    );
    this.takenAway = [...new Set(missing.flatMap((m) => m ?? []))];
    // Several lines match only where a right nobody has is missing from more than one of them.
    const matching = lacking(lines, '\u0000', schema, plain, 'mariadb', true) ?? [];
    this.byEachLine = (this.maria || roles) && matching.length > 1;
    return missing.every((m) => m === undefined);
  }
  /** Tables and columns without a right are not even named, so a copy could call itself complete. */
  protected override async blind(client: pg.Client): Promise<UncoveredTable[]> {
    const { schema } = this.config.connection;
    if (await this.holds(client, ['SELECT'], schema)) return [];
    const me = (await client.query<{ u: string }>('SELECT CURRENT_USER() AS u')).rows[0]?.u ?? '';
    const at = me.lastIndexOf('@');
    const part = (x: string): string => `'${x.replaceAll("'", "''")}'`;
    const quoted = schema.replaceAll('`', '``');
    const name = (await this.plainNames(client)) ? quoted : quoted.replace(/([_%])/g, '\\$1');
    const grant = `GRANT SELECT, SHOW VIEW ON \`${name}\`.* TO ${part(me.slice(0, at))}@${part(me.slice(at + 1))}`;
    return [{ table: '*', reason: 'not_readable', grant }];
  }

  /**
   * `information_schema` leaves out what a login has no right to, so a trigger, a table or a key from
   * another database could be there unseen. PROCESS shows all foreign keys of the server.
   */
  private async seesEverything(
    client: pg.Client,
    schema: string,
    around: Surroundings,
  ): Promise<boolean> {
    if (!/^[\w-]+$/.test(schema)) return false; // the list below writes other names in a code of its own
    // MySQL answers the question about foreign keys without PROCESS, but not the one before COMMIT.
    const counts = await client
      .query('SELECT 1 FROM information_schema.INNODB_TRX LIMIT 1')
      .catch(() => undefined);
    if (!counts) return false;
    if (!(await this.holds(client, ['SELECT', 'TRIGGER'], schema))) return false;
    const name = `${schema.replaceAll('-', '@002d')}/`;
    const keys = await client
      .query<{ n: string }>(
        `SELECT count(*) AS n FROM information_schema.${this.maria ? 'INNODB_SYS_FOREIGN' : 'INNODB_FOREIGN'}
          WHERE CAST(LEFT(REF_NAME, $2) AS BINARY) = CAST($1 AS BINARY)
             OR CAST(LEFT(REF_NAME, $4) AS BINARY) = CAST($3 AS BINARY)`,
        [name, name.length, `${schema}/`, schema.length + 1],
      )
      .catch(() => undefined);
    const seen = around.foreignKeys.filter((fk) => !fk.parent.includes('.')).length;
    return Number(keys?.rows[0]?.n ?? -1) === seen;
  }

  // ----------------------------------------------------------- what changed?

  protected override async countsChanges(client: pg.Client): Promise<void> {
    await this.changedRows(client);
    for (const t of this.growing.values()) t.before = await this.sizeOf(client, t.at);
  }

  /**
   * Every row that this transaction changed in any InnoDB table, by a statement, a trigger or a
   * cascade, as the server counts it for its own rollback. The server keeps its answer for a while
   * and gives it to everybody, so an answer counts only when it shows this very question. While a
   * monitor asks all the time, the kept answer is never renewed: then the report of InnoDB is read.
   */
  private async changedRows(client: pg.Client): Promise<number> {
    for (let i = 0; i < 5; i += 1) {
      await wait(110 + Math.floor(Math.random() * 60));
      const mark = randomBytes(12).toString('hex');
      const r = await client.query<{ n: string; fresh: string }>(
        `SELECT /* ${mark} */ trx_rows_modified AS n, trx_query LIKE '%${mark}%' AS fresh
           FROM information_schema.INNODB_TRX WHERE trx_mysql_thread_id = CONNECTION_ID()`,
      );
      if (r.rows[0]?.fresh === '1') return Number(r.rows[0].n);
    }
    const id = (await client.query<{ id: string }>('SELECT CONNECTION_ID() AS id')).rows[0]?.id;
    for (let i = 0; i < 5; i += 1) {
      const r = await client.query<{ Status: string }>('SHOW ENGINE INNODB STATUS');
      const n = changedInReport(r.rows[0]?.Status ?? '', id ?? '');
      if (n !== undefined) return n;
      await wait(200);
    }
    throw notProven();
  }

  protected override watch(client: pg.Client): ReturnType<PostgresConnector['watch']> {
    return Promise.resolve(async ({ done, effects }, accepts) => {
      const own = this.session?.changed ?? NaN;
      const cascades = [...effects.values()];
      const expected = own + cascades.reduce<number>((n, x) => n + (x ?? 0), 0);
      const found = await this.changedRows(client);
      if (found === expected && !cascades.includes(null)) return [];
      // Rows that a trigger added, table by table. They have to explain the difference to the last row.
      const grown: { table: string; rows: number }[] = [];
      for (const [table, { at, before }] of this.growing) {
        const rows = (await this.sizeOf(client, at)) - before + (done.get(table)?.deleted ?? 0);
        if (rows !== 0) grown.push({ table, rows });
      }
      const explained =
        !cascades.includes(null) &&
        grown.length > 0 &&
        grown.every((g) => g.rows > 0) &&
        grown.reduce((n, g) => n + g.rows, 0) === found - expected;
      const strange = grown.filter((g) => !accepts(g.table));
      if (explained && strange.length === 0)
        return grown.map((g) => ({ ...g, cause: 'trigger_table' as const }));
      if (explained)
        throw new EngineStop(
          'unplanned_change',
          `The deletion also added rows outside the plan, through a trigger: ${strange.map((g) => `${g.table} (${g.rows})`).join(', ')}. Everything was rolled back.`,
          strange.map((g) => ({ ...g, cause: 'unplanned_change' })),
        );
      const tables = [...done].filter(([, d]) => d.deleted + d.updated > 0).map(([t]) => t);
      throw new EngineStop(
        'unplanned_change',
        `The deletion changed ${found} rows and the plan explains ${expected}, probably through a trigger or a cascade of: ${tables.join(', ')}. Everything was rolled back.`,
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

/** A name as the server writes it: in backticks, or in double quotes where the session has ANSI_QUOTES. */
const QUOTED = '(?:`(?:[^`]|``)+`|"(?:[^"]|"")+")';
/** MariaDB writes the default role into SHOW GRANTS. That is no revoke. */
const DEFAULT_ROLE = new RegExp(`^SET DEFAULT ROLE (?:${QUOTED}|NONE) FOR ${QUOTED}@${QUOTED}$`);

/**
 * Do these GRANT lines give a right to every table of a database? A line nobody understands: no. Rights for
 * all databases (`*.*`) always count. Of the lines for one database MySQL takes one, the most specific: a name
 * before a pattern, and a pattern whose first wildcard comes later before one where it comes earlier; equally
 * specific lines count only together. MariaDB follows no rule that its answers let us write down: with a name and
 * `sk%` it took the name alone, with a name and a longer pattern it added both. So there a right counts only where
 * every line that matches has it: never more than the server gives, sometimes one GRANT line too many.
 * Both servers were asked: `rights from several grants` in mysql.int.test.ts.
 */
export function grantsOn(...args: Parameters<typeof lacking>): boolean {
  return lacking(...args) === undefined;
}

/** The lines that take the right away: empty where nothing grants it at all. Undefined: it is granted. */
export function lacking(
  lines: readonly string[],
  right: string,
  database: string,
  /** With `partial_revokes` a name in a grant is the name itself: `_`, `%` and also `\\` are plain signs. */
  plain = false,
  /** Unknown is MySQL: it gives less. */
  server: 'mysql' | 'mariadb' = 'mysql',
  /**
   * A role is active. MySQL then takes a line of a role before a more specific one of the login (H5 of the
   * cloud), so as on MariaDB every line that matches has to hold the right.
   */
  roles = false,
): string[] | undefined {
  // MariaDB writes the default role into the list; that is no revoke.
  const listed = lines.filter((l) => !DEFAULT_ROLE.test(l));
  if (listed.some((l) => !l.startsWith('GRANT ')))
    return listed.filter((l) => !l.startsWith('GRANT ')); // partial revokes
  const rows = listed.flatMap((line) => {
    const [, rights = '', scope = ''] =
      /^GRANT (.+?) ON (\*|[`"](?:[^`"])+[`"])\.\* TO /.exec(line) ?? [];
    if (scope === '') return [];
    const name = scope.replace(/^[`"]|[`"]$/g, '');
    const has = rights === 'ALL PRIVILEGES' || rights.split(', ').includes(right);
    if (scope === '*') return [{ all: true, has, first: Infinity, line }];
    // Where the first wildcard stands: the later, the more specific. None: a name.
    const wild = plain ? -1 : name.search(/(?<!\\)[_%]/);
    const pattern = name
      .replace(/[.+?^${}()|[\]]/g, '\\$&')
      .replace(/\\\\?([_%])|([_%])/g, (_, sign?: string, w?: string) =>
        w === undefined ? (sign ?? '') : w === '%' ? '.*' : '.',
      );
    const fits = plain ? name === database : new RegExp(`^${pattern}$`).test(database);
    return fits ? [{ all: false, has, first: wild < 0 ? Infinity : wild, line }] : [];
  });
  if (rows.some((r) => r.all && r.has)) return undefined;
  const own = rows.filter((r) => !r.all);
  const without = (list: typeof own): string[] | undefined =>
    list.length > 0 && list.every((r) => r.has)
      ? undefined
      : list.filter((r) => !r.has).map((r) => r.line);
  const most = (list: typeof own): string[] | undefined => {
    const top = Math.max(...list.map((r) => r.first));
    return without(list.filter((r) => r.first === top));
  };
  if (server === 'mysql' && !roles) return most(own);
  return without(own);
}

/** The same values as a copy from PostgreSQL: numbers and JSON as such where nothing is lost. */
function lossless(value: string | null, type: string): unknown {
  if (value === null) return null;
  if (type === 'bool') return /^[01]$/.test(value) ? value === '1' : Number(value);
  if (/^(?:int[24]|float[48])$/.test(type)) return Number(value);
  if (type !== 'json') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}
