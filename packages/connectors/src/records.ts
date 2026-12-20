/**
 * Answers of people about records at a service: "this contact is not hers". They outlive the run, the case
 * and a restored database, because what they prevent is the loss of somebody else's data.
 *
 * Kept are keyed marks, never an id. With another key nobody can read them, and then no record is taken
 * for hers by itself (`readable`).
 */
import { createHash } from 'node:crypto';
import { StonekeepError } from '@stonekeep/core';
import type { RecordBasis, RecordFate, RecordHistory } from './types.js';

export interface KnownRecord {
  /** Name of the connector in the config. */
  connector: string;
  /** Mark of the account at the service, or the name of the connector when it names none. */
  system: string;
  person: string | null;
  record: string | null;
  /** Tells whether the marks were made with the key of today. Null: there was nothing to key them with. */
  key: string | null;
  /** `other`: a person said so, or did not know. `open`: it was a candidate, and nobody has answered. */
  answer: 'other' | 'open';
}

/** What one run adds. `hers`: an earlier "not hers" is taken back by the person who named the record. */
export type RecordAnswer = Omit<KnownRecord, 'answer'> & { answer: KnownRecord['answer'] | 'hers' };

/** What happens to records of hers at one service, and why they are taken for hers. Never an id. */
export interface PickedRecords {
  does: RecordFate;
  basis: RecordBasis;
  count: number;
}

export interface RecordNotes extends RecordHistory {
  notes(): RecordAnswer[];
  /** For the plan: a mark of every record that would be changed, and what happens to it. */
  planned(): [mark: string, does: RecordFate][];
  /** From now on only what was picked so far may be changed. */
  settle(): void;
  picked(): PickedRecords[];
}

type Keyed = (subject: string, context: string) => string | undefined;

export function historyOf(
  known: readonly KnownRecord[],
  /** `system`: undefined when the service did not say whose account it is. */
  at: { connector: string; system: string | undefined },
  subject: string,
  /** Both undefined without a secret. `inPlan`: for marks that live as long as a plan. */
  keyed: Keyed,
  inPlan: Keyed = keyed,
): RecordNotes {
  const system = at.system ?? '?';
  // The key costs time by design, so nothing is marked before it is needed.
  const marks = new Map<string, string | null>();
  const mark = (of: string, ...context: string[]): string | null => {
    const what = JSON.stringify(['records', ...context]);
    const id = JSON.stringify([of, what]);
    const made = marks.get(id) ?? keyed(of, what) ?? null;
    marks.set(id, made);
    return made;
  };
  const personAt = (s: string): string | null => mark(subject, s, 'person');
  const isReadable = (k: KnownRecord): boolean =>
    k.key !== null && k.key === mark('', k.system, 'key');
  const recordOf = (id: string): string | null => mark(subject, system, 'record', id);
  const here = known.filter((k) => k.system === system);
  const hers = here.filter((k) => k.person !== null && k.person === personAt(system));
  const seen = new Map<string, RecordAnswer['answer']>();
  const picks = new Map<string, { basis: RecordBasis; does: RecordFate }>();
  let agreed: ReadonlyMap<string, RecordFate> | undefined;
  return {
    readable: (at.system !== undefined || known.length === 0) && here.every(isReadable),
    // Answers about this person that were given for another account of this service.
    moved:
      at.system !== undefined &&
      hers.length === 0 &&
      known.some(
        (k) =>
          k.connector === at.connector &&
          k.system !== system &&
          (!isReadable(k) || k.person === personAt(k.system)),
      ),
    isOther: (id) => hers.some((k) => k.answer === 'other' && k.record === recordOf(id)),
    hadOtherThan(ids) {
      if (hers.length === 0) return false;
      const now = new Set(ids.map(recordOf));
      return hers.some((k) => !now.has(k.record));
    },
    saw(id, answer) {
      // What a person said counts more than that the record was seen.
      if (answer === 'open' && seen.has(id)) return;
      seen.set(id, answer);
    },
    picks(id, basis, does) {
      if (agreed !== undefined && agreed.get(id) !== does)
        throw new StonekeepError(
          'SAFETY',
          `${at.connector}: a record appeared or changed after the plan was checked. Nothing was changed at this service ` +
            '(od sprawdzenia planu pojawił się tam albo zmienił wpis tej osoby; u tego dostawcy niczego nie zmieniono. Uruchom nową próbę)',
        );
      picks.set(id, { basis, does });
    },
    settle() {
      agreed = new Map([...picks].map(([id, p]) => [id, p.does]));
    },
    planned: () =>
      [...picks]
        .map(([id, p]): [string, RecordFate] => {
          const what = JSON.stringify(['plan-record', at.connector, id]);
          return [inPlan(subject, what) ?? createHash('sha256').update(what).digest('hex'), p.does];
        })
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    picked() {
      const list: PickedRecords[] = [];
      for (const p of picks.values()) {
        const old = list.find((x) => x.does === p.does && x.basis === p.basis);
        if (old) old.count++;
        else list.push({ ...p, count: 1 });
      }
      return list;
    },
    notes: () =>
      [...seen].map(([id, answer]) => ({
        connector: at.connector,
        system,
        person: personAt(system),
        record: recordOf(id),
        key: mark('', system, 'key'),
        answer,
      })),
  };
}

const same = (a: Omit<KnownRecord, 'answer'>, b: Omit<KnownRecord, 'answer'>): boolean =>
  a.system === b.system && a.person === b.person && a.record === b.record && a.key === b.key;

/** The list after a run. An answer is never replaced by "it was seen". */
export function withAnswers(
  known: readonly KnownRecord[],
  added: readonly RecordAnswer[],
): KnownRecord[] {
  const list = [...known];
  for (const a of added) {
    const at = list.findIndex((k) => same(k, a));
    const old = list[at];
    if (a.answer === 'hers') {
      if (old) list.splice(at, 1);
    } else if (!old) list.push({ ...a, answer: a.answer });
    else if (a.answer === 'other' && old.answer !== 'other') list[at] = { ...old, answer: 'other' };
  }
  return list;
}
