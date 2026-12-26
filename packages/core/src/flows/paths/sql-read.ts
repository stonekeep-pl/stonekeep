/**
 * What a SELECT written in the code gives back: which tables it reads and which columns come out under
 * which names. It is no SQL parser. It reads the plain shapes that shops write by hand (columns, aliases,
 * `*`, joins) and gives no answer for anything else, so that the caller says "this query was not read".
 */

export interface SqlTable {
  /** As written, without quotes: `klienci`, `auth.users`. */
  name: string;
  /** The alias, or the last part of the name. */
  alias: string;
}

export interface SqlColumn {
  /** The key of the row under which the value comes out. */
  as: string;
  /** The columns it is made of: one for `k.telefon AS tel`, two for `CONCAT(imie, ' ', nazwisko)`. */
  from: { table?: string | undefined; column: string }[];
}

export interface SqlRead {
  tables: SqlTable[];
  columns: SqlColumn[];
  /** `*` (undefined: of every table) and `k.*` (the alias). */
  stars: (string | undefined)[];
}

/** A value that the code puts into the text: `${id}`, `' . $id . '`. */
export const SQL_HOLE = '\u00a4';

const WORD = /^[A-Za-z_][A-Za-z0-9_$]*$/;
const NOT_AN_ALIAS =
  /^(?:where|join|inner|left|right|full|outer|cross|natural|on|using|group|order|having|limit|offset|union|except|intersect|for|window|returning|fetch|lateral|as|set|values)$/i;
/** Words of SQL that stand where a column could: none of them is one. */
const NOT_A_COLUMN =
  /^(?:select|distinct|all|as|and|or|not|null|is|in|like|ilike|between|case|when|then|else|end|true|false|asc|desc|over|partition|by|order|filter|where|interval|separator|cast|from|at|time|zone|current_date|current_timestamp|now|date|text|integer|int|varchar|char|numeric|decimal|timestamp|boolean|json|jsonb|unsigned|signed|year|month|day|hour|minute|second)$/i;

const unquote = (name: string): string => name.replace(/["`[\]]/g, '');

/** The text without comments and string literals, in one line. A literal becomes `''`. */
function plain(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Position of a word outside every bracket, or -1. */
function topLevel(text: string, word: RegExp, from = 0): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && (i === 0 || /[\s)]/.test(text[i - 1] ?? ''))) {
      word.lastIndex = i;
      const m = word.exec(text);
      if (m?.index === i) return i;
    }
  }
  return -1;
}

function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((x) => x.trim()).filter((x) => x !== '');
}

function tablesOf(rest: string): SqlTable[] | undefined {
  // up to what ends the list of tables
  const end = topLevel(
    rest,
    /(?:where|group by|order by|having|limit|offset|union|except|intersect|for update|for share|window|returning|fetch)\b/giy,
  );
  const clause = end === -1 ? rest : rest.slice(0, end);
  if (clause.includes('(') && /\(\s*select\b/i.test(clause)) return undefined;
  const out: SqlTable[] = [];
  // `a, b` and `a JOIN b ON …`: each part begins with a table
  const parts = clause
    .split(/\b(?:(?:inner|left|right|full|cross|natural|outer|straight_join)\s+)*join\b|,/gi)
    .map((p) => p.trim());
  for (const part of parts) {
    const m =
      /^(?:only\s+)?((?:["`[]?[\w$\u00a4]+["`\]]?\.)*["`[]?[\w$\u00a4]+["`\]]?)(?:\s+(?:as\s+)?(["`]?\w+["`]?))?/i.exec(
        part,
      );
    if (!m?.[1]) return undefined;
    // `{$wpdb->prefix}klienci`: the prefix is put in by the shop, the name of the table is written
    const name = unquote(m[1]).replace(new RegExp(`^${SQL_HOLE}(?=\\w)`), '');
    if (name.includes(SQL_HOLE)) return undefined;
    const said = m[2] !== undefined && !NOT_AN_ALIAS.test(m[2]) ? unquote(m[2]) : undefined;
    out.push({ name, alias: said ?? name.split('.').pop() ?? name });
  }
  return out.length > 0 ? out : undefined;
}

function columnOf(item: string): SqlColumn | 'star' | { star: string } | undefined {
  if (item === '*') return 'star';
  const star = /^(["`]?\w+["`]?)\.\*$/.exec(item);
  if (star?.[1]) return { star: unquote(star[1]) };
  const named = /^(.+?)\s+as\s+(["`]?[A-Za-z_]\w*["`]?)$/is.exec(item);
  // `f(x) y`, `t.x y`: an alias without AS, where the last word is no word of SQL
  const bare = named ? null : /^(.*[)\w"`])\s+(["`]?[A-Za-z_]\w*["`]?)$/is.exec(item);
  const alias = named ?? (bare?.[2] !== undefined && !NOT_A_COLUMN.test(bare[2]) ? bare : null);
  const isAlias = alias !== null;
  const body = alias?.[1] ?? item;
  const from: SqlColumn['from'] = [];
  for (const m of body.matchAll(/(?:(["`]?\w+["`]?)\.)?(["`]?[A-Za-z_]\w*["`]?)(\s*\()?/g)) {
    const column = unquote(m[2] ?? '');
    // a function, a keyword, a type of a cast
    if (m[3] !== undefined || (m[1] === undefined && NOT_A_COLUMN.test(column))) continue;
    if (/::\s*$/.test(body.slice(0, m.index))) continue;
    from.push({ table: m[1] === undefined ? undefined : unquote(m[1]), column });
  }
  const simple = /^(?:["`]?\w+["`]?\.)?["`]?([A-Za-z_]\w*)["`]?$/.exec(body.trim());
  // `lower(email)` without a name comes out under the name of the function in PostgreSQL
  const called = /^([A-Za-z_]\w*)\s*\(.*\)$/s.exec(body.trim());
  const as = isAlias ? unquote(alias[2] ?? '') : (simple?.[1] ?? called?.[1]?.toLowerCase());
  if (as === undefined || !WORD.test(as)) return from.length > 0 ? undefined : { as: '', from };
  return { as, from };
}

/**
 * The first SELECT of the text. No answer: it is no SELECT, it reads from a query in brackets, a table
 * is a value put into the text, or a column that may hold data comes out without a name.
 */
export function readSql(text: string): SqlRead | undefined {
  const sql = plain(text);
  const head = /^select\s+(?:(?:distinct|all|sql_calc_found_rows)\s+)?/i.exec(sql);
  if (!head) return undefined;
  const from = topLevel(sql, /from\b/giy, head[0].length);
  if (from === -1) return undefined;
  // rows of a second SELECT come out under the names of the first
  if (topLevel(sql, /(?:union|except|intersect)\b/giy, from) !== -1) return undefined;
  const tables = tablesOf(sql.slice(from + 4).trim());
  if (!tables) return undefined;
  const columns: SqlColumn[] = [];
  const stars: (string | undefined)[] = [];
  for (const item of splitTop(sql.slice(head[0].length, from))) {
    if (item.includes(SQL_HOLE) && !/\bas\s+\w+$/i.test(item)) return undefined;
    const c = columnOf(item);
    if (c === undefined) return undefined;
    if (c === 'star') stars.push(undefined);
    else if ('star' in c) stars.push(c.star);
    else if (c.as !== '') columns.push(c);
  }
  return columns.length + stars.length > 0 ? { tables, columns, stars } : undefined;
}

/** Is this text a SELECT at all? Then the query either is read or is said to be unread. */
export const isSelect = (text: string): boolean => /^\s*(?:\(\s*)?(?:select|with)\b/i.test(text);
