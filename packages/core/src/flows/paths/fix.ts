/**
 * Edits that take one field out of a log entry or an AI request. Only these two kinds of sinks: a field
 * sent to a courier or written to the database is there for a purpose, and only a person can tell.
 *
 * A path can usually be cut in several places. `candidates` lists them, the one closest to the sink
 * first: the same value then keeps working everywhere else. `crosses` says whether an edit would also
 * change another path. Whether a fix really takes away this path and nothing else is decided by a new
 * analysis (repair.ts). Nothing is written to disk here.
 */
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
export function candidates(raw: RawFinding, textOf: TextOf): Edit[] {
  const { taint, arg, sink } = raw;
  if (sink.kind !== 'log' && sink.kind !== 'ai') return [];
  if (taint.field.field === '*') return [];
  const out: Edit[] = [];
  const add = (e: Edit | undefined): void => {
    if (e && !out.some((x) => x.start === e.start && x.end === e.end && x.text === e.text))
      out.push(e);
  };
  const steps = taint.steps.slice(1);
  const ctx: Ctx = { raw, textOf, isPhp: arg.file.toLowerCase().endsWith('.php') };
  for (const e of editsAt(arg, steps, raw.within, ctx)) add(e);
  // the same in the functions the value came through: at their call, not inside them
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.kind !== 'argument') continue;
    for (let drop = 0; drop <= raw.within.length; drop++)
      for (const e of editsAt(s.pos, steps.slice(0, i), raw.within.slice(drop), ctx)) add(e);
  }
  // where the text or the object was put together
  const first = steps.find((s) => isContainer(s));
  if (first) add(removeFrom(first, sink.kind === 'ai', ctx));
  return out;
}

/** Would the edit also change what goes along another path? Errs on the side of yes. */
export function crosses(e: Edit, other: RawFinding | Escape): boolean {
  const { taint } = other;
  const places = taint.steps.map((s) => s.pos);
  if ('arg' in other) places.push(other.arg);
  else places.push(other.pos);
  if (e.key === undefined) return places.some((p) => inside(p, e.at));
  if (!places.some((p) => same(p, e.at))) return false;
  return carries(taint, 'within' in other ? other.within : [], e.key);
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
}

const TEXT = new Set(['template', 'concat']);
const isContainer = (s: Step): boolean =>
  s.kind === 'property' || s.kind === 'element' || s.kind === 'spread' || TEXT.has(s.kind);

/** `keys`: where the field sits in the value that stands at `place`, from outside in. */
function* editsAt(
  place: Pos,
  steps: readonly Step[],
  keys: readonly string[],
  ctx: Ctx,
): Generator<Edit | undefined> {
  const isAi = ctx.raw.sink.kind === 'ai';
  const here = steps.filter((s) => isContainer(s) && inside(s.pos, place));
  // properties written out in the call itself, from outside in
  let at = place;
  let holder: Step | undefined;
  let rest = keys;
  for (const s of [...here].reverse()) {
    if (s.kind !== 'property' && s.kind !== 'element') continue;
    const key = s.kind === 'element' ? LIST : s.name;
    if (rest[0] !== key && !(s.kind === 'element' && /^\d+$/.test(rest[0] ?? ''))) continue;
    if (!inside(s.pos, at)) continue;
    holder = s;
    at = s.pos;
    rest = rest.slice(1);
  }
  const spread = here.find((s) => s.kind === 'spread' && inside(s.pos, at));
  if (spread && rest.length === 1 && !ctx.isPhp) yield leaveOutAfter(spread.pos, rest[0], ctx);
  if (rest.length > 0) {
    if (!spread) yield leaveOut(at, rest, ctx);
    return;
  }
  const text = here.find((s) => TEXT.has(s.kind) && inside(s.pos, at));
  // `JSON.stringify(order)`: leave the field out of the object, not the whole text
  yield* ofSerialised(text?.pos ?? at, ctx);
  if (text) yield removeFrom(text, isAi, ctx);
  else if (holder) yield removeFrom(holder, isAi, ctx);
  else if (slice(at, ctx.textOf) !== undefined) yield edit(at, at, `'${OMITTED}'`, undefined, ctx);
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

/** `...order` → `...order, phone: undefined` */
function leaveOutAfter(pos: Pos, key: string | undefined, ctx: Ctx): Edit | undefined {
  if (key === undefined || key === LIST) return undefined;
  const end: Pos = { ...pos, start: pos.end };
  return edit(end, pos, `, ${safeKey(key)}: undefined`, key, ctx);
}

/** The text of an object written by one call: the field is taken out of what it gets. */
function* ofSerialised(pos: Pos, ctx: Ctx): Generator<Edit | undefined> {
  const whole = slice(pos, ctx.textOf);
  const call = whole === undefined ? null : SERIALISERS.exec(whole);
  if (whole === undefined || !call) return;
  const from = call[0].length;
  const value = (/^[^,()]+/.exec(whole.slice(from))?.[0] ?? '').trimEnd();
  if (!NAME_PATH.test(value)) return;
  const { taint } = ctx.raw;
  const inner: Pos = { ...pos, start: pos.start + from, end: pos.start + from + value.length };
  const names = taint.steps.flatMap((s) =>
    s.kind === 'property' && s.name !== undefined && !inside(s.pos, pos) ? [s.name] : [],
  );
  const isWhole = taint.limits.includes('whole_object');
  const keys = isWhole ? [...names.reverse(), taint.field.field] : names.reverse();
  for (let drop = 0; drop < keys.length; drop++) {
    const e = leaveOut(inner, keys.slice(drop), ctx);
    // what is shown as changed is the text as a whole
    if (e) yield { ...e, at: pos };
  }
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
  if (!isName && (NOT_AN_OBJECT.test(value) || (isProperty && !named))) return undefined;
  const span: Pos = { ...pos, start: pos.start + from };
  const isShorthand = isProperty && !named;
  if (isPhp) {
    // what is no array cannot be cut like this
    if (keys.length > 1 || ctx.raw.taint.limits.includes('whole_object')) return undefined;
    const name = key.replace(/['\\]/g, '');
    return edit(span, pos, `array_diff_key(${value}, ['${name}' => true])`, key, ctx);
  }
  let copy: string;
  if (keys[0] === LIST) {
    if (keys.length > 2 || !isName) return undefined;
    copy = `${value}.map((x) => ({ ...x, ${safeKey(key)}: undefined }))`;
  } else {
    // a deeper field needs the value more than once, so it has to be a plain name
    if (keys.includes(LIST) || (keys.length > 1 && !isName)) return undefined;
    copy = without(value, keys);
  }
  return edit(span, pos, isShorthand ? `${value}: ${copy}` : copy, key, ctx);
}

function without(value: string, keys: readonly string[]): string {
  const [key = '', ...rest] = keys;
  const inner = rest.length === 0 ? 'undefined' : without(`${value}${member(key)}`, rest);
  return `{ ...${value}, ${safeKey(key)}: ${inner} }`;
}

const member = (key: string): string =>
  safeKey(key) === key ? `.${key}` : `[${JSON.stringify(key)}]`;

function removeFrom(s: Step, isAi: boolean, ctx: Ctx): Edit | undefined {
  const text = ctx.textOf(s.pos.file);
  if (text === undefined) return undefined;
  const make = (pos: Pos, by: string): Edit => edit(pos, s.pos, by, undefined, ctx);
  switch (s.kind) {
    case 'template':
      return make(s.pos, OMITTED);
    case 'concat':
    case 'element':
      return make(s.pos, `'${OMITTED}'`);
    case 'spread':
      return ctx.isPhp ? undefined : leaveOutAfter(s.pos, s.name, ctx);
    case 'property': {
      if (isAi && s.name !== undefined && REQUEST_KEYS.has(s.name)) {
        const own = text.slice(s.pos.start, s.pos.end);
        const head = /^[^:=]+(?::|=>)\s*/.exec(own)?.[0];
        return head === undefined
          ? make(s.pos, `${own}: '${OMITTED}'`)
          : make({ ...s.pos, start: s.pos.start + head.length }, `'${OMITTED}'`);
      }
      const behind = /^\s*,[^\S\n]*(?:\n[^\S\n]*)?/.exec(text.slice(s.pos.end, s.pos.end + 200));
      if (behind) return make({ ...s.pos, end: s.pos.end + behind[0].length }, '');
      const before = /,\s*$/.exec(text.slice(Math.max(0, s.pos.start - 200), s.pos.start));
      return make({ ...s.pos, start: s.pos.start - (before?.[0].length ?? 0) }, '');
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
