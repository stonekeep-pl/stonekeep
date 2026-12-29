/**
 * The names and types of the fields of a collection, from a sample of its documents. Values are read by
 * the program, because a document cannot be asked for its names alone, and never leave this file: what
 * comes out is names, words from a fixed list of types, and counts.
 */
import { printable } from '../review-types.js';
import { judgeTable, type Judging } from '../scanner.js';
import { isPlainObject, typeOf } from './bson.js';
import {
  isTimeLimit,
  sanitizeMongoError,
  type CollectionInfo,
  type Doc,
  type MongoDb,
} from './driver.js';

export type CollectionKind = 'collection' | 'capped' | 'view' | 'timeseries' | 'system';

export const kindOf = (info: CollectionInfo): CollectionKind =>
  info.name.startsWith('system.')
    ? 'system'
    : info.type === 'view'
      ? 'view'
      : info.type === 'timeseries'
        ? 'timeseries'
        : info.options?.['capped'] === true
          ? 'capped'
          : 'collection';

export interface SampledField {
  /** `adres.ulica`; elements of an array are `pozycje[]`, keys that are data are `*`. */
  path: string;
  /** Sorted words of `typeOf`. More than one: the documents do not agree. */
  types: string[];
  /** In how many of the sampled documents the field stood. */
  seen: number;
}

export interface FieldsOfSample {
  sampled: number;
  fields: SampledField[];
  /** Places where the keys of an object are data (an e-mail, a number, an id), with how many such keys. */
  dynamicKeys: { under: string; keys: number }[];
  /** True: there were more fields or deeper ones than are listed. */
  cut: boolean;
}

const MAX_DEPTH = 12;
const MAX_FIELDS = 2000;
/** From this many different keys under one object on, keys that are nearly all rare are data. */
const MANY_KEYS = 20;

/**
 * A key that is a name somebody chose for a field. An e-mail, a number, an id, a text with spaces or a
 * long run of digits is a value used as a key, and is never printed.
 */
const FIELD_NAME = /^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u;
/**
 * Five digits in a row, an id in hexadecimal digits, or letters and digits by turns (`tok_Zx9Qw7Lk2M`): a
 * token or a code. `adres2`, `sha256sum` and `oauth2Token` have one such turn and stay names.
 */
const LOOKS_LIKE_VALUE =
  /\d{5}|^[0-9a-f]{24}$|^[0-9a-f]{8}-[0-9a-f]{4}-|^[0-9a-f]{32,}$|\d\p{L}.*\d\p{L}|\d\P{N}+\d+\P{N}+\d/iu;
export const isFieldName = (key: string): boolean =>
  FIELD_NAME.test(key) && !LOOKS_LIKE_VALUE.test(key);

interface Node {
  types: Set<string>;
  seen: number;
  children: Map<string, Node>;
  elements?: Node;
  /** What stands under keys that are data. */
  any?: Node;
  dataKeys: Set<string>;
}
const node = (): Node => ({ types: new Set(), seen: 0, children: new Map(), dataKeys: new Set() });

function merge(into: Node, from: Node, sampled: number): void {
  for (const t of from.types) into.types.add(t);
  into.seen = Math.min(sampled, into.seen + from.seen);
  for (const k of from.dataKeys) into.dataKeys.add(k);
  for (const [name, child] of from.children) {
    const mine = into.children.get(name);
    if (mine) merge(mine, child, sampled);
    else into.children.set(name, child);
  }
  for (const part of ['elements', 'any'] as const) {
    const theirs = from[part];
    if (!theirs) continue;
    const mine = into[part];
    if (mine) merge(mine, theirs, sampled);
    else into[part] = theirs;
  }
}

/** The fields of some documents. Pure: the reading of the database is in `sampleCollection`. */
export function fieldsOf(docs: Iterable<Doc>): FieldsOfSample {
  const root = node();
  let sampled = 0;
  let cut = false;
  let count = 0;
  for (const doc of docs) {
    sampled++;
    const met = new Set<Node>();
    const visit = (value: unknown, at: Node, depth: number): void => {
      at.types.add(typeOf(value));
      if (!met.has(at)) {
        met.add(at);
        at.seen++;
      }
      if (depth >= MAX_DEPTH) {
        cut ||= Array.isArray(value) || isPlainObject(value);
        return;
      }
      if (Array.isArray(value)) {
        for (const element of value as unknown[])
          visit(element, (at.elements ??= node()), depth + 1);
      } else if (isPlainObject(value)) {
        for (const [key, inner] of Object.entries(value)) {
          let child: Node | undefined;
          if (isFieldName(key)) {
            child = at.children.get(key);
            if (!child) {
              if (count >= MAX_FIELDS) {
                cut = true;
                continue;
              }
              count++;
              at.children.set(key, (child = node()));
            }
          } else {
            at.dataKeys.add(key);
            child = at.any ??= node();
          }
          visit(inner, child, depth + 1);
        }
      }
    };
    visit(doc, root, 0);
  }

  // Many keys that each stand in a document or two: names of people, dates, codes used as keys.
  const rare = Math.max(1, Math.floor(sampled * 0.02));
  const settle = (at: Node): void => {
    if (at.children.size >= MANY_KEYS) {
      const few = [...at.children.values()].filter((c) => c.seen <= rare).length;
      if (few >= at.children.size * 0.8) {
        const any = (at.any ??= node());
        for (const [name, child] of at.children) {
          at.dataKeys.add(name);
          merge(any, child, sampled);
        }
        at.children.clear();
      }
    }
    for (const child of at.children.values()) settle(child);
    if (at.elements) settle(at.elements);
    if (at.any) settle(at.any);
  };
  settle(root);

  const fields: SampledField[] = [];
  const dynamicKeys: FieldsOfSample['dynamicKeys'] = [];
  const list = (at: Node, path: string): void => {
    if (path !== '')
      fields.push({ path: printable(path), types: [...at.types].sort(), seen: at.seen });
    if (at.dataKeys.size > 0)
      dynamicKeys.push({
        under: path === '' ? '(dokument)' : printable(path),
        keys: at.dataKeys.size,
      });
    for (const [name, child] of [...at.children].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      list(child, path === '' ? name : `${path}.${name}`);
    if (at.elements) list(at.elements, `${path}[]`);
    if (at.any) list(at.any, path === '' ? '*' : `${path}.*`);
  };
  list(root, '');
  return { sampled, fields, dynamicKeys, cut };
}

export interface CollectionSample extends FieldsOfSample {
  collection: string;
  kind: CollectionKind;
  /** What the server says the collection holds; `null` where it does not say. */
  estimated: number | null;
  /** True: every document was looked at, so no field of today is missing. */
  whole: boolean;
  /** True: the server ended the reading at the time limit. The fields listed are those seen until then. */
  timeLimit: boolean;
}

/** Looks at up to `sample` documents of one collection. */
export async function sampleCollection(
  db: MongoDb,
  info: CollectionInfo,
  limits: { sample: number; timeoutMs: number },
): Promise<CollectionSample> {
  const collection = db.collection(info.name);
  const time = { maxTimeMS: limits.timeoutMs };
  let estimated: number | null = null;
  try {
    const n = await collection.estimatedDocumentCount(time);
    if (Number.isSafeInteger(n) && n >= 0) estimated = n;
  } catch {
    estimated = null; // a view has no count of its own; the sample says what it can
  }
  const docs: Doc[] = [];
  let timeLimit = false;
  // A small collection is read whole and in its own order; a big one gives documents by chance.
  const all = estimated !== null && estimated <= limits.sample;
  const cursor = all
    ? collection.find({}, { limit: limits.sample + 1, ...time })
    : collection.aggregate([{ $sample: { size: limits.sample } }], time);
  try {
    for await (const doc of cursor) {
      docs.push(doc);
      if (docs.length > limits.sample) break;
    }
  } catch (error) {
    if (!isTimeLimit(error)) throw sanitizeMongoError(error, 'reading a sample of a collection');
    timeLimit = true;
  } finally {
    await cursor.close().catch(() => undefined);
  }
  const more = docs.length > limits.sample;
  const read = fieldsOf(more ? docs.slice(0, limits.sample) : docs);
  return {
    collection: printable(info.name),
    kind: kindOf(info),
    estimated,
    // `$sample` gives fewer documents than asked for only when there are no more
    whole: !timeLimit && !more && (all || docs.length < limits.sample),
    timeLimit,
    ...read,
  };
}

const RAW_TYPE: Readonly<Record<string, string>> = {
  string: 'string',
  number: 'number',
  long: 'number',
  double: 'number',
  int: 'number',
  decimal: 'number',
  boolean: 'boolean',
  date: 'date',
  objectId: 'objectId',
  binary: 'binary',
};

export interface JudgedSample {
  /** Fields whose names say personal data, with the category of the rules. */
  personal: { path: string; category: string }[];
  /** Fields a person has to decide about: the name says neither yes nor no. */
  toDecide: { path: string; why: string }[];
}

/**
 * The same judgement as for a column of a table (`judgeTable`), by the name and type of each field. A
 * field that only holds other fields is not judged itself.
 */
export function judgeSample(
  sample: Pick<CollectionSample, 'collection' | 'fields'>,
  judging: Judging,
): JudgedSample {
  const holds = (f: SampledField): boolean => f.types.some((t) => t !== 'object' && t !== 'array');
  const columns = sample.fields
    .filter((f) => holds(f) && !f.path.endsWith('*'))
    .map((f) => {
      const type = f.types.map((t) => RAW_TYPE[t]).find((t) => t !== undefined);
      return { name: f.path.replaceAll('[]', ''), path: f.path, ...(type ? { type } : {}) };
    });
  const pathOf = new Map(columns.map((c) => [c.name, c.path]));
  const judged = judgeTable({ name: sample.collection, columns }, judging);
  return {
    personal: judged.found.map((f) => ({
      path: pathOf.get(f.column) ?? f.column,
      category: f.category,
    })),
    toDecide: judged.questions.map((f) => ({ path: pathOf.get(f.column) ?? f.column, why: f.why })),
  };
}
