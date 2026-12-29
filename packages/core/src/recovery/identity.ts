import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { inspect } from 'node:util';
import { StonekeepError, type StonekeepErrorCode } from '../errors.js';
import type { IdentityRef } from './types.js';

/**
 * External identifiers (a Stripe customer id, an e-mail) that a deletion still needs after the
 * database row is gone. They live in an encrypted store with a deadline, or are typed in again by
 * a person. The journal only ever holds an `IdentityRef`.
 *
 * What this does not protect against:
 * - Anyone who has both the files and the secret can read entries that have not been deleted, and
 *   copies of those that have. Keep the secret out of the vault directory and out of its backups.
 * - Deleting a file does not erase it from an SSD, a copy-on-write file system, a snapshot or a
 *   backup, and neither would overwriting it, so it is not overwritten. What remains there is
 *   ciphertext; destroying the secret is what makes every copy unreadable.
 * - The deadline is enforced by this code and the local clock, not by the encryption. See
 *   `SealedIdentityVault` for what happens when the clock moves.
 * - JavaScript strings cannot be wiped from memory.
 */

export type IdentityErrorReason =
  | 'invalid_input'
  | 'bad_secret'
  | 'not_found'
  | 'expired'
  /** The entry belongs to another operation, client or project. */
  | 'wrong_context'
  /** Changed, truncated, moved under another id, or written with another secret. */
  | 'unreadable'
  | 'unsupported_version'
  /** The system clock is behind a time the vault has already seen. */
  | 'clock'
  | 'storage'
  | 'not_a_terminal'
  | 'cancelled';

const ERROR_CODES: Partial<Record<IdentityErrorReason, StonekeepErrorCode>> = {
  invalid_input: 'CONFIG',
  bad_secret: 'CONFIG',
  not_a_terminal: 'CONFIG',
  storage: 'IO',
};

/** Never carries a value, nor the original error: those can quote file contents or paths. */
export class IdentityError extends StonekeepError {
  readonly reason: IdentityErrorReason;

  constructor(reason: IdentityErrorReason, message: string) {
    super(ERROR_CODES[reason] ?? 'SAFETY', message);
    this.name = 'IdentityError';
    this.reason = reason;
  }
}

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const MAX_FIELDS = 32;
const MAX_VALUE_LENGTH = 1024;

function checkFieldNames(fields: readonly string[]): void {
  if (fields.length === 0 || fields.length > MAX_FIELDS) {
    throw new IdentityError('invalid_input', `Expected 1 to ${MAX_FIELDS} identity fields`);
  }
  // Not echoed: a value passed in place of a name would end up in the message.
  if (!fields.every((f) => typeof f === 'string' && FIELD_NAME.test(f))) {
    throw new IdentityError('invalid_input', 'An identity field has an invalid name');
  }
  if (new Set(fields).size !== fields.length) {
    throw new IdentityError('invalid_input', 'An identity field is listed twice');
  }
}

/**
 * Identifiers of one person. Values are only available through `reveal()`; string interpolation,
 * JSON and util.inspect print a placeholder with the number of fields.
 */
export class ProtectedIdentity {
  readonly #values: ReadonlyMap<string, string>;

  constructor(values: Readonly<Record<string, string>>) {
    const entries = Object.entries(values);
    checkFieldNames(entries.map(([name]) => name));
    for (const [name, value] of entries) {
      if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_VALUE_LENGTH) {
        throw new IdentityError(
          'invalid_input',
          `Identity field "${name}" must be a non-empty text of at most ${MAX_VALUE_LENGTH} characters`,
        );
      }
    }
    this.#values = new Map(entries);
  }

  get fields(): readonly string[] {
    return [...this.#values.keys()];
  }

  /**
   * The plain values, as a new object. Pass the names a connector expects to hand over only those;
   * a missing one is an error.
   */
  reveal(fields: readonly string[] = this.fields): Record<string, string> {
    checkFieldNames(fields);
    return Object.fromEntries(
      fields.map((name) => {
        const value = this.#values.get(name);
        if (value === undefined) {
          throw new IdentityError('invalid_input', `Identity field "${name}" is missing`);
        }
        return [name, value];
      }),
    );
  }

  toString(): string {
    return `[redacted] (${this.#values.size} fields)`;
  }

  toJSON(): string {
    return this.toString();
  }

  [inspect.custom](): string {
    return `ProtectedIdentity(${this.toString()})`;
  }
}

/** What an entry is bound to. Reading it with any other context fails. Not personal data. */
export interface IdentityContext {
  operationId: string;
  client: string;
  project: string;
}

export interface PurgeResult {
  removed: number;
  /** Still valid. */
  kept: number;
  /** Damaged or written with another secret. Left in place: the deadline cannot be trusted. */
  unreadable: number;
}

export interface IdentityVault {
  put(
    identity: ProtectedIdentity,
    options: { ttlMs: number; context: IdentityContext },
  ): Promise<IdentityRef>;
  get(ref: IdentityRef, context: IdentityContext): Promise<ProtectedIdentity>;
  /** Deleting an entry that is not there is not an error. */
  delete(ref: IdentityRef): Promise<void>;
  /**
   * One keyed hash for each of `fields` that the identity has, equal for equal values of the same client and project. The journal
   * uses them to refuse a second operation for a person whose first one is unfinished. They are
   * pseudonyms, so they are kept only until then. Values that differ in spelling are not matched.
   */
  marks(
    identity: ProtectedIdentity,
    fields: readonly string[],
    scope: Pick<IdentityContext, 'client' | 'project'>,
  ): Promise<string[]>;
  purgeExpired(): Promise<PurgeResult>;
}

/**
 * Where encrypted entries are kept. Implement this to use your own store (HashiCorp Vault, AWS
 * Secrets Manager, ...) and pass it to `SealedIdentityVault`: the store only sees ciphertext, and
 * the deadline and the binding to a project are still checked here. Stonekeep ships no such
 * implementation.
 *
 * Names are 32 hex characters or `clock`. Errors are reduced to a short code, so their text is lost.
 */
export interface SealedEntryStore {
  /** Replaces an existing entry. Must be all or nothing. */
  write(name: string, data: Uint8Array): Promise<void>;
  read(name: string): Promise<Uint8Array | undefined>;
  /** Removing an entry that is not there is not an error. */
  remove(name: string): Promise<void>;
  list(): Promise<string[]>;
}

/** Longest time an entry may be kept. Store the identity again if an operation needs longer. */
export const MAX_IDENTITY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const IDENTITY_SECRET_ENV = 'STONEKEEP_IDENTITY_SECRET';

const MIN_SECRET_LENGTH = 32;
/** Time servers correct a clock by seconds; this is how far back it may go unnoticed. */
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
const CLOCK_STEP_MS = 60 * 1000;
const CLOCK_ENTRY = 'clock';
const ENTRY_ID = /^[0-9a-f]{32}$/;

// Entry: magic, version, issued at, expires at, nonce | ciphertext | GCM tag | HMAC of all before.
// The HMAC lets a purge trust the deadline without knowing the context, and lets a wrong context be
// told apart from a damaged file.
const ENTRY_MAGIC = Buffer.from('SKIV');
const CLOCK_MAGIC = Buffer.from('SKIC');
const VERSION = 1;
const HEADER_LENGTH = 4 + 1 + 8 + 8;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const MAC_LENGTH = 32;
const MIN_ENTRY_LENGTH = HEADER_LENGTH + NONCE_LENGTH + TAG_LENGTH + MAC_LENGTH;
const CLOCK_LENGTH = 4 + 1 + 8 + MAC_LENGTH;
/** Plaintext is padded to a multiple of this, so the size does not give away a value's length. */
const PADDING = 256;

type Env = Readonly<Record<string, string | undefined>>;

export interface SealedIdentityVaultOptions {
  store: SealedEntryStore;
  env: Env;
  /** Name of the variable with the secret. */
  secretEnv?: string;
  now?: () => Date;
}

function storageError(action: string, error: unknown): IdentityError {
  const code = (error as { code?: unknown } | null)?.code;
  const shown = typeof code === 'string' && /^E[A-Z]{2,15}$/.test(code) ? ` (${code})` : '';
  return new IdentityError('storage', `Cannot ${action} the identity vault${shown}`);
}

function deriveMaster(secret: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // The salt is fixed so that instances share entries without a shared salt file. A long random
    // secret is what protects the entries; scrypt only slows down guessing a poor one.
    scrypt(
      secret,
      'stonekeep/identity-vault/v1',
      32,
      { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}

function subkey(master: Buffer, salt: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, salt, purpose, 32));
}

function macMatches(key: Buffer, data: Buffer): boolean {
  const split = data.length - MAC_LENGTH;
  const expected = createHmac('sha256', key).update(data.subarray(0, split)).digest();
  return timingSafeEqual(expected, data.subarray(split));
}

function withMac(key: Buffer, data: Buffer): Buffer {
  return Buffer.concat([data, createHmac('sha256', key).update(data).digest()]);
}

function checkContext(context: IdentityContext): void {
  for (const key of ['operationId', 'client', 'project'] as const) {
    const value: unknown = context[key];
    if (typeof value !== 'string' || value.trim() === '' || value.length > 256) {
      throw new IdentityError('invalid_input', `Identity context: "${key}" is missing or too long`);
    }
  }
}

function checkRef(ref: IdentityRef): void {
  // The id becomes a file name. Not echoed: it could be an identifier pasted by mistake.
  if (typeof ref.id !== 'string' || !ENTRY_ID.test(ref.id)) {
    throw new IdentityError('invalid_input', 'Invalid identity reference');
  }
}

function associatedData(id: string, header: Buffer, context: IdentityContext): Buffer {
  const { operationId, client, project } = context;
  // JSON keeps ("a", "bc") and ("ab", "c") apart.
  return Buffer.from(JSON.stringify([id, header.toString('hex'), operationId, client, project]));
}

interface OpenEntry {
  issuedAt: number;
  expiresAt: number;
  data: Buffer;
}

/**
 * AES-256-GCM over any store. The deadline is part of the authenticated data, so a copied-back file
 * is still expired and an edited deadline makes the entry unreadable.
 *
 * Clock: the latest time seen is kept next to the entries. If the system clock is more than five
 * minutes behind it, or behind the time an entry was written, nothing is handed out. A clock turned
 * back cannot be noticed when the vault was not used in between, or when the recorded time was
 * rolled back together with the entries. Likewise an entry that was deleted before its deadline and
 * then restored from a backup is readable until that deadline.
 *
 * One store, one secret. To change the secret, let the entries expire and start an empty store.
 */
export class SealedIdentityVault implements IdentityVault {
  readonly #store: SealedEntryStore;
  readonly #secret: string;
  readonly #now: () => Date;
  #master: Promise<Buffer> | undefined;

  constructor(options: SealedIdentityVaultOptions) {
    const name = options.secretEnv ?? IDENTITY_SECRET_ENV;
    const secret = options.env[name]?.trim() ?? '';
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new IdentityError(
        'bad_secret',
        `${name} must be set to a random secret of at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    this.#store = options.store;
    this.#secret = secret;
    this.#now = options.now ?? (() => new Date());
  }

  async put(
    identity: ProtectedIdentity,
    options: { ttlMs: number; context: IdentityContext },
  ): Promise<IdentityRef> {
    const { ttlMs, context } = options;
    checkContext(context);
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_IDENTITY_TTL_MS) {
      throw new IdentityError(
        'invalid_input',
        `ttlMs must be a whole number from 1 to ${MAX_IDENTITY_TTL_MS}`,
      );
    }
    const values = identity.reveal();
    const master = await this.#key();
    const issuedAt = await this.#time(master, true);
    const expiresAt = issuedAt + ttlMs;

    const id = randomBytes(16).toString('hex');
    const header = Buffer.alloc(HEADER_LENGTH);
    ENTRY_MAGIC.copy(header);
    header.writeUInt8(VERSION, 4);
    header.writeBigUInt64BE(BigInt(issuedAt), 5);
    header.writeBigUInt64BE(BigInt(expiresAt), 13);

    const json = Buffer.from(JSON.stringify(values));
    // JSON.parse ignores trailing spaces.
    const plain = Buffer.alloc(Math.ceil(json.length / PADDING) * PADDING, ' ');
    json.copy(plain);
    const nonce = randomBytes(NONCE_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', subkey(master, id, 'encrypt'), nonce, {
      authTagLength: TAG_LENGTH,
    });
    cipher.setAAD(associatedData(id, header, context));
    const sealed = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    json.fill(0);
    plain.fill(0);

    const data = withMac(subkey(master, id, 'mac'), Buffer.concat([header, nonce, sealed]));
    await this.#call('write to', () => this.#store.write(id, data));
    return { id, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** The stored deadline counts, not `ref.expiresAt`. An expired entry is removed. */
  async get(ref: IdentityRef, context: IdentityContext): Promise<ProtectedIdentity> {
    checkRef(ref);
    checkContext(context);
    const master = await this.#key();
    const now = await this.#time(master, false);
    const raw = await this.#call('read', () => this.#store.read(ref.id));
    if (raw === undefined) {
      throw new IdentityError('not_found', 'The identity is not in the vault (deleted or purged)');
    }
    const entry = this.#open(master, ref.id, raw);
    if (entry.issuedAt > now + CLOCK_TOLERANCE_MS) throw clockError();
    if (now >= entry.expiresAt) {
      // The answer is the same if removing fails; the next purge tries again.
      await this.#store.remove(ref.id).catch(() => undefined);
      throw new IdentityError('expired', 'The stored identity has expired');
    }
    return this.#decrypt(master, ref.id, entry.data, context);
  }

  async delete(ref: IdentityRef): Promise<void> {
    checkRef(ref);
    await this.#call('delete from', () => this.#store.remove(ref.id));
  }

  async marks(
    identity: ProtectedIdentity,
    fields: readonly string[],
    scope: Pick<IdentityContext, 'client' | 'project'>,
  ): Promise<string[]> {
    const key = subkey(await this.#key(), 'person', 'mark');
    const present = identity.fields.filter((f) => fields.includes(f));
    if (present.length === 0) return [];
    return Object.entries(identity.reveal(present)).map(([field, value]) =>
      createHmac('sha256', key)
        .update(JSON.stringify([scope.client, scope.project, field, value]))
        .digest('hex'),
    );
  }

  async purgeExpired(): Promise<PurgeResult> {
    const master = await this.#key();
    const recorded = await this.#recordedTime(master);
    // A clock that is behind must not stop the purge: the later of the two times is used.
    const now = Math.max(this.#now().getTime(), recorded === 'invalid' ? 0 : recorded);
    const result: PurgeResult = { removed: 0, kept: 0, unreadable: 0 };
    for (const id of await this.#call('list', () => this.#store.list())) {
      if (!ENTRY_ID.test(id)) continue;
      const raw = await this.#call('read', () => this.#store.read(id));
      if (raw === undefined) continue; // removed by another process meanwhile
      let expiresAt: number;
      try {
        expiresAt = this.#open(master, id, raw).expiresAt;
      } catch {
        result.unreadable += 1;
        continue;
      }
      if (now < expiresAt) {
        result.kept += 1;
        continue;
      }
      await this.#call('delete from', () => this.#store.remove(id));
      result.removed += 1;
    }
    return result;
  }

  #key(): Promise<Buffer> {
    this.#master ??= deriveMaster(this.#secret);
    return this.#master;
  }

  async #call<T>(action: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw storageError(action, error);
    }
  }

  /** Checks everything that can be checked without the context. */
  #open(master: Buffer, id: string, raw: Uint8Array): OpenEntry {
    const data = Buffer.from(raw);
    const isEntry = data.length >= MIN_ENTRY_LENGTH && data.subarray(0, 4).equals(ENTRY_MAGIC);
    if (isEntry && data[4] !== VERSION) {
      throw new IdentityError(
        'unsupported_version',
        'The stored identity has a format this version of Stonekeep does not know',
      );
    }
    if (!isEntry || !macMatches(subkey(master, id, 'mac'), data)) {
      throw new IdentityError(
        'unreadable',
        'The stored identity is damaged, was moved, or was written with another secret',
      );
    }
    return {
      issuedAt: Number(data.readBigUInt64BE(5)),
      expiresAt: Number(data.readBigUInt64BE(13)),
      data,
    };
  }

  #decrypt(master: Buffer, id: string, data: Buffer, context: IdentityContext): ProtectedIdentity {
    const header = data.subarray(0, HEADER_LENGTH);
    const body = HEADER_LENGTH + NONCE_LENGTH;
    const tag = data.length - MAC_LENGTH - TAG_LENGTH;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      subkey(master, id, 'encrypt'),
      data.subarray(HEADER_LENGTH, body),
      { authTagLength: TAG_LENGTH },
    );
    decipher.setAAD(associatedData(id, header, context));
    decipher.setAuthTag(data.subarray(tag, tag + TAG_LENGTH));
    let plain: Buffer;
    try {
      plain = Buffer.concat([decipher.update(data.subarray(body, tag)), decipher.final()]);
    } catch {
      // The file itself is intact (`#open`), so only the context can be different.
      throw new IdentityError(
        'wrong_context',
        'The stored identity belongs to another operation, client or project',
      );
    }
    const values = JSON.parse(plain.toString('utf8')) as Record<string, string>;
    plain.fill(0);
    return new ProtectedIdentity(values);
  }

  /** Current time for deadlines: never earlier than the recorded one. */
  async #time(master: Buffer, writing: boolean): Promise<number> {
    const now = this.#now().getTime();
    const recorded = await this.#recordedTime(master);
    if (recorded === 'invalid') {
      // For reading, the entry's own check decides. Never overwritten: it may be the vault of
      // someone who uses another secret.
      if (!writing) return now;
      throw new IdentityError(
        'unreadable',
        'The identity vault was created with another secret, or its recorded time is damaged',
      );
    }
    if (now < recorded - CLOCK_TOLERANCE_MS) throw clockError();
    if (now > recorded + CLOCK_STEP_MS) {
      const data = Buffer.alloc(4 + 1 + 8);
      CLOCK_MAGIC.copy(data);
      data.writeUInt8(VERSION, 4);
      data.writeBigUInt64BE(BigInt(now), 5);
      const sealed = withMac(subkey(master, CLOCK_ENTRY, 'mac'), data);
      if (writing) await this.#call('write to', () => this.#store.write(CLOCK_ENTRY, sealed));
      // Reading still works from a read-only store.
      else await this.#store.write(CLOCK_ENTRY, sealed).catch(() => undefined);
    }
    return Math.max(now, recorded);
  }

  async #recordedTime(master: Buffer): Promise<number | 'invalid'> {
    const raw = await this.#call('read', () => this.#store.read(CLOCK_ENTRY));
    if (raw === undefined) return 0;
    const data = Buffer.from(raw);
    const valid =
      data.length === CLOCK_LENGTH &&
      data.subarray(0, 4).equals(CLOCK_MAGIC) &&
      data[4] === VERSION &&
      macMatches(subkey(master, CLOCK_ENTRY, 'mac'), data);
    return valid ? Number(data.readBigUInt64BE(5)) : 'invalid';
  }
}

function clockError(): IdentityError {
  return new IdentityError(
    'clock',
    'The system clock is behind the time recorded in the identity vault. Correct the clock; if the recorded time was wrong, start an empty vault and enter the identifiers again',
  );
}

const FILE_SUFFIX = '.skiv';
const STALE_TEMP_MS = 60 * 60 * 1000;
const MAX_FILE_BYTES = 1024 * 1024;

/** Windows refuses to replace or delete a file for the moment another process has it open. */
async function retryBusy<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      const busy = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(code);
      if (!busy || attempt >= 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5 * attempt + Math.random() * 10));
    }
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** One file per entry, so two processes never rewrite each other's entries. */
class FileEntryStore implements SealedEntryStore {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  #path(name: string): string {
    return join(this.#directory, `${name}${FILE_SUFFIX}`);
  }

  async write(name: string, data: Uint8Array): Promise<void> {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    const temp = join(this.#directory, `${randomBytes(16).toString('hex')}.tmp`);
    try {
      const file = await open(temp, 'wx', 0o600);
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      await retryBusy(() => rename(temp, this.#path(name)));
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
    await this.#syncDirectory();
  }

  async read(name: string): Promise<Uint8Array | undefined> {
    try {
      return await retryBusy(async () => {
        const { size } = await stat(this.#path(name));
        // No entry is this large; treat it as damaged instead of loading it.
        if (size > MAX_FILE_BYTES) return new Uint8Array();
        return await readFile(this.#path(name));
      });
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async remove(name: string): Promise<void> {
    await retryBusy(() => rm(this.#path(name), { force: true }));
  }

  async list(): Promise<string[]> {
    return (await this.#files())
      .filter((f) => f.endsWith(FILE_SUFFIX))
      .map((f) => f.slice(0, -FILE_SUFFIX.length));
  }

  /** Files left by a process that died while writing. */
  async removeStaleTemps(now: number): Promise<void> {
    for (const file of await this.#files()) {
      if (!/^[0-9a-f]{32}\.tmp$/.test(file)) continue;
      const path = join(this.#directory, file);
      try {
        if (now - (await stat(path)).mtimeMs > STALE_TEMP_MS) {
          await retryBusy(() => rm(path, { force: true }));
        }
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
  }

  async #files(): Promise<string[]> {
    try {
      return await readdir(this.#directory);
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }

  /** Makes the rename survive a power cut. Windows cannot open a directory for this. */
  async #syncDirectory(): Promise<void> {
    if (process.platform === 'win32') return;
    try {
      const directory = await open(this.#directory, 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } catch {
      // Some network file systems do not support it; the entry itself is already written.
    }
  }
}

export interface FileIdentityVaultOptions {
  /** Outside the repository and outside regular backups. Use one directory per secret. */
  directory: string;
  env: Env;
  secretEnv?: string;
  now?: () => Date;
}

/** Encrypted files in a local directory. */
export class FileIdentityVault extends SealedIdentityVault {
  readonly #files: FileEntryStore;
  readonly #clock: () => Date;
  /**
   * Who can open the files. `owner_only`: created with mode 0600 in a directory created with 0700
   * (an existing directory keeps its mode). `inherited`: Windows ignores these modes and the files
   * get the access list of the parent directory, so choose one that only the operator can open.
   */
  readonly fileAccess: 'owner_only' | 'inherited' =
    process.platform === 'win32' ? 'inherited' : 'owner_only';

  constructor(options: FileIdentityVaultOptions) {
    const { directory, ...rest } = options;
    if (directory.trim() === '') {
      throw new IdentityError('invalid_input', 'The identity vault needs a directory');
    }
    const files = new FileEntryStore(directory);
    super({ ...rest, store: files });
    this.#files = files;
    this.#clock = options.now ?? (() => new Date());
  }

  override async purgeExpired(): Promise<PurgeResult> {
    const result = await super.purgeExpired();
    try {
      await this.#files.removeStaleTemps(this.#clock().getTime());
    } catch (error) {
      throw storageError('delete from', error);
    }
    return result;
  }
}

/** The parts of `process.stdin` that are used. */
export interface TerminalInput {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?(mode: boolean): unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface TerminalOutput {
  write(text: string): unknown;
}

export interface IdentityQuestion {
  field: string;
  /** True when the same value is asked for the second time. */
  repeat: boolean;
}

export interface InteractiveIdentityOptions {
  input?: TerminalInput;
  /** Standard error by default, so that piped output stays clean. */
  output?: TerminalOutput;
  /** Replaces the hidden prompt, e.g. in tests. The terminal check stays. */
  ask?: (question: IdentityQuestion) => Promise<string>;
}

/**
 * Asks a person at a terminal. There is no other source: without a terminal it fails, and it never
 * looks at command line arguments or environment variables.
 */
export class InteractiveIdentityProvider {
  readonly #input: TerminalInput;
  readonly #output: TerminalOutput;
  readonly #ask: InteractiveIdentityOptions['ask'];

  constructor(options: InteractiveIdentityOptions = {}) {
    this.#input = options.input ?? process.stdin;
    this.#output = options.output ?? process.stderr;
    this.#ask = options.ask;
  }

  /**
   * `fields` are the names the connector expects. Each value is asked for twice: nobody can see a
   * typing error, and a wrong identifier can delete another person's data.
   */
  async provide(fields: readonly string[]): Promise<ProtectedIdentity> {
    checkFieldNames(fields);
    if (this.#input.isTTY !== true) {
      throw new IdentityError(
        'not_a_terminal',
        'Identifiers can only be typed at a terminal; standard input is not one',
      );
    }
    const custom = this.#ask;
    if (custom) {
      return await askAll(fields, async (question) => {
        try {
          return await custom(question);
        } catch {
          // Its message could quote the answer.
          throw new IdentityError('cancelled', 'Entering the identifiers was interrupted');
        }
      });
    }
    const prompt = new HiddenPrompt(this.#input);
    try {
      return await askAll(fields, async ({ field, repeat }) => {
        this.#output.write(
          repeat
            ? `Powtórz wartość pola „${field}”: `
            : `Podaj wartość pola „${field}” (wpisywane znaki nie będą widoczne): `,
        );
        try {
          return await prompt.line();
        } finally {
          this.#output.write('\n');
        }
      });
    } finally {
      prompt.close();
    }
  }
}

async function askAll(
  fields: readonly string[],
  ask: (question: IdentityQuestion) => Promise<string>,
): Promise<ProtectedIdentity> {
  const values: [string, string][] = [];
  for (const field of fields) {
    const first: unknown = await ask({ field, repeat: false });
    // `trim` does not catch control characters inside the value, e.g. from an arrow key.
    // eslint-disable-next-line no-control-regex
    if (typeof first !== 'string' || /[\u0000-\u001f\u007f]/.test(first.trim())) {
      throw new IdentityError('invalid_input', `Unsupported characters in field "${field}"`);
    }
    if (first.trim() === '') {
      throw new IdentityError('invalid_input', `No value given for field "${field}"`);
    }
    const second: unknown = await ask({ field, repeat: true });
    if (typeof second !== 'string' || second.trim() !== first.trim()) {
      throw new IdentityError('invalid_input', `The two values of field "${field}" differ`);
    }
    values.push([field, first.trim()]);
  }
  return new ProtectedIdentity(Object.fromEntries(values));
}

/**
 * Reads lines in raw mode, so the terminal does not echo them. Raw mode stays on between questions:
 * otherwise anything typed early would be shown.
 */
class HiddenPrompt {
  readonly #input: TerminalInput;
  readonly #wasRaw: boolean;
  readonly #decoder = new StringDecoder('utf8');
  readonly #lines: string[] = [];
  #current: string[] = [];
  #stopped = false;
  #afterReturn = false;
  #wake: (() => void) | undefined;

  constructor(input: TerminalInput) {
    if (!input.setRawMode) {
      throw new IdentityError('not_a_terminal', 'This terminal cannot hide what is typed');
    }
    this.#input = input;
    this.#wasRaw = input.isRaw === true;
    try {
      input.setRawMode(true);
    } catch {
      throw new IdentityError('not_a_terminal', 'This terminal cannot hide what is typed');
    }
    input.on('data', this.#onData);
    for (const event of ['end', 'close', 'error']) input.on(event, this.#onStop);
    input.resume();
  }

  async line(): Promise<string> {
    while (this.#lines.length === 0 && !this.#stopped) {
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
    const line = this.#lines.shift();
    if (line === undefined || this.#stopped) {
      throw new IdentityError('cancelled', 'Entering the identifiers was interrupted');
    }
    return line;
  }

  close(): void {
    this.#input.off('data', this.#onData);
    for (const event of ['end', 'close', 'error']) this.#input.off(event, this.#onStop);
    this.#input.pause();
    try {
      this.#input.setRawMode?.(this.#wasRaw);
    } catch {
      // The terminal is gone; there is nothing to restore.
    }
  }

  readonly #onStop = (): void => {
    this.#stopped = true;
    this.#wake?.();
  };

  readonly #onData = (chunk: unknown): void => {
    const text = typeof chunk === 'string' ? chunk : this.#decoder.write(chunk as Buffer);
    for (const char of text) {
      // A pasted line may end with both characters.
      const sameLineEnd = char === '\n' && this.#afterReturn;
      this.#afterReturn = char === '\r';
      if (sameLineEnd) continue;
      // Raw mode also turns off Ctrl+C and Ctrl+D.
      if (char === '\u0003' || char === '\u0004') {
        this.#onStop();
        return;
      }
      if (char === '\r' || char === '\n') {
        this.#lines.push(this.#current.join(''));
        this.#current = [];
      } else if (char === '\u007f' || char === '\b') {
        this.#current.pop();
      } else {
        // Other control characters are kept, so the value is refused instead of silently changed.
        this.#current.push(char);
      }
    }
    if (this.#lines.length > 0) this.#wake?.();
  };
}
