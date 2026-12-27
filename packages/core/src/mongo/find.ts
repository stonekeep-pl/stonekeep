/**
 * The documents of one person: in the collection of people by her key, in the configured collections by
 * the fields that hold a value of hers, and along the configured references. Only reads.
 *
 * What it must never do, each shown by a test against the stand-in driver:
 * - take a document as hers alone when it also names somebody else: it is counted apart and asked about;
 * - find nothing in silence because a key is stored in another type or spelling: that is a question;
 * - say "that is all" while a collection outside the config looks personal, a time limit ended a
 *   reading, or a limit of documents or of depth was reached.
 */
import { StonekeepError } from '../errors.js';
import { printable } from '../review-types.js';
import type { Judging } from '../scanner.js';
import { keyOf, typeOf, valuesAt } from './bson.js';
import type { KeyType, MongoConfig } from './config.js';
import {
  isTimeLimit,
  sanitizeMongoError,
  type CollectionInfo,
  type Doc,
  type MongoDb,
  type MongoDriver,
} from './driver.js';
import { judgeSample, kindOf, sampleCollection, type CollectionKind } from './sample.js';

export type MongoQuestionKind =
  /** No document of the people collection has this key. */
  | 'subject_not_found'
  /** Several documents of the people collection have it: one person, or several? */
  | 'subject_not_unique'
  /** Documents hold her key in another type (text for an ObjectId, a number as text). Not taken. */
  | 'other_type'
  /** Documents hold her key in other letter case or with spaces around it. Not taken. */
  | 'other_spelling'
  /** Documents of hers that also name somebody else. Counted apart, not hers alone. */
  | 'shared'
  /** A collection outside the config whose field names look personal. Not searched. */
  | 'not_searched'
  /** A collection of the config that the database does not have. */
  | 'no_collection'
  /** The server ended a reading at the time limit. */
  | 'time_limit'
  /** More documents than `maxDocuments`. */
  | 'too_many'
  /** References go on deeper than `depth`. */
  | 'depth';

export interface MongoQuestion {
  kind: MongoQuestionKind;
  collection: string;
  /** The configured path the question is about. */
  path?: string;
  documents?: number;
}

export interface FoundCollection {
  collection: string;
  /** Documents that are hers and name nobody else. */
  documents: number;
  /** Documents that also name somebody else. */
  shared: number;
  /** How they were found: configured paths, and references as `from.path -> to.path`. */
  via: string[];
  retained?: true;
}

export interface NotSearched {
  collection: string;
  kind: CollectionKind;
  /** How many of its field names look personal, and how many a person has to decide about. */
  personal: number;
  toDecide: number;
}

export interface MongoFindResult {
  subjectDocuments: number;
  collections: FoundCollection[];
  questions: MongoQuestion[];
  notSearched: NotSearched[];
  /** Collections outside the config in which no field name spoke of people, by name. Not searched either. */
  noSign: string[];
  /** False whenever something of the person may be elsewhere or was not read. */
  complete: boolean;
}

/** The documents themselves, for a copy. Never printed. */
export interface MongoFound {
  result: MongoFindResult;
  /** What the server said of itself, where the caller read it. A copy names it when it is not the checked one. */
  serverVersion?: string;
  hers: Map<string, Doc[]>;
  shared: Map<string, Doc[]>;
}

export interface FindInput {
  config: MongoConfig;
  db: MongoDb;
  driver: Pick<MongoDriver, 'ObjectId'>;
  /** Her key as it was typed. */
  subject: string;
  /** Which of `subject.keys` it is. Default: the first. */
  keyField?: string | undefined;
  judging: Judging;
}

const HEX24 = /^[0-9a-f]{24}$/i;
const NUMBER = /^-?(?:0|[1-9]\d{0,14})$/;

/** The typed key in the type the config names. `undefined`: it cannot be one of that type. */
function typed(value: string, type: KeyType, driver: FindInput['driver']): unknown {
  if (type === 'string') return value;
  if (type === 'number') return NUMBER.test(value) ? Number(value) : undefined;
  return HEX24.test(value) ? new driver.ObjectId(value.toLowerCase()) : undefined;
}

/** A value of hers as it would be stored in another type. */
function retyped(value: unknown, as: KeyType, driver: FindInput['driver']): unknown {
  const now = typeOf(value);
  if (as === 'string')
    return now === 'string'
      ? value
      : now === 'objectId'
        ? (keyOf(value) ?? '').slice(2)
        : now === 'number'
          ? String(value)
          : now === 'long'
            ? // a 64-bit integer, as `bigint` or as the class of the driver: its digits
              (keyOf(value) ?? '').slice(2)
            : undefined;
  if (as === 'number')
    return now === 'number' || now === 'long'
      ? value
      : now === 'string' && NUMBER.test(value as string)
        ? Number(value)
        : undefined;
  return now === 'objectId'
    ? value
    : now === 'string' && HEX24.test(value as string)
      ? new driver.ObjectId((value as string).toLowerCase())
      : undefined;
}

/** The same values in the types they do NOT have: what a search by the right type would pass by. */
function inOtherTypes(values: readonly unknown[], driver: FindInput['driver']): unknown[] {
  const out: unknown[] = [];
  for (const value of values)
    for (const as of ['string', 'number', 'objectId'] as const) {
      const other = retyped(value, as, driver);
      if (other !== undefined && typeOf(other) !== typeOf(value)) out.push(other);
    }
  return out;
}

/** The same texts in small letters, in capitals and without spaces around them, where that is another text. */
function inOtherSpelling(values: readonly unknown[]): string[] {
  const have = new Set(values.filter((v): v is string => typeof v === 'string'));
  const out = new Set<string>();
  for (const value of have)
    for (const other of [
      value.toLowerCase(),
      value.toUpperCase(),
      value.trim(),
      value.trim().toLowerCase(),
      ` ${value}`,
      `${value} `,
    ])
      if (!have.has(other)) out.add(other);
  return [...out];
}

class Keys {
  private readonly keys = new Set<string>();
  readonly values: unknown[] = [];
  add(value: unknown): void {
    const key = keyOf(value);
    if (key === undefined || this.keys.has(key)) return;
    this.keys.add(key);
    this.values.push(value);
  }
  has(value: unknown): boolean {
    const key = keyOf(value);
    return key !== undefined && this.keys.has(key);
  }
}

const idKey = (doc: Doc): string => keyOf(doc['_id']) ?? `?:${typeOf(doc['_id'])}`;

export async function findPerson(input: FindInput): Promise<MongoFound> {
  const { config, db, driver, judging } = input;
  const time = { maxTimeMS: config.connection.timeoutMs };
  const cap = config.maxDocuments;
  const questions: MongoQuestion[] = [];
  const ask = (q: MongoQuestion): void => {
    const same = questions.find(
      (o) => o.kind === q.kind && o.collection === q.collection && o.path === q.path,
    );
    if (!same) questions.push(q);
    else if (q.documents !== undefined) same.documents = (same.documents ?? 0) + q.documents;
  };

  /** A reading that the server may end at the time limit: then it is said, and nothing is made up. */
  const within = async <T>(
    collection: string,
    what: string,
    work: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      if (!isTimeLimit(error)) throw sanitizeMongoError(error, what);
      ask({ kind: 'time_limit', collection });
      return undefined;
    }
  };
  const read = async (collection: string, filter: Doc, path?: string): Promise<Doc[]> => {
    const docs: Doc[] = [];
    await within(collection, 'the search for the documents of a person', async () => {
      const cursor = db.collection(collection).find(filter, { limit: cap + 1, ...time });
      try {
        for await (const doc of cursor) {
          docs.push(doc);
          if (docs.length > cap) break;
        }
      } finally {
        await cursor.close().catch(() => undefined);
      }
    });
    if (docs.length > cap) {
      ask({ kind: 'too_many', collection, ...(path !== undefined ? { path } : {}) });
      docs.length = cap;
    }
    return docs;
  };
  const count = async (collection: string, filter: Doc): Promise<number> =>
    (await within(collection, 'counting documents', () =>
      db.collection(collection).countDocuments(filter, time),
    )) ?? 0;
  /** Would the same key in another type or spelling have found something? Asked, never taken. */
  const probe = async (
    collection: string,
    path: string,
    values: readonly unknown[],
  ): Promise<void> => {
    const types = inOtherTypes(values, driver);
    const n = types.length === 0 ? 0 : await count(collection, { [path]: { $in: types } });
    if (n > 0) ask({ kind: 'other_type', collection, path, documents: n });
    const spellings = inOtherSpelling(values);
    const m = spellings.length === 0 ? 0 : await count(collection, { [path]: { $in: spellings } });
    if (m > 0) ask({ kind: 'other_spelling', collection, path, documents: m });
  };

  // What the database has. A collection of the config that is not there is said, not passed over.
  let infos: CollectionInfo[];
  try {
    infos = await db.listCollections({}, { nameOnly: false, ...time }).toArray();
  } catch (error) {
    throw sanitizeMongoError(error, 'listing the collections');
  }
  const there = new Map(infos.map((i) => [i.name, i]));
  const people = config.subject.collection;
  const named = new Set([
    people,
    ...Object.keys(config.collections),
    ...config.references.flatMap((r) => [r.from.collection, r.to.collection]),
  ]);
  for (const name of named) if (!there.has(name)) ask({ kind: 'no_collection', collection: name });
  const exists = (name: string): boolean => there.has(name);

  // 1. Her documents in the collection of people.
  const key =
    input.keyField === undefined
      ? config.subject.keys[0]
      : config.subject.keys.find((k) => k.field === input.keyField);
  if (!key)
    throw new StonekeepError(
      'CONFIG',
      'Tego pola nie ma wśród subject.keys w pliku konfiguracji MongoDB. Niczego nie odczytano.',
    );
  const given = typed(input.subject, key.type, driver);
  if (given === undefined)
    throw new StonekeepError(
      'CONFIG',
      `Podany klucz osoby nie jest wartością typu ${key.type}, a taki typ ma pole ${printable(key.field)} w pliku konfiguracji MongoDB. Niczego nie odczytano.`,
    );

  const hers = new Map<string, Map<string, Doc>>();
  const shared = new Map<string, Map<string, Doc>>();
  const via = new Map<string, Set<string>>();
  const put = (into: Map<string, Map<string, Doc>>, collection: string, doc: Doc): boolean => {
    const docs = into.get(collection) ?? new Map<string, Doc>();
    into.set(collection, docs);
    const id = idKey(doc);
    if (docs.has(id)) return false;
    docs.set(id, doc);
    return true;
  };
  const found = (collection: string, how: string): void => {
    via.set(collection, (via.get(collection) ?? new Set()).add(how));
  };

  const subjects = exists(people) ? await read(people, { [key.field]: given }, key.field) : [];
  // Several documents with one key may be several people: none of them is taken as her, and nothing is
  // found through their other fields. Only the typed key itself is searched for.
  const one = subjects.length === 1;
  for (const doc of subjects) put(one ? hers : shared, people, doc);
  if (subjects.length > 0) found(people, key.field);
  if (subjects.length === 0)
    ask({ kind: 'subject_not_found', collection: people, path: key.field });
  if (subjects.length > 1)
    ask({
      kind: 'subject_not_unique',
      collection: people,
      path: key.field,
      documents: subjects.length,
    });
  if (exists(people)) await probe(people, key.field, [given]);

  /** Her values of one field of the people collection. The typed key counts without a document too. */
  const herValues = (field: string): Keys => {
    const keys = new Keys();
    if (field === key.field) keys.add(given);
    if (one) for (const doc of subjects) for (const value of valuesAt(doc, field)) keys.add(value);
    return keys;
  };

  // 2. Documents of the configured collections that hold a value of hers.
  for (const [collection, rules] of Object.entries(config.collections)) {
    if (!exists(collection)) continue;
    /** Per path: what of hers may stand there. Another value there is another person. */
    const allowed = new Map<string, Keys>();
    const mine: Doc[] = [];
    for (const rule of rules.person) {
      const keys = new Keys();
      for (const value of herValues(rule.equals).values) {
        const stored = rule.as === undefined ? value : retyped(value, rule.as, driver);
        if (stored !== undefined) keys.add(stored);
      }
      const before = allowed.get(rule.path);
      if (before) for (const v of keys.values) before.add(v);
      else allowed.set(rule.path, keys);
      if (keys.values.length === 0) continue;
      const docs = await read(collection, { [rule.path]: { $in: keys.values } }, rule.path);
      if (docs.length > 0) found(collection, rule.path);
      mine.push(...docs);
      await probe(collection, rule.path, keys.values);
    }
    for (const doc of mine) {
      const alsoOthers = [...allowed].some(([path, keys]) =>
        valuesAt(doc, path).some((v) => keyOf(v) !== undefined && !keys.has(v)),
      );
      put(alsoOthers ? shared : hers, collection, doc);
    }
  }
  // A document may be hers by one rule and shared by another: shared wins.
  for (const [collection, docs] of shared)
    for (const id of docs.keys()) hers.get(collection)?.delete(id);

  // 3. Along the references, from documents that are hers alone.
  let frontier = new Map<string, Doc[]>(
    [...hers].map(([collection, docs]) => [collection, [...docs.values()]]),
  );
  for (let depth = 0; frontier.size > 0; depth++) {
    const next = new Map<string, Doc[]>();
    const fresh = (collection: string, doc: Doc, how: string, alsoOthers: boolean): void => {
      if (shared.get(collection)?.has(idKey(doc)) === true) return;
      if (depth >= config.depth) {
        // not followed any further: said, where it would have brought a document that is not known yet
        if (hers.get(collection)?.has(idKey(doc)) !== true) ask({ kind: 'depth', collection });
        return;
      }
      if (alsoOthers) {
        hers.get(collection)?.delete(idKey(doc));
        put(shared, collection, doc);
        found(collection, how);
        return;
      }
      if (!put(hers, collection, doc)) return;
      found(collection, how);
      next.set(collection, [...(next.get(collection) ?? []), doc]);
    };
    for (const ref of config.references) {
      const how = `${ref.from.collection}.${ref.from.path} -> ${ref.to.collection}.${ref.to.path}`;
      if (!exists(ref.from.collection) || !exists(ref.to.collection)) continue;
      // Documents that name a document of hers belong with it.
      const named = new Keys();
      for (const doc of frontier.get(ref.to.collection) ?? [])
        for (const v of valuesAt(doc, ref.to.path)) named.add(v);
      if (named.values.length > 0) {
        {
          // all of hers in the named collection, not only the new ones: naming two of hers is not sharing
          const all = new Keys();
          for (const doc of hers.get(ref.to.collection)?.values() ?? [])
            for (const v of valuesAt(doc, ref.to.path)) all.add(v);
          const docs = await read(
            ref.from.collection,
            { [ref.from.path]: { $in: named.values } },
            ref.from.path,
          );
          for (const doc of docs)
            fresh(
              ref.from.collection,
              doc,
              how,
              valuesAt(doc, ref.from.path).some((v) => keyOf(v) !== undefined && !all.has(v)),
            );
          if (depth < config.depth) await probe(ref.from.collection, ref.from.path, named.values);
        }
      }
      // A document that a document of hers names is hers when the config says so and nobody else names it.
      if (!ref.owned) continue;
      const naming = new Keys();
      for (const doc of frontier.get(ref.from.collection) ?? [])
        for (const v of valuesAt(doc, ref.from.path)) naming.add(v);
      if (naming.values.length === 0) continue;
      const docs = await read(
        ref.to.collection,
        { [ref.to.path]: { $in: naming.values } },
        ref.to.path,
      );
      if (docs.length === 0) continue;
      // Who else names them? Every document of the naming collection that is not hers alone.
      const mine = hers.get(ref.from.collection) ?? new Map<string, Doc>();
      const byOthers = new Keys();
      const namers = await read(
        ref.from.collection,
        { [ref.from.path]: { $in: naming.values } },
        ref.from.path,
      );
      for (const namer of namers)
        if (!mine.has(idKey(namer)))
          for (const v of valuesAt(namer, ref.from.path)) byOthers.add(v);
      for (const doc of docs)
        fresh(
          ref.to.collection,
          doc,
          how,
          valuesAt(doc, ref.to.path).some((v) => byOthers.has(v)),
        );
    }
    frontier = next;
  }

  // 4. What the config does not name. A collection that looks personal and was not searched is said.
  const notSearched: NotSearched[] = [];
  const noSign: string[] = [];
  for (const info of infos) {
    if (named.has(info.name) || Object.hasOwn(config.notPersonal, info.name)) continue;
    const kind = kindOf(info);
    if (kind === 'system') continue;
    const sample = await sampleCollection(db, info, {
      sample: Math.min(config.sample, 200),
      timeoutMs: config.connection.timeoutMs,
    });
    if (sample.timeLimit) ask({ kind: 'time_limit', collection: sample.collection });
    const judged = judgeSample(sample, judging);
    if (judged.personal.length > 0 || judged.toDecide.length > 0 || sample.timeLimit) {
      notSearched.push({
        collection: sample.collection,
        kind,
        personal: judged.personal.length,
        toDecide: judged.toDecide.length,
      });
      ask({ kind: 'not_searched', collection: sample.collection });
    } else noSign.push(sample.collection);
  }

  const collections: FoundCollection[] = [];
  for (const collection of new Set([...hers.keys(), ...shared.keys()])) {
    const alone = hers.get(collection)?.size ?? 0;
    const withOthers = shared.get(collection)?.size ?? 0;
    if (alone + withOthers === 0) continue;
    if (withOthers > 0) ask({ kind: 'shared', collection, documents: withOthers });
    collections.push({
      collection: printable(collection),
      documents: alone,
      shared: withOthers,
      via: [...(via.get(collection) ?? [])].map(printable).sort(),
      ...(config.collections[collection]?.retain ? { retained: true as const } : {}),
    });
  }
  collections.sort((a, b) =>
    a.collection < b.collection ? -1 : a.collection > b.collection ? 1 : 0,
  );
  const out = (docs: Map<string, Map<string, Doc>>): Map<string, Doc[]> =>
    new Map(
      [...docs]
        .filter(([, d]) => d.size > 0)
        .map(([collection, d]) => [collection, [...d.values()]]),
    );
  return {
    result: {
      subjectDocuments: hers.get(people)?.size ?? 0,
      collections,
      questions: questions.map((q) => ({
        ...q,
        collection: printable(q.collection),
        ...(q.path !== undefined ? { path: printable(q.path) } : {}),
      })),
      notSearched,
      noSign: noSign.sort(),
      // A person nobody has, and documents that were read and counted apart, leave nothing unread.
      // Every other question means that something of hers may be where this search did not look.
      complete: questions.every((q) => q.kind === 'subject_not_found' || q.kind === 'shared'),
    },
    hers: out(hers),
    shared: out(shared),
  };
}
