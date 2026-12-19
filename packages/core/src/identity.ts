/**
 * Which field is meant. A field is told apart by organisation, project, data source, schema, table
 * and column. Organisation and project hold for a whole map and stand in its head; the others are
 * part of every field. `auth.users.email` and `app.users.email` are two fields with two decisions.
 *
 * The id is the text people write in decisions. The default schema is left out of it, so most
 * projects keep the ids they have; it is written only where another schema has a table of the same
 * name. A shorter name (`users.email`) is understood as long as it can mean one field only.
 */
import type { DataMap, DataMapField } from './types.js';

export interface FieldIdentity {
  id: string;
  entity: string;
  field: string;
  schema?: string | undefined;
  dataSource?: string | undefined;
}
type Place = Omit<FieldIdentity, 'id'>;

/** What a database takes when nobody names a schema. */
const DEFAULT_SCHEMAS = new Set(['public', 'dbo', 'main']);
const schemaOf = (f: Place): string | undefined =>
  f.schema === undefined || DEFAULT_SCHEMAS.has(f.schema.toLowerCase()) ? undefined : f.schema;

const short = (f: Place): string => `${f.entity}.${f.field}`;
const from = (f: Place, name: string): string =>
  f.dataSource === undefined ? name : `${f.dataSource}/${name}`;

/** The same text for the same field, whatever its id looks like. */
export const identityKey = (f: Place): string =>
  JSON.stringify([f.dataSource ?? null, schemaOf(f) ?? null, f.entity, f.field]);

/** The table of a field as its id names it: `app.users`. */
export const tableId = (f: FieldIdentity): string =>
  f.id.endsWith(`.${f.field}`) ? f.id.slice(0, -f.field.length - 1) : f.entity;

/** Ids of the fields of one scan, in the order given. */
export function identify<T extends Place>(fields: readonly T[]): string[] {
  const schemas = new Map<string, Set<string | undefined>>();
  const table = (f: Place): string => JSON.stringify([f.dataSource ?? null, f.entity]);
  for (const f of fields) {
    const known = schemas.get(table(f)) ?? new Set();
    schemas.set(table(f), known.add(schemaOf(f)));
  }
  return fields.map((f) => {
    const schema = schemaOf(f) ?? ((schemas.get(table(f))?.size ?? 0) > 1 ? 'public' : undefined);
    return from(f, schema === undefined ? short(f) : `${schema}.${short(f)}`);
  });
}

/** Every way to write one field, from the full id to `table.column`. */
function namesOf(f: FieldIdentity): string[] {
  const full = `${schemaOf(f) ?? 'public'}.${short(f)}`;
  const declared = f.schema === undefined ? [] : [`${f.schema}.${short(f)}`];
  const names = [full, ...declared, short(f)];
  return [f.id, ...names, ...names.map((n) => from(f, n))];
}

/** Finds the fields that a written id may mean. Several fields: nobody can tell which one. */
export function fieldFinder<T extends FieldIdentity>(
  fields: readonly T[],
): (written: string) => T[] {
  const byName = new Map<string, Map<string, T>>();
  for (const f of fields) {
    for (const name of namesOf(f)) {
      const found = byName.get(name) ?? new Map<string, T>();
      if (!found.has(identityKey(f))) found.set(identityKey(f), f);
      byName.set(name, found);
    }
  }
  return (written) => [...(byName.get(written)?.values() ?? [])];
}

/** An old id that fits several fields. It decides about none of them until a person says which. */
export interface AmbiguousId {
  where: 'map' | 'overrides';
  id: string;
  candidates: string[];
}

export function ambiguousText({ where, id, candidates }: AmbiguousId): string {
  const list = candidates.join(', ');
  const [first = ''] = candidates;
  return where === 'map'
    ? `Wpis „${id}” w mapie danych pasuje do kilku pól: ${list}. Nie wiadomo, o które chodziło, więc żadne z nich nie jest uznane za sprawdzone.`
    : `Decyzja „${id}” w stonekeep.config.json pasuje do kilku pól: ${list}. Nie działa dla żadnego z nich, dopóki nie wpiszesz pełnej nazwy, np. „${first}”.`;
}

/** The entries of a map, joined with the fields of the code. */
export function matchMap<T extends FieldIdentity>(
  map: DataMap,
  fields: readonly T[],
): { entryOf: Map<string, DataMapField>; gone: DataMapField[]; ambiguous: AmbiguousId[] } {
  const entryOf = new Map<string, DataMapField>();
  const gone: DataMapField[] = [];
  const ambiguous: AmbiguousId[] = [];
  const find = fieldFinder(fields);
  const present = new Set(fields.map(identityKey));
  for (const entry of map.fields) {
    // Version 1 did not know schemas, so its entry may mean a field of any of them.
    const keys =
      map.version === 1
        ? find(entry.id).map(identityKey)
        : [identityKey(entry)].filter((key) => present.has(key));
    const [key, ...more] = keys;
    if (key === undefined) gone.push(entry);
    else if (more.length === 0) entryOf.set(key, entry);
    else
      ambiguous.push({ where: 'map', id: entry.id, candidates: find(entry.id).map((f) => f.id) });
  }
  return { entryOf, gone, ambiguous };
}
