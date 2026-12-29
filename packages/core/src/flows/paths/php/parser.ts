/**
 * Parser for the subset of PHP 8.3 read by the data-path analysis (see ast.ts for the tree).
 *
 * It only reads text, never runs it. A construct it does not understand inside an otherwise sound file
 * becomes a PhpUnknown / PhpUnknownStmt with a fixed reason code, is listed in `skipped`, and parsing
 * resumes after it. Only a broken file (unterminated string/comment/heredoc, unbalanced brackets,
 * nesting deeper than 500) throws PhpSyntaxError. No source text ever goes into a reason or an error.
 *
 * Reason codes: unexpected_token, expected_expression, expected_token, expected_semicolon,
 * unsupported_syntax, backtick, interpolation_syntax.
 */
import type {
  PhpArg,
  PhpArrayItem,
  PhpBinaryOp,
  PhpClass,
  PhpClassMember,
  PhpExpr,
  PhpFile,
  PhpFunctionDecl,
  PhpIf,
  PhpNamespace,
  PhpParam,
  PhpStmt,
  PhpUnknown,
  Span,
} from './ast.js';
import { PhpSyntaxError } from './ast.js';
import { LineIndex, tokenize } from './lexer.js';
import type { CommandHost, Token, TplPart, TplTok } from './lexer.js';

const MAX_DEPTH = 500;

/** Internal: the construct at hand cannot be parsed; caught at statement/member level. */
class Bail extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

const BINARY_BP = new Map<string, number>([
  ['or', 1],
  ['xor', 2],
  ['and', 3],
  ['??', 9],
  ['||', 11],
  ['&&', 12],
  ['|', 13],
  ['^', 14],
  ['&', 15],
  ['==', 16],
  ['!=', 16],
  ['===', 16],
  ['!==', 16],
  ['<>', 16],
  ['<=>', 16],
  ['<', 17],
  ['<=', 17],
  ['>', 17],
  ['>=', 17],
  ['.', 18],
  ['<<', 19],
  ['>>', 19],
  ['+', 20],
  ['-', 20],
  ['*', 21],
  ['/', 21],
  ['%', 21],
  ['**', 25],
]);
const RIGHT_ASSOC = new Set(['??', '**']);
const WORD_OPS = new Set(['or', 'xor', 'and', 'instanceof']);
const TERNARY_BP = 7;
const INSTANCEOF_BP = 23;
const ASSIGN_OPS = new Set([
  '=',
  '+=',
  '-=',
  '*=',
  '/=',
  '.=',
  '%=',
  '**=',
  '??=',
  '&=',
  '|=',
  '^=',
  '<<=',
  '>>=',
]);
const PREFIX_KW = new Set([
  'new',
  'clone',
  'print',
  'yield',
  'throw',
  'include',
  'include_once',
  'require',
  'require_once',
]);
const END_KW = new Set(['endif', 'endwhile', 'endfor', 'endforeach', 'endswitch', 'enddeclare']);
const MODIFIERS = new Set([
  'public',
  'protected',
  'private',
  'static',
  'abstract',
  'final',
  'readonly',
  'var',
]);
const BLOCK_KW = new Set([
  'if',
  'while',
  'for',
  'foreach',
  'switch',
  'try',
  'function',
  'class',
  'interface',
  'trait',
  'enum',
  'abstract',
  'final',
  'readonly',
  'namespace',
  'declare',
]);
const SIMPLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;

function isLvalue(e: PhpExpr): boolean {
  switch (e.kind) {
    case 'variable':
    case 'variable_variable':
    case 'property':
    case 'static_property':
    case 'index':
    case 'array':
      return true;
    default:
      return false;
  }
}

class Parser {
  private i = 0;
  private openNs: PhpNamespace | null = null;
  private readonly eof: Token;

  constructor(
    private readonly text: string,
    private readonly lines: LineIndex,
    private readonly toks: Token[],
    readonly skipped: PhpFile['skipped'],
    private depth = 0,
    private readonly commandHost?: CommandHost,
  ) {
    this.eof = this.toks[this.toks.length - 1] ?? {
      k: 'eof',
      v: '',
      lc: '',
      s: text.length,
      e: text.length,
      fq: false,
    };
  }

  // ---- token helpers -------------------------------------------------------------------------------

  private get t(): Token {
    return this.toks[this.i] ?? this.eof;
  }
  private peekAt(n: number): Token {
    return this.toks[this.i + n] ?? this.eof;
  }
  private isOp(v: string): boolean {
    const t = this.t;
    return t.k === 'op' && t.v === v;
  }
  private opAt(n: number, v: string): boolean {
    const t = this.peekAt(n);
    return t.k === 'op' && t.v === v;
  }
  private isKw(lc: string): boolean {
    const t = this.t;
    return t.k === 'id' && t.lc === lc;
  }
  private next(): Token {
    const t = this.t;
    if (t.k !== 'eof') this.i++;
    return t;
  }
  private acceptOp(v: string): boolean {
    if (this.isOp(v)) {
      this.i++;
      return true;
    }
    return false;
  }
  private expectOp(v: string): Token {
    if (!this.isOp(v)) throw new Bail('expected_token');
    return this.next();
  }
  private prevEnd(): number {
    return this.toks[this.i - 1]?.e ?? 0;
  }
  private sp(s: number, e: number): Span {
    return this.lines.span(s, e);
  }
  private skip(reason: string, at: number): void {
    const p = this.lines.pos(at);
    this.skipped.push({ reason, line: p.line, column: p.column });
  }
  private tooDeep(): never {
    const p = this.lines.pos(this.t.s);
    throw new PhpSyntaxError(p.line, p.column, 'too_deep');
  }
  private unknown(reason: string, s: number, e: number): PhpUnknown {
    return { kind: 'unknown', ...this.sp(s, e), reason };
  }

  // ---- file and statements -------------------------------------------------------------------------

  parseFile(): PhpFile {
    const body: PhpStmt[] = [];
    let target = body;
    let ns: PhpNamespace | null = null;
    while (this.t.k !== 'eof') {
      if (this.isKw('__halt_compiler')) break;
      const st = this.parseStatement();
      if (st === null) continue;
      if (this.openNs !== null) {
        ns = this.openNs;
        this.openNs = null;
        body.push(ns);
        target = ns.body;
        continue;
      }
      if (st.kind === 'namespace') {
        // braced namespace: closes the semicolon form before it
        ns = null;
        target = body;
      }
      target.push(st);
      if (ns !== null) ns.end = st.end;
    }
    return { body, skipped: this.skipped };
  }

  /** One statement; null for an empty statement or `declare(...)`. Never throws Bail. */
  private parseStatement(): PhpStmt | null {
    const startIdx = this.i;
    const d = this.depth;
    if (++this.depth > MAX_DEPTH) this.tooDeep();
    const first = this.t;
    let result: PhpStmt | null;
    try {
      result = this.statementInner();
    } catch (e) {
      if (!(e instanceof Bail)) throw e;
      this.depth = d;
      const blockLike =
        (first.k === 'op' && first.v === '{') || (first.k === 'id' && BLOCK_KW.has(first.lc));
      this.resync(startIdx, blockLike);
      this.skip(e.reason, first.s);
      result = {
        kind: 'unknown_stmt',
        ...this.sp(first.s, Math.max(first.e, this.prevEnd())),
        reason: e.reason,
      };
    }
    this.depth = d;
    return result;
  }

  /** After a failed construct: skip to its end (`;`, or the matching `}` for block-like ones). */
  private resync(startIdx: number, blockLike: boolean): void {
    let j = startIdx;
    let depth = 0;
    const toks = this.toks;
    for (; j < toks.length; j++) {
      const t = toks[j];
      if (t === undefined || t.k === 'eof') break;
      if (t.k !== 'op') continue;
      const v = t.v;
      if (v === '(' || v === '[' || v === '{') depth++;
      else if (v === ')' || v === ']' || v === '}') {
        if (depth === 0) break;
        depth--;
        if (depth === 0 && v === '}' && blockLike) {
          j++;
          break;
        }
      } else if (v === ';' && depth === 0) {
        j++;
        break;
      }
    }
    if (j <= startIdx) j = startIdx + 1;
    this.i = Math.min(j, toks.length - 1);
  }

  private endStmt(): void {
    if (this.acceptOp(';')) return;
    const t = this.t;
    if (t.k === 'eof' || t.k === 'html' || (t.k === 'op' && t.v === '}')) return;
    throw new Bail('expected_semicolon');
  }

  private parseBlockBody(): PhpStmt[] {
    this.expectOp('{');
    const out: PhpStmt[] = [];
    while (!this.isOp('}')) {
      if (this.t.k === 'eof') throw new Bail('expected_token');
      const st = this.parseStatement();
      if (st !== null) out.push(st);
    }
    this.next();
    return out;
  }

  private parseBody(): PhpStmt[] {
    if (this.isOp('{')) return this.parseBlockBody();
    const st = this.parseStatement();
    return st === null ? [] : [st];
  }

  /** Statements up to (not including) one of the given keywords (alternative syntax). */
  private parseUntilKw(ends: string[]): PhpStmt[] {
    const out: PhpStmt[] = [];
    for (;;) {
      const t = this.t;
      if (t.k === 'eof') throw new Bail('expected_token');
      if (t.k === 'id' && ends.includes(t.lc)) break;
      const st = this.parseStatement();
      if (st !== null) out.push(st);
    }
    return out;
  }

  private statementInner(): PhpStmt | null {
    const t = this.t;
    const s = t.s;
    if (t.k === 'html') {
      this.next();
      return { kind: 'inline_html', ...this.sp(s, t.e) };
    }
    if (t.k === 'op') {
      if (t.v === ';') {
        this.next();
        return null;
      }
      if (t.v === '{') {
        const body = this.parseBlockBody();
        return { kind: 'block', ...this.sp(s, this.prevEnd()), body };
      }
    } else if (t.k === 'id' && !t.fq) {
      const n1 = this.peekAt(1);
      switch (t.lc) {
        case 'echo': {
          this.next();
          const exprs: PhpExpr[] = [this.parseExpr(0)];
          while (this.acceptOp(',')) exprs.push(this.parseExpr(0));
          this.endStmt();
          return { kind: 'echo', ...this.sp(s, this.prevEnd()), exprs };
        }
        case 'return': {
          this.next();
          let expr: PhpExpr | null = null;
          if (!this.isOp(';') && this.t.k !== 'eof' && this.t.k !== 'html' && !this.isOp('}'))
            expr = this.parseExpr(0);
          this.endStmt();
          return { kind: 'return', ...this.sp(s, this.prevEnd()), expr };
        }
        case 'if':
          return this.parseIf();
        case 'while': {
          this.next();
          const test = this.parseParenExpr();
          let body: PhpStmt[];
          if (this.acceptOp(':')) {
            body = this.parseUntilKw(['endwhile']);
            this.next();
            this.endStmt();
          } else body = this.parseBody();
          return { kind: 'while', ...this.sp(s, this.prevEnd()), test, body };
        }
        case 'do': {
          this.next();
          const body = this.parseBody();
          if (!this.isKw('while')) throw new Bail('expected_token');
          this.next();
          const test = this.parseParenExpr();
          this.endStmt();
          return { kind: 'do_while', ...this.sp(s, this.prevEnd()), test, body };
        }
        case 'for':
          return this.parseFor();
        case 'foreach':
          return this.parseForeach();
        case 'switch':
          return this.parseSwitch();
        case 'try':
          return this.parseTry();
        case 'function': {
          const named = n1.k === 'id' || (this.opAt(1, '&') && this.peekAt(2).k === 'id');
          if (named) return this.parseFunctionDecl();
          break;
        }
        case 'abstract':
        case 'final':
        case 'readonly':
          return this.parseClassDecl();
        case 'class':
        case 'interface':
        case 'trait':
          if (n1.k === 'id') return this.parseClassDecl();
          break;
        case 'enum':
          if (
            n1.k === 'id' &&
            (this.opAt(2, '{') || this.opAt(2, ':') || this.peekAt(2).lc === 'implements')
          ) {
            return this.parseClassDecl();
          }
          break;
        case 'global': {
          this.next();
          const names: string[] = [];
          do {
            const v = this.next();
            if (v.k !== 'var') throw new Bail('unexpected_token');
            names.push(v.v);
          } while (this.acceptOp(','));
          this.endStmt();
          return { kind: 'global', ...this.sp(s, this.prevEnd()), names };
        }
        case 'static':
          if (n1.k === 'var') return this.parseStaticVar();
          break;
        case 'unset':
          if (this.opAt(1, '(')) {
            this.next();
            this.next();
            const targets: PhpExpr[] = [];
            while (!this.isOp(')')) {
              targets.push(this.parseExpr(0));
              if (!this.acceptOp(',')) break;
            }
            this.expectOp(')');
            this.endStmt();
            return { kind: 'unset', ...this.sp(s, this.prevEnd()), targets };
          }
          break;
        case 'break':
        case 'continue': {
          this.next();
          if (this.t.k === 'num') this.next();
          this.endStmt();
          return { kind: 'break', ...this.sp(s, this.prevEnd()), leaves: true };
        }
        case 'goto': {
          this.next();
          if (this.t.k === 'id') this.next();
          this.endStmt();
          return { kind: 'break', ...this.sp(s, this.prevEnd()) };
        }
        case 'namespace':
          return this.parseNamespace();
        case 'use':
          return this.parseUse();
        case 'const':
          return this.parseConstStmt();
        case 'declare':
          return this.parseDeclare();
        default:
          if (END_KW.has(t.lc)) {
            this.next();
            this.acceptOp(';');
            return null;
          }
          if (n1.k === 'op' && n1.v === ':' && !t.lc.startsWith('else')) {
            // a label
            this.next();
            this.next();
            return { kind: 'break', ...this.sp(s, this.prevEnd()) };
          }
      }
    }
    const expr = this.parseExpr(0);
    this.endStmt();
    return { kind: 'expr', ...this.sp(s, this.prevEnd()), expr };
  }

  private parseParenExpr(): PhpExpr {
    this.expectOp('(');
    const e = this.parseExpr(0);
    this.expectOp(')');
    return e;
  }

  private parseIf(): PhpIf {
    const arms: { s: number; test: PhpExpr; then: PhpStmt[] }[] = [];
    let elseBody: PhpStmt[] | null = null;
    let armStart = this.next().s;
    let alt = false;
    for (;;) {
      const test = this.parseParenExpr();
      let then: PhpStmt[];
      if (arms.length === 0 && this.isOp(':')) alt = true;
      if (alt) {
        this.expectOp(':');
        then = this.parseUntilKw(['elseif', 'else', 'endif']);
      } else then = this.parseBody();
      arms.push({ s: armStart, test, then });
      if (this.isKw('elseif')) {
        armStart = this.next().s;
        continue;
      }
      if (this.isKw('else')) {
        const n1 = this.peekAt(1);
        if (!alt && n1.k === 'id' && n1.lc === 'if') {
          this.next();
          armStart = this.next().s;
          continue;
        }
        this.next();
        if (alt) {
          this.expectOp(':');
          elseBody = this.parseUntilKw(['endif']);
        } else elseBody = this.parseBody();
      }
      break;
    }
    if (alt) {
      if (!this.isKw('endif')) throw new Bail('expected_token');
      this.next();
      this.endStmt();
    }
    const end = this.prevEnd();
    const last = arms[arms.length - 1];
    if (last === undefined) throw new Bail('unexpected_token');
    let node: PhpIf = {
      kind: 'if',
      ...this.sp(last.s, end),
      test: last.test,
      then: last.then,
      else: elseBody,
    };
    for (let k = arms.length - 2; k >= 0; k--) {
      const arm = arms[k];
      if (arm === undefined) continue;
      node = { kind: 'if', ...this.sp(arm.s, end), test: arm.test, then: arm.then, else: [node] };
    }
    return node;
  }

  private parseExprList(close: string): PhpExpr[] {
    const out: PhpExpr[] = [];
    while (!this.isOp(close)) {
      out.push(this.parseExpr(0));
      if (!this.acceptOp(',')) break;
    }
    return out;
  }

  private parseFor(): PhpStmt {
    const s = this.next().s;
    this.expectOp('(');
    const init = this.parseExprList(';');
    this.expectOp(';');
    const test = this.parseExprList(';');
    this.expectOp(';');
    const update = this.parseExprList(')');
    this.expectOp(')');
    let body: PhpStmt[];
    if (this.acceptOp(':')) {
      body = this.parseUntilKw(['endfor']);
      this.next();
      this.endStmt();
    } else body = this.parseBody();
    return { kind: 'for', ...this.sp(s, this.prevEnd()), init, test, update, body };
  }

  private parseForeach(): PhpStmt {
    const s = this.next().s;
    this.expectOp('(');
    const subject = this.parseExpr(0);
    if (!this.isKw('as')) throw new Bail('expected_token');
    this.next();
    let byRef = this.acceptOp('&');
    let value = this.parseExpr(30);
    let key: PhpExpr | null = null;
    if (this.acceptOp('=>')) {
      key = value;
      byRef = this.acceptOp('&');
      value = this.parseExpr(30);
    }
    this.expectOp(')');
    let body: PhpStmt[];
    if (this.acceptOp(':')) {
      body = this.parseUntilKw(['endforeach']);
      this.next();
      this.endStmt();
    } else body = this.parseBody();
    return { kind: 'foreach', ...this.sp(s, this.prevEnd()), subject, key, value, byRef, body };
  }

  private parseSwitch(): PhpStmt {
    const s = this.next().s;
    const subject = this.parseParenExpr();
    let alt = false;
    if (this.acceptOp(':')) alt = true;
    else this.expectOp('{');
    const cases: { test: PhpExpr | null; body: PhpStmt[] }[] = [];
    for (;;) {
      if (alt ? this.isKw('endswitch') : this.isOp('}')) break;
      if (this.t.k === 'eof') throw new Bail('expected_token');
      let test: PhpExpr | null = null;
      if (this.isKw('case')) {
        this.next();
        test = this.parseExpr(0);
      } else if (this.isKw('default')) this.next();
      else if (this.t.k === 'op' && this.t.v === ';') {
        this.next();
        continue;
      } else throw new Bail('unexpected_token');
      if (!this.acceptOp(':') && !this.acceptOp(';')) throw new Bail('expected_token');
      const body: PhpStmt[] = [];
      for (;;) {
        const t = this.t;
        if (t.k === 'eof') throw new Bail('expected_token');
        if (t.k === 'id' && (t.lc === 'case' || t.lc === 'default' || t.lc === 'endswitch')) break;
        if (t.k === 'op' && t.v === '}') break;
        const st = this.parseStatement();
        if (st !== null) body.push(st);
      }
      cases.push({ test, body });
    }
    this.next();
    if (alt) this.endStmt();
    return { kind: 'switch', ...this.sp(s, this.prevEnd()), subject, cases };
  }

  private parseTry(): PhpStmt {
    const s = this.next().s;
    const body = this.parseBlockBody();
    const catches: { types: string[]; variable: string | null; body: PhpStmt[] }[] = [];
    let fin: PhpStmt[] | null = null;
    for (;;) {
      if (this.isKw('catch')) {
        this.next();
        this.expectOp('(');
        const types: string[] = [];
        do {
          const n = this.next();
          if (n.k !== 'id') throw new Bail('unexpected_token');
          types.push(n.v);
        } while (this.acceptOp('|'));
        let variable: string | null = null;
        if (this.t.k === 'var') variable = this.next().v;
        this.expectOp(')');
        catches.push({ types, variable, body: this.parseBlockBody() });
      } else if (this.isKw('finally')) {
        this.next();
        fin = this.parseBlockBody();
      } else break;
    }
    return { kind: 'try', ...this.sp(s, this.prevEnd()), body, catches, finally: fin };
  }

  private parseStaticVar(): PhpStmt {
    const s = this.next().s;
    const vars: { name: string; value: PhpExpr | null }[] = [];
    do {
      const v = this.next();
      if (v.k !== 'var') throw new Bail('unexpected_token');
      vars.push({ name: v.v, value: this.acceptOp('=') ? this.parseExpr(0) : null });
    } while (this.acceptOp(','));
    this.endStmt();
    return { kind: 'static_var', ...this.sp(s, this.prevEnd()), vars };
  }

  private parseNamespace(): PhpStmt {
    const s = this.next().s;
    let name = '';
    if (this.t.k === 'id') name = this.next().v;
    if (this.isOp('{')) {
      const body = this.parseBlockBody();
      return { kind: 'namespace', ...this.sp(s, this.prevEnd()), name, body };
    }
    this.endStmt();
    const node: PhpNamespace = { kind: 'namespace', ...this.sp(s, this.prevEnd()), name, body: [] };
    this.openNs = node;
    return node;
  }

  private parseUse(): PhpStmt {
    const s = this.next().s;
    const uses: { name: string; alias: string; useKind: 'class' | 'function' | 'const' }[] = [];
    const kindOf = (): 'class' | 'function' | 'const' => {
      if (this.isKw('function') && this.peekAt(1).k === 'id') {
        this.next();
        return 'function';
      }
      if (this.isKw('const') && this.peekAt(1).k === 'id') {
        this.next();
        return 'const';
      }
      return 'class';
    };
    const lastSeg = (n: string): string => n.slice(n.lastIndexOf('\\') + 1);
    const outerKind = kindOf();
    do {
      const n = this.next();
      if (n.k !== 'id') throw new Bail('unexpected_token');
      if (this.isOp('\\') && this.opAt(1, '{')) {
        this.next();
        this.next();
        while (!this.isOp('}')) {
          const k = outerKind === 'class' ? kindOf() : outerKind;
          const m = this.next();
          if (m.k !== 'id') throw new Bail('unexpected_token');
          const full = `${n.v}\\${m.v}`;
          let alias = lastSeg(m.v);
          if (this.isKw('as')) {
            this.next();
            alias = this.next().v;
          }
          uses.push({ name: full, alias, useKind: k });
          if (!this.acceptOp(',')) break;
        }
        this.expectOp('}');
      } else {
        let alias = lastSeg(n.v);
        if (this.isKw('as')) {
          this.next();
          const a = this.next();
          if (a.k !== 'id') throw new Bail('unexpected_token');
          alias = a.v;
        }
        uses.push({ name: n.v, alias, useKind: outerKind });
      }
    } while (this.acceptOp(','));
    this.endStmt();
    return { kind: 'use', ...this.sp(s, this.prevEnd()), uses };
  }

  private parseConstStmt(): PhpStmt {
    const s = this.next().s;
    const consts: { name: string; value: PhpExpr }[] = [];
    do {
      const n = this.next();
      if (n.k !== 'id') throw new Bail('unexpected_token');
      this.expectOp('=');
      consts.push({ name: n.v, value: this.parseExpr(0) });
    } while (this.acceptOp(','));
    this.endStmt();
    return { kind: 'const_stmt', ...this.sp(s, this.prevEnd()), consts };
  }

  private parseDeclare(): PhpStmt | null {
    const s = this.next().s;
    this.expectOp('(');
    let depth = 1;
    while (depth > 0) {
      const t = this.next();
      if (t.k === 'eof') throw new Bail('expected_token');
      if (t.k === 'op') {
        if (t.v === '(') depth++;
        else if (t.v === ')') depth--;
      }
    }
    if (this.acceptOp(';')) return null;
    if (this.acceptOp(':')) {
      const body = this.parseUntilKw(['enddeclare']);
      this.next();
      this.endStmt();
      return { kind: 'block', ...this.sp(s, this.prevEnd()), body };
    }
    return this.parseStatement();
  }

  // ---- functions and classes ----------------------------------------------------------------------

  private parseName(): string {
    const n = this.next();
    if (n.k !== 'id') throw new Bail('unexpected_token');
    return n.v;
  }

  private parseType(): string {
    let out = '';
    this.acceptOp('?');
    for (;;) {
      if (this.isOp('(')) {
        this.next();
        out += '(';
        for (;;) {
          out += this.parseName();
          if (this.isOp('&')) {
            this.next();
            out += '&';
            continue;
          }
          break;
        }
        this.expectOp(')');
        out += ')';
      } else out += this.parseName();
      if (this.isOp('|')) {
        this.next();
        out += '|';
        continue;
      }
      if (this.isOp('&')) {
        const n = this.peekAt(1);
        if (n.k === 'id' || (n.k === 'op' && n.v === '(')) {
          this.next();
          out += '&';
          continue;
        }
      }
      break;
    }
    return out;
  }

  private parseParams(): PhpParam[] {
    this.expectOp('(');
    const params: PhpParam[] = [];
    while (!this.isOp(')')) {
      const s = this.t.s;
      let promoted: PhpParam['promoted'];
      while (this.t.k === 'id' && MODIFIERS.has(this.t.lc)) {
        const lc = this.next().lc;
        if (lc === 'public' || lc === 'private' || lc === 'protected') promoted = lc;
        else if (lc === 'readonly') promoted ??= 'public';
      }
      let type: string | undefined;
      if (this.t.k === 'id' || this.isOp('?') || this.isOp('(')) type = this.parseType();
      const byRef = this.acceptOp('&');
      const variadic = this.acceptOp('...');
      const v = this.next();
      if (v.k !== 'var') throw new Bail('unexpected_token');
      const def = this.acceptOp('=') ? this.parseExpr(0) : undefined;
      params.push({
        ...this.sp(s, this.prevEnd()),
        name: v.v,
        type,
        default: def,
        byRef,
        variadic,
        promoted,
      });
      if (!this.acceptOp(',')) break;
    }
    this.expectOp(')');
    return params;
  }

  private parseFunctionDecl(): PhpFunctionDecl {
    const s = this.next().s;
    const byRefReturn = this.acceptOp('&');
    const nt = this.next();
    if (nt.k !== 'id') throw new Bail('unexpected_token');
    const params = this.parseParams();
    let returnType: string | undefined;
    if (this.acceptOp(':')) returnType = this.parseType();
    const body = this.parseBlockBody();
    return {
      kind: 'function',
      ...this.sp(s, this.prevEnd()),
      name: nt.v,
      nameSpan: this.sp(nt.s, nt.e),
      params,
      body,
      byRefReturn,
      returnType,
    };
  }

  private parseClassDecl(): PhpStmt {
    const s = this.t.s;
    let isAbstract = false;
    let isFinal = false;
    while (
      this.t.k === 'id' &&
      (this.t.lc === 'abstract' || this.t.lc === 'final' || this.t.lc === 'readonly')
    ) {
      if (this.t.lc === 'abstract') isAbstract = true;
      if (this.t.lc === 'final') isFinal = true;
      this.next();
    }
    const kw = this.next();
    const kind = kw.lc;
    if (kind !== 'class' && kind !== 'interface' && kind !== 'trait' && kind !== 'enum')
      throw new Bail('unexpected_token');
    const name = this.parseName();
    return this.parseClassTail(s, kind, name, isAbstract, isFinal);
  }

  private nameList(): string[] {
    const out = [this.parseName()];
    while (this.acceptOp(',')) out.push(this.parseName());
    return out;
  }

  private parseClassTail(
    s: number,
    classKind: PhpClass['classKind'],
    name: string,
    isAbstract: boolean,
    isFinal: boolean,
  ): PhpClass {
    if (classKind === 'enum' && this.acceptOp(':')) this.parseType();
    let ext: string[] = [];
    let impl: string[] = [];
    if (this.isKw('extends')) {
      this.next();
      ext = this.nameList();
    }
    if (this.isKw('implements')) {
      this.next();
      impl = this.nameList();
    }
    this.expectOp('{');
    const members: PhpClassMember[] = [];
    const d = this.depth;
    while (!this.isOp('}')) {
      if (this.t.k === 'eof') throw new Bail('expected_token');
      const startIdx = this.i;
      const first = this.t;
      try {
        if (++this.depth > MAX_DEPTH) this.tooDeep();
        this.parseMember(classKind, members);
      } catch (e) {
        if (!(e instanceof Bail)) throw e;
        this.resync(startIdx, true);
        this.skip(e.reason, first.s);
      }
      this.depth = d;
    }
    this.next();
    return {
      kind: 'class',
      ...this.sp(s, this.prevEnd()),
      classKind,
      name,
      extends: ext,
      implements: impl,
      members,
      isAbstract,
      isFinal,
    };
  }

  private parseMember(classKind: PhpClass['classKind'], out: PhpClassMember[]): void {
    const s = this.t.s;
    let visibility: 'public' | 'private' | 'protected' | undefined;
    let isStatic = false;
    let isAbstract = false;
    while (this.t.k === 'id' && MODIFIERS.has(this.t.lc)) {
      const lc = this.next().lc;
      if (lc === 'public' || lc === 'private' || lc === 'protected') {
        visibility = lc;
        // PHP 8.4 asymmetric visibility `public private(set)`: the `(set)` part is dropped
        if (this.isOp('(') && this.peekAt(1).lc === 'set' && this.opAt(2, ')')) {
          this.next();
          this.next();
          this.next();
        }
      } else if (lc === 'static') isStatic = true;
      else if (lc === 'abstract') isAbstract = true;
      else if (lc === 'var') visibility = 'public';
    }
    visibility ??= 'public';
    const t = this.t;
    if (t.k === 'id' && t.lc === 'use') {
      this.next();
      const traits = this.nameList();
      if (this.isOp('{')) this.skipBraces();
      else this.endStmt();
      out.push({
        ...this.sp(s, this.prevEnd()),
        member: 'use_trait',
        name: traits.join(','),
        isStatic: false,
        isAbstract: false,
        traits,
      });
      return;
    }
    if (t.k === 'id' && t.lc === 'const') {
      this.next();
      let type: string | undefined;
      if (this.t.k === 'id' && (this.peekAt(1).k === 'id' || this.opAt(1, '|')))
        type = this.parseType();
      let itemStart = s;
      do {
        const n = this.next();
        if (n.k !== 'id') throw new Bail('unexpected_token');
        this.expectOp('=');
        const value = this.parseExpr(0);
        out.push({
          ...this.sp(itemStart, this.prevEnd()),
          member: 'const',
          name: n.v,
          visibility,
          isStatic: false,
          isAbstract: false,
          value,
          type,
        });
        itemStart = this.t.s;
      } while (this.acceptOp(','));
      this.endStmt();
      return;
    }
    if (t.k === 'id' && t.lc === 'case' && classKind === 'enum') {
      this.next();
      const n = this.next();
      if (n.k !== 'id') throw new Bail('unexpected_token');
      const value = this.acceptOp('=') ? this.parseExpr(0) : undefined;
      this.endStmt();
      out.push({
        ...this.sp(s, this.prevEnd()),
        member: 'case',
        name: n.v,
        isStatic: false,
        isAbstract: false,
        value,
      });
      return;
    }
    if (t.k === 'id' && t.lc === 'function') {
      this.next();
      this.acceptOp('&');
      const n = this.next();
      if (n.k !== 'id') throw new Bail('unexpected_token');
      const params = this.parseParams();
      if (this.acceptOp(':')) this.parseType();
      let body: PhpStmt[] | null = null;
      if (this.isOp('{')) body = this.parseBlockBody();
      else this.endStmt();
      out.push({
        ...this.sp(s, this.prevEnd()),
        member: 'method',
        name: n.v,
        visibility,
        isStatic,
        isAbstract: isAbstract || classKind === 'interface' || body === null,
        params,
        body,
      });
      return;
    }
    // property
    let type: string | undefined;
    if (this.t.k !== 'var') type = this.parseType();
    let itemStart = s;
    do {
      const v = this.next();
      if (v.k !== 'var') throw new Bail('unexpected_token');
      const value = this.acceptOp('=') ? this.parseExpr(0) : undefined;
      out.push({
        ...this.sp(itemStart, this.prevEnd()),
        member: 'property',
        name: v.v,
        visibility,
        isStatic,
        isAbstract: false,
        value,
        type,
      });
      itemStart = this.t.s;
    } while (this.acceptOp(','));
    if (this.isOp('{')) throw new Bail('unsupported_syntax'); // property hooks (PHP 8.4)
    this.endStmt();
  }

  private skipBraces(): void {
    this.expectOp('{');
    let depth = 1;
    while (depth > 0) {
      const t = this.next();
      if (t.k === 'eof') throw new Bail('expected_token');
      if (t.k === 'op') {
        if (t.v === '{') depth++;
        else if (t.v === '}') depth--;
      }
    }
  }

  // ---- expressions ---------------------------------------------------------------------------------

  parseExpr(minbp: number): PhpExpr {
    if (++this.depth > MAX_DEPTH) this.tooDeep();
    const e = this.exprLoop(minbp);
    this.depth--;
    return e;
  }

  private exprLoop(minbp: number): PhpExpr {
    const startOff = this.t.s;
    let left = this.parseUnary();
    for (;;) {
      const t = this.t;
      let op: string;
      if (t.k === 'op') op = t.v;
      else if (t.k === 'id' && WORD_OPS.has(t.lc)) op = t.lc;
      else break;
      if (t.k === 'op' && ASSIGN_OPS.has(op)) {
        if (!isLvalue(left)) break;
        this.next();
        let byRef = false;
        if (op === '=' && this.isOp('&')) {
          byRef = true;
          this.next();
        }
        const value = this.parseExpr(4);
        left = {
          kind: 'assign',
          ...this.sp(startOff, this.prevEnd()),
          op,
          target: left,
          value,
          byRef,
        };
        continue;
      }
      if (op === 'instanceof') {
        if (INSTANCEOF_BP <= minbp) break;
        this.next();
        const cls = this.parseInstanceofClass();
        left = { kind: 'instanceof', ...this.sp(startOff, this.prevEnd()), expr: left, class: cls };
        continue;
      }
      if (op === '?' && t.k === 'op') {
        if (TERNARY_BP <= minbp) break;
        this.next();
        let then: PhpExpr | null = null;
        if (this.isOp(':')) this.next();
        else {
          then = this.parseExpr(0);
          this.expectOp(':');
        }
        const els = this.parseExpr(TERNARY_BP);
        left = {
          kind: 'ternary',
          ...this.sp(startOff, this.prevEnd()),
          test: left,
          then,
          else: els,
        };
        continue;
      }
      const lbp = BINARY_BP.get(op);
      if (lbp === undefined || lbp <= minbp) break;
      this.next();
      const right = this.parseExpr(RIGHT_ASSOC.has(op) ? lbp - 1 : lbp);
      left = {
        kind: 'binary',
        ...this.sp(startOff, this.prevEnd()),
        op: op as PhpBinaryOp,
        left,
        right,
      };
    }
    return left;
  }

  private parseInstanceofClass(): PhpExpr {
    const t = this.t;
    if (t.k === 'id') {
      this.next();
      return { kind: 'name', ...this.sp(t.s, t.e), name: t.v };
    }
    return this.parseExpr(30);
  }

  private parseUnary(): PhpExpr {
    const t = this.t;
    const s = t.s;
    if (t.k === 'op') {
      switch (t.v) {
        case '!': {
          this.next();
          const expr = this.parseExpr(22);
          return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: '!', expr };
        }
        case '-':
        case '+':
        case '~':
        case '@':
        case '&': {
          this.next();
          const expr = this.parseExpr(24);
          return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: t.v, expr };
        }
        case '++':
        case '--': {
          this.next();
          const expr = this.parseExpr(24);
          return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: t.v, expr, prefix: true };
        }
        default:
          break;
      }
    } else if (t.k === 'cast') {
      this.next();
      const expr = this.parseExpr(24);
      return { kind: 'cast', ...this.sp(s, this.prevEnd()), type: t.v, expr };
    } else if (t.k === 'id' && !t.fq && PREFIX_KW.has(t.lc) && t.lc !== 'new') {
      return this.parsePrefixKeyword(t);
    }
    return this.parsePostfix(s);
  }

  private parsePrefixKeyword(t: Token): PhpExpr {
    const s = t.s;
    this.next();
    switch (t.lc) {
      case 'clone': {
        const expr = this.parseExpr(30);
        return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: 'clone', expr };
      }
      case 'throw': {
        const expr = this.parseExpr(0);
        return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: 'throw', expr };
      }
      case 'yield': {
        const n = this.t;
        if (
          n.k === 'eof' ||
          n.k === 'html' ||
          (n.k === 'op' && [';', ')', ']', ',', '}', ':'].includes(n.v))
        ) {
          const nul: PhpExpr = { kind: 'const', ...this.sp(t.e, t.e), name: 'null' };
          return { kind: 'unary', ...this.sp(s, t.e), op: 'yield', expr: nul };
        }
        if (n.k === 'id' && n.lc === 'from') {
          this.next();
          const expr = this.parseExpr(4);
          return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: 'yield from', expr };
        }
        let expr = this.parseExpr(4);
        let yieldKey: PhpExpr | undefined;
        if (this.acceptOp('=>')) {
          yieldKey = expr;
          expr = this.parseExpr(4);
        }
        return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: 'yield', expr, yieldKey };
      }
      default: {
        // print, include, include_once, require, require_once
        const expr = this.parseExpr(4);
        return { kind: 'unary', ...this.sp(s, this.prevEnd()), op: t.lc, expr };
      }
    }
  }

  private parseArgs(): { args: PhpArg[]; firstClass: boolean } {
    this.expectOp('(');
    if (this.isOp('...') && this.opAt(1, ')')) {
      this.next();
      this.next();
      return { args: [], firstClass: true };
    }
    const args: PhpArg[] = [];
    while (!this.isOp(')')) {
      const s = this.t.s;
      const spread = this.acceptOp('...');
      let name: string | undefined;
      if (!spread && this.t.k === 'id' && this.opAt(1, ':')) {
        name = this.next().v;
        this.next();
      }
      const value = this.parseExpr(0);
      args.push({ ...this.sp(s, this.prevEnd()), value, name, spread });
      if (!this.acceptOp(',')) break;
    }
    this.expectOp(')');
    return { args, firstClass: false };
  }

  private parsePostfix(startOff: number): PhpExpr {
    let node = this.parsePrimary();
    for (;;) {
      const t = this.t;
      if (t.k !== 'op') break;
      if (t.v === '[') {
        this.next();
        let index: PhpExpr | null = null;
        if (!this.isOp(']')) index = this.parseExpr(0);
        this.expectOp(']');
        node = { kind: 'index', ...this.sp(startOff, this.prevEnd()), object: node, index };
      } else if (t.v === '->' || t.v === '?->') {
        const nullsafe = t.v === '?->';
        this.next();
        const n = this.t;
        let name: string | null = null;
        let nameExpr: PhpExpr | undefined;
        let nameSpan: Span;
        if (n.k === 'id') {
          this.next();
          name = n.v;
          nameSpan = this.sp(n.s, n.e);
        } else if (n.k === 'var') {
          this.next();
          nameExpr = { kind: 'variable', ...this.sp(n.s, n.e), name: n.v };
          nameSpan = this.sp(n.s, n.e);
        } else if (n.k === 'op' && n.v === '{') {
          this.next();
          nameExpr = this.parseExpr(0);
          this.expectOp('}');
          nameSpan = this.sp(n.s, this.prevEnd());
        } else throw new Bail('unexpected_token');
        if (this.isOp('(')) {
          const { args, firstClass } = this.parseArgs();
          node = {
            kind: 'method_call',
            ...this.sp(startOff, this.prevEnd()),
            object: node,
            name,
            nameSpan,
            args,
            nullsafe,
            firstClass: firstClass ? true : undefined,
          };
        } else {
          node = {
            kind: 'property',
            ...this.sp(startOff, this.prevEnd()),
            object: node,
            name,
            nameExpr,
            nullsafe,
          };
        }
      } else if (t.v === '::') {
        this.next();
        const n = this.t;
        if (n.k === 'var') {
          this.next();
          if (this.isOp('(')) {
            const { args, firstClass } = this.parseArgs();
            node = {
              kind: 'static_call',
              ...this.sp(startOff, this.prevEnd()),
              class: node,
              name: null,
              args,
              firstClass: firstClass ? true : undefined,
            };
          } else {
            node = {
              kind: 'static_property',
              ...this.sp(startOff, this.prevEnd()),
              class: node,
              name: n.v,
            };
          }
        } else if (n.k === 'id') {
          this.next();
          if (this.isOp('(')) {
            const { args, firstClass } = this.parseArgs();
            node = {
              kind: 'static_call',
              ...this.sp(startOff, this.prevEnd()),
              class: node,
              name: n.v,
              args,
              firstClass: firstClass ? true : undefined,
            };
          } else {
            node = {
              kind: 'class_const',
              ...this.sp(startOff, this.prevEnd()),
              class: node,
              name: n.v,
            };
          }
        } else throw new Bail('unsupported_syntax');
      } else if (t.v === '(') {
        const { args, firstClass } = this.parseArgs();
        node = {
          kind: 'call',
          ...this.sp(startOff, this.prevEnd()),
          callee: node,
          args,
          firstClass: firstClass ? true : undefined,
        };
      } else if ((t.v === '++' || t.v === '--') && isLvalue(node)) {
        this.next();
        node = {
          kind: 'unary',
          ...this.sp(startOff, this.prevEnd()),
          op: t.v,
          expr: node,
          prefix: false,
        };
      } else break;
    }
    return node;
  }

  private parseArrayItems(close: string): PhpArrayItem[] {
    const items: PhpArrayItem[] = [];
    while (!this.isOp(close)) {
      if (this.isOp(',')) {
        const at = this.t.s;
        items.push({
          ...this.sp(at, at),
          key: null,
          value: this.unknown('list_hole', at, at),
          byRef: false,
          spread: false,
          empty: true,
        });
        this.next();
        continue;
      }
      const s = this.t.s;
      const spread = this.acceptOp('...');
      let byRef = this.acceptOp('&');
      let value = this.parseExpr(0);
      let key: PhpExpr | null = null;
      if (!spread && !byRef && this.acceptOp('=>')) {
        key = value;
        byRef = this.acceptOp('&');
        value = this.parseExpr(0);
      }
      items.push({ ...this.sp(s, this.prevEnd()), key, value, byRef, spread });
      if (!this.acceptOp(',')) break;
    }
    this.expectOp(close);
    return items;
  }

  private parseClosure(s: number, isStatic: boolean): PhpExpr {
    const kw = this.next();
    const arrow = kw.lc === 'fn';
    const byRefReturn = this.acceptOp('&');
    const params = this.parseParams();
    const uses: { name: string; byRef: boolean }[] = [];
    if (!arrow && this.isKw('use')) {
      this.next();
      this.expectOp('(');
      while (!this.isOp(')')) {
        const byRef = this.acceptOp('&');
        const v = this.next();
        if (v.k !== 'var') throw new Bail('unexpected_token');
        uses.push({ name: v.v, byRef });
        if (!this.acceptOp(',')) break;
      }
      this.expectOp(')');
    }
    let returnType: string | undefined;
    if (this.acceptOp(':')) returnType = this.parseType();
    let body: PhpStmt[];
    if (arrow) {
      this.expectOp('=>');
      const es = this.t.s;
      const expr = this.parseExpr(0);
      body = [{ kind: 'return', ...this.sp(es, this.prevEnd()), expr }];
    } else body = this.parseBlockBody();
    return {
      kind: 'closure',
      ...this.sp(s, this.prevEnd()),
      params,
      uses,
      body,
      arrow,
      byRefReturn,
      isStatic,
      returnType,
    };
  }

  private parseNew(): PhpExpr {
    const s = this.next().s;
    if (this.isKw('class')) {
      const cs = this.next().s;
      const args = this.isOp('(') ? this.parseArgs().args : [];
      const cls = this.parseClassTail(cs, 'class', '', false, false);
      return {
        kind: 'new',
        ...this.sp(s, this.prevEnd()),
        class: { kind: 'name', ...this.sp(cs, cs + 5), name: 'class@anonymous' },
        args,
        anonymousClass: cls,
      };
    }
    const t = this.t;
    let cls: PhpExpr;
    if (t.k === 'id') {
      this.next();
      cls = { kind: 'name', ...this.sp(t.s, t.e), name: t.v };
    } else if (t.k === 'var' || (t.k === 'op' && t.v === '$')) {
      cls = this.parsePrimary();
      for (;;) {
        const n = this.t;
        if (n.k === 'op' && (n.v === '->' || n.v === '?->') && this.peekAt(1).k === 'id') {
          this.next();
          const p = this.next();
          cls = {
            kind: 'property',
            ...this.sp(t.s, this.prevEnd()),
            object: cls,
            name: p.v,
            nullsafe: n.v === '?->',
          };
        } else if (n.k === 'op' && n.v === '::' && this.peekAt(1).k === 'var') {
          this.next();
          const p = this.next();
          cls = { kind: 'static_property', ...this.sp(t.s, this.prevEnd()), class: cls, name: p.v };
        } else if (n.k === 'op' && n.v === '[') {
          this.next();
          const index = this.parseExpr(0);
          this.expectOp(']');
          cls = { kind: 'index', ...this.sp(t.s, this.prevEnd()), object: cls, index };
        } else break;
      }
    } else if (t.k === 'op' && t.v === '(') {
      this.next();
      cls = this.parseExpr(0);
      this.expectOp(')');
    } else throw new Bail('unexpected_token');
    const args = this.isOp('(') ? this.parseArgs().args : [];
    return { kind: 'new', ...this.sp(s, this.prevEnd()), class: cls, args };
  }

  private parseMatch(): PhpExpr {
    const s = this.next().s;
    const subject = this.parseParenExpr();
    this.expectOp('{');
    const arms: { conditions: PhpExpr[] | null; body: PhpExpr }[] = [];
    while (!this.isOp('}')) {
      let conditions: PhpExpr[] | null = null;
      if (this.isKw('default') && (this.opAt(1, '=>') || this.opAt(1, ','))) {
        this.next();
        this.acceptOp(',');
      } else {
        conditions = [];
        for (;;) {
          conditions.push(this.parseExpr(0));
          if (this.acceptOp(',')) {
            if (this.isOp('=>')) break;
            continue;
          }
          break;
        }
      }
      this.expectOp('=>');
      arms.push({ conditions, body: this.parseExpr(0) });
      if (!this.acceptOp(',')) break;
    }
    this.expectOp('}');
    return { kind: 'match', ...this.sp(s, this.prevEnd()), subject, arms };
  }

  private parsePrimary(): PhpExpr {
    const t = this.t;
    switch (t.k) {
      case 'var':
        this.next();
        return { kind: 'variable', ...this.sp(t.s, t.e), name: t.v };
      case 'num':
        this.next();
        return { kind: 'number', ...this.sp(t.s, t.e) };
      case 'str':
        this.next();
        return {
          kind: 'string',
          ...this.sp(t.s, t.e),
          value: t.info.value,
          host: t.info.host,
          maskLike: t.info.mask ? true : undefined,
        };
      case 'tpl':
        this.next();
        return this.interpolated(t);
      case 'bt':
        this.next();
        this.skip('backtick', t.s);
        return this.unknown('backtick', t.s, t.e);
      case 'op':
        return this.parseOpPrimary(t);
      case 'id':
        return this.parseIdent(t);
      default:
        throw new Bail('expected_expression');
    }
  }

  private parseOpPrimary(t: Token): PhpExpr {
    if (t.v === '(') {
      this.next();
      const e = this.parseExpr(0);
      this.expectOp(')');
      return e;
    }
    if (t.v === '[') {
      this.next();
      const items = this.parseArrayItems(']');
      return { kind: 'array', ...this.sp(t.s, this.prevEnd()), items };
    }
    if (t.v === '$') {
      this.next();
      if (this.isOp('{')) {
        this.next();
        const expr = this.parseExpr(0);
        this.expectOp('}');
        return { kind: 'variable_variable', ...this.sp(t.s, this.prevEnd()), expr };
      }
      const expr = this.parsePrimaryVarOnly();
      return { kind: 'variable_variable', ...this.sp(t.s, this.prevEnd()), expr };
    }
    throw new Bail('expected_expression');
  }

  private parsePrimaryVarOnly(): PhpExpr {
    const t = this.t;
    if (t.k === 'var' || (t.k === 'op' && t.v === '$')) return this.parsePrimary();
    throw new Bail('unexpected_token');
  }

  private parseIdent(t: Token): PhpExpr {
    const lc = t.lc;
    const n1 = this.peekAt(1);
    const callNext = n1.k === 'op' && n1.v === '(';
    if (!t.fq) {
      switch (lc) {
        case 'array':
        case 'list':
          if (callNext) {
            this.next();
            this.next();
            const items = this.parseArrayItems(')');
            return { kind: 'array', ...this.sp(t.s, this.prevEnd()), items };
          }
          break;
        case 'isset':
          if (callNext) {
            this.next();
            this.next();
            const exprs = this.parseExprList(')');
            this.expectOp(')');
            return { kind: 'isset', ...this.sp(t.s, this.prevEnd()), exprs };
          }
          break;
        case 'empty':
          if (callNext) {
            this.next();
            this.next();
            const expr = this.parseExpr(0);
            this.expectOp(')');
            return { kind: 'empty', ...this.sp(t.s, this.prevEnd()), expr };
          }
          break;
        case 'exit':
        case 'die': {
          this.next();
          const callee: PhpExpr = { kind: 'name', ...this.sp(t.s, t.e), name: lc };
          const args = this.isOp('(') ? this.parseArgs().args : [];
          return { kind: 'call', ...this.sp(t.s, this.prevEnd()), callee, args };
        }
        case 'function':
          return this.parseClosure(t.s, false);
        case 'fn':
          if (callNext || (n1.k === 'op' && n1.v === '&')) return this.parseClosure(t.s, false);
          break;
        case 'static':
          if (n1.k === 'id' && (n1.lc === 'function' || n1.lc === 'fn')) {
            this.next();
            return this.parseClosure(t.s, true);
          }
          break;
        case 'new':
          return this.parseNew();
        case 'match':
          if (callNext) return this.parseMatch();
          break;
        default:
          break;
      }
    }
    this.next();
    if (callNext || (n1.k === 'op' && n1.v === '::'))
      return { kind: 'name', ...this.sp(t.s, t.e), name: t.v };
    return { kind: 'const', ...this.sp(t.s, t.e), name: t.v };
  }

  // ---- interpolated strings ------------------------------------------------------------------------

  private interpolated(t: TplTok): PhpExpr {
    const parts: PhpExpr[] = [];
    const partSpans: Span[] = [];
    for (const p of t.tpl.parts) {
      partSpans.push(this.sp(p.s, p.e));
      parts.push(this.tplPart(p));
    }
    return { kind: 'interpolated', ...this.sp(t.s, t.e), parts, host: t.tpl.host, partSpans };
  }

  private subExpr(from: number, to: number): PhpExpr {
    const toks = tokenize(this.text, from, to, true, this.commandHost);
    const sub = new Parser(this.text, this.lines, toks, this.skipped, this.depth, this.commandHost);
    const e = sub.parseExpr(0);
    if (sub.t.k !== 'eof') throw new Bail('interpolation_syntax');
    return e;
  }

  private tplPart(p: TplPart): PhpExpr {
    switch (p.kind) {
      case 'simple': {
        const v: PhpExpr = { kind: 'variable', ...this.sp(p.s, p.nameEnd), name: p.name };
        if (p.index !== null) {
          const ix = p.index;
          let index: PhpExpr;
          if (ix.kind === 'var')
            index = { kind: 'variable', ...this.sp(ix.s, ix.e), name: ix.text };
          else if (ix.kind === 'num') index = { kind: 'number', ...this.sp(ix.s, ix.e) };
          else {
            index = {
              kind: 'string',
              ...this.sp(ix.s, ix.e),
              value: SIMPLE_NAME_RE.test(ix.text) ? ix.text : undefined,
            };
          }
          return { kind: 'index', ...this.sp(p.s, p.e), object: v, index };
        }
        if (p.prop !== null) {
          return {
            kind: 'property',
            ...this.sp(p.s, p.e),
            object: v,
            name: p.prop.name,
            nullsafe: p.prop.nullsafe,
          };
        }
        return v;
      }
      case 'brace':
        return this.guardedSub(p, () => this.subExpr(p.is, p.ie));
      case 'dollar': {
        const inner = this.text.slice(p.is, p.ie);
        if (SIMPLE_NAME_RE.test(inner))
          return { kind: 'variable', ...this.sp(p.is, p.ie), name: inner };
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\[/.exec(inner);
        if (m && inner.endsWith(']')) {
          const nameLen = (m[1] ?? '').length;
          const object: PhpExpr = {
            kind: 'variable',
            ...this.sp(p.is, p.is + nameLen),
            name: m[1] ?? '',
          };
          return this.guardedSub(p, () => ({
            kind: 'index',
            ...this.sp(p.is, p.ie),
            object,
            index: this.subExpr(p.is + nameLen + 1, p.ie - 1),
          }));
        }
        return this.guardedSub(p, () => ({
          kind: 'variable_variable',
          ...this.sp(p.is, p.ie),
          expr: this.subExpr(p.is, p.ie),
        }));
      }
    }
  }

  /** Runs a sub-parse of an interpolated piece; what fails becomes a PhpUnknown instead of failing the file. */
  private guardedSub(p: TplPart, fn: () => PhpExpr): PhpExpr {
    try {
      return fn();
    } catch (e) {
      if (e instanceof PhpSyntaxError && e.reason === 'too_deep') throw e;
      if (!(e instanceof Bail) && !(e instanceof PhpSyntaxError)) throw e;
      this.skip('interpolation_syntax', p.s);
      return this.unknown('interpolation_syntax', p.s, p.e);
    }
  }
}

/** Parses PHP source text into the tree of ast.ts. Throws PhpSyntaxError only for a broken file. */
export function parsePhp(text: string, commandHost?: CommandHost): PhpFile {
  const toks = tokenize(text, 0, text.length, false, commandHost);
  const lines = new LineIndex(text);
  return new Parser(text, lines, toks, [], 0, commandHost).parseFile();
}
