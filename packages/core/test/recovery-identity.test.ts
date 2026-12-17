import { EventEmitter } from 'node:events';
import {
  copyFile,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FileIdentityVault,
  IDENTITY_SECRET_ENV,
  IdentityError,
  InteractiveIdentityProvider,
  MAX_IDENTITY_TTL_MS,
  ProtectedIdentity,
  SealedIdentityVault,
  type IdentityContext,
  type IdentityErrorReason,
  type SealedEntryStore,
  type TerminalInput,
} from '../src/recovery/identity.js';

// Synthetic values only.
const EMAIL = 'zofia.testowa@example.com';
const CUSTOMER = 'cus_SYNTHETIC4711';
const SECRET = 'synthetic-test-secret-0123456789-abcdef';
const OTHER_SECRET = 'another-synthetic-secret-9876543210-xyz';
const HOUR = 60 * 60 * 1000;
const START = Date.parse('2026-03-01T10:00:00Z');
const context: IdentityContext = { operationId: 'op-1', client: 'acme', project: 'shop' };

let dir: string;
let now: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stonekeep-identity-'));
  now = START;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const vault = (secret = SECRET): FileIdentityVault =>
  new FileIdentityVault({
    directory: dir,
    env: { [IDENTITY_SECRET_ENV]: secret },
    now: () => new Date(now),
  });
const person = (): ProtectedIdentity =>
  new ProtectedIdentity({ email: EMAIL, customerId: CUSTOMER });
const fileOf = (ref: { id: string }): string => join(dir, `${ref.id}.skiv`);
const put = (v = vault(), ttlMs = HOUR): ReturnType<FileIdentityVault['put']> =>
  v.put(person(), { ttlMs, context });

function expectNoValues(text: string): void {
  for (const value of [EMAIL, CUSTOMER, 'zofia', 'SYNTHETIC4711', SECRET, OTHER_SECRET]) {
    expect(text).not.toContain(value);
    expect(text).not.toContain(Buffer.from(value).toString('base64').replace(/=+$/, ''));
    expect(text).not.toContain(Buffer.from(value).toString('hex'));
  }
}

/** Expects a refusal with the given reason that shows no value in any form. */
async function refusal(
  run: () => Promise<unknown>,
  reason: IdentityErrorReason,
): Promise<IdentityError> {
  const error = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof IdentityError)) throw new Error(`no refusal, expected ${reason}`);
  expect(error.reason).toBe(reason);
  expect(error.cause).toBeUndefined();
  expectNoValues(
    [
      error.message,
      error.stack,
      inspect(error, { showHidden: true }),
      JSON.stringify(error),
    ].join(),
  );
  return error;
}

describe('ProtectedIdentity', () => {
  it('reveals values only on request', () => {
    const id = person();
    expect(id.reveal()).toEqual({ email: EMAIL, customerId: CUSTOMER });
    expect(id.reveal(['customerId'])).toEqual({ customerId: CUSTOMER });
    const shown = [
      `id: ${String(id)}`,
      id.toString(),
      JSON.stringify({ id }),
      inspect(id),
      inspect({ deep: { id } }, { depth: 9, showHidden: true }),
      inspect(id, { customInspect: false, showHidden: true }),
      JSON.stringify(Object.assign({}, id)),
      JSON.stringify(Object.entries(id)),
    ].join('\n');
    expectNoValues(shown);
    expect(JSON.stringify(id)).toBe('"[redacted] (2 fields)"');
  });

  it('does not let a caller change it through the returned object', () => {
    const id = person();
    id.reveal()['email'] = 'changed';
    expect(id.reveal()['email']).toBe(EMAIL);
  });

  it('refuses bad names and values without showing them', async () => {
    const make = (values: Record<string, unknown>) => () =>
      Promise.resolve().then(() => new ProtectedIdentity(values as Record<string, string>));
    await refusal(make({}), 'invalid_input');
    await refusal(make({ [EMAIL]: 'x' }), 'invalid_input');
    await refusal(make({ email: '  ' }), 'invalid_input');
    await refusal(make({ email: 42 }), 'invalid_input');
    await refusal(make({ email: EMAIL.repeat(100) }), 'invalid_input');
    await refusal(
      () => Promise.resolve().then(() => person().reveal(['auth0Id'])),
      'invalid_input',
    );
  });
});

describe('FileIdentityVault', () => {
  it('gives an identity back to another instance with the same secret', async () => {
    const ref = await put();
    expect(ref.expiresAt).toBe('2026-03-01T11:00:00.000Z');
    const found = await vault().get(ref, context);
    expect(found.reveal()).toEqual({ email: EMAIL, customerId: CUSTOMER });
  });

  it('uses random ids and writes no value, context or length to disk', async () => {
    const refs = await Promise.all([put(), put(), put()]);
    expect(new Set(refs.map((r) => r.id)).size).toBe(3);
    for (const ref of refs) {
      expect(Object.keys(ref).sort()).toEqual(['expiresAt', 'id']);
      expect(ref.id).toMatch(/^[0-9a-f]{32}$/);
      expectNoValues(JSON.stringify(ref));
    }
    const short = await vault().put(new ProtectedIdentity({ email: 'a@example.com' }), {
      ttlMs: HOUR,
      context,
    });
    const sizes = await Promise.all(
      [...refs, short].map(async (r) => (await stat(fileOf(r))).size),
    );
    expect(new Set(sizes).size).toBe(1);
    for (const name of await readdir(dir)) {
      expectNoValues(name);
      const text = (await readFile(join(dir, name))).toString('latin1');
      expectNoValues(text);
      for (const word of ['email', 'customerId', 'acme', 'op-1']) expect(text).not.toContain(word);
    }
    expectNoValues(inspect(vault(), { showHidden: true, depth: 9 }) + JSON.stringify(vault()));
  });

  it.each([
    { operationId: 'op-2' },
    { client: 'other' },
    { project: 'blog' },
    { client: 'acmes', project: 'hop' },
  ])('refuses another context %o', async (change) => {
    const ref = await put();
    await refusal(() => vault().get(ref, { ...context, ...change }), 'wrong_context');
    // a refused read does not destroy the entry
    await expect(vault().get(ref, context)).resolves.toBeInstanceOf(ProtectedIdentity);
  });

  it('refuses an expired entry, removes it, and refuses a copy put back', async () => {
    const ref = await put();
    const copy = join(dir, 'copy');
    await copyFile(fileOf(ref), copy);
    now = START + HOUR - 1;
    await vault().get(ref, context);
    now = START + HOUR;
    await refusal(() => vault().get(ref, context), 'expired');
    await refusal(() => vault().get(ref, context), 'not_found');
    await copyFile(copy, fileOf(ref));
    // a later date in the reference changes nothing
    await refusal(
      () => vault().get({ ...ref, expiresAt: '2030-01-01T00:00:00Z' }, context),
      'expired',
    );
    // clock turned back to when the entry was valid
    await copyFile(copy, fileOf(ref));
    now = START + HOUR / 2;
    await refusal(() => vault().get(ref, context), 'clock');
    await refusal(() => put(), 'clock');
  });

  it('refuses when the clock is behind the entry, even without the recorded time', async () => {
    const ref = await put();
    await rm(join(dir, 'clock.skiv'));
    now = START - HOUR;
    await refusal(() => vault().get(ref, context), 'clock');
  });

  it('accepts a small clock correction', async () => {
    const ref = await put();
    now = START - 2000;
    await expect(vault().get(ref, context)).resolves.toBeInstanceOf(ProtectedIdentity);
  });

  it('refuses a file with any changed byte', async () => {
    const v = vault();
    const ref = await put(v);
    const good = await readFile(fileOf(ref));
    for (let i = 0; i < good.length; i += 1) {
      const bad = Buffer.from(good);
      bad.writeUInt8(bad.readUInt8(i) ^ 1, i);
      await writeFile(fileOf(ref), bad);
      await refusal(() => v.get(ref, context), i === 4 ? 'unsupported_version' : 'unreadable');
    }
  });

  it('refuses truncated, empty, extended and foreign files', async () => {
    const v = vault();
    const ref = await put(v);
    const good = await readFile(fileOf(ref));
    for (const bad of [
      Buffer.alloc(0),
      good.subarray(0, 3),
      good.subarray(0, 80),
      good.subarray(0, good.length - 1),
      Buffer.concat([good, Buffer.alloc(1)]),
      Buffer.from(JSON.stringify({ email: EMAIL })),
    ]) {
      await writeFile(fileOf(ref), bad);
      await refusal(() => v.get(ref, context), 'unreadable');
    }
  });

  it('refuses entries swapped between two references', async () => {
    const a = await put();
    const b = await put();
    const [dataA, dataB] = [await readFile(fileOf(a)), await readFile(fileOf(b))];
    await writeFile(fileOf(a), dataB);
    await writeFile(fileOf(b), dataA);
    await refusal(() => vault().get(a, context), 'unreadable');
    await refusal(() => vault().get(b, context), 'unreadable');
  });

  it('refuses another secret for reading and writing, and purges nothing with it', async () => {
    const ref = await put();
    const wrong = vault(OTHER_SECRET);
    await refusal(() => wrong.get(ref, context), 'unreadable');
    await refusal(() => put(wrong), 'unreadable');
    now = START + 2 * HOUR;
    expect(await wrong.purgeExpired()).toEqual({ removed: 0, kept: 0, unreadable: 1 });
    expect(await vault().purgeExpired()).toEqual({ removed: 1, kept: 0, unreadable: 0 });
  });

  it('requires a long enough secret', async () => {
    const make = (env: Record<string, string>) => () =>
      Promise.resolve().then(() => new FileIdentityVault({ directory: dir, env }));
    const error = await refusal(make({}), 'bad_secret');
    expect(error.message).toContain(IDENTITY_SECRET_ENV);
    await refusal(make({ [IDENTITY_SECRET_ENV]: SECRET.slice(0, 31) }), 'bad_secret');
    await refusal(make({ [IDENTITY_SECRET_ENV]: 'x'.padEnd(40) }), 'bad_secret');
  });

  it('keeps every entry when two instances write at the same time', async () => {
    const [a, b] = [vault(), vault()];
    const refs = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        (i % 2 ? a : b).put(new ProtectedIdentity({ email: `p${i}@example.com` }), {
          ttlMs: HOUR,
          context,
        }),
      ),
    );
    const reader = vault();
    for (const [i, ref] of refs.entries()) {
      expect((await reader.get(ref, context)).reveal()).toEqual({ email: `p${i}@example.com` });
    }
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(await reader.purgeExpired()).toEqual({ removed: 0, kept: 40, unreadable: 0 });
  });

  it('deletes an entry once and for all, twice without an error', async () => {
    const ref = await put();
    await vault().delete(ref);
    await vault().delete(ref);
    await refusal(() => vault().get(ref, context), 'not_found');
  });

  it('purges expired entries and old temporary files only', async () => {
    await put();
    const kept = await put(vault(), 3 * HOUR);
    const [old, fresh] = [`${'a'.repeat(32)}.tmp`, `${'b'.repeat(32)}.tmp`];
    for (const name of [old, fresh, 'notes.tmp']) await writeFile(join(dir, name), 'x');
    now = START + 2 * HOUR;
    await utimes(join(dir, old), new Date(START), new Date(START));
    await utimes(join(dir, fresh), new Date(now), new Date(now));
    await utimes(join(dir, 'notes.tmp'), new Date(START), new Date(START));
    expect(await vault().purgeExpired()).toEqual({ removed: 1, kept: 1, unreadable: 0 });
    const left = await readdir(dir);
    expect(left.sort()).toEqual(['clock.skiv', `${kept.id}.skiv`, fresh, 'notes.tmp'].sort());
  });

  it('purges an absent directory without creating it', async () => {
    const directory = join(dir, 'missing');
    const v = new FileIdentityVault({ directory, env: { [IDENTITY_SECRET_ENV]: SECRET } });
    expect(await v.purgeExpired()).toEqual({ removed: 0, kept: 0, unreadable: 0 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('refuses a bad time limit, context or reference without showing it', async () => {
    for (const ttlMs of [0, -1, 1.5, Number.NaN, MAX_IDENTITY_TTL_MS + 1]) {
      await refusal(() => put(vault(), ttlMs), 'invalid_input');
    }
    await refusal(
      () => vault().put(person(), { ttlMs: HOUR, context: { ...context, project: '' } }),
      'invalid_input',
    );
    for (const id of [EMAIL, `../${CUSTOMER}`, 'clock', '']) {
      await refusal(() => vault().get({ id, expiresAt: '' }, context), 'invalid_input');
      await refusal(() => vault().delete({ id, expiresAt: '' }), 'invalid_input');
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('reports a storage failure by code only', async () => {
    const directory = join(dir, 'file');
    await writeFile(directory, 'x');
    const v = new FileIdentityVault({ directory, env: { [IDENTITY_SECRET_ENV]: SECRET } });
    const error = await refusal(() => v.put(person(), { ttlMs: HOUR, context }), 'storage');
    expect(error.message).not.toContain(dir);
  });

  it('says honestly who can open the files', async () => {
    const ref = await put();
    if (process.platform === 'win32') {
      expect(vault().fileAccess).toBe('inherited');
    } else {
      expect(vault().fileAccess).toBe('owner_only');
      expect((await stat(fileOf(ref))).mode & 0o777).toBe(0o600);
    }
  });
});

describe('SealedIdentityVault with a store of the customer', () => {
  it('hands the store ciphertext only and hides the text of its errors', async () => {
    const entries = new Map<string, Uint8Array>();
    const store: SealedEntryStore = {
      write: (name, data) => Promise.resolve(void entries.set(name, data)),
      read: (name) => Promise.resolve(entries.get(name)),
      remove: (name) => Promise.resolve(void entries.delete(name)),
      list: () => Promise.resolve([...entries.keys()]),
    };
    const v = new SealedIdentityVault({ store, env: { [IDENTITY_SECRET_ENV]: SECRET } });
    const ref = await v.put(person(), { ttlMs: HOUR, context });
    expect((await v.get(ref, context)).reveal()).toEqual(person().reveal());
    for (const data of entries.values()) expectNoValues(Buffer.from(data).toString('latin1'));
    store.read = () => Promise.reject(new Error(`denied for ${EMAIL}`));
    await refusal(() => v.get(ref, context), 'storage');
  });
});

class FakeTerminal extends EventEmitter implements TerminalInput {
  isTTY = true;
  isRaw = false;
  readonly modes: boolean[] = [];
  setRawMode(mode: boolean): this {
    this.isRaw = mode;
    this.modes.push(mode);
    return this;
  }
  resume(): this {
    return this;
  }
  pause(): this {
    return this;
  }
}

describe('InteractiveIdentityProvider', () => {
  const typing = (
    chunks: readonly (string | Buffer)[],
    fields: readonly string[] = ['customerId'],
  ): { terminal: FakeTerminal; shown: () => string; result: Promise<ProtectedIdentity> } => {
    const terminal = new FakeTerminal();
    let shown = '';
    const output = { write: (text: string) => (shown += text) };
    const result = new InteractiveIdentityProvider({ input: terminal, output }).provide(fields);
    for (const chunk of chunks) {
      expect(terminal.isRaw).toBe(true);
      terminal.emit('data', chunk);
    }
    return { terminal, shown: () => shown, result };
  };

  it('reads hidden values in raw mode and restores the terminal', async () => {
    const { terminal, shown, result } = typing(
      [`${CUSTOMER}\r`, `${CUSTOMER}\r`, `${EMAIL}X\u007f\r\n${EMAIL}\r\n`],
      ['customerId', 'email'],
    );
    expect((await result).reveal()).toEqual({ customerId: CUSTOMER, email: EMAIL });
    expectNoValues(shown());
    expect(shown()).toContain('Podaj wartość pola „customerId”');
    expect(terminal.modes).toEqual([true, false]);
    expect(terminal.listenerCount('data') + terminal.listenerCount('end')).toBe(0);
  });

  it('puts together a character split between two chunks', async () => {
    const bytes = Buffer.from('żółw\rżółw\r');
    const { result } = typing([bytes.subarray(0, 1), bytes.subarray(1)]);
    expect((await result).reveal()).toEqual({ customerId: 'żółw' });
  });

  it.each([
    ['Ctrl+C', [`${CUSTOMER}\u0003`], 'cancelled'],
    ['Ctrl+D', ['\u0004'], 'cancelled'],
    ['an empty answer', ['\r'], 'invalid_input'],
    ['two different answers', [`${CUSTOMER}\r${CUSTOMER}1\r`], 'invalid_input'],
    ['an arrow key', [`${CUSTOMER}\u001b[D1\r`], 'invalid_input'],
  ] as const)('refuses %s and restores the terminal', async (_name, chunks, reason) => {
    const { terminal, shown, result } = typing(chunks);
    await refusal(() => result, reason);
    expectNoValues(shown());
    expect(terminal.modes).toEqual([true, false]);
  });

  it('stops when the terminal is closed', async () => {
    const { terminal, result } = typing([CUSTOMER]);
    terminal.emit('end');
    await refusal(() => result, 'cancelled');
  });

  it('never asks without a terminal, not even through a custom prompt', async () => {
    let asked = 0;
    const ask = (): Promise<string> => {
      asked += 1;
      return Promise.resolve(CUSTOMER);
    };
    const input = new FakeTerminal();
    input.isTTY = false;
    const provider = new InteractiveIdentityProvider({ input, ask });
    await refusal(() => provider.provide(['customerId']), 'not_a_terminal');
    expect(asked).toBe(0);
  });

  it('refuses a terminal that cannot hide input', async () => {
    const input: TerminalInput = {
      isTTY: true,
      resume: () => undefined,
      pause: () => undefined,
      on: () => undefined,
      off: () => undefined,
    };
    await refusal(
      () => new InteractiveIdentityProvider({ input }).provide(['email']),
      'not_a_terminal',
    );
  });

  it('checks field names before asking and hides errors of a custom prompt', async () => {
    const input = new FakeTerminal();
    const questions: string[] = [];
    const ok = new InteractiveIdentityProvider({
      input,
      ask: ({ field, repeat }) => {
        questions.push(`${field}:${String(repeat)}`);
        return Promise.resolve(EMAIL);
      },
    });
    for (const fields of [[], [EMAIL], ['email', 'email']]) {
      await refusal(() => ok.provide(fields), 'invalid_input');
    }
    expect(questions).toEqual([]);
    expect((await ok.provide(['email'])).reveal()).toEqual({ email: EMAIL });
    expect(questions).toEqual(['email:false', 'email:true']);
    const failing = new InteractiveIdentityProvider({
      input,
      ask: () => Promise.reject(new Error(`bad answer ${EMAIL}`)),
    });
    await refusal(() => failing.provide(['email']), 'cancelled');
  });
});
