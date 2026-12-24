/**
 * PGlite behind pglite-socket, as tests and examples serve it. Two faults of PGlite 0.3 (0.0.15 of the socket),
 * both silent:
 *  - The socket hands every TCP chunk to the database as if it held whole messages, and the database crashes
 *    when one is longer than 64 KB, e.g. a list of ten thousand keys. So the rest of a message is waited for.
 *  - The database reads one batch through a buffer of 8 KB and loses every message that STARTS at byte 8192
 *    or later. When a long statement and its values pass that, Execute and Sync are lost, the client waits for
 *    ever, and no statement_timeout can help: the server never got the statement to run. So the messages go
 *    in batches in which none starts that late, one batch after the other. A message longer than 8 KB stays
 *    whole and starts a batch of its own.
 */

import { Buffer } from 'node:buffer';

/** Where the database stops reading the messages of one batch. */
export const BATCH = 8192;

/**
 * Splits what arrived into whole messages, grouped so that none starts at `BATCH` or later in its group.
 * `started`: the first message of a session has no letter in front of its length. Returns the groups and the
 * bytes of a message that is not complete yet.
 */
export function batchesOf(all, started) {
  const groups = [];
  let begin = 0;
  let end = 0;
  let isStarted = started;
  for (;;) {
    const at = end + (isStarted ? 1 : 0);
    if (all.length < at + 4 || all.length < at + all.readUInt32BE(at)) break;
    const length = all.readUInt32BE(at);
    const asksForTls = length === 8 && all.readUInt32BE(at + 4) === 80877103;
    if (end - begin >= BATCH) {
      groups.push(all.subarray(begin, end));
      begin = end;
    }
    if (!isStarted && !asksForTls) isStarted = true;
    end = at + length;
  }
  if (end > begin) groups.push(all.subarray(begin, end));
  return { groups, rest: all.subarray(end), started: isStarted };
}

/** Once for the prototype of `PGLiteSocketHandler`, before the first server starts. */
export function wholeMessages(handler) {
  const plain = Object.getOwnPropertyDescriptor(handler, 'handleData')?.value;
  if (plain === undefined || plain.name === 'whole') return;
  const open = new WeakMap();
  const whole = function whole(chunk) {
    const state = open.get(this) ?? {
      rest: Buffer.alloc(0),
      started: false,
      done: Promise.resolve(0),
    };
    open.set(this, state);
    const { groups, rest, started } = batchesOf(Buffer.concat([state.rest, chunk]), state.started);
    Object.assign(state, { rest, started });
    if (groups.length === 0) return state.done;
    // One batch after the other, and in the order they came: the answers go back in that order.
    const run = state.done.then(async () => {
      let n = 0;
      for (const group of groups) n += (await plain.call(this, group)) ?? 0;
      return n;
    });
    state.done = run.catch(() => 0);
    return run;
  };
  // Private in its types, and there is no other place to do this.
  Reflect.set(handler, 'handleData', whole);
}
