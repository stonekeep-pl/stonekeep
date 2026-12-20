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
];

beforeEach((context) => {
  const name = context.task.name;
  const path = [name, context.task.suite?.name ?? ''].join(' ');
  const reason = ONLY_POSTGRES.find(([pattern]) => pattern.test(path))?.[1];
  if (reason !== undefined) context.skip(reason);
});
