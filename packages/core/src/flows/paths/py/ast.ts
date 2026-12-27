/**
 * Syntax tree of Python 3 as the data-path analysis reads it. Written for this project: no Python parser is
 * a dependency, no Python is installed or run, and nothing of the analysed code is ever executed.
 *
 * Every node has `start`/`end` (UTF-16 offsets into the source text, end exclusive) and `line`/`column`
 * (1-based, of `start`). The tree keeps no text of a string: a string is the places of its pieces, and
 * whoever needs the text reads it from the source.
 *
 * A statement that the parser does not understand becomes {@link PyUnknownStmt}, and parsing goes on with
 * the next one. A broken file (a string or a bracket that never ends, indentation that fits nothing, or too
 * many statements that were not understood) fails as a whole with {@link PySyntaxError}.
 */

export interface Span {
  start: number;
  end: number;
  line: number;
  column: number;
}

/** Fixed codes only: never a piece of the source. */
export type PySyntaxReason =
  | 'unterminated_string'
  | 'unterminated_bracket'
  | 'unbalanced_bracket'
  | 'indentation'
  | 'unexpected_character'
  | 'not_understood'
  | 'too_deep';

export class PySyntaxError extends Error {
  constructor(
    readonly line: number,
    readonly column: number,
    readonly reason: PySyntaxReason,
  ) {
    super(`Python source could not be read (${reason}) at ${line}:${column}`);
    this.name = 'PySyntaxError';
  }
}

export type PyExpr =
  | PyName
  | PyNumber
  | PyString
  | PyFString
  | PyConst
  | PyTuple
  | PyList
  | PySet
  | PyDict
  | PyAttr
  | PySub
  | PySlice
  | PyCall
  | PyLambda
  | PyUnary
  | PyBinary
  | PyBool
  | PyCompare
  | PyIfExp
  | PyComp
  | PyAwait
  | PyYield
  | PyNamed
  | PyStarred;

export interface PyName extends Span {
  kind: 'name';
  name: string;
}
export interface PyNumber extends Span {
  kind: 'number';
}
/** One or more literals written side by side. `pieces` are the places of their contents, without quotes. */
export interface PyString extends Span {
  kind: 'string';
  pieces: Span[];
  isBytes: boolean;
  /** A raw string: a backslash is a backslash. */
  isRaw: boolean;
}
/** `f"…{x}…"`, also joined with plain literals beside it. */
export interface PyFString extends Span {
  kind: 'fstring';
  parts: ({ lit: Span } | { expr: PyExpr; span: Span })[];
}
/** `None`, `True`, `False`, `...`. */
export interface PyConst extends Span {
  kind: 'const';
  value: 'None' | 'True' | 'False' | '...';
}
export interface PyTuple extends Span {
  kind: 'tuple';
  items: PyExpr[];
}
export interface PyList extends Span {
  kind: 'list';
  items: PyExpr[];
}
export interface PySet extends Span {
  kind: 'set';
  items: PyExpr[];
}
export interface PyDictItem extends Span {
  /** `null`: `**value`. */
  key: PyExpr | null;
  value: PyExpr;
}
export interface PyDict extends Span {
  kind: 'dict';
  items: PyDictItem[];
}
export interface PyAttr extends Span {
  kind: 'attr';
  obj: PyExpr;
  name: string;
  nameSpan: Span;
}
export interface PySub extends Span {
  kind: 'sub';
  obj: PyExpr;
  index: PyExpr;
}
/** `a:b:c` inside `[]`. */
export interface PySlice extends Span {
  kind: 'slice';
  lower: PyExpr | null;
  upper: PyExpr | null;
  step: PyExpr | null;
}
export interface PyArg extends Span {
  value: PyExpr;
  /** `name=value`. */
  name?: string;
  /** 1: `*value`, 2: `**value`. */
  star?: 1 | 2;
}
export interface PyCall extends Span {
  kind: 'call';
  callee: PyExpr;
  args: PyArg[];
}
export interface PyParam extends Span {
  name: string;
  annotation?: PyExpr;
  default?: PyExpr;
  /** `star`: `*args`, `dstar`: `**kwargs`, `kw`: after `*`, by name only. */
  mode: 'pos' | 'star' | 'kw' | 'dstar';
}
export interface PyLambda extends Span {
  kind: 'lambda';
  params: PyParam[];
  body: PyExpr;
}
export interface PyUnary extends Span {
  kind: 'unary';
  op: 'not' | '-' | '+' | '~';
  expr: PyExpr;
}
export interface PyBinary extends Span {
  kind: 'binary';
  op: string;
  left: PyExpr;
  right: PyExpr;
}
/** `a and b`, `a or b`: one of its values. */
export interface PyBool extends Span {
  kind: 'bool';
  op: 'and' | 'or';
  values: PyExpr[];
}
/** `a < b <= c`, `x in y`, `x is not None`. */
export interface PyCompare extends Span {
  kind: 'compare';
  parts: PyExpr[];
  ops: string[];
}
export interface PyIfExp extends Span {
  kind: 'ifexp';
  test: PyExpr;
  then: PyExpr;
  else: PyExpr;
}
export interface PyCompFor {
  target: PyExpr;
  iter: PyExpr;
  ifs: PyExpr[];
  isAsync: boolean;
}
/** A comprehension or a generator expression. `value`: of a dict comprehension, with `elt` as its key. */
export interface PyComp extends Span {
  kind: 'comp';
  form: 'list' | 'set' | 'dict' | 'gen';
  elt: PyExpr;
  value?: PyExpr;
  clauses: PyCompFor[];
}
export interface PyAwait extends Span {
  kind: 'await';
  expr: PyExpr;
}
export interface PyYield extends Span {
  kind: 'yield';
  expr: PyExpr | null;
  isFrom: boolean;
}
/** `(name := value)`. */
export interface PyNamed extends Span {
  kind: 'named';
  target: PyName;
  value: PyExpr;
}
/** `*x` in a list, a tuple or a target. */
export interface PyStarred extends Span {
  kind: 'starred';
  expr: PyExpr;
}

export type PyPattern =
  | (Span & { kind: 'wild' })
  | (Span & { kind: 'capture'; name: string })
  | (Span & { kind: 'value'; expr: PyExpr })
  | (Span & { kind: 'seq'; items: PyPattern[] })
  | (Span & { kind: 'star'; name: string | null })
  | (Span & { kind: 'map'; items: { key: PyExpr; pattern: PyPattern }[]; rest: string | null })
  | (Span & {
      kind: 'class';
      cls: PyExpr;
      positional: PyPattern[];
      keywords: { name: string; pattern: PyPattern }[];
    })
  | (Span & { kind: 'or'; options: PyPattern[] })
  | (Span & { kind: 'as'; pattern: PyPattern; name: string });

export type PyStmt =
  | PyExprStmt
  | PyAssign
  | PyAugAssign
  | PyReturn
  | PyDelete
  | PySimple
  | PyRaise
  | PyScope
  | PyImport
  | PyFrom
  | PyIf
  | PyWhile
  | PyFor
  | PyTry
  | PyWith
  | PyDef
  | PyClass
  | PyMatch
  | PyAssert
  | PyUnknownStmt;

export interface PyExprStmt extends Span {
  kind: 'expr';
  expr: PyExpr;
}
/** `a = b = value`, `x: T = value`, `x: T`. */
export interface PyAssign extends Span {
  kind: 'assign';
  targets: PyExpr[];
  value: PyExpr | null;
  annotation?: PyExpr;
}
export interface PyAugAssign extends Span {
  kind: 'augassign';
  target: PyExpr;
  /** Without the `=`: `+`, `|`, `//`. */
  op: string;
  value: PyExpr;
}
export interface PyReturn extends Span {
  kind: 'return';
  expr: PyExpr | null;
}
export interface PyDelete extends Span {
  kind: 'del';
  targets: PyExpr[];
}
/** `pass`, `break`, `continue`, and a `type X = …` alias. */
export interface PySimple extends Span {
  kind: 'pass' | 'break' | 'continue';
}
export interface PyRaise extends Span {
  kind: 'raise';
  exc: PyExpr | null;
  cause: PyExpr | null;
}
export interface PyScope extends Span {
  kind: 'global' | 'nonlocal';
  names: string[];
}
/** `import a.b as c, d`. */
export interface PyImport extends Span {
  kind: 'import';
  names: { module: string; alias: string | null }[];
}
/** `from ..a.b import c as d, e`, `from x import *`. */
export interface PyFrom extends Span {
  kind: 'from';
  /** Dots before the name. */
  level: number;
  module: string;
  names: { name: string; alias: string | null }[] | '*';
}
export interface PyIf extends Span {
  kind: 'if';
  test: PyExpr;
  body: PyStmt[];
  orelse: PyStmt[];
}
export interface PyWhile extends Span {
  kind: 'while';
  test: PyExpr;
  body: PyStmt[];
  orelse: PyStmt[];
}
export interface PyFor extends Span {
  kind: 'for';
  target: PyExpr;
  iter: PyExpr;
  body: PyStmt[];
  orelse: PyStmt[];
  isAsync: boolean;
}
export interface PyHandler extends Span {
  type: PyExpr | null;
  name: string | null;
  body: PyStmt[];
}
export interface PyTry extends Span {
  kind: 'try';
  body: PyStmt[];
  handlers: PyHandler[];
  orelse: PyStmt[];
  finalbody: PyStmt[];
}
export interface PyWith extends Span {
  kind: 'with';
  items: { context: PyExpr; target: PyExpr | null }[];
  body: PyStmt[];
  isAsync: boolean;
}
export interface PyDef extends Span {
  kind: 'def';
  name: string;
  nameSpan: Span;
  params: PyParam[];
  returns: PyExpr | null;
  body: PyStmt[];
  decorators: PyExpr[];
  isAsync: boolean;
}
export interface PyClass extends Span {
  kind: 'class';
  name: string;
  bases: PyArg[];
  body: PyStmt[];
  decorators: PyExpr[];
}
export interface PyCase extends Span {
  pattern: PyPattern;
  guard: PyExpr | null;
  body: PyStmt[];
}
export interface PyMatch extends Span {
  kind: 'match';
  subject: PyExpr;
  cases: PyCase[];
}
export interface PyAssert extends Span {
  kind: 'assert';
  test: PyExpr;
  message: PyExpr | null;
}
/** Not understood; the statements inside, if it had a block, are lost with it. */
export interface PyUnknownStmt extends Span {
  kind: 'unknown_stmt';
}

export interface PyFile {
  body: PyStmt[];
  /** Statements that were not understood. */
  skipped: Span[];
}
