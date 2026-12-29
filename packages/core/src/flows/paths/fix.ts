/**
 * Edits that take one field out of a log entry or an AI request. Only these two kinds of sinks: a field
 * sent to a courier or written to the database is there for a purpose, and only a person can tell.
 *
 * Only the field itself may go. What stands at the place has to be this field and nothing else: in a
 * text, a list or a call with several inputs the one part is cut, and where the parts were put together
 * somewhere else, the edit is made there or not at all.
 *
 * The program has to go on working. Inside the call of the log or the AI service a key may be gone. In
 * other places code may still use the value, so it is replaced by a text and not taken away.
 *
 * A path can usually be cut in several places. `candidates` lists them, the one closest to the sink
 * first: the same value then keeps working everywhere else. `crosses` says whether an edit would also
 * change another path. Whether a fix really takes away this path and nothing else is decided by a new
 * analysis (repair.ts). Nothing is written to disk here.
 */
import { PHP_FILE, PY_FILE } from './files.js';
import type { Escape, RawFinding } from './engine.js';
import type { Pos } from './ir.js';
import type { Step, Taint } from './values.js';

export const OMITTED = '[pominięto]';

export interface Edit {
  file: string;
  start: number;
  end: number;
  text: string;
  /** The changed piece is outside the sink call, so other code may use it too. */
  shared: boolean;
  /** The piece of code the edit is about. */
  at: Pos;
  /** The field is left out of the object at `at`; without it the whole piece goes. */
  key?: string | undefined;
}

/** Parts of an AI request that have to be there: the value is replaced, not the key removed. */
const REQUEST_KEYS = new Set([
  'content',
  'contents',
  'text',
  'input',
  'prompt',
  'system',
  'message',
  'messages',
  'parts',
  'instructions',
]);
const NAME_PATH = /^\$?[\p{L}_$][\p{L}\p{N}_$]*(?:(?:\??\.|->)[\p{L}_$][\p{L}\p{N}_$]*)*$/u;
/** The value is a list, or not an object at all: nothing can be spread. */
const NOT_AN_OBJECT = /^(?:[[{'"`\d]|function\b|async\b|new\b|\(?[^()]*\)?\s*=>)/;

type TextOf = (file: string) => string | undefined;

const inside = (a: Pos, b: Pos): boolean =>
  a.file === b.file && a.start >= b.start && a.end <= b.end;
const same = (a: Pos, b: Pos): boolean =>
  a.file === b.file && a.start === b.start && a.end === b.end;

/** All edits that could take the field out on this path, the least intrusive first. */
export function candidates(
  raw: RawFinding,
  textOf: TextOf,
  isPure: (name: string) => boolean,
): Edit[] {
  const { taint, arg, sink } = raw;
  if (sink.kind !== 'log' && sink.kind !== 'ai') return [];
  // no edit is prepared in Python: its texts and calls are cut by other rules, which nobody wrote yet
  if ([arg, ...taint.steps.map((s) => s.pos)].some((p) => PY_FILE.test(p.file))) return [];
  if (taint.field.field === '*') return [];
  // what came out of code that cannot be seen may be anything: a text, a list, another field
  if (taint.review === true || taint.limits.includes('opaque_call')) return [];
  // two parts of one text have it, and only the way of one of them is known
  if (taint.isTwice === true) return [];
  const out: Edit[] = [];
  const add = (e: Edit | undefined): void => {
    if (e && !out.some((x) => x.start === e.start && x.end === e.end && x.text === e.text))
      out.push(e);
  };
  const steps = taint.steps.slice(1);
  const isWhole = taint.limits.includes('whole_object');
  const isList = taint.steps[0]?.list === true;
  const ctx: Ctx = {
    raw,
    textOf,
    isPhp: PHP_FILE.test(arg.file),
    isPure,
    isWhole,
    own: isWhole ? [...(isList ? [LIST] : []), taint.field.field] : [],
  };
  for (const e of editsAt(arg, steps, ctx, true, false)) add(e);
  // the same in the functions the value came through: at their call, not inside them
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.kind === 'argument')
      for (const e of editsAt(s.pos, steps.slice(0, i), ctx, false, s.isHolder === true)) add(e);
  }
  // where the text or the object was put together, the last such place first
  const containers = steps.filter(isContainer);
  for (let i = containers.length - 1; i >= 0; i--) {
    const s = containers[i];
    if (s && isAloneAt(containers, i, ctx)) for (const e of cut(s, ctx)) add(e);
  }
  return out;
}

/** Every place that a path goes through, where it ends included. */
export const placesOf = (path: RawFinding | Escape): Pos[] => [
  ...path.taint.steps.map((s) => s.pos),
  'arg' in path ? path.arg : path.pos,
];

/**
 * Would the edit also change what goes along another path, one that goes through a place inside the edited
 * piece, or through this very piece when only a key is left out of it? Errs on the side of yes.
 */
export function crosses({ key }: Edit, other: RawFinding | Escape): boolean {
  return key === undefined || carries(other.taint, 'within' in other ? other.within : [], key);
}

function carries(t: Taint, within: readonly string[], key: string): boolean {
  return (
    t.field.field === key ||
    within.includes(key) ||
    t.steps.some((s) => (s.kind === 'property' || s.kind === 'spread') && s.name === key)
  );
}

interface Ctx {
  raw: RawFinding;
  textOf: TextOf;
  isPhp: boolean;
  /** A call of this name only works out its result. */
  isPure: (name: string) => boolean;
  /** The record is passed on as it is; the field is named nowhere in the code. */
  isWhole: boolean;
  /** Keys of the field inside that record. */
  own: readonly string[];
}

/** A step that put the value into a text, an object or a list. */
export const isContainer = (s: Step): boolean =>
  // where an object was put before the field was read from it, the object stands and not the field
  s.isHolder !== true &&
  (s.kind === 'property' ||
    (s.kind === 'element' && s.isPut === true) ||
    s.kind === 'spread' ||
    s.kind === 'template' ||
    s.kind === 'concat' ||
    s.kind === 'mix');

const isIndex = (key: string): boolean => key === LIST || /^\d+$/.test(key);
const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((k, i) => k === b[i] || (isIndex(k) && isIndex(b[i] ?? '')));

/** Keys that objects put around a value, from outside in. */
const keysOf = (containers: readonly Step[]): string[] =>
  [...containers].reverse().flatMap((s) => (s.kind === 'spread' ? [] : [s.name ?? LIST]));

/**
 * Edits of the value that stands at `place`. `steps` lead to it, from inside out. `isSink`: it is the
 * argument of the sink, and `raw.within` says how it looks there.
 */
function* editsAt(
  place: Pos,
  steps: readonly Step[],
  ctx: Ctx,
  isSink: boolean,
  /** The object stands here from which the field is read later on. */
  isObjectHere: boolean,
): Generator<Edit | undefined> {
  const all = steps.filter(isContainer);
  const elsewhere = all.filter((s) => !inside(s.pos, place));
  const here = all.slice(elsewhere.length);
  // the value went through this place, out and in again
  if (here.some((s) => !inside(s.pos, place))) return;
  const { within } = ctx.raw;
  const [first] = here;
  if (first && isAloneAt(all, elsewhere.length, ctx)) {
    yield* cut(first, ctx);
    return;
  }
  if (!first && isReadOut(all, all.length, slice(place, ctx.textOf), ctx)) {
    if (ctx.isWhole) yield* leaveOutOf(place, ctx.own, ctx);
    // an object of such values is more than the value
    // (what a helper wraps around it later does not matter where it is called)
    else if (!isObjectHere && (isSink ? within.length === 0 : canBeText(ctx))) {
      const by = inPlaceOf(slice(place, ctx.textOf), ctx);
      if (by !== undefined) yield edit(place, place, by, undefined, ctx);
    }
    return;
  }
  // a text put together elsewhere has more in it than the field
  if (elsewhere.some((s) => s.kind !== 'property' && s.kind !== 'spread' && s.kind !== 'element'))
    return;
  const keys = [...keysOf(elsewhere), ...ctx.own];
  const path = [...keysOf(here), ...keys];
  const isObject = isSink ? sameKeys(path, within) : sameKeys(keys, within.slice(-keys.length));
  const at = first?.pos ?? place;
  if (isObject && first?.kind === 'spread') {
    if (keys.length === 1 && !ctx.isPhp) yield leaveOutAfter(first.pos, keys[0], ctx);
  } else if (isObject && (!first || first.kind === 'property' || first.kind === 'element'))
    yield leaveOut(at, keys, ctx);
  yield ofSerialised(at, keys, ctx);
}

/** Is it the field itself that was put into the container number `i`, and not a text or an object with it? */
function isAloneAt(containers: readonly Step[], i: number, ctx: Ctx): boolean {
  const s = containers[i];
  return s !== undefined && isReadOut(containers, i, valueIn(s, ctx), ctx);
}

/**
 * `dane.tel` after `dane = { nr, tel }`: the object is left behind, and what `code` gives is the field
 * again. `count`: how many containers there are before this place.
 */
function isReadOut(
  containers: readonly Step[],
  count: number,
  code: string | undefined,
  ctx: Ctx,
): boolean {
  if (count === 0) return true;
  const last = containers[count - 1];
  if (last?.name === undefined || (last.kind !== 'property' && last.kind !== 'element'))
    return false;
  const name = last.name.replace(/[$]/g, '\\$&');
  const reads = new RegExp(`(?:\\.|->|\\[\\s*['"])\\s*${name}(?:['"]\\s*\\])?!?$`);
  return code !== undefined && reads.test(code.trim()) && isAloneAt(containers, count - 1, ctx);
}

/** The code of the value that a step put somewhere, without its key or the braces around it. */
function valueIn(s: Step, ctx: Ctx): string | undefined {
  const piece = slice(s.pos, ctx.textOf);
  if (s.kind === 'template') return piece?.replace(/^\$?\{|\}$/g, '');
  if (s.kind === 'property')
    return piece?.replace(/^(?:[\p{L}_$][\p{L}\p{N}_$]*|'[^']*'|"[^"]*")\s*(?:=>|:(?!:))\s*/u, '');
  return piece;
}

/** Take the field out at the innermost text, object or list it was put into. */
function* cut(s: Step, ctx: Ctx): Generator<Edit | undefined> {
  if (!ctx.isWhole) yield removeFrom(s, ctx.raw.sink.kind === 'ai', ctx);
  else if (s.kind === 'spread') {
    if (!ctx.isPhp && ctx.own.length === 1) yield leaveOutAfter(s.pos, ctx.own[0], ctx);
  } else if (s.kind === 'property' || s.kind === 'element') yield* leaveOutOf(s.pos, ctx.own, ctx);
  else yield ofSerialised(s.pos, ctx.own, ctx);
}

function* leaveOutOf(pos: Pos, keys: readonly string[], ctx: Ctx): Generator<Edit | undefined> {
  // it arrives as an object, or it is a plain variable and what is in it is known
  if (ctx.raw.within.length > 0) yield leaveOut(pos, keys, ctx);
  yield ofSerialised(pos, keys, ctx);
}

/**
 * Is this piece of code one field and nothing more? One variable with its properties, calls with
 * nothing but constants next to it, a constant to fall back to. Anything else may carry other data.
 */
export function isFieldAlone(code: string | undefined, isPhp: boolean): boolean {
  if (code === undefined) return false;
  let s = code.trim();
  if (/[`{}]/.test(s.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, ''))) return false;
  s = s
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, '0')
    .replace(/([(,]\s*)\/(?:[^/\\\n]|\\.)+\/[a-z]*/g, '$10')
    .replace(/(?<![\p{L}\p{N}_$.])-?\d+(?:\.\d+)?/gu, '0')
    .replace(/(?:\?\?|\|\|)\s*(?:0|null|undefined)(?![\p{L}\p{N}_$(.])/gu, '')
    .replace(/(?:^|(?<=[(\s]))\((?:string|int)\)/g, '')
    .replace(/,\s*(?:0|true|false|null)(?=\s*[,)])/g, '')
    .replace(/\(\s*0\s*,/g, '(')
    // in PHP a dot joins two texts
    .replace(/\./g, isPhp ? '+' : '.')
    .replace(/\?\+|\?\.|\?->|->|::/g, '.')
    .replace(/!(?=\s*[.)]|$)/g, '');
  if (/[^\p{L}\p{N}_$.()[\]\s\\]/u.test(s)) return false;
  const words = [...s.matchAll(/(\.\s*)?([\p{L}_$][\p{L}\p{N}_$]*)(\s*\()?/gu)];
  const roots = words.filter(
    (m) => m[1] === undefined && m[3] === undefined && !/^(?:await|new)$/.test(m[2] ?? ''),
  );
  return new Set(roots.map((m) => m[2])).size <= 1;
}

/**
 * A text for the value of this code; `undefined` when there is more in it than the field. A call that
 * may do something else is still made, only its result is not used.
 */
function inPlaceOf(code: string | undefined, ctx: Ctx): string | undefined {
  if (code === undefined || !isFieldAlone(code, ctx.isPhp)) return undefined;
  if (doesNothingElse(code, ctx)) return `'${OMITTED}'`;
  return ctx.isPhp ? undefined : `(${code.trim()}, '${OMITTED}')`;
}

function doesNothingElse(code: string, ctx: Ctx): boolean {
  const bare = code.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
  if (/\b(?:await|new)\b/.test(bare)) return false;
  const calls = bare.matchAll(/([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/gu);
  return [...calls].every((m) => ctx.isPure(m[1] ?? ''));
}

/** A list, in a path of keys. */
export const LIST = '[]';

function edit(pos: Pos, at: Pos, text: string, key: string | undefined, ctx: Ctx): Edit {
  return {
    file: pos.file,
    start: pos.start,
    end: pos.end,
    text,
    shared: !inside(at, ctx.raw.arg),
    at,
    key,
  };
}

const safeKey = (key: string): string =>
  /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? key : JSON.stringify(key);

function slice(pos: Pos, textOf: TextOf): string | undefined {
  return textOf(pos.file)?.slice(pos.start, pos.end);
}

/** What stands for the field after the edit; none when only a text of its own kind would do. */
function instead(at: Pos, ctx: Ctx): string | undefined {
  if (inside(at, ctx.raw.arg)) return 'undefined';
  return canBeText(ctx) ? `'${OMITTED}'` : undefined;
}

/** A date or a number is used with methods that a text does not have. */
const canBeText = (ctx: Ctx): boolean =>
  !/date|birth|dob|urodz|data_?ur|(?:^|_)(?:age|wiek)(?:$|_)|salary|income|amount|kwota|pensja|balance|saldo/i.test(
    ctx.raw.taint.field.field.replace(/([a-z])([A-Z])/g, '$1_$2'),
  );

/** `...order` → `...order, phone: undefined` */
function leaveOutAfter(pos: Pos, key: string | undefined, ctx: Ctx): Edit | undefined {
  if (key === undefined || key === LIST) return undefined;
  const end: Pos = { ...pos, start: pos.end };
  const value = instead(pos, ctx);
  return value === undefined ? undefined : edit(end, pos, `, ${safeKey(key)}: ${value}`, key, ctx);
}

/** The text of an object written by one call: the field is taken out of what it gets. */
function ofSerialised(pos: Pos, keys: readonly string[], ctx: Ctx): Edit | undefined {
  const whole = slice(pos, ctx.textOf);
  if (whole === undefined) return undefined;
  // `dane: JSON.stringify(order)`, `${JSON.stringify(order)}`
  const head = /^(?:(?:[\p{L}_$][\p{L}\p{N}_$]*|'[^']*'|"[^"]*")\s*(?::|=>)\s*|\$\{\s*)?/u.exec(
    whole,
  );
  const start = head?.[0].length ?? 0;
  const call = SERIALISERS.exec(whole.slice(start));
  if (!call) return undefined;
  const from = start + call[0].length;
  const value = (/^[^,()]+/.exec(whole.slice(from))?.[0] ?? '').trimEnd();
  if (!NAME_PATH.test(value)) return undefined;
  const inner: Pos = { ...pos, start: pos.start + from, end: pos.start + from + value.length };
  const e = leaveOut(inner, keys, ctx);
  // what is shown as changed is the text as a whole
  return e && { ...e, at: pos };
}
const SERIALISERS = /^(?:JSON\.stringify|json_encode|wp_json_encode)\(\s*/;

/** `order` → `{ ...order, phone: undefined }`; in PHP `array_diff_key($order, ['phone' => true])`. */
function leaveOut(pos: Pos, keys: readonly string[], ctx: Ctx): Edit | undefined {
  const { textOf, isPhp } = ctx;
  const whole = slice(pos, textOf);
  const key = keys[keys.length - 1];
  if (whole === undefined || key === undefined || key === LIST) return undefined;
  // `order: dto` / `'order' => $dto` keep their key; `{ order }` gets one
  const isProperty = ctx.raw.taint.steps.some((s) => s.kind === 'property' && same(s.pos, pos));
  const named = isProperty
    ? /^(?:[\p{L}_$][\p{L}\p{N}_$]*|'[^']*'|"[^"]*")\s*(?::|=>)\s*/u.exec(whole)
    : null;
  const from = named?.[0].length ?? 0;
  const value = whole.slice(from);
  const isName = NAME_PATH.test(value);
  if (!isName && (NOT_AN_OBJECT.test(value) || (isProperty && !named) || SERIALISERS.test(value)))
    return undefined;
  const span: Pos = { ...pos, start: pos.start + from };
  const isShorthand = isProperty && !named;
  const by = instead(pos, ctx);
  if (by === undefined) return undefined;
  if (isPhp) {
    // what is no array cannot be cut like this
    if (keys.length > 1 || ctx.raw.taint.limits.includes('whole_object')) return undefined;
    const name = key.replace(/['\\]/g, '');
    const text =
      by === 'undefined'
        ? `array_diff_key(${value}, ['${name}' => true])`
        : `array_merge(${value}, ['${name}' => ${by}])`;
    return edit(span, pos, text, key, ctx);
  }
  let copy: string;
  if (keys[0] === LIST) {
    if (keys.length > 2 || !isName) return undefined;
    copy = `${value}.map((x) => ({ ...x, ${safeKey(key)}: ${by} }))`;
  } else {
    // a deeper field needs the value more than once, so it has to be a plain name
    if (keys.includes(LIST) || (keys.length > 1 && !isName)) return undefined;
    copy = without(value, keys, by);
  }
  return edit(span, pos, isShorthand ? `${value}: ${copy}` : copy, key, ctx);
}

function without(value: string, keys: readonly string[], by: string): string {
  const [key = '', ...rest] = keys;
  const inner = rest.length === 0 ? by : without(`${value}${member(key)}`, rest, by);
  return `{ ...${value}, ${safeKey(key)}: ${inner} }`;
}

const member = (key: string): string =>
  safeKey(key) === key ? `.${key}` : `[${JSON.stringify(key)}]`;

function removeFrom(s: Step, isAi: boolean, ctx: Ctx): Edit | undefined {
  const text = ctx.textOf(s.pos.file);
  if (text === undefined) return undefined;
  const make = (pos: Pos, by: string): Edit => edit(pos, s.pos, by, undefined, ctx);
  const value = valueIn(s, ctx);
  const by = s.kind === 'spread' ? '' : inPlaceOf(value, ctx);
  if (by === undefined) return undefined;
  const isCallKept = by !== '' && by !== `'${OMITTED}'`;
  // an input of a function that may need a number or a list
  if (s.kind === 'mix' && s.name !== 'text') return undefined;
  const isOutside = !inside(s.pos, ctx.raw.arg);
  if (isOutside && (s.kind === 'element' || s.kind === 'property') && !canBeText(ctx))
    return undefined;
  switch (s.kind) {
    case 'template':
      return make(s.pos, isCallKept ? `\${${by}}` : OMITTED);
    case 'concat':
    case 'element':
    case 'mix':
      return make(s.pos, by);
    case 'spread':
      return ctx.isPhp ? undefined : leaveOutAfter(s.pos, s.name, ctx);
    case 'property': {
      // code that comes after may use it; a request has to have its texts
      if (isOutside || isCallKept || (isAi && s.name !== undefined && REQUEST_KEYS.has(s.name))) {
        const own = text.slice(s.pos.start, s.pos.end);
        const head = /^[^:=]+(?::|=>)\s*/.exec(own)?.[0];
        return head === undefined
          ? make(s.pos, `${own}: ${by}`)
          : make({ ...s.pos, start: s.pos.start + head.length }, by);
      }
      const before = text.slice(Math.max(0, s.pos.start - 200), s.pos.start);
      const behind = text.slice(s.pos.end, s.pos.end + 200);
      const take = (left = '', right = ''): Edit =>
        make({ ...s.pos, start: s.pos.start - left.length, end: s.pos.end + right.length }, '');
      // the only one there: `{}` is left, and no spaces between the braces
      const open = /([{[(])(\s*)$/.exec(before);
      const close = /^(\s*(?:,\s*)?)([}\])])/.exec(behind);
      if (open && close && `${open[1]}${close[2]}`.match(/^(?:\{\}|\[\]|\(\))$/))
        return take(open[2], close[1]);
      const comma = /^\s*,[^\S\n]*(?:\n[^\S\n]*)?/.exec(behind)?.[0];
      return comma === undefined ? take(/,\s*$/.exec(before)?.[0]) : take('', comma);
    }
    default:
      return undefined;
  }
}

/** Put edits into a text. Edits that touch an earlier one are left for the next round. */
export function applyEdits(text: string, edits: readonly Edit[]): string {
  const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let out = '';
  let at = 0;
  for (const e of ordered) {
    if (e.start < at) continue;
    out += text.slice(at, e.start) + e.text;
    // two insertions at one place: the second one waits
    at = Math.max(e.end, e.start + (e.start === e.end ? 1 : 0));
    if (e.start === e.end) out += text.slice(e.start, at);
  }
  return out + text.slice(at);
}

/** Unified diff of one file. Lines of the project are quoted: it is for the developer's terminal only. */
export function unifiedDiff(file: string, before: string, after: string, context = 2): string {
  const a = before.split('\n');
  const b = after.split('\n');
  const ops = diffLines(a, b);
  const out = [`--- a/${file}`, `+++ b/${file}`];
  let i = 0;
  while (i < ops.length) {
    if (ops[i]?.op === ' ') {
      i++;
      continue;
    }
    const start = Math.max(0, i - context);
    let end = i;
    let same = 0;
    for (let j = i; j < ops.length && same <= context * 2; j++) {
      if (ops[j]?.op === ' ') same++;
      else {
        same = 0;
        end = j;
      }
    }
    const hunk = ops.slice(start, Math.min(ops.length, end + 1 + context));
    const head = hunk[0];
    const count = (op: string): number => hunk.filter((o) => o.op === ' ' || o.op === op).length;
    out.push(
      `@@ -${(head?.a ?? 0) + 1},${count('-')} +${(head?.b ?? 0) + 1},${count('+')} @@`,
      ...hunk.map((o) => o.op + o.line),
    );
    i = start + hunk.length;
  }
  return `${out.join('\n')}\n`;
}

interface LineOp {
  op: ' ' | '-' | '+';
  line: string;
  a: number;
  b: number;
}

/** Common beginning and end aside, a plain longest common subsequence: edits are few and short. */
function diffLines(a: readonly string[], b: readonly string[]): LineOp[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const out: LineOp[] = [];
  const push = (op: LineOp['op'], line: string, i: number, j: number): void => {
    out.push({ op, line, a: i, b: j });
  };
  for (let i = 0; i < head; i++) push(' ', a[i] ?? '', i, i);
  if (x.length * y.length > 4_000_000) {
    x.forEach((l, i) => push('-', l, head + i, head));
    y.forEach((l, j) => push('+', l, head + x.length, head + j));
  } else {
    const len = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--) {
        const row = len[i] as Uint32Array;
        const next = len[i + 1] as Uint32Array;
        row[j] = x[i] === y[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
      }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j])
        push(' ', x[i] ?? '', head + i++, head + j++);
      else if (j >= y.length || (i < x.length && (len[i + 1]?.[j] ?? 0) >= (len[i]?.[j + 1] ?? 0)))
        push('-', x[i] ?? '', head + i++, head + j);
      else push('+', y[j] ?? '', head + i, head + j++);
    }
  }
  for (let t = tail; t > 0; t--) push(' ', a[a.length - t] ?? '', a.length - t, b.length - t);
  return out;
}
