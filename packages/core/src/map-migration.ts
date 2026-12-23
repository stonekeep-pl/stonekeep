/**
 * Moves the files of a project to field ids with a schema and a data source: the data map and the
 * decisions in the config, the policy and the record of processing. Pure: texts in, texts out; the
 * command shows the plan, writes it and takes it back.
 *
 * An old name that fits one field is replaced. One that fits several is left as it is, decides about
 * nothing and is listed: only a person knows which field was meant.
 */
import { isMap, isScalar, isSeq, parseDocument, type Scalar } from 'yaml';
import { idsOfKey } from './config.js';
import { createDataMap, serializeDataMap, type MapOwner } from './datamap.js';
import { moveDecisions, parseDecisions, DECISIONS_FILENAME } from './flows/paths/decisions.js';
import type { PathReport } from './flows/paths/report.js';
import { fieldFinder, identityKey, matchMap, tableId, type FieldIdentity } from './identity.js';
import { printable } from './review-types.js';
import type { DataMap } from './types.js';

/** `changes`: the rules of the client for a pull request. `labels`: names for the client's report. */
export type MigratedFile =
  'map' | 'config' | 'policy' | 'ropa' | 'changes' | 'labels' | 'decisions';

export interface MigrationItem {
  file: MigratedFile;
  /** The name as it is written in the file now. */
  id: string;
  /**
   * `moved`: one field, `to` is its id. `ambiguous`: several fields. `taken`: one field, which has
   * a decision of its own already. `gone`: no such field in the code. `kept`: a ban, which keeps its
   * short name, because only that covers a table added later. Only with `renames`: `changed`, the field
   * holds something else now; `missing`, the table `to` has no such column.
   */
  state: 'moved' | 'ambiguous' | 'taken' | 'gone' | 'kept' | 'changed' | 'missing';
  to?: string;
  /** `changed`: what it was and what it is. */
  change?: string;
  candidates?: string[];
}

export interface MigrationInput {
  map: DataMap;
  /** Texts of the files that exist. */
  texts: Partial<Record<Exclude<MigratedFile, 'map'>, string>>;
  /** Every field of the current code, see `ScanResult.identities`. */
  identities: readonly FieldIdentity[];
  owner: MapOwner;
  /** Paths of the current code with the ids of today. Without them decisions about paths stay as they are. */
  paths?: PathReport | undefined;
  /** Write full names into bans too. They cover only the fields of today then. */
  narrowBans?: boolean | undefined;
  renames?: Renames | undefined;
}

/** What a person said about names that changed: a table or a single field, never a guess. */
export interface Renames {
  names: readonly { from: string; to: string }[];
  /** YYYY-MM-DD, written beside every name that moves. */
  on: string;
  /** What a field held under its earlier name and holds now, when it is not the same. */
  changeOf: (from: string, to: string) => string | undefined;
}

export interface MigrationPlan {
  /** Only names that change or that stay open; one that is right already is not listed. */
  items: MigrationItem[];
  /** New texts, only of files that change. */
  texts: Partial<Record<MigratedFile, string>>;
}

/** The places in a file that name a field. JSON is YAML, so one parser reads them all. */
function namesIn(
  file: MigratedFile,
  text: string,
): { nodes: Scalar[]; unique: boolean; ban?: true }[] {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) return [];
  const keys = (path: string): Scalar[] => {
    const at = doc.get(path);
    return isMap(at) ? at.items.map((i) => i.key).filter(isScalar) : [];
  };
  /** `exceptions[].field`, `activities[].fields[]` */
  const within = (path: string, key: string): Scalar[][] => {
    const list = doc.get(path);
    if (!isSeq(list)) return [];
    return list.items.filter(isMap).map((item) => {
      const value = item.get(key, true) as unknown;
      return (isSeq(value) ? value.items : [value]).filter(isScalar);
    });
  };
  if (file === 'config') return [{ nodes: keys('overrides'), unique: true }];
  if (file === 'labels') return [{ nodes: keys('fields'), unique: true }];
  if (file === 'changes')
    return [
      ...within('prohibitions', 'fields').map((nodes) => ({
        nodes,
        unique: true,
        ban: true as const,
      })),
      ...within('exceptions', 'field').map((nodes) => ({ nodes, unique: false })),
    ];
  if (file === 'policy')
    return [
      { nodes: keys('fields'), unique: true },
      ...within('exceptions', 'field').map((nodes) => ({ nodes, unique: false })),
    ];
  return within('activities', 'fields').map((nodes) => ({ nodes, unique: true }));
}

/** Where a file names a whole table: the labels of the client and the models of the code analysis. */
function tablesIn(file: MigratedFile, text: string): Scalar[] {
  const doc = parseDocument(text);
  const at: unknown =
    file === 'labels' ? doc.get('tables') : file === 'config' ? doc.getIn(['flows', 'models']) : 0;
  if (doc.errors.length > 0 || !isMap(at)) return [];
  return at.items.map((i) => (file === 'labels' ? i.key : i.value)).filter(isScalar);
}

type Edit = { from: number; to: number; text: string };

/**
 * The earlier name beside the new one: as a comment, or in the `note` of a decision in the JSON config. Who
 * decided, why and until when stands in the same entry and stays.
 */
function noteBeside(
  file: MigratedFile,
  text: string,
  node: Scalar,
  note: string,
): Edit | undefined {
  const [, end = 0] = node.range ?? [];
  if (file !== 'config') {
    const line = /^[^\r\n]*/.exec(text.slice(end))?.[0] ?? '';
    const at = end + line.length;
    return { from: at, to: at, text: /\s#[^"']*$/.test(line) ? `; ${note}` : ` # ${note}` };
  }
  const overrides = parseDocument(text).get('overrides');
  const pair = isMap(overrides)
    ? overrides.items.find((i) => isScalar(i.key) && i.key.range?.[0] === node.range?.[0])
    : undefined;
  if (!isMap(pair?.value)) return undefined;
  const was = pair.value.get('note', true) as unknown;
  if (isScalar(was) && was.range)
    return {
      from: was.range[0],
      to: was.range[1],
      text: JSON.stringify(`${String(was.value)}; ${note}`),
    };
  const close = (pair.value.range?.[1] ?? 1) - 1;
  const last = text.slice(0, close).trimEnd().length;
  return { from: last, to: last, text: `, "note": ${JSON.stringify(note)}` };
}

/** `users.{a,b}` -> `auth.users.{a,b}`, when all of them moved to the same table. */
function together(
  ids: readonly string[],
  found: readonly (readonly string[])[],
): string | undefined {
  const columns = ids.map((id) => id.slice(id.lastIndexOf('.') + 1));
  const tables = new Set(found.map(([to = ''], i) => to.slice(0, -(columns[i] ?? '').length)));
  const [table = ''] = tables;
  return tables.size === 1 && table !== '' ? `${table}{${columns.join(',')}}` : undefined;
}

export function planMigration(input: MigrationInput): MigrationPlan {
  const { map, identities, owner } = input;
  const items: MigrationItem[] = [];
  const texts: MigrationPlan['texts'] = {};
  const add = (item: MigrationItem): void => {
    // a ban and an exception may hold the same name, and only one of them gets a new one
    const same = (i: MigrationItem): boolean =>
      i.file === item.file && i.id === item.id && (i.state === 'kept') === (item.state === 'kept');
    if (!items.some(same)) items.push(item);
  };
  const find = fieldFinder(identities);
  const { renames } = input;
  /** The name that a person gave this field since, in the form it is written in. */
  const nameNow = (id: string): { name: string; table?: string } => {
    const names = renames?.names ?? [];
    const own = names.find((r) => r.from === id);
    if (own) return { name: own.to };
    const table = names.find((r) => id.startsWith(`${r.from}.`));
    return table
      ? { name: `${table.to}${id.slice(table.from.length)}`, table: table.to }
      : { name: id };
  };
  /** Adds the question and says so, when the name cannot simply move. */
  const asks = (file: MigratedFile, id: string): boolean => {
    const { name, table } = nameNow(id);
    if (name === id) return false;
    if (find(name).length === 0) {
      add({ file, id, state: 'missing', to: table ?? name });
      return true;
    }
    const change = renames?.changeOf(id, name);
    if (change !== undefined) add({ file, id, state: 'changed', to: name, change });
    return change !== undefined;
  };

  const { entryOf, gone: left, ambiguous } = matchMap(map, identities);
  const present = new Set([...entryOf.values()].map((e) => e.id));
  // an entry under the earlier name becomes the entry of today, unless `scan` has written that one already
  const gone = left.flatMap((entry) => {
    const { name } = nameNow(entry.id);
    const [is, ...more] = name === entry.id || asks('map', entry.id) ? [] : find(name);
    if (!is || more.length > 0) return [entry];
    add({ file: 'map', id: entry.id, state: 'moved', to: is.id });
    if (present.has(is.id)) return [];
    const { id, entity, field, schema, dataSource } = is;
    return [{ ...entry, id, entity, field, schema, dataSource }];
  });
  const renamed = { ...map.renamed };
  for (const f of identities)
    for (const { from, to } of renames?.names ?? []) {
      const was =
        to === f.id
          ? from
          : to === tableId(f) || to === f.entity
            ? `${from}.${f.field}`
            : undefined;
      const single = renames?.names.some((r) => r.to === f.id && r.from !== was);
      if (was === undefined || single || renames?.changeOf(was, f.id) !== undefined) continue;
      renamed[f.id] = { from: was, on: renames?.on ?? '' };
    }
  const byKey = new Map(identities.map((f) => [identityKey(f), f]));
  for (const { id, candidates } of ambiguous)
    add({ file: 'map', id, state: 'ambiguous', candidates });
  for (const { id } of gone) if (find(id).length === 0) add({ file: 'map', id, state: 'gone' });
  const moved = [...entryOf].map(([key, entry]) => {
    const { id, schema, dataSource } = byKey.get(key) ?? entry;
    if (id !== entry.id) add({ file: 'map', id: entry.id, state: 'moved', to: id });
    return {
      ...entry,
      id,
      schema,
      dataSource,
    };
  });
  // An entry without a field stays: `check` names it, and `scan` is what clears the map.
  const settled = Object.entries(map.settled ?? {}).map(([id, holds]) => {
    const [f, ...more] = find(id);
    return [f && more.length === 0 ? f.id : id, holds] as const;
  });
  const next = serializeDataMap(
    createDataMap([...moved, ...gone], owner, Object.fromEntries(settled), renamed),
  );
  if (next !== serializeDataMap(map)) texts.map = next;

  for (const file of ['config', 'policy', 'ropa', 'changes', 'labels'] as const) {
    const text = input.texts[file];
    if (text === undefined) continue;
    const edits: Edit[] = [];
    for (const node of tablesIn(file, text)) {
      const to = renames?.names.find((r) => r.from === String(node.value))?.to;
      if (to !== undefined && node.range)
        edits.push({
          from: node.range[0],
          to: node.range[1],
          text: node.type === 'PLAIN' ? to : JSON.stringify(to),
        });
    }
    for (const { nodes, unique, ban } of namesIn(file, text)) {
      const written = new Set(nodes.map((n) => String(n.value)));
      for (const node of nodes) {
        const id = String(node.value);
        const ids = file === 'config' ? idsOfKey(id) : [id];
        if (ids.filter((one) => asks(file, one)).length > 0) continue;
        const names = ids.map((one) => nameNow(one).name);
        const isRenamed = names.join() !== ids.join();
        const found = names.map((name) => find(name).map((f) => f.id));
        const candidates = found.flat();
        // a ban keeps the width it was written with
        const wide = isRenamed && ban && !input.narrowBans && names.length === 1;
        const to = wide ? names[0] : ids.length === 1 ? candidates[0] : together(names, found);
        if (ban && !isRenamed && !input.narrowBans && candidates.some((c) => c !== id))
          add({ file, id, state: 'kept', candidates });
        else if (found.some((c) => c.length > 1)) add({ file, id, state: 'ambiguous', candidates });
        else if (to === undefined) add({ file, id, state: 'gone' });
        else if (to !== id && unique && written.has(to)) add({ file, id, state: 'taken', to });
        else if (to !== id && node.range) {
          written.add(to);
          add({ file, id, state: 'moved', to });
          const plain = node.type === 'PLAIN' && /^[\w./-]+$/.test(to);
          edits.push({
            from: node.range[0],
            to: node.range[1],
            text: plain ? to : JSON.stringify(to),
          });
          const beside =
            isRenamed && renames
              ? noteBeside(
                  file,
                  text,
                  node,
                  `wcześniej ${printable(id)}, nazwa zmieniona ${renames.on}`,
                )
              : undefined;
          if (beside) edits.push(beside);
        }
      }
    }
    // from the end, so that the earlier places stay where they are
    const changed = edits
      .sort((a, b) => b.from - a.from || b.to - a.to)
      .reduce((t, e) => t.slice(0, e.from) + e.text + t.slice(e.to), text);
    if (changed !== text) texts[file] = changed;
  }
  if (input.texts.decisions !== undefined && input.paths !== undefined) {
    const file = parseDecisions(JSON.parse(input.texts.decisions), DECISIONS_FILENAME);
    const moved = moveDecisions(file, input.paths, (name) => find(name).map((f) => f.id));
    for (const item of moved.items) add({ file: 'decisions', ...item });
    if (moved.items.some((i) => i.state === 'moved'))
      texts.decisions = `${JSON.stringify(moved.decisions, null, 2)}\n`;
  }
  return { items, texts };
}
