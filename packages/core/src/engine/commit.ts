import type pg from 'pg';
import { CommitUnknownError, StonekeepError } from '../errors.js';

/**
 * A lost connection is also emitted as an `error` event. Without a listener Node ends the process
 * before anybody learns what happened to the data. The running query rejects with the same error.
 */
export function tolerateConnectionLoss(client: pg.Client): void {
  client.on('error', () => undefined);
}

/** Time for the answer to travel after the server's own limit has passed. */
export const ANSWER_MARGIN_MS = 5_000;

/**
 * SQLSTATE classes the server answers to COMMIT with after it rolled back: failed deferred
 * constraints and triggers, serialization failures. 40003 says itself that the outcome is unknown.
 * Everything else (08 from a connection pooler, 57 shutdown, 58 and XX server trouble, an unknown
 * code) may come after the change was made.
 */
const ROLLED_BACK = /^(?:22|23|25|27|2D|40|42|44|55|P0)[0-9A-Z]{3}$/;

function isCertainRollback(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code !== '40003' && ROLLED_BACK.test(code);
}

/** COMMIT that never calls a lost answer a rollback. */
export async function commit(client: pg.Client, context: string, timeoutMs: number): Promise<void> {
  let command: string | undefined;
  try {
    // The server's own timeout cannot help when nothing comes back on an open connection.
    const query: pg.QueryConfig & { query_timeout: number } = {
      text: 'COMMIT',
      query_timeout: timeoutMs + ANSWER_MARGIN_MS,
    };
    command = (await client.query(query)).command;
  } catch (error) {
    if (isCertainRollback(error)) throw error;
    throw new CommitUnknownError(context);
  }
  // In a transaction that already failed the server answers COMMIT with ROLLBACK and no error.
  if (command === 'ROLLBACK') {
    throw new StonekeepError('DATABASE', `The database rolled back ${context}`);
  }
}
