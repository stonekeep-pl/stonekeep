import type { Says } from './cuts.js';
import type { SqlRead } from './sql-read.js';
/**
 * A small intermediate language that both front ends (TypeScript/JavaScript and PHP) lower their
 * syntax trees into. The engine reads only this. Nothing here holds the text of a string literal,
 * except short identifier-like strings (keys, hook names, class names), and never a URL: a URL is
 * reduced to its host, and only when the host is known (an AI or analytics endpoint).
 */

/** A place in the analysed code. `start`/`end` are UTF-16 offsets into the file, for edits. */
export interface Pos {
  file: string;
  line: number;
  column: number;
  start: number;
  end: number;
}

export type Lang = 'ts' | 'js' | 'php' | 'py';

export type Expr =
  /** A literal. `str`: identifier-like text only. `host`: lower-case host of an absolute URL. */
  | {
      k: 'lit';
      pos: Pos;
      str?: string | undefined;
      host?: string | undefined;
      /** The host as written, when the text ends with it: see `hostOf`. */
      open?: string | undefined;
      /** Only mask characters (`*`, `x`, `#`, `•`). */
      mask?: boolean | undefined;
      regex?: boolean | undefined;
      /** `true` or `false` as the code writes it. */
      truth?: boolean | undefined;
      /** What it cuts or covers when a text is taken apart with it: see `Says`. */
      says?: Says | undefined;
      /** A small whole number, e.g. how many characters `slice` keeps. */
      num?: number | undefined;
      /** The text or the number itself, when it is short: for a comparison of two constants. */
      value?: string | number | undefined;
      /** `declare const x: any`: the value comes from somewhere else. */
      ambient?: boolean | undefined;
      /** `undefined` / `null`: used to tell `{ ...o, phone: undefined }`. */
      nullish?: boolean | undefined;
      /** The first characters of a path, `/api`. */
      start?: string | undefined;
    }
  /** Template string, interpolated PHP string or a chain of `+`/`.` with a string in it. */
  | {
      k: 'tmpl';
      /** A fixed piece of it is a mask: `${first}***@${host}`. */
      mask?: boolean | undefined;
      pos: Pos;
      parts: Expr[];
      /** Span of each part as it should be replaced: `${x}`, `{$x}` or the operand. */
      partPos: Pos[];
      concat: boolean;
      host?: string | undefined;
      open?: string | undefined;
      /** The host is a value or has one in it, `https://${HOST}/v1`: see `addressPieces`. */
      address?: (string | number)[] | undefined;
      /** The first characters, when they are written in the code. */
      start?: string | undefined;
      /**
       * For each part: the host of another company in whose address it is written, or the number of the part
       * that holds the address.
       */
      into?: (string | number | undefined)[] | undefined;
    }
  | { k: 'var'; pos: Pos; sym: string; name: string }
  /** A name no declaration of the project gives: `console`, `fetch`, `wc_get_order`, `$_POST`. */
  | {
      k: 'global';
      pos: Pos;
      name: string;
      /** PHP: the namespace in which a constant without one is written or read. */
      ns?: string | undefined;
    }
  /** A binding imported from a package (not a project file). `path`: `['default']`, `['OpenAI']`, `[]`. */
  | { k: 'import'; pos: Pos; module: string; path: string[]; local?: string | undefined }
  | { k: 'this'; pos: Pos; cls?: string | undefined }
  /** `super(…)`, `parent::…`: the base of this class. */
  | { k: 'super'; pos: Pos; cls: string }
  /** `[$a, $b] = …` inside an expression. */
  | { k: 'let_expr'; pos: Pos; pattern: Pattern; value: Expr }
  /** A class of the project used as a value (`Order.findOne`, `new Order`, `Foo::bar`). */
  | { k: 'class'; pos: Pos; cls: string }
  | {
      k: 'prop';
      pos: Pos;
      obj: Expr;
      /** `null`: computed at run time. */
      name: string | null;
      key?: Expr | undefined;
      /** `$a['x']` in PHP and `a['x']` in JS are both `prop` with a name. */
      index?: boolean | undefined;
      /** A member of an enum of TypeScript: the text or the number that the compiler knows for it. */
      value?: string | number | undefined;
    }
  | {
      k: 'call';
      pos: Pos;
      callee: Expr;
      args: Arg[];
      /** The first argument is a SELECT written in the code: what it gives back, when it could be read. */
      sql?: SqlRead | 'unread' | undefined;
      /** For `sprintf`: where its arguments are written, as `into` of a text, and whether the first begins it. */
      format?:
        | {
            into?: (string | number | undefined)[] | undefined;
            opens: boolean;
            /** See `addressPieces`. The numbers are of the arguments. */
            address?: (string | number)[] | undefined;
          }
        | undefined;
    }
  | { k: 'new'; pos: Pos; callee: Expr; args: Arg[]; cls?: string | undefined }
  /** `frozen`: `{ … } as const`, which nothing may change. */
  | { k: 'obj'; pos: Pos; props: ObjProp[]; frozen?: true | undefined }
  | { k: 'arr'; pos: Pos; items: Arg[] }
  | { k: 'fn'; pos: Pos; fn: string }
  /** One of several values: `a ?? b`, `a || b`, `c ? a : b`. */
  | {
      k: 'alt';
      pos: Pos;
      options: Expr[];
      evaluated?: Expr[] | undefined;
      /** `match ($x) { … }`: the arms are chosen by a value and not by a condition. */
      isMatch?: true | undefined;
    }
  /** A value derived from parts that carries none of them: comparisons, `!`, `typeof`, `instanceof`. */
  | {
      k: 'bool';
      pos: Pos;
      parts: Expr[];
      /** `!x` */
      not?: true | undefined;
      /** `a === b`, `a !== b`; in PHP also `a && b`, `a || b`, which give no value but yes or no. */
      op?: 'eq' | 'ne' | 'and' | 'or' | undefined;
    }
  /** Arithmetic: the result carries its parts. */
  | { k: 'arith'; pos: Pos; parts: Expr[]; /** A sum, and nothing else. */ plus?: true | undefined }
  | {
      k: 'assign';
      pos: Pos;
      target: Expr;
      value: Expr;
      op: string;
      /** For a text that is put behind the old one, which has the number 0: see `addressPieces`. */
      address?: (string | number)[] | undefined;
    }
  | { k: 'seq'; pos: Pos; exprs: Expr[] }
  | { k: 'await'; pos: Pos; e: Expr }
  /** A generator gives its values one by one. `all`: `yield*`, `yield from`. */
  | { k: 'yield'; pos: Pos; e: Expr; all?: boolean | undefined }
  /** What another file of the project exports. Without `name`: all of it. */
  | { k: 'ns'; pos: Pos; file: string; name?: string | undefined; local?: string | undefined }
  /** A value with a declared type, used when nothing else is known of it. */
  | { k: 'typed'; pos: Pos; e: Expr; hint: ParamHint }
  /** Something not understood. `reason`: a fixed code. Parts are still evaluated. */
  | { k: 'unknown'; pos: Pos; reason: string; parts: Expr[] };

export interface Arg {
  e: Expr;
  spread?: boolean | undefined;
  /** PHP named argument / array key of a list item. */
  name?: string | undefined;
  /** Span of the argument or of the whole array item, for edits. */
  pos: Pos;
}

export interface ObjProp {
  /** Whole property (`key: value`, `'k' => v`, shorthand), for edits. */
  pos: Pos;
  /** `null`: computed key, or a spread. */
  key: string | null;
  keyExpr?: Expr | undefined;
  value: Expr;
  spread?: boolean | undefined;
  /** `{ phone }` */
  shorthand?: boolean | undefined;
}

export type Pattern =
  | { k: 'bind'; sym: string; name: string; pos: Pos }
  | {
      k: 'obj';
      pos: Pos;
      props: { key: string | null; pattern: Pattern; pos: Pos }[];
      rest?: Pattern | undefined;
    }
  | { k: 'arr'; pos: Pos; items: (Pattern | null)[]; rest?: Pattern | undefined }
  /** Assignment to an existing place, e.g. `({ a: this.x } = o)`. */
  | { k: 'target'; e: Expr; pos: Pos }
  | { k: 'default'; pattern: Pattern; value: Expr; pos: Pos };

export type Stmt =
  /** `isConst`: declared with `const`, so nothing gives it another value. */
  | { k: 'let'; pos: Pos; pattern: Pattern; value?: Expr | undefined; isConst?: true | undefined }
  | { k: 'expr'; pos: Pos; e: Expr }
  | { k: 'ret'; pos: Pos; e?: Expr | undefined }
  | { k: 'del'; pos: Pos; target: Expr }
  | {
      k: 'if';
      pos: Pos;
      test: Expr;
      then: Stmt[];
      else: Stmt[];
      /** A `case` of a `switch`: the test is compared with the subject, so its own value settles nothing. */
      isCase?: true | undefined;
    }
  | {
      k: 'loop';
      pos: Pos;
      head: Expr[];
      each?: { value: Pattern; key?: Pattern | undefined; of: Expr } | undefined;
      body: Stmt[];
      /** `do { … } while (x)`: the body runs before the test. */
      once?: true | undefined;
    }
  /** `break`, `continue`: what stands behind it in the same list never runs. */
  | { k: 'jump'; pos: Pos }
  | { k: 'block'; pos: Pos; body: Stmt[] }
  | {
      k: 'try';
      pos: Pos;
      body: Stmt[];
      handler: Stmt[] | undefined;
      catchParam?: Pattern | undefined;
      fin: Stmt[];
    }
  /** A construct the front end could not lower; only counted. */
  | { k: 'gap'; pos: Pos; reason: string };

/** What a parameter is known to receive when the function is an entry point. */
export type ParamHint =
  /** A record of this entity (declared type, ORM model). */
  | {
      k: 'entity';
      entity: string;
      /** Name of the type in the code. */
      model?: string | undefined;
      basis: 'type_annotation' | 'configuration';
      list?: boolean;
    }
  /** An HTTP request object of a web framework. */
  | { k: 'request'; framework: string }
  /** An object type of the project: an interface, a type literal or a class with data only. */
  | {
      k: 'shape';
      name: string;
      /** Written in place, without a name of its own: `name` is a word of ours and says nothing. */
      unnamed?: true | undefined;
      /** `name` is the one table that the query behind this value reads. */
      queried?: true | undefined;
      fields: string[];
      /** Fields of `fields` that hold a number, a date or one of the words in their type. */
      plain?: string[] | undefined;
      /** Members whose own type says more. */
      props: Record<string, ParamHint>;
      list?: boolean;
    }
  /** An object of a class of the project (`constructor(private orders: OrderService)`). */
  | { k: 'inst'; cls: string }
  /** Data of a request: `@Body() dto` in a NestJS controller. */
  | { k: 'request_body'; shape?: Extract<ParamHint, { k: 'shape' }> }
  /** A repository of this entity (TypeORM `Repository<Order>`). */
  | { k: 'repository'; entity: string }
  /** `$params` of a PrestaShop hook method. */
  | { k: 'presta_params'; hook: string }
  /** A known library object, e.g. `Logger` from `@nestjs/common` as a parameter type. */
  | {
      k: 'lib';
      pkg: string;
      path: string[];
      /** See `Lib.channel`. */ channel?: string | undefined;
    };

export interface Param {
  pattern: Pattern;
  rest?: boolean | undefined;
  /** Python `**kwargs`: every named argument that no other parameter takes. */
  named?: boolean | undefined;
  /** PHP `&$x`: changes are seen by the caller. Objects of JavaScript always are. */
  byRef?: boolean | undefined;
  default?: Expr | undefined;
  /** Declared type as written, without generics noise; for messages and hints. */
  typeName?: string | undefined;
  /** A number, a flag or a date: no name, no address. */
  isPlain?: boolean | undefined;
  /** A text or one of some words: a single value and no object. */
  isScalar?: boolean | undefined;
  hint?: ParamHint | undefined;
}

export interface Fn {
  id: string;
  /** Qualified name for people: `confirmOrder`, `OrderService.notify`, `{closure}`. */
  name: string;
  file: string;
  lang: Lang;
  pos: Pos;
  params: Param[];
  body: Stmt[];
  /** Lexically enclosing function, for closures. */
  parent?: string | undefined;
  /** Class whose method this is. */
  cls?: string | undefined;
  isStatic?: boolean | undefined;
  /** Symbols declared in this function (parameters and local variables). */
  locals: Set<string>;
  /** Declared result, used when the body says nothing (e.g. a raw SQL query). */
  returns?: ParamHint | undefined;
  /** The top level of a file. */
  module?: boolean | undefined;
  /** Arrow function: `this` is the one of the enclosing function. */
  arrow?: boolean | undefined;
  /** Exported, or a PHP function/method: may be called from outside the project. */
  entry?: boolean | undefined;
  /** Nothing in the project names it and nothing outside can: see `unused.ts`. */
  unused?: true | undefined;
  /** Queues and events that a decorator makes it the listener of: keys of `channels.ts`. */
  listens?: string[] | undefined;
}

export interface Cls {
  id: string;
  name: string;
  file: string;
  /** Base classes and interfaces: project class ids or plain names (`Model`, `BaseEntity`, `Module`). */
  bases: string[];
  /** Base names as imported from packages: `sequelize:Model`, `typeorm:BaseEntity`. */
  libBases: string[];
  methods: Map<string, string>;
  staticMethods: Map<string, string>;
  /** `get x()` and `set x(v)`; a static one is under `::x`. */
  getters?: Map<string, string> | undefined;
  setters?: Map<string, string> | undefined;
  /** Property initialisers, run with the constructor. */
  fields: {
    name: string;
    value?: Expr | undefined;
    isStatic: boolean;
    /** A constant of the class: `const X = …` in PHP, `static readonly X = …`. */
    isConst?: true | undefined;
    typeName?: string | undefined;
    hint?: ParamHint | undefined;
  }[];
  ctor?: string | undefined;
  /** TypeORM `@Entity()`: the class is a mapped entity. */
  entity?: string | undefined;
}

/** Something the front end met and could not follow, for the coverage section. */
export interface FrontGap {
  code: string;
  pos: Pos;
}

/** A class of Python that an ORM maps to a table. */
export interface PyModel {
  orm: 'django' | 'sqlalchemy' | 'sqlmodel';
  table: string;
  /** The table, or the name of the class when the data map knows that one and not the table. */
  entity: string;
  name: string;
  columns: string[];
  /** Names that lead to records of other models. */
  relations: string[];
  /** The same with the class they lead to, and the name the other side reads them under. */
  links?: { name: string; to?: string; list: boolean; back?: string }[];
}

export interface Program {
  fns: Map<string, Fn>;
  classes: Map<string, Cls>;
  /** Module init functions, one per file. */
  modules: string[];
  /** PHP: functions and classes by lower-case name. */
  phpFunctions: Map<string, string>;
  phpClasses: Map<string, string>;
  /** Python: models of an ORM by the id of their class. */
  pyModels: Map<string, PyModel>;
  gaps: FrontGap[];
}

export function emptyProgram(): Program {
  return {
    fns: new Map(),
    classes: new Map(),
    modules: [],
    phpFunctions: new Map(),
    phpClasses: new Map(),
    pyModels: new Map(),
    gaps: [],
  };
}
