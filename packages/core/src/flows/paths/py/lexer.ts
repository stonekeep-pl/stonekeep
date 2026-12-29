/**
 * Tokens of Python 3: names, numbers, strings, operators, and the three that indentation makes (`newline`,
 * `indent`, `dedent`). The text of a string is never kept, only where it stands. An f-string is cut into
 * its written pieces and the places of the expressions in it; the parser reads those places as code.
 *
 * A broken file throws `PySyntaxError` with a fixed reason code and no source text.
 */
import { PySyntaxError, type PySyntaxReason, type Span } from './ast.js';

export type FPart = { lit: Span } | { code: Span };

export interface Token extends Span {
  t: 'name' | 'number' | 'string' | 'fstring' | 'op' | 'newline' | 'indent' | 'dedent' | 'eof';
  /** The name or the operator. */
  v: string;
  /** `string`: its content without quotes. */
  content?: Span;
  isBytes?: boolean;
  isRaw?: boolean;
  /** `fstring`. */
  parts?: FPart[];
}

/** Brackets inside brackets, and blocks inside blocks: deeper than any code a person writes. */
const MAX_BRACKETS = 400;
const MAX_INDENTS = 200;

const OPERATORS = [
  '**=',
  '//=',
  '>>=',
  '<<=',
  '...',
  '!=',
  '==',
  '<=',
  '>=',
  '->',
  ':=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '@=',
  '**',
  '//',
  '<<',
  '>>',
  '<>',
];
const SINGLE = new Set('+-*/%@&|^~<>()[]{},:.;='.split(''));
const NAME_START = /[\p{L}\p{Nl}_]/u;
const NAME_REST = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}_]/u;
const NUMBER =
  /(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)[jJlL]?/y;
const STRING_PREFIX = /^(?:[rR][bBfFtT]?|[bBfFtT][rR]?|[uU])?$/;

/** Offsets of the first character of each line. */
export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) out.push(i + 1);
  return out;
}

export class Places {
  private readonly starts: number[];
  constructor(readonly text: string) {
    this.starts = lineStarts(text);
  }

  span(start: number, end: number): Span {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.starts[mid] ?? 0) <= start) lo = mid;
      else hi = mid - 1;
    }
    return { start, end, line: lo + 1, column: start - (this.starts[lo] ?? 0) + 1 };
  }

  fail(at: number, reason: PySyntaxReason): never {
    const p = this.span(at, at);
    throw new PySyntaxError(p.line, p.column, reason);
  }
}

const isNameStart = (c: string): boolean =>
  (c >= 'a' && c <= 'z') ||
  (c >= 'A' && c <= 'Z') ||
  c === '_' ||
  (c > '\x7f' && NAME_START.test(c));
const isNameRest = (c: string): boolean =>
  (c >= 'a' && c <= 'z') ||
  (c >= 'A' && c <= 'Z') ||
  (c >= '0' && c <= '9') ||
  c === '_' ||
  (c > '\x7f' && NAME_REST.test(c));

/**
 * `code`: the text between `from` and `to` is one expression (of an f-string): no line ends a statement
 * there, and indentation says nothing.
 */
export function tokenize(
  places: Places,
  from = 0,
  to: number = places.text.length,
  code = false,
): Token[] {
  const { text } = places;
  const out: Token[] = [];
  const push = (t: Token['t'], start: number, end: number, v = ''): Token => {
    const token: Token = { t, v, ...places.span(start, end) };
    out.push(token);
    return token;
  };
  const indents = [0];
  let depth = code ? 1 : 0;
  let i = from;
  let atLineStart = !code;
  // a byte order mark is no character of the code
  if (i === 0 && text.charCodeAt(0) === 0xfeff) i = 1;

  while (i < to) {
    if (atLineStart) {
      // how far in the line begins; a tab goes to the next multiple of eight, as Python counts it
      let column = 0;
      let j = i;
      for (; j < to; j++) {
        const c = text[j];
        if (c === ' ') column++;
        else if (c === '\t') column = (column & ~7) + 8;
        else if (c === '\f') column = 0;
        else break;
      }
      const c = text[j];
      if (j >= to) {
        i = j;
        break;
      }
      // an empty line or a comment alone changes no block
      if (c === '\n' || c === '\r' || c === '#') {
        const end = text.indexOf('\n', j);
        i = end < 0 || end >= to ? to : end + 1;
        continue;
      }
      if (c === '\\' && (text[j + 1] === '\n' || text[j + 1] === '\r')) {
        // a continuation on a line of its own: the next one carries the indentation
        i = text[j + 1] === '\r' && text[j + 2] === '\n' ? j + 3 : j + 2;
        continue;
      }
      const top = indents[indents.length - 1] ?? 0;
      if (column > top) {
        if (indents.length > MAX_INDENTS) places.fail(j, 'too_deep');
        indents.push(column);
        push('indent', j, j);
      } else if (column < top) {
        while ((indents[indents.length - 1] ?? 0) > column) {
          indents.pop();
          push('dedent', j, j);
        }
        if ((indents[indents.length - 1] ?? 0) !== column) places.fail(j, 'indentation');
      }
      i = j;
      atLineStart = false;
      continue;
    }
    const c = text[i] ?? '';
    if (c === ' ' || c === '\t' || c === '\f') {
      i++;
      continue;
    }
    if (c === '\r') {
      i++;
      continue;
    }
    if (c === '\n') {
      if (depth === 0) {
        push('newline', i, i + 1);
        atLineStart = true;
      }
      i++;
      continue;
    }
    if (c === '#') {
      const end = text.indexOf('\n', i);
      i = end < 0 || end > to ? to : end;
      continue;
    }
    if (c === '\\') {
      const next = text[i + 1];
      if (next === '\n') i += 2;
      else if (next === '\r') i += text[i + 2] === '\n' ? 3 : 2;
      else if (i + 1 >= to) i++;
      else places.fail(i, 'unexpected_character');
      continue;
    }
    if (isNameStart(c)) {
      let j = i + 1;
      while (j < to && isNameRest(text[j] ?? '')) j++;
      const quote = text[j];
      // `rb"…"`, `f'…'`: the letters before a quote belong to the string
      if ((quote === '"' || quote === "'") && j - i <= 2 && STRING_PREFIX.test(text.slice(i, j))) {
        i = string(places, out, i, j, to);
        continue;
      }
      push('name', i, j, text.slice(i, j));
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      i = string(places, out, i, i, to);
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && /\d/.test(text[i + 1] ?? ''))) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(text);
      const end = m ? i + m[0].length : i + 1;
      push('number', i, end);
      i = end;
      continue;
    }
    let op: string | undefined;
    for (const candidate of OPERATORS)
      if (text.startsWith(candidate, i)) {
        op = candidate;
        break;
      }
    op ??= SINGLE.has(c) ? c : undefined;
    if (op === undefined) {
      // `!` of `!=` was taken above; `$`, `?` and a backtick are no Python 3
      places.fail(i, 'unexpected_character');
    }
    if (op === '(' || op === '[' || op === '{') {
      if (++depth > MAX_BRACKETS) places.fail(i, 'too_deep');
    } else if (op === ')' || op === ']' || op === '}') {
      if (--depth < (code ? 1 : 0)) places.fail(i, 'unbalanced_bracket');
    }
    push('op', i, i + op.length, op);
    i += op.length;
  }
  if (code) {
    if (depth !== 1) places.fail(to, 'unterminated_bracket');
    push('eof', to, to);
    return out;
  }
  if (depth !== 0) places.fail(to, 'unterminated_bracket');
  const last = out[out.length - 1];
  if (last && last.t !== 'newline') push('newline', to, to);
  while (indents.length > 1) {
    indents.pop();
    push('dedent', to, to);
  }
  push('eof', to, to);
  return out;
}

/** Reads the string whose prefix begins at `start` and whose quote stands at `quoteAt`; gives its end. */
function string(places: Places, out: Token[], start: number, quoteAt: number, to: number): number {
  const { text } = places;
  const prefix = text.slice(start, quoteAt).toLowerCase();
  const q = text[quoteAt] ?? '"';
  const triple = text[quoteAt + 1] === q && text[quoteAt + 2] === q;
  const open = quoteAt + (triple ? 3 : 1);
  const isRaw = prefix.includes('r');
  const isFormat = prefix.includes('f') || prefix.includes('t');
  const parts: FPart[] = [];
  let litFrom = open;
  let i = open;
  const closesAt = (at: number): boolean =>
    text[at] === q && (!triple || (text[at + 1] === q && text[at + 2] === q));
  for (;;) {
    if (i >= to) places.fail(start, 'unterminated_string');
    const c = text[i];
    if (c === '\\') {
      // in a raw string the backslash stays, and the quote after it still does not end the string
      i += 2;
      continue;
    }
    if (c === '\n' && !triple) places.fail(start, 'unterminated_string');
    if (closesAt(i)) break;
    if (isFormat && c === '{') {
      if (text[i + 1] === '{') {
        i += 2;
        continue;
      }
      if (i > litFrom) parts.push({ lit: places.span(litFrom, i) });
      i = replacement(places, parts, i, to, start);
      litFrom = i;
      continue;
    }
    i++;
  }
  const end = i + (triple ? 3 : 1);
  if (isFormat) {
    if (i > litFrom) parts.push({ lit: places.span(litFrom, i) });
    out.push({ t: 'fstring', v: '', ...places.span(start, end), parts });
  } else
    out.push({
      t: 'string',
      v: '',
      ...places.span(start, end),
      content: places.span(open, i),
      isBytes: prefix.includes('b'),
      isRaw,
    });
  return end;
}

/**
 * `{expr!r:spec}` of an f-string, from its `{`. The expression ends at the first `!`, `:`, `=` or `}` that
 * stands in no bracket and no string of its own. Gives the place after the closing `}`.
 */
function replacement(
  places: Places,
  parts: FPart[],
  open: number,
  to: number,
  whole: number,
): number {
  const { text } = places;
  let i = open + 1;
  let depth = 0;
  const from = i;
  let end = -1;
  for (; i < to; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      // a string inside the expression, with the same quotes too (Python 3.12)
      const triple = text[i + 1] === c && text[i + 2] === c;
      let j = i + (triple ? 3 : 1);
      for (; j < to; j++) {
        if (text[j] === '\\') j++;
        else if (text[j] === c && (!triple || (text[j + 1] === c && text[j + 2] === c))) break;
      }
      if (j >= to) places.fail(whole, 'unterminated_string');
      i = j + (triple ? 2 : 0);
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === '}') {
      if (depth === 0) {
        end = i;
        break;
      }
      depth--;
    } else if (depth === 0) {
      if (c === '!' && text[i + 1] !== '=') {
        end = i;
        break;
      }
      if (c === ':') {
        end = i;
        break;
      }
      const before = text[i - 1];
      // `{x=}` shows the expression itself; `==`, `<=`, `>=` and `!=` are comparisons
      if (
        c === '=' &&
        text[i + 1] !== '=' &&
        before !== '=' &&
        before !== '!' &&
        before !== '<' &&
        before !== '>' &&
        /^\s*[}!:]/.test(text.slice(i + 1, i + 40))
      ) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) places.fail(whole, 'unterminated_string');
  parts.push({ code: places.span(from, end) });
  i = end;
  if (text[i] === '=') {
    i++;
    while (text[i] === ' ') i++;
  }
  if (text[i] === '!') {
    i++;
    while (i < to && text[i] !== ':' && text[i] !== '}') i++;
  }
  if (text[i] === ':') {
    // the format: a text of its own, with `{width}` in it now and then
    i++;
    for (; i < to; i++) {
      const c = text[i];
      if (c === '{') i = replacement(places, parts, i, to, whole) - 1;
      else if (c === '}') break;
      else if (c === '\n' && i === to - 1) break;
    }
  }
  if (text[i] !== '}') places.fail(whole, 'unterminated_string');
  return i + 1;
}
