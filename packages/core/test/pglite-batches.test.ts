/** How what arrives on the socket is handed to PGlite: whole messages, none of them starting after 8 KB. */
import { expect, it } from 'vitest';
import { BATCH, batchesOf } from '../../../tools/pglite/whole-messages.mjs';

/** A message of the protocol: a letter, the length with itself, the body. */
const message = (letter: string, body: number): Buffer => {
  const b = Buffer.alloc(1 + 4 + body, 0x61);
  b.write(letter, 0);
  b.writeUInt32BE(4 + body, 1);
  return b;
};
/** Where each message starts inside its batch. */
const starts = (group: Buffer): number[] => {
  const out: number[] = [];
  for (let at = 0; at < group.length; at += 1 + group.readUInt32BE(at + 1)) out.push(at);
  return out;
};

it('no message starts at byte 8192 or later of its batch, and none is cut', () => {
  // Parse, Bind, Describe, Execute, Sync of the statement that never got an answer.
  const sent = [
    message('P', 1_530),
    message('B', 6_643),
    message('D', 4),
    message('E', 5),
    message('S', 0),
  ];
  const all = Buffer.concat(sent);
  expect(starts(all)).toContain(BATCH);
  const { groups, rest } = batchesOf(all, true);
  expect(rest.length).toBe(0);
  expect(Buffer.concat(groups).equals(all)).toBe(true);
  for (const g of groups) expect(starts(g).every((s) => s < BATCH)).toBe(true);
  expect(groups.length).toBe(2);
});

it('a message longer than a batch stays whole, and what is not complete waits', () => {
  const long = message('B', 3 * BATCH);
  const { groups } = batchesOf(Buffer.concat([message('P', 10), long, message('E', 5)]), true);
  expect(groups.map((g) => starts(g).length)).toEqual([2, 1]);
  const part = batchesOf(Buffer.concat([message('S', 0), long.subarray(0, 100)]), true);
  expect(part.groups.map((g) => g.length)).toEqual([5]);
  expect(part.rest.length).toBe(100);
});

it('the first message of a session has no letter, and a question for TLS comes before it', () => {
  const tls = Buffer.alloc(8);
  tls.writeUInt32BE(8, 0);
  tls.writeUInt32BE(80877103, 4);
  const startup = Buffer.alloc(20);
  startup.writeUInt32BE(20, 0);
  const { groups, started } = batchesOf(Buffer.concat([tls, startup, message('Q', 9)]), false);
  expect(started).toBe(true);
  expect(Buffer.concat(groups).length).toBe(8 + 20 + 14);
});
