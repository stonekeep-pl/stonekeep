/**
 * Real MySQL and MariaDB servers for the integration tests, with synthetic data only:
 *
 *   STONEKEEP_TEST_MYSQL_URL    admin URL of MySQL 8.4.7
 *   STONEKEEP_TEST_MARIADB_URL  admin URL of MariaDB 11.4.14
 *
 * There is no substitute for a server, so without these the tests are skipped by name, and
 * `STONEKEEP_TEST_REQUIRE_MYSQL=1` makes that a failure. Each test gets a database and a login of its
 * own, which has only the rights the documentation asks for. Both are dropped at the end.
 *
 * `STONEKEEP_TEST_ENGINE=mysql|mariadb` runs the suites written for PostgreSQL on one of these
 * servers: `vitest run --config vitest.mysql.config.ts`.
 */
import mysql from 'mysql2/promise';
import { getCurrentTest } from 'vitest/suite';
import { applyConfig, type Catalog } from '../../src/engine/catalog.js';
import type { ConnectorConfig } from '../../src/engine/config.js';
import { MysqlConnector, TESTED_SERVERS, type TestedServer } from '../../src/engine/mysql.js';
import type { PgHarness } from './harness.js';

/**
 * A server that `tools/mysql-proof/run.mjs` tries: treated as a tested one by these tests alone. The
 * program itself knows no such switch.
 */
if (process.env.STONEKEEP_TEST_CANDIDATE)
  (TESTED_SERVERS as TestedServer[]).push(
    JSON.parse(process.env.STONEKEEP_TEST_CANDIDATE) as TestedServer,
  );

export interface MysqlServer {
  name: 'mysql' | 'mariadb';
  admin: string;
}
export const SERVERS: readonly MysqlServer[] = (
  [
    ['mysql', process.env.STONEKEEP_TEST_MYSQL_URL],
    ['mariadb', process.env.STONEKEEP_TEST_MARIADB_URL],
  ] as const
).flatMap(([name, admin]) => (admin ? [{ name, admin }] : []));

if (process.env.STONEKEEP_TEST_REQUIRE_MYSQL === '1' && SERVERS.length < 2)
  throw new Error('STONEKEEP_TEST_MYSQL_URL and STONEKEEP_TEST_MARIADB_URL are required');

/** The same session settings as an ordinary shop, but with quotes as in the other suites. */
/**
 * The session of a test, whatever the server says for everybody: mysql.int sets global values for a moment
 * (`sql_select_limit = 1`, `autocommit = 0`, `foreign_key_checks = 0`), and a session opened meanwhile would
 * take them over, as the program does not (`withClient` of mysql.ts).
 */
const MODE = [
  "SET SESSION sql_mode = 'ANSI_QUOTES,PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES,STRICT_TRANS_TABLES'",
  'SET SESSION autocommit = 1, completion_type = 0, foreign_key_checks = 1, unique_checks = 1',
  'SET SESSION sql_safe_updates = 0, sql_select_limit = 18446744073709551615, sql_big_selects = 1',
].join('; ');

/** Sessions a failed test left open hold locks that the clean-up would wait for. */
const sessions = new Set<mysql.Connection>();

/**
 * A connection of its own. `asProgram`: as the program opens one, without a default database and then `USE`:
 * MySQL 8.0 refuses the default database at connect to a login whose rights come only through a role.
 */
export async function open(url: string, asProgram = false): Promise<mysql.Connection> {
  const u = new URL(url);
  const database = decodeURIComponent(u.pathname.slice(1));
  const connection = await mysql.createConnection({
    host: u.hostname,
    port: Number(u.port),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    ...(database !== '' && !asProgram ? { database } : {}),
    multipleStatements: true,
    charset: 'utf8mb4',
    supportBigNumbers: true,
    bigNumberStrings: false,
    typeCast: (field, next) =>
      field.type === 'LONGLONG' && field.name !== 'n' ? bigAsText(field.string()) : next(),
    dateStrings: true,
    allowPublicKeyRetrieval: true,
  });
  connection.on('error', () => undefined);
  sessions.add(connection);
  connection.once('end', () => sessions.delete(connection));
  if (database !== '' && asProgram)
    await connection.query(`USE \`${database.replaceAll('`', '``')}\``);
  await connection.query(MODE);
  return connection;
}

const bigAsText = (v: string | null): string | number | null =>
  v !== null && v.length > 9 ? v : v === null ? null : Number(v);

/** Several statements, or one with rows. `raw`: not the dialect of the other suites. */
export async function run<T = Record<string, unknown>>(
  url: string,
  text: string,
  params?: unknown[],
): Promise<T[]> {
  const connection = await open(url);
  try {
    const [rows] = await connection.query(text, params);
    return (Array.isArray(rows) ? rows : []) as T[];
  } finally {
    await connection.end();
  }
}

let counter = 0;
/** What the documentation asks for, no more. */
export const RIGHTS = 'SELECT, SHOW VIEW, UPDATE, DELETE, TRIGGER';

export interface Place {
  /** The login of the engine. */
  url: string;
  /** The same database as an administrator. */
  admin: string;
  name: string;
  user: string;
  /** The login as GRANT wants it, with the address from which the server sees this computer. */
  login: string;
}

export interface MysqlHarness extends PgHarness {
  place(options?: { collation?: string; rights?: string; process?: boolean }): Promise<Place>;
}

export function mysqlHarness(server: MysqlServer): MysqlHarness {
  const made: Place[] = [];
  const at = (name: string, user?: string): string => {
    const u = new URL(server.admin);
    u.pathname = `/${name}`;
    if (user !== undefined) {
      u.username = user;
      u.password = 'proof';
    }
    return u.href;
  };
  const place: MysqlHarness['place'] = async ({
    collation = 'utf8mb4_unicode_ci',
    rights = RIGHTS,
    process: sees = true,
  } = {}) => {
    const id = `${process.pid.toString(36)}_${Date.now().toString(36)}_${(counter += 1)}`;
    const name = `sk_sklepy_${id}`;
    const user = `sk_s_${id}`;
    const [me] = await run<{ h: string }>(
      server.admin,
      "SELECT SUBSTRING_INDEX(USER(), '@', -1) AS h",
    );
    const login = `'${user}'@'${me?.h ?? ''}'`;
    await run(
      server.admin,
      `CREATE DATABASE "${name}" CHARACTER SET utf8mb4 COLLATE ${collation};
       CREATE USER ${login} IDENTIFIED BY 'proof';
       GRANT ${rights} ON "${name.replaceAll('_', '\\_')}".* TO ${login};
       ${sees ? `GRANT PROCESS ON *.* TO ${login};` : ''}`,
    );
    const it = { url: at(name, user), admin: at(name), name, user, login };
    made.push(it);
    return it;
  };
  return {
    backend: 'external',
    place,
    newDatabase: async () => {
      const it = await place();
      admins.set(it.url, it.admin);
      return it.url;
    },
    async stop() {
      for (const s of sessions) s.destroy();
      sessions.clear();
      for (const { name, login } of made.splice(0))
        await run(
          server.admin,
          // A key from another database of the same test would keep this one alive.
          `SET SESSION foreign_key_checks = 0; DROP DATABASE IF EXISTS "${name}"; DROP USER IF EXISTS ${login}`,
        ).catch(() => undefined);
    },
  };
}

/**
 * MySQL 8.0 refuses the database to a login whose rights come only through a role on a name with `\_` or on a
 * pattern, at connect and at `USE` alike (tools/mysql-proof/roles-80.mjs, 8.0.46); 8.4 and MariaDB let it in.
 * Tests of such rights expect that refusal there, by its sentence and with nothing read.
 */
export async function rolesOnPatternsRefused(server: MysqlServer): Promise<boolean> {
  if (server.name !== 'mysql') return false;
  const [r] = await run<{ v: string }>(server.admin, 'SELECT VERSION() AS v');
  return /^8\.0\./.test(r?.v ?? '');
}
/** The sentence of that refusal. */
export const ROLE_REFUSED = /On MySQL 8\.0 rights that come only through a role/;

/** Tests of the other suites know one address; they create tables as an administrator. */
const admins = new Map<string, string>();

export const sqlHere = async <T>(url: string, text: string, params?: unknown[]): Promise<T[]> => {
  onlyPostgres(text);
  return run<T>(admins.get(url) ?? url, translate(text).replace(/\$\d+/g, '?'), params);
};

/**
 * Statements about things only PostgreSQL has. The test that needs one is skipped by name, with the
 * reason. `CREATE SCHEMA` above all: here it would make a database outside of our own names.
 */
const ONLY_POSTGRES: readonly [RegExp, string][] = [
  [
    // A second schema. Emptying `public` goes through `emptied()` of harness.ts, which drops the tables here.
    /CREATE SCHEMA (?!public\b)/i,
    'a schema is a database here: mysql.int.test.ts has a second database of its own',
  ],
  [
    /plpgsql|CREATE RULE|CREATE FUNCTION/i,
    'a trigger in plpgsql: see "compared before COMMIT" in mysql.int.test.ts',
  ],
  [
    /CREATE ROLE|ALTER ROLE|ROW LEVEL SECURITY/i,
    'roles and row level security: see "no PROCESS" and "no TRIGGER" in mysql.int.test.ts',
  ],
  [
    /INHERITS\s*\(|CREATE DOMAIN|MATERIALIZED VIEW|track_counts|num_nonnulls|\boid\b/i,
    'does not exist here',
  ],
  [
    /PARTITION (?:BY|OF)/i,
    'partitions are declared otherwise: see "a partitioned table" in mysql.int.test.ts',
  ],
  [/DROP CONSTRAINT|ALTER (?:COLUMN )?\w+ SET NOT NULL/i, 'another way to change a table'],
  [
    /pg_available_extensions|current_setting/i,
    'extensions of PostgreSQL: the ways out of these servers are in mysql-triggers.int.test.ts',
  ],
  [/\btext\[\]/i, 'no arrays here: JSON, which stands for them, is searched like any text'],
  [/CREATE PUBLICATION/i, 'replicas follow the binary log here, and no table says so'],
  [
    /FOREIGN DATA WRAPPER|CREATE SERVER/i,
    'tables on another server through a wrapper of PostgreSQL: the FEDERATED, CONNECT and Spider tables of mysql-triggers.int are their counterpart',
  ],
  [
    /ON DELETE SET DEFAULT/i,
    'InnoDB has no ON DELETE SET DEFAULT: CASCADE, SET NULL and RESTRICT of the same key run here',
  ],
  [/\btsvector\b/i, 'no such type: columns of files are in mysql-search.int.test.ts'],
];
function onlyPostgres(text: string): void {
  // Not skipped: such a test would never run here without anybody seeing it.
  if (/CREATE SCHEMA public\b/i.test(text))
    throw new Error(
      'The test empties its database with CREATE SCHEMA public: use emptied() of harness.ts.',
    );
  const reason = ONLY_POSTGRES.find(([pattern]) => pattern.test(text))?.[1];
  if (reason === undefined) return;
  getCurrentTest()?.context.skip(reason);
  throw new Error(reason); // outside of a test there is nothing to skip
}

export function mysqlCatalog(url: string, config: ConnectorConfig): Promise<Catalog> {
  class Reader extends MysqlConnector {
    read(): Promise<Catalog> {
      return this.withClient('discover', {} as never, async (client) =>
        applyConfig(await this.introspect(client), this.config),
      );
    }
  }
  return new Reader({ config, url, pii: { datamap: undefined } as never }).read();
}

export async function dropTables(url: string): Promise<void> {
  const at = admins.get(url) ?? url;
  const tables = await run<{ t: string }>(
    at,
    'SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
  );
  if (tables.length > 0)
    await run(
      at,
      `SET SESSION foreign_key_checks = 0; DROP TABLE ${tables.map((x) => `"${x.t.replaceAll('"', '""')}"`).join(', ')}`,
    );
}

/** Parts of a list, without commas inside brackets or texts. */
function parts(list: string): string[] {
  const out: string[] = [''];
  let depth = 0;
  for (const token of list.match(/'(?:[^']|'')*'|[\s\S]/g) ?? []) {
    if (token === '(') depth += 1;
    if (token === ')') depth -= 1;
    if (token === ',' && depth === 0) out.push('');
    else out.push((out.pop() ?? '') + token);
  }
  return out.map((p) => p.trim());
}

const LINK =
  /\s+REFERENCES\s+("(?:[^"]|"")+"|[^\s(]+)(?:\s*(\([^)]*\)))?((?:\s+ON (?:DELETE|UPDATE) (?:CASCADE|SET NULL|RESTRICT|NO ACTION))*)/i;

const TYPES: readonly [RegExp, string][] = [
  [/\bbigserial\b/gi, 'bigint AUTO_INCREMENT'],
  [/\bserial\b/gi, 'int AUTO_INCREMENT'],
  [/\b(\w*int\w*)\s+GENERATED (?:ALWAYS|BY DEFAULT) AS IDENTITY/gi, '$1 AUTO_INCREMENT'],
  [/\btimestamptz\b/gi, 'datetime'],
  [/\btimestamp\b/gi, 'datetime'],
  [/\bjsonb\b/gi, 'json'],
  // A type after the name of a column: a column may be called uuid as well.
  [/(?<=[\w"]\s+)uuid\b(?!\()/gi, 'char(36)'],
  [/\binet\b/gi, 'varchar(45)'],
  [/\bbytea\b/gi, 'blob'],
  // Without places it would round to whole numbers here.
  [/\bnumeric\b(?!\s*\()/gi, 'decimal(20,2)'],
];

let named = 0;
/**
 * The simple DDL of the other suites for these servers. A key written behind a column is moved to
 * the end of the table, because MySQL 8.4 reads `REFERENCES` there and ignores it without a word.
 */
export function translate(text: string): string {
  // `ADD COLUMN a … REFERENCES x, ADD COLUMN b … REFERENCES y`: one statement for each column, so that every
  // REFERENCES below goes to its own column.
  let one = text;
  for (let before = ''; before !== one;) {
    before = one;
    one = one.replace(/(ALTER TABLE (\S+) [^;]*?), (ADD (?:COLUMN )?)/i, '$1; ALTER TABLE $2 $3');
  }
  return (
    one
      .replace(/^\s*--[^\n]*$/gm, '')
      // A word MySQL keeps for itself, as a name of a column the generators of random shops write.
      .replace(/\bprecision int\b/gi, '"precision" int')
      // counters of PostgreSQL; here they follow the rows by themselves
      .replace(/SELECT setval\([^;]*;/gi, '')
      .replace(
        /\bgenerate_series\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)\s+(?:AS\s+)?(\w+)/gi,
        (_, from, to, name) => {
          const digit = (i: number): string =>
            `(SELECT ${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `${d * 10 ** i} AS d`).join(' UNION ALL SELECT ')}) d${i}`;
          const sum = [0, 1, 2, 3, 4].map((i) => `d${i}.d`).join(' + ');
          return `(SELECT ${sum} AS ${String(name)} FROM ${[0, 1, 2, 3, 4].map(digit).join(', ')} HAVING ${String(name)} BETWEEN ${String(from)} AND ${String(to)}) ${String(name)}`;
        },
      )
      .replace(
        /CREATE TABLE ((?:"(?:[^"]|"")+"|[^\s("])+)\s*\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/gi,
        (_, name, body) => {
          const keys: string[] = [];
          // Columns of a key that is written behind them: `PRIMARY KEY (kod, nr)`.
          const inKey = new Set(
            [...String(body).matchAll(/\b(?:PRIMARY KEY|UNIQUE)\s*\(([^()]*)\)/gi)].flatMap((m) =>
              (m[1] ?? '').split(',').map((c) => c.trim()),
            ),
          );
          const columns = parts(String(body)).map((part) => {
            if (/^(?:PRIMARY|UNIQUE|FOREIGN|CONSTRAINT|CHECK)\b/i.test(part)) return part;
            let column = part;
            for (const [from, to] of TYPES) column = column.replace(from, to);
            // A key needs a length, and an index of utf8mb4 may be 3072 bytes long.
            if (
              /\b(?:REFERENCES|PRIMARY|UNIQUE|DEFAULT)\b/i.test(column) ||
              /mail|_id\b|^city\b/i.test(column) ||
              inKey.has(/^("[^"]+"|\S+)/.exec(column)?.[0] ?? '')
            )
              column = column.replace(/\btext\b/i, 'varchar(190)');
            // MariaDB knows no name for a CHECK behind a column.
            const check =
              /\s+(CONSTRAINT\s+\w+\s+CHECK\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))/i.exec(
                column,
              );
            if (check) {
              keys.push(check[1] ?? '');
              column = column.replace(check[0], '');
            }
            const found = LINK.exec(column);
            if (found) {
              const own = /^("[^"]+"|\S+)/.exec(column)?.[0] ?? '';
              keys.push(
                // A name of its own: MySQL would give two that differ only by case, and refuse them.
                `CONSTRAINT k${(named += 1)} FOREIGN KEY (${own}) REFERENCES ${found[1] ?? ''} ${found[2] ?? '(id)'}${found[3] ?? ''}`,
              );
              column = column.replace(LINK, '');
            }
            return column;
          });
          return `CREATE TABLE ${String(name)} (${[...columns, ...keys].join(', ')})`;
        },
      )
      .replace(
        /(ALTER TABLE \S+ )ADD (?:COLUMN )?(?!FOREIGN|CONSTRAINT)("[^"]+"|\w+) ([^;]*?\sREFERENCES\s[^;]*)/gi,
        (_, head, column, rest) => {
          const link = LINK.exec(` ${String(rest)}`);
          return link === null
            ? `${String(head)}ADD ${String(column)} ${String(rest)}`
            : `${String(head)}ADD COLUMN ${String(column)} ${` ${String(rest)}`.replace(LINK, '').trim()}, ADD FOREIGN KEY (${String(column)}) REFERENCES ${link[1] ?? ''} ${link[2] ?? '(id)'}${link[3] ?? ''}`;
        },
      )
      .replace(/\bcurrent_database\(\)/gi, 'DATABASE()')
      .replace(/(ADD COLUMN \w+ )money\b/gi, '$1decimal(20,2)')
      .replace(/(ADD COLUMN \w+ |[(,]\s*\w+ )text( UNIQUE)/gi, '$1varchar(190)$2')
      .replace(/'(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)Z'/g, "'$1 $2'")
      .replace(/('(?:[^']|'')*')::\w+/g, '$1')
      .replace(/::(?:text|int|bigint)\b/g, '')
      .replace(/CREATE INDEX ON (\w+) \((\w+)\)/gi, 'CREATE INDEX i_$1_$2 ON $1 ($2)')
      .replace(/;\s*ANALYZE\s*;?\s*$/i, '')
      .replace(/ ~ '/g, " REGEXP '")
  );
}
