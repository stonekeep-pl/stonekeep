/** One person under several spellings of a key, and decisions that name a day but no hour. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { hmacHex } from '../src/consent/canonical.js';
import {
  GENESIS_HASH,
  bodyHashOf,
  chainHashOf,
  contentHashOf,
  type EntryContent,
} from '../src/consent/chain.js';
import { canonicalJson } from '../src/consent/canonical.js';
import { similarKeys } from '../src/consent/subject-key.js';
import {
  ConsentLedger,
  anonymousSubject,
  verifyEvidence,
  type RecordInput,
} from '../src/consent/index.js';

const SECRET = 'synthetic-ledger-secret-0123456789';
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-keys-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
const UUID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const marketing = (subject: string, action: RecordInput['action'], more = {}) => ({
  subject,
  purpose: 'marketing',
  action,
  ...more,
});

function open(time = '2026-12-16T08:00:00Z', path = ':memory:') {
  let now = time;
  const l = ConsentLedger.open(path, { secret: SECRET, now: () => new Date(now) });
  return {
    l,
    at: (t: string) => {
      now = t;
    },
    granted: (subject = '1') => l.status(subject).purposes.marketing?.granted,
  };
}

/** Entries as an older version left them: the key as it was typed, the day as midnight UTC. */
function writeOld(path: string, entries: { key: string; action: string; occurredAt?: string }[]) {
  ConsentLedger.open(path, { secret: SECRET }).close();
  const db = new Database(path);
  const subjectKey = hmacHex(SECRET, 'stonekeep/consent/subject/v1');
  const headKey = hmacHex(SECRET, 'stonekeep/consent/head/v1');
  let prev = GENESIS_HASH;
  entries.forEach((e, i) => {
    const seq = i + 1;
    const c: EntryContent = {
      v: 1,
      seq,
      subject: hmacHex(subjectKey, e.key),
      purpose: 'marketing',
      action: e.action as 'granted',
      recordedAt: `2026-12-16T1${i}:30:00.000Z`,
      ...(e.occurredAt !== undefined ? { occurredAt: e.occurredAt } : {}),
    };
    const content = contentHashOf(c);
    const hash = chainHashOf(seq, prev, bodyHashOf(seq, c.subject, content));
    db.prepare(
      `INSERT INTO consent_entries (seq, subject, purpose, action, recorded_at, occurred_at, content_hash, prev_hash, hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      seq,
      c.subject,
      c.purpose,
      c.action,
      c.recordedAt,
      c.occurredAt ?? null,
      content,
      prev,
      hash,
    );
    prev = hash;
  });
  const seq = entries.length;
  const mac = hmacHex(headKey, canonicalJson({ ledger: 'stonekeep-consent', seq, hash: prev }));
  db.prepare('UPDATE consent_head SET seq = ?, hash = ?, mac = ?').run(seq, prev, mac);
  db.close();
}

describe('one key in several spellings', () => {
  it.each([UUID.toUpperCase(), `{${UUID}}`, UUID.replaceAll('-', ''), ` ${UUID} `])(
    'a UUID typed as %s is the same person',
    (typed) => {
      const { l } = open();
      l.record(marketing(UUID, 'granted'));
      expect(l.status(typed).purposes.marketing?.granted).toBe(true);
      expect(l.liveEntryCount(typed)).toBe(1);
      expect(l.recordErasure(typed).redacted).toBe(1);
      expect(l.status(UUID)).toMatchObject({ erased: true, purposes: {} });
      expect(l.verify().valid).toBe(true);
    },
  );

  it('a spelling nobody would try later is stored as the usual one', () => {
    const { l } = open();
    l.record(marketing(UUID.replace('a0eebc99', 'A0eeBc99'), 'granted'));
    expect(l.status(UUID).purposes.marketing?.granted).toBe(true);
    expect(l.recordErasure(UUID).redacted).toBe(1);
  });

  it('entries an older version stored under the typed spelling are found, erased and provable', () => {
    const path = join(dir, 'old-key.db');
    writeOld(path, [{ key: UUID.toUpperCase(), action: 'granted' }]);
    const { l, granted } = open('2026-12-17T08:00:00Z', path);
    expect(granted(UUID)).toBe(true);
    const evidence = l.exportEvidence(UUID);
    expect(evidence.entries[0]?.content?.action).toBe('granted');
    expect(verifyEvidence(evidence)).toEqual({ valid: true, errors: [] });
    expect(l.recordErasure(UUID).redacted).toBe(1);
    expect(l.status(UUID.toUpperCase()).erased).toBe(true);
    expect(l.verify().valid).toBe(true);
    l.close();
  });

  it.each([
    ['anna@x.pl', 'Anna@X.pl'],
    ['42', '042'],
    ['42', '42 '],
    ['A0EEBC99', 'a0eebc99'],
  ])('%s and %s may be two people: never joined, but pointed out', (stored, asked) => {
    const { l } = open();
    l.record(marketing(stored, 'granted'));
    expect(l.status(asked).purposes).toEqual({});
    expect(l.recordErasure(asked).redacted).toBe(0);
    expect(l.status(stored).purposes.marketing?.granted).toBe(true);
    if (stored === 'A0EEBC99') return; // only the usual spellings of a typed key can be tried
    expect(l.similarEntryCount(asked)).toBe(1);
    expect(l.similarEntryCount(stored)).toBe(0);
  });

  it('an event sent again under another spelling is recorded once', () => {
    const { l } = open();
    l.record(marketing(UUID, 'granted', { eventId: 'e1' }));
    l.record(marketing(UUID.toUpperCase(), 'granted', { eventId: 'e1' }));
    expect(l.entries()).toHaveLength(1);
  });
});

describe('a decision with a day and no hour', () => {
  it('a withdrawal on paper wins over a consent of the same day, in any order', () => {
    for (const order of [
      ['granted', 'withdrawn'],
      ['withdrawn', 'granted'],
    ] as const) {
      const { l, granted } = open('2026-12-16T18:00:00Z');
      for (const action of order)
        l.record(
          marketing('1', action, {
            occurredAt: action === 'granted' ? '2026-12-16T14:00:00Z' : '2026-12-16',
          }),
        );
      expect(granted()).toBe(false);
      expect(l.status('1').purposes.marketing?.since).toBe('2026-12-16');
      expect(l.verify().valid).toBe(true);
      expect(verifyEvidence(l.exportEvidence('1')).valid).toBe(true);
    }
  });

  it('a consent on paper loses to a withdrawal of that day and wins over one of the day before', () => {
    const { l, granted } = open('2026-12-16T18:00:00Z');
    l.record(marketing('1', 'withdrawn', { occurredAt: '2026-12-16T05:00:00Z' }));
    l.record(marketing('1', 'granted', { occurredAt: '2026-12-16' }));
    expect(granted()).toBe(false);
    l.record(marketing('2', 'withdrawn', { occurredAt: '2026-12-15' }));
    l.record(marketing('2', 'granted', { occurredAt: '2026-12-16' }));
    expect(granted('2')).toBe(true);
  });

  it('the day is the Polish one', () => {
    const { l, granted } = open('2026-12-17T18:00:00Z');
    l.record(marketing('1', 'withdrawn', { occurredAt: '2026-12-16' }));
    // 00:30 on the 17th in Poland.
    l.record(marketing('1', 'granted', { occurredAt: '2026-12-16T23:30:00Z' }));
    expect(granted()).toBe(true);
  });

  it('a consent without its own time gives way to a withdrawal that arrives later', () => {
    const { l, at, granted } = open('2026-12-16T08:00:00Z');
    l.record(marketing('1', 'granted'));
    at('2026-12-16T10:30:00Z');
    l.record(marketing('1', 'withdrawn', { occurredAt: '2026-12-16T07:30:00Z' }));
    expect(granted()).toBe(false);
    // The other direction: the person comes back later, and that counts.
    at('2026-12-16T11:00:00Z');
    l.record(marketing('1', 'granted'));
    expect(granted()).toBe(true);
  });

  it('after an erasure a day that may have been before it brings nobody back', () => {
    const { l, at } = open('2026-12-16T08:00:00Z');
    l.record(marketing('1', 'granted'));
    l.recordErasure('1');
    const before = l.entries().length;
    at('2026-12-18T08:00:00Z');
    l.record(marketing('1', 'granted', { occurredAt: '2026-12-16' }));
    expect(l.entries()).toHaveLength(before);
    expect(l.status('1').erased).toBe(true);
    expect(l.hasEntriesAfter('1', new Date('2026-12-16T08:00:00Z'))).toBe(false);
    l.record(marketing('1', 'granted', { occurredAt: '2026-12-17' }));
    expect(l.status('1').erased).toBe(false);
    expect(l.hasEntriesAfter('1', new Date('2026-12-17T20:00:00Z'))).toBe(true);
    expect(l.hasEntriesAfter('1', new Date('2026-12-18T09:00:00Z'))).toBe(false);
  });

  it('days stored as midnight by an older version are read the same way', () => {
    const path = join(dir, 'old-day.db');
    writeOld(path, [
      { key: '1', action: 'granted', occurredAt: '2026-12-16T09:00:00.000Z' },
      { key: '1', action: 'withdrawn', occurredAt: '2026-12-16T00:00:00.000Z' },
    ]);
    const { l, granted } = open('2026-12-17T08:00:00Z', path);
    expect(l.verify()).toMatchObject({ valid: true, entries: 2 });
    expect(granted()).toBe(false);
    l.close();
  });

  it.each(['16.12.2026', '12/16/2026', '2026-02-30', '2026-99-99', '2026', ''])(
    'refuses "%s"',
    (occurredAt) => {
      const { l } = open();
      expect(() => l.record(marketing('1', 'granted', { occurredAt }))).toThrow(/occurredAt/);
      expect(l.entries()).toEqual([]);
    },
  );
});

describe('similarKeys: numbers with zeros, in linear time', () => {
  it('offers the other spellings of a number', () => {
    expect(similarKeys('0048500')).toEqual(expect.arrayContaining(['48500', '048500', '48500.0']));
    expect(similarKeys('+007')).toEqual(expect.arrayContaining(['7', '07', '7.0']));
    expect(similarKeys('000')).toEqual(expect.arrayContaining(['0', '00', '0.0']));
    expect(similarKeys('12.00')).toEqual(expect.arrayContaining(['12', '012', '12.0']));
    expect(similarKeys('00x')).not.toContain('0');
  });

  it('does not slow down on zeros followed by a letter', () => {
    const started = performance.now();
    similarKeys(`${'0'.repeat(80_000)}x`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('a visitor without an account', () => {
  it('cannot decide for a customer by sending her key as the id', () => {
    const { l, granted } = open();
    const id = '0f6f2c1e-6a53-4c0f-9d0c-3f1c6f5d2b7a';
    l.record(marketing(id, 'withdrawn')); // a customer whose key is a UUID too
    const visitor = anonymousSubject(id);
    expect(visitor).toBe(`anon:${id}`);
    l.record(marketing(visitor ?? '', 'granted'));
    expect(granted(id)).toBe(false);
    expect(granted(visitor)).toBe(true);
    for (const made of [
      '42',
      'anna@x.pl',
      'a'.repeat(16),
      `${id} `,
      `anon:${id}`,
      '',
      null,
      undefined,
    ])
      expect(anonymousSubject(made)).toBeUndefined();
    l.close();
  });
});
