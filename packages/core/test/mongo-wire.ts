/**
 * A local IMITATION of the MongoDB wire protocol, for the tests that drive the official `mongodb` driver
 * over a real socket. THIS IS NOT A MONGODB SERVER and proves nothing about one: it is a few hundred lines
 * that answer the commands the adapter sends, written from the published protocol (OP_MSG, the legacy
 * OP_QUERY of the first `hello`, SCRAM-SHA-256 of RFC 5802 and 7677) and from the code of the driver.
 *
 * What it is good for: everything on the driver's side of the socket is the real thing. The address is
 * parsed by the driver, the commands and their options are built and serialised by the driver with its own
 * `bson`, the documents come back through the driver's own deserialiser, cursors are the driver's cursors
 * (first batch, `getMore`, `killCursors`), authentication is the driver's SCRAM, and its errors are its own
 * classes. And every command that arrives is written down, so a test can say what was sent and what never.
 *
 * What it is not: the queries are answered by `matches` of the stand-in (`mongo-standin.ts`), so the meaning
 * of a filter, collations, `$sample`, views, the order of documents, the roles of a server, TLS, replica
 * sets and sharding are no closer to a server here than they are there.
 *
 * It listens on 127.0.0.1 only, on a port the system picks.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { Doc } from '../src/mongo/index.js';
import { matches, type StandInCollection } from './mongo-standin.js';

/** The few things of the driver's own `bson` package that the imitation needs. */
export interface BsonLib {
  serialize(doc: Doc): Uint8Array;
  deserialize(bytes: Uint8Array, options?: Doc): Doc;
  Binary: new (bytes: Uint8Array, subType?: number) => { buffer: Uint8Array };
}

export interface WireCollection extends StandInCollection {
  /** With a time limit on the cursor: reading past this many documents ends with error 50, in a `getMore`. */
  slowAfter?: number;
}

/** Commands that read, and the ones the driver sends for itself. A login with the role `read` may send these. */
export const READ_COMMANDS = [
  'hello',
  'isMaster',
  'ismaster',
  'saslStart',
  'saslContinue',
  'ping',
  'buildInfo',
  'listCollections',
  'find',
  'aggregate',
  'count',
  'getMore',
  'killCursors',
  'endSessions',
] as const;

export interface WireOptions {
  bson: BsonLib;
  databases: Record<string, Record<string, WireCollection | Doc[]>>;
  /** With users, every command but the handshake needs a login. `read`: only `READ_COMMANDS` are allowed. */
  users?: Record<string, { password: string; role: 'read' | 'nothing' }>;
  /**
   * How many documents a batch of a cursor holds when the driver does not say. A server: 101 in the first
   * one and as many as fit into 16 MB in the next ones; here the next ones hold all the rest by default.
   */
  firstBatch?: number;
  version?: string;
  /** Never answered. */
  hangs?: (name: string, command: Doc) => boolean;
  /** The connection is closed instead of an answer. */
  drops?: (name: string, command: Doc) => boolean;
  /** Answered with this error. Its text holds whatever the test puts there. */
  refuses?: (
    name: string,
    command: Doc,
  ) => { code: number; codeName: string; errmsg: string } | undefined;
}

export interface WireCommand {
  name: string;
  db: string;
  command: Doc;
  /** `OP_QUERY`: only the first `hello` of a connection may come so. */
  legacy: boolean;
  /** The driver does not wait for an answer: an unacknowledged write would come so. */
  unacknowledged: boolean;
  connection: number;
}

export interface Wire {
  port: number;
  /** Everything that arrived, in order, on every connection. */
  commands: WireCommand[];
  /** The names of the commands, without the handshakes of the driver's monitor. */
  sent(): string[];
  /** Bytes that arrived, as text, to look for something that must not travel in the clear (a password). */
  received(): string;
  openCursors(): number;
  close(): Promise<void>;
}

const OP_REPLY = 1;
const OP_QUERY = 2004;
const OP_MSG = 2013;

interface Cursor {
  rest: Doc[];
  collection: string;
  spec: WireCollection | undefined;
  given: number;
  limited: boolean;
}

interface Connection {
  id: number;
  user?: string;
  scram?: { user: string; authMessage: string; nonce: string; salt: Buffer };
}

const error = (code: number, codeName: string, errmsg: string): Doc => ({
  ok: 0,
  errmsg,
  code,
  codeName,
});

export async function wire(options: WireOptions): Promise<Wire> {
  const { bson, databases } = options;
  const commands: WireCommand[] = [];
  const chunks: Buffer[] = [];
  const cursors = new Map<bigint, Cursor>();
  const sockets = new Set<Socket>();
  let nextCursor = 7000n;
  let nextConnection = 0;
  let nextRequest = 1;

  const specOf = (db: string, name: string): WireCollection | undefined => {
    const raw = databases[db]?.[name];
    return Array.isArray(raw) ? { docs: raw } : raw;
  };

  /** The next documents of a cursor, or error 50 where its collection is slow from there on. */
  const batch = (cursor: Cursor, size: number): { docs: Doc[] } | { failed: Doc } => {
    const docs = cursor.rest.splice(0, size);
    cursor.given += docs.length;
    if (
      cursor.limited &&
      cursor.spec?.slowAfter !== undefined &&
      cursor.given > cursor.spec.slowAfter
    )
      return { failed: error(50, 'MaxTimeMSExpired', 'operation exceeded time limit') };
    return { docs };
  };

  /** The first answer of a cursor, and its registration when documents are left. */
  const open = (
    db: string,
    collection: string,
    docs: Doc[],
    command: Doc,
    size: number | undefined,
  ): Doc => {
    const spec = specOf(db, collection);
    const maxTimeMS = command['maxTimeMS'];
    if (spec?.fails) {
      const { code, codeName } = spec.fails as { code?: number; codeName?: string };
      return error(code ?? 2, codeName ?? 'BadValue', spec.fails.message);
    }
    if (spec?.takesMs !== undefined && typeof maxTimeMS === 'number' && spec.takesMs > maxTimeMS)
      return error(50, 'MaxTimeMSExpired', `operation exceeded time limit on ${collection}`);
    const cursor: Cursor = {
      rest: [...docs],
      collection,
      spec,
      given: 0,
      limited: typeof maxTimeMS === 'number',
    };
    const got = batch(cursor, size ?? options.firstBatch ?? 101);
    if ('failed' in got) return got.failed;
    const id = cursor.rest.length > 0 ? nextCursor++ : 0n;
    if (id !== 0n) cursors.set(id, cursor);
    return { cursor: { firstBatch: got.docs, id, ns: `${db}.${collection}` }, ok: 1 };
  };

  const scramStart = (connection: Connection, command: Doc): Doc => {
    const payload = Buffer.from((command['payload'] as { buffer: Uint8Array }).buffer).toString();
    const bare = payload.replace(/^n,,/, '');
    const user = /(?:^|,)n=([^,]*)/.exec(bare)?.[1] ?? '';
    const clientNonce = /(?:^|,)r=([^,]*)/.exec(bare)?.[1] ?? '';
    const known = options.users?.[user];
    if (command['mechanism'] !== 'SCRAM-SHA-256' || known === undefined)
      return error(18, 'AuthenticationFailed', 'Authentication failed.');
    const salt = randomBytes(28);
    const nonce = clientNonce + randomBytes(18).toString('base64');
    const first = `r=${nonce},s=${salt.toString('base64')},i=4096`;
    connection.scram = { user, nonce, salt, authMessage: `${bare},${first}` };
    return {
      conversationId: 1,
      done: false,
      payload: new bson.Binary(Buffer.from(first)),
      ok: 1,
    };
  };

  const scramContinue = (connection: Connection, command: Doc): Doc => {
    const state = connection.scram;
    const refused = error(18, 'AuthenticationFailed', 'Authentication failed.');
    if (state === undefined) return refused;
    const payload = Buffer.from((command['payload'] as { buffer: Uint8Array }).buffer).toString();
    const proofAt = payload.lastIndexOf(',p=');
    const withoutProof = payload.slice(0, proofAt);
    const proof = Buffer.from(payload.slice(proofAt + 3), 'base64');
    if (/(?:^|,)r=([^,]*)/.exec(payload)?.[1] !== state.nonce) return refused;
    const password = options.users?.[state.user]?.password ?? '';
    const salted = pbkdf2Sync(password, state.salt, 4096, 32, 'sha256');
    const hmac = (key: Buffer, text: string): Buffer =>
      createHmac('sha256', key).update(text).digest();
    const clientKey = hmac(salted, 'Client Key');
    const storedKey = createHash('sha256').update(clientKey).digest();
    const authMessage = `${state.authMessage},${withoutProof}`;
    const signature = hmac(storedKey, authMessage);
    const expected = Buffer.from(clientKey.map((byte, i) => byte ^ (signature[i] ?? 0)));
    if (proof.length !== expected.length || !timingSafeEqual(proof, expected)) return refused;
    connection.user = state.user;
    delete connection.scram;
    const verifier = hmac(hmac(salted, 'Server Key'), authMessage).toString('base64');
    return {
      conversationId: 1,
      done: true,
      payload: new bson.Binary(Buffer.from(`v=${verifier}`)),
      ok: 1,
    };
  };

  const answer = (connection: Connection, name: string, db: string, command: Doc): Doc => {
    if (name === 'hello' || name === 'isMaster' || name === 'ismaster') {
      const asked = command['saslSupportedMechs'];
      const user = typeof asked === 'string' ? asked.slice(asked.indexOf('.') + 1) : undefined;
      return {
        helloOk: true,
        isWritablePrimary: true,
        ismaster: true,
        maxBsonObjectSize: 16 * 1024 * 1024,
        maxMessageSizeBytes: 48_000_000,
        maxWriteBatchSize: 100_000,
        localTime: new Date(),
        logicalSessionTimeoutMinutes: 30,
        connectionId: connection.id,
        minWireVersion: 0,
        maxWireVersion: 21,
        readOnly: false,
        // a `speculativeAuthenticate` of the driver is left unanswered: it then starts SCRAM in the open
        ...(user !== undefined && options.users?.[user] !== undefined
          ? { saslSupportedMechs: ['SCRAM-SHA-256'] }
          : {}),
        ok: 1,
      };
    }
    if (name === 'saslStart') return scramStart(connection, command);
    if (name === 'saslContinue') return scramContinue(connection, command);
    const refusal = options.refuses?.(name, command);
    if (refusal !== undefined) return error(refusal.code, refusal.codeName, refusal.errmsg);
    if (options.users !== undefined) {
      if (connection.user === undefined)
        return error(13, 'Unauthorized', `command ${name} requires authentication`);
      const role = options.users[connection.user]?.role;
      // a login without any role may still ask who the server is, as on a server
      const open = name === 'ping' || name === 'buildInfo' || name === 'endSessions';
      if (!open && (role !== 'read' || !READ_COMMANDS.some((allowed) => allowed === name)))
        // a server repeats the command in this text, values and all
        return error(
          13,
          'Unauthorized',
          `not authorized on ${db} to execute command ${JSON.stringify(command, (_k, v: unknown) =>
            typeof v === 'bigint' ? String(v) : v,
          )}`,
        );
    }
    switch (name) {
      case 'ping':
      case 'endSessions':
        return { ok: 1 };
      case 'buildInfo': {
        const version = options.version ?? '7.0.14';
        return { version, versionArray: version.split('.').map(Number), ok: 1 };
      }
      case 'listCollections': {
        if (Object.keys((command['filter'] as Doc | undefined) ?? {}).length > 0)
          return error(2, 'BadValue', 'the imitation has no listCollections filter');
        const infos = Object.entries(databases[db] ?? {}).map(([collection, raw]) => {
          const spec: WireCollection = Array.isArray(raw) ? { docs: raw } : raw;
          return {
            name: collection,
            type: spec.type ?? 'collection',
            options: spec.options ?? {},
            info: { readOnly: spec.type === 'view' },
          };
        });
        return {
          cursor: { firstBatch: infos, id: 0n, ns: `${db}.$cmd.listCollections` },
          ok: 1,
        };
      }
      case 'find': {
        const collection = String(command['find']);
        const known = [
          'find',
          'filter',
          'limit',
          'batchSize',
          'singleBatch',
          'maxTimeMS',
          'lsid',
          '$db',
          '$readPreference',
        ];
        const odd = Object.keys(command).filter((key) => !known.includes(key));
        if (odd.length > 0) return error(9, 'FailedToParse', `find: ${odd.join(', ')}`);
        let docs: Doc[];
        try {
          docs = (specOf(db, collection)?.docs ?? []).filter((doc) =>
            matches(doc, (command['filter'] as Doc | undefined) ?? {}),
          );
        } catch (thrown) {
          const { code, codeName, message } = thrown as {
            code?: number;
            codeName?: string;
            message: string;
          };
          return error(code ?? 2, codeName ?? 'BadValue', message);
        }
        const limit = command['limit'];
        if (typeof limit === 'number' && limit > 0) docs = docs.slice(0, limit);
        const size = command['batchSize'];
        return open(db, collection, docs, command, typeof size === 'number' ? size : undefined);
      }
      case 'aggregate': {
        const collection = String(command['aggregate']);
        const pipeline = command['pipeline'] as Doc[];
        const docs = specOf(db, collection)?.docs ?? [];
        const size = (command['cursor'] as { batchSize?: number } | undefined)?.batchSize;
        const [first, second, ...more] = pipeline;
        const sample = (first?.['$sample'] as { size?: unknown } | undefined)?.size;
        if (second === undefined && typeof sample === 'number')
          // not random and not shuffled: what `$sample` returns on a server is not modelled
          return open(db, collection, docs.slice(0, sample), command, size);
        // what `countDocuments` of the driver sends
        const group = second?.['$group'] as Doc | undefined;
        if (
          more.length === 0 &&
          first !== undefined &&
          Object.keys(first).join() === '$match' &&
          group !== undefined &&
          JSON.stringify(group) === '{"_id":1,"n":{"$sum":1}}'
        ) {
          let n: number;
          try {
            n = docs.filter((doc) => matches(doc, first['$match'] as Doc)).length;
          } catch (thrown) {
            return error(2, 'BadValue', (thrown as Error).message);
          }
          return open(db, collection, n === 0 ? [] : [{ _id: 1, n }], command, size);
        }
        return error(40324, 'Location40324', `unrecognized pipeline ${JSON.stringify(pipeline)}`);
      }
      case 'count': {
        const collection = String(command['count']);
        const spec = specOf(db, collection);
        if (Object.keys((command['query'] as Doc | undefined) ?? {}).length > 0)
          return error(2, 'BadValue', 'the imitation counts whole collections only');
        const maxTimeMS = command['maxTimeMS'];
        if (spec?.fails) {
          const { code, codeName } = spec.fails as { code?: number; codeName?: string };
          return error(code ?? 2, codeName ?? 'BadValue', spec.fails.message);
        }
        if (
          spec?.takesMs !== undefined &&
          typeof maxTimeMS === 'number' &&
          spec.takesMs > maxTimeMS
        )
          return error(50, 'MaxTimeMSExpired', `operation exceeded time limit on ${collection}`);
        return { n: spec?.docs.length ?? 0, ok: 1 };
      }
      case 'getMore': {
        const id = command['getMore'] as bigint;
        const cursor = cursors.get(id);
        if (cursor === undefined)
          return error(43, 'CursorNotFound', `cursor id ${String(id)} not found`);
        const size = command['batchSize'];
        const got = batch(
          cursor,
          typeof size === 'number' ? size : (options.firstBatch ?? cursor.rest.length),
        );
        if ('failed' in got) {
          cursors.delete(id);
          return got.failed;
        }
        const left = cursor.rest.length > 0;
        if (!left) cursors.delete(id);
        return {
          cursor: { nextBatch: got.docs, id: left ? id : 0n, ns: `${db}.${cursor.collection}` },
          ok: 1,
        };
      }
      case 'killCursors': {
        const ids = command['cursors'] as bigint[];
        const killed = ids.filter((id) => cursors.delete(id));
        return {
          cursorsKilled: killed,
          cursorsNotFound: ids.filter((id) => !killed.includes(id)),
          cursorsAlive: [],
          cursorsUnknown: [],
          ok: 1,
        };
      }
      default:
        return error(59, 'CommandNotFound', `no such command: '${name}'`);
    }
  };

  const frame = (opCode: number, responseTo: number, body: Buffer): Buffer => {
    const header = Buffer.alloc(16);
    header.writeInt32LE(16 + body.length, 0);
    header.writeInt32LE(nextRequest++, 4);
    header.writeInt32LE(responseTo, 8);
    header.writeInt32LE(opCode, 12);
    return Buffer.concat([header, body]);
  };

  const handle = (socket: Socket, connection: Connection, message: Buffer): void => {
    const requestId = message.readInt32LE(4);
    const opCode = message.readInt32LE(12);
    let command: Doc;
    let legacy = false;
    let unacknowledged = false;
    let db: string;
    const read = (at: number): Doc =>
      bson.deserialize(message.subarray(at, at + message.readInt32LE(at)), { useBigInt64: true });
    if (opCode === OP_QUERY) {
      legacy = true;
      const nameEnd = message.indexOf(0, 20);
      db = message.toString('utf8', 20, nameEnd).replace(/\.\$cmd$/, '');
      command = read(nameEnd + 1 + 8);
    } else if (opCode === OP_MSG) {
      const flags = message.readUInt32LE(16);
      unacknowledged = (flags & 2) !== 0;
      const end = message.length - ((flags & 1) !== 0 ? 4 : 0);
      let at = 20;
      let body: Doc | undefined;
      while (at < end) {
        const kind = message.readUInt8(at);
        if (kind === 0) {
          body = read(at + 1);
          at += 1 + message.readInt32LE(at + 1);
        } else {
          // a sequence of documents beside the command; this driver was not seen to send one
          at += 1 + message.readInt32LE(at + 1);
        }
      }
      command = body ?? {};
      db = String(command['$db']);
    } else {
      commands.push({
        name: `opcode ${String(opCode)}`,
        db: '',
        command: {},
        legacy: true,
        unacknowledged: false,
        connection: connection.id,
      });
      socket.destroy();
      return;
    }
    const name = Object.keys(command)[0] ?? '';
    commands.push({ name, db, command, legacy, unacknowledged, connection: connection.id });
    if (options.hangs?.(name, command) === true) return;
    if (options.drops?.(name, command) === true) {
      socket.destroy();
      return;
    }
    const reply = Buffer.from(bson.serialize(answer(connection, name, db, command)));
    if (unacknowledged) return;
    if (legacy) {
      const head = Buffer.alloc(20);
      head.writeInt32LE(8, 0); // AwaitCapable
      head.writeBigInt64LE(0n, 4);
      head.writeInt32LE(0, 12);
      head.writeInt32LE(1, 16);
      socket.write(frame(OP_REPLY, requestId, Buffer.concat([head, reply])));
    } else {
      const head = Buffer.alloc(5); // no flags, one section of kind 0
      socket.write(frame(OP_MSG, requestId, Buffer.concat([head, reply])));
    }
  };

  const server: Server = createServer((socket) => {
    const connection: Connection = { id: ++nextConnection };
    sockets.add(socket);
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 4 && pending.length >= pending.readInt32LE(0)) {
        const length = pending.readInt32LE(0);
        const message = pending.subarray(0, length);
        pending = pending.subarray(length);
        handle(socket, connection, message);
      }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    port: (server.address() as AddressInfo).port,
    commands,
    sent: () =>
      commands
        .map((c) => c.name)
        .filter((name) => !['hello', 'isMaster', 'ismaster'].includes(name)),
    received: () => Buffer.concat(chunks).toString('latin1'),
    openCursors: () => cursors.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
