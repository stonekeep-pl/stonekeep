/**
 * Answers of people about records at a service: "this contact is not hers". They outlive the run, the case
 * and a restored database, because what they prevent is the loss of somebody else's data.
 *
 * Kept are keyed marks, never an id. Only the holder of the database password can make them, so without it the list says nothing about anybody. With another key nobody can read it, and
 * then no record is taken for hers by itself (`readable`).
 */
import type { RecordHistory } from './types.js';

export interface KnownRecord {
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

export interface RecordNotes extends RecordHistory {
  notes(): RecordAnswer[];
}

/** `system`: undefined when the service did not say whose account it is. `keyed`: undefined without a secret. */
export function historyOf(
  known: readonly KnownRecord[],
  system: string | undefined,
  subject: string,
  keyed: (subject: string, context: string) => string | undefined,
): RecordNotes {
  const at = system ?? '?';
  const mark = (of: string, ...context: string[]): string | null =>
    keyed(of, JSON.stringify(['records', at, ...context])) ?? null;
  const key = mark('', 'key');
  const person = mark(subject, 'person');
  const recordOf = (id: string): string | null => mark(subject, 'record', id);
  const here = known.filter((k) => k.system === at);
  const hers = here.filter((k) => k.person !== null && k.person === person);
  const seen = new Map<string, RecordAnswer['answer']>();
  return {
    readable:
      (system !== undefined || known.length === 0) &&
      here.every((k) => k.key !== null && k.key === key),
    isOther: (id) => hers.some((k) => k.answer === 'other' && k.record === recordOf(id)),
    hadOtherThan(ids) {
      const now = new Set(ids.map(recordOf));
      return hers.some((k) => !now.has(k.record));
    },
    saw(id, answer) {
      // What a person said counts more than that the record was seen.
      if (answer === 'open' && seen.has(id)) return;
      seen.set(id, answer);
    },
    notes: () =>
      [...seen].map(([id, answer]) => ({ system: at, person, record: recordOf(id), key, answer })),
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
