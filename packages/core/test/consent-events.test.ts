/** Consent decisions that arrive twice, late or in another order than they were made. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { ConsentLedger, verifyEvidence, type RecordInput } from '../src/consent/index.js';

const SECRET = 'synthetic-ledger-secret-0123456789';
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-events-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
const at = (minute: number): string => `2031-05-01T10:${String(minute).padStart(2, '0')}:00.000Z`;

function ledger(path = ':memory:') {
  let now = at(30);
  const l = ConsentLedger.open(path, { secret: SECRET, now: () => new Date(now) });
  return {
    l,
    clock: (minute: number) => {
      now = at(minute);
    },
    send: (action: RecordInput['action'], minute: number, eventId?: string, more = {}) =>
      l.record({
        subject: 's',
        purpose: 'marketing',
        action,
        occurredAt: at(minute),
        ...(eventId !== undefined ? { eventId } : {}),
        ...more,
      }),
    granted: () => l.status('s').purposes.marketing?.granted,
  };
}

describe('the order in which decisions were made', () => {
  it('an event delivered again does not undo the withdrawal, and is not stored twice', () => {
    const { l, send, granted, clock } = ledger();
    const first = send('granted', 1, 'e1');
    send('withdrawn', 2, 'e2');
    clock(40);
    expect(send('granted', 1, 'e1').seq).toBe(first.seq);
    expect(granted()).toBe(false);
    expect(l.entries()).toHaveLength(2);
    expect(l.verify().valid).toBe(true);
  });

  it('a late older event is recorded but does not change the state', () => {
    const { l, send, granted } = ledger();
    send('withdrawn', 20, 'e2');
    send('granted', 10, 'e1');
    expect(l.entries()).toHaveLength(2);
    expect(granted()).toBe(false);
    expect(l.status('s').purposes.marketing?.since).toBe(at(20));
  });

  it('the other direction: a late withdrawal older than a new consent does not end it', () => {
    const { send, granted } = ledger();
    send('granted', 20, 'e3');
    send('withdrawn', 10, 'e2');
    expect(granted()).toBe(true);
    send('withdrawn', 25, 'e4');
    expect(granted()).toBe(false);
  });

  it('works by the time alone when the source has no event id', () => {
    const { send, granted } = ledger();
    send('granted', 1);
    send('withdrawn', 2);
    send('granted', 1);
    expect(granted()).toBe(false);
  });

  it('at the same moment the sequence decides, and without one the withdrawal', () => {
    const a = ledger();
    a.send('granted', 5, 'x', { sequence: 8 });
    a.send('withdrawn', 5, 'y', { sequence: 7 });
    expect(a.granted()).toBe(true);
    const b = ledger();
    b.send('withdrawn', 5, 'x');
    b.send('granted', 5, 'y');
    expect(b.granted()).toBe(false);
  });

  it('a clock that runs ahead cannot grant for the future', () => {
    const { send, granted, clock } = ledger();
    send('granted', 59, 'ahead'); // it is minute 30
    clock(31);
    send('withdrawn', 31, 'real');
    expect(granted()).toBe(false);
  });

  it('decisions without a time keep the order in which they were recorded', () => {
    const { l, granted } = ledger();
    const plain = { subject: 's', purpose: 'marketing' };
    l.record({ ...plain, action: 'withdrawn' });
    l.record({ ...plain, action: 'granted' });
    expect(granted()).toBe(true);
  });
});

describe('event ids', () => {
  it('one id may cover several purposes, but not two different decisions', () => {
    const { l, send } = ledger();
    send('granted', 1, 'banner-1');
    l.record({
      subject: 's',
      purpose: 'analytics',
      action: 'granted',
      occurredAt: at(1),
      eventId: 'banner-1',
    });
    expect(l.entries()).toHaveLength(2);
    expect(() => send('withdrawn', 2, 'banner-1')).toThrow(/event id/i);
  });

  it('the id itself is not in the file or the evidence', () => {
    const { l, send } = ledger();
    send('granted', 1, 'jan-nowak-click-77');
    expect(JSON.stringify([l.entries(), l.exportEvidence('s')])).not.toContain('jan-nowak');
    expect(verifyEvidence(l.exportEvidence('s')).valid).toBe(true);
  });

  it('refuses a time that is not one', () => {
    const { send, l } = ledger();
    expect(() => send('granted', 1, 'e', { occurredAt: 'wczoraj' })).toThrow(/occurredAt/);
    expect(() => send('granted', 1, '')).toThrow(/event id/i);
    expect(l.entries()).toEqual([]);
  });
});

describe('after an erasure', () => {
  it('neither the same event nor an older one brings the person back', () => {
    const { l, send, clock } = ledger();
    send('granted', 1, 'e1');
    l.recordErasure('s');
    const entries = l.entries().length;
    clock(45);
    send('granted', 1, 'e1');
    send('granted', 3, 'never seen before');
    expect(l.status('s')).toMatchObject({ erased: true, purposes: {} });
    expect(l.entries()).toHaveLength(entries); // an older event of an erased person is not kept
    expect(l.verify().valid).toBe(true);
    send('granted', 44, 'a new decision');
    expect(l.status('s')).toMatchObject({ erased: false });
  });

  it('an older event that arrives late is no new consent for a recorded-later erasure', () => {
    const { l, send, clock } = ledger();
    clock(40);
    send('granted', 5, 'late');
    expect(l.hasEntriesAfter('s', new Date(at(20)))).toBe(false);
    send('granted', 39, 'new');
    expect(l.hasEntriesAfter('s', new Date(at(20)))).toBe(true);
  });
});

it('opens a ledger written before events had an id, and still verifies it', () => {
  const path = join(dir, 'old.db');
  const old = new Database(path);
  // The schema of 0.9.0.
  old.exec(`CREATE TABLE consent_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE consent_entries (seq INTEGER PRIMARY KEY CHECK (seq >= 1), subject TEXT NOT NULL, purpose TEXT,
      action TEXT CHECK (action IN ('granted', 'withdrawn', 'erased')), recorded_at TEXT, policy_version TEXT, source TEXT,
      redacted INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0, 1)), content_hash TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL UNIQUE);
    CREATE TABLE consent_head (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL, hash TEXT NOT NULL, mac TEXT NOT NULL);`);
  old.close();
  const first = ConsentLedger.open(path, { secret: SECRET });
  first.record({ subject: 's', purpose: 'marketing', action: 'granted' });
  first.record({
    subject: 's',
    purpose: 'marketing',
    action: 'withdrawn',
    eventId: 'e2',
    occurredAt: new Date(),
  });
  first.close();
  const again = ConsentLedger.openReadOnly(path, { secret: SECRET });
  expect(again.verify()).toMatchObject({ valid: true, entries: 2 });
  expect(again.status('s').purposes.marketing?.granted).toBe(false);
  again.close();
});
