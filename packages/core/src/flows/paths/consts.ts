/**
 * Conditions that the code itself settles: `if (WLACZONE)` with `const WLACZONE = false` in the same file,
 * in another file of the project, as a constant of PHP or of a class. Code behind such a condition never
 * runs, so it has no way of data. Only what cannot change counts: a `const` with a written value, a
 * constant of PHP that is defined once and at the top of a file, a frozen object. A variable of the
 * server, a `let`, a setting in an object and the result of a function may be anything.
 */
import type { Expr, Pattern, Program, Stmt } from './ir.js';

const MAX_DEPTH = 8;
/** Constants that the place of the installation sets: what the repository says of them is one case. */
const OF_THE_SERVER = /^(?:WP_|SCRIPT_DEBUG$|SAVEQUERIES$|DISALLOW_|FORCE_SSL|APP_ENV$|APP_DEBUG$)/;
const SERVER_FILE = /(?:^|\/)(?:wp-config[\w.-]*|local-config|config[\w.-]*\.local)\.php$/i;

export class Consts {
  /** `const X = …` of TypeScript and JavaScript, by the symbol. */
  private readonly vars = new Map<string, Expr>();
  /** What a file exports under a name, when it is set once: `file\0name`. */
  private readonly exported = new Map<string, Expr | null>();
  /** `module.exports = …`, when it is set once. */
  private readonly whole = new Map<string, Expr | null>();
  /** Constants of PHP by their full name, without the first `\\`; `null` when two places define one. */
  private readonly php = new Map<string, Expr | null>();
  /** `const { X } = …`: the value as it was when the line ran, whatever the object holds later. */
  private readonly copies = new Set<Expr>();
  /** Names of members that some assignment writes: `x.NAME = …`. */
  private readonly written = new Set<string>();

  constructor(private readonly program: Program) {
    for (const fn of program.fns.values()) {
      const top = fn.module === true;
      for (const s of fn.body) this.statement(s, top, fn.lang === 'php', fn.file);
    }
  }

  private statement(s: Stmt, top: boolean, php: boolean, file: string): void {
    // `namespace X { … }`
    if (s.k === 'block' && top) {
      for (const inner of s.body) this.statement(inner, top, php, file);
      return;
    }
    if (s.k === 'expr') this.defined(s.e, top, php, file);
    // whatever is set anywhere else can be set twice, or not at all
    walk(s, (x) => {
      if (x.k === 'let') {
        if (x.isConst === true && x.value) this.bind(x.pattern, x.value);
      } else if (!STATEMENTS.has(x.k) && !(s.k === 'expr' && x === s.e))
        this.defined(x as Expr, false, php, file);
    });
  }

  private bind(p: Pattern, value: Expr): void {
    if (p.k === 'bind') this.vars.set(p.sym, value);
    if (p.k === 'obj')
      for (const prop of p.props)
        if (prop.key !== null && prop.pattern.k === 'bind') {
          const copy: Expr = { k: 'prop', pos: prop.pos, obj: value, name: prop.key };
          this.vars.set(prop.pattern.sym, copy);
          this.copies.add(copy);
        }
  }

  /** An assignment or `define` that gives a constant or an export its value. */
  private defined(e: Expr, top: boolean, php: boolean, file: string): void {
    const set = (map: Map<string, Expr | null>, key: string, value: Expr | null): void => {
      map.set(key, map.has(key) || !top ? null : value);
    };
    if (e.k === 'assign') {
      const { target } = e;
      if (php) {
        if (target.k === 'global' && !target.name.startsWith('$'))
          set(
            this.php,
            target.ns === undefined ? target.name : `${target.ns}\\${target.name}`,
            isOfServer(target.name, file) ? NOBODY : e.value,
          );
        return;
      }
      if (target.k === 'prop' && !(target.obj.k === 'var' && target.obj.sym.startsWith('exports:')))
        this.written.add(target.name ?? ANY);
      // `exports[name] = …`: what the file exports, nobody can say
      if (target.k === 'prop' && target.name === null && target.obj.k === 'var')
        if (target.obj.sym.startsWith('exports:')) this.whole.set(target.obj.sym.slice(8), null);
      if (target.k === 'var' && target.sym.startsWith('exports:'))
        set(this.whole, target.sym.slice(8), e.value);
      if (
        target.k === 'prop' &&
        target.name !== null &&
        target.obj.k === 'var' &&
        target.obj.sym.startsWith('exports:')
      )
        set(this.exported, `${target.obj.sym.slice(8)}\u0000${target.name}`, e.value);
      return;
    }
    if (php && e.k === 'call' && e.callee.k === 'global' && /^define$/i.test(e.callee.name)) {
      const [name, value] = e.args;
      if (name?.e.k === 'lit' && name.e.str !== undefined && value)
        set(
          this.php,
          name.e.str.replace(/^\\+/, ''),
          isOfServer(name.e.str, file) ? NOBODY : value.e,
        );
    }
  }

  /** Whether the condition is always true or always false; undefined when the code does not settle it. */
  truth(e: Expr, depth = 0): boolean | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const next = (x: Expr | null | undefined): boolean | undefined =>
      x === null || x === undefined ? undefined : this.truth(x, depth + 1);
    switch (e.k) {
      case 'lit':
        if (e.truth !== undefined) return e.truth;
        if (e.nullish === true) return false;
        return e.num === 0 ? false : undefined;
      case 'bool': {
        if (e.op === 'eq' || e.op === 'ne') {
          const [a, b] = e.parts.map((x) => this.valueOf(x, depth + 1));
          // `'1' == 1` is another question
          if (a === undefined || b === undefined || typeof a !== typeof b) return undefined;
          return (a === b) === (e.op === 'eq');
        }
        if (e.op === 'and' || e.op === 'or') {
          const parts = e.parts.map((x) => next(x));
          const decides = e.op === 'or';
          if (parts.includes(decides)) return decides;
          return parts.includes(undefined) ? undefined : !decides;
        }
        if (e.not !== true) return undefined;
        const inner = next(e.parts[0]);
        return inner === undefined ? undefined : !inner;
      }
      case 'alt': {
        const [test] = e.evaluated ?? [];
        const [a, b] = e.options;
        if (test && e.isMatch !== true) {
          const t = next(test);
          if (t === undefined) return undefined;
          // `A && B`, `A ? B : C`
          if (e.options.length === 1) return t ? next(a) : false;
          return e.options.length === 2 ? next(t ? a : b) : undefined;
        }
        if (test || e.options.length !== 2) return undefined;
        // `A || B`
        const first = next(a);
        return first === true ? true : first === false ? next(b) : undefined;
      }
      case 'typed':
      case 'await':
        return e.k === 'typed' ? next(e.e) : undefined;
      case 'var':
        return next(this.vars.get(e.sym));
      case 'ns':
        return e.name === undefined ? undefined : next(this.exportOf(e.file, e.name, depth));
      case 'global':
        return next(this.phpConst(e));
      case 'prop': {
        if (e.name === null) return undefined;
        if (e.obj.k === 'class') return next(this.classConst(e.obj.cls, e.name, 0));
        return next(this.copied(e) ?? this.member(e.obj, e.name, depth + 1));
      }
      default:
        return undefined;
    }
  }

  /**
   * The text, the number or the yes and no that an expression always is: a literal, a member of an enum, or
   * a constant that holds one.
   */
  private valueOf(e: Expr, depth: number): string | number | boolean | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const next = (x: Expr | null | undefined): string | number | boolean | undefined =>
      x === null || x === undefined ? undefined : this.valueOf(x, depth + 1);
    switch (e.k) {
      case 'lit':
        return e.value ?? e.truth;
      case 'typed':
        return next(e.e);
      case 'var':
        return next(this.vars.get(e.sym));
      case 'ns':
        return e.name === undefined ? undefined : next(this.exportOf(e.file, e.name, depth));
      case 'global':
        return next(this.phpConst(e));
      case 'prop':
        if (e.value !== undefined) return e.value;
        if (e.name === null) return undefined;
        if (e.obj.k === 'class') return next(this.classConst(e.obj.cls, e.name, 0));
        return next(this.copied(e) ?? this.member(e.obj, e.name, depth + 1));
      default:
        return undefined;
    }
  }

  /** `DEBUG` in a namespace is the constant of that namespace, and the global one where it has none. */
  private phpConst(e: Extract<Expr, { k: 'global' }>): Expr | null | undefined {
    const name = e.name.replace(/^\\+/, '');
    const own = e.ns === undefined ? undefined : `${e.ns}\\${name}`;
    return own !== undefined && this.php.has(own) ? this.php.get(own) : this.php.get(name);
  }

  private classConst(id: string, name: string, depth: number): Expr | undefined {
    const cls = this.program.classes.get(id);
    if (!cls || depth > 4) return undefined;
    const named = cls.fields.filter((f) => f.name === name && f.isStatic);
    if (named.length > 1 || named.some((f) => f.isConst !== true)) return undefined;
    if (named[0]) return named[0].value;
    for (const base of cls.bases) {
      const found = this.classConst(base, name, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  private exportOf(file: string, name: string, depth: number): Expr | null | undefined {
    const key = `${file}\u0000${name}`;
    if (this.exported.has(key)) return this.exported.get(key);
    const whole = this.whole.get(file);
    return whole ? this.member(whole, name, depth + 1) : undefined;
  }

  /**
   * `const { WLACZONE } = require('./ustawienia')` with `module.exports = { WLACZONE: false }` there: the
   * constant holds what the file wrote, while no line of the project writes a member of that name.
   */
  private copied(e: Extract<Expr, { k: 'prop' }>): Expr | undefined {
    const { obj, name } = e;
    if (!this.copies.has(e) || name === null || obj.k !== 'ns' || obj.name !== undefined)
      return undefined;
    const whole = this.whole.get(obj.file);
    return whole?.k === 'obj' && !this.written.has(name) ? written(whole, name) : undefined;
  }

  /** `name` of an object that cannot change: frozen, or what a module exports as a whole and freezes. */
  private member(obj: Expr, name: string, depth: number): Expr | null | undefined {
    if (depth > MAX_DEPTH) return undefined;
    if (obj.k === 'ns')
      return obj.name === undefined
        ? this.exportOf(obj.file, name, depth)
        : this.memberOf(this.exportOf(obj.file, obj.name, depth), name, depth);
    if (obj.k === 'var') return this.memberOf(this.vars.get(obj.sym), name, depth);
    if (obj.k === 'typed') return this.member(obj.e, name, depth + 1);
    if (obj.k === 'call' && isFreeze(obj)) {
      const inner = obj.args[0]?.e;
      return inner?.k === 'obj'
        ? written(inner, name)
        : inner && this.member(inner, name, depth + 1);
    }
    return obj.k === 'obj' && obj.frozen === true ? written(obj, name) : undefined;
  }

  private memberOf(
    obj: Expr | null | undefined,
    name: string,
    depth: number,
  ): Expr | null | undefined {
    return obj ? this.member(obj, name, depth + 1) : undefined;
  }
}

/** A member whose name the code computes: `x[name] = …`. */
const ANY = '\u0000';
/** Stands for a value that nobody here knows. */
const NOBODY = null;

const isOfServer = (name: string, file: string): boolean =>
  OF_THE_SERVER.test(name) || SERVER_FILE.test(file);

const isFreeze = (e: Extract<Expr, { k: 'call' }>): boolean =>
  e.callee.k === 'prop' &&
  e.callee.name === 'freeze' &&
  e.callee.obj.k === 'global' &&
  e.callee.obj.name === 'Object';

/** The value written under this key, when the object has it once and nothing is spread into it. */
function written(obj: Extract<Expr, { k: 'obj' }>, name: string): Expr | undefined {
  if (obj.props.some((p) => p.spread === true || p.key === null)) return undefined;
  const found = obj.props.filter((p) => p.key === name);
  return found.length === 1 ? found[0]?.value : undefined;
}

type Node = Expr | Stmt;
const STATEMENTS = new Set([
  'let',
  'expr',
  'ret',
  'del',
  'if',
  'loop',
  'block',
  'try',
  'gap',
  'jump',
]);
const SKIPPED = new Set(['pos', 'partPos', 'sql', 'hint', 'format', 'into', 'address']);

/** Every statement and expression inside, the given one first. */
export function walk(root: Node, visit: (x: Node) => void): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const x = stack.pop();
    if (Array.isArray(x)) {
      for (const y of x) stack.push(y);
      continue;
    }
    if (typeof x !== 'object' || x === null) continue;
    if (typeof (x as { k?: unknown }).k === 'string' && 'pos' in x) visit(x as Node);
    for (const [key, y] of Object.entries(x))
      if (!SKIPPED.has(key) && typeof y === 'object' && y !== null) stack.push(y);
  }
}
