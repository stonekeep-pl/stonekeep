/**
 * PHP front end: lowers the tree of `php/parser.ts` into the intermediate language. Functions and
 * classes are found by name in the whole project, as autoloading and `include` would do it, so
 * `include` itself is not followed. Nothing is executed.
 */
import { isSelect, readSql, SQL_HOLE } from './sql-read.js';
import { FlowBudgetError } from '../internal.js';
import {
  isFormValue,
  foreignForms,
  addresses,
  addressPieces,
  hostBefore,
  hostOfCommand,
  marker,
  pieceBefore,
} from './address.js';
import { PHP_RECORD_CLASSES } from './apis.js';
import type {
  Arg,
  Cls,
  Expr,
  Fn,
  ObjProp,
  Param,
  ParamHint,
  Pattern,
  Pos,
  Program,
  Stmt,
} from './ir.js';
import {
  PhpSyntaxError,
  type PhpArg,
  type PhpArray,
  type PhpClass,
  type PhpExpr,
  type PhpFile,
  type PhpParam,
  type PhpStmt,
  type Span,
} from './php/ast.js';
import { phpTextSays } from './cuts.js';
import { NO_ASIDE, unusedPhpMethods, type Aside } from './unused.js';
import { parsePhp } from './php/parser.js';
import { literalFacts, type SourceText } from './ts-front.js';

export interface PhpFrontOptions {
  /** What the files that are not followed say: see `unused.ts`. */
  aside?: (() => Aside) | undefined;
  files: readonly SourceText[];
  program: Program;
  /** Throws when the time for this stage is up. */
  tick(): void;
  /** Has this share of the time for this stage passed? */
  isLate(share: number): boolean;
}

const SUPERGLOBALS = new Set([
  '_POST',
  '_GET',
  '_REQUEST',
  '_COOKIE',
  '_SERVER',
  '_ENV',
  '_SESSION',
  '_FILES',
]);
const COMPARISONS = new Set([
  '&&',
  '||',
  'and',
  'or',
  'xor',
  '==',
  '===',
  '!=',
  '!==',
  '<>',
  '<',
  '>',
  '<=',
  '>=',
  '<=>',
]);

/** Operators whose result a constant on one side may settle. */
const LOGIC: Record<string, 'eq' | 'ne' | 'and' | 'or'> = {
  '===': 'eq',
  '==': 'eq',
  '!==': 'ne',
  '!=': 'ne',
  '<>': 'ne',
  '&&': 'and',
  and: 'and',
  '||': 'or',
  or: 'or',
};

const short = (name: string): string => name.split('\\').pop() ?? name;

export function lowerPhp(options: PhpFrontOptions): {
  syntaxErrors: string[];
  tooDeep: string[];
  /** Files that the time was too short for. */
  late: string[];
} {
  const syntaxErrors: string[] = [];
  const tooDeep: string[] = [];
  const late: string[] = [];
  const parsed: FileLowering[] = [];
  const trees: Parameters<typeof unusedPhpMethods>[0][number][] = [];
  const shared: { unused: ReadonlySet<object> } = { unused: new Set() };
  for (const { file, text } of options.files) {
    // what is read has to be followed as well
    if (options.isLate(0.5)) {
      late.push(file);
      continue;
    }
    try {
      const tree = parsePhp(text, hostOfCommand);
      trees.push({ file, text, tree });
      const lowering = new FileLowering(options, file, text, tree, shared);
      // names first: a function may be used before its file is read
      lowering.declare();
      parsed.push(lowering);
    } catch (error) {
      if (error instanceof PhpSyntaxError)
        (error.reason === 'too_deep' ? tooDeep : syntaxErrors).push(file);
      else if (error instanceof RangeError) tooDeep.push(file);
      else throw error;
    }
  }
  // a file that was not read may name anything: then nothing counts as unreached
  const isWhole = syntaxErrors.length + tooDeep.length + late.length === 0;
  if (isWhole) shared.unused = unusedPhpMethods(trees, options.aside ?? NO_ASIDE);
  for (const l of parsed) {
    if (options.isLate(1)) {
      late.push(l.file);
      continue;
    }
    try {
      l.run();
    } catch (error) {
      if (error instanceof RangeError) tooDeep.push(l.file);
      else if (error instanceof FlowBudgetError) late.push(l.file);
      else throw error;
    }
  }
  return { syntaxErrors, tooDeep, late };
}

interface Scope {
  fn: Fn;
  /** Variables of the enclosing function seen here: `use (…)`, or all of them in `fn () => …`. */
  outer?: { scope: Scope; names: ReadonlySet<string> | undefined } | undefined;
  params: Set<string>;
  globals: Set<string>;
  /** Texts kept under a name in this function, as far as they may be a query. See `sqlText`. */
  texts?: Map<string, KeptText> | undefined;
}

/** What a variable was given: `first` by `=`, `more` by `.=` after it. `again`: a second `=`. */
interface KeptText {
  first: PhpExpr;
  more: PhpExpr[];
  again: PhpExpr[];
}

/** A query whose text is seen to be one and cannot be read: `readSql` gives nothing for it. */
const UNREAD_SELECT = `SELECT ${SQL_HOLE}${SQL_HOLE}`;
/** Functions that ask a database and take the handle first: `mysqli_query($conn, $sql)`. */
const ASKS_BY_FUNCTION =
  /^\\?(?:mysqli_(?:query|real_query|prepare|multi_query)|pg_(?:query|query_params|prepare|send_query)|sqlsrv_(?:query|prepare)|sqlite_query|db2_(?:exec|prepare)|oci_parse)$/i;
/** One placeholder of `sprintf`. */
const PLACEHOLDER = /%(?:\d+\$)?[-+ 0]*(?:'.)?\d*(?:\.\d+)?[bcdeEfFgGosuxX]/g;

class FileLowering {
  private readonly program: Program;
  private readonly aliases = new Map<string, string>();
  /** The namespace of the statements that are read now. */
  private ns = '';
  private readonly classIds = new Map<PhpClass, string>();
  private scope!: Scope;
  private cls: string | undefined;
  private counter = 0;

  /** The page so far, outside of the code: an echo may stand in an address of it. */
  private html = '';
  /** What the page wrote so far, one for each marker in `html`. */
  private readonly echoed: Expr[] = [];
  private readonly forms: ReturnType<typeof foreignForms>;

  constructor(
    private readonly options: PhpFrontOptions,
    readonly file: string,
    private readonly text: string,
    private readonly tree: PhpFile,
    /** Private methods that nothing names: known when every file is parsed. */
    private readonly shared: { unused: ReadonlySet<object> },
  ) {
    this.program = options.program;
    this.forms = foreignForms(text);
  }

  declare(): void {
    const visit = (body: readonly PhpStmt[]): void => {
      for (const s of body) {
        if (s.kind === 'use')
          for (const u of s.uses) this.aliases.set(u.alias.toLowerCase(), u.name);
        else if (s.kind === 'namespace' || s.kind === 'block') visit(s.body);
        else if (s.kind === 'if') {
          visit(s.then);
          visit(s.else ?? []);
        } else if (s.kind === 'function')
          this.program.phpFunctions.set(s.name.toLowerCase(), this.fnId(s));
        else if (s.kind === 'class' && s.name !== '') {
          const id = `${this.file}#class${s.start}`;
          this.classIds.set(s, id);
          this.program.phpClasses.set(s.name.toLowerCase(), id);
        }
      }
    };
    visit(this.tree.body);
  }

  run(): void {
    const pos: Pos = { file: this.file, line: 1, column: 1, start: 0, end: 0 };
    const fn = this.newFn(`${this.file}#module`, '(plik)', pos);
    fn.module = true;
    this.program.fns.set(fn.id, fn);
    this.program.modules.push(fn.id);
    this.scope = { fn, params: new Set(), globals: new Set() };
    for (const one of this.block(this.tree.body)) fn.body.push(one);
    for (const s of this.tree.skipped)
      this.program.gaps.push({
        code: s.reason === 'backtick' ? 'eval' : 'php_unsupported',
        pos: { file: this.file, line: s.line, column: s.column, start: 0, end: 0 },
      });
  }

  // ---------------------------------------------------------------- names

  private pos(s: Span): Pos {
    return { file: this.file, line: s.line, column: s.column, start: s.start, end: s.end };
  }

  private fnId(s: Span): string {
    return `${this.file}#fn${s.start}`;
  }

  private newFn(id: string, name: string, pos: Pos): Fn {
    return { id, name, file: this.file, lang: 'php', pos, params: [], body: [], locals: new Set() };
  }

  private fullName(name: string): string {
    const [head = '', ...rest] = name.split('\\');
    const alias = this.aliases.get(head.toLowerCase());
    return alias === undefined ? name : [alias, ...rest].join('\\');
  }

  private className(): string | undefined {
    return this.cls === undefined ? undefined : this.program.classes.get(this.cls)?.name;
  }

  private classExpr(x: PhpExpr): Expr {
    if (x.kind !== 'name') return this.expr(x);
    const pos = this.pos(x);
    const low = x.name.toLowerCase();
    if (low === 'self' || low === 'static')
      return this.cls !== undefined ? { k: 'class', pos, cls: this.cls } : { k: 'lit', pos };
    if (low === 'parent') return { k: 'super', pos, cls: this.cls ?? '' };
    const own = this.program.phpClasses.get(short(x.name).toLowerCase());
    return own !== undefined
      ? { k: 'class', pos, cls: own }
      : { k: 'global', pos, name: this.fullName(x.name) };
  }

  private variable(name: string, pos: Pos): Expr {
    if (name === 'this') return { k: 'this', pos, cls: this.cls };
    if (SUPERGLOBALS.has(name)) return { k: 'global', pos, name: `$${name}` };
    const sym = this.sym(name, this.scope);
    if (name === 'wpdb' && (this.scope.globals.has(name) || this.scope.fn.module === true))
      return { k: 'global', pos, name: '$wpdb' };
    return { k: 'var', pos, sym, name: `$${name}` };
  }

  private sym(name: string, scope: Scope): string {
    if (scope.globals.has(name) || scope.fn.module === true) {
      const sym = `phpglobal:${name}`;
      if (scope.fn.module === true) scope.fn.locals.add(sym);
      return sym;
    }
    const { outer } = scope;
    if (outer && !scope.params.has(name) && (outer.names === undefined || outer.names.has(name)))
      return this.sym(name, outer.scope);
    const sym = `${scope.fn.id}$${name}`;
    scope.fn.locals.add(sym);
    return sym;
  }

  // ---------------------------------------------------------------- functions and classes

  private typeHint(type: string | undefined): ParamHint | undefined {
    for (const part of (type ?? '').split(/[|&]/)) {
      if (part === '' || part === 'null') continue;
      const own = this.program.phpClasses.get(short(part).toLowerCase());
      if (own !== undefined) return { k: 'inst', cls: own };
      const full = this.fullName(part);
      const known = PHP_RECORD_CLASSES[short(full).toLowerCase()];
      if (known) return { k: 'entity', entity: known.entity, basis: 'type_annotation' };
      if (/(?:^|\\)(?:Request|ServerRequestInterface)$/.test(full)) return { k: 'request_body' };
      if (/(?:^|\\)WC_Logger(?:_Interface)?$/.test(full))
        return { k: 'lib', pkg: 'php', path: ['WC_Logger', 'new'] };
      if (/(?:^|\\)LoggerInterface$/.test(full))
        return { k: 'lib', pkg: 'php', path: ['Psr\\Log\\LoggerInterface', 'new'] };
      // Symfony: the client that the container gives
      if (/(?:^|\\)HttpClientInterface$/.test(full))
        return { k: 'lib', pkg: 'php', path: ['HttpClient', 'new'] };
      if (/^GuzzleHttp\\/.test(full))
        return { k: 'lib', pkg: 'php', path: ['GuzzleHttp\\Client', 'new'] };
    }
    return undefined;
  }

  private lowerFunction(
    id: string,
    name: string,
    node: Span & { params?: PhpParam[] | undefined; body?: PhpStmt[] | null | undefined },
    outer: Scope['outer'],
    entry: boolean,
  ): string {
    const fn = this.newFn(id, name, this.pos(node));
    if (entry) fn.entry = true;
    fn.parent = outer?.scope.fn.id;
    this.program.fns.set(id, fn);
    const before = this.scope;
    this.scope = {
      fn,
      outer,
      params: new Set((node.params ?? []).map((p) => p.name)),
      globals: new Set(),
    };
    for (const p of node.params ?? []) {
      const pos = this.pos(p);
      const param: Param = {
        pattern: { k: 'bind', sym: this.sym(p.name, this.scope), name: p.name, pos },
        typeName: p.type,
      };
      if (p.variadic) param.rest = true;
      if (p.byRef) param.byRef = true;
      if (p.default) param.default = this.expr(p.default);
      const hint = this.typeHint(p.type);
      if (hint) param.hint = hint;
      fn.params.push(param);
      if (p.promoted)
        fn.body.push({
          k: 'expr',
          pos,
          e: {
            k: 'assign',
            pos,
            op: '=',
            target: { k: 'prop', pos, obj: { k: 'this', pos }, name: p.name },
            value: this.variable(p.name, pos),
          },
        });
    }
    for (const one of this.block(node.body ?? [])) fn.body.push(one);
    this.scope = before;
    return id;
  }

  private lowerClass(s: PhpClass): string {
    const id = this.classIds.get(s) ?? `${this.file}#class${s.start}`;
    const cls: Cls = {
      id,
      name: s.name === '' ? '(klasa)' : s.name,
      file: this.file,
      bases: [],
      libBases: [],
      methods: new Map(),
      staticMethods: new Map(),
      fields: [],
    };
    this.program.classes.set(id, cls);
    const before = this.cls;
    this.cls = id;
    const base = (name: string): void => {
      const own = this.program.phpClasses.get(short(name).toLowerCase());
      if (own !== undefined && own !== id) cls.bases.push(own);
      else cls.libBases.push(`php:${this.fullName(name)}`);
    };
    s.extends.forEach(base);
    for (const m of s.members) {
      if (m.member === 'use_trait') (m.traits ?? []).forEach(base);
      else if (m.member === 'method') {
        if (!m.body) continue;
        const fnId = `${this.fnId(m)}m`;
        const isCtor = m.name.toLowerCase() === '__construct';
        this.lowerFunction(fnId, `${cls.name}::${m.name}`, m, undefined, !isCtor);
        const fn = this.program.fns.get(fnId);
        if (fn) {
          fn.cls = id;
          if (this.shared.unused.has(m)) fn.unused = true;
          fn.isStatic = m.isStatic;
          const first = fn.params[0];
          // PrestaShop calls `hookActionValidateOrder($params)` by the name of the hook
          if (first && /^hook[A-Z]/.test(m.name) && !first.hint)
            first.hint = { k: 'presta_params', hook: m.name };
        }
        if (isCtor) cls.ctor = fnId;
        else (m.isStatic ? cls.staticMethods : cls.methods).set(m.name, fnId);
      } else if (m.member === 'property' || m.member === 'const') {
        const hint = this.typeHint(m.type);
        cls.fields.push({
          name: m.name,
          isStatic: m.isStatic || m.member === 'const',
          ...(m.member === 'const' && { isConst: true as const }),
          value: m.value ? this.expr(m.value) : undefined,
          hint,
        });
      }
    }
    this.cls = before;
    return id;
  }

  // ---------------------------------------------------------------- statements

  private block(body: readonly PhpStmt[]): Stmt[] {
    const out: Stmt[] = [];
    for (const s of body) this.statement(s, out);
    return out;
  }

  private statement(s: PhpStmt, out: Stmt[]): void {
    this.options.tick();
    const pos = this.pos(s);
    switch (s.kind) {
      case 'expr':
        if (s.expr.kind === 'unary' && s.expr.op === 'throw')
          out.push({ k: 'expr', pos, e: this.expr(s.expr.expr) }, { k: 'ret', pos });
        else out.push({ k: 'expr', pos, e: this.expr(s.expr) });
        return;
      case 'echo':
        for (const x of s.exprs) {
          const e = this.expr(x);
          // what the page shows goes nowhere; what it puts into the address of another company does
          const form = this.forms.find((f) => s.start > f.from && s.start < f.to);
          const host = hostBefore(this.html) ?? (isFormValue(this.html) ? form?.host : undefined);
          const at = host === undefined ? pieceBefore(this.html, this.echoed.length) : undefined;
          const address =
            at === undefined || at === this.echoed.length ? undefined : this.echoed[at];
          this.html += marker(this.echoed.length);
          this.echoed.push(e);
          if (host !== undefined || at !== undefined)
            out.push({
              k: 'expr',
              pos,
              e: {
                k: 'tmpl',
                pos,
                concat: true,
                parts: address ? [address, e] : [e],
                partPos: address ? [address.pos, e.pos] : [e.pos],
                into: address ? [undefined, 0] : [host ?? 0],
              },
            });
          const callee = { k: 'global', pos, name: 'echo' } as const;
          out.push({ k: 'expr', pos, e: { k: 'call', pos, callee, args: [{ e, pos: e.pos }] } });
        }
        return;
      case 'return':
        out.push({ k: 'ret', pos, e: s.expr ? this.expr(s.expr) : undefined });
        return;
      case 'if':
        out.push({
          k: 'if',
          pos,
          test: this.expr(s.test),
          then: this.block(s.then),
          else: this.block(s.else ?? []),
        });
        return;
      case 'while':
      case 'do_while':
        out.push({
          k: 'loop',
          pos,
          head: [this.expr(s.test)],
          body: this.block(s.body),
          ...(s.kind === 'do_while' && { once: true as const }),
        });
        return;
      case 'for':
        for (const x of s.init) out.push({ k: 'expr', pos, e: this.expr(x) });
        out.push({
          k: 'loop',
          pos,
          head: [...s.test, ...s.update].map((x) => this.expr(x)),
          body: this.block(s.body),
        });
        return;
      case 'foreach':
        out.push({
          k: 'loop',
          pos,
          head: [],
          each: {
            value: this.pattern(s.value),
            key: s.key ? this.pattern(s.key) : undefined,
            of: this.expr(s.subject),
          },
          body: this.block(s.body),
        });
        return;
      case 'switch':
        out.push({ k: 'expr', pos, e: this.expr(s.subject) });
        for (const c of s.cases)
          out.push({
            k: 'if',
            pos,
            test: c.test ? this.expr(c.test) : { k: 'lit', pos },
            then: this.block(c.body),
            else: [],
            isCase: true,
          });
        return;
      case 'try': {
        const handlers = s.catches.map((c) => [
          ...(c.variable !== null
            ? [{ k: 'let', pos, pattern: this.bind(c.variable, pos) } as const]
            : []),
          ...this.block(c.body),
        ]);
        out.push({
          k: 'try',
          pos,
          body: this.block(s.body),
          // each `catch` may run or not
          handler:
            handlers.length === 0
              ? undefined
              : handlers.length === 1
                ? handlers[0]
                : handlers.map((h): Stmt => ({
                    k: 'if',
                    pos,
                    test: { k: 'lit', pos },
                    then: h,
                    else: [],
                  })),
          fin: this.block(s.finally ?? []),
        });
        return;
      }
      case 'block':
        out.push({ k: 'block', pos, body: this.block(s.body) });
        return;
      case 'namespace': {
        const outer = this.ns;
        this.ns = s.name;
        out.push({ k: 'block', pos, body: this.block(s.body) });
        this.ns = outer;
        return;
      }
      case 'function':
        this.lowerFunction(this.fnId(s), s.name, s, undefined, true);
        return;
      case 'class':
        this.lowerClass(s);
        return;
      case 'global':
        for (const n of s.names) this.scope.globals.add(n);
        return;
      case 'static_var':
        for (const v of s.vars)
          if (v.value)
            out.push({ k: 'let', pos, pattern: this.bind(v.name, pos), value: this.expr(v.value) });
        return;
      case 'unset':
        for (const t of s.targets) out.push({ k: 'del', pos: this.pos(t), target: this.expr(t) });
        return;
      case 'const_stmt':
        for (const c of s.consts)
          out.push({
            k: 'expr',
            pos,
            e: {
              k: 'assign',
              pos,
              op: '=',
              target: { k: 'global', pos, name: c.name, ...(this.ns !== '' && { ns: this.ns }) },
              value: this.expr(c.value),
            },
          });
        return;
      case 'inline_html':
        this.html = (this.html + this.text.slice(s.start, s.end)).slice(-2000);
        return;
      case 'break':
        if (s.leaves === true) out.push({ k: 'jump', pos });
        return;
      case 'use':
        return;
      case 'unknown_stmt':
        out.push({ k: 'gap', pos, reason: 'php_unsupported' });
    }
  }

  private bind(name: string, pos: Pos): Pattern {
    return { k: 'bind', sym: this.sym(name, this.scope), name, pos };
  }

  private pattern(x: PhpExpr): Pattern {
    const pos = this.pos(x);
    if (x.kind === 'variable' && x.name !== 'this') return this.bind(x.name, pos);
    if (x.kind !== 'array') return { k: 'target', e: this.expr(x), pos };
    if (x.items.every((i) => i.key === null))
      return {
        k: 'arr',
        pos,
        items: x.items.map((i) => (i.value.kind === 'unknown' ? null : this.pattern(i.value))),
      };
    return {
      k: 'obj',
      pos,
      props: x.items.map((i) => ({
        key: this.keyText(i.key) ?? null,
        pos: this.pos(i),
        pattern: this.pattern(i.value),
      })),
    };
  }

  private keyText(x: PhpExpr | null): string | undefined {
    if (x?.kind === 'string') return x.value;
    if (x?.kind === 'number') return this.text.slice(x.start, x.end);
    return undefined;
  }

  // ---------------------------------------------------------------- expressions

  /** `$wpdb->get_row("SELECT email FROM {$wpdb->prefix}klienci …")`: the text says what comes back. */
  private withSql(call: Extract<Expr, { k: 'call' }>, first: PhpExpr | undefined): Expr {
    const sql = first === undefined ? undefined : this.sqlText(first, 0);
    if (sql !== undefined && isSelect(sql)) call.sql = readSql(sql) ?? 'unread';
    return call;
  }

  /** The text of a query as far as the code writes it; a value put into it is a hole. */
  private sqlText(x: PhpExpr, depth: number): string | undefined {
    if (depth > 6) return undefined;
    if (x.kind === 'string' || x.kind === 'interpolated') {
      const [start, end] = this.written(x);
      if (x.kind === 'string') return this.text.slice(start, end);
      let out = '';
      let from = start;
      x.parts.forEach((p, i) => {
        const span = x.partSpans?.[i] ?? p;
        out += this.text.slice(from, span.start) + SQL_HOLE;
        from = span.end;
      });
      return out + this.text.slice(from, end);
    }
    if (x.kind === 'variable') {
      const kept = this.scope.texts?.get(x.name);
      if (kept === undefined) return undefined;
      const first = this.sqlText(kept.first, depth + 1);
      if (kept.again.length > 0) {
        // two texts under one name: which of them is asked, the code says only when it runs
        const all = [first, ...kept.again.map((v) => this.sqlText(v, depth + 1))];
        return all.some((s) => s !== undefined && isSelect(s)) ? UNREAD_SELECT : undefined;
      }
      if (first === undefined) return undefined;
      return first + kept.more.map((v) => this.sqlText(v, depth + 1) ?? SQL_HOLE).join('');
    }
    if (x.kind === 'call' && x.callee.kind === 'name') {
      const name = x.callee.name.replace(/^\\/, '').toLowerCase();
      const [a, b] = x.args.map((arg) => arg.value);
      // `sprintf('SELECT … WHERE id = %d', $id)`: what is put in is a hole
      if ((name === 'sprintf' || name === 'vsprintf') && a) {
        const format = this.sqlText(a, depth + 1);
        return format?.replace(/%%/g, '\u0000').replace(PLACEHOLDER, SQL_HOLE).replace(/\0/g, '%');
      }
      // `implode(' ', ['SELECT …', 'FROM …'])`
      if ((name === 'implode' || name === 'join') && a?.kind === 'string' && b?.kind === 'array') {
        const pieces = b.items.map((i) =>
          i.spread ? undefined : this.sqlText(i.value, depth + 1),
        );
        if (pieces[0] === undefined) return undefined;
        return pieces.map((s) => s ?? SQL_HOLE).join(this.sqlText(a, depth + 1) ?? ' ');
      }
      if (name === 'trim' && a) return this.sqlText(a, depth + 1);
    }
    if (x.kind === 'binary' && x.op === '.') {
      const left = this.sqlText(x.left, depth + 1);
      return left === undefined ? undefined : left + (this.sqlText(x.right, depth + 1) ?? SQL_HOLE);
    }
    // `$wpdb->prepare("SELECT …", $id)`
    if (x.kind === 'method_call' && x.name === 'prepare' && x.args[0])
      return this.sqlText(x.args[0].value, depth + 1);
    return undefined;
  }

  /** Where the text of a string begins and ends: inside the quotes, or between the marks of a heredoc. */
  private written(x: Span): [number, number] {
    if (!this.text.startsWith('<<<', x.start)) return [x.start + 1, x.end - 1];
    const first = this.text.indexOf('\n', x.start);
    const last = this.text.lastIndexOf('\n', x.end);
    return first < 0 || last <= first ? [x.end, x.end] : [first + 1, last];
  }

  /** `$sql = '…'` and `$sql .= '…'`: kept, so that the call that asks the database finds the text. */
  private keep(x: Extract<PhpExpr, { kind: 'assign' }>): void {
    if (x.target.kind !== 'variable') return;
    const texts = (this.scope.texts ??= new Map<string, KeptText>());
    const kept = texts.get(x.target.name);
    if (x.op === '=' && kept === undefined)
      texts.set(x.target.name, { first: x.value, more: [], again: [] });
    else if (x.op === '.=' && kept !== undefined && kept.again.length === 0)
      kept.more.push(x.value);
    else if (kept !== undefined) kept.again.push(x.value);
  }

  private args(args: readonly PhpArg[]): Arg[] {
    return args.map((a) => ({
      e: this.expr(a.value),
      spread: a.spread || undefined,
      pos: this.pos(a),
    }));
  }

  private array(x: PhpArray, pos: Pos): Expr {
    if (x.items.every((i) => i.key === null))
      return {
        k: 'arr',
        pos,
        items: x.items.map((i): Arg => ({
          e: this.expr(i.value),
          spread: i.spread || undefined,
          pos: this.pos(i),
        })),
      };
    return {
      k: 'obj',
      pos,
      props: x.items.map((i, n): ObjProp => {
        const at = this.pos(i);
        const value = this.expr(i.value);
        if (i.spread) return { pos: at, key: null, spread: true, value };
        if (i.key === null) return { pos: at, key: String(n), value };
        const key = this.keyText(i.key);
        return key !== undefined
          ? { pos: at, key, value }
          : { pos: at, key: null, keyExpr: this.expr(i.key), value };
      }),
    };
  }

  private expr(x: PhpExpr): Expr {
    this.options.tick();
    const pos = this.pos(x);
    switch (x.kind) {
      case 'variable':
        return this.variable(x.name, pos);
      case 'variable_variable':
        return { k: 'unknown', pos, reason: 'dynamic_variable', parts: [] };
      case 'name':
        return { k: 'global', pos, name: x.name };
      case 'string': {
        const raw = this.text.slice(x.start + 1, x.end - 1);
        const facts = literalFacts(raw);
        return {
          k: 'lit',
          pos,
          str: x.value ?? facts.str,
          ...(raw.length <= 60 && !raw.includes('\\') && { value: raw }),
          ...(/^\.{0,2}\//.test(raw) && { start: raw.slice(0, 4) }),
          host: facts.host,
          open: facts.open,
          mask: x.maskLike === true || facts.mask === true || undefined,
          says: phpTextSays(raw),
        };
      }
      case 'interpolated':
        return {
          k: 'tmpl',
          pos,
          concat: false,
          ...addressPieces(
            [...x.parts, undefined].flatMap((p, i) => {
              const before = x.parts[i - 1];
              const from = before ? (x.partSpans?.[i - 1] ?? before).end : x.start + 1;
              const text = this.text.slice(from, p ? (x.partSpans?.[i] ?? p).start : x.end - 1);
              return p ? [text, undefined] : [text];
            }),
            false,
          ),
          mask: /\*{2,}/.test(this.text.slice(x.start, x.end)) || undefined,
          parts: x.parts.map((p) => this.expr(p)),
          partPos: x.parts.map((p, i) => this.pos(x.partSpans?.[i] ?? p)),
          into: addresses(
            x.parts.map((p, i) => {
              const before = x.parts[i - 1];
              const from = before ? (x.partSpans?.[i - 1] ?? before).end : x.start + 1;
              return this.text.slice(from, (x.partSpans?.[i] ?? p).start);
            }),
          ),
        };
      case 'number': {
        const n = Number(this.text.slice(x.start, x.end));
        return Number.isInteger(n) && Math.abs(n) <= 5000
          ? { k: 'lit', pos, num: n, value: n }
          : { k: 'lit', pos };
      }
      case 'const':
        if (/^(?:true|false)$/i.test(x.name))
          return { k: 'lit', pos, truth: x.name.toLowerCase() === 'true' };
        if (/^null$/i.test(x.name)) return { k: 'lit', pos, nullish: true };
        if (x.name.toUpperCase() === '__CLASS__') return { k: 'lit', pos, str: this.className() };
        // `DEBUG` inside a namespace is the constant of that namespace, when it has one
        return {
          k: 'global',
          pos,
          name: x.name,
          ...(this.ns !== '' &&
            !this.text.slice(x.start - 1, x.end).includes('\\') && { ns: this.ns }),
        };
      case 'array':
        return this.array(x, pos);
      case 'property':
        return {
          k: 'prop',
          pos,
          obj: this.expr(x.object),
          name: x.name,
          key: x.nameExpr ? this.expr(x.nameExpr) : undefined,
        };
      case 'static_property':
        return { k: 'prop', pos, obj: this.classExpr(x.class), name: x.name };
      case 'class_const':
        if (x.name === 'class')
          return {
            k: 'lit',
            pos,
            str:
              x.class.kind !== 'name'
                ? undefined
                : /^(?:self|static)$/i.test(x.class.name)
                  ? this.className()
                  : short(x.class.name),
          };
        return { k: 'prop', pos, obj: this.classExpr(x.class), name: x.name };
      case 'index': {
        const key = this.keyText(x.index);
        return {
          k: 'prop',
          pos,
          obj: this.expr(x.object),
          name: key ?? null,
          key: x.index && key === undefined ? this.expr(x.index) : undefined,
          index: true,
        };
      }
      case 'call':
        return this.call(x, pos);
      case 'method_call':
        return this.withSql(
          {
            k: 'call',
            pos,
            callee: {
              k: 'prop',
              pos: this.pos({ ...x.nameSpan, start: x.start }),
              obj: this.expr(x.object),
              name: x.name,
            },
            args: this.args(x.args),
          },
          x.args[0]?.value,
        );
      case 'static_call': {
        const cls = this.classExpr(x.class);
        if (cls.k === 'super' && x.name?.toLowerCase() === '__construct')
          return { k: 'call', pos, callee: cls, args: this.args(x.args) };
        return this.withSql(
          {
            k: 'call',
            pos,
            callee: { k: 'prop', pos, obj: cls, name: x.name },
            args: this.args(x.args),
          },
          x.args[0]?.value,
        );
      }
      case 'new': {
        const args = this.args(x.args);
        if (x.anonymousClass) {
          const cls = this.lowerClass(x.anonymousClass);
          return { k: 'new', pos, callee: { k: 'class', pos, cls }, args, cls };
        }
        const callee = this.classExpr(x.class);
        return callee.k === 'class'
          ? { k: 'new', pos, callee, args, cls: callee.cls }
          : { k: 'new', pos, callee, args };
      }
      case 'closure': {
        const id = `${this.fnId(x)}c${this.counter++}`;
        const names = x.arrow ? undefined : new Set(x.uses.map((u) => u.name));
        this.lowerFunction(id, '(funkcja)', x, { scope: this.scope, names }, false);
        const fn = this.program.fns.get(id);
        // `$this` is the one of the place the closure is written in
        if (fn) fn.arrow = true;
        return { k: 'fn', pos, fn: id };
      }
      case 'binary':
        return this.binary(x, pos);
      case 'unary': {
        const e = this.expr(x.expr);
        if (x.op === 'yield' || x.op === 'yield from')
          return { k: 'yield', pos, e, all: x.op === 'yield from' || undefined };
        if (x.op === '!') return { k: 'bool', pos, parts: [e], not: true };
        if (x.op === '-' && e.k === 'lit' && e.num !== undefined)
          return { k: 'lit', pos, num: -e.num };
        if (/^include|^require/.test(x.op)) return { k: 'bool', pos, parts: [e] };
        return x.op === '@' || x.op === '&' || x.op === 'clone'
          ? e
          : { k: 'arith', pos, parts: [e] };
      }
      case 'assign': {
        const value = this.expr(x.value);
        this.keep(x);
        if (x.target.kind === 'array')
          return { k: 'let_expr', pos, pattern: this.pattern(x.target), value };
        const text =
          x.value.kind === 'string'
            ? this.text.slice(x.value.start + 1, x.value.end - 1)
            : undefined;
        const more = x.op === '.=' ? addressPieces([undefined, text], true) : {};
        return {
          k: 'assign',
          pos,
          op: x.op,
          target: this.expr(x.target),
          value,
          address: more.address,
        };
      }
      case 'ternary': {
        const test = this.expr(x.test);
        const other = this.expr(x.else);
        return x.then
          ? { k: 'alt', pos, evaluated: [test], options: [this.expr(x.then), other] }
          : { k: 'alt', pos, options: [test, other] };
      }
      case 'isset':
        return { k: 'bool', pos, parts: [] };
      case 'empty':
        return { k: 'bool', pos, parts: [] };
      case 'cast':
        return /^bool/.test(x.type)
          ? { k: 'bool', pos, parts: [this.expr(x.expr)] }
          : this.expr(x.expr);
      case 'match':
        return {
          k: 'alt',
          pos,
          isMatch: true,
          evaluated: [this.expr(x.subject)],
          options: x.arms.map((a) => this.expr(a.body)),
        };
      case 'instanceof':
        return { k: 'bool', pos, parts: [this.expr(x.expr)] };
      case 'unknown':
        return { k: 'unknown', pos, reason: 'php_unsupported', parts: [] };
    }
  }

  private call(x: Extract<PhpExpr, { kind: 'call' }>, pos: Pos): Expr {
    if (x.callee.kind === 'name' && x.callee.name.toLowerCase() === 'compact') {
      const props = x.args.flatMap((a): ObjProp[] => {
        const key = this.keyText(a.value);
        const at = this.pos(a);
        return key === undefined ? [] : [{ pos: at, key, value: this.variable(key, at) }];
      });
      return { k: 'obj', pos, props };
    }
    const set = x.callee.kind === 'name' ? this.putenv(x.callee.name, x.args[0]?.value) : undefined;
    if (set) return set;
    const format =
      x.callee.kind === 'name' ? this.formatOf(x.callee.name, x.args[0]?.value) : undefined;
    const call: Extract<Expr, { k: 'call' }> = {
      k: 'call',
      pos,
      callee: this.expr(x.callee),
      args: this.args(x.args),
      ...(format && { format }),
    };
    return x.callee.kind === 'name' && ASKS_BY_FUNCTION.test(x.callee.name)
      ? this.withSql(call, x.args[1]?.value ?? x.args[0]?.value)
      : call;
  }

  /** `putenv('CRM_URL=https://…')` is `$_ENV['CRM_URL'] = 'https://…'`. */
  private putenv(name: string, setting: PhpExpr | undefined): Expr | undefined {
    if (!/^\\?putenv$/i.test(name) || !setting) return undefined;
    const parts = setting.kind === 'binary' && setting.op === '.' ? setting : undefined;
    const text = parts ? parts.left : setting;
    if (text.kind !== 'string') return undefined;
    const raw = this.text.slice(text.start + 1, text.end - 1);
    const [, key, written = ''] = /^(\w+)=(.*)$/s.exec(raw) ?? [];
    if (key === undefined || (parts && written !== '')) return undefined;
    const pos = this.pos(setting);
    const value: Expr = parts
      ? this.expr(parts.right)
      : { k: 'lit', pos, ...literalFacts(written) };
    const env: Expr = { k: 'global', pos, name: '$_ENV' };
    return { k: 'assign', pos, op: '=', target: { k: 'prop', pos, obj: env, name: key }, value };
  }

  /** `sprintf('Location: %s?e=%s', X_URL, $email)`: the places of the arguments in the text. */
  private formatOf(
    name: string,
    text: PhpExpr | undefined,
  ): Extract<Expr, { k: 'call' }>['format'] {
    if (!/^\\?s?printf$/i.test(name) || text?.kind !== 'string') return undefined;
    const raw = this.text.slice(text.start + 1, text.end - 1);
    const holes = [...raw.matchAll(/%(?:%|(?:(\d+)\$)?[-+0-9.]*[a-z])/gi)].filter(
      (m) => m[0] !== '%%',
    );
    const from = holes.map((m, i) => (m[1] === undefined ? i + 1 : Number(m[1])));
    const ends = holes.map((m) => m.index + m[0].length);
    const into: (string | number | undefined)[] = [];
    addresses(holes.map((m, i) => raw.slice(ends[i - 1] ?? 0, m.index)))?.forEach((at, i) => {
      const n = from[i];
      if (n !== undefined && at !== undefined && n < 100)
        into[n] ??= typeof at === 'number' ? from[at] : at;
    });
    const { address } = addressPieces(
      [...holes, undefined].flatMap((m, i) => {
        const piece = raw.slice(ends[i - 1] ?? 0, m?.index);
        return m ? [piece, undefined] : [piece];
      }),
      false,
    );
    return {
      into,
      opens: holes[0]?.index === 0 && from[0] === 1,
      address: address?.map((p) => (typeof p === 'number' ? (from[p] ?? 0) : p)),
    };
  }

  private binary(x: Extract<PhpExpr, { kind: 'binary' }>, pos: Pos): Expr {
    if (x.op === '.') {
      const parts: PhpExpr[] = [];
      let left: PhpExpr = x;
      while (left.kind === 'binary' && left.op === '.') {
        parts.push(left.right);
        left = left.left;
      }
      parts.push(left);
      parts.reverse();
      const exprs = parts.map((p) => this.expr(p));
      return {
        k: 'tmpl',
        pos,
        concat: true,
        ...addressPieces(
          parts.map((p) =>
            p.kind === 'string' ? this.text.slice(p.start + 1, p.end - 1) : undefined,
          ),
          true,
        ),
        parts: exprs,
        partPos: parts.map((p) => this.pos(p)),
        into: addresses(
          parts.map((_, i) => {
            const before = parts[i - 1];
            return before?.kind === 'string'
              ? this.text.slice(before.start + 1, before.end - 1)
              : '';
          }),
          (i) => parts[i]?.kind === 'string',
        ),
      };
    }
    const both = [this.expr(x.left), this.expr(x.right)];
    if (x.op === '??') return { k: 'alt', pos, options: both };
    if (COMPARISONS.has(x.op)) {
      const op = LOGIC[x.op.toLowerCase()];
      return { k: 'bool', pos, parts: both, ...(op && { op }) };
    }
    return { k: 'arith', pos, parts: both, ...(x.op === '+' && { plus: true as const }) };
  }
}
