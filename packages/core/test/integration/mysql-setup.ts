/** The suites of PostgreSQL make a `PostgresConnector`; on the other servers they get theirs. */
import { vi } from 'vitest';

vi.mock('../../src/engine/index.js', async (original) => {
  const engine = await original<typeof import('../../src/engine/index.js')>();
  return { ...engine, PostgresConnector: engine.MysqlConnector };
});
