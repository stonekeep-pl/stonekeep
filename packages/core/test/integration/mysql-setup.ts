/**
 * The suites of PostgreSQL on MySQL or MariaDB: they make a `PostgresConnector` and get the one of
 * this server. Cases about things only PostgreSQL has are skipped by name, with the reason; where
 * these servers have something like it, `mysql.int.test.ts` has its own case.
 */
import { beforeAll, beforeEach, vi } from 'vitest';
import { run, SERVERS } from './mysql-harness.js';

vi.mock('../../src/engine/index.js', async (original) => {
  const engine = await original<typeof import('../../src/engine/index.js')>();
  return {
    ...engine,
    PostgresConnector: engine.MysqlConnector,
    // The suites of the command line write `connector: postgres` into their configs.
    createPostgresConnector: (
      ...[ctx, ...rest]: Parameters<typeof engine.createPostgresConnector>
    ) =>
      engine.createPostgresConnector(
        {
          ...ctx,
          connector: {
            ...ctx.connector,
            config: {
              ...ctx.connector.config,
              connector: process.env.STONEKEEP_TEST_ENGINE === 'mariadb' ? 'mariadb' : 'mysql',
            },
          },
        },
        ...rest,
      ),
  };
});

const ONLY_POSTGRES: readonly [RegExp, string][] = [
  [/^mask plans|^masks |a masked copy|stonekeep mask \(/, 'masking works only with PostgreSQL'],
  [/stonekeep breach|assessBreach|a breach /, 'the breach report works only with PostgreSQL'],
  [
    /without a primary key|twenty thousand rows|^both answers in one round|^an earlier answer that a new one/,
    'such a table is refused here: "rows of a table without any key"',
  ],
  [
    /nearly the same key/,
    'two such keys cannot be in one table here: "an address with other accents"',
  ],
  [
    /however it was typed \(A17\)|^the key typed in capital letters/,
    'a key of the type uuid; numbers: "the way a number is typed"',
  ],
  [
    /a key that is no number is an error/,
    'a text is no error for a number here, only nobody: "which person"',
  ],
  [/^an address of a computer is cleared/, 'there is no such type on both servers'],
  [
    /^sanitizes real database errors|^10\. the copy is planned/,
    'works inside of the driver of PostgreSQL: see "10" in mysql-cloud.int.test.ts',
  ],
  [
    /^a deletion, a plan and a copy look before|^a migration gets its lock while|^a row of hers that comes meanwhile|^rows a person called hers are read again|^rows of the plan are left out of the search|^a config with a name the database does not have/,
    'works inside of the driver or the catalog of PostgreSQL: the same in mysql-search.int.test.ts',
  ],
  [
    /^no file, exit 5, and the table is named/,
    'changes the base through the driver of PostgreSQL: the same in mysql-copy-cli.int.test.ts',
  ],
  [
    /^a column that no part of the search claims is left over/,
    'asks the catalog of PostgreSQL itself: "every column of every table and view" in mysql-search.int.test.ts',
  ],
  [
    /^varchar\(80\)\[\]|^her number in an array of numbers|^said before the answer, and kept after it|^an array, shop/,
    'no arrays here: JSON, which stands for them, is searched like any text',
  ],
  [
    /^in another schema such a place is named|^the phone of her mother as a number/,
    'another schema is another database here, and a type is changed in another way: both parts of the search are the same code',
  ],
  [/^a logical replication slot/, 'there are no slots here'],
  [
    /\(without a database password\)|without a password in the address/,
    'PGPASSWORD is a thing of PostgreSQL',
  ],
  [/another database is noticed/, 'the name of the database is a part of the config here'],
  [
    /^when the look ended with (?:57014|55P03)|^when a row is written and not yet committed: the deletion waits|^when it got a row between the look and the transaction/,
    'the look is watched through pg.Client and answered with codes of PostgreSQL: "a table without a row is empty; with a row nobody committed yet it is not" in mysql.int is its counterpart',
  ],
  [
    /: her row shared with that person stays and is asked about/,
    'the table of rows has no key but a UNIQUE that may be NULL: PostgreSQL tells its rows by ctid, here it is refused by name (no_row_key), as "rows of a table without any key" in mysql.int shows',
  ],
];

/** Set for a server that keeps names of tables without their case, as every one on Windows does. */
let oneCase = false;
beforeAll(async () => {
  const server = SERVERS.find((s) => s.name === process.env.STONEKEEP_TEST_ENGINE);
  if (!server) return;
  const [r] = await run<{ n: number }>(server.admin, 'SELECT @@lower_case_table_names AS n');
  oneCase = Number(r?.n) !== 0;
});

beforeEach((context) => {
  const name = context.task.name;
  const path = [name, context.task.suite?.name ?? ''].join(' ');
  const reason = ONLY_POSTGRES.find(([pattern]) => pattern.test(path))?.[1];
  if (reason !== undefined) context.skip(reason);
  if (process.env.STONEKEEP_TEST_CANDIDATE && name.startsWith('leaves no report, and the next run'))
    context.skip(
      'a process of its own does not know this server yet: run it again once it is listed',
    );
  if (oneCase && /^9\. two tables whose names/.test(name))
    context.skip('this server cannot have two names that differ by case: proven on Linux');
});
