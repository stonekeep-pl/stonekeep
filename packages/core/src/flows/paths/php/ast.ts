/**
 * Syntax tree of the subset of PHP 8.3 that the data-path analysis reads. Written for this project:
 * no PHP parser is a dependency, and nothing is ever executed.
 *
 * Every node has `start`/`end` (UTF-16 offsets into the source text, end exclusive) and `line`/`column`
 * (1-based, of `start`). The tree never keeps the text of a string unless it looks like an identifier
 * (see {@link PhpString.value}): array keys, hook names and class names are needed, values are not.
 *
 * What the parser does not understand becomes {@link PhpUnknown} (an expression) or
 * {@link PhpUnknownStmt} (a statement); parsing then goes on after the construct. Only a broken file
 * (unbalanced brackets, an unterminated string or comment) fails as a whole.
 */

export interface Span {
  start: number;
  end: number;
  line: number;
  column: number;
}

export type PhpExpr =
  | PhpVariable
  | PhpVariableVariable
  | PhpName
  | PhpString
  | PhpInterpolated
  | PhpNumber
  | PhpConstFetch
  | PhpArray
  | PhpPropertyFetch
  | PhpStaticPropertyFetch
  | PhpClassConstFetch
  | PhpIndex
  | PhpCall
  | PhpMethodCall
  | PhpStaticCall
  | PhpNew
  | PhpClosure
  | PhpBinary
  | PhpUnary
  | PhpAssign
  | PhpTernary
  | PhpIsset
  | PhpEmpty
  | PhpCast
  | PhpMatch
  | PhpInstanceof
  | PhpUnknown;

/** `$name`. `this` for `$this`. */
export interface PhpVariable extends Span {
  kind: 'variable';
  name: string;
}

/** `$$name` or `${expr}`: the name is computed at run time. */
export interface PhpVariableVariable extends Span {
  kind: 'variable_variable';
  expr: PhpExpr;
}

/** A bare name: function, class or constant, e.g. `wc_get_order`, `\WC_Logger`, `Foo\Bar`. Leading `\` removed. */
export interface PhpName extends Span {
  kind: 'name';
  name: string;
}

/**
 * A single- or double-quoted string, heredoc or nowdoc without interpolation.
 * `value` holds the text only when it matches /^[A-Za-z_][A-Za-z0-9_.\-:\/]{0,79}$/ and contains no
 * `//` (i.e. it can be a key, a hook name, a class name; never a URL). Otherwise `value` is undefined.
 * `host` holds the lower-cased host name when the string is an absolute http(s) URL
 * (e.g. `api.openai.com`), and nothing else of it.
 */
export interface PhpString extends Span {
  kind: 'string';
  value?: string | undefined;
  host?: string | undefined;
  /** Only `*`, `x`, `X`, `#`, `•` and spaces, at least one char: a typical mask text. */
  maskLike?: boolean | undefined;
}

/** A double-quoted string or heredoc with `$var`, `{$expr}`, `${name}`: only the embedded expressions are kept. */
export interface PhpInterpolated extends Span {
  kind: 'interpolated';
  parts: PhpExpr[];
  /** Lower-cased host when the literal prefix is an absolute http(s) URL. */
  host?: string | undefined;
  /**
   * Parallel to `parts`: the span of each embedded piece INCLUDING its braces (`{$x}`, `${x}`), or of `$x`
   * itself for the simple syntax. An editor replaces exactly this range.
   */
  partSpans?: Span[] | undefined;
}

export interface PhpNumber extends Span {
  kind: 'number';
}

/** `true`, `false`, `null`, `PHP_EOL`, `CURLOPT_POSTFIELDS`, ... : a constant by name. */
export interface PhpConstFetch extends Span {
  kind: 'const';
  name: string;
}

export interface PhpArrayItem extends Span {
  /** `null` for a list item without key. */
  key: PhpExpr | null;
  value: PhpExpr;
  byRef: boolean;
  /** `...$other` */
  spread: boolean;
  /** A skipped slot of a destructuring list (`[, $b] = ...`): `value` is a zero-width placeholder. */
  empty?: boolean | undefined;
}

/** `[...]`, `array(...)`, also `list(...)` and `[$a, $b] = ...` on the left of an assignment. */
export interface PhpArray extends Span {
  kind: 'array';
  items: PhpArrayItem[];
}

/** `$obj->name`, `$obj?->name`, `$obj->{$expr}`, `$obj->$var`. `name` is null when computed. */
export interface PhpPropertyFetch extends Span {
  kind: 'property';
  object: PhpExpr;
  name: string | null;
  nameExpr?: PhpExpr | undefined;
  nullsafe: boolean;
}

/** `Foo::$bar`, `static::$x`. */
export interface PhpStaticPropertyFetch extends Span {
  kind: 'static_property';
  class: PhpExpr;
  name: string | null;
}

/** `Foo::BAR`, `self::X`, `Foo::class`. */
export interface PhpClassConstFetch extends Span {
  kind: 'class_const';
  class: PhpExpr;
  name: string;
}

/** `$a['key']`, `$a[$k]`, `$a[]` (index null, only as assignment target). */
export interface PhpIndex extends Span {
  kind: 'index';
  object: PhpExpr;
  index: PhpExpr | null;
}

export interface PhpArg extends Span {
  value: PhpExpr;
  /** Named argument `name: value`. */
  name?: string | undefined;
  spread: boolean;
}

/** `foo(...)`, `$fn(...)`, `(expr)(...)`. `callee` is a PhpName for a plain function. */
export interface PhpCall extends Span {
  kind: 'call';
  callee: PhpExpr;
  args: PhpArg[];
  /** `foo(...)` first-class callable syntax. */
  firstClass?: boolean | undefined;
}

/** `$obj->name(...)`, `$obj?->name(...)`, `$obj->$m(...)`. `name` null when computed. */
export interface PhpMethodCall extends Span {
  kind: 'method_call';
  object: PhpExpr;
  name: string | null;
  /** Span of the method name (or of the computed name expression). */
  nameSpan: Span;
  args: PhpArg[];
  nullsafe: boolean;
  /** `$obj->name(...)` first-class callable syntax (then `args` is empty). */
  firstClass?: boolean | undefined;
}

/** `Foo::bar(...)`, `self::x()`, `parent::__construct()`, `static::make()`. */
export interface PhpStaticCall extends Span {
  kind: 'static_call';
  class: PhpExpr;
  name: string | null;
  args: PhpArg[];
  /** `Foo::bar(...)` first-class callable syntax (then `args` is empty). */
  firstClass?: boolean | undefined;
}

/** `new Foo(...)`, `new $cls`, `new class(...) { ... }` (class body kept as `anonymousClass`). */
export interface PhpNew extends Span {
  kind: 'new';
  class: PhpExpr;
  args: PhpArg[];
  anonymousClass?: PhpClass | undefined;
}

export interface PhpParam extends Span {
  name: string;
  /** Type as written, without leading `?` and `\`; union/intersection types joined by `|`/`&`. */
  type?: string | undefined;
  default?: PhpExpr | undefined;
  byRef: boolean;
  variadic: boolean;
  /** Constructor promotion: `public`, `private`, `protected` (readonly ignored). */
  promoted?: 'public' | 'private' | 'protected' | undefined;
}

/** `function (...) use (...) { }`, `fn (...) => expr`, `static function ...`. */
export interface PhpClosure extends Span {
  kind: 'closure';
  params: PhpParam[];
  uses: { name: string; byRef: boolean }[];
  /** Arrow functions get `[{kind:'return', expr}]`. */
  body: PhpStmt[];
  arrow: boolean;
  byRefReturn: boolean;
  /** `static function` / `static fn`. */
  isStatic?: boolean | undefined;
  returnType?: string | undefined;
}

export type PhpBinaryOp =
  | '.'
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '**'
  | '&&'
  | '||'
  | 'and'
  | 'or'
  | 'xor'
  | '??'
  | '=='
  | '==='
  | '!='
  | '!=='
  | '<>'
  | '<'
  | '>'
  | '<='
  | '>='
  | '<=>'
  | '&'
  | '|'
  | '^'
  | '<<'
  | '>>';

export interface PhpBinary extends Span {
  kind: 'binary';
  op: PhpBinaryOp;
  left: PhpExpr;
  right: PhpExpr;
}

/** `!`, `-`, `+`, `~`, `@` (error suppression), `++`/`--` pre and post, `&` (reference in some places), `print`, `clone`, `throw` (as expression), `yield`, `yield from`, `include`, `require`... */
export interface PhpUnary extends Span {
  kind: 'unary';
  op: string;
  expr: PhpExpr;
  /** `++`/`--` only: true for the prefix form. */
  prefix?: boolean | undefined;
  /** `yield $key => $value`: the key (`expr` is the value). */
  yieldKey?: PhpExpr | undefined;
}

/** `=`, `.=`, `+=`, `??=`, ... and `=&`. `target` may be a PhpArray for list destructuring. */
export interface PhpAssign extends Span {
  kind: 'assign';
  op: string;
  target: PhpExpr;
  value: PhpExpr;
  byRef: boolean;
}

/** `a ? b : c`, `a ?: c` (then null). */
export interface PhpTernary extends Span {
  kind: 'ternary';
  test: PhpExpr;
  then: PhpExpr | null;
  else: PhpExpr;
}

export interface PhpIsset extends Span {
  kind: 'isset';
  exprs: PhpExpr[];
}

export interface PhpEmpty extends Span {
  kind: 'empty';
  expr: PhpExpr;
}

/** `(string) $x`, `(int)`, `(array)`, `(object)`, `(bool)`, `(float)`. */
export interface PhpCast extends Span {
  kind: 'cast';
  type: string;
  expr: PhpExpr;
}

export interface PhpMatch extends Span {
  kind: 'match';
  subject: PhpExpr;
  arms: { conditions: PhpExpr[] | null; body: PhpExpr }[];
}

export interface PhpInstanceof extends Span {
  kind: 'instanceof';
  expr: PhpExpr;
  class: PhpExpr;
}

/** Something the parser skipped over: `eval(...)` is NOT this, it is a PhpCall to name `eval`. */
export interface PhpUnknown extends Span {
  kind: 'unknown';
  /** Short fixed code of what it was, e.g. `backtick`, `heredoc_complex`, `unsupported_syntax`. */
  reason: string;
}

export type PhpStmt =
  | PhpExprStmt
  | PhpEcho
  | PhpReturn
  | PhpIf
  | PhpWhile
  | PhpDoWhile
  | PhpFor
  | PhpForeach
  | PhpSwitch
  | PhpTry
  | PhpBlock
  | PhpFunctionDecl
  | PhpClass
  | PhpGlobal
  | PhpStaticVar
  | PhpUnset
  | PhpBreak
  | PhpNamespace
  | PhpUse
  | PhpConstStmt
  | PhpInlineHtml
  | PhpUnknownStmt;

export interface PhpExprStmt extends Span {
  kind: 'expr';
  expr: PhpExpr;
}
export interface PhpEcho extends Span {
  kind: 'echo';
  exprs: PhpExpr[];
}
export interface PhpReturn extends Span {
  kind: 'return';
  expr: PhpExpr | null;
}
export interface PhpIf extends Span {
  kind: 'if';
  test: PhpExpr;
  then: PhpStmt[];
  /** `elseif` chains are nested ifs in `else`. Also handles the `if (): ... endif;` syntax. */
  else: PhpStmt[] | null;
}
export interface PhpWhile extends Span {
  kind: 'while';
  test: PhpExpr;
  body: PhpStmt[];
}
export interface PhpDoWhile extends Span {
  kind: 'do_while';
  test: PhpExpr;
  body: PhpStmt[];
}
export interface PhpFor extends Span {
  kind: 'for';
  init: PhpExpr[];
  test: PhpExpr[];
  update: PhpExpr[];
  body: PhpStmt[];
}
export interface PhpForeach extends Span {
  kind: 'foreach';
  subject: PhpExpr;
  key: PhpExpr | null;
  /** May be a PhpArray (`foreach ($rows as [$a, $b])`). */
  value: PhpExpr;
  byRef: boolean;
  body: PhpStmt[];
}
export interface PhpSwitch extends Span {
  kind: 'switch';
  subject: PhpExpr;
  cases: { test: PhpExpr | null; body: PhpStmt[] }[];
}
export interface PhpTry extends Span {
  kind: 'try';
  body: PhpStmt[];
  catches: { types: string[]; variable: string | null; body: PhpStmt[] }[];
  finally: PhpStmt[] | null;
}
export interface PhpBlock extends Span {
  kind: 'block';
  body: PhpStmt[];
}
export interface PhpFunctionDecl extends Span {
  kind: 'function';
  name: string;
  /** Span of the name, for messages. */
  nameSpan: Span;
  params: PhpParam[];
  body: PhpStmt[];
  byRefReturn: boolean;
  returnType?: string | undefined;
}
export interface PhpClassMember extends Span {
  member: 'method' | 'property' | 'const' | 'use_trait' | 'case';
  name: string;
  visibility?: 'public' | 'private' | 'protected' | undefined;
  isStatic: boolean;
  isAbstract: boolean;
  /** Methods only. Abstract and interface methods have `body: null`. */
  params?: PhpParam[] | undefined;
  body?: PhpStmt[] | null | undefined;
  /** Properties and constants: default value. */
  value?: PhpExpr | undefined;
  /** Properties: declared type. */
  type?: string | undefined;
  /** `use_trait`: trait names. */
  traits?: string[] | undefined;
}
export interface PhpClass extends Span {
  kind: 'class';
  classKind: 'class' | 'interface' | 'trait' | 'enum';
  /** Empty string for an anonymous class. Without namespace. */
  name: string;
  extends: string[];
  implements: string[];
  members: PhpClassMember[];
  isAbstract: boolean;
  isFinal: boolean;
}
export interface PhpGlobal extends Span {
  kind: 'global';
  names: string[];
}
export interface PhpStaticVar extends Span {
  kind: 'static_var';
  vars: { name: string; value: PhpExpr | null }[];
}
export interface PhpUnset extends Span {
  kind: 'unset';
  targets: PhpExpr[];
}
/** `break`, `continue`, `goto`, labels: nothing the analysis needs. */
export interface PhpBreak extends Span {
  kind: 'break';
  /** `break`, `continue`: the statements behind it in the same list never run. */
  leaves?: true | undefined;
}
/** `namespace Foo;` (body: following statements up to the next namespace) or `namespace Foo { }`. */
export interface PhpNamespace extends Span {
  kind: 'namespace';
  name: string;
  body: PhpStmt[];
}
/** `use Foo\Bar as Baz;`, `use function ...`, group uses expanded. */
export interface PhpUse extends Span {
  kind: 'use';
  uses: { name: string; alias: string; useKind: 'class' | 'function' | 'const' }[];
}
/** `const X = ...;` and `define('X', ...)` stays a call. */
export interface PhpConstStmt extends Span {
  kind: 'const_stmt';
  consts: { name: string; value: PhpExpr }[];
}
/** Text outside `<?php ... ?>`, and `?> ... <?php` inside; `<?= expr ?>` is a PhpEcho. */
export interface PhpInlineHtml extends Span {
  kind: 'inline_html';
}
export interface PhpUnknownStmt extends Span {
  kind: 'unknown_stmt';
  reason: string;
}

export interface PhpFile {
  body: PhpStmt[];
  /** Constructs that were skipped, by code, with the position of each. */
  skipped: { reason: string; line: number; column: number }[];
}

export class PhpSyntaxError extends Error {
  constructor(
    readonly line: number,
    readonly column: number,
    /** A fixed code such as `unterminated_string`; never source text. */
    readonly reason: string,
  ) {
    super(`PHP syntax error (${reason}) at ${line}:${column}`);
  }
}
