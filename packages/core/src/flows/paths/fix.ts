/**
 * Edits that take a field out of a log entry or an AI request. Only these two kinds of sinks: a field
 * sent to a courier or written to the database is there for a purpose, and only a person can tell.
 *
 * An edit is as close to the sink as possible, so that the same value keeps working elsewhere. Where
 * the text was put together before the call, the edit is made there and marked `shared`: the reader
 * has to check who else uses that text. Nothing is written to disk here.
 */
import type { RawFinding } from './engine.js';
import type { Pos } from './ir.js';
import type { Step } from './values.js';

export const OMITTED = '[pominięto]';

export interface Edit {
  file: string;
  start: number;
  end: number;
  text: string;
  /** The changed piece is outside the sink call, so other code may use it too. */
  shared: boolean;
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
const CONTAINERS = new Set(['property', 'element', 'template', 'concat', 'spread']);
const NAME_PATH = /^\$?[\p{L}_$][\p{L}\p{N}_$]*(?:(?:\??\.|->)[\p{L}_$][\p{L}\p{N}_$]*)*$/u;

type TextOf = (file: string) => string | undefined;

const inside = (a: Pos, b: Pos): boolean =>
  a.file === b.file && a.start >= b.start && a.end <= b.end;

/** The edit that takes the field out on this path, or `undefined` when a person has to write it. */
export function editSite(raw: RawFinding, textOf: TextOf): Edit | undefined {
  const { taint, arg, sink } = raw;
  if (sink.kind !== 'log' && sink.kind !== 'ai') return undefined;
  if (taint.field.field === '*') return undefined;
  const isPhp = arg.file.toLowerCase().endsWith('.php');
  const edit = (pos: Pos, text: string): Edit => ({
    file: pos.file,
    start: pos.start,
    end: pos.end,
    text,
    shared: !inside(pos, arg),
  });
  const steps = taint.steps.slice(1);
  const key = keyOf(taint.steps);

  if (taint.limits.includes('whole_object')) {
    if (isPhp) return undefined;
    const at = steps.find((s) => s.kind === 'serialise' || s.kind === 'spread');
    if (at?.kind === 'spread') return edit(after(at.pos), `, ${safeKey(key)}: undefined`);
    // the object sits in a property of the argument: `{ order }`
    const holder = steps.find(
      (s) => (s.kind === 'property' || s.kind === 'element') && inside(s.pos, arg),
    );
    if (holder) return withoutKey(holder.pos, key, textOf, edit, isPhp);
    return withoutKey(at?.pos ?? arg, key, textOf, edit, isPhp);
  }

  const first = steps.find((s) => CONTAINERS.has(s.kind));
  if (!first) {
    const text = slice(arg, textOf);
    return text === undefined ? undefined : edit(arg, `'${OMITTED}'`);
  }
  if (inside(first.pos, arg)) return removeFrom(first, sink.kind === 'ai', textOf, edit, isPhp);

  if (first.kind === 'property' || first.kind === 'spread') {
    const rest = steps.slice(steps.indexOf(first) + 1).filter((s) => CONTAINERS.has(s.kind));
    const last = rest[0];
    // the object arrives whole: leave the field out only here
    const local =
      rest.length === 0
        ? withoutKey(arg, key, textOf, edit, isPhp)
        : last && inside(last.pos, arg) && rest.length === 1
          ? last.kind === 'spread' && !isPhp
            ? edit(after(last.pos), `, ${safeKey(key)}: undefined`)
            : last.kind === 'property'
              ? withoutKey(last.pos, key, textOf, edit, isPhp)
              : undefined
          : undefined;
    if (local) return local;
  }
  return removeFrom(first, false, textOf, edit, isPhp);
}

type MakeEdit = (pos: Pos, text: string) => Edit;

const after = (pos: Pos): Pos => ({ ...pos, start: pos.end });

function keyOf(steps: readonly Step[]): string {
  const property = steps.find((s) => s.kind === 'property' || s.kind === 'spread');
  return property?.name ?? steps[0]?.name ?? '';
}

const safeKey = (key: string): string =>
  /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? key : JSON.stringify(key);

function slice(pos: Pos, textOf: TextOf): string | undefined {
  return textOf(pos.file)?.slice(pos.start, pos.end);
}

/** `order` → `{ ...order, phone: undefined }`; in PHP `array_diff_key($order, ['phone' => true])`. */
function withoutKey(
  pos: Pos,
  key: string,
  textOf: TextOf,
  edit: MakeEdit,
  isPhp: boolean,
): Edit | undefined {
  const whole = slice(pos, textOf);
  if (whole === undefined || key === '') return undefined;
  // `order: dto` / `'order' => $dto` keep their key; `{ order }` gets one
  const named = /^(?:[\p{L}_$][\p{L}\p{N}_$]*|'[^']*'|"[^"]*")\s*(?::|=>)\s*/u.exec(whole);
  const json = /^(?:JSON\.stringify|json_encode|wp_json_encode)\(\s*/.exec(
    whole.slice(named?.[0].length ?? 0),
  );
  const from = (named?.[0].length ?? 0) + (json?.[0].length ?? 0);
  const value = json
    ? (/^[^,()]+/.exec(whole.slice(from))?.[0] ?? '').trimEnd()
    : whole.slice(from);
  if (!NAME_PATH.test(value)) return undefined;
  const at: Pos = { ...pos, start: pos.start + from, end: pos.start + from + value.length };
  if (isPhp) return edit(at, `array_diff_key(${value}, ['${key.replace(/['\\]/g, '')}' => true])`);
  const copy = `{ ...${value}, ${safeKey(key)}: undefined }`;
  const shorthand = !named && !json && isShorthand(pos, textOf);
  return edit(at, shorthand ? `${value}: ${copy}` : copy);
}

/** `{ order }`: the span is a property and not an argument or a list element. */
function isShorthand(pos: Pos, textOf: TextOf): boolean {
  const text = textOf(pos.file) ?? '';
  let depth = 0;
  for (let i = pos.start - 1; i >= 0; i--) {
    const c = text.charAt(i);
    if (c === ')' || c === ']' || c === '}') depth++;
    else if (c === '(' || c === '[' || c === '{') {
      if (depth === 0) return c === '{';
      depth--;
    }
  }
  return false;
}

function removeFrom(
  s: Step,
  isAi: boolean,
  textOf: TextOf,
  edit: MakeEdit,
  isPhp: boolean,
): Edit | undefined {
  const text = textOf(s.pos.file);
  if (text === undefined) return undefined;
  switch (s.kind) {
    case 'template':
      return edit(s.pos, OMITTED);
    case 'concat':
    case 'element':
      return edit(s.pos, `'${OMITTED}'`);
    case 'spread':
      return isPhp || s.name === undefined
        ? undefined
        : edit(after(s.pos), `, ${safeKey(s.name)}: undefined`);
    case 'property': {
      if (isAi && s.name !== undefined && REQUEST_KEYS.has(s.name)) {
        const own = text.slice(s.pos.start, s.pos.end);
        const head = /^[^:=]+(?::|=>)\s*/.exec(own)?.[0];
        return head === undefined
          ? edit(s.pos, `${own}: '${OMITTED}'`)
          : edit({ ...s.pos, start: s.pos.start + head.length }, `'${OMITTED}'`);
      }
      const behind = /^\s*,[^\S\n]*(?:\n[^\S\n]*)?/.exec(text.slice(s.pos.end, s.pos.end + 200));
      if (behind) return edit({ ...s.pos, end: s.pos.end + behind[0].length }, '');
      const before = /,\s*$/.exec(text.slice(Math.max(0, s.pos.start - 200), s.pos.start));
      return edit({ ...s.pos, start: s.pos.start - (before?.[0].length ?? 0) }, '');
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
