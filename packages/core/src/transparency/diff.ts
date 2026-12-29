/** Comparison of two versions of a notice, statement by statement. */
import { fold, periodPl, sameRecipient } from './notice-parse.js';
import type { Aspect, NoticeStatement } from './notice-parse.js';
import type { NoticeRecord } from './store.js';

export interface ChangedStatement {
  from: NoticeStatement;
  to: NoticeStatement;
  /** Periods that are no longer there and those that are new (`60m`). */
  periodsRemoved: string[];
  periodsAdded: string[];
  recipientsRemoved: string[];
  recipientsAdded: string[];
}

export interface NoticeDiff {
  from: string;
  to: string;
  added: NoticeStatement[];
  removed: NoticeStatement[];
  changed: ChangedStatement[];
  unchanged: number;
}

const words = (text: string): Set<string> =>
  new Set(
    fold(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2),
  );

function similarity(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / (x.size + y.size - both);
}

const without = (
  a: readonly string[],
  b: readonly string[],
  same: (x: string, y: string) => boolean,
) => a.filter((x) => !b.some((y) => same(x, y)));

/** Statements are paired when they stand in the same section and share at least half their words. */
export function diffNotices(a: NoticeRecord, b: NoticeRecord): NoticeDiff {
  const byId = new Map(b.statements.map((s) => [s.id, s]));
  const used = new Set<string>();
  const left: NoticeStatement[] = [];
  let unchanged = 0;
  for (const s of a.statements) {
    if (byId.has(s.id) && !used.has(s.id)) {
      used.add(s.id);
      unchanged += 1;
    } else left.push(s);
  }
  const fresh = b.statements.filter((s) => !used.has(s.id));
  const taken = new Set<string>();
  const changed: ChangedStatement[] = [];
  const removed: NoticeStatement[] = [];
  for (const from of left) {
    let best: NoticeStatement | undefined;
    let score = 0;
    for (const to of fresh) {
      if (taken.has(to.id) || fold(to.section) !== fold(from.section) || to.kind !== from.kind)
        continue;
      const s = similarity(from.text, to.text);
      if (s > score) {
        score = s;
        best = to;
      }
    }
    if (best !== undefined && score >= 0.5) {
      taken.add(best.id);
      changed.push({
        from,
        to: best,
        periodsRemoved: from.periods.filter((p) => !best.periods.includes(p)),
        periodsAdded: best.periods.filter((p) => !from.periods.includes(p)),
        recipientsRemoved: without(from.recipients, best.recipients, sameRecipient),
        recipientsAdded: without(best.recipients, from.recipients, sameRecipient),
      });
    } else removed.push(from);
  }
  return {
    from: a.id,
    to: b.id,
    added: fresh.filter((s) => !taken.has(s.id)),
    removed,
    changed,
    unchanged,
  };
}

/** Does this change touch what the notice says about retention or recipients? */
export function valueAspect(c: ChangedStatement): Aspect | undefined {
  if (c.periodsRemoved.length + c.periodsAdded.length > 0) return 'retention';
  if (c.recipientsRemoved.length + c.recipientsAdded.length > 0) return 'recipients';
  return undefined;
}

const KIND_PL: Readonly<Record<Aspect, string>> = {
  purpose: 'cel',
  recipients: 'odbiorcy',
  retention: 'okres przechowywania',
  legalBasis: 'podstawa prawna',
  other: 'inne',
};
export const aspectPl = (a: Aspect): string => KIND_PL[a];

const quote = (t: string): string => `„${t.length > 160 ? `${t.slice(0, 157)}...` : t}"`;

/** The comparison for a person, in Polish. */
export function renderDiffPl(d: NoticeDiff): string {
  const out: string[] = [];
  out.push(`Porównanie wersji informacji: ${d.from} -> ${d.to}`);
  out.push(
    `Bez zmian: ${d.unchanged}, zmienione: ${d.changed.length}, dodane: ${d.added.length}, usunięte: ${d.removed.length}`,
  );
  for (const c of d.changed) {
    out.push('', `Zmienione (${aspectPl(c.to.kind)}, sekcja „${c.to.section}"):`);
    out.push(`  było: ${quote(c.from.text)}`);
    out.push(`  jest: ${quote(c.to.text)}`);
    if (c.periodsRemoved.length + c.periodsAdded.length > 0)
      out.push(
        `  okres przechowywania: ${c.from.periods.map(periodPl).join(', ') || 'brak'} -> ${c.to.periods.map(periodPl).join(', ') || 'brak'}`,
      );
    if (c.recipientsRemoved.length > 0)
      out.push(`  odbiorcy usunięci: ${c.recipientsRemoved.join(', ')}`);
    if (c.recipientsAdded.length > 0)
      out.push(`  odbiorcy dodani: ${c.recipientsAdded.join(', ')}`);
  }
  for (const s of d.added)
    out.push('', `Dodane (${aspectPl(s.kind)}, sekcja „${s.section}"): ${quote(s.text)}`);
  for (const s of d.removed)
    out.push('', `Usunięte (${aspectPl(s.kind)}, sekcja „${s.section}"): ${quote(s.text)}`);
  return `${out.join('\n')}\n`;
}
