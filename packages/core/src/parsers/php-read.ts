/**
 * What the schema parsers need from PHP source beyond the tree of `flows/paths/php`: the text of a
 * string literal (the tree keeps it only where it looks like an identifier) and the value of a name
 * that the file itself fixes (`const TABLE = 'klienci'`, `$tabela = 'klienci'`).
 *
 * Nothing is run. A value that the file does not fix is `undefined`, and the caller says so.
 */
import type { PhpClass, PhpExpr, Span } from '../flows/paths/php/ast.js';
import { LineIndex } from '../text.js';
import { tick } from '../time-limit.js';

/** A piece of text that stands on one line of the source. */
export interface Piece {
  text: string;
  line: number;
  /** The literal itself breaks the line before this piece. Joined literals do not: `'a' .\n 'b'` is `ab`. */
  br?: true;
}

/** Something a name stands for: an expression and the names that were known where it was written. */
interface Bound {
  expr: PhpExpr;
  env: Env;
}

/** The names whose value a file fixes, as seen from one function. */
export interface Env {
  src: string;
  lines: LineIndex;
  /** Variables that are set once, to something that can be read. `null`: set more than once. */
  vars: Map<string, Bound | Piece[] | null>;
  consts: ReadonlyMap<string, PhpExpr>;
  /** Properties with a default that no method changes. */
  props: ReadonlyMap<string, PhpExpr>;
  /** Name of the class, for `Klient::TABELA` inside `Klient`. */
  className: string;
}

const MAX_DEPTH = 24;

/** Calls `visit` for every node of a tree; a visit that returns `false` keeps out of the node. */
export function walk(node: unknown, visit: (node: Span & { kind?: string }) => unknown): void {
  const stack: unknown[] = [node];
  while (stack.length > 0) {
    tick();
    const next = stack.pop();
    if (Array.isArray(next)) {
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
      continue;
    }
    if (next === null || typeof next !== 'object') continue;
    const item = next as Span & { kind?: string };
    if (typeof item.start === 'number' && typeof item.end === 'number' && visit(item) === false)
      continue;
    const values = Object.values(next);
    for (let i = values.length - 1; i >= 0; i--) {
      const value: unknown = values[i];
      if (value !== null && typeof value === 'object') stack.push(value);
    }
  }
}

/** Every class of a file, also an anonymous one (`return new class extends Migration`). */
export function classesOf(tree: unknown): PhpClass[] {
  const found: PhpClass[] = [];
  walk(tree, (node) => {
    if (node.kind === 'class' && Array.isArray((node as PhpClass).members))
      found.push(node as PhpClass);
  });
  return found;
}

const ESCAPE =
  /\\(?:([nrtvef])|([\\$"])|([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u\{([0-9A-Fa-f]{1,6})\})/g;

/**
 * A line break written as `\n` becomes a tab: the pieces keep the lines of the source, SQL reads a
 * blank, and a name with it inside is still no name.
 */
function unescapeDouble(text: string): string {
  return text.replace(ESCAPE, (_all, space, same, octal, hex, unicode) => {
    if (space !== undefined) return space === 'e' ? '\u001b' : '\t';
    if (same !== undefined) return same as string;
    const code =
      octal !== undefined ? parseInt(octal as string, 8) : parseInt((hex ?? unicode) as string, 16);
    return code === 10 || code === 13 || code > 0x10ffff ? '\t' : String.fromCodePoint(code);
  });
}

type Mode = 'single' | 'double' | 'nowdoc';

/** Where the text of a literal lies between its quotes, and how it is escaped. */
function inside(src: string, node: Span): { from: number; to: number; mode: Mode } | undefined {
  const first = src[node.start];
  if (first === "'" || first === '"') {
    if (node.end - node.start < 2) return undefined;
    return { from: node.start + 1, to: node.end - 1, mode: first === "'" ? 'single' : 'double' };
  }
  if (!src.startsWith('<<<', node.start)) return undefined;
  const headEnd = src.indexOf('\n', node.start);
  if (headEnd === -1 || headEnd >= node.end) return undefined;
  const lastLine = src.lastIndexOf('\n', node.end - 1);
  const mode = src
    .slice(node.start + 3, headEnd)
    .trim()
    .startsWith("'")
    ? 'nowdoc'
    : 'double';
  return { from: headEnd + 1, to: Math.max(headEnd + 1, lastLine), mode };
}

function decode(env: Env, from: number, to: number, mode: Mode): Piece[] {
  const out: Piece[] = [];
  let at = from;
  for (const raw of env.src.slice(from, to).split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const text =
      mode === 'single'
        ? line.replace(/\\(['\\])/g, '$1')
        : mode === 'double'
          ? unescapeDouble(line)
          : line;
    out.push({ text, line: env.lines.lineAt(at), ...(at > from ? { br: true as const } : {}) });
    at += raw.length + 1;
  }
  return out;
}

/** `b` behind `a`: what stands on one line stays one piece. */
function join(a: Piece[], b: readonly Piece[]): Piece[] {
  for (const piece of b) {
    const last = a.at(-1);
    if (last && last.line === piece.line && !piece.br) last.text += piece.text;
    else a.push({ ...piece });
  }
  return a;
}

const SELF = new Set(['self', 'static']);

/**
 * The text an expression stands for, line by line, when the file fixes it: a literal, literals joined
 * with `.`, a string with names inside, a constant of the class, a property with a default, a variable
 * set once.
 */
export function resolve(expr: PhpExpr, env: Env, depth = 0): Piece[] | undefined {
  tick();
  if (depth > MAX_DEPTH) return undefined;
  switch (expr.kind) {
    case 'string': {
      const where = inside(env.src, expr);
      return where && decode(env, where.from, where.to, where.mode);
    }
    case 'number':
      return [{ text: env.src.slice(expr.start, expr.end), line: expr.line }];
    case 'interpolated': {
      const where = inside(env.src, expr);
      const spans = expr.partSpans;
      if (!where || where.mode === 'single' || !spans || spans.length !== expr.parts.length)
        return undefined;
      const out: Piece[] = [];
      let at = where.from;
      for (const [i, part] of expr.parts.entries()) {
        const span = spans[i];
        if (!span || span.start < at || span.end > where.to) return undefined;
        const value = resolve(part, env, depth + 1);
        if (!value) return undefined;
        join(out, decode(env, at, span.start, 'double'));
        // the value takes the place of the name, on the line of the name
        join(out, [
          { text: value.map((p) => p.text).join(' '), line: env.lines.lineAt(span.start) },
        ]);
        at = span.end;
      }
      return join(out, decode(env, at, where.to, 'double'));
    }
    case 'binary': {
      if (expr.op !== '.') return undefined;
      const left = resolve(expr.left, env, depth + 1);
      const right = left && resolve(expr.right, env, depth + 1);
      return left && right ? join(left, right) : undefined;
    }
    case 'variable': {
      const bound = env.vars.get(expr.name);
      if (bound === undefined || bound === null) return undefined;
      if (Array.isArray(bound)) return bound.map((p) => ({ ...p }));
      return resolve(bound.expr, bound.env, depth + 1);
    }
    case 'class_const': {
      if (expr.class.kind !== 'name') return undefined;
      const owner = expr.class.name;
      if (!SELF.has(owner.toLowerCase()) && (env.className === '' || owner !== env.className))
        return undefined;
      const value = env.consts.get(expr.name);
      return value && resolve(value, { ...env, vars: new Map() }, depth + 1);
    }
    case 'property': {
      if (expr.object.kind !== 'variable' || expr.object.name !== 'this' || expr.name === null)
        return undefined;
      const value = env.props.get(expr.name);
      return value && resolve(value, { ...env, vars: new Map() }, depth + 1);
    }
    default:
      return undefined;
  }
}

/** The same as one text. A name is never longer than a line; SQL keeps its lines in `resolve`. */
export function textOf(expr: PhpExpr | undefined, env: Env): string | undefined {
  if (!expr) return undefined;
  return resolve(expr, env)
    ?.map((p) => (p.br ? `\n${p.text}` : p.text))
    .join('');
}

/** Constants of a class, and its properties whose default no method replaces. */
export function namesOfClass(cls: PhpClass): Pick<Env, 'consts' | 'props' | 'className'> {
  const consts = new Map<string, PhpExpr>();
  const props = new Map<string, PhpExpr>();
  for (const m of cls.members) {
    if (m.value === undefined) continue;
    if (m.member === 'const') consts.set(m.name, m.value);
    else if (m.member === 'property' && !m.isStatic) props.set(m.name.replace(/^\$/, ''), m.value);
  }
  walk(cls.members, (node) => {
    if (node.kind !== 'assign') return;
    const target = (node as unknown as { target: PhpExpr }).target;
    if (
      target.kind === 'property' &&
      target.object.kind === 'variable' &&
      target.object.name === 'this' &&
      target.name !== null
    )
      props.delete(target.name);
  });
  return { consts, props, className: cls.name };
}

/**
 * Variables of one function that are set exactly once, by a plain `=`. A variable of a loop, of a
 * closure or of a list is set by the run, so it stands for nothing here.
 */
export function variablesOf(body: unknown, env: Omit<Env, 'vars'>): Env {
  const full: Env = { ...env, vars: new Map() };
  const seen = new Map<string, number>();
  const count = (name: string, by = 1): void => {
    seen.set(name, (seen.get(name) ?? 0) + by);
  };
  const candidates = new Map<string, PhpExpr>();
  const taken = (target: unknown): void =>
    walk(target, (inner) => {
      if (inner.kind === 'variable') count((inner as unknown as { name: string }).name, 2);
    });
  walk(body, (node) => {
    switch (node.kind) {
      case 'assign': {
        const a = node as unknown as {
          target: PhpExpr;
          value: PhpExpr;
          op: string;
          byRef: boolean;
        };
        if (a.target.kind === 'variable') {
          const plain = a.op === '=' && !a.byRef;
          count(a.target.name, plain ? 1 : 2);
          if (plain) candidates.set(a.target.name, a.value);
        } else if (a.target.kind === 'array') taken(a.target);
        break;
      }
      case 'foreach': {
        const f = node as unknown as { key: unknown; value: unknown };
        taken(f.key);
        taken(f.value);
        break;
      }
      case 'closure':
        for (const p of (node as unknown as { params: { name: string }[] }).params)
          count(p.name, 2);
        break;
      case 'unary': {
        const u = node as unknown as { op: string; expr: PhpExpr };
        if ((u.op === '++' || u.op === '--') && u.expr.kind === 'variable') count(u.expr.name, 2);
        break;
      }
      default:
    }
  });
  for (const [name, expr] of candidates)
    if (seen.get(name) === 1) full.vars.set(name, { expr, env: full });
  return full;
}
