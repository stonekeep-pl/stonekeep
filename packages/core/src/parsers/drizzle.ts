/**
 * Schemas of Drizzle ORM: `pgTable('klienci', { email: varchar('email', { length: 180 }) })`, and the
 * same for MySQL, SQLite and SingleStore.
 *
 * Read from the text, like the entities of TypeORM; nothing is run. A table is listed under the name
 * the database has. A column is listed under its key, the name the code of the project uses for it
 * (`driver.fullName`), with the name of the column beside it where the two differ (`full_name`): the
 * analysis of flows follows the keys, and a column listed under another name was lost to it. What the file
 * does not fix in its own text is passed to `skipped` with its line: a table name made at run time, a
 * name changed by `pgTableCreator`, columns that come from a variable or a spread no file defines, a
 * view. A table whose name or whose columns cannot be read is not listed at all.
 */
import { LineIndex, findMatching, maskCodeComments, splitTopLevel } from '../text.js';
import { tick } from '../time-limit.js';
import type { NotChecked, SchemaField } from '../types.js';
import type { SourceFile } from './sql.js';

const CORE = /['"]drizzle-orm\/[a-z-]+-core['"]/;
/** Could the file define tables or columns of Drizzle? Decided by its imports. */
export function looksLikeDrizzle(content: string): boolean {
  return CORE.test(content);
}

const TABLE = /^(?:pg|mysql|sqlite|singlestore)Table$/;
const CREATOR = /^(?:pg|mysql|sqlite|singlestore)TableCreator$/;
const SCHEMA = /^(?:pg|mysql|singlestore)Schema$/;
const VIEW = /^(?:pg|mysql|sqlite|singlestore)(?:Materialized)?View$/;
const IDENT = String.raw`[A-Za-z_$][\w$]*`;
const MAX_DEPTH = 16;

/** The same text with the insides of every string blanked: calls are looked for in it. */
function withoutStrings(masked: string): string {
  let out = '';
  let i = 0;
  let from = 0;
  while (i < masked.length) {
    const ch = masked.charAt(i);
    if (ch !== '"' && ch !== "'" && ch !== '`') {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < masked.length) {
      const c = masked.charAt(j);
      if (c === '\\') j += 2;
      else if (c === ch || (c === '\n' && ch !== '`')) break;
      else j++;
    }
    const end = Math.min(j, masked.length);
    out += masked.slice(from, i + 1) + masked.slice(i + 1, end).replace(/[^\n]/g, ' ');
    from = end;
    i = end + 1;
  }
  return out + masked.slice(from);
}

/** `'klienci'`, `"klienci"` or a template without `${`: the text. Anything else: nothing. */
function literal(text: string | undefined): string | undefined {
  const m = /^(['"`])((?:(?!\1)[^\\\n])*)\1$/.exec(text?.trim() ?? '');
  if (!m || m[2] === undefined) return undefined;
  if (m[1] === '`' && m[2].includes('${')) return undefined;
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(m[2]) || m[2] === '' ? undefined : m[2];
}

interface FileText {
  file: SourceFile;
  masked: string;
  bare: string;
  lines: LineIndex;
}
interface Shared {
  file: FileText;
  /** Offset of the `{` of `const name = {`. */
  open: number;
}
interface Found {
  field: SchemaField;
  /** The variable of the table a column points at: `.references(() => klienci.id)`. */
  to?: string;
}

/** Parse the tables of Drizzle in these files. */
export function parseDrizzle(
  files: readonly SourceFile[],
  report: (problem: string) => void = () => undefined,
  skipped: (what: NotChecked) => void = () => undefined,
): SchemaField[] {
  const texts: FileText[] = files.map((file) => {
    tick();
    const masked = maskCodeComments(file.content);
    return { file, masked, bare: withoutStrings(masked), lines: new LineIndex(file.content) };
  });

  /** Objects of columns written once and spread into tables: `const znaczniki = { ... }`. */
  const shared = new Map<string, Shared[]>();
  const OBJECT = new RegExp(
    String.raw`\b(?:const|let|var)\s+(${IDENT})\s*(?::[^=;{]{0,200})?=\s*\{`,
    'g',
  );
  for (const t of texts) {
    for (const m of t.bare.matchAll(OBJECT)) {
      tick();
      const name = m[1] ?? '';
      const list = shared.get(name) ?? [];
      list.push({ file: t, open: m.index + m[0].length - 1 });
      shared.set(name, list);
    }
  }
  const sharedFor = (name: string, from: FileText): Shared | undefined => {
    const list = shared.get(name);
    return list?.find((s) => s.file === from) ?? list?.[0];
  };

  const found: Found[] = [];
  /** The variable a table is kept in -> the name of the table. */
  const tables = new Map<string, string>();

  for (const t of texts) {
    const { file, masked, bare, lines } = t;
    const at = (offset: number): { file: string; line: number } => ({
      file: file.path,
      line: lines.lineAt(offset),
    });

    // what the names of this file mean: `pgTable as tabela`, `import * as pg`
    const means = new Map<string, string>();
    const spaces = new Set<string>();
    const IMPORT =
      /\bimport\s+(?:type\s+)?(?:\*\s*as\s+([\w$]+)|\{([^}]*)\})\s*from\s*['"]drizzle-orm\/[a-z-]+-core['"]/g;
    for (const m of masked.matchAll(IMPORT)) {
      tick();
      if (m[1] !== undefined) spaces.add(m[1]);
      for (const part of (m[2] ?? '').split(',')) {
        const names = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
        if (names?.[1] !== undefined) means.set(names[2] ?? names[1], names[1]);
      }
    }
    const REQUIRE =
      /\b(?:const|let|var)\s+(?:([\w$]+)|\{([^}]*)\})\s*=\s*require\(\s*['"]drizzle-orm\/[a-z-]+-core['"]\s*\)/g;
    for (const m of masked.matchAll(REQUIRE)) {
      tick();
      if (m[1] !== undefined) spaces.add(m[1]);
      for (const part of (m[2] ?? '').split(',')) {
        const names = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(part);
        if (names?.[1] !== undefined) means.set(names[2] ?? names[1], names[1]);
      }
    }
    /** `pgTable` for `tabela` and for `pg.pgTable`; nothing for a name of another library. */
    const meaning = (first: string, second: string | undefined): string | undefined =>
      second === undefined ? means.get(first) : spaces.has(first) ? second : undefined;

    // `const dziennik = pgSchema('dziennik')`, `const tworz = pgTableCreator(...)`
    const schemas = new Map<string, string | undefined>();
    const creators = new Set<string>();
    const ASSIGNED = new RegExp(
      String.raw`\b(?:const|let|var)\s+(${IDENT})\s*=\s*(${IDENT})(?:\s*\.\s*(${IDENT}))?\s*\(`,
      'g',
    );
    for (const m of bare.matchAll(ASSIGNED)) {
      tick();
      const what = meaning(m[2] ?? '', m[3]);
      if (what === undefined) continue;
      const open = m.index + m[0].length - 1;
      if (CREATOR.test(what)) creators.add(m[1] ?? '');
      else if (SCHEMA.test(what)) {
        const close = findMatching(masked, open);
        const name = close === -1 ? undefined : literal(masked.slice(open + 1, close));
        schemas.set(m[1] ?? '', name);
        if (name === undefined)
          skipped({
            ...at(m.index),
            kind: 'statement',
            name: m[1] ?? '',
            what: `the name of the schema "${m[1] ?? ''}", which is made at run time; its tables are listed without a schema`,
          });
      }
    }

    /** The columns of one object, with the columns of what is spread into it. */
    const columns = (
      from: FileText,
      open: number,
      table: string,
      schema: string | undefined,
      depth: number,
      seen: Set<string>,
    ): Found[] | undefined => {
      tick();
      const close = findMatching(from.masked, open);
      if (close === -1) return undefined;
      const here = (offset: number): { file: string; line: number } => ({
        file: from.file.path,
        line: from.lines.lineAt(offset),
      });
      const out: Found[] = [];
      for (const item of splitTopLevel(from.masked.slice(open + 1, close), ',', open + 1)) {
        tick();
        const spread = /^\.\.\.\s*(.*)$/s.exec(item.text);
        if (spread) {
          const name = new RegExp(`^${IDENT}$`).exec(spread[1]?.trim() ?? '')?.[0];
          const target = name === undefined ? undefined : sharedFor(name, from);
          const key = target ? `${target.file.file.path}\n${target.open}` : '';
          const more =
            target && depth < MAX_DEPTH && !seen.has(key)
              ? columns(target.file, target.open, table, schema, depth + 1, new Set([...seen, key]))
              : undefined;
          if (more) out.push(...more);
          else
            skipped({
              ...here(item.offset),
              kind: 'base',
              name: name ?? table,
              what: `columns spread into the table "${table}" from ${name === undefined ? 'an expression' : `"${name}"`}, which no file read here defines; they were not read`,
            });
          continue;
        }
        const keyed = new RegExp(
          String.raw`^(?:(['"])([^'"\\\n]+)\1|(${IDENT}))\s*(?::\s*|$)`,
        ).exec(item.text);
        const key = keyed?.[2] ?? keyed?.[3];
        if (!keyed || key === undefined) {
          skipped({
            ...here(item.offset),
            kind: 'column',
            name: table,
            what: `an entry of the table "${table}" that is no column written in place; it was not read`,
          });
          continue;
        }
        const value = item.text.slice(keyed[0].length);
        const call = new RegExp(String.raw`^(${IDENT}(?:\s*\.\s*${IDENT})*)\s*\(`).exec(value);
        const field: SchemaField = {
          entity: table,
          field: key,
          source: 'drizzle',
          location: here(item.offset),
        };
        if (schema !== undefined) field.schema = schema;
        if (!call) {
          // `id` alone, `email: kolumnaEmail`: the column exists, its name and type are elsewhere
          skipped({
            ...here(item.offset),
            kind: 'column',
            name: table,
            what: `the column "${key}" of the table "${table}" comes from a variable; it is listed under the name of its key, and its real name and type were not read`,
          });
          out.push({ field });
          continue;
        }
        const type = (call[1] ?? '').split('.').pop()?.trim() ?? '';
        const argsOpen = item.offset + keyed[0].length + call[0].length - 1;
        const argsClose = findMatching(from.masked, argsOpen);
        const args =
          argsClose === -1
            ? []
            : splitTopLevel(from.masked.slice(argsOpen + 1, argsClose), ',', argsOpen + 1);
        const first = args[0]?.text;
        // no argument or `{ length: 20 }` alone: the column has the name of its key
        const written = first === undefined || first.startsWith('{') ? key : literal(first);
        if (written === undefined) {
          skipped({
            ...here(item.offset),
            kind: 'column',
            name: table,
            what: `the column "${key}" of the table "${table}", whose name is made at run time or has a control character in it; it was not read`,
          });
          continue;
        }
        // the field is the key, as the code of the project says it (`driver.fullName`); the column beside it
        if (written !== key) field.columnName = written;
        if (type !== '') field.rawType = type;
        const length = /\blength\s*:\s*(\d{1,9})\b/.exec(
          args.find((a) => a.text.startsWith('{'))?.text ?? '',
        )?.[1];
        if (length !== undefined) field.fullType = `${type}(${length})`;
        const chain =
          argsClose === -1 ? '' : value.slice(argsClose - (item.offset + keyed[0].length));
        const bareChain = withoutStrings(chain);
        if (/\.\s*primaryKey\s*\(/.test(bareChain)) field.primaryKey = true;
        const to = new RegExp(
          String.raw`\.\s*references\s*\(\s*\(\s*\)\s*(?::[^=]{0,200})?=>\s*(${IDENT})\s*\.`,
        ).exec(bareChain)?.[1];
        out.push(to === undefined ? { field } : { field, to });
      }
      return out;
    };

    const CALL = new RegExp(String.raw`(?<![\w$.])(${IDENT})(?:\s*\.\s*(${IDENT}))?\s*\(`, 'g');
    // a table inside a table is none, and a bracket that never closes leaves nothing to read after it
    let until = 0;
    for (const m of bare.matchAll(CALL)) {
      tick();
      if (m.index < until) continue;
      const [first = '', second] = [m[1], m[2]];
      const open = m.index + m[0].length - 1;
      const what = meaning(first, second);
      const inSchema = second !== undefined && schemas.has(first);
      const isView =
        (what !== undefined && VIEW.test(what)) ||
        (inSchema && (second === 'view' || second === 'materializedView'));
      const isTable =
        (what !== undefined && TABLE.test(what)) ||
        (inSchema && second === 'table') ||
        (second === undefined && creators.has(first));
      if (!isView && !isTable) continue;
      const close = findMatching(masked, open);
      if (close === -1) {
        report(
          `Could not parse ${file.path}: the brackets of a table of Drizzle on line ${lines.lineAt(m.index)} never close, so it and what follows it were not read`,
        );
        break;
      }
      until = close;
      const args = splitTopLevel(masked.slice(open + 1, close), ',', open + 1);
      const name = literal(args[0]?.text);
      if (isView) {
        skipped({
          ...at(m.index),
          kind: 'view',
          ...(name !== undefined ? { name } : {}),
          what: `the view ${name === undefined ? '' : `"${name}" `}of Drizzle; the columns it shows were not read`,
        });
        continue;
      }
      if (name === undefined) {
        skipped({
          ...at(m.index),
          kind: 'statement',
          what: 'a table of Drizzle whose name is made at run time; its columns were not read',
        });
        continue;
      }
      const schema = inSchema ? schemas.get(first) : undefined;
      const second2 = args[1];
      let from: FileText = t;
      let objectAt: number | undefined;
      if (second2?.text.startsWith('{')) objectAt = second2.offset;
      else if (second2) {
        // `(t) => ({ ... })`, `t => { return { ... } }`
        const arrow = new RegExp(
          String.raw`^(?:\(\s*(?:${IDENT})?\s*(?::[^)]{0,200})?\)|${IDENT})\s*=>\s*(?:\(\s*|\{\s*return\s*\(?\s*)?(?=\{)`,
        ).exec(second2.text);
        const variable = new RegExp(`^${IDENT}$`).exec(second2.text)?.[0];
        if (arrow) objectAt = second2.offset + arrow[0].length;
        else if (variable !== undefined) {
          const target = sharedFor(variable, t);
          if (target) {
            from = target.file;
            objectAt = target.open;
          }
        }
      }
      const read =
        objectAt === undefined ? undefined : columns(from, objectAt, name, schema, 0, new Set());
      if (!read) {
        skipped({
          ...at(m.index),
          kind: 'statement',
          name,
          what: `the table "${name}" of Drizzle, whose columns are not written in place (a variable or a function no file read here defines); it was not read`,
        });
        continue;
      }
      if (second === undefined && creators.has(first))
        skipped({
          ...at(m.index),
          kind: 'statement',
          name,
          what: `the table "${name}" gets its real name from a function (${first}, made by a table creator); it is listed under the name as written`,
        });
      const variable = new RegExp(
        String.raw`\b(?:const|let|var)\s+(${IDENT})\s*(?::[^=;]{0,200})?=\s*$`,
      ).exec(bare.slice(Math.max(0, m.index - 300), m.index))?.[1];
      if (variable !== undefined && !tables.has(variable)) tables.set(variable, name);
      found.push(...read);
    }
  }

  return found.map(({ field, to }) => {
    const table = to === undefined ? undefined : tables.get(to);
    if (table !== undefined) field.references = table;
    return field;
  });
}
