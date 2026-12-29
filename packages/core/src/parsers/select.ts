/**
 * Which columns does a SELECT return? Enough for `CREATE TABLE ... AS` and views: names, aliases and
 * `*`. Expressions are not evaluated; what stays unknown is said (`complete: false`).
 */
import { findMatching, splitTopLevel } from '../text.js';

const IDENT = String.raw`(?:"(?:[^"]|"")+"|\x60[^\x60]+\x60|\[[^\]]+\]|#{0,2}[\p{L}_][\p{L}\p{N}_$#]*)`;
const QNAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,3}`;
const COLUMN = new RegExp(String.raw`^(${QNAME})$`, 'u');
const ALIASED = new RegExp(String.raw`\sas\s+(${IDENT})$`, 'iu');
/** `expr alias` without AS: the alias follows a word, a bracket or a quote. */
const BARE_ALIAS = new RegExp(String.raw`[\w"'\x60)\]]\s+(${IDENT})$`, 'u');
const SOURCE = new RegExp(
  String.raw`^(?:lateral\s+|only\s+)?(${QNAME})(?:\s+(?:as\s+)?(${IDENT}))?`,
  'iu',
);
const INTO = new RegExp(
  String.raw`\binto\s+(?:(?:temp|temporary|unlogged)\s+)?(?:table\s+)?(${QNAME})`,
  'iu',
);
const IDENTS = new RegExp(IDENT, 'gu');
const JOIN = /\b(?:(?:natural|inner|left|right|full|cross|outer)\s+)*(?:join|straight_join)\b/gi;
const AFTER_FROM =
  /\b(?:where|group\s+by|having|order\s+by|limit|offset|fetch|union|intersect|except|window|for|with)\b/i;

export interface SelectedColumn {
  name: string;
  /** Where the value comes from, when it is a plain column. */
  from?: { table: string; column: string };
}

export interface Selected {
  columns: SelectedColumn[];
  /** `SELECT ... INTO target`. */
  into?: string;
  /** False when some column has a name that only a database would know. */
  complete: boolean;
}

/** `hr."Dane osobowe"` -> `hr`, `Dane osobowe` */
export const parts = (qname: string): string[] =>
  (qname.match(IDENTS) ?? [qname]).map((ident) => {
    const first = ident[0];
    if (first === '"') return ident.slice(1, -1).replace(/""/g, '"');
    return first === '`' || first === '[' ? ident.slice(1, -1) : ident;
  });

/** Replace everything inside brackets by spaces, so keywords are searched at the top level only. */
function outline(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    const close = ch === '(' ? findMatching(text, i) : -1;
    if (close !== -1) {
      out += `(${' '.repeat(close - i - 1)})`;
      i = close + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** `columnsOf` returns the columns of a table, or undefined for a table nobody defined. */
export function readSelect(
  text: string,
  columnsOf: (table: string) => readonly string[] | undefined,
): Selected | undefined {
  let body = text.trim().replace(/^as\s+/i, '');
  while (body.startsWith('(') && findMatching(body, 0) === body.length - 1)
    body = body.slice(1, -1).trim();
  const flat = outline(body);
  const select =
    /\bselect\s+(?:distinct\s+(?:on\s*\(\s*\)\s*)?|all\s+|top\s*\(?\s*\d*\s*\)?\s+)?/i.exec(flat);
  if (!select) return undefined;
  const listStart = select.index + select[0].length;
  const rest = flat.slice(listStart);
  const from = /\bfrom\b/i.exec(rest);
  const into = INTO.exec(from ? rest.slice(0, from.index) : rest);
  const listEnd = into?.index ?? from?.index ?? AFTER_FROM.exec(rest)?.index ?? rest.length;
  const list = body.slice(listStart, listStart + listEnd);

  const sources: { table: string; alias: string }[] = [];
  /** Part of FROM is a subquery or a function. */
  let opaque = false;
  if (from) {
    const behind = rest.slice(from.index + from[0].length);
    const clause = behind.slice(0, AFTER_FROM.exec(behind)?.index ?? behind.length);
    for (const item of clause.replace(JOIN, ',').split(',')) {
      const m = SOURCE.exec(item.trim());
      if (!m?.[1]) {
        opaque = true;
        continue;
      }
      const alias = m[2] !== undefined && !/^(?:on|using|as)$/i.test(m[2]) ? m[2] : m[1];
      sources.push({ table: m[1], alias: parts(alias).at(-1) ?? alias });
    }
  }

  const trace = (path: string[]): SelectedColumn['from'] => {
    const column = path.at(-1) ?? '';
    const owner = path.at(-2);
    const candidates = owner === undefined ? sources : sources.filter((s) => same(s.alias, owner));
    const table = candidates.find((s) => columnsOf(s.table)?.some((c) => same(c, column)))?.table;
    return table === undefined ? undefined : { table, column };
  };

  const columns: SelectedColumn[] = [];
  let complete = true;
  for (const { text: item } of splitTopLevel(list, ',')) {
    if (item.endsWith('*') && (item === '*' || /\.\s*\*$/.test(item))) {
      const owner = item === '*' ? undefined : parts(item.replace(/\.\s*\*$/, '')).at(-1);
      const wanted = owner === undefined ? sources : sources.filter((s) => same(s.alias, owner));
      if (wanted.length === 0 || (owner === undefined && opaque)) complete = false;
      for (const s of wanted) {
        const known = columnsOf(s.table);
        if (!known) complete = false;
        for (const column of known ?? [])
          columns.push({ name: column, from: { table: s.table, column } });
      }
      continue;
    }
    const aliased = ALIASED.exec(item) ?? BARE_ALIAS.exec(item);
    const expression = aliased?.[1] === undefined ? item : item.slice(0, aliased.index + 1).trim();
    const path = COLUMN.test(expression) ? parts(expression) : undefined;
    const name = aliased?.[1] !== undefined ? parts(aliased[1])[0] : path?.at(-1);
    if (name === undefined) {
      // a database names such a column after the function; nobody needs that name here
      if (!/^[\w.]+\s*\(|^(?:case|null|true|false|cast)\b|^['\d(-]/i.test(expression))
        complete = false;
      continue;
    }
    const origin = path ? trace(path) : undefined;
    columns.push(origin ? { name, from: origin } : { name });
  }
  return { columns, complete, ...(into?.[1] !== undefined ? { into: into[1] } : {}) };
}
