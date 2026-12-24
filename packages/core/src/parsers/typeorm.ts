import { LineIndex, findMatching, maskCodeComments, splitTopLevel } from '../text.js';
import { withComment, type NotChecked, type SchemaField } from '../types.js';
import type { SourceFile } from './sql.js';

const COLUMN_DECORATORS =
  'Column|PrimaryColumn|PrimaryGeneratedColumn|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn|ObjectIdColumn|ViewColumn';
const CLASS =
  /\bclass\s+([\p{L}_$][\p{L}\p{N}_$]*)(?:\s*<[^{;]*?>)?(?:\s+extends\s+([\p{L}_$][\p{L}\p{N}_$.]*)(\s*\()?)?[^{;]{0,2000}\{/gu;
const ENTITY =
  /@(?:Entity|ChildEntity|ViewEntity)\s*\(\s*(?:\{[^}]*?\bname\s*:\s*)?(?:['"`]([^'"`]+)['"`])?/g;
/** `@Entity({ schema: 'auth' })`, `@Entity('users', { schema: 'auth' })` */
const SCHEMA_OPTION =
  /^@\w+\s*\(\s*(?:['"`][^'"`]*['"`]\s*,\s*)?\{[^}]*?\bschema\s*:\s*['"`]([^'"`]+)['"`]/;
const ENTITY_SCHEMA = /\bnew\s+EntitySchema\s*(?:<[^()]*>)?\s*\(\s*\{/g;
const COMMENT_OPTION = /\bcomment\s*:\s*(['"`])((?:(?!\1).)*)\1/;
/** Base classes of the library itself hold no column. */
const LIBRARY_BASES = new Set(['BaseEntity', 'EntitySchema', 'Object']);
const COLUMN_DECORATOR = new RegExp(String.raw`@(${COLUMN_DECORATORS})\s*\(`, 'g');
const LOOKS_LIKE = new RegExp(
  String.raw`@(?:Entity|ViewEntity|ChildEntity|${COLUMN_DECORATORS})\s*\(|\bnew\s+EntitySchema\b`,
);
const OTHER_DECORATOR = /\s*@[\w.]+\s*/y;
const PROPERTY =
  /\s*(?:(?:public|private|protected|readonly|declare|override|static|accessor)\s+)*([\p{L}_$][\p{L}\p{N}_$]*)\s*[!?]?\s*(?::\s*([^;=\n]+))?/uy;
const NAME_OPTION = /\bname\s*:\s*['"`]([^'"`]+)['"`]/;
const TYPE_OPTION = /\btype\s*:\s*['"`]([^'"`]+)['"`]/;
const POSITIONAL_TYPE = /^\s*['"`]([^'"`]+)['"`]/;
const LENGTH_OPTION = /\blength\s*:\s*['"`]?(\d+)/;
const ARRAY_OPTION = /\barray\s*:\s*true\b/;
/** `{ type: 'varchar', length: 11, array: true }` as the database gets it. */
const withLength = (field: SchemaField, options: string): void => {
  const length = LENGTH_OPTION.exec(options)?.[1];
  if (length !== undefined && field.rawType !== undefined)
    field.fullType = `${field.rawType}(${length})`;
  const type = field.fullType ?? field.rawType;
  if (ARRAY_OPTION.test(options) && type !== undefined && !/\[\s*\]$/.test(type))
    field.fullType = `${type}[]`;
};

/**
 * Quick pre-filter so we only parse files that declare TypeORM entities or columns. A base or
 * embedded class has `@Column` fields but no `@Entity`, and its columns end up in real tables.
 */
export function looksLikeTypeOrm(content: string): boolean {
  return LOOKS_LIKE.test(content);
}

/** Class names and what they extend, from files without any column. */
export function classHeads(content: string): [name: string, base: string | undefined][] {
  return [...content.matchAll(CLASS)].flatMap((m) => (m[1] ? [[m[1], m[2]]] : []));
}

interface ClassInfo {
  name: string;
  base: string | undefined;
  isEntity: boolean;
  table: string | undefined;
  schema: string | undefined;
  at: { file: string; line: number };
  fields: SchemaField[];
}

/** `User` in `apps/a` extends the `Person` that lies nearest to it. */
function nearest(found: readonly ClassInfo[], file: string): ClassInfo | undefined {
  const shared = (other: string): number => {
    const [a, b] = [file.split('/'), other.split('/')];
    let n = 0;
    while (n < a.length && a[n] === b[n]) n++;
    return n;
  };
  return [...found].sort((x, y) => shared(y.at.file) - shared(x.at.file))[0];
}

/**
 * An entity also has the columns of its base classes, whatever file they are in. The base class
 * keeps its own entry. A base class that no file defines is said: its columns are unknown.
 */
function inherit(
  classes: readonly ClassInfo[],
  plain: ReadonlyMap<string, string | undefined>,
  skipped: (what: NotChecked) => void,
): SchemaField[] {
  const byName = new Map<string, ClassInfo[]>();
  for (const c of classes) byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
  return classes.flatMap((cls) => {
    const own = new Set(cls.fields.map((f) => f.field));
    const fields = [...cls.fields];
    const seen = new Set([cls.name]);
    let base = cls.base;
    let from = cls.at.file;
    while (cls.isEntity && base !== undefined && !LIBRARY_BASES.has(base) && !seen.has(base)) {
      seen.add(base);
      const parent = nearest(byName.get(base) ?? [], from);
      if (!parent && !plain.has(base)) {
        skipped({
          ...cls.at,
          kind: 'base',
          name: base,
          what: `base class "${base}" of "${cls.name}", which no file defines`,
        });
        break;
      }
      for (const f of parent?.fields ?? []) {
        if (own.has(f.field)) continue;
        own.add(f.field);
        fields.push(withComment({ ...f, entity: cls.name }, f.comment));
      }
      from = parent?.at.file ?? from;
      base = parent ? parent.base : plain.get(base);
    }
    if (cls.table !== undefined && cls.table !== cls.name)
      for (const f of fields) f.tableName = cls.table;
    if (cls.schema !== undefined) for (const f of fields) f.schema = cls.schema;
    return fields;
  });
}

/** `new EntitySchema({ name: 'User', columns: { email: { type: 'varchar' } } })` */
function parseEntitySchemas(
  file: SourceFile,
  text: string,
  lines: LineIndex,
  skipped: (what: NotChecked) => void,
): SchemaField[] {
  const out: SchemaField[] = [];
  const entries = (open: number): Map<string, { text: string; offset: number }> => {
    const close = findMatching(text, open);
    const found = new Map<string, { text: string; offset: number }>();
    for (const item of splitTopLevel(text.slice(open + 1, close), ',', open + 1)) {
      const m = /^(['"]?)([\p{L}_$][\p{L}\p{N}_$]*)\1\s*:\s*/u.exec(item.text);
      if (m?.[2])
        found.set(m[2], { text: item.text.slice(m[0].length), offset: item.offset + m[0].length });
    }
    return found;
  };
  for (const m of text.matchAll(ENTITY_SCHEMA)) {
    const at = { file: file.path, line: lines.lineAt(m.index) };
    const options = entries(m.index + m[0].length - 1);
    const entity = /^['"`]([^'"`]+)/.exec(options.get('name')?.text ?? '')?.[1];
    const columns = options.get('columns');
    if (entity === undefined || !columns?.text.startsWith('{')) {
      skipped({
        ...at,
        kind: 'statement',
        what: 'an EntitySchema whose columns are not written in place',
      });
      continue;
    }
    const table = /^['"`]([^'"`]+)/.exec(options.get('tableName')?.text ?? '')?.[1];
    const schema = /^['"`]([^'"`]+)/.exec(options.get('schema')?.text ?? '')?.[1];
    for (const [name, column] of entries(columns.offset)) {
      const field: SchemaField = {
        entity,
        field: name,
        source: 'typeorm',
        location: { file: file.path, line: lines.lineAt(column.offset) },
      };
      const columnName = NAME_OPTION.exec(column.text)?.[1];
      if (columnName !== undefined) field.columnName = columnName;
      const type =
        TYPE_OPTION.exec(column.text)?.[1] ?? /\btype\s*:\s*(\w+)/.exec(column.text)?.[1];
      if (type !== undefined) field.rawType = type;
      withLength(field, column.text);
      if (table !== undefined) field.tableName = table;
      if (schema !== undefined) field.schema = schema;
      out.push(withComment(field, COMMENT_OPTION.exec(column.text)?.[2]));
    }
  }
  return out;
}

/**
 * Parse classes that carry `@Column`-family decorators: entities, and also base and embedded
 * classes without `@Entity`, whose columns are inherited by or embedded into entities. A class with
 * such decorators but without its closing brace is passed to `report`.
 */
export function parseTypeOrm(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
  plain: ReadonlyMap<string, string | undefined> = new Map(),
): SchemaField[] {
  const classes: ClassInfo[] = [];
  const schemas: SchemaField[] = [];
  for (const file of files) {
    const text = maskCodeComments(file.content);
    const lines = new LineIndex(file.content);
    const at = (offset: number) => ({ file: file.path, line: lines.lineAt(offset) });
    for (const f of parseEntitySchemas(file, text, lines, skipped)) schemas.push(f);
    let nextClassFrom = 0;
    for (const cls of text.matchAll(CLASS)) {
      // a class nested inside the previous one was already read as part of its body
      if (!cls[1] || cls.index < nextClassFrom) continue;
      const bodyOpen = cls.index + cls[0].length - 1;
      const bodyClose = findMatching(text, bodyOpen);
      if (bodyClose === -1) {
        if (LOOKS_LIKE.test(text.slice(bodyOpen)))
          report(`Could not parse ${file.path}: class "${cls[1]}" has no closing brace`);
        continue;
      }
      // decorators of the class stand between the end of the previous class and this one
      const decorators = [...text.slice(nextClassFrom, cls.index).matchAll(ENTITY)];
      const entity = decorators.at(-1);
      const decorator = text.slice(nextClassFrom + (entity?.index ?? 0), cls.index);
      nextClassFrom = bodyClose;
      const fields: SchemaField[] = [];
      classes.push({
        name: cls[1],
        // `extends Mixin(Base)` is put together at run time
        base: cls[3] === undefined ? cls[2]?.split('.').at(-1) : undefined,
        isEntity: decorators.length > 0,
        table: entity?.[1],
        schema: entity && SCHEMA_OPTION.exec(decorator)?.[1],
        at: at(cls.index),
        fields,
      });
      if (cls[3] !== undefined && decorators.length > 0)
        skipped({
          ...at(cls.index),
          kind: 'base',
          name: cls[1],
          what: `base class of "${cls[1]}" that is made at run time`,
        });
      const body = text.slice(bodyOpen, bodyClose);

      for (const dec of body.matchAll(COLUMN_DECORATOR)) {
        const decOpen = bodyOpen + dec.index + dec[0].length - 1;
        const decClose = findMatching(text, decOpen);
        if (decClose === -1) continue;
        const args = text.slice(decOpen + 1, decClose);

        let cursor = decClose + 1;
        // Skip stacked decorators like `@Index()` `@IsEmail()`.
        for (;;) {
          OTHER_DECORATOR.lastIndex = cursor;
          const other = OTHER_DECORATOR.exec(text);
          if (!other) break;
          const after = other.index + other[0].length;
          cursor = text[after] === '(' ? findMatching(text, after) + 1 : after;
          if (cursor === 0) break;
        }
        PROPERTY.lastIndex = cursor;
        const prop = cursor === 0 ? null : PROPERTY.exec(text);
        if (!prop?.[1]) {
          skipped({
            ...at(decOpen),
            kind: 'column',
            name: cls[1],
            what: `a column of "${cls[1]}" that was not understood`,
          });
          continue;
        }
        const nameOffset =
          prop.index + prop[0].indexOf(prop[1], prop[0].length - prop[0].trimStart().length);

        const field: SchemaField = {
          entity: cls[1],
          field: prop[1],
          source: 'typeorm',
          location: { file: file.path, line: lines.lineAt(nameOffset) },
        };
        const columnName = NAME_OPTION.exec(args)?.[1];
        if (columnName !== undefined) field.columnName = columnName;
        const rawType =
          TYPE_OPTION.exec(args)?.[1] ?? POSITIONAL_TYPE.exec(args)?.[1] ?? prop[2]?.trim();
        if (rawType !== undefined && rawType.length > 0) field.rawType = rawType;
        withLength(field, args);
        fields.push(withComment(field, COMMENT_OPTION.exec(args)?.[2]));
      }
    }
  }
  return [...inherit(classes, plain, skipped), ...schemas];
}
