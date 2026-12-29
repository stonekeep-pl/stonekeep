/**
 * Every statement the engine sends: on PostgreSQL through its driver, on MySQL and MariaDB through
 * `MysqlSession`. A test that counts or interrupts statements by patching only `pg.Client` sees nothing on
 * the other servers and passes or fails for that alone.
 */
import pg from 'pg';
import { MysqlSession } from '../../src/engine/mysql.js';

type Send = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Runs `work` while `seen` gets the text of every statement before it is sent, and `send`, which sends one more
 * statement on the same connection first. Synchronous where `seen` is.
 */
export async function watching<T>(
  seen: (text: string, send: (sql: string) => Promise<unknown>) => Promise<void> | void,
  work: () => Promise<T>,
): Promise<T> {
  const targets: object[] = [pg.Client.prototype, MysqlSession.prototype];
  const plain = targets.map((p) => Reflect.get(p, 'query') as Send);
  targets.forEach((p, i) => {
    const send = plain[i] as Send;
    Reflect.set(p, 'query', function (this: unknown, ...args: unknown[]): unknown {
      const [first] = args;
      const text =
        typeof first === 'string' ? first : ((first as { text?: string } | null)?.text ?? '');
      const waited = seen(text, (sql) => Promise.resolve(send.call(this, sql)));
      return waited instanceof Promise
        ? waited.then(() => send.apply(this, args))
        : send.apply(this, args);
    });
  });
  try {
    return await work();
  } finally {
    targets.forEach((p, i) => Reflect.set(p, 'query', plain[i]));
  }
}

/** A search for her values in this table: the cheap look of PostgreSQL, the pattern of MySQL and MariaDB. */
export const searchesIn =
  (table: string) =>
  (text: string): boolean =>
    text.includes(`"${table}"`) && /LIKE ANY| REGEXP \$/.test(text);

/**
 * The first statement of a transaction of the engine, on every server. On MySQL and MariaDB that is
 * `SET TRANSACTION ISOLATION LEVEL`: a statement sent between it and `START TRANSACTION` would take its level.
 */
export const begins = (text: string): boolean =>
  /^(?:BEGIN ISOLATION|SET TRANSACTION ISOLATION)/.test(text);
