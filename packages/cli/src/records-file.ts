import { createHmac, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StonekeepError, VERSION, dateInZone, writeFileAtomic } from '@stonekeep/core';
import type { KnownRecord, RecordAnswer, withAnswers } from '@stonekeep/connectors';

export const RECORDS_FILENAME = 'stonekeep.contacts.json';
const NOTE =
  'Odpowiedzi ludzi: który wpis u dostawcy należy do innej osoby. Same skróty, bez numerów i adresów, zrobione kluczem z hasła bazy. Zatwierdź ten plik w repozytorium i nie usuwaj go: chroni dane innych osób także po przywróceniu bazy z kopii.';

type Entry = KnownRecord & { on: string };
const MARK = /^[0-9a-f]{32}$/;
const FORMAT = 2;

/** How the key of the marks is made from the password. Kept in the file: without it nobody can repeat it. */
interface Kdf {
  name: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string;
}
/** 128 MB and a good part of a second for every guess of the password. */
const COST = { name: 'scrypt', N: 2 ** 17, r: 8, p: 1 } as const;
const isKdf = (v: unknown): v is Kdf => {
  const k = (v ?? {}) as Partial<Record<keyof Kdf, unknown>>;
  return (
    // Whoever can change the file must not make the key cheaper, or the run endless.
    k.name === COST.name &&
    k.N === COST.N &&
    k.r === COST.r &&
    k.p === COST.p &&
    typeof k.salt === 'string' &&
    /^[0-9a-f]{32}$/.test(k.salt)
  );
};

/**
 * A damaged file stops everything. Without it somebody else's record could look like hers.
 */
function readFile(dir: string): { kdf: Kdf; records: Entry[] } | undefined {
  const file = join(dir, RECORDS_FILENAME);
  if (!existsSync(file)) return undefined;
  let json = null as {
    version?: unknown;
    madeBy?: unknown;
    kdf?: unknown;
    records?: unknown;
  } | null;
  try {
    json = JSON.parse(readFileSync(file, 'utf8')) as typeof json;
  } catch {
    // said below
  }
  const kdf = json?.kdf;
  if (Array.isArray(json?.records) && typeof json.version === 'number')
    // Without any cost it is damaged; with another cost it was made by another version, or changed.
    if (json.version !== FORMAT || (kdf !== undefined && !isKdf(kdf))) {
      const by = json.madeBy;
      const known = typeof by === 'string' && /^\d[\w.+-]{0,40}$/.test(by);
      throw new StonekeepError(
        'CONFIG',
        `Plik ${RECORDS_FILENAME} zapisała inna wersja Stonekeep i ta (${VERSION}) go nie odczyta, więc nie wiadomo, które wpisy u dostawców należą do innych osób. Niczego nie zmieniono. ${known ? `Użyj wersji ${by} albo nowszej` : 'Użyj nowszej wersji'}. Nie usuwaj tego pliku`,
      );
    }
  const list = json?.records;
  const isMark = (v: unknown): boolean => v === null || (typeof v === 'string' && MARK.test(v));
  const good =
    Array.isArray(list) &&
    list.every((r: unknown) => {
      const e = (r ?? {}) as Partial<Record<keyof Entry, unknown>>;
      return (
        typeof e.connector === 'string' &&
        typeof e.system === 'string' &&
        [e.person, e.record, e.key].every(isMark) &&
        (e.answer === 'other' || e.answer === 'open') &&
        typeof e.on === 'string'
      );
    });
  if (!good || !isKdf(kdf))
    throw new StonekeepError(
      'CONFIG',
      `Plik ${RECORDS_FILENAME} jest uszkodzony, więc nie wiadomo, które wpisy u dostawców należą do innych osób. Niczego nie zmieniono. Przywróć go z Git albo z kopii`,
    );
  return { kdf, records: list as Entry[] };
}

export interface RecordBook {
  /** Read from the file every time: another run may have written in the meantime. */
  known: () => Entry[];
  /** Undefined without a password: then there is nothing to key the marks with. */
  keyed: (subject: string, context: string) => string | undefined;
  /** Adds what a run learned. Returns how many answers "not hers" are new. */
  save: (added: readonly RecordAnswer[], merge: typeof withAnswers) => number;
}

/**
 * What people said about records at the services, next to the connector config: so it outlives the folder
 * of a case. The file is committed, so anybody who reads the repository can try passwords against it. The
 * key is made slowly for that reason, and only once in a run.
 */
export function openRecords(dir: string, password: string | undefined): RecordBook {
  let kdf: Kdf = readFile(dir)?.kdf ?? { ...COST, salt: randomBytes(16).toString('hex') };
  let key: Buffer | undefined;
  const known = (): Entry[] => {
    const now = readFile(dir);
    if (now === undefined) return [];
    if (key !== undefined && now.kdf.salt !== kdf.salt)
      throw new StonekeepError(
        'CONFIG',
        `Plik ${RECORDS_FILENAME} zmienił się w trakcie pracy. Niczego nie zmieniono. Uruchom polecenie jeszcze raz`,
      );
    kdf = now.kdf;
    return now.records;
  };
  return {
    known,
    keyed(subject, context) {
      if (password === undefined || password === '') return undefined;
      key ??= scryptSync(password, Buffer.from(kdf.salt, 'hex'), 32, {
        ...{ N: kdf.N, r: kdf.r, p: kdf.p },
        maxmem: 256 * kdf.N * kdf.r,
      });
      return createHmac('sha256', key)
        .update(JSON.stringify([subject, context]))
        .digest('hex')
        .slice(0, 32);
    },
    save(added, merge) {
      const old = known();
      const today = dateInZone(new Date().toISOString());
      const records = merge(old, added).map((r: Partial<Entry>) => ({
        ...r,
        on: r.on ?? today,
      }));
      const others = (list: readonly Partial<KnownRecord>[]): number =>
        list.filter((r) => r.answer === 'other').length;
      if (JSON.stringify(records) !== JSON.stringify(old))
        writeFileAtomic(
          join(dir, RECORDS_FILENAME),
          `${JSON.stringify({ $comment: NOTE, version: FORMAT, madeBy: VERSION, kdf, records }, null, 2)}\n`,
        );
      return Math.max(0, others(records) - others(old));
    },
  };
}

/** The password in the address of the database, as it is typed. */
export function passwordIn(url: string | undefined): string | undefined {
  try {
    return new URL(url ?? '').password;
  } catch {
    return undefined;
  }
}
