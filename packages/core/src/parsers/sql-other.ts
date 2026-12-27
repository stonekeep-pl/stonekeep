/**
 * What the reader of SQL needs for servers other than the three it was written for: the nested types of BigQuery,
 * Hive and Spark (`STRUCT<...>`, `ARRAY<...>`), the path that BigQuery writes inside one pair of backticks, the
 * comments that SQL Server keeps as extended properties, and the table names that SQLite writes as texts.
 *
 * The page `podglad.html` has no room for it: `sql.ts` leaves all of this out there (`WHOLE`).
 */
import { splitTopLevel, type Segment } from '../text.js';

/**
 * BigQuery writes a whole path inside one pair of backticks: `\`project.dataset.table\``. In MySQL the same
 * text is one name with dots in it, so the path is split only in a file that has types or clauses of BigQuery.
 */
const BIGQUERY =
  /\b(?:int64|float64|bignumeric|bigdecimal)\b|\b(?:struct|array)\s*<|\boptions\s*\(\s*\w+\s*=/i;
export const hasPathsInBackticks = (masked: string): boolean => BIGQUERY.test(masked);

/** Types whose parts stand between `<` and `>`, where a comma does not end the column. */
const ANGLE_TYPE = /\b(?:struct|array|map|range|row|tuple)\s*</i;
/** How many `<` of a type are still open at the end of `text`, outside brackets and quotes. */
function openAngles(text: string): number {
  let depth = 0;
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '"' || ch === "'" || ch === '`') {
      const close = text.indexOf(ch, i + 1);
      if (close === -1) break;
      i = close;
    } else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === '<') open++;
    else if (depth === 0 && ch === '>' && text[i - 1] !== '-' && text[i - 1] !== '=')
      open = Math.max(0, open - 1);
  }
  return open;
}
/**
 * `splitTopLevel` on commas, with the pieces of `STRUCT<a STRING, b STRING>` put together again. Only a piece
 * that opens such a type takes the next ones, so `CHECK (a < b)` and `DEFAULT 1` are what they were.
 */
export function splitItems(text: string, baseOffset: number): Segment[] {
  const pieces = splitTopLevel(text, ',', baseOffset);
  if (!ANGLE_TYPE.test(text)) return pieces;
  const out: Segment[] = [];
  let pending: Segment | undefined;
  for (const piece of pieces) {
    if (pending) {
      // the text between the pieces is a comma and blanks: the source keeps the true distance
      pending = {
        text: text.slice(
          pending.offset - baseOffset,
          piece.offset - baseOffset + piece.text.length,
        ),
        offset: pending.offset,
      };
    } else if (ANGLE_TYPE.test(piece.text)) pending = piece;
    else {
      out.push(piece);
      continue;
    }
    if (openAngles(pending.text) === 0) {
      out.push(pending);
      pending = undefined;
    }
  }
  if (pending) out.push(pending);
  return out;
}

/** A type with `<`, to the `>` that closes it, whatever words stand inside. Undefined for any other type. */
export function angleType(rest: string): string | undefined {
  const open = /^(?:struct|array|map|range|row|tuple)\s*</i.exec(rest);
  if (!open) return undefined;
  let depth = 0;
  for (let i = open[0].length - 1; i < rest.length; i++) {
    const ch = rest.charAt(i);
    if (ch === '<') depth++;
    else if (ch === '>' && --depth === 0) return rest.slice(0, i + 1);
  }
  return rest;
}

export interface StructField {
  /** `.ulica`, `[].telefon`, `.geo.szer`: what stands behind the name of the column. */
  path: string;
  type: string;
}
// The two patterns below hold a name as `sql.ts` reads one (`IDENT` there), written out. They are literals and not
// built from a shared text, so that nothing in this file runs when it is loaded: the page leaves out what it
// does not call, and a pattern that is built would stay.
/** A field of a STRUCT: its name and its type. */
const STRUCT_FIELD =
  /^((?:"(?:[^"]|"")+"|\x60[^\x60]+\x60|\[[^\]]+\]|#{0,2}[\p{L}_][\p{L}\p{N}_$#]*))\s*:?\s*([\s\S]*)$/u;
/** BigQuery: `ALTER COLUMN x SET OPTIONS (description="...")`: the column, and the options to their end. */
export const SET_DESCRIPTION =
  /^alter\s+column\s+(?:if\s+exists\s+)?((?:"(?:[^"]|"")+"|\x60[^\x60]+\x60|\[[^\]]+\]|#{0,2}[\p{L}_][\p{L}\p{N}_$#]*))\s+set\s+(options\s*\([\s\S]*)$/iu;
/** The words of BigQuery, Snowflake and SQL Server that end the type of a column. Sticky, as `TYPE_TERMINATOR`. */
export const OTHER_TERMINATOR =
  /(?:options\s*\(|(?:with\s+)?(?:masking\s+policy|projection\s+policy|tag\s*\()|filestream\b|rowguidcol\b)/iy;
/** Statements of Snowflake that define no column. */
export const OTHER_NO_COLUMNS =
  /^create\s+(?:or\s+(?:replace|alter)\s+)?(?!(?:\w+\s+){0,3}(?:table|view)\b)(?:\S+\s+){0,3}?(?:stage|file\s+format|tag|masking\s+policy|row\s+access\s+policy|pipe|stream|task|warehouse|share|network\s+policy)\b/i;
/** Snowflake: `ALTER COLUMN x COMMENT '...'`, `... UNSET MASKING POLICY`: what follows the name is no new type. */
export const NOT_A_TYPE =
  /^(?:comment\b|unset\b|(?:with\s+)?(?:masking\s+policy|projection\s+policy|tag\s*\())/i;

/** How `sql.ts` reads a name and finds the end of a type. */
export interface Reading {
  unquote: (ident: string) => string;
  typeEnd: (rest: string) => number;
}
/**
 * The fields of `STRUCT<...>` and `ARRAY<STRUCT<...>>` (BigQuery, and `struct<a:int>` of Hive and Spark), as paths
 * below the column. Undefined for every other type, and for a struct whose fields have no names.
 */
export function structFields(type: string, as: Reading, depth = 0): StructField[] | undefined {
  let rest = type.trim();
  let list = '';
  for (let m = /^array\s*</i.exec(rest); m; m = /^array\s*</i.exec(rest)) {
    const close = rest.lastIndexOf('>');
    if (close === -1) return undefined;
    rest = rest.slice(m[0].length, close).trim();
    list += '[]';
  }
  const open = /^struct\s*</i.exec(rest);
  const close = rest.lastIndexOf('>');
  if (!open || close === -1 || depth > 20) return undefined;
  const out: StructField[] = [];
  for (const item of splitItems(rest.slice(open[0].length, close), 0)) {
    const m = STRUCT_FIELD.exec(item.text);
    const inner = m?.[2]?.trim() ?? '';
    // `STRUCT<STRING, INT64>`: the parts have no names, so there is nothing to list below the column
    if (m?.[1] === undefined || inner.length === 0 || /^[<(]/.test(inner)) return undefined;
    const name = as.unquote(m[1]);
    const below = structFields(inner, as, depth + 1);
    if (below) for (const f of below) out.push({ path: `${list}.${name}${f.path}`, type: f.type });
    else
      out.push({
        path: `${list}.${name}`,
        type: (angleType(inner) ?? inner.slice(0, as.typeEnd(inner))).trim(),
      });
  }
  return out.length > 0 ? out : undefined;
}

const EXTENDED_PROPERTY =
  /^exec(?:ute)?\s+(?:\w+\s*=\s*)?(?:\[?sys\]?\s*\.\s*)?\[?sp_(?:add|update)extendedproperty\b/i;
/** One text among the arguments, with the name of its parameter if it has one. */
const PROPERTY_ARGUMENT = /(?:@(\w+)\s*=\s*)?n?'( *)'/gi;
/**
 * SQL Server keeps the comment of a column as the extended property `MS_Description`. The arguments are texts,
 * which the masked statement has empty: their places are found there and their words taken from `source`, the same
 * statement as the file has it. Undefined: another statement. Null: such a call, but no comment of a column.
 */
export function extendedProperty(
  masked: string,
  source: string,
): { owner: string[]; column: string; text: string } | null | undefined {
  if (!EXTENDED_PROPERTY.test(masked)) return undefined;
  const named = new Map<string, string>();
  const inOrder: string[] = [];
  for (const m of masked.matchAll(PROPERTY_ARGUMENT)) {
    const open = m.index + m[0].length - (m[2]?.length ?? 0) - 1;
    const text = source.slice(open, open + (m[2]?.length ?? 0)).replace(/''/g, "'");
    if (m[1] !== undefined) named.set(m[1].toLowerCase(), text);
    else inOrder.push(text);
  }
  const arg = (name: string, place: number): string | undefined =>
    named.get(name) ?? (named.size === 0 ? inOrder[place] : undefined);
  const column = arg('level2name', 7);
  const owner = arg('level1name', 5);
  const text = arg('value', 1);
  if (
    arg('name', 0)?.toLowerCase() !== 'ms_description' ||
    !/^column$/i.test(arg('level2type', 6) ?? '') ||
    column === undefined ||
    owner === undefined ||
    text === undefined
  )
    return null;
  const schema = /^schema$/i.test(arg('level0type', 2) ?? '') ? arg('level0name', 3) : undefined;
  return { owner: schema === undefined ? [owner] : [schema, owner], column, text };
}

/** `CREATE TABLE IF NOT EXISTS 'name'(...)`: the name is a text, which the masked statement has as blanks. */
const QUOTED_TABLE =
  /^create\s+((?:(?:temporary|temp)\s+)?)table\s+(if\s+not\s+exists\s+)?'( *)'\s*([\s\S]*)$/i;
/**
 * SQLite takes `'name'` for a name where a name has to stand; its own dumps write the tables of fts5 so. The name
 * is taken from `source`, the same statement as the file has it.
 */
export function quotedTable(
  masked: string,
  source: string,
): { words: string; ifNotExists: boolean; name: string; rest: string } | undefined {
  const m = QUOTED_TABLE.exec(masked);
  if (m?.[3] === undefined) return undefined;
  const open = masked.indexOf("'") + 1;
  return {
    words: m[1] ?? '',
    ifNotExists: m[2] !== undefined,
    name: source.slice(open, open + m[3].length).replace(/''/g, "'"),
    rest: m[4] ?? '',
  };
}
