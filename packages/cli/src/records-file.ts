import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StonekeepError, dateInZone, writeFileAtomic } from '@stonekeep/core';
import type { KnownRecord, RecordAnswer } from '@stonekeep/connectors';

export const RECORDS_FILENAME = 'stonekeep.contacts.json';
const NOTE =
  'Odpowiedzi ludzi: który wpis u dostawcy należy do innej osoby. Same skróty zrobione hasłem bazy, bez numerów i adresów. Zatwierdź ten plik w repozytorium i nie usuwaj go: chroni dane innych osób także po przywróceniu bazy z kopii.';

type Entry = KnownRecord & { on: string };
const MARK = /^[0-9a-f]{32}$/;

/**
 * What people said about records at the services, next to the connector config: so it outlives the folder
 * of a case. A damaged file stops everything. Without it somebody else's record could look like hers.
 */
export function readRecords(dir: string): Entry[] {
  const file = join(dir, RECORDS_FILENAME);
  if (!existsSync(file)) return [];
  let json = null as { version?: unknown; records?: unknown } | null;
  try {
    json = JSON.parse(readFileSync(file, 'utf8')) as typeof json;
  } catch {
    // said below
  }
  const list = json?.version === 1 ? json.records : undefined;
  const isMark = (v: unknown): boolean => v === null || (typeof v === 'string' && MARK.test(v));
  const good =
    Array.isArray(list) &&
    list.every((r: unknown) => {
      const e = (r ?? {}) as Partial<Record<keyof Entry, unknown>>;
      return (
        typeof e.system === 'string' &&
        [e.person, e.record, e.key].every(isMark) &&
        (e.answer === 'other' || e.answer === 'open') &&
        typeof e.on === 'string'
      );
    });
  if (!good)
    throw new StonekeepError(
      'CONFIG',
      `Plik ${RECORDS_FILENAME} jest uszkodzony, więc nie wiadomo, które wpisy u dostawców należą do innych osób. Niczego nie zmieniono. Przywróć go z Git albo z kopii`,
    );
  return list as Entry[];
}

/** Adds what a run learned. Returns how many answers "not hers" are new. */
export function saveRecords(
  dir: string,
  added: readonly RecordAnswer[],
  merge: (known: readonly KnownRecord[], added: readonly RecordAnswer[]) => KnownRecord[],
): number {
  // Read again: another run may have written in the meantime.
  const old = readRecords(dir);
  const today = dateInZone(new Date().toISOString());
  const records = merge(old, added).map((r: Partial<Entry>) => ({ ...r, on: r.on ?? today }));
  const others = (list: readonly Partial<KnownRecord>[]): number =>
    list.filter((r) => r.answer === 'other').length;
  if (JSON.stringify(records) !== JSON.stringify(old))
    writeFileAtomic(
      join(dir, RECORDS_FILENAME),
      `${JSON.stringify({ $comment: NOTE, version: 1, records }, null, 2)}\n`,
    );
  return Math.max(0, others(records) - others(old));
}
