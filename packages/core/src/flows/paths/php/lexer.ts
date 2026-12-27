/**
 * Tokenizer for the subset of PHP 8.3 read by the data-path analysis. It only reads text: nothing is
 * evaluated. A file is broken (and `PhpSyntaxError` is thrown, with a fixed reason code and no source
 * text) only when a string, comment, heredoc or attribute is not closed or when brackets do not match.
 *
 * Offsets are UTF-16 offsets into the input, as JavaScript indexes it.
 */
import type { Span } from './ast.js';
import { PhpSyntaxError } from './ast.js';

export type TokKind = 'html' | 'var' | 'id' | 'num' | 'str' | 'tpl' | 'op' | 'cast' | 'bt' | 'eof';

/** What the tree keeps about a string literal (see PhpString in ast.ts). */
export interface StrInfo {
  value: string | undefined;
  host: string | undefined;
  mask: boolean;
}

export interface TplIndex {
  kind: 'num' | 'id' | 'var';
  /** Range of the index inside the brackets. */
  s: number;
  e: number;
  /** Variable name for `var`, key for `id`. */
  text: string;
}

export interface TplProp {
  s: number;
  e: number;
  name: string;
  nullsafe: boolean;
}

/** An embedded piece of an interpolated string; `s`/`e` are absolute offsets incl. braces. */
export type TplPart =
  | {
      kind: 'simple';
      s: number;
      e: number;
      name: string;
      nameEnd: number;
      index: TplIndex | null;
      prop: TplProp | null;
    }
  | { kind: 'brace'; s: number; e: number; is: number; ie: number }
  | { kind: 'dollar'; s: number; e: number; is: number; ie: number };

export interface TplInfo {
  parts: TplPart[];
  host: string | undefined;
}

interface BaseTok {
  k: 'html' | 'var' | 'id' | 'num' | 'op' | 'cast' | 'bt' | 'eof';
  /** Operator text, identifier text (no leading `\`), variable name (no `$`), normalised cast type. */
  v: string;
  /** Lower-cased identifier. */
  lc: string;
  s: number;
  e: number;
  /** Identifier written with a leading `\`. */
  fq: boolean;
}
export interface StrTok extends Omit<BaseTok, 'k'> {
  k: 'str';
  info: StrInfo;
}
export interface TplTok extends Omit<BaseTok, 'k'> {
  k: 'tpl';
  tpl: TplInfo;
}
export type Token = BaseTok | StrTok | TplTok;

/** Maps offsets to 1-based line/column; cheap for mostly increasing offsets. */
export class LineIndex {
  private readonly starts: number[] = [0];
  private last = 0;
  constructor(text: string) {
    let p = text.indexOf('\n');
    while (p >= 0) {
      this.starts.push(p + 1);
      p = text.indexOf('\n', p + 1);
    }
  }
  private lineIdx(off: number): number {
    const st = this.starts;
    let l = this.last;
    const a = st[l] ?? 0;
    if (off >= a && (l + 1 >= st.length || off < (st[l + 1] ?? Infinity))) return l;
    if (
      l + 1 < st.length &&
      off >= (st[l + 1] ?? Infinity) &&
      (l + 2 >= st.length || off < (st[l + 2] ?? Infinity))
    ) {
      this.last = l + 1;
      return l + 1;
    }
    let lo = 0;
    let hi = st.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((st[mid] ?? 0) <= off) lo = mid;
      else hi = mid - 1;
    }
    l = lo;
    this.last = l;
    return l;
  }
  span(start: number, end: number): Span {
    const l = this.lineIdx(start);
    return { start, end, line: l + 1, column: start - (this.starts[l] ?? 0) + 1 };
  }
  pos(off: number): { line: number; column: number } {
    const l = this.lineIdx(off);
    return { line: l + 1, column: off - (this.starts[l] ?? 0) + 1 };
  }
}

const isIdentStart = (c: number): boolean =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c >= 128;
const isIdentPart = (c: number): boolean => isIdentStart(c) || (c >= 48 && c <= 57);
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

const OPS3 = new Set(['<=>', '**=', '...', '<<=', '>>=', '===', '!==', '??=', '?->']);
const OPS2 = new Set([
  '++',
  '--',
  '->',
  '=>',
  '::',
  '==',
  '!=',
  '<>',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '+=',
  '-=',
  '*=',
  '/=',
  '.=',
  '%=',
  '&=',
  '|=',
  '^=',
  '<<',
  '>>',
  '**',
]);

/** One-character operators that cannot be the start of a longer one, by char code. */
const SINGLE_OPS: (string | undefined)[] = [];
for (const ch of '()[]{},;~@') SINGLE_OPS[ch.charCodeAt(0)] = ch;

const NUM_RE =
  /0[xX][0-9a-fA-F]+(?:_[0-9a-fA-F]+)*|0[bB][01]+(?:_[01]+)*|0[oO][0-7]+(?:_[0-7]+)*|(?:\d+(?:_\d+)*)?(?:\.\d+(?:_\d+)*)?(?:[eE][+-]?\d+(?:_\d+)*)?/y;
const CAST_RE =
  /\([ \t]*(int|integer|bool|boolean|float|double|real|string|binary|array|object|unset)[ \t]*\)/iy;
const HEREDOC_RE =
  /<<<[ \t]*(?:'([A-Za-z_\x80-￿][\w\x80-￿]*)'|"([A-Za-z_\x80-￿][\w\x80-￿]*)"|([A-Za-z_\x80-￿][\w\x80-￿]*))\r?\n/y;
const VALUE_RE = /^[A-Za-z_][A-Za-z0-9_.\-:/]{0,79}$/;
const MASK_RE = /^[*xX#• ]+$/;
const URL_RE = /^(?:https?|wss?):\/\/([^/?#]*)([/?#]?)/i;
const HOST_RE = /^[A-Za-z0-9._-]+$/;
/** Longer literals keep no value/host: nothing the analysis needs is that long. */
const MAX_COOK = 2048;

const CAST_TYPES: Record<string, string> = {
  int: 'int',
  integer: 'int',
  bool: 'bool',
  boolean: 'bool',
  float: 'float',
  double: 'float',
  real: 'float',
  string: 'string',
  binary: 'string',
  array: 'array',
  object: 'object',
  unset: 'unset',
};

type CookMode = 'sq' | 'dq' | 'hd' | 'nd';

/** Decodes the escapes of a (short) literal; heredoc/nowdoc bodies lose `indent` leading blanks per line. */
function cook(text: string, from: number, to: number, mode: CookMode, indent: number): string {
  let out = '';
  let i = from;
  let atLineStart = mode === 'hd' || mode === 'nd';
  while (i < to) {
    if (atLineStart && indent > 0) {
      let k = 0;
      while (k < indent && i < to && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) {
        i++;
        k++;
      }
      atLineStart = false;
      continue;
    }
    atLineStart = false;
    const c = text.charCodeAt(i);
    if (c === 10) {
      out += '\n';
      i++;
      atLineStart = mode === 'hd' || mode === 'nd';
      continue;
    }
    if (c !== 92 || mode === 'nd') {
      out += text.charAt(i);
      i++;
      continue;
    }
    const n = text[i + 1];
    if (n === undefined || i + 1 >= to) {
      out += '\\';
      i++;
      continue;
    }
    if (mode === 'sq') {
      if (n === '\\' || n === "'") {
        out += n;
        i += 2;
      } else {
        out += '\\';
        i++;
      }
      continue;
    }
    switch (n) {
      case 'n':
        out += '\n';
        i += 2;
        break;
      case 't':
        out += '\t';
        i += 2;
        break;
      case 'r':
        out += '\r';
        i += 2;
        break;
      case 'v':
        out += '\v';
        i += 2;
        break;
      case 'e':
        out += '\x1b';
        i += 2;
        break;
      case 'f':
        out += '\f';
        i += 2;
        break;
      case '\\':
        out += '\\';
        i += 2;
        break;
      case '$':
        out += '$';
        i += 2;
        break;
      case '"':
        if (mode === 'dq') out += '"';
        else out += '\\"';
        i += 2;
        break;
      case 'x': {
        const m = /^[0-9a-fA-F]{1,2}/.exec(text.slice(i + 2, Math.min(to, i + 4)));
        if (m) {
          out += String.fromCharCode(parseInt(m[0], 16));
          i += 2 + m[0].length;
        } else {
          out += '\\';
          i++;
        }
        break;
      }
      case 'u': {
        const m = /^\{([0-9a-fA-F]{1,6})\}/.exec(text.slice(i + 2, Math.min(to, i + 11)));
        const cp = m?.[1] === undefined ? -1 : parseInt(m[1], 16);
        if (m && cp >= 0 && cp <= 0x10ffff) {
          out += String.fromCodePoint(cp);
          i += 2 + m[0].length;
        } else {
          out += '\\';
          i++;
        }
        break;
      }
      default: {
        const m = /^[0-7]{1,3}/.exec(text.slice(i + 1, Math.min(to, i + 4)));
        if (m) {
          out += String.fromCharCode(parseInt(m[0], 8) & 255);
          i += 1 + m[0].length;
        } else {
          out += '\\';
          i++;
        }
      }
    }
  }
  return out;
}

/** The host of an absolute http(s) URL at the start of `cooked`; with `cut`, only if the host surely ended. */
function hostOf(cooked: string, cut: boolean): string | undefined {
  const m = URL_RE.exec(cooked);
  if (!m) return undefined;
  let auth = m[1] ?? '';
  const at = auth.lastIndexOf('@');
  if (at >= 0) auth = auth.slice(at + 1);
  const colon = auth.indexOf(':');
  let host: string;
  if (colon >= 0) host = auth.slice(0, colon);
  else {
    if (cut && (m[2] ?? '') === '') return undefined;
    host = auth;
  }
  if (host === '' || !HOST_RE.test(host)) return undefined;
  return host.toLowerCase();
}

/**
 * The host that a command written as a text sends to. Given by the code analysis: a scan reads PHP with the same
 * lexer and does not load the rules for it.
 */
export type CommandHost = (text: string) => string | undefined;

function strInfo(cooked: string, commandHost: CommandHost | undefined): StrInfo {
  return {
    value: VALUE_RE.test(cooked) && !cooked.includes('//') ? cooked : undefined,
    host: hostOf(cooked, false) ?? commandHost?.(cooked),
    mask: MASK_RE.test(cooked),
  };
}

const EMPTY_INFO: StrInfo = { value: undefined, host: undefined, mask: false };

class Lexer {
  private readonly toks: Token[] = [];
  private readonly stack: number[] = [];
  private lines: LineIndex | null = null;

  constructor(
    private readonly text: string,
    private readonly end: number,
    private readonly commandHost?: CommandHost,
  ) {}

  private fail(at: number, reason: string): never {
    this.lines ??= new LineIndex(this.text);
    const p = this.lines.pos(at);
    throw new PhpSyntaxError(p.line, p.column, reason);
  }

  private push(k: BaseTok['k'], v: string, lc: string, s: number, e: number, fq = false): void {
    this.toks.push({ k, v, lc, s, e, fq });
  }

  run(from: number, inPhp: boolean): Token[] {
    const text = this.text;
    const end = this.end;
    let pos = from;
    let php = inPhp;
    while (pos < end) {
      if (!php) {
        pos = this.html(pos);
        php = true;
        continue;
      }
      const c = text.charCodeAt(pos);
      if (c === 32 || c === 10 || c === 13 || c === 9 || c === 12) {
        pos++;
        continue;
      }
      if (c === 36) {
        // `$`
        if (isIdentStart(text.charCodeAt(pos + 1)) && pos + 1 < end) {
          let j = pos + 2;
          while (j < end && isIdentPart(text.charCodeAt(j))) j++;
          this.push('var', text.slice(pos + 1, j), '', pos, j);
          pos = j;
        } else {
          this.push('op', '$', '', pos, pos + 1);
          pos++;
        }
        continue;
      }
      if (
        isIdentStart(c) ||
        (c === 92 && isIdentStart(text.charCodeAt(pos + 1)) && pos + 1 < end)
      ) {
        pos = this.ident(pos);
        // `__halt_compiler`: the identifier ended the token list (it already holds the eof token)
        if (pos < 0) return this.toks;
        continue;
      }
      if (isDigit(c) || (c === 46 && isDigit(text.charCodeAt(pos + 1)))) {
        NUM_RE.lastIndex = pos;
        const m = NUM_RE.exec(text);
        const len = m ? m[0].length : 0;
        if (len > 0 && pos + len <= end) {
          this.push('num', '', '', pos, pos + len);
          pos += len;
          continue;
        }
      }
      switch (c) {
        case 39:
          pos = this.singleQuoted(pos);
          continue;
        case 34:
          pos = this.doubleQuoted(pos);
          continue;
        case 96:
          pos = this.backtick(pos);
          continue;
        case 35: // #
          if (text.charCodeAt(pos + 1) === 91) pos = this.attribute(pos);
          else pos = this.lineComment(pos);
          continue;
        case 47: // /
          if (text.charCodeAt(pos + 1) === 47) {
            pos = this.lineComment(pos);
            continue;
          }
          if (text.charCodeAt(pos + 1) === 42) {
            const close = text.indexOf('*/', pos + 2);
            if (close < 0 || close + 2 > end) this.fail(pos, 'unterminated_comment');
            pos = close + 2;
            continue;
          }
          break;
        case 63: // ?
          if (text.charCodeAt(pos + 1) === 62) {
            this.push('op', ';', '', pos, pos + 2);
            pos += 2;
            if (text.charCodeAt(pos) === 10) pos++;
            else if (text.charCodeAt(pos) === 13 && text.charCodeAt(pos + 1) === 10) pos += 2;
            php = false;
            continue;
          }
          break;
        case 60: // <
          if (text.startsWith('<<<', pos)) {
            const r = this.heredoc(pos);
            if (r >= 0) {
              pos = r;
              continue;
            }
          }
          break;
        case 40: // (
          CAST_RE.lastIndex = pos;
          {
            const m = CAST_RE.exec(text);
            if (m && pos + m[0].length <= end) {
              const t = CAST_TYPES[(m[1] ?? '').toLowerCase()] ?? 'string';
              this.push('cast', t, '', pos, pos + m[0].length);
              pos += m[0].length;
              continue;
            }
          }
          break;
        default:
          break;
      }
      pos = this.operator(pos);
    }
    this.finish(end);
    return this.toks;
  }

  private finish(at: number): void {
    if (this.stack.length > 0) this.fail(at, 'unbalanced_brackets');
    this.push('eof', '', '', at, at);
  }

  /** Inline HTML up to the next open tag; returns the offset after the tag. */
  private html(from: number): number {
    const text = this.text;
    const end = this.end;
    let p = from;
    for (;;) {
      const idx = text.indexOf('<?', p);
      if (idx < 0 || idx >= end) {
        if (end > from) this.push('html', '', '', from, end);
        return end;
      }
      if (text.charCodeAt(idx + 2) === 61) {
        if (idx > from) this.push('html', '', '', from, idx);
        this.push('id', 'echo', 'echo', idx, idx + 3);
        return idx + 3;
      }
      if (text.slice(idx + 2, idx + 5).toLowerCase() === 'php') {
        const w = text.charCodeAt(idx + 5);
        if (idx + 5 >= end || w === 32 || w === 9 || w === 10 || w === 13) {
          if (idx > from) this.push('html', '', '', from, idx);
          let after = idx + 5;
          if (w === 13 && text.charCodeAt(idx + 6) === 10) after += 2;
          else if (idx + 5 < end) after += 1;
          return after;
        }
      }
      p = idx + 2;
    }
  }

  private lineComment(pos: number): number {
    const text = this.text;
    let i = pos;
    while (i < this.end) {
      const c = text.charCodeAt(i);
      if (c === 10 || c === 13) return i;
      if (c === 63 && text.charCodeAt(i + 1) === 62) return i;
      i++;
    }
    return i;
  }

  /** `#[ ... ]` attribute: skipped, with nested brackets and strings. */
  private attribute(pos: number): number {
    const text = this.text;
    let depth = 0;
    let i = pos + 1;
    while (i < this.end) {
      const c = text.charCodeAt(i);
      if (c === 91) depth++;
      else if (c === 93) {
        depth--;
        if (depth === 0) return i + 1;
      } else if (c === 39 || c === 34) {
        i = this.skipQuoted(i, c, this.end);
        if (i < 0) this.fail(pos, 'unterminated_attribute');
        continue;
      }
      i++;
    }
    return this.fail(pos, 'unterminated_attribute');
  }

  /** Index after the closing quote of the string opened at `i`, or -1. */
  private skipQuoted(i: number, quote: number, limit: number): number {
    const text = this.text;
    let j = i + 1;
    while (j < limit) {
      const c = text.charCodeAt(j);
      if (c === 92) j += 2;
      else if (c === quote) return j + 1;
      else j++;
    }
    return -1;
  }

  private ident(pos: number): number {
    const text = this.text;
    const end = this.end;
    const fq = text.charCodeAt(pos) === 92;
    const s = fq ? pos + 1 : pos;
    let j = s;
    for (;;) {
      while (j < end && isIdentPart(text.charCodeAt(j))) j++;
      if (text.charCodeAt(j) === 92 && j + 1 < end && isIdentStart(text.charCodeAt(j + 1))) {
        j++;
        continue;
      }
      break;
    }
    const v = text.slice(s, j);
    const lc = v.toLowerCase();
    this.push('id', v, lc, pos, j, fq);
    if (lc === '__halt_compiler') {
      this.finish(j);
      return -1;
    }
    return j;
  }

  private operator(pos: number): number {
    const text = this.text;
    const c0 = text.charCodeAt(pos);
    const single = SINGLE_OPS[c0];
    if (single !== undefined) {
      // characters that never start a longer operator: no substring needed
      if (c0 === 40 || c0 === 91 || c0 === 123) this.stack.push(c0);
      else if (c0 === 41 || c0 === 93 || c0 === 125) {
        if (this.stack.pop() !== (c0 === 41 ? 40 : c0 === 93 ? 91 : 123))
          this.fail(pos, 'unbalanced_brackets');
      }
      this.push('op', single, '', pos, pos + 1);
      return pos + 1;
    }
    const c3 = text.slice(pos, pos + 3);
    let op: string;
    if (c3.length === 3 && OPS3.has(c3)) op = c3;
    else {
      const c2 = c3.slice(0, 2);
      op = c2.length === 2 && OPS2.has(c2) ? c2 : c3.slice(0, 1);
    }
    if (op.length > 1 && pos + op.length > this.end) op = op.slice(0, 1);
    switch (op) {
      case '(':
      case '[':
      case '{':
        this.stack.push(op.charCodeAt(0));
        break;
      case ')':
      case ']':
      case '}': {
        const open = this.stack.pop();
        const want = op === ')' ? 40 : op === ']' ? 91 : 123;
        if (open !== want) this.fail(pos, 'unbalanced_brackets');
        break;
      }
      default:
        break;
    }
    this.push('op', op, '', pos, pos + op.length);
    return pos + op.length;
  }

  private singleQuoted(pos: number): number {
    const text = this.text;
    const end = this.end;
    let i = pos + 1;
    for (;;) {
      if (i >= end) this.fail(pos, 'unterminated_string');
      const c = text.charCodeAt(i);
      if (c === 92) i += 2;
      else if (c === 39) break;
      else i++;
    }
    const info =
      i - pos <= MAX_COOK ? strInfo(cook(text, pos + 1, i, 'sq', 0), this.commandHost) : EMPTY_INFO;
    this.toks.push({ k: 'str', v: '', lc: '', s: pos, e: i + 1, fq: false, info });
    return i + 1;
  }

  private backtick(pos: number): number {
    const j = this.skipQuoted(pos, 96, this.end);
    if (j < 0) this.fail(pos, 'unterminated_string');
    this.push('bt', '', '', pos, j);
    return j;
  }

  /** Index of the `}` closing a `{` whose content starts at `from`, or -1. */
  private matchBrace(from: number, limit: number): number {
    const text = this.text;
    let depth = 1;
    let i = from;
    while (i < limit) {
      const c = text.charCodeAt(i);
      if (c === 39 || c === 34) {
        const j = this.skipQuoted(i, c, limit);
        if (j < 0) return -1;
        i = j;
        continue;
      }
      if (c === 123) depth++;
      else if (c === 125) {
        depth--;
        if (depth === 0) return i;
      }
      i++;
    }
    return -1;
  }

  /** `$var`, `$var[key]`, `$var->prop` at `i` (text[i] is `$` followed by an identifier start). */
  private simplePart(i: number, limit: number): TplPart {
    const text = this.text;
    let j = i + 1;
    while (j < limit && isIdentPart(text.charCodeAt(j))) j++;
    const name = text.slice(i + 1, j);
    const nameEnd = j;
    let index: TplIndex | null = null;
    let prop: TplProp | null = null;
    let e = j;
    const c = text.charCodeAt(j);
    if (c === 91 && j + 1 < limit) {
      const k = j + 1;
      const d = text.charCodeAt(k);
      let kind: TplIndex['kind'] | null = null;
      let q = k;
      if (d === 36 && isIdentStart(text.charCodeAt(k + 1))) {
        kind = 'var';
        q = k + 2;
        while (q < limit && isIdentPart(text.charCodeAt(q))) q++;
      } else if (isDigit(d) || (d === 45 && isDigit(text.charCodeAt(k + 1)))) {
        kind = 'num';
        q = k + 1;
        while (q < limit && isIdentPart(text.charCodeAt(q))) q++;
      } else if (isIdentStart(d)) {
        kind = 'id';
        q = k + 1;
        while (q < limit && isIdentPart(text.charCodeAt(q))) q++;
      }
      if (kind !== null && text.charCodeAt(q) === 93 && q < limit) {
        index = {
          kind,
          s: k,
          e: q,
          text: kind === 'var' ? text.slice(k + 1, q) : text.slice(k, q),
        };
        e = q + 1;
      }
    } else if (
      (c === 45 &&
        text.charCodeAt(j + 1) === 62 &&
        isIdentStart(text.charCodeAt(j + 2)) &&
        j + 2 < limit) ||
      (c === 63 &&
        text.charCodeAt(j + 1) === 45 &&
        text.charCodeAt(j + 2) === 62 &&
        isIdentStart(text.charCodeAt(j + 3)) &&
        j + 3 < limit)
    ) {
      const nullsafe = c === 63;
      const ps = j + (nullsafe ? 3 : 2);
      let q = ps + 1;
      while (q < limit && isIdentPart(text.charCodeAt(q))) q++;
      prop = { s: ps, e: q, name: text.slice(ps, q), nullsafe };
      e = q;
    }
    return { kind: 'simple', s: i, e, name, nameEnd, index, prop };
  }

  /**
   * Scans interpolated text from `from`. With `quote` >= 0 stops at that unescaped quote (returns its offset);
   * otherwise stops at `limit`. Returns -1 for a missing closing quote or an unclosed `{$`.
   */
  private scanInterp(from: number, limit: number, quote: number, parts: TplPart[]): number {
    const text = this.text;
    let i = from;
    while (i < limit) {
      const c = text.charCodeAt(i);
      if (c === 92) {
        i += 2;
        continue;
      }
      if (c === quote) return i;
      if (c === 36) {
        const n = text.charCodeAt(i + 1);
        if (isIdentStart(n) && i + 1 < limit) {
          const p = this.simplePart(i, limit);
          parts.push(p);
          i = p.e;
          continue;
        }
        if (n === 123) {
          const close = this.matchBrace(i + 2, limit);
          if (close < 0) return -1;
          parts.push({ kind: 'dollar', s: i, e: close + 1, is: i + 2, ie: close });
          i = close + 1;
          continue;
        }
      } else if (c === 123 && text.charCodeAt(i + 1) === 36) {
        const close = this.matchBrace(i + 1, limit);
        if (close < 0) return -1;
        parts.push({ kind: 'brace', s: i, e: close + 1, is: i + 1, ie: close });
        i = close + 1;
        continue;
      }
      i++;
    }
    return quote >= 0 ? -1 : i;
  }

  private tplToken(
    s: number,
    e: number,
    parts: TplPart[],
    bodyStart: number,
    mode: CookMode,
    indent: number,
  ): void {
    const first = parts[0];
    if (first === undefined) return;
    const prefixEnd = first.s;
    const host =
      prefixEnd - bodyStart <= MAX_COOK
        ? hostOf(cook(this.text, bodyStart, prefixEnd, mode, indent), true)
        : undefined;
    this.toks.push({ k: 'tpl', v: '', lc: '', s, e, fq: false, tpl: { parts, host } });
  }

  private doubleQuoted(pos: number): number {
    const parts: TplPart[] = [];
    const close = this.scanInterp(pos + 1, this.end, 34, parts);
    if (close < 0) this.fail(pos, 'unterminated_string');
    if (parts.length === 0) {
      const info =
        close - pos <= MAX_COOK
          ? strInfo(cook(this.text, pos + 1, close, 'dq', 0), this.commandHost)
          : EMPTY_INFO;
      this.toks.push({ k: 'str', v: '', lc: '', s: pos, e: close + 1, fq: false, info });
    } else {
      this.tplToken(pos, close + 1, parts, pos + 1, 'dq', 0);
    }
    return close + 1;
  }

  /** Heredoc/nowdoc at `pos`; returns the offset after the closing label, or -1 when it is not a heredoc. */
  private heredoc(pos: number): number {
    const text = this.text;
    HEREDOC_RE.lastIndex = pos;
    const m = HEREDOC_RE.exec(text);
    if (!m || pos + m[0].length > this.end) return -1;
    const label = m[1] ?? m[2] ?? m[3] ?? '';
    const nowdoc = m[1] !== undefined;
    const bodyStart = pos + m[0].length;
    let lineStart = bodyStart;
    let indent = 0;
    let tokenEnd = -1;
    while (lineStart <= this.end) {
      let j = lineStart;
      while (j < this.end && (text.charCodeAt(j) === 32 || text.charCodeAt(j) === 9)) j++;
      if (
        text.startsWith(label, j) &&
        j + label.length <= this.end &&
        !isIdentPart(text.charCodeAt(j + label.length))
      ) {
        indent = j - lineStart;
        tokenEnd = j + label.length;
        break;
      }
      const nl = text.indexOf('\n', lineStart);
      if (nl < 0 || nl >= this.end) break;
      lineStart = nl + 1;
    }
    if (tokenEnd < 0) this.fail(pos, 'unterminated_heredoc');
    let bodyEnd = lineStart > bodyStart ? lineStart - 1 : bodyStart;
    if (bodyEnd > bodyStart && text.charCodeAt(bodyEnd - 1) === 13) bodyEnd--;
    const parts: TplPart[] = [];
    if (!nowdoc) {
      if (this.scanInterp(bodyStart, bodyEnd, -1, parts) < 0) {
        // an unclosed `{$` inside the body: keep what was found as text
        parts.length = 0;
      }
    }
    if (parts.length === 0) {
      const info =
        bodyEnd - bodyStart <= MAX_COOK
          ? strInfo(cook(text, bodyStart, bodyEnd, nowdoc ? 'nd' : 'hd', indent), this.commandHost)
          : EMPTY_INFO;
      this.toks.push({ k: 'str', v: '', lc: '', s: pos, e: tokenEnd, fq: false, info });
    } else {
      this.tplToken(pos, tokenEnd, parts, bodyStart, 'hd', indent);
    }
    return tokenEnd;
  }
}

/**
 * Tokenizes `text[from, to)`. `inPhp` starts in PHP mode (used for the expressions inside `{$...}`);
 * otherwise the text begins as inline HTML. Throws PhpSyntaxError for a broken file.
 */
export function tokenize(
  text: string,
  from = 0,
  to: number = text.length,
  inPhp = false,
  commandHost?: CommandHost,
): Token[] {
  return new Lexer(text, to, commandHost).run(from, inPhp);
}
