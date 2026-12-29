/**
 * Object and array literals of JavaScript and TypeScript, read from the text. Nothing is run and nothing is
 * resolved: a value that is no literal comes back as its text (`String`, `adresSchema`, `new Schema({...})`),
 * and the reader that asked decides what it knows about it.
 *
 * The scanner knows strings, templates, comments and regular expressions, so a brace inside `/\d{2}/` or
 * a quote inside a comment opens nothing. Every loop moves forward by at least one character.
 */
import { tick } from '../time-limit.js';

export type JsNode = JsObject | JsArray | JsString | JsOther;
export interface JsObject {
  kind: 'object';
  props: JsProp[];
  /** Where a `...spread` stands: what it adds is not in this text. */
  spreads: number[];
  start: number;
  end: number;
}
export interface JsArray {
  kind: 'array';
  items: JsNode[];
  start: number;
  end: number;
}
export interface JsString {
  kind: 'string';
  value: string;
  start: number;
  end: number;
}
/** Any other expression, as written. */
export interface JsOther {
  kind: 'other';
  text: string;
  start: number;
  end: number;
}
export interface JsProp {
  key: string;
  keyOffset: number;
  value: JsNode;
  /** `[name]: ...`: the key is made at run time. */
  computed?: true;
  /** `name(v) { ... }`: a function, not a value. */
  method?: true;
}

const MAX_DEPTH = 40;
const CLOSERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
/** Before a `/` these end a value, so the slash divides; after anything else it opens a regular expression. */
const ENDS_VALUE = /[\w$)\]}'"`.]/;
const NOT_A_VALUE = /(?:^|[^\w$.])(?:return|typeof|case|in|of|void|delete|do|else|yield|await)$/;

function isRegexStart(text: string, i: number): boolean {
  let j = i - 1;
  while (j >= 0 && /\s/.test(text.charAt(j))) j--;
  if (j < 0) return true;
  if (!ENDS_VALUE.test(text.charAt(j))) return true;
  return NOT_A_VALUE.test(text.slice(Math.max(0, j - 10), j + 1));
}

/**
 * The index just behind what starts at `i`: a string, a template, a comment, a regular expression, a pair of
 * brackets with all that is inside, or one character.
 */
export function skipToken(text: string, i: number, depth = 0): number {
  const ch = text.charAt(i);
  const next = text.charAt(i + 1);
  const n = text.length;
  if (ch === '/' && next === '/') {
    const end = text.indexOf('\n', i);
    return end === -1 ? n : end;
  }
  if (ch === '/' && next === '*') {
    const end = text.indexOf('*/', i + 2);
    return end === -1 ? n : end + 2;
  }
  if (ch === '"' || ch === "'") {
    let j = i + 1;
    while (j < n) {
      const c = text.charAt(j);
      if (c === '\\') j += 2;
      else if (c === ch) return j + 1;
      else if (c === '\n') return j;
      else j++;
    }
    return n;
  }
  if (ch === '`') {
    let j = i + 1;
    while (j < n) {
      const c = text.charAt(j);
      if (c === '\\') j += 2;
      else if (c === '`') return j + 1;
      else if (c === '$' && text.charAt(j + 1) === '{' && depth < MAX_DEPTH)
        j = skipToken(text, j + 1, depth + 1);
      else j++;
    }
    return n;
  }
  if (ch === '/' && isRegexStart(text, i)) {
    let j = i + 1;
    let inClass = false;
    while (j < n) {
      const c = text.charAt(j);
      if (c === '\\') j += 2;
      else if (c === '\n')
        return i + 1; // no regular expression after all
      else if (c === '[') {
        inClass = true;
        j++;
      } else if (c === ']') {
        inClass = false;
        j++;
      } else if (c === '/' && !inClass) return j + 1;
      else j++;
    }
    return i + 1;
  }
  const closer = CLOSERS[ch];
  if (closer !== undefined) {
    if (depth >= MAX_DEPTH) return n;
    let j = i + 1;
    while (j < n) {
      tick();
      const c = text.charAt(j);
      if (c === closer) return j + 1;
      // a closer of another kind: the text is broken, and the outer pair ends here
      if (c === ')' || c === ']' || c === '}') return j;
      j = skipToken(text, j, depth + 1);
    }
    return n;
  }
  return i + 1;
}

/** The same text and the same length, with comments, strings, templates and regular expressions as blanks. */
export function codeOnly(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    tick();
    const ch = text.charAt(i);
    const opens =
      ch === '"' ||
      ch === "'" ||
      ch === '`' ||
      (ch === '/' &&
        (text.charAt(i + 1) === '/' || text.charAt(i + 1) === '*' || isRegexStart(text, i)));
    if (!opens) {
      out += ch;
      i++;
      continue;
    }
    const end = skipToken(text, i);
    out += text.slice(i, end).replace(/[^\n]/g, ' ');
    i = end;
  }
  return out;
}

function skipBlanks(text: string, i: number): number {
  let j = i;
  while (j < text.length) {
    const ch = text.charAt(j);
    if (/\s/.test(ch)) j++;
    else if (ch === '/' && (text.charAt(j + 1) === '/' || text.charAt(j + 1) === '*'))
      j = skipToken(text, j);
    else break;
  }
  return j;
}

function unescape(body: string): string {
  return body.replace(
    /\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g,
    (_, e: string) => {
      if (e.startsWith('u{'))
        return String.fromCodePoint(Number.parseInt(e.slice(2, -1), 16) || 32);
      if (e.startsWith('u') && e.length === 5)
        return String.fromCharCode(Number.parseInt(e.slice(1), 16));
      if (e.startsWith('x') && e.length === 3)
        return String.fromCharCode(Number.parseInt(e.slice(1), 16));
      return e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e;
    },
  );
}

/** The index of the `,` or of the closing bracket that ends the expression starting at `i`. */
function expressionEnd(text: string, i: number, depth: number): number {
  let j = i;
  while (j < text.length) {
    tick();
    const ch = text.charAt(j);
    if (ch === ',' || ch === ')' || ch === ']' || ch === '}' || ch === ';') return j;
    // `(a) => x`, `a > b`: an arrow is no end
    j = skipToken(text, j, depth);
  }
  return text.length;
}

/** The value that starts at `at` (blanks and comments before it are passed over). */
export function readJsValue(text: string, at: number, depth = 0): JsNode {
  const start = skipBlanks(text, at);
  const ch = text.charAt(start);
  if (depth < MAX_DEPTH && (ch === '{' || ch === '[')) {
    const node = ch === '{' ? readObject(text, start, depth) : readArray(text, start, depth);
    // `{...}.x`, `[...].map(...)`: a literal only when the expression ends behind it
    const behind = skipBlanks(text, node.end);
    if (behind >= text.length || /[,)\]};]/.test(text.charAt(behind))) return node;
  }
  if (
    ch === '"' ||
    ch === "'" ||
    (ch === '`' && !/\$\{/.test(text.slice(start, skipToken(text, start))))
  ) {
    const end = skipToken(text, start);
    const behind = skipBlanks(text, end);
    if (behind >= text.length || /[,)\]};]/.test(text.charAt(behind)))
      return { kind: 'string', value: unescape(text.slice(start + 1, end - 1)), start, end };
  }
  const end = expressionEnd(text, start, depth);
  return { kind: 'other', text: text.slice(start, end).trim(), start, end };
}

function readArray(text: string, open: number, depth: number): JsArray {
  const items: JsNode[] = [];
  let i = open + 1;
  for (;;) {
    tick();
    i = skipBlanks(text, i);
    const ch = text.charAt(i);
    if (i >= text.length || ch === ']')
      return { kind: 'array', items, start: open, end: Math.min(i + 1, text.length) };
    if (ch === ',') {
      i++;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ';')
      return { kind: 'array', items, start: open, end: i };
    const item = readJsValue(text, i, depth + 1);
    items.push(item);
    i = Math.max(item.end, i + 1);
  }
}

const KEY = /[\p{L}_$][\p{L}\p{N}_$]*|\d+(?:\.\d+)?/uy;

function readObject(text: string, open: number, depth: number): JsObject {
  const props: JsProp[] = [];
  const spreads: number[] = [];
  let i = open + 1;
  const done = (end: number): JsObject => ({ kind: 'object', props, spreads, start: open, end });
  for (;;) {
    tick();
    i = skipBlanks(text, i);
    const ch = text.charAt(i);
    if (i >= text.length || ch === '}') return done(Math.min(i + 1, text.length));
    if (ch === ',') {
      i++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === ';') return done(i);
    if (text.startsWith('...', i)) {
      spreads.push(i);
      i = Math.max(expressionEnd(text, i + 3, depth + 1), i + 3);
      continue;
    }
    const keyOffset = i;
    let key: string | undefined;
    let computed = false;
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = skipToken(text, i);
      key = unescape(text.slice(i + 1, end - 1));
      i = end;
    } else if (ch === '[') {
      const end = skipToken(text, i, depth + 1);
      key = text.slice(i + 1, end - 1).trim();
      computed = true;
      i = end;
    } else {
      KEY.lastIndex = i;
      const m = KEY.exec(text);
      if (!m) {
        // not a key: pass over one piece, so that the rest of the object is still read
        i = Math.max(expressionEnd(text, i, depth + 1), i + 1);
        continue;
      }
      key = m[0];
      i = KEY.lastIndex;
      // `get name() {}`, `async name() {}`, `static name`
      const after = skipBlanks(text, i);
      if (/^(?:get|set|async|static)$/.test(key) && /[\p{L}_$'"[*]/u.test(text.charAt(after))) {
        i = Math.max(expressionEnd(text, after, depth + 1), after + 1);
        continue;
      }
    }
    i = skipBlanks(text, i);
    // TypeScript and optional marks have no place in a literal; `?` only before `:`
    if (text.charAt(i) === ':') {
      const value = readJsValue(text, i + 1, depth + 1);
      props.push({ key, keyOffset, value, ...(computed ? { computed: true as const } : {}) });
      i = Math.max(value.end, i + 1);
    } else if (text.charAt(i) === '(') {
      // a method: `validator(v) { ... }`
      const end = expressionEnd(text, i, depth + 1);
      props.push({
        key,
        keyOffset,
        value: { kind: 'other', text: text.slice(i, end), start: i, end },
        method: true,
      });
      i = Math.max(end, i + 1);
    } else {
      // shorthand: `{ adres }`
      const end = expressionEnd(text, i, depth + 1);
      props.push({
        key,
        keyOffset,
        value: { kind: 'other', text: text.slice(keyOffset, end).trim(), start: keyOffset, end },
        ...(computed ? { computed: true as const } : {}),
      });
      i = Math.max(end, i + 1);
    }
  }
}

/** The arguments of a call whose `(` stands at `open`, and the index behind its `)`. */
export function readJsArguments(text: string, open: number): { args: JsNode[]; end: number } {
  const args: JsNode[] = [];
  let i = open + 1;
  for (;;) {
    tick();
    i = skipBlanks(text, i);
    const ch = text.charAt(i);
    if (i >= text.length || ch === ')') return { args, end: Math.min(i + 1, text.length) };
    if (ch === ',') {
      i++;
      continue;
    }
    if (ch === ']' || ch === '}' || ch === ';') return { args, end: i };
    const arg = readJsValue(text, i, 1);
    args.push(arg);
    i = Math.max(arg.end, i + 1);
  }
}

export const propOf = (node: JsObject, key: string): JsNode | undefined =>
  node.props.find((p) => p.key === key && p.computed !== true)?.value;
