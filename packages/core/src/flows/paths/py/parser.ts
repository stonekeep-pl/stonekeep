/**
 * Parser of Python 3 (up to the grammar of 3.13: `match`, the walrus, positional-only parameters, `except*`,
 * type parameters, nested quotes in f-strings). Gives the tree of `ast.ts`. Nothing is evaluated.
 *
 * A statement that is not understood (Python 2 `print x`, a newer grammar) is skipped with its block and
 * counted; when too many are, the file is given up as a whole. Nesting deeper than 300 expressions throws
 * `PySyntaxError` with `too_deep`. No source text ever goes into an error.
 */
import {
  PySyntaxError,
  type PyArg,
  type PyCase,
  type PyCompFor,
  type PyDictItem,
  type PyExpr,
  type PyFile,
  type PyFString,
  type PyHandler,
  type PyName,
  type PyParam,
  type PyPattern,
  type PyStmt,
  type PyString,
  type Span,
} from './ast.js';
import { Places, tokenize, type Token } from './lexer.js';

const MAX_DEPTH = 300;
/** Statements that may stay not understood before the file counts as not read. */
const MAX_SKIPPED = 3;

const KEYWORDS = new Set(
  (
    'False None True and as assert async await break class continue def del elif else except finally for ' +
    'from global if import in is lambda nonlocal not or pass raise return try while with yield'
  ).split(' '),
);
const AUGMENTED = new Set([
  '+=',
  '-=',
  '*=',
  '/=',
  '//=',
  '%=',
  '@=',
  '&=',
  '|=',
  '^=',
  '>>=',
  '<<=',
  '**=',
]);
const COMPARE = new Set(['==', '!=', '<', '>', '<=', '>=', '<>']);

/** This statement is not understood; the parser goes on after it. */
class Bail extends Error {}

class Parser {
  private i = 0;
  private depth = 0;
  private lastEnd = 0;
  statements = 0;
  readonly skipped: Span[] = [];

  constructor(
    private readonly places: Places,
    private readonly tokens: Token[],
  ) {}

  // ---------------------------------------------------------------- tokens

  private get tok(): Token {
    return this.tokens[this.i] ?? (this.tokens[this.tokens.length - 1] as Token);
  }

  /** A call and no property, so that the compiler does not take the answer for lasting. */
  private kind(): Token['t'] {
    return this.tok.t;
  }

  private peek(n = 1): Token {
    return this.tokens[this.i + n] ?? (this.tokens[this.tokens.length - 1] as Token);
  }

  private next(): Token {
    const t = this.tok;
    if (this.i < this.tokens.length - 1) this.i++;
    this.lastEnd = t.end;
    return t;
  }

  private isOp(v: string, t: Token = this.tok): boolean {
    return t.t === 'op' && t.v === v;
  }

  private isWord(v: string, t: Token = this.tok): boolean {
    return t.t === 'name' && t.v === v;
  }

  private eatOp(v: string): boolean {
    if (!this.isOp(v)) return false;
    this.next();
    return true;
  }

  private eatWord(v: string): boolean {
    if (!this.isWord(v)) return false;
    this.next();
    return true;
  }

  private op(v: string): Token {
    if (!this.isOp(v)) throw new Bail();
    return this.next();
  }

  private word(v: string): Token {
    if (!this.isWord(v)) throw new Bail();
    return this.next();
  }

  private name(): Token {
    const t = this.tok;
    if (t.t !== 'name' || KEYWORDS.has(t.v)) throw new Bail();
    return this.next();
  }

  private span(from: Span): Span {
    return { start: from.start, end: this.lastEnd, line: from.line, column: from.column };
  }

  private enter(): void {
    if (++this.depth > MAX_DEPTH)
      throw new PySyntaxError(this.tok.line, this.tok.column, 'too_deep');
  }

  // ---------------------------------------------------------------- statements

  file(): PyStmt[] {
    const out: PyStmt[] = [];
    while (this.kind() !== 'eof') {
      if (this.kind() === 'newline' || this.kind() === 'indent' || this.kind() === 'dedent') {
        // an indent that no block opened belongs to a statement that was skipped
        this.next();
        continue;
      }
      this.statement(out);
    }
    return out;
  }

  /** One logical line, or a compound statement with its blocks. */
  private statement(out: PyStmt[]): void {
    const at = this.i;
    const first = this.tok;
    const before = out.length;
    const depth = this.depth;
    this.statements++;
    try {
      const compound = this.compound();
      if (compound) out.push(compound);
      else this.simpleLine(out);
    } catch (error) {
      if (!(error instanceof Bail)) throw error;
      this.depth = depth;
      out.length = before;
      this.i = at;
      this.skip();
      const span = this.span(first);
      this.skipped.push(span);
      out.push({ kind: 'unknown_stmt', ...span });
    }
  }

  /** To the end of the logical line, and over the block that it opened. */
  private skip(): void {
    while (this.kind() !== 'newline' && this.kind() !== 'eof') {
      // a block on a line that was not understood ended inside it
      if (this.kind() === 'indent' || this.kind() === 'dedent') break;
      this.next();
    }
    if (this.kind() === 'newline') this.next();
    if (this.kind() !== 'indent') return;
    let depth = 0;
    do {
      if (this.kind() === 'indent') depth++;
      else if (this.kind() === 'dedent') depth--;
      this.next();
    } while (depth > 0 && this.kind() !== 'eof');
  }

  private simpleLine(out: PyStmt[]): void {
    for (;;) {
      out.push(this.simple());
      if (!this.eatOp(';')) break;
      if (this.kind() === 'newline' || this.kind() === 'eof') break;
    }
    if (this.kind() === 'eof') return;
    if (this.kind() !== 'newline') throw new Bail();
    this.next();
  }

  private block(): PyStmt[] {
    this.op(':');
    const out: PyStmt[] = [];
    if (this.kind() !== 'newline') {
      this.simpleLine(out);
      return out;
    }
    this.next();
    if (this.kind() !== 'indent') throw new Bail();
    this.next();
    this.enter();
    while (this.kind() !== 'dedent' && this.kind() !== 'eof') {
      if (this.kind() === 'newline' || this.kind() === 'indent') {
        this.next();
        continue;
      }
      this.statement(out);
    }
    this.depth--;
    if (this.kind() === 'dedent') this.next();
    return out;
  }

  private compound(): PyStmt | undefined {
    const t = this.tok;
    if (t.t === 'op' && t.v === '@') return this.decorated();
    if (t.t !== 'name') return undefined;
    switch (t.v) {
      case 'if':
        return this.ifStatement();
      case 'while': {
        this.next();
        const test = this.namedExpr();
        const body = this.block();
        const orelse = this.eatWord('else') ? this.block() : [];
        return { kind: 'while', test, body, orelse, ...this.span(t) };
      }
      case 'for':
        return this.forStatement(false);
      case 'try':
        return this.tryStatement();
      case 'with':
        return this.withStatement(false);
      case 'def':
        return this.def([], false, t);
      case 'class':
        return this.classDef([], t);
      case 'async': {
        const after = this.peek();
        if (this.isWord('def', after)) {
          this.next();
          return this.def([], true, t);
        }
        if (this.isWord('for', after)) {
          this.next();
          return this.forStatement(true, t);
        }
        if (this.isWord('with', after)) {
          this.next();
          return this.withStatement(true, t);
        }
        return undefined;
      }
      case 'match':
        return this.attempt(() => this.matchStatement());
      default:
        return undefined;
    }
  }

  /** A soft keyword: `match` is a statement only when the rest reads as one. */
  private attempt<T>(parse: () => T): T | undefined {
    const at = this.i;
    const depth = this.depth;
    const end = this.lastEnd;
    const skipped = this.skipped.length;
    const statements = this.statements;
    try {
      return parse();
    } catch (error) {
      if (!(error instanceof Bail)) throw error;
      this.i = at;
      this.depth = depth;
      this.lastEnd = end;
      this.skipped.length = skipped;
      this.statements = statements;
      return undefined;
    }
  }

  private decorated(): PyStmt {
    const first = this.tok;
    const decorators: PyExpr[] = [];
    while (this.eatOp('@')) {
      decorators.push(this.namedExpr());
      if (this.kind() !== 'newline') throw new Bail();
      this.next();
    }
    const isAsync = this.eatWord('async');
    if (this.isWord('def')) return this.def(decorators, isAsync, first);
    if (this.isWord('class') && !isAsync) return this.classDef(decorators, first);
    throw new Bail();
  }

  private ifStatement(): PyStmt {
    const t = this.next();
    const test = this.namedExpr();
    const body = this.block();
    let orelse: PyStmt[] = [];
    if (this.isWord('elif')) orelse = [this.ifStatement()];
    else if (this.eatWord('else')) orelse = this.block();
    return { kind: 'if', test, body, orelse, ...this.span(t) };
  }

  private forStatement(isAsync: boolean, first: Token = this.tok): PyStmt {
    this.word('for');
    const target = this.targets();
    this.word('in');
    const iter = this.starExpressions();
    const body = this.block();
    const orelse = this.eatWord('else') ? this.block() : [];
    return { kind: 'for', target, iter, body, orelse, isAsync, ...this.span(first) };
  }

  private tryStatement(): PyStmt {
    const t = this.next();
    const body = this.block();
    const handlers: PyHandler[] = [];
    while (this.isWord('except')) {
      const h = this.next();
      this.eatOp('*');
      let type: PyExpr | null = null;
      let name: string | null = null;
      if (!this.isOp(':')) {
        type = this.starExpressions();
        if (this.eatWord('as')) name = this.name().v;
      }
      const handler = this.block();
      handlers.push({ type, name, body: handler, ...this.span(h) });
    }
    const orelse = this.eatWord('else') ? this.block() : [];
    const finalbody = this.eatWord('finally') ? this.block() : [];
    if (handlers.length === 0 && finalbody.length === 0) throw new Bail();
    return { kind: 'try', body, handlers, orelse, finalbody, ...this.span(t) };
  }

  private withStatement(isAsync: boolean, first: Token = this.tok): PyStmt {
    this.word('with');
    type Item = { context: PyExpr; target: PyExpr | null };
    const item = (): Item => {
      const context = this.expr();
      const target = this.eatWord('as') ? this.target() : null;
      return { context, target };
    };
    // `with (open(a) as f, open(b) as g):`
    const grouped = this.isOp('(')
      ? this.attempt(() => {
          this.op('(');
          const items = [item()];
          while (this.eatOp(',')) {
            if (this.isOp(')')) break;
            items.push(item());
          }
          this.op(')');
          if (!this.isOp(':')) throw new Bail();
          return items;
        })
      : undefined;
    const items = grouped ?? [item()];
    if (!grouped) while (this.eatOp(',')) items.push(item());
    const body = this.block();
    return { kind: 'with', items, body, isAsync, ...this.span(first) };
  }

  /** `[T, *Ts, **P]` after the name of a function or a class. */
  private typeParams(): void {
    if (!this.isOp('[')) return;
    let depth = 0;
    do {
      if (this.isOp('[')) depth++;
      else if (this.isOp(']')) depth--;
      else if (this.kind() === 'newline' || this.kind() === 'eof') throw new Bail();
      this.next();
    } while (depth > 0);
  }

  private def(decorators: PyExpr[], isAsync: boolean, first: Token): PyStmt {
    this.word('def');
    const name = this.name();
    this.typeParams();
    this.op('(');
    const params = this.params(')', true);
    this.op(')');
    const returns = this.eatOp('->') ? this.expr() : null;
    const body = this.block();
    return {
      kind: 'def',
      name: name.v,
      nameSpan: { start: name.start, end: name.end, line: name.line, column: name.column },
      params,
      returns,
      body,
      decorators,
      isAsync,
      ...this.span(first),
    };
  }

  private params(close: string, typed: boolean): PyParam[] {
    const out: PyParam[] = [];
    let mode: PyParam['mode'] = 'pos';
    while (!this.isOp(close)) {
      const t = this.tok;
      if (this.eatOp('/')) {
        // the ones before it are given by place only: the same to a reader
      } else if (this.eatOp('**')) {
        const name = this.name();
        const annotation = typed && this.eatOp(':') ? this.expr() : undefined;
        out.push({
          name: name.v,
          mode: 'dstar',
          ...(annotation && { annotation }),
          ...this.span(t),
        });
      } else if (this.eatOp('*')) {
        if (!this.isOp(',') && !this.isOp(close)) {
          const name = this.name();
          const annotation = typed && this.eatOp(':') ? (this.eatOp('*'), this.expr()) : undefined;
          out.push({
            name: name.v,
            mode: 'star',
            ...(annotation && { annotation }),
            ...this.span(t),
          });
        }
        mode = 'kw';
      } else {
        const name = this.name();
        const annotation = typed && this.eatOp(':') ? this.expr() : undefined;
        const value = this.eatOp('=') ? this.expr() : undefined;
        out.push({
          name: name.v,
          mode,
          ...(annotation && { annotation }),
          ...(value && { default: value }),
          ...this.span(t),
        });
      }
      if (!this.eatOp(',')) break;
    }
    return out;
  }

  private classDef(decorators: PyExpr[], first: Token): PyStmt {
    this.word('class');
    const name = this.name();
    this.typeParams();
    const bases = this.eatOp('(') ? this.args() : [];
    const body = this.block();
    return { kind: 'class', name: name.v, bases, body, decorators, ...this.span(first) };
  }

  private simple(): PyStmt {
    const t = this.tok;
    if (t.t === 'name')
      switch (t.v) {
        case 'pass':
        case 'break':
        case 'continue':
          this.next();
          return { kind: t.v, ...this.span(t) };
        case 'return': {
          this.next();
          const expr = this.endsStatement() ? null : this.starExpressions();
          return { kind: 'return', expr, ...this.span(t) };
        }
        case 'raise': {
          this.next();
          const exc = this.endsStatement() ? null : this.expr();
          const cause = exc && this.eatWord('from') ? this.expr() : null;
          return { kind: 'raise', exc, cause, ...this.span(t) };
        }
        case 'global':
        case 'nonlocal': {
          this.next();
          const names = [this.name().v];
          while (this.eatOp(',')) names.push(this.name().v);
          return { kind: t.v, names, ...this.span(t) };
        }
        case 'del': {
          this.next();
          const one = this.starExpressions();
          const targets = one.kind === 'tuple' ? one.items : [one];
          return { kind: 'del', targets, ...this.span(t) };
        }
        case 'assert': {
          this.next();
          const test = this.expr();
          const message = this.eatOp(',') ? this.expr() : null;
          return { kind: 'assert', test, message, ...this.span(t) };
        }
        case 'import':
          return this.importStatement();
        case 'from':
          return this.fromStatement();
        case 'type': {
          // `type Alias = …` says nothing about values
          const alias = this.attempt(() => {
            this.next();
            this.name();
            this.typeParams();
            this.op('=');
            this.expr();
            return true;
          });
          if (alias) return { kind: 'pass', ...this.span(t) };
          break;
        }
      }
    return this.expressionStatement();
  }

  private endsStatement(): boolean {
    return this.kind() === 'newline' || this.kind() === 'eof' || this.isOp(';');
  }

  private dotted(): string {
    let out = this.name().v;
    while (this.isOp('.')) {
      this.next();
      out += `.${this.name().v}`;
    }
    return out;
  }

  private importStatement(): PyStmt {
    const t = this.next();
    const names: { module: string; alias: string | null }[] = [];
    do {
      const module = this.dotted();
      names.push({ module, alias: this.eatWord('as') ? this.name().v : null });
    } while (this.eatOp(','));
    return { kind: 'import', names, ...this.span(t) };
  }

  private fromStatement(): PyStmt {
    const t = this.next();
    let level = 0;
    for (;;) {
      if (this.eatOp('.')) level++;
      else if (this.eatOp('...')) level += 3;
      else break;
    }
    const module = this.isWord('import') ? '' : this.dotted();
    this.word('import');
    if (this.eatOp('*')) return { kind: 'from', level, module, names: '*', ...this.span(t) };
    const grouped = this.eatOp('(');
    const names: { name: string; alias: string | null }[] = [];
    for (;;) {
      if (grouped && this.isOp(')')) break;
      const name = this.name().v;
      names.push({ name, alias: this.eatWord('as') ? this.name().v : null });
      if (!this.eatOp(',')) break;
    }
    if (grouped) this.op(')');
    if (names.length === 0) throw new Bail();
    return { kind: 'from', level, module, names, ...this.span(t) };
  }

  private expressionStatement(): PyStmt {
    const t = this.tok;
    const first = this.yieldOrStar();
    if (this.eatOp(':')) {
      const annotation = this.expr();
      const value = this.eatOp('=') ? this.yieldOrStar() : null;
      return { kind: 'assign', targets: [first], value, annotation, ...this.span(t) };
    }
    if (this.kind() === 'op' && AUGMENTED.has(this.tok.v)) {
      const op = this.next().v.slice(0, -1);
      const value = this.yieldOrStar();
      return { kind: 'augassign', target: first, op, value, ...this.span(t) };
    }
    if (!this.isOp('=')) return { kind: 'expr', expr: first, ...this.span(t) };
    const all = [first];
    while (this.eatOp('=')) all.push(this.yieldOrStar());
    const value = all.pop() as PyExpr;
    return { kind: 'assign', targets: all, value, ...this.span(t) };
  }

  private yieldOrStar(): PyExpr {
    return this.isWord('yield') ? this.yieldExpr() : this.starExpressions();
  }

  private yieldExpr(): PyExpr {
    const t = this.word('yield');
    if (this.eatWord('from'))
      return { kind: 'yield', expr: this.expr(), isFrom: true, ...this.span(t) };
    const none =
      this.endsStatement() || this.isOp(')') || this.isOp(']') || this.isOp('}') || this.isOp('=');
    return {
      kind: 'yield',
      expr: none ? null : this.starExpressions(),
      isFrom: false,
      ...this.span(t),
    };
  }

  // ---------------------------------------------------------------- match

  private matchStatement(): PyStmt {
    const t = this.word('match');
    const subject = this.starNamedExpressions();
    this.op(':');
    if (this.kind() !== 'newline') throw new Bail();
    this.next();
    if (this.kind() !== 'indent') throw new Bail();
    this.next();
    const cases: PyCase[] = [];
    while (this.isWord('case')) {
      const c = this.next();
      const pattern = this.openPattern();
      const guard = this.eatWord('if') ? this.namedExpr() : null;
      const body = this.block();
      cases.push({ pattern, guard, body, ...this.span(c) });
      while (this.kind() === 'newline') this.next();
    }
    if (cases.length === 0 || this.kind() !== 'dedent') throw new Bail();
    this.next();
    return { kind: 'match', subject, cases, ...this.span(t) };
  }

  private openPattern(): PyPattern {
    const t = this.tok;
    const first = this.starPattern();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.eatOp(',')) {
      if (this.isOp(':') || this.isWord('if')) break;
      items.push(this.starPattern());
    }
    return { kind: 'seq', items, ...this.span(t) };
  }

  private starPattern(): PyPattern {
    const t = this.tok;
    if (!this.eatOp('*')) return this.pattern();
    const name = this.name().v;
    return { kind: 'star', name: name === '_' ? null : name, ...this.span(t) };
  }

  private pattern(): PyPattern {
    const t = this.tok;
    this.enter();
    const first = this.closedPattern();
    let out: PyPattern = first;
    if (this.isOp('|')) {
      const options = [first];
      while (this.eatOp('|')) options.push(this.closedPattern());
      out = { kind: 'or', options, ...this.span(t) };
    }
    if (this.eatWord('as'))
      out = { kind: 'as', pattern: out, name: this.name().v, ...this.span(t) };
    this.depth--;
    return out;
  }

  private closedPattern(): PyPattern {
    const t = this.tok;
    if (t.t === 'number' || t.t === 'string' || t.t === 'fstring' || this.isOp('-')) {
      const expr = this.sum();
      return { kind: 'value', expr, ...this.span(t) };
    }
    if (this.isOp('(') || this.isOp('[')) {
      const close = this.next().v === '(' ? ')' : ']';
      const items: PyPattern[] = [];
      let isList = close === ']';
      while (!this.isOp(close)) {
        items.push(this.starPattern());
        if (!this.eatOp(',')) break;
        isList = true;
      }
      this.op(close);
      const [only] = items;
      if (!isList && only && items.length === 1 && only.kind !== 'star') return only;
      return { kind: 'seq', items, ...this.span(t) };
    }
    if (this.eatOp('{')) {
      const items: { key: PyExpr; pattern: PyPattern }[] = [];
      let rest: string | null = null;
      while (!this.isOp('}')) {
        if (this.eatOp('**')) rest = this.name().v;
        else {
          const key = this.sum();
          this.op(':');
          items.push({ key, pattern: this.pattern() });
        }
        if (!this.eatOp(',')) break;
      }
      this.op('}');
      return { kind: 'map', items, rest, ...this.span(t) };
    }
    if (t.t !== 'name') throw new Bail();
    if (t.v === 'None' || t.v === 'True' || t.v === 'False') {
      this.next();
      return {
        kind: 'value',
        expr: { kind: 'const', value: t.v, ...this.span(t) },
        ...this.span(t),
      };
    }
    const first = this.name();
    let cls: PyExpr = { kind: 'name', name: first.v, ...this.span(first) };
    while (this.isOp('.')) {
      this.next();
      const part = this.name();
      cls = { kind: 'attr', obj: cls, name: part.v, nameSpan: this.span(part), ...this.span(t) };
    }
    if (this.eatOp('(')) {
      const positional: PyPattern[] = [];
      const keywords: { name: string; pattern: PyPattern }[] = [];
      while (!this.isOp(')')) {
        if (this.kind() === 'name' && this.isOp('=', this.peek())) {
          const name = this.name().v;
          this.op('=');
          keywords.push({ name, pattern: this.pattern() });
        } else positional.push(this.pattern());
        if (!this.eatOp(',')) break;
      }
      this.op(')');
      return { kind: 'class', cls, positional, keywords, ...this.span(t) };
    }
    if (cls.kind === 'attr') return { kind: 'value', expr: cls, ...this.span(t) };
    return first.v === '_'
      ? { kind: 'wild', ...this.span(t) }
      : { kind: 'capture', name: first.v, ...this.span(t) };
  }

  // ---------------------------------------------------------------- expressions

  /** `a, *b, c`: a tuple when there is a comma. */
  starExpressions(): PyExpr {
    return this.listed(() => this.starOr(() => this.expr()));
  }

  private starNamedExpressions(): PyExpr {
    return this.listed(() => this.starOr(() => this.namedExpr()));
  }

  private listed(item: () => PyExpr): PyExpr {
    const t = this.tok;
    const first = item();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.eatOp(',')) {
      if (this.endsList()) break;
      items.push(item());
    }
    return { kind: 'tuple', items, ...this.span(t) };
  }

  private endsList(): boolean {
    const t = this.tok;
    if (t.t === 'newline' || t.t === 'eof') return true;
    if (t.t === 'name') return t.v === 'in' || t.v === 'for' || t.v === 'if' || t.v === 'async';
    return t.t === 'op' && /^(?:[)\]}:;=]|[-+*/%@&|^]=|\/\/=|>>=|<<=|\*\*=)$/.test(t.v);
  }

  private starOr(item: () => PyExpr): PyExpr {
    const t = this.tok;
    if (!this.eatOp('*')) return item();
    return { kind: 'starred', expr: this.bitOr(), ...this.span(t) };
  }

  /** What stands left of `=`, after `for` or after `as`: no comparison, so `in` ends it. */
  private targets(): PyExpr {
    return this.listed(() => this.starOr(() => this.bitOr()));
  }

  private target(): PyExpr {
    return this.starOr(() => this.bitOr());
  }

  namedExpr(): PyExpr {
    const t = this.tok;
    if (t.t === 'name' && !KEYWORDS.has(t.v) && this.isOp(':=', this.peek())) {
      this.next();
      this.next();
      const target: PyName = { kind: 'name', name: t.v, ...this.span(t) };
      target.end = t.end;
      const value = this.expr();
      return { kind: 'named', target, value, ...this.span(t) };
    }
    return this.expr();
  }

  expr(): PyExpr {
    this.enter();
    const out = this.ternary();
    this.depth--;
    return out;
  }

  private ternary(): PyExpr {
    const t = this.tok;
    if (this.isWord('lambda')) {
      this.next();
      const params = this.params(':', false);
      this.op(':');
      const body = this.expr();
      return { kind: 'lambda', params, body, ...this.span(t) };
    }
    const then = this.disjunction();
    if (!this.isWord('if')) return then;
    this.next();
    const test = this.disjunction();
    this.word('else');
    const other = this.expr();
    return { kind: 'ifexp', test, then, else: other, ...this.span(t) };
  }

  private disjunction(): PyExpr {
    const t = this.tok;
    const first = this.conjunction();
    if (!this.isWord('or')) return first;
    const values = [first];
    while (this.eatWord('or')) values.push(this.conjunction());
    return { kind: 'bool', op: 'or', values, ...this.span(t) };
  }

  private conjunction(): PyExpr {
    const t = this.tok;
    const first = this.inversion();
    if (!this.isWord('and')) return first;
    const values = [first];
    while (this.eatWord('and')) values.push(this.inversion());
    return { kind: 'bool', op: 'and', values, ...this.span(t) };
  }

  private inversion(): PyExpr {
    const t = this.tok;
    if (!this.isWord('not')) return this.comparison();
    this.next();
    this.enter();
    const expr = this.inversion();
    this.depth--;
    return { kind: 'unary', op: 'not', expr, ...this.span(t) };
  }

  private comparison(): PyExpr {
    const t = this.tok;
    const first = this.bitOr();
    const parts = [first];
    const ops: string[] = [];
    for (;;) {
      const c = this.tok;
      if (c.t === 'op' && COMPARE.has(c.v)) ops.push(this.next().v);
      else if (this.isWord('in')) ops.push(this.next().v);
      else if (this.isWord('is')) {
        this.next();
        ops.push(this.eatWord('not') ? 'is not' : 'is');
      } else if (this.isWord('not') && this.isWord('in', this.peek())) {
        this.next();
        this.next();
        ops.push('not in');
      } else break;
      parts.push(this.bitOr());
    }
    return ops.length === 0 ? first : { kind: 'compare', parts, ops, ...this.span(t) };
  }

  private binary(operators: readonly string[], operand: () => PyExpr): PyExpr {
    const t = this.tok;
    let left = operand();
    while (this.kind() === 'op' && operators.includes(this.tok.v)) {
      const op = this.next().v;
      const right = operand();
      left = { kind: 'binary', op, left, right, ...this.span(t) };
    }
    return left;
  }

  private bitOr(): PyExpr {
    return this.binary(['|'], () =>
      this.binary(['^'], () =>
        this.binary(['&'], () => this.binary(['<<', '>>'], () => this.sum())),
      ),
    );
  }

  private sum(): PyExpr {
    return this.binary(['+', '-'], () =>
      this.binary(['*', '/', '//', '%', '@'], () => this.factor()),
    );
  }

  private factor(): PyExpr {
    const t = this.tok;
    if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '~')) {
      this.next();
      this.enter();
      const expr = this.factor();
      this.depth--;
      return { kind: 'unary', op: t.v, expr, ...this.span(t) };
    }
    const base = this.awaited();
    if (!this.eatOp('**')) return base;
    this.enter();
    const right = this.factor();
    this.depth--;
    return { kind: 'binary', op: '**', left: base, right, ...this.span(t) };
  }

  private awaited(): PyExpr {
    const t = this.tok;
    if (!this.isWord('await')) return this.primary();
    this.next();
    return { kind: 'await', expr: this.primary(), ...this.span(t) };
  }

  private primary(): PyExpr {
    const t = this.tok;
    let e = this.atom();
    for (;;) {
      if (this.isOp('.')) {
        this.next();
        const name = this.tok;
        // a keyword is a name here: `obj.class`, never in real code, and `x.match`
        if (name.t !== 'name') throw new Bail();
        this.next();
        e = { kind: 'attr', obj: e, name: name.v, nameSpan: this.span(name), ...this.span(t) };
      } else if (this.isOp('(')) {
        this.next();
        const args = this.args();
        e = { kind: 'call', callee: e, args, ...this.span(t) };
      } else if (this.isOp('[')) {
        this.next();
        const index = this.subscript();
        this.op(']');
        e = { kind: 'sub', obj: e, index, ...this.span(t) };
      } else return e;
    }
  }

  /** After `(`: the arguments and the closing bracket. */
  private args(): PyArg[] {
    const out: PyArg[] = [];
    this.enter();
    while (!this.isOp(')')) {
      const t = this.tok;
      if (this.eatOp('**')) out.push({ value: this.expr(), star: 2, ...this.span(t) });
      else if (this.eatOp('*')) out.push({ value: this.expr(), star: 1, ...this.span(t) });
      else if (t.t === 'name' && !KEYWORDS.has(t.v) && this.isOp('=', this.peek())) {
        this.next();
        this.next();
        out.push({ value: this.expr(), name: t.v, ...this.span(t) });
      } else {
        let value = this.namedExpr();
        if (this.isWord('for') || this.isWord('async')) value = this.comprehension('gen', value, t);
        out.push({ value, ...this.span(t) });
      }
      if (!this.eatOp(',')) break;
    }
    this.depth--;
    this.op(')');
    return out;
  }

  private subscript(): PyExpr {
    const t = this.tok;
    const item = (): PyExpr => {
      const s = this.tok;
      if (this.isOp('*')) return this.starOr(() => this.expr());
      const lower = this.isOp(':') ? null : this.namedExpr();
      if (!this.isOp(':')) {
        if (!lower) throw new Bail();
        return lower;
      }
      this.next();
      const ends = (): boolean => this.isOp(':') || this.isOp(']') || this.isOp(',');
      const upper = ends() ? null : this.expr();
      const step = this.eatOp(':') && !ends() ? this.expr() : null;
      return { kind: 'slice', lower, upper, step, ...this.span(s) };
    };
    const first = item();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.eatOp(',')) {
      if (this.isOp(']')) break;
      items.push(item());
    }
    return { kind: 'tuple', items, ...this.span(t) };
  }

  private comprehension(
    form: 'list' | 'set' | 'dict' | 'gen',
    elt: PyExpr,
    first: Token,
    value?: PyExpr,
  ): PyExpr {
    const clauses: PyCompFor[] = [];
    while (this.isWord('for') || this.isWord('async')) {
      const isAsync = this.eatWord('async');
      this.word('for');
      const target = this.targets();
      this.word('in');
      const iter = this.disjunction();
      const ifs: PyExpr[] = [];
      while (this.eatWord('if')) {
        const t = this.tok;
        if (t.t === 'name' && !KEYWORDS.has(t.v) && this.isOp(':=', this.peek()))
          ifs.push(this.namedExpr());
        else ifs.push(this.disjunction());
      }
      clauses.push({ target, iter, ifs, isAsync });
    }
    if (clauses.length === 0) throw new Bail();
    return { kind: 'comp', form, elt, ...(value && { value }), clauses, ...this.span(first) };
  }

  private atom(): PyExpr {
    const t = this.tok;
    this.enter();
    try {
      switch (t.t) {
        case 'number':
          this.next();
          return { kind: 'number', ...this.span(t) };
        case 'string':
        case 'fstring':
          return this.strings();
        case 'name': {
          if (t.v === 'None' || t.v === 'True' || t.v === 'False') {
            this.next();
            return { kind: 'const', value: t.v, ...this.span(t) };
          }
          if (KEYWORDS.has(t.v)) throw new Bail();
          this.next();
          return { kind: 'name', name: t.v, ...this.span(t) };
        }
        case 'op':
          break;
        default:
          throw new Bail();
      }
      if (t.v === '...') {
        this.next();
        return { kind: 'const', value: '...', ...this.span(t) };
      }
      if (t.v === '(') {
        this.next();
        if (this.eatOp(')')) return { kind: 'tuple', items: [], ...this.span(t) };
        if (this.isWord('yield')) {
          const y = this.yieldExpr();
          this.op(')');
          return y;
        }
        const first = this.starOr(() => this.namedExpr());
        if (this.isWord('for') || this.isWord('async')) {
          const comp = this.comprehension('gen', first, t);
          this.op(')');
          comp.end = this.lastEnd;
          return comp;
        }
        if (!this.isOp(',')) {
          this.op(')');
          if (first.kind === 'starred') throw new Bail();
          // the brackets belong to it: an edit replaces them too
          return first;
        }
        const items = [first];
        while (this.eatOp(',')) {
          if (this.isOp(')')) break;
          items.push(this.starOr(() => this.namedExpr()));
        }
        this.op(')');
        return { kind: 'tuple', items, ...this.span(t) };
      }
      if (t.v === '[') {
        this.next();
        if (this.eatOp(']')) return { kind: 'list', items: [], ...this.span(t) };
        const first = this.starOr(() => this.namedExpr());
        if (this.isWord('for') || this.isWord('async')) {
          const comp = this.comprehension('list', first, t);
          this.op(']');
          comp.end = this.lastEnd;
          return comp;
        }
        const items = [first];
        while (this.eatOp(',')) {
          if (this.isOp(']')) break;
          items.push(this.starOr(() => this.namedExpr()));
        }
        this.op(']');
        return { kind: 'list', items, ...this.span(t) };
      }
      if (t.v === '{') return this.braces();
      throw new Bail();
    } finally {
      this.depth--;
    }
  }

  private braces(): PyExpr {
    const t = this.next();
    if (this.eatOp('}')) return { kind: 'dict', items: [], ...this.span(t) };
    const items: PyDictItem[] = [];
    const entry = (): PyDictItem | PyExpr => {
      const s = this.tok;
      if (this.eatOp('**')) return { key: null, value: this.bitOr(), ...this.span(s) };
      const key = this.starOr(() => this.namedExpr());
      if (!this.isOp(':')) return key;
      this.next();
      return { key, value: this.expr(), ...this.span(s) };
    };
    const first = entry();
    if ('kind' in first) {
      // a set
      if (this.isWord('for') || this.isWord('async')) {
        const comp = this.comprehension('set', first, t);
        this.op('}');
        comp.end = this.lastEnd;
        return comp;
      }
      const all = [first];
      while (this.eatOp(',')) {
        if (this.isOp('}')) break;
        all.push(this.starOr(() => this.namedExpr()));
      }
      this.op('}');
      return { kind: 'set', items: all, ...this.span(t) };
    }
    if (first.key && (this.isWord('for') || this.isWord('async'))) {
      const comp = this.comprehension('dict', first.key, t, first.value);
      this.op('}');
      comp.end = this.lastEnd;
      return comp;
    }
    items.push(first);
    while (this.eatOp(',')) {
      if (this.isOp('}')) break;
      const one = entry();
      if ('kind' in one) throw new Bail();
      items.push(one);
    }
    this.op('}');
    return { kind: 'dict', items, ...this.span(t) };
  }

  /** `"a" 'b' f"{c}"`: literals side by side are one. */
  private strings(): PyExpr {
    const t = this.tok;
    const all: Token[] = [];
    while (this.kind() === 'string' || this.kind() === 'fstring') all.push(this.next());
    if (all.every((x) => x.t === 'string')) {
      const out: PyString = {
        kind: 'string',
        pieces: all.flatMap((x) => (x.content ? [x.content] : [])),
        isBytes: all.some((x) => x.isBytes === true),
        isRaw: all.some((x) => x.isRaw === true),
        ...this.span(t),
      };
      return out;
    }
    const parts: PyFString['parts'] = [];
    for (const x of all) {
      if (x.t === 'string') {
        if (x.content && x.content.end > x.content.start) parts.push({ lit: x.content });
        continue;
      }
      for (const p of x.parts ?? []) {
        if ('lit' in p) {
          parts.push(p);
          continue;
        }
        parts.push({ expr: this.inner(p.code), span: p.code });
      }
    }
    return { kind: 'fstring', parts, ...this.span(t) };
  }

  /** The expression in `{…}` of an f-string. */
  private inner(code: Span): PyExpr {
    let tokens: Token[];
    try {
      tokens = tokenize(this.places, code.start, code.end, true);
    } catch (error) {
      if (error instanceof PySyntaxError && error.reason !== 'too_deep') throw new Bail();
      throw error;
    }
    const sub = new Parser(this.places, tokens);
    sub.depth = this.depth;
    const e = sub.isWord('yield') ? sub.yieldExpr() : sub.starNamedExpressions();
    if (sub.tok.t !== 'eof') throw new Bail();
    return e;
  }
}

/** Parses Python source text into the tree of `ast.ts`. Throws `PySyntaxError` for a file it cannot read. */
export function parsePython(text: string): PyFile {
  const places = new Places(text);
  const parser = new Parser(places, tokenize(places));
  const body = parser.file();
  const { skipped } = parser;
  // a few lines of an older or newer Python are named; a file that is mostly such lines was not read
  if (skipped.length > MAX_SKIPPED && skipped.length * 5 > parser.statements) {
    const [first] = skipped;
    throw new PySyntaxError(first?.line ?? 1, first?.column ?? 1, 'not_understood');
  }
  return { body, skipped };
}
