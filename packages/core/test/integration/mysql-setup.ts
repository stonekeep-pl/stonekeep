/**
 * The suites of PostgreSQL on MySQL or MariaDB: they make a `PostgresConnector` and get the one of
 * this server. Cases about things only PostgreSQL has are skipped by name, with the reason; where
 * these servers have something like it, `mysql.int.test.ts` has its own case.
 */
import { beforeEach, vi } from 'vitest';

vi.mock('../../src/engine/index.js', async (original) => {
  const engine = await original<typeof import('../../src/engine/index.js')>();
  return { ...engine, PostgresConnector: engine.MysqlConnector };
});

const ONLY_POSTGRES: readonly [RegExp, string][] = [
  [/masked copy|runMask|mask/i, 'masking works only with PostgreSQL'],
  [/breach/i, 'the breach report works only with PostgreSQL'],
  [/without a primary key/, 'such a table is refused here: "rows of a table without any key"'],
  [
    /nearly the same key/,
    'two such keys cannot be in one table here: "an address with other accents"',
  ],
  [/however it was typed \(A17\)/, 'a key of the type uuid; numbers: "the way a number is typed"'],
  [
    /deleting twice does not throw/,
    'a text is no error for a number here, only nobody: "which person"',
  ],
  [/replaces PII in place/, 'there is no type for addresses of computers in these tables'],
  [/another database is noticed/, 'the name of the database is a part of the config here'],
];

beforeEach((context) => {
  const name = context.task.name;
  const path = [name, context.task.suite?.name ?? ''].join(' ');
  const reason = ONLY_POSTGRES.find(([pattern]) => pattern.test(path))?.[1];
  if (reason !== undefined) context.skip(reason);
});
