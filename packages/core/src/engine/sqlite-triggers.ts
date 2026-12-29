/**
 * What the body of an SQLite trigger names, read as tokens: a comment and a text in '…' name nothing, and a
 * name counts in every quoting SQLite takes ("x", [x], `x`, and '…' where SQLite expects a name). From that:
 * which events on which table or view end in a change of a virtual table, directly or over steps between.
 * Where the reading is not sure, the answer is the one that refuses.
 */
export type TriggerEvent = 'insert' | 'update' | 'delete';
const EVERY: readonly TriggerEvent[] = ['insert', 'update', 'delete'];

const fold = (name: string): string => name.replace(/[A-Z]/g, (c) => c.toLowerCase());

interface Token {
  kind: 'word' | 'name' | 'string' | 'sign';
  /** Folded for a word and a name; the sign itself otherwise. */
  text: string;
}

function tokens(sql: string): Token[] {
  const out: Token[] = [];
  const quoted = (at: number, close: string, doubled: boolean): [string, number] => {
    let text = '';
    let i = at + 1;
    for (; i < sql.length; i++) {
      if (sql[i] !== close) text += sql.charAt(i);
      else if (doubled && sql[i + 1] === close) text += sql.charAt(i++);
      else break;
    }
    return [text, i + 1];
  };
  for (let i = 0; i < sql.length;) {
    const c = sql[i] ?? '';
    if (/\s/.test(c)) i++;
    else if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end + 1;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      const [text, next] = quoted(i, c === '[' ? ']' : c, c !== '[');
      out.push({ kind: c === "'" ? 'string' : 'name', text: fold(text) });
      i = next;
    } else if (/[\p{L}\p{N}_$\u0080-\uffff]/u.test(c)) {
      let j = i + 1;
      while (j < sql.length && /[\p{L}\p{N}_$\u0080-\uffff]/u.test(sql[j] ?? '')) j++;
      out.push({ kind: 'word', text: fold(sql.slice(i, j)) });
      i = j;
    } else {
      out.push({ kind: 'sign', text: c });
      i++;
    }
  }
  return out;
}

const word = (t: Token | undefined, ...texts: string[]): boolean =>
  t?.kind === 'word' && texts.includes(t.text);
const sign = (t: Token | undefined, text: string): boolean => t?.kind === 'sign' && t.text === text;

/** Words after which a list is not a list of tables. */
const NOT_TABLES = [
  ...['select', 'where', 'set', 'values', 'by', 'having', 'limit', 'offset', 'on', 'using'],
  ...['when', 'then', 'else', 'and', 'or', 'begin', 'returning', 'in', 'as'],
];

/** Is the place before token `at` one where SQLite reads a name: after INTO, FROM, JOIN, UPDATE, or in their list? */
function nameExpected(all: readonly Token[], at: number): boolean {
  let i = at - 1;
  // `main.x`, and a table in brackets: `FROM (x)`.
  if (sign(all[i], '.')) return true;
  while (sign(all[i], '(')) i--;
  const before = all[i];
  if (word(before, 'into', 'from', 'join', 'update', 'table')) return true;
  // UPDATE OR IGNORE x
  if (word(all[i - 1], 'or') && word(all[i - 2], 'update')) return true;
  if (!sign(before, ',')) return false;
  // A comma: back over this list, at the same depth, to the word that began it.
  let depth = 0;
  for (i--; i >= 0; i--) {
    const t = all[i];
    if (sign(t, ')')) depth++;
    else if (sign(t, '(')) {
      if (depth === 0) return false;
      depth--;
    } else if (depth > 0) continue;
    else if (sign(t, ';')) return false;
    else if (word(t, 'from', 'join')) return true;
    else if (word(t, ...NOT_TABLES.filter((w) => w !== 'as' && w !== 'on' && w !== 'using')))
      return false;
  }
  return false;
}

/**
 * Every table or view the body names, with what the body does to it where that is sure: `DELETE FROM x`
 * deletes, `UPDATE x` updates. Everything else, a mere reading included, counts as every event.
 */
export function triggerTouches(sql: string): Map<string, Set<TriggerEvent>> {
  const all = tokens(sql);
  const begin = all.findIndex((t) => word(t, 'begin'));
  const out = new Map<string, Set<TriggerEvent>>();
  for (let i = Math.max(begin, 0); i < all.length; i++) {
    const t = all[i];
    if (t === undefined || t.kind === 'sign') continue;
    if (t.kind === 'string' && !nameExpected(all, i)) continue;
    let b = i - 1;
    // Over `main.` to the word that says what happens.
    if (sign(all[b], '.')) b -= 2;
    const events: readonly TriggerEvent[] =
      word(all[b], 'from') && word(all[b - 1], 'delete')
        ? ['delete']
        : word(all[b], 'update') && !word(all[b - 1], 'do')
          ? ['update']
          : EVERY;
    const known = out.get(t.text) ?? new Set<TriggerEvent>();
    for (const e of events) known.add(e);
    out.set(t.text, known);
  }
  return out;
}

export interface TriggerOf {
  /** The table or view the trigger stands on. */
  table: string;
  sql: string;
  onInsert: boolean;
  onUpdate: boolean;
  onDelete: boolean;
}

/**
 * By table or view (folded): the events on it after which a trigger names one of `targets`, directly or
 * through a view with an INSTEAD OF trigger or a table between. A target itself answers to every mention.
 */
export function eventsThatReach(
  triggers: readonly TriggerOf[],
  targets: readonly string[],
): Map<string, Set<TriggerEvent>> {
  const ends = new Set(targets.map(fold));
  const reach = new Map<string, Set<TriggerEvent>>();
  if (ends.size === 0) return reach;
  const read = triggers.map((t) => ({
    at: fold(t.table),
    fires: EVERY.filter((e) => ({ insert: t.onInsert, update: t.onUpdate, delete: t.onDelete })[e]),
    touches: triggerTouches(t.sql),
  }));
  for (let grown = true; grown;) {
    grown = false;
    for (const t of read) {
      const reaches = [...t.touches].some(
        ([name, events]) =>
          ends.has(name) || [...events].some((e) => reach.get(name)?.has(e) === true),
      );
      if (!reaches) continue;
      const known = reach.get(t.at) ?? new Set<TriggerEvent>();
      for (const e of t.fires)
        if (!known.has(e)) {
          known.add(e);
          grown = true;
        }
      reach.set(t.at, known);
    }
  }
  return reach;
}
