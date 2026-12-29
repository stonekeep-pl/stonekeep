/**
 * Property files of dbt (`schema.yml`, `models/**.yml`): the columns that a project documents for its models,
 * sources, seeds, snapshots and analyses.
 *
 * Such a file says what its author wrote down, not what the warehouse has: a model may have columns that no
 * file lists. A model or a table of a source without `columns` is passed to `skipped` with its line, because its
 * columns are in the SQL of the model or in the database, and neither is read here. A column that a later
 * version of a model adds belongs to the model. Jinja inside a name is not rendered: such a name is said and
 * not listed.
 */
import {
  LineCounter,
  isMap,
  isScalar,
  isSeq,
  parseAllDocuments,
  type Document,
  type YAMLMap,
} from 'yaml';
import { TimeUp, tick } from '../time-limit.js';
import { withComment, type NotChecked, type SchemaField } from '../types.js';
import type { SourceFile } from './sql.js';

const KINDS = ['models', 'seeds', 'snapshots', 'analyses'] as const;
/** A list of dbt at the start of a line, and a name below it. Without both no document is one of dbt. */
const MARKS = /^(?:models|sources|seeds|snapshots|analyses)[ \t]*:/m;
export const mayBeDbt = (text: string): boolean => MARKS.test(text) && /\bname[ \t]*:/.test(text);

const text = (map: YAMLMap, key: string): string | undefined => {
  const v = map.get(key, true);
  return isScalar(v) && typeof v.value === 'string' && v.value.length > 0 ? v.value : undefined;
};
const maps = (map: YAMLMap, key: string): YAMLMap[] => {
  const v = map.get(key, true);
  return isSeq(v) ? v.items.filter((i): i is YAMLMap => isMap(i)) : [];
};

export function parseDbt(
  file: SourceFile,
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SchemaField[] {
  if (!mayBeDbt(file.content)) return [];
  const lines = new LineCounter();
  let docs: Document.Parsed[];
  try {
    const parsed = parseAllDocuments(file.content, { lineCounter: lines, uniqueKeys: false });
    docs = Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error instanceof TimeUp) throw error;
    return [];
  }
  const out: SchemaField[] = [];
  const listed = new Set<string>();
  const lineOf = (node: unknown): number => {
    const range = (node as { range?: [number, number, number] } | null)?.range;
    return Math.max(1, lines.linePos(range ? range[0] : 0).line);
  };
  for (const doc of docs) {
    const root = doc.contents;
    if (!isMap(root)) continue;
    const named = [
      ...KINDS.flatMap((kind) => maps(root, kind)),
      ...maps(root, 'sources').flatMap((source) => maps(source, 'tables')),
    ];
    // a list called `models` in a file of another tool: no entry of it has a name
    if (!named.some((entry) => text(entry, 'name') !== undefined)) continue;
    if (doc.errors.length > 0) {
      report(`Could not parse ${file.path}: it has syntax errors, so its columns were not read`);
      continue;
    }

    const columns = (
      owner: YAMLMap,
      entity: string,
      extra: Pick<SchemaField, 'schema' | 'tableName'>,
    ): number => {
      let found = 0;
      for (const column of maps(owner, 'columns')) {
        tick();
        const name = text(column, 'name');
        if (name === undefined) continue; // `- include: all` of a version
        if (/\{[{%]/.test(name)) {
          skipped({
            file: file.path,
            line: lineOf(column),
            kind: 'line',
            name: entity,
            what: `a column of "${entity}" whose name dbt makes from a template`,
          });
          continue;
        }
        found++;
        const key = `${extra.schema ?? ''}\n${entity}\n${name}`;
        if (listed.has(key)) continue;
        listed.add(key);
        const field: SchemaField = {
          entity,
          field: name,
          source: 'dbt',
          location: { file: file.path, line: lineOf(column.get('name', true)) },
          ...(extra.schema !== undefined ? { schema: extra.schema } : {}),
          ...(extra.tableName !== undefined ? { tableName: extra.tableName } : {}),
        };
        const type = text(column, 'data_type');
        if (type !== undefined) field.rawType = type;
        out.push(withComment(field, text(column, 'description')));
      }
      return found;
    };
    const entry = (
      owner: YAMLMap,
      what: string,
      extra: Pick<SchemaField, 'schema' | 'tableName'> = {},
    ): void => {
      const name = text(owner, 'name');
      if (name === undefined) return;
      if (/\{[{%]/.test(name)) {
        skipped({
          file: file.path,
          line: lineOf(owner),
          kind: 'line',
          what: `a ${what} of dbt whose name is made from a template; its columns were not read`,
        });
        return;
      }
      let found = columns(owner, name, extra);
      for (const version of maps(owner, 'versions')) found += columns(version, name, extra);
      if (found === 0)
        skipped({
          file: file.path,
          line: lineOf(owner),
          kind: 'reference',
          name,
          what: `the ${what} "${name}" of dbt: this file lists no columns of it, so they were not read`,
        });
    };
    for (const kind of KINDS)
      for (const owner of maps(root, kind))
        entry(owner, kind === 'analyses' ? 'analysis' : kind.slice(0, -1));
    for (const source of maps(root, 'sources')) {
      const schema = text(source, 'schema') ?? text(source, 'name');
      for (const table of maps(source, 'tables')) {
        const identifier = text(table, 'identifier');
        entry(table, 'source table', {
          ...(schema !== undefined && !/\{[{%]/.test(schema) ? { schema } : {}),
          ...(identifier !== undefined && !/\{[{%]/.test(identifier)
            ? { tableName: identifier }
            : {}),
        });
      }
    }
  }
  return out;
}
