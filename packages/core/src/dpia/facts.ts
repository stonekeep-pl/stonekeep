/**
 * The facts of one processing activity, as the files of the project state them today: the fields of the
 * data map, the record of processing, the recipients of the field policy and, when a report of
 * `stonekeep flows` is given, the possible ways of fields in the code. Each fact names its source.
 *
 * A snapshot of these facts is what an answer of a person is given on. Comparing a snapshot with today
 * says which answers have to be looked at again, and why.
 */
import type { PathReport } from '../flows/paths/report.js';
import { tableId } from '../identity.js';
import type { DataPolicy } from '../review-types.js';
import { buildRopa, type RopaConfig, type RopaIssue } from '../ropa.js';
import { dataCategoryLabel } from '../ropa-render.js';
import { compareStrings } from '../text.js';
import type { DataMap } from '../types.js';

export interface FactField {
  id: string;
  table: string;
  field: string;
  category: string;
  /** `migracje/001.sql:12`. */
  where: string;
}

export interface FactRecipient {
  name: string;
  /** `rejestr`: the activity in stonekeep.ropa.yaml. `polityka`: the decision about one field. */
  source: 'rejestr' | 'polityka';
  /** For `polityka`: the fields it was named for. */
  fields: string[];
}

/** A possible way of a field out of the application, from a report of `stonekeep flows`. */
export interface FactPath {
  field: string;
  kind: string;
  name: string;
  where: string;
}

export interface ActivityFacts {
  id: string;
  name: string;
  purposes: string[];
  legalBasis: string[];
  specialConditions: string[];
  subjects: string[];
  fields: FactField[];
  extraCategories: string[];
  recipients: FactRecipient[];
  transfers: { country: string; safeguard?: string | undefined; art49Second?: true | undefined }[];
  retention: string;
  measures: string[];
  /** Empty when no report of the code was given: see `pathsKnown`. */
  paths: FactPath[];
  pathsKnown: boolean;
  /** Places of the code the report says it could not read or follow. Empty for a complete report. */
  pathGaps: string[];
  /** Open points of the record for this activity: a TODO, a missing safeguard. */
  issues: RopaIssue[];
}

/** A table with personal data that no activity of the record names. */
export interface OutsideTable {
  table: string;
  fields: { id: string; category: string; where: string }[];
  /** Activities whose tables it is joined to by a foreign key, in either direction. */
  joined: { activity: string; table: string }[];
}

export interface ProjectFacts {
  controller: RopaConfig['controller'];
  dpo: RopaConfig['dpo'];
  activities: ActivityFacts[];
  /** Personal data the record does not cover: no assessment says anything about it. */
  outside: OutsideTable[];
  /** Old field id to its id of today, where a person said in the data map that it is the same field. */
  renamed: Readonly<Record<string, string>>;
}

export interface FactInputs {
  map: DataMap;
  ropa: RopaConfig;
  policy?: DataPolicy | undefined;
  paths?: PathReport | undefined;
  /** Foreign keys of the schemas: the table that holds the key and the table it leads to. */
  links?: readonly { from: string; to: string }[] | undefined;
}

/** What a report of the code leaves out on purpose and what says nothing about a way of data. */
/** Beside a transfer whose ground the record does not name: a fact about the record, no verdict. */
export const UNNAMED_SAFEGUARD = 'rejestr nie nazywa podstawy przekazania';

const HARMLESS_GAPS = new Set(['test_file', 'library_file']);

/** The places a report could not read or follow, as lines for a person. */
export function gapsOf(paths: PathReport | undefined): string[] {
  if (paths === undefined) return [];
  const place = (at: { file: string; line: number } | undefined): string =>
    at === undefined ? '' : `, np. ${at.file}:${at.line}`;
  // a report written by hand or by an older version may lack the part about its own limits
  const coverage = (paths as { coverage?: Partial<PathReport['coverage']> }).coverage;
  if (coverage === undefined)
    return ['raport nie mówi, czego nie przeczytał (brak części coverage)'];
  return [
    ...(coverage.unread ?? []).map((u) => `nie przeczytano pliku ${u.file} (${u.reason})`),
    ...(coverage.unsupported ?? []).map(
      (u) => `język bez analizy: ${u.files} plików ${u.extension}`,
    ),
    ...(coverage.gaps ?? [])
      .filter((g) => !HARMLESS_GAPS.has(g.code))
      .map((g) => `${g.code}: ${g.count} miejsc${place(g.at[0])}`),
  ];
}

/** Sinks inside one's own system say nothing about who else gets the data. */
const OWN = new Set(['own_service', 'own_storage']);

export function gatherFacts({ map, ropa, policy, paths, links }: FactInputs): ProjectFacts {
  const gaps = gapsOf(paths);
  const built = buildRopa(ropa, map, { asOf: '2000-01-01' });
  const byId = new Map(map.fields.map((f) => [f.id, f]));
  const activities = built.activities.map((a): ActivityFacts => {
    const ids = new Set(a.dataCategories.flatMap((c) => c.fields));
    // a decision about one field can name the activity too
    for (const [id, decision] of Object.entries(policy?.fields ?? {}))
      if (decision.activity === a.id && byId.has(id)) ids.add(id);
    const fields = [...ids].sort(compareStrings).flatMap((id): FactField[] => {
      const f = byId.get(id);
      return f === undefined
        ? []
        : [
            {
              id,
              table: tableId(f),
              field: f.field,
              category: f.category,
              where: `${f.location.file}:${f.location.line}`,
            },
          ];
    });
    const recipients: FactRecipient[] = a.recipients.map((name) => ({
      name,
      source: 'rejestr',
      fields: [],
    }));
    const fromPolicy = new Map<string, string[]>();
    for (const f of fields)
      for (const name of policy?.fields[f.id]?.recipients ?? [])
        fromPolicy.set(name, [...(fromPolicy.get(name) ?? []), f.id]);
    for (const [name, named] of fromPolicy)
      if (!recipients.some((r) => same(r.name, name)))
        recipients.push({ name, source: 'polityka', fields: named });
    const found: FactPath[] = [];
    for (const finding of paths?.findings ?? []) {
      const { recipient } = finding.sink;
      if (OWN.has(recipient.kind)) continue;
      for (const field of finding.source.fieldIds)
        if (ids.has(field))
          found.push({
            field,
            kind: recipient.kind,
            name: recipient.name,
            where: `${finding.sink.location.file}:${finding.sink.location.line}`,
          });
    }
    return {
      id: a.id,
      name: a.name,
      purposes: a.purposes,
      legalBasis: a.legalBasis,
      specialConditions: a.specialCategoryConditions,
      subjects: a.dataSubjects,
      fields,
      extraCategories: a.extraDataCategories,
      recipients,
      transfers: a.transfers,
      retention: a.retention,
      measures: a.securityMeasures,
      paths: found.sort(
        (x, y) => compareStrings(x.field, y.field) || compareStrings(x.name, y.name),
      ),
      pathsKnown: paths !== undefined,
      pathGaps: gaps,
      issues: built.issues.filter(
        (i) => i.activity === a.id || (i.activity === undefined && i.code === 'incomplete-map'),
      ),
    };
  });
  const renamed: Record<string, string> = {};
  for (const [now, was] of Object.entries(map.renamed ?? {})) renamed[was.from] = now;
  const held = new Set(activities.flatMap((a) => a.fields.map((f) => f.id)));
  const tablesOf = new Map<string, string[]>();
  for (const a of activities)
    for (const table of new Set(a.fields.map((f) => f.table)))
      tablesOf.set(key(table), [...(tablesOf.get(key(table)) ?? []), a.id]);
  const byTable = new Map<string, OutsideTable>();
  for (const f of map.fields) {
    if (held.has(f.id)) continue;
    const table = tableId(f);
    const found = byTable.get(table) ?? { table, fields: [], joined: [] };
    found.fields.push({
      id: f.id,
      category: f.category,
      where: `${f.location.file}:${f.location.line}`,
    });
    byTable.set(table, found);
  }
  for (const out of byTable.values()) {
    const seen = new Set<string>();
    for (const link of links ?? []) {
      const other =
        key(link.from) === key(out.table)
          ? link.to
          : key(link.to) === key(out.table)
            ? link.from
            : undefined;
      if (other === undefined) continue;
      for (const activity of tablesOf.get(key(other)) ?? [])
        if (!seen.has(`${activity} ${key(other)}`)) {
          seen.add(`${activity} ${key(other)}`);
          out.joined.push({ activity, table: other });
        }
    }
  }
  const outside = [...byTable.values()].sort((x, y) => compareStrings(x.table, y.table));
  return { controller: ropa.controller, dpo: ropa.dpo, activities, outside, renamed };
}

/** A table by its last name, whatever schema stands before it and however it is written. */
const key = (table: string): string =>
  (table.split('.').pop() ?? table).replace(/["`[\]]/g, '').toLowerCase();

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

// ---------------------------------------------------------------------------
// Snapshots

/** What an answer was given on. Kept in the file of answers, so a reviewer sees it in the diff. */
export interface FactsSnapshot {
  id: number;
  on: string;
  purposes: string[];
  legalBasis: string[];
  subjects: string[];
  /** Field id to its category. */
  fields: Record<string, string>;
  extraCategories: string[];
  recipients: string[];
  transfers: string[];
  retention: string;
  measures: string[];
  /** `orders.recepta -> application_log: logger`. Absent when the code was not read. */
  paths?: string[] | undefined;
  /** What the report of the code could not read. Absent when the code was not read at all. */
  pathGaps?: string[] | undefined;
  /** The conditions of Art. 9(2) the record names. Absent in a file written before they were kept. */
  specialConditions?: string[] | undefined;
}

export type SnapshotContent = Omit<FactsSnapshot, 'id' | 'on'>;

const sorted = (values: readonly string[]): string[] => [...new Set(values)].sort(compareStrings);

export const pathText = (p: FactPath): string => `${p.field} -> ${p.kind}: ${p.name}`;

export function snapshotOf(facts: ActivityFacts): SnapshotContent {
  const fields: Record<string, string> = {};
  for (const f of facts.fields) fields[f.id] = f.category;
  return {
    purposes: sorted(facts.purposes),
    legalBasis: sorted(facts.legalBasis),
    subjects: sorted(facts.subjects),
    fields,
    extraCategories: sorted(facts.extraCategories),
    recipients: sorted(facts.recipients.map((r) => r.name.trim())),
    transfers: sorted(
      facts.transfers.map((t) => `${t.country}: ${t.safeguard ?? UNNAMED_SAFEGUARD}`),
    ),
    retention: facts.retention.trim(),
    measures: sorted(facts.measures),
    ...(facts.pathsKnown
      ? { paths: sorted(facts.paths.map(pathText)), pathGaps: sorted(facts.pathGaps) }
      : {}),
    specialConditions: sorted(facts.specialConditions),
  };
}

export const sameSnapshot = (a: SnapshotContent, b: SnapshotContent): boolean =>
  JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

function ordered(s: SnapshotContent): unknown {
  return [
    s.purposes,
    s.legalBasis,
    s.subjects,
    Object.entries(s.fields).sort(([a], [b]) => compareStrings(a, b)),
    s.extraCategories,
    s.recipients,
    s.transfers,
    s.retention,
    s.measures,
    s.paths ?? null,
    s.pathGaps ?? null,
    s.specialConditions ?? null,
  ];
}

// ---------------------------------------------------------------------------
// Changes

export type TextPart =
  | 'purposes'
  | 'legalBasis'
  | 'subjects'
  | 'retention'
  | 'measures'
  | 'extraCategories'
  | 'specialConditions'
  | 'pathGaps';
export type ListPart = 'recipient' | 'transfer' | 'path';

export type FactChange =
  | {
      topic: 'field';
      kind: 'added' | 'removed';
      field: string;
      category: string;
      /** The activity had no field of this category before, or has none left. */
      categoryEdge: boolean;
      /** The same for the table. */
      tableEdge: boolean;
      /** For a removed field: the activities that hold it now. */
      movedTo?: string[] | undefined;
    }
  | { topic: 'field'; kind: 'recategorised'; field: string; category: string; from: string }
  /** A table with the same columns under another name. It makes no answer older. */
  | { topic: 'rename'; from: string; to: string }
  | { topic: ListPart; kind: 'added' | 'removed'; name: string }
  | { topic: TextPart; before: string[]; after: string[] }
  /** The earlier answers knew the ways in the code and this run does not. */
  | { topic: 'paths-unknown' };

const tableOf = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('.')));
const columnOf = (id: string): string => id.slice(id.lastIndexOf('.') + 1);

export interface DiffContext {
  /** Old field id to its id of today, where a person said so in the data map. */
  renamed?: Readonly<Record<string, string>> | undefined;
  /** Which activities hold a field today. */
  holders?: ((field: string) => string[]) | undefined;
  /** The id of the activity that is compared. */
  self?: string | undefined;
}

/**
 * Tables that left and tables that came with the same columns: a table under another name. A release
 * often renames a table and adds a column to it, so at least half of the columns of both have to agree
 * in name and category, two of them or all. When two tables could be meant, none is: the columns then
 * show up as removed and added, which asks more and hides nothing.
 */
function renamedTables(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
): Map<string, string> {
  const shape = (fields: Readonly<Record<string, string>>): Map<string, Set<string>> => {
    const byTable = new Map<string, Set<string>>();
    for (const [id, category] of Object.entries(fields)) {
      const columns = byTable.get(tableOf(id)) ?? new Set<string>();
      columns.add(`${columnOf(id)}:${category}`);
      byTable.set(tableOf(id), columns);
    }
    return byTable;
  };
  const was = shape(before);
  const is = shape(after);
  const alike = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
    const shared = [...a].filter((c) => b.has(c)).length;
    const larger = Math.max(a.size, b.size);
    return shared * 2 >= larger && (shared >= 2 || shared === larger);
  };
  const gone = [...was].filter(([t]) => !is.has(t));
  const came = [...is].filter(([t]) => !was.has(t));
  const out = new Map<string, string>();
  for (const [oldTable, oldColumns] of gone) {
    const candidates = came.filter(([, columns]) => alike(oldColumns, columns));
    const [only] = candidates;
    if (candidates.length !== 1 || only === undefined) continue;
    // the new table must not look like another table that left as well
    if (gone.filter(([, columns]) => alike(columns, only[1])).length === 1)
      out.set(oldTable, only[0]);
  }
  return out;
}

/** What is different between the facts an answer was given on and the facts of today. */
export function diffFacts(
  before: SnapshotContent,
  after: SnapshotContent,
  context: DiffContext = {},
): FactChange[] {
  const changes: FactChange[] = [];
  const tables = renamedTables(before.fields, after.fields);
  const was: Record<string, string> = {};
  for (const [id, category] of Object.entries(before.fields)) {
    const table = tables.get(tableOf(id));
    const byPerson = context.renamed?.[id];
    const now =
      byPerson !== undefined && Object.hasOwn(after.fields, byPerson)
        ? byPerson
        : table !== undefined
          ? `${table}.${columnOf(id)}`
          : id;
    was[now] = category;
  }
  for (const [from, to] of tables) changes.push({ topic: 'rename', from, to });

  const categories = (fields: Readonly<Record<string, string>>) => new Set(Object.values(fields));
  const tablesIn = (fields: Readonly<Record<string, string>>) =>
    new Set(Object.keys(fields).map(tableOf));
  const [catWas, catIs, tabWas, tabIs] = [
    categories(was),
    categories(after.fields),
    tablesIn(was),
    tablesIn(after.fields),
  ];
  for (const [field, category] of Object.entries(after.fields).sort(([a], [b]) =>
    compareStrings(a, b),
  )) {
    if (!Object.hasOwn(was, field))
      changes.push({
        topic: 'field',
        kind: 'added',
        field,
        category,
        categoryEdge: !catWas.has(category),
        tableEdge: !tabWas.has(tableOf(field)),
      });
    else if (was[field] !== category)
      changes.push({
        topic: 'field',
        kind: 'recategorised',
        field,
        category,
        from: was[field] ?? '',
      });
  }
  for (const [field, category] of Object.entries(was).sort(([a], [b]) => compareStrings(a, b))) {
    if (Object.hasOwn(after.fields, field)) continue;
    const movedTo = (context.holders?.(field) ?? []).filter((id) => id !== context.self);
    changes.push({
      topic: 'field',
      kind: 'removed',
      field,
      category,
      categoryEdge: !catIs.has(category),
      tableEdge: !tabIs.has(tableOf(field)),
      ...(movedTo.length > 0 ? { movedTo } : {}),
    });
  }

  const lists: [ListPart, readonly string[], readonly string[]][] = [
    ['recipient', before.recipients, after.recipients],
    ['transfer', before.transfers, after.transfers],
  ];
  if (before.paths !== undefined && after.paths !== undefined)
    lists.push(['path', before.paths, after.paths]);
  else if (before.paths !== undefined) changes.push({ topic: 'paths-unknown' });
  for (const [topic, old, now] of lists) {
    const key = (v: string): string => v.trim().toLowerCase();
    const oldKeys = new Set(old.map(key));
    const nowKeys = new Set(now.map(key));
    for (const name of now)
      if (!oldKeys.has(key(name))) changes.push({ topic, kind: 'added', name });
    for (const name of old)
      if (!nowKeys.has(key(name))) changes.push({ topic, kind: 'removed', name });
  }
  const texts: [TextPart, string[], string[]][] = [
    ['purposes', before.purposes, after.purposes],
    ['legalBasis', before.legalBasis, after.legalBasis],
    ['subjects', before.subjects, after.subjects],
    ['retention', [before.retention], [after.retention]],
    ['measures', before.measures, after.measures],
    ['extraCategories', before.extraCategories, after.extraCategories],
  ];
  // a file written before these were kept says nothing about them: no change is claimed
  if (before.specialConditions !== undefined && after.specialConditions !== undefined)
    texts.push(['specialConditions', before.specialConditions, after.specialConditions]);
  if (before.pathGaps !== undefined && after.pathGaps !== undefined)
    texts.push(['pathGaps', before.pathGaps, after.pathGaps]);
  for (const [topic, old, now] of texts)
    if (JSON.stringify(old) !== JSON.stringify(now))
      changes.push({ topic, before: old, after: now });
  return changes;
}

// ---------------------------------------------------------------------------
// What an answer depends on

export interface Need {
  /** `all`: every field. `categories`: only a category or a table that comes or goes. A list: fields of these categories. */
  fields?: 'all' | 'categories' | readonly string[] | undefined;
  /** A table that comes or goes. */
  tables?: boolean | undefined;
  parts?: readonly (TextPart | ListPart)[] | undefined;
}

export function touches(change: FactChange, need: Need): boolean {
  if (change.topic === 'rename' || change.topic === 'paths-unknown') return false;
  if (change.topic !== 'field') return need.parts?.includes(change.topic) ?? false;
  if (need.tables === true && change.kind !== 'recategorised' && change.tableEdge) return true;
  if (need.fields === undefined) return false;
  if (need.fields === 'all') return true;
  if (need.fields === 'categories') return change.kind === 'recategorised' || change.categoryEdge;
  return (
    need.fields.includes(change.category) ||
    (change.kind === 'recategorised' && need.fields.includes(change.from))
  );
}

const TEXT_PART_PL: Readonly<Record<TextPart, string>> = {
  purposes: 'cele przetwarzania',
  legalBasis: 'podstawa prawna',
  subjects: 'kategorie osób',
  retention: 'okres przechowywania',
  measures: 'środki bezpieczeństwa w rejestrze',
  extraCategories: 'kategorie danych spoza schematów',
  specialConditions: 'przesłanka z art. 9 ust. 2 RODO',
  pathGaps: 'miejsca w kodzie, których raport dróg danych nie przeczytał',
};

const cat = (category: string): string => dataCategoryLabel('pl', category);
const quoted = (values: readonly string[]): string =>
  values.length === 0 ? 'nic' : values.map((v) => `„${v}”`).join(', ');

/** One change in the words of the person who answers for the data. */
export function describeChange(change: FactChange): string {
  switch (change.topic) {
    case 'field':
      if (change.kind === 'recategorised')
        return `kolumna ${change.field} ma inną kategorię: była „${cat(change.from)}”, jest „${cat(change.category)}”`;
      if (change.kind === 'added')
        return change.categoryEdge
          ? `nowa kolumna ${change.field} wnosi kategorię danych, której ta czynność nie miała: „${cat(change.category)}”`
          : `nowa kolumna ${change.field} w kategorii, która już tu była: „${cat(change.category)}”`;
      return (
        `kolumny ${change.field} („${cat(change.category)}”) nie ma już w tej czynności` +
        (change.movedTo !== undefined
          ? `; jest teraz w czynności: ${change.movedTo.join(', ')}`
          : '') +
        (change.categoryEdge ? '; była ostatnią kolumną tej kategorii' : '')
      );
    case 'rename':
      return `tabela ${change.from} nazywa się teraz ${change.to}`;
    case 'recipient':
      return change.kind === 'added'
        ? `nowy odbiorca danych: ${change.name}`
        : `odbiorcy ${change.name} nie ma już wśród odbiorców`;
    case 'transfer':
      return change.kind === 'added'
        ? `nowe przekazanie poza EOG: ${change.name}`
        : `przekazania ${change.name} już nie ma`;
    case 'path':
      return change.kind === 'added'
        ? `nowa możliwa droga danych w kodzie: ${change.name}`
        : `drogi danych ${change.name} nie ma już w kodzie`;
    case 'paths-unknown':
      return 'wcześniej odpowiedzi uwzględniały drogi danych w kodzie, a teraz nie podano raportu `stonekeep flows`; dróg nie porównano';
    case 'pathGaps':
      return `zmieniło się to, czego raport dróg danych nie przeczytał. Było: ${quoted(change.before)}; jest: ${quoted(change.after)}`;
    default:
      return `zmieniono w rejestrze: ${TEXT_PART_PL[change.topic]}. Było: ${quoted(change.before)}; jest: ${quoted(change.after)}`;
  }
}
