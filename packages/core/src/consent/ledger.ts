import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { dateInZone } from '../dsar/calendar.js';
import { StonekeepError } from '../errors.js';
import { loadSqlite } from '../optional.js';
import { canonicalJson, hmacHex } from './canonical.js';
import {
  GENESIS_HASH,
  bodyHashOf,
  chainHashOf,
  contentHashOf,
  verifyChain,
  type ConsentAction,
  type EntryContent,
  type LedgerEntry,
} from './chain.js';
import { canonicalSubjectKey, sameKeySpellings, similarKeys } from './subject-key.js';

export const MIN_LEDGER_SECRET_LENGTH = 32;
const FORMAT_VERSION = '1';
const TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
const PURPOSE = /^[a-z][a-z0-9_.:-]{0,63}$/;

export interface RecordInput {
  /** Raw subject id. It is HMAC'd immediately and never stored. */
  subject: string;
  purpose: string;
  action: 'granted' | 'withdrawn';
  policyVersion?: string;
  /** Where consent was captured, e.g. `banner`, `settings`, `api`. */
  source?: string;
  /**
   * Id the source gave to this event. The same id for the same purpose is recorded once, so a
   * queue may deliver it again. Only a keyed mark of it is stored, and it stays after an erasure.
   */
  eventId?: string;
  /**
   * When the person decided: a `Date`, an ISO 8601 time, or only a day such as `2026-12-16` from a
   * paper form. The state follows this time and not the order of arrival. Without it the moment of
   * recording counts, and an event delivered again looks like a new decision.
   *
   * A day has no hour, so a withdrawal counts until its end and a grant from its beginning (Polish
   * time): on the same day the withdrawal wins.
   */
  occurredAt?: Date | string;
  /** Counter of the source. Decides between events of the same moment. */
  sequence?: number;
}

export interface PurposeState {
  granted: boolean;
  /** An ISO 8601 time, or only the day when the source gave no hour. */
  since: string;
  policyVersion?: string;
}

export interface SubjectStatus {
  subject: string;
  erased: boolean;
  erasedAt?: string;
  purposes: Record<string, PurposeState>;
}

export interface LedgerVerification {
  valid: boolean;
  entries: number;
  headSeq: number;
  errors: string[];
}

export interface EvidenceEntry {
  seq: number;
  prevHash: string;
  /** H({ seq, subject, contentHash }) — lets hidden entries be chained without revealing them. */
  bodyHash: string;
  hash: string;
  /** Present for the subject's own, non-redacted entries only. */
  content?: EntryContent;
  /** Another subject's entry or a redacted one: hashes only. */
  redacted?: true;
}

/** A self-contained, verifiable chain segment proving a subject's consent history. */
export interface EvidenceSegment {
  format: 'stonekeep-consent-evidence';
  formatVersion: 1;
  generatedAt: string;
  subject: string;
  /** The link before the first entry of the segment. */
  anchor: { seq: number; hash: string };
  entries: EvidenceEntry[];
  /** Ledger head at export time; the segment runs up to it, so nothing later is hidden. */
  head: { seq: number; hash: string; mac: string };
  /** The same person under other spellings of the key, stored by an older version. */
  alsoStoredAs?: string[];
  status: SubjectStatus;
}

interface Row {
  seq: number;
  subject: string;
  purpose: string | null;
  action: string | null;
  recorded_at: string | null;
  policy_version: string | null;
  source: string | null;
  /** The next three are missing in a ledger that no newer version has opened for writing. */
  occurred_at?: string | null;
  sequence?: number | null;
  event_ref?: string | null;
  redacted: number;
  content_hash: string;
  prev_hash: string;
  hash: string;
}

/** Columns added after 0.9.0. Entries without them hash exactly as before. */
const EVENT_COLUMNS = { occurred_at: 'TEXT', sequence: 'INTEGER', event_ref: 'TEXT' } as const;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS consent_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS consent_entries (
  seq            INTEGER PRIMARY KEY CHECK (seq >= 1),
  subject        TEXT NOT NULL,
  purpose        TEXT,
  action         TEXT CHECK (action IN ('granted', 'withdrawn', 'erased')),
  recorded_at    TEXT,
  policy_version TEXT,
  source         TEXT,
  redacted       INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0, 1)),
  content_hash   TEXT NOT NULL,
  prev_hash      TEXT NOT NULL,
  hash           TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS consent_entries_subject ON consent_entries (subject);
CREATE TABLE IF NOT EXISTS consent_head (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  seq  INTEGER NOT NULL,
  hash TEXT NOT NULL,
  mac  TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS consent_entries_append_only_delete
BEFORE DELETE ON consent_entries
BEGIN SELECT RAISE(ABORT, 'consent ledger is append-only'); END;
`;

/** Whether the rules of `EVENT_SCHEMA` are in force. */
const EVENT_RULES = `
SELECT COUNT(*) AS n FROM sqlite_master
WHERE (type = 'index' AND name = 'consent_entries_event')
   OR (type = 'trigger' AND name = 'consent_entries_append_only_update' AND sql LIKE '%occurred_at%')
`;

/** Replaces the trigger of 0.9.0, which did not know the event columns. */
const EVENT_SCHEMA = `
CREATE INDEX IF NOT EXISTS consent_entries_event ON consent_entries (event_ref) WHERE event_ref IS NOT NULL;
DROP TRIGGER IF EXISTS consent_entries_append_only_update;
CREATE TRIGGER consent_entries_append_only_update
BEFORE UPDATE ON consent_entries
WHEN NOT (
  OLD.redacted = 0 AND NEW.redacted = 1
  AND NEW.seq = OLD.seq AND NEW.subject = OLD.subject
  AND NEW.content_hash = OLD.content_hash AND NEW.prev_hash = OLD.prev_hash AND NEW.hash = OLD.hash
  AND NEW.purpose IS NULL AND NEW.action IS NULL AND NEW.recorded_at IS NULL
  AND NEW.policy_version IS NULL AND NEW.source IS NULL
  AND NEW.occurred_at IS NULL AND NEW.sequence IS NULL AND NEW.event_ref IS OLD.event_ref
)
BEGIN SELECT RAISE(ABORT, 'consent ledger is append-only (only erasure redaction is allowed)'); END;
`;

function rowToEntry(r: Row): LedgerEntry {
  const content: EntryContent | null =
    r.redacted === 1 || r.purpose === null || r.action === null || r.recorded_at === null
      ? null
      : {
          v: 1,
          seq: r.seq,
          subject: r.subject,
          purpose: r.purpose,
          action: r.action as ConsentAction,
          recordedAt: r.recorded_at,
          ...(r.policy_version !== null ? { policyVersion: r.policy_version } : {}),
          ...(r.source !== null ? { source: r.source } : {}),
          ...(r.occurred_at != null ? { occurredAt: r.occurred_at } : {}),
          ...(r.sequence != null ? { sequence: r.sequence } : {}),
          ...(r.event_ref != null ? { eventRef: r.event_ref } : {}),
        };
  return {
    seq: r.seq,
    subject: r.subject,
    prevHash: r.prev_hash,
    contentHash: r.content_hash,
    hash: r.hash,
    content,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day, when a decision has no hour. Entries written before the ledger knew days hold them as
 * midnight UTC, which nobody's clock hits by chance, so they are read the same way.
 */
function dayOnly(occurredAt: string): string | undefined {
  if (DAY.test(occurredAt)) return occurredAt;
  return occurredAt.endsWith('T00:00:00.000Z') ? occurredAt.slice(0, 10) : undefined;
}

/** Where a decision stands in time: the Polish day, then the moment within it. */
function position(e: EntryContent): [day: string, moment: number] {
  const time = e.occurredAt ?? e.recordedAt;
  const day = e.occurredAt === undefined ? undefined : dayOnly(e.occurredAt);
  if (day !== undefined) return [day, e.action === 'granted' ? -Infinity : Infinity];
  return [dateInZone(time), Date.parse(time)];
}

/** Whether a decision of this time may have been made by then. A day counts as its beginning. */
const notAfter = (occurredAt: string, time: string): boolean => {
  const day = dayOnly(occurredAt);
  return day !== undefined ? day <= dateInZone(time) : Date.parse(occurredAt) <= Date.parse(time);
};

/**
 * Whether `next`, which was recorded later, was also decided later. Two entries without a time of
 * their own keep the order of recording.
 */
function supersedes(next: EntryContent, held: EntryContent): boolean {
  if (next.occurredAt === undefined && held.occurredAt === undefined) return true;
  // Nobody knows when this consent was given, only when it was written down: an import, or a clock
  // that differs from that of the source. The person has withdrawn, so no consent is assumed.
  if (next.action === 'withdrawn' && held.action === 'granted' && held.occurredAt === undefined)
    return true;
  const [day, moment] = position(next);
  const [heldDay, heldMoment] = position(held);
  if (day !== heldDay) return day > heldDay;
  if (moment !== heldMoment) return moment > heldMoment;
  if (next.sequence !== undefined && held.sequence !== undefined && next.sequence !== held.sequence)
    return next.sequence > held.sequence;
  return next.action === 'withdrawn'; // nobody can tell, so no consent is assumed
}

function foldStatus(
  subject: string,
  entries: readonly { content: EntryContent | null }[],
  aliases: readonly string[] = [],
): SubjectStatus {
  const status: SubjectStatus = { subject, erased: false, purposes: {} };
  const held = new Map<string, EntryContent>();
  for (const e of entries) {
    const c = e.content;
    if (!c || (c.subject !== subject && !aliases.includes(c.subject))) continue;
    if (c.action === 'erased') {
      status.erased = true;
      status.erasedAt = c.recordedAt;
      status.purposes = {};
      held.clear();
      continue;
    }
    // Decided before the erasure and only delivered after it.
    if (
      c.occurredAt !== undefined &&
      status.erasedAt !== undefined &&
      notAfter(c.occurredAt, status.erasedAt)
    )
      continue;
    status.erased = false;
    const before = held.get(c.purpose);
    if (before && !supersedes(c, before)) continue;
    held.set(c.purpose, c);
    status.purposes[c.purpose] = {
      granted: c.action === 'granted',
      since: c.occurredAt ?? c.recordedAt,
      ...(c.policyVersion !== undefined ? { policyVersion: c.policyVersion } : {}),
    };
  }
  if (!status.erased) delete status.erasedAt;
  return status;
}

/** Whether the calendar has this day: `Date` rolls 30 February over to 2 March. */
const isDay = (day: string): boolean => {
  const t = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(day);
};

/** The time of a decision as it is stored. `new Date('01.12.2026')` would read January. */
function decidedAt(said: Date | string | undefined, now: Date): string | undefined {
  if (said === undefined) return undefined;
  const time = new Date(said);
  const day =
    typeof said === 'string'
      ? /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}.*)?$/.exec(said)?.[1]
      : undefined;
  const real = typeof said !== 'string' || (day !== undefined && isDay(day));
  if (!real || Number.isNaN(time.getTime()))
    throw new StonekeepError(
      'CONFIG',
      'occurredAt must be a Date, an ISO 8601 time or a day such as 2026-12-16',
    );
  // A clock that runs ahead must not win over decisions that are still to come.
  if (typeof said === 'string' && DAY.test(said))
    return said <= dateInZone(now.toISOString()) ? said : now.toISOString();
  return new Date(Math.min(time.getTime(), now.getTime())).toISOString();
}

const sqlite = (): typeof Database => loadSqlite() as typeof Database;

/**
 * Open a SQLite file for reading without leaving `-wal` and `-shm` files next to it: work on a copy
 * in memory. When another process has unsaved changes in a `-wal` file, the copy would miss them,
 * so the file itself is opened read-only; its side files exist already in that case.
 */
function openWithoutTrace(path: string): Database.Database {
  const unsaved = (): boolean =>
    (statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0) > 0;
  const state = (): string => {
    const { size, mtimeNs, ino } = statSync(path, { bigint: true });
    return `${size} ${mtimeNs} ${ino}`;
  };
  let bytes: Buffer | undefined;
  // Somebody may write while the file is read: an entry into the `-wal` file, or pages that move from
  // there into the file. Then the bytes are no state of the ledger. Read again, at last by SQLite.
  for (let attempt = 0; attempt < 3 && bytes === undefined && !unsaved(); attempt++) {
    const before = state();
    const read = readFileSync(path);
    if (!unsaved() && state() === before) bytes = read;
  }
  if (bytes === undefined) return new (sqlite())(path, { readonly: true, fileMustExist: true });
  // Bytes 18 and 19 of the header select the journal mode. WAL needs side files, which a database
  // in memory cannot have; 1 is the ordinary rollback journal.
  if (bytes.length > 19) bytes.fill(1, 18, 20);
  return new (sqlite())(bytes, { readonly: true });
}

export interface LedgerOptions {
  /** HMAC secret (>= 32 chars). Keyed subject ids and the head signature derive from it. */
  secret: string;
  now?: () => Date;
  /** SQLite synchronous mode. Default FULL (durable on power loss); NORMAL is faster (tests). */
  synchronous?: 'FULL' | 'NORMAL';
  /**
   * Called once when a file of 0.9.0 gets the columns of this version, which happens with the first
   * entry that is written and never before. `copy` is the file as it was, beside the ledger.
   * Without this function Node prints a warning.
   */
  onUpgrade?: (copy: string) => void;
}

interface LedgerCopy {
  path: string;
  /** Made now, and not found there with the same bytes. */
  isNew: boolean;
}

/** The state before the upgrade: the copy that an interrupted run left, or a new name. */
function keepCopy(path: string, bytes: Buffer): LedgerCopy {
  const { mode } = statSync(path);
  for (let n = 1; ; n++) {
    const copy = `${path}.kopia-0.9.0${n === 1 ? '' : `-${n}`}`;
    try {
      writeFileSync(copy, bytes, { flag: 'wx', mode, flush: true });
      return { path: copy, isNew: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const there = statSync(copy);
        if (there.isFile() && there.size === bytes.length && readFileSync(copy).equals(bytes))
          return { path: copy, isNew: false };
        continue;
      }
      throw new StonekeepError(
        'IO',
        'The consent ledger was made by 0.9.0 and has to be upgraded before the first new entry, ' +
          'but no copy of it could be written beside it. Nothing was changed',
      );
    }
  }
}

/**
 * Append-only, tamper-evident consent ledger in SQLite.
 *
 * Each entry links to the previous one with a SHA-256 hash over canonical
 * JSON. The head (last seq + hash) is HMAC-signed with the ledger secret, so
 * an attacker who edits the file and recomputes the whole chain, or deletes
 * the newest entries, is still detected. Subjects are stored as HMACs only.
 */
export class ConsentLedger {
  private readonly db: Database.Database;
  private readonly subjectKey: string;
  private readonly headKey: string;
  private readonly finishKey: string;
  private readonly eventKey: string;
  private readonly now: () => Date;
  private readonly onUpgrade: (copy: string) => void;
  /** Made by 0.9.0 and not upgraded: the columns for events are missing. */
  private old = false;
  private upgraded: LedgerCopy | undefined;

  private constructor(db: Database.Database, options: LedgerOptions) {
    if (options.secret.length < MIN_LEDGER_SECRET_LENGTH) {
      throw new StonekeepError(
        'SAFETY',
        `The consent ledger secret must be at least ${MIN_LEDGER_SECRET_LENGTH} characters`,
      );
    }
    this.db = db;
    this.subjectKey = hmacHex(options.secret, 'stonekeep/consent/subject/v1');
    this.headKey = hmacHex(options.secret, 'stonekeep/consent/head/v1');
    this.finishKey = hmacHex(options.secret, 'stonekeep/consent/finish/v1');
    this.eventKey = hmacHex(options.secret, 'stonekeep/consent/event/v1');
    this.now = options.now ?? (() => new Date());
    this.onUpgrade =
      options.onUpgrade ??
      ((copy) => {
        process.emitWarning(
          `The consent ledger of 0.9.0 was upgraded with its first new entry. The file as it was: ${copy}`,
        );
      });
    this.init(hmacHex(options.secret, 'stonekeep/consent/key-check/v1').slice(0, 16));
  }

  /** Open (and create if needed) a ledger file. Use `:memory:` for tests. */
  static open(path: string, options: LedgerOptions): ConsentLedger {
    const db = new (sqlite())(path);
    try {
      db.pragma('journal_mode = WAL');
      db.pragma(`synchronous = ${options.synchronous === 'NORMAL' ? 'NORMAL' : 'FULL'}`);
      return new ConsentLedger(db, options);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /**
   * Open an existing ledger to count, verify or export. Never creates the file and never writes to
   * it, also when 0.9.0 made it; any attempt to record fails. The file must already be a ledger.
   */
  static openReadOnly(path: string, options: LedgerOptions): ConsentLedger {
    loadSqlite(); // a missing package is said first: without it no ledger can be opened at all
    if (!existsSync(path))
      throw new StonekeepError('CONFIG', 'There is no consent ledger at the configured path');
    const db = openWithoutTrace(path);
    try {
      return new ConsentLedger(db, options);
    } catch (error) {
      db.close();
      if (error instanceof StonekeepError) throw error;
      throw new StonekeepError('CONFIG', 'The consent ledger file is empty or not a ledger');
    }
  }

  /**
   * Wrap an already-open better-sqlite3 database (e.g. `new Database(':memory:')`).
   * The caller owns the handle's lifecycle; `close()` closes it.
   */
  static fromDatabase(db: Database.Database, options: LedgerOptions): ConsentLedger {
    return new ConsentLedger(db, options);
  }

  private init(keyCheck: string): void {
    if (this.db.readonly) {
      this.old = !this.columns().has('event_ref');
      const row = this.db
        .prepare<[], { value: string }>("SELECT value FROM consent_meta WHERE key = 'key_check'")
        .get();
      if (row?.value !== keyCheck) {
        throw new StonekeepError('SAFETY', 'The consent ledger secret does not match this ledger');
      }
      return;
    }
    const before = this.columns();
    this.old = before.size > 0 && !before.has('event_ref');
    if (!this.old) this.createCurrent(before.size === 0);
    const meta = this.db.prepare<[string], { value: string }>(
      'SELECT value FROM consent_meta WHERE key = ?',
    );
    const existing = meta.get('key_check')?.value;
    if (existing === undefined) {
      this.db.transaction(() => {
        this.db
          .prepare('INSERT INTO consent_meta (key, value) VALUES (?, ?), (?, ?)')
          .run('format', FORMAT_VERSION, 'key_check', keyCheck);
        this.db
          .prepare('INSERT OR IGNORE INTO consent_head (id, seq, hash, mac) VALUES (1, 0, ?, ?)')
          .run(GENESIS_HASH, this.headMac(0, GENESIS_HASH));
      })();
    } else if (existing !== keyCheck) {
      throw new StonekeepError('SAFETY', 'The consent ledger secret does not match this ledger');
    }
  }

  /** A new file, or one of this version in which a rule is missing. Writes nothing otherwise. */
  private createCurrent(isNew: boolean): void {
    this.db.exec(SCHEMA);
    if (!isNew && this.db.prepare<[], { n: number }>(EVENT_RULES).get()?.n === 2) return;
    this.db
      .transaction(() => {
        this.addEvents();
      })
      .immediate();
  }

  private addEvents(): void {
    const known = this.columns();
    for (const [name, type] of Object.entries(EVENT_COLUMNS))
      if (!known.has(name)) this.db.exec(`ALTER TABLE consent_entries ADD COLUMN ${name} ${type}`);
    this.db.exec(EVENT_SCHEMA);
  }

  /**
   * Inside the transaction that writes the first entry, so that the copy is the state before it and
   * a failure leaves the file as it was. The entries and their hashes do not change.
   */
  private upgrade(): void {
    // Another process may have done it since this one opened the file.
    if (!this.columns().has('event_ref')) {
      if (!this.db.memory) this.upgraded = keepCopy(this.db.name, this.db.serialize());
      this.addEvents();
    }
  }

  /** Runs a write. What it says about an upgrade is said only when the write is in the file. */
  private write<T>(work: () => T): T {
    let result: T;
    try {
      result = this.db.transaction(work).immediate();
    } catch (error) {
      // Nothing was upgraded, so a copy made for it would only lead somebody astray.
      if (this.upgraded?.isNew === true) rmSync(this.upgraded.path, { force: true });
      this.upgraded = undefined;
      throw error;
    }
    if (this.old && this.columns().has('event_ref')) this.old = false;
    const copy = this.upgraded?.path;
    this.upgraded = undefined;
    if (copy !== undefined) this.onUpgrade(copy);
    return result;
  }

  private columns(): ReadonlySet<string> {
    const rows = this.db.prepare<[], { name: string }>('PRAGMA table_info(consent_entries)').all();
    return new Set(rows.map((r) => r.name));
  }

  private headMac(seq: number, hash: string): string {
    return hmacHex(this.headKey, canonicalJson({ ledger: 'stonekeep-consent', seq, hash }));
  }

  /** Keyed pseudonym of a subject id (HMAC-SHA256, hex). All spellings of one UUID give one. */
  subjectRef(subjectId: string): string {
    if (subjectId.length === 0 || subjectId.length > 512)
      throw new StonekeepError('CONFIG', 'subject id must be 1-512 characters');
    return hmacHex(this.subjectKey, canonicalSubjectKey(subjectId));
  }

  /** `subjectRef` first, then the pseudonyms older versions gave to other spellings of the key. */
  private refs(subjectId: string): [string, ...string[]] {
    const subject = this.subjectRef(subjectId);
    const others = sameKeySpellings(subjectId).map((key) => hmacHex(this.subjectKey, key));
    return [subject, ...new Set(others.filter((ref) => ref !== subject))];
  }

  private rowsOf(refs: readonly string[], more = ''): Row[] {
    return this.db
      .prepare<string[], Row>(
        `SELECT * FROM consent_entries WHERE subject IN (${refs.map(() => '?').join(', ')}) ${more} ORDER BY seq`,
      )
      .all(...refs);
  }

  /**
   * Proof that a run with this context erased this subject although the ledger could not record it.
   * It names nobody and fits no other subject or context.
   */
  finishCode(subjectId: string, context: string): string {
    const subject = this.subjectRef(subjectId);
    return hmacHex(this.finishKey, canonicalJson({ subject, context })).slice(0, 32);
  }

  private head(): { seq: number; hash: string; mac: string } {
    const h = this.db
      .prepare<[], { seq: number; hash: string; mac: string }>(
        'SELECT seq, hash, mac FROM consent_head WHERE id = 1',
      )
      .get();
    if (!h) throw new StonekeepError('SAFETY', 'consent ledger head is missing');
    return h;
  }

  private append(content: Omit<EntryContent, 'seq' | 'v'>): LedgerEntry {
    return this.db
      .transaction((): LedgerEntry => {
        const head = this.head();
        if (head.mac !== this.headMac(head.seq, head.hash)) {
          throw new StonekeepError(
            'SAFETY',
            'consent ledger head signature is invalid; refusing to append (run verify)',
          );
        }
        if (this.old) this.upgrade();
        const seq = head.seq + 1;
        const full: EntryContent = { v: 1, seq, ...content };
        const contentHash = contentHashOf(full);
        const hash = chainHashOf(seq, head.hash, bodyHashOf(seq, full.subject, contentHash));
        this.db
          .prepare(
            `INSERT INTO consent_entries (seq, subject, purpose, action, recorded_at, policy_version, source, occurred_at, sequence, event_ref, content_hash, prev_hash, hash)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            seq,
            full.subject,
            full.purpose,
            full.action,
            full.recordedAt,
            full.policyVersion ?? null,
            full.source ?? null,
            full.occurredAt ?? null,
            full.sequence ?? null,
            full.eventRef ?? null,
            contentHash,
            head.hash,
            hash,
          );
        this.db
          .prepare('UPDATE consent_head SET seq = ?, hash = ?, mac = ? WHERE id = 1')
          .run(seq, hash, this.headMac(seq, hash));
        return {
          seq,
          subject: full.subject,
          prevHash: head.hash,
          contentHash,
          hash,
          content: full,
        };
      })
      .immediate();
  }

  /**
   * Record a consent decision. An event that is already in the ledger returns its entry. An event
   * from before the erasure of the person is not stored and returns the entry of the erasure.
   */
  record(input: RecordInput): LedgerEntry {
    if (!PURPOSE.test(input.purpose))
      throw new StonekeepError(
        'CONFIG',
        'purpose must be a short lowercase identifier, e.g. "analytics"',
      );
    // Runtime check for JS callers and untyped API input.
    const action: string = input.action;
    if (action !== 'granted' && action !== 'withdrawn')
      throw new StonekeepError('CONFIG', 'action must be "granted" or "withdrawn"');
    for (const [k, v] of [
      ['policyVersion', input.policyVersion],
      ['source', input.source],
    ] as const) {
      if (v !== undefined && !TOKEN.test(v))
        throw new StonekeepError('CONFIG', `${k} must match ${TOKEN.source}`);
    }
    if (input.eventId !== undefined && !/^.{1,200}$/su.test(input.eventId))
      throw new StonekeepError('CONFIG', 'The event id must have 1-200 characters');
    if (input.sequence !== undefined && !Number.isSafeInteger(input.sequence))
      throw new StonekeepError('CONFIG', 'sequence must be an integer');
    const now = this.now();
    const occurredAt = decidedAt(input.occurredAt, now);
    const refs = this.refs(input.subject);
    const [subject] = refs;
    const eventRefs =
      input.eventId === undefined
        ? []
        : refs.map((ref) =>
            hmacHex(this.eventKey, canonicalJson([ref, input.purpose, input.eventId ?? ''])),
          );
    const [eventRef] = eventRefs;
    return this.write((): LedgerEntry => {
      // A ledger of 0.9.0 knows no events yet.
      if (eventRefs.length > 0 && (!this.old || this.columns().has('event_ref'))) {
        const known = this.db
          .prepare<string[], Row>(
            `SELECT * FROM consent_entries WHERE event_ref IN (${eventRefs.map(() => '?').join(', ')}) LIMIT 1`,
          )
          .get(...eventRefs);
        if (known) {
          if (known.action !== null && known.action !== input.action)
            throw new StonekeepError(
              'SAFETY',
              'This event id is already in the ledger with the opposite decision',
            );
          return rowToEntry(known);
        }
      }
      if (occurredAt !== undefined) {
        const erasure = this.rowsOf(refs, `AND action = 'erased'`).at(-1);
        if (erasure?.recorded_at != null && notAfter(occurredAt, erasure.recorded_at))
          return rowToEntry(erasure);
      }
      return this.append({
        subject,
        purpose: input.purpose,
        action: input.action,
        recordedAt: now.toISOString(),
        ...(input.policyVersion !== undefined ? { policyVersion: input.policyVersion } : {}),
        ...(input.source !== undefined ? { source: input.source } : {}),
        ...(occurredAt !== undefined ? { occurredAt } : {}),
        ...(input.sequence !== undefined ? { sequence: input.sequence } : {}),
        ...(eventRef !== undefined ? { eventRef } : {}),
      });
    });
  }

  /**
   * Erasure hook (Stage 2 deletes): append an `erased` event and redact the
   * content of the subject's earlier entries. Only the subject HMAC, the
   * hashes (so the chain still verifies) and the erasure event remain.
   * Idempotent: a second call with nothing new to redact records nothing.
   */
  recordErasure(
    subjectId: string,
    options: { source?: string } = {},
  ): { entry: LedgerEntry; redacted: number; alreadyErased: boolean } {
    const refs = this.refs(subjectId);
    const [subject] = refs;
    return this.write(() => {
      const live = this.rowsOf(refs, 'AND redacted = 0');
      const last = live.at(-1);
      if (last?.action === 'erased' && live.every((r) => r.action === 'erased')) {
        return { entry: rowToEntry(last), redacted: 0, alreadyErased: true };
      }
      const recordedAt = this.now().toISOString();
      const erase = (ref: string): LedgerEntry =>
        this.append({
          subject: ref,
          purpose: '*',
          action: 'erased',
          recordedAt,
          source: options.source ?? 'stonekeep-delete',
        });
      const entry = erase(subject);
      // An entry may only be redacted when an erasure of its own pseudonym follows it.
      for (const ref of refs.slice(1)) if (live.some((r) => r.subject === ref)) erase(ref);
      const redacted = this.db
        .prepare(
          `UPDATE consent_entries
                SET redacted = 1, purpose = NULL, action = NULL, recorded_at = NULL, policy_version = NULL, source = NULL,
                    occurred_at = NULL, sequence = NULL
              WHERE subject IN (${refs.map(() => '?').join(', ')}) AND redacted = 0 AND seq < ?`,
        )
        .run(...refs, entry.seq).changes;
      return { entry, redacted, alreadyErased: false };
    });
  }

  /**
   * Whether the person gave or withdrew a consent after this moment. A decision of the same day
   * without an hour counts as one, unless it was already recorded then.
   */
  hasEntriesAfter(subjectId: string, time: Date): boolean {
    const moment = time.getTime();
    return this.rowsOf(this.refs(subjectId), `AND redacted = 0 AND action <> 'erased'`).some(
      ({ recorded_at: recorded, occurred_at: decided }) => {
        if (recorded === null || Date.parse(recorded) <= moment) return false;
        if (decided == null) return true;
        const day = dayOnly(decided);
        return day !== undefined
          ? day >= dateInZone(time.toISOString())
          : Date.parse(decided) > moment;
      },
    );
  }

  /** Number of non-redacted entries for a subject (what an erasure would redact). */
  liveEntryCount(subjectId: string): number {
    return this.rowsOf(this.refs(subjectId), `AND redacted = 0 AND action <> 'erased'`).length;
  }

  /**
   * Live entries under a key that differs only in letter case, spaces or leading zeros. They may
   * belong to somebody else, so no erasure touches them.
   */
  similarEntryCount(subjectId: string): number {
    const own = this.refs(subjectId);
    const refs = similarKeys(subjectId)
      .map((key) => this.subjectRef(key))
      .filter((ref) => !own.includes(ref));
    if (refs.length === 0) return 0;
    return this.rowsOf([...new Set(refs)], `AND redacted = 0 AND action <> 'erased'`).length;
  }

  entries(): LedgerEntry[] {
    return this.db
      .prepare<[], Row>('SELECT * FROM consent_entries ORDER BY seq')
      .all()
      .map(rowToEntry);
  }

  /** Current consent state of a subject. */
  status(subjectId: string): SubjectStatus {
    const [subject, ...aliases] = this.refs(subjectId);
    return foldStatus(subject, this.rowsOf([subject, ...aliases]).map(rowToEntry), aliases);
  }

  /** Full verification: chain integrity from genesis plus the signed head. */
  verify(): LedgerVerification {
    const entries = this.entries();
    const check = verifyChain(entries, undefined, { checkRedactions: true });
    const errors = [...check.errors];
    // Redacted rows must stay empty (content written back into one would not be
    // covered by any hash), and live rows must have complete content.
    const events = this.columns().has('occurred_at')
      ? ' OR occurred_at IS NOT NULL OR sequence IS NOT NULL'
      : '';
    const inconsistent = this.db
      .prepare<[], { seq: number }>(
        `SELECT seq FROM consent_entries
          WHERE (redacted = 1 AND (purpose IS NOT NULL OR action IS NOT NULL OR recorded_at IS NOT NULL
                                   OR policy_version IS NOT NULL OR source IS NOT NULL${events}))
             OR (redacted = 0 AND (purpose IS NULL OR action IS NULL OR recorded_at IS NULL))
          ORDER BY seq`,
      )
      .all();
    for (const r of inconsistent)
      errors.push(`seq ${r.seq}: redaction state does not match its columns`);
    let head: { seq: number; hash: string; mac: string } | undefined;
    try {
      head = this.head();
    } catch {
      errors.push('head: missing');
    }
    if (head) {
      if (head.mac !== this.headMac(head.seq, head.hash)) errors.push('head: signature is invalid');
      const last = entries.at(-1);
      if ((last?.seq ?? 0) !== head.seq || (last?.hash ?? GENESIS_HASH) !== head.hash) {
        errors.push(
          `head: ledger ends at seq ${last?.seq ?? 0} but the signed head is seq ${head.seq} (entries removed or added)`,
        );
      }
    }
    return {
      valid: errors.length === 0,
      entries: entries.length,
      headSeq: head?.seq ?? -1,
      errors,
    };
  }

  /**
   * Export a verifiable chain segment for one subject: from the subject's
   * first entry to the current head. Other subjects' entries appear as
   * hashes only. Refuses to export from a ledger that fails verification.
   */
  exportEvidence(subjectId: string): EvidenceSegment {
    const verification = this.verify();
    if (!verification.valid) {
      throw new StonekeepError(
        'SAFETY',
        `Consent ledger failed verification; not exporting evidence:\n  - ${verification.errors.join('\n  - ')}`,
      );
    }
    const refs = this.refs(subjectId);
    const [subject] = refs;
    const head = this.head();
    const own = this.rowsOf(refs);
    const first = own[0]?.seq ?? null;
    const aliases = refs.filter((ref) => ref !== subject && own.some((r) => r.subject === ref));
    const rows =
      first === null
        ? []
        : this.db
            .prepare<[number], Row>('SELECT * FROM consent_entries WHERE seq >= ? ORDER BY seq')
            .all(first);
    const entries = rows.map(rowToEntry);
    const anchor = entries[0]
      ? { seq: entries[0].seq - 1, hash: entries[0].prevHash }
      : { seq: head.seq, hash: head.hash };
    return {
      format: 'stonekeep-consent-evidence',
      formatVersion: 1,
      generatedAt: this.now().toISOString(),
      subject,
      anchor,
      entries: entries.map((e): EvidenceEntry => {
        const base = {
          seq: e.seq,
          prevHash: e.prevHash,
          bodyHash: bodyHashOf(e.seq, e.subject, e.contentHash),
          hash: e.hash,
        };
        return e.content && (e.subject === subject || aliases.includes(e.subject))
          ? { ...base, content: e.content }
          : { ...base, redacted: true };
      }),
      head,
      ...(aliases.length > 0 ? { alsoStoredAs: aliases } : {}),
      status: foldStatus(subject, entries, aliases),
    };
  }

  close(): void {
    this.db.close();
  }
}

/**
 * Verify an evidence segment without access to the ledger: chain links,
 * contents of the disclosed entries, and that the segment ends at its head.
 * (The head MAC can only be checked by the ledger owner.)
 */
export function verifyEvidence(segment: EvidenceSegment): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  // Segments are usually parsed from untrusted JSON: check the header at runtime.
  const header: { format: unknown; formatVersion: unknown } = segment;
  if (header.format !== 'stonekeep-consent-evidence' || header.formatVersion !== 1)
    errors.push('unknown evidence format');
  const entries = segment.entries.map((e) => ({
    seq: e.seq,
    prevHash: e.prevHash,
    hash: e.hash,
    // Disclosed entries are verified from their content; hidden ones via bodyHash.
    bodyHash: e.bodyHash,
    content: e.content ?? null,
  }));
  for (const one of verifyChain(entries, segment.anchor).errors) errors.push(one);
  const aliases: unknown = segment.alsoStoredAs ?? [];
  const also = Array.isArray(aliases)
    ? aliases.filter((a): a is string => typeof a === 'string')
    : [];
  for (const e of segment.entries) {
    if (e.content && ![segment.subject, ...also].includes(e.content.subject))
      errors.push(`seq ${e.seq}: disclosed entry belongs to another subject`);
    if (!e.content && e.redacted !== true)
      errors.push(`seq ${e.seq}: entry has neither content nor the hidden marker`);
  }
  const last = segment.entries.at(-1);
  const end = last ? { seq: last.seq, hash: last.hash } : segment.anchor;
  if (end.seq !== segment.head.seq || end.hash !== segment.head.hash)
    errors.push('segment does not end at the ledger head');
  const recomputed = foldStatus(segment.subject, entries, also);
  if (canonicalJson(recomputed) !== canonicalJson(segment.status))
    errors.push('status summary does not match the entries');
  return { valid: errors.length === 0, errors };
}
