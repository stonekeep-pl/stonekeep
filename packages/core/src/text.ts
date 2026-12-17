/** Maps character offsets to 1-based line numbers. */
export class LineIndex {
  private readonly starts: number[] = [0];

  constructor(text: string) {
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) this.starts.push(i + 1);
    }
  }

  lineAt(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }
}

/** Replace every character except newlines with a space (offsets and lines stay intact). */
function blank(segment: string): string {
  return segment.replace(/[^\n]/g, ' ');
}

/** What `maskSql` hides and a reader should know about. Offsets only, never text. */
export interface SqlMaskEvents {
  /** A quote, comment or data block without its end: everything behind it is hidden. */
  unclosed?: (offset: number) => void;
  /** DDL inside a function body or a string that is run later. */
  hiddenDdl?: (offset: number) => void;
  /** The body of a `DO` block, which runs at once and stays visible. */
  doBlock?: (from: number, to: number) => void;
}

const TABLE_DDL =
  /\b(?:create\s+(?:or\s+replace\s+)?(?:unlogged\s+|foreign\s+|external\s+)?table|alter\s+table|create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view)\b/i;
const RUNS_TEXT = /^\s*(?:exec|execute|prepare|set|declare|call|perform|select|begin|if)\b/i;
const COPY_DATA = /copy\s[^;]{0,8000}?\bfrom\s+stdin\b[^;]*;[^\n]*\n/iy;
const COPY_END = /^\\\.[ \t]*\r?$/gm;
const DELIMITER = /delimiter[ \t]+(\S+)[^\n]*/iy;
const DELIMITER_BACK = /^[ \t]*delimiter[ \t]+;/gim;

/** Cut the body of a `DO` block into plain statements: `BEGIN x; IF a THEN y; END IF;`. */
function flattenBlock(masked: string): string {
  return masked.replace(/\b(?:begin|then|else|loop|declare|exception)\b/gi, (w) =>
    ';'.padEnd(w.length),
  );
}

/**
 * Mask SQL comments and string literals. Literal *contents* are blanked so
 * that seed data in migrations (e.g. `INSERT ... VALUES ('jane@example.com')`)
 * is never parsed, stored or logged. Quoted identifiers are preserved.
 */
export function maskSql(text: string, events: SqlMaskEvents = {}): string {
  let out = '';
  let i = 0;
  const n = text.length;
  /** The current statement up to here, already masked. */
  const statement = (): string => out.slice(out.lastIndexOf(';') + 1);
  const hide = (stop: number): void => {
    out += blank(text.slice(i, stop));
    i = stop;
  };
  while (i < n) {
    const c = text.charAt(i);
    const next = text[i + 1];
    const lineStart = i === 0 || text[i - 1] === '\n';
    if (lineStart && c === '\\' && !/^\\c(?:onnect)?\s/.test(text.slice(i, i + 10))) {
      // a psql command such as \connect or \restrict
      const end = text.indexOf('\n', i);
      hide(end === -1 ? n : end);
    } else if (lineStart && (c === 'c' || c === 'C') && sticky(COPY_DATA, text, i)) {
      // pg_dump writes the rows of a table between COPY and a line with \.
      const start = i;
      i = COPY_DATA.lastIndex;
      out += blank(text.slice(start, i));
      COPY_END.lastIndex = i;
      const end = COPY_END.exec(text);
      if (!end) events.unclosed?.(start);
      hide(end ? end.index + end[0].length : n);
    } else if (lineStart && (c === 'd' || c === 'D') && sticky(DELIMITER, text, i)) {
      // mysqldump changes the delimiter around triggers and procedures, whose bodies hold `;`
      DELIMITER_BACK.lastIndex = i;
      const back = DELIMITER_BACK.exec(text);
      const stop = back ? back.index + back[0].length : n;
      const inside = TABLE_DDL.exec(text.slice(i, stop));
      if (inside) events.hiddenDdl?.(i + inside.index);
      hide(stop);
    } else if (c === '-' && next === '-') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (c === '#' && (lineStart || (/\s/.test(text.charAt(i - 1)) && next === ' '))) {
      // MySQL line comment. Behind code only with a space, because `#tmp` is a T-SQL table.
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (c === '/' && next === '*' && text[i + 2] === '!') {
      // MySQL runs the text of `/*!50001 ... */`: hide only its frame
      hide(i + 3 + (/^\d*/.exec(text.slice(i + 3, i + 12))?.[0].length ?? 0));
    } else if (c === '*' && next === '/') {
      hide(i + 2);
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) events.unclosed?.(i);
      hide(end === -1 ? n : end + 2);
    } else if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\' && !(text[j + 1] === "'" && endsLiteral(text, j + 2))) j += 2;
        else if (text[j] === '\\') j++;
        else if (text[j] === "'" && text[j + 1] === "'") j += 2;
        else if (text[j] === "'") break;
        else j++;
      }
      const stop = Math.min(j, n);
      if (stop === n) events.unclosed?.(i);
      else if (
        TABLE_DDL.test(text.slice(i + 1, Math.min(stop, i + 200))) &&
        RUNS_TEXT.test(statement())
      )
        events.hiddenDdl?.(i);
      out += "'" + blank(text.slice(i + 1, stop)) + (stop < n ? "'" : '');
      i = stop + 1;
    } else if (c === '"' || c === '`') {
      // Quoted identifier: copy as is, so a quote or `--` inside a name starts nothing.
      let j = i + 1;
      while (j < n) {
        if (text[j] === c && text[j + 1] === c) j += 2;
        else if (text[j] === c || text[j] === '\n') break;
        else j++;
      }
      const stop = Math.min(j + 1, n);
      out += text.slice(i, stop);
      i = stop;
    } else if (c === '$') {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
      if (tag) {
        const from = i + tag[0].length;
        const end = text.indexOf(tag[0], from);
        const body = text.slice(from, end === -1 ? n : end);
        if (end === -1) events.unclosed?.(i);
        if (end !== -1 && /^\s*do(?:\s+language\s+\S+)?\s*$/i.test(statement())) {
          const at = (offset: number): number => from + offset;
          const inner = maskSql(body, {
            unclosed: (o) => events.unclosed?.(at(o)),
            hiddenDdl: (o) => events.hiddenDdl?.(at(o)),
          });
          events.doBlock?.(from, end);
          out += ';'.padEnd(tag[0].length) + flattenBlock(inner) + ';'.padEnd(tag[0].length);
          i = end + tag[0].length;
        } else {
          const inside = TABLE_DDL.exec(body);
          if (inside) events.hiddenDdl?.(from + inside.index);
          hide(end === -1 ? n : end + tag[0].length);
        }
      } else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function sticky(re: RegExp, text: string, at: number): boolean {
  re.lastIndex = at;
  return re.test(text);
}

/**
 * True when the text at `at` can only follow a finished string literal: the end of the input,
 * or optional spaces and then `,`, `)`, `;` or a line break. Tells `'C:\\'` (standard SQL, the
 * backslash is an ordinary character) from `'it\\'s'` (MySQL escape, the literal goes on).
 */
function endsLiteral(text: string, at: number): boolean {
  for (let i = at; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') continue;
    return ch === ',' || ch === ')' || ch === ';' || ch === '\n' || ch === '\r';
  }
  return true;
}

/**
 * Mask `//` and `/* *\/` comments in TypeScript/Prisma source while leaving
 * string literals intact (decorator options such as `name: 'email'` are needed).
 */
export function maskCodeComments(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charAt(i);
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      const stop = skipString(text, i);
      out += text.slice(i, stop);
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Given the index of an opening quote, return the index just past the closing quote. */
function skipString(text: string, start: number): number {
  const quote = text[start];
  let j = start + 1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '\\') j += 2;
    else if (ch === quote) return j + 1;
    else if (ch === '\n' && quote !== '`') return j;
    else j++;
  }
  return text.length;
}

const PAIRS: Record<string, string> = { '(': ')', '{': '}', '[': ']' };

/**
 * Given the index of an opening bracket, return the index of its matching
 * closing bracket, or -1. Quoted strings/identifiers are skipped.
 */
export function findMatching(text: string, openIndex: number): number {
  const open = text[openIndex];
  if (open === undefined) return -1;
  const close = PAIRS[open];
  if (close === undefined) return -1;
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(text, i);
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

export interface Segment {
  text: string;
  /** Offset of `text[0]` within the original string. */
  offset: number;
}

/** Split on `separator` at bracket depth 0, outside quotes. Segments are left-trimmed. */
export function splitTopLevel(text: string, separator: string, baseOffset = 0): Segment[] {
  const segments: Segment[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  const push = (end: number): void => {
    const raw = text.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed.length > 0) segments.push({ text: trimmed, offset: baseOffset + start + lead });
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipString(text, i);
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === separator && depth === 0) {
      push(i);
      start = i + 1;
    }
    i++;
  }
  push(text.length);
  return segments;
}

/** Natural sort so `2_x.sql` < `10_x.sql`. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

/** Locale-independent ordering so the datamap is byte-identical on every machine. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
