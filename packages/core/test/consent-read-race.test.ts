/** Another process writes into the ledger exactly while it is read for a verification. */
import { mkdtempSync, rmSync } from 'node:fs';
import type * as Fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const during = vi.hoisted(() => ({ read: undefined as (() => void) | undefined }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof Fs>();
  const readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    const bytes = fs.readFileSync(...args);
    const write = during.read;
    during.read = undefined;
    write?.();
    return bytes;
  }) as typeof fs.readFileSync;
  return { ...fs, readFileSync, default: { ...fs, readFileSync } };
});
const { ConsentLedger } = await import('../src/consent/index.js');

const SECRET = 'synthetic-ledger-secret-0123456789';
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-race-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
let path: string;
let n = 0;
beforeEach(() => {
  path = join(dir, `ledger-${++n}.db`);
  const l = ConsentLedger.open(path, { secret: SECRET });
  l.record({ subject: 's', purpose: 'marketing', action: 'granted' });
  l.close();
});

describe('an entry written while the file is read', () => {
  it.each([
    ['is still in the -wal file', false],
    ['has already moved into the file', true],
  ])('is part of the verification: it %s', (_name, closes) => {
    const writer = ConsentLedger.open(path, { secret: SECRET });
    during.read = () => {
      writer.record({ subject: 's', purpose: 'marketing', action: 'withdrawn' });
      if (closes) writer.close();
    };
    const l = ConsentLedger.openReadOnly(path, { secret: SECRET });
    expect(during.read).toBeUndefined(); // it was read as bytes first
    expect(l.verify()).toMatchObject({ valid: true, entries: 2, headSeq: 2 });
    expect(l.exportEvidence('s').head.seq).toBe(2);
    l.close();
    if (!closes) writer.close();
  });
});
