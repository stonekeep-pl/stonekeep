/**
 * Reads that hold a lock for one query only. A lock lasts until its transaction ends: a search through
 * ten million rows inside the deleting transaction made a migration wait for all of it, and every INSERT
 * of the shop behind the migration.
 */
import type pg from 'pg';
import type { Dialect } from './dialect.js';

interface Limits {
  statementTimeoutMs: number;
  lockTimeoutMs: number;
}
/** Connections that give every query a transaction of its own, with the connection behind them. */
const SHORT = new WeakMap<pg.Client, { client: pg.Client; lockTimeoutMs: number }>();

async function alone<T>(
  client: pg.Client,
  { statementTimeoutMs, lockTimeoutMs }: Limits,
  work: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query(`SET LOCAL statement_timeout = ${statementTimeoutMs}`);
    await client.query(`SET LOCAL lock_timeout = ${lockTimeoutMs}`);
    const result = await work();
    // Nothing was written. A COMMIT is sent only where its answer matters.
    await client.query('ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

/** The same connection, outside any transaction: each query is one by itself. */
export function shortly(client: pg.Client, limits: Limits): pg.Client {
  type Send = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
  const short = new Proxy(client, {
    get: (target, name): unknown => {
      const value: unknown = Reflect.get(target, name);
      return name === 'query'
        ? (...args: unknown[]) => alone(target, limits, () => (value as Send).apply(target, args))
        : value;
    },
  });
  SHORT.set(short, { client, lockTimeoutMs: limits.lockTimeoutMs });
  return short;
}

/** Out of time, or the table is locked by somebody else for longer than this run may wait. */
const GAVE_UP = new Set(['57014', '55P03']);

/** The same work with a limit of its own. Undefined: the time is over, and nothing is known. */
export async function withinTime<T>(
  client: pg.Client,
  sql: Dialect,
  end: number,
  usual: number,
  work: (client: pg.Client) => Promise<T>,
): Promise<T | undefined> {
  const left = end - Date.now();
  if (left <= 0) return undefined;
  const limit = Math.max(1, Math.min(left, usual));
  if (sql.other) return sql.other.withinTime(client, limit, usual, () => work(client));
  const gaveUp = (error: unknown): void => {
    if (!GAVE_UP.has((error as { code?: string }).code ?? '')) throw error;
  };
  const short = SHORT.get(client);
  if (short)
    return alone(
      short.client,
      { statementTimeoutMs: limit, lockTimeoutMs: Math.min(limit, short.lockTimeoutMs) },
      () => work(short.client),
    ).catch((error: unknown) => {
      gaveUp(error);
      return undefined;
    });
  await client.query('SAVEPOINT stonekeep_search');
  try {
    await client.query(`SET LOCAL statement_timeout = ${limit}`);
    const result = await work(client);
    await client.query('RELEASE SAVEPOINT stonekeep_search');
    return result;
  } catch (error) {
    // Takes back the limit as well.
    await client.query('ROLLBACK TO SAVEPOINT stonekeep_search');
    gaveUp(error);
    return undefined;
  } finally {
    await client.query(`SET LOCAL statement_timeout = ${usual}`).catch(() => undefined);
  }
}
